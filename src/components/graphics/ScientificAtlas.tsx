import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

/**
 * 1. Scientific Atlas — Synaptic Neural Network Line Illustration
 * Adaptive ink & slate linework with muted electric teal & acid lime nodes.
 */
export function NeuralAtlasIllustration({ className = '' }: { className?: string }) {
  const reduced = useReducedMotion();
  return (
    <svg
      viewBox="0 0 420 320"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      {/* Topographic contour rings */}
      <ellipse cx="210" cy="160" rx="178" ry="122" stroke="var(--text-muted)" strokeOpacity="0.26" strokeWidth="0.8" strokeDasharray="3 6" />
      <ellipse cx="210" cy="160" rx="140" ry="96" stroke="var(--text-muted)" strokeOpacity="0.32" strokeWidth="0.8" />
      <ellipse cx="210" cy="160" rx="94" ry="64" stroke="var(--accent-teal)" strokeOpacity="0.32" strokeWidth="0.9" strokeDasharray="8 6" />

      {/* Engraving hemisphere outline */}
      <motion.path
        d="M115 170 C102 122, 134 74, 185 68 C215 64, 240 76, 255 92 C282 78, 318 96, 322 138 C326 178, 294 218, 252 224 C236 244, 198 252, 168 238 C134 236, 118 202, 115 170 Z"
        stroke="var(--text-primary)"
        strokeOpacity="0.65"
        strokeWidth="1.25"
        initial={reduced ? undefined : { pathLength: 0, opacity: 0.2 }}
        whileInView={reduced ? undefined : { pathLength: 1, opacity: 1 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 1.4, ease: [0.16, 1, 0.3, 1] }}
      />

      {/* Synaptic pathway vectors */}
      <motion.path
        d="M138 158 L178 124 L222 136 L264 114 L296 146 M178 124 L194 176 L248 188 L296 146 M194 176 L152 204 M222 136 L248 188"
        stroke="var(--accent-teal)"
        strokeWidth="1.35"
        strokeLinecap="round"
        initial={reduced ? undefined : { pathLength: 0 }}
        whileInView={reduced ? undefined : { pathLength: 1 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 1.2, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
      />

      {/* Calibration ticks & crosshairs */}
      <line x1="210" y1="20" x2="210" y2="300" stroke="var(--text-muted)" strokeOpacity="0.24" strokeWidth="0.75" />
      <line x1="24" y1="160" x2="396" y2="160" stroke="var(--text-muted)" strokeOpacity="0.24" strokeWidth="0.75" />

      {/* Synaptic nodes */}
      {[
        { cx: 138, cy: 158, r: 3.5, fill: 'var(--text-primary)' },
        { cx: 178, cy: 124, r: 4.5, fill: 'var(--accent-teal)' },
        { cx: 222, cy: 136, r: 5, fill: '#B9D96B' },
        { cx: 264, cy: 114, r: 3.5, fill: 'var(--text-primary)' },
        { cx: 296, cy: 146, r: 4, fill: 'var(--accent-teal)' },
        { cx: 194, cy: 176, r: 4, fill: 'var(--text-primary)' },
        { cx: 248, cy: 188, r: 4.5, fill: '#B9D96B' },
        { cx: 152, cy: 204, r: 3, fill: 'var(--text-muted)' },
      ].map((n, i) => (
        <circle key={i} cx={n.cx} cy={n.cy} r={n.r} fill={n.fill} />
      ))}

      <text x="26" y="34" fill="var(--text-muted)" fontSize="9" fontFamily="JetBrains Mono, monospace" letterSpacing="2">
        FIG. 01 — CORTICAL SYNAPSE ATLAS
      </text>
      <text x="282" y="294" fill="var(--accent-teal)" fontSize="9" fontFamily="JetBrains Mono, monospace" letterSpacing="1.6">
        SCALE 1:2500
      </text>
    </svg>
  );
}

/**
 * 2. Scientific Atlas — Anatomical Cardiac Schematic
 */
export function HeartAtlasIllustration({
  className = '',
  tone = 'ivory',
}: {
  className?: string;
  tone?: 'ivory' | 'dark';
}) {
  const reduced = useReducedMotion();
  const primaryStroke = tone === 'ivory' ? '#111B20' : 'var(--text-primary)';
  const secondaryStroke = tone === 'ivory' ? '#5A6870' : 'var(--accent-teal)';

  return (
    <svg viewBox="0 0 360 320" fill="none" aria-hidden="true" className={className}>
      <rect x="20" y="20" width="320" height="280" stroke={secondaryStroke} strokeOpacity="0.25" strokeWidth="0.8" />
      <line x1="20" y1="160" x2="340" y2="160" stroke={secondaryStroke} strokeOpacity="0.18" strokeWidth="0.8" strokeDasharray="4 4" />
      <line x1="180" y1="20" x2="180" y2="300" stroke={secondaryStroke} strokeOpacity="0.18" strokeWidth="0.8" strokeDasharray="4 4" />

      {/* Aortic arch + myocardial contour */}
      <motion.path
        d="M168 62 C168 42, 206 42, 208 66 L208 104 C246 112, 266 150, 250 194 C236 232, 198 258, 174 268 C136 244, 108 202, 114 156 C118 122, 140 104, 168 102 Z"
        stroke={primaryStroke}
        strokeOpacity="0.72"
        strokeWidth="1.4"
        initial={reduced ? undefined : { pathLength: 0 }}
        whileInView={reduced ? undefined : { pathLength: 1 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 1.35, ease: [0.16, 1, 0.3, 1] }}
      />
      {/* Coronary bifurcation */}
      <motion.path
        d="M178 124 C178 156, 186 196, 172 246 M182 152 C202 164, 218 176, 228 198 M176 168 C154 176, 138 192, 132 210"
        stroke="#0F766E"
        strokeWidth="1.4"
        strokeLinecap="round"
        initial={reduced ? undefined : { pathLength: 0 }}
        whileInView={reduced ? undefined : { pathLength: 1 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 1.1, delay: 0.25, ease: [0.16, 1, 0.3, 1] }}
      />
      <circle cx="178" cy="124" r="4" fill="#B9D96B" />
      <circle cx="228" cy="198" r="3" fill="#0F766E" />
      <text x="30" y="38" fill="#5A6870" fontSize="9" fontFamily="JetBrains Mono, monospace" letterSpacing="1.8">
        FIG. 02 — VASCULAR MORPHOLOGY
      </text>
    </svg>
  );
}

/**
 * 3. Scientific Atlas — Molecular & Cellular Lattice Pattern
 */
export function MolecularAtlasIllustration({ className = '' }: { className?: string }) {
  const reduced = useReducedMotion();
  return (
    <svg viewBox="0 0 360 280" fill="none" aria-hidden="true" className={className}>
      <motion.polygon
        points="180,46 232,76 232,136 180,166 128,136 128,76"
        stroke="var(--text-primary)"
        strokeOpacity="0.6"
        strokeWidth="1.2"
        initial={reduced ? undefined : { pathLength: 0 }}
        whileInView={reduced ? undefined : { pathLength: 1 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
      />
      <motion.polygon
        points="232,136 284,166 284,226 232,256 180,226 180,166"
        stroke="var(--accent-teal)"
        strokeOpacity="0.7"
        strokeWidth="1.2"
        initial={reduced ? undefined : { pathLength: 0 }}
        whileInView={reduced ? undefined : { pathLength: 1 }}
        viewport={{ once: true, amount: 0.25 }}
        transition={{ duration: 1.2, delay: 0.15, ease: [0.16, 1, 0.3, 1] }}
      />
      <polygon
        points="128,136 180,166 180,226 128,256 76,226 76,166"
        stroke="var(--text-muted)"
        strokeOpacity="0.4"
        strokeWidth="1"
        strokeDasharray="4 4"
      />
      <circle cx="180" cy="46" r="4" fill="#B9D96B" />
      <circle cx="232" cy="136" r="4.5" fill="var(--accent-teal)" />
      <circle cx="180" cy="166" r="4" fill="var(--text-primary)" />
      <text x="20" y="26" fill="var(--text-muted)" fontSize="9" fontFamily="JetBrains Mono, monospace" letterSpacing="1.8">
        FIG. 03 — BIOCHEMICAL LATTICE
      </text>
    </svg>
  );
}

/**
 * 4. Championship Sculptural Trophy & Podium Emblem
 * Adaptive light/dark architectural geometry.
 */
export function ChampionshipPodiumEmblem({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 220" fill="none" aria-hidden="true" className={className}>
      {/* Precision podium monoliths */}
      <rect x="44" y="136" width="52" height="58" stroke="var(--accent-teal)" strokeOpacity="0.65" strokeWidth="1.2" fill="var(--bg-surface)" />
      <rect x="114" y="96" width="52" height="98" stroke="#84CC16" strokeWidth="1.5" fill="var(--bg-canvas)" />
      <rect x="184" y="152" width="52" height="42" stroke="var(--text-muted)" strokeOpacity="0.7" strokeWidth="1.2" fill="var(--bg-surface)" />

      {/* Rank numerals */}
      <text x="140" y="128" textAnchor="middle" fill="#65A30D" fontSize="22" fontWeight="700" fontFamily="Barlow Condensed, sans-serif">
        01
      </text>
      <text x="70" y="164" textAnchor="middle" fill="var(--accent-teal)" fontSize="18" fontWeight="700" fontFamily="Barlow Condensed, sans-serif">
        02
      </text>
      <text x="210" y="178" textAnchor="middle" fill="var(--text-muted)" fontSize="16" fontWeight="700" fontFamily="Barlow Condensed, sans-serif">
        03
      </text>

      {/* Abstract sculptural crest above 01 */}
      <polygon points="140,26 158,54 140,82 122,54" stroke="var(--text-primary)" strokeWidth="1.4" fill="rgba(185,217,107,0.2)" />
      <circle cx="140" cy="54" r="24" stroke="var(--accent-teal)" strokeOpacity="0.4" strokeWidth="1" strokeDasharray="3 4" />
      <line x1="20" y1="194" x2="260" y2="194" stroke="var(--text-muted)" strokeOpacity="0.45" strokeWidth="1" />
    </svg>
  );
}
