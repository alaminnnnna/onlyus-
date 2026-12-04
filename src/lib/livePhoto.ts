const MAGIC_BYTES = [0x4f, 0x4c, 0x56, 0x31]; // 'OLV1'
const MAX_TRAILER_BYTES = 4 * 1024 * 1024;

export interface UnpackedLivePhoto {
  stillBytes: Uint8Array;
  motionFrames: string[] | null;
}

/**
 * Appends a compact UTF-8 motion frame sequence trailer after the full-res still bytes
 * prior to AES-GCM encryption so Live Photos remain 100% E2EE without breaking JPEG headers.
 */
export function packLivePhotoContainer(
  stillBytes: Uint8Array,
  motionFrames?: string[] | null,
): Uint8Array {
  const validFrames = (motionFrames ?? []).filter(
    (f) => typeof f === 'string' && f.startsWith('data:image/'),
  );
  if (validFrames.length < 2) {
    return stillBytes;
  }

  const payloadBytes = new TextEncoder().encode(JSON.stringify({ frames: validFrames }));
  const totalLen = stillBytes.length + payloadBytes.length + 8;
  const out = new Uint8Array(totalLen);
  out.set(stillBytes, 0);
  out.set(payloadBytes, stillBytes.length);

  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(stillBytes.length + payloadBytes.length, payloadBytes.length, false);
  out[totalLen - 4] = MAGIC_BYTES[0];
  out[totalLen - 3] = MAGIC_BYTES[1];
  out[totalLen - 2] = MAGIC_BYTES[2];
  out[totalLen - 1] = MAGIC_BYTES[3];
  return out;
}

export function unpackLivePhotoContainer(raw: ArrayBuffer | Uint8Array): UnpackedLivePhoto {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (bytes.length < 12) {
    return { stillBytes: bytes, motionFrames: null };
  }

  const n = bytes.length;
  const hasMagic =
    bytes[n - 4] === MAGIC_BYTES[0] &&
    bytes[n - 3] === MAGIC_BYTES[1] &&
    bytes[n - 2] === MAGIC_BYTES[2] &&
    bytes[n - 1] === MAGIC_BYTES[3];

  if (!hasMagic) {
    return { stillBytes: bytes, motionFrames: null };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trailerLen = view.getUint32(n - 8, false);
  if (trailerLen <= 2 || trailerLen > MAX_TRAILER_BYTES || trailerLen + 8 >= n) {
    return { stillBytes: bytes, motionFrames: null };
  }

  const trailerStart = n - 8 - trailerLen;
  try {
    const jsonText = new TextDecoder().decode(bytes.subarray(trailerStart, n - 8));
    const parsed = JSON.parse(jsonText) as { frames?: unknown };
    const frames = Array.isArray(parsed.frames)
      ? parsed.frames.filter((f): f is string => typeof f === 'string' && f.startsWith('data:image/'))
      : [];

    if (frames.length < 2) {
      return { stillBytes: bytes.subarray(0, trailerStart), motionFrames: null };
    }
    return {
      stillBytes: bytes.subarray(0, trailerStart),
      motionFrames: frames,
    };
  } catch {
    return { stillBytes: bytes, motionFrames: null };
  }
}
