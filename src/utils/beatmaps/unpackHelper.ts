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

import JSZip from 'jszip';
import type { Beatmap } from '../../types';
import { extractZipEntry, RobustZipResolver } from './zipResolver.ts';
import { AssetLifecycleManager, getMediaCacheKey, getMimeTypeFromFilename, isBrowserPlayableVideoFilename } from '../media/assetLifecycle';
import { buildBackgroundCacheKey, storageManager, type SavedBeatmap } from '../storage/storageManager';
import { TempMemoryCache } from '../storage/tempMemoryCache';
import { createZipExtractionBudget, validateZipLimits } from '../ui-support/securityLimits';

async function registerZipFile(
  file: JSZip.JSZipObject,
  filename: string,
  budget: ReturnType<typeof createZipExtractionBudget>,
): Promise<string> {
  const ab = await extractZipEntry(file, filename, budget);
  return AssetLifecycleManager.registerArrayBuffer(ab, filename);
}

/**
 * Load previously extracted art from the persistent IndexedDB cache.
 * Returns a fresh blob URL, or '' on miss/failure. Survives sessions —
 * repeat visits usually need no zip decompression for backdrops/banners.
 */
async function loadPersistedBackgroundUrl(mapWithPkg: SavedBeatmap): Promise<string> {
  try {
    const packageId = mapWithPkg.packageId;
    const bgFilename = mapWithPkg.bgFilename;
    if (!packageId || !bgFilename || isBrowserPlayableVideoFilename(bgFilename)) return '';
    const key = buildBackgroundCacheKey(packageId, bgFilename);
    if (!key) return '';
    const cached = await storageManager.getCachedBackground(key);
    if (!cached) return '';
    return AssetLifecycleManager.registerArrayBuffer(cached.data, cached.mime);
  } catch {
    return '';
  }
}

/** Fire-and-forget persist of freshly extracted art (never blocks playback). */
function persistExtractedBackground(packageId: string | undefined, filename: string, data: ArrayBuffer): void {
  if (typeof window === 'undefined' || !packageId || !filename) return;
  if (!(data instanceof ArrayBuffer) || data.byteLength === 0) return;
  const key = buildBackgroundCacheKey(packageId, filename);
  const mime = getMimeTypeFromFilename(filename);
  if (!key || !mime) return;
  void storageManager.putCachedBackground(key, data, mime).catch(() => undefined);
}

export interface UnpackOptions {
  /**
   * Extract only the background image (cheap). Used to pre-unzip song art
   * immediately after download / for neighbouring songs so the Song Select
   * backdrop switches without waiting on a full audio+video unpack.
   * A later full unpack fills in the remaining channels.
   */
  backgroundOnly?: boolean;
  /** Extract song audio and art for Song Select. Defer video and hitsounds. */
  previewOnly?: boolean;
  /** Notify Song Select as soon as a new preview audio URL is cached. */
  onPreviewAudioReady?: () => void;
  /**
   * Skip video extraction entirely. Used when `settings.backgroundVideoDisabled` is on
   * so a disabled video costs no ZIP inflate, Blob URL, or cache memory —
   * the render layer already refuses to mount `<video>`, but without this
   * flag the bytes were still unpacked on every load.
   */
  skipVideo?: boolean;
  /** Skip beatmap background extraction and release any retained background URL. */
  skipBackground?: boolean;
}

// An empty hitsound dictionary can be the result of a completed extraction.
// Track completeness by dictionary identity so it expires with the cache.
const extractedHitsounds = new WeakSet<Record<string, string>>();
const pendingUnpacks = new Map<string, Promise<void>>();

/**
 * Pure decision helper shared by the unpacker and its callers (Song Select
 * readiness, gameplay load): video bytes are only needed when the map
 * declares a browser-playable video file and the user has not disabled
 * background video.
 */
export function shouldUnpackVideo(
  videoFilename: string | undefined | null,
  opts?: { skipVideo?: boolean },
): boolean {
  if (opts?.skipVideo === true) return false;
  return isBrowserPlayableVideoFilename(videoFilename || '');
}

export async function unpackBeatmap(map: Beatmap, force = false, opts?: UnpackOptions): Promise<void> {
  // Hover warming and background preloads can overlap a selection or gameplay
  // load. Serialize writes to the same media entry so URLs stay valid.
  const key = getMediaCacheKey(map.id);
  const pending = pendingUnpacks.get(key);
  const task = pending
    ? pending.catch(() => undefined).then(() => unpackBeatmapMedia(map, force, opts))
    : unpackBeatmapMedia(map, force, opts);
  pendingUnpacks.set(key, task);
  try {
    await task;
  } finally {
    if (pendingUnpacks.get(key) === task) pendingUnpacks.delete(key);
  }
}

