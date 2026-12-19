import katex from 'katex';
import type { TopicNode } from './types';

const htmlCache = new Map<string, string>();
const sizeCache = new Map<string, { width: number; height: number }>();
let measureHost: HTMLDivElement | null = null;
const fontListeners = new Set<() => void>();
let fontWatcherBound = false;

export function clearEquationSizeCache(): void {
  sizeCache.clear();
}

function bindFontWatcher(): void {
  if (fontWatcherBound || typeof document === 'undefined' || !('fonts' in document)) {
    return;
  }
  fontWatcherBound = true;
  const notify = () => {
    sizeCache.clear();
    fontListeners.forEach((cb) => cb());
  };
  document.fonts.ready.then(notify).catch(() => {});
  document.fonts.addEventListener?.('loadingdone', (ev) => {
    const fonts = (ev as FontFaceSetLoadEvent).fontfaces;
    if (!fonts || fonts.some((f) => f.family.toLowerCase().includes('katex'))) {
      notify();
    }
  });
}

/**
 * Subscribes to KaTeX webfont load completion so canvas layouts re-measure
 * once accurate glyph metrics are available.
 */
export function subscribeEquationFontsReady(cb: () => void): () => void {
  bindFontWatcher();
  fontListeners.add(cb);
  return () => {
    fontListeners.delete(cb);
  };
}

/**
 * Extracts a node's LaTeX equation, reading the first-class `node.equation` field first
 * and falling back to XMind's preserved `xmindRaw.extensions` (`org.xmind.ui.mathJax`)
 * so already-imported `.mm.json` files render equations immediately without re-importing.
 */
export function getNodeEquation(node: TopicNode): string {
  if (node.equation && node.equation.trim()) {
    return node.equation.trim();
  }
  const exts = node.xmindRaw?.extensions;
  if (!Array.isArray(exts)) return '';
  for (const item of exts) {
    if (!item || typeof item !== 'object') continue;
    const ext = item as Record<string, unknown>;
    if (ext.provider === 'org.xmind.ui.mathJax') {
      const content = ext.content;
      if (content && typeof content === 'object') {
        const latex = (content as Record<string, unknown>).content;
        if (typeof latex === 'string' && latex.trim()) {
          return latex.trim();
        }
      }
    }
  }
  return '';
}

/**
 * Builds a node patch that updates `equation` while removing stale `org.xmind.ui.mathJax`
 * entries from `xmindRaw.extensions` so editing/clearing always stays consistent.
 */
export function buildEquationPatch(node: TopicNode, nextEquation: string): Partial<TopicNode> {
  const cleaned = nextEquation.trim();
  const patch: Partial<TopicNode> = {
    equation: cleaned || undefined,
  };
  const exts = node.xmindRaw?.extensions;
  if (Array.isArray(exts)) {
    const filtered = exts.filter((item) => {
      if (!item || typeof item !== 'object') return true;
      return (item as Record<string, unknown>).provider !== 'org.xmind.ui.mathJax';
    });
    if (filtered.length !== exts.length) {
      const nextRaw = { ...(node.xmindRaw ?? {}) };
      if (filtered.length > 0) {
        nextRaw.extensions = filtered;
      } else {
        delete nextRaw.extensions;
      }
      patch.xmindRaw = Object.keys(nextRaw).length > 0 ? nextRaw : undefined;
    }
  }
  return patch;
}

/**
 * Normalizes XMind / MathJax LaTeX quirks into KaTeX-compatible syntax.
 */
export function normalizeXMindLatex(latex: string): string {
  return latex
    .replace(/\\(i{1,3}nt|oint|sum|prod|bigcup|bigcap|lim|max|min)_\s*\\limits\s*/g, '\\$1\\limits_')
    .replace(/_\s*\\limits\b/g, '\\limits_')
    .trim();
}

/**
 * Renders LaTeX to sanitized KaTeX HTML (cached).
 */
