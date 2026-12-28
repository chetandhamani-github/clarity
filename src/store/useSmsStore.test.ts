import { NativeNotificationListenerAdapter } from '@/modules/notifications/adapters/nativeNotificationListenerAdapter';
import { NotificationLedgerService } from '@/modules/notifications/services/notificationLedgerService';
import { NotificationParsingService } from '@/modules/notifications/services/notificationParsingService';
import { SmsAnalyticsService } from '@/modules/sms/services/smsAnalyticsService';
import { SmsDao } from '@/modules/sms/storage/smsDao';
import type { ParsedTransaction } from '@/modules/sms/types';
import { useNotificationStore } from './useNotificationStore';
import { useSmsStore } from './useSmsStore';

jest.mock('@/modules/notifications/services/notificationLedgerService', () => ({
  NotificationLedgerService: {
    collapseUnlinkedDuplicates: jest.fn(),
    getAutomaticPromptTransactions: jest.fn(),
    importParsedTransactions: jest.fn(),
  },
}));

jest.mock('@/modules/sms/services/smsAnalyticsService', () => ({
  SmsAnalyticsService: {
    getAnalytics: jest.fn(),
  },
}));

jest.mock('@/modules/sms/storage/smsDao', () => ({
  SmsDao: {
    getUnlinkedParsedTransactions: jest.fn(),
    markParsedTransactionsDenied: jest.fn(),
    getPendingReviewCount: jest.fn(),
  },
}));

jest.mock('@/modules/notifications/adapters/nativeNotificationListenerAdapter', () => ({
  NativeNotificationListenerAdapter: {
    hasTransactionalQueueSupport: jest.fn(),
    peekPendingNotifications: jest.fn(),
    drainPendingNotifications: jest.fn(),
    ackPendingNotifications: jest.fn(),
    checkPermission: jest.fn(),
    requestPermission: jest.fn(),
    getListenerHealth: jest.fn(),
    requestRebind: jest.fn(),
    setJsListenerReady: jest.fn(),
  },
}));

jest.mock('@/modules/notifications/services/notificationParsingService', () => ({
  NotificationParsingService: {
    processNotification: jest.fn(),
  },
}));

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
  referenceNumber: '412345678901',
  isDuplicate: false,
  createdAt: '2026-11-27T00:00:00.000Z',
  ...overrides,
});