async function unpackBeatmapMedia(map: Beatmap, force: boolean, opts?: UnpackOptions): Promise<void> {
  const backgroundOnly = opts?.backgroundOnly === true;
  const previewOnly = opts?.previewOnly === true;
  const skipVideoExplicit = opts?.skipVideo === true;
  const skipBackgroundExplicit = opts?.skipBackground === true;
  const skipVideoExtract = skipVideoExplicit || previewOnly;
  const mapWithPkg = map as SavedBeatmap;
  if (mapWithPkg.isServerMap && !mapWithPkg.isCached && !mapWithPkg.packageId && !mapWithPkg.parentPackageId) {
    return;
  }

  // Clear stale mutated blob URLs if they are not in the active media cache
  let cached = storageManager.lruMediaCache.get(map.id);
  if (!cached) {
    for (const url of [map.audioUrl, map.videoUrl, map.bgUrl, ...Object.values(map.hitSoundUrls || {})]) {
      if (url?.startsWith('blob:')) AssetLifecycleManager.releaseSpecific(url);
    }
    map.audioUrl = '';
    map.videoUrl = '';
    map.bgUrl = '';
    map.hitSoundUrls = undefined;
  } else {
    for (const [current, retained] of [
      [map.audioUrl, cached.audioUrl],
      [map.videoUrl, cached.videoUrl],
      [map.bgUrl, skipBackgroundExplicit ? '' : cached.bgUrl],
    ] as Array<[string | undefined, string]>) {
      if (current && current !== retained) AssetLifecycleManager.releaseSpecific(current);
    }
    for (const [name, current] of Object.entries(map.hitSoundUrls || {})) {
      if (current !== cached.hitSoundUrls[name]) AssetLifecycleManager.releaseSpecific(current);
    }
    map.audioUrl = cached.audioUrl || map.audioUrl;
    map.videoUrl = cached.videoUrl || map.videoUrl;
    map.bgUrl = skipBackgroundExplicit ? '' : (cached.bgUrl || map.bgUrl);
    map.hitSoundUrls = extractedHitsounds.has(cached.hitSoundUrls) ? cached.hitSoundUrls : undefined;
    if (skipBackgroundExplicit && cached.bgUrl) {
      storageManager.lruMediaCache.put(map.id, {
        audioUrl: cached.audioUrl,
        videoUrl: cached.videoUrl,
        bgUrl: '',
        hitSoundUrls: cached.hitSoundUrls,
      });
      cached = storageManager.lruMediaCache.get(map.id);
    }
  }

  if (!mapWithPkg.packageId) {
    if (skipBackgroundExplicit && map.bgUrl?.startsWith('blob:')) {
      AssetLifecycleManager.releaseSpecific(map.bgUrl);
      map.bgUrl = '';
    }
    return;
  }

  const wantsVideo = shouldUnpackVideo(mapWithPkg.videoFilename, { skipVideo: skipVideoExtract });
  if (skipBackgroundExplicit) {
    map.bgUrl = '';
  }
  if (backgroundOnly && cached?.bgUrl && !skipBackgroundExplicit) {
    // Background already preloaded — keep any existing audio/video entries,
    // except in skipVideo mode where the map object must not retain video.
    map.audioUrl = cached.audioUrl || map.audioUrl;
    if (skipVideoExplicit) {
      map.videoUrl = '';
    } else {
      map.videoUrl = cached.videoUrl || map.videoUrl;
    }
    map.bgUrl = cached.bgUrl || map.bgUrl;
    return;
  }
  if (previewOnly && !force && cached?.audioUrl && (skipBackgroundExplicit || cached.bgUrl)) {
    map.audioUrl = cached.audioUrl || map.audioUrl;
    if (skipVideoExplicit || skipBackgroundExplicit) {
      storageManager.lruMediaCache.put(map.id, {
        audioUrl: cached.audioUrl,
        videoUrl: skipVideoExplicit ? '' : cached.videoUrl,
        bgUrl: skipBackgroundExplicit ? '' : cached.bgUrl,
        hitSoundUrls: cached.hitSoundUrls,
      });
      map.videoUrl = skipVideoExplicit ? '' : (cached.videoUrl || map.videoUrl);
    } else {
      map.videoUrl = cached.videoUrl || map.videoUrl;
    }
    map.bgUrl = skipBackgroundExplicit ? '' : (cached.bgUrl || map.bgUrl);
    return;
  }
  const cacheComplete =
    !force &&
    !!cached?.audioUrl &&
    (skipBackgroundExplicit || !!cached?.bgUrl) &&
    map.hitSoundUrls !== undefined &&
    (!wantsVideo || !!cached?.videoUrl);

  if (cacheComplete) {
    if (skipVideoExplicit && cached?.videoUrl) {
      // Everything else is cached but video is disabled: release the retained
      // video blob so disabled mode holds no video memory. put() revokes the
      // replaced URL via AssetLifecycleManager.
      storageManager.lruMediaCache.put(map.id, {
        audioUrl: cached.audioUrl,
        videoUrl: '',
        bgUrl: skipBackgroundExplicit ? '' : cached.bgUrl,
        hitSoundUrls: cached.hitSoundUrls,
      });
      map.videoUrl = '';
    }
    return;
  }

  // Cross-session fast path: previously extracted art lives in IndexedDB, so
  // backdrops/banners usually need no zip decompression at all.
  let persistedBgUrl = '';
  if (!force && !skipBackgroundExplicit && !cached?.bgUrl && mapWithPkg.packageId) {
    persistedBgUrl = await loadPersistedBackgroundUrl(mapWithPkg);
  }

  let parsedAudioUrl = (!force && cached?.audioUrl) || '';
  let parsedVideoUrl = (!skipVideoExplicit && !force && cached?.videoUrl) || '';
  let parsedBgUrl = (!force && !skipBackgroundExplicit && (cached?.bgUrl || persistedBgUrl)) || '';
  const skipHitsounds = backgroundOnly || previewOnly;
  const retainedHitsounds = !force ? cached?.hitSoundUrls : undefined;
  const parsedHitSoundUrls = skipHitsounds ? retainedHitsounds ?? {} : { ...retainedHitsounds };
  const createdUrls: string[] = [];
  if (persistedBgUrl) createdUrls.push(persistedBgUrl);

  if (backgroundOnly && parsedBgUrl && !skipBackgroundExplicit) {
    // Art resolved without touching the zip: merge into the memory cache
    // (preserving any audio/video already there) and return. In skipVideo
    // mode the map object drops video, but the cache entry is left alone —
    // the later full unpack (or gameplay load) performs the release.
    storageManager.lruMediaCache.put(map.id, {
      audioUrl: cached?.audioUrl || '',
      videoUrl: cached?.videoUrl || '',
      bgUrl: parsedBgUrl,
      hitSoundUrls: cached?.hitSoundUrls ?? {},
    });
    map.audioUrl = cached?.audioUrl || map.audioUrl;
    map.videoUrl = skipVideoExplicit ? '' : (cached?.videoUrl || map.videoUrl);
    map.bgUrl = parsedBgUrl;
    return;
  }

  let zipBuffer: ArrayBuffer | Blob | null = TempMemoryCache.get(mapWithPkg.packageId);
  if (!zipBuffer) {
    zipBuffer = await storageManager.getPackage(mapWithPkg.packageId);
  }

  if (!zipBuffer) {
    if (persistedBgUrl) AssetLifecycleManager.releaseSpecific(persistedBgUrl);
    return;
  }

  const zip = await JSZip.loadAsync(zipBuffer);
  validateZipLimits(zip);
  const extractionBudget = createZipExtractionBudget();

  const resolver = new RobustZipResolver(zip);
  const audioFilename = mapWithPkg.audioFilename || '';
  const videoFilename = mapWithPkg.videoFilename || '';
  const bgFilename = mapWithPkg.bgFilename || '';
  const hitSoundFilenames = new Set<string>();
  if (!skipHitsounds) {
    for (const base of ['normal-hitnormal', 'normal-hitwhistle', 'normal-hitfinish', 'normal-hitclap']) {
      hitSoundFilenames.add(base);
    }
    for (const note of map.notes || []) {
      if (note.hitSample?.filename) hitSoundFilenames.add(note.hitSample.filename.replace(/\.[^/.]+$/, ''));
    }
  }

  const register = async (file: JSZip.JSZipObject, filename: string): Promise<string> => {
    const url = await registerZipFile(file, filename, extractionBudget);
    createdUrls.push(url);
    return url;
  };

  // Background extraction that also persists the bytes for future sessions.
  const registerBackground = async (file: JSZip.JSZipObject, filename: string): Promise<string> => {
    const ab = await extractZipEntry(file, filename, extractionBudget);
    const url = AssetLifecycleManager.registerArrayBuffer(ab, filename);
    createdUrls.push(url);
    persistExtractedBackground(mapWithPkg.packageId, filename, ab);
    return url;
  };

  try {
    if (!backgroundOnly) {
      if (audioFilename && !parsedAudioUrl) {
        const file = resolver.findFile(audioFilename);
        if (file) parsedAudioUrl = await register(file, audioFilename);
      }
      if (!skipVideoExtract && videoFilename && isBrowserPlayableVideoFilename(videoFilename) && !parsedVideoUrl) {
        const file = resolver.findFile(videoFilename);
        if (file) parsedVideoUrl = await register(file, videoFilename);
      }

      if (!parsedAudioUrl) {
        const fallbackObj =
          (await resolver.findLargestFileByExtensions(['.mp3', '.ogg'])) ||
          resolver.findFallbackByExtensions(['.mp3', '.ogg'])?.file;
        if (fallbackObj) {
          parsedAudioUrl = await register(fallbackObj, fallbackObj.name);
        }
      }
      if (previewOnly && parsedAudioUrl && parsedAudioUrl !== cached?.audioUrl) {
        // Publish audio before potentially expensive background extraction.
        // A bad image must not revoke audio that the preview already uses.
        const current = storageManager.lruMediaCache.get(map.id);
        storageManager.lruMediaCache.put(map.id, {
          audioUrl: parsedAudioUrl,
          videoUrl: skipVideoExplicit ? '' : current?.videoUrl ?? '',
          bgUrl: current?.bgUrl ?? '',
          hitSoundUrls: current?.hitSoundUrls ?? {},
        });
        const audioIndex = createdUrls.indexOf(parsedAudioUrl);
        if (audioIndex >= 0) createdUrls.splice(audioIndex, 1);
        map.audioUrl = parsedAudioUrl;
        opts?.onPreviewAudioReady?.();
      }
      if (!skipVideoExtract && !parsedVideoUrl) {
        const fallbackObj =
          (await resolver.findLargestFileByExtensions(['.mp4', '.m4v', '.webm', '.ogv'])) ||
          resolver.findFallbackByExtensions(['.mp4', '.m4v', '.webm', '.ogv'])?.file;
        if (fallbackObj) {
          parsedVideoUrl = await register(fallbackObj, fallbackObj.name);
        }
      }
    }

    if (!skipBackgroundExplicit && bgFilename && !parsedBgUrl) {

    const file = resolver.findFile(bgFilename);
    if (file) {
      // Skip if the "background" is actually a video file — handled as video above
      if (!isBrowserPlayableVideoFilename(bgFilename)) {
        parsedBgUrl = await registerBackground(file, bgFilename);
      }
    }
  }
  if (!skipHitsounds) {
    for (const sampleName of hitSoundFilenames) {
      const file = resolver.findFile(sampleName) ||
        resolver.findFile(`${sampleName}.wav`) ||
        resolver.findFile(`${sampleName}.ogg`);
       if (file && !parsedHitSoundUrls[sampleName]) parsedHitSoundUrls[sampleName] = await register(file, file.name);
    }
  }
    if (!skipBackgroundExplicit && !parsedBgUrl) {
      const fallbackObj =

      (await resolver.findLargestFileByExtensions(['.jpg', '.jpeg', '.png', '.bmp', '.webp'])) ||
      resolver.findFallbackByExtensions(['.jpg', '.jpeg', '.png', '.bmp', '.webp'])?.file;
    if (fallbackObj) {
      parsedBgUrl = await registerBackground(fallbackObj, fallbackObj.name);
    }
  }

    if (!skipHitsounds) extractedHitsounds.add(parsedHitSoundUrls);

    // Background work can outlive the cache entry. Keep the live audio URL
    // and publish the art only if it is newly extracted or still cached.
    const publishedPreview = previewOnly && !force;
    const livePreview = publishedPreview ? storageManager.lruMediaCache.get(map.id) : null;
    const audioUrl = publishedPreview ? livePreview?.audioUrl ?? '' : parsedAudioUrl;
    const videoUrl = publishedPreview && !skipVideoExplicit ? livePreview?.videoUrl ?? '' : parsedVideoUrl;
    const bgUrl = skipBackgroundExplicit
      ? ''
      : publishedPreview && !createdUrls.includes(parsedBgUrl)
        ? livePreview?.bgUrl ?? ''
        : parsedBgUrl;
    const hitSoundUrls = publishedPreview ? livePreview?.hitSoundUrls ?? {} : parsedHitSoundUrls;
    storageManager.lruMediaCache.put(map.id, { audioUrl, videoUrl, bgUrl, hitSoundUrls });

  if (audioUrl || publishedPreview) map.audioUrl = audioUrl;
  if (videoUrl) {
    map.videoUrl = videoUrl;
  } else if (skipVideoExplicit) {
    // Disabled mode never leaves a video URL on the map object: the cache
    // put above already revoked any retained blob.
    map.videoUrl = '';
  }
  if (bgUrl || publishedPreview || skipBackgroundExplicit) map.bgUrl = bgUrl;
    if (!skipHitsounds) {
      if (map.hitSoundUrls) {
        for (const url of Object.values(map.hitSoundUrls)) {
          if (url?.startsWith('blob:') && !Object.values(parsedHitSoundUrls).includes(url)) AssetLifecycleManager.releaseSpecific(url);
        }
      }
      map.hitSoundUrls = parsedHitSoundUrls;
    } else {
      // Background/preview-only unpacks must not mark hitsounds resolved unless
      // a full unpack already ran; gameplay load still needs to extract them.
      map.hitSoundUrls = extractedHitsounds.has(hitSoundUrls) ? hitSoundUrls : undefined;
    }
  } catch (error) {
    for (const url of createdUrls) AssetLifecycleManager.releaseSpecific(url);
    throw error;
  } finally {
    TempMemoryCache.remove(mapWithPkg.packageId);
  }
}

