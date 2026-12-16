// ============================================================================
// CENTRAL BRANDING CONFIGURATION
// Displays the official IMA MSN logo ONLY in the sticky top navigation bar.
// Supports direct HTTPS image URLs or Google Drive share links via
// VITE_MSN_LOGO_URL, with the verified official IMA MSN emblem bundled locally
// as a resilient fallback (and automatically used when a Google Search page
// link is supplied instead of a direct image asset URL).
// ============================================================================

import officialMsnLogoAsset from '../assets/images/msn-logo.jpg';
import { parseAndValidateFlyerUrl } from '../../shared/flyerUrl';

function resolveMsnLogoUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return officialMsnLogoAsset;
  }

  // Google Search image viewer URLs (google.com/search?...) return HTML, not an image file.
  // Use the official IMA MSN emblem asset directly in that case.
  try {
    const parsed = new URL(trimmed);
    if (
      (parsed.hostname === 'www.google.com' || parsed.hostname === 'google.com') &&
      parsed.pathname.startsWith('/search')
    ) {
      return officialMsnLogoAsset;
    }
  } catch {
    return officialMsnLogoAsset;
  }

  const normalized = parseAndValidateFlyerUrl(trimmed);
  if (normalized.isValid && normalized.displayUrl) {
    return normalized.displayUrl;
  }

  return officialMsnLogoAsset;
}

const rawEnvLogoUrl = (import.meta.env?.VITE_MSN_LOGO_URL ?? '').trim();

export const BRANDING_CONFIG = {
  organizationFull: 'Indian Medical Association — Medical Students Network',
  eventTitle: 'IMA MSN National Council 2026',
  platformTitle: 'Quiz & Examination Platform',
  shortTitle: 'IMA MSN 2026',
  /**
   * Central MSN Logo URL — displayed ONLY in the navbar.
   */
  MSN_LOGO_URL: resolveMsnLogoUrl(rawEnvLogoUrl),
  /**
   * Official IMA MSN emblem fallback if an external URL fails to load.
   */
  MSN_LOGO_FALLBACK_URL: officialMsnLogoAsset,
} as const;
