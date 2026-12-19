import type { BranchShape, MindMapLayout, MindMapSheet, TopicNode, TopicTextRun } from './types';
import { getEffectiveRuns } from './richText';
import { countDescendants } from './treeOps';

export interface PositionedNode {
  id: string;
  node: TopicNode;
  depth: number;
  side: 'center' | 'right' | 'left' | 'down';
  x: number;
  y: number;
  width: number;
  height: number;
  titleLines: string[];
  richLines: TopicTextRun[][];
  lineHeight: number;
  fontSize: number;
  imageWidth: number;
  imageHeight: number;
  markersHeight: number;
  labelsHeight: number;
  badgesWidth: number;
  hiddenCount: number;
  branchColor?: string;
  branchShape: BranchShape;
  hasExplicitTapered?: boolean;
  borderless?: boolean;
}

export interface LayoutEdge {
  id: string;
  fromId: string;
  toId: string;
  d: string;
  color?: string;
  tapered?: boolean;
  strokeWidth?: number;
}

export interface LiveImageResize {
  nodeId: string;
  width: number;
  height: number;
}

export interface LiveNodeResize {
  nodeId: string;
  width: number;
}

export interface LayoutOptions {
  rainbow?: boolean;
  polarity?: 'light' | 'dark';
  branchShape?: BranchShape;
  borderlessMain?: boolean;
  borderlessSub?: boolean;
  liveImageResize?: LiveImageResize | null;
  liveNodeResize?: LiveNodeResize | null;
}

export interface SheetVisualStyle {
  branchShape: BranchShape;
  borderlessMain: boolean;
  borderlessSub: boolean;
  defaultRainbow: boolean;
}

function getThemeSectionProps(
  sheet: MindMapSheet,
  section: string
): Record<string, string> | null {
  const theme = sheet.xmindRaw?.theme;
  if (!theme || typeof theme !== 'object') return null;
  const sec = (theme as Record<string, unknown>)[section];
  if (!sec || typeof sec !== 'object') return null;
  const props = (sec as Record<string, unknown>).properties;
  if (!props || typeof props !== 'object') return null;
  return props as Record<string, string>;
}

/**
 * Resolves visual rendering hints from sheet.layout and optional XMind theme metadata
 * so imported Logic Charts and Mind Maps closely mirror XMind's native appearance.
 */
export function resolveSheetVisualStyle(sheet: MindMapSheet): SheetVisualStyle {
  const centralProps = getThemeSectionProps(sheet, 'centralTopic');
  const mainProps = getThemeSectionProps(sheet, 'mainTopic');
  const subProps = getThemeSectionProps(sheet, 'subTopic');
  const mapProps = getThemeSectionProps(sheet, 'map');

  const lineClass = `${centralProps?.['line-class'] ?? ''} ${mainProps?.['line-class'] ?? ''}`.toLowerCase();
  let branchShape: BranchShape;
  if (sheet.branchShape) {
    branchShape = sheet.branchShape;
  } else if (lineClass.includes('roundedelbow')) {
    branchShape = 'rounded-elbow';
  } else if (lineClass.includes('elbow')) {
    branchShape = 'elbow';
  } else if (lineClass.includes('straight')) {
    branchShape = 'straight';
  } else if (lineClass.includes('arc')) {
    branchShape = 'arc';
  } else if (lineClass.includes('bight')) {
    branchShape = 'bight';
  } else if (lineClass.includes('folded')) {
    branchShape = 'folded';
  } else if (lineClass.includes('curve')) {
    branchShape =
      sheet.layout === 'mindmap' && mapProps?.['line-tapered'] !== 'none'
        ? 'tapered'
        : 'curve';
  } else if (sheet.layout === 'mindmap') {
    branchShape = mapProps?.['line-tapered'] === 'none' ? 'curve' : 'tapered';
  } else {
    branchShape = 'rounded-elbow';
  }

  const borderlessMain =
    sheet.layout === 'logic-right' || mainProps?.['fill-pattern'] === 'none';

  const borderlessSub =
    sheet.layout === 'logic-right' ||
    sheet.layout === 'mindmap' ||
    subProps?.['fill-pattern'] === 'none';

  let defaultRainbow: boolean;
  if (sheet.rainbowBranches !== undefined) {
    defaultRainbow = sheet.rainbowBranches;
  } else if (sheet.layout === 'logic-right') {
    defaultRainbow = false;
  } else if (mapProps?.['color-list']) {
    const colors = mapProps['color-list'].trim().split(/\s+/).filter(Boolean);
    defaultRainbow = colors.length > 2;
  } else {
    defaultRainbow = true;
  }

  return { branchShape, borderlessMain, borderlessSub, defaultRainbow };
}

export function resolveEffectiveRainbow(sheet: MindMapSheet): boolean {
  if (sheet.rainbowBranches !== undefined) return sheet.rainbowBranches;
  return resolveSheetVisualStyle(sheet).defaultRainbow;
}

export const RAINBOW_PALETTE_DARK = [
  '#38bdf8',
  '#a78bfa',
  '#34d399',
  '#fbbf24',
  '#fb7185',
  '#22d3ee',
  '#818cf8',
  '#fb923c',
] as const;

export const RAINBOW_PALETTE_LIGHT = [
  '#0284c7',
  '#7c3aed',
  '#059669',
  '#d97706',
  '#e11d48',
  '#0891b2',
  '#4f46e5',
  '#ea580c',
] as const;

export interface LayoutBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
}

export interface MindMapLayoutResult {
  nodes: PositionedNode[];
  edges: LayoutEdge[];
  bounds: LayoutBounds;
}

