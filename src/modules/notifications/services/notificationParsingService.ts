import { queryClient } from '@/lib/query-client';
import { BillService } from '@/modules/bills/services/BillService';
import { mapExternalBillerCategory } from '@/modules/bills/utils/bill-helpers';
import { LocalCategorizerEngine } from '@/modules/sms/categorizer/localCategorizerEngine';
import { DuplicateDetectionEngine } from '@/modules/sms/duplicate/duplicateDetectionEngine';
import { createReviewItem } from '@/modules/sms/reviewQueue/reviewItemFactory';
import { SmsDao } from '@/modules/sms/storage/smsDao';
import type { ParsedTransaction, RawSmsMessage, ReviewQueueItem } from '@/modules/sms/types';
import { BillAlertEngine } from '@/services/notifications/bill-alert-engine';
import { useSmsStore } from '@/store/useSmsStore';
import { DeviceEventEmitter } from 'react-native';
import type { NotificationParseResult, RawNotificationPayload } from '../types';
import { NotificationBillExtractor } from './notificationBillExtractor';
import { buildNotificationBody, NotificationExtractor } from './notificationExtractor';
import { NotificationLedgerService } from './notificationLedgerService';

export { buildNotificationBody };

function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r % 4) + 8;
    return v.toString(16);
  });
}

function invalidateLedgerQueries(): void {
  try {
    const keys = [
      ['transactions'],
      ['accounts'],
      ['totals'],
      ['cashflow'],
      ['safeToSpend'],
      ['categorySpending'],
      ['budgetPlan'],
      ['bills'],
      ['financial_health_report'],
      ['aiDigest'],
      ['active_debt_list'],
    ];
    for (const queryKey of keys) {
      queryClient.invalidateQueries({ queryKey }).catch(() => {});
    }
  } catch {
    // Ignore when QueryClient is unavailable in isolated unit tests
  }
}

export type NotificationCandidateResult =
  | { type: 'PARSED'; transaction: ParsedTransaction }
  | { type: 'REVIEW'; reviewItem: ReviewQueueItem }
  | { type: 'IGNORED'; reason: string };

export class NotificationParsingService {
  private static processingQueue: Promise<void> = Promise.resolve();
  private static isResetInProgress = false;

  public static setResetInProgress(inProgress: boolean): void {
    this.isResetInProgress = inProgress;
  }

