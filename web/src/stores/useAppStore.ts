import { create } from 'zustand';
import {
  applyLanguageToDocument,
  type LanguageMode,
  type ResolvedLanguage,
  resolveLanguage,
} from '../i18n';
import {
  applyPresetToDocument,
  DARK_PRESETS,
  type DarkPresetId,
  getThemePreset,
  LIGHT_PRESETS,
  type LightPresetId,
  type ThemePresetId,
} from '../themes/presets';

export type AppTab = 'notes' | 'mindmap' | 'todo';
export type ConnectionStatus = 'checking' | 'connected' | 'offline';
export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';
export type EditorMode = 'reading' | 'live' | 'source';
export type EditorFontSize = 14 | 15 | 16 | 17;
export type EditorWidth = 'standard' | 'wide' | 'full';
export type RightPanel = 'none' | 'outline' | 'cheatsheet';

const STORAGE_SERVER_URL = 'opencortex.serverUrl';
const STORAGE_AUTH_TOKEN = 'opencortex.authToken';
const STORAGE_THEME = 'opencortex.theme';
const STORAGE_LIGHT_PRESET = 'opencortex.lightPreset';
const STORAGE_DARK_PRESET = 'opencortex.darkPreset';
const STORAGE_EDITOR_MODE = 'opencortex.editorMode';
const STORAGE_CENTER_NOTE_IMAGES = 'opencortex.centerNoteImages';
const STORAGE_EDITOR_FONT_SIZE = 'opencortex.editorFontSize';
const STORAGE_EDITOR_WIDTH = 'opencortex.editorWidth';
const STORAGE_SIDEBAR_COLLAPSED = 'opencortex.notesSidebarCollapsed';
const STORAGE_RIGHT_PANEL = 'opencortex.rightPanel';
const STORAGE_SIDEBAR_WIDTH = 'opencortex.sidebarWidth';
const STORAGE_RIGHT_PANEL_WIDTH = 'opencortex.rightPanelWidth';
const STORAGE_LANGUAGE = 'opencortex.language';
const STORAGE_MM_SIDEBAR_COLLAPSED = 'opencortex.mindmapSidebarCollapsed';
const STORAGE_MM_SIDEBAR_WIDTH = 'opencortex.mindmapSidebarWidth';
const STORAGE_MM_INSPECTOR_OPEN = 'opencortex.mindmapInspectorOpen';
const STORAGE_MM_INSPECTOR_WIDTH = 'opencortex.mindmapInspectorWidth';
const STORAGE_MM_WHEEL_MODE = 'opencortex.mindmapWheelMode';
const STORAGE_ACTIVE_TAB = 'opencortex.activeTab';
const STORAGE_LAST_NOTE_PATH = 'opencortex.lastNotePath';
const STORAGE_LAST_MINDMAP_PATH = 'opencortex.lastMindmapPath';
const STORAGE_MM_CODE_THEME = 'opencortex.mindmapCodeTheme';
const STORAGE_MM_CODE_TAB_SIZE = 'opencortex.mindmapCodeTabSize';
const STORAGE_MM_CODE_LINE_NUMBERS = 'opencortex.mindmapCodeLineNumbers';
const STORAGE_UI_ZOOM = 'opencortex.uiZoom';
const STORAGE_EXPORT_WATERMARK = 'opencortex.exportWatermark';

const UI_ZOOM_MIN = 0.8;
const UI_ZOOM_MAX = 1.5;
const UI_ZOOM_STEP = 0.1;

function clampUiZoom(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Math.min(UI_ZOOM_MAX, Math.max(UI_ZOOM_MIN, rounded));
}

function readUiZoom(): number {
  const raw = readStorage(STORAGE_UI_ZOOM);
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 1.0;
  return clampUiZoom(n);
}

function applyUiZoomToDocument(zoom: number): void {
  if (typeof document !== 'undefined') {
    document.documentElement.style.fontSize = '';
    document.documentElement.style.zoom = zoom === 1.0 ? '' : String(zoom);
  }
}

export function getEffectiveUiZoom(): number {
  return useAppStore.getState().uiZoom || 1.0;
}

