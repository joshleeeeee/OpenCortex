import { useState } from 'react';
import { useI18n } from '../../i18n';
import { probeServer, serverAddress } from '../../services/mobileServer';
import { useAppStore } from '../../stores/useAppStore';

export function ServerConnection({ initialError }: { initialError?: 'failed' | 'setup' }) {
  const { messages } = useI18n();
  const copy = messages.mobileServer;
  const [address, setAddress] = useState(() => useAppStore.getState().serverUrl);
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const origin = serverAddress(address);
      const status = await probeServer(origin);
      if (!status.initialized) {
        setError('setup');
        return;
      }
      const store = useAppStore.getState();
      if (origin !== store.serverUrl) store.clearSessionToken();
      store.setServerUrl(origin);
      // Reset open documents and in-memory stores before loading a new server.
      window.location.reload();
    } catch {
      setError('failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={connect} className="mx-auto w-full max-w-sm space-y-4 rounded-2xl border border-oc-border bg-oc-rail p-5">
      <h1 className="text-lg font-semibold">{copy.title}</h1>
      <p className="text-sm text-oc-muted">{copy.hint}</p>
      <label className="block text-sm">
        {messages.settings.serverUrlLabel}
        <input
          className="mt-2 w-full rounded-xl border border-oc-border bg-oc-bg p-3 text-base"
          type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          placeholder="https://mac.local:8090" required disabled={busy}
          value={address} onChange={(e) => setAddress(e.target.value)}
        />
      </label>
      {error && <p role="alert" className="text-sm text-rose-500">{copy[error]}</p>}
      <button type="submit" disabled={busy || !address.trim()}
        className="w-full rounded-xl bg-oc-accent p-3 text-sm font-medium text-white disabled:opacity-50">
        {busy ? messages.status.checking : copy.connect}
      </button>
    </form>
  );
}
