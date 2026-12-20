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

import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import JSZip from 'jszip';
import {
  Search, X, Music, Check, Loader, Download, Info, ChevronDown,
  LayoutGrid, ListMusic,
} from 'lucide-react';
import { type Beatmap } from '../../types';
import { parseBeatmap, parseMediaPaths } from '../../utils/beatmaps/beatmapParser';
import { storageManager } from '../../utils/storage/storageManager';
import { MAX_COMPRESSED_SIZE_BYTES, validateZipLimits, createZipExtractionBudget, decodeBoundedUtf8 } from '../../utils/ui-support/securityLimits';
import { computeBeatmapHash } from '../../utils/replays/replayManager';
import { extractZipEntry } from '../../utils/beatmaps/zipResolver';
import { computeChecksum, inferChecksumAlgorithm } from '../../utils/beatmaps/checksum';
import { sampleStarDifficultyColor } from '../../utils/beatmaps/starRating';
import { saveCatalogSetMetadata } from '../../utils/storage/catalogSetMetadata';
import {
  downloadBeatmapsetArchive,
} from '../../utils/beatmaps/osuTokenManager';
import {
  searchMirrorCatalog,
  type MirrorSearchCategory,
} from '../../utils/beatmaps/mirrorCatalog';
import { findCatalogUpdates, type CatalogUpdateCandidate } from '../../utils/beatmaps/catalogUpdates';
import { getRankStatusBadge, normalizeRankStatus } from './songSelectCarousel';

interface OnlineBeatmapCatalogProps {
  open: boolean;
  onClose: () => void;
  customMaps: Beatmap[];
  playHistory?: import('../../types').PlayHistoryRecord[];
  onImportPackage: (packageId: string, name: string, blob: Blob, maps: Beatmap[]) => Promise<void>;
  onApplyCatalogUpdates?: (selected: CatalogUpdateCandidate[], declined: CatalogUpdateCandidate[]) => Promise<void>;
  onNotification?: (title: string, detail: string) => string | void;
  onUpdateNotification?: (id: string, title: string, detail: string) => void;
  onErrorNotification?: (detail: string) => void;
}

type CatalogChart = {
  id: number;
  checksum: string;
  version?: string;
  filename?: string;
  originalOsuFilename?: string | undefined;
  chartRevisionId?: string | undefined;
  name?: string;
  sourceChartId?: number;
  checksumAlgorithm?: string;
  keyCount?: number | undefined;
  starRating?: number;
};

type CatalogSet = {
  id: string;
  sourceSetId: number;
  title: string;
  artist: string;
  creator: string;
  status?: string | undefined;
  coverUrl?: string | undefined;
  slimCoverUrl?: string | undefined;
  charts?: CatalogChart[];
  difficulties?: CatalogChart[];
  bpm?: number | undefined;
};

/** One row of catalog search JSON (first-party API or direct mirror query). */
type CatalogSearchRow = {
  id?: string | undefined;
  sourceSetId?: number | string | undefined;
  title?: string;
  artist?: string;
  creator?: string;
  status?: string | undefined;
  coverUrl?: string | undefined;
  slimCoverUrl?: string | undefined;
  charts?: CatalogChart[];
  bpm?: number | undefined;
};

const SEARCH_CATEGORIES = ['Any', 'Ranked', 'Approved', 'Loved', 'Graveyard', 'Pending', 'WIP', 'Qualified'] as const;
type SearchCategory = (typeof SEARCH_CATEGORIES)[number];

function toMirrorSearchCategory(category: SearchCategory): MirrorSearchCategory {
  return category.toLowerCase() as MirrorSearchCategory;
}

