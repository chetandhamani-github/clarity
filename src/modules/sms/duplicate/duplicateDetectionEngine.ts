import { isNotificationAction } from '@/utils/transaction-display';
import type { ExtractedTransaction, ParsedTransaction } from '@/modules/sms/types';
import { SmsDao } from '@/modules/sms/storage/smsDao';

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  needsReview?: boolean;
  duplicateOfId?: string;
  reason?: string;
}

export interface DuplicateCandidateLike {
  id: string;
  sourceApp?: string;
  isDuplicate?: boolean;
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
  return /^[A-Z0-9]{6,35}$/.test(cleaned) && /\d/.test(cleaned) ? cleaned : '';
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
  if (!trimmed || GENERIC_MERCHANT_REGEX.test(trimmed) || isNotificationAction(trimmed)) return [];

  const withoutVpaDomain = trimmed.split('@')[0];
  const tokens = withoutVpaDomain
    .split(/[^a-z0-9]+/)
    .filter(
      (token) => token.length >= 2 && !NOISE_TOKENS.has(token) && !/^(?:\d+|q\d{4,})$/i.test(token)
    );

  return Array.from(new Set(tokens));
}

function hasConcreteMerchant(merchant?: string): boolean {
  return normalizeMerchantTokens(merchant).length > 0;
}

export function areMerchantsCompatible(a?: string, b?: string): boolean {
  const normA = (a || '').trim().toLowerCase();
  const normB = (b || '').trim().toLowerCase();

  if (
    !normA ||
    !normB ||
    GENERIC_MERCHANT_REGEX.test(normA) ||
    GENERIC_MERCHANT_REGEX.test(normB)
  ) {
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

type MatchWindow = { windowMinutes: number; crossAppWindowMinutes: number };

function findMatch(
  candidate: ExtractedTransaction,
  entries: readonly DuplicateCandidateLike[],
  options: MatchWindow
): DuplicateCheckResult {
  const ref = normalizeRef(candidate.referenceNumber);
  const mask = normalizeAccountMask(candidate.accountMask);
  const merchant = normalizeMerchantTokens(candidate.merchant).join('');
  const possible: DuplicateCandidateLike[] = [];
  let uncertain = false;

  for (const entry of entries) {
    if (
      entry.isDuplicate ||
      entry.type !== candidate.type ||
      entry.amount !== candidate.amount ||
      !areBanksCompatible(candidate.bank, entry.bank) ||
      !areAccountMasksCompatible(mask, entry.accountMask)
    )
      continue;
    const age = Math.abs(entry.timestamp - candidate.timestamp);
    const otherRef = normalizeRef(entry.referenceNumber);
    if (ref && ref === otherRef) {
      if (age <= 72 * 60 * 60 * 1000) {
        return { isDuplicate: true, duplicateOfId: entry.id, reason: 'Duplicate reference number' };
      }
      continue;
    }

    const knownSources = Boolean(candidate.sourceApp && entry.sourceApp);
    const crossApp = knownSources
      ? candidate.sourceApp !== entry.sourceApp
      : !mask || !normalizeAccountMask(entry.accountMask) || !candidate.bank || !entry.bank;
    if (age > (crossApp ? options.crossAppWindowMinutes : options.windowMinutes) * 60_000) continue;

    const otherMerchant = normalizeMerchantTokens(entry.merchant).join('');
    const sameMerchant = Boolean(merchant && merchant === otherMerchant);
    const sameAccount = Boolean(mask && normalizeAccountMask(entry.accountMask));
    if (ref && otherRef) {
      // A gateway ID and a bank UTR can describe the same payment. Never collapse
      // distinct references purely because a payee and price are common.
      if (
        knownSources &&
        crossApp &&
        sameMerchant &&
        age <= 60_000 &&
        /^\d{12}$/.test(ref) !== /^\d{12}$/.test(otherRef)
      )
        uncertain = true;
      continue;
    }

    if (merchant && otherMerchant && !sameMerchant) {
      if (knownSources && crossApp && age <= 60_000 && (ref || otherRef)) uncertain = true;
      continue;
    }
    if (knownSources && crossApp && !sameAccount && !ref && !otherRef && age > 120_000) {
      if (sameMerchant) uncertain = true;
      continue;
    }
    if (!crossApp && knownSources) {
      // Separate purchases often look identical. Only accept prompt updates
      // that add a field to an otherwise identifiable alert from the same app.
      const richer =
        Boolean(ref) !== Boolean(otherRef) || Boolean(merchant) !== Boolean(otherMerchant);
      if (age > 30_000 || !richer || (!sameAccount && !sameMerchant)) continue;
    } else if (!sameMerchant) {
      const opaquePayee = Boolean(
        candidate.merchant && entry.merchant && (merchant || otherMerchant)
      );
      const complementary =
        crossApp &&
        opaquePayee &&
        (ref || otherRef || age <= 60_000) &&
        (mask || normalizeAccountMask(entry.accountMask));
      if (!complementary && !(sameAccount && age <= 60_000)) {
        if (crossApp && age <= 60_000) uncertain = true;
        continue;
      }
    }
    possible.push(entry);
  }

  if (possible.length === 1 && !uncertain) {
    return { isDuplicate: true, duplicateOfId: possible[0].id, reason: 'Matching payment details' };
  }
  return possible.length > 1 || uncertain
    ? { isDuplicate: false, needsReview: true }
    : { isDuplicate: false };
}

export class DuplicateDetectionEngine {
  private static recentEntries: DuplicateCandidateLike[] = [];

  public static clearCache(): void {
    this.recentEntries = [];
  }

  public static addToCache(tx: DuplicateCandidateLike): void {
    if (tx.isDuplicate) return;
    this.recentEntries.push({ ...tx });
    if (this.recentEntries.length > 150) this.recentEntries.shift();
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
      const match = findMatch(tx, primaries, { windowMinutes, crossAppWindowMinutes });
      const matchedPrimary = match.isDuplicate
        ? primaries.find((item) => item.id === match.duplicateOfId)
        : undefined;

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
    options: {
      checkDatabase?: boolean;
      windowMinutes?: number;
      crossAppWindowMinutes?: number;
    } = {}
  ): Promise<DuplicateCheckResult> {
    const { checkDatabase = true, windowMinutes = 15, crossAppWindowMinutes = 15 } = options;

    const windows = { windowMinutes, crossAppWindowMinutes };
    if (!checkDatabase) return findMatch(candidate, this.recentEntries, windows);

    // Persisted primaries include enrichment, dismissals and account changes.
    // Do not let a stale cache entry override them after a restart or a retry.
    const windowMs = Math.max(windowMinutes, crossAppWindowMinutes) * 60_000;
    const entries = await SmsDao.findPotentialDuplicates(
      candidate.amount,
      candidate.type,
      new Date(candidate.timestamp - windowMs).toISOString(),
      new Date(candidate.timestamp + windowMs).toISOString(),
      normalizeRef(candidate.referenceNumber) || undefined
    );
    return findMatch(candidate, entries, windows);
  }
}
