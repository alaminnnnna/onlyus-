import JSZip from 'jszip';
import type { PhotoRecord } from '../types';
import { api } from './api';
import { decryptBytesWithRoomKey } from './crypto';
import { unpackLivePhotoContainer } from './livePhoto';
import { sanitizeFilename } from './validation';

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeFilename(filename);
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 1000);
}

export async function decryptLivePhotoMedia(
  photo: PhotoRecord,
  roomKey: CryptoKey,
  signal?: AbortSignal,
): Promise<{ stillBlob: Blob; motionFrames: string[] | null }> {
  const meta = JSON.parse(photo.encryption_metadata) as {
    alg: string;
    iv: string;
    thumbIv?: string | null;
  };
  const cipher = await api.fetchEncryptedBlob(photo.id, false, signal);
  const plain = await decryptBytesWithRoomKey(roomKey, cipher, meta.iv);
  const { stillBytes, motionFrames } = unpackLivePhotoContainer(plain);
  const cleanBuffer = stillBytes.slice().buffer;
  return {
    stillBlob: new Blob([cleanBuffer], { type: photo.mime_type || 'image/jpeg' }),
    motionFrames,
  };
}

export async function decryptPhotoToBlob(
  photo: PhotoRecord,
  roomKey: CryptoKey,
  useThumb = false,
  downloadIntent = false,
  signal?: AbortSignal,
): Promise<Blob> {
  const meta = JSON.parse(photo.encryption_metadata) as {
    alg: string;
    iv: string;
    thumbIv?: string | null;
  };

  if (useThumb && meta.thumbIv) {
    const cipher = await api.fetchEncryptedThumb(photo.id, signal);
    const plain = await decryptBytesWithRoomKey(roomKey, cipher, meta.thumbIv);
    return new Blob([plain], { type: 'image/jpeg' });
  }

  const cipher = await api.fetchEncryptedBlob(photo.id, downloadIntent, signal);
  const plain = await decryptBytesWithRoomKey(roomKey, cipher, meta.iv);
  const { stillBytes } = unpackLivePhotoContainer(plain);
  const cleanBuffer = stillBytes.slice().buffer;
  return new Blob([cleanBuffer], { type: photo.mime_type || 'image/jpeg' });
}

export async function downloadSinglePhoto(photo: PhotoRecord, roomKey: CryptoKey): Promise<void> {
  const blob = await decryptPhotoToBlob(photo, roomKey, false, true);
  triggerBlobDownload(blob, photo.original_filename);
}

export async function downloadPhotosAsZip(
  photos: PhotoRecord[],
  roomKey: CryptoKey,
  zipFilename: string,
  onProgress: (completed: number, total: number, phase: 'fetching' | 'archiving') => void,
): Promise<{ downloaded: number; skipped: number }> {
  const zip = new JSZip();
  const usedNames = new Map<string, number>();
  let downloaded = 0;
  let skipped = 0;

  for (let i = 0; i < photos.length; i++) {
    const photo = photos[i];
    onProgress(i, photos.length, 'fetching');
    try {
      const blob = await decryptPhotoToBlob(photo, roomKey, false, true);
      const baseName = sanitizeFilename(photo.original_filename);
      const count = usedNames.get(baseName) ?? 0;
      usedNames.set(baseName, count + 1);
      const entryName =
        count === 0
          ? baseName
          : baseName.replace(/(\.[^.]+)$/, `_${count + 1}$1`);

      zip.file(entryName, blob);
      downloaded++;
    } catch {
      skipped++;
    }
    onProgress(i + 1, photos.length, 'fetching');
  }

  if (downloaded === 0) {
    throw new Error('No photos could be downloaded.');
  }

  onProgress(photos.length, photos.length, 'archiving');
  const zipBlob = await zip.generateAsync({
    type: 'blob',
    compression: 'STORE', // Images are already compressed; STORE keeps memory & CPU low
  });

  triggerBlobDownload(zipBlob, zipFilename.endsWith('.zip') ? zipFilename : `${zipFilename}.zip`);
  return { downloaded, skipped };
}
