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
import { isArgonSkin } from './argonSkin';
import { isTrianglesSkin } from './trianglesSkin';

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
