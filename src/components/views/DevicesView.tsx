import type { ProfileAnalyticsBundle } from '../../services/nextdnsClient';
import { DonutRingChart } from '../charts/DonutRingChart';
import { ProportionalBars } from '../charts/ProportionalBars';

interface DevicesViewProps {
  analytics: ProfileAnalyticsBundle | null;
  loading: boolean;
  selectedDeviceId: string;
  onSelectDevice: (deviceId: string) => void;
}

export function DevicesView({
  analytics,
  loading,
  selectedDeviceId,
  onSelectDevice,
}: DevicesViewProps) {
  const encryptionSlices = (analytics?.encryption ?? []).map((e) => ({
    id: e.encrypted ? 'encrypted' : 'unencrypted',
    label: e.encrypted ? 'Criptat (DoH/DoT/DoQ)' : 'Necriptat (UDP/TCP)',
    value: e.queries,
    color: e.encrypted ? '#16A34A' : '#D97706',
  }));

  const ipSlices = (analytics?.ipVersions ?? []).map((ip) => ({
    id: `ipv${ip.version}`,
    label: `IPv${ip.version}`,
    value: ip.queries,
    color: ip.version === 6 ? '#2563EB' : '#64748B',
  }));

  const dnssecSlices = (analytics?.dnssec ?? []).map((d) => ({
    id: d.validated ? 'validated' : 'unvalidated',
    label: d.validated ? 'DNSSEC Validat' : 'Fără DNSSEC',
    value: d.queries,
    color: d.validated ? '#0EA5E9' : '#94A3B8',
  }));

  const typeBars = (analytics?.queryTypes ?? []).map((t) => ({
    id: t.type,
    label: t.type,
    value: t.queries,
    colorClass: 'bg-blue-600 dark:bg-blue-500',
  }));

  const blocklistBars = (analytics?.blocklists ?? []).map((b) => ({
    id: b.id,
    label: b.name || b.id,
    value: b.queries,
    colorClass: 'bg-rose-600 dark:bg-rose-500',
  }));

  const devices = analytics?.devices ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Dispozitive, criptare și protocoale
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Inspectează securitatea transportului DNS, validarea DNSSEC și volumul fiecărui client din rețea.
        </p>
      </div>

      {/* 3-Column Technical Donut Gauges */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <DonutRingChart
          title="Criptare DNS"
          subtitle="Interogări securizate vs. text clar"
          slices={encryptionSlices}
          centerLabel="Criptare"
          loading={loading}
        />
        <DonutRingChart
          title="Versiuni IP"
          subtitle="Distribuție trafic IPv4 și IPv6"
          slices={ipSlices}
          centerLabel="Protocol IP"
          loading={loading}
        />
        <DonutRingChart
          title="Validare DNSSEC"
          subtitle="Semnături criptografice verificate"
          slices={dnssecSlices}
          centerLabel="DNSSEC"
          loading={loading}
        />
      </div>

      {/* Device Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Clienți și dispozitive identificate
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Apasă pe un dispozitiv pentru a filtra analiticele întregului profil.
            </p>
          </div>
          {selectedDeviceId && (
            <button
              type="button"
              onClick={() => onSelectDevice('')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              Afișează toate dispozitivele
            </button>
          )}
        </div>

        {loading ? (
          <div className="p-5 space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-10 rounded bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
        ) : devices.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
            Nu există dispozitive raportate în acest interval. Configurează numele dispozitivului în clientul NextDNS.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-5">Nume dispozitiv</th>
                  <th className="py-3 px-5">Model / Identificator</th>
                  <th className="py-3 px-5 text-right">Interogări</th>
                  <th className="py-3 px-5 text-right">Acțiune</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {devices.map((dev) => {
                  const isActive = selectedDeviceId === dev.id;
                  return (
                    <tr
                      key={dev.id}
                      className={`transition-colors ${
                        isActive
                          ? 'bg-blue-50/70 dark:bg-blue-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-slate-100">
                        {dev.name || 'Dispozitiv necunoscut'}
                      </td>
                      <td className="py-2.5 px-5 text-xs font-mono text-slate-500 dark:text-slate-400">
                        {dev.model ? `${dev.model} · ${dev.id}` : dev.id}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {dev.queries.toLocaleString('ro-RO')}
                      </td>
                      <td className="py-2.5 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectDevice(isActive ? '' : dev.id)}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                        >
                          {isActive ? 'Elimină filtru' : 'Filtrează'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ProportionalBars
          title="Tipuri de înregistrări DNS"
          subtitle="Frecvența cererilor A, AAAA, HTTPS, CNAME, TXT"
          items={typeBars}
          loading={loading}
          maxItems={10}
        />
        <ProportionalBars
          title="Eficiența listelor de blocare"
          subtitle="Cereri blocate defalcate pe fiecare blocklist activ"
          items={blocklistBars}
          loading={loading}
          maxItems={10}
        />
      </div>
    </div>
  );
}