const H_GAP_LOGIC = 30;
const H_GAP_MINDMAP = 48;
const H_GAP_MINDMAP_SUB = 34;
const V_GAP_LOGIC = 7;
const V_GAP_MINDMAP_MAIN = 14;
const V_GAP_MINDMAP_SUB = 8;
const V_GAP_ORG = 42;
const H_GAP_ORG = 20;
const MAX_NODE_TEXT_WIDTH = 320;
const MAX_IMG_W = 240;
const MAX_IMG_H = 160;
let activeLiveImageResize: LiveImageResize | null = null;
let activeLiveNodeResize: LiveNodeResize | null = null;

const FONT_FAMILY =
  'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';

let measureCtx: CanvasRenderingContext2D | null | undefined;
const widthCache = new Map<string, number>();

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCtx !== undefined) return measureCtx;
  if (typeof document === 'undefined') {
    measureCtx = null;
    return null;
  }
  const canvas = document.createElement('canvas');
  measureCtx = canvas.getContext('2d');
  return measureCtx;
}

/**
 * Estimates visual text width accounting for wide CJK glyphs (~1em) vs Latin (~0.56em).
 */
export function estimateTextWidth(text: string, fontSize: number): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      width += fontSize * 1.02;
    } else if (ch === ' ') {
      width += fontSize * 0.3;
    } else if (ch >= 'A' && ch <= 'Z') {
      width += fontSize * 0.68;
    } else {
      width += fontSize * 0.55;
    }
  }
  return width;
}

/**
 * Measures real rendered text width via offscreen Canvas measureText with a bounded cache.
 */
export function measureTextWidth(text: string, fontSize: number, fontWeight = 500): number {
  if (!text) return 0;
  const key = `${fontWeight}|${fontSize}|${text}`;
  const cached = widthCache.get(key);
  if (cached !== undefined) return cached;

  const ctx = getMeasureCtx();
  let width: number;
  if (ctx) {
    ctx.font = `${fontWeight} ${fontSize}px ${FONT_FAMILY}`;
    width = ctx.measureText(text).width;
  } else {
    width = estimateTextWidth(text, fontSize);
  }
  if (widthCache.size > 4000) widthCache.clear();
  widthCache.set(key, width);
  return width;
}

export function wrapNodeText(
  text: string,
  maxWidth: number,
  fontSize: number,
  fontWeight = 500
): string[] {
  const safe = text || '';
  const paragraphs = safe.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let current = '';
    for (const ch of para) {
      const candidate = current + ch;
      if (measureTextWidth(candidate, fontSize, fontWeight) > maxWidth && current.length > 0) {
        lines.push(current);
        current = ch;
      } else {
        current = candidate;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [''];
}

/**
 * Builds a closed organic tapered Bézier ribbon path from (sx, sy) to (ex, ey).
 */
export function buildTaperedBezierPath(
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  startHalfWidth = 5.5,
  endHalfWidth = 1.6
): string {
  const cpx = (sx + ex) / 2;
  const sTop = sy - startHalfWidth;
  const sBot = sy + startHalfWidth;
  const eTop = ey - endHalfWidth;
  const eBot = ey + endHalfWidth;
  return [
    `M ${sx} ${sTop}`,
    `C ${cpx} ${sTop}, ${cpx} ${eTop}, ${ex} ${eTop}`,
    `L ${ex} ${eBot}`,
    `C ${cpx} ${eBot}, ${cpx} ${sBot}, ${sx} ${sBot}`,
    'Z',
  ].join(' ');
}

/**
 * Builds XMind's crisp rounded-elbow connector path with a clean vertical trunk.
 */
export function buildRoundedElbowPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  trunkX: number,
  radius = 8
): string {
  const dy = endY - startY;
  if (Math.abs(dy) < 1) {
    return `M ${startX} ${startY} L ${endX} ${endY}`;
  }
  const dirX = endX >= trunkX ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;
  const r = Math.min(radius, Math.abs(dy) / 2, Math.abs(endX - trunkX) / 2);
  if (r < 0.5) {
    return `M ${startX} ${startY} L ${trunkX} ${startY} L ${trunkX} ${endY} L ${endX} ${endY}`;
  }
  return [
    `M ${startX} ${startY}`,
    `L ${trunkX} ${startY}`,
    `L ${trunkX} ${endY - dirY * r}`,
    `Q ${trunkX} ${endY} ${trunkX + dirX * r} ${endY}`,
    `L ${endX} ${endY}`,
  ].join(' ');
}

export function buildSharpElbowPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  trunkX: number
): string {
  if (Math.abs(endY - startY) < 1) {
    return `M ${startX} ${startY} L ${endX} ${endY}`;
  }
  return `M ${startX} ${startY} L ${trunkX} ${startY} L ${trunkX} ${endY} L ${endX} ${endY}`;
}

export function buildVerticalTaperedBezierPath(
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  startHalfWidth = 5,
  endHalfWidth = 1.5
): string {
  const cpy = (sy + ey) / 2;
  return [
    `M ${sx - startHalfWidth} ${sy}`,
    `C ${sx - startHalfWidth} ${cpy}, ${ex - endHalfWidth} ${cpy}, ${ex - endHalfWidth} ${ey}`,
    `L ${ex + endHalfWidth} ${ey}`,
    `C ${ex + endHalfWidth} ${cpy}, ${sx + startHalfWidth} ${cpy}, ${sx + startHalfWidth} ${sy}`,
    'Z',
  ].join(' ');
}

function buildSharpOrgStepPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  midY: number
): string {
  if (Math.abs(endX - startX) < 1) {
    return `M ${startX} ${startY} L ${endX} ${endY}`;
  }
  return `M ${startX} ${startY} L ${startX} ${midY} L ${endX} ${midY} L ${endX} ${endY}`;
}

