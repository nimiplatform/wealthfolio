import {
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  type NimiRequireRuntimeBlockedResult,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
} from '@nimiplatform/app-shell';
import type { NimiLocalAppTextMessage } from '@nimiplatform/sdk';

export const ANALYST_SLOT_ID = 'analyst';
export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';

export interface WealthfolioAccountView {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly currency: string;
  readonly trackingMode: string;
  readonly isActive: boolean;
  readonly totalValue: number;
  readonly cashBalance: number;
  readonly investmentValue: number;
  readonly weightPct: number;
}

export interface WealthfolioHoldingView {
  readonly id: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly symbol: string;
  readonly name: string;
  readonly assetClass: string;
  readonly quantity: number;
  readonly avgCost: number;
  readonly marketPrice: number;
  readonly costBasis: number;
  readonly marketValue: number;
  readonly unrealizedGain: number;
  readonly unrealizedGainPct: number;
  readonly dayChange: number;
  readonly weightPct: number;
  readonly classDriftPct: number;
  readonly currency: string;
  readonly isCash: boolean;
}

export interface WealthfolioAllocationView {
  readonly assetClass: string;
  readonly value: number;
  readonly actualPct: number;
  readonly targetPct: number;
  readonly driftPct: number;
}

export interface WealthfolioActivityView {
  readonly id: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly activityType: string;
  readonly date: string;
  readonly symbol: string;
  readonly assetName: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly amount: number;
  readonly fee: number;
  readonly currency: string;
  readonly comment: string;
}

export interface WealthfolioLivePortfolioSnapshot {
  readonly asOfDate: string;
  readonly baseCurrency: string;
  readonly netWorth: number;
  readonly totalInvested: number;
  readonly totalMarketValue: number;
  readonly totalCash: number;
  readonly unrealizedGain: number;
  readonly unrealizedGainPct: number;
  readonly dayChange: number;
  readonly dayChangePct: number;
  readonly dividendsYtd: number;
  readonly accountCount: number;
  readonly holdingCount: number;
  readonly activityCount: number;
  readonly accounts: readonly WealthfolioAccountView[];
  readonly allocation: readonly WealthfolioAllocationView[];
  readonly holdings: readonly WealthfolioHoldingView[];
  readonly recentActivities: readonly WealthfolioActivityView[];
}

export type PortfolioAnalysisRunResult =
  | {
      readonly status: 'completed';
      readonly text: string;
    }
  | {
      readonly status: 'canceled';
      readonly text: string;
    }
  | {
      readonly status: 'connection-required';
      readonly blocked: NimiRequireRuntimeBlockedResult;
    }
  | {
      readonly status: 'failed';
      readonly message: string;
      readonly text: string;
    };

export interface RecordedLedgerEntry {
  readonly ok: true;
  readonly recordedAt: string;
  readonly type: 'expense' | 'income';
  readonly amount: number;
  readonly currency: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly categoryName: string;
  readonly comment: string;
}

export interface EzBookkeepingTargetSummary {
  readonly targetRef: string;
  readonly displayName: string;
  readonly available: boolean;
  readonly canRecord: boolean;
}

export interface EzBookkeepingCatalogEntry {
  readonly targetRef: string;
  readonly integrationId: string;
  readonly displayName?: string;
  readonly available: boolean;
  readonly permittedOperations: readonly string[];
  readonly operations?: ReadonlyArray<{ readonly name: string }>;
}

export type RecordActivityToLedgerOutcome =
  | { readonly status: 'completed'; readonly targetRef: string; readonly entry: RecordedLedgerEntry }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

