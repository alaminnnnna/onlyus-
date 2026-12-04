import React from 'react';
import { ArrowRight, Camera, ImagePlus, ShieldCheck } from 'lucide-react';
import type { PhotoRecord, TransferRecord } from '../types';
import { DecryptedPhoto } from './DecryptedPhoto';
import { PartnerPairAvatar } from './PartnerPairAvatar';

interface HomeViewProps {
  userName?: string;
  partnerName: string;
  partnerOnline: boolean;
  roomKey: CryptoKey | null;
  recentTransfers: TransferRecord[];
  recentPhotos: PhotoRecord[];
  onOpenSend: () => void;
  onOpenCamera: () => void;
  onOpenGallery: () => void;
  onOpenPhotoViewer: (photo: PhotoRecord) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  userName = 'You',
  partnerName,
  partnerOnline,
  roomKey,
  recentTransfers,
  recentPhotos,
  onOpenSend,
  onOpenCamera,
  onOpenGallery,
  onOpenPhotoViewer,
}) => {
  const previewPhotos = recentPhotos.slice(0, 9);
  const useBentoHero = previewPhotos.length >= 5;

  return (
    <div className="animate-fade-up space-y-8">
      {/* Editorial Partner Hero & Actions */}
      <section className="theme-surface rounded-2xl border p-5 sm:p-7">
        <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-4">
            <PartnerPairAvatar
              userName={userName}
              partnerName={partnerName}
              partnerOnline={partnerOnline}
            />
            <div>
              <p className="theme-muted-text inline-flex items-center gap-1.5 text-xs font-medium">
                <ShieldCheck className="theme-accent-text h-3.5 w-3.5" />
                <span>Private room · End-to-end encrypted</span>
              </p>
              <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight sm:text-[28px]">
                Connected with {partnerName}
              </h1>
              <p className="theme-muted-text mt-1.5 text-sm">
                <span className={partnerOnline ? 'theme-accent-text font-medium' : ''}>
                  {partnerOnline ? 'Partner is active now' : 'Synced & encrypted'}
                </span>
                <span aria-hidden="true"> · </span>
                <span className="tabular-nums">
                  {recentPhotos.length} shared photo{recentPhotos.length === 1 ? '' : 's'}
                </span>
                {recentTransfers.length > 0 && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="tabular-nums">
                      {recentTransfers.length} batch{recentTransfers.length === 1 ? '' : 'es'}
                    </span>
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:flex sm:items-center">
            <button
              type="button"
              onClick={onOpenSend}
              className="theme-primary-btn inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl px-5 text-sm font-medium transition-opacity hover:opacity-90"
            >
              <ImagePlus className="h-4 w-4" />
              <span>Send Photos</span>
            </button>
            <button
              type="button"
              onClick={onOpenCamera}
              className="theme-surface-alt inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-xl border px-5 text-sm font-medium transition-opacity hover:opacity-85"
            >
              <Camera className="h-4 w-4" />
              <span>Take Photos</span>
            </button>
          </div>
        </div>
      </section>

      {/* Recent Photos Bento / Gallery Grid */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold tracking-tight text-[#161413] dark:text-[#F5F5F7]">
            Recent photos
          </h2>
          {recentPhotos.length > 0 && (
            <button
              type="button"
              onClick={onOpenGallery}
              className="inline-flex min-h-[36px] items-center gap-1 text-xs font-medium text-[#B83B52] hover:underline dark:text-[#E1566E]"
            >
              <span>Shared gallery</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {previewPhotos.length === 0 ? (
          <div className="theme-surface overflow-hidden rounded-2xl border">
            <div className="grid items-center gap-4 sm:grid-cols-12">
              <div className="aspect-[16/9] w-full overflow-hidden bg-gradient-to-br from-[#F3EFE9] to-[#E2D8CE] dark:from-[#1E1C20] dark:to-[#121114] sm:col-span-5">
                <img
                  src="/assets/aistudio/313179507ebdc1ae60db9838a90ce3b0_8cfd7f95.jpg"
                  alt="Couple embracing beside a river at golden sunset"
                  className="h-full w-full object-cover object-[center_55%]"
                />
              </div>
              <div className="space-y-2 p-5 sm:col-span-7 sm:px-6">
                <p className="font-display text-lg font-semibold">
                  Your shared gallery starts here
                </p>
                <p className="theme-muted-text text-sm leading-relaxed">
                  Photos shared between you and {partnerName} are encrypted before upload and appear right away.
                </p>
                <div className="flex flex-wrap gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={onOpenSend}
                    className="theme-primary-btn inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl px-4 text-xs font-semibold hover:opacity-90"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    <span>Select photos</span>
                  </button>
                  <button
                    type="button"
                    onClick={onOpenCamera}
                    className="theme-surface-alt inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-xl border px-4 text-xs font-medium hover:opacity-85"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    <span>Take photo</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
            {previewPhotos.map((photo, index) => {
              const isFeatured = useBentoHero && index === 0;
              return (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => onOpenPhotoViewer(photo)}
                  aria-label={`View ${photo.original_filename}`}
                  className={`group relative overflow-hidden rounded-xl bg-[#EFECE7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#B83B52] dark:bg-[#19191F] ${
                    isFeatured
                      ? 'col-span-2 aspect-[4/3] sm:col-span-2 sm:row-span-2 sm:aspect-square'
                      : 'aspect-square'
                  }`}
                >
                  <DecryptedPhoto
                    photo={photo}
                    roomKey={roomKey}
                    preferThumb={!isFeatured}
                    alt={photo.caption || photo.original_filename}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/55 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100"
                  />
                  {photo.caption && (
                    <span className="pointer-events-none absolute bottom-2.5 left-3 right-3 truncate text-left text-xs font-medium text-white opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                      {photo.caption}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
