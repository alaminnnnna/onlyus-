import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeFilename,
  validatePhotoFile,
  formatBytes,
  normalizePairingCode,
  formatPairingCodeDisplay,
  extractJoinCodeFromLocation,
  parseUnpairedRoute,
  computeExpiresAtIso,
  formatExpirationRemaining,
  filterGalleryPhotos,
} from './validation';
import { triggerHaptic } from './haptics';
import {
  buildCssFilterString,
  calculateObjectCoverCrop,
  PHOTO_FILTER_PRESETS,
  resolveInitialCameraFacing,
} from './imageProcessing';
import { buildBrowserNotificationPayload } from './notifications';
import {
  computeNextChatDockHidden,
  decodeChatEnvelope,
  encodeChatEnvelope,
} from './chatFormat';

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

test('pairing code normalization, formatting, and route parsing handle reserved routes safely', () => {
  assert.equal(normalizePairingCode('ab34-cd56'), 'AB34CD56');
  assert.equal(formatPairingCodeDisplay('ab34cd56'), 'AB34-CD56');
  assert.equal(extractJoinCodeFromLocation('https://onlyus.app/?code=ab34-cd56'), 'AB34-CD56');
  assert.equal(extractJoinCodeFromLocation('https://onlyus.app/join/xy12-zk98'), 'XY12-ZK98');
  assert.equal(extractJoinCodeFromLocation('onlyus-pair:MN56PQ78'), 'MN56-PQ78');
  assert.equal(extractJoinCodeFromLocation('http://localhost:3000/'), '');
  assert.equal(extractJoinCodeFromLocation('http://localhost:3000/join/password'), '');
  assert.equal(extractJoinCodeFromLocation('http://localhost:3000/join/passkey'), '');

  assert.deepEqual(parseUnpairedRoute('/'), { page: 'landing' });
  assert.deepEqual(parseUnpairedRoute('/create'), { page: 'create' });
  assert.deepEqual(parseUnpairedRoute('/join'), {
    page: 'join',
    mode: 'join-code',
    prefillCode: '',
  });
  assert.deepEqual(parseUnpairedRoute('/join/XY12-ZK98'), {
    page: 'join',
    mode: 'join-code',
    prefillCode: 'XY12-ZK98',
  });
  assert.deepEqual(parseUnpairedRoute('/join/password'), {
    page: 'join',
    mode: 'join-code',
    prefillCode: '',
  });
  assert.deepEqual(parseUnpairedRoute('/join/passkey'), {
    page: 'join',
    mode: 'passkey',
    prefillCode: '',
  });
  assert.deepEqual(parseUnpairedRoute('/?code=ab34-cd56'), {
    page: 'join',
    mode: 'join-code',
    prefillCode: 'AB34-CD56',
  });
});

