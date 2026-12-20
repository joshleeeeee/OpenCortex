import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Repeat } from 'lucide-react';
import { useI18n } from '../../i18n';
import type { UpdateTodoPayload } from '../../services/todoApi';
import {
  type CalendarOccurrence,
  expandOccurrencesForDays,
  formatHourLabel,
  formatTimeRange,
  GRID_HEIGHT,
  HOUR_HEIGHT,
  layoutDayOccurrences,
  snapMinutes,
  TOTAL_HOURS,
} from './calendarUtils';
import { dayKey, isSameDayMs, startOfDayMs } from './dateUtils';
import type { TodoItem, TodoList } from './types';

interface TodoTimeGridViewProps {
  days: Date[];
  todos: TodoItem[];
  listsById: Map<string, TodoList>;
  selectedId: string | null;
  onSelectTodo: (id: string) => void;
  onToggleDone: (item: TodoItem) => void;
  onUpdateTodo: (id: string, patch: UpdateTodoPayload) => void;
  onCreateEvent: (title: string, startAtMs: number, endAtMs: number) => Promise<void>;
  onTodoContextMenu?: (e: React.MouseEvent, item: TodoItem) => void;
  onSlotContextMenu?: (e: React.MouseEvent, startAtMs: number, endAtMs: number, dayMs: number) => void;
}

const PRIORITY_COLORS: Record<number, string> = {
  3: '#ef4444',
  2: '#f59e0b',
  1: '#3b82f6',
  0: '#64748b',
};

interface DragState {
  mode: 'move' | 'resize' | 'schedule-allday';
  item: TodoItem;
  startClientX: number;
  startClientY: number;
  origDayIdx: number;
  origStartMins: number;
  origDurationMins: number;
  curDayIdx: number;
  curStartMins: number;
  curDurationMins: number;
  moved: boolean;
}

