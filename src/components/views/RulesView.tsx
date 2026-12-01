import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { NextDnsProfileDetail, NextDnsSecuritySettings } from '../../types/nextdns';

interface RulesViewProps {
  profile: NextDnsProfileDetail | null;
  loading: boolean;
  onToggleSecurity: (key: keyof NextDnsSecuritySettings, value: boolean) => Promise<void>;
  onTogglePrivacy: (key: 'disguisedTrackers' | 'allowAffiliate', value: boolean) => Promise<void>;
  onAddListDomain: (listType: 'denylist' | 'allowlist', domain: string) => Promise<void>;
  onToggleListEntry: (listType: 'denylist' | 'allowlist', domain: string, active: boolean) => Promise<void>;
  onRemoveListEntry: (listType: 'denylist' | 'allowlist', domain: string) => Promise<void>;
}

const SECURITY_ITEMS: Array<{
  key: keyof NextDnsSecuritySettings;
  title: string;
  description: string;
}> = [
  {
    key: 'threatIntelligenceFeeds',
    title: 'Threat Intelligence Feeds',
    description: 'Blochează domenii cunoscute pentru malware, phishing și comandă-control.',
  },
  {
    key: 'aiThreatDetection',
    title: 'AI-Driven Threat Detection',
    description: 'Identifică automat amenințări noi bazate pe modele comportamentale DNS.',
  },
  {
    key: 'googleSafeBrowsing',
    title: 'Google Safe Browsing',
    description: 'Protecție împotriva site-urilor periculoase și descărcărilor malițioase.',
  },
  {
    key: 'cryptojacking',
    title: 'Protecție Cryptojacking',
    description: 'Previne rularea neautorizată a scripturilor de minare cripto în browser.',
  },
  {
    key: 'dnsRebinding',
    title: 'Protecție DNS Rebinding',
    description: 'Blochează răspunsurile DNS externe care rezolvă către adrese IP private.',
  },
  {
    key: 'idnHomographs',
    title: 'Protecție IDN Homograph',
    description: 'Previne atacurile care imită domenii legitime folosind caractere Unicode.',
  },
  {
    key: 'typosquatting',
    title: 'Protecție Typosquatting',
    description: 'Blochează domenii malițioase construite din greșeli frecvente de tastare.',
  },
  {
    key: 'dga',
    title: 'Protecție DGA (Domain Generation)',
    description: 'Oprește domeniile generate algoritmic de către botneți și malware.',
  },
  {
    key: 'nrd',
    title: 'Domenii nou înregistrate (NRD)',
    description: 'Blochează domeniile înregistrate în ultimele 30 de zile.',
  },
  {
    key: 'ddns',
    title: 'Dynamic DNS (DDNS)',
    description: 'Restricționează hostname-urile dinamice folosite frecvent în atacuri.',
  },
];

