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

import type { PlayfieldVisualSettings } from '../types';

/** Recreated from osu!(lazer) `ArgonNotePiece` (osu-resources bitmaps are not used). */
export const ARGON_NOTE_HEIGHT = 42;
export const ARGON_CORNER_RADIUS = 3.4;
export const ARGON_COLUMN_GAP = 1;

export const ARGON_COLOR_SPECIAL = '#a96aff';
export const ARGON_COLOR_YELLOW = '#ffc528';
export const ARGON_COLOR_ORANGE = '#fc6d01';
export const ARGON_COLOR_PINK = '#d5235a';
export const ARGON_COLOR_PURPLE = '#cb3cec';
export const ARGON_COLOR_CYAN = '#48c6ff';
export const ARGON_COLOR_GREEN = '#64c05c';

const FALLBACK_CYCLE = [
  ARGON_COLOR_YELLOW,
  ARGON_COLOR_ORANGE,
  ARGON_COLOR_PINK,
  ARGON_COLOR_PURPLE,
  ARGON_COLOR_CYAN,
  ARGON_COLOR_GREEN,
] as const;

/**
 * Per-key-count layouts from `ManiaArgonSkinTransformer.getColourForLayout`
 * (discussion #21996 / PR #23769).
 */
const ARGON_LAYOUT: Record<number, readonly string[]> = {
  1: [ARGON_COLOR_YELLOW],
  2: [ARGON_COLOR_GREEN, ARGON_COLOR_CYAN],
  3: [ARGON_COLOR_GREEN, ARGON_COLOR_SPECIAL, ARGON_COLOR_CYAN],
  4: [ARGON_COLOR_YELLOW, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK, ARGON_COLOR_PURPLE],
  5: [ARGON_COLOR_PINK, ARGON_COLOR_ORANGE, ARGON_COLOR_YELLOW, ARGON_COLOR_GREEN, ARGON_COLOR_CYAN],
  6: [ARGON_COLOR_PINK, ARGON_COLOR_ORANGE, ARGON_COLOR_GREEN, ARGON_COLOR_CYAN, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK],
  7: [ARGON_COLOR_PINK, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK, ARGON_COLOR_SPECIAL, ARGON_COLOR_PINK, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK],
  8: [ARGON_COLOR_PURPLE, ARGON_COLOR_PINK, ARGON_COLOR_ORANGE, ARGON_COLOR_GREEN, ARGON_COLOR_CYAN, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK, ARGON_COLOR_PURPLE],
  9: [ARGON_COLOR_PURPLE, ARGON_COLOR_PINK, ARGON_COLOR_ORANGE, ARGON_COLOR_YELLOW, ARGON_COLOR_SPECIAL, ARGON_COLOR_YELLOW, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK, ARGON_COLOR_PURPLE],
  10: [ARGON_COLOR_PURPLE, ARGON_COLOR_PINK, ARGON_COLOR_ORANGE, ARGON_COLOR_YELLOW, ARGON_COLOR_GREEN, ARGON_COLOR_CYAN, ARGON_COLOR_YELLOW, ARGON_COLOR_ORANGE, ARGON_COLOR_PINK, ARGON_COLOR_PURPLE],
};

export function isArgonSkinId(skinId?: string): boolean {
  return !skinId || skinId === 'argon';
}

export function isArgonSkin(settings: PlayfieldVisualSettings): boolean {
  if (settings.barSkinStyle === 'rhythmplus' || settings.barSkinStyle === 'rhythmplus-dynamic') {
    return false;
  }
  return isArgonSkinId(settings.skinId);
}

export function getArgonNoteHeight(_settings: PlayfieldVisualSettings): number {
  // Note size is permanently locked at 100% for all skins (non-adjustable).
  return ARGON_NOTE_HEIGHT;
}

export function getArgonColumnColor(keyCount: number, columnIndex: number): string {
  const layout = ARGON_LAYOUT[keyCount];
  if (layout && columnIndex >= 0 && columnIndex < layout.length) {
    const layoutColor = layout[columnIndex];
    if (layoutColor) return layoutColor;
  }
  const odd = keyCount % 2 === 1;
  const specialIndex = Math.floor(keyCount / 2);
  if (odd && columnIndex === specialIndex) return ARGON_COLOR_SPECIAL;
  const fallbackColor = FALLBACK_CYCLE[((columnIndex % FALLBACK_CYCLE.length) + FALLBACK_CYCLE.length) % FALLBACK_CYCLE.length];
  return fallbackColor ?? ARGON_COLOR_SPECIAL;
}

export function argonPaletteForKeyCount(keyCount: number): string[] {
  return Array.from({ length: keyCount }, (_, i) => getArgonColumnColor(keyCount, i));
}
