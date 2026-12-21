import { useState } from 'react';
import { CheckCircle2, Download, ExternalLink, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import { useI18n } from '../../i18n';
import { checkForUpdates, type UpdateCheckResponse } from '../../services/api';
import {
  downloadAndInstallUpdate,
  isDesktopApp,
  openExternalUrl,
} from '../../services/desktop';
import { useAppStore } from '../../stores/useAppStore';

export function UpdateCheckerCard() {
  const { messages, t } = useI18n();
  const up = messages.update;
  const systemStatus = useAppStore((s) => s.systemStatus);

  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [result, setResult] = useState<UpdateCheckResponse | null>(null);
  const [error, setError] = useState('');
  const [installNotice, setInstallNotice] = useState('');

  const desktop = isDesktopApp();
  const currentVersion = result?.currentVersion || systemStatus?.version || '0.1.0';

  const handleCheck = async () => {
    setChecking(true);
    setError('');
    setInstallNotice('');
    try {
      const res = await checkForUpdates(true);
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : up.checkFailed);
    } finally {
      setChecking(false);
    }
  };

  const handleInstall = async () => {
    if (!result) return;
    if (desktop && result.assetUrl && result.assetName) {
      setInstalling(true);
      setError('');
      try {
        const started = await downloadAndInstallUpdate(result.assetUrl, result.assetName);
        if (started) {
          setInstallNotice(up.installStarted);
          return;
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : up.checkFailed);
        return;
      } finally {
        setInstalling(false);
      }
    }
    if (result.releaseUrl) {
      await openExternalUrl(result.releaseUrl);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h4 className="text-xs font-semibold text-oc-text">{up.sectionTitle}</h4>
          <p className="mt-0.5 text-[11px] text-oc-muted tabular-nums">
            {up.currentVersion}: <span className="font-mono text-oc-text">v{currentVersion}</span>
          </p>
        </div>
        <button
          type="button"
          disabled={checking}
          onClick={() => void handleCheck()}
          className="flex shrink-0 items-center gap-1.5 rounded-xl border border-oc-border bg-oc-bg px-3.5 py-2 text-xs font-medium text-oc-text transition hover:bg-oc-elevated disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
          <span>{checking ? up.checking : up.checkBtn}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
          {error}
        </div>
      )}

      {result && !result.hasUpdate && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-500/12 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>
            {up.upToDate} (v{result.latestVersion})
          </span>
        </div>
      )}

      {result && result.hasUpdate && (
        <div className="space-y-3 rounded-xl border border-oc-accent/35 bg-oc-accent/8 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-oc-accent">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t(up.newAvailable, { version: result.latestVersion })}</span>
            </div>
            <button
              type="button"
              disabled={installing}
              onClick={() => void handleInstall()}
              className="flex items-center gap-1.5 rounded-xl bg-oc-accent px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-oc-accent-hover disabled:opacity-60"
            >
              {installing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : desktop && result.assetUrl ? (
                <Download className="h-3.5 w-3.5" />
              ) : (
                <ExternalLink className="h-3.5 w-3.5" />
              )}
              <span>
                {installing
                  ? up.installing
                  : desktop && result.assetUrl
                    ? up.installBtn
                    : up.openReleaseBtn}
              </span>
            </button>
          </div>
          {result.releaseNotes && (
            <div className="max-h-40 overflow-y-auto rounded-lg border border-oc-border/70 bg-oc-bg p-2.5 text-[11px] leading-relaxed text-oc-muted whitespace-pre-wrap">
              {result.releaseNotes}
            </div>
          )}
          {installNotice && (
            <div className="rounded-lg bg-emerald-500/15 px-2.5 py-1.5 text-[11px] text-emerald-600 dark:text-emerald-300">
              {installNotice}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
