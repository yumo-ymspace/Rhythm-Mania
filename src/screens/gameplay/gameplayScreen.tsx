/*
 * RhythmMania - High-Performance Rhythm Game Platform
 * Copyright (C) 2026 Yumo (yumo-ymspace). All rights reserved.
 *
 * This source code is licensed under the PolyForm Perimeter License 1.0.1.
 * You may modify and use this file for non-competing purposes, provided 
 * that open and explicit attribution is maintained.
 *
 * For the full license terms, see the LICENSE file in the root directory
 * from: https://github.com/yumo-ymspace/RhythmMania
 */

import React, { useEffect, useRef, useState } from 'react';
import PauseAndFailOverlay from './overlays/pauseAndFailOverlay';
import { PipelineDiagnostics, RendererErrorNotice, VideoFormatNotice } from './overlays/gameplayNotices';
import { SkipIntroButton } from './overlays/skipIntroButton';
import { UnpauseCountdown } from './overlays/unpauseCountdown';
import { PrePlayOverlay } from './overlays/prePlayOverlay';
import { ReplayScrubber } from './overlays/replayScrubber';
import ManiaHud, { hasSpriteDigits, SpriteDigits } from './hud/maniaHud';
import { resolveOskSkin, type ResolvedOskSkin } from '../../playfield/skins/oskSkin';
import { lazerJudgementState } from '../../playfield/hudMedia/oskHudMedia';
import { isOskSkinId, oskSkinStorageId } from '../../utils/skinImport';
import { mainAudio } from '../../audio/AudioEngine';
import { type Beatmap, type GameSettings, type JudgementType, type PenarBreakdown, type ScoreState, type ReplayFrame, type PlayHistoryRecord } from '../../types';
import { computeTargetVideoTimeSec } from '../../utils/videoSyncController';
import { executeTeardown } from '../../utils/gameplayTeardown';
import { getDifficultyMultiplier, getJudgementWindows, requireJudgementWindow, getSpeedMultiplier, isClassicMod, isConstantSpeedMod, isNoReleaseMod, LAZER_HOLD_RULES_VERSION } from '../../ruleset/mania';
import { HOLD_TICK_RULES_VERSION, holdTickIntervalMs } from '../../utils/holdTickRules';
import { normalizeReplayFrames } from '../../utils/replayCursor';
import { resolveFrameStepTargetMs } from '../../utils/replayPlayback';
import { appendProgressionSample, truncateProgressionSamples } from '../../utils/scoreProgression';
import { FullscreenManager } from '../../utils/fullscreenManager';
import { GameplayMediaRegistry } from '../../utils/mediaRegistry';
import { getMimeTypeFromFilename } from '../../utils/assetLifecycle';
import { storageManager } from '../../utils/storageManager';
import type { SavedBeatmap } from '../../utils/storageManager';
import { sanitizeCssUrl } from '../../utils/securityLimits';
import { computeLivePenar } from '../../utils/penar';

// HIGH PERFORMANCE INTEGRATED RENDERER IMPORTS
import { resolveJudgementComboFontFamily, resolvePlayfieldStyle } from '../../playfield/skins/skinTheme';
import { generateBarLines, type BarLine } from '../../playfield/frame/barLines';

import { createScrollModel } from '../../playfield/frame/scrollVelocity';
import { resolvePlayfieldWidthPercent } from '../../playfield/skins/playfieldWidth';
import { computeSongDensityBins } from './hud/songDensity';

import {
  INTRO_SKIP_LEAD_IN_MS,
  INTRO_SKIP_THRESHOLD_MS,
  canPerformSkip,
  computeSkipTargetMs,
  isIntroSkippable,
} from '../../utils/introSkip';
import { preparePlayableBeatmap, resolvePlaySessionSettings } from '../../utils/playSession';
import { usePlayfieldRenderer } from './hooks/usePlayfieldRenderer';
import { useBackgroundVideo } from './hooks/useBackgroundVideo';
import { useGameplayRefs } from './hooks/useGameplayRefs';
import { useKeyCounterUi } from './hooks/useKeyCounterUi';
import { useGameplayFrameLoop } from './hooks/useGameplayFrameLoop';
import { useLiveJudgement } from './hooks/useLiveJudgement';
import { useGameplayInput } from './hooks/useGameplayInput';
import { useReplaySimulation } from './hooks/useReplaySimulation';
import { useBeatmapMediaLoader } from './hooks/useBeatmapMediaLoader';
import { useGameplayInit } from './hooks/useGameplayInit';


interface GameplayScreenProps {
  beatmap: Beatmap;
  settings: GameSettings;
  updateSettings?: (s: Partial<GameSettings>) => void;
  onFinish: (score: ScoreState, replay?: ReplayFrame[], hitErrors?: number[]) => void;
  onBack: () => void;
  onExitToSelect?: () => void;
  replayRecord?: PlayHistoryRecord | null;
}

// Vertical hit-error meters are owned by the ManiaHud overlay module
// (drawVerticalHitErrorMeter). The playfield canvas never draws HUD meters.

