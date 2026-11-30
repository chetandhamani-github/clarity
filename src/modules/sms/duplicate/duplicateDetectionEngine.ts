import type { ExtractedTransaction, ParsedTransaction } from '@/modules/sms/types';
import { SmsDao } from '@/modules/sms/storage/smsDao';

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  duplicateOfId?: string;
  reason?: string;
}

export interface DuplicateCandidateLike {
  id: string;
  amount: number;
  accountMask?: string;
  timestamp: number;
  type: string;
  merchant?: string;
  bank?: string;
  referenceNumber?: string;
}

export interface CollapsedDuplicatesResult {
  primaries: ParsedTransaction[];
  duplicates: Array<{
    primaryId: string;
    duplicate: ParsedTransaction;
  }>;
}

const GENERIC_MERCHANT_REGEX =
  /^(?:(?:.+\s+)?(?:bank\s+)?transaction|bank\s*\/\s*upi|upi\s*payment|upi|other|unknown)$/i;

const GENERIC_BANK_REGEX = /^(?:bank\s*\/\s*upi|other\s*bank|unknown)$/i;

const BANK_IDENTITY_RULES: Array<[RegExp, string]> = [
  [/\bhdfc\b/i, 'hdfc'],
  [/\bicici\b/i, 'icici'],
  [/\bsbi\b|\bstate\s+bank\b/i, 'sbi'],
  [/\baxis\b/i, 'axis'],
  [/\bkotak\b/i, 'kotak'],
  [/\bidfc\b/i, 'idfc'],
  [/\bau\s*small\b|\bau\s*bank\b|\baubank\b|\bausfb\b/i, 'aubank'],
  [/\bfederal\b|\bscapia\b/i, 'federal'],
  [/\bindusind\b/i, 'indusind'],
  [/\bcanara\b/i, 'canara'],
  [/\bbank\s+of\s+baroda\b|\bbaroda\b|\bbobcard\b|\bbob\b/i, 'bob'],
  [/\bpnb\b|\bpunjab\s+national\b/i, 'pnb'],
  [/\bbank\s+of\s+india\b|\bboi\b/i, 'boi'],
  [/\bunion\s+bank\b|\bubi\b/i, 'union'],
  [/\bcentral\s+bank\b|\bcbi\b/i, 'cbi'],
  [/\bindian\s+overseas\b|\biob\b/i, 'iob'],
  [/\bindian\s+bank\b/i, 'indianbank'],
  [/\bbank\s+of\s+maharashtra\b|\bmahabank\b|\bbom\b/i, 'maharashtra'],
  [/\bidbi\b/i, 'idbi'],
  [/\buco\b/i, 'uco'],
  [/\byes\s*bank\b|\byesbank\b/i, 'yes'],
  [/\brbl\b/i, 'rbl'],
  [/\bstandard\s+chartered\b|\bscb\b/i, 'scb'],
  [/\bcitibank\b|\bciti\b/i, 'citi'],
  [/\bhsbc\b/i, 'hsbc'],
  [/\bdbs\b/i, 'dbs'],
  [/\bbandhan\b/i, 'bandhan'],
  [/\bpaytm\b/i, 'paytm'],
  [/\bairtel\b/i, 'airtel'],
  [/\bindia\s+post\b|\bippb\b/i, 'ippb'],
  [/\bjupiter\b/i, 'jupiter'],
  [/\bfi\s*money\b/i, 'fimoney'],
  [/\bslice\b/i, 'slice'],
  [/\bone\s*card\b|\bonecard\b/i, 'onecard'],
  [/\bamex\b|\bamerican\s+express\b/i, 'amex'],
];

