import fs from 'node:fs/promises';
import path from 'node:path';
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { del, put } from '@vercel/blob';
import { Pool } from 'pg';
import { isPathInsideRoot } from './security';

const PG_URL = process.env.POSTGRES_URL || process.env.DATABASE_URL || '';
const BLOB_TOKEN = process.env.BLOB_READ_WRITE_TOKEN || '';

export const isPostgresMode = Boolean(PG_URL);
export const isServerlessRuntime = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME,
);

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const STORAGE_ROOT = path.resolve(DATA_DIR, 'storage');
const DB_PATH = path.resolve(DATA_DIR, 'onlyus.db');

type SqliteDb = import('node:sqlite').DatabaseSync;

let sqliteInstance: SqliteDb | null = null;
let pgSql: NeonQueryFunction<false, false> | null = null;
let pgPool: Pool | null = null;
let initPromise: Promise<void> | null = null;

async function runPgQuery<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (pgPool) {
    const result = await pgPool.query(sqlText, params);
    return result.rows as T[];
  }
  if (pgSql) {
    return (await pgSql.query(sqlText, params)) as T[];
  }
  throw new Error('PostgreSQL client not initialized.');
}

function toPgPlaceholders(sqlText: string): string {
  let idx = 0;
  return sqlText.replace(/\?/g, () => `$${++idx}`);
}

