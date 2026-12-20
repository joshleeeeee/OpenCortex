import { useMemo, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus, Repeat } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { UpdateTodoPayload } from '../../services/todoApi';
import {
  buildMonthGridMonday,
  buildWeekDays,
  expandOccurrencesForDays,
  formatWeekRangeTitle,
} from './calendarUtils';
import { dayKey, endOfDayMs, formatMonthTitle, isSameDayMs } from './dateUtils';
import { TodoTimeGridView } from './TodoTimeGridView';
import type { TodoItem, TodoList } from './types';

export type CalendarSubView = 'day' | 'week' | 'month';

interface TodoCalendarViewProps {
  todos: TodoItem[];
  listsById: Map<string, TodoList>;
  selectedId: string | null;
  onSelectTodo: (id: string) => void;
  onToggleDone: (item: TodoItem) => void;
  onUpdateTodo: (id: string, patch: UpdateTodoPayload) => void;
  onQuickAddOnDay: (title: string, dueAtMs: number) => Promise<void>;
  onCreateEvent: (title: string, startAtMs: number, endAtMs: number) => Promise<void>;
  onTodoContextMenu?: (e: React.MouseEvent, item: TodoItem) => void;
  onSlotContextMenu?: (e: React.MouseEvent, startAtMs: number, endAtMs: number, dayMs: number) => void;
  onDayCellContextMenu?: (e: React.MouseEvent, dayMs: number, openDayView: () => void) => void;
}

const PRIORITY_COLORS: Record<number, string> = {
  3: '#ef4444',
  2: '#f59e0b',
  1: '#3b82f6',
  0: '#94a3b8',
};

