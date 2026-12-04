export interface NextDnsProfileSummary {
  id: string;
  name: string;
  fingerprint?: string;
}

export interface NextDnsSecuritySettings {
  threatIntelligenceFeeds?: boolean;
  aiThreatDetection?: boolean;
  googleSafeBrowsing?: boolean;
  cryptojacking?: boolean;
  dnsRebinding?: boolean;
  idnHomographs?: boolean;
  typosquatting?: boolean;
  dga?: boolean;
  nrd?: boolean;
  ddns?: boolean;
  parking?: boolean;
  csam?: boolean;
}

export interface NextDnsPrivacySettings {
  blocklists?: Array<{ id: string; name?: string; website?: string; entries?: number }>;
  natives?: Array<{ id: string }>;
  disguisedTrackers?: boolean;
  allowAffiliate?: boolean;
}

export interface NextDnsListEntry {
  id: string;
  active: boolean;
}

export interface NextDnsProfileDetail extends NextDnsProfileSummary {
  security?: NextDnsSecuritySettings;
  privacy?: NextDnsPrivacySettings;
  denylist?: NextDnsListEntry[];
  allowlist?: NextDnsListEntry[];
  settings?: {
    logs?: {
      enabled?: boolean;
      drop?: { ip?: boolean; domain?: boolean };
      retention?: number;
      location?: string;
    };
    blockPage?: { enabled?: boolean };
    performance?: { ecs?: boolean; cacheBoost?: boolean; cnameFlattening?: boolean };
  };
}

export interface StatusMetric {
  status: string;
  queries: number;
}

export interface StatusSeriesItem {
  status: string;
  queries: number[];
}

export interface StatusSeriesMeta {
  pagination?: unknown;
  series?: {
    times?: string[];
    interval?: number;
  };
}

export interface DomainMetric {
  domain: string;
  root?: string;
  queries: number;
  tracker?: string;
}

export interface ReasonMetric {
  id: string;
  name: string;
  queries: number;
}

export interface DeviceMetric {
  id: string;
  name: string;
  model?: string;
  queries: number;
  localIp?: string;
}

export interface ProtocolMetric {
  protocol: string;
  queries: number;
}

export interface EncryptionMetric {
  encrypted: boolean;
  queries: number;
}

export interface IpVersionMetric {
  version: number;
  queries: number;
}

export interface DnssecMetric {
  validated: boolean;
  queries: number;
}

export interface QueryTypeMetric {
  type: string;
  queries: number;
}

export interface BlocklistMetric {
  id: string;
  name: string;
  queries: number;
}

export interface DestinationCountryMetric {
  code: string;
  name: string;
  queries: number;
}

export interface DestinationGafamMetric {
  company: string;
  queries: number;
}

export interface NextDnsLogEntry {
  timestamp: string;
  domain: string;
  root?: string;
  tracker?: string;
  encrypted?: boolean;
  protocol?: string;
  clientIp?: string;
  client?: string;
  device?: {
    id?: string;
    name?: string;
    model?: string;
  };
  status: string;
  reasons?: Array<{ id: string; name: string }>;
}

export type TimeRangeOption = '-1h' | '-24h' | '-7d' | '-30d';

export type DashboardSection = 'overview' | 'domains' | 'devices' | 'logs' | 'rules' | 'ai' | 'zrok';

export interface ZrokShare {
  shareToken?: string;
  token?: string;
  zId?: string;
  envZId?: string;
  shareMode?: string;
  backendMode?: string;
  frontendEndpoint?: string;
  frontendEndpoints?: string[];
  backendProxyEndpoint?: string;
  reserved?: boolean;
  limited?: boolean;
  createdAt?: number;
  updatedAt?: number;
  activity?: Array<{ rx?: number; tx?: number; time?: number }>;
}

export interface ZrokEnvironmentItem {
  environment: {
    zId: string;
    description?: string;
    host?: string;
    address?: string;
    limited?: boolean;
    createdAt?: number;
    updatedAt?: number;
  };
  shares?: ZrokShare[];
  limited?: boolean;
}

export interface ZrokOverview {
  accountLimited?: boolean;
  environments?: ZrokEnvironmentItem[];
}

export interface ZrokMetricsSample {
  rx?: number;
  tx?: number;
  timestamp?: number;
}

export interface ZrokMetricsResponse {
  scope?: string;
  id?: string;
  period?: number;
  samples?: ZrokMetricsSample[];
}

export interface KnownAiService {
  id: string;
  name: string;
  domains: string[];
}

export interface AiAgentReport {
  agentName: string;
  role: string;
  findings: string;
  actionsSummary: string;
}

export interface AiExecutionStepResult {
  profileId: string;
  profileName: string;
  area: string;
  detail: string;
  applied: boolean;
  error?: string;
}

export interface AiAutonomousSetupResponse {
  timestamp: string;
  autoApplied: boolean;
  plan: {
    overallStrategy: string;
    agentReports: AiAgentReport[];
    profilePlans: Array<{
      profileId: string;
      profileName: string;
      summary: string;
      blocklistsToAdd: string[];
      nativesToAdd: string[];
      denylistToAdd: string[];
      allowlistToAdd: string[];
    }>;
  };
  executionResults: AiExecutionStepResult[];
}

export interface AiAutonomousCycleResponse {
  timestamp: string;
  verdict: string;
  blockedDomains: Array<{ domain: string; reason: string; applied: boolean }>;
}

export interface TermuxTunnelStatusResponse {
  online: boolean;
  httpStatus: number;
  statusText?: string;
  latencyMs?: number;
  url: string;
  host?: string;
  error?: string;
}

export interface TermuxAllowlistResponse {
  domains: string[];
  targetsCount: number;
  results: Array<{
    profileId: string;
    profileName: string;
    domain: string;
    success: boolean;
  }>;
}

export interface ZrokCleanupResult {
  keptShares: Array<{
    envZId: string;
    shareToken: string;
    endpoint?: string;
    description?: string;
  }>;
  removedShares: Array<{
    envZId: string;
    shareToken: string;
    endpoint?: string;
    reason: string;
    success: boolean;
  }>;
  disabledEnvironments: Array<{
    zId: string;
    description?: string;
    success: boolean;
  }>;
}
