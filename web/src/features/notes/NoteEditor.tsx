import { useEffect, useMemo, useRef, useState } from 'react';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { foldKeymap, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { deleteMarkupBackward, markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState, Prec } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  BookOpen,
  CalendarDays,
  Check,
  CheckSquare,
  ClipboardPaste,
  Code,
  Code2,
  Columns3,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileDown,
  FileText,
  Film,
  GitBranch,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Image as ImageIcon,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListTree,
  Loader2,
  Maximize2,
  Menu,
  Minimize2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pilcrow,
  PlusSquare,
  Quote,
  RemoveFormatting,
  Rows3,
  Save,
  Scissors,
  Search,
  Sparkles,
  SquareCode,
  Strikethrough,
  Table2,
  TextSelect,
  Trash2,
  Type,
  UploadCloud,
} from 'lucide-react';
import { importRemoteAsset, uploadAsset } from '../../services/notesApi';
import {
  isDesktopApp,
  openExternalUrl,
  pickAndUploadMedia,
  readDesktopClipboardText,
  revealInFileExplorer,
  saveBlobFile,
} from '../../services/desktop';
import { ContextMenu, type ContextMenuEntry } from '../../components/ContextMenu';
import { ResizeHandle } from '../../components/ResizeHandle';
import { getMessages, type ResolvedLanguage, useI18n } from '../../i18n';
import {
  type EditorFontSize,
  type EditorMode,
  type EditorWidth,
  getEffectiveUiZoom,
  useAppStore,
} from '../../stores/useAppStore';
import { getThemePreset, type ThemePreset, type ThemePresetId } from '../../themes/presets';
import { curatedCodeLanguages } from './codeLanguages';
import {
  createFlashLineExtension,
  createLivePreviewExtension,
  jumpToLine,
  type LinkHoverPayload,
} from './livePreview';
import {
  type ActiveTableInfo,
  applyTableAction,
  computeOrderedListRenumberChanges,
  findTableAtCursor,
  htmlToMarkdown,
  navigateTableCell,
} from './markdownUtils';
import { MarkdownCheatsheet } from './MarkdownCheatsheet';
import { exportNoteAsLongPng, exportNoteAsPdf } from './noteExport';
import { extractHeadings, NoteOutline } from './NoteOutline';
import {
  detectSlashTrigger,
  filterSlashCommands,
  formatLocalDate,
  type SlashCommandItem,
  SlashCommandMenu,
} from './SlashCommandMenu';

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

interface SlashMenuState {
  from: number;
  to: number;
  query: string;
  x: number;
  y: number;
  openAbove: boolean;
  selectedIndex: number;
}

interface NoteEditorProps {
  path: string;
  content: string;
  mtime: number;
  reloadNonce?: number;
  targetLine?: { line: number; nonce: number } | null;
  onSave: (path: string, content: string) => Promise<void>;
  onRenameActiveNote?: (newTitle: string) => Promise<void>;
  onOpenImage: (resolvedUrl: string, alt: string) => void;
  onOpenSidebar?: () => void;
  sidebarCollapsed?: boolean;
  onToggleDesktopSidebar?: () => void;
}

function isInsideFencedCodeBlock(state: EditorState, lineNumber: number): boolean {
  let inFence = false;
  for (let ln = 1; ln < lineNumber; ln++) {
    const trimmed = state.doc.line(ln).text.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
    }
  }
  return inFence;
}

const MARKDOWN_WRAP_CHARS = new Set(['*', '_', '`', '~', '$', '=']);
const URL_ONLY_RE = /^https?:\/\/[^\s<>]+$/i;

function applyOrderedListRenumber(view: EditorView, anchorLine: number): void {
  const renumberChanges = computeOrderedListRenumberChanges(view.state.doc, anchorLine);
  if (renumberChanges.length === 0) return;
  const main = view.state.selection.main;
  const changeSet = view.state.changes(renumberChanges);
  view.dispatch({
    changes: changeSet,
    selection: {
      anchor: changeSet.mapPos(main.anchor, 1),
      head: changeSet.mapPos(main.head, 1),
    },
  });
}

function outdentOrClearEmptyListLine(view: EditorView, lineFrom: number, lineTo: number, text: string): void {
  if (text.startsWith('\t')) {
    view.dispatch({
      changes: { from: lineFrom, to: lineFrom + 1, insert: '' },
      selection: { anchor: lineTo - 1 },
    });
    return;
  }
  const leadingSpaces = text.match(/^ {1,2}/);
  if (leadingSpaces) {
    const removeLen = leadingSpaces[0].length;
    view.dispatch({
      changes: { from: lineFrom, to: lineFrom + removeLen, insert: '' },
      selection: { anchor: lineTo - removeLen },
    });
    return;
  }
  view.dispatch({
    changes: { from: lineFrom, to: lineTo, insert: '' },
    selection: { anchor: lineFrom },
  });
}

function continueMarkdownListOnEnter(view: EditorView): boolean {
  const main = view.state.selection.main;
  if (!main.empty) return false;

  const line = view.state.doc.lineAt(main.from);
  // Only handle continuation when cursor is at or after the prefix end
  const textBeforeCursor = line.text.slice(0, main.from - line.from);
  const textAfterCursor = line.text.slice(main.from - line.from);
  if (isInsideFencedCodeBlock(view.state, line.number)) {
    return false;
  }

  // 1. Task list: - [ ] / - [x] / * [ ] / + [ ]
  const taskMatch = line.text.match(/^(\s*[-*+]\s+)\[[ xX]\](\s+)(.*)$/);
  if (taskMatch) {
    const prefixEnd = taskMatch[1].length + 3 + taskMatch[2].length;
    if (main.from - line.from < prefixEnd) return false;
    if (taskMatch[3].trim() === '' && textAfterCursor.trim() === '') {
      outdentOrClearEmptyListLine(view, line.from, line.to, line.text);
      return true;
    }
    const nextPrefix = `\n${taskMatch[1]}[ ] `;
    view.dispatch({
      changes: { from: main.from, to: main.to, insert: nextPrefix },
      selection: { anchor: main.from + nextPrefix.length },
    });
    return true;
  }

  // 2. Ordered list: 1. item
  const orderedMatch = line.text.match(/^(\s*)(\d+)(\.\s+)(.*)$/);
  if (orderedMatch) {
    const prefixEnd =
      orderedMatch[1].length + orderedMatch[2].length + orderedMatch[3].length;
    if (main.from - line.from < prefixEnd) return false;
    if (orderedMatch[4].trim() === '' && textAfterCursor.trim() === '') {
      outdentOrClearEmptyListLine(view, line.from, line.to, line.text);
      applyOrderedListRenumber(view, line.number);
      return true;
    }
    const nextNum = parseInt(orderedMatch[2], 10) + 1;
    const nextPrefix = `\n${orderedMatch[1]}${nextNum}${orderedMatch[3]}`;
    view.dispatch({
      changes: { from: main.from, to: main.to, insert: nextPrefix },
      selection: { anchor: main.from + nextPrefix.length },
    });
    applyOrderedListRenumber(view, line.number + 1);
    return true;
  }

  // 3. Unordered list: - item / * item / + item
  const bulletMatch = line.text.match(/^(\s*[-*+]\s+)(.*)$/);
  if (bulletMatch) {
    const prefixEnd = bulletMatch[1].length;
    if (main.from - line.from < prefixEnd) return false;
    if (bulletMatch[2].trim() === '' && textAfterCursor.trim() === '') {
      outdentOrClearEmptyListLine(view, line.from, line.to, line.text);
      return true;
    }
    const nextPrefix = `\n${bulletMatch[1]}`;
    view.dispatch({
      changes: { from: main.from, to: main.to, insert: nextPrefix },
      selection: { anchor: main.from + nextPrefix.length },
    });
    return true;
  }

  // 4. Blockquote: > text
  const quoteMatch = line.text.match(/^(\s*>\s?)(.*)$/);
  if (quoteMatch) {
    const prefixEnd = quoteMatch[1].length;
    if (main.from - line.from < prefixEnd || textBeforeCursor.trim() === '') return false;
    if (quoteMatch[2].trim() === '' && textAfterCursor.trim() === '') {
      view.dispatch({
        changes: { from: line.from, to: line.to, insert: '' },
        selection: { anchor: line.from },
      });
      return true;
    }
    const nextPrefix = `\n${quoteMatch[1]}`;
    view.dispatch({
      changes: { from: main.from, to: main.to, insert: nextPrefix },
      selection: { anchor: main.from + nextPrefix.length },
    });
    return true;
  }

  return false;
}

function adjustMarkdownListIndent(view: EditorView, direction: 'indent' | 'outdent'): boolean {
  const { state } = view;
  const main = state.selection.main;
  const startLine = state.doc.lineAt(main.from);
  const endLine = state.doc.lineAt(main.to);

  if (isInsideFencedCodeBlock(state, startLine.number)) {
    return false;
  }

  const listRe = /^\s*(?:[-*+]\s+|\d+\.\s+)/;
  let hasListLine = false;
  for (let ln = startLine.number; ln <= endLine.number; ln++) {
    const text = state.doc.line(ln).text;
    if (text.trim() === '') continue;
    if (!listRe.test(text)) {
      return false;
    }
    hasListLine = true;
  }
  if (!hasListLine) return false;

  const changes: { from: number; to: number; insert: string }[] = [];
  for (let ln = startLine.number; ln <= endLine.number; ln++) {
    const line = state.doc.line(ln);
    if (line.text.trim() === '') continue;
    if (direction === 'indent') {
      changes.push({ from: line.from, to: line.from, insert: '  ' });
    } else if (line.text.startsWith('\t')) {
      changes.push({ from: line.from, to: line.from + 1, insert: '' });
    } else {
      const spaces = line.text.match(/^ {1,2}/);
      if (spaces) {
        changes.push({ from: line.from, to: line.from + spaces[0].length, insert: '' });
      }
    }
  }

  if (changes.length === 0) return true;
  const changeSet = state.changes(changes);
  view.dispatch({
    changes: changeSet,
    selection: {
      anchor: changeSet.mapPos(main.anchor, 1),
      head: changeSet.mapPos(main.head, 1),
    },
  });
  applyOrderedListRenumber(view, startLine.number);
  return true;
}

function toggleTaskCheckboxOnCurrentLine(view: EditorView): boolean {
  const { state } = view;
  const main = state.selection.main;
  const line = state.doc.lineAt(main.head);
  if (isInsideFencedCodeBlock(state, line.number)) {
    return false;
  }

  const taskMatch = line.text.match(/^(\s*[-*+]\s+)\[([ xX])\](\s+)/);
  if (taskMatch) {
    const markPos = line.from + taskMatch[1].length + 1;
    const nextMark = taskMatch[2] === ' ' ? 'x' : ' ';
    view.dispatch({
      changes: { from: markPos, to: markPos + 1, insert: nextMark },
    });
    return true;
  }

  const bulletMatch = line.text.match(/^(\s*[-*+]\s+)(.*)$/);
  if (bulletMatch) {
    const insertPos = line.from + bulletMatch[1].length;
    const changes = state.changes({ from: insertPos, to: insertPos, insert: '[ ] ' });
    view.dispatch({
      changes,
      selection: {
        anchor: changes.mapPos(main.anchor, 1),
        head: changes.mapPos(main.head, 1),
      },
    });
    return true;
  }

  return false;
}

interface DocStats {
  words: number;
  chars: number;
  lines: number;
}

