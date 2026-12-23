import { shortcutLabel } from './services/shortcuts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { ServerConnection } from './features/onboarding/ServerConnection';
import { probeServer } from './services/mobileServer';
import { Loader2 } from 'lucide-react';
import { GlobalContextMenu } from './components/GlobalContextMenu';
import { Layout } from './components/Layout';
import { TitleBar } from './components/TitleBar';
import { LockScreen } from './features/auth/LockScreen';
import { MindMapPage } from './features/mindmap/MindMapPage';
import { NotesPage } from './features/notes/NotesPage';
import { SetupWizard } from './features/onboarding/SetupWizard';
import { TodoPage } from './features/todo/TodoPage';
import { fetchSystemStatus, verifyAuth } from './services/api';
import { type SystemStatus, useAppStore } from './stores/useAppStore';

const ios = Capacitor.getPlatform() === 'ios';

export default function App() {
  const {
    activeTab,
    systemStatus,
    locked,
    setSystemStatus,
    setLocked,
    setConnectionStatus,
  } = useAppStore();
  const [connect, setConnect] = useState<'open' | 'failed' | 'setup' | null>(null);
  const [bootstrapping, setBootstrapping] = useState(true);
  const [zoomHud, setZoomHud] = useState<number | null>(null);
  const zoomTimerRef = useRef<number | null>(null);

  const bootstrap = useCallback(async () => {
    setBootstrapping(true);
    try {
      const { serverUrl } = useAppStore.getState();
      if (ios && !serverUrl) {
        setConnect('open');
        return;
      }
      const status = ios ? await probeServer(serverUrl) : await fetchSystemStatus();
      if (ios && !status.initialized) {
        setConnect('setup');
        return;
      }
      setSystemStatus(status);
      setConnectionStatus('connected');

      if (!status.initialized) {
        setLocked(false);
        return;
      }

      if (status.hasPassword || status.hasStaticToken) {
        const token = useAppStore.getState().authToken;
        if (!token) {
          setLocked(true);
          return;
        }
        try {
          await verifyAuth();
          setLocked(false);
        } catch {
          setLocked(true);
        }
      } else {
        setLocked(false);
      }
    } catch {
      if (ios) setConnect('failed');
      setConnectionStatus('offline');
      setLocked(false);
    } finally {
      setBootstrapping(false);
    }
  }, [setConnectionStatus, setLocked, setSystemStatus]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    const rt = (
      window as unknown as {
        runtime?: { EventsOn?: (event: string, cb: () => void) => () => void };
      }
    ).runtime;
    if (!rt?.EventsOn) return;
    return rt.EventsOn('opencortex:lock', () => {
      const st = useAppStore.getState();
      if (st.systemStatus?.hasPassword) {
        st.clearSessionToken();
        st.setLocked(true);
      }
    });
  }, []);

  useEffect(() => {
    const showHud = () => {
      const pct = Math.round(useAppStore.getState().uiZoom * 100);
      setZoomHud(pct);
      if (zoomTimerRef.current !== null) {
        window.clearTimeout(zoomTimerRef.current);
      }
      zoomTimerRef.current = window.setTimeout(() => {
        setZoomHud(null);
      }, 1200);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const st = useAppStore.getState();
      if (e.key === '+' || e.key === '=' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        e.stopPropagation();
        st.zoomInUi();
        showHud();
      } else if (e.key === '-' || e.key === '_' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        e.stopPropagation();
        st.zoomOutUi();
        showHud();
      } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') {
        e.preventDefault();
        e.stopPropagation();
        st.resetUiZoom();
        showHud();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (zoomTimerRef.current !== null) {
        window.clearTimeout(zoomTimerRef.current);
      }
    };
  }, []);

  const handleSetupComplete = (nextStatus: SystemStatus) => {
    setSystemStatus(nextStatus);
    setLocked(false);
    setConnectionStatus('connected');
  };

  let content: JSX.Element;
  if (bootstrapping) {
    content = (
      <div className="flex h-full w-full items-center justify-center bg-oc-bg text-oc-muted">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  } else if (connect) {
    content = (
      <div className="h-full overflow-auto p-4">
        <div className="flex min-h-full items-center">
          <ServerConnection initialError={connect === 'open' ? undefined : connect} />
        </div>
      </div>
    );
  } else if (systemStatus && !systemStatus.initialized) {
    content = <SetupWizard status={systemStatus} onComplete={handleSetupComplete} />;
  } else if (locked) {
    content = <LockScreen onUnlocked={() => setLocked(false)} onChangeServer={ios ? () => setConnect('open') : undefined} />;
  } else {
    content = (
      <Layout>
        {activeTab === 'notes' && <NotesPage />}
        {activeTab === 'mindmap' && <MindMapPage />}
        {activeTab === 'todo' && <TodoPage />}
      </Layout>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-oc-bg">
      <TitleBar />
      <div className="min-h-0 flex-1 overflow-hidden">{content}</div>
      {!ios && <GlobalContextMenu />}
      {zoomHud !== null && (
        <div
          style={{ fontSize: '12px' }}
          className="pointer-events-none fixed bottom-6 left-1/2 z-[10001] flex -translate-x-1/2 items-center gap-2 rounded-full border border-oc-border bg-oc-elevated/95 px-3.5 py-1.5 font-medium text-oc-text shadow-lg shadow-black/30 backdrop-blur-md"
        >
          <span className="tabular-nums">{zoomHud}%</span>
          <span className="text-oc-muted">· {shortcutLabel('Ctrl+0')}</span>
        </div>
      )}
    </div>
  );
}
