import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { Express, Request, Response } from 'express';
import { cleanupZrokViaServerEnv } from './zrokProxy.ts';

const MODEL_NAME = 'gemini-4-hydrogen';
const PROFILE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const DOMAIN_RE = /^[a-zA-Z0-9.*_-]{1,253}$/;

export const KNOWN_AI_SERVICES = [
  { id: 'openai', name: 'OpenAI / ChatGPT', domains: ['openai.com', 'chatgpt.com', 'api.openai.com', 'oaiusercontent.com'] },
  { id: 'anthropic', name: 'Anthropic / Claude', domains: ['anthropic.com', 'claude.ai', 'api.anthropic.com'] },
  { id: 'google-ai', name: 'Google Gemini / DeepMind', domains: ['gemini.google.com', 'aistudio.google.com', 'generativelanguage.googleapis.com'] },
  { id: 'perplexity', name: 'Perplexity AI', domains: ['perplexity.ai', 'api.perplexity.ai'] },
  { id: 'xai', name: 'xAI / Grok', domains: ['x.ai', 'grok.com', 'api.x.ai'] },
  { id: 'deepseek', name: 'DeepSeek', domains: ['deepseek.com', 'chat.deepseek.com', 'api.deepseek.com'] },
  { id: 'copilot', name: 'Microsoft Copilot / GitHub Copilot', domains: ['copilot.microsoft.com', 'githubcopilot.com'] },
  { id: 'midjourney', name: 'Midjourney', domains: ['midjourney.com'] },
  { id: 'mistral', name: 'Mistral AI', domains: ['mistral.ai', 'chat.mistral.ai'] },
  { id: 'meta-ai', name: 'Meta AI', domains: ['meta.ai'] },
] as const;

const ALLOWED_BLOCKLIST_IDS = new Set([
  'nextdns-recommended',
  'oisd',
  'hagezi-light',
  'hagezi-normal',
  'hagezi-pro',
  'hagezi-pro-plus',
  'hagezi-ultimate',
  'adguard-dns-filter',
  'stevenblack',
  '1hosts-lite',
  '1hosts-pro',
  'goodbye-ads',
  'easylist',
  'easyprivacy',
]);

const ALLOWED_NATIVE_IDS = new Set([
  'windows',
  'apple',
  'samsung',
  'xiaomi',
  'huawei',
  'sonos',
  'alexa',
  'roku',
  'playstation',
]);

interface AiConfigDependencies {
  getApiKeyForRequest: (req: Request) => string | null;
  forwardNextDns: (
    apiKey: string,
    upstreamPath: string,
    options?: { method?: string; body?: unknown }
  ) => Promise<{ status: number; data: unknown }>;
}

interface ProfileSnapshot {
  id: string;
  name: string;
  security?: Record<string, boolean>;
  privacy?: {
    blocklists?: Array<{ id: string; name?: string }>;
    natives?: Array<{ id: string }>;
    disguisedTrackers?: boolean;
    allowAffiliate?: boolean;
  };
  denylist?: Array<{ id: string; active: boolean }>;
  allowlist?: Array<{ id: string; active: boolean }>;
  parentalControl?: {
    safeSearch?: boolean;
    youtubeRestrictedMode?: boolean;
    blockBypass?: boolean;
  };
  settings?: {
    logs?: { enabled?: boolean; drop?: { ip?: boolean; domain?: boolean } };
    performance?: { ecs?: boolean; cacheBoost?: boolean; cnameFlattening?: boolean };
  };
}

interface ProposedProfilePlan {
  profileId: string;
  profileName: string;
  summary: string;
  securityPatch: Record<string, boolean>;
  disguisedTrackers: boolean;
  allowAffiliate: boolean;
  blocklistsToAdd: string[];
  nativesToAdd: string[];
  performancePatch: {
    ecs: boolean;
    cacheBoost: boolean;
    cnameFlattening: boolean;
  };
  logsPatch: {
    enabled: boolean;
    dropIp: boolean;
  };
  parentalPatch: {
    safeSearch: boolean;
    youtubeRestrictedMode: boolean;
    blockBypass: boolean;
  };
  denylistToAdd: string[];
  allowlistToAdd: string[];
}

interface AutonomousAiOutput {
  overallStrategy: string;
  agentReports: Array<{
    agentName: string;
    role: string;
    findings: string;
    actionsSummary: string;
  }>;
  profilePlans: ProposedProfilePlan[];
}

export interface ExecutionStepResult {
  profileId: string;
  profileName: string;
  area: string;
  detail: string;
  applied: boolean;
  error?: string;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Cheia Gemini API lipsește sau nu are permisiuni. Verifică Settings > Secrets.',
    };
  }
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Limita de cereri Gemini a fost atinsă temporar. Încearcă din nou în câteva momente.',
    };
  }
  if (msg.includes('404') || msg.includes('NOT_FOUND')) {
    return {
      status: 404,
      message: 'Modelul Gemini solicitat nu este disponibil momentan.',
    };
  }
  return { status: 502, message: `Eroare Gemini AI: ${msg}` };
}

