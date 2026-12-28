import { isNotificationAction } from '@/utils/transaction-display';
import type { ReviewReason, TransactionDirection } from '@/modules/sms/types';
import type { RawNotificationPayload } from '../types';

export const REFERENCED_PAYMENT_CONFIDENCE = 0.95;

const AUTHENTICATION =
  /\b(?:otp|one[ -]time (?:code|password)|verification code|upi pin|login code|security code|do not share|never share)\b/i;
const REQUEST =
  /\b(?:request(?:ed|s|ing)?|collect request|awaiting (?:approval|confirmation)|pre[ -]?debit|scheduled|upcoming|mandate (?:registered|created)|reminder to pay)\b/i;
const UNCONFIRMED =
  /\b(?:pending|initiated|in progress|under process|processing|on hold|(?:will|may|would|shall|to) (?:be |get )?(?:auto[ -]?)?(?:debited|credited|deducted|processed|reversed|refunded|reflected)|due to be|yet to be|expected (?:by|in)|not (?:yet )?(?:paid|debited|credited|received|successful|completed|refunded|reversed)|could not (?:be )?processed)\b/i;
const FAILED =
  /\b(?:failed|failure|declined|unsuccessful|rejected|cancelled|canceled|expired|insufficient (?:funds|balance))\b/i;
const SUMMARY =
  /\b(?:(?:this|last) (?:week|month|year)|(?:weekly|monthly|daily|yearly|spending|payment|transaction) (?:summary|report|recap)|total (?:spent|spend|payments)|spent so far|across \d+ (?:payments|transactions))\b/i;
const REFUND_POSTED =
  /\b(?:refunded|reversed|credited back|(?:refund|reversal)\b[^\n!?]{0,80}\b(?:credited|received|completed|processed to))\b/i;
const DEBIT =
  /\b(?:debited|paid|sent|spent|withdrawn|deducted|charged|transferred|swiped|utili[sz]ed|purchased|dr\b(?!\.)|(?:debit |credit )?card(?: ending)?[ x*•\d]{0,20}(?:was )?used|cash withdrawal (?:successful|completed))\b/i;
const CREDIT =
  /\b(?:credited|received|deposited|refunded|reversed|cr|added to (?:your )?(?:wallet|account|a\/c))\b/i;
const INCOMING =
  /\b(?:(?:paid|sent|transferred) (?:to )?you|(?:transferred|remitted) to your (?:[a-z]+ ){0,4}(?:a\/?c|account|wallet))\b/i;
const PAYMENT_SUCCESS =
  /\b(?:payment|txn|transaction|transfer)\s+(?:of\s+[^\n]{1,100}?\s+)?(?:(?:is|was|has been)\s+)?(?:successful|completed|done|processed|approved)\b/i;
const PROMOTION =
  /\b(?:scratch\s*card|(?:received|won|claimed) (?:an? )?(?:voucher|coupon|reward|offer|gift card)|(?:voucher|coupon|reward|gift card) worth|spin and win|better luck next time|refer and earn|invite friends|rate your experience|share feedback|complete your kyc|unlock (?:cashback|reward|offer)|(?:get|win|won|earn|earned|claim|save|saved|enjoy) (?:up to )?(?:₹|rs\.?|inr|cashback|rewards?)|cashback (?:offer|up to|on your next|unlocked)|(?:special|exclusive) offer|apply now|use code|shop now|order now|discount of|pay .{0,24} more to unlock)/i;
const CTA =
  /\b(?:(?:tap|click|open (?:the )?app|swipe)(?: here)? (?:to|for)|(?:to )?check (?:your |the )?(?:balance|details|status|app|transaction|now)|not you\?|if (?:this was )?not you|report (?:fraud|unauthori[sz]ed)|call (?:us|\d))\b/i;
const BALANCE =
  /\b(?:bal(?:ance)?|avl\.? bal(?:ance)?|available balance|closing balance|current balance)\b/i;
const BALANCE_BEFORE =
  /\b(?:bal(?:ance)?(?: (?:in|for) (?:your )?(?:a\/?c|account) [x*•\d]+)?)\.?\s*(?:(?:is|was|of)\s*)?[:-]?\s*$/i;
