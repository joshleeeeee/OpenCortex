import { LanguageDescription } from '@codemirror/language';
import { highlightTree } from '@lezer/highlight';
import { curatedCodeLanguages } from '../notes/codeLanguages';
import {
  type CodeThemeSpec,
  getCodeMirrorHighlightStyle,
  getCodeTheme,
} from './codeThemes';

export type CodeSegment =
  | { kind: 'text'; text: string }
  | { kind: 'code'; lang: string; code: string };

const FENCED_CODE_RE = /```[ \t]*([a-zA-Z0-9_+#.-]*)[ \t]*\r?\n?([\s\S]*?)```/g;
const INLINE_CODE_RE = /`([^`\r\n]+)`/g;
const MONO_FONT_STACK =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace";

let measureCtx: CanvasRenderingContext2D | null | undefined;
function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  if (typeof document === 'undefined') {
    measureCtx = null;
    return null;
  }
  try {
    measureCtx = document.createElement('canvas').getContext('2d');
  } catch {
    measureCtx = null;
  }
  return measureCtx;
}

export function hasMarkdownCode(raw: string | undefined): boolean {
  if (!raw || !raw.includes('`')) return false;
  FENCED_CODE_RE.lastIndex = 0;
  if (FENCED_CODE_RE.test(raw)) return true;
  INLINE_CODE_RE.lastIndex = 0;
  return INLINE_CODE_RE.test(raw);
}

