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

import { type GameSettings } from '../../../types';

export interface ColumnLayout {
  x: number;
  width: number;
  color: string;
  /** Stage/lane background colour (Triangles skin); defaults to color. */
  bgColor?: string | undefined;
  pressed: boolean;
  glow: number;
  /** Song time (ms) of the last non-miss judgement in this column; drives the .osk hit explosion. */
  lastHitTimeMs?: number | undefined;
}

export interface VisibleNote {
  id: string;
  column: number;
  type: 'normal' | 'hold';
  time: number;
  endTime?: number | undefined;
  isHit: boolean;
  isReleased: boolean;
  isMissed: boolean;
  isHoldFailed: boolean;
  releaseTime?: number;
  releaseGraceUntil?: number;
  isReleaseMissed?: boolean | undefined;
  isReleaseHit?: boolean | undefined;
  isHolding?: boolean;
  isEndPassed?: boolean;
  earlyReleaseTime?: number | undefined;
  tailResumedTime?: number | undefined;
  releaseZoneArmedTime?: number;
  holdRulesVersion?: 3 | undefined;
  tailSegments?: Array<{ startY: number; endY: number }>;
  missedTailSegments?: Array<{ startY: number; endY: number }>;
  endpointTailSegment?: { startY: number; endY: number };
  y: number;
  bodyStartY?: number;
  hitSegmentStartY?: number;
  hitSegmentEndY?: number;
  endY?: number;
  opacity: number;
  endOpacity?: number;
  styleKey: string;
}

/** A culled, scroll-projected measure guide line for the current frame. */
export interface BarLineVisual {
  y: number;
  time: number;
  major: boolean;
}

export interface HitErrorTick {
  id: string;
  error: number;
  timestamp: number;
  color: string;
}

export interface PlayfieldVisualSettings {
  scrollUpwards: boolean;
  scrollSpeed: number;
  audioOffsetMs: number;
  visualOffsetMs: number;
  skinId?: string | undefined;
  customSkinColors?: string[] | undefined;
  barSkinStyle?: import('../../../types').BarSkinStyle | undefined;
  laneColorsByKeyCount?: Record<number, string[]> | undefined;
  /** Per-column width ratios from an imported .osk skin (sums to 1). */
  columnWidthRatios?: number[] | undefined;
  /** Inter-column spacing ratios from an imported .osk skin. */
  columnSpacingRatios?: number[] | undefined;
  judgementPositionY?: number | undefined;
  laneSeparatorOpacity?: number | undefined;
  selectedMods?: string[] | undefined;
  gameplayBackgroundDim?: number | undefined;
  applyBeatmapScrollVelocity?: boolean | undefined;
  playfieldWidthPercent?: number | undefined;
  showMeasureLines?: boolean | undefined;
}

export interface PlayfieldFrame {
  width: number;
  height: number;
  timeMs: number;
  receptorY: number;
  columns: ColumnLayout[];
  notes: VisibleNote[];
  // NOTE: playfield frames carry no HUD state. Hit-error meters are drawn by
  // the ManiaHud overlay from its own tick data, never from this frame.
  settingsSlice: PlayfieldVisualSettings;
  showKeyLabels: boolean;
  keyLabels: string[];
  isFocusMode: boolean;
  combo?: number;
  breaks?: Array<{ startTime: number; endTime: number }>;
  /** Imported .osk skin textures for this frame; null/absent = procedural. */
  oskSkin?: import('./skins/oskSkin').ResolvedOskSkin | null;
  /** Purely visual measure guide lines (osu!lazer mania parity). */
  barLines?: BarLineVisual[];
}

export interface ResolvedSkin {
  colors: {
    blue: string;
    white: string;
    accent: string;
    cyan: string;
  };
  customHoldColor: string;
}

export interface PlayfieldRendererInitOptions {
  settings: GameSettings;
  keyCount: number;
}

export interface IPlayfieldRenderer {
  init(canvas: HTMLCanvasElement, opts: PlayfieldRendererInitOptions): Promise<void>;
  resize(width: number, height: number, dpr: number): void;
  render(frame: PlayfieldFrame): void;
  destroy(): void;
  /** True when the backing graphics context bound successfully. */
  isReady(): boolean;
}
