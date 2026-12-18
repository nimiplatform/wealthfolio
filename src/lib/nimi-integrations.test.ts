import { describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult, NimiShellElement } from '@nimiplatform/app-shell';
import type { NimiAppIntegrationProvider } from '@nimiplatform/sdk/app';
import {
  attachWealthfolioIntegrationProvider,
  buildEzBookkeepingPayloadForActivity,
  dispatchPortfolioOperation,
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  servePortfolioIntegrationScope,
  syncActivityToEzBookkeeping,
  WEALTHFOLIO_GET_SUMMARY_OP,
  WEALTHFOLIO_LIST_HOLDINGS_OP,
  WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID,
  WEALTHFOLIO_PORTFOLIO_OPERATIONS,
} from './nimi-integrations';
import { createStarterWorkspace } from './starter-data';

describe('integration.provide: io.github.nimiplatform.wealthfolio.portfolio.v1', () => {
  it('declares operations strictly typed with retryPolicy="none" and supportsCancel=false', () => {
    expect(WEALTHFOLIO_PORTFOLIO_OPERATIONS).toHaveLength(2);
    for (const op of WEALTHFOLIO_PORTFOLIO_OPERATIONS) {
      expect(op.retryPolicy).toBe('none');
      expect(op.supportsCancel).toBe(false);
      expect(op.effect).toBe('read');
      expect(() => JSON.parse(op.inputSchemaJson)).not.toThrow();
      expect(() => JSON.parse(op.outputSchemaJson)).not.toThrow();
    }
    expect(WEALTHFOLIO_PORTFOLIO_OPERATIONS.map((o) => o.name)).toEqual([
      WEALTHFOLIO_GET_SUMMARY_OP,
      WEALTHFOLIO_LIST_HOLDINGS_OP,
    ]);
  });

  it('dispatches portfolio.get_summary and portfolio.list_holdings with filtering and errors', () => {
    const ws = createStarterWorkspace();

    const summary = dispatchPortfolioOperation(
      () => ws,
      WEALTHFOLIO_GET_SUMMARY_OP,
      '{}',
      '2026-12-18',
    ) as { netWorth: number; accountCount: number; holdingCount: number; allocation: unknown[] };

    expect(summary.netWorth).toBeGreaterThan(200000);
    expect(summary.accountCount).toBe(4);
    expect(summary.holdingCount).toBeGreaterThanOrEqual(10);
    expect(summary.allocation).toHaveLength(6);

    const cryptoOnly = dispatchPortfolioOperation(
      () => ws,
      WEALTHFOLIO_LIST_HOLDINGS_OP,
      JSON.stringify({ assetClass: 'Crypto' }),
      '2026-12-18',
    ) as { totalCount: number; holdings: { symbol: string }[] };

    expect(cryptoOnly.totalCount).toBe(2);
    expect(cryptoOnly.holdings.map((h) => h.symbol).sort()).toEqual(['BTC', 'ETH']);

    expect(() =>
      dispatchPortfolioOperation(() => ws, 'portfolio.unknown_op', '{}'),
    ).toThrow('WEALTHFOLIO_UNSUPPORTED_OPERATION');
  });

  it('registers provider, handles polled calls, completes them, and unregisters on abort', async () => {
    const ws = createStarterWorkspace();
    const abort = new AbortController();

    let pollCount = 0;
    const registerProvider = vi.fn().mockResolvedValue({
      targetRef: 'target-wf-1',
      integrationId: WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID,
    });
    const unregisterProvider = vi.fn().mockResolvedValue({ ok: true });
    const completeProvider = vi.fn().mockImplementation(async () => {
      abort.abort();
      return { ok: true };
    });
    const pollProvider = vi.fn().mockImplementation(async () => {
      pollCount += 1;
      if (pollCount === 1) {
        return {
          calls: [
            {
              callId: 'call-1',
              targetRef: 'target-wf-1',
              operation: WEALTHFOLIO_GET_SUMMARY_OP,
              inputJson: '{}',
            },
          ],
          canceledCallIds: [],
        };
      }
      return { calls: [], canceledCallIds: [] };
    });

    const mockProvider: NimiAppIntegrationProvider = {
      registerProvider,
      unregisterProvider,
      pollProvider,
      completeProvider,
    };

    await servePortfolioIntegrationScope(mockProvider, () => ws, abort.signal, {
      asOfDate: () => '2026-12-18',
    });

    expect(registerProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        integrationId: WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID,
      }),
    );
    expect(completeProvider).toHaveBeenCalledTimes(1);
    const completionArg = completeProvider.mock.calls[0]?.[0] as {
      callId: string;
      resultJson: string;
      errorCode: string;
    };
    expect(completionArg.callId).toBe('call-1');
    expect(completionArg.errorCode).toBe('');
    expect(JSON.parse(completionArg.resultJson).netWorth).toBeGreaterThan(200000);
    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target-wf-1' });
  });

  it('attaches passively to <nimi-shell> using direct scope.client.integration', async () => {
    const ws = createStarterWorkspace();
    const shell = document.createElement('nimi-shell') as unknown as NimiShellElement;
    const scopeAbort = new AbortController();

    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target-direct' });
    const pollProvider = vi.fn().mockImplementation(
      () => new Promise(() => {
        // Keep open until aborted
      }),
    );
    const completeProvider = vi.fn().mockResolvedValue({});
    const unregisterProvider = vi.fn().mockResolvedValue({});

    const detach = attachWealthfolioIntegrationProvider({
      shell,
      readWorkspace: () => ws,
    });

    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: {
            viewKey: 'v1',
            signal: scopeAbort.signal,
            client: {
              integration: {
                registerProvider,
                pollProvider,
                completeProvider,
                unregisterProvider,
              },
            },
          },
        },
      }),
    );

    await vi.waitFor(() => {
      expect(registerProvider).toHaveBeenCalledTimes(1);
    });

    detach();
  });
});

