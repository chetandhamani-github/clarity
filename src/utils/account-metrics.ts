import type { Account, AccountType } from '@/types';

const LIABILITY_ACCOUNT_TYPES = new Set<AccountType>(['credit', 'loan', 'borrowed']);
const LIQUID_ACCOUNT_TYPES = new Set<AccountType>(['savings', 'current', 'checking', 'wallet']);

const ACCOUNT_TYPE_SHORT_LABELS: Record<string, string> = {
  savings: 'Bank',
  current: 'Current',
  checking: 'Checking',
  credit: 'Credit Card',
  loan: 'Loan',
  borrowed: 'Borrowed',
  lent: 'Lent',
  investment: 'Investment',
  wallet: 'Wallet',
  other: 'Account',
};

export function isLiabilityAccountType(type: AccountType | string): boolean {
  return LIABILITY_ACCOUNT_TYPES.has(type as AccountType);
}

export function isLiquidAccountType(type: AccountType | string): boolean {
  return LIQUID_ACCOUNT_TYPES.has(type as AccountType);
}

export function getAccountTypeShortLabel(type: AccountType | string): string {
  return ACCOUNT_TYPE_SHORT_LABELS[type] ?? 'Account';
}

export function pickDefaultAccountId<
  T extends { id: string; type?: string; isPrimary?: boolean },
>(accounts: T[]): string | null {
  if (accounts.length === 0) return null;
  const primary = accounts.find((acc) => acc.isPrimary);
  if (primary) return primary.id;

  const liquid = accounts.find((acc) => acc.type && isLiquidAccountType(acc.type));
  if (liquid) return liquid.id;

  const spendingOrCredit = accounts.find(
    (acc) => acc.type && acc.type !== 'lent' && acc.type !== 'loan' && acc.type !== 'borrowed'
  );
  if (spendingOrCredit) return spendingOrCredit.id;

  return accounts[0].id;
}

export function pickDefaultSourceAccountId(
  accounts: Account[],
  excludeAccountId?: string | null
): string | null {
  const candidates = accounts.filter((acc) => acc.id !== excludeAccountId);
  if (candidates.length === 0) return null;

  const primaryLiquid = candidates.find((acc) => acc.isPrimary && isLiquidAccountType(acc.type));
  if (primaryLiquid) return primaryLiquid.id;

  const liquid = candidates.find((acc) => isLiquidAccountType(acc.type));
  if (liquid) return liquid.id;

  const primaryNonLiability = candidates.find(
    (acc) => acc.isPrimary && !isLiabilityAccountType(acc.type)
  );
  if (primaryNonLiability) return primaryNonLiability.id;

  const nonLiability = candidates.find((acc) => !isLiabilityAccountType(acc.type));
  if (nonLiability) return nonLiability.id;

  const primary = candidates.find((acc) => acc.isPrimary);
  if (primary) return primary.id;

  return candidates[0].id;
}

export interface TransferImpactPreview {
  fromBefore: number;
  fromAfter: number;
  toBefore: number;
  toAfter: number;
  isToLiability: boolean;
  debtBefore: number;
  debtAfter: number;
  debtReduced: number;
  exceedsDebtBy: number;
}

export function computeTransferImpact(
  fromAccount: Pick<Account, 'balance' | 'type'>,
  toAccount: Pick<Account, 'balance' | 'type'>,
  amount: number
): TransferImpactPreview {
  const safeAmount = Number.isFinite(amount) && amount > 0 ? round2(amount) : 0;
  const fromBefore = Number.isFinite(fromAccount.balance) ? round2(fromAccount.balance) : 0;
  const toBefore = Number.isFinite(toAccount.balance) ? round2(toAccount.balance) : 0;
  const fromAfter = round2(fromBefore - safeAmount);
  const toAfter = round2(toBefore + safeAmount);
  const isToLiability = isLiabilityAccountType(toAccount.type);
  const debtBefore = isToLiability && toBefore < 0 ? round2(Math.abs(toBefore)) : 0;
  const debtAfter = isToLiability && toAfter < 0 ? round2(Math.abs(toAfter)) : 0;
  const debtReduced = round2(Math.max(0, debtBefore - debtAfter));
  const exceedsDebtBy =
    isToLiability && safeAmount > 0 && toAfter > 0
      ? round2(toBefore < 0 ? toAfter : safeAmount)
      : 0;

  return {
    fromBefore,
    fromAfter,
    toBefore,
    toAfter,
    isToLiability,
    debtBefore,
    debtAfter,
    debtReduced,
    exceedsDebtBy,
  };
}

