/*
 * Rhythm Mania - High Performance Rhythm Game Platform
 * Copyright (C) 2026-2027 Yumo (yumo-ymspace). All rights reserved.
 *
 * This source code is licensed under the PolyForm Perimeter License 1.0.1.
 * You may modify and use this file for non-competing purposes, provided 
 * that open and explicit attribution is maintained.
 *
 * For the full license terms, see the LICENSE file in the root directory
 * from: https://github.com/yumo-ymspace/Rhythm-Mania
 */

import React from 'react';
import type { PenarBreakdown } from '../../../types';
import { formatPenar } from '../../../utils/scoring/penar';

export interface HudHitErrorTick {
  id: string;
  error: number;
  timestamp: number;
  color: string;
}

/**
 * Draws one argon dual vertical hit-error meter. This is the sole owner of
 * hit-error meter rendering: the playfield canvas never draws HUD meters.
 * Called imperatively from the gameplay fast-tier HUD flush with the live tick list
 * so React reconciliation stays off the per-frame path. Each meter canvas uses
 * its own cached 2D context; the right meter is mirrored via CSS `scale-x-[-1]`.
 *
 * Perf: the static track/segments/dot layer is pre-rendered once per canvas
 * size and blitted with drawImage; ticks are stroked without per-tick
 * save/restore.
 */
const meterCtxCache = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>();
const meterStaticCache = new Map<string, HTMLCanvasElement>();

