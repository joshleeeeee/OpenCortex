import { useState } from 'react';
import { Eye, EyeOff, FolderOpen, Loader2, Lock, Monitor, Moon, Sun } from 'lucide-react';
import { useI18n } from '../../i18n';
import { submitSetup } from '../../services/api';
import { isDesktopApp, pickVaultDirectory } from '../../services/desktop';
import { type SystemStatus, useAppStore } from '../../stores/useAppStore';

interface SetupWizardProps {
  status: SystemStatus;
  onComplete: (nextStatus: SystemStatus) => void;
}

export function SetupWizard({ status, onComplete }: SetupWizardProps) {
  const { messages, resolvedLanguage, toggleLanguage } = useI18n();
  const ob = messages.onboarding;
  const { activePresetId, selectPreset, setSessionToken, setSystemStatus } = useAppStore();

  const [vaultDir, setVaultDir] = useState(status.defaultVaultDir || '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const desktop = isDesktopApp();

  const handleBrowse = async () => {
    const picked = await pickVaultDirectory(vaultDir || status.defaultVaultDir);
    if (picked) setVaultDir(picked);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const pwd = password.trim();
    const confirm = confirmPassword.trim();
    if (pwd && pwd !== confirm) {
      setError(ob.passwordMismatch);
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitSetup({
        vaultDir: vaultDir.trim() || status.defaultVaultDir,
        password: pwd,
      });
      if (res.token) {
        setSessionToken(res.token, true);
      }
      setSystemStatus(res.status);
      onComplete(res.status);
    } catch (err) {
      setError(err instanceof Error ? err.message : ob.errorGeneric);
    } finally {
      setSubmitting(false);
    }
  };

  const themeOptions: Array<{
    id: 'snow-minimal' | 'midnight-slate' | 'oled-black';
    label: string;
    icon: typeof Sun;
  }> = [
    { id: 'snow-minimal', label: ob.themeLight, icon: Sun },
    { id: 'midnight-slate', label: ob.themeDark, icon: Moon },
    { id: 'oled-black', label: ob.themeOled, icon: Monitor },
  ];

  return (
    <div className="flex min-h-full w-full items-center justify-center bg-oc-bg p-4 text-oc-text">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg rounded-2xl border border-oc-border bg-oc-rail p-7 shadow-2xl shadow-black/15"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <img
              src="/appicon.png"
              alt="OpenCortex"
              className="h-12 w-12 shrink-0 rounded-2xl object-contain shadow-sm"
              draggable={false}
            />
            <div>
              <h1 className="text-lg font-bold tracking-tight text-oc-text">{ob.title}</h1>
              <p className="mt-0.5 text-xs leading-relaxed text-oc-muted">{ob.subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleLanguage}
            className="shrink-0 rounded-lg border border-oc-border px-2.5 py-1 text-xs font-semibold text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
          >
            {resolvedLanguage === 'zh-CN' ? 'EN' : '中'}
          </button>
        </div>

        <div className="mt-6 space-y-5">
          {/* Vault Directory */}
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-oc-text">
              {ob.vaultLabel}
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={vaultDir}
                onChange={(e) => setVaultDir(e.target.value)}
                className="min-w-0 flex-1 rounded-xl border border-oc-border bg-oc-bg px-3.5 py-2.5 text-xs text-oc-text outline-none focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
              />
              {desktop && (
                <button
                  type="button"
                  onClick={() => void handleBrowse()}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl border border-oc-border bg-oc-bg px-3.5 py-2.5 text-xs font-medium text-oc-text transition hover:bg-oc-elevated"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>{ob.browse}</span>
                </button>
              )}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-oc-muted">{ob.vaultHint}</p>
          </div>

          {/* Optional Password */}
          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-oc-text">
              <Lock className="h-3.5 w-3.5 text-oc-muted" />
              <span>{ob.passwordLabel}</span>
            </label>
            <div className="space-y-2">
              <div className="relative flex items-center">
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={ob.passwordPlaceholder}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-oc-border bg-oc-bg py-2.5 pl-3.5 pr-10 text-xs text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd((v) => !v)}
                  className="absolute right-2.5 rounded-md p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
                >
                  {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
              {password.trim().length > 0 && (
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder={ob.confirmPasswordPlaceholder}
                  autoComplete="new-password"
                  className="w-full rounded-xl border border-oc-border bg-oc-bg px-3.5 py-2.5 text-xs text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                />
              )}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-oc-muted">{ob.passwordHint}</p>
          </div>

          {/* Theme */}
          <div>
            <span className="mb-1.5 block text-xs font-semibold text-oc-text">{ob.themeLabel}</span>
            <div className="grid grid-cols-3 gap-2">
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const active = activePresetId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => selectPreset(opt.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-xs font-medium transition ${
                      active
                        ? 'border-oc-accent bg-oc-accent/12 text-oc-accent'
                        : 'border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated/60'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-oc-accent py-2.5 text-sm font-semibold text-white transition hover:bg-oc-accent-hover disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{submitting ? ob.starting : ob.startBtn}</span>
          </button>
        </div>
      </form>
    </div>
  );
}
