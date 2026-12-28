import type * as SQLite from 'expo-sqlite';
import {
  ALL_CANONICAL_CATEGORIES,
  getCategoryMeta,
  normalizeCategoryName,
  resolveCategoryKind,
} from '@/constants/categories';
import type { TransactionType } from '@/types';

export const CATEGORY_CANONICALIZATION_MMKV_KEY = 'clarity_categories_canonicalized_v1';

function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

interface BudgetCatRow {
  id: string;
  name: string;
  icon: string;
  budget_limit: number;
  bucket_type: string;
  sort_order: number;
  kind?: string;
}

interface TxCatRow {
  id: string;
  type?: string;
  category: string;
  splits_json?: string | null;
  parsed_tx_id?: string | null;
}

interface MerchantRuleRow {
  id: string;
  merchant_pattern: string;
  category: string;
  updated_at?: number;
}

interface SmartRuleRow {
  id: string;
  conditions_json: string;
  actions_json: string;
}

function normalizeSplitsJson(raw: string | null | undefined, txType: TransactionType): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    let changed = false;
    const updated = parsed.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const split = item as { category?: unknown; amount?: unknown };
      if (typeof split.category !== 'string') return item;
      const normalized = normalizeCategoryName(split.category, txType);
      if (normalized !== split.category) {
        changed = true;
        return { ...split, category: normalized };
      }
      return item;
    });
    return changed ? JSON.stringify(updated) : null;
  } catch {
    return null;
  }
}

function toTransactionType(rawType?: string): TransactionType {
  if (rawType === 'income' || rawType === 'CREDIT') return 'income';
  if (rawType === 'transfer') return 'transfer';
  return 'expense';
}

export async function ensureBudgetCategoriesKindColumn(
  db: SQLite.SQLiteDatabase
): Promise<void> {
  try {
    const info = await db.getAllAsync<{ name: string }>('PRAGMA table_info(budget_categories)');
    if (info && !info.some((col) => col.name === 'kind')) {
      await db.execAsync(
        "ALTER TABLE budget_categories ADD COLUMN kind TEXT NOT NULL DEFAULT 'expense';"
      );
    }
  } catch {
    // Column may already exist or PRAGMA unavailable in mocked test DB
  }
}

async function runInTransaction(
  db: SQLite.SQLiteDatabase,
  work: () => Promise<void>
): Promise<void> {
  if (typeof db.withTransactionAsync === 'function') {
    await db.withTransactionAsync(work);
    return;
  }
  await db.execAsync('BEGIN TRANSACTION');
  try {
    await work();
    await db.execAsync('COMMIT');
  } catch (error) {
    await db.execAsync('ROLLBACK');
    throw error;
  }
}

export interface CanonicalizeCategoriesOptions {
  seedMissing?: boolean;
}

export interface CanonicalizeCategoriesSummary {
  mergedBudgetDuplicates: number;
  seededCategories: number;
  updatedTransactions: number;
  updatedRecurring: number;
  updatedParsed: number;
  updatedMerchantRules: number;
  updatedSmartRules: number;
}

/**
 * Losslessly normalizes legacy/duplicate category names across all category-bearing
 * SQLite tables without deleting transactions or discarding non-zero budget limits.
 * Safe to call repeatedly (idempotent).
 */
