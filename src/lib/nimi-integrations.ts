import {
  getNimiShell,
  isNimiConnectionRequiredResult,
  requireNimiRuntime,
  waitForNimiShell,
  type NimiAppScope,
  type NimiRequireRuntimeOptions,
  type NimiRequireRuntimeResult,
  type NimiShellElement,
} from '@nimiplatform/app-shell';
import type {
  NimiAppIntegrationProvider,
  NimiIntegrationProviderOperation,
} from '@nimiplatform/sdk/app';
import {
  computeActivityTotal,
  computePortfolioSummary,
  getTodayIso,
  round2,
} from './portfolio-math';
import { loadWorkspace } from './storage';
import type { Activity, WealthfolioWorkspace } from './types';

// ---------------------------------------------------------------------------
// 1. integration.provide: io.github.nimiplatform.wealthfolio.portfolio.v1
// ---------------------------------------------------------------------------

export const WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID =
  'io.github.nimiplatform.wealthfolio.portfolio.v1';
export const WEALTHFOLIO_PORTFOLIO_DISPLAY_NAME =
  'Wealthfolio · Investment Portfolio';
export const WEALTHFOLIO_GET_SUMMARY_OP = 'portfolio.get_summary';
export const WEALTHFOLIO_LIST_HOLDINGS_OP = 'portfolio.list_holdings';

export interface PortfolioGetSummaryOutput {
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
  readonly accounts: readonly {
    readonly id: string;
    readonly name: string;
    readonly type: string;
    readonly totalValue: number;
    readonly cashBalance: number;
    readonly weightPct: number;
  }[];
  readonly allocation: readonly {
    readonly assetClass: string;
    readonly value: number;
    readonly actualPct: number;
    readonly targetPct: number;
    readonly driftPct: number;
  }[];
}

export interface PortfolioListHoldingsInput {
  readonly accountId?: string;
  readonly accountName?: string;
  readonly assetClass?: string;
  readonly symbol?: string;
  readonly includeCash?: boolean;
}

export interface PortfolioListHoldingsOutput {
  readonly asOfDate: string;
  readonly baseCurrency: string;
  readonly totalCount: number;
  readonly totalMarketValue: number;
  readonly holdings: readonly {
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
    readonly weightPct: number;
    readonly classDriftPct: number;
    readonly currency: string;
    readonly isCash: boolean;
  }[];
}

const GET_SUMMARY_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {},
});

const GET_SUMMARY_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    asOfDate: { type: 'string' },
    baseCurrency: { type: 'string' },
    netWorth: { type: 'number' },
    totalInvested: { type: 'number' },
    totalMarketValue: { type: 'number' },
    totalCash: { type: 'number' },
    unrealizedGain: { type: 'number' },
    unrealizedGainPct: { type: 'number' },
    dayChange: { type: 'number' },
    dayChangePct: { type: 'number' },
    dividendsYtd: { type: 'number' },
    accountCount: { type: 'integer' },
    holdingCount: { type: 'integer' },
    activityCount: { type: 'integer' },
    accounts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          type: { type: 'string' },
          totalValue: { type: 'number' },
          cashBalance: { type: 'number' },
          weightPct: { type: 'number' },
        },
        required: ['id', 'name', 'type', 'totalValue', 'cashBalance', 'weightPct'],
      },
    },
    allocation: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          assetClass: { type: 'string' },
          value: { type: 'number' },
          actualPct: { type: 'number' },
          targetPct: { type: 'number' },
          driftPct: { type: 'number' },
        },
        required: ['assetClass', 'value', 'actualPct', 'targetPct', 'driftPct'],
      },
    },
  },
  required: [
    'asOfDate',
    'baseCurrency',
    'netWorth',
    'totalInvested',
    'totalMarketValue',
    'totalCash',
    'unrealizedGain',
    'unrealizedGainPct',
    'dividendsYtd',
    'accountCount',
    'holdingCount',
    'activityCount',
    'accounts',
    'allocation',
  ],
});

const LIST_HOLDINGS_INPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    accountId: { type: 'string', maxLength: 64 },
    accountName: { type: 'string', maxLength: 128 },
    assetClass: { type: 'string', maxLength: 64 },
    symbol: { type: 'string', maxLength: 24 },
    includeCash: { type: 'boolean' },
  },
});

