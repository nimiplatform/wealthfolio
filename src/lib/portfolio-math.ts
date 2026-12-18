import {
  ASSET_CLASSES,
  type Activity,
  type AssetClass,
  type AssetClassAllocation,
  type ComputedAccountSummary,
  type ComputedHolding,
  type GoalProgress,
  type PerformancePoint,
  type PortfolioSummary,
  type PortfolioTimeframe,
  type RebalanceRow,
  type TargetAllocation,
  type WealthfolioWorkspace,
} from './types';

export const ASSET_CLASS_COLORS: Readonly<
  Record<AssetClass, { readonly cssVar: string; readonly hex: string }>
> = {
  Equities: { cssVar: 'var(--wf-chart-equities)', hex: '#4f6b92' },
  ETFs: { cssVar: 'var(--wf-chart-etfs)', hex: '#aa8c3e' },
  Bonds: { cssVar: 'var(--wf-chart-bonds)', hex: '#7d6aa8' },
  Crypto: { cssVar: 'var(--wf-chart-crypto)', hex: '#b74583' },
  Cash: { cssVar: 'var(--wf-chart-cash)', hex: '#357941' },
  'Real Estate': { cssVar: 'var(--wf-chart-realestate)', hex: '#2f5b73' },
};

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function formatCurrency(
  amount: number,
  currency: string = 'USD',
  privacyMode: boolean = false,
): string {
  if (privacyMode) return '••••••';
  const safe = Number.isFinite(amount) ? amount : 0;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(safe);
  } catch {
    return `$${safe.toFixed(2)}`;
  }
}

export function formatSignedCurrency(
  amount: number,
  currency: string = 'USD',
  privacyMode: boolean = false,
): string {
  if (privacyMode) return '••••';
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = formatCurrency(Math.abs(safe), currency, false);
  if (safe > 0.004) return `+${formatted}`;
  if (safe < -0.004) return `-${formatted}`;
  return formatted;
}

export function formatPercent(value: number, signed: boolean = false): string {
  const safe = Number.isFinite(value) ? value : 0;
  const absStr = `${Math.abs(safe).toFixed(2)}%`;
  if (!signed) return `${safe.toFixed(2)}%`;
  if (safe > 0.004) return `+${absStr}`;
  if (safe < -0.004) return `-${absStr}`;
  return '0.00%';
}

export function computeActivityTotal(activity: Pick<Activity, 'type' | 'quantity' | 'unitPrice' | 'fee'>): number {
  const gross = Math.abs(activity.quantity * activity.unitPrice);
  const fee = Math.max(0, activity.fee || 0);
  switch (activity.type) {
    case 'BUY':
      return round2(gross + fee);
    case 'SELL':
      return round2(Math.max(0, gross - fee));
    case 'DIVIDEND':
      return round2(Math.max(0, gross - fee));
    case 'DEPOSIT':
      return round2(Math.max(0, gross - fee));
    case 'WITHDRAWAL':
      return round2(gross + fee);
    case 'FEE':
      return round2(gross > 0 ? gross : fee);
  }
}

interface PositionBucket {
  accountId: string;
  symbol: string;
  name: string;
  assetClass: AssetClass;
  currency: string;
  quantity: number;
  costBasis: number;
  lastTradePrice: number;
}

/**
 * Replays all activities chronologically to derive weighted-average cost basis,
 * live market values, per-account cash balances, unrealized/realized gains,
 * YTD dividends, asset-class allocation, drift, and goal progress.
 */
