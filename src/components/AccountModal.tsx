import { useState } from 'react';
import { X } from 'lucide-react';
import { createId } from '@/lib/portfolio-math';
import { ACCOUNT_TYPES, type Account, type AccountType } from '@/lib/types';

interface AccountModalProps {
  readonly onClose: () => void;
  readonly onSave: (account: Account, initialDeposit: number) => void;
}

export function AccountModal({ onClose, onSave }: AccountModalProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<AccountType>('Taxable Brokerage');
  const [institution, setInstitution] = useState('');
  const [initialDeposit, setInitialDeposit] = useState('0');
  const [notes, setNotes] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave(
      {
        id: createId('acc'),
        name: name.trim(),
        type,
        institution: institution.trim() || 'Self-Managed',
        currency: 'USD',
        notes: notes.trim(),
      },
      Math.max(0, Number(initialDeposit) || 0),
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Add Account"
    >
      <div
        className="wf-card w-full max-w-md p-6"
        style={{ backgroundColor: 'var(--wf-surface)', boxShadow: 'var(--wf-shadow-overlay)' }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold" style={{ color: 'var(--wf-fg)' }}>
            Add Investment Account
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

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Account Name
            </span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Schwab Solo 401(k)"
              className="wf-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Account Type
              </span>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as AccountType)}
                className="wf-input w-full rounded-xl px-3 py-2 text-xs"
              >
                {ACCOUNT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Institution
              </span>
              <input
                type="text"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="Charles Schwab"
                className="wf-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Opening Cash Deposit (USD)
            </span>
            <input
              type="number"
              min={0}
              step="any"
              value={initialDeposit}
              onChange={(e) => setInitialDeposit(e.target.value)}
              className="wf-input w-full rounded-xl px-3 py-2 text-right text-xs tabular-nums"
            />
          </label>

          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Notes
            </span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional description"
              className="wf-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="wf-btn-secondary rounded-xl px-4 py-2 text-xs font-medium">
              Cancel
            </button>
            <button type="submit" className="wf-btn-primary rounded-xl px-4 py-2 text-xs font-semibold">
              Create Account
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
