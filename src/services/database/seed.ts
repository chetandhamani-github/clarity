import type * as SQLite from 'expo-sqlite';
import { ALL_CANONICAL_CATEGORIES } from '@/constants/categories';
import { mmkv } from '@/lib/storage';
import {
  CATEGORY_CANONICALIZATION_MMKV_KEY,
  ensureBudgetCategoriesKindColumn,
} from './category-migration';

function uuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

export async function seedDatabase(db: SQLite.SQLiteDatabase): Promise<void> {
  // 1. Seed default accounts if none exist (Starts cleanly at ₹0.00)
  const accountResult = await db.getFirstAsync<{ count: number }>(
    'SELECT count(*) as count FROM accounts;'
  );
  if (!accountResult || accountResult.count === 0) {
    const defaultAccountId = uuid();
    await db.runAsync(
      `INSERT INTO accounts (id, name, type, balance, institution, last_four, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, datetime('now'));`,
      [defaultAccountId, 'Primary Bank Account', 'savings', 0, 'Bank / UPI', '']
    );

    const borrowedAccountId = uuid();
    await db.runAsync(
      `INSERT INTO accounts (id, name, type, balance, institution, last_four, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, datetime('now'));`,
      [borrowedAccountId, 'Borrowed / Loan', 'borrowed', 0, 'Personal / Friend', '']
    );

    const lentAccountId = uuid();
    await db.runAsync(
      `INSERT INTO accounts (id, name, type, balance, institution, last_four, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 2, datetime('now'));`,
      [lentAccountId, 'Lent / Money Given', 'lent', 0, 'Personal / Friend', '']
    );
  } else {
    // If accounts already exist, ensure default Lent account exists as well
    const lentResult = await db.getFirstAsync<{ count: number }>(
      "SELECT count(*) as count FROM accounts WHERE type = 'lent';"
    );
    if (!lentResult || lentResult.count === 0) {
      const lentAccountId = uuid();
      await db.runAsync(
        `INSERT INTO accounts (id, name, type, balance, institution, last_four, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 3, datetime('now'));`,
        [lentAccountId, 'Lent / Money Given', 'lent', 0, 'Personal / Friend', '']
      );
    }
  }

  // 2. Seed single canonical category taxonomy (expense, income, transfer)
  await ensureBudgetCategoriesKindColumn(db);
  const categoryResult = await db.getFirstAsync<{ count: number }>(
    'SELECT count(*) as count FROM budget_categories;'
  );
  if (!categoryResult || categoryResult.count === 0) {
    for (const cat of ALL_CANONICAL_CATEGORIES) {
      await db.runAsync(
        `INSERT INTO budget_categories (id, name, icon, budget_limit, bucket_type, sort_order, kind)
         VALUES (?, ?, ?, ?, ?, ?, ?);`,
        [uuid(), cat.name, cat.icon, cat.defaultLimit, cat.bucketType, cat.sortOrder, cat.kind]
      );
    }
    try {
      mmkv.set(CATEGORY_CANONICALIZATION_MMKV_KEY, '1');
    } catch {
      // Ignore storage failures in test/headless mode
    }
  }

  // 3. Seed initial 50/30/20 budget plan blueprint for current month
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  const planResult = await db.getFirstAsync<{ count: number }>(
    'SELECT count(*) as count FROM budget_plans WHERE month = ? AND year = ?;',
    [currentMonth, currentYear]
  );
  if (!planResult || planResult.count === 0) {
    await db.runAsync(
      `INSERT INTO budget_plans (id, monthly_income, needs_percent, wants_percent, savings_percent, month, year)
       VALUES (?, ?, ?, ?, ?, ?, ?);`,
      [uuid(), 50000, 50, 30, 20, currentMonth, currentYear]
    );
  }

  // 4. Seed friendly welcome notification
  const notifResult = await db.getFirstAsync<{ count: number }>(
    'SELECT count(*) as count FROM notifications;'
  );
  if (!notifResult || notifResult.count === 0) {
    await db.runAsync(
      `INSERT INTO notifications (id, title, description, type, is_read, created_at, action_url)
       VALUES (?, ?, ?, ?, ?, datetime('now'), ?);`,
      [
        uuid(),
        'Welcome to Clarity',
        'Your personal finance ledger is set up. Log your daily UPI spends, track accounts, and manage your budget.',
        'system',
        0,
        '/add-transaction',
      ]
    );
  }

  // Note: No fake transactions seeded — keeps user ledger 100% clean and authentic.
}
