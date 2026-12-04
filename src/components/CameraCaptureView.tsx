import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { triggerHaptic } from '../lib/haptics';
import {
  buildCssFilterString,
  CAMERA_FACING_STORAGE_KEY,
  type CameraFacingMode,
  PHOTO_FILTER_PRESETS,
  type PhotoFilterPreset,
  processCameraFrameToBlob,
  processImageBlobWithOptions,
  resolveInitialCameraFacing,
} from '../lib/imageProcessing';
import { type LiveBatchStatus } from '../lib/liveCameraQueue';
import type { SelectedPhotoDraft } from '../types';

interface CameraCaptureViewProps {
  liveBatchStatus?: LiveBatchStatus;
  onAddAndGoToSend: (captured: SelectedPhotoDraft[]) => void;
  onInstantSendPhoto?: (draft: SelectedPhotoDraft) => void;
  onFlushLiveBatch?: () => void;
  onBack: () => void;
}

interface PendingShotState {
  draft: SelectedPhotoDraft;
  rawBlob: Blob;
  bakedFilter: PhotoFilterPreset;
  bakedEnhance: boolean;
  width: number;
  height: number;
}

function readSavedCameraFacing(): CameraFacingMode {
  try {
    return resolveInitialCameraFacing(window.localStorage.getItem(CAMERA_FACING_STORAGE_KEY));
  } catch {
    return 'user';
  }
}

