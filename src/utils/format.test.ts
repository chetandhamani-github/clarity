import {
  formatPercentage,
  formatTransactionTime,
  getTransactionDay,
  getTransactionSign,
  groupTransactionsByDate,
  resolveTransactionDate,
} from './format';

describe('format utilities', () => {
  it('formats percentages correctly', () => {
    expect(formatPercentage(50.25, 1)).toBe('50.3%');
    expect(formatPercentage(100, 0)).toBe('100%');
  });

  it('returns correct transaction sign', () => {
    expect(getTransactionSign('expense')).toBe('-');
    expect(getTransactionSign('income')).toBe('+');
    expect(getTransactionSign('transfer')).toBe('');
  });

  it('keeps a backdated entry on the selected local day just after midnight', () => {
    const now = new Date(2026, 11, 27, 0, 3, 17, 123);
    const saved = resolveTransactionDate('2026-12-26', undefined, now);
    expect(saved).toBe(new Date(2026, 11, 26, 0, 3, 17, 123).toISOString());
    expect(getTransactionDay(saved!)).toBe('2026-12-26');
    expect(resolveTransactionDate('2026-12-26', saved!, new Date(2026, 11, 28, 14))).toBe(saved);
  });

  it('applies an edited day even when the original UTC prefix matches the selection', () => {
    const original = new Date(2026, 11, 27, 0, 1).toISOString();
    const updated = resolveTransactionDate('2026-12-26', original, new Date(2026, 11, 27, 12));
    expect(getTransactionDay(updated!)).toBe('2026-12-26');
    expect(resolveTransactionDate('2026-12-26', '2026-12-26', new Date())).toBe('2026-12-26');
  });

  it.each(['', '2026-02-29', '2026-13-01', '2026-12-00', '2026-1-1'])(
    'rejects invalid calendar input %s instead of saving a different day',
    (input) => {
      expect(resolveTransactionDate(input, undefined, new Date())).toBeNull();
    }
  );

  it('groups ISO, SQLite and plain dates by local day across the year boundary', () => {
    const start = new Date(2027, 0, 1, 0, 0);
    const end = new Date(start.getTime() - 1);
    const groups = groupTransactionsByDate([
      { date: end.toISOString() },
      { date: '2027-01-01' },
      { date: start.toISOString().replace('T', ' ').slice(0, -1) },
      { date: start.toISOString() },
    ]);
    expect(groups.map((group) => [group.date, group.items.length])).toEqual([
      ['2027-01-01', 3],
      ['2026-12-31', 1],
    ]);
  });

  it('groups transactions by date properly and ensures latest entry on same day is first', () => {
    const mockTxs = [
      { id: '1', date: '2026-09-01T09:00:00.000Z', amount: 100 },
      { id: '2', date: '2026-09-01T14:30:00.000Z', amount: 50 },
      { id: '3', date: '2026-08-30', amount: 200 },
    ];

    const groups = groupTransactionsByDate(mockTxs);
    expect(groups.length).toBe(2);
    expect(groups[0].date).toBe('2026-09-01');
    expect(groups[0].items.length).toBe(2);
    // Entry with 14:30 must be first, not last
    expect(groups[0].items[0].id).toBe('2');
    expect(groups[0].items[1].id).toBe('1');
    expect(groups[1].date).toBe('2026-08-30');
    expect(groups[1].items.length).toBe(1);
  });

  it('sorts same-day transactions by createdAt when date has no time component', () => {
    const mockTxs = [
      { id: 'tx-early', date: '2026-11-20', createdAt: '2026-11-20T08:00:00.000Z', amount: 30 },
      { id: 'tx-late', date: '2026-11-20', createdAt: '2026-11-20T17:00:00.000Z', amount: 80 },
    ];

    const groups = groupTransactionsByDate(mockTxs);
    expect(groups[0].items[0].id).toBe('tx-late');
    expect(groups[0].items[1].id).toBe('tx-early');
  });

  describe('formatTransactionTime', () => {
    it('formats time from ISO date string with time component', () => {
      const time = formatTransactionTime('2026-11-20T14:30:00.000Z');
      expect(time).toBeTruthy();
      expect(typeof time).toBe('string');
    });

    it('formats time from createdAt when date is plain YYYY-MM-DD', () => {
      const time = formatTransactionTime('2026-11-20', '2026-11-20T10:15:00.000Z');
      expect(time).toBeTruthy();
    });

    it('returns null when date has no time and no createdAt', () => {
      expect(formatTransactionTime('2026-11-20')).toBeNull();
    });

    it('returns null when neither date nor createdAt has time component', () => {
      expect(formatTransactionTime('2026-11-10', '2026-11-20')).toBeNull();
    });
  });

  it('masks currency when privacy mode is active', () => {
    const { formatCurrencyPrivacy, formatCurrencyWholePrivacy } = require('./format');
    expect(formatCurrencyPrivacy(1500, false, true)).toBe('••••••');
    expect(formatCurrencyWholePrivacy(1500, true)).toBe('••••••');
    expect(formatCurrencyPrivacy(1500, false, false)).not.toBe('••••••');
  });

  describe('parseDateSafely', () => {
    const { parseDateSafely, getRelativeTime } = require('./format');

    it('parses calendar dates "YYYY-MM-DD" as local date without timezone shift', () => {
      const d = parseDateSafely('2026-11-18');
      expect(d.getFullYear()).toBe(2026);
      expect(d.getMonth()).toBe(10); // 0-indexed: 10 = November
      expect(d.getDate()).toBe(18);
    });

    it('parses SQLite UTC timestamps ("YYYY-MM-DD HH:MM:SS") as UTC', () => {
      // 09:30:00 UTC
      const d = parseDateSafely('2026-11-18 09:30:00');
      expect(d.toISOString()).toContain('2026-11-18T09:30:00');
    });

    it('parses ISO timestamps without Z as UTC', () => {
      const d = parseDateSafely('2026-11-18T09:30:00');
      expect(d.toISOString()).toContain('2026-11-18T09:30:00');
    });

    it('parses ISO timestamps with Z correctly', () => {
      const d = parseDateSafely('2026-11-18T09:30:00.000Z');
      expect(d.getTime()).toBe(new Date('2026-11-18T09:30:00.000Z').getTime());
    });

    it('calculates relative time correctly for recent SQLite timestamps', () => {
      // Created 2 minutes ago
      const twoMinutesAgoUtc = new Date(Date.now() - 2 * 60 * 1000)
        .toISOString()
        .replace('T', ' ')
        .split('.')[0];
      expect(getRelativeTime(twoMinutesAgoUtc)).toBe('2m ago');
    });
  });
});
