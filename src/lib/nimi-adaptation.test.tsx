import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NimiRequireRuntimeResult, NimiShellElement } from '@nimiplatform/app-shell';

const mocks = vi.hoisted(() => ({
  requireNimiRuntime: vi.fn<(...args: unknown[]) => Promise<NimiRequireRuntimeResult>>(),
  getNimiShell: vi.fn<() => NimiShellElement | null>(),
  waitForNimiShell: vi.fn<() => Promise<NimiShellElement>>(),
  isNimiSlotReady: vi.fn(() => true),
}));

vi.mock('@nimiplatform/app-shell', () => ({
  NIMI_CONNECTION_REQUIRED_REASON_CODE: 'NIMI_CONNECTION_REQUIRED',
  isNimiConnectionRequiredResult: (value: unknown) =>
    Boolean(
      value &&
        typeof value === 'object' &&
        (value as { ok?: unknown }).ok === false &&
        (value as { reasonCode?: unknown }).reasonCode === 'NIMI_CONNECTION_REQUIRED',
    ),
  isNimiSlotReady: mocks.isNimiSlotReady,
  requireNimiRuntime: mocks.requireNimiRuntime,
  getNimiShell: mocks.getNimiShell,
  waitForNimiShell: mocks.waitForNimiShell,
}));

import { App } from '@/App';
import {
  attachPassiveNimiLifecycle,
  SLOT_PORTFOLIO_ANALYST,
  streamPortfolioAnalystTurn,
} from '@/lib/nimi-adapter';
import {
  buildPortfolioReviewMessages,
  buildTradeParseMessages,
  parsePortfolioReviewHighlights,
  parseTradeActivityFromAi,
  SAMPLE_TRADE_NOTE,
} from '@/lib/nimi-analyst';
import {
  EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
  EZBOOKKEEPING_RECORD_OPERATION,
} from '@/lib/nimi-integrations';
import { computePortfolioSummary } from '@/lib/portfolio-math';
import { createStarterWorkspace } from '@/lib/starter-data';

function createMockShellElement(): NimiShellElement {
  return document.createElement('nimi-shell') as unknown as NimiShellElement;
}

