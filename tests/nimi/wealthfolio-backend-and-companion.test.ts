import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  buildWealthfolioCorsOrigins,
  buildWealthfolioServerEnv,
  handlePortfolioSnapshotEndpoint,
  NIMI_HOST_KEY_HEADER,
  WealthfolioApiError,
  WealthfolioBackend,
  type WealthfolioSessionContext,
} from '../../src-electron/backend.js';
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

function extractSetCookiePair(headers: Headers, cookieName: string): string | undefined {
  const values = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of values) {
    const first = raw.split(';')[0]?.trim();
    if (!first) continue;
    if (first.startsWith(`${cookieName}=`)) {
      return first;
    }
  }
  return undefined;
}

async function openRendererProfileSession(
  backend: WealthfolioBackend,
  existingCookie?: string,
): Promise<{
  readonly cookieHeader: string;
  readonly profileId: string;
  readonly scopeId: string;
}> {
  const req = new Request('https://wealthfolio.invalid/api/v1/profiles/get_profile_state', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Origin: 'https://wealthfolio.invalid',
    },
    body: '{}',
  });
  const resp = await backend.proxyRequest(
    '/api/v1/profiles/get_profile_state',
    '',
    req,
    'https://wealthfolio.invalid',
    existingCookie,
  );
  expect(resp.status).toBe(200);
  const cookieHeader = existingCookie || extractSetCookiePair(resp.headers, 'wf_browser');
  expect(cookieHeader).toBeTruthy();
  const payload = (await resp.json()) as {
    profiles?: Array<{ id: string }>;
    session?: { profileId?: string; scopeId?: string } | null;
  };
  const profileId = payload.session?.profileId || payload.profiles?.[0]?.id || '';
  const scopeId = payload.session?.scopeId || '';
  expect(profileId).toBeTruthy();
  expect(scopeId).toBeTruthy();
  return {
    cookieHeader: cookieHeader!,
    profileId,
    scopeId,
  };
}

