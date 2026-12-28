import {
  ALL_CANONICAL_CATEGORIES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  TRANSFER_CATEGORY,
  getCategoryMeta,
  normalizeCategoryName,
} from './categories';

describe('canonical categories', () => {
  it('has unique ids, names, and non-colliding aliases across all definitions', () => {
    const ids = new Set<string>();
    const names = new Set<string>();
    const aliasOwners = new Map<string, string>();

    for (const cat of ALL_CANONICAL_CATEGORIES) {
      expect(ids.has(cat.id)).toBe(false);
      ids.add(cat.id);

      const lowerName = cat.name.toLowerCase();
      expect(names.has(lowerName)).toBe(false);
      names.add(lowerName);

      for (const alias of cat.aliases) {
        const key = alias.trim().toLowerCase();
        const existingOwner = aliasOwners.get(key);
        expect(existingOwner).toBeUndefined();
        aliasOwners.set(key, cat.name);
      }
    }

    expect(EXPENSE_CATEGORIES.length).toBeGreaterThan(10);
    expect(INCOME_CATEGORIES.length).toBeGreaterThan(3);
    expect(TRANSFER_CATEGORY.name).toBe('Transfer');
  });

  it('normalizes legacy duplicate names to single canonical labels', () => {
    expect(normalizeCategoryName('Dining', 'expense')).toBe('Food & Dining');
    expect(normalizeCategoryName('Dining & Food Delivery', 'expense')).toBe('Food & Dining');
    expect(normalizeCategoryName('Rent', 'expense')).toBe('Housing');
    expect(normalizeCategoryName('Rent & Housing', 'expense')).toBe('Housing');
    expect(normalizeCategoryName('Utilities', 'expense')).toBe('Bills & Utilities');
    expect(normalizeCategoryName('Electricity & Bills', 'expense')).toBe('Bills & Utilities');
    expect(normalizeCategoryName('Transportation', 'expense')).toBe('Transport');
    expect(normalizeCategoryName('Fuel & Transport', 'expense')).toBe('Transport');
    expect(normalizeCategoryName('Health & Medical', 'expense')).toBe('Health');
    expect(normalizeCategoryName('Health & Fitness', 'expense')).toBe('Health');
    expect(normalizeCategoryName('Entertainment & Movies', 'expense')).toBe('Entertainment');
    expect(normalizeCategoryName('OTT & Subscriptions', 'expense')).toBe('Subscriptions');
    expect(normalizeCategoryName('Travel & Outings', 'expense')).toBe('Travel');
    expect(normalizeCategoryName('Personal', 'expense')).toBe('Personal Care');
    expect(normalizeCategoryName('Loan & Debt Repayment', 'expense')).toBe('Loans & EMI');
    expect(normalizeCategoryName('Mutual Funds & SIP', 'expense')).toBe('Investments');
    expect(normalizeCategoryName('Emergency Fund', 'expense')).toBe('Savings');
    expect(normalizeCategoryName('General', 'expense')).toBe('Other');
    expect(normalizeCategoryName('Salary / Income', 'income')).toBe('Salary');
    expect(normalizeCategoryName('Income', 'income')).toBe('Other Income');
    expect(normalizeCategoryName('General', 'income')).toBe('Other Income');
    expect(normalizeCategoryName('anything', 'transfer')).toBe('Transfer');
  });

  it('preserves unknown user-created custom categories and handles empty inputs', () => {
    expect(normalizeCategoryName('  Pet Care  ', 'expense')).toBe('Pet Care');
    expect(normalizeCategoryName('', 'expense')).toBe('Other');
    expect(normalizeCategoryName(null, 'income')).toBe('Other Income');
    expect(normalizeCategoryName(undefined, 'transfer')).toBe('Transfer');
  });

  it('resolves category metadata by canonical name or alias', () => {
    expect(getCategoryMeta('Dining')?.name).toBe('Food & Dining');
    expect(getCategoryMeta('Rent')?.icon).toBe('home');
    expect(getCategoryMeta('Salary / Income')?.kind).toBe('income');
    expect(getCategoryMeta('Unknown Custom Cat')).toBeUndefined();
  });
});
