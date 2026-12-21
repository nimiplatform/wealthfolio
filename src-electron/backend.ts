import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

export const NIMI_HOST_KEY_HEADER = 'x-nimi-host-key';

export interface WealthfolioSessionContext {
  readonly cookieHeader?: string;
  readonly profileScope?: string;
}

export class WealthfolioApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'WealthfolioApiError';
  }
}

export interface WealthfolioBackendOptions {
  readonly appRoot: string;
  readonly userDataDir: string;
  readonly packaged: boolean;
  readonly binaryPath?: string;
  readonly frontendDir?: string;
  readonly rendererOrigin?: string;
  readonly injectNimiOverlay?: boolean;
  readonly startupTimeoutMs?: number;
}

export interface WealthfolioReadyState {
  readonly port: number;
  readonly baseUrl: string;
  readonly dataDir: string;
  readonly dbPath: string;
  readonly frontendDir: string;
  readonly version: string;
}

export interface WealthfolioAccountSnapshot {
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

export interface WealthfolioHoldingSnapshot {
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

export interface WealthfolioAllocationSnapshot {
  readonly assetClass: string;
  readonly value: number;
  readonly actualPct: number;
  readonly targetPct: number;
  readonly driftPct: number;
}

export interface WealthfolioActivitySnapshot {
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

export interface WealthfolioLiveSnapshot {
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
  readonly accounts: readonly WealthfolioAccountSnapshot[];
  readonly allocation: readonly WealthfolioAllocationSnapshot[];
  readonly holdings: readonly WealthfolioHoldingSnapshot[];
  readonly recentActivities: readonly WealthfolioActivitySnapshot[];
}

const FORWARDED_REQUEST_HEADERS = [
  'content-type',
  'accept',
  'accept-language',
  'authorization',
  'cookie',
  'origin',
  'sec-fetch-site',
  'x-wf-profile-scope',
  'x-requested-with',
  'x-csrf-token',
  'range',
  'if-none-match',
  'if-modified-since',
  'cache-control',
  'last-event-id',
] as const;

const NIMI_OVERLAY_STYLESHEET = '<link rel="stylesheet" href="/_nimi/nimi-overlay.css">';
const NIMI_OVERLAY_SCRIPT = '<script type="module" src="/_nimi/nimi-overlay.js"></script>';

export function isWealthfolioApiPath(pathname: string): boolean {
  return (
    pathname.startsWith('/api/')
    || pathname.startsWith('/_nimi/api/')
    || pathname === '/mcp'
    || pathname.startsWith('/mcp/')
  );
}

export function injectNimiOverlayIntoHtml(html: string): string {
  if (html.includes('/_nimi/nimi-overlay.js')) {
    return html;
  }
  let output = html;
  if (output.includes('</head>')) {
    output = output.replace('</head>', `${NIMI_OVERLAY_STYLESHEET}\n</head>`);
  } else {
    output = `${NIMI_OVERLAY_STYLESHEET}\n${output}`;
  }
  if (output.includes('</body>')) {
    output = output.replace('</body>', `${NIMI_OVERLAY_SCRIPT}\n</body>`);
  } else {
    output = `${output}\n${NIMI_OVERLAY_SCRIPT}`;
  }
  return output;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : fallback;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }
  return fallback;
}

function readMonetaryBase(value: unknown): number {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    if (obj.base !== undefined && obj.base !== null) {
      return toFiniteNumber(obj.base, 0);
    }
    if (obj.local !== undefined && obj.local !== null) {
      return toFiniteNumber(obj.local, 0);
    }
  }
  return toFiniteNumber(value, 0);
}

async function allocateLoopbackPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to allocate loopback port for wealthfolio-server.'));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function ensureSecretKeyFile(secretKeyPath: string): Promise<void> {
  if (existsSync(secretKeyPath)) {
    const existing = (await readFile(secretKeyPath, 'utf8')).trim();
    if (existing.length >= 32) {
      return;
    }
  }
  const key = randomBytes(32).toString('base64');
  await writeFile(secretKeyPath, `${key}\n`, { encoding: 'utf8', mode: 0o600 });
}

export function buildWealthfolioCorsOrigins(params: {
  readonly packaged: boolean;
  readonly port: number;
  readonly rendererOrigin?: string;
}): string[] {
  const rendererOrigin = params.rendererOrigin || 'https://wealthfolio.invalid';
  if (params.packaged) {
    return Array.from(
      new Set([
        rendererOrigin,
        `http://127.0.0.1:${params.port}`,
      ]),
    );
  }
  return Array.from(
    new Set([
      rendererOrigin,
      'https://wealthfolio.invalid',
      'http://127.0.0.1:4462',
      `http://127.0.0.1:${params.port}`,
    ]),
  );
}

function extractCookieValue(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      const value = part.slice(idx + 1).trim();
      return value || undefined;
    }
  }
  return undefined;
}

function createProfileLockedError(
  message = 'Wealthfolio profile is locked. Unlock your profile in Wealthfolio first.',
): WealthfolioApiError {
  return new WealthfolioApiError(423, message, 'WEALTHFOLIO_PROFILE_LOCKED');
}

