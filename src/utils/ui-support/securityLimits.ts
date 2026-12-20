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

import JSZip from 'jszip';
import type {
  Beatmap,
  ColumnJudgementCounts,
  GameSettings,
  KeyBindings,
  PlayHistoryRecord,
  ReplayFrame,
  RenderPixelRatio,
  ReplaySource,
  ScoreState,
  UploadEligibility,
  UploadStatus,
} from '../../types';
import { migrateHistoryRecord, normalizeBeatmapStatus, sanitizeReplayClientInfo } from '../replays/replayManager';
import { sanitizeGameplayMods } from '../scoring/modifiers';
import { SUPPORTED_KEY_COUNTS, isSupportedKeyCount, MAX_KEY_COUNT, MIN_KEY_COUNT } from '../gameplay/keyCounts';
import {
  PLAYFIELD_WIDTH_MAX,
  PLAYFIELD_WIDTH_MIN,
  SCROLL_SPEED_MAX,
  SCROLL_SPEED_MIN,
} from '../settings/defaultSettings';

// SECURITY LIMIT CONSTANTS
export const MAX_COMPRESSED_SIZE_BYTES = 100 * 1024 * 1024; // 100 MB max compressed size for .osz
export const MAX_TOTAL_UNCOMPRESSED_SIZE_BYTES = 250 * 1024 * 1024; // 250 MB max uncompressed zip size
export const MAX_ZIP_ENTRIES = 500; // 500 files max per zip/osz
export const MAX_SINGLE_ENTRY_SIZE_BYTES = 80 * 1024 * 1024; // 80 MB max size for any single uncompressed entry
export const MAX_BEATMAP_NOTES = 50000; // 50k notes max to prevent infinite loops / memory exhaustion
export const MAX_BEATMAP_TIMING_POINTS = 5000; // 5k timing points max
// osu! inherited timing points may use very large positive beat lengths for
// near-zero slider velocity (for example, 6,000,000 in valid mania charts).
export const MAX_BEAT_LENGTH = 60_000_000;
export const MAX_OSU_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB max size for the .osu text content
export const MAX_MEDIA_URL_LENGTH = 2048;

type UnknownRecord = Record<string, unknown>;
type ZipObjectWithData = JSZip.JSZipObject & { _data?: { uncompressedSize?: number } };

export interface ZipExtractionBudget {
  totalBytes: number;
}

export function createZipExtractionBudget(): ZipExtractionBudget {
  return { totalBytes: 0 };
}

/** Decode hostile text only after checking its encoded UTF-8 byte length. */
export function decodeBoundedUtf8(data: ArrayBuffer | ArrayBufferView, context = 'text'): string {
  const bytes = data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (bytes.byteLength > MAX_OSU_TEXT_BYTES) {
    throw new Error(`Security Exception: ${context} exceeds the UTF-8 size limit.`);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error(`Security Exception: ${context} is not valid UTF-8.`);
  }
}

