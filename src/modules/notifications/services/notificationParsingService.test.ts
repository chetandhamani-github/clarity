import type { ParsedTransaction } from '@/modules/sms/types';
import { NotificationParsingService, buildNotificationBody } from './notificationParsingService';
import { NotificationBillExtractor } from './notificationBillExtractor';
import { DuplicateDetectionEngine } from '@/modules/sms/duplicate/duplicateDetectionEngine';
import { SmsDao } from '@/modules/sms/storage/smsDao';
import { BillService } from '@/modules/bills/services/BillService';
import { BillAlertEngine } from '@/services/notifications/bill-alert-engine';
import { NotificationLedgerService } from './notificationLedgerService';
import type { RawNotificationPayload } from '../types';

jest.mock('./notificationBillExtractor', () => ({
  NotificationBillExtractor: {
    extractBill: jest.fn(),
  },
}));

jest.mock('./notificationLedgerService', () => ({
  NotificationLedgerService: {
    importParsedTransactions: jest.fn(),
    enrichDuplicateTransaction: jest.fn().mockResolvedValue(false),
  },
}));

jest.mock('@/modules/sms/storage/smsDao', () => ({
  SmsDao: {
    getExistingSmsIds: jest.fn().mockResolvedValue(new Set()),
    saveSmsBatch: jest.fn().mockResolvedValue(undefined),
    saveNotification: jest.fn(),
    findPotentialDuplicates: jest.fn(),
  },
}));

const mockSyncPending = jest.fn().mockResolvedValue([]);
jest.mock('@/store/useSmsStore', () => ({
  useSmsStore: {
    getState: () => ({
      syncPendingTransactions: mockSyncPending,
      refreshReviewQueueCount: jest.fn().mockResolvedValue(undefined),
    }),
  },
}));

jest.mock('@/modules/bills/services/BillService', () => ({
  BillService: {
    mergeOrInsertExternalBill: jest.fn(),
  },
}));

jest.mock('@/services/notifications/bill-alert-engine', () => ({
  BillAlertEngine: {
    scheduleNativeBillReminder: jest.fn().mockResolvedValue(undefined),
    snoozeNativeBillReminder: jest.fn().mockResolvedValue(new Date()),
  },
}));

jest.mock('@/services/database/bill-dao', () => ({
  mergeOrInsertSmsBill: jest.fn().mockResolvedValue(undefined),
}));

