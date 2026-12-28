import { SmsDao } from '@/modules/sms/storage/smsDao';
import { normalizeCategoryName } from '@/constants/categories';
import { evaluateSmartRules } from '@/services/rules/rules-engine';
import { computeAdditionalHoldingsValue } from '@/utils/account-metrics';
import type {
  Account,
  MonthlyTotals,
  Transaction,
  TransactionFilters,
  TransactionSource,
  TransactionStatus,
  TransactionType,
  TransactionWithAccount,
} from '@/types';
import { getLocalTodayYmd, shiftYmdDays } from '@/utils/date';
import { formatLocalDate, getTransactionDay, parseDateSafely } from '@/utils/format';
import { getMonthDateBounds } from '@/utils/calendar-utils';
import { getAccountById } from './account-dao';
import {
  resyncRevertedBills,
  revertLinkedBillsForTransaction,
  type RevertedBillInfo,
} from './bill-dao';
import { getDatabase } from './index';
import {
  getAllTransactionTagsMap,
  getTagsForTransaction,
  getTransactionTagsMapForIds,
  setTransactionTags,
} from './tag-dao';

function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

interface TransactionRow {
  id: string;
  account_id: string;
  amount: number;
  type: string;
  merchant: string;
  category: string;
  date: string;
  is_recurring: number;
  note: string;
  splits_json?: string;
  to_account_id?: string;
  source?: string;
  status?: string;
  sms_id?: string;
  parsed_tx_id?: string;
  receipt_uri?: string;
  account_name?: string; // from JOIN
  to_account_name?: string; // from JOIN
  created_at?: string;
}

function mapRow(row: TransactionRow): TransactionWithAccount {
  let splits;
  if (row.splits_json) {
    try {
      splits = JSON.parse(row.splits_json);
    } catch {
      // ignore
    }
  }

  return {
    id: row.id,
    accountId: row.account_id,
    toAccountId: row.to_account_id,
    amount: row.amount,
    type: row.type as TransactionType,
    merchant: row.merchant,
    category: row.category,
    date: row.date,
    isRecurring: Boolean(row.is_recurring),
    note: row.note,
    splits,
    source: (row.source as TransactionSource) || 'MANUAL',
    status: (row.status as TransactionStatus) || 'VERIFIED',
    smsId: row.sms_id,
    parsedTxId: row.parsed_tx_id,
    receiptUri: row.receipt_uri || undefined,
    accountName: row.account_name ?? 'Unknown Account',
    toAccountName: row.to_account_name,
    createdAt: row.created_at,
  };
}

type Database = ReturnType<typeof getDatabase>;
const schemaTasks = new WeakMap<Database, Promise<void>>();

export function ensureTransactionsSchema(db: Database): Promise<void> {
  const existing = schemaTasks.get(db);
  if (existing) return existing;
  const task = prepareTransactionsSchema(db).catch((error: unknown) => {
    schemaTasks.delete(db);
    throw error;
  });
  schemaTasks.set(db, task);
  return task;
}

async function prepareTransactionsSchema(db: Database): Promise<void> {
  try {
    const tableInfo = (await db.getAllAsync?.('PRAGMA table_info(transactions)')) as { name: string }[] | undefined;
    const hasCreatedAt = tableInfo?.some((col) => col.name === 'created_at');
    if (tableInfo && !hasCreatedAt) {
      await db.execAsync?.('ALTER TABLE transactions ADD COLUMN created_at TEXT;');
    }
  } catch {
    // Column may already exist or table_info failed
  }

  try {
    // Backfill missing metadata without replacing a user-selected calendar date.
    await db.execAsync(`
      UPDATE transactions
      SET created_at = (
        SELECT pt.transaction_date
        FROM parsed_transactions pt
        WHERE pt.id = transactions.parsed_tx_id OR pt.transaction_id = transactions.id
        LIMIT 1
      )
      WHERE (created_at IS NULL OR created_at = '')
        AND (parsed_tx_id IS NOT NULL OR id IN (SELECT transaction_id FROM parsed_transactions WHERE transaction_id IS NOT NULL));
    `);
  } catch {
    // parsed_transactions might not exist in some environments
  }

  try {
    // 2. For transactions where date already has time, copy date to created_at
    await db.execAsync(`
      UPDATE transactions
      SET created_at = date
      WHERE (created_at IS NULL OR created_at = '') AND (date LIKE '%T%' OR date LIKE '% %');
    `);
  } catch {
    // ignore
  }

  try {
    // 3. For any remaining transactions where created_at is still missing:
    // Backfill with date at 12:00:00 + rowid seconds so each has a distinct time and sorts by rowid
    await db.execAsync(`
      UPDATE transactions
      SET created_at = COALESCE(
        datetime(date || ' 12:00:00', '+' || (rowid % 3600) || ' seconds'),
        datetime('now')
      )
      WHERE created_at IS NULL OR created_at = '';
    `);
  } catch {
    // ignore
  }

  try {
    await db.execAsync?.('CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at DESC);');
  } catch {
    // ignore
  }
}

// Date-only values are local calendar days. ISO and SQLite timestamps are instants.
export function localDayExpression(column: 'date' | 't.date'): string {
  return `CASE WHEN length(${column}) = 10 THEN ${column} ELSE date(${column}, 'localtime') END`;
}

const LOCAL_DATE_EXPR_T = localDayExpression('t.date');
export const LOCAL_MONTH_EXPR = `substr(${localDayExpression('date')}, 1, 7)`;

