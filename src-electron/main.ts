import path from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, Menu, net, protocol, session, shell, webContents } from 'electron';
import { configureNimiElectronAppHostProfile } from '@nimiplatform/kit/shell/electron/host-profile';
import { isWealthfolioApiPath, WealthfolioBackend } from './backend.js';
import { PortfolioCompanion } from './portfolio-companion.js';

declare const __NIMI_ELECTRON_PRODUCTION__: boolean;

// Bind user data, session data and temp to the Nimi-assigned Host profile before
// any session, window, or embedded wealthfolio-server process initializes.
try {
  configureNimiElectronAppHostProfile(app);
} catch (error) {
  process.stderr.write(`[nimi-app-host-profile] ${error instanceof Error ? error.message : String(error)}\n`);
  app.exit(78);
  throw error;
}

const {
  createNimiElectronAppChromeHost,
  isAllowedElectronRendererUrl,
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
  registerNimiElectronAppBridge,
} = await import('@nimiplatform/kit/shell/electron/main');

const APP_ID = 'io.github.nimiplatform.wealthfolio';
const NATIVE_BUNDLE_IDENTIFIER = 'ai.nimi.apps.io.github.nimiplatform.wealthfolio';
const IS_PRODUCTION_BUNDLE = typeof __NIMI_ELECTRON_PRODUCTION__ !== 'undefined'
  && __NIMI_ELECTRON_PRODUCTION__;
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(currentDir, '..');
const appIconPath = path.join(
  currentDir,
  process.platform === 'win32'
    ? 'app-icon.ico'
    : process.platform === 'darwin'
      ? 'app-icon-macos.png'
      : 'app-icon.png',
);
if (IS_PRODUCTION_BUNDLE && !existsSync(appIconPath)) {
  throw new Error('Packaged App icon is missing.');
}
const windowIcon = existsSync(appIconPath) ? appIconPath : undefined;
const preloadPath = path.join(currentDir, 'preload.cjs');
const productionRendererUrl = 'https://wealthfolio.invalid/';
const developmentRendererUrl = readDevelopmentRendererUrl();
const rendererUrl = developmentRendererUrl || productionRendererUrl;
const allowedRendererUrls = [rendererUrl];

let resettingRenderer = false;
let quitting = false;
let backend: WealthfolioBackend | undefined;
let companion: PortfolioCompanion | undefined;

app.setName('Wealthfolio');
if (process.platform === 'win32') {
  app.setAppUserModelId(IS_PRODUCTION_BUNDLE ? NATIVE_BUNDLE_IDENTIFIER : `ai.nimi.dev.apps.${APP_ID}`);
}

const chromeHost = createNimiElectronAppChromeHost({
  metadata: { name: 'Wealthfolio', version: '3.14.0' },
  allowedRendererUrls,
  app,
  titleBarStyle: 'native',
  menu: {
    buildFromTemplate: (template) => Menu.buildFromTemplate(template as Electron.MenuItemConstructorOptions[]),
    setApplicationMenu: (menu) => Menu.setApplicationMenu(menu as Electron.Menu | null),
  },
});

protocol.registerSchemesAsPrivileged([
  NIMI_ELECTRON_APP_ASSET_PROTOCOL_REGISTRATION,
]);

