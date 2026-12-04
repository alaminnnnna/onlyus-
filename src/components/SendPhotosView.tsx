import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Pause,
  Play,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  encryptBytesWithRoomKey,
  packEncryptedPhotoFrame,
  preparePhotoForUpload,
} from '../lib/crypto';
import { QueueItem, QueueStats, UploadQueueController } from '../lib/uploadQueue';
import {
  computeExpiresAtIso,
  ExpirationOption,
  formatBytes,
  MAX_BATCH_FILES,
  validatePhotoFile,
  ViewingMode,
} from '../lib/validation';
import type { SelectedPhotoDraft } from '../types';

interface SendPhotosViewProps {
  roomKey: CryptoKey | null;
  drafts: SelectedPhotoDraft[];
  onAddDrafts: (newDrafts: SelectedPhotoDraft[]) => void;
  onRemoveDraft: (id: string) => void;
  onReorderDraft: (index: number, direction: -1 | 1) => void;
  onClearDrafts: () => void;
  onBack: () => void;
  onComplete: (transferId: string) => void;
}

const EXPIRATION_CHOICES: Array<{ value: ExpirationOption; label: string }> = [
  { value: 'never', label: 'Never' },
  { value: '1h', label: '1 hour' },
  { value: '24h', label: '24 hours' },
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
];

