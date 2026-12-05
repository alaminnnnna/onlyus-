import type { NextFunction, Request, RequestHandler, Response } from 'express';
import express from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import {
  execute,
  getActiveRoomForUser,
  getEncryptedBlob,
  getRoomMembers,
  isServerlessRuntime,
  putEncryptedBlob,
  queryAll,
  queryOne,
} from './store';
import { deleteTransferFiles, runExpirationCleanup, safeDeleteStorageFile } from './cleanup';
import { emitToRoom, emitToUser, isUserOnline } from './realtime';
import {
  generatePairingCode,
  generateSecureId,
  generateSessionToken,
  hashPairingCode,
  hashPasskeyLookup,
  hashPassword,
  hashToken,
  normalizeRoomPasskey,
  RateLimiter,
  verifyPassword,
} from './security';
import { ALLOWED_MIME_TYPES, MAX_FILE_SIZE_BYTES, sanitizeFilename } from '../src/lib/validation';

interface AuthenticatedRequest extends Request {
  authUser?: {
    id: string;
    displayName: string;
    publicKeyJwk: string;
  };
  sessionId?: string;
}

const authLimiter = new RateLimiter(40, 15 * 60 * 1000);
const pairingLimiter = new RateLimiter(40, 15 * 60 * 1000);
const SESSION_COOKIE_NAME = 'onlyus_session';
const TEN_YEARS_MS = 10 * 365 * 24 * 60 * 60 * 1000;

let lastServerlessCleanupMs = 0;

function maybeTriggerServerlessCleanup(): void {
  if (!isServerlessRuntime) return;
  const now = Date.now();
  if (now - lastServerlessCleanupMs > 30_000) {
    lastServerlessCleanupMs = now;
    runExpirationCleanup().catch(() => {});
  }
}

