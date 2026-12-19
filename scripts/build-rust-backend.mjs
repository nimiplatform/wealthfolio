import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const forceRebuild = process.argv.includes('--force');
const exeName = process.platform === 'win32' ? 'wealthfolio-server.exe' : 'wealthfolio-server';
const outDir = path.join(appRoot, 'dist-electron', 'bin');
const outBinary = path.join(outDir, exeName);
const cargoTargetBinary = path.join(appRoot, 'target', 'release', exeName);

function resolveCargoBinDir() {
  const cargoHome = process.env.CARGO_HOME?.trim() || path.join(os.homedir(), '.cargo');
  return path.join(cargoHome, 'bin');
}

function resolveExecutable(envOverride, name) {
  if (envOverride && existsSync(envOverride)) {
    return envOverride;
  }
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const candidate = path.join(resolveCargoBinDir(), exe);
  if (existsSync(candidate)) {
    return candidate;
  }
  return exe;
}

function parseRustVersion(text) {
  const match = /(\d+)\.(\d+)\.(\d+)/u.exec(text || '');
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function resolveRustupToolchain(rustupBin, env) {
  if (process.env.RUSTUP_TOOLCHAIN?.trim()) {
    return process.env.RUSTUP_TOOLCHAIN.trim();
  }
  const res = spawnSync(rustupBin, ['toolchain', 'list'], {
    cwd: appRoot,
    env,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (res.status !== 0 || !res.stdout) {
    return undefined;
  }
  const hostSuffix = process.platform === 'win32' ? 'windows-msvc' : '';
  const candidates = res.stdout
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/u)[0])
    .filter((name) => Boolean(name) && (!hostSuffix || name.includes(hostSuffix)));

  const rustcBin = resolveExecutable(process.env.RUSTC_BIN?.trim(), 'rustc');
  const minRequired = [1, 97, 1];
  let best = null;
  for (const name of candidates) {
    // Check explicit numeric toolchain names first (e.g. 1.100.1-...) or query rustc +name --version
    const fromName = parseRustVersion(name);
    let version = fromName;
    if (!version) {
      const probe = spawnSync(rustcBin, [`+${name}`, '--version'], {
        cwd: appRoot,
        env,
        encoding: 'utf8',
        windowsHide: true,
      });
      if (probe.status === 0) {
        version = parseRustVersion(probe.stdout);
      }
    }
    if (version && compareSemver(version, minRequired) >= 0) {
      if (!best || compareSemver(version, best.version) > 0) {
        best = { name, version };
      }
    }
  }
  return best?.name;
}

function latestMtimeMs(targetPath, matcher = null) {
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
      || entry.name === 'target'
      || entry.name === 'dist'
      || entry.name === 'dist-electron'
      || entry.name === 'dist-electron-package'
    ) {
      continue;
    }
    const child = path.join(targetPath, entry.name);
    if (entry.isDirectory()) {
      latest = Math.max(latest, latestMtimeMs(child, matcher));
    } else if (!matcher || matcher(entry.name)) {
      latest = Math.max(latest, statSync(child).mtimeMs);
    }
  }
  return latest;
}

const isRustSource = (name) =>
  name.endsWith('.rs')
  || name === 'Cargo.toml'
  || name === 'Cargo.lock'
  || name.endsWith('.sql')
  || name.endsWith('.json');

const sourceMtime = Math.max(
  latestMtimeMs(path.join(appRoot, 'Cargo.toml'), isRustSource),
  latestMtimeMs(path.join(appRoot, 'Cargo.lock'), isRustSource),
  latestMtimeMs(path.join(appRoot, 'config'), isRustSource),
  latestMtimeMs(path.join(appRoot, 'apps', 'server'), isRustSource),
  latestMtimeMs(path.join(appRoot, 'crates'), isRustSource),
);

if (!forceRebuild && existsSync(outBinary)) {
  const binaryMtime = statSync(outBinary).mtimeMs;
  if (binaryMtime >= sourceMtime) {
    process.stdout.write(`[wealthfolio] Rust backend binary up-to-date: ${outBinary}\n`);
    process.exit(0);
  }
}

mkdirSync(outDir, { recursive: true });

if (!forceRebuild && existsSync(cargoTargetBinary) && statSync(cargoTargetBinary).mtimeMs >= sourceMtime) {
  copyFileSync(cargoTargetBinary, outBinary);
  process.stdout.write(`[wealthfolio] Staged up-to-date Rust backend binary: ${outBinary}\n`);
  process.exit(0);
}

const cargoBinDir = resolveCargoBinDir();
const cargoBin = resolveExecutable(process.env.CARGO_BIN?.trim(), 'cargo');
const rustupBin = resolveExecutable(process.env.RUSTUP_BIN?.trim(), 'rustup');

const env = {
  ...process.env,
  HOME: process.env.HOME || os.homedir(),
  USERPROFILE: process.env.USERPROFILE || os.homedir(),
  LOCALAPPDATA: process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  APPDATA: process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
  PATH: `${cargoBinDir}${path.delimiter}${process.env.PATH || ''}`,
};

const toolchain = resolveRustupToolchain(rustupBin, env);
if (toolchain) {
  env.RUSTUP_TOOLCHAIN = toolchain;
}

process.stdout.write(
  `[wealthfolio] Building real upstream wealthfolio-server (${exeName})${toolchain ? ` with toolchain ${toolchain}` : ''}...\n`,
);

const buildResult = spawnSync(
  cargoBin,
  ['build', '--release', '-p', 'wealthfolio-server'],
  {
    cwd: appRoot,
    env,
    stdio: 'inherit',
    windowsHide: true,
  },
);

if (buildResult.status !== 0) {
  throw buildResult.error || new Error(`wealthfolio-server Cargo build failed with exit code ${String(buildResult.status)}`);
}

if (!existsSync(cargoTargetBinary)) {
  throw new Error(`Expected compiled binary at ${cargoTargetBinary}, but it was not produced.`);
}

copyFileSync(cargoTargetBinary, outBinary);
process.stdout.write(`[wealthfolio] Built and staged Rust backend binary: ${outBinary}\n`);
