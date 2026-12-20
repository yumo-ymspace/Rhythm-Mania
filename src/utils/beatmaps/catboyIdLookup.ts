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

/**
 * Direct Catboy ID lookups (the undocumented `/api/v2` routes documented in
 * AGENTS.md §9). Search alone cannot prove a `.rmr` record points at the
 * difficulty it claims, so replay import verification fetches the beatmap
 * and its set by ID and checks the pair together.
 */

import type { BeatmapStatus, PlayHistoryRecord } from '../../types';
import { getRecordRhythmManiaIdentity, normalizeBeatmapStatus } from '../replays/replayManager';
import { waitForOsuSlot } from './osuTokenManager.ts';

export const CATBOY_V2_ENDPOINT = 'https://catboy.best/api/v2';

const LOOKUP_TIMEOUT_MS = 15_000;

export interface CatboyBeatmapLookup {
  beatmapID: number;
  beatmapsetID: number;
  title: string;
  artist: string;
  creator: string;
  difficultyName: string;
  keyCount?: number | undefined;
  status: BeatmapStatus | null;
  checksumMd5?: string | undefined;
  checksumSha256?: string | undefined;
  starRating?: number | undefined;
  mode?: string | undefined;
  modeInt?: number | undefined;
}

export class CatboyLookupError extends Error {
  readonly kind: 'offline' | 'not-found' | 'unavailable';

  constructor(kind: CatboyLookupError['kind'], message: string) {
    super(message);
    this.name = 'CatboyLookupError';
    this.kind = kind;
  }
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function intValue(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(n) ? n : null;
}

function textValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function checksumValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const checksum = value.trim().toLowerCase();
  return /^[a-f0-9]{32}$/.test(checksum) || /^[a-f0-9]{64}$/.test(checksum) ? checksum : undefined;
}

function statusFromRanked(value: unknown): BeatmapStatus | null {
  switch (intValue(value)) {
    case -2: return 'graveyard';
    case -1: return 'wip';
    case 0: return 'pending';
    case 1: return 'ranked';
    case 2: return 'approved';
    case 3: return 'qualified';
    case 4: return 'loved';
    default: return null;
  }
}

function keyCountFromDifficulty(version: string, cs: unknown): number | undefined {
  const tag = version.match(/\[\s*((?:10|[1-9]))\s*K\s*\]/i);
  if (tag) return Number(tag[1]);
  const csInt = intValue(cs);
  return csInt !== null && csInt >= 1 && csInt <= 10 ? csInt : undefined;
}

function parseSetFields(raw: unknown): { title: string; artist: string; creator: string; status: BeatmapStatus | null } {
  if (!isRecord(raw)) return { title: '', artist: '', creator: '', status: null };
  return {
    title: textValue(raw.title) || textValue(raw.Title),
    artist: textValue(raw.artist) || textValue(raw.Artist),
    creator: textValue(raw.creator) || textValue(raw.Creator),
    status: normalizeBeatmapStatus(raw.status) ?? statusFromRanked(raw.ranked) ?? statusFromRanked(raw.RankedStatus),
  };
}

