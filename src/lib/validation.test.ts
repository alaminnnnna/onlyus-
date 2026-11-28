import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeFilename,
  validatePhotoFile,
  formatBytes,
  normalizePairingCode,
  formatPairingCodeDisplay,
  extractJoinCodeFromLocation,
  computeExpiresAtIso,
  formatExpirationRemaining,
  filterGalleryPhotos,
} from './validation';
import { triggerHaptic } from './haptics';
import { buildCssFilterString, PHOTO_FILTER_PRESETS } from './imageProcessing';

test('sanitizeFilename strips directory traversal and unsafe characters', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd.jpg');
  assert.equal(sanitizeFilename('C:\\Users\\Alex\\IMG_001.jpg'), 'IMG_001.jpg');
  assert.equal(sanitizeFilename('my<photo>?*.png'), 'my_photo___.png');
  assert.equal(sanitizeFilename('...'), 'photo.jpg');
});

test('validatePhotoFile accepts valid formats and rejects oversized or invalid files', () => {
  const ok = validatePhotoFile({ name: 'beach.jpg', type: 'image/jpeg', size: 2_000_000 });
  assert.equal(ok.valid, true);
  assert.equal(ok.normalizedMime, 'image/jpeg');

  const heic = validatePhotoFile({ name: 'IMG_10.HEIC', type: '', size: 1_500_000 });
  assert.equal(heic.valid, true);
  assert.equal(heic.isHeic, true);
  assert.equal(heic.normalizedMime, 'image/heic');

  const badType = validatePhotoFile({ name: 'script.js', type: 'text/javascript', size: 500 });
  assert.equal(badType.valid, false);

  const tooBig = validatePhotoFile({ name: 'raw.png', type: 'image/png', size: 30 * 1024 * 1024 });
  assert.equal(tooBig.valid, false);
});

test('pairing code normalization, formatting, and invite link extraction work cleanly', () => {
  assert.equal(normalizePairingCode('ab34-cd56'), 'AB34CD56');
  assert.equal(formatPairingCodeDisplay('ab34cd56'), 'AB34-CD56');
  assert.equal(extractJoinCodeFromLocation('https://onlyus.app/?code=ab34-cd56'), 'AB34-CD56');
  assert.equal(extractJoinCodeFromLocation('https://onlyus.app/join/xy12-zk98'), 'XY12-ZK98');
  assert.equal(extractJoinCodeFromLocation('onlyus-pair:MN56PQ78'), 'MN56-PQ78');
  assert.equal(extractJoinCodeFromLocation('http://localhost:3000/'), '');
});

test('imageProcessing filter presets build expected CSS filter strings', () => {
  assert.equal(PHOTO_FILTER_PRESETS.length, 5);
  assert.equal(buildCssFilterString('original', false), 'none');
  assert.equal(
    buildCssFilterString('original', true),
    'contrast(1.08) saturate(1.1) brightness(1.03)',
  );
  assert.ok(buildCssFilterString('mono', true).includes('grayscale(1)'));
});

test('formatBytes and expiration calculations return accurate values', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024 * 1024 * 5), '5.0 MB');
  assert.equal(computeExpiresAtIso('never', 1000), null);
  const exp = computeExpiresAtIso('1h', 1000);
  assert.equal(exp, new Date(1000 + 3600_000).toISOString());
  assert.equal(formatExpirationRemaining(exp, 1000 + 1800_000), 'Expires in 30m');
  assert.equal(formatExpirationRemaining(exp, 1000 + 3600_001), 'Expired');
});

test('filterGalleryPhotos filters by favorites, ownership, transfer, and search query', () => {
  const sample = [
    {
      id: '1',
      transfer_id: 't1',
      sender_id: 'u1',
      favorite: true,
      transfer_name: 'Weekend',
      caption: 'Sunset',
      original_filename: 'img1.jpg',
    },
    {
      id: '2',
      transfer_id: 't1',
      sender_id: 'u2',
      favorite: false,
      transfer_name: 'Weekend',
      caption: null,
      original_filename: 'img2.jpg',
    },
    {
      id: '3',
      transfer_id: 't2',
      sender_id: 'u2',
      favorite: true,
      transfer_name: 'Trip',
      caption: 'Beach',
      original_filename: 'img3.jpg',
    },
  ];

  assert.deepEqual(
    filterGalleryPhotos(sample, { currentUserId: 'u1', filter: 'favorites' }).map((p) => p.id),
    ['1', '3'],
  );
  assert.deepEqual(
    filterGalleryPhotos(sample, { currentUserId: 'u1', filter: 'received' }).map((p) => p.id),
    ['2', '3'],
  );
  assert.deepEqual(
    filterGalleryPhotos(sample, {
      currentUserId: 'u1',
      filter: 'favorites',
      searchQuery: 'beach',
    }).map((p) => p.id),
    ['3'],
  );
  assert.deepEqual(
    filterGalleryPhotos(sample, {
      currentUserId: 'u1',
      filter: 'all',
      activeTransferFilter: 't1',
    }).map((p) => p.id),
    ['1', '2'],
  );
});

test('triggerHaptic safely invokes navigator.vibrate when supported and returns false otherwise', () => {
  let vibratedWith: VibratePattern | Iterable<number> | null = null;
  const supported = triggerHaptic(15, {
    vibrate: (pattern) => {
      vibratedWith = pattern;
      return true;
    },
  });
  assert.equal(supported, true);
  assert.equal(vibratedWith, 15);
  assert.equal(triggerHaptic(12, undefined), false);
});

