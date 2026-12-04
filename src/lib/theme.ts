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
    subtitle: 'Translucent optical crystal with specular depth',
    isDark: false,
    isGlass: true,
    metaThemeColor: '#EDF3FB',
    previewBg: 'linear-gradient(135deg, #DCEAFE 0%, #F7E8F3 52%, #DEF3F7 100%)',
    previewCard: 'rgba(255, 255, 255, 0.76)',
    previewAccent: '#D12B5B',
    previewInk: '#0F172A',
  },
  {
    id: 'midnight-glass',
    label: 'Midnight Glass',
    subtitle: 'Smoked obsidian crystal with twilight glow',
    isDark: true,
    isGlass: true,
    metaThemeColor: '#060812',
    previewBg: 'linear-gradient(135deg, #091026 0%, #150F24 55%, #091522 100%)',
    previewCard: 'rgba(26, 32, 54, 0.72)',
    previewAccent: '#FF5E84',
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
    previewAccent: '#B83B52',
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
    previewAccent: '#F4607E',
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
