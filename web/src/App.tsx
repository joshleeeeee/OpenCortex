import { useCallback, useEffect, useRef, useState } from 'react';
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
import { isDesktopApp } from './services/desktop';
import { type SystemStatus, useAppStore } from './stores/useAppStore';

export default function App() {
  const {
    activeTab,
    systemStatus,
    locked,
    setSystemStatus,
    setLocked,
    setConnectionStatus,
  } = useAppStore();
  const [bootstrapping, setBootstrapping] = useState(true);
  const [zoomHud, setZoomHud] = useState<number | null>(null);
  const zoomTimerRef = useRef<number | null>(null);

  const bootstrap = useCallback(async () => {
    setBootstrapping(true);
    try {
      const status = await fetchSystemStatus();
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
      setConnectionStatus('offline');
      setLocked(false);
    } finally {
      setBootstrapping(false);
    }
  }, [setConnectionStatus, setLocked, setSystemStatus]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Auto-collapse right overlay panels when entering mobile viewport so content is never obscured.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const collapseOnMobile = (matches: boolean) => {
      if (matches) {
        useAppStore.setState({ rightPanel: 'none', mindmapInspectorOpen: false });
      }
    };
    collapseOnMobile(mq.matches);
    const onChange = (e: MediaQueryListEvent) => collapseOnMobile(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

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
      // Block leftover browser shortcuts in desktop WebView2 so the app feels 100% native
      if (isDesktopApp()) {
        const keyLower = e.key.toLowerCase();
        if (
          e.key === 'F5' ||
          ((e.ctrlKey || e.metaKey) && !e.altKey && (keyLower === 'r' || keyLower === 'p'))
        ) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
      }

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
  } else if (systemStatus && !systemStatus.initialized) {
    content = <SetupWizard status={systemStatus} onComplete={handleSetupComplete} />;
  } else if (locked) {
    content = <LockScreen onUnlocked={() => setLocked(false)} />;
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
      <GlobalContextMenu />
      {zoomHud !== null && (
        <div
          style={{ fontSize: '12px' }}
          className="pointer-events-none fixed bottom-6 left-1/2 z-[10001] flex -translate-x-1/2 items-center gap-2 rounded-full border border-oc-border bg-oc-elevated/95 px-3.5 py-1.5 font-medium text-oc-text shadow-lg shadow-black/30 backdrop-blur-md"
        >
          <span className="tabular-nums">{zoomHud}%</span>
          <span className="text-oc-muted">· Ctrl+0</span>
        </div>
      )}
    </div>
  );
}
