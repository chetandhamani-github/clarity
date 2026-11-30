import { getLocalTodayYmd } from './date';

export interface ChartHistoryPoint {
  date: string;
  value: number;
}

export interface NormalizedLineChartConfig {
  values: number[];
  yBase: number;
  maxValue: number;
  min: number;
  max: number;
  hasVariance: boolean;
}

export interface NormalizeLineChartOptions {
  /**
   * When true and all values are >= 0 with variance, anchors baseline at 0
   * (useful for cashflow runway charts where proximity to 0 matters).
   */
  anchorZeroWhenNonNegative?: boolean;
}

const VARIANCE_EPSILON = 1e-4;

/**
 * Normalizes raw line-chart values into non-negative values in [0, maxValue]
 * so gifted-charts renders positive, negative, zero-crossing, and flat series
 * without yAxisOffset/maxValue squash bugs or negative-quadrant expansion.
 */
export function normalizeLineChartValues(
  rawValues: readonly number[],
  options: NormalizeLineChartOptions = {}
): NormalizedLineChartConfig {
  if (rawValues.length === 0) {
    return {
      values: [50, 50],
      yBase: -50,
      maxValue: 100,
      min: 0,
      max: 0,
      hasVariance: false,
    };
  }

  const sanitized = rawValues.map((v) => (Number.isFinite(v) ? v : 0));
  const min = Math.min(...sanitized);
  const max = Math.max(...sanitized);
  const range = max - min;

  if (range <= VARIANCE_EPSILON) {
    if (Math.abs(min) <= VARIANCE_EPSILON) {
      return {
        values: sanitized.map(() => 50),
        yBase: -50,
        maxValue: 100,
        min: 0,
        max: 0,
        hasVariance: false,
      };
    }

    if (min > 0) {
      return {
        values: sanitized.map(() => min),
        yBase: 0,
        maxValue: min * 1.25,
        min,
        max,
        hasVariance: false,
      };
    }

    // Flat negative series (e.g., constant credit card debt): keep plotted value > 0
    const absVal = Math.abs(min);
    const yBase = min - absVal * 0.5;
    return {
      values: sanitized.map(() => absVal * 0.5),
      yBase,
      maxValue: absVal,
      min,
      max,
      hasVariance: false,
    };
  }

  if (options.anchorZeroWhenNonNegative && min >= 0) {
    return {
      values: sanitized.map((v) => Math.max(0, v)),
      yBase: 0,
      maxValue: max * 1.15,
      min,
      max,
      hasVariance: true,
    };
  }

  const padding = range * 0.15;
  const yBase = min - padding;
  const maxValue = range + padding * 2;

  return {
    values: sanitized.map((v) => Math.max(0, v - yBase)),
    yBase,
    maxValue,
    min,
    max,
    hasVariance: true,
  };
}

/**
 * Ensures history contains at least 2 points so LineChart renders a line/area cleanly.
 */
export function padChartHistory<T extends ChartHistoryPoint>(
  history: readonly T[] | null | undefined,
  fallbackValue: number = 0,
  fallbackDate: string = getLocalTodayYmd()
): ChartHistoryPoint[] {
  if (!history || history.length === 0) {
    const safeVal = Number.isFinite(fallbackValue) ? fallbackValue : 0;
    return [
      { date: fallbackDate, value: safeVal },
      { date: fallbackDate, value: safeVal },
    ];
  }
  if (history.length === 1) {
    return [history[0], history[0]];
  }
  return history.map((point) => ({ date: point.date, value: point.value }));
}

function formatShortMmDd(dateStr: string): string {
  const parts = dateStr.split('T')[0].split('-');
  if (parts.length === 3) {
    return `${parts[1]}/${parts[2]}`;
  }
  return dateStr;
}

/**
 * Builds start / middle / end axis labels for historical line charts.
 */
export function buildStartMidEndLabels(dates: readonly string[]): string[] {
  if (dates.length === 0) return [];
  const start = formatShortMmDd(dates[0]);
  const end = formatShortMmDd(dates[dates.length - 1]);
  if (dates.length <= 2 || dates[0] === dates[dates.length - 1]) {
    return [start, end];
  }
  const mid = formatShortMmDd(dates[Math.floor((dates.length - 1) / 2)]);
  return [start, mid, end];
}

export interface ChartPointDelta {
  amountDelta: number;
  percentDelta: number;
  isPositive: boolean;
}

/**
 * Resolves a local horizontal touch coordinate inside a line chart to the nearest data point index.
 */
export function resolveChartPointIndexFromX(
  localX: number,
  chartWidth: number,
  pointCount: number,
  sideInset: number = 0
): number {
  if (!Number.isFinite(pointCount) || pointCount <= 1) return 0;
  const safeInset = Number.isFinite(sideInset) && sideInset > 0 ? sideInset : 0;
  const plotWidth = chartWidth - safeInset * 2;
  if (!Number.isFinite(plotWidth) || plotWidth <= 0 || !Number.isFinite(localX)) {
    return 0;
  }
  const clampedX = Math.max(0, Math.min(plotWidth, localX - safeInset));
  const ratio = clampedX / plotWidth;
  return Math.max(0, Math.min(pointCount - 1, Math.round(ratio * (pointCount - 1))));
}

/**
 * Computes absolute and percentage change for a chart point relative to a baseline value.
 */
export function computeChartPointDelta(
  value: number,
  baselineValue: number
): ChartPointDelta {
  const safeValue = Number.isFinite(value) ? value : 0;
  const safeBaseline = Number.isFinite(baselineValue) ? baselineValue : 0;
  const amountDelta = safeValue - safeBaseline;

  let percentDelta = 0;
  if (Math.abs(safeBaseline) <= VARIANCE_EPSILON) {
    percentDelta =
      amountDelta > VARIANCE_EPSILON ? 100 : amountDelta < -VARIANCE_EPSILON ? -100 : 0;
  } else {
    percentDelta = (amountDelta / Math.abs(safeBaseline)) * 100;
  }

  return {
    amountDelta,
    percentDelta,
    isPositive: amountDelta >= -VARIANCE_EPSILON,
  };
}
