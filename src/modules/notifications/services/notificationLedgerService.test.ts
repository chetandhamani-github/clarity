import { DeviceEventEmitter } from 'react-native';
import { SmsDao } from '@/modules/sms/storage/smsDao';
import type { ParsedTransaction } from '@/modules/sms/types';
import { LINKED_SMS_BALANCE_SNAPSHOT_SQL } from '@/services/database/reconciliation-service';
import { getAllAccounts as readAccounts } from '@/services/database/account-dao';
import type { Account } from '@/types';
import {
  NotificationLedgerService,
  resolveTargetAccountPreview,
} from './notificationLedgerService';

jest.mock('@/modules/sms/storage/smsDao', () => ({
  SmsDao: {
    getParsedTransactionById: jest.fn().mockResolvedValue(null),
    enrichParsedTransaction: jest.fn().mockResolvedValue(undefined),
    markParsedTransactionAsDuplicate: jest.fn().mockResolvedValue(undefined),
    getUnlinkedParsedTransactions: jest.fn().mockResolvedValue([]),
    reassignParsedTransactionLink: jest.fn().mockResolvedValue(undefined),
    linkClarityTransaction: jest.fn().mockResolvedValue(undefined),
    getTransactionsForRecurringAnalysis: jest.fn().mockResolvedValue([]),
  },
}));