describe('Wealthfolio AI Portfolio Analyst prompts, parsers, and stream cancellation', () => {
  it('grounds portfolio review prompt in real holdings & drift and parses structured highlights', () => {
    const ws = createStarterWorkspace();
    const summary = computePortfolioSummary(ws, '2026-12-18');
    const messages = buildPortfolioReviewMessages(ws, summary, 'Check tech concentration');

    expect(messages[0].role).toBe('system');
    expect(messages[1].text).toContain('VTI');
    expect(messages[1].text).toContain('NVDA');
    expect(messages[1].text).toContain('allocationAndRebalance');
    expect(messages[1].text).toContain('Check tech concentration');

    const aiReply = [
      'Your portfolio shows strong unrealized gains with modest overweight in individual equities and crypto.',
      '```json',
      JSON.stringify([
        {
          title: 'Crypto sleeve is overweight vs 5% target',
          category: 'drift',
          severity: 'medium',
          detail: 'BTC and ETH rallies lifted Crypto above the 5% target band.',
          action: 'Direct new contributions toward Bonds and Cash to reduce drift without realizing gains.',
        },
        {
          title: 'Tax-efficient REIT placement in Roth IRA',
          category: 'income',
          severity: 'info',
          detail: 'VNQ and SCHD dividends compound tax-free inside Fidelity Roth IRA.',
          action: 'Reinvest upcoming quarterly distributions into underweight Bonds.',
        },
      ]),
      '```',
    ].join('\n');

    const parsed = parsePortfolioReviewHighlights(aiReply);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].category).toBe('drift');
    expect(parsed[0].severity).toBe('medium');
    expect(parsed[1].action).toContain('Bonds');
  });

  it('parses natural-language brokerage trade and dividend confirmations into validated drafts', () => {
    const ws = createStarterWorkspace();
    const msgs = buildTradeParseMessages(ws, SAMPLE_TRADE_NOTE, '2026-12-18');
    expect(msgs[0].text).toContain('Vanguard Taxable Brokerage');
    expect(msgs[1].text).toContain('284.50');

    const tradeReply = [
      'Parsed buy order:',
      '```json',
      JSON.stringify({
        type: 'BUY',
        date: '2026-12-10',
        account: 'Vanguard Taxable Brokerage',
        symbol: 'VTI',
        name: 'Vanguard Total Stock Market ETF',
        assetClass: 'ETFs',
        quantity: 12,
        unitPrice: 284.5,
        fee: 0,
        currency: 'USD',
        notes: 'Market order filled',
      }),
      '```',
    ].join('\n');

    const tradeDraft = parseTradeActivityFromAi(tradeReply, ws, '2026-12-18');
    expect(tradeDraft).not.toBeNull();
    expect(tradeDraft!.type).toBe('BUY');
    expect(tradeDraft!.accountId).toBe('acc-vanguard-taxable');
    expect(tradeDraft!.symbol).toBe('VTI');
    expect(tradeDraft!.quantity).toBe(12);
    expect(tradeDraft!.unitPrice).toBe(284.5);
    expect(tradeDraft!.assetClass).toBe('ETFs');

    const dividendReply = JSON.stringify({
      type: 'DIVIDEND',
      date: '2026-12-15',
      account: 'Fidelity Roth IRA',
      symbol: 'SCHD',
      amount: 312.8,
      notes: 'Q4 dividend payout',
    });
    const divDraft = parseTradeActivityFromAi(dividendReply, ws, '2026-12-18');
    expect(divDraft).not.toBeNull();
    expect(divDraft!.type).toBe('DIVIDEND');
    expect(divDraft!.accountId).toBe('acc-fidelity-roth');
    expect(divDraft!.quantity).toBe(1);
    expect(divDraft!.unitPrice).toBe(312.8);
  });

  it('cancels in-flight portfolio_analyst stream cleanly when scope.signal aborts', async () => {
    const scopeAbort = new AbortController();
    const cancelFn = vi.fn().mockResolvedValue(undefined);
    let releaseSecond!: () => void;
    const waitSecond = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });

    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: scopeAbort.signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockResolvedValue({
                cancel: cancelFn,
                async *[Symbol.asyncIterator]() {
                  yield { type: 'delta', sequence: '1', traceId: 't1', itemIndex: 0, text: 'Risk 1 ' };
                  await waitSecond;
                  yield { type: 'delta', sequence: '2', traceId: 't1', itemIndex: 0, text: 'Risk 2' };
                },
              }),
            },
          },
        } as never,
      },
    });

    const chunks: string[] = [];
    const result = await streamPortfolioAnalystTurn({
      feature: 'AI Portfolio Risk & Rebalance Review',
      messages: [{ role: 'user', text: 'Analyze portfolio' }],
      onDelta: (chunk) => {
        chunks.push(chunk);
        scopeAbort.abort();
        releaseSecond();
      },
    });

    expect(result.status).toBe('canceled');
    expect(chunks).toEqual(['Risk 1 ']);
    expect(cancelFn).toHaveBeenCalledTimes(1);
    expect(mocks.requireNimiRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ai',
        slotId: SLOT_PORTFOLIO_ANALYST,
      }),
    );
  });
});

