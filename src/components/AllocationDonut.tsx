import { useState } from 'react';
import { formatCurrency, formatPercent } from '@/lib/portfolio-math';
import type { AssetClassAllocation } from '@/lib/types';

interface AllocationDonutProps {
  readonly allocation: readonly AssetClassAllocation[];
  readonly netWorth: number;
  readonly baseCurrency: string;
  readonly privacyMode: boolean;
}

export function AllocationDonut({
  allocation,
  netWorth,
  baseCurrency,
  privacyMode,
}: AllocationDonutProps) {
  const [hoveredClass, setHoveredClass] = useState<string | null>(null);

  const nonZero = allocation.filter((a) => a.value > 0);
  const radius = 64;
  const strokeWidth = 22;
  const circumference = 2 * Math.PI * radius;

  let cumulativeFraction = 0;
  const slices = nonZero.map((row) => {
    const fraction = netWorth > 0 ? row.value / netWorth : 0;
    const dashLength = Math.max(0, fraction * circumference - 1.5);
    const dashOffset = -cumulativeFraction * circumference;
    cumulativeFraction += fraction;
    return {
      ...row,
      dashLength,
      dashOffset,
    };
  });

  const activeSlice = hoveredClass
    ? allocation.find((a) => a.assetClass === hoveredClass) ?? null
    : null;

  return (
    <div className="wf-card flex flex-col p-5" data-testid="wealthfolio-allocation-donut">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
          Asset Allocation
        </h2>
        <span className="text-xs" style={{ color: 'var(--wf-muted)' }}>
          Actual vs Target
        </span>
      </div>

      <div className="mt-4 flex flex-col items-center gap-5 sm:flex-row lg:flex-col xl:flex-row">
        <div className="relative flex h-44 w-44 shrink-0 items-center justify-center">
          <svg
            viewBox="0 0 176 176"
            className="h-44 w-44 -rotate-90"
            role="img"
            aria-label="Asset allocation donut chart"
          >
            <circle
              cx="88"
              cy="88"
              r={radius}
              fill="none"
              stroke="var(--wf-subtle)"
              strokeWidth={strokeWidth}
            />
            {slices.map((slice) => {
              const isHovered = hoveredClass === slice.assetClass;
              return (
                <circle
                  key={slice.assetClass}
                  cx="88"
                  cy="88"
                  r={radius}
                  fill="none"
                  stroke={slice.colorVar}
                  strokeWidth={isHovered ? strokeWidth + 3 : strokeWidth}
                  strokeDasharray={`${slice.dashLength} ${circumference}`}
                  strokeDashoffset={slice.dashOffset}
                  style={{
                    transition: 'stroke-width 140ms ease, opacity 140ms ease',
                    opacity: hoveredClass && !isHovered ? 0.45 : 1,
                    cursor: 'pointer',
                  }}
                  onMouseEnter={() => setHoveredClass(slice.assetClass)}
                  onMouseLeave={() => setHoveredClass(null)}
                />
              );
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
            <span className="text-[11px] font-medium" style={{ color: 'var(--wf-muted)' }}>
              {activeSlice ? activeSlice.assetClass : 'Portfolio'}
            </span>
            <span
              className="mt-0.5 text-sm font-semibold tracking-tight tabular-nums"
              style={{ color: 'var(--wf-fg)' }}
            >
              {activeSlice
                ? formatPercent(activeSlice.actualPct)
                : formatCurrency(netWorth, baseCurrency, privacyMode)}
            </span>
            {activeSlice && (
              <span className="text-[11px] tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                {formatCurrency(activeSlice.value, baseCurrency, privacyMode)}
              </span>
            )}
          </div>
        </div>

        <div className="w-full flex-1 space-y-2.5">
          {allocation.map((row) => {
            const isHovered = hoveredClass === row.assetClass;
            const driftAbs = Math.abs(row.driftPct);
            const driftColor =
              driftAbs <= 1
                ? 'var(--wf-muted)'
                : row.driftPct > 0
                  ? 'var(--wf-warn)'
                  : 'var(--wf-gain)';

            return (
              <div
                key={row.assetClass}
                onMouseEnter={() => setHoveredClass(row.assetClass)}
                onMouseLeave={() => setHoveredClass(null)}
                className="rounded-lg px-2 py-1 transition-colors"
                style={{
                  backgroundColor: isHovered ? 'var(--wf-subtle)' : 'transparent',
                }}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 font-medium" style={{ color: 'var(--wf-fg)' }}>
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: row.colorVar }}
                    />
                    <span>{row.assetClass}</span>
                  </span>
                  <span className="flex items-center gap-2 tabular-nums">
                    <span className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                      {row.actualPct.toFixed(1)}%
                    </span>
                    <span className="text-[11px]" style={{ color: driftColor }}>
                      / {row.targetPct.toFixed(0)}%
                    </span>
                  </span>
                </div>
                <div
                  className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--wf-subtle)' }}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, row.actualPct)}%`,
                      backgroundColor: row.colorVar,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
