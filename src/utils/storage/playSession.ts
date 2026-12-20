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

import { type Beatmap, type GameSettings, type PlayHistoryRecord } from '../../types';
import { type SavedBeatmap } from './storageManager.ts';
import { parseBeatmap } from '../beatmaps/beatmapParser';

/**
 * Prepares a beatmap prop for a play session: saved/imported maps carry
 * SavedBeatmap storage fields at runtime (the prop is typed as the plain
 * chart), and maps with stored .osu source are re-parsed so timing/SV
 * matches the current parser. Notes are shallow-copied so gameplay state
 * mutations never touch the caller's chart.
 */
export function preparePlayableBeatmap(originalBeatmap: Beatmap): SavedBeatmap {
  const legacy = originalBeatmap as SavedBeatmap;
  let baseMap: SavedBeatmap = legacy;
  // Re-parse from .osu source when available so timing/SV matches the current parser
  // (negative/zero SV, uninherited reset). Full merge when timingPoints were never stored.
  if (legacy.originalContent) {
    try {
      const parsed = parseBeatmap(legacy.originalContent, baseMap.id);
      if (!baseMap.timingPoints || baseMap.timingPoints.length === 0) {
        baseMap = {
          ...legacy,
          ...parsed,
          audioUrl: legacy.audioUrl,
          videoUrl: legacy.videoUrl,
          bgUrl: legacy.bgUrl,
          videoStartTime: legacy.videoStartTime !== undefined ? legacy.videoStartTime : parsed.videoStartTime,
          packageId: legacy.packageId,
          parentPackageId: legacy.parentPackageId,
          audioFilename: legacy.audioFilename,
          videoFilename: legacy.videoFilename,
          bgFilename: legacy.bgFilename,
          originalContent: legacy.originalContent,
          isServerMap: legacy.isServerMap,
        };
      } else {
        baseMap = {
          ...baseMap,
          timingPoints: parsed.timingPoints,
        };
      }
    } catch (err) {
      console.error('Failed to auto-repair/re-parse legacy beatmap timing points:', err);
    }
  }
  return {
    ...baseMap,
    notes: baseMap.notes ? baseMap.notes.map(n => ({ ...n })) : []
  };
}

/**
 * Effective settings for a session: when watching a replay, the recorded
 * settings and mods win, except the player's live volume and background
 * preferences, which stay under current user control.
 */
export function resolvePlaySessionSettings(
  propSettings: GameSettings,
  replayRecord?: PlayHistoryRecord | null,
): GameSettings {
  if (replayRecord?.recordedSettings) {
    const replayMods = replayRecord.mods || replayRecord.recordedSettings.selectedMods || [];
    return {
      ...propSettings,
      ...replayRecord.recordedSettings,
      selectedMods: replayMods,
      musicVolume: propSettings.musicVolume,
      hitsoundVolume: propSettings.hitsoundVolume,
      masterVolume: propSettings.masterVolume,
      backgroundVideoOpacity: propSettings.backgroundVideoOpacity,
      gameplayBackgroundDim: propSettings.gameplayBackgroundDim
    };
  }
  return propSettings;
}
