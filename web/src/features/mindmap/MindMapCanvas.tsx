import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Focus,
  GitBranchPlus,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Maximize,
  Maximize2,
  Minimize,
  Minimize2,
  Minus,
  MousePointer2,
  Network,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Sigma,
  Trash2,
  UnfoldVertical,
  Upload,
  X,
} from 'lucide-react';
import { ContextMenu, type ContextMenuEntry } from '../../components/ContextMenu';
import { useI18n } from '../../i18n';
import { resolveAssetUrl } from '../../services/api';
import { openExternalUrl } from '../../services/desktop';
import { useAppStore } from '../../stores/useAppStore';
import { getThemePreset } from '../../themes/presets';
import {
  computeMindMapLayout,
  findSpatialNeighbor,
  resolveSheetVisualStyle,
  type LayoutOptions,
  type LiveNodeResize,
  type MindMapLayoutResult,
  type PositionedNode,
} from './layoutEngine';
import { MarkerIcon } from './MarkerIcon';
import {
  buildFencedCodeTitle,
  extractPrimaryFencedCode,
  renderCodeSegmentsHtml,
  subscribeCodeLanguagesReady,
} from './codeBlock';
import { getCodeTheme } from './codeThemes';
import { NodeCodeEditor } from './NodeCodeEditor';
import {
  areRunsEqual,
  getEffectiveRuns,
  parseEditorDomToRuns,
  runsToEditorHtml,
} from './richText';
import {
  addChildNode,
  addSiblingBeforeNode,
  addSiblingNode,
  deleteNodes,
  duplicateNode,
  expandAncestors,
  isDescendant,
  moveSiblingRelative,
  moveSiblingStep,
  pickBalancedSide,
  pinMindMapSides,
  reparentNode,
  reparentNodes,
  searchNodes,
  setAllCollapsed,
  toggleCollapse,
  toggleTopicStyleFlag,
  updateNode,
  updateNodes,
  wrapWithParentNode,
} from './treeOps';
import {
  buildEquationPatch,
  getNodeEquation,
  renderEquationHtml,
  subscribeEquationFontsReady,
} from './equation';
import { getBranchShapeLabel } from './BranchShapeIcon';
import {
  contrastTextFor,
  getMapThemePresetLabel,
  hasXMindNativeTheme,
  MINDMAP_THEME_PRESETS,
  mixHexColors,
  resolveEffectiveSheetTheme,
} from './sheetThemes';
import {
  BRANCH_SHAPES,
  NODE_TEXT_SWATCHES,
  type BranchShape,
  type MindMapLayout,
  type MindMapSheet,
  type SheetTheme,
  type TopicNode,
  type TopicTextRun,
} from './types';

export interface MindMapCanvasHandle {
  fitToScreen: () => void;
  centerRoot: () => void;
  getLayoutResult: () => MindMapLayoutResult;
  ensureNodeVisible: (nodeId: string) => void;
}

interface MindMapCanvasProps {
  sheet: MindMapSheet;
  selectedNodeIds: string[];
  searchOpen: boolean;
  searchQuery: string;
  rainbowBranches: boolean;
  wheelMode: 'pan' | 'zoom';
  onSearchOpenChange: (open: boolean) => void;
  onSearchQueryChange: (query: string) => void;
  onSelectNodes: (ids: string[]) => void;
  onUpdateRoot: (nextRoot: TopicNode, historyMode?: 'push' | 'coalesce' | 'none') => void;
  onChangeLayout: (layout: MindMapLayout) => void;
  onChangeBranchShape: (shape: BranchShape | undefined) => void;
  onUpdateSheetTheme: (updater: (prev: SheetTheme | undefined) => SheetTheme | undefined) => void;
  onToggleRainbow: () => void;
  onToggleWheelMode: () => void;
  onOpenImage: (url: string, alt: string) => void;
  onUploadImageForSelected: () => void;
  onDropImageOnNode: (nodeId: string, file: File) => void;
  onDropXMindFile: (file: File) => void;
  onCopyNodes: (ids: string[]) => void;
  onCutNodes: (ids: string[]) => void;
  onPasteClipboard: (e?: ClipboardEvent) => void;
  onSaveNow: () => void;
  onExport: (kind: 'xmind' | 'svg' | 'png' | 'md') => void;
  onUndo: () => void;
  onRedo: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
}

interface ViewTransform {
  x: number;
  y: number;
  zoom: number;
}

interface DropIndicator {
  targetId: string;
  mode: 'child' | 'before' | 'after';
  side?: 'left' | 'right';
}

interface MarqueeRect {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3.0;

function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(z.toFixed(3))));
}

function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable;
}

