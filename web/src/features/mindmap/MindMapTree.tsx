import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownAZ,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  FilePlus,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Link2,
  Network,
  Pencil,
  RefreshCw,
  Trash2,
  UnfoldHorizontal,
  Upload,
  X,
} from 'lucide-react';
import { ContextMenu, type ContextMenuEntry } from '../../components/ContextMenu';
import { useI18n } from '../../i18n';
import type { TreeSortMode } from '../../services/notesApi';
import type { MindMapTreeNode } from './types';

interface MindMapTreeProps {
  items: MindMapTreeNode[];
  activePath: string | null;
  sortMode: TreeSortMode;
  refreshing?: boolean;
  onSortChange: (sort: TreeSortMode) => void;
  onRefresh: () => void;
  onImportXMind: (parentFolder?: string) => void;
  onSelectFile: (path: string) => void;
  onCreate: (parentFolder: string, type: 'file' | 'folder', name: string) => Promise<void>;
  onRename: (node: MindMapTreeNode, newName: string) => Promise<void>;
  onMove: (node: MindMapTreeNode, targetFolder: string) => Promise<void>;
  onDelete: (node: MindMapTreeNode) => Promise<void>;
  onDuplicate: (node: MindMapTreeNode) => Promise<void>;
  onExportXMind: (node: MindMapTreeNode) => Promise<void>;
}

function collectFolders(nodes: MindMapTreeNode[], acc: string[] = []): string[] {
  for (const n of nodes) {
    if (n.type === 'folder') {
      acc.push(n.path);
      if (n.children) collectFolders(n.children, acc);
    }
  }
  return acc;
}

function parentDirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function stripSuffix(name: string): string {
  return name.replace(/\.mm\.json$/i, '');
}