function resolveStaticFileInside(baseDir: string, urlPathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) {
    return null;
  }
  const resolved = path.resolve(baseDir, `.${decoded}`);
  const normalizedBase = path.resolve(baseDir);
  const within = process.platform === 'win32'
    ? resolved.toLowerCase().startsWith(`${normalizedBase.toLowerCase()}${path.sep}`)
    : resolved.startsWith(`${normalizedBase}${path.sep}`);
  if (!within || !existsSync(resolved)) {
    return null;
  }
  try {
    return statSync(resolved).isFile() ? resolved : null;
  } catch {
    return null;
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function buildProtocolCookieHeader(url: string, requestCookie: string | null): Promise<string> {
  const stored = await session.defaultSession.cookies.get({ url });
  const pairs = new Map<string, string>();
  for (const cookie of stored) {
    pairs.set(cookie.name, cookie.value);
  }
  if (requestCookie) {
    for (const part of requestCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (name && !pairs.has(name)) {
          pairs.set(name, value);
        }
      }
    }
  }
  return Array.from(pairs.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
}

async function persistProtocolSetCookies(originUrl: string, headers: Headers): Promise<void> {
  const setCookies = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const parts = raw.split(';').map((p) => p.trim()).filter(Boolean);
    const first = parts.shift();
    if (!first) continue;
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) continue;
    let cookiePath = '/';
    let httpOnly = false;
    let secure = originUrl.startsWith('https://');
    let sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict' = 'lax';
    let expirationDate: number | undefined;
    let remove = false;
    for (const attr of parts) {
      const [rawKey, ...rest] = attr.split('=');
      const key = (rawKey ?? '').trim().toLowerCase();
      const val = rest.join('=').trim();
      if (key === 'path' && val) cookiePath = val;
      else if (key === 'httponly') httpOnly = true;
      else if (key === 'secure') secure = true;
      else if (key === 'samesite') {
        const lower = val.toLowerCase();
        if (lower === 'strict') sameSite = 'strict';
        else if (lower === 'none') sameSite = 'no_restriction';
        else sameSite = 'lax';
      } else if (key === 'max-age') {
        const secs = Number.parseInt(val, 10);
        if (Number.isFinite(secs)) {
          if (secs <= 0) remove = true;
          else expirationDate = Math.floor(Date.now() / 1000) + secs;
        }
      } else if (key === 'expires') {
        const ms = Date.parse(val);
        if (Number.isFinite(ms)) {
          if (ms <= Date.now()) remove = true;
          else expirationDate = Math.floor(ms / 1000);
        }
      }
    }
    if (remove || value === 'deleted') {
      await session.defaultSession.cookies.remove(originUrl, name).catch(() => {});
    } else {
      await session.defaultSession.cookies.set({
        url: originUrl,
        name,
        value,
        path: cookiePath,
        httpOnly,
        secure: originUrl.startsWith('https://') ? secure : false,
        sameSite,
        ...(expirationDate !== undefined ? { expirationDate } : {}),
      }).catch(() => {});
    }
  }
}

