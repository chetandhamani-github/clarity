jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: jest.fn(),
    hasPlayServices: jest.fn(),
    signIn: jest.fn(),
    signOut: jest.fn(),
  },
  statusCodes: {
    SIGN_IN_CANCELLED: 'SIGN_IN_CANCELLED',
    IN_PROGRESS: 'IN_PROGRESS',
    PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
  },
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

import { SplitwiseSyncService } from '../services/SplitwiseSyncService';
import { syncSplitwiseData } from '@/services/api/splitwise.api';
import { getDatabase } from '@/services/database';
import { useAuthStore } from '@/store/use-auth-store';
import { SplitwiseRepository } from '../database/splitwise.repository';
import { CURRENT_USER_ID } from '../types/splitwise.types';

jest.mock('@/services/api/splitwise.api', () => ({
  syncSplitwiseData: jest.fn(),
}));

jest.mock('@/services/database', () => ({
  getDatabase: jest.fn(),
}));

jest.mock('@/lib/storage', () => ({
  mmkv: {
    getString: jest.fn(() => undefined),
    set: jest.fn(),
  },
}));

jest.mock('../database/splitwise.repository', () => ({
  SplitwiseRepository: {
    ensureSchema: jest.fn().mockResolvedValue(undefined),
    getAllPeople: jest.fn().mockResolvedValue([]),
    getAllDebts: jest.fn().mockResolvedValue([]),
    getAllSettlements: jest.fn().mockResolvedValue([]),
    getAllGroups: jest.fn().mockResolvedValue([]),
    getAllExpenses: jest.fn().mockResolvedValue([]),
  },
  getDeletedRecords: jest.fn(() => []),
  removeConfirmedDeletedRecords: jest.fn(),
}));

