import { describe, expect, it } from 'vitest';
import {
  computePerformanceSeries,
  computePortfolioSummary,
  computeRebalancePlan,
  normalizeTargetAllocation,
  round2,
} from './portfolio-math';
import { createStarterWorkspace } from './starter-data';
import type { WealthfolioWorkspace } from './types';

describe('portfolio-math: cost basis, gains, drift, and rebalancing', () => {
  it('computes weighted-average cost basis, fees, realized gain, and unrealized P&L accurately', () => {
    const ws: WealthfolioWorkspace = {
      version: 1,
      accounts: [
        {
          id: 'acc-1',
          name: 'Brokerage',
          type: 'Taxable Brokerage',
          institution: 'Test',
          currency: 'USD',
        },
      ],
      quotes: {
        VTI: {
          symbol: 'VTI',
          name: 'Vanguard Total Stock Market ETF',
          assetClass: 'ETFs',
          price: 150,
          prevClose: 145,
          currency: 'USD',
        },
      },
      activities: [
        {
          id: 'a1',
          accountId: 'acc-1',
          type: 'DEPOSIT',
          date: '2026-01-01',
          symbol: 'CASH',
          name: 'Funding',
          assetClass: 'Cash',
          quantity: 1,
          unitPrice: 5000,
          fee: 0,
          currency: 'USD',
          notes: '',
        },
        {
          id: 'a2',
          accountId: 'acc-1',
          type: 'BUY',
          date: '2026-01-05',
          symbol: 'VTI',
          name: 'Vanguard Total Stock Market ETF',
          assetClass: 'ETFs',
          quantity: 10,
          unitPrice: 100,
          fee: 10,
          currency: 'USD',
          notes: '',
        },
        {
          id: 'a3',
          accountId: 'acc-1',
          type: 'BUY',
          date: '2026-02-05',
          symbol: 'VTI',
          name: 'Vanguard Total Stock Market ETF',
          assetClass: 'ETFs',
          quantity: 10,
          unitPrice: 120,
          fee: 10,
          currency: 'USD',
          notes: '',
        },
        {
          id: 'a4',
          accountId: 'acc-1',
          type: 'SELL',
          date: '2026-03-01',
          symbol: 'VTI',
          name: 'Vanguard Total Stock Market ETF',
          assetClass: 'ETFs',
          quantity: 5,
          unitPrice: 140,
          fee: 5,
          currency: 'USD',
          notes: '',
        },
        {
          id: 'a5',
          accountId: 'acc-1',
          type: 'DIVIDEND',
          date: '2026-06-15',
          symbol: 'VTI',
          name: 'Vanguard Total Stock Market ETF',
          assetClass: 'ETFs',
          quantity: 15,
          unitPrice: 2,
          fee: 0,
          currency: 'USD',
          notes: 'Q2 dividend',
        },
      ],
      goals: [],
      targetAllocation: {
        ETFs: 60,
        Equities: 0,
        Bonds: 0,
        Crypto: 0,
        Cash: 40,
        'Real Estate': 0,
      },
      preferences: {
        baseCurrency: 'USD',
        theme: 'auto',
        privacyMode: false,
        driftTolerancePct: 1,
      },
    };

    const summary = computePortfolioSummary(ws, '2026-12-18');
    const vti = summary.holdings.find((h) => h.symbol === 'VTI');
    expect(vti).toBeDefined();

    // Total bought: 20 shares for (1000+10) + (1200+10) = 2220 -> avg cost = 111.00/share
    // Sold 5 shares: cost removed = 555; net proceeds = 700 - 5 = 695; realized gain = +140
    // Remaining 15 shares: cost basis = 1665, market value = 15 * 150 = 2250, unrealized gain = +585
    expect(vti!.quantity).toBe(15);
    expect(vti!.avgCost).toBe(111);
    expect(vti!.costBasis).toBe(1665);
    expect(vti!.marketValue).toBe(2250);
    expect(vti!.unrealizedGain).toBe(585);
    expect(vti!.dayChange).toBe(75); // 15 * (150 - 145)
    expect(summary.realizedGain).toBe(140);
    expect(summary.dividendsYtd).toBe(30);

    // Cash = 5000 - 1010 - 1210 + 695 + 30 = 3505
    expect(summary.totalCash).toBe(3505);
    expect(summary.netWorth).toBe(round2(2250 + 3505));
    expect(summary.unrealizedGain).toBe(585);
  });

  it('maintains net worth, allocation sum, and goal invariants on starter workspace', () => {
    const ws = createStarterWorkspace();
    const summary = computePortfolioSummary(ws, '2026-12-18');

    expect(summary.netWorth).toBeGreaterThan(200000);
    expect(summary.netWorth).toBe(round2(summary.totalMarketValue + summary.totalCash));
    expect(summary.unrealizedGain).toBe(round2(summary.totalMarketValue - summary.totalInvested));
    expect(summary.dividendsYtd).toBeGreaterThan(2000);

    const allocSum = round2(summary.allocation.reduce((acc, a) => acc + a.actualPct, 0));
    expect(allocSum).toBeGreaterThanOrEqual(99.9);
    expect(allocSum).toBeLessThanOrEqual(100.1);

    expect(summary.goals).toHaveLength(3);
    const fiGoal = summary.goals.find((g) => g.goal.id === 'goal-fi');
    expect(fiGoal?.currentValue).toBe(summary.netWorth);
    expect(fiGoal?.estimatedMonths).toBeGreaterThan(0);
  });

  it('computes exact full rebalance deltas and buy-only fresh-cash deployment', () => {
    const ws = createStarterWorkspace();
    const summary = computePortfolioSummary(ws, '2026-12-18');

    // Full rebalance with $0 fresh cash and 0% drift band should have buys ~= sells
    const fullPlan = computeRebalancePlan(summary.allocation, summary.netWorth, 0, 'full', 0);
    const netDelta = round2(fullPlan.reduce((acc, r) => acc + r.deltaAmount, 0));
    expect(Math.abs(netDelta)).toBeLessThan(1);

    // Buy-only mode with $10,000 fresh cash must NEVER produce SELL actions and sum to ~$10,000
    const buyOnly = computeRebalancePlan(summary.allocation, summary.netWorth, 10000, 'buy-only', 1);
    expect(buyOnly.every((r) => r.action !== 'SELL')).toBe(true);
    const deployed = round2(buyOnly.reduce((acc, r) => acc + r.deltaAmount, 0));
    expect(Math.abs(deployed - 10000)).toBeLessThan(0.1);
  });

  it('normalizes uneven target allocations to exactly 100% and anchors performance series', () => {
    const normalized = normalizeTargetAllocation({
      Equities: 30,
      ETFs: 30,
      Bonds: 10,
      Crypto: 10,
      Cash: 0,
      'Real Estate': 0,
    });
    const sum = round2(Object.values(normalized).reduce((acc, v) => acc + v, 0));
    expect(sum).toBe(100);
    expect(normalized.Equities).toBe(37.5);

    const ws = createStarterWorkspace();
    const summary = computePortfolioSummary(ws, '2026-12-18');
    for (const tf of ['1M', '3M', '1Y', 'ALL'] as const) {
      const pts = computePerformanceSeries(summary, tf);
      expect(pts.length).toBeGreaterThanOrEqual(16);
      expect(pts[pts.length - 1].value).toBe(summary.netWorth);
      expect(pts[pts.length - 1].date).toBe('2026-12-18');
    }
  });
});
