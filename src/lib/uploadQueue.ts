export type QueueItemStatus =
  | 'waiting'
  | 'uploading'
  | 'sent'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface QueueItem<T = unknown> {
  id: string;
  name: string;
  size: number;
  payload: T;
  status: QueueItemStatus;
  progress: number;
  attempts: number;
  error?: string;
}

export interface QueueStats {
  total: number;
  sent: number;
  failed: number;
  uploading: number;
  waiting: number;
  skipped: number;
  cancelled: number;
  overallPercent: number;
  isRunning: boolean;
  isPaused: boolean;
  isComplete: boolean;
}

export type QueueUploadFn<T> = (
  item: QueueItem<T>,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
) => Promise<void>;

export type QueueListener<T> = (items: QueueItem<T>[], stats: QueueStats) => void;

export class UploadQueueController<T = unknown> {
  private items: QueueItem<T>[] = [];
  private concurrency: number;
  private uploadFn: QueueUploadFn<T>;
  private listeners = new Set<QueueListener<T>>();
  private activeControllers = new Map<string, AbortController>();
  private running = false;
  private paused = false;

  constructor(uploadFn: QueueUploadFn<T>, concurrency = 3) {
    this.uploadFn = uploadFn;
    this.concurrency = Math.max(1, Math.min(4, concurrency));
  }

  subscribe(listener: QueueListener<T>): () => void {
    this.listeners.add(listener);
    listener(this.getItems(), this.getStats());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const items = this.getItems();
    const stats = this.getStats();
    for (const listener of this.listeners) {
      listener(items, stats);
    }
  }

  setItems(entries: Array<{ id: string; name: string; size: number; payload: T }>): void {
    this.cancelAll();
    this.items = entries.map((e) => ({
      id: e.id,
      name: e.name,
      size: e.size,
      payload: e.payload,
      status: 'waiting',
      progress: 0,
      attempts: 0,
    }));
    this.paused = false;
    this.running = false;
    this.emit();
  }

  getItems(): QueueItem<T>[] {
    return this.items.map((item) => ({ ...item }));
  }

  getStats(): QueueStats {
    const total = this.items.length;
    let sent = 0;
    let failed = 0;
    let uploading = 0;
    let waiting = 0;
    let skipped = 0;
    let cancelled = 0;
    let totalBytes = 0;
    let uploadedBytes = 0;

    for (const item of this.items) {
      const weight = Math.max(1, item.size);
      totalBytes += weight;
      if (item.status === 'sent') {
        sent++;
        uploadedBytes += weight;
      } else if (item.status === 'failed') {
        failed++;
      } else if (item.status === 'uploading') {
        uploading++;
        uploadedBytes += weight * (Math.min(99, Math.max(0, item.progress)) / 100);
      } else if (item.status === 'waiting') {
        waiting++;
      } else if (item.status === 'skipped') {
        skipped++;
        totalBytes -= weight;
      } else if (item.status === 'cancelled') {
        cancelled++;
      }
    }

    const overallPercent =
      totalBytes <= 0
        ? total > 0 && sent + skipped === total
          ? 100
          : 0
        : Math.min(100, Math.round((uploadedBytes / totalBytes) * 100));

    const isComplete =
      total > 0 && waiting === 0 && uploading === 0 && !this.running;

    return {
      total,
      sent,
      failed,
      uploading,
      waiting,
      skipped,
      cancelled,
      overallPercent,
      isRunning: this.running,
      isPaused: this.paused,
      isComplete,
    };
  }

  start(): void {
    if (this.items.length === 0) return;
    this.paused = false;
    this.running = true;
    this.emit();
    this.pump();
  }

  pause(): void {
    this.paused = true;
    this.running = false;
    for (const [id, ctrl] of this.activeControllers.entries()) {
      ctrl.abort();
      this.activeControllers.delete(id);
      const item = this.items.find((i) => i.id === id);
      if (item && item.status === 'uploading') {
        item.status = 'waiting';
        item.progress = 0;
      }
    }
    this.emit();
  }

  resume(): void {
    if (this.items.some((i) => i.status === 'waiting')) {
      this.paused = false;
      this.running = true;
      this.emit();
      this.pump();
    }
  }

  cancelAll(): void {
    this.paused = false;
    this.running = false;
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort();
    }
    this.activeControllers.clear();
    for (const item of this.items) {
      if (item.status === 'waiting' || item.status === 'uploading') {
        item.status = 'cancelled';
        item.progress = 0;
      }
    }
    this.emit();
  }

  retryItem(id: string): void {
    const item = this.items.find((i) => i.id === id);
    if (!item || (item.status !== 'failed' && item.status !== 'cancelled')) return;
    item.status = 'waiting';
    item.progress = 0;
    item.error = undefined;
    this.paused = false;
    this.running = true;
    this.emit();
    this.pump();
  }

  retryAllFailed(): void {
    let changed = false;
    for (const item of this.items) {
      if (item.status === 'failed' || item.status === 'cancelled') {
        item.status = 'waiting';
        item.progress = 0;
        item.error = undefined;
        changed = true;
      }
    }
    if (changed) {
      this.paused = false;
      this.running = true;
      this.emit();
      this.pump();
    }
  }

  skipItem(id: string): void {
    const item = this.items.find((i) => i.id === id);
    if (!item || item.status === 'sent') return;
    const ctrl = this.activeControllers.get(id);
    if (ctrl) {
      ctrl.abort();
      this.activeControllers.delete(id);
    }
    item.status = 'skipped';
    item.progress = 0;
    item.error = undefined;
    this.checkCompletion();
    this.emit();
  }

  private checkCompletion(): void {
    const hasPending = this.items.some(
      (i) => i.status === 'waiting' || i.status === 'uploading',
    );
    if (!hasPending) {
      this.running = false;
    }
  }

  private pump(): void {
    if (!this.running || this.paused) return;

    while (this.activeControllers.size < this.concurrency) {
      const next = this.items.find((i) => i.status === 'waiting');
      if (!next) break;
      this.startItem(next);
    }

    this.checkCompletion();
    this.emit();
  }

  private startItem(item: QueueItem<T>): void {
    const ctrl = new AbortController();
    this.activeControllers.set(item.id, ctrl);
    item.status = 'uploading';
    item.progress = 0;
    item.attempts += 1;
    item.error = undefined;
    this.emit();

    this.uploadFn(item, ctrl.signal, (pct) => {
      if (item.status === 'uploading') {
        item.progress = Math.max(0, Math.min(99, Math.round(pct)));
        this.emit();
      }
    })
      .then(() => {
        if (ctrl.signal.aborted) return;
        this.activeControllers.delete(item.id);
        item.status = 'sent';
        item.progress = 100;
        item.error = undefined;
        this.pump();
      })
      .catch((err: unknown) => {
        this.activeControllers.delete(item.id);
        if (ctrl.signal.aborted) {
          return;
        }
        item.status = 'failed';
        item.progress = 0;
        item.error =
          err instanceof Error ? err.message : 'Upload failed. You can retry.';
        this.pump();
      });
  }
}
