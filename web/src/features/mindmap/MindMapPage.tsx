import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FileText,
  Image as ImageIcon,
  ListTree,
  Loader2,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Redo2,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { ContextMenu, type ContextMenuEntry } from '../../components/ContextMenu';
import { ResizeHandle } from '../../components/ResizeHandle';
import { useI18n } from '../../i18n';
import {
  createMindMapEntry,
  deleteMindMapEntry,
  exportXMindBlob,
  fetchMindMapFile,
  fetchMindMapTree,
  importXMindFile,
  moveMindMapEntry,
  saveMindMapFile,
} from '../../services/mindmapApi';
import {
  isDesktopApp,
  onXMindImportProgress,
  pickAndImportXMind,
  pickAndUploadMedia,
  saveBlobFile,
  type XMindImportProgress,
} from '../../services/desktop';
import { uploadAsset, type TreeSortMode } from '../../services/notesApi';
import { useAppStore } from '../../stores/useAppStore';
import { getThemePreset } from '../../themes/presets';
import { ImageLightbox } from '../notes/ImageLightbox';
import { exportMindMapPng, exportMindMapSvg } from './exportCanvas';
import {
  computeMindMapLayout,
  resolveEffectiveRainbow,
  resolveSheetVisualStyle,
} from './layoutEngine';
import { MindMapCanvas, type MindMapCanvasHandle } from './MindMapCanvas';
import { MindMapOutliner } from './MindMapOutliner';
import { MindMapTree } from './MindMapTree';
import { NodeInspector } from './NodeInspector';
import {
  addChildNode,
  cloneSheetWithNewIds,
  cloneSubtreeWithNewIds,
  createDefaultSheet,
  deleteNodes,
  exportSheetToMarkdown,
  findNode,
  genId,
  insertSubtreeAsChild,
  isDescendant,
  pickBalancedSide,
  pinMindMapSides,
  updateNode,
  updateNodes,
} from './treeOps';
import { resolveEffectiveSheetTheme } from './sheetThemes';
import type {
  BranchShape,
  MindMapDoc,
  MindMapLayout,
  MindMapSheet,
  MindMapTreeNode,
  SheetTheme,
  TopicNode,
} from './types';