export function RulesView({
  profile,
  loading,
  onToggleSecurity,
  onTogglePrivacy,
  onAddListDomain,
  onToggleListEntry,
  onRemoveListEntry,
}: RulesViewProps) {
  const [denyInput, setDenyInput] = useState('');
  const [allowInput, setAllowInput] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const security = profile?.security ?? {};
  const privacy = profile?.privacy ?? {};
  const denylist = profile?.denylist ?? [];
  const allowlist = profile?.allowlist ?? [];
  const blocklists = privacy.blocklists ?? [];

  const handleAdd = async (e: React.FormEvent, listType: 'denylist' | 'allowlist') => {
    e.preventDefault();
    const raw = listType === 'denylist' ? denyInput : allowInput;
    const domain = raw.trim().toLowerCase();
    if (!domain) return;
    setBusyKey(`add-${listType}`);
    try {
      await onAddListDomain(listType, domain);
      if (listType === 'denylist') setDenyInput('');
      else setAllowInput('');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Reguli de securitate și liste personalizate
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Modificările se aplică imediat asupra profilului activ NextDNS.
        </p>
      </div>

      {/* Security Toggles Grid */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Protecții de securitate
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Activează sau dezactivează filtrele automate de securitate DNS.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {SECURITY_ITEMS.filter((i) => Boolean(security[i.key])).length} / {SECURITY_ITEMS.length} active
          </span>
        </div>

        {loading && !profile ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-16 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 divide-y divide-slate-100 dark:divide-slate-800/80">
            {SECURITY_ITEMS.map((item) => {
              const enabled = Boolean(security[item.key]);
              const isBusy = busyKey === item.key;
              return (
                <div key={item.key} className="py-3.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {item.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    disabled={isBusy}
                    onClick={async () => {
                      setBusyKey(item.key);
                      try {
                        await onToggleSecurity(item.key, !enabled);
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-50 ${
                      enabled ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-xs transform transition-transform ${
                        enabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Privacy & Active Blocklists */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
          Confidențialitate și liste de blocare active
        </h3>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Block Disguised Third-Party Trackers
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Detectează trackere mascate prin CNAME sub domeniul propriu.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(privacy.disguisedTrackers)}
              onClick={() =>
                void onTogglePrivacy('disguisedTrackers', !Boolean(privacy.disguisedTrackers))
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                privacy.disguisedTrackers ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transform transition-transform ${
                  privacy.disguisedTrackers ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between gap-4 py-2 border-b border-slate-100 dark:border-slate-800">
            <div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                Permite linkuri de afiliere și urmărire
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Permite domeniile de afiliere chiar dacă sunt incluse în liste.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(privacy.allowAffiliate)}
              onClick={() =>
                void onTogglePrivacy('allowAffiliate', !Boolean(privacy.allowAffiliate))
              }
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                privacy.allowAffiliate ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transform transition-transform ${
                  privacy.allowAffiliate ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="mt-4">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400 mb-2">
            Liste de blocare configurate pe profil ({blocklists.length})
          </p>
          {blocklists.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Nicio listă de blocare configurată.
            </p>
          ) : (
            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-700 dark:text-slate-300">
              {blocklists.map((b, i) => (
                <span key={b.id} className="inline-flex items-center gap-2">
                  <span className="font-mono">{b.name || b.id}</span>
                  {i < blocklists.length - 1 && (
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                      ·
                    </span>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Denylist & Allowlist Managers */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Denylist */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col">
          <div className="flex items-baseline justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Denylist (Domenii blocate)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Blochează explicit un domeniu și subdomeniile lui.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {denylist.length} reguli
            </span>
          </div>

          <form onSubmit={(e) => void handleAdd(e, 'denylist')} className="flex gap-2 mb-4">
            <input
              type="text"
              value={denyInput}
              onChange={(e) => setDenyInput(e.target.value)}
              placeholder="ex: ads.example.com"
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={busyKey === 'add-denylist' || !denyInput.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Blochează
            </button>
          </form>

          {denylist.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Lista Denylist este goală.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {denylist.map((entry) => (
                <li key={entry.id} className="py-2.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => void onToggleListEntry('denylist', entry.id, !entry.active)}
                    className={`text-left text-xs font-mono truncate ${
                      entry.active
                        ? 'text-slate-900 dark:text-slate-100'
                        : 'text-slate-400 dark:text-slate-600 line-through'
                    }`}
                  >
                    {entry.id}
                  </button>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onToggleListEntry('denylist', entry.id, !entry.active)}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      {entry.active ? 'Activă' : 'Inactivă'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRemoveListEntry('denylist', entry.id)}
                      aria-label={`Șterge ${entry.id}`}
                      className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Allowlist */}
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col">
          <div className="flex items-baseline justify-between gap-3 mb-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Allowlist (Domenii permise)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Are prioritate peste toate listele de blocare.
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {allowlist.length} reguli
            </span>
          </div>

          <form onSubmit={(e) => void handleAdd(e, 'allowlist')} className="flex gap-2 mb-4">
            <input
              type="text"
              value={allowInput}
              onChange={(e) => setAllowInput(e.target.value)}
              placeholder="ex: api.trusted.com"
              className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={busyKey === 'add-allowlist' || !allowInput.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Permite
            </button>
          </form>

          {allowlist.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
              Lista Allowlist este goală.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
              {allowlist.map((entry) => (
                <li key={entry.id} className="py-2.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => void onToggleListEntry('allowlist', entry.id, !entry.active)}
                    className={`text-left text-xs font-mono truncate ${
                      entry.active
                        ? 'text-slate-900 dark:text-slate-100'
                        : 'text-slate-400 dark:text-slate-600 line-through'
                    }`}
                  >
                    {entry.id}
                  </button>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onToggleListEntry('allowlist', entry.id, !entry.active)}
                      className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      {entry.active ? 'Activă' : 'Inactivă'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRemoveListEntry('allowlist', entry.id)}
                      aria-label={`Șterge ${entry.id}`}
                      className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