export function computePortfolioSummary(
  workspace: WealthfolioWorkspace,
  asOfDate: string = getTodayIso(),
): PortfolioSummary {
  const baseCurrency = workspace.preferences.baseCurrency || 'USD';
  const accountById = new Map(workspace.accounts.map((a) => [a.id, a]));
  const cashByAccount = new Map<string, number>();
  for (const acc of workspace.accounts) {
    cashByAccount.set(acc.id, 0);
  }

  const positions = new Map<string, PositionBucket>();
  const currentYear = asOfDate.slice(0, 4);

  let dividendsYtd = 0;
  let realizedGain = 0;
  let totalFees = 0;

  const chronological = [...workspace.activities].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );

  for (const act of chronological) {
    const account = accountById.get(act.accountId);
    if (!account) continue;

    const fee = Math.max(0, Number.isFinite(act.fee) ? act.fee : 0);
    const qty = Math.max(0, Number.isFinite(act.quantity) ? act.quantity : 0);
    const unitPrice = Math.max(0, Number.isFinite(act.unitPrice) ? act.unitPrice : 0);
    const gross = qty * unitPrice;
    const prevCash = cashByAccount.get(act.accountId) ?? 0;

    totalFees += fee;

    if (act.type === 'DEPOSIT') {
      cashByAccount.set(act.accountId, prevCash + gross - fee);
      continue;
    }

    if (act.type === 'WITHDRAWAL') {
      cashByAccount.set(act.accountId, Math.max(0, prevCash - gross - fee));
      continue;
    }

    if (act.type === 'FEE') {
      const feeCharge = gross > 0 ? gross : fee;
      if (gross > 0) totalFees += gross;
      cashByAccount.set(act.accountId, Math.max(0, prevCash - feeCharge));
      continue;
    }

    if (act.type === 'DIVIDEND') {
      const netDiv = Math.max(0, gross - fee);
      cashByAccount.set(act.accountId, prevCash + netDiv);
      if (act.date.startsWith(currentYear)) {
        dividendsYtd += netDiv;
      }
      continue;
    }

    const symbol = (act.symbol || 'UNKNOWN').trim().toUpperCase();
    const key = `${act.accountId}::${symbol}`;
    const existing = positions.get(key) ?? {
      accountId: act.accountId,
      symbol,
      name: act.name || workspace.quotes[symbol]?.name || symbol,
      assetClass: workspace.quotes[symbol]?.assetClass ?? act.assetClass,
      currency: act.currency || account.currency || baseCurrency,
      quantity: 0,
      costBasis: 0,
      lastTradePrice: unitPrice,
    };

    if (act.type === 'BUY') {
      const totalCost = gross + fee;
      existing.quantity = round4(existing.quantity + qty);
      existing.costBasis = round2(existing.costBasis + totalCost);
      existing.lastTradePrice = unitPrice > 0 ? unitPrice : existing.lastTradePrice;
      positions.set(key, existing);
      cashByAccount.set(act.accountId, Math.max(0, prevCash - totalCost));
    } else if (act.type === 'SELL') {
      const soldQty = Math.min(existing.quantity, qty);
      if (soldQty > 0 && existing.quantity > 0) {
        const avgCost = existing.costBasis / existing.quantity;
        const costRemoved = avgCost * soldQty;
        const netProceeds = Math.max(0, soldQty * unitPrice - fee);
        realizedGain += netProceeds - costRemoved;
        existing.quantity = round4(Math.max(0, existing.quantity - soldQty));
        existing.costBasis = round2(Math.max(0, existing.costBasis - costRemoved));
        existing.lastTradePrice = unitPrice > 0 ? unitPrice : existing.lastTradePrice;
        positions.set(key, existing);
        cashByAccount.set(act.accountId, prevCash + netProceeds);
      }
    }
  }

  // Build non-cash holdings and compute market totals
  const rawHoldings: Omit<
    ComputedHolding,
    'weightPct' | 'classActualPct' | 'classTargetPct' | 'classDriftPct'
  >[] = [];

  let totalInvested = 0;
  let totalMarketValue = 0;
  let totalDayChange = 0;
  let totalPrevValue = 0;

  for (const pos of positions.values()) {
    if (pos.quantity <= 0.00005) continue;
    const account = accountById.get(pos.accountId);
    if (!account) continue;

    const quote = workspace.quotes[pos.symbol];
    const marketPrice = quote?.price ?? pos.lastTradePrice;
    const prevClose = quote?.prevClose ?? marketPrice;
    const marketValue = round2(pos.quantity * marketPrice);
    const prevValue = pos.quantity * prevClose;
    const costBasis = round2(pos.costBasis);
    const avgCost = pos.quantity > 0 ? round2(costBasis / pos.quantity) : 0;
    const unrealizedGain = round2(marketValue - costBasis);
    const unrealizedGainPct = costBasis > 0 ? round2((unrealizedGain / costBasis) * 100) : 0;
    const dayChange = round2(marketValue - prevValue);
    const dayChangePct = prevValue > 0 ? round2((dayChange / prevValue) * 100) : 0;

    totalInvested += costBasis;
    totalMarketValue += marketValue;
    totalDayChange += dayChange;
    totalPrevValue += prevValue;

    rawHoldings.push({
      id: `${pos.accountId}::${pos.symbol}`,
      accountId: pos.accountId,
      accountName: account.name,
      accountType: account.type,
      symbol: pos.symbol,
      name: quote?.name || pos.name,
      assetClass: quote?.assetClass ?? pos.assetClass,
      quantity: pos.quantity,
      avgCost,
      marketPrice: round2(marketPrice),
      prevClose: round2(prevClose),
      costBasis,
      marketValue,
      unrealizedGain,
      unrealizedGainPct,
      dayChange,
      dayChangePct,
      currency: pos.currency,
      isCash: false,
    });
  }

  let totalCash = 0;
  for (const acc of workspace.accounts) {
    const cash = round2(Math.max(0, cashByAccount.get(acc.id) ?? 0));
    totalCash = round2(totalCash + cash);
    if (cash >= 0.01) {
      totalPrevValue += cash;
      rawHoldings.push({
        id: `${acc.id}::CASH`,
        accountId: acc.id,
        accountName: acc.name,
        accountType: acc.type,
        symbol: 'CASH',
        name: `${acc.name} Cash`,
        assetClass: 'Cash',
        quantity: cash,
        avgCost: 1,
        marketPrice: 1,
        prevClose: 1,
        costBasis: cash,
        marketValue: cash,
        unrealizedGain: 0,
        unrealizedGainPct: 0,
        dayChange: 0,
        dayChangePct: 0,
        currency: acc.currency || baseCurrency,
        isCash: true,
      });
    }
  }

  totalInvested = round2(totalInvested);
  totalMarketValue = round2(totalMarketValue);
  totalCash = round2(totalCash);
  const netWorth = round2(totalMarketValue + totalCash);
  const unrealizedGain = round2(totalMarketValue - totalInvested);
  const unrealizedGainPct =
    totalInvested > 0 ? round2((unrealizedGain / totalInvested) * 100) : 0;
  const dayChange = round2(totalDayChange);
  const dayChangePct =
    totalPrevValue > 0 ? round2((dayChange / totalPrevValue) * 100) : 0;

  // Compute asset-class allocation
  const classValues = new Map<AssetClass, number>();
  for (const cls of ASSET_CLASSES) classValues.set(cls, 0);
  for (const h of rawHoldings) {
    classValues.set(h.assetClass, round2((classValues.get(h.assetClass) ?? 0) + h.marketValue));
  }

  const allocation: AssetClassAllocation[] = ASSET_CLASSES.map((assetClass) => {
    const value = round2(classValues.get(assetClass) ?? 0);
    const actualPct = netWorth > 0 ? round2((value / netWorth) * 100) : 0;
    const targetPct = round2(workspace.targetAllocation[assetClass] ?? 0);
    const driftPct = round2(actualPct - targetPct);
    const color = ASSET_CLASS_COLORS[assetClass];
    return {
      assetClass,
      value,
      actualPct,
      targetPct,
      driftPct,
      colorVar: color.cssVar,
      hexFallback: color.hex,
    };
  });

  const allocByClass = new Map(allocation.map((a) => [a.assetClass, a]));

  const holdings: ComputedHolding[] = rawHoldings
    .map((h) => {
      const alloc = allocByClass.get(h.assetClass);
      const weightPct = netWorth > 0 ? round2((h.marketValue / netWorth) * 100) : 0;
      return {
        ...h,
        weightPct,
        classActualPct: alloc?.actualPct ?? 0,
        classTargetPct: alloc?.targetPct ?? 0,
        classDriftPct: alloc?.driftPct ?? 0,
      };
    })
    .sort((a, b) => b.marketValue - a.marketValue);

  const accounts: ComputedAccountSummary[] = workspace.accounts.map((account) => {
    const accHoldings = holdings.filter((h) => h.accountId === account.id && !h.isCash);
    const cashBalance = round2(Math.max(0, cashByAccount.get(account.id) ?? 0));
    const holdingsMarketValue = round2(
      accHoldings.reduce((sum, h) => sum + h.marketValue, 0),
    );
    const investedCostBasis = round2(
      accHoldings.reduce((sum, h) => sum + h.costBasis, 0),
    );
    const totalValue = round2(holdingsMarketValue + cashBalance);
    const accGain = round2(holdingsMarketValue - investedCostBasis);
    const accGainPct =
      investedCostBasis > 0 ? round2((accGain / investedCostBasis) * 100) : 0;
    const accDayChange = round2(accHoldings.reduce((sum, h) => sum + h.dayChange, 0));
    const portfolioWeightPct = netWorth > 0 ? round2((totalValue / netWorth) * 100) : 0;
    return {
      account,
      investedCostBasis,
      holdingsMarketValue,
      cashBalance,
      totalValue,
      unrealizedGain: accGain,
      unrealizedGainPct: accGainPct,
      dayChange: accDayChange,
      portfolioWeightPct,
      holdingCount: accHoldings.length,
    };
  });

  const goals: GoalProgress[] = workspace.goals.map((goal) => {
    const currentValue =
      goal.linkedAccountIds.length === 0
        ? netWorth
        : round2(
            accounts
              .filter((a) => goal.linkedAccountIds.includes(a.account.id))
              .reduce((sum, a) => sum + a.totalValue, 0),
          );
    const remainingAmount = round2(Math.max(0, goal.targetAmount - currentValue));
    const progressPct =
      goal.targetAmount > 0
        ? round2(Math.min(100, (currentValue / goal.targetAmount) * 100))
        : 100;
    const estimatedMonths =
      remainingAmount <= 0
        ? 0
        : goal.monthlyContribution > 0
          ? Math.ceil(remainingAmount / goal.monthlyContribution)
          : null;
    return {
      goal,
      currentValue,
      remainingAmount,
      progressPct,
      estimatedMonths,
    };
  });

  return {
    asOfDate,
    baseCurrency,
    netWorth,
    totalInvested,
    totalMarketValue,
    totalCash,
    unrealizedGain,
    unrealizedGainPct,
    dayChange,
    dayChangePct,
    dividendsYtd: round2(dividendsYtd),
    realizedGain: round2(realizedGain),
    totalFees: round2(totalFees),
    holdings,
    accounts,
    allocation,
    goals,
  };
}

