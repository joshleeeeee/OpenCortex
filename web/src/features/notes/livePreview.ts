import {
  codeFolding,
  foldEffect,
  foldGutter,
  foldService,
  foldable,
  foldedRanges,
  unfoldEffect,
} from '@codemirror/language';
import {
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { formatMessage, getMessages, type ResolvedLanguage } from '../../i18n';
import { resolveAssetUrl } from '../../services/api';
import { openExternalUrl } from '../../services/desktop';
import { getEffectiveUiZoom } from '../../stores/useAppStore';
import { getThemePreset, type ThemePresetId } from '../../themes/presets';
import { codeLanguageOptions } from './codeLanguages';
import {
  getCachedMermaidSvg,
  renderMermaidSvg,
  svgToLightboxDataUrl,
} from './mermaidRenderer';

export interface LinkHoverPayload {
  text: string;
  url: string;
  from: number;
  to: number;
  rect: { left: number; top: number; bottom: number; right: number };
}

export interface LivePreviewOptions {
  onOpenImage: (resolvedUrl: string, alt: string) => void;
  onLinkHover?: (payload: LinkHoverPayload | null) => void;
  lang: ResolvedLanguage;
  presetId: ThemePresetId;
  readOnly?: boolean;
}

const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mov|mkv|ogv|ogg)(\?.*)?$/i;

// Width of one nesting level in the normalized Markdown list indentation.
// Keep in sync with `.oc-cm-list-line` / `.oc-cm-bullet` em values in index.css.
const LIST_INDENT_EM = 1.5;

function leadingWhitespaceWidth(whitespace: string): number {
  let width = 0;
  for (const ch of whitespace) {
    width += ch === '\t' ? 4 : 1;
  }
  return width;
}

// --- Temporary line highlight effect for search result navigation ---
const setFlashLineEffect = StateEffect.define<number | null>();

const flashLineField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const eff of tr.effects) {
      if (eff.is(setFlashLineEffect)) {
        if (eff.value === null) {
          return Decoration.none;
        }
        const lineNum = Math.min(Math.max(1, eff.value), tr.state.doc.lines);
        const line = tr.state.doc.line(lineNum);
        return Decoration.set([
          Decoration.line({ class: 'oc-cm-flash-line' }).range(line.from),
        ]);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

let flashTimer: number | null = null;

export function jumpToLine(view: EditorView, lineNumber: number): void {
  const safeLine = Math.min(Math.max(1, lineNumber), view.state.doc.lines);
  const line = view.state.doc.line(safeLine);

  view.dispatch({
    selection: { anchor: line.from },
    effects: [
      EditorView.scrollIntoView(line.from, { y: 'center' }),
      setFlashLineEffect.of(safeLine),
    ],
  });
  view.focus();

  if (flashTimer !== null) {
    window.clearTimeout(flashTimer);
  }
  flashTimer = window.setTimeout(() => {
    view.dispatch({ effects: setFlashLineEffect.of(null) });
    flashTimer = null;
  }, 1600);
}

// --- Helpers ---
function selectionTouches(state: EditorState, from: number, to: number): boolean {
  for (const range of state.selection.ranges) {
    if (range.from <= to && range.to >= from) {
      return true;
    }
  }
  return false;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|';
      i++;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

type ColumnAlign = 'left' | 'center' | 'right';

function parseTableAlignRow(line: string): ColumnAlign[] | null {
  if (!line.includes('|') && !line.trim().startsWith('-')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: ColumnAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) {
      return null;
    }
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) {
      aligns.push('center');
    } else if (right) {
      aligns.push('right');
    } else {
      aligns.push('left');
    }
  }
  return aligns;
}

function appendInlineMarkdown(parent: HTMLElement, text: string): void {
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|==[^=\n]+==|(?<!\*)\*[^*\s][^*]*?\*(?!\*)|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > lastIndex) {
      parent.appendChild(document.createTextNode(text.slice(lastIndex, m.index)));
    }
    const token = m[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'oc-cm-inline-code';
      code.textContent = token.slice(1, -1);
      parent.appendChild(code);
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const strong = document.createElement('strong');
      strong.textContent = token.slice(2, -2);
      parent.appendChild(strong);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const del = document.createElement('del');
      del.className = 'oc-cm-strike';
      del.textContent = token.slice(2, -2);
      parent.appendChild(del);
    } else if (token.startsWith('==') && token.endsWith('==')) {
      const mark = document.createElement('mark');
      mark.className = 'oc-cm-highlight';
      mark.textContent = token.slice(2, -2);
      parent.appendChild(mark);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const em = document.createElement('em');
      em.textContent = token.slice(1, -1);
      parent.appendChild(em);
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        const a = document.createElement('a');
        a.textContent = linkMatch[1];
        a.href = linkMatch[2].trim();
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.className = 'oc-cm-link';
        a.addEventListener('click', (e) => e.stopPropagation());
        parent.appendChild(a);
      } else {
        parent.appendChild(document.createTextNode(token));
      }
    }
    lastIndex = m.index + token.length;
  }

  if (lastIndex < text.length) {
    parent.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

// --- Widgets ---
class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const outer = document.createElement('div');
    outer.className = 'oc-cm-hr-wrap';
    const hr = document.createElement('hr');
    hr.className = 'oc-cm-hr';
    outer.appendChild(hr);
    return outer;
  }
  eq(): boolean {
    return true;
  }
}

class BulletWidget extends WidgetType {
  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = 'oc-cm-bullet';
    span.textContent = '•';
    return span;
  }
  eq(): boolean {
    return true;
  }
}

// --- Callout & Fold Helpers ---
type CalloutType = 'note' | 'tip' | 'important' | 'warning' | 'caution';

const CALLOUT_HEADER_RE = /^(\s*>\s*)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](.*)$/i;

const CALLOUT_LABELS: Record<CalloutType, { zh: string; en: string; icon: string }> = {
  note: { zh: '说明', en: 'Note', icon: 'ℹ' },
  tip: { zh: '提示', en: 'Tip', icon: '✦' },
  important: { zh: '重要', en: 'Important', icon: '!' },
  warning: { zh: '警告', en: 'Warning', icon: '▲' },
  caution: { zh: '注意', en: 'Caution', icon: '✕' },
};

class CalloutHeaderWidget extends WidgetType {
  constructor(
    private readonly kind: CalloutType,
    private readonly customTitle: string,
    private readonly uiLang: ResolvedLanguage
  ) {
    super();
  }
  eq(other: CalloutHeaderWidget): boolean {
    return (
      this.kind === other.kind &&
      this.customTitle === other.customTitle &&
      this.uiLang === other.uiLang
    );
  }
  toDOM(): HTMLElement {
    const meta = CALLOUT_LABELS[this.kind];
    const header = document.createElement('span');
    header.className = `oc-cm-callout-title oc-cm-callout-title-${this.kind}`;

    const badge = document.createElement('span');
    badge.className = 'oc-cm-callout-icon';
    badge.textContent = meta.icon;
    header.appendChild(badge);

    const label = document.createElement('span');
    label.textContent = this.customTitle || (this.uiLang === 'zh-CN' ? meta.zh : meta.en);
    header.appendChild(label);

    return header;
  }
}