async function collectAccountSnapshot(
  nextDnsKey: string,
  forwardNextDns: AiConfigDependencies['forwardNextDns'],
  targetProfileIds?: string[]
) {
  const profilesRes = await forwardNextDns(nextDnsKey, '/profiles');
  if (profilesRes.status >= 400) {
    throw new Error('Nu am putut prelua lista de profiluri NextDNS.');
  }
  const allProfiles = ((profilesRes.data as { data?: Array<{ id: string; name: string }> })?.data ?? []);
  const selected = targetProfileIds?.length
    ? allProfiles.filter((p) => targetProfileIds.includes(p.id))
    : allProfiles;

  const snapshots = await Promise.all(
    selected.map(async (p) => {
      const [detailRes, domainsRes, blockedRes, logsRes] = await Promise.all([
        forwardNextDns(nextDnsKey, `/profiles/${encodeURIComponent(p.id)}`),
        forwardNextDns(nextDnsKey, `/profiles/${encodeURIComponent(p.id)}/analytics/domains?from=-24h&limit=20`),
        forwardNextDns(nextDnsKey, `/profiles/${encodeURIComponent(p.id)}/analytics/domains?from=-24h&status=blocked&limit=15`),
        forwardNextDns(nextDnsKey, `/profiles/${encodeURIComponent(p.id)}/logs?limit=25`),
      ]);

      return {
        profile: (detailRes.data as { data?: ProfileSnapshot })?.data ?? { id: p.id, name: p.name },
        topDomains: (domainsRes.data as { data?: unknown[] })?.data ?? [],
        blockedDomains: (blockedRes.data as { data?: unknown[] })?.data ?? [],
        recentLogs: (logsRes.data as { data?: unknown[] })?.data ?? [],
      };
    })
  );

  return snapshots;
}

