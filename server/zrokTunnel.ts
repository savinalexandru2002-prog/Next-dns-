import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export type ZrokControllerKey = 'v1' | 'v2' | 'legacy';
export type ZrokAppTunnelStatus = 'idle' | 'starting' | 'running' | 'error';

export interface ZrokAppTunnelState {
  status: ZrokAppTunnelStatus;
  shareMode: 'public' | 'private';
  controller: ZrokControllerKey | null;
  publicUrl: string | null;
  shareToken: string | null;
  startedAt: string | null;
  lastError: string | null;
  recentLogs: string[];
}

const ZROK_ENDPOINTS: Record<ZrokControllerKey, string> = {
  v1: 'https://api-v1.zrok.io',
  v2: 'https://api-v2.zrok.io',
  legacy: 'https://api.zrok.io',
};

const ZROK_V1_TARBALL_URL =
  'https://github.com/openziti/zrok/releases/download/v1.1.13/zrok_1.1.13_linux_amd64.tar.gz';
const ZROK_V1_TARBALL_SHA256 =
  '3c4cf0b6e4852f01c0b201ffe606b5c86ecec41b672eb8f4d4062c2eaa87cd01';

const ZROK_BIN_DIR = path.resolve(process.cwd(), '.zrok-bin');
const ZROK_BIN_PATH = path.join(ZROK_BIN_DIR, 'zrok');
const ZROK_RUNTIME_DIR = path.resolve(process.cwd(), '.zrok-runtime');

const ANSI_RE = /\x1B\[[0-9;]*[a-zA-Z]/g;

let activeProcess: ChildProcess | null = null;
let activeTokenHash: string | null = null;
let operationLock: Promise<unknown> = Promise.resolve();

const state: ZrokAppTunnelState = {
  status: 'idle',
  shareMode: 'public',
  controller: null,
  publicUrl: null,
  shareToken: null,
  startedAt: null,
  lastError: null,
  recentLogs: [],
};

function pushLog(line: string, secretToken?: string) {
  let clean = line.replace(ANSI_RE, '').trim();
  if (!clean) return;
  if (secretToken && secretToken.length > 3) {
    clean = clean.split(secretToken).join('[REDACTED]');
  }
  state.recentLogs = [...state.recentLogs.slice(-19), clean];
}

function getSafeState(): ZrokAppTunnelState {
  return {
    ...state,
    recentLogs: [...state.recentLogs],
  };
}

async function ensureZrokBinary(): Promise<string> {
  if (fs.existsSync(ZROK_BIN_PATH)) {
    return ZROK_BIN_PATH;
  }
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('Binarele automate Zrok sunt suportate doar pe Linux x86_64.');
  }

  fs.mkdirSync(ZROK_BIN_DIR, { recursive: true });
  const res = await fetch(ZROK_V1_TARBALL_URL, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) {
    throw new Error(`Descărcarea binarului Zrok a eșuat (HTTP ${res.status}).`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  if (hash !== ZROK_V1_TARBALL_SHA256) {
    throw new Error('Verificarea SHA-256 a binarului Zrok a eșuat.');
  }

  const tarPath = path.join(ZROK_BIN_DIR, 'zrok.tar.gz');
  fs.writeFileSync(tarPath, buf);
  try {
    await execFileAsync('tar', ['-xzf', tarPath, '-C', ZROK_BIN_DIR]);
    fs.chmodSync(ZROK_BIN_PATH, 0o755);
  } finally {
    fs.rmSync(tarPath, { force: true });
  }
  return ZROK_BIN_PATH;
}

function buildChildEnv(envHome: string, controller: ZrokControllerKey): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin',
    HOME: envHome,
    USER: process.env.USER ?? 'app',
    ZROK_API_ENDPOINT: ZROK_ENDPOINTS[controller],
  };
}

