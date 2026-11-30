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

import type { HitObject, Beatmap, GameSettings, ReplayFrame, JudgementWindow, PenarBreakdown, JudgementType, HoldRulesVersion } from '../../../types';
import { LAZER_HOLD_RULES_VERSION, createHoldNoteState, getSpeedMultiplier } from '../../../ruleset/mania';
import { HOLD_TICK_RULES_VERSION, initializeHoldTailTicks } from '../../../utils/holdTickRules';
import { initializeColumnJudgements } from '../../../utils/performanceMetrics';
import { createHealthState } from '../../../ruleset/mania/healthProcessor';
import { countMapJudgements, computeMaxComboPortion } from '../../../ruleset/mania/scoreProcessor';
import { calculateManiaDifficultyAttributes, calculateTimedManiaDifficultyAttributes } from '../../../ruleset/mania/difficultyCalculator';
import { computePenar } from '../../../utils/penar';
import { resetReplayCursor } from '../../../utils/replayCursor';
import type { GameplayRefs } from './useGameplayRefs';

interface UseGameplayInitOptions {
  refs: GameplayRefs;
  beatmap: Beatmap;
  settings: GameSettings;
  startDelayMs: number;
  replayData: ReplayFrame[];
  holdRulesVersion: HoldRulesVersion;
  activeHoldTickIntervalMs: number | undefined;
  setUiScore: (value: number) => void;
  setUiCombo: (value: number) => void;
  setUiHp: (value: number) => void;
  setUiAccuracy: (value: number) => void;
  setUiPenar: (value: PenarBreakdown | null) => void;
  setUiJudgement: (value: { text: string; color: string; time: number; judgementType?: JudgementType } | null) => void;
  setIsPaused: (value: boolean) => void;
  setIsFailed: (value: boolean) => void;
  resetKeyCounterUi: () => void;
  isAutoplay: boolean;
  setHasSkippedIntro: (value: boolean) => void;
  setIsSkipVisible: (value: boolean) => void;
  mehJudg: JudgementWindow;
}

