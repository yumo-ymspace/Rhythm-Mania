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

import { readBoundedResponse } from '../api/boundedResponse';

export interface MirrorChart {
  id: number;
  filename: string;
  version: string;
  keyCount: number;
  checksum: string;
  starRating: number;
  lastUpdated?: string | undefined;
}

export interface MirrorCatalogSet {
  sourceSetId: number;
  title: string;
  artist: string;
  creator: string;
  status: string;
  coverUrl?: string | undefined;
  slimCoverUrl?: string | undefined;
  charts: MirrorChart[];
  bpm?: number | undefined;
  lastUpdated?: string | undefined;
}

export type MirrorSearchStatus = 'ranked' | 'approved' | 'loved' | 'graveyard' | 'pending' | 'wip' | 'qualified';
export type MirrorSearchCategory = MirrorSearchStatus | 'any';

export const MIRROR_SEARCH_STATUSES: MirrorSearchStatus[] = [
  'ranked',
  'approved',
  'loved',
  'graveyard',
  'pending',
  'wip',
  'qualified',
];

export const CATBOY_V2_SEARCH_ENDPOINT = 'https://catboy.best/api/v2/search';
export const CATBOY_V2_BEATMAP_ENDPOINT = 'https://catboy.best/api/v2/b';
export const CATBOY_V2_SET_ENDPOINT = 'https://catboy.best/api/v2/s';
export const CATBOY_V2_MD5_ENDPOINT = 'https://catboy.best/api/v2/md5';
export const CATBOY_DOWNLOAD_ENDPOINT = 'https://catboy.best/d';
export const NEKOHA_SEARCH_ENDPOINT = 'https://mirror.nekoha.moe/api/search';
export const NEKOHA_DOWNLOAD_ENDPOINT = 'https://mirror.nekoha.moe/api/download';

const MAX_RESULTS = 50;
const MAX_UPSTREAM_TEXT_LENGTH = 300;
const MAX_UPSTREAM_JSON_BYTES = 2 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 15000;

export const CATBOY_STATUS_INTS: Record<MirrorSearchStatus, number> = {
  ranked: 1,
  approved: 2,
  loved: 4,
  graveyard: -2,
  pending: 0,
  wip: -1,
  qualified: 3,
};

const KNOWN_STATUSES = new Set<string>(MIRROR_SEARCH_STATUSES);
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecords(value: unknown): UnknownRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function asString(value: unknown, fallback: string, maxLength = MAX_UPSTREAM_TEXT_LENGTH): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

function asTrustedCoverUrl(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.length > 512) return fallback;
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:') return fallback;
    const host = parsed.hostname.toLowerCase();
    if (host === 'assets.ppy.sh' && parsed.pathname.startsWith('/beatmaps/')) return value.trim();
    if (host === 'catboy.best' || host === 'mirror.nekoha.moe') return value.trim();
  } catch {
    // Use the official ppy fallback.
  }
  return fallback;
}

function ppySlimCover(setId: number): string {
  return `https://assets.ppy.sh/beatmaps/${setId}/covers/slimcover.jpg`;
}

function normalizeStatus(value: unknown): string {
  if (typeof value === 'string') return value.trim().toLowerCase();
  const numeric = Number(value);
  switch (numeric) {
    case -2: return 'graveyard';
    case -1: return 'wip';
    case 0: return 'pending';
    case 1: return 'ranked';
    case 2: return 'approved';
    case 3: return 'qualified';
    case 4: return 'loved';
    default: return '';
  }
}

function toMirrorChart(input: {
  id: unknown;
  version: unknown;
  keyCount: unknown;
  checksum: unknown;
  starRating: unknown;
  lastUpdated?: unknown;
}): MirrorChart | null {
  const id = Number(input.id);
  const keyCount = Number(input.keyCount);
  const checksum = typeof input.checksum === 'string' ? input.checksum.trim().toLowerCase() : '';
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isInteger(keyCount) || keyCount < 1 || keyCount > 10 || !checksum) return null;
  const starRating = Number(input.starRating);
  const lastUpdated = typeof input.lastUpdated === 'string' && input.lastUpdated.length <= 64
    ? input.lastUpdated
    : undefined;
  return {
    id,
    filename: `${id}.osu`,
    version: asString(input.version, 'Normal'),
    keyCount,
    checksum,
    starRating: Number.isFinite(starRating) ? starRating : 0,
    lastUpdated,
  };
}

function catboyChartIsMania(raw: UnknownRecord): boolean {
  return Number(raw.mode_int ?? raw.mode) === 3 || typeof raw.mode === 'string' && raw.mode.toLowerCase() === 'mania';
}

function mapCatboyChart(raw: UnknownRecord): MirrorChart | null {
  if (!catboyChartIsMania(raw)) return null;
  return toMirrorChart({
    id: raw.id,
    version: raw.version,
    keyCount: raw.cs,
    checksum: raw.checksum,
    starRating: raw.difficulty_rating,
    lastUpdated: raw.last_updated,
  });
}

