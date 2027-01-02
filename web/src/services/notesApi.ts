import { apiFetch } from './api';

export type TreeSortMode = 'name' | 'mtime';

export interface NoteTreeNode {
  name: string;
  path: string;
  type: 'folder' | 'file';
  mtime: number;
  size?: number;
  children?: NoteTreeNode[];
}

export interface NoteTreeResponse {
  sort: TreeSortMode;
  items: NoteTreeNode[];
}

export interface NoteFileResponse {
  path: string;
  name: string;
  content: string;
  mtime: number;
  size: number;
}

export interface SaveNoteResponse {
  path: string;
  mtime: number;
  size: number;
}

export interface SearchResult {
  path: string;
  title: string;
  mtime: number;
  line: number;
  snippet: string;
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
}

export interface AssetUploadResponse {
  hash: string;
  origName: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  kind: 'image' | 'video' | 'file';
  url: string;
  thumbUrl: string;
}

export function fetchNotesTree(sort: TreeSortMode = 'name'): Promise<NoteTreeResponse> {
  return apiFetch<NoteTreeResponse>(`/api/notes/tree?sort=${encodeURIComponent(sort)}`);
}

export function fetchNoteFile(path: string): Promise<NoteFileResponse> {
  return apiFetch<NoteFileResponse>(`/api/notes/file?path=${encodeURIComponent(path)}`);
}

export function createNoteEntry(
  path: string,
  type: 'file' | 'folder',
  content = ''
): Promise<NoteTreeNode> {
  return apiFetch<NoteTreeNode>('/api/notes/file', {
    method: 'POST',
    body: JSON.stringify({ path, type, content }),
  });
}

export function saveNoteFile(path: string, content: string): Promise<SaveNoteResponse> {
  return apiFetch<SaveNoteResponse>('/api/notes/file', {
    method: 'PUT',
    body: JSON.stringify({ path, content }),
  });
}

export function moveNoteEntry(from: string, to: string): Promise<{ from: string; to: string }> {
  return apiFetch<{ from: string; to: string }>('/api/notes/move', {
    method: 'PATCH',
    body: JSON.stringify({ from, to }),
  });
}

export function deleteNoteEntry(path: string): Promise<{ deleted: string }> {
  return apiFetch<{ deleted: string }>(`/api/notes/file?path=${encodeURIComponent(path)}`, {
    method: 'DELETE',
  });
}

export function searchNotes(query: string, limit = 30): Promise<SearchResponse> {
  return apiFetch<SearchResponse>(
    `/api/notes/search?q=${encodeURIComponent(query)}&limit=${limit}`
  );
}

export interface StorageStats {
  noteCount: number;
  noteBytes: number;
  assetCount: number;
  assetBytes: number;
  orphanCount: number;
  orphanBytes: number;
}

export interface ReindexResponse {
  ok: boolean;
  indexed: number;
}

export interface AssetsGCResponse {
  deletedCount: number;
  freedBytes: number;
}

export function uploadAsset(file: File): Promise<AssetUploadResponse> {
  const formData = new FormData();
  formData.append('file', file);
  return apiFetch<AssetUploadResponse>('/api/assets/upload', {
    method: 'POST',
    body: formData,
  });
}

export function importRemoteAsset(url: string): Promise<AssetUploadResponse> {
  return apiFetch<AssetUploadResponse>('/api/assets/import-url', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

export function reindexNotes(): Promise<ReindexResponse> {
  return apiFetch<ReindexResponse>('/api/notes/reindex', {
    method: 'POST',
  });
}

export function fetchStorageStats(): Promise<StorageStats> {
  return apiFetch<StorageStats>('/api/assets/stats');
}

export function runAssetsGC(graceSeconds = 60): Promise<AssetsGCResponse> {
  return apiFetch<AssetsGCResponse>(`/api/assets/gc?graceSeconds=${graceSeconds}`, {
    method: 'POST',
  });
}
