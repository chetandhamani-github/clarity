import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  deleteTransaction as deleteTransactionDao,
  bulkDeleteTransactions,
  bulkUpdateCategory,
  bulkUpdateAccount,
  getAccountHistory,
  getDateRangeTotals,
  getMonthlyDailyTotals,
  getMonthlyReports,
  getMonthlyTotals,
  getNetWorthHistory,
  getTopMerchants,
  getTransactionById,
  getTransactions,
  getTransactionsCount,
  type TransactionCursor,
  insertTransaction,
  updateTransaction as updateTransactionDao,
} from '@/services/database/transaction-dao';
import {
  createRecurringTransaction,
  getActiveRecurringTransactions,
  getAllRecurringTransactions,
  deleteRecurringTransaction,
  toggleRecurringTransactionActive,
} from '@/services/database/recurring-dao';
import { queueAutoBackup } from '@/services/cloud/google-drive-service';
import { invalidateAnalyticsAndHealthQueries } from '@/hooks/use-financial-health';
import type {
  Transaction,
  TransactionFilters,
  TransactionWithAccount,
} from '@/types';

export function useTransactions(filters?: TransactionFilters) {
  // Stringify filters to use safely in the queryKey
  const filtersString = JSON.stringify(filters || {});

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'list', filtersString],
    queryFn: () => {
      const parsedFilters = filters ? JSON.parse(filtersString) : undefined;
      return getTransactions(parsedFilters);
    },
  });

  return { transactions: data || [], isLoading, refetch };
}

export function usePaginatedTransactions(
  filters?: Omit<TransactionFilters, 'limit' | 'offset'>,
  pageSize = 50,
  enabled = true
) {
  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useInfiniteQuery({
    queryKey: ['transactions', 'paginated', filters ?? {}, pageSize],
    initialPageParam: null as TransactionCursor | null,
    enabled,
    queryFn: async ({ pageParam }) => {
      const [items, totalCount] = await Promise.all([
        getTransactions({ ...filters, limit: pageSize + 1 }, pageParam ?? undefined),
        pageParam === null ? getTransactionsCount(filters) : null,
      ]);
      const hasMore = items.length > pageSize;
      const last = items[pageSize - 1];
      return {
        items: hasMore ? items.slice(0, pageSize) : items,
        totalCount,
        nextCursor: hasMore ? { date: last.date, id: last.id } : null,
      };
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });

  const loadMore = useCallback(
    () => fetchNextPage({ cancelRefetch: false }),
    [fetchNextPage]
  );

  const transactions = useMemo(() => {
    if (!data?.pages) return [];
    const seenIds = new Set<string>();
    const combined: TransactionWithAccount[] = [];
    for (const page of data.pages) {
      for (const tx of page.items) {
        if (!seenIds.has(tx.id)) {
          seenIds.add(tx.id);
          combined.push(tx);
        }
      }
    }
    return combined;
  }, [data?.pages]);

  const totalCount = data?.pages?.[0]?.totalCount ?? transactions.length;

  return {
    transactions,
    totalCount,
    isLoading,
    isFetchingNextPage,
    hasNextPage: Boolean(hasNextPage),
    fetchNextPage: loadMore,
    refetch,
  };
}

async function invalidateAfterTransactionMutation(
  queryClient: ReturnType<typeof useQueryClient>,
  backupTag: string,
  options: {
    includeAccounts?: boolean;
    includeCategoryAndBudget?: boolean;
    includeGoals?: boolean;
    includeRecurring?: boolean;
    includeSafeToSpend?: boolean;
  } = {}
): Promise<void> {
  const {
    includeAccounts = true,
    includeCategoryAndBudget = true,
    includeGoals = false,
    includeRecurring = false,
    includeSafeToSpend = false,
  } = options;

  const invalidations: Promise<void>[] = [
    queryClient.invalidateQueries({ queryKey: ['transactions'] }),
  ];
  if (includeAccounts) {
    invalidations.push(queryClient.invalidateQueries({ queryKey: ['accounts'] }));
    invalidations.push(queryClient.invalidateQueries({ queryKey: ['reconciliation'] }));
  }
  if (includeRecurring) {
    invalidations.push(queryClient.invalidateQueries({ queryKey: ['transactions', 'recurring'] }));
  }
  if (includeCategoryAndBudget) {
    invalidations.push(queryClient.invalidateQueries({ queryKey: ['categorySpending'] }));
    invalidations.push(queryClient.invalidateQueries({ queryKey: ['budgetPlan'] }));
  }
  if (includeGoals) {
    invalidations.push(queryClient.invalidateQueries({ queryKey: ['goals'] }));
  }
  if (includeSafeToSpend) {
    invalidations.push(queryClient.invalidateQueries({ queryKey: ['safeToSpend'] }));
  }

  await Promise.all(invalidations);
  invalidateAnalyticsAndHealthQueries(queryClient);
  queueAutoBackup(backupTag);
}

export function useCreateTransaction() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (data: Omit<Transaction, 'id'>) => insertTransaction(data),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'create-transaction', {
        includeGoals: true,
      }),
  });

  return {
    mutate: (
      data: Omit<Transaction, 'id'>,
      options?: { onSuccess?: () => void; onError?: (error: Error) => void }
    ) => {
      mutation.mutate(data, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    mutateAsync: (data: Omit<Transaction, 'id'>) => mutation.mutateAsync(data),
    isPending: mutation.isPending,
  };
}

export function useUpdateTransaction() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Partial<Omit<Transaction, 'id'>> }) =>
      updateTransactionDao(id, data),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'update-transaction', {
        includeGoals: true,
      }),
  });

  return {
    mutate: (
      id: string,
      data: Partial<Omit<Transaction, 'id'>>,
      options?: { onSuccess?: () => void; onError?: (error: Error) => void }
    ) => {
      mutation.mutate({ id, data }, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    isPending: mutation.isPending,
  };
}

export function useTransaction(id: string | undefined) {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'detail', id],
    queryFn: () => getTransactionById(id as string),
    enabled: !!id,
  });

  return { transaction: data || null, isLoading, refetch };
}

