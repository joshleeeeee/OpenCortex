import { apiFetch } from './api';
import { useAppStore } from '../stores/useAppStore';
import type { XMindImportProgress } from './desktop';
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

export function importXMindFile(
  file: File,
  parent = '',
  onProgress?: (progress: XMindImportProgress) => void
): Promise<ImportXMindResponse> {
  const formData = new FormData();
  formData.append('file', file);
  if (parent) {
    formData.append('parent', parent);
  }
  if (!onProgress) {
    return apiFetch<ImportXMindResponse>('/api/mindmaps/import-xmind', {
      method: 'POST',
      body: formData,
    });
  }

  return new Promise<ImportXMindResponse>((resolve, reject) => {
    const { serverUrl, authToken } = useAppStore.getState();
    const base = serverUrl.replace(/\/+$/, '');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/api/mindmaps/import-xmind`, true);
    if (authToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);
    }

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) {
        onProgress({
          phase: 'uploading',
          percent: Math.max(5, Math.round((e.loaded / e.total) * 70)),
          fileName: file.name,
        });
      }
    };
    xhr.upload.onload = () => {
      onProgress({
        phase: 'parsing',
        percent: 78,
        fileName: file.name,
      });
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const parsed = JSON.parse(xhr.responseText) as ImportXMindResponse;
          onProgress({
            phase: 'done',
            percent: 100,
            fileName: file.name,
          });
          resolve(parsed);
        } catch {
          reject(new Error('Invalid server response'));
        }
        return;
      }
      let msg = `${xhr.status}: ${xhr.statusText}`;
      try {
        const errJson = JSON.parse(xhr.responseText) as { error?: string };
        if (errJson?.error) msg = errJson.error;
      } catch {
        // ignore non-JSON errors
      }
      reject(new Error(msg));
    };
    xhr.onerror = () => {
      reject(new Error('Network error while uploading .xmind file'));
    };
    xhr.send(formData);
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
