import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LogOut,
  Network,
  Play,
  RefreshCw,
  Server,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import {
  checkZrokSessionStatus,
  cleanupZrokAccount,
  connectZrokWithServerToken,
  connectZrokWithToken,
  disableZrokEnvironment,
  disconnectZrokSession,
  fetchZrokAccountMetrics,
  fetchZrokAppTunnel,
  fetchZrokOverview,
  fetchZrokShareMetrics,
  startZrokAppTunnel,
  stopZrokAppTunnel,
  unshareZrokTunnel,
} from '../../services/zrokClient';
import type { ZrokAppTunnelInfo, ZrokControllerOption } from '../../services/zrokClient';
import type { ZrokMetricsResponse, ZrokOverview, ZrokShare } from '../../types/nextdns';
import { DonutRingChart } from '../charts/DonutRingChart';

interface ZrokViewProps {
  onAllowNextDnsDomain?: (domain: string) => Promise<void>;
  hasNextDnsSession: boolean;
}

type ZrokDuration = '1h' | '6h' | '24h' | '7d' | '30d';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

function getSafeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractHostname(raw?: string): string | null {
  const safe = getSafeExternalUrl(raw);
  if (!safe) return null;
  try {
    return new URL(safe).hostname;
  } catch {
    return null;
  }
}

