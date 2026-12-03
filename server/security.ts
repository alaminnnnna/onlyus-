import crypto from 'node:crypto';
import path from 'node:path';

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars, unambiguous

export function hashPassword(password: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      resolve(`${salt}:${derivedKey.toString('hex')}`);
    });
  });
}

export function verifyPassword(password: string, stored: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const parts = stored.split(':');
    if (parts.length !== 2) return resolve(false);
    const [salt, keyHex] = parts;
    if (!salt || !keyHex) return resolve(false);
    const keyBuf = Buffer.from(keyHex, 'hex');
    crypto.scrypt(password, salt, 64, (err, derivedKey) => {
      if (err) return reject(err);
      if (derivedKey.length !== keyBuf.length) return resolve(false);
      resolve(crypto.timingSafeEqual(derivedKey, keyBuf));
    });
  });
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateSecureId(): string {
  return crypto.randomUUID();
}

export function generatePairingCode(): string {
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += PAIRING_ALPHABET[crypto.randomInt(0, PAIRING_ALPHABET.length)];
  }
  return code;
}

export function hashPairingCode(code: string): string {
  let cleaned = code.trim();
  const urlMatch = cleaned.match(/[?&]code=([^&\s]+)/i);
  const joinPathMatch = cleaned.match(/\/join\/([A-Za-z0-9-]+)/i);
  if (urlMatch?.[1]) {
    cleaned = decodeURIComponent(urlMatch[1]);
  } else if (joinPathMatch?.[1]) {
    const segment = decodeURIComponent(joinPathMatch[1]);
    cleaned = segment === 'password' || segment === 'passkey' ? '' : segment;
  }
  cleaned = cleaned.replace(/^onlyus-pair:/i, '');
  const normalized = cleaned.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return crypto.createHash('sha256').update(`onlyus-pair:${normalized}`).digest('hex');
}

export function normalizeRoomPasskey(passkey: string): string {
  return passkey.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function hashPasskeyLookup(passkey: string): string {
  const normalized = normalizeRoomPasskey(passkey);
  return crypto.createHash('sha256').update(`onlyus-passkey:${normalized}`).digest('hex');
}

export function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function isPathInsideRoot(rootDir: string, candidatePath: string): boolean {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);
  return resolvedCandidate.startsWith(resolvedRoot + path.sep);
}

export class RateLimiter {
  private buckets = new Map<string, number[]>();
  private maxRequests: number;
  private windowMs: number;

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = nowMs - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.set(key, active);
      return { allowed: false, retryAfterSec };
    }

    active.push(nowMs);
    this.buckets.set(key, active);
    return { allowed: true, retryAfterSec: 0 };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
