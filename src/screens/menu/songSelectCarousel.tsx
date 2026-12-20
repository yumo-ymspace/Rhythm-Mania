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

import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Heart, Info, Loader2 } from 'lucide-react';
import { type Beatmap, type PlayHistoryRecord } from '../../types';
import { sanitizeCssUrl } from '../../utils/ui-support/securityLimits';
import { contrastTextOn, hexWithAlpha, mixWithWhite, sampleStarDifficultyColor } from '../../utils/beatmaps/starRating';
import { buildBackgroundCacheKey, storageManager } from '../../utils/storage/storageManager';
import { AssetLifecycleManager, isBrowserPlayableVideoFilename } from '../../utils/media/assetLifecycle';

// Layout effects run before paint (no first-frame flash); on the server
// they fall back to passive effects to avoid SSR warnings.
const useIsomorphicLayoutEffect =
  typeof window !== 'undefined' ? React.useLayoutEffect : React.useEffect;

export interface CarouselSongGroup {
  songKey: string;
  title: string;
  artist: string;
  creator?: string;
  coverUrl?: string | undefined;
  packageId?: string | undefined;
  bgUrl?: string | undefined;
  difficultiesSummary?: string[];
  maps: Beatmap[];
}

export interface CarouselCenterSignal {
  /** songKey of the group whose selected difficulty is centred. */
  key: string;
  /** Increment to trigger a new one-time centre, even for the same key. */
  nonce: number;
}

export interface SongSelectCarouselProps {
  songGroups: CarouselSongGroup[];
  disableBackgroundPictures?: boolean;
  selectedGroupKey?: string | undefined;
  expandedSongKey?: string;
  selectedMapId?: string | undefined;
  favoriteSongs: string[];
  playHistory: PlayHistoryRecord[];
  onSelectGroup: (group: CarouselSongGroup) => void;
  onSelectDifficulty: (map: Beatmap) => void;
  onStartPlay: (map: Beatmap) => void;
  onToggleFavorite: (songKey: string) => void;
  /** Optional pointer-intent callbacks used to pre-warm preview audio before click. */
  onHoverGroup?: ((group: CarouselSongGroup) => void) | undefined;
  onLeaveGroup?: (() => void) | undefined;
  getStarRating: (map: Beatmap) => number;
  getGradeBadgeClass: (grade: string) => string;
  containerRef?: React.RefObject<HTMLDivElement | null>;
  activeItemRef?: React.RefObject<HTMLDivElement | null>;
  /** One-time "centre this selection" request (selection / random / keyboard). */
  centerSignal?: CarouselCenterSignal | undefined;
  /** True while beatmaps are still loading (IndexedDB/migration). Shows a bare spinner instead of the empty box. */
  isLoading?: boolean;
  /** Height of the floating filter overlay. The list reserves it as a top
      spacer so the first banners rest below the overlay while scrolled
      content slides underneath it up to the toolbar. */
  topOverlayPx?: number;
}

// Retired menu pictures: filtered out of usable bg URLs so old cached
// values fall through to the flat #22272a strip below, never requested.
function isUsableMemoryBg(url: unknown): url is string {
  return typeof url === 'string'
    && url.length > 0
    && !url.startsWith('/backgrounds/');
}

/**
 * Shared promise cache for persisted background lookups so sibling diffs
 * sharing one art file hit IndexedDB once and reuse a single blob URL.
 */
const persistedBannerUrlCache = new Map<string, Promise<string | null>>();

function getPersistedBannerUrl(packageId: string, bgFilename: string): Promise<string | null> {
  const key = buildBackgroundCacheKey(packageId, bgFilename);
  if (!key) return Promise.resolve(null);
  const pending = persistedBannerUrlCache.get(key);
  if (pending) return pending;
  const next = (async (): Promise<string | null> => {
    try {
      const cached = await storageManager.getCachedBackground(key);
      if (!cached) return null;
      return AssetLifecycleManager.registerArrayBuffer(cached.data, cached.mime);
    } catch {
      return null;
    }
  })();
  persistedBannerUrlCache.set(key, next);
  next.catch(() => {
    // A failed lookup must not poison later retries (e.g. art persisted after).
    if (persistedBannerUrlCache.get(key) === next) persistedBannerUrlCache.delete(key);
  });
  return next;
}

/**
 * Song banner art: slimcover from assets.ppy.sh when it exists/loads, else
 * the local background png/jpg centred and smallened (contain, not cover),
 * else a flat #22272a blank strip (no picture art).
 * Local art is read from the memory cache first, then the persisted
 * IndexedDB backgrounds store (written at download time), so the fallback
 * shows quickly without re-decompressing the .osz.
 */
