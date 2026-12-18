import { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  isEzBookkeepingSyncableActivity,
  syncActivityToEzBookkeeping,
} from '@/lib/nimi-integrations';
import { computeActivityTotal, formatCurrency } from '@/lib/portfolio-math';
import {
  ACTIVITY_TYPES,
  type Account,
  type Activity,
  type ActivityType,
} from '@/lib/types';

interface ActivityViewProps {
  readonly activities: readonly Activity[];
  readonly accounts: readonly Account[];
  readonly baseCurrency: string;
  readonly privacyMode: boolean;
  readonly onOpenAddActivity: () => void;
  readonly onEditActivity: (activity: Activity) => void;
  readonly onDeleteActivity: (id: string) => void;
  readonly onMarkActivitySynced: (id: string, recordedAt: string) => void;
  readonly onExportCsv: () => void;
  readonly onImportCsvText: (csvText: string) => { imported: number; skipped: number; error?: string };
  readonly onExportJson: () => void;
  readonly onImportJsonText: (jsonText: string) => boolean;
  readonly onResetDemo: () => void;
}

const TYPE_STYLES: Readonly<Record<ActivityType, string>> = {
  BUY: 'wf-gain-pill',
  SELL: 'wf-loss-pill',
  DIVIDEND: 'wf-warn-pill',
  DEPOSIT: 'wf-gain-pill',
  WITHDRAWAL: 'wf-loss-pill',
  FEE: 'wf-loss-pill',
};

