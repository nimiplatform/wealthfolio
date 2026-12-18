import { ArrowUpRight, Landmark, TrendingDown, TrendingUp } from 'lucide-react';
import {
  computeActivityTotal,
  computePerformanceSeries,
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
} from '@/lib/portfolio-math';
import type {
  Activity,
  AppView,
  PortfolioSummary,
  PortfolioTimeframe,
} from '@/lib/types';
import { AllocationDonut } from './AllocationDonut';
import { PerformanceChart } from './PerformanceChart';

interface DashboardViewProps {
  readonly summary: PortfolioSummary;
  readonly activities: readonly Activity[];
  readonly timeframe: PortfolioTimeframe;
  readonly onTimeframeChange: (tf: PortfolioTimeframe) => void;
  readonly privacyMode: boolean;
  readonly onNavigate: (view: AppView) => void;
}

export function DashboardView({
  summary,
  activities,
  timeframe,
  onTimeframeChange,
  privacyMode,
  onNavigate,
}: DashboardViewProps) {
  const perfSeries = computePerformanceSeries(summary, timeframe);
  const topHoldings = summary.holdings.filter((h) => !h.isCash).slice(0, 6);
  const recentActivities = [...activities]
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .slice(0, 5);
  const accountNameById = new Map(summary.accounts.map((a) => [a.account.id, a.account.name]));

  const gainPositive = summary.unrealizedGain >= 0;
  const dayPositive = summary.dayChange >= 0;

  return (
    <div className="space-y-6" data-testid="wealthfolio-dashboard-view">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <div className="wf-card p-5 xl:col-span-1">
          <div className="text-xs font-medium" style={{ color: 'var(--wf-muted)' }}>
            Net Worth
          </div>
          <div
            data-testid="wealthfolio-net-worth"
            className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums"
            style={{ color: 'var(--wf-fg)' }}
          >
            {formatCurrency(summary.netWorth, summary.baseCurrency, privacyMode)}
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-xs tabular-nums" style={{ color: 'var(--wf-muted)' }}>
            <span>Cash: {formatCurrency(summary.totalCash, summary.baseCurrency, privacyMode)}</span>
          </div>
        </div>

        <div className="wf-card p-5">
          <div className="text-xs font-medium" style={{ color: 'var(--wf-muted)' }}>
            Total Invested
          </div>
          <div
            className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums"
            style={{ color: 'var(--wf-fg)' }}
          >
            {formatCurrency(summary.totalInvested, summary.baseCurrency, privacyMode)}
          </div>
          <div className="mt-2 text-xs tabular-nums" style={{ color: 'var(--wf-muted)' }}>
            Market: {formatCurrency(summary.totalMarketValue, summary.baseCurrency, privacyMode)}
          </div>
        </div>

        <div className="wf-card p-5">
          <div className="text-xs font-medium" style={{ color: 'var(--wf-muted)' }}>
            Unrealized Gain / Loss
          </div>
          <div
            className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums"
            style={{ color: gainPositive ? 'var(--wf-gain)' : 'var(--wf-loss)' }}
          >
            {formatSignedCurrency(summary.unrealizedGain, summary.baseCurrency, privacyMode)}
          </div>
          <div className="mt-2 flex items-center gap-1 text-xs font-medium tabular-nums">
            {gainPositive ? (
              <TrendingUp className="h-3.5 w-3.5" style={{ color: 'var(--wf-gain)' }} />
            ) : (
              <TrendingDown className="h-3.5 w-3.5" style={{ color: 'var(--wf-loss)' }} />
            )}
            <span style={{ color: gainPositive ? 'var(--wf-gain)' : 'var(--wf-loss)' }}>
              {formatPercent(summary.unrealizedGainPct, true)} on cost basis
            </span>
          </div>
        </div>

        <div className="wf-card p-5">
          <div className="text-xs font-medium" style={{ color: 'var(--wf-muted)' }}>
            Day Change
          </div>
          <div
            className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums"
            style={{ color: dayPositive ? 'var(--wf-gain)' : 'var(--wf-loss)' }}
          >
            {formatSignedCurrency(summary.dayChange, summary.baseCurrency, privacyMode)}
          </div>
          <div
            className="mt-2 text-xs font-medium tabular-nums"
            style={{ color: dayPositive ? 'var(--wf-gain)' : 'var(--wf-loss)' }}
          >
            {formatPercent(summary.dayChangePct, true)} vs prev close
          </div>
        </div>

        <div className="wf-card p-5">
          <div className="text-xs font-medium" style={{ color: 'var(--wf-muted)' }}>
            Dividends YTD
          </div>
          <div
            className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums"
            style={{ color: 'var(--wf-gold)' }}
          >
            {formatCurrency(summary.dividendsYtd, summary.baseCurrency, privacyMode)}
          </div>
          <div className="mt-2 text-xs tabular-nums" style={{ color: 'var(--wf-muted)' }}>
            {summary.netWorth > 0
              ? `${((summary.dividendsYtd / summary.netWorth) * 100).toFixed(2)}% portfolio yield`
              : '0.00% yield'}
          </div>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <PerformanceChart
            points={perfSeries}
            timeframe={timeframe}
            onTimeframeChange={onTimeframeChange}
            baseCurrency={summary.baseCurrency}
            privacyMode={privacyMode}
          />
        </div>
        <div className="lg:col-span-5">
          <AllocationDonut
            allocation={summary.allocation}
            netWorth={summary.netWorth}
            baseCurrency={summary.baseCurrency}
            privacyMode={privacyMode}
          />
        </div>
      </div>

      {/* Accounts Snapshot */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
            Accounts
          </h2>
          <button
            type="button"
            onClick={() => onNavigate('holdings')}
            className="inline-flex items-center gap-1 text-xs font-medium hover:underline"
            style={{ color: 'var(--wf-muted)' }}
          >
            View all holdings <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {summary.accounts.map((acc) => {
            const accPos = acc.unrealizedGain >= 0;
            return (
              <div
                key={acc.account.id}
                className="wf-card flex flex-col justify-between p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium" style={{ color: 'var(--wf-muted)' }}>
                      {acc.account.type}
                    </div>
                    <div className="mt-0.5 text-sm font-semibold" style={{ color: 'var(--wf-fg)' }}>
                      {acc.account.name}
                    </div>
                  </div>
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{ backgroundColor: 'var(--wf-subtle)', color: 'var(--wf-muted)' }}
                  >
                    <Landmark className="h-4 w-4" />
                  </div>
                </div>

                <div className="mt-4">
                  <div
                    className="text-xl font-semibold tracking-tight tabular-nums"
                    style={{ color: 'var(--wf-fg)' }}
                  >
                    {formatCurrency(acc.totalValue, acc.account.currency, privacyMode)}
                  </div>
                  <div className="mt-1 flex items-center justify-between text-xs tabular-nums">
                    <span style={{ color: 'var(--wf-muted)' }}>
                      {acc.portfolioWeightPct.toFixed(1)}% of portfolio
                    </span>
                    {acc.investedCostBasis > 0 ? (
                      <span style={{ color: accPos ? 'var(--wf-gain)' : 'var(--wf-loss)' }}>
                        {formatPercent(acc.unrealizedGainPct, true)}
                      </span>
                    ) : (
                      <span style={{ color: 'var(--wf-muted)' }}>Cash reserve</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Top Holdings + Recent Activity */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="wf-card p-5 lg:col-span-7">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
              Top Holdings
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('holdings')}
              className="text-xs font-medium hover:underline"
              style={{ color: 'var(--wf-muted)' }}
            >
              Manage holdings
            </button>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b" style={{ borderColor: 'var(--wf-border)', color: 'var(--wf-muted)' }}>
                  <th className="py-2 font-medium">Asset</th>
                  <th className="py-2 text-right font-medium">Value</th>
                  <th className="py-2 text-right font-medium">Gain / Loss</th>
                  <th className="py-2 text-right font-medium">Weight</th>
                </tr>
              </thead>
              <tbody>
                {topHoldings.map((h) => (
                  <tr
                    key={h.id}
                    className="border-b last:border-b-0"
                    style={{ borderColor: 'var(--wf-border)' }}
                  >
                    <td className="py-2.5 pr-2">
                      <div className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                        {h.symbol}
                      </div>
                      <div className="truncate max-w-[200px]" style={{ color: 'var(--wf-muted)' }}>
                        {h.name}
                      </div>
                    </td>
                    <td className="py-2.5 text-right font-medium tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                      {formatCurrency(h.marketValue, h.currency, privacyMode)}
                    </td>
                    <td
                      className="py-2.5 text-right font-medium tabular-nums"
                      style={{ color: h.unrealizedGain >= 0 ? 'var(--wf-gain)' : 'var(--wf-loss)' }}
                    >
                      {formatSignedCurrency(h.unrealizedGain, h.currency, privacyMode)} (
                      {formatPercent(h.unrealizedGainPct, true)})
                    </td>
                    <td className="py-2.5 text-right tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                      {h.weightPct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="wf-card p-5 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
              Recent Activity
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('activity')}
              className="text-xs font-medium hover:underline"
              style={{ color: 'var(--wf-muted)' }}
            >
              Open ledger
            </button>
          </div>
          <div className="mt-3 divide-y" style={{ borderColor: 'var(--wf-border)' }}>
            {recentActivities.map((act) => {
              const total = computeActivityTotal(act);
              return (
                <div
                  key={act.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-xs"
                  style={{ borderColor: 'var(--wf-border)' }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                        style={{
                          backgroundColor: 'var(--wf-subtle)',
                          color: 'var(--wf-fg)',
                        }}
                      >
                        {act.type}
                      </span>
                      <span className="truncate font-semibold" style={{ color: 'var(--wf-fg)' }}>
                        {act.symbol}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate" style={{ color: 'var(--wf-muted)' }}>
                      {accountNameById.get(act.accountId) ?? act.accountId} · {act.date}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-semibold tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                    {formatCurrency(total, act.currency, privacyMode)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
