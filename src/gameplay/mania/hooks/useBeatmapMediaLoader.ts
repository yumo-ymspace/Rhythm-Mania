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

import { useEffect } from 'react';
import { previewPlayer } from '../../../audio/previewPlayer';
import { mainAudio } from '../../../audio/AudioEngine';
import { type SavedBeatmap, storageManager } from '../../../utils/storage/storageManager';
import { unpackBeatmap } from '../../../utils/beatmaps/unpackHelper';
import { getSpeedMultiplier } from '../ruleset/index';
import { isBrowserPlayableVideoFilename, getVideoFormatLabel } from '../../../utils/media/assetLifecycle';
import type { Beatmap, GameSettings } from '../../../types';
import type { GameplayRefs } from './useGameplayRefs';

interface UseBeatmapMediaLoaderOptions {
  refs: GameplayRefs;
  beatmap: Beatmap;
  settings: GameSettings;
  setLoadingAudioProgress: (value: number) => void;
  setIsAudioLoaded: (value: boolean) => void;
  setIsPlayingFallback: (value: boolean) => void;
  setIsVideoMissing: (value: boolean) => void;
  setIsVideoError: (value: boolean) => void;
  setVideoFormatWarning: (value: string | null) => void;
  setShowVideoFormatWarning: (value: boolean) => void;
  setMediaUrls: (value: { audioUrl: string; videoUrl: string; bgUrl: string }) => void;
  initializeGameplay: () => void;
}

/** Unpacks the beatmap media, loads the track and hitsounds, then runs the session reset. */
export function useBeatmapMediaLoader({
  refs,
  beatmap,
  settings,
  setLoadingAudioProgress,
  setIsAudioLoaded,
  setIsPlayingFallback,
  setIsVideoMissing,
  setIsVideoError,
  setVideoFormatWarning,
  setShowVideoFormatWarning,
  setMediaUrls,
  initializeGameplay,
}: UseBeatmapMediaLoaderOptions) {
  const {
    syncControllerRef,
    videoRef,
  } = refs;

  // Initialize and load track + background media
  useEffect(() => {
    previewPlayer.stopImmediately();
    let active = true;
    const loadGeneration = mainAudio.beginLoadGeneration();
    setIsAudioLoaded(false);
    setIsVideoError(false);
    setIsVideoMissing(false);
    setVideoFormatWarning(null);
    setShowVideoFormatWarning(true);
    setIsPlayingFallback(false);
    syncControllerRef.current?.destroy();
    syncControllerRef.current = null;

    const loadBgAudio = async () => {
      const mapWithPkg = beatmap as SavedBeatmap;
      const skipVideoOnLoad = settings.backgroundVideoDisabled === true;
      try {
        // Prefer shared unpacker (typed blobs + video fallback + package id cache key).
        // skipVideo avoids inflating video bytes at all when disabled — the
        // render layer would refuse to mount <video> anyway.
        await unpackBeatmap(mapWithPkg, false, { skipVideo: skipVideoOnLoad });
      } catch (mediaErr) {
        console.error('Failed to resolve beatmap media from package:', mediaErr);
      }

      if (!active) return;

      const cached = storageManager.lruMediaCache.get(beatmap.id);
      const resolved = {
        audioUrl: cached?.audioUrl || beatmap.audioUrl || '',
        videoUrl: skipVideoOnLoad ? '' : (cached?.videoUrl || beatmap.videoUrl || ''),
        bgUrl: cached?.bgUrl || beatmap.bgUrl || '',
      };
      beatmap.audioUrl = resolved.audioUrl;
      beatmap.videoUrl = resolved.videoUrl;
      beatmap.bgUrl = resolved.bgUrl;
      setMediaUrls(resolved);

      mainAudio.init();
      mainAudio.setVolumes(settings.musicVolume, settings.hitsoundVolume, settings.masterVolume);
      mainAudio.setOffset(settings.audioOffsetMs);
      mainAudio.compensateOutputLatency = settings.compensateOutputLatency === true;
      // Warm the file-backed SFX (soft-hitwhistle default + fail/miss/
      // restart) alongside the track so gameplay events play instantly.
      mainAudio.preloadSfx();

      const activeRate = getSpeedMultiplier(settings.selectedMods);
      mainAudio.playbackRate = activeRate;

       const success = await mainAudio.loadTrack(resolved.audioUrl || '', (p) => {
         if (active && mainAudio.isLoadGenerationCurrent(loadGeneration)) setLoadingAudioProgress(p);
       }, loadGeneration);
       await mainAudio.loadBeatmapHitsounds(beatmap.hitSoundUrls || {}, loadGeneration);

       if (!active || !mainAudio.isLoadGenerationCurrent(loadGeneration)) return;

       setIsAudioLoaded(true);
      if (!success) {
        setIsPlayingFallback(true);
      }

      const declaredVideo = mapWithPkg.videoFilename as string | undefined;
      if (!skipVideoOnLoad && declaredVideo && !resolved.videoUrl) {
        if (!isBrowserPlayableVideoFilename(declaredVideo)) {
          const fmt = getVideoFormatLabel(declaredVideo);
          setVideoFormatWarning(fmt);
          setShowVideoFormatWarning(true);
        } else {
          setIsVideoMissing(true);
        }
      }

      initializeGameplay();
    };

    loadBgAudio();

    return () => {
      active = false;
      mainAudio.beginLoadGeneration();
      mainAudio.stop();
      if (videoRef.current) {
        try {
          videoRef.current.pause();
        } catch (e) {}
      }
    };
  }, [beatmap]);
}
