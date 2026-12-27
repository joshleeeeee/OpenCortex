import { useMemo } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../../i18n';

export interface HeadingItem {
  level: number;
  text: string;
  line: number;
}

function stripInlineMarkdown(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .trim();
}

/**
 * Extracts Markdown headings (H1-H6) with 1-based line numbers,
 * skipping any lines inside fenced code blocks (``` or ~~~).
 */
export function extractHeadings(markdown: string): HeadingItem[] {
  const headings: HeadingItem[] = [];
  const lines = markdown.split('\n');
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const match = rawLine.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (match) {
      const cleaned = stripInlineMarkdown(match[2]);
      if (cleaned) {
        headings.push({
          level: match[1].length,
          text: cleaned,
          line: i + 1,
        });
      }
    }
  }

  return headings;
}

interface NoteOutlineProps {
  headings: HeadingItem[];
  activeLine: number;
  onJump: (line: number) => void;
  onClose: () => void;
}

export function NoteOutline({
  headings,
  activeLine,
  onJump,
  onClose,
}: NoteOutlineProps) {
  const { messages, t } = useI18n();
  const minLevel = useMemo(() => {
    if (headings.length === 0) return 1;
    return Math.min(...headings.map((h) => h.level));
  }, [headings]);

  const activeHeadingLine = useMemo(() => {
    let found = -1;
    for (const h of headings) {
      if (h.line <= activeLine) {
        found = h.line;
      } else {
        break;
      }
    }
    if (found === -1 && headings.length > 0) {
      found = headings[0].line;
    }
    return found;
  }, [headings, activeLine]);

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="absolute inset-0 z-20 bg-black/45 md:hidden"
        onClick={onClose}
      />

      {/* Minimalist left-side editorial Table of Contents */}
      <aside
        data-outline="true"
        className="group/outline absolute inset-y-0 left-0 z-30 flex w-64 max-w-[80vw] shrink-0 flex-col bg-oc-sidebar shadow-2xl md:static md:z-auto md:w-52 lg:w-56 md:bg-oc-bg md:shadow-none"
      >
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-6">
          {/* Eyebrow label + subtle hover close */}
          <div className="mb-3.5 flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wide text-oc-muted/70">
              {messages.outline.title}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-oc-muted/70 opacity-100 transition hover:bg-oc-elevated hover:text-oc-text md:opacity-0 md:group-hover/outline:opacity-100 md:focus-visible:opacity-100"
              title={messages.outline.closeTitle}
              aria-label={messages.outline.closeTitle}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {headings.length === 0 ? (
            <div className="py-4 text-xs leading-relaxed text-oc-muted/70">
              {messages.outline.emptyLine1}
              <br />
              {messages.outline.emptyLine2Before}{' '}
              <code className="rounded bg-oc-elevated px-1 py-0.5 font-mono text-[10px]">
                {messages.outline.emptyCode}
              </code>{' '}
              {messages.outline.emptyLine2After}
            </div>
          ) : (
            <nav className="space-y-2.5" aria-label={messages.outline.navAria}>
              {headings.map((h) => {
                const indentDepth = Math.max(0, h.level - minLevel);
                const isActive = h.line === activeHeadingLine;
                return (
                  <button
                    key={`${h.line}-${h.text}`}
                    type="button"
                    onClick={() => {
                      onJump(h.line);
                      if (typeof window !== 'undefined' && window.innerWidth < 768) {
                        onClose();
                      }
                    }}
                    style={{ paddingLeft: `${indentDepth * 12}px` }}
                    title={t(messages.outline.jumpTitle, { line: h.line, text: h.text })}
                    className={`block w-full text-left text-[13px] leading-snug transition-colors ${
                      isActive
                        ? 'font-semibold text-oc-text'
                        : 'font-normal text-oc-muted/70 hover:text-oc-text'
                    }`}
                  >
                    <span className="line-clamp-2">{h.text}</span>
                  </button>
                );
              })}
            </nav>
          )}
        </div>
      </aside>
    </>
  );
}
