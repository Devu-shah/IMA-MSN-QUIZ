import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Crop,
  Move,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DEFAULT_LANDSCAPE_CROP,
  DEFAULT_PORTRAIT_CROP,
  PHOTO_CROP_MAX_ZOOM,
  PHOTO_CROP_MIN_ZOOM,
  applyDragDeltaToCrop,
  computeCoverSlack,
  getPhotoCropStyle,
  normalizePhotoCrop,
  type PhotoCrop,
} from '../../../shared/photoCrop';

export interface PhotoFrameCropperProps {
  imageUrl: string;
  fallbackImageUrl?: string;
  /** Target frame ratio (width / height). Use `1` for Team portraits, `16 / 9` for Event flyers. */
  aspectRatio: number;
  aspectLabel: string;
  title?: string;
  subtitle?: string;
  /** Optional preview metadata so the admin sees the photo inside a live card crop. */
  previewTitle?: string;
  previewSubtitle?: string;
  initialCrop?: PhotoCrop | null;
  defaultCrop?: PhotoCrop;
  onApply: (crop: PhotoCrop) => void;
  onClose: () => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function PhotoFrameCropper({
  imageUrl,
  fallbackImageUrl,
  aspectRatio,
  aspectLabel,
  title = 'Adjust Photo Frame',
  subtitle = 'Drag the photo and use zoom to frame it in the exact website ratio.',
  previewTitle,
  previewSubtitle,
  initialCrop,
  defaultCrop,
  onApply,
  onClose,
}: PhotoFrameCropperProps) {
  const baseDefault =
    defaultCrop ?? (aspectRatio <= 1.1 ? DEFAULT_PORTRAIT_CROP : DEFAULT_LANDSCAPE_CROP);
  const [crop, setCrop] = useState<PhotoCrop>(
    () => normalizePhotoCrop(initialCrop) ?? { ...baseDefault }
  );
  const [activeUrl, setActiveUrl] = useState(imageUrl);
  const [loadFailed, setLoadFailed] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [isDragging, setIsDragging] = useState(false);

  const frameRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startCrop: PhotoCrop;
    frameWidth: number;
    frameHeight: number;
  } | null>(null);

  useEffect(() => {
    setActiveUrl(imageUrl);
    setLoadFailed(false);
    setNaturalSize({ width: 0, height: 0 });
  }, [imageUrl]);

