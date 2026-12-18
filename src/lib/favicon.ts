import { BRANDING_CONFIG } from '../config/branding';

const MANAGED_REL_TYPES = ['icon', 'shortcut icon', 'apple-touch-icon'] as const;

function upsertFaviconLink(rel: string, href: string, type?: string): void {
  if (typeof document === 'undefined' || !document.head) return;

  const existing = document.head.querySelector<HTMLLinkElement>(
    `link[rel="${rel}"][data-dynamic-msn-favicon="true"]`
  );
  const link = existing ?? document.createElement('link');
  link.rel = rel;
  link.href = href;
  link.setAttribute('data-dynamic-msn-favicon', 'true');
  if (type) {
    link.type = type;
  } else {
    link.removeAttribute('type');
  }

  if (!existing) {
    // Remove any non-managed icon links so the MSN logo is the sole active favicon
    const stale = document.head.querySelectorAll<HTMLLinkElement>(
      `link[rel="${rel}"]:not([data-dynamic-msn-favicon="true"])`
    );
    stale.forEach((node) => node.remove());
    document.head.appendChild(link);
  }
}

function setAllFaviconLinks(href: string, type?: string): void {
  for (const rel of MANAGED_REL_TYPES) {
    upsertFaviconLink(rel, href, type);
  }
}

function renderSquarePngFromImage(img: HTMLImageElement): string | null {
  try {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const naturalW = img.naturalWidth || size;
    const naturalH = img.naturalHeight || size;
    const scale = Math.min(size / naturalW, size / naturalH);
    const drawW = naturalW * scale;
    const drawH = naturalH * scale;
    const offsetX = (size - drawW) / 2;
    const offsetY = (size - drawH) / 2;

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

/**
 * Dynamically assigns the official IMA MSN logo (and only the MSN logo)
 * as the browser tab & touch icon using BRANDING_CONFIG, converting to a
 * crisp PNG favicon when canvas access is allowed and automatically falling
 * back to the bundled MSN emblem if an external URL fails to load.
 */
export function applyDynamicMsnFavicon(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const primaryUrl = BRANDING_CONFIG.MSN_LOGO_URL || BRANDING_CONFIG.MSN_LOGO_FALLBACK_URL;
  const fallbackUrl = BRANDING_CONFIG.MSN_LOGO_FALLBACK_URL;
  if (!primaryUrl && !fallbackUrl) return;

  // Immediately set the primary MSN logo URL so the tab icon updates without delay
  setAllFaviconLinks(primaryUrl);

  const isSameOrigin =
    primaryUrl.startsWith('/') ||
    primaryUrl.startsWith('data:') ||
    primaryUrl.startsWith(window.location.origin);

  const probe = new Image();
  if (isSameOrigin) {
    probe.crossOrigin = 'anonymous';
  }
  probe.referrerPolicy = 'no-referrer';

  probe.onload = () => {
    if (isSameOrigin) {
      const pngDataUrl = renderSquarePngFromImage(probe);
      if (pngDataUrl) {
        setAllFaviconLinks(pngDataUrl, 'image/png');
      }
    }
  };

  probe.onerror = () => {
    if (fallbackUrl && primaryUrl !== fallbackUrl) {
      setAllFaviconLinks(fallbackUrl);
      const fallbackProbe = new Image();
      fallbackProbe.crossOrigin = 'anonymous';
      fallbackProbe.onload = () => {
        const pngDataUrl = renderSquarePngFromImage(fallbackProbe);
        if (pngDataUrl) {
          setAllFaviconLinks(pngDataUrl, 'image/png');
        }
      };
      fallbackProbe.src = fallbackUrl;
    }
  };

  probe.src = primaryUrl;
}
