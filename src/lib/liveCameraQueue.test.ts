import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveCameraBatchQueue } from './liveCameraQueue';

test('LiveCameraBatchQueue groups 5 rapid snaps into 1 transfer and uploads concurrently', async () => {
  let createdCount = 0;
  let completedIds: string[] = [];
  const uploaded: Array<{ transferId: string; id: string; sortOrder: number }> = [];

  const queue = new LiveCameraBatchQueue<{ id: string }>({
    concurrency: 3,
    finalizeDelayMs: 40,
    createTransfer: async () => {
      createdCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return 'tr-batch-1';
    },
    uploadItem: async (transferId, item, sortOrder) => {
      await new Promise((r) => setTimeout(r, 20));
      uploaded.push({ transferId, id: item.id, sortOrder });
    },
    completeTransfer: async (transferId) => {
      completedIds.push(transferId);
    },
  });

  // Rapid-fire 5 captures synchronously without awaiting
  for (let i = 1; i <= 5; i++) {
    queue.enqueue({ id: `snap-${i}` });
  }

  assert.equal(queue.getStatus().total, 5);
  assert.equal(queue.getStatus().isBusy, true);

  await queue.flush();

  assert.equal(createdCount, 1);
  assert.equal(uploaded.length, 5);
  assert.deepEqual(
    uploaded.map((u) => u.sortOrder).sort((a, b) => a - b),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(completedIds, ['tr-batch-1']);
  assert.equal(queue.getStatus().uploaded, 5);
  assert.equal(queue.getStatus().inFlight, 0);
});
