import { apiFetch } from './api';
import { useAppStore } from '../stores/useAppStore';
import type { TreeSortMode } from './notesApi';
import type {
  ImportXMindResponse,
  MindMapDoc,
  MindMapFileResponse,
  MindMapTreeNode,
} from '../features/mindmap/types';

export interface MindMapTreeResponse {
  sort: TreeSortMode;
  items: MindMapTreeNode[];
}

export function fetchMindMapTree(sort: TreeSortMode = 'name'): Promise<MindMapTreeResponse> {
  return apiFetch<MindMapTreeResponse>(`/api/mindmaps/tree?sort=${encodeURIComponent(sort)}`);
}

export function fetchMindMapFile(path: string): Promise<MindMapFileResponse> {
  return apiFetch<MindMapFileResponse>(`/api/mindmaps/file?path=${encodeURIComponent(path)}`);
}

export function createMindMapEntry(
  path: string,
  type: 'file' | 'folder',
  doc?: MindMapDoc
): Promise<MindMapTreeNode> {
  return apiFetch<MindMapTreeNode>('/api/mindmaps/file', {
    method: 'POST',
    body: JSON.stringify({ path, type, doc }),
  });
}

export function saveMindMapFile(
  path: string,
  doc: MindMapDoc
): Promise<{ path: string; mtime: number; size: number }> {
  return apiFetch<{ path: string; mtime: number; size: number }>('/api/mindmaps/file', {
    method: 'PUT',
    body: JSON.stringify({ path, doc }),
  });
}

export function moveMindMapEntry(
  from: string,
  to: string
): Promise<{ from: string; to: string }> {
  return apiFetch<{ from: string; to: string }>('/api/mindmaps/move', {
    method: 'PATCH',
    body: JSON.stringify({ from, to }),
  });
}

export function deleteMindMapEntry(path: string): Promise<{ deleted: string }> {
  return apiFetch<{ deleted: string }>(`/api/mindmaps/file?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
  });
}

export function importXMindFile(file: File, parent = ''): Promise<ImportXMindResponse> {
  const formData = new FormData();
  formData.append('file', file);
  if (parent) {
    formData.append('parent', parent);
  }
  return apiFetch<ImportXMindResponse>('/api/mindmaps/import-xmind', {
    method: 'POST',
    body: formData,
  });
}

export async function exportXMindBlob(path: string): Promise<Blob> {
  const { serverUrl, authToken } = useAppStore.getState();
  const base = serverUrl.replace(/\/+$/, '');
  const headers = new Headers();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const res = await fetch(`${base}/api/mindmaps/export-xmind?path=${encodeURIComponent(path)}`, {
    headers,
  });
  if (!res.ok) {
    let msg = `${res.status}: ${res.statusText}`;
    try {
      const json = (await res.json()) as { error?: string };
      if (json?.error) msg = json.error;
    } catch {
      // ignore non-JSON errors
    }
    throw new Error(msg);
  }
  return res.blob();
}
