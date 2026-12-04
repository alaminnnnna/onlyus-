export interface CameraPreferences {
  hqEnhance: boolean;
  instantLiveSend: boolean;
  livePhotoMotion: boolean;
}

export const CAMERA_PREFS_STORAGE_KEY = 'onlyus_camera_prefs';

export const DEFAULT_CAMERA_PREFERENCES: CameraPreferences = {
  hqEnhance: true,
  instantLiveSend: true,
  livePhotoMotion: true,
};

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
