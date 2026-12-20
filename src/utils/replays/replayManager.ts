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

import { type Beatmap, type BeatmapStatus, type GameSettings, type PlayHistoryRecord, type ReplayClientInfo, type ReplayFrame, type ReplaySource, type ScoreState } from '../../types';
import { sanitizeSavedBeatmap, storageManager } from '../storage/storageManager';
import { computeGradeFromScoreState } from '../../gameplay/mania/ruleset/scoreProcessor';
import { LAZER_HOLD_RULES_VERSION } from '../../gameplay/mania/ruleset/holdNote';
import { sanitizeGameplayMods } from '../scoring/modifiers';
import { isSupportedKeyCount } from '../gameplay/keyCounts';
import { APP_VERSION } from '../../version';

export const CURRENT_REPLAY_SCHEMA_VERSION = 4;

export const RMR_EXTENSION = '.rmr';
export const RMR_MIME_TYPE = 'application/x-rhythm-mania-replay';

export const PLAY_HISTORY_STORAGE_KEY = 'rhythm_mania_v1_play_history';

/**
 * Quota-safe localStorage persistence for play history.
 *
 * History entries carry full replay frames, so a long session can exceed the
 * ~5 MiB localStorage quota. A naive `setItem` then throws QuotaExceededError,
 * the in-memory list diverges from what was persisted, and the newest plays
 * vanish on the next reload (they were never actually saved).
 *
 * This helper instead evicts the oldest records (tail of the newest-first
 * array) until the payload fits, so the newest plays are always preserved and
 * the in-memory state always matches what is on disk. As a last resort a
 * single oversized record keeps its score metadata but drops its heavy replay
 * payload (`replayFrames` / `recordedSettings`) rather than losing the play.
 *
 * Returns the array that was actually persisted. Callers must render/keep the
 * returned value (not the original candidate) to avoid ghost entries.
 */
