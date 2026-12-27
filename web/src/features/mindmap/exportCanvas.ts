import { resolveAssetUrl } from '../../services/api';
import { saveBlobFile } from '../../services/desktop';
import type {
  LayoutBounds,
  LayoutEdge,
  PositionedBoundary,
  PositionedNode,
} from './layoutEngine';
import { contrastTextFor, mixHexColors, type EffectiveSheetTheme } from './sheetThemes';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function fetchAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

async function buildStandaloneSvg(
  nodes: PositionedNode[],
  edges: LayoutEdge[],
  bounds: LayoutBounds,
  sheetTheme: EffectiveSheetTheme,
  boundaries: PositionedBoundary[] = []
): Promise<string> {
  // Inline images as data URLs (use lossless original when resized above 420px so exports stay razor-sharp)
  const imageDataMap = new Map<string, string>();
  await Promise.all(
    nodes.map(async (pn) => {
      const hash = pn.node.image?.assetHash;
      if (!hash) return;
      const variant = pn.imageWidth > 420 ? 'original' : 'thumb';
      const cacheKey = `${hash}:${variant}`;
      if (imageDataMap.has(cacheKey)) return;
      const url = resolveAssetUrl(`/api/assets/${hash}?type=${variant}`);
      const dataUrl = await fetchAsDataUrl(url);
      if (dataUrl) {
        imageDataMap.set(cacheKey, dataUrl);
      }
    })
  );

  const fontStack =
    'ui-sans-serif, -apple-system, BlinkMacSystemFont, &quot;Segoe UI&quot;, &quot;PingFang SC&quot;, &quot;Microsoft YaHei&quot;, sans-serif';

  const boundaryXml = boundaries
    .map((b) => {
      const fill = escapeXml(
        b.fill ||
          (sheetTheme.polarity === 'dark'
            ? 'rgba(255, 255, 255, 0.09)'
            : 'rgba(15, 23, 42, 0.045)')
      );
      const stroke = escapeXml(
        b.stroke ||
          (sheetTheme.polarity === 'dark'
            ? 'rgba(255, 255, 255, 0.72)'
            : 'rgba(71, 85, 105, 0.52)')
      );
      return `<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.35" stroke-dasharray="6 4"/>`;
    })
    .join('\n  ');

  const edgeXml = edges
    .map((e) => {
      const col = escapeXml(e.color || sheetTheme.lineColor);
      const op = e.color ? '0.9' : sheetTheme.polarity === 'dark' ? '0.68' : '0.82';
      if (e.tapered) {
        return `<path d="${e.d}" fill="${col}" stroke="none" opacity="${op}"/>`;
      }
      return `<path d="${e.d}" fill="none" stroke="${col}" stroke-width="${e.strokeWidth ?? 1.5}" stroke-linecap="round" stroke-linejoin="round" opacity="${op}"/>`;
    })
    .join('\n  ');

  const nodeXml = nodes
    .map((pn) => {
      const isRoot = pn.depth === 0;
      const isMain = pn.depth === 1;
      const isBorderless = Boolean(pn.borderless && !pn.node.style?.fill);
      const useMainInheritedFill =
        !isBorderless &&
        isMain &&
        !pn.node.style?.fill &&
        sheetTheme.presetId === 'xmind-native' &&
        Boolean(sheetTheme.mainFillInherited && pn.branchColor);
      const useSubInheritedFill =
        !isBorderless &&
        !isRoot &&
        !isMain &&
        !pn.node.style?.fill &&
        sheetTheme.presetId === 'xmind-native' &&
        Boolean(sheetTheme.subFillInherited && pn.branchColor);
      const inheritedSubBg = useSubInheritedFill
        ? mixHexColors(
            pn.branchColor!,
            sheetTheme.canvasBg,
            sheetTheme.polarity === 'dark' ? 0.19 : 0.15
          )
        : undefined;
      const inheritedSubBorder = useSubInheritedFill
        ? mixHexColors(
            pn.branchColor!,
            sheetTheme.canvasBg,
            sheetTheme.polarity === 'dark' ? 0.36 : 0.28
          )
        : undefined;
      const fill = isBorderless
        ? 'none'
        : pn.node.style?.fill ||
          (isRoot
            ? sheetTheme.rootFill
            : useMainInheritedFill
              ? pn.branchColor!
              : inheritedSubBg
                ? inheritedSubBg
                : isMain
                  ? sheetTheme.mainFill
                  : sheetTheme.subFill);
      const stroke = isBorderless
        ? 'none'
        : isRoot
          ? pn.node.style?.branchColor || sheetTheme.rootStroke
          : useMainInheritedFill
            ? pn.branchColor!
            : inheritedSubBorder
              ? inheritedSubBorder
              : isMain
                ? pn.branchColor || sheetTheme.mainBorder
                : pn.node.style?.branchColor || sheetTheme.subBorder;
      const textColor =
        pn.node.style?.color ||
        (isRoot
          ? sheetTheme.rootTextColor
          : useMainInheritedFill
            ? contrastTextFor(pn.branchColor!)
            : inheritedSubBg
              ? contrastTextFor(inheritedSubBg)
              : sheetTheme.textColor);
      const padX =
        pn.padX ?? (isRoot ? 22 : isMain ? (pn.borderless ? 8 : 14) : pn.borderless ? 7 : 12);
      const padY =
        pn.padY ?? (isRoot ? 11 : isMain ? (pn.borderless ? 4 : 8) : pn.borderless ? 3 : 6);
      const hasTitleText = Boolean(pn.node.title.trim());
      const markersCount = pn.node.markers?.length ?? 0;
      const isMarkerOnly =
        markersCount > 0 && !hasTitleText && !pn.equationHeight && !pn.imageHeight;
      const hasVisibleTitle =
        hasTitleText || (!pn.equationHeight && !pn.imageHeight && !isMarkerOnly);
      const inlineMarkersW =
        pn.markersHeight === 0 && markersCount > 0
          ? (pn.markersWidth ?? markersCount * 20)
          : 0;
      let cursorY = pn.y + padY;
      const parts: string[] = [];
      if (!isBorderless) {
        parts.push(
          `<rect x="${pn.x}" y="${pn.y}" width="${pn.width}" height="${pn.height}" rx="${isRoot ? 12 : isMain ? 10 : 8}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${isRoot ? 2 : isMain ? 1.5 : 1}"/>`
        );
      }
      if (pn.markersHeight > 0) {
        cursorY += pn.markersHeight + 4;
      }

      if (pn.imageHeight > 0 && pn.node.image?.assetHash) {
        const variant = pn.imageWidth > 420 ? 'original' : 'thumb';
        const href = imageDataMap.get(`${pn.node.image.assetHash}:${variant}`);
        if (href) {
          const imgX = pn.x + (pn.width - pn.imageWidth) / 2;
          parts.push(
            `<image href="${href}" x="${imgX}" y="${cursorY}" width="${pn.imageWidth}" height="${pn.imageHeight}" preserveAspectRatio="xMidYMid meet"/>`
          );
        }
        cursorY += pn.imageHeight + (hasVisibleTitle || pn.equationHeight > 0 ? 8 : 0);
      }

      if (hasVisibleTitle) {
        const resolvedAlign: 'left' | 'center' | 'right' =
          pn.node.style?.textAlign ??
          (isRoot || (pn.side === 'down' && !isBorderless) ? 'center' : 'left');
        const contentLeft = pn.x + padX + inlineMarkersW;
        const contentAvailW = Math.max(
          12,
          pn.width - padX * 2 - inlineMarkersW - pn.badgesWidth
        );
        const textX =
          resolvedAlign === 'center'
            ? contentLeft + contentAvailW / 2
            : resolvedAlign === 'right'
              ? contentLeft + contentAvailW
              : contentLeft;
        const anchor =
          resolvedAlign === 'center'
            ? 'middle'
            : resolvedAlign === 'right'
              ? 'end'
              : 'start';
        const baseWeight = isRoot ? 700 : pn.depth === 1 ? 600 : 400;
        for (let i = 0; i < pn.richLines.length; i++) {
          const centerY = cursorY + (i + 0.5) * pn.lineHeight - 1;
          const tspans = pn.richLines[i]
            .map((run) => {
              const fillAttr = escapeXml(run.color || textColor);
              const fw = run.bold ? 700 : baseWeight;
              const fs = run.italic ? 'italic' : 'normal';
              return `<tspan fill="${fillAttr}" font-weight="${fw}" font-style="${fs}">${escapeXml(run.text || ' ')}</tspan>`;
            })
            .join('');
          parts.push(
            `<text x="${textX}" y="${centerY}" text-anchor="${anchor}" dominant-baseline="central" font-size="${pn.fontSize}" font-family="${fontStack}">${tspans}</text>`
          );
        }
      }

      if (pn.node.labels && pn.node.labels.length > 0) {
        let lx = pn.x + padX;
        const ly = pn.y + pn.height - padY - 18;
        for (const lbl of pn.node.labels) {
          const lw = Math.max(28, lbl.length * 9 + 12);
          parts.push(
            `<rect x="${lx}" y="${ly}" width="${lw}" height="18" rx="9" fill="${escapeXml(sheetTheme.subFill)}" stroke="${escapeXml(sheetTheme.subBorder)}" stroke-width="1"/>`
          );
          parts.push(
            `<text x="${lx + lw / 2}" y="${ly + 12.5}" text-anchor="middle" fill="${escapeXml(sheetTheme.mutedColor)}" font-size="10.5" font-family="${fontStack}">${escapeXml(lbl)}</text>`
          );
          lx += lw + 4;
        }
      }

      return `<g>${parts.join('')}</g>`;
    })
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(bounds.width)}" height="${Math.ceil(bounds.height)}" viewBox="${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}">
  <rect x="${bounds.minX}" y="${bounds.minY}" width="${bounds.width}" height="${bounds.height}" fill="${escapeXml(sheetTheme.canvasBg)}"/>
  <g>${boundaryXml}</g>
  <g>${edgeXml}</g>
  <g>${nodeXml}</g>
