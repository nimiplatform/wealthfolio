import { describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult } from '@nimiplatform/app-shell';
import {
  attachWealthfolioShellLifecycle,
  type WealthfolioShellSnapshotLike,
  type WealthfolioShellTargetLike,
} from '../../src-nimi/shell-lifecycle.js';
import {
  ANALYST_SLOT_ID,
  buildEzBookkeepingPayloadForActivity,
  buildPortfolioAnalysisMessages,
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
  isEzBookkeepingSyncableActivity,
  listEzBookkeepingTargets,
  recordActivityInEzBookkeeping,
  resolveEzBookkeepingTarget,
  runPortfolioAnalysisStream,
  type EzBookkeepingCatalogEntry,
  type WealthfolioActivityView,
  type WealthfolioLivePortfolioSnapshot,
} from '../../src-nimi/portfolio-copilot.js';

const SAMPLE_SNAPSHOT: WealthfolioLivePortfolioSnapshot = {
  asOfDate: '2026-12-19',
  baseCurrency: 'USD',
  netWorth: 10842.5,
  totalInvested: 5000,
  totalMarketValue: 5800,
  totalCash: 5042.5,
  unrealizedGain: 800,
  unrealizedGainPct: 16,
  dayChange: 45,
  dayChangePct: 0.78,
  dividendsYtd: 42.5,
  accountCount: 1,
  holdingCount: 1,
  activityCount: 3,
  accounts: [
    {
      id: 'acc-1',
      name: 'Vanguard Taxable Brokerage',
      type: 'SECURITIES',
      currency: 'USD',
      trackingMode: 'TRANSACTIONS',
      isActive: true,
      totalValue: 10842.5,
      cashBalance: 5042.5,
      investmentValue: 5800,
      weightPct: 100,
    },
  ],
  allocation: [
    { assetClass: 'ETF', value: 5800, actualPct: 53.49, targetPct: 0, driftPct: 0 },
    { assetClass: 'Cash', value: 5042.5, actualPct: 46.51, targetPct: 0, driftPct: 0 },
  ],
  holdings: [
    {
      id: 'h-vti',
      accountId: 'acc-1',
      accountName: 'Vanguard Taxable Brokerage',
      symbol: 'VTI',
      name: 'Vanguard Total Stock Market ETF',
      assetClass: 'ETF',
      quantity: 20,
      avgCost: 250,
      marketPrice: 290,
      costBasis: 5000,
      marketValue: 5800,
      unrealizedGain: 800,
      unrealizedGainPct: 16,
      dayChange: 45,
      weightPct: 53.49,
      classDriftPct: 0,
      currency: 'USD',
      isCash: false,
    },
  ],
  recentActivities: [],
};

const SAMPLE_DIVIDEND: WealthfolioActivityView = {
  id: 'act-div-1',
  accountId: 'acc-1',
  accountName: 'Vanguard Taxable Brokerage',
  activityType: 'DIVIDEND',
  date: '2026-12-19',
  symbol: 'VTI',
  assetName: 'Vanguard Total Stock Market ETF',
  quantity: 0,
  unitPrice: 0,
  amount: 42.5,
  fee: 0,
  currency: 'USD',
  comment: 'Quarterly VTI distribution',
};