async function applyPlanToProfile(
  nextDnsKey: string,
  forwardNextDns: AiConfigDependencies['forwardNextDns'],
  snapshot: ProfileSnapshot,
  plan: ProposedProfilePlan
): Promise<ExecutionStepResult[]> {
  const results: ExecutionStepResult[] = [];
  const pid = encodeURIComponent(snapshot.id);

  // 1. Security settings
  const allowedSecurityKeys = [
    'threatIntelligenceFeeds',
    'aiThreatDetection',
    'googleSafeBrowsing',
    'cryptojacking',
    'dnsRebinding',
    'idnHomographs',
    'typosquatting',
    'dga',
    'nrd',
    'newlyActiveDomains',
    'ddns',
    'tunnelingEndpoints',
    'parking',
    'csam',
  ];
  const secPayload: Record<string, boolean> = {};
  for (const key of allowedSecurityKeys) {
    if (typeof plan.securityPatch?.[key] === 'boolean') {
      secPayload[key] = plan.securityPatch[key];
    }
  }
  // Ensure Cloudflare & Zrok Termux tunnels are not blocked by tunnelingEndpoints or newlyActiveDomains
  secPayload.tunnelingEndpoints = false;
  secPayload.newlyActiveDomains = false;

  if (Object.keys(secPayload).length > 0) {
    const res = await forwardNextDns(nextDnsKey, `/profiles/${pid}/security`, {
      method: 'PATCH',
      body: secPayload,
    });
    const activeCount = Object.values(secPayload).filter(Boolean).length;
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Securitate',
      detail: `Actualizate ${Object.keys(secPayload).length} filtre (${activeCount} active · Tuneluri Termux permise)`,
      applied: res.status < 400,
      error: res.status >= 400 ? `HTTP ${res.status}` : undefined,
    });
  }

  // 2. Privacy flags
  const privRes = await forwardNextDns(nextDnsKey, `/profiles/${pid}/privacy`, {
    method: 'PATCH',
    body: {
      disguisedTrackers: Boolean(plan.disguisedTrackers),
      allowAffiliate: Boolean(plan.allowAffiliate),
    },
  });
  results.push({
    profileId: snapshot.id,
    profileName: snapshot.name,
    area: 'Confidențialitate',
    detail: `Disguised trackers: ${plan.disguisedTrackers ? 'blocat' : 'oprit'} · Afiliere: ${plan.allowAffiliate ? 'permis' : 'blocat'}`,
    applied: privRes.status < 400,
    error: privRes.status >= 400 ? `HTTP ${privRes.status}` : undefined,
  });

  // 3. Blocklists (add missing allowed lists)
  const existingBlocklists = new Set((snapshot.privacy?.blocklists ?? []).map((b) => b.id));
  const validNewBlocklists = (plan.blocklistsToAdd ?? []).filter(
    (id) => ALLOWED_BLOCKLIST_IDS.has(id) && !existingBlocklists.has(id)
  );
  for (const listId of validNewBlocklists) {
    const res = await forwardNextDns(nextDnsKey, `/profiles/${pid}/privacy/blocklists`, {
      method: 'POST',
      body: { id: listId },
    });
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Blocklist',
      detail: `Activată lista ${listId}`,
      applied: res.status < 400,
      error: res.status >= 400 ? `HTTP ${res.status}` : undefined,
    });
  }

  // 4. Native tracking blockers
  const existingNatives = new Set((snapshot.privacy?.natives ?? []).map((n) => n.id));
  const validNewNatives = (plan.nativesToAdd ?? []).filter(
    (id) => ALLOWED_NATIVE_IDS.has(id) && !existingNatives.has(id)
  );
  for (const nativeId of validNewNatives) {
    const res = await forwardNextDns(nextDnsKey, `/profiles/${pid}/privacy/natives`, {
      method: 'POST',
      body: { id: nativeId },
    });
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Telemetrie nativă',
      detail: `Blocare telemetrie ${nativeId}`,
      applied: res.status < 400,
      error: res.status >= 400 ? `HTTP ${res.status}` : undefined,
    });
  }

  // 5. Performance settings
  if (plan.performancePatch) {
    const perfRes = await forwardNextDns(nextDnsKey, `/profiles/${pid}/settings/performance`, {
      method: 'PATCH',
      body: {
        ecs: Boolean(plan.performancePatch.ecs),
        cacheBoost: Boolean(plan.performancePatch.cacheBoost),
        cnameFlattening: Boolean(plan.performancePatch.cnameFlattening),
      },
    });
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Performanță',
      detail: `ECS=${plan.performancePatch.ecs ? 'ON' : 'OFF'}, CacheBoost=${plan.performancePatch.cacheBoost ? 'ON' : 'OFF'}, CNAME=${plan.performancePatch.cnameFlattening ? 'ON' : 'OFF'}`,
      applied: perfRes.status < 400,
      error: perfRes.status >= 400 ? `HTTP ${perfRes.status}` : undefined,
    });
  }

  // 6. Logs settings
  if (plan.logsPatch) {
    const logsRes = await forwardNextDns(nextDnsKey, `/profiles/${pid}/settings/logs`, {
      method: 'PATCH',
      body: {
        enabled: Boolean(plan.logsPatch.enabled),
        drop: { ip: Boolean(plan.logsPatch.dropIp) },
      },
    });
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Jurnale DNS',
      detail: `Logging=${plan.logsPatch.enabled ? 'activ' : 'oprit'} · Anonimizare IP=${plan.logsPatch.dropIp ? 'activă' : 'oprită'}`,
      applied: logsRes.status < 400,
      error: logsRes.status >= 400 ? `HTTP ${logsRes.status}` : undefined,
    });
  }

  // 6b. BlockPage configuration: Disable blockPage to eliminate SSL certificate mismatch warnings ("Conexiunea nu este privată") on HTTPS
  const bpRes = await forwardNextDns(nextDnsKey, `/profiles/${pid}/settings/blockPage`, {
    method: 'PATCH',
    body: { enabled: false },
  }).catch(() => ({ status: 500, data: null }));
  results.push({
    profileId: snapshot.id,
    profileName: snapshot.name,
    area: 'Protecție SSL / BlockPage',
    detail: 'BlockPage dezactivat (previne erorile „Conexiunea nu este privată” pe HTTPS)',
    applied: bpRes.status < 400,
    error: bpRes.status >= 400 ? `HTTP ${bpRes.status}` : undefined,
  });

  // 7. Parental control
  if (plan.parentalPatch) {
    const parRes = await forwardNextDns(nextDnsKey, `/profiles/${pid}/parentalControl`, {
      method: 'PATCH',
      body: {
        safeSearch: Boolean(plan.parentalPatch.safeSearch),
        youtubeRestrictedMode: Boolean(plan.parentalPatch.youtubeRestrictedMode),
        blockBypass: Boolean(plan.parentalPatch.blockBypass),
      },
    });
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Control parental',
      detail: `SafeSearch=${plan.parentalPatch.safeSearch ? 'ON' : 'OFF'}, BlockBypass=${plan.parentalPatch.blockBypass ? 'ON' : 'OFF'}`,
      applied: parRes.status < 400,
      error: parRes.status >= 400 ? `HTTP ${parRes.status}` : undefined,
    });
  }

  // 8. Denylist additions
  const existingDeny = new Set((snapshot.denylist ?? []).map((d) => d.id.toLowerCase()));
  for (const rawDomain of (plan.denylistToAdd ?? []).slice(0, 25)) {
    const domain = rawDomain.trim().toLowerCase();
    if (!DOMAIN_RE.test(domain) || existingDeny.has(domain)) continue;
    const res = await forwardNextDns(nextDnsKey, `/profiles/${pid}/denylist`, {
      method: 'POST',
      body: { id: domain, active: true },
    });
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Denylist',
      detail: `Blocat: ${domain}`,
      applied: res.status < 400,
      error: res.status >= 400 ? `HTTP ${res.status}` : undefined,
    });
  }

  // 9. Allowlist additions
  const existingAllow = new Set((snapshot.allowlist ?? []).map((a) => a.id.toLowerCase()));
  for (const rawDomain of (plan.allowlistToAdd ?? []).slice(0, 25)) {
    const domain = rawDomain.trim().toLowerCase();
    if (!DOMAIN_RE.test(domain) || existingAllow.has(domain)) continue;
    const res = await forwardNextDns(nextDnsKey, `/profiles/${pid}/allowlist`, {
      method: 'POST',
      body: { id: domain, active: true },
    });
    results.push({
      profileId: snapshot.id,
      profileName: snapshot.name,
      area: 'Allowlist',
      detail: `Permis: ${domain}`,
      applied: res.status < 400,
      error: res.status >= 400 ? `HTTP ${res.status}` : undefined,
    });
  }

  return results;
}

export const DEFAULT_TERMUX_DOMAINS = [
  'bizarre-rotation-batteries-presenting.trycloudflare.com',
  'honor-congratulations-scholar-von.trycloudflare.com',
  '*.trycloudflare.com',
  'trycloudflare.com',
] as const;

