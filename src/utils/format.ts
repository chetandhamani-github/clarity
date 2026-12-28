import { useAppStore } from '@/store/use-app-store';
import { formatLocalDateYmd } from './date';
import { isValidYmd } from './calendar-utils';

const numberFormatCache = new Map<string, Intl.NumberFormat>();
const dateTimeFormatCache = new Map<string, Intl.DateTimeFormat>();

function getNumberFormatter(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}:${JSON.stringify(options)}`;
  let formatter = numberFormatCache.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, options);
    numberFormatCache.set(key, formatter);
  }
  return formatter;
}

function getDateTimeFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}:${JSON.stringify(options)}`;
  let formatter = dateTimeFormatCache.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    dateTimeFormatCache.set(key, formatter);
  }
  return formatter;
}

export function formatCurrency(amount: number, compact: boolean = false): string {
  const currency = useAppStore.getState().currency || 'INR';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';

  if (compact) {
    return getNumberFormatter(locale, {
      style: 'currency',
      currency: currency,
      notation: 'compact',
      minimumFractionDigits: 0,
      maximumFractionDigits: 1,
    }).format(amount);
  }

  return getNumberFormatter(locale, {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

export function formatCurrencyWhole(amount: number): string {
  const currency = useAppStore.getState().currency || 'INR';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  return getNumberFormatter(locale, {
    style: 'currency',
    currency: currency,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatCurrencyPrivacy(
  amount: number,
  compact: boolean = false,
  hideOverride?: boolean
): string {
  const hideBalances =
    hideOverride !== undefined ? hideOverride : useAppStore.getState().hideBalances;
  if (hideBalances) return '••••••';
  return formatCurrency(amount, compact);
}

export function formatCurrencyWholePrivacy(amount: number, hideOverride?: boolean): string {
  const hideBalances =
    hideOverride !== undefined ? hideOverride : useAppStore.getState().hideBalances;
  if (hideBalances) return '••••••';
  return formatCurrencyWhole(amount);
}

export function getCurrencySymbol(): string {
  const currency = useAppStore.getState().currency || 'INR';
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const parts = getNumberFormatter(locale, {
    style: 'currency',
    currency: currency,
  }).formatToParts(0);
  return parts.find((part) => part.type === 'currency')?.value || '$';
}

export function formatPercentage(value: number, decimals: number = 1): string {
  return `${value.toFixed(decimals)}%`;
}

export function formatLocalDate(date: Date = new Date()): string {
  return formatLocalDateYmd(date);
}

export function parseDateSafely(dateInput: string | Date | number | null | undefined): Date {
  if (!dateInput) return new Date();
  if (dateInput instanceof Date) return dateInput;
  if (typeof dateInput === 'number') return new Date(dateInput);

  const str = String(dateInput).trim();
  if (!str) return new Date();

  // Pure digits: timestamp in milliseconds
  if (/^\d+$/.test(str)) {
    return new Date(Number(str));
  }

  // Plain calendar date "YYYY-MM-DD" -> parse in local timezone
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  // SQLite datetime format "YYYY-MM-DD HH:MM:SS" (stored in UTC)
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    return parseDateSafely(str.replace(' ', 'T'));
  }

  // ISO string with time but NO timezone indicator "YYYY-MM-DDTHH:MM:SS..." (UTC)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(str)) {
    return new Date(str + 'Z');
  }

  return new Date(str);
}

export function getTransactionDay(value: string): string | null {
  const input = value.trim();
  if (!input) return null;
  const date = parseDateSafely(input);
  if (!Number.isFinite(date.getTime())) return null;
  const day = formatLocalDate(date);
  if (isValidYmd(input) && input !== day) return null;
  return day;
}

export function resolveTransactionDate(
  day: string,
  original: string | undefined,
  now: Date
): string | null {
  if (!isValidYmd(day)) return null;
  const [year, month, date] = day.split('-').map(Number);
  const stamp = new Date(
    year, month - 1, date, now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds()
  );
  if (formatLocalDate(stamp) !== day) return null;
  if (original && getTransactionDay(original) === day) return original;
  return stamp.toISOString();
}

export function formatDate(
  dateString: string,
  style: 'short' | 'full' | 'month-day' | 'month-year' = 'short'
): string {
  const date = parseDateSafely(dateString);

  switch (style) {
    case 'full':
      return getDateTimeFormatter('en-US', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }).format(date);
    case 'month-day':
      return getDateTimeFormatter('en-US', {
        month: 'short',
        day: 'numeric',
      }).format(date);
    case 'month-year':
      return getDateTimeFormatter('en-US', {
        month: 'long',
        year: 'numeric',
      }).format(date);
    case 'short':
    default:
      return getDateTimeFormatter('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(date);
  }
}

export function formatDateGroup(dateString: string): string {
  return getDateTimeFormatter('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
    .format(parseDateSafely(dateString))
    .toUpperCase();
}

export function formatTime(dateString: string): string {
  return getDateTimeFormatter('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(parseDateSafely(dateString));
}

export function formatNotificationTime(dateString: string): string {
  const date = parseDateSafely(dateString);
  const now = new Date();

  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  const timeStr = getDateTimeFormatter('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);

  if (isToday) {
    return timeStr;
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getDate() === yesterday.getDate() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getFullYear() === yesterday.getFullYear();

  if (isYesterday) {
    return `Yesterday, ${timeStr}`;
  }

  const dateStr = getDateTimeFormatter('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);

  return `${dateStr}, ${timeStr}`;
}

export function getRelativeTime(dateString: string): string {
  const now = new Date();
  const date = parseDateSafely(dateString);
  const diffMs = now.getTime() - date.getTime();
  const diffMinutes = Math.floor(diffMs / (1000 * 60));
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffMinutes < 1) return 'Just now';
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;

  return formatDate(dateString, 'month-day');
}

export function getTransactionSign(type: 'expense' | 'income' | 'transfer'): string {
  switch (type) {
    case 'expense':
      return '-';
    case 'income':
      return '+';
    case 'transfer':
      return '';
  }
}

export function formatTransactionTime(
  dateString?: string,
  createdAtString?: string
): string | null {
  if (dateString) {
    const hasTime =
      dateString.includes('T') ||
      /\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(dateString) ||
      /^\d{10,}$/.test(dateString.trim());
    if (hasTime) {
      return formatTime(dateString);
    }
  }

  if (createdAtString) {
    const hasTime =
      createdAtString.includes('T') ||
      /\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}/.test(createdAtString) ||
      /^\d{10,}$/.test(createdAtString.trim());
    if (hasTime) {
      return formatTime(createdAtString);
    }
  }

  return null;
}

interface DatedTransaction {
  date: string;
  createdAt?: string;
}

// TanStack Query retains unchanged rows when another page arrives.
interface GroupingDate {
  day: string;
  time: number;
  label?: string;
}

const transactionDates = new WeakMap<DatedTransaction, GroupingDate>();

function getGroupingDate(tx: DatedTransaction): GroupingDate | null {
  const cached = transactionDates.get(tx);
  if (cached) return cached;

  const day = getTransactionDay(tx.date);
  if (!day) return null;
  const timestamp = isValidYmd(tx.date) ? tx.createdAt : tx.date;
  const time = timestamp ? parseDateSafely(timestamp).getTime() : NaN;
  const entry = { day, time: Number.isFinite(time) ? time : -Infinity };
  transactionDates.set(tx, entry);
  return entry;
}

export function groupTransactionsByDate<T extends DatedTransaction>(
  transactions: T[]
): { date: string; label: string; items: T[] }[] {
  const groups = new Map<string, { date: string; label: string; items: T[] }>();
  for (const tx of transactions) {
    if (!tx?.date) continue;
    const entry = getGroupingDate(tx);
    if (!entry) continue;
    const group = groups.get(entry.day);
    if (group) {
      group.items.push(tx);
    } else {
      entry.label ??= formatDateGroup(entry.day);
      groups.set(entry.day, { date: entry.day, label: entry.label, items: [tx] });
    }
  }

  // Raw UTC timestamps and plain calendar dates can interleave at midnight.
  const result = Array.from(groups.values()).sort((a, b) => b.date.localeCompare(a.date));
  for (const group of result) {
    group.items.sort((a, b) => {
      const first = transactionDates.get(a)!.time;
      const second = transactionDates.get(b)!.time;
      return first === second ? 0 : second - first;
    });
  }
  return result;
}
