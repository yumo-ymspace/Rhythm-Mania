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

import type { HitObject, JudgementWindow, Beatmap, GameSettings, ReplayFrame, PenarBreakdown, HoldRulesVersion } from '../../../types';
import { LAZER_HOLD_RULES_VERSION, createHoldNoteState, onHoldKeyPress, resolveLazerJudgementWindow, isHoldGraceActive, resolveHoldGrace, onHoldKeyRelease, getLazerTailJudgementWindow } from '../../../ruleset/mania';
import { HOLD_TICK_RULES_VERSION, initializeHoldTailTicks, markHoldReleaseZonePressed, markHoldTailResumed, markHoldTailEngaged, markHoldStartHit, markHoldEarlyRelease, markHoldReleaseHit, advanceHoldTailTicks } from '../../../utils/holdTickRules';
import { initializeColumnJudgements, incrementColumnJudgement } from '../../../utils/performanceMetrics';
import { createHealthState, type HealthJudgementContext, applyHealthJudgement, healthToDisplayPercent } from '../../../ruleset/mania/healthProcessor';
import { countMapJudgements, computeMaxComboPortion, computeAccuracyPercent, countTotalHits, extendMaxComboPortion, getComboScoreChange, computeModMultiplier, computeTotalScore } from '../../../ruleset/mania/scoreProcessor';
import { computePenar } from '../../../utils/penar';
import { checkNotesAutonomousMisses } from '../../../ruleset/mania/autonomousMisses';
import { upperBoundReplayFrame, resetReplayCursor } from '../../../utils/replayCursor';
import type { GameplayRefs } from './useGameplayRefs';

interface UseReplaySimulationOptions {
  refs: GameplayRefs;
  beatmap: Beatmap;
  settings: GameSettings;
  replayData: ReplayFrame[];
  holdRulesVersion: HoldRulesVersion;
  activeHoldTickIntervalMs: number | undefined;
  recordHitErrorSample: (error: number) => void;
  setUiScore: (value: number) => void;
  setUiCombo: (value: number) => void;
  setUiHp: (value: number) => void;
  setUiAccuracy: (value: number) => void;
  setUiPenar: (value: PenarBreakdown | null) => void;
  setIsPaused: (value: boolean) => void;
  resetKeyCounterUi: () => void;
  judgementWindows: JudgementWindow[];
  perfectJudg: JudgementWindow;
  mehJudg: JudgementWindow;
  missJudg: JudgementWindow;
  judgementByType: Map<string, JudgementWindow>;
  initializeGameplay: () => void;
  applyJudgement: (judg: JudgementWindow, col: number, healthContext?: HealthJudgementContext, errorMs?: number) => void;
}

