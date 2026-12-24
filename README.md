> **Independent Nimi adaptation** of [wealthfolio/wealthfolio](https://github.com/wealthfolio/wealthfolio)
>
> Nimi maintains this unofficial fork. No upstream endorsement is implied. [Report issues with this version to Nimi](https://github.com/nimiplatform/nimi/issues).
>
> Upstream maintainers are welcome to take over the integration. We honor requests to remove it even when the license allows continued use. [Adaptation policy](https://github.com/nimiplatform/nimi/blob/main/OPEN_SOURCE_ADAPTATIONS.md) · [ecosystem@nimi.ai](mailto:ecosystem@nimi.ai)

# Wealthfolio for Nimi

Native Nimi Desktop adaptation of real upstream [Wealthfolio](https://github.com/afadil/wealthfolio) (`v3.14.0`, AGPL-3.0), running the authentic Rust Axum + SQLite/Diesel `wealthfolio-server` backend and React/Vite `apps/frontend` web application inside a Nimi Electron `native` shell.

## Architecture

- **Real Upstream Rust Backend (`apps/server` + `crates/*`)**: Compiled via `scripts/build-rust-backend.mjs` into `dist-electron/bin/wealthfolio-server(.exe)` and spawned by `src-electron/backend.ts` on `127.0.0.1:<ephemeral>` with isolated `WF_DB_PATH=<userData>/wealthfolio-data/wealthfolio.db`, persistent `WF_SECRET_KEY_FILE`, and single-user loopback mode (no login loop).
- **Real Upstream React Frontend (`apps/frontend` + `packages/*`)**: Built with `BUILD_TARGET=web` via `scripts/build-frontend.mjs` into `dist-electron/frontend/` and served by `wealthfolio-server` (`WF_STATIC_DIR`) through Electron's `protocol.handle()` with `session.defaultSession.cookies` persistence (`wf_browser`).
- **Non-Intrusive Nimi Overlay (`src-nimi/`)**: Mounts an empty `<nimi-shell app-id="io.github.nimiplatform.wealthfolio"></nimi-shell>` sibling and an on-demand floating **Portfolio Analyst** drawer (`Alt+P`) offering:
  - **AI Portfolio Analyst** (`analyst` / `text.generate`, required): Grounded concentration, diversification, and rebalancing analysis read live from `wealthfolio-server` SQLite data.
  - **Cross-App Ledger Sync** (`integration.consume`): Sends reviewed live Dividend, Interest, Deposit, Withdrawal, Fee, or Tax activities to `io.github.nimiplatform.ezbookkeeping.ledger.v1` (`ledger.record_transaction`) with strict fail-closed `preferredTargetRef` binding.
- **Cross-App Portfolio Provider (`src-electron/portfolio-companion.ts`, `integration.provide`)**: Registers `io.github.nimiplatform.wealthfolio.portfolio.v1` exposing live Rust+SQLite-backed `portfolio.get_summary` and `portfolio.list_holdings`.

## Plain SQLite Build Note (SQLCipher Disabled by Default)

Upstream `Cargo.toml` enables `libsqlite3-sys` feature `bundled-sqlcipher-vendored-openssl`, which requires Strawberry Perl and NASM to build OpenSSL from source on Windows MSVC. To compile real upstream `wealthfolio-server` reliably on Windows MSVC without external Perl/NASM toolchains:

- Root `Cargo.toml` uses `libsqlite3-sys = { version = "0.38", features = ["bundled"] }` (plain bundled SQLite), while preserving an optional `sqlcipher` feature in `crates/storage-sqlite/Cargo.toml`.
- Without the `sqlcipher` feature, `wealthfolio-data/wealthfolio.db` is stored as **plain unencrypted SQLite**, plaintext backups use SQLite `VACUUM INTO`, and all SQLCipher-only paths (keyed opens, `cipher_integrity_check`, `WF_DB_REQUIRE_ENCRYPTION=true`, and password-protected `.wfbackup` archives) **fail closed** with an explicit error.
- `jsonwebtoken` with `aws_lc_rs` compiles natively on Windows MSVC without modification.

## Development & Verification Commands

```bash
corepack pnpm install
corepack pnpm run typecheck
corepack pnpm run build
corepack pnpm run build:electron
corepack pnpm run test:app
corepack pnpm exec nimi-app check
```

## License & Trademarks

Upstream Wealthfolio is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE). Wealthfolio is a trademark of Teymz Inc. — see [TRADEMARKS.md](TRADEMARKS.md).
