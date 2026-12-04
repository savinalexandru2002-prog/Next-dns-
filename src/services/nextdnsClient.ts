import type {
  AiAutonomousCycleResponse,
  AiAutonomousSetupResponse,
  BlocklistMetric,
  DestinationCountryMetric,
  DestinationGafamMetric,
  DeviceMetric,
  DnssecMetric,
  DomainMetric,
  EncryptionMetric,
  IpVersionMetric,
  KnownAiService,
  NextDnsLogEntry,
  NextDnsProfileDetail,
  NextDnsProfileSummary,
  NextDnsSecuritySettings,
  ProtocolMetric,
  QueryTypeMetric,
  ReasonMetric,
  StatusMetric,
  StatusSeriesItem,
  StatusSeriesMeta,
  TermuxAllowlistResponse,
  TermuxTunnelStatusResponse,
  TimeRangeOption,
} from '../types/nextdns';

export interface SessionStatusResponse {
  hasServerKey: boolean;
}

export interface ConnectSessionResponse {
  sessionToken: string;
  profiles: NextDnsProfileSummary[];
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(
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
    const errObj = data as { error?: string; errors?: Array<{ detail?: string }> } | null;
    const msg =
      errObj?.error ||
      errObj?.errors?.[0]?.detail ||
      `Eroare HTTP ${res.status}`;
    throw new ApiError(res.status, msg);
  }

  return data as T;
}

export function checkSessionStatus(): Promise<SessionStatusResponse> {
  return requestJson<SessionStatusResponse>('/api/session/status', null);
}

export function connectWithApiKey(apiKey: string): Promise<ConnectSessionResponse> {
  return requestJson<ConnectSessionResponse>('/api/session', null, {
    method: 'POST',
    body: JSON.stringify({ apiKey }),
  });
}

export function connectWithServerKey(): Promise<ConnectSessionResponse> {
  return requestJson<ConnectSessionResponse>('/api/session/server-key', null, {
    method: 'POST',
  });
}

export function disconnectSession(sessionToken: string): Promise<void> {
  return requestJson<void>('/api/session', sessionToken, {
    method: 'DELETE',
  });
}

export async function fetchProfiles(
  sessionToken: string
): Promise<NextDnsProfileSummary[]> {
  const res = await requestJson<{ data?: NextDnsProfileSummary[] }>(
    '/api/nextdns/profiles',
    sessionToken
  );
  return res.data ?? [];
}

export async function fetchProfileDetail(
  sessionToken: string,
  profileId: string
): Promise<NextDnsProfileDetail> {
  const res = await requestJson<{ data: NextDnsProfileDetail }>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}`,
    sessionToken
  );
  return res.data;
}

export async function fetchAnalytics<T, M = unknown>(
  sessionToken: string,
  profileId: string,
  metric: string,
  params: {
    from?: TimeRangeOption;
    device?: string;
    status?: string;
    type?: string;
    limit?: number;
  } = {}
): Promise<{ data: T; meta?: M }> {
  const qs = new URLSearchParams();
  if (params.from) qs.set('from', params.from);
  if (params.device) qs.set('device', params.device);
  if (params.status) qs.set('status', params.status);
  if (params.type) qs.set('type', params.type);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  return requestJson<{ data: T; meta?: M }>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/analytics/${metric}${query ? `?${query}` : ''}`,
    sessionToken
  );
}

export interface ProfileAnalyticsBundle {
  status: StatusMetric[];
  statusSeries: { data: StatusSeriesItem[]; meta?: StatusSeriesMeta };
  reasons: ReasonMetric[];
  topDomains: DomainMetric[];
  blockedDomains: DomainMetric[];
  rootDomains: DomainMetric[];
  devices: DeviceMetric[];
  protocols: ProtocolMetric[];
  encryption: EncryptionMetric[];
  ipVersions: IpVersionMetric[];
  dnssec: DnssecMetric[];
  queryTypes: QueryTypeMetric[];
  blocklists: BlocklistMetric[];
  countries: DestinationCountryMetric[];
  gafam: DestinationGafamMetric[];
}

