import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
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
import { packLivePhotoContainer } from '../lib/livePhoto';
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
import { BlurFadeText } from './reactbits/BlurFadeText';
import { SpotlightSurface } from './reactbits/SpotlightSurface';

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

  useEffect(() => {
    if (!previewDraft) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewDraft(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewDraft]);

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

          const stillBytes = new Uint8Array(await prepared.uploadBlob.arrayBuffer());
          const framedBytes = packLivePhotoContainer(stillBytes, draft.liveMotionFrames);
          const encPhoto = await encryptBytesWithRoomKey(roomKey, framedBytes);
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
    const failedItems = queueItems.filter((item) => item.status === 'failed');

    return (
      <div className="animate-fade-up mx-auto flex min-h-[calc(100dvh-160px)] max-w-md flex-col justify-center py-4">
        <div className="space-y-6 text-center">
          {/* Editorial Status Emblem */}
          <div className="mx-auto flex flex-col items-center">
            {isAllDone ? (
              <div className="flex h-14 w-14 items-center justify-center rounded-full border border-emerald-600/25 bg-emerald-500/12 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-400">
                <Check className="h-6 w-6" strokeWidth={2.5} />
              </div>
            ) : (
              <div className="theme-surface-alt flex h-14 w-14 items-center justify-center rounded-full border font-mono text-sm font-semibold tabular-nums">
                {stats.overallPercent}%
              </div>
            )}

            <BlurFadeText
              as="h1"
              className="mt-4 font-display text-2xl font-semibold tracking-tight"
            >
              {isAllDone
                ? 'Photos sent'
                : stats.isPaused
                  ? 'Upload paused'
                  : stats.isComplete && stats.failed > 0
                    ? 'Some photos failed'
                    : 'Encrypting & sending...'}
            </BlurFadeText>

            <p className="theme-muted-text mt-1 font-mono text-xs tabular-nums">
              {isAllDone
                ? `${stats.total} photo${stats.total === 1 ? '' : 's'} encrypted · ${formatBytes(totalSize)}`
                : `${stats.sent} of ${stats.total} uploaded · ${stats.overallPercent}%`}
            </p>
          </div>

          {/* Hairline Live Progress Bar (while sending) */}
          {!isAllDone && (
            <div className="mx-auto h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.1]">
              <div
                className="h-full rounded-full bg-[#161413] transition-[width] duration-200 dark:bg-[#F5F5F7]"
                style={{ width: `${stats.overallPercent}%` }}
              />
            </div>
          )}

          {/* Clean Visual Photo Strip Mosaic (no clunky table rows for successful photos) */}
          <div
            className={`mx-auto grid gap-2 ${
              queueItems.length === 1
                ? 'max-w-[200px] grid-cols-1'
                : queueItems.length === 2
                  ? 'max-w-[260px] grid-cols-2'
                  : 'max-w-xs grid-cols-3'
            }`}
          >
            {queueItems.slice(0, 6).map((item, idx) => {
              const extraCount = idx === 5 && queueItems.length > 6 ? queueItems.length - 6 : 0;
              return (
                <div
                  key={item.id}
                  className="relative aspect-square overflow-hidden rounded-xl border border-black/[0.08] bg-black/[0.04] dark:border-white/[0.1] dark:bg-white/[0.05]"
                >
                  <img
                    src={item.payload.previewUrl}
                    alt={item.name}
                    className={`h-full w-full object-cover transition-opacity ${
                      item.status === 'sent' ? 'opacity-100' : 'opacity-65'
                    }`}
                  />
                  {item.status === 'uploading' && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/45 font-mono text-[11px] font-semibold text-white">
                      {item.progress}%
                    </span>
                  )}
                  {item.status === 'sent' && !isAllDone && (
                    <span className="absolute bottom-1.5 right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-emerald-600 text-white">
                      <Check className="h-3 w-3" strokeWidth={2.5} />
                    </span>
                  )}
                  {extraCount > 0 && (
                    <span className="absolute inset-0 flex items-center justify-center bg-black/55 font-mono text-sm font-semibold text-white">
                      +{extraCount}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Failed Item Controls (only shown when failures occur) */}
          {failedItems.length > 0 && (
            <div className="theme-surface theme-divider divide-y rounded-2xl border text-left">
              {failedItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{item.name}</p>
                    <p className="text-[11px] text-red-600 dark:text-red-400">
                      {item.error || 'Upload failed'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => queueRef.current?.retryItem(item.id)}
                      className="theme-surface-alt min-h-[34px] cursor-pointer rounded-lg border px-2.5 text-xs font-medium"
                    >
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => queueRef.current?.skipItem(item.id)}
                      className="theme-muted-text min-h-[34px] cursor-pointer rounded-lg px-2 text-xs"
                    >
                      Skip
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Action Controls */}
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            {!stats.isComplete && (
              <>
                {stats.isPaused ? (
                  <button
                    type="button"
                    onClick={() => queueRef.current?.resume()}
                    className="theme-primary-btn inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl px-5 text-sm font-medium"
                  >
                    <Play className="h-4 w-4" />
                    <span>Resume</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => queueRef.current?.pause()}
                    className="theme-surface-alt inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl border px-5 text-sm font-medium"
                  >
                    <Pause className="h-4 w-4" />
                    <span>Pause</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => queueRef.current?.cancelAll()}
                  className="min-h-[46px] cursor-pointer rounded-xl border border-red-200 px-4 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  Cancel
                </button>
              </>
            )}

            {stats.failed > 0 && (
              <button
                type="button"
                onClick={() => queueRef.current?.retryAllFailed()}
                className="theme-primary-btn inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl px-5 text-sm font-medium"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Retry failed ({stats.failed})</span>
              </button>
            )}

            {stats.isComplete && activeTransferId && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    if (!completedRef.current && activeTransferId) {
                      void finalizeTransfer(activeTransferId);
                    }
                    onClearDrafts();
                    onComplete(activeTransferId);
                  }}
                  className="theme-primary-btn min-h-[46px] flex-1 cursor-pointer rounded-xl px-5 text-sm font-semibold transition-transform active:scale-[0.98] hover:opacity-90"
                >
                  Done · View photos
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearDrafts();
                    setPhase('selecting');
                    setQueueItems([]);
                    setQueueStats(null);
                    setActiveTransferId(null);
                  }}
                  className="theme-surface-alt min-h-[46px] cursor-pointer rounded-xl border px-4 text-sm font-medium hover:opacity-85"
                >
                  Send more
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-fade-up mx-auto max-w-4xl space-y-5">
      {/* Header Bar with Direct Send CTA in top-right (replaces useless Clear All CTA) */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Go back"
            className="theme-surface-alt flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border transition-opacity hover:opacity-80"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <BlurFadeText as="h1" className="font-display text-2xl font-semibold tracking-tight">
              Send Photos
            </BlurFadeText>
            <p className="theme-muted-text truncate font-mono text-[11.5px] tabular-nums">
              {drafts.length > 0
                ? `${drafts.length} photo${drafts.length === 1 ? '' : 's'} · ${formatBytes(totalSize)}${compressImages ? ' · Compressed' : ''}`
                : 'Select photos to send together.'}
            </p>
          </div>
        </div>

        {drafts.length > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onClearDrafts}
              aria-label="Clear all selected photos"
              className="theme-surface-alt flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border transition-opacity hover:opacity-80"
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              data-testid="send-header-submit"
              onClick={() => void handleSendAll()}
              className="theme-primary-btn inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition-transform active:scale-95 hover:opacity-90"
            >
              <Send className="h-4 w-4" />
              <span>Send</span>
            </button>
          </div>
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
        /* Empty-State Dropzone (if opened directly without picking via trigger) */
        <SpotlightSurface
          className={`rounded-2xl border border-dashed p-10 text-center transition-colors ${
            isDragging ? 'ring-2 ring-[#161413]/30 dark:ring-white/30' : ''
          }`}
        >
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
          >
            <div className="theme-surface-alt mx-auto flex h-12 w-12 items-center justify-center rounded-xl border text-[#161413] dark:text-[#F5F5F7]">
              <ImagePlus className="h-5 w-5" />
            </div>
            <p className="mt-4 font-display text-lg font-medium">
              Choose photos from your device
            </p>
            <p className="theme-muted-text mt-1 text-xs">
              Select up to {MAX_BATCH_FILES} photos · JPG, PNG, WEBP, HEIC
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="theme-primary-btn mt-5 min-h-[44px] cursor-pointer rounded-xl px-6 text-sm font-semibold transition-transform active:scale-[0.98] hover:opacity-90"
            >
              Select photos
            </button>
          </div>
        </SpotlightSurface>
      ) : (
        <>
          {/* Full-Bleed Thumbnail Grid Directly (zero redundant "Selected: N" box above) */}
          <section data-testid="send-selected-photos-section" className="space-y-4">
            <div
              data-testid="send-selected-photos-grid"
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
              className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4"
            >
              {drafts.map((item, idx) => (
                <div
                  key={item.id}
                  className="group relative aspect-square overflow-hidden rounded-xl border border-black/[0.08] bg-black/[0.04] dark:border-white/[0.1] dark:bg-white/[0.05]"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewDraft(item)}
                    aria-label={`Preview ${item.name}`}
                    className="block h-full w-full cursor-pointer overflow-hidden"
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.name}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                  </button>

                  {item.liveMotionFrames && item.liveMotionFrames.length >= 2 && (
                    <span className="pointer-events-none absolute left-2 top-2 rounded-md bg-black/55 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-wider text-amber-200 backdrop-blur-sm">
                      LIVE
                    </span>
                  )}

                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/65 to-transparent"
                  />

                  <button
                    type="button"
                    onClick={() => onRemoveDraft(item.id)}
                    aria-label={`Remove ${item.name}`}
                    className="absolute right-2 top-2 flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-black"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>

                  <div className="absolute inset-x-2 bottom-1.5 flex items-center justify-between gap-1 text-[10.5px] text-white/95">
                    <span className="font-mono tabular-nums">{formatBytes(item.size)}</span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onReorderDraft(idx, -1)}
                        aria-label={`Move ${item.name} earlier`}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-black/45 hover:bg-black/75 disabled:opacity-30"
                      >
                        <ArrowLeft className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === drafts.length - 1}
                        onClick={() => onReorderDraft(idx, 1)}
                        aria-label={`Move ${item.name} later`}
                        className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md bg-black/45 hover:bg-black/75 disabled:opacity-30"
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
                  className={`theme-surface theme-muted-text flex aspect-square cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed p-4 text-center text-xs font-medium transition-colors hover:text-[#161413] dark:hover:text-[#F5F5F7] ${
                    isDragging ? 'ring-2 ring-[#161413]/30 dark:ring-white/30' : ''
                  }`}
                >
                  <ImagePlus className="h-5 w-5" />
                  <span>Add more</span>
                </button>
              )}
            </div>
          </section>

          {/* 2. Flat Editorial Transfer Details (no duplicate "Add more" box, no nested cards) */}
          <section
            data-testid="send-add-components-section"
            className="theme-divider space-y-4 border-t pt-5"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="transfer-name" className="theme-muted-text block text-xs font-medium">
                  Transfer name (optional)
                </label>
                <input
                  id="transfer-name"
                  type="text"
                  maxLength={80}
                  value={transferName}
                  onChange={(e) => setTransferName(e.target.value)}
                  placeholder="Weekend"
                  className="theme-composer-input mt-1.5 min-h-[42px] w-full rounded-xl border px-3 text-sm outline-none transition-colors focus:border-[#161413] dark:focus:border-white/50"
                />
              </div>
              <div>
                <label htmlFor="transfer-caption" className="theme-muted-text block text-xs font-medium">
                  Caption (optional)
                </label>
                <input
                  id="transfer-caption"
                  type="text"
                  maxLength={300}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="Add a note for your partner"
                  className="theme-composer-input mt-1.5 min-h-[42px] w-full rounded-xl border px-3 text-sm outline-none transition-colors focus:border-[#161413] dark:focus:border-white/50"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() => setShowSettings((s) => !s)}
              className="theme-muted-text inline-flex min-h-[38px] cursor-pointer items-center gap-2 text-xs font-medium hover:text-[#161413] dark:hover:text-[#F5F5F7]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Transfer options (expiration, downloads, quality)</span>
              {showSettings ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>

            {showSettings && (
              <div className="theme-divider space-y-4 border-t pt-4">
                <div>
                  <span className="theme-muted-text block text-xs font-medium">
                    Auto-expiration
                  </span>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {EXPIRATION_CHOICES.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setExpiration(opt.value)}
                        className={`min-h-[36px] cursor-pointer rounded-lg border px-3 text-xs font-medium transition-colors ${
                          expiration === opt.value
                            ? 'theme-primary-btn border-transparent'
                            : 'theme-surface-alt hover:opacity-85'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="viewing-mode-select" className="theme-muted-text block text-xs font-medium">
                      Viewing mode
                    </label>
                    <select
                      id="viewing-mode-select"
                      value={viewingMode}
                      onChange={(e) => setViewingMode(e.target.value as ViewingMode)}
                      className="theme-composer-input mt-1.5 min-h-[42px] w-full rounded-xl border px-3 text-sm outline-none"
                    >
                      <option value="normal">Normal viewing</option>
                      <option value="temporary">Temporary viewing (24h default)</option>
                      <option value="one_time">One-time view</option>
                    </select>
                  </div>

                  <div className="flex flex-col justify-center gap-2.5">
                    <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={allowDownload}
                        onChange={(e) => setAllowDownload(e.target.checked)}
                        className="h-4 w-4 rounded accent-[#161413] dark:accent-[#F5F5F7]"
                      />
                      <span>Allow partner to download &amp; ZIP</span>
                    </label>

                    <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                      <input
                        type="checkbox"
                        checked={compressImages}
                        onChange={(e) => setCompressImages(e.target.checked)}
                        className="h-4 w-4 rounded accent-[#161413] dark:accent-[#F5F5F7]"
                      />
                      <span>Compress large photos (saves data)</span>
                    </label>
                  </div>
                </div>
              </div>
            )}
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
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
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