describe('Wealthfolio AI Portfolio Analyst & ezBookkeeping Ledger Consumer', () => {
  it('grounds AI Portfolio Analyst messages in live SQLite snapshot figures', () => {
    const messages = buildPortfolioAnalysisMessages('Assess my cash drag and concentration.', SAMPLE_SNAPSHOT);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.text).toContain('Net Worth 10842.50');
    expect(messages[0]?.text).toContain('VTI (Vanguard Total Stock Market ETF)');
    expect(messages[0]?.text).toContain('Dividends YTD 42.50');
    expect(messages[1]).toEqual({
      role: 'user',
      text: 'Assess my cash drag and concentration.',
    });
  });

  it('streams AI portfolio analysis on slot "analyst" and handles connection-required cleanly', async () => {
    const deltas: string[] = [];
    const streamTurn = vi.fn().mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield { type: 'delta', text: 'Cash represents 46.5% of net worth. ' };
        yield { type: 'delta', text: 'Consider deploying excess cash into diversified ETFs.' };
        yield { type: 'completed' };
      },
      cancel: vi.fn(),
    });

    const requireRuntimeFn = vi.fn().mockResolvedValue({
      ok: true,
      scope: {
        signal: new AbortController().signal,
        client: {
          ai: {
            text: {
              streamTurn,
            },
          },
        },
      },
    } as unknown as NimiRequireRuntimeResult);

    const res = await runPortfolioAnalysisStream({
      prompt: 'Review cash drag',
      snapshot: SAMPLE_SNAPSHOT,
      onDelta: (text) => deltas.push(text),
      requireRuntimeFn,
    });

    expect(requireRuntimeFn).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ai',
        slotId: ANALYST_SLOT_ID,
      }),
    );
    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        selection: { slotId: 'analyst' },
      }),
    );
    expect(res).toEqual({
      status: 'completed',
      text: 'Cash represents 46.5% of net worth. Consider deploying excess cash into diversified ETFs.',
    });
    expect(deltas).toHaveLength(2);

    const blockedRes = await runPortfolioAnalysisStream({
      prompt: 'Review',
      snapshot: SAMPLE_SNAPSHOT,
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: false,
        reason: 'disconnected',
        reasonCode: 'NIMI_CONNECTION_REQUIRED',
      } as unknown as NimiRequireRuntimeResult),
    });
    expect(blockedRes.status).toBe('connection-required');
  });

  it('maps syncable portfolio cashflows accurately and rejects non-cashflow BUY trades', () => {
    expect(isEzBookkeepingSyncableActivity(SAMPLE_DIVIDEND)).toBe(true);
    expect(
      isEzBookkeepingSyncableActivity({
        activityType: 'BUY',
        amount: 5000,
        fee: 0,
      }),
    ).toBe(false);

    const divPayload = buildEzBookkeepingPayloadForActivity(SAMPLE_DIVIDEND);
    expect(divPayload).toEqual({
      type: 'income',
      amount: 42.5,
      currency: 'USD',
      comment: 'Dividend: VTI (Vanguard Total Stock Market ETF) — Quarterly VTI distribution',
      date: '2026-12-19',
      sourceApp: 'Wealthfolio',
    });

    const depositPayload = buildEzBookkeepingPayloadForActivity({
      ...SAMPLE_DIVIDEND,
      activityType: 'DEPOSIT',
      symbol: '',
      assetName: '',
      amount: 1000,
      comment: 'Monthly transfer',
    });
    expect(depositPayload?.type).toBe('expense');
    expect(depositPayload?.amount).toBe(1000);
    expect(depositPayload?.comment).toContain('Investment deposit: Vanguard Taxable Brokerage');

    const buyPayload = buildEzBookkeepingPayloadForActivity({
      ...SAMPLE_DIVIDEND,
      activityType: 'BUY',
      amount: 5000,
    });
    expect(buyPayload).toBeNull();
  });

  it('enforces strict fail-closed preferredTargetRef binding when resolving or invoking ezBookkeeping', async () => {
    const catalog: EzBookkeepingCatalogEntry[] = [
      {
        targetRef: 'target:ezb-primary',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'Primary Personal Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
      {
        targetRef: 'target:ezb-secondary',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'Secondary Household Ledger',
        available: true,
        permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
      },
      {
        targetRef: 'target:ezb-denied',
        integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
        displayName: 'Locked Ledger',
        available: true,
        permittedOperations: [],
      },
    ];

    // 1. Blank preferredTargetRef MUST fail closed and NEVER fall back to another live ledger
    const blankRes = resolveEzBookkeepingTarget(catalog, EZBOOKKEEPING_RECORD_OPERATION, '   ');
    expect(blankRes.status).toBe('provider-unavailable');

    // 2. Missing/offline preferredTargetRef MUST fail closed and NEVER fall back
    const missingRes = resolveEzBookkeepingTarget(catalog, EZBOOKKEEPING_RECORD_OPERATION, 'target:ezb-gone');
    expect(missingRes.status).toBe('provider-unavailable');

    // 3. Permitted-lacking preferredTargetRef MUST return permission-required
    const deniedRes = resolveEzBookkeepingTarget(catalog, EZBOOKKEEPING_RECORD_OPERATION, 'target:ezb-denied');
    expect(deniedRes.status).toBe('permission-required');

    // 4. Exact preferredTargetRef binds deterministically to the chosen instance
    const exactRes = resolveEzBookkeepingTarget(catalog, EZBOOKKEEPING_RECORD_OPERATION, 'target:ezb-secondary');
    expect(exactRes.status).toBe('ready');
    if (exactRes.status === 'ready') {
      expect(exactRes.target.targetRef).toBe('target:ezb-secondary');
    }

    // 5. End-to-end recordActivityInEzBookkeeping makes ZERO invoke calls on stale preferredTargetRef
    const invokeMock = vi.fn();
    const listCatalogMock = vi.fn().mockResolvedValue(catalog);
    const makeRequireFn = () =>
      vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: {
            integration: {
              listCatalog: listCatalogMock,
              invoke: invokeMock,
              getCall: vi.fn(),
            },
          },
        },
      } as unknown as NimiRequireRuntimeResult);

    const staleOutcome = await recordActivityInEzBookkeeping({
      activity: SAMPLE_DIVIDEND,
      preferredTargetRef: 'target:ezb-gone',
      requireRuntimeFn: makeRequireFn(),
    });
    expect(staleOutcome.status).toBe('provider-unavailable');
    expect(invokeMock).not.toHaveBeenCalled();

    // 6. End-to-end recordActivityInEzBookkeeping invokes exact bound target & polls to completion
    invokeMock.mockResolvedValueOnce({
      callId: 'call-ezb-1',
      status: 'accepted',
    });
    const getCallMock = vi.fn().mockResolvedValueOnce({
      callId: 'call-ezb-1',
      status: 'completed',
      resultJson: JSON.stringify({
        ok: true,
        recordedAt: '2026-12-19T12:00:00Z',
        type: 'income',
        amount: 42.5,
        currency: 'USD',
        accountId: 'ezb-acc-1',
        accountName: 'Checking',
        categoryName: 'Dividends',
        comment: 'Dividend: VTI (Vanguard Total Stock Market ETF) — Quarterly VTI distribution',
      }),
    });

    const okOutcome = await recordActivityInEzBookkeeping({
      activity: SAMPLE_DIVIDEND,
      preferredTargetRef: 'target:ezb-secondary',
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: {
            integration: {
              listCatalog: listCatalogMock,
              invoke: invokeMock,
              getCall: getCallMock,
            },
          },
        },
      } as unknown as NimiRequireRuntimeResult),
    });

    expect(okOutcome.status).toBe('completed');
    if (okOutcome.status === 'completed') {
      expect(okOutcome.targetRef).toBe('target:ezb-secondary');
      expect(okOutcome.entry.amount).toBe(42.5);
      expect(okOutcome.entry.type).toBe('income');
    }
    expect(invokeMock).toHaveBeenCalledWith(
      expect.objectContaining({
        targetRef: 'target:ezb-secondary',
        operation: EZBOOKKEEPING_RECORD_OPERATION,
      }),
    );

    // 7. listEzBookkeepingTargets filters strictly to EZBOOKKEEPING_LEDGER_INTEGRATION_ID
    const listed = await listEzBookkeepingTargets({
      requireRuntimeFn: makeRequireFn(),
    });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.targets).toHaveLength(3);
      expect(listed.targets.find((t) => t.targetRef === 'target:ezb-denied')?.canRecord).toBe(false);
    }
  });
});

