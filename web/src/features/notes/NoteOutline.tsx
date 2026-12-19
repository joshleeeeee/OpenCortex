import { useMemo } from 'react';
import { ListTree, X } from 'lucide-react';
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
  width?: number;
  onJump: (line: number) => void;
  onClose: () => void;
}

export function NoteOutline({
  headings,
  activeLine,
  width = 300,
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

      <aside
        data-outline="true"
        style={{ '--right-panel-w': `${width}px` } as React.CSSProperties}
        className="absolute inset-y-0 right-0 z-30 flex w-72 max-w-[85vw] shrink-0 flex-col border-l border-oc-border bg-oc-sidebar shadow-2xl md:static md:z-auto md:w-[var(--right-panel-w)] md:shadow-none"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-oc-border px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-oc-text">
            <ListTree className="h-3.5 w-3.5 text-oc-accent" />
            <span>{messages.outline.title}</span>
            <span className="rounded bg-oc-elevated px-1.5 py-0.5 text-[10px] font-medium text-oc-muted tabular-nums">
              {headings.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
            title={messages.outline.closeTitle}
            aria-label={messages.outline.closeTitle}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Headings List */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2.5">
          {headings.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs leading-relaxed text-oc-muted">
              {messages.outline.emptyLine1}
              <br />
              {messages.outline.emptyLine2Before}{' '}
              <code className="rounded bg-oc-elevated px-1 py-0.5 font-mono text-[10px]">
                {messages.outline.emptyCode}
              </code>{' '}
              {messages.outline.emptyLine2After}
            </div>
          ) : (
            <nav className="space-y-0.5" aria-label={messages.outline.navAria}>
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
                    className={`relative flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2.5 text-left text-xs transition ${
                      isActive
                        ? 'bg-oc-accent/15 font-medium text-oc-accent'
                        : 'text-oc-muted hover:bg-oc-elevated hover:text-oc-text'
                    }`}
                    style={{ paddingLeft: `${10 + indentDepth * 14}px` }}
                    title={t(messages.outline.jumpTitle, { line: h.line, text: h.text })}
                  >
                    {isActive && (
                      <span
                        className="absolute bottom-1.5 left-1 top-1.5 w-0.5 rounded-full bg-oc-accent"
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{h.text}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] opacity-55">
                      H{h.level}
                    </span>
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