/** Parse one `/api/v2/b/<id>` (or a set child) payload into the lookup shape. */
export function parseCatboyBeatmap(raw: unknown): CatboyBeatmapLookup | null {
  if (!isRecord(raw)) return null;
  const nestedSet = isRecord(raw.set) ? raw.set : null;
  const beatmapID = intValue(raw.id) ?? intValue(raw.BeatmapID) ?? intValue(raw.beatmapID);
  const beatmapsetID = intValue(raw.beatmapset_id)
    ?? intValue(raw.beatmapsetID)
    ?? intValue(raw.BeatmapSetID)
    ?? (nestedSet ? intValue(nestedSet.id) : null);
  if (!beatmapID || beatmapID < 1 || !beatmapsetID || beatmapsetID < 1) return null;

  const setFields = parseSetFields(nestedSet ?? raw);
  const difficultyName = textValue(raw.version) || textValue(raw.DiffName) || textValue(raw.difficultyName);
  const mode = textValue(raw.mode) || undefined;
  const modeInt = intValue(raw.mode_int) ?? intValue(raw.Mode) ?? undefined;
  const isMania = modeInt === 3 || mode?.toLowerCase() === 'mania';
  const checksumChars = [
    checksumValue(raw.checksum),
    checksumValue(raw.FileMD5),
    checksumValue(raw.md5),
    checksumValue(raw.sha256),
  ].filter((c): c is string => Boolean(c));
  const starRatingRaw = typeof raw.difficulty_rating === 'number'
    ? raw.difficulty_rating
    : typeof raw.DifficultyRating === 'number'
      ? raw.DifficultyRating
      : NaN;

  return {
    beatmapID,
    beatmapsetID,
    title: setFields.title,
    artist: setFields.artist,
    creator: setFields.creator,
    difficultyName,
    keyCount: isMania ? keyCountFromDifficulty(difficultyName, raw.cs ?? raw.CS) : undefined,
    status: normalizeBeatmapStatus(raw.status) ?? statusFromRanked(raw.ranked) ?? statusFromRanked(raw.RankedStatus) ?? setFields.status,
    checksumMd5: checksumChars.find((c) => c.length === 32),
    checksumSha256: checksumChars.find((c) => c.length === 64),
    starRating: Number.isFinite(starRatingRaw) && starRatingRaw > 0 ? starRatingRaw : undefined,
    mode,
    modeInt,
  };
}

/** Parse a `/api/v2/s/<id>` payload: set fields plus parsable children. */
export function parseCatboyBeatmapset(raw: unknown): { beatmapsetID: number; status: BeatmapStatus | null; beatmaps: CatboyBeatmapLookup[] } | null {
  if (!isRecord(raw)) return null;
  const setFields = parseSetFields(raw);
  const beatmapsetID = intValue(raw.id) ?? intValue(raw.SetID) ?? intValue(raw.beatmapsetID);
  if (!beatmapsetID || beatmapsetID < 1) return null;
  const childrenRaw = Array.isArray(raw.beatmaps) ? raw.beatmaps : Array.isArray(raw.ChildrenBeatmaps) ? raw.ChildrenBeatmaps : [];
  const beatmaps = childrenRaw
    .map((child) => {
      const parsed = parseCatboyBeatmap(child);
      if (!parsed) return null;
      return {
        ...parsed,
        title: parsed.title || setFields.title,
        artist: parsed.artist || setFields.artist,
        creator: parsed.creator || setFields.creator,
        status: parsed.status ?? setFields.status,
      };
    })
    .filter((b): b is CatboyBeatmapLookup => b !== null);
  return { beatmapsetID, status: setFields.status, beatmaps };
}

