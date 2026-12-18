# Wealthfolio

Track investments, net worth, multi-account holdings, dividends, financial goals, and target allocation rebalancing—completely local-first with zero account wall.

## What you can do today

- **Inspect your Portfolio Overview**: Open directly into a rich starter portfolio displaying Net Worth, Total Invested, Unrealized Gain/Loss (dollar amount and percentage), Day Change, Dividends YTD, an interactive Portfolio Performance SVG area chart (`1M` / `3M` / `1Y` / `ALL`), and an Asset Allocation donut chart across Equities, ETFs, Bonds, Crypto, Cash, and Real Estate.
- **Manage Accounts & Holdings**: Track multiple accounts (Taxable Brokerage, Roth IRA / Retirement, Crypto Vault, High-Yield Cash) with live weighted-average cost-basis calculations, editable market quotes, unrealized P&L, portfolio weight %, and target-versus-actual drift %.
- **Log Activity & Import/Export CSV**: Record Buy, Sell, Dividend, Deposit, Withdrawal, and Fee transactions in the Activity Ledger, import or export standard CSV files, and back up or restore your full workspace as JSON.
- **Plan Goals & Rebalancing**: Track financial goals (Financial Independence Target, Emergency Fund, House Down Payment) and tune target asset-class weights with an exact buy/sell rebalancing calculator supporting fresh-cash deployment.
- **Use Nimi AI on demand**:
  - **AI Portfolio Analyst**: Open the on-demand analyst drawer to run a grounded **Portfolio Risk & Rebalance Review** across your actual holdings, drift, and dividend income, or paste a brokerage confirmation note into the **Natural-Language Trade / Dividend Logger** to extract a validated transaction and record it in one click.
- **Connect across local Nimi Apps**:
  - **Provide portfolio summaries (`io.github.nimiplatform.wealthfolio.portfolio.v1`)**: When permitted in Nimi Home Integrations, other local Nimi apps can read your summarized net worth, allocation drift, and holdings.
  - **Sync cashflows to ezBookkeeping**: Send reviewed Dividend, Deposit, Withdrawal, or Fee entries directly to a running ezBookkeeping ledger on demand.

## Setup and sign-in

- No sign-in or Nimi PC connection is required to view dashboards, manage accounts and holdings, log transactions, import/export CSV or JSON backups, or run the rebalancing calculator.
- Connecting to Nimi PC is requested only on demand when you run the **AI Portfolio Analyst** (`portfolio_analyst` text slot) or click **Sync to ezBookkeeping**. AI models are configured in Nimi Center, and cross-app integration permissions are managed under Nimi Home Integrations.

## Data and storage

- Accounts, activities, market quotes, target allocation weights, financial goals, and display preferences are stored locally in your browser's `localStorage` so your portfolio stays private and works offline.
- No third-party cloud database, telemetry, brokerage credential linking, or external market-data API keys are required.
- When you invoke the AI Portfolio Analyst, only the portfolio snapshot or brokerage note you submit is sent through your selected Nimi Runtime model.

## Limits and help

- Market prices are editable locally for offline reliability; live external brokerage syncing and live market quote polling are not bundled.
- AI Portfolio Analyst commentary is informational only and does not constitute licensed financial, tax, or investment advice.
- Syncing transactions to ezBookkeeping requires ezBookkeeping to be open in Nimi with integration permission granted.
- Adapted from the AGPL-3.0-licensed [Wealthfolio](https://github.com/afadil/wealthfolio) project by Ayoub Fadil (`afadil`) and contributors. Wealthfolio is a trademark of Teymz Inc. Report Nimi adaptation issues at [nimiplatform/wealthfolio](https://github.com/nimiplatform/wealthfolio/issues).