export function buildWealthfolioServerEnv(
  params: {
    readonly port: number;
    readonly dbPath: string;
    readonly frontendDir: string;
    readonly secretKeyPath: string;
    readonly addonsDir: string;
    readonly logsDir: string;
    readonly corsOrigins: readonly string[];
    readonly nimiHostKey: string;
  },
  baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string | undefined> {
  const home = baseEnv.HOME || os.homedir();
  const userProfile = baseEnv.USERPROFILE || os.homedir();
  const localAppData = baseEnv.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const appData = baseEnv.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

  return {
    HOME: home,
    USERPROFILE: userProfile,
    LOCALAPPDATA: localAppData,
    APPDATA: appData,
    SYSTEMROOT: baseEnv.SYSTEMROOT,
    TEMP: baseEnv.TEMP || os.tmpdir(),
    TMP: baseEnv.TMP || os.tmpdir(),
    TMPDIR: baseEnv.TMPDIR || os.tmpdir(),
    PATH: baseEnv.PATH,
    TZ: baseEnv.TZ,
    RUST_LOG: baseEnv.RUST_LOG || 'wealthfolio_server=info,warn',
    WF_LISTEN_ADDR: `127.0.0.1:${params.port}`,
    WF_DB_PATH: params.dbPath,
    WF_STATIC_DIR: params.frontendDir,
    WF_SECRET_KEY_FILE: params.secretKeyPath,
    WF_ADDONS_DIR: params.addonsDir,
    WF_LOGS_DIR: params.logsDir,
    WF_CORS_ALLOW_ORIGINS: params.corsOrigins.join(','),
    WF_NIMI_HOST_KEY: params.nimiHostKey,
    WF_DB_REQUIRE_ENCRYPTION: 'false',
    WF_AUTH_REQUIRED: 'false',
    WF_MCP_ENABLED: 'false',
  };
}

async function waitForServerReady(
  baseUrl: string,
  hostKey: string,
  signal: AbortSignal,
  timeoutMs: number,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const readyUrl = `${baseUrl}/api/v1/readyz`;
  while (Date.now() < deadline) {
    signal.throwIfAborted();
    try {
      const resp = await fetch(readyUrl, {
        method: 'GET',
        headers: {
          [NIMI_HOST_KEY_HEADER]: hostKey,
        },
        signal: AbortSignal.any([signal, AbortSignal.timeout(1_500)]),
      });
      if (resp.status === 200) {
        return;
      }
    } catch {
      // Server is still binding or running SQLite migrations.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`wealthfolio-server did not become ready at ${readyUrl} within ${timeoutMs}ms.`);
}

export class WealthfolioBackend {
  private child?: ChildProcessWithoutNullStreams;
  private readonly lifetime = new AbortController();
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly secretKeyPath: string;
  private readonly addonsDir: string;
  private readonly logsDir: string;
  private readonly startupTimeoutMs: number;
  private readonly injectNimiOverlay: boolean;
  private readonly hostKey: string;
  private activeCorsOrigins: readonly string[] = [];
  private ready: Promise<WealthfolioReadyState>;
  private activeState?: WealthfolioReadyState;

  constructor(private readonly options: WealthfolioBackendOptions) {
    this.dataDir = path.join(options.userDataDir, 'wealthfolio-data');
    this.dbPath = path.join(this.dataDir, 'wealthfolio.db');
    this.secretKeyPath = path.join(this.dataDir, 'secret.key');
    this.addonsDir = path.join(this.dataDir, 'addons');
    this.logsDir = path.join(this.dataDir, 'logs');
    this.startupTimeoutMs = options.startupTimeoutMs ?? 30_000;
    this.injectNimiOverlay = options.injectNimiOverlay ?? true;
    this.hostKey = randomBytes(32).toString('hex');
    this.ready = this.start();
    this.ready.catch(() => this.stop());
  }

  resolveBinaryPath(): string {
    if (this.options.binaryPath && existsSync(this.options.binaryPath)) {
      return this.options.binaryPath;
    }
    const exeName = process.platform === 'win32' ? 'wealthfolio-server.exe' : 'wealthfolio-server';
    if (this.options.packaged) {
      const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      if (!resourcesPath) {
        throw new Error('Electron resourcesPath is unavailable in packaged mode.');
      }
      return path.join(resourcesPath, 'wealthfolio-backend', exeName);
    }
    return path.join(this.options.appRoot, 'dist-electron', 'bin', exeName);
  }

  resolveFrontendDir(): string {
    if (this.options.frontendDir && existsSync(this.options.frontendDir)) {
      return this.options.frontendDir;
    }
    if (this.options.packaged) {
      const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      if (!resourcesPath) {
        throw new Error('Electron resourcesPath is unavailable in packaged mode.');
      }
      return path.join(resourcesPath, 'wealthfolio-backend', 'frontend');
    }
    const staged = path.join(this.options.appRoot, 'dist-electron', 'frontend');
    if (existsSync(path.join(staged, 'index.html'))) {
      return staged;
    }
    return path.join(this.options.appRoot, 'dist');
  }

  getDataDir(): string {
    return this.dataDir;
  }

  getDbPath(): string {
    return this.dbPath;
  }

  getPid(): number | null {
    return this.child?.pid ?? null;
  }

  getCurrentState(): WealthfolioReadyState | null {
    return this.activeState ?? null;
  }

  getCorsOrigins(): readonly string[] {
    return this.activeCorsOrigins;
  }

  private async start(): Promise<WealthfolioReadyState> {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    await mkdir(this.addonsDir, { recursive: true, mode: 0o700 });
    await mkdir(this.logsDir, { recursive: true, mode: 0o700 });
    await ensureSecretKeyFile(this.secretKeyPath);
    this.lifetime.signal.throwIfAborted();

    const binaryPath = this.resolveBinaryPath();
    if (!existsSync(binaryPath)) {
      throw new Error(
        `wealthfolio-server binary not found at ${binaryPath}. Run "pnpm run build:backend" first.`,
      );
    }

    const frontendDir = this.resolveFrontendDir();
    if (!existsSync(path.join(frontendDir, 'index.html'))) {
      throw new Error(
        `Built Wealthfolio frontend not found at ${frontendDir}. Run "pnpm run build:frontend" first.`,
      );
    }

    const port = await allocateLoopbackPort();
    this.lifetime.signal.throwIfAborted();

    const corsOrigins = buildWealthfolioCorsOrigins({
      packaged: this.options.packaged,
      port,
      rendererOrigin: this.options.rendererOrigin,
    });
    this.activeCorsOrigins = corsOrigins;

    const env = buildWealthfolioServerEnv({
      port,
      dbPath: this.dbPath,
      frontendDir,
      secretKeyPath: this.secretKeyPath,
      addonsDir: this.addonsDir,
      logsDir: this.logsDir,
      corsOrigins,
      nimiHostKey: this.hostKey,
    });

    const child = spawn(binaryPath, [], {
      cwd: this.dataDir,
      stdio: 'pipe',
      windowsHide: true,
      env,
    });
    this.child = child;

    let recentOutput = '';
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      recentOutput = `${recentOutput}${text}`.slice(-3000);
      process.stderr.write(text);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      recentOutput = `${recentOutput}${text}`.slice(-3000);
    });

    const processExitController = new AbortController();
    let exitError: Error | null = null;

    child.once('error', (err) => {
      exitError = err;
      processExitController.abort();
    });
    child.once('exit', (code, signal) => {
      exitError = new Error(
        `wealthfolio-server exited unexpectedly (${signal || `code ${String(code)}`}).${recentOutput ? `\n${recentOutput}` : ''}`,
      );
      processExitController.abort();
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const bootSignal = AbortSignal.any([this.lifetime.signal, processExitController.signal]);
    try {
      await waitForServerReady(baseUrl, this.hostKey, bootSignal, this.startupTimeoutMs);
    } catch (err) {
      if (exitError) {
        throw exitError;
      }
      throw err;
    }

    let version = '3.14.0';
    let activeDbPath = this.dbPath;
    const state: WealthfolioReadyState = {
      port,
      baseUrl,
      dataDir: this.dataDir,
      dbPath: activeDbPath,
      frontendDir,
      version,
    };
    this.activeState = state;

    // Warm up the default single-user profile and read live app info using an
    // ephemeral probe browser ID that is immediately locked/revoked so no
    // independent unlocked session ever survives startup.
    const probeCookie = `wf_browser=${randomUUID()}`;
    let probeUnlocked = false;
    try {
      const scopeId = await this.resolveUnlockedProfileScope(probeCookie, bootSignal);
      if (scopeId) {
        probeUnlocked = true;
        const infoRes = await this.apiRequest('/api/v1/app/info', '', {
          signal: bootSignal,
          session: {
            cookieHeader: probeCookie,
            profileScope: scopeId,
          },
        });
        if (infoRes.ok) {
          const info = (await infoRes.json()) as { version?: string; dbPath?: string };
          if (typeof info.version === 'string' && info.version.trim()) {
            version = info.version.trim();
          }
          if (typeof info.dbPath === 'string' && info.dbPath.trim()) {
            activeDbPath = info.dbPath.trim();
          }
        }
      }
    } catch {
      // Non-fatal if profile is password-locked by user; UI will prompt to unlock.
    } finally {
      if (probeUnlocked) {
        await this.apiRequest('/api/v1/profiles/lock_profile', '', {
          method: 'POST',
          body: {},
          headers: { Cookie: probeCookie },
          signal: bootSignal,
        }).catch(() => undefined);
      }
    }

    const readyState: WealthfolioReadyState = {
      ...state,
      dbPath: activeDbPath,
      version,
    };
    this.activeState = readyState;
    return readyState;
  }

  async waitForReady(): Promise<WealthfolioReadyState> {
    return this.ready;
  }

  async resolveUnlockedProfileScope(
    cookieHeader: string,
    signal?: AbortSignal,
  ): Promise<string | undefined> {
    if (!extractCookieValue(cookieHeader, 'wf_browser')) {
      return undefined;
    }
    const resp = await this.apiRequest('/api/v1/profiles/get_profile_state', '', {
      method: 'POST',
      body: {},
      headers: {
        Cookie: cookieHeader,
      },
      signal,
      timeoutMs: 15_000,
    });
    if (!resp.ok) {
      return undefined;
    }
    const payload = (await resp.json()) as {
      session?: { scopeId?: string } | null;
    };
    const scopeId = payload?.session?.scopeId;
    if (typeof scopeId === 'string' && scopeId.trim()) {
      return scopeId.trim();
    }
    return undefined;
  }

  async apiRequest(
    pathname: string,
    search = '',
    init: {
      readonly method?: string;
      readonly body?: string | Record<string, unknown>;
      readonly headers?: Record<string, string>;
      readonly session?: WealthfolioSessionContext;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    } = {},
  ): Promise<Response> {
    const state = this.activeState ?? (await this.ready);
    const url = new URL(pathname.startsWith('/') ? pathname : `/${pathname}`, state.baseUrl);
    if (search) {
      url.search = search.startsWith('?') ? search : `?${search}`;
    }

    const headers = new Headers(init.headers);
    if (!headers.has('Accept')) {
      headers.set('Accept', 'application/json');
    }
    if (init.session?.cookieHeader && !headers.has('Cookie')) {
      headers.set('Cookie', init.session.cookieHeader);
    }
    if (init.session?.profileScope && !headers.has('x-wf-profile-scope')) {
      headers.set('x-wf-profile-scope', init.session.profileScope);
    }
    headers.delete(NIMI_HOST_KEY_HEADER);
    headers.set(NIMI_HOST_KEY_HEADER, this.hostKey);

    let bodyText: string | undefined;
    if (typeof init.body === 'string') {
      bodyText = init.body;
    } else if (init.body !== undefined) {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      bodyText = JSON.stringify(init.body);
    }

    const timeout = AbortSignal.timeout(init.timeoutMs ?? 20_000);
    const signal = init.signal
      ? AbortSignal.any([this.lifetime.signal, init.signal, timeout])
      : AbortSignal.any([this.lifetime.signal, timeout]);

    return fetch(url, {
      method: init.method ?? 'GET',
      headers,
      ...(bodyText !== undefined ? { body: bodyText } : {}),
      signal,
    });
  }

  async apiJson<T>(
    pathname: string,
    init: {
      readonly method?: string;
      readonly body?: string | Record<string, unknown>;
      readonly headers?: Record<string, string>;
      readonly session?: WealthfolioSessionContext;
      readonly search?: string;
      readonly signal?: AbortSignal;
      readonly timeoutMs?: number;
    } = {},
  ): Promise<T> {
    const resp = await this.apiRequest(pathname, init.search ?? '', init);
    if (!resp.ok) {
      if (resp.status === 423) {
        throw createProfileLockedError();
      }
      const text = await resp.text().catch(() => '');
      throw new WealthfolioApiError(
        resp.status,
        `Wealthfolio API ${init.method ?? 'GET'} ${pathname} failed (${resp.status}): ${text.trim() || resp.statusText}`,
      );
    }
    const raw = await resp.text();
    if (!raw.trim()) {
      return {} as T;
    }
    return JSON.parse(raw) as T;
  }

  async fetchLivePortfolioSnapshot(
    signal?: AbortSignal,
    session?: WealthfolioSessionContext,
  ): Promise<WealthfolioLiveSnapshot> {
    const cookieHeader = session?.cookieHeader?.trim();
    if (!cookieHeader || !extractCookieValue(cookieHeader, 'wf_browser')) {
      throw createProfileLockedError(
        'Wealthfolio profile is locked. Open and unlock your profile in Wealthfolio first.',
      );
    }

    let profileScope = session?.profileScope?.trim() || undefined;
    if (!profileScope) {
      profileScope = await this.resolveUnlockedProfileScope(cookieHeader, signal);
    }
    if (!profileScope) {
      throw createProfileLockedError();
    }

    const activeSession: WealthfolioSessionContext = {
      cookieHeader,
      profileScope,
    };

    const rethrowIfLocked = <T>(fallback: T) => (error: unknown): T => {
      if (error instanceof WealthfolioApiError && error.status === 423) {
        throw error;
      }
      return fallback;
    };

    const fetchHoldingsWithRetry = async (): Promise<unknown[]> => {
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const resp = await this.apiRequest('/api/v1/holdings/query', '', {
          method: 'POST',
          body: { filter: { type: 'all' }, includeClosed: false },
          session: activeSession,
          signal,
        });
        if (resp.ok) {
          const parsed = (await resp.json()) as unknown;
          return Array.isArray(parsed) ? parsed : [];
        }
        if (resp.status === 423) {
          throw createProfileLockedError();
        }
        if (resp.status !== 503) {
          return [];
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      return [];
    };

    const [
      settingsRaw,
      accountsRaw,
      holdingsRaw,
      valuationRaw,
      allocationsRaw,
      incomeRaw,
      activitiesRaw,
    ] = await Promise.all([
      this.apiJson<Record<string, unknown>>('/api/v1/settings', {
        session: activeSession,
        signal,
      }).catch(rethrowIfLocked({} as Record<string, unknown>)),
      this.apiJson<unknown[]>('/api/v1/accounts', {
        session: activeSession,
        signal,
      }),
      fetchHoldingsWithRetry().catch(rethrowIfLocked([] as unknown[])),
      this.apiJson<Record<string, unknown>>('/api/v1/valuations/current/query', {
        method: 'POST',
        body: { filter: { type: 'all' }, includeAccounts: true },
        session: activeSession,
        signal,
      }).catch(rethrowIfLocked({} as Record<string, unknown>)),
      this.apiJson<Record<string, unknown>>('/api/v1/allocations/query', {
        method: 'POST',
        body: { filter: { type: 'all' } },
        session: activeSession,
        signal,
      }).catch(rethrowIfLocked({} as Record<string, unknown>)),
      this.apiJson<unknown[]>('/api/v1/income/summary/query', {
        method: 'POST',
        body: { filter: { type: 'all' } },
        session: activeSession,
        signal,
      }).catch(rethrowIfLocked([] as unknown[])),
      this.apiJson<Record<string, unknown>>('/api/v1/activities/search', {
        method: 'POST',
        body: { page: 0, pageSize: 50, sort: { id: 'date', desc: true } },
        session: activeSession,
        signal,
      }).catch(rethrowIfLocked({ data: [], meta: { totalRowCount: 0 } } as Record<string, unknown>)),
    ]);

    const todayIso = new Date().toISOString().slice(0, 10);
    const valSummary = (valuationRaw.summary && typeof valuationRaw.summary === 'object'
      ? valuationRaw.summary
      : {}) as Record<string, unknown>;
    const baseCurrency = (
      (typeof valSummary.baseCurrency === 'string' && valSummary.baseCurrency.trim())
      || (typeof settingsRaw.baseCurrency === 'string' && settingsRaw.baseCurrency.trim())
      || 'USD'
    ).toUpperCase();

    const rawAccounts = Array.isArray(accountsRaw) ? accountsRaw : [];
    const accountById = new Map<string, { name: string; type: string; currency: string; trackingMode: string; isActive: boolean }>();
    for (const item of rawAccounts) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id : '';
      if (!id) continue;
      accountById.set(id, {
        name: typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : id,
        type: typeof rec.accountType === 'string' ? rec.accountType : 'SECURITIES',
        currency: typeof rec.currency === 'string' && rec.currency.trim() ? rec.currency.trim().toUpperCase() : baseCurrency,
        trackingMode: typeof rec.trackingMode === 'string' ? rec.trackingMode : 'TRANSACTIONS',
        isActive: rec.isActive !== false && rec.isArchived !== true,
      });
    }

    const valAccountsMap = new Map<string, { totalValue: number; cashBalance: number; investmentValue: number }>();
    const rawValAccounts = Array.isArray(valuationRaw.accounts) ? valuationRaw.accounts : [];
    for (const item of rawValAccounts) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const accountId = typeof rec.accountId === 'string' ? rec.accountId : '';
      if (!accountId) continue;
      valAccountsMap.set(accountId, {
        totalValue: round2(toFiniteNumber(rec.totalValueBase, toFiniteNumber(rec.totalValue, 0))),
        cashBalance: round2(toFiniteNumber(rec.cashBalanceBase, toFiniteNumber(rec.cashBalance, 0))),
        investmentValue: round2(toFiniteNumber(rec.investmentMarketValueBase, toFiniteNumber(rec.investmentMarketValue, 0))),
      });
    }

    const rawHoldings = Array.isArray(holdingsRaw) ? holdingsRaw : [];
    const mappedHoldings: WealthfolioHoldingSnapshot[] = [];
    let holdingsMarketSum = 0;
    let holdingsCostSum = 0;
    let holdingsCashSum = 0;
    let holdingsUnrealizedSum = 0;
    let holdingsDayChangeSum = 0;
    let holdingsPrevCloseSum = 0;

    for (const item of rawHoldings) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (rec.isClosed === true) continue;

      const id = typeof rec.id === 'string' ? rec.id : '';
      const accountId = typeof rec.accountId === 'string' ? rec.accountId : '';
      const sourceAccountIds = Array.isArray(rec.sourceAccountIds)
        ? rec.sourceAccountIds.filter((v): v is string => typeof v === 'string')
        : [];
      const primaryAccountId = accountById.has(accountId)
        ? accountId
        : (sourceAccountIds[0] ?? accountId);
      const acctInfo = accountById.get(primaryAccountId);
      const holdingType = typeof rec.holdingType === 'string' ? rec.holdingType.toLowerCase() : 'security';
      const isCash = holdingType === 'cash';

      const instrument = (rec.instrument && typeof rec.instrument === 'object'
        ? rec.instrument
        : null) as Record<string, unknown> | null;
      const localCurrency = (
        (typeof rec.localCurrency === 'string' && rec.localCurrency.trim())
        || (instrument && typeof instrument.currency === 'string' && instrument.currency.trim())
        || baseCurrency
      ).toUpperCase();
      const symbol = isCash
        ? localCurrency
        : ((instrument && typeof instrument.symbol === 'string' && instrument.symbol.trim()) || id || 'UNKNOWN');
      const name = isCash
        ? `${localCurrency} Cash`
        : ((instrument && typeof instrument.name === 'string' && instrument.name.trim()) || symbol);

      const classifications = instrument && instrument.classifications && typeof instrument.classifications === 'object'
        ? (instrument.classifications as Record<string, unknown>)
        : null;
      const rawAssetType = classifications?.assetType;
      const assetTypeLabel = typeof rawAssetType === 'string'
        ? rawAssetType.trim()
        : (rawAssetType && typeof rawAssetType === 'object'
          ? (
              (typeof (rawAssetType as Record<string, unknown>).name === 'string'
                && String((rawAssetType as Record<string, unknown>).name).trim())
              || (typeof (rawAssetType as Record<string, unknown>).id === 'string'
                && String((rawAssetType as Record<string, unknown>).id).trim())
              || ''
            )
          : '');
      const assetClass = isCash
        ? 'Cash'
        : (
            assetTypeLabel
            || (instrument && typeof instrument.instrumentType === 'string' && instrument.instrumentType.trim())
            || (typeof rec.assetKind === 'string' && rec.assetKind.trim())
            || 'Equities'
          );

      const quantity = toFiniteNumber(rec.quantity, 0);
      const marketValue = round2(readMonetaryBase(rec.marketValue));
      const costBasis = round2(readMonetaryBase(rec.costBasis));
      const marketPrice = rec.price !== undefined && rec.price !== null
        ? round2(toFiniteNumber(rec.price, 0))
        : (quantity > 0 ? round2(marketValue / quantity) : 0);
      const avgCost = quantity > 0 && costBasis > 0 ? round2(costBasis / quantity) : 0;
      const unrealizedGain = rec.unrealizedGain !== undefined && rec.unrealizedGain !== null
        ? round2(readMonetaryBase(rec.unrealizedGain))
        : round2(marketValue - costBasis);
      const unrealizedGainPct = rec.unrealizedGainPct !== undefined && rec.unrealizedGainPct !== null
        ? round2(toFiniteNumber(rec.unrealizedGainPct, 0) * 100)
        : (costBasis > 0 ? round2((unrealizedGain / costBasis) * 100) : 0);
      const dayChange = round2(readMonetaryBase(rec.dayChange));
      const prevClose = round2(readMonetaryBase(rec.prevCloseValue));
      const weightRaw = toFiniteNumber(rec.weight, 0);
      const weightPct = weightRaw > 0 && weightRaw <= 1.0001 ? round2(weightRaw * 100) : round2(weightRaw);

      if (isCash) {
        holdingsCashSum += marketValue;
      } else {
        holdingsMarketSum += marketValue;
        holdingsCostSum += costBasis;
        holdingsUnrealizedSum += unrealizedGain;
        holdingsDayChangeSum += dayChange;
        holdingsPrevCloseSum += prevClose;
      }

      mappedHoldings.push({
        id: id || `${primaryAccountId}-${symbol}`,
        accountId: primaryAccountId,
        accountName: acctInfo?.name || (sourceAccountIds.length > 1 ? 'Multiple Accounts' : primaryAccountId || 'Portfolio'),
        symbol,
        name,
        assetClass,
        quantity,
        avgCost,
        marketPrice,
        costBasis,
        marketValue,
        unrealizedGain,
        unrealizedGainPct,
        dayChange,
        weightPct,
        classDriftPct: 0,
        currency: localCurrency,
        isCash,
      });
    }

    const totalCash = round2(toFiniteNumber(valSummary.cashBalanceBase, holdingsCashSum));
    const totalMarketValue = round2(toFiniteNumber(valSummary.investmentMarketValueBase, holdingsMarketSum));
    const netWorth = round2(toFiniteNumber(valSummary.totalValueBase, totalCash + totalMarketValue));
    const totalInvested = round2(holdingsCostSum);
    const unrealizedGain = round2(holdingsUnrealizedSum);
    const unrealizedGainPct = totalInvested > 0 ? round2((unrealizedGain / totalInvested) * 100) : 0;
    const dayChange = round2(holdingsDayChangeSum);
    const dayChangePct = holdingsPrevCloseSum > 0 ? round2((dayChange / holdingsPrevCloseSum) * 100) : 0;

    // Recompute holding weightPct if missing from upstream response
    const finalizedHoldings: WealthfolioHoldingSnapshot[] = mappedHoldings.map((h) => ({
      ...h,
      weightPct: h.weightPct > 0 ? h.weightPct : (netWorth > 0 ? round2((h.marketValue / netWorth) * 100) : 0),
    }));

    // Build account list with live valuation weights
    const accounts: WealthfolioAccountSnapshot[] = [];
    for (const [id, info] of accountById.entries()) {
      const val = valAccountsMap.get(id);
      const acctTotal = val?.totalValue ?? 0;
      const acctCash = val?.cashBalance ?? 0;
      const acctInv = val?.investmentValue ?? 0;
      accounts.push({
        id,
        name: info.name,
        type: info.type,
        currency: info.currency,
        trackingMode: info.trackingMode,
        isActive: info.isActive,
        totalValue: acctTotal,
        cashBalance: acctCash,
        investmentValue: acctInv,
        weightPct: netWorth > 0 ? round2((acctTotal / netWorth) * 100) : 0,
      });
    }

    // Build asset class allocation breakdown
    const allocation: WealthfolioAllocationSnapshot[] = [];
    const assetClassesObj = (allocationsRaw.assetClasses && typeof allocationsRaw.assetClasses === 'object'
      ? allocationsRaw.assetClasses
      : null) as Record<string, unknown> | null;
    const rawCategories = assetClassesObj && Array.isArray(assetClassesObj.categories)
      ? assetClassesObj.categories
      : [];
    for (const cat of rawCategories) {
      if (!cat || typeof cat !== 'object') continue;
      const rec = cat as Record<string, unknown>;
      const value = round2(toFiniteNumber(rec.value, 0));
      const actualPct = round2(toFiniteNumber(rec.percentage, netWorth > 0 ? (value / netWorth) * 100 : 0));
      allocation.push({
        assetClass: typeof rec.categoryName === 'string' && rec.categoryName.trim() ? rec.categoryName.trim() : 'Other',
        value,
        actualPct,
        targetPct: 0,
        driftPct: 0,
      });
    }
    if (allocation.length === 0 && finalizedHoldings.length > 0) {
      const byClass = new Map<string, number>();
      for (const h of finalizedHoldings) {
        byClass.set(h.assetClass, (byClass.get(h.assetClass) ?? 0) + h.marketValue);
      }
      for (const [assetClass, val] of byClass.entries()) {
        const rounded = round2(val);
        allocation.push({
          assetClass,
          value: rounded,
          actualPct: netWorth > 0 ? round2((rounded / netWorth) * 100) : 0,
          targetPct: 0,
          driftPct: 0,
        });
      }
      allocation.sort((a, b) => b.value - a.value);
    }

    // Compute YTD dividends/income from real income summary
    let dividendsYtd = 0;
    const rawIncome = Array.isArray(incomeRaw) ? incomeRaw : [];
    const currentYear = todayIso.slice(0, 4);
    const ytdEntry = rawIncome.find((item) => {
      if (!item || typeof item !== 'object') return false;
      const period = String((item as Record<string, unknown>).period || '').toUpperCase();
      return period === 'YTD' || period === currentYear;
    }) as Record<string, unknown> | undefined;
    if (ytdEntry) {
      const byType = (ytdEntry.byType && typeof ytdEntry.byType === 'object'
        ? ytdEntry.byType
        : {}) as Record<string, unknown>;
      const divAmount = toFiniteNumber(byType.DIVIDEND, toFiniteNumber(byType.dividend, NaN));
      dividendsYtd = Number.isFinite(divAmount)
        ? round2(divAmount)
        : round2(toFiniteNumber(ytdEntry.totalIncome, 0));
    }

    // Map recent activities for ezBookkeeping cashflow sync
    const actData = Array.isArray(activitiesRaw.data) ? activitiesRaw.data : [];
    const actMeta = (activitiesRaw.meta && typeof activitiesRaw.meta === 'object'
      ? activitiesRaw.meta
      : {}) as Record<string, unknown>;
    const activityCount = Math.trunc(toFiniteNumber(actMeta.totalRowCount, actData.length));

    const recentActivities: WealthfolioActivitySnapshot[] = [];
    for (const item of actData) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === 'string' ? rec.id : '';
      const accountId = typeof rec.accountId === 'string' ? rec.accountId : '';
      const acctName = typeof rec.accountName === 'string' && rec.accountName.trim()
        ? rec.accountName.trim()
        : (accountById.get(accountId)?.name || accountId);
      const activityType = typeof rec.activityType === 'string' ? rec.activityType.toUpperCase() : '';
      const rawDate = typeof rec.date === 'string'
        ? rec.date
        : (typeof rec.activityDate === 'string' ? rec.activityDate : todayIso);
      const date = rawDate.slice(0, 10);
      const symbol = typeof rec.assetSymbol === 'string' && rec.assetSymbol.trim()
        ? rec.assetSymbol.trim()
        : (typeof rec.symbol === 'string' ? rec.symbol.trim() : '');
      const assetName = typeof rec.assetName === 'string' && rec.assetName.trim()
        ? rec.assetName.trim()
        : symbol;
      const quantity = toFiniteNumber(rec.quantity, 0);
      const unitPrice = toFiniteNumber(rec.unitPrice, 0);
      const explicitAmount = toFiniteNumber(rec.amount, NaN);
      const fee = toFiniteNumber(rec.fee, 0);
      const computedAmount = Number.isFinite(explicitAmount) && explicitAmount > 0
        ? round2(explicitAmount)
        : (quantity > 0 && unitPrice > 0 ? round2(quantity * unitPrice) : round2(Math.abs(fee)));
      const currency = (typeof rec.currency === 'string' && rec.currency.trim()
        ? rec.currency.trim()
        : baseCurrency).toUpperCase();
      const comment = typeof rec.comment === 'string'
        ? rec.comment.trim()
        : (typeof rec.notes === 'string' ? rec.notes.trim() : '');

      if (!id || !activityType) continue;
      recentActivities.push({
        id,
        accountId,
        accountName: acctName,
        activityType,
        date,
        symbol,
        assetName,
        quantity,
        unitPrice,
        amount: computedAmount,
        fee: round2(fee),
        currency,
        comment,
      });
    }

    const nonCashHoldingCount = finalizedHoldings.filter((h) => !h.isCash).length;

    return {
      asOfDate: todayIso,
      baseCurrency,
      netWorth,
      totalInvested,
      totalMarketValue,
      totalCash,
      unrealizedGain,
      unrealizedGainPct,
      dayChange,
      dayChangePct,
      dividendsYtd,
      accountCount: accounts.length,
      holdingCount: nonCashHoldingCount,
      activityCount,
      accounts,
      allocation,
      holdings: finalizedHoldings,
      recentActivities,
    };
  }

  async proxyRequest(
    pathname: string,
    search: string,
    request: Request,
    rendererOrigin: string,
    cookieHeader?: string,
  ): Promise<Response> {
    const state = await this.ready;
    const signal = AbortSignal.any([request.signal, this.lifetime.signal]);
    signal.throwIfAborted();

    const targetUrl = new URL(state.baseUrl);
    targetUrl.pathname = pathname;
    targetUrl.search = search;

    const headers = new Headers();
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = request.headers.get(name);
      if (value) {
        headers.set(name, value);
      }
    }
    if (cookieHeader) {
      headers.set('cookie', cookieHeader);
    }
    if (!headers.has('origin') && request.method !== 'GET' && request.method !== 'HEAD') {
      headers.set('origin', rendererOrigin);
    }
    headers.delete(NIMI_HOST_KEY_HEADER);
    headers.set(NIMI_HOST_KEY_HEADER, this.hostKey);

    const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
    const upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      ...(hasBody ? { body: request.body, duplex: 'half' } : {}),
      signal,
      redirect: 'manual',
    } as RequestInit);

    const responseHeaders = new Headers(upstream.headers);
    responseHeaders.delete('content-encoding');
    responseHeaders.delete('content-length');
    responseHeaders.delete('transfer-encoding');

    const contentType = responseHeaders.get('content-type') || '';
    const isMainDocument =
      this.injectNimiOverlay
      && request.method === 'GET'
      && upstream.status === 200
      && contentType.toLowerCase().includes('text/html')
      && !pathname.endsWith('/addon-sandbox.html');

    if (isMainDocument) {
      const rawHtml = await upstream.text();
      const injectedHtml = injectNimiOverlayIntoHtml(rawHtml);
      return new Response(injectedHtml, {
        status: upstream.status,
        headers: responseHeaders,
      });
    }

    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders,
    });
  }

  stop(): void {
    if (!this.lifetime.signal.aborted) {
      this.lifetime.abort();
    }
    this.activeState = undefined;
    const child = this.child;
    this.child = undefined;
    if (child && !child.killed && child.exitCode === null) {
      try {
        child.kill();
      } catch {
        // Ignore kill race if process already exited.
      }
    }
  }

  async stopAndWait(): Promise<void> {
    const child = this.child;
    if (!this.lifetime.signal.aborted) {
      this.lifetime.abort();
    }
    this.activeState = undefined;
    this.child = undefined;

    if (!child || child.exitCode !== null) {
      return;
    }

    const waitForExit = (timeoutMs: number): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        if (child.exitCode !== null) {
          resolve(true);
          return;
        }
        const timer = setTimeout(() => {
          child.off('exit', onExit);
          resolve(child.exitCode !== null);
        }, timeoutMs);
        const onExit = () => {
          clearTimeout(timer);
          resolve(true);
        };
        child.once('exit', onExit);
      });

    try {
      child.kill('SIGTERM');
    } catch {
      // Fall through to exit check / force kill.
    }

    const exitedCleanly = await waitForExit(2_500);
    if (exitedCleanly || child.exitCode !== null) {
      return;
    }

    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore if already exited.
      }
    }

    await waitForExit(3_000);
  }
}