export function addExtractedZipBytes(
  budget: ZipExtractionBudget,
  byteLength: number,
  name: string,
): void {
  if (!Number.isFinite(byteLength) || byteLength < 0 || byteLength > MAX_SINGLE_ENTRY_SIZE_BYTES) {
    throw new Error(`Security Exception: File "${name}" exceeds the extracted entry size limit.`);
  }
  const nextTotal = budget.totalBytes + byteLength;
  if (!Number.isSafeInteger(nextTotal) || nextTotal > MAX_TOTAL_UNCOMPRESSED_SIZE_BYTES) {
    throw new Error('Security Exception: Package extracted size exceeds the total limit.');
  }
  budget.totalBytes = nextTotal;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getZipUncompressedSize(file: JSZip.JSZipObject): number | undefined {
  const size = (file as ZipObjectWithData)._data?.uncompressedSize;
  return typeof size === 'number' && Number.isFinite(size) && size >= 0 ? size : undefined;
}

function isReplaySource(value: unknown): value is ReplaySource {
  return value === 'guest-local' || value === 'account-local' || value === 'server-remote' || value === 'imported';
}

function isUploadEligibility(value: unknown): value is UploadEligibility {
  return typeof value === 'string' && [
    'eligible',
    'ineligible_local_map',
    'ineligible_autoplay',
    'ineligible_failed',
    'ineligible_mode',
    'ineligible_no_replay_frames',
  ].includes(value);
}

function isUploadStatus(value: unknown): value is UploadStatus {
  return value === 'local_only' || value === 'pending' || value === 'uploaded' || value === 'failed';
}

/**
 * Checks if a URL is safe to fetch or load.
 * Only allows relative paths, same-origin URLs, /beatmaps/... paths, or blob: URLs.
 * Rejects arbitrary external http/https/ftp/etc. URLs.
 */
export function isSafeAssetUrl(url: string): boolean {
  const value = typeof url === 'string' ? url.trim() : '';
  if (!value || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) return false;

  if (value.startsWith('blob:')) {
    try {
      return new URL(value).protocol === 'blob:';
    } catch {
      return false;
    }
  }

  if (value.startsWith('/') || value.startsWith('./') || value.startsWith('../')) return true;
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) {
    try {
      const parsed = new URL(value);
      return typeof window !== 'undefined'
        && (parsed.protocol === 'http:' || parsed.protocol === 'https:')
        && parsed.origin === window.location.origin;
    } catch {
      return false;
    }
  }

  if (!value.includes('://')) return true;

  try {
    const parsed = new URL(value, typeof window !== 'undefined' ? window.location.origin : undefined);
    return typeof window !== 'undefined' && parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Throws an error if the asset URL is unsafe.
 */
export function assertSafeAssetUrl(url: string, context = 'Asset URL'): void {
  if (!isSafeAssetUrl(url)) {
    throw new Error(`Security Exception: Unsafe URL blocked for ${context}: "${url}"`);
  }
}

/**
 * Validates zip structural integrity and limits before decompressing/extracting.
 * Prevents client-side DoS (zip bombs, excessive file sizes, memory exhaustion).
 */
export function validateZipLimits(zip: JSZip): void {
  const files = zip.files;
  const fileKeys = Object.keys(files);
  
  if (fileKeys.length > MAX_ZIP_ENTRIES) {
    throw new Error(`Security Exception: Too many files in package (${fileKeys.length} files, limit: ${MAX_ZIP_ENTRIES})`);
  }
  
  let totalUncompressedSize = 0;
  
  for (const key of fileKeys) {
    const fileObj = files[key];
    if (!fileObj || fileObj.dir) continue;
    
    // Header sizes are advisory only: a lying header must not bypass the
    // streaming budget enforced in extractZipEntry. Unknown sizes are
    // treated as unknown (skipped here, enforced during streaming).
    const uncompressedSize = getZipUncompressedSize(fileObj);
    
    if (uncompressedSize !== undefined && uncompressedSize > MAX_SINGLE_ENTRY_SIZE_BYTES) {
      throw new Error(`Security Exception: File "${key}" exceeds single entry size limit (${(uncompressedSize / (1024 * 1024)).toFixed(1)} MB, limit: ${(MAX_SINGLE_ENTRY_SIZE_BYTES / (1024 * 1024)).toFixed(1)} MB)`);
    }
    
    totalUncompressedSize += uncompressedSize ?? 0;
  }
  
  const totalLimit = MAX_TOTAL_UNCOMPRESSED_SIZE_BYTES;
  if (totalUncompressedSize > totalLimit) {
    throw new Error(`Security Exception: Package uncompressed size exceeds limit (${(totalUncompressedSize / (1024 * 1024)).toFixed(1)} MB, limit: ${(totalLimit / (1024 * 1024)).toFixed(1)} MB)`);
  }
}

/**
 * Validates individual entry contents size before loading async.
 */
export function validateZipEntrySize(fileObj: JSZip.JSZipObject, name: string): void {
  const uncompressedSize = getZipUncompressedSize(fileObj);
  if (uncompressedSize !== undefined && uncompressedSize > MAX_SINGLE_ENTRY_SIZE_BYTES) {
    throw new Error(`Security Exception: File "${name}" exceeds single entry size limit (${(uncompressedSize / (1024 * 1024)).toFixed(1)} MB, limit: ${(MAX_SINGLE_ENTRY_SIZE_BYTES / (1024 * 1024)).toFixed(1)} MB)`);
  }
}

/**
 * Validates a color string to prevent script or HTML injection.
 */
export function validateStringColor(color: unknown, defaultColor: string): string {
  if (typeof color !== 'string') return defaultColor;
  const hexRegex = /^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
  if (hexRegex.test(color)) return color;

  const rgbMatch = color.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([0-9.]+)\s*)?\)$/);
  if (rgbMatch) {
    const r = Number(rgbMatch[1]);
    const g = Number(rgbMatch[2]);
    const b = Number(rgbMatch[3]);
    const a = rgbMatch[4] !== undefined ? Number(rgbMatch[4]) : 1;
    if (
      Number.isInteger(r) && r >= 0 && r <= 255 &&
      Number.isInteger(g) && g >= 0 && g <= 255 &&
      Number.isInteger(b) && b >= 0 && b <= 255 &&
      Number.isFinite(a) && a >= 0 && a <= 1
    ) {
      return color;
    }
    return defaultColor;
  }

  const basicColors = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'white', 'black', 'gray', 'grey', 'cyan', 'magenta', 'transparent'];
  if (basicColors.includes(color.toLowerCase())) return color;

  return defaultColor;
}

function sanitizeRenderPixelRatioSetting(
  settings: Record<string, unknown>,
  defaultSettings: GameSettings,
): RenderPixelRatio {
  const fallback = Number.isFinite(Number(defaultSettings.renderPixelRatio)) ? Number(defaultSettings.renderPixelRatio) : 1.5;
  const raw = settings.renderPixelRatio !== undefined ? settings.renderPixelRatio : settings.renderDpr;
  const num = typeof raw === 'string' ? Number(raw) : (raw as number);
  if (Number.isFinite(num)) {
    for (const allowed of [1, 1.5, 2] as const) {
      if (Math.abs(num - allowed) < 0.001) return allowed;
    }
  }
  // Legacy migration: the removed boolean always rendered at 1x when true.
  const legacy = (settings as { limitDprToOne?: unknown }).limitDprToOne;
  if (legacy === true || String(legacy) === 'true') return 1;
  return ([1, 1.5, 2] as const).includes(fallback as RenderPixelRatio) ? (fallback as RenderPixelRatio) : 1.5;
}

