import { type SystemStatus, useAppStore } from '../stores/useAppStore';

export interface HealthResponse {
  status: string;
  service: string;
  auth: boolean;
  version?: string;
}

export interface SetupPayload {
  vaultDir: string;
  password?: string;
  closeToTray?: boolean;
  allowLan?: boolean;
}

export interface SetupResponse {
  ok: boolean;
  token: string;
  status: SystemStatus;
}

export interface LoginResponse {
  ok: boolean;
  token: string;
  expiresAt: number;
}

export interface ChangePasswordResponse {
  ok: boolean;
  hasPassword: boolean;
  token: string;
}

export interface UpdateCheckResponse {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseNotes: string;
  assetName: string;
  assetUrl: string;
  assetSize: number;
  checkedAt: number;
}

/**
 * Performs a request against the configured OpenCortex Go server.
 * When serverUrl is empty (PC browser / Vite dev proxy / Wails), relative URLs are used.
 * On Android (Capacitor), configure serverUrl to your PC's LAN or Tailscale address.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { serverUrl, authToken, setLocked } = useAppStore.getState();
  const base = serverUrl.replace(/\/+$/, '');
  const headers = new Headers(init.headers);

  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  if (init.body && !headers.has('Content-Type') && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(`${base}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    if (
      res.status === 401 &&
      !path.startsWith('/api/auth/login') &&
      !path.startsWith('/api/auth/password') &&
      !path.startsWith('/api/auth/verify')
    ) {
      setLocked(true);
    }

    let message = `${res.status}: ${res.statusText}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) {
        message = data.error;
      }
    } catch {
      // ignore non-JSON error bodies
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

/**
 * Resolves a local asset URL (e.g. /api/assets/<hash>?type=original) against the
 * configured serverUrl and appends ?token=... when authToken is configured, so
 * native <img> and <video> elements can authenticate seamlessly.
 */
export function resolveAssetUrl(rawUrl: string): string {
  const url = rawUrl.trim();
  if (!url) return '';
  if (/^(https?:|data:|blob:)/i.test(url) && !url.includes('/api/assets/')) {
    return url;
  }

  const { serverUrl, authToken } = useAppStore.getState();
  const base = serverUrl.replace(/\/+$/, '');
  let resolved = url.startsWith('/api/') && base ? `${base}${url}` : url;

  if (authToken && resolved.includes('/api/assets/') && !/[?&]token=/.test(resolved)) {
    const sep = resolved.includes('?') ? '&' : '?';
    resolved = `${resolved}${sep}token=${encodeURIComponent(authToken)}`;
  }

  return resolved;
}

export async function checkHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>('/api/health');
}

export async function verifyAuth(): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>('/api/auth/verify', { method: 'POST' });
}

export async function fetchSystemStatus(): Promise<SystemStatus> {
  return apiFetch<SystemStatus>('/api/system/status');
}

export async function submitSetup(payload: SetupPayload): Promise<SetupResponse> {
  return apiFetch<SetupResponse>('/api/system/setup', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface VaultMigrateResponse {
  ok: boolean;
  vaultDir: string;
  previousDir: string;
  filesCopied: number;
  bytesCopied: number;
  sourceRemoved: boolean;
}

export async function switchVault(vaultDir: string): Promise<{ ok: boolean; vaultDir: string }> {
  return apiFetch<{ ok: boolean; vaultDir: string }>('/api/system/vault', {
    method: 'POST',
    body: JSON.stringify({ vaultDir }),
  });
}

export async function migrateVault(
  targetDir: string,
  removeSource: boolean
): Promise<VaultMigrateResponse> {
  return apiFetch<VaultMigrateResponse>('/api/system/vault/migrate', {
    method: 'POST',
    body: JSON.stringify({ targetDir, removeSource }),
  });
}

export function getVaultExportUrl(): string {
  const { serverUrl, authToken } = useAppStore.getState();
  const base = serverUrl.replace(/\/+$/, '');
  const path = `${base}/api/system/vault/export`;
  return authToken ? `${path}?token=${encodeURIComponent(authToken)}` : path;
}

export async function updateSystemPreferences(prefs: {
  closeToTray?: boolean;
  allowLan?: boolean;
}): Promise<{ ok: boolean; closeToTray: boolean; allowLan: boolean }> {
  return apiFetch<{ ok: boolean; closeToTray: boolean; allowLan: boolean }>(
    '/api/system/preferences',
    {
      method: 'PUT',
      body: JSON.stringify(prefs),
    }
  );
}

export async function loginWithPassword(
  password: string,
  remember: boolean
): Promise<LoginResponse> {
  return apiFetch<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ password, remember }),
  });
}

export async function changePassword(
  currentPassword: string,
  newPassword: string
): Promise<ChangePasswordResponse> {
  return apiFetch<ChangePasswordResponse>('/api/auth/password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function checkForUpdates(force = false): Promise<UpdateCheckResponse> {
  return apiFetch<UpdateCheckResponse>(`/api/system/update-check${force ? '?force=1' : ''}`);
}
