import type { ParsedTransaction } from '@/modules/sms/types';
import { useSmsStore } from '@/store/useSmsStore';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { SmsTransactionPromptModal } from './SmsTransactionPromptModal';

const mockShowToast = jest.fn();
const mockAccounts = [
  { id: 'a1', name: 'Main', type: 'savings', balance: 1250 },
  { id: 'a2', name: 'Business', type: 'current', balance: 7550 },
];
const mockInvalidateQueries = jest.fn().mockResolvedValue(undefined);
const mockImportPending = jest.fn<Promise<number>, [string[]?, Record<string, string>?]>();
const mockDismissPending = jest.fn<Promise<void>, [string[]?]>();

jest.mock('@expo/vector-icons', () => {
  const { createElement } = require('react');
  const { Text } = require('react-native');
  return {
    MaterialIcons: ({ name }: { name: string }) => createElement(Text, null, name),
  };
});

jest.mock('@/components/ui', () => {
  const { Text } = require('react-native');
  return {
    Text,
    useToast: () => ({ showToast: mockShowToast }),
  };
});

jest.mock('@/theme', () => {
  const actual = jest.requireActual('@/theme');
  return {
    ...actual,
    useTheme: () => ({ theme: 'light', colors: actual.lightTheme }),
  };
});

jest.mock('@/hooks/use-accounts', () => ({
  useAccounts: () => ({ accounts: mockAccounts }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({
    invalidateQueries: mockInvalidateQueries,
  }),
}));

jest.mock('@/hooks/use-financial-health', () => ({
  invalidateAnalyticsAndHealthQueries: jest.fn(),
}));

jest.mock('@/modules/notifications/services/notificationLedgerService', () => ({
  normalizeNotificationMask: (mask?: string) => (mask ? mask.replace(/\D/g, '').slice(-4) : ''),
  resolveTargetAccountPreview: (tx: ParsedTransaction, _accounts: unknown, override?: string) => ({
    account: mockAccounts.find((account) => account.id === override),
    requiresSelection: tx.bank === 'Bank / UPI' && !override,
    reason: 'will_create',
    willCreateAccountName: tx.bank || 'Primary Bank Account',
  }),
}));

jest.mock('@/store/useSmsStore', () => {
  const { create } = require('zustand');
  return {
    useSmsStore: create(() => ({
      pendingTransactions: [] as ParsedTransaction[],
      isPromptVisible: false,
      importPendingTransactions: mockImportPending,
      dismissPendingTransactions: mockDismissPending,
    })),
  };
});

const makeParsedTx = (overrides: Partial<ParsedTransaction> = {}): ParsedTransaction => ({
  id: 'tx-1',
  smsId: 'notif-1',
  amount: 250,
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

describe('SmsTransactionPromptModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockImportPending.mockResolvedValue(1);
    mockDismissPending.mockResolvedValue(undefined);
    useSmsStore.setState({
      pendingTransactions: [],
      isPromptVisible: true,
      importPendingTransactions: mockImportPending,
      dismissPendingTransactions: mockDismissPending,
    });
  });

  it('preserves user deselections when new pending transactions arrive and enters locked processing state on submit', async () => {
    const tx1 = makeParsedTx({ id: 'tx-1', merchant: 'Swiggy', amount: 250 });
    const tx2 = makeParsedTx({ id: 'tx-2', merchant: 'Uber', amount: 180 });
    const tx3 = makeParsedTx({ id: 'tx-3', merchant: 'Blinkit', amount: 420 });

    mockImportPending.mockResolvedValueOnce(2);

    useSmsStore.setState({ pendingTransactions: [tx1, tx2] });
    const onDismiss = jest.fn();

    await render(<SmsTransactionPromptModal visible={true} onDismiss={onDismiss} />);

    expect(screen.getByText('Fetch All (2)')).toBeTruthy();

    // User unchecks tx-1 (Swiggy)
    await fireEvent.press(screen.getByText('Swiggy'));
    expect(screen.getByText('Fetch Selected (1)')).toBeTruthy();

    // New transaction tx-3 arrives while modal is open
    await act(async () => {
      useSmsStore.setState({ pendingTransactions: [tx1, tx2, tx3] });
    });

    // tx-1 stays unchecked, tx-2 stays checked, tx-3 auto-checked -> 2 selected
    expect(screen.getByText('Fetch Selected (2)')).toBeTruthy();

    const submitLabel = screen.getByText('Fetch Selected (2)');
    await fireEvent.press(submitLabel);

    expect(mockImportPending).toHaveBeenCalledTimes(1);
    expect(mockImportPending).toHaveBeenCalledWith(['tx-2', 'tx-3'], {});
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('ignores concurrent second tap via synchronous submit guard while import is in flight', async () => {
    const tx1 = makeParsedTx({ id: 'tx-1', merchant: 'Swiggy', amount: 250 });
    mockImportPending.mockImplementation(
      () =>
        new Promise<number>((resolve) => {
          setTimeout(() => resolve(1), 20);
        })
    );

    useSmsStore.setState({ pendingTransactions: [tx1] });
    const onDismiss = jest.fn();

    await render(<SmsTransactionPromptModal visible={true} onDismiss={onDismiss} />);

    const submitLabel = screen.getByText('Fetch All (1)');
    let currentFiber: {
      memoizedProps?: { onPress?: () => Promise<void> };
      return?: unknown;
    } | null = (submitLabel as unknown as { unstable_fiber?: typeof currentFiber }).unstable_fiber ?? null;
    while (currentFiber && typeof currentFiber.memoizedProps?.onPress !== 'function') {
      currentFiber = currentFiber.return as typeof currentFiber;
    }
    const handlePress = currentFiber?.memoizedProps?.onPress;
    expect(typeof handlePress).toBe('function');

    await act(async () => {
      await Promise.all([handlePress?.(), handlePress?.()]);
    });

    expect(mockImportPending).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('asks for the account on an ambiguous alert and hides Check as a merchant', async () => {
    const tx = makeParsedTx({ merchant: 'Check', bank: 'Bank / UPI', accountMask: 'XXXX' });
    useSmsStore.setState({ pendingTransactions: [tx] });
    await render(<SmsTransactionPromptModal visible={true} onDismiss={jest.fn()} />);
    expect(screen.queryByText('Check')).toBeNull();
    expect(screen.getByText('Food & Dining')).toBeTruthy();
    await fireEvent.press(screen.getByText('Fetch All (1)'));
    expect(mockImportPending).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByText('Business'));
    await fireEvent.press(screen.getByText('Fetch All (1)'));
    expect(mockImportPending).toHaveBeenCalledWith(['tx-1'], { 'tx-1': 'a2' });
  });
});