void app.whenReady().then(async () => {
  if (process.platform === 'darwin' && !IS_PRODUCTION_BUNDLE && windowIcon) {
    app.dock?.setIcon(windowIcon);
  }

  const renderer = new URL(rendererUrl);

  backend = new WealthfolioBackend({
    appRoot,
    userDataDir: app.getPath('userData'),
    packaged: IS_PRODUCTION_BUNDLE,
    rendererOrigin: renderer.origin,
    injectNimiOverlay: true,
  });
  void backend.waitForReady().then(
    (state) => {
      process.stdout.write(
        `[wealthfolio-backend] Ready: wealthfolio-server v${state.version} on 127.0.0.1:${state.port} (${state.dbPath})\n`,
      );
    },
    (error: unknown) => {
      process.stderr.write(`[wealthfolio-backend] ${error instanceof Error ? error.message : String(error)}\n`);
    },
  );

  registerNimiElectronAppBridge({
    chromeHost,
    appId: APP_ID,
    allowedRendererUrls,
    assetMediaPlatform: { protocol, webRequest: session.defaultSession.webRequest, webContents },
    ipcMain,
    onSessionReady: (services) => {
      companion?.stop();
      if (!backend) {
        return;
      }
      const nextCompanion = new PortfolioCompanion(services.integration, backend);
      companion = nextCompanion;
      void nextCompanion.serve().catch((error: unknown) => {
        process.stderr.write(
          `[wealthfolio-portfolio-companion] ${error instanceof Error ? error.message : 'Unavailable'}\n`,
        );
      });
    },
    onSessionInvalidated: () => {
      companion?.stop();
      companion = undefined;
      resetAccountScopedRenderer();
    },
  });

  const overlayBaseDir = path.join(appRoot, 'dist', 'renderer');

  protocol.handle(renderer.protocol.slice(0, -1), async (request) => {
    const url = new URL(request.url);
    if (url.host !== renderer.host) {
      return new Response(null, { status: 403 });
    }

    // Internal same-origin live snapshot endpoint for the on-demand Nimi Portfolio Analyst drawer
    if (url.pathname === '/_nimi/api/portfolio/snapshot') {
      const origin = request.headers.get('origin');
      if ((origin && origin !== renderer.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
        return new Response(null, { status: 403 });
      }
      if (!backend) {
        return Response.json(
          { error: 'Wealthfolio Rust + SQLite backend is not running.' },
          { status: 503 },
        );
      }
      try {
        const snapshot = await backend.fetchLivePortfolioSnapshot(request.signal);
        return Response.json(snapshot, {
          status: 200,
          headers: { 'Cache-Control': 'no-store' },
        });
      } catch (error) {
        return Response.json(
          { error: error instanceof Error ? error.message : 'Unable to read live Wealthfolio portfolio.' },
          { status: 502 },
        );
      }
    }

    // Serve our on-demand Nimi overlay assets under /_nimi/*
    if (url.pathname.startsWith('/_nimi/')) {
      if (developmentRendererUrl) {
        return net.fetch(request, { bypassCustomProtocolHandlers: true });
      }
      const overlayFile = resolveStaticFileInside(overlayBaseDir, url.pathname);
      if (overlayFile) {
        return net.fetch(pathToFileURL(overlayFile).href);
      }
      return new Response(null, { status: 404 });
    }

    if (isWealthfolioApiPath(url.pathname)) {
      const origin = request.headers.get('origin');
      if ((origin && origin !== renderer.origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
        return new Response(null, { status: 403 });
      }
    }

    if (!backend) {
      return Response.json(
        { error: 'Wealthfolio local Rust + SQLite service is not running.' },
        { status: 503 },
      );
    }

    try {
      const cookieHeader = await buildProtocolCookieHeader(request.url, request.headers.get('cookie'));
      const response = await backend.proxyRequest(
        url.pathname,
        url.search,
        request,
        renderer.origin,
        cookieHeader || undefined,
      );
      await persistProtocolSetCookies(renderer.origin, response.headers);
      return response;
    } catch (error) {
      process.stderr.write(`[wealthfolio-proxy] ${error instanceof Error ? error.message : String(error)}\n`);
      return Response.json(
        { error: 'Wealthfolio local Rust + SQLite service is starting or temporarily unavailable.' },
        { status: 503 },
      );
    }
  });

  await backend.waitForReady();
  await createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !resettingRenderer && BrowserWindow.getAllWindows().length === 0) {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (quitting) {
    return;
  }
  quitting = true;
  companion?.stop();
  companion = undefined;
  const activeBackend = backend;
  backend = undefined;
  if (activeBackend) {
    event.preventDefault();
    void activeBackend.stopAndWait().finally(() => {
      app.quit();
    });
  }
});

function resetAccountScopedRenderer(): void {
  const windows = BrowserWindow.getAllWindows();
  if (quitting || windows.length === 0) {
    return;
  }
  resettingRenderer = true;
  try {
    for (const win of windows) {
      win.destroy();
    }
    void createMainWindow().catch((error: unknown) => {
      process.stderr.write(`[nimi-app-session-reset] ${error instanceof Error ? error.message : String(error)}\n`);
    });
  } finally {
    resettingRenderer = false;
  }
}

async function createMainWindow(): Promise<void> {
  const renderer = new URL(rendererUrl);
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 640,
    minHeight: 580,
    title: 'Wealthfolio',
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  chromeHost.bindWindow(win);
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.origin !== renderer.origin && isSafeExternalUrl(url)) {
        void shell.openExternal(url);
      }
    } catch {
      // Ignore malformed URLs.
    }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    try {
      const parsed = new URL(url);
      if (!isAllowedElectronRendererUrl(url, allowedRendererUrls) || isWealthfolioApiPath(parsed.pathname)) {
        event.preventDefault();
        if (parsed.origin !== renderer.origin && isSafeExternalUrl(url)) {
          void shell.openExternal(url);
        }
      }
    } catch {
      event.preventDefault();
    }
  });
  try {
    await win.loadURL(rendererUrl);
  } catch (error) {
    if (!win.isDestroyed()) {
      throw error;
    }
  }
}

function readDevelopmentRendererUrl(): string {
  const flag = '--nimi-dev-renderer-url';
  const prefix = '--nimi-dev-renderer-url=';
  const hasDevelopmentRendererArgument = process.argv.some((value) => value === flag || value.startsWith(prefix));
  if (IS_PRODUCTION_BUNDLE && hasDevelopmentRendererArgument) {
    throw new Error('The production Electron bundle rejects --nimi-dev-renderer-url.');
  }
  if (process.argv.includes(flag)) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const values = process.argv.filter((value) => value.startsWith(prefix));
  if (values.length === 0) {
    return '';
  }
  if (values.length !== 1) {
    throw new Error('Nimi development renderer URL must be singular.');
  }
  const selected = values[0];
  if (!selected) {
    throw new Error('Nimi development renderer URL is missing.');
  }
  const raw = selected.slice(prefix.length);
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'http:'
    || !['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname.toLowerCase())
    || !parsed.port
    || parsed.username
    || parsed.password
    || (parsed.pathname !== '/' && parsed.pathname !== '')
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('Nimi development renderer URL must be exact loopback.');
  }
  return parsed.origin;
}
