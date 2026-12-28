import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import TabsLayout from '@/app/(app)/(tabs)/_layout';
import AddTransactionScreen from '@/app/(app)/add-transaction';
import { getTransactionDay } from '@/utils/format';

const mockNavigate = jest.fn();
const mockCreate = jest.fn();
const mockUpdate = jest.fn();
const mockDay = { date: '2026-12-26', income: 580, expense: 382, transfer: 150, count: 5 };
let mockParams: { date?: string; id?: string };
const mockAccount = { id: 'a', type: 'savings', name: 'Main', balance: 500 };

jest.mock('expo-router', () => {
  const Tabs = ({ tabBar }: { tabBar: (props: object) => ReactNode }) => {
    const Activity = require('@/app/(app)/(tabs)/transactions').default;
    return (
      <>
        <Activity />
        {tabBar({
          state: { index: 0, routes: [{ key: 'activity', name: 'transactions' }] },
          descriptors: { activity: { options: { title: 'Activity' } } },
        })}
      </>
    );
  };
  Tabs.Screen = () => null;
  return {
    Tabs,
    useRouter: () => ({ navigate: mockNavigate }),
    useFocusEffect: jest.fn(),
    useLocalSearchParams: () => mockParams,
  };
});
jest.mock('@/hooks/use-transactions', () => {
  const mutation = () => ({ mutate: jest.fn() });
  return {
    usePaginatedTransactions: () => ({ transactions: [], totalCount: 0 }),
    useMonthlyDailyTotals: () => ({ dailyTotals: [mockDay], dailyMap: { [mockDay.date]: mockDay } }),
    useDateRangeTotals: () => ({}),
    useAllRecurringTransactions: () => ({ transactions: [] }),
    useTransaction: () => ({
      transaction: mockParams.id && {
        accountId: 'a', merchant: 'Groceries', category: 'Groceries', amount: 100, type: 'expense',
        date: new Date(2026, 11, 27, 0, 1).toISOString(),
      },
    }),
    useCreateTransaction: () => ({ mutate: mockCreate }),
    useUpdateTransaction: () => ({ mutate: mockUpdate }),
    useBulkDeleteTransactions: mutation,
    useBulkUpdateAccount: mutation,
    useBulkUpdateCategory: mutation,
    useToggleRecurringTransaction: mutation,
    useDeleteRecurringTransaction: mutation,
    useCreateRecurringTransaction: mutation,
    useDeleteTransaction: mutation,
  };
});
jest.mock('@/hooks/use-accounts', () => ({ useAccounts: () => ({ accounts: [mockAccount] }) }));
jest.mock('@/hooks/use-safe-insets', () => ({ useSafeInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@/hooks/use-budget', () => ({ useCategories: () => ({ categories: [] }) }));
jest.mock('@/hooks/use-tags', () => ({ useTags: () => ({ tags: [] }) }));
jest.mock('@/components/ui', () => ({
  Text: require('react-native').Text,
  Header: ({ rightNode }: { rightNode: ReactNode }) => rightNode,
  DatePickerModal: require('@/components/ui/DatePickerModal').DatePickerModal,
  useToast: () => ({ showToast: jest.fn() }),
  useAlert: () => ({ showAlert: jest.fn() }),
}));
jest.mock('@/components/modals/ReviewQueueModal', () => ({}));
jest.mock('@/components/modals/TransactionFilterModal', () => ({}));
jest.mock('@/components/modals/VoiceTransactionModal', () => ({ VoiceTransactionModal: () => null }));
jest.mock('@/store/useSmsStore', () => ({ useSmsStore: () => 0 }));
jest.mock('@/store/use-network-store', () => ({ useNetworkStore: () => true }));
jest.mock('@/services/database/recurring-dao', () => ({}));
jest.mock('@/services/api/ai.api', () => ({}));
jest.mock('@/services/notifications/alert-engine', () => ({}));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@expo/vector-icons', () => ({ MaterialIcons: () => null }));
jest.mock('react-native-keyboard-aware-scroll-view', () => ({
  KeyboardAwareScrollView: require('react-native').ScrollView,
}));

beforeEach(() => {
  jest.useFakeTimers({ now: new Date(2026, 11, 27, 0, 3) });
  mockParams = {};
});
afterEach(() => {
  jest.useRealTimers();
});

it('shows all flows on the selected day and carries it through the floating Add button to Save', async () => {
  const tabs = await render(<TabsLayout />);
  await fireEvent.press(screen.getByLabelText('Switch to calendar view'));
  await fireEvent.press(screen.getByLabelText('2026-12-26, 5 transactions'));
  expect(screen.getByText('-₹382')).toBeTruthy();
  expect(screen.getByText('+₹580')).toBeTruthy();
  expect(screen.getByText('↔₹150')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Add transaction'));
  expect(mockNavigate).toHaveBeenCalledWith({
    pathname: '/add-transaction', params: { date: '2026-12-26' },
  });
  mockParams = mockNavigate.mock.calls[0][0].params;
  await tabs.unmount();
  await render(<AddTransactionScreen />);
  expect(screen.getByText('2026-12-26')).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('0.00'), '100');
  await fireEvent.press(screen.getByText('Save Transaction'));
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(getTransactionDay(mockCreate.mock.calls[0][0].date)).toBe('2026-12-26');
});

it('opens a midnight entry on its local date and saves a change to Yesterday', async () => {
  mockParams = { id: 't' };
  await render(<AddTransactionScreen />);
  await fireEvent.press(screen.getByText('2026-12-27'));
  await fireEvent.press(screen.getByText('Yesterday'));
  await fireEvent.press(screen.getByText('Save Changes'));
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(getTransactionDay(mockUpdate.mock.calls[0][1].date)).toBe('2026-12-26');
});
