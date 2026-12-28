import {
  classifyTransferKind,
  computeLiquidCash,
  computeNetWorth,
  computeTransferImpact,
  getAccountTypeShortLabel,
  isLentAccountType,
  isLiabilityAccountType,
  isLiquidAccountType,
  pickDefaultAccountId,
  pickDefaultBorrowAccountId,
  pickDefaultCashAccountId,
  pickDefaultDebtPaymentTargetId,
  pickDefaultLentAccountId,
  pickDefaultSourceAccountId,
  summarizeAccounts,
} from './account-metrics';
import type { Account } from '@/types';

function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 'acc-1',
    name: 'Main Bank',
    type: 'savings',
    balance: 50000,
    institution: 'HDFC',
    lastFour: '1234',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('account-metrics helpers', () => {
  it('classifies liability, lent, and liquid account types accurately', () => {
    expect(isLiabilityAccountType('loan')).toBe(true);
    expect(isLiabilityAccountType('credit')).toBe(true);
    expect(isLiabilityAccountType('borrowed')).toBe(true);
    expect(isLiabilityAccountType('savings')).toBe(false);
    expect(isLiabilityAccountType('lent')).toBe(false);

    expect(isLentAccountType('lent')).toBe(true);
    expect(isLentAccountType('borrowed')).toBe(false);

    expect(isLiquidAccountType('savings')).toBe(true);
    expect(isLiquidAccountType('current')).toBe(true);
    expect(isLiquidAccountType('wallet')).toBe(true);
    expect(isLiquidAccountType('loan')).toBe(false);
    expect(getAccountTypeShortLabel('loan')).toBe('Loan');
  });

  it('picks a liquid non-liability account as default paying source when target is a loan', () => {
    const loan = makeAccount({ id: 'loan-1', name: 'Car Loan', type: 'loan', balance: -20000 });
    const card = makeAccount({ id: 'cc-1', name: 'Credit Card', type: 'credit', balance: -4000 });
    const bank = makeAccount({ id: 'bank-1', name: 'Main Bank', type: 'savings', balance: 50000 });

    expect(pickDefaultSourceAccountId([loan, card, bank], loan.id)).toBe('bank-1');
    expect(pickDefaultSourceAccountId([loan, card], loan.id)).toBe('cc-1');
    expect(pickDefaultSourceAccountId([loan], loan.id)).toBeNull();
  });

  it('prefers primary account in pickDefaultAccountId and pickDefaultSourceAccountId', () => {
    const bank1 = makeAccount({ id: 'bank-1', name: 'Bank 1', type: 'savings', isPrimary: false });
    const bank2 = makeAccount({ id: 'bank-2', name: 'Bank 2', type: 'savings', isPrimary: true });
    const loan = makeAccount({ id: 'loan-1', name: 'Loan', type: 'loan', balance: -10000 });

    expect(pickDefaultAccountId([bank1, bank2])).toBe('bank-2');
    expect(pickDefaultAccountId([bank1])).toBe('bank-1');
    expect(pickDefaultAccountId([loan, bank1])).toBe('bank-1');
    const lent = makeAccount({ id: 'lent-1', name: 'Lent Money', type: 'lent', isPrimary: false });
    expect(pickDefaultAccountId([lent, loan, bank1])).toBe('bank-1');
    expect(pickDefaultAccountId([])).toBeNull();
    expect(pickDefaultSourceAccountId([bank1, bank2, loan], loan.id)).toBe('bank-2');
  });

  it('selects appropriate default accounts for borrow, repay, lend, and cash flows', () => {
    const bank = makeAccount({ id: 'bank-1', type: 'savings', balance: 50000 });
    const wallet = makeAccount({ id: 'wal-1', type: 'wallet', balance: 2000, isPrimary: true });
    const card = makeAccount({ id: 'cc-1', type: 'credit', balance: -5000 });
    const loan = makeAccount({ id: 'loan-1', type: 'loan', balance: 0 });
    const borrowed = makeAccount({ id: 'bor-1', type: 'borrowed', balance: -3000 });
    const lentZero = makeAccount({ id: 'lent-0', type: 'lent', balance: 0 });
    const lentPos = makeAccount({ id: 'lent-1', type: 'lent', balance: 1500 });

    expect(pickDefaultBorrowAccountId([card, loan, borrowed])).toBe('bor-1');
    expect(pickDefaultBorrowAccountId([card, loan])).toBe('loan-1');
    expect(pickDefaultBorrowAccountId([card])).toBe('cc-1');
    expect(pickDefaultBorrowAccountId([bank])).toBeNull();

    expect(pickDefaultDebtPaymentTargetId([loan, borrowed, card])).toBe('bor-1');
    expect(pickDefaultDebtPaymentTargetId([loan, borrowed, card], 'cc-1')).toBe('cc-1');

    expect(pickDefaultLentAccountId([lentZero, lentPos], false)).toBe('lent-0');
    expect(pickDefaultLentAccountId([lentZero, lentPos], true)).toBe('lent-1');

    expect(pickDefaultCashAccountId([bank, wallet, borrowed], 'bank-1', 'bor-1')).toBe('bank-1');
    expect(pickDefaultCashAccountId([bank, wallet, borrowed], 'bor-1', 'bor-1')).toBe('wal-1');
  });

  it('classifies all transfer kinds accurately', () => {
    const bank = makeAccount({ type: 'savings' });
    const wallet = makeAccount({ type: 'wallet' });
    const loan = makeAccount({ type: 'loan' });
    const card = makeAccount({ type: 'credit' });
    const lent = makeAccount({ type: 'lent' });

    expect(classifyTransferKind(bank, wallet)).toBe('standard');
    expect(classifyTransferKind(bank, loan)).toBe('debt_payment');
    expect(classifyTransferKind(loan, bank)).toBe('debt_inflow');
    expect(classifyTransferKind(card, loan)).toBe('debt_refinance');
    expect(classifyTransferKind(bank, lent)).toBe('lend');
    expect(classifyTransferKind(lent, bank)).toBe('lent_return');
  });

  it('computes transfer balance preview for paying 2k from main bank to 20k debt account', () => {
    const bank = makeAccount({ id: 'bank-1', type: 'savings', balance: 50000 });
    const loan = makeAccount({ id: 'loan-1', type: 'loan', balance: -20000 });

    const impact = computeTransferImpact(bank, loan, 2000);
    expect(impact).toEqual({
      kind: 'debt_payment',
      fromBefore: 50000,
      fromAfter: 48000,
      toBefore: -20000,
      toAfter: -18000,
      isFromLiability: false,
      isToLiability: true,
      isFromLent: false,
      isToLent: false,
      fromDebtBefore: 0,
      fromDebtAfter: 0,
      fromDebtIncreased: 0,
      debtBefore: 20000,
      debtAfter: 18000,
      debtReduced: 2000,
      exceedsDebtBy: 0,
      fromReceivableBefore: 0,
      fromReceivableAfter: 0,
      fromReceivableReduced: 0,
      fromExceedsReceivableBy: 0,
      toReceivableBefore: 0,
      toReceivableAfter: 0,
      toReceivableIncreased: 0,
    });
  });

  it('computes debt increase preview when borrowing from a liability into a bank account', () => {
    const borrowed = makeAccount({ id: 'bor-1', type: 'borrowed', balance: -5000 });
    const bank = makeAccount({ id: 'bank-1', type: 'savings', balance: 10000 });

    const impact = computeTransferImpact(borrowed, bank, 10000);
    expect(impact.kind).toBe('debt_inflow');
    expect(impact.isFromLiability).toBe(true);
    expect(impact.fromDebtBefore).toBe(5000);
    expect(impact.fromDebtAfter).toBe(15000);
    expect(impact.fromDebtIncreased).toBe(10000);
    expect(impact.toAfter).toBe(20000);

    const creditWithSurplus = makeAccount({ id: 'cc-1', type: 'credit', balance: 2000 });
    const cardDraw = computeTransferImpact(creditWithSurplus, bank, 5000);
    expect(cardDraw.fromDebtBefore).toBe(0);
    expect(cardDraw.fromDebtAfter).toBe(3000);
    expect(cardDraw.fromDebtIncreased).toBe(3000);
  });

  it('computes debt refinance preview when moving debt between two liability accounts', () => {
    const card = makeAccount({ id: 'cc-1', type: 'credit', balance: -1000 });
    const loan = makeAccount({ id: 'loan-1', type: 'loan', balance: -5000 });

    const impact = computeTransferImpact(card, loan, 2000);
    expect(impact.kind).toBe('debt_refinance');
    expect(impact.fromDebtBefore).toBe(1000);
    expect(impact.fromDebtAfter).toBe(3000);
    expect(impact.fromDebtIncreased).toBe(2000);
    expect(impact.debtBefore).toBe(5000);
    expect(impact.debtAfter).toBe(3000);
    expect(impact.debtReduced).toBe(2000);
  });

  it('computes lend and lent-return previews including over-collection warnings', () => {
    const bank = makeAccount({ id: 'bank-1', type: 'savings', balance: 10000 });
    const lent = makeAccount({ id: 'lent-1', type: 'lent', balance: 0 });

    const lendImpact = computeTransferImpact(bank, lent, 3000);
    expect(lendImpact.kind).toBe('lend');
    expect(lendImpact.fromAfter).toBe(7000);
    expect(lendImpact.toReceivableBefore).toBe(0);
    expect(lendImpact.toReceivableAfter).toBe(3000);
    expect(lendImpact.toReceivableIncreased).toBe(3000);

    const lentWithBalance = makeAccount({ id: 'lent-1', type: 'lent', balance: 1500 });
    const returnImpact = computeTransferImpact(lentWithBalance, bank, 2000);
    expect(returnImpact.kind).toBe('lent_return');
    expect(returnImpact.fromReceivableBefore).toBe(1500);
    expect(returnImpact.fromReceivableAfter).toBe(0);
    expect(returnImpact.fromReceivableReduced).toBe(1500);
    expect(returnImpact.fromExceedsReceivableBy).toBe(500);
    expect(returnImpact.toAfter).toBe(12000);

    const zeroLentReturn = computeTransferImpact(lent, bank, 500);
    expect(zeroLentReturn.fromReceivableReduced).toBe(0);
    expect(zeroLentReturn.fromExceedsReceivableBy).toBe(500);
  });

  it('flags overpayment amount when payment exceeds remaining loan debt', () => {
    const bank = makeAccount({ id: 'bank-1', type: 'savings', balance: 50000 });
    const loan = makeAccount({ id: 'loan-1', type: 'loan', balance: -1500 });

    const impact = computeTransferImpact(bank, loan, 2000);
    expect(impact.debtReduced).toBe(1500);
    expect(impact.debtAfter).toBe(0);
    expect(impact.toAfter).toBe(500);
    expect(impact.exceedsDebtBy).toBe(500);
  });

  it('summarizes assets and liabilities consistently', () => {
    const metrics = summarizeAccounts([
      makeAccount({ id: 'bank-1', type: 'savings', balance: 50000 }),
      makeAccount({ id: 'loan-1', type: 'loan', balance: -20000 }),
    ]);

    expect(metrics.totalAssets).toBe(50000);
    expect(metrics.totalLiabilities).toBe(20000);
    expect(metrics.netBalance).toBe(30000);
  });

  it('nets overdrafts in computeLiquidCash and keeps totalAssets - totalLiabilities === netWorth', () => {
    const accounts = [
      makeAccount({ id: 'bank-1', type: 'savings', balance: 50000 }),
      makeAccount({ id: 'bank-2', type: 'checking', balance: -10000 }),
      makeAccount({ id: 'loan-1', type: 'loan', balance: -20000 }),
    ];

    expect(computeLiquidCash(accounts)).toBe(40000);
    const nw = computeNetWorth(accounts, 120000);
    expect(nw.liquidCash).toBe(40000);
    expect(nw.investmentsValue).toBe(120000);
    expect(nw.accountsNetBalance).toBe(20000);
    expect(nw.totalAssets).toBe(170000);
    expect(nw.totalLiabilities).toBe(30000);
    expect(nw.totalAssets - nw.totalLiabilities).toBe(nw.netWorth);
    expect(nw.netWorth).toBe(140000);
  });
});

