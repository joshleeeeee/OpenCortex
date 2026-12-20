import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Code2, Palette } from 'lucide-react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from '@codemirror/view';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  toggleComment,
} from '@codemirror/commands';
import {
  bracketMatching,
  indentOnInput,
  indentUnit,
  LanguageDescription,
  syntaxHighlighting,
} from '@codemirror/language';
import { highlightSelectionMatches, selectNextOccurrence } from '@codemirror/search';
import { curatedCodeLanguages } from '../notes/codeLanguages';
import {
  CODE_THEMES,
  type CodeThemeSpec,
  getCodeMirrorHighlightStyle,
  getCodeTheme,
} from './codeThemes';

const QUICK_LANGUAGES = [
  'java',
  'go',
  'typescript',
  'javascript',
  'python',
  'cpp',
  'rust',
  'sql',
  'bash',
  'json',
  'yaml',
  'html',
  'css',
  'markdown',
  'php',
  'xml',
  'text',
] as const;

function buildEditorTheme(
  theme: CodeThemeSpec,
  scaledFontSize: number,
  maxScrollerH: number,
  tabSize: number
) {
  return EditorView.theme(
    {
      '&': {
        fontSize: `${scaledFontSize}px`,
        backgroundColor: theme.bg,
        color: theme.text,
        borderRadius: '0 0 7px 7px',
        overflow: 'hidden',
        height: '100%',
      },
      '&.cm-focused': {
        outline: 'none',
      },
      '.cm-scroller': {
        fontFamily:
          "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
        lineHeight: '1.52',
        tabSize: String(tabSize),
        minHeight: '72px',
        maxHeight: `${maxScrollerH}px`,
        overflow: 'auto',
      },
      '.cm-content': {
        padding: '7px 0',
        caretColor: theme.isDark ? '#f8f8f0' : '#0f172a',
      },
      '.cm-line': {
        padding: '0 12px 0 10px',
      },
      '.cm-gutters': {
        backgroundColor: theme.gutterBg,
        color: theme.gutterText,
        borderRight: `1px solid ${theme.border}`,
        minWidth: '24px',
        paddingLeft: '4px',
        paddingRight: '2px',
      },
      '.cm-activeLine': {
        backgroundColor: theme.activeLine,
      },
      '.cm-activeLineGutter': {
        backgroundColor: theme.activeLine,
        color: theme.text,
      },
      '.cm-selectionBackground, ::selection': {
        backgroundColor: `${theme.selection} !important`,
      },
      '.cm-selectionMatch': {
        backgroundColor: theme.isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(245, 158, 11, 0.2)',
        borderRadius: '2px',
      },
      '.cm-matchingBracket': {
        backgroundColor: theme.isDark ? 'rgba(166, 226, 46, 0.22)' : 'rgba(16, 185, 129, 0.2)',
        outline: theme.isDark
          ? '1px solid rgba(166, 226, 46, 0.45)'
          : '1px solid rgba(16, 185, 129, 0.45)',
        borderRadius: '2px',
      },
      '.cm-cursor': {
        borderLeftWidth: '1.6px',
      },
    },
    { dark: theme.isDark }
  );
}

interface NodeCodeEditorProps {
  initialLang: string;
  initialCode: string;
  autoOpenLangPicker?: boolean;
  codeThemeId: string;
  onChangeCodeTheme: (themeId: string) => void;
  tabSize?: number;
  showLineNumbers?: boolean;
  zoom: number;
  baseFontSize: number;
  left: number;
  top: number;
  width: number;
  minHeight?: number;
  maxHeight?: number;
  titleLabel: string;
  hintLabel: string;
  saveLabel: string;
  cancelLabel: string;
  onSave: (lang: string, code: string) => void;
  onCancel: () => void;
}