function isLineFoldedAt(state: EditorState, lineTo: number): boolean {
  let folded = false;
  foldedRanges(state).between(lineTo, lineTo, (from) => {
    if (from === lineTo) folded = true;
  });
  return folded;
}

function toggleFoldAtLine(view: EditorView, lineNum: number): void {
  if (lineNum < 1 || lineNum > view.state.doc.lines) return;
  const line = view.state.doc.line(lineNum);
  let unfolded = false;
  foldedRanges(view.state).between(line.from, line.to, (from, to) => {
    if (from >= line.from && from <= line.to) {
      view.dispatch({ effects: unfoldEffect.of({ from, to }) });
      unfolded = true;
    }
  });
  if (unfolded) return;
  const range = foldable(view.state, line.from, line.to);
  if (range) {
    view.dispatch({ effects: foldEffect.of(range) });
  }
}

class HeadingFoldWidget extends WidgetType {
  constructor(
    private readonly lineNum: number,
    private readonly folded: boolean
  ) {
    super();
  }
  eq(other: HeadingFoldWidget): boolean {
    return this.lineNum === other.lineNum && this.folded === other.folded;
  }
  toDOM(view: EditorView): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `oc-cm-fold-btn${this.folded ? ' is-folded' : ''}`;
    btn.textContent = this.folded ? '▸' : '▾';
    btn.setAttribute('aria-label', this.folded ? 'Unfold section' : 'Fold section');
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFoldAtLine(view, this.lineNum);
    });
    return btn;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

let activeCodeLangMenu: HTMLElement | null = null;
function closeCodeLangMenu(): void {
  if (activeCodeLangMenu) {
    activeCodeLangMenu.remove();
    activeCodeLangMenu = null;
  }
}