/** Builds the per-session reset: fresh notes, input state, score/health, replay tracking and HUD values. */
export function useGameplayInit({
  refs,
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
}: UseGameplayInitOptions) {
  const {
    notesRef,
    missCursorRef,
    autoplayCursorRef,
    autoplayHoldCountRef,
    autoplayTapReleaseRef,
    lastAutoplayTimeRef,
    columnNotesRef,
    columnCursorRef,
    tickHoldsRef,
    settingsRef,
    audioTimeRef,
    lastSongTimeRef,
    smoothOffsetRef,
    songTimeJumpRef,
    lastFrameWallRef,
    keysPressedRef,
    lanePressCountRef,
    activeColumnsRef,
    laneGlowRef,
    lastHitTimesRef,
    hasKeyPressedOnceRef,
    hitErrorSamplesRef,
    unstableRateAccumulatorRef,
    scoreStateRef,
    healthStateRef,
    totalJudgementsRef,
    maxComboPortionRef,
    currentComboPortionRef,
    penarDifficultyRef,
    timedPenarRef,
    replayFramesRef,
    hitErrorTicksRef,
    lastProcessedReplayTimeRef,
    replayCursorRef,
    syncControllerRef,
    audioStartPendingRef,
    hudPendingRef,
    hudJudgementRef,
    lastHudFlushRef,
    lastHudSlowFlushRef,
    lastMeterSigRef,
    failSoundPlayedRef,
    missChainActiveRef,
    isPlayingRef,
    hasSkippedIntroRef,
    skipVisibleRef,
    videoRef,
    scrollTimeoutRef,
  } = refs;

  const initializeGameplay = () => {
    // Deep copy notes from the beatmap, ensuring gameplay properties reset
    notesRef.current = (beatmap.notes || []).map(note => {
      const playNote: HitObject = {
        ...note,
        isHit: false,
        isReleased: false,
        isMissed: false,
        isHoldFailed: false,
        isHeadHit: false,
        tailEngagedTime: undefined,
        tailRequiresRepress: false,
        isReleaseMissed: false,
        isReleaseHit: false,
        earlyReleaseTime: undefined,
        tailResumedTime: undefined,
        releaseZoneArmedTime: undefined,
        holdRulesVersion,
        hitTime: undefined,
        releaseTime: undefined,
      };
      if (holdRulesVersion === LAZER_HOLD_RULES_VERSION && playNote.type === 'hold') {
        playNote.holdState = createHoldNoteState({
          id: playNote.id,
          startTime: playNote.time,
          endTime: playNote.endTime ?? playNote.time,
          column: playNote.column,
        });
      } else if (holdRulesVersion === HOLD_TICK_RULES_VERSION && playNote.type === 'hold' && activeHoldTickIntervalMs !== undefined) {
        initializeHoldTailTicks(playNote, mehJudg.windowMs, activeHoldTickIntervalMs);
      }
      return playNote;
    });
    // Time-sort once so per-frame scans can early-break on future notes and
    // cursors can skip fully-resolved prefixes. Parser output is usually
    // sorted, but imports/replays may not be.
    notesRef.current.sort((a, b) => a.time - b.time);
    missCursorRef.current = 0;
    autoplayCursorRef.current = 0;
    autoplayHoldCountRef.current = new Array(beatmap.keyCount).fill(0);
    autoplayTapReleaseRef.current = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
    lastAutoplayTimeRef.current = 0;
    // Per-column views share the same note object identities, so judgement
    // flags stay in sync; each lane list stays time-sorted via the global sort.
    {
      const perColumn: HitObject[][] = Array.from({ length: beatmap.keyCount }, () => []);
      for (const n of notesRef.current) {
        if (n.column >= 0 && n.column < beatmap.keyCount) perColumn[n.column]?.push(n);
      }
      columnNotesRef.current = perColumn;
      columnCursorRef.current = new Array(beatmap.keyCount).fill(0);
    }
    tickHoldsRef.current = notesRef.current.filter(
      (n) => n.type === 'hold' && n.nextTailTickTime !== undefined,
    );
    // Park the timeline at the lead-in start so the pre-play render and the
    // first audio frames agree. Previously audioTime stayed at 0 (stopped
    // clock) until playAsync resolved, then jumped to -startDelay in one
    // frame — the start-of-song note teleport.
    {
      const startOffset = settingsRef.current.audioOffsetMs || 0;
      const parked = -startDelayMs - startOffset;
      audioTimeRef.current = parked;
      lastSongTimeRef.current = parked;
      smoothOffsetRef.current = startOffset;
    }
    songTimeJumpRef.current = true;
    lastFrameWallRef.current = 0;
    
    // Reset key arrays
    keysPressedRef.current = new Array(beatmap.keyCount).fill(false);
    lanePressCountRef.current = new Array(beatmap.keyCount).fill(0);
    activeColumnsRef.current = new Array(beatmap.keyCount).fill(false);
    laneGlowRef.current = new Array(beatmap.keyCount).fill(0);
    lastHitTimesRef.current = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
    hasKeyPressedOnceRef.current = new Array(beatmap.keyCount).fill(false);
    resetKeyCounterUi();
    
    hitErrorSamplesRef.current = [];
    unstableRateAccumulatorRef.current.reset();
    
    // Reset score tracking
    scoreStateRef.current = {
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
      progressionSamples: [],
      isAutoplay: isAutoplay,
    };
    healthStateRef.current = createHealthState(beatmap.healthDrainRate, settings.selectedMods, beatmap.notes);

    // osu!lazer mania standardised score: max combo portion for an all-Perfect FC.
    // The v2 tick path grows its total as judgements arrive (extended O(1) per
    // hit in applyJudgement), so it starts from the empty sum 0.
    const totalJudgements = holdRulesVersion === HOLD_TICK_RULES_VERSION ? 0 : countMapJudgements(beatmap.notes);
    totalJudgementsRef.current = totalJudgements;
    maxComboPortionRef.current =
      holdRulesVersion === HOLD_TICK_RULES_VERSION ? 0 : computeMaxComboPortion(totalJudgements);
    currentComboPortionRef.current = 0;

    // Lazer-accurate PENAR difficulty: strain passes run once per chart+rate;
    // live PP reuses the progressive table on the slow HUD tick so per-frame
    // rendering stays free.
    const penarRate = getSpeedMultiplier(settings.selectedMods);
    penarDifficultyRef.current = calculateManiaDifficultyAttributes(
      beatmap.notes,
      beatmap.keyCount,
      penarRate,
    );
    timedPenarRef.current = calculateTimedManiaDifficultyAttributes(
      beatmap.notes,
      beatmap.keyCount,
      penarRate,
    );
    scoreStateRef.current.penar = computePenar({
      starRating: penarDifficultyRef.current.starRating,
      maxCombo: 0,
      mods: settings.selectedMods,
    });
    setUiPenar(scoreStateRef.current.penar);

    // Reset replay tracking
    replayFramesRef.current = [{ timeMs: 0, keysPressed: new Array(beatmap.keyCount).fill(false) }];

    // Reset hit error timing ticks
    hitErrorTicksRef.current = [];
    hitErrorSamplesRef.current = [];
    unstableRateAccumulatorRef.current.reset();
    lastProcessedReplayTimeRef.current = -1;
    resetReplayCursor(replayCursorRef.current, replayData);
    
    syncControllerRef.current?.destroy();
    syncControllerRef.current = null;
    audioStartPendingRef.current = false;
    
    hudPendingRef.current.score = 0;
    hudPendingRef.current.combo = 0;
    hudPendingRef.current.health = 100;
    hudPendingRef.current.accuracy = 100;
    hudJudgementRef.current = null;
    lastHudFlushRef.current = 0;
    lastHudSlowFlushRef.current = 0;
    lastMeterSigRef.current = '';
    setUiScore(0);
    setUiCombo(0);
    setUiHp(100);
    setUiAccuracy(100);
    setUiJudgement(null);
    setIsPaused(false);
    setIsFailed(false);
    failSoundPlayedRef.current = false;
    missChainActiveRef.current = false;
    isPlayingRef.current = false;
    hasSkippedIntroRef.current = false;
    skipVisibleRef.current = false;
    setHasSkippedIntro(false);
    setIsSkipVisible(false);
    
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.currentTime = 0;
      } catch (e) {}
    }

    // Automatically scroll the browser/window up, ensuring gameplay elements, focus mode or exit buttons are prominent on mobile viewports
    try {
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        
        // Also scroll the container itself into view to ensure it clears any headers/margins
        if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
        scrollTimeoutRef.current = setTimeout(() => {
          scrollTimeoutRef.current = null;
          const containerElem = document.getElementById('gameplay-container');
          if (containerElem) {
            containerElem.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
          // Reset scroll counters just in case smooth scrolling gets blocked by iframe sandboxing policies
          document.documentElement.scrollTop = 0;
          document.body.scrollTop = 0;
        }, 150);
      }
    } catch (scrollErr) {
      console.warn('Silent fallback for scroll transition bounds:', scrollErr);
    }

  };

  return initializeGameplay;
}