describe('Wealthfolio App UI: passive boot, navigation, AI Analyst drawer, ezBookkeeping & transient disconnect safety', () => {
  let shellEl: NimiShellElement;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    shellEl = createMockShellElement();
    document.body.appendChild(shellEl);
    mocks.getNimiShell.mockReturnValue(shellEl);
    mocks.waitForNimiShell.mockResolvedValue(shellEl);
  });

  afterEach(() => {
    shellEl.remove();
  });

  it('boots passively with seeded portfolio, zero startup runtime prompt, no permanent model pill, and preserves data on transient disconnect', () => {
    render(<App />);

    expect(screen.getByTestId('wealthfolio-dashboard-view')).toBeInTheDocument();
    expect(screen.getByTestId('wealthfolio-net-worth').textContent).toMatch(/^\$/);
    expect(screen.getByTestId('wealthfolio-activity-count')).toHaveTextContent('22');
    expect(mocks.requireNimiRuntime).not.toHaveBeenCalled();

    // <nimi-model-pill> MUST NOT be mounted outside the AI Analyst drawer
    expect(document.querySelector('nimi-model-pill')).toBeNull();

    // Simulate transient disconnect: nimi:scope-change({ scope: null, retained: true })
    const onAbort = vi.fn();
    const onCleared = vi.fn();
    const detach = attachPassiveNimiLifecycle({
      onAbortInFlightWork: onAbort,
      onAccountSessionCleared: onCleared,
    });

    const beforeNetWorth = screen.getByTestId('wealthfolio-net-worth').textContent;
    shellEl.dispatchEvent(
      new CustomEvent('nimi:scope-change', {
        detail: { scope: null, viewKey: 'v1', retained: true, reason: 'transient-disconnect' },
      }),
    );

    expect(onAbort).toHaveBeenCalledTimes(1);
    expect(onCleared).not.toHaveBeenCalled();
    // Portfolio data MUST stay intact!
    expect(screen.getByTestId('wealthfolio-net-worth').textContent).toBe(beforeNetWorth);
    expect(screen.getByTestId('wealthfolio-activity-count')).toHaveTextContent('22');
    detach();
  });

  it('navigates cleanly across Overview, Holdings, Activity Ledger, and Goals & Rebalance', () => {
    render(<App />);

    fireEvent.click(screen.getByTestId('wealthfolio-nav-holdings'));
    expect(screen.getByTestId('wealthfolio-holdings-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('wealthfolio-holding-row').length).toBeGreaterThanOrEqual(11);

    fireEvent.click(screen.getByTestId('wealthfolio-nav-activity'));
    expect(screen.getByTestId('wealthfolio-activity-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('wealthfolio-activity-row')).toHaveLength(22);

    fireEvent.click(screen.getByTestId('wealthfolio-nav-goals'));
    expect(screen.getByTestId('wealthfolio-goals-view')).toBeInTheDocument();
    expect(screen.getAllByTestId('wealthfolio-goal-card')).toHaveLength(3);
    expect(screen.getByTestId('wealthfolio-rebalance-table')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('wealthfolio-nav-dashboard'));
    expect(screen.getByTestId('wealthfolio-dashboard-view')).toBeInTheDocument();
  });

  it('mounts <nimi-model-pill slot-id="portfolio_analyst"> ONLY inside AI drawer, runs review, and parses + records trade in 1 click', async () => {
    const reviewPayload = [
      'Portfolio is well-diversified with slight equity drift.',
      '```json',
      JSON.stringify([
        {
          title: 'Rebalance underweight Bonds sleeve',
          category: 'rebalance',
          severity: 'medium',
          detail: 'Bonds trail your 15% target allocation.',
          action: 'Allocate next monthly contribution to BND or SGOV.',
        },
      ]),
      '```',
    ].join('\n');

    const tradePayload = [
      'Parsed trade confirmation:',
      '```json',
      JSON.stringify({
        type: 'BUY',
        date: '2026-12-10',
        account: 'Vanguard Taxable Brokerage',
        symbol: 'VTI',
        name: 'Vanguard Total Stock Market ETF',
        assetClass: 'ETFs',
        quantity: 12,
        unitPrice: 284.5,
        fee: 0,
        currency: 'USD',
        notes: 'Logged from brokerage note',
      }),
      '```',
    ].join('\n');

    let turn = 0;
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          ai: {
            text: {
              streamTurn: vi.fn().mockImplementation(async () => {
                turn += 1;
                const payload = turn === 1 ? reviewPayload : tradePayload;
                return {
                  cancel: vi.fn().mockResolvedValue(undefined),
                  async *[Symbol.asyncIterator]() {
                    yield { type: 'delta', sequence: '1', traceId: 't1', itemIndex: 0, text: payload };
                    yield { type: 'completed', sequence: '2', traceId: 't1', finishReason: 'stop' };
                  },
                };
              }),
            },
          },
        } as never,
      },
    });

    render(<App />);
    expect(document.querySelector('nimi-model-pill')).toBeNull();
    expect(screen.getByTestId('wealthfolio-activity-count')).toHaveTextContent('22');

    // Open AI drawer
    fireEvent.click(screen.getByTestId('wealthfolio-open-ai-btn'));
    expect(screen.getByTestId('wealthfolio-ai-drawer')).toBeInTheDocument();

    const pill = document.querySelector('nimi-model-pill');
    expect(pill).not.toBeNull();
    expect(pill?.getAttribute('slot-id')).toBe('portfolio_analyst');

    // Run Risk & Rebalance Review
    fireEvent.click(screen.getByTestId('wealthfolio-ai-review-btn'));
    await waitFor(() => {
      expect(screen.getAllByTestId('wealthfolio-ai-highlight-card')).toHaveLength(1);
    });
    expect(screen.getByTestId('wealthfolio-ai-highlights')).toHaveTextContent('underweight Bonds');

    // Switch to Natural-Language Trade Logger
    fireEvent.click(screen.getByTestId('wealthfolio-ai-mode-trade'));
    fireEvent.click(screen.getByTestId('wealthfolio-ai-sample-trade-btn'));
    expect(screen.getByTestId('wealthfolio-ai-trade-input')).toHaveValue(SAMPLE_TRADE_NOTE);

    fireEvent.click(screen.getByTestId('wealthfolio-ai-parse-trade-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('wealthfolio-ai-parsed-draft')).toHaveTextContent('VTI');
    });

    // 1-click Record Activity updates live portfolio count (22 -> 23)
    fireEvent.click(screen.getByTestId('wealthfolio-ai-record-trade-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('wealthfolio-activity-count')).toHaveTextContent('23');
    });
  });

  it('displays wealthfolio-ai-error when Nimi runtime requires connection', async () => {
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: false,
      reasonCode: 'NIMI_CONNECTION_REQUIRED',
    } as unknown as NimiRequireRuntimeResult);

    render(<App />);
    fireEvent.click(screen.getByTestId('wealthfolio-open-ai-btn'));
    fireEvent.click(screen.getByTestId('wealthfolio-ai-review-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('wealthfolio-ai-error')).toHaveTextContent('Nimi Center');
    });
  });

  it('syncs a Dividend row to ezBookkeeping on demand without passing action to requireNimiRuntime', async () => {
    mocks.requireNimiRuntime.mockResolvedValue({
      ok: true,
      scope: {
        viewKey: 'v1',
        signal: new AbortController().signal,
        features: {} as never,
        client: {
          integration: {
            listCatalog: vi.fn().mockResolvedValue([
              {
                targetRef: 'target-ezb-live',
                integrationId: EZBOOKKEEPING_LEDGER_INTEGRATION_ID,
                available: true,
                operations: [{ name: EZBOOKKEEPING_RECORD_OPERATION }],
                permittedOperations: [EZBOOKKEEPING_RECORD_OPERATION],
              },
            ]),
            invoke: vi.fn().mockResolvedValue({
              callId: 'call-ezb-div-1',
              status: 'completed',
              resultJson: JSON.stringify({
                ok: true,
                recordedAt: '2026-12-18T12:00:00.000Z',
                type: 'income',
                amount: 1085.4,
                currency: 'USD',
                accountId: 'acc-1',
                accountName: 'Personal Checking',
                categoryName: 'Investment Income',
                comment: 'Dividend: CASH',
              }),
              errorCode: '',
            }),
            getCall: vi.fn(),
          },
        } as never,
      },
    });

    render(<App />);
    fireEvent.click(screen.getByTestId('wealthfolio-nav-activity'));
    const syncBtns = screen.getAllByTestId('wealthfolio-sync-ezbookkeeping-btn');
    expect(syncBtns.length).toBeGreaterThan(0);

    fireEvent.click(syncBtns[0]);

    await waitFor(() => {
      expect(screen.getByTestId('wealthfolio-ezbookkeeping-feedback')).toHaveTextContent(
        'Personal Checking',
      );
    });

    const guardArg = mocks.requireNimiRuntime.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(guardArg.feature).toBe('Sync to ezBookkeeping');
    expect('action' in guardArg).toBe(false);
  });
});