export function TodoCalendarView({
  todos,
  listsById,
  selectedId,
  onSelectTodo,
  onToggleDone,
  onUpdateTodo,
  onQuickAddOnDay,
  onCreateEvent,
  onTodoContextMenu,
  onSlotContextMenu,
  onDayCellContextMenu,
}: TodoCalendarViewProps) {
  const { messages, language } = useI18n();
  const tw = messages.todoWorkspace;
  const now = new Date();

  const [subView, setSubView] = useState<CalendarSubView>('week');
  const [anchorMs, setAnchorMs] = useState(() =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  );
  const [dayDraft, setDayDraft] = useState('');

  const anchorDate = useMemo(() => new Date(anchorMs), [anchorMs]);

  const monthGrid = useMemo(
    () => buildMonthGridMonday(anchorDate.getFullYear(), anchorDate.getMonth()),
    [anchorDate]
  );

  const weekDays = useMemo(() => buildWeekDays(anchorDate), [anchorDate]);

  const monthOccurrences = useMemo(() => {
    if (subView !== 'month') return null;
    const days = monthGrid.map((c) => c.date);
    return expandOccurrencesForDays(todos, days);
  }, [subView, monthGrid, todos]);

  const selectedDayTodos = useMemo(() => {
    if (!monthOccurrences) return [];
    const k = dayKey(anchorDate);
    return [
      ...(monthOccurrences.allDayByDay.get(k) ?? []),
      ...(monthOccurrences.timedByDay.get(k) ?? []),
    ];
  }, [monthOccurrences, anchorDate]);

  const handleStep = (dir: -1 | 1) => {
    const next = new Date(anchorDate);
    if (subView === 'day') {
      next.setDate(next.getDate() + dir);
    } else if (subView === 'week') {
      next.setDate(next.getDate() + dir * 7);
    } else {
      next.setMonth(next.getMonth() + dir);
    }
    setAnchorMs(next.getTime());
  };

  const handleToday = () => {
    const t = new Date();
    setAnchorMs(new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime());
  };

  const headerTitle = useMemo(() => {
    if (subView === 'day') {
      return anchorDate.toLocaleDateString(language.startsWith('zh') ? 'zh-CN' : 'en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        weekday: 'long',
      });
    }
    if (subView === 'week') {
      return formatWeekRangeTitle(weekDays, language);
    }
    return formatMonthTitle(anchorDate.getFullYear(), anchorDate.getMonth(), language);
  }, [subView, anchorDate, weekDays, language]);

  const handleSubmitDayTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = dayDraft.trim();
    if (!title) return;
    setDayDraft('');
    await onQuickAddOnDay(title, endOfDayMs(anchorDate));
  };

  const selectedDateLabel = anchorDate.toLocaleDateString(
    language.startsWith('zh') ? 'zh-CN' : 'en-US',
    { month: 'short', day: 'numeric', weekday: 'short' }
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* macOS-style Calendar Header: Title | Day/Week/Month | Prev/Today/Next */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-oc-text">{headerTitle}</h2>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-lg border border-oc-border bg-oc-sidebar/50 p-0.5 text-xs">
            {(
              [
                { id: 'day', label: tw.calDay },
                { id: 'week', label: tw.calWeek },
                { id: 'month', label: tw.calMonth },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-cal-view={opt.id}
                onClick={() => setSubView(opt.id)}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  subView === opt.id
                    ? 'bg-oc-bg text-oc-text shadow-sm'
                    : 'text-oc-muted hover:text-oc-text'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleStep(-1)}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated"
              title={tw.calPrev}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={handleToday}
              className="h-7 rounded-lg border border-oc-border bg-oc-bg px-2.5 text-xs font-medium text-oc-text hover:bg-oc-elevated"
            >
              {tw.calToday}
            </button>
            <button
              type="button"
              onClick={() => handleStep(1)}
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-oc-border bg-oc-bg text-oc-text hover:bg-oc-elevated"
              title={tw.calNext}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Day / Week Hourly Time Grid */}
      {subView === 'day' || subView === 'week' ? (
        <TodoTimeGridView
          days={subView === 'day' ? [anchorDate] : weekDays}
          todos={todos}
          listsById={listsById}
          selectedId={selectedId}
          onSelectTodo={onSelectTodo}
          onToggleDone={onToggleDone}
          onUpdateTodo={onUpdateTodo}
          onCreateEvent={onCreateEvent}
          onTodoContextMenu={onTodoContextMenu}
          onSlotContextMenu={onSlotContextMenu}
        />
      ) : (
        <>
          {/* Monday-first Month Grid with recurrence expansion */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-oc-border bg-oc-bg">
            <div className="grid shrink-0 grid-cols-7 border-b border-oc-border bg-oc-sidebar/50">
              {tw.weekdays.map((wd) => (
                <div
                  key={wd}
                  className="py-1.5 text-center text-[11px] font-semibold text-oc-muted"
                >
                  {wd}
                </div>
              ))}
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
              {monthGrid.map(({ date, inMonth }, idx) => {
                const key = dayKey(date);
                const occs = [
                  ...(monthOccurrences?.allDayByDay.get(key) ?? []),
                  ...(monthOccurrences?.timedByDay.get(key) ?? []),
                ];
                const isToday = isSameDayMs(date.getTime(), now.getTime());
                const isSelected = isSameDayMs(date.getTime(), anchorMs);
                return (
                  <button
                    key={`${key}-${idx}`}
                    type="button"
                    onClick={() => setAnchorMs(date.getTime())}
                    onDoubleClick={() => {
                      setAnchorMs(date.getTime());
                      setSubView('day');
                    }}
                    onContextMenu={(e) => {
                      if (!onDayCellContextMenu) return;
                      e.preventDefault();
                      e.stopPropagation();
                      const ms = date.getTime();
                      setAnchorMs(ms);
                      onDayCellContextMenu(e, ms, () => {
                        setAnchorMs(ms);
                        setSubView('day');
                      });
                    }}
                    className={`flex min-h-0 flex-col border-b border-r border-oc-border/70 p-1.5 text-left transition last:border-r-0 ${
                      isSelected
                        ? 'bg-oc-accent/10 ring-1 ring-inset ring-oc-accent/50'
                        : inMonth
                          ? 'hover:bg-oc-elevated/50'
                          : 'bg-oc-sidebar/25 text-oc-muted/55 hover:bg-oc-elevated/35'
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between">
                      <span
                        className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums ${
                          isToday
                            ? 'bg-oc-accent text-white'
                            : inMonth
                              ? 'text-oc-text'
                              : 'text-oc-muted/60'
                        }`}
                      >
                        {date.getDate()}
                      </span>
                    </div>
                    <div className="min-h-0 flex-1 space-y-0.5 overflow-hidden">
                      {occs.slice(0, 3).map((occ) => {
                        const listCol =
                          (occ.item.listId && listsById.get(occ.item.listId)?.color) || undefined;
                        const dotCol = listCol || PRIORITY_COLORS[occ.item.priority] || '#3b82f6';
                        return (
                          <div
                            key={occ.key}
                            onClick={(e) => {
                              e.stopPropagation();
                              setAnchorMs(date.getTime());
                              onSelectTodo(occ.item.id);
                            }}
                            onDoubleClick={(e) => e.stopPropagation()}
                            onContextMenu={(e) => {
                              if (!onTodoContextMenu) return;
                              e.preventDefault();
                              e.stopPropagation();
                              setAnchorMs(date.getTime());
                              onSelectTodo(occ.item.id);
                              onTodoContextMenu(e, occ.item);
                            }}
                            className={`flex items-center gap-1 truncate rounded px-1 py-0.5 text-[10px] leading-tight transition ${
                              selectedId === occ.item.id
                                ? 'bg-oc-accent text-white'
                                : occ.item.status === 1
                                  ? 'bg-oc-elevated/60 text-oc-muted line-through'
                                  : 'bg-oc-elevated text-oc-text hover:bg-oc-accent/15'
                            }`}
                          >
                            <span
                              style={{
                                backgroundColor: selectedId === occ.item.id ? '#ffffff' : dotCol,
                              }}
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                            />
                            <span className="truncate">{occ.item.title}</span>
                            {occ.item.rrule && <Repeat className="h-2.5 w-2.5 shrink-0 opacity-60" />}
                          </div>
                        );
                      })}
                      {occs.length > 3 && (
                        <div className="px-1 text-[9.5px] font-medium text-oc-muted">
                          +{occs.length - 3}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Agenda */}
          <div className="shrink-0 rounded-xl border border-oc-border bg-oc-bg p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-xs font-semibold text-oc-text">
                {tw.calSelectedDay} · {selectedDateLabel}
              </span>
              <span className="text-[11px] tabular-nums text-oc-muted">
                {selectedDayTodos.length}
              </span>
            </div>

            <form onSubmit={handleSubmitDayTask} className="mb-2 flex items-center gap-1.5">
              <input
                type="text"
                value={dayDraft}
                onChange={(e) => setDayDraft(e.target.value)}
                placeholder={tw.calAddOnDay}
                className="h-8 flex-1 rounded-lg border border-oc-border bg-oc-sidebar/40 px-2.5 text-xs text-oc-text outline-none placeholder:text-oc-muted/70 focus:border-oc-accent"
              />
              <button
                type="submit"
                disabled={!dayDraft.trim()}
                className="flex h-8 items-center gap-1 rounded-lg bg-oc-accent px-2.5 text-xs font-medium text-white hover:bg-oc-accent-hover disabled:opacity-45"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{tw.addTask}</span>
              </button>
            </form>

            {selectedDayTodos.length > 0 && (
              <div className="max-h-28 space-y-1 overflow-y-auto">
                {selectedDayTodos.map((occ) => (
                  <div
                    key={occ.key}
                    onClick={() => onSelectTodo(occ.item.id)}
                    onContextMenu={(e) => {
                      if (!onTodoContextMenu) return;
                      e.preventDefault();
                      e.stopPropagation();
                      onSelectTodo(occ.item.id);
                      onTodoContextMenu(e, occ.item);
                    }}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs transition ${
                      selectedId === occ.item.id
                        ? 'bg-oc-accent/15 text-oc-accent'
                        : 'hover:bg-oc-elevated'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleDone(occ.item);
                      }}
                      style={{ borderColor: PRIORITY_COLORS[occ.item.priority] }}
                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 transition ${
                        occ.item.status === 1 ? '!border-oc-accent bg-oc-accent text-white' : ''
                      }`}
                    >
                      {occ.item.status === 1 && <Check className="h-2.5 w-2.5" />}
                    </button>
                    <span
                      className={`min-w-0 flex-1 truncate ${
                        occ.item.status === 1 ? 'text-oc-muted line-through' : 'text-oc-text'
                      }`}
                    >
                      {occ.item.title}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
