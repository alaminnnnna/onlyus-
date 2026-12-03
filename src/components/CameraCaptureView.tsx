import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  FlipHorizontal2,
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
import type { SelectedPhotoDraft } from '../types';

interface CameraCaptureViewProps {
  onAddAndGoToSend: (captured: SelectedPhotoDraft[]) => void;
  onInstantSendPhoto?: (draft: SelectedPhotoDraft) => Promise<void>;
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

export const CameraCaptureView: React.FC<CameraCaptureViewProps> = ({
  onAddAndGoToSend,
  onInstantSendPhoto,
  onBack,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [facingMode, setFacingMode] = useState<CameraFacingMode>(() => readSavedCameraFacing());
  const [cameraActive, setCameraActive] = useState(false);
  const [mirrorMode, setMirrorMode] = useState<boolean>(() => readSavedCameraFacing() === 'user');
  const [filterPreset, setFilterPreset] = useState<PhotoFilterPreset>('original');
  const [filterStripOpen, setFilterStripOpen] = useState(false);
  const [enhanceOn, setEnhanceOn] = useState(true);
  const [instantSendMode, setInstantSendMode] = useState(Boolean(onInstantSendPhoto));
  const [sendingInstant, setSendingInstant] = useState(false);
  const [instantSentCount, setInstantSentCount] = useState(0);
  const [captureFlash, setCaptureFlash] = useState(false);

  const [permissionError, setPermissionError] = useState<string | null>(null);
  const [pendingShot, setPendingShot] = useState<PendingShotState | null>(null);
  const [capturedList, setCapturedList] = useState<SelectedPhotoDraft[]>([]);
  const [applyingFilter, setApplyingFilter] = useState(false);

  const previewCssFilter = useMemo(
    () => buildCssFilterString(filterPreset, enhanceOn),
    [filterPreset, enhanceOn],
  );

  const activePreset = useMemo(
    () => PHOTO_FILTER_PRESETS.find((p) => p.id === filterPreset) ?? PHOTO_FILTER_PRESETS[0],
    [filterPreset],
  );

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
    setMirrorMode(targetMode === 'user');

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
      stopCamera();
    };
  }, []);

  const handleSwitchCamera = () => {
    const next: CameraFacingMode = facingMode === 'environment' ? 'user' : 'environment';
    triggerHaptic(8);
    persistCameraFacing(next);
    setFacingMode(next);
    setMirrorMode(next === 'user');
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
    if (!video || !video.videoWidth || !video.videoHeight || sendingInstant) return;

    triggerHaptic(14);
    setCaptureFlash(true);
    window.setTimeout(() => setCaptureFlash(false), 160);

    const processed = await processCameraFrameToBlob(video, {
      mirror: mirrorMode,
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
      setSendingInstant(true);
      try {
        await onInstantSendPhoto(draft);
        setInstantSentCount((c) => c + 1);
        URL.revokeObjectURL(draft.previewUrl);
      } catch (err) {
        setPermissionError(err instanceof Error ? err.message : 'Instant send failed.');
        setPendingShot({
          draft,
          rawBlob: processed.blob,
          bakedFilter: filterPreset,
          bakedEnhance: enhanceOn,
          width: processed.width,
          height: processed.height,
        });
      } finally {
        setSendingInstant(false);
      }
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
    if (pendingShot) URL.revokeObjectURL(pendingShot.draft.previewUrl);
    for (const item of capturedList) {
      URL.revokeObjectURL(item.previewUrl);
    }
    onBack();
  };

  return (
    <div
      data-testid="camera-fullscreen-stage"
      className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-black text-white select-none"
    >
      {/* Full-Viewport Camera Viewfinder */}
      <div className="relative flex-1 overflow-hidden bg-black">
        {/* Live Camera Video */}
        {cameraActive && !pendingShot && (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              transform: mirrorMode ? 'scaleX(-1)' : undefined,
              filter: previewCssFilter,
            }}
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
            <div className="flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur-md">
              <Camera className="h-6 w-6" />
            </div>
            <p className="mt-4 font-display text-xl font-semibold">Camera ready</p>
            <p className="mt-1 text-xs text-zinc-400">
              {facingMode === 'user' ? 'Front camera' : 'Rear camera'} · {activePreset.label}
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
                className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 text-xs font-medium text-white backdrop-blur-md hover:bg-white/15"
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

        {/* Floating Top Overlay Controls Directly Inside Preview */}
        <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-center justify-between gap-2 sm:inset-x-5 sm:top-4">
          <div className="pointer-events-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleExit}
              aria-label="Back from camera"
              data-testid="camera-back-button"
              className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-xl transition-colors hover:bg-black/75"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>

            {!pendingShot && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(8);
                    setMirrorMode((m) => !m);
                  }}
                  aria-pressed={mirrorMode}
                  data-testid="camera-mirror-toggle"
                  className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium backdrop-blur-xl transition-colors ${
                    mirrorMode
                      ? 'bg-white text-[#09090B]'
                      : 'bg-black/50 text-white hover:bg-black/70'
                  }`}
                >
                  <FlipHorizontal2 className="h-3.5 w-3.5" />
                  <span>{mirrorMode ? 'Mirrored' : 'Mirror'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(8);
                    setEnhanceOn((e) => !e);
                  }}
                  aria-pressed={enhanceOn}
                  className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium backdrop-blur-xl transition-colors ${
                    enhanceOn
                      ? 'bg-[#F4607E] text-[#09090B]'
                      : 'bg-black/50 text-white hover:bg-black/70'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>HQ</span>
                </button>
              </>
            )}
          </div>

          <div className="pointer-events-auto flex items-center gap-2">
            {instantSentCount > 0 && (
              <span className="rounded-full bg-black/60 px-3 py-1.5 font-mono text-[11px] font-medium text-white backdrop-blur-xl">
                {sendingInstant ? 'Sending...' : `${instantSentCount} sent live`}
              </span>
            )}

            {onInstantSendPhoto && !pendingShot && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setInstantSendMode((m) => !m);
                }}
                aria-pressed={instantSendMode}
                data-testid="camera-instant-toggle"
                className={`inline-flex h-9 cursor-pointer items-center gap-1 rounded-full px-3 text-xs font-medium backdrop-blur-xl transition-colors ${
                  instantSendMode
                    ? 'bg-[#F4607E]/90 text-[#09090B]'
                    : 'bg-black/50 text-zinc-200 hover:bg-black/70'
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

        {/* Minimizable Phone-Style Filter Selector Anchored at Bottom of Preview */}
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex flex-col items-center px-3">
          <AnimatePresence mode="wait">
            {filterStripOpen ? (
              <motion.div
                key="filter-expanded"
                initial={{ opacity: 0, y: 10, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.96 }}
                transition={{ duration: 0.16 }}
                data-testid="camera-filter-strip"
                className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto rounded-full border border-white/15 bg-black/65 p-1.5 backdrop-blur-2xl"
              >
                {PHOTO_FILTER_PRESETS.map((preset) => {
                  const selected = filterPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={selected}
                      data-testid={`camera-filter-${preset.id}`}
                      onClick={() => {
                        triggerHaptic(6);
                        setFilterPreset(preset.id);
                        setFilterStripOpen(false);
                      }}
                      className={`inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-all ${
                        selected
                          ? 'bg-white text-[#09090B] shadow-xs'
                          : 'text-zinc-200 hover:bg-white/15'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-white/30"
                        style={{ background: preset.swatchGradient }}
                      />
                      <span>{preset.label}</span>
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setFilterStripOpen(false)}
                  aria-label="Minimize filters"
                  className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-zinc-300 hover:bg-white/15"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
              </motion.div>
            ) : (
              <motion.button
                key="filter-minimized"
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
                className="pointer-events-auto inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-white/15 bg-black/60 px-3.5 text-xs font-medium text-white backdrop-blur-xl transition-colors hover:bg-black/75"
              >
                <span
                  aria-hidden="true"
                  className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-white/40"
                  style={{ background: activePreset.swatchGradient }}
                />
                <span data-testid="camera-selected-filter-label">{activePreset.label}</span>
                <ChevronUp className="h-3.5 w-3.5 text-zinc-300" />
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
            className="inline-flex min-h-[44px] min-w-[82px] cursor-pointer items-center justify-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3.5 text-xs font-medium text-white hover:bg-white/12"
          >
            <RefreshCw className="h-4 w-4" />
            <span>{facingMode === 'environment' ? 'Rear' : 'Front'}</span>
          </button>

          <button
            type="button"
            disabled={sendingInstant}
            onClick={() => void handleCapture()}
            aria-label={instantSendMode ? 'Capture and send immediately' : 'Capture photo'}
            data-testid="camera-shutter-button"
            className="relative flex h-[68px] w-[68px] cursor-pointer items-center justify-center rounded-full border-4 border-white/45 bg-white text-[#09090B] transition-transform active:scale-92 disabled:opacity-60"
          >
            <span
              className={`h-[52px] w-[52px] rounded-full border-2 ${
                instantSendMode ? 'border-[#E54868] bg-[#F4607E]/15' : 'border-[#09090B]'
              }`}
            />
          </button>

          <div className="min-w-[82px]" aria-hidden="true" />
        </div>
      ) : null}
    </div>
  );
};
