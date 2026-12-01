import { useState } from 'react';
import type { ProfileAnalyticsBundle } from '../../services/nextdnsClient';
import { DestinationTreemap } from '../charts/DestinationTreemap';
import { ProportionalBars } from '../charts/ProportionalBars';

interface DomainsViewProps {
  analytics: ProfileAnalyticsBundle | null;
  loading: boolean;
  onQuickBlockDomain: (domain: string) => Promise<void>;
  onQuickAllowDomain: (domain: string) => Promise<void>;
}

export function DomainsView({
  analytics,
  loading,
  onQuickBlockDomain,
  onQuickAllowDomain,
}: DomainsViewProps) {
  const [filterMode, setFilterMode] = useState<'all' | 'blocked'>('all');

  const topDomains = analytics?.topDomains ?? [];
  const blockedDomains = analytics?.blockedDomains ?? [];
  const rootDomains = analytics?.rootDomains ?? [];
  const countries = analytics?.countries ?? [];
  const gafam = analytics?.gafam ?? [];

  const treemapSource = filterMode === 'all' ? topDomains : blockedDomains;
  const treemapBlocks = treemapSource.map((d, idx) => ({
    id: d.domain,
    label: d.domain,
    sublabel: d.tracker || d.root,
    value: d.queries,
    tone: (filterMode === 'blocked' ? 'rose' : idx === 0 ? 'blue' : idx < 3 ? 'emerald' : 'slate') as
      | 'blue'
      | 'emerald'
      | 'rose'
      | 'amber'
      | 'slate',
  }));

  const topDomainBars = topDomains.map((d) => ({
    id: d.domain,
    label: d.domain,
    sublabel: d.tracker,
    value: d.queries,
    colorClass: 'bg-blue-600 dark:bg-blue-500',
    actionLabel: 'Blochează',
    onAction: () => {
      void onQuickBlockDomain(d.domain);
    },
  }));

  const blockedDomainBars = blockedDomains.map((d) => ({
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

  const rootBars = rootDomains.map((d) => ({
    id: d.domain,
    label: d.domain,
    value: d.queries,
    colorClass: 'bg-slate-700 dark:bg-slate-400',
  }));

  const countryBars = countries.map((c) => ({
    id: c.code,
    label: c.name || c.code,
    sublabel: c.code,
    value: c.queries,
    colorClass: 'bg-emerald-600 dark:bg-emerald-500',
  }));

  const gafamBars = gafam.map((g) => ({
    id: g.company,
    label: g.company,
    value: g.queries,
    colorClass: 'bg-amber-600 dark:bg-amber-500',
  }));

  return (
    <div className="space-y-6">
      {/* Treemap header & switch */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Harta domeniilor și destinațiilor
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Vizualizare proporțională a domeniilor interogate, rădăcinilor și destinațiilor geografice.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              filterMode === 'all'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Toate domeniile
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('blocked')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              filterMode === 'blocked'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Doar blocate
          </button>
        </div>
      </div>

      <DestinationTreemap
        title={filterMode === 'all' ? 'Mozaic domenii principale' : 'Mozaic domenii blocate'}
        subtitle="Suprafața și ponderea celor mai active 8 domenii din interval"
        blocks={treemapBlocks}
        loading={loading}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ProportionalBars
          title="Top domenii rezolvate"
          subtitle="Trece cursorul peste un rând pentru blocare rapidă în Denylist"
          items={topDomainBars}
          loading={loading}
          maxItems={12}
        />
        <ProportionalBars
          title="Top domenii blocate"
          subtitle="Trece cursorul peste un rând pentru permitere rapidă în Allowlist"
          items={blockedDomainBars}
          loading={loading}
          maxItems={12}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <ProportionalBars
          title="Domenii rădăcină"
          subtitle="Agregare după domeniul principal"
          items={rootBars}
          loading={loading}
          maxItems={10}
        />
        <ProportionalBars
          title="Țări de destinație"
          subtitle="Localizarea serverelor interogate"
          items={countryBars}
          loading={loading}
          maxItems={10}
        />
        <ProportionalBars
          title="Ecosisteme majore (GAFAM)"
          subtitle="Trafic către Google, Apple, Meta, Amazon, Microsoft"
          items={gafamBars}
          loading={loading}
          maxItems={10}
        />
      </div>
    </div>
  );
}
