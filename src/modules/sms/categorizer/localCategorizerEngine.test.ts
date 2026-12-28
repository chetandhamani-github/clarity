import { LocalCategorizerEngine } from './localCategorizerEngine';

describe('LocalCategorizerEngine', () => {
  beforeEach(() => {
    LocalCategorizerEngine.clearCustomRules();
  });

  it('categorizes Swiggy and Zomato as Food & Dining', () => {
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Swiggy', type: 'DEBIT' })
    ).toBe('Food & Dining');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Zomato', type: 'DEBIT' })
    ).toBe('Food & Dining');
  });

  it('categorizes Uber and Ola as Transport and flights/IRCTC as Travel', () => {
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Uber India', type: 'DEBIT' })
    ).toBe('Transport');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Ola Cabs', type: 'DEBIT' })
    ).toBe('Transport');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'IRCTC Rail', type: 'DEBIT' })
    ).toBe('Travel');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Indigo Airlines', type: 'DEBIT' })
    ).toBe('Travel');
  });

  it('categorizes Amazon and Flipkart as Shopping', () => {
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Amazon Pay', type: 'DEBIT' })
    ).toBe('Shopping');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Flipkart Internet', type: 'DEBIT' })
    ).toBe('Shopping');
  });

  it('categorizes Netflix and Spotify as Subscriptions', () => {
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Netflix', type: 'DEBIT' })
    ).toBe('Subscriptions');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Spotify AB', type: 'DEBIT' })
    ).toBe('Subscriptions');
  });

  it('categorizes Blinkit and Zepto as Groceries', () => {
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Blinkit Commerce', type: 'DEBIT' })
    ).toBe('Groceries');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Zepto Quick', type: 'DEBIT' })
    ).toBe('Groceries');
  });

  it('categorizes BESCOM and Airtel as Bills & Utilities', () => {
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'BESCOM Power', type: 'DEBIT' })
    ).toBe('Bills & Utilities');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Airtel Postpaid', type: 'DEBIT' })
    ).toBe('Bills & Utilities');
  });

  it('categorizes Zerodha and Groww as Investments', () => {
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Zerodha Broking', type: 'DEBIT' })
    ).toBe('Investments');
    expect(
      LocalCategorizerEngine.categorize({ merchant: 'Groww Invest', type: 'DEBIT' })
    ).toBe('Investments');
  });

  it('categorizes based on classification intent for Salary, ATM, EMI', () => {
    expect(
      LocalCategorizerEngine.categorize(
        { merchant: 'Infosys Ltd', type: 'CREDIT' },
        'SALARY_CREDIT'
      )
    ).toBe('Salary');

    expect(
      LocalCategorizerEngine.categorize(
        { merchant: 'Cash Withdrawal', type: 'DEBIT' },
        'ATM_WITHDRAWAL'
      )
    ).toBe('Cash & ATM');

    expect(
      LocalCategorizerEngine.categorize(
        { merchant: 'HDFC Bank Loan', type: 'DEBIT' },
        'EMI'
      )
    ).toBe('Loans & EMI');

    expect(
      LocalCategorizerEngine.categorize(
        { merchant: 'HDFC Bank Loan Disbursement', type: 'CREDIT' },
        'UNKNOWN'
      )
    ).not.toBe('Loans & EMI');
  });

  it('prioritizes custom user rules and normalizes legacy aliases', () => {
    LocalCategorizerEngine.addCustomRule('swiggy', 'Custom Personal Allowance');
    expect(LocalCategorizerEngine.categorize({ merchant: 'Swiggy', type: 'DEBIT' })).toBe(
      'Custom Personal Allowance'
    );
    LocalCategorizerEngine.addCustomRule('cafe', 'Dining');
    expect(LocalCategorizerEngine.categorize({ merchant: 'Third Wave Cafe', type: 'DEBIT' })).toBe(
      'Food & Dining'
    );
  });
});
