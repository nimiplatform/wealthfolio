import { useState } from 'react';
import { X } from 'lucide-react';
import { createId } from '@/lib/portfolio-math';
import type { Account, FinancialGoal } from '@/lib/types';

interface GoalModalProps {
  readonly accounts: readonly Account[];
  readonly onClose: () => void;
  readonly onSave: (goal: FinancialGoal) => void;
}

export function GoalModal({ accounts, onClose, onSave }: GoalModalProps) {
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('50000');
  const [targetDate, setTargetDate] = useState('2030-12-31');
  const [monthlyContribution, setMonthlyContribution] = useState('1000');
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [notes, setNotes] = useState('');

  const toggleAccount = (id: string) => {
    setSelectedAccounts((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number(targetAmount);
    if (!name.trim() || !Number.isFinite(target) || target <= 0) return;

    onSave({
      id: createId('goal'),
      name: name.trim(),
      targetAmount: target,
      targetDate: targetDate || '2030-12-31',
      monthlyContribution: Math.max(0, Number(monthlyContribution) || 0),
      linkedAccountIds: selectedAccounts,
      notes: notes.trim(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Add Financial Goal"
    >
      <div
        className="wf-card w-full max-w-md p-6"
        style={{ backgroundColor: 'var(--wf-surface)', boxShadow: 'var(--wf-shadow-overlay)' }}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold" style={{ color: 'var(--wf-fg)' }}>
            Add Financial Goal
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
              Goal Name
            </span>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. College 529 Fund"
              className="wf-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Target Amount (USD)
              </span>
              <input
                type="number"
                min={1}
                step="any"
                required
                value={targetAmount}
                onChange={(e) => setTargetAmount(e.target.value)}
                className="wf-input w-full rounded-xl px-3 py-2 text-right text-xs tabular-nums"
              />
            </label>

            <label className="space-y-1">
              <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
                Target Date
              </span>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="wf-input w-full rounded-xl px-3 py-2 text-xs"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Monthly Contribution (USD)
            </span>
            <input
              type="number"
              min={0}
              step="any"
              value={monthlyContribution}
              onChange={(e) => setMonthlyContribution(e.target.value)}
              className="wf-input w-full rounded-xl px-3 py-2 text-right text-xs tabular-nums"
            />
          </label>

          <div className="space-y-1.5">
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Linked Accounts (leave unchecked for entire net worth)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {accounts.map((acc) => {
                const checked = selectedAccounts.includes(acc.id);
                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => toggleAccount(acc.id)}
                    className="rounded-full px-2.5 py-1 text-[11px] font-medium"
                    style={{
                      backgroundColor: checked ? 'var(--wf-primary)' : 'var(--wf-subtle)',
                      color: checked ? 'var(--wf-primary-fg)' : 'var(--wf-fg)',
                    }}
                  >
                    {acc.name}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="font-medium" style={{ color: 'var(--wf-muted)' }}>
              Notes
            </span>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional milestone description"
              className="wf-input w-full rounded-xl px-3 py-2 text-xs"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="wf-btn-secondary rounded-xl px-4 py-2 text-xs font-medium">
              Cancel
            </button>
            <button type="submit" className="wf-btn-primary rounded-xl px-4 py-2 text-xs font-semibold">
              Save Goal
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
