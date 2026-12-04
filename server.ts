import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import { registerAiRoutes } from './server/aiAutonomous.ts';
import { autoStartAppTunnelIfConfigured, registerZrokRoutes } from './server/zrokProxy.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const NEXTDNS_API_BASE = 'https://api.nextdns.io';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const PORT = Number(process.env.PORT) || 3000;

interface SessionEntry {
  apiKey: string;
  createdAt: number;
  lastUsedAt: number;
}

const sessions = new Map<string, SessionEntry>();

setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of sessions.entries()) {
    if (now - entry.lastUsedAt > SESSION_TTL_MS) {
      sessions.delete(token);
    }
  }
}, 15 * 60 * 1000).unref();

const PROFILE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const DOMAIN_RE = /^[a-zA-Z0-9.*_-]{1,253}$/;
const ALLOWED_ANALYTICS_METRICS = new Set([
  'status',
  'status;series',
  'reasons',
  'domains',
  'domains;series',
  'root-domains',
  'devices',
  'protocols',
  'encryption',
  'ipVersions',
  'dnssec',
  'types',
  'blocklists',
  'destinations',
  'destinations;series',
]);

const ALLOWED_QUERY_KEYS = new Set([
  'from',
  'to',
  'limit',
  'cursor',
  'device',
  'status',
  'type',
  'root',
  'search',
  'raw',
]);

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function getApiKeyForRequest(req: Request): string | null {
  const token = extractBearerToken(req);
  if (!token) {
    return null;
  }
  if (token === 'server-env') {
    const envKey = process.env.NEXTDNS_API_KEY?.trim();
    return envKey && envKey.length > 0 ? envKey : null;
  }
  const entry = sessions.get(token);
  if (!entry) {
    return null;
  }
  if (Date.now() - entry.lastUsedAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return null;
  }
  entry.lastUsedAt = Date.now();
  return entry.apiKey;
}

function buildSafeQueryString(query: Request['query']): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (!ALLOWED_QUERY_KEYS.has(key) || value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.length <= 128) {
          params.append(key, item);
        }
      }
    } else if (typeof value === 'string' && value.length <= 128) {
      params.set(key, value);
    }
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : '';
}

async function forwardNextDns(
  apiKey: string,
  upstreamPath: string,
  options: { method?: string; body?: unknown } = {}
): Promise<{ status: number; data: unknown }> {
  const url = `${NEXTDNS_API_BASE}${upstreamPath}`;
  const headers: Record<string, string> = {
    'X-Api-Key': apiKey,
    Accept: 'application/json',
  };
  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: bodyStr,
  });

  if (response.status === 204) {
    return { status: 204, data: null };
  }

  const text = await response.text();
  let parsed: unknown = null;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { error: 'Răspuns invalid de la NextDNS.' };
    }
  }
  return { status: response.status, data: parsed };
}

