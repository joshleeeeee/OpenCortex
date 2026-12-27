import type { ChangeSpec, EditorState, Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';

// --- 1. Smart HTML -> Markdown Converter (for rich-text paste) ---

const RICH_HTML_TAG_RE =
  /<(h[1-6]|strong|b|em|i|del|s|strike|mark|code|pre|a|ul|ol|li|blockquote|table|hr|img)\b/i;

function normalizeInlineWhitespace(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t\n]+/g, ' ');
}

function escapeTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
}

function convertChildren(node: Node, ctx: { listDepth: number; inPre: boolean }): string {
  let out = '';
  node.childNodes.forEach((child) => {
    out += convertNode(child, ctx);
  });
  return out;
}

function convertTable(tableEl: HTMLElement): string {
  const rows: string[][] = [];
  const trEls = Array.from(tableEl.querySelectorAll('tr'));
  for (const tr of trEls) {
    const cells = Array.from(tr.children).filter(
      (c) => c.tagName === 'TH' || c.tagName === 'TD'
    );
    if (cells.length === 0) continue;
    rows.push(
      cells.map((cell) => escapeTableCell(convertChildren(cell, { listDepth: 0, inPre: false })))
    );
  }
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  if (colCount === 0) return '';

  const padRow = (r: string[]) => {
    const padded = r.slice();
    while (padded.length < colCount) padded.push('');
    return `| ${padded.join(' | ')} |`;
  };

  const header = padRow(rows[0]);
  const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
  const body = rows.slice(1).map(padRow);
  return `\n\n${[header, sep, ...body].join('\n')}\n\n`;
}

function convertList(listEl: HTMLElement, ordered: boolean, listDepth: number): string {
  const indent = '  '.repeat(listDepth);
  const startAttr = ordered ? parseInt(listEl.getAttribute('start') || '1', 10) : 1;
  let index = Number.isFinite(startAttr) ? startAttr : 1;
  const lines: string[] = [];

  Array.from(listEl.children).forEach((child) => {
    if (child.tagName !== 'LI') return;
    const li = child as HTMLElement;

    // Detect checkbox inside task list item
    const checkbox = li.querySelector(':scope > input[type="checkbox"]') as HTMLInputElement | null;
    let checkboxPrefix = '';
    if (checkbox) {
      checkboxPrefix = checkbox.checked ? '[x] ' : '[ ] ';
    }

    const nestedParts: string[] = [];
    let inlineText = '';
    li.childNodes.forEach((n) => {
      if (n === checkbox) return;
      if (n.nodeType === Node.ELEMENT_NODE) {
        const tag = (n as HTMLElement).tagName;
        if (tag === 'UL' || tag === 'OL') {
          const nested = convertList(n as HTMLElement, tag === 'OL', listDepth + 1).trimEnd();
          if (nested) nestedParts.push(nested);
          return;
        }
      }
      inlineText += convertNode(n, { listDepth: listDepth + 1, inPre: false });
    });

    const cleaned = inlineText.replace(/\n+/g, ' ').trim();
    const marker = ordered ? `${index++}. ` : '- ';
    lines.push(`${indent}${marker}${checkboxPrefix}${cleaned}`);
    for (const np of nestedParts) {
      lines.push(np);
    }
  });

  if (lines.length === 0) return '';
  return listDepth === 0 ? `\n\n${lines.join('\n')}\n\n` : `\n${lines.join('\n')}`;
}

