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

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CirclePause as PauseCircleIcon,
  CirclePlay as PlayCircleIcon,
  ListMusic as PlaylistIcon,
  Shuffle as ShuffleIcon,
  SkipBack as PrevIcon,
  SkipForward as NextIcon,
} from 'lucide-react';
import { motion } from 'motion/react';
import { LAZER_EASE_OUT_QUINT } from './motion';
import { sanitizeCssUrl } from '../../utils/ui-support/securityLimits';
import type { NowPlayingTrack } from '../../utils/media/nowPlaying';

export interface NowPlayingPanelProps {
  /** Resolved track, or null before anything has played (panel shows blank, controls disabled). */
  track: NowPlayingTrack | null;
  /** Whether the owning player is currently audible. */
  isPlaying: boolean;
  /** Playback position in seconds (display only; ignored while seeking). */
  currentTime: number;
  /** Track length in seconds (0 when unknown — bar renders indeterminate). */
  duration: number;
  /** Shuffle mode for next/previous picks. */
  shuffle: boolean;
  /** False only during gameplay; transport works on every other screen. */
  controlsEnabled: boolean;
  onToggleShuffle: () => void;
  onPrevious: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  /** Committed seek target in seconds (drag end / click / keyboard). */
  onSeek: (seconds: number) => void;
  onClosePlaylistSoon?: () => void;
  /** True from a switch click until the new track is audible: title reads "Loading song...". */
  loading?: boolean;
  /** Hover intent for the App-level hover-to-open (button or panel keeps it alive). */
  onHoverChange?: (hovering: boolean) => void;
}

function progressRatio(currentTime: number, duration: number): number {
  if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.min(1, currentTime / duration));
}

/**
 * Now Playing player bar, mirroring osu!lazer's `NowPlayingOverlay` player
 * section (400x130 art-backed card, title/artist top-right, shuffle left,
 * prev/play/next centre, playlist toggle right, yellow seekable progress
 * along the bottom). The scrolling lazer playlist itself is deferred — the
 * playlist button stays as a disabled coming-soon slot.
 */
