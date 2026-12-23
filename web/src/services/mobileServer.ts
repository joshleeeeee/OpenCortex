import type { SystemStatus } from '../stores/useAppStore';

export function serverAddress(input: string): string {
  const url = new URL(input.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') {
    throw new Error('Expected an HTTP(S) server origin');
  }
  return url.origin;
}

// Probe the public endpoint before saving an address. Never forward a previous session.
export async function probeServer(origin: string): Promise<SystemStatus> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(serverAddress(origin) + '/api/system/status', {
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('Server unavailable');
    const status = await response.json();
    if (typeof status?.initialized !== 'boolean' || typeof status.hasPassword !== 'boolean' ||
        typeof status.hasStaticToken !== 'boolean') {
      throw new Error('Unexpected server response');
    }
    return status;
  } finally {
    clearTimeout(timer);
  }
}
