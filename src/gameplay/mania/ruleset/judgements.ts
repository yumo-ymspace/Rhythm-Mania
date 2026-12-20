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

import type { JudgementType } from '../../../types';

/**
 * osu!(lazer) mania judgement display names. The internal tier names match
 * the lazer display names: perfect (305), great (300), good (200), ok (100),
 * meh (50), miss (0). Records persisted before the rename used the shifted
 * osu-stable names (marvelous/perfect/great/good/bad); the history sanitizer
 * migrates those counts one step on load.
 */
export const JUDGEMENT_DISPLAY_NAMES: Record<JudgementType, string> = {
  perfect: 'Perfect',
  great: 'Great',
  good: 'Good',
  ok: 'Ok',
  meh: 'Meh',
  miss: 'Miss',
};

export const JUDGEMENT_UPPERCASE_NAMES: Record<JudgementType, string> = {
  perfect: 'PERFECT',
  great: 'GREAT',
  good: 'GOOD',
  ok: 'OK',
  meh: 'MEH',
  miss: 'MISS',
};

export const JUDGEMENT_COLORS: Record<JudgementType, { color: string; glowColor: string }> = {
  perfect: { color: '#B9E9FF', glowColor: 'rgba(185,233,255,0.5)' },
  great: { color: '#8FD8FF', glowColor: 'rgba(143,216,255,0.45)' },
  good: { color: '#4ade80', glowColor: 'rgba(74,222,128,0.3)' },
  ok: { color: '#fb923c', glowColor: 'rgba(251,146,60,0.25)' },
  meh: { color: '#facc15', glowColor: 'rgba(250,204,21,0.35)' },
  miss: { color: '#ef4444', glowColor: 'rgba(239,68,68,0.3)' },
};

export function getJudgementDisplayName(type: JudgementType): string {
  return JUDGEMENT_DISPLAY_NAMES[type] ?? type;
}

export function getJudgementUppercaseName(type: JudgementType): string {
  return JUDGEMENT_UPPERCASE_NAMES[type] ?? type.toUpperCase();
}
