export interface UploadedAssetResult {
  hash: string;
  origName: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  kind: 'image' | 'video';
  url: string;
  thumbUrl: string;
}

export interface ImportedXMindDesktopResult {
  path: string;
  name: string;
  importedAssets: number;
}

export interface XMindImportProgress {
  phase: 'reading' | 'uploading' | 'parsing' | 'assets' | 'saving' | 'done';
  percent: number;
  current?: number;
  total?: number;
  fileName?: string;
}

interface WailsAppBindings {
  PickVaultDirectory?: (defaultDir: string) => Promise<string>;
  PickAndUploadMedia?: (kind: 'all' | 'image' | 'video') => Promise<UploadedAssetResult[]>;
  PickAndImportXMind?: (parentFolder: string) => Promise<ImportedXMindDesktopResult | null>;
  DownloadAndInstallUpdate?: (url: string, filename: string) => Promise<void>;
  OpenExternalURL?: (url: string) => Promise<void>;
  ReadClipboardText?: () => Promise<string>;
  ExportVaultZip?: () => Promise<string>;
  SaveExportedFile?: (
    defaultName: string,
    filterDisplay: string,
    filterPattern: string,
    base64Data: string
  ) => Promise<string>;
  RevealInFileExplorer?: (scope: 'notes' | 'mindmaps' | 'asset' | '', relPath: string) => Promise<void>;
  SetCloseToTray?: (enabled: boolean) => Promise<void>;
  GetAutoStart?: () => Promise<boolean>;
  SetAutoStart?: (enabled: boolean) => Promise<void>;
  NotifyLocked?: () => Promise<void>;
  WindowMinimise?: () => Promise<void>;
  WindowToggleMaximise?: () => Promise<boolean>;
  WindowIsMaximised?: () => Promise<boolean>;
  WindowClose?: () => Promise<void>;
}

function getWailsApp(): WailsAppBindings | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { go?: { main?: { App?: WailsAppBindings } } };
  return w.go?.main?.App ?? null;
}

export function isDesktopApp(): boolean {
  return getWailsApp() !== null;
}

export async function pickVaultDirectory(defaultDir = ''): Promise<string | null> {
  const app = getWailsApp();
  if (!app?.PickVaultDirectory) return null;
  const selected = await app.PickVaultDirectory(defaultDir);
  return selected && selected.trim() ? selected.trim() : null;
}

export async function pickAndUploadMedia(
  kind: 'all' | 'image' | 'video' = 'all'
): Promise<UploadedAssetResult[] | null> {
  const app = getWailsApp();
  if (!app?.PickAndUploadMedia) return null;
  const list = await app.PickAndUploadMedia(kind);
  return Array.isArray(list) ? list : [];
}

export async function pickAndImportXMind(
  parentFolder = ''
): Promise<ImportedXMindDesktopResult | null> {
  const app = getWailsApp();
  if (!app?.PickAndImportXMind) return null;
  const result = await app.PickAndImportXMind(parentFolder);
  return result && result.path ? result : null;
}

export function onXMindImportProgress(cb: (progress: XMindImportProgress) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const rt = (
    window as unknown as {
      runtime?: {
        EventsOn?: (event: string, listener: (data: XMindImportProgress) => void) => () => void;
      };
    }
  ).runtime;
  if (!rt?.EventsOn) return () => {};
  return rt.EventsOn('opencortex:xmind-import-progress', cb);
}

export async function downloadAndInstallUpdate(url: string, filename: string): Promise<boolean> {
  const app = getWailsApp();
  if (!app?.DownloadAndInstallUpdate) return false;
  await app.DownloadAndInstallUpdate(url, filename);
  return true;
}

export async function openExternalUrl(url: string): Promise<void> {
  const app = getWailsApp();
  if (app?.OpenExternalURL) {
    await app.OpenExternalURL(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function readDesktopClipboardText(): Promise<string | null> {
  const app = getWailsApp();
  if (!app?.ReadClipboardText) return null;
  try {
    const text = await app.ReadClipboardText();
    return typeof text === 'string' ? text : null;
  } catch {
    return null;
  }
}

export async function exportVaultZipDesktop(): Promise<string | null> {
  const app = getWailsApp();
  if (!app?.ExportVaultZip) return null;
  const savedPath = await app.ExportVaultZip();
  return savedPath ?? '';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode file for saving'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Saves a Blob using the native OS "Save As" dialog in desktop mode,
 * or falls back to a standard browser download when running in a web browser.
 */
export async function saveBlobFile(
  blob: Blob,
  defaultName: string,
  filterDisplay = '',
  filterPattern = ''
): Promise<string | null> {
  const app = getWailsApp();
  if (app?.SaveExportedFile) {
    const base64 = await blobToBase64(blob);
    const savedPath = await app.SaveExportedFile(defaultName, filterDisplay, filterPattern, base64);
    return savedPath ?? '';
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return defaultName;
}

export async function revealInFileExplorer(
  scope: 'notes' | 'mindmaps' | 'asset' | '',
  relPath = ''
): Promise<boolean> {
  const app = getWailsApp();
  if (!app?.RevealInFileExplorer) return false;
  await app.RevealInFileExplorer(scope, relPath);
  return true;
}

export async function syncCloseToTray(enabled: boolean): Promise<void> {
  const app = getWailsApp();
  if (app?.SetCloseToTray) {
    await app.SetCloseToTray(enabled);
  }
}

export async function getAutoStartDesktop(): Promise<boolean> {
  const app = getWailsApp();
  if (!app?.GetAutoStart) return false;
  try {
    return await app.GetAutoStart();
  } catch {
    return false;
  }
}

export async function setAutoStartDesktop(enabled: boolean): Promise<void> {
  const app = getWailsApp();
  if (app?.SetAutoStart) {
    await app.SetAutoStart(enabled);
  }
}

export async function windowMinimise(): Promise<void> {
  const app = getWailsApp();
  await app?.WindowMinimise?.();
}

export async function windowToggleMaximise(): Promise<boolean> {
  const app = getWailsApp();
  if (!app?.WindowToggleMaximise) return false;
  return await app.WindowToggleMaximise();
}

export async function windowIsMaximised(): Promise<boolean> {
  const app = getWailsApp();
  if (!app?.WindowIsMaximised) return false;
  return await app.WindowIsMaximised();
}

export async function windowClose(): Promise<void> {
  const app = getWailsApp();
  await app?.WindowClose?.();
}