jest.mock('@/modules/bills/database/bills.repository', () => ({
  BillsRepository: {
    deduplicateExistingBills: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/services/database', () => ({
  getDatabase: jest.fn().mockReturnValue({
    getAllAsync: jest.fn().mockResolvedValue([]),
    getFirstAsync: jest.fn().mockResolvedValue(null),
    runAsync: jest.fn().mockResolvedValue(undefined),
  }),
}));

jest.mock('@/services/database/account-dao', () => ({
  getAllAccounts: jest.fn(),
  insertAccount: jest.fn().mockResolvedValue({
    id: 'acc-created',
    name: 'HDFC Bank (..1234)',
    type: 'savings',
    balance: 0,
    institution: 'HDFC Bank',
    lastFour: '1234',
    createdAt: '2026-11-27T00:00:00.000Z',
  }),
  updateAccount: jest.fn().mockResolvedValue(undefined),
  updateAccountBalance: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/services/database/transaction-dao', () => ({
  insertTransaction: jest.fn().mockResolvedValue({ id: 'clarity-tx-1' }),
  findManualMatch: jest.fn().mockResolvedValue(null),
  mergeManualWithSmsTransaction: jest.fn().mockResolvedValue(undefined),
}));

const makeAccount = (overrides: Partial<Account> = {}): Account => ({
  id: 'acc-1',
  name: 'Account',
  type: 'savings',
  balance: 10000,
  institution: 'State Bank of India',
  lastFour: '1234',
  createdAt: '2026-11-01T00:00:00.000Z',
  ...overrides,
});

const makeParsedTx = (overrides: Partial<ParsedTransaction> = {}): ParsedTransaction => ({
  id: 'parsed-1',
  smsId: 'notif-1',
  amount: 500,
  type: 'DEBIT',
  merchant: 'Swiggy',
  category: 'Food & Dining',
  bank: 'HDFC Bank',
  accountMask: '1234',
  timestamp: 1732000000000,
  confidence: 0.95,
  isDuplicate: false,
  createdAt: '2026-11-27T00:00:00.000Z',
  ...overrides,
});

describe('NotificationLedgerService & resolveTargetAccountPreview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('prompts only for a referenced, clear payment with a unique exact account match', async () => {
    const payment = makeParsedTx({ referenceNumber: '412345678901' });
    const account = makeAccount({ institution: payment.bank });
    jest.mocked(readAccounts).mockResolvedValueOnce([account]);
    const uncertain: Partial<ParsedTransaction>[] = [
      { confidence: 0.85 },
      { referenceNumber: undefined },
      { amount: 0 },
      { merchant: 'Check' },
      { merchant: '' },
      { merchant: '9876543210@okicici' },
      { accountMask: 'XXXX' },
      { accountMask: '5678' },
      { bank: 'Bank / UPI' },
      { isDuplicate: true },
      { transactionId: 'already-saved' },
    ];
    const result = await NotificationLedgerService.getAutomaticPromptTransactions([
      payment,
      ...uncertain.map((fields, i) => ({ ...payment, id: String(i), ...fields })),
    ]);
    expect(result).toEqual([payment]);
    expect(readAccounts).toHaveBeenCalledTimes(1);

    jest.mocked(readAccounts).mockResolvedValueOnce([account, { ...account, id: 'second' }]);
    await expect(NotificationLedgerService.getAutomaticPromptTransactions([payment])).resolves.toEqual([]);
  });

  it('never matches an account from a different bank by lastFour digits alone', () => {
    const accounts = [
      makeAccount({ id: 'acc-sbi', name: 'SBI Savings', institution: 'State Bank of India', lastFour: '1234' }),
    ];
    const hdfcTx = makeParsedTx({ bank: 'HDFC Bank', accountMask: '1234' });

    const resolution = resolveTargetAccountPreview(hdfcTx, accounts);
    expect(resolution.account).toBeNull();
    expect(resolution.reason).toBe('will_create');
    expect(resolution.willCreateAccountName).toBe('HDFC Bank (..1234)');
  });

  it('matches current, checking, and wallet accounts as well as savings accounts', () => {
    const accounts = [
      makeAccount({
        id: 'acc-current',
        name: 'Business Current',
        type: 'current',
        institution: 'HDFC Bank',
        lastFour: '7788',
      }),
    ];

    const resolution = resolveTargetAccountPreview(
      makeParsedTx({ bank: 'HDFC Bank', accountMask: '7788' }),
      accounts
    );
    expect(resolution.account?.id).toBe('acc-current');
    expect(resolution.reason).toBe('exact_bank_and_mask');
  });

  it('matches expanded bank aliases such as BOI, AU Bank, SCB, and Citibank', () => {
    const accounts = [
      makeAccount({ id: 'acc-boi', name: 'BOI Salary', institution: 'BOI', lastFour: '4321' }),
      makeAccount({ id: 'acc-au', name: 'AU Bank', institution: 'AU Bank', lastFour: '8899' }),
    ];

    expect(
      resolveTargetAccountPreview(makeParsedTx({ bank: 'Bank of India', accountMask: '4321' }), accounts)
        .account?.id
    ).toBe('acc-boi');

    expect(
      resolveTargetAccountPreview(
        makeParsedTx({ bank: 'AU Small Finance Bank', accountMask: '8899' }),
        accounts
      ).account?.id
    ).toBe('acc-au');
  });

  it('routes unresolved UPI alerts to primary liquid account (including current/wallet) without creating a duplicate', () => {
    const accounts = [
      makeAccount({ id: 'acc-savings', name: 'Old Savings', type: 'savings', isPrimary: false }),
      makeAccount({
        id: 'acc-primary-current',
        name: 'Main Current',
        type: 'current',
        institution: 'ICICI Bank',
        lastFour: '5555',
        isPrimary: true,
      }),
    ];

    const upiTx = makeParsedTx({ bank: 'Bank / UPI', accountMask: 'XXXX' });
    const resolution = resolveTargetAccountPreview(upiTx, accounts);
    expect(resolution.account?.id).toBe('acc-primary-current');
    expect(resolution.reason).toBe('primary_fallback');
    expect(resolution.requiresSelection).toBe(true);
    expect(resolveTargetAccountPreview(upiTx, accounts, 'acc-savings').requiresSelection).toBeFalsy();
  });

  it('honors manual accountOverrides during import without auto-creating an account', async () => {
    const accounts = [
      makeAccount({ id: 'acc-sbi', name: 'SBI Savings', institution: 'State Bank of India', lastFour: '9999' }),
    ];
    const { getAllAccounts, insertAccount } = require('@/services/database/account-dao');
    const { insertTransaction } = require('@/services/database/transaction-dao');
    getAllAccounts.mockResolvedValue(accounts);

    const tx = makeParsedTx({ id: 'tx-override-1', bank: 'HDFC Bank', accountMask: '1234' });
    await NotificationLedgerService.importParsedTransactions([tx], {
      accountOverrides: { 'tx-override-1': 'acc-sbi' },
    });

    expect(insertAccount).not.toHaveBeenCalled();
    expect(insertTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-sbi',
        amount: 500,
      }),
      expect.any(Object)
    );
  });

  it('does not pull another bank balance snapshot in reconcileAvailableBalances when lastFour matches', async () => {
    const { getAllAccounts, updateAccountBalance } = require('@/services/database/account-dao');
    const { getDatabase } = require('@/services/database');
    getAllAccounts.mockResolvedValue([
      makeAccount({
        id: 'acc-sbi',
        name: 'SBI Savings',
        institution: 'State Bank of India',
        lastFour: '1234',
      }),
    ]);

    const db = getDatabase();
    db.getFirstAsync.mockResolvedValueOnce(null);
    db.getAllAsync.mockResolvedValueOnce([
      {
        available_balance: 99000,
        transaction_date: '2026-11-26T10:00:00.000Z',
        transaction_id: 'tx-hdfc',
        bank: 'HDFC Bank',
        account_mask: '1234',
      },
    ]);

    await NotificationLedgerService.reconcileAvailableBalances();
    expect(updateAccountBalance).not.toHaveBeenCalled();
  });

  it('enriches sparse UPI transaction and reassigns Clarity transaction when richer bank notification arrives', async () => {
    const { getAllAccounts, updateAccountBalance } = require('@/services/database/account-dao');
    const { getDatabase } = require('@/services/database');

    getAllAccounts.mockResolvedValue([
      makeAccount({
        id: 'acc-primary',
        name: 'Primary Bank Account',
        institution: 'Bank / UPI',
        lastFour: '',
        balance: 5000,
      }),
      makeAccount({
        id: 'acc-hdfc',
        name: 'HDFC Savings',
        institution: 'HDFC Bank',
        lastFour: '1234',
        balance: 10000,
      }),
    ]);

    const original: ParsedTransaction = makeParsedTx({
      id: 'parsed-gpay',
      bank: 'Bank / UPI',
      accountMask: 'XXXX',
      transactionId: 'clarity-tx-gpay',
    });
    (SmsDao.getParsedTransactionById as jest.Mock).mockResolvedValueOnce(original);

    const db = getDatabase();
    db.getFirstAsync.mockResolvedValueOnce({
      account_id: 'acc-primary',
      amount: 500,
      type: 'expense',
    });

    const enriched = await NotificationLedgerService.enrichDuplicateTransaction({
      ...original,
      id: 'parsed-hdfc-dup',
      bank: 'HDFC Bank',
      accountMask: '1234',
      availableBalance: 9500,
      isDuplicate: true,
      duplicateOf: 'parsed-gpay',
    });

    expect(enriched).toBe(true);
    expect(updateAccountBalance).toHaveBeenCalledWith('acc-primary', 5500);
    expect(updateAccountBalance).toHaveBeenCalledWith('acc-hdfc', 9500);
    expect(db.runAsync).toHaveBeenCalledWith(
      'UPDATE transactions SET account_id = ? WHERE id = ?',
      ['acc-hdfc', 'clarity-tx-gpay']
    );
  });

  it('routes debit card transactions to savings accounts and credit card transactions only to credit accounts', () => {
    const accounts = [
      makeAccount({
        id: 'acc-hdfc-savings',
        name: 'HDFC Savings',
        type: 'savings',
        institution: 'HDFC Bank',
        lastFour: '4455',
      }),
      makeAccount({
        id: 'acc-hdfc-cc',
        name: 'HDFC Regalia',
        type: 'credit',
        institution: 'HDFC Bank',
        lastFour: '8899',
      }),
    ];

    const debitCardTx = makeParsedTx({
      bank: 'HDFC Bank',
      accountMask: '4455',
      rawBody: 'Rs.1,200.00 spent on HDFC Bank Debit Card ending 4455 at Swiggy',
    });
    expect(resolveTargetAccountPreview(debitCardTx, accounts).account?.id).toBe(
      'acc-hdfc-savings'
    );

    const creditCardTx = makeParsedTx({
      bank: 'HDFC Bank',
      accountMask: '8899',
      rawBody:
        'Rs.2,500.00 spent on HDFC Bank Credit Card ending 8899 at Amazon. Avl Lmt Rs.80,000',
    });
    expect(resolveTargetAccountPreview(creditCardTx, accounts).account?.id).toBe('acc-hdfc-cc');
  });

  it('does not hijack Primary Bank Account on generic maskless UPI alerts', async () => {
    const { getAllAccounts, updateAccount } = require('@/services/database/account-dao');
    const { insertTransaction } = require('@/services/database/transaction-dao');
    getAllAccounts.mockResolvedValue([
      makeAccount({
        id: 'acc-starter',
        name: 'Primary Bank Account',
        institution: 'Bank / UPI',
        lastFour: '',
        balance: 0,
      }),
    ]);

    const genericUpiTx = makeParsedTx({
      id: 'parsed-generic-upi',
      amount: 300,
      bank: 'Bank / UPI',
      accountMask: 'XXXX',
      rawBody: 'You paid ₹300 to Chai Point',
    });

    await NotificationLedgerService.importParsedTransactions([genericUpiTx]);
    expect(updateAccount).not.toHaveBeenCalled();
    expect(insertTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-starter',
        amount: 300,
      }),
      expect.any(Object)
    );
  });

  it('never merges or deletes unrelated cross-account transactions without explicit self-transfer intent', async () => {
    const { getAllAccounts } = require('@/services/database/account-dao');
    const { getDatabase } = require('@/services/database');
    const db = getDatabase();
    getAllAccounts.mockResolvedValue([
      makeAccount({ id: 'acc-hdfc', name: 'HDFC Bank', institution: 'HDFC Bank', lastFour: '1111' }),
      makeAccount({ id: 'acc-sbi', name: 'SBI Bank', institution: 'SBI Bank', lastFour: '2222' }),
    ]);

    // Counterpart exists for exact same amount within 15 minutes, but it is an unrelated merchant credit
    db.getFirstAsync.mockResolvedValueOnce({
      id: 'tx-unrelated-income',
      account_id: 'acc-sbi',
      note: 'Auto-tracked (SBI Bank)',
      merchant: 'Rahul Friend',
    });

    await NotificationLedgerService.importParsedTransactions([
      makeParsedTx({
        id: 'parsed-zomato',
        amount: 500,
        type: 'DEBIT',
        merchant: 'Zomato',
        bank: 'HDFC Bank',
        accountMask: '1111',
        rawBody: 'Rs.500 spent on HDFC Card xx1111 at Zomato',
      }),
    ]);

    expect(db.runAsync).not.toHaveBeenCalledWith(
      'DELETE FROM transactions WHERE id = ?',
      expect.anything()
    );
  });

  it('scopes SMS balance reconciliation to accounts with snapshots and leaves debt-credited bank balances intact', async () => {
    const { getAllAccounts, updateAccountBalance } = require('@/services/database/account-dao');
    const { getDatabase } = require('@/services/database');
    const db = getDatabase();

    getAllAccounts.mockResolvedValue([
      makeAccount({
        id: 'acc-hdfc',
        name: 'HDFC Savings',
        institution: 'HDFC Bank',
        lastFour: '1111',
        balance: 12000,
      }),
      makeAccount({
        id: 'acc-sbi',
        name: 'SBI Savings',
        institution: 'State Bank of India',
        lastFour: '2222',
        balance: 8000,
      }),
      makeAccount({
        id: 'acc-debt',
        name: 'Personal Loan',
        type: 'loan',
        institution: 'Loan',
        lastFour: '',
        balance: -2000,
      }),
    ]);

    // Older snapshot in DB for acc-hdfc would have wiped its manual +2000 debt transfer if unscoped
    db.getFirstAsync.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql === LINKED_SMS_BALANCE_SNAPSHOT_SQL && Array.isArray(params) && params[0] === 'acc-sbi') {
        return {
          available_balance: 8500,
          transaction_date: '2026-11-27T10:00:00.000Z',
          transaction_id: 'clarity-tx-sbi',
        };
      }
      return null;
    });

    await NotificationLedgerService.importParsedTransactions([
      makeParsedTx({
        id: 'parsed-sbi-credit',
        smsId: 'notif-sbi-credit',
        amount: 500,
        type: 'CREDIT',
        merchant: 'Interest',
        bank: 'State Bank of India',
        accountMask: '2222',
        availableBalance: 8500,
        rawBody: 'Rs.500 credited to SBI a/c xx2222. Avl Bal Rs.8500',
      }),
    ]);

    expect(updateAccountBalance).toHaveBeenCalledWith('acc-sbi', 8500);
    expect(updateAccountBalance).not.toHaveBeenCalledWith('acc-hdfc', expect.anything());
  });

  it('reconciles paired transfer destination account using its CREDIT snapshot and subsequent transfers', async () => {
    const { getAllAccounts, updateAccountBalance } = require('@/services/database/account-dao');
    const { getDatabase } = require('@/services/database');
    const emitSpy = jest.spyOn(DeviceEventEmitter, 'emit');
    const db = getDatabase();

    getAllAccounts.mockResolvedValue([
      makeAccount({
        id: 'acc-hdfc',
        name: 'HDFC Savings',
        institution: 'HDFC Bank',
        lastFour: '1234',
        balance: 12000,
      }),
    ]);

    db.getFirstAsync.mockResolvedValueOnce({
      available_balance: 12000,
      transaction_date: '2026-11-27T10:00:00.000Z',
      transaction_id: 'tx-paired-transfer',
    });
    db.getAllAsync.mockResolvedValueOnce([
      {
        id: 'tx-post-transfer',
        amount: 1000,
        type: 'transfer',
        account_id: 'acc-debt',
        to_account_id: 'acc-hdfc',
        date: '2026-11-27T12:00:00.000Z',
        created_at: '2026-11-27T12:00:00.000Z',
      },
    ]);

    await NotificationLedgerService.reconcileAvailableBalances(['acc-hdfc']);

    expect(db.getFirstAsync).toHaveBeenCalledWith(LINKED_SMS_BALANCE_SNAPSHOT_SQL, [
      'acc-hdfc',
      'acc-hdfc',
    ]);
    expect(updateAccountBalance).toHaveBeenCalledWith('acc-hdfc', 13000);
    expect(emitSpy).toHaveBeenCalledWith('transactionsUpdated');
  });

  it('reassigns to_account_id without overwriting source account when enriching a duplicate CREDIT transfer leg', async () => {
    const { getAllAccounts, updateAccountBalance } = require('@/services/database/account-dao');
    const { getDatabase } = require('@/services/database');
    const db = getDatabase();

    getAllAccounts.mockResolvedValue([
      makeAccount({
        id: 'acc-primary',
        name: 'Primary Bank Account',
        institution: 'Bank / UPI',
        lastFour: '',
        balance: 5000,
      }),
      makeAccount({
        id: 'acc-hdfc',
        name: 'HDFC Savings',
        institution: 'HDFC Bank',
        lastFour: '1234',
        balance: 10000,
      }),
    ]);

    const originalCreditLeg: ParsedTransaction = makeParsedTx({
      id: 'parsed-credit-sparse',
      type: 'CREDIT',
      amount: 2000,
      bank: 'Bank / UPI',
      accountMask: 'XXXX',
      transactionId: 'clarity-tx-transfer',
    });
    (SmsDao.getParsedTransactionById as jest.Mock).mockResolvedValueOnce(originalCreditLeg);

    db.getFirstAsync.mockResolvedValueOnce({
      account_id: 'acc-sbi',
      to_account_id: 'acc-primary',
      amount: 2000,
      type: 'transfer',
    });

    const enriched = await NotificationLedgerService.enrichDuplicateTransaction({
      ...originalCreditLeg,
      id: 'parsed-credit-rich',
      bank: 'HDFC Bank',
      accountMask: '1234',
      availableBalance: 12000,
      isDuplicate: true,
      duplicateOf: 'parsed-credit-sparse',
    });

    expect(enriched).toBe(true);
    expect(updateAccountBalance).toHaveBeenCalledWith('acc-primary', 3000);
    expect(updateAccountBalance).toHaveBeenCalledWith('acc-hdfc', 12000);
    expect(db.runAsync).toHaveBeenCalledWith(
      'UPDATE transactions SET to_account_id = ? WHERE id = ?',
      ['acc-hdfc', 'clarity-tx-transfer']
    );
  });

  it('upgrades a weak VPA/phone merchant label on primary row when a human merchant duplicate arrives', async () => {
    const { getAllAccounts } = require('@/services/database/account-dao');
    getAllAccounts.mockResolvedValue([makeAccount({ id: 'acc-1', institution: 'HDFC Bank', lastFour: '1234' })]);

    const weakOriginal: ParsedTransaction = makeParsedTx({
      id: 'parsed-vpa',
      merchant: '9876543210@okicici',
      bank: 'HDFC Bank',
      accountMask: '1234',
    });
    (SmsDao.getParsedTransactionById as jest.Mock).mockResolvedValueOnce(weakOriginal);

    const enriched = await NotificationLedgerService.enrichDuplicateTransaction({
      ...weakOriginal,
      id: 'parsed-gpay',
      merchant: 'Rahul Sharma',
      isDuplicate: true,
      duplicateOf: 'parsed-vpa',
    });

    expect(enriched).toBe(true);
    expect(SmsDao.enrichParsedTransaction).toHaveBeenCalledWith('parsed-vpa', {
      merchant: 'Rahul Sharma',
    });
  });

  it('collapses unlinked duplicate pairs, marks secondary rows in SQLite, and enriches primary', async () => {
    const { getAllAccounts } = require('@/services/database/account-dao');
    getAllAccounts.mockResolvedValue([makeAccount({ id: 'acc-1', institution: 'HDFC Bank', lastFour: '1234' })]);

    const gpayTx: ParsedTransaction = makeParsedTx({
      id: 'parsed-gpay',
      smsId: 'com.google.android.apps.nbu.paisa.user|notif-1',
      merchant: 'Rahul Sharma',
      bank: 'Bank / UPI',
      accountMask: 'XXXX',
      amount: 450,
      timestamp: 1732000000000,
    });
    const bankSmsTx: ParsedTransaction = makeParsedTx({
      id: 'parsed-hdfc',
      smsId: 'com.google.android.apps.messaging|notif-2',
      merchant: '9876543210@okicici',
      bank: 'HDFC Bank',
      accountMask: '1234',
      amount: 450,
      timestamp: 1732000030000,
    });

    (SmsDao.getParsedTransactionById as jest.Mock).mockResolvedValueOnce(gpayTx);
    (SmsDao.getUnlinkedParsedTransactions as jest.Mock).mockResolvedValueOnce([gpayTx]);

    const collapsed = await NotificationLedgerService.collapseUnlinkedDuplicates([gpayTx, bankSmsTx]);

    expect(SmsDao.markParsedTransactionAsDuplicate).toHaveBeenCalledWith('parsed-hdfc', 'parsed-gpay');
    expect(SmsDao.enrichParsedTransaction).toHaveBeenCalledWith('parsed-gpay', {
      bank: 'HDFC Bank',
      accountMask: '1234',
    });
    expect(collapsed).toEqual([gpayTx]);
  });

  it('skips importParsedTransactions if fresh DB state shows row was already linked or marked duplicate', async () => {
    const { getAllAccounts } = require('@/services/database/account-dao');
    const { insertTransaction } = require('@/services/database/transaction-dao');
    getAllAccounts.mockResolvedValue([makeAccount({ id: 'acc-1', institution: 'HDFC Bank', lastFour: '1234' })]);
    const tx = makeParsedTx({ id: 'parsed-race' });

    (SmsDao.getParsedTransactionById as jest.Mock).mockResolvedValueOnce({
      ...tx,
      isDuplicate: true,
      duplicateOf: 'parsed-primary',
    });

    await NotificationLedgerService.importParsedTransactions([tx]);
    expect(insertTransaction).not.toHaveBeenCalled();

    (SmsDao.getParsedTransactionById as jest.Mock).mockResolvedValueOnce({
      ...tx,
      transactionId: 'clarity-tx-existing',
    });

    await NotificationLedgerService.importParsedTransactions([tx]);
    expect(insertTransaction).not.toHaveBeenCalled();
  });

  it('does not use an unrelated manual purchase or a Check description', async () => {
    const { getAllAccounts } = jest.requireMock<typeof import('@/services/database/account-dao')>('@/services/database/account-dao');
    const { findManualMatch, insertTransaction, mergeManualWithSmsTransaction } = jest.requireMock<typeof import('@/services/database/transaction-dao')>('@/services/database/transaction-dao');
    jest.mocked(getAllAccounts).mockResolvedValue([makeAccount({ institution: 'HDFC Bank' })]);
    jest.mocked(findManualMatch).mockResolvedValueOnce({
      id: 'manual', type: 'expense', amount: 500, accountId: 'acc-1', accountName: 'HDFC',
      merchant: 'Zomato', category: 'Dining', date: '2026-12-28', note: '', isRecurring: false,
    });
    await NotificationLedgerService.importParsedTransactions([makeParsedTx()]);
    expect(mergeManualWithSmsTransaction).not.toHaveBeenCalled();
    expect(insertTransaction).toHaveBeenCalledWith(expect.objectContaining({ merchant: 'Swiggy' }), expect.anything());

    await NotificationLedgerService.importParsedTransactions([makeParsedTx({ merchant: 'Check' })]);
    expect(insertTransaction).toHaveBeenCalledWith(expect.objectContaining({ merchant: 'Food & Dining' }), expect.anything());
  });
});

