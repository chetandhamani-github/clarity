import React, { useState, useMemo, useRef, useCallback } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { CategoryCapModal } from '@/components/budget/CategoryCapModal';
import { Text, Header, PlanSkeleton, useToast } from '@/components/ui';
import { typography, useTheme, ThemeColors } from '@/theme';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeInsets } from '@/hooks/use-safe-insets';
import { useRouter, useFocusEffect } from 'expo-router';
import {
  useBudgetPlan,
  useCategorySpending,
  useUpdateCategory,
  useCreateCategory,
} from '@/hooks/use-budget';
import { useMonthlyBillSummary } from '@/hooks/use-bills';
import { useAppStore } from '@/store/use-app-store';
import { shiftMonthYear } from '@/utils/category-analytics';
import { formatCurrencyPrivacy } from '@/utils/format';
import { getCategoryIcon } from '@/utils/icons';
import type { BucketType, CategorySpending } from '@/types';

const BUCKET_COLORS: Record<BucketType, string> = {
  needs: '#3B82F6',
  wants: '#EC4899',
  savings: '#10B981',
};

function getCategorySortTier(cat: CategorySpending): number {
  const hasLimit = cat.limit > 0;
  if (hasLimit && cat.spent > cat.limit) return 0;
  if (hasLimit && cat.spent / cat.limit >= 0.8) return 1;
  if (cat.spent > 0) return 2;
  if (hasLimit) return 3;
  return 4;
}

interface PlanScreenProps {
  showBack?: boolean;
}

