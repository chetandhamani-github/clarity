import type * as SQLite from 'expo-sqlite';
import { canonicalizeLegacyCategories } from './category-migration';

interface RowMap {
  budget_categories: {
    id: string;
    name: string;
    icon: string;
    budget_limit: number;
    bucket_type: string;
    sort_order: number;
    kind: string;
  }[];
  transactions: {
    id: string;
    type: string;
    category: string;
    splits_json: string | null;
    parsed_tx_id?: string | null;
  }[];
  recurring_transactions: {
    id: string;
    type: string;
    category: string;
    splits_json: string | null;
  }[];
  parsed_transactions: {
    id: string;
    type: string;
    category: string;
  }[];
  merchant_category_rules: {
    id: string;
    merchant_pattern: string;
    category: string;
    updated_at: number;
  }[];
  smart_rules: {
    id: string;
    conditions_json: string;
    actions_json: string;
  }[];
}

function createMockDb(initial: RowMap): { db: SQLite.SQLiteDatabase; state: RowMap } {
  const state: RowMap = JSON.parse(JSON.stringify(initial));

  const db = {
    withTransactionAsync: async (fn: () => Promise<void>) => fn(),
    execAsync: async () => undefined,
    getAllAsync: async (sql: string) => {
      if (sql.includes('PRAGMA table_info(budget_categories)')) {
        return [{ name: 'id' }, { name: 'name' }, { name: 'kind' }];
      }
      if (sql.includes('FROM budget_categories')) return [...state.budget_categories];
      if (sql.includes('FROM recurring_transactions')) return [...state.recurring_transactions];
      if (sql.includes('FROM parsed_transactions')) return [...state.parsed_transactions];
      if (sql.includes('FROM merchant_category_rules')) return [...state.merchant_category_rules];
      if (sql.includes('FROM smart_rules')) return [...state.smart_rules];
      if (sql.includes('FROM transactions')) return [...state.transactions];
      return [];
    },
    runAsync: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith('UPDATE budget_categories')) {
        const [name, icon, limit, bucket, kind, id] = params as [
          string,
          string,
          number,
          string,
          string,
          string,
        ];
        const row = state.budget_categories.find((r) => r.id === id);
        if (row) {
          row.name = name;
          row.icon = icon;
          row.budget_limit = limit;
          row.bucket_type = bucket;
          row.kind = kind;
        }
      } else if (sql.startsWith('DELETE FROM budget_categories')) {
        const [id] = params as [string];
        state.budget_categories = state.budget_categories.filter((r) => r.id !== id);
      } else if (sql.startsWith('INSERT INTO budget_categories')) {
        const [id, name, icon, limit, bucket, sortOrder, kind] = params as [
          string,
          string,
          string,
          number,
          string,
          number,
          string,
        ];
        state.budget_categories.push({
          id,
          name,
          icon,
          budget_limit: limit,
          bucket_type: bucket,
          sort_order: sortOrder,
          kind,
        });
      } else if (sql.startsWith('UPDATE transactions')) {
        const [category, splitsJson, id] = params as [string, string | null, string];
        const row = state.transactions.find((r) => r.id === id);
        if (row) {
          row.category = category;
          if (splitsJson !== null) row.splits_json = splitsJson;
        }
      } else if (sql.startsWith('UPDATE recurring_transactions')) {
        const [category, splitsJson, id] = params as [string, string | null, string];
        const row = state.recurring_transactions.find((r) => r.id === id);
        if (row) {
          row.category = category;
          if (splitsJson !== null) row.splits_json = splitsJson;
        }
      } else if (sql.startsWith('UPDATE parsed_transactions')) {
        const [category, id] = params as [string, string];
        const row = state.parsed_transactions.find((r) => r.id === id);
        if (row) row.category = category;
      } else if (sql.startsWith('UPDATE merchant_category_rules')) {
        const [category, id] = params as [string, string];
        const row = state.merchant_category_rules.find((r) => r.id === id);
        if (row) row.category = category;
      } else if (sql.startsWith('DELETE FROM merchant_category_rules')) {
        const [id] = params as [string];
        state.merchant_category_rules = state.merchant_category_rules.filter((r) => r.id !== id);
      } else if (sql.startsWith('UPDATE smart_rules')) {
        const [conds, actions, id] = params as [string | null, string | null, string];
        const row = state.smart_rules.find((r) => r.id === id);
        if (row) {
          if (conds !== null) row.conditions_json = conds;
          if (actions !== null) row.actions_json = actions;
        }
      }
      return { changes: 1, lastInsertRowId: 1 };
    },
  } as unknown as SQLite.SQLiteDatabase;

  return { db, state };
}