export function NodeCodeEditor({
  initialLang,
  initialCode,
  autoOpenLangPicker = false,
  codeThemeId,
  onChangeCodeTheme,
  tabSize = 4,
  showLineNumbers = true,
  zoom,
  baseFontSize,
  left,
  top,
  width,
  minHeight = 96,
  maxHeight = 560,
  hintLabel,
  onSave,
  onCancel,
}: NodeCodeEditorProps) {
  const activeTheme = useMemo(() => getCodeTheme(codeThemeId), [codeThemeId]);
  const scaledFontSize = Math.max(
    11,
    Math.min(18, Math.round(Math.max(11, Math.round(baseFontSize * 0.86)) * zoom * 10) / 10)
  );

  const [lang, setLang] = useState(initialLang || 'text');
  const [langPickerOpen, setLangPickerOpen] = useState(autoOpenLangPicker);
  const [themePickerOpen, setThemePickerOpen] = useState(false);
  const [langQuery, setLangQuery] = useState('');
  const [langActiveIdx, setLangActiveIdx] = useState(0);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const langInputRef = useRef<HTMLInputElement | null>(null);
  const langListRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompRef = useRef(new Compartment());
  const themeCompRef = useRef(new Compartment());
  const gutterCompRef = useRef(new Compartment());
  const langRef = useRef(lang);
  langRef.current = lang;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;

  // Mount CodeMirror 6 once with Sublime-like editing (zero autocomplete)
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const state = EditorState.create({
      doc: initialCode,
      extensions: [
        gutterCompRef.current.of(
          showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
        ),
        highlightActiveLine(),
        history(),
        drawSelection(),
        rectangularSelection(),
        indentOnInput(),
        bracketMatching(),
        highlightSelectionMatches(),
        themeCompRef.current.of([
          syntaxHighlighting(getCodeMirrorHighlightStyle(activeTheme)),
          buildEditorTheme(activeTheme, scaledFontSize, Math.max(120, maxHeight - 36), tabSize),
          EditorState.tabSize.of(tabSize),
          indentUnit.of(' '.repeat(tabSize)),
        ]),
        EditorState.allowMultipleSelections.of(true),
        langCompRef.current.of([]),
        keymap.of([
          {
            key: 'Mod-Enter',
            run: (v) => {
              onSaveRef.current(langRef.current, v.state.doc.toString());
              return true;
            },
          },
          {
            key: 'Escape',
            run: () => {
              onCancelRef.current();
              return true;
            },
          },
          {
            key: 'Mod-d',
            run: selectNextOccurrence,
          },
          {
            key: 'Mod-/',
            run: toggleComment,
          },
          indentWithTab,
          ...defaultKeymap,
          ...historyKeymap,
        ]),
      ],
    });

    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    if (!autoOpenLangPicker) {
      requestAnimationFrame(() => view.focus());
    }

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hot-swap CodeMirror theme & highlight palette instantly when user picks a color scheme
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompRef.current.reconfigure([
        syntaxHighlighting(getCodeMirrorHighlightStyle(activeTheme)),
        buildEditorTheme(activeTheme, scaledFontSize, Math.max(120, maxHeight - 36), tabSize),
        EditorState.tabSize.of(tabSize),
        indentUnit.of(' '.repeat(tabSize)),
      ]),
    });
  }, [activeTheme, scaledFontSize, maxHeight, tabSize]);

  // Toggle line numbers dynamically when setting changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: gutterCompRef.current.reconfigure(
        showLineNumbers ? [lineNumbers(), highlightActiveLineGutter()] : []
      ),
    });
  }, [showLineNumbers]);

  // Dynamically load syntax highlighting for the selected language
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    let cancelled = false;
    const clean = lang.trim().toLowerCase();
    if (!clean || clean === 'text' || clean === 'plain' || clean === 'plaintext') {
      view.dispatch({ effects: langCompRef.current.reconfigure([]) });
      return;
    }
    const desc = LanguageDescription.matchLanguageName(curatedCodeLanguages, clean, true);
    if (!desc) {
      view.dispatch({ effects: langCompRef.current.reconfigure([]) });
      return;
    }
    void desc.load().then((support) => {
      if (cancelled || !viewRef.current) return;
      viewRef.current.dispatch({ effects: langCompRef.current.reconfigure(support) });
    });
    return () => {
      cancelled = true;
    };
  }, [lang]);

  // Focus the searchable language input whenever the picker opens
  useEffect(() => {
    if (!langPickerOpen) return;
    setLangQuery('');
    const idx = QUICK_LANGUAGES.indexOf(lang as (typeof QUICK_LANGUAGES)[number]);
    setLangActiveIdx(idx >= 0 ? idx : 0);
    requestAnimationFrame(() => langInputRef.current?.focus());
  }, [langPickerOpen, lang]);

  // Keep the highlighted option scrolled into view
  useEffect(() => {
    if (!langPickerOpen) return;
    const item = langListRef.current?.children[langActiveIdx] as HTMLElement | undefined;
    item?.scrollIntoView({ block: 'nearest' });
  }, [langPickerOpen, langActiveIdx]);

  // Clicking anywhere outside saves and closes
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest('[data-code-editor="true"]')) {
        return;
      }
      const doc = viewRef.current?.state.doc.toString() ?? initialCode;
      onSaveRef.current(langRef.current, doc);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [initialCode]);

  const langOptions = useMemo(() => {
    const base: string[] =
      lang && !QUICK_LANGUAGES.includes(lang as (typeof QUICK_LANGUAGES)[number])
        ? [lang, ...QUICK_LANGUAGES]
        : [...QUICK_LANGUAGES];
    const q = langQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter((opt) => opt.toLowerCase().includes(q));
  }, [lang, langQuery]);

  const selectLanguageAndFocusCode = (nextLang: string) => {
    setLang(nextLang);
    setLangPickerOpen(false);
    setLangQuery('');
    requestAnimationFrame(() => viewRef.current?.focus());
  };

  return (
    <div
      data-code-editor="true"
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        minHeight: `${minHeight}px`,
        backgroundColor: activeTheme.bg,
        borderColor: 'var(--oc-accent)',
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      className="absolute z-40 box-border rounded-lg border shadow-2xl ring-2 ring-oc-accent/25"
    >
      {/* Seamless single-row header matching the reading card height */}
      <div
        style={{
          backgroundColor: activeTheme.gutterBg,
          borderBottom: `1px solid ${activeTheme.border}`,
        }}
        className="flex h-[24px] items-center justify-between gap-2 rounded-t-[7px] px-2"
      >
        <span
          style={{ color: activeTheme.gutterText }}
          className="truncate text-[10px]"
        >
          {hintLabel}
        </span>
        <div className="relative flex shrink-0 items-center gap-1">
          {/* Highlight Color Scheme Picker */}
          <div className="relative">
            <button
              type="button"
              data-code-editor-theme="true"
              onClick={() => {
                setLangPickerOpen(false);
                setThemePickerOpen((v) => !v);
              }}
              style={{
                backgroundColor: activeTheme.badgeBg,
                color: activeTheme.badgeText,
              }}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium outline-none transition hover:opacity-100 opacity-90"
            >
              <Palette className="h-3 w-3" />
              <span>{activeTheme.name}</span>
              <ChevronDown className="h-2.5 w-2.5 opacity-70" />
            </button>
            {themePickerOpen && (
              <div
                data-code-theme-picker="true"
                className="absolute right-0 top-full z-50 mt-1 w-40 overflow-hidden rounded-xl border border-oc-border bg-oc-sidebar p-1 shadow-2xl ring-1 ring-black/10 dark:ring-white/10"
              >
                {CODE_THEMES.map((t) => {
                  const selected = t.id === activeTheme.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onChangeCodeTheme(t.id);
                        setThemePickerOpen(false);
                        requestAnimationFrame(() => viewRef.current?.focus());
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-[11px] transition ${
                        selected
                          ? 'bg-oc-accent/15 font-semibold text-oc-accent'
                          : 'text-oc-text hover:bg-oc-elevated'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          style={{
                            backgroundColor: t.bg,
                            borderColor: t.keyword,
                          }}
                          className="h-3 w-3 shrink-0 rounded-full border-2"
                        />
                        <span>{t.name}</span>
                      </span>
                      {selected && <span className="text-[10px]">✓</span>}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Searchable Keyboard-First Language Picker */}
          <div className="relative">
            <button
              type="button"
              data-code-editor-lang="true"
              onClick={() => {
                setThemePickerOpen(false);
                setLangPickerOpen((v) => !v);
              }}
              style={{
                backgroundColor: activeTheme.badgeBg,
                color: activeTheme.badgeText,
              }}
              className="flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] font-medium outline-none transition hover:opacity-100 opacity-90"
            >
              <Code2 className="h-3 w-3 text-oc-accent" />
              <span>{lang}</span>
              <ChevronDown className="h-2.5 w-2.5 opacity-70" />
            </button>

            {langPickerOpen && (
              <div
                data-code-lang-picker="true"
                className="absolute right-0 top-full z-50 mt-1 w-44 overflow-hidden rounded-xl border border-oc-border bg-oc-sidebar shadow-2xl ring-1 ring-black/10 dark:ring-white/10"
              >
                <div className="border-b border-oc-border p-1.5">
                  <input
                    ref={langInputRef}
                    type="text"
                    value={langQuery}
                    onChange={(e) => {
                      setLangQuery(e.target.value);
                      setLangActiveIdx(0);
                    }}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.nativeEvent.isComposing) return;
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        setLangActiveIdx((i) =>
                          langOptions.length > 0 ? (i + 1) % langOptions.length : 0
                        );
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        setLangActiveIdx((i) =>
                          langOptions.length > 0
                            ? (i - 1 + langOptions.length) % langOptions.length
                            : 0
                        );
                      } else if (e.key === 'Enter') {
                        e.preventDefault();
                        const picked = langOptions[langActiveIdx] ?? langQuery.trim() ?? lang;
                        selectLanguageAndFocusCode(picked || 'text');
                      } else if (e.key === 'Escape') {
                        e.preventDefault();
                        setLangPickerOpen(false);
                        requestAnimationFrame(() => viewRef.current?.focus());
                      }
                    }}
                    placeholder="java / go / python..."
                    className="w-full rounded-md border border-oc-border bg-oc-bg px-2 py-1 font-mono text-[11px] font-normal text-oc-text outline-none placeholder:text-oc-muted/60 focus:border-oc-accent"
                  />
                </div>
                <div ref={langListRef} className="max-h-48 overflow-y-auto p-1">
                  {langOptions.length > 0 ? (
                    langOptions.map((opt, idx) => {
                      const active = idx === langActiveIdx;
                      const selected = opt === lang;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onMouseEnter={() => setLangActiveIdx(idx)}
                          onClick={() => selectLanguageAndFocusCode(opt)}
                          className={`flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-[11px] transition ${
                            active
                              ? 'bg-oc-accent text-white'
                              : selected
                                ? 'bg-oc-accent/12 font-semibold text-oc-accent'
                                : 'text-oc-text hover:bg-oc-elevated'
                          }`}
                        >
                          <span>{opt}</span>
                          {selected && !active && (
                            <span className="text-[10px] opacity-75">✓</span>
                          )}
                        </button>
                      );
                    })
                  ) : (
                    <div className="px-2 py-1.5 text-[11px] font-normal text-oc-muted">
                      Enter to use &quot;{langQuery.trim()}&quot;
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <div ref={hostRef} />
    </div>
  );
}