async function fetchCatboyJson(path: string): Promise<unknown> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new CatboyLookupError('offline', 'You are offline. Catboy verification needs an internet connection.');
  }
  await waitForOsuSlot('api');
  let response: Response;
  try {
    response = await fetch(`${CATBOY_V2_ENDPOINT}${path}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
  } catch (error) {
    throw new CatboyLookupError(
      'unavailable',
      `Catboy lookup failed: ${error instanceof Error ? error.message : 'network unreachable'}`,
    );
  }
  if (response.status === 404) {
    throw new CatboyLookupError('not-found', 'Catboy could not find that beatmap ID.');
  }
  if (!response.ok) {
    throw new CatboyLookupError('unavailable', `Catboy lookup responded (${response.status}).`);
  }
  return response.json().catch(() => {
    throw new CatboyLookupError('unavailable', 'Catboy returned invalid JSON.');
  });
}

/** Direct difficulty lookup: `GET /api/v2/b/<beatmapID>`. */
export async function fetchCatboyBeatmapById(beatmapID: number): Promise<CatboyBeatmapLookup> {
  if (!Number.isInteger(beatmapID) || beatmapID < 1) {
    throw new CatboyLookupError('not-found', 'Invalid beatmap ID.');
  }
  const raw = await fetchCatboyJson(`/b/${beatmapID}`);
  const parsed = parseCatboyBeatmap(raw);
  if (!parsed) throw new CatboyLookupError('unavailable', 'Catboy returned an unreadable beatmap payload.');
  return parsed;
}

/** Direct set lookup: `GET /api/v2/s/<beatmapsetID>`. */
export async function fetchCatboyBeatmapsetById(beatmapsetID: number) {
  if (!Number.isInteger(beatmapsetID) || beatmapsetID < 1) {
    throw new CatboyLookupError('not-found', 'Invalid beatmapset ID.');
  }
  const raw = await fetchCatboyJson(`/s/${beatmapsetID}`);
  const parsed = parseCatboyBeatmapset(raw);
  if (!parsed) throw new CatboyLookupError('unavailable', 'Catboy returned an unreadable beatmapset payload.');
  return parsed;
}

/**
 * Verify an online record's claimed difficulty against Catboy by ID.
 * The beatmap and its set are both fetched; the difficulty must exist,
 * belong to the claimed set, be mania, and carry the claimed checksum
 * (for the record's checksum algorithm) and key count. The record's
 * historical `beatmapStatus` is not compared: statuses change over time.
 */
export async function verifyRecordWithCatboy(record: PlayHistoryRecord): Promise<CatboyBeatmapLookup> {
  const identity = getRecordRhythmManiaIdentity(record);
  if (identity.isLocal || identity.beatmapID <= 0 || identity.beatmapsetID <= 0 || !identity.checksum) {
    throw new CatboyLookupError('not-found', 'This record has no online beatmap identity to verify.');
  }

  const [lookup, set] = await Promise.all([
    fetchCatboyBeatmapById(identity.beatmapID),
    fetchCatboyBeatmapsetById(identity.beatmapsetID),
  ]);

  if (lookup.beatmapsetID !== identity.beatmapsetID) {
    throw new CatboyLookupError('not-found', `Beatmap ${identity.beatmapID} does not belong to set ${identity.beatmapsetID}.`);
  }
  if (set.beatmapsetID !== identity.beatmapsetID || !set.beatmaps.some((b) => b.beatmapID === identity.beatmapID)) {
    throw new CatboyLookupError('not-found', `Set ${identity.beatmapsetID} does not contain difficulty ${identity.beatmapID}.`);
  }
  if (lookup.modeInt !== undefined && lookup.modeInt !== 3) {
    throw new CatboyLookupError('not-found', `Beatmap ${identity.beatmapID} is not a mania difficulty.`);
  }
  if (lookup.mode && lookup.mode.toLowerCase() !== 'mania') {
    throw new CatboyLookupError('not-found', `Beatmap ${identity.beatmapID} is not a mania difficulty.`);
  }
  const expectedChecksum = identity.checksum.toLowerCase();
  if (identity.checksumAlgorithm === 'sha256') {
    if (!lookup.checksumSha256) {
      throw new CatboyLookupError('unavailable', 'Catboy did not provide a SHA-256 checksum to verify this record.');
    }
    if (lookup.checksumSha256 !== expectedChecksum) {
      throw new CatboyLookupError('not-found', 'Beatmap checksum does not match Catboy.');
    }
  } else if (lookup.checksumMd5 !== expectedChecksum) {
    throw new CatboyLookupError('not-found', 'Beatmap checksum does not match Catboy.');
  }
  if (lookup.keyCount !== undefined && lookup.keyCount !== record.keyCount) {
    throw new CatboyLookupError('not-found', `Beatmap ${identity.beatmapID} is ${lookup.keyCount}K, not ${record.keyCount}K.`);
  }
  return lookup;
}
