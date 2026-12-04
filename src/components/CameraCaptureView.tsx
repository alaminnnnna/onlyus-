import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ChevronLeft,
  Grid3x3,
  RefreshCw,
  RotateCcw,
  Send,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Timer,
  X,
  Zap,
} from 'lucide-react';
import { AnimatePresence, motion, type PanInfo, useReducedMotion } from 'motion/react';
import type {
  CameraAspectRatio,
  CameraPreferences,
  CameraTimerSeconds,
} from '../lib/cameraSettings';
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
  onUpdateCameraPrefs: (next: CameraPreferences) => void;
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

interface FlyingThumbState {
  id: string;
  url: string;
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

// SF-style thin 1.5px overlapping tone rings icon for Filters/Styles
const EffectsCirclesIcon: React.FC<{ className?: string }> = ({ className = 'h-5 w-5' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="8.2" r="4.8" />
    <circle cx="8.6" cy="14.2" r="4.8" />
    <circle cx="15.4" cy="14.2" r="4.8" />
  </svg>
);

// SF-style thin 1.5px concentric Live Photo glyph
const AppleLiveIcon: React.FC<{ active?: boolean; className?: string }> = ({
  active = false,
  className = 'h-5 w-5',
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9.2" strokeDasharray="2.1 2.1" />
    <circle cx="12" cy="12" r="5.4" />
    <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
    {!active && <line x1="4.5" y1="19.5" x2="19.5" y2="4.5" strokeWidth="1.6" />}
  </svg>
);

const DOT_ROWS = 9;
const DOT_COLS = 9;

const ASPECT_OPTIONS: Array<{ value: CameraAspectRatio; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: '4:3', label: '4:3' },
  { value: '16:9', label: '16:9' },
  { value: '1:1', label: '1:1' },
];

const TIMER_CYCLE: CameraTimerSeconds[] = [0, 3, 10];
const IOS_SPRING = { type: 'spring' as const, stiffness: 400, damping: 30 };

export const CameraCaptureView: React.FC<CameraCaptureViewProps> = ({
  cameraPrefs,
  onUpdateCameraPrefs,
  liveBatchStatus,
  onAddAndGoToSend,
  onInstantSendPhoto,
  onFlushLiveBatch,
  onBack,
}) => {
  const reducedMotion = Boolean(useReducedMotion());
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const padRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const motionCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const motionBufferRef = useRef<string[]>([]);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);

  const [facingMode, setFacingMode] = useState<CameraFacingMode>(() => readSavedCameraFacing());
  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(true);
  const [filterPreset, setFilterPreset] = useState<PhotoFilterPreset>('original');
  const [styleAdjustments, setStyleAdjustments] = useState<PhotographicStyleAdjustments>({
    ...DEFAULT_STYLE_ADJUSTMENTS,
  });

  // Closed by default so camera opens clean and immediate
  const [stylesPadOpen, setStylesPadOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  const [captureFlash, setCaptureFlash] = useState(false);
  const [isFlipping, setIsFlipping] = useState(false);
  const [flyingThumb, setFlyingThumb] = useState<FlyingThumbState | null>(null);
  const [liveBadgePulse, setLiveBadgePulse] = useState(false);
  const [hudLabelVisible, setHudLabelVisible] = useState(false);
  const [swipeDragX, setSwipeDragX] = useState(0);
  const [swipeDirection, setSwipeDirection] = useState<1 | -1>(1);
  const [countdownRemaining, setCountdownRemaining] = useState<number | null>(null);

  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [pendingShot, setPendingShot] = useState<PendingShotState | null>(null);
  const [capturedList, setCapturedList] = useState<SelectedPhotoDraft[]>([]);
  const [applyingFilter, setApplyingFilter] = useState(false);

  const enhanceOn = cameraPrefs.hqEnhance;
  const instantSendMode = Boolean(onInstantSendPhoto) && cameraPrefs.instantLiveSend;
  const livePhotoEnabled = cameraPrefs.livePhotoMotion;

  // Front camera stays mirrored by default; rear camera stays natural
  const isMirrored = facingMode === 'user';

  const activeIndex = useMemo(() => {
    const idx = PHOTO_FILTER_PRESETS.findIndex((p) => p.id === filterPreset);
    return idx >= 0 ? idx : 0;
  }, [filterPreset]);

  const activePreset = PHOTO_FILTER_PRESETS[activeIndex] ?? PHOTO_FILTER_PRESETS[0];
  const prevPreset =
    PHOTO_FILTER_PRESETS[(activeIndex - 1 + PHOTO_FILTER_PRESETS.length) % PHOTO_FILTER_PRESETS.length];
  const nextPreset =
    PHOTO_FILTER_PRESETS[(activeIndex + 1) % PHOTO_FILTER_PRESETS.length];

  const swipeTargetPreset = useMemo(() => {
    if (Math.abs(swipeDragX) < 16) return null;
    return swipeDragX < 0 ? nextPreset : prevPreset;
  }, [swipeDragX, nextPreset, prevPreset]);

  const previewCssFilter = useMemo(() => {
    if (swipeTargetPreset && Math.abs(swipeDragX) >= 34) {
      return buildCssFilterString(swipeTargetPreset.id, enhanceOn, styleAdjustments);
    }
    return buildCssFilterString(filterPreset, enhanceOn, styleAdjustments);
  }, [swipeTargetPreset, swipeDragX, filterPreset, enhanceOn, styleAdjustments]);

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

  const startCamera = useCallback(
    async (modeOverride?: CameraFacingMode) => {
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
        setPermissionError('Allow camera access in your browser settings, then tap Retry.');
      }
    },
    [facingMode],
  );

  // Launch camera immediately on mount
  useEffect(() => {
    void startCamera(readSavedCameraFacing());
    return () => {
      if (hudTimerRef.current !== null) clearTimeout(hudTimerRef.current);
      if (countdownTimerRef.current !== null) clearInterval(countdownTimerRef.current);
      stopCamera();
    };
  }, []);

  // Rolling Live Photo ring buffer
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

    const currentFilter = buildCssFilterString(filterPreset, enhanceOn, styleAdjustments);
    if ('filter' in ctx) {
      ctx.filter = currentFilter !== 'none' ? currentFilter : 'none';
    }
    ctx.save();
    if (isMirrored) {
      ctx.translate(targetW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
    ctx.restore();
    return canvas.toDataURL('image/jpeg', 0.62);
  }, [isMirrored, filterPreset, enhanceOn, styleAdjustments]);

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

  const showBriefTopStyleHud = () => {
    if (hudTimerRef.current !== null) {
      clearTimeout(hudTimerRef.current);
    }
    setHudLabelVisible(true);
    hudTimerRef.current = window.setTimeout(() => {
      setHudLabelVisible(false);
    }, 1150);
  };

  const stepFilterPreset = (delta: -1 | 1) => {
    const nextIdx = (activeIndex + delta + PHOTO_FILTER_PRESETS.length) % PHOTO_FILTER_PRESETS.length;
    const chosen = PHOTO_FILTER_PRESETS[nextIdx];
    setSwipeDirection(delta);
    triggerHaptic(10);
    setFilterPreset(chosen.id);
    if (!stylesPadOpen) {
      showBriefTopStyleHud();
    }
  };

  // Horizontal viewfinder swipe-to-filter gesture (1 preset at a time)
  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (
      target.closest('button') ||
      target.closest('header') ||
      target.closest('[data-testid="ios-style-pad"]') ||
      target.closest('[data-testid="ios-palette-slider"]') ||
      target.closest('[data-testid="ios-filter-carousel"]') ||
      target.closest('[data-testid="camera-settings-modal"]')
    ) {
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
    const dx = start ? e.clientX - start.x : 0;
    const dy = start ? e.clientY - start.y : 0;
    setSwipeDragX(0);
    if (!start) return;

    if (Math.abs(dx) > 34 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      stepFilterPreset(dx < 0 ? 1 : -1);
    }
  };

  // Non-scrolling single-item horizontal swipe handler inside Filter Sheet
  const handleCarouselDragEnd = (_e: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.x < -30 || info.velocity.x < -250) {
      stepFilterPreset(1);
    } else if (info.offset.x > 30 || info.velocity.x > 250) {
      stepFilterPreset(-1);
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
    triggerHaptic(10);
    setFilterPreset('original');
    setStyleAdjustments({ ...DEFAULT_STYLE_ADJUSTMENTS });
  };

  const handleSwitchCamera = () => {
    const next: CameraFacingMode = facingMode === 'environment' ? 'user' : 'environment';
    triggerHaptic(10);
    setIsFlipping(true);
    persistCameraFacing(next);
    setFacingMode(next);
    void startCamera(next).finally(() => {
      window.setTimeout(() => setIsFlipping(false), 180);
    });
  };

  const cycleTimer = () => {
    triggerHaptic(10);
    const idx = TIMER_CYCLE.indexOf(cameraPrefs.timerSeconds);
    const next = TIMER_CYCLE[(idx + 1) % TIMER_CYCLE.length];
    onUpdateCameraPrefs({ ...cameraPrefs, timerSeconds: next });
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

  const triggerCaptureVisualEffects = (previewUrl: string) => {
    setCaptureFlash(true);
    window.setTimeout(() => setCaptureFlash(false), 80);

    const flyId = crypto.randomUUID();
    setFlyingThumb({ id: flyId, url: previewUrl });
    window.setTimeout(() => {
      setFlyingThumb((curr) => (curr?.id === flyId ? null : curr));
    }, 460);
  };

  const executeShutterCapture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    triggerHaptic(10);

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

    const previewUrl = URL.createObjectURL(processed.blob);
    triggerCaptureVisualEffects(previewUrl);

    const filename = `camera_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`;
    const file = new File([processed.blob], filename, { type: 'image/jpeg' });
    const draft: SelectedPhotoDraft = {
      id: crypto.randomUUID(),
      file,
      previewUrl,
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

  const handleShutterTap = () => {
    if (countdownRemaining !== null) {
      if (countdownTimerRef.current !== null) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      setCountdownRemaining(null);
      return;
    }

    if (cameraPrefs.timerSeconds > 0) {
      let left: number = cameraPrefs.timerSeconds;
      setCountdownRemaining(left);
      triggerHaptic(10);
      countdownTimerRef.current = window.setInterval(() => {
        left -= 1;
        if (left <= 0) {
          if (countdownTimerRef.current !== null) {
            clearInterval(countdownTimerRef.current);
            countdownTimerRef.current = null;
          }
          setCountdownRemaining(null);
          void executeShutterCapture();
        } else {
          setCountdownRemaining(left);
          triggerHaptic(10);
        }
      }, 1000);
      return;
    }

    void executeShutterCapture();
  };

  const handleRetake = () => {
    triggerHaptic(10);
    if (pendingShot) {
      URL.revokeObjectURL(pendingShot.draft.previewUrl);
      setPendingShot(null);
    }
  };

  const handleKeepShot = async () => {
    triggerHaptic(10);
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

  const handleDoneAndSend = async () => {
    triggerHaptic(10);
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
    triggerHaptic(10);
    if (countdownTimerRef.current !== null) {
      clearInterval(countdownTimerRef.current);
    }
    stopCamera();
    onFlushLiveBatch?.();
    if (pendingShot) URL.revokeObjectURL(pendingShot.draft.previewUrl);
    for (const item of capturedList) {
      URL.revokeObjectURL(item.previewUrl);
    }
    onBack();
  };

  const handleSheetDragEnd = (_e: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 70 || info.velocity.y > 380) {
      triggerHaptic(10);
      setStylesPadOpen(false);
    }
  };

  const padThumbLeftPct = ((styleAdjustments.color + 100) / 200) * 100;
  const padThumbTopPct = ((100 - styleAdjustments.tone) / 200) * 100;
  const isStyleModified =
    filterPreset !== 'original' ||
    styleAdjustments.tone !== 0 ||
    styleAdjustments.color !== 0 ||
    styleAdjustments.palette !== DEFAULT_STYLE_ADJUSTMENTS.palette;

  const displayedHudPreset =
    swipeTargetPreset && Math.abs(swipeDragX) >= 34 ? swipeTargetPreset : activePreset;
  const showTopStyleHud = !stylesPadOpen && (Math.abs(swipeDragX) > 12 || hudLabelVisible);

  const viewfinderShapeClass =
    cameraPrefs.aspectRatio === '4:3'
      ? 'w-full max-w-md aspect-[3/4] max-h-full'
      : cameraPrefs.aspectRatio === '16:9'
        ? 'w-full max-w-md aspect-[9/16] max-h-full'
        : cameraPrefs.aspectRatio === '1:1'
          ? 'w-full max-w-md aspect-square max-h-full'
          : 'h-full w-full';

  return (
    <div
      data-testid="camera-fullscreen-stage"
      onPointerDown={handleStagePointerDown}
      onPointerMove={handleStagePointerMove}
      onPointerUp={finishStageSwipe}
      onPointerCancel={finishStageSwipe}
      style={{ touchAction: 'pan-y', perspective: 1200 }}
      className="ios-camera-root fixed inset-0 z-50 flex items-center justify-center overflow-hidden select-none"
    >
      {/* Centered 20px-Rounded Viewfinder Stage with 3D Flip + Blur */}
      <motion.div
        data-testid="camera-stage-surface"
        animate={
          reducedMotion
            ? undefined
            : {
                rotateY: isFlipping ? 90 : 0,
                scale: isFlipping ? 0.94 : 1,
                filter: isFlipping ? 'blur(8px)' : 'blur(0px)',
              }
        }
        transition={reducedMotion ? { duration: 0 } : IOS_SPRING}
        style={{ borderRadius: 'var(--ios-cam-radius)' }}
        className={`relative overflow-hidden bg-black ${viewfinderShapeClass}`}
      >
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

        {pendingShot && (
          <div className="flex h-full w-full items-center justify-center bg-black">
            <img
              src={pendingShot.draft.previewUrl}
              alt="Captured preview"
              style={{ filter: previewCssFilter }}
              className="h-full w-full object-cover transition-[filter] duration-150"
            />
          </div>
        )}

        {/* Minimal Camera Permission Fallback */}
        {!cameraActive && !pendingShot && (
          <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center text-white">
            <div className="ios-glass-pill flex h-12 w-12 items-center justify-center rounded-full">
              <Camera className="h-5 w-5 text-white/90" strokeWidth={1.5} />
            </div>
            {permissionError ? (
              <>
                <p className="mt-3 max-w-xs text-[13px] font-medium leading-relaxed text-white/75">
                  {permissionError}
                </p>
                <motion.button
                  whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                  transition={IOS_SPRING}
                  type="button"
                  data-testid="open-camera-button"
                  onClick={() => {
                    triggerHaptic(10);
                    void startCamera(facingMode);
                  }}
                  className="mt-4 min-h-[42px] cursor-pointer rounded-full bg-white px-6 text-[13px] font-semibold text-black"
                >
                  Retry Camera
                </motion.button>
              </>
            ) : (
              <motion.button
                whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                transition={IOS_SPRING}
                type="button"
                data-testid="open-camera-button"
                onClick={() => {
                  triggerHaptic(10);
                  void startCamera(facingMode);
                }}
                className="ios-glass-pill mt-4 min-h-[42px] cursor-pointer rounded-full px-5 text-[13px] font-medium"
              >
                {startingCamera ? 'Starting camera...' : 'Open Camera'}
              </motion.button>
            )}
          </div>
        )}

        {/* 1px White Rule-of-Thirds Grid (35% opacity, smooth fade in/out) */}
        <AnimatePresence>
          {!pendingShot && cameraPrefs.showGrid && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0.01 : 0.2 }}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3"
            >
              <span className="border-b border-r border-white/35" />
              <span className="border-b border-r border-white/35" />
              <span className="border-b border-white/35" />
              <span className="border-b border-r border-white/35" />
              <span className="border-b border-r border-white/35" />
              <span className="border-b border-white/35" />
              <span className="border-r border-white/35" />
              <span className="border-r border-white/35" />
              <span />
            </motion.div>
          )}
        </AnimatePresence>

        {/* 80ms Quick White Flash Overlay on Capture */}
        <AnimatePresence>
          {captureFlash && (
            <motion.div
              initial={{ opacity: 0.9 }}
              animate={{ opacity: 0.9 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.08 }}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 bg-white"
            />
          )}
        </AnimatePresence>

        {/* Shrink & Fly-to-Corner Thumbnail Animation */}
        <AnimatePresence>
          {flyingThumb && !reducedMotion && (
            <motion.div
              key={flyingThumb.id}
              initial={{ opacity: 0.95, scale: 0.65, x: 0, y: 0 }}
              animate={{ opacity: 0, scale: 0.14, x: -136, y: 270 }}
              exit={{ opacity: 0 }}
              transition={IOS_SPRING}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
            >
              <img
                src={flyingThumb.url}
                alt=""
                className="h-44 w-44 rounded-2xl border border-white/40 object-cover shadow-2xl"
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Big Centered Countdown Number */}
        <AnimatePresence mode="popLayout">
          {countdownRemaining !== null && (
            <motion.div
              key={countdownRemaining}
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, scale: 1.48 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.72 }}
              transition={IOS_SPRING}
              className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center"
            >
              <span className="text-[84px] font-semibold tracking-tight tabular-nums text-white drop-shadow-[0_8px_28px_rgba(0,0,0,0.65)]">
                {countdownRemaining}
              </span>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>

      {/* Ultra-Clean Top Chrome: Back (Left) · Sent Pill (Center if active) · Settings Gear (Top-Right) */}
      <header
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 12px)' }}
        className="pointer-events-none absolute inset-x-0 top-0 z-30 flex flex-col px-4"
      >
        <div className="flex items-center justify-between gap-2">
          {/* Top-Left Back Button */}
          <motion.button
            whileTap={reducedMotion ? undefined : { scale: 0.92 }}
            transition={IOS_SPRING}
            type="button"
            onClick={handleExit}
            aria-label="Back from camera"
            data-testid="camera-back-button"
            className="ios-glass-pill pointer-events-auto flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.5} />
          </motion.button>

          {/* Quiet Center Pill (Sent Counter + Draft Review Action only when active) */}
          <div className="pointer-events-auto flex items-center gap-2">
            {liveBatchStatus && liveBatchStatus.total > 0 && (
              <span
                data-testid="camera-live-batch-status"
                className="ios-glass-pill rounded-full px-3 py-1 text-[11px] font-semibold tracking-wide tabular-nums"
              >
                {liveBatchStatus.isBusy
                  ? `${liveBatchStatus.uploaded}/${liveBatchStatus.total}`
                  : `${liveBatchStatus.uploaded} sent`}
              </span>
            )}

            {(capturedList.length > 0 || pendingShot) && (
              <motion.button
                whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                transition={IOS_SPRING}
                type="button"
                disabled={applyingFilter}
                onClick={() => void handleDoneAndSend()}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-[#FFD60A] px-3.5 text-[12px] font-semibold text-black shadow-sm disabled:opacity-50"
              >
                <Send strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span className="tabular-nums">{capturedList.length + (pendingShot ? 1 : 0)}</span>
              </motion.button>
            )}
          </div>

          {/* Top-Right Single Settings Button (Opens Settings Modal) */}
          <motion.button
            whileTap={reducedMotion ? undefined : { scale: 0.92 }}
            transition={IOS_SPRING}
            type="button"
            onClick={() => {
              triggerHaptic(10);
              setSettingsModalOpen(true);
            }}
            aria-label="Open camera settings"
            aria-expanded={settingsModalOpen}
            data-testid="camera-settings-button"
            className="ios-glass-pill pointer-events-auto flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full"
          >
            <Settings className="h-5 w-5" strokeWidth={1.5} />
          </motion.button>
        </div>

        {/* Quiet Top Swipe Filter HUD */}
        <div className="pointer-events-none mt-2.5 flex flex-col items-center gap-1.5">
          <AnimatePresence>
            {showTopStyleHud && (
              <motion.div
                data-testid="camera-top-style-hud"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -3 }}
                transition={reducedMotion ? { duration: 0.01 } : IOS_SPRING}
                className="ios-glass-pill inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em]"
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: displayedHudPreset.swatchGradient }}
                />
                <span>{displayedHudPreset.label}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {liveBadgePulse && (
            <motion.span
              initial={{ opacity: 0, scale: 0.85 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={IOS_SPRING}
              className="rounded-full bg-[#FFD60A] px-2.5 py-0.5 text-[11px] font-semibold tracking-widest text-black"
            >
              LIVE
            </motion.span>
          )}
        </div>
      </header>

      {/* Camera Settings Modal (Size, Live, Instant, HQ, Grid, Timer + Back/Exit) */}
      <AnimatePresence>
        {settingsModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0.01 : 0.18 }}
            onClick={() => {
              triggerHaptic(10);
              setSettingsModalOpen(false);
            }}
            className="fixed inset-0 z-40 flex items-start justify-center bg-black/50 px-4 pt-16 backdrop-blur-xs sm:items-center sm:pt-0"
          >
            <motion.div
              data-testid="camera-settings-modal"
              role="dialog"
              aria-modal="true"
              aria-label="Camera settings"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: -12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.95, y: -10 }}
              transition={reducedMotion ? { duration: 0.05 } : IOS_SPRING}
              onClick={(e) => e.stopPropagation()}
              className="ios-glass-sheet w-full max-w-sm rounded-[26px] p-4"
            >
              {/* Modal Header */}
              <div className="mb-3.5 flex items-center justify-between px-1">
                <h2 className="text-[14px] font-semibold tracking-tight text-white">
                  Camera Settings
                </h2>
                <motion.button
                  whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                  transition={IOS_SPRING}
                  type="button"
                  onClick={() => {
                    triggerHaptic(10);
                    setSettingsModalOpen(false);
                  }}
                  aria-label="Close camera settings"
                  data-testid="camera-settings-close"
                  className="ios-glass-pill flex h-8 w-8 cursor-pointer items-center justify-center rounded-full"
                >
                  <X strokeWidth={1.5} className="h-4 w-4" />
                </motion.button>
              </div>

              {/* Aspect Ratio / Size Segmented Control inside Modal */}
              <div className="mb-3 rounded-2xl border border-white/14 bg-white/[0.06] p-2">
                <p className="mb-1.5 px-1 text-[11px] font-medium text-white/60">
                  Frame Size
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {ASPECT_OPTIONS.map((opt) => {
                    const active = cameraPrefs.aspectRatio === opt.value;
                    return (
                      <motion.button
                        key={opt.value}
                        type="button"
                        data-testid={`camera-setting-aspect-${opt.value === 'full' ? 'full' : opt.value.replace(':', 'x')}`}
                        whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                        transition={IOS_SPRING}
                        onClick={() => {
                          triggerHaptic(10);
                          onUpdateCameraPrefs({ ...cameraPrefs, aspectRatio: opt.value });
                        }}
                        className={`min-h-[36px] cursor-pointer rounded-xl text-[12px] font-semibold transition-colors ${
                          active ? 'bg-[#FFD60A] text-black' : 'bg-white/[0.08] text-white/75 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </motion.button>
                    );
                  })}
                </div>
              </div>

              {/* Feature Toggles inside Modal (Live, Instant Realtime, HQ, Grid, Timer) */}
              <div className="grid grid-cols-3 gap-2">
                {[
                  {
                    testId: 'camera-setting-live',
                    onClick: () => {
                      triggerHaptic(10);
                      onUpdateCameraPrefs({
                        ...cameraPrefs,
                        livePhotoMotion: !cameraPrefs.livePhotoMotion,
                      });
                    },
                    active: livePhotoEnabled,
                    label: livePhotoEnabled ? 'Live On' : 'Live Off',
                    icon: <AppleLiveIcon active={livePhotoEnabled} className="h-5 w-5" />,
                  },
                  {
                    testId: 'camera-setting-realtime',
                    onClick: () => {
                      triggerHaptic(10);
                      onUpdateCameraPrefs({
                        ...cameraPrefs,
                        instantLiveSend: !cameraPrefs.instantLiveSend,
                      });
                    },
                    active: cameraPrefs.instantLiveSend,
                    label: cameraPrefs.instantLiveSend ? 'Instant On' : 'Review',
                    icon: <Zap strokeWidth={1.5} className="h-5 w-5" />,
                  },
                  {
                    testId: 'camera-setting-hq',
                    onClick: () => {
                      triggerHaptic(10);
                      onUpdateCameraPrefs({
                        ...cameraPrefs,
                        hqEnhance: !cameraPrefs.hqEnhance,
                      });
                    },
                    active: cameraPrefs.hqEnhance,
                    label: cameraPrefs.hqEnhance ? 'HQ On' : 'HQ Off',
                    icon: <Sparkles strokeWidth={1.5} className="h-5 w-5" />,
                  },
                  {
                    testId: 'camera-setting-grid',
                    onClick: () => {
                      triggerHaptic(10);
                      onUpdateCameraPrefs({
                        ...cameraPrefs,
                        showGrid: !cameraPrefs.showGrid,
                      });
                    },
                    active: cameraPrefs.showGrid,
                    label: cameraPrefs.showGrid ? 'Grid On' : 'Grid Off',
                    icon: <Grid3x3 strokeWidth={1.5} className="h-5 w-5" />,
                  },
                  {
                    testId: 'camera-setting-timer',
                    onClick: cycleTimer,
                    active: cameraPrefs.timerSeconds > 0,
                    label: cameraPrefs.timerSeconds > 0 ? `${cameraPrefs.timerSeconds}s` : 'Timer Off',
                    icon: <Timer strokeWidth={1.5} className="h-5 w-5" />,
                  },
                  {
                    testId: 'camera-modal-exit',
                    onClick: handleExit,
                    active: false,
                    label: 'Exit Camera',
                    icon: <ChevronLeft strokeWidth={1.5} className="h-5 w-5" />,
                  },
                ].map((tile) => (
                  <motion.button
                    key={tile.testId}
                    type="button"
                    data-testid={tile.testId}
                    onClick={tile.onClick}
                    whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                    animate={reducedMotion ? undefined : { scale: tile.active ? 1.02 : 1 }}
                    transition={IOS_SPRING}
                    className={`flex min-h-[60px] cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl px-2 py-2 ${
                      tile.active ? 'ios-glass-tile-active' : 'ios-glass-tile'
                    }`}
                  >
                    {tile.icon}
                    <span className="text-[11px] font-medium tracking-tight">{tile.label}</span>
                  </motion.button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Bar / Pending Shot Review / Non-Scrolling Swipe-One-By-One Filter Sheet */}
      {pendingShot ? (
        <div className="pb-safe pointer-events-auto absolute inset-x-0 bottom-0 z-30 flex items-center justify-center gap-3 bg-gradient-to-t from-black/75 via-black/30 to-transparent px-5 pb-6 pt-12">
          <motion.button
            whileTap={reducedMotion ? undefined : { scale: 0.92 }}
            transition={IOS_SPRING}
            type="button"
            onClick={handleRetake}
            className="ios-glass-pill inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full px-5 text-[13px] font-medium"
          >
            <RotateCcw strokeWidth={1.5} className="h-4 w-4" />
            <span>Retake</span>
          </motion.button>
          <motion.button
            whileTap={reducedMotion ? undefined : { scale: 0.92 }}
            transition={IOS_SPRING}
            type="button"
            disabled={applyingFilter}
            onClick={() => void handleKeepShot()}
            className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full bg-[#FFD60A] px-6 text-[13px] font-semibold text-black disabled:opacity-60"
          >
            <Check strokeWidth={1.75} className="h-4 w-4" />
            <span>{applyingFilter ? 'Styling...' : 'Keep photo'}</span>
          </motion.button>
        </div>
      ) : (
        <AnimatePresence mode="wait">
          {stylesPadOpen ? (
            /* Swipe-One-By-One Filter Bottom Sheet (Zero Horizontal Scroll List) */
            <motion.div
              key="ios-filter-sheet"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 120 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 140 }}
              transition={reducedMotion ? { duration: 0.05 } : IOS_SPRING}
              className="pointer-events-auto absolute inset-x-0 bottom-0 z-30 flex flex-col items-center"
            >
              {/* 72px Shutter Above Filter Sheet */}
              {cameraActive && (
                <motion.button
                  whileTap={reducedMotion ? undefined : { scale: 0.88 }}
                  transition={IOS_SPRING}
                  type="button"
                  onClick={handleShutterTap}
                  aria-label={instantSendMode ? 'Capture and send immediately' : 'Capture photo'}
                  data-testid="camera-shutter-button"
                  className="mb-3 flex h-[72px] w-[72px] cursor-pointer items-center justify-center rounded-full border-[2px] border-white p-[4px] shadow-[0_10px_28px_rgba(0,0,0,0.55)]"
                >
                  <span className="flex h-full w-full items-center justify-center rounded-full bg-white text-[13px] font-semibold tabular-nums text-black">
                    {countdownRemaining !== null
                      ? countdownRemaining
                      : cameraPrefs.timerSeconds > 0
                        ? `${cameraPrefs.timerSeconds}s`
                        : null}
                  </span>
                </motion.button>
              )}

              <motion.div
                drag={reducedMotion ? false : 'y'}
                dragConstraints={{ top: 0, bottom: 320 }}
                dragElastic={0.18}
                onDragEnd={handleSheetDragEnd}
                className="ios-glass-sheet pb-safe w-full max-w-lg rounded-t-[26px] border-x-0 border-b-0 px-5 pb-6 pt-2.5"
              >
                {/* Swipe-Down Drag Handle */}
                <div className="mb-2 flex justify-center">
                  <span className="h-1 w-9 rounded-full bg-white/35" aria-hidden="true" />
                </div>

                {/* Telemetry Readout */}
                <div
                  data-testid="camera-telemetry-bar"
                  className="mb-2.5 flex items-center justify-center gap-4 text-[11px] font-semibold tracking-wider tabular-nums text-white/90"
                >
                  <span>
                    <span className="mr-1 text-white/55">TONE</span>
                    {styleAdjustments.tone}
                  </span>
                  <span>
                    <span className="mr-1 text-white/55">COLOR</span>
                    {styleAdjustments.color}
                  </span>
                  <span>
                    <span className="mr-1 text-white/55">PALETTE</span>
                    {styleAdjustments.palette}
                  </span>
                </div>

                {/* Non-Scrolling Horizontal Swipe-One-By-One Style Pager */}
                <motion.div
                  data-testid="ios-filter-carousel"
                  drag={reducedMotion ? false : 'x'}
                  dragConstraints={{ left: 0, right: 0 }}
                  dragElastic={0.28}
                  onDragEnd={handleCarouselDragEnd}
                  style={{ touchAction: 'none' }}
                  className="mb-3 flex flex-col items-center gap-2 overflow-hidden py-1"
                >
                  <div className="grid w-full max-w-[320px] grid-cols-3 items-center gap-1">
                    {/* Previous Style Preview (Tap or Swipe Right) */}
                    <button
                      type="button"
                      onClick={() => stepFilterPreset(-1)}
                      data-testid="camera-filter-prev"
                      className="cursor-pointer truncate text-right text-[12px] font-medium text-white/45 transition-colors hover:text-white/75"
                    >
                      {prevPreset.label}
                    </button>

                    {/* Active Style Centered Yellow Pill with Animated Transition */}
                    <div className="flex justify-center">
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.span
                          key={activePreset.id}
                          data-testid="camera-selected-filter-label"
                          initial={
                            reducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, x: swipeDirection * 14, scale: 0.94 }
                          }
                          animate={{ opacity: 1, x: 0, scale: 1 }}
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, x: swipeDirection * -14, scale: 0.94 }
                          }
                          transition={reducedMotion ? { duration: 0.04 } : { duration: 0.14, ease: [0.32, 0.72, 0, 1] }}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full bg-[#FFD60A] px-3.5 py-1 text-[12px] font-semibold text-black shadow-xs"
                        >
                          <span
                            className="h-2.5 w-2.5 rounded-full border border-black/20"
                            style={{ background: activePreset.swatchGradient }}
                          />
                          <span>{activePreset.label}</span>
                        </motion.span>
                      </AnimatePresence>
                    </div>

                    {/* Next Style Preview (Tap or Swipe Left) */}
                    <button
                      type="button"
                      onClick={() => stepFilterPreset(1)}
                      data-testid="camera-filter-next"
                      className="cursor-pointer truncate text-left text-[12px] font-medium text-white/45 transition-colors hover:text-white/75"
                    >
                      {nextPreset.label}
                    </button>
                  </div>

                  {/* Pagination Indicator Dots */}
                  <div className="flex items-center gap-1.5">
                    {PHOTO_FILTER_PRESETS.map((preset) => {
                      const active = preset.id === filterPreset;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-testid={`camera-filter-${preset.id}`}
                          aria-label={`Select ${preset.label} style`}
                          onClick={() => {
                            triggerHaptic(10);
                            setFilterPreset(preset.id);
                          }}
                          className={`cursor-pointer rounded-full transition-all ${
                            active ? 'h-1.5 w-4 bg-[#FFD60A]' : 'h-1.5 w-1.5 bg-white/30'
                          }`}
                        />
                      );
                    })}
                  </div>
                </motion.div>

                {/* Circular Close / 2D Tone-Color Pad + Thin iOS Slider / Circular Reset */}
                <div className="flex items-center justify-between gap-3">
                  <motion.button
                    whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                    transition={IOS_SPRING}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      setStylesPadOpen(false);
                    }}
                    aria-label="Hide style pad"
                    data-testid="camera-effects-button"
                    className="ios-glass-pill flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full"
                  >
                    <X strokeWidth={1.5} className="h-5 w-5" />
                  </motion.button>

                  <div className="flex flex-col items-center gap-3">
                    {/* 2D Dot-Matrix Pad with Frosted Glass Thumb */}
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
                      className="relative h-[108px] w-[108px] cursor-crosshair overflow-hidden rounded-2xl border border-white/20 bg-white/[0.08] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] backdrop-blur-xl"
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 opacity-35"
                        style={{ background: activePreset.swatchGradient }}
                      />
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
                                near ? 'h-[3px] w-[3px] bg-white opacity-95' : 'h-[2px] w-[2px] bg-white/40'
                              }`}
                            />
                          );
                        })}
                      </div>
                      <span
                        aria-hidden="true"
                        style={{
                          left: `calc(${padThumbLeftPct}% - 8px)`,
                          top: `calc(${padThumbTopPct}% - 8px)`,
                        }}
                        className="ios-pad-glass-thumb pointer-events-none absolute z-20 h-4 w-4 rounded-full"
                      />
                    </div>

                    {/* Thin iOS White Track + Round White Thumb Slider */}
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
                      className="relative flex h-5 w-[132px] cursor-ew-resize items-center"
                    >
                      <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/30">
                        <div
                          className="h-full rounded-full bg-white"
                          style={{ width: `${styleAdjustments.palette}%` }}
                        />
                      </div>
                      <span
                        aria-hidden="true"
                        style={{ left: `calc(${styleAdjustments.palette}% - 8px)` }}
                        className="pointer-events-none absolute h-4 w-4 rounded-full bg-white shadow-[0_2px_8px_rgba(0,0,0,0.45)]"
                      />
                    </div>
                  </div>

                  <motion.button
                    whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                    transition={IOS_SPRING}
                    type="button"
                    onClick={handleResetStyles}
                    disabled={!isStyleModified}
                    aria-label="Reset photographic style"
                    data-testid="camera-style-reset"
                    className="ios-glass-pill flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full disabled:opacity-35"
                  >
                    <RotateCcw strokeWidth={1.5} className="h-4.5 w-4.5" />
                  </motion.button>
                </div>
              </motion.div>
            </motion.div>
          ) : (
            /* Default Clean Bottom Bar: Camera Switch (Left) · 72px Shutter (Center) · Filter (Right) */
            <motion.div
              key="ios-bottom-controls"
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 10 }}
              transition={reducedMotion ? { duration: 0.05 } : IOS_SPRING}
              className="pb-safe pointer-events-none absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/75 via-black/25 to-transparent px-7 pb-6 pt-12"
            >
              <div className="pointer-events-auto mx-auto flex w-full max-w-md items-center justify-between">
                {/* Bottom-Left: Camera Switch / Flip Button */}
                <div className="flex w-16 items-center justify-start">
                  <motion.button
                    whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                    transition={IOS_SPRING}
                    type="button"
                    onClick={handleSwitchCamera}
                    aria-label="Switch camera"
                    data-testid="camera-switch-facing"
                    className="ios-glass-pill flex h-12 w-12 cursor-pointer items-center justify-center rounded-full text-white"
                  >
                    <RefreshCw strokeWidth={1.5} className="h-5 w-5" />
                  </motion.button>
                </div>

                {/* Bottom-Center: 72px White Shutter with Thin White Ring & 4px Gap */}
                <div className="flex items-center justify-center">
                  {cameraActive ? (
                    <motion.button
                      whileTap={reducedMotion ? undefined : { scale: 0.88 }}
                      transition={IOS_SPRING}
                      type="button"
                      onClick={handleShutterTap}
                      aria-label={instantSendMode ? 'Capture and send immediately' : 'Capture photo'}
                      data-testid="camera-shutter-button"
                      className="relative flex h-[72px] w-[72px] cursor-pointer items-center justify-center rounded-full border-[2px] border-white p-[4px] shadow-[0_8px_28px_rgba(0,0,0,0.55)]"
                    >
                      <span className="flex h-full w-full items-center justify-center rounded-full bg-white text-[13px] font-semibold tabular-nums text-black">
                        {countdownRemaining !== null
                          ? countdownRemaining
                          : cameraPrefs.timerSeconds > 0
                            ? `${cameraPrefs.timerSeconds}s`
                            : null}
                      </span>
                    </motion.button>
                  ) : (
                    <div className="h-[72px] w-[72px]" />
                  )}
                </div>

                {/* Bottom-Right: Filter / Photographic Styles Button */}
                <div className="flex w-16 items-center justify-end">
                  <motion.button
                    whileTap={reducedMotion ? undefined : { scale: 0.92 }}
                    transition={IOS_SPRING}
                    type="button"
                    onClick={() => {
                      triggerHaptic(10);
                      setSettingsModalOpen(false);
                      setStylesPadOpen(true);
                    }}
                    aria-label="Open photographic styles"
                    aria-expanded={false}
                    data-testid="camera-effects-button"
                    className={`ios-glass-pill relative flex h-12 w-12 cursor-pointer items-center justify-center rounded-full ${
                      isStyleModified ? 'text-[#FFD60A] ring-1 ring-[#FFD60A]/60' : 'text-white'
                    }`}
                  >
                    {isStyleModified ? (
                      <SlidersHorizontal strokeWidth={1.5} className="h-5 w-5" />
                    ) : (
                      <EffectsCirclesIcon className="h-5 w-5" />
                    )}
                  </motion.button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      )}
    </div>
  );
};
