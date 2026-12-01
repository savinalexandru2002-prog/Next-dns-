import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { fetchZrokAppTunnel } from '../services/zrokClient';
import type { ZrokAppTunnelInfo } from '../services/zrokClient';

interface TokenConnectViewProps {
  hasServerKey: boolean;
  onConnectToken: (token: string) => Promise<void>;
  onConnectServerKey: () => Promise<void>;
  onOpenZrok?: () => void;
  error: string | null;
  connecting: boolean;
}

export function TokenConnectView({
  hasServerKey,
  onConnectToken,
  onConnectServerKey,
  onOpenZrok,
  error,
  connecting,
}: TokenConnectViewProps) {
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [appTunnel, setAppTunnel] = useState<ZrokAppTunnelInfo | null>(null);
  const [copiedZrokUrl, setCopiedZrokUrl] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetchZrokAppTunnel()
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
  }, [appTunnel?.status]);

  const safeZrokUrl = (() => {
    if (!appTunnel?.publicUrl) return null;
    try {
      const parsed = new URL(appTunnel.publicUrl);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
    } catch {
      return null;
    }
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim() || connecting) return;
    await onConnectToken(apiKey.trim());
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-6 py-12">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left editorial overview */}
        <div className="lg:col-span-6 flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7">
          <div>
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400 tracking-wide">
              Consolă vizuală NextDNS
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
              Transformă datele tale NextDNS în grafice clare și control instant.
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Conectează-ți cheia API NextDNS pentru a explora vizual interogările blocate,
              distribuția geografică, protocoalele criptate și fluxul DNS în timp real.
            </p>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                <strong className="text-slate-900 dark:text-slate-200 font-medium">
                  Token păstrat doar în memorie
                </strong>{' '}
                — cheia ta API nu este salvată pe disc și nu ajunge în localStorage. Serverul
                proxy comunică direct cu api.nextdns.io.
              </div>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Unde găsești tokenul:
              </span>{' '}
              Deschide <span className="font-mono text-slate-800 dark:text-slate-200">my.nextdns.io/account</span>{' '}
              și copiază cheia din secțiunea API Key din partea de jos a paginii.
            </div>

            {safeZrokUrl && (
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <a
                    href={safeZrokUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono font-medium text-blue-600 dark:text-blue-400 hover:underline truncate inline-flex items-center gap-1"
                  >
                    <span className="truncate">{safeZrokUrl}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(safeZrokUrl).then(() => {
                      setCopiedZrokUrl(true);
                      window.setTimeout(() => setCopiedZrokUrl(false), 2000);
                    });
                  }}
                  className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline shrink-0"
                >
                  <Copy className="w-3 h-3" />
                  {copiedZrokUrl ? 'Copiat' : 'Copiază'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right connection form */}
        <div className="lg:col-span-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-7 flex flex-col justify-center">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label
                htmlFor="nextdns-token-input"
                className="block text-sm font-medium text-slate-900 dark:text-slate-100"
              >
                Token API NextDNS
              </label>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Introdu cheia asociată contului tău NextDNS pentru a încărca profilurile.
              </p>

              <div className="mt-3 relative">
                <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-slate-400">
                  <KeyRound className="w-4 h-4" />
                </div>
                <input
                  id="nextdns-token-input"
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="ex: 8f3a1c9b2e4d..."
                  autoComplete="off"
                  spellCheck={false}
                  required
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-10 pr-10 py-2.5 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={showKey ? 'Ascunde tokenul' : 'Arată tokenul'}
                  className="absolute inset-y-0 right-0 flex items-center pr-3 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={connecting || !apiKey.trim()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium px-4 py-2.5 transition-colors"
            >
              {connecting ? 'Se verifică tokenul...' : 'Conectează contul NextDNS'}
              {!connecting && <ArrowRight className="w-4 h-4" />}
            </button>
          </form>

          {hasServerKey && (
            <div className="mt-5 pt-5 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={onConnectServerKey}
                disabled={connecting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium px-4 py-2.5 transition-colors"
              >
                <Server className="w-4 h-4 text-slate-500" />
                Folosește tokenul configurat pe server
              </button>
            </div>
          )}

          {onOpenZrok && (
            <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                Vrei să conectezi întâi tunelurile Zrok?
              </span>
              <button
                type="button"
                onClick={onOpenZrok}
                className="font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                Deschide Zrok Tuneluri →
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