export async function handlePortfolioSnapshotEndpoint(
  request: Request,
  options: {
    readonly backend: WealthfolioBackend | undefined;
    readonly rendererOrigin: string;
    readonly resolveCookieHeader?: () => Promise<string | undefined>;
    readonly cookieHeader?: string;
  },
): Promise<Response> {
  const origin = request.headers.get('origin');
  if ((origin && origin !== options.rendererOrigin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return new Response(null, { status: 403 });
  }
  if (!options.backend) {
    return Response.json(
      { error: 'Wealthfolio Rust + SQLite backend is not running.' },
      { status: 503 },
    );
  }
  try {
    const cookieHeader = options.resolveCookieHeader
      ? await options.resolveCookieHeader()
      : options.cookieHeader;
    const profileScope = request.headers.get('x-wf-profile-scope')?.trim() || undefined;
    const snapshot = await options.backend.fetchLivePortfolioSnapshot(request.signal, {
      cookieHeader: cookieHeader || undefined,
      profileScope,
    });
    return Response.json(snapshot, {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof WealthfolioApiError && error.status === 423) {
      return Response.json(
        { error: error.message, code: error.code ?? 'WEALTHFOLIO_PROFILE_LOCKED' },
        { status: 423, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return Response.json(
      { error: error instanceof Error ? error.message : 'Unable to read live Wealthfolio portfolio.' },
      { status: 502 },
    );
  }
}
