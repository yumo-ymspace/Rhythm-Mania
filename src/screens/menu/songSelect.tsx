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

import React, { useState, useRef, useEffect, useCallback, useDeferredValue } from 'react';
import JSZip from 'jszip';
import { motion, AnimatePresence } from 'motion/react';
import { Search, Upload, Sliders, Trash2, ChevronDown } from 'lucide-react';
import { type Beatmap, type GameSettings, type PlayHistoryRecord } from '../../types';
import { parseBeatmap, parseMediaPaths } from '../../utils/beatmaps/beatmapParser';
import { AssetLifecycleManager } from '../../utils/media/assetLifecycle';
import { MAX_COMPRESSED_SIZE_BYTES, validateZipLimits, sanitizeCssUrl, decodeBoundedUtf8, createZipExtractionBudget } from '../../utils/ui-support/securityLimits';
import { storageManager } from '../../utils/storage/storageManager';
import { importOskSkin } from '../../utils/beatmaps/skinImport';
import { preloadBeatmapBackgrounds, unpackBeatmap } from '../../utils/beatmaps/unpackHelper';
import { computeBeatmapHash } from '../../utils/replays/replayManager';
import { computeChecksum } from '../../utils/beatmaps/checksum';
import { extractZipEntry } from '../../utils/beatmaps/zipResolver';
import { previewPlayer } from '../../audio/previewPlayer';
import { pickAdjacentIndex } from '../../utils/media/nowPlaying';
import { getCachedStarRating, buildSongMapsIndex } from '../../utils/storage/songSelectCache';
import { calculateManiaDifficultyAttributes } from '../../gameplay/mania/ruleset/difficultyCalculator';
import { contrastTextOn, hexWithAlpha, sampleStarDifficultyColor, STRAIN_STAR_RATING_VERSION } from '../../utils/beatmaps/starRating';
import { SCROLL_SPEED_MAX, SCROLL_SPEED_MIN } from '../../utils/settings/defaultSettings';
import { computeScrollTravelTimeMs } from '../../gameplay/mania/playfield/frame/playfieldLayout';
import { getCatalogSetMetadata } from '../../utils/storage/catalogSetMetadata';
import { fetchOfficialSet, lookupCatboyChartByChecksum, officialChartRevisionId } from '../../utils/beatmaps/mirrorCatalog';

import ModSelectOverlay from './modSelectOverlay';
import { TriangleField } from '../global/index';
import { SongSelectFooter } from './songSelectFooter';
import { SongSelectCarousel } from './songSelectCarousel';
import { SongSelectLeftPanel } from './songSelectLeftPanel';

function recordMatchesSelectedChart(record: PlayHistoryRecord, map: Beatmap): boolean {
  if (record.beatmapId === map.id) return true;
  if (map.beatmapHash && record.beatmapHash === map.beatmapHash) return true;
  if (map.chartRevisionId && record.chartRevisionId === map.chartRevisionId) return true;
  if (map.catalogMapId && record.catalogMapId === map.catalogMapId) return true;
  return false;
}

function compareLocalScoreRows(a: PlayHistoryRecord, b: PlayHistoryRecord): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
  return (b.timestamp || 0) - (a.timestamp || 0);
}

function getPreviewStartMs(map: Beatmap): number {
  return map.previewTime != null && map.previewTime >= 0
    ? map.previewTime
    : (map.duration || 180) * 400;
}

function getGradeBadgeClass(grade: string): string {
  switch (grade) {
    case 'SS':
    case 'S':
      return 'bg-amber-400/20 text-amber-300 border border-amber-400/40';
    case 'A':
      return 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40';
    case 'B':
      return 'bg-blue-400/20 text-blue-300 border border-blue-400/40';
    case 'C':
      return 'bg-purple-400/20 text-purple-300 border border-purple-400/40';
    case 'D':
      return 'bg-rose-400/20 text-rose-300 border border-rose-400/40';
    default:
      return 'bg-slate-700/40 text-slate-300 border border-white/10';
  }
}

// Star-rating filter range. The slider spans 0..STAR_FILTER_MAX, and the
// top position means "no upper limit" so charts above the slider range
// (MAX_STAR_RATING is 20) still show by default.
const STAR_FILTER_MAX = 15;
const LAST_SELECTED_STAR_RATING_KEY = 'rhythm_mania_v1_last_selected_star_rating';

/** A beatmap plus the optional saved/catalog metadata Song Select reads. */
type SongSelectMap = Beatmap & {
  packageId?: string | undefined;
  parentPackageId?: string | undefined;
  audioFilename?: string | undefined;
  videoFilename?: string | null | undefined;
  bgFilename?: string | null | undefined;
  originalContent?: string | undefined;
  importedAt?: number | undefined;
  isCached?: boolean | undefined;
  difficultiesSummary?: string[];
  difficultsSummary?: string[];
};

/** One artist/title song group in the carousel. */
interface SongGroup {
  songKey: string;
  title: string;
  artist: string;
  creator?: string;
  coverUrl?: string | undefined;
  packageId?: string | undefined;
  bgUrl?: string | undefined;
  difficultiesSummary?: string[];
  maps: SongSelectMap[];
}

function formatImportError(fileName: string, error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error || 'Unknown import error.');
  if (/timing point/i.test(reason)) return `Timing-point error in "${fileName}": ${reason}`;
  if (/mania maps only|unsupported beatmap mode/i.test(reason)) return `Unsupported map mode in "${fileName}": ${reason}`;
  if (/key count|CircleSize|1K through 10K/i.test(reason)) return `Unsupported key count in "${fileName}": ${reason}`;
  if (/hit object|playable hit notes/i.test(reason)) return `Hit-object error in "${fileName}": ${reason}`;
  if (/hold/i.test(reason)) return `Hold-note error in "${fileName}": ${reason}`;
  if (/security exception|size limit|exceeds/i.test(reason)) return `Import limit/security error in "${fileName}": ${reason}`;
  if (/zip|package|archive/i.test(reason)) return `Package error in "${fileName}": ${reason}`;
  return `Import error in "${fileName}": ${reason}`;
}

interface SongSelectProps {
  settings: GameSettings;
  updateSettings: (s: Partial<GameSettings>) => void;
  onSelectMap: (map: Beatmap) => void;
  onOpenSettings: () => void;
  customMaps: Beatmap[];
  onImportBeatmap: (map: Beatmap) => void;
  onImportPackage: (packageId: string, name: string, blob: Blob, maps: Beatmap[]) => Promise<void>;
  onDeleteSongGroup?: (mapIds: string[]) => void;
  onBack?: () => void;
  onOpenOnlineCatalog?: () => void;
  onNotification?: (title: string, detail: string) => string | void;
  onUpdateNotification?: (id: string, title: string, detail: string) => void;
  onErrorNotification?: (detail: string) => void;
  onWatchReplay?: ((record: PlayHistoryRecord, beatmap?: Beatmap) => Promise<{ success: boolean; error?: string }> | void) | undefined;
  playHistory?: PlayHistoryRecord[];
  // When false (fresh app load), Song Select will not pre-select any map.
  // When true (returning from gameplay/replay), it resumes the last selected map.
  shouldAutoSelectOnMount?: boolean;
  // True while beatmaps are still loading (IndexedDB/migration). Shows a
  // bare spinner in the carousel until song banners are ready.
  isLoading?: boolean;
  /** Reports the currently selected map (slim metadata) for the Now Playing bar. */
  onPreviewTrackChange?: (track: { id: string; title: string; artist: string; bgUrl?: string | undefined; audioUrl?: string | undefined } | null) => void;
  /** Receives the Next/Previous stepper for the Now Playing bar (dir + shuffle). Returns true when the selection actually changed. */
  onRegisterStep?: (step: (dir: 1 | -1, shuffle: boolean) => boolean) => void;
  /** Explicit pause from the Now Playing bar: suppresses preview autoplay. */
  previewPaused?: boolean;
  /** Menu track handed into Song Select, preserving its live position. */
  previewHandoff?: { mapId: string; src: string; positionSec: number } | null;
  /** True only for the first Song Select visit in this app session. */
  freshEntry?: boolean;
}