</svg>`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const lower = filename.toLowerCase();
  const filterDisplay = lower.endsWith('.svg')
    ? 'SVG Vector (*.svg)'
    : lower.endsWith('.png')
      ? 'PNG Image (*.png)'
      : '';
  const filterPattern = lower.endsWith('.svg')
    ? '*.svg'
    : lower.endsWith('.png')
      ? '*.png'
      : '';
  void saveBlobFile(blob, filename, filterDisplay, filterPattern);
}

export async function exportMindMapSvg(
  nodes: PositionedNode[],
  edges: LayoutEdge[],
  bounds: LayoutBounds,
  sheetTheme: EffectiveSheetTheme,
  baseFilename: string,
  boundaries: PositionedBoundary[] = []
): Promise<void> {
  const svg = await buildStandaloneSvg(nodes, edges, bounds, sheetTheme, boundaries);
  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, `${baseFilename}.svg`);
}

export async function exportMindMapPng(
  nodes: PositionedNode[],
  edges: LayoutEdge[],
  bounds: LayoutBounds,
  sheetTheme: EffectiveSheetTheme,
  baseFilename: string,
  boundaries: PositionedBoundary[] = []
): Promise<void> {
  const svg = await buildStandaloneSvg(nodes, edges, bounds, sheetTheme, boundaries);
  const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const scale = 2;

  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bounds.width * scale));
      canvas.height = Math.max(1, Math.round(bounds.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.scale(scale, scale);
      ctx.fillStyle = sheetTheme.canvasBg;
      ctx.fillRect(0, 0, bounds.width, bounds.height);
      ctx.drawImage(img, 0, 0, bounds.width, bounds.height);
      canvas.toBlob((blob) => {
        if (!blob) {
          reject(new Error('Failed to encode PNG'));
          return;
        }
        triggerDownload(blob, `${baseFilename}.png`);
        resolve();
      }, 'image/png');
    };
    img.onerror = () => reject(new Error('Failed to rasterize SVG'));
    img.src = svgUrl;
  });
}
