import { useId, useState } from 'react';
import {
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
  round2,
} from '@/lib/portfolio-math';
import type { PerformancePoint, PortfolioTimeframe } from '@/lib/types';

interface PerformanceChartProps {
  readonly points: readonly PerformancePoint[];
  readonly timeframe: PortfolioTimeframe;
  readonly onTimeframeChange: (tf: PortfolioTimeframe) => void;
  readonly baseCurrency: string;
  readonly privacyMode: boolean;
}

const TIMEFRAMES: readonly PortfolioTimeframe[] = ['1M', '3M', '1Y', 'ALL'];

export function PerformanceChart({
  points,
  timeframe,
  onTimeframeChange,
  baseCurrency,
  privacyMode,
}: PerformanceChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const gradientId = useId();

  if (points.length < 2) {
    return (
      <div className="wf-card flex h-72 items-center justify-center p-6 text-sm" style={{ color: 'var(--wf-muted)' }}>
        Add holdings or deposits to visualize portfolio performance.
      </div>
    );
  }

  const first = points[0];
  const last = points[points.length - 1];
  const active = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : last;

  const periodDelta = round2(active.value - first.value);
  const periodDeltaPct = first.value > 0 ? round2((periodDelta / first.value) * 100) : 0;
  const isPositive = periodDelta >= 0;

  const width = 700;
  const height = 240;
  const padLeft = 12;
  const padRight = 12;
  const padTop = 18;
  const padBottom = 28;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const allValues = points.flatMap((p) => [p.value, p.invested]);
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = Math.max(1, rawMax - rawMin);
  const minVal = rawMin - span * 0.1;
  const maxVal = rawMax + span * 0.08;

  const xFor = (idx: number) => padLeft + (idx / (points.length - 1)) * chartW;
  const yFor = (val: number) =>
    padTop + chartH - ((val - minVal) / Math.max(1, maxVal - minVal)) * chartH;

  const valueLinePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(2)} ${yFor(pt.value).toFixed(2)}`)
    .join(' ');

  const areaPath = `${valueLinePath} L ${xFor(points.length - 1).toFixed(2)} ${(padTop + chartH).toFixed(2)} L ${xFor(0).toFixed(2)} ${(padTop + chartH).toFixed(2)} Z`;

  const investedLinePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(2)} ${yFor(pt.invested).toFixed(2)}`)
    .join(' ');

  const gridTicks = [0, 0.33, 0.66, 1].map((ratio) => ({
    y: padTop + chartH * (1 - ratio),
    val: minVal + (maxVal - minVal) * ratio,
  }));

  const activeIdx = hoverIdx ?? points.length - 1;
  const activeX = xFor(activeIdx);
  const activeY = yFor(active.value);

  const strokeColor = isPositive ? 'var(--wf-gain)' : 'var(--wf-loss)';

  return (
    <div className="wf-card flex flex-col p-5" data-testid="wealthfolio-performance-chart">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
              Portfolio Performance
            </h2>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${
                isPositive ? 'wf-gain-pill' : 'wf-loss-pill'
              }`}
            >
              {formatSignedCurrency(periodDelta, baseCurrency, privacyMode)} (
              {formatPercent(periodDeltaPct, true)})
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 text-xs tabular-nums" style={{ color: 'var(--wf-muted)' }}>
            <span>
              <strong style={{ color: 'var(--wf-fg)' }}>
                {formatCurrency(active.value, baseCurrency, privacyMode)}
              </strong>{' '}
              on {active.label} ({active.date})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-0.5 w-3 rounded-full"
                style={{ backgroundColor: 'var(--wf-gold)' }}
              />
              Basis: {formatCurrency(active.invested, baseCurrency, privacyMode)}
            </span>
          </div>
        </div>

        <div
          className="inline-flex rounded-full p-0.5"
          style={{
            backgroundColor: 'var(--wf-subtle)',
            border: '1px solid var(--wf-border)',
          }}
          role="group"
          aria-label="Chart timeframe"
        >
          {TIMEFRAMES.map((tf) => {
            const selected = tf === timeframe;
            return (
              <button
                key={tf}
                type="button"
                data-testid={`wealthfolio-tf-${tf}`}
                onClick={() => {
                  setHoverIdx(null);
                  onTimeframeChange(tf);
                }}
                className="rounded-full px-3 py-1 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: selected ? 'var(--wf-surface-elevated)' : 'transparent',
                  color: selected ? 'var(--wf-fg)' : 'var(--wf-muted)',
                  boxShadow: selected ? '0 1px 2px rgba(0,0,0,0.08)' : 'none',
                }}
              >
                {tf}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-4 w-full">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-56 w-full overflow-visible select-none"
          role="img"
          aria-label={`Portfolio performance area chart for ${timeframe} timeframe`}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.24" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {gridTicks.map((tick, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={tick.y}
                y2={tick.y}
                stroke="var(--wf-border)"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
              {!privacyMode && (
                <text
                  x={width - padRight}
                  y={tick.y - 4}
                  textAnchor="end"
                  fontSize="10"
                  fill="var(--wf-muted)"
                >
                  {formatCurrency(tick.val, baseCurrency, false).replace(/\.00$/, '')}
                </text>
              )}
            </g>
          ))}

          <path d={areaPath} fill={`url(#${gradientId})`} />

          <path
            d={investedLinePath}
            fill="none"
            stroke="var(--wf-gold)"
            strokeWidth="1.6"
            strokeDasharray="5 4"
            opacity="0.75"
          />

          <path
            d={valueLinePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {hoverIdx !== null && (
            <line
              x1={activeX}
              x2={activeX}
              y1={padTop}
              y2={padTop + chartH}
              stroke="var(--wf-border-strong)"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          )}

          <circle
            cx={activeX}
            cy={activeY}
            r="4.5"
            fill="var(--wf-surface)"
            stroke={strokeColor}
            strokeWidth="2.5"
          />

          {/* X-axis anchor labels */}
          {[0, Math.floor((points.length - 1) / 2), points.length - 1].map((idx) => (
            <text
              key={idx}
              x={xFor(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'}
              fontSize="10.5"
              fill="var(--wf-muted)"
            >
              {points[idx].label}
            </text>
          ))}

          {/* Interactive hit targets */}
          {points.map((pt, idx) => {
            const sliceW = chartW / Math.max(1, points.length - 1);
            return (
              <rect
                key={pt.date + idx}
                x={Math.max(padLeft, xFor(idx) - sliceW / 2)}
                y={padTop}
                width={sliceW}
                height={chartH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
