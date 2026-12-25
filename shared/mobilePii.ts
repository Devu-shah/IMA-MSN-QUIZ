// ============================================================================
// SHARED MOBILE PII TYPES, NORMALIZATION & MASKED DISPLAY HELPERS
// Strictly NO encryption/decryption logic here — all cryptographic operations
// run exclusively server-side in the Cloudflare Worker using Web Crypto API.
// ============================================================================

export const PHONE_INDEX_COLLECTION = 'phone_index';
export const MOBILE_ENCRYPTION_ALGORITHM = 'AES-256-GCM' as const;

export interface EncryptedMobilePayload {
  ciphertext: string; // Base64 AES-256-GCM ciphertext (includes 128-bit auth tag)
  iv: string; // Base64 96-bit (12-byte) cryptographically random IV
  keyVersion: number; // Positive integer key version (e.g. 1, 2, ...)
  algorithm: 'AES-256-GCM';
}

export interface MobilePiiFields {
  mobileEncrypted?: EncryptedMobilePayload;
  mobileLookupHmac?: string; // Lowercase 64-char hex HMAC-SHA256 digest
  mobileLookupVersion?: number; // Positive integer HMAC key version
  mobileLast4?: string; // Last 4 digits for masked display only
}

// Collection: "phone_index" (doc ID = HMAC-SHA256 hex digest; Worker-only)
export interface PhoneIndexRecord {
  digest: string;
  userId: string;
  lookupVersion: number;
  createdAt: number;
  updatedAt: number;
}

export interface MaskedMobileSummary {
  hasMobile: boolean;
  mobileLast4: string | null;
  maskedMobile: string;
  isEncrypted: boolean;
  keyVersion?: number;
}

const INDIAN_NATIONAL_RE = /^[6-9]\d{9}$/;
const E164_GENERAL_RE = /^\+[1-9]\d{6,14}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+=*$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const LAST4_RE = /^\d{4}$/;

/**
 * Strictly normalizes a mobile number to E.164 format.
 * - Indian numbers (10 digits starting with 6-9, with optional 0 / 91 / +91 prefix)
 *   normalize to `+91XXXXXXXXXX`.
 * - Explicit international numbers (`+<countryCode><subscriber>`) are accepted if
 *   they satisfy E.164 (8–15 digits total, non-zero country code).
 * - Rejects invalid, incomplete, placeholder (`0000000000`), or alphanumeric inputs.
 */
export function normalizeMobileToE164(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new Error('Mobile number must be a valid string.');
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Mobile number is required.');
  }
  // Allow only digits, spaces, hyphens, parentheses, and optional leading +
  if (!/^\+?[\d\s\-()]+$/.test(trimmed)) {
    throw new Error('Mobile number contains invalid characters.');
  }

  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');

  if (digits.length < 7 || digits.length > 15) {
    throw new Error('Enter a valid 10-digit Indian mobile number or E.164 international number.');
  }

  if (hasPlus) {
    if (digits.startsWith('91')) {
      const national = digits.slice(2);
      if (!INDIAN_NATIONAL_RE.test(national)) {
        throw new Error('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      }
      return `+91${national}`;
    }
    const candidate = `+${digits}`;
    if (!E164_GENERAL_RE.test(candidate)) {
      throw new Error('Enter a valid international mobile number in E.164 format.');
    }
    return candidate;
  }

  // Indian 10-digit mobile number
  if (digits.length === 10) {
    if (!INDIAN_NATIONAL_RE.test(digits)) {
      throw new Error('Enter a valid 10-digit Indian mobile number starting with 6–9.');
    }
    return `+91${digits}`;
  }

  // Leading trunk 0 + 10-digit Indian mobile number
  if (digits.length === 11 && digits.startsWith('0')) {
    const national = digits.slice(1);
    if (!INDIAN_NATIONAL_RE.test(national)) {
      throw new Error('Enter a valid 10-digit Indian mobile number starting with 6–9.');
    }
    return `+91${national}`;
  }

  // 91 country code without + prefix + 10-digit Indian mobile number
  if (digits.length === 12 && digits.startsWith('91')) {
    const national = digits.slice(2);
    if (!INDIAN_NATIONAL_RE.test(national)) {
      throw new Error('Enter a valid 10-digit Indian mobile number starting with 6–9.');
    }
    return `+91${national}`;
  }

  throw new Error('Enter a valid 10-digit Indian mobile number (or include + country code).');
}

export function extractMobileLast4(e164: string): string {
  const digits = e164.replace(/\D/g, '');
  if (digits.length < 4) {
    throw new Error('Unable to extract last 4 digits from mobile number.');
  }
  return digits.slice(-4);
}

export function isEncryptedMobilePayload(value: unknown): value is EncryptedMobilePayload {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  return (
    obj.algorithm === MOBILE_ENCRYPTION_ALGORITHM &&
    typeof obj.keyVersion === 'number' &&
    Number.isInteger(obj.keyVersion) &&
    obj.keyVersion >= 1 &&
    typeof obj.ciphertext === 'string' &&
    obj.ciphertext.length >= 20 &&
    BASE64_RE.test(obj.ciphertext) &&
    typeof obj.iv === 'string' &&
    obj.iv.length >= 16 &&
    BASE64_RE.test(obj.iv)
  );
}

export function isValidLookupDigest(value: unknown): value is string {
  return typeof value === 'string' && HEX64_RE.test(value);
}

export function maskDigitsLast4(last4: string | null | undefined): string {
  if (typeof last4 === 'string' && LAST4_RE.test(last4.trim())) {
    return `••••••${last4.trim()}`;
  }
  return 'Not provided';
}

/**
 * Formats a masked mobile string safely for UI tables and default CSV exports.
 * Never returns plaintext digits beyond the last 4.
 */
export function formatMaskedMobile(
  record:
    | {
        mobileLast4?: string | null;
        mobileNumber?: string | null;
        mobileEncrypted?: EncryptedMobilePayload | null;
      }
    | null
    | undefined
): string {
  if (!record) return 'Not provided';
  if (typeof record.mobileLast4 === 'string' && LAST4_RE.test(record.mobileLast4.trim())) {
    return `••••••${record.mobileLast4.trim()}`;
  }
  if (typeof record.mobileNumber === 'string' && record.mobileNumber.trim()) {
    const digits = record.mobileNumber.replace(/\D/g, '');
    if (digits.length >= 4 && !/^0+$/.test(digits)) {
      return `••••••${digits.slice(-4)}`;
    }
  }
  if (isEncryptedMobilePayload(record.mobileEncrypted)) {
    return '••••••';
  }
  return 'Not provided';
}

export function hasStoredMobile(
  record:
    | {
        mobileLast4?: string | null;
        mobileNumber?: string | null;
        mobileEncrypted?: EncryptedMobilePayload | null;
      }
    | null
    | undefined
): boolean {
  if (!record) return false;
  if (isEncryptedMobilePayload(record.mobileEncrypted)) return true;
  if (typeof record.mobileLast4 === 'string' && LAST4_RE.test(record.mobileLast4.trim())) {
    return true;
  }
  if (typeof record.mobileNumber === 'string' && record.mobileNumber.trim()) {
    const digits = record.mobileNumber.replace(/\D/g, '');
    return digits.length >= 7 && !/^0+$/.test(digits);
  }
  return false;
}