const DATED_BALANCE =
  /\b(?:bal(?:ance)?|limit|outstanding) (?:as (?:of|on)|on) [\da-z:/., -]{1,40}$/i;
const BALANCE_AFTER =
  /^ *(?:is|was) (?:your )?(?:(?:avl\.?|available|closing|current|remaining) )?bal(?:ance)?\b/i;
const NON_PAYMENT =
  /\b(?:lmt|limit|due|outstanding|rewards?|discount|saved|savings of|fee|charges?|tax|cashback offer)\s*(?:(?:is|was|of)\s*)?[:-]?\s*$/i;
const MONEY =
  /(?:₹|\b(?:rs\.?|inr)\s*[:.-]?)\s*(\d+(?:,\d+)*(?:\.\d+)?)(?![\d,]\d)|\b(\d+(?:,\d+)*(?:\.\d+)?)\s*(?:\/-\s*)?(?:₹(?!\s*\d)|(?:rs|inr)\b(?!\.?\s*\d))/gi;

export function isPushNoise(text: string): boolean {
  return (
    PROMOTION.test(text) ||
    /\b(?:upi pin|upi lite (?:activated|enabled)|logged in|login alert)\b/i.test(text)
  );
}

export function isExecutedPaymentAlert(text: string): boolean {
  return PAYMENT_SUCCESS.test(text);
}

function normalize(value = ''): string {
  return value
    .normalize('NFKC')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .trim();
}

// Use the expanded version of a preview once. Keep complementary lines such as a UTR.
export function transactionText(notification: RawNotificationPayload): string {
  const title = normalize(notification.title);
  const text = normalize(notification.text);
  const expanded = normalize(notification.bigText);
  const parts = [title];
  if (expanded && expanded.includes(text.replace(/\.{3}$/, ''))) {
    parts.push(expanded);
  } else {
    parts.push(text);
    if (!text.includes(expanded)) parts.push(expanded);
  }
  return [...new Set(parts.filter(Boolean))].join('\n');
}

function paymentClauses(text: string): string {
  return text
    .split(/\n+|[;|!?]+|\.\s+(?!\d)|\s+(?=(?:and )?(?:get|win|claim|earn|unlock|tap|click)\b)/i)
    .map((line) => line.split(CTA)[0].trim())
    .filter((line) => line && !isPushNoise(line))
    .join('\n');
}

function readAmounts(text: string) {
  const amounts = new Set<number>();
  const balances = new Set<number>();
  let invalid = false;
  for (const match of text.matchAll(MONEY)) {
    const raw = match[1] ?? match[2];
    const before = text.slice(Math.max(0, match.index - 80), match.index);
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 60);
    if (
      DATED_BALANCE.test(before) ||
      NON_PAYMENT.test(before) ||
      /^\s*(?:off\b|(?:credit )?limit\b|(?:total )?due\b)/i.test(after)
    )
      continue;
    const isBalance = BALANCE_BEFORE.test(before) || BALANCE_AFTER.test(after);
    const amount = Number(raw.replace(/,/g, ''));
    if (
      !/^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?$/.test(raw) ||
      !Number.isSafeInteger(Math.round(amount * 100)) ||
      /^\s*(?:lakh|crore|million|[km])\b/i.test(after)
    ) {
      if (!isBalance) invalid = true;
      continue;
    }
    if (isBalance) balances.add(amount);
    else if (amount > 0) amounts.add(amount);
  }
  return {
    amount: !invalid && amounts.size === 1 ? [...amounts][0] : undefined,
    balance: balances.size === 1 ? [...balances][0] : undefined,
    ambiguous: invalid || amounts.size > 1,
  };
}

type PaymentDecision =
  | { status: 'ignore'; reason: string }
  | { status: 'review'; reason: ReviewReason; type?: TransactionDirection; amount?: number }
  | {
      status: 'confirmed';
      type: TransactionDirection;
      amount: number;
      balance?: number;
      text: string;
    };