export interface RecordActivityToEzBookkeepingInput {
  readonly activity: Pick<
    WealthfolioActivityView,
    'activityType' | 'date' | 'symbol' | 'assetName' | 'accountName' | 'amount' | 'fee' | 'currency' | 'comment'
  >;
  readonly date?: string;
  readonly accountId?: string;
  readonly preferredTargetRef?: string;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

const SYNCABLE_ACTIVITY_TYPES = new Set([
  'DIVIDEND',
  'INTEREST',
  'DEPOSIT',
  'WITHDRAWAL',
  'FEE',
  'TAX',
]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function isEzBookkeepingSyncableActivity(
  activity: Pick<WealthfolioActivityView, 'activityType' | 'amount' | 'fee'>,
): boolean {
  const type = activity.activityType.trim().toUpperCase();
  if (!SYNCABLE_ACTIVITY_TYPES.has(type)) {
    return false;
  }
  const value = type === 'FEE' || type === 'TAX'
    ? (activity.amount > 0 ? activity.amount : activity.fee)
    : activity.amount;
  return Number.isFinite(value) && value > 0;
}

export function buildEzBookkeepingPayloadForActivity(
  activity: Pick<
    WealthfolioActivityView,
    'activityType' | 'date' | 'symbol' | 'assetName' | 'accountName' | 'amount' | 'fee' | 'currency' | 'comment'
  >,
  overrideDate?: string,
  overrideAccountId?: string,
): {
  readonly type: 'income' | 'expense';
  readonly amount: number;
  readonly currency: string;
  readonly comment: string;
  readonly date: string;
  readonly sourceApp: string;
  readonly accountId?: string;
} | null {
  if (!isEzBookkeepingSyncableActivity(activity)) {
    return null;
  }
  const type = activity.activityType.trim().toUpperCase();
  const rawAmount = type === 'FEE' || type === 'TAX'
    ? (activity.amount > 0 ? activity.amount : activity.fee)
    : activity.amount;
  const amount = Number(rawAmount.toFixed(2));
  if (!Number.isFinite(amount) || amount <= 0) {
    return null;
  }

  const isIncome = type === 'DIVIDEND' || type === 'INTEREST' || type === 'WITHDRAWAL';
  const subject = activity.symbol
    ? `${activity.symbol}${activity.assetName && activity.assetName !== activity.symbol ? ` (${activity.assetName})` : ''}`
    : activity.accountName || 'Portfolio';

  const label = type === 'DIVIDEND'
    ? `Dividend: ${subject}`
    : type === 'INTEREST'
      ? `Interest: ${subject}`
      : type === 'DEPOSIT'
        ? `Investment deposit: ${activity.accountName || subject}`
        : type === 'WITHDRAWAL'
          ? `Portfolio withdrawal: ${activity.accountName || subject}`
          : type === 'TAX'
            ? `Investment tax: ${subject}`
            : `Brokerage fee: ${subject}`;

  const suffix = activity.comment.trim() ? ` — ${activity.comment.trim()}` : '';
  const comment = `${label}${suffix}`.trim().slice(0, 256);
  const date = (overrideDate?.trim() || activity.date || new Date().toISOString().slice(0, 10)).slice(0, 10);

  return {
    type: isIncome ? 'income' : 'expense',
    amount,
    currency: (activity.currency || 'USD').trim().toUpperCase() || 'USD',
    comment,
    date,
    sourceApp: 'Wealthfolio',
    ...(overrideAccountId?.trim() ? { accountId: overrideAccountId.trim().slice(0, 64) } : {}),
  };
}

export async function fetchLivePortfolioSnapshot(
  fetchImpl: typeof fetch = fetch,
): Promise<WealthfolioLivePortfolioSnapshot> {
  const resp = await fetchImpl('/_nimi/api/portfolio/snapshot', {
    headers: { Accept: 'application/json' },
    credentials: 'same-origin',
  });
  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({})) as { error?: string };
    throw new Error(
      errBody.error || `Failed to read live Wealthfolio SQLite portfolio (HTTP ${resp.status}).`,
    );
  }
  return (await resp.json()) as WealthfolioLivePortfolioSnapshot;
}

export function buildPortfolioAnalysisMessages(
  userPrompt: string,
  snapshot: WealthfolioLivePortfolioSnapshot,
): NimiLocalAppTextMessage[] {
  const ccy = snapshot.baseCurrency;
  const topHoldings = snapshot.holdings
    .filter((h) => !h.isCash)
    .slice(0, 15)
    .map(
      (h) =>
        `- ${h.symbol} (${h.name}) [${h.assetClass}] in ${h.accountName}: qty ${h.quantity}, value ${h.marketValue.toFixed(2)} ${ccy} (${h.weightPct.toFixed(1)}%), cost basis ${h.costBasis.toFixed(2)} ${ccy}, unrealized P&L ${h.unrealizedGain.toFixed(2)} ${ccy} (${h.unrealizedGainPct.toFixed(1)}%)`,
    );

  const accountLines = snapshot.accounts.map(
    (a) =>
      `- ${a.name} (${a.type}, ${a.currency}): total ${a.totalValue.toFixed(2)} ${ccy} (${a.weightPct.toFixed(1)}%), cash ${a.cashBalance.toFixed(2)} ${ccy}`,
  );

  const allocationLines = snapshot.allocation.map(
    (a) => `- ${a.assetClass}: ${a.value.toFixed(2)} ${ccy} (${a.actualPct.toFixed(1)}%)`,
  );

  const systemText = [
    'You are the Wealthfolio AI Portfolio Analyst.',
    `Snapshot date: ${snapshot.asOfDate}. Analyze the user's real live portfolio read directly from their local Wealthfolio Rust + SQLite database.`,
    'Give concrete, objective insights strictly grounded in the accounts, holdings, valuations, allocation, and dividend income listed below. Never invent tickers, balances, or guaranteed returns. Note briefly that commentary is informational only and not licensed financial or tax advice.',
    '',
    `Portfolio Summary (${ccy}): Net Worth ${snapshot.netWorth.toFixed(2)} | Investments ${snapshot.totalMarketValue.toFixed(2)} | Cash ${snapshot.totalCash.toFixed(2)} | Invested Cost Basis ${snapshot.totalInvested.toFixed(2)} | Unrealized P&L ${snapshot.unrealizedGain.toFixed(2)} (${snapshot.unrealizedGainPct.toFixed(2)}%) | Dividends YTD ${snapshot.dividendsYtd.toFixed(2)} | Accounts ${snapshot.accountCount} | Active Holdings ${snapshot.holdingCount} | Activities ${snapshot.activityCount}`,
    '',
    'Accounts:',
    accountLines.length > 0 ? accountLines.join('\n') : '- (none)',
    '',
    'Asset Allocation:',
    allocationLines.length > 0 ? allocationLines.join('\n') : '- (none)',
    '',
    'Active Holdings:',
    topHoldings.length > 0 ? topHoldings.join('\n') : '- (none)',
  ].join('\n');

  const defaultPrompt =
    'Review my live portfolio concentration risk, asset-class diversification, cash drag, and top rebalancing priorities.';

  return [
    { role: 'system', text: systemText },
    { role: 'user', text: userPrompt.trim() || defaultPrompt },
  ];
}

