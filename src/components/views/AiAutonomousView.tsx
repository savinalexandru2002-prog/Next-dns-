import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Bot,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Globe,
  Play,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import {
  allowTermuxTunnelInNextDns,
  checkTermuxTunnelStatus,
  fetchAiCatalog,
  runAutonomousCycle,
  runAutonomousSetup,
} from '../../services/nextdnsClient';
import { useFirebase } from '../FirebaseProvider';
import type {
  AiAutonomousCycleResponse,
  AiAutonomousSetupResponse,
  KnownAiService,
  NextDnsProfileSummary,
  TermuxTunnelStatusResponse,
} from '../../types/nextdns';

interface AiAutonomousViewProps {
  sessionToken: string;
  profiles: NextDnsProfileSummary[];
  selectedProfileId: string;
  onSelectProfile?: (profileId: string) => void;
  onRefreshProfiles?: () => Promise<void>;
  onAccountUpdated: () => Promise<void>;
}

const PRESET_OPTIONS = [
  {
    id: 'echilibrat' as const,
    title: 'Echilibrat & Rapid',
    description:
      'Activează filtrele esențiale de securitate, OISD + NextDNS Recommended, CNAME flattening și Cache Boost fără a bloca site-uri uzuale.',
  },
  {
    id: 'fortareata' as const,
    title: 'Fortăreață Maximă',
    description:
      'Activează toate protecțiile anti-amenințări (inclusiv NRD, DGA, DDNS), HaGeZi Pro + OISD, blocare telemetrie OS și anonimizare IP.',
  },
  {
    id: 'familie' as const,
    title: 'Familie & Protecție',
    description:
      'Optimizează securitatea completă împreună cu SafeSearch, blocare bypass DNS și filtrare strictă a conținutului sensibil.',
  },
];

