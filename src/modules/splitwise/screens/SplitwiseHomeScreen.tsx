import { Header, SplitwiseSkeleton, Text } from '@/components/ui';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import { mmkv } from '@/lib/storage';
import { useAppStore } from '@/store/use-app-store';
import { useAuthStore } from '@/store/use-auth-store';
import { radius, typography, useTheme } from '@/theme';
import { formatCurrencyPrivacy, parseDateSafely } from '@/utils/format';
import { MaterialIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  DeviceEventEmitter,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SplitwiseRepository } from '../database/splitwise.repository';
import {
  BalanceCalculator,
  DetailedPersonBalance,
} from '../services/BalanceCalculator';
import { SplitwiseSyncService } from '../services/SplitwiseSyncService';
import { useSplitwiseStore } from '../store/splitwise.store';
import type {
  SplitwiseActivityItem,
} from '../types/splitwise.types';

type FilterTab = 'ALL' | 'OWE_ME' | 'I_OWE' | 'SETTLED';

const SPLITWISE_AUTH_PROMPT_SEEN_KEY = 'clarity_splitwise_auth_prompt_seen';

export interface SplitwiseHomeScreenProps {
  isMainTab?: boolean;
}

export function SplitwiseHomeScreen({ isMainTab = false }: SplitwiseHomeScreenProps = {}) {
  const { colors } = useTheme();
  const insets = useSafeInsets();
  const router = useRouter();
  const { hideBalances } = useAppStore();
  const {
    isAuthenticated,
    isLoading: isAuthLoading,
    error: authError,
    signInWithGoogle,
  } = useAuthStore();

  const {
    people,
    debts,
    settlements,
    groups,
    expenses,
    isLoading,
    loadAllData,
  } = useSplitwiseStore();

  const [refreshing, setRefreshing] = useState(false);
  const [mainView, setMainView] = useState<'GROUPS' | 'FRIENDS'>('GROUPS');
  const [activeTab, setActiveTab] = useState<FilterTab>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [groupSearchQuery, setGroupSearchQuery] = useState('');
  const [recentActivities, setRecentActivities] = useState<SplitwiseActivityItem[]>([]);
  const [showChooserModal, setShowChooserModal] = useState(false);
  const [allowOfflineGuest, setAllowOfflineGuest] = useState<boolean>(
    () => mmkv.getString(SPLITWISE_AUTH_PROMPT_SEEN_KEY) === 'true'
  );

  const markAuthPromptSeen = useCallback(() => {
    try {
      mmkv.set(SPLITWISE_AUTH_PROMPT_SEEN_KEY, 'true');
    } catch {
      // Ignore MMKV persistence error
    }
    setAllowOfflineGuest(true);
  }, []);

  useEffect(() => {
    if (isAuthenticated && !allowOfflineGuest) {
      markAuthPromptSeen();
    }
  }, [isAuthenticated, allowOfflineGuest, markAuthPromptSeen]);

  // Load activity history
  const loadRecentActivities = useCallback(async () => {
    try {
      const activities = await SplitwiseRepository.getAllActivityHistory(10);
      setRecentActivities(activities);
    } catch {
      // Ignore
    }
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      loadAllData(),
      loadRecentActivities(),
      ...(isAuthenticated
        ? [SplitwiseSyncService.getInstance().syncWithCloud().catch(() => {})]
        : []),
    ]);
    setRefreshing(false);
  }, [isAuthenticated, loadAllData, loadRecentActivities]);

  useEffect(() => {
    if (!isAuthenticated && !allowOfflineGuest) {
      return;
    }
    handleRefresh();
    const subscription = DeviceEventEmitter.addListener('splitwiseUpdated', () => {
      loadAllData();
      loadRecentActivities();
    });
    return () => {
      subscription.remove();
    };
  }, [isAuthenticated, allowOfflineGuest, handleRefresh, loadAllData, loadRecentActivities]);

  // Overall summary calculated safely with pure functions including shared expenses
  const overallSummary = useMemo(() => {
    return BalanceCalculator.calculateOverallSummary(people, debts, settlements, expenses);
  }, [people, debts, settlements, expenses]);

  // Person balances calculated with pure functions including shared expenses
  const allPersonBalances = useMemo(() => {
    return BalanceCalculator.calculatePeopleBalances(people, debts, settlements, expenses);
  }, [people, debts, settlements, expenses]);

  // Filtered person balances
  const filteredPersonBalances = useMemo(() => {
    let list = allPersonBalances;

    if (activeTab === 'OWE_ME') {
      list = list.filter((p) => p.status === 'OWED_TO_ME');
    } else if (activeTab === 'I_OWE') {
      list = list.filter((p) => p.status === 'YOU_OWE');
    } else if (activeTab === 'SETTLED') {
      list = list.filter((p) => p.status === 'SETTLED');
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((p) => (p.personName || '').toLowerCase().includes(q));
    }

    return list;
  }, [allPersonBalances, activeTab, searchQuery]);

  const filteredGroups = useMemo(() => {
    if (!groupSearchQuery.trim()) return groups;
    const q = groupSearchQuery.toLowerCase().trim();
    return groups.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.description && g.description.toLowerCase().includes(q))
    );
  }, [groups, groupSearchQuery]);

  const openAction = (type: 'EXPENSE' | 'GROUP' | 'PERSON' | 'DEBT' | 'SETTLEMENT') => {
    setShowChooserModal(false);
    if (type === 'EXPENSE') {
      router.navigate('/(app)/add-splitwise-expense');
    } else if (type === 'GROUP') {
      router.navigate('/(app)/add-splitwise-group');
    } else if (type === 'PERSON') {
      router.navigate('/(app)/add-splitwise-person');
    } else if (type === 'DEBT') {
      router.navigate('/(app)/add-splitwise-debt');
    } else if (type === 'SETTLEMENT') {
      router.navigate('/(app)/add-splitwise-settlement');
    }
  };

  const netBalance = overallSummary.netBalance;
  const isNetOwed = netBalance > 0;
  const isNetOwe = netBalance < 0;
  const netColor = isNetOwed ? '#10b981' : isNetOwe ? '#ef4444' : colors.onSurface;

  if (!isAuthenticated && !allowOfflineGuest) {
    return (
      <View
        style={[
          styles.container,
          {
            backgroundColor: colors.background,
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
          },
          isMainTab && styles.pb0,
        ]}
      >
        <Header
          title="Splitwise & Shared"
          showBack={!isMainTab}
          isMainTab={isMainTab}
          leftNode={
            isMainTab ? (
              <TouchableOpacity style={styles.avatarButton} onPress={() => router.navigate('/settings')}>
                <View style={[styles.avatarFallback, { backgroundColor: colors.primaryContainer }]}>
                  <MaterialIcons name="person" size={20} color={colors.onPrimaryContainer} />
                </View>
              </TouchableOpacity>
            ) : undefined
          }
        />

        <View style={styles.authGateContainer}>
          <View
            style={[
              styles.authGateCard,
              {
                backgroundColor: colors.surfaceContainerLow,
                borderColor: colors.outlineVariant,
              },
            ]}
          >
            <View
              style={[
                styles.authGateIconCircle,
                { backgroundColor: colors.primaryContainer },
              ]}
            >
              <MaterialIcons name="group" size={32} color={colors.onPrimaryContainer} />
            </View>
            <Text style={[styles.authGateTitle, { color: colors.onSurface }]}>
              Sign in to Splitwise & Shared
            </Text>
            <Text style={[styles.authGateSubtitle, { color: colors.onSurfaceVariant }]}>
              Sign in with Google to link your friends&apos; debts and shared expenses to your account so they sync across devices and restores.
            </Text>

            {authError ? (
              <Text style={[styles.authGateError, { color: colors.error }]}>
                {authError}
              </Text>
            ) : null}

            <TouchableOpacity
              style={[
                styles.authGateButton,
                { backgroundColor: colors.primary },
                isAuthLoading && styles.authGateButtonDisabled,
              ]}
              onPress={async () => {
                const res = await signInWithGoogle();
                if (res.success) {
                  markAuthPromptSeen();
                }
              }}
              disabled={isAuthLoading}
              activeOpacity={0.85}
            >
              {isAuthLoading ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <>
                  <MaterialIcons name="login" size={18} color={colors.onPrimary} />
                  <Text style={[styles.authGateButtonText, { color: colors.onPrimary }]}>
                    Continue with Google
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.authGateSecondaryButton}
              onPress={markAuthPromptSeen}
              disabled={isAuthLoading}
              activeOpacity={0.75}
            >
              <Text style={[styles.authGateSecondaryText, { color: colors.onSurfaceVariant }]}>
                Continue offline (local only)
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        },
        isMainTab && styles.pb0,
      ]}
    >
      <Header
        title="Splitwise & Shared"
        showBack={!isMainTab}
        isMainTab={isMainTab}
        leftNode={
          isMainTab ? (
            <TouchableOpacity style={styles.avatarButton} onPress={() => router.navigate('/settings')}>
              <View style={[styles.avatarFallback, { backgroundColor: colors.primaryContainer }]}>
                <MaterialIcons name="person" size={20} color={colors.onPrimaryContainer} />
              </View>
            </TouchableOpacity>
          ) : undefined
        }
        rightNode={
          <TouchableOpacity
            style={[styles.headerAddBtn, { backgroundColor: colors.surfaceContainerLow }]}
            onPress={() => setShowChooserModal(true)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <MaterialIcons name="add" size={22} color={colors.onSurface} />
          </TouchableOpacity>
        }
      />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: isMainTab ? insets.bottom + 120 : insets.bottom + 64 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing || isLoading}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        {!isAuthenticated && allowOfflineGuest && (
          <View
            style={[
              styles.offlineSyncBanner,
              {
                backgroundColor: colors.primaryContainer,
                borderColor: colors.outlineVariant,
              },
            ]}
          >
            <MaterialIcons name="cloud-off" size={18} color={colors.onPrimaryContainer} />
            <Text style={[styles.offlineSyncBannerText, { color: colors.onPrimaryContainer }]}>
              Local mode — Sign in to sync across devices
            </Text>
            <TouchableOpacity
              style={[styles.offlineSyncBtn, { backgroundColor: colors.primary }]}
              onPress={() => {
                signInWithGoogle();
              }}
              disabled={isAuthLoading}
              activeOpacity={0.85}
            >
              {isAuthLoading ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <Text style={[styles.offlineSyncBtnText, { color: colors.onPrimary }]}>
                  Sign In
                </Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {isLoading && people.length === 0 && groups.length === 0 && debts.length === 0 ? (
          <SplitwiseSkeleton />
        ) : (
          <>
            {/* HERO BANNER CARD */}
        <View
          style={[
            styles.heroCard,
            {
              backgroundColor: colors.surfaceContainerLow,
              borderColor: colors.outlineVariant,
            },
          ]}
        >
          <View style={styles.heroTopRow}>
            <View style={styles.heroLeftCol}>
              <Text style={[styles.heroSubLabel, { color: colors.onSurfaceVariant }]}>
                OVERALL NET BALANCE
              </Text>
              <Text
                style={[styles.heroMainAmount, { color: netColor }]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {isNetOwed ? '+' : ''}
                {formatCurrencyPrivacy(netBalance, false, hideBalances)}
              </Text>
            </View>

            <View
              style={[
                styles.peopleCountBadge,
                { backgroundColor: colors.surfaceContainerHigh },
              ]}
            >
              <MaterialIcons name="people" size={16} color={colors.primary} />
              <Text style={[styles.peopleCountText, { color: colors.onSurface }]}>
                {overallSummary.totalPeopleCount} {overallSummary.totalPeopleCount === 1 ? 'Friend' : 'Friends'}
              </Text>
            </View>
          </View>

          {/* Sub Metrics: Receivable vs Payable */}
          <View style={[styles.heroDivider, { backgroundColor: colors.outlineVariant }]} />

          <View style={styles.heroMetricsGrid}>
            {/* Total Receivable */}
            <View style={styles.metricColumn}>
              <View style={styles.metricLabelRow}>
                <View style={[styles.miniDot, styles.positiveBg]} />
                <Text style={[styles.metricLabel, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                  Total Receivable
                </Text>
              </View>
              <Text
                style={[styles.metricAmount, styles.positiveText]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                +{formatCurrencyPrivacy(overallSummary.remainingReceivable, false, hideBalances)}
              </Text>
              <Text style={[styles.metricSubtext, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                Owed to you
              </Text>
            </View>

            <View style={[styles.verticalDivider, { backgroundColor: colors.outlineVariant }]} />

            {/* Total Payable */}
            <View style={styles.metricColumn}>
              <View style={styles.metricLabelRow}>
                <View style={[styles.miniDot, styles.negativeBg]} />
                <Text style={[styles.metricLabel, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                  Total Payable
                </Text>
              </View>
              <Text
                style={[styles.metricAmount, styles.negativeText]}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                -{formatCurrencyPrivacy(overallSummary.remainingPayable, false, hideBalances)}
              </Text>
              <Text style={[styles.metricSubtext, { color: colors.onSurfaceVariant }]} numberOfLines={1}>
                You owe
              </Text>
            </View>
          </View>
        </View>

        {/* QUICK ACTION BUTTONS */}
        <View style={styles.quickActionRow}>
          <TouchableOpacity
            style={[styles.quickActionBtn, { backgroundColor: colors.primary }]}
            onPress={() => openAction('EXPENSE')}
            activeOpacity={0.85}
          >
            <MaterialIcons name="receipt-long" size={18} color={colors.onPrimary} />
            <Text style={[styles.quickActionBtnText, { color: colors.onPrimary }]}>
              Split Expense
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.quickActionBtn,
              styles.borderWidth1,
              {
                backgroundColor: colors.surfaceContainerHigh,
                borderColor: colors.outlineVariant,
              },
            ]}
            onPress={() => openAction('GROUP')}
            activeOpacity={0.85}
          >
            <MaterialIcons name="group-add" size={18} color={colors.primary} />
            <Text style={[styles.quickActionBtnText, { color: colors.onSurface }]}>
              + Group
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.quickActionBtnSmall,
              styles.borderWidth1,
              {
                backgroundColor: colors.surfaceContainerLow,
                borderColor: colors.outlineVariant,
              },
            ]}
            onPress={() => openAction('SETTLEMENT')}
            activeOpacity={0.85}
          >
            <MaterialIcons name="handshake" size={18} color={colors.primary} />
          </TouchableOpacity>
        </View>

        {/* VIEW SEGMENT CONTROL: GROUPS vs FRIENDS */}
        <View
          style={[
            styles.viewSegmentControl,
            {
              backgroundColor: colors.surfaceContainerHigh,
              borderColor: colors.outlineVariant,
            },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.segmentBtn,
              mainView === 'GROUPS' && [
                styles.activeSegmentBtn,
                { backgroundColor: colors.surfaceContainerLowest },
              ],
            ]}
            onPress={() => setMainView('GROUPS')}
          >
            <MaterialIcons
              name="groups"
              size={18}
              color={mainView === 'GROUPS' ? colors.primary : colors.onSurfaceVariant}
            />
            <Text
              style={[
                styles.segmentBtnText,
                { color: mainView === 'GROUPS' ? colors.onSurface : colors.onSurfaceVariant },
                mainView === 'GROUPS' ? styles.fontBold : styles.fontSemiBold,
              ]}
            >
              Groups ({groups.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.segmentBtn,
              mainView === 'FRIENDS' && [
                styles.activeSegmentBtn,
                { backgroundColor: colors.surfaceContainerLowest },
              ],
            ]}
            onPress={() => setMainView('FRIENDS')}
          >
            <MaterialIcons
              name="people"
              size={18}
              color={mainView === 'FRIENDS' ? colors.primary : colors.onSurfaceVariant}
            />
            <Text
              style={[
                styles.segmentBtnText,
                { color: mainView === 'FRIENDS' ? colors.onSurface : colors.onSurfaceVariant },
                mainView === 'FRIENDS' ? styles.fontBold : styles.fontSemiBold,
              ]}
            >
              Friends ({overallSummary.totalPeopleCount})
            </Text>
          </TouchableOpacity>
        </View>

        {/* GROUPS TAB VIEW */}
        {mainView === 'GROUPS' && (
          <View>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.onSurface }]}>
                Your Groups
              </Text>
              <TouchableOpacity onPress={() => openAction('GROUP')}>
                <Text style={[styles.createGroupLink, { color: colors.primary }]}>
                  + Create Group
                </Text>
              </TouchableOpacity>
            </View>

            {/* Groups Search Bar */}
            {groups.length > 3 && (
              <View
                style={[
                  styles.searchBar,
                  {
                    backgroundColor: colors.surfaceContainerLow,
                    borderColor: colors.outlineVariant,
                  },
                ]}
              >
                <MaterialIcons name="search" size={20} color={colors.onSurfaceVariant} />
                <TextInput
                  style={[styles.searchInput, { color: colors.onSurface }]}
                  placeholder="Search groups..."
                  placeholderTextColor={colors.onSurfaceVariant}
                  value={groupSearchQuery}
                  onChangeText={setGroupSearchQuery}
                />
                {groupSearchQuery.length > 0 && (
                  <TouchableOpacity onPress={() => setGroupSearchQuery('')}>
                    <MaterialIcons name="close" size={18} color={colors.onSurfaceVariant} />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {filteredGroups.length === 0 ? (
              <View
                style={[
                  styles.emptyContainer,
                  styles.emptyGroupsCard,
                  {
                    backgroundColor: colors.surfaceContainerLow,
                    borderColor: colors.outlineVariant,
                    borderRadius: radius.xl,
                  },
                ]}
              >
                <View style={[styles.emptyIconCircle, { backgroundColor: colors.surfaceContainerHigh }]}>
                  <MaterialIcons name="groups" size={32} color={colors.primary} />
                </View>
                <Text style={[styles.emptyTitle, { color: colors.onSurface }]}>
                  {groups.length === 0 ? 'No groups yet' : 'No matching groups'}
                </Text>
                <Text style={[styles.emptySubtitle, { color: colors.onSurfaceVariant }]}>
                  {groups.length === 0
                    ? 'Create a group for trips, roommates, or outings to easily split bills across multiple people.'
                    : 'Try adjusting your search query.'}
                </Text>
                {groups.length === 0 && (
                  <TouchableOpacity
                    style={[styles.emptyAddBtn, { backgroundColor: colors.primary }]}
                    onPress={() => openAction('GROUP')}
                    activeOpacity={0.85}
                  >
                    <MaterialIcons name="group-add" size={18} color={colors.onPrimary} />
                    <Text style={[styles.emptyAddBtnText, { color: colors.onPrimary }]}>
                      Create Your First Group
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              <View style={styles.groupsList}>
                {filteredGroups.map((g) => (
                  <TouchableOpacity
                    key={g.id}
                    style={[
                      styles.groupCard,
                      {
                        backgroundColor: colors.surfaceContainerLow,
                        borderColor: colors.outlineVariant,
                      },
                    ]}
                    onPress={() => router.navigate(`/(app)/splitwise-group-details?groupId=${g.id}`)}
                    activeOpacity={0.75}
                  >
                    <View
                      style={[
                        styles.groupAvatarCircle,
                        { backgroundColor: colors.primaryContainer },
                      ]}
                    >
                      <MaterialIcons
                        name={(g.icon as any) || 'group'}
                        size={22}
                        color={colors.onPrimaryContainer}
                      />
                    </View>

                    <View style={styles.groupCardInfo}>
                      <Text style={[styles.groupCardName, { color: colors.onSurface }]}>
                        {g.name}
                      </Text>
                      <Text style={[styles.groupCardMeta, { color: colors.onSurfaceVariant }]}>
                        {g.memberIds.length} {g.memberIds.length === 1 ? 'member' : 'members'}
                        {g.category ? ` • ${g.category.toUpperCase()}` : ''}
                        {g.members?.some((m) => m.personId !== 'current_user' && people.some((p) => p.id === m.personId && Boolean(p.email)))
                          ? ' • Shared'
                          : ''}
                      </Text>
                    </View>

                    <MaterialIcons name="chevron-right" size={22} color={colors.onSurfaceVariant} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}

        {/* FRIENDS TAB VIEW */}
        {mainView === 'FRIENDS' && (
          <View>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.onSurface }]}>
                Friends & Balances
              </Text>
              <Text style={[styles.sectionSubtitle, { color: colors.onSurfaceVariant }]}>
                Private 1-on-1 ledger · {overallSummary.activePeopleCount} active · {overallSummary.settledPeopleCount} settled
              </Text>
            </View>

        {/* Search Bar */}
        <View
          style={[
            styles.searchBar,
            {
              backgroundColor: colors.surfaceContainerLow,
              borderColor: colors.outlineVariant,
            },
          ]}
        >
          <MaterialIcons name="search" size={20} color={colors.onSurfaceVariant} />
          <TextInput
            style={[styles.searchInput, { color: colors.onSurface }]}
            placeholder="Search by friend's name..."
            placeholderTextColor={colors.onSurfaceVariant}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <MaterialIcons name="close" size={18} color={colors.onSurfaceVariant} />
            </TouchableOpacity>
          )}
        </View>

        {/* Filter Tabs */}
        <View
          style={[
            styles.tabBar,
            {
              backgroundColor: colors.surfaceContainerLow,
              borderColor: colors.outlineVariant,
            },
          ]}
        >
          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'ALL' && { backgroundColor: colors.primary },
            ]}
            onPress={() => setActiveTab('ALL')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.tabButtonText,
                { color: activeTab === 'ALL' ? colors.onPrimary : colors.onSurfaceVariant },
                activeTab === 'ALL' ? styles.fontBold : styles.fontSemiBold,
              ]}
            >
              All ({allPersonBalances.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'OWE_ME' && { backgroundColor: colors.primary },
            ]}
            onPress={() => setActiveTab('OWE_ME')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.tabButtonText,
                { color: activeTab === 'OWE_ME' ? colors.onPrimary : colors.onSurfaceVariant },
                activeTab === 'OWE_ME' ? styles.fontBold : styles.fontSemiBold,
              ]}
            >
              Owes You
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'I_OWE' && { backgroundColor: colors.primary },
            ]}
            onPress={() => setActiveTab('I_OWE')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.tabButtonText,
                { color: activeTab === 'I_OWE' ? colors.onPrimary : colors.onSurfaceVariant },
                activeTab === 'I_OWE' ? styles.fontBold : styles.fontSemiBold,
              ]}
            >
              You Owe
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.tabButton,
              activeTab === 'SETTLED' && { backgroundColor: colors.primary },
            ]}
            onPress={() => setActiveTab('SETTLED')}
            activeOpacity={0.8}
          >
            <Text
              style={[
                styles.tabButtonText,
                { color: activeTab === 'SETTLED' ? colors.onPrimary : colors.onSurfaceVariant },
                activeTab === 'SETTLED' ? styles.fontBold : styles.fontSemiBold,
              ]}
            >
              Settled
            </Text>
          </TouchableOpacity>
        </View>

        {/* FRIENDS LIST */}
        {filteredPersonBalances.length > 0 ? (
          <View style={styles.peopleList}>
            {filteredPersonBalances.map((item) => (
              <PersonCard
                key={item.personId}
                balance={item}
                hideBalances={hideBalances}
                onPress={() => {
                  router.navigate({
                    pathname: '/(app)/splitwise-person-details',
                    params: { personId: item.personId },
                  });
                }}
                onSettlePress={() => {
                  const isOwe = item.status === 'YOU_OWE';
                  const targetAmt = isOwe
                    ? (item.remainingPayable ?? Math.abs(item.netBalance))
                    : item.remainingReceivable;

                  router.navigate({
                    pathname: '/(app)/add-splitwise-settlement',
                    params: {
                      personId: item.personId,
                      type: isOwe ? 'YOU_PAID' : 'THEY_PAID',
                      amount: targetAmt > 0 ? targetAmt.toString() : undefined,
                    },
                  });
                }}
              />
            ))}
          </View>
        ) : (
          <View style={styles.emptyContainer}>
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.surfaceContainerLow }]}>
              <MaterialIcons name="group" size={32} color={colors.onSurfaceVariant} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.onSurface }]}>
              {people.length === 0 ? 'No friends added yet' : 'No matching balances found'}
            </Text>
            <Text style={[styles.emptySubtitle, { color: colors.onSurfaceVariant }]}>
              {people.length === 0
                ? 'Add friends to start tracking IOUs, shared dining, and bill splits.'
                : 'Try adjusting your search query or filter tab.'}
            </Text>
            {people.length === 0 && (
              <TouchableOpacity
                style={[styles.emptyAddBtn, { backgroundColor: colors.primary }]}
                onPress={() => openAction('PERSON')}
                activeOpacity={0.85}
              >
                <MaterialIcons name="person-add" size={18} color={colors.onPrimary} />
                <Text style={[styles.emptyAddBtnText, { color: colors.onPrimary }]}>
                  Add Your First Friend
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>
    )}

        {/* RECENT ACTIVITY STREAM */}
        <View style={[styles.sectionHeader, styles.mt24]}>
          <Text style={[styles.sectionTitle, { color: colors.onSurface }]}>
            Recent Activity
          </Text>
          <Text style={[styles.sectionSubtitle, { color: colors.onSurfaceVariant }]}>
            Latest splits & settlements
          </Text>
        </View>

        {recentActivities.length > 0 ? (
          <View
            style={[
              styles.activityCardContainer,
              {
                backgroundColor: colors.surfaceContainerLow,
                borderColor: colors.outlineVariant,
              },
            ]}
          >
            {recentActivities.map((act, index) => (
              <React.Fragment key={act.id}>
                {index > 0 && (
                  <View style={[styles.activityDivider, { backgroundColor: colors.outlineVariant }]} />
                )}
                <View style={styles.activityRow}>
                  <View
                    style={[
                      styles.activityIconCircle,
                      act.activityType === 'settlement'
                        ? styles.settlementIconBg
                        : act.debtType === 'OWE_ME'
                          ? styles.oweMeIconBg
                          : styles.iOweIconBg,
                    ]}
                  >
                    <MaterialIcons
                      name={
                        act.activityType === 'settlement'
                          ? 'handshake'
                          : act.debtType === 'OWE_ME'
                            ? 'call-received'
                            : 'call-made'
                      }
                      size={18}
                      color={
                        act.activityType === 'settlement'
                          ? '#3b82f6'
                          : act.debtType === 'OWE_ME'
                            ? '#10b981'
                            : '#ef4444'
                      }
                    />
                  </View>

                  <View style={styles.activityDetailsCol}>
                    <Text style={[styles.activityTitle, { color: colors.onSurface }]} numberOfLines={1}>
                      {act.description}
                    </Text>
                    <Text style={[styles.activitySub, { color: colors.onSurfaceVariant }]}>
                      {act.personName} · {formatDate(act.createdAt)}
                    </Text>
                  </View>

                  <Text
                    style={[
                      styles.activityAmount,
                      {
                        color:
                          act.activityType === 'settlement'
                            ? colors.primary
                            : act.debtType === 'OWE_ME'
                              ? '#10b981'
                              : '#ef4444',
                      },
                    ]}
                  >
                    {act.activityType === 'debt' ? (act.debtType === 'OWE_ME' ? '+' : '-') : ''}
                    {formatCurrencyPrivacy(act.amount, false, hideBalances)}
                  </Text>
                </View>
              </React.Fragment>
            ))}
          </View>
        ) : (
          <View
            style={[
              styles.activityEmptyCard,
              {
                backgroundColor: colors.surfaceContainerLow,
                borderColor: colors.outlineVariant,
              },
            ]}
          >
            <Text style={[styles.activityEmptyText, { color: colors.onSurfaceVariant }]}>
              No recent split activities recorded yet.
            </Text>
          </View>
        )}
          </>
        )}
      </ScrollView>

      {/* ACTION CHOOSER BOTTOM SHEET MODAL */}
      <Modal
        visible={showChooserModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowChooserModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              {
                backgroundColor: colors.surfaceContainerLowest,
                borderColor: colors.outlineVariant,
                paddingBottom: Math.max(insets.bottom, 24) + 16,
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.onSurface }]}>Quick Action</Text>
              <TouchableOpacity
                onPress={() => setShowChooserModal(false)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <MaterialIcons name="close" size={22} color={colors.onSurfaceVariant} />
              </TouchableOpacity>
            </View>

            <View style={styles.chooserContainer}>
              <TouchableOpacity
                style={[styles.chooserItem, { backgroundColor: colors.surfaceContainerLow }]}
                onPress={() => openAction('EXPENSE')}
              >
                <View style={[styles.chooserIconCircle, styles.oweMeIconBg]}>
                  <MaterialIcons name="receipt-long" size={22} color="#10b981" />
                </View>
                <View style={styles.chooserTextCol}>
                  <Text style={[styles.chooserItemTitle, { color: colors.onSurface }]}>
                    Split Group Expense
                  </Text>
                  <Text style={[styles.chooserItemSub, { color: colors.onSurfaceVariant }]}>
                    Split a bill across a group or multiple friends
                  </Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color={colors.onSurfaceVariant} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.chooserItem, { backgroundColor: colors.surfaceContainerLow }]}
                onPress={() => openAction('GROUP')}
              >
                <View style={[styles.chooserIconCircle, styles.groupIconBg]}>
                  <MaterialIcons name="group-add" size={22} color="#6366f1" />
                </View>
                <View style={styles.chooserTextCol}>
                  <Text style={[styles.chooserItemTitle, { color: colors.onSurface }]}>
                    Create Group
                  </Text>
                  <Text style={[styles.chooserItemSub, { color: colors.onSurfaceVariant }]}>
                    Trips, flatmates, office lunch & clubs
                  </Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color={colors.onSurfaceVariant} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.chooserItem, { backgroundColor: colors.surfaceContainerLow }]}
                onPress={() => openAction('DEBT')}
              >
                <View style={[styles.chooserIconCircle, styles.debtIconBg]}>
                  <MaterialIcons name="call-made" size={22} color="#f59e0b" />
                </View>
                <View style={styles.chooserTextCol}>
                  <Text style={[styles.chooserItemTitle, { color: colors.onSurface }]}>
                    1-on-1 Debt / IOU
                  </Text>
                  <Text style={[styles.chooserItemSub, { color: colors.onSurfaceVariant }]}>
                    Direct debt between you and a single friend
                  </Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color={colors.onSurfaceVariant} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.chooserItem, { backgroundColor: colors.surfaceContainerLow }]}
                onPress={() => openAction('SETTLEMENT')}
              >
                <View style={[styles.chooserIconCircle, styles.settlementIconBg]}>
                  <MaterialIcons name="handshake" size={22} color="#3b82f6" />
                </View>
                <View style={styles.chooserTextCol}>
                  <Text style={[styles.chooserItemTitle, { color: colors.onSurface }]}>
                    Record Settlement
                  </Text>
                  <Text style={[styles.chooserItemSub, { color: colors.onSurfaceVariant }]}>
                    Record a payment made via UPI, cash, or transfer
                  </Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color={colors.onSurfaceVariant} />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.chooserItem, { backgroundColor: colors.surfaceContainerLow }]}
                onPress={() => openAction('PERSON')}
              >
                <View style={[styles.chooserIconCircle, styles.personIconBg]}>
                  <MaterialIcons name="person-add" size={22} color="#a855f7" />
                </View>
                <View style={styles.chooserTextCol}>
                  <Text style={[styles.chooserItemTitle, { color: colors.onSurface }]}>
                    Add New Friend
                  </Text>
                  <Text style={[styles.chooserItemSub, { color: colors.onSurfaceVariant }]}>
                    Add a contact to start splitting bills
                  </Text>
                </View>
                <MaterialIcons name="chevron-right" size={20} color={colors.onSurfaceVariant} />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

