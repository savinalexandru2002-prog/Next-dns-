import { formatCompactNumber } from './TrafficSeriesChart';

export interface BarItem {
  id: string;
  label: string;
  sublabel?: string;
  value: number;
  colorClass?: string;
  onAction?: () => void;
  actionLabel?: string;
}

interface ProportionalBarsProps {
  title: string;
  subtitle?: string;
  items: BarItem[];
  loading?: boolean;
  emptyText?: string;
  defaultColorClass?: string;
  maxItems?: number;
}

export function ProportionalBars({
  title,
  subtitle,
  items,
  loading = false,
  emptyText = 'Nu există înregistrări pentru acest interval.',
  defaultColorClass = 'bg-blue-600 dark:bg-blue-500',
  maxItems = 10,
}: ProportionalBarsProps) {
  const visible = items.slice(0, maxItems);
  const maxVal = Math.max(1, ...visible.map((i) => i.value));
  const totalVal = items.reduce((acc, i) => acc + i.value, 0);

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <div className="mb-4">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        {subtitle && (
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
        )}
      </div>

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, idx) => (
            <div key={idx} className="h-9 rounded-md bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
          {emptyText}
        </div>
      ) : (
        <ul className="space-y-3">
          {visible.map((item) => {
            const pctOfMax = Math.max(2, (item.value / maxVal) * 100);
            const pctOfTotal = totalVal > 0 ? (item.value / totalVal) * 100 : 0;
            return (
              <li key={item.id} className="group">
                <div className="flex items-baseline justify-between gap-3 text-xs mb-1">
                  <div className="min-w-0 flex items-baseline gap-2">
                    <span className="font-mono text-slate-800 dark:text-slate-200 truncate">
                      {item.label}
                    </span>
                    {item.sublabel && (
                      <span className="text-slate-400 dark:text-slate-500 truncate">
                        {item.sublabel}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                    {item.onAction && item.actionLabel && (
                      <button
                        type="button"
                        onClick={item.onAction}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 text-[11px] font-sans font-medium text-blue-600 dark:text-blue-400 hover:underline transition-opacity whitespace-nowrap"
                      >
                        {item.actionLabel}
                      </button>
                    )}
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {formatCompactNumber(item.value)}
                    </span>
                    <span className="text-slate-400 dark:text-slate-500 w-11 text-right">
                      {pctOfTotal.toFixed(1)}%
                    </span>
                  </div>
                </div>
                <div className="h-2 w-full rounded-sm bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-sm transition-all duration-300 ${item.colorClass ?? defaultColorClass}`}
                    style={{ width: `${pctOfMax}%` }}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
