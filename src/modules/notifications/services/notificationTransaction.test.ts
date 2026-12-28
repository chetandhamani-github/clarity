import { DuplicateDetectionEngine } from '@/modules/sms/duplicate/duplicateDetectionEngine';
import type { RawNotificationPayload } from '../types';
import { NotificationParsingService } from './notificationParsingService';

const posted = new Date(2026, 11, 28, 10, 30).getTime();
const bank = { appName: 'SBI', packageName: 'com.sbi.lotusintouch' };
const payment = { appName: 'Google Pay', packageName: 'com.google.android.apps.nbu.paisa.user' };
let sequence = 0;

function parse(title: string, text: string, fields: Partial<RawNotificationPayload> = {}) {
  return NotificationParsingService.parseTransactionCandidate(
    { ...payment, id: 'notif_' + ++sequence, title, text, postTime: posted, ...fields },
    { checkDatabaseDuplicates: false }
  );
}

beforeEach(() => DuplicateDetectionEngine.clearCache());

describe('Notification transaction evidence', () => {
  it.each([
    ['Payment failed', '₹500 will be refunded in 3 days'],
    ['Refund initiated', 'Your ₹450 refund will be credited tomorrow'],
    ['Payment successful', 'Payment of ₹250 to Swiggy is pending confirmation'],
    ['UPI Payment', 'You sent ₹500 to Rahul. Pending bank confirmation'],
    ['Mandate', '₹499 will be auto-debited tomorrow'],
    ['Cashback offer', 'Get ₹100 cashback on your next payment of ₹500'],
    ['Order delivered', 'You saved ₹250 on your purchase'],
    ['Payment request', 'You received a request for ₹400 from Anita'],
    ['Account activity', 'You spent ₹8,000 this month'],
    ['Transaction failed', 'If ₹200 is debited, it will be reversed'],
    ['Reward', 'You received a voucher worth ₹500'],
    ['Payment successful', 'OTP for payment of ₹230. Never share it.'],
    ['Verification', 'OTP 123456 sent for transaction of ₹10,000'],
    ['Daily balance', 'Available balance in account XX1234 is ₹5,489.00'],
  ])('ignores %s / %s', async (title, text) => {
    expect(await parse(title, text)).toMatchObject({ type: 'IGNORED' });
  });

  it.each([
    ['Paid ₹500 to Swiggy', 'Get ₹50 cashback on your next payment'],
    ['You paid ₹500 to Swiggy', 'You earned a scratch card'],
    ['Get ₹50 cashback', 'You paid ₹500 to Swiggy'],
    ['Payment successful', 'You paid ₹500 to Swiggy and get ₹50 cashback'],
    ['Swiggy', 'You paid ₹500. Tap to check details'],
    ['₹500 paid', 'Paid ₹500 to Swiggy'],
    ['Paid ₹500 to Swiggy', 'Cashback of ₹10 will be credited shortly.'],
    ['Check', 'You paid ₹500 to Swiggy. Tap to check'],
  ])('keeps only the completed payment in %s / %s', async (title, text) => {
    expect(await parse(title, text)).toMatchObject({
      type: 'PARSED',
      transaction: { amount: 500, type: 'DEBIT', merchant: 'Swiggy', category: 'Food & Dining' },
    });
  });

  it.each([
    ['Check', 'You paid ₹450'],
    ['Payment successful', 'You paid ₹450. Click to Check'],
    ['Payment received', '₹450 received. Tap here to check your balance.'],
    ['UPI', '₹450 sent. Open app to check now.'],
  ])('does not store an action as the merchant in %s / %s', async (title, text) => {
    expect(await parse(title, text)).toMatchObject({
      type: 'PARSED',
      transaction: { merchant: '' },
    });
  });

  it('prefers the expanded alert and keeps reference and balance separate', async () => {
    expect(
      await parse('Debit Alert', 'INR 1,23,456.78 debited…', {
        ...bank,
        bigText:
          'INR 1,23,456.78 debited from A/c XX1234 to The Coffee Shop. Avl Bal Rs. 7,000.90. Tap to check.',
        subText: 'UPI Ref No. 412345678901',
      })
    ).toMatchObject({
      type: 'PARSED',
      transaction: {
        type: 'DEBIT',
        amount: 123456.78,
        availableBalance: 7000.9,
        accountMask: '1234',
        merchant: 'The Coffee Shop',
        referenceNumber: '412345678901',
      },
    });
  });

  it('keeps an explicitly credited refund even when the order was cancelled', async () => {
    expect(
      await parse('Order cancelled', 'Refund of ₹580 credited to A/c XX4321 from Zomato', bank)
    ).toMatchObject({
      type: 'PARSED',
      transaction: { amount: 580, type: 'CREDIT', merchant: 'Zomato' },
    });
  });

  it('does not count a card limit or a balance as a charge', async () => {
    for (const text of [
      'A/c XX1234 debited. Avl Bal ₹12,500.00',
      'Card used. Available limit ₹20,000',
      'Account debited. Balance as of 28-Dec-26: ₹12,000',
    ]) {
      expect(await parse('Debit Alert', text, bank)).toMatchObject({
        type: 'REVIEW',
        reviewItem: { reason: 'MISSING_AMOUNT', extractedData: { type: 'DEBIT' } },
      });
    }
    expect(
      await parse('Payment Successful', 'A/c XX1234 debited Rs. 50 Avl Bal Rs. 2300', bank)
    ).toMatchObject({ type: 'PARSED', transaction: { amount: 50, availableBalance: 2300 } });
  });

  it.each([
    '₹250 debited at Metro. ₹400 debited at Cafe',
    '₹250 paid to Rahul. ₹250 credited from Anita',
    '₹15,01 debited from your account',
    'Paid ₹99.999 to Swiggy',
    'Paid ₹2 lakh to Vendor',
    '₹250 debited from A/c XX1234 | ₹250 debited from A/c XX5678',
  ])('sends conflicting or imprecise details for review in %s', async (text) => {
    expect(await parse('Transaction alert', text, bank)).toMatchObject({ type: 'REVIEW' });
  });

  it('distinguishes the beneficiary account from the bank reporting the payment', async () => {
    expect(
      await parse(
        'Debit alert',
        'A/c X1234 debited by ₹500 and Axis Bank A/c X3456 credited.',
        bank
      )
    ).toMatchObject({
      type: 'PARSED',
      transaction: { type: 'DEBIT', bank: 'State Bank of India', accountMask: '1234' },
    });
    expect(
      await parse('Credit alert', 'Received ₹500 from SBI A/c XX3456 credited to HDFC A/c XX7890')
    ).toMatchObject({
      type: 'PARSED',
      transaction: { type: 'CREDIT', bank: 'HDFC Bank', accountMask: '7890', merchant: '' },
    });
  });

  it('accepts bank metadata in subtext without treating subtext alone as a payment', async () => {
    expect(
      await parse('Paid ₹250 to Rahul', 'Payment successful', { subText: 'HDFC Bank XX1234' })
    ).toMatchObject({ type: 'PARSED', transaction: { bank: 'HDFC Bank', accountMask: '1234' } });
    expect(
      await parse('Open app', 'Tap to check', { subText: 'Paid ₹250 to Rahul' })
    ).toMatchObject({ type: 'IGNORED' });
  });

  it('reads an explicit transaction time and rejects invalid and future dates', async () => {
    for (const [date, expected] of [
      ['27-Dec-26 at 11:40 PM', new Date(2026, 11, 27, 23, 40).getTime()],
      ['27/12/2026 19:42:01', new Date(2026, 11, 27, 19, 42, 1).getTime()],
      ['31/11/2026', posted],
      ['30-Dec-26', posted],
    ] as const) {
      expect(await parse('Debit alert', '₹99 debited on ' + date, bank)).toMatchObject({
        type: 'PARSED',
        transaction: { timestamp: expected },
      });
    }
  });
});

