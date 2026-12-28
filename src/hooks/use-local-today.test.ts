import { act, renderHook } from '@testing-library/react-native';
import { useLocalToday } from './use-local-today';

afterEach(() => {
  jest.useRealTimers();
});

it('refreshes date shortcuts at local midnight and when reopening the picker', async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 26, 23, 59, 59) });
  const { result, rerender, unmount } = await renderHook(
    (visible: boolean) => useLocalToday(visible),
    { initialProps: true }
  );
  expect(result.current).toBe('2026-12-26');
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(result.current).toBe('2026-12-27');
  await rerender(false);
  jest.setSystemTime(new Date(2027, 0, 1));
  await rerender(true);
  expect(result.current).toBe('2027-01-01');
  await unmount();
});
