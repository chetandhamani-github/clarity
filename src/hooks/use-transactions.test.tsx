import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';
import { getTransactions, getTransactionsCount } from '@/services/database/transaction-dao';
import type { TransactionWithAccount } from '@/types';
import { usePaginatedTransactions } from './use-transactions';

jest.mock('@/services/database/transaction-dao', () => ({
  getTransactions: jest.fn(),
  getTransactionsCount: jest.fn(),
}));
jest.mock('@/services/database/recurring-dao', () => ({}));
jest.mock('@/services/cloud/google-drive-service', () => ({}));
jest.mock('@/hooks/use-financial-health', () => ({}));

function makeRow(id: string): TransactionWithAccount {
  return {
    id,
    accountId: 'a',
    accountName: 'Savings',
    amount: 100,
    date: '2026-12-26',
    type: 'expense',
    merchant: 'Shop',
    category: 'Food',
    note: '',
    isRecurring: false,
  };
}

it('pages equal dates by ID, coalesces repeated end events and stops at an exact page boundary', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  jest.mocked(getTransactionsCount).mockResolvedValue(4);
  jest.mocked(getTransactions)
    .mockResolvedValueOnce(['d', 'c', 'b'].map(makeRow))
    .mockResolvedValueOnce(['b', 'a'].map(makeRow));
  const filters = { accountId: 'a' };
  const { result, unmount } = await renderHook(() => usePaginatedTransactions(filters, 2), { wrapper });

  await waitFor(() => expect(result.current.hasNextPage).toBe(true));
  expect(result.current.transactions.map((row) => row.id)).toEqual(['d', 'c']);
  expect(result.current.totalCount).toBe(4);
  await act(async () => {
    await Promise.all([result.current.fetchNextPage(), result.current.fetchNextPage()]);
  });
  await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  expect(result.current.transactions.map((row) => row.id)).toEqual(['d', 'c', 'b', 'a']);
  expect(getTransactions).toHaveBeenCalledTimes(2);
  expect(getTransactions).toHaveBeenLastCalledWith(
    { accountId: 'a', limit: 3 },
    { date: '2026-12-26', id: 'c' }
  );
  expect(getTransactionsCount).toHaveBeenCalledTimes(1);
  await unmount();
  client.clear();
});
