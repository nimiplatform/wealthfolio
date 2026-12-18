import { useState } from 'react';
import { X } from 'lucide-react';
import { computeActivityTotal, createId, formatCurrency, getTodayIso } from '@/lib/portfolio-math';
import {
  ACTIVITY_TYPES,
  ASSET_CLASSES,
  type Account,
  type Activity,
  type ActivityType,
  type AssetClass,
  type AssetQuote,
} from '@/lib/types';

interface ActivityModalProps {
  readonly accounts: readonly Account[];
  readonly quotes: Readonly<Record<string, AssetQuote>>;
  readonly initialActivity?: Activity | null;
  readonly prefill?: Partial<Activity> | null;
  readonly onClose: () => void;
  readonly onSave: (activity: Activity) => void;
}

export function ActivityModal({
  accounts,
  quotes,
  initialActivity,
  prefill,
  onClose,
  onSave,
}: ActivityModalProps) {
  const seed = initialActivity ?? prefill ?? {};
  const [accountId, setAccountId] = useState(seed.accountId || accounts[0]?.id || '');
  const [type, setType] = useState<ActivityType>(seed.type ?? 'BUY');
  const [date, setDate] = useState(seed.date || getTodayIso());
  const [symbol, setSymbol] = useState(seed.symbol || 'VTI');
  const [name, setName] = useState(seed.name || 'Vanguard Total Stock Market ETF');
  const [assetClass, setAssetClass] = useState<AssetClass>(seed.assetClass ?? 'ETFs');
  const [quantity, setQuantity] = useState(String(seed.quantity ?? 10));
  const [unitPrice, setUnitPrice] = useState(String(seed.unitPrice ?? 285));
  const [fee, setFee] = useState(String(seed.fee ?? 0));
  const [notes, setNotes] = useState(seed.notes ?? '');
  const [error, setError] = useState<string | null>(null);

  const isCashType = type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'FEE';

  const handleSymbolChange = (raw: string) => {
    const upper = raw.toUpperCase();
    setSymbol(upper);
    const known = quotes[upper];
    if (known) {
      setName(known.name);
      setAssetClass(known.assetClass);
      setUnitPrice(String(known.price));
    }
  };

  const handleTypeChange = (nextType: ActivityType) => {
    setType(nextType);
    if (nextType === 'DEPOSIT' || nextType === 'WITHDRAWAL' || nextType === 'FEE') {
      setSymbol('CASH');
      setAssetClass('Cash');
      setQuantity('1');
      if (nextType === 'DEPOSIT') setName('Cash Deposit');
      if (nextType === 'WITHDRAWAL') setName('Cash Withdrawal');
      if (nextType === 'FEE') setName('Account Fee');
    }
  };

  const previewTotal = computeActivityTotal({
    type,
    quantity: Number(quantity) || 0,
    unitPrice: Number(unitPrice) || 0,
    fee: Number(fee) || 0,
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const qtyNum = Number(quantity);
    const priceNum = Number(unitPrice);
    const feeNum = Number(fee) || 0;
    const cleanSymbol = (symbol.trim() || (isCashType ? 'CASH' : '')).toUpperCase();

    if (!accountId) {
      setError('Select an account.');
      return;
    }
    if (!cleanSymbol) {
      setError('Enter a ticker symbol or CASH.');
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError('Quantity must be greater than zero.');
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      setError('Unit price must be zero or positive.');
      return;
    }

    const account = accounts.find((a) => a.id === accountId);
    onSave({
      id: initialActivity?.id ?? createId('act'),
      accountId,
      type,
      date: date || getTodayIso(),
      symbol: cleanSymbol,
      name: name.trim() || cleanSymbol,
      assetClass,
      quantity: qtyNum,
      unitPrice: priceNum,
      fee: Math.max(0, feeNum),
      currency: account?.currency || 'USD',
      notes: notes.trim(),
      syncedToEzBookkeepingAt: initialActivity?.syncedToEzBookkeepingAt,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={initialActivity ? 'Edit Activity' : 'Record Activity'}
    >
      <div
        className="wf-card w-full max-w-lg p-6"
        style={{ backgroundColor: 'var(--wf-surface)', boxShadow: 'var(--wf-shadow-overlay)' }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold" style={{ color: 'var(--wf-fg)' }}>
            {initialActivity ? 'Edit Activity' : 'Record Activity'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5"
            style={{ color: 'var(--wf-muted)' }}
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Activity Type
              </span>
              <select
                value={type}
                onChange={(e) => handleTypeChange(e.target.value as ActivityType)}
                className="wf-input w-full rounded-xl px-3 py-2 text-xs font-semibold"
              >
                {ACTIVITY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Date
              </span>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="wf-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Account
            </span>
            <select
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
              className="wf-input w-full rounded-xl px-3 py-2 text-xs"
            >
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name} ({acc.type})
                </option>
              ))}
            </select>
          </label>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Symbol
              </span>
              <input
                type="text"
                value={symbol}
                onChange={(e) => handleSymbolChange(e.target.value)}
                placeholder="VTI"
                className="wf-input w-full rounded-xl px-3 py-2 text-xs uppercase"
              />
            </label>

            <label className="col-span-2 space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Asset Name
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Vanguard Total Stock Market ETF"
                className="wf-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </label>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <label className="col-span-2 space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Asset Class
              </span>
              <select
                value={assetClass}
                onChange={(e) => setAssetClass(e.target.value as AssetClass)}
                className="wf-input w-full rounded-xl px-3 py-2 text-xs"
              >
                {ASSET_CLASSES.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                {isCashType ? 'Units' : 'Quantity'}
              </span>
              <input
                type="number"
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="wf-input w-full rounded-xl px-3 py-2 text-right text-xs tabular-nums"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                {isCashType ? 'Amount' : 'Unit Price'}
              </span>
              <input
                type="number"
                step="any"
                value={unitPrice}
                onChange={(e) => setUnitPrice(e.target.value)}
                className="wf-input w-full rounded-xl px-3 py-2 text-right text-xs tabular-nums"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Fee / Commission
              </span>
              <input
                type="number"
                step="any"
                min={0}
                value={fee}
                onChange={(e) => setFee(e.target.value)}
                className="wf-input w-full rounded-xl px-3 py-2 text-right text-xs tabular-nums"
              />
            </label>

            <label className="col-span-2 space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Notes
              </span>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional memo..."
                className="wf-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </label>
          </div>

          {error && (
            <div className="wf-loss-pill rounded-xl px-3 py-2 text-xs font-medium">{error}</div>
          )}

          <div
            className="flex items-center justify-between rounded-xl px-4 py-3"
            style={{ backgroundColor: 'var(--wf-subtle)' }}
          >
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Net Transaction Total
            </span>
            <span className="text-sm font-semibold tabular-nums" style={{ color: 'var(--wf-fg)' }}>
              {formatCurrency(previewTotal)}
            </span>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="wf-btn-secondary rounded-xl px-4 py-2 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-testid="wealthfolio-save-activity-btn"
              className="wf-btn-primary rounded-xl px-4 py-2 text-xs font-semibold"
            >
              {initialActivity ? 'Save Changes' : 'Record Activity'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