class CodeFenceBadgeWidget extends WidgetType {
  constructor(
    private readonly lang: string,
    private readonly isOpening: boolean,
    private readonly fenceLineNum: number,
    private readonly uiLang: ResolvedLanguage,
    private readonly folded = false,
    private readonly readOnly = false
  ) {
    super();
  }
  eq(other: CodeFenceBadgeWidget): boolean {
    return (
      this.lang === other.lang &&
      this.isOpening === other.isOpening &&
      this.fenceLineNum === other.fenceLineNum &&
      this.uiLang === other.uiLang &&
      this.folded === other.folded &&
      this.readOnly === other.readOnly
    );
  }
  toDOM(view: EditorView): HTMLElement {
    if (!this.isOpening) {
      const span = document.createElement('span');
      span.className = 'oc-cm-code-fence-hidden';
      span.textContent = '';
      return span;
    }

    const lp = getMessages(this.uiLang).livePreview;
    const header = document.createElement('span');
    header.className = 'oc-cm-code-header';

    const leftGroup = document.createElement('span');
    leftGroup.className = 'oc-cm-code-header-left';

    const dots = document.createElement('span');
    dots.className = 'oc-cm-code-dots';
    dots.setAttribute('aria-hidden', 'true');
    for (const cls of ['oc-cm-dot-red', 'oc-cm-dot-yellow', 'oc-cm-dot-green']) {
      const dot = document.createElement('span');
      dot.className = `oc-cm-code-dot ${cls}`;
      dots.appendChild(dot);
    }
    leftGroup.appendChild(dots);

    // Fold button for code blocks
    const foldBtn = document.createElement('button');
    foldBtn.type = 'button';
    foldBtn.className = `oc-cm-code-fold-btn${this.folded ? ' is-folded' : ''}`;
    foldBtn.textContent = this.folded ? '▸' : '▾';
    foldBtn.title = this.folded ? lp.unfoldCode : lp.foldCode;
    foldBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleFoldAtLine(view, this.fenceLineNum);
    });
    leftGroup.appendChild(foldBtn);

    // Interactive language selector pill
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = `oc-cm-code-lang-pill${this.readOnly ? '' : ' is-interactive'}`;
    pill.textContent = this.lang || 'plain text';
    if (!this.readOnly) {
      pill.title = lp.changeLanguage;
      pill.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
      });
      pill.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeCodeLangMenu();

        const z = getEffectiveUiZoom();
        const rect = pill.getBoundingClientRect();
        const vw = window.innerWidth / z;
        const vh = window.innerHeight / z;
        const rLeft = rect.left / z;
        const rTop = rect.top / z;
        const rBottom = rect.bottom / z;

        const menu = document.createElement('div');
        menu.className = 'oc-cm-lang-menu';
        const left = Math.min(rLeft, vw - 210);
        const openAbove = rBottom + 240 > vh && rTop > 240;
        menu.style.left = `${Math.max(8, left)}px`;
        if (openAbove) {
          menu.style.bottom = `${vh - rTop + 4}px`;
        } else {
          menu.style.top = `${rBottom + 4}px`;
        }

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'oc-cm-lang-search';
        input.placeholder = lp.searchLanguage;
        menu.appendChild(input);

        const listEl = document.createElement('div');
        listEl.className = 'oc-cm-lang-list';
        menu.appendChild(listEl);

        const applyLang = (nextLang: string) => {
          closeCodeLangMenu();
          if (this.fenceLineNum < 1 || this.fenceLineNum > view.state.doc.lines) return;
          const line = view.state.doc.line(this.fenceLineNum);
          const match = line.text.match(/^(\s*(?:`{3,}|~{3,}))(.*)$/);
          if (!match) return;
          const updated = `${match[1]}${nextLang}`;
          view.dispatch({
            changes: { from: line.from, to: line.to, insert: updated },
          });
        };

        const renderOptions = (q: string) => {
          listEl.innerHTML = '';
          const query = q.trim().toLowerCase();
          const filtered = codeLanguageOptions.filter(
            (opt) =>
              !query ||
              opt.label.toLowerCase().includes(query) ||
              opt.id.includes(query) ||
              opt.aliases.some((a) => a.includes(query))
          );
          if (filtered.length === 0 && query) {
            const customBtn = document.createElement('button');
            customBtn.type = 'button';
            customBtn.className = 'oc-cm-lang-item';
            customBtn.textContent = query;
            customBtn.addEventListener('click', () => applyLang(query));
            listEl.appendChild(customBtn);
            return;
          }
          for (const opt of filtered) {
            const btn = document.createElement('button');
            btn.type = 'button';
            const isCurrent =
              opt.id === this.lang.toLowerCase() ||
              (opt.id === '' && !this.lang) ||
              opt.aliases.includes(this.lang.toLowerCase());
            btn.className = `oc-cm-lang-item${isCurrent ? ' is-active' : ''}`;
            btn.innerHTML = `<span>${opt.label}</span><span class="oc-cm-lang-id">${opt.id || 'txt'}</span>`;
            btn.addEventListener('click', () => applyLang(opt.id));
            listEl.appendChild(btn);
          }
        };

        input.addEventListener('input', () => renderOptions(input.value));
        input.addEventListener('keydown', (ke) => {
          if (ke.key === 'Escape') {
            ke.preventDefault();
            closeCodeLangMenu();
          } else if (ke.key === 'Enter') {
            ke.preventDefault();
            const firstBtn = listEl.querySelector('button') as HTMLButtonElement | null;
            firstBtn?.click();
          }
        });

        renderOptions('');
        document.body.appendChild(menu);
        activeCodeLangMenu = menu;
        input.focus();

        const onOutside = (ev: MouseEvent) => {
          if (!menu.contains(ev.target as Node) && ev.target !== pill) {
            closeCodeLangMenu();
            window.removeEventListener('mousedown', onOutside, true);
          }
        };
        window.addEventListener('mousedown', onOutside, true);
      });
    }
    leftGroup.appendChild(pill);

    header.appendChild(leftGroup);

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'oc-cm-code-copy-btn';
    copyBtn.textContent = lp.copy;
    copyBtn.title = lp.copyTitle;

    let resetTimer: number | null = null;
    const handleCopy = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();

      const doc = view.state.doc;
      const startLine = this.fenceLineNum + 1;
      const lines: string[] = [];
      for (let ln = startLine; ln <= doc.lines; ln++) {
        const text = doc.line(ln).text;
        const trimmed = text.trim();
        if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
          break;
        }
        lines.push(text);
      }

      const codeText = lines.join('\n');
      const markCopied = () => {
        copyBtn.textContent = lp.copied;
        copyBtn.classList.add('is-copied');
        if (resetTimer !== null) {
          window.clearTimeout(resetTimer);
        }
        resetTimer = window.setTimeout(() => {
          copyBtn.textContent = lp.copy;
          copyBtn.classList.remove('is-copied');
          resetTimer = null;
        }, 1500);
      };

      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(codeText).then(markCopied).catch(() => {
          const ta = document.createElement('textarea');
          ta.value = codeText;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          try {
            document.execCommand('copy');
            markCopied();
          } finally {
            document.body.removeChild(ta);
          }
        });
      }
    };

    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    copyBtn.addEventListener('click', handleCopy);
    header.appendChild(copyBtn);

    return header;
  }
  ignoreEvent(event: Event): boolean {
    const target = event.target as HTMLElement | null;
    return Boolean(
      target &&
        target.closest('.oc-cm-code-copy-btn, .oc-cm-code-lang-pill, .oc-cm-code-fold-btn')
    );
  }
}

class MathBlockWidget extends WidgetType {
  constructor(
    private readonly latex: string,
    private readonly nodeFrom: number,
    private readonly readOnly = false
  ) {
    super();
  }
  eq(other: MathBlockWidget): boolean {
    return (
      this.latex === other.latex &&
      this.nodeFrom === other.nodeFrom &&
      this.readOnly === other.readOnly
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('div');
    el.className = 'oc-cm-math-block';
    try {
      el.innerHTML = katex.renderToString(this.latex, {
        displayMode: true,
        throwOnError: false,
        strict: 'ignore',
      });
    } catch {
      el.textContent = this.latex;
    }
    if (!this.readOnly) {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: this.nodeFrom } });
        view.focus();
      });
    }
    return el;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class InlineMathWidget extends WidgetType {
  constructor(
    private readonly latex: string,
    private readonly nodeFrom: number,
    private readonly readOnly = false
  ) {
    super();
  }
  eq(other: InlineMathWidget): boolean {
    return (
      this.latex === other.latex &&
      this.nodeFrom === other.nodeFrom &&
      this.readOnly === other.readOnly
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement('span');
    el.className = 'oc-cm-math-inline';
    try {
      el.innerHTML = katex.renderToString(this.latex, {
        displayMode: false,
        throwOnError: false,
        strict: 'ignore',
      });
    } catch {
      el.textContent = `$${this.latex}$`;
    }
    if (!this.readOnly) {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: this.nodeFrom + 1 } });
        view.focus();
      });
    }
    return el;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function findInlineMathMatches(text: string): Array<{ start: number; end: number; latex: string }> {
  const results: Array<{ start: number; end: number; latex: string }> = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] !== '$') {
      i++;
      continue;
    }
    // Skip $$ block delimiter
    if (i + 1 < n && text[i + 1] === '$') {
      i += 2;
      continue;
    }
    // Opening $ must not be followed by whitespace
    if (i + 1 >= n || /\s/.test(text[i + 1])) {
      i++;
      continue;
    }
    let j = i + 1;
    let found = -1;
    while (j < n) {
      if (text[j] === '\\') {
        j += 2;
        continue;
      }
      if (text[j] === '$') {
        // Ignore $$ inside inline scan
        if (j + 1 < n && text[j + 1] === '$') {
          j += 2;
          continue;
        }
        // Closing $ must not be preceded by whitespace and not followed by digit
        const prev = text[j - 1];
        const next = j + 1 < n ? text[j + 1] : '';
        if (!/\s/.test(prev) && !(next && /\d/.test(next))) {
          found = j;
          break;
        }
      }
      j++;
    }
    if (found > i + 1) {
      const latex = text.slice(i + 1, found);
      results.push({ start: i, end: found + 1, latex });
      i = found + 1;
    } else {
      i++;
    }
  }
  return results;
}

class MermaidWidget extends WidgetType {
  constructor(
    private readonly code: string,
    private readonly fromPos: number,
    private readonly presetId: ThemePresetId,
    private readonly uiLang: ResolvedLanguage,
    private readonly onOpenImage: (url: string, alt: string) => void
  ) {
    super();
  }
  eq(other: MermaidWidget): boolean {
    return (
      this.code === other.code &&
      this.fromPos === other.fromPos &&
      this.presetId === other.presetId &&
      this.uiLang === other.uiLang
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const lp = getMessages(this.uiLang).livePreview;
    const preset = getThemePreset(this.presetId);

    const outer = document.createElement('div');
    outer.className = 'oc-cm-mermaid-outer';

    const wrap = document.createElement('div');
    wrap.className = 'oc-cm-mermaid-wrap';
    wrap.title = lp.editSource;

    const actions = document.createElement('div');
    actions.className = 'oc-cm-mermaid-actions';

    let latestSvg = getCachedMermaidSvg(this.code, this.presetId) ?? '';

    const zoomBtn = document.createElement('button');
    zoomBtn.type = 'button';
    zoomBtn.className = 'oc-cm-mermaid-btn';
    zoomBtn.textContent = lp.mermaidZoom;
    zoomBtn.style.display = latestSvg ? 'inline-flex' : 'none';
    zoomBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    zoomBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!latestSvg) return;
      this.onOpenImage(
        svgToLightboxDataUrl(latestSvg, preset.colors.bg),
        lp.mermaidLabel
      );
    });
    actions.appendChild(zoomBtn);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'oc-cm-mermaid-btn';
    editBtn.textContent = lp.editSource;
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.fromPos } });
      view.focus();
    });
    actions.appendChild(editBtn);

    wrap.appendChild(actions);

    const body = document.createElement('div');
    body.className = 'oc-cm-mermaid-canvas';
    wrap.appendChild(body);

    const trimmed = this.code.trim();
    if (!trimmed) {
      const empty = document.createElement('div');
      empty.className = 'oc-cm-mermaid-empty';
      empty.textContent = lp.mermaidEmpty;
      body.appendChild(empty);
    } else if (latestSvg) {
      body.innerHTML = latestSvg;
    } else {
      const loading = document.createElement('div');
      loading.className = 'oc-cm-mermaid-loading';
      loading.textContent = lp.mermaidRendering;
      body.appendChild(loading);

      renderMermaidSvg(this.code, this.presetId)
        .then((svg) => {
          if (!outer.isConnected) return;
          latestSvg = svg;
          body.innerHTML = svg;
          zoomBtn.style.display = 'inline-flex';
          view.requestMeasure();
        })
        .catch((err) => {
          if (!outer.isConnected) return;
          const errBox = document.createElement('div');
          errBox.className = 'oc-cm-mermaid-error';
          const title = document.createElement('div');
          title.className = 'oc-cm-mermaid-error-title';
          title.textContent = lp.mermaidErrorTitle;
          const detail = document.createElement('pre');
          detail.className = 'oc-cm-mermaid-error-detail';
          detail.textContent = err instanceof Error ? err.message : String(err);
          errBox.appendChild(title);
          errBox.appendChild(detail);
          body.innerHTML = '';
          body.appendChild(errBox);
          zoomBtn.style.display = 'none';
          view.requestMeasure();
        });
    }

    wrap.addEventListener('click', (e) => {
      if ((e.target as HTMLElement | null)?.closest('.oc-cm-mermaid-actions')) return;
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.fromPos } });
      view.focus();
    });

    outer.appendChild(wrap);
    return outer;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly pos: number
  ) {
    super();
  }
  eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked && this.pos === other.pos;
  }
  toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'oc-cm-checkbox';
    input.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const target = this.checked ? '[ ]' : '[x]';
      view.dispatch({
        changes: { from: this.pos, to: this.pos + 3, insert: target },
      });
    });
    return input;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class TableWidget extends WidgetType {
  constructor(
    private readonly raw: string,
    private readonly headers: string[],
    private readonly aligns: ColumnAlign[],
    private readonly rows: string[][],
    private readonly fromPos: number,
    private readonly uiLang: ResolvedLanguage
  ) {
    super();
  }
  eq(other: TableWidget): boolean {
    return (
      this.raw === other.raw &&
      this.fromPos === other.fromPos &&
      this.uiLang === other.uiLang
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const lp = getMessages(this.uiLang).livePreview;
    const outer = document.createElement('div');
    outer.className = 'oc-cm-table-outer';

    const wrapper = document.createElement('div');
    wrapper.className = 'oc-cm-table-wrap';
    wrapper.title = lp.editTableTitle;

    const editHint = document.createElement('button');
    editHint.type = 'button';
    editHint.className = 'oc-cm-media-edit-btn';
    editHint.textContent = lp.editTable;
    editHint.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.fromPos } });
      view.focus();
    });
    wrapper.appendChild(editHint);

    const table = document.createElement('table');
    table.className = 'oc-cm-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    this.headers.forEach((cellText, colIdx) => {
      const th = document.createElement('th');
      th.style.textAlign = this.aligns[colIdx] ?? 'left';
      appendInlineMarkdown(th, cellText);
      headRow.appendChild(th);
    });
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const row of this.rows) {
      const tr = document.createElement('tr');
      for (let colIdx = 0; colIdx < this.headers.length; colIdx++) {
        const td = document.createElement('td');
        td.style.textAlign = this.aligns[colIdx] ?? 'left';
        appendInlineMarkdown(td, row[colIdx] ?? '');
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    wrapper.appendChild(table);

    wrapper.addEventListener('click', (e) => {
      // Allow clicking links inside cells without jumping to source mode
      if ((e.target as HTMLElement).closest('a')) return;
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.fromPos } });
      view.focus();
    });

    outer.appendChild(wrapper);
    return outer;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

function parseImageAlt(rawAlt: string): { caption: string; width: number | null } {
  const match = rawAlt.match(/^(.*?)\|(\d{2,4})$/);
  if (!match) {
    return { caption: rawAlt, width: null };
  }
  const w = parseInt(match[2], 10);
  if (!Number.isFinite(w) || w < 60 || w > 2400) {
    return { caption: rawAlt, width: null };
  }
  return { caption: match[1].trim(), width: w };
}

class ImageWidget extends WidgetType {
  constructor(
    private readonly rawUrl: string,
    private readonly alt: string,
    private readonly nodeFrom: number,
    private readonly nodeTo: number,
    private readonly onOpenImage: (url: string, alt: string) => void,
    private readonly uiLang: ResolvedLanguage,
    private readonly readOnly = false
  ) {
    super();
  }
  eq(other: ImageWidget): boolean {
    return (
      this.rawUrl === other.rawUrl &&
      this.alt === other.alt &&
      this.nodeFrom === other.nodeFrom &&
      this.nodeTo === other.nodeTo &&
      this.uiLang === other.uiLang &&
      this.readOnly === other.readOnly
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const lp = getMessages(this.uiLang).livePreview;
    const { caption, width } = parseImageAlt(this.alt);

    const wrapper = document.createElement('span');
    wrapper.className = 'oc-cm-image-wrap';
    wrapper.dataset.nodeFrom = String(this.nodeFrom);
    wrapper.dataset.nodeTo = String(this.nodeTo);
    wrapper.dataset.rawUrl = this.rawUrl;

    const frame = document.createElement('span');
    frame.className = 'oc-cm-image-frame';

    if (!this.readOnly) {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'oc-cm-media-edit-btn';
      editBtn.textContent = lp.editSource;
      editBtn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: this.nodeFrom } });
        view.focus();
      });
      frame.appendChild(editBtn);
    }

    const resolved = resolveAssetUrl(this.rawUrl);
    const img = document.createElement('img');
    img.src = resolved;
    img.alt = caption;
    img.loading = 'lazy';
    img.className = 'oc-cm-image';
    if (width !== null) {
      img.style.width = `${width}px`;
      img.style.maxHeight = 'none';
    }
    img.title = caption
      ? formatMessage(lp.imageZoomHintWithAlt, { alt: caption })
      : lp.imageZoomHint;

    let suppressNextClick = false;
    img.addEventListener('click', (e) => {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this.onOpenImage(resolved, caption);
    });
    frame.appendChild(img);

    if (!this.readOnly) {
      const widthBadge = document.createElement('span');
      widthBadge.className = 'oc-cm-image-width-badge';
      frame.appendChild(widthBadge);

      const handle = document.createElement('span');
      handle.className = 'oc-cm-image-resize-handle';
      handle.title = lp.resizeImageHint;

      const commitWidth = (nextWidth: number | null) => {
        if (this.nodeFrom < 0 || this.nodeTo > view.state.doc.length) return;
        const nextAlt = nextWidth !== null ? (caption ? `${caption}|${nextWidth}` : `|${nextWidth}`) : caption;
        const replacement = `![${nextAlt}](${this.rawUrl})`;
        view.dispatch({
          changes: { from: this.nodeFrom, to: this.nodeTo, insert: replacement },
        });
      };

      handle.addEventListener('dblclick', (e) => {
        e.preventDefault();
        e.stopPropagation();
        commitWidth(null);
      });

      handle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();

        const z = getEffectiveUiZoom();
        const centered = wrapper.closest('[data-center-images="true"] .oc-cm-image-line');
        const startX = e.clientX;
        const startWidth = img.getBoundingClientRect().width / z;
        const maxWidth = Math.max(240, (view.contentDOM.getBoundingClientRect().width / z) - 56);
        let latestWidth = Math.round(startWidth);

        wrapper.classList.add('is-resizing');
        widthBadge.textContent = `${latestWidth}px`;

        const onMove = (me: MouseEvent) => {
          const dx = (me.clientX - startX) / z;
          latestWidth = Math.round(Math.min(maxWidth, Math.max(120, startWidth + dx * (centered ? 2 : 1))));
          img.style.width = `${latestWidth}px`;
          img.style.maxHeight = 'none';
          widthBadge.textContent = `${latestWidth}px`;
        };

        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          wrapper.classList.remove('is-resizing');
          suppressNextClick = true;
          window.setTimeout(() => {
            suppressNextClick = false;
          }, 100);
          if (Math.abs(latestWidth - Math.round(startWidth)) >= 4) {
            commitWidth(latestWidth);
          }
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });

      frame.appendChild(handle);
    }

    wrapper.appendChild(frame);
    if (caption) {
      const cap = document.createElement('span');
      cap.className = 'oc-cm-image-caption';
      cap.textContent = caption;
      wrapper.appendChild(cap);
    }
    return wrapper;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class VideoWidget extends WidgetType {
  constructor(
    private readonly rawUrl: string,
    private readonly nodeFrom: number,
    private readonly uiLang: ResolvedLanguage
  ) {
    super();
  }
  eq(other: VideoWidget): boolean {
    return (
      this.rawUrl === other.rawUrl &&
      this.nodeFrom === other.nodeFrom &&
      this.uiLang === other.uiLang
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const lp = getMessages(this.uiLang).livePreview;
    const wrapper = document.createElement('div');
    wrapper.className = 'oc-cm-video-wrap';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'oc-cm-media-edit-btn';
    editBtn.textContent = lp.editSource;
    editBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      view.dispatch({ selection: { anchor: this.nodeFrom } });
      view.focus();
    });
    wrapper.appendChild(editBtn);

    const video = document.createElement('video');
    video.src = resolveAssetUrl(this.rawUrl);
    video.controls = true;
    video.preload = 'metadata';
    video.playsInline = true;
    video.className = 'oc-cm-video';

    wrapper.appendChild(video);
    return wrapper;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

class LinkTextWidget extends WidgetType {
  constructor(
    private readonly text: string,
    private readonly url: string,
    private readonly nodeFrom: number,
    private readonly nodeTo: number,
    private readonly readOnly: boolean,
    private readonly onLinkHover?: (payload: LinkHoverPayload | null) => void
  ) {
    super();
  }
  eq(other: LinkTextWidget): boolean {
    return (
      this.text === other.text &&
      this.url === other.url &&
      this.nodeFrom === other.nodeFrom &&
      this.nodeTo === other.nodeTo &&
      this.readOnly === other.readOnly
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const a = document.createElement('a');
    a.textContent = this.text;
    a.href = this.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'oc-cm-link';

    if (this.onLinkHover) {
      a.addEventListener('mouseenter', () => {
        const rect = a.getBoundingClientRect();
        this.onLinkHover?.({
          text: this.text,
          url: this.url,
          from: this.nodeFrom,
          to: this.nodeTo,
          rect: {
            left: rect.left,
            top: rect.top,
            bottom: rect.bottom,
            right: rect.right,
          },
        });
      });
      a.addEventListener('mouseleave', () => {
        this.onLinkHover?.(null);
      });
    }

    a.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.readOnly || e.ctrlKey || e.metaKey) {
        void openExternalUrl(this.url);
      } else {
        view.dispatch({ selection: { anchor: this.nodeFrom } });
        view.focus();
      }
    });
    return a;
  }
  ignoreEvent(): boolean {
    return true;
  }
}

// --- Bounded LRU cache for per-line inline Markdown regex parsing ---
interface ParsedInlineMatch {
  offset: number;
  length: number;
  group1?: string;
  group2?: string;
}

interface ParsedInlineLine {
  images: ParsedInlineMatch[];
  codes: ParsedInlineMatch[];
  links: ParsedInlineMatch[];
  highlights: ParsedInlineMatch[];
  bolds: ParsedInlineMatch[];
  strikes: ParsedInlineMatch[];
  italics: ParsedInlineMatch[];
}

const INLINE_CACHE_LIMIT = 2000;
const inlineLineCache = new Map<string, ParsedInlineLine>();

function execAll(re: RegExp, text: string): ParsedInlineMatch[] {
  const out: ParsedInlineMatch[] = [];
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({
      offset: m.index,
      length: m[0].length,
      group1: m[1],
      group2: m[2],
    });
  }
  return out;
}

function getParsedInlineLine(text: string): ParsedInlineLine {
  const cached = inlineLineCache.get(text);
  if (cached) {
    // Refresh LRU order
    inlineLineCache.delete(text);
    inlineLineCache.set(text, cached);
    return cached;
  }

  const parsed: ParsedInlineLine = {
    images: text.includes('![') ? execAll(/!\[([^\]]*)\]\(([^)]+)\)/g, text) : [],
    codes: text.includes('`') ? execAll(/`([^`]+)`/g, text) : [],
    links: text.includes('](') ? execAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g, text) : [],
    highlights: text.includes('==') ? execAll(/==([^=\n]+)==/g, text) : [],
    bolds: text.includes('**') ? execAll(/\*\*([^*]+)\*\*/g, text) : [],
    strikes: text.includes('~~') ? execAll(/~~([^~]+)~~/g, text) : [],
    italics: text.includes('*') ? execAll(/(?<!\*)\*([^*\s][^*]*?)\*(?!\*)/g, text) : [],
  };

  if (inlineLineCache.size >= INLINE_CACHE_LIMIT) {
    const oldestKey = inlineLineCache.keys().next().value;
    if (oldestKey !== undefined) {
      inlineLineCache.delete(oldestKey);
    }
  }
  inlineLineCache.set(text, parsed);
  return parsed;
}

// --- Decoration helper (StateField-safe so block: true multi-line tables work!) ---
interface DecoItem {
  from: number;
  to: number;
  deco: Decoration;
  isLine?: boolean;
}

function buildLivePreviewDecorations(
  state: EditorState,
  options: LivePreviewOptions
): DecorationSet {
  const items: DecoItem[] = [];
  const doc = state.doc;
  const isActive = (from: number, to: number) =>
    !options.readOnly && selectionTouches(state, from, to);

  let inCodeBlock = false;
  let activeCalloutKind: CalloutType | null = null;
  let lineNum = 1;
  // Stack of raw indentation widths for the current list, used to normalize
  // nested list indentation (2-space, 4-space, tabs all render consistently).
  const listIndentStack: number[] = [];
  const resetListIndent = () => {
    listIndentStack.length = 0;
  };

  while (lineNum <= doc.lines) {
    const line = doc.line(lineNum);
    const text = line.text;
    const trimmed = text.trim();

    // Fenced code blocks (including live Mermaid diagram rendering)
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const opening = !inCodeBlock;
      const lang = opening ? trimmed.slice(3).trim() : '';

      // Render closed ```mermaid blocks as interactive SVG diagrams when cursor is outside
      if (opening && lang.toLowerCase() === 'mermaid') {
        const fenceMarker = trimmed.startsWith('~~~') ? '~~~' : '```';
        let endLineNum = -1;
        for (let ln = lineNum + 1; ln <= doc.lines; ln++) {
          if (doc.line(ln).text.trim().startsWith(fenceMarker)) {
            endLineNum = ln;
            break;
          }
        }
        if (endLineNum > lineNum) {
          const blockFrom = line.from;
          const blockTo = doc.line(endLineNum).to;
          if (!isActive(blockFrom, blockTo)) {
            const innerLines: string[] = [];
            for (let ln = lineNum + 1; ln < endLineNum; ln++) {
              innerLines.push(doc.line(ln).text);
            }
            items.push({
              from: blockFrom,
              to: blockTo,
              deco: Decoration.replace({
                widget: new MermaidWidget(
                  innerLines.join('\n'),
                  blockFrom,
                  options.presetId,
                  options.lang,
                  options.onOpenImage
                ),
                block: true,
              }),
            });
            resetListIndent();
            lineNum = endLineNum + 1;
            continue;
          }
        }
      }

      const lineActive = isActive(line.from, line.to);

      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({
          class: opening
            ? 'oc-cm-code-fence oc-cm-code-fence-open'
            : 'oc-cm-code-fence oc-cm-code-fence-close',
        }),
        isLine: true,
      });

      if (!lineActive) {
        const codeFolded = opening && isLineFoldedAt(state, line.to);
        items.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({
            widget: new CodeFenceBadgeWidget(
              lang,
              opening,
              lineNum,
              options.lang,
              codeFolded,
              Boolean(options.readOnly)
            ),
          }),
        });
      }

      inCodeBlock = !inCodeBlock;
      activeCalloutKind = null;
      resetListIndent();
      lineNum++;
      continue;
    }

    if (inCodeBlock) {
      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: 'oc-cm-code-line' }),
        isLine: true,
      });
      resetListIndent();
      lineNum++;
      continue;
    }

    // Block LaTeX math: $$ ... $$ (single-line or multi-line)
    if (trimmed.startsWith('$$')) {
      // Single-line: $$ expr $$
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        const inner = trimmed.slice(2, -2).trim();
        if (inner && !isActive(line.from, line.to)) {
          items.push({
            from: line.from,
            to: line.to,
            deco: Decoration.replace({
              widget: new MathBlockWidget(inner, line.from, options.readOnly),
              block: true,
            }),
          });
          resetListIndent();
          lineNum++;
          continue;
        }
      } else {
        // Multi-line block math
        let endLineNum = -1;
        for (let ln = lineNum + 1; ln <= doc.lines; ln++) {
          if (doc.line(ln).text.trim().endsWith('$$')) {
            endLineNum = ln;
            break;
          }
        }
        if (endLineNum > lineNum) {
          const blockFrom = line.from;
          const blockTo = doc.line(endLineNum).to;
          if (!isActive(blockFrom, blockTo)) {
            const innerParts: string[] = [];
            const firstRest = trimmed.slice(2).trim();
            if (firstRest) innerParts.push(firstRest);
            for (let ln = lineNum + 1; ln < endLineNum; ln++) {
              innerParts.push(doc.line(ln).text);
            }
            const lastTrimmed = doc.line(endLineNum).text.trim();
            const lastHead = lastTrimmed.slice(0, -2).trim();
            if (lastHead) innerParts.push(lastHead);
            const inner = innerParts.join('\n').trim();
            if (inner) {
              items.push({
                from: blockFrom,
                to: blockTo,
                deco: Decoration.replace({
                  widget: new MathBlockWidget(inner, blockFrom, options.readOnly),
                  block: true,
                }),
              });
              resetListIndent();
              lineNum = endLineNum + 1;
              continue;
            }
          } else {
            // Cursor is inside the math block — keep raw source highlighted gently
            for (let ln = lineNum; ln <= endLineNum; ln++) {
              const l = doc.line(ln);
              items.push({
                from: l.from,
                to: l.from,
                deco: Decoration.line({ class: 'oc-cm-code-line' }),
                isLine: true,
              });
            }
            resetListIndent();
            lineNum = endLineNum + 1;
            continue;
          }
        }
      }
    }

    // GFM Tables (contiguous block: header + separator + 0+ body rows)
    if (text.includes('|') && lineNum + 1 <= doc.lines) {
      const sepLine = doc.line(lineNum + 1);
      const aligns = parseTableAlignRow(sepLine.text);
      if (aligns && aligns.length >= 1) {
        const headers = splitTableRow(text);
        let endLineNum = lineNum + 1;
        const bodyRows: string[][] = [];
        while (endLineNum + 1 <= doc.lines) {
          const nextLine = doc.line(endLineNum + 1);
          if (!nextLine.text.trim() || !nextLine.text.includes('|')) {
            break;
          }
          bodyRows.push(splitTableRow(nextLine.text));
          endLineNum++;
        }
        const tableFrom = line.from;
        const tableTo = doc.line(endLineNum).to;
        if (!isActive(tableFrom, tableTo)) {
          const raw = doc.sliceString(tableFrom, tableTo);
          items.push({
            from: tableFrom,
            to: tableTo,
            deco: Decoration.replace({
              widget: new TableWidget(raw, headers, aligns, bodyRows, tableFrom, options.lang),
              block: true,
            }),
          });
          resetListIndent();
          lineNum = endLineNum + 1;
          continue;
        }
      }
    }

    const lineActive = isActive(line.from, line.to);

    // Horizontal rule
    if (/^\s*([-*_]){3,}\s*$/.test(text)) {
      if (!lineActive) {
        items.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({ widget: new HrWidget() }),
        });
      }
      resetListIndent();
      lineNum++;
      continue;
    }

    // Standalone HTML5 <video ... src="url" ...></video>
    const videoTagMatch = text.match(/<video[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/video>/i);
    if (videoTagMatch && videoTagMatch.index !== undefined) {
      const start = line.from + videoTagMatch.index;
      const end = start + videoTagMatch[0].length;
      if (!isActive(start, end)) {
        items.push({
          from: start,
          to: end,
          deco: Decoration.replace({
            widget: new VideoWidget(videoTagMatch[1], start, options.lang),
          }),
        });
      }
      resetListIndent();
      lineNum++;
      continue;
    }

    // Headings (# to ######) with inline fold chevron
    const headingMatch = text.match(/^(#{1,6})\s+/);
    if (headingMatch) {
      activeCalloutKind = null;
      const level = headingMatch[1].length;
      const headingFolded = isLineFoldedAt(state, line.to);
      const canFoldHeading = headingFolded || foldable(state, line.from, line.to) !== null;
      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: `oc-cm-h${level} oc-cm-heading-line` }),
        isLine: true,
      });
      if (canFoldHeading) {
        items.push({
          from: line.from,
          to: line.from,
          deco: Decoration.widget({
            widget: new HeadingFoldWidget(lineNum, headingFolded),
            side: -1,
          }),
        });
      }
      if (!lineActive) {
        items.push({
          from: line.from,
          to: line.from + headingMatch[0].length,
          deco: Decoration.replace({}),
        });
      }
    }

    // Callout (> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION]) or standard Blockquote
    const calloutHeaderMatch = text.match(CALLOUT_HEADER_RE);
    const quoteMatch = text.match(/^(\s*>\s?)/);
    if (calloutHeaderMatch) {
      const kind = calloutHeaderMatch[2].toLowerCase() as CalloutType;
      activeCalloutKind = kind;
      const nextIsQuote =
        lineNum + 1 <= doc.lines && /^\s*>\s?/.test(doc.line(lineNum + 1).text);
      const customTitle = calloutHeaderMatch[3].trim();
      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({
          class: `oc-cm-callout oc-cm-callout-${kind} oc-cm-callout-first${nextIsQuote ? '' : ' oc-cm-callout-last'}`,
        }),
        isLine: true,
      });
      if (!lineActive) {
        items.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({
            widget: new CalloutHeaderWidget(kind, customTitle, options.lang),
          }),
        });
      }
      resetListIndent();
      lineNum++;
      continue;
    } else if (quoteMatch) {
      if (activeCalloutKind) {
        const nextIsQuote =
          lineNum + 1 <= doc.lines &&
          /^\s*>\s?/.test(doc.line(lineNum + 1).text) &&
          !CALLOUT_HEADER_RE.test(doc.line(lineNum + 1).text);
        items.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({
            class: `oc-cm-callout oc-cm-callout-${activeCalloutKind}${nextIsQuote ? '' : ' oc-cm-callout-last'}`,
          }),
          isLine: true,
        });
      } else {
        items.push({
          from: line.from,
          to: line.from,
          deco: Decoration.line({ class: 'oc-cm-blockquote' }),
          isLine: true,
        });
      }
      if (!lineActive) {
        items.push({
          from: line.from,
          to: line.from + quoteMatch[0].length,
          deco: Decoration.replace({}),
        });
      }
    } else {
      activeCalloutKind = null;
    }

    // List indentation normalization (unordered & task lists)
    const leadingWsMatch = text.match(/^\s*/);
    const leadingWs = leadingWsMatch ? leadingWsMatch[0] : '';
    const leadingWsLen = leadingWs.length;

    const taskMatch = text.match(/^(\s*[-*+]\s+)(\[[ xX]\])(?=\s|$)/);
    const bulletMatch = taskMatch ? null : text.match(/^(\s*)([-*+])(\s+)/);
    const orderedMatch = text.match(/^(\s*)(\d+[.)])(\s+)/);

    if (taskMatch || bulletMatch || orderedMatch) {
      const indentWidth = leadingWhitespaceWidth(leadingWs);
      while (
        listIndentStack.length > 0 &&
        listIndentStack[listIndentStack.length - 1] > indentWidth
      ) {
        listIndentStack.pop();
      }
      if (
        listIndentStack.length === 0 ||
        listIndentStack[listIndentStack.length - 1] < indentWidth
      ) {
        listIndentStack.push(indentWidth);
      }
    } else if (trimmed !== '' && leadingWsLen === 0) {
      resetListIndent();
    }

    const listDepth = Math.max(0, listIndentStack.length - 1);
    const listLineStyle = `--oc-cm-list-depth: ${listDepth}; --oc-cm-list-step: ${LIST_INDENT_EM}em;`;
    const addListLineDecoration = (extraClass?: string) => {
      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({
          class: extraClass
            ? `oc-cm-list-line ${extraClass}`
            : 'oc-cm-list-line',
          attributes: { style: listLineStyle },
        }),
        isLine: true,
      });
    };
    const hideLeadingWhitespace = () => {
      if (leadingWsLen === 0) return;
      items.push({
        from: line.from,
        to: line.from + leadingWsLen,
        deco: Decoration.replace({}),
      });
    };

    // Interactive Task List checkboxes (- [ ] / - [x])
    if (taskMatch) {
      const boxPos = line.from + taskMatch[1].length;
      const checked = taskMatch[2].toLowerCase() === '[x]';
      addListLineDecoration(checked ? 'oc-cm-task-done' : undefined);
      hideLeadingWhitespace();
      if (!isActive(boxPos, boxPos + 3)) {
        items.push({
          from: boxPos,
          to: boxPos + 3,
          deco: Decoration.replace({
            widget: new CheckboxWidget(checked, boxPos),
          }),
        });
      }
      // Also hide the preceding "- " marker when not editing it
      const markerStart = line.from + leadingWsLen;
      const markerEnd = boxPos;
      if (!isActive(markerStart, markerEnd)) {
        items.push({
          from: markerStart,
          to: markerEnd,
          deco: Decoration.replace({}),
        });
      }
    } else if (bulletMatch) {
      // Unordered list bullet (- / * / + )
      const markerFrom = line.from + leadingWsLen;
      const markerTo = markerFrom + bulletMatch[2].length;
      const markerEnd = markerTo + bulletMatch[3].length;
      addListLineDecoration();
      hideLeadingWhitespace();
      if (!isActive(markerFrom, markerEnd)) {
        items.push({
          from: markerFrom,
          to: markerEnd,
          deco: Decoration.replace({ widget: new BulletWidget() }),
        });
      }
    }

    // Inline patterns (LRU cached per raw line; skip ranges claimed by earlier tokens)
    const parsed = getParsedInlineLine(text);
    const claimed: Array<[number, number]> = [];
    const isClaimed = (s: number, e: number) =>
      claimed.some(([cs, ce]) => s < ce && e > cs);
    const claim = (s: number, e: number) => claimed.push([s, e]);

    // 1. Images & markdown video embeds: ![alt](url)
    for (const m of parsed.images) {
      const start = line.from + m.offset;
      const end = start + m.length;
      const alt = m.group1 ?? '';
      const url = (m.group2 ?? '').trim();
      if (!isActive(start, end)) {
        claim(start, end);
        if (VIDEO_EXT_RE.test(url)) {
          items.push({
            from: start,
            to: end,
            deco: Decoration.replace({ widget: new VideoWidget(url, start, options.lang) }),
          });
        } else {
          if (text.trim().length === m.length) {
            items.push({
              from: line.from,
              to: line.from,
              deco: Decoration.line({ class: 'oc-cm-image-line' }),
              isLine: true,
            });
          }
          items.push({
            from: start,
            to: end,
            deco: Decoration.replace({
              widget: new ImageWidget(
                url,
                alt,
                start,
                end,
                options.onOpenImage,
                options.lang,
                Boolean(options.readOnly)
              ),
            }),
          });
        }
      }
    }

    // 2. Inline code: `code`
    for (const m of parsed.codes) {
      const start = line.from + m.offset;
      const end = start + m.length;
      if (isClaimed(start, end)) continue;
      claim(start, end);
      items.push({
        from: start + 1,
        to: end - 1,
        deco: Decoration.mark({ class: 'oc-cm-inline-code' }),
      });
      if (!isActive(start, end)) {
        items.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
        items.push({ from: end - 1, to: end, deco: Decoration.replace({}) });
      }
    }

    // 2b. Inline LaTeX math: $expr$
    for (const mm of findInlineMathMatches(text)) {
      const start = line.from + mm.start;
      const end = line.from + mm.end;
      if (isClaimed(start, end)) continue;
      claim(start, end);
      if (!isActive(start, end)) {
        items.push({
          from: start,
          to: end,
          deco: Decoration.replace({
            widget: new InlineMathWidget(mm.latex, start, options.readOnly),
          }),
        });
      } else {
        items.push({
          from: start,
          to: end,
          deco: Decoration.mark({ class: 'oc-cm-math-source' }),
        });
      }
    }

    // 3. Links: [text](url)
    for (const m of parsed.links) {
      const start = line.from + m.offset;
      const end = start + m.length;
      if (isClaimed(start, end)) continue;
      if (!isActive(start, end)) {
        claim(start, end);
        items.push({
          from: start,
          to: end,
          deco: Decoration.replace({
            widget: new LinkTextWidget(
              m.group1 ?? '',
              (m.group2 ?? '').trim(),
              start,
              end,
              Boolean(options.readOnly),
              options.onLinkHover
            ),
          }),
        });
      }
    }

    // 3b. Highlight: ==text==
    for (const m of parsed.highlights) {
      const start = line.from + m.offset;
      const end = start + m.length;
      if (isClaimed(start, end)) continue;
      items.push({
        from: start + 2,
        to: end - 2,
        deco: Decoration.mark({ class: 'oc-cm-highlight' }),
      });
      if (!isActive(start, end)) {
        items.push({ from: start, to: start + 2, deco: Decoration.replace({}) });
        items.push({ from: end - 2, to: end, deco: Decoration.replace({}) });
      }
    }

    // 4. Bold: **text**
    for (const m of parsed.bolds) {
      const start = line.from + m.offset;
      const end = start + m.length;
      if (isClaimed(start, end)) continue;
      items.push({
        from: start + 2,
        to: end - 2,
        deco: Decoration.mark({ class: 'oc-cm-bold' }),
      });
      if (!isActive(start, end)) {
        items.push({ from: start, to: start + 2, deco: Decoration.replace({}) });
        items.push({ from: end - 2, to: end, deco: Decoration.replace({}) });
      }
    }

    // 5. Strikethrough: ~~text~~
    for (const m of parsed.strikes) {
      const start = line.from + m.offset;
      const end = start + m.length;
      if (isClaimed(start, end)) continue;
      items.push({
        from: start + 2,
        to: end - 2,
        deco: Decoration.mark({ class: 'oc-cm-strike' }),
      });
      if (!isActive(start, end)) {
        items.push({ from: start, to: start + 2, deco: Decoration.replace({}) });
        items.push({ from: end - 2, to: end, deco: Decoration.replace({}) });
      }
    }

    // 6. Italic: *text*
    for (const m of parsed.italics) {
      const start = line.from + m.offset;
      const end = start + m.length;
      if (isClaimed(start, end)) continue;
      items.push({
        from: start + 1,
        to: end - 1,
        deco: Decoration.mark({ class: 'oc-cm-italic' }),
      });
      if (!isActive(start, end)) {
        items.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
        items.push({ from: end - 1, to: end, deco: Decoration.replace({}) });
      }
    }

    lineNum++;
  }

  // Sort strictly as required by RangeSetBuilder
  items.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from;
    if (a.isLine !== b.isLine) return a.isLine ? -1 : 1;
    return a.to - b.to;
  });

  const builder = new RangeSetBuilder<Decoration>();
  for (const item of items) {
    if (item.isLine) {
      builder.add(item.from, item.from, item.deco);
    } else if (item.from <= item.to) {
      builder.add(item.from, item.to, item.deco);
    }
  }
  return builder.finish();
}

