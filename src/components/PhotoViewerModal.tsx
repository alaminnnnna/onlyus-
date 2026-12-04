import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Heart, Maximize2, Minimize2, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { decryptLivePhotoMedia, decryptPhotoToBlob, triggerBlobDownload } from '../lib/download';
import { triggerHaptic } from '../lib/haptics';
import type { PhotoRecord } from '../types';
import { ConfirmDialog } from './ConfirmDialog';

interface PhotoViewerModalProps {
  photos: PhotoRecord[];
  initialPhoto: PhotoRecord;
  currentUserId: string;
  roomKey: CryptoKey | null;
  onClose: () => void;
  onToggleFavorite: (photoId: string) => Promise<void> | void;
  onDeletePhoto: (photoId: string) => Promise<void>;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

export const PhotoViewerModal: React.FC<PhotoViewerModalProps> = ({
  photos,
  initialPhoto,
  currentUserId,
  roomKey,
  onClose,
  onToggleFavorite,
  onDeletePhoto,
  onToast,
}) => {
  const [index, setIndex] = useState(() => {
    const idx = photos.findIndex((p) => p.id === initialPhoto.id);
    return idx >= 0 ? idx : 0;
  });
  const [zoomOriginal, setZoomOriginal] = useState(false);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [motionFrames, setMotionFrames] = useState<string[] | null>(null);
  const [isPlayingLive, setIsPlayingLive] = useState(false);
  const [liveFrameIndex, setLiveFrameIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const touchStartX = useRef<number | null>(null);
  const viewedOneTimeIds = useRef<Set<string>>(new Set());
  const liveLoopTimerRef = useRef<number | null>(null);
  const liveHoldTimerRef = useRef<number | null>(null);

  const photo = photos[index] ?? initialPhoto;
  const canDownload = Boolean(photo.allow_download || photo.sender_id === currentUserId);

  const stopLivePlayback = () => {
    if (liveLoopTimerRef.current !== null) {
      clearInterval(liveLoopTimerRef.current);
      liveLoopTimerRef.current = null;
    }
    setIsPlayingLive(false);
    setLiveFrameIndex(0);
  };

  const playLiveMotionClip = (frames: string[], holdIndefinite = false) => {
    if (!frames || frames.length < 2) return;
    stopLivePlayback();
    triggerHaptic(8);
    setIsPlayingLive(true);
    let idx = 0;
    setLiveFrameIndex(0);
    liveLoopTimerRef.current = window.setInterval(() => {
      idx += 1;
      if (idx >= frames.length) {
        if (holdIndefinite) {
          idx = 0;
        } else {
          stopLivePlayback();
          return;
        }
      }
      setLiveFrameIndex(idx);
    }, 95);
  };

  useEffect(() => {
    if (!roomKey || !photo) return;
    let cancelled = false;
    let createdUrl: string | null = null;
    const ctrl = new AbortController();

    stopLivePlayback();
    setLoading(true);
    setError(null);
    setImageUrl(null);
    setMotionFrames(null);
    setZoomOriginal(false);

    decryptLivePhotoMedia(photo, roomKey, ctrl.signal)
      .then(({ stillBlob, motionFrames: frames }) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(stillBlob);
        setImageUrl(createdUrl);
        setMotionFrames(frames);
        setLoading(false);

        if (frames && frames.length >= 2) {
          playLiveMotionClip(frames, false);
        }

        if (photo.sender_id !== currentUserId) {
          void api.markPhotoViewed(photo.id, false).catch(() => {});
          if (photo.viewing_mode === 'one_time') {
            viewedOneTimeIds.current.add(photo.id);
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to decrypt photo.');
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      ctrl.abort();
      stopLivePlayback();
      if (liveHoldTimerRef.current !== null) {
        clearTimeout(liveHoldTimerRef.current);
      }
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photo.id, roomKey, currentUserId]);

  const handleCloseWithCleanup = async () => {
    for (const id of viewedOneTimeIds.current) {
      try {
        await api.markPhotoViewed(id, true);
      } catch {
        // Ignore cleanup failure
      }
    }
    onClose();
  };

  const goPrev = () => {
    setIndex((i) => (i > 0 ? i - 1 : i));
  };

  const goNext = () => {
    setIndex((i) => (i < photos.length - 1 ? i + 1 : i));
  };

  const [togglingFavorite, setTogglingFavorite] = useState(false);

  const handleToggleFavoriteClick = async () => {
    if (!photo || togglingFavorite) return;
    triggerHaptic(15);
    setTogglingFavorite(true);
    try {
      await onToggleFavorite(photo.id);
    } finally {
      setTogglingFavorite(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void handleCloseWithCleanup();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'f' || e.key === 'F') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') {
          void handleToggleFavoriteClick();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [photos.length, photo?.id, togglingFavorite]);

  const handleDownload = async () => {
    if (!roomKey) return;
    try {
      const blob = await decryptPhotoToBlob(photo, roomKey, false, true);
      triggerBlobDownload(blob, photo.original_filename);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      const targetId = photo.id;
      await onDeletePhoto(targetId);
      setConfirmDelete(false);
      if (photos.length <= 1) {
        onClose();
      } else if (index >= photos.length - 1) {
        setIndex(Math.max(0, photos.length - 2));
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete photo.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex flex-col bg-black text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Fullscreen photo viewer"
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const diff = endX - touchStartX.current;
        if (diff > 55) goPrev();
        else if (diff < -55) goNext();
        touchStartX.current = null;
      }}
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-4 bg-black/70 px-4 py-3 backdrop-blur-sm">
        <div className="min-w-0">
          <p className="font-mono text-xs tabular-nums text-zinc-300">
            {index + 1} of {photos.length} · From {photo.sender_name}
          </p>
          {photo.caption && (
            <p className="mt-0.5 truncate text-xs text-zinc-400">{photo.caption}</p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={togglingFavorite}
            onClick={() => void handleToggleFavoriteClick()}
            aria-label={photo.favorite ? 'Remove from favorites' : 'Add to favorites'}
            aria-pressed={Boolean(photo.favorite)}
            data-testid="viewer-favorite-button"
            className={`flex h-10 w-10 items-center justify-center rounded-full transition-all active:scale-90 ${
              photo.favorite
                ? 'bg-[#E1566E]/20 text-[#E1566E] hover:bg-[#E1566E]/30'
                : 'bg-white/10 text-white hover:bg-white/20'
            }`}
          >
            <Heart className={`h-4 w-4 transition-transform ${photo.favorite ? 'scale-110 fill-[#E1566E]' : ''}`} />
          </button>

          <button
            type="button"
            onClick={() => setZoomOriginal((z) => !z)}
            aria-label={zoomOriginal ? 'Fit to screen' : 'View original size'}
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
          >
            {zoomOriginal ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>

          {canDownload && (
            <button
              type="button"
              onClick={() => void handleDownload()}
              aria-label="Download photo"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
            >
              <Download className="h-4 w-4" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            aria-label="Delete photo"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-red-300 hover:bg-red-500/30"
          >
            <Trash2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => void handleCloseWithCleanup()}
            aria-label="Close viewer"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Image Canvas */}
      <div className="relative flex flex-1 items-center justify-center overflow-auto">
        {loading && (
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white" />
        )}
        {error && <p className="px-6 text-center text-sm text-red-300">{error}</p>}
        {!loading && !error && imageUrl && (
          <div className="relative flex max-h-full max-w-full items-center justify-center">
            <img
              src={
                isPlayingLive && motionFrames?.[liveFrameIndex]
                  ? motionFrames[liveFrameIndex]
                  : imageUrl
              }
              alt={photo.caption || photo.original_filename}
              className={`${
                zoomOriginal
                  ? 'max-w-none cursor-zoom-out'
                  : 'max-h-full max-w-full cursor-zoom-in object-contain'
              } transition-transform duration-200 ${isPlayingLive ? 'scale-[1.015]' : ''}`}
              onPointerDown={() => {
                if (!motionFrames || motionFrames.length < 2) return;
                liveHoldTimerRef.current = window.setTimeout(() => {
                  playLiveMotionClip(motionFrames, true);
                }, 220);
              }}
              onPointerUp={() => {
                if (liveHoldTimerRef.current !== null) {
                  clearTimeout(liveHoldTimerRef.current);
                  liveHoldTimerRef.current = null;
                }
                if (isPlayingLive) stopLivePlayback();
              }}
              onPointerLeave={() => {
                if (liveHoldTimerRef.current !== null) {
                  clearTimeout(liveHoldTimerRef.current);
                  liveHoldTimerRef.current = null;
                }
                if (isPlayingLive) stopLivePlayback();
              }}
              onClick={() => {
                if (!isPlayingLive) setZoomOriginal((z) => !z);
              }}
            />

            {motionFrames && motionFrames.length >= 2 && (
              <button
                type="button"
                data-testid="viewer-live-photo-badge"
                onClick={(e) => {
                  e.stopPropagation();
                  if (isPlayingLive) stopLivePlayback();
                  else playLiveMotionClip(motionFrames, false);
                }}
                aria-label="Play Live Photo motion"
                className={`absolute left-3 top-3 inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold tracking-wider backdrop-blur-md transition-colors ${
                  isPlayingLive
                    ? 'border-amber-300/70 bg-amber-300/20 text-amber-200'
                    : 'border-white/25 bg-black/55 text-white hover:bg-black/75'
                }`}
              >
                <span className="relative flex h-3 w-3 items-center justify-center">
                  <span
                    className={`absolute inset-0 rounded-full border border-dashed border-current ${
                      isPlayingLive ? 'animate-spin' : ''
                    }`}
                  />
                  <span className="h-1 w-1 rounded-full bg-current" />
                </span>
                <span>LIVE</span>
              </button>
            )}
          </div>
        )}

        {index > 0 && (
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous photo"
            className="absolute left-3 top-1/2 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 sm:flex"
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
        )}
        {index < photos.length - 1 && (
          <button
            type="button"
            onClick={goNext}
            aria-label="Next photo"
            className="absolute right-3 top-1/2 hidden h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 sm:flex"
          >
            <ChevronRight className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Bottom Caption / Metadata */}
      <div className="flex items-center justify-between bg-black/70 px-4 py-2.5 text-xs text-zinc-400">
        <span className="truncate">{photo.original_filename}</span>
        {!canDownload && <span>Downloads disabled by sender</span>}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this photo?"
        description="This permanently deletes the photo for both you and your partner."
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>,
    document.body,
  );
};