export function identifyPayment(raw: string): PaymentDecision {
  if (!raw) return { status: 'ignore', reason: 'EMPTY_NOTIFICATION_BODY' };
  if (AUTHENTICATION.test(raw)) return { status: 'ignore', reason: 'OTP' };
  // A promised reward can follow a completed debit in a separate sentence.
  const withoutOffers = raw.replace(
    /(?:(?:₹|rs\.?|inr)\s*[\d,.]+\s+)?\bcashback\b[^\n!?]{0,45}\bwill be credited\b[^\n!?]*/gi,
    ''
  );
  if (REQUEST.test(raw) || UNCONFIRMED.test(withoutOffers))
    return { status: 'ignore', reason: 'UNCONFIRMED' };

  if (SUMMARY.test(raw)) return { status: 'ignore', reason: 'SUMMARY' };

  const text = paymentClauses(withoutOffers);
  const refund = REFUND_POSTED.test(text);
  if (FAILED.test(raw) && !refund) return { status: 'ignore', reason: 'FAILED' };
  const incoming = INCOMING.test(text);
  const outgoingTransfer =
    /\bdebited\b[^\n]{0,120}\band (?:credited to (?!your\b)|[^\n]{1,65} credited\b)/i.test(text);
  const credit = incoming || refund || (!outgoingTransfer && CREDIT.test(text));
  const debit = !incoming && DEBIT.test(text);
  const completed = isExecutedPaymentAlert(text);
  if (!credit && !debit && !completed) {
    return { status: 'ignore', reason: BALANCE.test(text) ? 'BALANCE_SNAPSHOT_ONLY' : 'UNKNOWN' };
  }

  const { amount, balance, ambiguous } = readAmounts(text);
  if (credit && debit) return { status: 'review', reason: 'AMBIGUOUS_TYPE', amount };
  const type = credit ? 'CREDIT' : 'DEBIT';
  // Android InboxStyle can supply several payments in one notification.
  const paymentLines = text
    .split('\n')
    .filter(
      (line) =>
        (DEBIT.test(line) || CREDIT.test(line)) &&
        /(?:₹|\brs\.?|\binr)\s*\d/i.test(line) &&
        !/^(?:(?:you )?(?:paid|sent|received) (?:₹|rs\.?|inr) *[\d,.]+|(?:₹|rs\.?|inr) *[\d,.]+ (?:paid|sent|received))$/i.test(
          line
        )
    );
  if (ambiguous || new Set(paymentLines.map((line) => line.trim())).size > 1) {
    return { status: 'review', reason: 'LOW_CONFIDENCE', type };
  }
  if (!amount) return { status: 'review', reason: 'MISSING_AMOUNT', type };
  return { status: 'confirmed', type, amount, balance, text };
}