// --- Markdown Heading & Fenced Code Block Folding ---
const markdownFoldService = foldService.of((state, lineStart) => {
  const doc = state.doc;
  const line = doc.lineAt(lineStart);
  const text = line.text;
  const trimmed = text.trim();

  // 1. Fenced code block fold (``` or ~~~)
  if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
    const marker = trimmed.startsWith('~~~') ? '~~~' : '```';
    // Ensure this is an opening fence (even number of previous fences)
    let inFence = false;
    for (let ln = 1; ln < line.number; ln++) {
      const t = doc.line(ln).text.trim();
      if (t.startsWith('```') || t.startsWith('~~~')) inFence = !inFence;
    }
    if (!inFence) {
      for (let ln = line.number + 1; ln <= doc.lines; ln++) {
        if (doc.line(ln).text.trim().startsWith(marker)) {
          return { from: line.to, to: doc.line(ln).to };
        }
      }
    }
    return null;
  }

  // 2. Heading section fold (# to ######)
  const headingMatch = text.match(/^(#{1,6})\s+/);
  if (headingMatch) {
    const level = headingMatch[1].length;
    let inFence = false;
    let lastContentLine = line.number;
    for (let ln = line.number + 1; ln <= doc.lines; ln++) {
      const curText = doc.line(ln).text;
      const curTrimmed = curText.trim();
      if (curTrimmed.startsWith('```') || curTrimmed.startsWith('~~~')) {
        inFence = !inFence;
      }
      if (!inFence) {
        const nextHeading = curText.match(/^(#{1,6})\s+/);
        if (nextHeading && nextHeading[1].length <= level) {
          break;
        }
      }
      if (curTrimmed !== '') {
        lastContentLine = ln;
      }
    }
    if (lastContentLine > line.number) {
      return { from: line.to, to: doc.line(lastContentLine).to };
    }
  }

  return null;
});

export function createMarkdownFoldExtension(includeGutter = false): Extension {
  const exts: Extension[] = [
    markdownFoldService,
    codeFolding({ placeholderText: '···' }),
  ];
  if (includeGutter) {
    exts.push(
      foldGutter({
        openText: '▾',
        closedText: '▸',
      })
    );
  }
  return exts;
}

export function createLivePreviewExtension(options: LivePreviewOptions): Extension {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildLivePreviewDecorations(state, options);
    },
    update(deco, tr) {
      const foldChanged = tr.effects.some(
        (e) => e.is(foldEffect) || e.is(unfoldEffect)
      );
      if (tr.docChanged || tr.selection || foldChanged) {
        return buildLivePreviewDecorations(tr.state, options);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  return [flashLineField, createMarkdownFoldExtension(false), field];
}

export function createFlashLineExtension(): Extension {
  return [flashLineField, createMarkdownFoldExtension(true)];
}
