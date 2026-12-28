import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Pressable,
  Modal,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Text, Header, DetailSkeleton, SkeletonCircle, SkeletonText, renderChartPointerLabel } from '@/components/ui';
import { typography, useTheme, ThemeColors } from '@/theme';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useAccount, useClearAccountData, useDeleteAccount, useSetPrimaryAccount } from '@/hooks/use-accounts';
import { usePaginatedTransactions, useAccountHistory } from '@/hooks/use-transactions';
import { useAccountReconciliation, useCreateAdjustmentEntry } from '@/hooks/use-reconciliation';
import { useAppStore } from '@/store/use-app-store';
import { useToast, useAlert, DiscrepancyBanner } from '@/components/ui';
import { LineChart } from 'react-native-gifted-charts';
import { formatCurrency, formatCurrencyPrivacy, formatDate, formatTransactionTime, getTransactionSign } from '@/utils/format';
import {
  buildStartMidEndLabels,
  normalizeLineChartValues,
  padChartHistory,
} from '@/utils/chart-utils';
import { getLocalTodayYmd } from '@/utils/date';
import { getCategoryIcon, getAccountTypeIcon, getBankBranding } from '@/utils/icons';
import { getTransactionDisplayName, hasMeaningfulMerchant } from '@/utils/transaction-display';
import { supportsStatementImport } from '@/services/export/statement-import-helpers';

