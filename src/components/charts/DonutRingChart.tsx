import { useMemo, useState } from 'react';
import { formatCompactNumber } from './TrafficSeriesChart';

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  color: string;
}

interface DonutRingChartProps {
  title: string;
  subtitle?: string;
  slices: DonutSlice[];
  centerLabel?: string;
  loading?: boolean;
  emptyText?: string;
}

export function DonutRingChart({
  title,
  subtitle,
  slices,
  centerLabel = 'Total',
  loading = false,
  emptyText = 'Nu există date suficiente.',
}: DonutRingChartProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const nonZero = useMemo(() => slices.filter((s) => s.value > 0), [slices]);
  const total = useMemo(() => nonZero.reduce((acc, s) => acc + s.value, 0), [nonZero]);

  const size = 160;
  const strokeWidth = 22;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const segments = useMemo(() => {
    if (total === 0) return [];
    let offset = 0;
    return nonZero.map((slice) => {
      const fraction = slice.value / total;
      const length = fraction * circumference;
      const seg = {
        ...slice,
        fraction,
        dashArray: `${Math.max(0, length - 1.5)} ${circumference}`,
        dashOffset: -offset,
      };
      offset += length;
      return seg;
    });
  }, [nonZero, total, circumference]);

  const activeSlice = hoveredId ? segments.find((s) => s.id === hoveredId) : null;

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between">
      <div>
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
        {subtitle && (
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{subtitle}</p>
        )}
      </div>

      {loading ? (
        <div className="my-6 h-40 rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
      ) : total === 0 ? (
        <div className="my-6 py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
          {emptyText}
        </div>
      ) : (
        <div className="mt-5 flex flex-col sm:flex-row items-center gap-6">
          <div className="relative shrink-0" style={{ width: size, height: size }}>
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
              <circle
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                className="stroke-slate-100 dark:stroke-slate-800"
                strokeWidth={strokeWidth}
              />
              {segments.map((seg) => {
                const isHovered = hoveredId === seg.id;
                return (
                  <circle
                    key={seg.id}
                    cx={size / 2}
                    cy={size / 2}
                    r={radius}
                    fill="none"
                    stroke={seg.color}
                    strokeWidth={isHovered ? strokeWidth + 3 : strokeWidth}
                    strokeDasharray={seg.dashArray}
                    strokeDashoffset={seg.dashOffset}
                    opacity={hoveredId && !isHovered ? 0.35 : 1}
                    className="transition-opacity duration-150 cursor-pointer"
                    onMouseEnter={() => setHoveredId(seg.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  />
                );
              })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-full">
                {activeSlice ? activeSlice.label : centerLabel}
              </span>
              <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {activeSlice
                  ? `${(activeSlice.fraction * 100).toFixed(1)}%`
                  : formatCompactNumber(total)}
              </span>
            </div>
          </div>

          <ul className="w-full space-y-2.5 min-w-0">
            {segments.slice(0, 6).map((seg) => (
              <li
                key={seg.id}
                onMouseEnter={() => setHoveredId(seg.id)}
                onMouseLeave={() => setHoveredId(null)}
                className={`flex items-center justify-between gap-3 text-xs rounded-md px-2 py-1 transition-colors cursor-default ${
                  hoveredId === seg.id ? 'bg-slate-50 dark:bg-slate-800/70' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: seg.color }}
                    aria-hidden="true"
                  />
                  <span className="text-slate-700 dark:text-slate-300 truncate">{seg.label}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                  <span className="text-slate-900 dark:text-slate-100 font-medium">
                    {formatCompactNumber(seg.value)}
                  </span>
                  <span className="text-slate-400 dark:text-slate-500 w-11 text-right">
                    {(seg.fraction * 100).toFixed(1)}%
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