export async function canonicalizeLegacyCategories(
  db: SQLite.SQLiteDatabase,
  options: CanonicalizeCategoriesOptions = {}
): Promise<CanonicalizeCategoriesSummary> {
  const { seedMissing = false } = options;
  await ensureBudgetCategoriesKindColumn(db);

  const summary: CanonicalizeCategoriesSummary = {
    mergedBudgetDuplicates: 0,
    seededCategories: 0,
    updatedTransactions: 0,
    updatedRecurring: 0,
    updatedParsed: 0,
    updatedMerchantRules: 0,
    updatedSmartRules: 0,
  };

  await runInTransaction(db, async () => {
    // 1. Deduplicate and canonicalize budget_categories
    const catRows = await db.getAllAsync<BudgetCatRow>('SELECT * FROM budget_categories');
    const grouped = new Map<string, BudgetCatRow[]>();

    for (const row of catRows) {
      const rowKind: TransactionType | undefined =
        row.kind === 'income' || row.kind === 'transfer' ? row.kind : undefined;
      const canonicalName = normalizeCategoryName(row.name, rowKind);
      const key = canonicalName.toLowerCase();
      const bucket = grouped.get(key);
      if (bucket) {
        bucket.push(row);
      } else {
        grouped.set(key, [row]);
      }
    }

    const existingCanonicalKeys = new Set<string>();

    for (const [key, rows] of grouped.entries()) {
      existingCanonicalKeys.add(key);
      const canonicalName = normalizeCategoryName(rows[0].name);
      const meta = getCategoryMeta(canonicalName);

      // Prefer an exact canonical match, then highest budget limit, then lowest sort_order
      rows.sort((a, b) => {
        const aExact = a.name === canonicalName ? 0 : 1;
        const bExact = b.name === canonicalName ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
        if ((b.budget_limit || 0) !== (a.budget_limit || 0)) {
          return (b.budget_limit || 0) - (a.budget_limit || 0);
        }
        return (a.sort_order ?? 0) - (b.sort_order ?? 0);
      });

      const survivor = rows[0];
      const mergedLimit = rows.reduce((sum, r) => sum + (Number(r.budget_limit) > 0 ? Number(r.budget_limit) : 0), 0);
      const targetIcon = meta ? meta.icon : survivor.icon;
      const targetBucket = meta ? meta.bucketType : survivor.bucket_type;
      const targetKind = resolveCategoryKind(canonicalName, meta?.kind ?? survivor.kind);

      const needsUpdate =
        survivor.name !== canonicalName ||
        survivor.icon !== targetIcon ||
        survivor.bucket_type !== targetBucket ||
        (survivor.kind ?? 'expense') !== targetKind ||
        (Number(survivor.budget_limit) || 0) !== mergedLimit;

      if (needsUpdate) {
        await db.runAsync(
          `UPDATE budget_categories
           SET name = ?, icon = ?, budget_limit = ?, bucket_type = ?, kind = ?
           WHERE id = ?`,
          [canonicalName, targetIcon, mergedLimit, targetBucket, targetKind, survivor.id]
        );
      }

      if (rows.length > 1) {
        for (let i = 1; i < rows.length; i++) {
          await db.runAsync('DELETE FROM budget_categories WHERE id = ?', [rows[i].id]);
          summary.mergedBudgetDuplicates++;
        }
      }
    }

    // Seed any missing canonical categories once during upgrade (with limit 0 so existing plans stay intact)
    if (seedMissing) {
      for (const def of ALL_CANONICAL_CATEGORIES) {
        if (!existingCanonicalKeys.has(def.name.toLowerCase())) {
          await db.runAsync(
            `INSERT INTO budget_categories (id, name, icon, budget_limit, bucket_type, sort_order, kind)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [generateId(), def.name, def.icon, 0, def.bucketType, def.sortOrder, def.kind]
          );
          existingCanonicalKeys.add(def.name.toLowerCase());
          summary.seededCategories++;
        }
      }
    }

    // 2. Normalize transactions (category + splits_json)
    let txRows: TxCatRow[] = [];
    try {
      txRows = await db.getAllAsync<TxCatRow>(
        'SELECT id, type, category, splits_json, parsed_tx_id FROM transactions'
      );
    } catch {
      txRows = await db.getAllAsync<TxCatRow>(
        'SELECT id, type, category, splits_json FROM transactions'
      );
    }
    for (const row of txRows) {
      const txType = toTransactionType(row.type);
      const isSplitwiseSettlement = Boolean(
        row.parsed_tx_id?.startsWith('splitwise_settlement_')
      );
      const nextCat =
        isSplitwiseSettlement &&
        txType === 'income' &&
        (row.category === 'Loan & Debt Repayment' || row.category === 'Loans & EMI')
          ? 'Refunds'
          : normalizeCategoryName(row.category, txType);
      const nextSplits = normalizeSplitsJson(row.splits_json, txType);
      if (nextCat !== row.category || nextSplits !== null) {
        await db.runAsync(
          'UPDATE transactions SET category = ?, splits_json = COALESCE(?, splits_json) WHERE id = ?',
          [nextCat, nextSplits, row.id]
        );
        summary.updatedTransactions++;
      }
    }

    // 3. Normalize recurring_transactions (category + splits_json)
    try {
      const recRows = await db.getAllAsync<TxCatRow>(
        'SELECT id, type, category, splits_json FROM recurring_transactions'
      );
      for (const row of recRows) {
        const txType = toTransactionType(row.type);
        const nextCat = normalizeCategoryName(row.category, txType);
        const nextSplits = normalizeSplitsJson(row.splits_json, txType);
        if (nextCat !== row.category || nextSplits !== null) {
          await db.runAsync(
            'UPDATE recurring_transactions SET category = ?, splits_json = COALESCE(?, splits_json) WHERE id = ?',
            [nextCat, nextSplits, row.id]
          );
          summary.updatedRecurring++;
        }
      }
    } catch {
      // Table may not exist in minimal test databases
    }

    // 4. Normalize parsed_transactions
    try {
      const parsedRows = await db.getAllAsync<TxCatRow>(
        'SELECT id, type, category FROM parsed_transactions'
      );
      for (const row of parsedRows) {
        const txType = toTransactionType(row.type);
        const nextCat = normalizeCategoryName(row.category, txType);
        if (nextCat !== row.category) {
          await db.runAsync('UPDATE parsed_transactions SET category = ? WHERE id = ?', [
            nextCat,
            row.id,
          ]);
          summary.updatedParsed++;
        }
      }
    } catch {
      // Table may not exist in minimal test databases
    }

    // 5. Normalize merchant_category_rules and deduplicate pattern collisions
    try {
      const ruleRows = await db.getAllAsync<MerchantRuleRow>(
        'SELECT id, merchant_pattern, category, updated_at FROM merchant_category_rules'
      );
      const rulesByPattern = new Map<string, MerchantRuleRow[]>();
      for (const rule of ruleRows) {
        const key = rule.merchant_pattern.trim().toLowerCase();
        const existing = rulesByPattern.get(key);
        if (existing) {
          existing.push(rule);
        } else {
          rulesByPattern.set(key, [rule]);
        }
      }

      for (const rows of rulesByPattern.values()) {
        rows.sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0));
        const keeper = rows[0];
        const nextCat = normalizeCategoryName(keeper.category);
        if (nextCat !== keeper.category) {
          await db.runAsync('UPDATE merchant_category_rules SET category = ? WHERE id = ?', [
            nextCat,
            keeper.id,
          ]);
          summary.updatedMerchantRules++;
        }
        for (let i = 1; i < rows.length; i++) {
          await db.runAsync('DELETE FROM merchant_category_rules WHERE id = ?', [rows[i].id]);
        }
      }
    } catch {
      // Table may not exist in minimal test databases
    }

    // 6. Normalize smart_rules JSON (category conditions & set_category actions)
    try {
      const smartRows = await db.getAllAsync<SmartRuleRow>(
        'SELECT id, conditions_json, actions_json FROM smart_rules'
      );
      for (const rule of smartRows) {
        let nextConditions: string | null = null;
        let nextActions: string | null = null;

        try {
          const parsedConds: unknown = JSON.parse(rule.conditions_json);
          if (Array.isArray(parsedConds)) {
            let changed = false;
            const mapped = parsedConds.map((c) => {
              if (
                c &&
                typeof c === 'object' &&
                (c as { field?: unknown }).field === 'category' &&
                typeof (c as { value?: unknown }).value === 'string'
              ) {
                const rawVal = (c as { value: string }).value;
                const normalized = normalizeCategoryName(rawVal);
                if (normalized !== rawVal) {
                  changed = true;
                  return { ...(c as Record<string, unknown>), value: normalized };
                }
              }
              return c;
            });
            if (changed) nextConditions = JSON.stringify(mapped);
          }
        } catch {
          // Skip malformed JSON
        }

        try {
          const parsedActions: unknown = JSON.parse(rule.actions_json);
          if (Array.isArray(parsedActions)) {
            let changed = false;
            const mapped = parsedActions.map((a) => {
              if (
                a &&
                typeof a === 'object' &&
                (a as { type?: unknown }).type === 'set_category' &&
                typeof (a as { value?: unknown }).value === 'string'
              ) {
                const rawVal = (a as { value: string }).value;
                const normalized = normalizeCategoryName(rawVal);
                if (normalized !== rawVal) {
                  changed = true;
                  return { ...(a as Record<string, unknown>), value: normalized };
                }
              }
              return a;
            });
            if (changed) nextActions = JSON.stringify(mapped);
          }
        } catch {
          // Skip malformed JSON
        }

        if (nextConditions !== null || nextActions !== null) {
          await db.runAsync(
            `UPDATE smart_rules
             SET conditions_json = COALESCE(?, conditions_json),
                 actions_json = COALESCE(?, actions_json)
             WHERE id = ?`,
            [nextConditions, nextActions, rule.id]
          );
          summary.updatedSmartRules++;
        }
      }
    } catch {
      // Table may not exist in minimal test databases
    }
  });

  return summary;
}