export function AiAutonomousView({
  sessionToken,
  profiles,
  selectedProfileId,
  onSelectProfile,
  onRefreshProfiles,
  onAccountUpdated,
}: AiAutonomousViewProps) {
  const [catalog, setCatalog] = useState<KnownAiService[]>([]);
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [targetProfileId, setTargetProfileId] = useState<string>(selectedProfileId);
  const [preset, setPreset] = useState<'echilibrat' | 'fortareata' | 'familie'>('echilibrat');
  const [aiPolicy, setAiPolicy] = useState<'allow-known' | 'neutral' | 'block-all'>('allow-known');
  const [customGoal, setCustomGoal] = useState('');
  const [autoApply, setAutoApply] = useState(true);

  const [runningSetup, setRunningSetup] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [setupSuccessNotice, setSetupSuccessNotice] = useState<string | null>(null);
  const [setupResult, setSetupResult] = useState<AiAutonomousSetupResponse | null>(null);

  // Keep targetProfileId in sync with parent when it changes
  useEffect(() => {
    if (selectedProfileId) {
      setTargetProfileId(selectedProfileId);
    }
  }, [selectedProfileId]);

  // Continuous Autonomous Monitor Loop
  const [autopilotIntervalMin, setAutopilotIntervalMin] = useState<number>(0);
  const [runningCycle, setRunningCycle] = useState(false);
  const [cycleHistory, setCycleHistory] = useState<AiAutonomousCycleResponse[]>([]);
  const [cycleError, setCycleError] = useState<string | null>(null);

  const {
    user,
    aiRuns,
    savedPresets,
    signInWithGoogle,
    persistAiRun,
    persistPreset,
    removePreset,
  } = useFirebase();

  const [presetTitle, setPresetTitle] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [refreshingProfilesLocal, setRefreshingProfilesLocal] = useState(false);

  // Termux Cloudflare Tunnel quick-access & SSL repair
  const [termuxUrl, setTermuxUrl] = useState<string>(() => {
    try {
      return (
        localStorage.getItem('nextdns_termux_url') ||
        'https://bizarre-rotation-batteries-presenting.trycloudflare.com'
      );
    } catch {
      return 'https://bizarre-rotation-batteries-presenting.trycloudflare.com';
    }
  });
  const [termuxStatus, setTermuxStatus] = useState<TermuxTunnelStatusResponse | null>(null);
  const [checkingTermux, setCheckingTermux] = useState(false);
  const [authorizingTermux, setAuthorizingTermux] = useState(false);
  const [termuxMessage, setTermuxMessage] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('nextdns_termux_url', termuxUrl);
    } catch {
      // ignore
    }
  }, [termuxUrl]);

  const handleCheckTermux = async (overrideUrl?: string) => {
    const target = (overrideUrl ?? termuxUrl).trim();
    if (!target || checkingTermux) return;
    setCheckingTermux(true);
    try {
      const status = await checkTermuxTunnelStatus(target);
      setTermuxStatus(status);
    } catch {
      setTermuxStatus({
        online: false,
        httpStatus: 0,
        url: target,
        error: 'Nu am putut verifica tunelul Termux.',
      });
    } finally {
      setCheckingTermux(false);
    }
  };

  const handleAuthorizeTermuxAll = async () => {
    if (authorizingTermux || !termuxUrl.trim()) return;
    setAuthorizingTermux(true);
    setTermuxMessage(null);
    try {
      const res = await allowTermuxTunnelInNextDns(sessionToken, {
        url: termuxUrl.trim(),
        scope: 'all',
        profileId: targetProfileId || selectedProfileId,
      });
      await onAccountUpdated();
      const okCount = res.results.filter((r) => r.success).length;
      setTermuxMessage(
        `Autorizat pe ${res.targetsCount} profiluri (${okCount} reguli aplicate). BlockPage dezactivat și *.trycloudflare.com permis pentru a elimina eroarea SSL „Conexiunea nu este privată”.`
      );
      void handleCheckTermux();
    } catch (err) {
      setTermuxMessage(
        err instanceof Error ? err.message : 'Eroare la autorizarea tunelului Termux.'
      );
    } finally {
      setAuthorizingTermux(false);
    }
  };

  useEffect(() => {
    fetchAiCatalog()
      .then(setCatalog)
      .catch(() => setCatalog([]));
  }, []);

  const handleRefreshProfilesClick = async () => {
    if (refreshingProfilesLocal) return;
    setRefreshingProfilesLocal(true);
    try {
      if (onRefreshProfiles) {
        await onRefreshProfiles();
      }
    } finally {
      setRefreshingProfilesLocal(false);
    }
  };

  const executeSetup = async () => {
    if (runningSetup) return;
    setRunningSetup(true);
    setSetupError(null);
    setSetupSuccessNotice(null);

    const effectiveProfileId = targetProfileId || selectedProfileId;

    try {
      const res = await runAutonomousSetup(sessionToken, {
        scope,
        profileId: effectiveProfileId,
        preset,
        aiServicesPolicy: aiPolicy,
        customGoal: customGoal.trim(),
        autoApply,
        termuxTunnelUrl: termuxUrl.trim(),
      });

      if (res && res.plan) {
        setSetupResult(res);
        if (res.autoApplied) {
          await onAccountUpdated();
          const count = res.executionResults?.filter((r) => r?.applied).length ?? 0;
          setSetupSuccessNotice(
            `Consiliul AI a configurat cu succes contul! ${count} acțiuni aplicate direct în NextDNS.`
          );
        } else {
          setSetupSuccessNotice('Planul autonom a fost generat în mod previzualizare.');
        }

        if (user && res.plan?.overallStrategy) {
          const activeProfileName =
            profiles.find((p) => p.id === effectiveProfileId)?.name || effectiveProfileId;
          await persistAiRun({
            profileId: effectiveProfileId,
            profileName: activeProfileName,
            preset,
            aiPolicy,
            overallStrategy: res.plan.overallStrategy,
            appliedCount: res.executionResults?.filter((r) => r?.applied).length ?? 0,
          });
        }
      } else {
        throw new Error('Răspunsul consiliului AI a fost incomplet.');
      }
    } catch (err) {
      setSetupError(
        err instanceof Error ? err.message : 'Nu am putut finaliza configurarea autonomă.'
      );
    } finally {
      setRunningSetup(false);
    }
  };

  const handleSavePreset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !presetTitle.trim() || savingPreset) return;
    setSavingPreset(true);
    try {
      await persistPreset({
        title: presetTitle.trim(),
        goal: customGoal.trim() || `Strategie ${preset} (${aiPolicy})`,
        preset,
        aiPolicy,
      });
      setPresetTitle('');
    } finally {
      setSavingPreset(false);
    }
  };

  const executeCycle = async () => {
    if (runningCycle || !selectedProfileId) return;
    setRunningCycle(true);
    setCycleError(null);
    try {
      const res = await runAutonomousCycle(sessionToken, selectedProfileId);
      setCycleHistory((prev) => [res, ...prev].slice(0, 12));
      if (res.blockedDomains.length > 0) {
        await onAccountUpdated();
      }
    } catch (err) {
      setCycleError(
        err instanceof Error ? err.message : 'Ciclul de monitorizare autonomă a eșuat.'
      );
      setAutopilotIntervalMin(0);
    } finally {
      setRunningCycle(false);
    }
  };

  useEffect(() => {
    if (autopilotIntervalMin <= 0) return;
    const ms = autopilotIntervalMin * 60 * 1000;
    const timer = window.setInterval(() => {
      void executeCycle();
    }, ms);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autopilotIntervalMin, selectedProfileId, sessionToken]);

  const appliedSuccessCount =
    setupResult?.executionResults?.filter((r) => r?.applied).length ?? 0;
  const appliedFailCount =
    setupResult?.executionResults?.filter((r) => r && !r.applied).length ?? 0;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Configurare autonomă AI pentru întregul cont NextDNS
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Consiliul format din 4 agenți AI analizează profilurile, jurnalele recente și serviciile AI
          cunoscute, apoi aplică autonom setările de securitate, blocklists, performanță și liste.
        </p>
      </div>

      {setupSuccessNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-xs text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3 shadow-xs"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-medium">{setupSuccessNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setSetupSuccessNotice(null)}
            className="text-emerald-600 dark:text-emerald-400 hover:text-emerald-900 dark:hover:text-emerald-100 text-xs font-semibold"
          >
            Închide
          </button>
        </div>
      )}

      {/* Main Orchestrator Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Scope & Preset */}
          <div className="lg:col-span-7 space-y-5">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  1. Acoperire în cont
                </p>
                {onRefreshProfiles && (
                  <button
                    type="button"
                    onClick={() => void handleRefreshProfilesClick()}
                    disabled={refreshingProfilesLocal}
                    className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                    title="Verifică profilurile noi din contul NextDNS"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingProfilesLocal ? 'animate-spin' : ''}`} />
                    <span>Reîncarcă profiluri</span>
                  </button>
                )}
              </div>

              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    scope === 'all'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Tot contul ({profiles.length} profiluri)
                </button>
                <button
                  type="button"
                  onClick={() => setScope('current')}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    scope === 'current'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Un singur profil
                </button>
              </div>

              {scope === 'current' && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <label htmlFor="ai-target-profile" className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Profil selectat:
                  </label>
                  <select
                    id="ai-target-profile"
                    value={targetProfileId}
                    onChange={(e) => {
                      setTargetProfileId(e.target.value);
                      onSelectProfile?.(e.target.value);
                    }}
                    className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.id})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
                2. Profil de strategie autonomă
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {PRESET_OPTIONS.map((opt) => {
                  const selected = preset === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPreset(opt.id)}
                      className={`text-left rounded-lg border p-3.5 transition-colors ${
                        selected
                          ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {opt.title}
                      </p>
                      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 mt-1">
                        {opt.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="ai-custom-goal"
                className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-2"
              >
                3. Obiectiv personalizat (opțional)
              </label>
              <textarea
                id="ai-custom-goal"
                rows={2}
                value={customGoal}
                onChange={(e) => setCustomGoal(e.target.value)}
                placeholder="Ex: Păstrează jurnalele anonime fără IP, blochează telemetria Windows/Samsung și asigură acces complet pentru ChatGPT și Claude..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          {/* Known AI Services Policy + Auto-apply */}
          <div className="lg:col-span-5 flex flex-col justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Politică pentru toți cei 10 AI cunoscuți
                </p>
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                  10 AI
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Gestionează automat accesul și listele pentru ChatGPT, Claude, Gemini, Perplexity, Copilot, Grok, DeepSeek, Midjourney, Mistral și Meta AI.
              </p>

              <div className="mt-3 flex flex-wrap gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                {(
                  [
                    { id: 'allow-known', label: 'Permite toți' },
                    { id: 'neutral', label: 'Păstrează actual' },
                    { id: 'block-all', label: 'Blochează toți' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setAiPolicy(item.id)}
                    className={`flex-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      aiPolicy === item.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {/* 10 AI Badges */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {[
                  'ChatGPT',
                  'Claude',
                  'Gemini',
                  'Perplexity',
                  'Copilot',
                  'Grok',
                  'DeepSeek',
                  'Midjourney',
                  'Mistral',
                  'Meta AI',
                ].map((name) => (
                  <span
                    key={name}
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border transition-colors ${
                      aiPolicy === 'allow-known'
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                        : aiPolicy === 'block-all'
                          ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                          : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {name}
                  </span>
                ))}
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                    Execuție autonomă directă
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Aplică imediat toate setările în API-ul NextDNS
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoApply}
                  onClick={() => setAutoApply((prev) => !prev)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    autoApply ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transform transition-transform ${
                      autoApply ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <button
                type="button"
                onClick={() => void executeSetup()}
                disabled={runningSetup}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium px-4 py-2.5 transition-colors"
              >
                {runningSetup ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Consiliul AI configurează contul...
                  </>
                ) : (
                  <>
                    <Bot className="w-4 h-4" />
                    {autoApply
                      ? 'Configurează totul autonom acum'
                      : 'Generează plan fără aplicare'}
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        {setupError && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{setupError}</span>
          </div>
        )}
      </section>

      {/* Termux Pages & Cloudflare SSL Bypass Card */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Terminal className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                Acces Pagini Termux & Reparare SSL (`trycloudflare.com`)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Păstrează accesul direct către paginile din Termux fără eroarea „Conexiunea nu este privată” (dezactivează BlockPage pe HTTPS și autorizează *.trycloudflare.com în NextDNS).
              </p>
            </div>
          </div>

          {termuxStatus && (
            <span
              className={`text-xs font-mono px-2.5 py-1 rounded border ${
                termuxStatus.online
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300'
              }`}
            >
              {termuxStatus.online
                ? `ONLINE · HTTP ${termuxStatus.httpStatus}${termuxStatus.latencyMs ? ` (${termuxStatus.latencyMs}ms)` : ''}`
                : `OFFLINE / HTTP ${termuxStatus.httpStatus || 'ERR'}`}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-slate-500 dark:text-slate-400">Tuneluri salvate:</span>
          {[
            'https://bizarre-rotation-batteries-presenting.trycloudflare.com',
            'https://honor-congratulations-scholar-von.trycloudflare.com',
          ].map((presetUrl) => (
            <button
              key={presetUrl}
              type="button"
              onClick={() => {
                setTermuxUrl(presetUrl);
                void handleCheckTermux(presetUrl);
              }}
              className={`px-2.5 py-1 rounded border font-mono transition-colors truncate max-w-xs ${
                termuxUrl === presetUrl
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              {presetUrl.replace('https://', '')}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="url"
              value={termuxUrl}
              onChange={(e) => setTermuxUrl(e.target.value)}
              placeholder="https://....trycloudflare.com"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCheckTermux()}
              disabled={checkingTermux}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingTermux ? 'animate-spin' : ''}`} />
              Verifică stare
            </button>

            <button
              type="button"
              onClick={() => void handleAuthorizeTermuxAll()}
              disabled={authorizingTermux}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {authorizingTermux ? 'Se aplică...' : 'Permite în NextDNS & Repară SSL'}
            </button>

            {termuxUrl.trim() && (
              <a
                href={termuxUrl.startsWith('http') ? termuxUrl : `https://${termuxUrl}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white whitespace-nowrap"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Deschide Termux
              </a>
            )}
          </div>
        </div>

        {termuxMessage && (
          <p className="text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/60 rounded-lg px-3.5 py-2.5">
            {termuxMessage}
          </p>
        )}
      </section>

      {/* AI Execution Results */}
      {setupResult && (
        <div className="space-y-6">
          {/* Strategy Summary */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-2">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Strategia aplicată de Consiliul AI
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {setupResult.autoApplied
                  ? `${appliedSuccessCount} modificări aplicate${appliedFailCount > 0 ? ` · ${appliedFailCount} erori` : ''}`
                  : 'Mod previzualizare'}
              </span>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {setupResult.plan.overallStrategy}
            </p>
          </section>

          {/* 4 AI Agents Reports */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {setupResult.plan.agentReports.map((agent, idx) => {
              const Icon = [ShieldCheck, Sliders, Cpu, Bot][idx % 4];
              return (
                <div
                  key={`${agent.agentName}-${idx}`}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2 text-blue-600 dark:text-blue-400 mb-2">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {agent.agentName}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2">
                      {agent.role}
                    </p>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {agent.findings}
                    </p>
                  </div>
                  <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                    {agent.actionsSummary}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Detailed API Execution Audit */}
          {setupResult.executionResults.length > 0 && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Jurnal de execuție autonomă în NextDNS
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {setupResult.executionResults.length} operațiuni
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-5">Profil</th>
                      <th className="py-2.5 px-5">Secțiune</th>
                      <th className="py-2.5 px-5">Modificare aplicată</th>
                      <th className="py-2.5 px-5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {setupResult.executionResults.map((step, i) => (
                      <tr key={`${step.profileId}-${step.area}-${i}`}>
                        <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {step.profileName} <span className="font-mono text-slate-400">({step.profileId})</span>
                        </td>
                        <td className="py-2.5 px-5 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {step.area}
                        </td>
                        <td className="py-2.5 px-5 font-mono text-slate-800 dark:text-slate-200">
                          {step.detail}
                        </td>
                        <td className="py-2.5 px-5 text-right whitespace-nowrap">
                          {step.applied ? (
                            <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Aplicat
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-medium text-rose-600 dark:text-rose-400">
                              <AlertCircle className="w-3.5 h-3.5" />
                              {step.error || 'Eșuat'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Continuous Autonomous Monitor Loop */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Autopilot continuu pe jurnalele profilului ({selectedProfileId})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Scanează periodic cererile DNS recente și blochează automat domeniile de telemetrie sau
              amenințările noi scăpate de filtre.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {[
                { min: 0, label: 'Oprit' },
                { min: 2, label: '2 min' },
                { min: 5, label: '5 min' },
                { min: 15, label: '15 min' },
              ].map((opt) => (
                <button
                  key={opt.min}
                  type="button"
                  onClick={() => setAutopilotIntervalMin(opt.min)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    autopilotIntervalMin === opt.min
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void executeCycle()}
              disabled={runningCycle}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
            >
              {runningCycle ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Scanează...
                </>
              ) : autopilotIntervalMin > 0 ? (
                <>
                  <Square className="w-3.5 h-3.5 text-emerald-600" />
                  Rulează ciclu acum
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Rulează ciclu acum
                </>
              )}
            </button>
          </div>
        </div>

        {cycleError && (
          <p className="text-xs text-rose-600 dark:text-rose-400">{cycleError}</p>
        )}

        {cycleHistory.filter(Boolean).length > 0 && (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-2">
            {cycleHistory.filter(Boolean).map((item, idx) => {
              const ts = item?.timestamp ? new Date(item.timestamp).toLocaleTimeString('ro-RO') : '';
              const blockedCount = item?.blockedDomains?.length ?? 0;
              const verdict = item?.verdict || '';
              return (
                <li key={`${item?.timestamp || idx}-${idx}`} className="py-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    <span>{ts}</span>
                    <span>{blockedCount} domenii blocate automat</span>
                  </div>
                  <p className="text-slate-800 dark:text-slate-200">{verdict}</p>
                  {item?.blockedDomains && item.blockedDomains.length > 0 && (
                    <p className="font-mono text-rose-600 dark:text-rose-400">
                      {item.blockedDomains
                        .filter(Boolean)
                        .map((b) => `${b?.domain || 'domeniu'} (${b?.reason || 'blocat'})`)
                        .join(' · ')}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Persisted Firestore Saved Presets & History */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Preseturi și istoric salvate în cloud
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Salvează obiectivele tale autonome și consultă configurările anterioare sincronizate în Firestore.
            </p>
          </div>
          {!user && (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-700 transition-colors whitespace-nowrap"
            >
              Conectează cu Google
            </button>
          )}
        </div>

        {user && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Saved Presets */}
            <div className="space-y-3">
              <form onSubmit={(e) => void handleSavePreset(e)} className="flex gap-2">
                <input
                  type="text"
                  value={presetTitle}
                  onChange={(e) => setPresetTitle(e.target.value)}
                  placeholder="Nume preset (ex: Mod lucru cu AI activ)..."
                  maxLength={100}
                  className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <button
                  type="submit"
                  disabled={savingPreset || !presetTitle.trim()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white whitespace-nowrap shrink-0"
                >
                  <Bookmark className="w-3.5 h-3.5" />
                  Salvează
                </button>
              </form>

              {savedPresets.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  Niciun preset salvat încă.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {savedPresets.map((sp) => (
                    <li key={sp.id} className="py-2.5 flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setPreset(sp.preset);
                          setAiPolicy(sp.aiPolicy);
                          setCustomGoal(sp.goal);
                        }}
                        className="text-left min-w-0"
                      >
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400">
                          {sp.title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-sm">
                          {sp.preset} · {sp.aiPolicy} · {sp.goal}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => void removePreset(sp.id)}
                        aria-label={`Șterge ${sp.title}`}
                        className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 shrink-0 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Persisted AI Runs */}
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Ultimele rulări autonome salvate ({aiRuns.length})
              </p>
              {aiRuns.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
                  Rulările autonome vor apărea automat aici după autentificarea cu Google.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-64 overflow-y-auto">
                  {aiRuns.slice(0, 8).map((run) => (
                    <li key={run.id} className="py-2.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>
                          {run.profileName} · {run.preset}
                        </span>
                        <span>{run.appliedCount} modificări</span>
                      </div>
                      <p className="text-slate-800 dark:text-slate-200 line-clamp-2">
                        {run.overallStrategy}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
