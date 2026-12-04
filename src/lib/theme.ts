export type AppThemeId =
  | 'liquid-glass'
  | 'midnight-glass'
  | 'light'
  | 'dark'
  | 'rose-quartz'
  | 'sage-mist';

export interface ThemeMeta {
  id: AppThemeId;
  label: string;
  subtitle: string;
  isDark: boolean;
  isGlass: boolean;
  metaThemeColor: string;
  previewBg: string;
  previewCard: string;
  previewAccent: string;
  previewInk: string;
}

export const THEME_PRESETS: ThemeMeta[] = [
  {
    id: 'liquid-glass',
    label: 'Liquid Glass',
    subtitle: 'Architectural frosted crystal with neutral specular depth',
    isDark: false,
    isGlass: true,
    metaThemeColor: '#F1F5F9',
    previewBg: 'linear-gradient(135deg, #E2E8F0 0%, #F1F5F9 52%, #E0E7FF 100%)',
    previewCard: 'rgba(255, 255, 255, 0.84)',
    previewAccent: '#0F172A',
    previewInk: '#0F172A',
  },
  {
    id: 'midnight-glass',
    label: 'Midnight Glass',
    subtitle: 'Smoked obsidian crystal with twilight slate depth',
    isDark: true,
    isGlass: true,
    metaThemeColor: '#070A11',
    previewBg: 'linear-gradient(135deg, #090D18 0%, #111827 55%, #0B111E 100%)',
    previewCard: 'rgba(24, 30, 46, 0.78)',
    previewAccent: '#F8FAFC',
    previewInk: '#F8FAFC',
  },
  {
    id: 'light',
    label: 'Daylight Paper',
    subtitle: 'Warm minimalist cotton paper',
    isDark: false,
    isGlass: false,
    metaThemeColor: '#FAF9F7',
    previewBg: '#FAF9F7',
    previewCard: '#FFFFFF',
    previewAccent: '#161413',
    previewInk: '#161413',
  },
  {
    id: 'dark',
    label: 'Obsidian Dark',
    subtitle: 'Crisp low-light charcoal matte',
    isDark: true,
    isGlass: false,
    metaThemeColor: '#09090B',
    previewBg: '#09090B',
    previewCard: '#141419',
    previewAccent: '#F5F5F7',
    previewInk: '#F5F5F7',
  },
  {
    id: 'rose-quartz',
    label: 'Rose Quartz',
    subtitle: 'Soft blush silk and berry ink',
    isDark: false,
    isGlass: false,
    metaThemeColor: '#FDF4F6',
    previewBg: 'linear-gradient(135deg, #FDF4F6 0%, #F8E7ED 100%)',
    previewCard: '#FFFFFF',
    previewAccent: '#B32652',
    previewInk: '#231118',
  },
  {
    id: 'sage-mist',
    label: 'Matcha Sage',
    subtitle: 'Calm eucalyptus mist and forest green',
    isDark: false,
    isGlass: false,
    metaThemeColor: '#F2F6F2',
    previewBg: 'linear-gradient(135deg, #F2F6F2 0%, #E5EFE7 100%)',
    previewCard: '#FCFDFC',
    previewAccent: '#276749',
    previewInk: '#132019',
  },
];

export const THEME_PRESET_STORAGE_KEY = 'onlyus_theme_preset';
export const LEGACY_THEME_STORAGE_KEY = 'onlyus_theme';

export function isValidAppThemeId(value: string | null | undefined): value is AppThemeId {
  return THEME_PRESETS.some((preset) => preset.id === value);
}

export function resolveInitialTheme(
  presetStored?: string | null,
  legacyStored?: string | null,
): AppThemeId {
  if (isValidAppThemeId(presetStored)) {
    return presetStored;
  }
  if (legacyStored === 'dark') {
    return 'dark';
  }
  return 'light';
}

export function getThemeMeta(themeId: AppThemeId): ThemeMeta {
  return THEME_PRESETS.find((t) => t.id === themeId) ?? THEME_PRESETS[2];
}
