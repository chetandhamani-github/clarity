import type { BucketType, BudgetCategory, BudgetPlan, CategoryKind } from '@/types';
import {
  ALL_CANONICAL_CATEGORIES,
  getFallbackCategoryForKind,
  normalizeCategoryName,
  resolveCategoryKind,
} from '@/constants/categories';
import { ensureBudgetCategoriesKindColumn } from './category-migration';
import { getDatabase } from './index';
import { LOCAL_MONTH_EXPR } from './transaction-dao';

function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

interface BudgetPlanRow {
  id: string;
  monthly_income: number;
  needs_percent: number;
  wants_percent: number;
  savings_percent: number;
  month: number;
  year: number;
}

function mapBudgetPlanRow(row: BudgetPlanRow): BudgetPlan {
  return {
    id: row.id,
    monthlyIncome: row.monthly_income,
    needsPercent: row.needs_percent,
    wantsPercent: row.wants_percent,
    savingsPercent: row.savings_percent,
    month: row.month,
    year: row.year,
  };
}

interface BudgetCategoryRow {
  id: string;
  name: string;
  icon: string;
  budget_limit: number;
  bucket_type: string;
  sort_order: number;
  kind?: string;
}

function mapBudgetCategoryRow(row: BudgetCategoryRow): BudgetCategory {
  return {
    id: row.id,
    name: row.name,
    icon: row.icon,
    limit: row.budget_limit,
    bucketType: row.bucket_type as BucketType,
    sortOrder: row.sort_order,
    kind: resolveCategoryKind(row.name, row.kind),
  };
}

export async function getBudgetPlanForMonth(
  month: number,
  year: number
): Promise<BudgetPlan | null> {
  const db = getDatabase();

  const row = await db.getFirstAsync<BudgetPlanRow>(
    'SELECT * FROM budget_plans WHERE month = ? AND year = ?',
    [month, year]
  );

  if (row) return mapBudgetPlanRow(row);

  const priorRow = await db.getFirstAsync<BudgetPlanRow>(
    `SELECT * FROM budget_plans
     WHERE year < ? OR (year = ? AND month <= ?)
     ORDER BY year DESC, month DESC
     LIMIT 1`,
    [year, year, month]
  );

  return priorRow ? mapBudgetPlanRow(priorRow) : null;
}

export async function getCurrentBudgetPlan(): Promise<BudgetPlan | null> {
  const now = new Date();
  return getBudgetPlanForMonth(now.getMonth() + 1, now.getFullYear());
}

export async function upsertBudgetPlan(data: Omit<BudgetPlan, 'id'>): Promise<BudgetPlan> {
  const db = getDatabase();

  const existingRow = await db.getFirstAsync<{ id: string }>(
    'SELECT id FROM budget_plans WHERE month = ? AND year = ?',
    [data.month, data.year]
  );

  const id = existingRow ? existingRow.id : generateId();

  await db.runAsync(
    `INSERT INTO budget_plans (id, monthly_income, needs_percent, wants_percent, savings_percent, month, year)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(month, year) DO UPDATE SET 
       monthly_income = excluded.monthly_income,
       needs_percent = excluded.needs_percent,
       wants_percent = excluded.wants_percent,
       savings_percent = excluded.savings_percent`,
    [
      id,
      data.monthlyIncome,
      data.needsPercent,
      data.wantsPercent,
      data.savingsPercent,
      data.month,
      data.year,
    ]
  );

  return { id, ...data };
}

async function seedDefaultCategories(db: ReturnType<typeof getDatabase>) {
  await ensureBudgetCategoriesKindColumn(db);
  for (const cat of ALL_CANONICAL_CATEGORIES) {
    const id = generateId();
    await db.runAsync(
      `INSERT INTO budget_categories (id, name, icon, budget_limit, bucket_type, sort_order, kind)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, cat.name, cat.icon, 0, cat.bucketType, cat.sortOrder, cat.kind]
    );
  }
}

export async function getAllCategories(): Promise<BudgetCategory[]> {
  const db = getDatabase();
  await ensureBudgetCategoriesKindColumn(db);
  let rows = await db.getAllAsync<BudgetCategoryRow>(
    'SELECT * FROM budget_categories ORDER BY kind, bucket_type, sort_order'
  );

  if (rows.length === 0) {
    await seedDefaultCategories(db);
    rows = await db.getAllAsync<BudgetCategoryRow>(
      'SELECT * FROM budget_categories ORDER BY kind, bucket_type, sort_order'
    );
  }

  return rows.map(mapBudgetCategoryRow);
}

export async function getCategoriesByBucket(bucket: BucketType): Promise<BudgetCategory[]> {
  const db = getDatabase();
  await ensureBudgetCategoriesKindColumn(db);
  let rows = await db.getAllAsync<BudgetCategoryRow>(
    "SELECT * FROM budget_categories WHERE bucket_type = ? AND kind = 'expense' ORDER BY sort_order",
    [bucket]
  );

  if (rows.length === 0) {
    const all = await db.getAllAsync<BudgetCategoryRow>('SELECT id FROM budget_categories LIMIT 1');
    if (all.length === 0) {
      await seedDefaultCategories(db);
      rows = await db.getAllAsync<BudgetCategoryRow>(
        "SELECT * FROM budget_categories WHERE bucket_type = ? AND kind = 'expense' ORDER BY sort_order",
        [bucket]
      );
    }
  }

  return rows.map(mapBudgetCategoryRow);
}

export async function insertCategory(data: Omit<BudgetCategory, 'id'>): Promise<BudgetCategory> {
  const db = getDatabase();
  await ensureBudgetCategoriesKindColumn(db);
  const id = generateId();
  const kind: CategoryKind = resolveCategoryKind(data.name, data.kind);

  await db.runAsync(
    `INSERT INTO budget_categories (id, name, icon, budget_limit, bucket_type, sort_order, kind)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, data.name, data.icon, data.limit, data.bucketType, data.sortOrder, kind]
  );

  return { id, ...data, kind };
}

