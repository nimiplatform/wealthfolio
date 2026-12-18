import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk/app';
import {
  computeRebalancePlan,
  getTodayIso,
  round2,
  round4,
} from './portfolio-math';
import {
  ACTIVITY_TYPES,
  ASSET_CLASSES,
  type ActivityType,
  type AssetClass,
  type PortfolioReviewHighlight,
  type PortfolioSummary,
  type TradeActivityDraft,
  type WealthfolioWorkspace,
} from './types';

export const SAMPLE_TRADE_NOTE =
  'Bought 12 shares of VTI at $284.50 in Vanguard Taxable Brokerage on 2026-12-10, $0 commission';

function extractJsonBlock(rawText: string): string | null {
  const fenced = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]?.trim()) {
    return fenced[1].trim();
  }
  const firstBracket = rawText.indexOf('[');
  const firstBrace = rawText.indexOf('{');
  const start =
    firstBracket >= 0 && (firstBrace < 0 || firstBracket < firstBrace)
      ? firstBracket
      : firstBrace;
  if (start < 0) return null;
  const openChar = rawText[start];
  const closeChar = openChar === '[' ? ']' : '}';
  const end = rawText.lastIndexOf(closeChar);
  if (end <= start) return null;
  return rawText.slice(start, end + 1).trim();
}

/**
 * Grounds the AI Portfolio Analyst prompt in actual live holdings, concentration,
 * asset-class drift deltas, unrealized gains, and YTD dividends.
 */
export function buildPortfolioReviewMessages(
  workspace: WealthfolioWorkspace,
  summary: PortfolioSummary,
  focusPrompt: string = '',
): readonly NimiLocalAppTextMessage[] {
  const rebalancePlan = computeRebalancePlan(
    summary.allocation,
    summary.netWorth,
    0,
    'full',
    workspace.preferences.driftTolerancePct,
  );

  const snapshot = {
    asOfDate: summary.asOfDate,
    baseCurrency: summary.baseCurrency,
    netWorth: summary.netWorth,
    totalInvested: summary.totalInvested,
    totalMarketValue: summary.totalMarketValue,
    totalCash: summary.totalCash,
    unrealizedGain: summary.unrealizedGain,
    unrealizedGainPct: summary.unrealizedGainPct,
    dayChange: summary.dayChange,
    dividendsYtd: summary.dividendsYtd,
    accounts: summary.accounts.map((a) => ({
      name: a.account.name,
      type: a.account.type,
      totalValue: a.totalValue,
      cashBalance: a.cashBalance,
      weightPct: a.portfolioWeightPct,
    })),
    allocationAndRebalance: rebalancePlan.map((r) => ({
      assetClass: r.assetClass,
      actualValue: r.actualValue,
      actualPct: r.actualPct,
      targetPct: r.targetPct,
      driftPct: r.driftPct,
      rebalanceAction: r.action,
      rebalanceDelta: r.deltaAmount,
    })),
    topHoldings: summary.holdings
      .filter((h) => !h.isCash)
      .slice(0, 12)
      .map((h) => ({
        symbol: h.symbol,
        name: h.name,
        account: h.accountName,
        assetClass: h.assetClass,
        marketValue: h.marketValue,
        weightPct: h.weightPct,
        unrealizedGainPct: h.unrealizedGainPct,
      })),
  };

  const userGoal = focusPrompt.trim()
    ? `User focus question: ${focusPrompt.trim()}`
    : 'Focus on concentration risk, asset-class target drift, dividend income, and highest-impact rebalance steps.';

  return [
    {
      role: 'system',
      text: [
        'You are Wealthfolio AI Portfolio Analyst, an objective personal portfolio analytics assistant.',
        'Provide concise, grounded portfolio risk & rebalance insights strictly from the supplied holdings, drift, and dividend figures.',
        'Never fabricate tickers, balances, or guaranteed returns. Include a brief 2-3 sentence summary followed by a fenced ```json array of 3-5 structured highlights:',
        '[{"title":"...","category":"concentration|drift|income|rebalance|risk","severity":"high|medium|info","detail":"...","action":"..."}]',
      ].join('\n'),
    },
    {
      role: 'user',
      text: `${userGoal}\n\nPortfolio Snapshot JSON:\n${JSON.stringify(snapshot, null, 2)}`,
    },
  ];
}