function handleUpstreamResult(res: Response, result: { status: number; data: unknown }) {
  if (result.status === 204) {
    res.status(204).end();
    return;
  }
  res.status(result.status).json(result.data);
}

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '100kb' }));

  // Health & session status check (never exposes secrets)
  app.get('/api/session/status', (_req, res) => {
    const hasServerKey = Boolean(process.env.NEXTDNS_API_KEY && process.env.NEXTDNS_API_KEY.trim().length > 0);
    res.json({ hasServerKey });
  });

  // Create session using user-supplied NextDNS API key (validated live against NextDNS)
  app.post('/api/session', async (req, res) => {
    try {
      const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
      if (!apiKey || apiKey.length < 8 || apiKey.length > 256 || /[\s\r\n]/.test(apiKey)) {
        res.status(400).json({ error: 'Tokenul NextDNS introdus nu are un format valid.' });
        return;
      }

      const upstream = await forwardNextDns(apiKey, '/profiles');
      if (upstream.status === 401 || upstream.status === 403) {
        res.status(401).json({ error: 'Token NextDNS invalid sau expirat. Verifică cheia din contul tău NextDNS.' });
        return;
      }
      if (upstream.status >= 400) {
        res.status(upstream.status).json({ error: 'NextDNS a returnat o eroare la verificarea tokenului.' });
        return;
      }

      const sessionToken = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      sessions.set(sessionToken, { apiKey, createdAt: now, lastUsedAt: now });

      const payload = (upstream.data as { data?: unknown })?.data ?? [];
      res.json({ sessionToken, profiles: payload });
    } catch {
      res.status(502).json({ error: 'Nu am putut contacta serverele NextDNS. Încearcă din nou.' });
    }
  });

  // Termux tunnel connectivity check & live status
  app.get('/api/termux/status', async (req, res) => {
    const rawUrl =
      typeof req.query?.url === 'string' && req.query.url.trim()
        ? req.query.url.trim()
        : 'https://bizarre-rotation-batteries-presenting.trycloudflare.com';
    try {
      const parsedUrl = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
        res.status(400).json({ error: 'Protocol invalid.' });
        return;
      }
      const start = Date.now();
      const upstream = await fetch(parsedUrl.toString(), {
        method: 'GET',
        headers: { 'User-Agent': 'NextDNS-Vizual-TermuxCheck/1.0' },
        signal: AbortSignal.timeout(6000),
      });
      const latencyMs = Date.now() - start;
      res.json({
        online: upstream.status < 500,
        httpStatus: upstream.status,
        statusText: upstream.statusText,
        latencyMs,
        url: parsedUrl.toString(),
        host: parsedUrl.hostname,
      });
    } catch (err) {
      res.json({
        online: false,
        httpStatus: 0,
        error: err instanceof Error ? err.message : 'Conexiune eșuată',
        url: rawUrl,
      });
    }
  });

  // Dedicated one-click Termux allowlist addition across current or all NextDNS profiles
  app.post('/api/termux/allowlist', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const rawUrl =
      typeof req.body?.url === 'string' && req.body.url.trim()
        ? req.body.url.trim()
        : 'https://bizarre-rotation-batteries-presenting.trycloudflare.com';
    let host = 'bizarre-rotation-batteries-presenting.trycloudflare.com';
    try {
      const u = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
      if (u.hostname) host = u.hostname.toLowerCase();
    } catch {
      // fallback to default
    }

    const targetScope = req.body?.scope === 'all' ? 'all' : 'current';
    const profileId = typeof req.body?.profileId === 'string' ? req.body.profileId : '';

    const domainsToAllow = Array.from(
      new Set([host, '*.trycloudflare.com', 'trycloudflare.com'])
    );

    try {
      const profilesRes = await forwardNextDns(apiKey, '/profiles');
      const allProfiles =
        ((profilesRes.data as { data?: Array<{ id: string; name: string }> })?.data ?? []);
      const targets =
        targetScope === 'all'
          ? allProfiles
          : allProfiles.filter((p) => p.id === profileId);

      const applied: Array<{
        profileId: string;
        profileName: string;
        domain: string;
        success: boolean;
      }> = [];

      for (const p of targets) {
        // Disable blockPage on the profile to eliminate SSL certificate warnings ("Conexiunea nu este privată")
        await forwardNextDns(apiKey, `/profiles/${encodeURIComponent(p.id)}/settings/blockPage`, {
          method: 'PATCH',
          body: { enabled: false },
        }).catch(() => null);

        // Allow developer/Termux tunneling endpoints (Cloudflare/Zrok) and newly active tunnel subdomains
        await forwardNextDns(apiKey, `/profiles/${encodeURIComponent(p.id)}/security`, {
          method: 'PATCH',
          body: {
            tunnelingEndpoints: false,
            newlyActiveDomains: false,
            nrd: false,
          },
        }).catch(() => null);

        for (const dom of domainsToAllow) {
          const r = await forwardNextDns(
            apiKey,
            `/profiles/${encodeURIComponent(p.id)}/allowlist`,
            {
              method: 'POST',
              body: { id: dom, active: true },
            }
          );
          applied.push({
            profileId: p.id,
            profileName: p.name,
            domain: dom,
            success: r.status < 400,
          });
        }
      }

      res.json({
        domains: domainsToAllow,
        targetsCount: targets.length,
        results: applied,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Eroare la adăugarea în allowlist.',
      });
    }
  });

  // Connect using optional server-configured NEXTDNS_API_KEY
  app.post('/api/session/server-key', async (_req, res) => {
    try {
      const envKey = process.env.NEXTDNS_API_KEY?.trim();
      if (!envKey) {
        res.status(404).json({ error: 'Nu există un token configurat pe server.' });
        return;
      }
      const upstream = await forwardNextDns(envKey, '/profiles');
      if (upstream.status >= 400) {
        res.status(upstream.status).json({ error: 'Tokenul configurat pe server este invalid.' });
        return;
      }
      const payload = (upstream.data as { data?: unknown })?.data ?? [];
      res.json({ sessionToken: 'server-env', profiles: payload });
    } catch {
      res.status(502).json({ error: 'Nu am putut contacta serverele NextDNS.' });
    }
  });

  app.delete('/api/session', (req, res) => {
    const token = extractBearerToken(req);
    if (token && token !== 'server-env') {
      sessions.delete(token);
    }
    res.status(204).end();
  });

  // List profiles
  app.get('/api/nextdns/profiles', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    try {
      const result = await forwardNextDns(apiKey, '/profiles');
      handleUpstreamResult(res, result);
    } catch {
      res.status(502).json({ error: 'Eroare de comunicare cu NextDNS.' });
    }
  });

  // Get full profile details (security, privacy, denylist, allowlist, settings)
  app.get('/api/nextdns/profiles/:profileId', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const { profileId } = req.params;
    if (!PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Identificator de profil invalid.' });
      return;
    }
    try {
      const result = await forwardNextDns(apiKey, `/profiles/${encodeURIComponent(profileId)}`);
      handleUpstreamResult(res, result);
    } catch {
      res.status(502).json({ error: 'Eroare de comunicare cu NextDNS.' });
    }
  });

  // Analytics metrics (allowlisted)
  app.get('/api/nextdns/profiles/:profileId/analytics/:metric', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const { profileId, metric } = req.params;
    if (!PROFILE_ID_RE.test(profileId) || !ALLOWED_ANALYTICS_METRICS.has(metric)) {
      res.status(400).json({ error: 'Parametri analytics invalizi.' });
      return;
    }
    try {
      const qs = buildSafeQueryString(req.query);
      const result = await forwardNextDns(
        apiKey,
        `/profiles/${encodeURIComponent(profileId)}/analytics/${metric}${qs}`
      );
      handleUpstreamResult(res, result);
    } catch {
      res.status(502).json({ error: 'Eroare la încărcarea datelor analytics.' });
    }
  });

  // Logs history
  app.get('/api/nextdns/profiles/:profileId/logs', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const { profileId } = req.params;
    if (!PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Identificator de profil invalid.' });
      return;
    }
    try {
      const qs = buildSafeQueryString(req.query);
      const result = await forwardNextDns(apiKey, `/profiles/${encodeURIComponent(profileId)}/logs${qs}`);
      handleUpstreamResult(res, result);
    } catch {
      res.status(502).json({ error: 'Eroare la încărcarea jurnalului DNS.' });
    }
  });

  // Clear logs
  app.delete('/api/nextdns/profiles/:profileId/logs', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const { profileId } = req.params;
    if (!PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Identificator de profil invalid.' });
      return;
    }
    try {
      const result = await forwardNextDns(apiKey, `/profiles/${encodeURIComponent(profileId)}/logs`, {
        method: 'DELETE',
      });
      handleUpstreamResult(res, result);
    } catch {
      res.status(502).json({ error: 'Eroare la ștergerea jurnalului.' });
    }
  });

  // Real-time SSE log stream proxy
  app.get('/api/nextdns/profiles/:profileId/logs/stream', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const { profileId } = req.params;
    if (!PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Identificator de profil invalid.' });
      return;
    }

    const abortController = new AbortController();
    req.on('close', () => {
      abortController.abort();
    });

    try {
      const qs = buildSafeQueryString(req.query);
      const upstreamRes = await fetch(
        `${NEXTDNS_API_BASE}/profiles/${encodeURIComponent(profileId)}/logs/stream${qs}`,
        {
          headers: {
            'X-Api-Key': apiKey,
            Accept: 'text/event-stream',
          },
          signal: abortController.signal,
        }
      );

      if (!upstreamRes.ok || !upstreamRes.body) {
        res.status(upstreamRes.status || 502).json({ error: 'Nu am putut porni fluxul live NextDNS.' });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        const chunk = decoder.decode(value, { stream: true });
        res.write(chunk);
      }
      res.end();
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError' && !res.headersSent) {
        res.status(502).json({ error: 'Fluxul live a fost întrerupt.' });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Denylist & Allowlist mutations
  for (const listType of ['denylist', 'allowlist'] as const) {
    app.post(`/api/nextdns/profiles/:profileId/${listType}`, async (req, res) => {
      const apiKey = getApiKeyForRequest(req);
      if (!apiKey) {
        res.status(401).json({ error: 'Sesiune neautentificată.' });
        return;
      }
      const { profileId } = req.params;
      const domain = typeof req.body?.id === 'string' ? req.body.id.trim().toLowerCase() : '';
      const active = typeof req.body?.active === 'boolean' ? req.body.active : true;
      if (!PROFILE_ID_RE.test(profileId) || !DOMAIN_RE.test(domain)) {
        res.status(400).json({ error: 'Domeniu sau profil invalid.' });
        return;
      }
      try {
        const result = await forwardNextDns(
          apiKey,
          `/profiles/${encodeURIComponent(profileId)}/${listType}`,
          { method: 'POST', body: { id: domain, active } }
        );
        handleUpstreamResult(res, result);
      } catch {
        res.status(502).json({ error: 'Eroare la actualizarea listei.' });
      }
    });

    app.patch(`/api/nextdns/profiles/:profileId/${listType}/:domain`, async (req, res) => {
      const apiKey = getApiKeyForRequest(req);
      if (!apiKey) {
        res.status(401).json({ error: 'Sesiune neautentificată.' });
        return;
      }
      const { profileId, domain } = req.params;
      const active = req.body?.active;
      if (!PROFILE_ID_RE.test(profileId) || !DOMAIN_RE.test(domain) || typeof active !== 'boolean') {
        res.status(400).json({ error: 'Parametri invalizi.' });
        return;
      }
      try {
        const result = await forwardNextDns(
          apiKey,
          `/profiles/${encodeURIComponent(profileId)}/${listType}/${encodeURIComponent(domain)}`,
          { method: 'PATCH', body: { active } }
        );
        handleUpstreamResult(res, result);
      } catch {
        res.status(502).json({ error: 'Eroare la modificarea regulii.' });
      }
    });

    app.delete(`/api/nextdns/profiles/:profileId/${listType}/:domain`, async (req, res) => {
      const apiKey = getApiKeyForRequest(req);
      if (!apiKey) {
        res.status(401).json({ error: 'Sesiune neautentificată.' });
        return;
      }
      const { profileId, domain } = req.params;
      if (!PROFILE_ID_RE.test(profileId) || !DOMAIN_RE.test(domain)) {
        res.status(400).json({ error: 'Parametri invalizi.' });
        return;
      }
      try {
        const result = await forwardNextDns(
          apiKey,
          `/profiles/${encodeURIComponent(profileId)}/${listType}/${encodeURIComponent(domain)}`,
          { method: 'DELETE' }
        );
        handleUpstreamResult(res, result);
      } catch {
        res.status(502).json({ error: 'Eroare la ștergerea domeniului.' });
      }
    });
  }

  // Security & Privacy boolean toggles
  app.patch('/api/nextdns/profiles/:profileId/security', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const { profileId } = req.params;
    if (!PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Identificator de profil invalid.' });
      return;
    }
    const allowedKeys = new Set([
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
      'algorithmicallyGeneratedDomains',
      'freeHostingDomains',
      'ddns',
      'tunnelingEndpoints',
      'dataDropServices',
      'residentialHosting',
      'untrustedCertificates',
      'fastFluxNetworks',
      'dnsDataExfiltration',
      'dnsPayloadDelivery',
      'decentralizedWebGateways',
      'highRiskTlds',
      'parking',
      'csam',
    ]);
    const sanitizedBody: Record<string, boolean> = {};
    if (req.body && typeof req.body === 'object') {
      for (const [k, v] of Object.entries(req.body)) {
        if (allowedKeys.has(k) && typeof v === 'boolean') {
          sanitizedBody[k] = v;
        }
      }
    }
    if (Object.keys(sanitizedBody).length === 0) {
      res.status(400).json({ error: 'Nicio setare validă de actualizat.' });
      return;
    }
    try {
      const result = await forwardNextDns(
        apiKey,
        `/profiles/${encodeURIComponent(profileId)}/security`,
        { method: 'PATCH', body: sanitizedBody }
      );
      handleUpstreamResult(res, result);
    } catch {
      res.status(502).json({ error: 'Eroare la actualizarea securității.' });
    }
  });

  app.patch('/api/nextdns/profiles/:profileId/privacy', async (req, res) => {
    const apiKey = getApiKeyForRequest(req);
    if (!apiKey) {
      res.status(401).json({ error: 'Sesiune neautentificată.' });
      return;
    }
    const { profileId } = req.params;
    if (!PROFILE_ID_RE.test(profileId)) {
      res.status(400).json({ error: 'Identificator de profil invalid.' });
      return;
    }
    const allowedKeys = new Set(['disguisedTrackers', 'allowAffiliate']);
    const sanitizedBody: Record<string, boolean> = {};
    if (req.body && typeof req.body === 'object') {
      for (const [k, v] of Object.entries(req.body)) {
        if (allowedKeys.has(k) && typeof v === 'boolean') {
          sanitizedBody[k] = v;
        }
      }
    }
    if (Object.keys(sanitizedBody).length === 0) {
      res.status(400).json({ error: 'Nicio setare validă de actualizat.' });
      return;
    }
    try {
      const result = await forwardNextDns(
        apiKey,
        `/profiles/${encodeURIComponent(profileId)}/privacy`,
        { method: 'PATCH', body: sanitizedBody }
      );
      handleUpstreamResult(res, result);
    } catch {
      res.status(502).json({ error: 'Eroare la actualizarea confidențialității.' });
    }
  });

  // Autonomous Multi-Agent Gemini AI routes
  registerAiRoutes(app, {
    getApiKeyForRequest,
    forwardNextDns,
  });

  // Zrok API proxy routes
  registerZrokRoutes(app, PORT);

  // Vite dev middleware or production static assets
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NextDNS Vizual server listening on http://0.0.0.0:${PORT}`);
    void autoStartAppTunnelIfConfigured(PORT);
  });
}

createApp();