describe('Matching multiple notifications for one payment', () => {
  it.each([
    'Reference No. 412345678901',
    'UPI Ref 412345678901',
    'UTR: 412345678901',
    'RRN #412345678901',
    'UPI/DR/412345678901/SWIGGY',
  ])('links %s to the original even after a delay', async (reference) => {
    const original = await parse(
      'Paid ₹450 to Swiggy',
      'Txn ID P261228598788. UPI Ref 412345678901'
    );
    if (original.type !== 'PARSED') throw new Error('Expected payment');
    expect(original.transaction.referenceNumber).toBe('412345678901');
    const result = await parse(
      'UPI txn successful',
      'Rs 450 debited from A/c XX1234 to Swiggy. ' + reference,
      { ...bank, postTime: posted + 45 * 60_000 }
    );
    expect(result).toMatchObject({
      type: 'PARSED',
      transaction: {
        referenceNumber: '412345678901',
        isDuplicate: true,
        duplicateOf: original.transaction.id,
      },
    });
  });

  it('does not invent a reference from a status word or account number', async () => {
    const result = await parse('UPI txn successful', '₹500 debited from A/c 123456789012', bank);
    if (result.type !== 'PARSED') throw new Error('Expected payment');
    expect(result.transaction.referenceNumber).toBeUndefined();
  });

  it('keeps distinct purchases and refunds including a shared reference', async () => {
    await parse('Paid ₹450 to Swiggy', 'UPI Ref 412345678901');
    for (const text of [
      '₹450 credited from Swiggy. UTR 412345678901',
      '₹451 debited to Swiggy. UTR 412345678901',
      '₹450 debited to Swiggy. UTR 412345678902',
    ]) {
      expect(await parse('UPI txn successful', text, bank)).toMatchObject({
        type: 'PARSED',
        transaction: { isDuplicate: false },
      });
    }
  });

  it('keeps repeated same-app payments and reviews a bank alert matching either', async () => {
    await parse('Chai Point', 'You paid ₹100');
    expect(
      await parse('Chai Point', 'You paid ₹100', { postTime: posted + 120_000 })
    ).toMatchObject({ type: 'PARSED', transaction: { isDuplicate: false } });
    expect(
      await parse('Account debited', '₹100 debited from A/c XX1234 to Chai Point', {
        ...bank,
        postTime: posted + 125_000,
      })
    ).toMatchObject({ type: 'REVIEW' });
  });

  it('separates conflicting account, bank and amount details even when the UTR matches', async () => {
    const first = '₹450 debited from SBI A/c XX1234 to Cafe. UTR 412345678901';
    await parse('Payment', first, bank);
    for (const text of [
      first.replace('1234 to', '7890 to'),
      first.replace('SBI', 'HDFC'),
      first.replace('450', '450.01'),
    ]) {
      expect(await parse('Payment', text, bank)).toMatchObject({
        type: 'PARSED',
        transaction: { isDuplicate: false },
      });
    }
  });
});