export function ZrokView({ onAllowNextDnsDomain, hasNextDnsSession }: ZrokViewProps) {
  const [hasServerToken, setHasServerToken] = useState(false);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [controllerUsed, setControllerUsed] = useState<'v1' | 'v2' | 'legacy'>('v1');
  const [overview, setOverview] = useState<ZrokOverview | null>(null);

  // Connect form
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [controllerPref, setControllerPref] = useState<ZrokControllerOption>('auto');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);

  // Dashboard state
  const [duration, setDuration] = useState<ZrokDuration>('24h');
  const [accountMetrics, setAccountMetrics] = useState<ZrokMetricsResponse | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [hoveredSampleIdx, setHoveredSampleIdx] = useState<number | null>(null);

  const [selectedShareMetrics, setSelectedShareMetrics] = useState<{
    shareToken: string;
    metrics: ZrokMetricsResponse;
  } | null>(null);
  const [confirmUnshareKey, setConfirmUnshareKey] = useState<string | null>(null);
  const [confirmDisableEnvId, setConfirmDisableEnvId] = useState<string | null>(null);
  const [appTunnel, setAppTunnel] = useState<ZrokAppTunnelInfo | null>(null);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [cleaningZrok, setCleaningZrok] = useState(false);
  const [confirmStrictCleanup, setConfirmStrictCleanup] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    checkZrokSessionStatus()
      .then((r) => setHasServerToken(r.hasServerToken))
      .catch(() => setHasServerToken(false));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchZrokAppTunnel(sessionToken)
        .then((info) => {
          if (!cancelled) setAppTunnel(info);
        })
        .catch(() => undefined);
    };
    load();
    if (appTunnel?.status === 'starting') {
      const timer = window.setInterval(load, 2500);
      return () => {
        cancelled = true;
        window.clearInterval(timer);
      };
    }
    return () => {
      cancelled = true;
    };
  }, [sessionToken, appTunnel?.status]);

  const refreshZrokData = useCallback(
    async (token: string, dur: ZrokDuration) => {
      setLoadingData(true);
      setActionError(null);
      try {
        const [ov, metrics] = await Promise.all([
          fetchZrokOverview(token),
          fetchZrokAccountMetrics(token, dur).catch(() => ({ samples: [] })),
        ]);
        setOverview(ov);
        setAccountMetrics(metrics);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Eroare la actualizarea Zrok.');
      } finally {
        setLoadingData(false);
      }
    },
    []
  );

  useEffect(() => {
    if (sessionToken) {
      void refreshZrokData(sessionToken, duration);
    }
  }, [sessionToken, duration, refreshZrokData]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenInput.trim() || connecting) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await connectZrokWithToken(tokenInput.trim(), controllerPref);
      setSessionToken(res.sessionToken);
      setControllerUsed(res.controller);
      setOverview(res.overview);
      setTokenInput('');
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Token Zrok invalid.');
    } finally {
      setConnecting(false);
    }
  };

  const handleConnectServer = async () => {
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await connectZrokWithServerToken();
      setSessionToken(res.sessionToken);
      setControllerUsed(res.controller);
      setOverview(res.overview);
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Conectare Zrok eșuată.');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (sessionToken) {
      try {
        await disconnectZrokSession(sessionToken);
      } catch {
        // Ignore network errors on logout
      }
    }
    setSessionToken(null);
    setOverview(null);
    setAccountMetrics(null);
    setSelectedShareMetrics(null);
    setActionError(null);
    setActionMessage(null);
  };

  const handleInspectShare = async (shareToken: string) => {
    if (!sessionToken) return;
    setActionError(null);
    try {
      const metrics = await fetchZrokShareMetrics(sessionToken, shareToken, duration);
      setSelectedShareMetrics({ shareToken, metrics });
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : `Nu am putut prelua metricile pentru ${shareToken}.`
      );
    }
  };

  const handleUnshare = async (envZId: string, shareToken: string) => {
    if (!sessionToken) return;
    setActionError(null);
    try {
      await unshareZrokTunnel(sessionToken, envZId, shareToken);
      setConfirmUnshareKey(null);
      setActionMessage(`Tunelul ${shareToken} a fost oprit.`);
      await refreshZrokData(sessionToken, duration);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Nu am putut opri tunelul.');
    }
  };

  const handleDisableEnv = async (envZId: string) => {
    if (!sessionToken) return;
    setActionError(null);
    try {
      await disableZrokEnvironment(sessionToken, envZId);
      setConfirmDisableEnvId(null);
      setActionMessage(`Mediul ${envZId} a fost dezactivat.`);
      await refreshZrokData(sessionToken, duration);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Nu am putut dezactiva mediul.');
    }
  };

  const handleStartAppTunnel = async (mode: 'public' | 'private') => {
    if (!sessionToken || tunnelBusy) return;
    setTunnelBusy(true);
    setActionError(null);
    try {
      const info = await startZrokAppTunnel(sessionToken, mode);
      setAppTunnel(info);
      setActionMessage(
        info.publicUrl
          ? `Toată aplicația este acum expusă prin Zrok la ${info.publicUrl}`
          : 'Tunelul Zrok pentru aplicație a pornit.'
      );
      await refreshZrokData(sessionToken, duration);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Nu am putut porni tunelul Zrok al aplicației.'
      );
      const latest = await fetchZrokAppTunnel(sessionToken).catch(() => null);
      if (latest) setAppTunnel(latest);
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleStopAppTunnel = async () => {
    if (!sessionToken || tunnelBusy) return;
    setTunnelBusy(true);
    setActionError(null);
    try {
      const info = await stopZrokAppTunnel(sessionToken);
      setAppTunnel(info);
      setActionMessage('Tunelul Zrok pentru aplicație a fost oprit.');
      await refreshZrokData(sessionToken, duration);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Nu am putut opri tunelul Zrok al aplicației.'
      );
    } finally {
      setTunnelBusy(false);
    }
  };

  const handleCopyPublicUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      // Clipboard may be restricted in iframe
    }
  };

  const handleCleanupZrok = async (mode: 'app-and-dead' | 'strict-one') => {
    if (!sessionToken || cleaningZrok) return;
    setCleaningZrok(true);
    setActionError(null);
    setConfirmStrictCleanup(false);
    try {
      const result = await cleanupZrokAccount(sessionToken, mode);
      const removedShares = result.removedShares.filter((s) => s.success).length;
      const disabledEnvs = result.disabledEnvironments.filter((e) => e.success).length;
      const keptCount = result.keptShares.length;
      if (removedShares === 0 && disabledEnvs === 0) {
        setActionMessage(
          `Contul Zrok este deja curat (${keptCount} ${keptCount === 1 ? 'tunel activ păstrat' : 'tuneluri active păstrate'}).`
        );
      } else {
        setActionMessage(
          `Curățenie finalizată: închise ${removedShares} tuneluri și ${disabledEnvs} medii goale · păstrate ${keptCount} tuneluri active.`
        );
      }
      await refreshZrokData(sessionToken, duration);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Nu am putut curăța tunelurile Zrok.'
      );
    } finally {
      setCleaningZrok(false);
    }
  };

  const environments = useMemo(() => overview?.environments ?? [], [overview]);
  const allShares = useMemo<
    Array<ZrokShare & { shareToken: string; envHost: string; envZIdResolved: string }>
  >(() => {
    const items: Array<
      ZrokShare & { shareToken: string; envHost: string; envZIdResolved: string }
    > = [];
    for (const env of environments) {
      const envId = env.environment.zId;
      const envHost = env.environment.host || env.environment.description || envId;
      for (const share of env.shares ?? []) {
        const resolvedToken = share.shareToken || share.token || share.zId || '';
        const resolvedEndpoint =
          share.frontendEndpoint ||
          (Array.isArray(share.frontendEndpoints) ? share.frontendEndpoints[0] : undefined);
        items.push({
          ...share,
          shareToken: resolvedToken,
          frontendEndpoint: resolvedEndpoint,
          envHost,
          envZIdResolved: share.envZId || envId,
        });
      }
    }
    return items;
  }, [environments]);

  const samples = useMemo(() => accountMetrics?.samples ?? [], [accountMetrics]);
  const totals = useMemo(() => {
    let rx = 0;
    let tx = 0;
    for (const s of samples) {
      rx += s.rx ?? 0;
      tx += s.tx ?? 0;
    }
    return { rx, tx, total: rx + tx };
  }, [samples]);

  const shareModeSlices = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of allShares) {
      const mode = s.shareMode || 'public';
      counts.set(mode, (counts.get(mode) ?? 0) + 1);
    }
    return [
      { id: 'public', label: 'Public', value: counts.get('public') ?? 0, color: '#2563EB' },
      { id: 'private', label: 'Privat', value: counts.get('private') ?? 0, color: '#10B981' },
    ];
  }, [allShares]);

  const backendModeSlices = useMemo(() => {
    const palette = ['#2563EB', '#0EA5E9', '#10B981', '#F59E0B', '#64748B', '#8B5CF6'];
    const counts = new Map<string, number>();
    for (const s of allShares) {
      const mode = s.backendMode || 'proxy';
      counts.set(mode, (counts.get(mode) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([mode, count], idx) => ({
      id: mode,
      label: mode,
      value: count,
      color: palette[idx % palette.length],
    }));
  }, [allShares]);

  // Bandwidth SVG geometry
  const maxSampleBandwidth = useMemo(() => {
    const peak = Math.max(1, ...samples.map((s) => (s.rx ?? 0) + (s.tx ?? 0)));
    return peak;
  }, [samples]);

  if (!sessionToken) {
    const safeAppTunnelUrl = getSafeExternalUrl(appTunnel?.publicUrl ?? undefined);
    return (
      <div className="max-w-4xl mx-auto py-8 space-y-6">
        {(appTunnel?.status === 'running' || appTunnel?.status === 'starting') && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {appTunnel.status === 'starting'
                  ? 'Se pornește tunelul Zrok pentru întreaga aplicație...'
                  : 'Aplicația este expusă live prin Zrok'}
              </p>
              {safeAppTunnelUrl ? (
                <a
                  href={safeAppTunnelUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-sm font-mono font-semibold text-blue-600 dark:text-blue-400 hover:underline break-all"
                >
                  <span>{safeAppTunnelUrl}</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                  Share privat: {appTunnel.shareToken || 'se inițializează'}
                </p>
              )}
            </div>
            {safeAppTunnelUrl && (
              <button
                type="button"
                onClick={() => void handleCopyPublicUrl(safeAppTunnelUrl)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                {copiedUrl ? 'Copiat' : 'Copiază URL'}
              </button>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-blue-600 dark:text-blue-400 tracking-wide">
                Zrok Tuneluri & Medii
              </p>
              <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                Vizualizează mediile, share-urile și traficul tău Zrok în timp real.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
                Conectează-ți tokenul de cont Zrok pentru a inspecta toate tunelurile publice și
                private, consumul de bandă RX/TX, și pentru a opri sau curăța medii direct din
                panou.
              </p>
            </div>

            <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Tokenul Zrok este păstrat exclusiv în memoria sesiunii active pe server și este
                  trimis securizat prin antetul <span className="font-mono">X-TOKEN</span> către
                  controller-ul oficial zrok.io.
                </p>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Poți introduce direct Account Token-ul din consola Zrok (sau comanda{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  zrok enable &lt;token&gt;
                </span>
                ) ori valoarea{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  account_token
                </span>{' '}
                din <span className="font-mono">~/.zrok/environment.json</span>.
              </p>
            </div>
          </div>

          <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 flex flex-col justify-center">
            <form onSubmit={(e) => void handleConnect(e)} className="space-y-4">
              <div>
                <label
                  htmlFor="zrok-token-input"
                  className="block text-sm font-medium text-slate-900 dark:text-slate-100"
                >
                  Token cont Zrok
                </label>
                <div className="mt-2 relative">
                  <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <input
                    id="zrok-token-input"
                    type={showToken ? 'text' : 'password'}
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder="Introdu tokenul Zrok..."
                    autoComplete="off"
                    spellCheck={false}
                    required
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-10 pr-10 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((prev) => !prev)}
                    aria-label={showToken ? 'Ascunde tokenul' : 'Arată tokenul'}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    {showToken ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="zrok-controller-select"
                  className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5"
                >
                  Controller API Zrok
                </label>
                <select
                  id="zrok-controller-select"
                  value={controllerPref}
                  onChange={(e) => setControllerPref(e.target.value as ZrokControllerOption)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  <option value="auto">Auto-detectare (v1 / v2)</option>
                  <option value="v1">api-v1.zrok.io (API v1)</option>
                  <option value="v2">api-v2.zrok.io (API v2)</option>
                  <option value="legacy">api.zrok.io (API v1 clasic)</option>
                </select>
              </div>

              {connectError && (
                <div
                  role="alert"
                  className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
                >
                  {connectError}
                </div>
              )}

              <button
                type="submit"
                disabled={connecting || !tokenInput.trim()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium px-4 py-2.5 transition-colors"
              >
                {connecting ? 'Se verifică tokenul Zrok...' : 'Conectează Zrok'}
                {!connecting && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            {hasServerToken && (
              <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => void handleConnectServer()}
                  disabled={connecting}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium px-4 py-2.5 transition-colors"
                >
                  <Server className="w-4 h-4 text-slate-500" />
                  Folosește tokenul Zrok configurat pe server
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Zrok · Tuneluri, medii și trafic
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
            Controller activ: {controllerUsed} · {environments.length} medii · {allShares.length} share-uri
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
            {(['1h', '6h', '24h', '7d', '30d'] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDuration(d)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  duration === d
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {d}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void refreshZrokData(sessionToken, duration)}
            disabled={loadingData}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
            Actualizează
          </button>

          <button
            type="button"
            onClick={() => void handleDisconnect()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Deconectează Zrok
          </button>
        </div>
      </div>

      {actionMessage && (
        <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{actionMessage}</span>
          <button type="button" onClick={() => setActionMessage(null)} className="hover:underline">
            Închide
          </button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-2"
        >
          <span>{actionError}</span>
          <button type="button" onClick={() => setActionError(null)} className="hover:underline">
            Închide
          </button>
        </div>
      )}

      {/* Full-App Zrok Tunnel Control Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
              <Globe className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h3>Tunel Zrok pentru întreaga aplicație (NextDNS + AI + Zrok)</h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Expune serverul complet al aplicației prin Zrok cu un URL HTTPS dedicat sau prin acces privat criptat.
            </p>
            {appTunnel?.status === 'running' && (
              <div className="pt-1 flex flex-wrap items-center gap-3 text-xs">
                {getSafeExternalUrl(appTunnel.publicUrl ?? undefined) ? (
                  <a
                    href={getSafeExternalUrl(appTunnel.publicUrl ?? undefined)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono font-semibold text-blue-600 dark:text-blue-400 hover:underline break-all"
                  >
                    <span>{appTunnel.publicUrl}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                ) : (
                  <span className="font-mono text-slate-800 dark:text-slate-200">
                    Acces privat: zrok access private {appTunnel.shareToken}
                  </span>
                )}
                {appTunnel.publicUrl && (
                  <button
                    type="button"
                    onClick={() => void handleCopyPublicUrl(appTunnel.publicUrl!)}
                    className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedUrl ? 'Copiat' : 'Copiază URL'}
                  </button>
                )}
              </div>
            )}
            {appTunnel?.status === 'starting' && (
              <p className="text-xs text-blue-600 dark:text-blue-400 font-medium">
                Se inițializează mediul și tunelul Zrok...
              </p>
            )}
            {appTunnel?.status === 'error' && appTunnel.lastError && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{appTunnel.lastError}</p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {appTunnel?.status !== 'running' ? (
              <>
                <button
                  type="button"
                  disabled={tunnelBusy || appTunnel?.status === 'starting'}
                  onClick={() => void handleStartAppTunnel('public')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  {tunnelBusy ? 'Se pornește...' : 'Expune public prin Zrok'}
                </button>
                <button
                  type="button"
                  disabled={tunnelBusy || appTunnel?.status === 'starting'}
                  onClick={() => void handleStartAppTunnel('private')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  Expune privat
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={tunnelBusy}
                  onClick={() => void handleStartAppTunnel(appTunnel.shareMode)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${tunnelBusy ? 'animate-spin' : ''}`} />
                  Regenerează
                </button>
                <button
                  type="button"
                  disabled={tunnelBusy}
                  onClick={() => void handleStopAppTunnel()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  Oprește tunelul
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Medii active</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {environments.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Stații / containere înrolate
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Tuneluri / Shares</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-blue-600 dark:text-blue-400">
            {allShares.length}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Endpoint-uri publice și private
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Trafic ({duration})
          </p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {formatBytes(totals.total)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            RX {formatBytes(totals.rx)} · TX {formatBytes(totals.tx)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Stare cont Zrok</p>
          <p className="mt-2 text-lg font-semibold flex items-center gap-2">
            {overview?.accountLimited ? (
              <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400">
                <AlertCircle className="w-5 h-5" />
                Limitat
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-5 h-5" />
                Activ nominal
              </span>
            )}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {overview?.accountLimited ? 'Limită de bandă sau cotă atinsă' : 'Fără restricții active'}
          </p>
        </div>
      </div>

      {/* Bandwidth SVG Chart */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Consum de bandă Zrok (RX / TX)
            </h3>
            <div className="mt-1 flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" aria-hidden="true" />
                Recepție (RX)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" aria-hidden="true" />
                Transmisie (TX)
              </span>
            </div>
          </div>
          {hoveredSampleIdx !== null && samples[hoveredSampleIdx] && (
            <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
              RX: {formatBytes(samples[hoveredSampleIdx].rx ?? 0)} · TX:{' '}
              {formatBytes(samples[hoveredSampleIdx].tx ?? 0)}
            </div>
          )}
        </div>

        {loadingData && samples.length === 0 ? (
          <div className="h-52 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
        ) : samples.length === 0 ? (
          <div className="h-44 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
            <Activity className="w-5 h-5 text-slate-400 mb-2" />
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Nu există eșantioane de trafic Zrok pentru intervalul {duration}.
            </p>
          </div>
        ) : (
          <svg
            viewBox="0 0 900 200"
            className="w-full h-auto overflow-visible"
            onMouseLeave={() => setHoveredSampleIdx(null)}
          >
            {samples.map((sample, idx) => {
              const slotW = 860 / samples.length;
              const barW = Math.max(4, Math.min(24, slotW * 0.65));
              const x = 20 + idx * slotW + (slotW - barW) / 2;
              const rxH = ((sample.rx ?? 0) / maxSampleBandwidth) * 165;
              const txH = ((sample.tx ?? 0) / maxSampleBandwidth) * 165;
              const txY = 180 - txH;
              const rxY = txY - rxH;
              const hovered = hoveredSampleIdx === idx;
              return (
                <g
                  key={idx}
                  onMouseEnter={() => setHoveredSampleIdx(idx)}
                  className="cursor-crosshair"
                >
                  <rect x={20 + idx * slotW} y={10} width={slotW} height={175} fill="transparent" />
                  <rect
                    x={x}
                    y={rxY}
                    width={barW}
                    height={Math.max(0, rxH)}
                    rx={2}
                    fill="#2563EB"
                    opacity={hoveredSampleIdx === null || hovered ? 0.9 : 0.4}
                  />
                  <rect
                    x={x}
                    y={txY}
                    width={barW}
                    height={Math.max(0, txH)}
                    rx={2}
                    fill="#10B981"
                    opacity={hoveredSampleIdx === null || hovered ? 0.9 : 0.4}
                  />
                </g>
              );
            })}
            <line x1={20} x2={880} y1={180} y2={180} className="stroke-slate-200 dark:stroke-slate-800" />
          </svg>
        )}
      </section>

      {/* Distribution Rings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DonutRingChart
          title="Moduri de partajare (Share Mode)"
          subtitle="Proporția dintre tunelurile publice și cele private"
          slices={shareModeSlices}
          centerLabel="Shares"
          loading={loadingData && !overview}
        />
        <DonutRingChart
          title="Tipuri de backend Zrok"
          subtitle="Servicii expuse (proxy, web, tcpTunnel, udpTunnel)"
          slices={backendModeSlices}
          centerLabel="Backend"
          loading={loadingData && !overview}
        />
      </div>

      {/* Selected Share Metrics Inspector */}
      {selectedShareMetrics && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs space-y-1">
            <p className="font-semibold text-slate-900 dark:text-slate-100">
              Metrici share <span className="font-mono">{selectedShareMetrics.shareToken}</span> ({duration})
            </p>
            <p className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
              RX:{' '}
              {formatBytes(
                (selectedShareMetrics.metrics.samples ?? []).reduce((a, b) => a + (b.rx ?? 0), 0)
              )}{' '}
              · TX:{' '}
              {formatBytes(
                (selectedShareMetrics.metrics.samples ?? []).reduce((a, b) => a + (b.tx ?? 0), 0)
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSelectedShareMetrics(null)}
            className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
          >
            Închide
          </button>
        </section>
      )}

      {/* Shares Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Tuneluri și share-uri active
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Inspectează endpoint-urile publice, permite-le în NextDNS sau curăță tunelurile duplicate.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={cleaningZrok || loadingData}
              onClick={() => void handleCleanupZrok('app-and-dead')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              {cleaningZrok ? 'Se curăță...' : 'Curăță tunelurile duplicate'}
            </button>

            {allShares.length > 1 &&
              (!confirmStrictCleanup ? (
                <button
                  type="button"
                  disabled={cleaningZrok || loadingData}
                  onClick={() => setConfirmStrictCleanup(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-50 whitespace-nowrap"
                >
                  Păstrează strict 1 tunel
                </button>
              ) : (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 px-2.5 py-1 text-xs">
                  <span className="text-rose-700 dark:text-rose-300 font-medium">
                    Închizi toate celelalte?
                  </span>
                  <button
                    type="button"
                    disabled={cleaningZrok}
                    onClick={() => void handleCleanupZrok('strict-one')}
                    className="px-2 py-0.5 rounded bg-rose-600 text-white font-medium hover:bg-rose-700"
                  >
                    Confirmă
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmStrictCleanup(false)}
                    className="text-slate-600 dark:text-slate-300 hover:underline"
                  >
                    Nu
                  </button>
                </div>
              ))}
          </div>
        </div>

        {allShares.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Nu există share-uri active în acest cont Zrok. Pornește un tunel cu comanda{' '}
            <span className="font-mono">zrok share public ...</span> pe dispozitivul tău.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Token share</th>
                  <th className="py-3 px-5">Mediu</th>
                  <th className="py-3 px-5">Mod</th>
                  <th className="py-3 px-5">Endpoint</th>
                  <th className="py-3 px-5 text-right">Acțiuni</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {allShares.map((share) => {
                  const safeUrl = getSafeExternalUrl(share.frontendEndpoint);
                  const hostname = extractHostname(share.frontendEndpoint);
                  const unshareKey = `${share.envZIdResolved}:${share.shareToken}`;
                  const isConfirming = confirmUnshareKey === unshareKey;

                  return (
                    <tr key={unshareKey} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {share.shareToken}
                      </td>
                      <td className="py-3 px-5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {share.envHost}
                      </td>
                      <td className="py-3 px-5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {share.shareMode || 'public'} · {share.backendMode || 'proxy'}
                        {share.reserved ? ' · rezervat' : ''}
                      </td>
                      <td className="py-3 px-5 font-mono max-w-[260px] truncate">
                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            <span className="truncate">{safeUrl}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">
                            {share.backendProxyEndpoint || 'Privat (Access Token)'}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => void handleInspectShare(share.shareToken)}
                            className="text-blue-600 dark:text-blue-400 hover:underline font-medium"
                          >
                            Metrici
                          </button>
                          {hasNextDnsSession && hostname && onAllowNextDnsDomain && (
                            <button
                              type="button"
                              onClick={() => {
                                void onAllowNextDnsDomain(hostname).then(() =>
                                  setActionMessage(`Domeniul ${hostname} a fost permis în NextDNS.`)
                                );
                              }}
                              className="text-emerald-700 dark:text-emerald-400 hover:underline font-medium"
                            >
                              Permite în DNS
                            </button>
                          )}
                          {!isConfirming ? (
                            <button
                              type="button"
                              onClick={() => setConfirmUnshareKey(unshareKey)}
                              className="text-rose-600 dark:text-rose-400 hover:underline font-medium"
                            >
                              Oprește
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  void handleUnshare(share.envZIdResolved, share.shareToken)
                                }
                                className="px-2 py-1 rounded bg-rose-600 text-white font-medium"
                              >
                                Confirmă
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmUnshareKey(null)}
                                className="text-slate-500 hover:underline"
                              >
                                Nu
                              </button>
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Environments List */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Network className="w-4 h-4 text-slate-500" />
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Medii înrolate ({environments.length})
          </h3>
        </div>
        {environments.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Niciun mediu activ găsit pe acest token Zrok.
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {environments.map((envItem) => {
              const e = envItem.environment;
              const isConfirming = confirmDisableEnvId === e.zId;
              return (
                <li
                  key={e.zId}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-4 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="font-medium text-slate-900 dark:text-slate-100">
                      {e.description || e.host || e.zId}
                    </p>
                    <p className="font-mono text-slate-500 dark:text-slate-400">
                      zId: {e.zId}
                      {e.host ? ` · host: ${e.host}` : ''}
                      {e.address ? ` · ip: ${e.address}` : ''}
                      {` · ${(envItem.shares ?? []).length} shares`}
                    </p>
                  </div>
                  <div className="shrink-0">
                    {!isConfirming ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDisableEnvId(e.zId)}
                        className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline font-medium"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Dezactivează
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleDisableEnv(e.zId)}
                          className="px-2.5 py-1 rounded bg-rose-600 text-white font-medium"
                        >
                          Confirmă dezactivarea
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDisableEnvId(null)}
                          className="text-slate-500 hover:underline"
                        >
                          Anulează
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
