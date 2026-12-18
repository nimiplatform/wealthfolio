import {
  ArrowLeftRight,
  Eye,
  EyeOff,
  LayoutDashboard,
  Moon,
  PieChart,
  Sun,
  SunMoon,
  Target,
} from 'lucide-react';
import { formatCurrency } from '@/lib/portfolio-math';
import type { AppView, ThemePreference } from '@/lib/types';
import { WealthfolioLogo } from './WealthfolioLogo';

interface SidebarProps {
  readonly activeView: AppView;
  readonly onSelectView: (view: AppView) => void;
  readonly netWorth: number;
  readonly baseCurrency: string;
  readonly accountCount: number;
  readonly activityCount: number;
  readonly theme: ThemePreference;
  readonly onCycleTheme: () => void;
  readonly privacyMode: boolean;
  readonly onTogglePrivacy: () => void;
}

const NAV_ITEMS: readonly {
  readonly id: AppView;
  readonly label: string;
  readonly testId: string;
  readonly Icon: typeof LayoutDashboard;
}[] = [
  {
    id: 'dashboard',
    label: 'Overview',
    testId: 'wealthfolio-nav-dashboard',
    Icon: LayoutDashboard,
  },
  {
    id: 'holdings',
    label: 'Accounts & Holdings',
    testId: 'wealthfolio-nav-holdings',
    Icon: PieChart,
  },
  {
    id: 'activity',
    label: 'Activity Ledger',
    testId: 'wealthfolio-nav-activity',
    Icon: ArrowLeftRight,
  },
  {
    id: 'goals',
    label: 'Goals & Rebalance',
    testId: 'wealthfolio-nav-goals',
    Icon: Target,
  },
];

export function Sidebar({
  activeView,
  onSelectView,
  netWorth,
  baseCurrency,
  accountCount,
  activityCount,
  theme,
  onCycleTheme,
  privacyMode,
  onTogglePrivacy,
}: SidebarProps) {
  const ThemeIcon = theme === 'dark' ? Moon : theme === 'light' ? Sun : SunMoon;
  const themeLabel =
    theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : 'Auto';

  return (
    <aside
      className="flex w-full shrink-0 flex-col border-b lg:w-64 lg:border-b-0 lg:border-r"
      style={{
        backgroundColor: 'var(--wf-bg)',
        borderColor: 'var(--wf-border)',
      }}
    >
      <div className="flex items-center justify-between px-4 py-4 lg:px-5 lg:py-5">
        <WealthfolioLogo />
        <div className="flex items-center gap-1 lg:hidden">
          <button
            type="button"
            onClick={onTogglePrivacy}
            className="wf-btn-secondary flex h-8 w-8 items-center justify-center rounded-lg"
            title={privacyMode ? 'Show balances' : 'Hide balances'}
            aria-label={privacyMode ? 'Show balances' : 'Hide balances'}
          >
            {privacyMode ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={onCycleTheme}
            className="wf-btn-secondary flex h-8 w-8 items-center justify-center rounded-lg"
            title={`Theme: ${themeLabel}`}
            aria-label={`Switch theme (current: ${themeLabel})`}
          >
            <ThemeIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      <nav
        className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:px-3.5"
        aria-label="Primary portfolio navigation"
      >
        {NAV_ITEMS.map(({ id, label, testId, Icon }) => {
          const isActive = activeView === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={testId}
              onClick={() => onSelectView(id)}
              aria-current={isActive ? 'page' : undefined}
              className="flex shrink-0 items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm font-medium transition-colors"
              style={{
                backgroundColor: isActive ? 'var(--wf-surface)' : 'transparent',
                color: isActive ? 'var(--wf-fg)' : 'var(--wf-muted)',
                boxShadow: isActive ? 'var(--wf-shadow-card)' : 'none',
                border: isActive ? '1px solid var(--wf-border)' : '1px solid transparent',
              }}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" />
                <span>{label}</span>
              </span>
              {id === 'holdings' && (
                <span
                  className="hidden rounded-full px-1.5 py-0.5 text-[11px] tabular-nums lg:inline-block"
                  style={{
                    backgroundColor: 'var(--wf-subtle)',
                    color: 'var(--wf-muted)',
                  }}
                >
                  {accountCount}
                </span>
              )}
              {id === 'activity' && (
                <span
                  data-testid="wealthfolio-activity-count"
                  className="inline-block rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums"
                  style={{
                    backgroundColor: 'var(--wf-subtle)',
                    color: 'var(--wf-fg)',
                  }}
                >
                  {activityCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div
        className="hidden border-t px-4 py-4 lg:block"
        style={{ borderColor: 'var(--wf-border)' }}
      >
        <div
          className="mb-3 rounded-xl p-3"
          style={{
            backgroundColor: 'var(--wf-surface)',
            border: '1px solid var(--wf-border)',
          }}
        >
          <div className="text-[11px] font-medium uppercase tracking-wider" style={{ color: 'var(--wf-muted)' }}>
            Total Net Worth
          </div>
          <div
            data-testid={activeView !== 'dashboard' ? 'wealthfolio-net-worth' : undefined}
            className="mt-0.5 text-lg font-semibold tracking-tight tabular-nums"
            style={{ color: 'var(--wf-fg)' }}
          >
            {formatCurrency(netWorth, baseCurrency, privacyMode)}
          </div>
          <div className="mt-1 text-[11px]" style={{ color: 'var(--wf-muted)' }}>
            Stored locally on this device
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePrivacy}
            className="wf-btn-secondary flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium"
            aria-pressed={privacyMode}
          >
            {privacyMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span>{privacyMode ? 'Hidden' : 'Privacy'}</span>
          </button>
          <button
            type="button"
            onClick={onCycleTheme}
            className="wf-btn-secondary flex flex-1 items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-medium"
          >
            <ThemeIcon className="h-3.5 w-3.5" />
            <span>{themeLabel}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