export function useDeleteTransaction() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (id: string) => deleteTransactionDao(id),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'delete-transaction', {
        includeGoals: true,
      }),
  });

  return {
    mutate: (id: string, options?: { onSuccess?: () => void; onError?: (error: Error) => void }) => {
      mutation.mutate(id, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    isPending: mutation.isPending,
  };
}

export function useBulkDeleteTransactions() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (ids: string[]) => bulkDeleteTransactions(ids),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'bulk-delete-transactions', {
        includeGoals: true,
      }),
  });

  return {
    mutate: (
      ids: string[],
      options?: { onSuccess?: () => void; onError?: (error: unknown) => void }
    ) => {
      mutation.mutate(ids, {
        onSuccess: options?.onSuccess,
        onError: options?.onError,
      });
    },
    isPending: mutation.isPending,
  };
}

export function useBulkUpdateCategory() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ ids, category }: { ids: string[]; category: string }) =>
      bulkUpdateCategory(ids, category),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'bulk-update-category', {
        includeAccounts: false,
      }),
  });

  return {
    mutate: (
      params: { ids: string[]; category: string },
      options?: { onSuccess?: () => void; onError?: (error: unknown) => void }
    ) => {
      mutation.mutate(params, {
        onSuccess: options?.onSuccess,
        onError: options?.onError,
      });
    },
    isPending: mutation.isPending,
  };
}

export function useBulkUpdateAccount() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ ids, accountId }: { ids: string[]; accountId: string }) =>
      bulkUpdateAccount(ids, accountId),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'bulk-update-account', {
        includeCategoryAndBudget: false,
      }),
  });

  return {
    mutate: (
      params: { ids: string[]; accountId: string },
      options?: { onSuccess?: () => void; onError?: (error: unknown) => void }
    ) => {
      mutation.mutate(params, {
        onSuccess: options?.onSuccess,
        onError: options?.onError,
      });
    },
    isPending: mutation.isPending,
  };
}

export function useMonthlyTotals(month: number, year: number) {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'monthlyTotals', month, year],
    queryFn: () => getMonthlyTotals(month, year),
  });

  return { totals: data || { income: 0, expenses: 0 }, isLoading, refetch };
}