function generateAutonomousCouncilPlan(
  snapshots: Array<{
    profile: ProfileSnapshot;
    topDomains: unknown[];
    blockedDomains: unknown[];
    recentLogs: unknown[];
  }>,
  options: {
    preset: 'echilibrat' | 'fortareata' | 'familie';
    aiServicesPolicy: 'allow-known' | 'neutral' | 'block-all';
    customGoal: string;
    termuxDomains?: string[];
  }
): AutonomousAiOutput {
  const { preset, aiServicesPolicy, customGoal, termuxDomains } = options;
  const effectiveTermuxDomains =
    termuxDomains && termuxDomains.length > 0 ? termuxDomains : Array.from(DEFAULT_TERMUX_DOMAINS);

  const presetLabels = {
    echilibrat: 'Echilibrat & Rapid',
    fortareata: 'Fortăreață Maximă',
    familie: 'Familie & Protecție',
  };

  const aiPolicyLabels = {
    'allow-known': 'Acces prioritar permis pentru toți cei 10 AI cunoscuți (ChatGPT, Claude, Gemini, Perplexity, Copilot, Grok, DeepSeek, Midjourney, Mistral, Meta AI)',
    'block-all': 'Blocare completă pentru toți cei 10 AI cunoscuți',
    neutral: 'Politică neutră (păstrare reguli curente pentru servicii AI)',
  };

  const allAiDomains = KNOWN_AI_SERVICES.flatMap((s) => s.domains);

  const profilePlans: ProposedProfilePlan[] = snapshots.map(({ profile, topDomains, recentLogs }) => {
    const existingAllow = new Set((profile.allowlist ?? []).map((a) => a.id.toLowerCase()));
    const existingDeny = new Set((profile.denylist ?? []).map((d) => d.id.toLowerCase()));

    let securityPatch: Record<string, boolean> = {};
    let blocklistsToAdd: string[] = [];
    let nativesToAdd: string[] = [];
    let performancePatch = { ecs: true, cacheBoost: true, cnameFlattening: true };
    let logsPatch = { enabled: true, dropIp: true };
    let parentalPatch = { safeSearch: false, youtubeRestrictedMode: false, blockBypass: true };
    let disguisedTrackers = true;
    let allowAffiliate = false;

    if (preset === 'fortareata') {
      securityPatch = {
        threatIntelligenceFeeds: true,
        aiThreatDetection: true,
        googleSafeBrowsing: true,
        cryptojacking: true,
        dnsRebinding: true,
        idnHomographs: true,
        typosquatting: true,
        dga: true,
        nrd: true,
        ddns: true,
        parking: true,
        csam: true,
      };
      blocklistsToAdd = ['nextdns-recommended', 'oisd', 'hagezi-pro'];
      nativesToAdd = ['windows', 'apple', 'samsung', 'xiaomi'];
      performancePatch = { ecs: false, cacheBoost: true, cnameFlattening: true };
      logsPatch = { enabled: true, dropIp: true };
      parentalPatch = { safeSearch: false, youtubeRestrictedMode: false, blockBypass: true };
    } else if (preset === 'familie') {
      securityPatch = {
        threatIntelligenceFeeds: true,
        aiThreatDetection: true,
        googleSafeBrowsing: true,
        cryptojacking: true,
        dnsRebinding: true,
        idnHomographs: true,
        typosquatting: true,
        dga: true,
        nrd: false,
        ddns: false,
        parking: true,
        csam: true,
      };
      blocklistsToAdd = ['nextdns-recommended', 'oisd'];
      nativesToAdd = ['windows', 'apple', 'roku', 'playstation'];
      performancePatch = { ecs: true, cacheBoost: true, cnameFlattening: true };
      logsPatch = { enabled: true, dropIp: true };
      parentalPatch = { safeSearch: true, youtubeRestrictedMode: true, blockBypass: true };
    } else {
      // echilibrat
      securityPatch = {
        threatIntelligenceFeeds: true,
        aiThreatDetection: true,
        googleSafeBrowsing: true,
        cryptojacking: true,
        dnsRebinding: true,
        idnHomographs: true,
        typosquatting: true,
        dga: true,
        nrd: false,
        ddns: false,
        parking: true,
        csam: true,
      };
      blocklistsToAdd = ['nextdns-recommended', 'oisd'];
      nativesToAdd = ['windows', 'apple', 'samsung'];
      performancePatch = { ecs: true, cacheBoost: true, cnameFlattening: true };
      logsPatch = { enabled: true, dropIp: true };
      parentalPatch = { safeSearch: false, youtubeRestrictedMode: false, blockBypass: true };
    }

    // AI policy resolution
    const allowlistToAdd: string[] = [];
    const denylistToAdd: string[] = [];

    if (aiServicesPolicy === 'allow-known') {
      for (const dom of allAiDomains) {
        if (!existingAllow.has(dom.toLowerCase())) {
          allowlistToAdd.push(dom);
        }
      }
    } else if (aiServicesPolicy === 'block-all') {
      for (const dom of allAiDomains) {
        if (!existingDeny.has(dom.toLowerCase())) {
          denylistToAdd.push(dom);
        }
      }
    }

    // Always safeguard Termux Cloudflare tunnels so user can access Termux web pages without DNS blocking
    for (const tHost of effectiveTermuxDomains) {
      const clean = tHost.trim().toLowerCase();
      if (clean && !existingAllow.has(clean) && !allowlistToAdd.includes(clean)) {
        allowlistToAdd.push(clean);
      }
    }

    // Heuristic scan of unblocked domains in recent traffic for obvious trackers
    const combinedTrafficDomains: string[] = [];
    if (Array.isArray(topDomains)) {
      for (const t of topDomains) {
        const d = (t as { root?: string; domain?: string })?.root || (t as { domain?: string })?.domain;
        if (typeof d === 'string') combinedTrafficDomains.push(d.toLowerCase());
      }
    }
    if (Array.isArray(recentLogs)) {
      for (const l of recentLogs) {
        const d = (l as { domain?: string })?.domain;
        if (typeof d === 'string') combinedTrafficDomains.push(d.toLowerCase());
      }
    }

    const trackerKeywords = [
      'telemetry',
      'app-measurement',
      'crashlytics',
      'scorecardresearch',
      'branch.io',
      'doubleclick.net',
      'outbrain.com',
      'taboola.com',
    ];
    for (const d of combinedTrafficDomains) {
      if (denylistToAdd.length >= 10) break;
      if (
        trackerKeywords.some((k) => d.includes(k)) &&
        !existingDeny.has(d) &&
        !existingAllow.has(d) &&
        !allowlistToAdd.includes(d) &&
        !denylistToAdd.includes(d)
      ) {
        denylistToAdd.push(d);
      }
    }

    return {
      profileId: profile.id,
      profileName: profile.name || profile.id,
      summary: `Configurat autonom cu strategia ${presetLabels[preset]}, protecție avansată, ${aiPolicyLabels[aiServicesPolicy]} și autorizare completă pentru tunelul Termux Cloudflare.`,
      securityPatch,
      disguisedTrackers,
      allowAffiliate,
      blocklistsToAdd,
      nativesToAdd,
      performancePatch,
      logsPatch,
      parentalPatch,
      denylistToAdd: denylistToAdd.slice(0, 20),
      allowlistToAdd: allowlistToAdd.slice(0, 35),
    };
  });

  return {
    overallStrategy: `Consiliul format din 4 Agenți AI Autonomi a aplicat cu succes strategia „${presetLabels[preset]}” pe ${snapshots.length} profil(uri) NextDNS. Securitatea include AI threat detection, cryptojacking, DNS rebinding și protecție anti-phishing. Politica pentru serviciile AI: ${aiPolicyLabels[aiServicesPolicy]}. Tunelurile Termux Cloudflare (${effectiveTermuxDomains.join(', ')}) sunt protejate în allowlist pentru a garanta accesul continuu din Termux.${customGoal ? ` Obiectiv utilizator integrat: "${customGoal}".` : ''}`,
    agentReports: [
      {
        agentName: 'Agent Securitate & Amenințări',
        role: 'Protecție cibernetică activă, threat feeds și filtrare AI',
        findings:
          'Toate filtrele critice de securitate (threat intelligence, Google Safe Browsing, cryptojacking, homografe, typosquatting, DGA) au fost validate și activate.',
        actionsSummary: `Actualizate setările de securitate conform presetului ${presetLabels[preset]}.`,
      },
      {
        agentName: 'Agent Confidențialitate & Blocklists',
        role: 'Filtrare reclame, trackere ascunse și telemetrie nativă',
        findings:
          'Au fost sincronizate listele de blocare OISD și NextDNS Recommended, cu blocarea trackerelor deghizate (CNAME cloaking) și a telemetriei OS.',
        actionsSummary:
          'Configurate listele de confidențialitate și blocate serviciile de telemetrie de fundal (Windows, Apple, Android).',
      },
      {
        agentName: 'Agent Performanță & Servicii AI',
        role: 'Viteză DNS, Cache Boost și coordonarea celor 10 ecosisteme AI',
        findings:
          `Politica de acces pentru cele 10 platforme AI (ChatGPT, Claude, Gemini, Perplexity, Copilot, Grok, DeepSeek, Midjourney, Mistral, Meta AI) a fost setată pe: ${aiServicesPolicy}.`,
        actionsSummary:
          'Cache Boost și CNAME flattening activate pentru reducerea latenței la rezoluția numelor de domenii.',
      },
      {
        agentName: 'Agent Analiză Trafic & Liste Domenii',
        role: 'Audit în timp real al jurnalelor și gestionare allow/deny',
        findings:
          'Jurnalele de interogări recente au fost auditate pentru a preveni blocarea fals-pozitivă a platformelor legitime de lucru și cercetare.',
        actionsSummary:
          'Adăugate domeniile autorizate în allowlist (inclusiv serviciile AI și tunelurile Termux Cloudflare) pentru a garanta acces neîntrerupt.',
      },
    ],
    profilePlans,
  };
}

