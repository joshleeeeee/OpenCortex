import type { TopicNode, TopicTextRun } from './types';

function toHex2(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

/**
 * Normalizes #rgb, #rrggbb, rgb(...), rgba(...) CSS colors to lowercase #rrggbb.
 */
export function normalizeCssColorToHex(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'inherit' || s === 'initial' || s === 'transparent') return undefined;
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  }
  const rgbMatch = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    return `#${toHex2(Number(rgbMatch[1]))}${toHex2(Number(rgbMatch[2]))}${toHex2(Number(rgbMatch[3]))}`;
  }
  return undefined;
}

export function normalizeRuns(runs: TopicTextRun[]): TopicTextRun[] {
  const out: TopicTextRun[] = [];
  for (const r of runs) {
    if (!r.text) continue;
    const color = normalizeCssColorToHex(r.color);
    const bold = r.bold ? true : undefined;
    const italic = r.italic ? true : undefined;
    const last = out[out.length - 1];
    if (
      last &&
      Boolean(last.bold) === Boolean(bold) &&
      Boolean(last.italic) === Boolean(italic) &&
      (last.color ?? '') === (color ?? '')
    ) {
      last.text += r.text;
    } else {
      const next: TopicTextRun = { text: r.text };
      if (bold) next.bold = true;
      if (italic) next.italic = true;
      if (color) next.color = color;
      out.push(next);
    }
  }
  return out;
}

export function hasRichFormatting(runs: TopicTextRun[]): boolean {
  return runs.some((r) => Boolean(r.bold || r.italic || r.color));
}

export function runsToPlainText(runs: TopicTextRun[]): string {
  return runs.map((r) => r.text).join('');
}

export function getEffectiveRuns(node: TopicNode): TopicTextRun[] {
  if (node.richTitle && node.richTitle.length > 0) {
    const joined = runsToPlainText(node.richTitle);
    if (joined === node.title) {
      return node.richTitle;
    }
  }
  return [{ text: node.title || '' }];
}

export function areRunsEqual(a: TopicTextRun[] | undefined, b: TopicTextRun[] | undefined): boolean {
  const na = normalizeRuns(a ?? []);
  const nb = normalizeRuns(b ?? []);
  if (na.length !== nb.length) return false;
  for (let i = 0; i < na.length; i++) {
    if (
      na[i].text !== nb[i].text ||
      Boolean(na[i].bold) !== Boolean(nb[i].bold) ||
      Boolean(na[i].italic) !== Boolean(nb[i].italic) ||
      (na[i].color ?? '') !== (nb[i].color ?? '')
    ) {
      return false;
    }
  }
  return true;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function runsToEditorHtml(runs: TopicTextRun[]): string {
  if (!runs || runs.length === 0) return '';
  return runs
    .map((r) => {
      const escaped = escapeHtml(r.text).replace(/\n/g, '<br>');
      const styles: string[] = [];
      if (r.bold) styles.push('font-weight:700');
      if (r.italic) styles.push('font-style:italic');
      if (r.color) styles.push(`color:${r.color}`);
      if (styles.length === 0) return escaped;
      return `<span style="${styles.join(';')}">${escaped}</span>`;
    })
    .join('');
}

interface InheritedStyle {
  bold: boolean;
  italic: boolean;
  color?: string;
}

function trimLeadingNewlinesAndTrailingSpaces(runs: TopicTextRun[]): TopicTextRun[] {
  const cloned = runs.map((r) => ({ ...r }));
  while (cloned.length > 0) {
    const first = cloned[0];
    const trimmed = first.text.replace(/^\n+/, '');
    if (trimmed === first.text) break;
    if (trimmed.length === 0) {
      cloned.shift();
    } else {
      first.text = trimmed;
      break;
    }
  }
  while (cloned.length > 0) {
    const last = cloned[cloned.length - 1];
    const trimmed = last.text.replace(/\n+$/, '');
    if (trimmed === last.text) break;
    if (trimmed.length === 0) {
      cloned.pop();
    } else {
      last.text = trimmed;
      break;
    }
  }
  return normalizeRuns(cloned);
}

/**
 * Parses a contentEditable root DOM into plain `title` + optional styled `richTitle` runs.
 * Strips colors matching `defaultColorHex` so uncolored text adapts across Light/Dark themes.
 */
export function parseEditorDomToRuns(
  rootEl: HTMLElement,
  defaultColorHex?: string
): { title: string; richTitle?: TopicTextRun[] } {
  const defHex = normalizeCssColorToHex(defaultColorHex);
  const collected: TopicTextRun[] = [];

  const pushText = (text: string, style: InheritedStyle) => {
    if (!text) return;
    const cleanColor =
      style.color && (!defHex || style.color !== defHex) ? style.color : undefined;
    const run: TopicTextRun = { text };
    if (style.bold) run.bold = true;
    if (style.italic) run.italic = true;
    if (cleanColor) run.color = cleanColor;
    collected.push(run);
  };

  const walk = (node: Node, style: InheritedStyle) => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText((node.textContent ?? '').replace(/\u00a0/g, ' '), style);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    if (tag === 'BR') {
      pushText('\n', style);
      return;
    }

    const nextStyle: InheritedStyle = { ...style };
    if (tag === 'B' || tag === 'STRONG') {
      nextStyle.bold = true;
    } else if (tag === 'I' || tag === 'EM') {
      nextStyle.italic = true;
    } else if (tag === 'FONT') {
      const col = normalizeCssColorToHex(el.getAttribute('color'));
      if (col) nextStyle.color = col;
    }

    const inlineFw = el.style?.fontWeight?.toLowerCase().trim();
    if (inlineFw) {
      if (inlineFw === 'bold' || inlineFw === 'bolder' || Number(inlineFw) >= 600) {
        nextStyle.bold = true;
      } else if (inlineFw === 'normal' || inlineFw === '400' || inlineFw === 'lighter') {
        nextStyle.bold = false;
      }
    }
    const inlineFs = el.style?.fontStyle?.toLowerCase().trim();
    if (inlineFs) {
      if (inlineFs === 'italic' || inlineFs === 'oblique') {
        nextStyle.italic = true;
      } else if (inlineFs === 'normal') {
        nextStyle.italic = false;
      }
    }
    const inlineColor = normalizeCssColorToHex(el.style?.color);
    if (inlineColor) {
      nextStyle.color = inlineColor;
    }

    const isBlock = tag === 'DIV' || tag === 'P';
    if (isBlock && collected.length > 0) {
      const prevText = collected[collected.length - 1].text;
      if (!prevText.endsWith('\n')) {
        pushText('\n', style);
      }
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child, nextStyle);
    }
  };

  // Walk rootEl's children rather than rootEl itself so container styling never leaks into runs.
  for (const child of Array.from(rootEl.childNodes)) {
    walk(child, { bold: false, italic: false });
  }
  const normalized = trimLeadingNewlinesAndTrailingSpaces(collected);
  const title = runsToPlainText(normalized);
  return {
    title,
    richTitle: hasRichFormatting(normalized) ? normalized : undefined,
  };
}