export default function AccountDetailsScreen() {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const insets = useSafeInsets();
  const router = useRouter();
  const { accountId } = useLocalSearchParams<{ accountId: string }>();

  const { account, isLoading, refetch: refetchAccount } = useAccount(accountId);
  const {
    transactions,
    totalCount,
    isLoading: isTxLoading,
    refetch: refetchTransactions,
  } = usePaginatedTransactions({ accountId }, 5, Boolean(accountId));
  const { history, refetch: refetchHistory } = useAccountHistory(accountId, 30);
  const { reconciliation, refetch: refetchReconciliation } = useAccountReconciliation(accountId);

  useFocusEffect(
    useCallback(() => {
      if (!accountId) return;
      refetchAccount();
      refetchTransactions();
      refetchHistory();
      refetchReconciliation();
    }, [accountId, refetchAccount, refetchTransactions, refetchHistory, refetchReconciliation])
  );
  const { mutate: createAdjustment, isPending: isAdjusting } = useCreateAdjustmentEntry();
  const { mutate: clearAccountData, isPending: isClearingData } = useClearAccountData();
  const { mutate: deleteAccount, isPending: isDeleting } = useDeleteAccount();
  const { setPrimary, isPending: isSettingPrimary } = useSetPrimaryAccount();
  const hideBalances = useAppStore((state) => state.hideBalances);
  const [showMenu, setShowMenu] = useState(false);
  const { showToast } = useToast();
  const { showAlert } = useAlert();

  const handleAdjustBalance = () => {
    if (!account || !reconciliation) return;
    createAdjustment(
      {
        accountId: account.id,
        discrepancyAmount: reconciliation.discrepancy,
      },
      {
        onSuccess: () => {
          showToast('Adjustment entry created', 'success');
        },
      }
    );
  };

  const handleClearData = () => {
    setShowMenu(false);
    if (!account) return;
    setTimeout(() => {
      showAlert(
        'Clear Account Data?',
        `This will permanently delete all transactions, recurring schedules, and receipt photos for "${account.name}", and reset its balance to ${formatCurrency(0)}.\n\nThe account itself will stay in Clarity. This cannot be undone.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Clear Data',
            style: 'destructive',
            onPress: () => {
              if (isClearingData || isDeleting) return;
              clearAccountData(account.id, {
                onSuccess: () => {
                  showToast('Account data cleared', 'success');
                },
                onError: () => {
                  showToast('Failed to clear account data', 'error');
                },
              });
            },
          },
        ]
      );
    }, 80);
  };

  const handleDelete = () => {
    setShowMenu(false);
    setTimeout(() => {
      showAlert(
        'Delete Account',
        'Are you sure you want to delete this account? All associated transactions will be removed.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: () => {
              if (accountId) {
                deleteAccount(accountId, {
                  onSuccess: () => {
                    showToast('Account deleted', 'success');
                    router.back();
                  },
                });
              }
            },
          },
        ]
      );
    }, 80);
  };

  const handleEdit = () => {
    setShowMenu(false);
    router.navigate(`/(app)/add-account?id=${accountId}`);
  };

  const handleTogglePrimary = () => {
    if (!account || isSettingPrimary) return;
    setShowMenu(false);
    const nextPrimary = !account.isPrimary;
    setPrimary(nextPrimary ? account.id : null, {
      onSuccess: () => {
        showToast(
          nextPrimary ? `${account.name} set as primary account` : 'Primary account cleared',
          'success'
        );
      },
      onError: () => {
        showToast('Failed to update primary account', 'error');
      },
    });
  };

  const canImportStatement = account ? supportsStatementImport(account.type) : false;

  const handleImportStatement = () => {
    if (!account) return;
    setShowMenu(false);
    router.navigate({
      pathname: '/(app)/import-statement',
      params: { accountId: account.id },
    });
  };

  // Format history for LineChart
  const paddedHistory = useMemo(
    () => padChartHistory(history, account?.balance || 0, getLocalTodayYmd()),
    [history, account?.balance]
  );

  const chartConfig = useMemo(
    () => normalizeLineChartValues(paddedHistory.map((point) => point.value)),
    [paddedHistory]
  );

  const chartData = useMemo(
    () =>
      paddedHistory.map((point, index) => ({
        value: chartConfig.values[index] ?? 0,
        dataPointText: formatCurrencyPrivacy(point.value, false, hideBalances),
      })),
    [paddedHistory, chartConfig.values, hideBalances]
  );

  const axisDates = useMemo(
    () => buildStartMidEndLabels(paddedHistory.map((point) => point.date)),
    [paddedHistory]
  );

  // Calculate Account change percentage
  const balanceChangePercent = useMemo(() => {
    if (!history || history.length < 2) return 0;
    const start = history[0].value;
    const end = history[history.length - 1].value;
    if (start === 0) return end > 0 ? 100 : end < 0 ? -100 : 0;
    return ((end - start) / Math.abs(start)) * 100;
  }, [history]);

  const isPositiveTrend = balanceChangePercent >= 0;

  const billingCycleInfo = useMemo(() => {
    if (account?.type !== 'credit') return null;
    const cycleDay = account.billingCycleDay;
    const dueDay = account.dueDay;
    if (!cycleDay && !dueDay) return null;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const clampDayDate = (year: number, monthIndex: number, day: number) => {
      const normYear = year + Math.floor(monthIndex / 12);
      const normMonth = ((monthIndex % 12) + 12) % 12;
      const maxDay = new Date(normYear, normMonth + 1, 0).getDate();
      return new Date(normYear, normMonth, Math.min(Math.max(1, day), maxDay));
    };

    let nextStatementDate: Date | null = null;
    if (cycleDay) {
      const year = today.getFullYear();
      const month = today.getMonth();
      const candidateThisMonth = clampDayDate(year, month, cycleDay);
      if (candidateThisMonth >= today) {
        nextStatementDate = candidateThisMonth;
      } else {
        nextStatementDate = clampDayDate(year, month + 1, cycleDay);
      }
    }

    let nextDueDate: Date | null = null;
    let daysUntilDue: number | null = null;
    if (dueDay) {
      const year = today.getFullYear();
      const month = today.getMonth();
      const candidateThisMonth = clampDayDate(year, month, dueDay);
      if (candidateThisMonth >= today) {
        nextDueDate = candidateThisMonth;
      } else {
        nextDueDate = clampDayDate(year, month + 1, dueDay);
      }
      daysUntilDue = Math.ceil((nextDueDate.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    }

    return {
      nextStatementDate,
      nextDueDate,
      daysUntilDue,
    };
  }, [account]);

  const creditUtilizationInfo = useMemo(() => {
    if (account?.type !== 'credit') return null;
    const limit = account.creditLimit;
    const spent = Math.abs(account.balance);
    if (!limit || limit <= 0) {
      return {
        hasLimit: false,
        limit: 0,
        spent,
        available: 0,
        utilizationPercent: 0,
        status: 'none' as const,
      };
    }
    const utilizationPercent = Math.min(100, Math.max(0, (spent / limit) * 100));
    const available = Math.max(0, limit - spent);
    const status =
      utilizationPercent >= 80 ? 'danger' : utilizationPercent > 30 ? 'warning' : 'safe';
    return {
      hasLimit: true,
      limit,
      spent,
      available,
      utilizationPercent,
      status,
    };
  }, [account]);

  const { width: screenWidth } = useWindowDimensions();
  const chartWidth = Math.max(160, screenWidth - 84);
  const branding = account ? getBankBranding(account.institution || account.name) : null;

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <Header
        showBack
        title="Account Details"
        rightNode={
          <View style={styles.headerRightActions} collapsable={false}>
            <TouchableOpacity
              style={styles.iconButton}
              onPress={handleEdit}
              disabled={!account}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              activeOpacity={0.6}
              accessibilityRole="button"
              accessibilityLabel="Edit account"
            >
              <MaterialIcons name="edit" size={22} color={colors.onSurface} />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.iconButton}
              onPress={() => setShowMenu(true)}
              disabled={!account}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              activeOpacity={0.6}
              accessibilityRole="button"
              accessibilityLabel="Account options"
            >
              <MaterialIcons name="more-vert" size={24} color={colors.onSurface} />
            </TouchableOpacity>
          </View>
        }
      />

      {isLoading ? (
        <ScrollView
          style={styles.flex1}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 120 }]}
          showsVerticalScrollIndicator={false}
        >
          <DetailSkeleton />
        </ScrollView>
      ) : !account ? (
        <View style={[styles.flex1, styles.emptyActivityBox]}>
          <MaterialIcons name="account-balance" size={36} color={colors.outline} />
          <Text style={styles.emptyActivityText}>
            Account not found or may have been deleted.
          </Text>
          <TouchableOpacity style={styles.payBillBtn} onPress={() => router.back()}>
            <Text style={styles.payBillBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView
          style={styles.flex1}
          contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 120 }]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.contentGap24}>
            {/* Account Overview Card */}
            <View style={styles.card}>
              <View style={styles.cardHeader}>
                <View style={styles.flex1}>
                  <View style={styles.accountNameRow}>
                    <Text style={styles.accountLabel}>{account.name.toUpperCase()}</Text>
                    {account.isPrimary && (
                      <View style={styles.primaryPill}>
                        <MaterialIcons name="star" size={12} color={colors.onPrimaryContainer} />
                        <Text style={styles.primaryPillText}>PRIMARY</Text>
                      </View>
                    )}
                  </View>
                  <Text style={styles.balanceText}>{formatCurrencyPrivacy(account.balance, false, hideBalances)}</Text>
                  {account.institution && (
                    <Text style={styles.institutionText}>{account.institution}</Text>
                  )}
                </View>
                <View
                  style={[
                    styles.accountIconBox,
                    branding ? { backgroundColor: branding.backgroundColor } : undefined,
                  ]}
                >
                  <MaterialIcons
                    name={account.institution ? 'account-balance' : getAccountTypeIcon(account.type)}
                    size={24}
                    color={branding ? branding.color : colors.primary}
                  />
                </View>
              </View>

              {/* Stats Grid */}
              <View style={styles.statsGrid}>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>Type</Text>
                  <Text style={styles.statValue}>
                    {account.type.charAt(0).toUpperCase() + account.type.slice(1)}
                  </Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>Last 4</Text>
                  <Text style={styles.statValue}>{account.lastFour || '—'}</Text>
                </View>
                <View style={styles.statBox}>
                  <Text style={styles.statLabel}>Added</Text>
                  <Text style={styles.statValue}>
                    {formatDate(account.createdAt, 'month-year')}
                  </Text>
                </View>
              </View>

              {account.type === 'credit' && account.balance < 0 && (
                <TouchableOpacity
                  style={styles.payBillBtn}
                  onPress={() =>
                    router.navigate({
                      pathname: '/(app)/add-transaction',
                      params: {
                        type: 'transfer',
                        toAccountId: account.id,
                        amount: Math.abs(account.balance).toString(),
                      },
                    })
                  }
                >
                  <MaterialIcons name="payment" size={20} color={colors.onPrimary} />
                  <Text style={styles.payBillBtnText} numberOfLines={1}>Pay Bill / Settle Debt</Text>
                </TouchableOpacity>
              )}

              {(account.type === 'loan' || account.type === 'borrowed') && (
                <View style={styles.accountQuickActionsCol}>
                  {account.balance < 0 && (
                    <TouchableOpacity
                      style={styles.payBillBtn}
                      onPress={() =>
                        router.navigate({
                          pathname: '/(app)/add-transaction',
                          params: {
                            type: 'transfer',
                            toAccountId: account.id,
                            amount: Math.abs(account.balance).toString(),
                          },
                        })
                      }
                    >
                      <MaterialIcons name="payment" size={20} color={colors.onPrimary} />
                      <Text style={styles.payBillBtnText} numberOfLines={1}>
                        Pay / Settle Debt
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={
                      account.balance < 0 ? styles.secondaryActionBtn : styles.payBillBtn
                    }
                    onPress={() =>
                      router.navigate({
                        pathname: '/(app)/add-transaction',
                        params: {
                          type: 'transfer',
                          accountId: account.id,
                        },
                      })
                    }
                  >
                    <MaterialIcons
                      name="south-west"
                      size={18}
                      color={account.balance < 0 ? colors.primary : colors.onPrimary}
                    />
                    <Text
                      style={
                        account.balance < 0
                          ? styles.secondaryActionBtnText
                          : styles.payBillBtnText
                      }
                      numberOfLines={1}
                    >
                      {account.balance < 0
                        ? 'Record Borrowed / More Loan'
                        : 'Record Borrowed / Loan'}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {account.type === 'lent' && (
                <View style={styles.accountQuickActionsCol}>
                  {account.balance > 0 && (
                    <TouchableOpacity
                      style={styles.payBillBtn}
                      onPress={() =>
                        router.navigate({
                          pathname: '/(app)/add-transaction',
                          params: {
                            type: 'transfer',
                            accountId: account.id,
                            amount: account.balance.toString(),
                          },
                        })
                      }
                    >
                      <MaterialIcons name="call-received" size={20} color={colors.onPrimary} />
                      <Text style={styles.payBillBtnText} numberOfLines={1}>
                        Record Got Back
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={
                      account.balance > 0 ? styles.secondaryActionBtn : styles.payBillBtn
                    }
                    onPress={() =>
                      router.navigate({
                        pathname: '/(app)/add-transaction',
                        params: {
                          type: 'transfer',
                          toAccountId: account.id,
                        },
                      })
                    }
                  >
                    <MaterialIcons
                      name="north-east"
                      size={18}
                      color={account.balance > 0 ? colors.primary : colors.onPrimary}
                    />
                    <Text
                      style={
                        account.balance > 0
                          ? styles.secondaryActionBtnText
                          : styles.payBillBtnText
                      }
                      numberOfLines={1}
                    >
                      Record Lent Money
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Balance Trend LineChart */}
              <View style={styles.chartContainer}>
                <LineChart
                  data={chartData}
                  width={chartWidth}
                  height={130}
                  spacing={
                    chartData.length > 1 ? chartWidth / (chartData.length - 1) : chartWidth
                  }
                  adjustToWidth={true}
                  maxValue={chartConfig.maxValue}
                  yAxisLabelWidth={0}
                  yAxisThickness={0}
                  xAxisThickness={0}
                  xAxisLabelsHeight={0}
                  labelsExtraHeight={0}
                  hideDataPoints
                  color={isPositiveTrend ? colors.primary : colors.error}
                  thickness={3}
                  initialSpacing={0}
                  endSpacing={0}
                  areaChart
                  startFillColor={isPositiveTrend ? colors.primary : colors.error}
                  startOpacity={0.3}
                  endFillColor={isPositiveTrend ? colors.primary : colors.error}
                  endOpacity={0.05}
                  curved={chartConfig.hasVariance && chartData.length > 2}
                  hideRules
                  hideYAxisText
                  hideAxesAndRules
                  pointerConfig={{
                    pointerStripHeight: 135,
                    pointerStripColor: colors.outline,
                    pointerStripWidth: 2,
                    pointerColor: colors.primary,
                    radius: 6,
                    pointerLabelWidth: 116,
                    pointerLabelHeight: 32,
                    activatePointersOnLongPress: true,
                    autoAdjustPointerLabelPosition: true,
                    pointerLabelComponent: renderChartPointerLabel,
                  }}
                />
              </View>
              {axisDates.length > 0 && (
                <View style={styles.chartAxisRow}>
                  {axisDates.map((dateLabel, idx) => (
                    <Text key={idx} style={styles.chartAxisText}>
                      {dateLabel}
                    </Text>
                  ))}
                </View>
              )}
            </View>

            {/* Credit Card Billing Cycle Card */}
            {account.type === 'credit' && (
              <View style={styles.billingCycleCard}>
                <View style={styles.billingCycleHeader}>
                  <View style={styles.billingCycleHeaderLeft}>
                    <MaterialIcons name="credit-score" size={20} color={colors.primary} />
                    <Text style={styles.billingCycleTitle}>Billing Cycle & Due Date</Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => router.navigate(`/(app)/add-account?id=${account.id}`)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <MaterialIcons name="edit" size={16} color={colors.outline} />
                  </TouchableOpacity>
                </View>

                {billingCycleInfo ? (
                  <View style={styles.gap12}>
                    <View style={styles.billingCycleGrid}>
                      <View style={styles.billingStatBox}>
                        <Text style={styles.billingStatLabel}>Next Statement</Text>
                        <Text style={styles.billingStatValue}>
                          {billingCycleInfo.nextStatementDate
                            ? billingCycleInfo.nextStatementDate.toLocaleDateString(undefined, {
                                day: 'numeric',
                                month: 'short',
                              })
                            : '—'}
                        </Text>
                      </View>

                      <View style={styles.billingStatBox}>
                        <Text style={styles.billingStatLabel}>Payment Due Date</Text>
                        <Text style={styles.billingStatValue}>
                          {billingCycleInfo.nextDueDate
                            ? billingCycleInfo.nextDueDate.toLocaleDateString(undefined, {
                                day: 'numeric',
                                month: 'short',
                              })
                            : '—'}
                        </Text>
                      </View>
                    </View>

                    {billingCycleInfo.daysUntilDue !== null && (
                      <View
                        style={[
                          styles.dueAlertBanner,
                          billingCycleInfo.daysUntilDue <= 3
                            ? { backgroundColor: colors.errorContainer }
                            : { backgroundColor: colors.surfaceContainer },
                        ]}
                      >
                        <MaterialIcons
                          name={billingCycleInfo.daysUntilDue <= 3 ? 'warning' : 'event'}
                          size={18}
                          color={
                            billingCycleInfo.daysUntilDue <= 3
                              ? colors.onErrorContainer
                              : colors.primary
                          }
                        />
                        <Text
                          style={[
                            styles.dueAlertText,
                            billingCycleInfo.daysUntilDue <= 3
                              ? styles.dueAlertTextUrgent
                              : styles.dueAlertTextNormal,
                          ]}
                        >
                          {billingCycleInfo.daysUntilDue === 0
                            ? 'Payment due today!'
                            : billingCycleInfo.daysUntilDue < 0
                            ? `Payment is ${Math.abs(billingCycleInfo.daysUntilDue)} days overdue`
                            : `${billingCycleInfo.daysUntilDue} days remaining until payment due`}
                        </Text>
                      </View>
                    )}
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.addBillingCyclePrompt}
                    onPress={() => router.navigate(`/(app)/add-account?id=${account.id}`)}
                  >
                    <MaterialIcons name="add-circle-outline" size={18} color={colors.primary} />
                    <Text style={styles.addBillingCycleText}>
                      Set statement & payment due days to track billing cycle
                    </Text>
                  </TouchableOpacity>
                )}

                {/* Credit Limit & Utilization */}
                <View style={styles.creditUtilizationSection}>
                  <View style={styles.creditUtilizationHeader}>
                    <Text style={styles.creditUtilizationTitle}>
                      Credit Utilization
                    </Text>
                    {creditUtilizationInfo?.hasLimit && (
                      <View
                        style={[
                          styles.utilizationBadge,
                          {
                            backgroundColor:
                              creditUtilizationInfo.status === 'danger'
                                ? colors.errorContainer
                                : creditUtilizationInfo.status === 'warning'
                                ? colors.surfaceContainerHighest
                                : colors.primaryContainer,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.utilizationBadgeText,
                            {
                              color:
                                creditUtilizationInfo.status === 'danger'
                                  ? colors.onErrorContainer
                                  : creditUtilizationInfo.status === 'warning'
                                  ? colors.onSurface
                                  : colors.onPrimaryContainer,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {Math.round(creditUtilizationInfo.utilizationPercent)}% Used
                        </Text>
                      </View>
                    )}
                  </View>

                  {creditUtilizationInfo?.hasLimit ? (
                    <View style={styles.gap8}>
                      {/* Utilization Progress Bar */}
                      <View style={styles.utilizationTrack}>
                        <View
                          style={[
                            styles.utilizationFill,
                            {
                              width: `${creditUtilizationInfo.utilizationPercent}%`,
                              backgroundColor:
                                creditUtilizationInfo.status === 'danger'
                                  ? colors.error
                                  : creditUtilizationInfo.status === 'warning'
                                  ? colors.tertiary || colors.primary
                                  : colors.primary,
                            },
                          ]}
                        />
                      </View>

                      <View style={styles.utilizationStatsRow}>
                        <Text style={styles.utilizationStatText}>
                          Spent:{' '}
                          <Text style={styles.utilizationStatValue}>
                            {formatCurrencyPrivacy(creditUtilizationInfo.spent, false, hideBalances)}
                          </Text>
                        </Text>
                        <Text style={styles.utilizationStatText}>
                          Available:{' '}
                          <Text style={styles.utilizationStatValue}>
                            {formatCurrencyPrivacy(creditUtilizationInfo.available, false, hideBalances)}
                          </Text>
                        </Text>
                        <Text style={styles.utilizationStatText}>
                          Limit:{' '}
                          <Text style={styles.utilizationStatValue}>
                            {formatCurrencyPrivacy(creditUtilizationInfo.limit, false, hideBalances)}
                          </Text>
                        </Text>
                      </View>

                      {creditUtilizationInfo.status === 'danger' && (
                        <View style={styles.utilizationDangerRow}>
                          <MaterialIcons name="warning" size={14} color={colors.error} />
                          <Text style={styles.utilizationDangerText}>
                            Utilization is above 80%. Pay down balance to safeguard your credit score.
                          </Text>
                        </View>
                      )}
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={styles.setLimitPromptRow}
                      onPress={() => router.navigate(`/(app)/add-account?id=${account.id}`)}
                    >
                      <MaterialIcons name="tune" size={16} color={colors.primary} />
                      <Text style={styles.setLimitPromptText}
                      >
                        Set card limit to track credit utilization & score safety
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {/* Discrepancy Banner */}
            {reconciliation && reconciliation.hasDiscrepancy && (
              <DiscrepancyBanner
                discrepancy={reconciliation.discrepancy}
                statementBalance={reconciliation.statementBalance}
                calculatedBalance={reconciliation.calculatedBalance}
                currentBalance={reconciliation.currentBalance}
                onAdjust={handleAdjustBalance}
                isAdjusting={isAdjusting}
              />
            )}

            {/* Statement Import Action Card */}
            {canImportStatement && (
              <TouchableOpacity
                style={styles.importStatementCard}
                onPress={handleImportStatement}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Import statement"
              >
                <View style={styles.importStatementIconBox}>
                  <MaterialIcons name="upload-file" size={22} color={colors.onPrimaryContainer} />
                </View>
                <View style={styles.flex1}>
                  <Text style={styles.importStatementTitle}>
                    {account.type === 'credit' ? 'Import Card Statement' : 'Import Bank Statement'}
                  </Text>
                  <Text style={styles.importStatementSubtitle}>
                    Upload PDF or CSV to sync transactions & balance
                  </Text>
                </View>
                <MaterialIcons name="chevron-right" size={22} color={colors.onSurfaceVariant} />
              </TouchableOpacity>
            )}

            {/* Recent Activity */}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Recent Activity</Text>

                    {isTxLoading ? (
                      <View style={styles.transactionsList}>
                        {[1, 2, 3].map((i, index) => (
                          <View
                            key={i}
                            style={[
                              styles.transactionItem,
                              index === 2 && styles.noBorderBottom,
                            ]}
                          >
                            <SkeletonCircle size={40} />
                            <View style={styles.txSkeletonTextCol}>
                              <SkeletonText width="60%" height={14} />
                              <SkeletonText width="40%" height={11} />
                            </View>
                            <SkeletonText width={70} height={15} />
                          </View>
                        ))}
                      </View>
                    ) : transactions.length === 0 ? (
                      <View style={styles.emptyActivityBox}>
                        <MaterialIcons name="receipt-long" size={32} color={colors.outline} />
                        <Text style={styles.emptyActivityText}>
                          {canImportStatement
                            ? 'No transactions found for this account yet. Import a PDF or CSV statement above to get started.'
                            : 'No transactions found for this account.'}
                        </Text>
                      </View>
                    ) : (
                      <View style={styles.transactionsList}>
                        {transactions.slice(0, 5).map((tx, index) => {
                          const isLast = index === Math.min(transactions.length, 5) - 1;
                          const isIncomingTransfer =
                            tx.type === 'transfer' && tx.toAccountId === account?.id;
                          const isOutgoingTransfer =
                            tx.type === 'transfer' && tx.accountId === account?.id;
                          const isCredit = tx.type === 'income' || isIncomingTransfer;
                          const sign = isCredit
                            ? '+'
                            : isOutgoingTransfer || tx.type === 'expense'
                            ? '-'
                            : getTransactionSign(tx.type);

                          return (
                            <TouchableOpacity
                              key={tx.id}
                              style={[styles.transactionItem, isLast && styles.noBorderBottom]}
                              onPress={() => router.navigate(`/(app)/add-transaction?id=${tx.id}`)}
                            >
                              <View style={styles.txLeft}>
                                <View
                                  style={[
                                    styles.txIconBox,
                                    isCredit
                                      ? { backgroundColor: colors.primaryContainer }
                                      : undefined,
                                  ]}
                                >
                                  <MaterialIcons
                                    name={getCategoryIcon(tx.category)}
                                    size={20}
                                    color={
                                      isCredit
                                        ? colors.onPrimaryContainer
                                        : colors.onSurfaceVariant
                                    }
                                  />
                                </View>
                                <View style={styles.txTitleCol}>
                                  <Text style={styles.txTitle} numberOfLines={1}>
                                    {tx.type === 'transfer'
                                      ? isOutgoingTransfer
                                        ? `Transfer to ${tx.toAccountName || 'Unknown'}`
                                        : `Transfer from ${tx.accountName}`
                                      : getTransactionDisplayName(tx)}
                                  </Text>
                                  <Text style={styles.txSubtitle} numberOfLines={1}>
                                    {(() => {
                                      const timeStr = formatTransactionTime(tx.date, tx.createdAt);
                                      const parts = [formatDate(tx.date)];
                                      if (timeStr) parts.push(timeStr);
                                      if (hasMeaningfulMerchant(tx)) parts.push(tx.category);
                                      return parts.join(' • ');
                                    })()}
                                  </Text>
                                </View>
                              </View>
                              <View style={styles.txRight}>
                                <Text
                                  style={[
                                    styles.txAmount,
                                    isCredit ? { color: colors.primary } : undefined,
                                  ]}
                                >
                                  {sign}
                                  {formatCurrencyPrivacy(tx.amount, false, hideBalances)}
                                </Text>
                              </View>
                            </TouchableOpacity>
                          );
                        })}
                        {totalCount > 5 && (
                          <TouchableOpacity
                            style={styles.viewAllBtn}
                            onPress={() => {
                              const targetAccountId = account?.id ?? accountId;
                              if (!targetAccountId) return;
                              router.push({
                                pathname: '/(app)/account-transactions',
                                params: { accountId: targetAccountId },
                              });
                            }}
                          >
                            <Text style={styles.viewAllText}>
                              View All
                            </Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}
                  </View>
                </View>
              </ScrollView>
            )}

      <Modal
        visible={showMenu && Boolean(account)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setShowMenu(false)}
      >
        <Pressable style={styles.menuModalBackdrop} onPress={() => setShowMenu(false)}>
          <Pressable
            style={[styles.menuPopup, { top: insets.top + 56 }]}
            onPress={(e) => e.stopPropagation()}
          >
            {canImportStatement && (
              <TouchableOpacity style={styles.menuItem} onPress={handleImportStatement}>
                <MaterialIcons name="upload-file" size={20} color={colors.primary} />
                <Text style={styles.menuItemText}>Import Statement</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleTogglePrimary}
              disabled={isSettingPrimary}
            >
              <MaterialIcons
                name={account?.isPrimary ? 'star' : 'star-outline'}
                size={20}
                color={colors.primary}
              />
              <Text style={styles.menuItemText}>
                {account?.isPrimary ? 'Remove Primary' : 'Set as Primary Account'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.menuItem} onPress={handleEdit}>
              <MaterialIcons name="edit" size={20} color={colors.onSurface} />
              <Text style={styles.menuItemText}>Edit Account</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleClearData}
              disabled={isClearingData || isDeleting}
            >
              <MaterialIcons name="delete-sweep" size={20} color={colors.error} />
              <Text style={[styles.menuItemText, { color: colors.error }]}>
                {isClearingData ? 'Clearing Data...' : 'Clear Account Data'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.menuItem}
              onPress={handleDelete}
              disabled={isClearingData || isDeleting}
            >
              <MaterialIcons name="delete" size={20} color={colors.error} />
              <Text style={[styles.menuItemText, { color: colors.error }]}>Delete Account</Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

const getStyles = (colors: ThemeColors) => {
  const styles = StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    flex1: {
      flex: 1,
    },
    accountNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
    },
    primaryPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: colors.primaryContainer,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
    },
    primaryPillText: {
      ...typography.labelMd,
      fontSize: 10,
      lineHeight: 14,
      fontFamily: 'Manrope_700Bold',
      color: colors.onPrimaryContainer,
    },
    chartContainer: {
      marginTop: 12,
      height: 142,
      overflow: 'visible',
      alignItems: 'center',
      justifyContent: 'center',
    },
    setLimitPromptRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 4,
    },
    contentGap24: {
      gap: 24,
    },
    gap12: {
      gap: 12,
    },
    gap8: {
      gap: 8,
    },
    billingCycleHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    dueAlertTextUrgent: {
      color: colors.onErrorContainer,
      fontWeight: '700',
    },
    dueAlertTextNormal: {
      color: colors.onSurface,
    },
    creditUtilizationSection: {
      marginTop: 8,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: colors.outlineVariant,
      gap: 8,
    },
    creditUtilizationHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    creditUtilizationTitle: {
      ...typography.labelMd,
      color: colors.onSurface,
      fontWeight: '600',
    },
    utilizationBadge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 12,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    utilizationBadgeText: {
      ...typography.labelMd,
      fontFamily: 'Manrope_700Bold',
    },
    utilizationTrack: {
      height: 6,
      backgroundColor: colors.surfaceContainerHighest,
      borderRadius: 3,
      overflow: 'hidden',
    },
    utilizationFill: {
      height: '100%',
      borderRadius: 3,
    },
    utilizationStatsRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    utilizationStatText: {
      ...typography.bodyMd,
      fontSize: 12,
      color: colors.onSurfaceVariant,
    },
    utilizationStatValue: {
      fontWeight: '600',
      color: colors.onSurface,
    },
    utilizationDangerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 2,
    },
    utilizationDangerText: {
      ...typography.bodyMd,
      fontSize: 11,
      color: colors.error,
      fontWeight: '500',
      flex: 1,
      flexShrink: 1,
    },
    setLimitPromptText: {
      ...typography.bodyMd,
      fontSize: 12,
      color: colors.primary,
      fontWeight: '500',
      flex: 1,
      flexShrink: 1,
    },
    noBorderBottom: {
      borderBottomWidth: 0,
    },
    txSkeletonTextCol: {
      flex: 1,
      gap: 6,
      marginLeft: 12,
    },
    txTitleCol: {
      flex: 1,
      justifyContent: 'center',
    },
    viewAllText: {
      color: colors.primary,
      fontWeight: '500',
    },

    headerRightActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    iconButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    menuModalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.18)',
    },
    menuPopup: {
      position: 'absolute',
      right: 16,
      backgroundColor: colors.surfaceContainerHigh,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: 0.16,
      shadowRadius: 16,
      elevation: 12,
      minWidth: 220,
      overflow: 'hidden',
    },
    menuItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 14,
      gap: 12,
    },
    menuItemText: {
      ...typography.bodyLg,
      color: colors.onSurface,
    },
    importStatementCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      borderRadius: 16,
      padding: 14,
    },
    importStatementIconBox: {
      width: 42,
      height: 42,
      borderRadius: 21,
      backgroundColor: colors.primaryContainer,
      alignItems: 'center',
      justifyContent: 'center',
    },
    importStatementTitle: {
      ...typography.bodyLg,
      fontSize: 15,
      lineHeight: 22,
      fontWeight: '700',
      color: colors.onSurface,
    },
    importStatementSubtitle: {
      ...typography.bodySm,
      lineHeight: 18,
      color: colors.onSurfaceVariant,
      marginTop: 2,
    },
    scrollContent: {
      padding: 20,
      paddingBottom: 40,
      gap: 24,
    },
    card: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderRadius: 16,
      padding: 20,
      gap: 24,
      shadowColor: colors.onSurface,
      shadowOffset: { width: 0, height: 4 },
      shadowOpacity: 0.02,
      shadowRadius: 12,
      elevation: 2,
    },
    cardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    },
    accountLabel: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
      textTransform: 'uppercase',
      letterSpacing: Platform.OS === 'ios' ? 1 : 0,
      marginBottom: 4,
    },
    balanceText: {
      ...typography.displayLg,
      fontSize: 32,
      color: colors.onSurface,
    },
    institutionText: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      marginTop: 4,
    },
    chartAxisRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 4,
      paddingHorizontal: 2,
    },
    chartAxisText: {
      ...typography.labelMd,
      fontSize: 10,
      color: colors.onSurfaceVariant,
    },
    accountIconBox: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: colors.surfaceContainer,
      alignItems: 'center',
      justifyContent: 'center',
    },
    statsGrid: {
      flexDirection: 'row',
      gap: 12,
    },
    statBox: {
      flex: 1,
      backgroundColor: colors.surfaceContainerLow,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderRadius: 12,
      padding: 12,
    },
    statLabel: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
      marginBottom: 4,
    },
    statValue: {
      ...typography.bodyLg,
      fontWeight: '600',
      color: colors.onSurface,
    },
    section: {
      gap: 16,
    },
    sectionTitle: {
      ...typography.headlineSm,
      color: colors.onSurface,
    },
    emptyActivityBox: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderStyle: 'dashed',
      padding: 32,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
    },
    emptyActivityText: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      textAlign: 'center',
    },
    transactionsList: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      overflow: 'hidden',
    },
    transactionItem: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.outlineVariant,
    },
    txLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      flex: 1,
      paddingRight: 12,
    },
    txIconBox: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.surfaceContainer,
      alignItems: 'center',
      justifyContent: 'center',
    },
    txTitle: {
      ...typography.bodyLg,
      fontWeight: '500',
      color: colors.onSurface,
    },
    txSubtitle: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
    },
    txRight: {
      alignItems: 'flex-end',
      flexShrink: 0,
    },
    txAmount: {
      ...typography.dataLg,
      fontSize: 20,
      lineHeight: 28,
      color: colors.onSurface,
    },
    viewAllBtn: {
      padding: 16,
      alignItems: 'center',
      borderTopWidth: 1,
      borderTopColor: colors.surfaceContainer,
    },
    payBillBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: colors.primary,
      borderRadius: 12,
      paddingVertical: 14,
      marginTop: 16,
    },
    payBillBtnText: {
      ...typography.labelMd,
      color: colors.onPrimary,
      fontFamily: 'Manrope_700Bold',
    },
    accountQuickActionsCol: {
      gap: 8,
    },
    secondaryActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      paddingVertical: 12,
    },
    secondaryActionBtnText: {
      ...typography.labelMd,
      color: colors.primary,
      fontFamily: 'Manrope_600SemiBold',
    },
    billingCycleCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      padding: 16,
      gap: 12,
    },
    billingCycleHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    billingCycleTitle: {
      ...typography.labelMd,
      color: colors.onSurface,
      fontWeight: '700',
    },
    billingCycleGrid: {
      flexDirection: 'row',
      gap: 12,
    },
    billingStatBox: {
      flex: 1,
      backgroundColor: colors.surfaceContainer,
      borderRadius: 10,
      padding: 10,
      gap: 2,
    },
    billingStatLabel: {
      ...typography.bodyMd,
      fontSize: 11,
      color: colors.onSurfaceVariant,
    },
    billingStatValue: {
      ...typography.bodyLg,
      fontWeight: '700',
      color: colors.onSurface,
    },
    dueAlertBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderRadius: 8,
    },
    dueAlertText: {
      ...typography.bodyMd,
      fontSize: 12,
      lineHeight: 16,
    },
    addBillingCyclePrompt: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 6,
    },
    addBillingCycleText: {
      ...typography.bodyMd,
      fontSize: 13,
      lineHeight: 18,
      color: colors.primary,
      fontWeight: '600',
      flex: 1,
      flexShrink: 1,
    },
  });
  return styles;
};
