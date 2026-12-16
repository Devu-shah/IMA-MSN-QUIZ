// ============================================================================
// DYNAMIC FLYER & IMAGE URL PARSER / VALIDATOR
// Supports publicly shared Google Drive links and direct external HTTPS URLs.
// Blocks unsafe schemes (javascript:, data:, http:) and loopback/private hosts.
// ============================================================================

export interface ParsedFlyerResult {
  isValid: boolean;
  sourceType: 'GOOGLE_DRIVE' | 'EXTERNAL_HTTPS' | 'NONE';
  originalUrl: string;
  displayUrl: string;
  fallbackUrl?: string;
  driveFileId?: string;
  error?: string;
  warnings: string[];
}

const PRIVATE_OR_LOCAL_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /^127\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
  /^\[::1\]$/,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /\.local$/i,
  /\.internal$/i,
];

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return true;
  return PRIVATE_OR_LOCAL_HOST_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function extractGoogleDriveFileId(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const isGoogleDriveHost =
    host === 'drive.google.com' ||
    host === 'docs.google.com' ||
    host === 'drive.usercontent.google.com' ||
    host === 'lh3.googleusercontent.com';

  if (!isGoogleDriveHost) {
    return null;
  }

  // Pattern 1: /file/d/<ID>/view or /d/<ID>
  const pathMatch = parsed.pathname.match(/\/(?:file\/d|d)\/([a-zA-Z0-9_-]{10,})/);
  if (pathMatch && pathMatch[1]) {
    return pathMatch[1];
  }

  // Pattern 2: ?id=<ID> (open?id=, uc?id=, thumbnail?id=)
  const idParam = parsed.searchParams.get('id');
  if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam)) {
    return idParam;
  }

  return null;
}

export function parseAndValidateFlyerUrl(rawInput: string): ParsedFlyerResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      isValid: true,
      sourceType: 'NONE',
      originalUrl: '',
      displayUrl: '',
      warnings: [],
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      isValid: false,
      sourceType: 'NONE',
      originalUrl: trimmed,
      displayUrl: '',
      error: 'Enter a valid full URL starting with https://',
      warnings: [],
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      isValid: false,
      sourceType: 'NONE',
      originalUrl: trimmed,
      displayUrl: '',
      error: 'Only secure HTTPS URLs are permitted for event flyers and images.',
      warnings: [],
    };
  }

  if (isBlockedHostname(parsed.hostname)) {
    return {
      isValid: false,
      sourceType: 'NONE',
      originalUrl: trimmed,
      displayUrl: '',
      error: 'Private, localhost, or internal network URLs are not allowed.',
      warnings: [],
    };
  }

  const host = parsed.hostname.toLowerCase();
  const isDriveDomain =
    host === 'drive.google.com' ||
    host === 'docs.google.com' ||
    host === 'drive.usercontent.google.com';

  if (isDriveDomain) {
    const fileId = extractGoogleDriveFileId(trimmed);
    if (!fileId) {
      return {
        isValid: false,
        sourceType: 'GOOGLE_DRIVE',
        originalUrl: trimmed,
        displayUrl: '',
        error:
          'Could not extract a Google Drive file ID from this link. Paste a standard sharing link such as https://drive.google.com/file/d/<FILE_ID>/view.',
        warnings: [],
      };
    }

    return {
      isValid: true,
      sourceType: 'GOOGLE_DRIVE',
      originalUrl: trimmed,
      driveFileId: fileId,
      // Google Drive thumbnail endpoint is the most reliable cross-origin image embed for publicly shared files,
      // with googleusercontent direct link as secondary fallback.
      displayUrl: `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600`,
      fallbackUrl: `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}`,
      warnings: [
        'Ensure the Google Drive file sharing setting is set to "Anyone with the link — Viewer".',
        'Google Drive does not guarantee direct image rendering for all file formats or rate-limited links; verify the live preview before publishing.',
      ],
    };
  }

  // External HTTPS image URL
  const warnings: string[] = [];
  const lowerPath = parsed.pathname.toLowerCase();
  const looksLikeImage = /\.(png|jpe?g|webp|gif|avif|svg)$/.test(lowerPath);
  if (!looksLikeImage) {
    warnings.push(
      'This HTTPS URL does not end with a standard image file extension (.png, .jpg, .webp). Verify that the preview renders properly.'
    );
  }

  return {
    isValid: true,
    sourceType: 'EXTERNAL_HTTPS',
    originalUrl: trimmed,
    displayUrl: parsed.toString(),
    warnings,
  };
}

export function isSafeHttpsImageUrl(rawUrl?: string | null): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  const result = parseAndValidateFlyerUrl(rawUrl);
  return result.isValid && result.sourceType !== 'NONE';
}