export interface AccountsSummaryMetrics {
  assetAccounts: Account[];
  liabilityAccounts: Account[];
  totalAssets: number;
  totalLiabilities: number;
  netBalance: number;
  assetSectionTotal: number;
  liabilitySectionTotal: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export interface NetWorthMetrics {
  liquidCash: number;
  investmentsValue: number;
  accountsNetBalance: number;
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
}

/**
 * Computes net liquid cash across bank/checking/wallet accounts.
 * Properly nets negative (overdraft) balances before clamping at 0.
 */
export function computeLiquidCash(accounts: Account[]): number {
  let rawSum = 0;
  for (const account of accounts) {
    if (isLiquidAccountType(account.type) && Number.isFinite(account.balance)) {
      rawSum += account.balance;
    }
  }
  return Math.max(0, round2(rawSum));
}

/**
 * Single source of truth for net worth across accounts + investment holdings.
 * Guarantees totalAssets - totalLiabilities === netWorth.
 */
export function computeNetWorth(
  accounts: Account[],
  holdingsValue: number = 0
): NetWorthMetrics {
  const safeHoldings = Number.isFinite(holdingsValue) && holdingsValue > 0 ? holdingsValue : 0;
  const summary = summarizeAccounts(accounts);
  const liquidCash = computeLiquidCash(accounts);
  const totalAssets = round2(summary.totalAssets + safeHoldings);
  const totalLiabilities = summary.totalLiabilities;
  const netWorth = round2(summary.netBalance + safeHoldings);

  return {
    liquidCash,
    investmentsValue: round2(safeHoldings),
    accountsNetBalance: summary.netBalance,
    totalAssets,
    totalLiabilities,
    netWorth,
  };
}

/**
 * Classifies accounts into assets vs liabilities and computes net totals.
 * Keeps 'lent' receivables in assets and ensures totalAssets - totalLiabilities === netBalance.
 */
export function summarizeAccounts(accounts: Account[]): AccountsSummaryMetrics {
  const assetAccounts: Account[] = [];
  const liabilityAccounts: Account[] = [];
  let totalAssets = 0;
  let totalLiabilities = 0;
  let netBalance = 0;
  let assetSectionTotal = 0;
  let liabilitySectionTotal = 0;

  for (const account of accounts) {
    const balance = Number.isFinite(account.balance) ? account.balance : 0;
    netBalance += balance;

    if (isLiabilityAccountType(account.type)) {
      liabilityAccounts.push(account);
      liabilitySectionTotal += balance;
    } else {
      assetAccounts.push(account);
      assetSectionTotal += balance;
    }

    if (balance > 0) {
      totalAssets += balance;
    } else if (balance < 0) {
      totalLiabilities += Math.abs(balance);
    }
  }

  return {
    assetAccounts,
    liabilityAccounts,
    totalAssets: round2(totalAssets),
    totalLiabilities: round2(totalLiabilities),
    netBalance: round2(netBalance),
    assetSectionTotal: round2(assetSectionTotal),
    liabilitySectionTotal: round2(liabilitySectionTotal),
  };
}

export interface MonthlyCommitmentsSummary {
  monthlyRecurringExpenses: number;
  monthlyDebtTransfers: number;
  monthlySubscriptions: number;
  monthlySipTotal: number;
  totalEstimatedMonthly: number;
  activeRecurringCount: number;
  activeSubscriptionCount: number;
}

function toMonthlyEquivalent(amount: number, frequency: string): number {
  const safe = Number.isFinite(amount) && amount > 0 ? amount : 0;
  switch (frequency) {
    case 'daily':
      return safe * 30;
    case 'weekly':
      return safe * 4.33;
    case 'yearly':
      return safe / 12;
    case 'quarterly':
      return safe / 3;
    case 'monthly':
    default:
      return safe;
  }
}

export function computeMonthlyCommitmentsSummary(params: {
  accounts: Pick<Account, 'id' | 'type'>[];
  recurring: { type: string; amount: number; frequency: string; toAccountId?: string }[];
  subscriptions: { status: string; amount: number; billingCycle: string }[];
  holdings: { sipAmount?: number }[];
}): MonthlyCommitmentsSummary {
  const accountById = new Map(params.accounts.map((a) => [a.id, a]));
  let monthlyRecurringExpenses = 0;
  let monthlyDebtTransfers = 0;

  for (const rt of params.recurring) {
    const monthly = toMonthlyEquivalent(rt.amount, rt.frequency);
    if (rt.type === 'expense') {
      monthlyRecurringExpenses += monthly;
    } else if (rt.type === 'transfer' && rt.toAccountId) {
      const dst = accountById.get(rt.toAccountId);
      if (dst && isLiabilityAccountType(dst.type)) {
        monthlyDebtTransfers += monthly;
      }
    }
  }

  let monthlySubscriptions = 0;
  let activeSubscriptionCount = 0;
  for (const sub of params.subscriptions) {
    if (sub.status === 'active') {
      activeSubscriptionCount++;
      monthlySubscriptions += toMonthlyEquivalent(sub.amount, sub.billingCycle);
    }
  }

  const monthlySipTotal = params.holdings.reduce(
    (sum, h) => sum + (h.sipAmount && h.sipAmount > 0 ? h.sipAmount : 0),
    0
  );

  const totalEstimatedMonthly =
    monthlyRecurringExpenses + monthlyDebtTransfers + monthlySubscriptions + monthlySipTotal;

  return {
    monthlyRecurringExpenses: Math.round(monthlyRecurringExpenses),
    monthlyDebtTransfers: Math.round(monthlyDebtTransfers),
    monthlySubscriptions: Math.round(monthlySubscriptions),
    monthlySipTotal: Math.round(monthlySipTotal),
    totalEstimatedMonthly: Math.round(totalEstimatedMonthly),
    activeRecurringCount: params.recurring.length,
    activeSubscriptionCount,
  };
}

