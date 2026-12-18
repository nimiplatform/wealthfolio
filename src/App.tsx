import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import { AccountModal } from '@/components/AccountModal';
import { ActivityModal } from '@/components/ActivityModal';
import { ActivityView } from '@/components/ActivityView';
import { AiAnalystDrawer } from '@/components/AiAnalystDrawer';
import { DashboardView } from '@/components/DashboardView';
import { GoalModal } from '@/components/GoalModal';
import { GoalsRebalanceView } from '@/components/GoalsRebalanceView';
import { HoldingsView } from '@/components/HoldingsView';
import { Sidebar } from '@/components/Sidebar';
import { exportActivitiesToCsv, parseActivitiesFromCsv } from '@/lib/csv';
import { attachPassiveNimiLifecycle } from '@/lib/nimi-adapter';
import { attachWealthfolioIntegrationProvider } from '@/lib/nimi-integrations';
import {
  computePortfolioSummary,
  createId,
  getTodayIso,
  round2,
} from '@/lib/portfolio-math';
import { createStarterWorkspace } from '@/lib/starter-data';
import {
  loadWorkspace,
  parseWorkspaceJson,
  saveWorkspace,
  serializeWorkspaceJson,
} from '@/lib/storage';
import type {
  Account,
  Activity,
  AppView,
  ComputedHolding,
  FinancialGoal,
  PortfolioTimeframe,
  TargetAllocation,
  ThemePreference,
  WealthfolioWorkspace,
} from '@/lib/types';

function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const VIEW_HEADERS: Readonly<
  Record<AppView, { readonly title: string; readonly subtitle: string }>
> = {
  dashboard: {
    title: 'Portfolio Overview',
    subtitle: 'Private net worth, performance, allocation, and dividend snapshot.',
  },
  holdings: {
    title: 'Accounts & Holdings',
    subtitle: 'Multi-account positions, cost basis, live quotes, and target drift.',
  },
  activity: {
    title: 'Activity Ledger',
    subtitle: 'Trades, dividends, cashflows, CSV portability, and ezBookkeeping sync.',
  },
  goals: {
    title: 'Goals & Rebalancing',
    subtitle: 'Financial milestones and exact buy/sell target allocation calculator.',
  },
};