export function TodoTimeGridView({
  days,
  todos,
  listsById,
  selectedId,
  onSelectTodo,
  onToggleDone,
  onUpdateTodo,
  onCreateEvent,
  onTodoContextMenu,
  onSlotContextMenu,
}: TodoTimeGridViewProps) {
  const { messages } = useI18n();
  const tw = messages.todoWorkspace;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const gridBodyRef = useRef<HTMLDivElement | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const editingInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editingKey) return;
    const input = editingInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [editingKey]);

  const startEditing = (key: string, item: TodoItem) => {
    onSelectTodo(item.id);
    setEditingKey(key);
    setEditingTitle(item.title);
  };

  const commitEditing = (item: TodoItem) => {
    const clean = editingTitle.trim();
    if (clean && clean !== item.title) {
      void onUpdateTodo(item.id, { title: clean });
    }
    setEditingKey(null);
  };

  const cancelEditing = () => {
    setEditingKey(null);
  };

  // Update live current-time red line every minute
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-scroll to 1 hour before current time (or 08:00) on mount
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const h = new Date().getHours();
    const targetHour = h >= 2 ? Math.max(0, h - 1) : 8;
    el.scrollTop = Math.max(0, targetHour * HOUR_HEIGHT - 12);
  }, []);

  const { allDayByDay, timedByDay } = useMemo(
    () => expandOccurrencesForDays(todos, days),
    [todos, days]
  );

  const hasAnyAllDay = useMemo(() => {
    for (const d of days) {
      if ((allDayByDay.get(dayKey(d))?.length ?? 0) > 0) return true;
    }
    return false;
  }, [days, allDayByDay]);

  const colorForItem = (item: TodoItem): string => {
    const listCol = item.listId ? listsById.get(item.listId)?.color : undefined;
    return listCol || PRIORITY_COLORS[item.priority] || '#3b82f6';
  };

  // Global pointer listeners for drag-move, cross-day drag, bottom-resize, and all-day scheduling
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const cur = dragRef.current;
      const bodyEl = gridBodyRef.current;
      if (!cur || !bodyEl) return;
      const dx = e.clientX - cur.startClientX;
      const dy = e.clientY - cur.startClientY;
      const moved = cur.moved || Math.abs(dx) > 4 || Math.abs(dy) > 4;
      const deltaMins = (dy / HOUR_HEIGHT) * 60;

      if (cur.mode === 'resize') {
        const nextDur = Math.max(
          15,
          Math.min(24 * 60 - cur.origStartMins, snapMinutes(cur.origDurationMins + deltaMins))
        );
        setDrag({ ...cur, moved, curDurationMins: nextDur });
      } else {
        const rect = bodyEl.getBoundingClientRect();
        const colW = Math.max(1, rect.width / days.length);
        const rawIdx = Math.floor((e.clientX - rect.left) / colW);
        const nextDayIdx = Math.max(0, Math.min(days.length - 1, rawIdx));
        let nextStartMins: number;
        if (cur.mode === 'schedule-allday') {
          const yInside = e.clientY - rect.top;
          nextStartMins = snapMinutes((yInside / HOUR_HEIGHT) * 60);
        } else {
          nextStartMins = snapMinutes(cur.origStartMins + deltaMins);
        }
        nextStartMins = Math.max(0, Math.min(24 * 60 - cur.origDurationMins, nextStartMins));
        setDrag({
          ...cur,
          moved,
          curDayIdx: nextDayIdx,
          curStartMins: nextStartMins,
        });
      }
    };

    const onUp = () => {
      const cur = dragRef.current;
      setDrag(null);
      if (!cur || !cur.moved) return;
      const targetDay = days[cur.curDayIdx];
      if (!targetDay) return;
      const base = startOfDayMs(targetDay);
      const nextStart = base + cur.curStartMins * 60_000;
      const nextEnd = nextStart + cur.curDurationMins * 60_000;
      onUpdateTodo(cur.item.id, {
        startAt: nextStart,
        endAt: nextEnd,
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [drag !== null, days, onUpdateTodo]);

  const startMoveDrag = (e: React.PointerEvent, occ: CalendarOccurrence, dayIdx: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const startMins = Math.max(0, (occ.startMs - occ.dayStartMs) / 60_000);
    const durMins = Math.max(15, (occ.endMs - occ.startMs) / 60_000);
    setDrag({
      mode: 'move',
      item: occ.item,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origDayIdx: dayIdx,
      origStartMins: startMins,
      origDurationMins: durMins,
      curDayIdx: dayIdx,
      curStartMins: startMins,
      curDurationMins: durMins,
      moved: false,
    });
  };

  const startResizeDrag = (e: React.PointerEvent, occ: CalendarOccurrence, dayIdx: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const startMins = Math.max(0, (occ.startMs - occ.dayStartMs) / 60_000);
    const durMins = Math.max(15, (occ.endMs - occ.startMs) / 60_000);
    setDrag({
      mode: 'resize',
      item: occ.item,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origDayIdx: dayIdx,
      origStartMins: startMins,
      origDurationMins: durMins,
      curDayIdx: dayIdx,
      curStartMins: startMins,
      curDurationMins: durMins,
      moved: false,
    });
  };

  const startAllDayDrag = (e: React.PointerEvent, item: TodoItem, dayIdx: number) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    setDrag({
      mode: 'schedule-allday',
      item,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origDayIdx: dayIdx,
      origStartMins: 9 * 60,
      origDurationMins: 60,
      curDayIdx: dayIdx,
      curStartMins: 9 * 60,
      curDurationMins: 60,
      moved: false,
    });
  };

  const handleEmptySlotDoubleClick = async (e: React.MouseEvent<HTMLDivElement>, day: Date) => {
    if (dragRef.current?.moved) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const y = e.clientY - rect.top;
    const rawMins = (y / HOUR_HEIGHT) * 60;
    const startMins = Math.max(0, Math.min(23 * 60, Math.floor(rawMins / 30) * 30));
    const startMs = startOfDayMs(day) + startMins * 60_000;
    const endMs = startMs + 60 * 60_000;
    await onCreateEvent(tw.calNewEvent, startMs, endMs);
  };

  const nowDate = new Date(nowMs);
  const nowMinutes = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowTopPx = (nowMinutes / 60) * HOUR_HEIGHT;

  const weekdayLabel = (d: Date) => {
    const idx = d.getDay() === 0 ? 6 : d.getDay() - 1;
    return tw.weekdays[idx];
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-oc-border bg-oc-bg">
      {/* Sticky Day Column Headers */}
      <div className="flex shrink-0 border-b border-oc-border bg-oc-sidebar/55">
        <div className="w-14 shrink-0 border-r border-oc-border/70" />
        <div
          className="grid flex-1"
          style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
        >
          {days.map((d) => {
            const isToday = isSameDayMs(d.getTime(), nowMs);
            return (
              <div
                key={dayKey(d)}
                className="flex flex-col items-center justify-center border-r border-oc-border/60 py-2 last:border-r-0"
              >
                <span className="text-[10.5px] font-medium text-oc-muted">
                  {weekdayLabel(d)}
                </span>
                <span
                  className={`mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums ${
                    isToday ? 'bg-oc-accent text-white shadow-sm' : 'text-oc-text'
                  }`}
                >
                  {d.getDate()}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Sticky All-Day Bar */}
      {hasAnyAllDay && (
        <div className="flex shrink-0 border-b border-oc-border bg-oc-sidebar/30">
          <div className="flex w-14 shrink-0 items-center justify-end border-r border-oc-border/70 pr-2 text-[10px] font-medium text-oc-muted">
            {tw.calAllDay}
          </div>
          <div
            className="grid flex-1"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {days.map((d, dayIdx) => {
              const items = allDayByDay.get(dayKey(d)) ?? [];
              return (
                <div
                  key={dayKey(d)}
                  className="min-h-[28px] space-y-1 border-r border-oc-border/60 p-1 last:border-r-0"
                >
                  {items.map((occ) => {
                    const col = colorForItem(occ.item);
                    const isSelected = selectedId === occ.item.id;
                    return (
                      <div
                        key={occ.key}
                        onPointerDown={(e) => {
                          if (editingKey === occ.key) return;
                          startAllDayDrag(e, occ.item, dayIdx);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTodo(occ.item.id);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          startEditing(occ.key, occ.item);
                        }}
                        onContextMenu={(e) => {
                          if (!onTodoContextMenu) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onSelectTodo(occ.item.id);
                          onTodoContextMenu(e, occ.item);
                        }}
                        style={{
                          backgroundColor: isSelected ? col : `${col}24`,
                          borderLeft: `3px solid ${col}`,
                        }}
                        className={`flex cursor-grab items-center gap-1 truncate rounded px-1.5 py-0.5 text-[10.5px] font-medium active:cursor-grabbing ${
                          isSelected
                            ? 'text-white'
                            : occ.item.status === 1
                              ? 'text-oc-muted line-through'
                              : 'text-oc-text'
                        }`}
                      >
                        <button
                          type="button"
                          onPointerDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleDone(occ.item);
                          }}
                          className="flex h-3 w-3 shrink-0 items-center justify-center rounded-sm border border-current opacity-80"
                        >
                          {occ.item.status === 1 && <Check className="h-2.5 w-2.5" />}
                        </button>
                        {editingKey === occ.key ? (
                          <input
                            ref={editingInputRef}
                            type="text"
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            onBlur={() => commitEditing(occ.item)}
                            onKeyDown={(e) => {
                              e.stopPropagation();
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitEditing(occ.item);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                cancelEditing();
                              }
                            }}
                            className={`min-w-0 flex-1 rounded bg-white/90 px-1 py-0 text-[10.5px] font-medium text-slate-900 outline-none ring-1 ring-oc-accent ${
                              isSelected ? '' : ''
                            }`}
                          />
                        ) : (
                          <span className="truncate">{occ.item.title}</span>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Scrollable 24-Hour Time Grid */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="relative flex" style={{ height: `${GRID_HEIGHT}px` }}>
          {/* Left Hour Axis */}
          <div className="relative w-14 shrink-0 select-none border-r border-oc-border/70">
            {Array.from({ length: TOTAL_HOURS }, (_, h) => (
              <div
                key={h}
                style={{ top: `${h * HOUR_HEIGHT}px` }}
                className="absolute right-2 -translate-y-1/2 text-[10px] font-medium tabular-nums text-oc-muted"
              >
                {h === 0 ? '' : formatHourLabel(h)}
              </div>
            ))}
          </div>

          {/* Day Columns */}
          <div
            ref={gridBodyRef}
            className="relative grid flex-1"
            style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          >
            {/* Horizontal Hour & Half-Hour Lines */}
            {Array.from({ length: TOTAL_HOURS }, (_, h) => (
              <div
                key={`h-${h}`}
                style={{ top: `${h * HOUR_HEIGHT}px` }}
                className="pointer-events-none absolute inset-x-0 border-t border-oc-border/65"
              />
            ))}
            {Array.from({ length: TOTAL_HOURS }, (_, h) => (
              <div
                key={`hh-${h}`}
                style={{ top: `${h * HOUR_HEIGHT + HOUR_HEIGHT / 2}px` }}
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-oc-border/30"
              />
            ))}

            {days.map((d, dayIdx) => {
              const k = dayKey(d);
              const positioned = layoutDayOccurrences(timedByDay.get(k) ?? []);
              const isToday = isSameDayMs(d.getTime(), nowMs);
              const showGhost = drag && drag.moved && drag.curDayIdx === dayIdx;

              return (
                <div
                  key={k}
                  data-cal-day={k}
                  onDoubleClick={(e) => void handleEmptySlotDoubleClick(e, d)}
                  onContextMenu={(e) => {
                    if (!onSlotContextMenu) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const y = e.clientY - rect.top;
                    const rawMins = (y / HOUR_HEIGHT) * 60;
                    const startMins = Math.max(0, Math.min(23 * 60, Math.floor(rawMins / 30) * 30));
                    const dStart = startOfDayMs(d);
                    const startMs = dStart + startMins * 60_000;
                    onSlotContextMenu(e, startMs, startMs + 60 * 60_000, dStart);
                  }}
                  className="relative cursor-default border-r border-oc-border/60 last:border-r-0"
                >
                  {/* Timed Event Blocks */}
                  {positioned.map((occ) => {
                    const col = colorForItem(occ.item);
                    const isSelected = selectedId === occ.item.id;
                    const isBeingDragged =
                      drag?.moved && drag.mode !== 'schedule-allday' && drag.item.id === occ.item.id;
                    const leftPct = (occ.col / occ.colCount) * 100;
                    const widthPct = 100 / occ.colCount;
                    return (
                      <div
                        key={occ.key}
                        data-cal-event={occ.item.id}
                        style={{
                          top: `${occ.topPx + 1}px`,
                          height: `${Math.max(20, occ.heightPx - 2)}px`,
                          left: `calc(${leftPct}% + 2px)`,
                          width: `calc(${widthPct}% - 4px)`,
                          backgroundColor: isSelected ? col : `${col}26`,
                          borderLeft: `3px solid ${col}`,
                          opacity: isBeingDragged ? 0.35 : 1,
                        }}
                        onPointerDown={(e) => {
                          if (editingKey === occ.key) return;
                          startMoveDrag(e, occ, dayIdx);
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectTodo(occ.item.id);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          startEditing(occ.key, occ.item);
                        }}
                        onContextMenu={(e) => {
                          if (!onTodoContextMenu) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onSelectTodo(occ.item.id);
                          onTodoContextMenu(e, occ.item);
                        }}
                        className={`group absolute z-10 flex cursor-grab flex-col overflow-hidden rounded-md px-1.5 py-1 text-left shadow-sm transition-shadow active:cursor-grabbing ${
                          isSelected
                            ? 'text-white ring-1 ring-white/40'
                            : 'text-oc-text hover:shadow-md'
                        }`}
                      >
                        <div className="flex items-start gap-1">
                          {editingKey === occ.key ? (
                            <input
                              ref={editingInputRef}
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => e.stopPropagation()}
                              onDoubleClick={(e) => e.stopPropagation()}
                              onBlur={() => commitEditing(occ.item)}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitEditing(occ.item);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  cancelEditing();
                                }
                              }}
                              className="min-w-0 flex-1 rounded bg-white/90 px-1 py-0 text-[11px] font-semibold leading-tight text-slate-900 outline-none ring-1 ring-oc-accent"
                            />
                          ) : (
                            <span
                              className={`min-w-0 flex-1 truncate text-[11px] font-semibold leading-tight ${
                                occ.item.status === 1 && !isSelected ? 'line-through opacity-65' : ''
                              }`}
                            >
                              {occ.item.title}
                            </span>
                          )}
                          {occ.item.rrule && (
                            <Repeat className="mt-0.5 h-2.5 w-2.5 shrink-0 opacity-75" />
                          )}
                        </div>
                        {occ.heightPx >= 34 && (
                          <span
                            className={`mt-0.5 truncate text-[9.5px] tabular-nums ${
                              isSelected ? 'text-white/85' : 'text-oc-muted'
                            }`}
                          >
                            {formatTimeRange(occ.startMs, occ.endMs)}
                          </span>
                        )}
                        {/* Bottom Resize Handle (15-min snap) */}
                        <div
                          onPointerDown={(e) => startResizeDrag(e, occ, dayIdx)}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize opacity-0 transition group-hover:opacity-100"
                        >
                          <div className="mx-auto mt-0.5 h-1 w-6 rounded-full bg-current opacity-45" />
                        </div>
                      </div>
                    );
                  })}

                  {/* Live Drag / Resize Preview Ghost */}
                  {showGhost && (() => {
                    const col = colorForItem(drag.item);
                    const gTop = (drag.curStartMins / 60) * HOUR_HEIGHT;
                    const gH = Math.max(20, (drag.curDurationMins / 60) * HOUR_HEIGHT);
                    const dStart = startOfDayMs(d);
                    return (
                      <div
                        style={{
                          top: `${gTop + 1}px`,
                          height: `${gH - 2}px`,
                          backgroundColor: col,
                        }}
                        className="pointer-events-none absolute inset-x-1 z-30 flex flex-col overflow-hidden rounded-md px-2 py-1 text-white opacity-85 shadow-xl ring-2 ring-white/50"
                      >
                        <span className="truncate text-[11px] font-semibold leading-tight">
                          {drag.item.title}
                        </span>
                        <span className="mt-0.5 text-[9.5px] tabular-nums opacity-90">
                          {formatTimeRange(
                            dStart + drag.curStartMins * 60_000,
                            dStart + (drag.curStartMins + drag.curDurationMins) * 60_000
                          )}
                        </span>
                      </div>
                    );
                  })()}

                  {/* Live Current Time Red Line */}
                  {isToday && (
                    <div
                      style={{ top: `${nowTopPx}px` }}
                      className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                    >
                      <span className="-ml-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-rose-500 shadow" />
                      <div className="h-[1.5px] flex-1 bg-rose-500" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
