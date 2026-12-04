export interface LiveBatchStatus {
  total: number;
  uploaded: number;
  inFlight: number;
  failed: number;
  isBusy: boolean;
}

export class LiveCameraBatchQueue<T> {
  private readonly concurrency: number;
  private readonly finalizeDelayMs: number;
  private readonly createTransfer: (firstItem: T) => Promise<string>;
  private readonly uploadItem: (transferId: string, item: T, sortOrder: number) => Promise<void>;
  private readonly completeTransfer: (transferId: string) => Promise<void>;
  private readonly onStatusChange?: (status: LiveBatchStatus) => void;
  private readonly onError?: (err: unknown, item: T) => void;

  private pending: Array<{ item: T; sortOrder: number }> = [];
  private activeCount = 0;
  private totalInSession = 0;
  private uploadedInSession = 0;
  private failedInSession = 0;

  private currentTransferId: string | null = null;
  private transferPromise: Promise<string> | null = null;
  private finalizeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    concurrency?: number;
    finalizeDelayMs?: number;
    createTransfer: (firstItem: T) => Promise<string>;
    uploadItem: (transferId: string, item: T, sortOrder: number) => Promise<void>;
    completeTransfer: (transferId: string) => Promise<void>;
    onStatusChange?: (status: LiveBatchStatus) => void;
    onError?: (err: unknown, item: T) => void;
  }) {
    this.concurrency = Math.max(1, options.concurrency ?? 3);
    this.finalizeDelayMs = Math.max(0, options.finalizeDelayMs ?? 1600);
    this.createTransfer = options.createTransfer;
    this.uploadItem = options.uploadItem;
    this.completeTransfer = options.completeTransfer;
    this.onStatusChange = options.onStatusChange;
    this.onError = options.onError;
  }

  getStatus(): LiveBatchStatus {
    return {
      total: this.totalInSession,
      uploaded: this.uploadedInSession,
      inFlight: this.pending.length + this.activeCount,
      failed: this.failedInSession,
      isBusy: this.pending.length > 0 || this.activeCount > 0,
    };
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus());
  }

  private clearFinalizeTimer(): void {
    if (this.finalizeTimer !== null) {
      clearTimeout(this.finalizeTimer);
      this.finalizeTimer = null;
    }
  }

  enqueue(item: T): void {
    this.clearFinalizeTimer();
    const sortOrder = this.totalInSession;
    this.totalInSession += 1;
    this.pending.push({ item, sortOrder });
    this.emitStatus();
    this.pump();
  }

  private async ensureTransferId(firstItem: T): Promise<string> {
    if (this.currentTransferId) return this.currentTransferId;
    if (!this.transferPromise) {
      this.transferPromise = this.createTransfer(firstItem)
        .then((id) => {
          this.currentTransferId = id;
          return id;
        })
        .catch((err) => {
          this.transferPromise = null;
          throw err;
        });
    }
    return this.transferPromise;
  }

  private pump(): void {
    while (this.activeCount < this.concurrency && this.pending.length > 0) {
      const next = this.pending.shift()!;
      this.activeCount += 1;
      void this.runTask(next.item, next.sortOrder);
    }
  }

  private async runTask(item: T, sortOrder: number): Promise<void> {
    try {
      const transferId = await this.ensureTransferId(item);
      await this.uploadItem(transferId, item, sortOrder);
      this.uploadedInSession += 1;
    } catch (err) {
      this.failedInSession += 1;
      this.onError?.(err, item);
    } finally {
      this.activeCount -= 1;
      this.emitStatus();
      if (this.pending.length > 0) {
        this.pump();
      } else if (this.activeCount === 0) {
        this.scheduleFinalize();
      }
    }
  }

  private scheduleFinalize(): void {
    this.clearFinalizeTimer();
    if (!this.currentTransferId && !this.transferPromise) return;
    if (this.finalizeDelayMs === 0) {
      void this.finalizeActiveBatch();
      return;
    }
    this.finalizeTimer = setTimeout(() => {
      this.finalizeTimer = null;
      if (this.pending.length === 0 && this.activeCount === 0) {
        void this.finalizeActiveBatch();
      }
    }, this.finalizeDelayMs);
  }

  async flush(): Promise<void> {
    this.clearFinalizeTimer();
    if (this.pending.length > 0 || this.activeCount > 0) {
      await new Promise<void>((resolve) => {
        const check = setInterval(() => {
          if (this.pending.length === 0 && this.activeCount === 0) {
            clearInterval(check);
            resolve();
          }
        }, 25);
      });
    }
    this.clearFinalizeTimer();
    await this.finalizeActiveBatch();
  }

  private async finalizeActiveBatch(): Promise<void> {
    let tid = this.currentTransferId;
    if (!tid && this.transferPromise) {
      try {
        tid = await this.transferPromise;
      } catch {
        tid = null;
      }
    }
    this.currentTransferId = null;
    this.transferPromise = null;

    if (tid) {
      try {
        await this.completeTransfer(tid);
      } catch {
        // Ignore transient completion errors; uploaded photos already exist
      }
    }
  }
}
