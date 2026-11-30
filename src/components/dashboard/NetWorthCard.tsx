import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { LineChart } from 'react-native-gifted-charts';
import { Text } from '@/components/ui';
import { radius, ThemeColors, typography, useTheme } from '@/theme';
import {
  buildStartMidEndLabels,
  ChartHistoryPoint,
  computeChartPointDelta,
  normalizeLineChartValues,
  padChartHistory,
  resolveChartPointIndexFromX,
} from '@/utils/chart-utils';
import { getLocalTodayYmd } from '@/utils/date';
import { formatCurrency, formatCurrencyPrivacy, formatDate } from '@/utils/format';
import { haptics } from '@/utils/haptics';

interface NetWorthCardProps {
  netWorth: number;
  history: readonly ChartHistoryPoint[];
  investmentsValue: number;
  holdingsCount: number;
  hideBalances: boolean;
  onToggleHideBalances: () => void;
  onPressInvestments: () => void;
  onScrubStateChange?: (isScrubbing: boolean) => void;
}

const CHART_HEIGHT = 130;
const CHART_SIDE_PADDING = 8;
const SCRUB_THRESHOLD = 6;
const TAP_SLOP = 8;
const PORTFOLIO_ICON_COLOR = '#3B82F6';
const STRIP_DASH_ARRAY = [4, 4];

