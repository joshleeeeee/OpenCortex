import { useEffect, useRef } from 'react';
import type { EditorState } from '@codemirror/state';
import {
  CalendarDays,
  CheckSquare,
  Film,
  GitBranch,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  List,
  ListOrdered,
  Minus,
  Quote,
  SquareCode,
  Table2,
} from 'lucide-react';
import { getMessages, type ResolvedLanguage, useI18n } from '../../i18n';

export type SlashActionType = 'upload-image' | 'upload-video' | 'snippet' | 'line-prefix' | 'date';
export type SlashCommandId =
  | 'image'
  | 'video'
  | 'code'
  | 'mermaid'
  | 'table'
  | 'todo'
  | 'quote'
  | 'hr'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'ul'
  | 'ol'
  | 'date';
export type SlashGroupKey = 'media' | 'blocks' | 'headings' | 'quick';

export interface SlashCommandItem {
  id: SlashCommandId;
  groupKey: SlashGroupKey;
  group: string;
  title: string;
  description: string;
  alias: string;
  keywords: string[];
  icon: typeof ImagePlus;
  action: SlashActionType;
  value?: string;
  cursorOffset?: number;
}

interface SlashCommandMeta {
  id: SlashCommandId;
  groupKey: SlashGroupKey;
  alias: string;
  keywords: string[];
  icon: typeof ImagePlus;
  action: SlashActionType;
  value?: string;
  cursorOffset?: number;
}

const SLASH_COMMAND_META: SlashCommandMeta[] = [
  {
    id: 'image',
    groupKey: 'media',
    alias: '/image',
    keywords: ['image', 'img', 'pic', 'photo', 'tp', '图片', '无损', '截图', 'upload'],
    icon: ImagePlus,
    action: 'upload-image',
  },
  {
    id: 'video',
    groupKey: 'media',
    alias: '/video',
    keywords: ['video', 'mp4', 'mov', 'webm', 'sp', '视频', '录像', 'upload'],
    icon: Film,
    action: 'upload-video',
  },
  {
    id: 'code',
    groupKey: 'blocks',
    alias: '/code',
    keywords: ['code', 'codeblock', 'fence', 'dm', '代码块', '代码'],
    icon: SquareCode,
    action: 'snippet',
    value: '```\n\n```',
    cursorOffset: 4,
  },
  {
    id: 'mermaid',
    groupKey: 'blocks',
    alias: '/mermaid',
    keywords: ['mermaid', 'diagram', 'flowchart', 'chart', 'sequence', 'lct', '流程图', '图表', '时序图'],
    icon: GitBranch,
    action: 'snippet',
  },
  {
    id: 'table',
    groupKey: 'blocks',
    alias: '/table',
    keywords: ['table', 'grid', 'bg', '表格', '表'],
    icon: Table2,
    action: 'snippet',
  },
  {
    id: 'todo',
    groupKey: 'blocks',
    alias: '/todo',
    keywords: ['todo', 'task', 'check', 'checkbox', 'db', '待办', '任务'],
    icon: CheckSquare,
    action: 'line-prefix',
    value: '- [ ] ',
  },
  {
    id: 'quote',
    groupKey: 'blocks',
    alias: '/quote',
    keywords: ['quote', 'blockquote', 'yy', '引用'],
    icon: Quote,
    action: 'line-prefix',
    value: '> ',
  },
  {
    id: 'hr',
    groupKey: 'blocks',
    alias: '/hr',
    keywords: ['hr', 'divider', 'line', 'fgx', '分割线', '分隔线'],
    icon: Minus,
    action: 'snippet',
    value: '---\n',
  },
  {
    id: 'h1',
    groupKey: 'headings',
    alias: '/h1',
    keywords: ['h1', 'heading1', 'title', 'bt', '一级标题', '标题'],
    icon: Heading1,
    action: 'line-prefix',
    value: '# ',
  },
  {
    id: 'h2',
    groupKey: 'headings',
    alias: '/h2',
    keywords: ['h2', 'heading2', 'subtitle', 'bt', '二级标题', '标题'],
    icon: Heading2,
    action: 'line-prefix',
    value: '## ',
  },
  {
    id: 'h3',
    groupKey: 'headings',
    alias: '/h3',
    keywords: ['h3', 'heading3', 'bt', '三级标题', '标题'],
    icon: Heading3,
    action: 'line-prefix',
    value: '### ',
  },
  {
    id: 'ul',
    groupKey: 'headings',
    alias: '/ul',
    keywords: ['ul', 'list', 'bullet', 'lb', '无序列表', '列表'],
    icon: List,
    action: 'line-prefix',
    value: '- ',
  },
  {
    id: 'ol',
    groupKey: 'headings',
    alias: '/ol',
    keywords: ['ol', 'number', 'ordered', 'bh', '有序列表', '编号', '列表'],
    icon: ListOrdered,
    action: 'line-prefix',
    value: '1. ',
  },
  {
    id: 'date',
    groupKey: 'quick',
    alias: '/date',
    keywords: ['date', 'today', 'rq', '日期', '今天'],
    icon: CalendarDays,
    action: 'date',
  },
];

