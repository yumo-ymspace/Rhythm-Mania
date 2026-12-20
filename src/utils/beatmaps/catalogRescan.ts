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

import type { Beatmap } from '../../types';
import {
  findOfficialChartByChecksum,
  officialChartRevisionId,
  type MirrorChart,
} from './mirrorStarRatings.ts';

/**
 * Startup rescan for pre-fix beatmap-listing downloads.
 *
 * Listing downloads always carried catalog identity (`osuapi_<setId>`
 * package/set ids, chart revision ids, the chart checksum, source set id),
 * but older ones were saved before rank status (and, in some paths, the
 * official star rating / server flag) were stamped — so they display as
 * LOCAL with a locally calculated rating. Manual `.osz`/`.osu` imports
 * carry local `pkg_<timestamp>` package ids and no catalog trace.
 *
 * This module plans the restamps (pure, Node-testable); `App.tsx` runs it
 * once at startup, fetching each candidate set's Catboy charts + status:
 *
 * - A map is confirmed as a listing download by catalog identity, or by an
 *   exact checksum match against the set's Catboy charts (proof it is the
 *   same chart revision the listing serves).
 * - Confirmed maps get the set's official rank status, the chart's
 *   official star rating (checksum-matched), and `isServerMap: true`.
 * - Map ids never change, so play-history references keep working.
 * - Offline, identity-confirmed maps still get the server flag; status
 *   and rating wait for a later online startup.
 */

export type RestampableMap = Beatmap & {
  packageId?: string | undefined;
  parentPackageId?: string | undefined;
};

const OSUAPI_SET_RE = /^osuapi_(\d+)$/;
const OSUAPI_CHART_RE = /^osuapi_(\d+)_b\d+_/;

function setIdFrom(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const setMatch = OSUAPI_SET_RE.exec(value);
  if (setMatch) return Number(setMatch[1]);
  const chartMatch = OSUAPI_CHART_RE.exec(value);
  if (chartMatch) return Number(chartMatch[1]);
  return null;
}

/** Source beatmapset id from any catalog identity shape, or null. */
export function deriveSourceSetId(map: RestampableMap): number | null {
  if (typeof map.sourceSetId === 'number' && Number.isInteger(map.sourceSetId) && map.sourceSetId > 0) {
    return map.sourceSetId;
  }
  for (const value of [map.catalogSetId, map.packageId, map.parentPackageId, map.catalogMapId, map.chartRevisionId, map.id]) {
    const found = setIdFrom(value);
    if (found !== null && found > 0) return found;
  }
  return null;
}

/** True when the map already carries listing-download identity. */
export function hasListingIdentity(map: RestampableMap): boolean {
  return Boolean(
    (map.catalogSetId && map.catalogMapId && map.chartRevisionId) ||
      setIdFrom(map.packageId) !== null ||
      setIdFrom(map.parentPackageId) !== null ||
      setIdFrom(map.chartRevisionId) !== null ||
      setIdFrom(map.catalogMapId) !== null,
  );
}

export interface CatalogRestampPatch {
  /** Original map id (ids never change). */
  id: string;
  isServerMap: true;
  rankStatus?: string;
  starRating?: number;
  starRatingSource?: 'osu-api-download';
  starRatingVersion?: undefined;
  catalogSetId?: string | undefined;
  catalogMapId?: string | undefined;
  chartRevisionId?: string | undefined;
  checksum?: string;
}

/**
 * Plan restamps for `maps` given each candidate set's Catboy charts and
 * rank status (either may be missing per set when offline). Returns one
 * patch per confirmed map that is missing any stamp; fully stamped and
 * unconfirmed maps produce no patch.
 */
export function planCatalogRestamps(
  maps: readonly RestampableMap[],
  chartsBySet: ReadonlyMap<number, readonly MirrorChart[]>,
  statusBySet: ReadonlyMap<number, string | null>,
): CatalogRestampPatch[] {
  const patches: CatalogRestampPatch[] = [];
  for (const map of maps) {
    if (!map || typeof map.id !== 'string' || !map.id) continue;
    const setId = deriveSourceSetId(map);
    if (setId === null) continue;

    const charts = chartsBySet.get(setId) ?? [];
    const checksum = typeof map.checksum === 'string' ? map.checksum : '';
    const matched = checksum && charts.length > 0
      ? findOfficialChartByChecksum(charts, checksum, checksum)
      : null;

    const confirmed = hasListingIdentity(map) || matched !== null;
    if (!confirmed) continue;

    const status = statusBySet.get(setId) ?? null;
    const patch: CatalogRestampPatch = { id: map.id, isServerMap: true };
    let needsPatch = map.isServerMap !== true;

    if (status && map.rankStatus !== status) {
      patch.rankStatus = status;
      needsPatch = true;
    }
    if (matched && Number.isFinite(matched.starRating) && matched.starRating > 0) {
      if (map.starRatingSource !== 'osu-api-download' || map.starRating !== Number(matched.starRating)) {
        patch.starRating = Number(matched.starRating);
        patch.starRatingSource = 'osu-api-download';
        patch.starRatingVersion = undefined;
        needsPatch = true;
      }
      const revisionId = officialChartRevisionId(setId, matched);
      if (map.catalogSetId !== `osuapi_${setId}`) { patch.catalogSetId = `osuapi_${setId}`; needsPatch = true; }
      if (map.catalogMapId !== revisionId) { patch.catalogMapId = revisionId; needsPatch = true; }
      if (map.chartRevisionId !== revisionId) { patch.chartRevisionId = revisionId; needsPatch = true; }
      if ((map.checksum ?? '').toLowerCase() !== matched.checksum.toLowerCase()) {
        patch.checksum = matched.checksum.toLowerCase();
        needsPatch = true;
      }
    }

    if (needsPatch) patches.push(patch);
  }
  return patches;
}

/** Apply a planned patch without changing the map's id. */
export function applyCatalogRestamp<T extends RestampableMap>(map: T, patch: CatalogRestampPatch): T {
  return { ...map, ...patch, id: map.id };
}
