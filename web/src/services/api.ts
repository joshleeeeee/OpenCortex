import { useAppStore } from '../stores/useAppStore';

export interface HealthResponse {
  status: string;
  service: string;
  auth: boolean;
}

/**
 * Performs a request against the configured OpenCortex Go server.
 * When serverUrl is empty (PC browser / Vite dev proxy), relative URLs are used.
 * On Android (Capacitor), configure serverUrl to your PC's LAN or Tailscale address.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { serverUrl, authToken } = useAppStore.getState();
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
  // Leave external / data / blob URLs untouched.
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
