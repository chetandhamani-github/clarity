import type { MaterialIcons } from '@expo/vector-icons';
import type { BucketType, TransactionType } from '@/types';

type IconName = keyof typeof MaterialIcons.glyphMap;

export type CategoryKind = 'expense' | 'income' | 'transfer';

export interface CanonicalCategoryDef {
  readonly id: string;
  readonly name: string;
  readonly kind: CategoryKind;
  readonly bucketType: BucketType;
  readonly icon: IconName;
  readonly defaultLimit: number;
  readonly sortOrder: number;
  readonly aliases: readonly string[];
}

export const EXPENSE_CATEGORIES: readonly CanonicalCategoryDef[] = [
  {
    id: 'groceries',
    name: 'Groceries',
    kind: 'expense',
    bucketType: 'needs',
    icon: 'shopping-cart',
    defaultLimit: 8000,
    sortOrder: 1,
    aliases: ['grocery', 'kirana', 'supermarket'],
  },
  {
    id: 'food_dining',
    name: 'Food & Dining',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'restaurant',
    defaultLimit: 4000,
    sortOrder: 2,
    aliases: ['Dining', 'Dining & Food Delivery', 'Food', 'Restaurants', 'Food Delivery'],
  },
  {
    id: 'housing',
    name: 'Housing',
    kind: 'expense',
    bucketType: 'needs',
    icon: 'home',
    defaultLimit: 12000,
    sortOrder: 3,
    aliases: ['Rent', 'Rent & Housing', 'Mortgage'],
  },
  {
    id: 'bills_utilities',
    name: 'Bills & Utilities',
    kind: 'expense',
    bucketType: 'needs',
    icon: 'receipt-long',
    defaultLimit: 2500,
    sortOrder: 4,
    aliases: [
      'Utilities',
      'Electricity & Bills',
      'Bills',
      'Electricity',
      'Internet',
      'Mobile',
      'Broadband',
    ],
  },
  {
    id: 'transport',
    name: 'Transport',
    kind: 'expense',
    bucketType: 'needs',
    icon: 'directions-car',
    defaultLimit: 2500,
    sortOrder: 5,
    aliases: ['Transportation', 'Fuel & Transport', 'Fuel', 'Commute', 'Auto & Cab'],
  },
  {
    id: 'health',
    name: 'Health',
    kind: 'expense',
    bucketType: 'needs',
    icon: 'medical-services',
    defaultLimit: 2000,
    sortOrder: 6,
    aliases: [
      'Health & Medical',
      'Health & Fitness',
      'Medical',
      'Pharmacy',
      'Fitness',
      'Healthcare',
    ],
  },
  {
    id: 'shopping',
    name: 'Shopping',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'shopping-bag',
    defaultLimit: 3000,
    sortOrder: 7,
    aliases: ['Retail', 'Clothing', 'Electronics'],
  },
  {
    id: 'entertainment',
    name: 'Entertainment',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'movie',
    defaultLimit: 1500,
    sortOrder: 8,
    aliases: ['Entertainment & Movies', 'Movies', 'Events'],
  },
  {
    id: 'subscriptions',
    name: 'Subscriptions',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'subscriptions',
    defaultLimit: 1000,
    sortOrder: 9,
    aliases: ['OTT & Subscriptions', 'OTT', 'Streaming'],
  },
  {
    id: 'travel',
    name: 'Travel',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'flight',
    defaultLimit: 2500,
    sortOrder: 10,
    aliases: ['Travel & Outings', 'Outings', 'Vacation', 'Flights', 'Hotels'],
  },
  {
    id: 'education',
    name: 'Education',
    kind: 'expense',
    bucketType: 'needs',
    icon: 'school',
    defaultLimit: 0,
    sortOrder: 11,
    aliases: ['Tuition', 'Courses', 'Books', 'Learning'],
  },
  {
    id: 'personal_care',
    name: 'Personal Care',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'spa',
    defaultLimit: 0,
    sortOrder: 12,
    aliases: ['Personal', 'Salon', 'Grooming', 'Wellness'],
  },
  {
    id: 'gifts_donations',
    name: 'Gifts & Donations',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'card-giftcard',
    defaultLimit: 0,
    sortOrder: 13,
    aliases: ['Gifts', 'Charity', 'Donations'],
  },
  {
    id: 'loans_emi',
    name: 'Loans & EMI',
    kind: 'expense',
    bucketType: 'needs',
    icon: 'account-balance',
    defaultLimit: 0,
    sortOrder: 14,
    aliases: ['Loan & Debt Repayment', 'EMI', 'Loan', 'Debt'],
  },
  {
    id: 'cash_atm',
    name: 'Cash & ATM',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'local-atm',
    defaultLimit: 0,
    sortOrder: 15,
    aliases: ['ATM', 'Cash', 'ATM Withdrawal'],
  },
  {
    id: 'investments',
    name: 'Investments',
    kind: 'expense',
    bucketType: 'savings',
    icon: 'trending-up',
    defaultLimit: 5000,
    sortOrder: 16,
    aliases: ['Mutual Funds & SIP', 'Investment', 'SIP', 'Stocks', 'Gold', 'Mutual Funds'],
  },
  {
    id: 'savings',
    name: 'Savings',
    kind: 'expense',
    bucketType: 'savings',
    icon: 'savings',
    defaultLimit: 3000,
    sortOrder: 17,
    aliases: ['Emergency Fund'],
  },
  {
    id: 'other',
    name: 'Other',
    kind: 'expense',
    bucketType: 'wants',
    icon: 'category',
    defaultLimit: 0,
    sortOrder: 18,
    aliases: ['General', 'Misc', 'Miscellaneous', 'Uncategorized'],
  },
];