export function renderEquationHtml(latex: string, displayMode = true): string {
  const norm = normalizeXMindLatex(latex);
  if (!norm) return '';
  const key = `${displayMode ? 'D' : 'I'}|${norm}`;
  const cached = htmlCache.get(key);
  if (cached !== undefined) return cached;

  let html: string;
  try {
    html = katex.renderToString(norm, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
    });
  } catch {
    html = norm;
  }
  if (htmlCache.size > 2000) htmlCache.clear();
  htmlCache.set(key, html);
  return html;
}

function getMeasureHost(): HTMLDivElement | null {
  if (typeof document === 'undefined' || !document.body) return null;
  if (measureHost && measureHost.isConnected) return measureHost;
  const div = document.createElement('div');
  div.setAttribute('aria-hidden', 'true');
  div.style.position = 'fixed';
  div.style.left = '-99999px';
  div.style.top = '-99999px';
  div.style.visibility = 'hidden';
  div.style.pointerEvents = 'none';
  div.style.whiteSpace = 'nowrap';
  div.style.display = 'inline-block';
  div.style.width = 'max-content';
  div.style.maxWidth = 'none';
  div.style.padding = '0';
  div.style.margin = '0';
  div.style.lineHeight = '1.2';
  document.body.appendChild(div);
  measureHost = div;
  return div;
}

/**
 * Measures the rendered KaTeX box dimensions in CSS pixels (cached).
 * Checks `.katex`, `.katex-html`, and `scrollWidth` so wide superscripts/fractions never clip.
 */
export function measureEquationSize(
  latex: string,
  fontSize: number
): { width: number; height: number } {
  const norm = normalizeXMindLatex(latex);
  if (!norm) return { width: 0, height: 0 };
  const eqFontSize = Math.max(12, Math.round(fontSize * 1.02));
  const key = `${eqFontSize}|${norm}`;
  const cached = sizeCache.get(key);
  if (cached) return cached;

  const host = getMeasureHost();
  let width = Math.max(64, Math.min(480, Math.round(norm.length * eqFontSize * 0.55)));
  let height = Math.max(28, Math.round(eqFontSize * 2.2));
  if (host) {
    host.style.fontSize = `${eqFontSize}px`;
    host.innerHTML = renderEquationHtml(norm, true);
    const displayEl = host.querySelector('.katex-display') as HTMLElement | null;
    if (displayEl) {
      displayEl.style.margin = '0';
      displayEl.style.textAlign = 'left';
    }
    const katexEl = host.querySelector('.katex') as HTMLElement | null;
    const htmlEl = host.querySelector('.katex-html') as HTMLElement | null;

    const measuredW = Math.max(
      displayEl?.getBoundingClientRect().width ?? 0,
      displayEl?.scrollWidth ?? 0,
      katexEl?.getBoundingClientRect().width ?? 0,
      katexEl?.scrollWidth ?? 0,
      htmlEl?.getBoundingClientRect().width ?? 0,
      htmlEl?.scrollWidth ?? 0,
      host.getBoundingClientRect().width
    );
    const measuredH = Math.max(
      displayEl?.getBoundingClientRect().height ?? 0,
      katexEl?.getBoundingClientRect().height ?? 0,
      htmlEl?.getBoundingClientRect().height ?? 0,
      host.getBoundingClientRect().height
    );
    if (measuredW > 4 && measuredH > 4) {
      width = Math.ceil(measuredW) + 16;
      height = Math.ceil(measuredH) + 8;
    }
    host.innerHTML = '';
  }

  const res = { width, height };
  // Only cache once document fonts are ready so fallback-font metrics are never pinned permanently
  const fontsLoaded =
    typeof document !== 'undefined' &&
    'fonts' in document &&
    document.fonts.status === 'loaded';
  if (fontsLoaded) {
    if (sizeCache.size > 2000) sizeCache.clear();
    sizeCache.set(key, res);
  }
  return res;
}