const SongBannerArt = memo(function SongBannerArt({ group, disableLocalBackground }: { group: CarouselSongGroup; disableLocalBackground: boolean }) {
  const coverUrl = typeof group.coverUrl === 'string' && group.coverUrl.length > 0 ? group.coverUrl : undefined;
  const [coverFailed, setCoverFailed] = useState(false);
  const [localBg, setLocalBg] = useState<string>(() => (
    !disableLocalBackground && isUsableMemoryBg(group.bgUrl) ? (group.bgUrl as string) : ''
  ));

  useEffect(() => {
    setCoverFailed(false);
  }, [coverUrl]);

  // A later unpack/preload can fill group.bgUrl after first paint.
  useEffect(() => {
    if (disableLocalBackground) {
      setLocalBg('');
      return;
    }
    if (isUsableMemoryBg(group.bgUrl) && group.bgUrl !== localBg) {
      setLocalBg(group.bgUrl as string);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.bgUrl, disableLocalBackground]);

  // Fast IndexedDB fallback: no zip decompression, just the persisted bytes.
  useEffect(() => {
    if (disableLocalBackground || localBg || typeof window === 'undefined') return;
    let cancelled = false;
    void (async () => {
      const candidates = group.maps.slice(0, 3);
      for (const map of candidates) {
        if (cancelled) return;
        const record = map as Beatmap & { packageId?: string; parentPackageId?: string; bgFilename?: string | null };
        const mem = storageManager.lruMediaCache.get(map.id)?.bgUrl;
        if (isUsableMemoryBg(mem)) {
          if (!cancelled) setLocalBg(mem as string);
          return;
        }
        const packageId = record.packageId || record.parentPackageId;
        const bgFilename = record.bgFilename;
        if (!packageId || !bgFilename || isBrowserPlayableVideoFilename(bgFilename)) continue;
        const url = await getPersistedBannerUrl(packageId, bgFilename);
        if (cancelled) return;
        if (url) {
          const existing = storageManager.lruMediaCache.get(map.id);
          if (!existing?.bgUrl) {
            storageManager.lruMediaCache.put(map.id, {
              audioUrl: existing?.audioUrl || '',
              videoUrl: existing?.videoUrl || '',
              bgUrl: url,
              hitSoundUrls: existing?.hitSoundUrls ?? {},
            });
          }
          setLocalBg(existing?.bgUrl || url);
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.songKey, localBg, disableLocalBackground]);

  if (coverUrl && !coverFailed) {
    return (
      <>
        <div
          className="absolute inset-0 bg-cover bg-center pointer-events-none"
          style={{ backgroundImage: `url("${sanitizeCssUrl(coverUrl)}")` }}
        />
        {/* Hidden probe: background-image gives no load errors, so detect a
            missing slimcover here and fall back to the local background.
            Must be eager + rendered (1px, transparent): lazy + display:none
            images may never be fetched, so the error would never fire. */}
        <img
          src={coverUrl}
          alt=""
          aria-hidden="true"
          loading="eager"
          decoding="async"
          referrerPolicy="no-referrer"
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
          onError={() => setCoverFailed(true)}
        />
      </>
    );
  }

  if (localBg) {
    return (
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage: `url("${sanitizeCssUrl(localBg)}")`,
          backgroundSize: 'contain',
          backgroundPosition: 'center',
          backgroundRepeat: 'no-repeat',
        }}
      />
    );
  }

  return (
    <div
      className="absolute inset-0 pointer-events-none"
      style={{ backgroundColor: '#22272a' }}
    />
  );
});

/**
 * Maps difficulty star rating to a 10-dot filled count
 */
function getStarDotCount(starRating: number): number {
  return Math.max(1, Math.min(10, Math.round(starRating)));
}

/**
 * Official osu!lazer difficulty tint. The edge/blob colour is the exact
 * `OsuColour.ForStarDifficulty` sample for the rating; the row background
 * is near-black with a flat wash of the official colour over it (no
 * gradient), and the star pill is the solid official colour with
 * contrasting text (like the client's `StarRatingDisplay`).
 */
export function getDiffTint(starRating: number): { bg: string; edge: string; pill: React.CSSProperties } {
  const base = sampleStarDifficultyColor(starRating);
  const wash = hexWithAlpha(base, 0.28);
  return {
    bg: `linear-gradient(0deg, ${wash}, ${wash}), #06070c`,
    edge: base,
    pill: {
      backgroundColor: base,
      // Grey text instead of pure white/black: light grey on dark pills,
      // darker grey on light pills.
      color: contrastTextOn(base) === '#ffffff' ? '#d3d7dd' : '#565d66',
      border: '1px solid rgba(255, 255, 255, 0.4)',
    },
  };
}

/**
 * Blob colour shown on the set card: the exact official star-difficulty
 * colour for the rating.
 */
function getDiffDotColor(starRating: number): string {
  return sampleStarDifficultyColor(starRating);
}

/**
 * Returns color classes for key count badge dots
 */
function getKeyDotColor(keyCount: number): string {
  switch (keyCount) {
    case 4: return 'bg-cyan-400';
    case 5: return 'bg-emerald-400';
    case 6: return 'bg-amber-400';
    case 7: return 'bg-rose-400';
    case 8: return 'bg-purple-400';
    default: return 'bg-blue-400';
  }
}

/**
 * Rank-status resolution shared by the carousel banner pill and the
 * left-panel wedge pill. `rankStatus` is written at catalog-download time
 * (OnlineBeatmapCatalog) and preserved by sanitizeSavedBeatmap; maps
 * imported before that carry no status, and those (like any map without a
 * known status) resolve to null so both pills show LOCAL instead of a
 * false RANKED.
 */
export type DisplayRankStatus =
  | 'ranked'
  | 'approved'
  | 'qualified'
  | 'loved'
  | 'graveyard'
  | 'pending'
  | 'wip'
  | 'local';

export function normalizeRankStatus(value: unknown): DisplayRankStatus | null {
  switch (String(value ?? '').trim().toLowerCase()) {
    case 'ranked':
      return 'ranked';
    case 'approved':
      return 'approved';
    case 'qualified':
      return 'qualified';
    case 'loved':
      return 'loved';
    case 'graveyard':
      return 'graveyard';
    case 'pending':
      return 'pending';
    case 'wip':
      return 'wip';
    case 'local':
      return 'local';
    default:
      return null;
  }
}

export function resolveMapRankStatus(map: Beatmap | null | undefined): DisplayRankStatus | null {
  if (!map) return null;
  const rec = map as Beatmap & { rankStatus?: unknown; status?: unknown };
  return normalizeRankStatus(rec.rankStatus ?? rec.status);
}

/**
 * First known status across a pool of maps (a song's listed diffs), so a
 * chart without a saved status still picks up its set's status from the
 * already-downloaded listing before falling back to LOCAL.
 */
export function resolveMapsRankStatus(maps: Array<Beatmap | null | undefined> | undefined): DisplayRankStatus | null {
  if (!maps) return null;
  for (const map of maps) {
    const status = resolveMapRankStatus(map);
    if (status) return status;
  }
  return null;
}

export function getRankStatusBadge(status: DisplayRankStatus | null | undefined): { label: string; className: string } {
  switch (status) {
    case 'ranked':
      return { label: 'RANKED', className: 'lazer-status-pill is-ranked' };
    case 'approved':
      return { label: 'APPROVED', className: 'lazer-status-pill is-approved' };
    case 'qualified':
      return { label: 'QUALIFIED', className: 'lazer-status-pill is-qualified' };
    case 'loved':
      return { label: 'LOVED', className: 'lazer-status-pill is-loved' };
    case 'pending':
      return { label: 'PENDING', className: 'lazer-status-pill is-pending' };
    case 'wip':
      return { label: 'WIP', className: 'lazer-status-pill is-wip' };
    case 'graveyard':
      return { label: 'GRAVEYARD', className: 'lazer-status-pill is-graveyard' };
    default:
      return { label: 'LOCAL', className: 'lazer-status-pill is-local' };
  }
}

/**
 * Returns rank status badge info for a song group. Unknown statuses and
 * legacy downloads without a saved status show LOCAL.
 */

function isBetterRecord(a: PlayHistoryRecord, b: PlayHistoryRecord): boolean {
  if (a.score !== b.score) return a.score > b.score;
  if (a.accuracy !== b.accuracy) return a.accuracy > b.accuracy;
  return (a.timestamp || 0) > (b.timestamp || 0);
}

export interface BestRecordIndex {
  byId: Map<string, PlayHistoryRecord>;
  byHash: Map<string, PlayHistoryRecord>;
}

/**
 * One pass over local history -> best record per chart id/hash. Kept as a
 * tested utility even though the compact diff rows no longer render the
 * per-diff grade badge.
 */
export function buildBestRecordIndex(playHistory: PlayHistoryRecord[]): BestRecordIndex {
  const byId = new Map<string, PlayHistoryRecord>();
  const byHash = new Map<string, PlayHistoryRecord>();
  for (const record of playHistory) {
    if (!record) continue;
    if (typeof record.beatmapId === 'string' && record.beatmapId) {
      const prev = byId.get(record.beatmapId);
      if (!prev || isBetterRecord(record, prev)) byId.set(record.beatmapId, record);
    }
    if (typeof record.beatmapHash === 'string' && record.beatmapHash) {
      const prev = byHash.get(record.beatmapHash);
      if (!prev || isBetterRecord(record, prev)) byHash.set(record.beatmapHash, record);
    }
  }
  return { byId, byHash };
}

interface CarouselGroupCardProps {
  group: CarouselSongGroup;
  isActive: boolean;
  isExpanded: boolean;
  isFavorite: boolean;
  disableBackgroundPictures: boolean;
  disableLocalBackground: boolean;
  selectedMapId?: string | undefined;
  fallbackIndentPx: number | string;
  fallbackExtendRightPx: number;
  fallbackMarginTopPx: number;
  onSelectGroup: (group: CarouselSongGroup) => void;
  onSelectDifficulty: (map: Beatmap) => void;
  onStartPlay: (map: Beatmap) => void;
  onToggleFavorite: (songKey: string) => void;
  onHoverGroup?: ((group: CarouselSongGroup) => void) | undefined;
  onLeaveGroup?: (() => void) | undefined;
  getStarRating: (map: Beatmap) => number;
  getGradeBadgeClass: (grade: string) => string;
  registerItem: (songKey: string, el: HTMLDivElement | null, isActive: boolean) => void;
}

/**
 * Memoized song-group card. The parent list re-renders on every keystroke /
 * selection / unpack tick; without memo every group would re-sort its diffs
 * (star-rating note walks) each time. With memo + stable parent callbacks,
 * only groups whose props actually changed
 * (active/expanded/favorite/selection/content) re-render, and the
 * expensive derivations below recompute only when `group.maps` changes.
 */
const CarouselGroupCard = memo(function CarouselGroupCard({
  group,
  isActive,
  isExpanded,
  isFavorite,
  disableLocalBackground,
  selectedMapId,
  fallbackIndentPx,
  fallbackExtendRightPx,
  fallbackMarginTopPx,
  onSelectGroup,
  onSelectDifficulty,
  onStartPlay,
  onToggleFavorite,
  onHoverGroup,
  onLeaveGroup,
  getStarRating,
  registerItem,
}: CarouselGroupCardProps) {
  const sortedDiffs = useMemo(
    () => [...group.maps].sort((a, b) => getStarRating(a) - getStarRating(b)),
    [group.maps, getStarRating],
  );
  const rankBadge = useMemo(
    () => getRankStatusBadge(resolveMapsRankStatus(group.maps)),
    [group.maps],
  );
  const uniqueKeys = useMemo(
    () => Array.from(new Set(group.maps.map(m => m.keyCount).filter(Boolean)))
      .sort((a, b) => Number(a) - Number(b)),
    [group.maps],
  );
  // Cached diff-row display data, computed once per group at load (not on
  // the expand click): difficulty label inputs, star rating, tint and star
  // count are just text/colour values, so expansion only builds DOM.
  const diffRows = useMemo(
    () =>
      sortedDiffs.map((diff) => {
        const rating = getStarRating(diff);
        const tint = getDiffTint(rating);
        return {
          diff,
          rating,
          tint,
          dotCount: getStarDotCount(rating),
          starFill: mixWithWhite(tint.edge, 0.45),
        };
      }),
    [sortedDiffs, getStarRating],
  );
  const diffDots = useMemo(
    () => sortedDiffs.slice(0, 12).map((m) => getDiffDotColor(getStarRating(m))),
    [sortedDiffs, getStarRating],
  );

  return (
    <div
      className="flex flex-col gap-1 lazer-carousel-taper-item"
      style={{ marginTop: fallbackMarginTopPx, zIndex: isActive ? 2 : 1 }}
      ref={(el) => registerItem(group.songKey, el, isActive)}
    >
      {/* SET CARD — hud/songselect.jpg: tall art card, status pill, title/artist, mode icon + diff dots */}
      <div
        className={`lazer-carousel-card-shell ${isActive ? 'is-active' : ''}`}
        style={{
          '--carousel-banner-left': fallbackIndentPx,
          marginLeft: isActive ? 'calc(var(--carousel-banner-left) - 36px)' : fallbackIndentPx,
          marginRight: fallbackExtendRightPx,
          width: isActive ? 'calc(100% - var(--carousel-banner-left) + 36px)' : undefined,
        } as React.CSSProperties}
      >
        {isActive && <div className="lazer-carousel-card-accent" aria-hidden="true" />}
        <div
          role="button"
          tabIndex={0}
          aria-pressed={isActive}
          onPointerEnter={onHoverGroup ? (e) => {
            if (e.pointerType === 'mouse' && !e.buttons) onHoverGroup(group);
          } : undefined}
          onPointerLeave={onLeaveGroup}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelectGroup(group);
            }
          }}
          onClick={() => onSelectGroup(group)}
          className={`lazer-carousel-card ${isActive ? 'is-active' : ''}`}
        >
          <div className="lazer-carousel-card-art absolute inset-0 pointer-events-none" aria-hidden="true">
            <SongBannerArt group={group} disableLocalBackground={disableLocalBackground} />
          </div>
          {/* Scrim over the banner art only — lifts on hover/selection so cover art brightens below the text. */}
          <div className="lazer-carousel-card-scrim absolute inset-0 pointer-events-none" aria-hidden="true" />
          <div className="lazer-carousel-card-rim" aria-hidden="true" />

          {/* Set Card Content */}
          <div className="relative flex items-center justify-between px-3.5 py-2 gap-3">
          <div className="flex items-start gap-2 min-w-0 flex-1 overflow-hidden">
            <div className="lazer-carousel-card-label flex flex-col text-left overflow-hidden min-w-0 flex-1">
              <h4 className="font-extrabold font-sans text-base sm:text-lg text-white tracking-tight truncate leading-tight order-first">
                {group.title}
              </h4>
              <span className="text-[11px] font-sans text-white truncate">
                {group.artist || 'Unknown Artist'}
              </span>
              <div className="flex items-center gap-1.5 mt-1">
                <span className={rankBadge.className}>
                  {rankBadge.label}
                </span>
                {/* mania mode pill: white text, white outline, transparent infill */}
                <span className="inline-flex items-center justify-center px-2 h-4 rounded-full border border-white bg-transparent text-[8px] font-black uppercase tracking-widest text-white" title="mania mode">
                  Mania
                </span>
                <span className="flex items-center gap-[3px]" aria-hidden="true">
                  {diffDots.map((c, i) => (
                    <span key={i} className="inline-block w-[5px] h-[10px] rounded-xs" style={{ background: c }} />
                  ))}
                </span>
                {uniqueKeys.length > 0 && (
                  <span className="flex items-center gap-1" aria-hidden="true">
                    {uniqueKeys.map((k) => (
                      <span key={k} title={`${k}K`} className={`w-2 h-2 rounded-full inline-block ${getKeyDotColor(k)}`} />
                    ))}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right side: favorite */}
          <div className="flex items-center gap-2 shrink-0 select-none">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleFavorite(group.songKey);
              }}
              title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              className="p-1.5 rounded-xs hover:bg-white/10 transition-colors cursor-pointer"
            >
              <Heart
                className={`h-4 w-4 transition-colors ${
                  isFavorite
                    ? 'fill-rose-500 text-rose-500'
                    : 'text-slate-300/70 hover:text-slate-100'
                }`}
              />
            </button>
          </div>
        </div>
      </div>
      </div>

      {/* EXPANDED DIFFICULTY ROWS — independent of the song banner's selection
          width animation so difficulties appear at full resting length immediately */}
      {isExpanded && (
          <div className="lazer-carousel-diffs flex flex-col gap-1">
            {diffRows.map(({ diff, rating, tint, dotCount, starFill }) => {
              const isDiffSelected = selectedMapId === diff.id;

              return (
                <div
                  key={diff.id}
                  data-diff-id={diff.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    if (isDiffSelected) {
                      onStartPlay(diff);
                    } else {
                      onSelectDifficulty(diff);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isDiffSelected) {
                        onStartPlay(diff);
                      } else {
                        onSelectDifficulty(diff);
                      }
                    }
                  }}
                  className={`lazer-carousel-diff-row ${isDiffSelected ? 'is-selected' : ''}`}
                  style={{
                    background: tint.bg,
                    borderColor: isDiffSelected ? tint.edge : undefined,
                    '--diff-edge': tint.edge,
                  } as React.CSSProperties}
                >
                  <div className="lazer-carousel-diff-rim" aria-hidden="true" />
                  <div className="lazer-carousel-diff-accent" aria-hidden="true" />
                  {/* Selected edge indicator */}
                  {isDiffSelected && <div className="lazer-carousel-diff-bar" style={{ background: tint.edge, boxShadow: `0 0 8px ${tint.edge}` }} />}

                  <div className="flex items-center px-3 py-1 gap-2 relative z-10">
                    {/* Two-line diff info (name line, then star pill + bar) */}
                    <div className="flex flex-col min-w-0 flex-1">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span className="font-sans font-extrabold text-white text-xs sm:text-[13px] truncate min-w-0">
                          [{diff.keyCount || 4}K] {diff.difficulty}
                        </span>
                        {diff.creator && (
                          <span className="text-[11px] font-sans text-white/55 truncate shrink-0">
                            mapped by {diff.creator}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="px-1.5 py-0 rounded-full text-[10px] font-mono font-black leading-none" style={tint.pill}>
                          ★ {rating.toFixed(2)}
                        </span>
                        <span className="lazer-star-meter" aria-hidden="true" style={{ fontSize: 9, lineHeight: 1, letterSpacing: 2 }}>
                          <span style={{ color: starFill }}>{'\u2605'.repeat(dotCount)}</span>
                          <span style={{ color: 'rgba(255,255,255,0.25)' }}>{'\u2605'.repeat(Math.max(0, 10 - dotCount))}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
    </div>
  );
});

export function SongSelectCarousel({
  songGroups,
  disableBackgroundPictures = false,
  selectedGroupKey,
  expandedSongKey,
  selectedMapId,
  favoriteSongs,
  onSelectGroup,
  onSelectDifficulty,
  onStartPlay,
  onToggleFavorite,
  onHoverGroup,
  onLeaveGroup,
  getStarRating,
  getGradeBadgeClass,
  containerRef,
  activeItemRef,
  centerSignal,
  isLoading = false,
  topOverlayPx = 0,
}: SongSelectCarouselProps) {
  // Viewport carousel taper (osu!lazer-style): every panel's left offset is
  // a continuous function of that panel's own pixel distance from the
  // vertical centre of what is currently on screen — nothing is quantized
  // to index steps, so lengths glide smoothly while scrolling.
  //
  // Length hierarchy (always true, even mid-scroll):
  //   selected group  >  centred non-selected  >  edge non-selected
  // The selected banner renders at ~96% of the carousel width (15% longer
  // than the rest); other banners render at ~83.5%, right-aligned.
  //
  // Difficulty rows follow the same distance-based taper as their song
  // banner, with a smaller base inset so their longer resting width remains
  // visible. A visual reveal on the banner runs alongside the scroll glide.
  // Unselected banners taper around the screen-space midpoint between the
  // viewport top and the Song Select footer. The 50px edge variance keeps
  // centre banners closer in length while still widening toward both edges.
  const BANNER_MAX_INDENT_PX = 52;
  const BANNER_TAPER_EXPONENT = 1.7;
  const DIFF_MAX_INDENT_PX = 32;
  const CENTER_INDENT_PX = 2;
  const BANNER_LEFT_FRACTION = 0.165;
  // Difficulty rows keep the same distance-based taper as song banners, but
  // use a smaller base inset so their inner padding still leaves them longer
  // than an unselected song banner.
  const DIFF_LEFT_FRACTION = 0.10;
  const SELECTED_BANNER_LEFT_FRACTION = 0.04;
  // Keep the selected difficulty slightly shorter than its song banner.
  const SELECTED_DIFF_LEFT_FRACTION = 0.055;
  const SELECTED_RIGHT_EXTEND_PX = 0;
  const UNSELECTED_RIGHT_OVERLAP_PX = 0;
  const UNSELECTED_OVERLAP_PX = 3;
  const SELECTED_GAP_PX = 6;
  const GLIDE_DURATION_MS = 250;
  // Keep banner geometry and the centre scroll on one clock so a selection
  // never finishes early and leaves the taper to snap to a new position.
  const BANNER_SELECTION_DURATION_MS = GLIDE_DURATION_MS;

  const easeOutQuint = (t: number): number => 1 - Math.pow(1 - t, 5);

  const focusKey = expandedSongKey || selectedGroupKey;
  let focusIndex = songGroups.findIndex((g) => g.songKey === focusKey);
  if (focusIndex < 0) focusIndex = 0;

  const selectedKeyRef = useRef(selectedGroupKey);
  selectedKeyRef.current = selectedGroupKey;
  const expandedKeyRef = useRef(expandedSongKey);
  expandedKeyRef.current = expandedSongKey;
  const groupsRef = useRef(songGroups);
  groupsRef.current = songGroups;
  const itemEls = useRef(new Map<string, HTMLDivElement>());
  const registerItem = useMemo(() => {
    return (songKey: string, el: HTMLDivElement | null, isActive: boolean) => {
      if (el) {
        itemEls.current.set(songKey, el);
      } else {
        itemEls.current.delete(songKey);
      }
      if (isActive && activeItemRef) {
        activeItemRef.current = el;
      }
    };
  }, [activeItemRef]);
  const favoriteSet = useMemo(() => new Set(favoriteSongs), [favoriteSongs]);
  const centersCache = useRef(new Map<string, number>());
  const renderedCardLeftPx = useRef(new Map<string, number>());
  const prevSelectedKeyRef = useRef<string | undefined>(selectedGroupKey);
  const hasInitializedRef = useRef(false);
  const lastCenterNonceRef = useRef<number | undefined>(undefined);
  const motionRaf = useRef(0);
  const bannerAnimations = useRef(new Map<string, {
    from: number;
    startedAt: number;
  }>());
  const scrollGlideRef = useRef<{
    fromTop: number;
    toTop: number;
    t0: number;
    key: string;
  } | null>(null);
  const scrollThumbRef = useRef<HTMLDivElement | null>(null);
  const TOP_SPACER_PX = Math.max(0, Math.round(topOverlayPx));
  const BOTTOM_SPACER_PX = 0;
  const topSpacerRef = useRef(TOP_SPACER_PX);
  topSpacerRef.current = TOP_SPACER_PX;
  const [listReady, setListReady] = React.useState(false);

  const syncDiffBase = () => {
    const expandedKey = expandedKeyRef.current;
    const group = expandedKey ? itemEls.current.get(expandedKey) : undefined;
    const rows = group?.querySelectorAll<HTMLElement>('.lazer-carousel-diff-row');
    rows?.forEach((row) => {
      row.style.marginLeft = `${DIFF_LEFT_FRACTION * 100}%`;
      row.style.marginRight = '0px';
      row.style.width = `${(1 - DIFF_LEFT_FRACTION) * 100}%`;
    });
  };

  const getOffsetTopWithin = (element: HTMLElement, ancestor: HTMLElement): number => {
    let top = 0;
    let current: HTMLElement | null = element;
    while (current && current !== ancestor) {
      top += current.offsetTop;
      current = current.offsetParent as HTMLElement | null;
    }
    return top;
  };

  const measureCenters = () => {
    const next = new Map<string, number>();
    for (const g of groupsRef.current) {
      const el = itemEls.current.get(g.songKey);
      if (!el) continue;
      const cardEl = el.firstElementChild as HTMLElement | null;
      const cardH = cardEl ? cardEl.offsetHeight : el.offsetHeight;
      next.set(g.songKey, el.offsetTop + cardH / 2);
    }
    centersCache.current = next;
  };

  // Pure offsetTop destination lookup (immune to CSS transform animations on
  // `.lazer-carousel-diffs` and requires zero getBoundingClientRect calls).
  const computeSelectionDest = (container: HTMLDivElement, targetKey: string): number | null => {
    const groupEl = itemEls.current.get(targetKey);
    if (!groupEl) return null;
    const max = Math.max(0, container.scrollHeight - container.clientHeight);
    const clamp = (v: number) => Math.max(0, Math.min(max, v));
    const row = groupEl.querySelector<HTMLElement>('.lazer-carousel-diff-row.is-selected');
    if (row) {
      let offsetInGroup = 0;
      let cur: HTMLElement | null = row;
      while (cur && cur !== groupEl) {
        offsetInGroup += cur.offsetTop;
        cur = cur.offsetParent as HTMLElement | null;
      }
      const center = groupEl.offsetTop + offsetInGroup + row.offsetHeight / 2;
      return clamp(center - container.clientHeight / 2);
    }
    return clamp(groupEl.offsetTop - topSpacerRef.current);
  };

  const updateTaper = (now = typeof performance !== 'undefined' ? performance.now() : 0) => {
    const container = containerRef?.current;
    if (!container) return;
    const selectedKey = selectedKeyRef.current;
    const { scrollTop, clientHeight, clientWidth, scrollHeight } = container;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : clientHeight;
    const containerTop = container.getBoundingClientRect().top;
    // The longest unselected banner is centred on the actual viewport midpoint,
    // not the footer midpoint. Convert that screen-space point into carousel
    // scroll coordinates before comparing it with each banner centre.
    const screenCenter = viewportHeight / 2;
    const viewCenter = scrollTop + screenCenter - containerTop;
    // Use the same viewport half-height as the taper range so the variance is
    // symmetric from the actual screen centre to the top and bottom edges.
    const taperRangePx = Math.max(1, screenCenter);
    const baseShrinkPx = clientWidth * BANNER_LEFT_FRACTION;
    const diffBaseShrinkPx = clientWidth * DIFF_LEFT_FRACTION;
    const selectedShrinkPx = clientWidth * SELECTED_BANNER_LEFT_FRACTION;

    for (let gi = 0; gi < groupsRef.current.length; gi += 1) {
      const g = groupsRef.current[gi];
      if (!g) continue;
      const el = itemEls.current.get(g.songKey);
      if (!el) continue;
      const shellEl = el.firstElementChild as HTMLElement | null;
      const cardEl = shellEl?.querySelector<HTMLElement>('.lazer-carousel-card') ?? null;
      if (!shellEl || !cardEl) continue;

      const center = centersCache.current.get(g.songKey);
      if (center === undefined) continue;
      const t = Math.min(1, Math.abs(center - viewCenter) / taperRangePx);
      const indent = CENTER_INDENT_PX + (BANNER_MAX_INDENT_PX - CENTER_INDENT_PX) * Math.pow(t, BANNER_TAPER_EXPONENT);
      const targetLeft = g.songKey === selectedKey ? selectedShrinkPx : baseShrinkPx + indent;
      const transition = bannerAnimations.current.get(g.songKey);
      let left = targetLeft;
      if (transition) {
        const rawP = Math.min(1, Math.max(0, (now - transition.startedAt) / BANNER_SELECTION_DURATION_MS));
        const eased = easeOutQuint(rawP);
        left = transition.from + (targetLeft - transition.from) * eased;
        if (rawP === 1) bannerAnimations.current.delete(g.songKey);
      }
      renderedCardLeftPx.current.set(g.songKey, left);
      const shellLeft = g.songKey === selectedKey ? left - 36 : left;
      const shellLeftStr = `${shellLeft}px`;
      if (shellEl.style.marginLeft !== shellLeftStr) shellEl.style.marginLeft = shellLeftStr;
      if (g.songKey === selectedKey) {
        const shellWidth = `calc(100% - ${left}px + 36px)`;
        if (shellEl.style.width !== shellWidth) shellEl.style.width = shellWidth;
      } else if (shellEl.style.width) {
        shellEl.style.width = '';
      }

      const diffs = el.querySelector<HTMLElement>('.lazer-carousel-diffs');
      if (diffs) {
        const rows = diffs.querySelectorAll<HTMLElement>('.lazer-carousel-diff-row');
        rows.forEach((row) => {
          const rowCenter = el.offsetTop + getOffsetTopWithin(row, el) + row.offsetHeight / 2;
          const rowT = Math.min(1, Math.abs(rowCenter - viewCenter) / taperRangePx);
          const rowIndent = CENTER_INDENT_PX + (DIFF_MAX_INDENT_PX - CENTER_INDENT_PX) * Math.pow(rowT, 0.85);
          const rowLeft = g.songKey === selectedKey && row.classList.contains('is-selected')
            ? clientWidth * SELECTED_DIFF_LEFT_FRACTION
            : diffBaseShrinkPx + rowIndent;
          const rowLeftPx = Math.round(rowLeft);
          const rowLeftStr = `${rowLeftPx}px`;
          const rowWidthStr = `calc(100% - ${rowLeftPx}px)`;
          if (row.style.marginLeft !== rowLeftStr) row.style.marginLeft = rowLeftStr;
          if (row.style.marginRight !== '0px') row.style.marginRight = '0px';
          if (row.style.width !== rowWidthStr) row.style.width = rowWidthStr;
        });
      }
    }

    const thumb = scrollThumbRef.current;
    if (thumb) {
      const scrollable = scrollHeight - clientHeight;
      if (scrollable <= 1) {
        if (thumb.style.opacity !== '0') thumb.style.opacity = '0';
      } else {
        if (thumb.style.opacity !== '1') thumb.style.opacity = '1';
        const trackH = Math.max(1, clientHeight - topSpacerRef.current);
        const thumbH = Math.min(trackH, Math.max(28, Math.round((clientHeight / scrollHeight) * trackH)));
        const top = Math.round((scrollTop / scrollable) * (trackH - thumbH));
        const height = `${thumbH}px`;
        const transform = `translateY(${top}px)`;
        if (thumb.style.height !== height) thumb.style.height = height;
        if (thumb.style.transform !== transform) thumb.style.transform = transform;
      }
    }
  };

  const tickMotion = (now: number) => {
    motionRaf.current = 0;
    const container = containerRef?.current;
    if (!container) {
      scrollGlideRef.current = null;
      return;
    }

    const glide = scrollGlideRef.current;
    if (glide) {
      const rawP = Math.min(1, Math.max(0, (now - glide.t0) / GLIDE_DURATION_MS));
      const eased = easeOutQuint(rawP);
      container.scrollTop = glide.fromTop + (glide.toTop - glide.fromTop) * eased;
      if (rawP === 1) scrollGlideRef.current = null;
    }

    updateTaper(now);

    if (scrollGlideRef.current || bannerAnimations.current.size > 0) {
      motionRaf.current = requestAnimationFrame(tickMotion);
    }
  };

  const scheduleMotion = () => {
    if (motionRaf.current) return;
    motionRaf.current = requestAnimationFrame(tickMotion);
  };

  // Persistent scroll/resize/interruption listeners mounted once per container
  // so selection state updates never tear down an in-flight concurrent glide.
  useEffect(() => {
    const container = containerRef?.current;
    if (!container) return;

    const handleResize = () => {
      scrollGlideRef.current = null;
      bannerAnimations.current.clear();
      const cur = containerRef?.current;
      if (cur) {
        syncDiffBase();
        measureCenters();
      }
      scheduleMotion();
    };
    const cancelGlideOnUserInput = () => {
      scrollGlideRef.current = null;
    };

    container.addEventListener('scroll', scheduleMotion, { passive: true });
    window.addEventListener('resize', handleResize);
    container.addEventListener('wheel', cancelGlideOnUserInput, { passive: true });
    container.addEventListener('touchstart', cancelGlideOnUserInput, { passive: true });
    container.addEventListener('pointerdown', cancelGlideOnUserInput);

    return () => {
      container.removeEventListener('scroll', scheduleMotion);
      window.removeEventListener('resize', handleResize);
      container.removeEventListener('wheel', cancelGlideOnUserInput);
      container.removeEventListener('touchstart', cancelGlideOnUserInput);
      container.removeEventListener('pointerdown', cancelGlideOnUserInput);
      if (motionRaf.current) {
        cancelAnimationFrame(motionRaf.current);
        motionRaf.current = 0;
      }
      scrollGlideRef.current = null;
      bannerAnimations.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef]);

  // Synchronous pre-paint pass: measures final layout centres and launches
  // both the song-banner selection expansion and the one-shot centre scroll
  // glide on the exact same frame so they run concurrently in lockstep.
  useIsomorphicLayoutEffect(() => {
    const container = containerRef?.current;
    if (!container) return;

    for (const key of renderedCardLeftPx.current.keys()) {
      if (!itemEls.current.has(key)) renderedCardLeftPx.current.delete(key);
    }

    syncDiffBase();
    measureCenters();

    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const prevKey = prevSelectedKeyRef.current;
    if (prevKey !== selectedGroupKey) {
      const animatedKeys = [prevKey, selectedGroupKey].filter(
        (key, index, keys): key is string => Boolean(key) && keys.indexOf(key) === index,
      );
      bannerAnimations.current.clear();

      if (hasInitializedRef.current && !reducedMotion) {
        // Seed every changed banner from its actual current layout margin. The
        // rAF motion loop owns margin-left from this point onward, so React's
        // reflow and the taper calculation cannot snap over the animation.
        for (const key of animatedKeys) {
          const shell = itemEls.current.get(key)?.firstElementChild as HTMLElement | null;
          if (!shell) continue;
          const measuredShellLeft = Number.parseFloat(getComputedStyle(shell).marginLeft);
          const trackedLeft = renderedCardLeftPx.current.get(key);
          const measuredLeft = Number.isFinite(measuredShellLeft)
            ? measuredShellLeft + (key === prevKey ? 36 : 0)
            : undefined;
          const fromLeft = measuredLeft ?? trackedLeft;
          if (fromLeft !== undefined) {
            bannerAnimations.current.set(key, { from: fromLeft, startedAt: now });
          }
        }

        // Warm the slimcover decode before animating so the first clip frame
        // doesn't block on image decode at the expanded size.
        const coverUrl = groupsRef.current.find((g) => g.songKey === selectedGroupKey)?.coverUrl;
        if (coverUrl && typeof Image !== 'undefined') {
          const im = new Image();
          im.referrerPolicy = 'no-referrer';
          im.src = coverUrl;
          void im.decode?.().catch(() => undefined);
        }
      }
    }
    prevSelectedKeyRef.current = selectedGroupKey;

    if (scrollGlideRef.current && !itemEls.current.has(scrollGlideRef.current.key)) {
      scrollGlideRef.current = null;
    }
    if (centerSignal && centerSignal.nonce !== lastCenterNonceRef.current) {
      scrollGlideRef.current = null;
      const dest = computeSelectionDest(container, centerSignal.key);
      if (dest !== null) {
        lastCenterNonceRef.current = centerSignal.nonce;
        const dist = dest - container.scrollTop;
        if (Math.abs(dist) >= 2) {
          if (reducedMotion) {
            scrollGlideRef.current = null;
            container.scrollTop = dest;
          } else {
            scrollGlideRef.current = {
              fromTop: container.scrollTop,
              toTop: dest,
              t0: now,
              key: centerSignal.key,
            };
          }
        } else {
          scrollGlideRef.current = null;
        }
      }
    }

    updateTaper();
    if (groupsRef.current.length > 0) {
      hasInitializedRef.current = true;
    }
    setListReady(groupsRef.current.length > 0);

    if (scrollGlideRef.current || bannerAnimations.current.size > 0) {
      scheduleMotion();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerRef, songGroups, expandedSongKey, selectedGroupKey, selectedMapId, centerSignal?.nonce, TOP_SPACER_PX]);

  // The scroll container stays mounted across loading → loaded → filtered
  // transitions (same element, same ref). Remounting it when songs first
  // appear resets scrollTop and replays the spacer/taper measurements from
  // scratch, which reads as a position glitch at the top of the list.
  // The wrapper bleeds through the column gutter (negative right margin) so
  // banners sit flush to the screen edge; the search/filter rows above
  // keep their own padding and stay inset. The overlay thumb floats on top
  // of the banner art because the native bar is hidden (it would otherwise
  // sit between the banners and the edge).
  const carouselWrapClassName =
    'flex-1 relative min-h-0 flex flex-col mr-[-8px] lg:mr-[-12px]';
  const carouselClassName =
    'lazer-carousel-scroll lazer-carousel-taper flex-1 overflow-y-auto overflow-x-hidden pl-4 pr-0 flex flex-col gap-0 relative z-10 min-h-0';
  const carouselOverlay = (
    <div
      className="pointer-events-none absolute bottom-0 right-0 w-[10px] z-20"
      style={{ top: TOP_SPACER_PX }}
      aria-hidden="true"
    >
      <div
        ref={scrollThumbRef}
        className="absolute right-[1px] top-0 w-[8px] rounded-full bg-white/30 shadow-[0_0_6px_rgba(0,0,0,0.55)]"
        style={{ opacity: 0 }}
      />
    </div>
  );

  if (songGroups.length === 0) {
    return (
      <div className={carouselWrapClassName}>
        <div
          ref={containerRef}
          className={carouselClassName}
          id="song-select-carousel-container"
        >
          {isLoading ? (
            <div className="flex-1 flex items-center justify-center min-h-[240px]" role="status" aria-label="Loading beatmaps">
              <Loader2 className="h-8 w-8 text-white/70 animate-spin" />
            </div>
          ) : (
            <div className="flex-1 flex items-center justify-center min-h-[240px]">
              <div className="bg-[#0c0c14]/80 border border-white/10 p-8 rounded-xs flex flex-col items-center justify-center text-center text-slate-400 shadow-xl gap-2">
                <Info className="h-6 w-6 text-slate-500" />
                <p className="text-xs font-sans font-black tracking-widest uppercase">No beatmaps matches discovered</p>
                <p className="text-[10px] text-slate-500 font-mono max-w-xs uppercase">Tweak your star rating boundaries or search query</p>
              </div>
            </div>
          )}
        </div>
        {carouselOverlay}
      </div>
    );
  }

  return (
    <div className={carouselWrapClassName}>
      <div
        ref={containerRef}
        className={carouselClassName}
        id="song-select-carousel-container"
        // Hidden until the pre-paint taper pass lands, so fallback indents are
        // never flashed at the top when the banners first appear.
        style={listReady ? undefined : { visibility: 'hidden' }}
      >
      {/* Top spacer reserves the floating filter overlay; list snaps to the
          top of the visible area below it. */}
      {TOP_SPACER_PX > 0 && (
        <div aria-hidden="true" style={{ height: TOP_SPACER_PX, flexShrink: 0 }} />
      )}
      {songGroups.map((group, groupIndex) => {
        const isGroupActive = selectedGroupKey === group.songKey;
        // Expansion is driven only by expandedSongKey. Clicking the active
        // banner keeps its diff list open; it only collapses when another
        // song's diffs are opened.
        const isExpanded = expandedSongKey === group.songKey;
        // First-paint indent before the rAF taper measures the viewport:
        // the selected banner starts at ~96% width (4% left inset, 15%
        // longer) while every other banner starts at the ~83.5% width
        // (16.5% left inset) with the rest falling back to the discrete
        // focus index on top. The scroll handler takes over immediately
        // after with the pixel-measured equivalent.
        // Cheap arithmetic only — sorting, star ratings, and history scans
        // live inside the memoized card below.
        const fallbackTaperPx = isGroupActive
          ? 0
          : CENTER_INDENT_PX + Math.min(Math.abs(groupIndex - focusIndex), 5) * 4;
        const prevRenderedLeft = renderedCardLeftPx.current.get(group.songKey);
        // Keep React's commit at the last painted margin. The motion loop will
        // take over after layout and interpolate from that exact position;
        // recalculating the fallback here would make deselection snap first.
        const fallbackIndentPx = prevRenderedLeft !== undefined
          ? `${prevRenderedLeft}px`
          : isGroupActive
            ? '4%'
            : `calc(16.5% + ${fallbackTaperPx}px)`;
        const fallbackExtendRightPx = isGroupActive ? SELECTED_RIGHT_EXTEND_PX : UNSELECTED_RIGHT_OVERLAP_PX;
        const prevGroupKey = groupIndex > 0 ? (songGroups[groupIndex - 1]?.songKey ?? null) : null;
        const fallbackBelowExpanded = prevGroupKey !== null && prevGroupKey === expandedSongKey && prevGroupKey !== group.songKey;
        const fallbackMarginTopPx = groupIndex === 0 ? 0 : isGroupActive || fallbackBelowExpanded ? SELECTED_GAP_PX : -UNSELECTED_OVERLAP_PX;

        return (
          <CarouselGroupCard
            key={group.songKey}
            group={group}
            isActive={isGroupActive}
            isExpanded={isExpanded}
            isFavorite={favoriteSet.has(group.songKey)}
            disableBackgroundPictures={disableBackgroundPictures}
            disableLocalBackground={disableBackgroundPictures}
            selectedMapId={isExpanded ? selectedMapId : undefined}
            fallbackIndentPx={fallbackIndentPx}
            fallbackExtendRightPx={fallbackExtendRightPx}
            fallbackMarginTopPx={fallbackMarginTopPx}
            onSelectGroup={onSelectGroup}
            onSelectDifficulty={onSelectDifficulty}
            onStartPlay={onStartPlay}
            onToggleFavorite={onToggleFavorite}
            onHoverGroup={onHoverGroup}
            onLeaveGroup={onLeaveGroup}
            getStarRating={getStarRating}
            getGradeBadgeClass={getGradeBadgeClass}
            registerItem={registerItem}
          />
        );
      })}
      {/* Small bottom pad only; no centring gap. */}
      <div aria-hidden="true" style={{ height: BOTTOM_SPACER_PX, flexShrink: 0 }} />
      </div>
      {carouselOverlay}
    </div>
  );
}