async function ensureEnabledEnvironment(
  binPath: string,
  apiToken: string,
  controller: ZrokControllerKey,
  envHome: string,
  forceReenable = false
): Promise<void> {
  fs.mkdirSync(envHome, { recursive: true });
  const envJsonPath = path.join(envHome, '.zrok', 'environment.json');

  if (forceReenable && fs.existsSync(path.join(envHome, '.zrok'))) {
    try {
      await execFileAsync(binPath, ['disable'], {
        env: buildChildEnv(envHome, controller),
        timeout: 10000,
      });
    } catch {
      // Ignore disable errors when cleaning up stale env
    }
    fs.rmSync(path.join(envHome, '.zrok'), { recursive: true, force: true });
  }

  if (fs.existsSync(envJsonPath)) {
    return;
  }

  const hostLabel = process.env.HOSTNAME ? `NextDNS-Vizual-${process.env.HOSTNAME}` : 'NextDNS-Vizual-App';
  await execFileAsync(
    binPath,
    ['enable', '--headless', '--description', hostLabel, apiToken],
    {
      env: buildChildEnv(envHome, controller),
      timeout: 20000,
    }
  );
  pushLog(`Mediu Zrok activat pe controller ${controller}.`, apiToken);
}

function parseTunnelOutputLine(line: string): { url?: string; token?: string } {
  const clean = line.replace(ANSI_RE, '');
  const matches = clean.matchAll(/https:\/\/([a-zA-Z0-9.-]+\.zrok\.io(?::\d+)?)/gi);
  for (const m of matches) {
    const host = m[1].toLowerCase();
    if (
      host.startsWith('api.') ||
      host.startsWith('api-v1.') ||
      host.startsWith('api-v2.') ||
      host.startsWith('docs.')
    ) {
      continue;
    }
    const fullUrl = `https://${m[1]}`;
    const subMatch = m[1].match(/^([a-zA-Z0-9-]+)\./);
    return {
      url: fullUrl,
      token: subMatch?.[1],
    };
  }
  const privMatch = clean.match(/access\s+private\s+([a-zA-Z0-9_-]+)/i);
  if (privMatch?.[1]) {
    return { token: privMatch[1] };
  }
  return {};
}

const ZROK_API_BASES: Record<ZrokControllerKey, string> = {
  v1: 'https://api-v1.zrok.io/api/v1',
  v2: 'https://api-v2.zrok.io/api/v2',
  legacy: 'https://api.zrok.io/api/v1',
};

export interface ZrokCleanupResult {
  keptShares: Array<{ envZId: string; shareToken: string; endpoint?: string; description?: string }>;
  removedShares: Array<{
    envZId: string;
    shareToken: string;
    endpoint?: string;
    reason: string;
    success: boolean;
  }>;
  disabledEnvironments: Array<{ zId: string; description?: string; success: boolean }>;
}

