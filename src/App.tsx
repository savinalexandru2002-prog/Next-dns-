import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  Globe,
  Laptop,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  Network,
  RefreshCw,
  ScrollText,
  Shield,
  Sliders,
  Sun,
  UserCircle2,
  X,
} from 'lucide-react';
import { AppErrorBoundary, FirebaseProvider, useFirebase } from './components/FirebaseProvider';
import { TokenConnectView } from './components/TokenConnectView';
import { AiAutonomousView } from './components/views/AiAutonomousView';
import { DevicesView } from './components/views/DevicesView';
import { DomainsView } from './components/views/DomainsView';
import { LiveLogsView } from './components/views/LiveLogsView';
import { OverviewView } from './components/views/OverviewView';
import { RulesView } from './components/views/RulesView';
import { ZrokView } from './components/views/ZrokView';
import {
  ApiError,
  addToDomainList,
  checkSessionStatus,
  connectWithApiKey,
  connectWithServerKey,
  disconnectSession,
  fetchAllAnalytics,
  fetchProfileDetail,
  fetchProfiles,
  removeFromDomainList,
  toggleDomainListEntry,
  updatePrivacySettings,
  updateSecuritySettings,
} from './services/nextdnsClient';
import type { ProfileAnalyticsBundle } from './services/nextdnsClient';
import type {
  DashboardSection,
  NextDnsProfileDetail,
  NextDnsProfileSummary,
  NextDnsSecuritySettings,
  TimeRangeOption,
} from './types/nextdns';

const NAV_ITEMS: Array<{
  id: DashboardSection;
  label: string;
  shortLabel: string;
  icon: typeof Activity;
  badge?: string;
}> = [
  { id: 'overview', label: 'Prezentare vizuală', shortLabel: 'Prezentare', icon: Activity },
  { id: 'domains', label: 'Domenii & destinații', shortLabel: 'Domenii', icon: Globe },
  { id: 'devices', label: 'Dispozitive & protocoale', shortLabel: 'Dispozitive', icon: Laptop },
  { id: 'logs', label: 'Jurnal timp real', shortLabel: 'Jurnal Live', icon: ScrollText },
  { id: 'rules', label: 'Reguli & securitate', shortLabel: 'Reguli', icon: Shield },
  { id: 'ai', label: 'Consiliu AI Autonom', shortLabel: 'AI Autonom', icon: Bot, badge: '10 AI' },
  { id: 'zrok', label: 'Zrok Tuneluri', shortLabel: 'Zrok', icon: Network },
];

const TIME_RANGES: Array<{ id: TimeRangeOption; label: string }> = [
  { id: '-1h', label: '1 oră' },
  { id: '-24h', label: '24 ore' },
  { id: '-7d', label: '7 zile' },
  { id: '-30d', label: '30 zile' },
];

