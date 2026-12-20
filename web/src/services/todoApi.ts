import { apiFetch } from './api';
import type { TodoItem, TodoList, TodoSubtask } from '../features/todo/types';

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

export function fetchTodoLists(): Promise<{ lists: TodoList[] }> {
  return apiFetch<{ lists: TodoList[] }>('/api/todos/lists');
}

export function createTodoList(name: string, color: string): Promise<TodoList> {
  return apiFetch<TodoList>('/api/todos/lists', {
    method: 'POST',
    body: JSON.stringify({ name, color }),
  });
}

export function updateTodoList(
  id: string,
  patch: { name?: string; color?: string; sortOrder?: number }
): Promise<TodoList> {
  return apiFetch<TodoList>(`/api/todos/lists/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export function deleteTodoList(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/todos/lists/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export function fetchTodos(): Promise<{ todos: TodoItem[] }> {
  return apiFetch<{ todos: TodoItem[] }>('/api/todos');
}

export function createTodo(payload: CreateTodoPayload): Promise<TodoItem> {
  return apiFetch<TodoItem>('/api/todos', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateTodo(id: string, payload: UpdateTodoPayload): Promise<TodoItem> {
  return apiFetch<TodoItem>(`/api/todos/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function deleteTodo(id: string): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>(`/api/todos/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}