async function zrokApiCall(
  apiToken: string,
  controller: ZrokControllerKey,
  upstreamPath: string,
  options: { method?: string; body?: unknown } = {}
): Promise<{ status: number; data: unknown }> {
  const url = `${ZROK_API_BASES[controller]}${upstreamPath}`;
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

function readLocalEnvIdentity(controller: ZrokControllerKey, apiToken: string): string | null {
  try {
    const tokenHash = crypto.createHash('sha256').update(apiToken).digest('hex').slice(0, 12);
    const envJsonPath = path.join(ZROK_RUNTIME_DIR, `${controller}-${tokenHash}`, '.zrok', 'environment.json');
    if (!fs.existsSync(envJsonPath)) return null;
    const raw = JSON.parse(fs.readFileSync(envJsonPath, 'utf8')) as { ziti_identity?: string };
    return typeof raw?.ziti_identity === 'string' && raw.ziti_identity.trim()
      ? raw.ziti_identity.trim()
      : null;
  } catch {
    return null;
  }
}

async function isEndpointReachable(endpoint?: string): Promise<boolean> {
  if (!endpoint) return false;
  try {
    const full = endpoint.startsWith('http') ? endpoint : `https://${endpoint}`;
    const res = await fetch(full, {
      method: 'GET',
      signal: AbortSignal.timeout(3500),
    });
    return res.status < 500;
  } catch {
    return false;
  }
}

let cleanupLock: Promise<ZrokCleanupResult> | null = null;

export async function cleanupZrokSharesAndEnvs(options: {
  apiToken: string;
  controller: ZrokControllerKey;
  mode?: 'app-and-dead' | 'strict-one';
  keepShareToken?: string | null;
}): Promise<ZrokCleanupResult> {
  if (cleanupLock) {
    await cleanupLock.catch(() => undefined);
  }
  const task = cleanupZrokSharesAndEnvsInternal(options);
  cleanupLock = task;
  try {
    return await task;
  } finally {
    if (cleanupLock === task) {
      cleanupLock = null;
    }
  }
}

async function cleanupZrokSharesAndEnvsInternal(options: {
  apiToken: string;
  controller: ZrokControllerKey;
  mode?: 'app-and-dead' | 'strict-one';
  keepShareToken?: string | null;
}): Promise<ZrokCleanupResult> {
  const mode = options.mode === 'strict-one' ? 'strict-one' : 'app-and-dead';
  const ovRes = await zrokApiCall(options.apiToken, options.controller, '/overview');
  if (ovRes.status >= 400 || !ovRes.data) {
    throw new Error(`Nu am putut prelua starea Zrok pentru curățare (HTTP ${ovRes.status}).`);
  }

  const overview = ovRes.data as {
    environments?: Array<{
      environment: { zId: string; description?: string; host?: string };
      shares?: Array<{
        shareToken?: string;
        token?: string;
        frontendEndpoint?: string;
        reserved?: boolean;
        updatedAt?: number;
      }>;
    }>;
  };

  const envs = overview.environments ?? [];
  const localEnvId = readLocalEnvIdentity(options.controller, options.apiToken);
  let activeToken = options.keepShareToken ?? state.shareToken ?? null;

  // If no running local tunnel token is known in strict-one mode, keep the newest reachable share if any
  if (mode === 'strict-one' && !activeToken) {
    const candidates: Array<{ token: string; updatedAt: number; endpoint?: string }> = [];
    for (const envItem of envs) {
      for (const s of envItem.shares ?? []) {
        const tok = s.shareToken || s.token;
        if (tok) {
          candidates.push({ token: tok, updatedAt: s.updatedAt ?? 0, endpoint: s.frontendEndpoint });
        }
      }
    }
    candidates.sort((a, b) => b.updatedAt - a.updatedAt);
    for (const c of candidates) {
      if (await isEndpointReachable(c.endpoint)) {
        activeToken = c.token;
        break;
      }
    }
    if (!activeToken && candidates[0]) {
      activeToken = candidates[0].token;
    }
  }

  const keptShares: ZrokCleanupResult['keptShares'] = [];
  const removedShares: ZrokCleanupResult['removedShares'] = [];
  const disabledEnvironments: ZrokCleanupResult['disabledEnvironments'] = [];

  for (const envItem of envs) {
    const env = envItem.environment;
    const isThisAppEnv = Boolean(env.description?.startsWith('NextDNS-Vizual'));
    const shares = envItem.shares ?? [];
    let remainingInEnv = 0;

    for (const s of shares) {
      const shareToken = s.shareToken || s.token || '';
      if (!shareToken) continue;

      let shouldRemove = false;
      let reason = '';

      if (shareToken === activeToken) {
        shouldRemove = false;
      } else if (mode === 'strict-one') {
        shouldRemove = true;
        reason = 'Închis pentru a păstra un singur tunel activ în cont';
      } else if (isThisAppEnv) {
        shouldRemove = true;
        reason = 'Tunel duplicat/vechi NextDNS-Vizual';
      } else if (!s.reserved) {
        const alive = await isEndpointReachable(s.frontendEndpoint);
        if (!alive) {
          shouldRemove = true;
          reason = 'Tunel orfan inactiv (502/offline)';
        }
      }

      if (shouldRemove) {
        const delRes = await zrokApiCall(options.apiToken, options.controller, '/unshare', {
          method: 'DELETE',
          body: { envZId: env.zId, shareToken },
        }).catch(() => ({ status: 500, data: null }));
        const ok = delRes.status === 200 || delRes.status === 204 || delRes.status === 404;
        removedShares.push({
          envZId: env.zId,
          shareToken,
          endpoint: s.frontendEndpoint,
          reason,
          success: ok,
        });
        if (!ok) remainingInEnv += 1;
      } else {
        remainingInEnv += 1;
        keptShares.push({
          envZId: env.zId,
          shareToken,
          endpoint: s.frontendEndpoint,
          description: env.description,
        });
      }
    }

    // Disable empty stale environments (especially old NextDNS-Vizual containers)
    if (remainingInEnv === 0 && env.zId !== localEnvId && (isThisAppEnv || mode === 'strict-one')) {
      const disRes = await zrokApiCall(options.apiToken, options.controller, '/disable', {
        method: 'POST',
        body: { identity: env.zId },
      }).catch(() => ({ status: 500, data: null }));
      disabledEnvironments.push({
        zId: env.zId,
        description: env.description,
        success: disRes.status === 200 || disRes.status === 204 || disRes.status === 404,
      });
    }
  }

  return { keptShares, removedShares, disabledEnvironments };
}

async function stopActiveProcessInternal(cleanupInfo?: {
  apiToken: string;
  controller: ZrokControllerKey;
}): Promise<void> {
  const prevShareToken = state.shareToken;
  const prevController = cleanupInfo?.controller ?? state.controller;
  const proc = activeProcess;
  activeProcess = null;
  activeTokenHash = null;

  if (!proc) {
    state.status = 'idle';
    state.publicUrl = null;
    state.shareToken = null;
    state.startedAt = null;
    return;
  }

  await new Promise<void>((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    const killTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      done();
    }, 4500);
    killTimer.unref();

    proc.once('exit', () => {
      clearTimeout(killTimer);
      done();
    });

    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(killTimer);
      done();
    }
  });

  if (cleanupInfo?.apiToken && prevController && prevShareToken) {
    const localEnvId = readLocalEnvIdentity(prevController, cleanupInfo.apiToken);
    if (localEnvId) {
      await zrokApiCall(cleanupInfo.apiToken, prevController, '/unshare', {
        method: 'DELETE',
        body: { envZId: localEnvId, shareToken: prevShareToken },
      }).catch(() => undefined);
    }
  }

  state.status = 'idle';
  state.publicUrl = null;
  state.shareToken = null;
  state.startedAt = null;
  state.lastError = null;
  pushLog('Tunelul Zrok al aplicației a fost oprit.');
}