export function mapCatboyV2Set(raw: unknown, allowed?: ReadonlySet<string>): MirrorCatalogSet | null {
  if (!isRecord(raw)) return null;
  const sourceSetId = Number(raw.id);
  if (!Number.isSafeInteger(sourceSetId) || sourceSetId < 1) return null;
  const status = normalizeStatus(raw.status ?? raw.ranked);
  if (!KNOWN_STATUSES.has(status) || (allowed && allowed.size > 0 && !allowed.has(status))) return null;
  const charts = asRecords(raw.beatmaps).map(mapCatboyChart).filter((chart): chart is MirrorChart => chart !== null);
  if (charts.length === 0) return null;
  const fallback = ppySlimCover(sourceSetId);
  const covers = isRecord(raw.covers) ? raw.covers : undefined;
  const coverUrl = asTrustedCoverUrl(covers?.cover ?? covers?.card, fallback);
  const slimCoverUrl = asTrustedCoverUrl(covers?.list ?? covers?.slimcover, fallback);
  const bpm = Number(raw.bpm);
  return {
    sourceSetId,
    title: asString(raw.title, 'Unknown Title'),
    artist: asString(raw.artist, 'Unknown Artist'),
    creator: asString(raw.creator, 'Unknown Mapper'),
    status,
    coverUrl,
    slimCoverUrl,
    charts,
    bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : undefined,
    lastUpdated: typeof raw.last_updated === 'string' ? raw.last_updated : undefined,
  };
}

function nekohaChartIsMania(raw: UnknownRecord): boolean {
  return Number(raw.mode_int) === 3 || (typeof raw.mode === 'string' && raw.mode.toLowerCase() === 'mania');
}

export function mapNekohaSet(raw: unknown, allowed?: ReadonlySet<string>): MirrorCatalogSet | null {
  if (!isRecord(raw)) return null;
  const sourceSetId = Number(raw.id);
  if (!Number.isSafeInteger(sourceSetId) || sourceSetId < 1) return null;
  const status = normalizeStatus(raw.status);
  if (!KNOWN_STATUSES.has(status) || (allowed && allowed.size > 0 && !allowed.has(status))) return null;
  const charts = asRecords(raw.beatmaps)
    .filter(nekohaChartIsMania)
    .map((chart) => toMirrorChart({
      id: chart.id,
      version: chart.version,
      keyCount: chart.cs,
      checksum: chart.checksum,
      starRating: chart.difficulty_rating,
      lastUpdated: chart.last_updated,
    }))
    .filter((chart): chart is MirrorChart => chart !== null);
  if (charts.length === 0) return null;
  const covers = isRecord(raw.covers) ? raw.covers : undefined;
  const fallback = ppySlimCover(sourceSetId);
  const slimCoverUrl = asTrustedCoverUrl(covers?.slimcover ?? covers?.list, fallback);
  const coverUrl = asTrustedCoverUrl(covers?.card ?? covers?.cover, slimCoverUrl);
  const bpm = Number(raw.bpm);
  return {
    sourceSetId,
    title: asString(raw.title, 'Unknown Title'),
    artist: asString(raw.artist, 'Unknown Artist'),
    creator: asString(raw.creator, 'Unknown Mapper'),
    status,
    coverUrl,
    slimCoverUrl,
    charts,
    bpm: Number.isFinite(bpm) && bpm > 0 ? bpm : undefined,
    lastUpdated: typeof raw.last_updated === 'string' ? raw.last_updated : undefined,
  };
}

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: signal ?? AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`mirror request failed (${response.status})`);
  }
  const body = await readBoundedResponse(response, MAX_UPSTREAM_JSON_BYTES);
  return JSON.parse(await body.text()) as unknown;
}

export function buildCatboyV2SearchUrl(query: string, status: MirrorSearchCategory, amount = MAX_RESULTS): string {
  const params = new URLSearchParams({ q: query, mode: '3', amount: String(amount) });
  if (status !== 'any') params.set('status', String(CATBOY_STATUS_INTS[status]));
  return `${CATBOY_V2_SEARCH_ENDPOINT}?${params.toString()}`;
}

function buildNekohaSearchUrl(query: string, status: MirrorSearchCategory): string {
  const params = new URLSearchParams({ q: query, mode: 'mania', page: '1' });
  if (status !== 'any') params.set('status', status);
  return `${NEKOHA_SEARCH_ENDPOINT}?${params.toString()}`;
}

function categoryAllowed(category: MirrorSearchCategory): ReadonlySet<string> | undefined {
  return category === 'any' ? undefined : new Set([category]);
}

