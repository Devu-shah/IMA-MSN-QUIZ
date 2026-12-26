import React, { useEffect, useState } from 'react';
import { getPhotoCropStyle } from '../../../shared/photoCrop';
import type { FlyerMetadata } from '../../../shared/types';

interface FlyerImageProps {
  flyer: FlyerMetadata | null | undefined;
  title: string;
  category?: string;
  className?: string;
}

export function FlyerImage({ flyer, title, category, className = 'aspect-[16/9]' }: FlyerImageProps) {
  const [stage, setStage] = useState<'primary' | 'fallback' | 'placeholder'>('primary');
  const [imageReady, setImageReady] = useState(false);

  useEffect(() => {
    setImageReady(false);
    if (!flyer || !flyer.displayUrl) {
      setStage('placeholder');
    } else {
      setStage('primary');
    }
  }, [flyer?.displayUrl, flyer?.fallbackUrl]);

  const activeUrl =
    stage === 'primary'
      ? flyer?.displayUrl
      : stage === 'fallback'
        ? flyer?.fallbackUrl
        : undefined;

  const advanceFallback = () => {
    setImageReady(false);
    if (stage === 'primary' && flyer?.fallbackUrl) {
      setStage('fallback');
    } else {
      setStage('placeholder');
    }
  };

  return (
    <div
      className={`relative overflow-hidden bg-[#EAECE4] border-b border-[#111B20]/15 dark:bg-[#0E161A] dark:border-[#75838A]/25 ${className}`}
    >
      <div
        className={`relative flex h-full w-full flex-col justify-between p-5 text-[#111B20] dark:text-[#E8E8DE] arena-grid-bg ${
          activeUrl && !imageReady && stage !== 'placeholder' ? 'skeleton-shimmer' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#0F766E] dark:text-[#66D6CB]">
          <span>
            IMA MSN 2026{category ? ` · ${category}` : ''}
          </span>
          <span className="font-mono text-[11px] text-[#5A6870] dark:text-[#93A0A6]">Exam</span>
        </div>
        <div>
          <p className="font-display text-xl font-semibold leading-snug text-[#111B20] dark:text-[#E8E8DE] line-clamp-2">
            {title || 'Examination Event'}
          </p>
          <p className="mt-1.5 text-xs text-[#5A6870] dark:text-[#93A0A6]">
            {flyer?.originalUrl
              ? stage === 'placeholder'
                ? 'External flyer link unavailable — verify sharing permissions.'
                : 'Loading event flyer...'
              : 'Official National Council Quiz Event'}
          </p>
        </div>
      </div>

      {activeUrl && stage !== 'placeholder' && (
        <img
          src={activeUrl}
          alt={`Event flyer for ${title}`}
          referrerPolicy="no-referrer"
          onLoad={(e) => {
            const img = e.currentTarget;
            if (img.naturalWidth > 1 && img.naturalHeight > 1) {
              setImageReady(true);
            } else {
              advanceFallback();
            }
          }}
          onError={advanceFallback}
          style={getPhotoCropStyle(flyer?.crop, '50% 50%')}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
            imageReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
}