describe('canonicalizeLegacyCategories', () => {
  it('merges duplicate budget categories, sums positive limits, preserves custom categories, and is idempotent', async () => {
    const { db, state } = createMockDb({
      budget_categories: [
        {
          id: 'c1',
          name: 'Dining',
          icon: 'restaurant',
          budget_limit: 2000,
          bucket_type: 'wants',
          sort_order: 2,
          kind: 'expense',
        },
        {
          id: 'c2',
          name: 'Dining & Food Delivery',
          icon: 'restaurant',
          budget_limit: 3000,
          bucket_type: 'wants',
          sort_order: 1,
          kind: 'expense',
        },
        {
          id: 'c3',
          name: 'Pet Care',
          icon: 'pets',
          budget_limit: 1500,
          bucket_type: 'wants',
          sort_order: 10,
          kind: 'expense',
        },
        {
          id: 'c4',
          name: 'Salary / Income',
          icon: 'work',
          budget_limit: 0,
          bucket_type: 'savings',
          sort_order: 14,
          kind: 'expense',
        },
      ],
      transactions: [
        {
          id: 't1',
          type: 'expense',
          category: 'Rent',
          splits_json: JSON.stringify([{ category: 'Utilities', amount: 500 }]),
        },
        { id: 't2', type: 'income', category: 'Income', splits_json: null },
        { id: 't3', type: 'expense', category: 'Pet Care', splits_json: null },
      ],
      recurring_transactions: [
        { id: 'r1', type: 'expense', category: 'Electricity & Bills', splits_json: null },
      ],
      parsed_transactions: [
        { id: 'p1', type: 'DEBIT', category: 'Transportation' },
        { id: 'p2', type: 'CREDIT', category: 'General' },
      ],
      merchant_category_rules: [
        { id: 'm1', merchant_pattern: 'swiggy', category: 'Dining', updated_at: 100 },
        { id: 'm2', merchant_pattern: 'Swiggy', category: 'Food & Dining', updated_at: 200 },
      ],
      smart_rules: [
        {
          id: 's1',
          conditions_json: JSON.stringify([
            { field: 'category', operator: 'equals', value: 'Health & Fitness' },
          ]),
          actions_json: JSON.stringify([{ type: 'set_category', value: 'Rent & Housing' }]),
        },
      ],
    });

    const first = await canonicalizeLegacyCategories(db, { seedMissing: false });

    expect(first.mergedBudgetDuplicates).toBe(1);
    expect(state.budget_categories.find((c) => c.name === 'Food & Dining')?.budget_limit).toBe(5000);
    expect(state.budget_categories.find((c) => c.name === 'Pet Care')?.budget_limit).toBe(1500);
    expect(state.budget_categories.find((c) => c.name === 'Salary')?.kind).toBe('income');

    expect(state.transactions[0]).toEqual({
      id: 't1',
      type: 'expense',
      category: 'Housing',
      splits_json: JSON.stringify([{ category: 'Bills & Utilities', amount: 500 }]),
    });
    expect(state.transactions[1].category).toBe('Other Income');
    expect(state.transactions[2].category).toBe('Pet Care');
    expect(state.recurring_transactions[0].category).toBe('Bills & Utilities');
    expect(state.parsed_transactions[0].category).toBe('Transport');
    expect(state.parsed_transactions[1].category).toBe('Other Income');
    expect(state.merchant_category_rules).toHaveLength(1);
    expect(state.merchant_category_rules[0].category).toBe('Food & Dining');
    expect(JSON.parse(state.smart_rules[0].conditions_json)[0].value).toBe('Health');
    expect(JSON.parse(state.smart_rules[0].actions_json)[0].value).toBe('Housing');

    // Second run is strictly idempotent
    const second = await canonicalizeLegacyCategories(db, { seedMissing: false });
    expect(second).toEqual({
      mergedBudgetDuplicates: 0,
      seededCategories: 0,
      updatedTransactions: 0,
      updatedRecurring: 0,
      updatedParsed: 0,
      updatedMerchantRules: 0,
      updatedSmartRules: 0,
    });
  });

  it('repairs legacy Splitwise settlement income rows from debt categories to Refunds', async () => {
    const { db, state } = createMockDb({
      budget_categories: [],
      transactions: [
        {
          id: 'tx-s1',
          type: 'income',
          category: 'Loan & Debt Repayment',
          splits_json: null,
          parsed_tx_id: 'splitwise_settlement_1',
        },
        {
          id: 'tx-s2',
          type: 'income',
          category: 'Loans & EMI',
          splits_json: null,
          parsed_tx_id: 'splitwise_settlement_2',
        },
        {
          id: 'tx-s3',
          type: 'expense',
          category: 'Loan & Debt Repayment',
          splits_json: null,
          parsed_tx_id: 'splitwise_settlement_3',
        },
      ],
      recurring_transactions: [],
      parsed_transactions: [],
      merchant_category_rules: [],
      smart_rules: [],
    });

    const first = await canonicalizeLegacyCategories(db, { seedMissing: false });
    expect(first.updatedTransactions).toBe(3);
    expect(state.transactions.find((t) => t.id === 'tx-s1')?.category).toBe('Refunds');
    expect(state.transactions.find((t) => t.id === 'tx-s2')?.category).toBe('Refunds');
    expect(state.transactions.find((t) => t.id === 'tx-s3')?.category).toBe('Loans & EMI');

    const second = await canonicalizeLegacyCategories(db, { seedMissing: false });
    expect(second.updatedTransactions).toBe(0);
  });
});
