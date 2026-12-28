import type { TransactionWithAccount } from '@/types';

const GENERIC_SMS_MERCHANT = /^(?:.+\s+)?(?:bank\s+)?transaction$/i;
const OPAQUE_GATEWAY_MERCHANT =
  /^(?:vyapar|bharatpe|paytmqr|phonepeqr|pinelabs|razorpay|cashfree|billdesk|easebuzz|ccavenue|mswipe|q\d{4,}|\d{5,})$/i;

type MerchantDetails = Pick<TransactionWithAccount, 'merchant' | 'category' | 'source' | 'smsId'>;

export function isNotificationAction(label: string): boolean {
  return /^(?:(?:tap|click)(?: here)? to )?(?:check|view|open|tap|click)(?: (?:now|here|more|(?:your |the )?(?:app|balance|details|status|transaction(?: details)?)))?[.!…]*$/i.test(
    label.trim()
  );
}

function isActionLabel(transaction: MerchantDetails): boolean {
  return (
    (transaction.source === 'SMS' || Boolean(transaction.smsId)) &&
    isNotificationAction(transaction.merchant || '')
  );
}

export function hasMeaningfulMerchant(transaction: MerchantDetails): boolean {
  const merchant = transaction.merchant?.trim();
  if (
    !merchant ||
    isActionLabel(transaction) ||
    GENERIC_SMS_MERCHANT.test(merchant) ||
    OPAQUE_GATEWAY_MERCHANT.test(merchant)
  ) {
    return false;
  }

  return merchant.toLowerCase() !== transaction.category.trim().toLowerCase();
}

export function getTransactionDisplayName(
  transaction: MerchantDetails & Pick<TransactionWithAccount, 'type'>
): string {
  if (transaction.type === 'transfer') {
    const trimmed = transaction.merchant?.trim();
    if (
      trimmed &&
      !isActionLabel(transaction) &&
      trimmed.toLowerCase() !== 'transfer' &&
      !GENERIC_SMS_MERCHANT.test(trimmed)
    ) {
      return trimmed;
    }
    return 'Transfer';
  }

  return hasMeaningfulMerchant(transaction) ? transaction.merchant.trim() : transaction.category;
}
