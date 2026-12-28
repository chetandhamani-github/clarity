import { Header, ListSkeleton, NoNetworkView, SkeletonBox, SkeletonText, Text, useAlert, useToast } from '@/components/ui';
import { useAccounts } from '@/hooks/use-accounts';
import { useMonthlyAiDigest } from '@/hooks/use-ai-digest';
import { useBudgetPlan, useCategorySpending } from '@/hooks/use-budget';
import { useFinancialHealth } from '@/hooks/use-financial-health';
import { useInvestments } from '@/hooks/use-investments';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import {
  useDeleteRecurringTransaction,
  useMonthlyReports,
  useMonthlyTotals,
  useRecurringTransactions,
  useTopMerchants,
} from '@/hooks/use-transactions';
import { useAppStore } from '@/store/use-app-store';
import { radius, ThemeColors, typography, useTheme } from '@/theme';
import { computeAdditionalHoldingsValue, computeNetWorth } from '@/utils/account-metrics';
import { formatCurrency, formatCurrencyPrivacy } from '@/utils/format';
import { getCategoryIcon } from '@/utils/icons';
import { getTransactionDisplayName } from '@/utils/transaction-display';
import { MaterialIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';

export default function AnalyticsScreen() {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const router = useRouter();
  const insets = useSafeInsets();
  const params = useLocalSearchParams<{ month?: string; year?: string }>();
  const { hideBalances, toggleHideBalances } = useAppStore();

  const now = new Date();
  const [selectedMonth, setSelectedMonth] = useState<number>(
    params.month ? parseInt(params.month, 10) : now.getMonth() + 1
  );
  const [selectedYear, setSelectedYear] = useState<number>(
    params.year ? parseInt(params.year, 10) : now.getFullYear()
  );

  useEffect(() => {
    if (params.month) setSelectedMonth(parseInt(params.month, 10));
    if (params.year) setSelectedYear(parseInt(params.year, 10));
  }, [params.month, params.year]);

  const { totals, isLoading: loadingTotals } = useMonthlyTotals(selectedMonth, selectedYear);
  const { accounts, isLoading: loadingAccounts } = useAccounts();
  const { spending, isLoading: loadingSpending } = useCategorySpending(selectedMonth, selectedYear);
  const { plan: budgetPlan, isLoading: loadingPlan } = useBudgetPlan(selectedMonth, selectedYear);
  const { report: healthReport, isLoading: loadingHealth } = useFinancialHealth(
    selectedMonth,
    selectedYear
  );
  const { merchants, isLoading: loadingMerchants } = useTopMerchants(
    selectedMonth,
    selectedYear,
    5
  );
  const { transactions: recurring, isLoading: loadingRecurring } = useRecurringTransactions();
  const { mutate: deleteRecurring } = useDeleteRecurringTransaction();
  const { showAlert } = useAlert();
  const { showToast } = useToast();
  const { reports, isLoading: loadingReports } = useMonthlyReports();

  const isLoading =
    loadingTotals ||
    loadingAccounts ||
    loadingSpending ||
    loadingMerchants ||
    loadingRecurring ||
    loadingReports ||
    loadingPlan;

  const {
    digest,
    isLoading: loadingDigest,
    isRetrying: retryingDigest,
    isOffline: digestOffline,
    isError: digestError,
    retry: handleRetryDigest,
  } = useMonthlyAiDigest({
    month: selectedMonth,
    year: selectedYear,
    totals,
    budgetPlan,
    spending,
    healthReport,
    isDataReady: !isLoading && !loadingHealth,
  });

  const handleOpenCopilot = () => {
    router.navigate({
      pathname: '/(app)/copilot',
      params: { month: selectedMonth.toString(), year: selectedYear.toString() },
    });
  };

  const handleCancelRecurring = (tx: any) => {
    const title = getTransactionDisplayName(tx);
    showAlert(
      'Cancel Recurring Schedule',
      `Cancel the ${tx.frequency} recurring schedule for "${title}" (${formatCurrency(tx.amount)})?\n\nPast recorded transactions will not be deleted.`,
      [
        { text: 'Keep Schedule', style: 'cancel' },
        {
          text: 'Cancel Schedule',
          style: 'destructive',
          onPress: () => {
            deleteRecurring(tx.id, {
              onSuccess: () => {
                showToast('Recurring schedule cancelled', 'success');
              },
            });
          },
        },
      ]
    );
  };

  const netCashFlow = totals.income - totals.expenses;
  const savingsRate = totals.income > 0 ? (netCashFlow / totals.income) * 100 : 0;
  const digestHealthScore = healthReport?.overallScore ?? digest?.financialHealthScore ?? 0;

  const { holdings } = useInvestments();
  const additionalHoldingsValue = computeAdditionalHoldingsValue(accounts, holdings);
  const { totalAssets: assets, totalLiabilities: liabilities, netWorth } = computeNetWorth(
    accounts,
    additionalHoldingsValue
  );

  // For Net Worth bars
  const totalAssetsLiabilities = assets + liabilities;
  const assetsPercent = totalAssetsLiabilities > 0 ? (assets / totalAssetsLiabilities) * 100 : 0;
  const liabilitiesPercent =
    totalAssetsLiabilities > 0 ? (liabilities / totalAssetsLiabilities) * 100 : 0;

  const selectedDateObj = new Date(selectedYear, selectedMonth - 1, 1);
  const currentMonthName = selectedDateObj.toLocaleString('default', {
    month: 'long',
    year: 'numeric',
  });

  const handlePrevMonth = () => {
    if (selectedMonth === 1) {
      setSelectedMonth(12);
      setSelectedYear((y) => y - 1);
    } else {
      setSelectedMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (selectedMonth === 12) {
      setSelectedMonth(1);
      setSelectedYear((y) => y + 1);
    } else {
      setSelectedMonth((m) => m + 1);
    }
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <Header
        showBack
        title="Analytics Overview"
        rightNode={
          <TouchableOpacity
            style={styles.iconButton}
            onPress={() => router.navigate('/export-statement')}
          >
            <MaterialIcons name="download" size={24} color={colors.primary} />
          </TouchableOpacity>
        }
      />

      <ScrollView
        style={styles.flex1}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 120 }]}
        showsVerticalScrollIndicator={false}
      >
        {isLoading ? (
          <ListSkeleton />
        ) : (
          <>
            <View style={styles.contentGap24}>
              {/* Month Selector & Export Header */}
              <View style={styles.pageHeader}>
                <View style={styles.monthSelectorContainer}>
                  <TouchableOpacity style={styles.arrowBtn} onPress={handlePrevMonth}>
                    <MaterialIcons name="chevron-left" size={24} color={colors.onSurface} />
                  </TouchableOpacity>
                  <Text style={styles.dateInsightsText}>{currentMonthName}</Text>
                  <TouchableOpacity style={styles.arrowBtn} onPress={handleNextMonth}>
                    <MaterialIcons name="chevron-right" size={24} color={colors.onSurface} />
                  </TouchableOpacity>
                </View>
                <View style={styles.headerActionsRow}>
                  <TouchableOpacity
                    style={styles.privacyButton}
                    onPress={toggleHideBalances}
                    accessibilityLabel="Toggle privacy mode"
                  >
                    <MaterialIcons
                      name={hideBalances ? 'visibility-off' : 'visibility'}
                      size={20}
                      color={colors.onSurfaceVariant}
                    />
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.exportButton}
                    onPress={() => router.navigate('/export-statement')}
                  >
                    <Text style={styles.exportButtonText}>Export</Text>
                    <MaterialIcons name="download" size={16} color={colors.onPrimary} />
                  </TouchableOpacity>
                </View>
              </View>

              {/* Bento Grid: Key Metrics & Cash Flow */}
              <View style={styles.bentoGrid}>
                {/* Cash Flow Card */}
                <View style={styles.cashFlowCard}>
                  <View style={styles.cashFlowHeader}>
                    <Text style={styles.cashFlowLabel}>NET CASH FLOW</Text>
                    <View
                      style={[
                        styles.cashFlowBadge,
                        {
                          backgroundColor:
                            netCashFlow >= 0 ? colors.primaryContainer : colors.errorContainer,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.cashFlowBadgeText,
                          {
                            color:
                              netCashFlow >= 0
                                ? colors.onPrimaryContainer
                                : colors.onErrorContainer,
                          },
                        ]}
                        numberOfLines={1}
                      >
                        {netCashFlow >= 0 ? '+' : ''}
                        {formatCurrencyPrivacy(netCashFlow, false, hideBalances)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.inOutRow}>
                    <Text
                      style={styles.inOutAmount}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                    >
                      {formatCurrencyPrivacy(totals.income, false, hideBalances)}
                    </Text>
                    <Text style={styles.inOutLabel}>In</Text>
                    <Text style={styles.inOutDivider}>/</Text>
                    <Text
                      style={styles.inOutAmountOut}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                    >
                      {formatCurrencyPrivacy(totals.expenses, false, hideBalances)}
                    </Text>
                    <Text style={styles.inOutLabel}>Out</Text>
                  </View>
                  <Text style={styles.savedMessage}>
                    {totals.income <= 0
                      ? totals.expenses > 0
                        ? 'No income transactions recorded this month.'
                        : 'No cash flow activity recorded this month.'
                      : netCashFlow >= 0
                      ? `You saved ${savingsRate.toFixed(1)}% of your income this month.`
                      : `You spent more than your income by ${Math.abs(savingsRate).toFixed(1)}% this month.`}
                  </Text>

                  {/* Simplified Bar Chart Representation */}
                  <View style={styles.barChartContainer}>
                    {reports
                      .slice(0, 6)
                      .reverse()
                      .map((report, idx, arr) => {
                        const isLast = idx === arr.length - 1;
                        // Calculate height based on max expenses to give a relative sense of scale
                        const maxExpenses =
                          arr.length > 0 ? Math.max(...arr.map((r) => r.expenses), 1) : 1;
                        const heightPct = Math.max((report.expenses / maxExpenses) * 100, 10); // min 10% height

                        let monthShort = '';
                        try {
                          const parts = report.datePrefix.split('-');
                          const reportDate = new Date(
                            parseInt(parts[0], 10),
                            parseInt(parts[1], 10) - 1,
                            1
                          );
                          monthShort = reportDate.toLocaleString('default', { month: 'short' });
                        } catch {
                          monthShort = '';
                        }

                        return (
                          <View style={styles.barColumn} key={report.datePrefix}>
                            <View
                              style={[
                                isLast ? styles.barValueActive : styles.barValue,
                                { height: `${heightPct}%` },
                              ]}
                            />
                            {isLast && (
                              <View style={styles.tooltip}>
                                <Text style={styles.tooltipText}>{monthShort}</Text>
                              </View>
                            )}
                          </View>
                        );
                      })}

                    {/* Fill remaining with empty bars if less than 6 months of data */}
                    {Array.from({ length: Math.max(0, 6 - reports.length) }).map((_, idx) => (
                      <View style={styles.barColumn} key={`empty-${idx}`}>
                        <View style={[styles.barValue, styles.emptyBarHeight]} />
                      </View>
                    ))}
                  </View>
                </View>

                {/* Net Worth Card */}
                <View style={styles.netWorthCard}>
                  <View>
                    <Text style={styles.netWorthLabel}>NET WORTH</Text>
                    <Text style={styles.netWorthAmount} numberOfLines={1} adjustsFontSizeToFit>
                      {formatCurrencyPrivacy(netWorth, false, hideBalances)}
                    </Text>
                  </View>

                  <View style={styles.netWorthBars}>
                    <View style={styles.netWorthBarRow}>
                      <View style={styles.netWorthBarTextRow}>
                        <Text style={styles.netWorthBarLabel}>Assets</Text>
                        <Text style={styles.netWorthBarValue}>{formatCurrencyPrivacy(assets, false, hideBalances)}</Text>
                      </View>
                      <View style={styles.progressBarTrack}>
                        <View
                          style={[
                            styles.progressBarFill,
                            {
                              backgroundColor: colors.primary,
                              width: `${Math.max(2, assetsPercent)}%`,
                            },
                          ]}
                        />
                      </View>
                    </View>

                    <View style={styles.netWorthBarRow}>
                      <View style={styles.netWorthBarTextRow}>
                        <Text style={styles.netWorthBarLabel}>Liabilities</Text>
                        <Text style={styles.netWorthBarValue}>{formatCurrencyPrivacy(liabilities, false, hideBalances)}</Text>
                      </View>
                      <View style={styles.progressBarTrack}>
                        <View
                          style={[
                            styles.progressBarFill,
                            {
                              backgroundColor: colors.outlineVariant,
                              width: `${Math.max(2, liabilitiesPercent)}%`,
                            },
                          ]}
                        />
                      </View>
                    </View>
                  </View>
                </View>
              </View>

              {/* AI Financial Digest */}
              <View style={styles.card}>
                <View style={styles.aiDigestHeader}>
                  <View style={styles.aiDigestTitleRow}>
                    <MaterialIcons name="auto-awesome" size={20} color={colors.primary} />
                    <Text style={styles.cardTitle}>Clarity AI Digest</Text>
                  </View>
                  <TouchableOpacity
                    style={styles.copilotHeaderBtn}
                    onPress={handleOpenCopilot}
                    activeOpacity={0.7}
                  >
                    <MaterialIcons name="chat" size={16} color={colors.onPrimaryContainer} />
                    <Text style={styles.copilotBtnText}>Ask Copilot</Text>
                  </TouchableOpacity>
                </View>

                {loadingDigest ? (
                  <View style={styles.digestSkeletonContainer}>
                    <SkeletonBox width={140} height={24} borderRadius={radius.full} />
                    <SkeletonText width="85%" height={16} />
                    <SkeletonText width="95%" height={14} />
                    <SkeletonText width="65%" height={14} />
                    <View style={styles.digestSkeletonSubList}>
                      <SkeletonText width="90%" height={13} />
                      <SkeletonText width="80%" height={13} />
                    </View>
                  </View>
                ) : digest ? (
                  <View style={styles.aiDigestContent}>
                    <View style={styles.digestScoreRow}>
                      <View
                        style={[
                          styles.digestScoreBadge,
                          {
                            backgroundColor:
                              digestHealthScore >= 70
                                ? colors.primaryContainer
                                : digestHealthScore >= 40
                                ? colors.surfaceContainerHigh
                                : colors.errorContainer,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.digestScoreText,
                            {
                              color:
                                digestHealthScore >= 70
                                  ? colors.onPrimaryContainer
                                  : digestHealthScore >= 40
                                  ? colors.onSurface
                                  : colors.onErrorContainer,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          Health Score: {digestHealthScore}/100
                        </Text>
                      </View>
                    </View>

                    {digest.headline ? (
                      <Text style={[styles.digestSummaryText, styles.boldText]}>
                        {digest.headline}
                      </Text>
                    ) : null}

                    {digest.savingsAssessment ? (
                      <Text style={styles.digestSummaryText}>{digest.savingsAssessment}</Text>
                    ) : null}

                    {((digest.insights && digest.insights.length > 0) ||
                      (digest.actionableTips && digest.actionableTips.length > 0)) && (
                      <View style={styles.digestRecommendationsList}>
                        <Text style={styles.digestSectionTitle}>Key Observations & Actions</Text>
                        {digest.insights?.map((insight, idx) => (
                          <View key={`insight-${idx}`} style={styles.digestRecItem}>
                            <MaterialIcons name="insights" size={16} color={colors.secondary} />
                            <Text style={styles.digestRecText}>{insight}</Text>
                          </View>
                        ))}
                        {digest.actionableTips?.map((tip, idx) => (
                          <View key={`tip-${idx}`} style={styles.digestRecItem}>
                            <MaterialIcons name="check-circle" size={16} color={colors.primary} />
                            <Text style={styles.digestRecText}>{tip}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                ) : digestOffline ? (
                  <NoNetworkView
                    variant="card"
                    title="Clarity AI Digest Offline"
                    message="Clarity AI requires an active internet connection to generate your monthly financial insights."
                    onRetry={handleRetryDigest}
                    isRetrying={retryingDigest}
                  />
                ) : digestError ? (
                  <NoNetworkView
                    variant="card"
                    icon="cloud-off"
                    title="Clarity AI Digest Unavailable"
                    message="Clarity AI couldn't generate your monthly digest right now. Please try again."
                    onRetry={handleRetryDigest}
                    isRetrying={retryingDigest}
                  />
                ) : (
                  <View style={styles.aiEmptyBox}>
                    <Text style={styles.aiEmptyText}>
                      Track more transactions this month to generate smart AI insights.
                    </Text>
                    <TouchableOpacity
                      style={styles.copilotPromptBtn}
                      onPress={handleOpenCopilot}
                      activeOpacity={0.7}
                    >
                      <MaterialIcons name="chat-bubble-outline" size={16} color={colors.primary} />
                      <Text style={styles.copilotBtnText}>Ask Financial Copilot</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>

              {/* Spending by Category */}
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Spending by Category</Text>
                <View style={styles.categoryList}>
                  {spending
                    .filter((s) => s.spent > 0)
                    .sort((a, b) => b.spent - a.spent)
                    .slice(0, 5)
                    .map((cat, i) => {
                      const maxSpent = Math.max(...spending.map((s) => s.spent), 1);
                      const pct = (cat.spent / maxSpent) * 100;
                      return (
                        <View style={styles.categoryItem} key={i}>
                          <View style={styles.categoryRowTop}>
                            <View style={styles.categoryRowLeft}>
                              <View style={styles.categoryIconBox}>
                                <MaterialIcons
                                  name={getCategoryIcon(cat.category)}
                                  size={20}
                                  color={colors.onSurface}
                                />
                              </View>
                              <Text style={styles.categoryName} numberOfLines={1}>
                                {cat.category}
                              </Text>
                            </View>
                            <Text style={styles.categoryAmount} numberOfLines={1}>
                              {formatCurrencyPrivacy(cat.spent, false, hideBalances)}
                            </Text>
                          </View>
                          <View style={styles.progressBarTrack}>
                            <View
                              style={[
                                styles.progressBarFill,
                                {
                                  backgroundColor: i === 0 ? colors.primary : colors.outlineVariant,
                                  width: `${Math.max(2, pct)}%`,
                                },
                              ]}
                            />
                          </View>
                        </View>
                      );
                    })}

                  {spending.every((s) => s.spent === 0) && (
                    <Text style={styles.emptySpendingText}>
                      No spending data for this month.
                    </Text>
                  )}
                </View>
              </View>

              {/* Bottom Lists */}
              <View style={styles.listsGrid}>
                {/* Top Merchants */}
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Top Merchants</Text>
                  {merchants.length > 0 ? (
                    merchants.map((m, i) => (
                      <View style={styles.listItem} key={i}>
                        <View style={styles.listItemLeft}>
                          <View style={styles.avatarBox}>
                            <Text style={styles.avatarText}>
                              {m.merchant.substring(0, 2).toUpperCase()}
                            </Text>
                          </View>
                          <View style={styles.listItemTextContainer}>
                            <Text style={styles.listItemTitle} numberOfLines={1}>
                              {m.merchant}
                            </Text>
                            <Text style={styles.listItemSubtitle} numberOfLines={1}>
                              Expense
                            </Text>
                          </View>
                        </View>
                        <View style={styles.listItemRight}>
                          <Text style={styles.listItemAmount} numberOfLines={1}>
                            {formatCurrencyPrivacy(m.total, false, hideBalances)}
                          </Text>
                        </View>
                      </View>
                    ))
                  ) : (
                    <Text style={styles.emptyListText}>
                      No merchants found.
                    </Text>
                  )}
                </View>

                {/* Recurring */}
                <View style={styles.card}>
                  <View style={styles.recurringHeader}>
                    <Text style={[styles.cardTitle, styles.noMarginBottom]}>Recurring</Text>
                    <TouchableOpacity
                      style={styles.addRecurringBtn}
                      onPress={() =>
                        router.navigate({
                          pathname: '/add-transaction',
                          params: { recurring: '1' },
                        })
                      }
                    >
                      <Text style={styles.addRecurringText}>Add</Text>
                      <MaterialIcons name="add" size={16} color={colors.primary} />
                    </TouchableOpacity>
                  </View>

                  {recurring.length > 0 ? (
                    recurring.map((tx) => (
                      <TouchableOpacity
                        style={styles.listItem}
                        key={tx.id}
                        onPress={() => handleCancelRecurring(tx)}
                        activeOpacity={0.7}
                      >
                        <View style={styles.listItemLeft}>
                          <View style={styles.avatarBox}>
                            <MaterialIcons name="autorenew" size={20} color={colors.primary} />
                          </View>
                          <View style={styles.listItemTextContainer}>
                            <Text style={styles.listItemTitle} numberOfLines={1}>
                              {getTransactionDisplayName(tx)}
                            </Text>
                            <Text style={styles.listItemSubtitle} numberOfLines={1}>
                              {tx.type === 'transfer'
                                ? `${tx.accountName} → ${tx.toAccountName || 'Unknown'} • ${tx.frequency}`
                                : `${tx.category} • ${tx.frequency}`}
                              {tx.nextProcessDate ? ` • Next: ${tx.nextProcessDate}` : ''}
                            </Text>
                          </View>
                        </View>
                        <View style={styles.listItemRight}>
                          <Text style={styles.listItemAmount} numberOfLines={1}>
                            {formatCurrencyPrivacy(tx.amount, false, hideBalances)}
                          </Text>
                          <MaterialIcons name="delete-outline" size={18} color={colors.outline} />
                        </View>
                      </TouchableOpacity>
                    ))
                  ) : (
                    <Text style={styles.emptyListText}>
                      No recurring transactions.
                    </Text>
                  )}
                </View>
              </View>
            </View>
          </>
        )}
      </ScrollView>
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
    contentGap24: {
      gap: 24,
    },
    headerActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    emptyBarHeight: {
      height: '10%',
    },
    digestSkeletonContainer: {
      gap: 12,
      paddingVertical: 4,
    },
    digestSkeletonSubList: {
      gap: 8,
      marginTop: 4,
    },
    boldText: {
      fontWeight: '700',
    },
    emptySpendingText: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      textAlign: 'center',
    },
    emptyListText: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      textAlign: 'center',
      padding: 16,
    },
    noMarginBottom: {
      marginBottom: 0,
    },

    iconButton: {
      padding: 8,
      borderRadius: 24,
    },
    scrollContent: {
      padding: 20,
      paddingBottom: 40,
      gap: 24,
    },
    pageHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    monthSelectorContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.surfaceContainerLow,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 12,
    },
    arrowBtn: {
      padding: 4,
      borderRadius: 8,
    },
    dateInsightsText: {
      ...typography.headlineSm,
      color: colors.onSurface,
      fontSize: 16,
      lineHeight: 22,
    },
    privacyButton: {
      padding: 8,
      borderRadius: 8,
      backgroundColor: colors.surfaceContainerLow,
      alignItems: 'center',
      justifyContent: 'center',
    },
    exportButton: {
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 8,
    },
    exportButtonText: {
      ...typography.labelMd,
      color: colors.onPrimary,
    },
    bentoGrid: {
      gap: 12,
    },
    cashFlowCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderRadius: 16,
      padding: 20,
    },
    cashFlowHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 24,
    },
    cashFlowLabel: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
      letterSpacing: Platform.OS === 'ios' ? 0.6 : 0,
    },
    cashFlowBadge: {
      backgroundColor: colors.surfaceContainer,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      flexShrink: 0,
    },
    cashFlowBadgeText: {
      ...typography.labelMd,
      color: colors.onSurface,
    },
    inOutRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      marginBottom: 8,
    },
    inOutAmount: {
      ...typography.dataLg,
      fontSize: 24,
      lineHeight: 32,
      color: colors.onSurface,
      marginRight: 8,
      flexShrink: 1,
    },
    inOutAmountOut: {
      ...typography.dataLg,
      fontSize: 24,
      lineHeight: 32,
      color: colors.onSurface,
      opacity: 0.6,
      marginRight: 8,
      flexShrink: 1,
    },
    inOutLabel: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
    },
    inOutDivider: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      marginHorizontal: 8,
    },
    savedMessage: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      fontSize: 14,
      marginBottom: 24,
    },
    barChartContainer: {
      height: 120,
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 8,
      paddingTop: 24, // Space for tooltip
      overflow: 'visible',
    },
    barColumn: {
      flex: 1,
      height: '100%',
      justifyContent: 'flex-end',
      position: 'relative',
    },
    barValue: {
      width: '100%',
      backgroundColor: colors.surfaceContainerHigh,
      borderTopLeftRadius: 4,
      borderTopRightRadius: 4,
    },
    barValueActive: {
      width: '100%',
      backgroundColor: colors.primary,
      borderTopLeftRadius: 4,
      borderTopRightRadius: 4,
    },
    tooltip: {
      position: 'absolute',
      top: -24,
      left: '50%',
      transform: [{ translateX: -12 }],
      backgroundColor: colors.inverseSurface,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 4,
      alignItems: 'center',
      justifyContent: 'center',
    },
    tooltipText: {
      color: colors.inverseOnSurface,
      fontSize: 10,
      lineHeight: 14,
      fontWeight: '600',
    },
    netWorthCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderRadius: 16,
      padding: 20,
      flexDirection: 'column',
      justifyContent: 'space-between',
    },
    netWorthLabel: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
      letterSpacing: Platform.OS === 'ios' ? 0.6 : 0,
      marginBottom: 8,
    },
    netWorthAmount: {
      ...typography.dataLg,
      fontSize: 28,
      color: colors.onSurface,
    },
    netWorthBars: {
      marginTop: 24,
      gap: 16,
    },
    netWorthBarRow: {
      gap: 4,
    },
    netWorthBarTextRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
    },
    netWorthBarLabel: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
    },
    netWorthBarValue: {
      ...typography.bodyMd,
      color: colors.onSurface,
      fontWeight: '600',
    },
    progressBarTrack: {
      height: 6,
      backgroundColor: colors.surfaceContainerHigh,
      borderRadius: 3,
      overflow: 'hidden',
    },
    progressBarFill: {
      height: '100%',
      borderRadius: 3,
    },
    card: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderRadius: 16,
      padding: 16,
    },
    cardTitle: {
      ...typography.headlineSm,
      color: colors.onSurface,
      marginBottom: 16,
    },
    categoryList: {
      gap: 24,
    },
    categoryItem: {
      gap: 4,
    },
    categoryRowTop: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 4,
    },
    categoryRowLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginRight: 8,
    },
    categoryIconBox: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.surfaceContainer,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    categoryName: {
      ...typography.bodyLg,
      color: colors.onSurface,
      fontWeight: '600',
      flex: 1,
    },
    categoryAmount: {
      ...typography.bodyLg,
      color: colors.onSurface,
      fontWeight: '600',
      flexShrink: 0,
      textAlign: 'right',
    },
    listsGrid: {
      gap: 24,
    },
    listItem: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 12,
    },
    listItemLeft: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      marginRight: 8,
    },
    avatarBox: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: colors.surfaceContainer,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    avatarText: {
      ...typography.labelMd,
      color: colors.onSurface,
    },
    listItemTextContainer: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
    },
    listItemTitle: {
      ...typography.bodyLg,
      color: colors.onSurface,
      fontWeight: '600',
    },
    listItemSubtitle: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
    },
    listItemRight: {
      alignItems: 'flex-end',
      justifyContent: 'center',
      flexShrink: 0,
      gap: 4,
    },
    listItemAmount: {
      ...typography.bodyLg,
      color: colors.onSurface,
      fontWeight: '600',
      textAlign: 'right',
    },
    recurringHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 16,
    },
    addRecurringBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    addRecurringText: {
      ...typography.labelMd,
      color: colors.primary,
    },
    aiDigestHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 12,
    },
    aiDigestTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    copilotHeaderBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.primaryContainer,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 16,
    },
    copilotBtnText: {
      ...typography.labelMd,
      color: colors.onPrimaryContainer,
      fontWeight: '600',
    },
    aiDigestContent: {
      gap: 12,
    },
    digestScoreRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    digestScoreBadge: {
      paddingHorizontal: 12,
      paddingVertical: 4,
      borderRadius: 20,
      flexShrink: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    digestScoreText: {
      ...typography.labelMd,
      fontFamily: 'Manrope_700Bold',
      lineHeight: 16,
      textAlignVertical: 'center',
    },
    digestSummaryText: {
      ...typography.bodyMd,
      color: colors.onSurface,
      lineHeight: 20,
    },
    digestRecommendationsList: {
      gap: 8,
      marginTop: 4,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: colors.outlineVariant,
    },
    digestSectionTitle: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
      fontWeight: '600',
    },
    digestRecItem: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
    },
    digestRecText: {
      ...typography.bodyMd,
      fontSize: 13,
      lineHeight: 18,
      color: colors.onSurface,
      flex: 1,
    },
    aiEmptyBox: {
      alignItems: 'center',
      paddingVertical: 16,
      gap: 12,
    },
    aiEmptyText: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      textAlign: 'center',
    },
    copilotPromptBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      backgroundColor: colors.surfaceContainerHigh,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
    },
  });
  return styles;
};
