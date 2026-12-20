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

import { argonPaletteForKeyCount } from '../../gameplay/mania/playfield/skins/argonSkin';
import type { GameSettings } from '../../types';

export const PLAYFIELD_WIDTH_MIN = 5;
export const PLAYFIELD_WIDTH_MAX = 30;
export const SCROLL_SPEED_MIN = 1;
export const SCROLL_SPEED_MAX = 40;
export const SCROLL_SPEED_STEP = 0.1;
export const HISTORY_LIMIT_UNLIMITED = -1;

export const DEFAULT_SETTINGS: Readonly<GameSettings> = Object.freeze({
  scrollSpeed: 21,
  lockScrollSpeedDuringPlay: true,
  audioOffsetMs: 0,
  visualOffsetMs: 0,
  hitsoundVolume: 0.60,
  musicVolume: 0.75,
  previewVolume: 0.70,
  launchMusicVolume: 0.10,
  masterVolume: 0.60,
  defaultKeyCount: 4,
  keyBindings: {
    1: [' '],
    2: ['f', 'j'],
    3: ['f', ' ', 'j'],
    4: ['d', 'f', 'j', 'k'],
    5: ['d', 'f', ' ', 'j', 'k'],
    6: ['s', 'd', 'f', 'j', 'k', 'l'],
    7: ['s', 'd', 'f', ' ', 'j', 'k', 'l'],
    8: ['a', 's', 'd', 'f', 'j', 'k', 'l', ';'],
    9: ['a', 's', 'd', 'f', ' ', 'j', 'k', 'l', ';'],
    10: ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';'],
  },
  scrollUpwards: false,
  backgroundVideoOpacity: 1.0,
  gameplayBackgroundDim: 0.60,
  songSelectBackgroundDim: 0,
  songSelectBackgroundDisabled: false,
  backgroundVideoDisabled: false,
  backgroundVideoOffsetMs: 0,
  renderPixelRatio: 1.5,
  skinId: 'argon',
  laneColorsByKeyCount: {
    1: argonPaletteForKeyCount(1),
    2: argonPaletteForKeyCount(2),
    3: argonPaletteForKeyCount(3),
    4: argonPaletteForKeyCount(4),
    5: argonPaletteForKeyCount(5),
    6: argonPaletteForKeyCount(6),
    7: argonPaletteForKeyCount(7),
    8: argonPaletteForKeyCount(8),
    9: argonPaletteForKeyCount(9),
    10: argonPaletteForKeyCount(10),
  },
  judgementOpacity: 1.0,
  judgementSize: 0.5,
  judgementPositionY: 50,
  comboPositionY: 30,
  laneSeparatorOpacity: 0.30,
  customSkinColors: ['#2e6b9e', '#eceff1', '#d32f2f', '#00b0ff', '#eab308'],
  playfieldWidthPercent: 15,
  selectedMods: [],
  startKey: 'enter',
  backKey: 'escape',
  pauseKey: 'escape',
  retryKey: 'r',
  skipIntroKey: 'enter',
  compensateOutputLatency: false,
  applyBeatmapScrollVelocity: true,
  showMeasureLines: true,
  enableSongPreview: true,
  showFpsCounter: false,
  uncappedMenuMotion: false,
  showPenarDuringPlay: true,
  localDisplayName: '',
}) satisfies GameSettings;

/** True when a setting's value differs from its default. */
export function isAtDefault(id: string, value: unknown, defaults: Readonly<GameSettings> = DEFAULT_SETTINGS): boolean {
  if (!(id in defaults)) return false;
  const defaultValue = defaults[id as keyof GameSettings];
  if (Array.isArray(defaultValue) && Array.isArray(value)) {
    if (defaultValue.length !== value.length) return false;
    return defaultValue.every((item, index) => item === value[index]);
  }
  if (defaultValue !== null && typeof defaultValue === 'object' && value !== null && typeof value === 'object') {
    return JSON.stringify(defaultValue) === JSON.stringify(value);
  }
  return defaultValue === value;
}