export default function OnlineBeatmapCatalog({
  open,
  onClose,
  customMaps,
  onImportPackage,
  onApplyCatalogUpdates,
  onNotification,
  onUpdateNotification,
  onErrorNotification,
  playHistory = [],
}: OnlineBeatmapCatalogProps) {
  const [mirrorManifest, setMirrorManifest] = useState<CatalogSet[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [catalogRequestState, setCatalogRequestState] = useState<'idle' | 'loading' | 'loaded'>('idle');
  const [searchTerm, setSearchTerm] = useState('');
  const [submittedSearchTerm, setSubmittedSearchTerm] = useState('');
  const [filterSearchTerm, setFilterSearchTerm] = useState('');
  const [searchCategory, setSearchCategory] = useState<SearchCategory>('Ranked');
  const [sortBy, setSortBy] = useState<'Title' | 'Artist' | 'Difficulty'>('Title');
  const [downloadingMapId, setDownloadingMapId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<{ loaded: number; total: number; percentage: number } | null>(null);
  const [downloadQueue, setDownloadQueue] = useState<CatalogSet[]>([]);
  const downloadQueueRef = useRef<CatalogSet[]>([]);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [expandedSetId, setExpandedSetId] = useState<string | null>(null);
  const [updateCandidates, setUpdateCandidates] = useState<CatalogUpdateCandidate[]>([]);
  const [selectedUpdateIds, setSelectedUpdateIds] = useState<Set<string>>(new Set());
  const [acknowledgedUpdateIds, setAcknowledgedUpdateIds] = useState<Set<string>>(new Set());
  const [updateScanState, setUpdateScanState] = useState<'idle' | 'scanning' | 'ready' | 'applying'>('idle');
  const [updateScanMessage, setUpdateScanMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setIsLoading(false);
  }, [open]);

  useEffect(() => {
    if (!open || !submittedSearchTerm.trim()) {
      if (open && !submittedSearchTerm.trim()) {
        setMirrorManifest([]);
        setCatalogRequestState('idle');
        setIsLoading(false);
      }
      return;
    }

    const controller = new AbortController();
    const requestTerm = submittedSearchTerm.trim();

    const fetchManifest = async () => {
      setIsLoading(true);
      setCatalogRequestState('loading');
      setCatalogError(null);
      setMirrorManifest([]);
      try {
        const result = await searchMirrorCatalog(
          requestTerm,
          toMirrorSearchCategory(searchCategory),
          controller.signal,
        );
        const rows: CatalogSearchRow[] = result.map((item) => ({
          id: `osuapi_${item.sourceSetId}`,
          sourceSetId: item.sourceSetId,
          title: item.title,
          artist: item.artist,
          creator: item.creator,
          status: item.status,
          coverUrl: item.coverUrl,
          slimCoverUrl: item.slimCoverUrl,
          charts: item.charts,
          bpm: item.bpm,
        }));
        const merged = new Map<number, CatalogSet>();
        for (const item of rows) {
          const sourceSetId = Number(item.sourceSetId);
          if (!Number.isInteger(sourceSetId) || sourceSetId < 1) continue;
          if (merged.has(sourceSetId)) continue;
          merged.set(sourceSetId, {
            id: item.id || `osuapi_${sourceSetId}`,
            sourceSetId,
            title: item.title || 'Unknown Title',
            artist: item.artist || 'Unknown Artist',
            creator: item.creator || 'Unknown Mapper',
            status: item.status,
            coverUrl: item.coverUrl,
            slimCoverUrl: item.slimCoverUrl,
            charts: Array.isArray(item.charts) ? item.charts : [],
            bpm: item.bpm,
          });
        }
        if (controller.signal.aborted) return;
        setMirrorManifest(Array.from(merged.values()));
      } catch (err) {
        if (controller.signal.aborted) return;
        console.warn('Unable to load online beatmap manifest.', err);
        setMirrorManifest([]);
        setCatalogError(err instanceof Error ? err.message : 'Mirror catalog search failed');
      } finally {
        if (controller.signal.aborted) return;
        setIsLoading(false);
        setCatalogRequestState('loaded');
      }
    };

    void fetchManifest();
    return () => controller.abort();
  }, [open, submittedSearchTerm, searchCategory]);

  useEffect(() => {
    if (!open || searchTerm === submittedSearchTerm) return;
    const timer = window.setTimeout(() => setSubmittedSearchTerm(searchTerm), 4000);
    return () => window.clearTimeout(timer);
  }, [open, searchTerm, submittedSearchTerm]);

  useEffect(() => {
    if (!open || searchTerm === filterSearchTerm) return;
    const timer = window.setTimeout(() => setFilterSearchTerm(searchTerm), 1500);
    return () => window.clearTimeout(timer);
  }, [open, searchTerm, filterSearchTerm]);

  useEffect(() => {
    if (!open) return;
    // Drop focus from any background control so Space/Enter can't re-trigger
    // it while the beatmap listing is open (same pattern as SettingsScreen).
    const active = document.activeElement as HTMLElement | null;
    if (active && !active.closest?.('[data-beatmap-listing], [role="dialog"]')) {
      active.blur();
    }
    // Text fields handle their own keys (Enter searches, Escape cancels).
    // Capture-phase stopPropagation below would otherwise swallow those keys
    // before React ever sees them, so leave them alone. Background listeners
    // (Song Select, toolbar) already ignore typing targets on their own.
    const isTextEditingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      if (target.isContentEditable) return true;
      const tag = target.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (tag === 'INPUT') {
        const type = (target as HTMLInputElement).type;
        return type === 'text' || type === 'search' || type === 'number';
      }
      return false;
    };
    const isInsideListing = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      Boolean(target.closest?.('[data-beatmap-listing], [role="dialog"]'));
    // Keys the Song Select screen treats as global actions. While the listing
    // is open these must stay confined to the listing and never leak behind.
    const SONG_SELECT_KEYS = new Set([
      'Enter',
      ' ',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'F3',
      'F4',
      'F6',
    ]);
    // The settings drawer stacks on top of the listing (backdrop z-[130] /
    // drawer z-[140] over the listing panel z-[110]), so while it is open
    // Escape belongs to settings: yield without closing the listing (a
    // single Escape must not close both overlays at once). The drawer's
    // own trap closes settings; the listing closes on the next Escape.
    const isSettingsOnTop = () =>
      typeof document !== 'undefined' &&
      Boolean(document.querySelector('[data-settings-drawer]'));
    // Capture-phase trap: runs before background window listeners (song
    // select, toolbar) so they never see these keys.
    const trap = (e: KeyboardEvent) => {
      if (isTextEditingTarget(e.target)) {
        // Let the search field handle typing/Enter. Escape still closes the
        // listing without leaking to Song Select behind it.
        if (e.key === 'Escape') {
          if (isSettingsOnTop()) return;
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
        return;
      }
      if (e.key === 'Escape') {
        if (isSettingsOnTop()) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      // Ctrl/Cmd chords owned by Song Select / toolbar (open settings,
      // scroll-speed, listing toggle) must not fire behind the listing.
      if (e.ctrlKey || e.metaKey) {
        e.stopPropagation();
        const k = e.key.toLowerCase();
        if (k === 'o' || k === 'b' || e.key === '-' || e.key === '_' || e.key === '=' || e.key === '+') {
          e.preventDefault();
        }
        return;
      }
      if (SONG_SELECT_KEYS.has(e.key)) {
        // Always hide the key from background listeners.
        e.stopPropagation();
        if (!isInsideListing(e.target)) {
          // Focus is still on the screen behind: swallow so Space/Enter can't
          // trigger it. Native listing controls keep their default behavior.
          e.preventDefault();
        } else if (e.key.startsWith('F')) {
          e.preventDefault();
        }
      }
    };
    // Also swallow Space/Enter keyup from a background focused button (native
    // click activation happens on keyup for Space).
    const trapKeyUp = (e: KeyboardEvent) => {
      if (e.key !== ' ' && e.key !== 'Enter') return;
      if (isTextEditingTarget(e.target)) return;
      const target = e.target as HTMLElement | null;
      if (!target?.closest?.('[data-beatmap-listing], [role="dialog"]')) {
        e.preventDefault();
        e.stopPropagation();
      } else {
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', trap, true);
    window.addEventListener('keyup', trapKeyUp, true);
    return () => {
      window.removeEventListener('keydown', trap, true);
      window.removeEventListener('keyup', trapKeyUp, true);
    };
  }, [open, onClose]);

  const handleDownload = async (s: CatalogSet) => {
    const mirrorSetId = s.id;
    const mirrorSetTitle = s.title;
    const workingSet = {
      ...s,
      difficulties: (s.charts || s.difficulties || []).map((chart) => ({
        ...chart,
        sourceChartId: chart.id,
        checksum: chart.checksum.toLowerCase(),
        chartRevisionId: `osuapi_${s.sourceSetId}_b${chart.id}_${chart.checksum.toLowerCase()}`,
        name: chart.version || chart.name,
        originalOsuFilename: chart.filename || chart.originalOsuFilename,
        checksumAlgorithm: inferChecksumAlgorithm(chart.checksum),
      })),
    };
    let packageStaged = false;

    setDownloadingMapId(mirrorSetId);
    setDownloadProgress({ loaded: 0, total: 0, percentage: 0 });
    setImportStatus({ type: 'ok', msg: 'Preparing local download…' });
    const downloadNotificationId = onNotification?.('Download in progress', `Preparing ${mirrorSetTitle}…`);

    try {
      if (!s.sourceSetId) throw new Error('The result is missing its osu! beatmap set id.');

      const blob = await downloadBeatmapsetArchive(
        s.sourceSetId,
        (msg) => setImportStatus({ type: 'ok', msg }),
        (loaded, total) => {
          const percentage = total ? Math.round((loaded / total) * 100) : 0;
          setDownloadProgress({ loaded, total, percentage });
          if (downloadNotificationId && onUpdateNotification && total) {
            onUpdateNotification(downloadNotificationId, 'Download in progress', `${mirrorSetTitle} — ${percentage}% downloaded.`);
          }
        },
        MAX_COMPRESSED_SIZE_BYTES,
      );
      if (blob.size > MAX_COMPRESSED_SIZE_BYTES) throw new Error('Security Exception: Downloaded package exceeds the size limit.');

      setImportStatus({ type: 'ok', msg: 'Storing package and cache...' });

      const packageId = workingSet.id;
      const zip = await JSZip.loadAsync(blob);
      validateZipLimits(zip);
      const extractionBudget = createZipExtractionBudget();
      const fileNames = Object.keys(zip.files);
      const beatmapFiles: { name: string; content: string; raw: ArrayBuffer }[] = [];

      for (const name of fileNames) {
        const zipEntry = zip.files[name];
        if (zipEntry && name.toLowerCase().endsWith('.osu') && !zipEntry.dir) {
          const raw = await extractZipEntry(zipEntry, name, extractionBudget);
          beatmapFiles.push({
            name,
            content: decodeBoundedUtf8(raw, `Beatmap file ${name}`),
            raw,
          });
        }
      }

      if (beatmapFiles.length === 0) throw new Error('Invalid package structure.');

      let importedCount = 0;
      const importedMaps: Beatmap[] = [];
      const diffs = workingSet.difficulties || [];

      for (const beatmapStr of beatmapFiles) {
        const [md5, sha256] = await Promise.all([
          computeChecksum(beatmapStr.raw, 'md5'),
          computeChecksum(beatmapStr.raw, 'sha256'),
        ]);
        const matchedDiff = diffs.find((diff) => {
          const expected = diff.checksum?.toLowerCase();
          if (!expected) return false;
          return expected === (expected.length === 64 ? sha256 : md5);
        });
        if (!matchedDiff?.chartRevisionId) continue;

        const parsedMap = parseBeatmap(beatmapStr.content, matchedDiff.chartRevisionId);
        if (parsedMap.notes.length === 0) continue;

        const media = parseMediaPaths(beatmapStr.content);
        const mapWithMeta = parsedMap as Beatmap & Record<string, unknown>;
        mapWithMeta.packageId = packageId;
        mapWithMeta.parentPackageId = packageId;
        mapWithMeta.catalogSetId = packageId;
        mapWithMeta.sourceSetId = s.sourceSetId;
        mapWithMeta.catalogMapId = matchedDiff.chartRevisionId;
        mapWithMeta.chartRevisionId = matchedDiff.chartRevisionId;
        mapWithMeta.checksum = matchedDiff.checksum?.toLowerCase();
        mapWithMeta.checksumAlgorithm = matchedDiff.checksumAlgorithm === 'sha256' || matchedDiff.checksum?.length === 64 ? 'sha256' : 'md5';
        mapWithMeta.audioFilename = media.audioFilename;
        mapWithMeta.videoFilename = media.videoFilename;
        mapWithMeta.bgFilename = media.bgFilename;
        mapWithMeta.coverUrl = s.slimCoverUrl || s.coverUrl;
        // Persist the mirror search result's rank status so song banners
        // and the song info wedge show loved/graveyard correctly instead
        // of defaulting every download to RANKED. sanitizeSavedBeatmap
        // preserves this across IndexedDB round-trips.
        const importedStatus = String(s.status || '').toLowerCase();
        if (['ranked', 'approved', 'qualified', 'loved', 'graveyard', 'pending', 'wip'].includes(importedStatus)) {
          mapWithMeta.rankStatus = importedStatus;
        }
        mapWithMeta.originalContent = beatmapStr.content;
        mapWithMeta.isServerMap = false;
        mapWithMeta.beatmapHash = computeBeatmapHash(parsedMap);
        if (Number.isFinite(matchedDiff.starRating) && Number(matchedDiff.starRating) > 0) {
          mapWithMeta.starRating = Number(matchedDiff.starRating);
          mapWithMeta.starRatingSource = 'osu-api-download';
        }
        mapWithMeta.starRatingVersion = undefined;
        parsedMap.audioUrl = '';
        parsedMap.videoUrl = '';
        parsedMap.bgUrl = '';

        importedMaps.push(parsedMap);
        importedCount++;
      }

      if (importedCount === 0) throw new Error('No valid playable difficulties found inside.');

      await onImportPackage(packageId, `${mirrorSetTitle}.osz`, blob, importedMaps);
      saveCatalogSetMetadata({
        sourceSetId: s.sourceSetId,
        title: s.title,
        artist: s.artist,
        creator: s.creator,
        slimCoverUrl: s.slimCoverUrl,
      });
      packageStaged = true;

      setImportStatus({
        type: 'ok',
        msg: `Successfully downloaded "${mirrorSetTitle}"!`,
      });
      if (downloadNotificationId && onUpdateNotification) {
        onUpdateNotification(downloadNotificationId, 'Download complete', `${mirrorSetTitle} is ready to play.`);
      }
      setDownloadNotice(`${mirrorSetTitle} has been downloaded.`);
      window.setTimeout(() => setDownloadNotice(null), 6000);
    } catch (err: unknown) {
      console.error('Downloader error:', err instanceof Error ? err.message : String(err));
      if (packageStaged) {
        try {
          await storageManager.deletePackageAndAllBeatmaps(workingSet.id || mirrorSetId);
          if (workingSet.id !== mirrorSetId) {
            await storageManager.deletePackageAndAllBeatmaps(mirrorSetId);
          }
        } catch {
          // ignore cleanup errors
        }
      }
      const message = err instanceof Error ? err.message : 'Download error. Check network connection.';
      setImportStatus({ type: 'err', msg: message });
      if (downloadNotificationId && onUpdateNotification) {
        onUpdateNotification(downloadNotificationId, 'Download failed', message);
      }
      onErrorNotification?.(message);
    } finally {
      setDownloadingMapId(null);
      setDownloadProgress(null);
      setTimeout(() => setImportStatus(null), 5000);
    }
  };

  const enqueueDownload = (s: CatalogSet) => {
    const alreadyQueued = downloadQueueRef.current.some((queued) => queued.id === s.id);
    if (alreadyQueued || downloadingMapId === s.id) return;
    downloadQueueRef.current = [...downloadQueueRef.current, s];
    setDownloadQueue(downloadQueueRef.current);
  };

  useEffect(() => {
    if (downloadingMapId || downloadQueueRef.current.length === 0) return;
    const [next, ...remaining] = downloadQueueRef.current;
    if (!next) return;
    downloadQueueRef.current = remaining;
    setDownloadQueue(remaining);
    void handleDownload(next);
  }, [downloadQueue, downloadingMapId]);

  const filteredManifest = mirrorManifest.filter((s) => {
    const q = filterSearchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      (s.title || '').toLowerCase().includes(q) ||
      (s.artist || '').toLowerCase().includes(q) ||
      (s.creator || '').toLowerCase().includes(q)
    );
  });

  const sortedManifest = [...filteredManifest].sort((a, b) => {
    if (sortBy === 'Artist') return (a.artist || '').localeCompare(b.artist || '');
    if (sortBy === 'Difficulty') {
      const chartsA = a.charts || a.difficulties || [];
      const chartsB = b.charts || b.difficulties || [];
      const maxA = chartsA.reduce((m, c) => Math.max(m, Number(c.starRating ?? 0) || 0), 0);
      const maxB = chartsB.reduce((m, c) => Math.max(m, Number(c.starRating ?? 0) || 0), 0);
      if (maxB !== maxA) return maxB - maxA;
      return (a.title || '').localeCompare(b.title || '');
    }
    return (a.title || '').localeCompare(b.title || '');
  });

  const revealSet = (setId: string) => {
    setExpandedSetId((current) => current === setId ? null : setId);
  };

  const scanCatalogUpdates = async () => {
    if (updateScanState === 'scanning' || updateScanState === 'applying') return;
    setUpdateScanState('scanning');
    setUpdateScanMessage('Checking catalogue maps for newer revisions…');
    try {
      const found = await findCatalogUpdates(customMaps);
      setUpdateCandidates(found);
      setSelectedUpdateIds(new Set(found.map((candidate) => candidate.map.id)));
      setAcknowledgedUpdateIds(new Set());
      setUpdateScanState('ready');
      setUpdateScanMessage(found.length > 0 ? `${found.length} map${found.length === 1 ? '' : 's'} can be updated.` : 'All catalogue maps are up to date.');
    } catch (error) {
      setUpdateScanState('idle');
      setUpdateScanMessage(error instanceof Error ? error.message : 'Catalogue update check failed.');
    }
  };

  const toggleUpdateSelection = (mapId: string) => {
    setSelectedUpdateIds((current) => {
      const next = new Set(current);
      if (next.has(mapId)) next.delete(mapId); else next.add(mapId);
      return next;
    });
  };

  const applyCatalogUpdates = async () => {
    if (!onApplyCatalogUpdates || updateCandidates.length === 0) return;
    const selected = updateCandidates.filter((candidate) => selectedUpdateIds.has(candidate.map.id));
    const declined = updateCandidates.filter((candidate) => !selectedUpdateIds.has(candidate.map.id));
    if (selected.some((candidate) => !acknowledgedUpdateIds.has(candidate.map.id))) {
      setUpdateScanMessage('Acknowledge deletion of scores and replays for every selected map before updating.');
      return;
    }
    setUpdateScanState('applying');
    try {
      await onApplyCatalogUpdates(selected, declined);
      setUpdateCandidates([]);
      setSelectedUpdateIds(new Set());
      setAcknowledgedUpdateIds(new Set());
      setUpdateScanState('idle');
      setUpdateScanMessage('Catalogue updates applied.');
    } catch (error) {
      setUpdateScanState('ready');
      setUpdateScanMessage(error instanceof Error ? error.message : 'Catalogue update failed.');
    }
  };

  const getDifficultyBadge = (rating: number) => {
    if (rating < 2.0) return 'text-emerald-300 bg-emerald-500/20 border-emerald-400/30';
    if (rating < 3.0) return 'text-cyan-300 bg-cyan-500/20 border-cyan-400/30';
    if (rating < 4.0) return 'text-amber-300 bg-amber-500/20 border-amber-400/30';
    if (rating < 5.0) return 'text-orange-300 bg-orange-500/20 border-orange-400/30';
    if (rating < 6.5) return 'text-rose-300 bg-rose-500/20 border-rose-400/30';
    return 'text-purple-300 bg-purple-500/20 border-purple-400/30';
  };

  const sortCatalogCharts = (charts: CatalogChart[]) => [...charts].sort((a, b) => {
    const ratingA = Number.isFinite(Number(a.starRating)) ? Number(a.starRating) : 0;
    const ratingB = Number.isFinite(Number(b.starRating)) ? Number(b.starRating) : 0;
    return ratingA - ratingB
      || (a.keyCount ?? 0) - (b.keyCount ?? 0)
      || (a.version || a.name || '').localeCompare(b.version || b.name || '')
      || a.id - b.id;
  });

  const DifficultyTicks = ({ charts }: { charts: CatalogChart[] }) => {
    const sortedCharts = sortCatalogCharts(charts);
    return (
      <span
        className="flex min-w-0 flex-wrap items-center gap-[2px]"
        aria-label={`${charts.length} difficulties, easiest to hardest`}
      >
        {sortedCharts.map((chart, index) => {
          const rawStars = Number(chart.starRating);
          const stars = Number.isFinite(rawStars) && rawStars >= 0 ? rawStars : 0;
          return (
            <span
              key={`${chart.id}-${index}`}
              className="lazer-diff-dot shrink-0"
              style={{ background: sampleStarDifficultyColor(stars) }}
              title={`${chart.version || chart.name || 'Difficulty'} — ${stars.toFixed(2)} stars`}
            />
          );
        })}
      </span>
    );
  };

  const getStatusBadge = (status?: string) => getRankStatusBadge(normalizeRankStatus(status));


  const headerDownloadMessage = importStatus?.msg
    || (downloadingMapId ? 'Downloading beatmap…' : downloadQueue.length > 0 ? `${downloadQueue.length} beatmap${downloadQueue.length === 1 ? '' : 's'} queued…` : null);

  // ---- Lazer filter row: only selectable Categories (Any/Ranked/Loved/Graveyard).
  // Sort row: Title / Artist / Difficulty only.
  const SORT_WIRED: ('Title' | 'Artist' | 'Difficulty')[] = ['Title', 'Artist', 'Difficulty'];

  const FilterMatrix = () => (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <span className="lazer-filter-label w-[92px] shrink-0 pt-[3px]">Categories</span>
        <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
          {SEARCH_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => setSearchCategory(category)}
              className={`lazer-filter-chip is-wired ${searchCategory === category ? 'is-selected' : ''}`}
            >
              {category}
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  const closedDownloadNotice = !open && downloadNotice ? (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed right-4 top-4 z-[165] flex max-w-sm items-stretch overflow-hidden rounded-xs border border-white/15 bg-[#141522] text-white shadow-[0_15px_40px_rgba(0,0,0,0.7),0_0_20px_rgba(255,204,34,0.1)]"
    >
      <div className="flex w-12 shrink-0 items-center justify-center border-r border-emerald-500/30 bg-emerald-500/20 text-emerald-400">
        <Check className="h-5 w-5" />
      </div>
      <div className="px-4 py-3 text-sm font-medium leading-snug">{downloadNotice}</div>
    </motion.div>
  ) : null;

  return (
    <>
      <AnimatePresence>{closedDownloadNotice}</AnimatePresence>
      <AnimatePresence>
        {open && (
        <>
          <motion.div
            key="backdrop"
            className="fixed inset-0 z-[100] bg-black/75"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
          />

          <motion.div
            key="catalog-panel"
            ref={containerRef}
            data-beatmap-listing
            role="dialog"
            aria-label="beatmap listing"
            className="lazer-listing-panel fixed z-[110] top-[40px] bottom-0 inset-x-2 lg:left-[102px] lg:right-[102px] flex flex-col overflow-hidden font-sans text-slate-200"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12, ease: [0.22, 1, 0.36, 1] }}
            style={{ willChange: 'opacity' }}
          >
            <div className="lazer-listing-topbar relative flex-none px-4 md:px-8 pt-4 pb-3 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="text-slate-300" aria-hidden="true">
                  <ListMusic className="h-6 w-6" />
                </span>
                <h1 className="lazer-listing-title">beatmap listing</h1>
              </div>

              {headerDownloadMessage && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className={`pointer-events-none absolute left-1/2 top-1/2 hidden w-[42%] -translate-x-1/2 -translate-y-1/2 flex-col items-stretch justify-center gap-1 truncate rounded-xs border px-3 py-2 text-center text-[10px] font-mono sm:flex sm:text-xs shadow-lg ${
                    importStatus?.type !== 'err'
                      ? 'bg-emerald-950/95 text-emerald-300 border-emerald-500/40 shadow-emerald-950/40'
                      : 'bg-rose-950/95 text-rose-300 border-rose-500/40 shadow-rose-950/40'
                  }`}
                >
                  <div className="flex min-w-0 items-center justify-center gap-2">
                    <Info className="h-4 w-4 shrink-0" />
                    <span className="truncate">{headerDownloadMessage}</span>
                  </div>
                  {downloadingMapId && downloadProgress && (
                    <div className="h-1 w-full overflow-hidden rounded-full bg-black/40">
                      <div className="h-full bg-gradient-to-r from-[#ffcc22] to-amber-300 transition-[width] duration-200 shadow-[0_0_8px_rgba(255,204,34,0.6)]" style={{ width: `${downloadProgress.percentage}%` }} />
                    </div>
                  )}
                </motion.div>
              )}

              <button
                onClick={onClose}
                className="p-2 rounded-xs border border-white/10 bg-white/[0.04] hover:bg-white/10 text-slate-400 hover:text-white transition duration-150 cursor-pointer"
                title="Close listing"
                aria-label="Close listing"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <>
            <div className="relative flex-none px-4 md:px-8 pt-3 pb-4">

                  <div className="lazer-listing-search relative flex items-center">
                    <input
                      type="text"
                      placeholder="type in keywords..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          setFilterSearchTerm(searchTerm);
                          setSubmittedSearchTerm(searchTerm);
                        }
                      }}
                      aria-label="Search beatmaps"
                      className="w-full bg-transparent pl-4 pr-12 py-2.5 font-sans text-sm text-white placeholder-[#8b909b] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setFilterSearchTerm(searchTerm);
                        setSubmittedSearchTerm(searchTerm);
                      }}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-white hover:text-[#e967a1] transition-colors cursor-pointer"
                      title="Search"
                      aria-label="Search"
                    >
                      <Search className="h-5 w-5" />
                    </button>
                  </div>

                  <div className="mt-3">
                    <FilterMatrix />
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void scanCatalogUpdates()}
                      disabled={updateScanState === 'scanning' || updateScanState === 'applying'}
                      className="lazer-sort-btn is-selected disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {updateScanState === 'scanning' ? 'Checking updates…' : 'Check catalogue updates'}
                    </button>
                    {updateCandidates.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void applyCatalogUpdates()}
                        disabled={updateScanState === 'applying' || selectedUpdateIds.size === 0}
                        className="lazer-sort-btn is-selected disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {updateScanState === 'applying' ? 'Updating…' : `Update selected (${selectedUpdateIds.size})`}
                      </button>
                    )}
                    {updateScanMessage && <span className="text-[11px] text-slate-300">{updateScanMessage}</span>}
                  </div>

                  {updateCandidates.length > 0 && (
                    <div className="mt-3 rounded-xs border border-amber-400/30 bg-amber-950/20 p-3">
                      <p className="mb-2 text-xs font-semibold text-amber-200">Outdated catalogue maps</p>
                      <div className="space-y-2">
                        {updateCandidates.map((candidate) => {
                          const checked = selectedUpdateIds.has(candidate.map.id);
                          const acknowledged = acknowledgedUpdateIds.has(candidate.map.id);
                          const historyCount = (playHistory ?? []).filter((record) =>
                            record.beatmapId === candidate.map.id ||
                            record.chartRevisionId === candidate.map.chartRevisionId ||
                            record.catalogMapId === candidate.map.catalogMapId ||
                            record.beatmapHash === candidate.map.beatmapHash,
                          ).length;
                          return (
                            <div key={candidate.map.id} className="rounded-xs border border-white/10 bg-black/20 p-2 text-xs">
                              <label className="flex items-start gap-2">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleUpdateSelection(candidate.map.id)}
                                  className="mt-0.5 h-4 w-4 accent-cyan-400"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate font-semibold text-white">{candidate.map.title} — {candidate.map.difficulty}</span>
                                  <span className="block truncate text-slate-400">Current: {candidate.currentRevisionId} · New: {candidate.latestRevisionId}</span>
                                  {checked && (
                                    <span className="mt-1 block text-amber-200">
                                      Updating deletes this map and {historyCount} score/replay record{historyCount === 1 ? '' : 's'}.
                                    </span>
                                  )}
                                </span>
                              </label>
                              {checked && (
                                <label className="mt-2 flex items-start gap-2 pl-6 text-[11px] text-rose-200">
                                  <input
                                    type="checkbox"
                                    checked={acknowledged}
                                    onChange={() => setAcknowledgedUpdateIds((current) => {
                                      const next = new Set(current);
                                      if (next.has(candidate.map.id)) next.delete(candidate.map.id); else next.add(candidate.map.id);
                                      return next;
                                    })}
                                    className="mt-0.5 h-3.5 w-3.5 accent-rose-400"
                                  />
                                  <span>I agree to delete this map, its scores, and its replays before replacement.</span>
                                </label>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <p className="mt-2 text-[11px] text-slate-400">Unselected outdated maps remain installed and are converted to local maps with their scores and replays preserved.</p>
                    </div>
                  )}

                  {/* lazer wave divider */}
                  <svg className="mt-3 block h-[10px] w-full text-black/40" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
                    <path d="M0 6 Q 25 0 50 5 T 100 4" fill="none" stroke="currentColor" strokeWidth="1.4" />
                  </svg>
                </div>

                <div className="lazer-listing-sortbar flex-none px-4 md:px-8 py-1.5 flex items-center gap-1 overflow-x-auto">
                  <span className="lazer-filter-label shrink-0 mr-1">Sort by</span>
                  {SORT_WIRED.map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setSortBy(opt)}
                      className={`lazer-sort-btn shrink-0 ${sortBy === opt ? 'is-selected' : ''}`}
                    >
                      {opt}
                    </button>
                  ))}
                  <span className="ml-auto flex items-center gap-2 shrink-0 pl-2">
                    <span className="text-slate-300" title="Grid view">
                      <LayoutGrid className="h-4 w-4" />
                    </span>
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto px-4 md:px-8 py-4 min-h-0">
                  {catalogError && (
                    <div className="p-3 mb-4 rounded-xs text-xs font-mono border bg-rose-950/30 text-rose-300 border-rose-500/30">
                      {catalogError}
                    </div>
                  )}
                  {isLoading ? (
                    <div className="py-16 text-center">
                      <Loader className="h-8 w-8 mx-auto mb-3 animate-spin text-slate-300" />
                      <p className="lazer-listing-empty">Searching beatmaps…</p>
                    </div>
                  ) : !submittedSearchTerm.trim() ? (
                    <div className="py-16 text-center">
                      <p className="lazer-listing-empty">Type in keywords above to browse for new beatmaps.</p>
                    </div>
                  ) : catalogRequestState !== 'loaded' ? (
                    <div className="py-16 text-center">
                      <Loader className="h-8 w-8 mx-auto mb-3 animate-spin text-slate-300" />
                      <p className="lazer-listing-empty">Searching beatmaps…</p>
                    </div>
                  ) : sortedManifest.length > 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 items-start gap-3 pb-4">
                      {sortedManifest.map((s) => {
                        const isDownloading = downloadingMapId === s.id;
                        const isQueued = downloadQueue.some((queued) => queued.id === s.id);
                        const isDownloaded = customMaps.some(
                          (m) =>
                            (m as Beatmap & { parentPackageId?: string; packageId?: string }).parentPackageId === s.id ||
                            (m as Beatmap & { packageId?: string }).packageId === `pkg_${s.id}`,
                        );

                        const expanded = expandedSetId === s.id;
                        const charts = s.charts || s.difficulties || [];
                        return (
                          <div
                            key={s.id}
                            className={`lazer-listing-card group ${expanded ? 'is-expanded' : ''}`}
                            onClick={() => revealSet(s.id)}
                          >
                            <div className="flex gap-2.5 p-2.5 items-stretch cursor-pointer">
                              <div className="h-14 w-20 shrink-0 self-center overflow-hidden rounded-xs bg-black/40">
                                {(s.slimCoverUrl || s.coverUrl) ? (
                                  <img src={s.slimCoverUrl || s.coverUrl} alt="" className="h-full w-full object-cover" loading="lazy" referrerPolicy="no-referrer" />
                                ) : (
                                  <div className="flex h-full w-full items-center justify-center">
                                    <Music className="h-6 w-6 text-white/30" />
                                  </div>
                                )}
                              </div>
                              <div className="flex-1 min-w-0 text-left">
                                <h4 className="font-semibold text-[14px] text-white leading-tight truncate">
                                  {s.title}
                                </h4>
                                <p className="text-[12px] text-[#cfd3da] truncate">
                                  by {s.artist}
                                </p>
                                <p className="text-[11px] text-[#9aa0ab] truncate">mapped by {s.creator || 'Unknown'}</p>
                                <div className="flex items-center gap-1.5 mt-1.5">
                                  {(() => {
                                    const statusBadge = getStatusBadge(s.status);
                                    return <span className={statusBadge.className}>{statusBadge.label}</span>;
                                  })()}
                                  <DifficultyTicks charts={charts} />
                                  <ChevronDown className={`ml-auto h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} />
                                </div>
                              </div>
                              <div className="shrink-0 self-center" onClick={(event) => event.stopPropagation()}>
                                {isDownloaded ? (
                                  <div className="flex flex-col items-center gap-0.5 text-emerald-300 select-none bg-emerald-500/15 border border-emerald-400/30 px-2.5 py-1.5 rounded-xs" title="Downloaded">
                                    <Check className="h-4 w-4 stroke-[2.5]" />
                                    <span className="text-[8px] font-bold uppercase tracking-wider">READY</span>
                                  </div>
                                ) : isDownloading ? (
                                  <div className="flex flex-col items-center gap-1 text-cyan-300 bg-cyan-500/10 border border-cyan-400/30 px-2.5 py-1.5 rounded-xs animate-pulse" title="Downloading">
                                    <Loader className="h-4 w-4 animate-spin" />
                                    <span className="text-[8px] font-bold uppercase">{downloadProgress?.percentage || 0}%</span>
                                  </div>
                                ) : isQueued ? (
                                  <div className="flex flex-col items-center gap-1 rounded-xs border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-slate-300" title="Queued">
                                    <Loader className="h-4 w-4 animate-spin" />
                                    <span className="text-[8px] font-bold uppercase tracking-wider">QUEUED</span>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => enqueueDownload(s)}
                                    className="p-2.5 bg-white/[0.07] hover:bg-[#00e5ff]/25 text-white rounded-xs border border-white/15 hover:border-[#00e5ff]/50 transition-all duration-150 active:scale-95 flex items-center justify-center cursor-pointer"
                                    title="Download map pack"
                                    aria-label={`Download ${s.title}`}
                                  >
                                    <Download className="h-4 w-4 stroke-[2.2]" />
                                  </button>
                                )}
                              </div>
                            </div>
                            {isDownloading && downloadProgress && (
                              <div className="h-[3px] bg-black/40">
                                <div className="h-full bg-[#00e5ff] transition-[width] duration-200" style={{ width: `${downloadProgress.percentage}%` }} />
                              </div>
                            )}
                            {expanded && (
                              <div className="border-t border-white/10 bg-black/35 px-2.5 py-2.5 grid grid-cols-1 sm:grid-cols-2 gap-1.5" onClick={(event) => event.stopPropagation()}>
                                {charts.length > 0 ? sortCatalogCharts(charts).map((chart, index) => {
                                  const rating = Number(chart.starRating ?? 0);
                                  return (
                                    <div key={`${chart.id}-${index}`} className="flex items-center justify-between gap-2 rounded-xs bg-white/[0.05] border border-white/10 hover:border-[#00e5ff]/50 px-2.5 py-1.5 text-xs text-slate-200 transition-colors">
                                      <span className="truncate">
                                        <b className="text-white font-bold mr-1">{chart.keyCount ? `${chart.keyCount}K` : ''}</b>
                                        {chart.version || chart.name || 'Unknown'}
                                      </span>
                                      <span className={`shrink-0 rounded-xs px-1.5 py-0.5 font-mono font-bold text-[10px] border ${getDifficultyBadge(rating)}`}>
                                        ★ {rating.toFixed(2)}
                                      </span>
                                    </div>
                                  );
                                }) : (
                                  <span className="text-xs text-slate-400 col-span-full py-1">Difficulty details unavailable.</span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-16 px-8 flex flex-col items-center justify-center text-center">
                      <p className="lazer-listing-empty">… nope, nothing found.</p>
                    </div>
                  )}
                </div>
              </>
            </motion.div>
        </>
      )}
      </AnimatePresence>
    </>
  );
}