/**
 * Whitelist/clamp validate critical settings fields.
 * Safe fallback is returned on validation failure.
 */
export function sanitizeSettings(parsed: unknown, defaultSettings: GameSettings): GameSettings {
  if (!isRecord(parsed)) return defaultSettings;
  const settings = parsed;
  
  const clamp = (val: unknown, min: number, max: number, fallback: number): number => {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, num));
  };

  const sanitizeString = (val: unknown, fallback: string, maxLength = 50): string => {
    if (typeof val !== 'string') return fallback;
    const cleaned = val.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();
    if (cleaned.length > maxLength) return cleaned.slice(0, maxLength);
    return cleaned || fallback;
  };

  const sanitizeDisplayName = (val: unknown, fallback: string, maxLength = 50): string => {
    if (typeof val !== 'string') return fallback;
    let cleaned = val.replace(/blob:/gi, '').replace(/javascript:/gi, '');
    cleaned = cleaned.replace(/[^\p{L}\p{N}_\-\s]/gu, '').trim();
    if (cleaned.length > maxLength) return cleaned.slice(0, maxLength);
    return cleaned || fallback;
  };

  // Settings persisted before the rename use the legacy key names below.
  // The current name wins when both are present; legacy is only a fallback,
  // so an old save loads with exactly the values it had before the rename.
  const readSetting = (currentKey: string, legacyKey: string): unknown =>
    settings[currentKey] !== undefined ? settings[currentKey] : settings[legacyKey];

  const startKey = sanitizeString(readSetting('startKey', 'bindStart'), defaultSettings.startKey || 'enter', 15).toLowerCase();
  const backKey = sanitizeString(readSetting('backKey', 'bindBack'), defaultSettings.backKey || 'escape', 15).toLowerCase();
  const pauseKey = sanitizeString(readSetting('pauseKey', 'bindPause'), defaultSettings.pauseKey || 'escape', 15).toLowerCase();
  const retryKey = sanitizeString(readSetting('retryKey', 'bindRetry'), defaultSettings.retryKey || 'r', 15).toLowerCase();
  const skipIntroKey = sanitizeString(readSetting('skipIntroKey', 'bindSkipIntro'), defaultSettings.skipIntroKey || 'enter', 15).toLowerCase();
  const reservedGameplayKeys = new Set(['tab', 'f6', startKey, backKey, pauseKey, retryKey, skipIntroKey]);
  const keyBindings: KeyBindings = {};
  const rawKeyBindings = readSetting('keyBindings', 'bindings');
  const rawBindings = isRecord(rawKeyBindings) ? rawKeyBindings : {};
  for (const rawKeyCount of Object.keys(rawBindings)) {
      const numKey = Number(rawKeyCount);
      const rawBinding = rawBindings[rawKeyCount] ?? rawBindings[String(numKey)];
       if (isSupportedKeyCount(numKey) && Array.isArray(rawBinding)) {
        keyBindings[numKey] = rawBinding
          .slice(0, numKey)
          .map((binding: unknown) => {
            if (typeof binding !== 'string') return '';
             // A literal space is the intentional center-lane binding in odd key modes.
             const clean = binding === ' ' ? binding : binding.trim();
            if (clean.length > 10) return clean.slice(0, 10);
            return reservedGameplayKeys.has(clean.toLowerCase()) ? '' : clean;
          });
    }
  }

  for (const keyCount of SUPPORTED_KEY_COUNTS) {
    if (!keyBindings[keyCount] || !Array.isArray(keyBindings[keyCount]) || keyBindings[keyCount].length !== keyCount) {
      const defaultBindings = defaultSettings.keyBindings[keyCount];
      keyBindings[keyCount] = defaultBindings ? [...defaultBindings] : [];
    }
  }

  const selectedMods = sanitizeGameplayMods(settings.selectedMods);

  const customSkinColors: string[] = [];
  if (Array.isArray(settings.customSkinColors)) {
    for (const color of settings.customSkinColors) {
      customSkinColors.push(validateStringColor(color, '#ffffff'));
    }
  } else {
    customSkinColors.push(...(defaultSettings.customSkinColors || []));
  }
  const sanitizeLanePalettes = (value: unknown, fallback: Record<number, string[]> = {}) => {
    const result: Record<number, string[]> = {};
    if (!value || typeof value !== 'object') return fallback;
    for (const keyCount of SUPPORTED_KEY_COUNTS) {
      const colors = (value as Record<string, unknown>)[keyCount];
      if (Array.isArray(colors) && colors.length === keyCount) {
        result[keyCount] = colors.map(color => validateStringColor(color, '#ffffff'));
      } else if (fallback[keyCount]) {
        result[keyCount] = [...fallback[keyCount]];
      }
    }
    return result;
  };

  return {
    scrollSpeed: Math.round(clamp(settings.scrollSpeed, SCROLL_SPEED_MIN, SCROLL_SPEED_MAX, defaultSettings.scrollSpeed) * 10) / 10,
    lockScrollSpeedDuringPlay: settings.lockScrollSpeedDuringPlay !== undefined ? Boolean(settings.lockScrollSpeedDuringPlay) : (defaultSettings.lockScrollSpeedDuringPlay ?? true),
    audioOffsetMs: clamp(readSetting('audioOffsetMs', 'audioOffset'), -1000, 1000, defaultSettings.audioOffsetMs),
    visualOffsetMs: clamp(readSetting('visualOffsetMs', 'visualOffset'), -1000, 1000, defaultSettings.visualOffsetMs),
    hitsoundVolume: clamp(settings.hitsoundVolume, 0, 1, defaultSettings.hitsoundVolume),
    musicVolume: clamp(settings.musicVolume, 0, 1, defaultSettings.musicVolume),
    previewVolume: clamp(settings.previewVolume, 0, 1, defaultSettings.previewVolume),
    launchMusicVolume: clamp(settings.launchMusicVolume, 0, 1, defaultSettings.launchMusicVolume),
    masterVolume: clamp(settings.masterVolume, 0, 1, defaultSettings.masterVolume),
    defaultKeyCount: clamp(readSetting('defaultKeyCount', 'keyMode'), MIN_KEY_COUNT, MAX_KEY_COUNT, defaultSettings.defaultKeyCount),
    keyBindings: keyBindings,
    scrollUpwards: Boolean(readSetting('scrollUpwards', 'upsurfaceNoteMode')),
    backgroundVideoOpacity: 1.0,
    gameplayBackgroundDim: clamp(readSetting('gameplayBackgroundDim', 'backgroundDim'), 0, 1, defaultSettings.gameplayBackgroundDim),
    songSelectBackgroundDim: clamp(settings.songSelectBackgroundDim, 0, 1, defaultSettings.songSelectBackgroundDim ?? 0),
    songSelectBackgroundDisabled: settings.songSelectBackgroundDisabled !== undefined
      ? Boolean(settings.songSelectBackgroundDisabled)
      : (defaultSettings.songSelectBackgroundDisabled ?? false),
    backgroundVideoDisabled: Boolean(readSetting('backgroundVideoDisabled', 'disableVideo')),
    backgroundVideoOffsetMs: clamp(readSetting('backgroundVideoOffsetMs', 'videoOffset'), -10000, 10000, defaultSettings.backgroundVideoOffsetMs || 0),
    renderPixelRatio: sanitizeRenderPixelRatioSetting(settings, defaultSettings),
    skinId: (() => {
      const rawSkinId = typeof settings.skinId === 'string' ? settings.skinId : '';
      const oskMatch = rawSkinId.match(/^osk:([a-zA-Z0-9_-]{1,280})$/);
      if (oskMatch) return 'osk:' + oskMatch[1];
      return sanitizeString(settings.skinId, defaultSettings.skinId || 'argon');
    })(),
    customSkinColors: customSkinColors,
    customSkinName: settings.customSkinName ? sanitizeString(settings.customSkinName, 'custom', 30) : undefined,
    barSkinStyle: (() => { const style = readSetting('barSkinStyle', 'squareRenderStyle'); return style === 'rhythmplus-dynamic'
      ? 'rhythmplus-dynamic' as const
      : style === 'rhythmplus'
        ? 'rhythmplus' as const
        : style === 'triangles' ? 'triangles' as const : undefined; })(),
    laneColorsByKeyCount: sanitizeLanePalettes(readSetting('laneColorsByKeyCount', 'receptorColorsByKeyCount'), defaultSettings.laneColorsByKeyCount),
    judgementOpacity: clamp(settings.judgementOpacity, 0, 1, defaultSettings.judgementOpacity || 1.0),
    judgementSize: clamp(settings.judgementSize, 0.1, 1.0, defaultSettings.judgementSize || 0.5),
    judgementPositionY: clamp(settings.judgementPositionY, 20, 85, defaultSettings.judgementPositionY || 50),
    comboPositionY: clamp(settings.comboPositionY, 5, 85, defaultSettings.comboPositionY || 30),
    laneSeparatorOpacity: clamp(settings.laneSeparatorOpacity, 0, 1, defaultSettings.laneSeparatorOpacity || 0.30),
     playfieldWidthPercent: clamp(settings.playfieldWidthPercent, PLAYFIELD_WIDTH_MIN, PLAYFIELD_WIDTH_MAX, Math.max(PLAYFIELD_WIDTH_MIN, Math.min(PLAYFIELD_WIDTH_MAX, defaultSettings.playfieldWidthPercent || 15))),
    selectedMods: selectedMods,
    startKey,
    backKey,
    pauseKey,
    retryKey,
    skipIntroKey,
      compensateOutputLatency: settings.compensateOutputLatency !== undefined ? Boolean(settings.compensateOutputLatency) : (defaultSettings.compensateOutputLatency ?? false),
      applyBeatmapScrollVelocity: readSetting('applyBeatmapScrollVelocity', 'enableMapSV') !== undefined ? Boolean(readSetting('applyBeatmapScrollVelocity', 'enableMapSV')) : true,
    showMeasureLines: readSetting('showMeasureLines', 'showBarLines') !== undefined ? Boolean(readSetting('showMeasureLines', 'showBarLines')) : (defaultSettings.showMeasureLines ?? true),
    enableSongPreview: settings.enableSongPreview !== undefined ? Boolean(settings.enableSongPreview) : true,
    showFpsCounter: Boolean(settings.showFpsCounter),
    uncappedMenuMotion: Boolean(settings.uncappedMenuMotion),
    showPenarDuringPlay: settings.showPenarDuringPlay !== undefined ? Boolean(settings.showPenarDuringPlay) : (defaultSettings.showPenarDuringPlay ?? true),
    localDisplayName: sanitizeDisplayName(settings.localDisplayName, '', 32),
    difficultyAdjust: isRecord(settings.difficultyAdjust)
      ? {
          overallDifficulty: settings.difficultyAdjust.overallDifficulty !== undefined
            ? clamp(settings.difficultyAdjust.overallDifficulty, 0, 10, 8)
            : undefined,
          healthDrainRate: (settings.difficultyAdjust.healthDrainRate ?? (settings.difficultyAdjust as Record<string, unknown>).hpDrainRate) !== undefined
            ? clamp(settings.difficultyAdjust.healthDrainRate ?? (settings.difficultyAdjust as Record<string, unknown>).hpDrainRate, 0, 10, 8)
            : undefined,
        }
      : undefined,
  };
}

