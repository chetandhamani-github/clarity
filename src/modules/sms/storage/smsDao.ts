import { getDatabase } from '@/services/database';
import type {
  RawSmsMessage,
  ParsedTransaction,
  ReviewQueueItem,
  ReviewQueueStatus,
  ExtractedTransaction,
} from '@/modules/sms/types';

interface ParsedTransactionRow {
  id: string;
  sms_id: string | null;
  source_app?: string;
  amount: number;
  type: 'DEBIT' | 'CREDIT';
  merchant: string;
  category: string;
  bank: string;
  account_mask: string;
  reference_number: string | null;
  available_balance: number | null;
  transaction_date: string;
  confidence: number;
  is_duplicate: number;
  duplicate_of: string | null;
  transaction_id: string | null;
  raw_body: string | null;
  created_at: string;
}

interface ReviewQueueRow {
  id: string;
  sms_id: string;
  sender: string;
  body: string;
  reason: string;
  confidence: number;
  extracted_data: string | null;
  status: ReviewQueueStatus;
  created_at: string;
}

function mapParsedRow(row: ParsedTransactionRow): ParsedTransaction {
  return {
    id: row.id,
    smsId: row.sms_id ?? '',
    sourceApp: row.source_app,
    amount: row.amount,
    type: row.type,
    merchant: row.merchant,
    category: row.category,
    bank: row.bank,
    accountMask: row.account_mask,
    referenceNumber: row.reference_number ?? undefined,
    availableBalance: row.available_balance ?? undefined,
    timestamp: new Date(row.transaction_date).getTime(),
    confidence: row.confidence,
    isDuplicate: Boolean(row.is_duplicate),
    duplicateOf: row.duplicate_of ?? undefined,
    transactionId: row.transaction_id ?? undefined,
    rawBody: row.raw_body ?? undefined,
    createdAt: row.created_at,
  };
}

function mapReviewRow(row: ReviewQueueRow): ReviewQueueItem {
  let extractedData: Partial<ExtractedTransaction> | undefined;
  if (row.extracted_data) {
    try {
      extractedData = JSON.parse(row.extracted_data);
    } catch {
      extractedData = undefined;
    }
  }

  return {
    id: row.id,
    smsId: row.sms_id,
    sender: row.sender,
    body: row.body,
    reason: row.reason as ReviewQueueItem['reason'],
    confidence: row.confidence,
    extractedData,
    status: row.status,
    createdAt: row.created_at,
  };
}

async function insertMessage(db: ReturnType<typeof getDatabase>, msg: RawSmsMessage) {
  return db.runAsync(
    `INSERT OR IGNORE INTO sms_messages (id, address, body, date, date_sent, status)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [msg.id, msg.address, msg.body, msg.date, msg.dateSent ?? null, 'read']
  );
}

async function insertParsedTransaction(db: ReturnType<typeof getDatabase>, tx: ParsedTransaction) {
  const txDate = new Date(tx.timestamp).toISOString();
  return db.runAsync(
    `INSERT OR REPLACE INTO parsed_transactions
     (id, sms_id, amount, type, merchant, category, bank, account_mask, reference_number, available_balance, transaction_date, confidence, is_duplicate, duplicate_of, transaction_id, raw_body, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tx.id,
      tx.smsId,
      tx.amount,
      tx.type,
      tx.merchant,
      tx.category,
      tx.bank,
      tx.accountMask,
      tx.referenceNumber ?? null,
      tx.availableBalance ?? null,
      txDate,
      tx.confidence,
      tx.isDuplicate ? 1 : 0,
      tx.duplicateOf ?? null,
      tx.transactionId ?? null,
      tx.rawBody ?? null,
      tx.createdAt || new Date().toISOString(),
    ]
  );
}

