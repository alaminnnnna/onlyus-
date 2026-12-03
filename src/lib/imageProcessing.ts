export type PhotoFilterPreset =
  | 'original'
  | 'sepia'
  | 'grayscale'
  | 'vivid'
  | 'warm'
  | 'film';

export type CameraFacingMode = 'user' | 'environment';

export const CAMERA_FACING_STORAGE_KEY = 'onlyus_camera_facing';

/**
 * Resolves initial camera facing mode: defaults to Front ('user') unless
 * the user previously opened the Rear ('environment') camera.
 */
export function resolveInitialCameraFacing(storedValue?: string | null): CameraFacingMode {
  return storedValue === 'environment' ? 'environment' : 'user';
}

export interface ObjectCoverCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Computes the exact center-cropped rectangle visible in an object-cover <video>
 * element so the captured photo matches what the user saw in the viewfinder.
 */
export function calculateObjectCoverCrop(
  videoWidth: number,
  videoHeight: number,
  viewWidth?: number,
  viewHeight?: number,
): ObjectCoverCropRect {
  const safeW = Math.max(1, Math.round(videoWidth));
  const safeH = Math.max(1, Math.round(videoHeight));
  if (!viewWidth || !viewHeight || viewWidth <= 0 || viewHeight <= 0) {
    return { sx: 0, sy: 0, sw: safeW, sh: safeH };
  }

  const videoRatio = safeW / safeH;
  const viewRatio = viewWidth / viewHeight;

  if (Math.abs(videoRatio - viewRatio) < 0.005) {
    return { sx: 0, sy: 0, sw: safeW, sh: safeH };
  }

  if (videoRatio > viewRatio) {
    const sw = Math.max(1, Math.min(safeW, Math.round(safeH * viewRatio)));
    const sx = Math.max(0, Math.round((safeW - sw) / 2));
    return { sx, sy: 0, sw, sh: safeH };
  }

  const sh = Math.max(1, Math.min(safeH, Math.round(safeW / viewRatio)));
  const sy = Math.max(0, Math.round((safeH - sh) / 2));
  return { sx: 0, sy, sw: safeW, sh };
}

export interface ImageProcessingOptions {
  mirror: boolean;
  filter: PhotoFilterPreset;
  enhance: boolean;
}

export const PHOTO_FILTER_PRESETS: Array<{
  id: PhotoFilterPreset;
  label: string;
  cssFilter: string;
  swatchGradient: string;
}> = [
  {
    id: 'original',
    label: 'Natural',
    cssFilter: 'none',
    swatchGradient: 'linear-gradient(135deg, #F5E6DC 0%, #D99B8C 100%)',
  },
  {
    id: 'sepia',
    label: 'Sepia',
    cssFilter: 'sepia(0.72) contrast(1.06) brightness(1.01)',
    swatchGradient: 'linear-gradient(135deg, #DFC29D 0%, #8A613B 100%)',
  },
  {
    id: 'grayscale',
    label: 'Grayscale',
    cssFilter: 'grayscale(1) contrast(1.14) brightness(1.02)',
    swatchGradient: 'linear-gradient(135deg, #E4E4E7 0%, #27272A 100%)',
  },
  {
    id: 'vivid',
    label: 'Vivid',
    cssFilter: 'contrast(1.1) saturate(1.32) brightness(1.03)',
    swatchGradient: 'linear-gradient(135deg, #FF7B93 0%, #FFB86B 100%)',
  },
  {
    id: 'warm',
    label: 'Warm',
    cssFilter: 'contrast(1.04) saturate(1.12) sepia(0.18) brightness(1.02)',
    swatchGradient: 'linear-gradient(135deg, #FAD0A9 0%, #D97A54 100%)',
  },
  {
    id: 'film',
    label: 'Film',
    cssFilter: 'contrast(1.12) saturate(0.9) sepia(0.1) brightness(0.98)',
    swatchGradient: 'linear-gradient(135deg, #D5CFC4 0%, #5B5852 100%)',
  },
];

export function buildCssFilterString(filter: PhotoFilterPreset, enhance: boolean): string {
  const base = PHOTO_FILTER_PRESETS.find((p) => p.id === filter)?.cssFilter ?? 'none';
  if (!enhance) return base;
  const enhanceFilter = 'contrast(1.08) saturate(1.1) brightness(1.03)';
  return base === 'none' ? enhanceFilter : `${base} ${enhanceFilter}`;
}

