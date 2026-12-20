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

/*
 * osu!lazer-standardised osu!mania score/accuracy/grade helpers.
 * Source: ppy/osu ManiaScoreProcessor + ScoreProcessor (standardised mode).
 */

import type { JudgementType, ScoreState } from '../../../types';

/** Accuracy base scores (ManiaScoreProcessor.GetBaseScoreForResult). */
export const ACCURACY_BASE_SCORE: Record<JudgementType, number> = {
  perfect: 305, // HitResult.Perfect
  great: 300,   // HitResult.Great
  good: 200,     // HitResult.Good
  ok: 100,      // HitResult.Ok
  meh: 50,        // HitResult.Meh
  miss: 0,
};

/** Combo-portion base (Perfect contributes 300, not 305). */
export const COMBO_BASE_SCORE: Record<JudgementType, number> = {
  perfect: 300,
  great: 300,
  good: 200,
  ok: 100,
  meh: 50,
  miss: 0,
};

export const MAX_ACCURACY_BASE = ACCURACY_BASE_SCORE.perfect;
export const COMBO_LOG_BASE = 4;
export const COMBO_LOG_CAP = Math.log(400) / Math.log(COMBO_LOG_BASE);

export { MOD_SCORE_MULTIPLIERS } from '../../../utils/scoring/modifiers';
import { MOD_SCORE_MULTIPLIERS } from '../../../utils/scoring/modifiers';

export function getHealthDrainMultiplier(healthDrainRate: number, mods: readonly string[] = []): number {
  const baseMultiplier = healthDrainRate > 5 ? 0.8 : 1.2;
  if (mods.some((mod) => mod.toUpperCase() === 'EZ')) return baseMultiplier * 0.5;
  if (mods.some((mod) => mod.toUpperCase() === 'HR')) return baseMultiplier * 1.4;
  return baseMultiplier;
}

export interface JudgementCounts {
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  okCount: number;
  mehCount: number;
  missCount: number;
}

export function getComboMultiplier(comboAfterJudgement: number): number {
  if (comboAfterJudgement <= 0) return 0.5;
  const logVal = Math.log(comboAfterJudgement) / Math.log(COMBO_LOG_BASE);
  return Math.min(Math.max(0.5, logVal), COMBO_LOG_CAP);
}

export function getComboScoreChange(type: JudgementType, comboAfterJudgement: number): number {
  return COMBO_BASE_SCORE[type] * getComboMultiplier(comboAfterJudgement);
}

/** Maximum combo portion for an FC of all Marvelous (Perfect) judgements. */
export function computeMaxComboPortion(totalJudgements: number): number {
  const n = Math.max(0, totalJudgements | 0);
  let sum = 0;
  for (let i = 1; i <= n; i++) {
    sum += COMBO_BASE_SCORE.perfect * getComboMultiplier(i);
  }
  return sum > 0 ? sum : 1;
}

/**
 * Incrementally extends a max-combo-portion total from prevCount to newCount
 * with all-Marvelous terms. Bit-identical to recomputing
 * computeMaxComboPortion(newCount) when counts grow monotonically, but O(delta)
 * instead of O(newCount) — the per-judgement hold-tick path grows by exactly
 * one judgement per call, so this is O(1) per hit.
 */
export function extendMaxComboPortion(currentMax: number, prevCount: number, newCount: number): number {
  const from = Math.max(0, prevCount | 0);
  const to = Math.max(0, newCount | 0);
  if (to <= from) return currentMax;
  // computeMaxComboPortion(0) returns the 1.0 division guard, but the true
  // empty sum is 0 — normalize so incremental growth matches recomputation.
  let max = from === 0 ? 0 : currentMax;
  for (let i = from + 1; i <= to; i++) {
    max += COMBO_BASE_SCORE.perfect * getComboMultiplier(i);
  }
  return max;
}

export function countTotalHits(counts: JudgementCounts): number {
  return (
    counts.perfectCount +
    counts.greatCount +
    counts.goodCount +
    counts.okCount +
    counts.mehCount +
    counts.missCount
  );
}

/** Accuracy as 0–100, using lazer mania weights (max 305 per hit). */
export function computeAccuracyPercent(counts: JudgementCounts): number {
  const totalHits = countTotalHits(counts);
  if (totalHits <= 0) return 100;
  const weightedSum =
    counts.perfectCount * ACCURACY_BASE_SCORE.perfect +
    counts.greatCount * ACCURACY_BASE_SCORE.great +
    counts.goodCount * ACCURACY_BASE_SCORE.good +
    counts.okCount * ACCURACY_BASE_SCORE.ok +
    counts.mehCount * ACCURACY_BASE_SCORE.meh;
  return (weightedSum / (totalHits * MAX_ACCURACY_BASE)) * 100;
}