export const SendPhotosView: React.FC<SendPhotosViewProps> = ({
  roomKey,
  drafts,
  onAddDrafts,
  onRemoveDraft,
  onReorderDraft,
  onClearDrafts,
  onBack,
  onComplete,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [previewDraft, setPreviewDraft] = useState<SelectedPhotoDraft | null>(null);

  // Transfer Settings
  const [showSettings, setShowSettings] = useState(false);
  const [transferName, setTransferName] = useState('');
  const [caption, setCaption] = useState('');
  const [expiration, setExpiration] = useState<ExpirationOption>('never');
  const [viewingMode, setViewingMode] = useState<ViewingMode>('normal');
  const [allowDownload, setAllowDownload] = useState(true);
  const [compressImages, setCompressImages] = useState(false);

  // Upload Queue State
  const [activeTransferId, setActiveTransferId] = useState<string | null>(null);
  const [queueItems, setQueueItems] = useState<QueueItem<SelectedPhotoDraft>[]>([]);
  const [queueStats, setQueueStats] = useState<QueueStats | null>(null);
  const [phase, setPhase] = useState<'selecting' | 'uploading' | 'summary'>('selecting');
  const [submitError, setSubmitError] = useState<string | null>(null);

  const queueRef = useRef<UploadQueueController<SelectedPhotoDraft> | null>(null);
  const transferIdRef = useRef<string | null>(null);
  const completedRef = useRef(false);

  const totalSize = useMemo(
    () => drafts.reduce((acc, item) => acc + item.size, 0),
    [drafts],
  );

  useEffect(() => {
    return () => {
      queueRef.current?.cancelAll();
    };
  }, []);

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const nextWarnings: string[] = [];
    const validDrafts: SelectedPhotoDraft[] = [];

    const remainingSlots = Math.max(0, MAX_BATCH_FILES - drafts.length);
    const incoming = Array.from(fileList);

    if (incoming.length > remainingSlots) {
      nextWarnings.push(
        `Batch limit is ${MAX_BATCH_FILES} photos. Only the first ${remainingSlots} were added.`,
      );
    }

    for (const file of incoming.slice(0, remainingSlots)) {
      const check = validatePhotoFile({ name: file.name, type: file.type, size: file.size });
      if (!check.valid) {
        nextWarnings.push(`${file.name}: ${check.reason}`);
        continue;
      }

      if (check.isHeic) {
        nextWarnings.push(
          `${file.name}: HEIC selected — original quality preserved; preview may vary by browser.`,
        );
      }

      validDrafts.push({
        id: crypto.randomUUID(),
        file,
        previewUrl: URL.createObjectURL(file),
        name: check.safeName,
        size: file.size,
        mimeType: check.normalizedMime,
        isHeic: check.isHeic,
        source: 'picker',
      });
    }

    setWarnings(nextWarnings);
    if (validDrafts.length > 0) {
      onAddDrafts(validDrafts);
    }
  };

  const finalizeTransfer = async (tid: string) => {
    if (completedRef.current) return;
    completedRef.current = true;
    try {
      await api.completeTransfer(tid);
    } catch {
      // Even if finalize call fails transiently, uploaded photos are already delivered
    }
    setPhase('summary');
  };

  const handleSendAll = async () => {
    if (drafts.length === 0) return;
    if (!roomKey) {
      setSubmitError('Encryption key is not ready yet. Reload once or check your partner connection.');
      return;
    }

    setSubmitError(null);
    completedRef.current = false;

    try {
      const expiresAt =
        viewingMode === 'temporary' && expiration === 'never'
          ? computeExpiresAtIso('24h')
          : computeExpiresAtIso(expiration);

      const { transfer } = await api.createTransfer({
        transferName: transferName.trim() || undefined,
        caption: caption.trim() || undefined,
        photoCount: drafts.length,
        totalSize,
        allowDownload,
        allowZipDownload: allowDownload,
        viewingMode,
        expiresAt,
      });

      setActiveTransferId(transfer.id);
      transferIdRef.current = transfer.id;
      setPhase('uploading');

      const controller = new UploadQueueController<SelectedPhotoDraft>(
        async (item, signal, onProgress) => {
          const draft = item.payload;
          onProgress(5);

          const prepared = await preparePhotoForUpload(draft.file, compressImages);
          if (signal.aborted) throw new Error('Upload cancelled.');

          const photoBuf = await prepared.uploadBlob.arrayBuffer();
          const encPhoto = await encryptBytesWithRoomKey(roomKey, photoBuf);
          onProgress(20);

          let thumbCipher: Uint8Array | null = null;
          let thumbIv: string | null = null;
          if (prepared.thumbBlob) {
            const thumbBuf = await prepared.thumbBlob.arrayBuffer();
            const encThumb = await encryptBytesWithRoomKey(roomKey, thumbBuf);
            thumbCipher = encThumb.ciphertext;
            thumbIv = encThumb.ivB64;
          }

          const sortOrder = drafts.findIndex((d) => d.id === draft.id);
          const frame = packEncryptedPhotoFrame(
            {
              originalFilename: draft.name,
              mimeType: prepared.uploadMime,
              fileSize: prepared.uploadBlob.size,
              width: prepared.width,
              height: prepared.height,
              sortOrder: sortOrder >= 0 ? sortOrder : 0,
              caption: draft.caption || caption.trim() || null,
              encryptionMetadata: {
                alg: 'AES-GCM-256',
                iv: encPhoto.ivB64,
                thumbIv,
              },
            },
            thumbCipher,
            encPhoto.ciphertext,
          );

          await api.uploadEncryptedPhotoFrame(transfer.id, frame, signal, (uploadPct) => {
            onProgress(20 + uploadPct * 0.8);
          });
        },
        3,
      );

      queueRef.current = controller;
      controller.subscribe((items, stats) => {
        setQueueItems(items);
        setQueueStats(stats);
        if (stats.isComplete && stats.failed === 0 && transferIdRef.current) {
          void finalizeTransfer(transferIdRef.current);
        }
      });

      controller.setItems(
        drafts.map((d) => ({
          id: d.id,
          name: d.name,
          size: d.size,
          payload: d,
        })),
      );
      controller.start();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to start transfer.');
      setPhase('selecting');
    }
  };

  if (phase === 'uploading' || phase === 'summary') {
    const stats = queueStats ?? {
      total: drafts.length,
      sent: 0,
      failed: 0,
      uploading: 0,
      waiting: drafts.length,
      skipped: 0,
      cancelled: 0,
      overallPercent: 0,
      isRunning: true,
      isPaused: false,
      isComplete: false,
    };

    const isAllDone = stats.isComplete && stats.failed === 0;

    return (
      <div className="animate-fade-up mx-auto max-w-2xl space-y-6">
        <div className="rounded-2xl border border-[#E9E6E1] bg-white p-6 shadow-xs dark:border-white/[0.09] dark:bg-[#121216]">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-xl font-semibold text-[#161413] dark:text-[#F5F5F7]">
                {isAllDone
                  ? 'Photos sent'
                  : stats.isPaused
                    ? 'Upload paused'
                    : stats.isComplete && stats.failed > 0
                      ? 'Some photos failed'
                      : 'Encrypting & sending...'}
              </h1>
              <p className="mt-1 font-mono text-sm tabular-nums text-[#66615C] dark:text-[#9898A2]">
                {stats.sent} of {stats.total} uploaded · {stats.overallPercent}%
              </p>
            </div>
            {isAllDone && <CheckCircle2 className="h-6 w-6 shrink-0 text-[#B83B52] dark:text-[#F4607E]" />}
          </div>

          <div className="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-[#EFECE7] dark:bg-[#19191F]">
            <div
              className="h-full rounded-full bg-[#B83B52] transition-[width] duration-150 dark:bg-[#F4607E]"
              style={{ width: `${isAllDone ? 100 : stats.overallPercent}%` }}
            />
          </div>

          {/* Queue Controls */}
          <div className="mt-5 flex flex-wrap items-center gap-2.5">
            {!stats.isComplete && (
              <>
                {stats.isPaused ? (
                  <button
                    type="button"
                    onClick={() => queueRef.current?.resume()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#161413] px-4 text-sm font-medium text-white dark:bg-[#F5F5F7] dark:text-[#09090B]"
                  >
                    <Play className="h-4 w-4" />
                    <span>Resume</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => queueRef.current?.pause()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E9E6E1] px-4 text-sm font-medium text-[#161413] dark:border-white/[0.09] dark:text-[#F5F5F7]"
                  >
                    <Pause className="h-4 w-4" />
                    <span>Pause</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => queueRef.current?.cancelAll()}
                  className="min-h-[44px] rounded-xl border border-[#E9E6E1] px-4 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-white/[0.09] dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  Cancel remaining
                </button>
              </>
            )}

            {stats.failed > 0 && (
              <button
                type="button"
                onClick={() => queueRef.current?.retryAllFailed()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#161413] px-4 text-sm font-medium text-white dark:bg-[#F5F5F7] dark:text-[#09090B]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Retry failed ({stats.failed})</span>
              </button>
            )}

            {stats.isComplete && activeTransferId && (
              <button
                type="button"
                onClick={() => {
                  if (!completedRef.current && activeTransferId) {
                    void finalizeTransfer(activeTransferId);
                  }
                  onClearDrafts();
                  onComplete(activeTransferId);
                }}
                className="min-h-[44px] rounded-xl bg-[#161413] px-5 text-sm font-medium text-white dark:bg-[#F5F5F7] dark:text-[#09090B]"
              >
                Done · View photos
              </button>
            )}
          </div>
        </div>

        {/* Per-Photo Queue List */}
        <div className="divide-y divide-[#E9E6E1] overflow-hidden rounded-2xl border border-[#E9E6E1] bg-white dark:divide-[#26252B] dark:border-white/[0.09] dark:bg-[#121216]">
          {queueItems.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <img
                  src={item.payload.previewUrl}
                  alt={item.name}
                  className="h-11 w-11 shrink-0 rounded-lg bg-[#EFECE7] object-cover dark:bg-[#19191F]"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#161413] dark:text-[#F5F5F7]">
                    {item.name}
                  </p>
                  <p className="font-mono text-xs tabular-nums text-[#66615C] dark:text-[#9898A2]">
                    {formatBytes(item.size)}
                    {item.error ? ` · ${item.error}` : ''}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {item.status === 'sent' && (
                  <span className="text-xs font-medium text-[#B83B52] dark:text-[#E1566E]">
                    Sent
                  </span>
                )}
                {item.status === 'uploading' && (
                  <span className="font-mono text-xs tabular-nums text-[#161413] dark:text-[#F5F5F7]">
                    Uploading {item.progress}%
                  </span>
                )}
                {item.status === 'waiting' && (
                  <span className="text-xs text-[#66615C] dark:text-[#9898A2]">Waiting</span>
                )}
                {item.status === 'skipped' && (
                  <span className="text-xs text-[#66615C] dark:text-[#9898A2]">Skipped</span>
                )}
                {item.status === 'cancelled' && (
                  <span className="text-xs text-[#66615C] dark:text-[#9898A2]">Cancelled</span>
                )}
                {item.status === 'failed' && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => queueRef.current?.retryItem(item.id)}
                      className="min-h-[36px] rounded-lg border border-[#E9E6E1] px-2.5 text-xs font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.09] dark:text-[#F5F5F7]"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => queueRef.current?.skipItem(item.id)}
                      className="min-h-[36px] rounded-lg px-2 text-xs text-[#66615C] hover:text-[#161413] dark:text-[#9898A2]"
                    >
                      Skip
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="animate-fade-up mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E9E6E1] bg-white text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.09] dark:bg-[#121216] dark:text-[#F5F5F7]"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Send Photos</h1>
            <p className="text-xs text-[#66615C] dark:text-[#9898A2]">
              Select multiple photos and send them together in one tap.
            </p>
          </div>
        </div>

        {drafts.length > 0 && (
          <button
            type="button"
            onClick={onClearDrafts}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[#66615C] hover:bg-[#EFECE7] dark:text-[#9898A2] dark:hover:bg-[#1E1D22]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear all</span>
          </button>
        )}
      </div>

      {/* Hidden native multi-file input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif"
        aria-label="Select photos from gallery"
        data-testid="photo-file-input"
        className="hidden"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {warnings.length > 0 && (
        <div className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          {warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {submitError}
        </div>
      )}

      {drafts.length === 0 ? (
        /* Empty-State Picker & Drag-Drop Zone */
        <div
          data-testid="send-empty-dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFilesSelected(e.dataTransfer.files);
          }}
          className={`rounded-2xl border-2 border-dashed p-7 text-center transition-colors ${
            isDragging
              ? 'border-[#B83B52] bg-[#B83B52]/[0.04] dark:border-[#E1566E] dark:bg-[#E1566E]/[0.06]'
              : 'border-[#DCD6CE] bg-white dark:border-[#2A2930] dark:bg-[#121216]'
          }`}
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FAF9F7] text-[#B83B52] dark:bg-[#19191F] dark:text-[#E1566E]">
            <ImagePlus className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-medium text-[#161413] dark:text-[#F5F5F7]">
            Choose photos from your device
          </p>
          <p className="mt-1 text-xs text-[#66615C] dark:text-[#9898A2]">
            Select 1, 10, 50, or up to {MAX_BATCH_FILES} photos · JPG, PNG, WEBP, HEIC
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 min-h-[44px] cursor-pointer rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-5 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.09] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#27262C]"
          >
            Select photos
          </button>
        </div>
      ) : (
        <>
          {/* 1. Selected Photos Shown First */}
          <section data-testid="send-selected-photos-section" className="space-y-4">
            <div className="theme-surface flex flex-col justify-between gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:p-5">
              <div>
                <p className="font-display text-lg font-semibold">
                  Selected: <span className="tabular-nums">{drafts.length}</span> photo{drafts.length === 1 ? '' : 's'}
                </p>
                <p className="theme-muted-text mt-0.5 font-mono text-xs tabular-nums">
                  Total size: {formatBytes(totalSize)} · {compressImages ? 'Compressed' : 'Original quality'}
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="theme-surface-alt inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-4 text-sm font-medium transition-opacity hover:opacity-85"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>Add more</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendAll()}
                  className="theme-primary-btn inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-5 text-sm font-medium transition-opacity hover:opacity-90"
                >
                  <Send className="h-4 w-4" />
                  <span>Send All</span>
                </button>
              </div>
            </div>

            {/* Selected Thumbnails Grid with Reorder, Remove & Inline Add Tile */}
            <div
              data-testid="send-selected-photos-grid"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4"
            >
              {drafts.map((item, idx) => (
                <div
                  key={item.id}
                  className="theme-surface group relative overflow-hidden rounded-xl border"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewDraft(item)}
                    aria-label={`Preview ${item.name}`}
                    className="block aspect-square w-full cursor-pointer overflow-hidden bg-[#EFECE7] dark:bg-[#19191F]"
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.name}
                      className="h-full w-full object-cover"
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => onRemoveDraft(item.id)}
                    aria-label={`Remove ${item.name}`}
                    className="absolute right-1.5 top-1.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white hover:bg-black"
                  >
                    <X className="h-4 w-4" />
                  </button>

                  <div className="theme-muted-text flex items-center justify-between gap-1 px-2.5 py-2 text-[11px]">
                    <span className="truncate font-mono tabular-nums">{formatBytes(item.size)}</span>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onReorderDraft(idx, -1)}
                        aria-label={`Move ${item.name} earlier`}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10"
                      >
                        <ArrowLeft className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === drafts.length - 1}
                        onClick={() => onReorderDraft(idx, 1)}
                        aria-label={`Move ${item.name} later`}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10"
                      >
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}

              {drafts.length < MAX_BATCH_FILES && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  aria-label="Add more photos"
                  className="theme-surface theme-muted-text flex aspect-square cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-4 text-center text-xs font-medium transition-colors hover:border-[#B83B52] dark:hover:border-[#E1566E]"
                >
                  <span className="theme-surface-alt theme-accent-text flex h-10 w-10 items-center justify-center rounded-full">
                    <ImagePlus className="h-5 w-5" />
                  </span>
                  <span>Add more</span>
                </button>
              )}
            </div>
          </section>

          {/* 2. Add More Dropzone & Transfer Components Shown After Selected Photos */}
          <section data-testid="send-add-components-section" className="space-y-4">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                handleFilesSelected(e.dataTransfer.files);
              }}
              className={`flex flex-col justify-between gap-3 rounded-2xl border-2 border-dashed p-4 transition-colors sm:flex-row sm:items-center sm:px-5 ${
                isDragging
                  ? 'border-[#B83B52] bg-[#B83B52]/[0.04] dark:border-[#E1566E] dark:bg-[#E1566E]/[0.06]'
                  : 'theme-surface'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="theme-surface-alt theme-accent-text flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
                  <ImagePlus className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-medium">
                    Add more photos to this batch
                  </p>
                  <p className="theme-muted-text text-xs">
                    Drop files here or pick up to {MAX_BATCH_FILES} photos · JPG, PNG, WEBP, HEIC
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="theme-surface-alt min-h-[40px] shrink-0 cursor-pointer rounded-xl border px-4 text-xs font-medium hover:opacity-85"
              >
                Select more photos
              </button>
            </div>

            {/* Transfer Details & Optional Settings */}
            <div className="theme-surface rounded-2xl border p-4 sm:p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="transfer-name" className="block text-xs font-medium text-[#66615C] dark:text-[#9898A2]">
                    Transfer name (optional)
                  </label>
                  <input
                    id="transfer-name"
                    type="text"
                    maxLength={80}
                    value={transferName}
                    onChange={(e) => setTransferName(e.target.value)}
                    placeholder="Weekend"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3 text-sm outline-none focus:border-[#B83B52] focus:bg-white dark:border-white/[0.09] dark:bg-[#0E0E11] dark:focus:border-[#E1566E]"
                  />
                </div>
                <div>
                  <label htmlFor="transfer-caption" className="block text-xs font-medium text-[#66615C] dark:text-[#9898A2]">
                    Caption (optional)
                  </label>
                  <input
                    id="transfer-caption"
                    type="text"
                    maxLength={300}
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                    placeholder="Add a note for your partner"
                    className="mt-1 min-h-[42px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3 text-sm outline-none focus:border-[#B83B52] focus:bg-white dark:border-white/[0.09] dark:bg-[#0E0E11] dark:focus:border-[#E1566E]"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowSettings((s) => !s)}
                className="mt-3 inline-flex min-h-[40px] cursor-pointer items-center gap-2 text-xs font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#FAF9F7]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Transfer options (expiration, downloads, quality)</span>
                {showSettings ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>

              {showSettings && (
                <div className="mt-4 space-y-4 border-t border-[#E9E6E1] pt-4 dark:border-white/[0.09]">
                  <div>
                    <span className="block text-xs font-medium text-[#66615C] dark:text-[#9898A2]">
                      Auto-expiration
                    </span>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {EXPIRATION_CHOICES.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => setExpiration(opt.value)}
                          className={`min-h-[36px] rounded-lg border px-3 text-xs font-medium transition-colors ${
                            expiration === opt.value
                              ? 'border-[#161413] bg-[#161413] text-white dark:border-[#E1566E] dark:bg-[#E1566E] dark:text-[#0A0A0C]'
                              : 'border-[#E9E6E1] bg-[#FAF9F7] text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.09] dark:bg-[#19191F] dark:text-[#F5F5F7]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="viewing-mode-select" className="block text-xs font-medium text-[#66615C] dark:text-[#9898A2]">
                        Viewing mode
                      </label>
                      <select
                        id="viewing-mode-select"
                        value={viewingMode}
                        onChange={(e) => setViewingMode(e.target.value as ViewingMode)}
                        className="mt-1 min-h-[42px] w-full rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3 text-sm dark:border-white/[0.09] dark:bg-[#0E0E11]"
                      >
                        <option value="normal">Normal viewing</option>
                        <option value="temporary">Temporary viewing (24h default)</option>
                        <option value="one_time">One-time view</option>
                      </select>
                    </div>

                    <div className="flex flex-col justify-center gap-2.5">
                      <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#161413] dark:text-[#F5F5F7]">
                        <input
                          type="checkbox"
                          checked={allowDownload}
                          onChange={(e) => setAllowDownload(e.target.checked)}
                          className="h-4 w-4 rounded accent-[#B83B52] dark:accent-[#E1566E]"
                        />
                        <span>Allow partner to download &amp; ZIP</span>
                      </label>

                      <label className="flex cursor-pointer items-center gap-2.5 text-sm text-[#161413] dark:text-[#F5F5F7]">
                        <input
                          type="checkbox"
                          checked={compressImages}
                          onChange={(e) => setCompressImages(e.target.checked)}
                          className="h-4 w-4 rounded accent-[#B83B52] dark:accent-[#E1566E]"
                        />
                        <span>Compress large photos (saves data)</span>
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {/* Fullscreen Draft Preview Modal */}
      {previewDraft && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/95 p-4 text-white"
          role="dialog"
          aria-modal="true"
          aria-label="Draft photo preview"
        >
          <div className="flex items-center justify-between">
            <span className="truncate text-sm">{previewDraft.name}</span>
            <button
              type="button"
              onClick={() => setPreviewDraft(null)}
              aria-label="Close preview"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <div className="flex flex-1 items-center justify-center overflow-hidden py-4">
            <img
              src={previewDraft.previewUrl}
              alt={previewDraft.name}
              className="max-h-full max-w-full object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};