export function App() {
  const [workspace, setWorkspace] = useState<WealthfolioWorkspace>(() => loadWorkspace());
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [timeframe, setTimeframe] = useState<PortfolioTimeframe>('1Y');

  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [activityModalOpen, setActivityModalOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState<Activity | null>(null);
  const [prefillActivity, setPrefillActivity] = useState<Partial<Activity> | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [goalModalOpen, setGoalModalOpen] = useState(false);

  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;

  const aiAbortRef = useRef<(() => void) | null>(null);

  const registerAbortHandler = useCallback((fn: (() => void) | null) => {
    aiAbortRef.current = fn;
  }, []);

  // Persist locally on every workspace change
  useEffect(() => {
    saveWorkspace(workspace);
  }, [workspace]);

  // Apply light/dark theme cleanly respecting 'auto'
  useEffect(() => {
    const pref = workspace.preferences.theme;
    const apply = () => {
      const resolved =
        pref === 'auto'
          ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : pref;
      document.documentElement.dataset.theme = resolved;
    };
    apply();

    if (pref !== 'auto' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => apply();
    media.addEventListener?.('change', listener);
    return () => media.removeEventListener?.('change', listener);
  }, [workspace.preferences.theme]);

  // Passive Nimi lifecycle & integration.provide provider (zero startup prompts, never wipes local portfolio)
  useEffect(() => {
    const detachLifecycle = attachPassiveNimiLifecycle({
      onAbortInFlightWork: () => {
        aiAbortRef.current?.();
      },
    });
    const detachProvider = attachWealthfolioIntegrationProvider({
      readWorkspace: () => workspaceRef.current,
    });
    return () => {
      detachLifecycle();
      detachProvider();
    };
  }, []);

  const summary = useMemo(
    () => computePortfolioSummary(workspace),
    [workspace],
  );

  const upsertActivity = useCallback((activity: Activity) => {
    setWorkspace((prev) => {
      const exists = prev.activities.some((a) => a.id === activity.id);
      const nextActivities = exists
        ? prev.activities.map((a) => (a.id === activity.id ? activity : a))
        : [activity, ...prev.activities];

      // Seed quote for brand-new traded ticker so holdings immediately value it cleanly
      const nextQuotes = { ...prev.quotes };
      if (
        activity.symbol &&
        activity.symbol !== 'CASH' &&
        !nextQuotes[activity.symbol] &&
        activity.unitPrice > 0
      ) {
        nextQuotes[activity.symbol] = {
          symbol: activity.symbol,
          name: activity.name || activity.symbol,
          assetClass: activity.assetClass,
          price: round2(activity.unitPrice),
          prevClose: round2(activity.unitPrice),
          currency: activity.currency || prev.preferences.baseCurrency,
        };
      }

      return {
        ...prev,
        quotes: nextQuotes,
        activities: nextActivities,
      };
    });
  }, []);

  const handleSaveActivityModal = (activity: Activity) => {
    upsertActivity(activity);
    setActivityModalOpen(false);
    setEditingActivity(null);
    setPrefillActivity(null);
  };

  const handleDeleteActivity = (id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      activities: prev.activities.filter((a) => a.id !== id),
    }));
  };

  const handleMarkActivitySynced = (id: string, recordedAt: string) => {
    setWorkspace((prev) => ({
      ...prev,
      activities: prev.activities.map((a) =>
        a.id === id ? { ...a, syncedToEzBookkeepingAt: recordedAt } : a,
      ),
    }));
  };

  const handleUpdateQuotePrice = (symbol: string, newPrice: number) => {
    const upper = symbol.toUpperCase();
    setWorkspace((prev) => {
      const existing = prev.quotes[upper];
      return {
        ...prev,
        quotes: {
          ...prev.quotes,
          [upper]: {
            symbol: upper,
            name: existing?.name ?? upper,
            assetClass: existing?.assetClass ?? 'Equities',
            price: round2(newPrice),
            prevClose: existing?.prevClose ?? round2(newPrice),
            currency: existing?.currency ?? prev.preferences.baseCurrency,
            dividendYieldPct: existing?.dividendYieldPct,
          },
        },
      };
    });
  };

  const handleAddAccount = (account: Account, initialDeposit: number) => {
    setWorkspace((prev) => {
      const nextActivities =
        initialDeposit > 0
          ? [
              {
                id: createId('act'),
                accountId: account.id,
                type: 'DEPOSIT' as const,
                date: getTodayIso(),
                symbol: 'CASH',
                name: 'Opening Deposit',
                assetClass: 'Cash' as const,
                quantity: 1,
                unitPrice: round2(initialDeposit),
                fee: 0,
                currency: account.currency,
                notes: `Initial funding for ${account.name}`,
              },
              ...prev.activities,
            ]
          : prev.activities;
      return {
        ...prev,
        accounts: [...prev.accounts, account],
        activities: nextActivities,
      };
    });
    setAccountModalOpen(false);
  };

  const handleAddGoal = (goal: FinancialGoal) => {
    setWorkspace((prev) => ({
      ...prev,
      goals: [...prev.goals, goal],
    }));
    setGoalModalOpen(false);
  };

  const handleDeleteGoal = (id: string) => {
    setWorkspace((prev) => ({
      ...prev,
      goals: prev.goals.filter((g) => g.id !== id),
    }));
  };

  const handleUpdateTargetAllocation = (next: TargetAllocation) => {
    setWorkspace((prev) => ({
      ...prev,
      targetAllocation: next,
    }));
  };

  const handleUpdateDriftTolerance = (pct: number) => {
    setWorkspace((prev) => ({
      ...prev,
      preferences: { ...prev.preferences, driftTolerancePct: pct },
    }));
  };

  const handleCycleTheme = () => {
    const order: readonly ThemePreference[] = ['auto', 'light', 'dark'];
    setWorkspace((prev) => {
      const next = order[(order.indexOf(prev.preferences.theme) + 1) % order.length];
      return {
        ...prev,
        preferences: { ...prev.preferences, theme: next },
      };
    });
  };

  const handleTogglePrivacy = () => {
    setWorkspace((prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        privacyMode: !prev.preferences.privacyMode,
      },
    }));
  };

  const handleExportCsv = () => {
    const csv = exportActivitiesToCsv(workspace.activities, workspace.accounts);
    triggerFileDownload(`wealthfolio-activities-${getTodayIso()}.csv`, csv, 'text/csv;charset=utf-8');
  };

  const handleImportCsvText = (csvText: string) => {
    const result = parseActivitiesFromCsv(
      csvText,
      workspace.accounts,
      workspace.preferences.baseCurrency,
    );
    if (result.activities.length === 0) {
      return {
        imported: 0,
        skipped: result.skippedRows,
        error: result.errors[0] || 'No valid activities found in CSV.',
      };
    }
    setWorkspace((prev) => {
      const nextQuotes = { ...prev.quotes };
      for (const act of result.activities) {
        if (act.symbol && act.symbol !== 'CASH' && !nextQuotes[act.symbol] && act.unitPrice > 0) {
          nextQuotes[act.symbol] = {
            symbol: act.symbol,
            name: act.name,
            assetClass: act.assetClass,
            price: round2(act.unitPrice),
            prevClose: round2(act.unitPrice),
            currency: act.currency,
          };
        }
      }
      return {
        ...prev,
        quotes: nextQuotes,
        activities: [...result.activities, ...prev.activities],
      };
    });
    return { imported: result.activities.length, skipped: result.skippedRows };
  };

  const handleExportJson = () => {
    const json = serializeWorkspaceJson(workspace);
    triggerFileDownload(
      `wealthfolio-backup-${getTodayIso()}.json`,
      json,
      'application/json;charset=utf-8',
    );
  };

  const handleImportJsonText = (jsonText: string): boolean => {
    const parsed = parseWorkspaceJson(jsonText);
    if (!parsed) return false;
    setWorkspace(parsed);
    return true;
  };

  const handleResetDemo = () => {
    setWorkspace(createStarterWorkspace());
  };

  const handleQuickTradeForHolding = (holding: ComputedHolding) => {
    setEditingActivity(null);
    setPrefillActivity({
      accountId: holding.accountId,
      type: holding.isCash ? 'DEPOSIT' : 'BUY',
      symbol: holding.symbol,
      name: holding.name,
      assetClass: holding.assetClass,
      quantity: holding.isCash ? 1 : 5,
      unitPrice: holding.isCash ? 1000 : holding.marketPrice,
      fee: 0,
    });
    setActivityModalOpen(true);
  };

  const headerMeta = VIEW_HEADERS[activeView];

  return (
    <div
      className="flex min-h-screen flex-col lg:flex-row"
      style={{ backgroundColor: 'var(--wf-bg)', color: 'var(--wf-fg)' }}
    >
      <Sidebar
        activeView={activeView}
        onSelectView={setActiveView}
        netWorth={summary.netWorth}
        baseCurrency={summary.baseCurrency}
        accountCount={summary.accounts.length}
        activityCount={workspace.activities.length}
        theme={workspace.preferences.theme}
        onCycleTheme={handleCycleTheme}
        privacyMode={workspace.preferences.privacyMode}
        onTogglePrivacy={handleTogglePrivacy}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Minimal Product Top Bar */}
        <header
          className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4 backdrop-blur-md lg:px-8"
          style={{
            backgroundColor: 'color-mix(in srgb, var(--wf-bg) 88%, transparent)',
            borderColor: 'var(--wf-border)',
          }}
        >
          <div>
            <h1 className="text-lg font-semibold tracking-tight" style={{ color: 'var(--wf-fg)' }}>
              {headerMeta.title}
            </h1>
            <p className="text-xs" style={{ color: 'var(--wf-muted)' }}>
              {headerMeta.subtitle}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingActivity(null);
                setPrefillActivity(null);
                setActivityModalOpen(true);
              }}
              className="wf-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              Record Activity
            </button>

            <button
              type="button"
              data-testid="wealthfolio-open-ai-btn"
              onClick={() => setAiDrawerOpen(true)}
              className="wf-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Portfolio Analyst
            </button>
          </div>
        </header>

        {/* Active View Surface */}
        <main className="mx-auto w-full max-w-[1380px] flex-1 px-5 py-6 lg:px-8">
          {activeView === 'dashboard' && (
            <DashboardView
              summary={summary}
              activities={workspace.activities}
              timeframe={timeframe}
              onTimeframeChange={setTimeframe}
              privacyMode={workspace.preferences.privacyMode}
              onNavigate={setActiveView}
            />
          )}

          {activeView === 'holdings' && (
            <HoldingsView
              summary={summary}
              privacyMode={workspace.preferences.privacyMode}
              onUpdateQuotePrice={handleUpdateQuotePrice}
              onOpenAddAccount={() => setAccountModalOpen(true)}
              onQuickTradeForHolding={handleQuickTradeForHolding}
            />
          )}

          {activeView === 'activity' && (
            <ActivityView
              activities={workspace.activities}
              accounts={workspace.accounts}
              baseCurrency={summary.baseCurrency}
              privacyMode={workspace.preferences.privacyMode}
              onOpenAddActivity={() => {
                setEditingActivity(null);
                setPrefillActivity(null);
                setActivityModalOpen(true);
              }}
              onEditActivity={(act) => {
                setPrefillActivity(null);
                setEditingActivity(act);
                setActivityModalOpen(true);
              }}
              onDeleteActivity={handleDeleteActivity}
              onMarkActivitySynced={handleMarkActivitySynced}
              onExportCsv={handleExportCsv}
              onImportCsvText={handleImportCsvText}
              onExportJson={handleExportJson}
              onImportJsonText={handleImportJsonText}
              onResetDemo={handleResetDemo}
            />
          )}

          {activeView === 'goals' && (
            <GoalsRebalanceView
              summary={summary}
              targetAllocation={workspace.targetAllocation}
              driftTolerancePct={workspace.preferences.driftTolerancePct}
              privacyMode={workspace.preferences.privacyMode}
              onUpdateTargetAllocation={handleUpdateTargetAllocation}
              onUpdateDriftTolerance={handleUpdateDriftTolerance}
              onOpenAddGoal={() => setGoalModalOpen(true)}
              onDeleteGoal={handleDeleteGoal}
            />
          )}
        </main>
      </div>

      {/* Modals & On-Demand AI Drawer */}
      {activityModalOpen && (
        <ActivityModal
          accounts={workspace.accounts}
          quotes={workspace.quotes}
          initialActivity={editingActivity}
          prefill={prefillActivity}
          onClose={() => {
            setActivityModalOpen(false);
            setEditingActivity(null);
            setPrefillActivity(null);
          }}
          onSave={handleSaveActivityModal}
        />
      )}

      {accountModalOpen && (
        <AccountModal
          onClose={() => setAccountModalOpen(false)}
          onSave={handleAddAccount}
        />
      )}

      {goalModalOpen && (
        <GoalModal
          accounts={workspace.accounts}
          onClose={() => setGoalModalOpen(false)}
          onSave={handleAddGoal}
        />
      )}

      <AiAnalystDrawer
        open={aiDrawerOpen}
        onClose={() => setAiDrawerOpen(false)}
        workspace={workspace}
        summary={summary}
        registerAbortHandler={registerAbortHandler}
        onRecordParsedActivity={upsertActivity}
      />
    </div>
  );
}