  public static async flushPendingWork(timeoutMs: number = 1500): Promise<void> {
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        this.processingQueue.catch(() => undefined),
        new Promise<void>((resolve) => {
          timeoutHandle = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  /**
   * Parse and classify a notification transaction candidate without relying on SMS inbox parsers.
   */
  public static async parseTransactionCandidate(
    notification: RawNotificationPayload,
    options: { checkDatabaseDuplicates?: boolean } = {}
  ): Promise<NotificationCandidateResult> {
    const decision = NotificationExtractor.analyze(notification);
    if (decision.status === 'ignore') return { type: 'IGNORED', reason: decision.reason };

    const body = buildNotificationBody(notification);
    const rawRecord: RawSmsMessage = {
      id: notification.id,
      address: notification.appName || notification.packageName,
      body,
      date: notification.postTime || Date.now(),
    };
    if (decision.status === 'review') {
      return {
        type: 'REVIEW',
        reviewItem: createReviewItem(rawRecord, decision.reason, 0.4, decision.data),
      };
    }

    const extracted = decision.transaction;
    const dupCheck = await DuplicateDetectionEngine.isDuplicate(extracted, {
      checkDatabase: options.checkDatabaseDuplicates !== false,
    });
    if (dupCheck.needsReview) {
      return {
        type: 'REVIEW',
        reviewItem: createReviewItem(rawRecord, 'POSSIBLE_DUPLICATE', 0.5, extracted),
      };
    }

    let category = LocalCategorizerEngine.categorize(extracted, decision.classification);
    if (extracted.merchant) {
      try {
        const { findCategoryForMerchant } = await import('@/services/database/merchant-rule-dao');
        const customCategory = await findCategoryForMerchant(extracted.merchant);
        if (customCategory) {
          category = customCategory;
        }
      } catch {
        // Ignore when SQLite is unavailable in isolated tests
      }
    }

    const parsedTx: ParsedTransaction = {
      ...extracted,
      id: generateId(),
      smsId: notification.id,
      category,
      confidence: extracted.referenceNumber ? 0.95 : 0.85,
      isDuplicate: dupCheck.isDuplicate,
      duplicateOf: dupCheck.duplicateOfId,
      rawBody: body,
      createdAt: new Date().toISOString(),
    };

    if (options.checkDatabaseDuplicates === false) DuplicateDetectionEngine.addToCache(parsedTx);

    return {
      type: 'PARSED',
      transaction: parsedTx,
    };
  }

  /**
   * Process an incoming notification payload through Clarity's notification intelligence engine.
   * Serialized to prevent concurrent cross-app notifications from racing duplicate/account checks.
   */
  public static processNotification(
    notification: RawNotificationPayload,
    options: {
      parseTransactions?: boolean;
      parseBills?: boolean;
      deferPromptSync?: boolean;
    } = {}
  ): Promise<NotificationParseResult> {
    if (this.isResetInProgress) {
      return Promise.resolve({ type: 'IGNORED', reason: 'APP_RESET_IN_PROGRESS' });
    }

    const run = this.processingQueue.then(() =>
      this.processNotificationInternal(notification, options)
    );
    this.processingQueue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  private static async syncPromptQueue(
    fallbackTx?: ParsedTransaction,
    openPrompt: boolean = false
  ): Promise<void> {
    let pendingForPrompt = fallbackTx ? [fallbackTx] : [];
    if (typeof SmsDao.getUnlinkedParsedTransactions === 'function') {
      const dbUnlinked = await SmsDao.getUnlinkedParsedTransactions().catch(() => []);
      if (dbUnlinked.length > 0) {
        pendingForPrompt =
          dbUnlinked.length > 1 &&
          typeof NotificationLedgerService.collapseUnlinkedDuplicates === 'function'
            ? await NotificationLedgerService.collapseUnlinkedDuplicates(dbUnlinked).catch(
                () => dbUnlinked
              )
            : dbUnlinked;
      }
    }

    try {
      const smsStore = useSmsStore.getState();
      if (pendingForPrompt.length > 0 || smsStore.pendingTransactions?.length > 0) {
        smsStore.setPendingTransactions(pendingForPrompt);
      }
      if (openPrompt && pendingForPrompt.length > 0) {
        smsStore.openTransactionPrompt();
      }
    } catch {
      // Ignore when store is unavailable in isolated unit tests
    }
  }

  private static async processNotificationInternal(
    notification: RawNotificationPayload,
    options: {
      parseTransactions?: boolean;
      parseBills?: boolean;
      deferPromptSync?: boolean;
    } = {}
  ): Promise<NotificationParseResult> {
    const { parseTransactions = true, parseBills = true, deferPromptSync = false } = options;

    const body = buildNotificationBody(notification);
    if (!body) {
      return { type: 'IGNORED', reason: 'EMPTY_NOTIFICATION_BODY' };
    }

    const existing = await SmsDao.getExistingSmsIds([notification.id]);
    if (existing.has(notification.id)) {
      return { type: 'IGNORED', reason: 'ALREADY_PROCESSED' };
    }

    const messageRecord: RawSmsMessage = {
      id: notification.id,
      address: notification.appName || notification.packageName,
      body,
      date: notification.postTime || Date.now(),
    };

    // 1. Check for Bill / Utility / Mandate Due Reminders
    if (parseBills) {
      try {
        const extractedBill = NotificationBillExtractor.extractBill(notification, body);
        if (extractedBill) {
          const billCategory = mapExternalBillerCategory(extractedBill.billerCategory);

          const { bill: insertedBill, isNew } = await BillService.mergeOrInsertExternalBill({
            title: extractedBill.billerName,
            provider: extractedBill.billerName,
            category: billCategory,
            amount: extractedBill.amountDue,
            minAmount: extractedBill.minAmountDue,
            dueDate: extractedBill.dueDate,
            accountReference: extractedBill.accountReference,
            paymentUrl: extractedBill.paymentUrl,
            smsId: messageRecord.id,
            source: 'sms',
            frequency: extractedBill.frequency,
            isRecurring: extractedBill.isRecurring,
            notes: `Auto-detected from ${notification.appName || 'Push Notification'}`,
          });

          await SmsDao.saveSmsBatch([messageRecord]).catch(() => {});

          const isActionableBill =
            insertedBill && insertedBill.status !== 'paid' && insertedBill.status !== 'dismissed';

          if (isActionableBill) {
            await BillAlertEngine.scheduleNativeBillReminder({
              id: insertedBill.id,
              billerName: insertedBill.provider || insertedBill.title,
              amountDue: insertedBill.amount,
              dueDate: insertedBill.dueDate,
              status: insertedBill.status,
              reminderDaysBefore: insertedBill.reminderDays ?? 3,
            });
          }

          invalidateLedgerQueries();
          import('@/modules/bills/store/bills.store')
            .then(({ useBillsStore }) => useBillsStore.getState().loadData())
            .catch(() => {});
          DeviceEventEmitter.emit('billsUpdated');

          const shouldPromptNewBill = Boolean(isNew && (!insertedBill || isActionableBill));
          if (shouldPromptNewBill) {
            DeviceEventEmitter.emit('billDetected', extractedBill);
          }
          DeviceEventEmitter.emit('notificationsUpdated');

          return {
            type: 'BILL',
            bill: extractedBill,
            isNew: shouldPromptNewBill,
            billId: insertedBill?.id,
          };
        }
      } catch {
        // Continue to transaction extraction if bill parsing had non-critical issue
      }
    }

    if (!parseTransactions) return { type: 'IGNORED', reason: 'PARSING_DISABLED' };

    // Let storage failures reject. Both listeners keep failed deliveries buffered for retry.
    const result = await this.parseTransactionCandidate(notification);
    if (result.type === 'IGNORED') return result;
    const inserted = await SmsDao.saveNotification(
      messageRecord,
      result.type === 'REVIEW' ? result.reviewItem : result.transaction
    );
    if (!inserted) return { type: 'IGNORED', reason: 'ALREADY_PROCESSED' };
    if (result.type === 'REVIEW') {
      useSmsStore
        .getState()
        .refreshReviewQueueCount()
        .catch(() => {});
      DeviceEventEmitter.emit('notificationsUpdated');
      return { type: 'IGNORED', reason: `SENT_TO_REVIEW_QUEUE: ${result.reviewItem.reason}` };
    }

    const tx = result.transaction;
    if (!tx.isDuplicate) {
      if (!deferPromptSync) {
        await this.syncPromptQueue(tx, true);
      }
      DeviceEventEmitter.emit('transactionParsed', tx);
      DeviceEventEmitter.emit('notificationsUpdated');
    } else if (typeof NotificationLedgerService.enrichDuplicateTransaction === 'function') {
      const enriched = await NotificationLedgerService.enrichDuplicateTransaction(tx);
      if (enriched) {
        invalidateLedgerQueries();
        if (!deferPromptSync) {
          await this.syncPromptQueue(undefined, false);
        }
      }
    }

    return {
      type: 'TRANSACTION',
      transaction: tx,
      isDuplicate: tx.isDuplicate,
    };
  }
}