export const NowPlayingPanel: React.FC<NowPlayingPanelProps> = ({
  track,
  isPlaying,
  currentTime,
  duration,
  shuffle,
  controlsEnabled,
  onToggleShuffle,
  onPrevious,
  onTogglePlay,
  onNext,
  onSeek,
  onClosePlaylistSoon,
  onHoverChange,
  loading = false,
}) => {
  const barRef = useRef<HTMLDivElement | null>(null);
  const [seekRatio, setSeekRatio] = useState<number | null>(null);
  const [glideRatio, setGlideRatio] = useState<number | null>(null);
  const seekingRef = useRef(false);
  const glideRafRef = useRef(0);
  const displayRef = useRef(0);
  // Committed seek the polled position hasn't caught up to yet: hold the
  // target so the fill doesn't jump back to the stale value mid-flight.
  const commitRef = useRef<{ ratio: number; at: number } | null>(null);

  const cancelGlide = useCallback(() => {
    if (glideRafRef.current) {
      cancelAnimationFrame(glideRafRef.current);
      glideRafRef.current = 0;
    }
  }, []);

  // Resting progress ratio computed directly during render from props + commitRef.
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const polled = safeDuration > 0 ? progressRatio(currentTime, safeDuration) : 0;
  let restingRatio = polled;
  const commit = commitRef.current;
  if (commit) {
    if (performance.now() - commit.at <= 1200 && Math.abs(polled - commit.ratio) >= 0.003) {
      restingRatio = commit.ratio;
    } else {
      commitRef.current = null;
    }
  }
  const shownRatio = glideRatio !== null ? glideRatio : restingRatio;
  displayRef.current = shownRatio;

  // If the track identity changes mid-drag, drop the stale drag/glide position.
  const trackKey = track ? `${track.kind}:${track.src}` : 'none';
  useEffect(() => {
    cancelGlide();
    seekingRef.current = false;
    commitRef.current = null;
    setSeekRatio(null);
    setGlideRatio(null);
  }, [trackKey, cancelGlide]);

  useEffect(() => cancelGlide, [cancelGlide]);

  const ratioToSeconds = useCallback((ratio: number): number => {
    const validDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
    return Math.max(0, Math.min(ratio, 1)) * validDuration;
  }, [duration]);

  const ratioFromPointer = useCallback((clientX: number): number | null => {
    const bar = barRef.current;
    if (!bar) return null;
    const rect = bar.getBoundingClientRect();
    if (rect.width <= 0) return null;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }, []);

  const handleBarPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!controlsEnabled || !track) return;
    const ratio = ratioFromPointer(e.clientX);
    if (ratio === null) return;
    cancelGlide();
    seekingRef.current = true;
    setSeekRatio(ratio);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer capture is best-effort */
    }
    let cur = displayRef.current;
    if (Math.abs(ratio - cur) < 0.001) {
      displayRef.current = ratio;
      setGlideRatio(ratio);
    } else {
      setGlideRatio(cur);
      const stepGlide = () => {
        if (!seekingRef.current) {
          glideRafRef.current = 0;
          return;
        }
        const next = cur + (ratio - cur) * 0.28;
        if (Math.abs(ratio - next) < 0.001) {
          cur = ratio;
          displayRef.current = ratio;
          setGlideRatio(ratio);
          glideRafRef.current = 0;
          return;
        }
        cur = next;
        displayRef.current = next;
        setGlideRatio(next);
        glideRafRef.current = requestAnimationFrame(stepGlide);
      };
      glideRafRef.current = requestAnimationFrame(stepGlide);
    }
  }, [controlsEnabled, track, ratioFromPointer, cancelGlide]);

  const handleBarPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!seekingRef.current) return;
    const ratio = ratioFromPointer(e.clientX);
    if (ratio === null) return;
    // Direct manipulation follows the pointer 1:1; cancel any active click-glide.
    cancelGlide();
    displayRef.current = ratio;
    setSeekRatio(ratio);
    setGlideRatio(ratio);
  }, [ratioFromPointer, cancelGlide]);

  const commitSeek = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!seekingRef.current) return;
    cancelGlide();
    const ratio = ratioFromPointer(e.clientX) ?? seekRatio;
    seekingRef.current = false;
    setSeekRatio(null);
    setGlideRatio(null);
    if (ratio === null || !Number.isFinite(duration) || duration <= 0) return;
    commitRef.current = { ratio, at: performance.now() };
    onSeek(ratioToSeconds(ratio));
  }, [cancelGlide, ratioFromPointer, seekRatio, duration, ratioToSeconds, onSeek]);

  const handleBarKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!controlsEnabled || !track || !Number.isFinite(duration) || duration <= 0) return;
    const step = duration * 0.02;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const base = Number.isFinite(currentTime) ? currentTime : 0;
      onSeek(Math.max(0, Math.min(duration, base + (e.key === 'ArrowRight' ? step : -step))));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onSeek(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onSeek(duration);
    }
  }, [controlsEnabled, track, duration, currentTime, onSeek]);

  const title = loading ? 'Loading song...' : (track?.title || 'Nothing Playing Now!');
  const artist = track?.artist || '';
  const hasDuration = Number.isFinite(duration) && duration > 0;

  return (
    <motion.div
      id="now-playing-panel"
      className={`lazer-now-playing${!track || loading ? ' is-idle' : ''}`}
      role="region"
      aria-label="Now playing"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.12, ease: LAZER_EASE_OUT_QUINT }}
      onMouseEnter={() => onHoverChange?.(true)}
      onMouseLeave={() => onHoverChange?.(false)}
    >
      <div className="lazer-now-playing-art" aria-hidden="true">
        {track?.bgUrl ? (
          <img src={sanitizeCssUrl(track.bgUrl, '') || undefined} alt="" draggable={false} />
        ) : null}
        <div className="lazer-now-playing-art-dim" />
      </div>

      <div className="lazer-now-playing-meta">
        <div className="lazer-now-playing-title" title={title}>{title}</div>
        <div className="lazer-now-playing-artist" title={artist}>{artist}</div>
      </div>

      <div className="lazer-now-playing-controls">
        <button
          type="button"
          className={`lazer-now-playing-btn${shuffle ? ' is-on' : ''}`}
          aria-label="Shuffle"
          aria-pressed={shuffle}
          disabled={!controlsEnabled || !track}
          onClick={onToggleShuffle}
        >
          <ShuffleIcon className="lazer-now-playing-icon" />
        </button>

        <div className="lazer-now-playing-transport">
          <button
            type="button"
            className="lazer-now-playing-btn"
            aria-label="Previous track"
            disabled={!controlsEnabled || !track}
            onClick={onPrevious}
          >
            <PrevIcon className="lazer-now-playing-icon" />
          </button>
          <button
            type="button"
            className="lazer-now-playing-btn is-play"
            aria-label={isPlaying ? 'Pause' : 'Play'}
            disabled={!controlsEnabled || !track}
            onClick={onTogglePlay}
          >
            {isPlaying
              ? <PauseCircleIcon className="lazer-now-playing-icon is-play-icon" />
              : <PlayCircleIcon className="lazer-now-playing-icon is-play-icon" />}
          </button>
          <button
            type="button"
            className="lazer-now-playing-btn"
            aria-label="Next track"
            disabled={!controlsEnabled || !track}
            onClick={onNext}
          >
            <NextIcon className="lazer-now-playing-icon" />
          </button>
        </div>

        <button
          type="button"
          className="lazer-now-playing-btn is-future"
          aria-label="Playlist (coming soon)"
          aria-disabled="true"
          onClick={onClosePlaylistSoon}
        >
          <PlaylistIcon className="lazer-now-playing-icon" />
        </button>
      </div>

      <div
        ref={barRef}
        className="lazer-now-playing-progress"
        role="slider"
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={hasDuration ? Math.round(duration) : 0}
        aria-valuenow={hasDuration ? Math.round(seekRatio !== null ? ratioToSeconds(seekRatio) : currentTime) : 0}
        tabIndex={controlsEnabled && track && hasDuration ? 0 : -1}
        onPointerDown={handleBarPointerDown}
        onPointerMove={handleBarPointerMove}
        onPointerUp={commitSeek}
        onPointerCancel={() => {
          cancelGlide();
          seekingRef.current = false;
          setSeekRatio(null);
          setGlideRatio(null);
        }}
        onKeyDown={handleBarKeyDown}
      >
        <div className="lazer-now-playing-progress-track">
          <div
            className="lazer-now-playing-progress-fill"
            style={{ transform: `scaleX(${shownRatio})` }}
          />
        </div>
      </div>
    </motion.div>
  );
};
