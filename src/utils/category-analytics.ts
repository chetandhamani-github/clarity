import { normalizeCategoryName } from '@/constants/categories';
import { formatLocalDateYmd } from '@/utils/date';
import type { TransactionWithAccount } from '@/types';

export interface MonthDateBounds {
  dateFrom: string;
  dateTo: string;
  daysInMonth: number;
}

export interface CategoryTransactionItem {
  transaction: TransactionWithAccount;
  attributedAmount: number;
  isSplit: boolean;
}

export interface CategoryMerchantSummary {
  merchant: string;
  total: number;
  count: number;
  sharePercent: number;
}

export interface CategoryMonthBreakdown {
  items: CategoryTransactionItem[];
  totalSpent: number;
  transactionCount: number;
  topMerchants: CategoryMerchantSummary[];
}

export function getMonthDateBounds(month: number, year: number): MonthDateBounds {
  const daysInMonth = new Date(year, month, 0).getDate();
  return {
    dateFrom: formatLocalDateYmd(new Date(year, month - 1, 1)),
    dateTo: formatLocalDateYmd(new Date(year, month - 1, daysInMonth)),
    daysInMonth,
  };
}

export function shiftMonthYear(
  month: number,
  year: number,
  deltaMonths: number
): { month: number; year: number } {
  const total = year * 12 + (month - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = (total % 12) + 1;
  return { month: nextMonth, year: nextYear };
}

function getMerchantLabel(tx: TransactionWithAccount): string {
  const merchant = tx.merchant?.trim();
  if (merchant) return merchant;
  const note = tx.note?.trim();
  if (note) return note;
  return tx.category;
}

/**
 * Extracts and aggregates expense transactions belonging to a single category,
 * attributing split portions identically to budget-dao's getSpentByCategory().
 */
export function extractCategoryTransactions(
  transactions: TransactionWithAccount[],
  categoryName: string,
  maxMerchants = 5
): CategoryMonthBreakdown {
  const targetKey = normalizeCategoryName(categoryName, 'expense').toLowerCase();
  const items: CategoryTransactionItem[] = [];
  const merchantMap = new Map<string, { merchant: string; total: number; count: number }>();
  let totalSpent = 0;

  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;

    let attributedAmount = 0;
    let isSplit = false;

    if (Array.isArray(tx.splits) && tx.splits.length > 0) {
      let splitSum = 0;
      for (const split of tx.splits) {
        if (!split.category || !Number.isFinite(split.amount) || split.amount <= 0) continue;
        const splitKey = normalizeCategoryName(split.category, 'expense').toLowerCase();
        if (splitKey === targetKey) {
          splitSum += split.amount;
        }
      }
      if (splitSum > 0) {
        attributedAmount = splitSum;
        isSplit = true;
      }
    } else {
      const txKey = normalizeCategoryName(tx.category, 'expense').toLowerCase();
      if (txKey === targetKey && Number.isFinite(tx.amount) && tx.amount > 0) {
        attributedAmount = tx.amount;
      }
    }

    if (attributedAmount <= 0) continue;

    totalSpent += attributedAmount;
    items.push({ transaction: tx, attributedAmount, isSplit });

    const label = getMerchantLabel(tx);
    const merchantKey = label.toLowerCase();
    const existing = merchantMap.get(merchantKey);
    if (existing) {
      existing.total += attributedAmount;
      existing.count += 1;
    } else {
      merchantMap.set(merchantKey, {
        merchant: label,
        total: attributedAmount,
        count: 1,
      });
    }
  }

  items.sort((a, b) => {
    if (a.transaction.date !== b.transaction.date) {
      return a.transaction.date < b.transaction.date ? 1 : -1;
    }
    return a.transaction.id < b.transaction.id ? 1 : -1;
  });

  const roundedTotal = Math.round(totalSpent * 100) / 100;
  const topMerchants: CategoryMerchantSummary[] = Array.from(merchantMap.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, maxMerchants)
    .map((m) => ({
      merchant: m.merchant,
      total: Math.round(m.total * 100) / 100,
      count: m.count,
      sharePercent: roundedTotal > 0 ? Math.round((m.total / roundedTotal) * 1000) / 10 : 0,
    }));

  return {
    items,
    totalSpent: roundedTotal,
    transactionCount: items.length,
    topMerchants,
  };
}
