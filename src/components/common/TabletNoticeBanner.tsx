import React, { useEffect, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export function useIsTabletSuspected(): boolean {
  const [suspected, setSuspected] = useState(false);

  useEffect(() => {
    const check = () => {
      const w = window.innerWidth;
      const coarse =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      const isTabletUa = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(navigator.userAgent);
      setSuspected(isTabletUa || (coarse && w >= 768 && w <= 1180));
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  return suspected;
}

export function TabletNoticeBanner({ alwaysShowAdvisory = false }: { alwaysShowAdvisory?: boolean }) {
  const isTablet = useIsTabletSuspected();
  const [dismissed, setDismissed] = useState(false);

  if (dismissed || (!isTablet && !alwaysShowAdvisory)) {
    return null;
  }

  return (
    <div
      role="note"
      className="flex items-start justify-between gap-3 rounded-sm border border-amber-400/35 bg-[#172329] px-4 py-3 text-xs text-amber-200"
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="font-semibold text-[#E8E8DE]">
            {isTablet
              ? 'Tablet device detected — not certified for examinations'
              : 'Device compatibility policy'}
          </p>
          <p className="leading-relaxed text-[#E8E8DE]/75">
            Examinations are intended for supported mobile phones and desktop browsers. Tablets are
            not certified in this phase because split-screen and floating multitasking windows can
            trigger integrity interruptions.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setDismissed(true)}
        aria-label="Close device notice"
        className="shrink-0 rounded-sm p-1.5 text-[#E8E8DE]/70 hover:bg-white/10 hover:text-[#E8E8DE] transition-colors"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