function buildHorizontalEdge(
  shape: BranchShape,
  isFromRoot: boolean,
  explicitTapered: boolean,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  trunkX: number
): { d: string; tapered: boolean; strokeWidth: number } {
  const dx = Math.abs(endX - startX);
  const dy = endY - startY;
  const dirX = endX >= startX ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;

  switch (shape) {
    case 'rounded-elbow':
      return {
        d: buildRoundedElbowPath(startX, startY, endX, endY, trunkX, 8),
        tapered: false,
        strokeWidth: isFromRoot ? 1.8 : 1.4,
      };
    case 'elbow':
      return {
        d: buildSharpElbowPath(startX, startY, endX, endY, trunkX),
        tapered: false,
        strokeWidth: isFromRoot ? 1.8 : 1.4,
      };
    case 'straight': {
      if (Math.abs(dy) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 2.0 : 1.5,
        };
      }
      const splitX = startX + dirX * Math.round(dx * 0.24);
      return {
        d: `M ${startX} ${startY} L ${splitX} ${startY} L ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 2.0 : 1.5,
      };
    }
    case 'arc': {
      if (Math.abs(dy) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 2.0 : 1.55,
        };
      }
      const splitX = startX + dirX * Math.round(dx * 0.26);
      const c2x = splitX + (endX - splitX) * 0.22;
      const c1y = startY + dy * 0.6;
      return {
        d: `M ${startX} ${startY} L ${splitX} ${startY} C ${splitX} ${c1y}, ${c2x} ${endY}, ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 2.0 : 1.55,
      };
    }
    case 'bight': {
      if (Math.abs(dy) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 1.85 : 1.45,
        };
      }
      const bightTrunkX = startX + dirX * Math.round(dx * 0.52);
      const r1 = Math.min(8, Math.abs(dy) / 2, Math.abs(bightTrunkX - startX) * 0.65);
      const r2 = Math.min(8, Math.abs(dy) / 2, Math.abs(endX - bightTrunkX) * 0.65);
      if (r1 < 0.5 || r2 < 0.5) {
        return {
          d: buildSharpElbowPath(startX, startY, endX, endY, bightTrunkX),
          tapered: false,
          strokeWidth: isFromRoot ? 1.85 : 1.45,
        };
      }
      return {
        d: [
          `M ${startX} ${startY}`,
          `L ${bightTrunkX - dirX * r1} ${startY}`,
          `Q ${bightTrunkX} ${startY} ${bightTrunkX} ${startY + dirY * r1}`,
          `L ${bightTrunkX} ${endY - dirY * r2}`,
          `Q ${bightTrunkX} ${endY} ${bightTrunkX + dirX * r2} ${endY}`,
          `L ${endX} ${endY}`,
        ].join(' '),
        tapered: false,
        strokeWidth: isFromRoot ? 1.85 : 1.45,
      };
    }
    case 'folded': {
      if (Math.abs(dy) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 1.9 : 1.5,
        };
      }
      const splitX = startX + dirX * Math.round(dx * 0.24);
      const bendX = endX - dirX * Math.round(dx * 0.28);
      return {
        d: `M ${startX} ${startY} L ${splitX} ${startY} L ${bendX} ${endY} L ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 1.9 : 1.5,
      };
    }
    case 'tapered':
      if (isFromRoot) {
        return {
          d: buildTaperedBezierPath(startX, startY, endX, endY, 5.5, 1.6),
          tapered: true,
          strokeWidth: 3,
        };
      }
      if (explicitTapered) {
        return {
          d: buildTaperedBezierPath(startX, startY, endX, endY, 3.0, 1.1),
          tapered: true,
          strokeWidth: 2,
        };
      }
      {
        const splitX = startX + dirX * Math.round(dx * 0.14);
        const cpx = (splitX + endX) / 2;
        return {
          d: `M ${startX} ${startY} L ${splitX} ${startY} C ${cpx} ${startY}, ${cpx} ${endY}, ${endX} ${endY}`,
          tapered: false,
          strokeWidth: 1.75,
        };
      }
    case 'curve':
    default: {
      const splitX = startX + dirX * Math.round(dx * 0.14);
      const cpx = (splitX + endX) / 2;
      return {
        d: `M ${startX} ${startY} L ${splitX} ${startY} C ${cpx} ${startY}, ${cpx} ${endY}, ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 2.2 : 1.75,
      };
    }
  }
}

