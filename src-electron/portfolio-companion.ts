import type { NimiElectronAppBusinessServices } from '@nimiplatform/kit/shell/electron/main';
import type { NimiIntegrationProviderCall, NimiIntegrationProviderOperation } from '@nimiplatform/sdk/app';
import {
  WealthfolioApiError,
  type WealthfolioLiveSnapshot,
  type WealthfolioSessionContext,
} from './backend.js';

export type PortfolioIntegrationClient = Pick<
  NimiElectronAppBusinessServices['integration'],
  'registerProvider' | 'pollProvider' | 'completeProvider' | 'unregisterProvider'
>;

export interface PortfolioSnapshotSource {
  fetchLivePortfolioSnapshot(
    signal?: AbortSignal,
    session?: WealthfolioSessionContext,
  ): Promise<WealthfolioLiveSnapshot>;
}

export type PortfolioSessionResolver = () => Promise<WealthfolioSessionContext | undefined>;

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
        'Return Wealthfolio net worth, invested cost basis, unrealized gain/loss, YTD dividends, account balances, and asset-class allocation from live local SQLite storage.',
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
        'Return active investment holdings from live Wealthfolio SQLite storage with shares, average cost, market value, unrealized P&L, portfolio weight, and optional account/class/symbol filtering.',
      inputSchemaJson: LIST_HOLDINGS_INPUT_SCHEMA,
      outputSchemaJson: LIST_HOLDINGS_OUTPUT_SCHEMA,
      effect: 'read',
      supportsCancel: false,
      retryPolicy: 'none',
    },
  ]);

const OPERATION_NAMES = new Set<string>(WEALTHFOLIO_PORTFOLIO_OPERATIONS.map((op) => op.name));

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function parseJsonObjectInput(rawInputJson: string): Record<string, unknown> {
  const trimmed = rawInputJson.trim();
  if (!trimmed) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new Error('WEALTHFOLIO_INVALID_INPUT');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('WEALTHFOLIO_INVALID_INPUT');
  }
  return parsed as Record<string, unknown>;
}

function assertOnlyAllowedKeys(input: Record<string, unknown>, allowed: readonly string[]): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(input)) {
    if (!allowedSet.has(key)) {
      throw new Error('WEALTHFOLIO_INVALID_INPUT');
    }
  }
}

export function selectPortfolioSummaryFromLiveSnapshot(
  snapshot: WealthfolioLiveSnapshot,
): PortfolioGetSummaryOutput {
  return {
    asOfDate: snapshot.asOfDate,
    baseCurrency: snapshot.baseCurrency,
    netWorth: snapshot.netWorth,
    totalInvested: snapshot.totalInvested,
    totalMarketValue: snapshot.totalMarketValue,
    totalCash: snapshot.totalCash,
    unrealizedGain: snapshot.unrealizedGain,
    unrealizedGainPct: snapshot.unrealizedGainPct,
    dayChange: snapshot.dayChange,
    dayChangePct: snapshot.dayChangePct,
    dividendsYtd: snapshot.dividendsYtd,
    accountCount: snapshot.accountCount,
    holdingCount: snapshot.holdingCount,
    activityCount: snapshot.activityCount,
    accounts: snapshot.accounts.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      totalValue: a.totalValue,
      cashBalance: a.cashBalance,
      weightPct: a.weightPct,
    })),
    allocation: snapshot.allocation.map((a) => ({
      assetClass: a.assetClass,
      value: a.value,
      actualPct: a.actualPct,
      targetPct: a.targetPct,
      driftPct: a.driftPct,
    })),
  };
}

