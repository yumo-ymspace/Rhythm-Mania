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

/** Triangles shares Argon's automatic lane width; both hide the user width slider. */
export function isTrianglesSkin(settings: PlayfieldVisualSettings): boolean {
  return settings.barSkinStyle === 'triangles';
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
