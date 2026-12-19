import React, { useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import heroInstrumentImg from '../../assets/images/hero_neural_instrument_1797495783674.jpg';

/**
 * Signature 3D Hero Graphic for IMA MSN National Council 2026:
 * Pre-rendered studio neural/optical 3D acrylic instrument embedded inside
 * animated calibrated SVG orbital rings with desktop pointer parallax.
 */
export function SignatureHeroGraphic({ darkSurface = false }: { darkSurface?: boolean } = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const [tilt, setTilt] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion || e.pointerType !== 'mouse') return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({ x: nx * 14, y: ny * 14 });
  };

  const resetTilt = () => setTilt({ x: 0, y: 0 });

  return (
    <div
      ref={containerRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetTilt}
      className="relative mx-auto flex aspect-square w-full max-w-[460px] items-center justify-center select-none lg:max-w-[540px]"
      aria-hidden="true"
    >
      {/* Subtle architectural telemetry coordinates */}
      <div
        className={`pointer-events-none absolute -top-2 left-2 font-mono text-[11px] tracking-[0.06em] ${
          darkSurface ? 'text-[#E8E8DE]/72' : 'text-[#5A6870] dark:text-[#93A0A6]'
        }`}
      >
        Synapse · Optic Unit 01
      </div>
      <div
        className={`pointer-events-none absolute -bottom-2 right-2 font-mono text-[11px] tracking-[0.06em] ${
          darkSurface ? 'text-[#66D6CB]' : 'text-[#0F766E] dark:text-[#66D6CB]/85'
        }`}
      >
        360° calibrated stage
      </div>

      {/* Outer translucent SVG orbital ring + calibration ticks */}
      <svg
        viewBox="0 0 500 500"
        className={`pointer-events-none absolute inset-0 h-full w-full ${
          prefersReducedMotion ? '' : 'animate-orbit-slow'
        }`}
      >
        <circle
          cx="250"
          cy="250"
          r="236"
          fill="none"
          stroke="rgba(117, 131, 138, 0.25)"
          strokeWidth="1"
          strokeDasharray="3 9"
        />
        <circle
          cx="250"
          cy="250"
          r="212"
          fill="none"
          stroke="rgba(15, 118, 110, 0.35)"
          strokeWidth="1.2"
          strokeDasharray="90 36 16 36"
        />
        {/* Cardinal ticks */}
        <line x1="250" y1="6" x2="250" y2="26" stroke="#84CC16" strokeWidth="1.6" />
        <line x1="250" y1="474" x2="250" y2="494" stroke="#0F766E" strokeWidth="1.4" />
        <line x1="6" y1="250" x2="26" y2="250" stroke="#75838A" strokeWidth="1.2" />
        <line x1="474" y1="250" x2="494" y2="250" stroke="#84CC16" strokeWidth="1.6" />
      </svg>

      {/* Inner counter-rotating precision plane */}
      <svg
        viewBox="0 0 500 500"
        className={`pointer-events-none absolute inset-4 h-[calc(100%-2rem)] w-[calc(100%-2rem)] ${
          prefersReducedMotion ? '' : 'animate-orbit-reverse'
        }`}
      >
        <circle
          cx="250"
          cy="250"
          r="196"
          fill="none"
          stroke="rgba(132, 204, 22, 0.35)"
          strokeWidth="1"
          strokeDasharray="24 140"
        />
      </svg>

      {/* Pre-rendered 3D Studio Neural/Optical Acrylic Instrument inside a clean aperture */}
      <motion.div
        animate={
          prefersReducedMotion
            ? undefined
            : {
                x: tilt.x,
                y: [tilt.y - 4, tilt.y + 4, tilt.y - 4],
              }
        }
        transition={{
          x: { type: 'spring', stiffness: 120, damping: 20 },
          y: { duration: 7, repeat: Infinity, ease: 'easeInOut' },
        }}
        className="relative h-[80%] w-[80%] overflow-hidden rounded-full border border-[#111B20]/15 bg-[#111B20] shadow-xl dark:border-[#66D6CB]/25"
      >
        <img
          src={heroInstrumentImg}
          alt=""
          className="h-full w-full object-cover scale-[1.06]"
        />
      </motion.div>

      {/* Subtle vertical specimen crosshair */}
      <div
        className={`pointer-events-none absolute bottom-5 left-4 flex items-center gap-2 border px-3 py-1.5 text-xs font-semibold shadow-sm backdrop-blur-sm ${
          darkSurface
            ? 'border-white/25 bg-[#091014]/82 text-[#F4F5EF]'
            : 'border-[#111B20]/20 bg-white/95 text-[#111B20] dark:border-[#75838A]/30 dark:bg-[#111B20]/90 dark:text-[#E8E8DE]'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${
            darkSurface ? 'bg-[#B9D96B]' : 'bg-[#3F6212] dark:bg-[#B9D96B]'
          }`}
        />
        <span>Live sync ready</span>
      </div>
    </div>
  );
}
