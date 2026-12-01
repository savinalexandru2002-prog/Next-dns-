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

export type DashboardSection = 'overview' | 'domains' | 'devices' | 'logs' | 'rules';
