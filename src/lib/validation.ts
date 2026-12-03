export const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB per photo
export const MAX_BATCH_FILES = 200;

export const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
] as const;

export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export type ExpirationOption =
  | '1h'
  | '24h'
  | '3d'
  | '7d'
  | '30d'
  | 'never';

export type ViewingMode = 'normal' | 'temporary' | 'one_time';

const EXTENSION_MIME_MAP: Record<string, AllowedMimeType> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

export function sanitizeFilename(rawName: string, fallback = 'photo.jpg'): string {
  const base = rawName
    .split(/[/\\]/)
    .pop()
    ?.replace(/[\x00-\x1f\x7f<>:"|?*]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim();

  if (!base || base === '.' || base === '..') {
    return fallback;
  }

  const trimmed = base.slice(0, 140);
  if (!/\.[a-zA-Z0-9]{2,5}$/.test(trimmed)) {
    return `${trimmed}.jpg`;
  }
  return trimmed;
}

export interface FileValidationResult {
  valid: boolean;
  reason?: string;
  normalizedMime: string;
  safeName: string;
  isHeic: boolean;
}

export function validatePhotoFile(file: {
  name: string;
  type: string;
  size: number;
}): FileValidationResult {
  const safeName = sanitizeFilename(file.name);
  const extMatch = safeName.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '';

  let normalizedMime = (file.type || '').toLowerCase().split(';')[0].trim();
  if (!normalizedMime || normalizedMime === 'application/octet-stream') {
    normalizedMime = EXTENSION_MIME_MAP[ext] ?? '';
  }
  if (normalizedMime === 'image/jpg') {
    normalizedMime = 'image/jpeg';
  }

  const isAllowedMime = (ALLOWED_MIME_TYPES as readonly string[]).includes(normalizedMime);
  if (!isAllowedMime) {
    return {
      valid: false,
      reason: 'Unsupported format. Use JPG, PNG, WEBP, or HEIC.',
      normalizedMime: normalizedMime || 'unknown',
      safeName,
      isHeic: false,
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      reason: 'Photo file is empty.',
      normalizedMime,
      safeName,
      isHeic: normalizedMime === 'image/heic' || normalizedMime === 'image/heif',
    };
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      reason: `Photo exceeds the ${formatBytes(MAX_FILE_SIZE_BYTES)} limit.`,
      normalizedMime,
      safeName,
      isHeic: normalizedMime === 'image/heic' || normalizedMime === 'image/heif',
    };
  }

  return {
    valid: true,
    normalizedMime,
    safeName,
    isHeic: normalizedMime === 'image/heic' || normalizedMime === 'image/heif',
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${idx === 0 ? Math.round(value) : value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

const RESERVED_JOIN_SEGMENTS = new Set(['password', 'passkey']);

export function normalizePairingCode(raw: string): string {
  let cleaned = raw.trim();
  const urlMatch = cleaned.match(/[?&]code=([^&\s]+)/i);
  const joinPathMatch = cleaned.match(/\/join\/([A-Za-z0-9-]+)/i);
  if (urlMatch?.[1]) {
    cleaned = decodeURIComponent(urlMatch[1]);
  } else if (joinPathMatch?.[1]) {
    const segment = decodeURIComponent(joinPathMatch[1]);
    if (RESERVED_JOIN_SEGMENTS.has(segment.toLowerCase())) {
      return '';
    }
    cleaned = segment;
  }
  cleaned = cleaned.replace(/^onlyus-pair:/i, '');
  return cleaned.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function formatPairingCodeDisplay(code: string): string {
  const clean = normalizePairingCode(code);
  if (clean.length <= 4) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

export function extractJoinCodeFromLocation(hrefOrPath: string): string {
  const trimmed = hrefOrPath.trim();
  if (!trimmed) return '';
  const queryMatch = trimmed.match(/[?&]code=([^&\s]+)/i);
  const joinPathMatch = trimmed.match(/\/join\/([A-Za-z0-9-]+)/i);
  if (joinPathMatch?.[1] && RESERVED_JOIN_SEGMENTS.has(joinPathMatch[1].toLowerCase()) && !queryMatch) {
    return '';
  }
  const hasExplicitJoinPattern =
    Boolean(queryMatch) ||
    Boolean(joinPathMatch) ||
    /^onlyus-pair:/i.test(trimmed);
  if (!hasExplicitJoinPattern) return '';
  const norm = normalizePairingCode(trimmed);
  return norm.length >= 6 ? formatPairingCodeDisplay(norm) : '';
}

export type UnpairedRoute =
  | { page: 'landing' }
  | { page: 'create' }
  | { page: 'join'; mode: 'join-code' | 'passkey'; prefillCode: string };

export function parseUnpairedRoute(pathnameWithSearch: string): UnpairedRoute {
  const raw = pathnameWithSearch.trim() || '/';
  let pathname = raw;
  let search = '';
  try {
    const parsed = new URL(raw, 'https://onlyus.local');
    pathname = parsed.pathname.toLowerCase();
    search = parsed.search;
  } catch {
    const qIdx = raw.indexOf('?');
    pathname = (qIdx >= 0 ? raw.slice(0, qIdx) : raw).toLowerCase();
    search = qIdx >= 0 ? raw.slice(qIdx) : '';
  }

  const trimmedPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const queryCode = extractJoinCodeFromLocation(search ? `/${search}` : '');

  if (trimmedPath === '/create') {
    return { page: 'create' };
  }
  if (trimmedPath === '/join/passkey') {
    return { page: 'join', mode: 'passkey', prefillCode: queryCode };
  }
  if (trimmedPath === '/join' || trimmedPath.startsWith('/join/')) {
    const pathCode = extractJoinCodeFromLocation(trimmedPath);
    return {
      page: 'join',
      mode: 'join-code',
      prefillCode: queryCode || pathCode,
    };
  }
  if (queryCode) {
    return { page: 'join', mode: 'join-code', prefillCode: queryCode };
  }
  return { page: 'landing' };
}

export function computeExpiresAtIso(
  option: ExpirationOption,
  nowMs: number = Date.now(),
): string | null {
  const durationsMs: Record<Exclude<ExpirationOption, 'never'>, number> = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '3d': 3 * 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  };
  if (option === 'never') return null;
  return new Date(nowMs + durationsMs[option]).toISOString();
}

export function formatRelativeTime(isoDate: string | number, nowMs: number = Date.now()): string {
  const target = typeof isoDate === 'number' ? isoDate : Date.parse(isoDate);
  if (!Number.isFinite(target)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - target) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(target).toLocaleDateString();
}

export function formatExpirationRemaining(
  expiresAt: string | null,
  nowMs: number = Date.now(),
): string {
  if (!expiresAt) return 'No expiration';
  const target = Date.parse(expiresAt);
  if (!Number.isFinite(target)) return 'No expiration';
  const diffMs = target - nowMs;
  if (diffMs <= 0) return 'Expired';
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) return `Expires in ${mins}m`;
  const hours = Math.ceil(diffMs / 3600000);
  if (hours < 48) return `Expires in ${hours}h`;
  const days = Math.ceil(diffMs / 86400000);
  return `Expires in ${days}d`;
}

export type GalleryFilter = 'all' | 'favorites' | 'received' | 'sent';

export function filterGalleryPhotos<
  T extends {
    transfer_id: string;
    sender_id: string;
    favorite?: boolean;
    transfer_name?: string | null;
    caption?: string | null;
    original_filename: string;
  },
>(
  photos: T[],
  options: {
    currentUserId: string;
    filter: GalleryFilter;
    activeTransferFilter?: string | null;
    searchQuery?: string;
  },
): T[] {
  const q = (options.searchQuery ?? '').trim().toLowerCase();
  return photos.filter((p) => {
    if (options.activeTransferFilter && p.transfer_id !== options.activeTransferFilter) return false;
    if (options.filter === 'favorites' && !p.favorite) return false;
    if (options.filter === 'received' && p.sender_id === options.currentUserId) return false;
    if (options.filter === 'sent' && p.sender_id !== options.currentUserId) return false;
    if (q) {
      const hay = `${p.transfer_name || ''} ${p.caption || ''} ${p.original_filename}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