export function useMonthlyDailyTotals(
  month: number,
  year: number,
  filters?: Omit<TransactionFilters, 'limit' | 'offset' | 'dateFrom' | 'dateTo'>,
  enabled = true
) {
  const filtersString = JSON.stringify(filters || {});

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'monthlyDailyTotals', month, year, filtersString],
    queryFn: () => {
      const parsedFilters = filters ? (JSON.parse(filtersString) as TransactionFilters) : undefined;
      return getMonthlyDailyTotals(month, year, parsedFilters);
    },
    enabled,
  });

  const dailyMap = useMemo(() => {
    const map: Record<string, (typeof rows)[number]> = {};
    const rows = data || [];
    for (const row of rows) {
      map[row.date] = row;
    }
    return map;
  }, [data]);

  return { dailyTotals: data || [], dailyMap, isLoading, refetch };
}

export function useDateRangeTotals(
  filters?: Omit<TransactionFilters, 'limit' | 'offset'>,
  enabled = true
) {
  const filtersString = JSON.stringify(filters || {});

  const { data, isLoading } = useQuery({
    queryKey: ['transactions', 'dateRangeTotals', filtersString],
    queryFn: () => {
      const parsedFilters = filters
        ? (JSON.parse(filtersString) as Omit<TransactionFilters, 'limit' | 'offset'>)
        : undefined;
      return getDateRangeTotals(parsedFilters);
    },
    enabled,
  });

  return { rangeTotals: data || null, isLoading };
}

export function useMonthlyReports() {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'monthlyReports'],
    queryFn: () => getMonthlyReports(),
  });

  return { reports: data || [], isLoading, refetch };
}

export function useTopMerchants(month: number, year: number, limit = 5) {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'topMerchants', month, year, limit],
    queryFn: () => getTopMerchants(month, year, limit),
  });

  return { merchants: data || [], isLoading, refetch };
}

export function useRecurringTransactions() {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'recurring'],
    queryFn: () => getActiveRecurringTransactions(),
  });

  return { transactions: data || [], isLoading, refetch };
}

export function useAllRecurringTransactions(enabled = true) {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'recurring', 'all'],
    queryFn: () => getAllRecurringTransactions(),
    enabled,
  });

  return { transactions: data || [], isLoading, refetch };
}

export function useCreateRecurringTransaction() {
  const queryClient = useQueryClient();
  type CreateRecurringInput = Parameters<typeof createRecurringTransaction>[0];

  const mutation = useMutation({
    mutationFn: (data: CreateRecurringInput) => createRecurringTransaction(data),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'recurring-create', {
        includeCategoryAndBudget: false,
        includeRecurring: true,
        includeSafeToSpend: true,
      }),
  });

  return {
    mutate: (
      data: CreateRecurringInput,
      options?: { onSuccess?: () => void; onError?: (error: Error) => void }
    ) => {
      mutation.mutate(data, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    isPending: mutation.isPending,
  };
}

export function useDeleteRecurringTransaction() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (id: string) => deleteRecurringTransaction(id),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'recurring-delete', {
        includeAccounts: false,
        includeCategoryAndBudget: false,
        includeRecurring: true,
        includeSafeToSpend: true,
      }),
  });

  return {
    mutate: (id: string, options?: { onSuccess?: () => void }) => {
      mutation.mutate(id, { onSuccess: options?.onSuccess });
    },
    isPending: mutation.isPending,
  };
}

export function useToggleRecurringTransaction() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      toggleRecurringTransactionActive(id, isActive),
    onSuccess: () =>
      invalidateAfterTransactionMutation(queryClient, 'recurring-toggle', {
        includeAccounts: false,
        includeCategoryAndBudget: false,
        includeRecurring: true,
        includeSafeToSpend: true,
      }),
  });

  return {
    mutate: (
      params: { id: string; isActive: boolean },
      options?: { onSuccess?: () => void }
    ) => {
      mutation.mutate(params, { onSuccess: options?.onSuccess });
    },
    isPending: mutation.isPending,
  };
}

export function useNetWorthHistory(days: number = 30) {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'netWorthHistory', days],
    queryFn: () => getNetWorthHistory(days),
  });

  return { history: data || [], isLoading, refetch };
}

export function useAccountHistory(accountId: string, days: number = 30) {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['transactions', 'accountHistory', accountId, days],
    queryFn: () => getAccountHistory(accountId, days),
    enabled: !!accountId,
  });

  return { history: data || [], isLoading, refetch };
}