export function paymentReference(text: string): string | undefined {
  const patterns = [
    /\b(?:utr|rrn|upi[ -]?ref(?:erence)?|bank ref(?:erence)?)\b(?:\s*(?:no\.?|number|id))?\s*[:#-]?\s*([\da-z]{6,35})\b/gi,
    /\bupi\/(?:p2[pm]\/|dr\/|cr\/)?(\d{12})(?=\/|\b)/gi,
    /\bref(?:erence)?\b(?:\s*(?:no\.?|number|id))?\s*[:#-]?\s*([\da-z]{6,35})\b/gi,
    /\b(?:(?:txn|transaction|payment)\s*(?:id|no\.?|number))\s*[:#-]?\s*([\da-z]{6,35})\b/gi,
  ];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (/\d/.test(match[1])) return match[1].toUpperCase();
    }
  }
  return undefined;
}

export function paymentTimestamp(text: string, posted: number): number {
  const match = text.match(
    /\b(?:on|dated|txn date:?)\s+(\d{1,2})[-/ ]?([a-z]{3}|\d{1,2})[-/ ]?(\d{4}|\d{2})\b(?:[, ]+(?:at )?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i
  );
  if (!match) return posted;
  const [, day, month, year, hour, minute, second, period] = match;
  const monthIndex = /^\d+$/.test(month)
    ? Number(month) - 1
    : 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(month.toLowerCase());
  const date = new Date(posted);
  date.setFullYear(year.length === 2 ? 2000 + Number(year) : Number(year), monthIndex, Number(day));
  if (date.getMonth() !== monthIndex || date.getDate() !== Number(day)) return posted;
  if (hour) {
    let h = Number(hour);
    if (h > 23 || (period && (h > 12 || h < 1)) || Number(minute) > 59 || Number(second || 0) > 59)
      return posted;
    if (period) h = (h % 12) + (period.toLowerCase() === 'pm' ? 12 : 0);
    date.setHours(h, Number(minute), Number(second || 0), 0);
  }
  const age = posted - date.getTime();
  return age >= -5 * 60_000 && age <= 7 * 86_400_000 ? date.getTime() : posted;
}

const MERCHANT_END =
  /(?:[\n|;,!?()]|\.\s|\s+(?:on|at \d|for|from|dated|via|using|by|with|through|towards|to|onward|was|is|has been|completed|credited|debited|successful(?:ly)?|processed|done|ref(?:erence)?|utr|rrn|txn|transaction|upi|avl|avail(?:able)?|bal(?:ance)?|not you|tap|click|check|view|open app|call)\b)/i;
const INVALID_MERCHANT =
  /^(?:(?:your |the )?(?:a\/?c|acct?\.?|account|card|wallet|bank(?: account)?|vpa|upi)(?: (?:no\.?|number|ending(?: with| in)?)?\s*[x*•#.-]*\d*)?|(?:tap|click|see|know|verify|claim|download|report|call|pay|confirm|approve|unlock|track|visit|please|login|log in|more|balance|details|you|your|rs|inr|https?)\b.*|the|money (?:sent|received)|upi|bank alert|debit|credit|cashback|refund|payment)$/i;

function cleanCounterparty(raw: string): string {
  const label = raw
    .trim()
    .replace(/^(?:vpa|upi id|upi|merchant)[: ]+/i, '')
    .split(MERCHANT_END)[0]
    .trim()
    .replace(
      /^(?:razorpay|rzp|payu|billdesk|cashfree|bharatpe|phonepeqr|paytmqr|pinelabs)[*:_/-]+/i,
      ''
    )
    .replace(/[.\s:-]+$/, '');
  if (/\b(?:a\/?c|account|card)\s*[x*•#-]*\d{3,}\b/i.test(label)) return '';
  if (
    label.length < 2 ||
    label.length > 80 ||
    isNotificationAction(label) ||
    INVALID_MERCHANT.test(label) ||
    /^(?:[x*•\d+# -]+|.*(?:₹|https?:\/\/).*)$/i.test(label)
  )
    return '';
  if (!label.includes('@')) return label;
  const handle = label.split('@')[0];
  if (/^[6-9]\d{9}$/.test(handle)) return '+91 ' + handle.slice(0, 5) + ' ' + handle.slice(5);
  const name = handle.replace(/[-_.]/g, ' ').replace(/\d+$/, '').trim();
  return name.length >= 3 && !isNotificationAction(name) && !INVALID_MERCHANT.test(name)
    ? name
    : '';
}

export function paymentMerchant(text: string, type: TransactionDirection, title?: string): string {
  const upi = text.match(/\bupi\/(?:p2[pm]\/|dr\/|cr\/)?\d+\/([^/;\n]+)/i);
  const person = text.match(/(?:^|\n)([^\n]{2,60}?) +(?:paid|sent|transferred) (?:to )?you\b/i);
  const patterns =
    type === 'CREDIT'
      ? /\b(?:from|by|vpa)\s+(?=([^\n]{1,100}))/gi
      : /\b(?:(?:to|towards|at|vpa)\s+|(?:info[:/]|merchant:)\s*)(?=([^\n]{1,100}))/gi;
  const candidates = [
    upi?.[1],
    person?.[1],
    ...Array.from(text.matchAll(patterns), (m) => m[1]),
    title,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const merchant = cleanCounterparty(candidate);
    if (merchant) return merchant;
  }
  if (/\batm\b/i.test(text)) return 'ATM Cash Withdrawal';
  if (/\b(?:salary|payroll|stipend)\b/i.test(text)) return 'Salary Credit';
  return '';
}
