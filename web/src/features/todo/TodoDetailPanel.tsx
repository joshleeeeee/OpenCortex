import { useEffect, useState } from 'react';
import { Calendar, Check, Clock, Inbox, Plus, Repeat, Trash2, X } from 'lucide-react';
import { Select, type SelectOption } from '../../components/Select';
import { useI18n } from '../../i18n';
import type { UpdateTodoPayload } from '../../services/todoApi';
import { fromDatetimeLocalValue, toDatetimeLocalValue } from './dateUtils';
import { RECURRENCE_OPTIONS, type TodoItem, type TodoList, type TodoSubtask } from './types';

interface TodoDetailPanelProps {
  item: TodoItem | null;
  lists: TodoList[];
  onUpdate: (id: string, patch: UpdateTodoPayload) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

export function TodoDetailPanel({
  item,
  lists,
  onUpdate,
  onDelete,
  onClose,
}: TodoDetailPanelProps) {
  const { messages } = useI18n();
  const tw = messages.todoWorkspace;

  const [titleDraft, setTitleDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [subtaskDraft, setSubtaskDraft] = useState('');

  useEffect(() => {
    setTitleDraft(item?.title ?? '');
    setNotesDraft(item?.notes ?? '');
    setSubtaskDraft('');
  }, [item?.id, item?.title, item?.notes]);

  if (!item) {
    return (
      <aside className="hidden w-80 shrink-0 flex-col border-l border-oc-border bg-oc-sidebar/40 p-6 lg:flex">
        <div className="my-auto text-center">
          <Calendar className="mx-auto mb-2.5 h-8 w-8 text-oc-muted/50" />
          <p className="text-xs leading-relaxed text-oc-muted">{tw.selectTaskHint}</p>
        </div>
      </aside>
    );
  }

  const commitTitle = () => {
    const clean = titleDraft.trim();
    if (clean && clean !== item.title) {
      onUpdate(item.id, { title: clean });
    } else {
      setTitleDraft(item.title);
    }
  };

  const commitNotes = () => {
    if (notesDraft !== item.notes) {
      onUpdate(item.id, { notes: notesDraft });
    }
  };

  const updateSubtasks = (next: TodoSubtask[]) => {
    onUpdate(item.id, { subtasks: next });
  };

  const handleAddSubtask = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = subtaskDraft.trim();
    if (!clean) return;
    const next: TodoSubtask[] = [
      ...item.subtasks,
      {
        id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: clean,
        completed: false,
        sortOrder: item.subtasks.length,
      },
    ];
    setSubtaskDraft('');
    updateSubtasks(next);
  };

  const toggleSubtask = (subId: string) => {
    updateSubtasks(
      item.subtasks.map((s) => (s.id === subId ? { ...s, completed: !s.completed } : s))
    );
  };

  const removeSubtask = (subId: string) => {
    updateSubtasks(item.subtasks.filter((s) => s.id !== subId));
  };

  const priorityOptions: Array<{ value: 0 | 1 | 2 | 3; label: string; dot: string }> = [
    { value: 0, label: tw.prioNone, dot: '#94a3b8' },
    { value: 1, label: tw.prioLow, dot: '#3b82f6' },
    { value: 2, label: tw.prioMedium, dot: '#f59e0b' },
    { value: 3, label: tw.prioHigh, dot: '#ef4444' },
  ];

  const recurrenceLabel = (key: string) => {
    if (key === 'daily') return tw.recurrenceDaily;
    if (key === 'weekly') return tw.recurrenceWeekly;
    if (key === 'monthly') return tw.recurrenceMonthly;
    return tw.recurrenceNone;
  };

  return (
    <aside className="flex w-full shrink-0 flex-col border-l border-oc-border bg-oc-sidebar/50 md:w-80 lg:w-[340px]">
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-oc-border px-4">
        <span className="text-xs font-semibold text-oc-text">{tw.detailTitle}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onDelete(item.id)}
            title={tw.deleteTask}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-oc-muted transition hover:bg-rose-500/15 hover:text-rose-500"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-oc-muted transition hover:bg-oc-elevated hover:text-oc-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        {/* Title & Notes */}
        <div className="space-y-2">
          <input
            type="text"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              }
            }}
            placeholder={tw.titlePlaceholder}
            className="w-full rounded-lg border border-oc-border bg-oc-bg px-3 py-2 text-sm font-semibold text-oc-text outline-none focus:border-oc-accent"
          />
          <textarea
            rows={4}
            value={notesDraft}
            onChange={(e) => setNotesDraft(e.target.value)}
            onBlur={commitNotes}
            placeholder={tw.notesPlaceholder}
            className="w-full resize-y rounded-lg border border-oc-border bg-oc-bg px-3 py-2 text-xs leading-relaxed text-oc-text outline-none placeholder:text-oc-muted/65 focus:border-oc-accent"
          />
        </div>

        {/* List */}
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-oc-muted">
            {tw.fieldList}
          </label>
          <Select
            value={item.listId ?? ''}
            ariaLabel={tw.fieldList}
            options={[
              {
                value: '',
                label: tw.noList,
                icon: <Inbox className="h-3.5 w-3.5" />,
              },
              ...lists.map((l) => ({
                value: l.id,
                label: l.name,
                dot: l.color || '#3b82f6',
              })),
            ] satisfies Array<SelectOption<string>>}
            onChange={(val) => {
              if (!val) {
                onUpdate(item.id, { clearList: true });
              } else {
                onUpdate(item.id, { listId: val });
              }
            }}
          />
        </div>

        {/* Priority */}
        <div>
          <span className="mb-1 block text-[11px] font-semibold text-oc-muted">
            {tw.fieldPriority}
          </span>
          <div className="grid grid-cols-4 gap-1.5">
            {priorityOptions.map((opt) => {
              const active = item.priority === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onUpdate(item.id, { priority: opt.value })}
                  className={`flex items-center justify-center gap-1 rounded-lg border py-1.5 text-[11px] font-medium transition ${
                    active
                      ? 'border-oc-accent bg-oc-accent/12 text-oc-accent'
                      : 'border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated'
                  }`}
                >
                  <span
                    style={{ backgroundColor: opt.dot }}
                    className="h-2 w-2 shrink-0 rounded-full"
                  />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Due / Start / End */}
        <div className="space-y-2.5 rounded-xl border border-oc-border bg-oc-bg p-3">
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1 font-semibold text-oc-muted">
                <Calendar className="h-3 w-3" />
                {tw.fieldDue}
              </span>
              {item.dueAt && (
                <button
                  type="button"
                  onClick={() => onUpdate(item.id, { clearDueAt: true })}
                  className="text-[10px] text-oc-muted hover:text-oc-accent"
                >
                  {tw.clear}
                </button>
              )}
            </div>
            <input
              type="datetime-local"
              value={toDatetimeLocalValue(item.dueAt)}
              onChange={(e) => {
                const ms = fromDatetimeLocalValue(e.target.value);
                onUpdate(item.id, ms ? { dueAt: ms } : { clearDueAt: true });
              }}
              className="h-8 w-full rounded-lg border border-oc-border bg-oc-sidebar/40 px-2 text-xs text-oc-text outline-none focus:border-oc-accent"
            />
          </div>

          <div className="grid grid-cols-1 gap-2">
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1 font-semibold text-oc-muted">
                  <Clock className="h-3 w-3" />
                  {tw.fieldStart}
                </span>
                {item.startAt && (
                  <button
                    type="button"
                    onClick={() => onUpdate(item.id, { clearStartAt: true })}
                    className="text-[10px] text-oc-muted hover:text-oc-accent"
                  >
                    {tw.clear}
                  </button>
                )}
              </div>
              <input
                type="datetime-local"
                value={toDatetimeLocalValue(item.startAt)}
                onChange={(e) => {
                  const ms = fromDatetimeLocalValue(e.target.value);
                  onUpdate(item.id, ms ? { startAt: ms } : { clearStartAt: true });
                }}
                className="h-8 w-full rounded-lg border border-oc-border bg-oc-sidebar/40 px-2 text-xs text-oc-text outline-none focus:border-oc-accent"
              />
            </div>
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px]">
                <span className="flex items-center gap-1 font-semibold text-oc-muted">
                  <Clock className="h-3 w-3" />
                  {tw.fieldEnd}
                </span>
                {item.endAt && (
                  <button
                    type="button"
                    onClick={() => onUpdate(item.id, { clearEndAt: true })}
                    className="text-[10px] text-oc-muted hover:text-oc-accent"
                  >
                    {tw.clear}
                  </button>
                )}
              </div>
              <input
                type="datetime-local"
                value={toDatetimeLocalValue(item.endAt)}
                onChange={(e) => {
                  const ms = fromDatetimeLocalValue(e.target.value);
                  onUpdate(item.id, ms ? { endAt: ms } : { clearEndAt: true });
                }}
                className="h-8 w-full rounded-lg border border-oc-border bg-oc-sidebar/40 px-2 text-xs text-oc-text outline-none focus:border-oc-accent"
              />
            </div>
          </div>

          <div>
            <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-oc-muted">
              <Repeat className="h-3 w-3" />
              {tw.fieldRecurrence}
            </span>
            <Select
              size="sm"
              variant="subtle"
              value={item.rrule ?? ''}
              ariaLabel={tw.fieldRecurrence}
              options={RECURRENCE_OPTIONS.map((opt) => ({
                value: opt.value,
                label: recurrenceLabel(opt.labelKey),
                icon: opt.value ? <Repeat className="h-3 w-3" /> : undefined,
              }))}
              onChange={(v) => {
                onUpdate(item.id, v ? { rrule: v } : { clearRRule: true });
              }}
            />
          </div>
        </div>

        {/* Subtasks */}
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11px] font-semibold text-oc-muted">{tw.subtasks}</span>
            {item.subtasks.length > 0 && (
              <span className="text-[10px] text-oc-muted tabular-nums">
                {item.subtasks.filter((s) => s.completed).length}/{item.subtasks.length}
              </span>
            )}
          </div>
          <div className="space-y-1">
            {item.subtasks.map((sub) => (
              <div
                key={sub.id}
                className="group flex items-center gap-2 rounded-lg border border-oc-border bg-oc-bg px-2.5 py-1.5"
              >
                <button
                  type="button"
                  onClick={() => toggleSubtask(sub.id)}
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                    sub.completed
                      ? 'oc-check-pop border-oc-accent bg-oc-accent text-white'
                      : 'border-oc-muted/60 hover:scale-110 hover:border-oc-accent'
                  }`}
                >
                  {sub.completed && <Check className="h-2.5 w-2.5" />}
                </button>
                <span
                  className={`min-w-0 flex-1 truncate text-xs ${
                    sub.completed ? 'text-oc-muted line-through' : 'text-oc-text'
                  }`}
                >
                  {sub.title}
                </span>
                <button
                  type="button"
                  onClick={() => removeSubtask(sub.id)}
                  className="opacity-0 transition group-hover:opacity-100 text-oc-muted hover:text-rose-500"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={handleAddSubtask} className="mt-2 flex items-center gap-1.5">
            <input
              type="text"
              value={subtaskDraft}
              onChange={(e) => setSubtaskDraft(e.target.value)}
              placeholder={tw.addSubtaskPlaceholder}
              className="h-8 flex-1 rounded-lg border border-oc-border bg-oc-bg px-2.5 text-xs text-oc-text outline-none placeholder:text-oc-muted/65 focus:border-oc-accent"
            />
            <button
              type="submit"
              disabled={!subtaskDraft.trim()}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </form>
        </div>
      </div>
    </aside>
  );
}
