import { useEffect, useState } from 'react';
import { CheckCircle2, Eye, EyeOff, Loader2, Lock, ShieldCheck } from 'lucide-react';
import { useI18n } from '../../i18n';
import { changePassword, updateSystemPreferences } from '../../services/api';
import {
  getAutoStartDesktop,
  isDesktopApp,
  setAutoStartDesktop,
  syncCloseToTray,
} from '../../services/desktop';
import { useAppStore } from '../../stores/useAppStore';

export function SecuritySettingsCard() {
  const { messages } = useI18n();
  const au = messages.auth;
  const { systemStatus, setSystemStatus, setSessionToken } = useAppStore();

  const hasPassword = Boolean(systemStatus?.hasPassword);
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [prefsBusy, setPrefsBusy] = useState(false);
  const [autoStart, setAutoStart] = useState(false);

  const desktopApp = isDesktopApp();

  useEffect(() => {
    if (!desktopApp) return;
    let active = true;
    void getAutoStartDesktop().then((val) => {
      if (active) setAutoStart(val);
    });
    return () => {
      active = false;
    };
  }, [desktopApp]);

  const handleToggleAutoStart = async (next: boolean) => {
    setPrefsBusy(true);
    setFeedback(null);
    try {
      await setAutoStartDesktop(next);
      setAutoStart(next);
      setFeedback({ ok: true, message: au.prefsSaved });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : au.passwordWrongCurrent,
      });
    } finally {
      setPrefsBusy(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const trimmedNew = newPwd.trim();
    if (trimmedNew && trimmedNew !== confirmPwd.trim()) {
      setFeedback({ ok: false, message: au.passwordMismatch });
      return;
    }

    setBusy(true);
    try {
      const res = await changePassword(currentPwd, trimmedNew);
      if (systemStatus) {
        setSystemStatus({ ...systemStatus, hasPassword: res.hasPassword });
      }
      if (res.hasPassword && res.token) {
        setSessionToken(res.token, true);
      }
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      setFeedback({
        ok: true,
        message: res.hasPassword ? au.passwordSaved : au.passwordDisabledMsg,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setFeedback({
        ok: false,
        message: msg.toLowerCase().includes('incorrect') ? au.passwordWrongCurrent : msg || au.passwordWrongCurrent,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleCloseToTray = async (next: boolean) => {
    setPrefsBusy(true);
    setFeedback(null);
    try {
      const res = await updateSystemPreferences({ closeToTray: next });
      await syncCloseToTray(res.closeToTray);
      if (systemStatus) {
        setSystemStatus({ ...systemStatus, closeToTray: res.closeToTray });
      }
      setFeedback({ ok: true, message: au.prefsSaved });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : au.passwordWrongCurrent,
      });
    } finally {
      setPrefsBusy(false);
    }
  };

  const showDesktopPrefs = isDesktopApp() || Boolean(systemStatus?.desktopMode);

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-oc-text">
              {hasPassword ? (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Lock className="h-3.5 w-3.5 text-oc-muted" />
              )}
              <span>{au.securitySectionTitle}</span>
            </h4>
            <p className="mt-0.5 text-[11px] leading-relaxed text-oc-muted">{au.securityDesc}</p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
              hasPassword
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                : 'bg-oc-elevated text-oc-muted'
            }`}
          >
            {hasPassword ? au.securityEnabled : au.securityDisabled}
          </span>
        </div>

        <form onSubmit={handleSavePassword} className="space-y-2.5 pt-1">
          {hasPassword && (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-oc-muted">
                {au.currentPasswordLabel}
              </label>
              <input
                type={showPwd ? 'text' : 'password'}
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                autoComplete="current-password"
                className="w-full rounded-xl border border-oc-border bg-oc-bg px-3 py-2 text-xs text-oc-text outline-none focus:border-oc-accent"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-[11px] font-medium text-oc-muted">
              {au.newPasswordLabel}
            </label>
            <div className="relative flex items-center">
              <input
                type={showPwd ? 'text' : 'password'}
                value={newPwd}
                onChange={(e) => setNewPwd(e.target.value)}
                autoComplete="new-password"
                className="w-full rounded-xl border border-oc-border bg-oc-bg py-2 pl-3 pr-9 text-xs text-oc-text outline-none focus:border-oc-accent"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                className="absolute right-2 rounded-md p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              >
                {showPwd ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {newPwd.trim().length > 0 && (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-oc-muted">
                {au.confirmNewPasswordLabel}
              </label>
              <input
                type={showPwd ? 'text' : 'password'}
                value={confirmPwd}
                onChange={(e) => setConfirmPwd(e.target.value)}
                autoComplete="new-password"
                className="w-full rounded-xl border border-oc-border bg-oc-bg px-3 py-2 text-xs text-oc-text outline-none focus:border-oc-accent"
              />
            </div>
          )}

          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-xl px-3 py-2 text-xs ${
                feedback.ok
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                  : 'bg-rose-500/15 text-rose-600 dark:text-rose-300'
              }`}
            >
              {feedback.ok && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
              <span>{feedback.message}</span>
            </div>
          )}

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={busy}
              className="flex items-center gap-1.5 rounded-xl bg-oc-accent px-4 py-2 text-xs font-medium text-white transition hover:bg-oc-accent-hover disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              <span>{newPwd.trim() === '' && hasPassword ? au.disablePasswordBtn : au.updatePasswordBtn}</span>
            </button>
          </div>
        </form>
      </section>

      {showDesktopPrefs && (
        <section className="space-y-4 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
          <h4 className="text-xs font-semibold text-oc-text">{au.desktopSectionTitle}</h4>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-oc-text">{au.closeToTrayLabel}</div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-oc-muted">
                {au.closeToTrayDesc}
              </p>
            </div>
            <button
              type="button"
              disabled={prefsBusy}
              onClick={() => void handleToggleCloseToTray(!(systemStatus?.closeToTray ?? true))}
              className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                (systemStatus?.closeToTray ?? true) ? 'bg-oc-accent' : 'bg-oc-border'
              }`}
            >
              <span
                className={`block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                  (systemStatus?.closeToTray ?? true) ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
          {desktopApp && (
            <>
              <div className="h-px bg-oc-border" />
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-oc-text">{au.autoStartLabel}</div>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-oc-muted">
                    {au.autoStartDesc}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={prefsBusy}
                  onClick={() => void handleToggleAutoStart(!autoStart)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition ${
                    autoStart ? 'bg-oc-accent' : 'bg-oc-border'
                  }`}
                >
                  <span
                    className={`block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      autoStart ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
