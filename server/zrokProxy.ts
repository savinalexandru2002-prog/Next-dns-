import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import {
  cleanupZrokSharesAndEnvs,
  getAppTunnelStatus,
  registerZrokTunnelShutdown,
  startAppTunnel,
  stopAppTunnel,
} from './zrokTunnel.ts';
import type { ZrokCleanupResult } from './zrokTunnel.ts';

const ZROK_CONTROLLERS = {
  v1: 'https://api-v1.zrok.io/api/v1',
  v2: 'https://api-v2.zrok.io/api/v2',
  legacy: 'https://api.zrok.io/api/v1',
} as const;

type ZrokControllerKey = keyof typeof ZROK_CONTROLLERS;

interface ZrokSessionEntry {
  apiToken: string;
  controller: ZrokControllerKey;
  createdAt: number;
  lastUsedAt: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const zrokSessions = new Map<string, ZrokSessionEntry>();

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of zrokSessions.entries()) {
    if (now - entry.lastUsedAt > SESSION_TTL_MS) {
      zrokSessions.delete(key);
    }
  }
}, 15 * 60 * 1000).unref();

const ZROK_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const ALLOWED_DURATIONS = new Set(['1h', '6h', '24h', '7d', '30d']);

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function normalizeZrokToken(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  if (!value) return '';

  // Support pasting CLI commands like `zrok enable <token>` or `zrok2 enable <token>`
  const cliMatch = value.match(/^(?:zrok2?|zrok\.exe)\s+enable\s+([^\s'"]+)/i);
  if (cliMatch?.[1]) {
    value = cliMatch[1];
  }

  // Support pasting env lines like `ZROK_API_TOKEN=<token>`
  const envMatch = value.match(/^ZROK_API_TOKEN\s*=\s*['"]?([^'"\s]+)['"]?$/i);
  if (envMatch?.[1]) {
    value = envMatch[1];
  }

  // Strip surrounding quotes/backticks if pasted from JSON or shell
  value = value.replace(/^['"`]+|['"`]+$/g, '').trim();
  return value;
}

function resolveZrokSession(
  req: Request
): { apiToken: string; controller: ZrokControllerKey } | null {
  const bearer = extractBearer(req);
  if (!bearer) return null;

  const entry = zrokSessions.get(bearer);
  if (!entry) return null;
  if (Date.now() - entry.lastUsedAt > SESSION_TTL_MS) {
    zrokSessions.delete(bearer);
    return null;
  }
  entry.lastUsedAt = Date.now();
  return { apiToken: entry.apiToken, controller: entry.controller };
}

async function forwardZrok(
  apiToken: string,
  controller: ZrokControllerKey,
  upstreamPath: string,
  options: { method?: string; body?: unknown } = {}
): Promise<{ status: number; data: unknown }> {
  const baseUrl = ZROK_CONTROLLERS[controller];
  const url = `${baseUrl}${upstreamPath}`;
  // Zrok Go-Swagger endpoints require application/zrok.v1+json; sending only application/json causes 502/500.
  const headers: Record<string, string> = {
    'X-TOKEN': apiToken,
    Accept: 'application/zrok.v1+json, application/json',
  };
  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/zrok.v1+json';
    bodyStr = JSON.stringify(options.body);
  }

  const response = await fetch(url, {
    method: options.method ?? 'GET',
    headers,
    body: bodyStr,
    signal: AbortSignal.timeout(10000),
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
      parsed = { message: text.slice(0, 300) };
    }
  }
  return { status: response.status, data: parsed };
}

async function validateAndDetectController(
  apiToken: string,
  preferred: ZrokControllerKey | 'auto'
): Promise<{ controller: ZrokControllerKey; overview: unknown } | { error: string; status: number }> {
  const candidates: ZrokControllerKey[] =
    preferred === 'auto' ? ['v1', 'v2', 'legacy'] : [preferred];

  let sawAuthError = false;
  let lastStatus = 502;
  let lastMessage = '';

  for (const candidate of candidates) {
    try {
      const res = await forwardZrok(apiToken, candidate, '/overview');
      if (res.status >= 200 && res.status < 300) {
        return { controller: candidate, overview: res.data };
      }
      lastStatus = res.status;
      if (res.status === 401 || res.status === 403) {
        sawAuthError = true;
      }
      const msg = (res.data as { message?: string } | null)?.message;
      if (typeof msg === 'string' && msg.trim()) {
        lastMessage = msg.trim();
      }
    } catch {
      lastStatus = 502;
    }
  }

  if (sawAuthError) {
    return {
      status: 401,
      error:
        'Tokenul Zrok a fost respins de zrok.io (401). Verifică să fie Account Token-ul din consola Zrok (nu un share token sau cheie Ziti).',
    };
  }
  return {
    status: lastStatus >= 400 ? lastStatus : 502,
    error: lastMessage
      ? `Serverul Zrok a răspuns cu eroare (${lastStatus}): ${lastMessage}`
      : 'Nu am putut comunica cu serverul Zrok. Verifică tokenul sau versiunea API.',
  };
}

export function registerZrokRoutes(app: Express, appPort = Number(process.env.PORT) || 3000) {
  app.get('/api/zrok/session/status', (_req, res) => {
    const hasServerToken = Boolean(
      process.env.ZROK_API_TOKEN && process.env.ZROK_API_TOKEN.trim().length > 0
    );
    res.json({ hasServerToken });
  });

  app.post('/api/zrok/session', async (req: Request, res: Response) => {
    const apiToken = normalizeZrokToken(req.body?.apiToken);
    const controllerPrefRaw = req.body?.controller;
    const controllerPref: ZrokControllerKey | 'auto' =
      controllerPrefRaw === 'v1' || controllerPrefRaw === 'v2' || controllerPrefRaw === 'legacy'
        ? controllerPrefRaw
        : 'auto';

    if (!apiToken || apiToken.length < 6 || apiToken.length > 512 || /[\s\r\n]/.test(apiToken)) {
      res.status(400).json({ error: 'Tokenul Zrok introdus nu are un format valid.' });
      return;
    }

    const result = await validateAndDetectController(apiToken, controllerPref);
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const sessionToken = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    zrokSessions.set(sessionToken, {
      apiToken,
      controller: result.controller,
      createdAt: now,
      lastUsedAt: now,
    });

    res.json({
      sessionToken,
      controller: result.controller,
      overview: result.overview,
    });
  });

  app.post('/api/zrok/session/server-key', async (_req: Request, res: Response) => {
    const envToken = normalizeZrokToken(process.env.ZROK_API_TOKEN);
    if (!envToken) {
      res.status(404).json({ error: 'Nu există un token Zrok configurat pe server.' });
      return;
    }

    const result = await validateAndDetectController(envToken, 'auto');
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const sessionToken = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    zrokSessions.set(sessionToken, {
      apiToken: envToken,
      controller: result.controller,
      createdAt: now,
      lastUsedAt: now,
    });

    res.json({
      sessionToken,
      controller: result.controller,
      overview: result.overview,
    });
  });

  app.delete('/api/zrok/session', (req: Request, res: Response) => {
    const bearer = extractBearer(req);
    if (bearer) {
      zrokSessions.delete(bearer);
    }
    res.status(204).end();
  });

  app.get('/api/zrok/overview', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sesiune Zrok neautentificată.' });
      return;
    }
    try {
      const result = await forwardZrok(session.apiToken, session.controller, '/overview');
      res.status(result.status).json(result.data);
    } catch {
      res.status(502).json({ error: 'Eroare la preluarea datelor Zrok.' });
    }
  });

  app.get('/api/zrok/metrics/account', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sesiune Zrok neautentificată.' });
      return;
    }
    const rawDuration = typeof req.query.duration === 'string' ? req.query.duration : '24h';
    const duration = ALLOWED_DURATIONS.has(rawDuration) ? rawDuration : '24h';
    try {
      const result = await forwardZrok(
        session.apiToken,
        session.controller,
        `/metrics/account?duration=${encodeURIComponent(duration)}`
      );
      res.status(result.status).json(result.data);
    } catch {
      res.status(502).json({ error: 'Eroare la încărcarea metricilor de cont Zrok.' });
    }
  });

  app.get('/api/zrok/metrics/share/:shareToken', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sesiune Zrok neautentificată.' });
      return;
    }
    const { shareToken } = req.params;
    if (!ZROK_ID_RE.test(shareToken)) {
      res.status(400).json({ error: 'Identificator share invalid.' });
      return;
    }
    const rawDuration = typeof req.query.duration === 'string' ? req.query.duration : '24h';
    const duration = ALLOWED_DURATIONS.has(rawDuration) ? rawDuration : '24h';
    try {
      const result = await forwardZrok(
        session.apiToken,
        session.controller,
        `/metrics/share/${encodeURIComponent(shareToken)}?duration=${encodeURIComponent(duration)}`
      );
      res.status(result.status).json(result.data);
    } catch {
      res.status(502).json({ error: 'Eroare la încărcarea metricilor pentru share.' });
    }
  });

  app.post('/api/zrok/unshare', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sesiune Zrok neautentificată.' });
      return;
    }
    const envZId = typeof req.body?.envZId === 'string' ? req.body.envZId.trim() : '';
    const shareToken =
      typeof req.body?.shareToken === 'string' ? req.body.shareToken.trim() : '';
    if (!ZROK_ID_RE.test(envZId) || !ZROK_ID_RE.test(shareToken)) {
      res.status(400).json({ error: 'Parametri invalizi pentru oprirea tunelului.' });
      return;
    }
    try {
      const result = await forwardZrok(session.apiToken, session.controller, '/unshare', {
        method: 'DELETE',
        body: { envZId, shareToken },
      });
      if (result.status === 204 || result.status === 200) {
        res.status(200).json({ ok: true });
        return;
      }
      res.status(result.status).json(result.data);
    } catch {
      res.status(502).json({ error: 'Nu am putut opri tunelul Zrok.' });
    }
  });

  app.post('/api/zrok/disable', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sesiune Zrok neautentificată.' });
      return;
    }
    const identity = typeof req.body?.identity === 'string' ? req.body.identity.trim() : '';
    if (!ZROK_ID_RE.test(identity)) {
      res.status(400).json({ error: 'Identificator de mediu invalid.' });
      return;
    }
    try {
      const result = await forwardZrok(session.apiToken, session.controller, '/disable', {
        method: 'POST',
        body: { identity },
      });
      if (result.status === 204 || result.status === 200) {
        res.status(200).json({ ok: true });
        return;
      }
      res.status(result.status).json(result.data);
    } catch {
      res.status(502).json({ error: 'Nu am putut dezactiva mediul Zrok.' });
    }
  });

  app.get('/api/zrok/app-tunnel', (req: Request, res: Response) => {
    const hasServerToken = Boolean(
      process.env.ZROK_API_TOKEN && process.env.ZROK_API_TOKEN.trim().length > 0
    );
    const current = getAppTunnelStatus();
    const isAuthenticated = Boolean(resolveZrokSession(req));
    res.json({
      status: current.status,
      shareMode: current.shareMode,
      controller: current.controller,
      publicUrl: current.publicUrl,
      shareToken: current.shareToken,
      startedAt: current.startedAt,
      lastError: current.lastError,
      recentLogs: isAuthenticated ? current.recentLogs : [],
      hasServerToken,
    });
  });

  app.post('/api/zrok/app-tunnel/start', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Conectează mai întâi sesiunea Zrok pentru a porni tunelul.' });
      return;
    }
    const shareMode = req.body?.shareMode === 'private' ? 'private' : 'public';
    try {
      const updated = await startAppTunnel({
        apiToken: session.apiToken,
        controller: session.controller,
        port: appPort,
        shareMode,
      });
      res.json(updated);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Nu am putut porni tunelul Zrok.',
        tunnel: getAppTunnelStatus(),
      });
    }
  });

  app.post('/api/zrok/app-tunnel/stop', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Conectează mai întâi sesiunea Zrok pentru a opri tunelul.' });
      return;
    }
    try {
      const updated = await stopAppTunnel({
        apiToken: session.apiToken,
        controller: session.controller,
      });
      res.json(updated);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Nu am putut opri tunelul Zrok.',
      });
    }
  });

  app.post('/api/zrok/cleanup', async (req: Request, res: Response) => {
    const session = resolveZrokSession(req);
    if (!session) {
      res.status(401).json({ error: 'Sesiune Zrok neautentificată.' });
      return;
    }
    const mode = req.body?.mode === 'strict-one' ? 'strict-one' : 'app-and-dead';
    try {
      const result = await cleanupZrokSharesAndEnvs({
        apiToken: session.apiToken,
        controller: session.controller,
        mode,
      });
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Curățarea tunelurilor Zrok a eșuat.',
      });
    }
  });
}

