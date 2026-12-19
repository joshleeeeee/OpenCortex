import { useMemo, useState } from 'react';
import { BookOpen, CornerDownLeft, Search, X } from 'lucide-react';
import { useI18n } from '../../i18n';

type EntryId =
  | 'h1-h3'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'inline-code'
  | 'ul'
  | 'ol'
  | 'todo'
  | 'quote'
  | 'code-block'
  | 'mermaid'
  | 'table'
  | 'hr'
  | 'link'
  | 'image'
  | 'video';

interface EntryMeta {
  id: EntryId;
  cursorOffset?: number;
  keywords: string[];
}

interface GroupMeta {
  key: 'text' | 'list' | 'block' | 'media';
  entries: EntryMeta[];
}

const SYNTAX_GROUP_META: GroupMeta[] = [
  {
    key: 'text',
    entries: [
      { id: 'h1-h3', keywords: ['heading', 'title', 'h1', 'h2', 'h3', '标题'] },
      { id: 'bold', keywords: ['bold', 'strong', '加粗', '粗体'] },
      { id: 'italic', keywords: ['italic', 'em', '斜体'] },
      { id: 'strike', keywords: ['strike', 'del', 'strikethrough', '删除线'] },
      { id: 'inline-code', keywords: ['code', 'inline', '行内代码', '代码'] },
    ],
  },
  {
    key: 'list',
    entries: [
      { id: 'ul', keywords: ['list', 'ul', 'bullet', '无序列表', '列表'] },
      { id: 'ol', keywords: ['list', 'ol', 'number', 'ordered', '有序列表', '编号'] },
      { id: 'todo', keywords: ['todo', 'task', 'checkbox', '待办', '复选框', '任务'] },
    ],
  },
  {
    key: 'block',
    entries: [
      { id: 'quote', keywords: ['quote', 'blockquote', '引用'] },
      {
        id: 'code-block',
        cursorOffset: 6,
        keywords: ['code', 'fence', 'block', '代码块', '高亮', '语言'],
      },
      {
        id: 'mermaid',
        keywords: ['mermaid', 'diagram', 'flowchart', 'sequence', 'chart', '流程图', '时序图', '图表'],
      },
      { id: 'table', keywords: ['table', 'grid', '表格', '对齐'] },
      { id: 'hr', keywords: ['hr', 'divider', 'line', '分割线', '分隔线'] },
    ],
  },
  {
    key: 'media',
    entries: [
      { id: 'link', keywords: ['link', 'url', 'href', '链接', '超链接'] },
      { id: 'image', cursorOffset: 8, keywords: ['image', 'img', 'pic', '图片', '截图'] },
      { id: 'video', cursorOffset: 12, keywords: ['video', 'mp4', '视频', '播放'] },
    ],
  },
];

const SHORTCUT_META: {
  keys: string;
  descKey:
    | 'slash'
    | 'find'
    | 'bold'
    | 'inlineCode'
    | 'italic'
    | 'toggleMode'
    | 'toggleSidebar'
    | 'globalSearch'
    | 'save'
    | 'tab'
    | 'esc';
}[] = [
  { keys: '/', descKey: 'slash' },
  { keys: 'Ctrl + F', descKey: 'find' },
  { keys: 'Ctrl + B', descKey: 'bold' },
  { keys: 'Ctrl + E', descKey: 'inlineCode' },
  { keys: 'Ctrl + I', descKey: 'italic' },
  { keys: 'Ctrl + Shift + M', descKey: 'toggleMode' },
  { keys: 'Ctrl + \\', descKey: 'toggleSidebar' },
  { keys: 'Ctrl + K', descKey: 'globalSearch' },
  { keys: 'Ctrl + S', descKey: 'save' },
  { keys: 'Tab', descKey: 'tab' },
  { keys: 'Esc', descKey: 'esc' },
];

interface MarkdownCheatsheetProps {
  width?: number;
  onClose: () => void;
  onInsert: (snippet: string, cursorOffset?: number) => void;
}

