import {
  extractCategoryTransactions,
  getMonthDateBounds,
  shiftMonthYear,
} from './category-analytics';
import type { TransactionWithAccount } from '@/types';

function makeTx(overrides: Partial<TransactionWithAccount> & { id: string }): TransactionWithAccount {
  return {
    accountId: 'acc-1',
    accountName: 'HDFC Savings',
    amount: 500,
    type: 'expense',
    merchant: 'Swiggy',
    category: 'Food & Dining',
    date: '2026-12-10T12:00:00.000Z',
    isRecurring: false,
    note: '',
    ...overrides,
  };
}

describe('category-analytics', () => {
  it('computes accurate local month bounds including leap years', () => {
    expect(getMonthDateBounds(2, 2024)).toEqual({
      dateFrom: '2024-02-01',
      dateTo: '2024-02-29',
      daysInMonth: 29,
    });
    expect(getMonthDateBounds(12, 2026)).toEqual({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-31',
      daysInMonth: 31,
    });
  });

  it('shifts month and year cleanly across year boundaries', () => {
    expect(shiftMonthYear(1, 2026, -1)).toEqual({ month: 12, year: 2025 });
    expect(shiftMonthYear(12, 2026, 1)).toEqual({ month: 1, year: 2027 });
  });

  it('attributes split portions and legacy aliases identically to budget-dao', () => {
    const txs: TransactionWithAccount[] = [
      makeTx({ id: 't1', merchant: 'Blinkit', category: 'Groceries', amount: 800, date: '2026-12-05' }),
      makeTx({
        id: 't2',
        merchant: 'DMart',
        category: 'Shopping',
        amount: 2000,
        date: '2026-12-12',
        splits: [
          { category: 'Groceries', amount: 1200 },
          { category: 'Shopping', amount: 800 },
        ],
      }),
      makeTx({
        id: 't3',
        merchant: 'BigBasket',
        category: 'grocery', // legacy alias
        amount: 400,
        date: '2026-12-18',
      }),
      makeTx({
        id: 't4',
        merchant: 'Refund',
        category: 'Groceries',
        type: 'income',
        amount: 300,
        date: '2026-12-19',
      }),
      makeTx({
        id: 't5',
        merchant: 'Zomato',
        category: 'Food & Dining',
        amount: 600,
        date: '2026-12-20',
      }),
    ];

    const result = extractCategoryTransactions(txs, 'Groceries');
    expect(result.totalSpent).toBe(2400);
    expect(result.transactionCount).toBe(3);
    expect(result.items.map((i) => i.transaction.id)).toEqual(['t3', 't2', 't1']);
    expect(result.items[1]).toMatchObject({ attributedAmount: 1200, isSplit: true });
    expect(result.items[0]).toMatchObject({ attributedAmount: 400, isSplit: false });
    expect(result.topMerchants[0]).toMatchObject({
      merchant: 'DMart',
      total: 1200,
      count: 1,
      sharePercent: 50,
    });
  });

  it('combines repeated merchants case-insensitively and handles multiple splits in same category', () => {
    const txs: TransactionWithAccount[] = [
      makeTx({ id: 'a', merchant: 'Swiggy', amount: 250, date: '2026-12-01' }),
      makeTx({ id: 'b', merchant: 'swiggy', amount: 350, date: '2026-12-02' }),
      makeTx({
        id: 'c',
        merchant: 'Mall',
        amount: 1000,
        date: '2026-12-03',
        splits: [
          { category: 'Dining', amount: 200 },
          { category: 'Food & Dining', amount: 200 },
          { category: 'Shopping', amount: 600 },
        ],
      }),
    ];

    const result = extractCategoryTransactions(txs, 'Food & Dining');
    expect(result.totalSpent).toBe(1000);
    expect(result.transactionCount).toBe(3);
    expect(result.topMerchants[0]).toMatchObject({
      merchant: 'Swiggy',
      total: 600,
      count: 2,
      sharePercent: 60,
    });
    expect(result.topMerchants[1]).toMatchObject({
      merchant: 'Mall',
      total: 400,
      count: 1,
      sharePercent: 40,
    });
  });
});