export default function PlanScreen({ showBack = false }: PlanScreenProps = {}) {
  const { colors } = useTheme();
  const styles = getStyles(colors);
  const insets = useSafeInsets();
  const router = useRouter();

  const { showToast } = useToast();
  const hideBalances = useAppStore((state) => state.hideBalances);
  const updateCategoryMutation = useUpdateCategory();
  const createCategoryMutation = useCreateCategory();

  const scrollViewRef = useRef<ScrollView>(null);
  const categorySectionYRef = useRef<number>(0);

  const now = useMemo(() => new Date(), []);
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  const [selectedPeriod, setSelectedPeriod] = useState({
    month: currentMonth,
    year: currentYear,
  });
  const [activeCategoryFilter, setActiveCategoryFilter] = useState<'all' | BucketType>('all');
  const [showUnusedCategories, setShowUnusedCategories] = useState(false);
  const [selectedCategoryForCap, setSelectedCategoryForCap] = useState<CategorySpending | null>(null);
  const [capModalVisible, setCapModalVisible] = useState(false);

  const selectedMonth = selectedPeriod.month;
  const selectedYear = selectedPeriod.year;
  const isCurrentMonth = selectedMonth === currentMonth && selectedYear === currentYear;
  const prevPeriod = useMemo(
    () => shiftMonthYear(selectedMonth, selectedYear, -1),
    [selectedMonth, selectedYear]
  );

  const daysInMonth = new Date(selectedYear, selectedMonth, 0).getDate();
  const daysRemaining = isCurrentMonth ? Math.max(0, daysInMonth - now.getDate()) : 0;

  const monthName = new Date(selectedYear, selectedMonth - 1, 1).toLocaleString('default', {
    month: 'long',
  });
  const periodLabel = isCurrentMonth
    ? 'this month'
    : `in ${new Date(selectedYear, selectedMonth - 1, 1).toLocaleString('default', { month: 'short' })}`;

  const { plan, isLoading: planLoading, refetch: refetchPlan } = useBudgetPlan(
    selectedMonth,
    selectedYear
  );
  const {
    spending,
    isLoading: spendingLoading,
    refetch: refetchSpending,
  } = useCategorySpending(selectedMonth, selectedYear);
  const { spending: prevSpending, refetch: refetchPrevSpending } = useCategorySpending(
    prevPeriod.month,
    prevPeriod.year
  );
  const { data: billSummary } = useMonthlyBillSummary(selectedMonth, selectedYear);

  useFocusEffect(
    useCallback(() => {
      refetchPlan();
      refetchSpending();
      refetchPrevSpending();
    }, [refetchPlan, refetchSpending, refetchPrevSpending])
  );

  const isLoading = planLoading || spendingLoading;

  // Calculate totals from spending
  const totals = useMemo(() => {
    if (!plan) {
      return { needsSpent: 0, wantsSpent: 0, savingsSpent: 0, totalSpent: 0, totalCaps: 0 };
    }

    let needsSpent = 0;
    let wantsSpent = 0;
    let savingsSpent = 0;
    let totalCaps = 0;

    spending.forEach((cat) => {
      if (cat.bucketType === 'needs') needsSpent += cat.spent;
      if (cat.bucketType === 'wants') wantsSpent += cat.spent;
      if (cat.bucketType === 'savings') savingsSpent += cat.spent;
      if (cat.limit > 0) totalCaps += cat.limit;
    });

    return {
      needsSpent,
      wantsSpent,
      savingsSpent,
      totalSpent: needsSpent + wantsSpent + savingsSpent,
      totalCaps,
    };
  }, [plan, spending]);

  const safePlan = plan || {
    monthlyIncome: 0,
    needsPercent: 50,
    wantsPercent: 30,
    savingsPercent: 20,
  };

  const needsLimit = safePlan.monthlyIncome * (safePlan.needsPercent / 100);
  const wantsLimit = safePlan.monthlyIncome * (safePlan.wantsPercent / 100);
  const savingsLimit = safePlan.monthlyIncome * (safePlan.savingsPercent / 100);

  const remaining = safePlan.monthlyIncome - totals.totalSpent;

  const forecast = useMemo(() => {
    if (!isCurrentMonth || !safePlan.monthlyIncome || safePlan.monthlyIncome <= 0 || totals.totalSpent <= 0) {
      return null;
    }
    const currentDate = new Date();
    const daysPassed = Math.max(1, currentDate.getDate());
    const totalDays = new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
    const daysLeft = Math.max(0, totalDays - daysPassed);
    const daysToPace = Math.max(1, totalDays - daysPassed + 1);

    // Operational spending (Needs + Wants) represents regular burn rate.
    // Savings allocations are intentional lump-sum goal transfers, not operational daily burn.
    const operationalSpent = totals.needsSpent + totals.wantsSpent;
    const dailyBurn = operationalSpent > 0 ? operationalSpent / daysPassed : totals.totalSpent / daysPassed;
    const projectedMonthEnd = Math.round(dailyBurn * totalDays + totals.savingsSpent);
    const variance = projectedMonthEnd - safePlan.monthlyIncome;
    const isOverbudgetRisk = variance > 0;

    // totalPending in billSummary already includes totalOverdue
    const unpaidBills = billSummary ? billSummary.totalPending : 0;
    const targetDailyPace = Math.max(0, (safePlan.monthlyIncome - totals.totalSpent) / daysToPace);
    const safeDailySpend = Math.max(0, (safePlan.monthlyIncome - totals.totalSpent - unpaidBills) / daysToPace);

    return {
      daysPassed,
      totalDays,
      daysLeft,
      dailyBurn: Math.round(dailyBurn),
      projectedMonthEnd,
      variance,
      isOverbudgetRisk,
      unpaidBills: Math.round(unpaidBills),
      targetDailyPace: Math.round(targetDailyPace),
      safeDailySpend: Math.round(safeDailySpend),
    };
  }, [
    isCurrentMonth,
    safePlan.monthlyIncome,
    totals.totalSpent,
    totals.needsSpent,
    totals.wantsSpent,
    totals.savingsSpent,
    billSummary,
  ]);

  const sortedCategorySpending = useMemo(() => {
    const filtered = spending.filter((cat) => {
      if (activeCategoryFilter === 'all') return true;
      return cat.bucketType === activeCategoryFilter;
    });

    return [...filtered].sort((a, b) => {
      const tierA = getCategorySortTier(a);
      const tierB = getCategorySortTier(b);
      if (tierA !== tierB) return tierA - tierB;
      if (tierA === 0) return (b.spent - b.limit) - (a.spent - a.limit);
      if (tierA === 1) return b.spent / Math.max(1, b.limit) - a.spent / Math.max(1, a.limit);
      if (tierA === 2) return b.spent - a.spent;
      if (tierA === 3) return b.limit - a.limit;
      return a.category.localeCompare(b.category);
    });
  }, [spending, activeCategoryFilter]);

  const { primaryCategories, unusedCategories } = useMemo(() => {
    const primary: CategorySpending[] = [];
    const unused: CategorySpending[] = [];
    for (const cat of sortedCategorySpending) {
      if (cat.spent <= 0 && cat.limit <= 0) {
        unused.push(cat);
      } else {
        primary.push(cat);
      }
    }
    return { primaryCategories: primary, unusedCategories: unused };
  }, [sortedCategorySpending]);

  const visibleCategories =
    showUnusedCategories || primaryCategories.length === 0
      ? sortedCategorySpending
      : primaryCategories;

  const prevSpendByCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of prevSpending) {
      map.set(item.category.toLowerCase(), item.spent);
    }
    return map;
  }, [prevSpending]);

  if (isLoading) {
    return (
      <View
        style={[
          styles.container,
          { paddingTop: insets.top },
          showBack && { paddingBottom: insets.bottom },
        ]}
      >
        <Header
          isMainTab={!showBack}
          showBack={showBack}
          title="Budget Plan"
          leftNode={
            showBack ? undefined : (
              <TouchableOpacity style={styles.avatarButton} onPress={() => router.navigate('/settings')}>
                <View style={[styles.avatarFallback, { backgroundColor: colors.primaryContainer }]}>
                  <MaterialIcons name="person" size={20} color={colors.onPrimaryContainer} />
                </View>
              </TouchableOpacity>
            )
          }
          rightNode={<View style={styles.iconButton} />}
        />
        <PlanSkeleton />
      </View>
    );
  }

  // If no plan, prompt to set one up (keep month switcher visible when browsing past months)
  if (!plan) {
    return (
      <View
        style={[
          styles.container,
          { paddingTop: insets.top },
          showBack && { paddingBottom: insets.bottom },
        ]}
      >
        <Header
          isMainTab={!showBack}
          showBack={showBack}
          title="Budget Plan"
          leftNode={
            showBack ? undefined : (
              <TouchableOpacity style={styles.avatarButton} onPress={() => router.navigate('/settings')}>
                <View style={[styles.avatarFallback, { backgroundColor: colors.primaryContainer }]}>
                  <MaterialIcons name="person" size={20} color={colors.onPrimaryContainer} />
                </View>
              </TouchableOpacity>
            )
          }
          rightNode={<View style={styles.iconButton} />}
        />
        <View style={styles.emptyPlanContainer}>
          <View style={styles.monthSwitcherRow}>
            <TouchableOpacity
              style={styles.monthArrowBtn}
              onPress={() => setSelectedPeriod((prev) => shiftMonthYear(prev.month, prev.year, -1))}
              accessibilityLabel="Previous month"
            >
              <MaterialIcons name="chevron-left" size={20} color={colors.onSurface} />
            </TouchableOpacity>
            <Text style={styles.sectionTitle} numberOfLines={1}>
              {monthName} {selectedYear}
            </Text>
            <TouchableOpacity
              style={[styles.monthArrowBtn, isCurrentMonth && styles.monthArrowDisabled]}
              disabled={isCurrentMonth}
              onPress={() => setSelectedPeriod((prev) => shiftMonthYear(prev.month, prev.year, 1))}
              accessibilityLabel="Next month"
            >
              <MaterialIcons
                name="chevron-right"
                size={20}
                color={isCurrentMonth ? colors.outlineVariant : colors.onSurface}
              />
            </TouchableOpacity>
          </View>
          <View style={styles.emptyPlanIconWrap}>
            <MaterialIcons name="account-balance-wallet" size={44} color={colors.primary} />
          </View>
          <Text style={styles.emptyPlanTitle}>
            {isCurrentMonth ? 'No Budget Plan Set' : `No Plan for ${monthName}`}
          </Text>
          <Text style={styles.emptyPlanSubtitle}>
            {isCurrentMonth
              ? 'Set up your monthly income and allocation to start tracking your budget.'
              : 'No budget plan existed for this month yet. Switch months above or set up a plan.'}
          </Text>
          <TouchableOpacity
            style={styles.editBtn}
            onPress={() =>
              router.navigate({
                pathname: '/budget-setup',
                params: { month: String(selectedMonth), year: String(selectedYear) },
              })
            }
          >
            <Text style={styles.editBtnText}>Set Up Budget</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const handleOpenCapModal = (cat: CategorySpending) => {
    setSelectedCategoryForCap(cat);
    setCapModalVisible(true);
  };

  const handleOpenCategoryDetails = (cat: CategorySpending) => {
    router.navigate({
      pathname: '/(app)/category-details',
      params: {
        category: cat.category,
        month: String(selectedMonth),
        year: String(selectedYear),
      },
    });
  };

  const handleBucketCardPress = (bucket: BucketType) => {
    setActiveCategoryFilter((prev) => (prev === bucket ? 'all' : bucket));
    setShowUnusedCategories(false);
    const y = Math.max(0, categorySectionYRef.current - 12);
    scrollViewRef.current?.scrollTo({ y, animated: true });
  };

  const handleOpenManageCategories = () => {
    router.navigate({
      pathname: '/(app)/manage-categories',
      params: activeCategoryFilter !== 'all' ? { bucket: activeCategoryFilter } : {},
    });
  };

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
            setSelectedCategoryForCap(null);
            refetchSpending();
          },
        }
      );
    } else {
      createCategoryMutation.mutate(
        {
          name: cat.category,
          kind: 'expense',
          bucketType: cat.bucketType || 'wants',
          limit: amount,
          icon: cat.icon || getCategoryIcon(cat.category),
          sortOrder: 99,
        },
        {
          onSuccess: () => {
            showToast(
              `Budget cap for ${cat.category} set to ${formatCurrencyPrivacy(amount, false, hideBalances)}`,
              'success'
            );
            setCapModalVisible(false);
            setSelectedCategoryForCap(null);
            refetchSpending();
          },
        }
      );
    }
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
          setSelectedCategoryForCap(null);
          refetchSpending();
        },
      }
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }, showBack && { paddingBottom: insets.bottom }]}>
      <Header
        isMainTab={!showBack}
        showBack={showBack}
        title="Budget Plan"
        leftNode={
          showBack ? undefined : (
            <TouchableOpacity style={styles.avatarButton} onPress={() => router.navigate('/settings')}>
              <View style={[styles.avatarFallback, { backgroundColor: colors.primaryContainer }]}>
                <MaterialIcons name="person" size={20} color={colors.onPrimaryContainer} />
              </View>
            </TouchableOpacity>
          )
        }
        rightNode={
          <View style={styles.headerRightActions}>
            <TouchableOpacity style={styles.iconButton} onPress={() => router.navigate('/reminders')}>
              <MaterialIcons name="alarm" size={22} color={colors.onSurface} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.iconButton} onPress={() => router.navigate('/reports')}>
              <MaterialIcons name="assessment" size={24} color={colors.onSurface} />
            </TouchableOpacity>
          </View>
        }
      />

      <ScrollView
        ref={scrollViewRef}
        style={styles.flex1}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 120 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Section Header + Month Switcher */}
        <View style={styles.sectionHeader}>
          <View style={styles.flex1}>
            <View style={styles.monthSwitcherRow}>
              <TouchableOpacity
                style={styles.monthArrowBtn}
                onPress={() => setSelectedPeriod((prev) => shiftMonthYear(prev.month, prev.year, -1))}
                accessibilityLabel="Previous month"
              >
                <MaterialIcons name="chevron-left" size={20} color={colors.onSurface} />
              </TouchableOpacity>
              <Text style={styles.sectionTitle} numberOfLines={1}>
                {monthName} {selectedYear !== currentYear ? selectedYear : 'Plan'}
              </Text>
              <TouchableOpacity
                style={[styles.monthArrowBtn, isCurrentMonth && styles.monthArrowDisabled]}
                disabled={isCurrentMonth}
                onPress={() => setSelectedPeriod((prev) => shiftMonthYear(prev.month, prev.year, 1))}
                accessibilityLabel="Next month"
              >
                <MaterialIcons
                  name="chevron-right"
                  size={20}
                  color={isCurrentMonth ? colors.outlineVariant : colors.onSurface}
                />
              </TouchableOpacity>
            </View>
            <Text style={styles.sectionSubtitle}>
              {isCurrentMonth ? `${daysRemaining} days remaining` : 'Past month summary'}
            </Text>
          </View>
          <TouchableOpacity style={styles.editBtn} onPress={() => router.navigate('/budget-setup')}>
            <Text style={styles.editBtnText}>Edit Allocation</Text>
          </TouchableOpacity>
        </View>

        {/* Summary Cards Grid */}
        <View style={styles.summaryGrid}>
          <View style={styles.summaryCard}>
            <Text style={styles.summaryLabel} numberOfLines={1}>Monthly Income</Text>
            <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit>
              {formatCurrencyPrivacy(safePlan.monthlyIncome, false, hideBalances)}
            </Text>
          </View>

          <View style={styles.summaryCard}>
            <Text style={styles.summaryLabel} numberOfLines={1}>Category Caps</Text>
            <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit>
              {totals.totalCaps > 0
                ? formatCurrencyPrivacy(totals.totalCaps, false, hideBalances)
                : 'Not set'}
            </Text>
          </View>

          <View style={styles.summaryCard}>
            <Text style={styles.summaryLabel} numberOfLines={1}>Spent / Saved</Text>
            <Text style={styles.summaryValue} numberOfLines={1} adjustsFontSizeToFit>
              {formatCurrencyPrivacy(totals.totalSpent, false, hideBalances)}
            </Text>
          </View>

          <View style={[styles.summaryCard, styles.summaryCardHighlight]}>
            <View style={styles.highlightBackground} />
            <Text style={styles.summaryLabel} numberOfLines={1}>{remaining >= 0 ? 'Remaining' : 'Overspent'}</Text>
            <Text
              style={[
                styles.summaryValue,
                { color: remaining >= 0 ? colors.primary : colors.error },
              ]}
              numberOfLines={1}
              adjustsFontSizeToFit
            >
              {formatCurrencyPrivacy(remaining, false, hideBalances)}
            </Text>
          </View>
        </View>

        {/* Smart Predictive Burn-Rate Forecast (Current month only) */}
        {forecast && (
          <View
            style={[
              styles.forecastCard,
              {
                borderColor: forecast.isOverbudgetRisk
                  ? colors.errorContainer
                  : colors.outlineVariant,
              },
            ]}
          >
            <View style={styles.forecastHeader}>
              <View style={styles.forecastHeaderLeft}>
                <View
                  style={[
                    styles.forecastIconBox,
                    {
                      backgroundColor: forecast.isOverbudgetRisk
                        ? colors.errorContainer
                        : colors.primaryContainer,
                    },
                  ]}
                >
                  <MaterialIcons
                    name={forecast.isOverbudgetRisk ? 'trending-up' : 'auto-awesome'}
                    size={18}
                    color={
                      forecast.isOverbudgetRisk
                        ? colors.onErrorContainer
                        : colors.onPrimaryContainer
                    }
                  />
                </View>
                <Text style={styles.forecastTitle}>
                  {forecast.isOverbudgetRisk ? 'Burn-Rate Alert' : 'Cash-Flow Projection'}
                </Text>
              </View>
              <Text
                style={[
                  styles.forecastBadge,
                  {
                    color: forecast.isOverbudgetRisk ? colors.error : colors.primary,
                  },
                ]}
              >
                {forecast.daysLeft}d left
              </Text>
            </View>
            <Text style={styles.forecastDesc}>
              {forecast.isOverbudgetRisk
                ? `At your current pace (${formatCurrencyPrivacy(forecast.dailyBurn, false, hideBalances)}/day), month-end spend is projected to reach ${formatCurrencyPrivacy(forecast.projectedMonthEnd, false, hideBalances)} (${formatCurrencyPrivacy(forecast.variance, false, hideBalances)} over budget). Limit daily spending to ${formatCurrencyPrivacy(forecast.targetDailyPace, false, hideBalances)} to stay on track.`
                : `Spending is well-paced at ${formatCurrencyPrivacy(forecast.dailyBurn, false, hideBalances)}/day. Projected month-end spend is ${formatCurrencyPrivacy(forecast.projectedMonthEnd, false, hideBalances)} with estimated savings of ${formatCurrencyPrivacy(Math.abs(forecast.variance), false, hideBalances)}.`}
            </Text>

            <View style={styles.forecastMetricsRow}>
              <View style={styles.forecastMetricItem}>
                <Text style={styles.forecastMetricLabel} numberOfLines={1} adjustsFontSizeToFit>
                  Daily Burn
                </Text>
                <Text style={styles.forecastMetricValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatCurrencyPrivacy(forecast.dailyBurn, false, hideBalances)}/d
                </Text>
              </View>
              <View style={styles.forecastMetricDivider} />
              <View style={styles.forecastMetricItem}>
                <Text style={styles.forecastMetricLabel} numberOfLines={1} adjustsFontSizeToFit>
                  Safe Today
                </Text>
                <Text
                  style={[styles.forecastMetricValue, { color: colors.primary }]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatCurrencyPrivacy(forecast.safeDailySpend, false, hideBalances)}/d
                </Text>
              </View>
              <View style={styles.forecastMetricDivider} />
              <View style={styles.forecastMetricItem}>
                <Text style={styles.forecastMetricLabel} numberOfLines={1} adjustsFontSizeToFit>
                  Unpaid Bills
                </Text>
                <Text style={styles.forecastMetricValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatCurrencyPrivacy(forecast.unpaidBills, false, hideBalances)}
                </Text>
              </View>
            </View>
          </View>
        )}

        {/* Allocation Sections — tapping filters & scrolls to that bucket's categories */}
        <View style={styles.allocationSections}>
          {/* Needs */}
          <TouchableOpacity
            style={[
              styles.allocationCard,
              activeCategoryFilter === 'needs' && [styles.allocationCardActive, { borderColor: BUCKET_COLORS.needs }],
            ]}
            activeOpacity={0.75}
            onPress={() => handleBucketCardPress('needs')}
          >
            <View style={styles.allocationHeader}>
              <View style={styles.allocationHeaderLeft}>
                <MaterialIcons name="home" size={24} color={BUCKET_COLORS.needs} />
                <Text style={styles.allocationTitle}>Needs</Text>
              </View>
              <View style={styles.allocationRightMeta}>
                <Text style={styles.allocationPercent}>{safePlan.needsPercent}%</Text>
                <MaterialIcons
                  name={activeCategoryFilter === 'needs' ? 'check-circle' : 'keyboard-arrow-down'}
                  size={18}
                  color={activeCategoryFilter === 'needs' ? BUCKET_COLORS.needs : colors.onSurfaceVariant}
                />
              </View>
            </View>
            <View style={styles.progressSection}>
              <View style={styles.progressTextRow}>
                <Text style={styles.progressLabel}>Spent</Text>
                <Text style={styles.progressValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatCurrencyPrivacy(totals.needsSpent, false, hideBalances)} /{' '}
                  {formatCurrencyPrivacy(needsLimit, false, hideBalances)}
                </Text>
              </View>
              <View style={styles.progressBarTrack}>
                <View
                  style={[
                    styles.progressBarFill,
                    styles.needsBarFill,
                    {
                      width: `${Math.min(100, (totals.needsSpent / Math.max(1, needsLimit)) * 100)}%`,
                    },
                  ]}
                />
              </View>
            </View>

            {billSummary && billSummary.totalCommitted > 0 && (
              <TouchableOpacity
                style={styles.committedBillsRow}
                onPress={(e) => {
                  e.stopPropagation();
                  router.navigate('/(app)/bills');
                }}
              >
                <View style={styles.committedBillsLeft}>
                  <MaterialIcons name="receipt-long" size={16} color={colors.onSurfaceVariant} />
                  <Text style={styles.committedBillsLabel}>
                    Committed Bills & Utilities
                  </Text>
                </View>
                <Text style={styles.committedBillsAmount}>
                  {formatCurrencyPrivacy(billSummary.totalCommitted, false, hideBalances)} →
                </Text>
              </TouchableOpacity>
            )}
          </TouchableOpacity>

          {/* Wants */}
          <TouchableOpacity
            style={[
              styles.allocationCard,
              activeCategoryFilter === 'wants' && [styles.allocationCardActive, { borderColor: BUCKET_COLORS.wants }],
            ]}
            activeOpacity={0.75}
            onPress={() => handleBucketCardPress('wants')}
          >
            <View style={styles.allocationHeader}>
              <View style={styles.allocationHeaderLeft}>
                <MaterialIcons name="shopping-bag" size={24} color={BUCKET_COLORS.wants} />
                <Text style={styles.allocationTitle}>Wants</Text>
              </View>
              <View style={styles.allocationRightMeta}>
                <Text style={styles.allocationPercent}>{safePlan.wantsPercent}%</Text>
                <MaterialIcons
                  name={activeCategoryFilter === 'wants' ? 'check-circle' : 'keyboard-arrow-down'}
                  size={18}
                  color={activeCategoryFilter === 'wants' ? BUCKET_COLORS.wants : colors.onSurfaceVariant}
                />
              </View>
            </View>
            <View style={styles.progressSection}>
              <View style={styles.progressTextRow}>
                <Text style={styles.progressLabel}>Spent</Text>
                <Text style={styles.progressValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatCurrencyPrivacy(totals.wantsSpent, false, hideBalances)} /{' '}
                  {formatCurrencyPrivacy(wantsLimit, false, hideBalances)}
                </Text>
              </View>
              <View style={styles.progressBarTrack}>
                <View
                  style={[
                    styles.progressBarFill,
                    styles.wantsBarFill,
                    {
                      width: `${Math.min(100, (totals.wantsSpent / Math.max(1, wantsLimit)) * 100)}%`,
                    },
                  ]}
                />
              </View>
            </View>
          </TouchableOpacity>

          {/* Savings */}
          <TouchableOpacity
            style={[
              styles.allocationCard,
              activeCategoryFilter === 'savings' && [styles.allocationCardActive, { borderColor: BUCKET_COLORS.savings }],
            ]}
            activeOpacity={0.75}
            onPress={() => handleBucketCardPress('savings')}
          >
            <View style={styles.allocationHeader}>
              <View style={styles.allocationHeaderLeft}>
                <MaterialIcons name="savings" size={24} color={BUCKET_COLORS.savings} />
                <Text style={styles.allocationTitle}>Savings</Text>
              </View>
              <View style={styles.allocationRightMeta}>
                <Text style={styles.allocationPercent}>{safePlan.savingsPercent}%</Text>
                <MaterialIcons
                  name={activeCategoryFilter === 'savings' ? 'check-circle' : 'keyboard-arrow-down'}
                  size={18}
                  color={activeCategoryFilter === 'savings' ? BUCKET_COLORS.savings : colors.onSurfaceVariant}
                />
              </View>
            </View>
            <View style={styles.progressSection}>
              <View style={styles.progressTextRow}>
                <Text style={styles.progressLabel}>Saved</Text>
                <Text style={styles.progressValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatCurrencyPrivacy(totals.savingsSpent, false, hideBalances)} /{' '}
                  {formatCurrencyPrivacy(savingsLimit, false, hideBalances)}
                </Text>
              </View>
              <View style={styles.progressBarTrack}>
                <View
                  style={[
                    styles.progressBarFill,
                    styles.savingsBarFill,
                    {
                      width: `${Math.min(100, (totals.savingsSpent / Math.max(1, savingsLimit)) * 100)}%`,
                    },
                  ]}
                />
              </View>
            </View>
          </TouchableOpacity>
        </View>

        {/* Category Micro-Budgets Section */}
        <View
          style={styles.categoryBudgetsSection}
          onLayout={(event) => {
            categorySectionYRef.current = event.nativeEvent.layout.y;
          }}
        >
          <View style={styles.categoryBudgetsHeader}>
            <View style={styles.flex1}>
              <Text style={styles.sectionTitle}>Category Budgets</Text>
              <Text style={styles.sectionSubtitle}>
                Tap a category for spending breakdown & transactions
              </Text>
            </View>
            <TouchableOpacity
              style={styles.manageCategoryBtn}
              onPress={handleOpenManageCategories}
            >
              <Text style={[styles.manageCategoryBtnText, { color: colors.primary }]}>
                Manage
              </Text>
              <MaterialIcons name="chevron-right" size={18} color={colors.primary} />
            </TouchableOpacity>
          </View>

          {/* Bucket Filter Pills (Dynamic percentages from plan) */}
          <View style={styles.filterPillsRow}>
            {(['all', 'needs', 'wants', 'savings'] as const).map((tab) => {
              const isActive = activeCategoryFilter === tab;
              const label =
                tab === 'all'
                  ? 'All'
                  : tab === 'needs'
                  ? `Needs (${safePlan.needsPercent}%)`
                  : tab === 'wants'
                  ? `Wants (${safePlan.wantsPercent}%)`
                  : `Savings (${safePlan.savingsPercent}%)`;
              return (
                <TouchableOpacity
                  key={tab}
                  style={[
                    styles.filterPill,
                    {
                      backgroundColor: isActive
                        ? colors.primary
                        : colors.surfaceContainerLow,
                      borderColor: isActive
                        ? colors.primary
                        : colors.surfaceVariant,
                    },
                  ]}
                  onPress={() => setActiveCategoryFilter(tab)}
                >
                  <Text
                    style={[
                      styles.filterPillText,
                      { color: isActive ? colors.onPrimary : colors.onSurfaceVariant },
                      isActive ? styles.filterPillTextActive : styles.filterPillTextInactive,
                    ]}
                  >
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Category Spending & Caps List */}
          <View style={styles.categoryCardsList}>
            {visibleCategories.length === 0 ? (
              <View style={styles.emptyCategoriesBox}>
                <MaterialIcons name="category" size={32} color={colors.onSurfaceVariant} />
                <Text style={[styles.emptyCategoriesText, { color: colors.onSurfaceVariant }]}>
                  No categories found in this section
                </Text>
              </View>
            ) : (
              visibleCategories.map((cat) => {
                const bucketColor = BUCKET_COLORS[cat.bucketType];
                const hasLimit = cat.limit > 0;
                const percent = hasLimit ? Math.round((cat.spent / cat.limit) * 100) : 0;
                const isExceeded = hasLimit && cat.spent > cat.limit;
                const isWarning = hasLimit && percent >= 80 && !isExceeded;
                const progressFill = hasLimit
                  ? Math.min(100, (cat.spent / cat.limit) * 100)
                  : 0;
                const statusColor = isExceeded
                  ? colors.error
                  : isWarning
                  ? '#F59E0B'
                  : bucketColor;

                return (
                  <TouchableOpacity
                    key={cat.category}
                    style={[
                      styles.categorySpendCard,
                      {
                        backgroundColor: colors.surfaceContainerLowest,
                        borderColor: isExceeded
                          ? colors.error
                          : isWarning
                          ? '#F59E0B'
                          : colors.surfaceVariant,
                      },
                    ]}
                    activeOpacity={0.7}
                    onPress={() => handleOpenCategoryDetails(cat)}
                  >
                    <View style={styles.categoryCardTop}>
                      <View style={styles.categoryCardLeft}>
                        <View
                          style={[
                            styles.categoryIconCircle,
                            { backgroundColor: bucketColor + '18' },
                          ]}
                        >
                          <MaterialIcons
                            name={getCategoryIcon(cat.category)}
                            size={20}
                            color={bucketColor}
                          />
                        </View>
                        <View style={styles.categoryNameCol}>
                          <Text style={[styles.categoryNameText, { color: colors.onSurface }]} numberOfLines={1}>
                            {cat.category}
                          </Text>
                          <Text
                            style={[
                              styles.categoryBucketTag,
                              { color: bucketColor },
                            ]}
                          >
                            {cat.bucketType.toUpperCase()}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.categoryCardRight}>
                        <View style={styles.amountRow}>
                          <Text style={[styles.spentAmountText, { color: colors.onSurface }]} numberOfLines={1}>
                            {formatCurrencyPrivacy(cat.spent, false, hideBalances)}
                          </Text>
                          {hasLimit && (
                            <Text
                              style={[
                                styles.limitAmountText,
                                { color: colors.onSurfaceVariant },
                              ]}
                              numberOfLines={1}
                            >
                              {' / ' + formatCurrencyPrivacy(cat.limit, false, hideBalances)}
                            </Text>
                          )}
                        </View>

                        <View style={styles.categoryCardSubActions}>
                          {hasLimit ? (
                            <TouchableOpacity
                              style={[
                                styles.statusPill,
                                {
                                  backgroundColor: statusColor + '18',
                                  borderColor: statusColor + '40',
                                },
                              ]}
                              onPress={(e) => {
                                e.stopPropagation();
                                handleOpenCapModal(cat);
                              }}
                              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            >
                              <Text
                                style={[styles.statusPillText, { color: statusColor }]}
                                numberOfLines={1}
                              >
                                {isExceeded
                                  ? `+${formatCurrencyPrivacy(cat.spent - cat.limit, false, hideBalances)} over`
                                  : isWarning
                                  ? `${percent}% near cap`
                                  : `${formatCurrencyPrivacy(cat.limit - cat.spent, false, hideBalances)} left`}
                              </Text>
                            </TouchableOpacity>
                          ) : (
                            <TouchableOpacity
                              style={[
                                styles.setCapBadge,
                                { backgroundColor: colors.primaryContainer },
                              ]}
                              onPress={(e) => {
                                e.stopPropagation();
                                handleOpenCapModal(cat);
                              }}
                              hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                            >
                              <MaterialIcons
                                name="tune"
                                size={12}
                                color={colors.onPrimaryContainer}
                              />
                              <Text
                                style={[
                                  styles.setCapBadgeText,
                                  { color: colors.onPrimaryContainer },
                                ]}
                                numberOfLines={1}
                              >
                                Set Cap
                              </Text>
                            </TouchableOpacity>
                          )}
                          <MaterialIcons
                            name="chevron-right"
                            size={16}
                            color={colors.onSurfaceVariant}
                          />
                        </View>
                      </View>
                    </View>

                    {hasLimit ? (
                      <View style={styles.categoryProgressBarTrack}>
                        <View
                          style={[
                            styles.categoryProgressBarFill,
                            {
                              backgroundColor: statusColor,
                              width: `${progressFill}%`,
                            },
                          ]}
                        />
                      </View>
                    ) : null}
                  </TouchableOpacity>
                );
              })
            )}

            {primaryCategories.length > 0 && unusedCategories.length > 0 && (
              <TouchableOpacity
                style={styles.toggleUnusedBtn}
                onPress={() => setShowUnusedCategories((prev) => !prev)}
                activeOpacity={0.7}
              >
                <MaterialIcons
                  name={showUnusedCategories ? 'expand-less' : 'expand-more'}
                  size={18}
                  color={colors.onSurfaceVariant}
                />
                <Text style={styles.toggleUnusedText}>
                  {showUnusedCategories
                    ? 'Hide unused categories'
                    : `Show ${unusedCategories.length} unused ${unusedCategories.length === 1 ? 'category' : 'categories'}`}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </ScrollView>

      <CategoryCapModal
        visible={capModalVisible}
        category={selectedCategoryForCap}
        lastMonthSpent={
          selectedCategoryForCap
            ? prevSpendByCategory.get(selectedCategoryForCap.category.toLowerCase())
            : undefined
        }
        periodLabel={periodLabel}
        onClose={() => {
          setCapModalVisible(false);
          setSelectedCategoryForCap(null);
        }}
        onSave={handleSaveCap}
        onRemove={handleRemoveCap}
        onViewDetails={handleOpenCategoryDetails}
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
    emptyPlanSubtitle: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      textAlign: 'center',
    },
    needsBarFill: {
      backgroundColor: '#3B82F6',
    },
    wantsBarFill: {
      backgroundColor: '#EC4899',
    },
    savingsBarFill: {
      backgroundColor: '#10B981',
    },
    committedBillsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginTop: 10,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: colors.outlineVariant,
    },
    committedBillsLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    committedBillsLabel: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      fontSize: 12,
    },
    committedBillsAmount: {
      ...typography.labelMd,
      color: colors.primary,
      fontWeight: '700',
    },
    filterPillTextActive: {
      fontWeight: '700',
    },
    filterPillTextInactive: {
      fontWeight: '500',
    },
    emptyPlanContainer: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      padding: 20,
      gap: 16,
    },
    emptyPlanIconWrap: {
      width: 80,
      height: 80,
      borderRadius: 40,
      backgroundColor: colors.surfaceContainerLow,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyPlanTitle: {
      ...typography.headlineSm,
      color: colors.onSurface,
    },

    avatarButton: {
      width: 40,
      height: 40,
      borderRadius: 20,
      overflow: 'hidden',
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    avatarFallback: {
      width: '100%',
      height: '100%',
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconButton: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 22,
    },
    headerRightActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    editBtn: {
      backgroundColor: colors.primary,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 10,
    },
    editBtnText: {
      ...typography.labelMd,
      fontFamily: 'Manrope_700Bold',
      fontSize: 13,
      lineHeight: 18,
      color: colors.onPrimary,
    },
    scrollContent: {
      padding: 20,
      gap: 24,
    },
    allocationCardActive: {
      borderWidth: 1.5,
    },
    sectionHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: 10,
    },
    monthSwitcherRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    monthArrowBtn: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.surfaceContainerLow,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
    },
    monthArrowDisabled: {
      opacity: 0.4,
    },
    allocationRightMeta: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    categoryCardSubActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    toggleUnusedBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingVertical: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      backgroundColor: colors.surfaceContainerLow,
    },
    toggleUnusedText: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
    },
    sectionTitle: {
      ...typography.headlineSm,
      color: colors.onSurface,
    },
    sectionSubtitle: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      marginTop: 2,
    },

    summaryGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 16,
    },
    summaryCard: {
      width: '47%',
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderRadius: 16,
      padding: 16,
      justifyContent: 'space-between',
      minHeight: 100,
    },
    summaryCardHighlight: {
      position: 'relative',
      overflow: 'hidden',
    },
    highlightBackground: {
      ...StyleSheet.absoluteFill,
      backgroundColor: colors.primaryContainer,
      opacity: 0.1,
    },
    summaryLabel: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
    },
    summaryValue: {
      ...typography.dataLg,
      color: colors.onSurface,
      marginTop: 8,
      fontSize: 22,
      lineHeight: 28,
    },
    allocationSections: {
      gap: 16,
    },
    allocationCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      borderRadius: 16,
      padding: 24,
      gap: 16,
    },
    allocationHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    allocationHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    allocationTitle: {
      ...typography.headlineSm,
      color: colors.onSurface,
    },
    allocationPercent: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
    },
    progressSection: {
      gap: 8,
    },
    progressTextRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    progressLabel: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
    },
    progressValue: {
      ...typography.bodyMd,
      color: colors.onSurface,
    },
    progressBarTrack: {
      width: '100%',
      height: 8,
      backgroundColor: colors.surfaceContainer,
      borderRadius: 4,
      overflow: 'hidden',
    },
    progressBarFill: {
      height: '100%',
      backgroundColor: colors.primary,
      borderRadius: 4,
    },
    forecastCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: 16,
      borderWidth: 1,
      padding: 16,
      gap: 10,
    },
    forecastHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    forecastHeaderLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    forecastIconBox: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    forecastTitle: {
      ...typography.labelMd,
      fontWeight: '700',
      color: colors.onSurface,
    },
    forecastBadge: {
      ...typography.labelMd,
      fontWeight: '700',
      fontSize: 12,
    },
    forecastDesc: {
      ...typography.bodyMd,
      color: colors.onSurfaceVariant,
      lineHeight: 20,
    },
    forecastMetricsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.surfaceContainerLow,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      marginTop: 4,
    },
    forecastMetricItem: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 2,
    },
    forecastMetricDivider: {
      width: StyleSheet.hairlineWidth,
      height: 24,
      backgroundColor: colors.outlineVariant,
    },
    forecastMetricLabel: {
      ...typography.labelMd,
      fontSize: 10,
      lineHeight: 14,
      color: colors.onSurfaceVariant,
      marginBottom: 2,
      textAlign: 'center',
    },
    forecastMetricValue: {
      ...typography.labelMd,
      fontFamily: 'Manrope_700Bold',
      fontSize: 12,
      lineHeight: 16,
      color: colors.onSurface,
      textAlign: 'center',
    },
    categoryBudgetsSection: {
      gap: 16,
      marginTop: 8,
    },
    categoryBudgetsHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
    },
    manageCategoryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      paddingVertical: 4,
    },
    manageCategoryBtnText: {
      ...typography.labelMd,
      fontWeight: '700',
      fontSize: 13,
    },
    filterPillsRow: {
      flexDirection: 'row',
      gap: 8,
      flexWrap: 'wrap',
    },
    filterPill: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 20,
      borderWidth: 1,
    },
    filterPillText: {
      ...typography.labelMd,
      fontSize: 12,
    },
    categoryCardsList: {
      gap: 12,
    },
    emptyCategoriesBox: {
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      gap: 8,
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
    },
    emptyCategoriesText: {
      ...typography.bodyMd,
      fontSize: 13,
    },
    categorySpendCard: {
      borderWidth: 1,
      borderRadius: 14,
      padding: 14,
      gap: 10,
    },
    categoryCardTop: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    categoryCardLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      flex: 1,
      marginRight: 8,
    },
    categoryIconCircle: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
    },
    categoryNameCol: {
      gap: 2,
      flex: 1,
    },
    categoryNameText: {
      ...typography.labelMd,
      fontWeight: '700',
      fontSize: 14,
    },
    categoryBucketTag: {
      ...typography.labelMd,
      fontSize: 10,
      fontWeight: '700',
    },
    categoryCardRight: {
      alignItems: 'flex-end',
      justifyContent: 'center',
      gap: 4,
      flexShrink: 0,
    },
    amountRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
    },
    spentAmountText: {
      ...typography.labelMd,
      fontWeight: '700',
      fontSize: 14,
    },
    limitAmountText: {
      ...typography.labelMd,
      fontSize: 12,
    },
    statusPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 10,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      alignSelf: 'flex-end',
      flexShrink: 0,
    },
    statusPillText: {
      fontFamily: 'Manrope_700Bold',
      fontSize: 11,
      lineHeight: 15,
      textAlignVertical: 'center',
    },
    setCapBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 8,
      flexShrink: 0,
      alignSelf: 'flex-end',
    },
    setCapBadgeText: {
      fontFamily: 'Manrope_700Bold',
      fontSize: 11,
      lineHeight: 15,
      textAlignVertical: 'center',
    },
    categoryProgressBarTrack: {
      height: 5,
      borderRadius: 3,
      backgroundColor: colors.surfaceContainer,
      overflow: 'hidden',
    },
    categoryProgressBarFill: {
      height: '100%',
      borderRadius: 3,
    },
  });
  return styles;
};