function buildTransactionsWhereClause(filters?: Omit<TransactionFilters, 'limit' | 'offset'>): {
  whereClause: string;
  params: (string | number)[];
} {
  let whereClause = 'WHERE 1=1';
  const params: (string | number)[] = [];

  if (filters?.accountId) {
    whereClause += ' AND (t.account_id = ? OR t.to_account_id = ?)';
    params.push(filters.accountId, filters.accountId);
  }
  if (filters?.category) {
    whereClause += ' AND t.category = ?';
    params.push(filters.category);
  }
  if (filters?.tag) {
    const cleanTag = filters.tag.trim().toLowerCase().replace(/^#/, '');
    whereClause += ` AND t.id IN (
      SELECT tt.transaction_id 
      FROM transaction_tags tt 
      JOIN tags tg ON tt.tag_id = tg.id 
      WHERE LOWER(tg.name) = ?
    )`;
    params.push(cleanTag);
  }
  if (filters?.type) {
    whereClause += ' AND t.type = ?';
    params.push(filters.type);
  }
  if (filters?.search) {
    whereClause += ' AND (t.merchant LIKE ? OR t.note LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }
  // Narrow the indexed scan first, including adjacent UTC days and explicit offsets.
  if (filters?.dateFrom) {
    const from = getTransactionDay(filters.dateFrom);
    if (!from) throw new Error('Invalid start date');
    whereClause += ` AND t.date >= ? AND (${LOCAL_DATE_EXPR_T}) >= ?`;
    params.push(shiftYmdDays(from, -2), from);
  }
  if (filters?.dateTo) {
    const to = getTransactionDay(filters.dateTo);
    if (!to) throw new Error('Invalid end date');
    whereClause += ` AND t.date < ? AND (${LOCAL_DATE_EXPR_T}) <= ?`;
    params.push(shiftYmdDays(to, 3), to);
  }

  return { whereClause, params };
}

export async function getTransactionsCount(
  filters?: Omit<TransactionFilters, 'limit' | 'offset'>
): Promise<number> {
  const db = getDatabase();
  await ensureTransactionsSchema(db);
  const { whereClause, params } = buildTransactionsWhereClause(filters);
  const row = await db.getFirstAsync<{ count: number }>(
    `SELECT COUNT(*) as count FROM transactions t ${params.length ? whereClause : ''}`,
    params
  );
  return row?.count ?? 0;
}

export type TransactionCursor = Pick<Transaction, 'date' | 'id'>;

export async function getTransactions(
  filters?: TransactionFilters,
  before?: TransactionCursor
): Promise<TransactionWithAccount[]> {
  const db = getDatabase();
  await ensureTransactionsSchema(db);

  const { whereClause, params } = buildTransactionsWhereClause(filters);
  if (before) params.push(before.date, before.id);
  let query = `
    SELECT t.*, a.name as account_name, ta.name as to_account_name 
    FROM transactions t
    LEFT JOIN accounts a ON t.account_id = a.id
    LEFT JOIN accounts ta ON t.to_account_id = ta.id
    ${whereClause}
    ${before ? 'AND (t.date, t.id) < (?, ?)' : ''}
    ORDER BY t.date DESC, t.id DESC
  `;

  if (filters?.limit) {
    query += ' LIMIT ?';
    params.push(filters.limit);
    if (filters?.offset) {
      query += ' OFFSET ?';
      params.push(filters.offset);
    }
  }

  const rows = await db.getAllAsync<TransactionRow>(query, params);
  if (rows.length === 0) return [];
  const tagsMap = filters?.limit
    ? await getTransactionTagsMapForIds(rows.map((r) => r.id))
    : await getAllTransactionTagsMap();
  return rows.map((row) => ({
    ...mapRow(row),
    tags: tagsMap[row.id] || [],
  }));
}

export async function getTransactionById(id: string): Promise<TransactionWithAccount | null> {
  const db = getDatabase();
  await ensureTransactionsSchema(db);
  const row = await db.getFirstAsync<TransactionRow>(
    `SELECT t.*, a.name as account_name, ta.name as to_account_name 
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     LEFT JOIN accounts ta ON t.to_account_id = ta.id
     WHERE t.id = ?`,
    [id]
  );
  if (!row) return null;
  const tags = await getTagsForTransaction(id);
  return {
    ...mapRow(row),
    tags,
  };
}

export interface InsertTransactionOptions {
  updateAccountBalance?: boolean;
}

let transactionWriteQueue: Promise<void> = Promise.resolve();

async function runInSerializedTransaction(
  db: ReturnType<typeof getDatabase>,
  work: () => Promise<void>
): Promise<void> {
  const execute = async () => {
    if (typeof db.withTransactionAsync === 'function') {
      await db.withTransactionAsync(work);
    } else {
      await db.execAsync('BEGIN TRANSACTION');
      try {
        await work();
        await db.execAsync('COMMIT');
      } catch (error) {
        await db.execAsync('ROLLBACK');
        throw error;
      }
    }
  };

  const run = transactionWriteQueue.then(execute, execute);
  transactionWriteQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function adjustAccountBalance(
  db: ReturnType<typeof getDatabase>,
  accountId: string,
  delta: number,
  updatedAt: string
): Promise<void> {
  if (!Number.isFinite(delta) || delta === 0) return;
  try {
    await db.runAsync(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [delta, updatedAt, accountId]
    );
  } catch {
    await db.runAsync(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2) WHERE id = ?',
      [delta, accountId]
    );
  }
}

export async function insertTransaction(
  data: Omit<Transaction, 'id'>,
  options: InsertTransactionOptions = {}
): Promise<Transaction> {
  const db = getDatabase();
  await ensureTransactionsSchema(db);
  const id = generateId();

  // 1. Validate amount and accounts exist and compute relative balance deltas
  if (!Number.isFinite(data.amount) || data.amount <= 0) {
    throw new Error('Transaction amount must be a positive number');
  }
  const account = await getAccountById(data.accountId);
  if (!account) throw new Error('Account not found');

  let balanceChange = 0;
  if (data.type === 'income') balanceChange = data.amount;
  else if (data.type === 'expense' || data.type === 'transfer') balanceChange = -data.amount;

  const shouldUpdateAccountBalance = options.updateAccountBalance !== false;

  let toAccount: Account | null = null;
  if (data.type === 'transfer') {
    if (!data.toAccountId) throw new Error('Transfer missing destination account');
    if (data.toAccountId === data.accountId) {
      throw new Error('Source and destination accounts cannot be the same');
    }
    toAccount = await getAccountById(data.toAccountId);
    if (!toAccount) throw new Error('Destination account not found');
  }

  const source: TransactionSource = data.source || 'MANUAL';
  let status: TransactionStatus =
    data.status || (source === 'MANUAL' ? 'PENDING_MATCH' : 'VERIFIED');

  // 1.5 Evaluate Smart Automation Rules (IFTTT for Finance)
  let finalCategory = data.category;
  let finalNote = data.note;
  const tagsToApply = data.tags ? [...data.tags] : [];

  try {
    const ruleResult = await evaluateSmartRules(
      {
        merchant: data.merchant,
        amount: data.amount,
        category: data.category,
        accountId: data.accountId,
        note: data.note,
        source,
      },
      source === 'SMS' ? 'sms' : 'manual'
    );

    if (data.type !== 'transfer' && ruleResult.category) finalCategory = ruleResult.category;
    if (ruleResult.note) finalNote = ruleResult.note;
    if (ruleResult.status) status = ruleResult.status as TransactionStatus;
    if (ruleResult.tagsToAdd && ruleResult.tagsToAdd.length > 0) {
      for (const tName of ruleResult.tagsToAdd) {
        const cleanName = tName.trim().replace(/^#/, '');
        if (cleanName && !tagsToApply.includes(cleanName)) {
          tagsToApply.push(cleanName);
        }
      }
    }
  } catch {
    // Smart rules evaluation should not block transaction creation
  }

  finalCategory = normalizeCategoryName(finalCategory, data.type);

  // 2. Insert transaction and update account balance atomically
  const createdAt = data.createdAt || new Date().toISOString();
  const executeInsert = async () => {
    try {
      await db.runAsync(
        `INSERT INTO transactions (id, account_id, amount, type, merchant, category, date, is_recurring, note, to_account_id, splits_json, source, status, sms_id, parsed_tx_id, receipt_uri, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          data.accountId,
          data.amount,
          data.type,
          data.merchant,
          finalCategory,
          data.date,
          data.isRecurring ? 1 : 0,
          finalNote,
          data.toAccountId || null,
          data.splits && data.splits.length > 0 ? JSON.stringify(data.splits) : null,
          source,
          status,
          data.smsId || null,
          data.parsedTxId || null,
          data.receiptUri || null,
          createdAt,
        ]
      );
    } catch {
      await db.runAsync(
        `INSERT INTO transactions (id, account_id, amount, type, merchant, category, date, is_recurring, note, to_account_id, splits_json, source, status, sms_id, parsed_tx_id, receipt_uri)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          data.accountId,
          data.amount,
          data.type,
          data.merchant,
          finalCategory,
          data.date,
          data.isRecurring ? 1 : 0,
          finalNote,
          data.toAccountId || null,
          data.splits && data.splits.length > 0 ? JSON.stringify(data.splits) : null,
          source,
          status,
          data.smsId || null,
          data.parsedTxId || null,
          data.receiptUri || null,
        ]
      );
    }

    if (source === 'SMS' && data.parsedTxId) {
      await SmsDao.linkClarityTransaction(data.parsedTxId, id);
    }

    const mutationTimestamp = new Date().toISOString();
    if (shouldUpdateAccountBalance && balanceChange !== 0) {
      await adjustAccountBalance(db, data.accountId, balanceChange, mutationTimestamp);
    }

    if (shouldUpdateAccountBalance && toAccount && data.toAccountId) {
      await adjustAccountBalance(db, data.toAccountId, data.amount, mutationTimestamp);
    }
  };

  await runInSerializedTransaction(db, executeInsert);

  // Trigger auto-settlement for unpaid bills if this is an expense
  if (data.type === 'expense') {
    // Import dynamically or use BillSettlementEngine
    import('@/modules/sms/services/billSettlementEngine')
      .then(({ BillSettlementEngine }) => {
        BillSettlementEngine.settleBillsForTransaction({
          id,
          amount: data.amount,
          merchant: data.merchant,
          type: data.type,
          date: data.date,
          category: finalCategory,
        }).catch(() => {});
      })
      .catch(() => {});
  }

  if (tagsToApply.length > 0) {
    try {
      await setTransactionTags(id, tagsToApply);
    } catch {
      // ignore
    }
  }

  return { id, ...data, category: finalCategory, note: finalNote, source, status, createdAt };
}

/**
 * Inserts a batch of transactions atomically inside a single SQLite transaction.
 * If any row fails validation or insert, the entire batch rolls back with no partial state.
 */
export async function insertTransactionsBatch(
  items: Omit<Transaction, 'id'>[],
  options: InsertTransactionOptions = {}
): Promise<Transaction[]> {
  if (items.length === 0) return [];
  const db = getDatabase();
  await ensureTransactionsSchema(db);
  const shouldUpdateAccountBalance = options.updateAccountBalance !== false;

  const prepared: Transaction[] = [];
  const accountDeltas = new Map<string, number>();
  const validatedAccountIds = new Set<string>();

  for (const data of items) {
    if (!Number.isFinite(data.amount) || data.amount <= 0) {
      throw new Error('Transaction amount must be a positive number');
    }
    if (!validatedAccountIds.has(data.accountId)) {
      const account = await getAccountById(data.accountId);
      if (!account) throw new Error('Account not found');
      validatedAccountIds.add(data.accountId);
    }
    if (data.type === 'transfer') {
      if (!data.toAccountId) throw new Error('Transfer missing destination account');
      if (data.toAccountId === data.accountId) {
        throw new Error('Source and destination accounts cannot be the same');
      }
      if (!validatedAccountIds.has(data.toAccountId)) {
        const dst = await getAccountById(data.toAccountId);
        if (!dst) throw new Error('Destination account not found');
        validatedAccountIds.add(data.toAccountId);
      }
    }

    const id = generateId();
    const source: TransactionSource = data.source || 'STATEMENT';
    const status: TransactionStatus = data.status || 'VERIFIED';
    const category = normalizeCategoryName(data.category, data.type);
    const createdAt = data.createdAt || new Date().toISOString();

    prepared.push({
      id,
      ...data,
      category,
      source,
      status,
      createdAt,
    });

    if (shouldUpdateAccountBalance) {
      const srcDelta = data.type === 'income' ? data.amount : -data.amount;
      accountDeltas.set(data.accountId, (accountDeltas.get(data.accountId) ?? 0) + srcDelta);
      if (data.type === 'transfer' && data.toAccountId) {
        accountDeltas.set(
          data.toAccountId,
          (accountDeltas.get(data.toAccountId) ?? 0) + data.amount
        );
      }
    }
  }

  await runInSerializedTransaction(db, async () => {
    for (const tx of prepared) {
      await db.runAsync(
        `INSERT INTO transactions (id, account_id, amount, type, merchant, category, date, is_recurring, note, to_account_id, splits_json, source, status, sms_id, parsed_tx_id, receipt_uri, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tx.id,
          tx.accountId,
          tx.amount,
          tx.type,
          tx.merchant,
          tx.category,
          tx.date,
          tx.isRecurring ? 1 : 0,
          tx.note,
          tx.toAccountId || null,
          tx.splits && tx.splits.length > 0 ? JSON.stringify(tx.splits) : null,
          tx.source || 'STATEMENT',
          tx.status || 'VERIFIED',
          tx.smsId || null,
          tx.parsedTxId || null,
          tx.receiptUri || null,
          tx.createdAt || new Date().toISOString(),
        ]
      );
    }

    if (shouldUpdateAccountBalance) {
      const mutationTimestamp = new Date().toISOString();
      for (const [accId, delta] of accountDeltas.entries()) {
        await adjustAccountBalance(db, accId, Math.round(delta * 100) / 100, mutationTimestamp);
      }
    }
  });

  return prepared;
}

export async function updateTransaction(
  id: string,
  data: Partial<Omit<Transaction, 'id'>>
): Promise<void> {
  const db = getDatabase();
  await ensureTransactionsSchema(db);

  let revertedBills: { modernBills: RevertedBillInfo[]; legacyCount: number } = {
    modernBills: [],
    legacyCount: 0,
  };

  const executeUpdate = async () => {
    // 1. Fetch the existing transaction inside the SQLite transaction for isolation
    const oldTx = await db.getFirstAsync<TransactionRow>('SELECT * FROM transactions WHERE id = ?', [
      id,
    ]);
    if (!oldTx) throw new Error('Transaction not found');

    const newAccountId = data.accountId ?? oldTx.account_id;
    const newToAccountId = data.toAccountId !== undefined ? data.toAccountId : oldTx.to_account_id;
    const newAmount = data.amount ?? oldTx.amount;
    const newType = data.type ?? oldTx.type;

    if (newType === 'transfer' && (!newToAccountId || newAccountId === newToAccountId)) {
      throw new Error('Transfer requires distinct source and destination accounts');
    }

    if (newAccountId !== oldTx.account_id) {
      const targetSource = await getAccountById(newAccountId);
      if (!targetSource) throw new Error('Account not found');
    }
    if (newType === 'transfer' && newToAccountId && newToAccountId !== oldTx.to_account_id) {
      const targetDest = await getAccountById(newToAccountId);
      if (!targetDest) throw new Error('Destination account not found');
    }

    const shouldRevertLinkedBills =
      newType !== 'expense' || Math.abs(newAmount - oldTx.amount) > Math.max(1, oldTx.amount * 0.02);

    // 2. Atomically revert old transaction's effect on accounts
    const mutationTimestamp = new Date().toISOString();
    let balanceRevert = 0;
    if (oldTx.type === 'income') balanceRevert = -oldTx.amount;
    else if (oldTx.type === 'expense' || oldTx.type === 'transfer') balanceRevert = oldTx.amount;

    if (balanceRevert !== 0) {
      await adjustAccountBalance(db, oldTx.account_id, balanceRevert, mutationTimestamp);
    }
    if (oldTx.type === 'transfer' && oldTx.to_account_id) {
      await adjustAccountBalance(db, oldTx.to_account_id, -oldTx.amount, mutationTimestamp);
    }

    // 3. Atomically apply new transaction's effect on target accounts
    let balanceApply = 0;
    if (newType === 'income') balanceApply = newAmount;
    else if (newType === 'expense' || newType === 'transfer') balanceApply = -newAmount;

    if (balanceApply !== 0) {
      await adjustAccountBalance(db, newAccountId, balanceApply, mutationTimestamp);
    }
    if (newType === 'transfer' && newToAccountId) {
      await adjustAccountBalance(db, newToAccountId, newAmount, mutationTimestamp);
    }

    // 4. Update the transaction row itself
    const sets: string[] = [];
    const params: any[] = [];

    if (data.accountId !== undefined) {
      sets.push('account_id = ?');
      params.push(data.accountId);
    }
    if (data.toAccountId !== undefined) {
      sets.push('to_account_id = ?');
      params.push(data.toAccountId);
    } else if (newType !== 'transfer' && oldTx.to_account_id) {
      sets.push('to_account_id = ?');
      params.push(null);
    }
    if (data.amount !== undefined) {
      sets.push('amount = ?');
      params.push(data.amount);
    }
    if (data.type !== undefined) {
      sets.push('type = ?');
      params.push(data.type);
    }
    if (data.merchant !== undefined) {
      sets.push('merchant = ?');
      params.push(data.merchant);
    }
    if (newType === 'transfer' && oldTx.category !== 'Transfer') {
      sets.push('category = ?');
      params.push('Transfer');
    } else if (data.category !== undefined) {
      sets.push('category = ?');
      params.push(normalizeCategoryName(data.category, newType as TransactionType));
    }
    if (data.date !== undefined) {
      sets.push('date = ?');
      params.push(data.date);
    }
    if (data.isRecurring !== undefined) {
      sets.push('is_recurring = ?');
      params.push(data.isRecurring ? 1 : 0);
    }
    if (data.note !== undefined) {
      sets.push('note = ?');
      params.push(data.note);
    }
    if (data.splits !== undefined) {
      sets.push('splits_json = ?');
      params.push(data.splits && data.splits.length > 0 ? JSON.stringify(data.splits) : null);
    }
    if (data.source !== undefined) {
      sets.push('source = ?');
      params.push(data.source);
    }
    if (data.status !== undefined) {
      sets.push('status = ?');
      params.push(data.status);
    }
    if (data.smsId !== undefined) {
      sets.push('sms_id = ?');
      params.push(data.smsId);
    }
    if (data.parsedTxId !== undefined) {
      sets.push('parsed_tx_id = ?');
      params.push(data.parsedTxId);
    }
    if (data.receiptUri !== undefined) {
      sets.push('receipt_uri = ?');
      params.push(data.receiptUri);
    }
    if (data.createdAt !== undefined) {
      sets.push('created_at = ?');
      params.push(data.createdAt);
    }

    if (sets.length > 0) {
      params.push(id);
      await db.runAsync(`UPDATE transactions SET ${sets.join(', ')} WHERE id = ?`, params);
    }

    // 5. Sync with goal contributions if this transaction is linked
    const gc = await db.getFirstAsync<any>(
      'SELECT * FROM goal_contributions WHERE transaction_id = ?',
      [id]
    );
    if (gc) {
      if (newType !== 'expense') {
        await db.runAsync('DELETE FROM goal_contributions WHERE id = ?', [gc.id]);
        await db.runAsync(
          'UPDATE goals SET current_amount = MAX(0, current_amount - ?) WHERE id = ?',
          [gc.amount, gc.goal_id]
        );
      } else if (data.amount !== undefined) {
        const diff = newAmount - oldTx.amount;
        if (diff !== 0) {
          await db.runAsync('UPDATE goal_contributions SET amount = ? WHERE id = ?', [
            newAmount,
            gc.id,
          ]);
          await db.runAsync(
            'UPDATE goals SET current_amount = MAX(0, current_amount + ?) WHERE id = ?',
            [diff, gc.goal_id]
          );
        }
      }
    }

    if (shouldRevertLinkedBills) {
      revertedBills = await revertLinkedBillsForTransaction(db, id);
    }
  };

  await runInSerializedTransaction(db, executeUpdate);

  await resyncRevertedBills(revertedBills);

  if (data.tags !== undefined) {
    try {
      await setTransactionTags(id, data.tags);
    } catch {
      // ignore
    }
  }
}

export async function deleteTransaction(id: string): Promise<void> {
  const db = getDatabase();
  let revertedBills: { modernBills: RevertedBillInfo[]; legacyCount: number } = {
    modernBills: [],
    legacyCount: 0,
  };

  const executeDelete = async () => {
    const tx = await db.getFirstAsync<TransactionRow>('SELECT * FROM transactions WHERE id = ?', [
      id,
    ]);
    if (!tx) return;

    // 1. Atomically revert transaction's effect on accounts
    const mutationTimestamp = new Date().toISOString();
    let balanceRevert = 0;
    if (tx.type === 'income') balanceRevert = -tx.amount;
    else if (tx.type === 'expense' || tx.type === 'transfer') balanceRevert = tx.amount;

    if (balanceRevert !== 0) {
      await adjustAccountBalance(db, tx.account_id, balanceRevert, mutationTimestamp);
    }

    if (tx.type === 'transfer' && tx.to_account_id) {
      await adjustAccountBalance(db, tx.to_account_id, -tx.amount, mutationTimestamp);
    }

    // 2. Sync with goal contributions if this transaction is linked
    const gc = await db.getFirstAsync<any>(
      'SELECT * FROM goal_contributions WHERE transaction_id = ?',
      [id]
    );
    if (gc) {
      await db.runAsync('DELETE FROM goal_contributions WHERE id = ?', [gc.id]);
      await db.runAsync(
        'UPDATE goals SET current_amount = MAX(0, current_amount - ?) WHERE id = ?',
        [gc.amount, gc.goal_id]
      );
    }

    // 2.5. Revert any bills previously settled by this transaction
    revertedBills = await revertLinkedBillsForTransaction(db, id);

    // 2.6. Mark linked parsed SMS/notification records as user-deleted so they are not re-surfaced on next launch
    try {
      await db.runAsync(
        `UPDATE parsed_transactions
         SET is_duplicate = 1,
             duplicate_of = 'USER_DELETED',
             transaction_id = NULL
         WHERE transaction_id = ? OR (? IS NOT NULL AND id = ?)`,
        [id, tx.parsed_tx_id ?? null, tx.parsed_tx_id ?? null]
      );
    } catch {
      // parsed_transactions table may not exist in isolated unit tests
    }

    // 3. Delete the transaction
    await db.runAsync('DELETE FROM transactions WHERE id = ?', [id]);
  };

  await runInSerializedTransaction(db, executeDelete);

  await resyncRevertedBills(revertedBills);
}

export async function bulkDeleteTransactions(ids: string[]): Promise<void> {
  for (const id of ids) {
    await deleteTransaction(id);
  }
}

export async function bulkUpdateCategory(ids: string[], category: string): Promise<void> {
  if (ids.length === 0) return;
  const db = getDatabase();
  const normalizedExpense = normalizeCategoryName(category, 'expense');
  const normalizedIncome = normalizeCategoryName(category, 'income');
  const CHUNK_SIZE = 500;
  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const chunk = ids.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    await db.runAsync(
      `UPDATE transactions
       SET category = CASE WHEN type = 'income' THEN ? ELSE ? END
       WHERE type != 'transfer' AND id IN (${placeholders})`,
      [normalizedIncome, normalizedExpense, ...chunk]
    );
  }
}

export async function bulkUpdateAccount(ids: string[], targetAccountId: string): Promise<void> {
  for (const id of ids) {
    await updateTransaction(id, { accountId: targetAccountId });
  }
}

const ACTIVITY_TOTALS = `
  ROUND(COALESCE(SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE 0 END), 0), 2) as income,
  ROUND(COALESCE(SUM(CASE WHEN t.type = 'expense' THEN t.amount ELSE 0 END), 0), 2) as expense,
  ROUND(COALESCE(SUM(CASE WHEN t.type = 'transfer' THEN t.amount ELSE 0 END), 0), 2) as transfer,
  COUNT(*) as count`;

export interface DailyTransactionSummary {
  date: string; // YYYY-MM-DD
  income: number;
  expense: number;
  transfer: number;
  count: number;
}

export async function getMonthlyDailyTotals(
  month: number,
  year: number,
  filters?: Omit<TransactionFilters, 'limit' | 'offset' | 'dateFrom' | 'dateTo'>
): Promise<DailyTransactionSummary[]> {
  const db = getDatabase();
  await ensureTransactionsSchema(db);

  const { whereClause, params } = buildTransactionsWhereClause({
    ...filters,
    ...getMonthDateBounds(year, month),
  });

  const rows = await db.getAllAsync<DailyTransactionSummary>(
    `SELECT
      (${LOCAL_DATE_EXPR_T}) as date,
      ${ACTIVITY_TOTALS}
     FROM transactions t
     ${whereClause}
     GROUP BY 1
     ORDER BY 1 ASC`,
    params
  );

  return rows;
}

export async function getDateRangeTotals(
  filters?: Omit<TransactionFilters, 'limit' | 'offset'>
): Promise<{ income: number; expense: number; transfer: number; net: number; count: number }> {
  const db = getDatabase();
  await ensureTransactionsSchema(db);

  const { whereClause, params } = buildTransactionsWhereClause(filters);
  const row = await db.getFirstAsync<{
    income: number;
    expense: number;
    transfer: number;
    count: number;
  }>(
    `SELECT
      ${ACTIVITY_TOTALS}
     FROM transactions t
     ${whereClause}`,
    params
  );

  const income = Math.round((row?.income ?? 0) * 100) / 100;
  const expense = Math.round((row?.expense ?? 0) * 100) / 100;
  const transfer = Math.round((row?.transfer ?? 0) * 100) / 100;
  return {
    income,
    expense,
    transfer,
    net: Math.round((income - expense) * 100) / 100,
    count: row?.count ?? 0,
  };
}

export async function getMonthlyTotals(month: number, year: number): Promise<MonthlyTotals> {
  const db = getDatabase();

  // Format month to MM
  const monthStr = month.toString().padStart(2, '0');
  const datePrefix = `${year}-${monthStr}`;

  const result = await db.getFirstAsync<{ income: number; expenses: number }>(
    `SELECT 
      COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) as income,
      COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) as expenses
     FROM transactions 
     WHERE (${LOCAL_MONTH_EXPR}) = ?`,
    [datePrefix]
  );

  return {
    income: result?.income ?? 0,
    expenses: result?.expenses ?? 0,
  };
}

export async function getMonthlyReports(): Promise<
  { datePrefix: string; income: number; expenses: number }[]
> {
  const db = getDatabase();
  const rows = await db.getAllAsync<{ datePrefix: string; income: number; expenses: number }>(
    `SELECT 
      (${LOCAL_MONTH_EXPR}) as datePrefix,
      COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) as income,
      COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) as expenses
     FROM transactions 
     GROUP BY datePrefix
     ORDER BY datePrefix DESC`
  );
  return rows;
}

export async function getTopMerchants(
  month: number,
  year: number,
  limit = 5
): Promise<{ merchant: string; total: number }[]> {
  const db = getDatabase();
  const monthStr = month.toString().padStart(2, '0');
  const datePrefix = `${year}-${monthStr}`;

  const rows = await db.getAllAsync<{ merchant: string; total: number }>(
    `SELECT MIN(TRIM(merchant)) as merchant, SUM(amount) as total
     FROM transactions 
     WHERE type = 'expense'
       AND (${LOCAL_MONTH_EXPR}) = ?
       AND merchant IS NOT NULL
       AND TRIM(merchant) != ''
       AND LOWER(TRIM(merchant)) NOT LIKE '%transaction'
     GROUP BY LOWER(TRIM(merchant))
     ORDER BY total DESC
     LIMIT ?`,
    [datePrefix, limit]
  );
  return rows;
}

export async function getRecurringTransactions(): Promise<TransactionWithAccount[]> {
  const db = getDatabase();
  const rows = await db.getAllAsync<TransactionRow>(
    `SELECT t.*, a.name as account_name 
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     WHERE t.is_recurring = 1
     ORDER BY t.date DESC`
  );
  return rows.map(mapRow);
}

export interface HistoryPoint {
  date: string;
  value: number;
}

export async function getNetWorthHistory(days: number = 30): Promise<HistoryPoint[]> {
  const db = getDatabase();

  // 1. Get current total net worth (accounts + uncounted investment holdings)
  const accountRows = await db.getAllAsync<{ id: string; type: string; balance: number }>(
    'SELECT id, type, balance FROM accounts'
  );
  const accountsTotal = accountRows.reduce((sum, a) => sum + (a.balance ?? 0), 0);
  let additionalHoldingsTotal = 0;
  try {
    const holdingsRows = await db.getAllAsync<{ account_id: string | null; current_value: number }>(
      'SELECT account_id, current_value FROM investment_holdings'
    );
    additionalHoldingsTotal = computeAdditionalHoldingsValue(
      accountRows.map((a) => ({
        id: a.id,
        type: a.type as Account['type'],
        balance: a.balance,
      })),
      holdingsRows.map((h) => ({ accountId: h.account_id, currentValue: h.current_value }))
    );
  } catch {
    // Table may not exist before migrations
  }
  const currentBalance = accountsTotal + additionalHoldingsTotal;

  // 2. Get all transactions from the last `days` days (1-day buffer for UTC-stored timestamps)
  const safeDays = Math.max(1, Math.floor(days));
  const todayStr = getLocalTodayYmd();
  const startDateStr = shiftYmdDays(todayStr, -(safeDays + 1));

  const transactions = await db.getAllAsync<{ amount: number; type: string; date: string }>(
    `SELECT amount, type, date 
     FROM transactions 
     WHERE date >= ? 
     ORDER BY date DESC`,
    [startDateStr]
  );

  // 3. Build the timeseries backward
  const history: HistoryPoint[] = [];

  // Group transactions by local calendar date string (YYYY-MM-DD)
  const txByDate = transactions.reduce(
    (acc, tx) => {
      const d = formatLocalDate(parseDateSafely(tx.date));
      if (!acc[d]) acc[d] = 0;
      // To reverse a transaction: if it was income (added to balance), subtract it.
      // If it was expense (subtracted from balance), add it back.
      if (tx.type === 'income') acc[d] -= tx.amount;
      else if (tx.type === 'expense') acc[d] += tx.amount;
      return acc;
    },
    {} as Record<string, number>
  );

  let runningBalance = currentBalance;
  // Reverse any future-dated transactions (> todayStr) that already mutated account balances
  for (const [d, revDelta] of Object.entries(txByDate)) {
    if (d > todayStr) {
      runningBalance += revDelta;
    }
  }

  for (let i = 0; i < safeDays; i++) {
    const dateStr = shiftYmdDays(todayStr, -i);

    // Push the balance for the current day being processed
    history.unshift({ date: dateStr, value: Math.round(runningBalance * 100) / 100 });

    // Apply the reverse of transactions that happened on this day to get the balance at the end of the previous day
    if (txByDate[dateStr]) {
      runningBalance += txByDate[dateStr];
    }
  }

  return history;
}

export async function getAccountHistory(
  accountId: string,
  days: number = 30
): Promise<HistoryPoint[]> {
  const db = getDatabase();

  // 1. Get current account balance
  const account = await getAccountById(accountId);
  const currentBalance = account?.balance ?? 0;

  // 2. Get transactions for this account in the last `days` days (1-day buffer for UTC-stored timestamps)
  const safeDays = Math.max(1, Math.floor(days));
  const todayStr = getLocalTodayYmd();
  const startDateStr = shiftYmdDays(todayStr, -(safeDays + 1));

  const transactions = await db.getAllAsync<{
    account_id: string;
    to_account_id?: string;
    amount: number;
    type: string;
    date: string;
  }>(
    `SELECT account_id, to_account_id, amount, type, date 
     FROM transactions 
     WHERE (account_id = ? OR to_account_id = ?) AND date >= ? 
     ORDER BY date DESC`,
    [accountId, accountId, startDateStr]
  );

  // 3. Build timeseries backward using local calendar dates
  const history: HistoryPoint[] = [];

  const txByDate = transactions.reduce(
    (acc, tx) => {
      const d = formatLocalDate(parseDateSafely(tx.date));
      if (!acc[d]) acc[d] = 0;

      if (tx.type === 'income') {
        acc[d] -= tx.amount;
      } else if (tx.type === 'expense') {
        acc[d] += tx.amount;
      } else if (tx.type === 'transfer') {
        if (tx.account_id === accountId) {
          // Outgoing transfer (subtracted from balance): to reverse, add it back
          acc[d] += tx.amount;
        } else if (tx.to_account_id === accountId) {
          // Incoming transfer (added to balance): to reverse, subtract it
          acc[d] -= tx.amount;
        }
      }
      return acc;
    },
    {} as Record<string, number>
  );

  let runningBalance = currentBalance;
  // Reverse any future-dated transactions (> todayStr) that already mutated account balances
  for (const [d, revDelta] of Object.entries(txByDate)) {
    if (d > todayStr) {
      runningBalance += revDelta;
    }
  }

  for (let i = 0; i < safeDays; i++) {
    const dateStr = shiftYmdDays(todayStr, -i);

    history.unshift({ date: dateStr, value: Math.round(runningBalance * 100) / 100 });

    if (txByDate[dateStr]) {
      runningBalance += txByDate[dateStr];
    }
  }

  return history;
}

async function queryBasicManualMatches(
  db: ReturnType<typeof getDatabase>,
  accountId: string,
  amount: number,
  type: TransactionType,
  windowStart: string,
  windowEnd: string
): Promise<TransactionRow[]> {
  return db.getAllAsync<TransactionRow>(
    `SELECT t.*, a.name as account_name, ta.name as to_account_name
     FROM transactions t
     LEFT JOIN accounts a ON t.account_id = a.id
     LEFT JOIN accounts ta ON t.to_account_id = ta.id
     WHERE t.account_id = ?
       AND ABS(t.amount - ?) <= 0.01
       AND t.type = ?
       AND (t.source = 'MANUAL' OR t.status = 'PENDING_MATCH')
       AND (
         t.date BETWEEN ? AND ?
         OR date(t.date) BETWEEN date(?) AND date(?)
       )
     ORDER BY t.date DESC
     LIMIT 10`,
    [accountId, amount, type, windowStart, windowEnd, windowStart, windowEnd]
  );
}

export async function findManualMatch(
  accountId: string,
  amount: number,
  type: TransactionType,
  timestampMs: number,
  windowHours: number = 24
): Promise<TransactionWithAccount | null> {
  const db = getDatabase();
  const windowStart = new Date(timestampMs - windowHours * 60 * 60 * 1000).toISOString();
  const windowEnd = new Date(timestampMs + 6 * 60 * 60 * 1000).toISOString();

  let rows: TransactionRow[] = [];
  if (type === 'expense' || type === 'income') {
    const parsedDirection = type === 'expense' ? 'DEBIT' : 'CREDIT';
    const transferAccountCol = type === 'expense' ? 't.account_id' : 't.to_account_id';
    try {
      rows = await db.getAllAsync<TransactionRow>(
        `SELECT t.*, a.name as account_name, ta.name as to_account_name
         FROM transactions t
         LEFT JOIN accounts a ON t.account_id = a.id
         LEFT JOIN accounts ta ON t.to_account_id = ta.id
         WHERE ABS(t.amount - ?) <= 0.01
           AND (
             t.date BETWEEN ? AND ?
             OR date(t.date) BETWEEN date(?) AND date(?)
           )
           AND (
             (t.account_id = ? AND t.type = ? AND (t.source = 'MANUAL' OR t.status = 'PENDING_MATCH'))
             OR (
               ${transferAccountCol} = ?
               AND t.type = 'transfer'
               AND NOT EXISTS (
                 SELECT 1 FROM parsed_transactions pt
                 WHERE pt.transaction_id = t.id AND pt.type = ?
               )
               AND (
                 t.source = 'MANUAL'
                 OR t.status = 'PENDING_MATCH'
                 OR COALESCE(t.note, '') != 'Auto-paired account transfer'
               )
             )
           )
         ORDER BY CASE WHEN t.type = ? THEN 0 ELSE 1 END, t.date DESC
         LIMIT 10`,
        [
          amount,
          windowStart,
          windowEnd,
          windowStart,
          windowEnd,
          accountId,
          type,
          accountId,
          parsedDirection,
          type,
        ]
      );
    } catch {
      rows = await queryBasicManualMatches(db, accountId, amount, type, windowStart, windowEnd);
    }
  } else {
    rows = await queryBasicManualMatches(db, accountId, amount, type, windowStart, windowEnd);
  }

  if (rows.length === 0) return null;

  // If multiple candidates exist, choose the one closest in time
  let closestRow = rows[0];
  let minDiff = Math.abs(new Date(rows[0].date).getTime() - timestampMs);

  for (let i = 1; i < rows.length; i++) {
    const diff = Math.abs(new Date(rows[i].date).getTime() - timestampMs);
    if (diff < minDiff) {
      minDiff = diff;
      closestRow = rows[i];
    }
  }

  return mapRow(closestRow);
}

export async function mergeManualWithSmsTransaction(
  manualTxId: string,
  smsData: {
    smsId: string;
    parsedTxId: string;
    merchant?: string;
    date?: string;
  }
): Promise<void> {
  const db = getDatabase();
  const existingTx = await getTransactionById(manualTxId);
  if (!existingTx) throw new Error('Transaction no longer available');

  const trimmedMerchant = existingTx.merchant?.trim() || '';
  const isGenericTransferLabel =
    existingTx.type === 'transfer' &&
    (!trimmedMerchant || trimmedMerchant.toLowerCase() === 'transfer');

  const shouldEnrichMerchant =
    Boolean(smsData.merchant?.trim()) &&
    (existingTx.type === 'transfer'
      ? isGenericTransferLabel
      : !trimmedMerchant || trimmedMerchant.toLowerCase() === existingTx.category.toLowerCase());

  const sets =
    existingTx.type === 'transfer'
      ? [
          "source = 'SMS'",
          "status = 'VERIFIED'",
          'sms_id = COALESCE(sms_id, ?)',
          'parsed_tx_id = COALESCE(parsed_tx_id, ?)',
        ]
      : ["source = 'SMS'", "status = 'VERIFIED'", 'sms_id = ?', 'parsed_tx_id = ?'];
  const params: string[] = [smsData.smsId, smsData.parsedTxId];

  if (smsData.date) {
    if (existingTx.date.length === 10 && existingTx.date === getTransactionDay(smsData.date)) {
      sets.push('date = ?');
      params.push(smsData.date);
    }
    if (!existingTx.createdAt || !existingTx.createdAt.includes('T')) {
      sets.push('created_at = ?');
      params.push(smsData.date);
    }
  }

  if (shouldEnrichMerchant) {
    sets.push('merchant = ?');
    params.push(smsData.merchant!.trim());
  }

  params.push(manualTxId);
  await runInSerializedTransaction(db, async () => {
    await SmsDao.linkClarityTransaction(smsData.parsedTxId, manualTxId);
    await db.runAsync(`UPDATE transactions SET ${sets.join(', ')} WHERE id = ?`, params);
  });
}