export async function fetchAllAnalytics(
  sessionToken: string,
  profileId: string,
  from: TimeRangeOption,
  device?: string
): Promise<ProfileAnalyticsBundle> {
  const base = { from, ...(device ? { device } : {}) };

  const safe = async <T>(promise: Promise<{ data: T }>, fallback: T): Promise<T> => {
    try {
      const r = await promise;
      return r.data ?? fallback;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        throw err;
      }
      return fallback;
    }
  };

  const safeSeries = async (): Promise<{ data: StatusSeriesItem[]; meta?: StatusSeriesMeta }> => {
    try {
      const r = await fetchAnalytics<StatusSeriesItem[], StatusSeriesMeta>(
        sessionToken,
        profileId,
        'status;series',
        base
      );
      return { data: r.data ?? [], meta: r.meta };
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        throw err;
      }
      return { data: [] };
    }
  };

  const [
    status,
    statusSeries,
    reasons,
    topDomains,
    blockedDomains,
    rootDomains,
    devices,
    protocols,
    encryption,
    ipVersions,
    dnssec,
    queryTypes,
    blocklists,
    countries,
    gafam,
  ] = await Promise.all([
    safe(fetchAnalytics<StatusMetric[]>(sessionToken, profileId, 'status', base), []),
    safeSeries(),
    safe(fetchAnalytics<ReasonMetric[]>(sessionToken, profileId, 'reasons', { ...base, limit: 12 }), []),
    safe(fetchAnalytics<DomainMetric[]>(sessionToken, profileId, 'domains', { ...base, limit: 20 }), []),
    safe(
      fetchAnalytics<DomainMetric[]>(sessionToken, profileId, 'domains', {
        ...base,
        status: 'blocked',
        limit: 15,
      }),
      []
    ),
    safe(fetchAnalytics<DomainMetric[]>(sessionToken, profileId, 'root-domains', { ...base, limit: 15 }), []),
    safe(fetchAnalytics<DeviceMetric[]>(sessionToken, profileId, 'devices', { from, limit: 20 }), []),
    safe(fetchAnalytics<ProtocolMetric[]>(sessionToken, profileId, 'protocols', base), []),
    safe(fetchAnalytics<EncryptionMetric[]>(sessionToken, profileId, 'encryption', base), []),
    safe(fetchAnalytics<IpVersionMetric[]>(sessionToken, profileId, 'ipVersions', base), []),
    safe(fetchAnalytics<DnssecMetric[]>(sessionToken, profileId, 'dnssec', base), []),
    safe(fetchAnalytics<QueryTypeMetric[]>(sessionToken, profileId, 'types', { ...base, limit: 12 }), []),
    safe(fetchAnalytics<BlocklistMetric[]>(sessionToken, profileId, 'blocklists', { ...base, limit: 12 }), []),
    safe(
      fetchAnalytics<DestinationCountryMetric[]>(sessionToken, profileId, 'destinations', {
        ...base,
        type: 'countries',
        limit: 12,
      }),
      []
    ),
    safe(
      fetchAnalytics<DestinationGafamMetric[]>(sessionToken, profileId, 'destinations', {
        ...base,
        type: 'gafam',
      }),
      []
    ),
  ]);

  return {
    status,
    statusSeries,
    reasons,
    topDomains,
    blockedDomains,
    rootDomains,
    devices,
    protocols,
    encryption,
    ipVersions,
    dnssec,
    queryTypes,
    blocklists,
    countries,
    gafam,
  };
}

export async function fetchLogs(
  sessionToken: string,
  profileId: string,
  params: {
    from?: string;
    status?: string;
    device?: string;
    search?: string;
    limit?: number;
    cursor?: string;
  } = {}
): Promise<{ data: NextDnsLogEntry[]; meta?: { pagination?: { cursor?: string } } }> {
  const qs = new URLSearchParams();
  if (params.from) qs.set('from', params.from);
  if (params.status && params.status !== 'all') qs.set('status', params.status);
  if (params.device) qs.set('device', params.device);
  if (params.search) qs.set('search', params.search);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.cursor) qs.set('cursor', params.cursor);
  const query = qs.toString();

  return requestJson<{ data: NextDnsLogEntry[]; meta?: { pagination?: { cursor?: string } } }>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/logs${query ? `?${query}` : ''}`,
    sessionToken
  );
}

export async function clearProfileLogs(sessionToken: string, profileId: string): Promise<void> {
  return requestJson<void>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/logs`,
    sessionToken,
    { method: 'DELETE' }
  );
}