export const MindMapCanvas = forwardRef<MindMapCanvasHandle, MindMapCanvasProps>(
  function MindMapCanvas(
    {
      sheet,
      selectedNodeIds,
      searchOpen,
      searchQuery,
      rainbowBranches,
      wheelMode,
      onSearchOpenChange,
      onSearchQueryChange,
      onSelectNodes,
      onUpdateRoot,
      onChangeLayout,
      onChangeBranchShape,
      onUpdateSheetTheme,
      onToggleRainbow,
      onToggleWheelMode,
      onOpenImage,
      onUploadImageForSelected,
      onDropImageOnNode,
      onDropXMindFile,
      onCopyNodes,
      onCutNodes,
      onPasteClipboard,
      onSaveNow,
      onExport,
      onUndo,
      onRedo,
      isFullscreen = false,
      onToggleFullscreen,
    },
    ref
  ) {
    const { messages, t } = useI18n();
    const mw = messages.mindmapWorkspace;
    const activePresetId = useAppStore((s) => s.activePresetId);
    const mindmapCodeTheme = useAppStore((s) => s.mindmapCodeTheme);
    const setMindmapCodeTheme = useAppStore((s) => s.setMindmapCodeTheme);
    const mindmapCodeTabSize = useAppStore((s) => s.mindmapCodeTabSize);
    const mindmapCodeLineNumbers = useAppStore((s) => s.mindmapCodeLineNumbers);
    const activeCodeTheme = useMemo(() => getCodeTheme(mindmapCodeTheme), [mindmapCodeTheme]);
    const preset = useMemo(() => getThemePreset(activePresetId), [activePresetId]);
    const sheetTheme = useMemo(() => resolveEffectiveSheetTheme(sheet, preset), [sheet, preset]);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);
    const editInputRef = useRef<HTMLDivElement | null>(null);
    const editingInitDoneRef = useRef(false);
    const editingOrigTitleRef = useRef('');
    const editingOrigRichRef = useRef<TopicTextRun[] | undefined>(undefined);
    const editingInitialRunsRef = useRef<TopicTextRun[]>([]);

    const selectedSet = useMemo(() => new Set(selectedNodeIds), [selectedNodeIds]);
    const primarySelectedId =
      selectedNodeIds.length > 0 ? selectedNodeIds[selectedNodeIds.length - 1] : null;

    const [view, setView] = useState<ViewTransform>({ x: 0, y: 0, zoom: 1 });
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [hoveredNote, setHoveredNote] = useState<{
      nodeId: string;
      text: string;
      x: number;
      y: number;
    } | null>(null);

    const [editingId, setEditingId] = useState<string | null>(null);
    const [editingSelectAll, setEditingSelectAll] = useState(true);
    const [formatState, setFormatState] = useState({ bold: false, italic: false });
    const editingCommitLockRef = useRef(false);
    const justOpenedFromShortcutRef = useRef(0);

    const [editingEqId, setEditingEqId] = useState<string | null>(null);
    const [eqDraft, setEqDraft] = useState('');
    const eqTextareaRef = useRef<HTMLTextAreaElement | null>(null);
    const [eqFontVersion, setEqFontVersion] = useState(0);

    const [editingCodeId, setEditingCodeId] = useState<string | null>(null);
    const [codeMeta, setCodeMeta] = useState<{
      lang: string;
      code: string;
      before: string;
      after: string;
    } | null>(null);

    useEffect(() => {
      return subscribeEquationFontsReady(() => {
        setEqFontVersion((v) => v + 1);
      });
    }, []);

    const [codeLangVersion, setCodeLangVersion] = useState(0);
    useEffect(() => {
      return subscribeCodeLanguagesReady(() => {
        setCodeLangVersion((v) => v + 1);
      });
    }, []);

    const [searchMatchIdx, setSearchMatchIdx] = useState(0);
    const [spaceHeld, setSpaceHeld] = useState(false);
    const spaceDraggedRef = useRef(false);
    const spaceDownRef = useRef(false);

    const panDragRef = useRef<{
      pointerId: number;
      startX: number;
      startY: number;
      origX: number;
      origY: number;
      isRightButton: boolean;
      moved: boolean;
      isTouch?: boolean;
      tappedNodeId?: string | null;
    } | null>(null);
    const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
    const pinchRef = useRef<{
      startDist: number;
      startMidX: number;
      startMidY: number;
      origX: number;
      origY: number;
      origZoom: number;
    } | null>(null);
    const viewRef = useRef(view);
    viewRef.current = view;
    const suppressNextContextMenuRef = useRef(false);

    const marqueeRef = useRef<{
      pointerId: number;
      startX: number;
      startY: number;
    } | null>(null);
    const [marquee, setMarquee] = useState<MarqueeRect | null>(null);

    const nodeDragRef = useRef<{
      pointerId: number;
      nodeId: string;
      dragIds: string[];
      startX: number;
      startY: number;
      moved: boolean;
      canDrag: boolean;
      clickedImage: boolean;
    } | null>(null);

    const [dragGhost, setDragGhost] = useState<{
      nodeIds: string[];
      title: string;
      clientX: number;
      clientY: number;
    } | null>(null);
    const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);

    const [fileDragMode, setFileDragMode] = useState<'none' | 'image' | 'xmind'>('none');
    const [fileDropTargetId, setFileDropTargetId] = useState<string | null>(null);

    const [liveImageResize, setLiveImageResize] = useState<{
      nodeId: string;
      width: number;
      height: number;
    } | null>(null);
    const imgResizeRef = useRef<{
      pointerId: number;
      nodeId: string;
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startX: number;
      startY: number;
      origW: number;
      origH: number;
      aspect: number;
      currW: number;
      currH: number;
    } | null>(null);

    const [liveNodeResize, setLiveNodeResize] = useState<LiveNodeResize | null>(null);
    const nodeResizeRef = useRef<{
      pointerId: number;
      nodeId: string;
      edge: 'left' | 'right';
      scale: number;
      startX: number;
      origW: number;
      currW: number;
      captured: boolean;
    } | null>(null);

    const [contextMenu, setContextMenu] = useState<{
      x: number;
      y: number;
      nodeId: string | null;
    } | null>(null);

    const sheetVisual = useMemo(() => resolveSheetVisualStyle(sheet), [sheet]);

    const layoutOptions = useMemo<LayoutOptions>(
      () => ({
        rainbow: rainbowBranches,
        polarity: sheetTheme.polarity,
        palette: sheetTheme.palette,
        branchShape: sheetVisual.branchShape,
        subBranchShape: sheetVisual.subBranchShape,
        borderlessMain: sheetVisual.borderlessMain,
        borderlessSub: sheetVisual.borderlessSub,
        liveImageResize,
        liveNodeResize,
      }),
      [rainbowBranches, sheetTheme.polarity, sheetTheme.palette, sheetVisual, liveImageResize, liveNodeResize]
    );

    const layoutResult = useMemo(
      () => computeMindMapLayout(sheet.rootTopic, sheet.layout, layoutOptions),
      [sheet.rootTopic, sheet.layout, layoutOptions, eqFontVersion]
    );
    const layoutResultRef = useRef(layoutResult);
    layoutResultRef.current = layoutResult;

    const searchMatches = useMemo(
      () => searchNodes(sheet.rootTopic, searchQuery),
      [sheet.rootTopic, searchQuery]
    );
    const searchMatchSet = useMemo(() => new Set(searchMatches), [searchMatches]);

    useEffect(() => {
      setSearchMatchIdx(0);
    }, [searchQuery, sheet.id]);

    const fitToScreen = useCallback(() => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 20) return;
      const { bounds } = layoutResultRef.current;
      const pad = 48;
      const scaleX = (rect.width - pad * 2) / Math.max(1, bounds.width);
      const scaleY = (rect.height - pad * 2) / Math.max(1, bounds.height);
      const zoom = clampZoom(Math.min(1.15, Math.min(scaleX, scaleY)));
      const centerX = bounds.minX + bounds.width / 2;
      const centerY = bounds.minY + bounds.height / 2;
      setView({
        x: rect.width / 2 - centerX * zoom,
        y: rect.height / 2 - centerY * zoom,
        zoom,
      });
    }, []);

    const centerRoot = useCallback(() => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const rootP = layoutResultRef.current.nodes.find((n) => n.depth === 0);
      if (!rootP) return;
      setView((prev) => ({
        ...prev,
        x: rect.width / 2 - (rootP.x + rootP.width / 2) * prev.zoom,
        y: rect.height / 2 - (rootP.y + rootP.height / 2) * prev.zoom,
      }));
    }, []);

    const ensureNodeVisible = useCallback((nodeId: string, nextLayout?: MindMapLayoutResult) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const list = nextLayout ? nextLayout.nodes : layoutResultRef.current.nodes;
      const pn = list.find((n) => n.id === nodeId);
      if (!pn) return;
      setView((prev) => {
        const sx = prev.x + (pn.x + pn.width / 2) * prev.zoom;
        const sy = prev.y + (pn.y + pn.height / 2) * prev.zoom;
        const margin = 80;
        let dx = 0;
        let dy = 0;
        if (sx < margin) dx = rect.width / 2 - sx;
        else if (sx > rect.width - margin) dx = rect.width / 2 - sx;
        if (sy < margin) dy = rect.height / 2 - sy;
        else if (sy > rect.height - margin) dy = rect.height / 2 - sy;
        if (dx === 0 && dy === 0) return prev;
        return { ...prev, x: prev.x + dx, y: prev.y + dy };
      });
    }, []);

    const ensureNodeVisibleNextFrame = useCallback(
      (nodeId: string, nextRoot?: TopicNode) => {
        requestAnimationFrame(() => {
          const layoutToUse = nextRoot
            ? computeMindMapLayout(nextRoot, sheet.layout, layoutOptions)
            : undefined;
          ensureNodeVisible(nodeId, layoutToUse);
        });
      },
      [ensureNodeVisible, sheet.layout, layoutOptions]
    );

    useImperativeHandle(
      ref,
      () => ({
        fitToScreen,
        centerRoot,
        getLayoutResult: () => layoutResultRef.current,
        ensureNodeVisible: (id: string) => ensureNodeVisible(id),
      }),
      [fitToScreen, centerRoot, ensureNodeVisible]
    );

    // Auto-fit when switching sheets
    const lastFittedSheetIdRef = useRef<string | null>(null);
    useLayoutEffect(() => {
      if (lastFittedSheetIdRef.current === sheet.id) return;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width >= 20 && rect.height >= 20) {
        fitToScreen();
        lastFittedSheetIdRef.current = sheet.id;
      }
    }, [sheet.id, fitToScreen]);

    useEffect(() => {
      const el = containerRef.current;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        if (lastFittedSheetIdRef.current !== sheet.id) {
          const rect = el.getBoundingClientRect();
          if (rect.width >= 20 && rect.height >= 20) {
            fitToScreen();
            lastFittedSheetIdRef.current = sheet.id;
          }
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, [sheet.id, fitToScreen]);

    // Cancel inline edit & popovers when switching sheets
    useEffect(() => {
      setEditingId(null);
      setEditingEqId(null);
      setEditingCodeId(null);
      setCodeMeta(null);
      setContextMenu(null);
      setHoveredNote(null);
    }, [sheet.id]);

    useEffect(() => {
      if (searchOpen) {
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    }, [searchOpen]);

    const refreshFormatState = useCallback(() => {
      try {
        setFormatState({
          bold: document.queryCommandState('bold'),
          italic: document.queryCommandState('italic'),
        });
      } catch {
        // ignore queryCommandState errors in unsupported contexts
      }
    }, []);

    // Populate, focus, and select contents when opening the rich inline contentEditable editor
    useEffect(() => {
      if (!editingId) return;
      editingCommitLockRef.current = false;
      if (editingInitDoneRef.current) {
        // Already focused synchronously via flushSync for Type-to-Edit / IME
        refreshFormatState();
        return;
      }
      editingInitDoneRef.current = true;
      requestAnimationFrame(() => {
        const el = editInputRef.current;
        if (!el) return;
        el.innerHTML = runsToEditorHtml(editingInitialRunsRef.current);
        el.focus();
        const sel = window.getSelection();
        if (sel) {
          const range = document.createRange();
          range.selectNodeContents(el);
          if (!editingSelectAll) {
            range.collapse(false);
          }
          sel.removeAllRanges();
          sel.addRange(range);
        }
        refreshFormatState();
      });
    }, [editingId, editingSelectAll, refreshFormatState]);

    useEffect(() => {
      if (!editingId) return;
      const onSelChange = () => {
        const el = editInputRef.current;
        const sel = window.getSelection();
        if (el && sel && sel.anchorNode && el.contains(sel.anchorNode)) {
          refreshFormatState();
        }
      };
      document.addEventListener('selectionchange', onSelChange);
      return () => document.removeEventListener('selectionchange', onSelChange);
    }, [editingId, refreshFormatState]);

    // Native non-passive wheel listener respecting wheelMode preference
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const handleWheel = (e: WheelEvent) => {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey || wheelMode === 'zoom') {
          const rect = el.getBoundingClientRect();
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;
          const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
          setView((prev) => {
            const nextZoom = clampZoom(prev.zoom * factor);
            const wx = (px - prev.x) / prev.zoom;
            const wy = (py - prev.y) / prev.zoom;
            return {
              zoom: nextZoom,
              x: px - wx * nextZoom,
              y: py - wy * nextZoom,
            };
          });
        } else {
          setView((prev) => ({
            ...prev,
            x: prev.x - e.deltaX,
            y: prev.y - e.deltaY,
          }));
        }
      };
      el.addEventListener('wheel', handleWheel, { passive: false });
      return () => el.removeEventListener('wheel', handleWheel);
    }, [wheelMode]);

    const startEditing = useCallback(
      (nodeId: string, initialText?: string, selectAll = true) => {
        const pn = layoutResultRef.current.nodes.find((n) => n.id === nodeId);
        editingOrigTitleRef.current = pn?.node.title ?? '';
        editingOrigRichRef.current = pn?.node.richTitle;
        editingInitialRunsRef.current =
          initialText !== undefined
            ? [{ text: initialText }]
            : pn
              ? getEffectiveRuns(pn.node)
              : [];
        editingInitDoneRef.current = false;
        setEditingSelectAll(selectAll);
        setEditingId(nodeId);
        setHoveredNote(null);
        onSelectNodes([nodeId]);
      },
      [onSelectNodes]
    );

    const openEditorForNewNode = useCallback((nodeId: string, defaultTitle: string) => {
      editingOrigTitleRef.current = defaultTitle;
      editingOrigRichRef.current = undefined;
      editingInitialRunsRef.current = [{ text: defaultTitle }];
      editingInitDoneRef.current = false;
      setEditingSelectAll(true);
      setEditingId(nodeId);
    }, []);

    const openEquationEditor = useCallback(
      (nodeId: string) => {
        const pn = layoutResultRef.current.nodes.find((n) => n.id === nodeId);
        if (!pn) return;
        setEditingId(null);
        setHoveredNote(null);
        onSelectNodes([nodeId]);
        setEqDraft(getNodeEquation(pn.node));
        setEditingEqId(nodeId);
        requestAnimationFrame(() => {
          eqTextareaRef.current?.focus();
          eqTextareaRef.current?.select();
        });
      },
      [onSelectNodes]
    );

    const commitEquationEdit = useCallback(
      (overrideValue?: string) => {
        if (!editingEqId) return;
        const targetId = editingEqId;
        const value = overrideValue !== undefined ? overrideValue : eqDraft;
        const pn = layoutResultRef.current.nodes.find((n) => n.id === targetId);
        setEditingEqId(null);
        if (!pn) return;
        const prevEq = getNodeEquation(pn.node);
        if (value.trim() !== prevEq) {
          const patch = buildEquationPatch(pn.node, value);
          onUpdateRoot(
            updateNode(sheet.rootTopic, targetId, (n) => ({ ...n, ...patch })),
            'push'
          );
        }
        requestAnimationFrame(() => containerRef.current?.focus());
      },
      [editingEqId, eqDraft, sheet.rootTopic, onUpdateRoot]
    );

    const cancelEquationEdit = useCallback(() => {
      setEditingEqId(null);
      requestAnimationFrame(() => containerRef.current?.focus());
    }, []);

    const openCodeEditor = useCallback(
      (nodeId: string) => {
        const pn = layoutResultRef.current.nodes.find((n) => n.id === nodeId);
        if (!pn) return;
        const parsed = extractPrimaryFencedCode(pn.node.title || '');
        if (!parsed) {
          startEditing(nodeId);
          return;
        }
        setEditingId(null);
        setEditingEqId(null);
        setHoveredNote(null);
        onSelectNodes([nodeId]);
        setCodeMeta(parsed);
        setEditingCodeId(nodeId);
      },
      [onSelectNodes, startEditing]
    );

    const commitCodeEdit = useCallback(
      (lang: string, code: string) => {
        if (!editingCodeId || !codeMeta) return;
        const targetId = editingCodeId;
        const nextTitle = buildFencedCodeTitle(lang, code, codeMeta.before, codeMeta.after);
        const pn = layoutResultRef.current.nodes.find((n) => n.id === targetId);
        setEditingCodeId(null);
        setCodeMeta(null);
        if (pn && nextTitle !== pn.node.title) {
          onUpdateRoot(
            updateNode(sheet.rootTopic, targetId, (n) => ({
              ...n,
              title: nextTitle,
              richTitle: undefined,
            })),
            'push'
          );
        }
        requestAnimationFrame(() => containerRef.current?.focus());
      },
      [editingCodeId, codeMeta, sheet.rootTopic, onUpdateRoot]
    );

    const cancelCodeEdit = useCallback(() => {
      setEditingCodeId(null);
      setCodeMeta(null);
      requestAnimationFrame(() => containerRef.current?.focus());
    }, []);

    // Close the floating LaTeX equation editor when clicking anywhere outside it
    // (saving changes if modified, matching inline node editing behavior).
    useEffect(() => {
      if (!editingEqId) return;
      const handleOutsidePointerDown = (e: PointerEvent) => {
        const target = e.target;
        if (target instanceof Element && target.closest('[data-equation-editor="true"]')) {
          return;
        }
        commitEquationEdit();
      };
      document.addEventListener('pointerdown', handleOutsidePointerDown, true);
      return () => {
        document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      };
    }, [editingEqId, commitEquationEdit]);

    const getEditingDefaultColor = useCallback(
      (nodeId: string): string => {
        const pn = layoutResultRef.current.nodes.find((n) => n.id === nodeId);
        if (!pn) return sheetTheme.textColor;
        return pn.node.style?.color || (pn.depth === 0 ? sheetTheme.rootTextColor : sheetTheme.textColor);
      },
      [sheetTheme.textColor, sheetTheme.rootTextColor]
    );

    const commitEditing = useCallback(() => {
      if (!editingId || editingCommitLockRef.current) return;
      editingCommitLockRef.current = true;
      const targetId = editingId;
      const el = editInputRef.current;
      const defaultCol = getEditingDefaultColor(targetId);
      const parsed = el
        ? parseEditorDomToRuns(el, defaultCol)
        : { title: editingOrigTitleRef.current, richTitle: editingOrigRichRef.current };
      setEditingId(null);

      const titleChanged = parsed.title !== editingOrigTitleRef.current;
      const richChanged = !areRunsEqual(parsed.richTitle, editingOrigRichRef.current);
      if (titleChanged || richChanged) {
        const nextRoot = updateNode(sheet.rootTopic, targetId, (n) => ({
          ...n,
          title: parsed.title,
          richTitle: parsed.richTitle,
        }));
        onUpdateRoot(nextRoot, 'push');
      }
      requestAnimationFrame(() => containerRef.current?.focus());
    }, [editingId, getEditingDefaultColor, sheet.rootTopic, onUpdateRoot]);

    const applyInlineFormat = useCallback(
      (cmd: 'bold' | 'italic' | 'color' | 'clearColor', value?: string) => {
        const el = editInputRef.current;
        if (!el || !editingId) return;
        if (document.activeElement !== el) {
          el.focus();
        }
        const sel = window.getSelection();
        if (sel) {
          const inside = sel.anchorNode && el.contains(sel.anchorNode);
          if (!inside || sel.isCollapsed) {
            const range = document.createRange();
            range.selectNodeContents(el);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        try {
          document.execCommand('styleWithCSS', false, 'true');
          if (cmd === 'bold') {
            document.execCommand('bold', false);
          } else if (cmd === 'italic') {
            document.execCommand('italic', false);
          } else if (cmd === 'color' && value) {
            document.execCommand('foreColor', false, value);
          } else if (cmd === 'clearColor') {
            document.execCommand('foreColor', false, getEditingDefaultColor(editingId));
          }
        } catch {
          // ignore execCommand failures
        }
        refreshFormatState();
      },
      [editingId, getEditingDefaultColor, refreshFormatState]
    );

    const cancelEditing = useCallback(() => {
      if (!editingId || editingCommitLockRef.current) return;
      editingCommitLockRef.current = true;
      setEditingId(null);
      requestAnimationFrame(() => containerRef.current?.focus());
    }, [editingId]);

    const handleAddChild = useCallback(
      (parentId: string) => {
        let baseRoot = sheet.rootTopic;
        let side: 'left' | 'right' | undefined;
        if (parentId === baseRoot.id && sheet.layout === 'mindmap') {
          baseRoot = pinMindMapSides(baseRoot);
          side = pickBalancedSide(baseRoot);
        }
        const { root: nextRoot, newNodeId } = addChildNode(
          baseRoot,
          parentId,
          mw.defaultChildTitle,
          side
        );
        onUpdateRoot(nextRoot, 'push');
        onSelectNodes([newNodeId]);
        ensureNodeVisibleNextFrame(newNodeId, nextRoot);
        requestAnimationFrame(() => openEditorForNewNode(newNodeId, mw.defaultChildTitle));
      },
      [sheet.rootTopic, sheet.layout, mw.defaultChildTitle, onUpdateRoot, onSelectNodes, ensureNodeVisibleNextFrame, openEditorForNewNode]
    );

    const handleAddSibling = useCallback(
      (targetId: string) => {
        const res = addSiblingNode(sheet.rootTopic, targetId, mw.defaultSiblingTitle);
        if (!res) {
          handleAddChild(targetId);
          return;
        }
        onUpdateRoot(res.root, 'push');
        onSelectNodes([res.newNodeId]);
        ensureNodeVisibleNextFrame(res.newNodeId, res.root);
        requestAnimationFrame(() => openEditorForNewNode(res.newNodeId, mw.defaultSiblingTitle));
      },
      [sheet.rootTopic, mw.defaultSiblingTitle, onUpdateRoot, onSelectNodes, handleAddChild, ensureNodeVisibleNextFrame, openEditorForNewNode]
    );

    const handleAddSiblingBefore = useCallback(
      (targetId: string) => {
        const res = addSiblingBeforeNode(sheet.rootTopic, targetId, mw.defaultSiblingTitle);
        if (!res) {
          handleAddChild(targetId);
          return;
        }
        onUpdateRoot(res.root, 'push');
        onSelectNodes([res.newNodeId]);
        ensureNodeVisibleNextFrame(res.newNodeId, res.root);
        justOpenedFromShortcutRef.current = performance.now();
        requestAnimationFrame(() => openEditorForNewNode(res.newNodeId, mw.defaultSiblingTitle));
      },
      [sheet.rootTopic, mw.defaultSiblingTitle, onUpdateRoot, onSelectNodes, handleAddChild, ensureNodeVisibleNextFrame, openEditorForNewNode]
    );

    const handleWrapWithParent = useCallback(
      (targetId: string) => {
        const res = wrapWithParentNode(sheet.rootTopic, targetId, mw.defaultSiblingTitle);
        if (!res) return;
        onUpdateRoot(res.root, 'push');
        onSelectNodes([res.newNodeId]);
        ensureNodeVisibleNextFrame(res.newNodeId, res.root);
        requestAnimationFrame(() => openEditorForNewNode(res.newNodeId, mw.defaultSiblingTitle));
      },
      [sheet.rootTopic, mw.defaultSiblingTitle, onUpdateRoot, onSelectNodes, ensureNodeVisibleNextFrame, openEditorForNewNode]
    );

    const handleDuplicate = useCallback(
      (targetId: string) => {
        const res = duplicateNode(sheet.rootTopic, targetId);
        if (!res) return;
        onUpdateRoot(res.root, 'push');
        onSelectNodes([res.newNodeId]);
        ensureNodeVisibleNextFrame(res.newNodeId, res.root);
      },
      [sheet.rootTopic, onUpdateRoot, onSelectNodes, ensureNodeVisibleNextFrame]
    );

    const handleMoveSiblingStep = useCallback(
      (targetId: string, delta: -1 | 1) => {
        const nextRoot = moveSiblingStep(
          sheet.rootTopic,
          targetId,
          delta,
          sheet.layout === 'mindmap'
        );
        if (nextRoot !== sheet.rootTopic) {
          onUpdateRoot(nextRoot, 'push');
          ensureNodeVisibleNextFrame(targetId, nextRoot);
        }
      },
      [sheet.rootTopic, sheet.layout, onUpdateRoot, ensureNodeVisibleNextFrame]
    );

    const handleDeleteSelected = useCallback(
      (ids?: string[]) => {
        const targets = ids ?? selectedNodeIds;
        const res = deleteNodes(sheet.rootTopic, new Set(targets));
        if (!res) return;
        onUpdateRoot(res.root, 'push');
        onSelectNodes([res.nextSelectedId]);
      },
      [sheet.rootTopic, selectedNodeIds, onUpdateRoot, onSelectNodes]
    );

    const handleToggleCollapse = useCallback(
      (targetId: string) => {
        const nextRoot = toggleCollapse(sheet.rootTopic, targetId);
        onUpdateRoot(nextRoot, 'none');
      },
      [sheet.rootTopic, onUpdateRoot]
    );

    const jumpToSearchMatch = useCallback(
      (idx: number) => {
        if (searchMatches.length === 0) return;
        const wrapped = ((idx % searchMatches.length) + searchMatches.length) % searchMatches.length;
        setSearchMatchIdx(wrapped);
        const targetId = searchMatches[wrapped];
        const expandedRoot = expandAncestors(sheet.rootTopic, targetId);
        let layoutToUse = layoutResultRef.current;
        if (expandedRoot !== sheet.rootTopic) {
          onUpdateRoot(expandedRoot, 'none');
          layoutToUse = computeMindMapLayout(expandedRoot, sheet.layout, layoutOptions);
        }
        onSelectNodes([targetId]);
        ensureNodeVisible(targetId, layoutToUse);
      },
      [searchMatches, sheet.rootTopic, sheet.layout, layoutOptions, onUpdateRoot, onSelectNodes, ensureNodeVisible]
    );

    // Clipboard paste listener
    useEffect(() => {
      const handlePaste = (e: ClipboardEvent) => {
        if (editingId || isEditableElement(document.activeElement)) return;
        onPasteClipboard(e);
      };
      window.addEventListener('paste', handlePaste);
      return () => window.removeEventListener('paste', handlePaste);
    }, [editingId, onPasteClipboard]);

    // Global keyup for spacebar release (Space+drag pan OR Space inline edit)
    useEffect(() => {
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.code === 'Space' && spaceDownRef.current) {
          const wasDragged = spaceDraggedRef.current;
          spaceDownRef.current = false;
          spaceDraggedRef.current = false;
          setSpaceHeld(false);
          if (
            !wasDragged &&
            !editingId &&
            primarySelectedId &&
            selectedNodeIds.length === 1 &&
            !isEditableElement(document.activeElement)
          ) {
            startEditing(primarySelectedId);
          }
        }
      };
      const onBlur = () => {
        spaceDownRef.current = false;
        spaceDraggedRef.current = false;
        setSpaceHeld(false);
      };
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', onBlur);
      return () => {
        window.removeEventListener('keyup', onKeyUp);
        window.removeEventListener('blur', onBlur);
      };
    }, [editingId, primarySelectedId, selectedNodeIds.length, startEditing]);

    // Clear non-captured node press state if pointerup/cancel happens outside the canvas
    useEffect(() => {
      const clearNodeDrag = (e: PointerEvent) => {
        if (nodeDragRef.current && nodeDragRef.current.pointerId === e.pointerId) {
          nodeDragRef.current = null;
          setDragGhost(null);
          setDropIndicator(null);
        }
        if (imgResizeRef.current && imgResizeRef.current.pointerId === e.pointerId) {
          imgResizeRef.current = null;
          setLiveImageResize(null);
        }
        if (nodeResizeRef.current && nodeResizeRef.current.pointerId === e.pointerId) {
          nodeResizeRef.current = null;
          setLiveNodeResize(null);
        }
      };
      window.addEventListener('pointerup', clearNodeDrag);
      window.addEventListener('pointercancel', clearNodeDrag);
      return () => {
        window.removeEventListener('pointerup', clearNodeDrag);
        window.removeEventListener('pointercancel', clearNodeDrag);
      };
    }, []);

    const zoomBy = useCallback((factor: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const px = rect.width / 2;
      const py = rect.height / 2;
      setView((prev) => {
        const nextZoom = clampZoom(prev.zoom * factor);
        const wx = (px - prev.x) / prev.zoom;
        const wy = (py - prev.y) / prev.zoom;
        return {
          zoom: nextZoom,
          x: px - wx * nextZoom,
          y: py - wy * nextZoom,
        };
      });
    }, []);

    const resetZoom100 = useCallback(() => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const rootP = layoutResultRef.current.nodes.find((n) => n.depth === 0);
      if (!rootP) return;
      setView({
        zoom: 1,
        x: rect.width / 2 - (rootP.x + rootP.width / 2),
        y: rect.height / 2 - (rootP.y + rootP.height / 2),
      });
    }, []);

    const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (editingId) return;
      if (isEditableElement(document.activeElement)) return;

      const mod = e.ctrlKey || e.metaKey;
      if (mod) {
        const lower = e.key.toLowerCase();
        if (lower === 'z') {
          e.preventDefault();
          if (e.shiftKey) onRedo();
          else onUndo();
          return;
        }
        if (lower === 'y') {
          e.preventDefault();
          onRedo();
          return;
        }
        if (lower === 'f') {
          e.preventDefault();
          onSearchOpenChange(true);
          requestAnimationFrame(() => searchInputRef.current?.focus());
          return;
        }
        if (lower === 's') {
          e.preventDefault();
          onSaveNow();
          return;
        }
        if (lower === 'b' && selectedNodeIds.length > 0) {
          e.preventDefault();
          onUpdateRoot(
            updateNodes(sheet.rootTopic, new Set(selectedNodeIds), (n) =>
              toggleTopicStyleFlag(n, 'bold')
            ),
            'push'
          );
          return;
        }
        if (lower === 'i' && selectedNodeIds.length > 0) {
          e.preventDefault();
          onUpdateRoot(
            updateNodes(sheet.rootTopic, new Set(selectedNodeIds), (n) =>
              toggleTopicStyleFlag(n, 'italic')
            ),
            'push'
          );
          return;
        }
        if (lower === 'c' && selectedNodeIds.length > 0) {
          e.preventDefault();
          onCopyNodes(selectedNodeIds);
          return;
        }
        if (lower === 'x' && selectedNodeIds.length > 0) {
          e.preventDefault();
          onCutNodes(selectedNodeIds);
          return;
        }
        if (lower === 'd' && primarySelectedId) {
          e.preventDefault();
          handleDuplicate(primarySelectedId);
          return;
        }
        if (e.key === '/' && primarySelectedId) {
          e.preventDefault();
          handleToggleCollapse(primarySelectedId);
          return;
        }
        if (e.key === '1') {
          e.preventDefault();
          resetZoom100();
          return;
        }
        return;
      }

      if (e.key === 'Escape') {
        if (searchOpen) onSearchOpenChange(false);
        else if (contextMenu) setContextMenu(null);
        else if (isFullscreen && onToggleFullscreen) onToggleFullscreen();
        return;
      }

      if (e.key === 'Home') {
        e.preventDefault();
        onSelectNodes([sheet.rootTopic.id]);
        centerRoot();
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        spaceDownRef.current = true;
        spaceDraggedRef.current = false;
        setSpaceHeld(true);
        return;
      }

      if (e.altKey && primarySelectedId && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        handleMoveSiblingStep(primarySelectedId, e.key === 'ArrowUp' ? -1 : 1);
        return;
      }

      if (!primarySelectedId) {
        if (e.key === 'Enter' || e.key === 'Tab' || e.key.startsWith('Arrow')) {
          e.preventDefault();
          onSelectNodes([sheet.rootTopic.id]);
        }
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        if (e.shiftKey) handleWrapWithParent(primarySelectedId);
        else handleAddChild(primarySelectedId);
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (e.shiftKey) handleAddSiblingBefore(primarySelectedId);
        else handleAddSibling(primarySelectedId);
        return;
      }
      if (e.key === 'F2') {
        e.preventDefault();
        startEditing(primarySelectedId);
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        handleToggleCollapse(primarySelectedId);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }
      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        const neighbor = findSpatialNeighbor(layoutResult.nodes, primarySelectedId, e.key);
        if (neighbor) {
          onSelectNodes([neighbor]);
          ensureNodeVisible(neighbor);
        }
        return;
      }

      // Type-to-Edit (single selected node) including CJK IME composition
      if (selectedNodeIds.length === 1 && !e.altKey) {
        if (e.key === 'Process' || e.nativeEvent.isComposing || (e.key.length === 1 && e.key !== ' ')) {
          const pn = layoutResultRef.current.nodes.find((n) => n.id === primarySelectedId);
          editingOrigTitleRef.current = pn?.node.title ?? '';
          editingOrigRichRef.current = pn?.node.richTitle;
          editingInitialRunsRef.current = [];
          editingInitDoneRef.current = true;
          flushSync(() => {
            setEditingSelectAll(false);
            setEditingId(primarySelectedId);
            setHoveredNote(null);
          });
          const el = editInputRef.current;
          if (el) {
            el.innerHTML = '';
            el.focus();
          }
          return;
        }
      }
    };

    const clientToWorld = useCallback(
      (clientX: number, clientY: number): { wx: number; wy: number } => {
        const el = containerRef.current;
        if (!el) return { wx: 0, wy: 0 };
        const rect = el.getBoundingClientRect();
        return {
          wx: (clientX - rect.left - view.x) / view.zoom,
          wy: (clientY - rect.top - view.y) / view.zoom,
        };
      },
      [view]
    );

    const hitTestNodeBox = useCallback(
      (clientX: number, clientY: number): PositionedNode | null => {
        const { wx, wy } = clientToWorld(clientX, clientY);
        for (let i = layoutResult.nodes.length - 1; i >= 0; i--) {
          const pn = layoutResult.nodes[i];
          if (wx >= pn.x - 10 && wx <= pn.x + pn.width + 10 && wy >= pn.y - 6 && wy <= pn.y + pn.height + 6) {
            return pn;
          }
        }
        return null;
      },
      [clientToWorld, layoutResult.nodes]
    );

    const hitTestDropTarget = useCallback(
      (dragIds: string[], clientX: number, clientY: number): DropIndicator | null => {
        const { wx, wy } = clientToWorld(clientX, clientY);
        const dragSet = new Set(dragIds);
        for (let i = layoutResult.nodes.length - 1; i >= 0; i--) {
          const pn = layoutResult.nodes[i];
          if (dragSet.has(pn.id)) continue;
          if (wx >= pn.x - 10 && wx <= pn.x + pn.width + 10 && wy >= pn.y - 6 && wy <= pn.y + pn.height + 6) {
            if (dragIds.some((dId) => isDescendant(sheet.rootTopic, dId, pn.id))) return null;
            if (pn.depth === 0) {
              const side: 'left' | 'right' | undefined =
                sheet.layout === 'mindmap'
                  ? wx < pn.x + pn.width / 2
                    ? 'left'
                    : 'right'
                  : undefined;
              return { targetId: pn.id, mode: 'child', side };
            }
            if (dragIds.length > 1) {
              return { targetId: pn.id, mode: 'child' };
            }
            if (sheet.layout === 'org-down') {
              const relX = (wx - pn.x) / Math.max(1, pn.width);
              if (relX < 0.25) return { targetId: pn.id, mode: 'before' };
              if (relX > 0.75) return { targetId: pn.id, mode: 'after' };
              return { targetId: pn.id, mode: 'child' };
            }
            const relY = (wy - pn.y) / Math.max(1, pn.height);
            if (relY < 0.25) return { targetId: pn.id, mode: 'before' };
            if (relY > 0.75) return { targetId: pn.id, mode: 'after' };
            return { targetId: pn.id, mode: 'child' };
          }
        }
        return null;
      },
      [clientToWorld, layoutResult.nodes, sheet.rootTopic, sheet.layout]
    );

    const handleCanvasPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== 'touch' || editingId) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest('button, input, textarea, a, [data-inline-format-bar], [data-equation-editor]')) {
        return;
      }
      touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (touchPointersRef.current.size === 2) {
        // Transition cleanly into two-finger pinch-to-zoom + pan
        panDragRef.current = null;
        nodeDragRef.current = null;
        marqueeRef.current = null;
        setDragGhost(null);
        setDropIndicator(null);
        setMarquee(null);

        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        const pts = Array.from(touchPointersRef.current.values());
        const startDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const startMidX = (pts[0].x + pts[1].x) / 2 - rect.left;
        const startMidY = (pts[0].y + pts[1].y) / 2 - rect.top;
        pinchRef.current = {
          startDist,
          startMidX,
          startMidY,
          origX: viewRef.current.x,
          origY: viewRef.current.y,
          origZoom: viewRef.current.zoom,
        };
        for (const pid of touchPointersRef.current.keys()) {
          try {
            containerRef.current?.setPointerCapture(pid);
          } catch {
            // ignore inactive pointer IDs
          }
        }
      }
    };

    const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (editingId) return;
      if (e.pointerType === 'touch') {
        if (touchPointersRef.current.size >= 2 || pinchRef.current) return;
        const targetEl = e.target as HTMLElement | null;
        if (targetEl?.closest('button, input, textarea, a, [data-inline-format-bar], [data-equation-editor]')) {
          return;
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore inactive pointer IDs
        }
        panDragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: viewRef.current.x,
          origY: viewRef.current.y,
          isRightButton: false,
          moved: false,
          isTouch: true,
          tappedNodeId: null,
        };
        return;
      }

      const isRightPan = e.button === 2;
      const isMiddlePan = e.button === 1;
      const isSpacePan = e.button === 0 && spaceHeld;
      const isBlankTarget =
        e.target === e.currentTarget ||
        (e.target as Element).getAttribute('data-canvas-bg') === 'true';

      if (isRightPan || isMiddlePan || isSpacePan) {
        containerRef.current?.focus();
        if (spaceDownRef.current) spaceDraggedRef.current = true;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore inactive pointer IDs
        }
        panDragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: view.x,
          origY: view.y,
          isRightButton: isRightPan,
          moved: false,
        };
        return;
      }

      if (e.button === 0 && isBlankTarget) {
        containerRef.current?.focus();
        if (e.shiftKey) {
          const rect = containerRef.current?.getBoundingClientRect();
          if (!rect) return;
          const sx = e.clientX - rect.left;
          const sy = e.clientY - rect.top;
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore inactive pointer IDs
          }
          marqueeRef.current = { pointerId: e.pointerId, startX: sx, startY: sy };
          setMarquee({ startX: sx, startY: sy, currX: sx, currY: sy });
          return;
        }
        onSelectNodes([]);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore inactive pointer IDs
        }
        panDragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: view.x,
          origY: view.y,
          isRightButton: false,
          moved: false,
        };
      }
    };

    const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'touch' && touchPointersRef.current.has(e.pointerId)) {
        touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touchPointersRef.current.size >= 2 && pinchRef.current) {
          const rect = containerRef.current?.getBoundingClientRect();
          if (!rect) return;
          const pts = Array.from(touchPointersRef.current.values());
          const currDist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
          const currMidX = (pts[0].x + pts[1].x) / 2 - rect.left;
          const currMidY = (pts[0].y + pts[1].y) / 2 - rect.top;
          const p = pinchRef.current;
          const worldX = (p.startMidX - p.origX) / p.origZoom;
          const worldY = (p.startMidY - p.origY) / p.origZoom;
          const nextZoom = clampZoom(p.origZoom * (currDist / p.startDist));
          const nextX = currMidX - worldX * nextZoom;
          const nextY = currMidY - worldY * nextZoom;
          setView({ x: nextX, y: nextY, zoom: nextZoom });
          return;
        }
      }

      const nodeR = nodeResizeRef.current;
      if (nodeR && nodeR.pointerId === e.pointerId) {
        const dxScreen = e.clientX - nodeR.startX;
        if (!nodeR.captured) {
          if (Math.abs(dxScreen) < 2) return;
          nodeR.captured = true;
          try {
            containerRef.current?.setPointerCapture(e.pointerId);
          } catch {
            // ignore if pointer cannot be captured
          }
        }
        const dxW = dxScreen / view.zoom;
        const delta = (nodeR.edge === 'right' ? dxW : -dxW) * nodeR.scale;
        const nextW = Math.max(64, Math.min(640, Math.round(nodeR.origW + delta)));
        nodeR.currW = nextW;
        setLiveNodeResize({ nodeId: nodeR.nodeId, width: nextW });
        return;
      }

      const imgR = imgResizeRef.current;
      if (imgR && imgR.pointerId === e.pointerId) {
        const dxW = (e.clientX - imgR.startX) / view.zoom;
        const dyW = (e.clientY - imgR.startY) / view.zoom;
        const dw = imgR.corner === 'ne' || imgR.corner === 'se' ? dxW : -dxW;
        const dh = imgR.corner === 'sw' || imgR.corner === 'se' ? dyW : -dyW;
        const deltaW = (dw + dh * imgR.aspect) / 2;
        const nextW = Math.max(64, Math.min(960, Math.round(imgR.origW + deltaW)));
        const nextH = Math.max(40, Math.round(nextW / imgR.aspect));
        imgR.currW = nextW;
        imgR.currH = nextH;
        setLiveImageResize({ nodeId: imgR.nodeId, width: nextW, height: nextH });
        return;
      }

      if (marqueeRef.current && marqueeRef.current.pointerId === e.pointerId) {
        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;
        setMarquee({
          startX: marqueeRef.current.startX,
          startY: marqueeRef.current.startY,
          currX: e.clientX - rect.left,
          currY: e.clientY - rect.top,
        });
        return;
      }

      const pan = panDragRef.current;
      if (pan && pan.pointerId === e.pointerId) {
        const dx = e.clientX - pan.startX;
        const dy = e.clientY - pan.startY;
        if (!pan.moved && Math.hypot(dx, dy) > 4) {
          pan.moved = true;
          if (spaceDownRef.current) spaceDraggedRef.current = true;
          if (pan.isTouch && pan.tappedNodeId) {
            try {
              containerRef.current?.setPointerCapture(e.pointerId);
            } catch {
              // ignore inactive pointer IDs
            }
          }
        }
        if (pan.moved || (!pan.isRightButton && !pan.isTouch)) {
          const nextX = pan.origX + dx;
          const nextY = pan.origY + dy;
          setView((prev) => ({
            ...prev,
            x: nextX,
            y: nextY,
          }));
        }
        return;
      }

      const drag = nodeDragRef.current;
      if (drag && drag.pointerId === e.pointerId) {
        const dx = e.clientX - drag.startX;
        const dy = e.clientY - drag.startY;
        if (!drag.moved && Math.hypot(dx, dy) > 5) {
          drag.moved = true;
          if (drag.canDrag) {
            try {
              containerRef.current?.setPointerCapture(e.pointerId);
            } catch {
              // ignore if pointer is no longer active
            }
          }
        }
        if (drag.moved && drag.canDrag) {
          const pn = layoutResult.nodes.find((n) => n.id === drag.nodeId);
          setDragGhost({
            nodeIds: drag.dragIds,
            title:
              drag.dragIds.length > 1
                ? t(mw.batchSelected, { count: drag.dragIds.length })
                : pn?.node.title || '',
            clientX: e.clientX,
            clientY: e.clientY,
          });
          setDropIndicator(hitTestDropTarget(drag.dragIds, e.clientX, e.clientY));
        }
      }
    };

    const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'touch') {
        touchPointersRef.current.delete(e.pointerId);
        if (pinchRef.current) {
          if (touchPointersRef.current.size < 2) {
            pinchRef.current = null;
            if (touchPointersRef.current.size === 1) {
              const [[remId, remPt]] = Array.from(touchPointersRef.current.entries());
              panDragRef.current = {
                pointerId: remId,
                startX: remPt.x,
                startY: remPt.y,
                origX: viewRef.current.x,
                origY: viewRef.current.y,
                isRightButton: false,
                moved: true,
                isTouch: true,
              };
            }
          }
          return;
        }
      }

      const nodeR = nodeResizeRef.current;
      if (nodeR && nodeR.pointerId === e.pointerId) {
        nodeResizeRef.current = null;
        setLiveNodeResize(null);
        if (Math.abs(nodeR.currW - nodeR.origW) >= 2) {
          const finalW = nodeR.currW;
          const targetId = nodeR.nodeId;
          onUpdateRoot(
            updateNode(sheet.rootTopic, targetId, (n) => ({
              ...n,
              style: { ...(n.style ?? {}), width: finalW },
            })),
            'push'
          );
        }
        return;
      }

      const imgR = imgResizeRef.current;
      if (imgR && imgR.pointerId === e.pointerId) {
        imgResizeRef.current = null;
        setLiveImageResize(null);
        if (Math.abs(imgR.currW - imgR.origW) >= 2) {
          const finalW = imgR.currW;
          const finalH = imgR.currH;
          const targetId = imgR.nodeId;
          onUpdateRoot(
            updateNode(sheet.rootTopic, targetId, (n) =>
              n.image
                ? {
                    ...n,
                    image: {
                      ...n.image,
                      displayWidth: finalW,
                      displayHeight: finalH,
                    },
                  }
                : n
            ),
            'push'
          );
        }
        return;
      }

      if (marqueeRef.current && marqueeRef.current.pointerId === e.pointerId) {
        const m = marquee;
        marqueeRef.current = null;
        setMarquee(null);
        if (m) {
          const minX = (Math.min(m.startX, m.currX) - view.x) / view.zoom;
          const maxX = (Math.max(m.startX, m.currX) - view.x) / view.zoom;
          const minY = (Math.min(m.startY, m.currY) - view.y) / view.zoom;
          const maxY = (Math.max(m.startY, m.currY) - view.y) / view.zoom;
          const hits = layoutResult.nodes
            .filter(
              (pn) =>
                pn.x + pn.width >= minX &&
                pn.x <= maxX &&
                pn.y + pn.height >= minY &&
                pn.y <= maxY
            )
            .map((pn) => pn.id);
          onSelectNodes(hits);
        }
        return;
      }

      if (panDragRef.current && panDragRef.current.pointerId === e.pointerId) {
        const pan = panDragRef.current;
        if (pan.isRightButton && pan.moved) {
          suppressNextContextMenuRef.current = true;
          // Fallback reset in case browser does not emit contextmenu
          window.setTimeout(() => {
            suppressNextContextMenuRef.current = false;
          }, 80);
        }
        if (pan.isTouch && !pan.moved) {
          if (pan.tappedNodeId) {
            onSelectNodes([pan.tappedNodeId]);
          } else {
            onSelectNodes([]);
          }
        }
        panDragRef.current = null;
        return;
      }

      if (nodeDragRef.current && nodeDragRef.current.pointerId === e.pointerId) {
        const drag = nodeDragRef.current;
        nodeDragRef.current = null;
        const indicator =
          drag.moved && drag.canDrag
            ? hitTestDropTarget(drag.dragIds, e.clientX, e.clientY)
            : null;
        setDragGhost(null);
        setDropIndicator(null);

        if (drag.moved && drag.canDrag && indicator) {
          let baseRoot = sheet.rootTopic;
          if (indicator.targetId === baseRoot.id && sheet.layout === 'mindmap') {
            baseRoot = pinMindMapSides(baseRoot);
          }
          let nextRoot = baseRoot;
          if (indicator.mode === 'child') {
            if (drag.dragIds.length > 1) {
              nextRoot = reparentNodes(baseRoot, drag.dragIds, indicator.targetId, indicator.side);
            } else {
              nextRoot = reparentNode(
                baseRoot,
                drag.nodeId,
                indicator.targetId,
                undefined,
                indicator.side
              );
            }
          } else {
            nextRoot = moveSiblingRelative(
              baseRoot,
              drag.nodeId,
              indicator.targetId,
              indicator.mode
            );
          }
          if (nextRoot !== sheet.rootTopic) {
            onUpdateRoot(nextRoot, 'push');
            onSelectNodes(drag.dragIds);
          }
        } else if (!drag.moved && drag.clickedImage) {
          const pn = layoutResult.nodes.find((n) => n.id === drag.nodeId);
          if (pn?.node.image?.assetHash) {
            const url = resolveAssetUrl(`/api/assets/${pn.node.image.assetHash}?type=original`);
            onOpenImage(url, pn.node.image.origName || pn.node.title);
          }
        }
      }
    };

    const handleNodeResizeStart = (
      e: React.PointerEvent<SVGGElement>,
      pn: PositionedNode,
      edge: 'left' | 'right'
    ) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      containerRef.current?.focus();
      onSelectNodes([pn.id]);
      // Defer setPointerCapture until drag moves >= 2px so <g onDoubleClick> fires cleanly to reset width.
      const scale = pn.side === 'center' || pn.side === 'down' ? 2 : 1;
      nodeResizeRef.current = {
        pointerId: e.pointerId,
        nodeId: pn.id,
        edge,
        scale,
        startX: e.clientX,
        origW: pn.width,
        currW: pn.width,
        captured: false,
      };
    };

    const handleResetNodeWidth = (nodeId: string) => {
      onUpdateRoot(
        updateNode(sheet.rootTopic, nodeId, (n) => {
          if (!n.style) return n;
          const next = { ...n.style };
          delete next.width;
          return { ...n, style: Object.keys(next).length > 0 ? next : undefined };
        }),
        'push'
      );
    };

    const handleImageResizeStart = (
      e: React.PointerEvent<SVGCircleElement>,
      pn: PositionedNode,
      corner: 'nw' | 'ne' | 'sw' | 'se'
    ) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      e.preventDefault();
      containerRef.current?.focus();
      onSelectNodes([pn.id]);
      try {
        containerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // ignore if pointer cannot be captured
      }
      const natW = pn.node.image?.width;
      const natH = pn.node.image?.height;
      const aspect =
        natW && natH && natW > 0 && natH > 0
          ? natW / natH
          : pn.imageWidth / Math.max(1, pn.imageHeight);
      imgResizeRef.current = {
        pointerId: e.pointerId,
        nodeId: pn.id,
        corner,
        startX: e.clientX,
        startY: e.clientY,
        origW: pn.imageWidth,
        origH: pn.imageHeight,
        aspect,
        currW: pn.imageWidth,
        currH: pn.imageHeight,
      };
      setLiveImageResize({
        nodeId: pn.id,
        width: pn.imageWidth,
        height: pn.imageHeight,
      });
    };

    const handleNodePointerDown = (
      e: React.PointerEvent<SVGGElement>,
      pn: PositionedNode,
      clickedImage = false
    ) => {
      if (e.pointerType === 'touch') {
        if (touchPointersRef.current.size >= 2 || pinchRef.current) return;
        e.stopPropagation();
        if (editingId && editingId !== pn.id) {
          commitEditing();
        }
        // Defer setPointerCapture until drag crosses 4px so double-tap to edit still fires cleanly.
        // On touchscreens, single-finger drag anywhere (even starting on a node) pans smoothly;
        // a tap without drag selects the node on pointerup.
        panDragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          origX: viewRef.current.x,
          origY: viewRef.current.y,
          isRightButton: false,
          moved: false,
          isTouch: true,
          tappedNodeId: pn.id,
        };
        return;
      }

      if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceHeld)) {
        return;
      }
      if (e.button !== 0) return;
      e.stopPropagation();
      containerRef.current?.focus();

      if (e.ctrlKey || e.metaKey) {
        const exists = selectedSet.has(pn.id);
        const nextIds = exists
          ? selectedNodeIds.filter((id) => id !== pn.id)
          : [...selectedNodeIds, pn.id];
        onSelectNodes(nextIds);
        return;
      }

      const activeDragIds =
        selectedSet.has(pn.id) && selectedNodeIds.length > 1
          ? selectedNodeIds.filter((id) => id !== sheet.rootTopic.id)
          : [pn.id];

      if (!selectedSet.has(pn.id) || selectedNodeIds.length === 1) {
        onSelectNodes([pn.id]);
      }
      if (editingId && editingId !== pn.id) {
        commitEditing();
      }
      if (pn.depth === 0 && !clickedImage) return;

      // Defer setPointerCapture until drag crosses 5px so <g onDoubleClick> fires cleanly.
      nodeDragRef.current = {
        pointerId: e.pointerId,
        nodeId: pn.id,
        dragIds: activeDragIds.length > 0 ? activeDragIds : [pn.id],
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        canDrag: pn.depth > 0,
        clickedImage,
      };
    };

    // External OS File Drag & Drop (.xmind or image onto node)
    const handleFileDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';

      const items = Array.from(e.dataTransfer.items);
      const isXMindGuess = items.some((it) => it.type === 'application/zip' || it.type === '');
      const hasImage = items.some((it) => it.type.startsWith('image/'));

      if (hasImage) {
        setFileDragMode('image');
        const hit = hitTestNodeBox(e.clientX, e.clientY);
        setFileDropTargetId(hit?.id ?? primarySelectedId ?? sheet.rootTopic.id);
      } else if (isXMindGuess) {
        setFileDragMode('xmind');
        setFileDropTargetId(null);
      } else {
        setFileDragMode('image');
        const hit = hitTestNodeBox(e.clientX, e.clientY);
        setFileDropTargetId(hit?.id ?? primarySelectedId ?? sheet.rootTopic.id);
      }
    };

    const handleFileDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
      if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setFileDragMode('none');
        setFileDropTargetId(null);
      }
    };

    const handleFileDrop = (e: React.DragEvent<HTMLDivElement>) => {
      if (!e.dataTransfer.files || e.dataTransfer.files.length === 0) return;
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      const targetHit = hitTestNodeBox(e.clientX, e.clientY);
      const fallbackTarget = targetHit?.id ?? primarySelectedId ?? sheet.rootTopic.id;
      setFileDragMode('none');
      setFileDropTargetId(null);

      if (file.name.toLowerCase().endsWith('.xmind')) {
        onDropXMindFile(file);
        return;
      }
      if (file.type.startsWith('image/')) {
        onSelectNodes([fallbackTarget]);
        onDropImageOnNode(fallbackTarget, file);
      }
    };

    const editingNode = editingId ? layoutResult.nodes.find((n) => n.id === editingId) : null;

    const contextMenuEntries = useMemo<ContextMenuEntry[]>(() => {
      if (!contextMenu) return [];
      const nodeId = contextMenu.nodeId;
      if (!nodeId) {
        return [
          { id: 'cm-fit', label: mw.fitScreen, icon: Focus, shortcut: 'Ctrl+0', onSelect: () => fitToScreen() },
          { id: 'cm-center', label: mw.centerRoot, icon: Network, shortcut: 'Home', onSelect: () => centerRoot() },
          { type: 'separator', id: 'cm-sep-1' },
          {
            id: 'cm-exp-all',
            label: mw.expandAll,
            icon: UnfoldVertical,
            onSelect: () => onUpdateRoot(setAllCollapsed(sheet.rootTopic, false), 'none'),
          },
          {
            id: 'cm-col-all',
            label: mw.collapseAll,
            icon: Minimize2,
            onSelect: () => onUpdateRoot(setAllCollapsed(sheet.rootTopic, true), 'none'),
          },
          { type: 'separator', id: 'cm-sep-2' },
          {
            id: 'cm-rainbow',
            label: rainbowBranches ? mw.monochromeBranches : mw.rainbowBranches,
            icon: Palette,
            onSelect: () => onToggleRainbow(),
          },
          {
            id: 'cm-layout',
            label: mw.canvasMenuSwitchLayout,
            icon: LayoutGrid,
            submenu: [
              {
                id: 'cm-lay-logic',
                label: `${sheet.layout === 'logic-right' ? '● ' : ''}${mw.layoutLogicRight}`,
                onSelect: () => onChangeLayout('logic-right'),
              },
              {
                id: 'cm-lay-mm',
                label: `${sheet.layout === 'mindmap' ? '● ' : ''}${mw.layoutMindmap}`,
                onSelect: () => onChangeLayout('mindmap'),
              },
              {
                id: 'cm-lay-org',
                label: `${sheet.layout === 'org-down' ? '● ' : ''}${mw.layoutOrgDown}`,
                onSelect: () => onChangeLayout('org-down'),
              },
            ],
          },
          {
            id: 'cm-branch-shape',
            label: mw.canvasMenuBranchShape,
            icon: GitBranchPlus,
            submenu: [
              {
                id: 'cm-bs-auto',
                label: `${!sheet.branchShape ? '● ' : ''}${mw.branchShapeSheetAuto}`,
                onSelect: () => onChangeBranchShape(undefined),
              },
              ...BRANCH_SHAPES.map((shape) => ({
                id: `cm-bs-${shape}`,
                label: `${sheet.branchShape === shape ? '● ' : ''}${getBranchShapeLabel(shape, mw)}`,
                onSelect: () => onChangeBranchShape(shape),
              })),
            ],
          },
          {
            id: 'cm-map-theme',
            label: mw.canvasMenuMapTheme,
            icon: Palette,
            submenu: [
              {
                id: 'cm-mt-follow-app',
                label: `${sheetTheme.presetId === 'follow-app' ? '● ' : ''}${mw.mapThemeFollowApp}`,
                onSelect: () =>
                  onUpdateSheetTheme((prev) => ({
                    preset: 'follow-app',
                    showGrid: prev?.showGrid,
                  })),
              },
              ...(hasXMindNativeTheme(sheet)
                ? [
                    {
                      id: 'cm-mt-xmind-native',
                      label: `${sheetTheme.presetId === 'xmind-native' ? '● ' : ''}${mw.mapThemeXMindNative}`,
                      onSelect: () =>
                        onUpdateSheetTheme((prev) => ({
                          preset: 'xmind-native',
                          showGrid: prev?.showGrid,
                        })),
                    },
                  ]
                : []),
              ...MINDMAP_THEME_PRESETS.map((p) => ({
                id: `cm-mt-${p.id}`,
                label: `${sheetTheme.presetId === p.id ? '● ' : ''}${getMapThemePresetLabel(p.id, mw)}`,
                onSelect: () =>
                  onUpdateSheetTheme((prev) => ({
                    preset: p.id,
                    showGrid: prev?.showGrid,
                  })),
              })),
            ],
          },
          {
            id: 'cm-export',
            label: mw.canvasMenuExport,
            icon: Download,
            submenu: [
              { id: 'cm-e-xmind', label: mw.exportXmind, icon: Download, onSelect: () => onExport('xmind') },
              { id: 'cm-e-svg', label: mw.exportSvg, icon: FileCode2, onSelect: () => onExport('svg') },
              { id: 'cm-e-png', label: mw.exportPng, icon: ImageIcon, onSelect: () => onExport('png') },
              { id: 'cm-e-md', label: mw.exportMd, icon: FileText, onSelect: () => onExport('md') },
            ],
          },
        ];
      }

      if (selectedSet.has(nodeId) && selectedNodeIds.length > 1) {
        return [
          {
            type: 'label',
            id: 'bm-label',
            label: t(mw.batchSelected, { count: selectedNodeIds.length }),
          },
          {
            id: 'bm-copy',
            label: mw.nodeMenuCopyNode,
            icon: Copy,
            shortcut: 'Ctrl+C',
            onSelect: () => onCopyNodes(selectedNodeIds),
          },
          {
            id: 'bm-cut',
            label: mw.nodeMenuCutNode,
            icon: Scissors,
            shortcut: 'Ctrl+X',
            onSelect: () => onCutNodes(selectedNodeIds),
          },
          { type: 'separator', id: 'bm-sep-1' },
          {
            id: 'bm-del',
            label: mw.batchDelete,
            icon: Trash2,
            shortcut: 'Del',
            danger: true,
            onSelect: () => handleDeleteSelected(selectedNodeIds),
          },
        ];
      }

      const pn = layoutResult.nodes.find((n) => n.id === nodeId);
      if (!pn) return [];
      const hasChildren = Boolean(pn.node.children && pn.node.children.length > 0);
      const hasImage = Boolean(pn.node.image?.assetHash);

      return [
        { id: 'nm-edit', label: mw.nodeMenuEdit, icon: Pencil, shortcut: 'F2', onSelect: () => startEditing(nodeId) },
        {
          id: 'nm-equation',
          label: pn.equation ? mw.equationEditMenu : mw.equationAddMenu,
          icon: Sigma,
          onSelect: () => openEquationEditor(nodeId),
        },
        { id: 'nm-child', label: mw.nodeMenuAddChild, icon: Plus, shortcut: 'Tab', onSelect: () => handleAddChild(nodeId) },
        {
          id: 'nm-sib',
          label: mw.nodeMenuAddSibling,
          icon: Network,
          shortcut: 'Enter',
          disabled: pn.depth === 0,
          onSelect: () => handleAddSibling(nodeId),
        },
        {
          id: 'nm-sib-up',
          label: mw.nodeMenuAddSiblingAbove,
          icon: Plus,
          shortcut: 'Shift+Enter',
          disabled: pn.depth === 0,
          onSelect: () => handleAddSiblingBefore(nodeId),
        },
        {
          id: 'nm-wrap',
          label: mw.nodeMenuInsertParent,
          icon: GitBranchPlus,
          shortcut: 'Shift+Tab',
          disabled: pn.depth === 0,
          onSelect: () => handleWrapWithParent(nodeId),
        },
        { type: 'separator', id: 'nm-sep-ord' },
        {
          id: 'nm-up',
          label: mw.nodeMenuMoveUp,
          icon: ArrowUp,
          shortcut: 'Alt+↑',
          disabled: pn.depth === 0,
          onSelect: () => handleMoveSiblingStep(nodeId, -1),
        },
        {
          id: 'nm-dn',
          label: mw.nodeMenuMoveDown,
          icon: ArrowDown,
          shortcut: 'Alt+↓',
          disabled: pn.depth === 0,
          onSelect: () => handleMoveSiblingStep(nodeId, 1),
        },
        {
          id: 'nm-dup',
          label: mw.nodeMenuDuplicate,
          icon: Copy,
          shortcut: 'Ctrl+D',
          disabled: pn.depth === 0,
          onSelect: () => handleDuplicate(nodeId),
        },
        { type: 'separator', id: 'nm-sep-clip' },
        {
          id: 'nm-copy-node',
          label: mw.nodeMenuCopyNode,
          icon: Copy,
          shortcut: 'Ctrl+C',
          onSelect: () => onCopyNodes([nodeId]),
        },
        {
          id: 'nm-cut-node',
          label: mw.nodeMenuCutNode,
          icon: Scissors,
          shortcut: 'Ctrl+X',
          disabled: pn.depth === 0,
          onSelect: () => onCutNodes([nodeId]),
        },
        {
          id: 'nm-paste-node',
          label: mw.nodeMenuPasteNode,
          icon: ClipboardPaste,
          shortcut: 'Ctrl+V',
          onSelect: () => onPasteClipboard(),
        },
        { type: 'separator', id: 'nm-sep-1' },
        {
          id: 'nm-img-up',
          label: mw.nodeMenuUploadImage,
          icon: ImagePlus,
          onSelect: () => {
            onSelectNodes([nodeId]);
            onUploadImageForSelected();
          },
        },
        ...(hasImage
          ? [
              {
                id: 'nm-img-view',
                label: mw.nodeMenuViewImage,
                icon: Maximize2,
                onSelect: () => {
                  if (pn.node.image?.assetHash) {
                    onOpenImage(
                      resolveAssetUrl(`/api/assets/${pn.node.image.assetHash}?type=original`),
                      pn.node.image.origName || pn.node.title
                    );
                  }
                },
              },
              {
                id: 'nm-img-rm',
                label: mw.nodeMenuRemoveImage,
                icon: Trash2,
                onSelect: () =>
                  onUpdateRoot(
                    updateNode(sheet.rootTopic, nodeId, (n) => ({ ...n, image: undefined })),
                    'push'
                  ),
              },
            ]
          : []),
        ...(hasChildren
          ? [
              { type: 'separator', id: 'nm-sep-2' } as ContextMenuEntry,
              {
                id: 'nm-col',
                label: pn.node.collapsed ? mw.nodeMenuExpand : mw.nodeMenuCollapse,
                icon: pn.node.collapsed ? UnfoldVertical : Minimize2,
                shortcut: 'Ctrl+/',
                onSelect: () => handleToggleCollapse(nodeId),
              },
            ]
          : []),
        { type: 'separator', id: 'nm-sep-3' },
        {
          id: 'nm-del',
          label: mw.nodeMenuDelete,
          icon: Trash2,
          shortcut: 'Del',
          danger: true,
          disabled: pn.depth === 0,
          onSelect: () => handleDeleteSelected([nodeId]),
        },
      ];
    }, [
      contextMenu,
      mw,
      t,
      sheet,
      sheet.rootTopic,
      sheet.layout,
      sheet.branchShape,
      sheetTheme.presetId,
      layoutResult.nodes,
      selectedSet,
      selectedNodeIds,
      rainbowBranches,
      fitToScreen,
      centerRoot,
      onUpdateRoot,
      onToggleRainbow,
      onChangeLayout,
      onChangeBranchShape,
      onUpdateSheetTheme,
      onExport,
      startEditing,
      openEquationEditor,
      handleAddChild,
      handleAddSibling,
      handleAddSiblingBefore,
      handleWrapWithParent,
      handleMoveSiblingStep,
      handleDuplicate,
      onCopyNodes,
      onCutNodes,
      onPasteClipboard,
      onSelectNodes,
      onUploadImageForSelected,
      onOpenImage,
      handleToggleCollapse,
      handleDeleteSelected,
    ]);

    const fontStack =
      'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

    const renderDropLine = () => {
      if (!dropIndicator || dropIndicator.mode === 'child') return null;
      const target = layoutResult.nodes.find((n) => n.id === dropIndicator.targetId);
      if (!target) return null;
      if (sheet.layout === 'org-down') {
        const x =
          dropIndicator.mode === 'before' ? target.x - 6 : target.x + target.width + 6;
        return (
          <g pointerEvents="none">
            <line
              x1={x}
              y1={target.y}
              x2={x}
              y2={target.y + target.height}
              stroke={sheetTheme.accentColor}
              strokeWidth={3}
              strokeLinecap="round"
            />
            <circle cx={x} cy={target.y} r={4} fill={sheetTheme.accentColor} />
          </g>
        );
      }
      const y = dropIndicator.mode === 'before' ? target.y - 6 : target.y + target.height + 6;
      return (
        <g pointerEvents="none">
          <line
            x1={target.x}
            y1={y}
            x2={target.x + target.width}
            y2={y}
            stroke={sheetTheme.accentColor}
            strokeWidth={3}
            strokeLinecap="round"
          />
          <circle cx={target.x} cy={y} r={4} fill={sheetTheme.accentColor} />
        </g>
      );
    };

    const gridSpacing = 24 * view.zoom;
    const gridOffsetX = ((view.x % gridSpacing) + gridSpacing) % gridSpacing;
    const gridOffsetY = ((view.y % gridSpacing) + gridSpacing) % gridSpacing;
    const gridDotOpacity = sheetTheme.polarity === 'dark' ? 0.38 : 0.62;

    const editingIsRoot = editingNode?.depth === 0;
    const editingFill = editingNode
      ? editingNode.node.style?.fill ||
        (editingIsRoot ? sheetTheme.rootFill : sheetTheme.mainFill)
      : sheetTheme.mainFill;
    const editingColor = editingNode
      ? editingNode.node.style?.color ||
        (editingIsRoot ? sheetTheme.rootTextColor : sheetTheme.textColor)
      : sheetTheme.textColor;

    return (
      <div
        ref={containerRef}
        tabIndex={0}
        data-mindmap-canvas="true"
        data-map-theme-active={sheetTheme.presetId}
        style={{ backgroundColor: sheetTheme.canvasBg }}
        onKeyDown={handleCanvasKeyDown}
        onPointerDownCapture={handleCanvasPointerDownCapture}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onDragOver={handleFileDragOver}
        onDragLeave={handleFileDragLeave}
        onDrop={handleFileDrop}
        onContextMenu={(e) => {
          if (suppressNextContextMenuRef.current) {
            e.preventDefault();
            suppressNextContextMenuRef.current = false;
            return;
          }
          if (e.shiftKey) return;
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, nodeId: null });
        }}
        className={`relative h-full w-full touch-none select-none overflow-hidden outline-none transition-colors duration-200 ${
          spaceHeld ? 'cursor-grab active:cursor-grabbing' : dragGhost ? 'cursor-grabbing' : 'cursor-default'
        }`}
      >
        <svg className="block h-full w-full" data-canvas-bg="true">
          <defs>
            <pattern
              id={`mm-dot-grid-${sheet.id}`}
              width={gridSpacing}
              height={gridSpacing}
              x={gridOffsetX}
              y={gridOffsetY}
              patternUnits="userSpaceOnUse"
            >
              <circle
                cx={1.5}
                cy={1.5}
                r={Math.max(0.8, Math.min(1.8, view.zoom))}
                fill={sheetTheme.gridDotColor}
                opacity={gridDotOpacity}
              />
            </pattern>
            <filter id={`mm-root-shadow-${sheet.id}`} x="-20%" y="-20%" width="140%" height="150%">
              <feDropShadow
                dx="0"
                dy="6"
                stdDeviation="10"
                floodColor={sheetTheme.rootFill}
                floodOpacity={sheetTheme.polarity === 'dark' ? 0.35 : 0.22}
              />
            </filter>
          </defs>

          {sheetTheme.showGrid && (
            <rect
              width="100%"
              height="100%"
              fill={`url(#mm-dot-grid-${sheet.id})`}
              data-canvas-bg="true"
              data-canvas-grid="true"
            />
          )}

          <g transform={`translate(${view.x}, ${view.y}) scale(${view.zoom})`}>
            {/* XMind Boundaries (group frames rendered behind edges and nodes) */}
            {layoutResult.boundaries.length > 0 && (
              <g pointerEvents="none">
                {layoutResult.boundaries.map((b) => {
                  const defaultFill =
                    sheetTheme.polarity === 'dark'
                      ? 'rgba(255, 255, 255, 0.09)'
                      : 'rgba(15, 23, 42, 0.045)';
                  const defaultStroke =
                    sheetTheme.polarity === 'dark'
                      ? 'rgba(255, 255, 255, 0.72)'
                      : 'rgba(71, 85, 105, 0.52)';
                  const strokeCol = b.stroke || defaultStroke;
                  return (
                    <g key={b.id} data-boundary-id={b.id}>
                      <rect
                        x={b.x}
                        y={b.y}
                        width={b.width}
                        height={b.height}
                        rx={8}
                        fill={b.fill || defaultFill}
                        stroke={strokeCol}
                        strokeWidth={1.35}
                        strokeDasharray="6 4"
                      />
                      {b.title && (
                        <g transform={`translate(${b.x + 12}, ${b.y - 10})`}>
                          <rect
                            x={0}
                            y={0}
                            width={Math.max(36, b.title.length * 11 + 16)}
                            height={20}
                            rx={6}
                            fill={strokeCol}
                          />
                          <text
                            x={Math.max(36, b.title.length * 11 + 16) / 2}
                            y={10.5}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={11}
                            fontWeight={600}
                            fontFamily={fontStack}
                            fill={sheetTheme.polarity === 'dark' ? '#0f172a' : '#ffffff'}
                          >
                            {b.title}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            )}

            {/* Edges */}
            <g>
              {layoutResult.edges.map((edge) => {
                const col = edge.color || sheetTheme.lineColor;
                const lineOpacity = edge.color
                  ? 0.9
                  : sheetTheme.polarity === 'dark'
                    ? 0.72
                    : 0.85;
                if (edge.tapered) {
                  return (
                    <path
                      key={edge.id}
                      d={edge.d}
                      fill={col}
                      stroke="none"
                      opacity={lineOpacity}
                    />
                  );
                }
                return (
                  <path
                    key={edge.id}
                    d={edge.d}
                    fill="none"
                    stroke={col}
                    strokeWidth={edge.strokeWidth ?? 1.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={lineOpacity}
                  />
                );
              })}
            </g>

            {/* Nodes */}
            <g>
              {layoutResult.nodes.map((pn) => {
                const isRoot = pn.depth === 0;
                const isMain = pn.depth === 1;
                const isBorderless = Boolean(pn.borderless && !pn.node.style?.fill);
                const isSelected = selectedSet.has(pn.id);
                const isHovered = hoveredNodeId === pn.id;
                const isSearchHit = searchMatchSet.has(pn.id);
                const isActiveSearchHit =
                  searchMatches.length > 0 && searchMatches[searchMatchIdx] === pn.id;
                const isDropChild =
                  dropIndicator?.targetId === pn.id && dropIndicator.mode === 'child';
                const isFileDropTarget = fileDragMode === 'image' && fileDropTargetId === pn.id;

                const useMainInheritedFill =
                  !isBorderless &&
                  isMain &&
                  !pn.node.style?.fill &&
                  sheetTheme.presetId === 'xmind-native' &&
                  Boolean(sheetTheme.mainFillInherited && pn.branchColor);
                const useSubInheritedFill =
                  !isBorderless &&
                  !isRoot &&
                  !isMain &&
                  !pn.node.style?.fill &&
                  sheetTheme.presetId === 'xmind-native' &&
                  Boolean(sheetTheme.subFillInherited && pn.branchColor);

                const inheritedSubBg = useSubInheritedFill
                  ? mixHexColors(
                      pn.branchColor!,
                      sheetTheme.canvasBg,
                      sheetTheme.polarity === 'dark' ? 0.19 : 0.15
                    )
                  : undefined;
                const inheritedSubBorder = useSubInheritedFill
                  ? mixHexColors(
                      pn.branchColor!,
                      sheetTheme.canvasBg,
                      sheetTheme.polarity === 'dark' ? 0.36 : 0.28
                    )
                  : undefined;

                const fill = isBorderless
                  ? isSelected
                    ? sheetTheme.accentColor
                    : isHovered
                      ? sheetTheme.mainFill
                      : 'transparent'
                  : pn.node.style?.fill ||
                    (isRoot
                      ? sheetTheme.rootFill
                      : useMainInheritedFill
                        ? pn.branchColor!
                        : inheritedSubBg
                          ? inheritedSubBg
                          : isMain
                            ? sheetTheme.mainFill
                            : sheetTheme.subFill);
                const fillOpacity = isBorderless
                  ? isSelected
                    ? 0.12
                    : isHovered
                      ? 0.75
                      : 0
                  : 1;
                const hasTitleText = Boolean(pn.node.title.trim());
                const isEmptyBorderless =
                  isBorderless &&
                  !hasTitleText &&
                  !pn.equation &&
                  !pn.imageHeight &&
                  !pn.markersHeight &&
                  !pn.labelsHeight;
                const stroke = isBorderless
                  ? isEmptyBorderless && !isSelected
                    ? sheetTheme.subBorder
                    : 'none'
                  : isSelected
                    ? sheetTheme.accentColor
                    : isActiveSearchHit
                      ? '#f59e0b'
                      : isRoot
                        ? pn.node.style?.branchColor || sheetTheme.rootStroke
                        : useMainInheritedFill
                          ? pn.branchColor!
                          : inheritedSubBorder
                            ? inheritedSubBorder
                            : isMain
                              ? pn.branchColor || sheetTheme.mainBorder
                              : pn.node.style?.branchColor || sheetTheme.subBorder;
                const textColor =
                  pn.node.style?.color ||
                  (isRoot
                    ? sheetTheme.rootTextColor
                    : useMainInheritedFill
                      ? contrastTextFor(pn.branchColor!)
                      : inheritedSubBg
                        ? contrastTextFor(inheritedSubBg)
                        : sheetTheme.textColor);
                const padX =
                  pn.padX ??
                  (isRoot ? 22 : isMain ? (pn.borderless ? 8 : 14) : pn.borderless ? 7 : 12);
                const padY =
                  pn.padY ??
                  (isRoot ? 11 : isMain ? (pn.borderless ? 4 : 8) : pn.borderless ? 3 : 6);
                const markersCount = pn.node.markers?.length ?? 0;
                const isMarkerOnly =
                  markersCount > 0 && !hasTitleText && !pn.equationHeight && !pn.imageHeight;
                const hasCodeBlock = Boolean(pn.codeSegments && pn.codeContentHeight);
                const hasVisibleTitle =
                  hasTitleText && !hasCodeBlock
                    ? true
                    : !hasTitleText && !pn.equationHeight && !pn.imageHeight && !isMarkerOnly;
                const inlineMarkersW =
                  pn.markersHeight === 0 && markersCount > 0
                    ? (pn.markersWidth ?? markersCount * 20)
                    : 0;
                const nodeRadius = isRoot
                  ? sheet.layout === 'logic-right'
                    ? 10
                    : 14
                  : isBorderless
                    ? 6
                    : isMain
                      ? 10
                      : 8;

                let cursorY = pn.y + padY;
                const markersY = cursorY;
                if (pn.markersHeight > 0) cursorY += pn.markersHeight + 4;
                const imageY = cursorY;
                if (pn.imageHeight > 0) {
                  cursorY += pn.imageHeight + (hasVisibleTitle || pn.equationHeight > 0 ? 8 : 0);
                }
                const textStartY = cursorY;
                const titleBlockH = hasVisibleTitle
                  ? pn.titleLines.length * pn.lineHeight
                  : hasCodeBlock
                    ? (pn.codeContentHeight ?? 0)
                    : 0;
                const equationY = textStartY + titleBlockH + (hasTitleText && pn.equationHeight > 0 ? 6 : 0);

                const hasChildren = Boolean(pn.node.children && pn.node.children.length > 0);
                let toggleX = pn.x + pn.width + (isBorderless ? 9 : 11);
                let toggleY = pn.y + pn.height / 2;
                if (pn.side === 'left') {
                  toggleX = pn.x - (isBorderless ? 9 : 11);
                } else if (sheet.layout === 'org-down') {
                  toggleX = pn.x + pn.width / 2;
                  toggleY = pn.y + pn.height + 11;
                }

                const showToggle = hasChildren && (pn.node.collapsed || isHovered || isSelected);
                const badgeCount =
                  (pn.node.notes?.trim() ? 1 : 0) + (pn.node.href?.trim() ? 1 : 0);

                return (
                  <g
                    key={pn.id}
                    data-node-id={pn.id}
                    onMouseEnter={() => setHoveredNodeId(pn.id)}
                    onMouseLeave={() => {
                      setHoveredNodeId((prev) => (prev === pn.id ? null : prev));
                    }}
                    onPointerDown={(e) => handleNodePointerDown(e, pn, false)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (!hasTitleText && pn.equation) {
                        openEquationEditor(pn.id);
                      } else if (pn.codeSegments?.some((s) => s.kind === 'code')) {
                        openCodeEditor(pn.id);
                      } else {
                        startEditing(pn.id);
                      }
                    }}
                    onContextMenu={(e) => {
                      if (suppressNextContextMenuRef.current) {
                        e.preventDefault();
                        e.stopPropagation();
                        suppressNextContextMenuRef.current = false;
                        return;
                      }
                      if (e.shiftKey) return;
                      e.preventDefault();
                      e.stopPropagation();
                      if (!selectedSet.has(pn.id)) {
                        onSelectNodes([pn.id]);
                      }
                      setContextMenu({ x: e.clientX, y: e.clientY, nodeId: pn.id });
                    }}
                    style={{ cursor: spaceHeld ? 'grab' : 'pointer' }}
                    opacity={dragGhost?.nodeIds.includes(pn.id) ? 0.42 : 1}
                  >
                    {/* Selection / Search / Drop / FileDrop halo */}
                    {(isSelected || isSearchHit || isDropChild || isFileDropTarget) && (
                      <rect
                        x={pn.x - 3}
                        y={pn.y - 3}
                        width={pn.width + 6}
                        height={pn.height + 6}
                        rx={isRoot ? nodeRadius + 3 : isBorderless ? 7 : isMain ? 13 : 11}
                        fill="none"
                        stroke={
                          isDropChild || isFileDropTarget
                            ? sheetTheme.accentColor
                            : isActiveSearchHit || isSearchHit
                              ? '#f59e0b'
                              : sheetTheme.accentColor
                        }
                        strokeWidth={isDropChild || isActiveSearchHit || isFileDropTarget ? 2.2 : 1.6}
                        strokeDasharray={isDropChild || isFileDropTarget ? '5 3' : undefined}
                        opacity={isSelected || isDropChild || isActiveSearchHit || isFileDropTarget ? 0.9 : 0.55}
                      />
                    )}

                    {/* Node body (transparent hit area when borderless) */}
                    <rect
                      x={pn.x}
                      y={pn.y}
                      width={pn.width}
                      height={pn.height}
                      rx={nodeRadius}
                      fill={fill}
                      fillOpacity={fillOpacity}
                      stroke={stroke}
                      strokeWidth={
                        isEmptyBorderless && !isSelected
                          ? 1
                          : isBorderless
                            ? 0
                            : isRoot
                              ? 2
                              : isSelected
                                ? 2
                                : isMain
                                  ? 1.5
                                  : 1
                      }
                      strokeDasharray={isEmptyBorderless && !isSelected ? '3 3' : undefined}
                      filter={isRoot ? `url(#mm-root-shadow-${sheet.id})` : undefined}
                    />

                    {/* Markers (inline left of content by default, matching XMind native) */}
                    {markersCount > 0 && pn.node.markers && (() => {
                      const mainAreaH =
                        pn.height -
                        padY * 2 -
                        (pn.labelsHeight > 0 ? pn.labelsHeight + 4 : 0);
                      const inlineMarkersY = pn.y + padY + (mainAreaH - 16) / 2;
                      return (
                        <g
                          transform={`translate(${pn.x + padX}, ${
                            pn.markersHeight > 0 ? markersY + 2 : inlineMarkersY
                          })`}
                        >
                          {pn.node.markers.map((mid, idx) => (
                            <g key={`${mid}-${idx}`} transform={`translate(${idx * 20}, 0)`}>
                              <MarkerIcon markerId={mid} size={16} />
                            </g>
                          ))}
                        </g>
                      );
                    })()}

                    {/* Single Lossless Image with XMind-style Corner Resize Handles */}
                    {pn.imageHeight > 0 && pn.node.image?.assetHash && (() => {
                      const imgX = pn.x + (pn.width - pn.imageWidth) / 2;
                      const isResizingThis = liveImageResize?.nodeId === pn.id;
                      const showImgControls = isSelected || isHovered || isResizingThis;
                      const imgVariant = pn.imageWidth > 420 ? 'original' : 'thumb';
                      const imgSrc = resolveAssetUrl(
                        `/api/assets/${pn.node.image.assetHash}?type=${imgVariant}`
                      );
                      const origSrc = resolveAssetUrl(
                        `/api/assets/${pn.node.image.assetHash}?type=original`
                      );
                      const corners: Array<{
                        id: 'nw' | 'ne' | 'sw' | 'se';
                        cx: number;
                        cy: number;
                        cursor: string;
                      }> = [
                        { id: 'nw', cx: imgX, cy: imageY, cursor: 'nwse-resize' },
                        { id: 'ne', cx: imgX + pn.imageWidth, cy: imageY, cursor: 'nesw-resize' },
                        { id: 'sw', cx: imgX, cy: imageY + pn.imageHeight, cursor: 'nesw-resize' },
                        {
                          id: 'se',
                          cx: imgX + pn.imageWidth,
                          cy: imageY + pn.imageHeight,
                          cursor: 'nwse-resize',
                        },
                      ];
                      return (
                        <g
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onOpenImage(origSrc, pn.node.image?.origName || pn.node.title);
                          }}
                        >
                          <rect
                            x={imgX - 1}
                            y={imageY - 1}
                            width={pn.imageWidth + 2}
                            height={pn.imageHeight + 2}
                            rx={6}
                            fill={sheetTheme.canvasBg}
                            stroke={showImgControls ? sheetTheme.accentColor : sheetTheme.subBorder}
                            strokeWidth={isResizingThis ? 1.8 : 1}
                          />
                          <image
                            href={imgSrc}
                            x={imgX}
                            y={imageY}
                            width={pn.imageWidth}
                            height={pn.imageHeight}
                            preserveAspectRatio="xMidYMid meet"
                          />
                          {/* Corner Zoom Badge (opens 100% original Lightbox) */}
                          {showImgControls && !isResizingThis && (
                            <g
                              data-image-zoom-btn={pn.id}
                              transform={`translate(${imgX + pn.imageWidth - 26}, ${imageY + 6})`}
                              style={{ cursor: 'zoom-in' }}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenImage(origSrc, pn.node.image?.origName || pn.node.title);
                              }}
                            >
                              <rect
                                x={0}
                                y={0}
                                width={20}
                                height={20}
                                rx={5}
                                fill="rgba(0,0,0,0.62)"
                              />
                              <Maximize2 x={4} y={4} width={12} height={12} color="#ffffff" />
                            </g>
                          )}
                          {/* Live W x H badge while dragging */}
                          {isResizingThis && (
                            <g
                              pointerEvents="none"
                              transform={`translate(${imgX + pn.imageWidth - 68}, ${imageY + pn.imageHeight - 22})`}
                            >
                              <rect
                                x={0}
                                y={0}
                                width={64}
                                height={18}
                                rx={5}
                                fill="rgba(0,0,0,0.75)"
                              />
                              <text
                                x={32}
                                y={9}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fill="#ffffff"
                                fontSize={10}
                                fontWeight={600}
                                fontFamily={fontStack}
                              >
                                {`${pn.imageWidth}×${pn.imageHeight}`}
                              </text>
                            </g>
                          )}
                          {/* 4 Corner Drag Resize Handles */}
                          {showImgControls &&
                            corners.map((c) => (
                              <circle
                                key={c.id}
                                data-image-resize-handle={c.id}
                                cx={c.cx}
                                cy={c.cy}
                                r={5}
                                fill="#ffffff"
                                stroke={sheetTheme.accentColor}
                                strokeWidth={1.8}
                                style={{ cursor: c.cursor }}
                                onPointerDown={(e) => handleImageResizeStart(e, pn, c.id)}
                                onDoubleClick={(e) => {
                                  e.stopPropagation();
                                  onUpdateRoot(
                                    updateNode(sheet.rootTopic, pn.id, (n) =>
                                      n.image
                                        ? {
                                            ...n,
                                            image: {
                                              ...n.image,
                                              displayWidth: undefined,
                                              displayHeight: undefined,
                                            },
                                          }
                                        : n
                                    ),
                                    'push'
                                  );
                                }}
                              />
                            ))}
                        </g>
                      );
                    })()}

                    {/* Markdown Inline Code / Fenced Code Block */}
                    {hasCodeBlock && pn.codeSegments && editingCodeId !== pn.id && (() => {
                      const resolvedAlign: 'left' | 'center' | 'right' =
                        pn.node.style?.textAlign ??
                        (isRoot || (sheet.layout === 'org-down' && !isBorderless)
                          ? 'center'
                          : 'left');
                      const codeLeft = pn.x + padX + inlineMarkersW;
                      const codeWidth = Math.max(
                        24,
                        pn.width - padX * 2 - inlineMarkersW - pn.badgesWidth
                      );
                      return (
                        <foreignObject
                          x={codeLeft}
                          y={textStartY}
                          width={codeWidth}
                          height={Math.max(18, pn.codeContentHeight ?? 18)}
                          style={{ overflow: 'visible', cursor: 'pointer' }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            if (pn.codeSegments?.some((s) => s.kind === 'code')) {
                              openCodeEditor(pn.id);
                            } else {
                              startEditing(pn.id);
                            }
                          }}
                        >
                          <div
                            style={{ width: '100%', height: '100%', fontFamily: fontStack }}
                            dangerouslySetInnerHTML={{
                              __html: renderCodeSegmentsHtml(pn.codeSegments, {
                                fontSize: pn.fontSize,
                                lineHeight: pn.lineHeight,
                                isDark: sheetTheme.polarity === 'dark',
                                textColor,
                                align: resolvedAlign,
                                codeTheme: activeCodeTheme,
                                tabSize: mindmapCodeTabSize,
                                showLineNumbers: mindmapCodeLineNumbers,
                              }),
                            }}
                            data-code-lang-v={codeLangVersion}
                          />
                        </foreignObject>
                      );
                    })()}

                    {/* Multi-line Rich Title */}
                    {hasVisibleTitle && (() => {
                      const resolvedAlign: 'left' | 'center' | 'right' =
                        pn.node.style?.textAlign ??
                        (isRoot || (sheet.layout === 'org-down' && !isBorderless)
                          ? 'center'
                          : 'left');
                      const contentLeft = pn.x + padX + inlineMarkersW;
                      const contentAvailW = Math.max(
                        12,
                        pn.width - padX * 2 - inlineMarkersW - pn.badgesWidth
                      );
                      const textX =
                        resolvedAlign === 'center'
                          ? contentLeft + contentAvailW / 2
                          : resolvedAlign === 'right'
                            ? contentLeft + contentAvailW
                            : contentLeft;
                      const textAnchor =
                        resolvedAlign === 'center'
                          ? 'middle'
                          : resolvedAlign === 'right'
                            ? 'end'
                            : 'start';
                      const baseWeight = isRoot ? 700 : isMain ? 600 : 400;
                      return (
                        <g>
                          {pn.richLines.map((lineRuns, i) => (
                            <text
                              key={i}
                              x={textX}
                              y={textStartY + (i + 0.5) * pn.lineHeight - 1}
                              fill={textColor}
                              fontSize={pn.fontSize}
                              fontWeight={baseWeight}
                              fontFamily={fontStack}
                              textAnchor={textAnchor}
                              dominantBaseline="central"
                            >
                              {lineRuns.map((run, j) => (
                                <tspan
                                  key={j}
                                  fill={run.color || textColor}
                                  fontWeight={run.bold ? 700 : baseWeight}
                                  fontStyle={run.italic ? 'italic' : 'normal'}
                                >
                                  {run.text || ' '}
                                </tspan>
                              ))}
                            </text>
                          ))}
                        </g>
                      );
                    })()}

                    {/* XMind LaTeX Equation rendered via KaTeX */}
                    {pn.equation && pn.equationHeight > 0 && (
                      <foreignObject
                        x={pn.x + padX + inlineMarkersW}
                        y={equationY}
                        width={Math.max(24, pn.width - padX * 2 - inlineMarkersW - pn.badgesWidth)}
                        height={pn.equationHeight}
                        style={{ overflow: 'visible', cursor: 'pointer' }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          openEquationEditor(pn.id);
                        }}
                      >
                        <div
                          style={{
                            color: textColor,
                            fontSize: `${Math.max(12, Math.round(pn.fontSize * 1.02))}px`,
                            width: '100%',
                            height: '100%',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent:
                              (pn.node.style?.textAlign ?? (isRoot ? 'center' : 'left')) ===
                              'center'
                                ? 'center'
                                : pn.node.style?.textAlign === 'right'
                                  ? 'flex-end'
                                  : 'flex-start',
                            lineHeight: 1.2,
                          }}
                          className="[&_.katex-display]:!m-0 [&_.katex-display]:!text-left [&_.katex]:!text-inherit"
                          dangerouslySetInnerHTML={{
                            __html: renderEquationHtml(pn.equation, true),
                          }}
                        />
                      </foreignObject>
                    )}

                    {/* Note / Link indicator badges on right of title */}
                    {badgeCount > 0 && (
                      <g
                        transform={`translate(${pn.x + pn.width - padX - pn.badgesWidth + 4}, ${
                          textStartY + (pn.titleLines.length * pn.lineHeight) / 2 - 7
                        })`}
                      >
                        {pn.node.notes?.trim() && (
                          <g
                            opacity={0.85}
                            onMouseEnter={(e) => {
                              const rect = containerRef.current?.getBoundingClientRect();
                              if (!rect) return;
                              setHoveredNote({
                                nodeId: pn.id,
                                text: pn.node.notes!,
                                x: e.clientX - rect.left + 12,
                                y: e.clientY - rect.top + 12,
                              });
                            }}
                            onMouseLeave={() =>
                              setHoveredNote((prev) => (prev?.nodeId === pn.id ? null : prev))
                            }
                          >
                            <rect
                              x={0}
                              y={1}
                              width={12}
                              height={12}
                              rx={2.5}
                              fill={isRoot ? 'rgba(255,255,255,0.22)' : sheetTheme.canvasBg}
                              stroke={isRoot ? 'rgba(255,255,255,0.5)' : sheetTheme.subBorder}
                              strokeWidth={1}
                            />
                            <line x1={3} y1={5} x2={9} y2={5} stroke={textColor} strokeWidth={1.2} strokeLinecap="round" />
                            <line x1={3} y1={8.5} x2={7.5} y2={8.5} stroke={textColor} strokeWidth={1.2} strokeLinecap="round" />
                          </g>
                        )}
                        {pn.node.href?.trim() && (
                          <g
                            transform={`translate(${pn.node.notes?.trim() ? 18 : 0}, 1)`}
                            opacity={0.9}
                            style={{ cursor: 'pointer' }}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (pn.node.href) {
                                void openExternalUrl(pn.node.href);
                              }
                            }}
                          >
                            <circle
                              cx={6}
                              cy={6}
                              r={6}
                              fill={isRoot ? 'rgba(255,255,255,0.25)' : sheetTheme.accentColor}
                              opacity={isRoot ? 1 : 0.2}
                            />
                            <ExternalLink
                              x={2.5}
                              y={2.5}
                              width={7}
                              height={7}
                              color={isRoot ? sheetTheme.rootTextColor : sheetTheme.accentColor}
                            />
                          </g>
                        )}
                      </g>
                    )}

                    {/* Labels pills */}
                    {pn.node.labels && pn.node.labels.length > 0 && (() => {
                      let lx = pn.x + padX;
                      const ly = pn.y + pn.height - padY - 18;
                      return (
                        <g>
                          {pn.node.labels.map((lbl, idx) => {
                            const lw = Math.max(28, lbl.length * 9 + 12);
                            const el = (
                              <g key={`${lbl}-${idx}`}>
                                <rect
                                  x={lx}
                                  y={ly}
                                  width={lw}
                                  height={18}
                                  rx={9}
                                  fill={isRoot ? 'rgba(255,255,255,0.2)' : sheetTheme.subFill}
                                  stroke={isRoot ? 'rgba(255,255,255,0.35)' : sheetTheme.subBorder}
                                  strokeWidth={1}
                                />
                                <text
                                  x={lx + lw / 2}
                                  y={ly + 12.5}
                                  textAnchor="middle"
                                  fill={isRoot ? sheetTheme.rootTextColor : sheetTheme.mutedColor}
                                  fontSize={10.5}
                                  fontFamily={fontStack}
                                >
                                  {lbl}
                                </text>
                              </g>
                            );
                            lx += lw + 4;
                            return el;
                          })}
                        </g>
                      );
                    })()}

                    {/* Edge Width Resize Handles (Single Selected Node) */}
                    {((isSelected && selectedNodeIds.length === 1 && !editingId) ||
                      liveNodeResize?.nodeId === pn.id) && (() => {
                      const showRight = pn.side !== 'left';
                      const showLeft =
                        pn.side === 'left' || pn.side === 'center' || pn.side === 'down';
                      const gripH = Math.max(12, Math.min(22, pn.height - 12));
                      const gripY = pn.y + (pn.height - gripH) / 2;
                      const isResizingWidth = liveNodeResize?.nodeId === pn.id;
                      return (
                        <g>
                          {showRight && (
                            <g
                              data-node-resize-handle="right"
                              onPointerDown={(e) => handleNodeResizeStart(e, pn, 'right')}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                handleResetNodeWidth(pn.id);
                              }}
                              onClick={(e) => e.stopPropagation()}
                              style={{ cursor: 'ew-resize' }}
                            >
                              <rect
                                x={pn.x + pn.width - 5}
                                y={pn.y + 2}
                                width={8}
                                height={Math.max(12, pn.height - 4)}
                                fill="transparent"
                              />
                              <rect
                                x={pn.x + pn.width - 1.5}
                                y={gripY}
                                width={3.5}
                                height={gripH}
                                rx={1.75}
                                fill={sheetTheme.accentColor}
                                opacity={isResizingWidth ? 1 : 0.85}
                              />
                            </g>
                          )}
                          {showLeft && (
                            <g
                              data-node-resize-handle="left"
                              onPointerDown={(e) => handleNodeResizeStart(e, pn, 'left')}
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                handleResetNodeWidth(pn.id);
                              }}
                              onClick={(e) => e.stopPropagation()}
                              style={{ cursor: 'ew-resize' }}
                            >
                              <rect
                                x={pn.x - 3}
                                y={pn.y + 2}
                                width={8}
                                height={Math.max(12, pn.height - 4)}
                                fill="transparent"
                              />
                              <rect
                                x={pn.x - 2}
                                y={gripY}
                                width={3.5}
                                height={gripH}
                                rx={1.75}
                                fill={sheetTheme.accentColor}
                                opacity={isResizingWidth ? 1 : 0.85}
                              />
                            </g>
                          )}
                          {isResizingWidth && (
                            <g
                              pointerEvents="none"
                              transform={`translate(${pn.x + pn.width / 2 - 24}, ${pn.y + pn.height + 6})`}
                            >
                              <rect x={0} y={0} width={48} height={18} rx={5} fill="rgba(0,0,0,0.78)" />
                              <text
                                x={24}
                                y={9}
                                textAnchor="middle"
                                dominantBaseline="central"
                                fill="#ffffff"
                                fontSize={10}
                                fontWeight={600}
                                fontFamily={fontStack}
                              >
                                {`${pn.width}px`}
                              </text>
                            </g>
                          )}
                        </g>
                      );
                    })()}

                    {/* Collapse / Expand Pill */}
                    {showToggle && (
                      <g
                        data-collapse-toggle={pn.id}
                        transform={`translate(${toggleX}, ${toggleY})`}
                        style={{ cursor: 'pointer' }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleToggleCollapse(pn.id);
                        }}
                      >
                        <rect
                          x={pn.node.collapsed ? -11 : -8}
                          y={-9}
                          width={pn.node.collapsed ? 22 : 16}
                          height={18}
                          rx={9}
                          fill={pn.node.collapsed ? pn.branchColor || sheetTheme.accentColor : sheetTheme.mainFill}
                          stroke={pn.node.collapsed ? pn.branchColor || sheetTheme.accentColor : sheetTheme.mainBorder}
                          strokeWidth={1.25}
                        />
                        <text
                          x={0}
                          y={4}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={700}
                          fill={pn.node.collapsed ? '#ffffff' : sheetTheme.textColor}
                          fontFamily={fontStack}
                        >
                          {pn.node.collapsed ? String(pn.hiddenCount) : '−'}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>

            {/* Reorder Drop Line */}
            {renderDropLine()}
          </g>
        </svg>

        {/* Marquee Multi-Select Rectangle */}
        {marquee && (
          <div
            style={{
              left: `${Math.min(marquee.startX, marquee.currX)}px`,
              top: `${Math.min(marquee.startY, marquee.currY)}px`,
              width: `${Math.abs(marquee.currX - marquee.startX)}px`,
              height: `${Math.abs(marquee.currY - marquee.startY)}px`,
            }}
            className="pointer-events-none absolute z-20 rounded border border-oc-accent bg-oc-accent/15"
          />
        )}

        {/* Rich Inline Edit Overlay + Floating Format Mini-Toolbar */}
        {editingNode && (() => {
          const edLeft = view.x + editingNode.x * view.zoom;
          const edTop = view.y + editingNode.y * view.zoom;
          const edW = Math.max(136, editingNode.width * view.zoom);
          const edMinH = Math.max(34, editingNode.height * view.zoom);
          const barTop = Math.max(8, edTop - 42);
          return (
            <>
              <div
                data-inline-format-bar="true"
                onMouseDown={(e) => {
                  // Prevent blur so substring selection stays intact when clicking formatting buttons
                  e.preventDefault();
                  e.stopPropagation();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                style={{ left: `${Math.max(8, edLeft)}px`, top: `${barTop}px` }}
                className="absolute z-40 flex items-center gap-1 rounded-xl border border-oc-border bg-oc-sidebar/95 px-2 py-1 shadow-2xl backdrop-blur"
              >
                <button
                  type="button"
                  data-inline-fmt="bold"
                  onClick={() => applyInlineFormat('bold')}
                  title={mw.formatBold}
                  className={`flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold transition ${
                    formatState.bold
                      ? 'bg-oc-accent text-white'
                      : 'text-oc-text hover:bg-oc-elevated'
                  }`}
                >
                  B
                </button>
                <button
                  type="button"
                  data-inline-fmt="italic"
                  onClick={() => applyInlineFormat('italic')}
                  title={mw.formatItalic}
                  className={`flex h-6 w-6 items-center justify-center rounded-md text-xs italic transition ${
                    formatState.italic
                      ? 'bg-oc-accent text-white'
                      : 'text-oc-text hover:bg-oc-elevated'
                  }`}
                >
                  I
                </button>
                <div className="mx-0.5 h-4 w-px bg-oc-border" />
                {NODE_TEXT_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    data-inline-color={hex}
                    onClick={() => applyInlineFormat('color', hex)}
                    style={{ backgroundColor: hex }}
                    title={`${mw.formatTextColor}: ${hex}`}
                    className="h-4 w-4 rounded-full border border-oc-border transition hover:scale-125"
                  />
                ))}
                <button
                  type="button"
                  data-inline-fmt="clearColor"
                  onClick={() => applyInlineFormat('clearColor')}
                  title={mw.clearTextColor}
                  className="ml-0.5 flex h-6 w-6 items-center justify-center rounded-md text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>
              </div>

              <div
                ref={editInputRef}
                contentEditable
                suppressContentEditableWarning
                data-inline-editor="true"
                onInput={(e) => {
                  const el = e.currentTarget;
                  if (
                    performance.now() - justOpenedFromShortcutRef.current < 150 &&
                    el.textContent === '' &&
                    el.innerHTML === '<br>'
                  ) {
                    el.innerHTML = '';
                    return;
                  }
                  if (!editingId) return;
                  const raw = (el.innerText ?? el.textContent ?? '').replace(/\u00a0/g, ' ');
                  const trigger = raw.match(/^(?:([\s\S]*?)\r?\n)?```([a-zA-Z0-9_+#.-]*)[ \t]$/);
                  if (trigger) {
                    const targetId = editingId;
                    const before = (trigger[1] ?? '').trim();
                    const lang = (trigger[2] ?? '').trim().toLowerCase() || 'text';
                    editingCommitLockRef.current = true;
                    setEditingId(null);
                    setEditingEqId(null);
                    setHoveredNote(null);
                    onSelectNodes([targetId]);
                    setCodeMeta({ lang, code: '', before, after: '' });
                    setEditingCodeId(targetId);
                    requestAnimationFrame(() => {
                      editingCommitLockRef.current = false;
                    });
                  }
                }}
                onPaste={(e) => {
                  e.preventDefault();
                  const text = e.clipboardData.getData('text/plain');
                  document.execCommand('insertText', false, text);
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.nativeEvent.isComposing) return;
                  const mod = e.ctrlKey || e.metaKey;
                  if (mod && e.key.toLowerCase() === 'b') {
                    e.preventDefault();
                    applyInlineFormat('bold');
                    return;
                  }
                  if (mod && e.key.toLowerCase() === 'i') {
                    e.preventDefault();
                    applyInlineFormat('italic');
                    return;
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    commitEditing();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelEditing();
                  }
                }}
                onBlur={() => commitEditing()}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.stopPropagation()}
                style={{
                  left: `${edLeft}px`,
                  top: `${edTop}px`,
                  minWidth: `${edW}px`,
                  maxWidth: `${Math.max(edW, 380 * view.zoom)}px`,
                  minHeight: `${edMinH}px`,
                  fontSize: `${Math.max(12, Math.round(editingNode.fontSize * view.zoom))}px`,
                  // Always 400 on contentEditable container so execCommand('bold') never treats depth-0/1 as pre-bold
                  fontWeight: 400,
                  borderRadius: `${editingIsRoot ? 14 : editingNode.depth === 1 ? 10 : 8}px`,
                  backgroundColor: editingFill,
                  color: editingColor,
                }}
                className="absolute z-30 select-text whitespace-pre-wrap break-words border-2 border-oc-accent px-3 py-1.5 leading-snug shadow-2xl outline-none"
              />
            </>
          );
        })()}

        {/* In-Place Canvas CodeMirror 6 Code Block Editor (Sublime-like, no autocomplete) */}
        {editingCodeId && codeMeta && (() => {
          const codeNode = layoutResult.nodes.find((n) => n.id === editingCodeId);
          if (!codeNode) return null;
          const isRoot = codeNode.depth === 0;
          const isMain = codeNode.depth === 1;
          const padX =
            codeNode.padX ??
            (isRoot ? 22 : isMain ? (codeNode.borderless ? 8 : 14) : codeNode.borderless ? 7 : 12);
          const padY =
            codeNode.padY ??
            (isRoot ? 11 : isMain ? (codeNode.borderless ? 4 : 8) : codeNode.borderless ? 3 : 6);
          const markersCount = codeNode.node.markers?.length ?? 0;
          const inlineMarkersW =
            codeNode.markersHeight === 0 && markersCount > 0
              ? (codeNode.markersWidth ?? markersCount * 20)
              : 0;
          const cardX = codeNode.x + padX + inlineMarkersW;
          const cardY = codeNode.y + padY + (codeNode.markersHeight > 0 ? codeNode.markersHeight + 4 : 0) + (codeNode.imageHeight > 0 ? codeNode.imageHeight + 8 : 0);
          const cardW = Math.max(120, codeNode.width - padX * 2 - inlineMarkersW - codeNode.badgesWidth);
          const cardH = Math.max(48, codeNode.codeContentHeight ?? codeNode.height - padY * 2);
          const containerW = containerRef.current?.clientWidth ?? 900;
          const containerH = containerRef.current?.clientHeight ?? 600;
          const popW = Math.min(Math.max(240, Math.round(cardW * view.zoom)), Math.max(240, containerW - 16));
          const popH = Math.round(cardH * view.zoom);
          const rawLeft = view.x + cardX * view.zoom;
          const rawTop = view.y + cardY * view.zoom;
          const maxH = Math.max(180, containerH - 24);
          const minH = Math.min(popH, maxH);
          const popLeft = Math.max(8, Math.min(rawLeft, containerW - popW - 8));
          const popTop = Math.max(8, Math.min(rawTop, containerH - minH - 8));
          return (
            <NodeCodeEditor
              key={editingCodeId}
              initialLang={codeMeta.lang}
              initialCode={codeMeta.code}
              autoOpenLangPicker={codeMeta.code === '' && codeMeta.lang === 'text'}
              codeThemeId={mindmapCodeTheme}
              onChangeCodeTheme={setMindmapCodeTheme}
              tabSize={mindmapCodeTabSize}
              showLineNumbers={mindmapCodeLineNumbers}
              zoom={view.zoom}
              baseFontSize={codeNode.fontSize}
              left={popLeft}
              top={popTop}
              width={popW}
              minHeight={minH}
              maxHeight={maxH}
              titleLabel={mw.codeBlock}
              hintLabel={mw.codeBlockHint}
              saveLabel={mw.equationSave}
              cancelLabel={mw.equationCancel}
              onSave={commitCodeEdit}
              onCancel={cancelCodeEdit}
            />
          );
        })()}

        {/* Floating In-Canvas LaTeX Equation Editor */}
        {editingEqId && (() => {
          const eqNode = layoutResult.nodes.find((n) => n.id === editingEqId);
          if (!eqNode) return null;
          const containerW = containerRef.current?.clientWidth ?? 900;
          const containerH = containerRef.current?.clientHeight ?? 600;
          const popW = 380;
          const rawLeft = view.x + eqNode.x * view.zoom;
          const rawTop = view.y + (eqNode.y + eqNode.height) * view.zoom + 10;
          const popLeft = Math.max(12, Math.min(rawLeft, containerW - popW - 12));
          const popTop =
            rawTop + 210 > containerH
              ? Math.max(12, view.y + eqNode.y * view.zoom - 210)
              : rawTop;
          return (
            <div
              data-equation-editor="true"
              style={{ left: `${popLeft}px`, top: `${popTop}px`, width: `${popW}px` }}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
              className="absolute z-40 rounded-2xl border border-oc-border bg-oc-sidebar/95 p-3 shadow-2xl ring-1 ring-black/10 backdrop-blur dark:ring-white/10"
            >
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-oc-text">
                  <Sigma className="h-3.5 w-3.5 text-oc-accent" />
                  <span>{mw.equation}</span>
                </div>
                <span className="text-[10px] text-oc-muted">{mw.equationHint}</span>
              </div>

              <textarea
                ref={eqTextareaRef}
                rows={3}
                data-equation-input="true"
                value={eqDraft}
                onChange={(e) => setEqDraft(e.target.value)}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelEquationEdit();
                  } else if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    commitEquationEdit();
                  }
                }}
                placeholder={mw.equationPlaceholder}
                className="w-full resize-y rounded-lg border border-oc-border bg-oc-bg px-2.5 py-2 font-mono text-xs text-oc-text outline-none placeholder:font-sans placeholder:text-oc-muted/65 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
              />

              <div className="mt-2 min-h-[42px] max-h-[120px] overflow-auto rounded-lg border border-oc-border bg-oc-bg px-3 py-2 text-oc-text [&_.katex-display]:!m-0">
                {eqDraft.trim() ? (
                  <div
                    dangerouslySetInnerHTML={{
                      __html: renderEquationHtml(eqDraft, true),
                    }}
                  />
                ) : (
                  <span className="text-[11px] text-oc-muted/65">{mw.equationPlaceholder}</span>
                )}
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2">
                <div>
                  {eqNode.equation && (
                    <button
                      type="button"
                      onClick={() => commitEquationEdit('')}
                      className="rounded-lg px-2 py-1 text-[11px] font-medium text-rose-500 transition hover:bg-rose-500/10"
                    >
                      {mw.equationClear}
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={cancelEquationEdit}
                    className="rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1 text-[11px] font-medium text-oc-text transition hover:bg-oc-elevated"
                  >
                    {mw.equationCancel}
                  </button>
                  <button
                    type="button"
                    data-equation-save="true"
                    onClick={() => commitEquationEdit()}
                    className="rounded-lg bg-oc-accent px-3 py-1 text-[11px] font-medium text-white transition hover:bg-oc-accent-hover"
                  >
                    {mw.equationSave}
                  </button>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Hover Note Preview Popover */}
        {hoveredNote && !editingId && (
          <div
            style={{
              left: `${Math.min(hoveredNote.x, (containerRef.current?.clientWidth ?? 800) - 290)}px`,
              top: `${Math.min(hoveredNote.y, (containerRef.current?.clientHeight ?? 600) - 180)}px`,
            }}
            className="pointer-events-none absolute z-30 max-h-48 max-w-[280px] overflow-y-auto whitespace-pre-wrap rounded-xl border border-oc-border bg-oc-sidebar/95 px-3 py-2 text-xs leading-relaxed text-oc-text shadow-2xl backdrop-blur"
          >
            {hoveredNote.text}
          </div>
        )}

        {/* External File Drag Overlays */}
        {fileDragMode === 'xmind' && (
          <div className="pointer-events-none absolute inset-3 z-40 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-oc-accent bg-oc-accent/10 text-oc-accent backdrop-blur-[2px]">
            <Upload className="h-8 w-8" />
            <span className="text-sm font-semibold">{mw.dropXmindCanvas}</span>
          </div>
        )}
        {fileDragMode === 'image' && fileDropTargetId && (() => {
          const targetPn = layoutResult.nodes.find((n) => n.id === fileDropTargetId);
          if (!targetPn) return null;
          return (
            <div
              style={{
                left: `${view.x + (targetPn.x + targetPn.width / 2) * view.zoom}px`,
                top: `${Math.max(12, view.y + targetPn.y * view.zoom - 34)}px`,
              }}
              className="pointer-events-none absolute z-40 -translate-x-1/2 whitespace-nowrap rounded-lg bg-oc-accent px-2.5 py-1 text-[11px] font-medium text-white shadow-xl"
            >
              {mw.dropImageOnNode}
            </div>
          );
        })()}

        {/* Drag Ghost Pill */}
        {dragGhost && (
          <div
            style={{
              left: `${dragGhost.clientX + 12}px`,
              top: `${dragGhost.clientY + 12}px`,
            }}
            className="pointer-events-none fixed z-50 max-w-[220px] truncate rounded-lg border border-oc-accent bg-oc-elevated/95 px-2.5 py-1 text-xs font-medium text-oc-text shadow-xl backdrop-blur"
          >
            {dragGhost.title || '...'}
          </div>
        )}

        {/* Floating In-Canvas Search Bar (Ctrl+F) */}
        {searchOpen && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-xl border border-oc-border bg-oc-sidebar/95 px-2.5 py-1.5 shadow-xl backdrop-blur"
          >
            <Search className="h-3.5 w-3.5 text-oc-muted" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  jumpToSearchMatch(searchMatchIdx + (e.shiftKey ? -1 : 1));
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  onSearchOpenChange(false);
                }
              }}
              placeholder={mw.searchNodePlaceholder}
              className="w-48 bg-transparent text-xs text-oc-text outline-none placeholder:text-oc-muted/70"
            />
            <span className="min-w-[44px] text-center text-[11px] tabular-nums text-oc-muted">
              {searchQuery.trim()
                ? searchMatches.length > 0
                  ? `${searchMatchIdx + 1}/${searchMatches.length}`
                  : mw.searchNoMatch
                : ''}
            </span>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => jumpToSearchMatch(searchMatchIdx - 1)}
              className="rounded p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text disabled:opacity-40"
              title={mw.searchPrev}
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => jumpToSearchMatch(searchMatchIdx + 1)}
              className="rounded p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text disabled:opacity-40"
              title={mw.searchNext}
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onSearchOpenChange(false)}
              className="rounded p-1 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
              title={messages.actions.close}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Bottom Floating Toolbar */}
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-none absolute bottom-3 left-1/2 z-20 flex max-w-[96%] -translate-x-1/2 flex-col items-center gap-2"
        >
          <div
            data-canvas-floating-toolbar="true"
            className="pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto rounded-2xl border border-oc-border bg-oc-sidebar/95 px-2 py-1.5 shadow-2xl ring-1 ring-black/10 backdrop-blur dark:ring-white/10"
          >
          {/* Zoom Controls */}
          <button
            type="button"
            onClick={() => zoomBy(1 / 1.2)}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.zoomOut}
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={fitToScreen}
            className="min-w-[46px] rounded-lg px-1.5 py-1 text-center text-[11px] font-medium tabular-nums text-oc-text hover:bg-oc-elevated"
            title={mw.fitScreen}
          >
            {Math.round(view.zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => zoomBy(1.2)}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.zoomIn}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>

          <div className="mx-1 h-4 w-px bg-oc-border" />

          {/* Fit & Center */}
          <button
            type="button"
            onClick={fitToScreen}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.fitScreen}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={centerRoot}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.centerRoot}
          >
            <Focus className="h-3.5 w-3.5" />
          </button>

          <div className="mx-1 hidden h-4 w-px bg-oc-border md:block" />

          {/* Wheel Mode Toggle (desktop only; touch screens pan/pinch directly) */}
          <button
            type="button"
            onClick={onToggleWheelMode}
            className={`hidden rounded-lg p-1.5 transition md:inline-flex ${
              wheelMode === 'zoom'
                ? 'bg-oc-accent/15 text-oc-accent'
                : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
            }`}
            title={wheelMode === 'zoom' ? mw.wheelModeZoom : mw.wheelModePan}
          >
            {wheelMode === 'zoom' ? (
              <MousePointer2 className="h-3.5 w-3.5" />
            ) : (
              <Hand className="h-3.5 w-3.5" />
            )}
          </button>

          <div className="mx-1 h-4 w-px bg-oc-border" />

          {/* Expand / Collapse All */}
          <button
            type="button"
            onClick={() => onUpdateRoot(setAllCollapsed(sheet.rootTopic, false), 'none')}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.expandAll}
          >
            <UnfoldVertical className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onUpdateRoot(setAllCollapsed(sheet.rootTopic, true), 'none')}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={mw.collapseAll}
          >
            <Minimize2 className="h-3.5 w-3.5" />
          </button>

          {onToggleFullscreen && (
            <>
              <div className="mx-1 h-4 w-px bg-oc-border" />
              <button
                type="button"
                data-canvas-fullscreen-btn="true"
                onClick={onToggleFullscreen}
                className={`rounded-lg p-1.5 transition ${
                  isFullscreen
                    ? 'bg-oc-accent/15 text-oc-accent'
                    : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                }`}
                title={isFullscreen ? mw.exitFullscreen : mw.enterFullscreen}
              >
                {isFullscreen ? (
                  <Minimize className="h-3.5 w-3.5" />
                ) : (
                  <Maximize className="h-3.5 w-3.5" />
                )}
              </button>
            </>
          )}
          </div>
        </div>

        {isFullscreen && onToggleFullscreen && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={onToggleFullscreen}
            className="absolute right-4 top-4 z-30 inline-flex items-center gap-1.5 rounded-xl border border-oc-border bg-oc-sidebar/90 px-3 py-1.5 text-xs font-medium text-oc-text shadow-lg backdrop-blur transition hover:bg-oc-elevated"
            title={mw.exitFullscreen}
          >
            <Minimize className="h-3.5 w-3.5 text-oc-accent" />
            <span>{mw.exitFullscreen}</span>
            <kbd className="ml-0.5 rounded bg-oc-bg px-1.5 py-0.5 font-mono text-[10px] text-oc-muted">
              Esc
            </kbd>
          </button>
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
);
