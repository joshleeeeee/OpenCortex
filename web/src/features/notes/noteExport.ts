import katex from 'katex';
import { type ResolvedLanguage } from '../../i18n';
import { resolveAssetUrl } from '../../services/api';
import { type ThemePreset } from '../../themes/presets';
import { renderMermaidSvg } from './mermaidRenderer';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

const CALLOUT_HEADER_RE = /^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](.*)$/i;
const CALLOUT_META: Record<string, { zh: string; en: string; color: string; bg: string; icon: string }> = {
  note: { zh: '说明', en: 'Note', color: '#3b82f6', bg: 'rgba(59,130,246,0.09)', icon: 'ℹ' },
  tip: { zh: '提示', en: 'Tip', color: '#10b981', bg: 'rgba(16,185,129,0.09)', icon: '✦' },
  important: { zh: '重要', en: 'Important', color: '#a855f7', bg: 'rgba(168,85,247,0.09)', icon: '!' },
  warning: { zh: '警告', en: 'Warning', color: '#f59e0b', bg: 'rgba(245,158,11,0.10)', icon: '▲' },
  caution: { zh: '注意', en: 'Caution', color: '#ef4444', bg: 'rgba(239,68,68,0.10)', icon: '✕' },
};

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (trimmed[i] === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += trimmed[i];
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseTableAligns(line: string): ('left' | 'center' | 'right')[] | null {
  if (!line.includes('|') && !line.trim().startsWith('-')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const aligns: ('left' | 'center' | 'right')[] = [];
  for (const cell of cells) {
    if (!/^:?-{2,}:?$/.test(cell)) return null;
    if (cell.startsWith(':') && cell.endsWith(':')) aligns.push('center');
    else if (cell.endsWith(':')) aligns.push('right');
    else aligns.push('left');
  }
  return aligns;
}

function renderInlineMarkdown(
  text: string,
  imageMap: Map<string, string>,
  requireDataUrlImages: boolean
): string {
  const tokenRe =
    /(!\[[^\]]*\]\([^)]+\)|`[^`]+`|\$[^$\n]+\$|\*\*[^*]+\*\*|~~[^~]+~~|==[^=\n]+==|(?<!\*)\*[^*\s][^*]*?\*(?!\*)|\[[^\]]+\]\([^)]+\))/g;

  let out = '';
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > lastIdx) {
      out += escapeHtml(text.slice(lastIdx, m.index));
    }
    const tok = m[0];
    if (tok.startsWith('![')) {
      const im = tok.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (im) {
        const rawAlt = im[1];
        const widthMatch = rawAlt.match(/^(.*?)\|(\d{2,4})$/);
        const alt = widthMatch ? widthMatch[1].trim() : rawAlt;
        const customWidth = widthMatch ? parseInt(widthMatch[2], 10) : null;
        const rawUrl = im[2].trim();
        const inlined = imageMap.get(rawUrl);
        const src = inlined || (requireDataUrlImages ? '' : resolveAssetUrl(rawUrl));
        if (src) {
          const widthStyle =
            customWidth && customWidth >= 60 && customWidth <= 2400
              ? ` style="width:${customWidth}px;max-width:100%"`
              : '';
          out += `<figure class="oc-exp-figure"><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${widthStyle} />${
            alt ? `<figcaption>${escapeHtml(alt)}</figcaption>` : ''
          }</figure>`;
        } else {
          out += `<div class="oc-exp-video-note">🖼 [${escapeHtml(alt || rawUrl)}]</div>`;
        }
      } else {
        out += escapeHtml(tok);
      }
    } else if (tok.startsWith('`') && tok.endsWith('`')) {
      out += `<code class="oc-exp-inline-code">${escapeHtml(tok.slice(1, -1))}</code>`;
    } else if (tok.startsWith('$') && tok.endsWith('$') && tok.length > 2) {
      try {
        out += katex.renderToString(tok.slice(1, -1), {
          displayMode: false,
          throwOnError: false,
          strict: 'ignore',
          output: 'mathml',
        });
      } catch {
        out += escapeHtml(tok);
      }
    } else if (tok.startsWith('**') && tok.endsWith('**')) {
      out += `<strong>${escapeHtml(tok.slice(2, -2))}</strong>`;
    } else if (tok.startsWith('~~') && tok.endsWith('~~')) {
      out += `<del>${escapeHtml(tok.slice(2, -2))}</del>`;
    } else if (tok.startsWith('==') && tok.endsWith('==')) {
      out += `<mark class="oc-exp-mark">${escapeHtml(tok.slice(2, -2))}</mark>`;
    } else if (tok.startsWith('*') && tok.endsWith('*')) {
      out += `<em>${escapeHtml(tok.slice(1, -1))}</em>`;
    } else if (tok.startsWith('[')) {
      const lm = tok.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (lm) {
        out += `<a href="${escapeHtml(lm[2].trim())}" class="oc-exp-link">${escapeHtml(lm[1])}</a>`;
      } else {
        out += escapeHtml(tok);
      }
    }
    lastIdx = m.index + tok.length;
  }
  if (lastIdx < text.length) {
    out += escapeHtml(text.slice(lastIdx));
  }
  return out;
}

async function renderMarkdownBodyHtml(
  markdown: string,
  preset: ThemePreset,
  lang: ResolvedLanguage,
  forPrint: boolean
): Promise<string> {
  // Pre-inline all referenced images so canvas/print export is 100% self-contained
  const imageUrls = new Set<string>();
  const imgRe = /!\[[^\]]*\]\(([^)]+)\)/g;
  let im: RegExpExecArray | null;
  while ((im = imgRe.exec(markdown)) !== null) {
    const raw = im[1].trim();
    if (raw && !/\.(mp4|m4v|webm|mov|mkv|ogv|ogg)(\?.*)?$/i.test(raw)) {
      imageUrls.add(raw);
    }
  }
  const imageMap = new Map<string, string>();
  await Promise.all(
    Array.from(imageUrls).map(async (rawUrl) => {
      const resolved = resolveAssetUrl(rawUrl);
      const dataUrl = await fetchAsDataUrl(resolved);
      if (dataUrl) {
        imageMap.set(rawUrl, dataUrl);
      }
    })
  );

  const requireDataUrlImages = !forPrint;
  const renderInline = (s: string) => renderInlineMarkdown(s, imageMap, requireDataUrlImages);

  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // 1. Fenced code block (including Mermaid)
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const marker = trimmed.startsWith('~~~') ? '~~~' : '```';
      const codeLang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(marker)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence

      const codeText = codeLines.join('\n');
      if (codeLang.toLowerCase() === 'mermaid' && codeText.trim()) {
        try {
          const svg = await renderMermaidSvg(codeText, forPrint ? 'snow-minimal' : preset.id);
          htmlParts.push(`<div class="oc-exp-mermaid">${svg}</div>`);
        } catch {
          htmlParts.push(
            `<div class="oc-exp-code-block"><div class="oc-exp-code-head">mermaid</div><pre><code>${escapeHtml(codeText)}</code></pre></div>`
          );
        }
      } else {
        htmlParts.push(
          `<div class="oc-exp-code-block"><div class="oc-exp-code-head"><span class="oc-exp-dots"><i class="r"></i><i class="y"></i><i class="g"></i></span><span>${escapeHtml(codeLang || 'code')}</span></div><pre><code>${escapeHtml(codeText)}</code></pre></div>`
        );
      }
      continue;
    }

    // 2. Block math $$ ... $$
    if (trimmed.startsWith('$$')) {
      let mathBody = '';
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        mathBody = trimmed.slice(2, -2).trim();
        i++;
      } else {
        const parts: string[] = [];
        const firstRest = trimmed.slice(2).trim();
        if (firstRest) parts.push(firstRest);
        i++;
        while (i < lines.length && !lines[i].trim().endsWith('$$')) {
          parts.push(lines[i]);
          i++;
        }
        if (i < lines.length) {
          const lastHead = lines[i].trim().slice(0, -2).trim();
          if (lastHead) parts.push(lastHead);
          i++;
        }
        mathBody = parts.join('\n').trim();
      }
      if (mathBody) {
        try {
          const rendered = katex.renderToString(mathBody, {
            displayMode: true,
            throwOnError: false,
            strict: 'ignore',
            output: 'mathml',
          });
          htmlParts.push(`<div class="oc-exp-math">${rendered}</div>`);
        } catch {
          htmlParts.push(`<pre class="oc-exp-math">${escapeHtml(mathBody)}</pre>`);
        }
      }
      continue;
    }

    // 3. Horizontal rule
    if (/^\s*([-*_]){3,}\s*$/.test(line)) {
      htmlParts.push('<hr class="oc-exp-hr" />');
      i++;
      continue;
    }

    // 4. Heading
    const headingMatch = line.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      htmlParts.push(
        `<h${level} class="oc-exp-h${level}">${renderInline(headingMatch[2])}</h${level}>`
      );
      i++;
      continue;
    }

    // 5. GFM Table
    if (line.includes('|') && i + 1 < lines.length) {
      const aligns = parseTableAligns(lines[i + 1]);
      if (aligns) {
        const headers = splitTableRow(line);
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const ths = headers
          .map(
            (h, idx) =>
              `<th style="text-align:${aligns[idx] ?? 'left'}">${renderInline(h)}</th>`
          )
          .join('');
        const trs = rows
          .map(
            (r) =>
              `<tr>${headers
                .map(
                  (_, idx) =>
                    `<td style="text-align:${aligns[idx] ?? 'left'}">${renderInline(r[idx] ?? '')}</td>`
                )
                .join('')}</tr>`
          )
          .join('');
        htmlParts.push(
          `<div class="oc-exp-table-wrap"><table class="oc-exp-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`
        );
        continue;
      }
    }

    // 6. Callout or Blockquote
    const calloutMatch = trimmed.match(CALLOUT_HEADER_RE);
    if (calloutMatch) {
      const kind = calloutMatch[1].toLowerCase();
      const customTitle = calloutMatch[2].trim();
      const meta = CALLOUT_META[kind] ?? CALLOUT_META.note;
      const titleText = customTitle || (lang === 'zh-CN' ? meta.zh : meta.en);
      i++;
      const bodyLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        bodyLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      const bodyHtml = bodyLines
        .map((bl) => `<p>${renderInline(bl)}</p>`)
        .join('');
      htmlParts.push(
        `<div class="oc-exp-callout" style="border-left-color:${meta.color};background:${meta.bg}"><div class="oc-exp-callout-title" style="color:${meta.color}"><span class="oc-exp-callout-icon" style="background:${meta.color}">${meta.icon}</span><span>${escapeHtml(titleText)}</span></div><div class="oc-exp-callout-body">${bodyHtml}</div></div>`
      );
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      htmlParts.push(
        `<blockquote class="oc-exp-quote">${qLines
          .map((ql) => `<p>${renderInline(ql)}</p>`)
          .join('')}</blockquote>`
      );
      continue;
    }

    // 7. Lists (task / unordered / ordered)
    if (/^\s*(?:[-*+]\s+|\d+\.\s+)/.test(line)) {
      const isOrdered = /^\s*\d+\.\s+/.test(line);
      const listItems: string[] = [];
      while (i < lines.length && /^\s*(?:[-*+]\s+|\d+\.\s+)/.test(lines[i])) {
        const cur = lines[i];
        const leadingSpaces = cur.match(/^\s*/)?.[0].replace(/\t/g, '  ').length ?? 0;
        const depth = Math.min(4, Math.floor(leadingSpaces / 2));
        const taskM = cur.match(/^\s*[-*+]\s+\[([ xX])\]\s*(.*)$/);
        if (taskM) {
          const checked = taskM[1].toLowerCase() === 'x';
          listItems.push(
            `<li class="oc-exp-task${checked ? ' is-done' : ''}" style="margin-left:${depth * 18}px"><span class="oc-exp-check">${checked ? '☑' : '☐'}</span><span>${renderInline(taskM[2])}</span></li>`
          );
        } else {
          const content = cur.replace(/^\s*(?:[-*+]\s+|\d+\.\s+)/, '');
          listItems.push(
            `<li style="margin-left:${depth * 18}px">${renderInline(content)}</li>`
          );
        }
        i++;
      }
      const tag = isOrdered ? 'ol' : 'ul';
      htmlParts.push(`<${tag} class="oc-exp-list">${listItems.join('')}</${tag}>`);
      continue;
    }

    // 8. Standalone video tag placeholder
    if (/<video[^>]*>/i.test(trimmed)) {
      htmlParts.push(
        `<div class="oc-exp-video-note">${lang === 'zh-CN' ? '🎬 [本地视频片段]' : '🎬 [Local video clip]'}</div>`
      );
      i++;
      continue;
    }

    // 9. Paragraph (collect contiguous plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^\s*(?:#{1,6}\s+|```|~~~|\$\$|>\s?|[-*+]\s+|\d+\.\s+|([-*_]){3,}\s*$)/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    htmlParts.push(
      `<p class="oc-exp-p">${paraLines.map((pl) => renderInline(pl)).join('<br />')}</p>`
    );
  }

  return htmlParts.join('\n');
}