describe('App Shell 0.28.0 Wealthfolio lifecycle & monotonic accountEpoch write-back protection', () => {
  const makeMockShell = (
    initialSnapshot: WealthfolioShellSnapshotLike | null = null,
  ): EventTarget & WealthfolioShellTargetLike & { snapshot: WealthfolioShellSnapshotLike | null } => {
    const target = new EventTarget() as EventTarget & WealthfolioShellTargetLike & {
      snapshot: WealthfolioShellSnapshotLike | null;
    };
    target.snapshot = initialSnapshot;
    return target;
  };

  it('enforces late-mount snapshot.revoked === true immediately and never treats snapshot.view === null without revocation as revocation', () => {
    const revokedShell = makeMockShell({ revoked: true, view: null });
    const cleared: Array<{ reason: string; epoch: number }> = [];
    const revokedCtrl = attachWealthfolioShellLifecycle(revokedShell, {
      onSessionCleared: (reason, epoch) => cleared.push({ reason, epoch }),
    });
    expect(cleared).toEqual([{ reason: 'revoked', epoch: 1 }]);
    expect(revokedCtrl.getAccountEpoch()).toBe(1);
    expect(revokedCtrl.getActiveViewKey()).toBeNull();
    revokedCtrl.detach();

    const guestShell = makeMockShell({ revoked: false, view: null });
    const onGuestClear = vi.fn();
    const guestCtrl = attachWealthfolioShellLifecycle(guestShell, {
      onSessionCleared: onGuestClear,
    });
    guestShell.dispatchEvent(
      new CustomEvent('nimi:state-change', { detail: { snapshot: { revoked: false, view: null } } }),
    );
    expect(onGuestClear).not.toHaveBeenCalled();
    expect(guestCtrl.getAccountEpoch()).toBe(0);
    guestCtrl.detach();
  });

  it('preserves local portfolio state across first-time connect (retained: false) & transient disconnect, tracks stable viewKey, and guards AI analysis streams with monotonic accountEpoch on session-changed & direct viewKey switch', async () => {
    const shell = makeMockShell({ revoked: false, view: null });
    const onConnected = vi.fn();
    const onTransientDisconnect = vi.fn();
    const cleared: Array<{ reason: string; epoch: number }> = [];

    const lifecycle = attachWealthfolioShellLifecycle(shell, {
      onConnected,
      onTransientDisconnect,
      onSessionCleared: (reason, epoch) => cleared.push({ reason, epoch }),
    });

    // 1. First-time connect (`retained: false`) -> MUST NOT clear session/drafts
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: { viewKey: 'connection-1' },
          viewKey: 'view-wf-a',
          retained: false,
          reason: 'connected',
        },
      }),
    );
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(cleared).toEqual([]);
    expect(lifecycle.getActiveViewKey()).toBe('view-wf-a');
    expect(lifecycle.getAccountEpoch()).toBe(0);

    // 2. Transient disconnect (`retained: true`, same viewKey) -> aborts active stream without clearing local financial data
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          viewKey: 'view-wf-a',
          retained: true,
          reason: 'transient-disconnect',
        },
      }),
    );
    expect(onTransientDisconnect).toHaveBeenCalledTimes(1);
    expect(cleared).toEqual([]);
    expect(lifecycle.getAccountEpoch()).toBe(0);

    // 3. Reconnect on SAME stable viewKey with NEW ephemeral scope.viewKey -> MUST NOT clear
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: { viewKey: 'connection-2' },
          viewKey: 'view-wf-a',
          retained: true,
          reason: 'connected',
        },
      }),
    );
    expect(onConnected).toHaveBeenCalledTimes(2);
    expect(cleared).toEqual([]);
    expect(lifecycle.getAccountEpoch()).toBe(0);

    // 4. Direct connected viewKey switch (`view-wf-a` -> `view-wf-b`) clears old session & blocks stale stream write-back
    const epochBeforeSwitch = lifecycle.getAccountEpoch();
    let releaseStaleStream!: () => void;
    const writtenDeltas: string[] = [];
    const abortCtrl = new AbortController();

    const analysisPromise = runPortfolioAnalysisStream({
      prompt: 'Check synthetic portfolio concentration',
      snapshot: SAMPLE_SNAPSHOT,
      signal: abortCtrl.signal,
      onDelta: (text) => {
        if (lifecycle.isCurrentEpoch(epochBeforeSwitch)) {
          writtenDeltas.push(text);
        }
      },
      requireRuntimeFn: vi.fn().mockResolvedValue({
        ok: true,
        scope: {
          signal: new AbortController().signal,
          client: {
            ai: {
              text: {
                streamTurn: vi.fn().mockResolvedValue({
                  cancel: vi.fn(),
                  async *[Symbol.asyncIterator]() {
                    await new Promise<void>((resolve) => {
                      releaseStaleStream = resolve;
                    });
                    yield { type: 'delta', text: 'STALE_ACCOUNT_A_PORTFOLIO_ANALYSIS' };
                    yield { type: 'completed' };
                  },
                }),
              },
            },
          },
        },
      } as unknown as NimiRequireRuntimeResult),
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: { viewKey: 'connection-3' },
          viewKey: 'view-wf-b',
          retained: false,
          reason: 'connected',
        },
      }),
    );
    abortCtrl.abort();
    releaseStaleStream();
    await analysisPromise;

    expect(cleared).toEqual([{ reason: 'view-switched', epoch: 1 }]);
    expect(lifecycle.isCurrentEpoch(epochBeforeSwitch)).toBe(false);
    expect(lifecycle.getActiveViewKey()).toBe('view-wf-b');
    expect(writtenDeltas).toEqual([]);

    // 5. `session-changed` clears session & increments monotonic accountEpoch
    shell.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: {
          scope: null,
          viewKey: null,
          retained: false,
          reason: 'session-changed',
        },
      }),
    );
    expect(cleared).toEqual([
      { reason: 'view-switched', epoch: 1 },
      { reason: 'session-changed', epoch: 2 },
    ]);
    expect(lifecycle.getAccountEpoch()).toBe(2);
    expect(lifecycle.getActiveViewKey()).toBeNull();
    lifecycle.detach();
  });
});
