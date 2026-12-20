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
 * osu!(lazer) AccuracyCircle reveal timeline (ppy/osu, MIT): the graded ring
 * reveals from 150ms over 800ms, the accuracy fill starts at 450ms and
 * trickles clockwise from the top over 3000ms with OutPow10 easing, and the
 * rank letter only appears halfway through the fill (450 + 1500ms). The total
 * score and accuracy readouts roll up with the same fill.
 */
export const FILL_DELAY_MS = 450;
export const FILL_DURATION_MS = 3000;
export const RANK_TEXT_AT_MS = FILL_DELAY_MS + FILL_DURATION_MS / 2;
export const RING_REVEAL_DELAY_MS = 150;
export const RING_REVEAL_DURATION_MS = 800;

export function easeOutPow10(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  return 1 - Math.pow(1 - c, 10);
}

export interface ScoreReveal {
  displayAccuracy: number;
  displayScore: number;
  gradeShown: boolean;
  ringReveal: number;
}

export function scoreRevealAt(elapsedMs: number, accuracy: number, score: number): ScoreReveal {
  if (elapsedMs >= FILL_DELAY_MS + FILL_DURATION_MS) {
    return { displayAccuracy: accuracy, displayScore: score, gradeShown: true, ringReveal: 1 };
  }
  const fill = easeOutPow10((elapsedMs - FILL_DELAY_MS) / FILL_DURATION_MS);
  return {
    displayAccuracy: accuracy * fill,
    displayScore: Math.round(score * fill),
    gradeShown: elapsedMs >= RANK_TEXT_AT_MS,
    ringReveal: easeOutPow10((elapsedMs - RING_REVEAL_DELAY_MS) / RING_REVEAL_DURATION_MS),
  };
}