function buildExportStyles(preset: ThemePreset, forPrint: boolean): string {
  const bg = forPrint ? '#ffffff' : preset.colors.bg;
  const text = forPrint ? '#0f172a' : preset.colors.text;
  const muted = forPrint ? '#475569' : preset.colors.muted;
  const border = forPrint ? '#e2e8f0' : preset.colors.border;
  const elevated = forPrint ? '#f1f5f9' : preset.colors.elevated;
  const codeBg = forPrint ? '#f8fafc' : preset.colors.code;
  const accent = forPrint ? '#2563eb' : preset.colors.accent;
  const markBg = forPrint
    ? 'rgba(253, 224, 71, 0.55)'
    : preset.polarity === 'dark'
      ? 'rgba(251, 191, 36, 0.28)'
      : 'rgba(253, 224, 71, 0.55)';
  const markText = forPrint ? '#0f172a' : preset.polarity === 'dark' ? '#fef3c7' : '#0f172a';

  return `
    @page { size: A4; margin: 16mm 14mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body {
      margin: 0;
      padding: 0;
      background: ${bg};
      color: ${text};
      font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      font-size: 15px;
      line-height: 1.75;
    }
    .oc-exp-root {
      background: ${bg};
      color: ${text};
      padding: ${forPrint ? '0' : '44px 48px 40px'};
      width: 100%;
    }
    .oc-exp-doc-title {
      font-size: 26px;
      font-weight: 800;
      line-height: 1.3;
      margin: 0 0 8px 0;
      color: ${text};
    }
    .oc-exp-doc-meta {
      font-size: 12px;
      color: ${muted};
      padding-bottom: 18px;
      margin-bottom: 24px;
      border-bottom: 1px solid ${border};
    }
    .oc-exp-h1 { font-size: 24px; font-weight: 700; margin: 26px 0 12px; line-height: 1.35; break-after: avoid; }
    .oc-exp-h2 { font-size: 20px; font-weight: 700; margin: 22px 0 10px; line-height: 1.4; break-after: avoid; }
    .oc-exp-h3 { font-size: 17px; font-weight: 600; margin: 18px 0 8px; line-height: 1.45; break-after: avoid; }
    .oc-exp-h4, .oc-exp-h5, .oc-exp-h6 { font-size: 15px; font-weight: 600; margin: 14px 0 6px; break-after: avoid; }
    .oc-exp-p { margin: 0 0 12px; word-break: break-word; }
    .oc-exp-inline-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.88em;
      background: ${elevated};
      border: 1px solid ${border};
      padding: 1px 5px;
      border-radius: 4px;
    }
    .oc-exp-mark { background: ${markBg}; color: ${markText}; padding: 1px 4px; border-radius: 3px; }
    .oc-exp-link { color: ${accent}; text-decoration: underline; }
    .oc-exp-hr { border: none; border-top: 1px solid ${border}; margin: 20px 0; }
    .oc-exp-quote {
      margin: 14px 0;
      padding: 8px 14px;
      border-left: 3px solid ${accent};
      background: ${elevated};
      color: ${muted};
      border-radius: 0 8px 8px 0;
      break-inside: avoid;
    }
    .oc-exp-quote p { margin: 4px 0; }
    .oc-exp-callout {
      margin: 14px 0;
      padding: 10px 14px;
      border-left: 3px solid ${accent};
      border-radius: 0 8px 8px 0;
      break-inside: avoid;
    }
    .oc-exp-callout-title {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 700;
      font-size: 13px;
      margin-bottom: 4px;
    }
    .oc-exp-callout-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 16px;
      height: 16px;
      border-radius: 9999px;
      color: #ffffff;
      font-size: 10px;
    }
    .oc-exp-callout-body p { margin: 4px 0; }
    .oc-exp-code-block {
      margin: 14px 0;
      border: 1px solid ${border};
      border-radius: 10px;
      overflow: hidden;
      background: ${codeBg};
      break-inside: avoid;
    }
    .oc-exp-code-head {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 12px;
      font-size: 11px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      color: ${muted};
      background: ${elevated};
      border-bottom: 1px solid ${border};
    }
    .oc-exp-dots { display: inline-flex; gap: 5px; }
    .oc-exp-dots i { display: inline-block; width: 9px; height: 9px; border-radius: 9999px; }
    .oc-exp-dots .r { background: #ff5f56; }
    .oc-exp-dots .y { background: #ffbd2e; }
    .oc-exp-dots .g { background: #27c93f; }
    .oc-exp-code-block pre {
      margin: 0;
      padding: 12px 14px;
      overflow-x: auto;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13px;
      line-height: 1.55;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .oc-exp-table-wrap {
      margin: 14px 0;
      border: 1px solid ${border};
      border-radius: 8px;
      overflow: hidden;
      break-inside: avoid;
    }
    .oc-exp-table { width: 100%; border-collapse: collapse; font-size: 13.5px; }
    .oc-exp-table th {
      background: ${elevated};
      padding: 8px 12px;
      border-bottom: 1px solid ${border};
      font-weight: 600;
    }
    .oc-exp-table td {
      padding: 7px 12px;
      border-bottom: 1px solid ${border};
    }
    .oc-exp-table tbody tr:last-child td { border-bottom: none; }
    .oc-exp-list { margin: 8px 0 14px; padding-left: 22px; }
    .oc-exp-list li { margin: 4px 0; }
    .oc-exp-task { list-style: none; display: flex; align-items: baseline; gap: 6px; margin-left: -18px; }
    .oc-exp-task.is-done { color: ${muted}; text-decoration: line-through; }
    .oc-exp-check { color: ${accent}; font-size: 14px; }
    .oc-exp-figure { margin: 14px 0; text-align: left; break-inside: avoid; }
    .oc-exp-figure img { max-width: 100%; height: auto; border-radius: 8px; border: 1px solid ${border}; display: block; }
    .oc-exp-figure figcaption { margin-top: 4px; font-size: 12px; color: ${muted}; }
    .oc-exp-mermaid {
      margin: 14px 0;
      padding: 16px;
      border: 1px solid ${border};
      border-radius: 10px;
      background: ${codeBg};
      text-align: center;
      break-inside: avoid;
    }
    .oc-exp-mermaid svg { max-width: 100%; height: auto; }
    .oc-exp-math { margin: 14px 0; text-align: center; overflow-x: auto; break-inside: avoid; }
    .oc-exp-video-note {
      margin: 12px 0;
      padding: 10px 14px;
      border: 1px dashed ${border};
      border-radius: 8px;
      color: ${muted};
      font-size: 13px;
    }
    .oc-exp-footer {
      margin-top: 28px;
      padding-top: 12px;
      border-top: 1px solid ${border};
      font-size: 11px;
      color: ${muted};
      display: flex;
      justify-content: space-between;
    }
  `;
}