export default function GameplayScreen({
  beatmap: originalBeatmap,
  settings: propSettings,
  updateSettings,
  onFinish,
  onBack,
  onExitToSelect,
  replayRecord = null
}: GameplayScreenProps) {
  const beatmap = React.useMemo(
    () => preparePlayableBeatmap(originalBeatmap),
    [originalBeatmap],
  );

  // Override settings if we're watching a replay
  const settings = React.useMemo(
    () => resolvePlaySessionSettings(propSettings, replayRecord),
    [propSettings, replayRecord],
  );

  const gameplayRefs = useGameplayRefs({ beatmap, settings, onBack, onExitToSelect, onFinish });
  const {
    settingsRef,
    onBackRef,
    onExitToSelectRef,
    onFinishRef,
    scrollModelRef,
    canvasRef,
    leftHitErrorCanvasRef,
    rightHitErrorCanvasRef,
    containerRef,
    videoRef,
    syncControllerRef,
    replayFramesRef,
    lastProcessedReplayTimeRef,
    animationFrameRef,
    isPrePlayRef,
    lockedScrollSpeedRef,
    isFocusModeRef,
    isPlayingRef,
    audioStartPendingRef,
    audioTimeRef,
    smoothOffsetRef,
    lastSongTimeRef,
    lastFrameWallRef,
    adaptiveDprRef,
    frameEmaRef,
    lastAdaptiveCheckRef,
    songTimeJumpRef,
    missCursorRef,
    simClockRef,
    autoplayCursorRef,
    columnCursorRef,
    notesRef,
    scoreStateRef,
    hitErrorSamplesRef,
    unstableRateAccumulatorRef,
    penarDifficultyRef,
    timedPenarRef,
    oskSkinRef,
    failSoundPlayedRef,
    missChainActiveRef,
    keysPressedRef,
    lanePressCountRef,
    activeColumnsRef,
    progressBarRef,
    trianglesProgressRef,
    isScrubbingRef,
    lastVideoSeekTimeRef,
    wasPlayingRef,
    timeLabelRef,
    timeLeftLabelRef,
    breakLabelRef,
    finishTimeoutRef,
    uiJudgementTimeoutRef,
    unpauseTimeoutRef,
    scrollTimeoutRef,
    isMountedRef,
    isPausedRef,
    unpauseCountdownRef,
    showSettingsModalRef,
    showInfoModalRef,
    hasSkippedIntroRef,
    skipVisibleRef,
    laneGlowRef,
    currentJudgementRef,
    hitErrorTicksRef,
    autoplayHoldCountRef,
    autoplayTapReleaseRef,
    lastAutoplayTimeRef,
  } = gameplayRefs;
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  useEffect(() => {
    onFinishRef.current = onFinish;
  }, [onFinish]);
  useEffect(() => {
    onBackRef.current = onBack;
    onExitToSelectRef.current = onExitToSelect;
  }, [onBack, onExitToSelect]);

  useEffect(() => {
    const applyBeatmapScrollVelocity = settings.applyBeatmapScrollVelocity !== false && !isConstantSpeedMod(settings.selectedMods);
    // lazer's most-common beat length tails at the last object (end time for
    // holds), so the scroll model needs it too.
    let lastObjectTimeMs: number | undefined;
    const notes = beatmap.notes;
    if (notes && notes.length > 0) {
      let max = 0;
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (!n) continue;
        const t = n.endTime !== undefined && n.endTime > n.time ? n.endTime : n.time;
        if (t > max) max = t;
      }
      lastObjectTimeMs = max;
    }
    scrollModelRef.current = createScrollModel(beatmap, applyBeatmapScrollVelocity, lastObjectTimeMs);
  }, [beatmap, settings.applyBeatmapScrollVelocity, settings.selectedMods]);

  // Find earliest note time in the beatmap
  const firstNoteTime = React.useMemo(() => {
    const notes = beatmap.notes || [];
    if (notes.length === 0) return 0;
    return Math.min(...notes.map(n => n.time));
  }, [beatmap]);

  const startDelayMs = React.useMemo(() => {
    return Math.max(0, 2000 - firstNoteTime);
  }, [firstNoteTime]);

  const introSkippable = React.useMemo(() => isIntroSkippable(firstNoteTime, INTRO_SKIP_THRESHOLD_MS), [firstNoteTime]);
  const skipTargetMs = React.useMemo(() => computeSkipTargetMs(firstNoteTime, INTRO_SKIP_LEAD_IN_MS), [firstNoteTime]);

  // TASK-V-052: Rate-invariant map-time 64-bin density histogram computed once per beatmap identity
  const densityBins = React.useMemo(() => {
    return computeSongDensityBins(beatmap.notes, (beatmap.duration || 0) * 1000);
  }, [beatmap.id, beatmap.notes, beatmap.duration]);

  // Visual-only osu!lazer-style measure guide lines, generated once per beatmap.
  const barLineSource: BarLine[] = React.useMemo(() => {
    return generateBarLines(beatmap.timingPoints, (beatmap.duration || 0) * 1000);
  }, [beatmap.id, beatmap.timingPoints, beatmap.duration]);

  const replayData = React.useMemo(
    () => normalizeReplayFrames(replayRecord?.replayFrames, beatmap.keyCount),
    [replayRecord?.replayFrames, beatmap.keyCount]
  );
  const holdRulesVersion = replayRecord?.holdRulesVersion ?? LAZER_HOLD_RULES_VERSION;
  const activeHoldTickIntervalMs = holdRulesVersion === HOLD_TICK_RULES_VERSION
    ? replayRecord?.holdTickIntervalMs ?? holdTickIntervalMs
    : undefined;

  // Callback ref to register HTMLVideoElement in non-serializable global registry correctly on mount/unmount
  const setVideoRef = React.useCallback((node: HTMLVideoElement | null) => {
    const previousNode = videoRef.current;
    if (previousNode && previousNode !== node) {
      try { previousNode.pause(); } catch (_e) {}
      syncControllerRef.current?.destroy();
      syncControllerRef.current = null;
      GameplayMediaRegistry.setVideo(null);
    }

    videoRef.current = node;
    GameplayMediaRegistry.setVideo(node);
    if (node) {
      try {
        node.muted = true;
        node.playsInline = true;
        node.preload = 'auto';
        if (node.readyState < 1) {
          node.load();
        }
      } catch (err) {
        console.warn('Error inside video registration player:', err);
      }
    }
  }, []);

  const performExit = (destination?: () => void) => {
    try {
      const nav = navigator as Navigator & { keyboard?: { unlock?: () => void } };
      nav.keyboard?.unlock?.();
    } catch { /* ignore */ }
    if (finishTimeoutRef.current) {
      clearTimeout(finishTimeoutRef.current);
      finishTimeoutRef.current = null;
    }
    executeTeardown(
      mainAudio,
      animationFrameRef.current,
      null,
      null,
      null,
      {
        timers: [
          finishTimeoutRef.current,
          uiJudgementTimeoutRef.current,
          scrollTimeoutRef.current,
        ].filter((timer): timer is ReturnType<typeof setTimeout> => timer !== null),
        video: videoRef.current,
        videoSync: syncControllerRef.current,
      }
    );
    if (videoRef.current) {
      try { videoRef.current.pause(); } catch (e) {}
    }
    
    // If they failed or are at 0 HP, submit as finished fail record so they see performance telemetry and replay
    if (!destination && scoreStateRef.current.failed) {
      if (isMountedRef.current) {
        // Failed runs never reach the full chart, so evaluate PENAR with the
        // progressive difficulty at the fail point like lazer live PP.
        scoreStateRef.current.penar = computeLivePenar({
          timedAttributes: timedPenarRef.current,
          progressTime: audioTimeRef.current,
          fallbackStarRating: penarDifficultyRef.current ? penarDifficultyRef.current.starRating : null,
          perfectCount: scoreStateRef.current.perfectCount,
          greatCount: scoreStateRef.current.greatCount,
          goodCount: scoreStateRef.current.goodCount,
          okCount: scoreStateRef.current.okCount,
          mehCount: scoreStateRef.current.mehCount,
          missCount: scoreStateRef.current.missCount,
          maxCombo: scoreStateRef.current.maxCombo,
          mods: settings.selectedMods,
        });
        scoreStateRef.current.progressionSamples = appendProgressionSample(scoreStateRef.current.progressionSamples ?? [], { timeMs: Math.max(0, audioTimeRef.current), score: scoreStateRef.current.score, combo: scoreStateRef.current.combo, accuracy: scoreStateRef.current.accuracy }, true);
            onFinishRef.current(scoreStateRef.current, replayFramesRef.current, hitErrorSamplesRef.current);
      }
    } else {
      if (destination) destination(); else onBack();
    }
  };
  // Live Quit/Retry exit: zero-arg so the PauseAndFailOverlay click event is ignored, exactly as before.
  const handleExit = () => {
    performExit();
  };
  const handleExitToSongSelect = () => {
    performExit(() => {
      const exitToSelect = onExitToSelectRef.current;
      if (exitToSelect) exitToSelect();
      else onBackRef.current();
    });
  };
  const [isFocusMode, setIsFocusMode] = useState<boolean>(false);

  useEffect(() => {
    isFocusModeRef.current = isFocusMode;
  }, [isFocusMode]);

  // Synchronize dynamic focus view modes with the programmatic Fullscreen API
  useEffect(() => {
    const handleFullscreenChange = () => {
        const active = FullscreenManager.isFullscreenActive();
      if (!active) {
        setIsFocusMode((prevActive) => {
          if (prevActive) {
            // Leaving fullscreen before the player starts must not create a
            // pause state underneath the pre-play screen or during unpause countdown.
            if (isPrePlayRef.current || unpauseCountdownRef.current > 0) return false;
            // Trigger pause because user exited native fullscreen externally
            setIsPaused(true);
            isPlayingRef.current = false;
            mainAudio.pause();
            if (videoRef.current) {
              try { videoRef.current.pause(); } catch (e) {}
            }
          }
          return false;
        });
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('mozfullscreenchange', handleFullscreenChange);
    document.addEventListener('MSFullscreenChange', handleFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('mozfullscreenchange', handleFullscreenChange);
      document.removeEventListener('MSFullscreenChange', handleFullscreenChange);
    };
  }, []);

  const handleToggleFocus = async () => {
    const container = document.getElementById('gameplay-container');
    if (!container) return;

    if (!isFocusMode) {
      const entered = await FullscreenManager.enterFocusMode(container);
      setIsFocusMode(entered);
    } else {
      setIsFocusMode(false);
      await FullscreenManager.exitFocusMode();
    }
  };
  useEffect(() => {
    adaptiveDprRef.current = null;
    frameEmaRef.current = 0;
    lastAdaptiveCheckRef.current = 0;
  }, [settings.renderPixelRatio]);
  const readGameplayTime = () => {
    const currentTime = mainAudio.getCurrentTimeMs();
    if (Number.isFinite(currentTime)) audioTimeRef.current = currentTime;
    return audioTimeRef.current;
  };

  const recordHitErrorSample = (error: number) => {
    if (typeof error !== 'number' || !Number.isFinite(error)) return;
    hitErrorSamplesRef.current.push(error);
    unstableRateAccumulatorRef.current.add(error);
    scoreStateRef.current.unstableRate = unstableRateAccumulatorRef.current.unstableRate;
    scoreStateRef.current.hitErrorSampleCount = hitErrorSamplesRef.current.length;
  };

  const [uiScore, setUiScore] = useState<number>(0);
  const [uiCombo, setUiCombo] = useState<number>(0);
  const [uiHp, setUiHp] = useState<number>(100);
  const [uiAccuracy, setUiAccuracy] = useState<number>(100);
  const [uiPenar, setUiPenar] = useState<PenarBreakdown | null>(null);
  const [uiJudgement, setUiJudgement] = useState<{ text: string; color: string; time: number; judgementType?: JudgementType } | null>(null);
  // Imported .osk skin for this session (null = procedural skins).
  const [oskSkin, setOskSkin] = useState<ResolvedOskSkin | null>(null);
  oskSkinRef.current = oskSkin;
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [unpauseCountdown, setUnpauseCountdown] = useState<number>(0);
  const [retryCount, setRetryCount] = useState<number>(0);
  const [failed, setIsFailed] = useState<boolean>(false);

  const {
    updateKeyCounterUi,
    flushKeyCounterUi,
    resetKeyCounterUi,
    keyBoxActiveRef,
    flushKeyBoxesFastRef,
  } = useKeyCounterUi({ keyCount: beatmap.keyCount, keysPressedRef });
  const isReplayMode = !!replayRecord;
  const isAutoplay = !isReplayMode && ((settings.selectedMods || []).includes('AT') || (settings.selectedMods || []).includes('CN'));
  const isCinema = !isReplayMode && (settings.selectedMods || []).includes('CN');
  // AT-only keypress visuals: CN cinema hides the playfield chassis, so it
  // keeps the legacy autoplay path (judgement only, no lane/key-box presses).
  const showAutoplayKeys = isAutoplay && !isCinema;
  // Tap press hold time: how long a tap head keeps the lane + key box lit.
  // Long enough to survive one fast-HUD flush so the flash is always visible,
  // short enough that streams don't look stuck.
  const AUTOPLAY_TAP_VISUAL_MS = 90;

  /** Map-failed sting, played once per run (never in replays/autoplay). */
  const playFailSoundOnce = () => {
    if (isReplayMode || isAutoplay) return;
    if (failSoundPlayedRef.current) return;
    failSoundPlayedRef.current = true;
    mainAudio.playFailSound();
  };

  /**
   * Miss-chain tick: plays miss-sound.mp3 only for the first miss of any
   * consecutive miss chain. Any on-time hit re-arms it. Never in
   * replays/autoplay (those misses aren't the player's).
   */
  const handleJudgementSfx = (judgType: string) => {
    if (isReplayMode || isAutoplay) return;
    if (judgType === 'miss') {
      if (!missChainActiveRef.current) {
        missChainActiveRef.current = true;
        mainAudio.playMissSound();
      }
    } else {
      missChainActiveRef.current = false;
    }
  };
  const isNoRelease = isNoReleaseMod(settings.selectedMods);
  const [hasSkippedIntro, setHasSkippedIntro] = useState<boolean>(false);
  const [isSkipVisible, setIsSkipVisible] = useState<boolean>(false);

  useEffect(() => { isPausedRef.current = isPaused; }, [isPaused]);
  useEffect(() => { unpauseCountdownRef.current = unpauseCountdown; }, [unpauseCountdown]);
  useEffect(() => { hasSkippedIntroRef.current = hasSkippedIntro; }, [hasSkippedIntro]);
  useEffect(() => { skipVisibleRef.current = isSkipVisible; }, [isSkipVisible]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (unpauseTimeoutRef.current) {
        clearTimeout(unpauseTimeoutRef.current);
        unpauseTimeoutRef.current = null;
      }
      executeTeardown(mainAudio, animationFrameRef.current, null, null, null, {
        timers: [
          finishTimeoutRef.current,
          uiJudgementTimeoutRef.current,
          scrollTimeoutRef.current,
        ].filter((timer): timer is ReturnType<typeof setTimeout> => timer !== null),
        video: videoRef.current,
        videoSync: syncControllerRef.current,
      });
    };
  }, []);
  
  const [loadingAudioProgress, setLoadingAudioProgress] = useState<number>(0);
  const [isAudioLoaded, setIsAudioLoaded] = useState<boolean>(false);
  // Hard renderer failure (WebGL2 unavailable). Surfaced as an overlay
  // instead of a blank playfield.
  const [rendererError, setRendererError] = useState<string | null>(null);

  // Custom pre-play stage states
  const [isPrePlay, setIsPrePlay] = useState<boolean>(true);
  const [showSettingsModal, setShowSettingsModal] = useState<boolean>(false);
  const [showInfoModal, setShowInfoModal] = useState<boolean>(false);
  useEffect(() => {
    isPrePlayRef.current = isPrePlay;
    if (isPrePlay) {
      lockedScrollSpeedRef.current = settings.scrollSpeed;
    }
  }, [isPrePlay, settings.scrollSpeed]);
  useEffect(() => { showSettingsModalRef.current = showSettingsModal; }, [showSettingsModal]);
  useEffect(() => { showInfoModalRef.current = showInfoModal; }, [showInfoModal]);

  // PIPELINE DIAGNOSTICS & DECODING FALLBACK STATES
  const [isPlayingFallback, setIsPlayingFallback] = useState<boolean>(false);
  const [isVideoMissing, setIsVideoMissing] = useState<boolean>(false);
  const [isVideoError, setIsVideoError] = useState<boolean>(false);
  /** Soft notice for AVI/MKV/etc — not a hard error; static bg is used. */
  const [videoFormatWarning, setVideoFormatWarning] = useState<string | null>(null);
  const [showVideoFormatWarning, setShowVideoFormatWarning] = useState(true);
  // Resolved media URLs must live in React state — mutating beatmap.videoUrl does not re-render <video>
  const [mediaUrls, setMediaUrls] = useState({
    audioUrl: originalBeatmap.audioUrl || '',
    videoUrl: originalBeatmap.videoUrl || '',
    bgUrl: originalBeatmap.bgUrl || '',
  });

  // Playfield Renderer References
  const activeRendererRef = usePlayfieldRenderer({
    canvasRef,
    containerRef,
    settings,
    keyCount: beatmap.keyCount,
    isAudioLoaded,
    onRendererError: setRendererError,
  });

  // Load the imported .osk skin (if selected) for the frame + HUD.
  useEffect(() => {
    let cancelled = false;
    if (!isOskSkinId(settings.skinId)) {
      setOskSkin(null);
      return;
    }
    void (async () => {
      const stored = await storageManager.getSkin(oskSkinStorageId(settings.skinId!));
      if (cancelled) return;
      if (!stored) {
        setOskSkin(null);
        return;
      }
      const resolved = await resolveOskSkin(stored, beatmap.keyCount);
      if (!cancelled) setOskSkin(resolved);
    })();
    return () => {
      cancelled = true;
    };
  }, [settings.skinId, beatmap.keyCount]);

  // Lazer Mania EZ/HR scale hit-window difficulty rather than changing OD; DT/HT/NC/DC scale song-time hit-windows with clock rate.
  // Classic mod restores stable-style hit windows but keeps lazer speed compensation (totalMultiplier = speed / difficulty).
  const isClassic = isClassicMod(settings.selectedMods);
  const windowDifficultyMultiplier = getDifficultyMultiplier(settings.selectedMods);
  const windowSpeedMultiplier = getSpeedMultiplier(settings.selectedMods);
  const judgementWindows = getJudgementWindows(
    Number.isFinite(beatmap.overallDifficulty) ? beatmap.overallDifficulty : 8,
    windowDifficultyMultiplier,
    windowSpeedMultiplier,
    isClassic,
  );
  const perfectJudg = requireJudgementWindow(judgementWindows, 'perfect');
  const mehJudg = requireJudgementWindow(judgementWindows, 'meh');
  const missJudg = requireJudgementWindow(judgementWindows, 'miss');
  // O(1) judgement lookup for the input/tail paths (avoids .find per hit).
  const judgementByType = React.useMemo(() => {
    const map = new Map<string, (typeof judgementWindows)[number]>();
    for (const w of judgementWindows) {
      if (!map.has(w.type)) map.set(w.type, w);
    }
    return map;
  }, [judgementWindows]);
  const judgementByTypeRef = useRef(judgementByType);
  judgementByTypeRef.current = judgementByType;

  const initializeGameplay = useGameplayInit({
    refs: gameplayRefs,
    beatmap,
    settings,
    startDelayMs,
    replayData,
    holdRulesVersion,
    activeHoldTickIntervalMs,
    setUiScore,
    setUiCombo,
    setUiHp,
    setUiAccuracy,
    setUiPenar,
    setUiJudgement,
    setIsPaused,
    setIsFailed,
    resetKeyCounterUi,
    isAutoplay,
    setHasSkippedIntro,
    setIsSkipVisible,
    mehJudg,
  });

  useBeatmapMediaLoader({
    refs: gameplayRefs,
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
  });

  // Apply Disable-background-video flips immediately, mid-song. Disabling
  // tears down and releases the video blob; re-enabling re-unpacks just the
  // missing video channel (audio/bg/hitsounds are reused from cache).
  useBackgroundVideo({
    beatmap,
    isAudioLoaded,
    backgroundVideoDisabled: settings.backgroundVideoDisabled === true,
    videoUrl: mediaUrls.videoUrl,
    videoRef,
    syncControllerRef,
    settingsRef,
    onVideoErrorChange: setIsVideoError,
    onVideoMissingChange: setIsVideoMissing,
    onClearVideoUrl: () => setMediaUrls((prev) => (prev.videoUrl ? { ...prev, videoUrl: '' } : prev)),
    onRestoreVideoUrl: (videoUrl) => setMediaUrls((prev) => ({ ...prev, videoUrl })),
  });

  // Handle immediate sync of volume and offset values
  useEffect(() => {
    if (isAudioLoaded) {
      mainAudio.setVolumes(settings.musicVolume, settings.hitsoundVolume, settings.masterVolume);
      mainAudio.setOffset(settings.audioOffsetMs);
      mainAudio.compensateOutputLatency = settings.compensateOutputLatency === true;
    }
  }, [isAudioLoaded, settings.musicVolume, settings.hitsoundVolume, settings.masterVolume, settings.audioOffsetMs, settings.compensateOutputLatency]);

  const snapVideoToAudio = (audioTimeMs?: number, playIfReady: boolean = true) => {
    const video = videoRef.current;
    if (!video) return;
    const tMs = audioTimeMs ?? audioTimeRef.current;
    const target = computeTargetVideoTimeSec(
      tMs,
      beatmap.videoStartTime || 0,
      settingsRef.current.backgroundVideoOffsetMs || 0
    );
    try {
      video.playbackRate = mainAudio.playbackRate;
      if (target < 0) {
        if (video.currentTime > 0.001) video.currentTime = 0;
        if (!video.paused) video.pause();
        return;
      }
      if (Math.abs(video.currentTime - target) > 0.012) {
        video.currentTime = target;
      }
      if (playIfReady && video.paused) {
        video.play().catch(() => {});
      }
      syncControllerRef.current?.snapToAudio(playIfReady);
    } catch (_e) {}
  };

  const performIntroSkip = React.useCallback(() => {
    if (isPrePlayRef.current) return false;
    if (hasSkippedIntroRef.current) return false;
    if (!introSkippable) return false;
    if (isPausedRef.current) return false;
    if (scoreStateRef.current.failed) return false;
    const currentTime = audioTimeRef.current;
    if (!canPerformSkip(currentTime, firstNoteTime, false, INTRO_SKIP_THRESHOLD_MS)) return false;

    hasSkippedIntroRef.current = true;
    skipVisibleRef.current = false;
    setHasSkippedIntro(true);
    setIsSkipVisible(false);

    const targetMs = skipTargetMs;
    mainAudio.seekGameplayTimeMs(targetMs);
    audioTimeRef.current = targetMs;
    lastSongTimeRef.current = targetMs;
    songTimeJumpRef.current = true;
    smoothOffsetRef.current = settingsRef.current.audioOffsetMs;
    laneGlowRef.current.fill(0);
    hitErrorTicksRef.current = [];
    currentJudgementRef.current = null;

    const needsPlay = !isPlayingRef.current && !audioStartPendingRef.current;
    if (needsPlay) {
      audioStartPendingRef.current = true;
      void mainAudio.playAsync(beatmap.bpm, settingsRef.current.audioOffsetMs).then(() => {
        audioStartPendingRef.current = false;
        isPlayingRef.current = true;
        const now = mainAudio.getCurrentTimeMs();
        audioTimeRef.current = now;
        lastSongTimeRef.current = now;
        songTimeJumpRef.current = true;
        snapVideoToAudio(now, true);
      }).catch(() => {
        audioStartPendingRef.current = false;
      });
    } else {
      snapVideoToAudio(targetMs, true);
    }

    if (!isReplayMode && !isAutoplay) {
      const expectedGapMs = targetMs - currentTime;
      if (expectedGapMs > 60000) {
        const anchorCount = Math.ceil(expectedGapMs / 60000);
        for (let anchor = 1; anchor < anchorCount; anchor++) {
          const anchorTime = currentTime + (expectedGapMs * anchor) / anchorCount;
          const safeTime = Math.min(targetMs - 1, Math.max(0, Math.round(anchorTime)));
          const lastAnchor = replayFramesRef.current[replayFramesRef.current.length - 1];
          const keysAnchor = lastAnchor ? [...lastAnchor.keysPressed] : new Array(beatmap.keyCount).fill(false);
          replayFramesRef.current.push({ timeMs: safeTime, keysPressed: keysAnchor });
        }
      }
      const last = replayFramesRef.current[replayFramesRef.current.length - 1];
      const keys = last ? [...last.keysPressed] : new Array(beatmap.keyCount).fill(false);
      replayFramesRef.current.push({ timeMs: targetMs, keysPressed: keys });
    }

    return true;
  }, [beatmap.bpm, beatmap.keyCount, firstNoteTime, introSkippable, isAutoplay, isReplayMode, skipTargetMs]);

  useEffect(() => {
    if (unpauseCountdown > 0) {
      const timer = setTimeout(() => {
        unpauseTimeoutRef.current = null;
        if (unpauseCountdown === 1) {
          setUnpauseCountdown(0);
          setIsPaused(false);
          isPausedRef.current = false;
          isPlayingRef.current = true;
          void mainAudio.playAsync(beatmap.bpm, settings.audioOffsetMs).then(() => {
            const now = mainAudio.getCurrentTimeMs();
            audioTimeRef.current = now;
            lastSongTimeRef.current = now;
            songTimeJumpRef.current = true;
            snapVideoToAudio(now, true);
          });
        } else {
          setUnpauseCountdown(unpauseCountdown - 1);
        }
      }, 1000);
      unpauseTimeoutRef.current = timer;
      return () => clearTimeout(timer);
    }
  }, [unpauseCountdown, beatmap.bpm, settings.audioOffsetMs]);

  useGameplayInput({
    refs: gameplayRefs,
    onBack,
    beatmap,
    introSkippable,
    replayData,
    holdRulesVersion,
    handleExitToSongSelect,
    readGameplayTime,
    updateKeyCounterUi,
    keyBoxActiveRef,
    isReplayMode,
    isAutoplay,
    isAudioLoaded,
    missJudg,
    performIntroSkip,
    triggerHitEvent: (...args) => triggerHitEvent(...args),
    triggerReleaseEvent: (...args) => triggerReleaseEvent(...args),
    applyJudgement: (...args) => applyJudgement(...args),
    togglePause: (...args) => togglePause(...args),
    restartMap: (...args) => restartMap(...args),
  });

  const { triggerHitEvent, triggerReleaseEvent, applyJudgement } = useLiveJudgement({
    refs: gameplayRefs,
    beatmap,
    settings,
    holdRulesVersion,
    readGameplayTime,
    recordHitErrorSample,
    setIsFailed,
    isReplayMode,
    playFailSoundOnce,
    handleJudgementSfx,
    judgementWindows,
    perfectJudg,
    missJudg,
    judgementByType,
  });

  useGameplayFrameLoop({
    refs: gameplayRefs,
    beatmap,
    settings,
    firstNoteTime,
    introSkippable,
    barLineSource,
    replayData,
    holdRulesVersion,
    activeHoldTickIntervalMs,
    recordHitErrorSample,
    setUiScore,
    setUiCombo,
    setUiHp,
    setUiAccuracy,
    setUiPenar,
    setUiJudgement,
    isPaused,
    unpauseCountdown,
    flushKeyCounterUi,
    updateKeyCounterUi,
    flushKeyBoxesFastRef,
    isReplayMode,
    isAutoplay,
    showAutoplayKeys,
    AUTOPLAY_TAP_VISUAL_MS,
    isNoRelease,
    setIsSkipVisible,
    isPrePlay,
    activeRendererRef,
    judgementWindows,
    perfectJudg,
    missJudg,
    judgementByTypeRef,
    applyJudgement,
    triggerHitEvent,
    triggerReleaseEvent,
  });

  // Pause / Resume Handlers
  const pauseGameplay = () => {
    if (unpauseCountdownRef.current > 0 || scoreStateRef.current.failed) return;
    setUnpauseCountdown(0);
    if (isPausedRef.current) return;
    setIsPaused(true);
    isPausedRef.current = true;
    isPlayingRef.current = false;
    mainAudio.pause();
    if (videoRef.current) {
      try { videoRef.current.pause(); } catch (e) {}
    }
    // Drop in-flight hold grace and input edges so resume does not auto-fail LNs
    notesRef.current.forEach((n) => {
      if (n.releaseGraceUntil !== undefined) n.releaseGraceUntil = undefined;
    });
    lanePressCountRef.current.fill(0);
    keysPressedRef.current.fill(false);
    activeColumnsRef.current.fill(false);
  };

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        pauseGameplay();
      }
    };
    const handleBlur = () => {
      pauseGameplay();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('blur', handleBlur);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('blur', handleBlur);
    };
  }, [isPaused]);

  const togglePause = () => {
    if (unpauseCountdownRef.current > 0 || scoreStateRef.current.failed) return;

    if (isPausedRef.current) {
      if (isReplayMode || isAutoplay) {
        setIsPaused(false);
        isPausedRef.current = false;
        isPlayingRef.current = true;
        void mainAudio.playAsync(beatmap.bpm, settingsRef.current.audioOffsetMs).then(() => {
          const now = mainAudio.getCurrentTimeMs();
          audioTimeRef.current = now;
          lastSongTimeRef.current = now;
          songTimeJumpRef.current = true;
          snapVideoToAudio(now, true);
        });
      } else {
        setUnpauseCountdown(3);
      }
    } else {
      setIsPaused(true);
      isPausedRef.current = true;
      isPlayingRef.current = false;
      mainAudio.pause();
      if (videoRef.current) {
        try { videoRef.current.pause(); } catch (e) {}
      }
      notesRef.current.forEach((n) => {
        if (n.releaseGraceUntil !== undefined) n.releaseGraceUntil = undefined;
      });
      lanePressCountRef.current.fill(0);
      keysPressedRef.current.fill(false);
      activeColumnsRef.current.fill(false);
    }
  };

  const { simulateGameToTime, simulateAutoplayToTime } = useReplaySimulation({
    refs: gameplayRefs,
    beatmap,
    settings,
    replayData,
    holdRulesVersion,
    activeHoldTickIntervalMs,
    recordHitErrorSample,
    setUiScore,
    setUiCombo,
    setUiHp,
    setUiAccuracy,
    setUiPenar,
    setIsPaused,
    resetKeyCounterUi,
    judgementWindows,
    perfectJudg,
    mehJudg,
    missJudg,
    judgementByType,
    initializeGameplay,
    applyJudgement,
  });

  const handleSeek = (newTimeMs: number) => {
    mainAudio.seekGameplayTimeMs(newTimeMs);
    audioTimeRef.current = newTimeMs;
    lastSongTimeRef.current = newTimeMs;
                                 songTimeJumpRef.current = true;
                                 missCursorRef.current = 0;
                                 autoplayCursorRef.current = 0;
                                 columnCursorRef.current = new Array(beatmap.keyCount).fill(0);
    // handleSeek mutates note flags in place (same identities), so the
    // per-column views stay valid but the shared input cursors must rewind
    // with the timeline, otherwise presses after a backward seek scan from a
    // stale lane position.
    columnCursorRef.current = new Array(beatmap.keyCount).fill(0);
    smoothOffsetRef.current = settings.audioOffsetMs;
    snapVideoToAudio(newTimeMs, false);
    simClockRef.current.reset(newTimeMs);
    
    // reset visuals
    hitErrorTicksRef.current = [];
    currentJudgementRef.current = null;
    laneGlowRef.current.fill(0);
    
    if (isReplayMode) {
      simulateGameToTime(newTimeMs);
    } else if (isAutoplay) {
      simulateAutoplayToTime(newTimeMs);
    } else {
      // Normal playing seek
      // Hide or miss nodes prior to the seek point so they don't pile up on screen
      notesRef.current.forEach(n => {
         if (n.time < newTimeMs - 200) {
             n.isHit = true; 
             n.isMissed = false;
             n.isReleased = true; // Complete any hold notes
             n.isHoldFailed = false;
         } else {
             n.isHit = false;
             n.isMissed = false;
             n.isReleased = false;
             n.isHoldFailed = false;
             n.hitTime = undefined;
             n.releaseTime = undefined;
             n.releaseGraceUntil = undefined;
         }
      });
      lastProcessedReplayTimeRef.current = newTimeMs;
    }
    if (!isReplayMode && !isAutoplay) {
      scoreStateRef.current.progressionSamples = truncateProgressionSamples(
        scoreStateRef.current.progressionSamples ?? [],
        newTimeMs,
      );
    }
  };

  const stepReplayFrame = (direction: 1 | -1) => {
    if (!isReplayMode && !isAutoplay) return;
    if (!isPausedRef.current) pauseGameplay();
    const target = resolveFrameStepTargetMs(
      isReplayMode ? replayData : [],
      audioTimeRef.current,
      direction,
      beatmap.duration * 1000,
    );
    handleSeek(target);
  };

  const restartMap = () => {
    // Restart pressed in the pause/fail menu: fire the sting synchronously
    // from the gesture so it plays instantly (pre-decoded buffer).
    mainAudio.playRestartSound();
    setRetryCount(prev => prev + 1);
    if (finishTimeoutRef.current) {
      clearTimeout(finishTimeoutRef.current);
      finishTimeoutRef.current = null;
    }
    for (const timer of [
      uiJudgementTimeoutRef.current,
      scrollTimeoutRef.current,
    ]) {
      if (timer !== null) clearTimeout(timer);
    }
    uiJudgementTimeoutRef.current = null;
    scrollTimeoutRef.current = null;
    if (animationFrameRef.current !== null) {
      cancelAnimationFrame(animationFrameRef.current);
      animationFrameRef.current = null;
    }
    syncControllerRef.current?.destroy();
    syncControllerRef.current = null;
    mainAudio.stop();
    lockedScrollSpeedRef.current = settingsRef.current.scrollSpeed;
    setIsPrePlay(true);
    initializeGameplay();
  };

  const handleStartGameplay = () => {
    if (!isAudioLoaded) return;
    // Request raw keyboard lock where supported so gameplay keys are not
    // intercepted by the browser/OS (best-effort, failures are ignored).
    try {
      const nav = navigator as Navigator & { keyboard?: { lock?: () => Promise<void>; unlock?: () => void } };
      void nav.keyboard?.lock?.()?.catch(() => {});
    } catch { /* keyboard lock unsupported */ }
    lockedScrollSpeedRef.current = settingsRef.current.scrollSpeed;
    setIsPaused(false);
    isPausedRef.current = false;
    setIsPrePlay(false);
    // Hold the visual timeline at the lead-in start while the AudioContext
    // resumes. The render loop freezes here until playAsync arms the clock
    // at the same value, so there is no 0 -> -delay teleport.
    {
      const startOffset = settingsRef.current.audioOffsetMs || 0;
      const parked = -startDelayMs - startOffset;
      audioTimeRef.current = parked;
      lastSongTimeRef.current = parked;
      smoothOffsetRef.current = startOffset;
    }
    songTimeJumpRef.current = true;
    lastFrameWallRef.current = 0;
    missCursorRef.current = 0;
    autoplayCursorRef.current = 0;
    autoplayHoldCountRef.current = new Array(beatmap.keyCount).fill(0);
    autoplayTapReleaseRef.current = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
    lastAutoplayTimeRef.current = 0;
    audioStartPendingRef.current = true;
    void mainAudio.playAsync(beatmap.bpm, settings.audioOffsetMs, startDelayMs).then(() => {
      audioStartPendingRef.current = false;
      isPlayingRef.current = true;
      const now = mainAudio.getCurrentTimeMs();
      // Accept the freshly armed clock without slewing: it should already
      // equal the parked lead-in value.
      audioTimeRef.current = now;
      lastSongTimeRef.current = now;
      songTimeJumpRef.current = true;
      snapVideoToAudio(now, true);
    }).catch(() => {
      audioStartPendingRef.current = false;
    });
  };

  // Handle keys in PrePlay
  useEffect(() => {
    if (isPrePlay && isAudioLoaded) {
      const mountTime = Date.now();
      const handlePrePlayKeyDown = (e: KeyboardEvent) => {
        if (e.repeat) return;
        if (e.code === 'Escape') {
          e.preventDefault();
          if (isReplayMode || isAutoplay) handleExitToSongSelect();
          else handleExit();
        } else if (e.code === 'Space' || e.code === 'Enter') {
          // Ignore keydown if it happens within 300ms of entering Pre-Play (prevents bleed from Loading page inputs)
          if (Date.now() - mountTime < 300) return;
          e.preventDefault();
          handleStartGameplay();
        }
      };
      window.addEventListener('keydown', handlePrePlayKeyDown);
      return () => window.removeEventListener('keydown', handlePrePlayKeyDown);
    }
  }, [isPrePlay, isAudioLoaded]);

  return (
    <div 
      id="gameplay-container" 
      className="w-full h-screen max-w-none bg-[#050508] p-0 flex flex-col justify-between overflow-hidden relative select-none animate-fade-in"
    >
      {/* PRE-PLAY STAGE OVERLAY */}
      {isPrePlay && (
        <PrePlayOverlay
          beatmap={beatmap}
          settings={settings}
          updateSettings={updateSettings}
          bgUrl={mediaUrls.bgUrl}
          isReplayMode={isReplayMode}
          isAudioLoaded={isAudioLoaded}
          loadingAudioProgress={loadingAudioProgress}
          lockedScrollSpeed={lockedScrollSpeedRef.current}
          showSettingsModal={showSettingsModal}
          showInfoModal={showInfoModal}
          onBack={onBack}
          onToggleFocus={handleToggleFocus}
          onStart={handleStartGameplay}
          onOpenSettings={() => setShowSettingsModal(true)}
          onCloseSettings={() => setShowSettingsModal(false)}
          onOpenInfo={() => setShowInfoModal(true)}
          onCloseInfo={() => setShowInfoModal(false)}
        />
      )}

      {/* 1. PRIMARY GAMEPLAY HIGH-PERFORMANCE CANVAS VIEWPORT */}
      <div 
        className="flex-1 w-full h-full flex flex-col items-center relative bg-slate-950 overflow-hidden text-slate-100"
      >
        {/* VIDEO FORMAT WARNING (soft notice — not a pipeline error) */}
        {videoFormatWarning && showVideoFormatWarning && !isPrePlay && (
          <VideoFormatNotice format={videoFormatWarning} onDismiss={() => setShowVideoFormatWarning(false)} />
        )}

        {/* PIPELINE DIAGNOSTICS (hard failures only) */}
        {(isPlayingFallback || isVideoMissing) && (
          <PipelineDiagnostics audioFailed={isPlayingFallback} videoMissing={isVideoMissing} lowered={Boolean(videoFormatWarning && showVideoFormatWarning)} />
        )}

        {/* ARGON MANIA HUD (TASK-052/053/054: Complete Argon HUD layout with PENAR) */}
        {!isPrePlay && (
          <ManiaHud
            score={uiScore}
            health={uiHp}
            accuracy={uiAccuracy}
            penar={uiPenar}
            variant={resolvePlayfieldStyle(settings) === 'triangles' ? 'triangles' : 'argon'}
            combo={uiCombo}
            oskHud={oskSkin?.hud ?? null}
            showPenar={settings.showPenarDuringPlay !== false}
            keyCount={beatmap.keyCount}
            keyLabels={settings.keyBindings[beatmap.keyCount] || []}
            playfieldWidthPercent={resolvePlayfieldWidthPercent(settings, beatmap.keyCount)}
            isReplayMode={isReplayMode}
            isAutoplay={isAutoplay}
            progressBarRef={progressBarRef as React.Ref<HTMLDivElement>}
            densityBins={densityBins}
            timeLabelRef={timeLabelRef}
            timeLeftLabelRef={timeLeftLabelRef}
            leftHitErrorCanvasRef={leftHitErrorCanvasRef}
            rightHitErrorCanvasRef={rightHitErrorCanvasRef}
          />
        )}

        {!isReplayMode && !isAutoplay && unpauseCountdown > 0 && (
          <UnpauseCountdown count={unpauseCountdown} />
        )}

        {/* FPS readout moved to the global overlay (GlobalFpsOverlay), which
            renders on every screen including gameplay when enabled. The
            per-frame fpsLabelRef accounting above stays as a harmless no-op
            when no label is mounted. */}

        {/* REPLAY SCRUBBER (Only in Replay/Autoplay mode; live play uses ArgonSongProgress in ManiaHud) */}
        {!isPrePlay && (isReplayMode || isAutoplay) && (
          <ReplayScrubber
            beatmap={beatmap}
            audioOffsetMs={settings.audioOffsetMs}
            isPaused={isPaused}
            isReplayMode={isReplayMode}
            refs={{
              progressBarRef,
              timeLabelRef,
              timeLeftLabelRef,
              isScrubbingRef,
              wasPlayingRef,
              isPlayingRef,
              videoRef,
              audioTimeRef,
              lastSongTimeRef,
              songTimeJumpRef,
              missCursorRef,
              autoplayCursorRef,
              lastVideoSeekTimeRef,
            }}
            handleSeek={handleSeek}
            snapVideoToAudio={snapVideoToAudio}
            simulateGameToTime={simulateGameToTime}
            stepReplayFrame={stepReplayFrame}
            togglePause={togglePause}
          />
        )}

        {isSkipVisible && !isPrePlay && !failed && !isPaused && (
          <SkipIntroButton skipIntroKey={settings.skipIntroKey} onSkip={performIntroSkip} />
        )}

        {/* PLAY HIGHWAY HERO BOX */}
          <div
            className="flex-1 w-full flex justify-center relative overflow-hidden bg-[#050508]"
          >
          {/* STATIC BACKGROUND IMAGE LAYER (Layer -1, z-index: 5) */}
          {mediaUrls.bgUrl && (!mediaUrls.videoUrl || settings.backgroundVideoDisabled || isVideoError) && (
            <div 
              className="absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 animate-fade-in"
              style={{
                backgroundImage: `radial-gradient(ellipse at center, rgba(10,10,13,0.30), rgba(5,5,8,0.95)), url("${sanitizeCssUrl(mediaUrls.bgUrl)}")`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
                zIndex: 5,
              }}
            />
          )}

          {/* FALLBACK CHIP GRID LAYER (z-index: 4, used when video is playing or image is absent) */}
          {(!mediaUrls.bgUrl || (mediaUrls.videoUrl && !settings.backgroundVideoDisabled && !isVideoError)) && (
            <div 
              className="absolute inset-0 w-full h-full transition-opacity duration-1000 animate-fade-in"
              style={{
                backgroundImage: 'radial-gradient(ellipse at center, rgba(16,24,48,0.2) 0%, rgba(5,5,8,0.98) 100%), linear-gradient(0deg, rgba(255,255,255,0.01) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.01) 1px, transparent 1px)',
                backgroundSize: 'cover, 40px 40px, 40px 40px',
                backgroundPosition: 'center',
                zIndex: 4,
              }}
            />
          )}

          {/* HARDWARE-ACCELERATED SYNCHRONIZED VIDEO LAYER (Layer 0, z-index: 10) */}
          {mediaUrls.videoUrl && !settings.backgroundVideoDisabled && !isVideoError && (
            <video
              ref={setVideoRef}
              key={mediaUrls.videoUrl}
              muted
              playsInline
              preload="auto"
              onError={() => {
                const mediaErr = videoRef.current?.error;
                const code = mediaErr?.code;
                const detail =
                  code === 4
                    ? 'unsupported container/codec or missing MIME type on blob'
                    : code === 3
                      ? 'decode failure'
                      : mediaErr?.message || `media error code ${code ?? '?'}`;
                console.warn('Video failed to render or decode:', detail, mediaUrls.videoUrl);
                setIsVideoError(true);
              }}
              className="absolute inset-0 w-full h-full object-cover transition-opacity duration-1000 animate-fade-in"
              style={{ 
                opacity: settings.backgroundVideoOpacity !== undefined ? settings.backgroundVideoOpacity : 0.35,
                zIndex: 10
              }}
            >
              <source
                src={mediaUrls.videoUrl}
               type={getMimeTypeFromFilename((beatmap as SavedBeatmap).videoFilename || '') || 'video/mp4'}
              />
            </video>
          )}

          {/* REAL-TIME DYNAMIC BACKGROUND DIM OVERLAY LAYER (z-index: 15) */}
          <div 
            className="absolute inset-0 bg-black pointer-events-none transition-opacity duration-150"
            style={{ 
              opacity: settings.gameplayBackgroundDim !== undefined ? settings.gameplayBackgroundDim : 0.60,
              zIndex: 15
            }}
          />

            {/* OSK stage side art fills the area beside the lanes, from
                the screen wall to the lane wall. Cropping anchors to the
                inner edge so the skin's line stays on the lane wall. */}
            {oskSkin?.stageLeftUrl && (
              <img src={oskSkin.stageLeftUrl} alt="" aria-hidden className="osk-stage-art-edge-left absolute left-0 top-0 h-full object-cover object-right pointer-events-none select-none" style={{ zIndex: 16, width: `${(100 - resolvePlayfieldWidthPercent(settings, beatmap.keyCount)) / 2}%` }} />
            )}
            {oskSkin?.stageRightUrl && (
              <img src={oskSkin.stageRightUrl} alt="" aria-hidden className="osk-stage-art-edge-right absolute right-0 top-0 h-full object-cover object-left pointer-events-none select-none" style={{ zIndex: 16, width: `${(100 - resolvePlayfieldWidthPercent(settings, beatmap.keyCount)) / 2}%` }} />
            )}


          <div 
            ref={containerRef} 
            className={`h-full relative transition-all duration-205 z-20 playfield-chassis-container ${isCinema ? 'opacity-0 pointer-events-none' : ''}`} 
            style={{
              // Argon/Triangles auto-size: 4K = 18% of screen width, one lane = 4.5%, linear per key count.
              width: `${resolvePlayfieldWidthPercent(settings, beatmap.keyCount)}%`,
              maxWidth: '100%'
            }}
          >


            {/* PIANO TILES ACTIVE TOUCH ZONE BOUNDARY INDICATOR (Invisible / Logical Only) */}



            <canvas ref={canvasRef} className="block w-full h-full cursor-none game-canvas-element touch-none select-none" />

            {rendererError && (
              <RendererErrorNotice message={rendererError} />
            )}

            <span
              ref={breakLabelRef}
              className="absolute top-1/3 left-1/2 -translate-x-1/2 z-20 rounded-full border border-cyan-300/30 bg-slate-950/70 px-5 py-2 font-mono text-xs font-black uppercase tracking-[0.3em] text-cyan-200 shadow-lg transition-opacity duration-300 pointer-events-none"
              style={{ opacity: 0 }}
            >
              Break
            </span>

            {/* DYNAMIC HIGH-PERFORMANCE DOM COMBO & JUDGEMENT POPUPS.
                Text keeps the legacy base on every skin; the .osk picture
                sprites render 50% larger (84px judgement, 66px combo)
                before settings.judgementSize (default 50%) scales them. */}
            <div 
              className="absolute inset-0 pointer-events-none flex flex-col items-center select-none z-10 font-sans"
              style={{
                opacity: settings.judgementOpacity ?? 1.0,
              }}
            >
              {/* Combo counter on its own layer, anchored at comboPositionY (separate from judgement text).
                  Ticks up and back down on every combo increase via remount key. */}
              {uiCombo > 0 && (
                <div
                  className="absolute inset-x-0 flex items-center justify-center transition-transform duration-150"
                  style={{
                    top: `${settings.comboPositionY ?? 30}%`,
                    transform: `translateY(-50%) scale(${settings.judgementSize ?? 0.5})`,
                    transformOrigin: 'center center',
                  }}
                >
                  <div 
                    key={uiCombo}
                    className="text-center text-5xl font-[300] tracking-[0.35em] uppercase text-white tabular-nums drop-shadow-[0_3px_12px_rgba(0,0,0,0.95)] whitespace-nowrap animate-combo-tick"
                    style={{ 
                      textShadow: `0 0 15px rgba(255,255,255,0.6)`,
                      fontFamily: resolveJudgementComboFontFamily(settings),
                    }}
                  >
                    {/* Fixed-width digit slots so proportional glyphs can't shift the number as it grows */}
                    {oskSkin && hasSpriteDigits(oskSkin.hud.comboDigits) ? (
                      <SpriteDigits digits={oskSkin.hud.comboDigits} text={String(uiCombo)} height={66} overlap={oskSkin.hud.comboOverlap} />
                    ) : String(uiCombo).split('').map((d, i) => (
                      <span key={i} className="inline-block w-[1ch] text-center">
                        {d}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {/* Scale judgement anchored directly at judgementPositionY */}
              <div
                className="absolute inset-x-0 flex flex-col items-center justify-center transition-transform duration-150"
                style={{
                  top: `${settings.judgementPositionY ?? 50}%`,
                  transform: `translateY(-50%) scale(${settings.judgementSize ?? 0.5})`,
                  transformOrigin: 'center center',
                }}
              >
                {/* Judgement popup */}
                {uiJudgement && (
                  <div 
                    key={`judg-${uiJudgement.time}`}
                    className="text-center text-5xl font-[300] tracking-[0.35em] uppercase drop-shadow-[0_3px_12px_rgba(0,0,0,0.95)] whitespace-nowrap"
                    style={{ 
                      color: uiJudgement.color,
                      textShadow: `0 0 15px currentColor`,
                      fontFamily: resolveJudgementComboFontFamily(settings),
                    }}
                  >
                    {(() => {
                      const jType = uiJudgement.judgementType;
                      const frames = jType ? oskSkin?.hud.judgementFrames[jType] : undefined;
                      const still = jType ? oskSkin?.hud.judgements[jType] : undefined;
                      if (!frames?.length && !still) return <span className="animate-judgement-pulse inline-block">{uiJudgement.text}</span>;
                      // Lazer LegacyManiaJudgementPiece: 50ms looping
                      // frames from frame 0, fade 20/160/40, scale chain
                      // (miss: 1.2 -> 1 with a seeded +-5.73deg tilt).
                      const count = frames?.length ? frames.length : 1;
                      const st = lazerJudgementState(Date.now() - uiJudgement.time, jType === 'miss', count, uiJudgement.time);
                      const src = frames?.length ? frames[st.frame % frames.length] : still;
                      if (!src) return <span className="animate-judgement-pulse inline-block">{uiJudgement.text}</span>;
                      return <img src={src} alt={uiJudgement.text} draggable={false} style={{ height: 84, width: 'auto', opacity: st.opacity, transform: `scale(${st.scale}) rotate(${st.rotationDeg}deg)` }} />;
                    })()}
                  </div>
                )}
              </div>
              {resolvePlayfieldStyle(settings) === 'triangles' && (
                <span
                  ref={trianglesProgressRef}
                  id="triangles-progress-percent"
                  className="absolute left-1/2 -translate-x-1/2 z-20 font-display text-[15px] tabular-nums text-[#d9f4ff]/90 [text-shadow:0_1px_3px_rgba(0,0,0,0.9)] pointer-events-none select-none"
                  style={settings.scrollUpwards ? { top: 82 } : { bottom: 82 }}
                >
                  0%
                </span>
              )}
              {/* Triangles in-lane progress % sits in the lane footer. */}
            </div>
          </div>
          
          {/* ARGON FAIL OVERLAY — same container as pause, without Continue */}
          <PauseAndFailOverlay
            mode="fail"
            isOpen={!isPrePlay && failed}
            onRetry={restartMap}
            onExit={handleExit}
            retryCount={retryCount}
            songProgressPercent={
              beatmap.duration && beatmap.duration > 0
                ? Math.min(100, Math.max(0, ((audioTimeRef.current || 0) / (beatmap.duration * 1000)) * 100))
                : 0
            }
            accuracyPercent={scoreStateRef.current.accuracy}
            beatmapTitle={beatmap.title}
            beatmapArtist={beatmap.artist}
            beatmapVersion={beatmap.difficulty}
            mods={settings.selectedMods}
          />

          {/* ARGON PAUSE OVERLAY (live only: replay/autoplay pause freezes the playfield, bottom bar stays) */}
          <PauseAndFailOverlay
            mode="pause"
            isOpen={!isPrePlay && isPaused && unpauseCountdown === 0 && !failed && !isReplayMode && !isAutoplay}
            onResume={togglePause}
            onRetry={restartMap}
            onExit={handleExit}
            retryCount={retryCount}
            songProgressPercent={
              beatmap.duration && beatmap.duration > 0
                ? Math.min(100, Math.max(0, ((audioTimeRef.current || 0) / (beatmap.duration * 1000)) * 100))
                : 0
            }
            accuracyPercent={scoreStateRef.current.accuracy}
            beatmapTitle={beatmap.title}
            beatmapArtist={beatmap.artist}
            beatmapVersion={beatmap.difficulty}
            mods={settings.selectedMods}
          />
        </div>
      </div>
    </div>
  );
}
