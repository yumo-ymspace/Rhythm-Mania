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

/** Metronome tempo: one beat every 500 ms. */
export const BEAT_MS = 500;
/** Beats played before taps count, so the player can settle into the tempo. */
export const COUNT_IN_BEATS = 4;
/** Taps averaged into one measurement. */
export const REQUIRED_TAPS = 8;
/** Matches the Universal audio offset slider range in the settings registry. */
export const OFFSET_WIZARD_MIN_MS = -300;
export const OFFSET_WIZARD_MAX_MS = 300;
/** Median absolute deviation above this reads as an inconsistent run. */
export const INCONSISTENT_SPREAD_MS = 35;

/**
 * Signed distance from a tap to its nearest beat, in (-beat/2, beat/2].
 * Positive = tapped after the beat sounded, negative = before it.
 */
export function wrapTapDiffMs(elapsedMs: number, beatMs: number = BEAT_MS): number {
  const remainder = ((elapsedMs % beatMs) + beatMs) % beatMs;
  return remainder > beatMs / 2 ? remainder - beatMs : remainder;
}

export function medianMs(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export interface TapSummary {
  count: number;
  median: number;
  mean: number;
  /** Median absolute deviation from the median: a robust consistency spread. */
  spread: number;
  consistent: boolean;
}

export function summariseTaps(taps: readonly number[]): TapSummary {
  const median = medianMs(taps);
  const mean = taps.length === 0 ? 0 : taps.reduce((a, b) => a + b, 0) / taps.length;
  const spread = medianMs(taps.map((t) => Math.abs(t - median)));
  return { count: taps.length, median, mean, spread, consistent: spread <= INCONSISTENT_SPREAD_MS };
}

/**
 * Offset to write into settings. Positive audioOffsetMs delays the judgement
 * clock by that amount (see AudioEngine.getCurrentTimeMs), matching a
 * positive measured tap lag. When the game already subtracts the measured
 * output latency (compensateOutputLatency), that latency must come back out
 * here or it would be corrected twice.
 */
export function computeSuggestedOffsetMs(
  measuredMedianMs: number,
  compensateOutputLatency: boolean,
  outputLatencyMs: number,
): number {
  const raw = measuredMedianMs - (compensateOutputLatency ? Math.max(0, outputLatencyMs) : 0);
  return Math.max(OFFSET_WIZARD_MIN_MS, Math.min(OFFSET_WIZARD_MAX_MS, Math.round(raw)));
}

/** Output latency of a wizard-owned context, capped like AudioEngine's cache. */
export function contextOutputLatencyMs(ctx: AudioContext): number {
  const out = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0;
  return Math.max(0, Math.min(120, ((ctx.baseLatency ?? 0) + out) * 1000));
}
