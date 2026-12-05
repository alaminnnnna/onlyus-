import type {
  ChatMessageRecord,
  DeviceRecord,
  NotificationRecord,
  PhotoRecord,
  TransferRecord,
  UserSnapshot,
} from '../types';

export class ApiError extends Error {
  status: number;
  requiresPassword?: boolean;

  constructor(message: string, status: number, requiresPassword?: boolean) {
    super(message);
    this.status = status;
    this.requiresPassword = requiresPassword;
  }
}

let inMemoryToken: string | null = null;

export function setInMemoryAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getInMemoryAuthToken(): string | null {
  return inMemoryToken;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.method && init.method !== 'GET' && init.method !== 'HEAD') {
    headers.set('X-Requested-With', 'OnlyUs');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (res.status === 204) {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (!res.ok) {
      throw new Error('Request failed. Please check your connection.');
    }
    return (await res.arrayBuffer()) as unknown as T;
  }

  const data = await res.json();
  if (!res.ok) {
    throw new ApiError(
      data?.error || 'Something went wrong. Please try again.',
      res.status,
      Boolean(data?.requiresPassword),
    );
  }
  return data as T;
}

export const api = {
  getSession: () =>
    request<{ authenticated: boolean } & Partial<UserSnapshot>>('/api/auth/session'),

  getMe: () => request<UserSnapshot>('/api/auth/me'),

  quickStart: (payload: {
    displayName?: string;
    adultConfirmed: true;
    publicKeyJwk: string;
    deviceName?: string;
  }) =>
    request<UserSnapshot & { token?: string }>('/api/auth/quick-start', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProfile: (displayName: string) =>
    request<UserSnapshot>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({ displayName }),
    }),

  getDevices: () => request<{ devices: DeviceRecord[] }>('/api/devices'),

  createPairing: (options?: string | { roomPassword?: string; roomPasskey?: string }) => {
    const body =
      typeof options === 'string'
        ? { roomPassword: options }
        : {
            ...(options?.roomPassword ? { roomPassword: options.roomPassword } : {}),
            ...(options?.roomPasskey ? { roomPasskey: options.roomPasskey } : {}),
          };
    return request<
      UserSnapshot & {
        roomId: string;
        code: string;
        joinUrl?: string | null;
        expiresAt: string;
        qrDataUrl: string;
      }
    >('/api/pairing/create', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  joinPairing: (code: string, roomPassword?: string) =>
    request<UserSnapshot>('/api/pairing/join', {
      method: 'POST',
      body: JSON.stringify(roomPassword ? { code, roomPassword } : { code }),
    }),

  joinPairingByPasskey: (passkey: string, roomPassword?: string) =>
    request<UserSnapshot>('/api/pairing/join-passkey', {
      method: 'POST',
      body: JSON.stringify(roomPassword ? { passkey, roomPassword } : { passkey }),
    }),

  approvePairing: (payload: {
    roomId: string;
    wrappedRoomKeyForSelf: string;
    wrappedRoomKeyForPartner: string;
    keySenderPublicJwk: string;
  }) =>
    request<UserSnapshot>('/api/pairing/approve', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  confirmPairing: (roomId: string) =>
    request<UserSnapshot>('/api/pairing/confirm', {
      method: 'POST',
      body: JSON.stringify({ roomId }),
    }),

  unpair: () => request<UserSnapshot>('/api/pairing/unpair', { method: 'POST' }),

  blockOrReport: (action: 'block' | 'report', reason?: string) =>
    request<UserSnapshot>('/api/pairing/block-report', {
      method: 'POST',
      body: JSON.stringify({ action, reason }),
    }),

  createTransfer: (payload: {
    transferName?: string;
    caption?: string;
    photoCount: number;
    totalSize: number;
    allowDownload: boolean;
    allowZipDownload: boolean;
    viewingMode: 'normal' | 'temporary' | 'one_time';
    expiresAt: string | null;
  }) =>
    request<{ transfer: TransferRecord }>('/api/transfers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadEncryptedPhotoFrame: async (
    transferId: string,
    frameBytes: Uint8Array,
    signal: AbortSignal,
    onProgress: (percent: number) => void,
  ): Promise<{ photo: PhotoRecord }> => {
    const CHUNK_THRESHOLD = 3 * 1024 * 1024; // 3 MB (safely under Vercel's 4.5 MB body limit)
    const CHUNK_SIZE = Math.floor(2.5 * 1024 * 1024);

    const postBinaryXhr = (
      url: string,
      slice: Uint8Array,
      onSliceProgress: (pct: number) => void,
    ): Promise<unknown> =>
      new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', url);
        xhr.withCredentials = true;
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.setRequestHeader('X-Requested-With', 'OnlyUs');
        if (inMemoryToken) {
          xhr.setRequestHeader('Authorization', `Bearer ${inMemoryToken}`);
        }

        const onAbort = () => {
          xhr.abort();
          reject(new Error('Upload cancelled.'));
        };

        if (signal.aborted) {
          reject(new Error('Upload cancelled.'));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            onSliceProgress((ev.loaded / ev.total) * 100);
          }
        };

        xhr.onload = () => {
          signal.removeEventListener('abort', onAbort);
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve(parsed);
            } else {
              reject(new Error(parsed?.error || 'Upload failed.'));
            }
          } catch {
            reject(new Error('Upload failed. Please retry.'));
          }
        };

        xhr.onerror = () => {
          signal.removeEventListener('abort', onAbort);
          reject(new Error('Connection lost during upload.'));
        };

        const bodyCopy = new Uint8Array(slice.byteLength);
        bodyCopy.set(slice);
        xhr.send(bodyCopy.buffer);
      });

    if (frameBytes.byteLength <= CHUNK_THRESHOLD) {
      return (await postBinaryXhr(
        `/api/transfers/${encodeURIComponent(transferId)}/photos`,
        frameBytes,
        onProgress,
      )) as { photo: PhotoRecord };
    }

    const uploadId = crypto.randomUUID();
    const totalChunks = Math.ceil(frameBytes.byteLength / CHUNK_SIZE);

    for (let i = 0; i < totalChunks; i += 1) {
      if (signal.aborted) throw new Error('Upload cancelled.');
      const start = i * CHUNK_SIZE;
      const end = Math.min(frameBytes.byteLength, start + CHUNK_SIZE);
      const chunk = frameBytes.subarray(start, end);
      const chunkUrl = `/api/transfers/${encodeURIComponent(transferId)}/photos/chunk?uploadId=${encodeURIComponent(uploadId)}&chunkIndex=${i}`;

      await postBinaryXhr(chunkUrl, chunk, (chunkPct) => {
        const overall = ((i + chunkPct / 100) / totalChunks) * 94;
        onProgress(overall);
      });
    }

    onProgress(96);
    const finalized = await request<{ photo: PhotoRecord }>(
      `/api/transfers/${encodeURIComponent(transferId)}/photos/finalize`,
      {
        method: 'POST',
        signal,
        body: JSON.stringify({ uploadId, totalChunks }),
      },
    );
    onProgress(100);
    return finalized;
  },

  completeTransfer: (transferId: string) =>
    request<{ transfer: TransferRecord }>(`/api/transfers/${encodeURIComponent(transferId)}/complete`, {
      method: 'POST',
    }),

  listTransfers: () => request<{ transfers: TransferRecord[] }>('/api/transfers'),

  updateTransferPermissions: (
    transferId: string,
    payload: { allowDownload?: boolean; allowZipDownload?: boolean },
  ) =>
    request<{ transfer: TransferRecord }>(`/api/transfers/${encodeURIComponent(transferId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  deleteTransfer: (transferId: string) =>
    request<{ ok: boolean }>(`/api/transfers/${encodeURIComponent(transferId)}`, {
      method: 'DELETE',
    }),

  listPhotos: (params?: { transferId?: string; limit?: number; offset?: number }) => {
    const qs = new URLSearchParams();
    if (params?.transferId) qs.set('transferId', params.transferId);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ photos: PhotoRecord[] }>(`/api/photos${suffix}`);
  },

  fetchEncryptedThumb: (photoId: string, signal?: AbortSignal) =>
    request<ArrayBuffer>(`/api/photos/${encodeURIComponent(photoId)}/thumb`, { signal }),

  fetchEncryptedBlob: (photoId: string, downloadIntent = false, signal?: AbortSignal) =>
    request<ArrayBuffer>(
      `/api/photos/${encodeURIComponent(photoId)}/blob${downloadIntent ? '?download=1' : ''}`,
      { signal },
    ),

  markPhotoViewed: (photoId: string, consumeOneTime = false) =>
    request<{ ok: boolean }>(
      `/api/photos/${encodeURIComponent(photoId)}/viewed${consumeOneTime ? '?consume=1' : ''}`,
      { method: 'POST' },
    ),

  togglePhotoFavorite: (photoId: string, favorite?: boolean) =>
    request<{ photoId: string; favorite: boolean }>(
      `/api/photos/${encodeURIComponent(photoId)}/favorite`,
      {
        method: 'PATCH',
        body: JSON.stringify(typeof favorite === 'boolean' ? { favorite } : {}),
      },
    ),

  deletePhoto: (photoId: string) =>
    request<{ ok: boolean }>(`/api/photos/${encodeURIComponent(photoId)}`, { method: 'DELETE' }),

  bulkDeletePhotos: (photoIds: string[]) =>
    request<{ deletedIds: string[] }>('/api/photos/bulk-delete', {
      method: 'POST',
      body: JSON.stringify({ photoIds }),
    }),

  listNotifications: () => request<{ notifications: NotificationRecord[] }>('/api/notifications'),

  markNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read', { method: 'POST' }),

  updateRoomPassword: (password: string | null) =>
    request<UserSnapshot & { hasPassword: boolean }>('/api/room/password', {
      method: 'PATCH',
      body: JSON.stringify({ password }),
    }),

  unlockRoom: (password: string) =>
    request<{ unlocked: boolean }>('/api/room/unlock', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  listMessages: (limit = 100) =>
    request<{ messages: ChatMessageRecord[] }>(`/api/messages?limit=${limit}`),

  sendMessage: (payload: {
    ciphertext: string;
    iv: string;
    replyToPhotoId?: string | null;
  }) =>
    request<{ message: ChatMessageRecord }>('/api/messages', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  markMessagesSeen: () =>
    request<{ seenIds: string[]; seenAt: string | null }>('/api/messages/seen', {
      method: 'POST',
    }),

  deleteMessage: (messageId: string) =>
    request<{ ok: boolean }>(`/api/messages/${encodeURIComponent(messageId)}`, {
      method: 'DELETE',
    }),
};
