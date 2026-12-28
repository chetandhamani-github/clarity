import { getDatabase } from './index';
import { getAccountById } from './account-dao';
import { insertTransaction } from './transaction-dao';
import { shiftYmdDays } from '@/utils/date';
import { formatLocalDate } from '@/utils/format';
import type { Transaction } from '@/types';

export interface AccountReconciliationStatus {
  accountId: string;
  accountName: string;
  statementBalance: number;
  statementDate: string | null;
  calculatedBalance: number;
  currentBalance: number;
  discrepancy: number; // account.balance - calculatedBalance
  hasDiscrepancy: boolean;
}

export interface SnapshotLedgerTransactionRow {
  id?: string;
  amount: number;
  type: string;
  account_id?: string;
  accountId?: string;
  to_account_id?: string | null;
  toAccountId?: string | null;
  date?: string | null;
  created_at?: string | null;
}

/**
 * Matches the latest non-deleted parsed balance snapshot belonging to `accountId`.
 * For paired cross-account transfers (merged onto the outgoing transfer row),
 * DEBIT snapshots belong to `t.account_id` and CREDIT snapshots belong to `t.to_account_id`.
 */
export const LINKED_SMS_BALANCE_SNAPSHOT_SQL = `
  SELECT p.available_balance, p.transaction_date, p.transaction_id, p.created_at
  FROM parsed_transactions p
  JOIN transactions t ON p.transaction_id = t.id
  WHERE p.available_balance IS NOT NULL
    AND (p.duplicate_of IS NULL OR p.duplicate_of NOT IN ('USER_DELETED', 'USER_DENIED'))
    AND (
      (t.account_id = ? AND (t.type != 'transfer' OR p.type = 'DEBIT'))
      OR (t.to_account_id = ? AND t.type = 'transfer' AND p.type = 'CREDIT')
    )
  ORDER BY p.transaction_date DESC, p.created_at DESC
  LIMIT 1
`;

export function getSnapshotCandidateStartYmd(snapshotTxDate: string): string {
  const parsedSnapMs = parseSnapshotCompareMs(snapshotTxDate);
  const snapshotLocalYmd =
    parsedSnapMs !== null ? formatLocalDate(new Date(parsedSnapMs)) : snapshotTxDate.slice(0, 10);
  return shiftYmdDays(snapshotLocalYmd, -1);
}

export function computeAccountTransactionDelta(
  accountId: string,
  tx: Pick<
    SnapshotLedgerTransactionRow,
    'amount' | 'type' | 'account_id' | 'accountId' | 'to_account_id' | 'toAccountId'
  >
): number {
  const sourceId = tx.account_id ?? tx.accountId;
  const destId = tx.to_account_id ?? tx.toAccountId;
  if (tx.type === 'income') return tx.amount;
  if (tx.type === 'expense') return -tx.amount;
  if (tx.type === 'transfer') {
    if (sourceId === accountId) return -tx.amount;
    if (destId === accountId) return tx.amount;
  }
  return 0;
}

export function computeLedgerDeltaSinceSnapshot(
  accountId: string,
  candidateTransactions: SnapshotLedgerTransactionRow[],
  snapshotTxDate: string
): number {
  let delta = 0;
  for (const tx of candidateTransactions) {
    if (isTransactionAfterSnapshot(tx.date, tx.created_at, snapshotTxDate)) {
      delta += computeAccountTransactionDelta(accountId, tx);
    }
  }
  return Math.round(delta * 100) / 100;
}

/**
 * Determines whether a ledger transaction occurred after an account balance snapshot,
 * handling mixed ISO-8601 timestamps and date-only (`YYYY-MM-DD`) manual/goal/bill entries.
 */