async function waitForHoldingsToReflect(
  backend: WealthfolioBackend,
  session: WealthfolioSessionContext,
  expectedSymbol: string,
  expectedCash: number,
  timeoutMs = 15_000,
): Promise<Awaited<ReturnType<WealthfolioBackend['fetchLivePortfolioSnapshot']>>> {
  const deadline = Date.now() + timeoutMs;
  let lastSnapshot = await backend.fetchLivePortfolioSnapshot(undefined, session);
  while (Date.now() < deadline) {
    // The worker can publish holdings before the matching cash balance.
    if (
      lastSnapshot.activityCount >= 3 &&
      Math.abs(lastSnapshot.totalCash - expectedCash) < 0.5 &&
      lastSnapshot.holdings.some(
        (h) => !h.isCash && h.symbol.toUpperCase() === expectedSymbol.toUpperCase() && h.quantity > 0,
      )
    ) {
      return lastSnapshot;
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
    lastSnapshot = await backend.fetchLivePortfolioSnapshot(undefined, session);
  }
  return lastSnapshot;
}

describe('Real Upstream Wealthfolio Rust + SQLite Engine, Host Security & Portfolio Companion', () => {
  let tempUserDataDir: string;
  let backend: WealthfolioBackend | undefined;
  let readyPort: number;
  let dbPath: string;
  let initialPid: number;
  let createdAccountId: string;
  let rendererSession: { cookieHeader: string; profileId: string; scopeId: string };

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

  it('rejects unauthenticated direct loopback requests with 403 and no ACAO while authenticated Electron proxy works', async () => {
    expect(initialPid).toBeGreaterThan(0);
    expect(isPidAlive(initialPid)).toBe(true);
    expect(existsSync(dbPath)).toBe(true);

    // 1. Direct loopback requests WITHOUT x-nimi-host-key MUST return 403 Forbidden
    const unauthAccounts = await fetch(`http://127.0.0.1:${readyPort}/api/v1/accounts`);
    expect(unauthAccounts.status).toBe(403);
    expect(unauthAccounts.headers.get('access-control-allow-origin')).toBeNull();

    const unauthHoldings = await fetch(`http://127.0.0.1:${readyPort}/api/v1/holdings/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filter: { type: 'all' }, includeClosed: false }),
    });
    expect(unauthHoldings.status).toBe(403);
    expect(unauthHoldings.headers.get('access-control-allow-origin')).toBeNull();

    const unauthCreateProfile = await fetch(`http://127.0.0.1:${readyPort}/api/v1/profiles/create_profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Rogue Profile', avatarId: 'default' }),
    });
    expect(unauthCreateProfile.status).toBe(403);
    expect(unauthCreateProfile.headers.get('access-control-allow-origin')).toBeNull();

    const wrongKeyAccounts = await fetch(`http://127.0.0.1:${readyPort}/api/v1/accounts`, {
      headers: { [NIMI_HOST_KEY_HEADER]: '0000000000000000000000000000000000000000000000000000000000000000' },
    });
    expect(wrongKeyAccounts.status).toBe(403);

    const unauthRoot = await fetch(`http://127.0.0.1:${readyPort}/`);
    expect(unauthRoot.status).toBe(403);
    expect(unauthRoot.headers.get('access-control-allow-origin')).toBeNull();

    // 2. Authenticated Electron main requests pass healthz/readyz
    const healthz = await backend!.apiRequest('/api/v1/healthz');
    expect(healthz.status).toBe(200);
    expect(await healthz.text()).toBe('ok');

    const readyz = await backend!.apiRequest('/api/v1/readyz');
    expect(readyz.status).toBe(200);
    expect(await readyz.text()).toBe('ok');

    // 3. Proxied main frontend HTML strips any client-supplied host key, injects real host key,
    // returns 200 OK with Nimi overlay, and NEVER emits wildcard ACAO: *
    const req = new Request('https://wealthfolio.invalid/', {
      method: 'GET',
      headers: {
        Accept: 'text/html',
        [NIMI_HOST_KEY_HEADER]: 'client-spoofed-host-key-should-be-stripped',
      },
    });
    const htmlResp = await backend!.proxyRequest('/', '', req, 'https://wealthfolio.invalid');
    expect(htmlResp.status).toBe(200);
    expect(htmlResp.headers.get('access-control-allow-origin')).toBeNull();
    const html = await htmlResp.text();
    expect(html).toContain('<title>Wealthfolio</title>');
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('/_nimi/nimi-overlay.css');
    expect(html).toContain('/_nimi/nimi-overlay.js');

    // 4. Verify addon-sandbox.html is NOT injected so network-free sandbox CSP remains intact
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
    expect(sandboxResp.headers.get('access-control-allow-origin')).toBeNull();
    const sandboxHtml = await sandboxResp.text();
    expect(sandboxHtml).not.toContain('/_nimi/nimi-overlay.js');

    // 5. Establish the real renderer browser profile session (wf_browser cookie + scopeId)
    rendererSession = await openRendererProfileSession(backend!);

    // Verify database encryption status truthfully reports plain SQLite (enabled=false, supported=false)
    const encStatus = await backend!.apiJson<{ enabled: boolean; supported: boolean }>(
      '/api/v1/utilities/database/encryption',
      { session: rendererSession },
    );
    expect(encStatus.enabled).toBe(false);
    expect(encStatus.supported).toBe(false);
  });

  it('excludes dev origin http://127.0.0.1:4462 in packaged: true mode and rejects requests from it with 403 and no ACAO', async () => {
    const packagedOrigins = buildWealthfolioCorsOrigins({
      packaged: true,
      port: 49999,
      rendererOrigin: 'https://wealthfolio.invalid',
    });
    expect(packagedOrigins).toEqual([
      'https://wealthfolio.invalid',
      'http://127.0.0.1:49999',
    ]);
    expect(packagedOrigins).not.toContain('http://127.0.0.1:4462');

    const devOrigins = buildWealthfolioCorsOrigins({
      packaged: false,
      port: 49999,
      rendererOrigin: 'https://wealthfolio.invalid',
    });
    expect(devOrigins).toContain('http://127.0.0.1:4462');

    const env = buildWealthfolioServerEnv({
      port: 49999,
      dbPath: '/tmp/wealthfolio.db',
      frontendDir: '/tmp/frontend',
      secretKeyPath: '/tmp/secret.key',
      addonsDir: '/tmp/addons',
      logsDir: '/tmp/logs',
      corsOrigins: packagedOrigins,
      nimiHostKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    });
    expect(env.WF_CORS_ALLOW_ORIGINS).toBe('https://wealthfolio.invalid,http://127.0.0.1:49999');
    expect(env.WF_CORS_ALLOW_ORIGINS).not.toContain('http://127.0.0.1:4462');
    expect(env.WF_NIMI_HOST_KEY).toHaveLength(64);

    // Boot a live wealthfolio-server instance in packaged: true mode to verify end-to-end HTTP enforcement
    const packagedDir = await mkdtemp(path.join(os.tmpdir(), 'wealthfolio-nimi-packaged-'));
    const exeName = process.platform === 'win32' ? 'wealthfolio-server.exe' : 'wealthfolio-server';
    const packagedBackend = new WealthfolioBackend({
      appRoot,
      userDataDir: packagedDir,
      packaged: true,
      binaryPath: path.join(appRoot, 'dist-electron', 'bin', exeName),
      frontendDir: path.join(appRoot, 'dist-electron', 'frontend'),
      rendererOrigin: 'https://wealthfolio.invalid',
      injectNimiOverlay: true,
    });
    try {
      const state = await packagedBackend.waitForReady();
      expect(packagedBackend.getCorsOrigins()).toEqual([
        'https://wealthfolio.invalid',
        `http://127.0.0.1:${state.port}`,
      ]);
      expect(packagedBackend.getCorsOrigins()).not.toContain('http://127.0.0.1:4462');

      // Direct unauthenticated request with Origin: http://127.0.0.1:4462 returns 403 and no ACAO
      const directDevOrigin = await fetch(`http://127.0.0.1:${state.port}/api/v1/accounts`, {
        headers: { Origin: 'http://127.0.0.1:4462' },
      });
      expect(directDevOrigin.status).toBe(403);
      expect(directDevOrigin.headers.get('access-control-allow-origin')).toBeNull();

      // Even with the real host key injected, Origin: http://127.0.0.1:4462 fails 403 with no ACAO
      const authedDevOrigin = await packagedBackend.apiRequest('/api/v1/accounts', '', {
        headers: { Origin: 'http://127.0.0.1:4462' },
      });
      expect(authedDevOrigin.status).toBe(403);
      expect(authedDevOrigin.headers.get('access-control-allow-origin')).toBeNull();

      // Allowed production origin succeeds through authenticated proxy
      const allowedSession = await openRendererProfileSession(packagedBackend);
      const allowedResp = await packagedBackend.apiRequest('/api/v1/accounts', '', {
        session: allowedSession,
        headers: { Origin: 'https://wealthfolio.invalid' },
      });
      expect(allowedResp.status).toBe(200);
      expect(allowedResp.headers.get('access-control-allow-origin')).toBe('https://wealthfolio.invalid');
    } finally {
      await packagedBackend.stopAndWait();
      await rm(packagedDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('creates real portfolio data, enforces 423 fail-closed on profile lock for snapshot & PortfolioCompanion until unlocked, and persists across restart', async () => {
    const todayIso = new Date().toISOString().slice(0, 10);

    // 0. Configure base currency USD on the fresh database (same step as onboarding)
    const configuredSettings = await backend!.apiJson<{ baseCurrency: string; onboardingCompleted: boolean }>(
      '/api/v1/settings',
      {
        method: 'PUT',
        session: rendererSession,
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
      session: rendererSession,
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
      session: rendererSession,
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
        session: rendererSession,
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
        session: rendererSession,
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
        session: rendererSession,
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
        session: rendererSession,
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
    const liveBeforeRestart = await waitForHoldingsToReflect(backend!, rendererSession, 'VTI', 5042.5);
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

    // 6. Verify /_nimi/api/portfolio/snapshot and PortfolioCompanion work while unlocked,
    // fail closed (423) immediately when the renderer locks the profile, and recover on unlock!
    const snapshotWhileUnlocked = await handlePortfolioSnapshotEndpoint(
      new Request('https://wealthfolio.invalid/_nimi/api/portfolio/snapshot', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      }),
      {
        backend,
        rendererOrigin: 'https://wealthfolio.invalid',
        cookieHeader: rendererSession.cookieHeader,
      },
    );
    expect(snapshotWhileUnlocked.status).toBe(200);
    const unlockedJson = (await snapshotWhileUnlocked.json()) as {
      holdingCount: number;
      netWorth: number;
    };
    expect(unlockedJson.holdingCount).toBe(1);
    expect(unlockedJson.netWorth).toBeCloseTo(persistedNetWorth, 0);

    const mockIntegration: PortfolioIntegrationClient = {
      registerProvider: vi.fn(),
      pollProvider: vi.fn(),
      completeProvider: vi.fn(),
      unregisterProvider: vi.fn(),
    };
    const lockTestCompanion = new PortfolioCompanion(
      mockIntegration,
      backend!,
      async () => ({ cookieHeader: rendererSession.cookieHeader }),
    );
    const signal = new AbortController().signal;

    // Lock the profile using the renderer's wf_browser cookie (exact UI lock flow)
    const lockResp = await backend!.proxyRequest(
      '/api/v1/profiles/lock_profile',
      '',
      new Request('https://wealthfolio.invalid/api/v1/profiles/lock_profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wealthfolio.invalid',
        },
        body: '{}',
      }),
      'https://wealthfolio.invalid',
      rendererSession.cookieHeader,
    );
    expect(lockResp.status).toBe(200);

    // /_nimi/api/portfolio/snapshot MUST fail closed with 423 (both with and without old scope header)
    const lockedSnapshotNoScope = await handlePortfolioSnapshotEndpoint(
      new Request('https://wealthfolio.invalid/_nimi/api/portfolio/snapshot', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      }),
      {
        backend,
        rendererOrigin: 'https://wealthfolio.invalid',
        cookieHeader: rendererSession.cookieHeader,
      },
    );
    expect(lockedSnapshotNoScope.status).toBe(423);
    const lockedBody = (await lockedSnapshotNoScope.json()) as { code?: string };
    expect(lockedBody.code).toBe('WEALTHFOLIO_PROFILE_LOCKED');

    const lockedSnapshotStaleScope = await handlePortfolioSnapshotEndpoint(
      new Request('https://wealthfolio.invalid/_nimi/api/portfolio/snapshot', {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'x-wf-profile-scope': rendererSession.scopeId,
        },
      }),
      {
        backend,
        rendererOrigin: 'https://wealthfolio.invalid',
        cookieHeader: rendererSession.cookieHeader,
      },
    );
    expect(lockedSnapshotStaleScope.status).toBe(423);

    // Missing cookie MUST also fail closed with 423
    const missingCookieSnapshot = await handlePortfolioSnapshotEndpoint(
      new Request('https://wealthfolio.invalid/_nimi/api/portfolio/snapshot', {
        method: 'GET',
      }),
      {
        backend,
        rendererOrigin: 'https://wealthfolio.invalid',
        cookieHeader: undefined,
      },
    );
    expect(missingCookieSnapshot.status).toBe(423);

    // PortfolioCompanion MUST fail closed with 423 WealthfolioApiError while profile is locked
    await expect(
      lockTestCompanion.executeOperation(WEALTHFOLIO_GET_SUMMARY_OP, '{}', signal),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof WealthfolioApiError
        && err.status === 423
        && err.code === 'WEALTHFOLIO_PROFILE_LOCKED',
    );
    await expect(
      lockTestCompanion.executeOperation(WEALTHFOLIO_LIST_HOLDINGS_OP, '{}', signal),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof WealthfolioApiError
        && err.status === 423
        && err.code === 'WEALTHFOLIO_PROFILE_LOCKED',
    );

    // Also verify PortfolioCompanion.serve() reports WEALTHFOLIO_PROFILE_LOCKED over provider completion
    const lockedCompletions: Array<{ callId: string; resultJson: string; errorCode: string }> = [];
    let resolveLockedDone!: () => void;
    const lockedDone = new Promise<void>((resolve) => {
      resolveLockedDone = resolve;
    });
    let lockedPollCount = 0;
    const lockedServeIntegration: PortfolioIntegrationClient = {
      registerProvider: vi.fn().mockResolvedValue({ targetRef: 'target:wf-locked' }),
      unregisterProvider: vi.fn().mockResolvedValue({}),
      completeProvider: vi.fn().mockImplementation(async (arg) => {
        lockedCompletions.push(arg);
        resolveLockedDone();
        return {};
      }),
      pollProvider: vi.fn().mockImplementation(async () => {
        lockedPollCount += 1;
        if (lockedPollCount === 1) {
          return {
            calls: [
              {
                callId: 'call-while-locked',
                targetRef: 'target:wf-locked',
                consumerRef: 'consumer:finance-coach',
                operation: WEALTHFOLIO_GET_SUMMARY_OP,
                inputJson: '{}',
              },
            ],
            canceledCallIds: [],
          };
        }
        await lockedDone;
        lockedServeCompanion.stop();
        return { calls: [], canceledCallIds: [] };
      }),
    };
    const lockedServeCompanion = new PortfolioCompanion(
      lockedServeIntegration,
      backend!,
      async () => ({ cookieHeader: rendererSession.cookieHeader }),
    );
    await lockedServeCompanion.serve();
    expect(lockedCompletions).toEqual([
      {
        callId: 'call-while-locked',
        resultJson: '',
        errorCode: 'WEALTHFOLIO_PROFILE_LOCKED',
      },
    ]);

    // Unlock the profile using the renderer's wf_browser cookie -> access immediately resumes
    const unlockResp = await backend!.proxyRequest(
      '/api/v1/profiles/unlock_profile',
      '',
      new Request('https://wealthfolio.invalid/api/v1/profiles/unlock_profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://wealthfolio.invalid',
        },
        body: JSON.stringify({ profileId: rendererSession.profileId }),
      }),
      'https://wealthfolio.invalid',
      rendererSession.cookieHeader,
    );
    expect(unlockResp.status).toBe(200);
    const unlockedSessionPayload = (await unlockResp.json()) as { scopeId: string };
    expect(unlockedSessionPayload.scopeId).toBeTruthy();
    rendererSession = {
      ...rendererSession,
      scopeId: unlockedSessionPayload.scopeId,
    };

    const snapshotAfterUnlock = await handlePortfolioSnapshotEndpoint(
      new Request('https://wealthfolio.invalid/_nimi/api/portfolio/snapshot', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      }),
      {
        backend,
        rendererOrigin: 'https://wealthfolio.invalid',
        cookieHeader: rendererSession.cookieHeader,
      },
    );
    expect(snapshotAfterUnlock.status).toBe(200);

    const summaryAfterUnlock = (await lockTestCompanion.executeOperation(
      WEALTHFOLIO_GET_SUMMARY_OP,
      '{}',
      signal,
    )) as { holdingCount: number; netWorth: number };
    expect(summaryAfterUnlock.holdingCount).toBe(1);
    expect(summaryAfterUnlock.netWorth).toBeCloseTo(persistedNetWorth, 0);

    // 7. Stop wealthfolio-server.exe cleanly and verify its PID actually exited!
    const oldPid = backend!.getPid() ?? 0;
    expect(oldPid).toBeGreaterThan(0);
    await backend!.stopAndWait();
    expect(isPidAlive(oldPid)).toBe(false);

    // 8. Start a brand-new wealthfolio-server.exe against the EXACT same SQLite DB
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

    // Re-open the renderer session on the newly started server
    rendererSession = await openRendererProfileSession(backend);

    // 9. Verify account, activities, and VTI holding persisted on disk across full restart!
    const accountsAfter = await backend.apiJson<Array<{ id: string; name: string }>>(
      '/api/v1/accounts',
      { session: rendererSession },
    );
    expect(accountsAfter.some((a) => a.id === createdAccountId && a.name === 'Vanguard Taxable Brokerage')).toBe(true);

    const liveAfterRestart = await waitForHoldingsToReflect(backend, rendererSession, 'VTI', 5042.5);
    expect(liveAfterRestart.accountCount).toBe(1);
    expect(liveAfterRestart.holdingCount).toBe(1);
    expect(liveAfterRestart.activityCount).toBeGreaterThanOrEqual(3);
    const vtiAfter = liveAfterRestart.holdings.find((h) => !h.isCash && h.symbol === 'VTI');
    expect(vtiAfter).toBeDefined();
    expect(vtiAfter?.quantity).toBe(20);
    expect(vtiAfter?.marketValue).toBeCloseTo(persistedMarketValue, 0);
    expect(liveAfterRestart.netWorth).toBeCloseTo(persistedNetWorth, 0);

    // 10. Exercise PortfolioCompanion (integration.provide) directly against the restarted live SQLite backend
    const companion = new PortfolioCompanion(
      mockIntegration,
      backend,
      async () => ({ cookieHeader: rendererSession.cookieHeader }),
    );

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

    // 11. Strict fail-closed validation on PortfolioCompanion inputs & unknown ops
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

    const companion = new PortfolioCompanion(
      integration,
      backend!,
      async () => ({ cookieHeader: rendererSession.cookieHeader }),
    );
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
