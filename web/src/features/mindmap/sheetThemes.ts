import type { Messages } from '../../i18n/zh';
import type { ThemePreset } from '../../themes/presets';
import type {
  MindMapSheet,
  SheetNodeStyleMode,
  SheetThemePresetId,
} from './types';

export interface MindMapThemePresetDef {
  id: Exclude<SheetThemePresetId, 'follow-app' | 'xmind-native'>;
  polarity: 'light' | 'dark';
  canvasBg: string;
  rootFill: string;
  rootStroke: string;
  rootTextColor: string;
  mainFill: string;
  mainBorder: string;
  subFill: string;
  subBorder: string;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  lineColor: string;
  gridDotColor: string;
  palette: readonly string[];
  defaultNodeStyle: SheetNodeStyleMode;
  defaultRainbow: boolean;
}

export interface EffectiveSheetTheme {
  presetId: SheetThemePresetId;
  polarity: 'light' | 'dark';
  canvasBg: string;
  rootFill: string;
  rootStroke: string;
  rootTextColor: string;
  mainFill: string;
  mainBorder: string;
  subFill: string;
  subBorder: string;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  lineColor: string;
  gridDotColor: string;
  palette: readonly string[];
  showGrid: boolean;
  nodeStyle: SheetNodeStyleMode;
  defaultRainbow: boolean;
  hasCustomOverrides: boolean;
  mainFillInherited?: boolean;
  subFillInherited?: boolean;
}

export const MINDMAP_THEME_PRESETS: readonly MindMapThemePresetDef[] = [
  {
    id: 'business-blue',
    polarity: 'light',
    canvasBg: '#FFFFFF',
    rootFill: '#3949AB',
    rootStroke: '#3949AB',
    rootTextColor: '#FFFFFF',
    mainFill: '#F1F5F9',
    mainBorder: '#CBD5E1',
    subFill: '#FFFFFF',
    subBorder: '#E2E8F0',
    textColor: '#0F172A',
    mutedColor: '#64748B',
    accentColor: '#3949AB',
    lineColor: '#1E293B',
    gridDotColor: '#CBD5E1',
    palette: ['#3949AB', '#0284C7', '#0D9488', '#4F46E5', '#2563EB', '#475569'],
    defaultNodeStyle: 'auto',
    defaultRainbow: false,
  },
  {
    id: 'rainbow-cream',
    polarity: 'light',
    canvasBg: '#FAF8F5',
    rootFill: '#EA580C',
    rootStroke: '#EA580C',
    rootTextColor: '#FFFFFF',
    mainFill: '#FFFFFF',
    mainBorder: '#E7E5E4',
    subFill: '#FFFFFF',
    subBorder: '#E7E5E4',
    textColor: '#1C1917',
    mutedColor: '#78716C',
    accentColor: '#EA580C',
    lineColor: '#44403C',
    gridDotColor: '#D6D3D1',
    palette: ['#EA580C', '#0284C7', '#059669', '#7C3AED', '#E11D48', '#D97706'],
    defaultNodeStyle: 'auto',
    defaultRainbow: true,
  },
  {
    id: 'minimal-ink',
    polarity: 'light',
    canvasBg: '#F8FAFC',
    rootFill: '#18181B',
    rootStroke: '#18181B',
    rootTextColor: '#FFFFFF',
    mainFill: '#F1F5F9',
    mainBorder: '#CBD5E1',
    subFill: '#FFFFFF',
    subBorder: '#E2E8F0',
    textColor: '#18181B',
    mutedColor: '#71717A',
    accentColor: '#27272A',
    lineColor: '#3F3F46',
    gridDotColor: '#CBD5E1',
    palette: ['#18181B', '#3F3F46', '#52525B', '#71717A'],
    defaultNodeStyle: 'borderless',
    defaultRainbow: false,
  },
  {
    id: 'forest-paper',
    polarity: 'light',
    canvasBg: '#F4F1EA',
    rootFill: '#15803D',
    rootStroke: '#15803D',
    rootTextColor: '#FFFFFF',
    mainFill: '#EDE8DC',
    mainBorder: '#CFC7B4',
    subFill: '#FBF9F4',
    subBorder: '#DBD4C4',
    textColor: '#1F291E',
    mutedColor: '#66705D',
    accentColor: '#15803D',
    lineColor: '#365314',
    gridDotColor: '#CFC7B4',
    palette: ['#15803D', '#0F766E', '#A16207', '#4D7C0F', '#0369A1', '#7C2D12'],
    defaultNodeStyle: 'auto',
    defaultRainbow: false,
  },
  {
    id: 'midnight-neon',
    polarity: 'dark',
    canvasBg: '#0F172A',
    rootFill: '#3B82F6',
    rootStroke: '#60A5FA',
    rootTextColor: '#FFFFFF',
    mainFill: '#1E293B',
    mainBorder: '#334155',
    subFill: '#111C31',
    subBorder: '#26354C',
    textColor: '#F1F5F9',
    mutedColor: '#94A3B8',
    accentColor: '#38BDF8',
    lineColor: '#94A3B8',
    gridDotColor: '#334155',
    palette: ['#38BDF8', '#A78BFA', '#34D399', '#FBBF24', '#FB7185', '#22D3EE'],
    defaultNodeStyle: 'auto',
    defaultRainbow: true,
  },
  {
    id: 'oled-mono',
    polarity: 'dark',
    canvasBg: '#000000',
    rootFill: '#2563EB',
    rootStroke: '#3B82F6',
    rootTextColor: '#FFFFFF',
    mainFill: '#0F0F12',
    mainBorder: '#27272A',
    subFill: '#09090B',
    subBorder: '#27272A',
    textColor: '#F4F4F5',
    mutedColor: '#A1A1AA',
    accentColor: '#60A5FA',
    lineColor: '#D4D4D8',
    gridDotColor: '#27272A',
    palette: ['#60A5FA', '#A1A1AA', '#34D399', '#FBBF24', '#F472B6', '#93C5FD'],
    defaultNodeStyle: 'auto',
    defaultRainbow: false,
  },
] as const;