export async function searchCatboy(query: string, category: MirrorSearchCategory, signal?: AbortSignal): Promise<MirrorCatalogSet[]> {
  const text = query.trim().slice(0, 100);
  if (!text) return [];
  const payload = await fetchJson(buildCatboyV2SearchUrl(text, category), signal);
  if (!Array.isArray(payload)) throw new Error('Catboy v2 returned an unexpected search shape.');
  const allowed = categoryAllowed(category);
  const seen = new Map<number, MirrorCatalogSet>();
  for (const raw of payload) {
    const mapped = mapCatboyV2Set(raw, allowed);
    if (mapped && !seen.has(mapped.sourceSetId)) seen.set(mapped.sourceSetId, mapped);
  }
  return [...seen.values()].slice(0, MAX_RESULTS);
}

export async function searchNekoha(query: string, category: MirrorSearchCategory, signal?: AbortSignal): Promise<MirrorCatalogSet[]> {
  const text = query.trim().slice(0, 100);
  if (!text) return [];
  const payload = await fetchJson(buildNekohaSearchUrl(text, category), signal);
  if (!isRecord(payload)) throw new Error('Nekoha returned an unexpected search shape.');
  const allowed = categoryAllowed(category);
  const seen = new Map<number, MirrorCatalogSet>();
  for (const raw of asRecords(payload.beatmapsets)) {
    const mapped = mapNekohaSet(raw, allowed);
    if (mapped && !seen.has(mapped.sourceSetId)) seen.set(mapped.sourceSetId, mapped);
  }
  return [...seen.values()].slice(0, MAX_RESULTS);
}

export async function searchMirrorCatalog(query: string, category: MirrorSearchCategory, signal?: AbortSignal): Promise<MirrorCatalogSet[]> {
  const text = query.trim().slice(0, 100);
  if (!text) return [];
  let catboyError: unknown;
  try {
    const result = await searchCatboy(text, category, signal);
    if (result.length > 0 || signal?.aborted) return result;
    catboyError = new Error('Catboy returned no usable mania sets.');
  } catch (error) {
    if (signal?.aborted) throw error;
    catboyError = error;
  }
  try {
    return await searchNekoha(text, category, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (catboyError) throw new Error('Both mirror catalog searches failed.');
    throw error;
  }
}

export async function fetchCatboySet(sourceSetId: number, signal?: AbortSignal): Promise<MirrorCatalogSet | null> {
  if (!Number.isSafeInteger(sourceSetId) || sourceSetId < 1) return null;
  const raw = await fetchJson(`${CATBOY_V2_SET_ENDPOINT}/${sourceSetId}`, signal);
  const mapped = mapCatboyV2Set(raw);
  return mapped?.sourceSetId === sourceSetId ? mapped : null;
}

export async function fetchNekohaSet(sourceSetId: number, signal?: AbortSignal): Promise<MirrorCatalogSet | null> {
  if (!Number.isSafeInteger(sourceSetId) || sourceSetId < 1) return null;
  const raw = await fetchJson(buildNekohaSearchUrl(String(sourceSetId), 'any'), signal);
  if (!isRecord(raw)) return null;
  return asRecords(raw.beatmapsets)
    .map((item) => mapNekohaSet(item))
    .find((item) => item?.sourceSetId === sourceSetId) ?? null;
}

export async function fetchOfficialSet(sourceSetId: number, signal?: AbortSignal): Promise<MirrorCatalogSet | null> {
  try {
    return await fetchCatboySet(sourceSetId, signal);
  } catch {
    return fetchNekohaSet(sourceSetId, signal);
  }
}

export async function lookupCatboyChartByChecksum(checksum: string, signal?: AbortSignal): Promise<MirrorChart & { sourceSetId: number } | null> {
  const normalized = checksum.trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalized)) return null;
  try {
    const raw = await fetchJson(`${CATBOY_V2_MD5_ENDPOINT}/${normalized}`, signal);
    if (!isRecord(raw) || !catboyChartIsMania(raw)) return null;
    const chart = mapCatboyChart(raw);
    const sourceSetId = Number(raw.beatmapset_id);
    if (!chart || !Number.isSafeInteger(sourceSetId) || sourceSetId < 1) return null;
    return { ...chart, sourceSetId };
  } catch {
    return null;
  }
}

export function findOfficialChartByChecksum(charts: readonly MirrorChart[], md5: string, sha256 = md5): MirrorChart | null {
  const md5Lower = md5.toLowerCase();
  const sha256Lower = sha256.toLowerCase();
  return charts.find((chart) => {
    const expected = chart.checksum.toLowerCase();
    return expected === (expected.length === 64 ? sha256Lower : md5Lower);
  }) ?? null;
}

export function officialChartRevisionId(sourceSetId: number, chart: MirrorChart): string {
  return `osuapi_${sourceSetId}_b${chart.id}_${chart.checksum.toLowerCase()}`;
}

export function sourceSetPackageId(sourceSetId: number): string {
  return `osuapi_${sourceSetId}`;
}
