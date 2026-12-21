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

interface WailsAppBindings {
  PickVaultDirectory?: (defaultDir: string) => Promise<string>;
  PickAndUploadMedia?: (kind: 'all' | 'image' | 'video') => Promise<UploadedAssetResult[]>;
  DownloadAndInstallUpdate?: (url: string, filename: string) => Promise<void>;
  OpenExternalURL?: (url: string) => Promise<void>;
  SetCloseToTray?: (enabled: boolean) => Promise<void>;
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

export async function syncCloseToTray(enabled: boolean): Promise<void> {
  const app = getWailsApp();
  if (app?.SetCloseToTray) {
    await app.SetCloseToTray(enabled);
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