const NOISE_TOKENS = new Set([
  'upi',
  'p2m',
  'p2p',
  'imps',
  'neft',
  'rtgs',
  'vpa',
  'hdfc',
  'icici',
  'sbi',
  'axis',
  'kotak',
  'idfc',
  'paytm',
  'paytmqr',
  'gpay',
  'googlepay',
  'phonepe',
  'phonepeqr',
  'cred',
  'bharatpe',
  'vyapar',
  'pinelabs',
  'razorpay',
  'rzp',
  'cashfree',
  'billdesk',
  'easebuzz',
  'ccavenue',
  'payu',
  'airpay',
  'setu',
  'mswipe',
  'ltd',
  'pvt',
  'private',
  'limited',
  'india',
  'payments',
  'payment',
  'bank',
  'okicici',
  'okhdfcbank',
  'okaxis',
  'okbizaxis',
  'oksbi',
  'ybl',
  'ibl',
  'axl',
]);

function normalizeRef(ref?: string): string {
  const cleaned = (ref || '').trim().toUpperCase();
  return cleaned.length >= 6 ? cleaned : '';
}

function normalizeBankIdentity(bank?: string): string {
  const trimmed = (bank || '').trim();
  if (!trimmed || GENERIC_BANK_REGEX.test(trimmed)) return '';
  for (const [pattern, canonicalKey] of BANK_IDENTITY_RULES) {
    if (pattern.test(trimmed)) {
      return canonicalKey;
    }
  }
  return trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function normalizeAccountMask(mask?: string): string {
  if (!mask || mask.toUpperCase() === 'XXXX') return '';
  const digits = mask.replace(/[^0-9]/g, '');
  return digits.length > 4 ? digits.slice(-4) : digits;
}

export function areAccountMasksCompatible(maskA?: string, maskB?: string): boolean {
  const normA = normalizeAccountMask(maskA);
  const normB = normalizeAccountMask(maskB);
  if (!normA || !normB) return true;
  if (normA === normB) return true;
  if (normA.length === 4 && normB.length === 3 && normA === `0${normB}`) return true;
  if (normB.length === 4 && normA.length === 3 && normB === `0${normA}`) return true;
  return false;
}

export function areBanksCompatible(bankA?: string, bankB?: string): boolean {
  const normA = normalizeBankIdentity(bankA);
  const normB = normalizeBankIdentity(bankB);
  if (!normA || !normB) return true;
  return normA === normB;
}

export function extractReferenceToken(text?: string): string | null {
  if (!text) return null;
  const labeled = text.match(
    /(?:upi\s*ref(?:\s*no\.?)?|ref(?:\s*no\.?)?|rrn|utr|txn\s*(?:id|no\.?)?)\s*[:\s#-]*([a-zA-Z0-9]{6,25})/i
  );
  if (labeled?.[1]) return labeled[1].toUpperCase();

  const utrMatch = text.match(/\b(\d{12})\b/);
  return utrMatch?.[1] ? utrMatch[1].toUpperCase() : null;
}

export function normalizeMerchantTokens(merchant?: string): string[] {
  if (!merchant) return [];
  const trimmed = merchant.trim().toLowerCase();
  if (!trimmed || GENERIC_MERCHANT_REGEX.test(trimmed)) return [];

  const withoutVpaDomain = trimmed.split('@')[0];
  const tokens = withoutVpaDomain
    .split(/[^a-z0-9]+/)
    .filter(
      (token) =>
        token.length >= 2 &&
        !NOISE_TOKENS.has(token) &&
        !/^(?:\d+|q\d{4,})$/i.test(token)
    );

  return Array.from(new Set(tokens));
}

function hasConcreteMerchant(merchant?: string): boolean {
  return normalizeMerchantTokens(merchant).length > 0;
}

export function areMerchantsCompatible(a?: string, b?: string): boolean {
  const normA = (a || '').trim().toLowerCase();
  const normB = (b || '').trim().toLowerCase();

  if (!normA || !normB || GENERIC_MERCHANT_REGEX.test(normA) || GENERIC_MERCHANT_REGEX.test(normB)) {
    return true;
  }

  if (normA === normB) return true;

  const compactA = normA.split('@')[0].replace(/[^a-z0-9]/g, '');
  const compactB = normB.split('@')[0].replace(/[^a-z0-9]/g, '');
  if (
    compactA.length >= 4 &&
    compactB.length >= 4 &&
    (compactA.includes(compactB) || compactB.includes(compactA))
  ) {
    return true;
  }

  const tokensA = normalizeMerchantTokens(a);
  const tokensB = normalizeMerchantTokens(b);
  if (tokensA.length === 0 || tokensB.length === 0) {
    return true;
  }

  const tokenSetB = new Set(tokensB);
  return tokensA.some((token) => tokenSetB.has(token));
}

function hasCrossAppSignal(
  candidate: { bank?: string; accountMask?: string; referenceNumber?: string },
  existing: { bank?: string; accountMask?: string; referenceNumber?: string }
): boolean {
  const candMask = normalizeAccountMask(candidate.accountMask);
  const existMask = normalizeAccountMask(existing.accountMask);
  if (!candMask || !existMask) return true;

  const candBank = normalizeBankIdentity(candidate.bank);
  const existBank = normalizeBankIdentity(existing.bank);
  if (!candBank || !existBank || candBank !== existBank) return true;

  return Boolean(normalizeRef(candidate.referenceNumber)) !== Boolean(normalizeRef(existing.referenceNumber));
}

function evaluateCandidateMatch(
  candidate: Pick<
    DuplicateCandidateLike,
    'amount' | 'accountMask' | 'timestamp' | 'type' | 'merchant' | 'bank' | 'referenceNumber'
  >,
  existing: DuplicateCandidateLike,
  options: { windowMinutes: number; crossAppWindowMinutes: number }
): DuplicateCheckResult | null {
  if (
    existing.type !== candidate.type ||
    Math.abs(existing.amount - candidate.amount) > 0.01
  ) {
    return null;
  }

  const diffMs = Math.abs(candidate.timestamp - existing.timestamp);
  const candRef = normalizeRef(candidate.referenceNumber);
  const existRef = normalizeRef(existing.referenceNumber);

  if (candRef && existRef) {
    if (candRef !== existRef) {
      return null;
    }
    if (diffMs <= 72 * 60 * 60 * 1000) {
      return {
        isDuplicate: true,
        duplicateOfId: existing.id,
        reason: 'Duplicate reference number: ' + candidate.referenceNumber,
      };
    }
    return null;
  }

  if (
    !areAccountMasksCompatible(candidate.accountMask, existing.accountMask) ||
    !areBanksCompatible(candidate.bank, existing.bank)
  ) {
    return null;
  }

  const isCrossApp = hasCrossAppSignal(candidate, existing);
  const applicableWindowMinutes = isCrossApp
    ? options.crossAppWindowMinutes
    : options.windowMinutes;
  const bothLackConcreteMerchant =
    !hasConcreteMerchant(candidate.merchant) && !hasConcreteMerchant(existing.merchant);
  const effectiveWindowMs =
    bothLackConcreteMerchant && !isCrossApp
      ? Math.min(applicableWindowMinutes, 5) * 60 * 1000
      : applicableWindowMinutes * 60 * 1000;

  if (diffMs > effectiveWindowMs) {
    return null;
  }

  if (!areMerchantsCompatible(candidate.merchant, existing.merchant)) {
    return null;
  }

  return {
    isDuplicate: true,
    duplicateOfId: existing.id,
    reason: isCrossApp
      ? 'Matched cross-app alert for same amount and transaction within window'
      : 'Matched transaction within duplicate detection window',
  };
}

export class DuplicateDetectionEngine {
  private static refNumberMap = new Map<string, { id: string; timestamp: number }>();
  private static fingerprintMap = new Map<
    string,
    { id: string; timestamp: number; referenceNumber?: string }
  >();
  private static recentEntries: DuplicateCandidateLike[] = [];
  private static readonly MAX_RECENT_ENTRIES = 150;

  public static clearCache(): void {
    this.refNumberMap.clear();
    this.fingerprintMap.clear();
    this.recentEntries = [];
  }

  public static addToCache(tx: DuplicateCandidateLike): void {
    const normalizedRef = normalizeRef(tx.referenceNumber);
    if (normalizedRef) {
      this.refNumberMap.set(normalizedRef, {
        id: tx.id,
        timestamp: tx.timestamp,
      });
    }

    const fingerprint = this.generateFingerprint(
      tx.amount,
      tx.accountMask || 'XXXX',
      tx.type,
      tx.merchant
    );
    if (fingerprint) {
      this.fingerprintMap.set(fingerprint, {
        id: tx.id,
        timestamp: tx.timestamp,
        referenceNumber: tx.referenceNumber,
      });
    }

    this.recentEntries.push({
      id: tx.id,
      amount: tx.amount,
      accountMask: tx.accountMask || 'XXXX',
      timestamp: tx.timestamp,
      type: tx.type,
      merchant: tx.merchant,
      bank: tx.bank,
      referenceNumber: tx.referenceNumber,
    });
    if (this.recentEntries.length > this.MAX_RECENT_ENTRIES) {
      this.recentEntries.shift();
    }
  }

  public static generateFingerprint(
    amount: number,
    accountMask: string,
    type: string,
    merchant?: string
  ): string | null {
    const normalizedMerchant = merchant?.trim().toLowerCase();
    if (
      !normalizedMerchant ||
      GENERIC_MERCHANT_REGEX.test(normalizedMerchant)
    ) {
      return null;
    }

    return amount.toFixed(2) + '_' + accountMask + '_' + type + '_' + normalizedMerchant;
  }

  public static collapseDuplicates(
    transactions: readonly ParsedTransaction[],
    options: { windowMinutes?: number; crossAppWindowMinutes?: number } = {}
  ): CollapsedDuplicatesResult {
    const windowMinutes = options.windowMinutes ?? 15;
    const crossAppWindowMinutes = options.crossAppWindowMinutes ?? 15;
    const sorted = [...transactions].sort((a, b) => a.timestamp - b.timestamp);

    const primaries: ParsedTransaction[] = [];
    const duplicates: Array<{ primaryId: string; duplicate: ParsedTransaction }> = [];

    for (const tx of sorted) {
      let matchedPrimary: ParsedTransaction | null = null;
      for (let i = primaries.length - 1; i >= 0; i--) {
        const match = evaluateCandidateMatch(tx, primaries[i], {
          windowMinutes,
          crossAppWindowMinutes,
        });
        if (match?.isDuplicate) {
          matchedPrimary = primaries[i];
          break;
        }
      }

      if (matchedPrimary) {
        duplicates.push({ primaryId: matchedPrimary.id, duplicate: tx });

        if (
          (!matchedPrimary.bank || GENERIC_BANK_REGEX.test(matchedPrimary.bank)) &&
          tx.bank &&
          !GENERIC_BANK_REGEX.test(tx.bank)
        ) {
          matchedPrimary.bank = tx.bank;
        }
        if (
          !normalizeAccountMask(matchedPrimary.accountMask) &&
          normalizeAccountMask(tx.accountMask)
        ) {
          matchedPrimary.accountMask = tx.accountMask;
        }
        if (!normalizeRef(matchedPrimary.referenceNumber) && normalizeRef(tx.referenceNumber)) {
          matchedPrimary.referenceNumber = tx.referenceNumber;
        }
        if (!hasConcreteMerchant(matchedPrimary.merchant) && hasConcreteMerchant(tx.merchant)) {
          matchedPrimary.merchant = tx.merchant;
        }
      } else {
        primaries.push({ ...tx });
      }
    }

    return { primaries, duplicates };
  }

  public static async isDuplicate(
    candidate: ExtractedTransaction,
    options: { checkDatabase?: boolean; windowMinutes?: number; crossAppWindowMinutes?: number } = {}
  ): Promise<DuplicateCheckResult> {
    const {
      checkDatabase = true,
      windowMinutes = 15,
      crossAppWindowMinutes = 15,
    } = options;

    const candRef = normalizeRef(candidate.referenceNumber);
    if (candRef) {
      const cached = this.refNumberMap.get(candRef);
      if (cached) {
        const diffMs = Math.abs(candidate.timestamp - cached.timestamp);
        if (diffMs <= 72 * 60 * 60 * 1000) {
          return {
            isDuplicate: true,
            duplicateOfId: cached.id,
            reason: 'Duplicate reference number: ' + candidate.referenceNumber,
          };
        }
      }
    }

    const fingerprint = this.generateFingerprint(
      candidate.amount,
      candidate.accountMask,
      candidate.type,
      candidate.merchant
    );
    const cachedFingerprint = fingerprint
      ? this.fingerprintMap.get(fingerprint)
      : undefined;
    const cachedRef = normalizeRef(cachedFingerprint?.referenceNumber);
    const hasDistinctRefNumbers =
      Boolean(candRef) && Boolean(cachedRef) && candRef !== cachedRef;

    if (
      cachedFingerprint &&
      !hasDistinctRefNumbers &&
      Math.abs(candidate.timestamp - cachedFingerprint.timestamp) <=
        windowMinutes * 60 * 1000
    ) {
      return {
        isDuplicate: true,
        duplicateOfId: cachedFingerprint.id,
        reason: 'Matched merchant, amount, account, and direction within the duplicate window',
      };
    }

    for (let i = this.recentEntries.length - 1; i >= 0; i--) {
      const entry = this.recentEntries[i];
      const match = evaluateCandidateMatch(candidate, entry, {
        windowMinutes,
        crossAppWindowMinutes,
      });
      if (match?.isDuplicate) {
        return match;
      }
    }

    if (checkDatabase) {
      const windowMs = windowMinutes * 60 * 1000;
      const windowStart = new Date(candidate.timestamp - windowMs).toISOString();
      const windowEnd = new Date(candidate.timestamp + windowMs).toISOString();

      try {
        const dbMatches = await SmsDao.findPotentialDuplicates(
          candidate.amount,
          candidate.accountMask,
          candidate.type,
          candidate.merchant,
          windowStart,
          windowEnd,
          candidate.referenceNumber
        );

        if (dbMatches.length > 0) {
          const validDbMatch = dbMatches.find((match) => {
            const matchRef = normalizeRef(match.referenceNumber);
            return !(candRef && matchRef && candRef !== matchRef);
          });
          if (validDbMatch) {
            return {
              isDuplicate: true,
              duplicateOfId: validDbMatch.id,
              reason:
                normalizeRef(validDbMatch.referenceNumber) === candRef && candRef
                  ? 'Matched database reference number: ' + candidate.referenceNumber
                  : 'Matched database transaction within ' + windowMinutes + 'm window',
            };
          }
        }

        if (typeof SmsDao.findCrossAppDuplicates === 'function') {
          const broadWindowMs = Math.max(windowMinutes, crossAppWindowMinutes) * 60 * 1000;
          const crossStart = new Date(candidate.timestamp - broadWindowMs).toISOString();
          const crossEnd = new Date(candidate.timestamp + broadWindowMs).toISOString();
          const crossMatches = await SmsDao.findCrossAppDuplicates(
            candidate.amount,
            candidate.type,
            crossStart,
            crossEnd
          );

          for (const match of crossMatches) {
            const semanticMatch = evaluateCandidateMatch(candidate, match, {
              windowMinutes,
              crossAppWindowMinutes,
            });
            if (semanticMatch?.isDuplicate) {
              return semanticMatch;
            }
          }
        }
      } catch {
        // Database access is unavailable in isolated parser tests.
      }
    }

    return { isDuplicate: false };
  }
}
