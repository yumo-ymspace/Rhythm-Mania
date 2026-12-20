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

import { type Beatmap, type GameSettings, type PlayHistoryRecord, type ReplayExportDeviceInfo, type ReplayFrame, type RmrRecord, type ScoreState } from '../../types';
import { sanitizeGameplayMods } from '../scoring/modifiers';
import { isSupportedKeyCount } from '../gameplay/keyCounts';
import {
  CURRENT_REPLAY_SCHEMA_VERSION,
  RMR_EXTENSION,
  RMR_MIME_TYPE,
  collectClientInfo,
  computeBeatmapHash,
  findMatchingBeatmap,
  getRecordRhythmManiaIdentity,
  normalizeBeatmapStatus,
  parseRhythmManiaId,
  resolveRecordUsername,
  sanitizeReplayClientInfo,
} from './replayManager.ts';

export const REPLAY_EXPORT_FORMAT = 'rhythm-mania-replay';
export const RMR_SCHEMA_VERSION = 4;

export const MAX_IMPORT_FILE_BYTES = 64 * 1024 * 1024;
const MAX_IMPORT_RECORDS = 500;

interface ReplayExportEnvelope {
  format: typeof REPLAY_EXPORT_FORMAT;
  schemaVersion: typeof RMR_SCHEMA_VERSION;
  username: string;
  exportDeviceInfo: ReplayExportDeviceInfo | null;
  records: RmrRecord[];
}

export interface ReplayImportProgressEvent {
  stage: 'parsing' | 'verifying' | 'downloading-map' | 'loading-replay' | 'ready';
  message: string;
  current: number;
  total: number;
  percent?: number | undefined;
}

export interface ReplayImportResolutionResult {
  records: PlayHistoryRecord[];
  rejectedCount: number;
  rejectionReasons: string[];
}

export interface ParseReplayImportOptions {
  /** Reject local records whose `beatmapHash` matches no map in `availableBeatmaps`. */
  requireLocalBeatmap?: boolean | undefined;
}

