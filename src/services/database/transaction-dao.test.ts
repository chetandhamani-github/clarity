import { getAccountById } from './account-dao';
import { getDatabase } from './index';
import {
  findManualMatch,
  insertTransaction,
  insertTransactionsBatch,
  mergeManualWithSmsTransaction,
  updateTransaction,
} from './transaction-dao';

jest.mock('./index', () => ({
  getDatabase: jest.fn(),
}));

jest.mock('./account-dao', () => ({
  getAccountById: jest.fn(),
}));

jest.mock('./bill-dao', () => ({
  resyncRevertedBills: jest.fn().mockResolvedValue(undefined),
  revertLinkedBillsForTransaction: jest
    .fn()
    .mockResolvedValue({ modernBills: [], legacyCount: 0 }),
}));

jest.mock('./tag-dao', () => ({
  getAllTransactionTagsMap: jest.fn().mockResolvedValue(new Map()),
  getTagsForTransaction: jest.fn().mockResolvedValue([]),
  getTransactionTagsMapForIds: jest.fn().mockResolvedValue(new Map()),
  setTransactionTags: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/services/rules/rules-engine', () => ({
  evaluateSmartRules: jest.fn().mockResolvedValue({}),
}));

describe('transaction-dao transfers and concurrency', () => {
  let mockDb: {
    getAllAsync: jest.Mock;
    getFirstAsync: jest.Mock;
    runAsync: jest.Mock;
    execAsync: jest.Mock;
    withTransactionAsync: jest.Mock;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDb = {
      getAllAsync: jest.fn(async (sql: string) => {
        if (sql.includes('PRAGMA table_info')) {
          return [{ name: 'created_at' }];
        }
        return [];
      }),
      getFirstAsync: jest.fn().mockResolvedValue(null),
      runAsync: jest.fn().mockResolvedValue({ changes: 1 }),
      execAsync: jest.fn().mockResolvedValue({}),
      withTransactionAsync: jest.fn(async (work: () => Promise<void>) => {
        await work();
      }),
    };
    (getDatabase as jest.Mock).mockReturnValue(mockDb);
  });

  it('atomically debits source (including liability) and credits destination account on transfer insert', async () => {
    (getAccountById as jest.Mock).mockImplementation(async (id: string) => {
      if (id === 'acc-debt') {
        return { id: 'acc-debt', name: 'Personal Loan', type: 'borrowed', balance: -1000 };
      }
      if (id === 'acc-hdfc') {
        return { id: 'acc-hdfc', name: 'HDFC Savings', type: 'savings', balance: 5000 };
      }
      return null;
    });

    const created = await insertTransaction({
      accountId: 'acc-debt',
      toAccountId: 'acc-hdfc',
      amount: 2000,
      type: 'transfer',
      merchant: 'Loan disbursement',
      category: 'Transfer',
      date: '2026-11-27',
      isRecurring: false,
      note: 'Borrowed to HDFC',
    });

    expect(created.id).toBeTruthy();
    expect(mockDb.withTransactionAsync).toHaveBeenCalledTimes(1);
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [-2000, expect.any(String), 'acc-debt']
    );
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [2000, expect.any(String), 'acc-hdfc']
    );
  });

  it('rolls back a stale notification import before applying its balance change', async () => {
    (getAccountById as jest.Mock).mockResolvedValue({ id: 'acc-1', balance: 900 });
    mockDb.runAsync.mockImplementation(async (sql: string) => ({
      changes: sql.includes('UPDATE parsed_transactions') ? 0 : 1,
    }));
    await expect(insertTransaction({
      accountId: 'acc-1',
      amount: 450,
      type: 'expense',
      merchant: 'Cafe',
      category: 'Dining',
      date: '2026-11-27',
      isRecurring: false,
      note: '',
      source: 'SMS',
      parsedTxId: 'parsed-1',
    })).rejects.toThrow('no longer pending');
    expect(mockDb.withTransactionAsync).toHaveBeenCalledTimes(1);
    expect(mockDb.runAsync).not.toHaveBeenCalledWith(expect.stringContaining('UPDATE accounts'), expect.anything());
  });

  it('serializes concurrent insertTransaction writes so SQLite transactions never overlap', async () => {
    (getAccountById as jest.Mock).mockResolvedValue({
      id: 'acc-hdfc',
      name: 'HDFC Savings',
      type: 'savings',
      balance: 10000,
    });

    const events: string[] = [];
    let releaseFirstInsert!: () => void;
    const firstInsertGate = new Promise<void>((resolve) => {
      releaseFirstInsert = resolve;
    });
    let markFirstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((resolve) => {
      markFirstStarted = resolve;
    });
    let txCounter = 0;

    mockDb.withTransactionAsync.mockImplementation(async (work: () => Promise<void>) => {
      txCounter += 1;
      const myIndex = txCounter;
      events.push(`start-${myIndex}`);
      if (myIndex === 1) {
        markFirstStarted();
      }
      await work();
      events.push(`end-${myIndex}`);
    });

    let insertCount = 0;
    mockDb.runAsync.mockImplementation(async (sql: string) => {
      if (sql.startsWith('INSERT INTO transactions')) {
        insertCount += 1;
        if (insertCount === 1) {
          await firstInsertGate;
        }
      }
      return {};
    });

    const firstWrite = insertTransaction({
      accountId: 'acc-hdfc',
      amount: 100,
      type: 'expense',
      merchant: 'First',
      category: 'Food',
      date: '2026-11-27',
      isRecurring: false,
      note: '',
    });

    const secondWrite = insertTransaction({
      accountId: 'acc-hdfc',
      amount: 200,
      type: 'expense',
      merchant: 'Second',
      category: 'Food',
      date: '2026-11-27',
      isRecurring: false,
      note: '',
    });

    try {
      await firstStartedPromise;
      expect(events).toEqual(['start-1']);
    } finally {
      releaseFirstInsert();
    }

    await Promise.all([firstWrite, secondWrite]);

    expect(events).toEqual(['start-1', 'end-1', 'start-2', 'end-2']);
  });

  it('reverts old accounts and applies new balances atomically when updating a transfer destination and amount', async () => {
    mockDb.getFirstAsync.mockResolvedValueOnce({
      id: 'tx-1',
      account_id: 'acc-sbi',
      to_account_id: 'acc-hdfc',
      amount: 1500,
      type: 'transfer',
      merchant: 'Self transfer',
      category: 'Transfer',
      date: '2026-11-27',
      is_recurring: 0,
      note: '',
    });
    (getAccountById as jest.Mock).mockResolvedValue({
      id: 'acc-icici',
      name: 'ICICI Savings',
      type: 'savings',
      balance: 2000,
    });

    await updateTransaction('tx-1', {
      toAccountId: 'acc-icici',
      amount: 2500,
    });

    expect(mockDb.runAsync).toHaveBeenCalledWith(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [1500, expect.any(String), 'acc-sbi']
    );
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [-1500, expect.any(String), 'acc-hdfc']
    );
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [-2500, expect.any(String), 'acc-sbi']
    );
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [2500, expect.any(String), 'acc-icici']
    );
  });

  it('matches manual transfer rows by direction and preserves custom transfer labels when merging SMS', async () => {
    mockDb.getAllAsync.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('PRAGMA table_info')) return [{ name: 'created_at' }];
      if (
        sql.includes('t.to_account_id = ?') &&
        Array.isArray(params) &&
        params[5] === 'acc-hdfc' &&
        params[6] === 'income'
      ) {
        return [
          {
            id: 'tx-manual-transfer',
            account_id: 'acc-debt',
            to_account_id: 'acc-hdfc',
            amount: 2000,
            type: 'transfer',
            merchant: 'Borrowed funds transfer',
            category: 'Transfer',
            date: '2026-11-27',
            is_recurring: 0,
            note: 'Debt to HDFC',
            source: 'MANUAL',
            status: 'PENDING_MATCH',
          },
        ];
      }
      return [];
    });

    const match = await findManualMatch(
      'acc-hdfc',
      2000,
      'income',
      new Date('2026-11-27T12:00:00.000Z').getTime(),
      24
    );
    expect(match?.id).toBe('tx-manual-transfer');
    expect(match?.type).toBe('transfer');

    // Merge incoming CREDIT SMS onto that manual transfer
    mockDb.getFirstAsync.mockResolvedValueOnce({
      id: 'tx-manual-transfer',
      account_id: 'acc-debt',
      to_account_id: 'acc-hdfc',
      amount: 2000,
      type: 'transfer',
      merchant: 'Borrowed funds transfer',
      category: 'Transfer',
      date: '2026-11-27',
      is_recurring: 0,
      note: 'Debt to HDFC',
      source: 'MANUAL',
      status: 'PENDING_MATCH',
      created_at: '2026-11-27T08:00:00.000Z',
    });

    await mergeManualWithSmsTransaction('tx-manual-transfer', {
      smsId: 'sms-credit-1',
      parsedTxId: 'parsed-credit-1',
      merchant: 'IMPS Credit',
      date: '2026-11-27T12:00:00.000Z',
    });

    expect(mockDb.runAsync).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE parsed_transactions SET transaction_id = ?'),
      ['tx-manual-transfer', 'parsed-credit-1']
    );
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      `UPDATE transactions SET source = 'SMS', status = 'VERIFIED', sms_id = COALESCE(sms_id, ?), parsed_tx_id = COALESCE(parsed_tx_id, ?), date = ? WHERE id = ?`,
      ['sms-credit-1', 'parsed-credit-1', '2026-11-27T12:00:00.000Z', 'tx-manual-transfer']
    );
  });

  it('keeps a manual date when a matched bank alert arrives on the next local day', async () => {
    mockDb.getFirstAsync.mockResolvedValueOnce({
      id: 'tx-26',
      account_id: 'account',
      amount: 150,
      type: 'expense',
      merchant: 'Store',
      category: 'Groceries',
      date: '2026-12-26',
      created_at: new Date(2026, 11, 26, 23, 59).toISOString(),
    });
    await mergeManualWithSmsTransaction('tx-26', {
      smsId: 'alert',
      parsedTxId: 'parsed',
      date: new Date(2026, 11, 27, 0, 1).toISOString(),
    });
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE transactions SET'),
      ['alert', 'parsed', 'tx-26']
    );
    expect(mockDb.execAsync).not.toHaveBeenCalledWith(
      expect.stringMatching(/UPDATE transactions\s+SET date =/)
    );
  });

  it('normalizes legacy category aliases and enforces Transfer category on insert', async () => {
    (getAccountById as jest.Mock).mockImplementation(async (id: string) => ({
      id,
      name: id,
      type: 'savings',
      balance: 5000,
    }));

    const expense = await insertTransaction({
      accountId: 'acc-1',
      amount: 300,
      type: 'expense',
      merchant: 'Cafe',
      category: 'Dining',
      date: '2026-12-28',
      isRecurring: false,
      note: '',
    });
    expect(expense.category).toBe('Food & Dining');

    const transfer = await insertTransaction({
      accountId: 'acc-1',
      toAccountId: 'acc-2',
      amount: 1000,
      type: 'transfer',
      merchant: 'Loan disbursement',
      category: 'Salary',
      date: '2026-12-28',
      isRecurring: false,
      note: '',
    });
    expect(transfer.category).toBe('Transfer');
  });

  it('inserts batches atomically and rejects invalid rows before applying any account deltas', async () => {
    (getAccountById as jest.Mock).mockResolvedValue({
      id: 'acc-1',
      name: 'HDFC',
      type: 'savings',
      balance: 5000,
    });

    const created = await insertTransactionsBatch([
      {
        accountId: 'acc-1',
        amount: 200,
        type: 'expense',
        merchant: 'Swiggy',
        category: 'Dining',
        date: '2026-12-28',
        isRecurring: false,
        note: '',
      },
      {
        accountId: 'acc-1',
        amount: 1000,
        type: 'income',
        merchant: 'Refund',
        category: 'Refunds',
        date: '2026-12-28',
        isRecurring: false,
        note: '',
      },
    ]);

    expect(created).toHaveLength(2);
    expect(mockDb.withTransactionAsync).toHaveBeenCalledTimes(1);
    expect(mockDb.runAsync).toHaveBeenCalledWith(
      'UPDATE accounts SET balance = ROUND(COALESCE(balance, 0) + ?, 2), updated_at = ? WHERE id = ?',
      [800, expect.any(String), 'acc-1']
    );

    mockDb.runAsync.mockClear();
    mockDb.withTransactionAsync.mockClear();

    await expect(
      insertTransactionsBatch([
        {
          accountId: 'acc-1',
          amount: 100,
          type: 'expense',
          merchant: 'Valid',
          category: 'Food',
          date: '2026-12-28',
          isRecurring: false,
          note: '',
        },
        {
          accountId: 'acc-1',
          amount: -50,
          type: 'expense',
          merchant: 'Invalid',
          category: 'Food',
          date: '2026-12-28',
          isRecurring: false,
          note: '',
        },
      ])
    ).rejects.toThrow();

    expect(mockDb.runAsync).not.toHaveBeenCalledWith(
      expect.stringContaining('UPDATE accounts'),
      expect.anything()
    );
  });
});