export async function cleanupZrokViaServerEnv(
  mode: 'app-and-dead' | 'strict-one' = 'app-and-dead'
): Promise<ZrokCleanupResult | null> {
  const envToken = normalizeZrokToken(process.env.ZROK_API_TOKEN);
  if (!envToken) return null;
  const activeState = getAppTunnelStatus();
  let controller = activeState.controller;
  if (!controller) {
    const detected = await validateAndDetectController(envToken, 'auto');
    if ('error' in detected) return null;
    controller = detected.controller;
  }
  return cleanupZrokSharesAndEnvs({
    apiToken: envToken,
    controller,
    mode,
    keepShareToken: activeState.shareToken,
  });
}

export async function autoStartAppTunnelIfConfigured(appPort: number): Promise<void> {
  registerZrokTunnelShutdown();
  const envToken = normalizeZrokToken(process.env.ZROK_API_TOKEN);
  if (!envToken) {
    return;
  }
  const detected = await validateAndDetectController(envToken, 'auto');
  if ('error' in detected) {
    console.warn(`[Zrok Tunnel] Nu s-a putut detecta controller-ul Zrok la pornire: ${detected.error}`);
    return;
  }
  try {
    const state = await startAppTunnel({
      apiToken: envToken,
      controller: detected.controller,
      port: appPort,
      shareMode: 'public',
    });
    if (state.publicUrl) {
      console.log(`[Zrok Tunnel] Aplicația este expusă public la: ${state.publicUrl}`);
    }
  } catch (err) {
    console.warn(
      `[Zrok Tunnel] Pornirea automată a tunelului Zrok a eșuat: ${
        err instanceof Error ? err.message : 'eroare necunoscută'
      }`
    );
  }
}
