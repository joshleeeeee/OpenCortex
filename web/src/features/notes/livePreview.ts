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
import { getThemePreset, type ThemePresetId } from '../../themes/presets';
import {
  getCachedMermaidSvg,
  renderMermaidSvg,
  svgToLightboxDataUrl,
} from './mermaidRenderer';

export interface LivePreviewOptions {
  onOpenImage: (resolvedUrl: string, alt: string) => void;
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
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|(?<!\*)\*[^*\s][^*]*?\*(?!\*)|\[[^\]]+\]\([^)]+\))/g;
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

class CodeFenceBadgeWidget extends WidgetType {
  constructor(
    private readonly lang: string,
    private readonly isOpening: boolean,
    private readonly fenceLineNum: number,
    private readonly uiLang: ResolvedLanguage
  ) {
    super();
  }
  eq(other: CodeFenceBadgeWidget): boolean {
    return (
      this.lang === other.lang &&
      this.isOpening === other.isOpening &&
      this.fenceLineNum === other.fenceLineNum &&
      this.uiLang === other.uiLang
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

    const pill = document.createElement('span');
    pill.className = 'oc-cm-code-lang-pill';
    pill.textContent = this.lang || 'code';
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
    return Boolean(target && target.closest('.oc-cm-code-copy-btn'));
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

class ImageWidget extends WidgetType {
  constructor(
    private readonly rawUrl: string,
    private readonly alt: string,
    private readonly nodeFrom: number,
    private readonly nodeTo: number,
    private readonly onOpenImage: (url: string, alt: string) => void,
    private readonly uiLang: ResolvedLanguage
  ) {
    super();
  }
  eq(other: ImageWidget): boolean {
    return (
      this.rawUrl === other.rawUrl &&
      this.alt === other.alt &&
      this.nodeFrom === other.nodeFrom &&
      this.nodeTo === other.nodeTo &&
      this.uiLang === other.uiLang
    );
  }
  toDOM(view: EditorView): HTMLElement {
    const lp = getMessages(this.uiLang).livePreview;
    const wrapper = document.createElement('span');
    wrapper.className = 'oc-cm-image-wrap';
    wrapper.dataset.nodeFrom = String(this.nodeFrom);
    wrapper.dataset.nodeTo = String(this.nodeTo);
    wrapper.dataset.rawUrl = this.rawUrl;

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

    const resolved = resolveAssetUrl(this.rawUrl);
    const img = document.createElement('img');
    img.src = resolved;
    img.alt = this.alt;
    img.loading = 'lazy';
    img.className = 'oc-cm-image';
    img.title = this.alt
      ? formatMessage(lp.imageZoomHintWithAlt, { alt: this.alt })
      : lp.imageZoomHint;
    img.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.onOpenImage(resolved, this.alt);
    });

    wrapper.appendChild(img);
    if (this.alt) {
      const cap = document.createElement('span');
      cap.className = 'oc-cm-image-caption';
      cap.textContent = this.alt;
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
    private readonly url: string
  ) {
    super();
  }
  eq(other: LinkTextWidget): boolean {
    return this.text === other.text && this.url === other.url;
  }
  toDOM(): HTMLElement {
    const a = document.createElement('a');
    a.textContent = this.text;
    a.href = this.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.className = 'oc-cm-link';
    a.addEventListener('click', (e) => {
      e.stopPropagation();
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
        items.push({
          from: line.from,
          to: line.to,
          deco: Decoration.replace({
            widget: new CodeFenceBadgeWidget(lang, opening, lineNum, options.lang),
          }),
        });
      }

      inCodeBlock = !inCodeBlock;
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

    // Headings (# to ######)
    const headingMatch = text.match(/^(#{1,6})\s+/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: `oc-cm-h${level}` }),
        isLine: true,
      });
      if (!lineActive) {
        items.push({
          from: line.from,
          to: line.from + headingMatch[0].length,
          deco: Decoration.replace({}),
        });
      }
    }

    // Blockquote
    const quoteMatch = text.match(/^(\s*>\s?)/);
    if (quoteMatch) {
      items.push({
        from: line.from,
        to: line.from,
        deco: Decoration.line({ class: 'oc-cm-blockquote' }),
        isLine: true,
      });
      if (!lineActive) {
        items.push({
          from: line.from,
          to: line.from + quoteMatch[0].length,
          deco: Decoration.replace({}),
        });
      }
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
          items.push({
            from: start,
            to: end,
            deco: Decoration.replace({
              widget: new ImageWidget(url, alt, start, end, options.onOpenImage, options.lang),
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
            widget: new LinkTextWidget(m.group1 ?? '', (m.group2 ?? '').trim()),
          }),
        });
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

export function createLivePreviewExtension(options: LivePreviewOptions): Extension {
  const field = StateField.define<DecorationSet>({
    create(state) {
      return buildLivePreviewDecorations(state, options);
    },
    update(deco, tr) {
      if (tr.docChanged || tr.selection) {
        return buildLivePreviewDecorations(tr.state, options);
      }
      return deco;
    },
    provide: (f) => EditorView.decorations.from(f),
  });

  return [flashLineField, field];
}

export function createFlashLineExtension(): Extension {
  return [flashLineField];
}