// ----------------------------------------------------------------------------
// Person Card Component
// ----------------------------------------------------------------------------

interface PersonCardProps {
  balance: DetailedPersonBalance;
  hideBalances?: boolean;
  onPress?: () => void;
  onSettlePress: () => void;
}

function PersonCard({ balance, hideBalances, onPress, onSettlePress }: PersonCardProps) {
  const { colors } = useTheme();
  const isOwedToMe = balance.status === 'OWED_TO_ME';
  const isYouOwe = balance.status === 'YOU_OWE';
  const isSettled = balance.status === 'SETTLED';

  const badgeBg = isOwedToMe
    ? 'rgba(16, 185, 129, 0.12)'
    : isYouOwe
      ? 'rgba(239, 68, 68, 0.12)'
      : colors.surfaceContainerHigh;

  const badgeColor = isOwedToMe ? '#10b981' : isYouOwe ? '#ef4444' : colors.onSurfaceVariant;

  const initials = (balance.personName || 'Friend')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase() || 'F';

  return (
    <TouchableOpacity
      style={[
        styles.personCardContainer,
        {
          backgroundColor: colors.surfaceContainerLow,
          borderColor: colors.outlineVariant,
        },
      ]}
      onPress={onPress}
      activeOpacity={0.75}
    >
      <View style={styles.personCardLeft}>
        <View
          style={[
            styles.avatarCircle,
            { backgroundColor: colors.primaryContainer },
            isOwedToMe && styles.oweMeIconBg,
            isYouOwe && styles.iOweIconBg,
          ]}
        >
          <Text
            style={[
              styles.avatarText,
              { color: colors.onPrimaryContainer },
              isOwedToMe && styles.positiveText,
              isYouOwe && styles.negativeText,
            ]}
          >
            {initials}
          </Text>
        </View>

        <View style={styles.nameCol}>
          <Text style={[styles.nameText, { color: colors.onSurface }]} numberOfLines={1}>
            {balance.personName || 'Unnamed Friend'}
          </Text>

          <View style={styles.subRow}>
            <View style={[styles.statusBadge, { backgroundColor: badgeBg }]}>
              <Text style={[styles.statusBadgeText, { color: badgeColor }]} numberOfLines={1}>
                {balance.statusLabel}
              </Text>
            </View>
            {balance.totalSettled > 0 && (
              <Text style={[styles.settledSubtext, { color: colors.onSurfaceVariant }]}>
                · Settled {formatCurrencyPrivacy(balance.totalSettled, false, hideBalances)}
              </Text>
            )}
          </View>
        </View>
      </View>

      <View style={styles.personCardRight}>
        <Text style={[styles.balanceAmount, { color: badgeColor }]}>
          {isOwedToMe ? '+' : isYouOwe ? '-' : ''}
          {formatCurrencyPrivacy(Math.abs(balance.netBalance), false, hideBalances)}
        </Text>

        {!isSettled && (
          <TouchableOpacity
            style={[styles.quickSettleBtn, { backgroundColor: colors.surfaceContainerHigh }]}
            onPress={onSettlePress}
            activeOpacity={0.7}
          >
            <Text style={[styles.quickSettleText, { color: colors.primary }]}>Settle</Text>
          </TouchableOpacity>
        )}
      </View>
    </TouchableOpacity>
  );
}

