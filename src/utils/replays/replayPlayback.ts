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

import type { ReplayFrame } from '../../types';

/** Step used when frame-stepping with no replay frames (autoplay): one 60 fps frame. */
export const FRAME_STEP_FALLBACK_MS = 1000 / 60;

/** Half a millisecond of slack so a step from exactly on a frame moves to the neighbour. */
const FRAME_EPSILON_MS = 0.5;

export function clampReplayTimeMs(timeMs: number, durationMs: number): number {
  const duration = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0;
  if (!Number.isFinite(timeMs)) return 0;
  return Math.min(duration, Math.max(0, timeMs));
}

/**
 * Target time for one frame-step in replay/autoplay playback.
 * With replay frames, steps land on the neighbouring frame times; without
 * them (autoplay) it steps one 60 fps frame. Always clamped to the chart.
 */
export function resolveFrameStepTargetMs(
  frames: readonly ReplayFrame[] | null | undefined,
  currentTimeMs: number,
  direction: 1 | -1,
  durationMs: number,
): number {
  const current = Number.isFinite(currentTimeMs) ? currentTimeMs : 0;
  if (frames && frames.length > 0) {
    if (direction > 0) {
      for (const frame of frames) {
        if (frame.timeMs > current + FRAME_EPSILON_MS) {
          return clampReplayTimeMs(frame.timeMs, durationMs);
        }
      }
    } else {
      for (let i = frames.length - 1; i >= 0; i--) {
        const frame = frames[i];
        if (frame && frame.timeMs < current - FRAME_EPSILON_MS) {
          return clampReplayTimeMs(frame.timeMs, durationMs);
        }
      }
    }
  }
  return clampReplayTimeMs(current + direction * FRAME_STEP_FALLBACK_MS, durationMs);
}
