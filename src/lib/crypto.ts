/**
 * End-to-End Encryption (Web Crypto API) for OnlyUs
 * - Identity keys: ECDH P-256 keypair per user
 * - Device persistence: CryptoKey & device session token stored in IndexedDB
 * - Room key: Random AES-256-GCM 256-bit key wrapped via ECDH P-256 shared secret
 * - Photo encryption: AES-256-GCM with fresh 96-bit random IV per file & per thumbnail
 */

const IDB_NAME = 'onlyus_keystore_v1';
const IDB_STORE = 'keys';

function openKeyStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(tx.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openKeyStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function generateDeviceIdentity(): Promise<{
  publicKeyJwk: string;
  privateKey: CryptoKey;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits', 'deriveKey'],
  );

  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);

  // Re-import private key as non-extractable for device runtime use
  const runtimePrivate = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits', 'deriveKey'],
  );

  return {
    publicKeyJwk: JSON.stringify(publicJwk),
    privateKey: runtimePrivate,
  };
}

export async function storeDeviceToken(token: string): Promise<void> {
  await idbSet('device_session_token', token);
}

export async function getStoredDeviceToken(): Promise<string | null> {
  try {
    const token = await idbGet<string>('device_session_token');
    return token ?? null;
  } catch {
    return null;
  }
}

export async function storePrivateKeyForUser(userId: string, privateKey: CryptoKey): Promise<void> {
  await idbSet(`ecdh:${userId}`, privateKey);
}

export async function getStoredPrivateKey(userId: string): Promise<CryptoKey | null> {
  const key = await idbGet<CryptoKey>(`ecdh:${userId}`);
  return key ?? null;
}

export async function storeRoomKey(roomId: string, roomKey: CryptoKey): Promise<void> {
  await idbSet(`room_key:${roomId}`, roomKey);
}

export async function getStoredRoomKey(roomId: string): Promise<CryptoKey | null> {
  const key = await idbGet<CryptoKey>(`room_key:${roomId}`);
  return key ?? null;
}

export interface PendingInviteData {
  roomId: string;
  code: string;
  qrDataUrl: string;
  expiresAt: string;
}

export async function storePendingInvite(invite: PendingInviteData | null): Promise<void> {
  await idbSet('pending_invite', invite);
}

export async function getPendingInvite(): Promise<PendingInviteData | null> {
  try {
    const data = await idbGet<PendingInviteData | null>('pending_invite');
    return data ?? null;
  } catch {
    return null;
  }
}

async function deriveSharedAesKey(
  myPrivateKey: CryptoKey,
  peerPublicKeyJwkStr: string,
): Promise<CryptoKey> {
  const peerJwk = JSON.parse(peerPublicKeyJwkStr) as JsonWebKey;
  const peerPub = await crypto.subtle.importKey(
    'jwk',
    peerJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  return crypto.subtle.deriveKey(
    { name: 'ECDH', public: peerPub },
    myPrivateKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function createWrappedRoomKeysForPairing(
  myPrivateKey: CryptoKey,
  myPublicKeyJwk: string,
  partnerPublicKeyJwk: string,
): Promise<{
  roomKey: CryptoKey;
  wrappedRoomKeyForSelf: string;
  wrappedRoomKeyForPartner: string;
}> {
  const rawRoomBytes = crypto.getRandomValues(new Uint8Array(32));
  const roomKey = await crypto.subtle.importKey(
    'raw',
    rawRoomBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );

  const selfShared = await deriveSharedAesKey(myPrivateKey, myPublicKeyJwk);
  const ivSelf = crypto.getRandomValues(new Uint8Array(12));
  const ctSelf = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivSelf }, selfShared, rawRoomBytes),
  );

  const partnerShared = await deriveSharedAesKey(myPrivateKey, partnerPublicKeyJwk);
  const ivPartner = crypto.getRandomValues(new Uint8Array(12));
  const ctPartner = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivPartner }, partnerShared, rawRoomBytes),
  );

  return {
    roomKey,
    wrappedRoomKeyForSelf: JSON.stringify({ iv: toBase64(ivSelf), ct: toBase64(ctSelf) }),
    wrappedRoomKeyForPartner: JSON.stringify({ iv: toBase64(ivPartner), ct: toBase64(ctPartner) }),
  };
}