describe('NotificationParsingService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    DuplicateDetectionEngine.clearCache();
    jest.mocked(NotificationBillExtractor.extractBill).mockReturnValue(null);
    const saved: ParsedTransaction[] = [];
    jest.mocked(SmsDao.saveNotification).mockImplementation(async (_, result) => {
      if ('isDuplicate' in result && !result.isDuplicate) saved.push(result);
      return true;
    });
    jest.mocked(SmsDao.findPotentialDuplicates).mockImplementation(async () => saved);
  });

  const sampleTransactionNotification: RawNotificationPayload = {
    id: 'notif_gpay_1001',
    packageName: 'com.google.android.apps.nbu.paisa.user',
    appName: 'Google Pay',
    title: 'Paid ₹450 to Chai Point',
    text: 'Completed using HDFC Bank A/c XX1234. UPI Ref 412345678901',
    postTime: 1732000000000,
  };

  const sampleBillNotification: RawNotificationPayload = {
    id: 'notif_cred_2001',
    packageName: 'com.dreamplug.androidapp',
    appName: 'CRED',
    title: 'Bill Due: Electricity Bill of ₹1,420',
    text: 'Your Adani Electricity bill is due on 2026-11-28. Pay before due date.',
    postTime: 1732000000000,
  };

  it('ignores empty notification bodies', async () => {
    const result = await NotificationParsingService.processNotification({
      id: 'empty_1',
      packageName: 'com.phonepe.app',
      appName: 'PhonePe',
      title: '',
      text: '',
      postTime: 1732000000000,
    });

    expect(result.type).toBe('IGNORED');
    expect((result as { reason: string }).reason).toBe('EMPTY_NOTIFICATION_BODY');
  });

  it('correctly processes and schedules a detected bill notification', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue({
      billerName: 'Adani Electricity',
      billerCategory: 'electricity',
      amountDue: 1420,
      dueDate: '2026-11-28',
      accountReference: '102938475',
      frequency: 'monthly',
      isRecurring: true,
    });

    (BillService.mergeOrInsertExternalBill as jest.Mock).mockResolvedValue({
      bill: {
        id: 'bill_123',
        title: 'Adani Electricity',
        category: 'electricity',
        amount: 1420,
        dueDate: '2026-11-28',
        status: 'upcoming',
        reminderDays: 3,
      },
      isNew: true,
    });

    const result = await NotificationParsingService.processNotification(sampleBillNotification);

    expect(result.type).toBe('BILL');
    if (result.type === 'BILL') {
      expect(result.bill.billerName).toBe('Adani Electricity');
      expect(result.bill.amountDue).toBe(1420);
      expect(result.isNew).toBe(true);
    }

    expect(BillService.mergeOrInsertExternalBill).toHaveBeenCalledTimes(1);
    expect(SmsDao.saveSmsBatch).toHaveBeenCalledTimes(1);
    expect(BillAlertEngine.scheduleNativeBillReminder).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'bill_123',
        billerName: 'Adani Electricity',
        amountDue: 1420,
        dueDate: '2026-11-28',
      })
    );
  });

  it('suppresses modal prompt (isNew: false) if merged bill was already auto-marked as paid', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue({
      billerName: 'Adani Electricity',
      billerCategory: 'electricity',
      amountDue: 1420,
      dueDate: '2026-11-28',
    });

    (BillService.mergeOrInsertExternalBill as jest.Mock).mockResolvedValue({
      bill: {
        id: 'bill_paid_1',
        title: 'Adani Electricity',
        category: 'electricity',
        amount: 1420,
        dueDate: '2026-11-28',
        status: 'paid',
        reminderDays: 3,
      },
      isNew: true,
    });

    const result = await NotificationParsingService.processNotification(sampleBillNotification);

    expect(result.type).toBe('BILL');
    if (result.type === 'BILL') {
      expect(result.isNew).toBe(false);
    }
    expect(BillAlertEngine.scheduleNativeBillReminder).not.toHaveBeenCalled();
  });

  it('marks merged duplicate bill notifications with isNew false', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue({
      billerName: 'Adani Electricity',
      billerCategory: 'electricity',
      amountDue: 1420,
      dueDate: '2026-11-28',
    });

    (BillService.mergeOrInsertExternalBill as jest.Mock).mockResolvedValue({
      bill: {
        id: 'bill_123',
        title: 'Adani Electricity',
        category: 'electricity',
        amount: 1420,
        dueDate: '2026-11-28',
        status: 'upcoming',
        reminderDays: 3,
      },
      isNew: false,
    });

    const result = await NotificationParsingService.processNotification(sampleBillNotification);

    expect(result.type).toBe('BILL');
    if (result.type === 'BILL') {
      expect(result.isNew).toBe(false);
    }
    expect(SmsDao.saveSmsBatch).toHaveBeenCalledTimes(1);
  });

  it('parses, saves, and queues a non-duplicate transaction notification for user confirmation', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue(null);

    const result = await NotificationParsingService.processNotification(
      sampleTransactionNotification
    );

    expect(result.type).toBe('TRANSACTION');
    if (result.type === 'TRANSACTION') {
      expect(result.isDuplicate).toBe(false);
      expect(result.transaction.amount).toBe(450);
      expect(result.transaction.merchant).toBe('Chai Point');
      expect(result.transaction.bank).toBe('HDFC Bank');
      expect(result.transaction.accountMask).toBe('1234');
      expect(mockSyncPending).toHaveBeenCalledWith({ autoPrompt: [result.transaction.id] });
    }

    expect(SmsDao.saveSmsBatch).not.toHaveBeenCalled();
    expect(SmsDao.saveNotification).toHaveBeenCalledTimes(1);
    expect(NotificationLedgerService.importParsedTransactions).not.toHaveBeenCalled();
    expect(mockSyncPending).toHaveBeenCalledTimes(1);
  });

  it('detects cross-app duplicates and enriches original via NotificationLedgerService', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue(null);

    await NotificationParsingService.processNotification({
      id: 'notif_gpay_first',
      packageName: 'com.google.android.apps.nbu.paisa.user',
      appName: 'Google Pay',
      title: 'Chai Point',
      text: 'You paid ₹450',
      postTime: 1732000000000,
    });

    const secondResult = await NotificationParsingService.processNotification({
      id: 'notif_hdfc_second',
      packageName: 'com.snapwork.hdfc',
      appName: 'HDFC Bank',
      title: 'HDFC Bank Alert',
      text: 'Rs.450.00 debited from A/c XX1234 to chaipoint@okicici Ref 412345678901 Avl Bal Rs.12,500.00',
      postTime: 1732000005000,
    });

    expect(secondResult.type).toBe('TRANSACTION');
    if (secondResult.type === 'TRANSACTION') {
      expect(secondResult.isDuplicate).toBe(true);
    }
    expect(NotificationLedgerService.importParsedTransactions).not.toHaveBeenCalled();
    expect(NotificationLedgerService.enrichDuplicateTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        bank: 'HDFC Bank',
        accountMask: '1234',
        isDuplicate: true,
      })
    );
  });

  it('skips notifications that have already been persisted in SQLite', async () => {
    (SmsDao.getExistingSmsIds as jest.Mock).mockResolvedValueOnce(
      new Set([sampleTransactionNotification.id])
    );

    const result = await NotificationParsingService.processNotification(
      sampleTransactionNotification
    );

    expect(result).toEqual({ type: 'IGNORED', reason: 'ALREADY_PROCESSED' });
    expect(SmsDao.saveNotification).not.toHaveBeenCalled();
  });

  it('enriches counterparty title for UPI notifications where text omits merchant', () => {
    const outgoing = buildNotificationBody({
      id: 'gpay_out',
      packageName: 'com.google.android.apps.nbu.paisa.user',
      appName: 'Google Pay',
      title: 'Chai Point',
      text: 'You paid ₹180',
      postTime: 1732000000000,
    });
    expect(outgoing).toBe('You paid ₹180 to Chai Point');

    const incoming = buildNotificationBody({
      id: 'gpay_in',
      packageName: 'com.google.android.apps.nbu.paisa.user',
      appName: 'Google Pay',
      title: 'Rahul Sharma',
      text: 'Paid you ₹500',
      postTime: 1732000000000,
    });
    expect(incoming).toBe('Paid you ₹500 from Rahul Sharma');
  });

  it('ignores balance-snapshot-only notifications without dumping them into ReviewQueue', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue(null);

    const result = await NotificationParsingService.processNotification({
      id: 'notif_bal_snapshot_1',
      packageName: 'com.snapwork.hdfc',
      appName: 'HDFC Bank',
      title: 'Available Balance',
      text: 'Your HDFC Bank A/c XX1234 Avl Bal is Rs. 45,230.00',
      postTime: 1732000000000,
    });

    expect(result).toEqual({ type: 'IGNORED', reason: 'BALANCE_SNAPSHOT_ONLY' });
    expect(SmsDao.saveNotification).not.toHaveBeenCalled();
  });

  it.each([
    ['AMBIGUOUS_TYPE', '₹250 paid to Rahul. ₹250 credited from Anita'],
    ['LOW_CONFIDENCE', '₹450 debited and ₹500 credited to your account'],
    ['MISSING_AMOUNT', 'A/c XX1234 debited. Avl Bal ₹12,500.00'],
  ])('queues %s silently without importing or prompting', async (reason, text) => {
    const result = await NotificationParsingService.processNotification({
      ...sampleTransactionNotification,
      title: 'Transaction alert',
      text,
    });
    expect(result).toEqual({ type: 'IGNORED', reason: `SENT_TO_REVIEW_QUEUE: ${reason}` });
    expect(SmsDao.saveNotification).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ reason, status: 'pending' })
    );
    expect(mockSyncPending).not.toHaveBeenCalled();
    expect(NotificationLedgerService.importParsedTransactions).not.toHaveBeenCalled();
  });

  it('defers modal prompt sync during batch draining when deferPromptSync is true', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue(null);

    const result = await NotificationParsingService.processNotification(
      sampleTransactionNotification,
      { deferPromptSync: true }
    );

    expect(result.type).toBe('TRANSACTION');
    expect(SmsDao.saveNotification).toHaveBeenCalledTimes(1);
    expect(mockSyncPending).not.toHaveBeenCalled();
  });

  it('deduplicates same-bank updated alerts lacking merchant or reference number', async () => {
    (NotificationBillExtractor.extractBill as jest.Mock).mockReturnValue(null);

    const first = await NotificationParsingService.processNotification({
      id: 'notif_hdfc_update_1',
      packageName: 'com.snapwork.hdfc',
      appName: 'HDFC Bank',
      title: 'Debit Alert',
      text: 'Rs. 500.00 debited from A/c XX1234',
      postTime: 1732000000000,
    });

    const second = await NotificationParsingService.processNotification({
      id: 'notif_hdfc_update_2',
      packageName: 'com.snapwork.hdfc',
      appName: 'HDFC Bank',
      title: 'Debit Alert',
      text: 'Rs. 500.00 debited from A/c XX1234 to Swiggy',
      postTime: 1732000010000,
    });

    expect(first.type).toBe('TRANSACTION');
    if (first.type === 'TRANSACTION') {
      expect(first.isDuplicate).toBe(false);
    }
    expect(second.type).toBe('TRANSACTION');
    if (second.type === 'TRANSACTION') {
      expect(second.isDuplicate).toBe(true);
    }
    expect(NotificationLedgerService.enrichDuplicateTransaction).toHaveBeenCalledTimes(1);
  });

  it('keeps failed reads and writes retryable without caching phantom payments', async () => {
    const process = () => NotificationParsingService.processNotification(sampleTransactionNotification);
    jest.mocked(SmsDao.findPotentialDuplicates).mockRejectedValueOnce(new Error('busy'));
    await expect(process()).rejects.toThrow('busy');
    expect(SmsDao.saveNotification).not.toHaveBeenCalled();

    jest.mocked(SmsDao.saveNotification).mockRejectedValueOnce(new Error('disk full'));
    await expect(process()).rejects.toThrow('disk full');
    expect(mockSyncPending).not.toHaveBeenCalled();
    await expect(process()).resolves.toMatchObject({ type: 'TRANSACTION', isDuplicate: false });
    expect(mockSyncPending).toHaveBeenCalledTimes(1);
  });

  it('does not prompt twice when a queued delivery has already been saved', async () => {
    jest.mocked(SmsDao.saveNotification).mockResolvedValueOnce(false);
    await expect(NotificationParsingService.processNotification(sampleTransactionNotification))
      .resolves.toEqual({ type: 'IGNORED', reason: 'ALREADY_PROCESSED' });
    expect(mockSyncPending).not.toHaveBeenCalled();
  });

  it('matches persisted notifications in either order and keeps the original primary', async () => {
    const bank = {
      id: 'bank_alert',
      packageName: 'com.sbi.lotusintouch',
      appName: 'State Bank of India',
      title: 'UPI txn successful',
      text: '₹450 debited from SBI A/c XX1234 to Chai Point. Reference No. 412345678901',
      postTime: sampleTransactionNotification.postTime + 5_000,
    };
    const [first, second, third] = await Promise.all([
      NotificationParsingService.processNotification(bank),
      NotificationParsingService.processNotification({
        ...sampleTransactionNotification, text: 'UPI Ref 412345678901',
      }),
      NotificationParsingService.processNotification({ ...bank, id: 'updated' }),
    ]);
    if (first.type !== 'TRANSACTION') throw new Error('Expected bank alert');
    expect(first.isDuplicate).toBe(false);
    for (const result of [second, third]) {
      expect(result).toMatchObject({
        type: 'TRANSACTION', transaction: { isDuplicate: true, duplicateOf: first.transaction.id },
      });
    }
    expect(mockSyncPending).toHaveBeenCalledTimes(1);
  });
});