export function NetWorthCard({
  netWorth,
  history,
  investmentsValue,
  holdingsCount,
  hideBalances,
  onToggleHideBalances,
  onPressInvestments,
  onScrubStateChange,
}: NetWorthCardProps) {
  const { colors } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  // screen padding 20*2 = 40, card padding 20*2 = 40, border 1*2 = 2 -> chartWidth approx windowWidth - 84
  const chartWidth = Math.max(160, windowWidth - 84);
  const styles = useMemo(() => getStyles(colors, chartWidth), [colors, chartWidth]);

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const todayYmd = getLocalTodayYmd();
  const paddedHistory = useMemo(
    () => padChartHistory(history, netWorth, todayYmd),
    [history, netWorth, todayYmd]
  );

  const activeIndex =
    selectedIndex !== null && selectedIndex >= 0 && selectedIndex < paddedHistory.length
      ? selectedIndex
      : null;
  const selectedPoint = activeIndex !== null ? paddedHistory[activeIndex] : null;

  const chartWidthRef = useRef(chartWidth);
  const pointCountRef = useRef(paddedHistory.length);
  const selectedIndexRef = useRef<number | null>(activeIndex);
  const isScrubbingRef = useRef(false);
  const startLocationXRef = useRef(0);
  const onScrubStateChangeRef = useRef(onScrubStateChange);

  chartWidthRef.current = chartWidth;
  pointCountRef.current = paddedHistory.length;
  selectedIndexRef.current = activeIndex;
  onScrubStateChangeRef.current = onScrubStateChange;

  useEffect(() => {
    return () => {
      if (isScrubbingRef.current) {
        isScrubbingRef.current = false;
        onScrubStateChangeRef.current?.(false);
      }
    };
  }, []);

  const updateScrubPoint = useCallback((localX: number) => {
    const nextIndex = resolveChartPointIndexFromX(
      localX,
      chartWidthRef.current,
      pointCountRef.current,
      CHART_SIDE_PADDING
    );
    if (nextIndex !== selectedIndexRef.current) {
      selectedIndexRef.current = nextIndex;
      setSelectedIndex(nextIndex);
      haptics.selection();
    }
  }, []);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => pointCountRef.current > 0,
      onMoveShouldSetPanResponder: (_evt, gestureState) =>
        pointCountRef.current > 0 &&
        Math.abs(gestureState.dx) > SCRUB_THRESHOLD &&
        Math.abs(gestureState.dx) >= Math.abs(gestureState.dy),
      onPanResponderTerminationRequest: () => !isScrubbingRef.current,
      onShouldBlockNativeResponder: () => false,
      onPanResponderGrant: (evt) => {
        startLocationXRef.current = evt.nativeEvent.locationX;
        isScrubbingRef.current = false;
      },
      onPanResponderMove: (_evt, gestureState) => {
        const absDx = Math.abs(gestureState.dx);
        const absDy = Math.abs(gestureState.dy);

        if (!isScrubbingRef.current) {
          if (absDx > SCRUB_THRESHOLD && absDx >= absDy) {
            isScrubbingRef.current = true;
            onScrubStateChangeRef.current?.(true);
            updateScrubPoint(startLocationXRef.current + gestureState.dx);
          }
          return;
        }

        updateScrubPoint(startLocationXRef.current + gestureState.dx);
      },
      onPanResponderRelease: (_evt, gestureState) => {
        if (isScrubbingRef.current) {
          isScrubbingRef.current = false;
          onScrubStateChangeRef.current?.(false);
          return;
        }

        if (Math.abs(gestureState.dx) < TAP_SLOP && Math.abs(gestureState.dy) < TAP_SLOP) {
          const tappedIndex = resolveChartPointIndexFromX(
            startLocationXRef.current,
            chartWidthRef.current,
            pointCountRef.current,
            CHART_SIDE_PADDING
          );
          const nextIndex = selectedIndexRef.current === tappedIndex ? null : tappedIndex;
          selectedIndexRef.current = nextIndex;
          setSelectedIndex(nextIndex);
          haptics.selection();
        }
      },
      onPanResponderTerminate: () => {
        if (isScrubbingRef.current) {
          isScrubbingRef.current = false;
          onScrubStateChangeRef.current?.(false);
        }
      },
    })
  ).current;

  const handleResetSelection = useCallback(() => {
    haptics.selection();
    selectedIndexRef.current = null;
    setSelectedIndex(null);
  }, []);

  const overallDelta = useMemo(() => {
    if (history.length < 2) {
      return { amountDelta: 0, percentDelta: 0, isPositive: true };
    }
    return computeChartPointDelta(history[history.length - 1].value, history[0].value);
  }, [history]);

  const selectedDelta = useMemo(() => {
    if (!selectedPoint) return null;
    return computeChartPointDelta(selectedPoint.value, paddedHistory[0].value);
  }, [selectedPoint, paddedHistory]);

  const isPositiveTrend = overallDelta.isPositive;
  const trendColor = isPositiveTrend ? colors.primary : colors.error;
  const nwTrendStr = `${isPositiveTrend ? '+' : ''}${overallDelta.percentDelta.toFixed(1)}%`;

  const chartConfig = useMemo(
    () => normalizeLineChartValues(paddedHistory.map((point) => point.value)),
    [paddedHistory]
  );

  const chartData = useMemo(
    () =>
      paddedHistory.map((_, index) => ({
        value: chartConfig.values[index] ?? 0,
        hideDataPoint: index !== activeIndex,
        showStrip: index === activeIndex,
      })),
    [paddedHistory, chartConfig.values, activeIndex]
  );

  const axisDates = useMemo(
    () => buildStartMidEndLabels(paddedHistory.map((point) => point.date)),
    [paddedHistory]
  );

  const chartPlotWidth = Math.max(1, chartWidth - CHART_SIDE_PADDING * 2);
  const pointSpacing =
    chartData.length > 1 ? chartPlotWidth / (chartData.length - 1) : chartPlotWidth;

  const displayAmount = selectedPoint ? selectedPoint.value : netWorth;

  const renderMetaSubline = () => {
    if (!selectedPoint || !selectedDelta || activeIndex === null) {
      return (
        <>
          <MaterialIcons name="touch-app" size={13} color={colors.onSurfaceVariant} />
          <Text style={styles.metaHintText} numberOfLines={1}>
            Past 30 days • Tap or drag chart to inspect
          </Text>
        </>
      );
    }

    const dateLabel =
      selectedPoint.date === todayYmd
        ? `Today, ${formatDate(selectedPoint.date, 'month-day')}`
        : formatDate(selectedPoint.date, 'short');

    if (activeIndex === 0) {
      return (
        <Text style={styles.metaDateText} numberOfLines={1}>
          {dateLabel}
          <Text style={styles.metaMutedText}> • 30d start</Text>
        </Text>
      );
    }

    const pctSign = selectedDelta.isPositive ? '+' : '';
    const pctStr = `${pctSign}${selectedDelta.percentDelta.toFixed(1)}%`;
    const deltaStyle = selectedDelta.isPositive ? styles.positiveText : styles.negativeText;

    if (hideBalances) {
      return (
        <Text style={styles.metaDateText} numberOfLines={1}>
          {dateLabel}
          <Text style={deltaStyle}> • {pctStr} vs start</Text>
        </Text>
      );
    }

    const amountSign =
      selectedDelta.amountDelta > 0 ? '+' : selectedDelta.amountDelta < 0 ? '-' : '';
    const amountStr = `${amountSign}${formatCurrency(Math.abs(selectedDelta.amountDelta), false)}`;

    return (
      <Text
        style={styles.metaDateText}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.82}
      >
        {dateLabel}
        <Text style={deltaStyle}>
          {' '}
          • {amountStr} ({pctStr})
        </Text>
      </Text>
    );
  };

  return (
    <View style={styles.netWorthCard}>
      <View style={styles.netWorthHeader}>
        <View style={styles.rowCenterGap6}>
          <Text style={styles.netWorthLabel}>TOTAL NET WORTH</Text>
          <TouchableOpacity
            onPress={onToggleHideBalances}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            style={styles.eyeIconButton}
            accessibilityLabel={hideBalances ? 'Show balances' : 'Hide balances'}
          >
            <MaterialIcons
              name={hideBalances ? 'visibility-off' : 'visibility'}
              size={16}
              color={colors.onSurfaceVariant}
            />
          </TouchableOpacity>
        </View>

        {selectedPoint ? (
          <TouchableOpacity
            style={styles.resetPill}
            onPress={handleResetSelection}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            activeOpacity={0.75}
            accessibilityRole="button"
            accessibilityLabel="Reset selected net worth point"
          >
            <MaterialIcons name="close" size={12} color={colors.primary} />
            <Text style={styles.resetPillText} numberOfLines={1}>
              Reset
            </Text>
          </TouchableOpacity>
        ) : (
          <View
            style={[
              styles.netWorthBadge,
              isPositiveTrend ? styles.positiveBadge : styles.negativeBadge,
            ]}
          >
            <Text
              style={[
                styles.netWorthBadgeText,
                isPositiveTrend ? styles.positiveText : styles.negativeText,
              ]}
              numberOfLines={1}
            >
              {nwTrendStr}
            </Text>
          </View>
        )}
      </View>

      <Text style={styles.netWorthAmount} numberOfLines={1} adjustsFontSizeToFit>
        {formatCurrencyPrivacy(displayAmount, false, hideBalances)}
      </Text>

      <View style={styles.netWorthMetaRow}>{renderMetaSubline()}</View>

      <View style={styles.chartContainer}>
        <View style={styles.chartPlotFrame}>
          <LineChart
            data={chartData}
            width={chartWidth}
            height={CHART_HEIGHT}
            spacing={pointSpacing}
            adjustToWidth={true}
            maxValue={chartConfig.maxValue}
            yAxisLabelWidth={0}
            yAxisThickness={0}
            xAxisThickness={0}
            xAxisLabelsHeight={0}
            labelsExtraHeight={0}
            color={trendColor}
            thickness={3}
            initialSpacing={CHART_SIDE_PADDING}
            endSpacing={0}
            disableScroll={true}
            dataPointsRadius={5.5}
            dataPointsColor={trendColor}
            stripHeight={CHART_HEIGHT}
            stripWidth={1.5}
            stripColor={colors.outline}
            stripOpacity={0.85}
            stripStrokeDashArray={STRIP_DASH_ARRAY}
            areaChart
            startFillColor={trendColor}
            startOpacity={0.3}
            endFillColor={trendColor}
            endOpacity={0.05}
            curved={chartConfig.hasVariance && chartData.length > 2}
            hideRules
            hideYAxisText
            hideAxesAndRules
          />
          <View
            collapsable={false}
            style={styles.chartTouchOverlay}
            accessibilityLabel="Net worth 30 day trend chart. Tap or drag horizontally to inspect a date."
            {...panResponder.panHandlers}
          />
        </View>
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

      <TouchableOpacity
        style={styles.portfolioPillRow}
        onPress={onPressInvestments}
        activeOpacity={0.8}
      >
        <View style={styles.portfolioPillLeft}>
          <MaterialIcons name="insights" size={14} color={PORTFOLIO_ICON_COLOR} />
          <Text style={styles.portfolioPillText} numberOfLines={1}>
            {holdingsCount > 0
              ? `Investments: ${formatCurrencyPrivacy(investmentsValue, false, hideBalances)}`
              : 'Wealth & Investments Cockpit'}
          </Text>
        </View>
        <Text style={styles.portfolioPillCta}>
          {holdingsCount > 0 ? 'Cockpit →' : 'Explore →'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

const getStyles = (colors: ThemeColors, chartWidth: number) => {
  const styles = StyleSheet.create({
    netWorthCard: {
      backgroundColor: colors.surfaceContainerLowest,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.surfaceVariant,
      padding: 20,
      marginBottom: 16,
    },
    netWorthHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      minHeight: 24,
      marginBottom: 8,
    },
    rowCenterGap6: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    netWorthLabel: {
      ...typography.labelMd,
      color: colors.onSurfaceVariant,
    },
    eyeIconButton: {
      padding: 2,
      justifyContent: 'center',
      alignItems: 'center',
    },
    netWorthBadge: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: radius.full,
      flexShrink: 0,
    },
    positiveBadge: {
      backgroundColor: colors.primary + '1A',
    },
    negativeBadge: {
      backgroundColor: colors.error + '1A',
    },
    netWorthBadgeText: {
      ...typography.labelMd,
    },
    resetPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: radius.full,
      backgroundColor: colors.primary + '1A',
      flexShrink: 0,
    },
    resetPillText: {
      ...typography.labelSm,
      fontFamily: 'Manrope_700Bold',
      color: colors.primary,
    },
    positiveText: {
      color: colors.primary,
    },
    negativeText: {
      color: colors.error,
    },
    netWorthAmount: {
      ...typography.dataLg,
      color: colors.onSurface,
      marginBottom: 4,
    },
    netWorthMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      height: 20,
    },
    metaHintText: {
      ...typography.bodySm,
      color: colors.onSurfaceVariant,
      flex: 1,
    },
    metaDateText: {
      ...typography.labelMd,
      color: colors.onSurface,
      flex: 1,
    },
    metaMutedText: {
      ...typography.bodySm,
      color: colors.onSurfaceVariant,
    },
    chartContainer: {
      marginTop: 8,
      height: 142,
      overflow: 'visible',
      alignItems: 'center',
      justifyContent: 'center',
    },
    chartPlotFrame: {
      width: chartWidth,
      height: 142,
      justifyContent: 'center',
      position: 'relative',
    },
    chartTouchOverlay: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: 'transparent',
      zIndex: 10,
    },
    chartAxisRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      marginTop: 4,
      paddingHorizontal: CHART_SIDE_PADDING,
    },
    chartAxisText: {
      ...typography.labelMd,
      fontSize: 10,
      color: colors.onSurfaceVariant,
    },
    portfolioPillRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.surfaceContainerLow,
      borderColor: colors.surfaceVariant,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: radius.lg,
      borderWidth: 1,
      marginTop: 12,
    },
    portfolioPillLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flex: 1,
    },
    portfolioPillText: {
      ...typography.labelMd,
      fontFamily: 'Manrope_700Bold',
      fontSize: 12,
      color: colors.onSurface,
    },
    portfolioPillCta: {
      ...typography.labelMd,
      fontFamily: 'Manrope_700Bold',
      fontSize: 12,
      color: colors.primary,
      marginLeft: 8,
    },
  });
  return styles;
};
