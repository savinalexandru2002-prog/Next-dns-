import type { ProfileAnalyticsBundle } from '../../services/nextdnsClient';
import type { TimeRangeOption } from '../../types/nextdns';
import { DonutRingChart } from '../charts/DonutRingChart';
import { ProportionalBars } from '../charts/ProportionalBars';
import { TrafficSeriesChart, formatCompactNumber } from '../charts/TrafficSeriesChart';

interface OverviewViewProps {
  analytics: ProfileAnalyticsBundle | null;
  timeRange: TimeRangeOption;
  loading: boolean;
  onQuickAllowDomain: (domain: string) => Promise<void>;
  onSelectDevice: (deviceId: string) => void;
}

const PROTOCOL_COLORS = ['#2563EB', '#0EA5E9', '#10B981', '#F59E0B', '#64748B', '#8B5CF6'];

export function OverviewView({
  analytics,
  timeRange,
  loading,
  onQuickAllowDomain,
  onSelectDevice,
}: OverviewViewProps) {
  const statusList = analytics?.status ?? [];
  const totalQueries = statusList.reduce((sum, s) => sum + s.queries, 0);
  const blockedQueries = statusList.find((s) => s.status === 'blocked')?.queries ?? 0;
  const allowedQueries =
    (statusList.find((s) => s.status === 'default')?.queries ?? 0) +
    (statusList.find((s) => s.status === 'allowed')?.queries ?? 0);
  const relayedQueries = statusList.find((s) => s.status === 'relayed')?.queries ?? 0;

  const blockedPct = totalQueries > 0 ? (blockedQueries / totalQueries) * 100 : 0;

  const encryptionList = analytics?.encryption ?? [];
  const encryptedCount = encryptionList.find((e) => e.encrypted)?.queries ?? 0;
  const encryptionTotal = encryptionList.reduce((sum, e) => sum + e.queries, 0);
  const encryptedPct = encryptionTotal > 0 ? (encryptedCount / encryptionTotal) * 100 : 0;

  const activeDevices = analytics?.devices?.length ?? 0;

  const statusSlices = [
    { id: 'allowed', label: 'Permise / Standard', value: allowedQueries, color: '#2563EB' },
    { id: 'blocked', label: 'Blocate', value: blockedQueries, color: '#E11D48' },
    { id: 'relayed', label: 'Relayed', value: relayedQueries, color: '#D97706' },
  ];

  const protocolSlices = (analytics?.protocols ?? []).map((p, idx) => ({
    id: p.protocol,
    label: p.protocol,
    value: p.queries,
    color: PROTOCOL_COLORS[idx % PROTOCOL_COLORS.length],
  }));

  const reasonBars = (analytics?.reasons ?? []).map((r) => ({
    id: r.id,
    label: r.name || r.id,
    value: r.queries,
    colorClass: 'bg-rose-600 dark:bg-rose-500',
  }));

  const blockedDomainBars = (analytics?.blockedDomains ?? []).map((d) => ({
    id: d.domain,
    label: d.domain,
    sublabel: d.tracker,
    value: d.queries,
    colorClass: 'bg-rose-600 dark:bg-rose-500',
    actionLabel: 'Permite',
    onAction: () => {
      void onQuickAllowDomain(d.domain);
    },
  }));

  const deviceBars = (analytics?.devices ?? []).map((dev) => ({
    id: dev.id,
    label: dev.name || dev.id,
    sublabel: dev.model,
    value: dev.queries,
    colorClass: 'bg-slate-700 dark:bg-slate-400',
    actionLabel: 'Filtrează',
    onAction: () => onSelectDevice(dev.id),
  }));

  return (
    <div className="space-y-6">
      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Total interogări</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {loading ? '—' : formatCompactNumber(totalQueries)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {loading ? 'Se încarcă...' : `${totalQueries.toLocaleString('ro-RO')} cereri DNS`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Interogări blocate</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
            {loading ? '—' : formatCompactNumber(blockedQueries)}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {loading ? 'Se încarcă...' : `${blockedPct.toFixed(1)}% din traficul total`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Trafic criptat</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {loading ? '—' : `${encryptedPct.toFixed(1)}%`}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {loading
              ? 'Se încarcă...'
              : `${formatCompactNumber(encryptedCount)} interogări DoH / DoT / DoQ`}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Dispozitive active</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {loading ? '—' : activeDevices}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {loading ? 'Se încarcă...' : 'Clienți identificați în profil'}
          </p>
        </div>
      </div>

      {/* Primary Time-Series Chart */}
      <TrafficSeriesChart
        series={analytics?.statusSeries.data ?? []}
        meta={analytics?.statusSeries.meta}
        timeRange={timeRange}
        loading={loading}
      />

      {/* Composition & Protocols */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <DonutRingChart
          title="Distribuție status trafic"
          subtitle="Proporția dintre interogările permise și cele blocate"
          slices={statusSlices}
          centerLabel="Total"
          loading={loading}
        />
        <DonutRingChart
          title="Protocoale de transport DNS"
          subtitle="Ponderea protocoalelor criptate și necriptate"
          slices={protocolSlices}
          centerLabel="Protocoale"
          loading={loading}
        />
      </div>

      {/* Reasons, Blocked Domains, Devices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ProportionalBars
          title="Motive principale de blocare"
          subtitle="Listele și regulile care au oprit cele mai multe cereri"
          items={reasonBars}
          loading={loading}
          maxItems={8}
        />
        <ProportionalBars
          title="Top domenii blocate"
          subtitle="Trece cursorul peste un domeniu pentru a-l permite rapid"
          items={blockedDomainBars}
          loading={loading}
          maxItems={8}
        />
      </div>

      {deviceBars.length > 0 && (
        <ProportionalBars
          title="Activitate pe dispozitive"
          subtitle="Selectează un dispozitiv pentru a filtra toate graficele"
          items={deviceBars}
          loading={loading}
          maxItems={8}
        />
      )}
    </div>
  );
}