async function insertReview(db: ReturnType<typeof getDatabase>, item: ReviewQueueItem) {
  return db.runAsync(
    `INSERT OR REPLACE INTO sms_review_queue
     (id, sms_id, sender, body, reason, confidence, extracted_data, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      item.id,
      item.smsId,
      item.sender,
      item.body,
      item.reason,
      item.confidence,
      item.extractedData ? JSON.stringify(item.extractedData) : null,
      item.status,
      item.createdAt,
    ]
  );
}

const WITH_SOURCE = `SELECT p.*, m.address AS source_app FROM parsed_transactions p
  LEFT JOIN sms_messages m ON m.id = p.sms_id`;

export class SmsDao {
  public static async saveNotification(
    message: RawSmsMessage, result: ParsedTransaction | ReviewQueueItem
  ): Promise<boolean> {
    let inserted = false;
    await getDatabase().withExclusiveTransactionAsync(async (db) => {
      const receipt = await insertMessage(db, message);
      if (!receipt.changes) return;
      if ('isDuplicate' in result) await insertParsedTransaction(db, result);
      else await insertReview(db, result);
      inserted = true;
    });
    return inserted;
  }

  /**
   * Save a chunk of raw SMS messages in a single SQLite transaction.
   */
  public static async saveSmsBatch(messages: RawSmsMessage[]): Promise<void> {
    if (messages.length === 0) return;
    const db = getDatabase();

    const execute = async () => {
      for (const msg of messages) {
        await insertMessage(db, msg);
      }
    };

    if (typeof db.withTransactionAsync === 'function') {
      await db.withTransactionAsync(execute);
    } else {
      await db.execAsync('BEGIN TRANSACTION');
      try {
        await execute();
        await db.execAsync('COMMIT');
      } catch (err) {
        await db.execAsync('ROLLBACK');
        throw err;
      }
    }
  }

  /**
   * Get existing message IDs from a list of incoming IDs to skip re-reading.
   */
  public static async getExistingSmsIds(ids: string[]): Promise<Set<string>> {
    if (ids.length === 0) return new Set();
    const db = getDatabase();
    const existing = new Set<string>();

    // Chunk queries to stay well within SQLite variable limits (max 999)
    const chunkSize = 400;
    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = await db.getAllAsync<{ id: string }>(
        `SELECT id FROM sms_messages WHERE id IN (${placeholders})`,
        chunk
      );
      for (const row of rows) {
        existing.add(row.id);
      }
    }

    return existing;
  }

  /**
   * Get the maximum date timestamp among stored SMS messages.
   */
  public static async getLatestSmsTimestamp(): Promise<number | null> {
    const db = getDatabase();
    const row = await db.getFirstAsync<{ max_date: number | null }>(
      'SELECT MAX(date) as max_date FROM sms_messages'
    );
    return row?.max_date ?? null;
  }

  /**
   * Save parsed transactions in a single transaction.
   */
  public static async saveParsedTransactionsBatch(
    transactions: ParsedTransaction[]
  ): Promise<void> {
    if (transactions.length === 0) return;
    const db = getDatabase();

    const execute = async () => {
      for (const tx of transactions) {
        await insertParsedTransaction(db, tx);
      }
    };

    if (typeof db.withTransactionAsync === 'function') {
      await db.withTransactionAsync(execute);
    } else {
      await db.execAsync('BEGIN TRANSACTION');
      try {
        await execute();
        await db.execAsync('COMMIT');
      } catch (err) {
        await db.execAsync('ROLLBACK');
        throw err;
      }
    }
  }

  /**
   * Find candidate transactions for duplicate matching.
   */
  public static async findPotentialDuplicates(
    amount: number,
    type: 'DEBIT' | 'CREDIT',
    windowStart: string,
    windowEnd: string,
    referenceNumber?: string
  ): Promise<ParsedTransaction[]> {
    const db = getDatabase();
    const rows = await db.getAllAsync<ParsedTransactionRow>(
      `${WITH_SOURCE}
       WHERE p.is_duplicate = 0 AND p.amount = ? AND p.type = ?
         AND (p.transaction_date BETWEEN ? AND ?
              OR p.reference_number = ? COLLATE NOCASE)
       ORDER BY p.transaction_date DESC`,
      [amount, type, windowStart, windowEnd, referenceNumber ?? null]
    );
    return rows.map(mapParsedRow);
  }

  /**
   * Fetch a single parsed transaction by ID.
   */
  public static async getParsedTransactionById(id: string): Promise<ParsedTransaction | null> {
    const db = getDatabase();
    const row = await db.getFirstAsync<ParsedTransactionRow>(
      'SELECT * FROM parsed_transactions WHERE id = ?',
      [id]
    );
    return row ? mapParsedRow(row) : null;
  }

  /**
   * Enrich an existing parsed transaction with missing bank, mask, reference number, or balance metadata.
   */
  public static async enrichParsedTransaction(
    id: string,
    updates: {
      bank?: string;
      accountMask?: string;
      merchant?: string;
      referenceNumber?: string;
      availableBalance?: number;
    }
  ): Promise<void> {
    const sets: string[] = [];
    const params: Array<string | number> = [];

    if (updates.bank !== undefined) {
      sets.push('bank = ?');
      params.push(updates.bank);
    }
    if (updates.accountMask !== undefined) {
      sets.push('account_mask = ?');
      params.push(updates.accountMask);
    }
    if (updates.merchant !== undefined) {
      sets.push('merchant = ?');
      params.push(updates.merchant);
    }
    if (updates.referenceNumber !== undefined) {
      sets.push('reference_number = ?');
      params.push(updates.referenceNumber);
    }
    if (updates.availableBalance !== undefined) {
      sets.push('available_balance = ?');
      params.push(updates.availableBalance);
    }

    if (sets.length === 0) return;

    const db = getDatabase();
    params.push(id);
    await db.runAsync(
      `UPDATE parsed_transactions SET ${sets.join(', ')} WHERE id = ?`,
      params
    );
  }

  /**
   * Re-link parsed transactions pointing to an old Clarity transaction ID onto a new one.
   */
  public static async reassignParsedTransactionLink(
    oldClarityTxId: string,
    newClarityTxId: string
  ): Promise<void> {
    const db = getDatabase();
    await db.runAsync(
      'UPDATE parsed_transactions SET transaction_id = ? WHERE transaction_id = ?',
      [newClarityTxId, oldClarityTxId]
    );
  }

  /**
   * Save items to review queue in a single transaction.
   */
  public static async saveReviewQueueBatch(items: ReviewQueueItem[]): Promise<void> {
    if (items.length === 0) return;
    const db = getDatabase();

    const execute = async () => {
      for (const item of items) {
        await insertReview(db, item);
      }
    };

    if (typeof db.withTransactionAsync === 'function') {
      await db.withTransactionAsync(execute);
    } else {
      await db.execAsync('BEGIN TRANSACTION');
      try {
        await execute();
        await db.execAsync('COMMIT');
      } catch (err) {
        await db.execAsync('ROLLBACK');
        throw err;
      }
    }
  }

  /**
   * Get review queue items.
   */
  public static async getReviewQueueItems(
    status: ReviewQueueStatus = 'pending',
    limit: number = 50,
    offset: number = 0
  ): Promise<ReviewQueueItem[]> {
    const db = getDatabase();
    const rows = await db.getAllAsync<ReviewQueueRow>(
      `SELECT * FROM sms_review_queue 
       WHERE status = ? 
       ORDER BY created_at DESC 
       LIMIT ? OFFSET ?`,
      [status, limit, offset]
    );
    return rows.map(mapReviewRow);
  }

  /**
   * Update review queue item status.
   */
  public static async updateReviewQueueStatus(
    id: string,
    status: ReviewQueueStatus
  ): Promise<void> {
    const db = getDatabase();
    await db.runAsync('UPDATE sms_review_queue SET status = ? WHERE id = ?', [status, id]);
  }

  /**
   * Get parsed transactions with optional limit and offset.
   */
  public static async getParsedTransactions(
    limit: number = 100,
    offset: number = 0
  ): Promise<ParsedTransaction[]> {
    const db = getDatabase();
    const rows = await db.getAllAsync<ParsedTransactionRow>(
      `SELECT * FROM parsed_transactions 
       ORDER BY transaction_date DESC 
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );
    return rows.map(mapParsedRow);
  }

  /**
   * Get parsed transactions that were saved but not yet linked to a Clarity transaction.
   */
  public static async getUnlinkedParsedTransactions(
    limit: number = 500
  ): Promise<ParsedTransaction[]> {
    const db = getDatabase();
    const rows = await db.getAllAsync<ParsedTransactionRow>(
      `${WITH_SOURCE}
       WHERE p.is_duplicate = 0
         AND p.transaction_id IS NULL
       ORDER BY transaction_date ASC
       LIMIT ?`,
      [limit]
    );
    return rows.map(mapParsedRow);
  }

  /**
   * Get all non-duplicate parsed transactions for recurring pattern analysis.
   */
  public static async getTransactionsForRecurringAnalysis(): Promise<ParsedTransaction[]> {
    const db = getDatabase();
    const rows = await db.getAllAsync<ParsedTransactionRow>(
      `SELECT * FROM parsed_transactions 
       WHERE is_duplicate = 0 
       ORDER BY transaction_date ASC`
    );
    return rows.map(mapParsedRow);
  }

  public static async getPendingReviewCount(): Promise<number> {
    const db = getDatabase();
    const reviewCountRow = await db.getFirstAsync<{ count: number }>(
      `SELECT COUNT(*) as count FROM sms_review_queue WHERE status = 'pending'`
    );
    return reviewCountRow?.count ?? 0;
  }

  /**
   * Get aggregate counts and stats for SMS intelligence.
   */
  public static async getSmsStats(): Promise<{
    totalSms: number;
    totalParsed: number;
    totalReview: number;
    totalDuplicates: number;
    totalDebits: number;
    totalCredits: number;
    totalDebitAmount: number;
    totalCreditAmount: number;
  }> {
    const db = getDatabase();

    const smsCountRow = await db.getFirstAsync<{ count: number }>(
      'SELECT COUNT(*) as count FROM sms_messages'
    );
    const parsedStatsRow = await db.getFirstAsync<{
      total: number;
      duplicates: number;
      debits: number;
      credits: number;
      debit_amount: number | null;
      credit_amount: number | null;
    }>(
      `SELECT 
         SUM(CASE WHEN is_duplicate = 0 THEN 1 ELSE 0 END) as total,
         SUM(CASE WHEN is_duplicate = 1 THEN 1 ELSE 0 END) as duplicates,
         SUM(CASE WHEN type = 'DEBIT' AND is_duplicate = 0 THEN 1 ELSE 0 END) as debits,
         SUM(CASE WHEN type = 'CREDIT' AND is_duplicate = 0 THEN 1 ELSE 0 END) as credits,
         SUM(CASE WHEN type = 'DEBIT' AND is_duplicate = 0 THEN amount ELSE 0 END) as debit_amount,
         SUM(CASE WHEN type = 'CREDIT' AND is_duplicate = 0 THEN amount ELSE 0 END) as credit_amount
       FROM parsed_transactions`
    );

    return {
      totalSms: smsCountRow?.count ?? 0,
      totalParsed: parsedStatsRow?.total ?? 0,
      totalReview: await SmsDao.getPendingReviewCount(),
      totalDuplicates: parsedStatsRow?.duplicates ?? 0,
      totalDebits: parsedStatsRow?.debits ?? 0,
      totalCredits: parsedStatsRow?.credits ?? 0,
      totalDebitAmount: parsedStatsRow?.debit_amount ?? 0,
      totalCreditAmount: parsedStatsRow?.credit_amount ?? 0,
    };
  }

  /**
   * Link a parsed transaction to a created Clarity financial transaction.
   */
  public static async linkClarityTransaction(
    parsedTxId: string,
    clarityTxId: string
  ): Promise<void> {
    const db = getDatabase();
    const result = await db.runAsync(
      `UPDATE parsed_transactions SET transaction_id = ?
       WHERE id = ? AND transaction_id IS NULL AND is_duplicate = 0`,
      [clarityTxId, parsedTxId]
    );
    if (result.changes !== 1) throw new Error('Notification is no longer pending');
  }

  /**
   * Mark a parsed transaction as a duplicate of another primary parsed transaction.
   */
  public static async markParsedTransactionAsDuplicate(
    id: string,
    duplicateOfId: string
  ): Promise<void> {
    const db = getDatabase();
    await db.runAsync(
      `UPDATE parsed_transactions
       SET is_duplicate = 1, duplicate_of = ?
       WHERE id = ? AND transaction_id IS NULL`,
      [duplicateOfId, id]
    );
  }

  /**
   * Mark parsed transactions as user-denied so they are never imported into Clarity.
   */
  public static async markParsedTransactionsDenied(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = getDatabase();
    const placeholders = ids.map(() => '?').join(', ');
    await db.runAsync(
      `UPDATE parsed_transactions 
       SET is_duplicate = 1, duplicate_of = 'USER_DENIED' 
       WHERE id IN (${placeholders}) AND transaction_id IS NULL`,
      ids
    );
  }
}
