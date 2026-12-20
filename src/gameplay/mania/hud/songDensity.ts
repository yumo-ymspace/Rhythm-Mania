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

import type { HitObject } from '../../../types';

export const DENSITY_BIN_COUNT = 64;

/**
 * Computes a rate-invariant 64-bin density histogram in map-time domain (TASK-V-052).
 * - Each hit object contributes 1 count at its head time (`obj.time`).
 * - Bin index: Math.floor((obj.time / audioDurationMs) * 64), clamped to 0..63.
 * - Normalized so peak bin value equals 1.0 (empty map returns all zeros).
 * - audioDurationMs: map audio duration in ms (unrated). If missing or <= 0, max(note time/endTime) is used.
 */
export function computeSongDensityBins(
  notes: readonly HitObject[] | undefined,
  audioDurationMs?: number,
): Float32Array {
  const bins = new Float32Array(DENSITY_BIN_COUNT);
  if (!notes || notes.length === 0) {
    return bins;
  }

  let effectiveDuration = audioDurationMs && audioDurationMs > 0 ? audioDurationMs : 0;
  if (effectiveDuration <= 0) {
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (!n) continue;
      const endTime = n.endTime !== undefined && n.endTime > n.time ? n.endTime : n.time;
      if (endTime > effectiveDuration) {
        effectiveDuration = endTime;
      }
    }
  }

  if (effectiveDuration <= 0) {
    return bins;
  }

  let maxCount = 0;
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i];
    if (!note) continue;
    const t = Math.max(0, note.time);
    const binIdx = Math.min(DENSITY_BIN_COUNT - 1, Math.max(0, Math.floor((t / effectiveDuration) * DENSITY_BIN_COUNT)));
    const binValue = (bins[binIdx] ?? 0) + 1;
    bins[binIdx] = binValue;
    if (binValue > maxCount) {
      maxCount = binValue;
    }
  }

  if (maxCount > 0) {
    for (let b = 0; b < DENSITY_BIN_COUNT; b++) {
      bins[b] = (bins[b] ?? 0) / maxCount;
    }
  }

  return bins;
}
