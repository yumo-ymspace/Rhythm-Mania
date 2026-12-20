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
  fetchOfficialSet,
  officialChartRevisionId,
  type MirrorCatalogSet,
  type MirrorChart,
} from './mirrorCatalog';

export interface CatalogUpdateCandidate {
  map: Beatmap;
  sourceSetId: number;
  currentRevisionId: string;
  latestRevisionId: string;
  latestChart: MirrorChart;
  latestSet: MirrorCatalogSet;
}

function sourceSetIdOf(map: Beatmap): number | null {
  if (Number.isSafeInteger(map.sourceSetId) && Number(map.sourceSetId) > 0) return Number(map.sourceSetId);
  const value = map.catalogSetId || map.catalogMapId || map.chartRevisionId || '';
  const match = String(value).match(/^osuapi_(\d+)/i);
  return match ? Number(match[1]) : null;
}

function sourceChartIdOf(map: Beatmap): number | null {
  if (Number.isSafeInteger(map.sourceChartId) && Number(map.sourceChartId) > 0) return Number(map.sourceChartId);
  const value = map.catalogMapId || map.chartRevisionId || '';
  const match = String(value).match(/^osuapi_\d+_b(\d+)_/i);
  return match ? Number(match[1]) : null;
}

export function isCatalogueLinkedMap(map: Beatmap): boolean {
  return Boolean(sourceSetIdOf(map) && sourceChartIdOf(map) && (map.catalogSetId || map.catalogMapId || map.chartRevisionId));
}

export async function findCatalogUpdates(
  maps: readonly Beatmap[],
  signal?: AbortSignal,
  onProgress?: (completed: number, total: number) => void,
): Promise<CatalogUpdateCandidate[]> {
  const candidates = maps.filter(isCatalogueLinkedMap);
  const setIds = [...new Set(candidates.map(sourceSetIdOf).filter((id): id is number => id !== null))];
  const latestBySet = new Map<number, MirrorCatalogSet>();
  let completed = 0;
  for (const setId of setIds) {
    if (signal?.aborted) throw new DOMException('Update scan aborted.', 'AbortError');
    const latest = await fetchOfficialSet(setId, signal);
    if (latest) latestBySet.set(setId, latest);
    completed++;
    onProgress?.(completed, setIds.length);
  }

  const updates: CatalogUpdateCandidate[] = [];
  for (const map of candidates) {
    const setId = sourceSetIdOf(map);
    const chartId = sourceChartIdOf(map);
    if (setId === null || chartId === null) continue;
    const latestSet = latestBySet.get(setId);
    const latestChart = latestSet?.charts.find((chart) => chart.id === chartId);
    if (!latestSet || !latestChart) continue;
    const latestRevisionId = officialChartRevisionId(setId, latestChart);
    const currentRevisionId = map.chartRevisionId || map.catalogMapId || map.id;
    if (currentRevisionId === latestRevisionId && (map.checksum || '').toLowerCase() === latestChart.checksum.toLowerCase()) continue;
    updates.push({
      map,
      sourceSetId: setId,
      currentRevisionId,
      latestRevisionId,
      latestChart,
      latestSet,
    });
  }
  return updates;
}

export function convertCatalogMapToLocal<T extends Beatmap>(map: T): T {
  return {
    ...map,
    catalogSetId: null,
    catalogMapId: null,
    chartRevisionId: undefined,
    sourceSetId: undefined,
    sourceChartId: undefined,
    isServerMap: false,
    rankStatus: undefined,
  };
}
