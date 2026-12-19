# Wealthfolio

Track investments, net worth, multi-account holdings, dividends, financial goals, and allocation rebalancing locally on your computer with the real Wealthfolio Rust + SQLite engine and React interface—with zero account wall.

## What you can do today

- **Manage Multi-Account Portfolios**: Create investment, retirement, cash, and alternative-asset accounts, log Buy, Sell, Dividend, Interest, Deposit, Withdrawal, Fee, and Tax activities, import broker CSV/OFX/XLSX statements, and inspect live holdings, cost basis, performance, and net worth charts powered by the embedded Rust portfolio engine.
- **Analyze Risk & Rebalancing with Nimi AI (on demand)**: Open the floating **Portfolio Analyst** drawer (`Alt+P`) to analyze your live local SQLite holdings, concentration risk, asset-class allocation, cash drag, and YTD dividends using your configured Nimi Runtime model.
- **Connect Across Local Nimi Apps**:
  - **Provide live portfolio data (`io.github.nimiplatform.wealthfolio.portfolio.v1`)**: When granted under Nimi Home → Integrations, other local Nimi apps can read your summarized net worth, accounts, allocation, and active holdings directly from your running Wealthfolio database.
  - **Sync cashflows to ezBookkeeping**: Send reviewed Dividend, Interest, Deposit, Withdrawal, Fee, or Tax entries from Wealthfolio directly into a running ezBookkeeping ledger (`io.github.nimiplatform.ezbookkeeping.ledger.v1`), bound strictly to your selected ledger instance.

## Setup and sign-in

- No sign-in, external account, or Nimi PC connection is required to open Wealthfolio, manage accounts and holdings, log activities, import CSV statements, or inspect valuations and net worth.
- Connecting to Nimi PC is requested only on demand when you run **AI Portfolio Analyst** (`analyst` text generation slot) or click **Find Ledgers** / **Record in ezBookkeeping**. Configure AI models in Nimi Center and manage cross-app permissions in Nimi Home → Integrations.

## Data and storage

- Your portfolio data is stored locally inside your OS user / Nimi host installation profile under `wealthfolio-data/`:
  - `wealthfolio-data/wealthfolio.db` (configured `WF_DB_PATH`) and `wealthfolio-data/profiles/<profile-id>/app.db`: Local SQLite database storing accounts, assets, holdings snapshots, activities, market quotes, exchange rates, goals, allocation targets, and settings.
  - `wealthfolio-data/secret.key`, `wealthfolio-data/secrets.json`, `wealthfolio-data/profiles.json`: Local master key, encrypted provider credential vault, and profile registry metadata for the embedded loopback `wealthfolio-server` process.
  - `wealthfolio-data/backups/` and `wealthfolio-data/addons/`: Local SQLite snapshots and optional installed addons.
- **Database encryption notice**: This native local build compiles `wealthfolio-server` with **plain unencrypted bundled SQLite** (without SQLCipher/vendored OpenSSL). Your `wealthfolio.db` file is stored unencrypted on local disk protected by your OS user account permissions, and password-protected `.wfbackup` SQLCipher archives and database-at-rest SQLCipher conversion commands fail closed rather than creating unencrypted files under an encryption label. Optional third-party provider secrets saved in `secrets.json` are still encrypted at rest using the local `secret.key`.
- **Network behavior**: The embedded `wealthfolio-server` listens exclusively on `127.0.0.1` on an ephemeral loopback port. When you trigger market data or quote syncing for market-priced symbols, `wealthfolio-server` contacts configured market-data providers (such as Yahoo Finance) directly over HTTPS. You can also use manual pricing modes to stay offline.
- When you invoke **AI Portfolio Analyst**, only the summarized portfolio snapshot and your prompt are sent to the model you selected in Nimi Runtime.

## Limits and help

- AI Portfolio Analyst output is informational only and does not constitute licensed financial, tax, or investment advice.
- SQLCipher database-at-rest encryption and password-protected `.wfbackup` portable archives are not enabled in this plain-SQLite local build; use standard plaintext `.db` backups or OS-level disk encryption (BitLocker / FileVault) for at-rest protection.
- Syncing cashflows to ezBookkeeping requires ezBookkeeping to be open in Nimi with integration permission granted.
- Adapted from the AGPL-3.0-licensed [Wealthfolio](https://github.com/afadil/wealthfolio) project by Ayoub Fadil (`afadil`) and contributors. Wealthfolio is a trademark of Teymz Inc. Report Nimi adaptation issues at [nimiplatform/wealthfolio](https://github.com/nimiplatform/wealthfolio/issues).