export function computeModMultiplier(mods: string[] | undefined | null): number {
  if (!mods || mods.length === 0) return 1;
  let mult = 1;
  for (const modId of mods) {
    if (typeof modId !== 'string' || !modId) continue;
    const upper = modId.toUpperCase();
    const key = upper.startsWith('DA:') || upper.startsWith('DA_')
      ? 'DA'
      : upper.startsWith('AC:') || upper.startsWith('AC_')
        ? 'AC'
        : upper === 'COVER' || upper === 'CO'
          ? 'Cover'
          : upper;
    // Case-insensitive fallback: sanitized short-forms hit first; long-form
    // aliases (e.g. ConstantSpeed) and lowercase inputs resolve here.
    const factor =
      MOD_SCORE_MULTIPLIERS[key] ??
      MOD_SCORE_MULTIPLIERS[modId] ??
      MOD_SCORE_MULTIPLIERS[upper] ??
      MOD_SCORE_MULTIPLIERS[upper.charAt(0) + upper.slice(1).toLowerCase()];
    if (typeof factor === 'number') mult *= factor;
  }
  return mult;
}

/**
 * Lazer ManiaScoreProcessor.ComputeTotalScore:
 *   150000 * comboProgress
 * + 850000 * Accuracy^(2 + 2*Accuracy) * accuracyProgress
 * then * modMultiplier, rounded. Lazer keeps full precision internally;
 * callers should only format accuracy for display.
 */
export function computeTotalScore(params: {
  currentComboPortion: number;
  maxComboPortion: number;
  accuracyPercent: number;
  judgedCount: number;
  totalJudgements: number;
  modMultiplier?: number;
}): number {
  const maxCombo = params.maxComboPortion > 0 ? params.maxComboPortion : 1;
  const totalJ = Math.max(1, params.totalJudgements);
  const comboProgress = Math.min(1, Math.max(0, params.currentComboPortion / maxCombo));
  const accuracyProgress = Math.min(1, Math.max(0, params.judgedCount / totalJ));
  const accuracyRatio = Math.min(1, Math.max(0, params.accuracyPercent / 100));
  const withoutMods =
    150000 * comboProgress +
    850000 * Math.pow(accuracyRatio, 2 + 2 * accuracyRatio) * accuracyProgress;
  const mult = params.modMultiplier ?? 1;
  return Math.max(0, Math.round(withoutMods * mult));
}

/**
 * Lazer mania rank rules:
 * - F on fail
 * - SS (X) when accuracy is 100%, or rank would be S with only Great/Perfect
 *   (RM: great/perfect only — no good/ok/meh/miss)
 * - else S/A/B/C/D by accuracy cutoffs 95/90/80/70
 */
export function computeGrade(
  accuracyPercent: number,
  counts: JudgementCounts,
  failed?: boolean
): string {
  if (failed) return 'F';

  const imperfect = counts.goodCount + counts.okCount + counts.mehCount + counts.missCount;
  const onlyMaxTiers =
    imperfect === 0 && counts.perfectCount + counts.greatCount > 0;

  if (accuracyPercent >= 100 || onlyMaxTiers) {
    // onlyMaxTiers with all-great (osu Great) yields ~98.36% → S upgraded to X
    return 'SS';
  }

  if (accuracyPercent >= 95) return 'S';
  if (accuracyPercent >= 90) return 'A';
  if (accuracyPercent >= 80) return 'B';
  if (accuracyPercent >= 70) return 'C';
  return 'D';
}

export function computeGradeFromScoreState(scoreState: Pick<
  ScoreState,
  | 'accuracy'
  | 'failed'
  | 'perfectCount'
  | 'greatCount'
  | 'goodCount'
  | 'okCount'
  | 'mehCount'
  | 'missCount'
>): string {
  return computeGrade(
    scoreState.accuracy,
    {
      perfectCount: scoreState.perfectCount,
      greatCount: scoreState.greatCount,
      goodCount: scoreState.goodCount,
      okCount: scoreState.okCount,
      mehCount: scoreState.mehCount,
      missCount: scoreState.missCount,
    },
    scoreState.failed
  );
}

export function countMapJudgements(notes: Array<{ type?: string }> | undefined | null): number {
  if (!notes || notes.length === 0) return 1;
  return Math.max(
    1,
    notes.reduce((sum, note) => sum + (note.type === 'hold' ? 2 : 1), 0)
  );
}
