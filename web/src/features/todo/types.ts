export interface TodoList {
  id: string;
  name: string;
  color: string;
  sortOrder: number;
  updatedAt: number;
  deletedAt?: number;
}

export interface TodoSubtask {
  id: string;
  todoId?: string;
  title: string;
  completed: boolean;
  sortOrder: number;
}

export interface TodoItem {
  id: string;
  listId?: string | null;
  title: string;
  notes: string;
  priority: 0 | 1 | 2 | 3; // 0=none, 1=low, 2=medium, 3=high
  status: 0 | 1; // 0=open, 1=completed
  dueAt?: number | null;
  startAt?: number | null;
  endAt?: number | null;
  rrule?: string | null;
  remindAt?: number | null;
  updatedAt: number;
  deletedAt?: number;
  subtasks: TodoSubtask[];
}

export type SmartView = 'inbox' | 'today' | 'upcoming' | 'all' | 'completed';
export type TodoViewMode = 'list' | 'calendar';

export const LIST_COLORS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#64748b',
] as const;

export const RECURRENCE_OPTIONS = [
  { value: '', labelKey: 'none' },
  { value: 'FREQ=DAILY', labelKey: 'daily' },
  { value: 'FREQ=WEEKLY', labelKey: 'weekly' },
  { value: 'FREQ=MONTHLY', labelKey: 'monthly' },
] as const;

export interface CreateTodoPayload {
  listId?: string | null;
  title: string;
  notes?: string;
  priority?: number;
  status?: number;
  dueAt?: number | null;
  startAt?: number | null;
  endAt?: number | null;
  rrule?: string | null;
  remindAt?: number | null;
  subtasks?: TodoSubtask[];
}

export interface UpdateTodoPayload {
  listId?: string | null;
  clearList?: boolean;
  title?: string;
  notes?: string;
  priority?: number;
  status?: number;
  dueAt?: number | null;
  clearDueAt?: boolean;
  startAt?: number | null;
  clearStartAt?: boolean;
  endAt?: number | null;
  clearEndAt?: boolean;
  rrule?: string | null;
  clearRRule?: boolean;
  remindAt?: number | null;
  clearRemind?: boolean;
  subtasks?: TodoSubtask[];
}
