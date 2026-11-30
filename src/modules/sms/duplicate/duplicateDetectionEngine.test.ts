import {
  DuplicateDetectionEngine,
  areMerchantsCompatible,
  areAccountMasksCompatible,
  areBanksCompatible,
  extractReferenceToken,
} from './duplicateDetectionEngine';
import type { ExtractedTransaction, ParsedTransaction } from '@/modules/sms/types';

describe('DuplicateDetectionEngine', () => {
  beforeEach(() => {
    DuplicateDetectionEngine.clearCache();
  });

  const baseTx: ExtractedTransaction = {
    amount: 500,
    type: 'DEBIT',
    merchant: 'Swiggy',
    bank: 'HDFC Bank',
    accountMask: '1234',
    referenceNumber: 'REF12345678',
    timestamp: 1705315200000,
  };

  it('detects duplicate by exact reference number within memory cache', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-original',
      amount: baseTx.amount,
      accountMask: baseTx.accountMask,
      type: baseTx.type,
      merchant: baseTx.merchant,
      referenceNumber: baseTx.referenceNumber,
      timestamp: baseTx.timestamp,
    });

    const result = await DuplicateDetectionEngine.isDuplicate(
      { ...baseTx, timestamp: baseTx.timestamp + 5 * 60 * 1000 },
      { checkDatabase: false }
    );

    expect(result.isDuplicate).toBe(true);
    expect(result.duplicateOfId).toBe('tx-original');
    expect(result.reason).toContain('Duplicate reference number');
  });

  it('detects the same merchant, amount, account, and direction within the duplicate window', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-original',
      amount: 1250,
      accountMask: '5678',
      type: 'DEBIT',
      merchant: 'Uber',
      timestamp: 1705315200000,
    });

    const result = await DuplicateDetectionEngine.isDuplicate(
      {
        amount: 1250,
        accountMask: '5678',
        type: 'DEBIT',
        merchant: 'Uber',
        bank: 'ICICI Bank',
        timestamp: 1705315200000 + 2 * 60 * 1000,
      },
      { checkDatabase: false }
    );

    expect(result.isDuplicate).toBe(true);
    expect(result.duplicateOfId).toBe('tx-original');
  });

  it('keeps separate same-amount purchases at different merchants', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-original',
      amount: 500,
      accountMask: '1234',
      type: 'DEBIT',
      merchant: 'Swiggy',
      timestamp: 1705315200000,
    });

    const result = await DuplicateDetectionEngine.isDuplicate(
      {
        ...baseTx,
        merchant: 'Zomato',
        referenceNumber: undefined,
        timestamp: baseTx.timestamp + 2 * 60 * 1000,
      },
      { checkDatabase: false }
    );

    expect(result.isDuplicate).toBe(false);
  });

  it('keeps a matching merchant purchase outside the duplicate window', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-original',
      amount: baseTx.amount,
      accountMask: baseTx.accountMask,
      type: baseTx.type,
      merchant: baseTx.merchant,
      timestamp: baseTx.timestamp,
    });

    const result = await DuplicateDetectionEngine.isDuplicate(
      { ...baseTx, referenceNumber: undefined, timestamp: baseTx.timestamp + 16 * 60 * 1000 },
      { checkDatabase: false }
    );

    expect(result.isDuplicate).toBe(false);
  });

  it('detects cross-app UPI and bank alert duplicates even when mask and VPA format differ', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-upi-gpay',
      amount: 450,
      accountMask: 'XXXX',
      type: 'DEBIT',
      merchant: 'Chai Point',
      bank: 'Bank / UPI',
      timestamp: 1705315200000,
    });

    const result = await DuplicateDetectionEngine.isDuplicate(
      {
        amount: 450,
        type: 'DEBIT',
        merchant: 'chaipoint@okicici',
        bank: 'HDFC Bank',
        accountMask: '1234',
        referenceNumber: '412345678901',
        timestamp: 1705315200000 + 30 * 1000,
      },
      { checkDatabase: false }
    );

    expect(result.isDuplicate).toBe(true);
    expect(result.duplicateOfId).toBe('tx-upi-gpay');
  });

  it('does not flag two rapid purchases with different UTR reference numbers as duplicates', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-first-ref',
      amount: 200,
      accountMask: '1234',
      type: 'DEBIT',
      merchant: 'Chai Point',
      bank: 'HDFC Bank',
      referenceNumber: '412345678901',
      timestamp: 1705315200000,
    });

    const result = await DuplicateDetectionEngine.isDuplicate(
      {
        amount: 200,
        accountMask: '1234',
        type: 'DEBIT',
        merchant: 'Chai Point',
        bank: 'HDFC Bank',
        referenceNumber: '412345678999',
        timestamp: 1705315200000 + 60 * 1000,
      },
      { checkDatabase: false }
    );

    expect(result.isDuplicate).toBe(false);
  });

  it('correctly evaluates merchant compatibility, mask compatibility, and reference tokens', () => {
    expect(areMerchantsCompatible('Chai Point', 'chaipoint@okicici')).toBe(true);
    expect(areMerchantsCompatible('Chai Point', 'vyapar.16912345@hdfcbank')).toBe(true);
    expect(areMerchantsCompatible('Swiggy', 'UPI/412345678901/SWIGGY INDIA')).toBe(true);
    expect(areMerchantsCompatible('Swiggy', 'Zomato')).toBe(false);

    expect(areAccountMasksCompatible('XXXX', '1234')).toBe(true);
    expect(areAccountMasksCompatible('1234', '1234')).toBe(true);
    expect(areAccountMasksCompatible('123', '0123')).toBe(true);
    expect(areAccountMasksCompatible('1234', '5678')).toBe(false);

    expect(areBanksCompatible('Bank / UPI', 'HDFC Bank')).toBe(true);
    expect(areBanksCompatible('HDFC', 'HDFC Bank')).toBe(true);
    expect(areBanksCompatible('SBI', 'State Bank of India')).toBe(true);
    expect(areBanksCompatible('HDFC Bank', 'ICICI Bank')).toBe(false);

    expect(extractReferenceToken('UPI/412345678901/SWIGGY')).toBe('412345678901');
  });

  it('deduplicates same-bank updated notifications with missing or enriched merchant', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-bank-initial',
      amount: 500,
      accountMask: '1234',
      type: 'DEBIT',
      merchant: '',
      bank: 'HDFC Bank',
      timestamp: 1705315200000,
    });

    const updatedSameBank = await DuplicateDetectionEngine.isDuplicate(
      {
        amount: 500,
        accountMask: '1234',
        type: 'DEBIT',
        merchant: 'Swiggy',
        bank: 'HDFC Bank',
        timestamp: 1705315200000 + 25 * 1000,
      },
      { checkDatabase: false }
    );
    expect(updatedSameBank.isDuplicate).toBe(true);
    expect(updatedSameBank.duplicateOfId).toBe('tx-bank-initial');

    const repeatedEmptyMerchant = await DuplicateDetectionEngine.isDuplicate(
      {
        amount: 500,
        accountMask: '1234',
        type: 'DEBIT',
        merchant: '',
        bank: 'HDFC Bank',
        timestamp: 1705315200000 + 45 * 1000,
      },
      { checkDatabase: false }
    );
    expect(repeatedEmptyMerchant.isDuplicate).toBe(true);
  });

  it('deduplicates delayed cross-app alerts within 15m and phone VPA vs contact name', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-gpay-contact',
      amount: 750,
      accountMask: 'XXXX',
      type: 'DEBIT',
      merchant: 'Ramesh Kumar',
      bank: 'Bank / UPI',
      timestamp: 1705315200000,
    });

    const delayedBankAlert = await DuplicateDetectionEngine.isDuplicate(
      {
        amount: 750,
        accountMask: '4321',
        type: 'DEBIT',
        merchant: '+91 98765 43210',
        bank: 'HDFC Bank',
        referenceNumber: '512345678901',
        timestamp: 1705315200000 + 8 * 60 * 1000,
      },
      { checkDatabase: false }
    );
    expect(delayedBankAlert.isDuplicate).toBe(true);
    expect(delayedBankAlert.duplicateOfId).toBe('tx-gpay-contact');
  });

  it('keeps concurrent same-amount debits from two different concrete banks separate', async () => {
    DuplicateDetectionEngine.addToCache({
      id: 'tx-hdfc',
      amount: 500,
      accountMask: 'XXXX',
      type: 'DEBIT',
      merchant: '',
      bank: 'HDFC Bank',
      timestamp: 1705315200000,
    });

    const iciciDebit = await DuplicateDetectionEngine.isDuplicate(
      {
        amount: 500,
        accountMask: 'XXXX',
        type: 'DEBIT',
        merchant: '',
        bank: 'ICICI Bank',
        timestamp: 1705315200000 + 60 * 1000,
      },
      { checkDatabase: false }
    );
    expect(iciciDebit.isDuplicate).toBe(false);
  });

  it('collapses duplicate unlinked parsed transactions while keeping distinct ones', () => {
    const base: ParsedTransaction = {
      id: 'p1',
      smsId: 's1',
      amount: 450,
      type: 'DEBIT',
      merchant: 'Chai Point',
      category: 'Food & Dining',
      bank: 'Bank / UPI',
      accountMask: 'XXXX',
      timestamp: 1705315200000,
      confidence: 0.9,
      isDuplicate: false,
      createdAt: '2026-11-30T00:00:00.000Z',
    };

    const result = DuplicateDetectionEngine.collapseDuplicates([
      base,
      {
        ...base,
        id: 'p2',
        smsId: 's2',
        merchant: 'chaipoint@okicici',
        bank: 'HDFC Bank',
        accountMask: '1234',
        referenceNumber: '412345678901',
        timestamp: 1705315200000 + 120 * 1000,
      },
      {
        ...base,
        id: 'p3',
        smsId: 's3',
        amount: 200,
        merchant: 'Metro',
        timestamp: 1705315200000 + 180 * 1000,
      },
    ]);

    expect(result.primaries.map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(result.primaries[0].bank).toBe('HDFC Bank');
    expect(result.primaries[0].accountMask).toBe('1234');
    expect(result.duplicates).toHaveLength(1);
    expect(result.duplicates[0].primaryId).toBe('p1');
    expect(result.duplicates[0].duplicate.id).toBe('p2');
  });
});
