import { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  HardDrive,
  Info,
  Languages,
  Loader2,
  MessageSquarePlus,
  Monitor,
  Moon,
  Network,
  Palette,
  RefreshCw,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { checkHealth, fetchSystemStatus, verifyAuth } from '../../services/api';
import { AppLogo } from '../../components/AppLogo';
import { isDesktopApp, openExternalUrl } from '../../services/desktop';
import { type LanguageMode, useI18n } from '../../i18n';
import {
  fetchStorageStats,
  reindexNotes,
  runAssetsGC,
  type StorageStats,
} from '../../services/notesApi';
import {
  type EditorFontSize,
  type EditorWidth,
  type ThemeMode,
  useAppStore,
} from '../../stores/useAppStore';
import { CODE_THEMES } from '../mindmap/codeThemes';
import {
  DARK_PRESETS,
  getThemePreset,
  LIGHT_PRESETS,
  type ThemePreset,
} from '../../themes/presets';
import { SecuritySettingsCard } from './SecuritySettingsCard';
import { UpdateCheckerCard } from './UpdateCheckerCard';
import { VaultSwitchCard } from './VaultSwitchCard';

type SettingsTab = 'appearance' | 'editor' | 'connection' | 'storage' | 'about';

const NAV_TAB_META: { id: SettingsTab; icon: typeof Palette }[] = [
  { id: 'appearance', icon: Palette },
  { id: 'editor', icon: SlidersHorizontal },
  { id: 'connection', icon: Server },
  { id: 'storage', icon: HardDrive },
  { id: 'about', icon: Info },
];

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(1)} ${units[idx]}`;
}

const THEME_MODES: { mode: ThemeMode; icon: typeof Sun }[] = [
  { mode: 'system', icon: Monitor },
  { mode: 'light', icon: Sun },
  { mode: 'dark', icon: Moon },
];

const LANGUAGE_MODES: { mode: LanguageMode }[] = [
  { mode: 'system' },
  { mode: 'zh-CN' },
  { mode: 'en' },
];

const FONT_SIZES: EditorFontSize[] = [14, 15, 16, 17];

const WIDTH_OPTION_KEYS: EditorWidth[] = ['standard', 'wide', 'full'];

const SHORTCUT_META: {
  keys: string;
  descKey:
    | 'slash'
    | 'find'
    | 'bold'
    | 'inlineCode'
    | 'italic'
    | 'highlight'
    | 'strikethrough'
    | 'link'
    | 'plainPaste'
    | 'toggleTask'
    | 'toggleMode'
    | 'toggleSidebar'
    | 'globalSearch'
    | 'save'
    | 'tab'
    | 'esc';
}[] = [
  { keys: '/', descKey: 'slash' },
  { keys: 'Ctrl + F', descKey: 'find' },
  { keys: 'Ctrl + B', descKey: 'bold' },
  { keys: 'Ctrl + E', descKey: 'inlineCode' },
  { keys: 'Ctrl + I', descKey: 'italic' },
  { keys: 'Ctrl + Shift + H', descKey: 'highlight' },
  { keys: 'Ctrl + Shift + X', descKey: 'strikethrough' },
  { keys: 'Ctrl + Shift + K', descKey: 'link' },
  { keys: 'Ctrl + Shift + V', descKey: 'plainPaste' },
  { keys: 'Ctrl + Enter', descKey: 'toggleTask' },
  { keys: 'Ctrl + Shift + M', descKey: 'toggleMode' },
  { keys: 'Ctrl + \\', descKey: 'toggleSidebar' },
  { keys: 'Ctrl + K', descKey: 'globalSearch' },
  { keys: 'Ctrl + S', descKey: 'save' },
  { keys: 'Tab', descKey: 'tab' },
  { keys: 'Esc', descKey: 'esc' },
];

function PresetCard({
  preset,
  displayName,
  displayTagline,
  pairedLabel,
  selected,
  pairedBadge,
  onSelect,
}: {
  preset: ThemePreset;
  displayName: string;
  displayTagline: string;
  pairedLabel: string;
  selected: boolean;
  pairedBadge?: boolean;
  onSelect: () => void;
}) {
  const { colors, syntax } = preset;

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition ${
        selected
          ? 'border-oc-accent ring-2 ring-oc-accent/30 bg-oc-elevated/40'
          : 'border-oc-border bg-oc-bg hover:border-oc-muted/50 hover:bg-oc-elevated/30'
      }`}
    >
      {/* Miniature Live UI Preview */}
      <div
        className="flex h-20 w-full overflow-hidden border-b"
        style={{
          backgroundColor: colors.bg,
          borderColor: colors.border,
        }}
      >
        {/* Tiny Rail */}
        <div
          className="flex w-4 shrink-0 flex-col items-center gap-1.5 border-r pt-2"
          style={{ backgroundColor: colors.rail, borderColor: colors.border }}
        >
          <span className="h-2 w-2 rounded-sm" style={{ backgroundColor: colors.accent }} />
          <span
            className="h-1.5 w-1.5 rounded-full opacity-50"
            style={{ backgroundColor: colors.muted }}
          />
          <span
            className="h-1.5 w-1.5 rounded-full opacity-35"
            style={{ backgroundColor: colors.muted }}
          />
        </div>

        {/* Tiny Sidebar */}
        <div
          className="flex w-12 shrink-0 flex-col gap-1.5 border-r p-1.5"
          style={{ backgroundColor: colors.sidebar, borderColor: colors.border }}
        >
          <span
            className="h-1.5 w-full rounded-sm opacity-35"
            style={{ backgroundColor: colors.muted }}
          />
          <span
            className="h-2 w-full rounded-sm opacity-30"
            style={{ backgroundColor: colors.accent }}
          />
          <span
            className="h-1.5 w-4/5 rounded-sm opacity-25"
            style={{ backgroundColor: colors.muted }}
          />
        </div>

        {/* Tiny Editor Canvas */}
        <div className="flex min-w-0 flex-1 flex-col justify-between p-2">
          <div className="space-y-1.5">
            <div
              className="h-2 w-3/5 rounded-sm"
              style={{ backgroundColor: colors.text }}
            />
            <div
              className="h-1.5 w-full rounded-sm opacity-45"
              style={{ backgroundColor: colors.muted }}
            />
            <div
              className="h-1.5 w-4/5 rounded-sm opacity-35"
              style={{ backgroundColor: colors.muted }}
            />
          </div>

          {/* Mini Syntax Code Bar */}
          <div
            className="flex items-center gap-1 rounded px-1.5 py-1"
            style={{ backgroundColor: colors.code, border: `1px solid ${colors.border}` }}
          >
            <span className="h-1 w-4 rounded-full" style={{ backgroundColor: syntax.keyword }} />
            <span className="h-1 w-5 rounded-full" style={{ backgroundColor: syntax.string }} />
            <span className="h-1 w-3 rounded-full" style={{ backgroundColor: syntax.func }} />
          </div>
        </div>
      </div>

      {/* Label & Swatches */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-oc-text">{displayName}</span>
            {pairedBadge && !selected && (
              <span className="shrink-0 rounded bg-oc-elevated px-1.5 py-0.5 text-[9px] text-oc-muted">
                {pairedLabel}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-[10px] text-oc-muted">{displayTagline}</p>
        </div>

        <div className="flex shrink-0 items-center">
          {selected ? (
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-oc-accent text-white">
              <Check className="h-3 w-3" />
            </span>
          ) : (
            <span
              className="h-3.5 w-3.5 rounded-full border"
              style={{
                backgroundColor: colors.accent,
                borderColor: colors.border,
              }}
            />
          )}
        </div>
      </div>
    </button>
  );
}

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const {
    theme,
    lightPreset,
    darkPreset,
    activePresetId,
    setTheme,
    selectPreset,
    editorMode,
    editorFontSize,
    editorWidth,
    setEditorMode,
    setEditorFontSize,
    setEditorWidth,
    centerNoteImages,
    setCenterNoteImages,
    mindmapCodeTheme,
    mindmapCodeTabSize,
    mindmapCodeLineNumbers,
    setMindmapCodeTheme,
    setMindmapCodeTabSize,
    setMindmapCodeLineNumbers,
    serverUrl,
    authToken,
    connectionStatus,
    systemStatus,
    setServerUrl,
    setAuthToken,
    setConnectionStatus,
    setSystemStatus,
  } = useAppStore();
  const { language, messages, t, setLanguage } = useI18n();
  const st = messages.settings;

  const [tab, setTab] = useState<SettingsTab>('appearance');
  const [showRemoteConfig, setShowRemoteConfig] = useState(
    () => !isDesktopApp() || Boolean(serverUrl.trim())
  );
  const [draftUrl, setDraftUrl] = useState(serverUrl);
  const [draftToken, setDraftToken] = useState(authToken);
  const [showToken, setShowToken] = useState(false);
  const [testing, setTesting] = useState(false);
  const [copiedHostUrl, setCopiedHostUrl] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [loadingStats, setLoadingStats] = useState(false);
  const [storageBusy, setStorageBusy] = useState<'reindex' | 'gc' | null>(null);
  const [storageFeedback, setStorageFeedback] = useState<{ ok: boolean; message: string } | null>(
    null
  );

  const loadStorageStats = async () => {
    setLoadingStats(true);
    try {
      const data = await fetchStorageStats();
      setStorageStats(data);
    } catch (err) {
      setStorageFeedback({
        ok: false,
        message: err instanceof Error ? err.message : st.storageStatsFail,
      });
    } finally {
      setLoadingStats(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setDraftUrl(serverUrl);
    setDraftToken(authToken);
    setTestResult(null);
    setStorageFeedback(null);
  }, [open, serverUrl, authToken]);

  useEffect(() => {
    if (!open || tab !== 'storage') return;
    void loadStorageStats();
  }, [open, tab]);

  useEffect(() => {
    if (!open || tab !== 'connection') return;
    let cancelled = false;
    fetchSystemStatus()
      .then((status) => {
        if (!cancelled) setSystemStatus(status);
      })
      .catch(() => {
        // ignore transient refresh failures
      });
    return () => {
      cancelled = true;
    };
  }, [open, tab, setSystemStatus]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  const handleSaveConnection = async (testOnly = false) => {
    setTesting(true);
    setTestResult(null);

    const prevUrl = useAppStore.getState().serverUrl;
    const prevToken = useAppStore.getState().authToken;
    setServerUrl(draftUrl);
    setAuthToken(draftToken);

    try {
      const health = await checkHealth();
      if (health.auth || draftToken.trim()) {
        await verifyAuth();
      }
      setConnectionStatus('connected');
      setTestResult({
        ok: true,
        message: health.auth ? st.connOkAuth : st.connOkNoAuth,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : st.connFail;
      setTestResult({ ok: false, message: msg });
      if (testOnly) {
        setServerUrl(prevUrl);
        setAuthToken(prevToken);
      } else {
        setConnectionStatus('offline');
      }
    } finally {
      setTesting(false);
    }
  };

  const lightPresetName = st.presets[getThemePreset(lightPreset).id].name;
  const darkPresetName = st.presets[getThemePreset(darkPreset).id].name;

  const modeLabel = (mode: ThemeMode) =>
    mode === 'system' ? st.modeSystem : mode === 'light' ? st.modeLight : st.modeDark;

  const langOptionLabel = (mode: LanguageMode) =>
    mode === 'system' ? st.languageSystem : mode === 'zh-CN' ? st.languageZh : st.languageEn;

  return (
    <div
      data-settings-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-3 sm:p-6 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-[84vh] max-h-[680px] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-oc-border bg-oc-bg text-oc-text shadow-2xl md:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Category Navigation (Desktop) / Top Tabs (Mobile) */}
        <aside className="flex shrink-0 flex-col border-b border-oc-border bg-oc-sidebar md:w-52 md:border-b-0 md:border-r">
          <div className="flex items-center justify-between px-4 py-3.5 md:pb-2">
            <div>
              <h2 className="text-sm font-semibold text-oc-text">{st.title}</h2>
              <p className="hidden text-[11px] text-oc-muted md:block">{st.subtitle}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text md:hidden"
              aria-label={st.closeAria}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <nav className="no-scrollbar flex gap-1 overflow-x-auto px-3 pb-2.5 md:flex-col md:space-y-0.5 md:overflow-visible md:p-2.5">
            {NAV_TAB_META.map(({ id, icon: Icon }) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition md:w-full ${
                    active
                      ? 'bg-oc-accent/15 text-oc-accent'
                      : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{st.tabs[id]}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right Content Pane */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Desktop Top Header */}
          <div className="hidden shrink-0 items-center justify-between border-b border-oc-border px-6 py-4 md:flex">
            <div>
              <h3 className="text-sm font-semibold text-oc-text">{st.tabs[tab]}</h3>
              <p className="mt-0.5 text-[11px] text-oc-muted">{st.tabDescriptions[tab]}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
              title={st.closeTitle}
              aria-label={st.closeAria}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
            {tab === 'appearance' && (
              <div className="space-y-6">
                {/* Language 3-Way Selector */}
                <section className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <Languages className="h-3.5 w-3.5 text-oc-accent" />
                        <h4 className="text-xs font-semibold text-oc-text">{st.languageTitle}</h4>
                      </div>
                      <p className="mt-0.5 text-[11px] text-oc-muted">{st.languageHint}</p>
                    </div>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-oc-elevated p-1 sm:w-64">
                      {LANGUAGE_MODES.map(({ mode }) => {
                        const active = language === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setLanguage(mode)}
                            className={`flex items-center justify-center rounded-lg py-1.5 text-[11px] font-medium transition ${
                              active
                                ? 'bg-oc-bg text-oc-text shadow-sm'
                                : 'text-oc-muted hover:text-oc-text'
                            }`}
                          >
                            <span>{langOptionLabel(mode)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* Color Mode 3-Way Selector */}
                <section className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-oc-text">{st.colorModeTitle}</h4>
                      <p className="mt-0.5 text-[11px] text-oc-muted">
                        {t(st.pairedSummary, { light: lightPresetName, dark: darkPresetName })}
                      </p>
                    </div>
                    <div className="grid grid-cols-3 gap-1 rounded-xl bg-oc-elevated p-1 sm:w-64">
                      {THEME_MODES.map(({ mode, icon: Icon }) => {
                        const active = theme === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setTheme(mode)}
                            className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition ${
                              active
                                ? 'bg-oc-bg text-oc-text shadow-sm'
                                : 'text-oc-muted hover:text-oc-text'
                            }`}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{modeLabel(mode)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </section>

                {/* Light Presets */}
                <section>
                  <div className="mb-2.5 flex items-center gap-2">
                    <Sun className="h-3.5 w-3.5 text-oc-muted" />
                    <h4 className="text-xs font-semibold text-oc-text">
                      {t(st.lightPresetsTitle, { count: LIGHT_PRESETS.length })}
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {LIGHT_PRESETS.map((preset) => (
                      <PresetCard
                        key={preset.id}
                        preset={preset}
                        displayName={st.presets[preset.id].name}
                        displayTagline={st.presets[preset.id].tagline}
                        pairedLabel={st.pairedBadge}
                        selected={activePresetId === preset.id}
                        pairedBadge={lightPreset === preset.id}
                        onSelect={() => selectPreset(preset.id)}
                      />
                    ))}
                  </div>
                </section>

                {/* Dark Presets */}
                <section>
                  <div className="mb-2.5 flex items-center gap-2">
                    <Moon className="h-3.5 w-3.5 text-oc-muted" />
                    <h4 className="text-xs font-semibold text-oc-text">
                      {t(st.darkPresetsTitle, { count: DARK_PRESETS.length })}
                    </h4>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {DARK_PRESETS.map((preset) => (
                      <PresetCard
                        key={preset.id}
                        preset={preset}
                        displayName={st.presets[preset.id].name}
                        displayTagline={st.presets[preset.id].tagline}
                        pairedLabel={st.pairedBadge}
                        selected={activePresetId === preset.id}
                        pairedBadge={darkPreset === preset.id}
                        onSelect={() => selectPreset(preset.id)}
                      />
                    ))}
                  </div>
                </section>
              </div>
            )}

            {tab === 'editor' && (
              <div className="space-y-6">
                {/* Group 1: Markdown Notes Editor */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-oc-text">
                    <FileText className="h-3.5 w-3.5 text-oc-accent" />
                    <span>{st.editorNotesGroupTitle}</span>
                  </div>

                  {/* Default Editor Mode */}
                  <section className="rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
                  <h4 className="text-xs font-semibold text-oc-text">{st.defaultModeTitle}</h4>
                  <p className="mt-0.5 text-[11px] text-oc-muted">{st.defaultModeHint}</p>
                  <div className="mt-3 grid grid-cols-3 gap-2.5 sm:max-w-md">
                    <button
                      type="button"
                      onClick={() => setEditorMode('reading')}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-medium transition ${
                        editorMode === 'reading'
                          ? 'border-oc-accent bg-oc-accent/10 text-oc-accent'
                          : 'border-oc-border bg-oc-bg text-oc-muted hover:text-oc-text'
                      }`}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>{messages.editor.modeReading}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditorMode('live')}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-medium transition ${
                        editorMode === 'live'
                          ? 'border-oc-accent bg-oc-accent/10 text-oc-accent'
                          : 'border-oc-border bg-oc-bg text-oc-muted hover:text-oc-text'
                      }`}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{st.modeLive}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditorMode('source')}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-medium transition ${
                        editorMode === 'source'
                          ? 'border-oc-accent bg-oc-accent/10 text-oc-accent'
                          : 'border-oc-border bg-oc-bg text-oc-muted hover:text-oc-text'
                      }`}
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      <span>{st.modeSource}</span>
                    </button>
                  </div>
                </section>

                {/* Font Size */}
                <section className="rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
                  <h4 className="text-xs font-semibold text-oc-text">{st.fontSizeTitle}</h4>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {FONT_SIZES.map((val) => {
                      const active = editorFontSize === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          onClick={() => setEditorFontSize(val)}
                          className={`rounded-xl border px-3 py-2 text-center transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/10 text-oc-accent'
                              : 'border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated/60'
                          }`}
                        >
                          <div className="text-xs font-semibold">{val}px</div>
                          <div className="text-[10px] text-oc-muted">{st.fontSizeHints[val]}</div>
                        </button>
                      );
                    })}
                  </div>
                  <div
                    className="mt-3 rounded-lg border border-oc-border bg-oc-bg px-4 py-3 text-oc-text"
                    style={{ fontSize: `${editorFontSize}px`, lineHeight: 1.7 }}
                  >
                    {st.fontPreview}
                  </div>
                </section>

                <section className="flex items-center justify-between gap-4 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
                  <div>
                    <h4 className="text-xs font-semibold text-oc-text">{st.centerImagesTitle}</h4>
                    <p className="mt-0.5 text-[11px] text-oc-muted">{st.centerImagesHint}</p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label={st.centerImagesTitle}
                    aria-checked={centerNoteImages}
                    onClick={() => setCenterNoteImages(!centerNoteImages)}
                    className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                      centerNoteImages ? 'bg-oc-accent' : 'bg-oc-border'
                    }`}
                  >
                    <span
                      className={`block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                        centerNoteImages ? 'translate-x-[18px]' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </section>

                {/* Content Width */}
                <section className="rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
                  <h4 className="text-xs font-semibold text-oc-text">{st.widthTitle}</h4>
                  <div className="mt-3 grid grid-cols-3 gap-2 sm:max-w-md">
                    {WIDTH_OPTION_KEYS.map((key) => {
                      const active = editorWidth === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setEditorWidth(key)}
                          className={`rounded-xl border px-3 py-2 text-center transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/10 text-oc-accent'
                              : 'border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated/60'
                          }`}
                        >
                          <div className="text-xs font-semibold">
                            {st.widthOptions[key].label}
                          </div>
                          <div className="text-[10px] text-oc-muted">
                            {st.widthOptions[key].hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                </div>

                <div className="h-px bg-oc-border" />

                {/* Group 2: Mind Map Code Nodes */}
                <div className="space-y-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-oc-text">
                    <Network className="h-3.5 w-3.5 text-oc-accent" />
                    <span>{st.editorMindmapGroupTitle}</span>
                  </div>

                  <section className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                    <h4 className="text-xs font-semibold text-oc-text">{st.codeTabSizeTitle}</h4>
                  <p className="mt-0.5 text-[11px] text-oc-muted">{st.codeTabSizeHint}</p>
                  <div className="mt-3 grid grid-cols-3 gap-2 sm:max-w-md">
                    {([2, 4, 8] as const).map((sz) => {
                      const active = mindmapCodeTabSize === sz;
                      return (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => setMindmapCodeTabSize(sz)}
                          className={`rounded-xl border px-3 py-2 text-center transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/10 text-oc-accent'
                              : 'border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated/60'
                          }`}
                        >
                          <div className="font-mono text-xs font-semibold">
                            {t(st.codeTabSizeSpaces, { count: sz })}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                  <div className="flex items-center justify-between gap-4">
                    <div>
                      <h4 className="text-xs font-semibold text-oc-text">
                        {st.codeLineNumbersTitle}
                      </h4>
                      <p className="mt-0.5 text-[11px] text-oc-muted">{st.codeLineNumbersHint}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={mindmapCodeLineNumbers}
                      onClick={() => setMindmapCodeLineNumbers(!mindmapCodeLineNumbers)}
                      className={`relative h-5 w-9 shrink-0 rounded-full transition ${
                        mindmapCodeLineNumbers ? 'bg-oc-accent' : 'bg-oc-border'
                      }`}
                    >
                      <span
                        className={`block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform ${
                          mindmapCodeLineNumbers ? 'translate-x-[18px]' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                </section>

                <section className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                  <h4 className="text-xs font-semibold text-oc-text">{st.codeThemeTitle}</h4>
                  <p className="mt-0.5 text-[11px] text-oc-muted">{st.codeThemeHint}</p>
                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {CODE_THEMES.map((ct) => {
                      const active = mindmapCodeTheme === ct.id;
                      return (
                        <button
                          key={ct.id}
                          type="button"
                          onClick={() => setMindmapCodeTheme(ct.id)}
                          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${
                            active
                              ? 'border-oc-accent bg-oc-accent/10 text-oc-accent'
                              : 'border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated/60'
                          }`}
                        >
                          <span
                            style={{ backgroundColor: ct.bg, borderColor: ct.keyword }}
                            className="h-3.5 w-3.5 shrink-0 rounded-full border-2"
                          />
                          <span className="truncate text-xs font-medium">{ct.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>
                </div>
              </div>
            )}

            {tab === 'connection' && (
              <div className="space-y-5">
                {/* How to connect from other devices */}
                <section className="space-y-3 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
                  <div>
                    <h4 className="flex items-center gap-1.5 text-xs font-semibold text-oc-text">
                      <Wifi className="h-3.5 w-3.5 text-oc-accent" />
                      <span>{st.connHostSectionTitle}</span>
                    </h4>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-oc-muted">
                      {st.connHostSectionDesc}
                    </p>
                  </div>

                  {systemStatus?.hostUrls && systemStatus.hostUrls.length > 0 && (
                    <div className="space-y-1.5">
                      {systemStatus.hostUrls.map((item) => {
                        const copied = copiedHostUrl === item.url;
                        return (
                          <div
                            key={item.url}
                            className="flex items-center justify-between gap-2 rounded-lg border border-oc-border/70 bg-oc-bg px-3 py-2 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                  item.kind === 'tailscale'
                                    ? 'bg-purple-500/15 text-purple-600 dark:text-purple-300'
                                    : 'bg-oc-accent/15 text-oc-accent'
                                }`}
                              >
                                {item.kind === 'tailscale'
                                  ? st.connHostTailscaleBadge
                                  : st.connHostLanBadge}
                              </span>
                              <span className="truncate font-mono text-[11px] text-oc-text">
                                {item.url}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(item.url).catch(() => undefined);
                                setCopiedHostUrl(item.url);
                                window.setTimeout(() => setCopiedHostUrl(null), 1500);
                              }}
                              className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
                              title={copied ? st.connHostCopied : st.connHostCopy}
                              aria-label={copied ? st.connHostCopied : st.connHostCopy}
                            >
                              {copied ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  <span className="hidden text-emerald-600 dark:text-emerald-400 sm:inline">
                                    {st.connHostCopied}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span className="hidden sm:inline">{st.connHostCopy}</span>
                                </>
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <ul className="space-y-1 text-[11px] leading-relaxed text-oc-muted">
                    <li>• {st.connHostTip1}</li>
                    <li>• {st.connHostTip2}</li>
                    <li>• {t(st.connHostTip3, { port: systemStatus?.port || '8090' })}</li>
                  </ul>
                </section>

                <SecuritySettingsCard />

                <div className="rounded-xl border border-oc-border bg-oc-sidebar/40">
                  <button
                    type="button"
                    onClick={() => setShowRemoteConfig((v) => !v)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-oc-elevated/40"
                  >
                    <div className="flex items-center gap-2.5">
                      {connectionStatus === 'offline' ? (
                        <WifiOff className="h-4 w-4 text-amber-500" />
                      ) : (
                        <Wifi className="h-4 w-4 text-emerald-500" />
                      )}
                      <div>
                        <div className="text-xs font-semibold text-oc-text">
                          {st.connAdvancedTitle}
                        </div>
                        <div className="text-[11px] text-oc-muted">
                          {serverUrl || st.connAdvancedHint}
                        </div>
                      </div>
                    </div>
                    {showRemoteConfig ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-oc-muted" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-oc-muted" />
                    )}
                  </button>

                  {showRemoteConfig && (
                    <div className="space-y-4 border-t border-oc-border px-4 py-4">
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-oc-text">
                          {st.serverUrlLabel}
                        </label>
                        <input
                          type="text"
                          value={draftUrl}
                          onChange={(e) => setDraftUrl(e.target.value)}
                          placeholder={st.serverUrlPlaceholder}
                          className="w-full rounded-xl border border-oc-border bg-oc-bg px-3.5 py-2.5 text-sm text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                        />
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-oc-text">
                          {st.tokenLabel}
                        </label>
                        <div className="relative flex items-center">
                          <input
                            type={showToken ? 'text' : 'password'}
                            value={draftToken}
                            onChange={(e) => setDraftToken(e.target.value)}
                            placeholder={st.tokenPlaceholder}
                            className="w-full rounded-xl border border-oc-border bg-oc-bg py-2.5 pl-3.5 pr-10 text-sm text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                          />
                          <button
                            type="button"
                            onClick={() => setShowToken((v) => !v)}
                            className="absolute right-2.5 rounded-md p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
                            aria-label={showToken ? st.hideToken : st.showToken}
                          >
                            {showToken ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      {testResult && (
                        <div
                          className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs ${
                            testResult.ok
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                              : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                          }`}
                        >
                          {testResult.ok && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                          <span>{testResult.message}</span>
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          disabled={testing}
                          onClick={() => void handleSaveConnection(true)}
                          className="rounded-xl border border-oc-border px-4 py-2 text-xs font-medium text-oc-text transition hover:bg-oc-elevated disabled:opacity-50"
                        >
                          {st.testConnection}
                        </button>
                        <button
                          type="button"
                          disabled={testing}
                          onClick={() => void handleSaveConnection(false)}
                          className="flex items-center gap-1.5 rounded-xl bg-oc-accent px-4 py-2 text-xs font-medium text-white transition hover:bg-oc-accent-hover disabled:opacity-50"
                        >
                          {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          {st.saveAndApply}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'storage' && (
              <div className="space-y-5">
                <VaultSwitchCard />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                    <div className="text-[11px] text-oc-muted">{st.storageNotesCard}</div>
                    <div className="mt-1.5 text-xl font-bold tabular-nums text-oc-text">
                      {storageStats
                        ? t(st.storageNotesCount, { count: storageStats.noteCount })
                        : loadingStats
                          ? '…'
                          : '—'}
                    </div>
                    <div className="mt-1 text-[11px] text-oc-muted tabular-nums">
                      {storageStats
                        ? t(st.storageUsed, { size: formatBytes(storageStats.noteBytes) })
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                    <div className="text-[11px] text-oc-muted">{st.storageAssetsCard}</div>
                    <div className="mt-1.5 text-xl font-bold tabular-nums text-oc-text">
                      {storageStats
                        ? t(st.storageAssetsCount, { count: storageStats.assetCount })
                        : loadingStats
                          ? '…'
                          : '—'}
                    </div>
                    <div className="mt-1 text-[11px] text-oc-muted tabular-nums">
                      {storageStats
                        ? t(st.storageUsed, { size: formatBytes(storageStats.assetBytes) })
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                    <div className="text-[11px] text-oc-muted">{st.storageOrphansCard}</div>
                    <div className="mt-1.5 text-xl font-bold tabular-nums text-oc-text">
                      {storageStats
                        ? t(st.storageOrphansCount, { count: storageStats.orphanCount })
                        : loadingStats
                          ? '…'
                          : '—'}
                    </div>
                    <div className="mt-1 text-[11px] text-oc-muted tabular-nums">
                      {storageStats
                        ? t(st.storageReclaimable, { size: formatBytes(storageStats.orphanBytes) })
                        : '—'}
                    </div>
                  </div>
                </div>

                {storageFeedback && (
                  <div
                    className={`flex items-center gap-2 rounded-xl px-3.5 py-2.5 text-xs ${
                      storageFeedback.ok
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                        : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
                    }`}
                  >
                    {storageFeedback.ok && <CheckCircle2 className="h-4 w-4 shrink-0" />}
                    <span>{storageFeedback.message}</span>
                  </div>
                )}

                <section className="space-y-3 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-oc-text">
                        {st.storageReindexTitle}
                      </h4>
                      <p className="mt-0.5 text-[11px] text-oc-muted">{st.storageReindexDesc}</p>
                    </div>
                    <button
                      type="button"
                      disabled={storageBusy !== null}
                      onClick={async () => {
                        setStorageBusy('reindex');
                        setStorageFeedback(null);
                        try {
                          const res = await reindexNotes();
                          setStorageFeedback({
                            ok: true,
                            message: t(st.storageReindexOk, { count: res.indexed }),
                          });
                          await loadStorageStats();
                        } catch (err) {
                          setStorageFeedback({
                            ok: false,
                            message: err instanceof Error ? err.message : st.storageReindexFail,
                          });
                        } finally {
                          setStorageBusy(null);
                        }
                      }}
                      className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-oc-border bg-oc-bg px-3.5 py-2 text-xs font-medium text-oc-text transition hover:bg-oc-elevated disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${storageBusy === 'reindex' ? 'animate-spin' : ''}`}
                      />
                      <span>{st.storageReindexBtn}</span>
                    </button>
                  </div>

                  <div className="h-px bg-oc-border" />

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-oc-text">{st.storageGcTitle}</h4>
                      <p className="mt-0.5 text-[11px] text-oc-muted">{st.storageGcDesc}</p>
                    </div>
                    <button
                      type="button"
                      disabled={storageBusy !== null}
                      onClick={async () => {
                        setStorageBusy('gc');
                        setStorageFeedback(null);
                        try {
                          const res = await runAssetsGC(60);
                          setStorageFeedback({
                            ok: true,
                            message:
                              res.deletedCount > 0
                                ? t(st.storageGcDeleted, {
                                    count: res.deletedCount,
                                    size: formatBytes(res.freedBytes),
                                  })
                                : st.storageGcNone,
                          });
                          await loadStorageStats();
                        } catch (err) {
                          setStorageFeedback({
                            ok: false,
                            message: err instanceof Error ? err.message : st.storageGcFail,
                          });
                        } finally {
                          setStorageBusy(null);
                        }
                      }}
                      className="flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-300"
                    >
                      {storageBusy === 'gc' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                      <span>{st.storageGcBtn}</span>
                    </button>
                  </div>
                </section>
              </div>
            )}

            {tab === 'about' && (
              <div className="space-y-5">
                <div className="flex items-center gap-4 rounded-xl border border-oc-border bg-oc-sidebar/50 p-4">
                  <AppLogo className="h-12 w-12 shrink-0 rounded-2xl" />
                  <div>
                    <h4 className="text-sm font-semibold text-oc-text">OpenCortex</h4>
                    <p className="mt-0.5 text-xs text-oc-muted">{st.aboutTagline}</p>
                  </div>
                </div>

                <UpdateCheckerCard />

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="rounded-xl border border-oc-border bg-oc-bg p-3.5">
                    <div className="flex items-center gap-1.5 text-[11px] text-oc-muted">
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                      <span>{st.aboutPrivacyLabel}</span>
                    </div>
                    <div className="mt-1.5 text-xs font-semibold text-oc-text">
                      {st.aboutPrivacyValue}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openExternalUrl('https://github.com/joshleeeeee/OpenCortex')}
                    className="rounded-xl border border-oc-border bg-oc-bg p-3.5 text-left transition hover:border-oc-accent/50 hover:bg-oc-elevated/40"
                  >
                    <div className="flex items-center justify-between text-[11px] text-oc-muted">
                      <span>{st.aboutHomepageLabel}</span>
                      <ExternalLink className="h-3 w-3" />
                    </div>
                    <div className="mt-1.5 text-xs font-semibold text-oc-accent">
                      {st.aboutHomepageValue}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void openExternalUrl('https://github.com/joshleeeeee/OpenCortex/issues')
                    }
                    className="rounded-xl border border-oc-border bg-oc-bg p-3.5 text-left transition hover:border-oc-accent/50 hover:bg-oc-elevated/40"
                  >
                    <div className="flex items-center justify-between text-[11px] text-oc-muted">
                      <span>{st.aboutFeedbackLabel}</span>
                      <MessageSquarePlus className="h-3 w-3" />
                    </div>
                    <div className="mt-1.5 text-xs font-semibold text-oc-text">
                      {st.aboutFeedbackValue}
                    </div>
                  </button>
                </div>

                <section>
                  <h4 className="mb-2 text-xs font-semibold text-oc-text">
                    {st.aboutShortcutsTitle}
                  </h4>
                  <div className="overflow-hidden rounded-xl border border-oc-border bg-oc-bg divide-y divide-oc-border">
                    {SHORTCUT_META.map((sc) => (
                      <div
                        key={sc.keys}
                        className="flex items-center justify-between px-4 py-2 text-xs"
                      >
                        <span className="text-oc-muted">
                          {messages.cheatsheet.shortcuts[sc.descKey]}
                        </span>
                        <kbd className="rounded-md border border-oc-border bg-oc-elevated px-2 py-0.5 font-mono text-[10px] text-oc-text">
                          {sc.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
