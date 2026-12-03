import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  FlipHorizontal2,
  Palette,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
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

  const activePresetLabel = useMemo(
    () => PHOTO_FILTER_PRESETS.find((p) => p.id === filterPreset)?.label ?? 'Natural',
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
    // Auto-open the last used camera (defaults to Front) if permission is already granted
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

    // Captures the exact visible object-cover viewfinder rectangle so preview == photo size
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
    <div className="animate-fade-up mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={handleExit}
            aria-label="Back from camera"
            className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-[#E9E6E1] bg-white text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#121216] dark:text-[#F5F5F7] dark:hover:bg-[#19191F]"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight">Take Photos</h1>
            <p className="text-xs text-[#66615C] dark:text-[#9898A2]">
              {instantSendMode
                ? 'Instant mode: every shutter tap applies your filter & delivers live.'
                : 'Batch mode: capture, style with filters, and send together.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onInstantSendPhoto && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(8);
                setInstantSendMode((m) => !m);
              }}
              aria-pressed={instantSendMode}
              data-testid="camera-instant-toggle"
              className={`inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
                instantSendMode
                  ? 'border-[#B83B52] bg-[#B83B52]/10 text-[#B83B52] dark:border-[#F4607E]/60 dark:bg-[#F4607E]/15 dark:text-[#F4607E]'
                  : 'border-[#E9E6E1] bg-white text-[#66615C] dark:border-white/[0.1] dark:bg-[#121216] dark:text-[#9898A2]'
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              <span>{instantSendMode ? 'Instant Send ON' : 'Batch Review'}</span>
            </button>
          )}

          {(capturedList.length > 0 || pendingShot) && (
            <button
              type="button"
              disabled={applyingFilter}
              onClick={() => void handleDoneAndSend()}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-xl bg-[#161413] px-4 text-xs font-semibold text-white disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B]"
            >
              <Send className="h-3.5 w-3.5" />
              <span>
                Send All ({capturedList.length + (pendingShot ? 1 : 0)})
              </span>
            </button>
          )}
        </div>
      </div>

      {permissionError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300"
        >
          {permissionError}
        </div>
      )}

      {/* Camera Stage */}
      <div className="overflow-hidden rounded-3xl border border-[#E9E6E1] bg-[#09090B] text-white dark:border-white/[0.1]">
        {!cameraActive && !pendingShot ? (
          <div className="relative flex min-h-[320px] flex-col items-center justify-center p-8 text-center">
            <span className="pointer-events-none absolute left-5 top-5 h-5 w-5 border-l-2 border-t-2 border-white/20" />
            <span className="pointer-events-none absolute right-5 top-5 h-5 w-5 border-r-2 border-t-2 border-white/20" />
            <span className="pointer-events-none absolute bottom-5 left-5 h-5 w-5 border-b-2 border-l-2 border-white/20" />
            <span className="pointer-events-none absolute bottom-5 right-5 h-5 w-5 border-b-2 border-r-2 border-white/20" />

            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-white">
              <Camera className="h-6 w-6" />
            </div>
            <p className="mt-3 text-base font-medium">Camera studio ready</p>
            <p className="mt-1 max-w-sm text-xs leading-relaxed text-zinc-400">
              Starts with your {facingMode === 'user' ? 'front' : 'rear'} camera ({activePresetLabel}) and matches your exact viewfinder frame.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                data-testid="open-camera-button"
                onClick={() => void startCamera(facingMode)}
                className="min-h-[48px] cursor-pointer rounded-xl bg-white px-6 text-sm font-semibold text-[#09090B] hover:bg-zinc-100"
              >
                Open {facingMode === 'user' ? 'Front' : 'Rear'} Camera
              </button>
              <button
                type="button"
                data-testid="camera-facing-pre-toggle"
                onClick={handleSwitchCamera}
                className="inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-4 text-xs font-medium text-zinc-200 hover:bg-white/10"
              >
                <RefreshCw className="h-4 w-4" />
                <span>{facingMode === 'user' ? 'Front' : 'Rear'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setMirrorMode((m) => !m);
                }}
                aria-pressed={mirrorMode}
                className={`inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl border px-4 text-xs font-medium transition-colors ${
                  mirrorMode
                    ? 'border-white bg-white/15 text-white'
                    : 'border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <FlipHorizontal2 className="h-4 w-4" />
                <span>{mirrorMode ? 'Mirror ON' : 'Mirror'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(8);
                  setEnhanceOn((e) => !e);
                }}
                aria-pressed={enhanceOn}
                className={`inline-flex min-h-[48px] cursor-pointer items-center gap-2 rounded-xl border px-4 text-xs font-medium transition-colors ${
                  enhanceOn
                    ? 'border-[#F4607E] bg-[#F4607E]/15 text-[#F4607E]'
                    : 'border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                <Sparkles className="h-4 w-4" />
                <span>HQ Enhance</span>
              </button>
            </div>
          </div>
        ) : pendingShot ? (
          <div className="space-y-4 p-4">
            <div
              style={{ aspectRatio: `${pendingShot.width} / ${pendingShot.height}` }}
              className="relative mx-auto max-h-[480px] max-w-full overflow-hidden rounded-2xl bg-black"
            >
              <img
                src={pendingShot.draft.previewUrl}
                alt="Captured preview"
                style={{ filter: previewCssFilter }}
                className="h-full w-full object-contain transition-[filter] duration-150"
              />
              <span className="absolute left-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-md">
                {activePresetLabel}
                {enhanceOn ? ' · HQ' : ''}
              </span>
            </div>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleRetake}
                className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl border border-white/20 px-5 text-sm font-medium text-white hover:bg-white/10"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Retake</span>
              </button>
              <button
                type="button"
                disabled={applyingFilter}
                onClick={() => void handleKeepShot()}
                className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-[#09090B] hover:bg-zinc-100 disabled:opacity-60"
              >
                <Check className="h-4 w-4" />
                <span>{applyingFilter ? 'Styling...' : 'Keep styled photo'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="relative bg-black">
            {/* Fixed photographic 3:4 viewfinder container so preview crop == captured photo crop */}
            <div className="relative mx-auto aspect-[3/4] h-[min(60dvh,480px)] max-w-full overflow-hidden bg-black">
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
              {captureFlash && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-white/55"
                />
              )}

              {/* Top Viewfinder Status & Mirror / Enhance Quick Pills */}
              <div className="absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(8);
                      setMirrorMode((m) => !m);
                    }}
                    aria-pressed={mirrorMode}
                    data-testid="camera-mirror-toggle"
                    className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium backdrop-blur-md transition-colors ${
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
                    className={`inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium backdrop-blur-md transition-colors ${
                      enhanceOn
                        ? 'bg-[#F4607E] text-[#09090B]'
                        : 'bg-black/50 text-white hover:bg-black/70'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>HQ Enhance</span>
                  </button>
                </div>

                {instantSentCount > 0 && (
                  <span className="rounded-full bg-black/60 px-3 py-1 font-mono text-[11px] font-medium text-white backdrop-blur-md">
                    {sendingInstant ? 'Sending...' : `${instantSentCount} sent live`}
                  </span>
                )}
              </div>
            </div>

            {/* Bottom Shutter Bar */}
            <div className="flex items-center justify-between bg-[#09090B] px-5 py-4">
              <button
                type="button"
                onClick={handleSwitchCamera}
                aria-label="Switch camera"
                data-testid="camera-switch-facing"
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-white/15 px-3.5 text-xs font-medium text-white hover:bg-white/10"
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
                className="relative flex h-16 w-16 cursor-pointer items-center justify-center rounded-full border-4 border-white/45 bg-white text-[#09090B] transition-transform active:scale-92 disabled:opacity-60"
              >
                <span
                  className={`h-12 w-12 rounded-full border-2 ${
                    instantSendMode ? 'border-[#E54868] bg-[#F4607E]/15' : 'border-[#09090B]'
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={stopCamera}
                className="min-h-[44px] cursor-pointer rounded-xl px-3.5 text-xs font-medium text-zinc-400 hover:text-white"
              >
                Close
              </button>
            </div>
          </div>
        )}

        {/* Always-Visible Filter Selection Strip (Sepia, Grayscale, Vivid, Warm, Film, Natural) */}
        <div
          data-testid="camera-filter-strip"
          className="border-t border-white/10 bg-[#121216] px-4 py-3"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              <Palette className="h-3.5 w-3.5 text-[#F4607E]" />
              <span>Photo Filter</span>
            </span>
            <span className="font-mono text-[11px] text-zinc-300">{activePresetLabel}</span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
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
                  }}
                  className={`inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-2 rounded-xl border px-3 text-xs font-medium transition-all ${
                    selected
                      ? 'border-white bg-white text-[#09090B] shadow-xs'
                      : 'border-white/10 bg-white/[0.06] text-zinc-300 hover:bg-white/[0.12]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 rounded-full ring-1 ring-black/20"
                    style={{ background: preset.swatchGradient }}
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Captured Strip (batch mode) */}
      {capturedList.length > 0 && (
        <div className="rounded-2xl border border-[#E9E6E1] bg-white p-4 dark:border-white/[0.09] dark:bg-[#121216]">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm font-medium">
              Captured in this session ({capturedList.length})
            </p>
            <button
              type="button"
              onClick={() => void handleDoneAndSend()}
              className="text-xs font-medium text-[#B83B52] hover:underline dark:text-[#F4607E]"
            >
              Review &amp; Send All
            </button>
          </div>
          <div className="flex gap-2.5 overflow-x-auto pb-1">
            {capturedList.map((shot) => (
              <div key={shot.id} className="relative h-20 w-20 shrink-0 overflow-hidden rounded-xl">
                <img src={shot.previewUrl} alt={shot.name} className="h-full w-full object-cover" />
                <button
                  type="button"
                  onClick={() => handleRemoveCaptured(shot.id)}
                  aria-label={`Discard ${shot.name}`}
                  className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <p className="text-xs leading-relaxed text-[#66615C] dark:text-[#9898A2]">
        Selected filters ({PHOTO_FILTER_PRESETS.map((p) => p.label).join(', ')}), mirror capture, and high-quality resampling are applied in your browser before encryption.
      </p>
    </div>
  );
};
