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

export function isLentAccountType(type: AccountType | string): boolean {
  return type === 'lent';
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

export function pickDefaultBorrowAccountId(accounts: Account[]): string | null {
  const primaryBorrowed = accounts.find((acc) => acc.isPrimary && acc.type === 'borrowed');
  if (primaryBorrowed) return primaryBorrowed.id;

  const primaryLoan = accounts.find((acc) => acc.isPrimary && acc.type === 'loan');
  if (primaryLoan) return primaryLoan.id;

  const borrowed = accounts.find((acc) => acc.type === 'borrowed');
  if (borrowed) return borrowed.id;

  const loan = accounts.find((acc) => acc.type === 'loan');
  if (loan) return loan.id;

  const credit = accounts.find((acc) => acc.type === 'credit');
  if (credit) return credit.id;

  return null;
}

export function pickDefaultDebtPaymentTargetId(
  accounts: Account[],
  preferredId?: string | null
): string | null {
  if (preferredId) {
    const preferred = accounts.find((acc) => acc.id === preferredId);
    if (preferred && isLiabilityAccountType(preferred.type)) return preferred.id;
  }

  const primaryOwed = accounts.find(
    (acc) => acc.isPrimary && isLiabilityAccountType(acc.type) && acc.balance < 0
  );
  if (primaryOwed) return primaryOwed.id;

  const owed = accounts.find((acc) => isLiabilityAccountType(acc.type) && acc.balance < 0);
  if (owed) return owed.id;

  const primaryLiability = accounts.find(
    (acc) => acc.isPrimary && isLiabilityAccountType(acc.type)
  );
  if (primaryLiability) return primaryLiability.id;

  const anyLiability = accounts.find((acc) => isLiabilityAccountType(acc.type));
  return anyLiability ? anyLiability.id : null;
}

export function pickDefaultLentAccountId(
  accounts: Account[],
  preferPositiveBalance: boolean = false
): string | null {
  if (preferPositiveBalance) {
    const primaryPositive = accounts.find(
      (acc) => acc.isPrimary && acc.type === 'lent' && acc.balance > 0
    );
    if (primaryPositive) return primaryPositive.id;

    const positive = accounts.find((acc) => acc.type === 'lent' && acc.balance > 0);
    if (positive) return positive.id;
  }

  const primaryLent = accounts.find((acc) => acc.isPrimary && acc.type === 'lent');
  if (primaryLent) return primaryLent.id;

  const anyLent = accounts.find((acc) => acc.type === 'lent');
  return anyLent ? anyLent.id : null;
}

export function pickDefaultCashAccountId(
  accounts: Account[],
  preferredId?: string | null,
  excludeId?: string | null
): string | null {
  if (preferredId && preferredId !== excludeId) {
    const preferred = accounts.find((acc) => acc.id === preferredId);
    if (preferred && !isLiabilityAccountType(preferred.type) && preferred.type !== 'lent') {
      return preferred.id;
    }
  }
  return pickDefaultSourceAccountId(accounts, excludeId);
}

export type TransferKind =
  | 'standard'
  | 'debt_payment'
  | 'debt_inflow'
  | 'debt_refinance'
  | 'lend'
  | 'lent_return';

export function classifyTransferKind(
  fromAccount: Pick<Account, 'type'>,
  toAccount: Pick<Account, 'type'>
): TransferKind {
  const isFromLiability = isLiabilityAccountType(fromAccount.type);
  const isToLiability = isLiabilityAccountType(toAccount.type);
  const isFromLent = isLentAccountType(fromAccount.type);
  const isToLent = isLentAccountType(toAccount.type);

  if (isFromLiability && isToLiability) return 'debt_refinance';
  if (isToLiability) return 'debt_payment';
  if (isFromLiability) return 'debt_inflow';
  if (isToLent) return 'lend';
  if (isFromLent) return 'lent_return';
  return 'standard';
}

export interface TransferImpactPreview {
  kind: TransferKind;
  fromBefore: number;
  fromAfter: number;
  toBefore: number;
  toAfter: number;
  isFromLiability: boolean;
  isToLiability: boolean;
  isFromLent: boolean;
  isToLent: boolean;
  fromDebtBefore: number;
  fromDebtAfter: number;
  fromDebtIncreased: number;
  debtBefore: number;
  debtAfter: number;
  debtReduced: number;
  exceedsDebtBy: number;
  fromReceivableBefore: number;
  fromReceivableAfter: number;
  fromReceivableReduced: number;
  fromExceedsReceivableBy: number;
  toReceivableBefore: number;
  toReceivableAfter: number;
  toReceivableIncreased: number;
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
  const isFromLiability = isLiabilityAccountType(fromAccount.type);
  const isToLiability = isLiabilityAccountType(toAccount.type);
  const isFromLent = isLentAccountType(fromAccount.type);
  const isToLent = isLentAccountType(toAccount.type);
  const kind = classifyTransferKind(fromAccount, toAccount);

  const fromDebtBefore = isFromLiability && fromBefore < 0 ? round2(Math.abs(fromBefore)) : 0;
  const fromDebtAfter = isFromLiability && fromAfter < 0 ? round2(Math.abs(fromAfter)) : 0;
  const fromDebtIncreased = round2(Math.max(0, fromDebtAfter - fromDebtBefore));

  const debtBefore = isToLiability && toBefore < 0 ? round2(Math.abs(toBefore)) : 0;
  const debtAfter = isToLiability && toAfter < 0 ? round2(Math.abs(toAfter)) : 0;
  const debtReduced = round2(Math.max(0, debtBefore - debtAfter));
  const exceedsDebtBy =
    isToLiability && safeAmount > 0 && toAfter > 0
      ? round2(toBefore < 0 ? toAfter : safeAmount)
      : 0;

  const fromReceivableBefore = isFromLent && fromBefore > 0 ? fromBefore : 0;
  const fromReceivableAfter = isFromLent && fromAfter > 0 ? fromAfter : 0;
  const fromReceivableReduced = round2(Math.max(0, fromReceivableBefore - fromReceivableAfter));
  const fromExceedsReceivableBy =
    isFromLent && safeAmount > 0 && fromAfter < 0
      ? round2(fromBefore > 0 ? Math.abs(fromAfter) : safeAmount)
      : 0;

  const toReceivableBefore = isToLent && toBefore > 0 ? toBefore : 0;
  const toReceivableAfter = isToLent && toAfter > 0 ? toAfter : 0;
  const toReceivableIncreased = round2(Math.max(0, toReceivableAfter - toReceivableBefore));

  return {
    kind,
    fromBefore,
    fromAfter,
    toBefore,
    toAfter,
    isFromLiability,
    isToLiability,
    isFromLent,
    isToLent,
    fromDebtBefore,
    fromDebtAfter,
    fromDebtIncreased,
    debtBefore,
    debtAfter,
    debtReduced,
    exceedsDebtBy,
    fromReceivableBefore,
    fromReceivableAfter,
    fromReceivableReduced,
    fromExceedsReceivableBy,
    toReceivableBefore,
    toReceivableAfter,
    toReceivableIncreased,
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
 * Returns only the portion of investment holdings value NOT already represented
 * by positive balances on linked `type === 'investment'` accounts.
 */
export function computeAdditionalHoldingsValue(
  accounts: Pick<Account, 'id' | 'type' | 'balance'>[],
  holdings: { accountId?: string | null; currentValue: number }[]
): number {
  const investmentBalances = new Map<string, number>();
  for (const acc of accounts) {
    if (acc.type === 'investment' && Number.isFinite(acc.balance) && acc.balance > 0) {
      investmentBalances.set(acc.id, acc.balance);
    }
  }

  let unlinkedSum = 0;
  const linkedSums = new Map<string, number>();
  for (const h of holdings) {
    const val = Number.isFinite(h.currentValue) && h.currentValue > 0 ? h.currentValue : 0;
    if (val <= 0) continue;
    if (h.accountId && investmentBalances.has(h.accountId)) {
      linkedSums.set(h.accountId, (linkedSums.get(h.accountId) ?? 0) + val);
    } else {
      unlinkedSum += val;
    }
  }

  let additionalLinked = 0;
  for (const [accId, linkedSum] of linkedSums.entries()) {
    const accBal = investmentBalances.get(accId) ?? 0;
    additionalLinked += Math.max(0, linkedSum - accBal);
  }

  return round2(unlinkedSum + additionalLinked);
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
      return safe * (52 / 12);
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

