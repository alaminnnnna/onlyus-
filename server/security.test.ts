import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  hashPassword,
  verifyPassword,
  generatePairingCode,
  hashPairingCode,
  isPathInsideRoot,
  RateLimiter,
} from './security';

test('scrypt password hashing verifies matching password and rejects wrong password', async () => {
  const hash = await hashPassword('CorrectHorseBattery99');
  assert.equal(await verifyPassword('CorrectHorseBattery99', hash), true);
  assert.equal(await verifyPassword('wrong-pass', hash), false);
});

test('pairing codes are 8-char random strings and normalize before hashing', () => {
  const c1 = generatePairingCode();
  const c2 = generatePairingCode();
  assert.equal(c1.length, 8);
  assert.notEqual(c1, c2);
  assert.equal(hashPairingCode(c1), hashPairingCode(`${c1.slice(0, 4)}-${c1.slice(4)}`.toLowerCase()));
});

test('isPathInsideRoot prevents path traversal escapes', () => {
  const root = path.resolve('/tmp/onlyus-storage');
  assert.equal(isPathInsideRoot(root, path.join(root, 'room1/tr1/p1.enc')), true);
  assert.equal(isPathInsideRoot(root, path.join(root, '../etc/passwd')), false);
  assert.equal(isPathInsideRoot(root, '/tmp/onlyus-storage-evil/file'), false);
});

test('RateLimiter enforces maxRequests per window and recovers after window expires', () => {
  const limiter = new RateLimiter(3, 1000);
  assert.equal(limiter.check('ip1', 100).allowed, true);
  assert.equal(limiter.check('ip1', 200).allowed, true);
  assert.equal(limiter.check('ip1', 300).allowed, true);
  const blocked = limiter.check('ip1', 400);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSec >= 1, true);
  assert.equal(limiter.check('ip1', 1200).allowed, true);
});