const wrap =
  (fn: (req: AuthenticatedRequest, res: Response, next: NextFunction) => unknown): RequestHandler =>
  (req, res, next) => {
    Promise.resolve(fn(req as AuthenticatedRequest, res, next)).catch(next);
  };

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string, expiresAt: Date): void {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    Boolean(process.env.VERCEL);

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Expires=${expiresAt.toUTCString()}`,
    `Max-Age=${Math.floor(TEN_YEARS_MS / 1000)}`,
  ];

  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
}

function requireCsrfForCookieMutation(req: Request, res: Response, next: NextFunction): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (hasBearer) {
    return next();
  }
  const customHeader = req.headers['x-requested-with'];
  if (customHeader !== 'OnlyUs') {
    res.status(403).json({ error: 'Missing required request verification header.' });
    return;
  }
  next();
}

const requireAuth: RequestHandler = wrap(async (req, res, next) => {
  const bearer = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7).trim()
    : undefined;
  const cookies = parseCookies(req.headers.cookie);
  const token = bearer || cookies[SESSION_COOKIE_NAME];

  if (!token) {
    res.status(401).json({ error: 'Connection session required.' });
    return;
  }

  const tokenHash = hashToken(token);
  const session = await queryOne<{
    session_id: string;
    user_id: string;
    expires_at: string;
    public_key_jwk: string;
    display_name: string;
  }>(
    `SELECT s.id AS session_id, s.user_id, s.expires_at,
            u.public_key_jwk, p.display_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     JOIN profiles p ON p.id = s.user_id
     WHERE s.token_hash = ?
     LIMIT 1`,
    [tokenHash],
  );

  if (!session) {
    res.status(401).json({ error: 'Session not found.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const renewedExpires = new Date(Date.now() + TEN_YEARS_MS).toISOString();
  await execute(`UPDATE sessions SET expires_at = ? WHERE id = ?`, [renewedExpires, session.session_id]);
  await execute(`UPDATE devices SET last_seen = ? WHERE user_id = ?`, [nowIso, session.user_id]);

  req.authUser = {
    id: session.user_id,
    displayName: session.display_name,
    publicKeyJwk: session.public_key_jwk,
  };
  req.sessionId = session.session_id;
  next();
});

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

async function isPartnerRecentlySeen(userId: string): Promise<boolean> {
  if (isUserOnline(userId)) return true;
  if (!isServerlessRuntime) return false;
  const row = await queryOne<{ last_seen: string }>(
    `SELECT last_seen FROM devices WHERE user_id = ? ORDER BY last_seen DESC LIMIT 1`,
    [userId],
  );
  if (!row?.last_seen) return false;
  const parsed = Date.parse(row.last_seen);
  return Number.isFinite(parsed) && Date.now() - parsed < 15_000;
}

async function buildUserSnapshot(userId: string) {
  const user = await queryOne<{
    id: string;
    public_key_jwk: string;
    display_name: string;
  }>(
    `SELECT u.id, u.public_key_jwk, p.display_name
     FROM users u
     JOIN profiles p ON p.id = u.id
     WHERE u.id = ?`,
    [userId],
  );

  if (!user) return null;

  const room = await getActiveRoomForUser(userId);
  let roomInfo: Record<string, unknown> | null = null;

  if (room) {
    const members = await getRoomMembers(room.id);
    const me = members.find((m) => m.user_id === userId);
    const partner = members.find((m) => m.user_id !== userId);

    const activeCode =
      room.created_by === userId && room.status === 'pending'
        ? await queryOne<{ expires_at: string }>(
            `SELECT expires_at FROM pairing_codes WHERE room_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC LIMIT 1`,
            [room.id, new Date().toISOString()],
          )
        : undefined;

    roomInfo = {
      id: room.id,
      status: room.status,
      role: room.role,
      approved: Boolean(me?.approved),
      confirmed: Boolean(me?.confirmed),
      wrappedRoomKey: me?.wrapped_room_key || null,
      keySenderPublicJwk: me?.key_sender_public_jwk || null,
      hasActiveCode: Boolean(activeCode),
      codeExpiresAt: activeCode?.expires_at || null,
      hasPassword: Boolean(room.room_password_hash),
      hasPasskey: Boolean(room.room_passkey_hash),
      partner: partner
        ? {
            id: partner.user_id,
            displayName: partner.display_name,
            publicKeyJwk: partner.public_key_jwk,
            approved: Boolean(partner.approved),
            confirmed: Boolean(partner.confirmed),
            online: await isPartnerRecentlySeen(partner.user_id),
          }
        : null,
    };
  }

  const unreadRow = await queryOne<{ cnt: number | string }>(
    `SELECT COUNT(*) AS cnt FROM notifications WHERE user_id = ? AND read_at IS NULL`,
    [userId],
  );

  return {
    user: {
      id: user.id,
      displayName: user.display_name,
      publicKeyJwk: user.public_key_jwk,
    },
    room: roomInfo,
    unreadNotifications: Number(unreadRow?.cnt ?? 0),
  };
}

async function persistPhotoFrameBuffer(params: {
  buf: Buffer;
  transferId: string;
  roomId: string;
  userId: string;
}): Promise<{ ok: true; photoRow: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const { buf, transferId, roomId, userId } = params;

  if (!Buffer.isBuffer(buf) || buf.length < 12) {
    return { ok: false, status: 400, error: 'Invalid encrypted photo payload.' };
  }

  const metaLen = buf.readUInt32BE(0);
  if (metaLen <= 0 || metaLen > 16384 || 8 + metaLen > buf.length) {
    return { ok: false, status: 400, error: 'Corrupted photo metadata frame.' };
  }

  let metaRaw: unknown;
  try {
    metaRaw = JSON.parse(buf.subarray(4, 4 + metaLen).toString('utf8'));
  } catch {
    return { ok: false, status: 400, error: 'Invalid photo metadata JSON.' };
  }

  const metaSchema = z.object({
    originalFilename: z.string().min(1).max(200),
    mimeType: z.enum(ALLOWED_MIME_TYPES),
    fileSize: z.number().int().min(1).max(MAX_FILE_SIZE_BYTES),
    width: z.number().int().positive().nullable().optional(),
    height: z.number().int().positive().nullable().optional(),
    sortOrder: z.number().int().min(0).max(500).default(0),
    caption: z.string().trim().max(300).nullable().optional(),
    encryptionMetadata: z.object({
      alg: z.literal('AES-GCM-256'),
      iv: z.string().min(8).max(100),
      thumbIv: z.string().min(8).max(100).nullable().optional(),
    }),
  });

  const parsedMeta = metaSchema.safeParse(metaRaw);
  if (!parsedMeta.success) {
    return { ok: false, status: 400, error: 'Unsupported file type or invalid photo metadata.' };
  }

  const thumbLenOffset = 4 + metaLen;
  const thumbLen = buf.readUInt32BE(thumbLenOffset);
  const thumbStart = thumbLenOffset + 4;
  const photoStart = thumbStart + thumbLen;
  if (thumbLen > 2 * 1024 * 1024 || photoStart >= buf.length) {
    return { ok: false, status: 400, error: 'Invalid encrypted image frame boundaries.' };
  }

  const thumbBytes = thumbLen > 0 ? buf.subarray(thumbStart, photoStart) : null;
  const photoBytes = buf.subarray(photoStart);

  const photoId = generateSecureId();
  const relPhotoPath = `${roomId}/${transferId}/${photoId}.enc`;
  const storedPhotoRef = await putEncryptedBlob(relPhotoPath, Buffer.from(photoBytes));

  let storedThumbRef: string | null = null;
  if (thumbBytes && thumbBytes.length > 0) {
    const relThumbPath = `${roomId}/${transferId}/${photoId}.thumb.enc`;
    storedThumbRef = await putEncryptedBlob(relThumbPath, Buffer.from(thumbBytes));
  }

  const safeFilename = sanitizeFilename(parsedMeta.data.originalFilename);
  const nowIso = new Date().toISOString();

  await execute(
    `INSERT INTO photos (
       id, transfer_id, room_id, sender_id, storage_path, thumb_path,
       original_filename, mime_type, file_size, width, height, sort_order,
       caption, encryption_metadata, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      photoId,
      transferId,
      roomId,
      userId,
      storedPhotoRef,
      storedThumbRef,
      safeFilename,
      parsedMeta.data.mimeType,
      parsedMeta.data.fileSize,
      parsedMeta.data.width ?? null,
      parsedMeta.data.height ?? null,
      parsedMeta.data.sortOrder,
      parsedMeta.data.caption ?? null,
      JSON.stringify(parsedMeta.data.encryptionMetadata),
      nowIso,
    ],
  );

  await execute(
    `UPDATE transfers
     SET uploaded_count = uploaded_count + 1,
         photo_count = CASE WHEN uploaded_count + 1 > photo_count THEN uploaded_count + 1 ELSE photo_count END,
         total_size = (SELECT COALESCE(SUM(file_size), 0) FROM photos WHERE transfer_id = ?)
     WHERE id = ?`,
    [transferId, transferId],
  );

  const rawPhotoRow = await queryOne<Record<string, unknown>>(
    `SELECT ph.id, ph.transfer_id, ph.room_id, ph.sender_id, ph.original_filename,
            ph.mime_type, ph.file_size, ph.width, ph.height, ph.sort_order,
            ph.caption, ph.encryption_metadata, ph.favorite, ph.viewed_by_recipient_at, ph.created_at,
            pr.display_name AS sender_name, t.allow_download, t.allow_zip_download,
            t.viewing_mode, t.expires_at, t.transfer_name
     FROM photos ph
     JOIN profiles pr ON pr.id = ph.sender_id
     JOIN transfers t ON t.id = ph.transfer_id
     WHERE ph.id = ?`,
    [photoId],
  );

  const photoRow = rawPhotoRow
    ? { ...rawPhotoRow, favorite: Boolean(rawPhotoRow.favorite) }
    : rawPhotoRow;

  await emitToRoom(roomId, 'photo:created', photoRow);
  return { ok: true, photoRow: photoRow! };
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(requireCsrfForCookieMutation);

  // Health & runtime mode detection
  router.get('/health', (_req, res) => {
    res.json({
      ok: true,
      realtime: isServerlessRuntime ? 'poll' : 'ws',
    });
  });

  // Instant passwordless device setup
  const quickStartSchema = z.object({
    displayName: z.string().trim().max(60).optional(),
    adultConfirmed: z.literal(true),
    publicKeyJwk: z.string().min(10).max(4000),
    deviceName: z.string().max(120).optional(),
  });

  router.post(
    '/auth/quick-start',
    express.json({ limit: '32kb' }),
    wrap(async (req, res) => {
      const rate = authLimiter.check(`qs:${getClientIp(req)}`);
      if (!rate.allowed) {
        res.status(429).json({ error: `Too many requests. Try again in ${rate.retryAfterSec}s.` });
        return;
      }

      const parsed = quickStartSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Confirm you are 18+ to continue.' });
        return;
      }

      const resolvedName = parsed.data.displayName?.trim() || 'Partner';
      const nowIso = new Date().toISOString();
      const userId = generateSecureId();
      await execute(
        `INSERT INTO users (id, email_verified, adult_confirmed, public_key_jwk, created_at)
         VALUES (?, 1, 1, ?, ?)`,
        [userId, parsed.data.publicKeyJwk, nowIso],
      );

      await execute(
        `INSERT INTO profiles (id, display_name, updated_at, created_at) VALUES (?, ?, ?, ?)`,
        [userId, resolvedName, nowIso, nowIso],
      );

      const token = generateSessionToken();
      const tokenHash = hashToken(token);
      const sessionExpires = new Date(Date.now() + TEN_YEARS_MS);
      const deviceName = (parsed.data.deviceName || 'Web Browser').slice(0, 100);

      await execute(
        `INSERT INTO sessions (id, token_hash, user_id, device_name, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [generateSecureId(), tokenHash, userId, deviceName, sessionExpires.toISOString(), nowIso],
      );

      await execute(
        `INSERT INTO devices (id, user_id, device_name, last_seen, created_at) VALUES (?, ?, ?, ?, ?)`,
        [generateSecureId(), userId, deviceName, nowIso, nowIso],
      );

      setSessionCookie(req, res, token, sessionExpires);
      const snap = await buildUserSnapshot(userId);
      res.status(201).json({
        token,
        ...snap,
      });
    }),
  );

  // Boot session check
  router.get(
    '/auth/session',
    wrap(async (req, res) => {
      const bearer = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7).trim()
        : undefined;
      const cookies = parseCookies(req.headers.cookie);
      const token = bearer || cookies[SESSION_COOKIE_NAME];
      if (!token) {
        res.json({ authenticated: false });
        return;
      }

      const tokenHash = hashToken(token);
      const session = await queryOne<{ id: string; user_id: string }>(
        `SELECT id, user_id FROM sessions WHERE token_hash = ? LIMIT 1`,
        [tokenHash],
      );

      if (!session) {
        res.json({ authenticated: false });
        return;
      }

      const snap = await buildUserSnapshot(session.user_id);
      if (!snap) {
        res.json({ authenticated: false });
        return;
      }

      const nowIso = new Date().toISOString();
      const renewed = new Date(Date.now() + TEN_YEARS_MS);
      await execute(`UPDATE sessions SET expires_at = ? WHERE id = ?`, [
        renewed.toISOString(),
        session.id,
      ]);
      await execute(`UPDATE devices SET last_seen = ? WHERE user_id = ?`, [nowIso, session.user_id]);
      setSessionCookie(req, res, token, renewed);

      res.json({ authenticated: true, ...snap });
    }),
  );

  router.get(
    '/auth/me',
    requireAuth,
    wrap(async (req, res) => {
      const snap = await buildUserSnapshot(req.authUser!.id);
      if (!snap) {
        res.status(404).json({ error: 'Account not found.' });
        return;
      }
      res.json(snap);
    }),
  );

  router.patch(
    '/profile',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const parsed = z.object({ displayName: z.string().trim().min(1).max(60) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Display name must be between 1 and 60 characters.' });
        return;
      }
      await execute(`UPDATE profiles SET display_name = ?, updated_at = ? WHERE id = ?`, [
        parsed.data.displayName,
        new Date().toISOString(),
        req.authUser!.id,
      ]);
      res.json(await buildUserSnapshot(req.authUser!.id));
    }),
  );

  router.get(
    '/devices',
    requireAuth,
    wrap(async (req, res) => {
      const devices = await queryAll(
        `SELECT id, device_name, trusted, last_seen, created_at FROM devices WHERE user_id = ? ORDER BY last_seen DESC LIMIT 10`,
        [req.authUser!.id],
      );
      res.json({ devices });
    }),
  );

  // Pairing: Create private connection
  router.post(
    '/pairing/create',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const existingRoom = await getActiveRoomForUser(userId);
      if (existingRoom && existingRoom.status === 'active') {
        res.status(400).json({ error: 'You are already paired. Your connection stays active.' });
        return;
      }

      const createBody = z
        .object({
          roomPassword: z.string().max(128).optional(),
          roomPasskey: z.string().max(128).optional(),
        })
        .safeParse(req.body ?? {});

      if (!createBody.success) {
        res.status(400).json({ error: 'Invalid room settings.' });
        return;
      }

      const rawPwd = createBody.data.roomPassword?.trim() || '';
      if (rawPwd && rawPwd.length < 4) {
        res.status(400).json({ error: 'Room password must be at least 4 characters.' });
        return;
      }
      const passwordHash = rawPwd ? await hashPassword(rawPwd) : null;

      const rawPasskey = createBody.data.roomPasskey?.trim() || '';
      if (rawPasskey && normalizeRoomPasskey(rawPasskey).length < 6) {
        res.status(400).json({ error: 'Room passkey must be at least 6 characters.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (existingRoom && existingRoom.status === 'pending') {
        await execute(`UPDATE couple_rooms SET status = 'unpaired', updated_at = ? WHERE id = ?`, [
          nowIso,
          existingRoom.id,
        ]);
      }

      const roomId = generateSecureId();
      const code = generatePairingCode();
      const codeHash = hashPairingCode(code);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

      let passkeyLookup: string | null = null;
      let passkeyHash: string | null = null;
      if (rawPasskey) {
        const normalizedPasskey = normalizeRoomPasskey(rawPasskey);
        passkeyLookup = hashPasskeyLookup(normalizedPasskey);
        const collision = await queryOne<{ id: string }>(
          `SELECT id FROM couple_rooms WHERE room_passkey_lookup = ? AND status = 'pending' LIMIT 1`,
          [passkeyLookup],
        );
        if (collision) {
          res.status(409).json({ error: 'That room passkey is currently in use. Choose a slightly different phrase.' });
          return;
        }
        passkeyHash = await hashPassword(normalizedPasskey);
      }

      await execute(
        `INSERT INTO couple_rooms (id, created_by, status, room_password_hash, room_passkey_lookup, room_passkey_hash, passkey_expires_at, created_at, updated_at)
         VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?)`,
        [
          roomId,
          userId,
          passwordHash,
          passkeyLookup,
          passkeyHash,
          passkeyHash ? expiresAt : null,
          nowIso,
          nowIso,
        ],
      );

      await execute(
        `INSERT INTO room_members (id, room_id, user_id, role, approved, confirmed, joined_at)
         VALUES (?, ?, ?, 'creator', 1, 1, ?)`,
        [generateSecureId(), roomId, userId, nowIso],
      );

      await execute(
        `INSERT INTO pairing_codes (id, room_id, code_hash, created_by, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [generateSecureId(), roomId, codeHash, userId, expiresAt, nowIso],
      );

      const forwardedProto =
        typeof req.headers['x-forwarded-proto'] === 'string'
          ? req.headers['x-forwarded-proto'].split(',')[0].trim()
          : req.protocol;
      const hostHeader = req.get('host');
      const reqOrigin =
        req.get('origin') ||
        (hostHeader ? `${forwardedProto || 'https'}://${hostHeader}` : '');
      const formatted = `${code.slice(0, 4)}-${code.slice(4)}`;
      const joinUrl =
        reqOrigin && /^https?:\/\/[^/\s]+$/i.test(reqOrigin)
          ? `${reqOrigin}/?code=${formatted}`
          : null;
      const qrPayload = joinUrl ?? `onlyus-pair:${code}`;

      const qrDataUrl = await QRCode.toDataURL(qrPayload, {
        width: 240,
        margin: 1,
        color: { dark: '#181615', light: '#FFFFFF' },
      });

      const snap = await buildUserSnapshot(userId);
      res.status(201).json({
        roomId,
        code,
        joinUrl,
        expiresAt,
        qrDataUrl,
        ...snap,
      });
    }),
  );

  // Pairing: Join with code
  router.post(
    '/pairing/join',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const rate = pairingLimiter.check(`pair:${userId}:${getClientIp(req)}`);
      if (!rate.allowed) {
        res.status(429).json({ error: `Too many code attempts. Wait ${rate.retryAfterSec}s.` });
        return;
      }

      const parsed = z
        .object({
          code: z.string().trim().min(4).max(300),
          roomPassword: z.string().max(128).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Enter a valid pairing code.' });
        return;
      }

      const existingRoom = await getActiveRoomForUser(userId);
      if (existingRoom && existingRoom.status === 'active') {
        res.status(400).json({ error: 'You are already paired with a partner.' });
        return;
      }

      const codeHash = hashPairingCode(parsed.data.code);
      const pairing = await queryOne<{
        id: string;
        room_id: string;
        created_by: string;
        expires_at: string;
        used_at: string | null;
        failed_attempts: number;
        room_status: string;
        room_password_hash: string | null;
      }>(
        `SELECT pc.*, cr.status AS room_status, cr.room_password_hash
         FROM pairing_codes pc
         JOIN couple_rooms cr ON cr.id = pc.room_id
         WHERE pc.code_hash = ?
         LIMIT 1`,
        [codeHash],
      );

      if (!pairing || pairing.room_status !== 'pending' || pairing.used_at) {
        res.status(404).json({ error: 'Pairing code not found or already used.' });
        return;
      }

      if (Date.parse(pairing.expires_at) <= Date.now()) {
        res.status(410).json({ error: 'This pairing code has expired. Ask your partner for a new one.' });
        return;
      }

      if (pairing.created_by === userId) {
        res.status(400).json({
          error:
            'This code was created on this browser. Open OnlyUs on your partner’s device (or an incognito window) to join.',
        });
        return;
      }

      if (pairing.room_password_hash) {
        const candidatePwd = parsed.data.roomPassword?.trim() || '';
        if (!candidatePwd) {
          res.status(401).json({
            error: 'This room is locked with a password. Enter the password to join.',
            requiresPassword: true,
          });
          return;
        }
        const matches = await verifyPassword(candidatePwd, pairing.room_password_hash);
        if (!matches) {
          res.status(401).json({
            error: 'Incorrect room password.',
            requiresPassword: true,
          });
          return;
        }
      }

      const members = await getRoomMembers(pairing.room_id);
      if (members.length >= 2 && !members.some((m) => m.user_id === userId)) {
        res.status(409).json({ error: 'This private connection already has two members.' });
        return;
      }

      const blocked = await queryOne(
        `SELECT id FROM blocks_reports
         WHERE action = 'block' AND ((reporter_id = ? AND reported_user_id = ?) OR (reporter_id = ? AND reported_user_id = ?))`,
        [userId, pairing.created_by, pairing.created_by, userId],
      );

      if (blocked) {
        res.status(403).json({ error: 'Unable to pair with this user.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (existingRoom && existingRoom.id !== pairing.room_id) {
        await execute(`UPDATE couple_rooms SET status = 'unpaired', updated_at = ? WHERE id = ?`, [
          nowIso,
          existingRoom.id,
        ]);
      }

      if (!members.some((m) => m.user_id === userId)) {
        await execute(
          `INSERT INTO room_members (id, room_id, user_id, role, approved, confirmed, joined_at)
           VALUES (?, ?, ?, 'partner', 0, 0, ?)`,
          [generateSecureId(), pairing.room_id, userId, nowIso],
        );
      }

      await execute(`UPDATE pairing_codes SET used_at = ? WHERE id = ?`, [nowIso, pairing.id]);
      await execute(`UPDATE couple_rooms SET updated_at = ? WHERE id = ?`, [nowIso, pairing.room_id]);

      emitToUser(pairing.created_by, 'pairing:requested', {
        roomId: pairing.room_id,
        partnerName: req.authUser!.displayName,
      });

      res.json(await buildUserSnapshot(userId));
    }),
  );

  // Pairing: Join with shared Room Passkey
  router.post(
    '/pairing/join-passkey',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const rate = pairingLimiter.check(`pair:${userId}:${getClientIp(req)}`);
      if (!rate.allowed) {
        res.status(429).json({ error: `Too many passkey attempts. Wait ${rate.retryAfterSec}s.` });
        return;
      }

      const parsed = z
        .object({
          passkey: z.string().trim().min(6).max(128),
          roomPassword: z.string().max(128).optional(),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Passkey must be at least 6 characters.' });
        return;
      }

      const existingRoom = await getActiveRoomForUser(userId);
      if (existingRoom && existingRoom.status === 'active') {
        res.status(400).json({ error: 'You are already paired with a partner.' });
        return;
      }

      const normalizedPasskey = normalizeRoomPasskey(parsed.data.passkey);
      const lookupHash = hashPasskeyLookup(normalizedPasskey);
      const roomRow = await queryOne<{
        id: string;
        created_by: string;
        status: string;
        room_password_hash: string | null;
        room_passkey_hash: string | null;
        passkey_expires_at: string | null;
      }>(
        `SELECT id, created_by, status, room_password_hash, room_passkey_hash, passkey_expires_at
         FROM couple_rooms
         WHERE room_passkey_lookup = ? AND status = 'pending'
         LIMIT 1`,
        [lookupHash],
      );

      if (!roomRow || !roomRow.room_passkey_hash) {
        res.status(404).json({ error: 'Room passkey not found or expired.' });
        return;
      }

      const validPasskey = await verifyPassword(normalizedPasskey, roomRow.room_passkey_hash);
      if (!validPasskey) {
        res.status(404).json({ error: 'Room passkey not found or expired.' });
        return;
      }

      if (roomRow.passkey_expires_at && Date.parse(roomRow.passkey_expires_at) <= Date.now()) {
        res.status(410).json({ error: 'This room passkey has expired. Ask your partner to create a new invite.' });
        return;
      }

      if (roomRow.created_by === userId) {
        res.status(400).json({
          error:
            'This room was created on this browser. Open OnlyUs on your partner’s device (or an incognito window) to join.',
        });
        return;
      }

      if (roomRow.room_password_hash) {
        const candidatePwd = parsed.data.roomPassword?.trim() || '';
        if (!candidatePwd) {
          res.status(401).json({
            error: 'This room also requires its room password.',
            requiresPassword: true,
          });
          return;
        }
        const matches = await verifyPassword(candidatePwd, roomRow.room_password_hash);
        if (!matches) {
          res.status(401).json({
            error: 'Incorrect room password.',
            requiresPassword: true,
          });
          return;
        }
      }

      const members = await getRoomMembers(roomRow.id);
      if (members.length >= 2 && !members.some((m) => m.user_id === userId)) {
        res.status(409).json({ error: 'This private connection already has two members.' });
        return;
      }

      const blocked = await queryOne(
        `SELECT id FROM blocks_reports
         WHERE action = 'block' AND ((reporter_id = ? AND reported_user_id = ?) OR (reporter_id = ? AND reported_user_id = ?))`,
        [userId, roomRow.created_by, roomRow.created_by, userId],
      );
      if (blocked) {
        res.status(403).json({ error: 'Unable to pair with this user.' });
        return;
      }

      const nowIso = new Date().toISOString();
      if (existingRoom && existingRoom.id !== roomRow.id) {
        await execute(`UPDATE couple_rooms SET status = 'unpaired', updated_at = ? WHERE id = ?`, [
          nowIso,
          existingRoom.id,
        ]);
      }

      if (!members.some((m) => m.user_id === userId)) {
        await execute(
          `INSERT INTO room_members (id, room_id, user_id, role, approved, confirmed, joined_at)
           VALUES (?, ?, ?, 'partner', 0, 0, ?)`,
          [generateSecureId(), roomRow.id, userId, nowIso],
        );
      }

      await execute(
        `UPDATE couple_rooms SET room_passkey_lookup = NULL, updated_at = ? WHERE id = ?`,
        [nowIso, roomRow.id],
      );
      await execute(`UPDATE pairing_codes SET used_at = ? WHERE room_id = ? AND used_at IS NULL`, [
        nowIso,
        roomRow.id,
      ]);

      emitToUser(roomRow.created_by, 'pairing:requested', {
        roomId: roomRow.id,
        partnerName: req.authUser!.displayName,
      });

      res.json(await buildUserSnapshot(userId));
    }),
  );

  // Pairing: Approve
  router.post(
    '/pairing/approve',
    express.json({ limit: '32kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const schema = z.object({
        roomId: z.string().uuid(),
        wrappedRoomKeyForSelf: z.string().min(10).max(4000),
        wrappedRoomKeyForPartner: z.string().min(10).max(4000),
        keySenderPublicJwk: z.string().min(10).max(4000),
      });

      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid pairing approval payload.' });
        return;
      }

      const userId = req.authUser!.id;
      const room = await getActiveRoomForUser(userId);
      if (!room || room.id !== parsed.data.roomId || room.role !== 'creator') {
        res.status(403).json({ error: 'Only the connection creator can approve this pairing.' });
        return;
      }

      const members = await getRoomMembers(room.id);
      const partner = members.find((m) => m.user_id !== userId);
      if (!partner) {
        res.status(400).json({ error: 'No partner has joined yet.' });
        return;
      }

      const nowIso = new Date().toISOString();

      await execute(
        `UPDATE room_members
         SET approved = 1, confirmed = 1, wrapped_room_key = ?, key_sender_public_jwk = ?
         WHERE room_id = ? AND user_id = ?`,
        [parsed.data.wrappedRoomKeyForSelf, parsed.data.keySenderPublicJwk, room.id, userId],
      );

      await execute(
        `UPDATE room_members
         SET approved = 1, confirmed = 1, wrapped_room_key = ?, key_sender_public_jwk = ?
         WHERE room_id = ? AND user_id = ?`,
        [
          parsed.data.wrappedRoomKeyForPartner,
          parsed.data.keySenderPublicJwk,
          room.id,
          partner.user_id,
        ],
      );

      await execute(`UPDATE couple_rooms SET status = 'active', updated_at = ? WHERE id = ?`, [
        nowIso,
        room.id,
      ]);

      for (const m of members) {
        await execute(
          `INSERT INTO notifications (id, user_id, notification_type, message, created_at)
           VALUES (?, ?, 'partner_connected', ?, ?)`,
          [generateSecureId(), m.user_id, 'Your private connection is now active.', nowIso],
        );
      }

      emitToUser(partner.user_id, 'pairing:approved', {
        roomId: room.id,
        creatorName: req.authUser!.displayName,
      });
      await emitToRoom(room.id, 'pairing:confirmed', { roomId: room.id });

      res.json(await buildUserSnapshot(userId));
    }),
  );

  // Pairing: Confirm
  router.post(
    '/pairing/confirm',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const parsed = z.object({ roomId: z.string().uuid() }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid room ID.' });
        return;
      }

      const userId = req.authUser!.id;
      const room = await getActiveRoomForUser(userId);
      if (!room || room.id !== parsed.data.roomId || room.role !== 'partner') {
        res.status(403).json({ error: 'Unauthorized pairing confirmation.' });
        return;
      }

      if (!room.approved) {
        res.status(400).json({ error: 'Waiting for your partner to approve first.' });
        return;
      }

      const nowIso = new Date().toISOString();
      await execute(`UPDATE room_members SET confirmed = 1 WHERE room_id = ? AND user_id = ?`, [
        room.id,
        userId,
      ]);
      await execute(`UPDATE couple_rooms SET status = 'active', updated_at = ? WHERE id = ?`, [
        nowIso,
        room.id,
      ]);

      const members = await getRoomMembers(room.id);
      for (const m of members) {
        await execute(
          `INSERT INTO notifications (id, user_id, notification_type, message, created_at)
           VALUES (?, ?, 'partner_connected', ?, ?)`,
          [generateSecureId(), m.user_id, 'Your private connection is now active.', nowIso],
        );
      }

      await emitToRoom(room.id, 'pairing:confirmed', { roomId: room.id });
      res.json(await buildUserSnapshot(userId));
    }),
  );

  // Unpair / Disconnect
  router.post(
    '/pairing/unpair',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await getActiveRoomForUser(userId);
      if (!room) {
        res.json(await buildUserSnapshot(userId));
        return;
      }

      await execute(`UPDATE couple_rooms SET status = 'unpaired', updated_at = ? WHERE id = ?`, [
        new Date().toISOString(),
        room.id,
      ]);

      await emitToRoom(room.id, 'pairing:unpaired', { roomId: room.id, byUserId: userId }, userId);
      res.json(await buildUserSnapshot(userId));
    }),
  );

  // Block or Report
  router.post(
    '/pairing/block-report',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const parsed = z
        .object({
          action: z.enum(['block', 'report']),
          reason: z.string().trim().max(500).optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid request.' });
        return;
      }

      const userId = req.authUser!.id;
      const room = await getActiveRoomForUser(userId);
      if (!room) {
        res.status(400).json({ error: 'No active connection found.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const members = await getRoomMembers(room.id);
      const partner = members.find((m) => m.user_id !== userId);
      if (partner) {
        await execute(
          `INSERT INTO blocks_reports (id, reporter_id, reported_user_id, room_id, action, reason, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            generateSecureId(),
            userId,
            partner.user_id,
            room.id,
            parsed.data.action,
            parsed.data.reason || null,
            nowIso,
          ],
        );
      }

      await execute(`UPDATE couple_rooms SET status = 'unpaired', updated_at = ? WHERE id = ?`, [
        nowIso,
        room.id,
      ]);

      await emitToRoom(room.id, 'pairing:unpaired', { roomId: room.id, byUserId: userId }, userId);
      res.json(await buildUserSnapshot(userId));
    }),
  );

  async function requireActiveRoom(userId: string, res: Response) {
    const room = await getActiveRoomForUser(userId);
    if (!room || room.status !== 'active') {
      res.status(403).json({ error: 'You must be connected with your partner to access private photos.' });
      return null;
    }
    return room;
  }

  // Create Transfer
  const createTransferSchema = z.object({
    transferName: z.string().trim().max(80).optional(),
    caption: z.string().trim().max(500).optional(),
    photoCount: z.number().int().min(1).max(200),
    totalSize: z.number().int().min(1).max(2_000_000_000),
    allowDownload: z.boolean().default(true),
    allowZipDownload: z.boolean().default(true),
    viewingMode: z.enum(['normal', 'temporary', 'one_time']).default('normal'),
    expiresAt: z.string().nullable().optional(),
  });

  router.post(
    '/transfers',
    express.json({ limit: '32kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const parsed = createTransferSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid transfer settings.' });
        return;
      }

      let expiresAt: string | null = parsed.data.expiresAt ?? null;
      if (expiresAt) {
        const ts = Date.parse(expiresAt);
        if (!Number.isFinite(ts) || ts <= Date.now()) {
          res.status(400).json({ error: 'Expiration time must be in the future.' });
          return;
        }
        expiresAt = new Date(ts).toISOString();
      } else if (parsed.data.viewingMode === 'temporary') {
        expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      }

      const nowIso = new Date().toISOString();
      const transferId = generateSecureId();
      await execute(
        `INSERT INTO transfers (
           id, room_id, sender_id, transfer_name, caption, status,
           photo_count, uploaded_count, total_size, allow_download, allow_zip_download,
           viewing_mode, expires_at, created_at
         ) VALUES (?, ?, ?, ?, ?, 'uploading', ?, 0, ?, ?, ?, ?, ?, ?)`,
        [
          transferId,
          room.id,
          userId,
          parsed.data.transferName || null,
          parsed.data.caption || null,
          parsed.data.photoCount,
          parsed.data.totalSize,
          parsed.data.allowDownload ? 1 : 0,
          parsed.data.allowZipDownload ? 1 : 0,
          parsed.data.viewingMode,
          expiresAt,
          nowIso,
        ],
      );

      await execute(
        `INSERT INTO transfer_events (id, transfer_id, user_id, event_type, created_at) VALUES (?, ?, ?, 'started', ?)`,
        [generateSecureId(), transferId, userId, nowIso],
      );

      const members = await getRoomMembers(room.id);
      const partner = members.find((m) => m.user_id !== userId);
      if (partner) {
        const label = parsed.data.transferName ? `"${parsed.data.transferName}"` : 'New photos';
        await execute(
          `INSERT INTO notifications (id, user_id, transfer_id, notification_type, message, created_at)
           VALUES (?, ?, ?, 'transfer_started', ?, ?)`,
          [
            generateSecureId(),
            partner.user_id,
            transferId,
            `${req.authUser!.displayName} started sending ${label} (${parsed.data.photoCount} photo${parsed.data.photoCount === 1 ? '' : 's'}).`,
            nowIso,
          ],
        );
      }

      const created = await queryOne(
        `SELECT t.*, p.display_name AS sender_name
         FROM transfers t JOIN profiles p ON p.id = t.sender_id
         WHERE t.id = ?`,
        [transferId],
      );

      await emitToRoom(room.id, 'transfer:created', created);
      res.status(201).json({ transfer: created });
    }),
  );

  // Direct encrypted binary photo frame upload
  router.post(
    '/transfers/:transferId/photos',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '30mb' }),
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const transferId = String(req.params.transferId);
      const transfer = await queryOne<{
        id: string;
        room_id: string;
        sender_id: string;
        status: string;
      }>(`SELECT id, room_id, sender_id, status FROM transfers WHERE id = ? AND room_id = ?`, [
        transferId,
        room.id,
      ]);

      if (!transfer || transfer.sender_id !== userId) {
        res.status(404).json({ error: 'Transfer not found.' });
        return;
      }

      if (transfer.status === 'expired' || transfer.status === 'deleted') {
        res.status(410).json({ error: 'Transfer is no longer available.' });
        return;
      }

      const result = await persistPhotoFrameBuffer({
        buf: req.body as Buffer,
        transferId: transfer.id,
        roomId: room.id,
        userId,
      });

      if (!result.ok) {
        const errResult = result as { ok: false; status: number; error: string };
        res.status(errResult.status).json({ error: errResult.error });
        return;
      }
      res.status(201).json({ photo: result.photoRow });
    }),
  );

  // Chunked encrypted upload for large photos (> 3 MB) on Vercel Serverless
  router.post(
    '/transfers/:transferId/photos/chunk',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '4mb' }),
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const transferId = String(req.params.transferId);
      const transfer = await queryOne<{ id: string; sender_id: string; status: string }>(
        `SELECT id, sender_id, status FROM transfers WHERE id = ? AND room_id = ?`,
        [transferId, room.id],
      );
      if (!transfer || transfer.sender_id !== userId) {
        res.status(404).json({ error: 'Transfer not found.' });
        return;
      }

      const uploadId = String(req.query.uploadId || '');
      const chunkIndex = Number(req.query.chunkIndex);
      if (!/^[a-zA-Z0-9-]{8,64}$/.test(uploadId) || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 50) {
        res.status(400).json({ error: 'Invalid chunk parameters.' });
        return;
      }

      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        res.status(400).json({ error: 'Empty upload chunk.' });
        return;
      }

      await execute(
        `INSERT INTO upload_chunks (upload_id, chunk_index, user_id, data, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (upload_id, chunk_index) DO UPDATE SET data = EXCLUDED.data`,
        [uploadId, chunkIndex, userId, buf, new Date().toISOString()],
      );

      res.status(201).json({ ok: true });
    }),
  );

  router.post(
    '/transfers/:transferId/photos/finalize',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const transferId = String(req.params.transferId);
      const transfer = await queryOne<{ id: string; sender_id: string; status: string }>(
        `SELECT id, sender_id, status FROM transfers WHERE id = ? AND room_id = ?`,
        [transferId, room.id],
      );
      if (!transfer || transfer.sender_id !== userId) {
        res.status(404).json({ error: 'Transfer not found.' });
        return;
      }

      const parsed = z
        .object({
          uploadId: z.string().regex(/^[a-zA-Z0-9-]{8,64}$/),
          totalChunks: z.number().int().min(1).max(50),
        })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid chunk finalization payload.' });
        return;
      }

      const rows = await queryAll<{ chunk_index: number; data: Uint8Array | Buffer | string }>(
        `SELECT chunk_index, data FROM upload_chunks WHERE upload_id = ? AND user_id = ? ORDER BY chunk_index ASC`,
        [parsed.data.uploadId, userId],
      );

      if (rows.length !== parsed.data.totalChunks) {
        res.status(400).json({ error: 'Missing encrypted photo chunks.' });
        return;
      }

      const parts = rows.map((r) => {
        if (Buffer.isBuffer(r.data)) return r.data;
        if (r.data instanceof Uint8Array) return Buffer.from(r.data);
        if (typeof r.data === 'string' && r.data.startsWith('\\x')) {
          return Buffer.from(r.data.slice(2), 'hex');
        }
        return Buffer.from(r.data);
      });

      const combined = Buffer.concat(parts);
      await execute(`DELETE FROM upload_chunks WHERE upload_id = ? AND user_id = ?`, [
        parsed.data.uploadId,
        userId,
      ]);

      const result = await persistPhotoFrameBuffer({
        buf: combined,
        transferId: transfer.id,
        roomId: room.id,
        userId,
      });

      if (!result.ok) {
        const errResult = result as { ok: false; status: number; error: string };
        res.status(errResult.status).json({ error: errResult.error });
        return;
      }
      res.status(201).json({ photo: result.photoRow });
    }),
  );

  // Complete Transfer
  router.post(
    '/transfers/:transferId/complete',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const transferId = String(req.params.transferId);
      const transfer = await queryOne<{
        id: string;
        sender_id: string;
        transfer_name: string | null;
        uploaded_count: number;
        photo_count: number;
      }>(`SELECT id, sender_id, transfer_name, uploaded_count, photo_count FROM transfers WHERE id = ? AND room_id = ?`, [
        transferId,
        room.id,
      ]);

      if (!transfer || transfer.sender_id !== userId) {
        res.status(404).json({ error: 'Transfer not found.' });
        return;
      }

      const cntRow = await queryOne<{ cnt: number | string; total_bytes: number | string }>(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS total_bytes FROM photos WHERE transfer_id = ?`,
        [transferId],
      );
      const uploadedActual = Number(cntRow?.cnt ?? 0);
      const totalBytesActual = Number(cntRow?.total_bytes ?? 0);
      const status =
        uploadedActual === 0
          ? 'failed'
          : uploadedActual < transfer.photo_count
            ? 'partial'
            : 'completed';
      const nowIso = new Date().toISOString();

      await execute(
        `UPDATE transfers SET status = ?, uploaded_count = ?, photo_count = ?, total_size = ?, completed_at = ? WHERE id = ?`,
        [status, uploadedActual, uploadedActual, totalBytesActual, nowIso, transferId],
      );

      await execute(
        `INSERT INTO transfer_events (id, transfer_id, user_id, event_type, created_at) VALUES (?, ?, ?, ?, ?)`,
        [generateSecureId(), transferId, userId, status, nowIso],
      );

      const members = await getRoomMembers(room.id);
      const partner = members.find((m) => m.user_id !== userId);
      if (partner && uploadedActual > 0) {
        const label = transfer.transfer_name ? `"${transfer.transfer_name}"` : 'Private photos';
        await execute(
          `INSERT INTO notifications (id, user_id, transfer_id, notification_type, message, created_at)
           VALUES (?, ?, ?, 'new_photos', ?, ?)`,
          [
            generateSecureId(),
            partner.user_id,
            transferId,
            `${label}: ${uploadedActual} new photo${uploadedActual === 1 ? '' : 's'} received.`,
            nowIso,
          ],
        );
      }

      const updated = await queryOne(
        `SELECT t.*, p.display_name AS sender_name
         FROM transfers t JOIN profiles p ON p.id = t.sender_id
         WHERE t.id = ?`,
        [transferId],
      );

      await emitToRoom(room.id, 'transfer:completed', updated);
      res.json({ transfer: updated });
    }),
  );

  // List Transfers (Inbox)
  router.get(
    '/transfers',
    requireAuth,
    wrap(async (req, res) => {
      maybeTriggerServerlessCleanup();
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const nowIso = new Date().toISOString();
      const rawTransfers = await queryAll<Record<string, unknown>>(
        `SELECT t.*, p.display_name AS sender_name,
                (SELECT COUNT(*) FROM photos ph WHERE ph.transfer_id = t.id AND ph.viewed_by_recipient_at IS NULL) AS unviewed_count
         FROM transfers t
         JOIN profiles p ON p.id = t.sender_id
         WHERE t.room_id = ?
           AND t.status != 'deleted'
           AND (t.expires_at IS NULL OR t.expires_at > ? OR t.status = 'expired')
         ORDER BY t.created_at DESC
         LIMIT 100`,
        [room.id, nowIso],
      );

      const transfers = rawTransfers.map((tr) => ({
        ...tr,
        unviewed_count: Number(tr.unviewed_count ?? 0),
        photo_count: Number(tr.photo_count ?? 0),
        uploaded_count: Number(tr.uploaded_count ?? 0),
        total_size: Number(tr.total_size ?? 0),
      }));

      res.json({ transfers });
    }),
  );

  // Update Transfer Permissions
  router.patch(
    '/transfers/:transferId',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const parsed = z
        .object({
          allowDownload: z.boolean().optional(),
          allowZipDownload: z.boolean().optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid transfer update.' });
        return;
      }

      const transferId = String(req.params.transferId);
      const transfer = await queryOne<{ id: string; sender_id: string }>(
        `SELECT id, sender_id FROM transfers WHERE id = ? AND room_id = ?`,
        [transferId, room.id],
      );

      if (!transfer || transfer.sender_id !== userId) {
        res.status(403).json({ error: 'Only the sender can update download permissions.' });
        return;
      }

      if (typeof parsed.data.allowDownload === 'boolean') {
        await execute(`UPDATE transfers SET allow_download = ? WHERE id = ?`, [
          parsed.data.allowDownload ? 1 : 0,
          transferId,
        ]);
      }
      if (typeof parsed.data.allowZipDownload === 'boolean') {
        await execute(`UPDATE transfers SET allow_zip_download = ? WHERE id = ?`, [
          parsed.data.allowZipDownload ? 1 : 0,
          transferId,
        ]);
      }

      const members = await getRoomMembers(room.id);
      const partner = members.find((m) => m.user_id !== userId);
      if (partner) {
        await execute(
          `INSERT INTO notifications (id, user_id, transfer_id, notification_type, message, created_at)
           VALUES (?, ?, ?, 'permission_changed', 'Download permissions were updated on a transfer.', ?)`,
          [generateSecureId(), partner.user_id, transferId, new Date().toISOString()],
        );
      }

      const updated = await queryOne(
        `SELECT t.*, p.display_name AS sender_name
         FROM transfers t JOIN profiles p ON p.id = t.sender_id
         WHERE t.id = ?`,
        [transferId],
      );

      await emitToRoom(room.id, 'transfer:updated', updated);
      res.json({ transfer: updated });
    }),
  );

  // Delete entire transfer
  router.delete(
    '/transfers/:transferId',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const transferId = String(req.params.transferId);
      const transfer = await queryOne<{ id: string; transfer_name: string | null }>(
        `SELECT id, transfer_name FROM transfers WHERE id = ? AND room_id = ?`,
        [transferId, room.id],
      );

      if (!transfer) {
        res.status(404).json({ error: 'Transfer not found.' });
        return;
      }

      await deleteTransferFiles(transferId);
      await execute(`DELETE FROM photos WHERE transfer_id = ?`, [transferId]);
      await execute(`UPDATE transfers SET status = 'deleted', photo_count = 0 WHERE id = ?`, [
        transferId,
      ]);

      const members = await getRoomMembers(room.id);
      const partner = members.find((m) => m.user_id !== userId);
      if (partner) {
        const label = transfer.transfer_name ? `"${transfer.transfer_name}"` : 'A transfer';
        await execute(
          `INSERT INTO notifications (id, user_id, transfer_id, notification_type, message, created_at)
           VALUES (?, ?, ?, 'transfer_deleted', ?, ?)`,
          [generateSecureId(), partner.user_id, transferId, `${label} was deleted.`, new Date().toISOString()],
        );
      }

      await emitToRoom(room.id, 'transfer:deleted', { transferId });
      res.json({ ok: true });
    }),
  );

  // List Photos (Gallery)
  router.get(
    '/photos',
    requireAuth,
    wrap(async (req, res) => {
      maybeTriggerServerlessCleanup();
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const transferId = typeof req.query.transferId === 'string' ? req.query.transferId : null;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 60));
      const offset = Math.max(0, Number(req.query.offset) || 0);
      const nowIso = new Date().toISOString();

      let rawRows: Array<Record<string, unknown>>;
      if (transferId) {
        rawRows = await queryAll(
          `SELECT ph.id, ph.transfer_id, ph.room_id, ph.sender_id, ph.original_filename,
                  ph.mime_type, ph.file_size, ph.width, ph.height, ph.sort_order,
                  ph.caption, ph.encryption_metadata, ph.favorite, ph.viewed_by_recipient_at, ph.created_at,
                  pr.display_name AS sender_name, t.allow_download, t.allow_zip_download,
                  t.viewing_mode, t.expires_at, t.transfer_name
           FROM photos ph
           JOIN profiles pr ON pr.id = ph.sender_id
           JOIN transfers t ON t.id = ph.transfer_id
           WHERE ph.room_id = ? AND ph.transfer_id = ?
             AND t.status NOT IN ('expired', 'deleted')
             AND (t.expires_at IS NULL OR t.expires_at > ?)
           ORDER BY ph.sort_order ASC, ph.created_at DESC
           LIMIT ? OFFSET ?`,
          [room.id, transferId, nowIso, limit, offset],
        );
      } else {
        rawRows = await queryAll(
          `SELECT ph.id, ph.transfer_id, ph.room_id, ph.sender_id, ph.original_filename,
                  ph.mime_type, ph.file_size, ph.width, ph.height, ph.sort_order,
                  ph.caption, ph.encryption_metadata, ph.favorite, ph.viewed_by_recipient_at, ph.created_at,
                  pr.display_name AS sender_name, t.allow_download, t.allow_zip_download,
                  t.viewing_mode, t.expires_at, t.transfer_name
           FROM photos ph
           JOIN profiles pr ON pr.id = ph.sender_id
           JOIN transfers t ON t.id = ph.transfer_id
           WHERE ph.room_id = ?
             AND t.status NOT IN ('expired', 'deleted')
             AND (t.expires_at IS NULL OR t.expires_at > ?)
           ORDER BY ph.created_at DESC, ph.sort_order ASC
           LIMIT ? OFFSET ?`,
          [room.id, nowIso, limit, offset],
        );
      }

      const photos = rawRows.map((p) => ({
        ...p,
        file_size: Number(p.file_size ?? 0),
        width: p.width != null ? Number(p.width) : null,
        height: p.height != null ? Number(p.height) : null,
        sort_order: Number(p.sort_order ?? 0),
        favorite: Boolean(p.favorite),
      }));

      res.json({ photos });
    }),
  );

  // Fetch encrypted thumbnail bytes
  router.get(
    '/photos/:photoId/thumb',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const photo = await queryOne<{
        storage_path: string;
        thumb_path: string | null;
        status: string;
        expires_at: string | null;
      }>(
        `SELECT ph.storage_path, ph.thumb_path, t.status, t.expires_at
         FROM photos ph JOIN transfers t ON t.id = ph.transfer_id
         WHERE ph.id = ? AND ph.room_id = ?`,
        [String(req.params.photoId), room.id],
      );

      if (!photo || photo.status === 'expired' || photo.status === 'deleted') {
        res.status(404).json({ error: 'Photo unavailable.' });
        return;
      }

      if (photo.expires_at && Date.parse(photo.expires_at) <= Date.now()) {
        res.status(410).json({ error: 'Photo has expired.' });
        return;
      }

      const ref = photo.thumb_path || photo.storage_path;
      try {
        const data = await getEncryptedBlob(ref);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.send(data);
      } catch {
        res.status(404).json({ error: 'Encrypted asset not found.' });
      }
    }),
  );

  // Fetch encrypted full-res photo bytes
  router.get(
    '/photos/:photoId/blob',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const isDownloadIntent = req.query.download === '1';

      const photo = await queryOne<{
        id: string;
        sender_id: string;
        storage_path: string;
        status: string;
        expires_at: string | null;
        allow_download: number;
        viewing_mode: string;
        viewed_by_recipient_at: string | null;
      }>(
        `SELECT ph.id, ph.sender_id, ph.storage_path, t.status, t.expires_at, t.allow_download, t.viewing_mode, ph.viewed_by_recipient_at
         FROM photos ph JOIN transfers t ON t.id = ph.transfer_id
         WHERE ph.id = ? AND ph.room_id = ?`,
        [String(req.params.photoId), room.id],
      );

      if (!photo || photo.status === 'expired' || photo.status === 'deleted') {
        res.status(404).json({ error: 'Photo unavailable.' });
        return;
      }

      if (photo.expires_at && Date.parse(photo.expires_at) <= Date.now()) {
        res.status(410).json({ error: 'Photo has expired.' });
        return;
      }

      if (isDownloadIntent && !photo.allow_download && photo.sender_id !== userId) {
        res.status(403).json({ error: 'Downloads are disabled for this transfer.' });
        return;
      }

      if (
        photo.viewing_mode === 'one_time' &&
        photo.viewed_by_recipient_at &&
        photo.sender_id !== userId
      ) {
        res.status(410).json({ error: 'This one-time photo has already been viewed.' });
        return;
      }

      try {
        const data = await getEncryptedBlob(photo.storage_path);
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.send(data);
      } catch {
        res.status(404).json({ error: 'Encrypted photo not found.' });
      }
    }),
  );

  // Mark photo viewed
  router.post(
    '/photos/:photoId/viewed',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const photo = await queryOne<{
        id: string;
        transfer_id: string;
        sender_id: string;
        storage_path: string;
        thumb_path: string | null;
        viewed_by_recipient_at: string | null;
        viewing_mode: string;
      }>(
        `SELECT ph.id, ph.transfer_id, ph.sender_id, ph.storage_path, ph.thumb_path, ph.viewed_by_recipient_at, t.viewing_mode
         FROM photos ph JOIN transfers t ON t.id = ph.transfer_id
         WHERE ph.id = ? AND ph.room_id = ?`,
        [String(req.params.photoId), room.id],
      );

      if (!photo) {
        res.status(404).json({ error: 'Photo not found.' });
        return;
      }

      if (photo.sender_id !== userId) {
        if (!photo.viewed_by_recipient_at) {
          await execute(`UPDATE photos SET viewed_by_recipient_at = ? WHERE id = ?`, [
            new Date().toISOString(),
            photo.id,
          ]);
        }

        if (photo.viewing_mode === 'one_time' && req.query.consume === '1') {
          await safeDeleteStorageFile(photo.storage_path);
          await safeDeleteStorageFile(photo.thumb_path);
          await execute(`DELETE FROM photos WHERE id = ?`, [photo.id]);
          await execute(
            `UPDATE transfers SET photo_count = CASE WHEN photo_count > 0 THEN photo_count - 1 ELSE 0 END WHERE id = ?`,
            [photo.transfer_id],
          );
          await emitToRoom(room.id, 'photo:deleted', {
            photoId: photo.id,
            transferId: photo.transfer_id,
          });
        }
      }

      res.json({ ok: true });
    }),
  );

  // Toggle or set photo favorite status
  router.patch(
    '/photos/:photoId/favorite',
    express.json({ limit: '8kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const parsed = z
        .object({ favorite: z.boolean().optional() })
        .safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid favorite status payload.' });
        return;
      }

      const photoId = String(req.params.photoId);
      const photo = await queryOne<{ id: string; favorite: number }>(
        `SELECT ph.id, ph.favorite
         FROM photos ph
         JOIN transfers t ON t.id = ph.transfer_id
         WHERE ph.id = ? AND ph.room_id = ? AND t.status NOT IN ('expired', 'deleted')`,
        [photoId, room.id],
      );

      if (!photo) {
        res.status(404).json({ error: 'Photo not found.' });
        return;
      }

      const nextFavorite =
        typeof parsed.data.favorite === 'boolean'
          ? parsed.data.favorite
          : !Boolean(photo.favorite);

      await execute(`UPDATE photos SET favorite = ? WHERE id = ? AND room_id = ?`, [
        nextFavorite ? 1 : 0,
        photo.id,
        room.id,
      ]);

      await emitToRoom(room.id, 'photo:updated', {
        photoId: photo.id,
        favorite: nextFavorite,
      });

      res.json({ photoId: photo.id, favorite: nextFavorite });
    }),
  );

  // Delete single photo
  router.delete(
    '/photos/:photoId',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const photo = await queryOne<{
        id: string;
        transfer_id: string;
        storage_path: string;
        thumb_path: string | null;
      }>(`SELECT id, transfer_id, storage_path, thumb_path FROM photos WHERE id = ? AND room_id = ?`, [
        String(req.params.photoId),
        room.id,
      ]);

      if (!photo) {
        res.status(404).json({ error: 'Photo not found.' });
        return;
      }

      await safeDeleteStorageFile(photo.storage_path);
      await safeDeleteStorageFile(photo.thumb_path);
      await execute(`DELETE FROM photos WHERE id = ?`, [photo.id]);
      await execute(
        `UPDATE transfers SET photo_count = CASE WHEN photo_count > 0 THEN photo_count - 1 ELSE 0 END WHERE id = ?`,
        [photo.transfer_id],
      );

      await emitToRoom(room.id, 'photo:deleted', {
        photoId: photo.id,
        transferId: photo.transfer_id,
      });
      res.json({ ok: true });
    }),
  );

  // Bulk delete photos
  router.post(
    '/photos/bulk-delete',
    express.json({ limit: '64kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const parsed = z
        .object({ photoIds: z.array(z.string().uuid()).min(1).max(200) })
        .safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid photo selection.' });
        return;
      }

      const deletedIds: string[] = [];
      for (const id of parsed.data.photoIds) {
        const photo = await queryOne<{
          id: string;
          transfer_id: string;
          storage_path: string;
          thumb_path: string | null;
        }>(`SELECT id, transfer_id, storage_path, thumb_path FROM photos WHERE id = ? AND room_id = ?`, [
          id,
          room.id,
        ]);

        if (!photo) continue;
        await safeDeleteStorageFile(photo.storage_path);
        await safeDeleteStorageFile(photo.thumb_path);
        await execute(`DELETE FROM photos WHERE id = ?`, [photo.id]);
        await execute(
          `UPDATE transfers SET photo_count = CASE WHEN photo_count > 0 THEN photo_count - 1 ELSE 0 END WHERE id = ?`,
          [photo.transfer_id],
        );
        deletedIds.push(photo.id);
        await emitToRoom(room.id, 'photo:deleted', {
          photoId: photo.id,
          transferId: photo.transfer_id,
        });
      }

      res.json({ deletedIds });
    }),
  );

  // Notifications
  router.get(
    '/notifications',
    requireAuth,
    wrap(async (req, res) => {
      const rows = await queryAll(
        `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 40`,
        [req.authUser!.id],
      );
      res.json({ notifications: rows });
    }),
  );

  router.post(
    '/notifications/read',
    requireAuth,
    wrap(async (req, res) => {
      await execute(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`, [
        new Date().toISOString(),
        req.authUser!.id,
      ]);
      res.json({ ok: true });
    }),
  );

  // Room Password Lock: Set / Update / Remove
  router.patch(
    '/room/password',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const parsed = z
        .object({
          password: z.string().max(128).nullable(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid password payload.' });
        return;
      }

      const raw = parsed.data.password?.trim() || '';
      if (raw && raw.length < 4) {
        res.status(400).json({ error: 'Room password must be at least 4 characters.' });
        return;
      }

      const nextHash = raw ? await hashPassword(raw) : null;
      await execute(`UPDATE couple_rooms SET room_password_hash = ?, updated_at = ? WHERE id = ?`, [
        nextHash,
        new Date().toISOString(),
        room.id,
      ]);

      const hasPassword = Boolean(nextHash);
      await emitToRoom(room.id, 'room:password-updated', { hasPassword, byUserId: userId });

      const snap = await buildUserSnapshot(userId);
      res.json({ ...snap, hasPassword });
    }),
  );

  // Room Password Lock: Verify to unlock room session
  router.post(
    '/room/unlock',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const rate = authLimiter.check(`unlock:${userId}:${getClientIp(req)}`);
      if (!rate.allowed) {
        res.status(429).json({ error: `Too many password attempts. Wait ${rate.retryAfterSec}s.` });
        return;
      }

      const parsed = z.object({ password: z.string().min(1).max(128) }).safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Enter the room password.' });
        return;
      }

      if (!room.room_password_hash) {
        res.json({ unlocked: true });
        return;
      }

      const ok = await verifyPassword(parsed.data.password.trim(), room.room_password_hash);
      if (!ok) {
        res.status(401).json({ error: 'Incorrect room password.' });
        return;
      }

      authLimiter.reset(`unlock:${userId}:${getClientIp(req)}`);
      res.json({ unlocked: true });
    }),
  );

  // Encrypted 1:1 Private Chat: List Messages
  router.get(
    '/messages',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
      const rows = await queryAll(
        `SELECT m.id, m.room_id, m.sender_id, m.ciphertext, m.iv, m.reply_to_photo_id, m.seen_at, m.created_at,
                p.display_name AS sender_name
         FROM messages m
         JOIN profiles p ON p.id = m.sender_id
         WHERE m.room_id = ?
         ORDER BY m.created_at DESC
         LIMIT ?`,
        [room.id, limit],
      );

      res.json({ messages: rows.reverse() });
    }),
  );

  // Encrypted 1:1 Private Chat: Send Message
  router.post(
    '/messages',
    express.json({ limit: '64kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const parsed = z
        .object({
          ciphertext: z.string().min(1).max(32000),
          iv: z.string().min(8).max(120),
          replyToPhotoId: z.string().uuid().nullable().optional(),
        })
        .safeParse(req.body);

      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid encrypted message payload.' });
        return;
      }

      const messageId = generateSecureId();
      const nowIso = new Date().toISOString();

      await execute(
        `INSERT INTO messages (id, room_id, sender_id, ciphertext, iv, reply_to_photo_id, seen_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
        [
          messageId,
          room.id,
          userId,
          parsed.data.ciphertext,
          parsed.data.iv,
          parsed.data.replyToPhotoId ?? null,
          nowIso,
        ],
      );

      const created = await queryOne(
        `SELECT m.id, m.room_id, m.sender_id, m.ciphertext, m.iv, m.reply_to_photo_id, m.seen_at, m.created_at,
                p.display_name AS sender_name
         FROM messages m
         JOIN profiles p ON p.id = m.sender_id
         WHERE m.id = ?`,
        [messageId],
      );

      await emitToRoom(room.id, 'message:created', created);
      res.status(201).json({ message: created });
    }),
  );

  // Encrypted 1:1 Private Chat: Mark partner messages seen
  router.post(
    '/messages/seen',
    express.json({ limit: '16kb' }),
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const unseenRows = await queryAll<{ id: string }>(
        `SELECT id FROM messages WHERE room_id = ? AND sender_id != ? AND seen_at IS NULL`,
        [room.id, userId],
      );

      if (unseenRows.length === 0) {
        res.json({ seenIds: [], seenAt: null });
        return;
      }

      const seenAt = new Date().toISOString();
      const seenIds = unseenRows.map((r) => r.id);

      await execute(
        `UPDATE messages SET seen_at = ? WHERE room_id = ? AND sender_id != ? AND seen_at IS NULL`,
        [seenAt, room.id, userId],
      );

      await emitToRoom(
        room.id,
        'message:seen',
        { roomId: room.id, viewerId: userId, seenAt, messageIds: seenIds },
        userId,
      );

      res.json({ seenIds, seenAt });
    }),
  );

  // Encrypted 1:1 Private Chat: Delete Own Message
  router.delete(
    '/messages/:messageId',
    requireAuth,
    wrap(async (req, res) => {
      const userId = req.authUser!.id;
      const room = await requireActiveRoom(userId, res);
      if (!room) return;

      const messageId = String(req.params.messageId);
      const existing = await queryOne<{ id: string; sender_id: string }>(
        `SELECT id, sender_id FROM messages WHERE id = ? AND room_id = ?`,
        [messageId, room.id],
      );

      if (!existing || existing.sender_id !== userId) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }

      await execute(`DELETE FROM messages WHERE id = ?`, [messageId]);
      await emitToRoom(room.id, 'message:deleted', { messageId });
      res.json({ ok: true });
    }),
  );

  // Express error handler for async routes
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API Error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  });

  return router;
}
