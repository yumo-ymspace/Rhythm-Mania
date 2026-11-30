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

import { useRef } from 'react';
import type { Beatmap, GameSettings, HitObject, JudgementType, ReplayFrame, ScoreState } from '../../../types';
import type { BarLineVisual, ColumnLayout, VisibleNote } from '../../../playfield/types';
import type { ScrollModel } from '../../../playfield/frame/scrollVelocity';
import type { ResolvedOskSkin } from '../../../playfield/skins/oskSkin';
import type { VideoSyncController } from '../../../utils/videoSyncController';
import { createReplayCursor, type ReplayCursor } from '../../../utils/replayCursor';
import { createSimClock } from '../../../utils/simSteps';
import { initializeColumnJudgements } from '../../../utils/performanceMetrics';
import { UnstableRateAccumulator } from '../../../utils/unstableRateAccumulator';
import { createHealthState, type HealthState } from '../../../ruleset/mania/healthProcessor';
import type { TimedManiaDifficultyAttributes } from '../../../ruleset/mania/difficultyCalculator';

export interface HitErrorTick {
  id: string;
  error: number;
  timestamp: number;
  color: string;
}

interface GameplayRefsOptions {
  beatmap: Pick<Beatmap, 'keyCount' | 'healthDrainRate' | 'notes'>;
  settings: GameSettings;
  onBack: () => void;
  onExitToSelect: (() => void) | undefined;
  onFinish: (score: ScoreState, replay?: ReplayFrame[], hitErrors?: number[]) => void;
}

/**
 * Every mutable ref the gameplay session shares between the frame loop, the
 * input handlers and the replay simulation. Refs are read and written outside
 * React renders, so they live in one place; the screen destructures them.
 */
