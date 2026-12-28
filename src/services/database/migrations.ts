import type * as SQLite from 'expo-sqlite';
import { mmkv } from '@/lib/storage';
import { runSplitwiseMigrations } from '@/modules/splitwise/database/splitwise.migration';
import {
  CATEGORY_CANONICALIZATION_MMKV_KEY,
  canonicalizeLegacyCategories,
  ensureBudgetCategoriesKindColumn,
} from './category-migration';

export async function runMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('savings', 'current', 'credit', 'investment', 'wallet', 'checking', 'loan', 'borrowed', 'lent', 'other')),
      balance REAL NOT NULL DEFAULT 0,
      institution TEXT NOT NULL DEFAULT '',
      last_four TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_primary INTEGER NOT NULL DEFAULT 0,
      billing_cycle_day INTEGER,
      due_day INTEGER,
      credit_limit REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL,
      amount REAL NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('expense', 'income', 'transfer')),
      merchant TEXT NOT NULL,
      category TEXT NOT NULL,
      date TEXT NOT NULL,
      is_recurring INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      splits_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'flag',
      target_amount REAL NOT NULL,
      current_amount REAL NOT NULL DEFAULT 0,
      target_date TEXT NOT NULL,
      auto_save_amount REAL NOT NULL DEFAULT 0,
      category TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS goal_contributions (
      id TEXT PRIMARY KEY NOT NULL,
      goal_id TEXT NOT NULL,
      amount REAL NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS budget_plans (
      id TEXT PRIMARY KEY NOT NULL,
      monthly_income REAL NOT NULL,
      needs_percent REAL NOT NULL DEFAULT 50,
      wants_percent REAL NOT NULL DEFAULT 30,
      savings_percent REAL NOT NULL DEFAULT 20,
      month INTEGER NOT NULL,
      year INTEGER NOT NULL,
      UNIQUE(month, year)
    );

    CREATE TABLE IF NOT EXISTS budget_categories (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'category',
      budget_limit REAL NOT NULL DEFAULT 0,
      bucket_type TEXT NOT NULL CHECK(bucket_type IN ('needs', 'wants', 'savings')),
      sort_order INTEGER NOT NULL DEFAULT 0,
      kind TEXT NOT NULL DEFAULT 'expense' CHECK(kind IN ('expense', 'income', 'transfer'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('alert', 'milestone', 'bill', 'budget', 'account', 'system', 'default')) DEFAULT 'default',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      action_url TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_account ON transactions(account_id);
    CREATE INDEX IF NOT EXISTS idx_transactions_activity ON transactions(date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_transactions_category ON transactions(category);
    CREATE INDEX IF NOT EXISTS idx_goal_contributions_goal ON goal_contributions(goal_id);
    CREATE INDEX IF NOT EXISTS idx_budget_plans_month_year ON budget_plans(month, year);
    CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read);
  `);

  try {
    await db.execAsync('ALTER TABLE goal_contributions ADD COLUMN transaction_id TEXT;');
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync('ALTER TABLE transactions ADD COLUMN to_account_id TEXT;');
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync('CREATE INDEX IF NOT EXISTS idx_transactions_to_account ON transactions(to_account_id);');
  } catch {
    // Index might already exist, ignore error
  }

  try {
    await db.execAsync('ALTER TABLE transactions ADD COLUMN splits_json TEXT;');
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync("ALTER TABLE transactions ADD COLUMN source TEXT NOT NULL DEFAULT 'MANUAL';");
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync("ALTER TABLE transactions ADD COLUMN status TEXT NOT NULL DEFAULT 'VERIFIED';");
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync('ALTER TABLE transactions ADD COLUMN sms_id TEXT;');
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync('ALTER TABLE transactions ADD COLUMN parsed_tx_id TEXT;');
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync('ALTER TABLE transactions ADD COLUMN receipt_uri TEXT;');
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL UNIQUE,
        color TEXT DEFAULT NULL,
        created_at INTEGER NOT NULL DEFAULT (strftime('%s', 'now'))
      );

      CREATE TABLE IF NOT EXISTS transaction_tags (
        transaction_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (transaction_id, tag_id),
        FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE CASCADE,
        FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_trans_tags_tag ON transaction_tags(tag_id);
      CREATE INDEX IF NOT EXISTS idx_trans_tags_tx ON transaction_tags(transaction_id);
    `);
  } catch {
    // Tables might already exist, ignore error
  }

  try {
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_transactions_matching 
      ON transactions(account_id, amount, source, date);
    `);
  } catch {
    // Index might already exist, ignore error
  }

  try {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN billing_cycle_day INTEGER;');
  } catch {
    // Column might already exist, ignore error
  }

  try {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN due_day INTEGER;');
  } catch {
    // Column might already exist, ignore error
  }

  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS recurring_transactions (
      id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT NOT NULL,
      amount REAL NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('expense', 'income', 'transfer')),
      merchant TEXT NOT NULL,
      category TEXT NOT NULL,
      frequency TEXT NOT NULL CHECK(frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
      next_process_date TEXT NOT NULL,
      last_processed_date TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      to_account_id TEXT,
      splits_json TEXT,
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
    );
  `);

  // Safe migration for existing recurring_transactions table if splits_json is missing
  try {
    const tableInfo = await db.getAllAsync<{ name: string }>('PRAGMA table_info(recurring_transactions)');
    const hasSplitsJson = tableInfo.some((col) => col.name === 'splits_json');
    if (!hasSplitsJson) {
      await db.execAsync('ALTER TABLE recurring_transactions ADD COLUMN splits_json TEXT;');
    }
  } catch {
    // splits_json column may already exist
  }

  // Create performance index
  try {
    await db.execAsync(`
      CREATE INDEX IF NOT EXISTS idx_recurring_due 
      ON recurring_transactions(is_active, next_process_date);
    `);
  } catch {
    // idx_recurring_due index may already exist
  }

  // SMS Intelligence Engine tables
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS sms_messages (
      id TEXT PRIMARY KEY NOT NULL,
      address TEXT NOT NULL,
      body TEXT NOT NULL,
      date INTEGER NOT NULL,
      date_sent INTEGER,
      status TEXT NOT NULL DEFAULT 'read',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS parsed_transactions (
      id TEXT PRIMARY KEY NOT NULL,
      sms_id TEXT,
      amount REAL NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('DEBIT', 'CREDIT')),
      merchant TEXT NOT NULL,
      category TEXT NOT NULL,
      bank TEXT NOT NULL,
      account_mask TEXT NOT NULL,
      reference_number TEXT,
      available_balance REAL,
      transaction_date TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 1.0,
      is_duplicate INTEGER NOT NULL DEFAULT 0,
      duplicate_of TEXT,
      transaction_id TEXT,
      raw_body TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (sms_id) REFERENCES sms_messages(id) ON DELETE SET NULL,
      FOREIGN KEY (transaction_id) REFERENCES transactions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS sms_patterns (
      id TEXT PRIMARY KEY NOT NULL,
      bank TEXT NOT NULL,
      pattern_regex TEXT NOT NULL,
      pattern_type TEXT NOT NULL,
      mapping_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sms_review_queue (
      id TEXT PRIMARY KEY NOT NULL,
      sms_id TEXT NOT NULL,
      sender TEXT NOT NULL,
      body TEXT NOT NULL,
      reason TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0.0,
      extracted_data TEXT,
      status TEXT NOT NULL CHECK(status IN ('pending', 'resolved', 'dismissed')) DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_sms_messages_date ON sms_messages(date DESC);
    CREATE INDEX IF NOT EXISTS idx_sms_messages_address ON sms_messages(address);
    CREATE INDEX IF NOT EXISTS idx_parsed_tx_date ON parsed_transactions(transaction_date DESC);
    CREATE INDEX IF NOT EXISTS idx_parsed_tx_ref ON parsed_transactions(reference_number);
    CREATE INDEX IF NOT EXISTS idx_parsed_tx_lookup ON parsed_transactions(amount, account_mask, transaction_date);
    CREATE INDEX IF NOT EXISTS idx_sms_review_status ON sms_review_queue(status, created_at DESC);

    CREATE TABLE IF NOT EXISTS bill_reminders (
      id TEXT PRIMARY KEY NOT NULL,
      source TEXT NOT NULL DEFAULT 'MANUAL' CHECK(source IN ('SMS', 'MANUAL')),
      biller_name TEXT NOT NULL,
      biller_category TEXT NOT NULL,
      amount_due REAL NOT NULL,
      min_amount_due REAL,
      due_date TEXT NOT NULL,
      repeat_frequency TEXT CHECK(repeat_frequency IN ('one_time', 'monthly', 'quarterly', 'yearly')) DEFAULT 'one_time',
      account_reference TEXT,
      status TEXT NOT NULL DEFAULT 'UNPAID' CHECK(status IN ('UNPAID', 'PAID', 'OVERDUE', 'DISMISSED')),
      reminder_days_before INTEGER NOT NULL DEFAULT 3,
      paid_date TEXT,
      paid_transaction_id TEXT,
      payment_url TEXT,
      note TEXT DEFAULT '',
      sms_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (sms_id) REFERENCES sms_messages(id) ON DELETE SET NULL,
      FOREIGN KEY (paid_transaction_id) REFERENCES transactions(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_bills_due ON bill_reminders(status, due_date ASC);
    CREATE INDEX IF NOT EXISTS idx_bills_lookup ON bill_reminders(biller_name, due_date);

    CREATE TABLE IF NOT EXISTS bills (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      min_amount REAL,
      due_date TEXT NOT NULL,
      reminder_days INTEGER NOT NULL DEFAULT 3,
      status TEXT NOT NULL CHECK(status IN ('upcoming', 'paid', 'overdue', 'dismissed')) DEFAULT 'upcoming',
      notes TEXT DEFAULT '',
      is_recurring INTEGER NOT NULL DEFAULT 0,
      frequency TEXT CHECK(frequency IN ('one_time', 'weekly', 'monthly', 'quarterly', 'yearly')) DEFAULT 'one_time',
      anchor_day INTEGER,
      last_paid_date TEXT,
      paid_transaction_id TEXT,
      payment_url TEXT,
      account_reference TEXT,
      source TEXT NOT NULL CHECK(source IN ('manual', 'sms', 'email', 'future_api')) DEFAULT 'manual',
      sms_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_bills_sms_id ON bills(sms_id);
    CREATE INDEX IF NOT EXISTS idx_bills_account_ref ON bills(account_reference);

    CREATE TABLE IF NOT EXISTS subscriptions (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL,
      billing_cycle TEXT NOT NULL CHECK(billing_cycle IN ('weekly', 'monthly', 'quarterly', 'yearly')) DEFAULT 'monthly',
      next_renewal_date TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'subscription',
      status TEXT NOT NULL CHECK(status IN ('active', 'paused', 'cancelled')) DEFAULT 'active',
      payment_url TEXT,
      account_reference TEXT,
      notes TEXT DEFAULT '',
      bill_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_bills_unified_due ON bills(due_date ASC);
    CREATE INDEX IF NOT EXISTS idx_bills_unified_status ON bills(status);
    CREATE INDEX IF NOT EXISTS idx_bills_unified_category ON bills(category);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_renewal ON subscriptions(next_renewal_date ASC);
    CREATE INDEX IF NOT EXISTS idx_subscriptions_status ON subscriptions(status);

    CREATE TABLE IF NOT EXISTS merchant_category_rules (
      id TEXT PRIMARY KEY NOT NULL,
      merchant_pattern TEXT UNIQUE NOT NULL,
      category TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_merchant_rules_pattern ON merchant_category_rules(merchant_pattern);

    CREATE TABLE IF NOT EXISTS investment_holdings (
      id TEXT PRIMARY KEY NOT NULL,
      account_id TEXT,
      name TEXT NOT NULL,
      asset_class TEXT NOT NULL CHECK(asset_class IN ('equity', 'debt_fixed_income', 'gold', 'cash', 'real_estate', 'crypto')),
      sub_type TEXT NOT NULL,
      invested_amount REAL NOT NULL DEFAULT 0,
      current_value REAL NOT NULL DEFAULT 0,
      units REAL,
      nav_or_price REAL,
      folio_or_account_number TEXT,
      interest_rate REAL,
      maturity_date TEXT,
      sip_amount REAL,
      sip_day_of_month INTEGER,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_investments_asset_class ON investment_holdings(asset_class);
    CREATE INDEX IF NOT EXISTS idx_investments_maturity ON investment_holdings(maturity_date);

    CREATE TABLE IF NOT EXISTS smart_rules (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 1,
      trigger_source TEXT NOT NULL DEFAULT 'any',
      match_type TEXT NOT NULL DEFAULT 'ALL',
      conditions_json TEXT NOT NULL,
      actions_json TEXT NOT NULL,
      priority INTEGER NOT NULL DEFAULT 0,
      match_count INTEGER NOT NULL DEFAULT 0,
      last_matched_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_smart_rules_enabled ON smart_rules(is_enabled, priority DESC);
  `);

  await runSplitwiseMigrations(db);

  try {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN updated_at TEXT;');
    await db.execAsync("UPDATE accounts SET updated_at = created_at WHERE updated_at IS NULL;");
  } catch {
    // Column may already exist
  }

  try {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;');
  } catch {
    // Column may already exist
  }

  try {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN is_primary INTEGER NOT NULL DEFAULT 0;');
  } catch {
    // Column may already exist
  }

  try {
    await db.execAsync('ALTER TABLE accounts ADD COLUMN credit_limit REAL;');
  } catch {
    // Column may already exist
  }

  try {
    await db.execAsync('CREATE INDEX IF NOT EXISTS idx_accounts_sort_order ON accounts(sort_order ASC, created_at DESC);');
  } catch {
    // Index may already exist
  }

  try {
    const tableInfo = await db.getAllAsync<{ name: string }>('PRAGMA table_info(transactions)');
    const hasCreatedAt = tableInfo.some((col) => col.name === 'created_at');
    if (!hasCreatedAt) {
      await db.execAsync('ALTER TABLE transactions ADD COLUMN created_at TEXT;');
    }
  } catch {
    // Column may already exist
  }

  try {
    await db.execAsync('CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at DESC);');
  } catch {
    // Index may already exist
  }

  // Safe atomic migration for notifications table CHECK constraint expansion
  try {
    const tableSql = await db.getFirstAsync<{ sql: string }>(
      "SELECT sql FROM sqlite_master WHERE type='table' AND name='notifications';"
    );
    if (tableSql?.sql && !tableSql.sql.includes("'bill'")) {
      const migrateNotifications = async () => {
        await db.execAsync(`
          CREATE TABLE IF NOT EXISTS notifications_new (
            id TEXT PRIMARY KEY NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL,
            type TEXT NOT NULL CHECK(type IN ('alert', 'milestone', 'bill', 'budget', 'account', 'system', 'default')) DEFAULT 'default',
            is_read INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            action_url TEXT NOT NULL DEFAULT ''
          );
          INSERT OR IGNORE INTO notifications_new SELECT * FROM notifications;
          DROP TABLE notifications;
          ALTER TABLE notifications_new RENAME TO notifications;
          CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(is_read);
        `);
      };
      if (typeof db.withTransactionAsync === 'function') {
        await db.withTransactionAsync(migrateNotifications);
      } else {
        await db.execAsync('BEGIN TRANSACTION');
        try {
          await migrateNotifications();
          await db.execAsync('COMMIT');
        } catch (err) {
          await db.execAsync('ROLLBACK');
          throw err;
        }
      }
    }
  } catch {
    // Notifications migration fallback
  }

  try {
    await db.execAsync('ALTER TABLE bills ADD COLUMN anchor_day INTEGER;');
  } catch {
    // Column already exists
  }

  // Migrate any remaining legacy bill_reminders rows into canonical bills table, then clean up duplicates
  await migrateLegacyBillRemindersToBills(db);
  await cleanupRedundantLegacyBillReminders(db);

  // Reminders module schema
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL CHECK(
        category IN ('general', 'tax', 'insurance', 'trial', 'investment', 'splitwise', 'daily_log', 'bill_custom')
      ) DEFAULT 'general',
      amount REAL DEFAULT NULL,
      remind_at_date TEXT NOT NULL,
      remind_at_time TEXT NOT NULL DEFAULT '09:00',
      repeat_rule TEXT NOT NULL CHECK(
        repeat_rule IN ('none', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly')
      ) DEFAULT 'none',
      advance_days INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK(
        status IN ('pending', 'snoozed', 'completed', 'dismissed')
      ) DEFAULT 'pending',
      snooze_until TEXT DEFAULT NULL,
      linked_type TEXT DEFAULT NULL CHECK(
        linked_type IS NULL OR linked_type IN ('bill', 'account', 'goal', 'subscription', 'splitwise_person')
      ),
      linked_id TEXT DEFAULT NULL,
      completed_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_reminders_status_date ON reminders(status, remind_at_date ASC);
    CREATE INDEX IF NOT EXISTS idx_reminders_linked ON reminders(linked_type, linked_id);
  `);

  await ensureBudgetCategoriesKindColumn(db);
  try {
    const alreadyCanonicalized =
      mmkv.getString(CATEGORY_CANONICALIZATION_MMKV_KEY) === '1';
    if (!alreadyCanonicalized) {
      const existingCats = await db.getFirstAsync<{ count: number }>(
        'SELECT count(*) as count FROM budget_categories;'
      );
      if (existingCats && existingCats.count > 0) {
        await canonicalizeLegacyCategories(db, { seedMissing: true });
        mmkv.set(CATEGORY_CANONICALIZATION_MMKV_KEY, '1');
      }
    }
  } catch {
    // Non-fatal fallback; keeps DB boot resilient
  }

  try {
    await db.execAsync(`
      UPDATE transactions
      SET category = 'Refunds'
      WHERE parsed_tx_id LIKE 'splitwise_settlement_%'
        AND type = 'income'
        AND category IN ('Loan & Debt Repayment', 'Loans & EMI');

      UPDATE transactions
      SET category = 'Loans & EMI'
      WHERE parsed_tx_id LIKE 'splitwise_settlement_%'
        AND type = 'expense'
        AND category = 'Loan & Debt Repayment';
    `);
  } catch {
    // Non-fatal; parsed_tx_id column is added by subsequent runtime guards on older schemas
  }
}

export async function migrateLegacyBillRemindersToBills(
  db: SQLite.SQLiteDatabase
): Promise<void> {
  try {
    await db.execAsync(`
      INSERT OR IGNORE INTO bills (
        id,
        title,
        provider,
        category,
        amount,
        min_amount,
        due_date,
        reminder_days,
        status,
        notes,
        is_recurring,
        frequency,
        last_paid_date,
        paid_transaction_id,
        payment_url,
        account_reference,
        source,
        sms_id,
        created_at,
        updated_at
      )
      SELECT
        br.id,
        br.biller_name,
        br.biller_name,
        CASE
          WHEN br.biller_category IN ('electricity', 'water', 'mobile', 'internet', 'credit_card', 'emi', 'insurance', 'rent', 'education', 'subscription', 'other')
            THEN br.biller_category
          WHEN LOWER(br.biller_category) = 'broadband' THEN 'internet'
          WHEN LOWER(br.biller_category) = 'loan' THEN 'emi'
          ELSE 'other'
        END,
        br.amount_due,
        br.min_amount_due,
        br.due_date,
        COALESCE(br.reminder_days_before, 3),
        CASE br.status
          WHEN 'PAID' THEN 'paid'
          WHEN 'OVERDUE' THEN 'overdue'
          WHEN 'DISMISSED' THEN 'dismissed'
          ELSE 'upcoming'
        END,
        COALESCE(br.note, ''),
        CASE WHEN br.repeat_frequency IN ('monthly', 'quarterly', 'yearly') THEN 1 ELSE 0 END,
        CASE
          WHEN br.repeat_frequency IN ('one_time', 'monthly', 'quarterly', 'yearly')
            THEN br.repeat_frequency
          ELSE 'one_time'
        END,
        br.paid_date,
        br.paid_transaction_id,
        br.payment_url,
        br.account_reference,
        CASE br.source WHEN 'SMS' THEN 'sms' ELSE 'manual' END,
        br.sms_id,
        br.created_at,
        br.created_at
      FROM bill_reminders br
      WHERE NOT EXISTS (
        SELECT 1 FROM bills b
        WHERE b.id = br.id
          OR (br.sms_id IS NOT NULL AND br.sms_id != '' AND b.sms_id = br.sms_id)
          OR (
            b.due_date = br.due_date
            AND (
              LOWER(TRIM(b.provider)) = LOWER(TRIM(br.biller_name))
              OR LOWER(TRIM(b.title)) = LOWER(TRIM(br.biller_name))
            )
          )
      );
    `);
  } catch {
    // Legacy bill_reminders migration fallback
  }
}

export async function cleanupRedundantLegacyBillReminders(
  db: SQLite.SQLiteDatabase
): Promise<void> {
  try {
    await db.execAsync(`
      DELETE FROM bill_reminders
      WHERE EXISTS (
        SELECT 1 FROM bills b
        WHERE (
          (bill_reminders.sms_id IS NOT NULL AND bill_reminders.sms_id != '' AND b.sms_id = bill_reminders.sms_id)
          OR (
            b.due_date = bill_reminders.due_date
            AND (
              LOWER(TRIM(b.provider)) = LOWER(TRIM(bill_reminders.biller_name))
              OR LOWER(TRIM(b.title)) = LOWER(TRIM(bill_reminders.biller_name))
            )
          )
        )
      );
    `);
  } catch {
    // Legacy bill_reminders cleanup fallback
  }
}


