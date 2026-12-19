export type LightPresetId = 'snow-minimal' | 'paper-warm' | 'mint-mist';
export type DarkPresetId =
  | 'midnight-slate'
  | 'tokyo-night'
  | 'catppuccin-mocha'
  | 'forest-noir'
  | 'nord-frost'
  | 'oled-black';
export type ThemePresetId = LightPresetId | DarkPresetId;

export interface ThemeColors {
  bg: string;
  sidebar: string;
  rail: string;
  elevated: string;
  border: string;
  text: string;
  muted: string;
  accent: string;
  accentHover: string;
  code: string;
}

export interface ThemeSyntax {
  keyword: string;
  string: string;
  number: string;
  comment: string;
  func: string;
  type: string;
  operator: string;
  monospace: string;
  selection: string;
  activeLine: string;
  markBg: string;
  markText: string;
}

export interface ThemePreset {
  id: ThemePresetId;
  name: string;
  tagline: string;
  polarity: 'light' | 'dark';
  colors: ThemeColors;
  syntax: ThemeSyntax;
}

export const THEME_PRESETS: ThemePreset[] = [
  // ---- Light Presets (3) ----
  {
    id: 'snow-minimal',
    name: '极简晴雪',
    tagline: '清爽纯白，专注纯粹写作',
    polarity: 'light',
    colors: {
      bg: '#ffffff',
      sidebar: '#f8fafc',
      rail: '#ffffff',
      elevated: '#f1f5f9',
      border: '#e2e8f0',
      text: '#0f172a',
      muted: '#64748b',
      accent: '#2563eb',
      accentHover: '#1d4ed8',
      code: '#f8fafc',
    },
    syntax: {
      keyword: '#7c3aed',
      string: '#15803d',
      number: '#c2410c',
      comment: '#64748b',
      func: '#1d4ed8',
      type: '#0f766e',
      operator: '#475569',
      monospace: '#0f172a',
      selection: '#dbeafe',
      activeLine: 'rgba(241, 245, 249, 0.72)',
      markBg: 'rgba(253, 224, 71, 0.55)',
      markText: '#0f172a',
    },
  },
  {
    id: 'paper-warm',
    name: '暖纸书卷',
    tagline: '温润米纸，久读不刺眼',
    polarity: 'light',
    colors: {
      bg: '#faf6ef',
      sidebar: '#f2ebe0',
      rail: '#eee6d8',
      elevated: '#e8decb',
      border: '#dfd3bf',
      text: '#362c22',
      muted: '#7a6b58',
      accent: '#c26d3a',
      accentHover: '#a8592b',
      code: '#f3ece0',
    },
    syntax: {
      keyword: '#9b3d5c',
      string: '#5a7a3a',
      number: '#b35c1e',
      comment: '#8c7d6b',
      func: '#2f6f8f',
      type: '#8c6239',
      operator: '#6b5c4d',
      monospace: '#362c22',
      selection: '#ead8bd',
      activeLine: 'rgba(232, 222, 203, 0.55)',
      markBg: 'rgba(217, 155, 67, 0.35)',
      markText: '#2c2219',
    },
  },
  {
    id: 'mint-mist',
    name: '清风薄荷',
    tagline: '通透浅青，呼吸感十足',
    polarity: 'light',
    colors: {
      bg: '#f4faf8',
      sidebar: '#e9f4f0',
      rail: '#e1efea',
      elevated: '#d7ebe4',
      border: '#c7dfd6',
      text: '#13302b',
      muted: '#4d736b',
      accent: '#0d9488',
      accentHover: '#0f766e',
      code: '#eaf4f0',
    },
    syntax: {
      keyword: '#0f766e',
      string: '#15803d',
      number: '#b45309',
      comment: '#5d827a',
      func: '#0369a1',
      type: '#6d28d9',
      operator: '#3b5f58',
      monospace: '#13302b',
      selection: '#c3e7dd',
      activeLine: 'rgba(215, 235, 228, 0.55)',
      markBg: 'rgba(45, 212, 191, 0.3)',
      markText: '#0f2e28',
    },
  },

  // ---- Dark Presets (5) ----
  {
    id: 'midnight-slate',
    name: '午夜星蓝',
    tagline: '沉稳石板，经典深色基准',
    polarity: 'dark',
    colors: {
      bg: '#0f172a',
      sidebar: '#020617',
      rail: '#0f172a',
      elevated: '#1e293b',
      border: '#1e293b',
      text: '#e2e8f0',
      muted: '#94a3b8',
      accent: '#3b82f6',
      accentHover: '#60a5fa',
      code: '#0b1220',
    },
    syntax: {
      keyword: '#c084fc',
      string: '#86efac',
      number: '#fdba74',
      comment: '#64748b',
      func: '#60a5fa',
      type: '#67e8f9',
      operator: '#94a3b8',
      monospace: '#fbbf24',
      selection: '#1e3a5f',
      activeLine: 'rgba(30, 41, 59, 0.55)',
      markBg: 'rgba(251, 191, 36, 0.28)',
      markText: '#fef3c7',
    },
  },
  {
    id: 'tokyo-night',
    name: '东京霓夜',
    tagline: '夜幕蓝靛，赛博清冷美学',
    polarity: 'dark',
    colors: {
      bg: '#1a1b26',
      sidebar: '#16161e',
      rail: '#16161e',
      elevated: '#24283b',
      border: '#292e42',
      text: '#c0caf5',
      muted: '#7982a9',
      accent: '#7aa2f7',
      accentHover: '#89b4fa',
      code: '#15161e',
    },
    syntax: {
      keyword: '#bb9af7',
      string: '#9ece6a',
      number: '#ff9e64',
      comment: '#565f89',
      func: '#7aa2f7',
      type: '#2ac3de',
      operator: '#89ddff',
      monospace: '#e0af68',
      selection: '#283457',
      activeLine: 'rgba(41, 46, 66, 0.55)',
      markBg: 'rgba(224, 175, 104, 0.28)',
      markText: '#f5e0c3',
    },
  },
  {
    id: 'catppuccin-mocha',
    name: '摩卡微醺',
    tagline: '柔和可可，点缀薰衣草紫',
    polarity: 'dark',
    colors: {
      bg: '#1e1e2e',
      sidebar: '#181825',
      rail: '#181825',
      elevated: '#313244',
      border: '#313244',
      text: '#cdd6f4',
      muted: '#9399b2',
      accent: '#cba6f7',
      accentHover: '#d5b9f9',
      code: '#181825',
    },
    syntax: {
      keyword: '#cba6f7',
      string: '#a6e3a1',
      number: '#fab387',
      comment: '#6c7086',
      func: '#89b4fa',
      type: '#f9e2af',
      operator: '#94e2d5',
      monospace: '#f5c2e7',
      selection: '#3b3c52',
      activeLine: 'rgba(49, 50, 68, 0.52)',
      markBg: 'rgba(249, 226, 175, 0.25)',
      markText: '#f9e2af',
    },
  },
  {
    id: 'forest-noir',
    name: '暗夜松林',
    tagline: '深邃墨绿，静谧护眼耐看',
    polarity: 'dark',
    colors: {
      bg: '#111916',
      sidebar: '#0b110f',
      rail: '#0d1411',
      elevated: '#1a2722',
      border: '#1f3029',
      text: '#d6e5de',
      muted: '#7f9d90',
      accent: '#34d399',
      accentHover: '#6ee7b7',
      code: '#0c1310',
    },
    syntax: {
      keyword: '#a78bfa',
      string: '#6ee7b7',
      number: '#fbbf24',
      comment: '#547065',
      func: '#38bdf8',
      type: '#2dd4bf',
      operator: '#94b3a6',
      monospace: '#fcd34d',
      selection: '#1f3a30',
      activeLine: 'rgba(26, 39, 34, 0.6)',
      markBg: 'rgba(52, 211, 153, 0.25)',
      markText: '#d1fae5',
    },
  },
  {
    id: 'nord-frost',
    name: '北欧极光',
    tagline: '极地蓝灰，克制冷冽耐看',
    polarity: 'dark',
    colors: {
      bg: '#2e3440',
      sidebar: '#242933',
      rail: '#242933',
      elevated: '#3b4252',
      border: '#3b4252',
      text: '#eceff4',
      muted: '#a3b1c6',
      accent: '#88c0d0',
      accentHover: '#8fbcbb',
      code: '#262c36',
    },
    syntax: {
      keyword: '#81a1c1',
      string: '#a3be8c',
      number: '#b48ead',
      comment: '#6c7a93',
      func: '#88c0d0',
      type: '#8fbcbb',
      operator: '#81a1c1',
      monospace: '#ebcb8b',
      selection: '#434c5e',
      activeLine: 'rgba(59, 66, 82, 0.6)',
      markBg: 'rgba(235, 203, 139, 0.26)',
      markText: '#ebcb8b',
    },
  },
  {
    id: 'oled-black',
    name: '极夜纯黑',
    tagline: 'OLED 纯黑底色，高对比沉浸专注',
    polarity: 'dark',
    colors: {
      bg: '#000000',
      sidebar: '#000000',
      rail: '#000000',
      elevated: '#141416',
      border: '#222226',
      text: '#f4f4f5',
      muted: '#8e8e93',
      accent: '#38bdf8',
      accentHover: '#7dd3fc',
      code: '#0a0a0c',
    },
    syntax: {
      keyword: '#c084fc',
      string: '#4ade80',
      number: '#fb923c',
      comment: '#6b7280',
      func: '#38bdf8',
      type: '#2dd4bf',
      operator: '#a1a1aa',
      monospace: '#fde047',
      selection: '#1e3a5f',
      activeLine: 'rgba(255, 255, 255, 0.05)',
      markBg: 'rgba(250, 204, 21, 0.28)',
      markText: '#fef08a',
    },
  },
];