export function selectPortfolioHoldingsFromLiveSnapshot(
  snapshot: WealthfolioLiveSnapshot,
  filter: PortfolioListHoldingsInput = {},
): PortfolioListHoldingsOutput {
  const includeCash = filter.includeCash ?? false;
  const accountNameNeedle = filter.accountName?.trim().toLowerCase() ?? '';
  const classNeedle = filter.assetClass?.trim().toLowerCase() ?? '';
  const symbolNeedle = filter.symbol?.trim().toUpperCase() ?? '';

  const matched = snapshot.holdings.filter((h) => {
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
    asOfDate: snapshot.asOfDate,
    baseCurrency: snapshot.baseCurrency,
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

export class PortfolioCompanion {
  private readonly lifetime = new AbortController();
  private target?: string;
  private readonly active = new Map<string, AbortController>();

  constructor(
    private readonly integration: PortfolioIntegrationClient,
    private readonly source: PortfolioSnapshotSource,
    private readonly resolveSession?: PortfolioSessionResolver,
  ) {}

  getTargetRef(): string | undefined {
    return this.target;
  }

  async serve(): Promise<void> {
    const registration = await this.integration.registerProvider({
      integrationId: WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID,
      displayName: WEALTHFOLIO_PORTFOLIO_DISPLAY_NAME,
      operations: [...WEALTHFOLIO_PORTFOLIO_OPERATIONS],
      skill:
        'Inspect live Wealthfolio net worth, asset-class allocation, YTD dividends, and multi-account investment holdings directly from the local Rust + SQLite Wealthfolio database.',
    });
    this.target = registration.targetRef;

    try {
      while (!this.lifetime.signal.aborted) {
        const batch = await this.integration.pollProvider({ waitMs: 25_000 });
        if (this.lifetime.signal.aborted) {
          break;
        }
        for (const canceledCallId of batch.canceledCallIds) {
          this.active.get(canceledCallId)?.abort();
        }
        for (const call of batch.calls) {
          void this.handleCall(call).catch(() => {
            // Invalidated sessions cannot deliver completions.
          });
        }
      }
    } finally {
      this.stop();
      if (this.target) {
        try {
          await this.integration.unregisterProvider({ targetRef: this.target });
        } catch {
          // Ignore unregister failure after session invalidation or shutdown.
        }
      }
    }
  }

  stop(): void {
    this.lifetime.abort();
    for (const controller of this.active.values()) {
      controller.abort();
    }
  }

  async executeOperation(
    operation: string,
    rawInputJson: string,
    signal: AbortSignal,
  ): Promise<PortfolioGetSummaryOutput | PortfolioListHoldingsOutput> {
    const input = parseJsonObjectInput(rawInputJson);
    signal.throwIfAborted();

    if (operation === WEALTHFOLIO_GET_SUMMARY_OP) {
      assertOnlyAllowedKeys(input, []);
      const session = this.resolveSession ? await this.resolveSession() : undefined;
      const snapshot = await this.source.fetchLivePortfolioSnapshot(signal, session);
      return selectPortfolioSummaryFromLiveSnapshot(snapshot);
    }

    if (operation === WEALTHFOLIO_LIST_HOLDINGS_OP) {
      assertOnlyAllowedKeys(input, [
        'accountId',
        'accountName',
        'assetClass',
        'symbol',
        'includeCash',
      ]);

      const readOptString = (key: string, maxLen: number): string | undefined => {
        const val = input[key];
        if (val === undefined) return undefined;
        if (typeof val !== 'string' || val.length > maxLen) {
          throw new Error('WEALTHFOLIO_INVALID_INPUT');
        }
        return val;
      };

      const accountId = readOptString('accountId', 64);
      const accountName = readOptString('accountName', 128);
      const assetClass = readOptString('assetClass', 64);
      const symbol = readOptString('symbol', 24);
      let includeCash: boolean | undefined;
      if (input.includeCash !== undefined) {
        if (typeof input.includeCash !== 'boolean') {
          throw new Error('WEALTHFOLIO_INVALID_INPUT');
        }
        includeCash = input.includeCash;
      }

      const session = this.resolveSession ? await this.resolveSession() : undefined;
      const snapshot = await this.source.fetchLivePortfolioSnapshot(signal, session);
      return selectPortfolioHoldingsFromLiveSnapshot(snapshot, {
        accountId,
        accountName,
        assetClass,
        symbol,
        includeCash,
      });
    }

    throw new Error('WEALTHFOLIO_UNSUPPORTED_OPERATION');
  }

  private async dispatch(
    call: NimiIntegrationProviderCall,
    signal: AbortSignal,
  ): Promise<PortfolioGetSummaryOutput | PortfolioListHoldingsOutput> {
    if (call.targetRef !== this.target) {
      throw new Error('WEALTHFOLIO_TARGET_MISMATCH');
    }
    if (!call.consumerRef || !OPERATION_NAMES.has(call.operation)) {
      throw new Error('WEALTHFOLIO_UNSUPPORTED_OPERATION');
    }
    return this.executeOperation(call.operation, call.inputJson, signal);
  }

  private async handleCall(call: NimiIntegrationProviderCall): Promise<void> {
    const controller = new AbortController();
    this.active.set(call.callId, controller);
    try {
      let resultJson = '';
      let errorCode = '';
      try {
        resultJson = JSON.stringify(await this.dispatch(call, controller.signal));
      } catch (error) {
        if (error instanceof WealthfolioApiError && error.status === 423) {
          errorCode = error.code && /^WEALTHFOLIO_[A-Z0-9_]+$/u.test(error.code)
            ? error.code
            : 'WEALTHFOLIO_PROFILE_LOCKED';
        } else {
          errorCode = error instanceof Error && /^WEALTHFOLIO_[A-Z0-9_]+$/u.test(error.message)
            ? error.message
            : 'WEALTHFOLIO_OPERATION_FAILED';
        }
      }
      if (controller.signal.aborted || this.lifetime.signal.aborted) {
        return;
      }
      await this.integration.completeProvider({
        callId: call.callId,
        resultJson,
        errorCode,
      });
    } finally {
      this.active.delete(call.callId);
    }
  }
}
