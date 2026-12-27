import { type ReactNode, useEffect, useState } from 'react';
import {
  CalendarCheck2,
  FileText,
  Lock,
  Moon,
  Network,
  Settings,
  Smartphone,
  Sun,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { AppLogo } from './AppLogo';
import { SettingsModal } from '../features/settings/SettingsModal';
import { useI18n } from '../i18n';
import { isDesktopApp } from '../services/desktop';
import { type AppTab, useAppStore } from '../stores/useAppStore';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface NavItem {
  id: AppTab;
  labelKey: 'notes' | 'mindmap' | 'todo';
  icon: typeof FileText;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'notes', labelKey: 'notes', icon: FileText },
  { id: 'mindmap', labelKey: 'mindmap', icon: Network },
  { id: 'todo', labelKey: 'todo', icon: CalendarCheck2 },
];

export function Layout({ children }: { children: ReactNode }) {
  const {
    activeTab,
    setActiveTab,
    connectionStatus,
    resolvedTheme,
    toggleTheme,
    systemStatus,
    clearSessionToken,
    setLocked,
    zenMode,
  } = useAppStore();
  const handleLockNow = () => {
    clearSessionToken();
    setLocked(true);
  };
  const { messages, resolvedLanguage, toggleLanguage } = useI18n();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  const desktopApp = isDesktopApp();

  useEffect(() => {
    if (desktopApp || typeof window === 'undefined') return;
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((window.navigator as unknown as { standalone?: boolean }).standalone);
    setIsStandalone(standalone);

    if ('serviceWorker' in navigator && window.isSecureContext) {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstallPrompt(null);
      setIsStandalone(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [desktopApp]);

  const handleInstallToHome = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstallPrompt(null);
        setIsStandalone(true);
      }
      return;
    }
    setShowInstallGuide(true);
  };

  const isIos =
    typeof navigator !== 'undefined' && /iPad|iPhone|iPod/i.test(navigator.userAgent);

  const statusColor =
    connectionStatus === 'connected'
      ? 'text-emerald-600 dark:text-emerald-400'
      : connectionStatus === 'offline'
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-oc-muted';

  const statusLabel =
    connectionStatus === 'connected'
      ? messages.status.connected
      : connectionStatus === 'offline'
        ? messages.status.offline
        : messages.status.checking;

  const ThemeIcon = resolvedTheme === 'dark' ? Sun : Moon;
  const themeToggleTitle =
    resolvedTheme === 'dark' ? messages.actions.switchToLight : messages.actions.switchToDark;
  const langBadge = resolvedLanguage === 'zh-CN' ? 'EN' : '中';

  return (
    <div className="flex h-full flex-col bg-oc-bg text-oc-text md:flex-row">
      {/* Desktop Left Navigation Rail */}
      {!zenMode && (
      <>
      <aside className="hidden w-16 shrink-0 flex-col items-center justify-between border-r border-oc-border bg-oc-rail py-4 md:flex">
        <div className="flex flex-col items-center gap-2">
          <AppLogo className="mb-4 h-10 w-10 rounded-xl" title="OpenCortex" />
          {NAV_ITEMS.map(({ id, labelKey, icon: Icon }) => {
            const label = messages.nav[labelKey];
            const active = activeTab === id;
            return (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`flex w-14 flex-col items-center gap-1 rounded-xl py-2 text-[11px] leading-tight transition ${
                  active
                    ? 'bg-oc-accent/15 text-oc-accent font-medium'
                    : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                }`}
                title={label}
              >
                <Icon className="h-5 w-5" />
                <span className="max-w-full truncate px-0.5">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            onClick={toggleLanguage}
            className="flex h-8 w-9 items-center justify-center rounded-lg border border-oc-border/70 text-[11px] font-semibold text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
            title={messages.actions.switchLanguage}
            aria-label={messages.actions.switchLanguage}
          >
            {langBadge}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
            title={themeToggleTitle}
            aria-label={themeToggleTitle}
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
          {systemStatus?.hasPassword && (
            <button
              type="button"
              onClick={handleLockNow}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
              title={messages.auth.lockNow}
              aria-label={messages.auth.lockNow}
            >
              <Lock className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
            title={messages.actions.settings}
            aria-label={messages.actions.settings}
          >
            <Settings className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className={`flex flex-col items-center gap-1 text-[10px] ${statusColor}`}
            title={statusLabel}
          >
            {connectionStatus === 'offline' ? (
              <WifiOff className="h-4 w-4" />
            ) : (
              <Wifi className="h-4 w-4" />
            )}
            <span>{statusLabel}</span>
          </button>
        </div>
      </aside>

      {/* Mobile Top Status Bar */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-oc-border bg-oc-rail px-3 py-2 md:hidden">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-tight text-oc-text">
            OpenCortex
          </span>
          <span
            className={`flex shrink-0 items-center ${statusColor}`}
            title={statusLabel}
            aria-label={statusLabel}
          >
            {connectionStatus === 'offline' ? (
              <WifiOff className="h-3.5 w-3.5" />
            ) : (
              <Wifi className="h-3.5 w-3.5" />
            )}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={toggleLanguage}
            className="rounded-lg border border-oc-border/70 px-1.5 py-1 text-[11px] font-semibold text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={messages.actions.switchLanguage}
            aria-label={messages.actions.switchLanguage}
          >
            {langBadge}
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={themeToggleTitle}
            aria-label={themeToggleTitle}
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
          {systemStatus?.hasPassword && (
            <button
              type="button"
              onClick={handleLockNow}
              className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              title={messages.auth.lockNow}
              aria-label={messages.auth.lockNow}
            >
              <Lock className="h-4 w-4" />
            </button>
          )}
          {!desktopApp && !isStandalone && (
            <button
              type="button"
              onClick={() => void handleInstallToHome()}
              className="flex shrink-0 items-center justify-center rounded-lg bg-oc-accent/15 p-1.5 text-oc-accent hover:bg-oc-accent/25"
              title={messages.actions.installPwa}
              aria-label={messages.actions.installPwa}
            >
              <Smartphone className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={messages.actions.settings}
            aria-label={messages.actions.settings}
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>
      </>
      )}

      {/* Main Content */}
      <main className="flex-1 min-h-0 overflow-hidden">{children}</main>

      {/* Mobile Bottom Tab Bar */}
      {!zenMode && (
      <nav className="flex shrink-0 border-t border-oc-border bg-oc-rail pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV_ITEMS.map(({ id, labelKey, icon: Icon }) => {
          const label = messages.nav[labelKey];
          const active = activeTab === id;
          return (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`flex flex-1 flex-col items-center gap-1 py-2.5 text-xs transition ${
                active ? 'text-oc-accent font-medium' : 'text-oc-muted'
              }`}
            >
              <Icon className="h-5 w-5" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
      )}

      {/* Redesigned Settings Center */}
      <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />

      {/* Mobile Add-to-Home-Screen Guide Modal (for iOS Safari / HTTP LAN) */}
      {showInstallGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[1px]"
          onClick={() => setShowInstallGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-oc-border bg-oc-bg p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-oc-text">
                <Smartphone className="h-4 w-4 text-oc-accent" />
                <span>{messages.actions.installPwaGuideTitle}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallGuide(false)}
                className="rounded-lg p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-oc-muted">
              {isIos
                ? messages.actions.installPwaGuideIos
                : messages.actions.installPwaGuideAndroid}
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setShowInstallGuide(false)}
                className="rounded-xl bg-oc-accent px-4 py-1.5 text-xs font-medium text-white hover:bg-oc-accent-hover"
              >
                {messages.actions.close}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
