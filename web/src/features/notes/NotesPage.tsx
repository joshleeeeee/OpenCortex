import { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Loader2, Menu, PanelLeftOpen, Search, X } from 'lucide-react';
import {
  createNoteEntry,
  deleteNoteEntry,
  fetchNoteFile,
  fetchNotesTree,
  moveNoteEntry,
  type NoteTreeNode,
  reindexNotes,
  saveNoteFile,
  searchNotes,
  type SearchResult,
  type TreeSortMode,
} from '../../services/notesApi';
import { useAppStore } from '../../stores/useAppStore';
import { ResizeHandle } from '../../components/ResizeHandle';
import { useI18n } from '../../i18n';
import { FileTree } from './FileTree';
import { ImageLightbox } from './ImageLightbox';
import { NoteEditor } from './NoteEditor';

function findFirstFile(nodes: NoteTreeNode[]): string | null {
  for (const n of nodes) {
    if (n.type === 'file') return n.path;
    if (n.children) {
      const nested = findFirstFile(n.children);
      if (nested) return nested;
    }
  }
  return null;
}

function parentDirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function HighlightedSnippet({ text, query }: { text: string; query: string }) {
  const trimmed = query.trim();
  if (!trimmed) return <>{text}</>;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escaped})`, 'ig');
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="oc-mark">
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </>
  );
}

export function NotesPage() {
  const { messages, t } = useI18n();
  const sidebarCollapsed = useAppStore((s) => s.notesSidebarCollapsed);
  const zenMode = useAppStore((s) => s.zenMode);
  const toggleDesktopSidebar = useAppStore((s) => s.toggleNotesSidebar);
  const setDesktopSidebarCollapsed = useAppStore((s) => s.setNotesSidebarCollapsed);
  const sidebarWidth = useAppStore((s) => s.sidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setSidebarWidth);
  const lastNotePath = useAppStore((s) => s.lastNotePath);
  const setLastNotePath = useAppStore((s) => s.setLastNotePath);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  const [sortMode, setSortMode] = useState<TreeSortMode>('name');
  const [tree, setTree] = useState<NoteTreeNode[]>([]);
  const [activeNote, setActiveNote] = useState<{
    path: string;
    content: string;
    mtime: number;
  } | null>(null);
  const [targetLine, setTargetLine] = useState<{ line: number; nonce: number } | null>(null);

  const [loadingTree, setLoadingTree] = useState(true);
  const [refreshingTree, setRefreshingTree] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [loadingNote, setLoadingNote] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [lightbox, setLightbox] = useState<{ url: string; alt: string } | null>(null);

  const refreshTree = useCallback(
    async (sort: TreeSortMode = sortMode) => {
      try {
        const res = await fetchNotesTree(sort);
        setTree(res.items ?? []);
        setErrorMsg(null);
        return res.items ?? [];
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : messages.notesPage.loadTreeError);
        return [];
      } finally {
        setLoadingTree(false);
      }
    },
    [sortMode, messages.notesPage.loadTreeError]
  );

  const openNote = useCallback(async (path: string, line?: number) => {
    setLoadingNote(true);
    setErrorMsg(null);
    try {
      const file = await fetchNoteFile(path);
      setActiveNote({
        path: file.path,
        content: file.content,
        mtime: file.mtime,
      });
      setLastNotePath(file.path);
      if (line && line > 0) {
        setTargetLine({ line, nonce: Date.now() });
      } else {
        setTargetLine(null);
      }
      setSidebarOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : messages.notesPage.openNoteError);
    } finally {
      setLoadingNote(false);
    }
  }, [messages.notesPage.openNoteError, setLastNotePath]);

  // Initial load (restore last opened note if it still exists in the vault)
  useEffect(() => {
    let mounted = true;
    void refreshTree(sortMode).then((items) => {
      if (!mounted) return;
      if (!activeNote) {
        const preferred =
          lastNotePath && fileExistsInTree(items, lastNotePath)
            ? lastNotePath
            : findFirstFile(items);
        if (preferred) {
          void openNote(preferred);
        }
      }
    });
    return () => {
      mounted = false;
    };
  }, [sortMode]);

  // Ctrl+K / Cmd+K focuses search input; Ctrl+\ / Cmd+\ toggles desktop sidebar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setDesktopSidebarCollapsed(false);
        setSidebarOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
      } else if ((e.ctrlKey || e.metaKey) && e.key === '\\') {
        e.preventDefault();
        toggleDesktopSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setDesktopSidebarCollapsed, toggleDesktopSidebar]);

  // Debounced FTS5 search
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const timer = window.setTimeout(() => {
      searchNotes(q, 30)
        .then((res) => {
          setSearchResults(res.results ?? []);
        })
        .catch(() => {
          setSearchResults([]);
        })
        .finally(() => {
          setSearching(false);
        });
    }, 200);

    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  const handleFullRefresh = useCallback(async () => {
    setRefreshingTree(true);
    try {
      await reindexNotes().catch(() => undefined);
      const items = await refreshTree(sortMode);
      if (activeNote) {
        try {
          const file = await fetchNoteFile(activeNote.path);
          setActiveNote({
            path: file.path,
            content: file.content,
            mtime: file.mtime,
          });
          setReloadNonce((n) => n + 1);
        } catch {
          const fallback = findFirstFile(items);
          if (fallback) {
            await openNote(fallback);
          } else {
            setActiveNote(null);
          }
        }
      }
    } finally {
      setRefreshingTree(false);
    }
  }, [activeNote, openNote, refreshTree, sortMode]);

  const handleRenameActiveNote = useCallback(
    async (newTitle: string) => {
      if (!activeNote) return;
      const parent = parentDirOf(activeNote.path);
      const finalName = /\.md$/i.test(newTitle) ? newTitle : `${newTitle}.md`;
      const dest = parent ? `${parent}/${finalName}` : finalName;
      if (dest === activeNote.path) return;
      const res = await moveNoteEntry(activeNote.path, dest);
      await refreshTree(sortMode);
      setActiveNote((prev) => (prev ? { ...prev, path: res.to } : prev));
      setLastNotePath(res.to);
    },
    [activeNote, refreshTree, sortMode, setLastNotePath]
  );

  const handleSave = useCallback(
    async (path: string, content: string) => {
      await saveNoteFile(path, content);
      if (sortMode === 'mtime') {
        void refreshTree('mtime');
      }
    },
    [sortMode, refreshTree]
  );

  const handleQuickCreateFirstNote = async () => {
    const baseName = messages.notesPage.defaultNoteName;
    const created = await createNoteEntry(baseName, 'file', `# ${baseName}\n\n`);
    await refreshTree(sortMode);
    await openNote(created.path);
  };

  const handleCreate = async (parentFolder: string, type: 'file' | 'folder', name: string) => {
    const targetPath = parentFolder ? `${parentFolder}/${name}` : name;
    const initialContent =
      type === 'file' ? `# ${name.replace(/\.md$/i, '')}\n\n` : '';
    const created = await createNoteEntry(targetPath, type, initialContent);
    await refreshTree(sortMode);
    if (type === 'file') {
      await openNote(created.path);
    }
  };

  const handleRename = async (node: NoteTreeNode, newName: string) => {
    const parent = parentDirOf(node.path);
    const finalName =
      node.type === 'file' && !/\.md$/i.test(newName) ? `${newName}.md` : newName;
    const dest = parent ? `${parent}/${finalName}` : finalName;
    const res = await moveNoteEntry(node.path, dest);
    await refreshTree(sortMode);

    if (activeNote) {
      if (activeNote.path === node.path) {
        setActiveNote((prev) => (prev ? { ...prev, path: res.to } : prev));
        setLastNotePath(res.to);
      } else if (node.type === 'folder' && activeNote.path.startsWith(node.path + '/')) {
        const updated = res.to + activeNote.path.slice(node.path.length);
        setActiveNote((prev) => (prev ? { ...prev, path: updated } : prev));
        setLastNotePath(updated);
      }
    }
  };

  const handleMove = async (node: NoteTreeNode, targetFolder: string) => {
    const dest = targetFolder ? `${targetFolder}/${node.name}` : node.name;
    if (dest === node.path) return;
    const res = await moveNoteEntry(node.path, dest);
    await refreshTree(sortMode);

    if (activeNote) {
      if (activeNote.path === node.path) {
        setActiveNote((prev) => (prev ? { ...prev, path: res.to } : prev));
        setLastNotePath(res.to);
      } else if (node.type === 'folder' && activeNote.path.startsWith(node.path + '/')) {
        const updated = res.to + activeNote.path.slice(node.path.length);
        setActiveNote((prev) => (prev ? { ...prev, path: updated } : prev));
        setLastNotePath(updated);
      }
    }
  };

  const handleDelete = async (node: NoteTreeNode) => {
    await deleteNoteEntry(node.path);
    const items = await refreshTree(sortMode);

    if (
      activeNote &&
      (activeNote.path === node.path ||
        (node.type === 'folder' && activeNote.path.startsWith(node.path + '/')))
    ) {
      const next = findFirstFile(items);
      if (next) {
        await openNote(next);
      } else {
        setActiveNote(null);
        setLastNotePath('');
      }
    }
  };

  const fileExistsInTree = (nodes: NoteTreeNode[], targetPath: string): boolean => {
    for (const n of nodes) {
      if (n.path.toLowerCase() === targetPath.toLowerCase()) return true;
      if (n.children && fileExistsInTree(n.children, targetPath)) return true;
    }
    return false;
  };

  const handleDuplicate = async (node: NoteTreeNode) => {
    if (node.type !== 'file') return;
    const file = await fetchNoteFile(node.path);
    const parent = parentDirOf(node.path);
    const base = node.name.replace(/\.md$/i, '');
    const suffix = messages.contextMenu.duplicateSuffix;

    let candidateName = `${base} ${suffix}.md`;
    let candidatePath = parent ? `${parent}/${candidateName}` : candidateName;
    let counter = 2;
    while (fileExistsInTree(tree, candidatePath)) {
      candidateName = `${base} ${suffix} ${counter}.md`;
      candidatePath = parent ? `${parent}/${candidateName}` : candidateName;
      counter++;
    }

    const created = await createNoteEntry(candidatePath, 'file', file.content);
    await refreshTree(sortMode);
    await openNote(created.path);
  };

  const handleExportFile = async (node: NoteTreeNode) => {
    if (node.type !== 'file') return;
    const file = await fetchNoteFile(node.path);
    const blob = new Blob([file.content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = node.name.endsWith('.md') ? node.name : `${node.name}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const isSearching = searchQuery.trim().length > 0;

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-oc-bg">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/45 md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar: Search + File Tree (collapsible & resizable on desktop, drawer on mobile) */}
      <aside
        data-notes-sidebar="true"
        style={{ '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
        className={`fixed inset-y-0 left-0 z-40 flex w-72 shrink-0 flex-col border-r border-oc-border bg-oc-sidebar md:static md:translate-x-0 ${
          isResizingSidebar
            ? 'transition-none'
            : 'transition-[transform,width,border-color] duration-200'
        } ${sidebarOpen ? 'translate-x-0 shadow-xl' : '-translate-x-full'} ${
          sidebarCollapsed || zenMode
            ? 'md:w-0 md:overflow-hidden md:border-r-0 md:opacity-0 md:pointer-events-none'
            : 'md:w-[var(--sidebar-w)] md:opacity-100'
        }`}
      >
        <div className="border-b border-oc-border px-3 py-2.5">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-oc-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={messages.notesPage.searchPlaceholder}
              className="w-full rounded-lg border border-oc-border bg-oc-bg py-1.5 pl-8 pr-7 text-xs text-oc-text outline-none transition placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 rounded p-0.5 text-oc-muted hover:text-oc-text"
                title={messages.notesPage.clearSearch}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {errorMsg && (
          <div className="border-b border-rose-500/30 bg-rose-500/15 px-3 py-1.5 text-[11px] text-rose-600 dark:text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-hidden">
          {isSearching ? (
            <div className="h-full overflow-y-auto px-2 py-2">
              {searching ? (
                <div className="flex items-center justify-center gap-2 py-8 text-xs text-oc-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>{messages.notesPage.searching}</span>
                </div>
              ) : searchResults.length === 0 ? (
                <div className="py-8 text-center text-xs text-oc-muted">
                  {t(messages.notesPage.noSearchResults, { query: searchQuery })}
                </div>
              ) : (
                <div className="space-y-1">
                  {searchResults.map((hit) => (
                    <button
                      key={`${hit.path}:${hit.line}`}
                      type="button"
                      onClick={() => void openNote(hit.path, hit.line)}
                      className={`w-full rounded-lg px-2.5 py-2 text-left transition ${
                        activeNote?.path === hit.path
                          ? 'bg-oc-accent/15'
                          : 'hover:bg-oc-elevated'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-oc-text">
                          {hit.title}
                        </span>
                        <span className="shrink-0 rounded bg-oc-elevated px-1.5 py-0.5 text-[10px] text-oc-muted">
                          L{hit.line}
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-oc-muted">
                        <HighlightedSnippet text={hit.snippet} query={searchQuery} />
                      </p>
                      <p className="mt-0.5 truncate text-[10px] text-oc-muted/75">{hit.path}</p>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : loadingTree ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-oc-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>{messages.notesPage.loadingTree}</span>
            </div>
          ) : (
            <FileTree
              items={tree}
              activePath={activeNote?.path ?? null}
              sortMode={sortMode}
              refreshing={refreshingTree}
              onSortChange={setSortMode}
              onRefresh={() => void handleFullRefresh()}
              onSelectFile={(p) => void openNote(p)}
              onCreate={handleCreate}
              onRename={handleRename}
              onMove={handleMove}
              onDelete={handleDelete}
              onDuplicate={handleDuplicate}
              onExportFile={handleExportFile}
            />
          )}
        </div>
      </aside>

      {!sidebarCollapsed && !zenMode && (
        <ResizeHandle
          direction="left"
          width={sidebarWidth}
          min={200}
          max={480}
          defaultWidth={272}
          onChange={setSidebarWidth}
          onResizingChange={setIsResizingSidebar}
          ariaLabel={messages.resize.leftSidebar}
        />
      )}

      {/* Main Editor Pane */}
      <section className="flex min-w-0 flex-1 flex-col bg-oc-bg">
        {activeNote ? (
          <NoteEditor
            path={activeNote.path}
            content={activeNote.content}
            mtime={activeNote.mtime}
            reloadNonce={reloadNonce}
            targetLine={targetLine}
            onSave={handleSave}
            onRenameActiveNote={handleRenameActiveNote}
            onOpenImage={(url, alt) => setLightbox({ url, alt })}
            onOpenSidebar={() => setSidebarOpen(true)}
            sidebarCollapsed={sidebarCollapsed}
            onToggleDesktopSidebar={toggleDesktopSidebar}
          />
        ) : (
          <div className="relative flex h-full flex-col items-center justify-center gap-3 p-6 text-oc-muted">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="absolute left-3 top-3 rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated md:hidden"
              title={messages.notesPage.openSidebar}
            >
              <Menu className="h-5 w-5" />
            </button>
            {sidebarCollapsed && (
              <button
                type="button"
                onClick={toggleDesktopSidebar}
                className="absolute left-3 top-3 hidden rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text md:flex"
                title={messages.notesPage.expandSidebar}
                aria-label={messages.notesPage.expandSidebarAria}
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}
            {loadingNote ? (
              <Loader2 className="h-6 w-6 animate-spin text-oc-accent" />
            ) : (
              <>
                <FileText className="h-10 w-10 text-oc-muted/45" />
                <p className="text-sm">{messages.notesPage.emptyPrompt}</p>
                <button
                  type="button"
                  onClick={() => void handleQuickCreateFirstNote()}
                  className="mt-1 rounded-lg bg-oc-accent px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-oc-accent-hover"
                >
                  {messages.notesPage.createFirstNote}
                </button>
              </>
            )}
          </div>
        )}
      </section>

      {/* 100% Lossless Image Lightbox */}
      {lightbox && (
        <ImageLightbox
          src={lightbox.url}
          alt={lightbox.alt}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