function buildVerticalEdge(
  shape: BranchShape,
  isFromRoot: boolean,
  explicitTapered: boolean,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  midY: number
): { d: string; tapered: boolean; strokeWidth: number } {
  const dx = endX - startX;
  const dy = endY - startY;
  const dirX = dx >= 0 ? 1 : -1;
  const dirY = dy >= 0 ? 1 : -1;

  switch (shape) {
    case 'elbow':
      return {
        d: buildSharpOrgStepPath(startX, startY, endX, endY, midY),
        tapered: false,
        strokeWidth: isFromRoot ? 1.8 : 1.5,
      };
    case 'straight': {
      if (Math.abs(dx) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 2.0 : 1.5,
        };
      }
      const splitY = startY + Math.round(dy * 0.24);
      return {
        d: `M ${startX} ${startY} L ${startX} ${splitY} L ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 2.0 : 1.5,
      };
    }
    case 'arc': {
      if (Math.abs(dx) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 2.0 : 1.55,
        };
      }
      const splitY = startY + Math.round(dy * 0.26);
      const c1x = startX + dx * 0.6;
      const c2y = splitY + (endY - splitY) * 0.22;
      return {
        d: `M ${startX} ${startY} L ${startX} ${splitY} C ${c1x} ${splitY}, ${endX} ${c2y}, ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 2.0 : 1.55,
      };
    }
    case 'bight': {
      if (Math.abs(dx) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 1.85 : 1.45,
        };
      }
      const r1 = Math.min(7, Math.abs(dx) / 2, Math.abs(midY - startY) * 0.65);
      const r2 = Math.min(7, Math.abs(dx) / 2, Math.abs(endY - midY) * 0.65);
      if (r1 < 0.5 || r2 < 0.5) {
        return {
          d: buildSharpOrgStepPath(startX, startY, endX, endY, midY),
          tapered: false,
          strokeWidth: isFromRoot ? 1.85 : 1.45,
        };
      }
      return {
        d: [
          `M ${startX} ${startY}`,
          `L ${startX} ${midY - dirY * r1}`,
          `Q ${startX} ${midY} ${startX + dirX * r1} ${midY}`,
          `L ${endX - dirX * r2} ${midY}`,
          `Q ${endX} ${midY} ${endX} ${midY + dirY * r2}`,
          `L ${endX} ${endY}`,
        ].join(' '),
        tapered: false,
        strokeWidth: isFromRoot ? 1.85 : 1.45,
      };
    }
    case 'folded': {
      if (Math.abs(dx) < 1) {
        return {
          d: `M ${startX} ${startY} L ${endX} ${endY}`,
          tapered: false,
          strokeWidth: isFromRoot ? 1.9 : 1.5,
        };
      }
      const splitY = startY + Math.round(dy * 0.24);
      const bendY = endY - Math.round(dy * 0.28);
      return {
        d: `M ${startX} ${startY} L ${startX} ${splitY} L ${endX} ${bendY} L ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 1.9 : 1.5,
      };
    }
    case 'tapered':
      if (isFromRoot) {
        return {
          d: buildVerticalTaperedBezierPath(startX, startY, endX, endY, 5, 1.5),
          tapered: true,
          strokeWidth: 3,
        };
      }
      if (explicitTapered) {
        return {
          d: buildVerticalTaperedBezierPath(startX, startY, endX, endY, 2.8, 1.1),
          tapered: true,
          strokeWidth: 2,
        };
      }
      return {
        d: `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`,
        tapered: false,
        strokeWidth: 1.6,
      };
    case 'curve':
      return {
        d: `M ${startX} ${startY} C ${startX} ${midY}, ${endX} ${midY}, ${endX} ${endY}`,
        tapered: false,
        strokeWidth: isFromRoot ? 2.1 : 1.6,
      };
    case 'rounded-elbow':
    default:
      return {
        d: buildRoundedOrgStepPath(startX, startY, endX, endY, midY, 7),
        tapered: false,
        strokeWidth: isFromRoot ? 1.8 : 1.5,
      };
  }
}

/**
 * Wraps styled inline runs across lines using accurate per-run fontWeight measurements.
 */
export function wrapRichRuns(
  runs: TopicTextRun[],
  maxWidth: number,
  fontSize: number,
  baseWeight: number
): TopicTextRun[][] {
  const lines: TopicTextRun[][] = [];
  let currentLine: TopicTextRun[] = [];
  let currentLineWidth = 0;

  const pushChar = (ch: string, style: Omit<TopicTextRun, 'text'>, chW: number) => {
    const last = currentLine[currentLine.length - 1];
    if (
      last &&
      Boolean(last.bold) === Boolean(style.bold) &&
      Boolean(last.italic) === Boolean(style.italic) &&
      (last.color ?? '') === (style.color ?? '')
    ) {
      last.text += ch;
    } else {
      const next: TopicTextRun = { text: ch };
      if (style.bold) next.bold = true;
      if (style.italic) next.italic = true;
      if (style.color) next.color = style.color;
      currentLine.push(next);
    }
    currentLineWidth += chW;
  };

  for (const run of runs) {
    const style = { bold: run.bold, italic: run.italic, color: run.color };
    const weight = run.bold ? 700 : baseWeight;
    for (const ch of run.text) {
      if (ch === '\n') {
        lines.push(currentLine.length > 0 ? currentLine : [{ text: '' }]);
        currentLine = [];
        currentLineWidth = 0;
        continue;
      }
      const chW = measureTextWidth(ch, fontSize, weight);
      if (currentLineWidth + chW > maxWidth && currentLineWidth > 0) {
        lines.push(currentLine);
        currentLine = [];
        currentLineWidth = 0;
      }
      pushChar(ch, style, chW);
    }
  }
  if (currentLine.length > 0 || lines.length === 0) {
    lines.push(currentLine.length > 0 ? currentLine : [{ text: '' }]);
  }
  return lines;
}

function measureNode(
  node: TopicNode,
  depth: number,
  side: 'center' | 'right' | 'left' | 'down',
  inheritedBranchShape: BranchShape,
  inheritedExplicitTapered = false,
  inheritedBranchColor?: string,
  borderlessMain = false,
  borderlessSub = false
): PositionedNode {
  const isRoot = depth === 0;
  const isMain = depth === 1;
  const borderless = !isRoot && !node.style?.fill && (isMain ? borderlessMain : borderlessSub);
  const defaultFontSize = isRoot ? 17 : isMain ? 15 : 13.5;
  const fontSize =
    node.style?.fontSize && node.style.fontSize > 0
      ? Math.max(10, Math.min(36, node.style.fontSize))
      : defaultFontSize;
  const fontWeight = isRoot ? 700 : isMain ? 600 : 400;
  const lineHeight = Math.round(fontSize * (isRoot || isMain ? 1.38 : 1.36));
  const padX = isRoot ? 22 : isMain ? (borderless ? 8 : 14) : borderless ? 7 : 12;
  const padY = isRoot ? 11 : isMain ? (borderless ? 4 : 8) : borderless ? 3 : 6;

  // Note / Link indicator badges on right of title (computed before wrapping so custom width fits accurately)
  let badgesWidth = 0;
  if (node.notes && node.notes.trim()) badgesWidth += 18;
  if (node.href && node.href.trim()) badgesWidth += 18;

  const customBoxWidthRaw =
    activeLiveNodeResize && activeLiveNodeResize.nodeId === node.id
      ? activeLiveNodeResize.width
      : node.style?.width && node.style.width > 0
        ? node.style.width
        : null;
  const customBoxWidth =
    customBoxWidthRaw !== null
      ? Math.max(64, Math.min(640, Math.round(customBoxWidthRaw)))
      : null;
  const wrapMaxWidth =
    customBoxWidth !== null
      ? Math.max(32, customBoxWidth - padX * 2 - badgesWidth)
      : MAX_NODE_TEXT_WIDTH;

  const richLines = wrapRichRuns(
    getEffectiveRuns(node),
    wrapMaxWidth,
    fontSize,
    fontWeight
  );
  const titleLines = richLines.map((line) => line.map((r) => r.text).join(''));
  const lineWidths = richLines.map((line) =>
    line.reduce(
      (sum, r) => sum + measureTextWidth(r.text, fontSize, r.bold ? 700 : fontWeight),
      0
    )
  );
  const maxTextW = Math.max(
    isRoot ? 96 : borderless ? 24 : 44,
    ...lineWidths
  );

  // Markers row (displayed inline above or left; reserve compact row when present)
  const markersCount = node.markers?.length ?? 0;
  const markersWidth = markersCount > 0 ? markersCount * 20 : 0;
  const markersHeight = markersCount > 0 ? 22 : 0;

  // Single image thumbnail preserving aspect ratio (supports custom displayWidth/Height & live drag resize)
  let imageWidth = 0;
  let imageHeight = 0;
  if (node.image?.assetHash) {
    const rw = node.image.width || 320;
    const rh = node.image.height || 200;
    if (activeLiveImageResize && activeLiveImageResize.nodeId === node.id) {
      imageWidth = activeLiveImageResize.width;
      imageHeight = activeLiveImageResize.height;
    } else if (node.image.displayWidth && node.image.displayWidth > 0) {
      imageWidth = Math.max(64, Math.min(960, Math.round(node.image.displayWidth)));
      if (node.image.displayHeight && node.image.displayHeight > 0) {
        imageHeight = Math.max(48, Math.min(720, Math.round(node.image.displayHeight)));
      } else {
        imageHeight = Math.max(40, Math.round((rh / Math.max(1, rw)) * imageWidth));
      }
    } else {
      const scale = Math.min(1, MAX_IMG_W / Math.max(1, rw), MAX_IMG_H / Math.max(1, rh));
      imageWidth = Math.max(64, Math.round(rw * scale));
      imageHeight = Math.max(48, Math.round(rh * scale));
      if (rw <= MAX_IMG_W && rh <= MAX_IMG_H && rw < 140) {
        imageWidth = Math.max(96, rw);
        imageHeight = Math.round((rh / Math.max(1, rw)) * imageWidth);
      }
    }
  }

  // Labels pills row
  const labels = node.labels ?? [];
  const labelsHeight = labels.length > 0 ? 22 : 0;
  let labelsWidth = 0;
  for (const lbl of labels) {
    labelsWidth += measureTextWidth(lbl, 10.5, 500) + 16;
  }

  const innerW = Math.max(
    maxTextW + badgesWidth,
    markersWidth,
    imageWidth,
    Math.min(MAX_NODE_TEXT_WIDTH + 30, labelsWidth)
  );
  const autoWidth = Math.ceil(innerW + padX * 2);
  const width = customBoxWidth !== null ? Math.max(customBoxWidth, autoWidth) : autoWidth;

  let contentH = titleLines.length * lineHeight;
  if (markersHeight > 0) contentH += markersHeight + 4;
  if (imageHeight > 0) contentH += imageHeight + 8;
  if (labelsHeight > 0) contentH += labelsHeight + 4;

  const height = Math.ceil(contentH + padY * 2);
  const hiddenCount = node.collapsed ? countDescendants(node) : 0;
  const branchColor = node.style?.branchColor || inheritedBranchColor;
  const branchShape = node.style?.branchShape || inheritedBranchShape;
  const hasExplicitTapered = node.style?.branchShape
    ? node.style.branchShape === 'tapered'
    : inheritedExplicitTapered;

  return {
    id: node.id,
    node,
    depth,
    side,
    x: 0,
    y: 0,
    width,
    height,
    titleLines,
    richLines,
    lineHeight,
    fontSize,
    imageWidth,
    imageHeight,
    markersHeight,
    labelsHeight,
    badgesWidth,
    hiddenCount,
    branchColor,
    branchShape,
    hasExplicitTapered,
    borderless,
  };
}

interface SubtreeBox {
  pnode: PositionedNode;
  children: SubtreeBox[];
  subtreeHeight: number;
  subtreeWidth: number;
}

interface HorizontalConfig {
  hGap: number;
  vGap: number;
  borderlessMain: boolean;
  borderlessSub: boolean;
}

function buildHorizontalSubtree(
  node: TopicNode,
  depth: number,
  side: 'right' | 'left',
  cfg: HorizontalConfig,
  inheritedBranchShape: BranchShape,
  inheritedExplicitTapered = false,
  inheritedColor?: string
): SubtreeBox {
  const pnode = measureNode(
    node,
    depth,
    side,
    inheritedBranchShape,
    inheritedExplicitTapered,
    inheritedColor,
    cfg.borderlessMain,
    cfg.borderlessSub
  );
  const visibleChildren =
    node.collapsed || !node.children ? [] : node.children;
  const kids = visibleChildren.map((c) =>
    buildHorizontalSubtree(
      c,
      depth + 1,
      side,
      cfg,
      pnode.branchShape,
      Boolean(pnode.hasExplicitTapered),
      pnode.branchColor
    )
  );

  if (kids.length === 0) {
    return {
      pnode,
      children: [],
      subtreeHeight: pnode.height,
      subtreeWidth: pnode.width,
    };
  }

  let totalH = 0;
  let maxChildW = 0;
  for (let i = 0; i < kids.length; i++) {
    totalH += kids[i].subtreeHeight;
    if (i > 0) totalH += cfg.vGap;
    if (kids[i].subtreeWidth > maxChildW) maxChildW = kids[i].subtreeWidth;
  }

  return {
    pnode,
    children: kids,
    subtreeHeight: Math.max(pnode.height, totalH),
    subtreeWidth: pnode.width + cfg.hGap + maxChildW,
  };
}

function placeHorizontalSubtree(
  box: SubtreeBox,
  anchorX: number,
  centerY: number,
  side: 'right' | 'left',
  cfg: HorizontalConfig,
  outNodes: PositionedNode[],
  outEdges: LayoutEdge[]
): void {
  const { pnode, children } = box;
  pnode.x = side === 'right' ? anchorX : anchorX - pnode.width;
  pnode.y = centerY - pnode.height / 2;
  outNodes.push(pnode);

  if (children.length === 0) return;

  let totalH = 0;
  for (let i = 0; i < children.length; i++) {
    totalH += children[i].subtreeHeight;
    if (i > 0) totalH += cfg.vGap;
  }

  let cursorY = centerY - totalH / 2;
  const nextAnchorX =
    side === 'right'
      ? pnode.x + pnode.width + cfg.hGap
      : pnode.x - cfg.hGap;

  for (const kid of children) {
    const kidCenterY = cursorY + kid.subtreeHeight / 2;
    placeHorizontalSubtree(kid, nextAnchorX, kidCenterY, side, cfg, outNodes, outEdges);

    const startX = side === 'right' ? pnode.x + pnode.width : pnode.x;
    const startY = pnode.y + pnode.height / 2;
    const endX = side === 'right' ? kid.pnode.x : kid.pnode.x + kid.pnode.width;
    const endY = kid.pnode.y + kid.pnode.height / 2;
    const dirX = side === 'right' ? 1 : -1;

    const trunkX = startX + dirX * Math.round(cfg.hGap * 0.45);
    const edgeGeom = buildHorizontalEdge(
      kid.pnode.branchShape,
      pnode.depth === 0,
      Boolean(kid.pnode.hasExplicitTapered),
      startX,
      startY,
      endX,
      endY,
      trunkX
    );

    outEdges.push({
      id: `${pnode.id}->${kid.pnode.id}`,
      fromId: pnode.id,
      toId: kid.pnode.id,
      d: edgeGeom.d,
      color: kid.pnode.branchColor,
      tapered: edgeGeom.tapered,
      strokeWidth: edgeGeom.strokeWidth,
    });

    cursorY += kid.subtreeHeight + cfg.vGap;
  }
}

function buildRoundedOrgStepPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  midY: number,
  radius = 7
): string {
  const dx = endX - startX;
  if (Math.abs(dx) < 1) {
    return `M ${startX} ${startY} L ${endX} ${endY}`;
  }
  const dirX = dx >= 0 ? 1 : -1;
  const r = Math.min(radius, Math.abs(dx) / 2, Math.abs(midY - startY) / 2, Math.abs(endY - midY) / 2);
  if (r < 0.5) {
    return `M ${startX} ${startY} L ${startX} ${midY} L ${endX} ${midY} L ${endX} ${endY}`;
  }
  return [
    `M ${startX} ${startY}`,
    `L ${startX} ${midY}`,
    `L ${endX - dirX * r} ${midY}`,
    `Q ${endX} ${midY} ${endX} ${midY + r}`,
    `L ${endX} ${endY}`,
  ].join(' ');
}

function buildOrgSubtree(
  node: TopicNode,
  depth: number,
  inheritedBranchShape: BranchShape,
  inheritedExplicitTapered = false,
  inheritedColor?: string
): SubtreeBox {
  const pnode = measureNode(
    node,
    depth,
    depth === 0 ? 'center' : 'down',
    inheritedBranchShape,
    inheritedExplicitTapered,
    inheritedColor,
    false,
    false
  );
  const visibleChildren = node.collapsed || !node.children ? [] : node.children;
  const kids = visibleChildren.map((c) =>
    buildOrgSubtree(
      c,
      depth + 1,
      pnode.branchShape,
      Boolean(pnode.hasExplicitTapered),
      pnode.branchColor
    )
  );

  if (kids.length === 0) {
    return {
      pnode,
      children: [],
      subtreeHeight: pnode.height,
      subtreeWidth: pnode.width,
    };
  }

  let totalW = 0;
  let maxChildH = 0;
  for (let i = 0; i < kids.length; i++) {
    totalW += kids[i].subtreeWidth;
    if (i > 0) totalW += H_GAP_ORG;
    if (kids[i].subtreeHeight > maxChildH) maxChildH = kids[i].subtreeHeight;
  }

  return {
    pnode,
    children: kids,
    subtreeWidth: Math.max(pnode.width, totalW),
    subtreeHeight: pnode.height + V_GAP_ORG + maxChildH,
  };
}

function placeOrgSubtree(
  box: SubtreeBox,
  centerX: number,
  topY: number,
  outNodes: PositionedNode[],
  outEdges: LayoutEdge[]
): void {
  const { pnode, children } = box;
  pnode.x = centerX - pnode.width / 2;
  pnode.y = topY;
  outNodes.push(pnode);

  if (children.length === 0) return;

  let totalW = 0;
  for (let i = 0; i < children.length; i++) {
    totalW += children[i].subtreeWidth;
    if (i > 0) totalW += H_GAP_ORG;
  }

  let cursorX = centerX - totalW / 2;
  const childTopY = pnode.y + pnode.height + V_GAP_ORG;
  const startX = pnode.x + pnode.width / 2;
  const startY = pnode.y + pnode.height;
  const midY = startY + V_GAP_ORG / 2;

  for (const kid of children) {
    const kidCenterX = cursorX + kid.subtreeWidth / 2;
    placeOrgSubtree(kid, kidCenterX, childTopY, outNodes, outEdges);

    const endX = kid.pnode.x + kid.pnode.width / 2;
    const endY = kid.pnode.y;
    const edgeGeom = buildVerticalEdge(
      kid.pnode.branchShape,
      pnode.depth === 0,
      Boolean(kid.pnode.hasExplicitTapered),
      startX,
      startY,
      endX,
      endY,
      midY
    );
    outEdges.push({
      id: `${pnode.id}->${kid.pnode.id}`,
      fromId: pnode.id,
      toId: kid.pnode.id,
      d: edgeGeom.d,
      color: kid.pnode.branchColor,
      tapered: edgeGeom.tapered,
      strokeWidth: edgeGeom.strokeWidth,
    });

    cursorX += kid.subtreeWidth + H_GAP_ORG;
  }
}

export function computeMindMapLayout(
  root: TopicNode,
  layout: MindMapLayout,
  options?: LayoutOptions
): MindMapLayoutResult {
  const baseBranchShape: BranchShape =
    options?.branchShape ?? (layout === 'mindmap' ? 'tapered' : 'rounded-elbow');
  const borderlessMain = options?.borderlessMain ?? layout === 'logic-right';
  const borderlessSub =
    options?.borderlessSub ?? (layout === 'logic-right' || layout === 'mindmap');
  const rainbow = options?.rainbow ?? layout !== 'logic-right';
  const polarity = options?.polarity ?? 'dark';
  const palette = polarity === 'light' ? RAINBOW_PALETTE_LIGHT : RAINBOW_PALETTE_DARK;
  const colorForIdx = (idx: number, child: TopicNode) =>
    child.style?.branchColor || (rainbow ? palette[idx % palette.length] : undefined);

  const nodes: PositionedNode[] = [];
  const edges: LayoutEdge[] = [];

  activeLiveImageResize = options?.liveImageResize ?? null;
  activeLiveNodeResize = options?.liveNodeResize ?? null;
  try {

  if (layout === 'org-down') {
    const rootP = measureNode(root, 0, 'center', baseBranchShape, false, undefined, false, false);
    const visibleChildren = root.collapsed || !root.children ? [] : root.children;
    const kids = visibleChildren.map((c, idx) =>
      buildOrgSubtree(
        c,
        1,
        rootP.branchShape,
        Boolean(rootP.hasExplicitTapered),
        colorForIdx(idx, c)
      )
    );
    let totalW = 0;
    let maxChildH = 0;
    for (let i = 0; i < kids.length; i++) {
      totalW += kids[i].subtreeWidth;
      if (i > 0) totalW += H_GAP_ORG;
      if (kids[i].subtreeHeight > maxChildH) maxChildH = kids[i].subtreeHeight;
    }
    const tree: SubtreeBox = {
      pnode: rootP,
      children: kids,
      subtreeWidth: Math.max(rootP.width, totalW),
      subtreeHeight: kids.length > 0 ? rootP.height + V_GAP_ORG + maxChildH : rootP.height,
    };
    placeOrgSubtree(tree, 0, 0, nodes, edges);
  } else if (layout === 'mindmap') {
    const rootP = measureNode(
      root,
      0,
      'center',
      baseBranchShape,
      false,
      undefined,
      borderlessMain,
      borderlessSub
    );
    rootP.x = -rootP.width / 2;
    rootP.y = -rootP.height / 2;
    nodes.push(rootP);

    const isCompactElbow =
      rootP.branchShape === 'rounded-elbow' ||
      rootP.branchShape === 'elbow' ||
      rootP.branchShape === 'bight' ||
      rootP.branchShape === 'folded';
    const mmCfg: HorizontalConfig = {
      hGap: isCompactElbow ? H_GAP_LOGIC : H_GAP_MINDMAP_SUB,
      vGap: isCompactElbow ? V_GAP_LOGIC : V_GAP_MINDMAP_SUB,
      borderlessMain,
      borderlessSub,
    };
    const rootHGap = isCompactElbow ? H_GAP_LOGIC : H_GAP_MINDMAP;

    const visibleChildren = root.collapsed || !root.children ? [] : root.children;
    const half = Math.ceil(visibleChildren.length / 2);
    const rightKids: SubtreeBox[] = [];
    const leftKids: SubtreeBox[] = [];

    // Respect explicit child.side to prevent branches flipping sides on add/delete.
    visibleChildren.forEach((child, idx) => {
      const targetSide: 'right' | 'left' =
        child.side === 'left' || child.side === 'right'
          ? child.side
          : idx < half
            ? 'right'
            : 'left';
      const branchColor = colorForIdx(idx, child);
      if (targetSide === 'right') {
        rightKids.push(
          buildHorizontalSubtree(
            child,
            1,
            'right',
            mmCfg,
            rootP.branchShape,
            Boolean(rootP.hasExplicitTapered),
            branchColor
          )
        );
      } else {
        leftKids.push(
          buildHorizontalSubtree(
            child,
            1,
            'left',
            mmCfg,
            rootP.branchShape,
            Boolean(rootP.hasExplicitTapered),
            branchColor
          )
        );
      }
    });

    const placeSide = (side: 'right' | 'left', list: SubtreeBox[]) => {
      if (list.length === 0) return;
      let totalH = 0;
      for (let i = 0; i < list.length; i++) {
        totalH += list[i].subtreeHeight;
        if (i > 0) totalH += V_GAP_MINDMAP_MAIN;
      }
      let cursorY = -totalH / 2;
      const anchorX =
        side === 'right' ? rootP.x + rootP.width + rootHGap : rootP.x - rootHGap;
      const dirX = side === 'right' ? 1 : -1;

      for (const kid of list) {
        const kidCenterY = cursorY + kid.subtreeHeight / 2;
        placeHorizontalSubtree(kid, anchorX, kidCenterY, side, mmCfg, nodes, edges);

        const startX = side === 'right' ? rootP.x + rootP.width : rootP.x;
        const startY = 0;
        const endX = side === 'right' ? kid.pnode.x : kid.pnode.x + kid.pnode.width;
        const endY = kid.pnode.y + kid.pnode.height / 2;
        const trunkX = startX + dirX * Math.round(rootHGap * 0.45);
        const edgeGeom = buildHorizontalEdge(
          kid.pnode.branchShape,
          true,
          Boolean(kid.pnode.hasExplicitTapered),
          startX,
          startY,
          endX,
          endY,
          trunkX
        );

        edges.push({
          id: `${rootP.id}->${kid.pnode.id}`,
          fromId: rootP.id,
          toId: kid.pnode.id,
          d: edgeGeom.d,
          color: kid.pnode.branchColor,
          tapered: edgeGeom.tapered,
          strokeWidth: edgeGeom.strokeWidth,
        });

        cursorY += kid.subtreeHeight + V_GAP_MINDMAP_MAIN;
      }
    };

    placeSide('right', rightKids);
    placeSide('left', leftKids);
  } else {
    // Default: logic-right (crisp XMind Logic Chart)
    const logicCfg: HorizontalConfig = {
      hGap: H_GAP_LOGIC,
      vGap: V_GAP_LOGIC,
      borderlessMain,
      borderlessSub,
    };
    const rootP = measureNode(
      root,
      0,
      'center',
      baseBranchShape,
      false,
      undefined,
      borderlessMain,
      borderlessSub
    );
    const visibleChildren = root.collapsed || !root.children ? [] : root.children;
    const kids = visibleChildren.map((c, idx) =>
      buildHorizontalSubtree(
        c,
        1,
        'right',
        logicCfg,
        rootP.branchShape,
        Boolean(rootP.hasExplicitTapered),
        colorForIdx(idx, c)
      )
    );
    let totalH = 0;
    let maxChildW = 0;
    for (let i = 0; i < kids.length; i++) {
      totalH += kids[i].subtreeHeight;
      if (i > 0) totalH += logicCfg.vGap;
      if (kids[i].subtreeWidth > maxChildW) maxChildW = kids[i].subtreeWidth;
    }
    const tree: SubtreeBox = {
      pnode: rootP,
      children: kids,
      subtreeHeight: Math.max(rootP.height, totalH),
      subtreeWidth: kids.length > 0 ? rootP.width + logicCfg.hGap + maxChildW : rootP.width,
    };
    placeHorizontalSubtree(tree, 0, 0, 'right', logicCfg, nodes, edges);
  }
  } finally {
    activeLiveImageResize = null;
    activeLiveNodeResize = null;
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    if (n.x < minX) minX = n.x;
    if (n.y < minY) minY = n.y;
    if (n.x + n.width > maxX) maxX = n.x + n.width;
    if (n.y + n.height > maxY) maxY = n.y + n.height;
  }

  if (!Number.isFinite(minX)) {
    minX = -100;
    minY = -40;
    maxX = 100;
    maxY = 40;
  }

  const padding = 64;
  minX -= padding;
  minY -= padding;
  maxX += padding;
  maxY += padding;

  return {
    nodes,
    edges,
    bounds: {
      minX,
      minY,
      maxX,
      maxY,
      width: Math.max(200, maxX - minX),
      height: Math.max(120, maxY - minY),
    },
  };
}

/**
 * Finds the nearest visible neighbor node in the requested arrow direction.
 */
export function findSpatialNeighbor(
  nodes: PositionedNode[],
  currentId: string,
  dir: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
): string | null {
  const cur = nodes.find((n) => n.id === currentId);
  if (!cur) return null;
  const cx = cur.x + cur.width / 2;
  const cy = cur.y + cur.height / 2;

  let bestId: string | null = null;
  let bestScore = Infinity;

  for (const n of nodes) {
    if (n.id === currentId) continue;
    const nx = n.x + n.width / 2;
    const ny = n.y + n.height / 2;
    const dx = nx - cx;
    const dy = ny - cy;

    let valid = false;
    let primary = 0;
    let secondary = 0;

    if (dir === 'ArrowRight' && dx > 12) {
      valid = true;
      primary = dx;
      secondary = Math.abs(dy);
    } else if (dir === 'ArrowLeft' && dx < -12) {
      valid = true;
      primary = -dx;
      secondary = Math.abs(dy);
    } else if (dir === 'ArrowDown' && dy > 10) {
      valid = true;
      primary = dy;
      secondary = Math.abs(dx);
    } else if (dir === 'ArrowUp' && dy < -10) {
      valid = true;
      primary = -dy;
      secondary = Math.abs(dx);
    }

    if (!valid) continue;
    const score = primary + secondary * 2.2;
    if (score < bestScore) {
      bestScore = score;
      bestId = n.id;
    }
  }

  return bestId;
}
