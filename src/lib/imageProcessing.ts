export type PhotoFilterPreset = 'original' | 'warm' | 'film' | 'vivid' | 'mono';

export interface ImageProcessingOptions {
  mirror: boolean;
  filter: PhotoFilterPreset;
  enhance: boolean;
}

export const PHOTO_FILTER_PRESETS: Array<{
  id: PhotoFilterPreset;
  label: string;
  cssFilter: string;
}> = [
  { id: 'original', label: 'Natural', cssFilter: 'none' },
  {
    id: 'warm',
    label: 'Warm',
    cssFilter: 'contrast(1.04) saturate(1.12) sepia(0.14) brightness(1.02)',
  },
  {
    id: 'film',
    label: 'Film',
    cssFilter: 'contrast(1.1) saturate(0.92) sepia(0.08) brightness(0.99)',
  },
  {
    id: 'vivid',
    label: 'Vivid',
    cssFilter: 'contrast(1.09) saturate(1.26) brightness(1.03)',
  },
  {
    id: 'mono',
    label: 'Mono',
    cssFilter: 'grayscale(1) contrast(1.14) brightness(1.02)',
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

    if (filter === 'mono') {
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      r = luma;
      g = luma;
      b = luma;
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
      r = avg + (r - avg) * 1.24;
      g = avg + (g - avg) * 1.24;
      b = avg + (b - avg) * 1.24;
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
 * baking horizontal mirror flip and tone enhancement directly into exported JPEG bytes.
 */
export async function processCameraFrameToBlob(
  video: HTMLVideoElement,
  options: ImageProcessingOptions,
): Promise<{ blob: Blob; width: number; height: number } | null> {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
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
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, 0, 0, width, height);
  ctx.restore();

  if (!supportsCanvasFilter) {
    applyPixelFallback(ctx, width, height, options.filter, options.enhance);
  }

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94),
  );
  if (!blob) return null;
  return { blob, width, height };
}
