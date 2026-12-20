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

import React, { useEffect } from 'react';
import { type GameSettings } from '../../../types';
import { type SavedBeatmap } from '../../../utils/storage/storageManager';
import { storageManager } from '../../../utils/storage/storageManager';
import { AssetLifecycleManager, isBrowserPlayableVideoFilename } from '../../../utils/media/assetLifecycle';
import { GameplayMediaRegistry } from '../../../utils/storage/mediaRegistry';
import { unpackBeatmap } from '../../../utils/beatmaps/unpackHelper';
import { type VideoSyncController } from '../../../utils/media/videoSyncController';

/** What the background-video effect should do for the current state. */
export type BackgroundVideoAction = 'wait' | 'disable' | 'restore' | 'ready';

/**
 * Decides the background-video effect's branch:
 * - `wait`: audio is not loaded yet, do nothing.
 * - `disable`: the user turned background video off; tear the video down.
 * - `ready`: a video URL is already resolved, do nothing.
 * - `restore`: re-unpack the beatmap to bring the video channel back.
 */
export function resolveBackgroundVideoAction(input: {
  isAudioLoaded: boolean;
  backgroundVideoDisabled: boolean;
  videoUrl: string;
}): BackgroundVideoAction {
  if (!input.isAudioLoaded) return 'wait';
  if (input.backgroundVideoDisabled) return 'disable';
  if (input.videoUrl) return 'ready';
  return 'restore';
}

export interface BackgroundVideoOptions {
  beatmap: SavedBeatmap;
  isAudioLoaded: boolean;
  /** Live settings snapshot value for this render. */
  backgroundVideoDisabled: boolean;
  /** Currently resolved background-video URL (empty when none). */
  videoUrl: string;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  syncControllerRef: React.RefObject<VideoSyncController | null>;
  /** Live settings ref, re-checked when the async restore completes. */
  settingsRef: React.RefObject<GameSettings>;
  onVideoErrorChange: (isError: boolean) => void;
  onVideoMissingChange: (isMissing: boolean) => void;
  /** Clears the resolved video URL (no-op upstream when already empty). */
  onClearVideoUrl: () => void;
  /** Stores a restored video URL. */
  onRestoreVideoUrl: (videoUrl: string) => void;
}

/**
 * Background-video lifecycle for a play session: when the user disables
 * background video mid-session the video element, sync controller, and
 * cached blob are torn down; when they re-enable it, the beatmap is
 * re-unpacked (video channel only) and the resolved URL is restored.
 */
export function useBackgroundVideo(options: BackgroundVideoOptions): void {
  const {
    beatmap,
    isAudioLoaded,
    backgroundVideoDisabled,
    videoUrl,
    videoRef,
    syncControllerRef,
    settingsRef,
    onVideoErrorChange,
    onVideoMissingChange,
    onClearVideoUrl,
    onRestoreVideoUrl,
  } = options;

  useEffect(() => {
    const action = resolveBackgroundVideoAction({ isAudioLoaded, backgroundVideoDisabled, videoUrl });
    if (action === 'wait' || action === 'ready') return;
    if (action === 'disable') {
      if (!videoUrl) return;
      try { videoRef.current?.pause(); } catch (e) {}
      syncControllerRef.current?.destroy();
      syncControllerRef.current = null;
      GameplayMediaRegistry.setVideo(null);
      const cached = storageManager.lruMediaCache.get(beatmap.id);
      const stateUrl = videoUrl;
      if (stateUrl && stateUrl !== cached?.videoUrl && stateUrl.startsWith('blob:')) {
        AssetLifecycleManager.releaseSpecific(stateUrl);
      }
      if (cached) {
        // put() revokes the retained cached video blob (replaced by '').
        storageManager.lruMediaCache.put(beatmap.id, {
          audioUrl: cached.audioUrl,
          videoUrl: '',
          bgUrl: cached.bgUrl,
          hitSoundUrls: cached.hitSoundUrls,
        });
      } else if (stateUrl.startsWith('blob:')) {
        AssetLifecycleManager.releaseSpecific(stateUrl);
      }
      beatmap.videoUrl = '';
      onClearVideoUrl();
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        await unpackBeatmap(beatmap, false);
      } catch (mediaErr) {
        console.error('Failed to restore beatmap video after re-enable:', mediaErr);
      }
      if (cancelled || settingsRef.current.backgroundVideoDisabled === true) return;
      const cached = storageManager.lruMediaCache.get(beatmap.id);
      const restoredUrl = cached?.videoUrl || beatmap.videoUrl || '';
      if (!restoredUrl) {
        const declared = beatmap.videoFilename as string | undefined;
        if (declared && isBrowserPlayableVideoFilename(declared)) onVideoMissingChange(true);
        return;
      }
      beatmap.videoUrl = restoredUrl;
      onVideoErrorChange(false);
      onVideoMissingChange(false);
      onRestoreVideoUrl(restoredUrl);
    })();
    return () => {
      cancelled = true;
    };
  }, [backgroundVideoDisabled, isAudioLoaded, videoUrl, beatmap]);
}
