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

import { parseCssColor } from './cssColor';

/**
 * Per-frame color parsing (`parseCssColor` + `rgb()` string building) showed up
 * as a hot spot in the gameplay loop: lanes, holds, heads, tails and receptors
 * all resolved CSS colors for every quad, every rAF. This cache parses each
 * unique CSS string once and serves cheap float math afterwards.
 *
 * Bounded LRU so hostile custom palettes cannot grow it without limit.
 */
/** RGB channels normalized to the 0..1 range WebGL uniforms expect. */
export type NormalizedRgb = [number, number, number];

const MAX_CACHED_COLORS = 256;
const rgbCache = new Map<string, NormalizedRgb>();
const rgbaStringCache = new Map<string, string>();
const MAX_RGBA_STRINGS = 512;
const derivedCache = new Map<string, NormalizedRgb>();
const MAX_DERIVED_COLORS = 256;

function parseToUnitRgb(color: string): NormalizedRgb {
  const c = parseCssColor(color);
  return [c.r / 255, c.g / 255, c.b / 255];
}

/** 0..1 RGB tuple for a CSS color string. Cached after first parse. */
export function getCachedNormalizedRgb(color: string): NormalizedRgb {
  const hit = rgbCache.get(color);
  if (hit) return hit;
  const rgb = parseToUnitRgb(color);
  rgbCache.set(color, rgb);
  if (rgbCache.size > MAX_CACHED_COLORS) {
    const oldest = rgbCache.keys().next().value as string | undefined;
    if (oldest !== undefined) rgbCache.delete(oldest);
  }
  return rgb;
}

function derivedCached(
  kind: string,
  color: string,
  amount: number,
  compute: (rgb: NormalizedRgb) => NormalizedRgb,
): NormalizedRgb {
  const key = `${kind}|${color}|${amount}`;
  const hit = derivedCache.get(key);
  if (hit) return hit;
  const out = compute(getCachedNormalizedRgb(color));
  derivedCache.set(key, out);
  if (derivedCache.size > MAX_DERIVED_COLORS) {
    const oldest = derivedCache.keys().next().value as string | undefined;
    if (oldest !== undefined) derivedCache.delete(oldest);
  }
  return out;
}

/** `argonDarken(color, amount)` without string round-trips. factor = 1/(1+amount). */
export function darkenCached(color: string, amount: number): NormalizedRgb {
  // Lane derivatives depend only on (color, amount) but were allocated per
  // lane per frame; serve the stable cached tuple instead. Same math.
  return derivedCached('d', color, amount, ([r, g, b]) => {
    const f = 1 / (1 + amount);
    return [r * f, g * f, b * f];
  });
}

/** `argonLighten(color, amount)` without string round-trips. factor = 1+amount, clamped. */
export function lightenCached(color: string, amount: number): NormalizedRgb {
  return derivedCached('l', color, amount, ([r, g, b]) => {
    const f = 1 + amount;
    return [Math.min(1, r * f), Math.min(1, g * f), Math.min(1, b * f)];
  });
}

/**
 * Fast `rgba(r,g,b,a)` string builder on top of the cached parse.
 * Alpha is quantized to 3 decimals so HD fades still hit the cache.
 */
export function cachedHexToRgba(color: string | undefined, alpha: number): string {
  const src = typeof color === 'string' ? color : '#ffffff';
  const a = Math.max(0, Math.min(1, alpha));
  const key = `${src}|${a.toFixed(3)}`;
  const hit = rgbaStringCache.get(key);
  if (hit !== undefined) return hit;
  const [r, g, b] = getCachedNormalizedRgb(src);
  // parseCssColor also carries an intrinsic alpha; fold it in for parity.
  const intrinsic = parseCssColor(src).alpha;
  const out = `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${(intrinsic * a).toFixed(3)})`;
  rgbaStringCache.set(key, out);
  if (rgbaStringCache.size > MAX_RGBA_STRINGS) {
    const oldest = rgbaStringCache.keys().next().value as string | undefined;
    if (oldest !== undefined) rgbaStringCache.delete(oldest);
  }
  return out;
}

/** Test/debug helper: clear caches. */
export function clearColorCaches(): void {
  rgbCache.clear();
  rgbaStringCache.clear();
  derivedCache.clear();
}