function getMeterStaticLayer(w: number, h: number, maxMs: number): HTMLCanvasElement | null {
  const key = `${w}x${h}|${maxMs}`;
  const hit = meterStaticCache.get(key);
  if (hit) return hit;
  if (typeof document === 'undefined') return null;
  const halfH = h / 2;
  const trackH = 180;
  const trackHalfH = trackH / 2;
  const centerX = 12;
  const layer = document.createElement('canvas');
  layer.width = w;
  layer.height = h;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.beginPath();
  ctx.roundRect(centerX - 1.5, halfH - trackHalfH, 3, trackH, 1.5);
  ctx.fill();
  // Window color ranges (OD ranges in ms: Meh 136, Ok 112, Good 82, Great 49, Perfect 19.4)
  const segments: Array<[number, string, number]> = [
    [136, 'rgba(244, 63, 94, 0.25)', 3],
    [112, 'rgba(249, 115, 22, 0.35)', 3],
    [82, 'rgba(234, 179, 8, 0.45)', 3],
    [49, 'rgba(34, 197, 94, 0.60)', 3],
    [19.4, 'rgba(102, 204, 255, 0.80)', 4],
  ];
  for (const [ms, color, thickness] of segments) {
    const yOffset = Math.min(trackHalfH, (ms / maxMs) * trackHalfH);
    ctx.fillStyle = color;
    ctx.fillRect(centerX - thickness / 2, halfH - yOffset, thickness, yOffset * 2);
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(centerX, halfH, 2.5, 0, Math.PI * 2);
  ctx.fill();
  meterStaticCache.set(key, layer);
  if (meterStaticCache.size > 8) {
    const oldest = meterStaticCache.keys().next().value as string | undefined;
    if (oldest !== undefined) meterStaticCache.delete(oldest);
  }
  return layer;
}

export function drawVerticalHitErrorMeter(
  canvas: HTMLCanvasElement | null,
  ticks: HudHitErrorTick[],
  avgMs: number | null,
  maxMs: number = 150
): void {
  if (!canvas) return;
  const ctx = meterCtxCache.get(canvas) ?? canvas.getContext('2d');
  if (!ctx) return;
  meterCtxCache.set(canvas, ctx);
  const w = canvas.width;
  const h = canvas.height;
  const halfH = h / 2;
  const trackH = 180;
  const trackHalfH = trackH / 2;
  const centerX = 12;

  ctx.clearRect(0, 0, w, h);

  // Static background: blit the cached layer instead of rebuilding geometry.
  const staticLayer = getMeterStaticLayer(w, h, maxMs);
  if (staticLayer) {
    ctx.drawImage(staticLayer, 0, 0);
  } else {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.beginPath();
    ctx.roundRect(centerX - 1.5, halfH - trackHalfH, 3, trackH, 1.5);
    ctx.fill();
  }

  // Draw ticks: one lineWidth, no save/restore per tick. Ticks are
  // push-ordered and compacted by the caller, so iterate from newest back
  // and stop at the 2000ms fade horizon. Ticks sharing a color and quantized
  // alpha are stroked as one path.
  const now = Date.now();
  ctx.lineWidth = 2;
  ctx.globalAlpha = 1;
  let batchColor: string | null = null;
  let batchAlpha = -1;
  const flushBatch = () => {
    if (batchColor !== null) {
      ctx!.stroke();
      batchColor = null;
      batchAlpha = -1;
    }
  };
  for (let i = ticks.length - 1; i >= 0; i--) {
    const tick = ticks[i];
    if (!tick) continue;
    const age = now - tick.timestamp;
    if (age > 2000) break;
    const alpha = Math.max(0, 1 - age / 2000);
    // Quantize alpha so same-color, same-age ticks share one stroke.
    const qAlpha = Math.round(alpha * 16) / 16;
    const clampedError = Math.max(-maxMs, Math.min(maxMs, tick.error));
    const tickY = halfH + (clampedError / maxMs) * trackHalfH;

    // Batch by (color, quantized alpha) without a per-tick string key.
    // (comparison below is allocation-free)
    if (batchColor !== tick.color || batchAlpha !== qAlpha) {
      flushBatch();
      ctx.strokeStyle = tick.color;
      ctx.globalAlpha = qAlpha;
      ctx.beginPath();
      batchColor = tick.color;
      batchAlpha = qAlpha;
    }
    ctx.moveTo(centerX - 7, tickY);
    ctx.lineTo(centerX + 7, tickY);
  }
  flushBatch();
  ctx.globalAlpha = 1;

  // Draw running average pointer / chevron
  if (avgMs !== null) {
    const clampedAvg = Math.max(-maxMs, Math.min(maxMs, avgMs));
    const avgY = halfH + (clampedAvg / maxMs) * trackHalfH;

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(centerX - 3, avgY);
    ctx.lineTo(2, avgY - 4);
    ctx.lineTo(2, avgY + 4);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(centerX - 3, avgY);
    ctx.lineTo(centerX + 7, avgY);
    ctx.stroke();
  }
}

export interface ManiaHudProps {
  score: number;
  health: number; // 0..100
  accuracy?: number; // 0..100
  penar?: PenarBreakdown | null | undefined;
  showPenar?: boolean;
  keyCount?: number | undefined;
  keyLabels?: string[];
  playfieldWidthPercent?: number | undefined;
  isReplayMode?: boolean;
  isAutoplay?: boolean;
  progressBarRef?: React.Ref<HTMLDivElement> | undefined;
  densityCanvasRef?: React.Ref<HTMLCanvasElement> | undefined;
  densityBins?: Float32Array | undefined;
  timeLabelRef?: React.Ref<HTMLSpanElement> | undefined;
  timeLeftLabelRef?: React.Ref<HTMLSpanElement> | undefined;
  leftHitErrorCanvasRef?: React.Ref<HTMLCanvasElement>;
  rightHitErrorCanvasRef?: React.Ref<HTMLCanvasElement>;
  /** HUD layout variant: 'argon' (default) or lazer 'triangles'. */
  variant?: 'argon' | 'triangles';
  /** Current combo, shown right of the score in the triangles layout. */
  combo?: number;
  /** Imported .osk HUD sprites; missing glyphs keep text counters. */
  oskHud?: import('../playfield/hudMedia/oskHudMedia').OskHudMedia | null;
  className?: string;
}

/**
 * Triangles health display (lazer DefaultHealthDisplay): a slim
 * horizontal bar: 5px black track + pale cyan-white fill in a 45px strip.
 */
export const TrianglesHealthDisplay = React.memo(function TrianglesHealthDisplay({
  health,
}: {
  health: number;
}) {
  const clampedHealthPercent = Math.max(0, Math.min(100, health));
  const barColorClass = 'bg-[#dff2fb]'; // pale cyan-white, Triangles top HUD colour
  return (
    <div
      id="triangles-health-display"
      role="progressbar"
      aria-label={`Health: ${Math.round(clampedHealthPercent)}%`}
      aria-valuenow={Math.round(clampedHealthPercent)}
      aria-valuemin={0}
      aria-valuemax={100}
      className="h-[45px] w-full py-[20px]"
    >
      <div className="h-[5px] w-full bg-black"><div className={`h-full ${barColorClass} transition-[width] duration-150`} style={{ width: `${clampedHealthPercent}%` }} /></div>
    </div>
  );
});

/**
 * Triangles PP counter (lazer TrianglesPerformancePointsCounter):
 * the value in pale cyan-white (#dff2fb) with a small lowercase "pp".
 */
export const TrianglesPpCounter = React.memo(function TrianglesPpCounter({
  penar,
}: {
  penar?: PenarBreakdown | null | undefined;
}) {
  const valueStr = formatPenar(penar);
  return (
    <div
      id="triangles-pp-counter"
      className="font-display select-none pointer-events-none flex items-baseline gap-[3px] leading-none text-[#dff2fb]"
      aria-label={`PP: ${valueStr}`}
    >
      <span className="text-[24px] tabular-nums font-medium [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">{valueStr}</span>
      <span className="text-[12px] font-bold lowercase">pp</span>
    </div>
  );
});

/**
 * ArgonWedgePiece component
 * Single parallelogram slab behind the score digits: straight vertical left
 * edge, right edge slanted like `/` (top-right corner sits further right
 * than the bottom-right). Flat fills only — no stroke/box outline. A second
 * slab offset by (4, 5) sits behind for depth.
 */
/**
 * Triangles score counter (lazer DefaultScoreCounter): Numeric 60px,
 * fixed-width, 6 leading digits (GameplayScoreCounter RequiredDisplayDigits),
 * pale cyan-white. Every digit owns a 1ch slot and the count is always padded
 * to 6, so the centred counter and its accuracy/combo neighbours never
 * shift as the score changes.
 */
export const TrianglesScoreCounter = React.memo(function TrianglesScoreCounter({
  score,
}: {
  score: number;
}) {
  const safeScore = Math.max(0, Math.round(score));
  const digits = safeScore.toString().padStart(6, '0');
  return (
    <div
      id="triangles-score-counter"
      className="font-display select-none pointer-events-none flex items-baseline justify-center leading-none text-[60px] font-medium text-[#dff2fb] [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]"
      aria-label={`Score: ${safeScore}`}
    >
      {digits.split('').map((d, i) => (
        <span key={i} className="w-[1ch] text-center shrink-0 tabular-nums">{d}</span>
      ))}
    </div>
  );
});

export const ArgonWedgePieces = React.memo(function ArgonWedgePieces({
  width = 380,
  height = 72,
  className = '',
}: {
  width?: number;
  height?: number;
  className?: string;
}) {
  // `/` slant: top-right extends `slant` px further right than bottom-right.
  const slant = Math.min(64, Math.round(height * 0.66));
  const points = `0,0 ${width},0 ${width - slant},${height} 0,${height}`;

  return (
    <div className={`relative pointer-events-none select-none ${className}`} style={{ width, height }}>
      <svg
        width={width}
        height={height + 10}
        viewBox={`0 0 ${width} ${height + 10}`}
        className="absolute top-0 left-0 overflow-visible"
        aria-hidden="true"
      >
        <defs>
          {/* Vertical gradient: AccentColour var(--argon-accent, #66CCFF) from 0% opacity to 25% opacity */}
          <linearGradient id="argonWedgeGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--argon-accent, #66CCFF)" stopOpacity="0.0" />
            <stop offset="100%" stopColor="var(--argon-accent, #66CCFF)" stopOpacity="0.25" />
          </linearGradient>

          {/* Dark glass background gradient */}
          <linearGradient id="argonWedgeBackdrop" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#080d18" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#050810" stopOpacity="0.75" />
          </linearGradient>
        </defs>

        {/* Back slab (offset 4, 5) */}
        <g transform="translate(4, 5)">
          <polygon points={points} fill="url(#argonWedgeBackdrop)" opacity="0.6" />
          <polygon points={points} fill="url(#argonWedgeGradient)" opacity="0.6" />
        </g>

        {/* Front slab (offset 0, 0) */}
        <g transform="translate(0, 0)">
          <polygon points={points} fill="url(#argonWedgeBackdrop)" />
          <polygon points={points} fill="url(#argonWedgeGradient)" />
        </g>
      </svg>
    </div>
  );
});

/**
 * ArgonHealthDisplay component
 * The thick flat chrome rail (flat top with a smooth bent down-leg on the
 * right) IS the health bar, with a thin hairline extending left. HP depletes
 * the chrome fill from right to left over a dark empty track; below 20 the
 * fill turns red. No pill/capsule — the score digits sit plainly underneath.
 * The fill is a single flat stroke: no inner highlight or shadow strokes,
 * so no seam line shows inside the tube.
 */
export const ArgonHealthDisplay = React.memo(function ArgonHealthDisplay({
  health,
  className = '',
}: {
  health: number;
  className?: string;
}) {
  const clampedHp = Math.max(0, Math.min(100, health));
  const isCritical = clampedHp < 20;
  // Long rail with wide, soft elbows: flat top, gradual sweep into the
  // diagonal, rounded ease (no kink) into the final horizontal leg.
  const railPath = 'M 52 10 H 224 C 250 10 262 15 271 30 L 278 41 C 281 47 285 48 291 48 H 352';

  return (
    <div
      className={`relative pointer-events-none select-none ${className}`}
      style={{ width: 360, height: 56 }}
    >
      <div
        id="argon-health-display"
        role="progressbar"
        aria-valuenow={Math.round(clampedHp)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Health"
      >
        <svg
          width={400}
          height={92}
          viewBox="-20 -18 400 92"
          className="overflow-visible absolute block"
          style={{ left: -20, top: -18 }}
          aria-hidden="true"
        >
          <defs>
            {/* Near-white vertical sheen: the gradient maps over the whole
                rail bounding box, so the diagonal would sit in any dark
                middle band — keep mid stops bright so the bend never grays */}
            <linearGradient id="healthChrome" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="42%" stopColor="#f5f8fb" />
              <stop offset="55%" stopColor="#e9eef3" />
              <stop offset="70%" stopColor="#f7fafc" />
              <stop offset="100%" stopColor="#ffffff" />
            </linearGradient>
            <linearGradient id="healthChromeLow" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="30%" stopColor="#ffd9de" />
              <stop offset="46%" stopColor="#f2556f" />
              <stop offset="54%" stopColor="#c22a44" />
              <stop offset="62%" stopColor="#fda4af" />
              <stop offset="80%" stopColor="#fff1f2" />
              <stop offset="100%" stopColor="#f3b3be" />
            </linearGradient>
            <linearGradient id="healthHairline" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#7ed7fd" stopOpacity="0" />
              <stop offset="100%" stopColor="#9fd8f5" stopOpacity="0.65" />
            </linearGradient>
            {/* Ring masks: white band minus a wider-than-tube black core, so
                the outline floats with a transparent gap off the tube */}
            <mask id="railOutlineMask" maskUnits="userSpaceOnUse" x="-20" y="-18" width="400" height="92">
              <path d={railPath} fill="none" stroke="#ffffff" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" />
              <path d={railPath} fill="none" stroke="#000000" strokeWidth="17" strokeLinecap="round" strokeLinejoin="round" />
            </mask>
            <mask id="railHaloMask" maskUnits="userSpaceOnUse" x="-20" y="-18" width="400" height="92">
              <path d={railPath} fill="none" stroke="#ffffff" strokeWidth="28" strokeLinecap="round" strokeLinejoin="round" />
              <path d={railPath} fill="none" stroke="#000000" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round" />
            </mask>
          </defs>

          {/* Thin hairline extending left from the rail */}
          <rect x="2" y="8" width="52" height="2" rx="1" fill="url(#healthHairline)" />

          {/* Rounded outline floating off the tube + faint outer glow */}
          <g mask="url(#railHaloMask)">
            <rect x="-20" y="-18" width="400" height="92" fill="rgba(226,236,245,0.20)" />
          </g>
          <g mask="url(#railOutlineMask)">
            <rect x="-20" y="-18" width="400" height="92" fill="rgba(232,240,248,0.6)" />
          </g>
          <g mask="url(#railOutlineMask)">
            <rect x="0" y="0" width="360" height="56" fill="rgba(232,240,248,0.6)" />
          </g>

          {/* Dark empty track along the full rail */}
          <path
            d={railPath}
            fill="none"
            stroke="rgba(6,11,22,0.9)"
            strokeWidth="11"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={railPath}
            fill="none"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth="11.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.35"
          />

          {/* HP fill: flat chrome, depleting right-to-left (dash from path start).
              No centered highlight or offset shadow: those painted a visible
              seam line inside the tube. */}
          {clampedHp > 0 && (
            <path
              d={railPath}
              fill="none"
              pathLength={100}
              strokeDasharray={`${clampedHp} 100`}
              stroke={isCritical ? 'url(#healthChromeLow)' : 'url(#healthChrome)'}
              strokeWidth="11"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
      </div>
    </div>
  );
});

/**
 * ArgonScoreCounter component
 * Plain digits with no capsule, label, or rail: tabular digits with faint
 * wireframe leading zeros, sitting underneath the chrome-rail health bar.
 */
export const ArgonScoreCounter = React.memo(function ArgonScoreCounter({
  score,
  className = '',
}: {
  score: number;
  className?: string;
}) {
  const safeScore = Math.max(0, Math.round(score));
  const scoreStr = safeScore.toString();
  const minDigits = 6;
  const paddedZerosCount = Math.max(0, minDigits - scoreStr.length);
  const wireframeZeros = '0'.repeat(paddedZerosCount);

  // Every digit (and every wireframe placeholder) gets its own fixed-width
  // slot so Orbitron's proportional figures can't push neighbouring digits
  // around as the score counts up. Each slot is 1ch wide with a centered
  // glyph; a glyph wider than its slot overflows symmetrically without moving
  // layout, and the whole counter stays right-anchored. Index keys keep the
  // slot nodes stable across score updates instead of remounting them.
  return (
    <div
      id="argon-score-counter"
      className={`font-display font-medium tabular-nums select-none flex items-baseline justify-end leading-none tracking-[0.12em] ${className}`}
      aria-label={`Score: ${safeScore}`}
    >
      {wireframeZeros.split('').map((z, i) => (
        <span
          key={`wireframe-${i}`}
          className="opacity-25 text-white select-none w-[1ch] text-center shrink-0"
        >
          {z}
        </span>
      ))}
      {scoreStr.split('').map((d, i) => (
        <span
          key={`digit-${i}`}
          className="text-white [text-shadow:0_0_7px_rgba(255,255,255,0.35),0_1px_2px_rgba(0,0,0,0.9)] w-[1ch] text-center shrink-0"
        >
          {d}
        </span>
      ))}
    </div>
  );
});
/** True when a digit-sprite set can render numbers (has at least `0`). */
export function hasSpriteDigits(digits?: Record<string, string> | null): digits is Record<string, string> {
  return !!digits && typeof digits['0'] === 'string' && digits['0'].length > 0;
}

const SPRITE_GLYPH_KEYS: Record<string, string> = {
  '.': 'dot', '%': 'percent', x: 'x', X: 'x', ',': 'comma', '-': 'minus',
};

/**
 * Renders a number/string from imported .osk digit sprites
 * (`score-0.png` ...). Characters without a sprite fall back to text so
 * a partial skin never blanks the counter.
 */
export const SpriteDigits = React.memo(function SpriteDigits({
  digits,
  text,
  height,
  overlap = 0,
  className = '',
}: {
  digits: Record<string, string>;
  text: string;
  height: number;
  overlap?: number;
  className?: string;
}) {
  return (
    <span className={`inline-flex items-center select-none pointer-events-none ${className}`} aria-label={text}>
      {text.split('').map((ch, i) => {
        const key = SPRITE_GLYPH_KEYS[ch] ?? ch;
        const src = digits[key];
        if (src) {
          return (
            <img
              key={i}
              src={src}
              alt=""
              aria-hidden="true"
              draggable={false}
              style={{ height, width: 'auto', marginLeft: i > 0 ? overlap : 0 }}
            />
          );
        }
        return (
          <span key={i} className="font-display tabular-nums text-white" style={{ fontSize: height * 0.9, lineHeight: 1 }}>
            {ch}
          </span>
        );
      })}
    </span>
  );
});


/**
 * ArgonAccuracyCounter component
 * Same font family as the score counter (font-display/Orbitron), small
 * "ACCURACY" label stacked on top of the big number.
 * Positioned top-right ~(-20, 20), tabular digits, two decimal places with %.
 */
export const ArgonAccuracyCounter = React.memo(function ArgonAccuracyCounter({
  accuracy = 100,
  className = '',
}: {
  accuracy?: number;
  className?: string;
}) {
  const safeAcc = Math.max(0, Math.min(100, accuracy));
  const accStr = safeAcc.toFixed(2);

  return (
    <div
      id="argon-accuracy-counter"
      className={`font-display select-none pointer-events-none flex flex-col items-end leading-none ${className}`}
      aria-label={`Accuracy: ${accStr}%`}
    >
      <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-slate-300/70 select-none">
        Accuracy
      </span>
      <span className="mt-1 flex items-baseline text-white [text-shadow:0_0_7px_rgba(255,255,255,0.35),0_1px_2px_rgba(0,0,0,0.9)]">
        <span className="text-2xl sm:text-3xl md:text-4xl tabular-nums font-medium tracking-wide">
          {accStr}
        </span>
        <span className="text-base sm:text-xl md:text-2xl font-medium opacity-90 ml-0.5">%</span>
      </span>
    </div>
  );
});

/**
 * ArgonPenarCounter component
 * Same font family as the score counter (font-display/Orbitron), small
 * "PP" label stacked on top of the big number, directly under accuracy
 * (osu! lazer parity: the counter is performance points, "pp").
 */
export const ArgonPenarCounter = React.memo(function ArgonPenarCounter({
  penar,
  className = '',
}: {
  penar?: PenarBreakdown | null | undefined;
  className?: string;
}) {
  const valueStr = formatPenar(penar);

  return (
    <div
      id="argon-penar-counter"
      title="Performance Points"
      className={`font-display select-none pointer-events-none flex flex-col items-end leading-none ${className}`}
      aria-label={`PP: ${valueStr}`}
    >
      <span className="text-[10px] font-bold uppercase tracking-[0.3em] text-cyan-200/70 select-none">
        PP
      </span>
      <span className="mt-1 text-xl sm:text-2xl md:text-3xl tabular-nums font-medium tracking-wide text-white/90 [text-shadow:0_0_7px_rgba(255,255,255,0.35),0_1px_2px_rgba(0,0,0,0.9)]">
        {valueStr}
      </span>
    </div>
  );
});

/**
 * ArgonKeyCounter component
 * Displays key columns with key binding labels and press counts.
 * Uses the Triangles key display look (tall outlined pale-cyan boxes);
 * a pressed box fills pale cyan via .triangles-key-box.argon-key-active
 * in index.css, toggled by GameplayScreen on the shared argon-key ids.
 * Positioned bottom-right, above song progress bar.
 */
export const ArgonKeyCounter = React.memo(function ArgonKeyCounter({
  keyCount = 4,
  keyLabels = [],
  className = '',
}: {
  keyCount?: number | undefined;
  keyLabels?: string[];
  className?: string;
}) {
  const keys = Array.from({ length: keyCount }, (_, i) => {
    const rawLabel = keyLabels[i] || `K${i + 1}`;
    const displayLabel = rawLabel === ' ' ? 'SPC' : rawLabel.toUpperCase().slice(0, 3);
    return { id: i, label: displayLabel };
  });

  return (
    <div
      id="argon-key-counter"
      className={`flex items-end gap-1.5 pointer-events-none select-none ${className}`}
      aria-label="Key Counter"
    >
      {keys.map(k => (
        <div
          key={k.id}
          id={`argon-key-box-${k.id}`}
          className="triangles-key-box w-[40px] h-[56px] sm:w-[44px] sm:h-[60px] rounded-xs border border-[#8fd8ff]/60 bg-[#08131f]/60 flex flex-col items-center justify-between py-1.5 px-0.5 transition-all duration-75 ease-out"
        >
          <span className="font-display text-[10px] sm:text-[11px] font-bold uppercase text-[#cfeeff] select-none">
            {k.label}
          </span>
          <span
            id={`argon-key-count-${k.id}`}
            className="font-display text-[11px] font-black text-white/90 tabular-nums select-none"
          >
            0
          </span>
        </div>
      ))}
    </div>
  );
});

/**
 * ArgonDualHitErrorMeters component
 * Two vertical BarHitErrorMeters docked to the screen left/right edges.
 */
export const ArgonDualHitErrorMeters = React.memo(function ArgonDualHitErrorMeters({
  leftCanvasRef,
  rightCanvasRef,
  className = '',
}: {
  playfieldWidthPercent?: number | undefined;
  leftCanvasRef?: React.Ref<HTMLCanvasElement> | undefined;
  rightCanvasRef?: React.Ref<HTMLCanvasElement> | undefined;
  className?: string;
}) {
  return (
    <div className={`pointer-events-none select-none ${className}`}>
      {/* Left Hit Error Meter (screen left edge) */}
      <div
        id="argon-hit-error-left"
        className="absolute top-1/2 -translate-y-1/2 z-25 flex flex-col items-center gap-1"
        style={{
          left: '10px',
        }}
      >
        <span className="text-[8px] font-display font-black uppercase tracking-wider text-slate-400/80">Early</span>
        <canvas
          ref={leftCanvasRef}
          width={24}
          height={200}
          className="w-[24px] h-[200px]"
          aria-hidden="true"
        />
        <span className="text-[8px] font-display font-black uppercase tracking-wider text-slate-400/80">Late</span>
      </div>

      {/* Right Hit Error Meter (screen right edge; X-Flipped canvas only; labels stay readable) */}
      <div
        id="argon-hit-error-right"
        className="absolute top-1/2 -translate-y-1/2 z-25 flex flex-col items-center gap-1"
        style={{
          right: '10px',
        }}
      >
        <span className="text-[8px] font-display font-black uppercase tracking-wider text-slate-400/80">Early</span>
        <canvas
          ref={rightCanvasRef}
          width={24}
          height={200}
          className="w-[24px] h-[200px] scale-x-[-1]"
          aria-hidden="true"
        />
        <span className="text-[8px] font-display font-black uppercase tracking-wider text-slate-400/80">Late</span>
      </div>
    </div>
  );
});

/**
 * ArgonSongProgress component
 * Full-width (scale X 0.9) rounded pill progress bar at bottom of the screen.
 * Displays elapsed time on the left, remaining time on the right, and bright fill.
 */
export const ArgonSongProgress = React.memo(function ArgonSongProgress({
  progressBarRef,
  densityCanvasRef,
  densityBins,
  timeLabelRef,
  timeLeftLabelRef,
  className = '',
}: {
  progressBarRef?: React.Ref<HTMLDivElement> | undefined;
  densityCanvasRef?: React.Ref<HTMLCanvasElement> | undefined;
  densityBins?: Float32Array | undefined;
  timeLabelRef?: React.Ref<HTMLSpanElement> | undefined;
  timeLeftLabelRef?: React.Ref<HTMLSpanElement> | undefined;
  className?: string;
}) {
  const localCanvasRef = React.useRef<HTMLCanvasElement | null>(null);

  const setMergedCanvasRef = React.useCallback(
    (node: HTMLCanvasElement | null) => {
      localCanvasRef.current = node;
      if (typeof densityCanvasRef === 'function') {
        densityCanvasRef(node);
      } else if (densityCanvasRef && typeof densityCanvasRef === 'object') {
        (densityCanvasRef as React.MutableRefObject<HTMLCanvasElement | null>).current = node;
      }
    },
    [densityCanvasRef]
  );

  React.useEffect(() => {
    const canvas = localCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!densityBins || densityBins.length === 0) return;

    const binCount = densityBins.length;
    const binWidth = w / binCount;

    for (let i = 0; i < binCount; i++) {
      const val = densityBins[i];
      if (val === undefined || val <= 0) continue;
      const barH = Math.max(1, val * h);
      const x = i * binWidth;
      const y = h - barH;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fillRect(x, y, Math.max(1, binWidth - 0.5), barH);
    }
  }, [densityBins]);

  return (
    <div
      id="argon-song-progress"
      className={`absolute bottom-2 sm:bottom-3 left-1/2 -translate-x-1/2 w-[min(90vw,850px)] flex items-center gap-3 pointer-events-none select-none z-30 ${className}`}
    >
      {/* Current elapsed time label */}
      <span
        ref={timeLabelRef}
        className="font-display text-[11px] font-bold text-white/80 tabular-nums shrink-0 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]"
      >
        0:00
      </span>

      {/* Pill-shaped progress track with density histogram */}
      <div className="flex-1 h-[10px] sm:h-[12px] rounded-full bg-slate-950/85 border border-white/15 p-[2px] relative overflow-hidden">
        {/* Background density histogram */}
        <canvas
          ref={setMergedCanvasRef}
          width={256}
          height={16}
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
        />

        {/* Elapsed white fill */}
        <div
          ref={progressBarRef}
          className="h-full rounded-full bg-white transition-none relative z-10"
          style={{ width: '0%' }}
        />
      </div>

      {/* Remaining time label */}
      <span
        ref={timeLeftLabelRef}
        className="font-display text-[11px] font-bold text-white/80 tabular-nums shrink-0 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]"
      >
        -0:00
      </span>
    </div>
  );
});

/**
 * Triangles key counter (reference, bottom-right): tall outlined boxes
 * with the binding label on top and the press count below. A pressed box
 * fills pale cyan via .triangles-key-box.argon-key-active in index.css;
 * GameplayScreen toggles that shared class and writes the counts through
 * the argon-key-box / argon-key-count ids below.
 */
export const TrianglesKeyCounter = React.memo(function TrianglesKeyCounter({
  keyCount = 4,
  keyLabels = [],
  className = '',
}: {
  keyCount?: number | undefined;
  keyLabels?: string[];
  className?: string;
}) {
  const keys = Array.from({ length: keyCount }, (_, i) => {
    const rawLabel = keyLabels[i] || 'K' + (i + 1);
    const displayLabel = rawLabel === ' ' ? 'SPC' : rawLabel.toUpperCase().slice(0, 3);
    return { id: i, label: displayLabel };
  });
  return (
    <div id="triangles-key-counter" className={'flex items-end gap-1.5 pointer-events-none select-none ' + className} aria-label="Key Counter">
      {keys.map(k => (
        <div key={k.id} id={'argon-key-box-' + k.id} className="triangles-key-box w-[40px] h-[56px] sm:w-[44px] sm:h-[60px] rounded-xs border border-[#8fd8ff]/60 bg-[#08131f]/60 flex flex-col items-center justify-between py-1.5 px-0.5 transition-all duration-75 ease-out">
          <span className="font-display text-[10px] sm:text-[11px] font-bold uppercase text-[#cfeeff] select-none">{k.label}</span>
          <span id={'argon-key-count-' + k.id} className="font-display text-[11px] font-black text-white/90 tabular-nums select-none">0</span>
        </div>
      ))}
    </div>
  );
});

function drawTrianglesDensity(canvas: HTMLCanvasElement | null, bins: Float32Array | undefined, fill: string, strip: string): void {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const step = 7;
  const sq = 4;
  const cols = Math.max(1, Math.floor(w / step));
  const binCount = bins && bins.length > 0 ? bins.length : 0;
  ctx.fillStyle = fill;
  for (let c = 0; c < cols; c++) {
    const v = binCount > 0 && bins ? (bins[Math.min(binCount - 1, Math.floor((c / cols) * binCount))] || 0) : 0;
    const rows = 1 + Math.round(Math.max(0, Math.min(1, v)) * 3);
    for (let r = 0; r < rows; r++) {
      ctx.fillRect(c * step, h - 4 - r * (sq + 2), sq, sq);
    }
  }
  ctx.fillStyle = strip;
  ctx.fillRect(0, h - 2, w, 2);
}

/**
 * Triangles song progress (reference, screen bottom): a full-width row of
 * tiny density squares, bright cyan-white up to the playhead (a white
 * line with a pill handle) and grey after it. Elapsed time sits at the
 * left edge and remaining time at the right, just above the squares.
 * The bright layer is clipped by the progressBarRef wrapper, whose width
 * GameplayScreen drives as a percentage.
 */
export const TrianglesSongProgress = React.memo(function TrianglesSongProgress({
  progressBarRef,
  densityCanvasRef,
  densityBins,
  timeLabelRef,
  timeLeftLabelRef,
  className = '',
}: {
  progressBarRef?: React.Ref<HTMLDivElement> | undefined;
  densityCanvasRef?: React.Ref<HTMLCanvasElement> | undefined;
  densityBins?: Float32Array | undefined;
  timeLabelRef?: React.Ref<HTMLSpanElement> | undefined;
  timeLeftLabelRef?: React.Ref<HTMLSpanElement> | undefined;
  className?: string;
}) {
  const grayCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const brightCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const setMergedCanvasRef = React.useCallback(
    (node: HTMLCanvasElement | null) => {
      grayCanvasRef.current = node;
      if (typeof densityCanvasRef === 'function') {
        densityCanvasRef(node);
      } else if (densityCanvasRef && typeof densityCanvasRef === 'object') {
        (densityCanvasRef as React.MutableRefObject<HTMLCanvasElement | null>).current = node;
      }
    },
    [densityCanvasRef]
  );
  React.useEffect(() => {
    drawTrianglesDensity(grayCanvasRef.current, densityBins, 'rgba(148,163,184,0.55)', 'rgba(148,163,184,0.35)');
    drawTrianglesDensity(brightCanvasRef.current, densityBins, 'rgba(215,244,255,0.95)', 'rgba(215,244,255,0.95)');
  }, [densityBins]);
  return (
    <div id="triangles-song-progress" className={'absolute bottom-0 left-0 right-0 pointer-events-none select-none z-30 ' + className}>
      <div className="flex items-end justify-between px-2">
        <span ref={timeLabelRef} className="font-display text-[13px] font-medium tabular-nums text-[#d9f4ff] [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">0:00</span>
        <span ref={timeLeftLabelRef} className="font-display text-[13px] font-medium tabular-nums text-[#d9f4ff] [text-shadow:0_1px_3px_rgba(0,0,0,0.9)]">0:00</span>
      </div>
      <div className="relative mt-1 h-[26px] w-full">
        <canvas ref={setMergedCanvasRef} width={1024} height={32} className="triangles-density-canvas absolute inset-0 h-full w-full" aria-hidden="true" />
        <div ref={progressBarRef} className="absolute inset-y-0 left-0 overflow-hidden" style={{ width: '0%' }}>
          <canvas ref={brightCanvasRef} width={1024} height={32} className="triangles-density-canvas-bright absolute inset-y-0 left-0 h-full" style={{ width: '100vw' }} aria-hidden="true" />
          <div className="absolute right-[3px] top-0 bottom-0 w-[2px] bg-white/90" />
          <div className="absolute right-0 top-0 h-[15px] w-[7px] rounded-full bg-white" />
        </div>
      </div>
    </div>
  );
});

/**
 * ManiaHud component
 * Top-level HUD coordinator for osu!(lazer) mania Argon alignment.
 * Complete Argon layout:
 * - Health display top-left ~(50, 20) with horizontal accent line
 * - Stacked ArgonWedgePiece behind score
 * - ArgonScoreCounter sitting on wedges (origin top-right, no "Score" label)
 * - ArgonAccuracyCounter top-right ~(-20, 20)
 * - ArgonKeyCounter bottom-right above progress bar
 * - ArgonDualHitErrorMeters docked to the screen left/right edges
 * - ArgonSongProgress centered at bottom
 * (Combo renders in GameplayScreen above the judgement popup.)
 */
export const ManiaHud = React.memo(function ManiaHud({
  score,
  health,
  accuracy = 100,
  penar,
  showPenar = true,
  keyCount = 4,
  keyLabels = [],
  playfieldWidthPercent = 15,
  isReplayMode = false,
  isAutoplay = false,
  progressBarRef,
  densityCanvasRef,
  densityBins,
  timeLabelRef,
  timeLeftLabelRef,
  leftHitErrorCanvasRef,
  rightHitErrorCanvasRef,
  variant = 'argon',
  combo = 0,
  oskHud = null,
  className = '',
}: ManiaHudProps) {
  if (variant === 'triangles') {
    return (
      <div
        id="mania-hud"
        data-hud-variant="triangles"
        className={`absolute inset-0 pointer-events-none select-none z-30 overflow-hidden ${className}`}
      >
        {/* Health bar (lazer DefaultHealthDisplay): full-width, top edge */}
        <div className="absolute top-0 left-0 right-0">
          <TrianglesHealthDisplay health={health} />
        </div>

        {/* TrianglesSkin main HUD: accuracy | score+PP | combo, top-centre.
            Score sits at y=30, PP directly beneath it, key counter
            bottom-right, song progress centred at the bottom. */}
        <div className="absolute top-[30px] left-1/2 -translate-x-1/2 w-max">
          <div className="absolute top-[8px] leading-none whitespace-nowrap text-right" style={{ right: 'calc(100% + 30px)' }}>
            {oskHud && hasSpriteDigits(oskHud.scoreDigits) ? <SpriteDigits digits={oskHud.scoreDigits} text={`${Math.max(0, Math.min(100, accuracy)).toFixed(2)}%`} height={30} overlap={oskHud.scoreOverlap} /> : (
            <span className="font-display text-[30px] tabular-nums text-[#dff2fb] [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
              {Math.max(0, Math.min(100, accuracy)).toFixed(2)}
              %
            </span>)}
          </div>
          <div className="flex flex-col items-center">
            {oskHud && hasSpriteDigits(oskHud.scoreDigits) ? <SpriteDigits digits={oskHud.scoreDigits} text={String(Math.max(0, Math.round(score))).padStart(6, '0')} height={54} overlap={oskHud.scoreOverlap} /> : <TrianglesScoreCounter score={score} />}
            {showPenar && <div className="-mt-1"><TrianglesPpCounter penar={penar} /></div>}
          </div>
          <div className="absolute top-[8px] leading-none whitespace-nowrap" style={{ left: 'calc(100% + 30px)' }}>
            {oskHud && hasSpriteDigits(oskHud.comboDigits) ? <SpriteDigits digits={oskHud.comboDigits} text={`${Math.max(0, Math.round(combo))}x`} height={30} overlap={oskHud.comboOverlap} /> : (
            <span className="font-display text-[30px] tabular-nums text-[#dff2fb] [text-shadow:0_1px_2px_rgba(0,0,0,0.9)]">
              {Math.max(0, Math.round(combo))}
              x
            </span>)}
        </div>
          </div>

        {isReplayMode && (
          <div className="absolute top-[86px] left-1/2 -translate-x-1/2 flex items-center gap-2 bg-cyan-950/85 border border-cyan-400/40 text-cyan-400 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-[0.2em]">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
            <span>REPLAY</span>
          </div>
        )}

        <ArgonDualHitErrorMeters
          playfieldWidthPercent={playfieldWidthPercent}
          leftCanvasRef={leftHitErrorCanvasRef}
          rightCanvasRef={rightHitErrorCanvasRef}
        />

        <div className={`absolute right-3 sm:right-6 ${isReplayMode || isAutoplay ? 'bottom-24 sm:bottom-28' : 'bottom-[54px]'}`}>
          <TrianglesKeyCounter keyCount={keyCount} keyLabels={keyLabels} />
        </div>

        {!isReplayMode && !isAutoplay && (
          <TrianglesSongProgress
            progressBarRef={progressBarRef}
            densityCanvasRef={densityCanvasRef}
            densityBins={densityBins}
            timeLabelRef={timeLabelRef}
            timeLeftLabelRef={timeLeftLabelRef}
          />
        )}
      </div>
    );
  }

  return (
    <div
      id="mania-hud"
      className={`absolute inset-0 pointer-events-none select-none z-30 overflow-hidden ${className}`}
    >
      {/* TOP-LEFT CLUSTER: flush to the screen left edge */}
      <div className="absolute top-4 sm:top-6 left-0 flex flex-col items-start origin-top-left scale-[0.62] sm:scale-[0.88] md:scale-100">
        {/* Health bar: thick glossy chrome rail on the topmost layer */}
        <div className="relative z-50 -mb-6">
          <ArgonHealthDisplay health={health} />
        </div>

        {/* Score slab + digits */}
        <div className="relative" style={{ width: 320, height: 60 }}>
          {/* Parallelogram score slab (straight left, `/` slant right) */}
          <ArgonWedgePieces width={320} height={60} />

          {/* Score Counter: plain digits, shifted left */}
          <div
            className="absolute top-0 left-0 w-full h-full flex items-start justify-end pr-20 sm:pr-24"
            style={{
              transform: 'translateY(12px)',
            }}
          >
            {oskHud && hasSpriteDigits(oskHud.scoreDigits) ? <SpriteDigits digits={oskHud.scoreDigits} text={String(Math.max(0, Math.round(score)))} height={30} overlap={oskHud.scoreOverlap} /> : <ArgonScoreCounter score={score} className="text-[26px]" />}
          </div>
        </div>

        {/* Replay indicator if in replay spectator mode */}
        {isReplayMode && (
          <div className="mt-2 ml-12 flex items-center gap-2 bg-cyan-950/85 border border-cyan-400/40 text-cyan-400 px-3 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-[0.2em]">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
            <span>REPLAY</span>
          </div>
        )}
      </div>

      {/* TOP-RIGHT CLUSTER: Accuracy and PP */}
      <div className="absolute top-3 sm:top-5 right-4 sm:right-[30px] flex flex-col items-end gap-1 sm:gap-1.5">
        {oskHud && hasSpriteDigits(oskHud.scoreDigits) ? <SpriteDigits digits={oskHud.scoreDigits} text={`${Math.max(0, Math.min(100, accuracy)).toFixed(2)}%`} height={28} overlap={oskHud.scoreOverlap} /> : <ArgonAccuracyCounter accuracy={accuracy} />}
        {showPenar && (
          <ArgonPenarCounter penar={penar} />
        )}
      </div>

      {/* DUAL HIT-ERROR BARS (Screen left/right edges) */}
      <ArgonDualHitErrorMeters
        playfieldWidthPercent={playfieldWidthPercent}
        leftCanvasRef={leftHitErrorCanvasRef}
        rightCanvasRef={rightHitErrorCanvasRef}
      />

      {/* BOTTOM-RIGHT: Key Counter */}
      <div className={`absolute right-4 sm:right-[50px] ${isReplayMode || isAutoplay ? 'bottom-24 sm:bottom-28' : 'bottom-8 sm:bottom-12'}`}>
        <ArgonKeyCounter keyCount={keyCount} keyLabels={keyLabels} />
      </div>

      {/* BOTTOM-CENTER: Song Progress (When not in replay scrubber mode) */}
      {!isReplayMode && !isAutoplay && (
        <ArgonSongProgress
          progressBarRef={progressBarRef}
          densityCanvasRef={densityCanvasRef}
          densityBins={densityBins}
          timeLabelRef={timeLabelRef}
          timeLeftLabelRef={timeLeftLabelRef}
        />
      )}
    </div>
  );
});

export default ManiaHud;