export function parsePortfolioReviewHighlights(
  rawText: string,
): readonly PortfolioReviewHighlight[] {
  const jsonText = extractJsonBlock(rawText);
  if (!jsonText) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { highlights?: unknown }).highlights)
      ? ((parsed as { highlights: unknown[] }).highlights)
      : [];

  const validCategories = new Set(['concentration', 'drift', 'income', 'rebalance', 'risk']);
  const validSeverities = new Set(['high', 'medium', 'info']);

  const highlights: PortfolioReviewHighlight[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const title = typeof obj.title === 'string' ? obj.title.trim() : '';
    const detail = typeof obj.detail === 'string'
      ? obj.detail.trim()
      : typeof obj.description === 'string'
        ? obj.description.trim()
        : '';
    if (!title || !detail) continue;

    const rawCat = typeof obj.category === 'string' ? obj.category.trim().toLowerCase() : 'rebalance';
    const category = (validCategories.has(rawCat) ? rawCat : 'rebalance') as PortfolioReviewHighlight['category'];

    const rawSev = typeof obj.severity === 'string' ? obj.severity.trim().toLowerCase() : 'info';
    const severity = (validSeverities.has(rawSev) ? rawSev : 'info') as PortfolioReviewHighlight['severity'];

    const action = typeof obj.action === 'string' ? obj.action.trim() : '';

    highlights.push({ title, category, severity, detail, action });
  }

  return highlights;
}

/**
 * Builds prompt messages to parse a natural-language brokerage trade or dividend
 * note into a structured JSON activity draft.
 */
export function buildTradeParseMessages(
  workspace: WealthfolioWorkspace,
  noteText: string,
  todayIso: string = getTodayIso(),
): readonly NimiLocalAppTextMessage[] {
  const accountsList = workspace.accounts.map((a) => `${a.name} (${a.type})`).join(', ');
  const knownTickers = Object.values(workspace.quotes)
    .map((q) => `${q.symbol}:${q.assetClass}:${q.name}`)
    .join('; ');

  return [
    {
      role: 'system',
      text: [
        'You are Wealthfolio Trade & Dividend Confirmation Parser.',
        `Today is ${todayIso}.`,
        `Known user accounts: ${accountsList}.`,
        `Known symbols: ${knownTickers}.`,
        `Valid types: ${ACTIVITY_TYPES.join(', ')}.`,
        `Valid assetClass values: ${ASSET_CLASSES.join(', ')}.`,
        'Extract one structured JSON object inside a ```json block with keys:',
        '{"type":"BUY|SELL|DIVIDEND|DEPOSIT|WITHDRAWAL|FEE","date":"YYYY-MM-DD","account":"exact account name","symbol":"TICKER or CASH","name":"Asset Name","assetClass":"Equities|ETFs|Bonds|Crypto|Cash|Real Estate","quantity":number,"unitPrice":number,"fee":number,"currency":"USD","notes":"brief note"}',
        'For cash-only DIVIDEND/DEPOSIT/WITHDRAWAL/FEE where only a total dollar amount is given, set quantity=1 and unitPrice=totalAmount.',
      ].join('\n'),
    },
    {
      role: 'user',
      text: `Parse this brokerage confirmation into structured JSON:\n${noteText.trim()}`,
    },
  ];
}

function matchAccount(
  rawAccount: string,
  workspace: WealthfolioWorkspace,
): { id: string; name: string; currency: string } {
  const needle = rawAccount.trim().toLowerCase();
  if (needle) {
    const exact = workspace.accounts.find(
      (a) => a.id.toLowerCase() === needle || a.name.toLowerCase() === needle,
    );
    if (exact) return exact;

    const partial = workspace.accounts.find(
      (a) =>
        a.name.toLowerCase().includes(needle) ||
        needle.includes(a.name.toLowerCase()) ||
        a.institution.toLowerCase().includes(needle) ||
        needle.includes(a.institution.toLowerCase()),
    );
    if (partial) return partial;
  }
  const fallback = workspace.accounts[0];
  return fallback
    ? { id: fallback.id, name: fallback.name, currency: fallback.currency }
    : { id: 'acc-vanguard-taxable', name: 'Vanguard Taxable Brokerage', currency: 'USD' };
}