function computeDocStats(text: string): DocStats {
  const chars = text.length;
  const lines = text ? text.split('\n').length : 1;
  const cjk = text.match(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0;
  const latin =
    text
      .replace(/[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]/g, ' ')
      .match(/[A-Za-z0-9_]+/g)?.length ?? 0;
  return { words: cjk + latin, chars, lines };
}

function maxWidthFor(width: EditorWidth, mode: EditorMode): string {
  if (width === 'full') return 'none';
  if (width === 'wide') return mode === 'source' ? '1140px' : '1020px';
  return mode === 'source' ? '960px' : '820px';
}

function buildEditorTheme(preset: ThemePreset, fontSize: EditorFontSize) {
  const { colors, syntax, polarity } = preset;

  const highlight = HighlightStyle.define([
    {
      tag: [t.heading, t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6],
      color: colors.text,
      fontWeight: '700',
    },
    {
      tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword],
      color: syntax.keyword,
    },
    { tag: [t.string, t.special(t.string)], color: syntax.string },
    { tag: [t.number, t.bool, t.null, t.atom], color: syntax.number },
    { tag: [t.comment, t.meta], color: syntax.comment, fontStyle: 'italic' },
    {
      tag: [t.function(t.variableName), t.function(t.propertyName), t.labelName],
      color: syntax.func,
    },
    { tag: [t.typeName, t.className, t.namespace], color: syntax.type },
    { tag: [t.variableName, t.propertyName, t.attributeName], color: colors.text },
    { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: syntax.operator },
    { tag: [t.link, t.url], color: colors.accent, textDecoration: 'underline' },
    { tag: t.emphasis, fontStyle: 'italic', color: colors.text },
    { tag: t.strong, fontWeight: '700', color: colors.text },
    { tag: t.strikethrough, textDecoration: 'line-through', color: colors.muted },
    { tag: t.monospace, color: syntax.monospace },
    { tag: t.quote, color: colors.muted, fontStyle: 'italic' },
    { tag: [t.processingInstruction, t.contentSeparator], color: syntax.comment },
  ]);

  const theme = EditorView.theme(
    {
      '&': {
        height: '100%',
        fontSize: `${fontSize / 16}rem`,
        backgroundColor: colors.bg,
        color: colors.text,
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '.cm-line': {
        padding: '1px 0',
      },
      '.cm-cursor': {
        borderLeftColor: colors.accent,
        borderLeftWidth: '2px',
      },
      '.cm-selectionBackground, ::selection': {
        backgroundColor: `${syntax.selection} !important`,
      },
      '.cm-gutters': {
        backgroundColor: colors.code,
        color: colors.muted,
        borderRight: `1px solid ${colors.border}`,
      },
      '.cm-activeLine': {
        backgroundColor: syntax.activeLine,
      },
      '.cm-activeLineGutter': {
        backgroundColor: colors.elevated,
        color: colors.accent,
        fontWeight: '600',
      },
      '.cm-placeholder': {
        color: colors.muted,
        opacity: '0.65',
      },
    },
    { dark: polarity === 'dark' }
  );

  return [theme, syntaxHighlighting(highlight, { fallback: true })];
}

function buildLayoutExtension(
  mode: EditorMode,
  width: EditorWidth,
  fontSize: EditorFontSize,
  lang: ResolvedLanguage,
  presetId: ThemePresetId,
  onOpenImage: (url: string, alt: string) => void,
  onLinkHover: (payload: LinkHoverPayload | null) => void,
  zenMode = false
) {
  const effectiveWidth: EditorWidth = zenMode && width === 'full' ? 'standard' : width;
  const maxWidth = maxWidthFor(effectiveWidth, mode);

  if (mode === 'source') {
    return [
      EditorView.theme({
        '.cm-scroller': {
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
          fontSize: `${Math.max(13, fontSize - 1) / 16}rem`,
          lineHeight: '1.65',
          overflow: 'auto',
          cursor: 'text',
          padding: '16px 0 35vh 0',
        },
        '.cm-content': {
          maxWidth,
          width: '100%',
          margin: zenMode ? '0 auto' : '0',
          padding: '0 24px 0 12px',
        },
        '.cm-gutters': {
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
          fontSize: '0.75rem',
          paddingRight: '4px',
          cursor: 'default',
        },
        '.cm-lineNumbers .cm-gutterElement': {
          padding: '0 10px 0 14px',
          minWidth: '42px',
        },
      }),
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      createFlashLineExtension(),
    ];
  }

  return [
    EditorView.theme({
      '.cm-scroller': {
        fontFamily:
          'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
        lineHeight: '1.75',
        overflow: 'auto',
        cursor: mode === 'reading' ? 'default' : 'text',
        padding: '24px 0 35vh 0',
      },
      '.cm-content': {
        maxWidth,
        width: '100%',
        margin: effectiveWidth === 'full' ? '0' : '0 auto',
        padding: '0 28px',
      },
    }),
    ...(mode === 'reading'
      ? [
          EditorState.readOnly.of(true),
          EditorView.editable.of(false),
          EditorView.editorAttributes.of({ class: 'oc-cm-reading' }),
        ]
      : []),
    createLivePreviewExtension({
      onOpenImage,
      onLinkHover,
      lang,
      presetId,
      readOnly: mode === 'reading',
    }),
  ];
}

export function NoteEditor({
  path,
  content,
  mtime,
  reloadNonce = 0,
  targetLine,
  onSave,
  onRenameActiveNote,
  onOpenImage,
  onOpenSidebar,
  sidebarCollapsed = false,
  onToggleDesktopSidebar,
}: NoteEditorProps) {
  const activePresetId = useAppStore((s) => s.activePresetId);
  const editorMode = useAppStore((s) => s.editorMode);
  const centerNoteImages = useAppStore((s) => s.centerNoteImages);
  const editorFontSize = useAppStore((s) => s.editorFontSize);
  const editorWidth = useAppStore((s) => s.editorWidth);
  const setEditorMode = useAppStore((s) => s.setEditorMode);
  const rightPanel = useAppStore((s) => s.rightPanel);
  const setRightPanel = useAppStore((s) => s.setRightPanel);
  const toggleRightPanel = useAppStore((s) => s.toggleRightPanel);
  const rightPanelWidth = useAppStore((s) => s.rightPanelWidth);
  const setRightPanelWidth = useAppStore((s) => s.setRightPanelWidth);
  const zenMode = useAppStore((s) => s.zenMode);
  const setZenMode = useAppStore((s) => s.setZenMode);
  const toggleZenMode = useAppStore((s) => s.toggleZenMode);
  const exportWatermark = useAppStore((s) => s.exportWatermark);
  const toggleExportWatermark = useAppStore((s) => s.toggleExportWatermark);
  const { messages, resolvedLanguage, t: fmt } = useI18n();

  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const modeCompartmentRef = useRef(new Compartment());
  const themeCompartmentRef = useRef(new Compartment());
  const localeCompartmentRef = useRef(new Compartment());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const ignoreScrollUntilRef = useRef(0);
  const createEditorStateRef = useRef<((doc: string) => EditorState) | null>(null);
  const prevReloadNonceRef = useRef(reloadNonce);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDraggingMedia, setIsDraggingMedia] = useState(false);
  const [stats, setStats] = useState<DocStats>(() => computeDocStats(content));
  const [docText, setDocText] = useState(content);
  const [activeLine, setActiveLine] = useState(1);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });
  const [scrollProgress, setScrollProgress] = useState(0);
  const [activeTable, setActiveTable] = useState<ActiveTableInfo | null>(null);
  const [linkPopover, setLinkPopover] = useState<LinkHoverPayload | null>(null);
  const [bubbleToolbar, setBubbleToolbar] = useState<{
    x: number;
    y: number;
    openBelow: boolean;
  } | null>(null);
  const [copiedLinkUrl, setCopiedLinkUrl] = useState(false);
  const linkPopoverTimerRef = useRef<number | null>(null);
  const forcePlainPasteRef = useRef(false);
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'png' | 'pdf' | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const [isRenamingTitle, setIsRenamingTitle] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameSubmitting, setRenameSubmitting] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    hasSelection: boolean;
    clickedImage?: {
      src: string;
      alt: string;
      rawUrl: string;
      from?: number;
      to?: number;
    };
  } | null>(null);

  const headings = useMemo(() => extractHeadings(docText), [docText]);

  const slashMenuRef = useRef<SlashMenuState | null>(null);
  slashMenuRef.current = slashMenu;

  const filteredSlashItems = useMemo(
    () => (slashMenu ? filterSlashCommands(slashMenu.query, resolvedLanguage) : []),
    [slashMenu?.query, Boolean(slashMenu), resolvedLanguage]
  );
  const filteredSlashItemsRef = useRef<SlashCommandItem[]>([]);
  filteredSlashItemsRef.current = filteredSlashItems;

  const currentPathRef = useRef(path);
  const lastSavedContentRef = useRef(content);
  const dirtyContentRef = useRef<string | null>(null);
  const isResettingDocRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const onSaveRef = useRef(onSave);
  const onOpenImageRef = useRef(onOpenImage);

  onSaveRef.current = onSave;
  onOpenImageRef.current = onOpenImage;

  const handleLinkHover = (payload: LinkHoverPayload | null) => {
    if (linkPopoverTimerRef.current !== null) {
      window.clearTimeout(linkPopoverTimerRef.current);
      linkPopoverTimerRef.current = null;
    }
    if (payload) {
      setCopiedLinkUrl(false);
      setLinkPopover(payload);
    } else {
      linkPopoverTimerRef.current = window.setTimeout(() => {
        setLinkPopover(null);
      setBubbleToolbar(null);
        linkPopoverTimerRef.current = null;
      }, 180);
    }
  };
  const handleLinkHoverRef = useRef(handleLinkHover);
  handleLinkHoverRef.current = handleLinkHover;

  const closeSlashMenu = () => {
    slashMenuRef.current = null;
    setSlashMenu(null);
  };

  const toggleEditorMode = () => {
    const cur = useAppStore.getState().editorMode;
    const next: EditorMode =
      cur === 'reading' ? 'live' : cur === 'live' ? 'source' : 'reading';
    setEditorMode(next);
  };

  const flushSave = async (targetPath: string, nextContent: string) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (nextContent === lastSavedContentRef.current && targetPath === currentPathRef.current) {
      dirtyContentRef.current = null;
      setSaveStatus('saved');
      return;
    }
    setSaveStatus('saving');
    try {
      await onSaveRef.current(targetPath, nextContent);
      if (targetPath === currentPathRef.current) {
        lastSavedContentRef.current = nextContent;
        if (dirtyContentRef.current === nextContent) {
          dirtyContentRef.current = null;
        }
        setSaveStatus(dirtyContentRef.current === null ? 'saved' : 'dirty');
      }
    } catch {
      if (targetPath === currentPathRef.current) {
        setSaveStatus('error');
      }
    }
  };

  const insertMediaFiles = async (files: File[]) => {
    const mediaFiles = files.filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
    );
    if (mediaFiles.length === 0 || !viewRef.current) return;

    setUploading(true);
    setUploadError(null);
    try {
      const snippets: string[] = [];
      for (const file of mediaFiles) {
        const res = await uploadAsset(file);
        if (res.kind === 'video') {
          snippets.push(`<video src="${res.url}" controls></video>`);
        } else {
          const safeAlt = res.origName.replace(/[[\]]/g, '');
          snippets.push(`![${safeAlt}](${res.url})`);
        }
      }
      const view = viewRef.current;
      if (view && snippets.length > 0) {
        const insertText = `\n${snippets.join('\n')}\n`;
        const { from, to } = view.state.selection.main;
        view.dispatch({
          changes: { from, to, insert: insertText },
          selection: { anchor: from + insertText.length },
        });
        view.focus();
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : messages.editor.uploadFailed);
    } finally {
      setUploading(false);
    }
  };

  const openMediaPicker = (kind: 'all' | 'image' | 'video') => {
    if (isDesktopApp()) {
      setUploading(true);
      setUploadError(null);
      void pickAndUploadMedia(kind)
        .then((assets) => {
          if (!assets || assets.length === 0) return;
          const snippets = assets.map((res) =>
            res.kind === 'video'
              ? `<video src="${res.url}" controls></video>`
              : `![${res.origName.replace(/[[\]]/g, '')}](${res.url})`
          );
          const view = viewRef.current;
          if (view && snippets.length > 0) {
            const insertText = `\n${snippets.join('\n')}\n`;
            const { from, to } = view.state.selection.main;
            view.dispatch({
              changes: { from, to, insert: insertText },
              selection: { anchor: from + insertText.length },
            });
            view.focus();
          }
        })
        .catch((err) => {
          setUploadError(err instanceof Error ? err.message : messages.editor.uploadFailed);
        })
        .finally(() => {
          setUploading(false);
        });
      return;
    }

    if (kind === 'image') imageInputRef.current?.click();
    else if (kind === 'video') videoInputRef.current?.click();
    else fileInputRef.current?.click();
  };

  const executeSlashCommand = (item: SlashCommandItem) => {
    const view = viewRef.current;
    const menu = slashMenuRef.current;
    if (!view || !menu) return;

    const { from, to } = menu;
    closeSlashMenu();

    if (item.action === 'upload-image') {
      view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from } });
      openMediaPicker('image');
      return;
    }

    if (item.action === 'upload-video') {
      view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from } });
      openMediaPicker('video');
      return;
    }

    if (item.action === 'date') {
      const dateStr = formatLocalDate();
      view.dispatch({
        changes: { from, to, insert: dateStr },
        selection: { anchor: from + dateStr.length },
      });
      view.focus();
      return;
    }

    if (item.action === 'snippet' && item.value !== undefined) {
      const offset = item.cursorOffset ?? item.value.length;
      view.dispatch({
        changes: { from, to, insert: item.value },
        selection: { anchor: from + offset },
      });
      view.focus();
      return;
    }

    if (item.action === 'line-prefix' && item.value !== undefined) {
      const prefix = item.value;
      const line = view.state.doc.lineAt(from);
      const beforeText = view.state.sliceDoc(line.from, from);
      if (beforeText.trim() === '') {
        view.dispatch({
          changes: { from, to, insert: prefix },
          selection: { anchor: from + prefix.length },
        });
      } else {
        view.dispatch({
          changes: [
            { from: line.from, to: line.from, insert: prefix },
            { from, to, insert: '' },
          ],
          selection: { anchor: from + prefix.length },
        });
      }
      view.focus();
    }
  };

  const executeSlashCommandRef = useRef(executeSlashCommand);
  executeSlashCommandRef.current = executeSlashCommand;

  // Formatting helper: smartly wraps or unwraps inline markers (**, *, `)
  const toggleInlineMarker = (view: EditorView, marker: string, emptyFallback?: string) => {
    const len = marker.length;
    const { from, to } = view.state.selection.main;
    const docLen = view.state.doc.length;

    if (from < to) {
      const selected = view.state.sliceDoc(from, to);
      // Case 1: selection itself includes the markers on both ends
      if (
        selected.length >= len * 2 &&
        selected.startsWith(marker) &&
        selected.endsWith(marker)
      ) {
        const inner = selected.slice(len, selected.length - len);
        view.dispatch({
          changes: { from, to, insert: inner },
          selection: { anchor: from, head: from + inner.length },
        });
        view.focus();
        return;
      }
      // Case 2: markers sit immediately outside the selection
      if (from >= len && to + len <= docLen) {
        const before = view.state.sliceDoc(from - len, from);
        const after = view.state.sliceDoc(to, to + len);
        if (before === marker && after === marker) {
          view.dispatch({
            changes: [
              { from: from - len, to: from, insert: '' },
              { from: to, to: to + len, insert: '' },
            ],
            selection: { anchor: from - len, head: to - len },
          });
          view.focus();
          return;
        }
      }
      // Case 3: wrap selection and keep inner text selected
      view.dispatch({
        changes: { from, to, insert: `${marker}${selected}${marker}` },
        selection: { anchor: from + len, head: to + len },
      });
      view.focus();
      return;
    }

    // Collapsed cursor
    const inner = emptyFallback ?? '';
    view.dispatch({
      changes: { from, to, insert: `${marker}${inner}${marker}` },
      selection: { anchor: from + len, head: from + len + inner.length },
    });
    view.focus();
  };

  const prefixCurrentLine = (prefix: string) => {
    const view = viewRef.current;
    if (!view) return;
    const { from } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    if (line.text.startsWith(prefix)) {
      view.dispatch({
        changes: { from: line.from, to: line.from + prefix.length, insert: '' },
      });
    } else {
      view.dispatch({
        changes: { from: line.from, to: line.from, insert: prefix },
      });
    }
    view.focus();
  };

  const insertSnippet = (snippet: string, cursorOffset = snippet.length) => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: snippet },
      selection: { anchor: from + cursorOffset },
    });
    view.focus();
  };

  const replaceLinePrefix = (prefix: string) => {
    const view = viewRef.current;
    if (!view) return;
    const { from } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    const existingMatch = line.text.match(/^(#{1,6}\s+|-\s+\[[ xX]\]\s+|[-*+]\s+|\d+\.\s+|>\s?)/);
    const existingLen = existingMatch ? existingMatch[0].length : 0;
    const same = existingMatch?.[0] === prefix;
    view.dispatch({
      changes: {
        from: line.from,
        to: line.from + existingLen,
        insert: same ? '' : prefix,
      },
    });
    view.focus();
  };

  const clearSelectionFormatting = (view: EditorView) => {
    const { from, to } = view.state.selection.main;
    if (from >= to) return;
    const selected = view.state.sliceDoc(from, to);
    const stripped = selected
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/==([^=\n]+)==/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/(?<!\*)\*([^*\s][^*]*?)\*(?!\*)/g, '$1')
      .replace(/(?<!_)_([^_\s][^_]*?)_(?!_)/g, '$1');
    if (stripped === selected) return;
    view.dispatch({
      changes: { from, to, insert: stripped },
      selection: { anchor: from, head: from + stripped.length },
    });
    view.focus();
  };

  const wrapAsLink = (view: EditorView) => {
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    if (selected) {
      const insert = `[${selected}](https://)`;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + selected.length + 3, head: from + insert.length - 1 },
      });
    } else {
      const insert = '[](https://)';
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + 1 },
      });
    }
    view.focus();
  };

  const handleEditorContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.shiftKey) return; // Allow Shift + Right-Click to open native browser menu
    const view = viewRef.current;
    if (!view) return;
    e.preventDefault();
    e.stopPropagation();
    closeSlashMenu();

    const targetEl = e.target as HTMLElement | null;
    const wrapEl = targetEl?.closest('.oc-cm-image-wrap') as HTMLElement | null;
    const imgEl =
      (targetEl?.closest('.oc-cm-image') as HTMLImageElement | null) ||
      (wrapEl?.querySelector('.oc-cm-image') as HTMLImageElement | null);
    const clickedImage = imgEl
      ? (() => {
          const fromRaw = wrapEl?.dataset.nodeFrom;
          const toRaw = wrapEl?.dataset.nodeTo;
          const from = fromRaw !== undefined ? Number(fromRaw) : NaN;
          const to = toRaw !== undefined ? Number(toRaw) : NaN;
          return {
            src: imgEl.currentSrc || imgEl.src,
            alt: imgEl.alt || '',
            rawUrl: wrapEl?.dataset.rawUrl || imgEl.getAttribute('src') || imgEl.src,
            from: Number.isFinite(from) ? from : undefined,
            to: Number.isFinite(to) ? to : undefined,
          };
        })()
      : undefined;

    const main = view.state.selection.main;
    const hitPos = view.posAtCoords({ x: e.clientX, y: e.clientY });
    let hasSelection = !main.empty;

    if (hitPos !== null) {
      const insideSelection = !main.empty && hitPos >= main.from && hitPos <= main.to;
      if (!insideSelection && !clickedImage) {
        view.dispatch({ selection: { anchor: hitPos } });
        hasSelection = false;
      }
    }

    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      hasSelection,
      clickedImage,
    });
  };

  const editorContextEntries = useMemo<ContextMenuEntry[]>(() => {
    if (!contextMenu) return [];
    const cm = messages.contextMenu;
    const view = viewRef.current;
    const hasSel = contextMenu.hasSelection;

    const items: ContextMenuEntry[] = [];

    const copyImageToClipboard = async (src: string, markdown: string) => {
      try {
        if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
          const resp = await fetch(src);
          const origBlob = await resp.blob();
          // Convert to PNG via canvas for widest OS clipboard compatibility (WeChat, Word, Paint, etc.)
          let pngBlob: Blob = origBlob;
          if (origBlob.type !== 'image/png') {
            pngBlob = await new Promise<Blob>((resolve, reject) => {
              const url = URL.createObjectURL(origBlob);
              const image = new Image();
              image.crossOrigin = 'anonymous';
              image.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = image.naturalWidth || image.width;
                canvas.height = image.naturalHeight || image.height;
                const ctx = canvas.getContext('2d');
                if (!ctx) {
                  URL.revokeObjectURL(url);
                  reject(new Error('no canvas context'));
                  return;
                }
                ctx.drawImage(image, 0, 0);
                URL.revokeObjectURL(url);
                canvas.toBlob((b) => {
                  if (b) resolve(b);
                  else reject(new Error('toBlob failed'));
                }, 'image/png');
              };
              image.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('image load failed'));
              };
              image.src = url;
            });
          }
          await navigator.clipboard.write([
            new ClipboardItem({
              'image/png': pngBlob,
              'text/plain': new Blob([markdown], { type: 'text/plain' }),
            }),
          ]);
          return;
        }
      } catch {
        // Fallback to copying Markdown text
      }
      await navigator.clipboard?.writeText(markdown).catch(() => undefined);
    };

    const getImageMarkdown = (img: NonNullable<typeof contextMenu.clickedImage>) => {
      if (
        view &&
        img.from !== undefined &&
        img.to !== undefined &&
        img.from >= 0 &&
        img.to <= view.state.doc.length &&
        img.to > img.from
      ) {
        return view.state.sliceDoc(img.from, img.to);
      }
      return `![${img.alt}](${img.rawUrl})`;
    };

    const saveImageLocally = async (src: string, alt: string) => {
      try {
        const resp = await fetch(src);
        const blob = await resp.blob();
        const ext = blob.type.split('/')[1]?.split('+')[0]?.replace('jpeg', 'jpg') || 'png';
        const baseName = (alt || 'image').replace(/[\\/:*?"<>|]+/g, '_').replace(/\.[a-z0-9]{2,5}$/i, '');
        await saveBlobFile(blob, `${baseName || 'image'}.${ext}`, `Image (*.${ext})`, `*.${ext}`);
      } catch {
        void openExternalUrl(src);
      }
    };

    // Dedicated, clean context menu when right-clicking an image
    if (contextMenu.clickedImage) {
      const img = contextMenu.clickedImage;
      const assetMatch = img.rawUrl.match(/\/api\/assets\/([a-f0-9]{16,128})/i);
      const imageItems: ContextMenuEntry[] = [
        {
          id: 'img-view-original',
          label: cm.viewOriginalImage,
          icon: Maximize2,
          onSelect: () => onOpenImageRef.current(img.src, img.alt),
        },
        { type: 'separator', id: 'img-sep-1' },
        {
          id: 'img-copy',
          label: cm.copyImage,
          icon: Copy,
          onSelect: () => {
            void copyImageToClipboard(img.src, getImageMarkdown(img));
            view?.focus();
          },
        },
        {
          id: 'img-copy-md',
          label: cm.copyImageMarkdown,
          icon: Code,
          onSelect: () => {
            void navigator.clipboard?.writeText(getImageMarkdown(img)).catch(() => undefined);
            view?.focus();
          },
        },
        {
          id: 'img-save-as',
          label: cm.saveImageAs,
          icon: Download,
          onSelect: () => void saveImageLocally(img.src, img.alt),
        },
      ];
      if (isDesktopApp() && assetMatch) {
        const assetHash = assetMatch[1];
        imageItems.push({
          id: 'img-reveal',
          label: cm.revealInExplorer,
          icon: ExternalLink,
          onSelect: () => void revealInFileExplorer('asset', assetHash).catch(() => undefined),
        });
      }
      if (editorMode !== 'reading' && view && img.from !== undefined) {
        imageItems.push(
          { type: 'separator', id: 'img-sep-2' },
          {
            id: 'img-edit-source',
            label: cm.editImageSource,
            icon: Pencil,
            onSelect: () => {
              view.dispatch({ selection: { anchor: img.from! } });
              view.focus();
            },
          },
          {
            id: 'img-delete',
            label: cm.deleteImage,
            icon: Trash2,
            danger: true,
            onSelect: () => {
              if (
                img.from !== undefined &&
                img.to !== undefined &&
                img.from >= 0 &&
                img.to <= view.state.doc.length &&
                img.to > img.from
              ) {
                let delFrom = img.from;
                let delTo = img.to;
                const line = view.state.doc.lineAt(delFrom);
                if (line.from === delFrom && line.to === delTo && delTo < view.state.doc.length) {
                  delTo += 1;
                }
                view.dispatch({
                  changes: { from: delFrom, to: delTo, insert: '' },
                  selection: { anchor: delFrom },
                });
              }
              view.focus();
            },
          }
        );
      }
      return imageItems;
    }

    items.push(
      {
        id: 'cut',
        label: cm.cut,
        icon: Scissors,
        shortcut: 'Ctrl+X',
        disabled: !hasSel,
        onSelect: () => {
          if (!view) return;
          const { from, to } = view.state.selection.main;
          if (from >= to) return;
          const text = view.state.sliceDoc(from, to);
          void navigator.clipboard?.writeText(text).catch(() => undefined);
          view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from } });
          view.focus();
        },
      },
      {
        id: 'copy',
        label: cm.copy,
        icon: Copy,
        shortcut: 'Ctrl+C',
        disabled: !hasSel,
        onSelect: () => {
          if (!view) return;
          const { from, to } = view.state.selection.main;
          if (from >= to) return;
          const text = view.state.sliceDoc(from, to);
          void navigator.clipboard?.writeText(text).catch(() => undefined);
          view.focus();
        },
      },
      {
        id: 'paste',
        label: cm.paste,
        icon: ClipboardPaste,
        shortcut: 'Ctrl+V',
        onSelect: () => {
          if (!view) return;
          void (async () => {
            // 1. Try Web Async Clipboard API for images/videos first (isolated try so denial falls through)
            if (navigator.clipboard?.read) {
              try {
                const clipItems = await navigator.clipboard.read();
                const files: File[] = [];
                for (const ci of clipItems) {
                  for (const type of ci.types) {
                    if (type.startsWith('image/') || type.startsWith('video/')) {
                      const blob = await ci.getType(type);
                      const ext = type.split('/')[1]?.split('+')[0] || 'png';
                      files.push(new File([blob], `pasted.${ext}`, { type }));
                    }
                  }
                }
                if (files.length > 0) {
                  await insertMediaFiles(files);
                  return;
                }
              } catch {
                // Fall through to text clipboard APIs
              }
            }

            // 2. Try browser readText(), then native Wails desktop clipboard fallback
            let text: string | null = null;
            if (navigator.clipboard?.readText) {
              try {
                text = await navigator.clipboard.readText();
              } catch {
                text = null;
              }
            }
            if (text === null) {
              text = await readDesktopClipboardText();
            }

            if (text !== null) {
              if (text.length > 0) {
                const { from, to } = view.state.selection.main;
                view.dispatch({
                  changes: { from, to, insert: text },
                  selection: { anchor: from + text.length },
                });
              }
              view.focus();
            } else {
              setUploadError(cm.pasteUnavailable);
            }
          })();
        },
      },
      {
        id: 'select-all',
        label: cm.selectAll,
        icon: TextSelect,
        shortcut: 'Ctrl+A',
        onSelect: () => {
          if (!view) return;
          view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
          view.focus();
        },
      },
      { type: 'separator', id: 'sep-1' },
      {
        id: 'format',
        label: cm.format,
        icon: Type,
        submenu: [
          {
            id: 'fmt-bold',
            label: cm.bold,
            icon: Bold,
            shortcut: 'Ctrl+B',
            onSelect: () =>
              view && toggleInlineMarker(view, '**', messages.editor.toolbarBoldFallback),
          },
          {
            id: 'fmt-italic',
            label: cm.italic,
            icon: Italic,
            shortcut: 'Ctrl+I',
            onSelect: () =>
              view && toggleInlineMarker(view, '*', messages.editor.toolbarItalicFallback),
          },
          {
            id: 'fmt-code',
            label: cm.inlineCode,
            icon: Code,
            shortcut: 'Ctrl+E',
            onSelect: () => view && toggleInlineMarker(view, '`', 'code'),
          },
          {
            id: 'fmt-strike',
            label: cm.strikethrough,
            icon: Strikethrough,
            shortcut: 'Ctrl+Shift+X',
            onSelect: () => view && toggleInlineMarker(view, '~~'),
          },
          {
            id: 'fmt-highlight',
            label: cm.highlight,
            icon: Highlighter,
            shortcut: 'Ctrl+Shift+H',
            onSelect: () => view && toggleInlineMarker(view, '=='),
          },
          {
            id: 'fmt-link',
            label: cm.link,
            icon: Link2,
            shortcut: 'Ctrl+Shift+K',
            onSelect: () => view && wrapAsLink(view),
          },
          { type: 'separator', id: 'sep-fmt' },
          {
            id: 'fmt-clear',
            label: cm.clearFormat,
            icon: RemoveFormatting,
            disabled: !hasSel,
            onSelect: () => view && clearSelectionFormatting(view),
          },
        ],
      },
      {
        id: 'paragraph',
        label: cm.paragraph,
        icon: Pilcrow,
        submenu: [
          { id: 'p-h1', label: cm.h1, icon: Heading1, onSelect: () => replaceLinePrefix('# ') },
          { id: 'p-h2', label: cm.h2, icon: Heading2, onSelect: () => replaceLinePrefix('## ') },
          { id: 'p-h3', label: cm.h3, icon: Heading3, onSelect: () => replaceLinePrefix('### ') },
          { type: 'separator', id: 'sep-p' },
          { id: 'p-ul', label: cm.bulletList, icon: List, onSelect: () => replaceLinePrefix('- ') },
          {
            id: 'p-ol',
            label: cm.orderedList,
            icon: ListOrdered,
            onSelect: () => replaceLinePrefix('1. '),
          },
          {
            id: 'p-task',
            label: cm.taskList,
            icon: CheckSquare,
            onSelect: () => replaceLinePrefix('- [ ] '),
          },
          {
            id: 'p-quote',
            label: cm.blockquote,
            icon: Quote,
            onSelect: () => replaceLinePrefix('> '),
          },
        ],
      },
      {
        id: 'insert',
        label: cm.insert,
        icon: PlusSquare,
        submenu: [
          {
            id: 'ins-image',
            label: cm.uploadImage,
            icon: ImagePlus,
            onSelect: () => openMediaPicker('image'),
          },
          {
            id: 'ins-video',
            label: cm.uploadVideo,
            icon: Film,
            onSelect: () => openMediaPicker('video'),
          },
          { type: 'separator', id: 'sep-ins' },
          {
            id: 'ins-code',
            label: cm.codeBlock,
            icon: SquareCode,
            onSelect: () => insertSnippet('\n```\n\n```\n', 5),
          },
          {
            id: 'ins-mermaid',
            label: cm.mermaid,
            icon: GitBranch,
            onSelect: () => insertSnippet(`\n${messages.slash.mermaidSnippet}\n`),
          },
          {
            id: 'ins-table',
            label: cm.table,
            icon: Table2,
            onSelect: () => insertSnippet(messages.editor.tableSnippet),
          },
          {
            id: 'ins-hr',
            label: cm.divider,
            icon: Minus,
            onSelect: () => insertSnippet('\n---\n'),
          },
          {
            id: 'ins-date',
            label: cm.todayDate,
            icon: CalendarDays,
            onSelect: () => insertSnippet(formatLocalDate()),
          },
        ],
      },
      { type: 'separator', id: 'sep-2' },
      {
        id: 'find-replace',
        label: cm.findReplace,
        icon: Search,
        shortcut: 'Ctrl+F',
        onSelect: () => {
          if (!view) return;
          openSearchPanel(view);
        },
      },
      {
        id: 'toggle-mode',
        label:
          editorMode === 'reading'
            ? cm.switchToLive
            : editorMode === 'live'
              ? cm.switchToSource
              : cm.switchToReading,
        icon: editorMode === 'reading' ? Eye : editorMode === 'live' ? Code2 : BookOpen,
        shortcut: 'Ctrl+Shift+M',
        onSelect: toggleEditorMode,
      },
      { type: 'separator', id: 'sep-3' },
      {
        id: 'copy-all',
        label: cm.copyAll,
        icon: Copy,
        onSelect: () => void handleCopyAll(),
      },
      {
        id: 'export-md',
        label: cm.exportMd,
        icon: Download,
        onSelect: () => handleExportMd(),
      },
      {
        id: 'export-png',
        label: cm.exportLongPng,
        icon: ImageIcon,
        onSelect: () => void handleExportLongPng(),
      },
      {
        id: 'export-pdf',
        label: cm.exportPdf,
        icon: FileDown,
        onSelect: () => void handleExportPdf(),
      },
      {
        id: 'save-now',
        label: cm.saveNow,
        icon: Save,
        shortcut: 'Ctrl+S',
        onSelect: () => {
          if (view) {
            void flushSave(currentPathRef.current, view.state.doc.toString());
          }
        },
      }
    );

    return items;
  }, [contextMenu, messages, editorMode]);

  // Global Ctrl+Shift+M toggles mode; F11 toggles Zen Mode; Escape closes Zen Mode / right panel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        !e.altKey &&
        (e.code === 'KeyM' || e.key.toLowerCase() === 'm')
      ) {
        e.preventDefault();
        toggleEditorMode();
      } else if (e.key === 'F11' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        useAppStore.getState().toggleZenMode();
      } else if (e.key === 'Escape' && !slashMenuRef.current) {
        if (useAppStore.getState().zenMode) {
          useAppStore.getState().setZenMode(false);
        } else if (useAppStore.getState().rightPanel !== 'none') {
          setRightPanel('none');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setRightPanel]);

  // Dismiss export dropdown on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [exportMenuOpen]);

  // Dismiss slash menu on outside mousedown
  useEffect(() => {
    if (!slashMenu) return;
    const onMouseDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('[data-slash-menu="true"]')) {
        closeSlashMenu();
      }
    };
    window.addEventListener('mousedown', onMouseDown);
    return () => window.removeEventListener('mousedown', onMouseDown);
  }, [Boolean(slashMenu)]);

  // Initialize CodeMirror 6 once
  useEffect(() => {
    if (!hostRef.current) return;

    const handleDocChange = (nextDoc: string) => {
      dirtyContentRef.current = nextDoc;
      setSaveStatus('dirty');
      setStats(computeDocStats(nextDoc));
      setDocText(nextDoc);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      const savePath = currentPathRef.current;
      debounceTimerRef.current = window.setTimeout(() => {
        void flushSave(savePath, nextDoc);
      }, 500);
    };

    const syncSlashMenu = (view: EditorView) => {
      const trigger = detectSlashTrigger(view.state);
      if (!trigger) {
        if (slashMenuRef.current) {
          closeSlashMenu();
        }
        return;
      }

      const coords = view.coordsAtPos(trigger.from);
      if (!coords) {
        closeSlashMenu();
        return;
      }

      const estimatedHeight = 320;
      const openAbove =
        coords.bottom + estimatedHeight > window.innerHeight && coords.top > estimatedHeight;
      const prev = slashMenuRef.current;
      const nextIndex = prev && prev.query === trigger.query ? prev.selectedIndex : 0;

      const nextState: SlashMenuState = {
        from: trigger.from,
        to: trigger.to,
        query: trigger.query,
        x: coords.left,
        y: openAbove ? coords.top : coords.bottom,
        openAbove,
        selectedIndex: nextIndex,
      };
      slashMenuRef.current = nextState;
      setSlashMenu(nextState);
    };

    const buildState = (doc: string) => {
      const store = useAppStore.getState();
      return EditorState.create({
        doc,
        extensions: [
          history(),
          closeBrackets(),
          search({ top: true }),
          highlightSelectionMatches(),
          EditorView.lineWrapping,
          markdown({
            base: markdownLanguage,
            codeLanguages: curatedCodeLanguages,
            addKeymap: false,
          }),
          themeCompartmentRef.current.of(
            buildEditorTheme(getThemePreset(store.activePresetId), store.editorFontSize)
          ),
          localeCompartmentRef.current.of([
            placeholder(getMessages(store.resolvedLanguage).editor.placeholder),
            EditorState.phrases.of(getMessages(store.resolvedLanguage).editor.cmPhrases),
          ]),
          modeCompartmentRef.current.of(
            buildLayoutExtension(
              store.editorMode,
              store.editorWidth,
              store.editorFontSize,
              store.resolvedLanguage,
              store.activePresetId,
              (url, alt) => onOpenImageRef.current(url, alt),
              (payload) => handleLinkHoverRef.current(payload),
              store.zenMode
            )
          ),
          Prec.highest(
            keymap.of([
              {
                key: 'ArrowDown',
                run: () => {
                  const menu = slashMenuRef.current;
                  const list = filteredSlashItemsRef.current;
                  if (!menu || list.length === 0) return false;
                  const nextIdx = (menu.selectedIndex + 1) % list.length;
                  const updated = { ...menu, selectedIndex: nextIdx };
                  slashMenuRef.current = updated;
                  setSlashMenu(updated);
                  return true;
                },
              },
              {
                key: 'ArrowUp',
                run: () => {
                  const menu = slashMenuRef.current;
                  const list = filteredSlashItemsRef.current;
                  if (!menu || list.length === 0) return false;
                  const nextIdx = (menu.selectedIndex - 1 + list.length) % list.length;
                  const updated = { ...menu, selectedIndex: nextIdx };
                  slashMenuRef.current = updated;
                  setSlashMenu(updated);
                  return true;
                },
              },
              {
                key: 'Enter',
                run: () => {
                  const menu = slashMenuRef.current;
                  const list = filteredSlashItemsRef.current;
                  if (!menu || list.length === 0) return false;
                  const picked = list[menu.selectedIndex] ?? list[0];
                  executeSlashCommandRef.current(picked);
                  return true;
                },
              },
              {
                key: 'Tab',
                run: () => {
                  const menu = slashMenuRef.current;
                  const list = filteredSlashItemsRef.current;
                  if (!menu || list.length === 0) return false;
                  const picked = list[menu.selectedIndex] ?? list[0];
                  executeSlashCommandRef.current(picked);
                  return true;
                },
              },
              {
                key: 'Escape',
                run: () => {
                  if (!slashMenuRef.current) return false;
                  closeSlashMenu();
                  return true;
                },
              },
            ])
          ),
          keymap.of([
            {
              key: 'Mod-s',
              run: (view) => {
                void flushSave(currentPathRef.current, view.state.doc.toString());
                return true;
              },
            },
            {
              key: 'Mod-b',
              run: (view) => {
                toggleInlineMarker(view, '**');
                return true;
              },
            },
            {
              key: 'Mod-e',
              run: (view) => {
                toggleInlineMarker(view, '`');
                return true;
              },
            },
            {
              key: 'Mod-i',
              run: (view) => {
                toggleInlineMarker(view, '*');
                return true;
              },
            },
            {
              key: 'Mod-Shift-x',
              run: (view) => {
                toggleInlineMarker(view, '~~');
                return true;
              },
            },
            {
              key: 'Mod-Shift-h',
              run: (view) => {
                toggleInlineMarker(view, '==');
                return true;
              },
            },
            {
              key: 'Mod-Shift-k',
              run: (view) => {
                wrapAsLink(view);
                return true;
              },
            },
            {
              key: 'Mod-Shift-v',
              run: (view) => {
                if (view.state.readOnly) return false;
                void (async () => {
                  let plain: string | null = null;
                  if (navigator.clipboard?.readText) {
                    try {
                      plain = await navigator.clipboard.readText();
                    } catch {
                      plain = null;
                    }
                  }
                  if (plain === null) {
                    plain = await readDesktopClipboardText();
                  }
                  if (!plain) return;
                  const { from, to } = view.state.selection.main;
                  view.dispatch({
                    changes: { from, to, insert: plain },
                    selection: { anchor: from + plain.length },
                  });
                })();
                return true;
              },
            },
            {
              key: 'Mod-Enter',
              run: toggleTaskCheckboxOnCurrentLine,
            },
            {
              key: 'Enter',
              run: continueMarkdownListOnEnter,
            },
            {
              key: 'Tab',
              run: (view) =>
                navigateTableCell(view, 'next') || adjustMarkdownListIndent(view, 'indent'),
            },
            {
              key: 'Shift-Tab',
              run: (view) =>
                navigateTableCell(view, 'prev') || adjustMarkdownListIndent(view, 'outdent'),
            },
            {
              key: 'Backspace',
              run: deleteMarkupBackward,
            },
            indentWithTab,
            ...foldKeymap,
            ...closeBracketsKeymap,
            ...searchKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.inputHandler.of((view, from, to, text) => {
            if (from >= to || view.state.readOnly || !MARKDOWN_WRAP_CHARS.has(text)) {
              return false;
            }
            const startLine = view.state.doc.lineAt(from);
            if (isInsideFencedCodeBlock(view.state, startLine.number)) {
              return false;
            }
            const selected = view.state.sliceDoc(from, to);
            view.dispatch({
              changes: { from, to, insert: `${text}${selected}${text}` },
              selection: { anchor: from + 1, head: to + 1 },
            });
            return true;
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !isResettingDocRef.current) {
              handleDocChange(update.state.doc.toString());
            }
            if (update.selectionSet || update.docChanged) {
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              if (update.selectionSet) {
                setActiveLine(line.number);
              }
              setCursorPos({ line: line.number, col: head - line.from + 1 });
              setActiveTable(
                update.state.readOnly ? null : findTableAtCursor(update.state)
              );

              // Update selection Bubble Toolbar position (zoom-aware)
              const main = update.state.selection.main;
              if (
                !update.state.readOnly &&
                !main.empty &&
                !slashMenuRef.current &&
                !isInsideFencedCodeBlock(update.state, line.number) &&
                update.state.sliceDoc(main.from, main.to).trim() !== ''
              ) {
                const fromCoords = update.view.coordsAtPos(main.from);
                const toCoords = update.view.coordsAtPos(main.to);
                if (fromCoords && toCoords) {
                  const z = getEffectiveUiZoom();
                  const vw = window.innerWidth / z;
                  const midX = ((fromCoords.left + toCoords.right) / 2) / z;
                  const topY = Math.min(fromCoords.top, toCoords.top) / z;
                  const bottomY = Math.max(fromCoords.bottom, toCoords.bottom) / z;
                  const openBelow = topY < 76;
                  setBubbleToolbar({
                    x: Math.min(Math.max(130, midX), vw - 130),
                    y: openBelow ? bottomY + 8 : topY - 40,
                    openBelow,
                  });
                } else {
                  setBubbleToolbar(null);
                }
              } else {
                setBubbleToolbar(null);
              }
            }
            if (update.docChanged || update.selectionSet) {
              syncSlashMenu(update.view);
            }
          }),
          EditorView.domEventHandlers({
            paste(event, view) {
              const items = Array.from(event.clipboardData?.items ?? []);
              const files: File[] = [];
              for (const item of items) {
                if (item.kind === 'file') {
                  const file = item.getAsFile();
                  if (file && (file.type.startsWith('image/') || file.type.startsWith('video/'))) {
                    files.push(file);
                  }
                }
              }
              if (files.length > 0) {
                event.preventDefault();
                void insertMediaFiles(files);
                return true;
              }
              // Smart paste (URL auto-link & rich HTML -> Markdown), skipped on Ctrl+Shift+V
              const plainOnly = forcePlainPasteRef.current;
              forcePlainPasteRef.current = false;
              if (!view.state.readOnly && !plainOnly) {
                const main = view.state.selection.main;
                const plainText = event.clipboardData?.getData('text/plain') ?? '';
                if (!main.empty) {
                  const trimmedUrl = plainText.trim();
                  if (URL_ONLY_RE.test(trimmedUrl)) {
                    const selected = view.state.sliceDoc(main.from, main.to);
                    if (
                      selected.trim() !== '' &&
                      !selected.includes('\n') &&
                      !URL_ONLY_RE.test(selected.trim())
                    ) {
                      event.preventDefault();
                      const linked = `[${selected}](${trimmedUrl})`;
                      view.dispatch({
                        changes: { from: main.from, to: main.to, insert: linked },
                        selection: { anchor: main.from + linked.length },
                      });
                      return true;
                    }
                  }
                }
                const html = event.clipboardData?.getData('text/html') ?? '';
                const startLine = view.state.doc.lineAt(main.from);
                if (html && !isInsideFencedCodeBlock(view.state, startLine.number)) {
                  const md = htmlToMarkdown(html);
                  if (md) {
                    event.preventDefault();
                    view.dispatch({
                      changes: { from: main.from, to: main.to, insert: md },
                      selection: { anchor: main.from + md.length },
                    });

                    // Auto-download external web images found in the pasted Markdown into local Vault
                    const extUrls = new Set<string>();
                    const imgRe = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gi;
                    let im: RegExpExecArray | null;
                    while ((im = imgRe.exec(md)) !== null) {
                      extUrls.add(im[1]);
                    }
                    if (extUrls.size > 0) {
                      const pastePath = currentPathRef.current;
                      setUploading(true);
                      void Promise.all(
                        Array.from(extUrls).map(async (remoteUrl) => {
                          try {
                            const saved = await importRemoteAsset(remoteUrl);
                            const v = viewRef.current;
                            if (!v || currentPathRef.current !== pastePath || !saved.url) return;
                            const docStr = v.state.doc.toString();
                            const needle = `](${remoteUrl})`;
                            const idx = docStr.indexOf(needle);
                            if (idx >= 0) {
                              const changes: { from: number; to: number; insert: string }[] = [];
                              let pos = 0;
                              while (true) {
                                const hit = docStr.indexOf(needle, pos);
                                if (hit < 0) break;
                                changes.push({
                                  from: hit + 2,
                                  to: hit + 2 + remoteUrl.length,
                                  insert: saved.url,
                                });
                                pos = hit + needle.length;
                              }
                              if (changes.length > 0) {
                                v.dispatch({ changes });
                              }
                            }
                          } catch {
                            // Keep original remote URL if download fails
                          }
                        })
                      ).finally(() => setUploading(false));
                    }
                    return true;
                  }
                }
              }
              return false;
            },
            drop(event) {
              const files = Array.from(event.dataTransfer?.files ?? []).filter(
                (f) => f.type.startsWith('image/') || f.type.startsWith('video/')
              );
              if (files.length > 0) {
                event.preventDefault();
                dragDepthRef.current = 0;
                setIsDraggingMedia(false);
                void insertMediaFiles(files);
                return true;
              }
              return false;
            },
          }),
        ],
      });
    };

    createEditorStateRef.current = buildState;
    const view = new EditorView({ state: buildState(content), parent: hostRef.current });
    viewRef.current = view;

    let scrollRaf: number | null = null;
    const onScroll = () => {
      if (slashMenuRef.current) {
        closeSlashMenu();
      }
      setLinkPopover(null);
      setBubbleToolbar(null);
      const sd = view.scrollDOM;
      const maxScroll = sd.scrollHeight - sd.clientHeight;
      setScrollProgress(maxScroll > 20 ? Math.min(1, Math.max(0, sd.scrollTop / maxScroll)) : 0);
      if (performance.now() < ignoreScrollUntilRef.current) {
        return;
      }
      if (scrollRaf !== null) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        if (performance.now() < ignoreScrollUntilRef.current) {
          return;
        }
        try {
          const topBlock = view.lineBlockAtHeight(view.scrollDOM.scrollTop + 40);
          setActiveLine(view.state.doc.lineAt(topBlock.from).number);
        } catch {
          // ignore transient height lookup during doc swap
        }
      });
    };
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true });

    // Click in empty whitespace (below last line, above first line, or side margins)
    // to focus the editor and place the cursor naturally.
    const onScrollerMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 || view.state.readOnly) return;

      const scrollDOM = view.scrollDOM;
      const scrollRect = scrollDOM.getBoundingClientRect();
      // Ignore clicks on scrollbars
      if (
        e.clientX >= scrollRect.left + scrollDOM.clientWidth ||
        e.clientY >= scrollRect.top + scrollDOM.clientHeight
      ) {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target?.closest('.cm-gutters, .cm-panels')) {
        return;
      }

      const docLen = view.state.doc.length;
      const contentRect = view.contentDOM.getBoundingClientRect();
      const lastCoords = view.coordsAtPos(docLen);
      const firstCoords = view.coordsAtPos(0);
      const lastBottom = lastCoords?.bottom ?? contentRect.bottom;
      const firstTop = firstCoords?.top ?? contentRect.top;

      const isOutsideContent = !target || target === scrollDOM || !view.contentDOM.contains(target);
      const isBelowContent = target === view.contentDOM && e.clientY > lastBottom;

      if (!isOutsideContent && !isBelowContent) {
        return;
      }

      let pos: number;
      if (e.clientY >= lastBottom) {
        pos = docLen;
      } else if (e.clientY <= firstTop) {
        pos = 0;
      } else {
        const clampedX =
          e.clientX < contentRect.left
            ? contentRect.left + 4
            : Math.max(contentRect.left + 4, contentRect.right - 4);
        pos = view.posAtCoords({ x: clampedX, y: e.clientY }) ?? docLen;
      }

      e.preventDefault();
      const main = view.state.selection.main;
      view.dispatch({
        selection: e.shiftKey ? { anchor: main.anchor, head: pos } : { anchor: pos },
      });
      view.focus();
    };
    view.scrollDOM.addEventListener('mousedown', onScrollerMouseDown);

    const onEditorBlur = () => {
      setBubbleToolbar(null);
    };
    view.contentDOM.addEventListener('blur', onEditorBlur);

    return () => {
      if (scrollRaf !== null) {
        cancelAnimationFrame(scrollRaf);
      }
      view.scrollDOM.removeEventListener('scroll', onScroll);
      view.scrollDOM.removeEventListener('mousedown', onScrollerMouseDown);
      view.contentDOM.removeEventListener('blur', onEditorBlur);
      useAppStore.getState().setZenMode(false);
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (dirtyContentRef.current !== null) {
        void onSaveRef.current(currentPathRef.current, dirtyContentRef.current);
      }
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Flush pending edits & isolate EditorState (incl. history) per note
  useEffect(() => {
    const prevPath = currentPathRef.current;
    const pathChanged = prevPath !== path;
    const forceReload = prevReloadNonceRef.current !== reloadNonce;
    prevReloadNonceRef.current = reloadNonce;

    if (pathChanged) {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (dirtyContentRef.current !== null) {
        const pending = dirtyContentRef.current;
        dirtyContentRef.current = null;
        void onSaveRef.current(prevPath, pending);
      }
    }

    currentPathRef.current = path;
    lastSavedContentRef.current = content;
    dirtyContentRef.current = null;
    setSaveStatus('saved');
    setUploadError(null);
    setStats(computeDocStats(content));
    setDocText(content);
    setActiveLine(1);
    setCursorPos({ line: 1, col: 1 });
    setScrollProgress(0);
    setActiveTable(null);
    setLinkPopover(null);
    setBubbleToolbar(null);
    setIsRenamingTitle(false);
    closeSlashMenu();

    const view = viewRef.current;
    if (!view) return;

    if (pathChanged || forceReload) {
      if (createEditorStateRef.current) {
        isResettingDocRef.current = true;
        try {
          view.setState(createEditorStateRef.current(content));
        } finally {
          isResettingDocRef.current = false;
        }
        view.scrollDOM.scrollTop = 0;
      }
    } else if (view.state.doc.toString() !== content) {
      isResettingDocRef.current = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: content },
          selection: { anchor: 0 },
        });
      } finally {
        isResettingDocRef.current = false;
      }
    }
  }, [path, content, mtime, reloadNonce]);

  // Reconfigure layout on mode / width / fontSize / language / theme preset change
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    closeSlashMenu();
    view.dispatch({
      effects: [
        modeCompartmentRef.current.reconfigure(
          buildLayoutExtension(
            editorMode,
            editorWidth,
            editorFontSize,
            resolvedLanguage,
            activePresetId,
            (url, alt) => onOpenImageRef.current(url, alt),
            (payload) => handleLinkHoverRef.current(payload),
            zenMode
          )
        ),
        localeCompartmentRef.current.reconfigure([
          placeholder(messages.editor.placeholder),
          EditorState.phrases.of(messages.editor.cmPhrases),
        ]),
      ],
    });
  }, [editorMode, editorWidth, editorFontSize, resolvedLanguage, activePresetId, zenMode, messages.editor]);

  // Reconfigure CodeMirror theme live on preset / fontSize change
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(
        buildEditorTheme(getThemePreset(activePresetId), editorFontSize)
      ),
    });
  }, [activePresetId, editorFontSize]);

  // Jump to line when opened from search results
  useEffect(() => {
    if (!targetLine || !viewRef.current) return;
    const raf = requestAnimationFrame(() => {
      if (viewRef.current) {
        jumpToLine(viewRef.current, targetLine.line);
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [targetLine, path]);

  const title = path.split('/').pop()?.replace(/\.md$/i, '') ?? path;

  useEffect(() => {
    if (isRenamingTitle) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [isRenamingTitle]);

  const commitTitleRename = async () => {
    if (!isRenamingTitle || renameSubmitting) return;
    const trimmed = renameDraft.trim().replace(/\.md$/i, '');
    if (!trimmed || trimmed === title || !onRenameActiveNote) {
      setIsRenamingTitle(false);
      return;
    }
    setRenameSubmitting(true);
    try {
      await onRenameActiveNote(trimmed);
      setIsRenamingTitle(false);
    } catch {
      // keep input open so user can adjust
    } finally {
      setRenameSubmitting(false);
    }
  };

  const handleCopyAll = async () => {
    const text = viewRef.current ? viewRef.current.state.doc.toString() : docText;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(ta);
      }
    }
    setCopiedAll(true);
    window.setTimeout(() => setCopiedAll(false), 1500);
  };

  const handleExportMd = () => {
    setExportMenuOpen(false);
    const text = viewRef.current ? viewRef.current.state.doc.toString() : docText;
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    void saveBlobFile(blob, `${title || 'note'}.md`, 'Markdown (*.md)', '*.md');
  };

  const handleExportLongPng = async () => {
    setExportMenuOpen(false);
    setExportingFormat('png');
    setUploadError(null);
    try {
      const text = viewRef.current ? viewRef.current.state.doc.toString() : docText;
      await exportNoteAsLongPng(
        title || 'note',
        text,
        getThemePreset(activePresetId),
        resolvedLanguage,
        useAppStore.getState().exportWatermark
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : messages.editor.exportFailed);
    } finally {
      setExportingFormat(null);
    }
  };

  const handleExportPdf = async () => {
    setExportMenuOpen(false);
    setExportingFormat('pdf');
    setUploadError(null);
    try {
      const text = viewRef.current ? viewRef.current.state.doc.toString() : docText;
      await exportNoteAsPdf(
        title || 'note',
        text,
        getThemePreset(activePresetId),
        resolvedLanguage,
        useAppStore.getState().exportWatermark
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : messages.editor.exportFailed);
    } finally {
      setExportingFormat(null);
    }
  };

  const hasDraggedFiles = (e: React.DragEvent) =>
    Array.from(e.dataTransfer.types).includes('Files');

  return (
    <div
      className="relative flex h-full flex-col bg-oc-bg"
      onDragEnter={(e) => {
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
        dragDepthRef.current++;
        setIsDraggingMedia(true);
      }}
      onDragOver={(e) => {
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        if (!hasDraggedFiles(e)) return;
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) {
          setIsDraggingMedia(false);
        }
      }}
      onDrop={() => {
        dragDepthRef.current = 0;
        setIsDraggingMedia(false);
      }}
    >
      {/* Hidden File Pickers */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) void insertMediaFiles(files);
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) void insertMediaFiles(files);
        }}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length > 0) void insertMediaFiles(files);
        }}
      />

      {/* Floating Exit Zen Mode pill (positioned inside editor below TitleBar) */}
      {zenMode && (
        <button
          type="button"
          onClick={() => setZenMode(false)}
          className="absolute right-5 top-4 z-40 flex items-center gap-1.5 rounded-full border border-oc-border bg-oc-bg/90 px-3 py-1.5 text-xs text-oc-muted opacity-55 shadow-md backdrop-blur transition hover:opacity-100 hover:text-oc-text"
          title={messages.editor.exitZenMode}
        >
          <Minimize2 className="h-3.5 w-3.5" />
          <span>{messages.editor.exitZenMode}</span>
        </button>
      )}

      {/* Editor Header Toolbar */}
      {!zenMode && (
      <>
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-oc-border bg-oc-bg px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          {onOpenSidebar && (
            <button
              type="button"
              onClick={onOpenSidebar}
              className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text md:hidden"
              title={messages.notesPage.openSidebar}
            >
              <Menu className="h-4 w-4" />
            </button>
          )}
          {onToggleDesktopSidebar && (
            <button
              type="button"
              onClick={onToggleDesktopSidebar}
              className="hidden rounded-lg p-1.5 text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text md:flex"
              title={
                sidebarCollapsed
                  ? messages.editor.expandSidebarTitle
                  : messages.editor.collapseSidebarTitle
              }
              aria-label={
                sidebarCollapsed
                  ? messages.editor.expandSidebarAria
                  : messages.editor.collapseSidebarAria
              }
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
          <div className="min-w-0">
            {isRenamingTitle ? (
              <input
                ref={renameInputRef}
                type="text"
                value={renameDraft}
                disabled={renameSubmitting}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => void commitTitleRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitTitleRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setIsRenamingTitle(false);
                  }
                }}
                aria-label={messages.editor.renameTitleAria}
                className="w-44 rounded-md border border-oc-accent bg-oc-bg px-1.5 py-0.5 text-sm font-semibold text-oc-text outline-none sm:w-64"
              />
            ) : (
              <h1
                onClick={() => {
                  if (!onRenameActiveNote) return;
                  setRenameDraft(title);
                  setIsRenamingTitle(true);
                }}
                title={onRenameActiveNote ? messages.editor.renameTitleHint : undefined}
                className={`truncate text-sm font-semibold text-oc-text ${
                  onRenameActiveNote
                    ? 'cursor-text rounded px-1 -mx-1 hover:bg-oc-elevated/70'
                    : ''
                }`}
              >
                {title}
              </h1>
            )}
            <p className="hidden truncate text-[11px] text-oc-muted sm:block">{path}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* Save status badge */}
          <span
            className={`hidden items-center gap-1 rounded-md px-2 py-1 text-[11px] sm:flex ${
              saveStatus === 'saved'
                ? 'text-oc-muted'
                : saveStatus === 'saving'
                  ? 'text-oc-accent'
                  : saveStatus === 'dirty'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {saveStatus === 'saving' && <Loader2 className="h-3 w-3 animate-spin" />}
            {saveStatus === 'saved' && <Check className="h-3 w-3" />}
            {saveStatus === 'saved'
              ? messages.editor.statusSaved
              : saveStatus === 'saving'
                ? messages.editor.statusSaving
                : saveStatus === 'dirty'
                  ? messages.editor.statusDirty
                  : messages.editor.statusError}
          </span>

          <button
            type="button"
            onClick={() => {
              if (viewRef.current) {
                void flushSave(currentPathRef.current, viewRef.current.state.doc.toString());
              }
            }}
            className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={messages.editor.saveNowTitle}
          >
            <Save className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => void handleCopyAll()}
            className="hidden rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text sm:flex"
            title={messages.editor.copyAllTitle}
            aria-label={messages.editor.copyAllAria}
          >
            {copiedAll ? (
              <Check className="h-4 w-4 text-oc-accent" />
            ) : (
              <Copy className="h-4 w-4" />
            )}
          </button>

          <div ref={exportMenuRef} className="relative hidden sm:flex">
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => setExportMenuOpen((v) => !v)}
              className="rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text disabled:opacity-50"
              title={messages.editor.exportMenuTitle}
              aria-label={messages.editor.exportMenuTitle}
              aria-expanded={exportMenuOpen}
            >
              {exportingFormat !== null ? (
                <Loader2 className="h-4 w-4 animate-spin text-oc-accent" />
              ) : (
                <Download className="h-4 w-4" />
              )}
            </button>
            {exportMenuOpen && (
              <div className="absolute right-0 top-full z-40 mt-1.5 w-48 rounded-xl border border-oc-border bg-oc-bg p-1 shadow-xl">
                <button
                  type="button"
                  onClick={handleExportMd}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-oc-text transition hover:bg-oc-elevated"
                >
                  <FileText className="h-3.5 w-3.5 text-oc-muted" />
                  <span>{messages.editor.exportMdTitle}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportLongPng()}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-oc-text transition hover:bg-oc-elevated"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-oc-muted" />
                  <span>{messages.editor.exportLongPng}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportPdf()}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-oc-text transition hover:bg-oc-elevated"
                >
                  <FileDown className="h-3.5 w-3.5 text-oc-muted" />
                  <span>{messages.editor.exportPdf}</span>
                </button>
                <div className="my-1 h-px bg-oc-border" />
                <label className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-[11px] text-oc-muted select-none transition hover:bg-oc-elevated hover:text-oc-text">
                  <input
                    type="checkbox"
                    checked={exportWatermark}
                    onChange={toggleExportWatermark}
                    className="h-3.5 w-3.5 rounded accent-oc-accent"
                  />
                  <span>{messages.editor.exportWatermark}</span>
                </label>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={toggleZenMode}
            className="hidden rounded-lg p-1.5 text-oc-muted hover:bg-oc-elevated hover:text-oc-text sm:flex"
            title={messages.editor.zenModeTitle}
            aria-label={messages.editor.zenModeTitle}
          >
            <Maximize2 className="h-4 w-4" />
          </button>

          <div className="mx-0.5 h-4 w-px bg-oc-border" />

          {/* Segmented Mode Switch: Preview | Live Preview | Source */}
          <div
            className="flex items-center rounded-lg bg-oc-elevated p-0.5"
            role="group"
            aria-label={messages.editor.modeGroupAria}
          >
            <button
              type="button"
              onClick={() => setEditorMode('reading')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition sm:px-2.5 ${
                editorMode === 'reading'
                  ? 'bg-oc-bg text-oc-accent shadow-sm'
                  : 'text-oc-muted hover:text-oc-text'
              }`}
              title={messages.editor.modeReadingTitle}
              aria-label={messages.editor.modeReading}
              aria-pressed={editorMode === 'reading'}
            >
              <BookOpen className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{messages.editor.modeReading}</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('live')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition sm:px-2.5 ${
                editorMode === 'live'
                  ? 'bg-oc-bg text-oc-accent shadow-sm'
                  : 'text-oc-muted hover:text-oc-text'
              }`}
              title={messages.editor.modeLiveTitle}
              aria-label={messages.editor.modeLive}
              aria-pressed={editorMode === 'live'}
            >
              <Eye className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{messages.editor.modeLive}</span>
            </button>
            <button
              type="button"
              onClick={() => setEditorMode('source')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition sm:px-2.5 ${
                editorMode === 'source'
                  ? 'bg-oc-bg text-oc-accent shadow-sm'
                  : 'text-oc-muted hover:text-oc-text'
              }`}
              title={messages.editor.modeSourceTitle}
              aria-label={messages.editor.modeSource}
              aria-pressed={editorMode === 'source'}
            >
              <Code2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{messages.editor.modeSource}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Compact Quick Formatting Bar */}
      <div className="no-scrollbar flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-oc-border bg-oc-sidebar/65 px-3 py-1 text-oc-muted">
        {editorMode !== 'reading' && (
          <>
        <button
          type="button"
          onClick={() => prefixCurrentLine('## ')}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarHeadingTitle}
        >
          <Heading2 className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xl:inline">{messages.editor.toolbarHeading}</span>
        </button>
        <button
          type="button"
          onClick={() =>
            viewRef.current &&
            toggleInlineMarker(viewRef.current, '**', messages.editor.toolbarBoldFallback)
          }
          className="shrink-0 rounded px-2 py-1 hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarBoldTitle}
        >
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() =>
            viewRef.current &&
            toggleInlineMarker(viewRef.current, '*', messages.editor.toolbarItalicFallback)
          }
          className="shrink-0 rounded px-2 py-1 hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarItalicTitle}
        >
          <Italic className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => viewRef.current && toggleInlineMarker(viewRef.current, '`', 'code')}
          className="shrink-0 rounded px-2 py-1 hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarInlineCodeTitle}
        >
          <Code className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => viewRef.current && toggleInlineMarker(viewRef.current, '==')}
          className="shrink-0 rounded px-2 py-1 hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarHighlightTitle}
        >
          <Highlighter className="h-3.5 w-3.5" />
        </button>
        <div className="mx-1 h-3.5 w-px shrink-0 bg-oc-border" />
        <button
          type="button"
          onClick={() => prefixCurrentLine('- [ ] ')}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarTodoTitle}
        >
          <CheckSquare className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xl:inline">{messages.editor.toolbarTodo}</span>
        </button>
        <button
          type="button"
          onClick={() => prefixCurrentLine('> ')}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarQuoteTitle}
        >
          <Quote className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xl:inline">{messages.editor.toolbarQuote}</span>
        </button>
        <button
          type="button"
          onClick={() => insertSnippet('\n```go\n\n```\n', 7)}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarCodeBlockTitle}
        >
          <SquareCode className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xl:inline">{messages.editor.toolbarCodeBlock}</span>
        </button>
        <button
          type="button"
          onClick={() => insertSnippet(messages.editor.tableSnippet)}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs hover:bg-oc-elevated hover:text-oc-text"
          title={messages.editor.toolbarTableTitle}
        >
          <Table2 className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xl:inline">{messages.editor.toolbarTable}</span>
        </button>
        <button
          type="button"
          disabled={uploading}
          onClick={() => openMediaPicker('all')}
          className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs hover:bg-oc-elevated hover:text-oc-text disabled:opacity-50"
          title={messages.editor.uploadMediaTitle}
        >
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-oc-accent" />
          ) : (
            <ImagePlus className="h-3.5 w-3.5 shrink-0" />
          )}
          <span className="hidden xl:inline">
            {uploading ? messages.editor.uploading : messages.editor.insertMedia}
          </span>
        </button>
          </>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1 pl-2">
          <button
            type="button"
            onClick={() => toggleRightPanel('outline')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs font-medium transition ${
              rightPanel === 'outline'
                ? 'bg-oc-accent/15 text-oc-accent'
                : 'hover:bg-oc-elevated hover:text-oc-text'
            }`}
            title={messages.editor.outlineTitle}
            aria-label={messages.editor.outline}
            aria-pressed={rightPanel === 'outline'}
          >
            <ListTree className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">{messages.editor.outline}</span>
          </button>

          <button
            type="button"
            onClick={() => toggleRightPanel('cheatsheet')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs font-medium transition ${
              rightPanel === 'cheatsheet'
                ? 'bg-oc-accent/15 text-oc-accent'
                : 'hover:bg-oc-elevated hover:text-oc-text'
            }`}
            title={messages.editor.cheatsheetTitle}
            aria-label={messages.editor.cheatsheet}
            aria-pressed={rightPanel === 'cheatsheet'}
          >
            <BookOpen className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">{messages.editor.cheatsheet}</span>
          </button>
        </div>
      </div>
      </>
      )}

      {uploadError && (
        <div className="flex items-center justify-between bg-rose-500/15 px-4 py-1.5 text-xs text-rose-600 dark:text-rose-300">
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError(null)}
            className="underline hover:no-underline"
          >
            {messages.actions.close}
          </button>
        </div>
      )}

      {/* Top Thin Reading Progress Bar */}
      <div className="relative h-[2px] w-full shrink-0 bg-transparent">
        {scrollProgress > 0 && (
          <div
            className="h-full bg-oc-accent transition-[width] duration-75"
            style={{ width: `${Math.round(scrollProgress * 1000) / 10}%` }}
          />
        )}
      </div>

      {/* CodeMirror 6 Mount Point + Right-side Outline / Resizable Cheatsheet */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {activeTable && editorMode !== 'reading' && (
            <div
              className="z-20 flex shrink-0 flex-wrap items-center justify-center gap-1 border-b border-oc-border bg-oc-elevated/95 px-2 py-1 text-[11px] text-oc-muted backdrop-blur"
              onMouseDown={(e) => e.preventDefault()}
            >
              <span className="mr-1 font-medium text-oc-text/80">
                {messages.editor.tableBarLabel}
              </span>
              <button
                type="button"
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'add-row')}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-oc-bg hover:text-oc-text"
                title={messages.editor.tableAddRow}
              >
                <Rows3 className="h-3 w-3" />
                <span>{messages.editor.tableAddRow}</span>
              </button>
              <button
                type="button"
                disabled={activeTable.currentRow < 2}
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'delete-row')}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-oc-bg hover:text-rose-500 disabled:opacity-40"
                title={messages.editor.tableDeleteRow}
              >
                <Trash2 className="h-3 w-3" />
                <span>{messages.editor.tableDeleteRow}</span>
              </button>
              <div className="mx-0.5 h-3 w-px bg-oc-border" />
              <button
                type="button"
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'add-col')}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-oc-bg hover:text-oc-text"
                title={messages.editor.tableAddCol}
              >
                <Columns3 className="h-3 w-3" />
                <span>{messages.editor.tableAddCol}</span>
              </button>
              <button
                type="button"
                disabled={activeTable.headers.length <= 1}
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'delete-col')}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-oc-bg hover:text-rose-500 disabled:opacity-40"
                title={messages.editor.tableDeleteCol}
              >
                <Trash2 className="h-3 w-3" />
                <span>{messages.editor.tableDeleteCol}</span>
              </button>
              <div className="mx-0.5 h-3 w-px bg-oc-border" />
              <button
                type="button"
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'align-left')}
                className={`rounded p-1 hover:bg-oc-bg hover:text-oc-text ${
                  activeTable.aligns[activeTable.currentCol] === 'left'
                    ? 'bg-oc-accent/15 text-oc-accent'
                    : ''
                }`}
                title={messages.editor.tableAlignLeft}
              >
                <AlignLeft className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'align-center')}
                className={`rounded p-1 hover:bg-oc-bg hover:text-oc-text ${
                  activeTable.aligns[activeTable.currentCol] === 'center'
                    ? 'bg-oc-accent/15 text-oc-accent'
                    : ''
                }`}
                title={messages.editor.tableAlignCenter}
              >
                <AlignCenter className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'align-right')}
                className={`rounded p-1 hover:bg-oc-bg hover:text-oc-text ${
                  activeTable.aligns[activeTable.currentCol] === 'right'
                    ? 'bg-oc-accent/15 text-oc-accent'
                    : ''
                }`}
                title={messages.editor.tableAlignRight}
              >
                <AlignRight className="h-3 w-3" />
              </button>
              <div className="mx-0.5 h-3 w-px bg-oc-border" />
              <button
                type="button"
                onClick={() => viewRef.current && applyTableAction(viewRef.current, 'format')}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-oc-bg hover:text-oc-accent"
                title={messages.editor.tableFormat}
              >
                <Sparkles className="h-3 w-3" />
                <span>{messages.editor.tableFormat}</span>
              </button>
            </div>
          )}
          <div
            ref={hostRef}
            data-center-images={centerNoteImages}
            onContextMenu={handleEditorContextMenu}
            className="min-h-0 min-w-0 flex-1 overflow-hidden"
          />
        </div>
        {rightPanel === 'outline' && !zenMode && (
          <NoteOutline
            headings={headings}
            activeLine={activeLine}
            onJump={(line) => {
              if (viewRef.current) {
                ignoreScrollUntilRef.current = performance.now() + 350;
                jumpToLine(viewRef.current, line);
                setActiveLine(line);
              }
            }}
            onClose={() => setRightPanel('none')}
          />
        )}
        {rightPanel === 'cheatsheet' && !zenMode && (
          <>
            <ResizeHandle
              direction="right"
              width={rightPanelWidth}
              min={220}
              max={480}
              defaultWidth={300}
              onChange={setRightPanelWidth}
              ariaLabel={messages.resize.rightPanel}
            />
            <MarkdownCheatsheet
              width={rightPanelWidth}
              onClose={() => setRightPanel('none')}
              onInsert={(snippet, cursorOffset) => insertSnippet(snippet, cursorOffset)}
            />
          </>
        )}
      </div>

      {/* Bottom Status Bar */}
      {!zenMode && (
      <footer className="flex shrink-0 items-center justify-between gap-4 overflow-hidden border-t border-oc-border bg-oc-sidebar/75 px-4 py-1 text-[11px] text-oc-muted">
        <div className="flex shrink-0 items-center gap-3 whitespace-nowrap tabular-nums">
          <span className="rounded bg-oc-elevated px-1.5 py-0.5 text-[10px] font-medium text-oc-text/85">
            {editorMode === 'reading'
              ? messages.editor.footerModeReading
              : editorMode === 'source'
                ? messages.editor.footerModeSource
                : messages.editor.footerModeLive}
          </span>
          <span>{fmt(messages.editor.footerWords, { count: stats.words })}</span>
          <span>{fmt(messages.editor.footerChars, { count: stats.chars })}</span>
          <span>{fmt(messages.editor.footerLines, { count: stats.lines })}</span>
          {editorMode !== 'reading' && (
            <span className="text-oc-text/75">
              {fmt(messages.editor.footerCursor, { line: cursorPos.line, col: cursorPos.col })}
            </span>
          )}
        </div>
        <div className="hidden min-w-0 truncate text-oc-muted/80 xl:block">
          {messages.editor.footerHint}
        </div>
      </footer>
      )}

      {/* Selection Bubble Formatting Toolbar */}
      {bubbleToolbar && !contextMenu && !slashMenu && editorMode !== 'reading' && (
        <div
          onMouseDown={(e) => e.preventDefault()}
          style={{
            left: bubbleToolbar.x,
            top: bubbleToolbar.y,
            transform: 'translateX(-50%)',
          }}
          className="fixed z-50 flex items-center gap-0.5 rounded-xl border border-oc-border bg-oc-bg/95 px-1.5 py-1 text-oc-muted shadow-xl backdrop-blur"
        >
          <button
            type="button"
            onClick={() => viewRef.current && toggleInlineMarker(viewRef.current, '**')}
            className="rounded-lg p-1.5 hover:bg-oc-elevated hover:text-oc-text"
            title={messages.editor.toolbarBoldTitle}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => viewRef.current && toggleInlineMarker(viewRef.current, '*')}
            className="rounded-lg p-1.5 hover:bg-oc-elevated hover:text-oc-text"
            title={messages.editor.toolbarItalicTitle}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => viewRef.current && toggleInlineMarker(viewRef.current, '==')}
            className="rounded-lg p-1.5 hover:bg-oc-elevated hover:text-oc-text"
            title={messages.editor.toolbarHighlightTitle}
          >
            <Highlighter className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => viewRef.current && toggleInlineMarker(viewRef.current, '`')}
            className="rounded-lg p-1.5 hover:bg-oc-elevated hover:text-oc-text"
            title={messages.editor.toolbarInlineCodeTitle}
          >
            <Code className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => viewRef.current && toggleInlineMarker(viewRef.current, '~~')}
            className="rounded-lg p-1.5 hover:bg-oc-elevated hover:text-oc-text"
            title={messages.contextMenu.strikethrough}
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => viewRef.current && wrapAsLink(viewRef.current)}
            className="rounded-lg p-1.5 hover:bg-oc-elevated hover:text-oc-text"
            title={messages.contextMenu.link}
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
          <div className="mx-0.5 h-3.5 w-px bg-oc-border" />
          <button
            type="button"
            onClick={() => viewRef.current && clearSelectionFormatting(viewRef.current)}
            className="rounded-lg p-1.5 hover:bg-oc-elevated hover:text-oc-text"
            title={messages.contextMenu.clearFormat}
          >
            <RemoveFormatting className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Slash Command Floating Menu */}
      {slashMenu && (
        <SlashCommandMenu
          items={filteredSlashItems}
          selectedIndex={slashMenu.selectedIndex}
          x={slashMenu.x}
          y={slashMenu.y}
          openAbove={slashMenu.openAbove}
          query={slashMenu.query}
          onHoverIndex={(idx) => {
            if (!slashMenuRef.current) return;
            const updated = { ...slashMenuRef.current, selectedIndex: idx };
            slashMenuRef.current = updated;
            setSlashMenu(updated);
          }}
          onSelect={executeSlashCommand}
        />
      )}

      {/* Link Hover Popover (Open / Edit / Copy) */}
      {linkPopover && (
        <div
          onMouseEnter={() => {
            if (linkPopoverTimerRef.current !== null) {
              window.clearTimeout(linkPopoverTimerRef.current);
              linkPopoverTimerRef.current = null;
            }
          }}
          onMouseLeave={() => handleLinkHover(null)}
          onMouseDown={(e) => e.preventDefault()}
          style={(() => {
            const z = getEffectiveUiZoom();
            const vw = typeof window !== 'undefined' ? window.innerWidth / z : 1200;
            const rLeft = linkPopover.rect.left / z;
            const rTop = linkPopover.rect.top / z;
            const rBottom = linkPopover.rect.bottom / z;
            return {
              left: Math.min(Math.max(12, rLeft), vw - 320),
              top: rTop > 56 ? rTop - 38 : rBottom + 6,
            };
          })()}
          className="fixed z-50 flex max-w-[310px] items-center gap-1 rounded-lg border border-oc-border bg-oc-bg/95 px-2 py-1 text-xs shadow-lg backdrop-blur"
        >
          <span
            className="min-w-0 flex-1 truncate text-[11px] text-oc-muted"
            title={linkPopover.url}
          >
            {linkPopover.url}
          </span>
          <button
            type="button"
            onClick={() => {
              void openExternalUrl(linkPopover.url);
              setLinkPopover(null);
      setBubbleToolbar(null);
            }}
            className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-oc-accent hover:bg-oc-elevated"
            title={messages.livePreview.linkOpen}
          >
            <ExternalLink className="h-3 w-3" />
            <span>{messages.livePreview.linkOpen}</span>
          </button>
          {editorMode !== 'reading' && (
            <button
              type="button"
              onClick={() => {
                const view = viewRef.current;
                if (view) {
                  view.dispatch({ selection: { anchor: linkPopover.from } });
                  view.focus();
                }
                setLinkPopover(null);
      setBubbleToolbar(null);
              }}
              className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-oc-text hover:bg-oc-elevated"
              title={messages.livePreview.linkEdit}
            >
              <Pencil className="h-3 w-3" />
              <span>{messages.livePreview.linkEdit}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(linkPopover.url).catch(() => undefined);
              setCopiedLinkUrl(true);
              window.setTimeout(() => setCopiedLinkUrl(false), 1200);
            }}
            className="flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
            title={messages.livePreview.linkCopy}
          >
            {copiedLinkUrl ? (
              <Check className="h-3 w-3 text-oc-accent" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
          </button>
        </div>
      )}

      {/* Custom Editor Context Menu */}
      <ContextMenu
        open={Boolean(contextMenu)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        entries={editorContextEntries}
        onClose={() => setContextMenu(null)}
      />

      {/* Drag-and-drop Media Overlay */}
      {isDraggingMedia && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-oc-accent/10 backdrop-blur-[1px]">
          <div className="flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-oc-accent bg-oc-bg/95 px-8 py-6 text-oc-accent shadow-lg">
            <UploadCloud className="h-8 w-8" />
            <span className="text-sm font-semibold">{messages.editor.dragOverlayTitle}</span>
            <span className="text-xs text-oc-muted">{messages.editor.dragOverlaySubtitle}</span>
          </div>
        </div>
      )}
    </div>
  );
}