/** Replay / autoplay seek simulation: rebuilds the note, score and health state at a target song time. */
export function useReplaySimulation({
  refs,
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
}: UseReplaySimulationOptions) {
  const {
    notesRef,
    tickHoldsRef,
    columnNotesRef,
    columnCursorRef,
    missCursorRef,
    autoplayCursorRef,
    keysPressedRef,
    lanePressCountRef,
    activeColumnsRef,
    laneGlowRef,
    lastHitTimesRef,
    hasKeyPressedOnceRef,
    scoreStateRef,
    healthStateRef,
    totalJudgementsRef,
    maxComboPortionRef,
    penarDifficultyRef,
    hitErrorTicksRef,
    hitErrorSamplesRef,
    unstableRateAccumulatorRef,
    hudPendingRef,
    lastHudFlushRef,
    lastHudSlowFlushRef,
    lastMeterSigRef,
    lastProcessedReplayTimeRef,
    replayCursorRef,
    isPausedRef,
    autoplayHoldCountRef,
    autoplayTapReleaseRef,
    lastAutoplayTimeRef,
    simClockRef,
    audioTimeRef,
    lastSongTimeRef,
    songTimeJumpRef,
    isPlayingRef,
    wasPlayingRef,
  } = refs;

  const simulateGameToTime = (targetTimeMs: number) => {
    // 1. Reset all notes to default states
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
        releaseGraceUntil: undefined,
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
    notesRef.current.sort((a, b) => a.time - b.time);
    tickHoldsRef.current = notesRef.current.filter(
      (n) => n.type === 'hold' && n.nextTailTickTime !== undefined,
    );
    // simulateGameToTime builds brand-new note objects, so the per-column
    // views (which hold object identities) must be rebuilt and the shared
    // input cursors rewound with the miss/autoplay cursors.
    {
      const perColumn: HitObject[][] = Array.from({ length: beatmap.keyCount }, () => []);
      for (const n of notesRef.current) {
        if (n.column >= 0 && n.column < beatmap.keyCount) perColumn[n.column]?.push(n);
      }
      columnNotesRef.current = perColumn;
      columnCursorRef.current = new Array(beatmap.keyCount).fill(0);
    }
    missCursorRef.current = 0;
    autoplayCursorRef.current = 0;

    // 2. Reset keyboard arrays
    keysPressedRef.current = new Array(beatmap.keyCount).fill(false);
    lanePressCountRef.current = new Array(beatmap.keyCount).fill(0);
    activeColumnsRef.current = new Array(beatmap.keyCount).fill(false);
    laneGlowRef.current = new Array(beatmap.keyCount).fill(0);
    lastHitTimesRef.current = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
    hasKeyPressedOnceRef.current = new Array(beatmap.keyCount).fill(false);
    resetKeyCounterUi();

    // 3. Reset score tracking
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
    };
    healthStateRef.current = createHealthState(beatmap.healthDrainRate, settings.selectedMods, beatmap.notes);

    totalJudgementsRef.current = holdRulesVersion === HOLD_TICK_RULES_VERSION ? 0 : countMapJudgements(beatmap.notes);
    maxComboPortionRef.current =
      holdRulesVersion === HOLD_TICK_RULES_VERSION ? 0 : computeMaxComboPortion(totalJudgementsRef.current);

    // Keep live PENAR consistent after scrub resets; the slow flush tier
    // recomputes it from these counts on its next tick.
    scoreStateRef.current.penar = computePenar({
      starRating: penarDifficultyRef.current ? penarDifficultyRef.current.starRating : null,
      maxCombo: 0,
      mods: settings.selectedMods,
    });
    setUiPenar(scoreStateRef.current.penar);

    // Reset hit error timing ticks
    hitErrorTicksRef.current = [];
    hitErrorSamplesRef.current = [];
    unstableRateAccumulatorRef.current.reset();

    if (replayData.length === 0) {
      hudPendingRef.current.score = 0;
      hudPendingRef.current.combo = 0;
      hudPendingRef.current.health = 100;
      hudPendingRef.current.accuracy = 100;
      lastHudFlushRef.current = 0;
      lastHudSlowFlushRef.current = 0;
      lastMeterSigRef.current = '';
      setUiScore(0);
      setUiCombo(0);
      setUiHp(100);
      setUiAccuracy(100);
      return;
    }

    let simCurrentComboPortion = 0;

    // Helper functions for chronological simulation
    const simApplyJudgement = (judg: JudgementWindow, col: number, healthContext: HealthJudgementContext = 'note') => {
      const state = scoreStateRef.current;
      if (!state.columnJudgements || state.columnJudgements.length === 0) {
        state.columnJudgements = initializeColumnJudgements(beatmap.keyCount);
      }
      if (typeof col === 'number' && col >= 0) {
        incrementColumnJudgement(state.columnJudgements, col, judg.type);
      }

      if (judg.type === 'miss') {
        state.missCount++;
        state.combo = 0;
      } else {
        state.combo++;
        if (state.combo > state.maxCombo) {
          state.maxCombo = state.combo;
        }
        if (judg.type === 'perfect') state.perfectCount++;
        else if (judg.type === 'great') state.greatCount++;
        else if (judg.type === 'good') state.goodCount++;
        else if (judg.type === 'ok') state.okCount++;
        else if (judg.type === 'meh') state.mehCount++;
      }
      applyHealthJudgement(
        healthStateRef.current,
        judg.type,
        beatmap.healthDrainRate,
        healthContext,
      );
      state.health = healthToDisplayPercent(healthStateRef.current.health);

      const counts = {
        perfectCount: state.perfectCount,
        greatCount: state.greatCount,
        goodCount: state.goodCount,
        okCount: state.okCount,
        mehCount: state.mehCount,
        missCount: state.missCount,
      };
      state.accuracy = computeAccuracyPercent(counts);
      const judgedCount = countTotalHits(counts);
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION) {
        maxComboPortionRef.current = extendMaxComboPortion(
          maxComboPortionRef.current,
          totalJudgementsRef.current,
          judgedCount,
        );
        totalJudgementsRef.current = judgedCount;
      }

      simCurrentComboPortion += getComboScoreChange(judg.type, state.combo);
      const modMultiplier = computeModMultiplier(settings.selectedMods);
      state.score = computeTotalScore({
        currentComboPortion: simCurrentComboPortion,
        maxComboPortion: maxComboPortionRef.current,
        accuracyPercent: state.accuracy,
        judgedCount,
        totalJudgements: totalJudgementsRef.current,
        modMultiplier,
      });

      // Live PENAR for replay simulation also flows through the slow HUD
      // flush tier; see the live applyJudgement path above.
    };

    const simTriggerHit = (colIndex: number, frameTime: number) => {
      if (holdRulesVersion === LAZER_HOLD_RULES_VERSION) {
        const activeHold = notesRef.current.find(
          (n) => n.column === colIndex && n.type === 'hold' && n.holdRulesVersion === LAZER_HOLD_RULES_VERSION &&
            n.holdState && n.holdState.isHeadJudged && !n.holdState.isTailJudged
        );
        if (activeHold && activeHold.holdState && !activeHold.holdState.isHolding && activeHold.endTime !== undefined && frameTime < activeHold.endTime) {
          onHoldKeyPress(activeHold.holdState, frameTime, judgementWindows);
          return;
        }

        const note = notesRef.current.find(
          (n) => n.column === colIndex && (
            n.type === 'hold'
              ? (n.holdState ? !n.holdState.isHeadJudged : (!n.isHit && !n.isMissed))
              : (!n.isHit && !n.isMissed)
          )
        );
        if (!note) return;

        const missWindow = missJudg.windowMs;
        const diff = frameTime - note.time;
        if (diff < -missWindow) return;

        if (note.type === 'hold' && note.holdState) {
          const action = onHoldKeyPress(note.holdState, frameTime, judgementWindows);
          if (!action) return;

          if (action.kind === 'head_hit') {
            note.isHit = true;
            note.hitTime = frameTime;
            note.isHeadHit = true;
            const resolvedJudg = judgementByType.get(action.judgement) || perfectJudg;
            simApplyJudgement(resolvedJudg, colIndex, 'hold_head');
            recordHitErrorSample(action.errorMs);
          } else if (action.kind === 'head_miss') {
            note.isMissed = true;
            note.hitTime = frameTime;
            simApplyJudgement(missJudg, colIndex, 'hold_head');
          }
          return;
        }

        const resolvedJudgement = resolveLazerJudgementWindow(diff, judgementWindows);
        if (resolvedJudgement.type !== 'miss') {
          note.isHit = true;
          note.hitTime = frameTime;
          simApplyJudgement(resolvedJudgement, colIndex);
          recordHitErrorSample(frameTime - note.time);
        } else {
          note.isMissed = true;
          simApplyJudgement(resolvedJudgement, colIndex);
        }
        return;
      }

      const earlyReleasedHold = notesRef.current.find(
        (n) => n.column === colIndex && n.type === 'hold' && n.holdRulesVersion === HOLD_TICK_RULES_VERSION &&
          n.isHit && !n.isReleased && !n.isHoldFailed && n.earlyReleaseTime !== undefined,
      );
      if (earlyReleasedHold) {
        if (earlyReleasedHold.endTime !== undefined && frameTime >= earlyReleasedHold.endTime - missJudg.windowMs) {
          markHoldReleaseZonePressed(earlyReleasedHold, frameTime);
        } else {
          markHoldTailResumed(earlyReleasedHold, frameTime);
        }
        return;
      }
      const activeHoldAndReleased = notesRef.current.find(
        (n) => n.column === colIndex && n.type === 'hold' && n.isHit && !n.isReleased && !n.isHoldFailed && n.releaseGraceUntil !== undefined
      );
      if (activeHoldAndReleased) {
        if (isHoldGraceActive(frameTime, activeHoldAndReleased.releaseGraceUntil)) {
          activeHoldAndReleased.releaseGraceUntil = undefined;
          return;
        }
        const transition = resolveHoldGrace(activeHoldAndReleased, frameTime);
        activeHoldAndReleased.releaseGraceUntil = transition.releaseGraceUntil;
        activeHoldAndReleased.isHoldFailed = transition.isHoldFailed;
        activeHoldAndReleased.isReleased = transition.isReleased;
        simApplyJudgement(missJudg, colIndex);
      }
      const note = notesRef.current.find(
        (n) =>
          n.column === colIndex &&
          (
            (!n.isHit && !n.isMissed) ||
            (n.type === 'hold' && n.isMissed && !n.isHit && !n.isReleased && !n.isHoldFailed)
          )
      );
      if (!note) return;
      const maxWindow = missJudg.windowMs;

      if (note.type === 'hold' && note.isMissed && !note.isHit) {
        if (note.endTime && frameTime - note.endTime > maxWindow) {
          return;
        }
        if (note.endTime !== undefined && frameTime >= note.endTime - maxWindow) {
          markHoldReleaseZonePressed(note, frameTime);
          return;
        }
        note.isHit = true;
        note.hitTime = frameTime;
        markHoldTailEngaged(note, frameTime);
        return;
      }

      const diff = frameTime - note.time;
      if (diff < -maxWindow) {
        return; 
      }
      const resolvedJudgement = resolveLazerJudgementWindow(diff, judgementWindows);
      if (resolvedJudgement.type !== 'miss') {
        note.isHit = true;
        note.hitTime = frameTime;
        markHoldStartHit(note);
        simApplyJudgement(resolvedJudgement, colIndex, note.type === 'hold' ? 'hold_head' : 'note');
        recordHitErrorSample(frameTime - note.time);
      } else {
        note.isMissed = true;
        if (note.type === 'hold') {
          simApplyJudgement(resolvedJudgement, colIndex, 'hold_head');
          note.isHit = true;
          note.hitTime = frameTime;
          if (note.holdRulesVersion === HOLD_TICK_RULES_VERSION) {
            markHoldTailEngaged(note, frameTime);
          }
        } else {
          simApplyJudgement(resolvedJudgement, colIndex);
        }
      }
    };

    const simTriggerRelease = (colIndex: number, frameTime: number) => {
      if (holdRulesVersion === LAZER_HOLD_RULES_VERSION) {
        const holdNote = notesRef.current.find(
          (n) => n.column === colIndex && n.type === 'hold' && n.holdRulesVersion === LAZER_HOLD_RULES_VERSION &&
            n.holdState && n.holdState.isHeadJudged && !n.holdState.isTailJudged && n.holdState.isHolding
        );
        if (!holdNote || !holdNote.endTime || !holdNote.holdState) return;

        const action = onHoldKeyRelease(holdNote.holdState, frameTime, judgementWindows);
        if (!action) return;

        if (action.kind === 'body_break') {
          holdNote.isHoldFailed = true;
          holdNote.releaseTime = frameTime;
          holdNote.earlyReleaseTime = frameTime;
          scoreStateRef.current.combo = 0;
          if (scoreStateRef.current.comboBreakCount !== undefined) {
            scoreStateRef.current.comboBreakCount++;
          }
          applyHealthJudgement(
            healthStateRef.current,
            'miss',
            beatmap.healthDrainRate,
            'body_break',
          );
          scoreStateRef.current.health = healthToDisplayPercent(healthStateRef.current.health);
          return;
        }

        if (action.kind === 'tail_hit') {
          holdNote.isReleased = true;
          holdNote.releaseTime = frameTime;
          holdNote.isReleaseHit = true;
          holdNote.isReleaseMissed = false;
          const tailJudg = judgementByType.get(action.judgement) || missJudg;
          simApplyJudgement(tailJudg, colIndex, 'hold_tail');
          recordHitErrorSample(action.effectiveErrorMs);
          return;
        }

        if (action.kind === 'tail_miss') {
          holdNote.isReleased = true;
          holdNote.releaseTime = frameTime;
          holdNote.isReleaseHit = false;
          holdNote.isReleaseMissed = true;
          holdNote.isHoldFailed = true;
          simApplyJudgement(missJudg, colIndex, 'hold_tail');
          return;
        }
        return;
      }

      const holdNote = notesRef.current.find((n) => n.column === colIndex && n.type === 'hold' && !n.isReleased &&
        (n.holdRulesVersion === HOLD_TICK_RULES_VERSION
          ? (n.isHeadHit || n.tailEngagedTime !== undefined || n.releaseZoneArmedTime !== undefined)
          : (n.isHit && !n.isHoldFailed)));
      if (!holdNote || !holdNote.endTime) return;
      const endDiff = frameTime - holdNote.endTime;
      const graceThreshold = -missJudg.windowMs;
      const graceDuration = missJudg.windowMs;
      if (holdNote.holdRulesVersion === HOLD_TICK_RULES_VERSION) {
        if (endDiff < -missJudg.windowMs) {
          markHoldEarlyRelease(holdNote, frameTime);
          return;
        }
        holdNote.isReleased = true;
        holdNote.releaseTime = frameTime;
        const releaseJudgement = getLazerTailJudgementWindow(endDiff, judgementWindows);
        const releaseMissed = releaseJudgement.type === 'miss';
        holdNote.isReleaseMissed = releaseMissed;
        holdNote.isReleaseHit = !releaseMissed;
         if (releaseMissed) markHoldEarlyRelease(holdNote, frameTime);
        simApplyJudgement(releaseJudgement, colIndex, 'hold_tail');
        if (!releaseMissed) {
          markHoldReleaseHit(holdNote);
          recordHitErrorSample(endDiff);
        }
        return;
      }
      if (endDiff < graceThreshold) {
        holdNote.releaseTime = frameTime;
        holdNote.releaseGraceUntil = frameTime + graceDuration;
        return;
      }
      holdNote.isReleased = true;
      holdNote.releaseTime = frameTime;
      const tailJudgement = getLazerTailJudgementWindow(endDiff, judgementWindows);
      simApplyJudgement(tailJudgement, colIndex, 'hold_tail');
      if (tailJudgement.type !== 'miss') {
        recordHitErrorSample(endDiff);
      } else {
        holdNote.isHoldFailed = true;
      }
    };

    const simCheckAutonomousMisses = (currentTime: number, keysPressed?: boolean[]) => {
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION) {
        advanceHoldTailTicks(notesRef.current, currentTime, keysPressed || [], note => simApplyJudgement(missJudg, note.column));
      }
      checkNotesAutonomousMisses(
        notesRef.current,
        currentTime,
        missJudg.windowMs,
        (n, isDoubleMiss) => {
          if (isDoubleMiss) {
            simApplyJudgement(missJudg, n.column, 'hold_head');
            simApplyJudgement(missJudg, n.column, 'hold_tail');
          } else {
            simApplyJudgement(missJudg, n.column);
          }
        },
        keysPressed
      );
    };

    // Binary-search the normalized frame list for a responsive scrub start.
    const historicalFrameCount = upperBoundReplayFrame(replayData, targetTimeMs);
    let prevKeys = new Array(beatmap.keyCount).fill(false);

    for (let frameIndex = 0; frameIndex < historicalFrameCount; frameIndex++) {
      const frame = replayData[frameIndex];
      if (!frame) continue;
      // 1. Check autonomous misses at this frame time
      simCheckAutonomousMisses(frame.timeMs, prevKeys);

      // 2. Process keyboard changes
      for (let col = 0; col < beatmap.keyCount; col++) {
        const wasPressed = prevKeys[col];
        const isCurrentlyPressed = frame.keysPressed[col];
        if (!wasPressed && isCurrentlyPressed) {
          simTriggerHit(col, frame.timeMs);
        } else if (wasPressed && !isCurrentlyPressed) {
          simTriggerRelease(col, frame.timeMs);
        }
        prevKeys[col] = isCurrentlyPressed;
      }
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION) {
        advanceHoldTailTicks(notesRef.current, frame.timeMs, prevKeys, note => simApplyJudgement(missJudg, note.column));
      }
    }

    // 3. Sweep up to targetTimeMs
    simCheckAutonomousMisses(targetTimeMs, prevKeys);

    // Sync key states to the last frame if available
    const lastFrame = historicalFrameCount > 0 ? replayData[historicalFrameCount - 1] : undefined;
    if (lastFrame) {
      keysPressedRef.current = [...lastFrame.keysPressed];
      activeColumnsRef.current = [...lastFrame.keysPressed];
      lanePressCountRef.current = lastFrame.keysPressed.map((p) => (p ? 1 : 0));
    } else {
      keysPressedRef.current.fill(false);
      activeColumnsRef.current.fill(false);
      lanePressCountRef.current.fill(0);
    }

    lastProcessedReplayTimeRef.current = targetTimeMs;
    resetReplayCursor(replayCursorRef.current, replayData, targetTimeMs);
    scoreStateRef.current.progressionSamples = [{
      timeMs: Math.max(0, targetTimeMs),
      score: scoreStateRef.current.score,
      combo: scoreStateRef.current.combo,
      accuracy: scoreStateRef.current.accuracy,
    }];

    // Synchronize UI view hooks (scrub path is infrequent: flush immediately)
    hudPendingRef.current.score = scoreStateRef.current.score;
    hudPendingRef.current.combo = scoreStateRef.current.combo;
    hudPendingRef.current.health = scoreStateRef.current.health;
    hudPendingRef.current.accuracy = scoreStateRef.current.accuracy;
    lastHudFlushRef.current = 0;
    lastHudSlowFlushRef.current = 0;
    lastMeterSigRef.current = '';
    setUiScore(scoreStateRef.current.score);
    setUiCombo(scoreStateRef.current.combo);
    setUiHp(scoreStateRef.current.health);
    setUiAccuracy(scoreStateRef.current.accuracy);
  };

  const simulateAutoplayToTime = (targetTimeMs: number) => {
    const wasPaused = isPausedRef.current;
    initializeGameplay();
    setIsPaused(wasPaused);
    isPausedRef.current = wasPaused;

    const boundedTime = Math.max(0, Math.min(targetTimeMs, beatmap.duration * 1000));
    for (const note of notesRef.current) {
      if (note.time <= boundedTime) {
        note.isHit = true;
        note.hitTime = note.time;
        markHoldStartHit(note);
        if (note.holdState) {
          note.holdState.isHeadJudged = true;
          note.holdState.headJudgement = 'perfect';
          note.holdState.isHolding = true;
        }
        applyJudgement(perfectJudg, note.column);
      }
      if (
        note.type === 'hold' &&
        note.endTime !== undefined &&
        note.endTime <= boundedTime
      ) {
        note.isReleased = true;
        note.releaseTime = note.endTime;
        markHoldReleaseHit(note);
        if (note.holdState) {
          note.holdState.isTailJudged = true;
          note.holdState.tailJudgement = 'perfect';
          note.holdState.isHolding = false;
          note.holdState.isComplete = true;
        }
        applyJudgement(perfectJudg, note.column);
      }
    }

    advanceHoldTailTicks(
      notesRef.current,
      boundedTime,
      new Array(beatmap.keyCount).fill(true),
      note => applyJudgement(missJudg, note.column),
    );

    // Single O(n) pass instead of O(keys*n) `.some` per column.
    {
      const holdingByColumn = new Array(beatmap.keyCount).fill(false);
      for (const note of notesRef.current) {
        if (note.type === 'hold' && note.isHit && !note.isReleased && !note.isHoldFailed) {
          if (note.column >= 0 && note.column < beatmap.keyCount) holdingByColumn[note.column] = true;
        }
      }
      // Rebuild the incremental hold refcounts so the per-frame autoplay
      // maintenance keeps seek-restored holds lit (taps never persist).
      const rebuiltCounts = new Array(beatmap.keyCount).fill(0);
      for (const note of notesRef.current) {
        if (note.type !== 'hold') continue;
        if (note.endTime !== undefined && note.endTime <= boundedTime) continue;
        const holding = note.holdState
          ? (note.holdState.isHolding && !note.holdState.isTailJudged)
          : (note.isHit && !note.isReleased && !note.isHoldFailed);
        if (holding && note.column >= 0 && note.column < beatmap.keyCount) {
          rebuiltCounts[note.column] = (rebuiltCounts[note.column] || 0) + 1;
        }
      }
      autoplayHoldCountRef.current = rebuiltCounts;
      autoplayTapReleaseRef.current = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
      lastAutoplayTimeRef.current = boundedTime;
      simClockRef.current.reset(boundedTime);
      for (let col = 0; col < beatmap.keyCount; col++) {
        keysPressedRef.current[col] = holdingByColumn[col];
        activeColumnsRef.current[col] = holdingByColumn[col];
      }
    }

    audioTimeRef.current = boundedTime;
    lastSongTimeRef.current = boundedTime;
    songTimeJumpRef.current = true;
    isPlayingRef.current = wasPlayingRef.current;
    hudPendingRef.current.score = scoreStateRef.current.score;
    hudPendingRef.current.combo = scoreStateRef.current.combo;
    hudPendingRef.current.health = scoreStateRef.current.health;
    hudPendingRef.current.accuracy = scoreStateRef.current.accuracy;
    lastHudFlushRef.current = 0;
    lastHudSlowFlushRef.current = 0;
    lastMeterSigRef.current = '';
    setUiScore(scoreStateRef.current.score);
    setUiCombo(scoreStateRef.current.combo);
    setUiHp(scoreStateRef.current.health);
    setUiAccuracy(scoreStateRef.current.accuracy);
  };

  return { simulateGameToTime, simulateAutoplayToTime };
}