function convertNode(node: Node, ctx: { listDepth: number; inPre: boolean }): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = node.textContent ?? '';
    return ctx.inPre ? raw : normalizeInlineWhitespace(raw);
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return '';

  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();

  if (
    tag === 'SCRIPT' ||
    tag === 'STYLE' ||
    tag === 'NOSCRIPT' ||
    tag === 'META' ||
    tag === 'LINK' ||
    tag === 'HEAD' ||
    tag === 'TITLE'
  ) {
    return '';
  }

  switch (tag) {
    case 'BR':
      return ctx.inPre ? '\n' : '\n';
    case 'HR':
      return '\n\n---\n\n';
    case 'H1':
    case 'H2':
    case 'H3':
    case 'H4':
    case 'H5':
    case 'H6': {
      const level = Number(tag[1]);
      const text = convertChildren(el, ctx).replace(/\n+/g, ' ').trim();
      return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
    }
    case 'STRONG':
    case 'B': {
      const text = convertChildren(el, ctx).trim();
      return text ? `**${text}**` : '';
    }
    case 'EM':
    case 'I': {
      const text = convertChildren(el, ctx).trim();
      return text ? `*${text}*` : '';
    }
    case 'DEL':
    case 'S':
    case 'STRIKE': {
      const text = convertChildren(el, ctx).trim();
      return text ? `~~${text}~~` : '';
    }
    case 'MARK': {
      const text = convertChildren(el, ctx).trim();
      return text ? `==${text}==` : '';
    }
    case 'CODE': {
      if (ctx.inPre) {
        return el.textContent ?? '';
      }
      const text = (el.textContent ?? '').replace(/\r?\n/g, ' ');
      if (!text) return '';
      if (text.includes('`')) {
        return `\`\` ${text} \`\``;
      }
      return `\`${text}\``;
    }
    case 'PRE': {
      const codeEl = el.querySelector('code');
      const cls = `${el.className || ''} ${codeEl?.className || ''}`;
      const langMatch = cls.match(/(?:language|lang)-([a-zA-Z0-9_+#-]+)/i);
      const lang = langMatch ? langMatch[1].toLowerCase() : '';
      const raw = (codeEl ? codeEl.textContent : el.textContent) ?? '';
      const trimmed = raw.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
      return `\n\n\`\`\`${lang}\n${trimmed}\n\`\`\`\n\n`;
    }
    case 'A': {
      const href = el.getAttribute('href')?.trim() ?? '';
      const text = convertChildren(el, ctx).replace(/\n+/g, ' ').trim();
      if (!href || href.startsWith('javascript:')) return text;
      if (!text) return href;
      if (text === href) return href;
      return `[${text}](${href})`;
    }
    case 'IMG': {
      const src = el.getAttribute('src')?.trim() ?? '';
      const alt = (el.getAttribute('alt') ?? '').replace(/[[\]]/g, '').trim();
      if (!src || src.startsWith('data:')) return alt;
      return `![${alt}](${src})`;
    }
    case 'BLOCKQUOTE': {
      const inner = convertChildren(el, ctx).trim();
      if (!inner) return '';
      const quoted = inner
        .split('\n')
        .map((line) => (line.trim() ? `> ${line}` : '>'))
        .join('\n');
      return `\n\n${quoted}\n\n`;
    }
    case 'UL':
      return convertList(el, false, ctx.listDepth);
    case 'OL':
      return convertList(el, true, ctx.listDepth);
    case 'TABLE':
      return convertTable(el);
    case 'P':
    case 'DIV':
    case 'SECTION':
    case 'ARTICLE':
    case 'HEADER':
    case 'FOOTER': {
      const inner = convertChildren(el, ctx).trim();
      return inner ? `\n\n${inner}\n\n` : '';
    }
    default:
      return convertChildren(el, ctx);
  }
}

/**
 * Converts rich clipboard HTML into clean Markdown when meaningful formatting exists.
 * Returns null when the HTML has no rich tags so callers can fall back to plain text.
 */
export function htmlToMarkdown(html: string): string | null {
  if (!html || !RICH_HTML_TAG_RE.test(html)) {
    return null;
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const raw = convertChildren(doc.body, { listDepth: 0, inPre: false });
    const cleaned = raw
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return cleaned || null;
  } catch {
    return null;
  }
}

// --- 2. Ordered List Auto-Renumbering ---

const ORDERED_LIST_RE = /^(\s*)(\d+)(\.\s+)(.*)$/;
const ANY_LIST_RE = /^(\s*)(?:[-*+]\s+|\d+\.\s+)/;

function indentCols(ws: string): number {
  let w = 0;
  for (const ch of ws) w += ch === '\t' ? 4 : 1;
  return w;
}

/**
 * Computes minimal ChangeSpec edits to keep contiguous ordered list blocks
 * around `anchorLine` numbered sequentially (1, 2, 3...) per indentation level.
 */
export function computeOrderedListRenumberChanges(doc: Text, anchorLine: number): ChangeSpec[] {
  const safeLine = Math.min(Math.max(1, anchorLine), doc.lines);

  // Expand upwards & downwards to cover the contiguous list block
  let start = safeLine;
  while (start > 1) {
    const prev = doc.line(start - 1).text;
    if (prev.trim() === '' || !ANY_LIST_RE.test(prev)) break;
    start--;
  }
  let end = safeLine;
  while (end < doc.lines) {
    const next = doc.line(end + 1).text;
    if (next.trim() === '' || !ANY_LIST_RE.test(next)) break;
    end++;
  }

  const changes: ChangeSpec[] = [];
  // Stack of { indent, nextNum } for nested ordered lists
  const counters = new Map<number, number>();
  let prevIndent = -1;

  for (let ln = start; ln <= end; ln++) {
    const line = doc.line(ln);
    const orderedMatch = line.text.match(ORDERED_LIST_RE);
    const anyMatch = line.text.match(ANY_LIST_RE);
    if (!anyMatch) {
      counters.clear();
      prevIndent = -1;
      continue;
    }

    const col = indentCols(anyMatch[1]);
    // Clear deeper indentation counters when returning to a shallower level
    if (col < prevIndent) {
      for (const k of Array.from(counters.keys())) {
        if (k > col) counters.delete(k);
      }
    }
    prevIndent = col;

    if (!orderedMatch) {
      // Unordered item at this indent resets any ordered counter at the same indent
      counters.delete(col);
      continue;
    }

    const expected = counters.get(col) ?? 1;
    counters.set(col, expected + 1);

    const currentStr = orderedMatch[2];
    const expectedStr = String(expected);
    if (currentStr !== expectedStr) {
      const numFrom = line.from + orderedMatch[1].length;
      const numTo = numFrom + currentStr.length;
      changes.push({ from: numFrom, to: numTo, insert: expectedStr });
    }
  }

  return changes;
}

// --- 3. Markdown Table Detection & Quick-Edit Utilities ---

export type TableColumnAlign = 'left' | 'center' | 'right';

export interface ActiveTableInfo {
  startLine: number;
  endLine: number;
  from: number;
  to: number;
  headers: string[];
  aligns: TableColumnAlign[];
  rows: string[][];
  /** 0 = header row, 1 = separator row, >= 2 = body row (rows[currentRow - 2]) */
  currentRow: number;
  currentCol: number;
}

export function splitGfmTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '\\|';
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

export function parseGfmAlignRow(line: string): TableColumnAlign[] | null {
  if (!line.includes('|') && !line.trim().startsWith('-')) return null;
  const cells = splitGfmTableRow(line);
  if (cells.length === 0) return null;
  const aligns: TableColumnAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) aligns.push('center');
    else if (right) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function getColumnIndexInLine(lineText: string, offsetInLine: number): number {
  let col = 0;
  let seenLeadingPipe = false;
  for (let i = 0; i < Math.min(offsetInLine, lineText.length); i++) {
    const ch = lineText[i];
    if (ch === '\\' && i + 1 < lineText.length && lineText[i + 1] === '|') {
      i++;
      continue;
    }
    if (ch === '|') {
      if (!seenLeadingPipe && lineText.slice(0, i).trim() === '') {
        seenLeadingPipe = true;
      } else {
        col++;
      }
    }
  }
  return col;
}

export function findTableAtCursor(state: EditorState): ActiveTableInfo | null {
  const doc = state.doc;
  const head = state.selection.main.head;
  const cursorLine = doc.lineAt(head);
  if (!cursorLine.text.includes('|')) return null;

  // Walk upward to find the start of contiguous pipe lines
  let startLine = cursorLine.number;
  while (startLine > 1) {
    const prevText = doc.line(startLine - 1).text;
    if (!prevText.trim() || !prevText.includes('|')) break;
    startLine--;
  }

  if (startLine + 1 > doc.lines) return null;
  const aligns = parseGfmAlignRow(doc.line(startLine + 1).text);
  if (!aligns || aligns.length === 0) return null;

  let endLine = startLine + 1;
  while (endLine + 1 <= doc.lines) {
    const nextText = doc.line(endLine + 1).text;
    if (!nextText.trim() || !nextText.includes('|')) break;
    endLine++;
  }

  if (cursorLine.number < startLine || cursorLine.number > endLine) return null;

  const headers = splitGfmTableRow(doc.line(startLine).text);
  const colCount = Math.max(headers.length, aligns.length);
  while (headers.length < colCount) headers.push('');
  while (aligns.length < colCount) aligns.push('left');

  const rows: string[][] = [];
  for (let ln = startLine + 2; ln <= endLine; ln++) {
    const cells = splitGfmTableRow(doc.line(ln).text);
    while (cells.length < colCount) cells.push('');
    rows.push(cells.slice(0, colCount));
  }

  const rawCol = getColumnIndexInLine(cursorLine.text, head - cursorLine.from);
  const currentCol = Math.min(Math.max(0, rawCol), colCount - 1);

  return {
    startLine,
    endLine,
    from: doc.line(startLine).from,
    to: doc.line(endLine).to,
    headers,
    aligns,
    rows,
    currentRow: cursorLine.number - startLine,
    currentCol,
  };
}

function alignCellString(align: TableColumnAlign, width: number): string {
  const dashes = '-'.repeat(Math.max(3, width));
  if (align === 'center') return `:${dashes.slice(2)}:`;
  if (align === 'right') return `${dashes.slice(1)}:`;
  return `:${dashes.slice(1)}`;
}

export function serializeGfmTable(
  headers: string[],
  aligns: TableColumnAlign[],
  rows: string[][]
): string {
  const colCount = Math.max(1, headers.length);
  const widths = Array.from({ length: colCount }, (_, c) => {
    let w = Math.max(3, (headers[c] ?? '').length);
    for (const r of rows) {
      w = Math.max(w, (r[c] ?? '').length);
    }
    return w;
  });

  const formatRow = (cells: string[]) =>
    `| ${widths.map((w, c) => (cells[c] ?? '').padEnd(w, ' ')).join(' | ')} |`;

  const headerLine = formatRow(headers);
  const sepLine = `| ${widths.map((w, c) => alignCellString(aligns[c] ?? 'left', w)).join(' | ')} |`;
  const bodyLines = rows.map(formatRow);

  return [headerLine, sepLine, ...bodyLines].join('\n');
}

export function getCellOffsetInSerializedTable(
  serialized: string,
  rowIndex: number,
  colIndex: number
): number {
  const lines = serialized.split('\n');
  const safeRow = Math.min(Math.max(0, rowIndex), lines.length - 1);
  let base = 0;
  for (let i = 0; i < safeRow; i++) {
    base += lines[i].length + 1;
  }
  const line = lines[safeRow];
  let pipeCount = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length && line[i + 1] === '|') {
      i++;
      continue;
    }
    if (line[i] === '|') {
      if (pipeCount === colIndex) {
        // Place cursor right after "| "
        return base + Math.min(i + 2, line.length);
      }
      pipeCount++;
    }
  }
  return base + line.length;
}

