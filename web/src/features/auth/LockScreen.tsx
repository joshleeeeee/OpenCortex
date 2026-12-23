import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, Loader2, Lock } from 'lucide-react';
import { useI18n } from '../../i18n';
import { loginWithPassword } from '../../services/api';
import { useAppStore } from '../../stores/useAppStore';

interface LockScreenProps {
  onChangeServer?: () => void;
  onUnlocked: () => void;
}

export function LockScreen({ onUnlocked, onChangeServer }: LockScreenProps) {
  const { messages } = useI18n();
  const au = messages.auth;
  const setSessionToken = useAppStore((s) => s.setSessionToken);

  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim() || submitting) return;
    setError('');
    setSubmitting(true);
    try {
      const res = await loginWithPassword(password, remember);
      setSessionToken(res.token, remember);
      onUnlocked();
    } catch {
      setError(au.wrongPassword);
      inputRef.current?.select();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-full w-full items-center justify-center bg-oc-bg p-4 text-oc-text">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-oc-border bg-oc-rail p-7 shadow-2xl shadow-black/20"
      >
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-oc-accent text-white shadow-sm">
            <Lock className="h-5 w-5" />
          </div>
          <h1 className="text-base font-bold text-oc-text">{au.lockTitle}</h1>
          <p className="mt-1 text-xs text-oc-muted">{au.lockSubtitle}</p>
        </div>

        <div className="mt-6 space-y-4">
          <div className="relative flex items-center">
            <input
              ref={inputRef}
              type={showPwd ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={au.passwordPlaceholder}
              autoComplete="current-password"
              className="w-full rounded-xl border border-oc-border bg-oc-bg py-2.5 pl-3.5 pr-10 text-sm text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
            />
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              className="absolute right-2.5 rounded-md p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            >
              {showPwd ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-oc-muted select-none">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-oc-border accent-oc-accent"
            />
            <span>{au.rememberMe}</span>
          </label>

          {error && (
            <div className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !password.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-oc-accent py-2.5 text-sm font-semibold text-white transition hover:bg-oc-accent-hover disabled:opacity-50"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{submitting ? au.unlocking : au.unlockBtn}</span>
          </button>
          {onChangeServer && (
            <button type="button" disabled={submitting} onClick={onChangeServer}
              className="w-full py-3 text-sm text-oc-accent">
              {messages.mobileServer.change}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