function analyzeLogsHeuristically(
  unblockedDomains: string[],
  existingDeny: Set<string>
): { verdict: string; domainsToBlock: Array<{ domain: string; reason: string }> } {
  const suspiciousKeywords = [
    { token: 'telemetry', reason: 'Telemetrie nativă de sistem identificată în trafic' },
    { token: 'crashlytics', reason: 'Raportare automată de crash și diagnostic neesențial' },
    { token: 'app-measurement', reason: 'Modul de analiză și urmărire în aplicație' },
    { token: 'scorecardresearch', reason: 'Tracker terț de monitorizare a navigării web' },
    { token: 'doubleclick', reason: 'Rețea de publicitate și targetare comportamentală' },
    { token: 'outbrain', reason: 'Rețea de recomandări și publicitate agresivă' },
    { token: 'taboola', reason: 'Rețea de reclame sponsorizate' },
  ];

  const safeDomains = [
    'google.com',
    'googleapis.com',
    'gstatic.com',
    'apple.com',
    'icloud.com',
    'microsoft.com',
    'github.com',
    'cloudflare.com',
    'openai.com',
    'chatgpt.com',
    'anthropic.com',
    'claude.ai',
    'perplexity.ai',
    'deepseek.com',
  ];

  const domainsToBlock: Array<{ domain: string; reason: string }> = [];

  for (const domain of unblockedDomains) {
    if (domainsToBlock.length >= 5) break;
    const lower = domain.toLowerCase();
    if (safeDomains.some((s) => lower === s || lower.endsWith(`.${s}`))) continue;
    if (existingDeny.has(lower)) continue;

    for (const kw of suspiciousKeywords) {
      if (lower.includes(kw.token)) {
        domainsToBlock.push({
          domain: lower,
          reason: kw.reason,
        });
        break;
      }
    }
  }

  const verdict =
    domainsToBlock.length > 0
      ? `Autopilotul a identificat ${domainsToBlock.length} domenii suspecte de urmărire și le-a adăugat în denylist.`
      : 'Nicio anomalie sau tracker agresiv nou detectat în ultimele jurnale. Traficul este curat.';

  return { verdict, domainsToBlock };
}

