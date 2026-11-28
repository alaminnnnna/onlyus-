import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { decryptPhotoToBlob } from '../lib/download';
import type { PhotoRecord } from '../types';

interface DecryptedPhotoProps {
  photo: PhotoRecord;
  roomKey: CryptoKey | null;
  preferThumb?: boolean;
  alt: string;
  className?: string;
}

export const DecryptedPhoto: React.FC<DecryptedPhotoProps> = ({
  photo,
  roomKey,
  preferThumb = true,
  alt,
  className = 'h-full w-full object-cover',
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    if (!roomKey) {
      setStatus('error');
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;
    const ctrl = new AbortController();

    setStatus('loading');
    decryptPhotoToBlob(photo, roomKey, preferThumb, false, ctrl.signal)
      .then((blob) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) {
          setStatus('error');
        }
      });

    return () => {
      cancelled = true;
      ctrl.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [photo.id, photo.encryption_metadata, roomKey, preferThumb]);

  if (status === 'loading') {
    return (
      <div className="h-full w-full animate-pulse bg-zinc-200/80 dark:bg-zinc-800/80" />
    );
  }

  if (status === 'error' || !objectUrl) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-zinc-100 p-2 text-center text-xs text-zinc-500 dark:bg-zinc-900 dark:text-zinc-400">
        <ImageOff className="h-5 w-5 opacity-70" />
        <span className="line-clamp-1 max-w-full">{photo.original_filename}</span>
      </div>
    );
  }

  return (
    <img
      src={objectUrl}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setStatus('error')}
    />
  );
};