/**
 * Computes exact buy/sell rebalance deltas for each asset class.
 * - `full`: rebalances total (netWorth + freshCash) to exact target weights (buys + sells).
 * - `buy-only`: deploys `freshCash` solely into underweight classes without selling appreciated positions.
 */
export function computeRebalancePlan(
  allocation: readonly AssetClassAllocation[],
  netWorth: number,
  freshCash: number = 0,
  mode: 'full' | 'buy-only' = 'full',
  tolerancePct: number = 1.0,
): readonly RebalanceRow[] {
  const safeNetWorth = Math.max(0, Number.isFinite(netWorth) ? netWorth : 0);
  const safeFreshCash = Math.max(0, Number.isFinite(freshCash) ? freshCash : 0);
  const postValue = round2(safeNetWorth + safeFreshCash);

  if (mode === 'buy-only') {
    const deficits = allocation.map((row) => {
      const ideal = postValue * (row.targetPct / 100);
      return Math.max(0, ideal - row.value);
    });
    const totalDeficit = deficits.reduce((sum, d) => sum + d, 0);

    return allocation.map((row, index) => {
      const targetValue = round2(postValue * (row.targetPct / 100));
      let deltaAmount = 0;
      if (safeFreshCash > 0 && totalDeficit > 0) {
        deltaAmount = round2((deficits[index] / totalDeficit) * safeFreshCash);
      } else if (safeFreshCash > 0) {
        deltaAmount = round2(safeFreshCash * (row.targetPct / 100));
      }
      const action: 'BUY' | 'SELL' | 'HOLD' = deltaAmount >= 1 ? 'BUY' : 'HOLD';
      return {
        assetClass: row.assetClass,
        actualValue: row.value,
        actualPct: row.actualPct,
        targetPct: row.targetPct,
        driftPct: row.driftPct,
        targetValue,
        deltaAmount: action === 'HOLD' ? 0 : deltaAmount,
        action,
      };
    });
  }

  return allocation.map((row) => {
    const targetValue = round2(postValue * (row.targetPct / 100));
    const rawDelta = round2(targetValue - row.value);
    const withinTolerance =
      safeFreshCash === 0 && Math.abs(row.driftPct) <= Math.max(0, tolerancePct);

    if (withinTolerance || Math.abs(rawDelta) < 1) {
      return {
        assetClass: row.assetClass,
        actualValue: row.value,
        actualPct: row.actualPct,
        targetPct: row.targetPct,
        driftPct: row.driftPct,
        targetValue,
        deltaAmount: 0,
        action: 'HOLD' as const,
      };
    }

    return {
      assetClass: row.assetClass,
      actualValue: row.value,
      actualPct: row.actualPct,
      targetPct: row.targetPct,
      driftPct: row.driftPct,
      targetValue,
      deltaAmount: rawDelta,
      action: rawDelta > 0 ? ('BUY' as const) : ('SELL' as const),
    };
  });
}