function formatDate(iso: string): string {
  try {
    const d = parseDateSafely(iso);
    return d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
  } catch {
    return 'Recent';
  }
}

// ----------------------------------------------------------------------------
// Styles
// ----------------------------------------------------------------------------

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  avatarButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    overflow: 'hidden',
  },
  avatarFallback: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAddBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  heroCard: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: 18,
    marginBottom: 14,
    ...Platform.select({
      ios: {
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.06,
        shadowRadius: 12,
      },
      android: {
        elevation: 2,
      },
    }),
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  heroSubLabel: {
    ...typography.labelMd,
    fontSize: 11,
    fontFamily: 'Manrope_700Bold',
    letterSpacing: Platform.OS === 'ios' ? 0.8 : 0,
    marginBottom: 4,
  },
  heroMainAmount: {
    ...typography.displayLg,
    fontFamily: 'Manrope_700Bold',
    fontSize: 28,
    lineHeight: 36,
  },
  peopleCountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.full,
    flexShrink: 0,
  },
  peopleCountText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 12,
  },
  heroDivider: {
    height: 1,
    marginVertical: 14,
  },
  heroMetricsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metricColumn: {
    flex: 1,
  },
  verticalDivider: {
    width: 1,
    height: 38,
    marginHorizontal: 12,
  },
  metricLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  miniDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  metricLabel: {
    ...typography.labelMd,
    fontSize: 11,
    fontFamily: 'Manrope_600SemiBold',
  },
  metricAmount: {
    ...typography.headlineSm,
    fontSize: 15,
    lineHeight: 20,
    fontFamily: 'Manrope_700Bold',
    marginBottom: 1,
  },
  metricSubtext: {
    ...typography.bodyMd,
    fontSize: 11,
    lineHeight: 14,
  },
  quickActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 20,
  },
  quickActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: radius.lg,
  },
  quickActionBtnSmall: {
    width: 44,
    height: 44,
    borderRadius: radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickActionBtnText: {
    ...typography.labelMd,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: 'Manrope_700Bold',
  },
  viewSegmentControl: {
    flexDirection: 'row',
    borderRadius: radius.lg,
    padding: 3,
    borderWidth: 1,
    marginBottom: 16,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderRadius: radius.md,
  },
  activeSegmentBtn: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 2,
  },
  segmentBtnText: {
    fontSize: 13,
  },
  groupsList: {
    gap: 10,
    marginBottom: 16,
  },
  groupCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: radius.xl,
    borderWidth: 1,
    gap: 12,
  },
  groupAvatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupCardInfo: {
    flex: 1,
  },
  groupCardName: {
    fontSize: 15,
    fontFamily: 'Manrope_700Bold',
    marginBottom: 2,
  },
  groupCardMeta: {
    fontSize: 12,
    fontFamily: 'Manrope_500Medium',
  },
  sectionHeader: {
    marginBottom: 10,
  },
  sectionTitle: {
    ...typography.headlineSm,
    fontFamily: 'Manrope_700Bold',
    fontSize: 17,
    lineHeight: 24,
  },
  sectionSubtitle: {
    ...typography.bodyMd,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 1,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.lg,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    gap: 8,
    marginBottom: 10,
  },
  searchInput: {
    flex: 1,
    ...typography.bodyMd,
    fontSize: 13,
    padding: 0,
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 3,
    borderWidth: 1,
    marginBottom: 14,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 7,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
  },
  tabButtonText: {
    ...typography.labelMd,
    fontSize: 11,
    lineHeight: 15,
  },
  peopleList: {
    gap: 8,
  },
  personCardContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: radius.lg,
    borderWidth: 1,
  },
  personCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: 12,
  },
  avatarCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 15,
    lineHeight: 20,
  },
  nameCol: {
    flex: 1,
  },
  nameText: {
    ...typography.bodyMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 14,
    lineHeight: 18,
    marginBottom: 2,
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 4,
  },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusBadgeText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 11,
    lineHeight: 15,
    textAlignVertical: 'center',
  },
  settledSubtext: {
    ...typography.bodyMd,
    fontSize: 12,
    lineHeight: 16,
  },
  personCardRight: {
    alignItems: 'flex-end',
    gap: 4,
    flexShrink: 0,
  },
  balanceAmount: {
    ...typography.headlineSm,
    fontFamily: 'Manrope_700Bold',
    fontSize: 14,
    lineHeight: 18,
  },
  quickSettleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  quickSettleText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 11,
    lineHeight: 14,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 8,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  emptyTitle: {
    ...typography.headlineSm,
    fontFamily: 'Manrope_700Bold',
    fontSize: 16,
    lineHeight: 22,
  },
  emptySubtitle: {
    ...typography.bodyMd,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
    maxWidth: 240,
  },
  emptyAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radius.full,
    gap: 6,
    marginTop: 8,
  },
  emptyAddBtnText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 13,
  },
  activityCardContainer: {
    borderRadius: radius.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 12,
  },
  activityDivider: {
    height: 1,
    marginHorizontal: 12,
  },
  activityIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activityDetailsCol: {
    flex: 1,
  },
  activityTitle: {
    ...typography.bodyMd,
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 13,
    lineHeight: 17,
    marginBottom: 2,
  },
  activitySub: {
    ...typography.bodyMd,
    fontSize: 11,
    lineHeight: 14,
  },
  activityAmount: {
    ...typography.headlineSm,
    fontFamily: 'Manrope_700Bold',
    fontSize: 13,
    lineHeight: 17,
  },
  activityEmptyCard: {
    padding: 20,
    borderRadius: radius.lg,
    borderWidth: 1,
    alignItems: 'center',
  },
  activityEmptyText: {
    ...typography.bodyMd,
    fontSize: 12,
    textAlign: 'center',
  },
  // Modal styles
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderWidth: 1,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalTitle: {
    ...typography.headlineSm,
    fontFamily: 'Manrope_700Bold',
    fontSize: 18,
    lineHeight: 24,
  },
  chooserContainer: {
    gap: 10,
  },
  chooserItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: radius.lg,
    gap: 12,
  },
  chooserIconCircle: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chooserTextCol: {
    flex: 1,
  },
  chooserItemTitle: {
    ...typography.bodyMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 14,
    lineHeight: 18,
    marginBottom: 2,
  },
  chooserItemSub: {
    ...typography.bodyMd,
    fontSize: 11,
    lineHeight: 15,
  },
  authGateContainer: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingBottom: 40,
  },
  authGateCard: {
    borderRadius: radius.xl,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  authGateIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  authGateTitle: {
    ...typography.headlineSm,
    fontFamily: 'Manrope_700Bold',
    fontSize: 19,
    textAlign: 'center',
  },
  authGateSubtitle: {
    ...typography.bodyMd,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  authGateError: {
    ...typography.bodyMd,
    fontSize: 12,
    textAlign: 'center',
  },
  authGateButton: {
    marginTop: 6,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: radius.lg,
  },
  authGateButtonDisabled: {
    opacity: 0.7,
  },
  authGateButtonText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_700Bold',
    fontSize: 14,
  },
  authGateSecondaryButton: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  authGateSecondaryText: {
    ...typography.labelMd,
    fontFamily: 'Manrope_600SemiBold',
    fontSize: 13,
  },
  offlineSyncBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: radius.lg,
    borderWidth: 1,
    marginBottom: 12,
  },
  offlineSyncBannerText: {
    flex: 1,
    ...typography.labelMd,
    fontSize: 12,
    fontFamily: 'Manrope_600SemiBold',
  },
  offlineSyncBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  offlineSyncBtnText: {
    ...typography.labelMd,
    fontSize: 11,
    fontFamily: 'Manrope_700Bold',
  },
  fontBold: {
    fontFamily: 'Manrope_700Bold',
  },
  fontSemiBold: {
    fontFamily: 'Manrope_600SemiBold',
  },
  mt24: {
    marginTop: 24,
  },
  settlementIconBg: {
    backgroundColor: 'rgba(59, 130, 246, 0.12)',
  },
  oweMeIconBg: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
  },
  iOweIconBg: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
  },
  groupIconBg: {
    backgroundColor: 'rgba(99, 102, 241, 0.12)',
  },
  debtIconBg: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
  },
  personIconBg: {
    backgroundColor: 'rgba(168, 85, 247, 0.12)',
  },
  positiveText: {
    color: '#10b981',
  },
  negativeText: {
    color: '#ef4444',
  },
  pb0: {
    paddingBottom: 0,
  },
  heroLeftCol: {
    flex: 1,
    marginRight: 8,
  },
  positiveBg: {
    backgroundColor: '#10b981',
  },
  negativeBg: {
    backgroundColor: '#ef4444',
  },
  borderWidth1: {
    borderWidth: 1,
  },
  createGroupLink: {
    fontFamily: 'Manrope_700Bold',
    fontSize: 13,
  },
  emptyGroupsCard: {
    borderWidth: 1,
    padding: 24,
  },
});
