import type { Mermaid } from 'mermaid';
import { getThemePreset, type ThemePresetId } from '../../themes/presets';

const CACHE_LIMIT = 100;
const svgCache = new Map<string, string>();

let mermaidPromise: Promise<Mermaid> | null = null;
let renderQueue: Promise<unknown> = Promise.resolve();
let renderSeq = 0;

function cacheKey(code: string, presetId: ThemePresetId): string {
  return `${presetId}\0${code}`;
}

export function getCachedMermaidSvg(
  code: string,
  presetId: ThemePresetId
): string | undefined {
  const key = cacheKey(code, presetId);
  const hit = svgCache.get(key);
  if (hit !== undefined) {
    // Refresh LRU ordering
    svgCache.delete(key);
    svgCache.set(key, hit);
  }
  return hit;
}

function setCachedMermaidSvg(code: string, presetId: ThemePresetId, svg: string): void {
  const key = cacheKey(code, presetId);
  if (svgCache.has(key)) {
    svgCache.delete(key);
  } else if (svgCache.size >= CACHE_LIMIT) {
    const oldest = svgCache.keys().next().value;
    if (oldest !== undefined) {
      svgCache.delete(oldest);
    }
  }
  svgCache.set(key, svg);
}

function loadMermaid(): Promise<Mermaid> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid').then((mod) => mod.default);
  }
  return mermaidPromise;
}

function buildMermaidConfig(presetId: ThemePresetId) {
  const preset = getThemePreset(presetId);
  const { colors, polarity } = preset;

  return {
    startOnLoad: false,
    securityLevel: 'strict' as const,
    suppressErrorRendering: true,
    theme: 'base' as const,
    darkMode: polarity === 'dark',
    fontFamily:
      'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    themeVariables: {
      background: colors.bg,
      primaryColor: colors.elevated,
      primaryTextColor: colors.text,
      primaryBorderColor: colors.accent,
      secondaryColor: colors.sidebar,
      secondaryTextColor: colors.text,
      secondaryBorderColor: colors.border,
      tertiaryColor: colors.code,
      tertiaryTextColor: colors.text,
      tertiaryBorderColor: colors.border,
      lineColor: colors.muted,
      textColor: colors.text,
      mainBkg: colors.elevated,
      nodeBorder: colors.accent,
      clusterBkg: colors.sidebar,
      clusterBorder: colors.border,
      edgeLabelBackground: colors.bg,
      titleColor: colors.text,
      actorBkg: colors.elevated,
      actorBorder: colors.accent,
      actorTextColor: colors.text,
      signalColor: colors.muted,
      signalTextColor: colors.text,
      noteBkgColor: colors.sidebar,
      noteBorderColor: colors.border,
      noteTextColor: colors.text,
      fontFamily:
        'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    },
  };
}

/**
 * Lazily renders Mermaid source to an SVG string themed to match the active preset.
 * Serialized through a promise queue so concurrent `initialize()` calls never race.
 */
export function renderMermaidSvg(
  code: string,
  presetId: ThemePresetId
): Promise<string> {
  const cached = getCachedMermaidSvg(code, presetId);
  if (cached !== undefined) {
    return Promise.resolve(cached);
  }

  const job = renderQueue.then(async () => {
    const again = getCachedMermaidSvg(code, presetId);
    if (again !== undefined) return again;

    const mermaid = await loadMermaid();
    mermaid.initialize(buildMermaidConfig(presetId));

    const id = `oc-mermaid-${++renderSeq}`;
    try {
      const { svg } = await mermaid.render(id, code);
      setCachedMermaidSvg(code, presetId, svg);
      return svg;
    } finally {
      // Defensive cleanup in case Mermaid created any temporary container element.
      const stray = document.getElementById(`d${id}`) ?? document.getElementById(id);
      if (stray && stray.parentNode === document.body) {
        stray.remove();
      }
    }
  });

  renderQueue = job.catch(() => undefined);
  return job;
}

/**
 * Wraps a rendered SVG string into a self-contained data URL with an explicit
 * background matching the active theme so ImageLightbox displays it crisply.
 */
export function svgToLightboxDataUrl(svg: string, bgColor: string): string {
  let normalized = svg.trim();
  if (!/\bxmlns=/.test(normalized)) {
    normalized = normalized.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }

  const injectedStyle = `background:${bgColor};padding:20px;border-radius:12px;box-sizing:border-box;`;
  if (/<svg[^>]*\bstyle=/.test(normalized)) {
    normalized = normalized.replace(
      /(<svg[^>]*\bstyle=["'])([^"']*)(["'])/,
      `$1${injectedStyle}$2$3`
    );
  } else {
    normalized = normalized.replace('<svg', `<svg style="${injectedStyle}"`);
  }

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalized)}`;
}
