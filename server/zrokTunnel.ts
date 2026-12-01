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

async function stopActiveProcessInternal(): Promise<void> {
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

    await stopActiveProcessInternal();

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

    try {
      return await spawnShare(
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
        return await spawnShare(
          binPath,
          options.apiToken,
          options.controller,
          envHome,
          options.port,
          shareMode
        );
      }
      throw err;
    }
  };

  const next = operationLock.then(run, run);
  operationLock = next.catch(() => undefined);
  return next;
}

export async function stopAppTunnel(): Promise<ZrokAppTunnelState> {
  const run = async () => {
    await stopActiveProcessInternal();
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