const SCHEMA_STATEMENTS = (binaryType: 'BLOB' | 'BYTEA') => [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    password_hash TEXT,
    email_verified INTEGER NOT NULL DEFAULT 1,
    verification_code_hash TEXT,
    verification_expires_at TEXT,
    reset_code_hash TEXT,
    reset_expires_at TEXT,
    adult_confirmed INTEGER NOT NULL DEFAULT 1,
    public_key_jwk TEXT NOT NULL,
    encrypted_private_key TEXT NOT NULL DEFAULT '',
    key_salt TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL,
    avatar_url TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_name TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_name TEXT NOT NULL,
    trusted INTEGER NOT NULL DEFAULT 1,
    last_seen TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id)`,
  `CREATE TABLE IF NOT EXISTS couple_rooms (
    id TEXT PRIMARY KEY,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'unpaired')),
    room_password_hash TEXT,
    room_passkey_lookup TEXT,
    room_passkey_hash TEXT,
    passkey_expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS room_members (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES couple_rooms(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('creator', 'partner')),
    approved INTEGER NOT NULL DEFAULT 0,
    confirmed INTEGER NOT NULL DEFAULT 0,
    wrapped_room_key TEXT,
    key_sender_public_jwk TEXT,
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(room_id, user_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_room_members_room ON room_members(room_id)`,
  `CREATE TABLE IF NOT EXISTS pairing_codes (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES couple_rooms(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    used_at TEXT,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_pairing_codes_hash ON pairing_codes(code_hash)`,
  `CREATE TABLE IF NOT EXISTS transfers (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES couple_rooms(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transfer_name TEXT,
    caption TEXT,
    status TEXT NOT NULL CHECK (status IN ('uploading', 'completed', 'partial', 'failed', 'expired', 'deleted')),
    photo_count INTEGER NOT NULL DEFAULT 0,
    uploaded_count INTEGER NOT NULL DEFAULT 0,
    total_size INTEGER NOT NULL DEFAULT 0,
    allow_download INTEGER NOT NULL DEFAULT 1,
    allow_zip_download INTEGER NOT NULL DEFAULT 1,
    viewing_mode TEXT NOT NULL DEFAULT 'normal' CHECK (viewing_mode IN ('normal', 'temporary', 'one_time')),
    expires_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_transfers_room ON transfers(room_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_transfers_expires ON transfers(expires_at)`,
  `CREATE TABLE IF NOT EXISTS photos (
    id TEXT PRIMARY KEY,
    transfer_id TEXT NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
    room_id TEXT NOT NULL REFERENCES couple_rooms(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    storage_path TEXT NOT NULL,
    thumb_path TEXT,
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    caption TEXT,
    encryption_metadata TEXT NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0,
    viewed_by_recipient_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_photos_transfer ON photos(transfer_id, sort_order ASC)`,
  `CREATE INDEX IF NOT EXISTS idx_photos_room ON photos(room_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    transfer_id TEXT,
    notification_type TEXT NOT NULL,
    message TEXT NOT NULL,
    read_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS transfer_events (
    id TEXT PRIMARY KEY,
    transfer_id TEXT NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS blocks_reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reported_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    room_id TEXT,
    action TEXT NOT NULL CHECK (action IN ('block', 'report')),
    reason TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS photo_blobs (
    storage_key TEXT PRIMARY KEY,
    data ${binaryType} NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS upload_chunks (
    upload_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    user_id TEXT NOT NULL,
    data ${binaryType} NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (upload_id, chunk_index)
  )`,
  `CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL REFERENCES couple_rooms(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ciphertext TEXT NOT NULL,
    iv TEXT NOT NULL,
    reply_to_photo_id TEXT,
    seen_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, created_at ASC)`,
];

async function initStoreInternal(): Promise<void> {
  if (isPostgresMode) {
    if (isServerlessRuntime) {
      pgSql = neon(PG_URL);
    } else {
      const isLocalPg =
        PG_URL.includes('localhost') ||
        PG_URL.includes('127.0.0.1') ||
        process.env.PGSSLMODE === 'disable';
      pgPool = new Pool({
        connectionString: PG_URL,
        ssl: isLocalPg ? false : { rejectUnauthorized: false },
        max: 10,
      });
    }
    for (const stmt of SCHEMA_STATEMENTS('BYTEA')) {
      await runPgQuery(stmt, []);
    }
    await runPgQuery(
      `ALTER TABLE photos ADD COLUMN IF NOT EXISTS favorite INTEGER NOT NULL DEFAULT 0`,
      [],
    );
    await runPgQuery(
      `ALTER TABLE couple_rooms ADD COLUMN IF NOT EXISTS room_password_hash TEXT`,
      [],
    );
    await runPgQuery(
      `ALTER TABLE couple_rooms ADD COLUMN IF NOT EXISTS room_passkey_lookup TEXT`,
      [],
    );
    await runPgQuery(
      `ALTER TABLE couple_rooms ADD COLUMN IF NOT EXISTS room_passkey_hash TEXT`,
      [],
    );
    await runPgQuery(
      `ALTER TABLE couple_rooms ADD COLUMN IF NOT EXISTS passkey_expires_at TEXT`,
      [],
    );
    await runPgQuery(`ALTER TABLE messages ADD COLUMN IF NOT EXISTS seen_at TEXT`, []);
    await runPgQuery(
      `CREATE INDEX IF NOT EXISTS idx_messages_room_seen ON messages(room_id, sender_id, seen_at)`,
      [],
    );
    return;
  }

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(STORAGE_ROOT, { recursive: true });
  const { DatabaseSync } = await import('node:sqlite');
  sqliteInstance = new DatabaseSync(DB_PATH);
  sqliteInstance.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  for (const stmt of SCHEMA_STATEMENTS('BLOB')) {
    sqliteInstance.exec(stmt);
  }
  const cols = sqliteInstance.prepare(`PRAGMA table_info(photos)`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'favorite')) {
    sqliteInstance.exec(`ALTER TABLE photos ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0`);
  }
  const msgCols = sqliteInstance.prepare(`PRAGMA table_info(messages)`).all() as Array<{ name: string }>;
  if (!msgCols.some((c) => c.name === 'seen_at')) {
    sqliteInstance.exec(`ALTER TABLE messages ADD COLUMN seen_at TEXT`);
  }
  sqliteInstance.exec(
    `CREATE INDEX IF NOT EXISTS idx_messages_room_seen ON messages(room_id, sender_id, seen_at)`,
  );
  const roomCols = sqliteInstance.prepare(`PRAGMA table_info(couple_rooms)`).all() as Array<{ name: string }>;
  for (const colName of [
    'room_password_hash',
    'room_passkey_lookup',
    'room_passkey_hash',
    'passkey_expires_at',
  ]) {
    if (!roomCols.some((c) => c.name === colName)) {
      sqliteInstance.exec(`ALTER TABLE couple_rooms ADD COLUMN ${colName} TEXT`);
    }
  }
}

export async function ensureStoreReady(): Promise<void> {
  if (!initPromise) {
    initPromise = initStoreInternal().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  await initPromise;
}

export async function queryOne<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
): Promise<T | undefined> {
  await ensureStoreReady();
  if (isPostgresMode) {
    const rows = await runPgQuery<T>(toPgPlaceholders(sqlText), params);
    return rows[0];
  }
  return sqliteInstance!.prepare(sqlText).get(...(params as never[])) as T | undefined;
}

export async function queryAll<T = Record<string, unknown>>(
  sqlText: string,
  params: unknown[] = [],
): Promise<T[]> {
  await ensureStoreReady();
  if (isPostgresMode) {
    return runPgQuery<T>(toPgPlaceholders(sqlText), params);
  }
  return sqliteInstance!.prepare(sqlText).all(...(params as never[])) as T[];
}

export async function execute(sqlText: string, params: unknown[] = []): Promise<void> {
  await ensureStoreReady();
  if (isPostgresMode) {
    await runPgQuery(toPgPlaceholders(sqlText), params);
    return;
  }
  sqliteInstance!.prepare(sqlText).run(...(params as never[]));
}

/**
 * Stores encrypted photo or thumbnail bytes.
 * - Locally: writes to confined `data/storage/<relativeKey>`
 * - On Vercel with BLOB_READ_WRITE_TOKEN: uploads ciphertext to Vercel Blob (`blob:<url>`)
 * - On Vercel Postgres-only fallback: stores ciphertext in `photo_blobs` BYTEA table (`pg:<relativeKey>`)
 */
export async function putEncryptedBlob(relativeKey: string, bytes: Buffer): Promise<string> {
  await ensureStoreReady();
  const normalizedKey = relativeKey.replace(/\\/g, '/');

  if (!isPostgresMode) {
    const absPath = path.resolve(STORAGE_ROOT, normalizedKey);
    if (!isPathInsideRoot(STORAGE_ROOT, absPath)) {
      throw new Error('Invalid storage path.');
    }
    await fs.mkdir(path.dirname(absPath), { recursive: true });
    await fs.writeFile(absPath, bytes);
    return normalizedKey;
  }

  if (BLOB_TOKEN) {
    const uploaded = await put(`onlyus/${normalizedKey}`, bytes, {
      access: 'public',
      contentType: 'application/octet-stream',
      addRandomSuffix: false,
      allowOverwrite: true,
    });
    return `blob:${uploaded.url}`;
  }

  await execute(
    `INSERT INTO photo_blobs (storage_key, data, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT (storage_key) DO UPDATE SET data = EXCLUDED.data`,
    [normalizedKey, bytes, new Date().toISOString()],
  );
  return `pg:${normalizedKey}`;
}

export async function getEncryptedBlob(storageRef: string): Promise<Buffer> {
  await ensureStoreReady();

  if (storageRef.startsWith('blob:')) {
    const url = storageRef.slice(5);
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error('Encrypted blob not found.');
    }
    return Buffer.from(await resp.arrayBuffer());
  }

  if (storageRef.startsWith('pg:')) {
    const key = storageRef.slice(3);
    const row = await queryOne<{ data: Uint8Array | Buffer | string }>(
      `SELECT data FROM photo_blobs WHERE storage_key = ?`,
      [key],
    );
    if (!row) {
      throw new Error('Encrypted blob not found.');
    }
    if (Buffer.isBuffer(row.data)) return row.data;
    if (row.data instanceof Uint8Array) return Buffer.from(row.data);
    if (typeof row.data === 'string' && row.data.startsWith('\\x')) {
      return Buffer.from(row.data.slice(2), 'hex');
    }
    return Buffer.from(row.data);
  }

  const absPath = path.resolve(STORAGE_ROOT, storageRef);
  if (!isPathInsideRoot(STORAGE_ROOT, absPath)) {
    throw new Error('Forbidden storage path.');
  }
  return fs.readFile(absPath);
}

export async function deleteEncryptedBlob(storageRef: string | null): Promise<void> {
  if (!storageRef) return;
  await ensureStoreReady();

  if (storageRef.startsWith('blob:')) {
    if (BLOB_TOKEN) {
      try {
        await del(storageRef.slice(5));
      } catch {
        // Ignore already-deleted blob errors
      }
    }
    return;
  }

  if (storageRef.startsWith('pg:')) {
    await execute(`DELETE FROM photo_blobs WHERE storage_key = ?`, [storageRef.slice(3)]);
    return;
  }

  const target = path.isAbsolute(storageRef)
    ? path.resolve(storageRef)
    : path.resolve(STORAGE_ROOT, storageRef);
  if (!isPathInsideRoot(STORAGE_ROOT, target)) {
    return;
  }
  try {
    await fs.unlink(target);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      throw err;
    }
  }
}

export async function getActiveRoomForUser(userId: string) {
  return queryOne<{
    id: string;
    created_by: string;
    status: 'pending' | 'active' | 'unpaired';
    room_password_hash: string | null;
    room_passkey_lookup: string | null;
    room_passkey_hash: string | null;
    passkey_expires_at: string | null;
    created_at: string;
    updated_at: string;
    role: 'creator' | 'partner';
    approved: number;
    confirmed: number;
    wrapped_room_key: string | null;
    key_sender_public_jwk: string | null;
  }>(
    `SELECT r.*, rm.role, rm.approved, rm.confirmed, rm.wrapped_room_key, rm.key_sender_public_jwk
     FROM couple_rooms r
     JOIN room_members rm ON rm.room_id = r.id
     WHERE rm.user_id = ? AND r.status IN ('pending', 'active')
     ORDER BY CASE WHEN r.status = 'active' THEN 0 ELSE 1 END, r.updated_at DESC
     LIMIT 1`,
    [userId],
  );
}

export async function getRoomMembers(roomId: string) {
  return queryAll<{
    id: string;
    room_id: string;
    user_id: string;
    role: 'creator' | 'partner';
    approved: number;
    confirmed: number;
    wrapped_room_key: string | null;
    key_sender_public_jwk: string | null;
    joined_at: string;
    display_name: string;
    email: string | null;
    public_key_jwk: string;
  }>(
    `SELECT rm.*, p.display_name, u.email, u.public_key_jwk
     FROM room_members rm
     JOIN users u ON u.id = rm.user_id
     JOIN profiles p ON p.id = rm.user_id
     WHERE rm.room_id = ?`,
    [roomId],
  );
}