export async function runPortfolioAnalysisStream(options: {
  readonly prompt: string;
  readonly snapshot: WealthfolioLivePortfolioSnapshot;
  readonly onDelta?: (accumulatedText: string) => void;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}): Promise<PortfolioAnalysisRunResult> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const runtimeResult = await requireFn({
    feature: 'AI Portfolio Analyst',
    action: 'ai',
    slotId: ANALYST_SLOT_ID,
    signal: options.signal,
  });

  if (isNimiConnectionRequiredResult(runtimeResult)) {
    return { status: 'connection-required', blocked: runtimeResult };
  }
  if (!runtimeResult.ok) {
    return { status: 'failed', message: 'Nimi Runtime is currently unavailable.', text: '' };
  }

  const { scope } = runtimeResult;
  if (options.signal?.aborted || scope.signal.aborted) {
    return { status: 'canceled', text: '' };
  }

  const messages = buildPortfolioAnalysisMessages(options.prompt, options.snapshot);
  const stream = await scope.client.ai.text.streamTurn({
    selection: { slotId: ANALYST_SLOT_ID },
    messages,
    temperature: 0.3,
    maxTokens: 1500,
  });

  let accumulated = '';
  let canceled = false;

  const cancelStream = (): void => {
    if (canceled) return;
    canceled = true;
    void Promise.resolve(stream.cancel()).catch(() => undefined);
  };

  options.signal?.addEventListener('abort', cancelStream, { once: true });
  scope.signal.addEventListener('abort', cancelStream, { once: true });

  try {
    for await (const event of stream) {
      if (canceled || options.signal?.aborted || scope.signal.aborted) {
        cancelStream();
        return { status: 'canceled', text: accumulated };
      }
      if (event.type === 'delta') {
        accumulated += event.text;
        options.onDelta?.(accumulated);
      } else if (event.type === 'failed') {
        return {
          status: 'failed',
          message: event.actionHint || event.reasonCode || 'AI portfolio analysis failed.',
          text: accumulated,
        };
      } else if (event.type === 'completed') {
        break;
      }
    }
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return { status: 'completed', text: accumulated };
  } catch (error) {
    if (canceled || options.signal?.aborted || scope.signal.aborted) {
      return { status: 'canceled', text: accumulated };
    }
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : 'AI portfolio analysis failed.',
      text: accumulated,
    };
  } finally {
    options.signal?.removeEventListener('abort', cancelStream);
    scope.signal.removeEventListener('abort', cancelStream);
  }
}

