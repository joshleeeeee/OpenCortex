import { useEffect } from 'react';
import { GlobalContextMenu } from './components/GlobalContextMenu';
import { Layout } from './components/Layout';
import { MindMapPage } from './features/mindmap/MindMapPage';
import { NotesPage } from './features/notes/NotesPage';
import { TodoPage } from './features/todo/TodoPage';
import { checkHealth } from './services/api';
import { useAppStore } from './stores/useAppStore';

export default function App() {
  const { activeTab, setConnectionStatus } = useAppStore();

  useEffect(() => {
    let active = true;
    checkHealth()
      .then(() => {
        if (active) setConnectionStatus('connected');
      })
      .catch(() => {
        if (active) setConnectionStatus('offline');
      });
    return () => {
      active = false;
    };
  }, [setConnectionStatus]);

  return (
    <Layout>
      {activeTab === 'notes' && <NotesPage />}
      {activeTab === 'mindmap' && <MindMapPage />}
      {activeTab === 'todo' && <TodoPage />}
      <GlobalContextMenu />
    </Layout>
  );
}
