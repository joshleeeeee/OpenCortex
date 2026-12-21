import { useState } from 'react';
import { CheckCircle2, FolderOpen, Loader2 } from 'lucide-react';
import { useI18n } from '../../i18n';
import { switchVault } from '../../services/api';
import { isDesktopApp, pickVaultDirectory } from '../../services/desktop';
import { useAppStore } from '../../stores/useAppStore';

export function VaultSwitchCard() {
  const { messages } = useI18n();
  const vs = messages.vaultSettings;
  const { systemStatus, setSystemStatus } = useAppStore();

  const [draftDir, setDraftDir] = useState(systemStatus?.vaultDir ?? '');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  if (!systemStatus) return null;

  const desktop = isDesktopApp();

  const handleBrowse = async () => {
    const picked = await pickVaultDirectory(draftDir || systemStatus.vaultDir);
    if (picked) setDraftDir(picked);
  };

  const handleApply = async () => {
    const clean = draftDir.trim();
    if (!clean || clean === systemStatus.vaultDir) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await switchVault(clean);
      setSystemStatus({ ...systemStatus, vaultDir: res.vaultDir });
      setFeedback({ ok: true, message: vs.switchedMsg });
      window.setTimeout(() => {
        window.location.reload();
      }, 600);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to switch vault',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
      <div>
        <h4 className="text-xs font-semibold text-oc-text">{vs.sectionTitle}</h4>
        <p className="mt-0.5 text-[11px] leading-relaxed text-oc-muted">{vs.hint}</p>
      </div>

      <div className="rounded-lg border border-oc-border/70 bg-oc-bg px-3 py-2 text-[11px]">
        <span className="text-oc-muted">{vs.currentLabel}: </span>
        <span className="font-mono text-oc-text break-all">{systemStatus.vaultDir || '—'}</span>
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          type="text"
          value={draftDir}
          onChange={(e) => setDraftDir(e.target.value)}
          placeholder={vs.changePlaceholder}
          className="min-w-[180px] flex-1 rounded-xl border border-oc-border bg-oc-bg px-3 py-2 text-xs text-oc-text outline-none focus:border-oc-accent"
        />
        {desktop && (
          <button
            type="button"
            onClick={() => void handleBrowse()}
            className="flex items-center gap-1.5 rounded-xl border border-oc-border bg-oc-bg px-3 py-2 text-xs font-medium text-oc-text transition hover:bg-oc-elevated"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{vs.browse}</span>
          </button>
        )}
        <button
          type="button"
          disabled={busy || !draftDir.trim() || draftDir.trim() === systemStatus.vaultDir}
          onClick={() => void handleApply()}
          className="flex items-center gap-1.5 rounded-xl bg-oc-accent px-3.5 py-2 text-xs font-medium text-white transition hover:bg-oc-accent-hover disabled:opacity-50"
        >
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{busy ? vs.switching : vs.applyBtn}</span>
        </button>
      </div>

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
    </section>
  );
}