function persistCameraFacing(mode: CameraFacingMode): void {
  try {
    window.localStorage.setItem(CAMERA_FACING_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

// Classic iPhone Camera 3-overlapping-circles Effects icon
const EffectsCirclesIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className={className} aria-hidden="true">
    <circle cx="12" cy="8.2" r="5" />
    <circle cx="8.6" cy="14.4" r="5" />
    <circle cx="15.4" cy="14.4" r="5" />
  </svg>
);

export const CameraCaptureView: React.FC<CameraCaptureViewProps> = ({
  liveBatchStatus,
  onAddAndGoToSend,
  onInstantSendPhoto,
  onFlushLiveBatch,
  onBack,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const filterBadgeTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const suppressScrollSelectUntilRef = useRef(0);
  const carouselDragRef = useRef<{
    pointerId: number;
    startX: number;
    startScrollLeft: number;
    didDrag: boolean;
  } | null>(null);

  const [facingMode, setFacingMode] = useState<CameraFacingMode>(() => readSavedCameraFacing());
  const [cameraActive, setCameraActive] = useState(false);
  const [filterPreset, setFilterPreset] = useState<PhotoFilterPreset>('original');
  const [filterStripOpen, setFilterStripOpen] = useState(true);
  const [enhanceOn, setEnhanceOn] = useState(true);
  const [instantSendMode, setInstantSendMode] = useState(Boolean(onInstantSendPhoto));
  const [captureFlash, setCaptureFlash] = useState(false);
  const [filterBadgeVisible, setFilterBadgeVisible] = useState(false);
  const [swipeDragX, setSwipeDragX] = useState(0);

  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [pendingShot, setPendingShot] = useState<PendingShotState | null>(null);
  const [capturedList, setCapturedList] = useState<SelectedPhotoDraft[]>([]);
  const [applyingFilter, setApplyingFilter] = useState(false);

  // Front camera is permanently mirrored by default; rear camera is unmirrored
  const isMirrored = facingMode === 'user';

  const previewCssFilter = useMemo(
    () => buildCssFilterString(filterPreset, enhanceOn),
    [filterPreset, enhanceOn],
  );

  const activeIndex = useMemo(() => {
    const idx = PHOTO_FILTER_PRESETS.findIndex((p) => p.id === filterPreset);
    return idx >= 0 ? idx : 0;
  }, [filterPreset]);

  const activePreset = PHOTO_FILTER_PRESETS[activeIndex] ?? PHOTO_FILTER_PRESETS[0];
  const prevPreset =
    PHOTO_FILTER_PRESETS[(activeIndex - 1 + PHOTO_FILTER_PRESETS.length) % PHOTO_FILTER_PRESETS.length];
  const nextPreset =
    PHOTO_FILTER_PRESETS[(activeIndex + 1) % PHOTO_FILTER_PRESETS.length];

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const startCamera = async (modeOverride?: CameraFacingMode) => {
    const targetMode = modeOverride ?? facingMode;
    setPermissionError(null);
    stopCamera();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPermissionError('Camera access is not supported on this browser or requires HTTPS.');
      return;
    }

    persistCameraFacing(targetMode);
    setFacingMode(targetMode);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: targetMode },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch {
      setPermissionError(
        'Camera permission was denied or no camera was found. Allow camera access in browser settings and try again.',
      );
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'camera' as PermissionName })
        .then((status) => {
          if (!cancelled && status.state === 'granted') {
            void startCamera(readSavedCameraFacing());
          }
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
      if (filterBadgeTimerRef.current !== null) {
        clearTimeout(filterBadgeTimerRef.current);
      }
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      stopCamera();
    };
  }, []);

  const centerCarouselOnPreset = useCallback((id: PhotoFilterPreset, smooth = true) => {
    const container = wheelRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>(`[data-filter-id="${id}"]`);
    if (!activeEl) return;
    suppressScrollSelectUntilRef.current = Date.now() + (smooth ? 360 : 80);
    const targetScrollLeft =
      activeEl.offsetLeft + activeEl.offsetWidth / 2 - container.clientWidth / 2;
    container.scrollTo({
      left: Math.max(0, targetScrollLeft),
      behavior: smooth ? 'smooth' : 'auto',
    });
  }, []);

  // Keep active circle centered in carousel whenever opened or filter changes via swipe/arrows
  useEffect(() => {
    if (!filterStripOpen) return;
    const id = requestAnimationFrame(() => {
      centerCarouselOnPreset(filterPreset, true);
    });
    return () => cancelAnimationFrame(id);
  }, [filterStripOpen, filterPreset, centerCarouselOnPreset]);

  const showBriefFilterLabel = () => {
    if (filterBadgeTimerRef.current !== null) {
      clearTimeout(filterBadgeTimerRef.current);
    }
    setFilterBadgeVisible(true);
    filterBadgeTimerRef.current = window.setTimeout(() => {
      setFilterBadgeVisible(false);
    }, 1150);
  };

  const cycleFilterBySwipe = (delta: -1 | 1) => {
    const nextIdx = (activeIndex + delta + PHOTO_FILTER_PRESETS.length) % PHOTO_FILTER_PRESETS.length;
    const chosen = PHOTO_FILTER_PRESETS[nextIdx];
    triggerHaptic(8);
    setFilterPreset(chosen.id);
    showBriefFilterLabel();
  };

  // Interactive Carousel scroll-to-center auto selection
  const handleCarouselScroll = () => {
    if (Date.now() < suppressScrollSelectUntilRef.current) return;
    if (scrollRafRef.current !== null) return;

    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const container = wheelRef.current;
      if (!container) return;
      const centerX = container.scrollLeft + container.clientWidth / 2;
      const buttons = container.querySelectorAll<HTMLElement>('[data-filter-id]');
      let closestId: PhotoFilterPreset | null = null;
      let closestDist = Infinity;

      buttons.forEach((btn) => {
        const btnCenter = btn.offsetLeft + btn.offsetWidth / 2;
        const dist = Math.abs(btnCenter - centerX);
        if (dist < closestDist) {
          closestDist = dist;
          closestId = btn.dataset.filterId as PhotoFilterPreset;
        }
      });

      if (closestId && closestId !== filterPreset) {
        triggerHaptic(5);
        setFilterPreset(closestId);
      }
    });
  };

  const handleCarouselPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return; // Touch scrolls natively
    const container = wheelRef.current;
    if (!container) return;
    carouselDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startScrollLeft: container.scrollLeft,
      didDrag: false,
    };
  };

  const handleCarouselPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = carouselDragRef.current;
    const container = wheelRef.current;
    if (!drag || !container || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    if (Math.abs(dx) > 6) {
      drag.didDrag = true;
      container.scrollLeft = drag.startScrollLeft - dx;
    }
  };

  const handleCarouselPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = carouselDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (drag.didDrag) {
      window.setTimeout(() => {
        if (carouselDragRef.current === null) return;
      }, 0);
    }
    window.setTimeout(() => {
      carouselDragRef.current = null;
    }, 50);
  };

  // Screen-wide Viewfinder Gesture Swipe-to-Filter
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('[data-testid="camera-filter-carousel"]')) {
      return;
    }
    swipeStartRef.current = { x: e.clientX, y: e.clientY };
    setSwipeDragX(0);
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.1) {
      setSwipeDragX(Math.max(-140, Math.min(140, dx)));
    }
  };

  const finishStageSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    setSwipeDragX(0);
    if (!start) return;

    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      cycleFilterBySwipe(dx < 0 ? 1 : -1);
    }
  };

  const handleSwitchCamera = () => {
    const next: CameraFacingMode = facingMode === 'environment' ? 'user' : 'environment';
    triggerHaptic(8);
    persistCameraFacing(next);
    setFacingMode(next);
    if (cameraActive) {
      void startCamera(next);
    }
  };

  const finalizeShotWithCurrentStyle = async (shot: PendingShotState): Promise<SelectedPhotoDraft> => {
    if (shot.bakedFilter === filterPreset && shot.bakedEnhance === enhanceOn) {
      return shot.draft;
    }
    const styledBlob = await processImageBlobWithOptions(shot.rawBlob, {
      filter: filterPreset,
      enhance: enhanceOn,
    });
    const file = new File([styledBlob], shot.draft.name, { type: 'image/jpeg' });
    URL.revokeObjectURL(shot.draft.previewUrl);
    return {
      ...shot.draft,
      file,
      size: file.size,
      previewUrl: URL.createObjectURL(styledBlob),
    };
  };

  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    triggerHaptic(12);
    setCaptureFlash(true);
    window.setTimeout(() => setCaptureFlash(false), 110);

    const processed = await processCameraFrameToBlob(video, {
      mirror: isMirrored,
      filter: instantSendMode ? filterPreset : 'original',
      enhance: instantSendMode ? enhanceOn : false,
    });
    if (!processed) return;

    const filename = `camera_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
    const file = new File([processed.blob], filename, { type: 'image/jpeg' });
    const draft: SelectedPhotoDraft = {
      id: crypto.randomUUID(),
      file,
      previewUrl: URL.createObjectURL(processed.blob),
      name: filename,
      size: file.size,
      mimeType: 'image/jpeg',
      isHeic: false,
      source: 'camera',
    };

    if (instantSendMode && onInstantSendPhoto) {
      // Non-blocking background enqueue so rapid burst shots are super fast
      onInstantSendPhoto(draft);
      return;
    }

    setPendingShot({
      draft,
      rawBlob: processed.blob,
      bakedFilter: 'original',
      bakedEnhance: false,
      width: processed.width,
      height: processed.height,
    });
  };

  const handleRetake = () => {
    if (pendingShot) {
      URL.revokeObjectURL(pendingShot.draft.previewUrl);
      setPendingShot(null);
    }
  };

  const handleKeepShot = async () => {
    if (!pendingShot || applyingFilter) return;
    setApplyingFilter(true);
    try {
      const styled = await finalizeShotWithCurrentStyle(pendingShot);
      setCapturedList((prev) => [...prev, styled]);
      setPendingShot(null);
    } finally {
      setApplyingFilter(false);
    }
  };

  const handleRemoveCaptured = (id: string) => {
    setCapturedList((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleDoneAndSend = async () => {
    if (applyingFilter) return;
    setApplyingFilter(true);
    try {
      const finalShots = pendingShot
        ? [...capturedList, await finalizeShotWithCurrentStyle(pendingShot)]
        : [...capturedList];
      stopCamera();
      onAddAndGoToSend(finalShots);
    } finally {
      setApplyingFilter(false);
    }
  };

  const handleExit = () => {
    stopCamera();
    onFlushLiveBatch?.();
    if (pendingShot) URL.revokeObjectURL(pendingShot.draft.previewUrl);
    for (const item of capturedList) {
      URL.revokeObjectURL(item.previewUrl);
    }
    onBack();
  };

  const incomingSwipePreset = swipeDragX < 0 ? nextPreset : prevPreset;

  return (
    <div
      data-testid="camera-fullscreen-stage"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-black text-white select-none"
    >
      {/* Full-Viewport Camera Viewfinder (Swipe horizontally anywhere on stage to switch filters) */}
      <div
        data-testid="camera-stage-surface"
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={finishStageSwipe}
        onPointerCancel={finishStageSwipe}
        style={{ touchAction: 'pan-y' }}
        className="relative flex-1 overflow-hidden bg-black"
      >
        {/* Live Camera Video (Front permanently mirrored) */}
        {cameraActive && !pendingShot && (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              transform: isMirrored ? 'scaleX(-1)' : undefined,
              filter: previewCssFilter,
            }}
            data-mirrored={isMirrored ? 'true' : 'false'}
            className="h-full w-full object-cover transition-[filter] duration-150"
          />
        )}

        {/* Captured Shot Preview */}
        {pendingShot && (
          <div className="flex h-full w-full items-center justify-center bg-black p-2">
            <div
              style={{ aspectRatio: `${pendingShot.width} / ${pendingShot.height}` }}
              className="relative max-h-full max-w-full overflow-hidden rounded-2xl bg-black"
            >
              <img
                src={pendingShot.draft.previewUrl}
                alt="Captured preview"
                style={{ filter: previewCssFilter }}
                className="h-full w-full object-contain transition-[filter] duration-150"
              />
            </div>
          </div>
        )}

        {/* Ready State (before camera opens) */}
        {!cameraActive && !pendingShot && (
          <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-white/10 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] backdrop-blur-xl">
              <Camera className="h-6 w-6" />
            </div>
            <p className="mt-4 font-display text-xl font-semibold">Camera ready</p>
            <p className="mt-1 text-xs text-zinc-400">
              {facingMode === 'user' ? 'Front camera · Mirrored' : 'Rear camera'} · {activePreset.label}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                data-testid="open-camera-button"
                onClick={() => void startCamera(facingMode)}
                className="min-h-[48px] cursor-pointer rounded-full bg-white px-7 text-sm font-semibold text-[#09090B] transition-transform active:scale-95 hover:bg-zinc-100"
              >
                Open {facingMode === 'user' ? 'Front' : 'Rear'} Camera
              </button>
              <button
                type="button"
                data-testid="camera-facing-pre-toggle"
                onClick={handleSwitchCamera}
                aria-label="Switch default camera"
                className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-full border border-white/25 bg-white/12 px-4 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] backdrop-blur-xl hover:bg-white/20"
              >
                <RefreshCw className="h-4 w-4" />
                <span>{facingMode === 'user' ? 'Front' : 'Rear'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Capture Flash */}
        {captureFlash && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-white/55" />
        )}

        {/* Real-Time Instagram/Snapchat-Style Gesture Swipe-to-Filter Overlay */}
        {Math.abs(swipeDragX) > 12 && (
          <div
            data-testid="camera-swipe-overlay"
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
          >
            {/* Soft Directional Refraction Wash */}
            <div
              className="absolute inset-y-0 w-24 opacity-45 blur-2xl"
              style={{
                background: incomingSwipePreset.swatchGradient,
                right: swipeDragX < 0 ? 0 : undefined,
                left: swipeDragX > 0 ? 0 : undefined,
              }}
            />
            <div
              style={{ transform: `translateX(${swipeDragX * 0.25}px)` }}
              className="flex items-center gap-3 rounded-full border border-white/30 bg-black/55 px-4 py-2 shadow-[0_12px_32px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.35)] backdrop-blur-2xl"
            >
              <span className="flex items-center gap-1 text-[11px] text-white/60">
                <ChevronLeft className="h-3.5 w-3.5" />
                {prevPreset.label}
              </span>
              <span className="flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-white">
                <span
                  className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60"
                  style={{ background: incomingSwipePreset.swatchGradient }}
                />
                {Math.abs(swipeDragX) >= 36 ? incomingSwipePreset.label : activePreset.label}
              </span>
              <span className="flex items-center gap-1 text-[11px] text-white/60">
                {nextPreset.label}
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </div>
          </div>
        )}

        {/* Brief Swipe Filter Settled Badge */}
        <AnimatePresence>
          {filterBadgeVisible && swipeDragX === 0 && (
            <motion.div
              data-testid="camera-swipe-settled-badge"
              initial={{ opacity: 0, scale: 0.9, y: -4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.16 }}
              className="pointer-events-none absolute left-1/2 top-16 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/25 bg-black/60 px-4 py-1.5 text-xs font-semibold tracking-wide text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] backdrop-blur-2xl"
            >
              <span
                className="h-2.5 w-2.5 rounded-full ring-1 ring-white/60"
                style={{ background: activePreset.swatchGradient }}
              />
              <span>{activePreset.label}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Floating Top Liquid-Glass Controls Inside Preview */}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2 sm:inset-x-5 sm:top-4">
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleExit}
              aria-label="Back from camera"
              data-testid="camera-back-button"
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-white/25 bg-black/45 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] backdrop-blur-2xl transition-colors hover:bg-black/65"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>

            {!pendingShot && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setEnhanceOn((e) => !e);
                }}
                aria-pressed={enhanceOn}
                className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium backdrop-blur-2xl transition-colors ${
                  enhanceOn
                    ? 'border-[#F4607E]/60 bg-[#F4607E] text-[#09090B] shadow-[0_6px_18px_rgba(244,96,126,0.35)]'
                    : 'border-white/25 bg-black/45 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-black/65'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>HQ</span>
              </button>
            )}
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            {liveBatchStatus && liveBatchStatus.total > 0 && (
              <span
                data-testid="camera-live-batch-status"
                className="rounded-full border border-white/25 bg-black/55 px-3 py-1.5 font-mono text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] backdrop-blur-2xl"
              >
                {liveBatchStatus.isBusy
                  ? `Sending ${liveBatchStatus.uploaded}/${liveBatchStatus.total}...`
                  : `${liveBatchStatus.uploaded} sent live`}
              </span>
            )}

            {onInstantSendPhoto && !pendingShot && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setInstantSendMode((m) => {
                    if (m) onFlushLiveBatch?.();
                    return !m;
                  });
                }}
                aria-pressed={instantSendMode}
                data-testid="camera-instant-toggle"
                className={`inline-flex h-9 cursor-pointer items-center gap-1 rounded-full border px-3 text-xs font-medium backdrop-blur-2xl transition-colors ${
                  instantSendMode
                    ? 'border-[#F4607E]/60 bg-[#F4607E]/90 text-[#09090B] shadow-[0_6px_18px_rgba(244,96,126,0.35)]'
                    : 'border-white/25 bg-black/45 text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-black/65'
                }`}
              >
                <Zap className="h-3.5 w-3.5" />
                <span>{instantSendMode ? 'Live' : 'Keep'}</span>
              </button>
            )}

            {(capturedList.length > 0 || pendingShot) && (
              <button
                type="button"
                disabled={applyingFilter}
                onClick={() => void handleDoneAndSend()}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-[#09090B] shadow-md disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send ({capturedList.length + (pendingShot ? 1 : 0)})</span>
              </button>
            )}
          </div>
        </div>

        {/* Permission Error Overlay */}
        {permissionError && (
          <div
            role="alert"
            className="absolute inset-x-4 top-16 z-30 mx-auto max-w-md rounded-2xl border border-red-400/40 bg-red-950/85 px-4 py-3 text-center text-xs text-red-100 backdrop-blur-xl"
          >
            {permissionError}
          </div>
        )}

        {/* Centered-Snap Interactive Swipe Filter Carousel & Minimizable Active Filter Pill */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex flex-col items-center px-3">
          <AnimatePresence mode="wait">
            {filterStripOpen ? (
              <motion.div
                key="interactive-filter-carousel"
                initial={{ opacity: 0, y: 14, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.96 }}
                transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                data-testid="camera-filter-strip"
                className="pointer-events-auto relative flex w-full max-w-md flex-col items-center"
              >
                {/* Interactive Filter Carousel Container with Center Lens Reticle */}
                <div
                  data-testid="camera-filter-carousel"
                  className="relative flex w-full items-center"
                >
                  {/* Fixed Center Selection Ring (slides stay inside this target as icons glide left/right) */}
                  <div
                    aria-hidden="true"
                    data-testid="camera-carousel-center-ring"
                    className="pointer-events-none absolute left-1/2 top-1/2 z-20 h-[54px] w-[54px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_24px_rgba(255,255,255,0.4),inset_0_1px_2px_rgba(255,255,255,0.75)]"
                  />

                  <div
                    ref={wheelRef}
                    onScroll={handleCarouselScroll}
                    onPointerDown={handleCarouselPointerDown}
                    onPointerMove={handleCarouselPointerMove}
                    onPointerUp={handleCarouselPointerUp}
                    onPointerCancel={handleCarouselPointerUp}
                    style={{ paddingInline: 'calc(50% - 22px)' }}
                    className="flex w-full snap-x snap-mandatory items-center gap-4 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
                  >
                    {PHOTO_FILTER_PRESETS.map((preset) => {
                      const selected = filterPreset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-filter-id={preset.id}
                          aria-pressed={selected}
                          aria-label={`Select ${preset.label} filter`}
                          data-testid={`camera-filter-${preset.id}`}
                          onClick={() => {
                            if (carouselDragRef.current?.didDrag) return;
                            triggerHaptic(8);
                            setFilterPreset(preset.id);
                            centerCarouselOnPreset(preset.id, true);
                            setFilterStripOpen(false);
                          }}
                          className="flex shrink-0 snap-center cursor-pointer flex-col items-center focus:outline-none"
                        >
                          <span
                            className={`flex h-11 w-11 items-center justify-center rounded-full border border-white/35 shadow-[0_6px_16px_rgba(0,0,0,0.45)] transition-transform duration-150 ${
                              selected ? 'scale-110' : 'scale-90 opacity-75 hover:opacity-100'
                            }`}
                            style={{ background: preset.swatchGradient }}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Centered Active Filter Label + Collapse Control */}
                <div className="mt-1 flex items-center gap-2 rounded-full border border-white/25 bg-black/55 px-3 py-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] backdrop-blur-2xl">
                  <button
                    type="button"
                    onClick={() => cycleFilterBySwipe(-1)}
                    aria-label="Previous filter"
                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span
                    data-testid="camera-selected-filter-label"
                    className="min-w-[64px] text-center text-[11px] font-semibold tracking-wide text-white"
                  >
                    {activePreset.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => cycleFilterBySwipe(1)}
                    aria-label="Next filter"
                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <span className="h-3 w-px bg-white/25" />
                  <button
                    type="button"
                    onClick={() => setFilterStripOpen(false)}
                    aria-label="Minimize filters"
                    className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-white/80 hover:bg-white/15 hover:text-white"
                  >
                    <ChevronDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              </motion.div>
            ) : (
              <motion.button
                key="interactive-filter-minimized"
                type="button"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.14 }}
                data-testid="camera-filter-toggle"
                onClick={() => {
                  triggerHaptic(6);
                  setFilterStripOpen(true);
                }}
                aria-expanded={false}
                className="pointer-events-auto inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-white/25 bg-black/55 px-3.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] backdrop-blur-2xl transition-colors hover:bg-black/75"
              >
                <span
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-white/50"
                  style={{ background: activePreset.swatchGradient }}
                />
                <span data-testid="camera-selected-filter-label">{activePreset.label}</span>
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Saved Batch Thumbnails Strip (only if user keeps multiple shots) */}
      {capturedList.length > 0 && !pendingShot && (
        <div className="flex items-center gap-2 overflow-x-auto border-t border-white/10 bg-[#0D0D11] px-4 py-2">
          {capturedList.map((shot) => (
            <div key={shot.id} className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg">
              <img src={shot.previewUrl} alt={shot.name} className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => handleRemoveCaptured(shot.id)}
                aria-label={`Discard ${shot.name}`}
                className="absolute right-0.5 top-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-black/75 text-white"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Minimal Native Camera Bottom Control Bar */}
      {pendingShot ? (
        <div className="pb-safe flex items-center justify-center gap-3 border-t border-white/10 bg-black px-5 py-4">
          <button
            type="button"
            onClick={handleRetake}
            className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full border border-white/25 px-5 text-sm font-medium text-white hover:bg-white/10"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Retake</span>
          </button>
          <button
            type="button"
            disabled={applyingFilter}
            onClick={() => void handleKeepShot()}
            className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full bg-white px-6 text-sm font-semibold text-[#09090B] hover:bg-zinc-100 disabled:opacity-60"
          >
            <Check className="h-4 w-4" />
            <span>{applyingFilter ? 'Styling...' : 'Keep photo'}</span>
          </button>
        </div>
      ) : cameraActive ? (
        <div className="pb-safe flex items-center justify-between border-t border-white/10 bg-black px-6 py-4">
          <button
            type="button"
            onClick={handleSwitchCamera}
            aria-label="Switch camera"
            data-testid="camera-switch-facing"
            className="inline-flex min-h-[44px] min-w-[82px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)] backdrop-blur-xl hover:bg-white/18"
          >
            <RefreshCw className="h-4 w-4" />
            <span>{facingMode === 'environment' ? 'Rear' : 'Front'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCapture()}
            aria-label={instantSendMode ? 'Capture and send immediately' : 'Capture photo'}
            data-testid="camera-shutter-button"
            className="relative flex h-[68px] w-[68px] cursor-pointer items-center justify-center rounded-full border-4 border-white/50 bg-white text-[#09090B] shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-transform active:scale-90"
          >
            <span
              className={`h-[52px] w-[52px] rounded-full border-2 ${
                instantSendMode ? 'border-[#E54868] bg-[#F4607E]/15' : 'border-[#09090B]'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(6);
              setFilterStripOpen((o) => !o);
            }}
            aria-label="Toggle filter effects"
            aria-expanded={filterStripOpen}
            data-testid="camera-effects-button"
            className={`inline-flex min-h-[44px] min-w-[82px] cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3.5 text-xs font-medium backdrop-blur-xl transition-colors ${
              filterStripOpen || filterPreset !== 'original'
                ? 'border-amber-300/65 bg-amber-300/18 text-amber-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
                : 'border-white/25 bg-white/10 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-white/18'
            }`}
          >
            <EffectsCirclesIcon className="h-4 w-4" />
            <span>{filterPreset === 'original' ? 'Effects' : activePreset.label}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
};