export default function SongSelect({
  settings,
  updateSettings,
  onSelectMap,
  onOpenSettings,
  customMaps,
  onImportBeatmap,
  onImportPackage,
  onDeleteSongGroup,
  onBack,
  onOpenOnlineCatalog,
  onNotification,
  onUpdateNotification,
  onErrorNotification,
  onWatchReplay,
  playHistory = [],
  shouldAutoSelectOnMount = false,
  isLoading = false,
  onPreviewTrackChange,
  onRegisterStep,
  previewPaused = false,
  previewHandoff = null,
  freshEntry = false,
}: SongSelectProps) {
  // Search & Basic UI State
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedCustomMapId, setSelectedCustomMapId] = useState<string>(() => {
    if (previewHandoff?.mapId) return previewHandoff.mapId;
    if (shouldAutoSelectOnMount && typeof window !== 'undefined') {
      const savedLastId = localStorage.getItem('rhythm_mania_v1_last_selected_map_id');
      if (savedLastId) return savedLastId;
    }
    return '';
  });
  const [lastSelectedDifficultyBySong, setLastSelectedDifficultyBySong] = useState<Record<string, string>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem('rhythm_mania_v1_last_diff_by_song');
        if (!saved) return {};
        const parsed = JSON.parse(saved);
        if (!parsed || typeof parsed !== 'object') return {};
        // Drop legacy title-scoped keys ("artist - title" and
        // "diffname:artist - title"): they are shared by every song with the
        // same name, so keeping them lets selecting one same-name song
        // resume the other's difficulty. Only songKey-scoped keys
        // (package_*/local_map_* and their diffname: variants) are unique
        // per song group.
        const cleaned: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v !== 'string') continue;
          if (k.startsWith('package_') || k.startsWith('local_map_')) {
            cleaned[k] = v;
          } else if (
            (k.startsWith('diffname:package_') || k.startsWith('diffname:local_map_'))
          ) {
            cleaned[k] = v;
          }
        }
        return cleaned;
      } catch (e) {
        console.warn('Failed to load last selected difficulty by song:', e);
      }
    }
    return {};
  });
  const lastSelectedDifficultyBySongRef = useRef(lastSelectedDifficultyBySong);
  lastSelectedDifficultyBySongRef.current = lastSelectedDifficultyBySong;
  const [unpackTrigger, setUnpackTrigger] = useState<number>(0);
  const [manualExpandedSongKey, setManualExpandedSongKey] = useState<string | null>(null);
  const [showOptionsMenu, setShowOptionsMenu] = useState<boolean>(false);
  const carouselContainerRef = useRef<HTMLDivElement | null>(null);
  const activeItemRef = useRef<HTMLDivElement | null>(null);
  // The filter stack floats over the top of the carousel (which runs up to
  // the toolbar), so the scroll content reserves a top spacer matching the
  // stack height to keep the first banners from hiding underneath it.
  const filterStackRef = useRef<HTMLDivElement | null>(null);
  const [filterStackH, setFilterStackH] = useState(0);
  useEffect(() => {
    const el = filterStackRef.current;
    if (!el) return;
    const measure = () => setFilterStackH(el.offsetHeight);
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, []);

  // One-time carousel centring (osu!lazer ScrollToSelection behaviour):
  // explicit selections request a single animated centre of the chosen
  // difficulty row; free scrolling afterwards is never forced back. The
  // carousel owns the animation and skips it when already centred.
  const [carouselCenterSignal, setCarouselCenterSignal] = useState<{ key: string; nonce: number } | undefined>(undefined);
  const carouselCenterNonceRef = useRef(0);
  const requestCarouselCenter = useCallback((songKey: string) => {
    if (!songKey) return;
    carouselCenterNonceRef.current += 1;
    setCarouselCenterSignal({ key: songKey, nonce: carouselCenterNonceRef.current });
  }, []);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'o') {
        e.preventDefault();
        const tag = document.activeElement?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA') onOpenSettings();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onOpenSettings]);

  const [scrollSpeedToast, setScrollSpeedToast] = useState<string | null>(null);
  const scrollSpeedToastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // F3 / F4 and Ctrl+/- / Ctrl+= for scroll speed adjustment on song select
  useEffect(() => {
    const handleScrollSpeedKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      let delta = 0;
      if (e.key === 'F3') {
        delta = -1;
      } else if (e.key === 'F4') {
        delta = 1;
      } else if (e.ctrlKey || e.metaKey) {
        if (e.key === '-' || e.key === '_') {
          delta = -1;
        } else if (e.key === '=' || e.key === '+') {
          delta = 1;
        }
      }

      if (delta !== 0) {
        e.preventDefault();
        const currentSpeed = settings.scrollSpeed ?? 21;
        const newSpeed = Math.max(SCROLL_SPEED_MIN, Math.min(SCROLL_SPEED_MAX, Math.round((currentSpeed + delta) * 10) / 10));
        if (newSpeed !== currentSpeed) {
          updateSettings({ scrollSpeed: newSpeed });
        }
        const travelMs = computeScrollTravelTimeMs(newSpeed);
        setScrollSpeedToast(`${newSpeed}x (~${travelMs}ms)`);
        if (scrollSpeedToastTimeoutRef.current) clearTimeout(scrollSpeedToastTimeoutRef.current);
        scrollSpeedToastTimeoutRef.current = setTimeout(() => {
          setScrollSpeedToast(null);
        }, 1500);
      }
    };

    window.addEventListener('keydown', handleScrollSpeedKeyDown);
    return () => {
      window.removeEventListener('keydown', handleScrollSpeedKeyDown);
      if (scrollSpeedToastTimeoutRef.current) clearTimeout(scrollSpeedToastTimeoutRef.current);
    };
  }, [settings.scrollSpeed, updateSettings]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [songDeleteConfirmKey, setSongDeleteConfirmKey] = useState<string | null>(null);


  // High-fidelity options, filters, details state variables
  const [minStar, setMinStar] = useState<number>(0.0);
  const [maxStar, setMaxStar] = useState<number>(STAR_FILTER_MAX);
  const [sortBy, setSortBy] = useState<string>('Title');
  const [groupBy, setGroupBy] = useState<string>('None');
  const [collectionFilter, setCollectionFilter] = useState<string>('All beatmaps');
  const [openFilterMenu, setOpenFilterMenu] = useState<'sort' | 'group' | 'collection' | null>(null);
  const [showModsModal, setShowModsModal] = useState<boolean>(false);
  const [leftPanelTab, setLeftPanelTab] = useState<'details' | 'ranking'>('ranking');
  const starTrackRef = useRef<HTMLDivElement | null>(null);
  const starDragTargetRef = useRef<'min' | 'max' | null>(null);

  const clampStar = (v: number): number => Math.max(0, Math.min(STAR_FILTER_MAX, Math.round(v * 10) / 10));

  const setStarBound = (which: 'min' | 'max', v: number) => {
    const nv = clampStar(v);
    if (which === 'min') {
      setMinStar(nv);
      if (nv > maxStar) setMaxStar(nv);
    } else {
      setMaxStar(nv);
      if (nv < minStar) setMinStar(nv);
    }
  };

  const starValueFromClientX = (clientX: number): number => {
    const el = starTrackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clampStar(((clientX - rect.left) / rect.width) * STAR_FILTER_MAX);
  };

  const handleStarTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const v = starValueFromClientX(e.clientX);
    const distMin = Math.abs(v - minStar);
    const distMax = Math.abs(v - maxStar);
    const target: 'min' | 'max' = distMin <= distMax ? 'min' : 'max';
    starDragTargetRef.current = target;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setStarBound(target, v);
  };

  const handleStarTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = starDragTargetRef.current;
    if (!target) return;
    setStarBound(target, starValueFromClientX(e.clientX));
  };

  const endStarDrag = () => {
    starDragTargetRef.current = null;
  };

  // Number boxes double as drag handles: grabbing one drags its bound
  // (the track underneath still catches drags starting on the gradient).
  const handleStarChipPointerDown = (which: 'min' | 'max') => (e: React.PointerEvent<HTMLSpanElement>) => {
    starDragTargetRef.current = which;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setStarBound(which, starValueFromClientX(e.clientX));
  };
  const handleStarChipPointerMove = (e: React.PointerEvent<HTMLSpanElement>) => {
    const target = starDragTargetRef.current;
    if (!target) return;
    setStarBound(target, starValueFromClientX(e.clientX));
  };

  const handleStarTrackWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const step = e.deltaY > 0 ? -0.1 : 0.1;
    if (e.shiftKey) {
      setStarBound('max', maxStar + step);
    } else {
      setStarBound('min', minStar + step);
    }
  };

  // Favorites: stable song-group keys persisted to localStorage.
  // Only songKey-scoped values (package_*/local_map_*) are kept: legacy
  // title-scoped entries ("artist - title") are shared by same-name songs,
  // so keeping them would favorite/unfavorite every same-name banner together.
  const [favoriteSongs, setFavoriteSongs] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('rhythm_mania_v1_favorite_songs');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return parsed
              .filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 300)
              .filter((k) => k.startsWith('package_') || k.startsWith('local_map_'))
              .slice(0, 5000);
          }
        }
      } catch (e) {
        console.warn('Failed to load favorite songs:', e);
      }
    }
    return [];
  });

  useEffect(() => {
    try {
      localStorage.setItem('rhythm_mania_v1_favorite_songs', JSON.stringify(favoriteSongs));
    } catch (e) {
      console.warn('Failed to save favorite songs:', e);
    }
  }, [favoriteSongs]);

  const toggleFavorite = useCallback((songKey: string) => {
    setFavoriteSongs(prev =>
      prev.includes(songKey) ? prev.filter(k => k !== songKey) : [...prev, songKey]
    );
  }, []);





  // Clean raw local custom URL allocations prior to page reload/destruction
  useEffect(() => {
    return () => {
      // Intentionally NOT clearing blob URLs here, as those are required during gameplay and passed verbatim.
      // AssetLifecycleManager.clearAll(); (Removed to fix Audio Failed to Decode issues during handoff)
    };
  }, []);

  // Determine actual star rating dynamically (memoized per chart so
  // filtering/sorting/grouping never re-walks note arrays per render).
  // Stable reference so the carousel does not re-render on every parent render.
  const getStarRating = useCallback((map: SongSelectMap) => getCachedStarRating(map), []);

  // Difficulty pill/text colours: official osu!lazer star-difficulty colour
  // as a tinted chip (light colours read in their own colour, dark colours
  // in grey). Stable reference so the left panel does not re-render.
  const getDifficultyColor = useCallback((rating: number): React.CSSProperties => {
    const base = sampleStarDifficultyColor(rating);
    const text = contrastTextOn(base) === '#ffffff' ? '#cfd3da' : base;
    return {
      color: text,
      backgroundColor: hexWithAlpha(base, 0.16),
      border: `1px solid ${hexWithAlpha(base, 0.45)}`,
    };
  }, []);

  // Resolve locally stored uploads and previously downloaded mirror maps.
  const mergedCustomMaps = React.useMemo((): SongSelectMap[] => {
    const resolvedCustomMaps: SongSelectMap[] = [];
    
    // 1. Incorporate local custom maps with media blob checks
    customMaps.forEach((map) => {
      const cached = storageManager.lruMediaCache.get(map.id);
      resolvedCustomMaps.push({
        ...map,
        audioUrl: cached?.audioUrl || map.audioUrl,
        videoUrl: cached?.videoUrl || map.videoUrl,
        bgUrl: cached?.bgUrl || map.bgUrl,
        isCached: true,
        mode: map.mode !== undefined ? map.mode : 3
      });
    });

    return resolvedCustomMaps;
  }, [customMaps, unpackTrigger]);



  // Save selected map ID to local storage for persistent selection
  useEffect(() => {
    if (selectedCustomMapId) {
      localStorage.setItem('rhythm_mania_v1_last_selected_map_id', selectedCustomMapId);
    }
  }, [selectedCustomMapId]);

  // Stable song-key helpers: referenced by the cached diff index and all
  // grouping memos. useCallback keeps their identity stable so downstream
  // useMemo caches are not invalidated on every render.
  const getArtistTitleKey = useCallback((map: SongSelectMap) => {
    const mapArtist = map.artist || 'Unknown';
    const mapTitle = map.title || 'Untitled';
    return `${mapArtist.toLowerCase().trim()} - ${mapTitle.toLowerCase().trim()}`;
  }, []);

  const getMapSongKey = useCallback((map: SongSelectMap) => {
    const mapPkgId = map.parentPackageId || (map.packageId ? map.packageId.replace(/^pkg_/, '') : undefined);
    if (mapPkgId) return `package_${mapPkgId}`;
    // Standalone imports have no package identity. Keep same-name imports
    // separate instead of collapsing them into one song group.
    return map.id ? `local_map_${map.id}` : getArtistTitleKey(map);
  }, [getArtistTitleKey]);

  // Deferred search keeps typing responsive: the input updates immediately
  // while the expensive filter/sort/group pass runs at lower priority.
  const deferredSearchTerm = useDeferredValue(searchTerm);

  const getSlimCoverUrl = (map: SongSelectMap): string | undefined => {
    const mapCoverUrl = typeof map?.coverUrl === 'string' ? map.coverUrl : undefined;
    if (mapCoverUrl) return mapCoverUrl;

    let sourceSetId = Number(
      map?.sourceSetId || String(map?.catalogSetId || '').replace(/^osuapi_/, ''),
    );

    if (!Number.isInteger(sourceSetId) || sourceSetId < 1) {
      const pkgId = map?.parentPackageId || map?.packageId;
      if (typeof pkgId === 'string') {
        const match = pkgId.match(/(?:osuapi_|pkg_)?(\d{1,10})/);
        if (match) {
          const parsed = Number(match[1]);
          if (Number.isInteger(parsed) && parsed > 0) sourceSetId = parsed;
        }
      }
    }

    if ((!Number.isInteger(sourceSetId) || sourceSetId < 1) && typeof map?.originalContent === 'string') {
      const match = map.originalContent.match(/^BeatmapSetID\s*:\s*(\d+)/im);
      if (match) {
        const parsed = Number(match[1]);
        if (Number.isInteger(parsed) && parsed > 0) sourceSetId = parsed;
      }
    }

    if (!Number.isInteger(sourceSetId) || sourceSetId < 1) return undefined;

    return getCatalogSetMetadata(sourceSetId)?.slimCoverUrl
      || `https://assets.ppy.sh/beatmaps/${sourceSetId}/covers/slimcover@2x.jpg`;
  };

  // Cached diff index: songKey -> sibling diffs. Built once per map-array
  // change so expanding a song banner, resolving the remembered difficulty,
  // and reading the current song's diffs are O(1) lookups instead of O(n)
  // scans — no .osz unpack is needed to list diff names/info.
  const songMapsByKey = React.useMemo(
    () => buildSongMapsIndex(mergedCustomMaps, getMapSongKey),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mergedCustomMaps],
  );

  // Filter and prepare display beatmaps. Star ratings come from the
  // memoized cache (no per-render note walks); search uses the deferred
  // value so typing never blocks on the filter/sort pass.
  const filteredCustomMaps = React.useMemo(() => {
    const q = deferredSearchTerm.trim().toLowerCase();
    const hasQuery = q.length > 0;
    return mergedCustomMaps.filter(map => {
       // Song Select exposes mania charts only.
       if (map.mode !== undefined && map.mode !== 3) return false;

      // Filter by search text query
      if (hasQuery) {
        const title = (map.title || '').toLowerCase();
        const artist = (map.artist || '').toLowerCase();
        const creator = (map.creator || '').toLowerCase();
        if (!title.includes(q) && !artist.includes(q) && !(creator && creator.includes(q))) return false;
      }

      // Filter by dynamic star limits (max at the top position = no upper bound)
      const rating = getStarRating(map);
      if (rating < minStar || (maxStar < STAR_FILTER_MAX && rating > maxStar)) return false;

      // Filter by collection
      if (collectionFilter === 'Favorites') {
        if (!favoriteSongs.includes(getMapSongKey(map))) return false;
      }

      return true;
    }).sort((a, b) => {
      if (groupBy === 'Artist') {
        const c = a.artist.localeCompare(b.artist);
        if (c !== 0) return c;
      } else if (groupBy === 'Creator') {
        const c = (a.creator || '').localeCompare(b.creator || '');
        if (c !== 0) return c;
      }
      if (sortBy === 'Title') return a.title.localeCompare(b.title);
      if (sortBy === 'Artist') return a.artist.localeCompare(b.artist);
      if (sortBy === 'Difficulty') return getStarRating(b) - getStarRating(a);
      if (sortBy === 'BPM') return (b.bpm || 0) - (a.bpm || 0);
      if (sortBy === 'Length') return (b.duration || 0) - (a.duration || 0);
      if (sortBy === 'Date Added') {
        const delta = (b.importedAt || 0) - (a.importedAt || 0);
        return delta !== 0 ? delta : a.title.localeCompare(b.title);
      }
      return 0;
    });
  }, [mergedCustomMaps, deferredSearchTerm, minStar, maxStar, collectionFilter, sortBy, groupBy, favoriteSongs, getStarRating, getMapSongKey]);

  const persistLastDifficultyForMap = useCallback((map: SongSelectMap) => {
    if (!map?.id) return;
    const rating = getStarRating(map);
    // SongKey-scoped only. Never write artist/title keys: two different
    // songs with the same name share that string, so writing it here lets
    // one song overwrite (and later steal) the other's remembered difficulty.
    const songKey = getMapSongKey(map);
    const keys = new Set<string>([songKey]);
    if (map.parentPackageId) keys.add(`package_${map.parentPackageId}`);
    if (map.packageId) keys.add(`package_${String(map.packageId).replace(/^pkg_/, '')}`);
    // Difficulty name fallback (used when map ids are rebuilt on re-import),
    // scoped to this song group so same diff names in same-name songs can't collide.
    const metaKey = `diffname:${songKey}`;

    setLastSelectedDifficultyBySong(prev => {
      const updated = { ...prev };
      keys.forEach((k) => { updated[k] = map.id; });
      if (map.difficulty) updated[metaKey] = String(map.difficulty);
      lastSelectedDifficultyBySongRef.current = updated;
      try {
        localStorage.setItem('rhythm_mania_v1_last_diff_by_song', JSON.stringify(updated));
        if (Number.isFinite(rating)) {
          localStorage.setItem(LAST_SELECTED_STAR_RATING_KEY, String(rating));
        }
      } catch (e) {
        console.warn('Failed to save last selected difficulty by song:', e);
      }
      return updated;
    });
  }, [getMapSongKey]);

  // Save selected difficulty for the song (selection changes are rare;
  // a single linear find here is negligible vs the per-frame filter path).
  useEffect(() => {
    if (selectedCustomMapId) {
      const selectedMap = mergedCustomMaps.find(m => m.id === selectedCustomMapId);
      if (selectedMap) {
        persistLastDifficultyForMap(selectedMap);
      }
    }
  }, [selectedCustomMapId, mergedCustomMaps, persistLastDifficultyForMap]);

  // Load last selected map ID on mount/update if none is currently selected.
  // Suppressed on fresh app loads (shouldAutoSelectOnMount === false) so the
  // user starts with a clean, unselected Song Select; only returns from a
  // finished/quit gameplay session opt into auto-resuming the last played map.
  useEffect(() => {
    if (selectedCustomMapId || filteredCustomMaps.length === 0) return;
    const savedLastId = previewHandoff?.mapId
      || (!freshEntry && typeof window !== 'undefined'
        ? localStorage.getItem('rhythm_mania_v1_last_selected_map_id')
        : null);
    const savedMap = savedLastId
      ? filteredCustomMaps.find((m) => m.id === savedLastId)
      : undefined;
    // A menu handoff or persisted selection wins. Otherwise this is the first
    // Song Select visit, so choose a random downloaded chart instead of the
    // title-sorted first entry.
    const nextMap = savedMap
      || filteredCustomMaps[Math.floor(Math.random() * filteredCustomMaps.length)];
    if (nextMap) {
      void handleSelectCustomMap(nextMap, false, true);
      requestCarouselCenter(getMapSongKey(nextMap));
    }
  }, [filteredCustomMaps, selectedCustomMapId, previewHandoff, shouldAutoSelectOnMount]);

  // Group maps by normalized artist & title
  const songGroups = React.useMemo(() => {
    const groupsMap = new Map<string, SongGroup>();

    filteredCustomMaps.forEach((map) => {
      const songKey = getMapSongKey(map);
      
      let group = groupsMap.get(songKey);
      if (!group) {
        const mapTitle = map.title || 'Untitled';
        const mapArtist = map.artist || 'Unknown';
        group = {
          songKey,
          title: mapTitle,
          artist: mapArtist,
          creator: map.creator,
            coverUrl: getSlimCoverUrl(map),
          packageId: map.packageId,
          bgUrl: map.bgUrl,
          difficultiesSummary: map.difficultiesSummary || map.difficultsSummary || [],
          maps: []
        };
        groupsMap.set(songKey, group);
      } else {
        if (!group.bgUrl && map.bgUrl) group.bgUrl = map.bgUrl;
        if (!group.coverUrl) group.coverUrl = getSlimCoverUrl(map);
        if (!group.creator && map.creator) group.creator = map.creator;
      }
      
      const mapDiffs = map.difficultiesSummary || map.difficultsSummary;
      if (mapDiffs && mapDiffs.length > (group.difficultiesSummary?.length || 0)) {
        group.difficultiesSummary = mapDiffs;
      }
      
      group.maps.push(map);
    });

    return Array.from(groupsMap.values());
  }, [filteredCustomMaps]);

  const activeSongKey = React.useMemo(() => {
    const selected = filteredCustomMaps.find(m => m.id === selectedCustomMapId);
    if (!selected) return '';
    return getMapSongKey(selected);
  }, [selectedCustomMapId, filteredCustomMaps]);

  const expandedSongKey = manualExpandedSongKey !== null ? manualExpandedSongKey : activeSongKey;

  // O(1) id lookup so selection/expand never scans the library.
  const mapById = React.useMemo(() => {
    const index = new Map<string, Beatmap>();
    for (const m of mergedCustomMaps) index.set(m.id, m);
    return index;
  }, [mergedCustomMaps]);

  const selectedCustomMapIdRef = useRef(selectedCustomMapId);
  selectedCustomMapIdRef.current = selectedCustomMapId;

  const resolveGroupTargetMap = useCallback((group: SongGroup) => {
    const pool: SongSelectMap[] = [];
    const seen = new Set<string>();
    const pushAll = (maps: SongSelectMap[] | undefined) => {
      (maps || []).forEach((m) => {
        if (m?.id && !seen.has(m.id)) {
          seen.add(m.id);
          pool.push(m);
        }
      });
    };
    pushAll(group.maps);
    // Include unfiltered sibling diffs (star/search filters can hide the last-picked difficulty from group.maps).
    // Served from the cached songKey -> diffs index: no scan, no .osz unpack.
    // Strictly songKey-scoped: never pull in same-title maps from other
    // packages — two different songs can share an artist/title, and mixing
    // them here is what made clicking one banner select the other (and flip
    // which banner renders long/selected vs short).
    pushAll(songMapsByKey.get(group.songKey));

    if (pool.length === 0) return null;

    const memory = lastSelectedDifficultyBySongRef.current;
    const candidateIds = [
      memory[group.songKey],
      group.packageId ? memory[`package_${String(group.packageId).replace(/^pkg_/, '')}`] : undefined,
    ].filter(Boolean) as string[];

    for (const savedMapId of candidateIds) {
      const found = pool.find((m) => m.id === savedMapId);
      if (found) return found;
    }

    // Diff-name fallback is also songKey-scoped so identical diff names in
    // same-title songs can't resolve across songs.
    const savedDiffName = memory[`diffname:${group.songKey}`];
    if (savedDiffName) {
      const byName = pool.find((m) => String(m.difficulty || '') === savedDiffName);
      if (byName) return byName;
    }

    // Prefer keeping the currently selected difficulty when re-clicking the active group.
    const current = pool.find((m) => m.id === selectedCustomMapIdRef.current);
    if (current) return current;

    // For a new song, choose the chart closest to the last selected chart's
    // star rating so difficulty carries naturally between song sets.
    const previousRating = typeof window !== 'undefined'
      ? Number(localStorage.getItem(LAST_SELECTED_STAR_RATING_KEY))
      : NaN;
    if (Number.isFinite(previousRating)) {
      const first = pool[0];
      if (first) {
        return pool.reduce((closest, candidate) => {
          const closestDistance = Math.abs(getStarRating(closest) - previousRating);
          const candidateDistance = Math.abs(getStarRating(candidate) - previousRating);
          return candidateDistance < closestDistance ? candidate : closest;
        }, first);
      }
    }

    return pool[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songMapsByKey, getMapSongKey]);

  const selectedCustomMap = React.useMemo(
    () => (selectedCustomMapId ? mapById.get(selectedCustomMapId) || null : null),
    [mapById, selectedCustomMapId],
  );

  const chartLocalScores = React.useMemo(() => {
    if (!selectedCustomMap) return [];
    return playHistory
      .filter((record) => recordMatchesSelectedChart(record, selectedCustomMap))
      .slice()
      .sort(compareLocalScoreRows);
  }, [playHistory, selectedCustomMap]);

  // Background cover images (Always ensure we have a beautiful wallpaper background with vibrant, lively colors)
  // Group-stable: one URL per song, so switching difficulties inside a
  // song never swaps the image (per-diff blob URLs of identical art
  // used to reload/flash the backdrop on every switch).
  const selectedGroupForBg = React.useMemo(() => {
    if (!selectedCustomMap) return null;
    const songKey = getMapSongKey(selectedCustomMap);
    return songGroups.find(g => g.songKey === songKey) || null;
  }, [selectedCustomMap, songGroups]);

  const groupBgUrl = React.useMemo(() => {
    if (settings.songSelectBackgroundDisabled) return '';
    if (!selectedGroupForBg) return '';
    const found = selectedGroupForBg.maps.find(
      (m) => m.bgUrl && !m.bgUrl.startsWith('/backgrounds/'),
    );
    return found?.bgUrl || '';
  }, [selectedGroupForBg, settings.songSelectBackgroundDisabled]);

  // Displayed backdrop holds the last image until the next one is fully
  // preloaded — it never unmounts or flashes mid-switch. Empty means the
  // idle triangle field shows (same custom background as the first/main
  // menu): on first entry with no selection yet, or when the selected
  // song has no picture art in its .osz (after its background resolution
  // has been attempted — never the previous song's art).
  const [displayedBgUrl, setDisplayedBgUrl] = useState('');
  const displayedBgUrlRef = useRef('');
  const pendingBgRef = useRef('');

  useEffect(() => {
    if (settings.songSelectBackgroundDisabled) {
      pendingBgRef.current = '';
      if (displayedBgUrlRef.current !== '') {
        displayedBgUrlRef.current = '';
        setDisplayedBgUrl('');
      }
      return;
    }
    if (groupBgUrl) {
      if (groupBgUrl === displayedBgUrlRef.current || groupBgUrl === pendingBgRef.current) return;
      const next = groupBgUrl;
      pendingBgRef.current = next;
      const img = new Image();
      const apply = () => {
        // A newer request superseded this one — drop the stale load.
        if (pendingBgRef.current !== next) return;
        pendingBgRef.current = '';
        if (displayedBgUrlRef.current === next) return;
        displayedBgUrlRef.current = next;
        setDisplayedBgUrl(next);
      };
      img.onload = apply;
      img.onerror = apply;
      img.src = next;
    } else if (!selectedCustomMap) {
      // No selection yet (first entry into Song Select): fall back to the
      // triangle field. Clear any stale art so the local layer hides its
      // picture background (Song Select is the sole owner of its backdrop;
      // the App-level unified layer renders nothing on this screen).
      pendingBgRef.current = '';
      if (displayedBgUrlRef.current !== '') {
        displayedBgUrlRef.current = '';
        setDisplayedBgUrl('');
      }
    } else {
      // A song is selected but the group has no usable local art. Fall
      // back to the triangle field — never hold the previous song's art.
      // Still wait until background resolution has actually been attempted
      // for this selection (a memory-cache entry exists, even an empty
      // one) so the old backdrop holds while the art unzip is in flight
      // instead of flashing away mid-switch. Maps with no package at all
      // (standalone imports, uncached server maps) can never resolve
      // local art, so they fall back immediately.
      const maps = selectedGroupForBg?.maps || [];
      const canResolveLocalArt = maps.some(
        (m) => m.packageId || m.parentPackageId,
      );
      const attempted = !!storageManager.lruMediaCache.get(selectedCustomMap.id);
      if (!canResolveLocalArt || attempted) {
        pendingBgRef.current = '';
        if (displayedBgUrlRef.current !== '') {
          displayedBgUrlRef.current = '';
          setDisplayedBgUrl('');
        }
      }
    }
    // No clearing while a new group's art is still unpacking — the old
    // backdrop holds instead of flashing away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupBgUrl, selectedCustomMap, unpackTrigger]);

  // Neighbour prefetch: unzip + decode the song art for the groups around
  // the selection so carousel scrolling and backdrop swaps stay instant.
  // Runs at idle priority with bounded concurrency (see unpackHelper).
  useEffect(() => {
    if (songGroups.length === 0) return;
    let selectedIndex = songGroups.findIndex((g) => g.songKey === activeSongKey);
    if (selectedIndex < 0) selectedIndex = 0;
    const neighbours: Beatmap[] = [];
    for (let offset = -3; offset <= 3; offset += 1) {
      if (offset === 0) continue;
      const group = songGroups[selectedIndex + offset];
      const rep = group?.maps?.[0] as Beatmap | undefined;
      if (rep?.id) neighbours.push(rep);
    }
    if (!settings.songSelectBackgroundDisabled && neighbours.length > 0) preloadBeatmapBackgrounds(neighbours);
    // Remote catalog covers need no unzip — warm the browser image cache.
    for (let offset = -3; offset <= 3; offset += 1) {
      if (offset === 0) continue;
      const cover = songGroups[selectedIndex + offset]?.coverUrl;
      if (typeof cover === 'string' && cover.startsWith('http')) {
        try {
          const img = new Image();
          (img as { decoding?: string }).decoding = 'async';
          img.src = cover;
        } catch {
          // prefetch is best-effort
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [songGroups, activeSongKey, settings.songSelectBackgroundDisabled]);

  const selectedGroup = React.useMemo(() => {
    if (!selectedCustomMap) return null;
    const songKey = getMapSongKey(selectedCustomMap);
    return songGroups.find(g => g.songKey === songKey) || null;
  }, [selectedCustomMap, songGroups]);

  // Extract all compiled difficulties for the currently selected track regardless of star thresholds/filter bounds.
  // Served from the cached index — no scan, no unpack.
  const currentSongMaps = React.useMemo(() => {
    if (!selectedCustomMap) return [];
    const songKey = getMapSongKey(selectedCustomMap);
    return songMapsByKey.get(songKey) || [];
  }, [selectedCustomMap, songMapsByKey, getMapSongKey]);

  const availableKeyCounts = React.useMemo(() => {
    return Array.from(new Set(currentSongMaps.map(m => m.keyCount).filter(Boolean)));
  }, [currentSongMaps]);

  // Automatically remove conflicting key change mods when switching to a song group that has native difficulties for those keys
  useEffect(() => {
    const activeMods = settings.selectedMods || [];
    const activeKeyChangeMod = activeMods.find(m => /^K(?:[1-9]|10)$/.test(m));
    
    if (activeKeyChangeMod) {
      const keyCount = parseInt(activeKeyChangeMod.substring(1), 10);
      if (availableKeyCounts.includes(keyCount)) {
        const newMods = activeMods.filter(m => m !== activeKeyChangeMod);
        if (newMods.length !== activeMods.length) {
          updateSettings({ selectedMods: newMods });
        }
      }
    }
  }, [availableKeyCounts, settings.selectedMods, updateSettings]);


  // Commit the selection first. Clicks request preview media immediately,
  // while repeated arrow-key presses coalesce into a single preview request.
  const unpackGenerationRef = useRef(0);
  const previewUnpackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverWarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverWarmInFlight = useRef(false);
  const isStartingPlayRef = useRef(false);
  const previewVolume = settings.musicVolume * settings.previewVolume * settings.masterVolume;
  const previewEnabled = settings.enableSongPreview && !previewPaused;
  const previewOptionsRef = useRef({ enabled: previewEnabled, volume: previewVolume });
  previewOptionsRef.current = { enabled: previewEnabled, volume: previewVolume };
  const previewStartedOnClick = useRef<string | null>(null);
  // Keep the audible preview tied to the song, not the selected difficulty.
  // A package can expose a different blob URL for each difficulty even though
  // all of its charts share the same preview audio.
  const previewSongKeyRef = useRef<string | null>(null);
  const previewHandoffStartedRef = useRef<string | null>(null);
  useEffect(() => () => {
    unpackGenerationRef.current += 1;
    if (previewUnpackTimerRef.current) clearTimeout(previewUnpackTimerRef.current);
    if (hoverWarmTimerRef.current) clearTimeout(hoverWarmTimerRef.current);
  }, []);

  const applyCachedMediaToMap = (map: Beatmap, skipVideo: boolean, skipBackground: boolean) => {
    const cached = storageManager.lruMediaCache.get(map.id);
    if (cached) {
      if (cached.audioUrl) map.audioUrl = cached.audioUrl;
      if (!skipBackground && cached.bgUrl) map.bgUrl = cached.bgUrl;
      if (skipBackground) {
        if (map.bgUrl?.startsWith('blob:')) AssetLifecycleManager.releaseSpecific(map.bgUrl);
        storageManager.lruMediaCache.put(map.id, {
          audioUrl: cached.audioUrl,
          videoUrl: cached.videoUrl,
          bgUrl: '',
          hitSoundUrls: cached.hitSoundUrls,
        });
        map.bgUrl = '';
      }
      if (skipVideo) {
        if (map.videoUrl && map.videoUrl !== cached.videoUrl && map.videoUrl.startsWith('blob:')) {
          AssetLifecycleManager.releaseSpecific(map.videoUrl);
        }
        map.videoUrl = '';
      } else if (cached.videoUrl) map.videoUrl = cached.videoUrl;
    } else if (skipVideo && map.videoUrl?.startsWith('blob:')) {
      AssetLifecycleManager.releaseSpecific(map.videoUrl);
      map.videoUrl = '';
    } else if (skipBackground && map.bgUrl?.startsWith('blob:')) {
      AssetLifecycleManager.releaseSpecific(map.bgUrl);
      map.bgUrl = '';
    }
    return storageManager.lruMediaCache.get(map.id) || cached;
  };

  const handleSelectCustomMap = useCallback(async (map: SongSelectMap, forceUnpack = false, immediate = false) => {
    const skipVideo = settings.backgroundVideoDisabled === true;
    const skipBackground = settings.songSelectBackgroundDisabled === true && !forceUnpack;
    if (isStartingPlayRef.current && !forceUnpack) return;
    if (hoverWarmTimerRef.current) clearTimeout(hoverWarmTimerRef.current);
    hoverWarmTimerRef.current = null;
    if (previewUnpackTimerRef.current) clearTimeout(previewUnpackTimerRef.current);
    previewUnpackTimerRef.current = null;

    const cached = applyCachedMediaToMap(map, skipVideo, skipBackground);
    const sameMap = map.id === selectedCustomMapIdRef.current;
    const songKey = getMapSongKey(map);
    const sameSong = songKey === previewSongKeyRef.current;
    setSelectedCustomMapId(map.id);
    if (!sameMap) persistLastDifficultyForMap(map);

    const generation = ++unpackGenerationRef.current;
    if (!forceUnpack) {
      const src = cached?.audioUrl;
      const { enabled, volume } = previewOptionsRef.current;
      if (immediate && enabled && src?.startsWith('blob:') && !sameSong && previewPlayer.getCurrentSrc() !== src) {
        previewPlayer.play(src, getPreviewStartMs(map), volume);
        if (previewPlayer.getCurrentSrc() === src) previewStartedOnClick.current = src;
        previewSongKeyRef.current = songKey;
      }
      if (src && cached?.bgUrl) {
        if (sameMap) setUnpackTrigger(prev => prev + 1);
        return;
      }
    }

    const loadMedia = async () => {
      const notifySelection = () => {
        if (unpackGenerationRef.current === generation) setUnpackTrigger(prev => prev + 1);
      };
      try {
        await unpackBeatmap(map, forceUnpack, {
          previewOnly: !forceUnpack,
          skipVideo,
          skipBackground,
          onPreviewAudioReady: notifySelection,
        });
        notifySelection();
      } catch (err) {
        if (unpackGenerationRef.current === generation) {
          console.warn('Unpacker encountered an issue resolving map media channels:', err);
        }
      }
    };
    if (immediate || forceUnpack) {
      await loadMedia();
      return;
    }
    previewUnpackTimerRef.current = setTimeout(() => {
      previewUnpackTimerRef.current = null;
      void loadMedia();
    }, 120);
  }, [settings.backgroundVideoDisabled, settings.songSelectBackgroundDisabled, persistLastDifficultyForMap]);

  // Refs keep carousel callbacks stable so memoized cards don't re-render
  // on every selection — only the groups whose active/expanded state
  // changed re-render.
  const selectedCustomMapRef = useRef(selectedCustomMap);
  selectedCustomMapRef.current = selectedCustomMap;
  const resolveGroupTargetMapRef = useRef(resolveGroupTargetMap);
  resolveGroupTargetMapRef.current = resolveGroupTargetMap;
  const handleHoverGroup = useCallback((group: SongGroup) => {
    if (hoverWarmTimerRef.current) clearTimeout(hoverWarmTimerRef.current);
    if (!previewOptionsRef.current.enabled) return;
    // Warm one preview at a time after the pointer has settled on a song.
    hoverWarmTimerRef.current = setTimeout(() => {
      hoverWarmTimerRef.current = null;
      if (!previewOptionsRef.current.enabled || isStartingPlayRef.current || hoverWarmInFlight.current) return;
      const targetMap = resolveGroupTargetMapRef.current(group);
      if (!targetMap) return;
      hoverWarmInFlight.current = true;
      void (async () => {
        try {
          let cached = storageManager.lruMediaCache.get(targetMap.id);
          if (!cached?.audioUrl) {
            await unpackBeatmap(targetMap, false, { previewOnly: true });
            cached = storageManager.lruMediaCache.get(targetMap.id);
            // Keep the currently selected song freshest in the media LRU.
            const activeId = selectedCustomMapIdRef.current;
            if (activeId && activeId !== targetMap.id) {
              storageManager.lruMediaCache.get(activeId);
            }
          }
          if (cached?.audioUrl && cached.audioUrl.startsWith('blob:')) {
            await previewPlayer.warm(cached.audioUrl);
          }
        } catch {
          // Hover pre-warm is strictly best-effort.
        } finally {
          hoverWarmInFlight.current = false;
        }
      })();
    }, 85);
  }, []);

  const handleLeaveGroup = useCallback(() => {
    if (hoverWarmTimerRef.current) {
      clearTimeout(hoverWarmTimerRef.current);
      hoverWarmTimerRef.current = null;
    }
  }, []);

  const handleSelectGroup = useCallback((group: SongGroup) => {
    // Clicking a banner always leaves its diff list open, even when it is
    // already expanded — there is no click-to-collapse. The list only goes
    // away when another song opens its diffs. Immediate preview unpack starts
    // music without waiting behind a keyboard debounce.
    setManualExpandedSongKey(group.songKey);
    const targetMap = resolveGroupTargetMap(group);
    if (targetMap) {
      void handleSelectCustomMap(targetMap, false, true);
    }
    // One-time centre of the newly selected song (not sticky).
    requestCarouselCenter(group.songKey);
  }, [resolveGroupTargetMap, handleSelectCustomMap, requestCarouselCenter]);

  const previewSrc = selectedCustomMap?.audioUrl;
  const previewStartMs = selectedCustomMap ? getPreviewStartMs(selectedCustomMap) : 0;
  useEffect(() => {
    if (isStartingPlayRef.current) return;
    const clickSrc = previewStartedOnClick.current;
    previewStartedOnClick.current = null;
    if (!previewEnabled || !selectedCustomMap) {
      previewPlayer.stop();
      previewSongKeyRef.current = null;
      return;
    }
    const songKey = getMapSongKey(selectedCustomMap);
    if (!previewSrc?.startsWith('blob:')) {
      // A difficulty can briefly lose its resolved audio URL while its media
      // is unpacking. Keep the current preview alive when it is the same song;
      // otherwise the later ready callback would restart playback from zero.
      if (previewSongKeyRef.current === songKey && previewPlayer.isPlaying()) return;
      previewPlayer.stop();
      previewSongKeyRef.current = null;
      return;
    }
    if (previewSongKeyRef.current !== songKey &&
        (clickSrc !== previewSrc || previewPlayer.getCurrentSrc() !== previewSrc)) {
      const handoffPositionMs = previewHandoff?.mapId === selectedCustomMap.id
        ? Math.max(0, previewHandoff.positionSec * 1000)
        : previewStartMs;
      previewPlayer.play(previewSrc, handoffPositionMs, previewOptionsRef.current.volume);
      previewSongKeyRef.current = songKey;
      if (previewHandoff?.mapId === selectedCustomMap.id) {
        previewHandoffStartedRef.current = previewHandoff.mapId;
      }
    }
  }, [previewEnabled, previewSrc, previewStartMs, selectedCustomMap, previewHandoff, getMapSongKey]);

  // Keep preview volume in sync with the music volume setting
  useEffect(() => {
    previewPlayer.setVolume(previewVolume);
  }, [previewVolume]);

  // Pre-decode the neighbouring tracks' audio so the next Now Playing step
  // starts from a warm buffer (the cache holds current + both neighbours).
  useEffect(() => {
    if (!settings.enableSongPreview || filteredCustomMaps.length < 2) return;
    const currentIdx = filteredCustomMaps.findIndex((m) => m.id === selectedCustomMapId);
    if (currentIdx < 0) return;
    for (const dir of [-1, 1] as const) {
      const neighbour = filteredCustomMaps[(currentIdx + dir + filteredCustomMaps.length) % filteredCustomMaps.length];
      const src = neighbour?.audioUrl;
      if (src && src.startsWith('blob:')) void previewPlayer.warm(src);
    }
  }, [selectedCustomMapId, filteredCustomMaps, settings.enableSongPreview]);

  // Stop preview when leaving Song Select
  useEffect(() => () => previewPlayer.stop(), []);

  // Now Playing: report the selected map's slim metadata upstream so the
  // top-bar player can show title/artist/art while the preview plays.
  useEffect(() => {
    if (!onPreviewTrackChange) return;
    if (!selectedCustomMap) {
      onPreviewTrackChange(null);
      return;
    }
    onPreviewTrackChange({
      id: selectedCustomMap.id,
      title: selectedCustomMap.title,
      artist: selectedCustomMap.artist,
      bgUrl: selectedCustomMap.bgUrl,
      audioUrl: selectedCustomMap.audioUrl,
    });
  }, [selectedCustomMap, previewSrc, unpackTrigger, onPreviewTrackChange]);

  // Now Playing: Next/Previous stepper over the filtered list. Sequential
  // steps move to the adjacent entry (wrapping); shuffle draws a random
  // entry that differs from the current one (see utils/nowPlaying, lazer
  // MusicController parity). Selection recentres + expands like manual picks.
  const stepSelection = useCallback((dir: 1 | -1, shuffle: boolean): boolean => {
    if (filteredCustomMaps.length === 0) return false;
    const currentIdx = filteredCustomMaps.findIndex((m) => m.id === selectedCustomMapIdRef.current);
    const nextIdx = pickAdjacentIndex(filteredCustomMaps.length, currentIdx, dir, shuffle);
    if (nextIdx < 0) return false;
    const next = filteredCustomMaps[nextIdx];
    if (!next) return false;
    const changed = next.id !== selectedCustomMapIdRef.current;
    const nextKey = getMapSongKey(next);
    if (nextKey !== expandedSongKey) setManualExpandedSongKey(nextKey);
    // Immediate unpack: panel buttons skip the navigation debounce.
    void handleSelectCustomMap(next, false, true);
    requestCarouselCenter(nextKey);
    return changed;
  }, [filteredCustomMaps, expandedSongKey, getMapSongKey, handleSelectCustomMap, requestCarouselCenter]);

  useEffect(() => {
    onRegisterStep?.(stepSelection);
  }, [onRegisterStep, stepSelection]);

  const handleStartPlay = useCallback(async (mapOverride?: Beatmap) => {
    const activeMap = mapOverride || selectedCustomMapRef.current;
    if (activeMap) {
      isStartingPlayRef.current = true;
      previewPlayer.stopImmediately();

      try {
        await handleSelectCustomMap(activeMap, true);
      } catch (e) {
        console.error('Failed unpacking media prior to gameplay:', e);
      }
      // Forced unpacking can retrigger the preview effect while this handler
      // is awaiting media. Invalidate any preview again at the handoff point.
      previewPlayer.stopImmediately();
      onSelectMap(activeMap);
    }
  }, [handleSelectCustomMap, onSelectMap]);

  // Latest start-play callback for the global keyboard handler without
  // pulling a later-declared const into the deps array (TDZ).
  const handleStartPlayRef = useRef<(m?: Beatmap) => Promise<void>>(async () => {});

  // Global keyboard shortcuts on song select
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        if (showModsModal) {
          setShowModsModal(false);
        } else if (showOptionsMenu) {
          setShowOptionsMenu(false);
        } else if (openFilterMenu) {
          setOpenFilterMenu(null);
        } else if (onBack) {
          onBack();
        }
      } else if (e.key === 'Enter') {
        if (!showModsModal && !showOptionsMenu && !openFilterMenu && selectedCustomMap) {
          e.preventDefault();
          void handleStartPlayRef.current();
        }
      } else if (e.key === 'ArrowDown') {
        if (!showModsModal && !showOptionsMenu && !openFilterMenu && filteredCustomMaps.length > 0) {
          e.preventDefault();
          const currentIdx = filteredCustomMaps.findIndex((m) => m.id === selectedCustomMapId);
          const next = currentIdx === -1
            ? filteredCustomMaps[0]
            : filteredCustomMaps[currentIdx + 1];
          if (next) {
            const nextKey = getMapSongKey(next);
            if (nextKey !== expandedSongKey) setManualExpandedSongKey(nextKey);
            handleSelectCustomMap(next);
            requestCarouselCenter(nextKey);
          }
        }
      } else if (e.key === 'ArrowUp') {
        if (!showModsModal && !showOptionsMenu && !openFilterMenu && filteredCustomMaps.length > 0) {
          e.preventDefault();
          const currentIdx = filteredCustomMaps.findIndex((m) => m.id === selectedCustomMapId);
          if (currentIdx > 0) {
            const next = filteredCustomMaps[currentIdx - 1];
            if (!next) return;
            const nextKey = getMapSongKey(next);
            if (nextKey !== expandedSongKey) setManualExpandedSongKey(nextKey);
            handleSelectCustomMap(next);
            requestCarouselCenter(nextKey);
          }
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    // handleStartPlay is defined below; it is a stable useCallback read
    // via a ref to avoid a use-before-declaration TDZ in the deps array.
    // See startPlayRef below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showModsModal, showOptionsMenu, openFilterMenu, onBack, selectedCustomMap, selectedCustomMapId, filteredCustomMaps, expandedSongKey, getMapSongKey, handleSelectCustomMap, requestCarouselCenter]);

  const handleFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      await processImportedFile(file);
    }
  };

  const processImportedFile = async (file: File) => {
    const isOsk = file.name.toLowerCase().endsWith('.osk');
    const isZip = isOsk || file.name.toLowerCase().endsWith('.osz') || file.name.toLowerCase().endsWith('.zip');
    const isSingleOsu = file.name.toLowerCase().endsWith('.osu');

    if (!isZip && !isSingleOsu) {
      const message = 'Supports beatmap (.osu/.osz) or skin (.osk) files.';
      onErrorNotification?.(message);
      return;
    }

    const importNotificationId = onNotification?.('Import in progress', `Processing ${file.name}…`);

    try {
      if (isSingleOsu) {
        const text = decodeBoundedUtf8(await file.arrayBuffer(), 'Beatmap text');
        const customId = `local_diff_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        const parsedMap = parseBeatmap(text, customId);
        if (parsedMap.notes.length === 0) {
          throw new Error('Beatmap has no playable hit notes.');
        }
        const media = parseMediaPaths(text);
        
        const mapWithMeta: SongSelectMap = parsedMap;
        mapWithMeta.audioFilename = media.audioFilename;
        mapWithMeta.videoFilename = media.videoFilename;
        mapWithMeta.bgFilename = media.bgFilename;
        mapWithMeta.originalContent = text;
        mapWithMeta.isServerMap = false;
        mapWithMeta.catalogSetId = null;
        mapWithMeta.catalogMapId = null;
        mapWithMeta.beatmapHash = computeBeatmapHash(parsedMap);
        // Lazer-strain star rating feeds the PP curve; the legacy heuristic
        // diverged from official ratings, so never bake it here.
        mapWithMeta.starRating = Math.round(
          calculateManiaDifficultyAttributes(parsedMap.notes, parsedMap.keyCount, 1).starRating * 100,
        ) / 100;
        mapWithMeta.starRatingSource = 'chart-content';
        mapWithMeta.starRatingVersion = STRAIN_STAR_RATING_VERSION;

        onImportBeatmap(parsedMap);
        if (importNotificationId && onUpdateNotification) {
          onUpdateNotification(importNotificationId, 'Import complete', `${parsedMap.title} is ready to play.`);
        }
        setSelectedCustomMapId(parsedMap.id);
        requestCarouselCenter(getMapSongKey(parsedMap));
      } else {
        if (file.size > MAX_COMPRESSED_SIZE_BYTES) {
          throw new Error(`Security Exception: Uploaded file size exceeds limit (${(file.size / (1024 * 1024)).toFixed(1)} MB, limit: ${(MAX_COMPRESSED_SIZE_BYTES / (1024 * 1024)).toFixed(1)} MB)`);
        }
        const zip = await JSZip.loadAsync(file);
        // An .osk (or a zip whose only payload is a skin) goes to the skin
        // importer, not the beatmap pipeline.
        const hasSkinIni = Object.keys(zip.files).some((n) => {
          const entry = zip.files[n];
          return !!entry && !entry.dir && n.toLowerCase().endsWith('skin.ini');
        });
        const hasBeatmapFile = Object.keys(zip.files).some((n) => {
          const entry = zip.files[n];
          return !!entry && !entry.dir && n.toLowerCase().endsWith('.osu');
        });
        if (hasSkinIni && (isOsk || !hasBeatmapFile)) {
          const skin = await importOskSkin(await file.arrayBuffer());
          await storageManager.saveSkin(skin);
          updateSettings({ skinId: `osk:${skin.id}`, barSkinStyle: undefined });
          if (importNotificationId && onUpdateNotification) {
            onUpdateNotification(importNotificationId, 'Import complete', `Skin "${skin.name}" is selected for gameplay.`);
          }
          return;
        }
        validateZipLimits(zip);
        
         const extractionBudget = createZipExtractionBudget();
         const fileNames = Object.keys(zip.files);
        const beatmapFiles: { name: string; content: string; raw: ArrayBuffer }[] = [];

        for (const name of fileNames) {
          const zipEntry = zip.files[name];
          if (zipEntry && name.toLowerCase().endsWith('.osu') && !zipEntry.dir) {
             const raw = await extractZipEntry(zipEntry, name, extractionBudget);
             const content = decodeBoundedUtf8(raw, `Beatmap file ${name}`);
             beatmapFiles.push({ name, content, raw });
          }
        }

        if (beatmapFiles.length === 0) {
          throw new Error('Empty package structure. No beatmap files discovered.');
        }

         const packageId = `pkg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
         const stagedMaps: Beatmap[] = [];
         let successCount = 0;
        let lastId = '';

        for (let i = 0; i < beatmapFiles.length; i++) {
          const beatmapStr = beatmapFiles[i];
          if (!beatmapStr) continue;
          const mapId = `${packageId}_idx${i}`;
          let parsedMap: Beatmap;
          try {
            parsedMap = parseBeatmap(beatmapStr.content, mapId);
          } catch (error) {
            const reason = error instanceof Error ? error.message : 'Unknown .osu parser error.';
            throw new Error(`Could not import "${beatmapStr.name}": ${reason}`);
          }

          if (parsedMap.notes.length > 0) {
            const media = parseMediaPaths(beatmapStr.content);
            const mapWithMeta: SongSelectMap = parsedMap;
            let syncedChart: Awaited<ReturnType<typeof lookupCatboyChartByChecksum>> = null;
            try {
              const md5 = await computeChecksum(beatmapStr.raw, 'md5');
              syncedChart = await lookupCatboyChartByChecksum(md5);
            } catch {
              syncedChart = null;
            }
            const syncedSetId = syncedChart?.sourceSetId;
            const syncedRevisionId = syncedChart && syncedSetId
              ? officialChartRevisionId(syncedSetId, syncedChart)
              : null;
            mapWithMeta.packageId = packageId;
            mapWithMeta.audioFilename = media.audioFilename;
            mapWithMeta.videoFilename = media.videoFilename;
            mapWithMeta.bgFilename = media.bgFilename;
            mapWithMeta.originalContent = beatmapStr.content;
            mapWithMeta.isCached = true;
            let confirmedSet: Awaited<ReturnType<typeof fetchOfficialSet>> = null;
            if (syncedChart && syncedSetId) {
              try {
                confirmedSet = await fetchOfficialSet(syncedSetId);
              } catch {
                confirmedSet = null;
              }
            }
            const isSynced = Boolean(syncedChart && syncedSetId && syncedRevisionId && confirmedSet);
            mapWithMeta.isServerMap = isSynced;
            mapWithMeta.catalogSetId = isSynced ? `osuapi_${syncedSetId}` : null;
            mapWithMeta.catalogMapId = isSynced ? syncedRevisionId : null;
            mapWithMeta.chartRevisionId = isSynced ? syncedRevisionId ?? undefined : undefined;
            mapWithMeta.sourceSetId = isSynced ? syncedSetId : undefined;
            mapWithMeta.sourceChartId = isSynced ? syncedChart?.id : undefined;
            mapWithMeta.checksum = isSynced ? syncedChart?.checksum : undefined;
            mapWithMeta.checksumAlgorithm = isSynced && syncedChart ? (syncedChart.checksum.length === 64 ? 'sha256' : 'md5') : undefined;
            mapWithMeta.rankStatus = isSynced ? confirmedSet?.status : undefined;
            if (isSynced && syncedChart && confirmedSet) {
              mapWithMeta.coverUrl = confirmedSet.slimCoverUrl || confirmedSet.coverUrl;
              if (syncedChart.starRating > 0) {
                mapWithMeta.starRating = syncedChart.starRating;
                mapWithMeta.starRatingSource = 'osu-api-download';
                mapWithMeta.starRatingVersion = undefined;
              }
            }
            mapWithMeta.beatmapHash = computeBeatmapHash(parsedMap);
            mapWithMeta.starRating = Math.round(
              calculateManiaDifficultyAttributes(parsedMap.notes, parsedMap.keyCount, 1).starRating * 100,
            ) / 100;
            mapWithMeta.starRatingSource = 'chart-content';
            mapWithMeta.starRatingVersion = STRAIN_STAR_RATING_VERSION;

             stagedMaps.push(parsedMap);
            successCount++;
            lastId = parsedMap.id;
          }
        }

        if (successCount > 0) {
           await onImportPackage(packageId, file.name, file, stagedMaps);
           if (importNotificationId && onUpdateNotification) {
             onUpdateNotification(importNotificationId, 'Import complete', `${file.name} is ready to play.`);
           }
          if (lastId) {
            setSelectedCustomMapId(lastId);
            const lastMap = stagedMaps.find((m) => m.id === lastId);
            if (lastMap) requestCarouselCenter(getMapSongKey(lastMap));
          }
        } else {
          throw new Error('No playable difficulties found in package.');
        }
      }
    } catch (err: unknown) {
      const message = formatImportError(file.name, err);
      if (importNotificationId && onUpdateNotification) {
        onUpdateNotification(importNotificationId, 'Import failed', message);
      }
      onErrorNotification?.(message);
    }
  };

  const handleSelectRandom = useCallback(() => {
    if (songGroups.length === 0) return;
    // Pick a random song group, then a random difficulty inside it so the
    // carousel centres and expands the random pick like a manual selection.
    // Sibling diffs come from the cached index — no scan, no unpack.
    const randomGroup = songGroups[Math.floor(Math.random() * songGroups.length)];
    if (!randomGroup) return;
    const pool = randomGroup.maps.length > 0
      ? randomGroup.maps
      : (songMapsByKey.get(randomGroup.songKey) || []);
    const target = pool.length > 0
      ? pool[Math.floor(Math.random() * pool.length)]
      : filteredCustomMaps[Math.floor(Math.random() * filteredCustomMaps.length)];
    if (!target) return;
    setManualExpandedSongKey(randomGroup.songKey);
    void handleSelectCustomMap(target, false, true);
    requestCarouselCenter(randomGroup.songKey);
  }, [songGroups, songMapsByKey, filteredCustomMaps, handleSelectCustomMap, requestCarouselCenter]);

  const handleDeleteSelectedSet = useCallback(() => {
    if (!selectedCustomMap || !onDeleteSongGroup) return;
    const songKey = getMapSongKey(selectedCustomMap);
    const mapIds = (songMapsByKey.get(songKey) || []).map((map) => map.id);
    if (songDeleteConfirmKey === songKey) {
      void onDeleteSongGroup(mapIds);
      setSelectedCustomMapId('');
      setSongDeleteConfirmKey(null);
    } else {
      setSongDeleteConfirmKey(songKey);
    }
  }, [selectedCustomMap, onDeleteSongGroup, getMapSongKey, songMapsByKey, songDeleteConfirmKey]);

  // Stable carousel callbacks so diff rows don't re-render on every parent render.
  const handleSelectDifficulty = useCallback((diff: Beatmap) => {
    void handleSelectCustomMap(diff, false, true);
    requestCarouselCenter(getMapSongKey(diff));
  }, [handleSelectCustomMap, requestCarouselCenter, getMapSongKey]);

  // Keep the global keyboard handler on the latest start-play callback
  // without pulling the later-declared const into its deps array (TDZ).
  useEffect(() => {
    handleStartPlayRef.current = handleStartPlay;
  }, [handleStartPlay]);

  // Extract selected beatmap statistics (lazer V2 mania wedge: Notes / Hold Notes / Key Count / AR / Accuracy / HP)
  // Note counts are memoized per chart — no per-render note-array walk.
  const currentStarRating = selectedCustomMap ? getStarRating(selectedCustomMap) : 0.0;

  return (
    <div
      className="relative w-full h-full min-h-0 text-slate-100 font-sans select-none overflow-hidden flex flex-col bg-transparent"
    >
      {/* 1. Full-bleed background (sole backdrop on this screen — the
          App-level unified layer renders nothing for Song Select so the
          dim stays effective mid-switch): triangle field when no song is
          selected (first entry into Song Select, same as the first/main
          menu) or when the selected song has no picture art in its .osz,
          otherwise the selected song's cover artwork with dim
          overlay. Group-stable + preloaded + cross-fading in place: no
          slide, no flash when changing difficulties or songs. */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden bg-[#0d1520]" style={{ zIndex: 0 }}>
        {!displayedBgUrl && (
          <TriangleField uncapped={settings.uncappedMenuMotion === true} />
        )}
        <AnimatePresence initial={false}>
          {displayedBgUrl && (
            <motion.div
              key={displayedBgUrl}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 bg-cover bg-center scale-105"
              style={{
                backgroundImage: `linear-gradient(rgba(0, 0, 0, ${settings.songSelectBackgroundDim ?? 0}), rgba(0, 0, 0, ${settings.songSelectBackgroundDim ?? 0})), url("${sanitizeCssUrl(displayedBgUrl)}")`,
              }}
            />
          )}
        </AnimatePresence>
      </div>

      {/* Floating Scroll Speed Toast */}
      {scrollSpeedToast && (
        <div
          id="song-select-scroll-toast"
          className="absolute top-4 left-1/2 -translate-x-1/2 z-55 bg-slate-950/95 border border-amber-400/60 shadow-[0_0_25px_rgba(251,191,36,0.35)] text-amber-400 font-mono text-xs font-black uppercase tracking-widest px-5 py-2.5 rounded-full flex items-center gap-3 animate-fade-in pointer-events-none"
        >
          <span className="animate-pulse">⚡ SCROLL SPEED</span>
          <span className="text-white bg-slate-900 border border-slate-750 px-2.5 py-0.5 rounded-xs font-bold">
            {scrollSpeedToast}
          </span>
        </div>
      )}

      {/* Hidden File Input for Beatmap Import */}
      <input 
        ref={fileInputRef}
        type="file" 
        accept=".osu,.osz,.zip,.osk"
        onChange={handleFileSelect}
        className="hidden" 
      />

      {/* MAIN CONTENT AREA */}
      <div className="flex-1 w-full z-10 relative overflow-hidden flex flex-col lg:flex-row pb-[36px] md:pb-[48px] min-h-0">
        
        {/* =======================================================
            LEFT COLUMN: INFO WEDGE & LOCAL RANKING — transparent, hud refs
            ======================================================= */}
        <div className="w-full lg:w-[596px] xl:w-[676px] flex-col h-full min-h-0 pl-0 pr-4 lg:pr-4 pt-0 pb-4 lg:pb-6 gap-4 overflow-hidden flex-shrink-0 flex">
          <SongSelectLeftPanel
            selectedMap={selectedCustomMap}
            groupMaps={currentSongMaps}
            currentStarRating={currentStarRating}
            isFavorite={selectedCustomMap ? favoriteSongs.includes(getMapSongKey(selectedCustomMap)) : false}
            onToggleFavorite={() => {
              if (selectedCustomMap) toggleFavorite(getMapSongKey(selectedCustomMap));
            }}
            activeTab={leftPanelTab}
            onChangeTab={setLeftPanelTab}
            localScores={chartLocalScores}
            onWatchReplay={onWatchReplay}
            settings={settings}
            getDifficultyColor={getDifficultyColor}
            getGradeBadgeClass={getGradeBadgeClass}
            onOpenOnlineCatalog={onOpenOnlineCatalog}
            onImportClick={() => fileInputRef.current?.click()}
          />
        </div>

        {/* =======================================================
            RIGHT COLUMN: SEARCH, FILTER, AND CAROUSEL — hud/songselect.jpg
            ======================================================= */}
        {/* RIGHT COLUMN: SEARCH, FILTER, AND CAROUSEL — hud/songselect.jpg
            NOTE: overflow-visible (not hidden): the filter shell tucks 8px
            above this column. The carousel clips itself (overflow-y-auto +
            overflow-x-hidden), so the column itself must not clip. */}
        <div className="relative flex-1 flex-col h-full min-h-0 pl-4 pr-2 lg:pl-4 lg:pr-3 pt-0 pb-0 gap-2 overflow-visible lg:flex-none lg:ml-auto lg:w-[49%] lg:min-w-[400px] lg:max-w-[704px] xl:max-w-[744px] flex">

          {/* TOP-RIGHT FILTER BOX — floating overlay: the carousel runs
              full-height to the toolbar behind this shell. */}
          <div className="lazer-song-filter-stack" ref={filterStackRef}>
          {/* SEARCH BOX — upright placeholder, yellow matches, magnifier */}
          <div className="relative flex-shrink-0 lazer-song-search">
            <input
              id="song-search-input"
              type="text"
              placeholder="search..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="lazer-song-search-input"
            />
            {searchTerm === '' && (
              <span className="lazer-song-search-matches">{songGroups.length} matches</span>
            )}
            <Search className="lazer-song-search-icon" />
          </div>

          {/* STAR RATING RAINBOW BAR — drag/scroll directly on the bar */}
          <div className="flex-shrink-0 flex items-center gap-2 lazer-song-filter-star">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <span className="lazer-filter-tab">Star Rating</span>
              <div
                className="lazer-starbar is-interactive"
                title="Drag the number boxes or anywhere on the bar, or scroll (Shift+scroll for max) to filter"
                onDoubleClick={() => { setMinStar(0); setMaxStar(STAR_FILTER_MAX); }}
              >
                <span
                  className="lazer-starbar-value"
                  title="Drag to set the minimum star rating"
                  onPointerDown={handleStarChipPointerDown('min')}
                  onPointerMove={handleStarChipPointerMove}
                  onPointerUp={endStarDrag}
                  onPointerCancel={endStarDrag}
                  style={{ left: `max(0px, min(calc(${(minStar / STAR_FILTER_MAX) * 100}% - 2.4em), calc(100% - 4.7em)))` }}
                >{minStar.toFixed(1)}</span>
                <div
                  ref={starTrackRef}
                  className="lazer-starbar-track is-draggable"
                  role="slider"
                  aria-label="Minimum star rating"
                  aria-valuemin={0}
                  aria-valuemax={STAR_FILTER_MAX}
                  aria-valuenow={minStar}
                  tabIndex={0}
                  onPointerDown={handleStarTrackPointerDown}
                  onPointerMove={handleStarTrackPointerMove}
                  onPointerUp={endStarDrag}
                  onPointerCancel={endStarDrag}
                  onWheel={handleStarTrackWheel}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      setStarBound(e.shiftKey ? 'max' : 'min', (e.shiftKey ? maxStar : minStar) - 0.1);
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      setStarBound(e.shiftKey ? 'max' : 'min', (e.shiftKey ? maxStar : minStar) + 0.1);
                    } else if (e.key === '0' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      setMinStar(0);
                      setMaxStar(STAR_FILTER_MAX);
                    }
                  }}
                >
                  <span
                    className="lazer-starbar-dim is-left"
                    style={{ width: `${Math.max(0, Math.min(100, (minStar / STAR_FILTER_MAX) * 100))}%` }}
                  />
                  <span
                    className="lazer-starbar-dim is-right"
                    style={{ width: `${Math.max(0, Math.min(100, 100 - (maxStar / STAR_FILTER_MAX) * 100))}%` }}
                  />
                </div>
                <span
                  className="lazer-starbar-value is-max"
                  title="Drag to set the maximum star rating"
                  onPointerDown={handleStarChipPointerDown('max')}
                  onPointerMove={handleStarChipPointerMove}
                  onPointerUp={endStarDrag}
                  onPointerCancel={endStarDrag}
                  style={{ right: `max(0px, min(calc(${100 - (maxStar / STAR_FILTER_MAX) * 100}% - 2.4em), calc(100% - 4.7em)))` }}
                >{maxStar >= STAR_FILTER_MAX ? '∞' : maxStar.toFixed(1)}</span>
              </div>
            </div>
          </div>

          {/* SORT / GROUP / COLLECTION ROW — joined pills, row stays unclipped for dropdowns */}
          <div className="flex-shrink-0 flex flex-wrap items-center gap-2 relative z-20 lazer-song-filter-row">
            {([
              { key: 'sort' as const, label: 'Sort', value: sortBy, options: ['Title', 'Artist', 'Difficulty', 'BPM', 'Length', 'Date Added'] },
              { key: 'group' as const, label: 'Group', value: groupBy, options: ['None', 'Artist', 'Creator'] },
              { key: 'collection' as const, label: 'Collection', value: collectionFilter, options: ['All beatmaps', 'Downloaded', 'Favorites'] },
            ]).map((dd) => (
              <div key={dd.key} className="relative flex items-center gap-0">
                <span className="lazer-filter-tab">{dd.label}</span>
                <button
                  type="button"
                  onClick={() => setOpenFilterMenu(openFilterMenu === dd.key ? null : dd.key)}
                  className="lazer-filter-select"
                >
                  <span className="truncate max-w-[140px]">{dd.value}</span>
                  <ChevronDown className="h-3 w-3 opacity-70" />
                </button>
                {openFilterMenu === dd.key && (
                  <>
                    <div className="fixed inset-0 z-30 cursor-default" onClick={() => setOpenFilterMenu(null)} />
                    <div className="absolute right-0 top-full mt-1 z-40 min-w-[150px] lazer-filter-menu">
                      {dd.options.map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => {
                            if (dd.key === 'sort') setSortBy(opt);
                            else if (dd.key === 'group') setGroupBy(opt);
                            else setCollectionFilter(opt);
                            setOpenFilterMenu(null);
                          }}
                          className={`lazer-filter-opt px-3 py-[3px] text-[12px] leading-tight transition-colors cursor-pointer ${
                            dd.value === opt ? 'is-active text-white' : 'text-slate-200 hover:text-white'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ))}
           </div>
          </div>

          {/* CAROUSEL SETS AND DIFFICULTY PILLS (TASK-V-021) */}
          <SongSelectCarousel
            songGroups={songGroups}
            disableBackgroundPictures={settings.songSelectBackgroundDisabled === true}
            selectedGroupKey={selectedGroup?.songKey}
            expandedSongKey={expandedSongKey}
            selectedMapId={selectedCustomMapId}
            favoriteSongs={favoriteSongs}
            playHistory={playHistory}
            onSelectGroup={handleSelectGroup}
            onSelectDifficulty={handleSelectDifficulty}
            onStartPlay={handleStartPlay}
            onToggleFavorite={toggleFavorite}
            onHoverGroup={handleHoverGroup}
            onLeaveGroup={handleLeaveGroup}
            getStarRating={getStarRating}
            getGradeBadgeClass={getGradeBadgeClass}
            containerRef={carouselContainerRef}
            activeItemRef={activeItemRef}
            centerSignal={carouselCenterSignal}
            isLoading={isLoading}
            topOverlayPx={filterStackH}
          />

        </div>
      </div>

      {/* =======================================================
          4. DOCKED BOTTOM TOOLBAR: SongSelectFooter (TASK-V-020)
          ======================================================= */}
      <SongSelectFooter
        onBack={() => onBack?.()}
        onOpenMods={() => setShowModsModal(true)}
        onRandom={handleSelectRandom}
        onToggleOptions={() => setShowOptionsMenu(prev => !prev)}
        onStartPlay={() => handleStartPlay()}
        canPlay={Boolean(selectedCustomMap)}
        selectedModsCount={(settings.selectedMods || []).length}
        selectedMods={settings.selectedMods || []}
        previewBpm={selectedCustomMap?.bpm || 120}
        isOptionsOpen={showOptionsMenu}
        optionsContent={
          <>
            <div className="fixed inset-0 z-45 cursor-default" onClick={() => setShowOptionsMenu(false)} />
            <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-50 bg-[#12121c] border border-white/15 rounded-xs shadow-2xl p-2 min-w-[220px] flex flex-col gap-1 text-xs font-mono">
              {selectedCustomMap && onDeleteSongGroup && (
                <button
                  type="button"
                  onClick={handleDeleteSelectedSet}
                  className={`w-full flex items-center gap-2 px-3 py-2 rounded-xs text-left transition cursor-pointer ${
                    songDeleteConfirmKey === getMapSongKey(selectedCustomMap)
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                      : 'text-slate-300 hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                  <span>{songDeleteConfirmKey === getMapSongKey(selectedCustomMap) ? 'Confirm Delete Set' : 'Delete Beatmap Set'}</span>
                </button>
              )}
              {onOpenOnlineCatalog && (
                <button
                  type="button"
                  onClick={() => { setShowOptionsMenu(false); onOpenOnlineCatalog(); }}
                  className="w-full flex items-center gap-2 px-3 py-2 rounded-xs text-left text-slate-300 hover:bg-white/5 hover:text-white transition cursor-pointer"
                >
                  <Search className="h-3.5 w-3.5 text-[#ffcc22]" />
                  <span>Beatmap Listing</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => { setShowOptionsMenu(false); fileInputRef.current?.click(); }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xs text-left text-slate-300 hover:bg-white/5 hover:text-white transition cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5 text-pink-400" />
                <span>Import Songs (.osz / .osu)</span>
              </button>
              <button
                type="button"
                onClick={() => { setShowOptionsMenu(false); onOpenSettings(); }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xs text-left text-slate-300 hover:bg-white/5 hover:text-white transition cursor-pointer"
              >
                <Sliders className="h-3.5 w-3.5 text-amber-400" />
                <span>Game Settings</span>
              </button>
            </div>
          </>
        }
      />

      {/* =======================================================
          MODS INTERACTIVE OVERLAY SCREEN
          ======================================================= */}
      <ModSelectOverlay
        isOpen={showModsModal}
        onClose={() => setShowModsModal(false)}
        selectedMods={settings.selectedMods || []}
        onUpdateMods={(mods) => updateSettings({ selectedMods: mods })}
        availableKeyCounts={availableKeyCounts}
        difficultyAdjust={settings.difficultyAdjust}
        onUpdateDifficultyAdjust={(da) => updateSettings({ difficultyAdjust: da })}
        defaultOd={selectedCustomMap?.overallDifficulty ?? 8}
        defaultHp={selectedCustomMap?.healthDrainRate ?? 5}
        beatmapStats={{
          stars: currentStarRating,
          bpm: selectedCustomMap?.bpm,
          keyCount: selectedCustomMap?.keyCount,
          od: selectedCustomMap?.overallDifficulty,
          health: selectedCustomMap?.healthDrainRate,
        }}
      />

    </div>
  );
}
