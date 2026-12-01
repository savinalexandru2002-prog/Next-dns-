import { useMemo, useState } from 'react';
import type { StatusSeriesItem, StatusSeriesMeta, TimeRangeOption } from '../../types/nextdns';

interface TrafficSeriesChartProps {
  series: StatusSeriesItem[];
  meta?: StatusSeriesMeta;
  timeRange: TimeRangeOption;
  loading?: boolean;
}

interface BucketPoint {
  index: number;
  label: string;
  fullTime: string;
  allowed: number;
  blocked: number;
  relayed: number;
  total: number;
}

function formatAxisTime(iso: string, timeRange: TimeRangeOption): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (timeRange === '-1h' || timeRange === '-24h') {
    return date.toLocaleTimeString('ro-RO', { hour: '2-digit', minute: '2-digit' });
  }
  return date.toLocaleDateString('ro-RO', { day: '2-digit', month: 'short' });
}

function formatTooltipTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('ro-RO', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatCompactNumber(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}k`;
  return val.toLocaleString('ro-RO');
}

export function TrafficSeriesChart({
  series,
  meta,
  timeRange,
  loading = false,
}: TrafficSeriesChartProps) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [mode, setMode] = useState<'bars' | 'area'>('area');

  const points = useMemo<BucketPoint[]>(() => {
    const blockedArr = series.find((s) => s.status === 'blocked')?.queries ?? [];
    const defaultArr = series.find((s) => s.status === 'default')?.queries ?? [];
    const allowedArr = series.find((s) => s.status === 'allowed')?.queries ?? [];
    const relayedArr = series.find((s) => s.status === 'relayed')?.queries ?? [];

    const length = Math.max(
      blockedArr.length,
      defaultArr.length,
      allowedArr.length,
      relayedArr.length
    );
    if (length === 0) return [];

    const times = meta?.series?.times ?? [];
    const intervalSec = meta?.series?.interval ?? 3600;
    const nowMs = Date.now();

    const list: BucketPoint[] = [];
    for (let i = 0; i < length; i++) {
      const b = blockedArr[i] ?? 0;
      const a = (defaultArr[i] ?? 0) + (allowedArr[i] ?? 0);
      const r = relayedArr[i] ?? 0;
      const fallbackIso = new Date(nowMs - (length - 1 - i) * intervalSec * 1000).toISOString();
      const iso = times[i] ?? fallbackIso;
      list.push({
        index: i,
        label: formatAxisTime(iso, timeRange),
        fullTime: formatTooltipTime(iso),
        allowed: a,
        blocked: b,
        relayed: r,
        total: a + b + r,
      });
    }
    return list;
  }, [series, meta, timeRange]);

  const maxTotal = useMemo(() => {
    const raw = Math.max(1, ...points.map((p) => p.total));
    const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
    const normalized = raw / magnitude;
    const nice = normalized <= 1.2 ? 1.2 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
    return Math.ceil(nice * magnitude);
  }, [points]);

  const width = 920;
  const height = 270;
  const padLeft = 52;
  const padRight = 16;
  const padTop = 18;
  const padBottom = 32;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const yTicks = [0, 0.25, 0.5, 0.75, 1];

  const areaGeometry = useMemo(() => {
    if (points.length === 0) return null;
    const stepX = points.length > 1 ? plotW / (points.length - 1) : plotW;

    const totalPoints = points.map((p, i) => ({
      x: padLeft + (points.length === 1 ? plotW / 2 : i * stepX),
      y: padTop + plotH - (p.total / maxTotal) * plotH,
    }));

    const blockedPoints = points.map((p, i) => ({
      x: padLeft + (points.length === 1 ? plotW / 2 : i * stepX),
      y: padTop + plotH - (p.blocked / maxTotal) * plotH,
    }));

    const linePath = (pts: Array<{ x: number; y: number }>) =>
      pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');

    const areaPath = (pts: Array<{ x: number; y: number }>) => {
      if (pts.length === 0) return '';
      const baseY = padTop + plotH;
      return `${linePath(pts)} L${pts[pts.length - 1].x.toFixed(1)},${baseY} L${pts[0].x.toFixed(1)},${baseY} Z`;
    };

    return {
      totalLine: linePath(totalPoints),
      totalArea: areaPath(totalPoints),
      blockedLine: linePath(blockedPoints),
      blockedArea: areaPath(blockedPoints),
      coords: totalPoints,
      blockedCoords: blockedPoints,
    };
  }, [points, maxTotal, plotW, plotH]);

  const activePoint = hoveredIndex !== null ? points[hoveredIndex] : null;
  const xTickStep = Math.max(1, Math.floor(points.length / 6));

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Evoluția traficului DNS în timp
          </h2>
          <div className="mt-1 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-blue-600 inline-block" aria-hidden="true" />
              Total interogări
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-600 inline-block" aria-hidden="true" />
              Blocate
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => setMode('area')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'area'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Curbă
          </button>
          <button
            type="button"
            onClick={() => setMode('bars')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'bars'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Bare stivuite
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-[270px] w-full rounded-lg bg-slate-100 dark:bg-slate-800/60 animate-pulse" />
      ) : points.length === 0 ? (
        <div className="h-[270px] flex flex-col items-center justify-center text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-lg px-4">
          <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
            Nu există date de serie temporală pentru intervalul selectat.
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Încearcă să selectezi un interval mai mare (7 zile sau 30 zile) ori un alt profil.
          </p>
        </div>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto overflow-visible select-none"
            role="img"
            aria-label="Grafic evoluție interogări DNS"
            onMouseLeave={() => setHoveredIndex(null)}
          >
            <defs>
              <linearGradient id="dnsTotalFill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#2563EB" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#2563EB" stopOpacity="0.01" />
              </linearGradient>
              <linearGradient id="dnsBlockedFill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#E11D48" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#E11D48" stopOpacity="0.03" />
              </linearGradient>
            </defs>

            {yTicks.map((ratio) => {
              const y = padTop + plotH - ratio * plotH;
              const val = Math.round(maxTotal * ratio);
              return (
                <g key={ratio}>
                  <line
                    x1={padLeft}
                    x2={width - padRight}
                    y1={y}
                    y2={y}
                    className="stroke-slate-200 dark:stroke-slate-800"
                    strokeWidth="1"
                    strokeDasharray={ratio === 0 ? undefined : '3 3'}
                  />
                  <text
                    x={padLeft - 8}
                    y={y + 4}
                    textAnchor="end"
                    className="fill-slate-400 dark:fill-slate-500 text-[11px] font-mono tabular-nums"
                  >
                    {formatCompactNumber(val)}
                  </text>
                </g>
              );
            })}

            {mode === 'area' && areaGeometry && (
              <>
                <path d={areaGeometry.totalArea} fill="url(#dnsTotalFill)" />
                <path
                  d={areaGeometry.totalLine}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                />
                <path d={areaGeometry.blockedArea} fill="url(#dnsBlockedFill)" />
                <path
                  d={areaGeometry.blockedLine}
                  fill="none"
                  stroke="#E11D48"
                  strokeWidth="2"
                  strokeLinejoin="round"
                />
              </>
            )}

            {mode === 'bars' &&
              points.map((pt, i) => {
                const slotW = plotW / points.length;
                const barW = Math.max(3, Math.min(26, slotW * 0.68));
                const x = padLeft + i * slotW + (slotW - barW) / 2;
                const blockedH = (pt.blocked / maxTotal) * plotH;
                const allowedH = ((pt.total - pt.blocked) / maxTotal) * plotH;
                const blockedY = padTop + plotH - blockedH;
                const allowedY = blockedY - allowedH;
                const isHovered = hoveredIndex === i;

                return (
                  <g key={pt.index}>
                    <rect
                      x={x}
                      y={allowedY}
                      width={barW}
                      height={Math.max(0, allowedH)}
                      rx={2}
                      fill={isHovered ? '#1D4ED8' : '#3B82F6'}
                      opacity={hoveredIndex === null || isHovered ? 0.9 : 0.45}
                    />
                    <rect
                      x={x}
                      y={blockedY}
                      width={barW}
                      height={Math.max(0, blockedH)}
                      rx={2}
                      fill={isHovered ? '#BE123C' : '#E11D48'}
                      opacity={hoveredIndex === null || isHovered ? 0.95 : 0.55}
                    />
                  </g>
                );
              })}

            {points.map((pt, i) => {
              const showLabel = i % xTickStep === 0 || i === points.length - 1;
              if (!showLabel) return null;
              const x =
                mode === 'area' && areaGeometry
                  ? areaGeometry.coords[i].x
                  : padLeft + (i + 0.5) * (plotW / points.length);
              return (
                <text
                  key={`x-${pt.index}`}
                  x={x}
                  y={height - 8}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[11px] font-mono tabular-nums"
                >
                  {pt.label}
                </text>
              );
            })}

            {hoveredIndex !== null && areaGeometry && mode === 'area' && (
              <g>
                <line
                  x1={areaGeometry.coords[hoveredIndex].x}
                  x2={areaGeometry.coords[hoveredIndex].x}
                  y1={padTop}
                  y2={padTop + plotH}
                  className="stroke-slate-400 dark:stroke-slate-600"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <circle
                  cx={areaGeometry.coords[hoveredIndex].x}
                  cy={areaGeometry.coords[hoveredIndex].y}
                  r="4.5"
                  fill="#2563EB"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
                <circle
                  cx={areaGeometry.blockedCoords[hoveredIndex].x}
                  cy={areaGeometry.blockedCoords[hoveredIndex].y}
                  r="4"
                  fill="#E11D48"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              </g>
            )}

            {/* Invisible hover hitzones */}
            {points.map((pt, i) => {
              const slotW = plotW / points.length;
              return (
                <rect
                  key={`hit-${pt.index}`}
                  x={padLeft + i * slotW}
                  y={padTop}
                  width={slotW}
                  height={plotH}
                  fill="transparent"
                  onMouseEnter={() => setHoveredIndex(i)}
                  className="cursor-crosshair"
                />
              );
            })}
          </svg>

          {activePoint && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 px-4 py-2.5 text-xs">
              <span className="font-medium text-slate-700 dark:text-slate-300 font-mono tabular-nums">
                {activePoint.fullTime}
              </span>
              <div className="flex flex-wrap items-center gap-5 font-mono tabular-nums">
                <span className="text-slate-700 dark:text-slate-300">
                  Total: <strong className="text-slate-900 dark:text-white">{activePoint.total.toLocaleString('ro-RO')}</strong>
                </span>
                <span className="text-blue-600 dark:text-blue-400">
                  Permise: <strong>{activePoint.allowed.toLocaleString('ro-RO')}</strong>
                </span>
                <span className="text-rose-600 dark:text-rose-400">
                  Blocate: <strong>{activePoint.blocked.toLocaleString('ro-RO')}</strong>
                  {activePoint.total > 0
                    ? ` (${((activePoint.blocked / activePoint.total) * 100).toFixed(1)}%)`
                    : ''}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
