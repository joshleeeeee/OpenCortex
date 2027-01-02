import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import {
  createTodo,
  createTodoList,
  deleteTodo,
  deleteTodoList,
  fetchTodoLists,
  fetchTodos,
  updateTodo,
} from '../../services/todoApi';
import {
  endOfDayMs,
  isOverdueMs,
  isTodayMs,
  startOfDayMs,
  taskAnchorMs,
} from './dateUtils';
import { LIST_COLORS, type SmartView, type TodoItem, type TodoList, type UpdateTodoPayload, type TodoViewMode } from './types';

export function useTodoWorkspace() {
  const { messages } = useI18n();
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

  const [quickTitle, setQuickTitle] = useState('');
  const [addingList, setAddingList] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListColor, setNewListColor] = useState<string>(LIST_COLORS[0]);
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

  const handleDeleteList = async (id: string) => {
    if (!window.confirm(tw.deleteListConfirm)) return;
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


  const createInList = async (listId: string) => {
    try {
      const created = await createTodo({ title: tw.calNewEvent, listId });
      setTodos((prev) => [created, ...prev]);
      setSelectedId(created.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : tw.saveError);
    }
  };

  return {
    lists,
    todos,
    loading,
    errorMsg,
    activeFilter,
    setActiveFilter,
    viewMode,
    setViewMode,
    selectedId,
    setSelectedId,
    showCompleted,
    setShowCompleted,
    completingIds,
    confirmDeleteTarget,
    setConfirmDeleteTarget,
    quickTitle,
    setQuickTitle,
    addingList,
    setAddingList,
    newListName,
    setNewListName,
    newListColor,
    setNewListColor,
    listsById,
    selectedTodo,
    counts,
    overdueItems,
    activeItems,
    completedItems,
    handleQuickAdd,
    handleQuickAddOnDay,
    handleCreateEvent,
    handleUpdateTodo,
    handleToggleDone,
    handleDeleteTodo,
    requestDeleteTodo,
    handleDuplicateTodo,
    handleCreateList,
    handleDeleteList,
    createInList,
  };
}
