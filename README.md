# Wealthfolio (Nimi App Adaptation)

Local-first private investment & portfolio tracker adapted from [afadil/wealthfolio](https://github.com/afadil/wealthfolio) for the Nimi App ecosystem (`managed-web` + `web`).

## Highlights

- **Portfolio Overview Dashboard**: Net Worth, Total Invested, Unrealized Gain/Loss, Day Change, Dividends YTD, interactive SVG Portfolio Performance area chart (`1M` / `3M` / `1Y` / `ALL`), and Asset Allocation donut chart (`Equities`, `ETFs`, `Bonds`, `Crypto`, `Cash`, `Real Estate`).
- **Accounts & Holdings**: Multi-account portfolio tracking (Taxable Brokerage, Roth IRA, Crypto Vault, High-Yield Cash) with weighted-average cost basis, inline price editing, unrealized P&L, portfolio weights, and target-vs-actual drift %.
- **Activity Ledger & Portability**: `BUY`, `SELL`, `DIVIDEND`, `DEPOSIT`, `WITHDRAWAL`, and `FEE` entries with CSV import/export and JSON workspace backup/restore stored locally in `localStorage`.
- **Goals & Rebalancing Calculator**: Financial goals progress tracking and exact target-allocation rebalance deltas (full rebalance or fresh-cash buy-only deployment).
- **On-Demand AI Portfolio Analyst (`portfolio_analyst`)**: Streams grounded portfolio risk & rebalance reviews and parses natural-language brokerage trade/dividend notes into 1-click activity entries via `@nimiplatform/app-shell`.
- **Cross-App Local Integrations**:
  - Provides `io.github.nimiplatform.wealthfolio.portfolio.v1` (`portfolio.get_summary`, `portfolio.list_holdings`).
  - Consumes `io.github.nimiplatform.ezbookkeeping.ledger.v1` (`ledger.record_transaction`) on demand for Dividend, Deposit, Withdrawal, and Fee entries.

## Development

```bash
pnpm install
pnpm run sync
pnpm run dev:renderer   # Vite dev server on http://127.0.0.1:4462
pnpm run typecheck
pnpm run test:app
pnpm run build
pnpm run build:web
pnpm run check
pnpm run pack
```

## License & Attribution

Licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](./LICENSE).

Based on [Wealthfolio](https://github.com/afadil/wealthfolio) by Ayoub Fadil (`afadil`) and Wealthfolio contributors. Wealthfolio is a trademark of Teymz Inc.; see [TRADEMARKS.md](./TRADEMARKS.md).