// ---------------------------------------------------------------------------
// Background preloading: unzip song art immediately after download (and for
// neighbouring songs while browsing) so the Song Select backdrop switches
// without waiting on a full audio+video unpack. Best-effort, low priority,
// bounded concurrency; a later full unpackBeatmap() fills in audio/video.
// ---------------------------------------------------------------------------

const BG_PRELOAD_CONCURRENCY = 2;
const bgPreloadPending = new Map<string, Beatmap>();
const bgPreloadInflight = new Set<string>();
let bgPreloadActive = 0;

function scheduleIdleWork(work: () => void): void {
  try {
    const ric = window.requestIdleCallback;
    if (typeof ric === 'function') {
      ric.call(window, work, { timeout: 2000 });
      return;
    }
  } catch {
    // fall through to setTimeout
  }
  window.setTimeout(work, 0);
}

function pumpBgPreloadQueue(): void {
  if (typeof window === 'undefined') return;
  while (bgPreloadActive < BG_PRELOAD_CONCURRENCY && bgPreloadPending.size > 0) {
    const next = bgPreloadPending.values().next();
    if (next.done) break;
    const map = next.value;
    bgPreloadPending.delete(map.id);
    if (bgPreloadInflight.has(map.id)) continue;
    // Skip maps whose background arrived while queued.
    if (storageManager.lruMediaCache.get(map.id)?.bgUrl) continue;
    bgPreloadInflight.add(map.id);
    bgPreloadActive += 1;
    scheduleIdleWork(() => {
      void (async () => {
        try {
          await unpackBeatmap(map, false, { backgroundOnly: true });
          const cached = storageManager.lruMediaCache.get(map.id);
          const src = cached?.bgUrl || map.bgUrl;
          if (src) {
            // Decode now so the later backdrop swap is a cache hit, not a
            // cold image load.
            try {
              const img = new Image();
              (img as { decoding?: string }).decoding = 'async';
              img.src = src;
              await img.decode().catch(() => undefined);
            } catch {
              // Image decode is best-effort.
            }
          }
        } catch {
          // Preload is best-effort; selection-time unpack will retry.
        } finally {
          bgPreloadActive -= 1;
          bgPreloadInflight.delete(map.id);
          pumpBgPreloadQueue();
        }
      })();
    });
  }
}

/**
 * Queue background-only unzips for the given maps. Safe to call with every
 * import and on Song Select navigation; already-cached and duplicate maps
 * are skipped. Never rejects.
 */
export function preloadBeatmapBackgrounds(maps: Beatmap[] | undefined | null): void {
  if (typeof window === 'undefined' || !Array.isArray(maps) || maps.length === 0) return;
  let queued = false;
  for (const map of maps) {
    if (!map || typeof map.id !== 'string' || !map.id) continue;
    if (!(map as SavedBeatmap).packageId) continue;
    if (bgPreloadInflight.has(map.id) || bgPreloadPending.has(map.id)) continue;
    if (storageManager.lruMediaCache.get(map.id)?.bgUrl) continue;
    bgPreloadPending.set(map.id, map);
    queued = true;
  }
  if (queued) pumpBgPreloadQueue();
}
