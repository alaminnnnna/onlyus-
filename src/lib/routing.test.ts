import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPairedRouteUrl,
  buildUnpairedStepUrl,
  parsePairedRoute,
  parsePairingStepFromSearch,
} from './routing';

test('parsePairedRoute parses primary paired routes and query filters cleanly', () => {
  assert.deepEqual(parsePairedRoute('/'), {
    tab: 'home',
    workflow: 'none',
    transferId: null,
    photoId: null,
  });

  assert.deepEqual(parsePairedRoute('/photos/'), {
    tab: 'photos',
    workflow: 'none',
    transferId: null,
    photoId: null,
  });

  assert.deepEqual(parsePairedRoute('/photos?transfer=tr-99&photo=ph-42'), {
    tab: 'photos',
    workflow: 'none',
    transferId: 'tr-99',
    photoId: 'ph-42',
  });

  assert.deepEqual(parsePairedRoute('/chat'), {
    tab: 'chat',
    workflow: 'none',
    transferId: null,
    photoId: null,
  });

  assert.deepEqual(parsePairedRoute('/notifications'), {
    tab: 'inbox',
    workflow: 'none',
    transferId: null,
    photoId: null,
  });

  assert.deepEqual(parsePairedRoute('/inbox'), {
    tab: 'inbox',
    workflow: 'none',
    transferId: null,
    photoId: null,
  });

  assert.deepEqual(parsePairedRoute('/settings'), {
    tab: 'settings',
    workflow: 'none',
    transferId: null,
    photoId: null,
  });

  assert.deepEqual(parsePairedRoute('/camera?tab=chat'), {
    tab: 'chat',
    workflow: 'camera',
    transferId: null,
    photoId: null,
  });

  assert.deepEqual(parsePairedRoute('/send?tab=invalid'), {
    tab: 'home',
    workflow: 'send',
    transferId: null,
    photoId: null,
  });
});

test('buildPairedRouteUrl generates minimal canonical URLs without stale params', () => {
  assert.equal(buildPairedRouteUrl({ tab: 'home' }), '/');
  assert.equal(buildPairedRouteUrl({ tab: 'chat' }), '/chat');
  assert.equal(buildPairedRouteUrl({ tab: 'inbox' }), '/notifications');
  assert.equal(buildPairedRouteUrl({ tab: 'settings' }), '/settings');
  assert.equal(buildPairedRouteUrl({ tab: 'photos', transferId: 'tr-1' }), '/photos?transfer=tr-1');
  assert.equal(
    buildPairedRouteUrl({ tab: 'photos', transferId: 'tr-1', photoId: 'ph-7' }),
    '/photos?transfer=tr-1&photo=ph-7',
  );
  assert.equal(buildPairedRouteUrl({ tab: 'home', workflow: 'camera' }), '/camera');
  assert.equal(buildPairedRouteUrl({ tab: 'chat', workflow: 'camera' }), '/camera?tab=chat');
  assert.equal(buildPairedRouteUrl({ tab: 'photos', workflow: 'send' }), '/send?tab=photos');
});

test('parsePairingStepFromSearch & buildUnpairedStepUrl preserve step & invite codes cleanly', () => {
  assert.equal(parsePairingStepFromSearch('/create'), null);
  assert.equal(parsePairingStepFromSearch('/create?step=connect'), 'connect');
  assert.equal(parsePairingStepFromSearch('/join?step=name'), 'name');

  assert.equal(buildUnpairedStepUrl('/create', 'name'), '/create');
  assert.equal(buildUnpairedStepUrl('/create', 'connect'), '/create?step=connect');
  assert.equal(buildUnpairedStepUrl('/join/passkey', 'connect'), '/join/passkey?step=connect');
  assert.equal(
    buildUnpairedStepUrl('/join', 'connect', '/?code=ABCD-1234'),
    '/join/ABCD-1234?step=connect',
  );
});