export const INCOME_CATEGORIES: readonly CanonicalCategoryDef[] = [
  {
    id: 'salary',
    name: 'Salary',
    kind: 'income',
    bucketType: 'savings',
    icon: 'work',
    defaultLimit: 0,
    sortOrder: 101,
    aliases: ['Salary / Income', 'Payroll'],
  },
  {
    id: 'freelance',
    name: 'Freelance',
    kind: 'income',
    bucketType: 'savings',
    icon: 'laptop',
    defaultLimit: 0,
    sortOrder: 102,
    aliases: ['Consulting', 'Side Hustle', 'Business'],
  },
  {
    id: 'dividends_interest',
    name: 'Dividends & Interest',
    kind: 'income',
    bucketType: 'savings',
    icon: 'trending-up',
    defaultLimit: 0,
    sortOrder: 103,
    aliases: ['Interest', 'Dividends', 'Returns'],
  },
  {
    id: 'refunds',
    name: 'Refunds',
    kind: 'income',
    bucketType: 'savings',
    icon: 'replay',
    defaultLimit: 0,
    sortOrder: 104,
    aliases: ['Refund', 'Reimbursement'],
  },
  {
    id: 'cashback',
    name: 'Cashback',
    kind: 'income',
    bucketType: 'savings',
    icon: 'redeem',
    defaultLimit: 0,
    sortOrder: 105,
    aliases: ['Rewards', 'Bonus'],
  },
  {
    id: 'other_income',
    name: 'Other Income',
    kind: 'income',
    bucketType: 'savings',
    icon: 'payments',
    defaultLimit: 0,
    sortOrder: 106,
    aliases: ['Income', 'Gift Received'],
  },
];

export const TRANSFER_CATEGORY: CanonicalCategoryDef = {
  id: 'transfer',
  name: 'Transfer',
  kind: 'transfer',
  bucketType: 'savings',
  icon: 'swap-horiz',
  defaultLimit: 0,
  sortOrder: 201,
  aliases: ['Account Transfer', 'Internal Transfer', 'Self Transfer'],
};

export const ALL_CANONICAL_CATEGORIES: readonly CanonicalCategoryDef[] = [
  ...EXPENSE_CATEGORIES,
  ...INCOME_CATEGORIES,
  TRANSFER_CATEGORY,
];

const metaByLowerName = new Map<string, CanonicalCategoryDef>();
const aliasToCanonical = new Map<string, string>();

for (const def of ALL_CANONICAL_CATEGORIES) {
  const lowerName = def.name.toLowerCase();
  metaByLowerName.set(lowerName, def);
  aliasToCanonical.set(lowerName, def.name);
  for (const alias of def.aliases) {
    aliasToCanonical.set(alias.trim().toLowerCase(), def.name);
  }
}

export const CATEGORY_ALIAS_MAP: ReadonlyMap<string, string> = aliasToCanonical;

export function getDefaultCategoryForType(txType: TransactionType = 'expense'): string {
  if (txType === 'transfer') return TRANSFER_CATEGORY.name;
  if (txType === 'income') return 'Other Income';
  return 'Other';
}

export function getCanonicalCategoriesByKind(kind: CategoryKind): readonly CanonicalCategoryDef[] {
  if (kind === 'income') return INCOME_CATEGORIES;
  if (kind === 'transfer') return [TRANSFER_CATEGORY];
  return EXPENSE_CATEGORIES;
}

export function getCategoryMeta(name: string | null | undefined): CanonicalCategoryDef | undefined {
  if (!name) return undefined;
  const key = name.trim().toLowerCase();
  if (!key) return undefined;
  const canonical = aliasToCanonical.get(key) ?? name.trim();
  return metaByLowerName.get(canonical.toLowerCase());
}

/**
 * Maps legacy or variant category strings to their canonical name.
 * Preserves unknown user-defined custom category names untouched.
 */
export function normalizeCategoryName(
  raw: string | null | undefined,
  txType?: TransactionType
): string {
  if (txType === 'transfer') {
    return TRANSFER_CATEGORY.name;
  }

  const trimmed = raw?.trim() ?? '';
  if (!trimmed) {
    return getDefaultCategoryForType(txType);
  }

  const lower = trimmed.toLowerCase();
  if (txType === 'income' && (lower === 'general' || lower === 'other')) {
    return 'Other Income';
  }
  if (txType === 'expense' && lower === 'income') {
    return 'Other';
  }

  const mapped = aliasToCanonical.get(lower);
  if (mapped) {
    if (txType === 'income') {
      const def = metaByLowerName.get(mapped.toLowerCase());
      if (def && def.kind === 'expense' && def.name === 'Other') {
        return 'Other Income';
      }
    }
    return mapped;
  }

  return trimmed;
}

export function getCanonicalCategoryIcon(category: string | null | undefined): IconName | undefined {
  return getCategoryMeta(category)?.icon;
}

export function getFallbackCategoryForKind(kind: CategoryKind): string {
  if (kind === 'income') return 'Other Income';
  if (kind === 'transfer') return TRANSFER_CATEGORY.name;
  return 'Other';
}

export function resolveCategoryKind(name: string, explicitKind?: string | null): CategoryKind {
  if (explicitKind === 'income' || explicitKind === 'transfer' || explicitKind === 'expense') {
    return explicitKind;
  }
  return getCategoryMeta(name)?.kind ?? 'expense';
}
