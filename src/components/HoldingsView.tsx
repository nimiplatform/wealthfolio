import { useMemo, useState } from 'react';
import { Check, Pencil, Plus, Search, X } from 'lucide-react';
import {
  ASSET_CLASS_COLORS,
  formatCurrency,
  formatPercent,
  formatSignedCurrency,
} from '@/lib/portfolio-math';
import {
  ASSET_CLASSES,
  type AssetClass,
  type ComputedHolding,
  type PortfolioSummary,
} from '@/lib/types';

interface HoldingsViewProps {
  readonly summary: PortfolioSummary;
  readonly privacyMode: boolean;
  readonly onUpdateQuotePrice: (symbol: string, newPrice: number) => void;
  readonly onOpenAddAccount: () => void;
  readonly onQuickTradeForHolding: (holding: ComputedHolding) => void;
}

export function HoldingsView({
  summary,
  privacyMode,
  onUpdateQuotePrice,
  onOpenAddAccount,
  onQuickTradeForHolding,
}: HoldingsViewProps) {
  const [selectedAccountId, setSelectedAccountId] = useState<string>('ALL');
  const [selectedClass, setSelectedClass] = useState<AssetClass | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [editingSymbol, setEditingSymbol] = useState<string | null>(null);
  const [draftPrice, setDraftPrice] = useState('');

  const filteredHoldings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summary.holdings.filter((h) => {
      if (selectedAccountId !== 'ALL' && h.accountId !== selectedAccountId) return false;
      if (selectedClass !== 'ALL' && h.assetClass !== selectedClass) return false;
      if (
        q &&
        !h.symbol.toLowerCase().includes(q) &&
        !h.name.toLowerCase().includes(q) &&
        !h.accountName.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [summary.holdings, selectedAccountId, selectedClass, search]);

  const startPriceEdit = (h: ComputedHolding) => {
    setEditingSymbol(h.symbol);
    setDraftPrice(String(h.marketPrice));
  };

  const commitPriceEdit = (symbol: string) => {
    const parsed = Number(draftPrice);
    if (Number.isFinite(parsed) && parsed > 0) {
      onUpdateQuotePrice(symbol, parsed);
    }
    setEditingSymbol(null);
  };

  return (
    <div className="space-y-6" data-testid="wealthfolio-holdings-view">
      {/* Account selector cards */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
            Accounts &amp; Holdings
          </h2>
          <p className="text-xs" style={{ color: 'var(--wf-muted)' }}>
            Live weighted-average cost basis, unrealized P&amp;L, portfolio weight, and target asset-class drift.
          </p>
        </div>
        <button
          type="button"
          data-testid="wealthfolio-add-account-btn"
          onClick={onOpenAddAccount}
          className="wf-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Account
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <button
          type="button"
          onClick={() => setSelectedAccountId('ALL')}
          className="wf-card p-3.5 text-left transition-all"
          style={{
            borderColor:
              selectedAccountId === 'ALL' ? 'var(--wf-gold)' : 'var(--wf-border)',
          }}
        >
          <div className="text-[11px] font-medium" style={{ color: 'var(--wf-muted)' }}>
            All Accounts ({summary.accounts.length})
          </div>
          <div className="mt-1 text-lg font-semibold tabular-nums" style={{ color: 'var(--wf-fg)' }}>
            {formatCurrency(summary.netWorth, summary.baseCurrency, privacyMode)}
          </div>
          <div className="mt-1 text-[11px] tabular-nums" style={{ color: 'var(--wf-muted)' }}>
            {summary.holdings.length} positions
          </div>
        </button>

        {summary.accounts.map((acc) => {
          const isSelected = selectedAccountId === acc.account.id;
          return (
            <button
              key={acc.account.id}
              type="button"
              onClick={() => setSelectedAccountId(acc.account.id)}
              className="wf-card p-3.5 text-left transition-all"
              style={{
                borderColor: isSelected ? 'var(--wf-gold)' : 'var(--wf-border)',
              }}
            >
              <div className="truncate text-[11px] font-medium" style={{ color: 'var(--wf-muted)' }}>
                {acc.account.type}
              </div>
              <div className="mt-0.5 truncate text-xs font-semibold" style={{ color: 'var(--wf-fg)' }}>
                {acc.account.name}
              </div>
              <div className="mt-1.5 text-base font-semibold tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                {formatCurrency(acc.totalValue, acc.account.currency, privacyMode)}
              </div>
              <div className="mt-0.5 flex items-center justify-between text-[11px] tabular-nums">
                <span style={{ color: 'var(--wf-muted)' }}>
                  Cash {formatCurrency(acc.cashBalance, acc.account.currency, privacyMode)}
                </span>
                {acc.investedCostBasis > 0 && (
                  <span style={{ color: acc.unrealizedGain >= 0 ? 'var(--wf-gain)' : 'var(--wf-loss)' }}>
                    {formatPercent(acc.unrealizedGainPct, true)}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Filters bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', ...ASSET_CLASSES] as const).map((cls) => {
            const active = selectedClass === cls;
            return (
              <button
                key={cls}
                type="button"
                onClick={() => setSelectedClass(cls)}
                className="rounded-full px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  backgroundColor: active ? 'var(--wf-primary)' : 'var(--wf-surface)',
                  color: active ? 'var(--wf-primary-fg)' : 'var(--wf-muted)',
                  border: `1px solid ${active ? 'var(--wf-primary)' : 'var(--wf-border)'}`,
                }}
              >
                {cls === 'ALL' ? 'All Classes' : cls}
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2"
            style={{ color: 'var(--wf-muted)' }}
          />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter symbol, asset, account..."
            className="wf-input w-full rounded-xl py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
      </div>

      {/* Holdings table */}
      <div className="wf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr
                className="border-b text-[11px] uppercase tracking-wider"
                style={{
                  borderColor: 'var(--wf-border)',
                  backgroundColor: 'var(--wf-subtle)',
                  color: 'var(--wf-muted)',
                }}
              >
                <th className="px-4 py-3 font-semibold">Holding</th>
                <th className="px-3 py-3 font-semibold">Class</th>
                <th className="px-3 py-3 text-right font-semibold">Shares</th>
                <th className="px-3 py-3 text-right font-semibold">Avg Cost</th>
                <th className="px-3 py-3 text-right font-semibold">Market Price</th>
                <th className="px-3 py-3 text-right font-semibold">Market Value</th>
                <th className="px-3 py-3 text-right font-semibold">Unrealized Gain</th>
                <th className="px-3 py-3 text-right font-semibold">Weight</th>
                <th className="px-3 py-3 text-right font-semibold">Class Drift</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--wf-border)' }}>
              {filteredHoldings.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-10 text-center" style={{ color: 'var(--wf-muted)' }}>
                    No holdings match your current filter.
                  </td>
                </tr>
              ) : (
                filteredHoldings.map((h) => {
                  const classColor = ASSET_CLASS_COLORS[h.assetClass]?.cssVar ?? 'var(--wf-muted)';
                  const gainPos = h.unrealizedGain >= 0;
                  const driftAbs = Math.abs(h.classDriftPct);
                  const driftPillClass =
                    driftAbs <= 1
                      ? ''
                      : h.classDriftPct > 0
                        ? 'wf-warn-pill'
                        : 'wf-gain-pill';
                  const isEditingThis = editingSymbol === h.symbol && !h.isCash;

                  return (
                    <tr
                      key={h.id}
                      data-testid="wealthfolio-holding-row"
                      className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                            {h.symbol}
                          </span>
                        </div>
                        <div className="max-w-[200px] truncate text-[11px]" style={{ color: 'var(--wf-muted)' }}>
                          {h.name}
                        </div>
                        <div className="text-[10px]" style={{ color: 'var(--wf-muted)' }}>
                          {h.accountName}
                        </div>
                      </td>

                      <td className="px-3 py-3">
                        <span
                          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                          style={{
                            backgroundColor: 'var(--wf-subtle)',
                            color: 'var(--wf-fg)',
                          }}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: classColor }}
                          />
                          {h.assetClass}
                        </span>
                      </td>

                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                        {h.isCash
                          ? '—'
                          : h.quantity.toLocaleString('en-US', {
                              maximumFractionDigits: 4,
                            })}
                      </td>

                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                        {h.isCash ? '—' : formatCurrency(h.avgCost, h.currency, privacyMode)}
                      </td>

                      <td className="px-3 py-3 text-right tabular-nums">
                        {h.isCash ? (
                          <span style={{ color: 'var(--wf-muted)' }}>$1.00</span>
                        ) : isEditingThis ? (
                          <div className="inline-flex items-center justify-end gap-1">
                            <input
                              type="number"
                              step="any"
                              value={draftPrice}
                              onChange={(e) => setDraftPrice(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitPriceEdit(h.symbol);
                                if (e.key === 'Escape') setEditingSymbol(null);
                              }}
                              aria-label={`Edit price for ${h.symbol}`}
                              className="wf-input w-22 rounded-lg px-2 py-1 text-right text-xs tabular-nums"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => commitPriceEdit(h.symbol)}
                              className="rounded-md p-1"
                              style={{ color: 'var(--wf-gain)' }}
                              aria-label="Save price"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingSymbol(null)}
                              className="rounded-md p-1"
                              style={{ color: 'var(--wf-muted)' }}
                              aria-label="Cancel price edit"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startPriceEdit(h)}
                            className="group inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 hover:underline"
                            style={{ color: 'var(--wf-fg)' }}
                            title="Click to update local market quote"
                          >
                            <span>{formatCurrency(h.marketPrice, h.currency, privacyMode)}</span>
                            <Pencil className="h-3 w-3 opacity-40 group-hover:opacity-100" />
                          </button>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right font-semibold tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                        {formatCurrency(h.marketValue, h.currency, privacyMode)}
                        <div className="text-[10px] font-normal" style={{ color: 'var(--wf-muted)' }}>
                          Cost {formatCurrency(h.costBasis, h.currency, privacyMode)}
                        </div>
                      </td>

                      <td className="px-3 py-3 text-right tabular-nums">
                        {h.isCash ? (
                          <span style={{ color: 'var(--wf-muted)' }}>—</span>
                        ) : (
                          <div style={{ color: gainPos ? 'var(--wf-gain)' : 'var(--wf-loss)' }}>
                            <div className="font-semibold">
                              {formatSignedCurrency(h.unrealizedGain, h.currency, privacyMode)}
                            </div>
                            <div className="text-[10px]">
                              {formatPercent(h.unrealizedGainPct, true)}
                            </div>
                          </div>
                        )}
                      </td>

                      <td className="px-3 py-3 text-right font-medium tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                        {h.weightPct.toFixed(1)}%
                      </td>

                      <td className="px-3 py-3 text-right tabular-nums">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${driftPillClass}`}
                          style={
                            !driftPillClass
                              ? { backgroundColor: 'var(--wf-subtle)', color: 'var(--wf-muted)' }
                              : undefined
                          }
                          title={`${h.assetClass}: Actual ${h.classActualPct.toFixed(1)}% vs Target ${h.classTargetPct.toFixed(1)}%`}
                        >
                          {h.classDriftPct > 0 ? '+' : ''}
                          {h.classDriftPct.toFixed(1)}%
                        </span>
                      </td>

                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => onQuickTradeForHolding(h)}
                          className="wf-btn-secondary rounded-lg px-2.5 py-1 text-[11px] font-medium"
                        >
                          {h.isCash ? 'Cashflow' : 'Trade'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