const LIST_HOLDINGS_OUTPUT_SCHEMA = JSON.stringify({
  type: 'object',
  additionalProperties: false,
  properties: {
    asOfDate: { type: 'string' },
    baseCurrency: { type: 'string' },
    totalCount: { type: 'integer' },
    totalMarketValue: { type: 'number' },
    holdings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          accountId: { type: 'string' },
          accountName: { type: 'string' },
          symbol: { type: 'string' },
          name: { type: 'string' },
          assetClass: { type: 'string' },
          quantity: { type: 'number' },
          avgCost: { type: 'number' },
          marketPrice: { type: 'number' },
          costBasis: { type: 'number' },
          marketValue: { type: 'number' },
          unrealizedGain: { type: 'number' },
          unrealizedGainPct: { type: 'number' },
          weightPct: { type: 'number' },
          classDriftPct: { type: 'number' },
          currency: { type: 'string' },
          isCash: { type: 'boolean' },
        },
        required: [
          'id',
          'accountId',
          'accountName',
          'symbol',
          'name',
          'assetClass',
          'quantity',
          'avgCost',
          'marketPrice',
          'costBasis',
          'marketValue',
          'unrealizedGain',
          'unrealizedGainPct',
          'weightPct',
          'currency',
          'isCash',
        ],
      },
    },
  },
  required: ['asOfDate', 'baseCurrency', 'totalCount', 'totalMarketValue', 'holdings'],
});