export function useGameplayRefs({ beatmap, settings, onBack, onExitToSelect, onFinish }: GameplayRefsOptions) {
  const settingsRef = useRef(settings);

  const onBackRef = useRef(onBack);
  const onExitToSelectRef = useRef(onExitToSelect);
  const onFinishRef = useRef(onFinish);

  const scrollModelRef = useRef<ScrollModel | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const leftHitErrorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rightHitErrorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const syncControllerRef = useRef<VideoSyncController | null>(null);

  // Replay structures
  const replayFramesRef = useRef<ReplayFrame[]>([]);
  const lastProcessedReplayTimeRef = useRef<number>(-1);
  const replayCursorRef = useRef<ReplayCursor>(createReplayCursor());

  const animationFrameRef = useRef<number | null>(null);
  const isPrePlayRef = useRef<boolean>(true);
  const lockedScrollSpeedRef = useRef<number>(settings.scrollSpeed);

  const isFocusModeRef = useRef<boolean>(false);

  // Game state refs (to avoid stale closures in high-frequency keyboard/requestAnimationFrame loops)
  const isPlayingRef = useRef<boolean>(true);
  const audioStartPendingRef = useRef<boolean>(false);
  const audioTimeRef = useRef<number>(0);
  const smoothOffsetRef = useRef<number>(settings.audioOffsetMs);
  // Anti-teleport song-time filter: the audio clock is truth for judgement,
  // but a single jumped frame (GC, video seek, rate switch, start edge)
  // must not teleport notes. Visual songTime chases the audio target with a
  // slew limit derived from wall dt, so hitches become quick glides.
  const lastSongTimeRef = useRef<number>(0);
  const lastFrameWallRef = useRef<number>(0);
  // Adaptive DPR step-down (low-end headroom): sustained slow frames drop
  // one DPR level mid-song; the user's renderPixelRatio stays the ceiling.
  const adaptiveDprRef = useRef<number | null>(null);
  const frameEmaRef = useRef(0);
  const lastAdaptiveCheckRef = useRef(0);

  // Set before intentional jumps (start/seek/skip/restart) so the next frame
  // accepts the target instead of slewing from the old timeline.
  const songTimeJumpRef = useRef<boolean>(true);
  // Cursors that shrink the per-frame O(n) scans to the active window.
  // Notes are time-sorted at initialize; cursors only skip fully-resolved
  // prefixes and reset on any backwards timeline move.
  const missCursorRef = useRef<number>(0);
  // Decoupled simulation clock: judgement advances in 240 Hz audio-clock
  // substeps (see simSteps), while the canvas draws once per vsync rAF.
  const simClockRef = useRef(createSimClock());
  // Per-frame settings slices, cached so the render loop does not allocate
  // a fresh settings object every rAF when scroll is locked / .osk ratios apply.
  const renderSettingsCacheRef = useRef<{ base: GameSettings; speed: number; out: GameSettings } | null>(null);
  const frameSettingsCacheRef = useRef<{ base: GameSettings; ratios: number[] | undefined; spacing: number[] | undefined; out: GameSettings & { columnWidthRatios?: number[] | undefined; columnSpacingRatios?: number[] | undefined } } | null>(null);
  const autoplayCursorRef = useRef<number>(0);
  // Per-column head pointers for the input path: notes are time-sorted at
  // initialize, so each lane keeps an index into its own column list and the
  // press path scans only a few candidates instead of the whole chart.
  // Rebuilt on initialize; .find() remains as the fallback for holds that
  // resolve out of order (re-presses, grace, salvage).
  const columnNotesRef = useRef<HitObject[][]>([]);
  const columnCursorRef = useRef<number[]>([]);
  // Holds that actually own v2 tail ticks. Rebuilt on initialize; the hot
  // tick advance then iterates hundreds of holds instead of all notes.
  const tickHoldsRef = useRef<HitObject[]>([]);

  const notesRef = useRef<HitObject[]>([]);
  const scoreStateRef = useRef<ScoreState>({
    score: 0,
    combo: 0,
    maxCombo: 0,
    health: 100,
    perfectCount: 0,
    greatCount: 0,
    goodCount: 0,
    okCount: 0,
    mehCount: 0,
    missCount: 0,
    accuracy: 100,
    completed: false,
    failed: false,
    unstableRate: null,
    hitErrorSampleCount: 0,
    columnJudgements: initializeColumnJudgements(beatmap.keyCount),
  });
  const healthStateRef = useRef<HealthState>(
    createHealthState(beatmap.healthDrainRate, settings.selectedMods, beatmap.notes)
  );

  const hitErrorSamplesRef = useRef<number[]>([]);
  const unstableRateAccumulatorRef = useRef(new UnstableRateAccumulator());

  const maxComboPortionRef = useRef<number>(1);
  const currentComboPortionRef = useRef<number>(0);
  const totalJudgementsRef = useRef<number>(1);

  // Throttled HUD sync: applyJudgement only writes these refs (no setState in
  // the input path). The rAF loop flushes to React on the fast 12.5Hz tier,
  // so per-note reconciliation never blocks judgement or audio.
  const hudPendingRef = useRef({ score: 0, combo: 0, health: 100, accuracy: 100 });
  // Lazer-accurate PENAR difficulty, computed once per chart+rate at setup.
  const penarDifficultyRef = useRef<{ starRating: number; maxCombo: number } | null>(null);
  // Progressive (timed) difficulty for the live PENAR counter. lazer pairs
  // each judgement with the difficulty processed so far; using the
  // full-chart rating mid-map awards near-final PENAR after a few notes.
  const timedPenarRef = useRef<TimedManiaDifficultyAttributes[]>([]);
  const hudJudgementRef = useRef<{ text: string; color: string; time: number; judgementType?: JudgementType } | null>(null);

  const oskSkinRef = useRef<ResolvedOskSkin | null>(null);

  const lastHudFlushRef = useRef<number>(0);
  const lastHudSlowFlushRef = useRef<number>(0);
  const lastMeterSigRef = useRef<string>('');

  // One-shot SFX guards: fail plays once per run; miss plays only for the
  // first miss of any consecutive miss chain (a later hit re-arms it).
  const failSoundPlayedRef = useRef(false);
  const missChainActiveRef = useRef(false);

  // Active inputs trace (boolean edge + refcount for multi-source keyboard/touch)
  const keysPressedRef = useRef<boolean[]>([]);
  const lanePressCountRef = useRef<number[]>([]);
  const activeColumnsRef = useRef<boolean[]>([]);
  const hasKeyPressedOnceRef = useRef<boolean[]>([]);

  const progressBarRef = useRef<HTMLElement | HTMLInputElement | null>(null);
  const trianglesProgressRef = useRef<HTMLSpanElement>(null);
  const isScrubbingRef = useRef<boolean>(false);
  // Last flushed overlay values so the fast HUD flush skips redundant DOM writes.
  const lastProgressPercentRef = useRef<number>(-1);
  const lastScrubberBgRef = useRef<string>('');
  const lastElapsedSecRef = useRef<number>(-1);
  const lastRemainSecRef = useRef<number>(-1);
  const lastVideoSeekTimeRef = useRef<number>(0);
  const wasPlayingRef = useRef<boolean>(false);
  const timeLabelRef = useRef<HTMLSpanElement>(null);
  const timeLeftLabelRef = useRef<HTMLSpanElement>(null);
  const breakLabelRef = useRef<HTMLSpanElement>(null);
  const fpsLabelRef = useRef<HTMLSpanElement>(null);
  const fpsFramesRef = useRef<number>(0);
  const fpsLastSampleRef = useRef<number>(0);

  const adaptiveSpeedAvgErrorRef = useRef<number>(0);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const uiJudgementTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unpauseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const isPausedRef = useRef<boolean>(false);
  const unpauseCountdownRef = useRef<number>(0);
  const showSettingsModalRef = useRef<boolean>(false);
  const showInfoModalRef = useRef<boolean>(false);

  const hasSkippedIntroRef = useRef<boolean>(false);
  const skipVisibleRef = useRef<boolean>(false);

  // Dynamic visual visualizers
  const laneGlowRef = useRef<number[]>([]);
  // Song-time of the last non-miss judgement per column (lightingN explosion).
  const lastHitTimesRef = useRef<number[]>([]);

  // Judgement popup tracker
  const currentJudgementRef = useRef<{ text: string, color: string, time: number, size: number } | null>(null);

  // Hit error timing logs
  const hitErrorTicksRef = useRef<HitErrorTick[]>([]);
  // Monotonic tick ids avoid Math.random().toString(36) churn per hit.
  const hitErrorTickIdRef = useRef<number>(0);
  // Cached mod multiplier: recomputed only when the selected-mods array
  // identity changes (settings updates replace the array).
  const cachedModsRef = useRef<readonly string[] | undefined>(undefined);
  const cachedModMultiplierRef = useRef<number>(1);
  const colsLayoutBufferRef = useRef<ColumnLayout[]>([]);
  // Frame-loop scratch buffers: reused every rAF to avoid per-frame GC churn.
  const visibleNotesBufferRef = useRef<VisibleNote[]>([]);
  const visibleBarLinesBufferRef = useRef<BarLineVisual[]>([]);
  const keyLabelsBufferRef = useRef<string[]>([]);
  const autoplayHoldKeysRef = useRef<boolean[]>([]);
  // Per-lane autoplay hold refcounts: incremented on hold-head events,
  // decremented on tail events. Lets the per-frame lane-state update run in
  // O(keys) instead of scanning every note for holding holds.
  const autoplayHoldCountRef = useRef<number[]>([]);
  // Per-lane autoplay tap release times (judgeTime ms): tap heads press the
  // lane + bottom-right key box like a real keydown, released when judgeTime
  // passes the expiry. Frame-driven (not setTimeout) so pause/seek stay safe.
  const autoplayTapReleaseRef = useRef<number[]>([]);
  const lastAutoplayTimeRef = useRef<number>(0);

  // Cached CSS size avoids a forced layout (clientWidth) on every rAF tick.
  const canvasCssSizeRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 });

  return {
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
    replayCursorRef,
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
    renderSettingsCacheRef,
    frameSettingsCacheRef,
    autoplayCursorRef,
    columnNotesRef,
    columnCursorRef,
    tickHoldsRef,
    notesRef,
    scoreStateRef,
    healthStateRef,
    hitErrorSamplesRef,
    unstableRateAccumulatorRef,
    maxComboPortionRef,
    currentComboPortionRef,
    totalJudgementsRef,
    hudPendingRef,
    penarDifficultyRef,
    timedPenarRef,
    hudJudgementRef,
    oskSkinRef,
    lastHudFlushRef,
    lastHudSlowFlushRef,
    lastMeterSigRef,
    failSoundPlayedRef,
    missChainActiveRef,
    keysPressedRef,
    lanePressCountRef,
    activeColumnsRef,
    hasKeyPressedOnceRef,
    progressBarRef,
    trianglesProgressRef,
    isScrubbingRef,
    lastProgressPercentRef,
    lastScrubberBgRef,
    lastElapsedSecRef,
    lastRemainSecRef,
    lastVideoSeekTimeRef,
    wasPlayingRef,
    timeLabelRef,
    timeLeftLabelRef,
    breakLabelRef,
    fpsLabelRef,
    fpsFramesRef,
    fpsLastSampleRef,
    adaptiveSpeedAvgErrorRef,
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
    lastHitTimesRef,
    currentJudgementRef,
    hitErrorTicksRef,
    hitErrorTickIdRef,
    cachedModsRef,
    cachedModMultiplierRef,
    colsLayoutBufferRef,
    visibleNotesBufferRef,
    visibleBarLinesBufferRef,
    keyLabelsBufferRef,
    autoplayHoldKeysRef,
    autoplayHoldCountRef,
    autoplayTapReleaseRef,
    lastAutoplayTimeRef,
    canvasCssSizeRef,
  };
}

export type GameplayRefs = ReturnType<typeof useGameplayRefs>;