export async function unwrapRoomKey(
  myPrivateKey: CryptoKey,
  senderPublicKeyJwk: string,
  wrappedRoomKeyJson: string,
): Promise<CryptoKey> {
  const shared = await deriveSharedAesKey(myPrivateKey, senderPublicKeyJwk);
  const parsed = JSON.parse(wrappedRoomKeyJson) as { iv: string; ct: string };
  const rawRoomBytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(parsed.iv) },
    shared,
    fromBase64(parsed.ct),
  );
  return crypto.subtle.importKey(
    'raw',
    rawRoomBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptBytesWithRoomKey(
  roomKey: CryptoKey,
  plainBytes: ArrayBuffer | Uint8Array,
): Promise<{ ciphertext: Uint8Array; ivB64: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const input =
    plainBytes instanceof Uint8Array
      ? new Uint8Array(plainBytes).buffer
      : plainBytes;
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, roomKey, input);
  return {
    ciphertext: new Uint8Array(encrypted),
    ivB64: toBase64(iv),
  };
}

export async function decryptBytesWithRoomKey(
  roomKey: CryptoKey,
  cipherBytes: ArrayBuffer,
  ivB64: string,
): Promise<ArrayBuffer> {
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(ivB64) },
    roomKey,
    cipherBytes,
  );
}

export async function encryptTextWithRoomKey(
  roomKey: CryptoKey,
  plaintext: string,
): Promise<{ ciphertextB64: string; ivB64: string }> {
  const plainBytes = new TextEncoder().encode(plaintext);
  const { ciphertext, ivB64 } = await encryptBytesWithRoomKey(roomKey, plainBytes);
  return {
    ciphertextB64: toBase64(ciphertext),
    ivB64,
  };
}

export async function decryptTextWithRoomKey(
  roomKey: CryptoKey,
  ciphertextB64: string,
  ivB64: string,
): Promise<string> {
  const cipherBytes = fromBase64(ciphertextB64);
  const plainBuf = await decryptBytesWithRoomKey(roomKey, cipherBytes.buffer, ivB64);
  return new TextDecoder().decode(plainBuf);
}

/**
 * Generates an optional thumbnail (<= 480px) and reads natural dimensions.
 * Never alters original file bytes unless user explicitly enables compression.
 */
export async function preparePhotoForUpload(
  file: File,
  compressOriginal: boolean,
): Promise<{
  uploadBlob: Blob;
  uploadMime: string;
  thumbBlob: Blob | null;
  width: number | null;
  height: number | null;
}> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode unavailable'));
      el.src = url;
    });

    const width = img.naturalWidth || null;
    const height = img.naturalHeight || null;

    // Generate compact WebP/JPEG thumbnail for fast grid rendering
    let thumbBlob: Blob | null = null;
    if (width && height) {
      const maxThumb = 480;
      const scale = Math.min(1, maxThumb / Math.max(width, height));
      const tw = Math.max(1, Math.round(width * scale));
      const th = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = tw;
      canvas.height = th;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, tw, th);
        thumbBlob = await new Promise<Blob | null>((res) =>
          canvas.toBlob((b) => res(b), 'image/jpeg', 0.78),
        );
      }
    }

    let uploadBlob: Blob = file;
    let uploadMime = file.type || 'image/jpeg';

    if (compressOriginal && width && height) {
      const maxDim = 2048;
      const scale = Math.min(1, maxDim / Math.max(width, height));
      const cw = Math.max(1, Math.round(width * scale));
      const ch = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, cw, ch);
        const compressed = await new Promise<Blob | null>((res) =>
          canvas.toBlob((b) => res(b), 'image/jpeg', 0.86),
        );
        if (compressed && compressed.size < file.size) {
          uploadBlob = compressed;
          uploadMime = 'image/jpeg';
        }
      }
    }

    return { uploadBlob, uploadMime, thumbBlob, width, height };
  } catch {
    // Fallback for HEIC or formats browser cannot decode directly in canvas
    return {
      uploadBlob: file,
      uploadMime: file.type || 'image/heic',
      thumbBlob: null,
      width: null,
      height: null,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function packEncryptedPhotoFrame(
  metadata: Record<string, unknown>,
  thumbCipher: Uint8Array | null,
  photoCipher: Uint8Array,
): Uint8Array {
  const metaBytes = new TextEncoder().encode(JSON.stringify(metadata));
  const thumbLen = thumbCipher ? thumbCipher.byteLength : 0;
  const totalLen = 4 + metaBytes.byteLength + 4 + thumbLen + photoCipher.byteLength;

  const out = new Uint8Array(totalLen);
  const view = new DataView(out.buffer);
  view.setUint32(0, metaBytes.byteLength, false);
  out.set(metaBytes, 4);
  view.setUint32(4 + metaBytes.byteLength, thumbLen, false);
  if (thumbCipher && thumbLen > 0) {
    out.set(thumbCipher, 8 + metaBytes.byteLength);
  }
  out.set(photoCipher, 8 + metaBytes.byteLength + thumbLen);
  return out;
}
