export const ASSET_CLASSES = [
  'Equities',
  'ETFs',
  'Bonds',
  'Crypto',
  'Cash',
  'Real Estate',
] as const;

export type AssetClass = (typeof ASSET_CLASSES)[number];

export const ACCOUNT_TYPES = [
  'Taxable Brokerage',
  'Roth IRA',
  'Crypto Wallet',
  'High-Yield Cash',
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const ACTIVITY_TYPES = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'DEPOSIT',
  'WITHDRAWAL',
  'FEE',
] as const;

export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export type PortfolioTimeframe = '1M' | '3M' | '1Y' | 'ALL';

export type ThemePreference = 'auto' | 'light' | 'dark';

export type AppView = 'dashboard' | 'holdings' | 'activity' | 'goals';

export interface Account {
  readonly id: string;
  readonly name: string;
  readonly type: AccountType;
  readonly institution: string;
  readonly currency: string;
  readonly notes?: string;
}

export interface AssetQuote {
  readonly symbol: string;
  readonly name: string;
  readonly assetClass: AssetClass;
  readonly price: number;
  readonly prevClose: number;
  readonly currency: string;
  readonly dividendYieldPct?: number;
}

export interface Activity {
  readonly id: string;
  readonly accountId: string;
  readonly type: ActivityType;
  readonly date: string; // YYYY-MM-DD
  readonly symbol: string; // e.g. 'VTI' or 'CASH'
  readonly name: string;
  readonly assetClass: AssetClass;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly fee: number;
  readonly currency: string;
  readonly notes: string;
  readonly syncedToEzBookkeepingAt?: string;
}

export interface FinancialGoal {
  readonly id: string;
  readonly name: string;
  readonly targetAmount: number;
  readonly targetDate: string; // YYYY-MM-DD
  readonly monthlyContribution: number;
  readonly linkedAccountIds: readonly string[]; // empty => entire portfolio net worth
  readonly notes: string;
}

export type TargetAllocation = Readonly<Record<AssetClass, number>>;

export interface WorkspacePreferences {
  readonly baseCurrency: string;
  readonly theme: ThemePreference;
  readonly privacyMode: boolean;
  readonly driftTolerancePct: number;
}

export interface WealthfolioWorkspace {
  readonly version: 1;
  readonly accounts: readonly Account[];
  readonly quotes: Readonly<Record<string, AssetQuote>>;
  readonly activities: readonly Activity[];
  readonly goals: readonly FinancialGoal[];
  readonly targetAllocation: TargetAllocation;
  readonly preferences: WorkspacePreferences;
}

export interface ComputedHolding {
  readonly id: string;
  readonly accountId: string;
  readonly accountName: string;
  readonly accountType: AccountType;
  readonly symbol: string;
  readonly name: string;
  readonly assetClass: AssetClass;
  readonly quantity: number;
  readonly avgCost: number;
  readonly marketPrice: number;
  readonly prevClose: number;
  readonly costBasis: number;
  readonly marketValue: number;
  readonly unrealizedGain: number;
  readonly unrealizedGainPct: number;
  readonly dayChange: number;
  readonly dayChangePct: number;
  readonly weightPct: number;
  readonly classActualPct: number;
  readonly classTargetPct: number;
  readonly classDriftPct: number;
  readonly currency: string;
  readonly isCash: boolean;
}

export interface ComputedAccountSummary {
  readonly account: Account;
  readonly investedCostBasis: number;
  readonly holdingsMarketValue: number;
  readonly cashBalance: number;
  readonly totalValue: number;
  readonly unrealizedGain: number;
  readonly unrealizedGainPct: number;
  readonly dayChange: number;
  readonly portfolioWeightPct: number;
  readonly holdingCount: number;
}

export interface AssetClassAllocation {
  readonly assetClass: AssetClass;
  readonly value: number;
  readonly actualPct: number;
  readonly targetPct: number;
  readonly driftPct: number;
  readonly colorVar: string;
  readonly hexFallback: string;
}

export interface RebalanceRow {
  readonly assetClass: AssetClass;
  readonly actualValue: number;
  readonly actualPct: number;
  readonly targetPct: number;
  readonly driftPct: number;
  readonly targetValue: number;
  readonly deltaAmount: number;
  readonly action: 'BUY' | 'SELL' | 'HOLD';
}

export interface PerformancePoint {
  readonly date: string;
  readonly label: string;
  readonly value: number;
  readonly invested: number;
}

export interface GoalProgress {
  readonly goal: FinancialGoal;
  readonly currentValue: number;
  readonly remainingAmount: number;
  readonly progressPct: number;
  readonly estimatedMonths: number | null;
}

export interface PortfolioSummary {
  readonly asOfDate: string;
  readonly baseCurrency: string;
  readonly netWorth: number;
  readonly totalInvested: number;
  readonly totalMarketValue: number;
  readonly totalCash: number;
  readonly unrealizedGain: number;
  readonly unrealizedGainPct: number;
  readonly dayChange: number;
  readonly dayChangePct: number;
  readonly dividendsYtd: number;
  readonly realizedGain: number;
  readonly totalFees: number;
  readonly holdings: readonly ComputedHolding[];
  readonly accounts: readonly ComputedAccountSummary[];
  readonly allocation: readonly AssetClassAllocation[];
  readonly goals: readonly GoalProgress[];
}

export interface PortfolioReviewHighlight {
  readonly title: string;
  readonly category: 'concentration' | 'drift' | 'income' | 'rebalance' | 'risk';
  readonly severity: 'high' | 'medium' | 'info';
  readonly detail: string;
  readonly action: string;
}

export interface TradeActivityDraft {
  readonly accountId: string;
  readonly accountName: string;
  readonly type: ActivityType;
  readonly date: string;
  readonly symbol: string;
  readonly name: string;
  readonly assetClass: AssetClass;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly fee: number;
  readonly currency: string;
  readonly notes: string;
}
