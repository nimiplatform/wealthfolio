import type { NimiShellElement } from '@nimiplatform/app-shell';
import { attachWealthfolioShellLifecycle, initNimiShellForWealthfolio } from './shell-bootstrap.js';
import {
  fetchLivePortfolioSnapshot,
  isEzBookkeepingSyncableActivity,
  listEzBookkeepingTargets,
  recordActivityInEzBookkeeping,
  runPortfolioAnalysisStream,
  type EzBookkeepingTargetSummary,
  type WealthfolioActivityView,
  type WealthfolioLivePortfolioSnapshot,
} from './portfolio-copilot.js';

function isEmbeddedOrSandboxPage(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return true;
  }
  if (window.self !== window.top) {
    return true;
  }
  return window.location.pathname.endsWith('/addon-sandbox.html');
}

function isWealthfolioDarkTheme(): boolean {
  return document.documentElement?.classList.contains('dark') ?? false;
}

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function mountPortfolioAnalystDrawer(shell: NimiShellElement | null): void {
  if (document.getElementById('wf-nimi-analyst-root')) {
    return;
  }

  const root = createElement('div');
  root.id = 'wf-nimi-analyst-root';

  // On-demand floating trigger — leaves Wealthfolio's native layout completely untouched.
  const fab = createElement('button', 'wf-nimi-fab', 'Portfolio Analyst');
  fab.type = 'button';
  fab.setAttribute('aria-label', 'Open Nimi Portfolio Analyst');
  fab.title = 'Nimi AI Portfolio Analyst & Ledger Sync (Alt+P)';

  const backdrop = createElement('div', 'wf-nimi-backdrop');
  backdrop.hidden = true;
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'wf-nimi-dialog-title');

  const panel = createElement('div', 'wf-nimi-panel');

  const header = createElement('div', 'wf-nimi-header');
  const titleWrap = createElement('div');
  const title = createElement('h2', 'wf-nimi-title', 'Portfolio Analyst');
  title.id = 'wf-nimi-dialog-title';
  const subtitle = createElement(
    'p',
    'wf-nimi-subtitle',
    'Reads live accounts, holdings, allocations, and cashflows from your local Wealthfolio SQLite database.',
  );
  titleWrap.append(title, subtitle);

  const closeBtn = createElement('button', 'wf-nimi-close', '×');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close Portfolio Analyst');
  header.append(titleWrap, closeBtn);

  const body = createElement('div', 'wf-nimi-body');
  const summaryBox = createElement('div', 'wf-nimi-summary');

  // --- Section 1: AI Portfolio Analyst ---
  const analystSection = createElement('section', 'wf-nimi-section');
  const analystTitle = createElement('h3', 'wf-nimi-section-title', 'AI Portfolio Analyst');
  const presetsRow = createElement('div', 'wf-nimi-presets');

  const promptInput = createElement('textarea', 'wf-nimi-input');
  promptInput.rows = 3;
  promptInput.placeholder =
    'Ask about concentration risk, asset allocation diversification, cash drag, or rebalancing priorities...';
  promptInput.setAttribute('aria-label', 'AI Portfolio Analyst prompt');

  const actionsRow = createElement('div', 'wf-nimi-actions');
  const runBtn = createElement('button', 'wf-nimi-btn wf-nimi-btn-primary', 'Run Analysis');
  runBtn.type = 'button';
  const cancelBtn = createElement('button', 'wf-nimi-btn wf-nimi-btn-secondary', 'Stop');
  cancelBtn.type = 'button';
  cancelBtn.hidden = true;
  const refreshBtn = createElement('button', 'wf-nimi-btn wf-nimi-btn-secondary', 'Refresh Portfolio');
  refreshBtn.type = 'button';
  actionsRow.append(runBtn, cancelBtn, refreshBtn);

  const disclaimer = createElement(
    'p',
    'wf-nimi-disclaimer',
    'AI-generated portfolio analysis is informational only and does not constitute licensed financial, tax, or investment advice.',
  );

  const noticeBox = createElement('div', 'wf-nimi-notice');
  noticeBox.hidden = true;

  const outputBox = createElement('pre', 'wf-nimi-output');
  outputBox.hidden = true;

  analystSection.append(analystTitle, presetsRow, promptInput, actionsRow, disclaimer, noticeBox, outputBox);

  // --- Section 2: Sync Cashflow Activity to ezBookkeeping ---
  const ledgerSection = createElement('section', 'wf-nimi-section wf-nimi-ledger');
  const ledgerTitle = createElement('h3', 'wf-nimi-section-title', 'Sync Cashflow to ezBookkeeping');
  const ledgerHelp = createElement(
    'p',
    'wf-nimi-hint',
    'Send a live Dividend, Interest, Deposit, Withdrawal, Fee, or Tax activity directly into a connected ezBookkeeping ledger.',
  );

  const ledgerGrid = createElement('div', 'wf-nimi-ledger-controls');
  const activitySelect = createElement('select', 'wf-nimi-control');
  activitySelect.setAttribute('aria-label', 'Portfolio activity to sync');
  activitySelect.setAttribute('data-testid', 'wf-ezb-activity-select');

  const dateInput = createElement('input', 'wf-nimi-control');
  dateInput.type = 'date';
  dateInput.setAttribute('aria-label', 'Transaction date');
  dateInput.setAttribute('data-testid', 'wf-ezb-date-input');

  const targetRow = createElement('div', 'wf-nimi-ledger-row');
  const targetSelect = createElement('select', 'wf-nimi-control');
  targetSelect.setAttribute('aria-label', 'ezBookkeeping ledger target');
  targetSelect.setAttribute('data-testid', 'wf-ezb-target-select');
  const defaultTargetOpt = createElement('option', undefined, 'Auto-select connected ezBookkeeping ledger');
  defaultTargetOpt.value = '';
  targetSelect.append(defaultTargetOpt);

  const discoverBtn = createElement('button', 'wf-nimi-btn wf-nimi-btn-secondary', 'Find Ledgers');
  discoverBtn.type = 'button';
  discoverBtn.setAttribute('data-testid', 'wf-ezb-discover-btn');
  targetRow.append(targetSelect, discoverBtn);

  const recordRow = createElement('div', 'wf-nimi-ledger-row');
  const recordBtn = createElement('button', 'wf-nimi-btn wf-nimi-btn-accent', 'Record in ezBookkeeping');
  recordBtn.type = 'button';
  recordBtn.setAttribute('data-testid', 'wf-ezb-record-btn');
  const ledgerStatus = createElement('span', 'wf-nimi-status');
  ledgerStatus.setAttribute('data-testid', 'wf-ezb-status');
  recordRow.append(recordBtn, ledgerStatus);

  ledgerGrid.append(activitySelect, dateInput);
  ledgerSection.append(ledgerTitle, ledgerHelp, ledgerGrid, targetRow, recordRow);

  body.append(summaryBox, analystSection, ledgerSection);
  panel.append(header, body);
  backdrop.append(panel);
  root.append(fab, backdrop);
  document.body.append(root);

  let latestSnapshot: WealthfolioLivePortfolioSnapshot | null = null;
  let syncableActivities: WealthfolioActivityView[] = [];
  let activeAnalysisAbort: AbortController | null = null;
  let activeLedgerAbort: AbortController | null = null;
  let snapshotEpoch = 0;
  let boundLedgerTargetRef: string | undefined;

  const presetPrompts = [
    {
      label: 'Risk & concentration',
      prompt: 'Audit my live holdings for single-position concentration risk, account weight balance, and downside exposures.',
    },
    {
      label: 'Allocation & rebalance',
      prompt: 'Review my current asset-class allocation and cash balance, and suggest prioritized rebalancing steps.',
    },
    {
      label: 'Dividends & income',
      prompt: 'Summarize my YTD dividend/income profile and identify ways to improve income diversification across accounts.',
    },
  ];

  for (const preset of presetPrompts) {
    const chip = createElement('button', 'wf-nimi-chip', preset.label);
    chip.type = 'button';
    chip.addEventListener('click', () => {
      promptInput.value = preset.prompt;
      promptInput.focus();
    });
    presetsRow.append(chip);
  }

  const syncThemeClass = () => {
    panel.classList.toggle('wf-nimi-dark', isWealthfolioDarkTheme());
  };

  const setNotice = (message: string | null, isError = false) => {
    if (!message) {
      noticeBox.hidden = true;
      noticeBox.textContent = '';
      noticeBox.classList.remove('wf-nimi-notice-error');
      return;
    }
    noticeBox.hidden = false;
    noticeBox.textContent = message;
    noticeBox.classList.toggle('wf-nimi-notice-error', isError);
  };

  const populateActivitySelect = (snapshot: WealthfolioLivePortfolioSnapshot) => {
    const previousId = activitySelect.value;
    activitySelect.replaceChildren();
    syncableActivities = snapshot.recentActivities.filter(isEzBookkeepingSyncableActivity);

    if (syncableActivities.length === 0) {
      const opt = createElement('option', undefined, 'No syncable Dividend/Deposit/Withdrawal/Fee entries yet');
      opt.value = '';
      activitySelect.append(opt);
      activitySelect.disabled = true;
      recordBtn.disabled = true;
      dateInput.value = snapshot.asOfDate;
      return;
    }

    activitySelect.disabled = false;
    recordBtn.disabled = false;
    for (const act of syncableActivities) {
      const amt = act.activityType === 'FEE' || act.activityType === 'TAX'
        ? (act.amount > 0 ? act.amount : act.fee)
        : act.amount;
      const symbolPart = act.symbol ? ` ${act.symbol}` : '';
      const label = `${act.date} · ${act.activityType}${symbolPart} — ${amt.toFixed(2)} ${act.currency} (${act.accountName})`;
      const opt = createElement('option', undefined, label);
      opt.value = act.id;
      activitySelect.append(opt);
    }
    if (previousId && syncableActivities.some((a) => a.id === previousId)) {
      activitySelect.value = previousId;
    }
    const selected = syncableActivities.find((a) => a.id === activitySelect.value) ?? syncableActivities[0];
    if (selected) {
      dateInput.value = selected.date || snapshot.asOfDate;
    }
  };

  const renderSummary = (snapshot: WealthfolioLivePortfolioSnapshot) => {
    summaryBox.replaceChildren();
    const ccy = snapshot.baseCurrency;
    const head = createElement(
      'div',
      'wf-nimi-summary-head',
      `Live SQLite Portfolio (${ccy}): Net Worth ${snapshot.netWorth.toFixed(2)} · Investments ${snapshot.totalMarketValue.toFixed(2)} · Cash ${snapshot.totalCash.toFixed(2)} · ${snapshot.accountCount} account(s) · ${snapshot.holdingCount} holding(s)`,
    );
    summaryBox.append(head);

    const top = snapshot.holdings.filter((h) => !h.isCash).slice(0, 6);
    if (top.length > 0) {
      const tags = createElement('div', 'wf-nimi-summary-tags');
      for (const h of top) {
        tags.append(
          createElement(
            'span',
            'wf-nimi-tag',
            `${h.symbol} · ${h.marketValue.toFixed(2)} ${ccy} (${h.weightPct.toFixed(1)}%)`,
          ),
        );
      }
      summaryBox.append(tags);
    } else {
      summaryBox.append(
        createElement(
          'div',
          'wf-nimi-summary-empty',
          'Add accounts and activities or holdings in Wealthfolio to analyze live portfolio risk and sync cashflows.',
        ),
      );
    }
    populateActivitySelect(snapshot);
  };

  const populateTargets = (targets: readonly EzBookkeepingTargetSummary[]) => {
    const prev = targetSelect.value;
    targetSelect.replaceChildren();
    const autoOpt = createElement('option', undefined, 'Auto-select connected ezBookkeeping ledger');
    autoOpt.value = '';
    targetSelect.append(autoOpt);
    for (const target of targets) {
      const statusLabel = !target.available
        ? ' (offline)'
        : target.canRecord
          ? ''
          : ' (permission required)';
      const opt = createElement('option', undefined, `${target.displayName}${statusLabel}`);
      opt.value = target.targetRef;
      targetSelect.append(opt);
    }
    if (prev && targets.some((t) => t.targetRef === prev)) {
      targetSelect.value = prev;
      boundLedgerTargetRef = prev;
    } else if (targets.length === 1 && targets[0]) {
      targetSelect.value = targets[0].targetRef;
      boundLedgerTargetRef = targets[0].targetRef;
    } else {
      targetSelect.value = '';
      boundLedgerTargetRef = undefined;
    }
  };

  const abortActiveWork = () => {
    if (activeAnalysisAbort) {
      activeAnalysisAbort.abort();
      activeAnalysisAbort = null;
    }
    if (activeLedgerAbort) {
      activeLedgerAbort.abort();
      activeLedgerAbort = null;
    }
    runBtn.disabled = false;
    cancelBtn.hidden = true;
    discoverBtn.disabled = false;
    recordBtn.disabled = syncableActivities.length === 0;
  };

  const clearCachedPortfolioState = (message?: string) => {
    snapshotEpoch += 1;
    abortActiveWork();
    latestSnapshot = null;
    syncableActivities = [];
    activitySelect.replaceChildren();
    const opt = createElement('option', undefined, 'Unlock your Wealthfolio profile to view activities');
    opt.value = '';
    activitySelect.append(opt);
    activitySelect.disabled = true;
    recordBtn.disabled = true;
    outputBox.hidden = true;
    outputBox.textContent = '';
    if (message !== undefined) {
      summaryBox.textContent = message;
    }
  };

  const loadSnapshot = async (): Promise<boolean> => {
    const reqSnapshotEpoch = snapshotEpoch;
    summaryBox.textContent = 'Reading live portfolio from Wealthfolio SQLite...';
    try {
      const snapshot = await fetchLivePortfolioSnapshot();
      if (reqSnapshotEpoch !== snapshotEpoch) {
        return false;
      }
      latestSnapshot = snapshot;
      renderSummary(latestSnapshot);
      return true;
    } catch (error) {
      if (reqSnapshotEpoch !== snapshotEpoch) {
        return false;
      }
      clearCachedPortfolioState(
        error instanceof Error ? error.message : 'Unable to read live Wealthfolio portfolio.',
      );
      return false;
    }
  };

  window.addEventListener('wealthfolio:profile-locked', () => {
    clearCachedPortfolioState('Wealthfolio profile is locked. Unlock your profile in Wealthfolio first.');
  });

  const clearNimiSessionScopedState = () => {
    abortActiveWork();
    boundLedgerTargetRef = undefined;
    populateTargets([]);
    ledgerStatus.textContent = '';
    outputBox.hidden = true;
    outputBox.textContent = '';
    setNotice(null);
  };

  const shellLifecycle = attachWealthfolioShellLifecycle(shell, {
    onTransientDisconnect: () => {
      // Abort dropped in-flight network requests while preserving user prompt draft,
      // completed analysis, and local Wealthfolio SQLite portfolio data.
      abortActiveWork();
    },
    onSessionCleared: () => {
      clearNimiSessionScopedState();
    },
  });

  const openModal = () => {
    syncThemeClass();
    backdrop.hidden = false;
    setNotice(null);
    void loadSnapshot();
    promptInput.focus();
  };

  const closeModal = () => {
    abortActiveWork();
    backdrop.hidden = true;
  };

  fab.addEventListener('click', openModal);
  closeBtn.addEventListener('click', closeModal);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      closeModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey && (event.key === 'p' || event.key === 'P')) {
      event.preventDefault();
      if (backdrop.hidden) openModal();
      else closeModal();
    } else if (event.key === 'Escape' && !backdrop.hidden) {
      closeModal();
    }
  });

  activitySelect.addEventListener('change', () => {
    const selected = syncableActivities.find((a) => a.id === activitySelect.value);
    if (selected?.date) {
      dateInput.value = selected.date;
    }
  });

  targetSelect.addEventListener('change', () => {
    boundLedgerTargetRef = targetSelect.value ? targetSelect.value : undefined;
  });

  refreshBtn.addEventListener('click', () => {
    void loadSnapshot();
  });

  cancelBtn.addEventListener('click', () => {
    activeAnalysisAbort?.abort();
  });

  runBtn.addEventListener('click', async () => {
    if (activeAnalysisAbort) return;
    const runAccountEpoch = shellLifecycle.getAccountEpoch();
    const runSnapshotEpoch = snapshotEpoch;
    setNotice(null);
    if (!latestSnapshot) {
      await loadSnapshot();
      if (!shellLifecycle.isCurrentEpoch(runAccountEpoch) || snapshotEpoch !== runSnapshotEpoch || backdrop.hidden) {
        return;
      }
    }
    if (!latestSnapshot) {
      setNotice('Could not read live Wealthfolio portfolio.', true);
      return;
    }

    const controller = new AbortController();
    activeAnalysisAbort = controller;
    runBtn.disabled = true;
    cancelBtn.hidden = false;
    outputBox.hidden = false;
    outputBox.textContent = 'Running Portfolio Analysis via Nimi Runtime...';

    try {
      const result = await runPortfolioAnalysisStream({
        prompt: promptInput.value,
        snapshot: latestSnapshot,
        signal: controller.signal,
        onDelta: (text) => {
          if (
            !controller.signal.aborted
            && shellLifecycle.isCurrentEpoch(runAccountEpoch)
            && snapshotEpoch === runSnapshotEpoch
          ) {
            outputBox.textContent = text;
          }
        },
      });

      if (
        controller.signal.aborted
        || !shellLifecycle.isCurrentEpoch(runAccountEpoch)
        || snapshotEpoch !== runSnapshotEpoch
      ) {
        return;
      }

      if (result.status === 'completed') {
        outputBox.textContent = result.text;
      } else if (result.status === 'connection-required') {
        outputBox.hidden = true;
        setNotice(
          'Connect to Nimi Center and configure the AI Portfolio Analyst model slot to run portfolio analysis. Your local Wealthfolio SQLite data remains untouched.',
        );
      } else if (result.status === 'canceled') {
        setNotice('Analysis canceled.');
      } else {
        setNotice(result.message, true);
      }
    } catch (error) {
      if (
        !controller.signal.aborted
        && shellLifecycle.isCurrentEpoch(runAccountEpoch)
        && snapshotEpoch === runSnapshotEpoch
      ) {
        setNotice(error instanceof Error ? error.message : 'AI portfolio analysis failed.', true);
      }
    } finally {
      if (activeAnalysisAbort === controller) {
        activeAnalysisAbort = null;
        runBtn.disabled = false;
        cancelBtn.hidden = true;
      }
    }
  });

  discoverBtn.addEventListener('click', async () => {
    const reqEpoch = shellLifecycle.getAccountEpoch();
    activeLedgerAbort?.abort();
    const controller = new AbortController();
    activeLedgerAbort = controller;
    discoverBtn.disabled = true;
    ledgerStatus.textContent = 'Checking connected ezBookkeeping ledgers...';
    try {
      const resp = await listEzBookkeepingTargets({ signal: controller.signal });
      if (controller.signal.aborted || !shellLifecycle.isCurrentEpoch(reqEpoch)) {
        return;
      }
      if (!resp.ok) {
        ledgerStatus.textContent = resp.message;
        return;
      }
      populateTargets(resp.targets);
      ledgerStatus.textContent = resp.targets.length > 0
        ? `Found ${resp.targets.length} ezBookkeeping ledger target(s).`
        : 'No ezBookkeeping ledger is currently open in Nimi.';
    } catch (error) {
      if (!controller.signal.aborted && shellLifecycle.isCurrentEpoch(reqEpoch)) {
        ledgerStatus.textContent = error instanceof Error ? error.message : 'Could not query ezBookkeeping targets.';
      }
    } finally {
      if (activeLedgerAbort === controller) {
        activeLedgerAbort = null;
        discoverBtn.disabled = false;
      }
    }
  });

  recordBtn.addEventListener('click', async () => {
    const selected = syncableActivities.find((a) => a.id === activitySelect.value);
    if (!selected) {
      ledgerStatus.textContent = 'Select a syncable activity first.';
      return;
    }
    const reqEpoch = shellLifecycle.getAccountEpoch();
    const reqSnapshotEpoch = snapshotEpoch;
    activeLedgerAbort?.abort();
    const controller = new AbortController();
    activeLedgerAbort = controller;
    recordBtn.disabled = true;
    ledgerStatus.textContent = `Recording ${selected.activityType} in ezBookkeeping...`;
    try {
      const outcome = await recordActivityInEzBookkeeping({
        activity: selected,
        date: dateInput.value || selected.date,
        ...(boundLedgerTargetRef !== undefined ? { preferredTargetRef: boundLedgerTargetRef } : {}),
        signal: controller.signal,
      });
      if (
        controller.signal.aborted
        || !shellLifecycle.isCurrentEpoch(reqEpoch)
        || snapshotEpoch !== reqSnapshotEpoch
      ) {
        return;
      }
      if (outcome.status === 'completed') {
        boundLedgerTargetRef = outcome.targetRef;
        ledgerStatus.textContent = `Recorded ${outcome.entry.amount.toFixed(2)} ${outcome.entry.currency} in ${outcome.entry.accountName || 'ezBookkeeping'}.`;
      } else if (outcome.status === 'connection-required') {
        ledgerStatus.textContent = 'Connect to Nimi Home to sync cashflows into ezBookkeeping.';
      } else {
        ledgerStatus.textContent = outcome.message;
      }
    } catch (error) {
      if (
        !controller.signal.aborted
        && shellLifecycle.isCurrentEpoch(reqEpoch)
        && snapshotEpoch === reqSnapshotEpoch
      ) {
        ledgerStatus.textContent = error instanceof Error ? error.message : 'Could not sync entry to ezBookkeeping.';
      }
    } finally {
      if (activeLedgerAbort === controller) {
        activeLedgerAbort = null;
        recordBtn.disabled = syncableActivities.length === 0;
      }
    }
  });
}

function boot(): void {
  if (isEmbeddedOrSandboxPage()) {
    return;
  }
  const shell = initNimiShellForWealthfolio();
  mountPortfolioAnalystDrawer(shell);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