function normalizeAiActivityType(raw: unknown): ActivityType | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  if ((ACTIVITY_TYPES as readonly string[]).includes(upper)) {
    return upper as ActivityType;
  }
  if (upper.includes('BUY') || upper.includes('PURCHASE') || upper.includes('BOUGHT')) return 'BUY';
  if (upper.includes('SELL') || upper.includes('SOLD')) return 'SELL';
  if (upper.includes('DIV') || upper.includes('DISTRIBUTION') || upper.includes('INTEREST')) return 'DIVIDEND';
  if (upper.includes('DEPOSIT') || upper.includes('CONTRIBUTION')) return 'DEPOSIT';
  if (upper.includes('WITHDRAW')) return 'WITHDRAWAL';
  if (upper.includes('FEE') || upper.includes('COMMISSION')) return 'FEE';
  return null;
}

function normalizeAiAssetClass(
  raw: unknown,
  symbol: string,
  type: ActivityType,
  workspace: WealthfolioWorkspace,
): AssetClass {
  const knownQuote = workspace.quotes[symbol];
  if (knownQuote) return knownQuote.assetClass;

  if (typeof raw === 'string') {
    const lower = raw.trim().toLowerCase();
    for (const cls of ASSET_CLASSES) {
      if (cls.toLowerCase() === lower) return cls;
    }
    if (lower.includes('etf') || lower.includes('index') || lower.includes('fund')) return 'ETFs';
    if (lower.includes('bond') || lower.includes('treasury')) return 'Bonds';
    if (lower.includes('crypto') || lower.includes('coin')) return 'Crypto';
    if (lower.includes('real') || lower.includes('reit')) return 'Real Estate';
    if (lower.includes('cash')) return 'Cash';
  }
  if (type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'FEE' || symbol === 'CASH') {
    return 'Cash';
  }
  return 'Equities';
}

export function parseTradeActivityFromAi(
  rawText: string,
  workspace: WealthfolioWorkspace,
  todayIso: string = getTodayIso(),
): TradeActivityDraft | null {
  const jsonText = extractJsonBlock(rawText);
  if (!jsonText) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const obj = parsed as Record<string, unknown>;

  const type = normalizeAiActivityType(obj.type ?? obj.action ?? obj.activityType);
  if (!type) return null;

  const rawDate = typeof obj.date === 'string' ? obj.date.trim().slice(0, 10) : '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayIso;

  const accountRaw =
    typeof obj.account === 'string'
      ? obj.account
      : typeof obj.accountName === 'string'
        ? obj.accountName
        : '';
  const account = matchAccount(accountRaw, workspace);

  const isCashType = type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'FEE';
  const rawSymbol =
    typeof obj.symbol === 'string'
      ? obj.symbol
      : typeof obj.ticker === 'string'
        ? obj.ticker
        : '';
  const symbol = rawSymbol.trim().toUpperCase().replace(/[^A-Z0-9.-]/g, '') || (isCashType ? 'CASH' : '');
  if (!symbol) return null;

  const knownQuote = workspace.quotes[symbol];
  const assetClass = normalizeAiAssetClass(obj.assetClass ?? obj.category, symbol, type, workspace);
  const name =
    (typeof obj.name === 'string' && obj.name.trim()) ||
    knownQuote?.name ||
    (symbol === 'CASH' ? `${account.name} Cash` : symbol);

  let quantity = Number(obj.quantity ?? obj.shares ?? NaN);
  let unitPrice = Number(obj.unitPrice ?? obj.price ?? NaN);
  const explicitAmount = Number(obj.amount ?? obj.total ?? NaN);
  const rawFee = Number(obj.fee ?? obj.commission ?? 0);
  const fee = Number.isFinite(rawFee) && rawFee >= 0 ? round2(rawFee) : 0;

  if ((!Number.isFinite(quantity) || quantity <= 0) && Number.isFinite(explicitAmount) && explicitAmount > 0) {
    quantity = 1;
    unitPrice = explicitAmount;
  }
  if ((!Number.isFinite(unitPrice) || unitPrice <= 0) && Number.isFinite(explicitAmount) && explicitAmount > 0 && quantity > 0) {
    unitPrice = explicitAmount / quantity;
  }

  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  if (!Number.isFinite(unitPrice) || unitPrice < 0) return null;
  if (quantity * unitPrice <= 0 && fee <= 0) return null;

  const currency =
    typeof obj.currency === 'string' && obj.currency.trim()
      ? obj.currency.trim().toUpperCase().slice(0, 8)
      : account.currency || workspace.preferences.baseCurrency || 'USD';

  const notes = typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 240) : '';

  return {
    accountId: account.id,
    accountName: account.name,
    type,
    date,
    symbol,
    name,
    assetClass,
    quantity: round4(quantity),
    unitPrice: round2(unitPrice),
    fee,
    currency,
    notes,
  };
}