export function parseNodeCodeSegments(raw: string): CodeSegment[] {
  const segments: CodeSegment[] = [];
  FENCED_CODE_RE.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FENCED_CODE_RE.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const before = raw.slice(lastIndex, match.index).replace(/^\r?\n+|\r?\n+$/g, '');
      if (before) segments.push({ kind: 'text', text: before });
    }
    const lang = (match[1] ?? '').trim();
    const code = (match[2] ?? '').replace(/^\r?\n|\r?\n$/g, '');
    segments.push({ kind: 'code', lang, code });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < raw.length) {
    const rest = lastIndex === 0 ? raw : raw.slice(lastIndex).replace(/^\r?\n+|\r?\n+$/g, '');
    if (rest) segments.push({ kind: 'text', text: rest });
  }
  return segments;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function estimateCharWidth(ch: string, fontSize: number, mono: boolean): number {
  const code = ch.charCodeAt(0);
  if (code > 0x2e7f) return fontSize * 1.04;
  if (mono) return fontSize * 0.68;
  if (ch === ' ') return fontSize * 0.28;
  if (/[ilIj.,:;'!|]/.test(ch)) return fontSize * 0.3;
  if (/[mwMW]/.test(ch)) return fontSize * 0.85;
  if (/[A-Z]/.test(ch)) return fontSize * 0.68;
  return fontSize * 0.56;
}

function estimateTextLineWidth(text: string, fontSize: number, mono: boolean): number {
  const ctx = getMeasureCtx();
  if (ctx && text.length > 0) {
    ctx.font = mono
      ? `${fontSize}px ${MONO_FONT_STACK}`
      : `${fontSize}px ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
    const measured = ctx.measureText(text).width;
    if (Number.isFinite(measured) && measured > 0) {
      return measured;
    }
  }
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    w += estimateCharWidth(text[i], fontSize, mono);
  }
  return w;
}

function estimateInlineTextBlockSize(
  text: string,
  fontSize: number,
  lineHeight: number,
  maxWidth: number
): { width: number; height: number } {
  const rawLines = text.split(/\r?\n/);
  let maxW = 0;
  let totalLines = 0;
  for (const rawLine of rawLines) {
    INLINE_CODE_RE.lastIndex = 0;
    let lineW = 0;
    let last = 0;
    let m: RegExpExecArray | null;
    while ((m = INLINE_CODE_RE.exec(rawLine)) !== null) {
      if (m.index > last) {
        lineW += estimateTextLineWidth(rawLine.slice(last, m.index), fontSize, false);
      }
      // Inline code pill padding + slightly smaller monospace glyph width
      lineW += estimateTextLineWidth(m[1], fontSize * 0.9, true) + 12;
      last = m.index + m[0].length;
    }
    if (last < rawLine.length) {
      lineW += estimateTextLineWidth(rawLine.slice(last), fontSize, false);
    }
    if (lineW <= 0) {
      totalLines += 1;
    } else if (maxWidth > 0 && lineW > maxWidth) {
      const wrapped = Math.ceil(lineW / maxWidth);
      totalLines += wrapped;
      maxW = Math.max(maxW, maxWidth);
    } else {
      totalLines += 1;
      maxW = Math.max(maxW, lineW);
    }
  }
  return {
    width: Math.ceil(Math.max(18, maxW)),
    height: Math.ceil(Math.max(lineHeight, totalLines * (lineHeight + 2))),
  };
}

export function measureCodeContentSize(
  segments: CodeSegment[],
  fontSize: number,
  lineHeight: number,
  maxWidth: number
): { width: number; height: number } {
  const hasFenced = segments.some((s) => s.kind === 'code');
  const maxBlockW = hasFenced ? Math.max(maxWidth, 520) : Math.max(maxWidth, 340);
  const codeFontSize = Math.max(11, Math.round(fontSize * 0.86));
  const codeLineH = Math.round(codeFontSize * 1.52);

  let width = 0;
  let height = 0;
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (i > 0) height += 6;
    if (seg.kind === 'text') {
      const sz = estimateInlineTextBlockSize(seg.text, fontSize, lineHeight, maxBlockW);
      width = Math.max(width, sz.width);
      height += sz.height;
    } else {
      const codeLines = seg.code.split(/\r?\n/);
      let longest = 0;
      for (const ln of codeLines) {
        longest = Math.max(longest, estimateTextLineWidth(ln, codeFontSize, true));
      }
      const langHeaderH = seg.lang ? 20 : 0;
      const gutterW = Math.max(24, String(codeLines.length).length * 8 + 14);
      const blockW = Math.min(maxBlockW, Math.max(140, Math.ceil(longest + gutterW + 32)));
      const blockH = Math.ceil(codeLines.length * codeLineH + 18 + langHeaderH);
      width = Math.max(width, blockW);
      height += blockH;
    }
  }
  return { width: Math.ceil(width), height: Math.ceil(height) };
}

const KEYWORD_SET = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'switch', 'case',
  'break', 'continue', 'import', 'from', 'export', 'default', 'type', 'interface', 'class',
  'extends', 'new', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'true', 'false', 'null',
  'undefined', 'func', 'package', 'struct', 'defer', 'go', 'chan', 'select', 'range', 'map',
  'def', 'elif', 'pass', 'with', 'as', 'in', 'is', 'not', 'and', 'or', 'None', 'True', 'False',
  'public', 'private', 'protected', 'static', 'void', 'final', 'SELECT', 'FROM', 'WHERE', 'INSERT',
  'UPDATE', 'DELETE', 'JOIN', 'ORDER', 'BY', 'GROUP', 'LIMIT',
]);

const HIGHLIGHT_RE =
  /(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_][a-zA-Z0-9_]*\b)/g;

const langParserCache = new Map<string, { parse: (input: string) => import('@lezer/common').Tree } | null>();
const langLoadingSet = new Set<string>();
const langLoadedListeners = new Set<() => void>();

export function subscribeCodeLanguagesReady(listener: () => void): () => void {
  langLoadedListeners.add(listener);
  return () => {
    langLoadedListeners.delete(listener);
  };
}

function getOrLoadLangParser(
  rawLang: string
): { parse: (input: string) => import('@lezer/common').Tree } | null {
  const key = rawLang.trim().toLowerCase();
  if (!key || key === 'text' || key === 'plain' || key === 'plaintext') return null;
  if (langParserCache.has(key)) return langParserCache.get(key) ?? null;
  if (langLoadingSet.has(key)) return null;

  const desc = LanguageDescription.matchLanguageName(curatedCodeLanguages, key, true);
  if (!desc) {
    langParserCache.set(key, null);
    return null;
  }
  langLoadingSet.add(key);
  void desc
    .load()
    .then((support) => {
      langParserCache.set(key, support.language.parser);
      langLoadedListeners.forEach((fn) => fn());
    })
    .catch(() => {
      langParserCache.set(key, null);
    })
    .finally(() => {
      langLoadingSet.delete(key);
    });
  return null;
}

const highlightedCache = new Map<string, string>();

function highlightCodeWithLezer(
  code: string,
  lang: string,
  theme: CodeThemeSpec
): string | null {
  const parser = getOrLoadLangParser(lang);
  if (!parser) return null;
  const cacheKey = `${lang.trim().toLowerCase()}|${theme.id}|${code}`;
  const cached = highlightedCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const tree = parser.parse(code);
  const style = getCodeMirrorHighlightStyle(theme);
  let pos = 0;
  let out = '';
  highlightTree(tree, style, (from, to, classes) => {
    if (from > pos) {
      out += escapeHtml(code.slice(pos, from));
    }
    const tokenText = escapeHtml(code.slice(from, to));
    const css = resolveHighlightCss(classes, style);
    if (css) {
      out += `<span style="${css}">${tokenText}</span>`;
    } else {
      out += tokenText;
    }
    pos = to;
  });
  if (pos < code.length) {
    out += escapeHtml(code.slice(pos));
  }
  if (highlightedCache.size > 400) {
    highlightedCache.clear();
  }
  highlightedCache.set(cacheKey, out);
  return out;
}

const classToCssCache = new WeakMap<object, Map<string, string>>();

function resolveHighlightCss(
  classes: string,
  style: ReturnType<typeof getCodeMirrorHighlightStyle>
): string {
  let map = classToCssCache.get(style);
  if (!map) {
    map = new Map<string, string>();
    const module = (style as unknown as { module?: { rules?: string[] } }).module;
    if (module?.rules) {
      for (const rule of module.rules) {
        const m = rule.match(/\.([^\s{]+)\s*\{([^}]+)\}/);
        if (m) {
          map.set(m[1], m[2].trim().replace(/\s*;\s*/g, ';'));
        }
      }
    }
    classToCssCache.set(style, map);
  }
  const styles: string[] = [];
  for (const cls of classes.split(/\s+/)) {
    const css = map.get(cls);
    if (css) styles.push(css);
  }
  return styles.join(';');
}

function highlightCodeHtml(code: string, lang: string, theme: CodeThemeSpec): string {
  const lezerHtml = highlightCodeWithLezer(code, lang, theme);
  if (lezerHtml !== null) return lezerHtml;

  const colComment = theme.comment;
  const colString = theme.string;
  const colKeyword = theme.keyword;
  const colNumber = theme.number;

  let out = '';
  let last = 0;
  HIGHLIGHT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HIGHLIGHT_RE.exec(code)) !== null) {
    if (m.index > last) {
      out += escapeHtml(code.slice(last, m.index));
    }
    const tok = m[0];
    const esc = escapeHtml(tok);
    if (tok.startsWith('//') || tok.startsWith('/*') || tok.startsWith('#')) {
      out += `<span style="color:${colComment};font-style:italic">${esc}</span>`;
    } else if (tok.startsWith('"') || tok.startsWith("'") || tok.startsWith('`')) {
      out += `<span style="color:${colString}">${esc}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span style="color:${colNumber}">${esc}</span>`;
    } else if (KEYWORD_SET.has(tok)) {
      out += `<span style="color:${colKeyword};font-weight:600">${esc}</span>`;
    } else {
      out += esc;
    }
    last = m.index + tok.length;
  }
  if (last < code.length) {
    out += escapeHtml(code.slice(last));
  }
  return out;
}

function renderInlineTextHtml(text: string, fontSize: number, isDark: boolean): string {
  const pillBg = isDark ? 'rgba(148, 163, 184, 0.22)' : 'rgba(15, 23, 42, 0.08)';
  const pillBorder = isDark ? 'rgba(148, 163, 184, 0.35)' : 'rgba(15, 23, 42, 0.14)';
  const pillColor = isDark ? '#7dd3fc' : '#0f766e';
  const codeFs = Math.max(10.5, Math.round(fontSize * 0.9 * 10) / 10);

  return text
    .split(/\r?\n/)
    .map((line) => {
      INLINE_CODE_RE.lastIndex = 0;
      let out = '';
      let last = 0;
      let m: RegExpExecArray | null;
      while ((m = INLINE_CODE_RE.exec(line)) !== null) {
        if (m.index > last) {
          out += escapeHtml(line.slice(last, m.index));
        }
        out += `<code style="font-family:${MONO_FONT_STACK};font-size:${codeFs}px;background:${pillBg};border:1px solid ${pillBorder};color:${pillColor};border-radius:4px;padding:1px 5px;white-space:pre-wrap;word-break:break-word;">${escapeHtml(m[1])}</code>`;
        last = m.index + m[0].length;
      }
      if (last < line.length) {
        out += escapeHtml(line.slice(last));
      }
      return out || '&nbsp;';
    })
    .join('<br/>');
}

export function renderCodeSegmentsHtml(
  segments: CodeSegment[],
  opts: {
    fontSize: number;
    lineHeight: number;
    isDark: boolean;
    textColor: string;
    align: 'left' | 'center' | 'right';
    codeTheme?: CodeThemeSpec;
    tabSize?: number;
    showLineNumbers?: boolean;
  }
): string {
  const { fontSize, lineHeight, isDark, textColor, align } = opts;
  const theme = opts.codeTheme ?? getCodeTheme(isDark ? 'monokai' : 'github-light');
  const tabSize = opts.tabSize === 2 || opts.tabSize === 8 ? opts.tabSize : 4;
  const showLineNumbers = opts.showLineNumbers !== false;
  const codeFontSize = Math.max(11, Math.round(fontSize * 0.86));
  const codeLineH = Math.round(codeFontSize * 1.52);

  const parts = segments.map((seg, idx) => {
    const gapStyle = idx > 0 ? 'margin-top:6px;' : '';
    if (seg.kind === 'text') {
      return `<div style="${gapStyle}color:${textColor};font-size:${fontSize}px;line-height:${lineHeight + 2}px;text-align:${align};word-break:break-word;">${renderInlineTextHtml(seg.text, fontSize, isDark)}</div>`;
    }
    const lineCount = seg.code.split(/\r?\n/).length;
    const gutterW = Math.max(24, String(lineCount).length * 8 + 14);
    const gutterLines = Array.from({ length: lineCount }, (_, i) => i + 1).join('\n');
    const gutterHtml = showLineNumbers
      ? `<pre style="margin:0;box-sizing:border-box;width:${gutterW}px;flex-shrink:0;padding:7px 6px 7px 4px;background:${theme.gutterBg};border-right:1px solid ${theme.border};font-family:${MONO_FONT_STACK};font-size:${codeFontSize}px;line-height:${codeLineH}px;color:${theme.gutterText};text-align:right;user-select:none;">${gutterLines}</pre>`
      : '';
    const header = seg.lang
      ? `<div style="display:flex;justify-content:flex-end;padding:4px 8px 0 8px;"><span style="font-family:${MONO_FONT_STACK};font-size:10px;line-height:14px;padding:1px 6px;border-radius:4px;background:${theme.badgeBg};color:${theme.badgeText};text-transform:lowercase;">${escapeHtml(seg.lang)}</span></div>`
      : '';
    return `<div style="${gapStyle}box-sizing:border-box;width:100%;background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;overflow:hidden;text-align:left;">${header}<div style="display:flex;align-items:stretch;">${gutterHtml}<pre style="margin:0;flex:1;min-width:0;padding:7px 12px 7px 10px;font-family:${MONO_FONT_STACK};font-size:${codeFontSize}px;line-height:${codeLineH}px;color:${theme.text};tab-size:${tabSize};-moz-tab-size:${tabSize};white-space:pre;overflow-x:auto;"><code>${highlightCodeHtml(seg.code, seg.lang, theme)}</code></pre></div></div>`;
  });

  return `<div style="width:100%;height:100%;display:flex;flex-direction:column;justify-content:center;">${parts.join('')}</div>`;
}

export function extractPrimaryFencedCode(
  raw: string
): { lang: string; code: string; before: string; after: string } | null {
  FENCED_CODE_RE.lastIndex = 0;
  const match = FENCED_CODE_RE.exec(raw);
  if (!match) return null;
  const before = raw.slice(0, match.index).replace(/\r?\n+$/, '');
  const after = raw.slice(match.index + match[0].length).replace(/^\r?\n+/, '');
  const lang = (match[1] ?? '').trim();
  const code = (match[2] ?? '').replace(/^\r?\n|\r?\n$/g, '');
  return { lang, code, before, after };
}

export function buildFencedCodeTitle(
  lang: string,
  code: string,
  before = '',
  after = ''
): string {
  const cleanLang = lang.trim();
  const cleanCode = code.replace(/\r\n/g, '\n');
  const fence = `\`\`\`${cleanLang}\n${cleanCode}\n\`\`\``;
  const parts: string[] = [];
  if (before.trim()) parts.push(before.trim());
  parts.push(fence);
  if (after.trim()) parts.push(after.trim());
  return parts.join('\n');
}

