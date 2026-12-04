import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CameraPreferences } from '../lib/cameraSettings';
import { triggerHaptic } from '../lib/haptics';
import {
  buildCssFilterString,
  calculateObjectCoverCrop,
  CAMERA_FACING_STORAGE_KEY,
  type CameraFacingMode,
  DEFAULT_STYLE_ADJUSTMENTS,
  PHOTO_FILTER_PRESETS,
  type PhotoFilterPreset,
  type PhotographicStyleAdjustments,
  processCameraFrameToBlob,
  processImageBlobWithOptions,
  resolveInitialCameraFacing,
} from '../lib/imageProcessing';
import { type LiveBatchStatus } from '../lib/liveCameraQueue';
import type { SelectedPhotoDraft } from '../types';

interface CameraCaptureViewProps {
  cameraPrefs: CameraPreferences;
  onToggleLivePhoto?: () => void;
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
  bakedAdjustments: PhotographicStyleAdjustments;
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
    // Ignore storage errors
  }
}

// iPhone Photographic Styles / Effects overlapping circles icon
const EffectsCirclesIcon: React.FC<{ className?: string }> = ({ className = 'h-4 w-4' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className={className} aria-hidden="true">
    <circle cx="12" cy="8.2" r="5" />
    <circle cx="8.6" cy="14.4" r="5" />
    <circle cx="15.4" cy="14.4" r="5" />
  </svg>
);

// Concentric Live Photo ring indicator icon
const LivePhotoRingsIcon: React.FC<{ active?: boolean; className?: string }> = ({
  active = false,
  className = 'h-4 w-4',
}) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className={className} aria-hidden="true">
    <circle cx="12" cy="12" r="9" strokeDasharray={active ? undefined : '2.6 2.6'} />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1.6" fill="currentColor" />
  </svg>
);

const DOT_ROWS = 9;
const DOT_COLS = 9;

