import type {
  Account,
  BudgetPlan,
  CategorySpending,
  Goal,
  InvestmentHolding,
  MonthlyBillSummary,
  MonthlyTotals,
  PortfolioSummary,
  RecurringTransactionWithAccount,
  SafeToSpendSummary,
  TransactionWithAccount,
} from '@/types';
import type { Subscription } from '@/modules/bills/types/bill.types';
import type { FinancialHealthReport } from '@/services/analytics/financial-health-engine';
import type { DebtItem } from '@/services/debt/debt-payoff-service';
import {
  computeAdditionalHoldingsValue,
  computeMonthlyCommitmentsSummary,
  computeNetWorth,
  isLiabilityAccountType,
  isLiquidAccountType,
} from '@/utils/account-metrics';
import { formatLocalDateYmd } from '@/utils/date';
import type { ChatHistoryTurn } from '@/services/api/types';

export interface CopilotContextSnapshot {
  selectedMonth: number;
  selectedYear: number;
  todayYmd?: string;
  currencySymbol: string;
  totals: MonthlyTotals;
  previousTotals?: MonthlyTotals | null;
  plan: BudgetPlan | null;
  spending: CategorySpending[];
  accounts: Account[];
  portfolioSummary: PortfolioSummary | null;
  holdings: InvestmentHolding[];
  debts: DebtItem[];
  billSummary: MonthlyBillSummary | null;
  recurringTransactions: RecurringTransactionWithAccount[];
  subscriptions: Subscription[];
  goals: Goal[];
  safeToSpendSummary: SafeToSpendSummary | null;
  healthReport: FinancialHealthReport | null;
  topMerchants?: { merchant: string; total: number }[];
  recentTransactions?: TransactionWithAccount[];
}

function fmtAmt(sym: string, value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const rounded = Math.round(safe * 100) / 100;
  return Number.isInteger(rounded) ? `${sym}${rounded}` : `${sym}${rounded.toFixed(2)}`;
}