export const WEALTHFOLIO_PORTFOLIO_OPERATIONS: readonly NimiIntegrationProviderOperation[] =
  Object.freeze([
    {
      name: WEALTHFOLIO_GET_SUMMARY_OP,
      displayName: 'Get portfolio net worth & allocation summary',
      description:
        'Return Wealthfolio net worth, invested cost basis, unrealized gain/loss, YTD dividends, account balances, and asset-class target drift.',
      inputSchemaJson: GET_SUMMARY_INPUT_SCHEMA,
      outputSchemaJson: GET_SUMMARY_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
    {
      name: WEALTHFOLIO_LIST_HOLDINGS_OP,
      displayName: 'List portfolio holdings',
      description:
        'Return active investment holdings from Wealthfolio with shares, average cost, market value, unrealized P&L, portfolio weight, and optional account/class/symbol filtering.',
      inputSchemaJson: LIST_HOLDINGS_INPUT_SCHEMA,
      outputSchemaJson: LIST_HOLDINGS_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

export function selectPortfolioSummarySnapshot(
  workspace: WealthfolioWorkspace,
  asOfDate: string = getTodayIso(),
): PortfolioGetSummaryOutput {
  const summary = computePortfolioSummary(workspace, asOfDate);
  const nonCashHoldings = summary.holdings.filter((h) => !h.isCash);
  return {
    asOfDate: summary.asOfDate,
    baseCurrency: summary.baseCurrency,
    netWorth: summary.netWorth,
    totalInvested: summary.totalInvested,
    totalMarketValue: summary.totalMarketValue,
    totalCash: summary.totalCash,
    unrealizedGain: summary.unrealizedGain,
    unrealizedGainPct: summary.unrealizedGainPct,
    dayChange: summary.dayChange,
    dayChangePct: summary.dayChangePct,
    dividendsYtd: summary.dividendsYtd,
    accountCount: summary.accounts.length,
    holdingCount: nonCashHoldings.length,
    activityCount: workspace.activities.length,
    accounts: summary.accounts.map((a) => ({
      id: a.account.id,
      name: a.account.name,
      type: a.account.type,
      totalValue: a.totalValue,
      cashBalance: a.cashBalance,
      weightPct: a.portfolioWeightPct,
    })),
    allocation: summary.allocation.map((a) => ({
      assetClass: a.assetClass,
      value: a.value,
      actualPct: a.actualPct,
      targetPct: a.targetPct,
      driftPct: a.driftPct,
    })),
  };
}

export function selectPortfolioHoldingsSnapshot(
  workspace: WealthfolioWorkspace,
  filter: PortfolioListHoldingsInput = {},
  asOfDate: string = getTodayIso(),
): PortfolioListHoldingsOutput {
  const summary = computePortfolioSummary(workspace, asOfDate);
  const includeCash = filter.includeCash ?? false;
  const accountNameNeedle = filter.accountName?.trim().toLowerCase() ?? '';
  const classNeedle = filter.assetClass?.trim().toLowerCase() ?? '';
  const symbolNeedle = filter.symbol?.trim().toUpperCase() ?? '';

  const matched = summary.holdings.filter((h) => {
    if (!includeCash && h.isCash) return false;
    if (filter.accountId && h.accountId !== filter.accountId) return false;
    if (accountNameNeedle && !h.accountName.toLowerCase().includes(accountNameNeedle)) {
      return false;
    }
    if (classNeedle && h.assetClass.toLowerCase() !== classNeedle) return false;
    if (symbolNeedle && h.symbol.toUpperCase() !== symbolNeedle) return false;
    return true;
  });

  const totalMarketValue = round2(matched.reduce((sum, h) => sum + h.marketValue, 0));

  return {
    asOfDate: summary.asOfDate,
    baseCurrency: summary.baseCurrency,
    totalCount: matched.length,
    totalMarketValue,
    holdings: matched.map((h) => ({
      id: h.id,
      accountId: h.accountId,
      accountName: h.accountName,
      symbol: h.symbol,
      name: h.name,
      assetClass: h.assetClass,
      quantity: h.quantity,
      avgCost: h.avgCost,
      marketPrice: h.marketPrice,
      costBasis: h.costBasis,
      marketValue: h.marketValue,
      unrealizedGain: h.unrealizedGain,
      unrealizedGainPct: h.unrealizedGainPct,
      weightPct: h.weightPct,
      classDriftPct: h.classDriftPct,
      currency: h.currency,
      isCash: h.isCash,
    })),
  };
}

export function dispatchPortfolioOperation(
  readWorkspace: () => WealthfolioWorkspace,
  operation: string,
  inputJson: string,
  asOfDate: string = getTodayIso(),
): unknown {
  let parsed: unknown = {};
  if (inputJson && inputJson.trim()) {
    try {
      parsed = JSON.parse(inputJson);
    } catch {
      throw new Error('WEALTHFOLIO_INVALID_INPUT');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('WEALTHFOLIO_INVALID_INPUT');
  }
  const obj = parsed as Record<string, unknown>;

  if (operation === WEALTHFOLIO_GET_SUMMARY_OP) {
    return selectPortfolioSummarySnapshot(readWorkspace(), asOfDate);
  }

  if (operation === WEALTHFOLIO_LIST_HOLDINGS_OP) {
    return selectPortfolioHoldingsSnapshot(
      readWorkspace(),
      {
        accountId: typeof obj.accountId === 'string' ? obj.accountId : undefined,
        accountName: typeof obj.accountName === 'string' ? obj.accountName : undefined,
        assetClass: typeof obj.assetClass === 'string' ? obj.assetClass : undefined,
        symbol: typeof obj.symbol === 'string' ? obj.symbol : undefined,
        includeCash: typeof obj.includeCash === 'boolean' ? obj.includeCash : undefined,
      },
      asOfDate,
    );
  }

  throw new Error('WEALTHFOLIO_UNSUPPORTED_OPERATION');
}

export async function servePortfolioIntegrationScope(
  provider: NimiAppIntegrationProvider,
  readWorkspace: () => WealthfolioWorkspace,
  signal: AbortSignal,
  options: { readonly asOfDate?: () => string } = {},
): Promise<void> {
  const target = await provider.registerProvider({
    integrationId: WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID,
    displayName: WEALTHFOLIO_PORTFOLIO_DISPLAY_NAME,
    skill:
      'Inspect Wealthfolio net worth, asset-class allocation drift, YTD dividends, and multi-account investment holdings.',
    operations: [...WEALTHFOLIO_PORTFOLIO_OPERATIONS],
  });

  try {
    while (!signal.aborted) {
      let batch;
      try {
        batch = await provider.pollProvider({ waitMs: 25000 });
      } catch {
        if (signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 1500));
        continue;
      }

      for (const call of batch.calls) {
        if (signal.aborted) return;
        let resultJson = '';
        let errorCode = '';
        try {
          if (call.targetRef !== target.targetRef) {
            throw new Error('WEALTHFOLIO_TARGET_MISMATCH');
          }
          const payload = dispatchPortfolioOperation(
            readWorkspace,
            call.operation,
            call.inputJson,
            options.asOfDate?.() ?? getTodayIso(),
          );
          resultJson = JSON.stringify(payload);
        } catch (cause) {
          resultJson = '';
          errorCode =
            cause instanceof Error && /^WEALTHFOLIO_[A-Z_]+$/.test(cause.message)
              ? cause.message
              : 'WEALTHFOLIO_OPERATION_FAILED';
        }
        if (!signal.aborted) {
          await provider
            .completeProvider({
              callId: call.callId,
              resultJson,
              errorCode,
            })
            .catch(() => undefined);
        }
      }
    }
  } finally {
    await provider
      .unregisterProvider({ targetRef: target.targetRef })
      .catch(() => undefined);
  }
}

/**
 * Resolves the integration provider directly from `scope.client.integration`
 * without importing runtime code from `@nimiplatform/sdk`.
 */
export function resolveIntegrationProviderFromScope(
  scope: NimiAppScope,
): NimiAppIntegrationProvider | null {
  const candidate = (
    scope.client as { integration?: Partial<NimiAppIntegrationProvider> }
  ).integration;
  if (
    candidate &&
    typeof candidate.registerProvider === 'function' &&
    typeof candidate.unregisterProvider === 'function' &&
    typeof candidate.pollProvider === 'function' &&
    typeof candidate.completeProvider === 'function'
  ) {
    return candidate as NimiAppIntegrationProvider;
  }
  return null;
}

/**
 * Passively attaches to `<nimi-shell>` and serves `io.github.nimiplatform.wealthfolio.portfolio.v1`
 * whenever a connected Runtime scope provides `scope.client.integration`.
 */
export function attachWealthfolioIntegrationProvider(
  options: {
    readonly shell?: NimiShellElement | null;
    readonly readWorkspace?: () => WealthfolioWorkspace;
  } = {},
): () => void {
  const readWorkspace = options.readWorkspace ?? loadWorkspace;
  let disposed = false;
  let activeController: AbortController | null = null;
  let activeScopeRef: NimiAppScope | null = null;
  let boundShell: NimiShellElement | null = null;

  const stopCurrent = (): void => {
    activeController?.abort();
    activeController = null;
    activeScopeRef = null;
  };

  const startForScope = (scope: NimiAppScope | null | undefined): void => {
    if (disposed) return;
    if (!scope || scope.signal.aborted) {
      stopCurrent();
      return;
    }
    if (activeScopeRef === scope) return;
    stopCurrent();

    const provider = resolveIntegrationProviderFromScope(scope);
    if (!provider) return;

    const controller = new AbortController();
    activeController = controller;
    activeScopeRef = scope;

    const onScopeAbort = () => controller.abort();
    scope.signal.addEventListener('abort', onScopeAbort, { once: true });

    void servePortfolioIntegrationScope(provider, readWorkspace, controller.signal)
      .catch(() => {
        // Provider unavailable or integration.provide not active on this session.
      })
      .finally(() => {
        scope.signal.removeEventListener('abort', onScopeAbort);
        if (activeController === controller) {
          activeController = null;
          activeScopeRef = null;
        }
      });
  };

  const onScopeChange = (event: Event): void => {
    const detail = (event as CustomEvent<{ scope?: NimiAppScope | null }>).detail;
    startForScope(detail?.scope ?? null);
  };

  const onDisconnected = (): void => {
    stopCurrent();
  };

  const onRevoked = (): void => {
    stopCurrent();
  };

  const bind = (shell: NimiShellElement): void => {
    if (disposed || boundShell === shell) return;
    boundShell = shell;
    shell.addEventListener('nimi:scope-change', onScopeChange);
    shell.addEventListener('nimi:disconnected', onDisconnected);
    shell.addEventListener('nimi:revoked', onRevoked);
    startForScope(shell.scope);
  };

  const immediate = options.shell ?? getNimiShell();
  if (immediate) {
    bind(immediate);
  } else if (typeof document !== 'undefined') {
    void waitForNimiShell({ timeoutMs: 15_000 })
      .then((shell) => bind(shell))
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    stopCurrent();
    if (boundShell) {
      boundShell.removeEventListener('nimi:scope-change', onScopeChange);
      boundShell.removeEventListener('nimi:disconnected', onDisconnected);
      boundShell.removeEventListener('nimi:revoked', onRevoked);
      boundShell = null;
    }
  };
}

// ---------------------------------------------------------------------------
// 2. integration.consume: io.github.nimiplatform.ezbookkeeping.ledger.v1
// ---------------------------------------------------------------------------

export const EZBOOKKEEPING_LEDGER_INTEGRATION_ID =
  'io.github.nimiplatform.ezbookkeeping.ledger.v1';
export const EZBOOKKEEPING_RECORD_OPERATION = 'ledger.record_transaction';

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

export interface SyncActivityToEzBookkeepingInput {
  readonly activity: Activity;
  readonly accountName: string;
  readonly signal?: AbortSignal;
  readonly requireRuntimeFn?: (
    options?: NimiRequireRuntimeOptions,
  ) => Promise<NimiRequireRuntimeResult>;
}

export type SyncActivityToEzBookkeepingOutcome =
  | { readonly status: 'completed'; readonly entry: RecordedLedgerEntry }
  | { readonly status: 'connection-required' }
  | { readonly status: 'provider-unavailable'; readonly message: string }
  | { readonly status: 'permission-required'; readonly message: string }
  | { readonly status: 'failed'; readonly message: string };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function isEzBookkeepingSyncableActivity(activity: Pick<Activity, 'type'>): boolean {
  return (
    activity.type === 'DIVIDEND' ||
    activity.type === 'DEPOSIT' ||
    activity.type === 'WITHDRAWAL' ||
    activity.type === 'FEE'
  );
}

export function buildEzBookkeepingPayloadForActivity(
  activity: Activity,
  accountName: string,
): {
  readonly type: 'income' | 'expense';
  readonly amount: number;
  readonly currency: string;
  readonly comment: string;
  readonly date: string;
  readonly sourceApp: string;
} | null {
  if (!isEzBookkeepingSyncableActivity(activity)) return null;
  const amount = computeActivityTotal(activity);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const isIncome = activity.type === 'DIVIDEND' || activity.type === 'WITHDRAWAL';
  const label =
    activity.type === 'DIVIDEND'
      ? `Dividend: ${activity.symbol} (${activity.name})`
      : activity.type === 'DEPOSIT'
        ? `Investment deposit: ${accountName}`
        : activity.type === 'WITHDRAWAL'
          ? `Portfolio withdrawal: ${accountName}`
          : `Brokerage fee: ${activity.name}`;

  const suffix = activity.notes.trim() ? ` — ${activity.notes.trim()}` : '';
  const comment = `${label}${suffix}`.trim().slice(0, 256);

  return {
    type: isIncome ? 'income' : 'expense',
    amount,
    currency: (activity.currency || 'USD').trim().toUpperCase(),
    comment,
    date: activity.date || getTodayIso(),
    sourceApp: 'Wealthfolio',
  };
}

/**
 * Sends a reviewed Dividend, Deposit, Withdrawal, or Fee activity to a running
 * ezBookkeeping ledger via `scope.client.integration`.
 * Calls `requireNimiRuntime({ feature: 'Sync to ezBookkeeping' })` with NO `action` field.
 */
export async function syncActivityToEzBookkeeping(
  input: SyncActivityToEzBookkeepingInput,
): Promise<SyncActivityToEzBookkeepingOutcome> {
  const payload = buildEzBookkeepingPayloadForActivity(
    input.activity,
    input.accountName,
  );
  if (!payload) {
    return {
      status: 'failed',
      message: 'Only Dividend, Deposit, Withdrawal, or Fee entries with a positive amount can sync to ezBookkeeping.',
    };
  }

  const requireFn = input.requireRuntimeFn ?? requireNimiRuntime;
  const guard = await requireFn({
    feature: 'Sync to ezBookkeeping',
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
    const candidates = targets.filter(
      (target) =>
        target.integrationId === EZBOOKKEEPING_LEDGER_INTEGRATION_ID ||
        target.operations.some((op) => op.name === EZBOOKKEEPING_RECORD_OPERATION),
    );
    const liveTarget =
      candidates.find(
        (target) =>
          target.available &&
          target.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION),
      ) ??
      candidates.find((target) => target.available) ??
      candidates[0];

    if (!liveTarget || !liveTarget.available) {
      return {
        status: 'provider-unavailable',
        message: 'Open ezBookkeeping in Nimi to sync this portfolio entry.',
      };
    }

    if (!liveTarget.permittedOperations.includes(EZBOOKKEEPING_RECORD_OPERATION)) {
      return {
        status: 'permission-required',
        message:
          'Allow Wealthfolio to use "ezBookkeeping · Personal Ledger" under Nimi Home → Integrations.',
      };
    }

    let call = await scope.client.integration.invoke({
      targetRef: liveTarget.targetRef,
      operation: EZBOOKKEEPING_RECORD_OPERATION,
      inputJson: JSON.stringify(payload),
    });

    const deadline = Date.now() + 20_000;
    while (call.status === 'accepted' && Date.now() < deadline) {
      if (input.signal?.aborted || scope.signal.aborted) {
        return { status: 'failed', message: 'Sync request canceled.' };
      }
      await sleep(250);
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
    return { status: 'completed', entry };
  } catch (error) {
    return {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
