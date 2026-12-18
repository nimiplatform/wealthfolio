import { useMemo, useState } from 'react';
import { Plus, Scale, SlidersHorizontal, Target, Trash2 } from 'lucide-react';
import {
  ASSET_CLASS_COLORS,
  computeRebalancePlan,
  formatCurrency,
  formatSignedCurrency,
  normalizeTargetAllocation,
  round2,
} from '@/lib/portfolio-math';
import {
  ASSET_CLASSES,
  type AssetClass,
  type PortfolioSummary,
  type TargetAllocation,
} from '@/lib/types';

interface GoalsRebalanceViewProps {
  readonly summary: PortfolioSummary;
  readonly targetAllocation: TargetAllocation;
  readonly driftTolerancePct: number;
  readonly privacyMode: boolean;
  readonly onUpdateTargetAllocation: (next: TargetAllocation) => void;
  readonly onUpdateDriftTolerance: (pct: number) => void;
  readonly onOpenAddGoal: () => void;
  readonly onDeleteGoal: (id: string) => void;
}

export function GoalsRebalanceView({
  summary,
  targetAllocation,
  driftTolerancePct,
  privacyMode,
  onUpdateTargetAllocation,
  onUpdateDriftTolerance,
  onOpenAddGoal,
  onDeleteGoal,
}: GoalsRebalanceViewProps) {
  const [freshCash, setFreshCash] = useState<string>('5000');
  const [rebalanceMode, setRebalanceMode] = useState<'full' | 'buy-only'>('full');

  const targetSum = useMemo(
    () =>
      round2(
        ASSET_CLASSES.reduce((sum, cls) => sum + (targetAllocation[cls] ?? 0), 0),
      ),
    [targetAllocation],
  );

  const numericFreshCash = Math.max(0, Number(freshCash) || 0);

  const rebalanceRows = useMemo(
    () =>
      computeRebalancePlan(
        summary.allocation,
        summary.netWorth,
        numericFreshCash,
        rebalanceMode,
        driftTolerancePct,
      ),
    [summary.allocation, summary.netWorth, numericFreshCash, rebalanceMode, driftTolerancePct],
  );

  const totalBuys = round2(
    rebalanceRows
      .filter((r) => r.deltaAmount > 0)
      .reduce((sum, r) => sum + r.deltaAmount, 0),
  );
  const totalSells = round2(
    rebalanceRows
      .filter((r) => r.deltaAmount < 0)
      .reduce((sum, r) => sum + Math.abs(r.deltaAmount), 0),
  );

  const handleClassTargetChange = (cls: AssetClass, rawVal: string) => {
    const val = Math.max(0, Math.min(100, Number(rawVal) || 0));
    onUpdateTargetAllocation({
      ...targetAllocation,
      [cls]: val,
    });
  };

  return (
    <div className="space-y-6" data-testid="wealthfolio-goals-view">
      {/* Financial Goals */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
              Financial Goals
            </h2>
            <p className="text-xs" style={{ color: 'var(--wf-muted)' }}>
              Track milestones linked to your full net worth or earmarked accounts.
            </p>
          </div>
          <button
            type="button"
            data-testid="wealthfolio-add-goal-btn"
            onClick={onOpenAddGoal}
            className="wf-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Goal
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {summary.goals.map(({ goal, currentValue, remainingAmount, progressPct, estimatedMonths }) => (
            <div key={goal.id} className="wf-card flex flex-col justify-between p-5" data-testid="wealthfolio-goal-card">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div
                      className="flex h-8 w-8 items-center justify-center rounded-xl"
                      style={{ backgroundColor: 'var(--wf-gold-bg)', color: 'var(--wf-gold)' }}
                    >
                      <Target className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold" style={{ color: 'var(--wf-fg)' }}>
                        {goal.name}
                      </h3>
                      <div className="text-[11px]" style={{ color: 'var(--wf-muted)' }}>
                        Target by {goal.targetDate}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteGoal(goal.id)}
                    className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
                    style={{ color: 'var(--wf-muted)' }}
                    aria-label={`Delete goal ${goal.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {goal.notes && (
                  <p className="mt-2.5 text-xs" style={{ color: 'var(--wf-muted)' }}>
                    {goal.notes}
                  </p>
                )}
              </div>

              <div className="mt-4 space-y-2">
                <div className="flex items-baseline justify-between text-xs tabular-nums">
                  <span className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                    {formatCurrency(currentValue, summary.baseCurrency, privacyMode)}
                  </span>
                  <span style={{ color: 'var(--wf-muted)' }}>
                    of {formatCurrency(goal.targetAmount, summary.baseCurrency, privacyMode)}
                  </span>
                </div>
                <div
                  className="h-2 w-full overflow-hidden rounded-full"
                  style={{ backgroundColor: 'var(--wf-subtle)' }}
                >
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${progressPct}%`,
                      backgroundColor: progressPct >= 100 ? 'var(--wf-gain)' : 'var(--wf-gold)',
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                  <span className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                    {progressPct.toFixed(1)}% funded
                  </span>
                  <span>
                    {remainingAmount <= 0
                      ? 'Goal reached'
                      : estimatedMonths !== null
                        ? `~${estimatedMonths} mo at ${formatCurrency(goal.monthlyContribution, summary.baseCurrency, privacyMode)}/mo`
                        : `${formatCurrency(remainingAmount, summary.baseCurrency, privacyMode)} remaining`}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Target Allocation & Rebalancing Calculator */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="wf-card p-5 lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4" style={{ color: 'var(--wf-gold)' }} />
              <h2 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
                Target Asset Allocation
              </h2>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                Math.abs(targetSum - 100) < 0.05 ? 'wf-gain-pill' : 'wf-warn-pill'
              }`}
            >
              Sum: {targetSum.toFixed(1)}%
            </span>
          </div>

          <div className="mt-4 space-y-3">
            {ASSET_CLASSES.map((cls) => {
              const colorVar = ASSET_CLASS_COLORS[cls].cssVar;
              const val = targetAllocation[cls] ?? 0;
              return (
                <div key={cls} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-medium" style={{ color: 'var(--wf-fg)' }}>
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: colorVar }}
                      />
                      {cls}
                    </span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={val}
                        onChange={(e) => handleClassTargetChange(cls, e.target.value)}
                        aria-label={`Target percent for ${cls}`}
                        className="wf-input w-16 rounded-lg px-2 py-0.5 text-right text-xs tabular-nums"
                      />
                      <span style={{ color: 'var(--wf-muted)' }}>%</span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    value={val}
                    onChange={(e) => handleClassTargetChange(cls, e.target.value)}
                    aria-label={`${cls} target weight slider`}
                    className="h-1.5 w-full cursor-pointer accent-amber-600"
                  />
                </div>
              );
            })}
          </div>

          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-4"
            style={{ borderColor: 'var(--wf-border)' }}
          >
            <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--wf-muted)' }}>
              <span>Drift band:</span>
              <input
                type="number"
                min={0}
                max={15}
                step={0.5}
                value={driftTolerancePct}
                onChange={(e) =>
                  onUpdateDriftTolerance(Math.max(0, Math.min(15, Number(e.target.value) || 0)))
                }
                className="wf-input w-14 rounded-lg px-2 py-1 text-right text-xs tabular-nums"
              />
              <span>%</span>
            </label>

            {Math.abs(targetSum - 100) >= 0.05 && (
              <button
                type="button"
                onClick={() => onUpdateTargetAllocation(normalizeTargetAllocation(targetAllocation))}
                className="wf-btn-secondary rounded-xl px-3 py-1.5 text-xs font-semibold"
              >
                Normalize to 100%
              </button>
            )}
          </div>
        </div>

        {/* Exact Rebalance Delta Calculator */}
        <div className="wf-card p-5 lg:col-span-7" data-testid="wealthfolio-rebalance-table">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Scale className="h-4 w-4" style={{ color: 'var(--wf-gold)' }} />
                <h2 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
                  Rebalancing Calculator
                </h2>
              </div>
              <p className="mt-0.5 text-xs" style={{ color: 'var(--wf-muted)' }}>
                Exact buy/sell deltas to align portfolio weights with your target allocation.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex rounded-full p-0.5"
                style={{
                  backgroundColor: 'var(--wf-subtle)',
                  border: '1px solid var(--wf-border)',
                }}
              >
                <button
                  type="button"
                  onClick={() => setRebalanceMode('full')}
                  className="rounded-full px-3 py-1 text-xs font-medium"
                  style={{
                    backgroundColor:
                      rebalanceMode === 'full' ? 'var(--wf-surface-elevated)' : 'transparent',
                    color: rebalanceMode === 'full' ? 'var(--wf-fg)' : 'var(--wf-muted)',
                  }}
                >
                  Full Rebalance
                </button>
                <button
                  type="button"
                  onClick={() => setRebalanceMode('buy-only')}
                  className="rounded-full px-3 py-1 text-xs font-medium"
                  style={{
                    backgroundColor:
                      rebalanceMode === 'buy-only' ? 'var(--wf-surface-elevated)' : 'transparent',
                    color: rebalanceMode === 'buy-only' ? 'var(--wf-fg)' : 'var(--wf-muted)',
                  }}
                >
                  Buy-Only Cash
                </button>
              </div>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl p-3" style={{ backgroundColor: 'var(--wf-subtle)' }}>
            <label className="flex items-center gap-2 text-xs font-medium" style={{ color: 'var(--wf-fg)' }}>
              <span>Fresh Cash Contribution:</span>
              <input
                type="number"
                min={0}
                step={100}
                value={freshCash}
                onChange={(e) => setFreshCash(e.target.value)}
                aria-label="Fresh cash contribution"
                className="wf-input w-28 rounded-lg px-2.5 py-1 text-right text-xs font-semibold tabular-nums"
              />
            </label>
            <div className="flex items-center gap-4 text-xs tabular-nums">
              <span style={{ color: 'var(--wf-gain)' }}>
                Buys: <strong>{formatCurrency(totalBuys, summary.baseCurrency, privacyMode)}</strong>
              </span>
              <span style={{ color: 'var(--wf-loss)' }}>
                Sells: <strong>{formatCurrency(totalSells, summary.baseCurrency, privacyMode)}</strong>
              </span>
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b text-[11px] uppercase" style={{ borderColor: 'var(--wf-border)', color: 'var(--wf-muted)' }}>
                  <th className="py-2 font-semibold">Asset Class</th>
                  <th className="py-2 text-right font-semibold">Actual %</th>
                  <th className="py-2 text-right font-semibold">Target %</th>
                  <th className="py-2 text-right font-semibold">Drift</th>
                  <th className="py-2 text-right font-semibold">Target Value</th>
                  <th className="py-2 text-right font-semibold">Rebalance Delta</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: 'var(--wf-border)' }}>
                {rebalanceRows.map((row) => (
                  <tr key={row.assetClass}>
                    <td className="py-2.5 font-semibold" style={{ color: 'var(--wf-fg)' }}>
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: ASSET_CLASS_COLORS[row.assetClass].cssVar }}
                        />
                        {row.assetClass}
                      </span>
                    </td>
                    <td className="py-2.5 text-right tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                      {row.actualPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 text-right tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                      {row.targetPct.toFixed(1)}%
                    </td>
                    <td
                      className="py-2.5 text-right font-medium tabular-nums"
                      style={{
                        color:
                          Math.abs(row.driftPct) <= driftTolerancePct
                            ? 'var(--wf-muted)'
                            : row.driftPct > 0
                              ? 'var(--wf-warn)'
                              : 'var(--wf-gain)',
                      }}
                    >
                      {row.driftPct > 0 ? '+' : ''}
                      {row.driftPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 text-right tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                      {formatCurrency(row.targetValue, summary.baseCurrency, privacyMode)}
                    </td>
                    <td className="py-2.5 text-right tabular-nums">
                      {row.action === 'HOLD' ? (
                        <span
                          className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase"
                          style={{ backgroundColor: 'var(--wf-subtle)', color: 'var(--wf-muted)' }}
                        >
                          On Target
                        </span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            row.action === 'BUY' ? 'wf-gain-pill' : 'wf-loss-pill'
                          }`}
                        >
                          {row.action}{' '}
                          {formatSignedCurrency(row.deltaAmount, summary.baseCurrency, privacyMode)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