function pctDelta(current: number, previous: number): string | null {
  if (!Number.isFinite(previous) || previous <= 0) return null;
  const delta = ((current - previous) / previous) * 100;
  const sign = delta >= 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}%`;
}

/**
 * Builds an anonymized, zero-contradiction financial snapshot for Clarity Copilot.
 * Uses the exact same canonical metric definitions shared across Home, Plan, Analytics,
 * Accounts, Investments, Cashflow, and Financial Health.
 */
export function buildCopilotContext(snapshot: CopilotContextSnapshot): string {
  const parts: string[] = [];
  const sym = snapshot.currencySymbol || '₹';
  const todayYmd = snapshot.todayYmd ?? formatLocalDateYmd(new Date());
  const [curYear, curMonth] = todayYmd.split('-').map(Number);
  const isCurrentMonth =
    snapshot.selectedYear === curYear && snapshot.selectedMonth === curMonth;
  const isPastMonth =
    snapshot.selectedYear < curYear ||
    (snapshot.selectedYear === curYear && snapshot.selectedMonth < curMonth);
  const periodMode = isCurrentMonth
    ? 'Month-to-date'
    : isPastMonth
      ? 'Past completed month'
      : 'Upcoming month';

  // 1. Period
  parts.push(
    `[PERIOD] Selected: ${snapshot.selectedMonth}/${snapshot.selectedYear} (${periodMode}), Today: ${todayYmd}`
  );

  // 2. Unified Income, Operational Spend, Savings Allocations & MoM Delta
  const recordedIncome = Math.max(0, snapshot.totals?.income || 0);
  const plannedIncome =
    snapshot.plan && snapshot.plan.monthlyIncome > 0 ? snapshot.plan.monthlyIncome : 0;
  const effectiveIncome = Math.max(recordedIncome, plannedIncome);
  const totalExpenses = Math.max(0, snapshot.totals?.expenses || 0);

  const safeSpending = Array.isArray(snapshot.spending) ? snapshot.spending : [];
  let needsSpent = 0;
  let wantsSpent = 0;
  let savingsAllocations = 0;
  for (const s of safeSpending) {
    if (s.bucketType === 'needs') needsSpent += s.spent;
    else if (s.bucketType === 'wants') wantsSpent += s.spent;
    else if (s.bucketType === 'savings') savingsAllocations += s.spent;
  }
  savingsAllocations = Math.min(totalExpenses, Math.round(savingsAllocations * 100) / 100);
  const operationalExpenses = Math.max(0, totalExpenses - savingsAllocations);
  const netCashFlow = recordedIncome - totalExpenses;
  const rawMonthlyBalance = effectiveIncome - operationalExpenses;
  const trueMonthlySavings = Math.max(0, rawMonthlyBalance);
  const trueSavingsRate =
    effectiveIncome > 0 ? ((trueMonthlySavings / effectiveIncome) * 100).toFixed(1) : '0.0';
  const deficitNote =
    effectiveIncome > 0 && rawMonthlyBalance < 0
      ? `, Monthly Deficit (effective income - operational expenses): -${fmtAmt(sym, Math.abs(rawMonthlyBalance))}`
      : '';

  let cashflowLine = `[INCOME & CASHFLOW] Recorded Income: ${fmtAmt(sym, recordedIncome)}, Planned Income: ${fmtAmt(sym, plannedIncome)}, Effective Income: ${fmtAmt(sym, effectiveIncome)}, Operational Expenses (excl. Savings/Investments): ${fmtAmt(sym, operationalExpenses)}, Savings/Investment Allocations: ${fmtAmt(sym, savingsAllocations)}, Total Outflow Expenses: ${fmtAmt(sym, totalExpenses)}, Net Cash Flow (recorded income - total outflow): ${netCashFlow >= 0 ? '+' : '-'}${fmtAmt(sym, Math.abs(netCashFlow))}, True Monthly Savings (effective income - operational expenses): ${fmtAmt(sym, trueMonthlySavings)} (${trueSavingsRate}%)${deficitNote}`;

  if (snapshot.previousTotals) {
    const prevInc = Math.max(0, snapshot.previousTotals.income || 0);
    const prevExp = Math.max(0, snapshot.previousTotals.expenses || 0);
    const expChange = pctDelta(totalExpenses, prevExp);
    const incChange = pctDelta(recordedIncome, prevInc);
    cashflowLine += ` | Prev Month: Income ${fmtAmt(sym, prevInc)}${incChange ? ` (${incChange})` : ''}, Total Outflow ${fmtAmt(sym, prevExp)}${expChange ? ` (${expChange})` : ''}`;
  }
  parts.push(cashflowLine);

  // 3. Budget Plan & 50/30/20 Buckets (matched to selectedMonth/selectedYear)
  if (snapshot.plan) {
    const needsTarget = (snapshot.plan.monthlyIncome * snapshot.plan.needsPercent) / 100;
    const wantsTarget = (snapshot.plan.monthlyIncome * snapshot.plan.wantsPercent) / 100;
    const savingsTarget = (snapshot.plan.monthlyIncome * snapshot.plan.savingsPercent) / 100;
    parts.push(
      `[BUDGET PLAN] Monthly Income Target: ${fmtAmt(sym, snapshot.plan.monthlyIncome)} | Needs (${snapshot.plan.needsPercent}%): ${fmtAmt(sym, needsSpent)} / ${fmtAmt(sym, needsTarget)} | Wants (${snapshot.plan.wantsPercent}%): ${fmtAmt(sym, wantsSpent)} / ${fmtAmt(sym, wantsTarget)} | Savings (${snapshot.plan.savingsPercent}%): ${fmtAmt(sym, savingsAllocations)} / ${fmtAmt(sym, savingsTarget)}`
    );
  } else {
    parts.push('[BUDGET PLAN] No budget plan configured for this period.');
  }

  // 4. All Active Spending Categories
  const activeSpending = safeSpending
    .filter((s) => s.spent > 0)
    .sort((a, b) => b.spent - a.spent);
  if (activeSpending.length > 0) {
    const catList = activeSpending
      .map((s) => {
        const capInfo =
          s.limit > 0
            ? ` (Cap: ${fmtAmt(sym, s.limit)}, ${Math.round((s.spent / s.limit) * 100)}%)`
            : '';
        return `${s.category}: ${fmtAmt(sym, s.spent)}${capInfo}`;
      })
      .join(', ');
    parts.push(`[SPENDING CATEGORIES] ${catList}`);
  } else {
    parts.push('[SPENDING CATEGORIES] No expense activity recorded for this period.');
  }

  // 5. Net Worth, Liquid Cash & Accounts (strictly consistent via computeNetWorth)
  const safeAccounts = Array.isArray(snapshot.accounts) ? snapshot.accounts : [];
  const safeHoldings = Array.isArray(snapshot.holdings) ? snapshot.holdings : [];
  const holdingsOnlyValue =
    snapshot.portfolioSummary?.totalHoldingsValue ??
    safeHoldings.reduce((sum, h) => sum + (h.currentValue || 0), 0);
  const holdingsInvested =
    snapshot.portfolioSummary?.holdingsInvestedAmount ??
    safeHoldings.reduce((sum, h) => sum + (h.investedAmount || 0), 0);
  const additionalHoldingsValue = computeAdditionalHoldingsValue(safeAccounts, safeHoldings);
  const netWorthMetrics = computeNetWorth(safeAccounts, additionalHoldingsValue);

  const overdraftAccounts = safeAccounts.filter(
    (a) => isLiquidAccountType(a.type) && a.balance < 0
  );
  const accountBreakdown = safeAccounts
    .map((a) => `${a.name} (${a.type}): ${fmtAmt(sym, a.balance)}`)
    .join(', ');
  const linkedHoldingsNote =
    additionalHoldingsValue !== Math.round(holdingsOnlyValue * 100) / 100
      ? `, Additional Unlinked Holdings Added to Net Worth: ${fmtAmt(sym, additionalHoldingsValue)} (linked investment accounts already counted in account balances)`
      : '';

  parts.push(
    `[NET WORTH & ACCOUNTS] Total Net Worth: ${fmtAmt(sym, netWorthMetrics.netWorth)}, Total Assets: ${fmtAmt(sym, netWorthMetrics.totalAssets)}, Total Liabilities: ${fmtAmt(sym, netWorthMetrics.totalLiabilities)}, Accounts Net Balance: ${fmtAmt(sym, netWorthMetrics.accountsNetBalance)}, Liquid Cash (nets overdrafts): ${fmtAmt(sym, netWorthMetrics.liquidCash)}${linkedHoldingsNote}${
      overdraftAccounts.length > 0
        ? ` [Overdrafts: ${overdraftAccounts.map((a) => `${a.name} ${fmtAmt(sym, a.balance)}`).join(', ')}]`
        : ''
    }${accountBreakdown ? ` | Accounts: ${accountBreakdown}` : ''}`
  );

  // 6. Investments Only (excludes bank cash!)
  if (safeHoldings.length > 0 || holdingsOnlyValue > 0) {
    const gainLoss = holdingsOnlyValue - holdingsInvested;
    const gainPct = holdingsInvested > 0 ? (gainLoss / holdingsInvested) * 100 : 0;
    const gainSign = gainLoss >= 0 ? '+' : '-';
    const pctSign = gainLoss >= 0 ? '+' : '';
    const allocSummary = (snapshot.portfolioSummary?.allocations || [])
      .filter((a) => a.assetClass !== 'cash' && a.amount > 0)
      .map((a) => {
        const pct = holdingsOnlyValue > 0 ? (a.amount / holdingsOnlyValue) * 100 : 0;
        return `${a.label}: ${fmtAmt(sym, a.amount)} (${pct.toFixed(1)}%)`;
      })
      .join(', ');
    const topHoldingsList = [...safeHoldings]
      .sort((a, b) => (b.currentValue || 0) - (a.currentValue || 0))
      .slice(0, 15);
    const topHoldings = topHoldingsList
      .map(
        (h) =>
          `${h.name} (${h.subType || h.assetClass}): ${fmtAmt(sym, h.currentValue)} [Cost: ${fmtAmt(sym, h.investedAmount)}${h.sipAmount ? `, SIP: ${fmtAmt(sym, h.sipAmount)}/mo` : ''}]`
      )
      .join(', ');
    const holdingsTruncNote =
      safeHoldings.length > topHoldingsList.length
        ? ` (showing top ${topHoldingsList.length} of ${safeHoldings.length})`
        : '';

    parts.push(
      `[INVESTMENTS ONLY] Holdings Value (excl. bank cash): ${fmtAmt(sym, holdingsOnlyValue)}, Invested Capital: ${fmtAmt(sym, holdingsInvested)}, Unrealized Gain/Loss: ${gainSign}${fmtAmt(sym, Math.abs(gainLoss))} (${pctSign}${gainPct.toFixed(1)}%), Holdings Count: ${safeHoldings.length}${
        allocSummary ? `, Allocation: [${allocSummary}]` : ''
      }${topHoldings ? `, Holdings${holdingsTruncNote}: [${topHoldings}]` : ''}`
    );
  } else {
    parts.push('[INVESTMENTS ONLY] No investment holdings recorded yet.');
  }

  // 7. Debts & Credit Utilization
  const safeDebts = Array.isArray(snapshot.debts) ? snapshot.debts : [];
  const totalDebt = safeDebts.reduce((sum, d) => sum + (d.balance || 0), 0);
  const creditAccounts = safeAccounts.filter((a) => a.type === 'credit');
  const totalCreditLimit = creditAccounts.reduce(
    (sum, a) => sum + Math.max(0, a.creditLimit || 0),
    0
  );
  const totalCreditUsed = creditAccounts.reduce(
    (sum, a) => sum + (a.balance < 0 ? Math.abs(a.balance) : 0),
    0
  );
  const creditUtilNote =
    creditAccounts.length > 0 && totalCreditLimit > 0
      ? `, Credit Utilization: ${Math.round((totalCreditUsed / totalCreditLimit) * 100)}% (${fmtAmt(sym, totalCreditUsed)} / ${fmtAmt(sym, totalCreditLimit)})`
      : '';

  if (safeDebts.length > 0) {
    const debtDetails = safeDebts
      .map(
        (d) =>
          `${d.name} (${d.type}): ${fmtAmt(sym, d.balance)}, Min: ${fmtAmt(sym, d.minPayment)}/mo${
            d.interestRate ? ` @ ${d.interestRate}% APR` : ''
          }`
      )
      .join(', ');
    parts.push(
      `[DEBTS & CREDIT] Total Outstanding Debt: ${fmtAmt(sym, totalDebt)} across ${safeDebts.length} account(s)${creditUtilNote} | ${debtDetails}`
    );
  } else {
    parts.push(`[DEBTS & CREDIT] Total Outstanding Debt: ${fmtAmt(sym, 0)}${creditUtilNote} (No active debts)`);
  }

  // 8. Unified Commitments (Bills + Recurring Expenses + Debt EMIs + Active Subscriptions + SIPs)
  const safeRecurring = Array.isArray(snapshot.recurringTransactions)
    ? snapshot.recurringTransactions
    : [];
  const safeSubs = Array.isArray(snapshot.subscriptions) ? snapshot.subscriptions : [];
  const commitments = computeMonthlyCommitmentsSummary({
    accounts: safeAccounts,
    recurring: safeRecurring,
    subscriptions: safeSubs,
    holdings: safeHoldings,
  });

  const billPart = snapshot.billSummary
    ? `Bills This Month: Committed ${fmtAmt(sym, snapshot.billSummary.totalCommitted || 0)}, Paid ${fmtAmt(sym, snapshot.billSummary.totalPaid || 0)}, Pending ${fmtAmt(sym, snapshot.billSummary.totalPending || 0)}, Overdue ${fmtAmt(sym, snapshot.billSummary.totalOverdue || 0)}, Upcoming Count ${snapshot.billSummary.upcomingCount || 0}`
    : 'Bills This Month: none';

  const accountById = new Map(safeAccounts.map((a) => [a.id, a]));
  const activeSubs = safeSubs.filter((s) => s.status === 'active');
  const shownRecurring = safeRecurring.slice(0, 10);
  const shownSubs = activeSubs.slice(0, 10);
  const recurringLabels = shownRecurring.map((rt) => {
    const dst = rt.toAccountId ? accountById.get(rt.toAccountId) : undefined;
    const isDebtPay = rt.type === 'transfer' && dst && isLiabilityAccountType(dst.type);
    const kind = isDebtPay ? 'debt-paydown' : rt.type;
    return `${rt.merchant || rt.category} (${kind}): ${fmtAmt(sym, rt.amount)} [${rt.frequency}, next: ${rt.nextProcessDate}]`;
  });
  const subLabels = shownSubs.map(
    (s) => `${s.name}: ${fmtAmt(sym, s.amount)} [${s.billingCycle}, next: ${s.nextRenewalDate}]`
  );
  const recurringCountNote =
    safeRecurring.length > shownRecurring.length
      ? ` (showing ${shownRecurring.length} of ${safeRecurring.length})`
      : '';
  const subCountNote =
    activeSubs.length > shownSubs.length
      ? ` (showing ${shownSubs.length} of ${activeSubs.length})`
      : '';

  parts.push(
    `[COMMITMENTS & BILLS] ${billPart} (Bills This Month may overlap with Active Subscriptions/Recurring — do NOT add them together) | Est. Monthly Recurring Total (canonical sum of all items): ${fmtAmt(sym, commitments.totalEstimatedMonthly)} (Recurring Expenses: ${fmtAmt(sym, commitments.monthlyRecurringExpenses)}, Debt EMIs: ${fmtAmt(sym, commitments.monthlyDebtTransfers)}, Subscriptions: ${fmtAmt(sym, commitments.monthlySubscriptions)}, SIPs: ${fmtAmt(sym, commitments.monthlySipTotal)})${
      recurringLabels.length > 0 ? ` | Recurring Schedules${recurringCountNote}: ${recurringLabels.join(', ')}` : ''
    }${subLabels.length > 0 ? ` | Active Subscriptions${subCountNote}: ${subLabels.join(', ')}` : ''}`
  );

  // 9. Savings Goals
  const safeGoals = Array.isArray(snapshot.goals) ? snapshot.goals : [];
  if (safeGoals.length > 0) {
    const goalsList = safeGoals
      .slice(0, 10)
      .map((g) => {
        const pct = g.targetAmount > 0 ? Math.round((g.currentAmount / g.targetAmount) * 100) : 0;
        const targetInfo = g.targetDate ? `, target: ${g.targetDate}` : '';
        return `${g.name}: ${fmtAmt(sym, g.currentAmount)}/${fmtAmt(sym, g.targetAmount)} (${pct}%${targetInfo})`;
      })
      .join(', ');
    parts.push(`[SAVINGS GOALS] ${goalsList}`);
  }

  // 10. Explicitly Separated Runway Metrics & Safe to Spend
  const s = snapshot.safeToSpendSummary;
  const emergencyRunway = snapshot.healthReport?.pillars.runway.metricValue ?? 'N/A';
  if (s) {
    parts.push(
      `[RUNWAY & SAFE TO SPEND] Safe to Spend Total (until payday): ${fmtAmt(sym, s.safeToSpendTotal || 0)}, Daily Safe to Spend: ${fmtAmt(sym, s.safeToSpendDaily || 0)}/day, Cashflow Runway (30d forward incl. scheduled bills/burn): ${s.runwayDays ?? 0} days, Emergency Reserve Runway (historical burn rate): ${emergencyRunway}, Days to Payday: ${s.daysToNextPayday || 0} (next: ${s.nextPaydayDate}), Safety Buffer: ${fmtAmt(sym, s.safetyBuffer || 0)}${
        s.hasCashCrunch
          ? `, ALERT: Cash crunch projected on ${s.cashCrunchDate} (shortfall ${fmtAmt(sym, s.cashCrunchShortfall || 0)})`
          : ''
      }`
    );
  } else {
    parts.push(`[RUNWAY & SAFE TO SPEND] Emergency Reserve Runway (historical burn rate): ${emergencyRunway}`);
  }

  // 11. Top Merchants & Recent Transactions (anonymized: no refs/notes/PII)
  if (snapshot.topMerchants && snapshot.topMerchants.length > 0) {
    const merchantsList = snapshot.topMerchants
      .slice(0, 8)
      .map((m) => `${m.merchant}: ${fmtAmt(sym, m.total)}`)
      .join(', ');
    parts.push(`[TOP MERCHANTS] ${merchantsList}`);
  }

  if (snapshot.recentTransactions && snapshot.recentTransactions.length > 0) {
    const shownRecent = snapshot.recentTransactions.slice(0, 10);
    const recentList = shownRecent
      .map((tx) => {
        const day = tx.date.split('T')[0];
        const label = tx.merchant && tx.merchant.trim() ? tx.merchant.trim() : tx.category;
        return `${day} ${label} [${tx.category}, ${tx.type}]: ${fmtAmt(sym, tx.amount)}`;
      })
      .join('; ');
    parts.push(
      `[RECENT TRANSACTIONS] (sample of latest ${shownRecent.length} for selected month — NOT exhaustive, do not sum as full total) ${recentList}`
    );
  }

  // 12. Financial Health Score
  if (snapshot.healthReport) {
    const h = snapshot.healthReport;
    parts.push(
      `[FINANCIAL HEALTH SCORE] Overall: ${h.overallScore}/100 (${h.grade} - ${h.headline}), Emergency Runway: ${h.pillars.runway.metricValue} (${h.pillars.runway.score}/${h.pillars.runway.maxScore}), True Savings Rate: ${h.pillars.savingsRate.metricValue} (${h.pillars.savingsRate.score}/${h.pillars.savingsRate.maxScore}), Credit Utilization: ${h.pillars.creditUtilization.metricValue} (${h.pillars.creditUtilization.score}/${h.pillars.creditUtilization.maxScore}), DTI: ${h.pillars.debtBurden.metricValue} (${h.pillars.debtBurden.score}/${h.pillars.debtBurden.maxScore}), Spend/Income: ${h.pillars.budgetAdherence.metricValue} (${h.pillars.budgetAdherence.score}/${h.pillars.budgetAdherence.maxScore})`
    );
  }

  return parts.join('\n');
}

export function buildChatHistoryTurns(
  messages: { sender: 'user' | 'assistant'; text: string; isError?: boolean }[],
  maxTurns = 6
): ChatHistoryTurn[] {
  return messages
    .filter((m) => !m.isError && m.text.trim().length > 0)
    .slice(-maxTurns)
    .map((m) => ({
      role: m.sender,
      content: m.text.trim().slice(0, 600),
    }));
}