export function getSlashCommands(lang: ResolvedLanguage): SlashCommandItem[] {
  const m = getMessages(lang).slash;
  return SLASH_COMMAND_META.map((meta) => ({
    ...meta,
    group: m.groups[meta.groupKey],
    title: m.commands[meta.id].title,
    description: m.commands[meta.id].description,
    value:
      meta.id === 'table'
        ? m.tableSnippet
        : meta.id === 'mermaid'
          ? m.mermaidSnippet
          : meta.value,
  }));
}

export interface SlashTrigger {
  from: number;
  to: number;
  query: string;
}

/**
 * Detects whether the cursor is currently completing a slash command (e.g. `/`, `/code`, `/图片`).
 * Ignores URLs (`https://...`), file paths (`vault/notes/`), fenced code blocks, and inline code.
 */
export function detectSlashTrigger(state: EditorState): SlashTrigger | null {
  const main = state.selection.main;
  if (!main.empty) return null;

  const line = state.doc.lineAt(main.head);
  const textBefore = line.text.slice(0, main.head - line.from);

  // Skip inside inline code (odd number of backticks before cursor on current line)
  let backtickCount = 0;
  for (let i = 0; i < textBefore.length; i++) {
    if (textBefore[i] === '`') backtickCount++;
  }
  if (backtickCount % 2 === 1) return null;

  // Match start-of-line or whitespace immediately followed by `/` and 0..24 non-space non-slash chars
  const match = textBefore.match(/(?:^|\s)\/([^\s/]{0,24})$/);
  if (!match) return null;

  // Skip inside fenced code blocks
  let inFence = false;
  for (let n = 1; n < line.number; n++) {
    const t = state.doc.line(n).text.trim();
    if (t.startsWith('```') || t.startsWith('~~~')) {
      inFence = !inFence;
    }
  }
  if (inFence) return null;

  const query = match[1];
  const from = main.head - query.length - 1;
  return { from, to: main.head, query };
}

export function filterSlashCommands(
  query: string,
  lang: ResolvedLanguage
): SlashCommandItem[] {
  const list = getSlashCommands(lang);
  const q = query.trim().toLowerCase();
  if (!q) return list;
  return list.filter((item) => {
    if (item.title.toLowerCase().includes(q)) return true;
    if (item.alias.slice(1).toLowerCase().includes(q)) return true;
    if (item.description.toLowerCase().includes(q)) return true;
    return item.keywords.some((k) => k.toLowerCase().includes(q));
  });
}

export function formatLocalDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface SlashCommandMenuProps {
  items: SlashCommandItem[];
  selectedIndex: number;
  x: number;
  y: number;
  openAbove: boolean;
  query: string;
  onHoverIndex: (idx: number) => void;
  onSelect: (item: SlashCommandItem) => void;
}

export function SlashCommandMenu({
  items,
  selectedIndex,
  x,
  y,
  openAbove,
  query,
  onHoverIndex,
  onSelect,
}: SlashCommandMenuProps) {
  const { messages, t } = useI18n();
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, items.length]);

  const panelWidth = 288;
  const clampedX =
    typeof window !== 'undefined'
      ? Math.max(12, Math.min(x, window.innerWidth - panelWidth - 12))
      : x;

  const positionStyle: React.CSSProperties = openAbove
    ? {
        left: clampedX,
        bottom:
          typeof window !== 'undefined' ? Math.max(12, window.innerHeight - y + 6) : 12,
      }
    : {
        left: clampedX,
        top: y + 6,
      };

  let lastGroup: string | null = null;

  return (
    <div
      data-slash-menu="true"
      className="fixed z-50 w-72 overflow-hidden rounded-xl border border-oc-border bg-oc-bg shadow-xl"
      style={positionStyle}
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="max-h-72 overflow-y-auto p-1.5">
        {items.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs text-oc-muted">
            {t(messages.slash.empty, { query })}
          </div>
        ) : (
          items.map((item, idx) => {
            const Icon = item.icon;
            const active = idx === selectedIndex;
            const showHeader = item.group !== lastGroup;
            lastGroup = item.group;

            return (
              <div key={item.id}>
                {showHeader && (
                  <div className="px-2.5 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-wide text-oc-muted first:pt-1">
                    {item.group}
                  </div>
                )}
                <button
                  ref={active ? activeRef : undefined}
                  type="button"
                  onMouseEnter={() => onHoverIndex(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSelect(item);
                  }}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                    active
                      ? 'bg-oc-accent/15 text-oc-accent'
                      : 'text-oc-text hover:bg-oc-elevated'
                  }`}
                >
                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                      active
                        ? 'border-oc-accent/40 bg-oc-bg text-oc-accent'
                        : 'border-oc-border bg-oc-sidebar text-oc-muted'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium">{item.title}</span>
                      <span className="shrink-0 font-mono text-[10px] text-oc-muted">
                        {item.alias}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-oc-muted">{item.description}</p>
                  </div>
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-oc-border bg-oc-sidebar/80 px-3 py-1.5 text-[10px] text-oc-muted">
        <span>{messages.slash.footerHint}</span>
        {query && <span className="font-mono text-oc-text">/{query}</span>}
      </div>
    </div>
  );
}