export function normalizeTargetAllocation(
  draft: TargetAllocation,
): TargetAllocation {
  const sum = ASSET_CLASSES.reduce(
    (acc, cls) => acc + Math.max(0, Number.isFinite(draft[cls]) ? draft[cls] : 0),
    0,
  );
  if (sum <= 0) {
    return {
      Equities: 20,
      ETFs: 40,
      Bonds: 15,
      Crypto: 5,
      Cash: 10,
      'Real Estate': 10,
    };
  }
  const normalized: Record<AssetClass, number> = {
    Equities: 0,
    ETFs: 0,
    Bonds: 0,
    Crypto: 0,
    Cash: 0,
    'Real Estate': 0,
  };
  let running = 0;
  ASSET_CLASSES.forEach((cls, idx) => {
    if (idx === ASSET_CLASSES.length - 1) {
      normalized[cls] = round2(Math.max(0, 100 - running));
    } else {
      const val = round2((Math.max(0, draft[cls]) / sum) * 100);
      normalized[cls] = val;
      running = round2(running + val);
    }
  });
  return normalized;
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const monthIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  const day = Number(parts[2]);
  return `${MONTH_NAMES[monthIdx]} ${day}`;
}

function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/**
 * Generates deterministic, realistic portfolio valuation + invested-basis series
 * anchored precisely to the live computed net worth and cost basis.
 */
