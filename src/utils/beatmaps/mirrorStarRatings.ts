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
 * Official star-rating lookup for mirror auto-downloads.
 *
 * The catalog UI already stores osu! `DifficultyRating` per diff (matched by
 * checksum) as `starRatingSource='osu-api-download'`. The `App.tsx`
 * auto-download paths (bundled Triangles set, missing-set restore, replay
 * restore) only knew the numeric `sourceSetId`, so they stored no rating and
 * Song Select fell back to the local density heuristic — e.g. Triangles
 * showed 2.24/2.91/3.27 instead of the official 1.65/2.22/2.96.
 *
 * This helper fetches the mirror set's chart list directly and matches by file
 * checksum, so auto-downloads store the same official rating as catalog
 * downloads. All failures resolve to an empty list; callers must fall back to
 * leaving the rating unset (heuristic display) rather than throwing.
 */

import {
  fetchOfficialSet,
  type MirrorChart,
} from './mirrorCatalog';

export type { MirrorChart };

function buildQuery(sourceSetId: number, titleHint?: string, artistHint?: string): string {
  const hint = `${titleHint ?? ''} ${artistHint ?? ''}`.trim().replace(/\s+/g, ' ');
  if (hint.length >= 3) return hint.slice(0, 100);
  return String(sourceSetId);
}

/**
 * Fetch the mirror's official chart list (checksums + DifficultyRating) for a
 * set id directly from Catboy, with Nekoha fallback.
 */
export async function fetchOfficialChartsForSet(
  sourceSetId: number,
  titleHint?: string,
  artistHint?: string,
): Promise<MirrorChart[]> {
  if (!Number.isInteger(sourceSetId) || sourceSetId < 1) return [];
  const query = buildQuery(sourceSetId, titleHint, artistHint);
  if (!query) return [];

  try {
    const found = await fetchOfficialSet(sourceSetId);
    if (found && found.charts.length > 0) return found.charts;
  } catch {
    // Mirror unreachable — caller falls back to heuristic display.
  }
  return [];
}

const SET_RANK_STATUSES = ['ranked', 'approved', 'qualified', 'loved', 'graveyard', 'pending', 'wip'] as const;

function normalizeSetStatus(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const status = value.trim().toLowerCase();
  return (SET_RANK_STATUSES as readonly string[]).includes(status) ? status : null;
}

/**
 * Official rank status (e.g. `ranked`) for a mirror set, from the same
 * Catboy search used for its charts. Returns null when the mirrors are
 * unreachable or the set is not found; callers decide the fallback.
 */
export async function fetchOfficialSetStatus(
  sourceSetId: number,
  titleHint?: string,
  artistHint?: string,
): Promise<string | null> {
  if (!Number.isInteger(sourceSetId) || sourceSetId < 1) return null;
  const query = buildQuery(sourceSetId, titleHint, artistHint);
  if (!query) return null;

  try {
    const found = await fetchOfficialSet(sourceSetId);
    if (found) return normalizeSetStatus(found.status);
  } catch {
    // Mirror unreachable.
  }
  return null;
}

/** Match a downloaded .osu's checksums against the mirror chart list. */
export function findOfficialChartByChecksum(
  charts: readonly MirrorChart[],
  md5: string,
  sha256: string,
): MirrorChart | null {
  const md5Lower = md5.toLowerCase();
  const sha256Lower = sha256.toLowerCase();
  for (const chart of charts) {
    const expected = chart.checksum?.toLowerCase();
    if (!expected) continue;
    if (expected === (expected.length === 64 ? sha256Lower : md5Lower)) return chart;
  }
  return null;
}

/** Canonical chart revision id, identical to the catalog download path. */
export function officialChartRevisionId(sourceSetId: number, chart: MirrorChart): string {
  return `osuapi_${sourceSetId}_b${chart.id}_${chart.checksum.toLowerCase()}`;
}