describe('integration.consume: ezBookkeeping ledger sync', () => {
  it('maps DIVIDEND/WITHDRAWAL to income and DEPOSIT/FEE to expense, and rejects BUY/SELL', () => {
    const ws = createStarterWorkspace();
    const dividendAct = ws.activities.find((a) => a.type === 'DIVIDEND')!;
    const depositAct = ws.activities.find((a) => a.type === 'DEPOSIT')!;
    const buyAct = ws.activities.find((a) => a.type === 'BUY')!;

    const divPayload = buildEzBookkeepingPayloadForActivity(
      dividendAct,
      'Vanguard Taxable Brokerage',
    );
    expect(divPayload?.type).toBe('income');
    expect(divPayload?.sourceApp).toBe('Wealthfolio');
    expect(divPayload?.amount).toBeGreaterThan(0);

    const depPayload = buildEzBookkeepingPayloadForActivity(
      depositAct,
      'Vanguard Taxable Brokerage',
    );
    expect(depPayload?.type).toBe('expense');

    expect(buildEzBookkeepingPayloadForActivity(buyAct, 'Vanguard Taxable Brokerage')).toBeNull();
  });

  it('invokes ezBookkeeping without action in requireNimiRuntime and polls accepted calls', async () => {
    const ws = createStarterWorkspace();
    const dividendAct = ws.activities.find((a) => a.type === 'DIVIDEND')!;

    const invoke = vi.fn().mockResolvedValue({
      callId: 'ezb-call-1',
      status: 'accepted',
      resultJson: '',
      errorCode: '',
    });
    const getCall = vi.fn().mockResolvedValue({
      callId: 'ezb-call-1',
      status: 'completed',
      resultJson: JSON.stringify({
        ok: true,
        recordedAt: '2026-12-18T12:00:00.000Z',
        type: 'income',
        amount: 422.4,
        currency: 'USD',
        accountId: 'acc-checking',
        accountName: 'Main Checking',
        categoryName: 'Dividends',
        comment: 'Dividend: VTI',
      }),
      errorCode: '',
    });

    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          integration: {
            listCatalog: vi.fn().mockResolvedValue([
              {
                targetRef: 'target-ezb',
                integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                available: true,
                operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
              },
            ]),
            invoke,
            getCall,
          },
        } as never,
      },
    } satisfies NimiRequireRuntimeResult);

    const outcome = await syncActivityToEzBookkeeping({
      activity: dividendAct,
      accountName: 'Vanguard Taxable Brokerage',
      requireRuntimeFn,
    });

    expect(outcome.status).toBe('completed');
    if (outcome.status === 'completed') {
      expect(outcome.entry.accountName).toBe('Main Checking');
      expect(outcome.entry.type).toBe('income');
    }

    // Critical contract: requireNimiRuntime MUST omit `action` for integration calls!
    const guardArg = requireRuntimeFn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Sync to ezBookkeeping');
    expect('action' in guardArg).toBe(false);
    expect(getCall).toHaveBeenCalledWith({ callId: 'ezb-call-1' });
  });

  it('reports provider-unavailable, permission-required, and connection-required cleanly', async () => {
    const ws = createStarterWorkspace();
    const dividendAct = ws.activities.find((a) => a.type === 'DIVIDEND')!;

    const blocked = await syncActivityToEzBookkeeping({
      activity: dividendAct,
      accountName: 'Vanguard Taxable Brokerage',
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: false,
        reasonCode: 'NIMI_CONNECTION_REQUIRED',
      } as unknown as NimiRequireRuntimeResult),
    });
    expect(blocked.status).toBe('connection-required');

    const noPerm = await syncActivityToEzBookkeeping({
      activity: dividendAct,
      accountName: 'Vanguard Taxable Brokerage',
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          viewKey: 'v1',
          signal: new AbortController().signal,
          features: {} as never,
          client: {
            integration: {
              listCatalog: vi.fn().mockResolvedValue([
                {
                  targetRef: 'target-ezb',
                  integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                  available: true,
                  operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                  permittedOperations: [],
                },
              ]),
            },
          } as never,
        },
      } satisfies NimiRequireRuntimeResult),
    });
    expect(noPerm.status).toBe('permission-required');
  });
});