export interface ParseReplayImportResult {
  records: PlayHistoryRecord[];
  rejectedCount: number;
  rejectionReasons: string[];
  error?: string | undefined;
  username?: string | undefined;
  exportDeviceInfo?: ReplayExportDeviceInfo | null | undefined;
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampNum(value: unknown, min: number, max: number, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeIdString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  let cleaned = value.replace(/blob:/gi, '').replace(/javascript:/gi, '');
  cleaned = cleaned.replace(/[^a-zA-Z0-9_\-\s.#:()]/g, '').trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function sanitizeDisplayText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  let cleaned = value.replace(/blob:/gi, '').replace(/javascript:/gi, '');
  cleaned = cleaned.replace(/[^\p{L}\p{N}_\-\s.#:()]/gu, '').trim();
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function sanitizeUsername(value: unknown): string {
  return sanitizeDisplayText(value, 80) || 'guest-local';
}

function sanitizeExportDeviceInfo(value: unknown): ReplayExportDeviceInfo | null {
  const base = sanitizeReplayClientInfo(value);
  if (!base) return null;
  const exportedAt = isRecord(value) ? clampNum(value.exportedAt, 0, 2000000000000, 0) : 0;
  return { ...base, exportedAt };
}

function collectExportDeviceInfo(exportedAt: number): ReplayExportDeviceInfo {
  return { ...collectClientInfo(), exportedAt };
}

function intInRange(value: unknown, min: number, max: number): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

function sanitizeReplayFrames(raw: unknown, keyCount: number): ReplayFrame[] {
  if (!Array.isArray(raw)) return [];
  const framesByTime = new Map<number, ReplayFrame>();
  for (const frame of raw) {
    if (!isRecord(frame) || !Array.isArray(frame.keysPressed)) continue;
    const rawKeys = frame.keysPressed;
    if (rawKeys.length !== keyCount || !rawKeys.every((key): key is boolean => typeof key === 'boolean')) continue;
    const timeMs = Number(frame.timeMs);
    if (!Number.isFinite(timeMs) || timeMs < 0 || timeMs > 10000000) continue;
    framesByTime.set(timeMs, { timeMs, keysPressed: [...rawKeys] });
  }
  return [...framesByTime.keys()].sort((a, b) => a - b).map((timeMs) => framesByTime.get(timeMs)!);
}

const GRADES = new Set(['SS', 'S', 'A', 'B', 'C', 'D', 'F']);

function sanitizeRmrRecordV4(
  raw: unknown,
  availableBeatmaps: Beatmap[],
  options: Required<Pick<ParseReplayImportOptions, 'requireLocalBeatmap'>>,
): { record: PlayHistoryRecord | null; reason?: string } {
  if (!isRecord(raw)) return { record: null, reason: 'Record is not an object.' };

  const playId = sanitizeIdString(raw.playId ?? raw.id, 50);
  if (!playId) return { record: null, reason: 'Record is missing a valid playId.' };

  const beatmapStatus = normalizeBeatmapStatus(raw.beatmapStatus);
  if (!beatmapStatus) return { record: null, reason: `${playId}: invalid beatmapStatus.` };
  const isLocal = beatmapStatus === 'local';

  const keyCountRaw = Number(raw.keyCount);
  if (!Number.isInteger(keyCountRaw) || !isSupportedKeyCount(keyCountRaw)) {
    return { record: null, reason: `${playId}: invalid keyCount.` };
  }
  const keyCount = keyCountRaw;

  if (raw.holdRulesVersion !== 3) {
    return { record: null, reason: `${playId}: unsupported holdRulesVersion ${String(raw.holdRulesVersion)}; only version 3 is accepted.` };
  }
  const holdRulesVersion = 3 as const;

  const checksumAlgorithmRaw = raw.checksumAlgorithm;
  let checksumAlgorithm: 'md5' | 'sha256';
  if (checksumAlgorithmRaw === 'md5' || checksumAlgorithmRaw === 'sha256') {
    checksumAlgorithm = checksumAlgorithmRaw;
  } else if (isLocal) {
    checksumAlgorithm = 'md5'; // Describes nothing for local maps.
  } else {
    return { record: null, reason: `${playId}: invalid checksumAlgorithm.` };
  }

  const beatmapID = intInRange(raw.beatmapID, 0, 2147483647);
  const beatmapsetID = intInRange(raw.beatmapsetID, -1, 2147483647);
  if (beatmapID === null || beatmapsetID === null) {
    return { record: null, reason: `${playId}: invalid beatmapID/beatmapsetID.` };
  }
  if (isLocal && (beatmapID !== 0 || beatmapsetID !== -1)) {
    return { record: null, reason: `${playId}: local records must use beatmapID 0 and beatmapsetID -1.` };
  }
  if (!isLocal && (beatmapID <= 0 || beatmapsetID <= 0)) {
    return { record: null, reason: `${playId}: online records must use positive beatmapID/beatmapsetID.` };
  }

  const rawRhythmManiaID = typeof raw.rhythmManiaID === 'string' ? raw.rhythmManiaID : undefined;
  const parsedRhythmManiaId = parseRhythmManiaId(rawRhythmManiaID);
  let checksum: string | undefined;
  let rhythmManiaID: string;
  let beatmapHash = '';
  if (isLocal) {
    if (rawRhythmManiaID !== 'rm_local') {
      return { record: null, reason: `${playId}: local records must use rhythmManiaID "rm_local".` };
    }
    rhythmManiaID = 'rm_local';
    beatmapHash = sanitizeIdString(raw.beatmapHash, 128);
    if (!/^(fnv|meta)_[0-9a-f]{16}$/i.test(beatmapHash)) {
      return { record: null, reason: `${playId}: local records need a fnv_/meta_ beatmapHash.` };
    }
  } else {
    if (parsedRhythmManiaId === null || parsedRhythmManiaId === 'rm_local') {
      return { record: null, reason: `${playId}: invalid rhythmManiaID.` };
    }
    if (parsedRhythmManiaId.beatmapID !== beatmapID || parsedRhythmManiaId.beatmapsetID !== beatmapsetID) {
      return { record: null, reason: `${playId}: rhythmManiaID does not match beatmapID/beatmapsetID.` };
    }
    checksum = parsedRhythmManiaId.checksum;
    if (checksumAlgorithm === 'md5' && checksum.length !== 32) {
      return { record: null, reason: `${playId}: md5 rhythmManiaID checksum must be 32 hex chars.` };
    }
    if (checksumAlgorithm === 'sha256' && checksum.length !== 64) {
      return { record: null, reason: `${playId}: sha256 rhythmManiaID checksum must be 64 hex chars.` };
    }
    rhythmManiaID = `rm_${beatmapID}_${beatmapsetID}_${checksum}`;
    if (typeof raw.beatmapHash === 'string' && raw.beatmapHash !== '') {
      return { record: null, reason: `${playId}: online records must use an empty beatmapHash.` };
    }
    if (raw.beatmapHash !== undefined && typeof raw.beatmapHash !== 'string') {
      return { record: null, reason: `${playId}: online records must use an empty beatmapHash.` };
    }
  }

  const grade = typeof raw.grade === 'string' ? raw.grade.trim().toUpperCase() : '';
  if (!GRADES.has(grade)) return { record: null, reason: `${playId}: invalid grade.` };

  const mods = sanitizeGameplayMods(raw.mods);
  const isNoFail = mods.some((mod) => mod.toUpperCase() === 'NF');
  const isAutoplay = mods.some((mod) => mod.toUpperCase() === 'AT') || mods.some((mod) => mod.toUpperCase() === 'CN');
  const failed = isNoFail ? false : Boolean(raw.failed);
  const completed = Boolean(raw.completed);

  const score = clampNum(raw.score, 0, 1000000000, 0);
  const accuracy = clampNum(raw.accuracy, 0, 100, 0);
  const maxCombo = clampNum(raw.maxCombo, 0, 100000, 0);
  const replayFrames = sanitizeReplayFrames(raw.replayFrames, keyCount);

  let matched: Beatmap | null = null;
  if (isLocal) {
    matched = availableBeatmaps.find((b) => b.beatmapHash === beatmapHash) ?? null;
    if (!matched && options.requireLocalBeatmap) {
      return {
        record: null,
        reason: `Map for this replay does not exist on this device (beatmapHash ${beatmapHash}).`,
      };
    }
  } else {
    matched = findMatchingBeatmap(
      { beatmapID, beatmapsetID, rhythmManiaID, keyCount },
      availableBeatmaps,
    );
  }

  const scoreState: ScoreState = {
    score,
    combo: maxCombo,
    maxCombo,
    health: failed ? 0 : 100,
    perfectCount: clampNum(raw.perfectCount, 0, 100000, 0),
    greatCount: clampNum(raw.greatCount, 0, 100000, 0),
    goodCount: clampNum(raw.goodCount, 0, 100000, 0),
    okCount: clampNum(raw.okCount, 0, 100000, 0),
    mehCount: clampNum(raw.mehCount, 0, 100000, 0),
    missCount: clampNum(raw.missCount, 0, 100000, 0),
    accuracy,
    completed,
    failed,
    recordId: playId,
    unstableRate: null,
    hitErrorSampleCount: 0,
    columnJudgements: [],
    penar: null,
    ...(isAutoplay ? { isAutoplay: true } : {}),
  };

  const username = sanitizeUsername(raw.username);
  const internalBeatmapId = matched?.id
    || (isLocal ? `rm_local_${beatmapHash}` : `osuapi_${beatmapsetID}_b${beatmapID}_${checksum}`);
  const uploadEligibility: PlayHistoryRecord['uploadEligibility'] = isAutoplay
    ? 'ineligible_autoplay'
    : failed
      ? 'ineligible_failed'
      : isLocal || beatmapStatus === 'graveyard'
        ? 'ineligible_local_map'
        : replayFrames.length === 0
          ? 'ineligible_no_replay_frames'
          : 'eligible';

  return {
    record: {
      id: playId,
      timestamp: clampNum(raw.timestamp, 0, 2000000000000, Date.now()),
      beatmapId: internalBeatmapId,
      beatmapTitle: matched?.title ?? '',
      beatmapArtist: matched?.artist ?? '',
      keyCount,
      score,
      accuracy,
      maxCombo,
      grade,
      failed,
      scoreState,
      replayFrames,
      recordedSettings: undefined,
      mods,
      schemaVersion: RMR_SCHEMA_VERSION,
      username,
      beatmapStatus,
      beatmapID,
      beatmapsetID,
      rhythmManiaID,
      replaySource: 'imported',
      catalogSetId: isLocal ? null : (matched?.catalogSetId ?? `osuapi_${beatmapsetID}`),
      catalogMapId: isLocal ? null : (matched?.catalogMapId ?? internalBeatmapId),
      chartRevisionId: isLocal ? null : (matched?.chartRevisionId ?? internalBeatmapId),
      checksum: isLocal ? undefined : checksum,
      checksumAlgorithm,
      beatmapHash: isLocal ? beatmapHash : (matched?.beatmapHash || undefined),
      uploadEligibility,
      uploadStatus: 'local_only',
      isServerCatalogMap: !isLocal,
      holdRulesVersion,
      sourceSetId: isLocal ? null : beatmapsetID,
      sourceChartId: isLocal ? null : beatmapID,
      beatmapDifficulty: matched?.difficulty,
      playedBy: username === 'guest-local' ? null : username,
      clientInfo: null,
    },
  };
}

/** Convert one internal history record to its `.rmr` v4 file shape. */
export function toRmrRecord(record: PlayHistoryRecord, availableBeatmaps: Beatmap[] = []): RmrRecord {
  const matched = availableBeatmaps.length > 0 ? findMatchingBeatmap(record, availableBeatmaps) : null;
  const identity = getRecordRhythmManiaIdentity(record, matched);
  const isLocal = identity.isLocal;
  const mods = record.mods ? [...record.mods] : [];
  const isNoFail = mods.some((mod) => mod.toUpperCase() === 'NF');
  const ss = record.scoreState;
  const localHash = isLocal
    ? (record.beatmapHash || matched?.beatmapHash || computeBeatmapHash(matched ?? {
        title: record.beatmapTitle || '',
        artist: record.beatmapArtist || '',
        difficulty: record.beatmapDifficulty || '',
        keyCount: record.keyCount,
      }))
    : '';
  return {
    playId: record.id,
    username: resolveRecordUsername(record),
    beatmapStatus: identity.beatmapStatus,
    timestamp: record.timestamp,
    checksumAlgorithm: identity.checksumAlgorithm ?? record.checksumAlgorithm ?? 'md5',
    beatmapID: identity.beatmapID,
    beatmapsetID: identity.beatmapsetID,
    rhythmManiaID: identity.rhythmManiaID,
    beatmapHash: localHash,
    holdRulesVersion: 3,
    keyCount: record.keyCount,
    score: record.score,
    accuracy: record.accuracy,
    maxCombo: record.maxCombo,
    perfectCount: ss?.perfectCount ?? 0,
    greatCount: ss?.greatCount ?? 0,
    goodCount: ss?.goodCount ?? 0,
    okCount: ss?.okCount ?? 0,
    mehCount: ss?.mehCount ?? 0,
    missCount: ss?.missCount ?? 0,
    grade: record.grade,
    completed: ss?.completed ?? !record.failed,
    failed: isNoFail ? false : Boolean(record.failed ?? ss?.failed),
    mods,
    replayFrames: record.replayFrames.map((frame) => ({ timeMs: frame.timeMs, keysPressed: [...frame.keysPressed] })),
  };
}

export function buildRmrEnvelope(
  records: PlayHistoryRecord[],
  options: { username?: string | undefined; beatmaps?: Beatmap[] | undefined; exportedAt?: number | undefined } = {},
): ReplayExportEnvelope {
  const exportedAt = options.exportedAt ?? Date.now();
  return {
    format: REPLAY_EXPORT_FORMAT,
    schemaVersion: RMR_SCHEMA_VERSION,
    username: sanitizeUsername(options.username),
    exportDeviceInfo: collectExportDeviceInfo(exportedAt),
    records: records.map((record) => toRmrRecord(record, options.beatmaps ?? [])),
  };
}

export function downloadReplayExport(
  records: PlayHistoryRecord[],
  filenameBase: string,
  options: { username?: string | undefined; beatmaps?: Beatmap[] | undefined } = {},
): void {
  const envelope = buildRmrEnvelope(records, options);
  const blob = new Blob([JSON.stringify(envelope)], { type: RMR_MIME_TYPE });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeBase = filenameBase.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim().slice(0, 60) || 'replay';
  a.href = url;
  a.download = `rhythm-mania-${safeBase}${RMR_EXTENSION}`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function parseReplayImport(
  text: string,
  defaultSettings: GameSettings,
  availableBeatmaps: Beatmap[] = [],
  options: ParseReplayImportOptions = {},
): ParseReplayImportResult {
  void defaultSettings;
  const requireLocalBeatmap = options.requireLocalBeatmap ?? true;
  const fail = (error: string, rejectedCount = 1, rejectionReasons: string[] = []): ParseReplayImportResult => ({
    records: [],
    rejectedCount,
    rejectionReasons,
    error,
  });

  if (typeof text !== 'string') return fail('Import failed: file contents are not text.');
  // Size-check on the raw input before trim/parse to avoid 2x transient memory.
  if (new TextEncoder().encode(text).byteLength > MAX_IMPORT_FILE_BYTES) {
    return fail('Import failed: file exceeds the 64 MiB limit.');
  }
  const stripped = text.trim().replace(/^\uFEFF/, '');
  if (!stripped) return fail('Import failed: file is empty.');

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return fail('Import failed: file is not valid JSON.');
  }

  if (!isRecord(parsed)) {
    return fail('Unsupported replay file. Only schemaVersion 4 (.rmr) files are supported.');
  }
  if (parsed.format !== REPLAY_EXPORT_FORMAT) {
    return fail(`Unsupported replay file format "${typeof parsed.format === 'string' ? parsed.format : ''}". Expected "${REPLAY_EXPORT_FORMAT}".`);
  }
  if (parsed.schemaVersion !== RMR_SCHEMA_VERSION) {
    return fail(`Unsupported replay schemaVersion ${String(parsed.schemaVersion)}. Only schemaVersion ${RMR_SCHEMA_VERSION} is supported; schemaVersion 3 and earlier are rejected.`);
  }
  if (!Array.isArray(parsed.records)) {
    return fail('Unsupported replay file: missing records array.');
  }

  const username = sanitizeUsername(parsed.username);
  const exportDeviceInfo = sanitizeExportDeviceInfo(parsed.exportDeviceInfo);

  let rawRecords = parsed.records;
  let rejectedCount = 0;
  const rejectionReasons: string[] = [];
  if (rawRecords.length > MAX_IMPORT_RECORDS) {
    rejectedCount = rawRecords.length - MAX_IMPORT_RECORDS;
    rejectionReasons.push(`${rejectedCount} record(s) beyond the ${MAX_IMPORT_RECORDS}-record import limit were rejected.`);
    rawRecords = rawRecords.slice(0, MAX_IMPORT_RECORDS);
  }
  if (rawRecords.length === 0) return fail('Import failed: no replay records found in file.', 1, rejectionReasons);

  const records: PlayHistoryRecord[] = [];
  for (const raw of rawRecords) {
    const { record, reason } = sanitizeRmrRecordV4(raw, availableBeatmaps, { requireLocalBeatmap });
    if (record) {
      records.push(record);
    } else {
      rejectedCount++;
      if (reason) rejectionReasons.push(reason);
    }
  }

  return {
    records,
    rejectedCount,
    rejectionReasons,
    ...(records.length === 0
      ? { error: rejectionReasons[0] ?? 'Import failed: no valid replay records found in file.' }
      : {}),
    username,
    exportDeviceInfo,
  };
}

// Kept for callers that only need the current schema number.
export const CURRENT_RMR_SCHEMA_VERSION = CURRENT_REPLAY_SCHEMA_VERSION;