export const CameraCaptureView: React.FC<CameraCaptureViewProps> = ({
  cameraPrefs,
  onToggleLivePhoto,
  liveBatchStatus,
  onAddAndGoToSend,
  onInstantSendPhoto,
  onFlushLiveBatch,
  onBack,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const motionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const motionBufferRef = useRef<string[]>([]);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const filterBadgeTimerRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<CameraFacingMode>(() => readSavedCameraFacing());
  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(true);
  const [filterPreset, setFilterPreset] = useState<PhotoFilterPreset>('original');
  const [styleAdjustments, setStyleAdjustments] = useState<PhotographicStyleAdjustments>({
    ...DEFAULT_STYLE_ADJUSTMENTS,
  });
  const [stylesPadOpen, setStylesPadOpen] = useState(true);
  const [captureFlash, setCaptureFlash] = useState(false);
  const [liveBadgePulse, setLiveBadgePulse] = useState(false);
  const [filterBadgeVisible, setFilterBadgeVisible] = useState(false);
  const [swipeDragX, setSwipeDragX] = useState(0);

  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [pendingShot, setPendingShot] = useState<PendingShotState | null>(null);
  const [capturedList, setCapturedList] = useState<SelectedPhotoDraft[]>([]);
  const [applyingFilter, setApplyingFilter] = useState(false);

  // Settings-driven behavior (controlled cleanly in SettingsView)
  const enhanceOn = cameraPrefs.hqEnhance;
  const instantSendMode = Boolean(onInstantSendPhoto) && cameraPrefs.instantLiveSend;
  const livePhotoEnabled = cameraPrefs.livePhotoMotion;

  // Front camera is permanently mirrored by default; rear camera is unmirrored
  const isMirrored = facingMode === 'user';

  const previewCssFilter = useMemo(
    () => buildCssFilterString(filterPreset, enhanceOn, styleAdjustments),
    [filterPreset, enhanceOn, styleAdjustments],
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
    motionBufferRef.current = [];
    setCameraActive(false);
  };

  const startCamera = useCallback(async (modeOverride?: CameraFacingMode) => {
    const targetMode = modeOverride ?? facingMode;
    setPermissionError(null);
    setStartingCamera(true);
    stopCamera();

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setPermissionError('Camera access is not supported on this browser or requires HTTPS.');
      setStartingCamera(false);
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
      setStartingCamera(false);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch {
      setStartingCamera(false);
      setPermissionError(
        'Allow camera access in your browser settings, then tap Retry.',
      );
    }
  }, [facingMode]);

  // Automatically open camera on mount (no useless "Camera ready" gate)
  useEffect(() => {
    void startCamera(readSavedCameraFacing());
    return () => {
      if (filterBadgeTimerRef.current !== null) {
        clearTimeout(filterBadgeTimerRef.current);
      }
      stopCamera();
    };
  }, []);

  // Rolling Live Photo ring buffer (~1.1s compact motion frames when Live Photo Motion is enabled)
  const captureLightweightMotionFrame = useCallback((): string | null => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const rect = video.getBoundingClientRect();
    const { sx, sy, sw, sh } = calculateObjectCoverCrop(
      video.videoWidth,
      video.videoHeight,
      rect.width,
      rect.height,
    );
    const targetW = 240;
    const targetH = Math.max(120, Math.round((targetW * sh) / Math.max(1, sw)));
    let canvas = motionCanvasRef.current;
    if (!canvas) {
      canvas = document.createElement('canvas');
      motionCanvasRef.current = canvas;
    }
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    if ('filter' in ctx && previewCssFilter !== 'none') {
      ctx.filter = previewCssFilter;
    } else if ('filter' in ctx) {
      ctx.filter = 'none';
    }
    ctx.save();
    if (isMirrored) {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
    ctx.restore();
    return canvas.toDataURL('image/jpeg', 0.62);
  }, [isMirrored, previewCssFilter]);

  useEffect(() => {
    if (!cameraActive || pendingShot || !livePhotoEnabled) {
      motionBufferRef.current = [];
      return;
    }
    const timer = window.setInterval(() => {
      const frame = captureLightweightMotionFrame();
      if (!frame) return;
      const buf = motionBufferRef.current;
      buf.push(frame);
      if (buf.length > 9) {
        buf.shift();
      }
    }, 125);
    return () => clearInterval(timer);
  }, [cameraActive, pendingShot, livePhotoEnabled, captureLightweightMotionFrame]);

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

  // Screen-wide Viewfinder Gesture Swipe-to-Filter
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (target.closest('button') || target.closest('[data-testid="ios-style-pad"]')) {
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

  // 2D Tone / Color iOS Photographic Styles Pad interaction
  const updatePadFromPointer = (clientX: number, clientY: number) => {
    const pad = padRef.current;
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const nextColor = Math.round((nx - 0.5) * 200);
    const nextTone = Math.round((0.5 - ny) * 200);
    setStyleAdjustments((prev) => ({
      ...prev,
      tone: nextTone,
      color: nextColor,
    }));
  };

  const updatePaletteFromPointer = (clientX: number) => {
    const slider = sliderRef.current;
    if (!slider) return;
    const rect = slider.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    setStyleAdjustments((prev) => ({
      ...prev,
      palette: Math.round(nx * 100),
    }));
  };

  const handleResetStyles = () => {
    triggerHaptic(8);
    setFilterPreset('original');
    setStyleAdjustments({ ...DEFAULT_STYLE_ADJUSTMENTS });
  };

  const handleSwitchCamera = () => {
    const next: CameraFacingMode = facingMode === 'environment' ? 'user' : 'environment';
    triggerHaptic(8);
    persistCameraFacing(next);
    setFacingMode(next);
    void startCamera(next);
  };

  const finalizeShotWithCurrentStyle = async (shot: PendingShotState): Promise<SelectedPhotoDraft> => {
    const sameAdj =
      shot.bakedAdjustments.tone === styleAdjustments.tone &&
      shot.bakedAdjustments.color === styleAdjustments.color &&
      shot.bakedAdjustments.palette === styleAdjustments.palette;
    if (shot.bakedFilter === filterPreset && shot.bakedEnhance === enhanceOn && sameAdj) {
      return shot.draft;
    }
    const styledBlob = await processImageBlobWithOptions(shot.rawBlob, {
      filter: filterPreset,
      enhance: enhanceOn,
      styleAdjustments,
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

    const bufferedFrames = livePhotoEnabled ? [...motionBufferRef.current] : [];
    if (livePhotoEnabled) {
      const currentFrame = captureLightweightMotionFrame();
      if (currentFrame) bufferedFrames.push(currentFrame);
      setLiveBadgePulse(true);
      window.setTimeout(() => setLiveBadgePulse(false), 650);
    }

    const processed = await processCameraFrameToBlob(video, {
      mirror: isMirrored,
      filter: instantSendMode ? filterPreset : 'original',
      enhance: instantSendMode ? enhanceOn : false,
      styleAdjustments: instantSendMode ? styleAdjustments : undefined,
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
      liveMotionFrames: bufferedFrames.length >= 2 ? bufferedFrames : undefined,
    };

    if (instantSendMode && onInstantSendPhoto) {
      onInstantSendPhoto(draft);
      return;
    }

    setPendingShot({
      draft,
      rawBlob: processed.blob,
      bakedFilter: 'original',
      bakedEnhance: false,
      bakedAdjustments: { ...DEFAULT_STYLE_ADJUSTMENTS },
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
  const padThumbLeftPct = ((styleAdjustments.color + 100) / 200) * 100;
  const padThumbTopPct = ((100 - styleAdjustments.tone) / 200) * 100;
  const isStyleModified =
    filterPreset !== 'original' ||
    styleAdjustments.tone !== 0 ||
    styleAdjustments.color !== 0 ||
    styleAdjustments.palette !== DEFAULT_STYLE_ADJUSTMENTS.palette;

  return (
    <div
      data-testid="camera-fullscreen-stage"
      className="theme-canvas fixed inset-0 z-50 flex flex-col overflow-hidden select-none"
    >
      {/* Top Bar: Theme-Aware Chrome + iOS Tone/Color/Palette Live Readout */}
      <header className="pt-safe flex shrink-0 items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
        <button
          type="button"
          onClick={handleExit}
          aria-label="Back from camera"
          data-testid="camera-back-button"
          className="theme-surface-alt flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-opacity hover:opacity-80"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        {/* iOS Photographic Styles Readout Pill */}
        <div
          data-testid="camera-telemetry-bar"
          className="theme-surface flex items-center gap-3 rounded-full border px-3.5 py-1.5 font-mono text-[10.5px] font-semibold tracking-wider tabular-nums"
        >
          <span>
            <span className="theme-muted-text mr-1">TONE</span>
            {styleAdjustments.tone}
          </span>
          <span>
            <span className="theme-muted-text mr-1">COLOR</span>
            {styleAdjustments.color}
          </span>
          <span>
            <span className="theme-muted-text mr-1">PALETTE</span>
            {styleAdjustments.palette}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {liveBatchStatus && liveBatchStatus.total > 0 && (
            <span
              data-testid="camera-live-batch-status"
              className="theme-surface rounded-full border px-2.5 py-1 font-mono text-[10.5px] font-medium tabular-nums"
            >
              {liveBatchStatus.isBusy
                ? `${liveBatchStatus.uploaded}/${liveBatchStatus.total}`
                : `${liveBatchStatus.uploaded} sent`}
            </span>
          )}

          {onToggleLivePhoto && !pendingShot && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(8);
                onToggleLivePhoto();
              }}
              aria-pressed={livePhotoEnabled}
              aria-label="Toggle Live Photo motion"
              data-testid="camera-livephoto-toggle"
              className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border transition-colors ${
                livePhotoEnabled
                  ? 'border-amber-500/60 bg-amber-400/15 text-amber-600 dark:text-amber-300'
                  : 'theme-surface-alt theme-muted-text'
              }`}
            >
              <LivePhotoRingsIcon active={livePhotoEnabled} className="h-4.5 w-4.5" />
            </button>
          )}

          {(capturedList.length > 0 || pendingShot) && (
            <button
              type="button"
              disabled={applyingFilter}
              onClick={() => void handleDoneAndSend()}
              className="theme-primary-btn inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold shadow-sm disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{capturedList.length + (pendingShot ? 1 : 0)}</span>
            </button>
          )}
        </div>
      </header>

      {/* Center Viewfinder Stage (Framed cleanly on active theme canvas) */}
      <div className="relative mx-auto flex w-full max-w-lg flex-1 flex-col px-2.5 sm:px-4">
        <div
          data-testid="camera-stage-surface"
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={finishStageSwipe}
          onPointerCancel={finishStageSwipe}
          style={{ touchAction: 'pan-y' }}
          className="relative flex-1 overflow-hidden rounded-[28px] border border-black/[0.1] bg-[#0B0C10] shadow-[0_18px_42px_-18px_rgba(0,0,0,0.4)] dark:border-white/[0.12]"
        >
          {/* Live Camera Video */}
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

          {/* Captured Shot Review */}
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

          {/* Minimal Permission Fallback (Only shown if camera blocked or waiting on prompt; zero "Camera ready" slop) */}
          {!cameraActive && !pendingShot && (
            <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center text-white">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-white/20 bg-white/10">
                <Camera className="h-5 w-5 text-white/85" />
              </div>
              {permissionError ? (
                <>
                  <p className="mt-3 max-w-xs text-xs leading-relaxed text-zinc-300">
                    {permissionError}
                  </p>
                  <button
                    type="button"
                    data-testid="open-camera-button"
                    onClick={() => void startCamera(facingMode)}
                    className="mt-4 min-h-[42px] cursor-pointer rounded-full bg-white px-6 text-xs font-semibold text-[#09090B] transition-transform active:scale-95"
                  >
                    Retry Camera
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  data-testid="open-camera-button"
                  onClick={() => void startCamera(facingMode)}
                  className="mt-4 min-h-[42px] cursor-pointer rounded-full border border-white/25 bg-white/12 px-5 text-xs font-medium text-white backdrop-blur-md hover:bg-white/20"
                >
                  {startingCamera ? 'Starting camera...' : 'Open Camera'}
                </button>
              )}
            </div>
          )}

          {/* Rule-of-Thirds Fine Photographic Grid */}
          {!pendingShot && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3"
            >
              <span className="border-b border-r border-white/15" />
              <span className="border-b border-r border-white/15" />
              <span className="border-b border-white/15" />
              <span className="border-b border-r border-white/15" />
              <span className="border-b border-r border-white/15" />
              <span className="border-b border-white/15" />
              <span className="border-r border-white/15" />
              <span className="border-r border-white/15" />
              <span />
            </div>
          )}

          {/* Subtle Top Category & Live Pulse Indicator */}
          {!pendingShot && (
            <div className="pointer-events-none absolute inset-x-0 top-3.5 z-10 flex items-center justify-center gap-2">
              <span className="rounded-md border border-white/20 bg-black/55 px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-widest text-white backdrop-blur-md">
                {activePreset.category}
              </span>
              {liveBadgePulse && (
                <span className="rounded-md border border-amber-300/60 bg-amber-400/20 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider text-amber-200 backdrop-blur-md">
                  LIVE
                </span>
              )}
            </div>
          )}

          {/* Capture Flash */}
          {captureFlash && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-white/55" />
          )}

          {/* Gesture Swipe-to-Style Live Preview Pill */}
          {Math.abs(swipeDragX) > 12 && (
            <div
              data-testid="camera-swipe-overlay"
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
            >
              <div
                style={{ transform: `translateX(${swipeDragX * 0.25}px)` }}
                className="flex items-center gap-2.5 rounded-full border border-white/30 bg-black/60 px-4 py-2 text-xs font-semibold text-white shadow-xl backdrop-blur-2xl"
              >
                <span className="text-[11px] text-white/60">{prevPreset.label}</span>
                <span className="rounded-full bg-white/15 px-3 py-1">
                  {Math.abs(swipeDragX) >= 36 ? incomingSwipePreset.label : activePreset.label}
                </span>
                <span className="text-[11px] text-white/60">{nextPreset.label}</span>
              </div>
            </div>
          )}

          {/* Brief Style Settled Notification Pill */}
          <AnimatePresence>
            {filterBadgeVisible && swipeDragX === 0 && (
              <motion.div
                data-testid="camera-swipe-settled-badge"
                initial={{ opacity: 0, scale: 0.92, y: -4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94 }}
                transition={{ duration: 0.15 }}
                className="pointer-events-none absolute left-1/2 top-11 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/25 bg-black/60 px-3.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-white backdrop-blur-xl"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: activePreset.swatchGradient }}
                />
                <span>{activePreset.label}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bottom Inside Viewfinder: Active Style Label, Pager Dots & Shutter */}
          {!pendingShot && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3.5 z-20 flex flex-col items-center gap-2.5">
              {/* Active Style Pager */}
              <div className="pointer-events-auto flex flex-col items-center gap-1.5">
                <div className="flex items-center gap-1.5 rounded-md border border-white/20 bg-black/60 px-2.5 py-1 backdrop-blur-md">
                  <button
                    type="button"
                    onClick={() => cycleFilterBySwipe(-1)}
                    aria-label="Previous style"
                    className="flex h-4 w-4 cursor-pointer items-center justify-center text-white/75 hover:text-white"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span
                    data-testid="camera-selected-filter-label"
                    className="min-w-[78px] text-center font-mono text-[10.5px] font-semibold uppercase tracking-wider text-white"
                  >
                    {activePreset.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => cycleFilterBySwipe(1)}
                    aria-label="Next style"
                    className="flex h-4 w-4 cursor-pointer items-center justify-center text-white/75 hover:text-white"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* iOS Style Dots */}
                <div className="flex items-center gap-1.5">
                  {PHOTO_FILTER_PRESETS.map((preset) => {
                    const active = preset.id === filterPreset;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-testid={`camera-filter-${preset.id}`}
                        onClick={() => {
                          triggerHaptic(6);
                          setFilterPreset(preset.id);
                        }}
                        aria-label={`Select ${preset.label} style`}
                        aria-pressed={active}
                        className={`cursor-pointer rounded-full transition-all ${
                          active ? 'h-2 w-2 bg-white' : 'h-1.5 w-1.5 bg-white/40 hover:bg-white/70'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Shutter Button (Right at bottom of viewfinder like iOS 18 Camera Styles) */}
              {stylesPadOpen && cameraActive && (
                <button
                  type="button"
                  onClick={() => void handleCapture()}
                  aria-label={instantSendMode ? 'Capture and send immediately' : 'Capture photo'}
                  data-testid="camera-shutter-button"
                  className="pointer-events-auto relative flex h-[64px] w-[64px] cursor-pointer items-center justify-center rounded-full border-[3.5px] border-white/80 bg-white text-[#09090B] shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-transform active:scale-90"
                >
                  <span className="h-[52px] w-[52px] rounded-full border-2 border-black/15 bg-white" />
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Saved Batch Thumbnails Strip (when Keep mode accumulates shots) */}
      {capturedList.length > 0 && !pendingShot && (
        <div className="theme-divider flex items-center gap-2 overflow-x-auto border-t px-4 py-2">
          {capturedList.map((shot) => (
            <div key={shot.id} className="relative h-11 w-11 shrink-0 overflow-hidden rounded-lg">
              <img src={shot.previewUrl} alt={shot.name} className="h-full w-full object-cover" />
              <button
                type="button"
                onClick={() => handleRemoveCaptured(shot.id)}
                aria-label={`Discard ${shot.name}`}
                className="absolute right-0.5 top-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-black/75 text-white"
              >
                <Trash2 className="h-2.5 w-2.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Bottom Theme-Aware Control Deck */}
      {pendingShot ? (
        <div className="pb-safe flex items-center justify-center gap-3 px-5 py-4">
          <button
            type="button"
            onClick={handleRetake}
            className="theme-surface-alt inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full border px-5 text-sm font-medium transition-opacity hover:opacity-85"
          >
            <RotateCcw className="h-4 w-4" />
            <span>Retake</span>
          </button>
          <button
            type="button"
            disabled={applyingFilter}
            onClick={() => void handleKeepShot()}
            className="theme-primary-btn inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full px-6 text-sm font-semibold hover:opacity-90 disabled:opacity-60"
          >
            <Check className="h-4 w-4" />
            <span>{applyingFilter ? 'Styling...' : 'Keep photo'}</span>
          </button>
        </div>
      ) : stylesPadOpen ? (
        /* iOS Photographic Styles 2D Dot-Matrix Control Pad + Palette Slider */
        <div className="pb-safe mx-auto flex w-full max-w-lg items-center justify-between gap-3 px-5 pb-4 pt-3">
          {/* Left Circular Button: Switch Camera / Collapse */}
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => setStylesPadOpen(false)}
              aria-label="Hide style pad"
              data-testid="camera-effects-button"
              className="theme-surface-alt flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border transition-transform active:scale-90"
            >
              <X className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              onClick={handleSwitchCamera}
              aria-label="Switch camera"
              data-testid="camera-switch-facing"
              className="theme-surface-alt flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border transition-transform active:scale-90"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Center: 2D Dot-Matrix Touch Pad + Palette Intensity Slider */}
          <div className="flex flex-col items-center gap-2.5">
            <div
              ref={padRef}
              data-testid="ios-style-pad"
              role="application"
              aria-label="Photographic style tone and color grid"
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                updatePadFromPointer(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (e.buttons === 0) return;
                updatePadFromPointer(e.clientX, e.clientY);
              }}
              style={{ touchAction: 'none' }}
              className="relative h-[108px] w-[108px] cursor-crosshair overflow-hidden rounded-2xl border border-black/15 bg-gradient-to-br from-[#3A3532] via-[#262321] to-[#1A1817] p-2 shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)] dark:border-white/15"
            >
              {/* Subtle style tint wash inside pad */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 opacity-35"
                style={{ background: activePreset.swatchGradient }}
              />

              {/* 9x9 Architectural Dot Matrix */}
              <div className="relative z-10 grid h-full w-full grid-cols-9 grid-rows-9 place-items-center">
                {Array.from({ length: DOT_ROWS * DOT_COLS }).map((_, idx) => {
                  const row = Math.floor(idx / DOT_COLS);
                  const col = idx % DOT_COLS;
                  const dist = Math.hypot(
                    (col / (DOT_COLS - 1)) * 100 - padThumbLeftPct,
                    (row / (DOT_ROWS - 1)) * 100 - padThumbTopPct,
                  );
                  const near = dist < 24;
                  return (
                    <span
                      key={idx}
                      className={`rounded-full transition-opacity ${
                        near ? 'h-[3px] w-[3px] bg-white opacity-90' : 'h-[2px] w-[2px] bg-white/40'
                      }`}
                    />
                  );
                })}
              </div>

              {/* Draggable White Optical Thumb */}
              <span
                aria-hidden="true"
                style={{
                  left: `calc(${padThumbLeftPct}% - 6px)`,
                  top: `calc(${padThumbTopPct}% - 6px)`,
                }}
                className="pointer-events-none absolute z-20 h-3 w-3 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)] ring-2 ring-black/25"
              />
            </div>

            {/* Palette Intensity Pill Slider */}
            <div
              ref={sliderRef}
              data-testid="ios-palette-slider"
              role="slider"
              aria-label="Palette intensity"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={styleAdjustments.palette}
              tabIndex={0}
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                updatePaletteFromPointer(e.clientX);
              }}
              onPointerMove={(e) => {
                if (e.buttons === 0) return;
                updatePaletteFromPointer(e.clientX);
              }}
              style={{ touchAction: 'none' }}
              className="relative flex h-4 w-[108px] cursor-ew-resize items-center rounded-full border border-black/15 bg-black/75 p-0.5 dark:border-white/20"
            >
              <div
                aria-hidden="true"
                className="h-full rounded-full opacity-80"
                style={{
                  width: `${styleAdjustments.palette}%`,
                  background: activePreset.swatchGradient,
                }}
              />
              <span
                aria-hidden="true"
                style={{ left: `calc(${styleAdjustments.palette}% - 6px)` }}
                className="pointer-events-none absolute h-3.5 w-3.5 rounded-full bg-white shadow-sm ring-1 ring-black/20"
              />
            </div>
          </div>

          {/* Right Circular Button: Reset Style Adjustments */}
          <button
            type="button"
            onClick={handleResetStyles}
            disabled={!isStyleModified}
            aria-label="Reset photographic style"
            data-testid="camera-style-reset"
            className="theme-surface-alt flex h-11 w-11 cursor-pointer items-center justify-center rounded-full border transition-opacity hover:opacity-85 disabled:opacity-40"
          >
            <RotateCcw className="h-4.5 w-4.5" />
          </button>
        </div>
      ) : (
        /* Compact Theme-Aware Shutter Deck (when Styles Pad is minimized) */
        <div className="pb-safe mx-auto flex w-full max-w-lg items-center justify-between px-6 py-4">
          <button
            type="button"
            onClick={handleSwitchCamera}
            aria-label="Switch camera"
            data-testid="camera-switch-facing"
            className="theme-surface-alt inline-flex min-h-[44px] min-w-[82px] cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-opacity hover:opacity-85"
          >
            <RefreshCw className="h-4 w-4" />
            <span>{facingMode === 'environment' ? 'Rear' : 'Front'}</span>
          </button>

          {cameraActive && (
            <button
              type="button"
              onClick={() => void handleCapture()}
              aria-label={instantSendMode ? 'Capture and send immediately' : 'Capture photo'}
              data-testid="camera-shutter-button"
              className="theme-primary-btn relative flex h-[66px] w-[66px] cursor-pointer items-center justify-center rounded-full border-4 border-current/25 shadow-lg transition-transform active:scale-90"
            >
              <span className="h-[50px] w-[50px] rounded-full border-2 border-current/30 bg-white dark:bg-[#09090B]" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic(6);
              setStylesPadOpen(true);
            }}
            aria-label="Open photographic styles"
            aria-expanded={false}
            data-testid="camera-effects-button"
            className="theme-surface-alt inline-flex min-h-[44px] min-w-[82px] cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-opacity hover:opacity-85"
          >
            <EffectsCirclesIcon className="h-4 w-4" />
            <span>{filterPreset === 'original' ? 'Styles' : activePreset.label}</span>
          </button>
        </div>
      )}
    </div>
  );
};
