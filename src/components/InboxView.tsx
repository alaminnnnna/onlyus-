import React, { useState } from 'react';
import { Download, Lock, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { downloadPhotosAsZip } from '../lib/download';
import { formatBytes, formatExpirationRemaining, formatRelativeTime } from '../lib/validation';
import type { TransferRecord } from '../types';
import { BatchPreviewStrip } from './BatchPreviewStrip';
import { ConfirmDialog } from './ConfirmDialog';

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
    <div className="animate-fade-up space-y-5">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight">Inbox</h1>
        <p className="mt-0.5 text-xs text-[#66615C] dark:text-[#9898A2]">
          Incoming and sent photo batches update live without refreshing.
        </p>
      </div>

      {transfers.length === 0 ? (
        <div className="rounded-2xl border border-[#E9E6E1] bg-white px-6 py-12 text-center dark:border-white/[0.09] dark:bg-[#121216]">
          <p className="text-sm text-[#66615C] dark:text-[#9898A2]">
            Your private inbox is empty.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {transfers.map((tr) => {
            const isSender = tr.sender_id === currentUserId;
            const isExpired = tr.status === 'expired';
            const isUploading = tr.status === 'uploading';
            const isNew = !isSender && (tr.unviewed_count ?? 0) > 0 && !isExpired;
            const canDownload = isSender || Boolean(tr.allow_download && tr.allow_zip_download);
            const zipStatus = zipProgressMap[tr.id];

            return (
              <div
                key={tr.id}
                className="rounded-2xl border border-[#E9E6E1] bg-white p-4 shadow-xs transition-colors dark:border-white/[0.09] dark:bg-[#121216] sm:p-5"
              >
                <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-base font-semibold text-[#161413] dark:text-[#F5F5F7]">
                        {tr.transfer_name || 'Private photos'}
                      </h2>
                      {isNew && (
                        <span className="font-mono text-xs font-semibold text-[#B83B52] dark:text-[#E1566E]">
                          New
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-[#66615C] dark:text-[#9898A2]">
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
                      <p className="text-xs text-[#66615C] dark:text-[#9898A2]">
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
                        className="min-h-[42px] rounded-xl bg-[#161413] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#2C2825] dark:bg-[#F5F5F7] dark:text-[#09090B] dark:hover:bg-white"
                      >
                        View
                      </button>

                      {canDownload ? (
                        <button
                          type="button"
                          disabled={Boolean(zipStatus) || tr.photo_count === 0}
                          onClick={() => void handleDownloadAll(tr)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[#E9E6E1] bg-[#FAF9F7] px-3.5 text-xs font-medium text-[#161413] hover:bg-[#F3F0EC] disabled:opacity-50 dark:border-white/[0.09] dark:bg-[#19191F] dark:text-[#F5F5F7] dark:hover:bg-[#27262C]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{zipStatus || 'Download All'}</span>
                        </button>
                      ) : (
                        <span className="inline-flex min-h-[42px] items-center gap-1.5 px-2 text-xs text-[#66615C] dark:text-[#9898A2]">
                          <Lock className="h-3.5 w-3.5" />
                          <span>Downloads off</span>
                        </span>
                      )}

                      {isSender && (
                        <button
                          type="button"
                          onClick={() => void handleToggleDownloadPermission(tr)}
                          className="min-h-[42px] rounded-xl border border-[#E9E6E1] px-3 text-xs font-medium text-[#161413] hover:bg-[#F3F0EC] dark:border-white/[0.09] dark:text-[#F5F5F7] dark:hover:bg-[#1E1D22]"
                        >
                          {tr.allow_download ? 'Disable download' : 'Allow download'}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setDeleteTarget(tr)}
                        aria-label={`Delete ${tr.transfer_name || 'transfer'}`}
                        className="flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-[#E9E6E1] text-[#66615C] hover:border-red-200 hover:bg-red-50 hover:text-red-600 dark:border-white/[0.09] dark:text-[#9898A2] dark:hover:bg-red-950/30"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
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
