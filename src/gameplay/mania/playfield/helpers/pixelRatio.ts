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

/**
 * User-selectable canvas device pixel ratio for the playfield.
 * 1 = perf mode, 1.5 = balanced default, 2 = sharpest / highest GPU cost.
 */
export const ALLOWED_RENDER_PIXEL_RATIOS = [1, 1.5, 2] as const;
import type { RenderPixelRatio } from '../../../../types';
export type { RenderPixelRatio };
export const DEFAULT_RENDER_PIXEL_RATIO: RenderPixelRatio = 1.5;

export function sanitizeRenderPixelRatio(value: unknown, fallback: RenderPixelRatio = DEFAULT_RENDER_PIXEL_RATIO): RenderPixelRatio {
  const num = typeof value === 'string' ? Number(value) : (value as number);
  if (!Number.isFinite(num)) return fallback;
  for (const allowed of ALLOWED_RENDER_PIXEL_RATIOS) {
    if (Math.abs(num - allowed) < 0.001) return allowed;
  }
  return fallback;
}

/** Frame time (ms) above which the adaptive step-down engages. */
export const ADAPTIVE_PIXEL_RATIO_FRAME_BUDGET_MS = 24;

/**
 * One adaptive DPR step for low-end headroom: when the sustained
 * (EMA) frame time exceeds the budget, drop one allowed level
 * (2 -> 1.5 -> 1). Never steps up mid-song and never goes below 1,
 * so a struggling device trades sharpness for a stable frame rate
 * while the user's chosen DPR remains the ceiling.
 */
export function nextAdaptivePixelRatio(current: number, smoothedFrameTimeMs: number): RenderPixelRatio {
  const level = sanitizeRenderPixelRatio(current, DEFAULT_RENDER_PIXEL_RATIO);
  if (!Number.isFinite(smoothedFrameTimeMs) || smoothedFrameTimeMs <= ADAPTIVE_PIXEL_RATIO_FRAME_BUDGET_MS) return level;
  if (level >= 2) return 1.5;
  if (level >= 1.5) return 1;
  return 1;
}


/** Resolve the effective canvas DPR from settings. No devicePixelRatio cap: the user choice wins. */
export function getEffectivePixelRatio(settingsLike: { renderPixelRatio?: unknown } | null | undefined): number {
  if (!settingsLike) return DEFAULT_RENDER_PIXEL_RATIO;
  return sanitizeRenderPixelRatio(settingsLike.renderPixelRatio, DEFAULT_RENDER_PIXEL_RATIO);
}
