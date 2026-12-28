import { getDatabase } from '@/services/database';
import { localDayExpression } from '@/services/database/transaction-dao';
import { getLocalTodayYmd, shiftYmdDays } from '@/utils/date';

export interface StreakMetrics {
  currentStreak: number;
  longestStreak: number;
  yesterdaySpend: number;
  todaySpend: number;
  noSpendDaysThisMonth: number;
}

/**
 * Computes daily spending streaks (consecutive days under daily budget),
 * yesterday's spend, and no-spend days for the current calendar month.
 */
export async function calculateSpendingStreaks(
  dailyBudgetLimit: number = 2500
): Promise<StreakMetrics> {
  const db = getDatabase();
  const todayStr = getLocalTodayYmd();
  const yesterdayStr = shiftYmdDays(todayStr, -1);
  const windowStartStr = shiftYmdDays(todayStr, -60);

  let dailySpendRows: { day: string; total: number }[] = [];
  let earliestLoggedDay: string | null = null;
  try {
    const dayExpr = localDayExpression('date');
    dailySpendRows = await db.getAllAsync<{ day: string; total: number }>(
      `SELECT (${dayExpr}) as day, SUM(amount) as total
       FROM transactions
       WHERE type = 'expense'
         AND (${dayExpr}) >= ?
         AND (${dayExpr}) <= ?
       GROUP BY 1
       ORDER BY day DESC`,
      [windowStartStr, todayStr]
    );
    const earliestRow = await db.getFirstAsync<{ first_day: string | null }>(
      `SELECT MIN(${dayExpr}) as first_day FROM transactions WHERE (${dayExpr}) <= ?`,
      [todayStr]
    ).catch(() => null);
    earliestLoggedDay = earliestRow?.first_day ?? null;
  } catch {
    return {
      currentStreak: 0,
      longestStreak: 0,
      yesterdaySpend: 0,
      todaySpend: 0,
      noSpendDaysThisMonth: 0,
    };
  }

  // Create lookup map
  const spendMap = new Map<string, number>();
  for (const row of dailySpendRows) {
    if (row.day) {
      spendMap.set(row.day, Number(row.total) || 0);
    }
  }

  const todaySpend = spendMap.get(todayStr) || 0;
  const yesterdaySpend = spendMap.get(yesterdayStr) || 0;

  if (dailySpendRows.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      yesterdaySpend: 0,
      todaySpend: 0,
      noSpendDaysThisMonth: 0,
    };
  }

  // Bound streak evaluation to the earliest known transaction inside the window
  const oldestExpenseInWindow = dailySpendRows[dailySpendRows.length - 1].day;
  const effectiveStart =
    earliestLoggedDay && earliestLoggedDay < oldestExpenseInWindow
      ? earliestLoggedDay > windowStartStr
        ? earliestLoggedDay
        : windowStartStr
      : oldestExpenseInWindow;

  // 1. Calculate consecutive days under daily budget starting from yesterday backwards
  let currentStreak = 0;
  let cursorStr = yesterdayStr;
  for (let i = 0; i < 60 && cursorStr >= effectiveStart; i++) {
    const spent = spendMap.get(cursorStr) ?? 0;
    if (spent <= dailyBudgetLimit) {
      currentStreak++;
      cursorStr = shiftYmdDays(cursorStr, -1);
    } else {
      break;
    }
  }

  // 2. Compute true historical longest streak within [effectiveStart, yesterdayStr]
  let longestStreak = 0;
  let run = 0;
  let scanStr = effectiveStart;
  while (scanStr <= yesterdayStr) {
    const spent = spendMap.get(scanStr) ?? 0;
    if (spent <= dailyBudgetLimit) {
      run++;
      if (run > longestStreak) longestStreak = run;
    } else {
      run = 0;
    }
    scanStr = shiftYmdDays(scanStr, 1);
  }

  // 3. Calculate no-spend days in current calendar month (1st of month or effectiveStart to yesterday)
  const monthStartStr = `${todayStr.slice(0, 7)}-01`;
  let noSpendDaysThisMonth = 0;
  let monthCursor = monthStartStr > effectiveStart ? monthStartStr : effectiveStart;
  while (monthCursor <= yesterdayStr) {
    const spent = spendMap.get(monthCursor) ?? 0;
    if (spent === 0) {
      noSpendDaysThisMonth++;
    }
    monthCursor = shiftYmdDays(monthCursor, 1);
  }

  return {
    currentStreak,
    longestStreak,
    yesterdaySpend,
    todaySpend,
    noSpendDaysThisMonth,
  };
}