export function computePerformanceSeries(
  summary: PortfolioSummary,
  timeframe: PortfolioTimeframe,
): readonly PerformancePoint[] {
  const endDate = summary.asOfDate || getTodayIso();
  const endValue = summary.netWorth;
  const endInvested = round2(summary.totalInvested + summary.totalCash);

  const config: Record<
    PortfolioTimeframe,
    { points: number; spanDays: number; startValueRatio: number; startInvestedRatio: number; waveAmp: number }
  > = {
    '1M': { points: 16, spanDays: 30, startValueRatio: 0.968, startInvestedRatio: 0.99, waveAmp: 0.008 },
    '3M': { points: 18, spanDays: 90, startValueRatio: 0.925, startInvestedRatio: 0.96, waveAmp: 0.015 },
    '1Y': { points: 24, spanDays: 365, startValueRatio: 0.815, startInvestedRatio: 0.87, waveAmp: 0.024 },
    ALL: { points: 28, spanDays: 640, startValueRatio: 0.64, startInvestedRatio: 0.72, waveAmp: 0.032 },
  };

  const cfg = config[timeframe];
  const stepDays = cfg.spanDays / (cfg.points - 1);
  const series: PerformancePoint[] = [];

  for (let i = 0; i < cfg.points; i += 1) {
    const t = i / (cfg.points - 1);
    const date = i === cfg.points - 1 ? endDate : addDays(endDate, -Math.round((cfg.points - 1 - i) * stepDays));
    const label = formatShortDate(date);

    if (i === cfg.points - 1) {
      series.push({
        date,
        label,
        value: round2(endValue),
        invested: round2(endInvested),
      });
      continue;
    }

    // Smooth deterministic market wave that vanishes cleanly at t = 1
    const envelope = Math.sin(t * Math.PI);
    const wave =
      (Math.sin(t * Math.PI * 3.2 + 0.4) * 0.65 + Math.cos(t * Math.PI * 5.7) * 0.35) *
      cfg.waveAmp *
      envelope;

    const valueRatio = cfg.startValueRatio + (1 - cfg.startValueRatio) * Math.pow(t, 0.92) + wave;
    const investedRatio = cfg.startInvestedRatio + (1 - cfg.startInvestedRatio) * t;

    series.push({
      date,
      label,
      value: round2(Math.max(0, endValue * valueRatio)),
      invested: round2(Math.max(0, endInvested * investedRatio)),
    });
  }

  return series;
}