describe('useSmsStore & useNotificationStore batch sync', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useSmsStore.setState({
      analytics: null,
      reviewQueueCount: 0,
      pendingTransactions: [],
      promptTransactions: [],
    });
    useNotificationStore.setState({
      isEnabled: true,
      parseTransactions: true,
      parseBills: true,
      enabledPackages: [
        'com.google.android.apps.nbu.paisa.user',
        'com.google.android.apps.messaging',
      ],
    });
    (SmsAnalyticsService.getAnalytics as jest.Mock).mockResolvedValue({
      totalParsed: 0,
      totalLinked: 0,
      totalReview: 0,
      totalDuplicates: 0,
      totalDenied: 0,
      totalSpent: 0,
      totalReceived: 0,
      bankBreakdown: {},
    });
    (SmsDao.getPendingReviewCount as jest.Mock).mockResolvedValue(0);
    (SmsDao.markParsedTransactionsDenied as jest.Mock).mockResolvedValue(undefined);
    (NativeNotificationListenerAdapter.getListenerHealth as jest.Mock).mockResolvedValue({
      listenerConnected: true,
      pendingCount: 0,
    });
  });

  it('refreshes the Activity badge with the pending count alone', async () => {
    jest.mocked(SmsDao.getPendingReviewCount).mockResolvedValueOnce(3);
    await useSmsStore.getState().refreshReviewQueueCount();
    expect(useSmsStore.getState().reviewQueueCount).toBe(3);
  });

  it('syncPendingTransactions collapses duplicate unlinked rows and opens prompt when requested', async () => {
    const primary = makeParsedTx({ id: 'parsed-gpay', merchant: 'Swiggy' });
    const dup = makeParsedTx({ id: 'parsed-bank', merchant: '9876543210@okicici' });

    (SmsDao.getUnlinkedParsedTransactions as jest.Mock).mockResolvedValueOnce([primary, dup]);
    (NotificationLedgerService.collapseUnlinkedDuplicates as jest.Mock).mockResolvedValueOnce([
      primary,
    ]);

    jest.mocked(NotificationLedgerService.getAutomaticPromptTransactions).mockResolvedValueOnce([primary]);
    const result = await useSmsStore.getState().syncPendingTransactions({ autoPrompt: 'all' });

    expect(NotificationLedgerService.collapseUnlinkedDuplicates).toHaveBeenCalledWith([
      primary,
      dup,
    ]);
    expect(result).toEqual([primary]);
    expect(useSmsStore.getState().pendingTransactions).toEqual([primary]);
    expect(useSmsStore.getState().promptTransactions).toEqual([primary]);
  });

  it('keeps weak alerts silent on launch and after a newer notification', async () => {
    const weak = makeParsedTx({ confidence: 0.85, referenceNumber: undefined });
    const previous = makeParsedTx({ id: 'older' });
    jest.mocked(SmsDao.getUnlinkedParsedTransactions)
      .mockResolvedValueOnce([weak])
      .mockResolvedValueOnce([previous, weak]);
    jest.mocked(NotificationLedgerService.collapseUnlinkedDuplicates).mockResolvedValueOnce([previous, weak]);
    jest.mocked(NotificationLedgerService.getAutomaticPromptTransactions).mockResolvedValue([]);

    await useSmsStore.getState().syncPendingTransactions({ autoPrompt: 'all' });
    expect(useSmsStore.getState().promptTransactions).toEqual([]);
    await useSmsStore.getState().syncPendingTransactions({ autoPrompt: [weak.id] });
    expect(NotificationLedgerService.getAutomaticPromptTransactions).toHaveBeenLastCalledWith([weak]);
    expect(useSmsStore.getState().promptTransactions).toEqual([]);
    expect(NotificationLedgerService.importParsedTransactions).not.toHaveBeenCalled();

    useSmsStore.getState().openTransactionPrompt();
    expect(useSmsStore.getState().promptTransactions).toEqual([previous, weak]);
  });

  it.each(['approve', 'dismiss'])('does not %s hidden alerts in a mixed batch', async (action) => {
    const confirmed = makeParsedTx();
    const weak = makeParsedTx({ id: 'weak', confidence: 0.85, referenceNumber: undefined });
    const both = [confirmed, weak];
    jest.mocked(SmsDao.getUnlinkedParsedTransactions).mockResolvedValueOnce(both);
    jest.mocked(NotificationLedgerService.collapseUnlinkedDuplicates).mockResolvedValueOnce(both);
    jest.mocked(NotificationLedgerService.getAutomaticPromptTransactions).mockResolvedValueOnce([confirmed]);

    await useSmsStore.getState().syncPendingTransactions({ autoPrompt: 'all' });
    expect(useSmsStore.getState().promptTransactions).toEqual([confirmed]);
    if (action === 'approve') {
      jest.mocked(SmsDao.getUnlinkedParsedTransactions).mockResolvedValueOnce([weak]);
      await useSmsStore.getState().importPendingTransactions([confirmed.id]);
      expect(NotificationLedgerService.importParsedTransactions).toHaveBeenCalledWith([confirmed], expect.anything());
      expect(SmsDao.markParsedTransactionsDenied).not.toHaveBeenCalled();
    } else {
      await useSmsStore.getState().dismissPendingTransactions();
      expect(SmsDao.markParsedTransactionsDenied).toHaveBeenCalledWith([confirmed.id]);
    }
    expect(useSmsStore.getState().promptTransactions).toEqual([]);
    expect(useSmsStore.getState().pendingTransactions).toEqual([weak]);
  });

  it('keeps the prompt closed if the duplicate check fails', async () => {
    const pending = [makeParsedTx(), makeParsedTx({ id: 'second' })];
    jest.mocked(SmsDao.getUnlinkedParsedTransactions).mockResolvedValueOnce(pending);
    jest.mocked(NotificationLedgerService.collapseUnlinkedDuplicates)
      .mockRejectedValueOnce(new Error('busy'));
    await useSmsStore.getState().syncPendingTransactions({ autoPrompt: 'all' });
    expect(NotificationLedgerService.getAutomaticPromptTransactions).not.toHaveBeenCalled();
    expect(useSmsStore.getState().promptTransactions).toEqual([]);
    expect(useSmsStore.getState().pendingTransactions).toEqual(pending);
  });

  it('keeps a new uncertain alert out of an open prompt when account lookup fails', async () => {
    const first = makeParsedTx();
    const later = makeParsedTx({ id: 'later' });
    useSmsStore.setState({ pendingTransactions: [first], promptTransactions: [first] });
    jest.mocked(SmsDao.getUnlinkedParsedTransactions).mockResolvedValueOnce([first, later]);
    jest.mocked(NotificationLedgerService.collapseUnlinkedDuplicates).mockResolvedValueOnce([first, later]);
    jest.mocked(NotificationLedgerService.getAutomaticPromptTransactions).mockRejectedValueOnce(new Error('busy'));
    await useSmsStore.getState().syncPendingTransactions({ autoPrompt: [later.id] });
    expect(useSmsStore.getState().promptTransactions).toEqual([first]);
    expect(useSmsStore.getState().pendingTransactions).toEqual([first, later]);
  });

  it('importPendingTransactions enforces single-flight concurrency and avoids duplicate imports', async () => {
    const tx1 = makeParsedTx({ id: 'parsed-1' });
    const tx2 = makeParsedTx({ id: 'parsed-2' });
    useSmsStore.setState({
      pendingTransactions: [tx1, tx2],
    });
    useSmsStore.getState().openTransactionPrompt();

    let resolveImport: (() => void) | undefined;
    (NotificationLedgerService.importParsedTransactions as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveImport = resolve;
        })
    );
    (SmsDao.getUnlinkedParsedTransactions as jest.Mock).mockResolvedValueOnce([]);

    const callOne = useSmsStore.getState().importPendingTransactions(['parsed-1'], {
      'parsed-1': 'acc-hdfc',
    });
    const callTwo = useSmsStore.getState().importPendingTransactions(['parsed-1'], {
      'parsed-1': 'acc-hdfc',
    });

    await Promise.resolve();
    resolveImport?.();

    const [countOne, countTwo] = await Promise.all([callOne, callTwo]);

    expect(countOne).toBe(1);
    expect(countTwo).toBe(1);
    expect(SmsDao.markParsedTransactionsDenied).toHaveBeenCalledTimes(1);
    expect(SmsDao.markParsedTransactionsDenied).toHaveBeenCalledWith(['parsed-2']);
    expect(NotificationLedgerService.importParsedTransactions).toHaveBeenCalledTimes(1);
    expect(NotificationLedgerService.importParsedTransactions).toHaveBeenCalledWith([tx1], {
      accountOverrides: { 'parsed-1': 'acc-hdfc' },
    });
    expect(useSmsStore.getState().pendingTransactions).toEqual([]);
    expect(useSmsStore.getState().promptTransactions).toEqual([]);
  });

  it('dismissPendingTransactions supports subset dismissal without closing modal for remaining rows', async () => {
    const tx1 = makeParsedTx({ id: 'parsed-1' });
    const tx2 = makeParsedTx({ id: 'parsed-2' });
    useSmsStore.setState({
      pendingTransactions: [tx1, tx2],
    });
    useSmsStore.getState().openTransactionPrompt();

    await useSmsStore.getState().dismissPendingTransactions(['parsed-1']);

    expect(SmsDao.markParsedTransactionsDenied).toHaveBeenCalledWith(['parsed-1']);
    expect(useSmsStore.getState().pendingTransactions).toEqual([tx2]);
    expect(useSmsStore.getState().promptTransactions).toEqual([tx2]);

    await useSmsStore.getState().dismissPendingTransactions();
    expect(SmsDao.markParsedTransactionsDenied).toHaveBeenLastCalledWith(['parsed-2']);
    expect(useSmsStore.getState().pendingTransactions).toEqual([]);
    expect(useSmsStore.getState().promptTransactions).toEqual([]);
  });

  it('drainAndProcessPending defers prompt sync across batch and opens prompt only for non-duplicate transactions', async () => {
    const gpayTx = makeParsedTx({ id: 'parsed-gpay', merchant: 'Rahul Sharma' });

    (NativeNotificationListenerAdapter.hasTransactionalQueueSupport as jest.Mock).mockReturnValue(
      true
    );
    (NativeNotificationListenerAdapter.peekPendingNotifications as jest.Mock).mockResolvedValue([
      {
        id: 'q-1',
        packageName: 'com.google.android.apps.nbu.paisa.user',
        title: 'Paid Rahul',
        text: 'Paid ₹500 to Rahul Sharma',
        timestamp: 1732000000000,
      },
      {
        id: 'q-2',
        packageName: 'com.google.android.apps.messaging',
        title: 'HDFC Bank',
        text: 'Rs.500 debited via UPI',
        timestamp: 1732000030000,
      },
    ]);
    (NativeNotificationListenerAdapter.ackPendingNotifications as jest.Mock).mockResolvedValue(
      undefined
    );

    (NotificationParsingService.processNotification as jest.Mock)
      .mockResolvedValueOnce({
        type: 'TRANSACTION',
        transaction: gpayTx,
        isDuplicate: false,
      })
      .mockResolvedValueOnce({
        type: 'TRANSACTION',
        transaction: { ...gpayTx, id: 'parsed-hdfc', isDuplicate: true },
        isDuplicate: true,
      });

    (SmsDao.getUnlinkedParsedTransactions as jest.Mock).mockResolvedValueOnce([gpayTx]);

    jest.mocked(NotificationLedgerService.getAutomaticPromptTransactions).mockResolvedValueOnce([gpayTx]);
    const processed = await useNotificationStore.getState().drainAndProcessPending();

    expect(processed).toBe(2);
    expect(NotificationParsingService.processNotification).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: 'q-1' }),
      expect.objectContaining({ deferPromptSync: true })
    );
    expect(NotificationParsingService.processNotification).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: 'q-2' }),
      expect.objectContaining({ deferPromptSync: true })
    );
    expect(NativeNotificationListenerAdapter.ackPendingNotifications).toHaveBeenCalledWith([
      'q-1',
      'q-2',
    ]);
    expect(useSmsStore.getState().pendingTransactions).toEqual([gpayTx]);
    expect(NotificationLedgerService.getAutomaticPromptTransactions).toHaveBeenCalledWith([gpayTx]);
    expect(useSmsStore.getState().promptTransactions).toEqual([gpayTx]);
  });
});