export function ActivityView({
  activities,
  accounts,
  baseCurrency,
  privacyMode,
  onOpenAddActivity,
  onEditActivity,
  onDeleteActivity,
  onMarkActivitySynced,
  onExportCsv,
  onImportCsvText,
  onExportJson,
  onImportJsonText,
  onResetDemo,
}: ActivityViewProps) {
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState<ActivityType | 'ALL'>('ALL');
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  const csvInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts],
  );

  const sortedAndFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...activities]
      .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
      .filter((act) => {
        if (accountFilter !== 'ALL' && act.accountId !== accountFilter) return false;
        if (typeFilter !== 'ALL' && act.type !== typeFilter) return false;
        if (
          q &&
          !act.symbol.toLowerCase().includes(q) &&
          !act.name.toLowerCase().includes(q) &&
          !act.notes.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
  }, [activities, accountFilter, typeFilter, search]);

  const handleCsvFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = onImportCsvText(String(reader.result ?? ''));
      if (result.error) {
        setBanner({ kind: 'err', text: result.error });
      } else {
        setBanner({
          kind: 'ok',
          text: `Imported ${result.imported} activity ${result.imported === 1 ? 'row' : 'rows'}${result.skipped > 0 ? ` (${result.skipped} skipped)` : ''}.`,
        });
      }
    };
    reader.readAsText(file);
  };

  const handleJsonFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const ok = onImportJsonText(String(reader.result ?? ''));
      setBanner(
        ok
          ? { kind: 'ok', text: 'Portfolio workspace backup restored.' }
          : { kind: 'err', text: 'Invalid Wealthfolio JSON backup file.' },
      );
    };
    reader.readAsText(file);
  };

  const handleSyncEzBookkeeping = async (act: Activity) => {
    setSyncingId(act.id);
    setBanner(null);
    const accountName = accountById.get(act.accountId)?.name ?? act.accountId;
    const outcome = await syncActivityToEzBookkeeping({
      activity: act,
      accountName,
    });
    setSyncingId(null);

    if (outcome.status === 'completed') {
      onMarkActivitySynced(act.id, outcome.entry.recordedAt || new Date().toISOString());
      setBanner({
        kind: 'ok',
        text: `Synced ${act.type} (${formatCurrency(outcome.entry.amount, outcome.entry.currency)}) to ezBookkeeping account "${outcome.entry.accountName}".`,
      });
    } else if (outcome.status === 'connection-required') {
      setBanner({
        kind: 'err',
        text: 'Connect to Nimi PC in Nimi Center to sync entries to ezBookkeeping.',
      });
    } else {
      setBanner({ kind: 'err', text: outcome.message });
    }
  };

  return (
    <div className="space-y-5" data-testid="wealthfolio-activity-view">
      {/* Header & Portability Actions */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
              Activity &amp; Transactions Ledger
            </h2>
            <span
              className="rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums"
              style={{
                backgroundColor: 'var(--wf-subtle)',
                color: 'var(--wf-fg)',
                border: '1px solid var(--wf-border)',
              }}
            >
              {activities.length} entries
            </span>
          </div>
          <p className="mt-0.5 text-xs" style={{ color: 'var(--wf-muted)' }}>
            Log trades, dividends, deposits, withdrawals, and fees. Sync cashflows to ezBookkeeping on demand.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              handleCsvFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <input
            ref={jsonInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              handleJsonFile(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            className="wf-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
          >
            <Upload className="h-3.5 w-3.5" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            className="wf-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={onExportJson}
            className="wf-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
          >
            JSON Backup
          </button>
          <button
            type="button"
            onClick={() => jsonInputRef.current?.click()}
            className="wf-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
          >
            Restore JSON
          </button>
          <button
            type="button"
            onClick={() => {
              onResetDemo();
              setBanner({ kind: 'ok', text: 'Starter demo portfolio restored.' });
            }}
            className="wf-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"
            title="Reset to starter portfolio"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Demo
          </button>
          <button
            type="button"
            data-testid="wealthfolio-add-activity-btn"
            onClick={onOpenAddActivity}
            className="wf-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5" />
            Record Activity
          </button>
        </div>
      </div>

      {banner && (
        <div
          data-testid="wealthfolio-ezbookkeeping-feedback"
          className={`flex items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-xs font-medium ${
            banner.kind === 'ok' ? 'wf-gain-pill' : 'wf-loss-pill'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs underline opacity-80 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Filter strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={accountFilter}
            onChange={(e) => setAccountFilter(e.target.value)}
            aria-label="Filter by account"
            className="wf-input rounded-xl px-3 py-1.5 text-xs"
          >
            <option value="ALL">All Accounts</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name}
              </option>
            ))}
          </select>

          <div className="flex flex-wrap items-center gap-1">
            {(['ALL', ...ACTIVITY_TYPES] as const).map((t) => {
              const active = typeFilter === t;
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className="rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--wf-primary)' : 'var(--wf-surface)',
                    color: active ? 'var(--wf-primary-fg)' : 'var(--wf-muted)',
                    border: `1px solid ${active ? 'var(--wf-primary)' : 'var(--wf-border)'}`,
                  }}
                >
                  {t}
                </button>
              );
            })}
          </div>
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
            placeholder="Search symbol or notes..."
            className="wf-input w-full rounded-xl py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
      </div>

      {/* Ledger Table */}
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
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-3 py-3 font-semibold">Type</th>
                <th className="px-3 py-3 font-semibold">Asset / Details</th>
                <th className="px-3 py-3 font-semibold">Account</th>
                <th className="px-3 py-3 text-right font-semibold">Qty</th>
                <th className="px-3 py-3 text-right font-semibold">Unit Price</th>
                <th className="px-3 py-3 text-right font-semibold">Fee</th>
                <th className="px-3 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y" style={{ borderColor: 'var(--wf-border)' }}>
              {sortedAndFiltered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center" style={{ color: 'var(--wf-muted)' }}>
                    No matching activities found.
                  </td>
                </tr>
              ) : (
                sortedAndFiltered.map((act) => {
                  const total = computeActivityTotal(act);
                  const accountName = accountById.get(act.accountId)?.name ?? act.accountId;
                  const canSyncLedger = isEzBookkeepingSyncableActivity(act);
                  const isSyncing = syncingId === act.id;

                  return (
                    <tr
                      key={act.id}
                      data-testid="wealthfolio-activity-row"
                      className="transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.02]"
                    >
                      <td className="px-4 py-3 whitespace-nowrap tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                        {act.date}
                      </td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${TYPE_STYLES[act.type]}`}
                        >
                          {act.type}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold" style={{ color: 'var(--wf-fg)' }}>
                          {act.symbol} <span className="font-normal" style={{ color: 'var(--wf-muted)' }}>· {act.name}</span>
                        </div>
                        {act.notes && (
                          <div className="max-w-[260px] truncate text-[11px]" style={{ color: 'var(--wf-muted)' }}>
                            {act.notes}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap" style={{ color: 'var(--wf-muted)' }}>
                        {accountName}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                        {act.quantity.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                        {formatCurrency(act.unitPrice, act.currency || baseCurrency, privacyMode)}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums" style={{ color: 'var(--wf-muted)' }}>
                        {act.fee > 0
                          ? formatCurrency(act.fee, act.currency || baseCurrency, privacyMode)
                          : '—'}
                      </td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums" style={{ color: 'var(--wf-fg)' }}>
                        {formatCurrency(total, act.currency || baseCurrency, privacyMode)}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canSyncLedger && (
                            <button
                              type="button"
                              data-testid="wealthfolio-sync-ezbookkeeping-btn"
                              disabled={isSyncing}
                              onClick={() => void handleSyncEzBookkeeping(act)}
                              className="wf-btn-secondary inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium"
                              title="Record this cashflow in ezBookkeeping via Nimi integration"
                            >
                              {act.syncedToEzBookkeepingAt ? (
                                <CheckCircle2 className="h-3 w-3" style={{ color: 'var(--wf-gain)' }} />
                              ) : (
                                <Send className="h-3 w-3" />
                              )}
                              <span>
                                {isSyncing
                                  ? 'Syncing...'
                                  : act.syncedToEzBookkeepingAt
                                    ? 'Synced'
                                    : 'ezBookkeeping'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onEditActivity(act)}
                            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
                            style={{ color: 'var(--wf-muted)' }}
                            aria-label={`Edit ${act.symbol} activity`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteActivity(act.id)}
                            className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10"
                            style={{ color: 'var(--wf-loss)' }}
                            aria-label={`Delete ${act.symbol} activity`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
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
