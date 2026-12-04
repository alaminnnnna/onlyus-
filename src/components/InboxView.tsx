import React, { useState } from 'react';
import { Bell, Download, Lock, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { downloadPhotosAsZip } from '../lib/download';
import { formatBytes, formatExpirationRemaining, formatRelativeTime } from '../lib/validation';
import type { TransferRecord } from '../types';
import { BatchPreviewStrip } from './BatchPreviewStrip';
import { ConfirmDialog } from './ConfirmDialog';
import { AnimatedListItem } from './reactbits/AnimatedListItem';
import { BlurFadeText } from './reactbits/BlurFadeText';
import { SpotlightSurface } from './reactbits/SpotlightSurface';

interface InboxViewProps {
  currentUserId: string;
  roomKey: CryptoKey | null;
  transfers: TransferRecord[];
  onViewTransfer: (transferId: string) => void;
  onTransferUpdated: (transfer: TransferRecord) => void;
  onTransferDeleted: (transferId: string) => void;
  onToast: (message: string, tone?: 'info' | 'error') => void;
}

export const InboxView: React.FC<InboxViewProps> = ({
  currentUserId,
  roomKey,
  transfers,
  onViewTransfer,
  onTransferUpdated,
  onTransferDeleted,
  onToast,
}) => {
  const [zipProgressMap, setZipProgressMap] = useState<Record<string, string>>({});
  const [deleteTarget, setDeleteTarget] = useState<TransferRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const handleDownloadAll = async (transfer: TransferRecord) => {
    if (!roomKey) return;
    const isSender = transfer.sender_id === currentUserId;
    if (!isSender && (!transfer.allow_download || !transfer.allow_zip_download)) {
      onToast('Downloads are disabled for this transfer.', 'error');
      return;
    }

    try {
      setZipProgressMap((prev) => ({ ...prev, [transfer.id]: 'Loading...' }));
      const { photos } = await api.listPhotos({ transferId: transfer.id, limit: 200 });
      if (photos.length === 0) {
        setZipProgressMap((prev) => {
          const next = { ...prev };
          delete next[transfer.id];
          return next;
        });
        onToast('No photos available in this transfer.', 'error');
        return;
      }

      const res = await downloadPhotosAsZip(
        photos,
        roomKey,
        transfer.transfer_name || `OnlyUs-${transfer.id.slice(0, 8)}`,
        (done, total, phase) => {
          setZipProgressMap((prev) => ({
            ...prev,
            [transfer.id]: phase === 'archiving' ? 'Zipping...' : `${done}/${total}`,
          }));
        },
      );
      setZipProgressMap((prev) => {
        const next = { ...prev };
        delete next[transfer.id];
        return next;
      });
      onToast(`Downloaded ${res.downloaded} photos as ZIP.`);
    } catch (err) {
      setZipProgressMap((prev) => {
        const next = { ...prev };
        delete next[transfer.id];
        return next;
      });
      onToast(err instanceof Error ? err.message : 'ZIP download failed.', 'error');
    }
  };

  const handleToggleDownloadPermission = async (transfer: TransferRecord) => {
    try {
      const nextVal = !Boolean(transfer.allow_download);
      const { transfer: updated } = await api.updateTransferPermissions(transfer.id, {
        allowDownload: nextVal,
        allowZipDownload: nextVal,
      });
      onTransferUpdated(updated);
      onToast(nextVal ? 'Downloads enabled.' : 'Downloads disabled.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update permission.', 'error');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteTransfer(deleteTarget.id);
      onTransferDeleted(deleteTarget.id);
      setDeleteTarget(null);
      onToast('Transfer deleted.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete transfer.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="animate-fade-up space-y-6">
      <div>
        <BlurFadeText as="h1" className="font-display text-2xl font-semibold tracking-tight">
          Notification
        </BlurFadeText>
        <p className="theme-muted-text mt-0.5 text-xs">
          Incoming and sent photo batch alerts update live without refreshing.
        </p>
      </div>

      {transfers.length === 0 ? (
        <div className="theme-divider border-t pt-14 text-center">
          <div className="theme-surface-alt theme-muted-text mx-auto flex h-11 w-11 items-center justify-center rounded-xl border">
            <Bell className="h-5 w-5" />
          </div>
          <p className="mt-4 font-display text-lg font-medium">All caught up</p>
          <p className="theme-muted-text mx-auto mt-1 max-w-xs text-xs leading-relaxed">
            New photo transfers between you and your partner will appear here live.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {transfers.map((tr, index) => {
            const isSender = tr.sender_id === currentUserId;
            const isExpired = tr.status === 'expired';
            const isUploading = tr.status === 'uploading';
            const isNew = !isSender && (tr.unviewed_count ?? 0) > 0 && !isExpired;
            const canDownload = isSender || Boolean(tr.allow_download && tr.allow_zip_download);
            const zipStatus = zipProgressMap[tr.id];

            return (
              <AnimatedListItem key={tr.id} index={index}>
                <SpotlightSurface className="rounded-2xl border p-4 transition-colors sm:p-5">
                  <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <h2 className="truncate text-base font-semibold">
                          {tr.transfer_name || 'Private photos'}
                        </h2>
                        {isNew && (
                          <span className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            New
                          </span>
                        )}
                      </div>

                      <p className="theme-muted-text text-xs">
                        <span>{isSender ? 'Sent by you' : `From ${tr.sender_name}`}</span>
                        <span aria-hidden="true"> · </span>
                        <span className="tabular-nums">
                          {isUploading
                            ? `Receiving ${tr.uploaded_count} of ${tr.photo_count}`
                            : `${tr.photo_count} photo${tr.photo_count === 1 ? '' : 's'}`}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">{formatBytes(tr.total_size)}</span>
                        <span aria-hidden="true"> · </span>
                        <span>{formatRelativeTime(tr.created_at)}</span>
                      </p>

                      {(tr.expires_at || isExpired || tr.caption) && (
                        <p className="theme-muted-text text-xs">
                          {tr.caption && <span>{tr.caption}</span>}
                          {tr.caption && (tr.expires_at || isExpired) && (
                            <span aria-hidden="true"> · </span>
                          )}
                          {isExpired ? (
                            <span className="text-red-600 dark:text-red-400">Expired</span>
                          ) : tr.expires_at ? (
                            <span>{formatExpirationRemaining(tr.expires_at)}</span>
                          ) : null}
                        </p>
                      )}

                      {!isExpired && tr.photo_count > 0 && (
                        <BatchPreviewStrip
                          transferId={tr.id}
                          photoCount={tr.photo_count}
                          roomKey={roomKey}
                          onOpen={() => onViewTransfer(tr.id)}
                        />
                      )}
                    </div>

                    {!isExpired && (
                      <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                        <button
                          type="button"
                          onClick={() => onViewTransfer(tr.id)}
                          className="theme-primary-btn min-h-[42px] cursor-pointer rounded-xl px-4 text-xs font-semibold transition-opacity hover:opacity-90"
                        >
                          View
                        </button>

                        {canDownload ? (
                          <button
                            type="button"
                            disabled={Boolean(zipStatus) || tr.photo_count === 0}
                            onClick={() => void handleDownloadAll(tr)}
                            className="theme-surface-alt inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium hover:opacity-85 disabled:opacity-50"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>{zipStatus || 'Download All'}</span>
                          </button>
                        ) : (
                          <span className="theme-muted-text inline-flex min-h-[42px] items-center gap-1.5 px-2 text-xs">
                            <Lock className="h-3.5 w-3.5" />
                            <span>Downloads off</span>
                          </span>
                        )}

                        {isSender && (
                          <button
                            type="button"
                            onClick={() => void handleToggleDownloadPermission(tr)}
                            className="theme-surface-alt min-h-[42px] cursor-pointer rounded-xl border px-3 text-xs font-medium hover:opacity-85"
                          >
                            {tr.allow_download ? 'Disable download' : 'Allow download'}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setDeleteTarget(tr)}
                          aria-label={`Delete ${tr.transfer_name || 'transfer'}`}
                          className="theme-surface-alt theme-muted-text flex h-[42px] w-[42px] cursor-pointer items-center justify-center rounded-xl border transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                </SpotlightSurface>
              </AnimatedListItem>
            );
          })}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete this transfer?"
        description="All photos in this transfer will be permanently deleted from the server for both of you."
        confirmLabel="Delete transfer"
        destructive
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
