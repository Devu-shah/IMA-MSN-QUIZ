import React, { useEffect, useState } from 'react';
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
      className={`relative overflow-hidden bg-[#081a28] border-b border-slate-200/80 ${className}`}
    >
      {/* Expressive midnight-emerald-gold poster layer shown cleanly when no external flyer loads */}
      <div
        className={`relative flex h-full w-full flex-col justify-between p-5 text-white ${
          activeUrl && !imageReady && stage !== 'placeholder' ? 'skeleton-shimmer' : ''
        }`}
        style={{
          background:
            'radial-gradient(circle at 85% 15%, rgba(20, 184, 166, 0.36), transparent 55%), radial-gradient(circle at 15% 85%, rgba(37, 99, 235, 0.28), transparent 55%), linear-gradient(135deg, #071926 0%, #0d2a3d 100%)',
        }}
      >
        <div className="flex items-center justify-between gap-2 text-xs font-medium text-teal-200">
          <span>
            IMA MSN National Council 2026{category ? ` · ${category}` : ''}
          </span>
        </div>
        <div>
          <p className="font-display text-base font-bold text-white line-clamp-2">
            {title || 'Examination Event'}
          </p>
          <p className="mt-1 text-xs text-slate-300">
            {flyer?.originalUrl
              ? stage === 'placeholder'
                ? 'External flyer link unavailable — verify public sharing permissions.'
                : 'Loading external event flyer...'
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
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
            imageReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </div>
  );
}