export function MindMapTree({
  items,
  activePath,
  sortMode,
  refreshing = false,
  onSortChange,
  onRefresh,
  onImportXMind,
  onSelectFile,
  onCreate,
  onRename,
  onMove,
  onDelete,
  onDuplicate,
  onExportXMind,
}: MindMapTreeProps) {
  const { messages, t } = useI18n();
  const mw = messages.mindmapWorkspace;
  const cm = messages.contextMenu;
  const ft = messages.fileTree;

  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    target: MindMapTreeNode | null;
  } | null>(null);
  const [createDialog, setCreateDialog] = useState<{
    parent: string;
    type: 'file' | 'folder';
  } | null>(null);
  const [renameTarget, setRenameTarget] = useState<MindMapTreeNode | null>(null);
  const [moveTarget, setMoveTarget] = useState<MindMapTreeNode | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MindMapTreeNode | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [draggingNode, setDraggingNode] = useState<MindMapTreeNode | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);

  const allFolders = useMemo(() => collectFolders(items), [items]);

  useEffect(() => {
    if (!activePath || !activePath.includes('/')) return;
    const parts = activePath.split('/').slice(0, -1);
    setExpanded((prev) => {
      let changed = false;
      const next = new Set(prev);
      let acc = '';
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        if (!next.has(acc)) {
          next.add(acc);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activePath]);

  const toggleFolder = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const openCreate = (parent: string, type: 'file' | 'folder') => {
    setNameInput('');
    setCreateDialog({ parent, type });
  };

  const openRename = (node: MindMapTreeNode) => {
    setNameInput(node.type === 'file' ? stripSuffix(node.name) : node.name);
    setRenameTarget(node);
  };

  const openMove = (node: MindMapTreeNode) => {
    setSelectedFolder(parentDirOf(node.path));
    setMoveTarget(node);
  };

  const canDropInto = (source: MindMapTreeNode | null, targetFolder: string): boolean => {
    if (!source) return false;
    if (parentDirOf(source.path) === targetFolder) return false;
    if (source.type === 'folder') {
      if (targetFolder === source.path || targetFolder.startsWith(source.path + '/')) return false;
    }
    return true;
  };

  const handleDropMove = async (targetFolder: string) => {
    const source = draggingNode;
    setDraggingNode(null);
    setDropTargetPath(null);
    if (!canDropInto(source, targetFolder) || !source) return;
    await onMove(source, targetFolder);
    if (targetFolder) {
      setExpanded((prev) => new Set(prev).add(targetFolder));
    }
  };

  const contextMenuEntries = useMemo<ContextMenuEntry[]>(() => {
    if (!contextMenu) return [];
    const target = contextMenu.target;

    if (!target) {
      return [
        { id: 'mm-new', label: mw.newMapTitle, icon: FilePlus, onSelect: () => openCreate('', 'file') },
        { id: 'mm-folder', label: mw.newFolderTitle, icon: FolderPlus, onSelect: () => openCreate('', 'folder') },
        { id: 'mm-import', label: mw.importXmind, icon: Upload, onSelect: () => onImportXMind('') },
        { type: 'separator', id: 'mm-sep-1' },
        {
          id: 'mm-exp-all',
          label: cm.expandAll,
          icon: FolderOpen,
          disabled: allFolders.length === 0,
          onSelect: () => setExpanded(new Set(allFolders)),
        },
        {
          id: 'mm-col-all',
          label: cm.collapseAll,
          icon: UnfoldHorizontal,
          disabled: expanded.size === 0,
          onSelect: () => setExpanded(new Set()),
        },
        { type: 'separator', id: 'mm-sep-2' },
        {
          id: 'mm-sort',
          label: sortMode === 'name' ? cm.sortByMtime : cm.sortByName,
          icon: sortMode === 'name' ? Clock : ArrowDownAZ,
          onSelect: () => onSortChange(sortMode === 'name' ? 'mtime' : 'name'),
        },
        { id: 'mm-refresh', label: cm.refreshReindex, icon: RefreshCw, onSelect: onRefresh },
      ];
    }

    if (target.type === 'folder') {
      const isExp = expanded.has(target.path);
      return [
        { id: 'f-new', label: mw.newMapTitle, icon: FilePlus, onSelect: () => openCreate(target.path, 'file') },
        { id: 'f-sub', label: cm.newSubfolder, icon: FolderPlus, onSelect: () => openCreate(target.path, 'folder') },
        { id: 'f-imp', label: mw.importXmind, icon: Upload, onSelect: () => onImportXMind(target.path) },
        { type: 'separator', id: 'f-sep-1' },
        {
          id: 'f-tog',
          label: isExp ? cm.collapseFolder : cm.expandFolder,
          icon: isExp ? Folder : FolderOpen,
          onSelect: () => toggleFolder(target.path),
        },
        { id: 'f-ren', label: cm.rename, icon: Pencil, onSelect: () => openRename(target) },
        { id: 'f-mov', label: cm.moveTo, icon: FolderInput, onSelect: () => openMove(target) },
        {
          id: 'f-cp',
          label: cm.copyPath,
          icon: Link2,
          onSelect: () => void navigator.clipboard?.writeText(target.path).catch(() => undefined),
        },
        { type: 'separator', id: 'f-sep-2' },
        { id: 'f-del', label: cm.deleteFolder, icon: Trash2, danger: true, onSelect: () => setDeleteTarget(target) },
      ];
    }

    return [
      { id: 'm-open', label: mw.openMap, icon: Network, onSelect: () => onSelectFile(target.path) },
      { type: 'separator', id: 'm-sep-1' },
      { id: 'm-ren', label: cm.rename, icon: Pencil, onSelect: () => openRename(target) },
      { id: 'm-dup', label: cm.duplicate, icon: Copy, onSelect: () => void onDuplicate(target) },
      { id: 'm-mov', label: cm.moveTo, icon: FolderInput, onSelect: () => openMove(target) },
      {
        id: 'm-cp',
        label: cm.copyPath,
        icon: Link2,
        onSelect: () => void navigator.clipboard?.writeText(target.path).catch(() => undefined),
      },
      { id: 'm-exp', label: mw.exportXmind, icon: Download, onSelect: () => void onExportXMind(target) },
      { type: 'separator', id: 'm-sep-2' },
      { id: 'm-del', label: cm.delete, icon: Trash2, danger: true, onSelect: () => setDeleteTarget(target) },
    ];
  }, [contextMenu, mw, cm, allFolders, expanded, sortMode, onImportXMind, onSortChange, onRefresh, onSelectFile, onDuplicate, onExportXMind]);

  const validMoveDestinations = useMemo(() => {
    if (!moveTarget) return [];
    return allFolders.filter((f) => {
      if (moveTarget.type === 'folder') {
        return f !== moveTarget.path && !f.startsWith(moveTarget.path + '/');
      }
      return true;
    });
  }, [allFolders, moveTarget]);

  const renderNode = (node: MindMapTreeNode, depth: number) => {
    const isFolder = node.type === 'folder';
    const isExpanded = expanded.has(node.path);
    const isActive = !isFolder && activePath === node.path;
    const isContextTarget = contextMenu?.target?.path === node.path;
    const isDragging = draggingNode?.path === node.path;
    const isDropOver = isFolder && dropTargetPath === node.path;
    const displayName = isFolder ? node.name : stripSuffix(node.name);

    return (
      <div key={node.path}>
        <div
          draggable
          onContextMenu={(e) => {
            if (e.shiftKey) return;
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({ x: e.clientX, y: e.clientY, target: node });
          }}
          onDragStart={(e) => {
            e.stopPropagation();
            setDraggingNode(node);
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', node.path);
          }}
          onDragEnd={() => {
            setDraggingNode(null);
            setDropTargetPath(null);
          }}
          onDragOver={(e) => {
            if (!isFolder || !canDropInto(draggingNode, node.path)) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = 'move';
            if (dropTargetPath !== node.path) setDropTargetPath(node.path);
          }}
          onDragLeave={(e) => {
            if (!isFolder) return;
            e.stopPropagation();
            if (dropTargetPath === node.path) setDropTargetPath(null);
          }}
          onDrop={(e) => {
            if (!isFolder) return;
            e.preventDefault();
            e.stopPropagation();
            void handleDropMove(node.path);
          }}
          className={`group flex items-center gap-1 rounded-lg pr-1 text-[13px] transition ${
            isDropOver
              ? 'bg-oc-accent/20 text-oc-accent ring-1 ring-oc-accent'
              : isContextTarget
                ? 'bg-oc-elevated text-oc-text ring-1 ring-oc-accent/60'
                : isActive
                  ? 'bg-oc-accent/15 text-oc-accent font-medium'
                  : 'text-oc-text hover:bg-oc-elevated'
          } ${isDragging ? 'opacity-45' : ''}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
        >
          <button
            type="button"
            onClick={() => (isFolder ? toggleFolder(node.path) : onSelectFile(node.path))}
            className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 text-left"
          >
            {isFolder ? (
              <>
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-oc-muted" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-oc-muted" />
                )}
                {isExpanded ? (
                  <FolderOpen className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                ) : (
                  <Folder className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400" />
                )}
              </>
            ) : (
              <>
                <span className="w-3.5 shrink-0" />
                <Network
                  className={`h-3.5 w-3.5 shrink-0 ${isActive ? 'text-oc-accent' : 'text-oc-muted'}`}
                />
              </>
            )}
            <span className="truncate">{displayName}</span>
          </button>

          <div className="flex shrink-0 items-center opacity-100 transition md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
            {isFolder && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openCreate(node.path, 'file');
                }}
                className="rounded p-1 text-oc-muted hover:bg-oc-border/70 hover:text-oc-text"
                title={mw.createChildMapTitle}
              >
                <FilePlus className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                openRename(node);
              }}
              className="rounded p-1 text-oc-muted hover:bg-oc-border/70 hover:text-oc-text"
              title={ft.renameTitle}
            >
              <Pencil className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDeleteTarget(node);
              }}
              className="rounded p-1 text-oc-muted hover:bg-rose-500/15 hover:text-rose-500"
              title={ft.deleteTitle}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        {isFolder && isExpanded && node.children && node.children.length > 0 && (
          <div>{node.children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col">
      {/* Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 text-xs">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => openCreate('', 'file')}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.newMapTitle}
          >
            <FilePlus className="h-3.5 w-3.5" />
            <span>{mw.newMap}</span>
          </button>
          <button
            type="button"
            onClick={() => openCreate('', 'folder')}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.newFolderTitle}
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span>{mw.newFolder}</span>
          </button>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => onSortChange(sortMode === 'name' ? 'mtime' : 'name')}
            className="rounded-md px-2 py-1 text-[11px] text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={ft.sortTitle}
          >
            {sortMode === 'name' ? ft.sortName : ft.sortMtime}
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="rounded-md p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text disabled:opacity-50"
            title={ft.refreshTitle}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Tree */}
      <div
        onContextMenu={(e) => {
          if (e.shiftKey) return;
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, target: null });
        }}
        onDragOver={(e) => {
          if (!canDropInto(draggingNode, '')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (dropTargetPath !== '') setDropTargetPath('');
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target && dropTargetPath === '') setDropTargetPath(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          void handleDropMove('');
        }}
        className={`flex-1 overflow-y-auto px-2 pb-4 transition ${
          dropTargetPath === '' && draggingNode
            ? 'bg-oc-accent/5 ring-1 ring-inset ring-dashed ring-oc-accent/50'
            : ''
        }`}
      >
        {items.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-oc-muted">{mw.emptyTree}</div>
        ) : (
          items.map((node) => renderNode(node, 0))
        )}
      </div>

      {/* Import XMind Shortcut Button at Sidebar Bottom */}
      <div className="shrink-0 border-t border-oc-border p-2.5">
        <button
          type="button"
          onClick={() => onImportXMind('')}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-oc-border bg-oc-bg px-3 py-2 text-xs font-medium text-oc-muted transition hover:border-oc-accent hover:bg-oc-accent/5 hover:text-oc-accent"
        >
          <Upload className="h-3.5 w-3.5" />
          <span>{mw.importXmind}</span>
        </button>
      </div>

      {/* Create Modal */}
      {createDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setCreateDialog(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!nameInput.trim()) return;
              setBusy(true);
              try {
                await onCreate(createDialog.parent, createDialog.type, nameInput.trim());
                if (createDialog.parent) setExpanded((prev) => new Set(prev).add(createDialog.parent));
                setCreateDialog(null);
              } finally {
                setBusy(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-oc-border bg-oc-bg p-5 shadow-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-oc-text">
                {createDialog.type === 'folder' ? ft.createFolderModalTitle : mw.newMapModalTitle}
              </h3>
              <button
                type="button"
                onClick={() => setCreateDialog(null)}
                className="rounded p-1 text-oc-muted hover:bg-oc-elevated"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {createDialog.parent && (
              <p className="mb-2 text-xs text-oc-muted">
                {t(ft.locationPrefix, { parent: createDialog.parent })}
              </p>
            )}
            <input
              autoFocus
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder={
                createDialog.type === 'folder' ? ft.folderPlaceholder : mw.mapPlaceholder
              }
              className="mb-4 w-full rounded-lg border border-oc-border bg-oc-sidebar px-3 py-2 text-sm text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateDialog(null)}
                className="rounded-lg border border-oc-border px-3 py-1.5 text-xs text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              >
                {messages.actions.cancel}
              </button>
              <button
                type="submit"
                disabled={busy || !nameInput.trim()}
                className="rounded-lg bg-oc-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-oc-accent-hover disabled:opacity-50"
              >
                {messages.actions.create}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setRenameTarget(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!nameInput.trim()) return;
              setBusy(true);
              try {
                await onRename(renameTarget, nameInput.trim());
                setRenameTarget(null);
              } finally {
                setBusy(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-oc-border bg-oc-bg p-5 shadow-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-oc-text">{ft.renameModalTitle}</h3>
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded p-1 text-oc-muted hover:bg-oc-elevated"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              autoFocus
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              className="mb-4 w-full rounded-lg border border-oc-border bg-oc-sidebar px-3 py-2 text-sm text-oc-text outline-none focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="rounded-lg border border-oc-border px-3 py-1.5 text-xs text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              >
                {messages.actions.cancel}
              </button>
              <button
                type="submit"
                disabled={busy || !nameInput.trim()}
                className="rounded-lg bg-oc-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-oc-accent-hover disabled:opacity-50"
              >
                {messages.actions.save}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Modal */}
      {moveTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setMoveTarget(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await onMove(moveTarget, selectedFolder);
                if (selectedFolder) setExpanded((prev) => new Set(prev).add(selectedFolder));
                setMoveTarget(null);
              } finally {
                setBusy(false);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-oc-border bg-oc-bg p-5 shadow-xl"
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-oc-text">{ft.moveModalTitle}</h3>
              <button
                type="button"
                onClick={() => setMoveTarget(null)}
                className="rounded p-1 text-oc-muted hover:bg-oc-elevated"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-2 truncate text-xs text-oc-muted">
              {t(ft.currentPrefix, { path: moveTarget.path })}
            </p>
            <div className="mb-4 max-h-56 space-y-1 overflow-y-auto rounded-lg border border-oc-border bg-oc-sidebar p-2">
              <button
                type="button"
                onClick={() => setSelectedFolder('')}
                className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs ${
                  selectedFolder === ''
                    ? 'bg-oc-accent/15 text-oc-accent font-medium'
                    : 'text-oc-text hover:bg-oc-elevated'
                }`}
              >
                <Folder className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                <span>{ft.rootFolder}</span>
              </button>
              {validMoveDestinations.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  onClick={() => setSelectedFolder(folder)}
                  className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs ${
                    selectedFolder === folder
                      ? 'bg-oc-accent/15 text-oc-accent font-medium'
                      : 'text-oc-text hover:bg-oc-elevated'
                  }`}
                >
                  <Folder className="h-3.5 w-3.5 shrink-0 text-amber-500 dark:text-amber-400" />
                  <span className="truncate">{folder}</span>
                </button>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setMoveTarget(null)}
                className="rounded-lg border border-oc-border px-3 py-1.5 text-xs text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              >
                {messages.actions.cancel}
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-oc-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-oc-accent-hover disabled:opacity-50"
              >
                {messages.actions.move}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirm Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-oc-border bg-oc-bg p-5 shadow-xl"
          >
            <h3 className="mb-2 text-sm font-semibold text-oc-text">{ft.deleteModalTitle}</h3>
            <p className="mb-4 text-xs leading-relaxed text-oc-muted">
              {ft.deleteConfirmPrefix}{' '}
              <span className="font-medium text-oc-text">{deleteTarget.path}</span>
              {ft.deleteConfirmSuffix}
              {deleteTarget.type === 'folder' && ft.deleteFolderWarn}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-oc-border px-3 py-1.5 text-xs text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              >
                {messages.actions.cancel}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onDelete(deleteTarget);
                    setDeleteTarget(null);
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {ft.confirmDelete}
              </button>
            </div>
          </div>
        </div>
      )}

      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        entries={contextMenuEntries}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}