export type TableEditAction =
  | 'add-row'
  | 'delete-row'
  | 'add-col'
  | 'delete-col'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'format';

export function applyTableAction(view: EditorView, action: TableEditAction): boolean {
  const info = findTableAtCursor(view.state);
  if (!info) return false;

  const headers = info.headers.slice();
  const aligns = info.aligns.slice();
  const rows = info.rows.map((r) => r.slice());
  let targetRow = info.currentRow;
  let targetCol = info.currentCol;

  switch (action) {
    case 'add-row': {
      const insertIdx = info.currentRow <= 1 ? 0 : info.currentRow - 1;
      rows.splice(insertIdx, 0, Array(headers.length).fill(''));
      targetRow = insertIdx + 2;
      break;
    }
    case 'delete-row': {
      if (rows.length === 0 || info.currentRow < 2) return false;
      const bodyIdx = info.currentRow - 2;
      rows.splice(bodyIdx, 1);
      targetRow = Math.min(info.currentRow, rows.length + 1);
      break;
    }
    case 'add-col': {
      const insertCol = info.currentCol + 1;
      headers.splice(insertCol, 0, `Col ${headers.length + 1}`);
      aligns.splice(insertCol, 0, 'left');
      for (const r of rows) r.splice(insertCol, 0, '');
      targetCol = insertCol;
      break;
    }
    case 'delete-col': {
      if (headers.length <= 1) return false;
      headers.splice(info.currentCol, 1);
      aligns.splice(info.currentCol, 1);
      for (const r of rows) r.splice(info.currentCol, 1);
      targetCol = Math.min(info.currentCol, headers.length - 1);
      break;
    }
    case 'align-left':
      aligns[info.currentCol] = 'left';
      break;
    case 'align-center':
      aligns[info.currentCol] = 'center';
      break;
    case 'align-right':
      aligns[info.currentCol] = 'right';
      break;
    case 'format':
      break;
  }

  const serialized = serializeGfmTable(headers, aligns, rows);
  const cursorOffset = getCellOffsetInSerializedTable(serialized, targetRow, targetCol);
  view.dispatch({
    changes: { from: info.from, to: info.to, insert: serialized },
    selection: { anchor: info.from + cursorOffset },
  });
  view.focus();
  return true;
}

