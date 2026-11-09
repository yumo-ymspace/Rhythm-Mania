/*
 * RhythmMania - High-Performance Rhythm Game Platform
 * Copyright (C) 2026 Yumo (yumo-ymspace). All rights reserved.
 *
 * This source code is licensed under the PolyForm Perimeter License 1.0.1.
 * You may modify and use this file for non-competing purposes, provided
 * that open and explicit attribution is maintained.
 *
 * For the full license terms, see the LICENSE file in the root directory
 * from: https://github.com/yumo-ymspace/RhythmMania
 */

import type { PlayfieldVisualSettings } from './types';
import type { HitObject } from '../types';

/** Recreated from osu!(lazer) `ArgonNotePiece` (osu-resources bitmaps are not used). */
export const ARGON_NOTE_HEIGHT = 42;
export const ARGON_NOTE_ACCENT_RATIO = 0.82;
export const ARGON_CORNER_RADIUS = 3.4;
export const ARGON_COLUMN_GAP = 1;

/**
 * Argon automatic playfield sizing anchor: 4K spans 18% of the screen width,
 * so one lane is always 4.5% of the screen width. Total width scales linearly
 * with key count (1K = 4.5% … 4K = 18% … 10K = 45%), keeping lane width
 * identical across key counts. Percent-based, so it tracks window resizes.
 */
export const ARGON_AUTO_WIDTH_BASE_KEYS = 4;
export const ARGON_AUTO_WIDTH_BASE_PERCENT = 18;
export const ARGON_AUTO_LANE_WIDTH_PERCENT =
  ARGON_AUTO_WIDTH_BASE_PERCENT / ARGON_AUTO_WIDTH_BASE_KEYS;

/** Triangles shares Argon's automatic lane width; both hide the user width slider. */
export function isTrianglesSkin(settings: PlayfieldVisualSettings): boolean {
  return settings.barSkinStyle === 'triangles';
}

export function usesArgonAutoWidth(settings: PlayfieldVisualSettings): boolean {
  return isArgonSkin(settings) || isTrianglesSkin(settings);
}

export function resolvePlayfieldWidthPercent(settings: PlayfieldVisualSettings, keyCount: number): number {
  if (usesOskAutoWidth(settings)) return getOskPlayfieldWidthPercent(keyCount);
  return usesArgonAutoWidth(settings) ? getArgonPlayfieldWidthPercent(keyCount) : (settings.playfieldWidthPercent ?? 15);
}

/** Total playfield width (% of screen width) for an argon key count. Capped at 100%. */
export function getArgonPlayfieldWidthPercent(keyCount: number): number {
  const n = Number.isFinite(keyCount)
    ? Math.max(1, Math.min(10, Math.round(keyCount)))
    : ARGON_AUTO_WIDTH_BASE_KEYS;
  return Math.min(100, n * ARGON_AUTO_LANE_WIDTH_PERCENT);
}

/** Imported .osk skins default to Argon/Triangles lane width, 10% wider. */
export const OSK_LANE_WIDTH_SCALE = 1.1;
export const OSK_AUTO_LANE_WIDTH_PERCENT = ARGON_AUTO_LANE_WIDTH_PERCENT * OSK_LANE_WIDTH_SCALE;

/** Mirrors `isOskSkinId` in utils/skinImport (kept local: no zip deps here). */
export function isOskSkinSettings(settings: PlayfieldVisualSettings): boolean {
  return typeof settings.skinId === 'string' && settings.skinId.startsWith('osk:') && settings.skinId.length > 4;
}

/**
 * True when an imported .osk skin drives the playfield width. Only the
 * Argon-style playfield is .osk-skinned; Triangles and the RhythmPlus bar
 * styles keep their own sizing.
 */
export function usesOskAutoWidth(settings: PlayfieldVisualSettings): boolean {
  if (!isOskSkinSettings(settings)) return false;
  return settings.barSkinStyle !== 'triangles'
    && settings.barSkinStyle !== 'rhythmplus'
    && settings.barSkinStyle !== 'rhythmplus-dynamic';
}

/** Total playfield width (% of screen width) for an .osk key count. Capped at 100%. */
export function getOskPlayfieldWidthPercent(keyCount: number): number {
  const n = Number.isFinite(keyCount)
    ? Math.max(1, Math.min(10, Math.round(keyCount)))
    : ARGON_AUTO_WIDTH_BASE_KEYS;
  return Math.min(100, n * OSK_AUTO_LANE_WIDTH_PERCENT);
}

export const DENSITY_BIN_COUNT = 64;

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

/**
 * Lazer Triangles mania notes use the Default (non-Argon) mania pieces:
 * `DefaultNotePiece.NOTE_HEIGHT = 12`, `CornerRadius = 5`, relative to the
 * full column width, with a half-height lightened strip on the judgement
 * side. Hold bodies are the accent colour near-solid (`DefaultBodyPiece`).
 */
export const TRIANGLES_NOTE_HEIGHT = 12;
export const TRIANGLES_NOTE_CORNER_RADIUS = 6;
export const TRIANGLES_HOLD_BODY_OPACITY = 0.88;

/**
 * Triangles accent per column kind (reference shots, 4K): outer lanes are
 * magenta, inner lanes are green, and the centre of an odd key count is
 * teal. Notes themselves render near-white; this accent drives hold
 * bodies, receptor outlines, note tint and the press glow. It is the same
 * mapping as the column backgrounds below, so one kind = one hue family.
 */
export const TRIANGLES_COLOR_CYCLE = ['#5e0039', '#065400', '#065400', '#5e0039'] as const;
export const TRIANGLES_COLOR_CENTER = '#00303f';

export function trianglesPaletteForKeyCount(keyCount: number): string[] { /* accent by lane kind */
  const n = Number.isFinite(keyCount) ? Math.max(1, Math.min(10, Math.round(keyCount))) : 4;
  return Array.from({ length: n }, (_, i) => getTrianglesColumnBackground(n, i));
}

/** Lazer ManiaTrianglesSkinTransformer column background colours. */
export const TRIANGLES_COLUMN_BACKGROUND_ODD = '#5e0039'; // (94, 0, 57)
export const TRIANGLES_COLUMN_BACKGROUND_EVEN = '#065400'; // (6, 84, 0)
export const TRIANGLES_COLUMN_BACKGROUND_SPECIAL = '#00303f'; // (0, 48, 63)

/**
 * Stage background colour per column: the centre column of an odd
 * key count is special; other columns alternate by distance to the
 * nearest edge (edge columns use the "odd" colour).
 */
export function getTrianglesColumnBackground(keyCount: number, columnIndex: number): string {
  const n = Number.isFinite(keyCount) ? Math.max(1, Math.min(10, Math.round(keyCount))) : 4;
  const idx = Math.max(0, Math.min(n - 1, columnIndex));
  if (n % 2 === 1 && idx === Math.floor(n / 2)) return TRIANGLES_COLUMN_BACKGROUND_SPECIAL;
  const distanceToEdge = Math.min(idx, n - 1 - idx);
  return distanceToEdge % 2 === 0
    ? TRIANGLES_COLUMN_BACKGROUND_ODD
    : TRIANGLES_COLUMN_BACKGROUND_EVEN;
}

export function argonPaletteForKeyCount(keyCount: number): string[] {
  return Array.from({ length: keyCount }, (_, i) => getArgonColumnColor(keyCount, i));
}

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