async function spawnShare(
  binPath: string,
  apiToken: string,
  controller: ZrokControllerKey,
  envHome: string,
  port: number,
  shareMode: 'public' | 'private'
): Promise<ZrokAppTunnelState> {
  return new Promise<ZrokAppTunnelState>((resolve, reject) => {
    const targetUrl = `http://127.0.0.1:${port}`;
    const args = ['share', shareMode, '--headless', targetUrl];
    const child = spawn(binPath, args, {
      env: buildChildEnv(envHome, controller),
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    });

    activeProcess = child;
    let settled = false;
    let stderrTail = '';

    const startupTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (state.publicUrl || state.shareToken) {
          state.status = 'running';
          resolve(getSafeState());
        } else {
          state.status = 'error';
          state.lastError = stderrTail || 'Tunelul Zrok nu a întors un URL public în timp util.';
          reject(new Error(state.lastError));
        }
      }
    }, 18000);
    startupTimer.unref();

    const handleChunk = (chunk: Buffer, isErr: boolean) => {
      const text = chunk.toString('utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        pushLog(line, apiToken);
        if (isErr) {
          stderrTail = line.replace(ANSI_RE, '').slice(0, 300);
        }
        const parsed = parseTunnelOutputLine(line);
        if (parsed.url || parsed.token) {
          if (parsed.url) state.publicUrl = parsed.url;
          if (parsed.token) state.shareToken = parsed.token;
          state.status = 'running';
          state.startedAt = state.startedAt ?? new Date().toISOString();
          state.lastError = null;
          if (!settled) {
            settled = true;
            clearTimeout(startupTimer);
            resolve(getSafeState());
          }
        }
      }
    };

    child.stdout?.on('data', (chunk: Buffer) => handleChunk(chunk, false));
    child.stderr?.on('data', (chunk: Buffer) => handleChunk(chunk, true));

    child.once('error', (err) => {
      clearTimeout(startupTimer);
      activeProcess = null;
      state.status = 'error';
      state.lastError = err.message;
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    child.once('exit', (code, signal) => {
      clearTimeout(startupTimer);
      if (activeProcess === child) {
        activeProcess = null;
        activeTokenHash = null;
        const wasRunning = state.status === 'running';
        state.publicUrl = null;
        state.shareToken = null;
        state.startedAt = null;
        if (!settled) {
          settled = true;
          state.status = 'error';
          state.lastError =
            stderrTail || `Procesul Zrok s-a închis neașteptat (cod ${code ?? signal}).`;
          reject(new Error(state.lastError));
        } else if (wasRunning) {
          state.status = 'error';
          state.lastError = stderrTail || `Tunelul Zrok s-a oprit (cod ${code ?? signal}).`;
        } else {
          state.status = 'idle';
        }
      }
    });
  });
}