export function persistPlayHistory(candidate: PlayHistoryRecord[]): PlayHistoryRecord[] {
  if (typeof window === 'undefined' || !window.localStorage) return candidate;
  const readStoredHistory = (): PlayHistoryRecord[] | null => {
    try {
      const raw = window.localStorage.getItem(PLAY_HISTORY_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed as PlayHistoryRecord[];
      return [];
    } catch {
      return null;
    }
  };
  let working = candidate;
  for (;;) {
    try {
      window.localStorage.setItem(PLAY_HISTORY_STORAGE_KEY, JSON.stringify(working));
      return working;
    } catch (e) {
      if (working.length === 0) {
        console.error('Failed to persist cleared play history:', e instanceof Error ? e.message : String(e));
        // Disk still holds the previous value (clear never landed), so return
        // what is actually on disk instead of a memory-only empty list.
        return readStoredHistory() ?? working;
      }
      if (working.length === 1) {
        const only = working[0];
        if (!only) return working;
        const needsStrip = only.replayFrames.length > 0 || only.recordedSettings !== undefined;
        if (needsStrip) {
          const stripped: PlayHistoryRecord = { ...only, replayFrames: [], recordedSettings: undefined };
          try {
            window.localStorage.setItem(PLAY_HISTORY_STORAGE_KEY, JSON.stringify([stripped]));
            console.warn('Play history record exceeded storage quota; kept score without replay frames.');
            return [stripped];
          } catch (stripError) {
            console.error('Failed to persist play history record (even stripped):', stripError instanceof Error ? stripError.message : String(stripError));
            // Stripped record never reached disk: fall back to what is actually
            // stored (previous history) so the new play is dropped instead of
            // becoming a ghost that vanishes on reload.
            return readStoredHistory() ?? [];
          }
        }
        console.error('Failed to persist play history:', e instanceof Error ? e.message : String(e));
        return readStoredHistory() ?? [];
      }
      // Newest-first order: drop the oldest entry and retry.
      working = working.slice(0, working.length - 1);
    }
  }
}

function sanitizeIdString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  let cleaned = value.replace(/blob:/gi, '').replace(/javascript:/gi, '');
  cleaned = cleaned.replace(/[^a-zA-Z0-9_\-\s.#:()]/g, '').trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

/**
 * Display-text sanitizer for song metadata (titles, artists, difficulty,
 * player names). The strict ASCII whitelist in sanitizeIdString wipes CJK /
 * accented titles to "" (breaking replay→beatmap matching and rendering
 * empty rows). Titles are rendered as React text (escaped), never as URLs,
 * so unicode letters/numbers are safe: keep the old ASCII punctuation set
 * but allow any unicode letter/number. Still strips <>/slashes for safety.
 */
function sanitizeDisplayText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  let cleaned = value.replace(/blob:/gi, '').replace(/javascript:/gi, '');
  cleaned = cleaned.replace(/[^\p{L}\p{N}_\-\s.#:()]/gu, '').trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

export function collectClientInfo(): ReplayClientInfo {
  let browser = 'unknown';
  let os = 'unknown';
  const userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const platform = typeof navigator !== 'undefined' ? (navigator.platform || '') : '';
  const language = typeof navigator !== 'undefined' ? (navigator.language || '') : '';
  let timezone = 'UTC';
  let timezoneOffset = 0;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    timezoneOffset = new Date().getTimezoneOffset();
  } catch { /* keep defaults */ }
  if (userAgent) {
    if (/Edg\//.test(userAgent)) browser = 'Edge';
    else if (/OPR|Opera/.test(userAgent)) browser = 'Opera';
    else if (/Chrome\//.test(userAgent) && !/Chromium/.test(userAgent)) browser = 'Chrome';
    else if (/Firefox\//.test(userAgent)) browser = 'Firefox';
    else if (/Safari\//.test(userAgent) && !/Chrome/.test(userAgent)) browser = 'Safari';
    if (/Windows NT/.test(userAgent)) os = 'Windows';
    else if (/Mac OS X/.test(userAgent)) os = 'macOS';
    else if (/Android/.test(userAgent)) os = 'Android';
    else if (/iPhone|iPad|iPod/.test(userAgent)) os = 'iOS';
    else if (/Linux/.test(userAgent)) os = 'Linux';
  }

  return {
    userAgent: userAgent.slice(0, 500),
    browser,
    os,
    platform: platform.slice(0, 80),
    language: language.slice(0, 20),
    timezone: timezone.slice(0, 80),
    timezoneOffset,
    screenWidth: typeof window !== 'undefined' ? window.screen?.width : undefined,
    screenHeight: typeof window !== 'undefined' ? window.screen?.height : undefined,
    appVersion: APP_VERSION.slice(0, 40),
  };
}

/**
 * Validates untrusted client info from an imported/stored replay record.
 * Every field is type-checked and length-capped (matching collectClientInfo),
 * so a malformed record yields null instead of a blindly cast object.
 */
export function sanitizeReplayClientInfo(value: unknown): ReplayClientInfo | null {
  if (!isRecord(value)) return null;
  const textField = (field: unknown, maxLength: number): string =>
    typeof field === 'string' ? field.slice(0, maxLength) : '';
  const screenDimension = (field: unknown): number | undefined =>
    typeof field === 'number' && Number.isFinite(field) && field >= 0 ? Math.floor(field) : undefined;
  return {
    userAgent: textField(value.userAgent, 500),
    browser: textField(value.browser, 80) || 'unknown',
    os: textField(value.os, 80) || 'unknown',
    platform: textField(value.platform, 80),
    language: textField(value.language, 20),
    timezone: textField(value.timezone, 80) || 'UTC',
    timezoneOffset:
      typeof value.timezoneOffset === 'number' && Number.isFinite(value.timezoneOffset)
        ? Math.max(-840, Math.min(840, Math.trunc(value.timezoneOffset)))
        : 0,
    screenWidth: screenDimension(value.screenWidth),
    screenHeight: screenDimension(value.screenHeight),
    appVersion: textField(value.appVersion, 40),
  };
}

/**
 * Fast deterministic hash for beatmap content or metadata.
 */
export function computeBeatmapHash(map: Partial<Beatmap> & { originalContent?: string | undefined }): string {
  if (map.originalContent && map.originalContent.trim().length > 0) {
    return 'fnv_' + hashString(map.originalContent);
  }
  const metaStr = `${map.title || ''}|${map.artist || ''}|${map.creator || ''}|${map.difficulty || ''}|${map.keyCount || 4}|${map.notes?.length || 0}|${map.duration || 0}`;
  return 'meta_' + hashString(metaStr);
}

function hashString(str: string): string {
  let fnvHash = 0x811c9dc5;
  let secondaryHash = 0x243f6a88;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    fnvHash = Math.imul(fnvHash ^ code, 16777619) >>> 0;
    secondaryHash = Math.imul(secondaryHash ^ code, 1540483477) >>> 0;
  }
  return fnvHash.toString(16).padStart(8, '0') + secondaryHash.toString(16).padStart(8, '0');
}

export interface RhythmManiaIdentity {
  beatmapStatus: BeatmapStatus;
  beatmapID: number;
  beatmapsetID: number;
  rhythmManiaID: string;
  checksum?: string | undefined;
  checksumAlgorithm?: 'md5' | 'sha256' | undefined;
  isLocal: boolean;
}

const BEATMAP_STATUSES: readonly BeatmapStatus[] = [
  'ranked', 'approved', 'qualified', 'loved', 'graveyard', 'pending', 'wip', 'local',
];

export function normalizeBeatmapStatus(value: unknown): BeatmapStatus | null {
  if (typeof value !== 'string') return null;
  const status = value.trim().toLowerCase();
  return (BEATMAP_STATUSES as readonly string[]).includes(status) ? status as BeatmapStatus : null;
}

function positiveIntId(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

function cleanChecksumValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const checksum = value.trim().toLowerCase();
  return /^[a-f0-9]{32}$/.test(checksum) || /^[a-f0-9]{64}$/.test(checksum) ? checksum : undefined;
}

function checksumFromString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = value.match(/([a-f0-9]{64}|[a-f0-9]{32})(?![a-f0-9])/i);
  return cleanChecksumValue(match?.[1]);
}

function checksumAlgorithmFor(checksum: string): 'md5' | 'sha256' {
  return checksum.length === 64 ? 'sha256' : 'md5';
}

export function parseRhythmManiaId(value: unknown): { beatmapID: number; beatmapsetID: number; checksum: string } | 'rm_local' | null {
  if (value === 'rm_local') return 'rm_local';
  if (typeof value !== 'string') return null;
  const match = value.match(/^rm_(\d+)_(\d+)_([a-f0-9]{32}|[a-f0-9]{64})$/i);
  if (!match) return null;
  return {
    beatmapID: Number(match[1]),
    beatmapsetID: Number(match[2]),
    checksum: match[3]!.toLowerCase(),
  };
}

export function buildRhythmManiaId(input: {
  beatmapStatus?: BeatmapStatus | string | null | undefined;
  beatmapID?: number | null | undefined;
  beatmapsetID?: number | null | undefined;
  checksum?: string | null | undefined;
}): string {
  const status = normalizeBeatmapStatus(input.beatmapStatus);
  const checksum = cleanChecksumValue(input.checksum);
  const beatmapID = input.beatmapID ?? 0;
  const beatmapsetID = input.beatmapsetID ?? -1;
  if (status === 'local' || !checksum || beatmapID <= 0 || beatmapsetID <= 0) return 'rm_local';
  return `rm_${beatmapID}_${beatmapsetID}_${checksum}`;
}

function localIdentity(checksum?: string, checksumAlgorithm?: 'md5' | 'sha256'): RhythmManiaIdentity {
  return {
    beatmapStatus: 'local',
    beatmapID: 0,
    beatmapsetID: -1,
    rhythmManiaID: 'rm_local',
    checksum,
    checksumAlgorithm: checksumAlgorithm ?? (checksum ? checksumAlgorithmFor(checksum) : undefined),
    isLocal: true,
  };
}

/** Identity for a concrete chart object (downloaded, catalogued, or local). */
export function getBeatmapRhythmManiaIdentity(beatmap: Beatmap | null | undefined): RhythmManiaIdentity {
  if (!beatmap) return localIdentity();
  const converted = beatmap.id.includes('_converted_');
  const setFromCatalog = positiveIntId(beatmap.sourceSetId)
    ?? positiveIntId(String(beatmap.catalogSetId || '').match(/^osuapi_(\d+)$/)?.[1]);
  const chartFromRevision = String(beatmap.chartRevisionId || beatmap.catalogMapId || '').match(/^osuapi_(\d+)_b(\d+)_/i);
  const beatmapsetID = setFromCatalog ?? positiveIntId(chartFromRevision?.[1]) ?? 0;
  const beatmapID = positiveIntId(beatmap.sourceChartId) ?? positiveIntId(chartFromRevision?.[2]) ?? 0;
  const checksum = cleanChecksumValue(beatmap.checksum)
    ?? cleanChecksumValue(beatmap.checksumMd5)
    ?? cleanChecksumValue(beatmap.checksumSha256)
    ?? checksumFromString(beatmap.catalogMapId)
    ?? checksumFromString(beatmap.chartRevisionId)
    ?? checksumFromString(beatmap.id);
  const checksumAlgorithm = beatmap.checksumAlgorithm ?? (checksum ? checksumAlgorithmFor(checksum) : undefined);
  const hasOnlineOrigin = Boolean(beatmap.isServerMap || beatmap.catalogSetId || beatmap.catalogMapId || beatmap.chartRevisionId);
  if (converted || !hasOnlineOrigin || beatmapID <= 0 || beatmapsetID <= 0 || !checksum) {
    return localIdentity(checksum, checksumAlgorithm);
  }
  const beatmapStatus = normalizeBeatmapStatus(beatmap.rankStatus) ?? 'ranked';
  return {
    beatmapStatus,
    beatmapID,
    beatmapsetID,
    rhythmManiaID: buildRhythmManiaId({ beatmapStatus, beatmapID, beatmapsetID, checksum }),
    checksum,
    checksumAlgorithm: checksumAlgorithm ?? checksumAlgorithmFor(checksum),
    isLocal: false,
  };
}

/** Identity for a history record, optionally enriched by its matched chart. */
export function getRecordRhythmManiaIdentity(
  record: Partial<PlayHistoryRecord>,
  beatmap?: Beatmap | null | undefined,
): RhythmManiaIdentity {
  const recordIdentity = record.rhythmManiaID;
  const parsed = parseRhythmManiaId(recordIdentity);
  const fromBeatmap = beatmap ? getBeatmapRhythmManiaIdentity(beatmap) : null;
  const hasExplicitIdentity = Boolean(
    record.beatmapStatus || record.beatmapID || record.beatmapsetID || recordIdentity,
  );
  if (fromBeatmap && !hasExplicitIdentity) return fromBeatmap;

  const converted = typeof record.beatmapId === 'string' && record.beatmapId.includes('_converted_');
  const setFromCatalog = positiveIntId(record.sourceSetId)
    ?? positiveIntId(String(record.catalogSetId || '').match(/^osuapi_(\d+)$/)?.[1]);
  const chartFromRevision = String(record.chartRevisionId || record.catalogMapId || record.beatmapId || '').match(/^osuapi_(\d+)_b(\d+)_/i);
  const beatmapsetID = positiveIntId(record.beatmapsetID)
    ?? (parsed === 'rm_local' ? null : parsed?.beatmapsetID)
    ?? setFromCatalog
    ?? positiveIntId(chartFromRevision?.[1])
    ?? fromBeatmap?.beatmapsetID
    ?? 0;
  const beatmapID = positiveIntId(record.beatmapID)
    ?? (parsed === 'rm_local' ? null : parsed?.beatmapID)
    ?? positiveIntId(record.sourceChartId)
    ?? positiveIntId(chartFromRevision?.[2])
    ?? fromBeatmap?.beatmapID
    ?? 0;
  const checksum = cleanChecksumValue(record.checksum)
    ?? (parsed !== null && parsed !== 'rm_local' ? parsed.checksum : undefined)
    ?? checksumFromString(record.catalogMapId)
    ?? checksumFromString(record.chartRevisionId)
    ?? checksumFromString(record.beatmapId)
    ?? fromBeatmap?.checksum;
  const explicitStatus = normalizeBeatmapStatus(record.beatmapStatus);
  const hasOnlineOrigin = Boolean(
    explicitStatus && explicitStatus !== 'local',
  ) || Boolean(record.isServerCatalogMap || parsed || record.catalogSetId || record.sourceSetId || record.sourceChartId);
  if (converted || explicitStatus === 'local' || !hasOnlineOrigin || beatmapID <= 0 || beatmapsetID <= 0 || !checksum) {
    return localIdentity(checksum, record.checksumAlgorithm ?? (checksum ? checksumAlgorithmFor(checksum) : undefined));
  }
  const beatmapStatus = explicitStatus ?? (fromBeatmap && !fromBeatmap.isLocal ? fromBeatmap.beatmapStatus : 'ranked');
  return {
    beatmapStatus,
    beatmapID,
    beatmapsetID,
    rhythmManiaID: buildRhythmManiaId({ beatmapStatus, beatmapID, beatmapsetID, checksum }),
    checksum,
    checksumAlgorithm: record.checksumAlgorithm ?? checksumAlgorithmFor(checksum),
    isLocal: false,
  };
}

export function resolveRecordUsername(record: Pick<PlayHistoryRecord, 'username' | 'playedBy'>): string {
  return sanitizeDisplayText(record.username, 80)
    || sanitizeDisplayText(record.playedBy, 80)
    || 'guest-local';
}

export interface CatalogIdentityInfo {
  catalogSetId: string | null;
  catalogMapId: string | null;
  chartRevisionId: string | null;
  isServerCatalogMap: boolean;
}

/**
 * Resolves catalog set ID, catalog map ID, and server map boolean for a given beatmap.
 */
export function determineCatalogIdentity(beatmap: Beatmap | null, beatmapId: string): CatalogIdentityInfo {
  const chartRevisionId = beatmap?.chartRevisionId || null;
  // Converted K-mod charts no longer match the registered server revision.
  const isServer = Boolean(chartRevisionId && beatmap?.isServerMap && !beatmapId.includes('_converted_'));

  if (!isServer) {
    return {
      catalogSetId: null,
      catalogMapId: null,
      chartRevisionId: null,
      isServerCatalogMap: false,
    };
  }

  const catalogSetId = beatmap?.catalogSetId || null;

  const catalogMapId = beatmap?.catalogMapId || beatmapId || null;

  return {
    catalogSetId,
    catalogMapId,
    chartRevisionId,
    isServerCatalogMap: true,
  };
}

/**
 * Compact snapshot stored per play. Full GameSettings carries large key
 * Key bindings + per-key palettes (~KBs per record) that are never needed for
 * replay playback (frames are already recorded; volumes resolve from live
 * settings). Storing them bloats every record and pushes history into quota
 * eviction much earlier, deleting older plays. Keep only replay-relevant
 * fields so more plays fit before oldest-first eviction kicks in.
 */
function compactRecordedSettings(settings: GameSettings): Partial<GameSettings> {
  const { keyBindings: _bindings, laneColorsByKeyCount: _palettes, ...rest } = settings as GameSettings & {
    keyBindings?: unknown;
    laneColorsByKeyCount?: unknown | undefined;
  };
  void _bindings;
  void _palettes;
  return { ...rest };
}

/**
 * Factory helper to create a fresh PlayHistoryRecord.
 * Replays stay local-only; there is no ranked upload path.
 */
export function createPlayHistoryRecord(params: {
  id: string;
  timestamp: number;
  beatmap: Beatmap;
  scoreState: ScoreState;
  replayFrames: ReplayFrame[];
  recordedSettings?: GameSettings;
  mods?: string[] | undefined;
  replaySource?: ReplaySource;
  holdRules?: { holdRulesVersion: 3 };
}): PlayHistoryRecord {
  const { id, timestamp, beatmap, scoreState, replayFrames, recordedSettings, mods, replaySource = 'guest-local' } = params;
  
  const catalogInfo = determineCatalogIdentity(beatmap, beatmap.id);
  const hash = beatmap.beatmapHash || computeBeatmapHash(beatmap);

  const grade = computeGradeFromScoreState(scoreState);

  const sourceSetId = typeof beatmap.sourceSetId === 'number' ? beatmap.sourceSetId : (
    catalogInfo.catalogSetId ? Number(catalogInfo.catalogSetId.replace(/^osuapi_/, '')) || null : null);
  const sourceChartId = typeof beatmap.sourceChartId === 'number' ? beatmap.sourceChartId : null;
  const identity = getBeatmapRhythmManiaIdentity(beatmap);
  const username = sanitizeDisplayText(recordedSettings?.localDisplayName, 80) || 'guest-local';
  return {
    id,
    timestamp,
    beatmapId: beatmap.id,
    beatmapTitle: beatmap.title,
    beatmapArtist: beatmap.artist,
    keyCount: beatmap.keyCount,
    score: scoreState.score,
    accuracy: scoreState.accuracy,
    maxCombo: scoreState.maxCombo,
    grade,
    failed: Boolean(scoreState.failed),
    scoreState: { ...scoreState, recordId: id },
    replayFrames,
    recordedSettings: recordedSettings ? compactRecordedSettings(recordedSettings) : undefined,
    mods: mods ? [...mods] : [],

    schemaVersion: CURRENT_REPLAY_SCHEMA_VERSION,
    username,
    beatmapStatus: identity.beatmapStatus,
    beatmapID: identity.beatmapID,
    beatmapsetID: identity.beatmapsetID,
    rhythmManiaID: identity.rhythmManiaID,
    replaySource,
    catalogSetId: catalogInfo.catalogSetId,
    catalogMapId: catalogInfo.catalogMapId,
    chartRevisionId: catalogInfo.chartRevisionId,
    checksum: identity.checksum ?? beatmap.checksum,
    checksumAlgorithm: identity.checksumAlgorithm ?? beatmap.checksumAlgorithm,
    beatmapHash: hash,
    uploadEligibility: 'ineligible_local_map',
    uploadStatus: 'local_only',
    isServerCatalogMap: catalogInfo.isServerCatalogMap,
    holdRulesVersion: LAZER_HOLD_RULES_VERSION,
    sourceSetId,
    sourceChartId,
    beatmapDifficulty: beatmap.difficulty,
    playedBy: null,
    clientInfo: collectClientInfo(),
  };
}

/**
 * Migrates legacy unversioned or v1/v2 records to the current schema.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function getHoldRulesInfo(record: Record<string, unknown> | null | undefined): { holdRulesVersion: 3 } | null {
  if (record?.holdRulesVersion === undefined) return { holdRulesVersion: LAZER_HOLD_RULES_VERSION };
  return record.holdRulesVersion === LAZER_HOLD_RULES_VERSION
    ? { holdRulesVersion: LAZER_HOLD_RULES_VERSION }
    : null;
}

export function hasCatalogIdentity(beatmap: Beatmap | null): boolean {
  return Boolean(beatmap?.catalogSetId && beatmap.catalogMapId && beatmap.chartRevisionId);
}

export function migrateHistoryRecord(rawRecord: unknown, availableBeatmaps: Beatmap[] = []): PlayHistoryRecord | null {
  if (!isRecord(rawRecord)) return null;
  if (rawRecord.holdRulesVersion !== undefined && rawRecord.holdRulesVersion !== LAZER_HOLD_RULES_VERSION) return null;

  const beatmapId = String(rawRecord.beatmapId || '');
  const baseId = beatmapId.includes('_converted_') ? beatmapId.split('_converted_')[0] : beatmapId;
  const matchedMap = availableBeatmaps.find(m => m.id === beatmapId || m.id === baseId);

  const catalogInfo = determineCatalogIdentity(matchedMap || null, beatmapId);
  const hash = typeof rawRecord.beatmapHash === 'string' && rawRecord.beatmapHash
    ? rawRecord.beatmapHash
    : (matchedMap ? computeBeatmapHash(matchedMap) : computeBeatmapHash({
      title: typeof rawRecord.beatmapTitle === 'string' ? rawRecord.beatmapTitle : '',
      artist: typeof rawRecord.beatmapArtist === 'string' ? rawRecord.beatmapArtist : '',
      keyCount: typeof rawRecord.keyCount === 'number' ? rawRecord.keyCount : 4,
    }));

  const replayFrames = Array.isArray(rawRecord.replayFrames) ? rawRecord.replayFrames : [];
  const rawScoreState = isRecord(rawRecord.scoreState) ? rawRecord.scoreState : {};
  const rawMods = sanitizeGameplayMods(rawRecord.mods);
  const isNoFail = rawMods.includes('NF');
  const failed = isNoFail ? false : Boolean((rawRecord.failed ?? rawRecord.isFailed) || rawScoreState.failed);
  const isServerCatalogMap = catalogInfo.isServerCatalogMap || (
    rawRecord.isServerCatalogMap === true &&
    typeof rawRecord.catalogSetId === 'string' &&
    typeof rawRecord.catalogMapId === 'string' &&
    typeof rawRecord.chartRevisionId === 'string' &&
    !beatmapId.includes('_converted_')
  );
  const rawKeyCount = typeof rawRecord.keyCount === 'number' && Number.isInteger(rawRecord.keyCount) && isSupportedKeyCount(rawRecord.keyCount) ? rawRecord.keyCount : 4;
  const rawReplaySource = rawRecord.replaySource === 'guest-local' || rawRecord.replaySource === 'account-local' || rawRecord.replaySource === 'server-remote' || rawRecord.replaySource === 'imported'
    ? rawRecord.replaySource : 'guest-local';
  const recordId = typeof rawRecord.id === 'string' ? sanitizeIdString(rawRecord.id, 50) || `replay_${Date.now()}` : `replay_${Date.now()}`;
  const sourceSetIdValue = typeof rawRecord.sourceSetId === 'number' && Number.isFinite(rawRecord.sourceSetId) ? rawRecord.sourceSetId : null;
  const sourceChartIdValue = typeof rawRecord.sourceChartId === 'number' && Number.isFinite(rawRecord.sourceChartId) ? rawRecord.sourceChartId : null;
  const cleanChecksum = typeof rawRecord.checksum === 'string' && /^[a-f0-9]{32}$|^[a-f0-9]{64}$/i.test(rawRecord.checksum.trim())
    ? rawRecord.checksum.trim().slice(0, 128)
    : undefined;
  const identity = getRecordRhythmManiaIdentity(rawRecord as Partial<PlayHistoryRecord>, matchedMap || null);
  const username = resolveRecordUsername(rawRecord as Pick<PlayHistoryRecord, 'username' | 'playedBy'>);
  return {
    id: recordId,
    timestamp: typeof rawRecord.timestamp === 'number' && Number.isFinite(rawRecord.timestamp) ? rawRecord.timestamp : Date.now(),
    beatmapId: sanitizeIdString(beatmapId, 100),
    beatmapTitle: typeof rawRecord.beatmapTitle === 'string' ? sanitizeDisplayText(rawRecord.beatmapTitle, 100) : '',
    beatmapArtist: typeof rawRecord.beatmapArtist === 'string' ? sanitizeDisplayText(rawRecord.beatmapArtist, 100) : '',
    keyCount: rawKeyCount,
    score: typeof rawRecord.score === 'number' ? rawRecord.score : 0,
    accuracy: typeof rawRecord.accuracy === 'number' ? rawRecord.accuracy : 0,
    maxCombo: typeof rawRecord.maxCombo === 'number' ? rawRecord.maxCombo : 0,
    grade: typeof rawRecord.grade === 'string' ? sanitizeIdString(rawRecord.grade, 5) || 'F' : 'F',
    replayFrames: replayFrames as ReplayFrame[],
    recordedSettings: rawRecord.recordedSettings as PlayHistoryRecord['recordedSettings'],
    mods: rawMods,
    schemaVersion: CURRENT_REPLAY_SCHEMA_VERSION,
    username,
    beatmapStatus: identity.beatmapStatus,
    beatmapID: identity.beatmapID,
    beatmapsetID: identity.beatmapsetID,
    rhythmManiaID: identity.rhythmManiaID,
    replaySource: rawReplaySource,
    catalogSetId: typeof rawRecord.catalogSetId === 'string' ? sanitizeIdString(rawRecord.catalogSetId, 128) || catalogInfo.catalogSetId : rawRecord.catalogSetId === null ? null : catalogInfo.catalogSetId,
    catalogMapId: typeof rawRecord.catalogMapId === 'string' ? sanitizeIdString(rawRecord.catalogMapId, 128) || catalogInfo.catalogMapId : rawRecord.catalogMapId === null ? null : catalogInfo.catalogMapId,
    beatmapHash: typeof hash === 'string' ? sanitizeIdString(hash, 128) : hash,
    uploadEligibility: 'ineligible_local_map',
    failed,
    scoreState: {
      ...rawScoreState,
      // Legacy records stored counts under the shifted osu-stable names
      // (marvelous/perfect/great/good/bad); shift them one tier when present.
      ...(typeof rawScoreState.marvelousCount === 'number' ? {
        perfectCount: rawScoreState.marvelousCount,
        greatCount: rawScoreState.perfectCount,
        goodCount: rawScoreState.greatCount,
        okCount: rawScoreState.goodCount,
        mehCount: rawScoreState.badCount,
      } : {}),
      health: typeof rawScoreState.health === 'number' ? rawScoreState.health : typeof rawScoreState.hp === 'number' ? rawScoreState.hp : 0, failed: failed, recordId: rawScoreState.recordId || recordId } as ScoreState,
    uploadStatus: 'local_only',
     isServerCatalogMap,
    chartRevisionId: typeof rawRecord.chartRevisionId === 'string' ? sanitizeIdString(rawRecord.chartRevisionId, 256) || catalogInfo.chartRevisionId : rawRecord.chartRevisionId === null ? null : catalogInfo.chartRevisionId,
    checksum: cleanChecksum ?? identity.checksum,
    checksumAlgorithm: rawRecord.checksumAlgorithm === 'md5' || rawRecord.checksumAlgorithm === 'sha256' ? rawRecord.checksumAlgorithm : identity.checksumAlgorithm,
    ...(getHoldRulesInfo(rawRecord) || { holdRulesVersion: LAZER_HOLD_RULES_VERSION }),
    sourceSetId: sourceSetIdValue ?? (identity.isLocal ? null : identity.beatmapsetID || (catalogInfo.catalogSetId ? Number(String(catalogInfo.catalogSetId).replace(/^osuapi_/, '')) || null : null)),
    sourceChartId: sourceChartIdValue ?? (identity.isLocal ? null : identity.beatmapID),
    beatmapDifficulty: typeof rawRecord.beatmapDifficulty === 'string' ? sanitizeDisplayText(rawRecord.beatmapDifficulty, 100) || undefined : undefined,
    playedBy: typeof rawRecord.playedBy === 'string' ? sanitizeDisplayText(rawRecord.playedBy, 80) || null : null,
    clientInfo: sanitizeReplayClientInfo(rawRecord.clientInfo),
  };
}

/**
  * Migrates loaded IndexedDB beatmaps to ensure catalog identity, canonical map IDs, and FNV hashes are populated.
  */
export async function migrateAndNormalizeBeatmaps(rawMaps: unknown[]): Promise<{ maps: Beatmap[]; migratedCount: number }> {
  let migratedCount = 0;
  const normalized = await Promise.all(
    rawMaps.map(async (raw) => {
      const map = sanitizeSavedBeatmap(raw);
      if (!map) return null;
      let dirty = false;

      const hasIdentity = hasCatalogIdentity(map);
      const isServer = Boolean(map.isServerMap && hasIdentity);

      if (isServer) {
        const catalogSetId = map.catalogSetId || null;
        if (map.catalogSetId !== catalogSetId) {
          map.catalogSetId = catalogSetId;
          dirty = true;
        }

        if (!map.isServerMap) {
          map.isServerMap = true;
          dirty = true;
        }
      } else if (!hasIdentity) {
        if (map.catalogSetId !== null && map.catalogSetId !== undefined) { map.catalogSetId = null; dirty = true; }
        if (map.catalogMapId !== null && map.catalogMapId !== undefined) { map.catalogMapId = null; dirty = true; }
        if (map.chartRevisionId !== undefined) { map.chartRevisionId = undefined; dirty = true; }
        if (map.isServerMap !== false) { map.isServerMap = false; dirty = true; }
      }

      const hash = map.beatmapHash || computeBeatmapHash(map);
      if (map.beatmapHash !== hash) {
        map.beatmapHash = hash;
        dirty = true;
      }

      const rawCover = isRecord(raw) && typeof raw.coverUrl === 'string' ? raw.coverUrl : undefined;
      if (map.coverUrl && map.coverUrl !== rawCover) {
        dirty = true;
      }

      if (dirty) {
        migratedCount++;
        try {
          await storageManager.saveBeatmap(map);
        } catch (e) {
          console.warn('Failed to persist migrated beatmap record:', e);
        }
      }

      return map;
    })
  );

  return { maps: normalized.filter((map): map is NonNullable<typeof map> => map !== null), migratedCount };
}

export function findMatchingBeatmap(
  rec: {
    beatmapId?: string | null;
    catalogMapId?: string | null | undefined;
    chartRevisionId?: string | null | undefined;
    beatmapHash?: string | null | undefined;
    sourceSetId?: number | null | undefined;
    sourceChartId?: number | null | undefined;
    beatmapID?: number | null | undefined;
    beatmapsetID?: number | null | undefined;
    rhythmManiaID?: string | null | undefined;
    catalogSetId?: string | null | undefined;
    beatmapTitle?: string;
    beatmapArtist?: string;
    beatmapDifficulty?: string | undefined;
    difficultyName?: string;
    keyCount?: number | undefined;
  },
  allBeatmaps: Beatmap[]
): Beatmap | null {
  if (!rec || !allBeatmaps || allBeatmaps.length === 0) return null;

  const baseId = rec.beatmapId?.includes('_converted_') ? rec.beatmapId.split('_converted_')[0] : rec.beatmapId;
  const targetBeatmapID = positiveIntId(rec.beatmapID) ?? positiveIntId(rec.sourceChartId);
  const targetBeatmapsetID = positiveIntId(rec.beatmapsetID) ?? positiveIntId(rec.sourceSetId);

  // 0. `.rmr` v4 identity: exact osu difficulty + set, then canonical rhythmManiaID.
  if (targetBeatmapID && targetBeatmapsetID) {
    const byIds = allBeatmaps.find(b => {
      const identity = getBeatmapRhythmManiaIdentity(b);
      return identity.beatmapID === targetBeatmapID && identity.beatmapsetID === targetBeatmapsetID;
    });
    if (byIds) return byIds;
  }
  const recordIdentity = rec.rhythmManiaID;
  if (recordIdentity && recordIdentity !== 'rm_local') {
    const byRhythmmaniaId = allBeatmaps.find(b => getBeatmapRhythmManiaIdentity(b).rhythmManiaID === recordIdentity);
    if (byRhythmmaniaId) return byRhythmmaniaId;
  }

  // 1. Direct ID / Hash / Revision match (local charts are keyed by beatmapHash here).
  const match = allBeatmaps.find(b =>
    b.id === rec.beatmapId ||
    (baseId && b.id === baseId) ||
    (rec.catalogMapId && b.catalogMapId === rec.catalogMapId) ||
    (rec.chartRevisionId && (b.chartRevisionId === rec.chartRevisionId || b.id === rec.chartRevisionId)) ||
    (rec.beatmapHash && b.beatmapHash === rec.beatmapHash)
  );
  if (match) return match;

  // 2. Source set ID match
  let sourceSetId = targetBeatmapsetID ?? rec.sourceSetId;
  if (!sourceSetId && typeof rec.catalogSetId === 'string') {
    const match = rec.catalogSetId.match(/(\d+)/);
    if (match) sourceSetId = Number(match[1]);
  }
  if (!sourceSetId && typeof rec.beatmapId === 'string') {
    const match = rec.beatmapId.match(/(\d+)/);
    if (match) sourceSetId = Number(match[1]);
  }

  if (sourceSetId && Number.isInteger(sourceSetId) && sourceSetId > 0) {
    const setMaps = allBeatmaps.filter(b =>
      b.sourceSetId === sourceSetId ||
      String(b.catalogSetId || '').replace(/^osuapi_/, '') === String(sourceSetId) ||
      String(b.packageId || '').replace(/^osuapi_/, '') === String(sourceSetId) ||
      String(b.parentPackageId || '').replace(/^osuapi_/, '') === String(sourceSetId)
    );
    if (setMaps.length > 0) {
      const diffName = rec.beatmapDifficulty || rec.difficultyName;
      if (diffName) {
        const diffMatch = setMaps.find(b =>
          b.difficulty.toLowerCase().trim() === diffName.toLowerCase().trim() &&
          (!rec.keyCount || b.keyCount === rec.keyCount)
        );
        if (diffMatch) return diffMatch;
      }
      if (rec.keyCount) {
        const keyMatch = setMaps.find(b => b.keyCount === rec.keyCount);
        if (keyMatch) return keyMatch;
      }
      return setMaps[0] ?? null;
    }
  }

  // 3. Title & Artist match
  if (rec.beatmapTitle) {
    const normTitle = rec.beatmapTitle.toLowerCase().trim();
    const normArtist = (rec.beatmapArtist || '').toLowerCase().trim();
    const titleMaps = allBeatmaps.filter(b => {
      const bTitle = (b.title || '').toLowerCase().trim();
      const bArtist = (b.artist || '').toLowerCase().trim();
      return bTitle === normTitle && (!normArtist || bArtist === normArtist || bTitle.includes(normTitle));
    });
    if (titleMaps.length > 0) {
      const diffName = rec.beatmapDifficulty || rec.difficultyName;
      if (diffName) {
        const diffMatch = titleMaps.find(b =>
          b.difficulty.toLowerCase().trim() === diffName.toLowerCase().trim() &&
          (!rec.keyCount || b.keyCount === rec.keyCount)
        );
        if (diffMatch) return diffMatch;
      }
      if (rec.keyCount) {
        const keyMatch = titleMaps.find(b => b.keyCount === rec.keyCount);
        if (keyMatch) return keyMatch;
      }
      return titleMaps[0] ?? null;
    }
  }

  return null;
}

