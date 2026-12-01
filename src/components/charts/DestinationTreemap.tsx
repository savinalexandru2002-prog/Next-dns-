import { useMemo } from 'react';
import { formatCompactNumber } from './TrafficSeriesChart';

export interface TreemapBlock {
  id: string;
  label: string;
  sublabel?: string;
  value: number;
  tone: 'blue' | 'emerald' | 'rose' | 'amber' | 'slate';
}

interface DestinationTreemapProps {
  title: string;
  subtitle?: string;
  blocks: TreemapBlock[];
  loading?: boolean;
  emptyText?: string;
}

const TONE_CLASSES: Record<TreemapBlock['tone'], string> = {
  blue: 'bg-blue-50 dark:bg-blue-950/50 border-blue-200 dark:border-blue-800/70 text-blue-950 dark:text-blue-100',
  emerald:
    'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/70 text-emerald-950 dark:text-emerald-100',
  rose: 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800/70 text-rose-950 dark:text-rose-100',
  amber:
    'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/70 text-amber-950 dark:text-amber-100',
  slate:
    'bg-slate-100 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100',
};

export function DestinationTreemap({
  title,
  subtitle,
  blocks,
  loading = false,
  emptyText = 'Nu există destinații înregistrate pentru acest interval.',
}: DestinationTreemapProps) {
  const total = useMemo(() => blocks.reduce((acc, b) => acc + b.value, 0), [blocks]);
  const topBlocks = useMemo(() => blocks.slice(0, 8), [blocks]);

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <div className="mb-4">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        {subtitle && (
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
        )}
      </div>

      {loading ? (
        <div className="h-52 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
      ) : topBlocks.length === 0 || total === 0 ? (
        <div className="py-14 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
          {emptyText}
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-2.5">
          {topBlocks.map((block, index) => {
            const share = (block.value / total) * 100;
            const spanClass =
              index === 0
                ? 'col-span-12 sm:col-span-6 lg:col-span-5 min-h-[116px]'
                : index === 1
                  ? 'col-span-12 sm:col-span-6 lg:col-span-4 min-h-[116px]'
                  : index === 2
                    ? 'col-span-6 lg:col-span-3 min-h-[116px]'
                    : index < 6
                      ? 'col-span-6 sm:col-span-4 min-h-[88px]'
                      : 'col-span-6 min-h-[80px]';

            return (
              <div
                key={block.id}
                className={`${spanClass} rounded-lg border p-3.5 flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5 ${TONE_CLASSES[block.tone]}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold truncate">{block.label}</span>
                  <span className="text-[11px] font-mono tabular-nums opacity-75 shrink-0">
                    {share.toFixed(1)}%
                  </span>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="text-lg font-bold font-mono tabular-nums">
                    {formatCompactNumber(block.value)}
                  </span>
                  {block.sublabel && (
                    <span className="text-[11px] opacity-75 truncate">{block.sublabel}</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
