import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CAMERA_PREFERENCES, resolveCameraPreferences } from './cameraSettings';
import { buildCssFilterString } from './imageProcessing';
import { packLivePhotoContainer, unpackLivePhotoContainer } from './livePhoto';

test('resolveCameraPreferences falls back cleanly on invalid input and respects booleans', () => {
  assert.deepEqual(resolveCameraPreferences(null), DEFAULT_CAMERA_PREFERENCES);
  assert.deepEqual(resolveCameraPreferences('{bad-json'), DEFAULT_CAMERA_PREFERENCES);
  assert.deepEqual(
    resolveCameraPreferences(
      JSON.stringify({
        hqEnhance: false,
        instantLiveSend: false,
        livePhotoMotion: true,
        aspectRatio: '4:3',
        showGrid: true,
        timerSeconds: 3,
      }),
    ),
    {
      hqEnhance: false,
      instantLiveSend: false,
      livePhotoMotion: true,
      aspectRatio: '4:3',
      showGrid: true,
      timerSeconds: 3,
    },
  );
  assert.deepEqual(
    resolveCameraPreferences(JSON.stringify({ aspectRatio: 'weird', timerSeconds: 99 })),
    DEFAULT_CAMERA_PREFERENCES,
  );
});

test('packLivePhotoContainer & unpackLivePhotoContainer round-trip still JPEG and motion frames cleanly', () => {
  const still = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 10, 20, 30, 0xff, 0xd9]);
  const frames = [
    'data:image/jpeg;base64,/9j/4AAQ1',
    'data:image/jpeg;base64,/9j/4AAQ2',
    'data:image/jpeg;base64,/9j/4AAQ3',
  ];

  const packed = packLivePhotoContainer(still, frames);
  assert.ok(packed.length > still.length);

  const unpacked = unpackLivePhotoContainer(packed);
  assert.deepEqual(Array.from(unpacked.stillBytes), Array.from(still));
  assert.deepEqual(unpacked.motionFrames, frames);

  // Plain JPEG without trailer returns original bytes & null motionFrames
  const plain = unpackLivePhotoContainer(still);
  assert.deepEqual(Array.from(plain.stillBytes), Array.from(still));
  assert.equal(plain.motionFrames, null);
});

test('buildCssFilterString incorporates iOS Photographic Style Tone/Color/Palette adjustments', () => {
  const base = buildCssFilterString('rose_gold', true);
  assert.ok(base.includes('contrast'));

  const adjusted = buildCssFilterString('rose_gold', true, {
    tone: -50,
    color: 100,
    palette: 60,
  });
  assert.ok(adjusted.includes('brightness('));
  assert.ok(adjusted.includes('saturate('));
});
