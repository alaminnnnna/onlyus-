import React, { useEffect, useState } from 'react';
import { Lock } from 'lucide-react';
import { api } from '../lib/api';
import type { PhotoRecord } from '../types';
import { DecryptedPhoto } from './DecryptedPhoto';

interface BatchPreviewStripProps {
  transferId: string;
  photoCount: number;
  roomKey: CryptoKey | null;
  onOpen: () => void;
}

export const BatchPreviewStrip: React.FC<BatchPreviewStripProps> = ({
  transferId,
  photoCount,
  roomKey,
  onOpen,
}) => {
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (photoCount <= 0 || !roomKey) {
      setLoaded(true);
      return;
    }

    let cancelled = false;
    api
      .listPhotos({ transferId, limit: 4 })
      .then((res) => {
        if (!cancelled) {
          setPhotos(res.photos.slice(0, 4));
          setLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [transferId, photoCount, roomKey]);

  if (photoCount <= 0) return null;

  const extraCount = Math.max(0, photoCount - 4);

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Preview photos in batch (${photoCount})`}
      className="mt-3 grid w-full max-w-sm grid-cols-4 gap-1.5 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[#161413] dark:focus-visible:ring-white"
    >
      {!loaded
        ? Array.from({ length: Math.min(4, photoCount) }).map((_, i) => (
            <div
              key={i}
              className="aspect-square rounded-lg bg-[#F3F0EC] dark:bg-[#1E1D22]"
            />
          ))
        : photos.length === 0
          ? (
            <div className="col-span-4 flex items-center gap-2 rounded-lg bg-[#F3F0EC] px-3 py-2 text-xs text-[#66615C] dark:bg-[#1E1D22] dark:text-[#A19B95]">
              <Lock className="h-3.5 w-3.5" />
              <span>Encrypted batch ready to open</span>
            </div>
          )
          : photos.map((photo, idx) => {
              const showMore = idx === 3 && extraCount > 0;
              return (
                <div
                  key={photo.id}
                  className="relative aspect-square overflow-hidden rounded-lg bg-[#F3F0EC] dark:bg-[#1E1D22]"
                >
                  <DecryptedPhoto
                    photo={photo}
                    roomKey={roomKey}
                    preferThumb
                    alt={photo.caption || photo.original_filename}
                    className="h-full w-full object-cover transition-transform duration-200 hover:scale-[1.03]"
                  />
                  {showMore && (
                    <span className="absolute inset-0 flex items-center justify-center bg-[#161413]/65 font-mono text-xs font-semibold text-white">
                      +{extraCount}
                    </span>
                  )}
                </div>
              );
            })}
    </button>
  );
};