function DashboardApp({
  darkMode,
  setDarkMode,
  timeRange,
  setTimeRange,
}: {
  darkMode: boolean;
  setDarkMode: React.Dispatch<React.SetStateAction<boolean>>;
  timeRange: TimeRangeOption;
  setTimeRange: React.Dispatch<React.SetStateAction<TimeRangeOption>>;
}) {
  const { user, authBusy, signInWithGoogle, signOutGoogle, persistPreferences } = useFirebase();

  // Dynamic UI Scaling (0% - 100%, default 70% for compact phone readability)
  const [scaleValue, setScaleValue] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('nextdns_scale_pct');
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return 70;
  });

  useEffect(() => {
    // 0% -> 9.5px, 70% -> ~14px, 100% -> 16px
    const minSize = 9.5;
    const maxSize = 16.0;
    const calculated = minSize + (scaleValue / 100) * (maxSize - minSize);
    document.documentElement.style.fontSize = `${calculated.toFixed(2)}px`;
    try {
      localStorage.setItem('nextdns_scale_pct', String(scaleValue));
    } catch {
      // ignore
    }
  }, [scaleValue]);

  const [hasServerKey, setHasServerKey] = useState(false);
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<NextDnsProfileSummary[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const [profileDetail, setProfileDetail] = useState<NextDnsProfileDetail | null>(null);

  const [activeSection, setActiveSection] = useState<DashboardSection>('overview');
  const [preLoginView, setPreLoginView] = useState<'nextdns' | 'zrok'>('nextdns');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  const [analytics, setAnalytics] = useState<ProfileAnalyticsBundle | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [refreshingProfiles, setRefreshingProfiles] = useState(false);

  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Sync .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [darkMode]);

  // Check if server has pre-configured NEXTDNS_API_KEY
  useEffect(() => {
    checkSessionStatus()
      .then((res) => setHasServerKey(res.hasServerKey))
      .catch(() => setHasServerKey(false));
  }, []);

  // Auto-dismiss feedback toast
  useEffect(() => {
    if (!feedbackBanner) return;
    const timer = window.setTimeout(() => setFeedbackBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner]);

  const handleSessionExpired = useCallback(() => {
    setSessionToken(null);
    setProfiles([]);
    setSelectedProfileId('');
    setProfileDetail(null);
    setAnalytics(null);
    setConnectError('Sesiunea a expirat. Te rugăm să introduci din nou tokenul NextDNS.');
  }, []);

  const loadDataForProfile = useCallback(
    async (token: string, profileId: string, range: TimeRangeOption, deviceId: string) => {
      if (!token || !profileId) return;
      setLoadingAnalytics(true);
      setLoadingProfile(true);
      setDashboardError(null);

      try {
        const [bundle, detail] = await Promise.all([
          fetchAllAnalytics(token, profileId, range, deviceId || undefined),
          fetchProfileDetail(token, profileId),
        ]);
        setAnalytics(bundle);
        setProfileDetail(detail);
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          handleSessionExpired();
          return;
        }
        setDashboardError(
          err instanceof Error ? err.message : 'Nu am putut încărca datele din NextDNS.'
        );
      } finally {
        setLoadingAnalytics(false);
        setLoadingProfile(false);
      }
    },
    [handleSessionExpired]
  );

  useEffect(() => {
    if (sessionToken && selectedProfileId) {
      void loadDataForProfile(sessionToken, selectedProfileId, timeRange, selectedDeviceId);
    }
  }, [sessionToken, selectedProfileId, timeRange, selectedDeviceId, loadDataForProfile]);

  const handleConnectToken = async (apiKey: string) => {
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await connectWithApiKey(apiKey);
      if (!res.profiles || res.profiles.length === 0) {
        setConnectError('Nu s-a găsit niciun profil NextDNS în acest cont.');
        return;
      }
      setSessionToken(res.sessionToken);
      setProfiles(res.profiles);
      setSelectedProfileId(res.profiles[0].id);
      setSelectedDeviceId('');
      setActiveSection('overview');
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Token invalid sau eroare de rețea.');
    } finally {
      setConnecting(false);
    }
  };

  const handleConnectServerKey = async () => {
    setConnecting(true);
    setConnectError(null);
    try {
      const res = await connectWithServerKey();
      if (!res.profiles || res.profiles.length === 0) {
        setConnectError('Nu s-a găsit niciun profil în contul configurat pe server.');
        return;
      }
      setSessionToken(res.sessionToken);
      setProfiles(res.profiles);
      setSelectedProfileId(res.profiles[0].id);
      setSelectedDeviceId('');
      setActiveSection('overview');
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Eroare la conectare.');
    } finally {
      setConnecting(false);
    }
  };

  const handleRefreshProfilesList = async () => {
    if (!sessionToken || refreshingProfiles) return;
    setRefreshingProfiles(true);
    try {
      const updated = await fetchProfiles(sessionToken);
      if (updated && updated.length > 0) {
        setProfiles(updated);
        // If current profile was removed or none selected, pick first
        if (!updated.some((p: NextDnsProfileSummary) => p.id === selectedProfileId)) {
          setSelectedProfileId(updated[0].id);
        }
        setFeedbackBanner(`Lista de profiluri a fost actualizată (${updated.length} profiluri).`);
      }
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Nu am putut actualiza profilurile.');
    } finally {
      setRefreshingProfiles(false);
    }
  };

  const handleDisconnect = async () => {
    if (sessionToken) {
      try {
        await disconnectSession(sessionToken);
      } catch {
        // Ignore network errors on logout
      }
    }
    setSessionToken(null);
    setProfiles([]);
    setSelectedProfileId('');
    setProfileDetail(null);
    setAnalytics(null);
    setSelectedDeviceId('');
    setConnectError(null);
    setDashboardError(null);
  };

  const refreshCurrentProfileDetail = async () => {
    if (!sessionToken || !selectedProfileId) return;
    const detail = await fetchProfileDetail(sessionToken, selectedProfileId);
    setProfileDetail(detail);
  };

  const handleQuickBlockDomain = async (domain: string) => {
    if (!sessionToken || !selectedProfileId) return;
    try {
      await addToDomainList(sessionToken, selectedProfileId, 'denylist', domain);
      setFeedbackBanner(`Domeniul ${domain} a fost adăugat în Denylist.`);
      await refreshCurrentProfileDetail();
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Eroare la blocarea domeniului.');
    }
  };

  const handleQuickAllowDomain = async (domain: string) => {
    if (!sessionToken || !selectedProfileId) return;
    try {
      await addToDomainList(sessionToken, selectedProfileId, 'allowlist', domain);
      setFeedbackBanner(`Domeniul ${domain} a fost adăugat în Allowlist.`);
      await refreshCurrentProfileDetail();
    } catch (err) {
      setDashboardError(err instanceof Error ? err.message : 'Eroare la permiterea domeniului.');
    }
  };

  const handleToggleSecurity = async (key: keyof NextDnsSecuritySettings, value: boolean) => {
    if (!sessionToken || !selectedProfileId) return;
    await updateSecuritySettings(sessionToken, selectedProfileId, { [key]: value });
    setProfileDetail((prev) =>
      prev
        ? {
            ...prev,
            security: { ...(prev.security ?? {}), [key]: value },
          }
        : prev
    );
    setFeedbackBanner('Setarea de securitate a fost actualizată.');
  };

  const handleTogglePrivacy = async (
    key: 'disguisedTrackers' | 'allowAffiliate',
    value: boolean
  ) => {
    if (!sessionToken || !selectedProfileId) return;
    await updatePrivacySettings(sessionToken, selectedProfileId, { [key]: value });
    setProfileDetail((prev) =>
      prev
        ? {
            ...prev,
            privacy: { ...(prev.privacy ?? {}), [key]: value },
          }
        : prev
    );
    setFeedbackBanner('Setarea de confidențialitate a fost actualizată.');
  };

  const handleAddListDomain = async (listType: 'denylist' | 'allowlist', domain: string) => {
    if (!sessionToken || !selectedProfileId) return;
    await addToDomainList(sessionToken, selectedProfileId, listType, domain);
    await refreshCurrentProfileDetail();
    setFeedbackBanner(
      `${domain} a fost adăugat în ${listType === 'denylist' ? 'Denylist' : 'Allowlist'}.`
    );
  };

  const handleToggleListEntry = async (
    listType: 'denylist' | 'allowlist',
    domain: string,
    active: boolean
  ) => {
    if (!sessionToken || !selectedProfileId) return;
    await toggleDomainListEntry(sessionToken, selectedProfileId, listType, domain, active);
    await refreshCurrentProfileDetail();
  };

  const handleRemoveListEntry = async (listType: 'denylist' | 'allowlist', domain: string) => {
    if (!sessionToken || !selectedProfileId) return;
    await removeFromDomainList(sessionToken, selectedProfileId, listType, domain);
    await refreshCurrentProfileDetail();
    setFeedbackBanner(`${domain} a fost eliminat.`);
  };

  const activeProfile = profiles.find((p) => p.id === selectedProfileId);
  const activeDeviceName =
    analytics?.devices.find((d) => d.id === selectedDeviceId)?.name || selectedDeviceId;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* 3-Zone Responsive Top Bar with In-Line Scale Slider */}
      <header className="sticky top-0 z-30 h-16 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs px-3 sm:px-6 flex items-center justify-between gap-3 sm:gap-6">
        {/* Zone 1: Brand Wordmark + Scaling Slider (0 - 100%) */}
        <div className="flex items-center gap-2 sm:gap-4 shrink-0">
          {sessionToken && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-label="Deschide meniul"
              className="lg:hidden p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          )}

          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              if (sessionToken) {
                setActiveSection('overview');
              } else {
                setPreLoginView('nextdns');
              }
            }}
            className="font-display text-sm sm:text-base md:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            NextDNS Vizual
          </a>

          {/* Scalare Slider 0 - 100% placed directly next to NextDNS brand */}
          <div
            className="flex items-center gap-1 sm:gap-1.5 px-2 py-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs"
            title={`Ajustează scalarea afișajului (0% - 100%): ${scaleValue}%`}
          >
            <Sliders className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="text-[10px] sm:text-[11px] font-mono text-slate-500 hidden sm:inline">
              Scalare:
            </span>
            <input
              type="range"
              min="0"
              max="100"
              value={scaleValue}
              onChange={(e) => setScaleValue(Number(e.target.value))}
              className="w-14 sm:w-20 accent-blue-600 h-1.5 cursor-pointer bg-slate-200 dark:bg-slate-700 rounded-lg"
              aria-label="Scalare interfață"
            />
            <span className="font-mono text-[10px] sm:text-[11px] font-semibold text-slate-700 dark:text-slate-300 min-w-[26px] text-right">
              {scaleValue}%
            </span>
          </div>
        </div>

        {/* Zone 2: Concise Navigation Links */}
        {sessionToken ? (
          <nav className="hidden md:flex items-center gap-4 lg:gap-6 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400">
            {NAV_ITEMS.filter((i) => i.id !== 'devices' && i.id !== 'logs').map((item) => {
              const isActive = activeSection === item.id;
              const isAi = item.id === 'ai';
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveSection(item.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    isActive
                      ? 'border-blue-600 text-slate-900 dark:text-slate-100 font-semibold'
                      : isAi
                        ? 'border-transparent text-indigo-600 dark:text-indigo-400 hover:text-indigo-700'
                        : 'border-transparent hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {item.shortLabel}
                  {item.badge && (
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-mono font-bold">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        ) : (
          <nav className="flex items-center gap-3 sm:gap-6 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-400">
            <button
              type="button"
              onClick={() => setPreLoginView('nextdns')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                preLoginView === 'nextdns'
                  ? 'border-blue-600 text-slate-900 dark:text-slate-100 font-semibold'
                  : 'border-transparent hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              NextDNS
            </button>
            <button
              type="button"
              onClick={() => setPreLoginView('zrok')}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                preLoginView === 'zrok'
                  ? 'border-blue-600 text-slate-900 dark:text-slate-100 font-semibold'
                  : 'border-transparent hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Zrok Tuneluri
            </button>
          </nav>
        )}

        {/* Zone 3: Primary Actions (Consiliu AI, Actualizează, Temă) */}
        <div className="flex items-center gap-2 sm:gap-3 shrink-0">
          {sessionToken ? (
            <>
              {/* Quick AI Autonomous Trigger Button */}
              <button
                type="button"
                onClick={() => setActiveSection('ai')}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  activeSection === 'ai'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-indigo-50 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900 border border-indigo-200 dark:border-indigo-800/60'
                }`}
                title="Deschide Consiliul AI Autonom pentru setarea contului cu toți AI-ii"
              >
                <Bot className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Consiliu AI</span>
                <span className="text-[10px] font-mono px-1 rounded bg-indigo-200/60 dark:bg-indigo-800">
                  10 AI
                </span>
              </button>

              <button
                type="button"
                onClick={() =>
                  void loadDataForProfile(
                    sessionToken,
                    selectedProfileId,
                    timeRange,
                    selectedDeviceId
                  )
                }
                disabled={loadingAnalytics}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAnalytics ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Actualizează</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{darkMode ? 'Luminos' : 'Întunecat'}</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content Area */}
      {!sessionToken ? (
        <main className="flex-1">
          {preLoginView === 'zrok' ? (
            <div className="max-w-[1440px] mx-auto p-4 sm:p-6 lg:p-8">
              <ZrokView hasNextDnsSession={false} />
            </div>
          ) : (
            <TokenConnectView
              hasServerKey={hasServerKey}
              onConnectToken={handleConnectToken}
              onConnectServerKey={handleConnectServerKey}
              onOpenZrok={() => setPreLoginView('zrok')}
              error={connectError}
              connecting={connecting}
            />
          )}
        </main>
      ) : (
        <div className="flex-1 flex relative">
          {/* Sidebar Navigation (Desktop + Mobile Drawer) */}
          <aside
            className={`${
              mobileMenuOpen ? 'fixed inset-y-0 left-0 top-16 z-20 flex' : 'hidden lg:flex'
            } w-64 shrink-0 flex-col justify-between border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4`}
          >
            <div className="space-y-6">
              {/* Profile Switcher with Refresh Button for newly added profiles */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label
                    htmlFor="profile-select"
                    className="block text-xs font-medium text-slate-500 dark:text-slate-400"
                  >
                    Profil NextDNS ({profiles.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleRefreshProfilesList()}
                    disabled={refreshingProfiles}
                    className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                    title="Actualizează lista de profiluri din cont"
                  >
                    <RefreshCw className={`w-3 h-3 ${refreshingProfiles ? 'animate-spin' : ''}`} />
                    <span>Reîncarcă</span>
                  </button>
                </div>
                <select
                  id="profile-select"
                  value={selectedProfileId}
                  onChange={(e) => {
                    setSelectedProfileId(e.target.value);
                    setSelectedDeviceId('');
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                >
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.id})
                    </option>
                  ))}
                </select>
              </div>

              {/* Navigation List */}
              <nav className="space-y-1" aria-label="Secțiuni panou">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  const isAi = item.id === 'ai';
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveSection(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-xs sm:text-sm font-medium transition-colors text-left ${
                        isActive
                          ? isAi
                            ? 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-900 dark:text-indigo-200'
                            : 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isAi ? 'text-indigo-600 dark:text-indigo-400' : ''
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </div>
                      {item.badge && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-900 text-indigo-700 dark:text-indigo-300 font-mono font-bold shrink-0">
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Sidebar Footer Actions */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              {user ? (
                <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                      {user.displayName || 'Cont Google'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {user.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOutGoogle()}
                    disabled={authBusy}
                    className="text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 shrink-0"
                  >
                    Ieși
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void signInWithGoogle()}
                  disabled={authBusy}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <span>Conectare Google</span>
                  <UserCircle2 className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const next = !darkMode;
                  setDarkMode(next);
                  if (user) {
                    void persistPreferences({
                      preferredTheme: next ? 'dark' : 'light',
                      defaultTimeRange: timeRange,
                    });
                  }
                }}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <span>{darkMode ? 'Temă luminoasă' : 'Temă întunecată'}</span>
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => void handleDisconnect()}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
              >
                <span>Deconectează tokenul</span>
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </aside>

          {/* Main Workspace Viewport */}
          <main className="flex-1 min-w-0 p-3 sm:p-6 lg:p-8 max-w-[1440px]">
            {/* Workspace Toolbar: Profile/Device Breadcrumbs & Time Controls */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  {activeProfile?.name || selectedProfileId}
                </span>
                <span aria-hidden="true">/</span>
                <span className="font-mono">{selectedProfileId}</span>
                {selectedDeviceId && (
                  <>
                    <span aria-hidden="true">/</span>
                    <span className="text-blue-600 dark:text-blue-400 font-medium">
                      Dispozitiv: {activeDeviceName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedDeviceId('')}
                      className="text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 underline ml-1"
                    >
                      Resetează
                    </button>
                  </>
                )}
              </div>

              {activeSection !== 'rules' &&
                activeSection !== 'logs' &&
                activeSection !== 'ai' &&
                activeSection !== 'zrok' && (
                  <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
                    {TIME_RANGES.map((tr) => (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => setTimeRange(tr.id)}
                        className={`px-2.5 sm:px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          timeRange === tr.id
                            ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {tr.label}
                      </button>
                    ))}
                  </div>
                )}
            </div>

            {feedbackBanner && (
              <div className="mb-4 rounded-lg border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2 flex items-center justify-between gap-3 text-xs text-emerald-800 dark:text-emerald-300">
                <div className="flex items-center gap-2">
                  <ListChecks className="w-4 h-4 shrink-0" />
                  <span>{feedbackBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setFeedbackBanner(null)}
                  className="hover:underline shrink-0"
                >
                  Închide
                </button>
              </div>
            )}

            {dashboardError && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300"
              >
                <span>{dashboardError}</span>
                <button
                  type="button"
                  onClick={() => setDashboardError(null)}
                  className="hover:underline shrink-0"
                >
                  Închide
                </button>
              </div>
            )}

            {/* Views Router */}
            {activeSection === 'overview' && (
              <OverviewView
                analytics={analytics}
                timeRange={timeRange}
                loading={loadingAnalytics}
                onQuickAllowDomain={handleQuickAllowDomain}
                onSelectDevice={(id) => setSelectedDeviceId(id)}
              />
            )}

            {activeSection === 'domains' && (
              <DomainsView
                analytics={analytics}
                loading={loadingAnalytics}
                onQuickBlockDomain={handleQuickBlockDomain}
                onQuickAllowDomain={handleQuickAllowDomain}
              />
            )}

            {activeSection === 'devices' && (
              <DevicesView
                analytics={analytics}
                loading={loadingAnalytics}
                selectedDeviceId={selectedDeviceId}
                onSelectDevice={(id) => setSelectedDeviceId(id)}
              />
            )}

            {activeSection === 'logs' && (
              <LiveLogsView
                sessionToken={sessionToken}
                profileId={selectedProfileId}
                selectedDeviceId={selectedDeviceId}
                onQuickBlockDomain={handleQuickBlockDomain}
                onQuickAllowDomain={handleQuickAllowDomain}
              />
            )}

            {activeSection === 'rules' && (
              <RulesView
                profile={profileDetail}
                loading={loadingProfile}
                onToggleSecurity={handleToggleSecurity}
                onTogglePrivacy={handleTogglePrivacy}
                onAddListDomain={handleAddListDomain}
                onToggleListEntry={handleToggleListEntry}
                onRemoveListEntry={handleRemoveListEntry}
              />
            )}

            {activeSection === 'ai' && (
              <AiAutonomousView
                sessionToken={sessionToken}
                profiles={profiles}
                selectedProfileId={selectedProfileId}
                onSelectProfile={(id) => setSelectedProfileId(id)}
                onRefreshProfiles={handleRefreshProfilesList}
                onAccountUpdated={async () => {
                  await loadDataForProfile(
                    sessionToken,
                    selectedProfileId,
                    timeRange,
                    selectedDeviceId
                  );
                }}
              />
            )}

            {activeSection === 'zrok' && (
              <ZrokView
                hasNextDnsSession={true}
                onAllowNextDnsDomain={handleQuickAllowDomain}
              />
            )}
          </main>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });
  const [timeRange, setTimeRange] = useState<TimeRangeOption>('-24h');

  return (
    <AppErrorBoundary>
      <FirebaseProvider
        currentTheme={darkMode ? 'dark' : 'light'}
        currentTimeRange={timeRange}
        onLoadPreferences={(prefs) => {
          setDarkMode(prefs.preferredTheme === 'dark');
          setTimeRange(prefs.defaultTimeRange);
        }}
      >
        <DashboardApp
          darkMode={darkMode}
          setDarkMode={setDarkMode}
          timeRange={timeRange}
          setTimeRange={setTimeRange}
        />
      </FirebaseProvider>
    </AppErrorBoundary>
  );
}