export async function addToDomainList(
  sessionToken: string,
  profileId: string,
  listType: 'denylist' | 'allowlist',
  domain: string
): Promise<void> {
  await requestJson<void>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/${listType}`,
    sessionToken,
    {
      method: 'POST',
      body: JSON.stringify({ id: domain.trim().toLowerCase(), active: true }),
    }
  );
}

export async function toggleDomainListEntry(
  sessionToken: string,
  profileId: string,
  listType: 'denylist' | 'allowlist',
  domain: string,
  active: boolean
): Promise<void> {
  await requestJson<void>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/${listType}/${encodeURIComponent(domain)}`,
    sessionToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    }
  );
}

export async function removeFromDomainList(
  sessionToken: string,
  profileId: string,
  listType: 'denylist' | 'allowlist',
  domain: string
): Promise<void> {
  await requestJson<void>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/${listType}/${encodeURIComponent(domain)}`,
    sessionToken,
    { method: 'DELETE' }
  );
}

export async function updateSecuritySettings(
  sessionToken: string,
  profileId: string,
  patch: Partial<NextDnsSecuritySettings>
): Promise<void> {
  await requestJson<void>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/security`,
    sessionToken,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
}

export async function updatePrivacySettings(
  sessionToken: string,
  profileId: string,
  patch: { disguisedTrackers?: boolean; allowAffiliate?: boolean }
): Promise<void> {
  await requestJson<void>(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/privacy`,
    sessionToken,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
}

export async function streamProfileLogs(
  sessionToken: string,
  profileId: string,
  options: {
    device?: string;
    status?: string;
    signal: AbortSignal;
    onEntry: (entry: NextDnsLogEntry) => void;
    onError: (msg: string) => void;
  }
): Promise<void> {
  const qs = new URLSearchParams();
  if (options.device) qs.set('device', options.device);
  if (options.status && options.status !== 'all') qs.set('status', options.status);
  const query = qs.toString();

  const res = await fetch(
    `/api/nextdns/profiles/${encodeURIComponent(profileId)}/logs/stream${query ? `?${query}` : ''}`,
    {
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        Accept: 'text/event-stream',
      },
      signal: options.signal,
    }
  );

  if (!res.ok || !res.body) {
    options.onError('Nu s-a putut conecta la fluxul live NextDNS.');
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const rawEvent of events) {
      const lines = rawEvent.split('\n');
      const dataLines = lines
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim());
      if (dataLines.length === 0) continue;
      const payload = dataLines.join('\n');
      try {
        const parsed = JSON.parse(payload) as NextDnsLogEntry;
        if (parsed && parsed.domain) {
          options.onEntry(parsed);
        }
      } catch {
        // Ignore non-JSON keepalive lines
      }
    }
  }
}

export async function fetchAiCatalog(): Promise<KnownAiService[]> {
  const res = await requestJson<{ services: KnownAiService[] }>('/api/ai/catalog', null);
  return res.services ?? [];
}

export async function runAutonomousSetup(
  sessionToken: string,
  payload: {
    scope: 'all' | 'current';
    profileId: string;
    preset: 'echilibrat' | 'fortareata' | 'familie';
    aiServicesPolicy: 'allow-known' | 'neutral' | 'block-all';
    customGoal: string;
    autoApply: boolean;
    termuxTunnelUrl?: string;
  }
): Promise<AiAutonomousSetupResponse> {
  return requestJson<AiAutonomousSetupResponse>('/api/ai/autonomous-setup', sessionToken, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function runAutonomousCycle(
  sessionToken: string,
  profileId: string
): Promise<AiAutonomousCycleResponse> {
  return requestJson<AiAutonomousCycleResponse>('/api/ai/autonomous-cycle', sessionToken, {
    method: 'POST',
    body: JSON.stringify({ profileId }),
  });
}

export async function checkTermuxTunnelStatus(
  url: string
): Promise<TermuxTunnelStatusResponse> {
  return requestJson<TermuxTunnelStatusResponse>(
    `/api/termux/status?url=${encodeURIComponent(url)}`,
    null
  );
}

export async function allowTermuxTunnelInNextDns(
  sessionToken: string,
  payload: {
    url: string;
    scope: 'all' | 'current';
    profileId: string;
  }
): Promise<TermuxAllowlistResponse> {
  return requestJson<TermuxAllowlistResponse>('/api/termux/allowlist', sessionToken, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