function findNodeDepth(root: TopicNode, targetId: string, depth = 0): number | undefined {
  if (root.id === targetId) return depth;
  if (!root.children) return undefined;
  for (const child of root.children) {
    const found = findNodeDepth(child, targetId, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
}

type SaveStatus = 'saved' | 'saving' | 'dirty' | 'error';

const MAX_HISTORY = 50;

function stripSuffix(name: string): string {
  return name.replace(/\.mm\.json$/i, '');
}

function parentDirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function findFirstMap(nodes: MindMapTreeNode[]): string | null {
  for (const n of nodes) {
    if (n.type === 'file') return n.path;
    if (n.children) {
      const nested = findFirstMap(n.children);
      if (nested) return nested;
    }
  }
  return null;
}

function mapExistsInTree(nodes: MindMapTreeNode[], targetPath: string): boolean {
  for (const n of nodes) {
    if (n.type === 'file' && n.path === targetPath) return true;
    if (n.children && mapExistsInTree(n.children, targetPath)) return true;
  }
  return false;
}

function filterTree(nodes: MindMapTreeNode[], query: string): MindMapTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: MindMapTreeNode[] = [];
  for (const n of nodes) {
    if (n.type === 'file') {
      if (stripSuffix(n.name).toLowerCase().includes(q) || n.path.toLowerCase().includes(q)) {
        out.push(n);
      }
    } else if (n.children) {
      const filteredKids = filterTree(n.children, q);
      if (filteredKids.length > 0 || n.name.toLowerCase().includes(q)) {
        out.push({ ...n, children: filteredKids });
      }
    }
  }
  return out;
}

function cloneDoc(doc: MindMapDoc): MindMapDoc {
  return JSON.parse(JSON.stringify(doc)) as MindMapDoc;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const lower = filename.toLowerCase();
  const filterDisplay = lower.endsWith('.xmind')
    ? 'XMind (*.xmind)'
    : lower.endsWith('.md')
      ? 'Markdown (*.md)'
      : '';
  const filterPattern = lower.endsWith('.xmind')
    ? '*.xmind'
    : lower.endsWith('.md')
      ? '*.md'
      : '';
  void saveBlobFile(blob, filename, filterDisplay, filterPattern);
}

export function MindMapPage() {
  const { messages, t } = useI18n();
  const mw = messages.mindmapWorkspace;

  const sidebarCollapsed = useAppStore((s) => s.mindmapSidebarCollapsed);
  const toggleSidebar = useAppStore((s) => s.toggleMindmapSidebar);
  const sidebarWidth = useAppStore((s) => s.mindmapSidebarWidth);
  const setSidebarWidth = useAppStore((s) => s.setMindmapSidebarWidth);
  const inspectorOpen = useAppStore((s) => s.mindmapInspectorOpen);
  const toggleInspector = useAppStore((s) => s.toggleMindmapInspector);
  const inspectorWidth = useAppStore((s) => s.mindmapInspectorWidth);
  const setInspectorWidth = useAppStore((s) => s.setMindmapInspectorWidth);
  const wheelMode = useAppStore((s) => s.mindmapWheelMode);
  const toggleWheelMode = useAppStore((s) => s.toggleMindmapWheelMode);
  const lastMindmapPath = useAppStore((s) => s.lastMindmapPath);
  const setLastMindmapPath = useAppStore((s) => s.setLastMindmapPath);
  const activePresetId = useAppStore((s) => s.activePresetId);
  const preset = useMemo(() => getThemePreset(activePresetId), [activePresetId]);

  const [tree, setTree] = useState<MindMapTreeNode[]>([]);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sortMode, setSortMode] = useState<TreeSortMode>('name');
  const [treeFilter, setTreeFilter] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const [activePath, setActivePath] = useState<string | null>(null);
  const [activeDoc, setActiveDoc] = useState<MindMapDoc | null>(null);
  const [loadingMap, setLoadingMap] = useState(false);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'canvas' | 'outliner'>('canvas');
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');

  const lastCoalesceRef = useRef<{ key: string; ts: number } | null>(null);
  const mindmapClipboardRef = useRef<{ nodes: TopicNode[]; plainText: string } | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const [renamingHeader, setRenamingHeader] = useState(false);
  const [headerNameDraft, setHeaderNameDraft] = useState('');

  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [sheetNameDraft, setSheetNameDraft] = useState('');
  const [sheetMenu, setSheetMenu] = useState<{ x: number; y: number; sheetId: string } | null>(null);

  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [toast, setToast] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [canvasFullscreen, setCanvasFullscreen] = useState(false);
  const [importProgress, setImportProgress] = useState<XMindImportProgress | null>(null);
  const importClearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsubscribe = onXMindImportProgress((progress) => {
      if (importClearTimerRef.current !== null) {
        window.clearTimeout(importClearTimerRef.current);
        importClearTimerRef.current = null;
      }
      setImportProgress(progress);
    });
    return () => {
      unsubscribe();
      if (importClearTimerRef.current !== null) {
        window.clearTimeout(importClearTimerRef.current);
        importClearTimerRef.current = null;
      }
    };
  }, []);

  const canvasRef = useRef<MindMapCanvasHandle | null>(null);
  const xmindInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const importTargetFolderRef = useRef<string>('');
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const activePathRef = useRef<string | null>(null);
  const activeDocRef = useRef<MindMapDoc | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);

  activePathRef.current = activePath;
  activeDocRef.current = activeDoc;

  const historyRef = useRef<{ past: MindMapDoc[]; future: MindMapDoc[] }>({
    past: [],
    future: [],
  });
  const [, setHistoryTick] = useState(0);

  const showToast = useCallback((kind: 'success' | 'error', text: string) => {
    setToast({ kind, text });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  // Close export dropdown on outside click or Escape
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [exportMenuOpen]);

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const path = activePathRef.current;
    const doc = activeDocRef.current;
    if (!path || !doc || !dirtyRef.current) return;
    dirtyRef.current = false;
    setSaveStatus('saving');
    try {
      await saveMindMapFile(path, doc);
      if (activePathRef.current === path && !dirtyRef.current) {
        setSaveStatus('saved');
      }
    } catch (err) {
      dirtyRef.current = true;
      setSaveStatus('error');
      showToast('error', err instanceof Error ? err.message : 'Save failed');
    }
  }, [showToast]);

  const scheduleSave = useCallback(() => {
    dirtyRef.current = true;
    setSaveStatus('dirty');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushSave();
    }, 500);
  }, [flushSave]);

  const loadTree = useCallback(
    async (sort: TreeSortMode = sortMode): Promise<MindMapTreeNode[]> => {
      try {
        const res = await fetchMindMapTree(sort);
        setTree(res.items);
        return res.items;
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : mw.loadTreeError);
        return [];
      }
    },
    [sortMode, showToast, mw.loadTreeError]
  );

  const openMap = useCallback(
    async (path: string) => {
      await flushSave();
      setLoadingMap(true);
      try {
        const res = await fetchMindMapFile(path);
        const doc = res.doc;
        if (!doc.sheets || doc.sheets.length === 0) {
          doc.sheets = [createDefaultSheet(stripSuffix(res.name), 'mindmap')];
        }
        const activeSheet =
          doc.sheets.find((s) => s.id === doc.activeSheetId) ?? doc.sheets[0];
        doc.activeSheetId = activeSheet.id;
        historyRef.current = { past: [], future: [] };
        lastCoalesceRef.current = null;
        setHistoryTick((n) => n + 1);
        setActivePath(res.path);
        setLastMindmapPath(res.path);
        setActiveDoc(doc);
        setSelectedNodeIds([activeSheet.rootTopic.id]);
        setSearchOpen(false);
        setSearchQuery('');
        dirtyRef.current = false;
        setSaveStatus('saved');
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : mw.openNoteError);
      } finally {
        setLoadingMap(false);
      }
    },
    [flushSave, showToast, mw.openNoteError, setLastMindmapPath]
  );

  // Initial load (restore last opened mind map if it still exists in the vault)
  useEffect(() => {
    void (async () => {
      const items = await loadTree(sortMode);
      if (!activePathRef.current) {
        const preferred =
          lastMindmapPath && mapExistsInTree(items, lastMindmapPath)
            ? lastMindmapPath
            : findFirstMap(items);
        if (preferred) {
          await openMap(preferred);
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await loadTree(sortMode);
    } finally {
      setRefreshing(false);
    }
  };

  const handleSortChange = async (nextSort: TreeSortMode) => {
    setSortMode(nextSort);
    await loadTree(nextSort);
  };

  const activeSheet = useMemo<MindMapSheet | null>(() => {
    if (!activeDoc || !activeDoc.sheets.length) return null;
    return activeDoc.sheets.find((s) => s.id === activeDoc.activeSheetId) ?? activeDoc.sheets[0];
  }, [activeDoc]);

  useEffect(() => {
    if (viewMode === 'outliner' || !activeSheet) {
      setCanvasFullscreen(false);
    }
  }, [viewMode, activeSheet]);

  const primarySelectedId =
    selectedNodeIds.length > 0 ? selectedNodeIds[selectedNodeIds.length - 1] : null;

  const selectedNodes = useMemo<TopicNode[]>(() => {
    if (!activeSheet || selectedNodeIds.length === 0) return [];
    const list: TopicNode[] = [];
    for (const id of selectedNodeIds) {
      const found = findNode(activeSheet.rootTopic, id);
      if (found) list.push(found);
    }
    return list;
  }, [activeSheet, selectedNodeIds]);

  const selectedNode = useMemo<TopicNode | null>(() => {
    if (!activeSheet || !primarySelectedId) return null;
    return findNode(activeSheet.rootTopic, primarySelectedId);
  }, [activeSheet, primarySelectedId]);

  const mutateDoc = useCallback(
    (
      updater: (prev: MindMapDoc) => MindMapDoc,
      historyMode: 'push' | 'coalesce' | 'none' = 'push',
      coalesceKey?: string
    ) => {
      const prev = activeDocRef.current;
      if (!prev) return;
      const now = Date.now();
      let shouldPush = false;
      if (historyMode === 'push') {
        shouldPush = true;
        lastCoalesceRef.current = null;
      } else if (historyMode === 'coalesce') {
        const last = lastCoalesceRef.current;
        if (!last || last.key !== coalesceKey || now - last.ts > 600) {
          shouldPush = true;
        }
        lastCoalesceRef.current = { key: coalesceKey ?? 'default', ts: now };
      }
      if (shouldPush) {
        const past = [...historyRef.current.past, cloneDoc(prev)];
        if (past.length > MAX_HISTORY) past.shift();
        historyRef.current = { past, future: [] };
        setHistoryTick((n) => n + 1);
      }
      const next = updater(prev);
      activeDocRef.current = next;
      setActiveDoc(next);
      scheduleSave();
    },
    [scheduleSave]
  );

  const handleUndo = useCallback(() => {
    const current = activeDocRef.current;
    if (!current || historyRef.current.past.length === 0) return;
    lastCoalesceRef.current = null;
    const past = [...historyRef.current.past];
    const previous = past.pop()!;
    const future = [cloneDoc(current), ...historyRef.current.future].slice(0, MAX_HISTORY);
    historyRef.current = { past, future };
    setHistoryTick((n) => n + 1);
    activeDocRef.current = previous;
    setActiveDoc(previous);
    const sheet =
      previous.sheets.find((s) => s.id === previous.activeSheetId) ?? previous.sheets[0];
    if (sheet) {
      const validIds = selectedNodeIds.filter((id) => Boolean(findNode(sheet.rootTopic, id)));
      setSelectedNodeIds(validIds.length > 0 ? validIds : [sheet.rootTopic.id]);
    }
    scheduleSave();
  }, [selectedNodeIds, scheduleSave]);

  const handleRedo = useCallback(() => {
    const current = activeDocRef.current;
    if (!current || historyRef.current.future.length === 0) return;
    lastCoalesceRef.current = null;
    const [next, ...restFuture] = historyRef.current.future;
    const past = [...historyRef.current.past, cloneDoc(current)].slice(-MAX_HISTORY);
    historyRef.current = { past, future: restFuture };
    setHistoryTick((n) => n + 1);
    activeDocRef.current = next;
    setActiveDoc(next);
    scheduleSave();
  }, [scheduleSave]);

  const handleUpdateRoot = useCallback(
    (
      nextRoot: TopicNode,
      historyMode: 'push' | 'coalesce' | 'none' = 'push',
      coalesceKey?: string
    ) => {
      mutateDoc(
        (prev) => ({
          ...prev,
          sheets: prev.sheets.map((s) =>
            s.id === (prev.activeSheetId ?? prev.sheets[0].id)
              ? { ...s, rootTopic: nextRoot }
              : s
          ),
        }),
        historyMode,
        coalesceKey
      );
    },
    [mutateDoc]
  );

  const handleUpdateSelectedNode = useCallback(
    (patch: Partial<TopicNode>) => {
      if (!activeSheet || !primarySelectedId) return;
      const nextRoot = updateNode(activeSheet.rootTopic, primarySelectedId, (n) => ({
        ...n,
        ...patch,
      }));
      handleUpdateRoot(nextRoot, 'push');
    },
    [activeSheet, primarySelectedId, handleUpdateRoot]
  );

  const handleUpdateSelectedTextField = useCallback(
    (patch: Partial<TopicNode>, coalesceKey: string) => {
      if (!activeSheet || !primarySelectedId) return;
      const nextRoot = updateNode(activeSheet.rootTopic, primarySelectedId, (n) => ({
        ...n,
        ...patch,
      }));
      handleUpdateRoot(nextRoot, 'coalesce', coalesceKey);
    },
    [activeSheet, primarySelectedId, handleUpdateRoot]
  );

  const handleBatchUpdate = useCallback(
    (updater: (n: TopicNode) => TopicNode) => {
      if (!activeSheet || selectedNodeIds.length === 0) return;
      const nextRoot = updateNodes(activeSheet.rootTopic, new Set(selectedNodeIds), updater);
      handleUpdateRoot(nextRoot, 'push');
    },
    [activeSheet, selectedNodeIds, handleUpdateRoot]
  );

  const handleBatchDelete = useCallback(() => {
    if (!activeSheet || selectedNodeIds.length === 0) return;
    const res = deleteNodes(activeSheet.rootTopic, new Set(selectedNodeIds));
    if (!res) return;
    handleUpdateRoot(res.root, 'push');
    setSelectedNodeIds([res.nextSelectedId]);
  }, [activeSheet, selectedNodeIds, handleUpdateRoot]);

  const handleChangeLayout = useCallback(
    (layout: MindMapLayout) => {
      mutateDoc(
        (prev) => ({
          ...prev,
          sheets: prev.sheets.map((s) =>
            s.id === (prev.activeSheetId ?? prev.sheets[0].id) ? { ...s, layout } : s
          ),
        }),
        'push'
      );
      requestAnimationFrame(() => canvasRef.current?.fitToScreen());
    },
    [mutateDoc]
  );

  const handleToggleRainbow = useCallback(() => {
    mutateDoc(
      (prev) => ({
        ...prev,
        sheets: prev.sheets.map((s) => {
          if (s.id !== (prev.activeSheetId ?? prev.sheets[0].id)) return s;
          const current = resolveEffectiveRainbow(s);
          return { ...s, rainbowBranches: !current };
        }),
      }),
      'push'
    );
  }, [mutateDoc]);

  const handleChangeBranchShape = useCallback(
    (branchShape: BranchShape | undefined) => {
      mutateDoc(
        (prev) => ({
          ...prev,
          sheets: prev.sheets.map((s) => {
            if (s.id !== (prev.activeSheetId ?? prev.sheets[0].id)) return s;
            const next = { ...s };
            if (branchShape) next.branchShape = branchShape;
            else delete next.branchShape;
            return next;
          }),
        }),
        'push'
      );
    },
    [mutateDoc]
  );

  const handleUpdateSheetTheme = useCallback(
    (updater: (prev: SheetTheme | undefined) => SheetTheme | undefined) => {
      mutateDoc(
        (prev) => ({
          ...prev,
          sheets: prev.sheets.map((s) => {
            if (s.id !== (prev.activeSheetId ?? prev.sheets[0].id)) return s;
            const nextTheme = updater(s.theme);
            const next = { ...s };
            if (nextTheme && Object.keys(nextTheme).length > 0) {
              next.theme = nextTheme;
            } else {
              delete next.theme;
            }
            return next;
          }),
        }),
        'push'
      );
    },
    [mutateDoc]
  );

  const activeSheetTheme = useMemo(
    () => (activeSheet ? resolveEffectiveSheetTheme(activeSheet, preset) : null),
    [activeSheet, preset]
  );

  const applyUploadedImageToNode = useCallback(
    (
      res: { hash: string; width?: number; height?: number; origName: string },
      nodeId: string
    ) => {
      if (!activeSheet) return;
      const curDoc = activeDocRef.current;
      const curSheet =
        curDoc?.sheets.find((s) => s.id === curDoc.activeSheetId) ?? activeSheet;
      const nextRoot = updateNode(curSheet.rootTopic, nodeId, (n) => ({
        ...n,
        image: {
          assetHash: res.hash,
          width: res.width,
          height: res.height,
          origName: res.origName,
        },
      }));
      handleUpdateRoot(nextRoot, 'push');
    },
    [activeSheet, handleUpdateRoot]
  );

  const uploadImageForNode = useCallback(
    async (file: File, targetNodeId?: string) => {
      const nodeId = targetNodeId ?? primarySelectedId;
      if (!activeSheet || !nodeId) return;
      setUploadingImage(true);
      try {
        const res = await uploadAsset(file);
        if (res.kind !== 'image') {
          showToast('error', 'Please choose an image file');
          return;
        }
        applyUploadedImageToNode(res, nodeId);
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setUploadingImage(false);
      }
    },
    [activeSheet, primarySelectedId, applyUploadedImageToNode, showToast]
  );

  const triggerUploadNodeImage = useCallback(async () => {
    if (isDesktopApp()) {
      if (!activeSheet || !primarySelectedId) return;
      setUploadingImage(true);
      try {
        const assets = await pickAndUploadMedia('image');
        if (assets && assets.length > 0) {
          applyUploadedImageToNode(assets[0], primarySelectedId);
        }
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : 'Upload failed');
      } finally {
        setUploadingImage(false);
      }
      return;
    }
    imageInputRef.current?.click();
  }, [activeSheet, primarySelectedId, applyUploadedImageToNode, showToast]);

  const handleCopyNodes = useCallback(
    (ids: string[]) => {
      if (!activeSheet || ids.length === 0) return;
      const idSet = new Set(ids);
      // Avoid duplicating both parent and descendant when both are selected
      const topIds = ids.filter(
        (id) => !ids.some((other) => other !== id && idSet.has(other) && isDescendant(activeSheet.rootTopic, other, id))
      );
      const cloned: TopicNode[] = [];
      for (const id of topIds) {
        const found = findNode(activeSheet.rootTopic, id);
        if (found) cloned.push(cloneSubtreeWithNewIds(found));
      }
      if (cloned.length === 0) return;
      const plainText = cloned.map((n) => n.title).join('\n');
      mindmapClipboardRef.current = { nodes: cloned, plainText };
      void navigator.clipboard?.writeText(plainText).catch(() => undefined);
    },
    [activeSheet]
  );

  const handleCutNodes = useCallback(
    (ids: string[]) => {
      if (!activeSheet || ids.length === 0) return;
      handleCopyNodes(ids);
      const res = deleteNodes(activeSheet.rootTopic, new Set(ids));
      if (!res) return;
      handleUpdateRoot(res.root, 'push');
      setSelectedNodeIds([res.nextSelectedId]);
    },
    [activeSheet, handleCopyNodes, handleUpdateRoot]
  );

  const handlePasteClipboard = useCallback(
    (e?: ClipboardEvent) => {
      const targetId = primarySelectedId ?? activeSheet?.rootTopic.id;
      if (!activeSheet || !targetId) return;

      if (e?.clipboardData) {
        const items = Array.from(e.clipboardData.items);
        const imageItem = items.find((item) => item.type.startsWith('image/'));
        if (imageItem) {
          const file = imageItem.getAsFile();
          if (file) {
            e.preventDefault();
            void uploadImageForNode(file, targetId);
          }
          return;
        }
        const text = e.clipboardData.getData('text/plain');
        const clip = mindmapClipboardRef.current;
        if (clip && (!text || text.trim() === clip.plainText.trim())) {
          e.preventDefault();
          let nextRoot = activeSheet.rootTopic;
          if (targetId === nextRoot.id && activeSheet.layout === 'mindmap') {
            nextRoot = pinMindMapSides(nextRoot);
          }
          const pastedIds: string[] = [];
          for (const sub of clip.nodes) {
            const side =
              targetId === nextRoot.id && activeSheet.layout === 'mindmap'
                ? pickBalancedSide(nextRoot)
                : undefined;
            const res = insertSubtreeAsChild(nextRoot, targetId, sub, side);
            nextRoot = res.root;
            pastedIds.push(res.newNodeId);
          }
          handleUpdateRoot(nextRoot, 'push');
          setSelectedNodeIds(pastedIds);
          if (pastedIds[0]) {
            requestAnimationFrame(() => canvasRef.current?.ensureNodeVisible(pastedIds[0]));
          }
          return;
        }
        if (text.trim()) {
          e.preventDefault();
          const lines = text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          let nextRoot = activeSheet.rootTopic;
          if (targetId === nextRoot.id && activeSheet.layout === 'mindmap') {
            nextRoot = pinMindMapSides(nextRoot);
          }
          const newIds: string[] = [];
          for (const line of lines) {
            const side =
              targetId === nextRoot.id && activeSheet.layout === 'mindmap'
                ? pickBalancedSide(nextRoot)
                : undefined;
            const res = addChildNode(nextRoot, targetId, line, side);
            nextRoot = res.root;
            newIds.push(res.newNodeId);
          }
          handleUpdateRoot(nextRoot, 'push');
          if (newIds.length > 0) setSelectedNodeIds(newIds);
          return;
        }
      }

      // Context menu paste without ClipboardEvent
      const clip = mindmapClipboardRef.current;
      if (clip && clip.nodes.length > 0) {
        let nextRoot = activeSheet.rootTopic;
        if (targetId === nextRoot.id && activeSheet.layout === 'mindmap') {
          nextRoot = pinMindMapSides(nextRoot);
        }
        const pastedIds: string[] = [];
        for (const sub of clip.nodes) {
          const side =
            targetId === nextRoot.id && activeSheet.layout === 'mindmap'
              ? pickBalancedSide(nextRoot)
              : undefined;
          const res = insertSubtreeAsChild(nextRoot, targetId, sub, side);
          nextRoot = res.root;
          pastedIds.push(res.newNodeId);
        }
        handleUpdateRoot(nextRoot, 'push');
        setSelectedNodeIds(pastedIds);
      }
    },
    [activeSheet, primarySelectedId, uploadImageForNode, handleUpdateRoot]
  );

  const handleCreateEntry = async (
    parentFolder: string,
    type: 'file' | 'folder',
    name: string
  ) => {
    const clean = type === 'file' ? stripSuffix(name.trim()) : name.trim();
    const targetPath = parentFolder ? `${parentFolder}/${clean}` : clean;
    const defaultDoc: MindMapDoc | undefined =
      type === 'file'
        ? {
            version: 1,
            sheets: [createDefaultSheet(clean, 'mindmap')],
          }
        : undefined;
    if (defaultDoc) {
      defaultDoc.activeSheetId = defaultDoc.sheets[0].id;
    }
    const created = await createMindMapEntry(targetPath, type, defaultDoc);
    await loadTree(sortMode);
    if (type === 'file') {
      await openMap(created.path);
    }
  };

  const handleQuickCreateFirstMap = async () => {
    await handleCreateEntry('', 'file', mw.defaultMapName);
  };

  const handleRenameEntry = async (node: MindMapTreeNode, newName: string) => {
    const clean = node.type === 'file' ? stripSuffix(newName.trim()) : newName.trim();
    if (!clean) return;
    const dir = parentDirOf(node.path);
    const to = dir ? `${dir}/${clean}` : clean;
    const res = await moveMindMapEntry(node.path, to);
    await loadTree(sortMode);
    if (activePath === node.path) {
      setActivePath(res.to);
      setLastMindmapPath(res.to);
    } else if (activePath && activePath.startsWith(node.path + '/')) {
      const updated = res.to + activePath.slice(node.path.length);
      setActivePath(updated);
      setLastMindmapPath(updated);
    }
  };

  const handleHeaderRenameCommit = async () => {
    setRenamingHeader(false);
    if (!activePath) return;
    const nextBase = stripSuffix(headerNameDraft.trim());
    const currentBase = stripSuffix(activePath.split('/').pop() ?? '');
    if (!nextBase || nextBase === currentBase) return;
    await flushSave();
    const dir = parentDirOf(activePath);
    const to = dir ? `${dir}/${nextBase}` : nextBase;
    try {
      const res = await moveMindMapEntry(activePath, to);
      setActivePath(res.to);
      setLastMindmapPath(res.to);
      await loadTree(sortMode);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'Rename failed');
    }
  };

  const handleMoveEntry = async (node: MindMapTreeNode, targetFolder: string) => {
    const baseName = node.name;
    const to = targetFolder ? `${targetFolder}/${baseName}` : baseName;
    const res = await moveMindMapEntry(node.path, to);
    await loadTree(sortMode);
    if (activePath === node.path) {
      setActivePath(res.to);
      setLastMindmapPath(res.to);
    } else if (activePath && activePath.startsWith(node.path + '/')) {
      const updated = res.to + activePath.slice(node.path.length);
      setActivePath(updated);
      setLastMindmapPath(updated);
    }
  };

  const handleDeleteEntry = async (node: MindMapTreeNode) => {
    if (activePath === node.path || (activePath && activePath.startsWith(node.path + '/'))) {
      dirtyRef.current = false;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setActivePath(null);
      setLastMindmapPath('');
      setActiveDoc(null);
      setSelectedNodeIds([]);
    }
    await deleteMindMapEntry(node.path);
    await loadTree(sortMode);
  };

  const handleDuplicateEntry = async (node: MindMapTreeNode) => {
    const res = await fetchMindMapFile(node.path);
    const dir = parentDirOf(node.path);
    const copyName = `${stripSuffix(node.name)}-${messages.contextMenu.duplicateSuffix}`;
    const to = dir ? `${dir}/${copyName}` : copyName;
    const cloned = cloneDoc(res.doc);
    cloned.sheets = cloned.sheets.map((s) => cloneSheetWithNewIds(s, s.title));
    cloned.activeSheetId = cloned.sheets[0]?.id;
    const created = await createMindMapEntry(to, 'file', cloned);
    await loadTree(sortMode);
    await openMap(created.path);
  };

  const handleExportXMindPath = async (path: string) => {
    try {
      if (path === activePathRef.current) {
        await flushSave();
      }
      const blob = await exportXMindBlob(path);
      const base = stripSuffix(path.split('/').pop() ?? 'mindmap');
      triggerBlobDownload(blob, `${base}.xmind`);
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : mw.exportFailed);
    }
  };

  const handleExport = async (kind: 'xmind' | 'svg' | 'png' | 'md') => {
    setExportMenuOpen(false);
    if (!activePath || !activeSheet) return;
    const baseName = stripSuffix(activePath.split('/').pop() ?? 'mindmap');
    try {
      if (kind === 'xmind') {
        await handleExportXMindPath(activePath);
      } else if (kind === 'md') {
        const md = exportSheetToMarkdown(activeSheet);
        triggerBlobDownload(
          new Blob([md], { type: 'text/markdown;charset=utf-8' }),
          `${baseName}-${activeSheet.title}.md`
        );
      } else {
        const sheetVisual = resolveSheetVisualStyle(activeSheet);
        const effTheme = activeSheetTheme ?? resolveEffectiveSheetTheme(activeSheet, preset);
        const layout =
          canvasRef.current?.getLayoutResult() ??
          computeMindMapLayout(activeSheet.rootTopic, activeSheet.layout, {
            rainbow: resolveEffectiveRainbow(activeSheet),
            polarity: effTheme.polarity,
            palette: effTheme.palette,
            branchShape: sheetVisual.branchShape,
            subBranchShape: sheetVisual.subBranchShape,
            borderlessMain: sheetVisual.borderlessMain,
            borderlessSub: sheetVisual.borderlessSub,
          });
        if (kind === 'svg') {
          await exportMindMapSvg(
            layout.nodes,
            layout.edges,
            layout.bounds,
            effTheme,
            baseName,
            layout.boundaries
          );
        } else {
          await exportMindMapPng(
            layout.nodes,
            layout.edges,
            layout.bounds,
            effTheme,
            baseName,
            layout.boundaries
          );
        }
      }
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : mw.exportFailed);
    }
  };

  const clearImportProgressLater = useCallback((delayMs: number) => {
    if (importClearTimerRef.current !== null) {
      window.clearTimeout(importClearTimerRef.current);
      importClearTimerRef.current = null;
    }
    if (delayMs <= 0) {
      setImportProgress(null);
      return;
    }
    importClearTimerRef.current = window.setTimeout(() => {
      importClearTimerRef.current = null;
      setImportProgress(null);
    }, delayMs);
  }, []);

  const triggerImportXMind = (parentFolder = '') => {
    if (importProgress) return;
    if (isDesktopApp()) {
      void (async () => {
        let succeeded = false;
        try {
          const res = await pickAndImportXMind(parentFolder);
          if (!res) {
            clearImportProgressLater(0);
            return;
          }
          succeeded = true;
          await loadTree(sortMode);
          await openMap(res.path);
          const displayName = stripSuffix(res.name);
          showToast(
            'success',
            res.importedAssets > 0
              ? t(mw.importSuccessWithAssets, { name: displayName, count: res.importedAssets })
              : t(mw.importSuccess, { name: displayName })
          );
        } catch (err) {
          showToast('error', err instanceof Error ? err.message : mw.importFailed);
        } finally {
          clearImportProgressLater(succeeded ? 250 : 0);
        }
      })();
      return;
    }
    importTargetFolderRef.current = parentFolder;
    xmindInputRef.current?.click();
  };

  const importXMindObject = useCallback(
    async (file: File, parentFolder = '') => {
      let succeeded = false;
      setImportProgress({ phase: 'uploading', percent: 5, fileName: file.name });
      try {
        const res = await importXMindFile(file, parentFolder, setImportProgress);
        succeeded = true;
        await loadTree(sortMode);
        await openMap(res.path);
        const displayName = stripSuffix(res.name);
        showToast(
          'success',
          res.importedAssets > 0
            ? t(mw.importSuccessWithAssets, { name: displayName, count: res.importedAssets })
            : t(mw.importSuccess, { name: displayName })
        );
      } catch (err) {
        showToast('error', err instanceof Error ? err.message : mw.importFailed);
      } finally {
        clearImportProgressLater(succeeded ? 250 : 0);
      }
    },
    [
      loadTree,
      sortMode,
      openMap,
      showToast,
      t,
      mw.importSuccessWithAssets,
      mw.importSuccess,
      mw.importFailed,
      clearImportProgressLater,
    ]
  );

  const handleXMindFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await importXMindObject(file, importTargetFolderRef.current);
  };

  // Multi-sheet actions
  const handleSelectSheet = (sheetId: string) => {
    if (!activeDoc || activeDoc.activeSheetId === sheetId) return;
    const target = activeDoc.sheets.find((s) => s.id === sheetId);
    if (!target) return;
    const next = { ...activeDoc, activeSheetId: sheetId };
    activeDocRef.current = next;
    setActiveDoc(next);
    setSelectedNodeIds([target.rootTopic.id]);
    setSearchOpen(false);
    setSearchQuery('');
    scheduleSave();
  };

  const handleAddSheet = () => {
    if (!activeDoc) return;
    const title = t(mw.defaultSheetName, { index: activeDoc.sheets.length + 1 });
    const newSheet = createDefaultSheet(title, 'mindmap');
    mutateDoc(
      (prev) => ({
        ...prev,
        activeSheetId: newSheet.id,
        sheets: [...prev.sheets, newSheet],
      }),
      'push'
    );
    setSelectedNodeIds([newSheet.rootTopic.id]);
  };

  const handleCommitSheetRename = () => {
    const id = editingSheetId;
    setEditingSheetId(null);
    if (!id || !activeDoc) return;
    const nextTitle = sheetNameDraft.trim();
    if (!nextTitle) return;
    mutateDoc(
      (prev) => ({
        ...prev,
        sheets: prev.sheets.map((s) => (s.id === id ? { ...s, title: nextTitle } : s)),
      }),
      'push'
    );
  };

  const handleDuplicateSheet = (sheetId: string) => {
    if (!activeDoc) return;
    const src = activeDoc.sheets.find((s) => s.id === sheetId);
    if (!src) return;
    const copy = cloneSheetWithNewIds(src, `${src.title} (${messages.contextMenu.duplicateSuffix})`);
    mutateDoc(
      (prev) => ({
        ...prev,
        activeSheetId: copy.id,
        sheets: [...prev.sheets, copy],
      }),
      'push'
    );
    setSelectedNodeIds([copy.rootTopic.id]);
  };

  const handleDeleteSheet = (sheetId: string) => {
    if (!activeDoc || activeDoc.sheets.length <= 1) return;
    const remaining = activeDoc.sheets.filter((s) => s.id !== sheetId);
    const nextActive =
      activeDoc.activeSheetId === sheetId ? remaining[0] : activeSheet ?? remaining[0];
    mutateDoc(
      (prev) => ({
        ...prev,
        activeSheetId: nextActive.id,
        sheets: prev.sheets.filter((s) => s.id !== sheetId),
      }),
      'push'
    );
    setSelectedNodeIds([nextActive.rootTopic.id]);
  };

  const sheetMenuEntries = useMemo<ContextMenuEntry[]>(() => {
    if (!sheetMenu || !activeDoc) return [];
    const target = activeDoc.sheets.find((s) => s.id === sheetMenu.sheetId);
    if (!target) return [];
    return [
      {
        id: 'sh-ren',
        label: mw.renameSheet,
        icon: Pencil,
        onSelect: () => {
          setSheetNameDraft(target.title);
          setEditingSheetId(target.id);
        },
      },
      {
        id: 'sh-dup',
        label: mw.duplicateSheet,
        icon: Copy,
        onSelect: () => handleDuplicateSheet(target.id),
      },
      { type: 'separator', id: 'sh-sep' },
      {
        id: 'sh-del',
        label: mw.deleteSheet,
        icon: Trash2,
        danger: true,
        disabled: activeDoc.sheets.length <= 1,
        onSelect: () => handleDeleteSheet(target.id),
      },
    ];
  }, [sheetMenu, activeDoc, mw]);

  const filteredTree = useMemo(() => filterTree(tree, treeFilter), [tree, treeFilter]);
  const canUndo = historyRef.current.past.length > 0;
  const canRedo = historyRef.current.future.length > 0;
  const activeBaseName = activePath ? stripSuffix(activePath.split('/').pop() ?? '') : '';

  // Ensure a valid sheet id exists if somehow empty
  void genId;

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-oc-bg text-oc-text">
      {/* Hidden File Inputs */}
      <input
        ref={xmindInputRef}
        type="file"
        accept=".xmind"
        className="hidden"
        onChange={handleXMindFileSelected}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void uploadImageForNode(f);
        }}
      />

      {/* Mobile Sidebar Backdrop */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] md:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        />
      )}

      {/* Left Sidebar Tree (Desktop persistent + Mobile slide-over drawer) */}
      {(!sidebarCollapsed || mobileSidebarOpen) && (
        <>
          <aside
            data-mindmap-sidebar="true"
            style={{ '--mm-sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
            className={`${
              mobileSidebarOpen
                ? 'fixed inset-y-0 left-0 z-40 flex w-72 max-w-[82vw] shadow-2xl'
                : 'hidden'
            } ${
              sidebarCollapsed ? 'md:hidden' : 'md:static md:z-auto md:flex md:w-[var(--mm-sidebar-w)] md:shadow-none'
            } h-full shrink-0 flex-col border-r border-oc-border bg-oc-sidebar`}
          >
            <div className="shrink-0 border-b border-oc-border p-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-oc-muted" />
                <input
                  type="text"
                  value={treeFilter}
                  onChange={(e) => setTreeFilter(e.target.value)}
                  placeholder={mw.searchMapsPlaceholder}
                  className="w-full rounded-lg border border-oc-border bg-oc-bg py-1.5 pl-8 pr-7 text-xs text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
                />
                {treeFilter && (
                  <button
                    type="button"
                    onClick={() => setTreeFilter('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-oc-muted hover:text-oc-text"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="min-h-0 flex-1">
              <MindMapTree
                items={filteredTree}
                activePath={activePath}
                sortMode={sortMode}
                refreshing={refreshing}
                onSortChange={(s) => void handleSortChange(s)}
                onRefresh={() => void handleRefresh()}
                onImportXMind={triggerImportXMind}
                onSelectFile={(p) => {
                  void openMap(p);
                  setMobileSidebarOpen(false);
                }}
                onCreate={handleCreateEntry}
                onRename={handleRenameEntry}
                onMove={handleMoveEntry}
                onDelete={handleDeleteEntry}
                onDuplicate={handleDuplicateEntry}
                onExportXMind={async (n) => handleExportXMindPath(n.path)}
              />
            </div>
          </aside>

          {!sidebarCollapsed && (
            <div className="hidden h-full md:flex">
              <ResizeHandle
                width={sidebarWidth}
                min={200}
                max={420}
                defaultWidth={260}
                direction="left"
                onChange={setSidebarWidth}
                ariaLabel={messages.resize.leftSidebar}
              />
            </div>
          )}
        </>
      )}

      {/* Center Column: Header + Canvas + Bottom Multi-Sheet Bar */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header Bar */}
        <header className="relative z-30 flex h-12 shrink-0 items-center justify-between gap-2 border-b border-oc-border bg-oc-sidebar/70 px-3 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined' && window.innerWidth < 768) {
                  setMobileSidebarOpen((v) => !v);
                } else {
                  toggleSidebar();
                }
              }}
              className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              title={
                sidebarCollapsed ? messages.editor.expandSidebarTitle : messages.editor.collapseSidebarTitle
              }
              aria-label={
                sidebarCollapsed ? messages.editor.expandSidebarTitle : messages.editor.collapseSidebarTitle
              }
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>

            {activePath ? (
              renamingHeader ? (
                <input
                  autoFocus
                  type="text"
                  value={headerNameDraft}
                  onChange={(e) => setHeaderNameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleHeaderRenameCommit();
                    else if (e.key === 'Escape') setRenamingHeader(false);
                  }}
                  onBlur={() => void handleHeaderRenameCommit()}
                  className="w-56 rounded-md border border-oc-accent bg-oc-bg px-2 py-0.5 text-sm font-semibold text-oc-text outline-none"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setHeaderNameDraft(activeBaseName);
                    setRenamingHeader(true);
                  }}
                  className="min-w-0 truncate rounded-md px-1.5 py-0.5 text-left hover:bg-oc-elevated"
                  title={messages.editor.renameTitleHint}
                >
                  <div className="truncate text-sm font-semibold leading-tight text-oc-text">
                    {activeBaseName}
                  </div>
                  <div className="truncate text-[10px] leading-tight text-oc-muted">
                    {activePath}
                  </div>
                </button>
              )
            ) : (
              <div className="flex items-center gap-1.5 text-sm font-semibold text-oc-text">
                <Network className="h-4 w-4 text-oc-accent" />
                <span>{messages.mindmap.title}</span>
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {activeDoc && (
              <>
                <span className="hidden items-center gap-1 text-[11px] text-oc-muted sm:inline-flex">
                  {saveStatus === 'saving' ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {messages.editor.statusSaving}
                    </>
                  ) : saveStatus === 'saved' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-500" />
                      {messages.editor.statusSaved}
                    </>
                  ) : saveStatus === 'dirty' ? (
                    messages.editor.statusDirty
                  ) : (
                    <span className="text-rose-500">{messages.editor.statusError}</span>
                  )}
                </span>

                <div className="mx-0.5 h-4 w-px bg-oc-border" />

                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={handleUndo}
                  className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text disabled:opacity-35"
                  title="Ctrl+Z"
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={!canRedo}
                  onClick={handleRedo}
                  className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text disabled:opacity-35"
                  title="Ctrl+Y"
                >
                  <Redo2 className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void flushSave()}
                  className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
                  title={messages.editor.saveNowTitle}
                >
                  <Save className="h-4 w-4" />
                </button>

                <div className="mx-0.5 h-4 w-px bg-oc-border" />

                {/* Canvas / Outliner View Mode Pill */}
                <div className="flex items-center rounded-lg border border-oc-border bg-oc-bg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setViewMode('canvas')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                      viewMode === 'canvas'
                        ? 'bg-oc-accent text-white shadow-sm'
                        : 'text-oc-muted hover:text-oc-text'
                    }`}
                  >
                    <Network className="h-3 w-3" />
                    <span>{mw.viewCanvas}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('outliner')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition ${
                      viewMode === 'outliner'
                        ? 'bg-oc-accent text-white shadow-sm'
                        : 'text-oc-muted hover:text-oc-text'
                    }`}
                  >
                    <ListTree className="h-3 w-3" />
                    <span>{mw.viewOutliner}</span>
                  </button>
                </div>
              </>
            )}

            <button
              type="button"
              onClick={() => triggerImportXMind('')}
              className="hidden items-center gap-1 rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5 text-xs text-oc-text hover:bg-oc-elevated sm:inline-flex"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{mw.importXmind}</span>
            </button>

            {activeDoc && (
              <div className="relative" ref={exportMenuRef}>
                <button
                  type="button"
                  onClick={() => setExportMenuOpen((o) => !o)}
                  className="inline-flex items-center gap-1 rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5 text-xs text-oc-text hover:bg-oc-elevated"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{mw.export}</span>
                  <ChevronDown className="h-3 w-3 text-oc-muted" />
                </button>
                {exportMenuOpen && (
                  <div
                    data-export-menu="true"
                    className="absolute right-0 top-full z-50 mt-1.5 w-48 overflow-hidden rounded-xl border border-oc-border bg-oc-sidebar p-1 shadow-2xl"
                  >
                    <button
                      type="button"
                      onClick={() => void handleExport('xmind')}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-oc-text hover:bg-oc-elevated"
                    >
                      <Download className="h-3.5 w-3.5 text-oc-accent" />
                      <span>{mw.exportXmind}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExport('svg')}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-oc-text hover:bg-oc-elevated"
                    >
                      <FileCode2 className="h-3.5 w-3.5 text-oc-muted" />
                      <span>{mw.exportSvg}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExport('png')}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-oc-text hover:bg-oc-elevated"
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-oc-muted" />
                      <span>{mw.exportPng}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExport('md')}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-oc-text hover:bg-oc-elevated"
                    >
                      <FileText className="h-3.5 w-3.5 text-oc-muted" />
                      <span>{mw.exportMd}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={toggleInspector}
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                inspectorOpen
                  ? 'bg-oc-accent/15 text-oc-accent ring-1 ring-oc-accent/40'
                  : 'border border-oc-border bg-oc-bg text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
              }`}
              title={mw.inspectorTitle}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{mw.inspector}</span>
            </button>
          </div>
        </header>

        {/* Canvas Area */}
        <div
          className={
            canvasFullscreen
              ? 'fixed inset-0 z-40 bg-oc-bg'
              : 'relative min-h-0 flex-1'
          }
        >
          {loadingMap ? (
            <div className="flex h-full items-center justify-center text-sm text-oc-muted">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {messages.notesPage.loadingTree}
            </div>
          ) : activeSheet ? (
            viewMode === 'outliner' ? (
              <MindMapOutliner
                sheet={activeSheet}
                selectedNodeId={primarySelectedId}
                onSelectNode={(id) => setSelectedNodeIds([id])}
                onUpdateRoot={handleUpdateRoot}
                onOpenImage={(src, alt) => setLightbox({ src, alt })}
              />
            ) : (
              <MindMapCanvas
                ref={canvasRef}
                sheet={activeSheet}
                selectedNodeIds={selectedNodeIds}
                searchOpen={searchOpen}
                searchQuery={searchQuery}
                rainbowBranches={resolveEffectiveRainbow(activeSheet)}
                wheelMode={wheelMode}
                onSearchOpenChange={setSearchOpen}
                onSearchQueryChange={setSearchQuery}
                onSelectNodes={setSelectedNodeIds}
                onUpdateRoot={handleUpdateRoot}
                onChangeLayout={handleChangeLayout}
                onChangeBranchShape={handleChangeBranchShape}
                onUpdateSheetTheme={handleUpdateSheetTheme}
                onToggleRainbow={handleToggleRainbow}
                onToggleWheelMode={toggleWheelMode}
                onOpenImage={(src, alt) => setLightbox({ src, alt })}
                onUploadImageForSelected={() => void triggerUploadNodeImage()}
                onDropImageOnNode={(nodeId, file) => void uploadImageForNode(file, nodeId)}
                onDropXMindFile={(file) => void importXMindObject(file, '')}
                onCopyNodes={handleCopyNodes}
                onCutNodes={handleCutNodes}
                onPasteClipboard={handlePasteClipboard}
                onSaveNow={() => void flushSave()}
                onExport={(kind) => void handleExport(kind)}
                onUndo={handleUndo}
                onRedo={handleRedo}
                isFullscreen={canvasFullscreen}
                onToggleFullscreen={() => setCanvasFullscreen((v) => !v)}
              />
            )
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-oc-accent/15 text-oc-accent">
                <Network className="h-7 w-7" />
              </div>
              <p className="max-w-sm text-sm text-oc-muted">{mw.emptyWorkspace}</p>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleQuickCreateFirstMap()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-oc-accent px-4 py-2 text-xs font-medium text-white shadow-sm hover:bg-oc-accent-hover"
                >
                  <Plus className="h-4 w-4" />
                  <span>{mw.createFirstMap}</span>
                </button>
                <button
                  type="button"
                  onClick={() => triggerImportXMind('')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-oc-border bg-oc-sidebar px-4 py-2 text-xs font-medium text-oc-text hover:bg-oc-elevated"
                >
                  <Upload className="h-4 w-4" />
                  <span>{mw.importXmind}</span>
                </button>
              </div>
            </div>
          )}

          {/* Toast Notification */}
          {toast && (
            <div
              className={`pointer-events-none absolute right-4 top-3 z-40 rounded-xl border px-3 py-2 text-xs font-medium shadow-xl backdrop-blur ${
                toast.kind === 'error'
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-500'
                  : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-500'
              }`}
            >
              {toast.text}
            </div>
          )}
        </div>

        {/* Bottom Multi-Sheet Tab Bar */}
        {activeDoc && activeSheet && (
          <footer className="flex h-9 shrink-0 items-center justify-between gap-2 border-t border-oc-border bg-oc-sidebar px-2">
            <div className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto">
              {activeDoc.sheets.map((s) => {
                const isActive = s.id === activeSheet.id;
                const isEditing = editingSheetId === s.id;
                return (
                  <div
                    key={s.id}
                    onClick={() => handleSelectSheet(s.id)}
                    onDoubleClick={() => {
                      setSheetNameDraft(s.title);
                      setEditingSheetId(s.id);
                    }}
                    onContextMenu={(e) => {
                      if (e.shiftKey) return;
                      e.preventDefault();
                      e.stopPropagation();
                      setSheetMenu({ x: e.clientX, y: e.clientY, sheetId: s.id });
                    }}
                    className={`flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs transition ${
                      isActive
                        ? 'bg-oc-bg font-semibold text-oc-accent shadow-sm ring-1 ring-oc-border'
                        : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                    }`}
                  >
                    {isEditing ? (
                      <input
                        autoFocus
                        type="text"
                        value={sheetNameDraft}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setSheetNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') handleCommitSheetRename();
                          else if (e.key === 'Escape') setEditingSheetId(null);
                        }}
                        onBlur={handleCommitSheetRename}
                        className="w-28 rounded border border-oc-accent bg-oc-bg px-1 py-0 text-xs text-oc-text outline-none"
                      />
                    ) : (
                      <span className="max-w-[160px] truncate">{s.title}</span>
                    )}
                  </div>
                );
              })}

              <button
                type="button"
                onClick={handleAddSheet}
                className="ml-0.5 rounded-lg p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
                title={mw.addSheet}
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="hidden shrink-0 text-[10px] text-oc-muted/80 xl:block">
              {mw.canvasShortcutsHint}
            </div>
          </footer>
        )}
      </div>

      {/* Right Node Inspector */}
      {inspectorOpen && (
        <>
          <ResizeHandle
            width={inspectorWidth}
            min={240}
            max={440}
            defaultWidth={300}
            direction="right"
            onChange={setInspectorWidth}
            ariaLabel={mw.inspector}
          />
          <NodeInspector
            node={selectedNode}
            nodeDepth={
              activeSheet && selectedNode
                ? findNodeDepth(activeSheet.rootTopic, selectedNode.id)
                : undefined
            }
            selectedNodes={selectedNodes}
            sheet={activeSheet}
            sheetTheme={activeSheetTheme}
            rainbowBranches={activeSheet ? resolveEffectiveRainbow(activeSheet) : false}
            width={inspectorWidth}
            uploading={uploadingImage}
            onUpdateNode={handleUpdateSelectedNode}
            onUpdateTextField={handleUpdateSelectedTextField}
            onBatchUpdate={handleBatchUpdate}
            onBatchDelete={handleBatchDelete}
            onChangeLayout={handleChangeLayout}
            onChangeBranchShape={handleChangeBranchShape}
            onToggleRainbow={handleToggleRainbow}
            onUpdateSheetTheme={handleUpdateSheetTheme}
            onUploadImage={() => void triggerUploadNodeImage()}
            onOpenImage={(src, alt) => setLightbox({ src, alt })}
            onClose={toggleInspector}
          />
        </>
      )}

      {/* Sheet Tab Context Menu */}
      <ContextMenu
        open={Boolean(sheetMenu)}
        x={sheetMenu?.x ?? 0}
        y={sheetMenu?.y ?? 0}
        entries={sheetMenuEntries}
        onClose={() => setSheetMenu(null)}
      />

      {/* Floating XMind Import Progress Card */}
      {importProgress && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 w-80 rounded-xl border border-oc-border bg-oc-panel/95 p-3.5 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-oc-accent" />
              <span className="truncate text-xs font-semibold text-oc-text">
                {mw.importingTitle}
              </span>
            </div>
            <span className="shrink-0 font-mono text-[11px] font-medium text-oc-accent">
              {Math.min(100, Math.max(0, Math.round(importProgress.percent)))}%
            </span>
          </div>
          {importProgress.fileName && (
            <p className="mt-1.5 truncate text-[11px] font-medium text-oc-text/85">
              {importProgress.fileName}
            </p>
          )}
          <p className="mt-0.5 truncate text-[11px] text-oc-muted">
            {importProgress.phase === 'reading'
              ? mw.importPhaseReading
              : importProgress.phase === 'uploading'
                ? mw.importPhaseUploading
                : importProgress.phase === 'parsing'
                  ? mw.importPhaseParsing
                  : importProgress.phase === 'assets'
                    ? t(mw.importPhaseAssets, {
                        current: importProgress.current ?? 0,
                        total: importProgress.total ?? 0,
                      })
                    : importProgress.phase === 'saving'
                      ? mw.importPhaseSaving
                      : mw.importPhaseDone}
          </p>
          <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-oc-border/70">
            <div
              className="h-full rounded-full bg-oc-accent transition-all duration-200 ease-out"
              style={{ width: `${Math.min(100, Math.max(4, importProgress.percent))}%` }}
            />
          </div>
        </div>
      )}

      {/* Lossless 100% Original Image Lightbox */}
      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