function parseSnapshotCompareMs(raw?: string | null): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes('T')) {
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? null : ms;
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    const ms = Date.parse(`${trimmed.replace(' ', 'T')}Z`);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

export function isTransactionAfterSnapshot(
  txDate?: string | null,
  txCreatedAt?: string | null,
  snapshotTxDate?: string | null
): boolean {
  if (!snapshotTxDate) return true;
  if (!txDate && !txCreatedAt) return true;

  const snapshotMs = parseSnapshotCompareMs(snapshotTxDate);
  const snapshotYmd =
    snapshotMs !== null ? formatLocalDate(new Date(snapshotMs)) : snapshotTxDate.slice(0, 10);

  if (txDate) {
    if (txDate.includes('T')) {
      const txMs = parseSnapshotCompareMs(txDate);
      if (txMs !== null && snapshotMs !== null) {
        return txMs > snapshotMs;
      }
      return txDate > snapshotTxDate;
    }

    const txYmd = txDate.slice(0, 10);
    if (txYmd > snapshotYmd) return true;
    if (txYmd < snapshotYmd) return false;

    const createdMs = parseSnapshotCompareMs(txCreatedAt);
    if (createdMs !== null && snapshotMs !== null) {
      return createdMs > snapshotMs;
    }
    return true;
  }

  const createdMs = parseSnapshotCompareMs(txCreatedAt);
  if (createdMs !== null && snapshotMs !== null) {
    return createdMs > snapshotMs;
  }
  return true;
}

/**
 * Calculates reconciliation status between the latest SMS Statement Balance
 * and the reconstructed ledger balance based on subsequent transactions.
 */
export async function getAccountReconciliationStatus(
  accountId: string
): Promise<AccountReconciliationStatus | null> {
  const db = getDatabase();
  const account = await getAccountById(accountId);
  if (!account) return null;

  // Credit cards, loans, and debts have liability limit semantics
  if (['credit', 'loan', 'borrowed', 'lent'].includes(account.type)) {
    return null;
  }

  // 1. Get the latest available_balance parsed from an SMS/notification for this account
  let latestSms = await db.getFirstAsync<{
    available_balance: number;
    transaction_date: string;
    transaction_id: string | null;
  }>(LINKED_SMS_BALANCE_SNAPSHOT_SQL, [accountId, accountId]);

  // Fallback to match by unlinked account mask only (never pull denied, duplicate, or another account's SMS)
  const normalizedMask = account.lastFour?.replace(/[^0-9]/g, '').slice(-4);
  if (!latestSms && normalizedMask) {
    latestSms = await db.getFirstAsync<{
      available_balance: number;
      transaction_date: string;
      transaction_id: string | null;
    }>(
      `SELECT available_balance, transaction_date, transaction_id
       FROM parsed_transactions
       WHERE account_mask LIKE ?
         AND available_balance IS NOT NULL
         AND transaction_id IS NULL
         AND (is_duplicate = 0 OR is_duplicate IS NULL)
         AND (duplicate_of IS NULL OR duplicate_of NOT IN ('USER_DELETED', 'USER_DENIED'))
       ORDER BY transaction_date DESC, created_at DESC
       LIMIT 1`,
      [`%${normalizedMask}`]
    );
  }

  if (!latestSms || latestSms.available_balance === null || latestSms.available_balance === undefined) {
    return {
      accountId: account.id,
      accountName: account.name,
      statementBalance: account.balance,
      statementDate: null,
      calculatedBalance: account.balance,
      currentBalance: account.balance,
      discrepancy: 0,
      hasDiscrepancy: false,
    };
  }

  // 2. Fetch transactions from the local snapshot calendar day onward (1-day buffer for TZ shifts)
  const candidateStartYmd = getSnapshotCandidateStartYmd(latestSms.transaction_date);
  const candidateTxs =
    (await db.getAllAsync<SnapshotLedgerTransactionRow>(
      `SELECT id, amount, type, account_id, to_account_id, date, created_at
       FROM transactions
       WHERE (account_id = ? OR to_account_id = ?)
         AND SUBSTR(date, 1, 10) >= ?
         AND (id != ? OR ? IS NULL)`,
      [accountId, accountId, candidateStartYmd, latestSms.transaction_id, latestSms.transaction_id]
    )) ?? [];

  const deltaSinceStatement = computeLedgerDeltaSinceSnapshot(
    accountId,
    candidateTxs,
    latestSms.transaction_date
  );

  const calculatedBalance = Math.round((latestSms.available_balance + deltaSinceStatement) * 100) / 100;
  const currentBalance = Math.round(account.balance * 100) / 100;
  const discrepancy = Math.round((currentBalance - calculatedBalance) * 100) / 100;

  return {
    accountId: account.id,
    accountName: account.name,
    statementBalance: latestSms.available_balance,
    statementDate: latestSms.transaction_date,
    calculatedBalance,
    currentBalance,
    discrepancy,
    hasDiscrepancy: Math.abs(discrepancy) >= 1.0, // Ignore floating point cent precision differences
  };
}

/**
 * Creates an adjustment entry in the transaction ledger to reconcile a discrepancy
 * between the bank statement balance and the calculated ledger.
 */
export async function createBalanceAdjustmentEntry(
  accountId: string,
  discrepancyAmount: number
): Promise<Transaction> {
  if (!Number.isFinite(discrepancyAmount) || Math.abs(discrepancyAmount) < 0.01) {
    throw new Error('Account balance is already reconciled');
  }
  // If discrepancy < 0 (ledger < statement), income is required to bring ledger up.
  // If discrepancy > 0 (ledger > statement), expense is required to bring ledger down.
  const isIncome = discrepancyAmount < 0;
  const absAmount = Math.round(Math.abs(discrepancyAmount) * 100) / 100;

  return insertTransaction(
    {
      accountId,
      amount: absAmount,
      type: isIncome ? 'income' : 'expense',
      merchant: 'Balance Reconciliation',
      category: isIncome ? 'Other Income' : 'Other',
      date: new Date().toISOString(),
      isRecurring: false,
      note: 'Reconciled ledger with bank statement balance',
      source: 'ADJUSTMENT',
      status: 'VERIFIED',
    },
    { updateAccountBalance: true }
  );
}