export function resolveEzBookkeepingTarget(
  catalog: readonly EzBookkeepingCatalogEntry[],
  operation: string,
  preferredTargetRef?: string,
):
  | { readonly status: 'ready'; readonly target: EzBookkeepingCatalogEntry }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string } {
  // Strict preferredTargetRef binding: fail closed when an explicitly bound target is
  // blank, disconnected, unavailable, or lacks permission — never silently fall back to
  // a different ezBookkeeping instance.
  if (preferredTargetRef !== undefined) {
    const trimmedRef = preferredTargetRef.trim();
    if (!trimmedRef) {
      return {
        status: 'provider-unavailable',
        message: 'The bound ezBookkeeping ledger target is no longer valid. Re-select a connected ezBookkeeping instance.',
      };
    }
    const exactTarget = catalog.find(
      (target) =>
        target.targetRef === trimmedRef
        && target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
    );
    if (!exactTarget || !exactTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'The bound ezBookkeeping instance is no longer connected in Nimi Home.',
      };
    }
    if (!exactTarget.permittedOperations.includes(operation)) {
      return {
        status: 'permission-required',
        message: `Allow Wealthfolio to use "${exactTarget.displayName || 'ezBookkeeping · Personal Ledger'}" (${operation}) under Nimi Home → Integrations.`,
      };
    }
    return { status: 'ready', target: exactTarget };
  }

  const candidates = catalog.filter(
    (target) => target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  );
  const liveTarget =
    candidates.find(
      (target) => target.available && target.permittedOperations.includes(operation),
    )
    ?? candidates.find((target) => target.available)
    ?? candidates[0];

  if (!liveTarget || !liveTarget.available) {
    return {
      status: 'provider-unavailable',
      message: 'Open ezBookkeeping in Nimi to record this portfolio cashflow entry.',
    };
  }

  if (!liveTarget.permittedOperations.includes(operation)) {
    return {
      status: 'permission-required',
      message:
        'Allow Wealthfolio to use "ezBookkeeping · Personal Ledger" under Nimi Home → Integrations.',
    };
  }

  return { status: 'ready', target: liveTarget };
}

export async function listEzBookkeepingTargets(options: {
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
} = {}): Promise<
  | { readonly ok: true; readonly targets: readonly EzBookkeepingTargetSummary[] }
  | { readonly ok: false; readonly reason: 'connection-required' | 'failed'; readonly message: string }
> {
  const requireFn = options.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Connect ezBookkeeping Ledger',
    action: 'partners',
    signal: options.signal,
  });
  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return {
      ok: false,
      reason: 'connection-required',
      message: 'Connect to Nimi Home to discover running ezBookkeeping ledgers.',
    };
  }
  try {
    const catalog = await guard.scope.client.integration.listCatalog();
    const targets: EzBookkeepingTargetSummary[] = catalog
      .filter((entry) => entry.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID)
      .map((entry) => ({
        targetRef: entry.targetRef,
        displayName: entry.displayName || 'ezBookkeeping · Personal Ledger',
        available: Boolean(entry.available),
        canRecord: Boolean(entry.available) && entry.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      }));
    return { ok: true, targets };
  } catch (error) {
    return {
      ok: false,
      reason: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Records a reviewed live Wealthfolio Dividend, Interest, Deposit, Withdrawal, Fee,
 * or Tax activity into ezBookkeeping over `integration.consume`
 * (`io.github.nimiplatform.ezbookkeeping.ledger.v1` / `ledger.record_transaction`).
 *
 * When `preferredTargetRef` is supplied, binding is strict and fail-closed: if that
 * exact ledger target is blank, missing, offline, or lacks permission, zero
 * `integration.invoke` calls are made.
 */
export async function recordActivityInEzBookkeeping(
  input: RecordActivityToEzBookkeepingInput,
): Promise<RecordActivityToLedgerOutcome> {
  const payload = buildEzBookkeepingPayloadForActivity(
    input.activity,
    input.date,
    input.accountId,
  );
  if (!payload) {
    return {
      status: 'failed',
      message:
        'Only Dividend, Interest, Deposit, Withdrawal, Fee, or Tax entries with a positive amount can sync to ezBookkeeping.',
    };
  }

  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Sync to ezBookkeeping',
    action: 'partners',
    signal: input.signal,
  });

  if (isNimiConnectionRequiredResult(guard) || !guard.ok) {
    return { status: 'connection-required' };
  }

  const { scope } = guard;
  if (input.signal?.aborted || scope.signal.aborted) {
    return { status: 'failed', message: 'Sync request canceled.' };
  }

  try {
    const targets = await scope.client.integration.listCatalog();
    const resolved = resolveEzBookkeepingTarget(
      targets,
      EZBOOKKEEPING_RECORD_OPERATION,
      input.preferredTargetRef,
    );
    if (resolved.status !== 'ready') {
      return resolved;
    }

    let call = await scope.client.integration.invoke({
      targetRef: resolved.target.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Sync request canceled.' };
      }
      await sleep(250);
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Sync request canceled.' };
      }
      call = await scope.client.integration.getCall({ callId: call.callId });
    }

    if (call.status !== 'completed') {
      return {
        status: 'failed',
        message: call.errorCode
          ? `ezBookkeeping rejected the entry (${call.errorCode}).`
          : `ezBookkeeping integration ended with status "${call.status}".`,
      };
    }

    const entry = JSON.parse(call.resultJson || '{}') as RecordedLedgerEntry;
    return {
      status: 'completed',
      targetRef: resolved.target.targetRef,
      entry,
    };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
