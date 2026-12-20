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

import type { ScoreProgressionSample } from '../../types';

/** Minimum song-time gap between recorded progression samples. */
export const PROGRESSION_SAMPLE_INTERVAL_MS = 250;

/** Hard cap so a marathon chart cannot grow the persisted record without bound. */
export const MAX_PROGRESSION_SAMPLES = 4000;

function isValidSample(sample: ScoreProgressionSample): boolean {
  return (
    Number.isFinite(sample.timeMs) &&
    Number.isFinite(sample.score) &&
    Number.isFinite(sample.combo) &&
    Number.isFinite(sample.accuracy)
  );
}

/**
 * Returns the sample list with `sample` appended when it is the first sample,
 * at least one interval after the previous one, or forced. Never mutates the
 * input array; returns the same array when nothing was appended.
 */
export function appendProgressionSample(
  samples: readonly ScoreProgressionSample[],
  sample: ScoreProgressionSample,
  force = false,
): ScoreProgressionSample[] {
  if (!isValidSample(sample) || samples.length >= MAX_PROGRESSION_SAMPLES) {
    return samples as ScoreProgressionSample[];
  }
  const last = samples[samples.length - 1];
  if (!force && last && sample.timeMs - last.timeMs < PROGRESSION_SAMPLE_INTERVAL_MS) {
    return samples as ScoreProgressionSample[];
  }
  if (force && last && sample.timeMs === last.timeMs) {
    const next = samples.slice();
    next[next.length - 1] = sample;
    return next;
  }
  return [...samples, sample];
}

/** Drops every sample after `timeMs` (used when the timeline seeks backwards). */
export function truncateProgressionSamples(
  samples: readonly ScoreProgressionSample[],
  timeMs: number,
): ScoreProgressionSample[] {
  if (!Number.isFinite(timeMs)) return [];
  return samples.filter((s) => s.timeMs <= timeMs);
}

export interface ProgressionGraphPoint {
  x: number;
  y: number;
}

export interface ProgressionGraphModel {
  durationMs: number;
  maxScore: number;
  maxCombo: number;
  scorePoints: ProgressionGraphPoint[];
  comboPoints: ProgressionGraphPoint[];
}

/** Normalised (0..1 on both axes) line data for the results progression graph. */
export function buildProgressionGraphModel(
  samples: readonly ScoreProgressionSample[] | null | undefined,
): ProgressionGraphModel | null {
  if (!samples || samples.length < 2) return null;
  const finite = samples.filter(isValidSample);
  if (finite.length < 2) return null;
  const durationMs = Math.max(...finite.map((s) => s.timeMs));
  const maxScore = Math.max(...finite.map((s) => s.score));
  const maxCombo = Math.max(...finite.map((s) => s.combo));
  if (durationMs <= 0 || maxScore <= 0) return null;
  const toPoint = (value: (s: ScoreProgressionSample) => number, max: number) => (s: ScoreProgressionSample) => ({
    x: s.timeMs / durationMs,
    y: max > 0 ? Math.min(1, Math.max(0, value(s) / max)) : 0,
  });
  return {
    durationMs,
    maxScore,
    maxCombo,
    scorePoints: finite.map(toPoint((s) => s.score, maxScore)),
    comboPoints: finite.map(toPoint((s) => s.combo, maxCombo)),
  };
}