function buildFullHtmlDocument(
  title: string,
  bodyHtml: string,
  preset: ThemePreset,
  forPrint: boolean,
  includeWatermark = false
): string {
  const styles = buildExportStyles(preset, forPrint);
  const dateStr = new Date().toLocaleDateString();
  const hasTopH1 = /^\s*<h1\b/i.test(bodyHtml);
  const headerBlock = hasTopH1
    ? ''
    : `<h1 class="oc-exp-doc-title">${escapeHtml(title)}</h1>${
        includeWatermark ? `<div class="oc-exp-doc-meta">OpenCortex · ${escapeHtml(dateStr)}</div>` : ''
      }`;
  const footerBlock = includeWatermark
    ? `<div class="oc-exp-footer"><span>OpenCortex</span><span>${escapeHtml(dateStr)}</span></div>`
    : '';

  return `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
<style>${styles}</style>
</head>
<body>
<div class="oc-exp-root">
${headerBlock}
${bodyHtml}
${footerBlock}
</div>
</body>
</html>`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Exports a Markdown note as a crisp 2x HiDPI Long PNG image.
 */
export async function exportNoteAsLongPng(
  title: string,
  markdown: string,
  preset: ThemePreset,
  lang: ResolvedLanguage,
  includeWatermark = false
): Promise<void> {
  const bodyHtml = await renderMarkdownBodyHtml(markdown, preset, lang, false);
  const styles = buildExportStyles(preset, false);
  const dateStr = new Date().toLocaleDateString();
  const hasTopH1 = /^\s*<h1\b/i.test(bodyHtml);
  const headerBlock = hasTopH1
    ? ''
    : `<h1 class="oc-exp-doc-title">${escapeHtml(title)}</h1>${
        includeWatermark ? `<div class="oc-exp-doc-meta">OpenCortex · ${escapeHtml(dateStr)}</div>` : ''
      }`;
  const footerBlock = includeWatermark
    ? `<div class="oc-exp-footer"><span>OpenCortex</span><span>${escapeHtml(dateStr)}</span></div>`
    : '';

  const targetWidth = 860;
  const innerHtml = `<div class="oc-exp-root">${headerBlock}${bodyHtml}${footerBlock}</div>`;

  // Measure rendered height offscreen
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-100000px';
  host.style.top = '0';
  host.style.width = `${targetWidth}px`;
  host.style.pointerEvents = 'none';
  host.innerHTML = `<style>${styles}</style>${innerHtml}`;
  document.body.appendChild(host);

  // Wait for any inline images to decode so height is exact
  const imgs = Array.from(host.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((res) => {
              img.onload = () => res();
              img.onerror = () => res();
            })
    )
  );

  const measuredHeight = Math.max(240, Math.ceil(host.scrollHeight));
  document.body.removeChild(host);

  // Serialize to valid XHTML for SVG foreignObject
  const doc = new DOMParser().parseFromString(
    `<!DOCTYPE html><html><head><style>${styles}</style></head><body>${innerHtml}</body></html>`,
    'text/html'
  );
  const xhtmlBody = new XMLSerializer().serializeToString(doc.body);
  const xhtmlStyle = `<style xmlns="http://www.w3.org/1999/xhtml">${styles}</style>`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${targetWidth}" height="${measuredHeight}">
    <foreignObject x="0" y="0" width="${targetWidth}" height="${measuredHeight}">
      <div xmlns="http://www.w3.org/1999/xhtml" style="width:${targetWidth}px;height:${measuredHeight}px;">
        ${xhtmlStyle}
        ${xhtmlBody}
      </div>
    </foreignObject>
  </svg>`;

  // IMPORTANT: Use a data: URL (not blob: URL) for SVG with <foreignObject>,
  // because Chromium / WebView2 taints canvases drawn from blob:-URL foreignObject SVGs.
  const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to rasterize note image'));
    img.src = svgDataUrl;
  });

  // 2x HiDPI while staying within browser max canvas height (16384px)
  const maxCanvasHeight = 16000;
  const scale = measuredHeight * 2 <= maxCanvasHeight ? 2 : Math.max(1, maxCanvasHeight / measuredHeight);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(targetWidth * scale);
  canvas.height = Math.round(measuredHeight * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.fillStyle = preset.colors.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.drawImage(image, 0, 0, targetWidth, measuredHeight);

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG export failed'))), 'image/png');
  });
  triggerBlobDownload(pngBlob, `${title || 'note'}.png`);
}

/**
 * Exports a Markdown note as a vector PDF using the native Chromium/WebView2 print pipeline.
 */
export async function exportNoteAsPdf(
  title: string,
  markdown: string,
  preset: ThemePreset,
  lang: ResolvedLanguage,
  includeWatermark = false
): Promise<void> {
  const bodyHtml = await renderMarkdownBodyHtml(markdown, preset, lang, true);
  const fullHtml = buildFullHtmlDocument(title || 'note', bodyHtml, preset, true, includeWatermark);

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument;
  if (!win || !doc) {
    document.body.removeChild(iframe);
    throw new Error('Print frame unavailable');
  }

  doc.open();
  doc.write(fullHtml);
  doc.close();

  const imgs = Array.from(doc.querySelectorAll('img'));
  await Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((res) => {
            img.onload = () => res();
            img.onerror = () => res();
          })
    )
  );

  // Temporarily set parent document title so "Save as PDF" defaults to the note title
  const prevTitle = document.title;
  document.title = title || 'OpenCortex';

  const cleanup = () => {
    document.title = prevTitle;
    if (iframe.parentNode) {
      iframe.parentNode.removeChild(iframe);
    }
  };

  win.onafterprint = cleanup;
  win.focus();
  win.print();
  // Fallback cleanup in case onafterprint doesn't fire
  window.setTimeout(cleanup, 60000);
}
