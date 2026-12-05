import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import jsQR from 'jsqr';
import { Camera, ImagePlus, QrCode, X } from 'lucide-react';
import { normalizePairingCode } from '../lib/validation';

interface QrScannerModalProps {
  open: boolean;
  onDetectedCode: (formattedCode: string) => void;
  onClose: () => void;
}

interface BarcodeDetectorLike {
  detect: (source: HTMLVideoElement | HTMLCanvasElement) => Promise<Array<{ rawValue?: string }>>;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  onDetectedCode,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const detectedRef = useRef(false);

  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setScanning(false);
  };

  useEffect(() => {
    if (!open) {
      stopCamera();
      detectedRef.current = false;
      setError(null);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        stopCamera();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    detectedRef.current = false;
    let cancelled = false;
    let timerId: number | null = null;

    const handleRawValue = (raw: string) => {
      if (detectedRef.current) return;
      const clean = normalizePairingCode(raw);
      if (clean.length >= 6) {
        detectedRef.current = true;
        const formatted = clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean;
        stopCamera();
        onDetectedCode(formatted);
      }
    };

    const startScan = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Live camera scanning requires HTTPS or localhost. You can upload a QR screenshot below.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        setScanning(true);

        requestAnimationFrame(() => {
          if (videoRef.current) {
            videoRef.current.srcObject = stream;
          }
        });

        const BarcodeCtor = (window as unknown as { BarcodeDetector?: new (opts: { formats: string[] }) => BarcodeDetectorLike })
          .BarcodeDetector;
        const detector = BarcodeCtor ? new BarcodeCtor({ formats: ['qr_code'] }) : null;

        const tick = async () => {
          if (cancelled || detectedRef.current) return;
          const video = videoRef.current;
          if (video && video.readyState >= 2 && video.videoWidth > 0) {
            if (detector) {
              try {
                const results = await detector.detect(video);
                for (const item of results) {
                  if (item.rawValue) {
                    handleRawValue(item.rawValue);
                    return;
                  }
                }
              } catch {
                // Fall back to jsQR below
              }
            }

            const canvas = canvasRef.current || document.createElement('canvas');
            canvasRef.current = canvas;
            const scale = Math.min(1, 640 / video.videoWidth);
            canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
              const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                inversionAttempts: 'attemptBoth',
              });
              if (decoded?.data) {
                handleRawValue(decoded.data);
                return;
              }
            }
          }

          timerId = window.setTimeout(() => {
            void tick();
          }, 140);
        };

        timerId = window.setTimeout(() => {
          void tick();
        }, 220);
      } catch {
        if (!cancelled) {
          setError('Camera permission unavailable. Allow camera access or upload a QR image below.');
        }
      }
    };

    void startScan();

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', onKeyDown);
      if (timerId !== null) window.clearTimeout(timerId);
      stopCamera();
    };
  }, [open, onDetectedCode, onClose]);

  const handleUploadQrImage = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not read image.'));
        el.src = url;
      });
      const maxDim = 960;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas unavailable.');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
        inversionAttempts: 'attemptBoth',
      });
      if (!decoded?.data) {
        setError('No valid OnlyUs pairing QR code found in that image.');
        return;
      }
      const clean = normalizePairingCode(decoded.data);
      if (clean.length < 6) {
        setError('QR code does not contain a valid OnlyUs invite code.');
        return;
      }
      stopCamera();
      onDetectedCode(clean.length > 4 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : clean);
    } catch {
      setError('Could not scan QR from the uploaded image.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Scan pairing QR code"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-[#E9E6E1] bg-white shadow-2xl dark:border-white/[0.1] dark:bg-[#121216]">
        <div className="flex items-center justify-between border-b border-[#E9E6E1] px-5 py-4 dark:border-white/[0.08]">
          <div className="flex items-center gap-2.5">
            <QrCode className="h-4 w-4 text-[#B83B52] dark:text-[#F4607E]" />
            <h2 className="text-base font-semibold text-[#161413] dark:text-[#F5F5F7]">
              Scan partner QR code
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close QR scanner"
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[#66615C] transition-colors hover:bg-[#F3F0EC] dark:text-[#9898A2] dark:hover:bg-white/[0.08]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-[#09090B]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="h-full w-full object-cover"
            />
            {scanning ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="relative h-44 w-44 rounded-2xl border border-white/25 shadow-[0_0_0_9999px_rgba(9,9,11,0.45)]">
                  <span className="absolute -left-0.5 -top-0.5 h-5 w-5 rounded-tl-xl border-l-2 border-t-2 border-[#F4607E]" />
                  <span className="absolute -right-0.5 -top-0.5 h-5 w-5 rounded-tr-xl border-r-2 border-t-2 border-[#F4607E]" />
                  <span className="absolute -bottom-0.5 -left-0.5 h-5 w-5 rounded-bl-xl border-b-2 border-l-2 border-[#F4607E]" />
                  <span className="absolute -bottom-0.5 -right-0.5 h-5 w-5 rounded-br-xl border-b-2 border-r-2 border-[#F4607E]" />
                </div>
              </div>
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white">
                <Camera className="h-7 w-7 text-zinc-400" />
                <p className="mt-2 text-xs text-zinc-400">
                  {error ? 'Camera preview unavailable' : 'Starting camera...'}
                </p>
              </div>
            )}
          </div>

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </p>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              void handleUploadQrImage(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[42px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-4 text-xs font-medium text-[#161413] transition-colors hover:bg-[#F3F0EC] dark:border-white/[0.1] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#22222A]"
            >
              <ImagePlus className="h-4 w-4" />
              <span>Upload QR image</span>
            </button>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="min-h-[42px] cursor-pointer rounded-xl px-4 text-xs font-medium text-[#66615C] hover:text-[#161413] dark:text-[#9898A2] dark:hover:text-[#F5F5F7]"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};