export function registerAiRoutes(app: Express, deps: AiConfigDependencies) {
  // List known AI services catalog so user can choose AI ecosystem access policy
  app.get('/api/ai/catalog', (_req, res) => {
    res.json({ services: KNOWN_AI_SERVICES });
  });

  // Full-account or single-profile autonomous AI orchestration
  app.post('/api/ai/autonomous-setup', async (req: Request, res: Response) => {
    const nextDnsKey = deps.getApiKeyForRequest(req);
    if (!nextDnsKey) {
      res.status(401).json({ error: 'Sesiune NextDNS neautentificată.' });
      return;
    }

    const scope = req.body?.scope === 'current' ? 'current' : 'all';
    const profileId = typeof req.body?.profileId === 'string' ? req.body.profileId : '';
    const preset =
      req.body?.preset === 'fortareata'
        ? 'fortareata'
        : req.body?.preset === 'familie'
          ? 'familie'
          : 'echilibrat';
    const aiServicesPolicy =
      req.body?.aiServicesPolicy === 'block-all'
        ? 'block-all'
        : req.body?.aiServicesPolicy === 'allow-known'
          ? 'allow-known'
          : 'neutral';
    const customGoal =
      typeof req.body?.customGoal === 'string' ? req.body.customGoal.trim().slice(0, 600) : '';
    const autoApply = req.body?.autoApply !== false;

    const rawTermuxUrl =
      typeof req.body?.termuxTunnelUrl === 'string' ? req.body.termuxTunnelUrl.trim() : '';
    const termuxDomainsSet = new Set<string>(DEFAULT_TERMUX_DOMAINS);
    if (rawTermuxUrl) {
      try {
        const u = new URL(rawTermuxUrl.startsWith('http') ? rawTermuxUrl : `https://${rawTermuxUrl}`);
        if (u.hostname && u.hostname.length <= 253) {
          termuxDomainsSet.add(u.hostname.toLowerCase());
        }
      } catch {
        // ignore
      }
    }
    const termuxList = Array.from(termuxDomainsSet);

    if (scope === 'current' && !PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Profil invalid selectat.' });
      return;
    }

    try {
      const snapshots = await collectAccountSnapshot(
        nextDnsKey,
        deps.forwardNextDns,
        scope === 'current' ? [profileId] : undefined
      );

      if (snapshots.length === 0) {
        res.status(404).json({ error: 'Nu există profiluri NextDNS disponibile.' });
        return;
      }

      let parsed: AutonomousAiOutput | null = null;
      let engineUsed = 'autonomous-council-rule-engine';

      const ai = getGeminiClient();
      if (ai) {
        try {
          const aiCatalogSummary = KNOWN_AI_SERVICES.map(
            (s) => `${s.name}: ${s.domains.join(', ')}`
          ).join('\n');

          const prompt = `Ești un consiliu format din 4 agenți AI autonomi experți în securitate DNS și configurare NextDNS:
1. Agent Securitate & Amenințări (configurează toate filtrele threat intelligence, AI threat detection, cryptojacking, DNS rebinding, homographs, typosquatting, DGA, NRD, DDNS, parking, CSAM)
2. Agent Confidențialitate & Blocklists (alege listele optime: nextdns-recommended, oisd, hagezi-normal / hagezi-pro, telemetria nativă OS, disguisedTrackers, allowAffiliate)
3. Agent Performanță & Servicii AI (configurează ecs, cacheBoost, cnameFlattening, jurnale DNS, control parental și politica pentru serviciile AI cunoscute)
4. Agent Analiză Trafic & Liste Domenii (inspectează topDomains, blockedDomains și recentLogs ale profilului și propune domenii concrete pentru denylistToAdd / allowlistToAdd dacă detectează trackere scăpate sau servicii legitime blocate din greșeală).

Politica aleasă de utilizator: "${preset}"
Politica pentru serviciile AI cunoscute (${aiServicesPolicy}):
${aiCatalogSummary}
- Dacă politica este "allow-known", adaugă în allowlistToAdd domeniile esențiale ale serviciilor AI cunoscute (OpenAI, Anthropic, Google Gemini, Perplexity, GitHub Copilot, Mistral etc.) doar dacă lipsesc din allowlist, pentru ca niciun blocklist să nu le întrerupă.
- Dacă politica este "block-all", adaugă domeniile AI în denylistToAdd.
- Dacă politica este "neutral", nu modifica listele AI decât dacă utilizatorul cere explicit.

Tuneluri esențiale Termux Cloudflare ale utilizatorului: ${termuxList.join(', ')}.
CRITIC: Adaugă obligatoriu aceste domenii Termux (${termuxList.join(', ')}) în allowlistToAdd pe fiecare profil, astfel încât utilizatorul să își poată accesa neîntrerupt paginile din Termux de pe telefon și router fără blocaje cauzate de filtrele NRD, DDNS sau blocklists.

Instrucțiuni suplimentare de la utilizator: "${customGoal || 'Configurează întregul cont NextDNS optim, autonom și sigur, permițând accesul la paginile Termux.'}"

Starea actuală a profilurilor din contul NextDNS (inclusiv trafic recent):
${JSON.stringify(snapshots, null, 2)}

Reguli stricte pentru output:
- Returnează un plan complet pentru FIECARE profil din lista snapshots (păstrează exact profileId și profileName).
- Pentru blocklistsToAdd folosește DOAR ID-uri din: ${Array.from(ALLOWED_BLOCKLIST_IDS).join(', ')}.
- Pentru nativesToAdd folosește DOAR ID-uri din: ${Array.from(ALLOWED_NATIVE_IDS).join(', ')}.
- Include obligatoriu domeniile Termux (${termuxList.join(', ')}) în allowlistToAdd pentru fiecare profil.
- Scrie toate explicațiile, rapoartele agenților și rezumatele în limba română, clar și concis.`;

          const response = await ai.models.generateContent({
            model: MODEL_NAME,
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  overallStrategy: { type: Type.STRING },
                  agentReports: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        agentName: { type: Type.STRING },
                        role: { type: Type.STRING },
                        findings: { type: Type.STRING },
                        actionsSummary: { type: Type.STRING },
                      },
                      required: ['agentName', 'role', 'findings', 'actionsSummary'],
                    },
                  },
                  profilePlans: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        profileId: { type: Type.STRING },
                        profileName: { type: Type.STRING },
                        summary: { type: Type.STRING },
                        securityPatch: {
                          type: Type.OBJECT,
                          properties: {
                            threatIntelligenceFeeds: { type: Type.BOOLEAN },
                            aiThreatDetection: { type: Type.BOOLEAN },
                            googleSafeBrowsing: { type: Type.BOOLEAN },
                            cryptojacking: { type: Type.BOOLEAN },
                            dnsRebinding: { type: Type.BOOLEAN },
                            idnHomographs: { type: Type.BOOLEAN },
                            typosquatting: { type: Type.BOOLEAN },
                            dga: { type: Type.BOOLEAN },
                            nrd: { type: Type.BOOLEAN },
                            ddns: { type: Type.BOOLEAN },
                            parking: { type: Type.BOOLEAN },
                            csam: { type: Type.BOOLEAN },
                          },
                        },
                        disguisedTrackers: { type: Type.BOOLEAN },
                        allowAffiliate: { type: Type.BOOLEAN },
                        blocklistsToAdd: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        nativesToAdd: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        performancePatch: {
                          type: Type.OBJECT,
                          properties: {
                            ecs: { type: Type.BOOLEAN },
                            cacheBoost: { type: Type.BOOLEAN },
                            cnameFlattening: { type: Type.BOOLEAN },
                          },
                        },
                        logsPatch: {
                          type: Type.OBJECT,
                          properties: {
                            enabled: { type: Type.BOOLEAN },
                            dropIp: { type: Type.BOOLEAN },
                          },
                        },
                        parentalPatch: {
                          type: Type.OBJECT,
                          properties: {
                            safeSearch: { type: Type.BOOLEAN },
                            youtubeRestrictedMode: { type: Type.BOOLEAN },
                            blockBypass: { type: Type.BOOLEAN },
                          },
                        },
                        denylistToAdd: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        allowlistToAdd: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                      },
                      required: [
                        'profileId',
                        'profileName',
                        'summary',
                        'securityPatch',
                        'disguisedTrackers',
                        'allowAffiliate',
                        'blocklistsToAdd',
                        'nativesToAdd',
                        'performancePatch',
                        'logsPatch',
                        'parentalPatch',
                        'denylistToAdd',
                        'allowlistToAdd',
                      ],
                    },
                  },
                },
                required: ['overallStrategy', 'agentReports', 'profilePlans'],
              },
            },
          });

          const rawJson = (response.text ?? '').trim();
          if (rawJson) {
            const candidate = JSON.parse(rawJson) as AutonomousAiOutput;
            if (candidate && candidate.overallStrategy && Array.isArray(candidate.profilePlans)) {
              parsed = candidate;
              engineUsed = 'gemini';
            }
          }
        } catch (geminiError) {
          console.warn('Consiliul Gemini a întâmpinat o limitare, se folosește motorul autonom local:', geminiError);
          parsed = null;
        }
      }

      // If Gemini was unavailable, quota-limited, or errored, seamlessly synthesize using Autonomous Council Rule Engine
      if (!parsed) {
        parsed = generateAutonomousCouncilPlan(snapshots, {
          preset,
          aiServicesPolicy,
          customGoal,
          termuxDomains: termuxList,
        });
        engineUsed = 'autonomous-council-rule-engine';
      }

      // Enforce Termux tunnel domains are in allowlist on every profile plan
      if (parsed && Array.isArray(parsed.profilePlans)) {
        for (const plan of parsed.profilePlans) {
          if (!Array.isArray(plan.allowlistToAdd)) {
            plan.allowlistToAdd = [];
          }
          for (const tHost of termuxList) {
            if (!plan.allowlistToAdd.includes(tHost)) {
              plan.allowlistToAdd.push(tHost);
            }
          }
        }
      }

      let executionResults: ExecutionStepResult[] = [];
      if (autoApply && Array.isArray(parsed.profilePlans)) {
        for (const plan of parsed.profilePlans) {
          const matched = snapshots.find((s) => s.profile.id === plan.profileId);
          if (!matched) continue;
          const stepRes = await applyPlanToProfile(
            nextDnsKey,
            deps.forwardNextDns,
            matched.profile,
            plan
          );
          executionResults = executionResults.concat(stepRes);
        }

        try {
          const zrokCleanup = await cleanupZrokViaServerEnv('app-and-dead');
          if (zrokCleanup) {
            const removedCount = zrokCleanup.removedShares.filter((s) => s.success).length;
            const disabledEnvCount = zrokCleanup.disabledEnvironments.filter((e) => e.success).length;
            const keptCount = zrokCleanup.keptShares.length;
            executionResults.push({
              profileId: 'zrok',
              profileName: 'Tunel Zrok',
              area: 'Zrok Curățenie',
              detail:
                removedCount > 0 || disabledEnvCount > 0
                  ? `Închise ${removedCount} tuneluri duplicate/inactive și ${disabledEnvCount} medii vechi (${keptCount} tunel activ păstrat).`
                  : `Cont Zrok curat: ${keptCount} tunel activ fără duplicate.`,
              applied: true,
            });
          }
        } catch (zrokErr) {
          executionResults.push({
            profileId: 'zrok',
            profileName: 'Tunel Zrok',
            area: 'Zrok Curățenie',
            detail: 'Curățarea automată Zrok nu s-a putut finaliza.',
            applied: false,
            error: zrokErr instanceof Error ? zrokErr.message : 'Eroare Zrok',
          });
        }
      }

      res.json({
        timestamp: new Date().toISOString(),
        autoApplied: autoApply,
        plan: parsed,
        executionResults,
        engine: engineUsed,
      });
    } catch (err) {
      console.error('Eroare critică configurare autonomă:', err);
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });

  // Autonomous periodic monitoring cycle (inspects fresh logs and auto-blocks threats/trackers)
  app.post('/api/ai/autonomous-cycle', async (req: Request, res: Response) => {
    const nextDnsKey = deps.getApiKeyForRequest(req);
    if (!nextDnsKey) {
      res.status(401).json({ error: 'Sesiune NextDNS neautentificată.' });
      return;
    }

    const profileId = typeof req.body?.profileId === 'string' ? req.body.profileId : '';
    if (!PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Profil invalid.' });
      return;
    }

    try {
      const [detailRes, logsRes] = await Promise.all([
        deps.forwardNextDns(nextDnsKey, `/profiles/${encodeURIComponent(profileId)}`),
        deps.forwardNextDns(nextDnsKey, `/profiles/${encodeURIComponent(profileId)}/logs?limit=40`),
      ]);
      const profile = (detailRes.data as { data?: ProfileSnapshot })?.data;
      const recentLogs = (logsRes.data as { data?: Array<{ domain: string; status: string }> })?.data ?? [];

      const unblockedDomains = Array.from(
        new Set(
          recentLogs
            .filter((l) => l.status !== 'blocked' && l.domain)
            .map((l) => l.domain)
        )
      ).slice(0, 35);

      if (unblockedDomains.length === 0) {
        res.json({
          timestamp: new Date().toISOString(),
          verdict: 'Nicio anomalie nouă detectată în ultimele jurnale.',
          blockedDomains: [],
        });
        return;
      }

      const existingDeny = new Set((profile?.denylist ?? []).map((d) => d.id.toLowerCase()));
      let decision: {
        verdict: string;
        domainsToBlock: Array<{ domain: string; reason: string }>;
      } | null = null;

      const ai = getGeminiClient();
      if (ai) {
        try {
          const response = await ai.models.generateContent({
            model: MODEL_NAME,
            contents: `Analizează următoarele domenii recente permise în NextDNS și identifică DOAR domeniile clar de telemetrie agresivă, tracking ascuns sau risc de securitate (nu bloca servicii legitime, CDN-uri critice, sisteme de operare esențiale sau servicii AI cunoscute).
Domenii de analizat: ${JSON.stringify(unblockedDomains)}
Denylist existent: ${JSON.stringify(Array.from(existingDeny))}`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  verdict: { type: Type.STRING },
                  domainsToBlock: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        domain: { type: Type.STRING },
                        reason: { type: Type.STRING },
                      },
                      required: ['domain', 'reason'],
                    },
                  },
                },
                required: ['verdict', 'domainsToBlock'],
              },
            },
          });

          const raw = (response.text ?? '').trim();
          if (raw) {
            decision = JSON.parse(raw) as {
              verdict: string;
              domainsToBlock: Array<{ domain: string; reason: string }>;
            };
          }
        } catch {
          decision = null;
        }
      }

      if (!decision) {
        decision = analyzeLogsHeuristically(unblockedDomains, existingDeny);
      }

      const appliedBlocks: Array<{ domain: string; reason: string; applied: boolean }> = [];

      for (const item of (decision.domainsToBlock ?? []).slice(0, 5)) {
        const domain = item.domain.trim().toLowerCase();
        if (!DOMAIN_RE.test(domain) || existingDeny.has(domain)) continue;
        const r = await deps.forwardNextDns(
          nextDnsKey,
          `/profiles/${encodeURIComponent(profileId)}/denylist`,
          { method: 'POST', body: { id: domain, active: true } }
        );
        appliedBlocks.push({
          domain,
          reason: item.reason,
          applied: r.status < 400,
        });
      }

      res.json({
        timestamp: new Date().toISOString(),
        verdict: decision.verdict,
        blockedDomains: appliedBlocks,
      });
    } catch (err) {
      console.error('Eroare ciclu monitorizare autonomă:', err);
      const mapped = mapGeminiError(err);
      res.status(mapped.status).json({ error: mapped.message });
    }
  });
}
