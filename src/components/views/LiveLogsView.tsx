import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Lock,
  LockOpen,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  clearProfileLogs,
  fetchLogs,
  streamProfileLogs,
} from '../../services/nextdnsClient';
import type { NextDnsLogEntry } from '../../types/nextdns';

interface LiveLogsViewProps {
  sessionToken: string;
  profileId: string;
  selectedDeviceId: string;
  onQuickBlockDomain: (domain: string) => Promise<void>;
  onQuickAllowDomain: (domain: string) => Promise<void>;
}

function formatLogTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString('ro-RO', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function LiveLogsView({
  sessionToken,
  profileId,
  selectedDeviceId,
  onQuickBlockDomain,
  onQuickAllowDomain,
}: LiveLogsViewProps) {
  const [logs, setLogs] = useState<NextDnsLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'blocked' | 'default'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [selectedEntry, setSelectedEntry] = useState<NextDnsLogEntry | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);

  const streamAbortRef = useRef<AbortController | null>(null);

  const loadHistoricalLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchLogs(sessionToken, profileId, {
        status: statusFilter,
        device: selectedDeviceId || undefined,
        search: searchQuery.trim() || undefined,
        limit: 80,
      });
      setLogs(res.data ?? []);
      setNextCursor(res.meta?.pagination?.cursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Eroare la încărcarea jurnalului.');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, profileId, statusFilter, selectedDeviceId, searchQuery]);

  useEffect(() => {
    void loadHistoricalLogs();
  }, [loadHistoricalLogs]);

  // Manage live SSE stream
  useEffect(() => {
    if (!isStreaming) {
      streamAbortRef.current?.abort();
      streamAbortRef.current = null;
      return;
    }

    const controller = new AbortController();
    streamAbortRef.current = controller;

    void streamProfileLogs(sessionToken, profileId, {
      device: selectedDeviceId || undefined,
      status: statusFilter,
      signal: controller.signal,
      onEntry: (entry) => {
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          if (!entry.domain.toLowerCase().includes(q)) return;
        }
        setLogs((prev) => [entry, ...prev].slice(0, 250));
      },
      onError: (msg) => {
        setError(msg);
        setIsStreaming(false);
      },
    });

    return () => {
      controller.abort();
    };
  }, [isStreaming, sessionToken, profileId, selectedDeviceId, statusFilter, searchQuery]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchLogs(sessionToken, profileId, {
        status: statusFilter,
        device: selectedDeviceId || undefined,
        search: searchQuery.trim() || undefined,
        limit: 80,
        cursor: nextCursor,
      });
      setLogs((prev) => [...prev, ...(res.data ?? [])]);
      setNextCursor(res.meta?.pagination?.cursor);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu s-au putut încărca mai multe intrări.');
    } finally {
      setLoadingMore(false);
    }
  };

  const handleClearLogs = async () => {
    setClearing(true);
    try {
      await clearProfileLogs(sessionToken, profileId);
      setLogs([]);
      setNextCursor(undefined);
      setSelectedEntry(null);
      setConfirmClear(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu am putut șterge jurnalul.');
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Caută domeniu (ex: google.com)..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-9 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            {(
              [
                { id: 'all', label: 'Toate' },
                { id: 'blocked', label: 'Blocate' },
                { id: 'default', label: 'Permise' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsStreaming((prev) => !prev)}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              isStreaming
                ? 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {isStreaming ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                Oprește flux live
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" />
                Pornește flux live
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void loadHistoricalLogs()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Reîncarcă
          </button>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Golește jurnal
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleClearLogs()}
                disabled={clearing}
                className="px-3 py-1.5 text-xs font-medium rounded-lg bg-rose-600 text-white hover:bg-rose-700 whitespace-nowrap"
              >
                {clearing ? 'Se șterge...' : 'Confirmă ștergerea'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              >
                Anulează
              </button>
            </div>
          )}
        </div>
      </div>

      {isStreaming && (
        <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 px-1">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
          <span>Flux SSE activ — interogările noi apar automat în partea de sus a tabelului.</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {/* Selected Log Detail Inspector */}
      {selectedEntry && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono">{selectedEntry.timestamp}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedEntry.protocol || 'DNS'}</span>
              <span aria-hidden="true">·</span>
              <span>{selectedEntry.encrypted ? 'Criptat' : 'Necriptat'}</span>
              {selectedEntry.clientIp && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{selectedEntry.clientIp}</span>
                </>
              )}
            </div>
            <p className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 break-all">
              {selectedEntry.domain}
            </p>
            {selectedEntry.reasons && selectedEntry.reasons.length > 0 && (
              <p className="text-xs text-rose-600 dark:text-rose-400">
                Motiv blocare: {selectedEntry.reasons.map((r) => r.name || r.id).join(', ')}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void onQuickBlockDomain(selectedEntry.domain)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40"
            >
              Adaugă în Denylist
            </button>
            <button
              type="button"
              onClick={() => void onQuickAllowDomain(selectedEntry.domain)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
            >
              Adaugă în Allowlist
            </button>
            <button
              type="button"
              onClick={() => setSelectedEntry(null)}
              className="px-2.5 py-1.5 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Închide
            </button>
          </div>
        </div>
      )}

      {/* High-Density Log Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading && logs.length === 0 ? (
          <div className="p-5 space-y-2">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-9 rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
        ) : logs.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              Nicio interogare înregistrată pentru filtrele curente.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Pornește fluxul live pentru a urmări cererile pe măsură ce apar sau verifică setările de logging ale profilului.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-4">Oră</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4">Domeniu</th>
                    <th className="py-2.5 px-4 hidden md:table-cell">Dispozitiv</th>
                    <th className="py-2.5 px-4 hidden lg:table-cell">Protocol</th>
                    <th className="py-2.5 px-4 text-right">Acțiune</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {logs.map((entry, idx) => {
                    const isBlocked = entry.status === 'blocked';
                    return (
                      <tr
                        key={`${entry.timestamp}-${entry.domain}-${idx}`}
                        onClick={() => setSelectedEntry(entry)}
                        className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {formatLogTime(entry.timestamp)}
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {isBlocked ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-rose-600 dark:text-rose-400">
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              Blocat
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                              Permis
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-900 dark:text-slate-100 max-w-[260px] sm:max-w-[380px] truncate">
                          {entry.domain}
                        </td>
                        <td className="py-2.5 px-4 hidden md:table-cell text-slate-600 dark:text-slate-400 truncate max-w-[160px]">
                          {entry.device?.name || entry.clientIp || '—'}
                        </td>
                        <td className="py-2.5 px-4 hidden lg:table-cell text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            {entry.encrypted ? (
                              <Lock className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <LockOpen className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                            )}
                            {entry.protocol || 'DNS'}
                          </span>
                        </td>
                        <td
                          className="py-2.5 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isBlocked ? (
                            <button
                              type="button"
                              onClick={() => void onQuickAllowDomain(entry.domain)}
                              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
                            >
                              Permite
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void onQuickBlockDomain(entry.domain)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline"
                            >
                              <Ban className="w-3 h-3" />
                              Blochează
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {nextCursor && (
              <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-center">
                <button
                  type="button"
                  onClick={() => void handleLoadMore()}
                  disabled={loadingMore}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                >
                  {loadingMore ? 'Se încarcă...' : 'Încarcă intrări mai vechi'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
