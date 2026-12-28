import { buildChatHistoryTurns, buildCopilotContext } from './copilot-context';

describe('buildCopilotContext', () => {
  it('produces unambiguous, cross-module consistent metrics with zero cash/investment conflation or runway collisions', () => {
    const context = buildCopilotContext({
      selectedMonth: 11,
      selectedYear: 2026,
      todayYmd: '2026-11-28',
      currencySymbol: '₹',
      totals: { income: 0, expenses: 40000 },
      previousTotals: { income: 80000, expenses: 50000 },
      plan: {
        id: 'bp-1',
        monthlyIncome: 80000,
        needsPercent: 50,
        wantsPercent: 30,
        savingsPercent: 20,
        month: 11,
        year: 2026,
      },
      spending: [
        { category: 'Housing', icon: 'home', limit: 20000, spent: 20000, bucketType: 'needs' },
        { category: 'Food & Dining', icon: 'restaurant', limit: 10000, spent: 10000, bucketType: 'wants' },
        { category: 'Investments', icon: 'trending-up', limit: 10000, spent: 10000, bucketType: 'savings' },
      ],
      accounts: [
        { id: 'a1', name: 'HDFC Savings', type: 'savings', balance: 50000, institution: 'HDFC', lastFour: '1234', createdAt: '' },
        { id: 'a2', name: 'Overdraft Current', type: 'current', balance: -10000, institution: 'ICICI', lastFour: '5678', createdAt: '' },
        { id: 'a3', name: 'Car Loan', type: 'loan', balance: -100000, institution: 'SBI', lastFour: '9999', createdAt: '' },
        { id: 'a4', name: 'Visa Card', type: 'credit', balance: -5000, creditLimit: 50000, institution: 'HDFC', lastFour: '4242', createdAt: '' },
      ],
      portfolioSummary: {
        totalPortfolioValue: 160000, // legacy combined figure (should NOT be reported as investments only!)
        totalHoldingsValue: 120000,
        totalInvestedAmount: 140000,
        holdingsInvestedAmount: 100000,
        liquidCash: 40000,
        unrealizedGainLoss: 20000,
        gainLossPercentage: 20,
        totalNetWorthWithInvestments: 55000,
        allocations: [
          { assetClass: 'equity', label: 'Equity & Mutual Funds', amount: 120000, percentage: 75, color: '#3B82F6', icon: 'trending-up' },
          { assetClass: 'cash', label: 'Liquid Cash & Savings', amount: 40000, percentage: 25, color: '#06B6D4', icon: 'payments' },
        ],
        holdingsCount: 1,
      },
      holdings: [
        {
          id: 'h1',
          name: 'Nifty 50 Index',
          assetClass: 'equity',
          subType: 'mutual_fund',
          investedAmount: 100000,
          currentValue: 120000,
          sipAmount: 5000,
          sipDayOfMonth: 5,
          createdAt: '',
          updatedAt: '',
        },
      ],
      debts: [
        { id: 'a3', name: 'Car Loan', type: 'loan', balance: 100000, interestRate: 9.5, minPayment: 12000 },
        { id: 'a4', name: 'Visa Card', type: 'credit', balance: 5000, interestRate: 36, minPayment: 500, creditLimit: 50000 },
      ],
      billSummary: {
        month: 11,
        year: 2026,
        totalCommitted: 3000,
        totalPaid: 1000,
        totalPending: 2000,
        totalOverdue: 0,
        upcomingCount: 1,
        paidCount: 1,
      },
      recurringTransactions: [
        {
          id: 'r1',
          accountId: 'a1',
          toAccountId: 'a3',
          amount: 12000,
          type: 'transfer',
          merchant: 'Car EMI',
          category: 'Transfer',
          frequency: 'monthly',
          nextProcessDate: '2026-12-01',
          isActive: true,
          accountName: 'HDFC Savings',
          toAccountName: 'Car Loan',
        },
      ],
      subscriptions: [
        {
          id: 's1',
          name: 'Netflix',
          provider: 'Netflix',
          amount: 649,
          billingCycle: 'monthly',
          nextRenewalDate: '2026-12-02',
          status: 'active',
          category: 'subscription',
          createdAt: '',
          updatedAt: '',
        },
      ],
      goals: [
        {
          id: 'g1',
          name: 'Emergency Fund',
          targetAmount: 200000,
          currentAmount: 50000,
          targetDate: '2027-06-01',
          autoSaveAmount: 0,
          category: 'emergency',
          icon: 'savings',
          createdAt: '',
        },
      ],
      safeToSpendSummary: {
        currentLiquidCash: 40000,
        committedBillsTotal: 2000,
        committedRecurringTotal: 12649,
        committedSipTotal: 5000,
        totalCommittedObligations: 19649,
        safetyBuffer: 2000,
        safeToSpendTotal: 18351,
        safeToSpendDaily: 6117,
        daysToNextPayday: 3,
        nextPaydayDate: '2026-12-01',
        paydayDayOfMonth: 1,
        runwayDays: 24,
        dailyDiscretionaryBurn: 333,
        projections: [],
        burnProjections: [],
        cycleProjections: [],
        hasCashCrunch: false,
      },
      healthReport: {
        overallScore: 76,
        grade: 'Strong',
        gradeColor: '#3B82F6',
        headline: 'Resilient',
        summary: 'Good',
        month: 11,
        year: 2026,
        recordedIncome: 0,
        plannedIncome: 80000,
        effectiveIncome: 80000,
        monthlyExpenses: 40000,
        operationalExpenses: 30000,
        savingsAllocations: 10000,
        pillars: {
          runway: { id: 'runway', name: 'Emergency Buffer', score: 15, maxScore: 25, percentage: 60, status: 'fair', metricLabel: 'Liquid Runway', metricValue: '40 Days', description: '', advice: '' },
          savingsRate: { id: 'savings', name: 'Savings Rate', score: 20, maxScore: 20, percentage: 100, status: 'excellent', metricLabel: 'Monthly Savings', metricValue: '63%', description: '', advice: '' },
          creditUtilization: { id: 'credit', name: 'Credit Card Utilization', score: 20, maxScore: 20, percentage: 100, status: 'excellent', metricLabel: 'Credit Ratio', metricValue: '10%', description: '', advice: '' },
          debtBurden: { id: 'debt', name: 'Debt-to-Income', score: 17, maxScore: 20, percentage: 85, status: 'good', metricLabel: 'DTI Burden', metricValue: '16%', description: '', advice: '' },
          budgetAdherence: { id: 'budget', name: 'Budget Discipline', score: 15, maxScore: 15, percentage: 100, status: 'excellent', metricLabel: 'Spend / Income', metricValue: '38%', description: '', advice: '' },
        },
        actionableTips: [],
      },
      topMerchants: [{ merchant: 'Swiggy', total: 4500 }],
      recentTransactions: [
        {
          id: 't1',
          accountId: 'a1',
          accountName: 'HDFC Savings',
          amount: 450,
          type: 'expense',
          merchant: 'Swiggy',
          category: 'Food & Dining',
          date: '2026-11-28T12:00:00Z',
          isRecurring: false,
          note: 'private note should not leak',
        },
      ],
    });

    expect(context).toContain('Selected: 11/2026 (Month-to-date)');
    expect(context).toContain('Recorded Income: ₹0');
    expect(context).toContain('Planned Income: ₹80000');
    expect(context).toContain('Operational Expenses (excl. Savings/Investments): ₹30000');
    expect(context).toContain('Savings/Investment Allocations: ₹10000');
    expect(context).toContain('True Monthly Savings (effective income - operational expenses): ₹50000 (62.5%)');
    expect(context).toContain('Prev Month: Income ₹80000 (-100.0%), Total Outflow ₹50000 (-20.0%)');
    expect(context).toContain('Liquid Cash (nets overdrafts): ₹40000');
    expect(context).toContain('Total Net Worth: ₹55000');
    expect(context).toContain('Holdings Value (excl. bank cash): ₹120000');
    expect(context).toContain('Invested Capital: ₹100000');
    expect(context).toContain('Debt EMIs: ₹12000');
    expect(context).toContain('Subscriptions: ₹649');
    expect(context).toContain('SIPs: ₹5000');
    expect(context).toContain('Cashflow Runway (30d forward incl. scheduled bills/burn): 24 days');
    expect(context).toContain('Emergency Reserve Runway (historical burn rate): 40 Days');
    expect(context).toContain('Swiggy: ₹4500');
    expect(context).toContain('2026-11-28 Swiggy [Food & Dining, expense]: ₹450');
    // Privacy guard: never leak account lastFour digits or raw notes
    expect(context).not.toContain('1234');
    expect(context).not.toContain('4242');
    expect(context).not.toContain('private note should not leak');
  });

  it('excludes error messages and caps history length in buildChatHistoryTurns', () => {
    const turns = buildChatHistoryTurns(
      [
        { sender: 'user', text: 'q1' },
        { sender: 'assistant', text: 'error', isError: true },
        { sender: 'assistant', text: 'a1' },
        { sender: 'user', text: 'q2' },
        { sender: 'assistant', text: 'a2' },
      ],
      2
    );
    expect(turns).toEqual([
      { role: 'user', content: 'q2' },
      { role: 'assistant', content: 'a2' },
    ]);
  });

  it('does not double-count investment holdings already represented by a linked investment account', () => {
    const context = buildCopilotContext({
      selectedMonth: 12,
      selectedYear: 2026,
      todayYmd: '2026-12-28',
      currencySymbol: '₹',
      totals: { income: 50000, expenses: 65000 },
      plan: {
        id: 'bp-1',
        monthlyIncome: 50000,
        needsPercent: 50,
        wantsPercent: 30,
        savingsPercent: 20,
        month: 12,
        year: 2026,
      },
      spending: [
        { category: 'Housing', icon: 'home', limit: 30000, spent: 65000, bucketType: 'needs' },
      ],
      accounts: [
        { id: 'bank-1', name: 'Bank', type: 'savings', balance: 40000, institution: 'HDFC', lastFour: '1111', createdAt: '' },
        { id: 'inv-1', name: 'Groww', type: 'investment', balance: 100000, institution: 'Groww', lastFour: '2222', createdAt: '' },
      ],
      portfolioSummary: null,
      holdings: [
        {
          id: 'h-linked',
          name: 'Index Fund',
          assetClass: 'equity',
          subType: 'mutual_fund',
          accountId: 'inv-1',
          investedAmount: 80000,
          currentValue: 100000,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'h-unlinked',
          name: 'Gold ETF',
          assetClass: 'gold',
          subType: 'etf',
          investedAmount: 15000,
          currentValue: 20000,
          createdAt: '',
          updatedAt: '',
        },
      ],
      debts: [],
      billSummary: null,
      recurringTransactions: [],
      subscriptions: [],
      goals: [],
      safeToSpendSummary: null,
      healthReport: null,
    });

    // 40k bank + 100k Groww account + 20k unlinked Gold ETF = 160k (NOT 260k!)
    expect(context).toContain('Total Net Worth: ₹160000');
    expect(context).toContain('Additional Unlinked Holdings Added to Net Worth: ₹20000');
    expect(context).toContain('Monthly Deficit (effective income - operational expenses): -₹15000');
    expect(context).toContain('do NOT add them together');
  });
});
