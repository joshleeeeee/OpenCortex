import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar as CalendarIcon,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Flag,
  FolderInput,
  Inbox,
  ListTodo,
  Loader2,
  Plus,
  Repeat,
  Sun,
  Trash2,
} from 'lucide-react';
import { ContextMenu, type ContextMenuEntry } from '../../components/ContextMenu';
import { useI18n } from '../../i18n';
import {
  createTodo,
  createTodoList,
  deleteTodo,
  deleteTodoList,
  fetchTodoLists,
  fetchTodos,
  updateTodo,
  type UpdateTodoPayload,
} from '../../services/todoApi';
import {
  endOfDayMs,
  formatShortDate,
  isOverdueMs,
  isTodayMs,
  startOfDayMs,
  taskAnchorMs,
} from './dateUtils';
import { TodoCalendarView } from './TodoCalendarView';
import { TodoDetailPanel } from './TodoDetailPanel';
import { LIST_COLORS, type SmartView, type TodoItem, type TodoList, type TodoViewMode } from './types';

const PRIORITY_BORDER: Record<number, string> = {
  3: '#ef4444',
  2: '#f59e0b',
  1: '#3b82f6',
  0: '#94a3b8',
};

export function TodoPage() {
  const { messages, language } = useI18n();
  const tw = messages.todoWorkspace;

  const [lists, setLists] = useState<TodoList[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeFilter, setActiveFilter] = useState<{ kind: 'smart'; id: SmartView } | { kind: 'list'; id: string }>({
    kind: 'smart',
    id: 'today',
  });
  const [viewMode, setViewMode] = useState<TodoViewMode>('list');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [completingIds, setCompletingIds] = useState<Set<string>>(() => new Set());
  const modifiedIdsRef = useRef<Set<string>>(new Set());
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<TodoItem | null>(null);
  const [confirmDeleteListId, setConfirmDeleteListId] = useState<string | null>(null);

  const [quickTitle, setQuickTitle] = useState('');
  const [addingList, setAddingList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListColor, setNewListColor] = useState<string>(LIST_COLORS[0]);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    entries: ContextMenuEntry[];
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [listRes, todoRes] = await Promise.all([fetchTodoLists(), fetchTodos()]);
      setLists(listRes.lists ?? []);
      setTodos(todoRes.todos ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.loadError);
    } finally {
      setLoading(false);
    }
  }, [tw.loadError]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const listsById = useMemo(() => {
    const map = new Map<string, TodoList>();
    for (const l of lists) map.set(l.id, l);
    return map;
  }, [lists]);

  const selectedTodo = useMemo(
    () => todos.find((t) => t.id === selectedId) ?? null,
    [todos, selectedId]
  );

  // Smart view counts
  const counts = useMemo(() => {
    const todayStart = startOfDayMs();
    const upcomingEnd = endOfDayMs(new Date(Date.now() + 6 * 86400_000));
    let inbox = 0;
    let today = 0;
    let upcoming = 0;
    let all = 0;
    let completed = 0;
    const byList = new Map<string, number>();

    for (const item of todos) {
      if (item.status === 1) {
        completed++;
        continue;
      }
      all++;
      if (!item.listId || item.listId === 'inbox') inbox++;
      if (item.listId) {
        byList.set(item.listId, (byList.get(item.listId) ?? 0) + 1);
      }
      const anchor = taskAnchorMs(item);
      if (anchor !== null) {
        if (isTodayMs(anchor) || anchor < todayStart) today++;
        if (anchor <= upcomingEnd) upcoming++;
      }
    }
    return { inbox, today, upcoming, all, completed, byList };
  }, [todos]);

  // Filtered todos for list view
  const filteredTodos = useMemo(() => {
    const todayStart = startOfDayMs();
    const upcomingEnd = endOfDayMs(new Date(Date.now() + 6 * 86400_000));
    return todos.filter((item) => {
      if (activeFilter.kind === 'list') {
        return item.listId === activeFilter.id;
      }
      if (activeFilter.id === 'completed') {
        return item.status === 1;
      }
      if (activeFilter.id === 'inbox') {
        return !item.listId || item.listId === 'inbox';
      }
      if (activeFilter.id === 'today') {
        const anchor = taskAnchorMs(item);
        return anchor !== null && (isTodayMs(anchor) || anchor < todayStart);
      }
      if (activeFilter.id === 'upcoming') {
        const anchor = taskAnchorMs(item);
        return anchor !== null && anchor <= upcomingEnd;
      }
      return true;
    });
  }, [todos, activeFilter]);

  const { overdueItems, activeItems, completedItems } = useMemo(() => {
    const overdue: TodoItem[] = [];
    const active: TodoItem[] = [];
    const done: TodoItem[] = [];
    for (const item of filteredTodos) {
      if (item.status === 1) {
        done.push(item);
        continue;
      }
      const anchor = taskAnchorMs(item);
      if (anchor !== null && isOverdueMs(anchor)) {
        overdue.push(item);
      } else {
        active.push(item);
      }
    }
    return { overdueItems: overdue, activeItems: active, completedItems: done };
  }, [filteredTodos]);

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    setQuickTitle('');
    const listId =
      activeFilter.kind === 'list'
        ? activeFilter.id
        : activeFilter.id === 'inbox'
          ? 'inbox'
          : lists[0]?.id ?? null;
    const dueAt =
      activeFilter.kind === 'smart' &&
      (activeFilter.id === 'today' || activeFilter.id === 'upcoming')
        ? endOfDayMs()
        : null;
    try {
      const created = await createTodo({ title, listId, dueAt });
      setTodos((prev) => [created, ...prev]);
      setSelectedId(created.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
    }
  };

  const handleQuickAddOnDay = async (title: string, dueAtMs: number) => {
    const listId = activeFilter.kind === 'list' ? activeFilter.id : lists[0]?.id ?? null;
    try {
      const created = await createTodo({ title, listId, dueAt: dueAtMs });
      setTodos((prev) => [created, ...prev]);
      setSelectedId(created.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
    }
  };

  const handleCreateEvent = async (title: string, startAtMs: number, endAtMs: number) => {
    const listId = activeFilter.kind === 'list' ? activeFilter.id : lists[0]?.id ?? null;
    try {
      const created = await createTodo({ title, listId, startAt: startAtMs, endAt: endAtMs });
      setTodos((prev) => [created, ...prev]);
      setSelectedId(created.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
    }
  };

  const handleUpdateTodo = async (id: string, patch: UpdateTodoPayload) => {
    modifiedIdsRef.current.add(id);
    // Optimistic update for snappy UI
    setTodos((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const next = { ...item };
        if (patch.clearList) next.listId = null;
        else if (patch.listId !== undefined) next.listId = patch.listId;
        if (patch.title !== undefined) next.title = patch.title;
        if (patch.notes !== undefined) next.notes = patch.notes;
        if (patch.priority !== undefined) next.priority = patch.priority as 0 | 1 | 2 | 3;
        if (patch.status !== undefined) next.status = patch.status as 0 | 1;
        if (patch.clearDueAt) next.dueAt = null;
        else if (patch.dueAt !== undefined) next.dueAt = patch.dueAt;
        if (patch.clearStartAt) next.startAt = null;
        else if (patch.startAt !== undefined) next.startAt = patch.startAt;
        if (patch.clearEndAt) next.endAt = null;
        else if (patch.endAt !== undefined) next.endAt = patch.endAt;
        if (patch.clearRRule) next.rrule = null;
        else if (patch.rrule !== undefined) next.rrule = patch.rrule;
        if (patch.subtasks !== undefined) next.subtasks = patch.subtasks;
        return next;
      })
    );
    try {
      const updated = await updateTodo(id, patch);
      setTodos((prev) => prev.map((t) => (t.id === id ? updated : t)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
      void loadAll();
    }
  };

  const handleToggleDone = (item: TodoItem) => {
    if (item.status === 0) {
      // Play satisfying check pop + spark burst + gentle exit before moving to Completed
      if (completingIds.has(item.id)) return;
      setCompletingIds((prev) => {
        const next = new Set(prev);
        next.add(item.id);
        return next;
      });
      window.setTimeout(() => {
        setCompletingIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        void handleUpdateTodo(item.id, { status: 1 });
      }, 390);
    } else {
      void handleUpdateTodo(item.id, { status: 0 });
    }
  };

  const handleDeleteTodo = useCallback(async (id: string) => {
    modifiedIdsRef.current.delete(id);
    setTodos((prev) => prev.filter((t) => t.id !== id));
    setSelectedId((prev) => (prev === id ? null : prev));
    try {
      await deleteTodo(id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
      void loadAll();
    }
  }, [loadAll, tw.saveError]);

  const isTaskModified = useCallback(
    (item: TodoItem): boolean => {
      if (modifiedIdsRef.current.has(item.id)) return true;
      if (item.notes.trim().length > 0) return true;
      if (item.subtasks.length > 0) return true;
      if (item.rrule) return true;
      if (item.priority > 0) return true;
      if (item.status === 1) return true;
      const title = item.title.trim();
      if (title.length > 0 && title !== tw.calNewEvent) return true;
      return false;
    },
    [tw.calNewEvent]
  );

  const requestDeleteTodo = useCallback(
    (item: TodoItem) => {
      if (isTaskModified(item)) {
        setConfirmDeleteTarget(item);
      } else {
        void handleDeleteTodo(item.id);
      }
    },
    [handleDeleteTodo, isTaskModified]
  );

  // Keyboard shortcuts for selected task (Delete / Backspace to delete, Escape to deselect)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (confirmDeleteTarget) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setConfirmDeleteTarget(null);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          const target = confirmDeleteTarget;
          setConfirmDeleteTarget(null);
          void handleDeleteTodo(target.id);
        }
        return;
      }

      if (ctxMenu || !selectedTodo) return;

      const el = e.target as HTMLElement | null;
      if (el) {
        const tag = el.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
          return;
        }
        if (el.closest('[role="listbox"]') || el.closest('[role="dialog"]')) {
          return;
        }
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        requestDeleteTodo(selectedTodo);
      } else if (e.key === 'Escape') {
        setSelectedId(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDeleteTarget, ctxMenu, selectedTodo, handleDeleteTodo, requestDeleteTodo]);

  const handleDuplicateTodo = async (item: TodoItem) => {
    try {
      const created = await createTodo({
        title: `${item.title} (copy)`,
        listId: item.listId ?? null,
        notes: item.notes,
        priority: item.priority,
        dueAt: item.dueAt ?? null,
        startAt: item.startAt ?? null,
        endAt: item.endAt ?? null,
        rrule: item.rrule ?? null,
        subtasks: item.subtasks.map((s, idx) => ({
          id: '',
          title: s.title,
          completed: false,
          sortOrder: idx,
        })),
      });
      setTodos((prev) => [created, ...prev]);
      setSelectedId(created.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
    }
  };

  const openTodoContextMenu = (e: React.MouseEvent, item: TodoItem) => {
    e.preventDefault();
    e.stopPropagation();
    setSelectedId(item.id);
    const entries: ContextMenuEntry[] = [
      {
        id: 'toggle',
        label: item.status === 1 ? tw.menuReopen : tw.menuComplete,
        icon: CheckCircle2,
        onSelect: () => handleToggleDone(item),
      },
      {
        id: 'duplicate',
        label: tw.menuDuplicate,
        icon: Copy,
        onSelect: () => void handleDuplicateTodo(item),
      },
      { type: 'separator', id: 'sep-1' },
      {
        id: 'priority',
        label: tw.menuPriority,
        icon: Flag,
        submenu: (
          [
            { val: 0 as const, label: tw.prioNone },
            { val: 1 as const, label: tw.prioLow },
            { val: 2 as const, label: tw.prioMedium },
            { val: 3 as const, label: tw.prioHigh },
          ]
        ).map((p) => ({
          id: `prio-${p.val}`,
          label: `${item.priority === p.val ? '✓ ' : ''}${p.label}`,
          onSelect: () => void handleUpdateTodo(item.id, { priority: p.val }),
        })),
      },
      {
        id: 'move',
        label: tw.menuMoveToList,
        icon: FolderInput,
        submenu: [
          {
            id: 'list-none',
            label: `${!item.listId ? '✓ ' : ''}${tw.noList}`,
            onSelect: () => void handleUpdateTodo(item.id, { clearList: true }),
          },
          ...lists.map((l) => ({
            id: `list-${l.id}`,
            label: `${item.listId === l.id ? '✓ ' : ''}${l.name}`,
            onSelect: () => void handleUpdateTodo(item.id, { listId: l.id }),
          })),
        ],
      },
      {
        id: 'repeat',
        label: tw.menuRepeat,
        icon: Repeat,
        submenu: [
          { val: '', label: tw.recurrenceNone },
          { val: 'FREQ=DAILY', label: tw.recurrenceDaily },
          { val: 'FREQ=WEEKLY', label: tw.recurrenceWeekly },
          { val: 'FREQ=MONTHLY', label: tw.recurrenceMonthly },
        ].map((r) => ({
          id: `rep-${r.val || 'none'}`,
          label: `${(item.rrule ?? '') === r.val ? '✓ ' : ''}${r.label}`,
          onSelect: () =>
            void handleUpdateTodo(
              item.id,
              r.val ? { rrule: r.val } : { clearRRule: true }
            ),
        })),
      },
      { type: 'separator', id: 'sep-2' },
      {
        id: 'delete',
        label: tw.deleteTask,
        icon: Trash2,
        danger: true,
        onSelect: () => void handleDeleteTodo(item.id),
      },
    ];
    setCtxMenu({ x: e.clientX, y: e.clientY, entries });
  };

  const openSlotContextMenu = (
    e: React.MouseEvent,
    startAtMs: number,
    endAtMs: number,
    dayMs: number
  ) => {
    const d = new Date(startAtMs);
    const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        {
          id: 'new-event',
          label: `${tw.menuNewEventHere} (${timeStr})`,
          icon: Plus,
          onSelect: () => void handleCreateEvent(tw.calNewEvent, startAtMs, endAtMs),
        },
        {
          id: 'new-allday',
          label: tw.menuNewAllDayHere,
          icon: CalendarDays,
          onSelect: () => void handleQuickAddOnDay(tw.calNewEvent, endOfDayMs(new Date(dayMs))),
        },
      ],
    });
  };

  const openDayCellContextMenu = (
    e: React.MouseEvent,
    dayMs: number,
    openDayView: () => void
  ) => {
    setCtxMenu({
      x: e.clientX,
      y: e.clientY,
      entries: [
        {
          id: 'new-allday',
          label: tw.menuNewAllDayHere,
          icon: Plus,
          onSelect: () => void handleQuickAddOnDay(tw.calNewEvent, endOfDayMs(new Date(dayMs))),
        },
        {
          id: 'open-day',
          label: tw.menuOpenDayView,
          icon: CalendarIcon,
          onSelect: openDayView,
        },
      ],
    });
  };

  const openListContextMenu = (e: React.MouseEvent, list: TodoList) => {
    e.preventDefault();
    e.stopPropagation();
    const entries: ContextMenuEntry[] = [
      {
        id: 'new-in-list',
        label: tw.menuNewTaskInList,
        icon: Plus,
        onSelect: () => {
          setActiveFilter({ kind: 'list', id: list.id });
          setViewMode('list');
          void createTodo({ title: tw.calNewEvent, listId: list.id }).then((created) => {
            setTodos((prev) => [created, ...prev]);
            setSelectedId(created.id);
          });
        },
      },
    ];
    if (list.id !== 'inbox') {
      entries.push({ type: 'separator', id: 'sep-l' });
      entries.push({
        id: 'del-list',
        label: tw.menuDeleteList,
        icon: Trash2,
        danger: true,
        onSelect: () => void handleDeleteList(list.id),
      });
    }
    setCtxMenu({ x: e.clientX, y: e.clientY, entries });
  };

  const handleCreateList = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newListName.trim();
    if (!name) return;
    try {
      const created = await createTodoList(name, newListColor);
      setLists((prev) => [...prev, created]);
      setNewListName('');
      setAddingList(false);
      setActiveFilter({ kind: 'list', id: created.id });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
    }
  };

  const handleDeleteList = (id: string) => {
    setConfirmDeleteListId(id);
  };

  const confirmAndDeleteList = async (id: string) => {
    try {
      await deleteTodoList(id);
      setLists((prev) => prev.filter((l) => l.id !== id));
      setTodos((prev) => prev.map((t) => (t.listId === id ? { ...t, listId: null } : t)));
      if (activeFilter.kind === 'list' && activeFilter.id === id) {
        setActiveFilter({ kind: 'smart', id: 'inbox' });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
    }
  };

  const smartViews: Array<{ id: SmartView; label: string; count: number; Icon: typeof Sun }> = [
    { id: 'inbox', label: tw.inbox, count: counts.inbox, Icon: Inbox },
    { id: 'today', label: tw.today, count: counts.today, Icon: Sun },
    { id: 'upcoming', label: tw.upcoming, count: counts.upcoming, Icon: CalendarDays },
    { id: 'all', label: tw.all, count: counts.all, Icon: ListTodo },
    { id: 'completed', label: tw.completed, count: counts.completed, Icon: CheckCircle2 },
  ];

  const activeTitle = useMemo(() => {
    if (activeFilter.kind === 'list') {
      return listsById.get(activeFilter.id)?.name ?? tw.inbox;
    }
    return smartViews.find((s) => s.id === activeFilter.id)?.label ?? tw.today;
  }, [activeFilter, listsById, tw.inbox, tw.today, smartViews]);

  const renderTaskRow = (item: TodoItem) => {
    const selected = selectedId === item.id;
    const isCompleting = completingIds.has(item.id);
    const isDoneVisual = item.status === 1 || isCompleting;
    const listObj = item.listId ? listsById.get(item.listId) : undefined;
    const anchor = taskAnchorMs(item);
    const overdue = !isDoneVisual && anchor !== null && isOverdueMs(anchor);
    const today = !isDoneVisual && anchor !== null && isTodayMs(anchor);
    const doneSubs = item.subtasks.filter((s) => s.completed).length;

    return (
      <div
        key={item.id}
        onClick={() => setSelectedId(item.id)}
        onContextMenu={(e) => openTodoContextMenu(e, item)}
        className={`group flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 transition ${
          isCompleting ? 'oc-task-completing' : ''
        } ${
          selected
            ? 'border-oc-accent bg-oc-accent/10 shadow-sm'
            : 'border-oc-border bg-oc-bg hover:border-oc-accent/40 hover:bg-oc-elevated/40'
        }`}
      >
        <div className="relative flex shrink-0 items-center justify-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleToggleDone(item);
            }}
            style={{ borderColor: PRIORITY_BORDER[item.priority] }}
            className={`relative z-10 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-2 transition ${
              isDoneVisual
                ? '!border-oc-accent !bg-oc-accent text-white'
                : 'hover:scale-110'
            } ${isCompleting ? 'oc-check-pop' : ''}`}
          >
            {isDoneVisual && <Check className="h-3 w-3 stroke-[3]" />}
          </button>
          {isCompleting && (
            <>
              <span className="oc-check-ring pointer-events-none absolute inset-0 rounded-full border-2 border-oc-accent" />
              {[
                { angle: 0, color: '#f59e0b' },
                { angle: 60, color: '#10b981' },
                { angle: 120, color: '#3b82f6' },
                { angle: 180, color: '#ec4899' },
                { angle: 240, color: '#8b5cf6' },
                { angle: 300, color: '#ef4444' },
              ].map((sp) => (
                <span
                  key={sp.angle}
                  className="oc-spark"
                  style={
                    {
                      backgroundColor: sp.color,
                      '--spark-angle': `${sp.angle}deg`,
                    } as React.CSSProperties
                  }
                />
              ))}
            </>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div
            className={`truncate text-sm font-medium transition-colors duration-200 ${
              isDoneVisual ? 'text-oc-muted line-through' : 'text-oc-text'
            }`}
          >
            {item.title}
          </div>
          {(anchor !== null || listObj || item.rrule || item.subtasks.length > 0) && (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-oc-muted">
              {anchor !== null && (
                <span
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 tabular-nums ${
                    overdue
                      ? 'bg-rose-500/15 text-rose-500'
                      : today
                        ? 'bg-oc-accent/12 text-oc-accent'
                        : 'bg-oc-elevated text-oc-muted'
                  }`}
                >
                  <CalendarIcon className="h-3 w-3" />
                  {formatShortDate(anchor, language)}
                </span>
              )}
              {item.rrule && (
                <span className="inline-flex items-center gap-0.5 text-oc-muted">
                  <Repeat className="h-3 w-3" />
                </span>
              )}
              {item.subtasks.length > 0 && (
                <span className="tabular-nums">
                  {doneSubs}/{item.subtasks.length}
                </span>
              )}
              {listObj && (
                <span className="inline-flex items-center gap-1">
                  <span
                    style={{ backgroundColor: listObj.color }}
                    className="h-2 w-2 rounded-full"
                  />
                  <span>{listObj.name}</span>
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full min-h-0 overflow-hidden bg-oc-bg">
      {/* Left Sidebar: Smart Views & Custom Lists */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-oc-border bg-oc-sidebar/60 p-3 md:flex">
        <div className="space-y-0.5">
          {smartViews.map(({ id, label, count, Icon }) => {
            const active = activeFilter.kind === 'smart' && activeFilter.id === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveFilter({ kind: 'smart', id })}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-oc-accent/15 text-oc-accent'
                    : 'text-oc-text hover:bg-oc-elevated/70'
                }`}
              >
                <span className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </span>
                {count > 0 && (
                  <span className="text-[11px] tabular-nums opacity-75">{count}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="mt-5 mb-1.5 flex items-center justify-between px-2">
          <span className="text-[10.5px] font-semibold uppercase tracking-wide text-oc-muted">
            {tw.lists}
          </span>
          <button
            type="button"
            onClick={() => setAddingList((v) => !v)}
            title={tw.addList}
            className="flex h-5 w-5 items-center justify-center rounded text-oc-muted hover:bg-oc-elevated hover:text-oc-text"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        {addingList && (
          <form onSubmit={handleCreateList} className="mb-2 space-y-2 rounded-xl border border-oc-border bg-oc-bg p-2">
            <input
              type="text"
              autoFocus
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              placeholder={tw.newListPlaceholder}
              className="h-7 w-full rounded-md border border-oc-border bg-oc-sidebar/40 px-2 text-xs text-oc-text outline-none focus:border-oc-accent"
            />
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                {LIST_COLORS.slice(0, 6).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewListColor(c)}
                    style={{ backgroundColor: c }}
                    className={`h-3.5 w-3.5 rounded-full ${
                      newListColor === c ? 'ring-2 ring-oc-accent ring-offset-1 ring-offset-oc-bg' : ''
                    }`}
                  />
                ))}
              </div>
              <button
                type="submit"
                disabled={!newListName.trim()}
                className="rounded-md bg-oc-accent px-2 py-0.5 text-[11px] font-medium text-white hover:bg-oc-accent-hover disabled:opacity-45"
              >
                {tw.addTask}
              </button>
            </div>
          </form>
        )}

        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto">
          {lists.map((l) => {
            const active = activeFilter.kind === 'list' && activeFilter.id === l.id;
            const c = counts.byList.get(l.id) ?? 0;
            return (
              <div
                key={l.id}
                onClick={() => setActiveFilter({ kind: 'list', id: l.id })}
                onContextMenu={(e) => openListContextMenu(e, l)}
                className={`group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-oc-accent/15 text-oc-accent'
                    : 'text-oc-text hover:bg-oc-elevated/70'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    style={{ backgroundColor: l.color }}
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                  />
                  <span className="truncate">{l.name}</span>
                </span>
                <span className="flex items-center gap-1">
                  {c > 0 && <span className="text-[11px] tabular-nums opacity-75">{c}</span>}
                  {l.id !== 'inbox' && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteList(l.id);
                      }}
                      className="hidden rounded p-0.5 text-oc-muted hover:bg-rose-500/15 hover:text-rose-500 group-hover:flex"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Content Pane */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Top Toolbar */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-oc-border bg-oc-sidebar/40 px-4">
          <div className="flex items-center gap-2.5">
            <h1 className="text-sm font-semibold text-oc-text">{activeTitle}</h1>
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin text-oc-muted" />}
          </div>
          <div className="flex items-center rounded-lg border border-oc-border bg-oc-bg p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === 'list'
                  ? 'bg-oc-accent text-white'
                  : 'text-oc-muted hover:text-oc-text'
              }`}
            >
              <ListTodo className="h-3.5 w-3.5" />
              <span>{tw.viewList}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                viewMode === 'calendar'
                  ? 'bg-oc-accent text-white'
                  : 'text-oc-muted hover:text-oc-text'
              }`}
            >
              <CalendarIcon className="h-3.5 w-3.5" />
              <span>{tw.viewCalendar}</span>
            </button>
          </div>
        </header>

        {errorMsg && (
          <div className="mx-4 mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-500">
            {errorMsg}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {viewMode === 'calendar' ? (
            <TodoCalendarView
              todos={todos}
              listsById={listsById}
              selectedId={selectedId}
              onSelectTodo={setSelectedId}
              onToggleDone={handleToggleDone}
              onUpdateTodo={handleUpdateTodo}
              onQuickAddOnDay={handleQuickAddOnDay}
              onCreateEvent={handleCreateEvent}
              onTodoContextMenu={openTodoContextMenu}
              onSlotContextMenu={openSlotContextMenu}
              onDayCellContextMenu={openDayCellContextMenu}
            />
          ) : (
            <div className="mx-auto max-w-3xl space-y-4">
              {/* Quick Add Bar */}
              <form
                onSubmit={handleQuickAdd}
                className="flex items-center gap-2 rounded-xl border border-oc-border bg-oc-sidebar/40 px-3 py-2 focus-within:border-oc-accent focus-within:ring-2 focus-within:ring-oc-accent/15"
              >
                <Plus className="h-4 w-4 shrink-0 text-oc-muted" />
                <input
                  type="text"
                  value={quickTitle}
                  onChange={(e) => setQuickTitle(e.target.value)}
                  placeholder={tw.quickAddPlaceholder}
                  className="flex-1 bg-transparent text-sm text-oc-text outline-none placeholder:text-oc-muted/70"
                />
                <button
                  type="submit"
                  disabled={!quickTitle.trim()}
                  className="rounded-lg bg-oc-accent px-3 py-1 text-xs font-medium text-white hover:bg-oc-accent-hover disabled:opacity-45"
                >
                  {tw.addTask}
                </button>
              </form>

              {overdueItems.length > 0 && (
                <section className="space-y-1.5">
                  <h3 className="px-1 text-[11px] font-semibold text-rose-500">
                    {tw.overdue} ({overdueItems.length})
                  </h3>
                  {overdueItems.map(renderTaskRow)}
                </section>
              )}

              {activeItems.length > 0 && (
                <section className="space-y-1.5">
                  <h3 className="px-1 text-[11px] font-semibold text-oc-muted">
                    {tw.activeTasks} ({activeItems.length})
                  </h3>
                  {activeItems.map(renderTaskRow)}
                </section>
              )}

              {overdueItems.length === 0 &&
                activeItems.length === 0 &&
                !(activeFilter.kind === 'smart' && activeFilter.id === 'completed') &&
                !loading && (
                  <div className="rounded-2xl border border-dashed border-oc-border px-6 py-12 text-center">
                    <CheckCircle2 className="mx-auto mb-2.5 h-8 w-8 text-oc-muted/50" />
                    <p className="text-sm font-medium text-oc-text">{tw.emptyTitle}</p>
                    <p className="mt-1 text-xs text-oc-muted">{tw.emptyHint}</p>
                  </div>
                )}

              {completedItems.length > 0 && (
                <section className="space-y-1.5 pt-2">
                  {activeFilter.kind === 'smart' && activeFilter.id === 'completed' ? (
                    completedItems.map(renderTaskRow)
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setShowCompleted((v) => !v)}
                        className="flex items-center gap-1 px-1 text-[11px] font-semibold text-oc-muted hover:text-oc-text"
                      >
                        {showCompleted ? (
                          <ChevronDown className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5" />
                        )}
                        <span>
                          {showCompleted ? tw.hideCompleted : tw.showCompleted} ({completedItems.length})
                        </span>
                      </button>
                      {showCompleted && completedItems.map(renderTaskRow)}
                    </>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </main>

      {/* Right Inspector */}
      <TodoDetailPanel
        item={selectedTodo}
        lists={lists}
        onUpdate={handleUpdateTodo}
        onDelete={handleDeleteTodo}
        onClose={() => setSelectedId(null)}
      />

      <ContextMenu
        open={ctxMenu !== null}
        x={ctxMenu?.x ?? 0}
        y={ctxMenu?.y ?? 0}
        entries={ctxMenu?.entries ?? []}
        onClose={() => setCtxMenu(null)}
      />

      {confirmDeleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setConfirmDeleteTarget(null);
          }}
        >
          <div className="oc-select-pop w-full max-w-sm rounded-2xl border border-oc-border bg-oc-bg p-5 shadow-2xl shadow-black/30">
            <h3 className="text-sm font-semibold text-oc-text">
              {tw.deleteTaskConfirmTitle}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-oc-muted">
              {tw.deleteTaskConfirmMessage.replace('{title}', confirmDeleteTarget.title)}
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteTarget(null)}
                className="rounded-lg border border-oc-border bg-oc-bg px-3.5 py-1.5 text-xs font-medium text-oc-text transition hover:bg-oc-elevated"
              >
                {tw.deleteCancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = confirmDeleteTarget;
                  setConfirmDeleteTarget(null);
                  void handleDeleteTodo(target.id);
                }}
                className="rounded-lg bg-red-500 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-red-600"
              >
                {tw.deleteConfirm}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteListId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
          onClick={() => setConfirmDeleteListId(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-oc-border bg-oc-bg p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-semibold text-oc-text">{tw.deleteConfirm}</h3>
            <p className="mt-2 text-xs leading-relaxed text-oc-muted">{tw.deleteListConfirm}</p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteListId(null)}
                className="rounded-lg border border-oc-border bg-oc-bg px-3.5 py-1.5 text-xs font-medium text-oc-text transition hover:bg-oc-elevated"
              >
                {tw.deleteCancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = confirmDeleteListId;
                  setConfirmDeleteListId(null);
                  void confirmAndDeleteList(id);
                }}
                className="rounded-lg bg-red-500 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-red-600"
              >
                {tw.deleteConfirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