export function MarkdownCheatsheet({
  width = 300,
  onClose,
  onInsert,
}: MarkdownCheatsheetProps) {
  const { messages, resolvedLanguage, t } = useI18n();
  const [filter, setFilter] = useState('');

  const q = filter.trim().toLowerCase();

  const syntaxGroups = useMemo(() => {
    const cs = messages.cheatsheet;
    return SYNTAX_GROUP_META.map((group) => ({
      key: group.key,
      title: cs.groups[group.key],
      entries: group.entries.map((meta) => {
        const localized = cs.entries[meta.id];
        return {
          ...meta,
          label: localized.label,
          tip: localized.tip,
          syntax: localized.syntax,
          insert: localized.insert,
          cursorOffset:
            meta.id === 'image'
              ? localized.insert.indexOf('(') + 1
              : meta.cursorOffset,
        };
      }),
    }));
  }, [messages.cheatsheet, resolvedLanguage]);

  const filteredGroups = useMemo(() => {
    if (!q) return syntaxGroups;
    return syntaxGroups
      .map((group) => ({
        ...group,
        entries: group.entries.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            (item.tip?.toLowerCase().includes(q) ?? false) ||
            item.syntax.toLowerCase().includes(q) ||
            item.keywords.some((k) => k.toLowerCase().includes(q))
        ),
      }))
      .filter((group) => group.entries.length > 0);
  }, [syntaxGroups, q]);

  const filteredShortcuts = useMemo(() => {
    const list = SHORTCUT_META.map((sc) => ({
      keys: sc.keys,
      desc: messages.cheatsheet.shortcuts[sc.descKey],
    }));
    if (!q) return list;
    return list.filter(
      (s) => s.keys.toLowerCase().includes(q) || s.desc.toLowerCase().includes(q)
    );
  }, [messages.cheatsheet.shortcuts, q]);

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="absolute inset-0 z-20 bg-black/45 md:hidden"
        onClick={onClose}
      />

      <aside
        data-cheatsheet="true"
        style={{ '--right-panel-w': `${width}px` } as React.CSSProperties}
        className="absolute inset-y-0 right-0 z-30 flex w-80 max-w-[85vw] shrink-0 flex-col border-l border-oc-border bg-oc-sidebar shadow-2xl md:static md:z-auto md:w-[var(--right-panel-w)] md:shadow-none"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-oc-border px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-oc-text">
            <BookOpen className="h-3.5 w-3.5 text-oc-accent" />
            <span>{messages.cheatsheet.title}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
            title={messages.cheatsheet.closeTitle}
            aria-label={messages.cheatsheet.closeTitle}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Search Input */}
        <div className="shrink-0 border-b border-oc-border px-3 py-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-oc-muted" />
            <input
              type="text"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={messages.cheatsheet.filterPlaceholder}
              className="w-full rounded-lg border border-oc-border bg-oc-bg py-1.5 pl-8 pr-7 text-xs text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent focus:ring-2 focus:ring-oc-accent/20"
            />
            {filter && (
              <button
                type="button"
                onClick={() => setFilter('')}
                className="absolute right-2 rounded p-0.5 text-oc-muted hover:text-oc-text"
                title={messages.cheatsheet.clearFilter}
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-3">
          {filteredGroups.length === 0 && filteredShortcuts.length === 0 ? (
            <div className="py-10 text-center text-xs text-oc-muted">
              {t(messages.cheatsheet.empty, { query: filter })}
            </div>
          ) : (
            <>
              {filteredGroups.map((group) => (
                <section key={group.key}>
                  <h3 className="mb-1.5 px-0.5 text-[10px] font-semibold uppercase tracking-wide text-oc-muted">
                    {group.title}
                  </h3>
                  <div className="space-y-1.5">
                    {group.entries.map((entry) => (
                      <div
                        key={entry.id}
                        className="group rounded-lg border border-oc-border bg-oc-bg p-2.5 transition hover:border-oc-accent/50"
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-oc-text">
                            {entry.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => onInsert(entry.insert, entry.cursorOffset)}
                            className="flex shrink-0 items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium text-oc-accent transition hover:bg-oc-accent/15"
                            title={t(messages.cheatsheet.insertTitle, { label: entry.label })}
                          >
                            <CornerDownLeft className="h-2.5 w-2.5" />
                            <span>{messages.cheatsheet.insert}</span>
                          </button>
                        </div>
                        <pre className="overflow-x-auto rounded-md bg-oc-code px-2 py-1.5 font-mono text-[11px] leading-relaxed text-oc-text/90">
                          {entry.syntax}
                        </pre>
                        {entry.tip && (
                          <p className="mt-1 text-[10px] text-oc-muted">{entry.tip}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              ))}

              {filteredShortcuts.length > 0 && (
                <section>
                  <h3 className="mb-1.5 px-0.5 text-[10px] font-semibold uppercase tracking-wide text-oc-muted">
                    {messages.cheatsheet.shortcutsTitle}
                  </h3>
                  <div className="overflow-hidden rounded-lg border border-oc-border bg-oc-bg divide-y divide-oc-border">
                    {filteredShortcuts.map((sc) => (
                      <div
                        key={sc.keys}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="text-oc-muted">{sc.desc}</span>
                        <kbd className="shrink-0 rounded border border-oc-border bg-oc-elevated px-1.5 py-0.5 font-mono text-[10px] text-oc-text">
                          {sc.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