export const CANVAS_BG_SWATCHES = [
  '#FFFFFF',
  '#FAF8F5',
  '#F4F1EA',
  '#F1F5F9',
  '#ECFDF5',
  '#0F172A',
  '#18181B',
  '#000000',
] as const;

export const ROOT_FILL_SWATCHES = [
  '#3949AB',
  '#2563EB',
  '#0D9488',
  '#15803D',
  '#EA580C',
  '#E11D48',
  '#7C3AED',
  '#18181B',
] as const;

export const LINE_COLOR_SWATCHES = [
  '#141414',
  '#334155',
  '#3949AB',
  '#0284C7',
  '#15803D',
  '#EA580C',
  '#94A3B8',
  '#E4E4E7',
] as const;

const FALLBACK_LIGHT_PALETTE = [
  '#0284C7',
  '#7C3AED',
  '#059669',
  '#D97706',
  '#E11D48',
  '#0891B2',
  '#4F46E5',
  '#EA580C',
] as const;

const FALLBACK_DARK_PALETTE = [
  '#38BDF8',
  '#A78BFA',
  '#34D399',
  '#FBBF24',
  '#FB7185',
  '#22D3EE',
  '#818CF8',
  '#FB923C',
] as const;

export function getMapThemePresetLabel(
  id: SheetThemePresetId,
  mw: Messages['mindmapWorkspace']
): string {
  switch (id) {
    case 'follow-app':
      return mw.mapThemeFollowApp;
    case 'xmind-native':
      return mw.mapThemeXMindNative;
    case 'business-blue':
      return mw.mapThemeBusinessBlue;
    case 'rainbow-cream':
      return mw.mapThemeRainbowCream;
    case 'minimal-ink':
      return mw.mapThemeMinimalInk;
    case 'forest-paper':
      return mw.mapThemeForestPaper;
    case 'midnight-neon':
      return mw.mapThemeMidnightNeon;
    case 'oled-mono':
      return mw.mapThemeOledMono;
  }
}

