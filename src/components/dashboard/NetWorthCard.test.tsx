import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { PanResponder, type PanResponderCallbacks } from 'react-native';
import { lightTheme } from '@/theme/colors';
import { NetWorthCard } from './NetWorthCard';

interface MockLineChartPoint {
  value: number;
  hideDataPoint?: boolean;
  showStrip?: boolean;
}

const capturedChartData: MockLineChartPoint[][] = [];

jest.mock('react-native-gifted-charts', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    LineChart: ({ data }: { data: MockLineChartPoint[] }) => {
      capturedChartData.push(data);
      return createElement(View, { testID: 'mock-line-chart' });
    },
  };
});

jest.mock('@expo/vector-icons', () => {
  const { createElement } = require('react');
  const { Text } = require('react-native');
  return {
    MaterialIcons: ({ name }: { name: string }) => createElement(Text, null, name),
  };
});

jest.mock('@/components/ui', () => {
  const { Text } = require('react-native');
  return { Text };
});

jest.mock('@/theme', () => {
  const actual = jest.requireActual('@/theme');
  return {
    ...actual,
    useTheme: () => ({ theme: 'light', colors: actual.lightTheme }),
  };
});

jest.mock('@/utils/haptics', () => ({
  haptics: {
    selection: jest.fn(),
  },
}));

const SAMPLE_HISTORY = [
  { date: '2026-11-01', value: 100000 },
  { date: '2026-11-15', value: 110000 },
  { date: '2026-11-30', value: 120000 },
];

describe('NetWorthCard', () => {
  let latestCallbacks: PanResponderCallbacks | null = null;
  let createSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedChartData.length = 0;
    latestCallbacks = null;

    const realCreate = PanResponder.create.bind(PanResponder);
    createSpy = jest.spyOn(PanResponder, 'create').mockImplementation((config) => {
      latestCallbacks = config;
      return realCreate(config);
    });
  });

  afterEach(() => {
    createSpy.mockRestore();
  });

  it('shows live net worth and default inspect hint with no pinned data points initially', async () => {
    await render(
      <NetWorthCard
        netWorth={120000}
        history={SAMPLE_HISTORY}
        investmentsValue={50000}
        holdingsCount={2}
        hideBalances={false}
        onToggleHideBalances={jest.fn()}
        onPressInvestments={jest.fn()}
      />
    );

    expect(screen.getByText('TOTAL NET WORTH')).toBeTruthy();
    expect(screen.getByText('+20.0%')).toBeTruthy();
    expect(screen.getByText('Past 30 days • Tap or drag chart to inspect')).toBeTruthy();
    expect(screen.queryByLabelText('Reset selected net worth point')).toBeNull();

    const latestSeries = capturedChartData[capturedChartData.length - 1];
    expect(latestSeries).toHaveLength(3);
    expect(latestSeries.every((p) => p.hideDataPoint && !p.showStrip)).toBe(true);
    expect(lightTheme.primary).toBeTruthy();
  });

  it('pins tapped chart point in header, shows Reset button, and clears on Reset tap', async () => {
    await render(
      <NetWorthCard
        netWorth={120000}
        history={SAMPLE_HISTORY}
        investmentsValue={50000}
        holdingsCount={2}
        hideBalances={false}
        onToggleHideBalances={jest.fn()}
        onPressInvestments={jest.fn()}
      />
    );

    expect(latestCallbacks).not.toBeNull();

    // Default test windowWidth=750 -> chartWidth=666, sidePadding=8 -> midpoint is at x=333
    await act(async () => {
      latestCallbacks?.onPanResponderGrant?.(
        { nativeEvent: { locationX: 333 } } as never,
        { dx: 0, dy: 0 } as never
      );
      latestCallbacks?.onPanResponderRelease?.(
        { nativeEvent: { locationX: 333 } } as never,
        { dx: 0, dy: 0 } as never
      );
    });

    expect(screen.getByLabelText('Reset selected net worth point')).toBeTruthy();
    expect(screen.queryByText('Past 30 days • Tap or drag chart to inspect')).toBeNull();
    expect(screen.getByText(/\+10\.0%/)).toBeTruthy();

    const pinnedSeries = capturedChartData[capturedChartData.length - 1];
    expect(pinnedSeries[1]?.hideDataPoint).toBe(false);
    expect(pinnedSeries[1]?.showStrip).toBe(true);

    // Tapping the same point toggles selection off; re-tap then test Reset pill too
    await act(async () => {
      latestCallbacks?.onPanResponderGrant?.(
        { nativeEvent: { locationX: 333 } } as never,
        { dx: 0, dy: 0 } as never
      );
      latestCallbacks?.onPanResponderRelease?.(
        { nativeEvent: { locationX: 333 } } as never,
        { dx: 0, dy: 0 } as never
      );
    });
    expect(screen.getByText('Past 30 days • Tap or drag chart to inspect')).toBeTruthy();

    await act(async () => {
      latestCallbacks?.onPanResponderGrant?.(
        { nativeEvent: { locationX: 333 } } as never,
        { dx: 0, dy: 0 } as never
      );
      latestCallbacks?.onPanResponderRelease?.(
        { nativeEvent: { locationX: 333 } } as never,
        { dx: 0, dy: 0 } as never
      );
    });
    expect(screen.getByLabelText('Reset selected net worth point')).toBeTruthy();

    // Reset returns to live net worth view
    await fireEvent.press(screen.getByLabelText('Reset selected net worth point'));
    expect(screen.getByText('Past 30 days • Tap or drag chart to inspect')).toBeTruthy();
    expect(screen.queryByLabelText('Reset selected net worth point')).toBeNull();
  });

  it('notifies parent scroll lock during horizontal chart scrub and respects hideBalances', async () => {
    const onScrubStateChange = jest.fn();

    await render(
      <NetWorthCard
        netWorth={120000}
        history={SAMPLE_HISTORY}
        investmentsValue={50000}
        holdingsCount={2}
        hideBalances={true}
        onToggleHideBalances={jest.fn()}
        onPressInvestments={jest.fn()}
        onScrubStateChange={onScrubStateChange}
      />
    );

    await act(async () => {
      latestCallbacks?.onPanResponderGrant?.(
        { nativeEvent: { locationX: 20 } } as never,
        { dx: 0, dy: 0 } as never
      );
      latestCallbacks?.onPanResponderMove?.(
        { nativeEvent: { locationX: 658 } } as never,
        { dx: 638, dy: 0 } as never
      );
    });

    expect(onScrubStateChange).toHaveBeenCalledWith(true);
    // Relative % delta remains visible while absolute rupee amounts stay masked
    expect(screen.getByText(/\+20\.0% vs start/)).toBeTruthy();

    await act(async () => {
      latestCallbacks?.onPanResponderRelease?.(
        { nativeEvent: { locationX: 658 } } as never,
        { dx: 638, dy: 0 } as never
      );
    });
    expect(onScrubStateChange).toHaveBeenCalledWith(false);
  });
});