export const LIGHT_PRESETS = THEME_PRESETS.filter((p) => p.polarity === 'light');
export const DARK_PRESETS = THEME_PRESETS.filter((p) => p.polarity === 'dark');

export function getThemePreset(id: string): ThemePreset {
  return THEME_PRESETS.find((p) => p.id === id) ?? THEME_PRESETS[0];
}

function hexToRgbChannels(hex: string): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r} ${g} ${b}`;
}

export function applyPresetToDocument(preset: ThemePreset): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const { colors, syntax, polarity, id } = preset;

  root.classList.toggle('dark', polarity === 'dark');
  root.setAttribute('data-theme', id);
  root.style.colorScheme = polarity;

  root.style.setProperty('--oc-bg', hexToRgbChannels(colors.bg));
  root.style.setProperty('--oc-sidebar', hexToRgbChannels(colors.sidebar));
  root.style.setProperty('--oc-rail', hexToRgbChannels(colors.rail));
  root.style.setProperty('--oc-elevated', hexToRgbChannels(colors.elevated));
  root.style.setProperty('--oc-border', hexToRgbChannels(colors.border));
  root.style.setProperty('--oc-text', hexToRgbChannels(colors.text));
  root.style.setProperty('--oc-muted', hexToRgbChannels(colors.muted));
  root.style.setProperty('--oc-accent', hexToRgbChannels(colors.accent));
  root.style.setProperty('--oc-accent-hover', hexToRgbChannels(colors.accentHover));
  root.style.setProperty('--oc-code', hexToRgbChannels(colors.code));
  root.style.setProperty('--oc-mark-bg', syntax.markBg);
  root.style.setProperty('--oc-mark-text', syntax.markText);
}
