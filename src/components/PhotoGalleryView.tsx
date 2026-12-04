import React, { useMemo, useState } from 'react';
import { Check, Download, Grid3x3, Heart, Image, LayoutGrid, Search, Trash2, X } from 'lucide-react';
import { downloadPhotosAsZip } from '../lib/download';
import { filterGalleryPhotos, formatRelativeTime, type GalleryFilter } from '../lib/validation';
import type { PhotoRecord, TransferRecord } from '../types';
import { ConfirmDialog } from './ConfirmDialog';
import { DecryptedPhoto } from './DecryptedPhoto';
import { BlurFadeText } from './reactbits/BlurFadeText';

interface PhotoGalleryViewProps {
  currentUserId: string;
  roomKey: CryptoKey | null;
  photos: PhotoRecord[];
  transfers: TransferRecord[];
  activeTransferFilter: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  onClearTransferFilter: () => void;
  onOpenViewer: (photo: PhotoRecord, visibleList: PhotoRecord[]) => void;
  onBulkDelete: (photoIds: string[]) => Promise<void>;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

export const PhotoGalleryView: React.FC<PhotoGalleryViewProps> = ({
  currentUserId,
  roomKey,
  photos,
  transfers,
  activeTransferFilter,
  hasMore,
  loadingMore,
  onLoadMore,
  onClearTransferFilter,
  onOpenViewer,
  onBulkDelete,
  onToast,
}) => {
  const [filterOwner, setFilterOwner] = useState<GalleryFilter>('all');
  const [density, setDensity] = useState<'comfortable' | 'compact'>('comfortable');
  const [searchQuery, setSearchQuery] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const activeTransferObj = useMemo(
    () => transfers.find((t) => t.id === activeTransferFilter) ?? null,
    [transfers, activeTransferFilter],
  );

  const favoriteCount = useMemo(
    () => photos.filter((p) => (!activeTransferFilter || p.transfer_id === activeTransferFilter) && p.favorite).length,
    [photos, activeTransferFilter],
  );

  const filteredPhotos = useMemo(
    () =>
      filterGalleryPhotos(photos, {
        currentUserId,
        filter: filterOwner,
        activeTransferFilter,
        searchQuery,
      }),
    [photos, activeTransferFilter, filterOwner, currentUserId, searchQuery],
  );

  // Group by calendar date for clean photo-first browsing
  const dateGroups = useMemo(() => {
    const groups: Array<{ label: string; items: PhotoRecord[] }> = [];
    const map = new Map<string, PhotoRecord[]>();
    for (const p of filteredPhotos) {
      const d = new Date(p.created_at);
      const label = Number.isNaN(d.getTime())
        ? 'Recent'
        : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
      let list = map.get(label);
      if (!list) {
        list = [];
        map.set(label, list);
        groups.push({ label, items: list });
      }
      list.push(p);
    }
    return groups;
  }, [filteredPhotos]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDownloadSelected = async () => {
    if (!roomKey) return;
    const chosen = filteredPhotos.filter((p) => selectedIds.has(p.id));
    const downloadable = chosen.filter(
      (p) => p.allow_download || p.sender_id === currentUserId,
    );

    if (downloadable.length === 0) {
      onToast('Downloads are disabled for the selected photos.', 'error');
      return;
    }

    try {
      const result = await downloadPhotosAsZip(
        downloadable,
        roomKey,
        activeTransferObj?.transfer_name || 'OnlyUs-photos',
        (done, total, phase) => {
          setZipProgress(
            phase === 'archiving'
              ? 'Creating ZIP...'
              : `Preparing ${done} of ${total}...`,
          );
        },
      );
      setZipProgress(null);
      onToast(
        result.skipped > 0
          ? `Downloaded ${result.downloaded} photos (${result.skipped} skipped).`
          : `Downloaded ${result.downloaded} photos as ZIP.`,
      );
      setSelecting(false);
      setSelectedIds(new Set());
    } catch (err) {
      setZipProgress(null);
      onToast(err instanceof Error ? err.message : 'ZIP download failed.', 'error');
    }
  };

  const handleConfirmBulkDelete = async () => {
    setDeleting(true);
    try {
      await onBulkDelete(Array.from(selectedIds));
      setSelectedIds(new Set());
      setSelecting(false);
      setConfirmDeleteOpen(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const gridClass =
    density === 'compact'
      ? 'grid grid-cols-3 gap-1.5 sm:grid-cols-4 md:grid-cols-6 md:gap-2'
      : 'grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 md:gap-3';

  return (
    <div className="animate-fade-up space-y-5">
      {/* Header & Controls */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <BlurFadeText as="h1" className="font-display text-2xl font-semibold tracking-tight">
            {activeTransferObj ? activeTransferObj.transfer_name || 'Private photos' : 'Shared Gallery'}
          </BlurFadeText>
          <p className="theme-muted-text mt-0.5 text-xs">
            <span className="tabular-nums">{filteredPhotos.length}</span> photo{filteredPhotos.length === 1 ? '' : 's'}
            {activeTransferObj && (
              <>
                <span aria-hidden="true"> · </span>
                <span>From {activeTransferObj.sender_name}</span>
                <span aria-hidden="true"> · </span>
                <span>{formatRelativeTime(activeTransferObj.created_at)}</span>
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeTransferFilter && (
            <button
              type="button"
              onClick={onClearTransferFilter}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E9E6E1] bg-white px-3 text-xs font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.09] dark:bg-[#121216] dark:text-[#F5F5F7]"
            >
              <X className="h-3.5 w-3.5" />
              <span>All photos</span>
            </button>
          )}
          <div
            className="theme-surface inline-flex rounded-xl border p-0.5"
            role="group"
            aria-label="Gallery density"
          >
            <button
              type="button"
              onClick={() => setDensity('comfortable')}
              aria-label="Standard grid"
              aria-pressed={density === 'comfortable'}
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                density === 'comfortable'
                  ? 'theme-surface-alt'
                  : 'theme-muted-text'
              }`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setDensity('compact')}
              aria-label="Compact grid"
              aria-pressed={density === 'compact'}
              className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                density === 'compact'
                  ? 'theme-surface-alt'
                  : 'theme-muted-text'
              }`}
            >
              <Grid3x3 className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setSelecting((s) => !s);
              setSelectedIds(new Set());
            }}
            className={`min-h-[40px] cursor-pointer rounded-xl border px-3.5 text-xs font-medium transition-colors ${
              selecting
                ? 'theme-primary-btn border-transparent'
                : 'theme-surface hover:opacity-90'
            }`}
          >
            {selecting ? 'Cancel selection' : 'Select'}
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="theme-surface-alt inline-flex flex-wrap rounded-xl border p-1">
          {(['all', 'favorites', 'received', 'sent'] as const).map((key) => {
            const active = filterOwner === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setFilterOwner(key)}
                aria-pressed={active}
                className={`inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-white text-[#161413] shadow-xs dark:bg-[#1E1E24] dark:text-[#F5F5F7]'
                    : 'theme-muted-text hover:text-[#161413] dark:hover:text-[#F5F5F7]'
                }`}
              >
                {key === 'favorites' && (
                  <Heart
                    className={`h-3.5 w-3.5 ${
                      active || favoriteCount > 0
                        ? 'fill-rose-500 text-rose-500 dark:fill-rose-400 dark:text-rose-400'
                        : ''
                    }`}
                  />
                )}
                <span>
                  {key === 'all'
                    ? 'All'
                    : key === 'favorites'
                      ? 'Favorites'
                      : key === 'received'
                        ? 'Received'
                        : 'Sent'}
                </span>
                {key === 'favorites' && favoriteCount > 0 && (
                  <span className="theme-muted-text font-mono text-[11px] tabular-nums">
                    {favoriteCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:max-w-xs">
          <Search className="theme-muted-text pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by transfer or note..."
            aria-label="Search photos"
            className="theme-composer-input min-h-[40px] w-full rounded-xl border pl-9 pr-3 text-sm outline-none transition-colors focus:border-[#161413]/40 dark:focus:border-white/40"
          />
        </div>
      </div>

      {/* Sticky Multi-Select Action Bar */}
      {selecting && (
        <div className="sticky top-[58px] z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E9E6E1] bg-white/95 px-4 py-3 shadow-sm backdrop-blur-md dark:border-white/[0.09] dark:bg-[#121216]/95 md:top-[72px]">
          <span className="text-sm font-medium tabular-nums">
            {selectedIds.size} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (selectedIds.size === filteredPhotos.length) {
                  setSelectedIds(new Set());
                } else {
                  setSelectedIds(new Set(filteredPhotos.map((p) => p.id)));
                }
              }}
              className="min-h-[40px] rounded-xl border border-[#E9E6E1] px-3 text-xs font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.09] dark:text-[#F5F5F7]"
            >
              {selectedIds.size === filteredPhotos.length ? 'Unselect all' : 'Select all'}
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0 || Boolean(zipProgress)}
              onClick={() => void handleDownloadSelected()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#161413] px-3.5 text-xs font-semibold text-white disabled:opacity-50 dark:bg-[#F5F5F7] dark:text-[#09090B]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{zipProgress || 'Download ZIP'}</span>
            </button>
            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => setConfirmDeleteOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 px-3.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-red-900/50 dark:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          </div>
        </div>
      )}

      {/* Photo Grid Grouped by Date */}
      {filteredPhotos.length === 0 ? (
        <div className="theme-divider border-t pt-14 text-center">
          <div className="theme-surface-alt theme-muted-text mx-auto flex h-11 w-11 items-center justify-center rounded-xl border">
            <Image className="h-5 w-5" />
          </div>
          <p className="mt-4 font-display text-lg font-medium">
            {filterOwner === 'favorites' && !searchQuery.trim()
              ? 'No favorite memories yet'
              : 'No matching photos'}
          </p>
          <p className="theme-muted-text mx-auto mt-1 max-w-xs text-xs leading-relaxed">
            {filterOwner === 'favorites' && !searchQuery.trim()
              ? 'Open any photo and tap the heart to save your favorites here.'
              : 'Try another filter or clear your search query.'}
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {dateGroups.map((group) => (
            <section key={group.label} className="space-y-2.5">
              <h2 className="theme-muted-text font-mono text-xs font-medium">
                {group.label}
              </h2>
              <div className={gridClass}>
                {group.items.map((photo) => {
                  const isSelected = selectedIds.has(photo.id);
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      onClick={() => {
                        if (selecting) toggleSelect(photo.id);
                        else onOpenViewer(photo, filteredPhotos);
                      }}
                      aria-label={
                        selecting
                          ? `Select ${photo.original_filename}`
                          : `Open ${photo.original_filename}`
                      }
                      className={`group relative aspect-square cursor-pointer overflow-hidden rounded-xl bg-black/[0.04] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#161413] dark:bg-white/[0.06] dark:focus-visible:ring-white ${
                        isSelected ? 'ring-2 ring-[#161413] ring-offset-2 dark:ring-white dark:ring-offset-[#09090B]' : ''
                      }`}
                    >
                      <DecryptedPhoto
                        photo={photo}
                        roomKey={roomKey}
                        preferThumb
                        alt={photo.caption || photo.original_filename}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      {selecting && (
                        <span
                          className={`absolute right-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border ${
                            isSelected
                              ? 'border-[#161413] bg-[#161413] text-white dark:border-[#F5F5F7] dark:bg-[#F5F5F7] dark:text-[#09090B]'
                              : 'border-white bg-black/45 text-transparent'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      )}
                      {photo.favorite && (
                        <span
                          aria-label="Favorited"
                          className="absolute bottom-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 backdrop-blur-xs"
                        >
                          <Heart className="h-3.5 w-3.5 fill-rose-500 text-rose-500" />
                        </span>
                      )}
                      {photo.viewing_mode === 'one_time' && (
                        <span className="absolute bottom-2 left-2 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-medium text-white">
                          One-time
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}

          {hasMore && !activeTransferFilter && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={onLoadMore}
                className="min-h-[44px] rounded-xl border border-[#E9E6E1] bg-white px-6 text-sm font-medium text-[#161413] hover:bg-[#F3F0EC] disabled:opacity-50 dark:border-white/[0.09] dark:bg-[#121216] dark:text-[#F5F5F7]"
              >
                {loadingMore ? 'Loading...' : 'Load older photos'}
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={`Delete ${selectedIds.size} photo${selectedIds.size === 1 ? '' : 's'}?`}
        description="This immediately removes the encrypted files from the server for both of you. This cannot be undone."
        confirmLabel="Delete permanently"
        destructive
        busy={deleting}
        onConfirm={() => void handleConfirmBulkDelete()}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
};
