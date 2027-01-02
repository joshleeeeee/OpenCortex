import { useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Loader2,
} from 'lucide-react';
import { useI18n } from '../../i18n';
import { getVaultExportUrl, migrateVault, switchVault } from '../../services/api';
import {
  exportVaultZipDesktop,
  isDesktopApp,
  pickVaultDirectory,
  revealInFileExplorer,
} from '../../services/desktop';
import { useAppStore } from '../../stores/useAppStore';

export function VaultSwitchCard() {
  const { messages, t } = useI18n();
  const vs = messages.vaultSettings;
  const { systemStatus, setSystemStatus } = useAppStore();

  const [draftDir, setDraftDir] = useState(systemStatus?.vaultDir ?? '');
  const [removeSource, setRemoveSource] = useState(true);
  const [busyAction, setBusyAction] = useState<'migrate' | 'switch' | 'export' | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  if (!systemStatus) return null;

  const desktop = isDesktopApp();
  const hasNewTarget = Boolean(draftDir.trim() && draftDir.trim() !== systemStatus.vaultDir);

  const handleBrowse = async () => {
    const picked = await pickVaultDirectory(draftDir || systemStatus.vaultDir);
    if (picked) setDraftDir(picked);
  };

  const handleMigrate = async () => {
    const clean = draftDir.trim();
    if (!clean || clean === systemStatus.vaultDir) return;
    setBusyAction('migrate');
    setFeedback(null);
    try {
      const res = await migrateVault(clean, removeSource);
      setSystemStatus({ ...systemStatus, vaultDir: res.vaultDir });
      setFeedback({
        ok: true,
        message: t(vs.migratedMsg, { files: res.filesCopied }),
      });
      window.setTimeout(() => {
        window.location.reload();
      }, 900);
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to migrate vault',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSwitchOnly = async () => {
    const clean = draftDir.trim();
    if (!clean || clean === systemStatus.vaultDir) return;
    setBusyAction('switch');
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
      setBusyAction(null);
    }
  };

  const handleExportZip = async () => {
    setBusyAction('export');
    setFeedback(null);
    try {
      if (desktop) {
        const savedPath = await exportVaultZipDesktop();
        if (savedPath) {
          setFeedback({ ok: true, message: `${vs.exportedMsg} ${savedPath}` });
        }
        return;
      }
      const url = getVaultExportUrl();
      const a = document.createElement('a');
      a.href = url;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setFeedback({ ok: true, message: vs.exportedMsg });
    } catch (err) {
      setFeedback({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to export backup',
      });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="space-y-3 rounded-xl border border-oc-border bg-oc-sidebar/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <h4 className="text-xs font-semibold text-oc-text">{vs.sectionTitle}</h4>
          <p className="mt-0.5 text-[11px] leading-relaxed text-oc-muted">{vs.hint}</p>
        </div>
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => void handleExportZip()}
          className="flex shrink-0 items-center gap-1.5 rounded-xl border border-oc-border bg-oc-bg px-3 py-1.5 text-xs font-medium text-oc-text transition hover:bg-oc-elevated disabled:opacity-50"
        >
          {busyAction === 'export' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-oc-accent" />
          ) : (
            <Archive className="h-3.5 w-3.5 text-oc-accent" />
          )}
          <span>{busyAction === 'export' ? vs.exportingZip : vs.exportZipBtn}</span>
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-lg border border-oc-border/70 bg-oc-bg px-3 py-2 text-[11px]">
        <div className="min-w-0 flex-1 break-all">
          <span className="text-oc-muted">{vs.currentLabel}: </span>
          <span className="font-mono text-oc-text">{systemStatus.vaultDir || '—'}</span>
        </div>
        {desktop && (
          <button
            type="button"
            onClick={() => void revealInFileExplorer('', '').catch(() => undefined)}
            className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] text-oc-accent hover:bg-oc-elevated"
            title={vs.openCurrent}
          >
            <ExternalLink className="h-3 w-3" />
            <span>{vs.openCurrent}</span>
          </button>
        )}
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
            disabled={busyAction !== null}
            onClick={() => void handleBrowse()}
            className="flex items-center gap-1.5 rounded-xl border border-oc-border bg-oc-bg px-3 py-2 text-xs font-medium text-oc-text transition hover:bg-oc-elevated disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{vs.browse}</span>
          </button>
        )}
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-oc-muted select-none">
        <input
          type="checkbox"
          checked={removeSource}
          onChange={(e) => setRemoveSource(e.target.checked)}
          className="h-3.5 w-3.5 rounded accent-oc-accent"
        />
        <span>{vs.removeSourceLabel}</span>
      </label>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={busyAction !== null || !hasNewTarget}
          onClick={() => void handleSwitchOnly()}
          className="flex items-center gap-1.5 rounded-xl border border-oc-border bg-oc-bg px-3.5 py-2 text-xs font-medium text-oc-text transition hover:bg-oc-elevated disabled:opacity-50"
        >
          {busyAction === 'switch' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{busyAction === 'switch' ? vs.switching : vs.applyBtn}</span>
        </button>
        <button
          type="button"
          disabled={busyAction !== null || !hasNewTarget}
          onClick={() => void handleMigrate()}
          className="flex items-center gap-1.5 rounded-xl bg-oc-accent px-3.5 py-2 text-xs font-medium text-white transition hover:bg-oc-accent-hover disabled:opacity-50"
        >
          {busyAction === 'migrate' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ArrowRightLeft className="h-3.5 w-3.5" />
          )}
          <span>{busyAction === 'migrate' ? vs.migrating : vs.migrateBtn}</span>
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