  // Capture Escape before parent modal listeners so only the cropper closes.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  // Non-passive wheel handler so scrolling over the frame zooms cleanly without scrolling the modal.
  useEffect(() => {
    const frameEl = frameRef.current;
    if (!frameEl) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const step = -Math.sign(e.deltaY) * 0.08;
      if (step === 0) return;
      setCrop((prev) => ({
        ...prev,
        zoom: Math.round(clamp(prev.zoom + step, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM) * 100) / 100,
      }));
    };
    frameEl.addEventListener('wheel', onWheel, { passive: false });
    return () => frameEl.removeEventListener('wheel', onWheel);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (loadFailed || e.button !== 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: crop,
      frameWidth: rect.width,
      frameHeight: rect.height,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    setCrop(
      applyDragDeltaToCrop({
        startCrop: drag.startCrop,
        dx,
        dy,
        naturalWidth: naturalSize.width,
        naturalHeight: naturalSize.height,
        frameWidth: drag.frameWidth,
        frameHeight: drag.frameHeight,
      })
    );
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragStateRef.current = null;
    setIsDragging(false);
  };

  const handleFrameKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 5 : 1.5;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setCrop((prev) => ({ ...prev, x: Math.round(clamp(prev.x - step, 0, 100) * 10) / 10 }));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setCrop((prev) => ({ ...prev, x: Math.round(clamp(prev.x + step, 0, 100) * 10) / 10 }));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCrop((prev) => ({ ...prev, y: Math.round(clamp(prev.y - step, 0, 100) * 10) / 10 }));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCrop((prev) => ({ ...prev, y: Math.round(clamp(prev.y + step, 0, 100) * 10) / 10 }));
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      setCrop((prev) => ({
        ...prev,
        zoom: Math.round(clamp(prev.zoom + 0.1, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM) * 100) / 100,
      }));
    } else if (e.key === '-') {
      e.preventDefault();
      setCrop((prev) => ({
        ...prev,
        zoom: Math.round(clamp(prev.zoom - 0.1, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM) * 100) / 100,
      }));
    }
  };

  const cropStyle = getPhotoCropStyle(crop);
  const { slackX, slackY } = computeCoverSlack({
    naturalWidth: naturalSize.width,
    naturalHeight: naturalSize.height,
    frameWidth: 320,
    frameHeight: 320 / aspectRatio,
    zoom: crop.zoom,
  });
  const canPan = slackX > 1 || slackY > 1;
  const isSquare = aspectRatio <= 1.1;

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-[#0C1317]/80 p-3 sm:p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-cropper-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden rounded-sm border border-[#111B20]/25 bg-white shadow-2xl dark:border-[#75838A]/45 dark:bg-[#172329]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#111B20]/15 bg-[#EAECE4] px-5 py-3.5 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
          <div className="flex items-center gap-2.5">
            <Crop className="h-4 w-4 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
            <div>
              <h3
                id="photo-cropper-title"
                className="font-display text-base font-semibold text-[#111B20] dark:text-[#E8E8DE]"
              >
                {title}
              </h3>
              <p className="text-[11px] text-[#5A6870] dark:text-[#93A0A6]">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo cropper"
            className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-sm text-[#5A6870] hover:bg-white hover:text-[#111B20] dark:text-[#93A0A6] dark:hover:bg-[#172329] dark:hover:text-[#E8E8DE]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
          <div className="grid grid-cols-1 gap-6 md:grid-cols-12 md:items-start">
            {/* Interactive Crop Frame */}
            <div className="space-y-3 md:col-span-8">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#5A6870] dark:text-[#93A0A6]">
                <span className="inline-flex items-center gap-1.5">
                  <Move className="h-3.5 w-3.5 text-[#0F766E] dark:text-[#66D6CB]" aria-hidden="true" />
                  {canPan ? 'Drag to reposition · Scroll to zoom' : 'Zoom in to pan across the frame'}
                </span>
                <span className="font-mono text-[#0F766E] dark:text-[#66D6CB]">
                  Ratio {aspectLabel}
                </span>
              </div>

              <div className="flex justify-center rounded-sm border border-[#111B20]/15 bg-[#0C1317] p-3 sm:p-4">
                <div
                  ref={frameRef}
                  tabIndex={0}
                  aria-label="Photo framing canvas. Drag or use arrow keys to adjust position, scroll or use plus and minus keys to zoom."
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onKeyDown={handleFrameKeyDown}
                  style={{ aspectRatio: String(aspectRatio) }}
                  className={`relative w-full overflow-hidden rounded-sm border-2 border-[#66D6CB]/80 bg-[#111B20] shadow-inner select-none touch-none focus:outline-none focus:ring-2 focus:ring-[#B9D96B] ${
                    isSquare ? 'max-w-[340px]' : 'max-w-full'
                  } ${loadFailed ? 'cursor-default' : isDragging ? 'cursor-grabbing' : canPan ? 'cursor-grab' : 'cursor-default'}`}
                >
                  {loadFailed ? (
                    <div className="flex h-full w-full items-center justify-center p-4 text-center text-xs font-medium text-[#A6B1B6]">
                      Unable to load this photo. Verify the URL and public sharing permissions.
                    </div>
                  ) : (
                    <>
                      <img
                        src={activeUrl}
                        alt="Photo frame adjustment"
                        draggable={false}
                        referrerPolicy="no-referrer"
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (img.naturalWidth > 1 && img.naturalHeight > 1) {
                            setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                          } else if (fallbackImageUrl && activeUrl !== fallbackImageUrl) {
                            setActiveUrl(fallbackImageUrl);
                          } else {
                            setLoadFailed(true);
                          }
                        }}
                        onError={() => {
                          if (fallbackImageUrl && activeUrl !== fallbackImageUrl) {
                            setActiveUrl(fallbackImageUrl);
                          } else {
                            setLoadFailed(true);
                          }
                        }}
                        style={cropStyle}
                        className="h-full w-full object-cover pointer-events-none"
                      />

                      {/* Rule-of-thirds grid overlay for accurate portrait & flyer composition */}
                      <div
                        aria-hidden="true"
                        className={`pointer-events-none absolute inset-0 transition-opacity duration-150 ${
                          isDragging ? 'opacity-90' : 'opacity-45'
                        }`}
                      >
                        <div className="absolute inset-y-0 left-1/3 w-px bg-white/60 shadow-sm" />
                        <div className="absolute inset-y-0 left-2/3 w-px bg-white/60 shadow-sm" />
                        <div className="absolute inset-x-0 top-1/3 h-px bg-white/60 shadow-sm" />
                        <div className="absolute inset-x-0 top-2/3 h-px bg-white/60 shadow-sm" />
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Zoom Controls */}
              <div className="space-y-2 rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-3.5 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
                <div className="flex items-center justify-between text-xs font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                  <span>Zoom</span>
                  <span className="font-mono text-[#0F766E] dark:text-[#66D6CB]">
                    {crop.zoom.toFixed(2)}×
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    aria-label="Zoom out"
                    disabled={crop.zoom <= PHOTO_CROP_MIN_ZOOM}
                    onClick={() =>
                      setCrop((prev) => ({
                        ...prev,
                        zoom: Math.round(clamp(prev.zoom - 0.1, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM) * 100) / 100,
                      }))
                    }
                    className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] hover:border-[#0F766E] disabled:opacity-40 dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                  >
                    <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <input
                    type="range"
                    aria-label="Zoom level"
                    min={PHOTO_CROP_MIN_ZOOM}
                    max={PHOTO_CROP_MAX_ZOOM}
                    step={0.01}
                    value={crop.zoom}
                    onChange={(e) => {
                      const nextZoom = Number(e.target.value);
                      if (Number.isFinite(nextZoom)) {
                        setCrop((prev) => ({
                          ...prev,
                          zoom: Math.round(clamp(nextZoom, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM) * 100) / 100,
                        }));
                      }
                    }}
                    className="h-2 flex-1 cursor-pointer appearance-none rounded-sm bg-[#111B20]/20 accent-[#0F766E] dark:bg-[#75838A]/40 dark:accent-[#66D6CB]"
                  />
                  <button
                    type="button"
                    aria-label="Zoom in"
                    disabled={crop.zoom >= PHOTO_CROP_MAX_ZOOM}
                    onClick={() =>
                      setCrop((prev) => ({
                        ...prev,
                        zoom: Math.round(clamp(prev.zoom + 0.1, PHOTO_CROP_MIN_ZOOM, PHOTO_CROP_MAX_ZOOM) * 100) / 100,
                      }))
                    }
                    className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-sm border border-[#111B20]/20 bg-white text-[#111B20] hover:border-[#0F766E] disabled:opacity-40 dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                  >
                    <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {/* Quick Alignment Presets */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#111B20]/10 dark:border-[#75838A]/25">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCrop((prev) => ({ ...prev, x: 50, y: 0 }))}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2.5 text-[11px] font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                    >
                      <AlignVerticalJustifyStart className="h-3 w-3" aria-hidden="true" />
                      Top
                    </button>
                    <button
                      type="button"
                      onClick={() => setCrop((prev) => ({ ...prev, x: 50, y: 50 }))}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2.5 text-[11px] font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                    >
                      <AlignVerticalJustifyCenter className="h-3 w-3" aria-hidden="true" />
                      Center
                    </button>
                    <button
                      type="button"
                      onClick={() => setCrop((prev) => ({ ...prev, x: 50, y: 100 }))}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2.5 text-[11px] font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
                    >
                      <AlignVerticalJustifyEnd className="h-3 w-3" aria-hidden="true" />
                      Bottom
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCrop({ ...baseDefault })}
                    className="inline-flex min-h-[30px] items-center gap-1 rounded-sm border border-[#111B20]/20 bg-white px-2.5 text-[11px] font-semibold text-[#5A6870] hover:border-[#0F766E] hover:text-[#111B20] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#93A0A6] dark:hover:text-[#E8E8DE]"
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    Reset
                  </button>
                </div>
              </div>
            </div>

            {/* Live Card Preview & Metrics */}
            <div className="space-y-4 md:col-span-4">
              <div className="rounded-sm border border-[#111B20]/15 bg-[#EAECE4] p-3.5 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
                <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-[#5A6870] dark:text-[#93A0A6]">
                  Live Website Card
                </p>
                <div className="overflow-hidden rounded-sm border border-[#111B20]/15 bg-white shadow-sm dark:border-[#75838A]/30 dark:bg-[#172329]">
                  <div className="h-[3px] w-full bg-[#0F766E] dark:bg-[#66D6CB]" />
                  <div
                    style={{ aspectRatio: String(aspectRatio) }}
                    className="relative w-full overflow-hidden bg-[#EAECE4] dark:bg-[#0C1317]"
                  >
                    {!loadFailed && (
                      <img
                        src={activeUrl}
                        alt="Live card preview"
                        draggable={false}
                        referrerPolicy="no-referrer"
                        style={cropStyle}
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                  {(previewTitle || previewSubtitle) && (
                    <div className="p-3">
                      {previewTitle && (
                        <p className="truncate font-display text-sm font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                          {previewTitle}
                        </p>
                      )}
                      {previewSubtitle && (
                        <p className="truncate text-[11px] font-semibold text-[#0F766E] dark:text-[#66D6CB]">
                          {previewSubtitle}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1.5 rounded-sm border border-[#111B20]/15 bg-[#F4F5EF] p-3 text-[11px] text-[#3E4D54] dark:border-[#75838A]/30 dark:bg-[#0C1317] dark:text-[#A6B1B6]">
                <div className="flex items-center justify-between">
                  <span>Frame Ratio</span>
                  <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    {aspectLabel}
                  </span>
                </div>
                {naturalSize.width > 0 && naturalSize.height > 0 && (
                  <div className="flex items-center justify-between">
                    <span>Original Photo</span>
                    <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                      {naturalSize.width} × {naturalSize.height}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span>Focal Point</span>
                  <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    X {Math.round(crop.x)}% · Y {Math.round(crop.y)}%
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span>Zoom</span>
                  <span className="font-mono font-semibold text-[#111B20] dark:text-[#E8E8DE]">
                    {crop.zoom.toFixed(2)}×
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-[#111B20]/15 bg-[#F4F5EF] px-5 py-3.5 dark:border-[#75838A]/30 dark:bg-[#0C1317]">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[40px] items-center justify-center rounded-sm border border-[#111B20]/20 bg-white px-4 text-sm font-semibold text-[#111B20] hover:border-[#0F766E] dark:border-[#75838A]/40 dark:bg-[#172329] dark:text-[#E8E8DE]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loadFailed}
            onClick={() => {
              onApply(normalizePhotoCrop(crop) ?? { ...baseDefault });
              onClose();
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-sm bg-[#B9D96B] px-5 text-sm font-bold text-[#111B20] hover:bg-[#66D6CB] disabled:opacity-50 transition-colors"
          >
            <Crop className="h-4 w-4" aria-hidden="true" />
            Apply Frame
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
