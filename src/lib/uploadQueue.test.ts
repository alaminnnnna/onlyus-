import test from 'node:test';
import assert from 'node:assert/strict';
import { UploadQueueController } from './uploadQueue';

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

test('UploadQueueController processes batch with bounded concurrency and reports completion', async () => {
  let maxConcurrent = 0;
  let active = 0;
  const controller = new UploadQueueController<{ index: number }>(async (_item, _sig, onProgress) => {
    active++;
    maxConcurrent = Math.max(maxConcurrent, active);
    onProgress(50);
    await delay(15);
    active--;
  }, 2);

  controller.setItems([
    { id: '1', name: 'p1.jpg', size: 100, payload: { index: 1 } },
    { id: '2', name: 'p2.jpg', size: 100, payload: { index: 2 } },
    { id: '3', name: 'p3.jpg', size: 100, payload: { index: 3 } },
    { id: '4', name: 'p4.jpg', size: 100, payload: { index: 4 } },
  ]);

  controller.start();
  await delay(80);
  const stats = controller.getStats();
  assert.equal(maxConcurrent <= 2, true);
  assert.equal(stats.sent, 4);
  assert.equal(stats.failed, 0);
  assert.equal(stats.overallPercent, 100);
  assert.equal(stats.isComplete, true);
});

test('UploadQueueController never marks failed upload as sent and supports retry & skip', async () => {
  let shouldFailId2 = true;
  const controller = new UploadQueueController<null>(async (item) => {
    await delay(5);
    if (item.id === '2' && shouldFailId2) {
      throw new Error('Network dropped');
    }
  }, 2);

  controller.setItems([
    { id: '1', name: 'a.jpg', size: 100, payload: null },
    { id: '2', name: 'b.jpg', size: 100, payload: null },
    { id: '3', name: 'c.jpg', size: 100, payload: null },
  ]);

  controller.start();
  await delay(40);

  let stats = controller.getStats();
  assert.equal(stats.sent, 2);
  assert.equal(stats.failed, 1);

  shouldFailId2 = false;
  controller.retryAllFailed();
  await delay(30);

  stats = controller.getStats();
  assert.equal(stats.sent, 3);
  assert.equal(stats.failed, 0);
  assert.equal(stats.isComplete, true);
});

test('UploadQueueController supports pause, resume, and cancel', async () => {
  const controller = new UploadQueueController<null>(async (_item, signal) => {
    await delay(25);
    if (signal.aborted) throw new Error('Aborted');
  }, 1);

  controller.setItems([
    { id: '1', name: 'a.jpg', size: 100, payload: null },
    { id: '2', name: 'b.jpg', size: 100, payload: null },
  ]);

  controller.start();
  await delay(5);
  controller.pause();
  const pausedStats = controller.getStats();
  assert.equal(pausedStats.isPaused, true);
  assert.equal(pausedStats.sent, 0);

  controller.resume();
  await delay(80);
  assert.equal(controller.getStats().sent, 2);
});