describe('SplitwiseSyncService collaborative group identity mapping', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useAuthStore.setState({
      user: {
        id: 'u-bob',
        email: 'bob@gmail.com',
        name: 'Bob',
        createdAt: '2026-11-26T00:00:00Z',
      },
      token: 'token-bob',
      isAuthenticated: true,
    });
  });

  it('pushes member emails and maps incoming shared group/expenses to current_user by email', async () => {
    const runAsync = jest.fn().mockResolvedValue(undefined);
    const getFirstAsync = jest.fn().mockResolvedValue(null);
    (getDatabase as jest.Mock).mockReturnValue({
      runAsync,
      getFirstAsync,
      withTransactionAsync: async (fn: () => Promise<void>) => fn(),
    });

    (SplitwiseRepository.getAllPeople as jest.Mock).mockResolvedValue([]);
    (SplitwiseRepository.getAllGroups as jest.Mock).mockResolvedValue([
      {
        id: 'g-local',
        name: 'Local Lunch',
        currency: 'INR',
        isArchived: false,
        createdAt: '2026-11-26T00:00:00Z',
        members: [{ id: 'gm-1', groupId: 'g-local', personId: CURRENT_USER_ID, role: 'admin', joinedAt: '2026-11-26T00:00:00Z' }],
      },
    ]);

    (syncSplitwiseData as jest.Mock).mockResolvedValue({
      success: true,
      syncedAt: '2026-11-26T08:00:00Z',
      people: [],
      debts: [],
      settlements: [],
      groups: [
        {
          id: 'g-trip',
          name: 'Goa Trip',
          currency: 'INR',
          members: [
            { personId: 'user_alice@gmail.com', email: 'alice@gmail.com', name: 'Alice', role: 'admin' },
            { personId: 'p-bob-on-alice', email: 'bob@gmail.com', name: 'Bob', role: 'member' },
          ],
          createdAt: '2026-11-26T07:00:00Z',
          updatedAt: '2026-11-26T07:00:00Z',
        },
      ],
      expenses: [
        {
          id: 'exp-1',
          groupId: 'g-trip',
          payerId: 'user_alice@gmail.com',
          payerEmail: 'alice@gmail.com',
          payerName: 'Alice',
          description: 'Hotel',
          amount: 4000,
          currency: 'INR',
          splitType: 'EQUAL',
          splits: [
            {
              id: 'sp-1',
              personId: 'user_alice@gmail.com',
              personEmail: 'alice@gmail.com',
              personName: 'Alice',
              paidAmount: 4000,
              owedAmount: 2000,
              isPaid: true,
            },
            {
              id: 'sp-2',
              personId: 'p-bob-on-alice',
              personEmail: 'bob@gmail.com',
              personName: 'Bob',
              paidAmount: 0,
              owedAmount: 2000,
              isPaid: false,
            },
          ],
        },
      ],
      confirmedIds: ['g-local'],
    });

    const result = await SplitwiseSyncService.getInstance().syncWithCloud();

    expect(result.success).toBe(true);
    expect(result.appliedCount.groups).toBe(1);
    expect(result.appliedCount.expenses).toBe(1);

    // Pushed group included current user's email & name
    expect(syncSplitwiseData).toHaveBeenCalledWith(
      expect.objectContaining({
        groups: [
          expect.objectContaining({
            id: 'g-local',
            members: [
              expect.objectContaining({
                personId: CURRENT_USER_ID,
                email: 'bob@gmail.com',
                name: 'Bob',
              }),
            ],
          }),
        ],
      })
    );

    // Bob's split was mapped to local CURRENT_USER_ID while Alice was created/linked by email
    expect(runAsync).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO splitwise_people'),
      ['user_alice@gmail.com', 'Alice', 'alice@gmail.com', expect.any(String)]
    );
    expect(runAsync).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO splitwise_group_members'),
      ['g-trip_current_user', 'g-trip', CURRENT_USER_ID, 'member', '2026-11-26T07:00:00Z']
    );
    expect(runAsync).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO splitwise_expense_splits'),
      ['sp-2', 'exp-1', CURRENT_USER_ID, 0, 2000, null, null, 0, expect.any(String)]
    );
  });

  it('guards server sync with LWW timestamps, skips self in people, dedups email, and deletes group settlements on group delete', async () => {
    const runAsync = jest.fn().mockResolvedValue(undefined);
    const getFirstAsync = jest.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM splitwise_groups WHERE id = ?') && params?.[0] === 'g-stale') {
        return { updated_at: '2026-12-28T10:00:00Z', created_at: '2026-12-20T00:00:00Z' };
      }
      if (sql.includes('LOWER(email) = ?') && params?.[0] === 'alice@gmail.com') {
        return { id: 'local-alice', updated_at: '2026-12-28T10:00:00Z', created_at: '2026-12-20T00:00:00Z' };
      }
      return null;
    });

    (getDatabase as jest.Mock).mockReturnValue({
      runAsync,
      getFirstAsync,
      withTransactionAsync: async (fn: () => Promise<void>) => fn(),
    });

    (syncSplitwiseData as jest.Mock).mockResolvedValue({
      success: true,
      syncedAt: '2026-12-28T12:00:00Z',
      people: [
        { id: 'remote-bob', name: 'Bob', email: 'bob@gmail.com', createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-28T11:00:00Z' },
        { id: 'remote-alice', name: 'Alice Old', email: 'alice@gmail.com', createdAt: '2026-12-20T00:00:00Z', updatedAt: '2026-12-21T00:00:00Z' },
      ],
      debts: [
        {
          id: 'd-alice-no-email',
          personId: 'remote-alice',
          amount: 500,
          type: 'OWE_ME',
          description: 'Coffee',
          createdAt: '2026-12-28T10:30:00Z',
          updatedAt: '2026-12-28T10:30:00Z',
        },
      ],
      settlements: [],
      groups: [
        { id: 'g-stale', name: 'Old Group Name', updatedAt: '2026-12-21T00:00:00Z', createdAt: '2026-12-20T00:00:00Z', members: [{ personId: 'remote-alice', email: 'alice@gmail.com' }] },
        { id: 'g-deleted', isDeleted: true },
      ],
      expenses: [],
      confirmedIds: [],
    });

    const result = await SplitwiseSyncService.getInstance().syncWithCloud();
    expect(result.success).toBe(true);
    expect(result.appliedCount.people).toBe(0);
    expect(result.appliedCount.groups).toBe(1);
    expect(result.appliedCount.debts).toBe(1);

    // Self and stale email-matched Alice must not insert duplicate rows or overwrite newer local Alice
    expect(runAsync).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO splitwise_people'), expect.anything());
    expect(runAsync).not.toHaveBeenCalledWith(expect.stringContaining('UPDATE splitwise_people'), expect.anything());

    // Debt referencing remote-alice without email must reuse cached local-alice
    expect(runAsync).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO splitwise_debts'),
      ['d-alice-no-email', 'local-alice', 500, 'OWE_ME', 'Coffee', null, '2026-12-28T10:30:00Z', '2026-12-28T10:30:00Z']
    );

    // Stale group must not overwrite local group or replace its members
    expect(runAsync).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO splitwise_groups'), expect.anything());
    expect(runAsync).not.toHaveBeenCalledWith('DELETE FROM splitwise_group_members WHERE group_id = ?', ['g-stale']);

    // Deleted group must clean up its settlements
    expect(runAsync).toHaveBeenCalledWith('DELETE FROM splitwise_settlements WHERE group_id = ?', ['g-deleted']);
  });

  it('compares SQLite datetime("now") and fractional ISO timestamps numerically for LWW', async () => {
    const runAsync = jest.fn().mockResolvedValue(undefined);
    const getFirstAsync = jest.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('FROM splitwise_debts WHERE id = ?') && params?.[0] === 'd-space-newer') {
        return { updated_at: '2026-12-28 09:00:00', created_at: '2026-12-28 09:00:00' };
      }
      if (sql.includes('FROM splitwise_debts WHERE id = ?') && params?.[0] === 'd-ms-older') {
        return { updated_at: '2026-12-28T09:00:00Z', created_at: '2026-12-28T09:00:00Z' };
      }
      return null;
    });

    (getDatabase as jest.Mock).mockReturnValue({
      runAsync,
      getFirstAsync,
      withTransactionAsync: async (fn: () => Promise<void>) => fn(),
    });

    (syncSplitwiseData as jest.Mock).mockResolvedValue({
      success: true,
      syncedAt: '2026-12-28T12:00:00Z',
      people: [],
      debts: [
        { id: 'd-space-newer', personId: 'p1', amount: 100, type: 'OWE_ME', description: 'Stale ISO', createdAt: '2026-12-28T08:00:00Z', updatedAt: '2026-12-28T08:00:00Z' },
        { id: 'd-ms-older', personId: 'p1', amount: 200, type: 'OWE_ME', description: 'Newer ms', createdAt: '2026-12-28T09:00:00.500Z', updatedAt: '2026-12-28T09:00:00.500Z' },
      ],
      settlements: [],
      groups: [],
      expenses: [],
      confirmedIds: [],
    });

    const result = await SplitwiseSyncService.getInstance().syncWithCloud();
    expect(result.appliedCount.debts).toBe(1);
    expect(runAsync).not.toHaveBeenCalledWith(expect.stringContaining('INSERT INTO splitwise_debts'), expect.arrayContaining(['d-space-newer']));
    expect(runAsync).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO splitwise_debts'), expect.arrayContaining(['d-ms-older']));
  });
});
