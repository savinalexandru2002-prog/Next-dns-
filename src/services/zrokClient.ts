import type { ZrokCleanupResult, ZrokMetricsResponse, ZrokOverview } from '../types/nextdns';

export type ZrokControllerOption = 'auto' | 'v1' | 'v2' | 'legacy';

export interface ZrokConnectResponse {
  sessionToken: string;
  controller: 'v1' | 'v2' | 'legacy';
  overview: ZrokOverview;
}

async function requestZrokJson<T>(
  url: string,
  sessionToken: string | null,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers);
  if (sessionToken) {
    headers.set('Authorization', `Bearer ${sessionToken}`);
  }
  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers });
  if (res.status === 204) {
    return undefined as T;
  }

  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj = data as { error?: string; message?: string } | null;
    throw new Error(errObj?.error || errObj?.message || `Eroare HTTP ${res.status}`);
  }

  return data as T;
}

export function checkZrokSessionStatus(): Promise<{ hasServerToken: boolean }> {
  return requestZrokJson<{ hasServerToken: boolean }>('/api/zrok/session/status', null);
}

export function connectZrokWithToken(
  apiToken: string,
  controller: ZrokControllerOption = 'auto'
): Promise<ZrokConnectResponse> {
  return requestZrokJson<ZrokConnectResponse>('/api/zrok/session', null, {
    method: 'POST',
    body: JSON.stringify({ apiToken, controller }),
  });
}

export function connectZrokWithServerToken(): Promise<ZrokConnectResponse> {
  return requestZrokJson<ZrokConnectResponse>('/api/zrok/session/server-key', null, {
    method: 'POST',
  });
}

export function disconnectZrokSession(sessionToken: string): Promise<void> {
  return requestZrokJson<void>('/api/zrok/session', sessionToken, {
    method: 'DELETE',
  });
}

export function fetchZrokOverview(sessionToken: string): Promise<ZrokOverview> {
  return requestZrokJson<ZrokOverview>('/api/zrok/overview', sessionToken);
}

export function fetchZrokAccountMetrics(
  sessionToken: string,
  duration: '1h' | '6h' | '24h' | '7d' | '30d' = '24h'
): Promise<ZrokMetricsResponse> {
  return requestZrokJson<ZrokMetricsResponse>(
    `/api/zrok/metrics/account?duration=${encodeURIComponent(duration)}`,
    sessionToken
  );
}

export function fetchZrokShareMetrics(
  sessionToken: string,
  shareToken: string,
  duration: '1h' | '6h' | '24h' | '7d' | '30d' = '24h'
): Promise<ZrokMetricsResponse> {
  return requestZrokJson<ZrokMetricsResponse>(
    `/api/zrok/metrics/share/${encodeURIComponent(shareToken)}?duration=${encodeURIComponent(duration)}`,
    sessionToken
  );
}

export function unshareZrokTunnel(
  sessionToken: string,
  envZId: string,
  shareToken: string
): Promise<{ ok: boolean }> {
  return requestZrokJson<{ ok: boolean }>('/api/zrok/unshare', sessionToken, {
    method: 'POST',
    body: JSON.stringify({ envZId, shareToken }),
  });
}

export interface ZrokAppTunnelInfo {
  status: 'idle' | 'starting' | 'running' | 'error';
  shareMode: 'public' | 'private';
  controller: 'v1' | 'v2' | 'legacy' | null;
  publicUrl: string | null;
  shareToken: string | null;
  startedAt: string | null;
  lastError: string | null;
  recentLogs?: string[];
  hasServerToken?: boolean;
}

export function disableZrokEnvironment(
  sessionToken: string,
  identity: string
): Promise<{ ok: boolean }> {
  return requestZrokJson<{ ok: boolean }>('/api/zrok/disable', sessionToken, {
    method: 'POST',
    body: JSON.stringify({ identity }),
  });
}

export function fetchZrokAppTunnel(sessionToken?: string | null): Promise<ZrokAppTunnelInfo> {
  return requestZrokJson<ZrokAppTunnelInfo>('/api/zrok/app-tunnel', sessionToken ?? null);
}

export function startZrokAppTunnel(
  sessionToken: string,
  shareMode: 'public' | 'private' = 'public'
): Promise<ZrokAppTunnelInfo> {
  return requestZrokJson<ZrokAppTunnelInfo>('/api/zrok/app-tunnel/start', sessionToken, {
    method: 'POST',
    body: JSON.stringify({ shareMode }),
  });
}

export function stopZrokAppTunnel(sessionToken: string): Promise<ZrokAppTunnelInfo> {
  return requestZrokJson<ZrokAppTunnelInfo>('/api/zrok/app-tunnel/stop', sessionToken, {
    method: 'POST',
  });
}

export function cleanupZrokAccount(
  sessionToken: string,
  mode: 'app-and-dead' | 'strict-one' = 'app-and-dead'
): Promise<ZrokCleanupResult> {
  return requestZrokJson<ZrokCleanupResult>('/api/zrok/cleanup', sessionToken, {
    method: 'POST',
    body: JSON.stringify({ mode }),
  });
}