export function normalizeXMindColor(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const s = raw.trim();
  if (!s) return undefined;
  const lower = s.toLowerCase();
  if (lower === 'inherited' || lower === 'none' || lower === 'transparent') return undefined;
  if (/^#[0-9a-f]{3}$/i.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toUpperCase();
  }
  if (/^#[0-9a-f]{6}$/i.test(s)) {
    return s.toUpperCase();
  }
  if (/^#[0-9a-f]{8}$/i.test(s)) {
    const rgb = s.slice(0, 7).toUpperCase();
    const alpha = s.slice(7, 9).toLowerCase();
    if (alpha === 'ff') return rgb;
    if (alpha === '00') return undefined;
    return `${rgb}${alpha.toUpperCase()}`;
  }
  return undefined;
}

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = normalizeXMindColor(hex);
  if (!clean) return null;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return null;
  return [r, g, b];
}

export function isDarkColor(hex: string): boolean {
  const rgb = hexToRgb(hex);
  if (!rgb) return false;
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum < 0.45;
}

export function contrastTextFor(bgHex: string): '#FFFFFF' | '#141414' {
  return isDarkColor(bgHex) ? '#FFFFFF' : '#141414';
}

/**
 * Alpha-blends a foreground hex color over a background hex color, returning a solid #RRGGBB.
 */