export async function updateCategory(id: string, data: Partial<BudgetCategory>): Promise<void> {
  const db = getDatabase();
  await ensureBudgetCategoriesKindColumn(db);

  let previousName: string | null = null;
  if (data.name !== undefined) {
    const existing = await db.getFirstAsync<{ name: string }>(
      'SELECT name FROM budget_categories WHERE id = ?',
      [id]
    );
    previousName = existing?.name ?? null;
  }

  const sets: string[] = [];
  const params: (string | number)[] = [];

  if (data.name !== undefined) {
    sets.push('name = ?');
    params.push(data.name);
  }
  if (data.icon !== undefined) {
    sets.push('icon = ?');
    params.push(data.icon);
  }
  if (data.limit !== undefined) {
    sets.push('budget_limit = ?');
    params.push(data.limit);
  }
  if (data.bucketType !== undefined) {
    sets.push('bucket_type = ?');
    params.push(data.bucketType);
  }
  if (data.sortOrder !== undefined) {
    sets.push('sort_order = ?');
    params.push(data.sortOrder);
  }
  if (data.kind !== undefined) {
    sets.push('kind = ?');
    params.push(data.kind);
  }

  if (sets.length === 0) return;

  params.push(id);

  await db.runAsync(`UPDATE budget_categories SET ${sets.join(', ')} WHERE id = ?`, params);

  if (previousName && data.name && previousName !== data.name) {
    await db.runAsync('UPDATE transactions SET category = ? WHERE category = ?', [
      data.name,
      previousName,
    ]);
    await db.runAsync('UPDATE recurring_transactions SET category = ? WHERE category = ?', [
      data.name,
      previousName,
    ]);
    await db.runAsync('UPDATE merchant_category_rules SET category = ? WHERE category = ?', [
      data.name,
      previousName,
    ]);
  }
}

export async function deleteCategory(id: string): Promise<void> {
  const db = getDatabase();
  const existing = await db.getFirstAsync<{ name: string; kind?: string }>(
    'SELECT name, kind FROM budget_categories WHERE id = ?',
    [id]
  );

  await db.runAsync('DELETE FROM budget_categories WHERE id = ?', [id]);

  if (existing?.name) {
    const kind = resolveCategoryKind(existing.name, existing.kind);
    const fallback = getFallbackCategoryForKind(kind);
    if (existing.name !== fallback) {
      await db.runAsync('UPDATE transactions SET category = ? WHERE category = ?', [
        fallback,
        existing.name,
      ]);
      await db.runAsync('UPDATE recurring_transactions SET category = ? WHERE category = ?', [
        fallback,
        existing.name,
      ]);
      await db.runAsync('UPDATE merchant_category_rules SET category = ? WHERE category = ?', [
        fallback,
        existing.name,
      ]);
    }
  }
}

export async function getSpentByCategory(
  month: number,
  year: number
): Promise<Record<string, number>> {
  const db = getDatabase();

  const monthStr = month.toString().padStart(2, '0');
  const datePrefix = `${year}-${monthStr}`;

  const rows = await db.getAllAsync<{ category: string; amount: number; splits_json?: string }>(
    `SELECT category, amount, splits_json
     FROM transactions
     WHERE type = 'expense'
       AND (${LOCAL_MONTH_EXPR}) = ?`,
    [datePrefix]
  );

  const result: Record<string, number> = {};
  for (const row of rows) {
    if (row.splits_json) {
      try {
        const splits: unknown = JSON.parse(row.splits_json);
        if (Array.isArray(splits) && splits.length > 0) {
          let allocated = 0;
          let appliedAny = false;
          for (const raw of splits) {
            if (!raw || typeof raw !== 'object') continue;
            const s = raw as { category?: unknown; amount?: unknown };
            const splitAmt = Number(s.amount);
            if (typeof s.category === 'string' && s.category.trim() && Number.isFinite(splitAmt) && splitAmt > 0) {
              const norm = normalizeCategoryName(s.category, 'expense');
              result[norm] = Math.round(((result[norm] || 0) + splitAmt) * 100) / 100;
              allocated += splitAmt;
              appliedAny = true;
            }
          }
          if (appliedAny) {
            const remainder = Math.round((row.amount - allocated) * 100) / 100;
            if (remainder > 0.01) {
              const norm = normalizeCategoryName(row.category, 'expense');
              result[norm] = Math.round(((result[norm] || 0) + remainder) * 100) / 100;
            }
            continue;
          }
        }
      } catch {
        // Fallback to row.category
      }
    }
    const norm = normalizeCategoryName(row.category, 'expense');
    result[norm] = Math.round(((result[norm] || 0) + row.amount) * 100) / 100;
  }

  return result;
}