export function getAppTunnelStatus(): ZrokAppTunnelState {
  return getSafeState();
}

export async function startAppTunnel(options: {
  apiToken: string;
  controller: ZrokControllerKey;
  port: number;
  shareMode?: 'public' | 'private';
}): Promise<ZrokAppTunnelState> {
  const run = async (): Promise<ZrokAppTunnelState> => {
    const shareMode = options.shareMode === 'private' ? 'private' : 'public';
    const tokenHash = crypto.createHash('sha256').update(options.apiToken).digest('hex').slice(0, 12);

    if (
      activeProcess &&
      state.status === 'running' &&
      activeTokenHash === tokenHash &&
      state.controller === options.controller &&
      state.shareMode === shareMode
    ) {
      return getSafeState();
    }

    await stopActiveProcessInternal({
      apiToken: options.apiToken,
      controller: options.controller,
    });

    state.status = 'starting';
    state.shareMode = shareMode;
    state.controller = options.controller;
    state.publicUrl = null;
    state.shareToken = null;
    state.startedAt = null;
    state.lastError = null;
    state.recentLogs = [];

    if (options.controller === 'v2') {
      state.status = 'error';
      state.lastError =
        'Expunerea automată din server suportă momentan conturile Zrok v1/legacy (api-v1.zrok.io).';
      throw new Error(state.lastError);
    }

    const binPath = await ensureZrokBinary();
    const envHome = path.join(ZROK_RUNTIME_DIR, `${options.controller}-${tokenHash}`);
    activeTokenHash = tokenHash;

    await ensureEnabledEnvironment(binPath, options.apiToken, options.controller, envHome, false);

    let tunnelState: ZrokAppTunnelState;
    try {
      tunnelState = await spawnShare(
        binPath,
        options.apiToken,
        options.controller,
        envHome,
        options.port,
        shareMode
      );
    } catch (err) {
      // If cached environment.json became stale/disabled, re-enable once and retry
      const message = err instanceof Error ? err.message : '';
      if (/unauthorized|not found|invalid|enable|environment/i.test(message)) {
        pushLog('Reîncerc activarea mediului Zrok...', options.apiToken);
        await ensureEnabledEnvironment(binPath, options.apiToken, options.controller, envHome, true);
        tunnelState = await spawnShare(
          binPath,
          options.apiToken,
          options.controller,
          envHome,
          options.port,
          shareMode
        );
      } else {
        throw err;
      }
    }

    // Automatically remove older duplicate/dead shares so only 1 NextDNS-Vizual tunnel remains open
    if (tunnelState.shareToken) {
      try {
        const cleanRes = await cleanupZrokSharesAndEnvs({
          apiToken: options.apiToken,
          controller: options.controller,
          mode: 'app-and-dead',
          keepShareToken: tunnelState.shareToken,
        });
        if (cleanRes.removedShares.length > 0 || cleanRes.disabledEnvironments.length > 0) {
          pushLog(
            `Curățenie automată Zrok: ${cleanRes.removedShares.length} tuneluri vechi închise, ${cleanRes.disabledEnvironments.length} medii inactive dezactivate.`
          );
        }
      } catch {
        // Non-fatal if cleanup call has a transient error
      }
    }

    return getSafeState();
  };

  const next = operationLock.then(run, run);
  operationLock = next.catch(() => undefined);
  return next;
}

export async function stopAppTunnel(cleanupInfo?: {
  apiToken: string;
  controller: ZrokControllerKey;
}): Promise<ZrokAppTunnelState> {
  const run = async () => {
    await stopActiveProcessInternal(cleanupInfo);
    return getSafeState();
  };
  const next = operationLock.then(run, run);
  operationLock = next.catch(() => undefined);
  return next;
}

let shutdownRegistered = false;
export function registerZrokTunnelShutdown() {
  if (shutdownRegistered) return;
  shutdownRegistered = true;
  const cleanup = () => {
    if (activeProcess) {
      try {
        activeProcess.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  };
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);
  process.once('exit', cleanup);
}