/**
 * Validates and sanitizes a history record loaded from local storage.
 * Ensures strip/clamp of values and removes potential dangerous blob URLs.
 */
export function sanitizeHistoryRecord(rawRecord: unknown, defaultSettings: GameSettings, availableBeatmaps: Beatmap[] = [], opts: { allowFailed?: boolean } = {}): PlayHistoryRecord | null {
  if (!isRecord(rawRecord)) return null;
  const record = rawRecord;
  if (record.holdRulesVersion !== undefined && record.holdRulesVersion !== 3) return null;
  const importMode = Boolean(opts.allowFailed) || record.replaySource === 'imported';

  const clamp = (val: unknown, min: number, max: number, fallback: number): number => {
    const num = Number(val);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, num));
  };

  const sanitizeString = (val: unknown, maxLength = 100): string => {
    if (typeof val !== 'string') return '';
    let cleaned = val.replace(/blob:/gi, '').replace(/javascript:/gi, '');
    cleaned = cleaned.replace(/[^a-zA-Z0-9_\-\s.#:()]/g, '').trim();
    if (cleaned.length > maxLength) return cleaned.slice(0, maxLength);
    return cleaned;
  };

  const sanitizeDisplayText = (val: unknown, maxLength = 100): string => {
    if (typeof val !== 'string') return '';
    let cleaned = val.replace(/blob:/gi, '').replace(/javascript:/gi, '');
    cleaned = cleaned.replace(/[^\p{L}\p{N}_\-\s.#:()]/gu, '').trim();
    if (cleaned.length > maxLength) return cleaned.slice(0, maxLength);
    return cleaned;
  };

  const scoreInput: UnknownRecord | null = isRecord(record.scoreState) ? record.scoreState : null;
  const legacyTopLevel = (name: string): unknown => (record as UnknownRecord)[name];
  // Legacy records predating scoreState must survive load: synthesize a minimal
  // scoreState from top-level score/accuracy/maxCombo instead of dropping the
  // whole play (which the App load effect would then persist as a deletion).
  const effectiveScoreInput: UnknownRecord = scoreInput ?? {
    score: legacyTopLevel('score'),
    combo: legacyTopLevel('maxCombo'),
    maxCombo: legacyTopLevel('maxCombo'),
    health: 0,
    greatCount: 0,
    perfectCount: 0,
    goodCount: 0,
    okCount: 0,
    mehCount: 0,
    missCount: 0,
    accuracy: legacyTopLevel('accuracy'),
    completed: !Boolean((record as UnknownRecord).failed ?? (record as UnknownRecord).isFailed),
    failed: Boolean((record as UnknownRecord).failed ?? (record as UnknownRecord).isFailed),
    recordId: (record as UnknownRecord).id,
    hitErrorSampleCount: 0,
    columnJudgements: [],
  };

  const scoreState: ScoreState = {
    score: clamp(effectiveScoreInput.score, 0, 1000000000, 0),
    combo: clamp(effectiveScoreInput.combo, 0, 100000, 0),
    maxCombo: clamp(effectiveScoreInput.maxCombo, 0, 100000, 0),
    health: clamp(effectiveScoreInput.health !== undefined ? effectiveScoreInput.health : effectiveScoreInput.hp, 0, 100, 0),
    greatCount: clamp(typeof effectiveScoreInput.marvelousCount === 'number' ? effectiveScoreInput.perfectCount : effectiveScoreInput.greatCount, 0, 100000, 0),
    perfectCount: clamp(typeof effectiveScoreInput.marvelousCount === 'number' ? effectiveScoreInput.marvelousCount : effectiveScoreInput.perfectCount, 0, 100000, 0),
    goodCount: clamp(typeof effectiveScoreInput.marvelousCount === 'number' ? effectiveScoreInput.greatCount : effectiveScoreInput.goodCount, 0, 100000, 0),
    okCount: clamp(typeof effectiveScoreInput.marvelousCount === 'number' ? effectiveScoreInput.goodCount : effectiveScoreInput.okCount, 0, 100000, 0),
    mehCount: clamp(typeof effectiveScoreInput.marvelousCount === 'number' ? effectiveScoreInput.badCount : effectiveScoreInput.mehCount, 0, 100000, 0),
    missCount: clamp(effectiveScoreInput.missCount, 0, 100000, 0),
    accuracy: clamp(effectiveScoreInput.accuracy, 0, 100, 0),
    completed: Boolean(effectiveScoreInput.completed),
    failed: Boolean(effectiveScoreInput.failed),
    recordId: sanitizeString(effectiveScoreInput.recordId, 50),
    unstableRate: null,
    hitErrorSampleCount: clamp(effectiveScoreInput.hitErrorSampleCount, 0, 100000, 0),
    columnJudgements: [],
  };

  if (typeof effectiveScoreInput.unstableRate === 'number' && Number.isFinite(effectiveScoreInput.unstableRate) && effectiveScoreInput.unstableRate >= 0) {
    scoreState.unstableRate = clamp(effectiveScoreInput.unstableRate, 0, 10000, 0);
  }

  const rawKeyCount = Number(record.keyCount);
  const keyCount = isSupportedKeyCount(rawKeyCount) ? rawKeyCount : 4;
  const columnJudgements: ColumnJudgementCounts[] = [];
  if (Array.isArray(effectiveScoreInput.columnJudgements)) {
    for (const item of effectiveScoreInput.columnJudgements) {
      if (isRecord(item)) {
        const colIndex = clamp(item.column, 0, keyCount - 1, -1);
        if (colIndex >= 0) {
          columnJudgements.push({
              column: colIndex,
              perfectCount: clamp(typeof item.marvelousCount === 'number' ? item.marvelousCount : item.perfectCount, 0, 100000, 0),
              greatCount: clamp(typeof item.marvelousCount === 'number' ? item.perfectCount : item.greatCount, 0, 100000, 0),
              goodCount: clamp(typeof item.marvelousCount === 'number' ? item.greatCount : item.goodCount, 0, 100000, 0),
              okCount: clamp(typeof item.marvelousCount === 'number' ? item.goodCount : item.okCount, 0, 100000, 0),
              mehCount: clamp(typeof item.marvelousCount === 'number' ? item.badCount : item.mehCount, 0, 100000, 0),
              missCount: clamp(item.missCount, 0, 100000, 0),
          });
        }
      }
    }
  }
  scoreState.columnJudgements = columnJudgements;

  if (Array.isArray(effectiveScoreInput.progressionSamples)) {
    const progressionSamples: ScoreState['progressionSamples'] = [];
    for (const item of effectiveScoreInput.progressionSamples) {
      if (!isRecord(item)) continue;
      const timeMs = Number(item.timeMs);
      const score = Number(item.score);
      const combo = Number(item.combo);
      const accuracy = Number(item.accuracy);
      if (!Number.isFinite(timeMs) || !Number.isFinite(score) || !Number.isFinite(combo) || !Number.isFinite(accuracy)) continue;
      progressionSamples.push({
        timeMs: clamp(timeMs, 0, 10000000, 0),
        score: clamp(score, 0, 1000000000, 0),
        combo: clamp(combo, 0, 100000, 0),
        accuracy: clamp(accuracy, 0, 100, 0),
      });
      if (progressionSamples.length >= 4000) break;
    }
    progressionSamples.sort((a, b) => a.timeMs - b.timeMs);
    if (progressionSamples.length > 0) scoreState.progressionSamples = progressionSamples;
  }

  if (effectiveScoreInput.isAutoplay !== undefined) {
    scoreState.isAutoplay = Boolean(effectiveScoreInput.isAutoplay);
  }

  if (isRecord(effectiveScoreInput.penar)) {
    const rawPenar = effectiveScoreInput.penar;
    scoreState.penar = {
      total: typeof rawPenar.total === 'number' && Number.isFinite(rawPenar.total) ? clamp(rawPenar.total, 0, 100000, 0) : null,
      version: sanitizeString(rawPenar.version, 50) || 'penar-stub-0',
      starRating: typeof rawPenar.starRating === 'number' && Number.isFinite(rawPenar.starRating) ? clamp(rawPenar.starRating, 0, 50, 0) : null,
      accuracy: clamp(rawPenar.accuracy, 0, 100, 0),
      maxCombo: clamp(rawPenar.maxCombo, 0, 100000, 0),
      missCount: clamp(rawPenar.missCount, 0, 100000, 0),
      mods: Array.isArray(rawPenar.mods)
        ? rawPenar.mods.filter((m): m is string => typeof m === 'string').map(m => sanitizeString(m, 10)).slice(0, 20)
        : [],
    };
  } else if (effectiveScoreInput.penar === null) {
    scoreState.penar = null;
  }

  const replayFrames: ReplayFrame[] = [];
  if (Array.isArray(record.replayFrames)) {
    // Never drop a whole play because of frame payload issues: skip malformed
    // frames so the score survives. There is no frame-count cap; the input is
    // already bounded by the file/JSON size before it reaches this loop.
    // A record with zero usable frames is still a valid score entry (watch
    // affordances already gate on `replayFrames.length > 0`).
    const framesByTime = new Map<number, ReplayFrame>();
    for (const frame of record.replayFrames) {
      if (!isRecord(frame) || !Array.isArray(frame.keysPressed)) {
        continue;
      }
      const rawKeys = frame.keysPressed;
      if (rawKeys.length !== keyCount || !rawKeys.every((key): key is boolean => typeof key === 'boolean')) {
        continue;
      }
      const keysPressed = Array.from({ length: keyCount }, (_, index) => rawKeys[index] === true);
      const timeMs = Number(frame.timeMs !== undefined ? frame.timeMs : frame.time);
      if (!Number.isFinite(timeMs) || timeMs < 0 || timeMs > 10000000) {
        continue;
      }
      framesByTime.set(timeMs, { timeMs, keysPressed });
    }
    const sortedTimesMs = Array.from(framesByTime.keys()).sort((a, b) => a - b);
    for (const timeMs of sortedTimesMs) {
      const frame = framesByTime.get(timeMs);
      if (frame) replayFrames.push(frame);
    }
  } else if (record.replayFrames != null) {
    // Corrupted non-array payload: coerce to unscored-frames rather than
    // deleting the whole play.
  }

  const recordedSettings = record.recordedSettings
    ? sanitizeSettings(record.recordedSettings, defaultSettings)
    : undefined;

  const mods = sanitizeGameplayMods(record.mods);
  const isNoFail = mods.some(mod => mod.toUpperCase() === 'NF');
  if ((Boolean(record.failed ?? record.isFailed) || scoreState.failed) && !isNoFail && !importMode) {
    return null;
  }
  if (isNoFail) {
    scoreState.failed = false;
  } else if (importMode && (Boolean(record.failed ?? record.isFailed) || scoreState.failed)) {
    scoreState.failed = true;
  }

  const baseCleaned: PlayHistoryRecord = {
    id: sanitizeString(record.id, 50),
    timestamp: clamp(record.timestamp, 0, 2000000000000, Date.now()),
    beatmapId: sanitizeString(record.beatmapId, 100),
    beatmapTitle: sanitizeDisplayText(record.beatmapTitle, 100),
    beatmapArtist: sanitizeDisplayText(record.beatmapArtist, 100),
    keyCount,
    score: clamp(record.score, 0, 1000000000, 0),
    accuracy: clamp(record.accuracy, 0, 100, 0),
    maxCombo: clamp(record.maxCombo, 0, 100000, 0),
    grade: sanitizeString(record.grade, 5),
    failed: isNoFail ? false : Boolean(record.failed ?? record.isFailed),
    scoreState,
    replayFrames,
    recordedSettings,
    mods,
    // Preserve existing v2/v3 fields if already populated
    schemaVersion: typeof record.schemaVersion === 'number' ? record.schemaVersion : undefined,
    username: sanitizeDisplayText((record as UnknownRecord).username ?? record.playedBy, 80) || 'guest-local',
    beatmapStatus: normalizeBeatmapStatus((record as UnknownRecord).beatmapStatus) ?? undefined,
    beatmapID: typeof (record as UnknownRecord).beatmapID === 'number' && Number.isInteger((record as UnknownRecord).beatmapID as number) ? ((record as UnknownRecord).beatmapID as number) : undefined,
    beatmapsetID: typeof (record as UnknownRecord).beatmapsetID === 'number' && Number.isInteger((record as UnknownRecord).beatmapsetID as number) ? ((record as UnknownRecord).beatmapsetID as number) : undefined,
    rhythmManiaID: typeof (record as UnknownRecord).rhythmManiaID === 'string'
      ? sanitizeString(String((record as UnknownRecord).rhythmManiaID), 256) || undefined
      : undefined,
    replaySource: isReplaySource(record.replaySource) ? record.replaySource : undefined,
    catalogSetId: typeof record.catalogSetId === 'string'
      ? sanitizeString(record.catalogSetId, 128) || undefined
      : record.catalogSetId === null
        ? null
        : (typeof (record as UnknownRecord).sourceSetId === 'number' && Number.isFinite((record as UnknownRecord).sourceSetId as number)
          ? `osuapi_${(record as UnknownRecord).sourceSetId}`
          : undefined),
    catalogMapId: typeof record.catalogMapId === 'string'
      ? sanitizeString(record.catalogMapId, 128) || undefined
      : record.catalogMapId === null ? null : undefined,
    chartRevisionId: typeof record.chartRevisionId === 'string'
      ? sanitizeString(record.chartRevisionId, 256) || undefined
      : record.chartRevisionId === null ? null : undefined,
    checksum: typeof record.checksum === 'string' && /^[a-f0-9]{32}$|^[a-f0-9]{64}$/i.test(record.checksum.trim())
      ? record.checksum.trim().slice(0, 128)
      : undefined,
    checksumAlgorithm: record.checksumAlgorithm === 'md5' || record.checksumAlgorithm === 'sha256' ? record.checksumAlgorithm : undefined,
    beatmapHash: typeof record.beatmapHash === 'string' ? sanitizeString(record.beatmapHash, 128) || undefined : undefined,
    uploadEligibility: isUploadEligibility(record.uploadEligibility) ? record.uploadEligibility : undefined,
    uploadStatus: isUploadStatus(record.uploadStatus) ? record.uploadStatus : undefined,
    isServerCatalogMap: typeof record.isServerCatalogMap === 'boolean' ? record.isServerCatalogMap : undefined,
    holdRulesVersion: record.holdRulesVersion === undefined || record.holdRulesVersion === 3 ? 3 : undefined,
    sourceSetId: typeof (record as UnknownRecord).sourceSetId === 'number' && Number.isFinite((record as UnknownRecord).sourceSetId as number) ? (record as UnknownRecord).sourceSetId as number : null,
    sourceChartId: typeof (record as UnknownRecord).sourceChartId === 'number' && Number.isFinite((record as UnknownRecord).sourceChartId as number) ? (record as UnknownRecord).sourceChartId as number : null,
    beatmapDifficulty: typeof (record as UnknownRecord).beatmapDifficulty === 'string' ? sanitizeDisplayText(String((record as UnknownRecord).beatmapDifficulty), 100) || undefined : undefined,
    playedBy: typeof (record as UnknownRecord).playedBy === 'string' ? sanitizeDisplayText(String((record as UnknownRecord).playedBy), 80) || null : null,
    clientInfo: sanitizeReplayClientInfo((record as UnknownRecord).clientInfo),
  };

  baseCleaned.scoreState.recordId ||= baseCleaned.id;

  return migrateHistoryRecord(baseCleaned, availableBeatmaps);
}

/**
 * Checks if a URL is a trusted osu! catalog cover served by the official CDN.
 * Only exact-host https://assets.ppy.sh/beatmaps/... URLs are trusted. This
 * allowlist is intentionally narrow: catalog covers are remote images (not
 * executable import media), and the same origin is already used for <img>
 * covers across Song Select, history, and the online catalog.
 */
export function isTrustedCatalogCoverUrl(url: string): boolean {
  if (typeof url !== 'string') return false;
  const value = url.trim();
  if (!value || value.length > MAX_MEDIA_URL_LENGTH) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:'
      && parsed.hostname === 'assets.ppy.sh'
      && parsed.pathname.startsWith('/beatmaps/');
  } catch {
    return false;
  }
}

/**
 * Sanitizes a URL for safe use inside CSS url("...") context.
 * Rejects quotes and parentheses (CSS breakouts). Whitespace in paths is percent-encoded.
 * Allows blob:/same-origin paths via isSafeAssetUrl plus trusted osu! catalog
 * covers via isTrustedCatalogCoverUrl (official assets.ppy.sh CDN only).
 */
export function sanitizeCssUrl(url: string, fallback = ''): string {
  if (!url || typeof url !== 'string') return fallback;

  if (url.includes('"') || url.includes("'") || url.includes('(') || url.includes(')') || url.includes('\\')) {
    console.warn('Security Exception: CSS URL contains injection patterns:', url);
    return fallback;
  }

  // Encode spaces / unsafe path chars for url("...") without rejecting legitimate asset names
  let safe = url;
  try {
    if (url.startsWith('blob:') || url.startsWith('data:')) {
      safe = url;
    } else if (/^https?:\/\//i.test(url)) {
      const u = new URL(url);
      u.pathname = u.pathname.split('/').map(seg => encodeURIComponent(decodeURIComponent(seg))).join('/');
      safe = u.toString();
    } else {
      // relative / absolute path
      const q = url.indexOf('?');
      const h = url.indexOf('#');
      let path = url;
      let suffix = '';
      if (q >= 0 || h >= 0) {
        const cut = [q, h].filter(i => i >= 0).sort((a, b) => a - b)[0];
        path = url.slice(0, cut);
        suffix = url.slice(cut);
      }
      safe = path.split('/').map((seg, i) => {
        if (i === 0 && seg === '') return '';
        try { return encodeURIComponent(decodeURIComponent(seg)); } catch { return encodeURIComponent(seg); }
      }).join('/') + suffix;
    }
  } catch {
    return fallback;
  }

  // Retired menu pictures under /backgrounds/ no longer exist; never request them again.
  if (safe.startsWith('/backgrounds/')) return fallback;

  if (!isSafeAssetUrl(url) && !isSafeAssetUrl(safe)
    && !isTrustedCatalogCoverUrl(url) && !isTrustedCatalogCoverUrl(safe)) {
    console.warn('Security Exception: Unsafe URL blocked in CSS context:', url);
    return fallback;
  }

  return safe;
}
