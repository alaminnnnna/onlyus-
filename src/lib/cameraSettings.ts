export type CameraAspectRatio = 'full' | '4:3' | '16:9' | '1:1';
export type CameraTimerSeconds = 0 | 3 | 10;

export interface CameraPreferences {
  hqEnhance: boolean;
  instantLiveSend: boolean;
  livePhotoMotion: boolean;
  aspectRatio: CameraAspectRatio;
  showGrid: boolean;
  timerSeconds: CameraTimerSeconds;
}

export const CAMERA_PREFS_STORAGE_KEY = 'onlyus_camera_prefs';

export const DEFAULT_CAMERA_PREFERENCES: CameraPreferences = {
  hqEnhance: true,
  instantLiveSend: true,
  livePhotoMotion: true,
  aspectRatio: 'full',
  showGrid: false,
  timerSeconds: 0,
};

function normalizeAspectRatio(value: unknown): CameraAspectRatio {
  if (value === '4:3' || value === '16:9' || value === '1:1' || value === 'full') return value;
  return DEFAULT_CAMERA_PREFERENCES.aspectRatio;
}

function normalizeTimerSeconds(value: unknown): CameraTimerSeconds {
  if (value === 3 || value === 10 || value === 0) return value;
  return DEFAULT_CAMERA_PREFERENCES.timerSeconds;
}

export function resolveCameraPreferences(rawJson?: string | null): CameraPreferences {
  if (!rawJson) return { ...DEFAULT_CAMERA_PREFERENCES };
  try {
    const parsed = JSON.parse(rawJson) as Partial<CameraPreferences>;
    return {
      hqEnhance:
        typeof parsed.hqEnhance === 'boolean'
          ? parsed.hqEnhance
          : DEFAULT_CAMERA_PREFERENCES.hqEnhance,
      instantLiveSend:
        typeof parsed.instantLiveSend === 'boolean'
          ? parsed.instantLiveSend
          : DEFAULT_CAMERA_PREFERENCES.instantLiveSend,
      livePhotoMotion:
        typeof parsed.livePhotoMotion === 'boolean'
          ? parsed.livePhotoMotion
          : DEFAULT_CAMERA_PREFERENCES.livePhotoMotion,
      aspectRatio: normalizeAspectRatio(parsed.aspectRatio),
      showGrid:
        typeof parsed.showGrid === 'boolean'
          ? parsed.showGrid
          : DEFAULT_CAMERA_PREFERENCES.showGrid,
      timerSeconds: normalizeTimerSeconds(parsed.timerSeconds),
    };
  } catch {
    return { ...DEFAULT_CAMERA_PREFERENCES };
  }
}

export function readCameraPreferences(): CameraPreferences {
  try {
    return resolveCameraPreferences(window.localStorage.getItem(CAMERA_PREFS_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_CAMERA_PREFERENCES };
  }
}

export function writeCameraPreferences(prefs: CameraPreferences): void {
  try {
    window.localStorage.setItem(CAMERA_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or private browsing errors
  }
}
