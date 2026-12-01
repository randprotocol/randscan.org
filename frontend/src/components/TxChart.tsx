'use client';

import { useMemo, useRef, useState } from 'react';
import { useTxHistory } from '@/hooks/useApi';
import { useFmt, useT } from '@/i18n/client';
import { cn } from '@/lib/utils';
import type { TxHistoryPoint } from '@/types';

type Mode = 'total' | 'count';

const W = 1000;
const H = 260;
const PAD = { top: 16, right: 0, bottom: 28, left: 0 };
const DAY_MS = 86_400_000;

/** A "nice" axis maximum and 4 ticks: 1, 2 or 5 × 10^n per step. */
function niceTicks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

/**
 * Transactions since testnet live: the running total (default) or the per-bucket count, one series at a
 * time on one axis, ink on the page's surface, with a crosshair that reads out the hovered bucket.
 */
export function TxChart() {
  const { data, error, isLoading } = useTxHistory();
  const { t } = useT();
  const fmt = useFmt();
  const [mode, setMode] = useState<Mode>('total');
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const points: TxHistoryPoint[] = useMemo(() => data?.points ?? [], [data]);
  const daily = (data?.bucket_ms ?? 0) >= DAY_MS;
  const value = (p: TxHistoryPoint) => (mode === 'total' ? p.total : p.count);

  const geom = useMemo(() => {
    if (points.length === 0) return null;
    const max = Math.max(...points.map(value), 1);
    const ticks = niceTicks(max);
    const top = ticks[ticks.length - 1];
    const innerW = W - PAD.left - PAD.right;
    const innerH = H - PAD.top - PAD.bottom;
    const n = points.length;
    const x = (i: number) => PAD.left + (n === 1 ? innerW / 2 : (i / (n - 1)) * innerW);
    const y = (v: number) => PAD.top + innerH - (v / top) * innerH;
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(value(p)).toFixed(1)}`).join('');
    const area = `${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
    // Date ticks: about six, on whole days.
    const first = points[0].t;
    const last = points[n - 1].t;
    const days = Math.max(1, Math.round((last - first) / DAY_MS));
    const every = Math.max(1, Math.ceil(days / 6));
    const dateTicks: { i: number; t: number }[] = [];
    const startDay = Math.ceil(first / DAY_MS) * DAY_MS;
    for (let d = startDay; d <= last; d += every * DAY_MS) {
      const i = points.findIndex((p) => p.t >= d);
      if (i >= 0) dateTicks.push({ i, t: points[i].t });
    }
    let peak = points[0];
    for (const p of points) if (p.count > peak.count) peak = p;
    return { ticks, x, y, line, area, dateTicks, peak, n };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points, mode]);

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!geom || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const fx = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((fx - PAD.left) / (W - PAD.left - PAD.right)) * (geom.n - 1));
    setHover(Math.min(geom.n - 1, Math.max(0, i)));
  };

  const hovered = hover !== null ? points[hover] : null;
  const latest = points[points.length - 1];
  const shown = hovered ?? latest;
  const bucketLabel = (ms: number) => (daily ? fmt.shortDate(ms) : fmt.dateHour(ms));

  return (
    <div className="card min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <p className="stat-label">{t('home.txChart.title')}</p>
          <p className="stat-value mt-1 text-[28px] sm:text-[32px]">
            {shown ? fmt.number(mode === 'total' ? shown.total : shown.count) : '—'}
          </p>
          <p className="stat-sub">
            {shown
              ? `${bucketLabel(shown.t)} · ${
                  mode === 'total'
                    ? t(daily ? 'home.txChart.inBucketDay' : 'home.txChart.inBucketHour', {
                        count: fmt.number(shown.count),
                      })
                    : t('home.txChart.totalSoFar', { count: fmt.number(shown.total) })
                }`
              : ' '}
          </p>
        </div>
        <div role="tablist" className="flex gap-1 font-mono text-xs">
          {(['total', 'count'] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn(
                'border px-3 py-1.5 transition-colors',
                mode === m
                  ? 'border-strong text-strong'
                  : 'border-border text-mute hover:text-strong'
              )}
            >
              {m === 'total'
                ? t('home.txChart.total')
                : t(daily ? 'home.txChart.perDay' : 'home.txChart.perHour')}
            </button>
          ))}
        </div>
      </div>

      <div className="px-5 pb-4 pt-3">
        {error && !data ? (
          <p className="py-16 text-center text-sm text-mute">{t('home.txChart.error')}</p>
        ) : isLoading && !data ? (
          <div className="h-[220px] animate-pulse bg-bg-soft" />
        ) : !geom || (latest?.total ?? 0) === 0 ? (
          <p className="py-16 text-center text-sm text-mute">{t('home.txChart.empty')}</p>
        ) : (
          <div className="relative">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="block h-[220px] w-full touch-none select-none"
              role="img"
              aria-label={t('home.txChart.summary', {
                total: fmt.number(latest.total),
                start: fmt.shortDate(points[0].t),
                bucket: t(daily ? 'home.txChart.bucketDay' : 'home.txChart.bucketHour'),
                peak: fmt.number(geom.peak.count),
              })}
              onPointerMove={onMove}
              onPointerDown={onMove}
              onPointerLeave={() => setHover(null)}
            >
              {geom.ticks.map((v) => (
                <line
                  key={v}
                  x1={0}
                  x2={W}
                  y1={geom.y(v)}
                  y2={geom.y(v)}
                  stroke="var(--color-border-soft)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <path d={geom.area} fill="var(--color-text-strong)" fillOpacity={0.07} />
              <path
                d={geom.line}
                fill="none"
                stroke="var(--color-text-strong)"
                strokeWidth={2}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              {hovered && hover !== null && (
                <line
                  x1={geom.x(hover)}
                  x2={geom.x(hover)}
                  y1={PAD.top}
                  y2={H - PAD.bottom}
                  stroke="var(--color-text-mute)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              )}
            </svg>
            {/* HTML overlays keep text and the marker round under the stretched viewBox. */}
            {geom.ticks.slice(1).map((v) => (
              <span
                key={v}
                className="pointer-events-none absolute left-0 -translate-y-full pb-0.5 font-mono text-[10px] text-faint"
                style={{ top: `${(geom.y(v) / H) * 100}%` }}
              >
                {fmt.compact(v)}
              </span>
            ))}
            {geom.dateTicks.map(({ i, t: ms }) => (
              <span
                key={ms}
                className="pointer-events-none absolute bottom-0 -translate-x-1/2 font-mono text-[10px] text-faint"
                style={{ left: `${(geom.x(i) / W) * 100}%` }}
              >
                {fmt.shortDate(ms)}
              </span>
            ))}
            {hovered && hover !== null && (
              <span
                className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-bg bg-strong"
                style={{
                  left: `${(geom.x(hover) / W) * 100}%`,
                  top: `${(geom.y(value(hovered)) / H) * 100}%`,
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
