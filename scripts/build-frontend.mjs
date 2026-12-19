import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { cp, mkdir, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const forceRebuild = process.argv.includes('--force');
const upstreamDistDir = path.join(appRoot, 'dist');
const stagedFrontendDir = path.join(appRoot, 'dist-electron', 'frontend');
const stagedIndexHtml = path.join(stagedFrontendDir, 'index.html');

function latestMtimeMs(targetPath) {
  if (!existsSync(targetPath)) {
    return 0;
  }
  const stat = statSync(targetPath);
  if (!stat.isDirectory()) {
    return stat.mtimeMs;
  }
  let latest = stat.mtimeMs;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules'
      || entry.name === '.git'
      || entry.name === 'dist'
      || entry.name === '__generated__'
      || entry.name === 'e2e'
    ) {
      continue;
    }
    const child = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      latest = Math.max(latest, latestMtimeMs(child));
    } else {
      latest = Math.max(latest, statSync(child).mtimeMs);
    }
  }
  return latest;
}

const sourceMtime = Math.max(
  latestMtimeMs(path.join(appRoot, 'apps', 'frontend')),
  latestMtimeMs(path.join(appRoot, 'packages')),
  latestMtimeMs(path.join(appRoot, 'config')),
);

if (!forceRebuild && existsSync(stagedIndexHtml) && statSync(stagedIndexHtml).mtimeMs >= sourceMtime) {
  process.stdout.write(`[wealthfolio] Upstream React frontend up-to-date: ${stagedFrontendDir}\n`);
  process.exit(0);
}

const frontendDir = path.join(appRoot, 'apps', 'frontend');
const addonSdkDir = path.join(appRoot, 'packages', 'addon-sdk');
const uiDir = path.join(appRoot, 'packages', 'ui');

function resolvePackageBin(basePkgJson, pkgName, binName) {
  const req = createRequire(basePkgJson);
  const pkgJsonPath = req.resolve(`${pkgName}/package.json`);
  const pkg = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
  const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[binName];
  if (!rel) {
    throw new Error(`Could not resolve bin "${binName}" from ${pkgJsonPath}`);
  }
  return path.resolve(path.dirname(pkgJsonPath), rel);
}

const tscBin = resolvePackageBin(path.join(appRoot, 'package.json'), 'typescript', 'tsc6');
const frontendViteJs = resolvePackageBin(path.join(frontendDir, 'package.json'), 'vite', 'vite');

const runNode = (cwd, args, extraEnv = {}) => {
  const res = spawnSync(process.execPath, args, {
    cwd,
    env: {
      ...process.env,
      ...extraEnv,
    },
    stdio: 'inherit',
    windowsHide: true,
  });
  if (res.status !== 0) {
    throw res.error || new Error(`node ${args.join(' ')} in ${cwd} failed with exit code ${String(res.status)}`);
  }
};

process.stdout.write('[wealthfolio] Building workspace TypeScript declarations (@wealthfolio/addon-sdk, @wealthfolio/ui)...\n');
runNode(addonSdkDir, [tscBin, '-p', 'tsconfig.json']);
runNode(uiDir, [tscBin, '-p', 'tsconfig.json']);

process.stdout.write('[wealthfolio] Building real upstream Wealthfolio React web frontend (BUILD_TARGET=web)...\n');
runNode(frontendDir, [tscBin], { BUILD_TARGET: 'web' });
runNode(frontendDir, [frontendViteJs, 'build', '--logLevel', 'warn', '--config', 'vite.addon-sandbox.config.ts'], {
  BUILD_TARGET: 'web',
});
runNode(frontendDir, [frontendViteJs, 'build', '--logLevel', 'warn'], {
  BUILD_TARGET: 'web',
});
runNode(frontendDir, [path.join(frontendDir, 'scripts', 'verify-addon-sandbox-runtime.mjs'), '--dist', '--web'], {
  BUILD_TARGET: 'web',
});

if (!existsSync(path.join(upstreamDistDir, 'index.html'))) {
  throw new Error(`Expected built frontend at ${path.join(upstreamDistDir, 'index.html')}.`);
}

await rm(stagedFrontendDir, { recursive: true, force: true });
await mkdir(stagedFrontendDir, { recursive: true });

for (const entry of readdirSync(upstreamDistDir, { withFileTypes: true })) {
  if (entry.name === 'renderer' || entry.name === 'nimi-app') {
    continue;
  }
  await cp(
    path.join(upstreamDistDir, entry.name),
    path.join(stagedFrontendDir, entry.name),
    { recursive: true, force: true },
  );
}

process.stdout.write(`[wealthfolio] Staged upstream React frontend at ${stagedFrontendDir}\n`);
