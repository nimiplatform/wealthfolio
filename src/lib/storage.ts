import { createStarterWorkspace, STARTER_TARGET_ALLOCATION } from './starter-data';
import {
  ASSET_CLASSES,
  type AssetClass,
  type TargetAllocation,
  type WealthfolioWorkspace,
} from './types';

export const WEALTHFOLIO_STORAGE_KEY = 'wealthfolio.nimi.workspace.v1';

function sanitizeTargetAllocation(raw: unknown): TargetAllocation {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...STARTER_TARGET_ALLOCATION };
  }
  const obj = raw as Record<string, unknown>;
  const result: Record<AssetClass, number> = { ...STARTER_TARGET_ALLOCATION };
  for (const cls of ASSET_CLASSES) {
    const num = Number(obj[cls]);
    if (Number.isFinite(num) && num >= 0 && num <= 100) {
      result[cls] = num;
    }
  }
  return result;
}

export function validateWorkspacePayload(raw: unknown): WealthfolioWorkspace | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.accounts) || !Array.isArray(obj.activities)) return null;

  const starter = createStarterWorkspace();
  const quotes =
    obj.quotes && typeof obj.quotes === 'object' && !Array.isArray(obj.quotes)
      ? (obj.quotes as WealthfolioWorkspace['quotes'])
      : starter.quotes;

  const goals = Array.isArray(obj.goals)
    ? (obj.goals as WealthfolioWorkspace['goals'])
    : starter.goals;

  const rawPrefs =
    obj.preferences && typeof obj.preferences === 'object' && !Array.isArray(obj.preferences)
      ? (obj.preferences as Partial<WealthfolioWorkspace['preferences']>)
      : {};

  return {
    version: 1,
    accounts: obj.accounts as WealthfolioWorkspace['accounts'],
    quotes,
    activities: obj.activities as WealthfolioWorkspace['activities'],
    goals,
    targetAllocation: sanitizeTargetAllocation(obj.targetAllocation),
    preferences: {
      baseCurrency:
        typeof rawPrefs.baseCurrency === 'string' && rawPrefs.baseCurrency.trim()
          ? rawPrefs.baseCurrency.trim().toUpperCase()
          : 'USD',
      theme:
        rawPrefs.theme === 'light' || rawPrefs.theme === 'dark' || rawPrefs.theme === 'auto'
          ? rawPrefs.theme
          : 'auto',
      privacyMode: Boolean(rawPrefs.privacyMode),
      driftTolerancePct:
        typeof rawPrefs.driftTolerancePct === 'number' &&
        Number.isFinite(rawPrefs.driftTolerancePct) &&
        rawPrefs.driftTolerancePct >= 0
          ? rawPrefs.driftTolerancePct
          : 1.0,
    },
  };
}

export function loadWorkspace(): WealthfolioWorkspace {
  if (typeof window === 'undefined' || !window.localStorage) {
    return createStarterWorkspace();
  }
  try {
    const raw = window.localStorage.getItem(WEALTHFOLIO_STORAGE_KEY);
    if (!raw) return createStarterWorkspace();
    const parsed = JSON.parse(raw) as unknown;
    return validateWorkspacePayload(parsed) ?? createStarterWorkspace();
  } catch {
    return createStarterWorkspace();
  }
}

export function saveWorkspace(workspace: WealthfolioWorkspace): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(WEALTHFOLIO_STORAGE_KEY, JSON.stringify(workspace));
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

export function serializeWorkspaceJson(workspace: WealthfolioWorkspace): string {
  return JSON.stringify(workspace, null, 2);
}

export function parseWorkspaceJson(jsonText: string): WealthfolioWorkspace | null {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    return validateWorkspacePayload(parsed);
  } catch {
    return null;
  }
}
