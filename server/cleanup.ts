import { deleteEncryptedBlob, execute, getRoomMembers, queryAll } from './store';
import { emitToRoom } from './realtime';
import { generateSecureId } from './security';

export async function safeDeleteStorageFile(storageRef: string | null): Promise<void> {
  await deleteEncryptedBlob(storageRef);
}

export async function deleteTransferFiles(transferId: string): Promise<void> {
  const photos = await queryAll<{ id: string; storage_path: string; thumb_path: string | null }>(
    `SELECT id, storage_path, thumb_path FROM photos WHERE transfer_id = ?`,
    [transferId],
  );

  for (const photo of photos) {
    await safeDeleteStorageFile(photo.storage_path);
    await safeDeleteStorageFile(photo.thumb_path);
  }
}

export async function runExpirationCleanup(): Promise<number> {
  const nowIso = new Date().toISOString();

  // Clean up expired sessions, unused expired pairing codes, and stale upload chunks (> 2h)
  await execute(`DELETE FROM sessions WHERE expires_at <= ?`, [nowIso]);
  await execute(`DELETE FROM pairing_codes WHERE expires_at <= ? AND used_at IS NULL`, [nowIso]);
  const chunkCutoff = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  await execute(`DELETE FROM upload_chunks WHERE created_at <= ?`, [chunkCutoff]);

  const expiredTransfers = await queryAll<{
    id: string;
    room_id: string;
    transfer_name: string | null;
  }>(
    `SELECT id, room_id, transfer_name
     FROM transfers
     WHERE expires_at IS NOT NULL
       AND expires_at <= ?
       AND status NOT IN ('expired', 'deleted')`,
    [nowIso],
  );

  let cleaned = 0;

  for (const transfer of expiredTransfers) {
    try {
      await deleteTransferFiles(transfer.id);
      await execute(`DELETE FROM photos WHERE transfer_id = ?`, [transfer.id]);
      await execute(`UPDATE transfers SET status = 'expired', photo_count = 0 WHERE id = ?`, [
        transfer.id,
      ]);

      const members = await getRoomMembers(transfer.room_id);
      const label = transfer.transfer_name ? `"${transfer.transfer_name}"` : 'A transfer';
      for (const m of members) {
        await execute(
          `INSERT INTO notifications (id, user_id, transfer_id, notification_type, message, created_at)
           VALUES (?, ?, ?, 'transfer_expired', ?, ?)`,
          [generateSecureId(), m.user_id, transfer.id, `${label} has expired and been removed.`, nowIso],
        );
      }

      await emitToRoom(transfer.room_id, 'transfer:expired', {
        transferId: transfer.id,
        roomId: transfer.room_id,
      });
      cleaned++;
    } catch (err) {
      console.error('Cleanup retry needed for transfer:', transfer.id, err);
    }
  }

  return cleaned;
}

export function startCleanupScheduler(): NodeJS.Timeout {
  runExpirationCleanup().catch((e) => console.error('Initial cleanup error:', e));
  return setInterval(() => {
    runExpirationCleanup().catch((e) => console.error('Scheduled cleanup error:', e));
  }, 30_000);
}
