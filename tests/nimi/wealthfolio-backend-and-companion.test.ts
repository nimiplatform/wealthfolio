import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WealthfolioBackend } from '../../src-electron/backend.js';
import {
  PortfolioCompanion,
  WEALTHFOLIO_GET_SUMMARY_OP,
  WEALTHFOLIO_LIST_HOLDINGS_OP,
  WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID,
  WEALTHFOLIO_PORTFOLIO_OPERATIONS,
  type PortfolioIntegrationClient,
} from '../../src-electron/portfolio-companion.js';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(testDir, '..', '..');

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    return code === 'EPERM';
  }
}

async function waitForHoldingsToReflect(
  backend: WealthfolioBackend,
  expectedSymbol: string,
  timeoutMs = 15_000,
): Promise<Awaited<ReturnType<WealthfolioBackend['fetchLivePortfolioSnapshot']>>> {
  const deadline = Date.now() + timeoutMs;
  let lastSnapshot = await backend.fetchLivePortfolioSnapshot();
  while (Date.now() < deadline) {
    if (
      lastSnapshot.holdings.some(
        (h) => !h.isCash && h.symbol.toUpperCase() === expectedSymbol.toUpperCase() && h.quantity > 0,
      )
    ) {
      return lastSnapshot;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    lastSnapshot = await backend.fetchLivePortfolioSnapshot();
  }
  return lastSnapshot;
}

describe('Real Upstream Wealthfolio Rust + SQLite Engine & Portfolio Companion', () => {
  let tempUserDataDir: string;
  let backend: WealthfolioBackend | undefined;
  let readyPort: number;
  let dbPath: string;
  let initialPid: number;
  let createdAccountId: string;

  beforeAll(async () => {
    tempUserDataDir = await mkdtemp(path.join(os.tmpdir(), 'wealthfolio-nimi-test-'));
    backend = new WealthfolioBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      rendererOrigin: 'https://wealthfolio.invalid',
      injectNimiOverlay: true,
    });
    const state = await backend.waitForReady();
    readyPort = state.port;
    dbPath = state.dbPath;
    initialPid = backend.getPid() ?? 0;
  });

  afterAll(async () => {
    const pidBeforeStop = backend?.getPid() ?? 0;
    if (backend) {
      await backend.stopAndWait();
      backend = undefined;
    }
    if (pidBeforeStop > 0) {
      expect(isPidAlive(pidBeforeStop)).toBe(false);
    }
    if (tempUserDataDir) {
      await rm(tempUserDataDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('starts real wealthfolio-server.exe, passes health/ready endpoints, and serves real React frontend with Nimi overlay', async () => {
    expect(initialPid).toBeGreaterThan(0);
    expect(isPidAlive(initialPid)).toBe(true);
    expect(existsSync(dbPath)).toBe(true);

    const healthz = await fetch(`http://127.0.0.1:${readyPort}/api/v1/healthz`);
    expect(healthz.status).toBe(200);
    expect(await healthz.text()).toBe('ok');

    const readyz = await fetch(`http://127.0.0.1:${readyPort}/api/v1/readyz`);
    expect(readyz.status).toBe(200);
    expect(await readyz.text()).toBe('ok');

    // Verify proxied main frontend HTML returns 200 OK with real Wealthfolio shell + Nimi overlay injection
    const req = new Request('https://wealthfolio.invalid/', {
      method: 'GET',
      headers: { Accept: 'text/html' },
    });
    const htmlResp = await backend!.proxyRequest('/', '', req, 'https://wealthfolio.invalid');
    expect(htmlResp.status).toBe(200);
    const html = await htmlResp.text();
    expect(html).toContain('<title>Wealthfolio</title>');
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('/_nimi/nimi-overlay.css');
    expect(html).toContain('/_nimi/nimi-overlay.js');

    // Verify addon-sandbox.html is NOT injected so network-free sandbox CSP remains intact
    const sandboxReq = new Request('https://wealthfolio.invalid/addon-sandbox.html', {
      method: 'GET',
      headers: { Accept: 'text/html' },
    });
    const sandboxResp = await backend!.proxyRequest(
      '/addon-sandbox.html',
      '',
      sandboxReq,
      'https://wealthfolio.invalid',
    );
    expect(sandboxResp.status).toBe(200);
    const sandboxHtml = await sandboxResp.text();
    expect(sandboxHtml).not.toContain('/_nimi/nimi-overlay.js');

    // Verify database encryption status truthfully reports plain SQLite (enabled=false, supported=false)
    const encStatus = await backend!.apiJson<{ enabled: boolean; supported: boolean }>(
      '/api/v1/utilities/database/encryption',
    );
    expect(encStatus.enabled).toBe(false);
    expect(encStatus.supported).toBe(false);
  });

  it('creates real account, manual asset, activities & holding via Rust API, persists across full server restart with verified PID teardown, and serves PortfolioCompanion', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);

    // 0. Configure base currency USD on the fresh database (same step as onboarding)
    const configuredSettings = await backend!.apiJson<{ baseCurrency: string; onboardingCompleted: boolean }>(
      '/api/v1/settings',
      {
        method: 'PUT',
        body: {
          baseCurrency: 'USD',
          onboardingCompleted: true,
        },
      },
    );
    expect(configuredSettings.baseCurrency).toBe('USD');

    // 1. Create a real investment account via POST /api/v1/accounts
    const createdAccount = await backend!.apiJson<{
      id: string;
      name: string;
      accountType: string;
      currency: string;
    }>('/api/v1/accounts', {
      method: 'POST',
      body: {
        name: 'Vanguard Taxable Brokerage',
        accountType: 'SECURITIES',
        group: 'Investments',
        currency: 'USD',
        isDefault: true,
        isActive: true,
        isArchived: false,
        trackingMode: 'TRANSACTIONS',
      },
    });
    expect(createdAccount.id).toBeTruthy();
    expect(createdAccount.name).toBe('Vanguard Taxable Brokerage');
    createdAccountId = createdAccount.id;

    // 2. Create a real manual-priced ETF asset via POST /api/v1/assets (so valuation works 100% offline deterministically)
    const createdAsset = await backend!.apiJson<{
      id: string;
      displayCode?: string;
      instrumentSymbol?: string;
      name: string | null;
    }>('/api/v1/assets', {
      method: 'POST',
      body: {
        kind: 'INVESTMENT',
        name: 'Vanguard Total Stock Market ETF',
        displayCode: 'VTI',
        isActive: true,
        quoteMode: 'MANUAL',
        quoteCcy: 'USD',
        instrumentType: 'EQUITY',
        instrumentTypeLabel: 'ETF',
        instrumentSymbol: 'VTI',
      },
    });
    expect(createdAsset.id).toBeTruthy();

    // 3. Create real DEPOSIT, BUY, and DIVIDEND activities via POST /api/v1/activities
    const depositAct = await backend!.apiJson<{ id: string; activityType: string }>(
      '/api/v1/activities',
      {
        method: 'POST',
        body: {
          accountId: createdAccountId,
          activityType: 'DEPOSIT',
          activityDate: `${todayIso}T09:00:00Z`,
          amount: '10000',
          currency: 'USD',
          comment: 'Initial brokerage funding',
        },
      },
    );
    expect(depositAct.id).toBeTruthy();

    const buyAct = await backend!.apiJson<{ id: string; activityType: string }>(
      '/api/v1/activities',
      {
        method: 'POST',
        body: {
          accountId: createdAccountId,
          asset: { id: createdAsset.id },
          activityType: 'BUY',
          activityDate: `${todayIso}T10:00:00Z`,
          quantity: '20',
          unitPrice: '250',
          fee: '0',
          currency: 'USD',
          comment: 'Core US equity allocation',
        },
      },
    );
    expect(buyAct.id).toBeTruthy();

    const divAct = await backend!.apiJson<{ id: string; activityType: string }>(
      '/api/v1/activities',
      {
        method: 'POST',
        body: {
          accountId: createdAccountId,
          asset: { id: createdAsset.id },
          activityType: 'DIVIDEND',
          activityDate: `${todayIso}T12:00:00Z`,
          amount: '42.50',
          currency: 'USD',
          comment: 'Quarterly VTI distribution',
        },
      },
    );
    expect(divAct.id).toBeTruthy();

    // 4. Record a manual market quote ($290/share) via PUT /api/v1/market-data/quotes/{symbol}
    const quoteResp = await backend!.apiRequest(
      `/api/v1/market-data/quotes/${encodeURIComponent(createdAsset.id)}`,
      '',
      {
        method: 'PUT',
        body: {
          id: `${todayIso}_${createdAsset.id}`,
          assetId: createdAsset.id,
          timestamp: `${todayIso}T16:00:00Z`,
          open: '285.00',
          high: '290.00',
          low: '284.00',
          close: '290.00',
          adjclose: '290.00',
          volume: '0',
          currency: 'USD',
          dataSource: 'MANUAL',
          createdAt: `${todayIso}T16:00:00Z`,
          notes: 'Manual test quote',
        },
      },
    );
    expect(quoteResp.status).toBeLessThan(300);

    // 5. Wait for the Rust portfolio engine's domain-event worker to project live holdings
    const liveBeforeRestart = await waitForHoldingsToReflect(backend!, 'VTI');
    expect(liveBeforeRestart.accountCount).toBe(1);
    expect(liveBeforeRestart.activityCount).toBeGreaterThanOrEqual(3);
    const vtiBefore = liveBeforeRestart.holdings.find((h) => !h.isCash && h.symbol === 'VTI');
    expect(vtiBefore).toBeDefined();
    expect(vtiBefore?.quantity).toBe(20);
    expect(vtiBefore?.marketValue).toBeGreaterThanOrEqual(5000);
    expect(liveBeforeRestart.totalCash).toBeCloseTo(5042.5, 0);
    expect(liveBeforeRestart.netWorth).toBeCloseTo(5042.5 + (vtiBefore?.marketValue ?? 0), 0);
    const persistedMarketValue = vtiBefore?.marketValue ?? 0;
    const persistedNetWorth = liveBeforeRestart.netWorth;

    // 6. Stop wealthfolio-server.exe cleanly and verify its PID actually exited!
    const oldPid = backend!.getPid() ?? 0;
    expect(oldPid).toBeGreaterThan(0);
    await backend!.stopAndWait();
    expect(isPidAlive(oldPid)).toBe(false);

    // 7. Start a brand-new wealthfolio-server.exe against the EXACT same SQLite DB
    backend = new WealthfolioBackend({
      appRoot,
      userDataDir: tempUserDataDir,
      packaged: false,
      rendererOrigin: 'https://wealthfolio.invalid',
      injectNimiOverlay: true,
    });
    const restarted = await backend.waitForReady();
    const newPid = backend.getPid() ?? 0;
    expect(newPid).toBeGreaterThan(0);
    expect(newPid).not.toBe(oldPid);
    expect(restarted.dbPath).toBe(dbPath);

    // 8. Verify account, activities, and VTI holding persisted on disk across full restart!
    const accountsAfter = await backend.apiJson<Array<{ id: string; name: string }>>('/api/v1/accounts');
    expect(accountsAfter.some((a) => a.id === createdAccountId && a.name === 'Vanguard Taxable Brokerage')).toBe(true);

    const liveAfterRestart = await waitForHoldingsToReflect(backend, 'VTI');
    expect(liveAfterRestart.accountCount).toBe(1);
    expect(liveAfterRestart.holdingCount).toBe(1);
    expect(liveAfterRestart.activityCount).toBeGreaterThanOrEqual(3);
    const vtiAfter = liveAfterRestart.holdings.find((h) => !h.isCash && h.symbol === 'VTI');
    expect(vtiAfter).toBeDefined();
    expect(vtiAfter?.quantity).toBe(20);
    expect(vtiAfter?.marketValue).toBeCloseTo(persistedMarketValue, 0);
    expect(liveAfterRestart.netWorth).toBeCloseTo(persistedNetWorth, 0);

    // 9. Exercise PortfolioCompanion (integration.provide) directly against the restarted live SQLite backend
    const mockIntegration: PortfolioIntegrationClient = {
      registerProvider: vi.fn(),
      pollProvider: vi.fn(),
      completeProvider: vi.fn(),
      unregisterProvider: vi.fn(),
    };
    const companion = new PortfolioCompanion(mockIntegration, backend);
    const signal = new AbortController().signal;

    const summary = (await companion.executeOperation(WEALTHFOLIO_GET_SUMMARY_OP, '{}', signal)) as {
      baseCurrency: string;
      netWorth: number;
      totalMarketValue: number;
      totalCash: number;
      accountCount: number;
      holdingCount: number;
      activityCount: number;
      accounts: Array<{ id: string; name: string }>;
    };
    expect(summary.baseCurrency).toBe('USD');
    expect(summary.accountCount).toBe(1);
    expect(summary.holdingCount).toBe(1);
    expect(summary.activityCount).toBeGreaterThanOrEqual(3);
    expect(summary.totalMarketValue).toBeCloseTo(persistedMarketValue, 0);
    expect(summary.netWorth).toBeCloseTo(persistedNetWorth, 0);
    expect(summary.accounts[0]?.name).toBe('Vanguard Taxable Brokerage');

    const listedVti = (await companion.executeOperation(
      WEALTHFOLIO_LIST_HOLDINGS_OP,
      JSON.stringify({ symbol: 'vti' }),
      signal,
    )) as {
      totalCount: number;
      totalMarketValue: number;
      holdings: Array<{ symbol: string; quantity: number; marketValue: number }>;
    };
    expect(listedVti.totalCount).toBe(1);
    expect(listedVti.holdings[0]?.symbol).toBe('VTI');
    expect(listedVti.holdings[0]?.quantity).toBe(20);
    expect(listedVti.totalMarketValue).toBeCloseTo(persistedMarketValue, 0);

    const listedWithCash = (await companion.executeOperation(
      WEALTHFOLIO_LIST_HOLDINGS_OP,
      JSON.stringify({ includeCash: true }),
      signal,
    )) as { totalCount: number; holdings: Array<{ isCash: boolean }> };
    expect(listedWithCash.holdings.some((h) => h.isCash)).toBe(true);

    // 10. Strict fail-closed validation on PortfolioCompanion inputs & unknown ops
    await expect(
      companion.executeOperation(WEALTHFOLIO_GET_SUMMARY_OP, JSON.stringify({ extra: true }), signal),
    ).rejects.toThrow('WEALTHFOLIO_INVALID_INPUT');
    await expect(
      companion.executeOperation(WEALTHFOLIO_LIST_HOLDINGS_OP, JSON.stringify({ includeCash: 'yes' }), signal),
    ).rejects.toThrow('WEALTHFOLIO_INVALID_INPUT');
    await expect(
      companion.executeOperation(WEALTHFOLIO_LIST_HOLDINGS_OP, 'not-json', signal),
    ).rejects.toThrow('WEALTHFOLIO_INVALID_INPUT');
    await expect(
      companion.executeOperation('portfolio.delete_all', '{}', signal),
    ).rejects.toThrow('WEALTHFOLIO_UNSUPPORTED_OPERATION');
  });

  it('registers io.github.nimiplatform.wealthfolio.portfolio.v1 with retryPolicy none, serves live poll calls, rejects target mismatch, and unregisters cleanly', async () => {
    const registerProvider = vi.fn().mockResolvedValue({ targetRef: 'target:wf-portfolio-1' });
    const unregisterProvider = vi.fn().mockResolvedValue({});
    const completedCalls: Array<{ callId: string; resultJson: string; errorCode: string }> = [];
    let resolveAllCompleted!: () => void;
    const allDone = new Promise<void>((resolve) => {
      resolveAllCompleted = resolve;
    });

    const completeProvider = vi.fn().mockImplementation(async (arg: { callId: string; resultJson: string; errorCode: string }) => {
      completedCalls.push(arg);
      if (completedCalls.length >= 2) {
        resolveAllCompleted();
      }
      return {};
    });

    let pollCount = 0;
    const integration: PortfolioIntegrationClient = {
      registerProvider,
      unregisterProvider,
      completeProvider,
      pollProvider: vi.fn().mockImplementation(async () => {
        pollCount += 1;
        if (pollCount === 1) {
          return {
            calls: [
              {
                callId: 'call-summary-1',
                targetRef: 'target:wf-portfolio-1',
                consumerRef: 'consumer:finance-coach',
                operation: WEALTHFOLIO_GET_SUMMARY_OP,
                inputJson: '{}',
              },
              {
                callId: 'call-mismatch-1',
                targetRef: 'target:wrong-target',
                consumerRef: 'consumer:finance-coach',
                operation: WEALTHFOLIO_LIST_HOLDINGS_OP,
                inputJson: '{}',
              },
            ],
            canceledCallIds: [],
          };
        }
        await allDone;
        companion.stop();
        return { calls: [], canceledCallIds: [] };
      }),
    };

    const companion = new PortfolioCompanion(integration, backend!);
    await companion.serve();

    expect(registerProvider).toHaveBeenCalledTimes(1);
    const regArg = registerProvider.mock.calls[0]?.[0];
    expect(regArg.integrationId).toBe(WEALTHFOLIO_PORTFOLIO_INTEGRATION_ID);
    expect(
      WEALTHFOLIO_PORTFOLIO_OPERATIONS.every(
        (op) => op.effect === 'read' && op.retryPolicy === 'none' && op.supportsCancel === false,
      ),
    ).toBe(true);

    const summaryCall = completedCalls.find((c) => c.callId === 'call-summary-1');
    expect(summaryCall?.errorCode).toBe('');
    const parsedSummary = JSON.parse(summaryCall?.resultJson || '{}') as {
      holdingCount?: number;
      netWorth?: number;
    };
    expect(parsedSummary.holdingCount).toBe(1);
    expect(parsedSummary.netWorth).toBeGreaterThanOrEqual(10042.5);

    const mismatchCall = completedCalls.find((c) => c.callId === 'call-mismatch-1');
    expect(mismatchCall?.errorCode).toBe('WEALTHFOLIO_TARGET_MISMATCH');

    expect(unregisterProvider).toHaveBeenCalledWith({ targetRef: 'target:wf-portfolio-1' });
  });
});