/**
 * Fallback pixel pass when a browser lacks CanvasRenderingContext2D.filter support
 * (e.g., older WebKit/Safari builds) so exported bytes still reflect filter & enhance.
 */
function applyPixelFallback(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  filter: PhotoFilterPreset,
  enhance: boolean,
): void {
  if (filter === 'original' && !enhance) return;
  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  const contrastBoost = enhance ? 1.07 : 1.0;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    if (filter === 'grayscale') {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      r = luma;
      g = luma;
      b = luma;
    } else if (filter === 'sepia') {
      const sr = r * 0.393 + g * 0.769 + b * 0.189;
      const sg = r * 0.349 + g * 0.686 + b * 0.168;
      const sb = r * 0.272 + g * 0.534 + b * 0.131;
      r = r * 0.28 + sr * 0.72;
      g = g * 0.28 + sg * 0.72;
      b = b * 0.28 + sb * 0.72;
    } else if (filter === 'warm') {
      r = Math.min(255, r * 1.06);
      g = Math.min(255, g * 1.02);
      b = b * 0.93;
    } else if (filter === 'film') {
      r = Math.min(255, r * 1.03 + 4);
      g = Math.min(255, g * 1.01 + 2);
      b = Math.min(255, b * 0.96 + 4);
    } else if (filter === 'vivid') {
      const avg = (r + g + b) / 3;
      r = avg + (r - avg) * 1.28;
      g = avg + (g - avg) * 1.28;
      b = avg + (b - avg) * 1.28;
    }

    if (contrastBoost !== 1.0) {
      r = (r - 128) * contrastBoost + 131;
      g = (g - 128) * contrastBoost + 131;
      b = (b - 128) * contrastBoost + 131;
    }

    d[i] = Math.max(0, Math.min(255, r));
    d[i + 1] = Math.max(0, Math.min(255, g));
    d[i + 2] = Math.max(0, Math.min(255, b));
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Captures and processes a high-resolution frame from a live video stream,
 * matching the visible object-cover viewfinder framing and baking mirror flip + filter.
 */
export async function processCameraFrameToBlob(
  video: HTMLVideoElement,
  options: ImageProcessingOptions,
): Promise<{ blob: Blob; width: number; height: number } | null> {
  const rawW = video.videoWidth;
  const rawH = video.videoHeight;
  if (!rawW || !rawH) return null;

  const rect = video.getBoundingClientRect();
  const { sx, sy, sw, sh } = calculateObjectCoverCrop(rawW, rawH, rect.width, rect.height);

  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = sh;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const cssFilter = buildCssFilterString(options.filter, options.enhance);
  const supportsCanvasFilter = 'filter' in ctx;
  if (supportsCanvasFilter && cssFilter !== 'none') {
    ctx.filter = cssFilter;
  }

  ctx.save();
  if (options.mirror) {
    ctx.translate(sw, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);
  ctx.restore();

  if (!supportsCanvasFilter) {
    applyPixelFallback(ctx, sw, sh, options.filter, options.enhance);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94),
  );
  if (!blob) return null;
  return { blob, width: sw, height: sh };
}

/**
 * Applies selected filter preset / enhancement onto an already-captured raw blob
 * so users can restyle a captured preview before queuing or sending.
 */
export async function processImageBlobWithOptions(
  sourceBlob: Blob,
  options: Omit<ImageProcessingOptions, 'mirror'>,
): Promise<Blob> {
  const url = URL.createObjectURL(sourceBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to load captured image'));
      el.src = url;
    });
    const width = img.naturalWidth || 1;
    const height = img.naturalHeight || 1;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return sourceBlob;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const cssFilter = buildCssFilterString(options.filter, options.enhance);
    const supportsCanvasFilter = 'filter' in ctx;
    if (supportsCanvasFilter && cssFilter !== 'none') {
      ctx.filter = cssFilter;
    }

    ctx.drawImage(img, 0, 0, width, height);
    if (!supportsCanvasFilter) {
      applyPixelFallback(ctx, width, height, options.filter, options.enhance);
    }

    const out = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94),
    );
    return out ?? sourceBlob;
  } finally {
    URL.revokeObjectURL(url);
  }
}