export function mixHexColors(fgHex: string, bgHex: string, alpha: number): string {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  if (!fg || !bg) return fgHex;
  const a = Math.max(0, Math.min(1, alpha));
  const r = Math.round(fg[0] * a + bg[0] * (1 - a));
  const g = Math.round(fg[1] * a + bg[1] * (1 - a));
  const b = Math.round(fg[2] * a + bg[2] * (1 - a));
  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function getThemeSectionProps(
  sheet: MindMapSheet,
  section: string
): Record<string, string> | null {
  const theme = sheet.xmindRaw?.theme;
  if (!theme || typeof theme !== 'object') return null;
  const sec = (theme as Record<string, unknown>)[section];
  if (!sec || typeof sec !== 'object') return null;
  const props = (sec as Record<string, unknown>).properties;
  if (!props || typeof props !== 'object') return null;
  return props as Record<string, string>;
}

export function hasXMindNativeTheme(sheet: MindMapSheet): boolean {
  const theme = sheet.xmindRaw?.theme;
  return Boolean(theme && typeof theme === 'object' && Object.keys(theme).length > 0);
}

export function resolveXMindNativePreviewTheme(sheet: MindMapSheet): EffectiveSheetTheme {
  const mapProps = getThemeSectionProps(sheet, 'map');
  const centralProps = getThemeSectionProps(sheet, 'centralTopic');
  const mainProps = getThemeSectionProps(sheet, 'mainTopic');
  const subProps = getThemeSectionProps(sheet, 'subTopic');

  const canvasBg = normalizeXMindColor(mapProps?.['svg:fill']) ?? '#FFFFFF';
  const polarity: 'light' | 'dark' = isDarkColor(canvasBg) ? 'dark' : 'light';
  const rootFill = normalizeXMindColor(centralProps?.['svg:fill']) ?? '#3949AB';
  const rootStroke = normalizeXMindColor(centralProps?.['border-line-color']) ?? rootFill;
  const rootTextColor =
    normalizeXMindColor(centralProps?.['fo:color']) ?? contrastTextFor(rootFill);
  const lineColor =
    normalizeXMindColor(centralProps?.['line-color']) ??
    normalizeXMindColor(mainProps?.['line-color']) ??
    contrastTextFor(canvasBg);
  const textColor =
    normalizeXMindColor(mainProps?.['fo:color']) ?? contrastTextFor(canvasBg);
  const mainFill =
    normalizeXMindColor(mainProps?.['svg:fill']) ??
    (polarity === 'dark' ? '#1E293B' : '#F1F5F9');
  const subFill =
    normalizeXMindColor(subProps?.['svg:fill']) ??
    (polarity === 'dark' ? '#111827' : '#F8FAFC');
  const mainBorder =
    normalizeXMindColor(mainProps?.['border-line-color']) ??
    (polarity === 'dark' ? '#334155' : '#CBD5E1');
  const subBorder =
    normalizeXMindColor(subProps?.['border-line-color']) ??
    (polarity === 'dark' ? '#273244' : '#E2E8F0');

  let palette: readonly string[] =
    polarity === 'dark' ? FALLBACK_DARK_PALETTE : FALLBACK_LIGHT_PALETTE;
  const hasMultiLineColors = Boolean(mapProps?.['multi-line-colors']?.trim());
  if (hasMultiLineColors) {
    const rawMulti = mapProps!['multi-line-colors']
      .trim()
      .split(/\s+/)
      .map((c) => normalizeXMindColor(c))
      .filter((c): c is string => Boolean(c));
    if (rawMulti.length > 0) {
      palette = rawMulti;
    }
  } else if (mapProps?.['color-list']) {
    const rawList = mapProps['color-list']
      .trim()
      .split(/\s+/)
      .map((c) => normalizeXMindColor(c))
      .filter((c): c is string => Boolean(c));
    if (rawList.length > 0) {
      const nonBg = rawList.filter((c) => c.slice(0, 7) !== canvasBg.slice(0, 7));
      palette = nonBg.length > 0 ? nonBg : rawList;
    }
  }

  const mainFillInherited =
    mainProps?.['fill-pattern'] === 'solid' &&
    (!mainProps?.['svg:fill'] || mainProps['svg:fill'].toLowerCase() === 'inherited');
  const subFillInherited =
    subProps?.['fill-pattern'] === 'solid' &&
    (!subProps?.['svg:fill'] || subProps['svg:fill'].toLowerCase() === 'inherited');

  return {
    presetId: 'xmind-native',
    polarity,
    canvasBg,
    rootFill,
    rootStroke,
    rootTextColor,
    mainFill,
    mainBorder,
    subFill,
    subBorder,
    textColor,
    mutedColor: polarity === 'dark' ? '#94A3B8' : '#64748B',
    accentColor: rootFill,
    lineColor,
    gridDotColor: polarity === 'dark' ? '#334155' : '#CBD5E1',
    palette,
    showGrid: true,
    nodeStyle: 'auto',
    defaultRainbow: hasMultiLineColors || palette.length > 2,
    hasCustomOverrides: false,
    mainFillInherited,
    subFillInherited,
  };
}

export function resolveFollowAppTheme(appPreset: ThemePreset): EffectiveSheetTheme {
  const { colors, polarity } = appPreset;
  return {
    presetId: 'follow-app',
    polarity,
    canvasBg: colors.bg,
    rootFill: colors.accent,
    rootStroke: colors.accent,
    rootTextColor: '#FFFFFF',
    mainFill: colors.elevated,
    mainBorder: colors.border,
    subFill: colors.sidebar,
    subBorder: colors.border,
    textColor: colors.text,
    mutedColor: colors.muted,
    accentColor: colors.accent,
    lineColor: colors.text,
    gridDotColor: colors.border,
    palette: polarity === 'dark' ? FALLBACK_DARK_PALETTE : FALLBACK_LIGHT_PALETTE,
    showGrid: true,
    nodeStyle: 'auto',
    defaultRainbow: true,
    hasCustomOverrides: false,
  };
}

export function getPresetBaseTheme(
  presetId: Exclude<SheetThemePresetId, 'follow-app' | 'xmind-native'>
): EffectiveSheetTheme {
  const def =
    MINDMAP_THEME_PRESETS.find((p) => p.id === presetId) ?? MINDMAP_THEME_PRESETS[0];
  return {
    presetId: def.id,
    polarity: def.polarity,
    canvasBg: def.canvasBg,
    rootFill: def.rootFill,
    rootStroke: def.rootStroke,
    rootTextColor: def.rootTextColor,
    mainFill: def.mainFill,
    mainBorder: def.mainBorder,
    subFill: def.subFill,
    subBorder: def.subBorder,
    textColor: def.textColor,
    mutedColor: def.mutedColor,
    accentColor: def.accentColor,
    lineColor: def.lineColor,
    gridDotColor: def.gridDotColor,
    palette: def.palette,
    showGrid: true,
    nodeStyle: def.defaultNodeStyle,
    defaultRainbow: def.defaultRainbow,
    hasCustomOverrides: false,
  };
}

export function resolveEffectiveSheetTheme(
  sheet: MindMapSheet,
  appPreset: ThemePreset
): EffectiveSheetTheme {
  const requested = sheet.theme?.preset;
  const presetId: SheetThemePresetId =
    requested && (requested !== 'xmind-native' || hasXMindNativeTheme(sheet))
      ? requested
      : hasXMindNativeTheme(sheet)
        ? 'xmind-native'
        : 'follow-app';

  const base: EffectiveSheetTheme =
    presetId === 'follow-app'
      ? resolveFollowAppTheme(appPreset)
      : presetId === 'xmind-native'
        ? resolveXMindNativePreviewTheme(sheet)
        : getPresetBaseTheme(presetId);

  const overrides = sheet.theme;
  if (!overrides) return base;

  const customBg = normalizeXMindColor(overrides.canvasBg);
  const customRoot = normalizeXMindColor(overrides.rootFill);
  const customLine = normalizeXMindColor(overrides.lineColor);
  const customNodeStyle =
    overrides.nodeStyle && overrides.nodeStyle !== 'auto' ? overrides.nodeStyle : undefined;
  const customPalette =
    overrides.palette && overrides.palette.length > 0 ? overrides.palette : undefined;

  let canvasBg = base.canvasBg;
  let polarity = base.polarity;
  let textColor = base.textColor;
  let mutedColor = base.mutedColor;
  let mainFill = base.mainFill;
  let mainBorder = base.mainBorder;
  let subFill = base.subFill;
  let subBorder = base.subBorder;
  let gridDotColor = base.gridDotColor;
  let lineColor = base.lineColor;

  if (customBg) {
    canvasBg = customBg;
    const nextPolarity: 'light' | 'dark' = isDarkColor(customBg) ? 'dark' : 'light';
    if (nextPolarity !== base.polarity) {
      polarity = nextPolarity;
      textColor = nextPolarity === 'dark' ? '#F1F5F9' : '#141414';
      mutedColor = nextPolarity === 'dark' ? '#94A3B8' : '#64748B';
      mainFill = nextPolarity === 'dark' ? '#1E293B' : '#F1F5F9';
      mainBorder = nextPolarity === 'dark' ? '#334155' : '#CBD5E1';
      subFill = nextPolarity === 'dark' ? '#111827' : '#FFFFFF';
      subBorder = nextPolarity === 'dark' ? '#273244' : '#E2E8F0';
      gridDotColor = nextPolarity === 'dark' ? '#334155' : '#CBD5E1';
      if (!customLine) {
        lineColor = nextPolarity === 'dark' ? '#CBD5E1' : '#1E293B';
      }
    }
  }

  let rootFill = base.rootFill;
  let rootStroke = base.rootStroke;
  let rootTextColor = base.rootTextColor;
  let accentColor = base.accentColor;
  if (customRoot) {
    rootFill = customRoot;
    rootStroke = customRoot;
    rootTextColor = contrastTextFor(customRoot);
    accentColor = customRoot;
  }

  if (customLine) {
    lineColor = customLine;
  }

  const hasCustomOverrides = Boolean(
    customBg || customRoot || customLine || customNodeStyle || customPalette
  );

  return {
    presetId,
    polarity,
    canvasBg,
    rootFill,
    rootStroke,
    rootTextColor,
    mainFill,
    mainBorder,
    subFill,
    subBorder,
    textColor,
    mutedColor,
    accentColor,
    lineColor,
    gridDotColor,
    palette: customPalette ?? base.palette,
    showGrid: overrides.showGrid ?? true,
    nodeStyle: customNodeStyle ?? base.nodeStyle,
    defaultRainbow: base.defaultRainbow,
    hasCustomOverrides,
    mainFillInherited: base.mainFillInherited,
    subFillInherited: base.subFillInherited,
  };
}
