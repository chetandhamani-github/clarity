import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { normalizeCategoryName, resolveCategoryKind } from '@/constants/categories';
import { getCategoryIcon } from '@/utils/icons';
import type { BudgetPlan, BudgetCategory, CategorySpending } from '@/types';
import {
  getBudgetPlanForMonth,
  getCurrentBudgetPlan,
  upsertBudgetPlan,
  getAllCategories,
  insertCategory,
  updateCategory,
  deleteCategory,
  getSpentByCategory,
} from '@/services/database/budget-dao';
import { queueAutoBackup } from '@/services/cloud/google-drive-service';
import { evaluateCategoryBudgetAlert } from '@/services/notifications/alert-engine';
import { invalidateAnalyticsAndHealthQueries } from '@/hooks/use-financial-health';

export function useBudgetPlan(month?: number, year?: number) {
  const isSpecificMonth = month !== undefined && year !== undefined;
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: isSpecificMonth ? ['budgetPlan', month, year] : ['budgetPlan'],
    queryFn: () =>
      isSpecificMonth ? getBudgetPlanForMonth(month, year) : getCurrentBudgetPlan(),
  });

  return { plan: data || null, isLoading, isError, error, refetch };
}

export function useUpdateBudgetPlan() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (data: Omit<BudgetPlan, 'id'>) => upsertBudgetPlan(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['budgetPlan'] });
      invalidateAnalyticsAndHealthQueries(queryClient);
      queueAutoBackup('update-budget');
    },
  });

  return {
    mutate: (
      data: Omit<BudgetPlan, 'id'>,
      options?: { onSuccess?: () => void; onError?: (error: Error) => void }
    ) => {
      mutation.mutate(data, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    isPending: mutation.isPending,
  };
}

export function useCategories() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['categories'],
    queryFn: () => getAllCategories(),
  });

  return { categories: data || [], isLoading, isError, error, refetch };
}

export function useCreateCategory() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (data: Omit<BudgetCategory, 'id'>) => insertCategory(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      queryClient.invalidateQueries({ queryKey: ['categorySpending'] });
      invalidateAnalyticsAndHealthQueries(queryClient);
      queueAutoBackup('create-category');
    },
  });

  return {
    mutate: (
      data: Omit<BudgetCategory, 'id'>,
      options?: { onSuccess?: () => void; onError?: (error: Error) => void }
    ) => {
      mutation.mutate(data, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    isPending: mutation.isPending,
  };
}

export function useUpdateCategory() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<Omit<BudgetCategory, 'id'>> }) => {
      await updateCategory(id, data);
      if (data.limit !== undefined) {
        const categories = await getAllCategories();
        const target = categories.find((c) => c.id === id);
        if (target) {
          const now = new Date();
          await evaluateCategoryBudgetAlert(target.name, now.getMonth() + 1, now.getFullYear());
        }
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      queryClient.invalidateQueries({ queryKey: ['categorySpending'] });
      invalidateAnalyticsAndHealthQueries(queryClient);
      queueAutoBackup('update-category');
    },
  });

  return {
    mutate: (
      id: string,
      data: Partial<Omit<BudgetCategory, 'id'>>,
      options?: { onSuccess?: () => void; onError?: (error: Error) => void }
    ) => {
      mutation.mutate({ id, data }, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    isPending: mutation.isPending,
  };
}

export function useDeleteCategory() {
  const queryClient = useQueryClient();

  const mutation = useMutation({
    mutationFn: (id: string) => deleteCategory(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['categories'] });
      queryClient.invalidateQueries({ queryKey: ['categorySpending'] });
      invalidateAnalyticsAndHealthQueries(queryClient);
      queueAutoBackup('delete-category');
    },
  });

  return {
    mutate: (
      id: string,
      options?: { onSuccess?: () => void; onError?: (error: Error) => void }
    ) => {
      mutation.mutate(id, { onSuccess: options?.onSuccess, onError: options?.onError });
    },
    isPending: mutation.isPending,
  };
}

export function useCategorySpending(month: number, year: number) {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['categorySpending', month, year],
    queryFn: async () => {
      const categories = await getAllCategories();
      const expenseCategories = categories.filter(
        (cat) => resolveCategoryKind(cat.name, cat.kind) === 'expense'
      );
      const spentDict = await getSpentByCategory(month, year);
      const spentByLower = new Map<string, number>();
      for (const [k, v] of Object.entries(spentDict)) {
        const norm = normalizeCategoryName(k, 'expense');
        const lower = norm.toLowerCase();
        spentByLower.set(lower, Math.round(((spentByLower.get(lower) || 0) + v) * 100) / 100);
      }
      const categoryNamesLowerSet = new Set(expenseCategories.map((c) => c.name.toLowerCase()));

      const spendingData: CategorySpending[] = expenseCategories.map((cat) => ({
        id: cat.id,
        category: cat.name,
        icon: cat.icon,
        limit: cat.limit,
        spent: spentByLower.get(cat.name.toLowerCase()) || 0,
        bucketType: cat.bucketType,
      }));

      // Include any spending logged under custom/removed expense categories
      for (const [catName, spentAmount] of Object.entries(spentDict)) {
        const normalized = normalizeCategoryName(catName, 'expense');
        const lower = normalized.toLowerCase();
        if (!categoryNamesLowerSet.has(lower) && spentAmount > 0) {
          spendingData.push({
            category: normalized,
            icon: getCategoryIcon(normalized),
            limit: 0,
            spent: spentByLower.get(lower) || spentAmount,
            bucketType: 'wants',
          });
          categoryNamesLowerSet.add(lower);
        }
      }

      return spendingData;
    },
  });

  return { spending: data || [], isLoading, isError, error, refetch };
}