/**
 * Navigates between table cells with Tab / Shift-Tab.
 * Pressing Tab on the very last cell automatically appends a new empty row.
 */
export function navigateTableCell(view: EditorView, direction: 'next' | 'prev'): boolean {
  const info = findTableAtCursor(view.state);
  if (!info) return false;

  const colCount = info.headers.length;
  const totalRows = info.rows.length + 2; // 0: header, 1: sep, 2..n: body
  let nextRow = info.currentRow;
  let nextCol = info.currentCol;

  if (direction === 'next') {
    nextCol++;
    if (nextCol >= colCount) {
      nextCol = 0;
      nextRow = nextRow === 0 ? 2 : nextRow + 1;
    }
    if (nextRow >= totalRows) {
      // Append a new empty row and jump into its first cell
      const rows = info.rows.map((r) => r.slice());
      rows.push(Array(colCount).fill(''));
      const serialized = serializeGfmTable(info.headers, info.aligns, rows);
      const offset = getCellOffsetInSerializedTable(serialized, rows.length + 1, 0);
      view.dispatch({
        changes: { from: info.from, to: info.to, insert: serialized },
        selection: { anchor: info.from + offset },
      });
      return true;
    }
  } else {
    nextCol--;
    if (nextCol < 0) {
      nextCol = colCount - 1;
      nextRow = nextRow === 2 ? 0 : nextRow - 1;
      if (nextRow < 0) return true;
    }
  }

  const targetLine = view.state.doc.line(info.startLine + nextRow);
  // Find the cell boundaries on targetLine
  let pipeIdx = 0;
  let cellStart = targetLine.from;
  let cellEnd = targetLine.to;
  for (let i = 0; i < targetLine.text.length; i++) {
    if (targetLine.text[i] === '\\' && i + 1 < targetLine.text.length && targetLine.text[i + 1] === '|') {
      i++;
      continue;
    }
    if (targetLine.text[i] === '|') {
      if (pipeIdx === nextCol) {
        cellStart = targetLine.from + i + 1;
      } else if (pipeIdx === nextCol + 1) {
        cellEnd = targetLine.from + i;
        break;
      }
      pipeIdx++;
    }
  }

  const rawCell = view.state.sliceDoc(cellStart, cellEnd);
  const leadingTrim = rawCell.length - rawCell.trimStart().length;
  const trimmedLen = rawCell.trim().length;
  const selFrom = cellStart + leadingTrim;
  const selTo = selFrom + trimmedLen;

  view.dispatch({
    selection: { anchor: selFrom, head: selTo },
  });
  return true;
}