test('imageProcessing filter presets build expected CSS filter strings', () => {
  assert.equal(PHOTO_FILTER_PRESETS.length, 8);
  assert.ok(PHOTO_FILTER_PRESETS.some((p) => p.id === 'rose_gold'));
  assert.ok(PHOTO_FILTER_PRESETS.some((p) => p.id === 'cool_mist'));
  assert.equal(buildCssFilterString('original', false), 'none');
  assert.equal(
    buildCssFilterString('original', true),
    'contrast(1.08) saturate(1.1) brightness(1.03)',
  );
  assert.ok(buildCssFilterString('sepia', false).includes('sepia('));
  assert.ok(buildCssFilterString('grayscale', true).includes('grayscale(1)'));
  assert.ok(buildCssFilterString('vivid', false).includes('saturate('));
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

test('resolveInitialCameraFacing defaults to front (user) and restores last opened camera', () => {
  assert.equal(resolveInitialCameraFacing(null), 'user');
  assert.equal(resolveInitialCameraFacing(undefined), 'user');
  assert.equal(resolveInitialCameraFacing('user'), 'user');
  assert.equal(resolveInitialCameraFacing('environment'), 'environment');
  assert.equal(resolveInitialCameraFacing('unknown'), 'user');
});

test('calculateObjectCoverCrop matches CSS object-cover framing from video stream dimensions', () => {
  // 16:9 landscape video (1920x1080) inside a 3:4 portrait viewfinder (300x400)
  assert.deepEqual(calculateObjectCoverCrop(1920, 1080, 300, 400), {
    sx: 555,
    sy: 0,
    sw: 810,
    sh: 1080,
  });

  // 3:4 portrait video (1080x1440) inside a 4:3 landscape viewfinder (400x300)
  assert.deepEqual(calculateObjectCoverCrop(1080, 1440, 400, 300), {
    sx: 0,
    sy: 315,
    sw: 1080,
    sh: 810,
  });

  // Matching aspect ratio stays uncropped
  assert.deepEqual(calculateObjectCoverCrop(1200, 900, 400, 300), {
    sx: 0,
    sy: 0,
    sw: 1200,
    sh: 900,
  });
});

test('buildBrowserNotificationPayload formats partner alert copy for messages, snaps, and pairing', () => {
  assert.deepEqual(buildBrowserNotificationPayload({ type: 'message', senderName: 'Maya' }), {
    title: 'Maya · OnlyUs',
    body: 'Sent you a new private message',
    tag: 'onlyus-chat',
  });
  assert.deepEqual(buildBrowserNotificationPayload({ type: 'snap', senderName: 'Liam', photoCount: 1 }), {
    title: 'Liam · OnlyUs',
    body: 'Sent you a new snap 📸',
    tag: 'onlyus-snap',
  });
  assert.deepEqual(buildBrowserNotificationPayload({ type: 'snap', senderName: 'Liam', photoCount: 4 }), {
    title: 'Liam · OnlyUs',
    body: 'Sent you 4 new photos 📸',
    tag: 'onlyus-snap',
  });
  assert.deepEqual(buildBrowserNotificationPayload({ type: 'pairing', senderName: 'Liam' }), {
    title: 'OnlyUs',
    body: 'Liam wants to join your private room',
    tag: 'onlyus-pairing',
  });
});

test('encodeChatEnvelope and decodeChatEnvelope preserve plain text and reply quotes', () => {
  assert.equal(encodeChatEnvelope('Good morning'), 'Good morning');
  assert.deepEqual(decodeChatEnvelope('Good morning'), {
    text: 'Good morning',
    replyTo: null,
  });

  const encoded = encodeChatEnvelope('Love this!', {
    id: 'm1',
    senderName: 'Maya',
    snippet: 'Check out the sunset outside',
  });
  assert.deepEqual(decodeChatEnvelope(encoded), {
    text: 'Love this!',
    replyTo: {
      id: 'm1',
      senderName: 'Maya',
      snippet: 'Check out the sunset outside',
    },
  });
});

test('computeNextChatDockHidden smoothly hides when typing or scrolling down and restores on blur or scroll up', () => {
  assert.equal(
    computeNextChatDockHidden({ inputFocused: true, hasDraftText: false, scrollDeltaY: 0, prevHidden: false }),
    true,
  );
  assert.equal(
    computeNextChatDockHidden({ inputFocused: false, hasDraftText: true, scrollDeltaY: 0, prevHidden: false }),
    true,
  );
  assert.equal(
    computeNextChatDockHidden({ inputFocused: false, hasDraftText: false, scrollDeltaY: 22, prevHidden: false }),
    true,
  );
  assert.equal(
    computeNextChatDockHidden({ inputFocused: false, hasDraftText: false, scrollDeltaY: -18, prevHidden: true }),
    false,
  );
  assert.equal(
    computeNextChatDockHidden({ inputFocused: false, hasDraftText: false, scrollDeltaY: 0, prevHidden: true }),
    true,
  );
});