function readCodeTabSize(): 2 | 4 | 8 {
  const n = Number(readStorage(STORAGE_MM_CODE_TAB_SIZE));
  if (n === 2 || n === 4 || n === 8) return n;
  return 4;
}

function readActiveTab(): AppTab {
  const raw = readStorage(STORAGE_ACTIVE_TAB);
  return raw === 'notes' || raw === 'mindmap' || raw === 'todo' ? raw : 'notes';
}

function readStorage(key: string): string {
  try {
    return localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

function readLanguageMode(): LanguageMode {
  const raw = readStorage(STORAGE_LANGUAGE);
  return raw === 'zh-CN' || raw === 'en' || raw === 'system' ? raw : 'system';
}

function readThemeMode(): ThemeMode {
  const raw = readStorage(STORAGE_THEME);
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'dark';
}

function readLightPreset(): LightPresetId {
  const raw = readStorage(STORAGE_LIGHT_PRESET);
  return LIGHT_PRESETS.some((p) => p.id === raw) ? (raw as LightPresetId) : 'snow-minimal';
}

function readDarkPreset(): DarkPresetId {
  const raw = readStorage(STORAGE_DARK_PRESET);
  return DARK_PRESETS.some((p) => p.id === raw) ? (raw as DarkPresetId) : 'oled-black';
}

function readEditorMode(): EditorMode {
  const raw = readStorage(STORAGE_EDITOR_MODE);
  return raw === 'reading' || raw === 'source' ? raw : 'live';
}

function readEditorFontSize(): EditorFontSize {
  const n = Number(readStorage(STORAGE_EDITOR_FONT_SIZE));
  if (n === 14 || n === 15 || n === 16 || n === 17) return n;
  return 15;
}

function readEditorWidth(): EditorWidth {
  const raw = readStorage(STORAGE_EDITOR_WIDTH);
  if (raw === 'standard' || raw === 'wide' || raw === 'full') return raw;
  return 'standard';
}

function readSidebarCollapsed(): boolean {
  return readStorage(STORAGE_SIDEBAR_COLLAPSED) === 'true';
}

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

function readRightPanel(): RightPanel {
  if (isMobileViewport()) return 'none';
  const raw = readStorage(STORAGE_RIGHT_PANEL);
  if (raw === 'outline' || raw === 'cheatsheet' || raw === 'none') return raw;
  return 'outline';
}

function readMindmapInspectorOpen(): boolean {
  if (isMobileViewport()) return false;
  return readStorage(STORAGE_MM_INSPECTOR_OPEN) !== 'false';
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readPanelWidth(key: string, fallback: number, min: number, max: number): number {
  const n = Number(readStorage(key));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return clamp(n, min, max);
}

function resolvePolarity(mode: ThemeMode): ResolvedTheme {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

const initialLanguage = readLanguageMode();
const initialResolvedLanguage = resolveLanguage(initialLanguage);
applyLanguageToDocument(initialResolvedLanguage);

const initialTheme = readThemeMode();
const initialLightPreset = readLightPreset();
const initialDarkPreset = readDarkPreset();
const initialResolved = resolvePolarity(initialTheme);
const initialActivePresetId: ThemePresetId =
  initialResolved === 'dark' ? initialDarkPreset : initialLightPreset;

applyPresetToDocument(getThemePreset(initialActivePresetId));
const initialUiZoom = readUiZoom();
applyUiZoomToDocument(initialUiZoom);

function readAuthToken(): string {
  const fromLocal = readStorage(STORAGE_AUTH_TOKEN);
  if (fromLocal) return fromLocal;
  try {
    return sessionStorage.getItem(STORAGE_AUTH_TOKEN) ?? '';
  } catch {
    return '';
  }
}

export interface HostURLItem {
  label: string;
  url: string;
  kind: 'lan' | 'tailscale';
}

export interface SystemStatus {
  initialized: boolean;
  hasPassword: boolean;
  hasStaticToken: boolean;
  version: string;
  vaultDir: string;
  defaultVaultDir: string;
  port: string;
  closeToTray: boolean;
  allowLan: boolean;
  desktopMode: boolean;
  hostUrls?: HostURLItem[];
}

interface AppState {
  activeTab: AppTab;
  serverUrl: string;
  authToken: string;
  systemStatus: SystemStatus | null;
  locked: boolean;
  connectionStatus: ConnectionStatus;
  language: LanguageMode;
  resolvedLanguage: ResolvedLanguage;
  theme: ThemeMode;
  lightPreset: LightPresetId;
  darkPreset: DarkPresetId;
  resolvedTheme: ResolvedTheme;
  activePresetId: ThemePresetId;
  editorMode: EditorMode;
  centerNoteImages: boolean;
  setCenterNoteImages: (enabled: boolean) => void;
  editorFontSize: EditorFontSize;
  editorWidth: EditorWidth;
  notesSidebarCollapsed: boolean;
  rightPanel: RightPanel;
  sidebarWidth: number;
  rightPanelWidth: number;
  mindmapSidebarCollapsed: boolean;
  mindmapSidebarWidth: number;
  mindmapInspectorOpen: boolean;
  mindmapInspectorWidth: number;
  mindmapWheelMode: 'pan' | 'zoom';
  lastNotePath: string;
  lastMindmapPath: string;
  mindmapCodeTheme: string;
  mindmapCodeTabSize: 2 | 4 | 8;
  mindmapCodeLineNumbers: boolean;
  uiZoom: number;
  exportWatermark: boolean;
  setExportWatermark: (enabled: boolean) => void;
  toggleExportWatermark: () => void;
  zenMode: boolean;
  setZenMode: (enabled: boolean) => void;
  toggleZenMode: () => void;
  setUiZoom: (zoom: number) => void;
  zoomInUi: () => void;
  zoomOutUi: () => void;
  resetUiZoom: () => void;
  setActiveTab: (tab: AppTab) => void;
  setLastNotePath: (path: string) => void;
  setLastMindmapPath: (path: string) => void;
  setMindmapCodeTheme: (themeId: string) => void;
  setMindmapCodeTabSize: (size: 2 | 4 | 8) => void;
  setMindmapCodeLineNumbers: (show: boolean) => void;
  setServerUrl: (url: string) => void;
  setAuthToken: (token: string) => void;
  setSessionToken: (token: string, remember: boolean) => void;
  clearSessionToken: () => void;
  setSystemStatus: (status: SystemStatus | null) => void;
  setLocked: (locked: boolean) => void;
  setConnectionStatus: (status: ConnectionStatus) => void;
  setLanguage: (mode: LanguageMode) => void;
  toggleLanguage: () => void;
  setTheme: (mode: ThemeMode) => void;
  selectPreset: (id: ThemePresetId) => void;
  toggleTheme: () => void;
  setEditorMode: (mode: EditorMode) => void;
  setEditorFontSize: (size: EditorFontSize) => void;
  setEditorWidth: (width: EditorWidth) => void;
  setNotesSidebarCollapsed: (collapsed: boolean) => void;
  toggleNotesSidebar: () => void;
  setRightPanel: (panel: RightPanel) => void;
  toggleRightPanel: (panel: Exclude<RightPanel, 'none'>) => void;
  setSidebarWidth: (width: number) => void;
  setRightPanelWidth: (width: number) => void;
  setMindmapSidebarCollapsed: (collapsed: boolean) => void;
  toggleMindmapSidebar: () => void;
  setMindmapSidebarWidth: (width: number) => void;
  setMindmapInspectorOpen: (open: boolean) => void;
  toggleMindmapInspector: () => void;
  setMindmapInspectorWidth: (width: number) => void;
  setMindmapWheelMode: (mode: 'pan' | 'zoom') => void;
  toggleMindmapWheelMode: () => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: readActiveTab(),
  lastNotePath: readStorage(STORAGE_LAST_NOTE_PATH),
  lastMindmapPath: readStorage(STORAGE_LAST_MINDMAP_PATH),
  mindmapCodeTheme: readStorage(STORAGE_MM_CODE_THEME) || 'monokai',
  mindmapCodeTabSize: readCodeTabSize(),
  mindmapCodeLineNumbers: readStorage(STORAGE_MM_CODE_LINE_NUMBERS) !== 'false',
  uiZoom: initialUiZoom,
  exportWatermark: readStorage(STORAGE_EXPORT_WATERMARK) === 'true',
  setExportWatermark: (enabled) => {
    writeStorage(STORAGE_EXPORT_WATERMARK, enabled ? 'true' : 'false');
    set({ exportWatermark: enabled });
  },
  toggleExportWatermark: () => {
    const next = !get().exportWatermark;
    writeStorage(STORAGE_EXPORT_WATERMARK, next ? 'true' : 'false');
    set({ exportWatermark: next });
  },
  zenMode: false,
  setZenMode: (enabled) => set({ zenMode: enabled }),
  toggleZenMode: () => set((s) => ({ zenMode: !s.zenMode })),
  setUiZoom: (zoom) => {
    const next = clampUiZoom(zoom);
    writeStorage(STORAGE_UI_ZOOM, next === 1.0 ? '' : String(next));
    applyUiZoomToDocument(next);
    set({ uiZoom: next });
  },
  zoomInUi: () => {
    get().setUiZoom(get().uiZoom + UI_ZOOM_STEP);
  },
  zoomOutUi: () => {
    get().setUiZoom(get().uiZoom - UI_ZOOM_STEP);
  },
  resetUiZoom: () => {
    get().setUiZoom(1.0);
  },
  serverUrl: readStorage(STORAGE_SERVER_URL),
  authToken: readAuthToken(),
  systemStatus: null,
  locked: false,
  connectionStatus: 'checking',
  language: initialLanguage,
  resolvedLanguage: initialResolvedLanguage,
  theme: initialTheme,
  lightPreset: initialLightPreset,
  darkPreset: initialDarkPreset,
  resolvedTheme: initialResolved,
  activePresetId: initialActivePresetId,
  editorMode: readEditorMode(),
  centerNoteImages: readStorage(STORAGE_CENTER_NOTE_IMAGES) !== 'false',
  setCenterNoteImages: (enabled) => {
    writeStorage(STORAGE_CENTER_NOTE_IMAGES, String(enabled));
    set({ centerNoteImages: enabled });
  },
  editorFontSize: readEditorFontSize(),
  editorWidth: readEditorWidth(),
  notesSidebarCollapsed: readSidebarCollapsed(),
  rightPanel: readRightPanel(),
  sidebarWidth: readPanelWidth(STORAGE_SIDEBAR_WIDTH, 272, 200, 480),
  rightPanelWidth: readPanelWidth(STORAGE_RIGHT_PANEL_WIDTH, 300, 220, 480),
  mindmapSidebarCollapsed: readStorage(STORAGE_MM_SIDEBAR_COLLAPSED) === 'true',
  mindmapSidebarWidth: readPanelWidth(STORAGE_MM_SIDEBAR_WIDTH, 260, 200, 420),
  mindmapInspectorOpen: readMindmapInspectorOpen(),
  mindmapInspectorWidth: readPanelWidth(STORAGE_MM_INSPECTOR_WIDTH, 300, 240, 440),
  mindmapWheelMode: readStorage(STORAGE_MM_WHEEL_MODE) === 'zoom' ? 'zoom' : 'pan',
  setActiveTab: (activeTab) => {
    writeStorage(STORAGE_ACTIVE_TAB, activeTab);
    set({ activeTab });
  },
  setLastNotePath: (path) => {
    const clean = path.trim();
    writeStorage(STORAGE_LAST_NOTE_PATH, clean);
    set({ lastNotePath: clean });
  },
  setLastMindmapPath: (path) => {
    const clean = path.trim();
    writeStorage(STORAGE_LAST_MINDMAP_PATH, clean);
    set({ lastMindmapPath: clean });
  },
  setMindmapCodeTheme: (themeId) => {
    const clean = themeId.trim() || 'monokai';
    writeStorage(STORAGE_MM_CODE_THEME, clean);
    set({ mindmapCodeTheme: clean });
  },
  setMindmapCodeTabSize: (size) => {
    const valid: 2 | 4 | 8 = size === 2 || size === 8 ? size : 4;
    writeStorage(STORAGE_MM_CODE_TAB_SIZE, String(valid));
    set({ mindmapCodeTabSize: valid });
  },
  setMindmapCodeLineNumbers: (show) => {
    writeStorage(STORAGE_MM_CODE_LINE_NUMBERS, show ? 'true' : 'false');
    set({ mindmapCodeLineNumbers: show });
  },
  setServerUrl: (serverUrl) => {
    const trimmed = serverUrl.trim().replace(/\/+$/, '');
    writeStorage(STORAGE_SERVER_URL, trimmed);
    set({ serverUrl: trimmed });
  },
  setAuthToken: (authToken) => {
    const trimmed = authToken.trim();
    writeStorage(STORAGE_AUTH_TOKEN, trimmed);
    try {
      sessionStorage.removeItem(STORAGE_AUTH_TOKEN);
    } catch {
      // ignore
    }
    set({ authToken: trimmed });
  },
  setSessionToken: (token, remember) => {
    const trimmed = token.trim();
    try {
      if (remember) {
        localStorage.setItem(STORAGE_AUTH_TOKEN, trimmed);
        sessionStorage.removeItem(STORAGE_AUTH_TOKEN);
      } else {
        sessionStorage.setItem(STORAGE_AUTH_TOKEN, trimmed);
        localStorage.removeItem(STORAGE_AUTH_TOKEN);
      }
    } catch {
      // ignore storage errors
    }
    set({ authToken: trimmed, locked: false });
  },
  clearSessionToken: () => {
    try {
      localStorage.removeItem(STORAGE_AUTH_TOKEN);
      sessionStorage.removeItem(STORAGE_AUTH_TOKEN);
    } catch {
      // ignore
    }
    set({ authToken: '' });
  },
  setSystemStatus: (systemStatus) => set({ systemStatus }),
  setLocked: (locked) => set({ locked }),
  setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
  setLanguage: (mode) => {
    writeStorage(STORAGE_LANGUAGE, mode);
    const resolved = resolveLanguage(mode);
    applyLanguageToDocument(resolved);
    set({ language: mode, resolvedLanguage: resolved });
  },
  toggleLanguage: () => {
    const next: LanguageMode = get().resolvedLanguage === 'zh-CN' ? 'en' : 'zh-CN';
    get().setLanguage(next);
  },
  setTheme: (mode) => {
    writeStorage(STORAGE_THEME, mode);
    const resolved = resolvePolarity(mode);
    const activePresetId: ThemePresetId =
      resolved === 'dark' ? get().darkPreset : get().lightPreset;
    applyPresetToDocument(getThemePreset(activePresetId));
    set({ theme: mode, resolvedTheme: resolved, activePresetId });
  },
  selectPreset: (id) => {
    const preset = getThemePreset(id);
    if (preset.polarity === 'dark') {
      writeStorage(STORAGE_DARK_PRESET, preset.id);
      writeStorage(STORAGE_THEME, 'dark');
      applyPresetToDocument(preset);
      set({
        darkPreset: preset.id as DarkPresetId,
        theme: 'dark',
        resolvedTheme: 'dark',
        activePresetId: preset.id,
      });
    } else {
      writeStorage(STORAGE_LIGHT_PRESET, preset.id);
      writeStorage(STORAGE_THEME, 'light');
      applyPresetToDocument(preset);
      set({
        lightPreset: preset.id as LightPresetId,
        theme: 'light',
        resolvedTheme: 'light',
        activePresetId: preset.id,
      });
    }
  },
  toggleTheme: () => {
    const next: ThemeMode = get().resolvedTheme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },
  setEditorMode: (editorMode) => {
    writeStorage(STORAGE_EDITOR_MODE, editorMode);
    set({ editorMode });
  },
  setEditorFontSize: (editorFontSize) => {
    writeStorage(STORAGE_EDITOR_FONT_SIZE, String(editorFontSize));
    set({ editorFontSize });
  },
  setEditorWidth: (editorWidth) => {
    writeStorage(STORAGE_EDITOR_WIDTH, editorWidth);
    set({ editorWidth });
  },
  setNotesSidebarCollapsed: (notesSidebarCollapsed) => {
    writeStorage(STORAGE_SIDEBAR_COLLAPSED, String(notesSidebarCollapsed));
    set({ notesSidebarCollapsed });
  },
  toggleNotesSidebar: () => {
    const next = !get().notesSidebarCollapsed;
    writeStorage(STORAGE_SIDEBAR_COLLAPSED, String(next));
    set({ notesSidebarCollapsed: next });
  },
  setRightPanel: (rightPanel) => {
    writeStorage(STORAGE_RIGHT_PANEL, rightPanel);
    set({ rightPanel });
  },
  toggleRightPanel: (panel) => {
    const next: RightPanel = get().rightPanel === panel ? 'none' : panel;
    writeStorage(STORAGE_RIGHT_PANEL, next);
    set({ rightPanel: next });
  },
  setSidebarWidth: (width) => {
    const clamped = clamp(width, 200, 480);
    writeStorage(STORAGE_SIDEBAR_WIDTH, String(clamped));
    set({ sidebarWidth: clamped });
  },
  setRightPanelWidth: (width) => {
    const clamped = clamp(width, 220, 480);
    writeStorage(STORAGE_RIGHT_PANEL_WIDTH, String(clamped));
    set({ rightPanelWidth: clamped });
  },
  setMindmapSidebarCollapsed: (mindmapSidebarCollapsed) => {
    writeStorage(STORAGE_MM_SIDEBAR_COLLAPSED, String(mindmapSidebarCollapsed));
    set({ mindmapSidebarCollapsed });
  },
  toggleMindmapSidebar: () => {
    const next = !get().mindmapSidebarCollapsed;
    writeStorage(STORAGE_MM_SIDEBAR_COLLAPSED, String(next));
    set({ mindmapSidebarCollapsed: next });
  },
  setMindmapSidebarWidth: (width) => {
    const clamped = clamp(width, 200, 420);
    writeStorage(STORAGE_MM_SIDEBAR_WIDTH, String(clamped));
    set({ mindmapSidebarWidth: clamped });
  },
  setMindmapInspectorOpen: (mindmapInspectorOpen) => {
    writeStorage(STORAGE_MM_INSPECTOR_OPEN, String(mindmapInspectorOpen));
    set({ mindmapInspectorOpen });
  },
  toggleMindmapInspector: () => {
    const next = !get().mindmapInspectorOpen;
    writeStorage(STORAGE_MM_INSPECTOR_OPEN, String(next));
    set({ mindmapInspectorOpen: next });
  },
  setMindmapInspectorWidth: (width) => {
    const clamped = clamp(width, 240, 440);
    writeStorage(STORAGE_MM_INSPECTOR_WIDTH, String(clamped));
    set({ mindmapInspectorWidth: clamped });
  },
  setMindmapWheelMode: (mode) => {
    writeStorage(STORAGE_MM_WHEEL_MODE, mode);
    set({ mindmapWheelMode: mode });
  },
  toggleMindmapWheelMode: () => {
    const next: 'pan' | 'zoom' = get().mindmapWheelMode === 'zoom' ? 'pan' : 'zoom';
    writeStorage(STORAGE_MM_WHEEL_MODE, next);
    set({ mindmapWheelMode: next });
  },
}));

// Keep document theme synced with OS preference when mode === 'system'.
if (typeof window !== 'undefined' && window.matchMedia) {
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    const st = useAppStore.getState();
    if (st.theme === 'system') {
      const resolved: ResolvedTheme = mq.matches ? 'dark' : 'light';
      const activePresetId: ThemePresetId =
        resolved === 'dark' ? st.darkPreset : st.lightPreset;
      applyPresetToDocument(getThemePreset(activePresetId));
      useAppStore.setState({ resolvedTheme: resolved, activePresetId });
    }
  };
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange);
  }
}
