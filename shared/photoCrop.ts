// ============================================================================
// NON-DESTRUCTIVE PHOTO FRAMING & CROP UTILITIES
// Works reliably with externally hosted HTTPS and Google Drive images without
// triggering browser CORS tainted-canvas failures. Uses exact shared math so
// the interactive cropper and live website cards render identically at every size.
// ============================================================================

export interface PhotoCrop {
  /** Horizontal focal point percentage (0 = left edge, 50 = center, 100 = right edge). */
  x: number;
  /** Vertical focal point percentage (0 = top edge, 50 = center, 100 = bottom edge). */
  y: number;
  /** Zoom factor relative to cover-fitted frame (1 = fit frame, max 3). */
  zoom: number;
}

export const PHOTO_CROP_MIN_ZOOM = 1;
export const PHOTO_CROP_MAX_ZOOM = 3;

export const DEFAULT_PORTRAIT_CROP: Readonly<PhotoCrop> = Object.freeze({
  x: 50,
  y: 15,
  zoom: 1,
});

export const DEFAULT_LANDSCAPE_CROP: Readonly<PhotoCrop> = Object.freeze({
  x: 50,
  y: 50,
  zoom: 1,
});

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Validates and clamps a raw crop payload. Returns `undefined` when missing or invalid.
 */
export function normalizePhotoCrop(raw: unknown): PhotoCrop | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const candidate = raw as Record<string, unknown>;
  const x = typeof candidate.x === 'number' && Number.isFinite(candidate.x) ? candidate.x : NaN;
  const y = typeof candidate.y === 'number' && Number.isFinite(candidate.y) ? candidate.y : NaN;
  const zoom =
    typeof candidate.zoom === 'number' && Number.isFinite(candidate.zoom) ? candidate.zoom : NaN;

  if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(zoom)) {
    return undefined;
  }

  return {
    x: round1(clamp(x, 0, 100)),
    y: round1(clamp(y, 0, 100)),
    zoom: round2(clamp(zoom, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM)),
  };
}

export function arePhotoCropsEqual(a?: PhotoCrop | null, b?: PhotoCrop | null): boolean {
  const na = normalizePhotoCrop(a);
  const nb = normalizePhotoCrop(b);
  if (!na && !nb) return true;
  if (!na || !nb) return false;
  return na.x === nb.x && na.y === nb.y && na.zoom === nb.zoom;
}

/**
 * Computes CSS inline positioning styles so an `<img>` with `h-full w-full object-cover`
 * renders the exact cropped focal point and zoom inside any container matching the frame ratio.
 */
export function getPhotoCropStyle(
  crop?: PhotoCrop | null,
  fallbackPosition: string = '50% 0%'
): {
  objectPosition: string;
  transformOrigin: string;
  transform?: string;
} {
  const normalized = normalizePhotoCrop(crop);
  if (!normalized) {
    return {
      objectPosition: fallbackPosition,
      transformOrigin: fallbackPosition,
    };
  }
  const pos = `${normalized.x}% ${normalized.y}%`;
  if (normalized.zoom <= 1.001) {
    return {
      objectPosition: pos,
      transformOrigin: pos,
    };
  }
  return {
    objectPosition: pos,
    transformOrigin: pos,
    transform: `scale(${normalized.zoom})`,
  };
}

/**
 * Computes exact pannable slack (in frame pixels) when an image of natural dimensions
 * `(naturalWidth, naturalHeight)` is rendered with `object-fit: cover` and `scale(zoom)`
 * inside a frame of size `(frameWidth, frameHeight)`.
 *
 * Algebraic guarantee: with `object-position: p%` and `transform-origin: p%`,
 * dragging by `dx` pixels shifts `p` by `(-dx / slackX) * 100` so the photo stays
 * physically glued to the pointer with zero dead zones or empty gaps.
 */
export function computeCoverSlack(params: {
  naturalWidth: number;
  naturalHeight: number;
  frameWidth: number;
  frameHeight: number;
  zoom: number;
}): { slackX: number; slackY: number; coverWidth: number; coverHeight: number } {
  const { naturalWidth, naturalHeight, frameWidth, frameHeight } = params;
  const zoom = clamp(params.zoom, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM);

  if (naturalWidth <= 0 || naturalHeight <= 0 || frameWidth <= 0 || frameHeight <= 0) {
    return {
      slackX: Math.max(0, frameWidth * (zoom - 1)),
      slackY: Math.max(0, frameHeight * (zoom - 1)),
      coverWidth: frameWidth,
      coverHeight: frameHeight,
    };
  }

  const imgAspect = naturalWidth / naturalHeight;
  const frameAspect = frameWidth / frameHeight;

  const coverWidth = imgAspect > frameAspect ? frameHeight * imgAspect : frameWidth;
  const coverHeight = imgAspect > frameAspect ? frameHeight : frameWidth / imgAspect;

  return {
    slackX: Math.max(0, coverWidth * zoom - frameWidth),
    slackY: Math.max(0, coverHeight * zoom - frameHeight),
    coverWidth,
    coverHeight,
  };
}

/**
 * Computes the next crop coordinates after a pointer drag delta `(dx, dy)` in frame pixels.
 */
export function applyDragDeltaToCrop(params: {
  startCrop: PhotoCrop;
  dx: number;
  dy: number;
  naturalWidth: number;
  naturalHeight: number;
  frameWidth: number;
  frameHeight: number;
}): PhotoCrop {
  const { startCrop, dx, dy, naturalWidth, naturalHeight, frameWidth, frameHeight } = params;
  const { slackX, slackY } = computeCoverSlack({
    naturalWidth,
    naturalHeight,
    frameWidth,
    frameHeight,
    zoom: startCrop.zoom,
  });

  const nextX = slackX > 0.5 ? clamp(startCrop.x - (dx / slackX) * 100, 0, 100) : startCrop.x;
  const nextY = slackY > 0.5 ? clamp(startCrop.y - (dy / slackY) * 100, 0, 100) : startCrop.y;

  return {
    x: round1(nextX),
    y: round1(nextY),
    zoom: round2(clamp(startCrop.zoom, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM)),
  };
}
