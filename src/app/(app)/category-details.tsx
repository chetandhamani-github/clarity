import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { CategoryCapModal } from '@/components/budget/CategoryCapModal';
import { Header, ProgressBar, Text, useToast } from '@/components/ui';
import { normalizeCategoryName } from '@/constants/categories';
import {
  useBudgetPlan,
  useCategorySpending,
  useCreateCategory,
  useUpdateCategory,
} from '@/hooks/use-budget';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import { useTransactions } from '@/hooks/use-transactions';
import { useAppStore } from '@/store/use-app-store';
import { radius, ThemeColors, typography, useTheme } from '@/theme';
import {
  extractCategoryTransactions,
  getMonthDateBounds,
  shiftMonthYear,
} from '@/utils/category-analytics';
import { formatCurrencyPrivacy, formatDate, formatTransactionTime } from '@/utils/format';
import { getCategoryIcon } from '@/utils/icons';
import { getTransactionDisplayName } from '@/utils/transaction-display';
import type { BucketType, CategorySpending } from '@/types';

const BUCKET_META: Record<BucketType, { label: string; color: string }> = {
  needs: { label: 'NEEDS', color: '#3B82F6' },
  wants: { label: 'WANTS', color: '#EC4899' },
  savings: { label: 'SAVINGS', color: '#10B981' },
};

function parseParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function CategoryDetailsScreen() {
  const params = useLocalSearchParams<{
    category?: string | string[];
    month?: string | string[];
    year?: string | string[];
  }>();

  const rawCategory = parseParam(params.category) ?? 'Other';
  const categoryName = normalizeCategoryName(rawCategory, 'expense');

  const now = useMemo(() => new Date(), []);
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  const initialMonth = Number(parseParam(params.month));
  const initialYear = Number(parseParam(params.year));

  const [selectedPeriod, setSelectedPeriod] = useState(() => ({
    month:
      Number.isInteger(initialMonth) && initialMonth >= 1 && initialMonth <= 12
        ? initialMonth
        : currentMonth,
    year:
      Number.isInteger(initialYear) && initialYear >= 2000 && initialYear <= 2100
        ? initialYear
        : currentYear,
  }));
  const [capModalVisible, setCapModalVisible] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const paramMonth = parseParam(params.month);
  const paramYear = parseParam(params.year);
  useEffect(() => {
    const nextMonth = Number(paramMonth);
    const nextYear = Number(paramYear);
    if (
      Number.isInteger(nextMonth) &&
      nextMonth >= 1 &&
      nextMonth <= 12 &&
      Number.isInteger(nextYear) &&
      nextYear >= 2000 &&
      nextYear <= 2100
    ) {
      setSelectedPeriod({ month: nextMonth, year: nextYear });
    }
  }, [paramMonth, paramYear]);

  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const insets = useSafeInsets();
  const router = useRouter();
  const { showToast } = useToast();
  const hideBalances = useAppStore((state) => state.hideBalances);

  const updateCategoryMutation = useUpdateCategory();
  const createCategoryMutation = useCreateCategory();

  const { month, year } = selectedPeriod;
  const isCurrentMonth = month === currentMonth && year === currentYear;
  const prevPeriod = useMemo(() => shiftMonthYear(month, year, -1), [month, year]);
  const isPreviousMonth =
    month === shiftMonthYear(currentMonth, currentYear, -1).month &&
    year === shiftMonthYear(currentMonth, currentYear, -1).year;

  const { dateFrom, dateTo, daysInMonth } = useMemo(
    () => getMonthDateBounds(month, year),
    [month, year]
  );
  const monthLabel = useMemo(
    () =>
      new Date(year, month - 1, 1).toLocaleString('default', {
        month: 'long',
        year: 'numeric',
      }),
    [month, year]
  );
  const shortMonthLabel = useMemo(
    () => new Date(year, month - 1, 1).toLocaleString('default', { month: 'short' }),
    [month, year]
  );

  const { plan, refetch: refetchPlan } = useBudgetPlan(month, year);
  const {
    spending,
    isLoading: spendingLoading,
    refetch: refetchSpending,
  } = useCategorySpending(month, year);
  const {
    spending: prevSpending,
    refetch: refetchPrevSpending,
  } = useCategorySpending(prevPeriod.month, prevPeriod.year);

  const txFilter = useMemo(
    () => ({ type: 'expense' as const, dateFrom, dateTo }),
    [dateFrom, dateTo]
  );
  const {
    transactions,
    isLoading: txLoading,
    refetch: refetchTransactions,
  } = useTransactions(txFilter);

  useFocusEffect(
    useCallback(() => {
      refetchPlan();
      refetchSpending();
      refetchPrevSpending();
      refetchTransactions();
    }, [refetchPlan, refetchSpending, refetchPrevSpending, refetchTransactions])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.allSettled([
      refetchPlan(),
      refetchSpending(),
      refetchPrevSpending(),
      refetchTransactions(),
    ]);
    setRefreshing(false);
  }, [refetchPlan, refetchSpending, refetchPrevSpending, refetchTransactions]);

  const categoryEntry = useMemo<CategorySpending>(() => {
    const match = spending.find(
      (c) => normalizeCategoryName(c.category, 'expense').toLowerCase() === categoryName.toLowerCase()
    );
    if (match) return match;
    return {
      category: categoryName,
      icon: getCategoryIcon(categoryName),
      limit: 0,
      spent: 0,
      bucketType: 'wants',
    };
  }, [spending, categoryName]);

  const prevCategorySpent = useMemo(() => {
    const match = prevSpending.find(
      (c) => normalizeCategoryName(c.category, 'expense').toLowerCase() === categoryName.toLowerCase()
    );
    return match?.spent ?? 0;
  }, [prevSpending, categoryName]);

  const breakdown = useMemo(
    () => extractCategoryTransactions(transactions, categoryName, 5),
    [transactions, categoryName]
  );

  const totalMonthExpenses = useMemo(
    () => spending.reduce((sum, item) => sum + item.spent, 0),
    [spending]
  );

  const bucketTotalTarget = useMemo(() => {
    if (!plan || plan.monthlyIncome <= 0) return 0;
    if (categoryEntry.bucketType === 'needs') {
      return (plan.monthlyIncome * plan.needsPercent) / 100;
    }
    if (categoryEntry.bucketType === 'wants') {
      return (plan.monthlyIncome * plan.wantsPercent) / 100;
    }
    return (plan.monthlyIncome * plan.savingsPercent) / 100;
  }, [plan, categoryEntry.bucketType]);

  const bucketMeta = BUCKET_META[categoryEntry.bucketType];
  const spent = txLoading ? categoryEntry.spent : breakdown.totalSpent;
  const limit = categoryEntry.limit;
  const hasLimit = limit > 0;
  const isExceeded = hasLimit && spent > limit;
  const pctOfCap = hasLimit ? Math.round((spent / limit) * 100) : 0;
  const isWarning = hasLimit && pctOfCap >= 80 && !isExceeded;
  const statusColor = isExceeded ? colors.error : isWarning ? '#F59E0B' : bucketMeta.color;

  const shareOfMonthPct =
    totalMonthExpenses > 0 ? Math.round((spent / totalMonthExpenses) * 1000) / 10 : 0;
  const shareOfBucketPct =
    bucketTotalTarget > 0 ? Math.round((spent / bucketTotalTarget) * 1000) / 10 : 0;

  const momDeltaInfo = useMemo(() => {
    if (prevCategorySpent <= 0) {
      return spent > 0
        ? { label: 'New', color: colors.onSurfaceVariant, sub: `vs ${formatCurrencyPrivacy(0, false, hideBalances)} last mo` }
        : { label: '—', color: colors.onSurfaceVariant, sub: 'No spend last mo' };
    }
    const deltaPct = Math.round(((spent - prevCategorySpent) / prevCategorySpent) * 100);
    const sign = deltaPct > 0 ? '+' : '';
    const isHigher = deltaPct > 0;
    const isLower = deltaPct < 0;
    const color =
      categoryEntry.bucketType === 'savings'
        ? isHigher
          ? colors.success
          : isLower
            ? colors.error
            : colors.onSurfaceVariant
        : isHigher
          ? colors.error
          : isLower
            ? colors.success
            : colors.onSurfaceVariant;
    return {
      label: `${sign}${deltaPct}%`,
      color,
      sub: `vs ${formatCurrencyPrivacy(prevCategorySpent, false, hideBalances)}`,
    };
  }, [prevCategorySpent, spent, categoryEntry.bucketType, colors, hideBalances]);

  const paceInfo = useMemo(() => {
    if (isCurrentMonth) {
      const daysPassed = Math.max(1, now.getDate());
      const daysLeft = Math.max(1, daysInMonth - daysPassed + 1);
      const dailyAvg = spent / daysPassed;
      const safeDaily = hasLimit ? Math.max(0, (limit - spent) / daysLeft) : null;
      return {
        label: `${formatCurrencyPrivacy(Math.round(dailyAvg), false, hideBalances)}/d`,
        sub:
          safeDaily !== null
            ? isExceeded
              ? 'Over monthly cap'
              : `${formatCurrencyPrivacy(Math.round(safeDaily), false, hideBalances)}/d left`
            : `${daysInMonth - now.getDate()}d remaining`,
      };
    }
    return {
      label: `${formatCurrencyPrivacy(Math.round(spent / Math.max(1, daysInMonth)), false, hideBalances)}/d`,
      sub: `${daysInMonth}d month avg`,
    };
  }, [isCurrentMonth, now, daysInMonth, spent, hasLimit, limit, isExceeded, hideBalances]);

  const handleSaveCap = (cat: CategorySpending, amount: number) => {
    if (updateCategoryMutation.isPending || createCategoryMutation.isPending) return;
    if (cat.id) {
      updateCategoryMutation.mutate(
        cat.id,
        { limit: amount },
        {
          onSuccess: () => {
            showToast(
              amount > 0
                ? `Budget cap for ${cat.category} set to ${formatCurrencyPrivacy(amount, false, hideBalances)}`
                : `Budget cap removed for ${cat.category}`,
              'success'
            );
            setCapModalVisible(false);
            refetchSpending();
          },
        }
      );
      return;
    }
    createCategoryMutation.mutate(
      {
        name: cat.category,
        kind: 'expense',
        bucketType: cat.bucketType,
        limit: amount,
        icon: cat.icon || getCategoryIcon(cat.category),
        sortOrder: 99,
      },
      {
        onSuccess: () => {
          showToast(`Budget cap saved for ${cat.category}`, 'success');
          setCapModalVisible(false);
          refetchSpending();
        },
      }
    );
  };

  const handleRemoveCap = (cat: CategorySpending) => {
    if (updateCategoryMutation.isPending || createCategoryMutation.isPending) return;
    if (!cat.id) {
      setCapModalVisible(false);
      return;
    }
    updateCategoryMutation.mutate(
      cat.id,
      { limit: 0 },
      {
        onSuccess: () => {
          showToast(`Budget cap removed for ${cat.category}`, 'info');
          setCapModalVisible(false);
          refetchSpending();
        },
      }
    );
  };

  const handleAddExpense = () => {
    const defaultDate = isCurrentMonth ? undefined : dateTo;
    router.navigate({
      pathname: '/(app)/add-transaction',
      params: {
        type: 'expense',
        category: categoryEntry.category,
        ...(defaultDate ? { date: defaultDate } : {}),
      },
    });
  };

  const handleOpenActivity = () => {
    if (isCurrentMonth) {
      router.push({
        pathname: '/(app)/transactions',
        params: {
          category: categoryEntry.category,
          type: 'expense',
          datePreset: 'this_month',
        },
      });
      return;
    }
    if (isPreviousMonth) {
      router.push({
        pathname: '/(app)/transactions',
        params: {
          category: categoryEntry.category,
          type: 'expense',
          datePreset: 'last_month',
        },
      });
      return;
    }
    router.push({
      pathname: '/(app)/transactions',
      params: {
        category: categoryEntry.category,
        type: 'expense',
        datePreset: 'custom',
        dateFrom,
        dateTo,
      },
    });
  };

  const isLoading = spendingLoading || txLoading;

  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <Header
        showBack
        title={categoryEntry.category}
        rightNode={
          <TouchableOpacity
            style={styles.headerActionBtn}
            onPress={() =>
              router.navigate({
                pathname: '/(app)/manage-categories',
                params: { bucket: categoryEntry.bucketType },
              })
            }
            accessibilityLabel="Manage categories"
          >
            <MaterialIcons name="tune" size={22} color={colors.onSurface} />
          </TouchableOpacity>
        }
      />

      <ScrollView
        style={styles.flex1}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        {/* Month Switcher */}
        <View style={styles.monthBar}>
          <TouchableOpacity
            style={styles.monthArrowBtn}
            onPress={() => setSelectedPeriod((prev) => shiftMonthYear(prev.month, prev.year, -1))}
            accessibilityLabel="Previous month"
          >
            <MaterialIcons name="chevron-left" size={22} color={colors.onSurface} />
          </TouchableOpacity>
          <View style={styles.monthCenter}>
            <Text style={styles.monthTitle}>{monthLabel}</Text>
            {isCurrentMonth && <Text style={styles.monthSub}>Current Month</Text>}
          </View>
          <TouchableOpacity
            style={[styles.monthArrowBtn, isCurrentMonth && styles.monthArrowDisabled]}
            disabled={isCurrentMonth}
            onPress={() => setSelectedPeriod((prev) => shiftMonthYear(prev.month, prev.year, 1))}
            accessibilityLabel="Next month"
          >
            <MaterialIcons
              name="chevron-right"
              size={22}
              color={isCurrentMonth ? colors.outlineVariant : colors.onSurface}
            />
          </TouchableOpacity>
        </View>

        {/* Hero Summary Card */}
        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View style={styles.heroIdentity}>
              <View style={[styles.heroIconWrap, { backgroundColor: bucketMeta.color + '1A' }]}>
                <MaterialIcons
                  name={getCategoryIcon(categoryEntry.category)}
                  size={24}
                  color={bucketMeta.color}
                />
              </View>
              <View style={styles.flex1}>
                <View style={styles.bucketPillRow}>
                  <View
                    style={[
                      styles.bucketBadge,
                      {
                        backgroundColor: bucketMeta.color + '1A',
                        borderColor: bucketMeta.color + '40',
                      },
                    ]}
                  >
                    <Text style={[styles.bucketBadgeText, { color: bucketMeta.color }]}>
                      {bucketMeta.label}
                    </Text>
                  </View>
                  <Text style={styles.shareText}>
                    {shareOfMonthPct}% of month
                  </Text>
                </View>
              </View>
            </View>

            {hasLimit && (
              <View
                style={[
                  styles.statusPill,
                  {
                    backgroundColor: statusColor + '18',
                    borderColor: statusColor + '40',
                  },
                ]}
              >
                <Text style={[styles.statusPillText, { color: statusColor }]} numberOfLines={1}>
                  {isExceeded
                    ? `+${formatCurrencyPrivacy(spent - limit, false, hideBalances)} over`
                    : `${formatCurrencyPrivacy(limit - spent, false, hideBalances)} left`}
                </Text>
              </View>
            )}
          </View>

          <View style={styles.heroAmountRow}>
            <Text style={styles.heroAmount} numberOfLines={1} adjustsFontSizeToFit>
              {formatCurrencyPrivacy(spent, false, hideBalances)}
            </Text>
            {hasLimit && (
              <Text style={styles.heroCapText} numberOfLines={1}>
                / {formatCurrencyPrivacy(limit, false, hideBalances)}
              </Text>
            )}
          </View>

          {hasLimit ? (
            <View style={styles.heroProgressWrap}>
              <ProgressBar
                progress={Math.min(1, spent / limit)}
                color={statusColor}
                backgroundColor={colors.surfaceContainerHigh}
              />
              <View style={styles.heroProgressMeta}>
                <Text style={styles.progressMetaText}>{pctOfCap}% of monthly cap</Text>
                {bucketTotalTarget > 0 && (
                  <Text style={styles.progressMetaText}>
                    {shareOfBucketPct}% of {bucketMeta.label.toLowerCase()} target
                  </Text>
                )}
              </View>
            </View>
          ) : (
            <Text style={styles.noCapNote}>
              No spending cap set for {categoryEntry.category}.
              {bucketTotalTarget > 0
                ? ` Currently ${shareOfBucketPct}% of your ${bucketMeta.label.toLowerCase()} target.`
                : ''}
            </Text>
          )}
        </View>

        {/* Context Metrics Strip */}
        <View style={styles.metricsRow}>
          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>vs Last Mo</Text>
            <Text
              style={[styles.metricValue, { color: momDeltaInfo.color }]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {momDeltaInfo.label}
            </Text>
            <Text style={styles.metricSub} numberOfLines={1}>
              {momDeltaInfo.sub}
            </Text>
          </View>

          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Daily Pace</Text>
            <Text style={styles.metricValue} numberOfLines={1} adjustsFontSizeToFit>
              {paceInfo.label}
            </Text>
            <Text style={styles.metricSub} numberOfLines={1}>
              {paceInfo.sub}
            </Text>
          </View>

          <View style={styles.metricCard}>
            <Text style={styles.metricLabel}>Transactions</Text>
            <Text style={styles.metricValue} numberOfLines={1}>
              {breakdown.transactionCount}
            </Text>
            <Text style={styles.metricSub} numberOfLines={1}>
              in {shortMonthLabel}
            </Text>
          </View>
        </View>

        {/* Quick Actions */}
        <View style={styles.actionsRow}>
          <TouchableOpacity
            style={styles.secondaryActionBtn}
            onPress={() => setCapModalVisible(true)}
            activeOpacity={0.75}
          >
            <MaterialIcons name="tune" size={18} color={colors.onSurface} />
            <Text style={styles.secondaryActionText} numberOfLines={1}>
              {hasLimit ? 'Edit Cap' : 'Set Cap'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.primaryActionBtn}
            onPress={handleAddExpense}
            activeOpacity={0.8}
          >
            <MaterialIcons name="add" size={18} color={colors.onPrimary} />
            <Text style={styles.primaryActionText} numberOfLines={1}>Add Expense</Text>
          </TouchableOpacity>
        </View>

        {isLoading && transactions.length === 0 ? (
          <View style={styles.loaderWrap}>
            <ActivityIndicator color={colors.primary} />
          </View>
        ) : (
          <>
            {/* Top Merchants */}
            {breakdown.topMerchants.length > 0 && (
              <View style={styles.sectionCard}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>Top Merchants</Text>
                  <Text style={styles.sectionMeta}>
                    {breakdown.topMerchants.length} shown
                  </Text>
                </View>

                <View style={styles.merchantList}>
                  {breakdown.topMerchants.map((merchant) => (
                    <View key={merchant.merchant} style={styles.merchantRow}>
                      <View style={styles.merchantTopLine}>
                        <View style={styles.merchantLeft}>
                          <Text style={styles.merchantName} numberOfLines={1}>
                            {merchant.merchant}
                          </Text>
                          <Text style={styles.merchantCount}>
                            {merchant.count} tx
                          </Text>
                        </View>
                        <Text style={styles.merchantAmount}>
                          {formatCurrencyPrivacy(merchant.total, false, hideBalances)}
                        </Text>
                      </View>
                      <View style={styles.merchantBarTrack}>
                        <View
                          style={[
                            styles.merchantBarFill,
                            {
                              width: `${Math.min(100, merchant.sharePercent)}%`,
                              backgroundColor: bucketMeta.color,
                            },
                          ]}
                        />
                      </View>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* Category Transactions */}
            <View style={styles.sectionCard}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle} numberOfLines={1}>Transactions</Text>
                <TouchableOpacity
                  style={styles.sectionLinkBtn}
                  onPress={handleOpenActivity}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.sectionLink} numberOfLines={1}>View in Activity</Text>
                </TouchableOpacity>
              </View>

              {breakdown.items.length === 0 ? (
                <View style={styles.emptyBox}>
                  <MaterialIcons name="receipt-long" size={32} color={colors.onSurfaceVariant} />
                  <Text style={styles.emptyTitle}>No {categoryEntry.category} spend in {shortMonthLabel}</Text>
                  <Text style={styles.emptySub}>
                    Log an expense or switch months above to review past spending.
                  </Text>
                  <TouchableOpacity style={styles.emptyCta} onPress={handleAddExpense}>
                    <Text style={styles.emptyCtaText}>Add First Expense</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.txList}>
                  {breakdown.items.map((item, idx) => {
                    const { transaction: tx, attributedAmount, isSplit } = item;
                    const isLast = idx === breakdown.items.length - 1;
                    const timeStr = formatTransactionTime(tx.date, tx.createdAt);
                    const subtitleParts = [formatDate(tx.date, 'short')];
                    if (timeStr) subtitleParts.push(timeStr);
                    if (tx.accountName) subtitleParts.push(tx.accountName);

                    return (
                      <TouchableOpacity
                        key={`${tx.id}-${isSplit ? 'split' : 'full'}`}
                        style={[styles.txRow, isLast && styles.txRowLast]}
                        activeOpacity={0.7}
                        onPress={() => router.navigate(`/(app)/add-transaction?id=${tx.id}`)}
                      >
                        <View
                          style={[
                            styles.txIconWrap,
                            { backgroundColor: bucketMeta.color + '16' },
                          ]}
                        >
                          <MaterialIcons
                            name={getCategoryIcon(categoryEntry.category)}
                            size={18}
                            color={bucketMeta.color}
                          />
                        </View>
                        <View style={styles.txInfo}>
                          <View style={styles.txTitleRow}>
                            <Text style={styles.txTitle} numberOfLines={1}>
                              {getTransactionDisplayName(tx)}
                            </Text>
                            {isSplit && (
                              <View style={styles.splitBadge}>
                                <Text style={styles.splitBadgeText}>Split</Text>
                              </View>
                            )}
                          </View>
                          <Text style={styles.txSubtitle} numberOfLines={1}>
                            {subtitleParts.join(' • ')}
                          </Text>
                        </View>
                        <View style={styles.txAmountCol}>
                          <Text style={styles.txAmount}>
                            -{formatCurrencyPrivacy(attributedAmount, false, hideBalances)}
                          </Text>
                          {isSplit && (
                            <Text style={styles.txSplitNote}>
                              of {formatCurrencyPrivacy(tx.amount, false, hideBalances)}
                            </Text>
                          )}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </View>
          </>
        )}
      </ScrollView>

      <CategoryCapModal
        visible={capModalVisible}
        category={categoryEntry}
        lastMonthSpent={prevCategorySpent}
        periodLabel={`in ${shortMonthLabel}`}
        onClose={() => setCapModalVisible(false)}
        onSave={handleSaveCap}
        onRemove={handleRemoveCap}
        isSaving={updateCategoryMutation.isPending || createCategoryMutation.isPending}
      />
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
    headerActionBtn: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
    },
    scrollContent: {
      paddingHorizontal: 16,
      paddingTop: 8,
      paddingBottom: 32,
      gap: 14,
    },
    monthBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      paddingVertical: 8,
      paddingHorizontal: 8,
    },
    monthArrowBtn: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceContainerLow,
    },
    monthArrowDisabled: {
      opacity: 0.45,
    },
    monthCenter: {
      alignItems: 'center',
    },
    monthTitle: {
      ...typography.bodyLg,
      fontFamily: typography.fontFamilies.semiBold,
      color: colors.onSurface,
    },
    monthSub: {
      ...typography.labelSm,
      color: colors.primary,
      marginTop: 1,
    },
    heroCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      padding: 18,
      gap: 14,
    },
    heroTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    heroIdentity: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      flex: 1,
    },
    heroIconWrap: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bucketPillRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    bucketBadge: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      borderWidth: 1,
    },
    bucketBadgeText: {
      ...typography.labelSm,
    },
    shareText: {
      ...typography.bodySm,
      color: colors.onSurfaceVariant,
    },
    statusPill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 12,
      borderWidth: 1,
      flexShrink: 0,
    },
    statusPillText: {
      ...typography.labelSm,
      flexShrink: 0,
    },
    heroAmountRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      gap: 6,
    },
    heroAmount: {
      ...typography.dataLg,
      fontFamily: typography.fontFamilies.bold,
      color: colors.onSurface,
      flexShrink: 1,
    },
    heroCapText: {
      ...typography.bodyLg,
      fontFamily: typography.fontFamilies.medium,
      color: colors.onSurfaceVariant,
      flexShrink: 0,
    },
    heroProgressWrap: {
      gap: 6,
    },
    heroProgressMeta: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      gap: 8,
    },
    progressMetaText: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
    },
    noCapNote: {
      ...typography.bodySm,
      color: colors.onSurfaceVariant,
    },
    metricsRow: {
      flexDirection: 'row',
      gap: 10,
    },
    metricCard: {
      flex: 1,
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.lg,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      padding: 12,
      gap: 3,
    },
    metricLabel: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
    },
    metricValue: {
      ...typography.bodyLg,
      fontFamily: typography.fontFamilies.bold,
      color: colors.onSurface,
    },
    metricSub: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
    },
    actionsRow: {
      flexDirection: 'row',
      gap: 10,
    },
    secondaryActionBtn: {
      flex: 1,
      height: 44,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      backgroundColor: colors.surfaceContainerLowest,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
      gap: 6,
    },
    secondaryActionText: {
      ...typography.labelMd,
      fontFamily: typography.fontFamilies.bold,
      fontSize: 13,
      color: colors.onSurface,
      flexShrink: 0,
    },
    primaryActionBtn: {
      flex: 1,
      height: 44,
      borderRadius: 14,
      backgroundColor: colors.primary,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 10,
      gap: 6,
    },
    primaryActionText: {
      ...typography.labelMd,
      fontFamily: typography.fontFamilies.bold,
      fontSize: 13,
      color: colors.onPrimary,
      flexShrink: 0,
    },
    loaderWrap: {
      paddingVertical: 32,
      alignItems: 'center',
    },
    sectionCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: radius.xl,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      padding: 16,
      gap: 12,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    sectionTitle: {
      ...typography.bodyLg,
      fontFamily: typography.fontFamilies.semiBold,
      color: colors.onSurface,
      flex: 1,
      flexShrink: 1,
    },
    sectionMeta: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      flexShrink: 0,
    },
    sectionLinkBtn: {
      flexShrink: 0,
      paddingVertical: 4,
      paddingLeft: 4,
    },
    sectionLink: {
      ...typography.labelMd,
      fontSize: 13,
      lineHeight: 18,
      fontFamily: typography.fontFamilies.semiBold,
      color: colors.primary,
      flexShrink: 0,
    },
    merchantList: {
      gap: 12,
    },
    merchantRow: {
      gap: 5,
    },
    merchantTopLine: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    merchantLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flex: 1,
    },
    merchantName: {
      ...typography.bodyMd,
      color: colors.onSurface,
      flexShrink: 1,
    },
    merchantCount: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
    },
    merchantAmount: {
      ...typography.labelMd,
      fontFamily: typography.fontFamilies.bold,
      fontSize: 13,
      color: colors.onSurface,
    },
    merchantBarTrack: {
      height: 6,
      borderRadius: 3,
      backgroundColor: colors.surfaceContainerHigh,
      overflow: 'hidden',
    },
    merchantBarFill: {
      height: '100%',
      borderRadius: 3,
    },
    emptyBox: {
      alignItems: 'center',
      paddingVertical: 20,
      gap: 6,
    },
    emptyTitle: {
      ...typography.bodyLg,
      fontFamily: typography.fontFamilies.semiBold,
      color: colors.onSurface,
      textAlign: 'center',
    },
    emptySub: {
      ...typography.bodySm,
      color: colors.onSurfaceVariant,
      textAlign: 'center',
      paddingHorizontal: 12,
    },
    emptyCta: {
      marginTop: 8,
      paddingHorizontal: 16,
      paddingVertical: 9,
      borderRadius: 12,
      backgroundColor: colors.primaryContainer,
    },
    emptyCtaText: {
      ...typography.labelMd,
      fontSize: 13,
      lineHeight: 18,
      color: colors.onPrimaryContainer,
    },
    txList: {
      gap: 0,
    },
    txRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 11,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    txRowLast: {
      borderBottomWidth: 0,
      paddingBottom: 2,
    },
    txIconWrap: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
    },
    txInfo: {
      flex: 1,
      gap: 2,
    },
    txTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    txTitle: {
      ...typography.bodyMd,
      color: colors.onSurface,
      flexShrink: 1,
    },
    splitBadge: {
      paddingHorizontal: 6,
      paddingVertical: 1,
      borderRadius: 6,
      backgroundColor: colors.secondaryContainer,
    },
    splitBadgeText: {
      ...typography.labelSm,
      color: colors.onSecondaryContainer,
    },
    txSubtitle: {
      ...typography.bodySm,
      color: colors.onSurfaceVariant,
    },
    txAmountCol: {
      alignItems: 'flex-end',
    },
    txAmount: {
      ...typography.labelMd,
      fontFamily: typography.fontFamilies.bold,
      fontSize: 13,
      color: colors.onSurface,
    },
    txSplitNote: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
    },
  });
  return styles;
};
