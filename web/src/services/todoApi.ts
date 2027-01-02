import { apiFetch } from './api';
import type { TodoItem, TodoList, CreateTodoPayload, UpdateTodoPayload } from '../features/todo/types';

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
