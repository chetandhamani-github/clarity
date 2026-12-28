import { NotificationLedgerService } from '@/modules/notifications/services/notificationLedgerService';
import { SmsAnalyticsService } from '@/modules/sms/services/smsAnalyticsService';
import { SmsDao } from '@/modules/sms/storage/smsDao';
import type { ParsedTransaction, SmsAnalytics } from '@/modules/sms/types';
import { create } from 'zustand';

interface SmsStoreState {
  analytics: SmsAnalytics | null;
  reviewQueueCount: number;
  pendingTransactions: ParsedTransaction[];
  // Only these rows are visible to the user and eligible for prompt actions.
  promptTransactions: ParsedTransaction[];

  // Actions
  refreshAnalytics: () => Promise<void>;
  refreshReviewQueueCount: () => Promise<void>;
  syncPendingTransactions: (options?: {
    autoPrompt?: 'all' | readonly string[];
  }) => Promise<ParsedTransaction[]>;
  openTransactionPrompt: () => void;
  closeTransactionPrompt: () => void;
  importPendingTransactions: (
    selectedIds?: string[],
    accountOverrides?: Record<string, string>
  ) => Promise<number>;
  dismissPendingTransactions: (idsToDismiss?: string[]) => Promise<void>;
}

async function loadPendingTransactions() {
  const rows = await SmsDao.getUnlinkedParsedTransactions();
  if (rows.length <= 1) return { pending: rows, deduplicated: true };
  try {
    const pending = await NotificationLedgerService.collapseUnlinkedDuplicates(rows);
    return { pending, deduplicated: true };
  } catch {
    // A failed duplicate check must never trigger a prompt.
    return { pending: rows, deduplicated: false };
  }
}

let importInFlight: Promise<number> | null = null;

export const useSmsStore = create<SmsStoreState>((set, get) => ({
  analytics: null,
  reviewQueueCount: 0,
  pendingTransactions: [],
  promptTransactions: [],

  refreshAnalytics: async () => {
    try {
      const analytics = await SmsAnalyticsService.getAnalytics();
      set({ analytics });
    } catch {
      // Failed to refresh analytics
    }
  },

  refreshReviewQueueCount: async () => {
    try {
      set({ reviewQueueCount: await SmsDao.getPendingReviewCount() });
    } catch {
      // Failed to refresh review queue count
    }
  },

  syncPendingTransactions: async ({ autoPrompt } = {}) => {
    const { pending, deduplicated } = await loadPendingTransactions();
    const requested = autoPrompt === 'all' ? null : new Set(autoPrompt);
    const candidates = deduplicated && autoPrompt
      ? pending.filter((tx) => !requested || requested.has(tx.id))
      : [];
    const eligible = candidates.length
      ? await NotificationLedgerService.getAutomaticPromptTransactions(candidates).catch(() => [])
      : [];

    set((state) => {
      const visible = new Set(state.promptTransactions.map((tx) => tx.id));
      for (const tx of eligible) visible.add(tx.id);
      return {
        pendingTransactions: pending,
        promptTransactions: pending.filter((tx) => visible.has(tx.id)),
      };
    });
    return pending;
  },

  openTransactionPrompt: () => {
    // A deliberate tap on the Home banner includes the items kept out of automatic prompts.
    set((state) => ({ promptTransactions: state.pendingTransactions }));
  },

  closeTransactionPrompt: () => {
    set({ promptTransactions: [] });
  },

  importPendingTransactions: async (
    selectedIds?: string[],
    accountOverrides?: Record<string, string>
  ) => {
    if (importInFlight) {
      return importInFlight;
    }

    importInFlight = (async () => {
      const { promptTransactions } = get();
      if (!promptTransactions.length) return 0;

      const selected = selectedIds && new Set(selectedIds);
      const toImport = promptTransactions.filter((tx) => !selected || selected.has(tx.id));
      const toDeny = promptTransactions.filter((tx) => selected && !selected.has(tx.id));

      if (toImport.length > 0) {
        await NotificationLedgerService.importParsedTransactions(toImport, { accountOverrides });
      }

      if (toDeny.length > 0) {
        await SmsDao.markParsedTransactionsDenied(toDeny.map((tx) => tx.id));
      }

      const processed = new Set(promptTransactions.map((tx) => tx.id));
      const { pending } = await loadPendingTransactions().catch(() => ({
        pending: get().pendingTransactions.filter((tx) => !processed.has(tx.id)),
      }));
      const remaining = new Set(pending.map((tx) => tx.id));
      const importedCount = toImport.filter((tx) => !remaining.has(tx.id)).length;
      set((state) => ({
        pendingTransactions: pending,
        promptTransactions: importedCount > 0
          ? []
          : state.promptTransactions.filter((tx) => remaining.has(tx.id)),
      }));

      await get().refreshAnalytics();
      await get().refreshReviewQueueCount();

      return importedCount;
    })().finally(() => {
      importInFlight = null;
    });

    return importInFlight;
  },

  dismissPendingTransactions: async (idsToDismiss?: string[]) => {
    const requested = idsToDismiss && new Set(idsToDismiss);
    const ids = get().promptTransactions
      .filter((tx) => !requested || requested.has(tx.id))
      .map((tx) => tx.id);
    if (ids.length === 0) return;
    await SmsDao.markParsedTransactionsDenied(ids);
    const dismissed = new Set(ids);
    set((state) => ({
      pendingTransactions: state.pendingTransactions.filter((tx) => !dismissed.has(tx.id)),
      promptTransactions: state.promptTransactions.filter((tx) => !dismissed.has(tx.id)),
    }));
    await get().refreshAnalytics();
    await get().refreshReviewQueueCount();
  },
}));
