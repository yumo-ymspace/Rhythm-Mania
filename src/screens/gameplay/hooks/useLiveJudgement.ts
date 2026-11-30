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

import type { HitObject, JudgementWindow, Beatmap, GameSettings, HoldRulesVersion } from '../../../types';
import { isFullySettled, isHeadOpenV3, isEarlyReleasedOpen, isGraceOpen, isHittableOpen, isHoldingOpen, isActiveHoldOpen } from '../input/notePredicates';
import { LAZER_HOLD_RULES_VERSION, onHoldKeyPress, resolveLazerJudgementWindow, isHoldGraceActive, resolveHoldGrace, onHoldKeyRelease, getLazerTailJudgementWindow } from '../../../ruleset/mania';
import { mainAudio } from '../../../audio/AudioEngine';
import { markHoldReleaseZonePressed, markHoldTailResumed, markHoldTailEngaged, markHoldStartHit, HOLD_TICK_RULES_VERSION, markHoldEarlyRelease, markHoldReleaseHit } from '../../../utils/holdTickRules';
import { applyHealthJudgement, healthToDisplayPercent, type HealthJudgementContext, checkAccuracyChallengeFail } from '../../../ruleset/mania/healthProcessor';
import { initializeColumnJudgements, incrementColumnJudgement } from '../../../utils/performanceMetrics';
import { computeAccuracyPercent, countTotalHits, extendMaxComboPortion, getComboScoreChange, computeModMultiplier, computeTotalScore } from '../../../ruleset/mania/scoreProcessor';
import type { GameplayRefs } from './useGameplayRefs';

interface UseLiveJudgementOptions {
  refs: GameplayRefs;
  beatmap: Beatmap;
  settings: GameSettings;
  holdRulesVersion: HoldRulesVersion;
  readGameplayTime: () => number;
  recordHitErrorSample: (error: number) => void;
  setIsFailed: (value: boolean) => void;
  isReplayMode: boolean;
  playFailSoundOnce: () => void;
  handleJudgementSfx: (judgType: string) => void;
  judgementWindows: JudgementWindow[];
  perfectJudg: JudgementWindow;
  missJudg: JudgementWindow;
  judgementByType: Map<string, JudgementWindow>;
}

/** Live judgement: resolves key presses and releases against the notes (hit windows, holds, grace) and applies score, combo and health. */
export function useLiveJudgement({
  refs,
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
}: UseLiveJudgementOptions) {
  const {
    columnNotesRef,
    notesRef,
    columnCursorRef,
    audioTimeRef,
    hitErrorTicksRef,
    hitErrorTickIdRef,
    scoreStateRef,
    lastHudFlushRef,
    isPlayingRef,
    isPausedRef,
    healthStateRef,
    hudPendingRef,
    videoRef,
    adaptiveSpeedAvgErrorRef,
    maxComboPortionRef,
    totalJudgementsRef,
    currentComboPortionRef,
    cachedModsRef,
    cachedModMultiplierRef,
    currentJudgementRef,
    hudJudgementRef,
    lastHitTimesRef,
  } = refs;

  // Judgement scoring evaluator. explicitTime is the corrected event-time
  // audio clock; falls back to the last render-loop time for rAF-driven callers.
  // Per-column head lookup: the lane list is time-sorted, so advance the
  // cursor past fully-settled notes and scan only a small window. The cursor
  // is shared across head/active-hold/grace/release searches, so settling
  // must be predicate-independent. Falls back to a
  // full scan when holds resolve out of order (re-press, grace, salvage).
  const findEarliestInColumn = (
    colIndex: number,
    isHeadOpen: (n: HitObject) => boolean,
  ): HitObject | undefined => {
    const lane = columnNotesRef.current[colIndex];
    if (!lane || lane.length === 0) {
      return notesRef.current.find((n) => n.column === colIndex && isHeadOpen(n));
    }
    let cursor = columnCursorRef.current[colIndex] || 0;
    if (cursor < 0) cursor = 0;
    if (cursor > lane.length) cursor = lane.length;
    // Settle the cursor past notes that are fully resolved for EVERY lookup,
    // never just "not open for this predicate". The same cursor is shared by
    // head, active-hold, grace, and release searches; advancing past a note
    // that is still hittable for another predicate (e.g. skipping unjudged
    // taps while searching for an active hold) desyncs the lane so presses
    // select a far-future note, read as too-early, and are ignored while the
    // imminent note times out as a miss. Holds with an open tail stay pinned
    // so re-presses still find them.
    let settledNote = lane[cursor];
    while (settledNote && isFullySettled(settledNote)) {
      cursor++;
      settledNote = lane[cursor];
    }
    columnCursorRef.current[colIndex] = cursor;
    // Bounded window first (covers chords + near neighbours without O(n)).
    const windowEnd = Math.min(lane.length, cursor + 16);
    for (let i = cursor; i < windowEnd; i++) {
      const candidate = lane[i];
      if (candidate && isHeadOpen(candidate)) return candidate;
    }
    // Out-of-order fallback: an earlier hold may have reopened, or the target
    // sits beyond the window on very dense lanes.
    for (let i = 0; i < cursor; i++) {
      const candidate = lane[i];
      if (candidate && isHeadOpen(candidate)) return candidate;
    }
    for (let i = windowEnd; i < lane.length; i++) {
      const candidate = lane[i];
      if (candidate && isHeadOpen(candidate)) return candidate;
    }
    return undefined;
  };
  const triggerHitEvent = (colIndex: number, explicitTime?: number) => {
    const playTime = typeof explicitTime === 'number' && Number.isFinite(explicitTime)
      ? explicitTime
      : audioTimeRef.current;

    // Version 3 Lazer hold rules
    if (holdRulesVersion === LAZER_HOLD_RULES_VERSION) {
      // 1. Check if an in-progress hold in this column is being re-pressed mid-body
      const activeHold = findEarliestInColumn(
        colIndex,
        (n) => n.type === 'hold' && n.holdRulesVersion === LAZER_HOLD_RULES_VERSION &&
          !!n.holdState && n.holdState.isHeadJudged && !n.holdState.isTailJudged,
      ) ?? notesRef.current.find(
        (n) => n.column === colIndex && n.type === 'hold' && n.holdRulesVersion === LAZER_HOLD_RULES_VERSION &&
          n.holdState && n.holdState.isHeadJudged && !n.holdState.isTailJudged
      );
      if (activeHold && activeHold.holdState && !activeHold.holdState.isHolding && activeHold.endTime !== undefined && playTime < activeHold.endTime) {
        onHoldKeyPress(activeHold.holdState, playTime, judgementWindows);
        return;
      }

      // 2. Find earliest unjudged note in column (or hold note whose head is unjudged)
      const note = findEarliestInColumn(colIndex, isHeadOpenV3) ?? notesRef.current.find(
        (n) => n.column === colIndex && isHeadOpenV3(n)
      );

      if (!note) return;

      const missWindow = missJudg.windowMs;
      const diff = playTime - note.time;

      if (diff < -missWindow) {
        return;
      }

      if (note.type === 'hold' && note.holdState) {
        const action = onHoldKeyPress(note.holdState, playTime, judgementWindows);
        if (!action) return;

        if (action.kind === 'head_hit') {
          note.isHit = true;
          note.hitTime = playTime;
          note.isHeadHit = true;

          const resolvedJudg = judgementByType.get(action.judgement) || perfectJudg;
          applyJudgement(resolvedJudg, colIndex);
          mainAudio.playBeatmapHitsound(note.hitSound, note.hitSample?.filename);

          const hitError = action.errorMs;
          recordHitErrorSample(hitError);

          let tickColor = '#3b82f6';
          if (action.judgement === 'perfect' || action.judgement === 'great') {
            tickColor = '#3b82f6';
          } else if (action.judgement === 'good') {
            tickColor = '#4ade80';
          } else if (action.judgement === 'ok') {
            tickColor = '#fb923c';
          } else if (action.judgement === 'meh') {
            tickColor = '#facc15';
          }

          hitErrorTicksRef.current.push({
            id: `tick-${++hitErrorTickIdRef.current}`,
            error: hitError,
            timestamp: Date.now(),
            color: tickColor
          });
        } else if (action.kind === 'head_miss') {
          note.isMissed = true;
          note.hitTime = playTime;
          applyJudgement(missJudg, colIndex);
        }
        return;
      }

      const resolvedJudgement = resolveLazerJudgementWindow(diff, judgementWindows);
      if (resolvedJudgement.type !== 'miss') {
        note.isHit = true;
        note.hitTime = playTime;
        applyJudgement(resolvedJudgement, colIndex, 'note', playTime - note.time);
        mainAudio.playBeatmapHitsound(note.hitSound, note.hitSample?.filename);

        const hitError = playTime - note.time;
        recordHitErrorSample(hitError);

        let tickColor = '#3b82f6';
        if (resolvedJudgement.type === 'perfect' || resolvedJudgement.type === 'great') {
          tickColor = '#3b82f6';
        } else if (resolvedJudgement.type === 'good') {
          tickColor = '#4ade80';
        } else if (resolvedJudgement.type === 'ok') {
          tickColor = '#fb923c';
        } else if (resolvedJudgement.type === 'meh') {
          tickColor = '#facc15';
        }

        hitErrorTicksRef.current.push({
          id: `tick-${++hitErrorTickIdRef.current}`,
          error: hitError,
          timestamp: Date.now(),
          color: tickColor
        });
      } else {
        note.isMissed = true;
        applyJudgement(resolvedJudgement, colIndex);
      }
      return;
    }

    const earlyReleasedHold = findEarliestInColumn(colIndex, isEarlyReleasedOpen) ??
      notesRef.current.find((n) => n.column === colIndex && isEarlyReleasedOpen(n));
    if (earlyReleasedHold) {
      if (earlyReleasedHold.endTime !== undefined && playTime >= earlyReleasedHold.endTime - missJudg.windowMs) {
        markHoldReleaseZonePressed(earlyReleasedHold, playTime);
      } else {
        markHoldTailResumed(earlyReleasedHold, playTime);
      }
      return;
    }
    
    // Check if we are currently in a grace period for a hold note in this column
    const activeHoldAndReleased = findEarliestInColumn(colIndex, isGraceOpen) ??
      notesRef.current.find((n) => n.column === colIndex && isGraceOpen(n));
    if (activeHoldAndReleased) {
      if (isHoldGraceActive(playTime, activeHoldAndReleased.releaseGraceUntil)) {
        activeHoldAndReleased.releaseGraceUntil = undefined;
        return;
      }
      const transition = resolveHoldGrace(activeHoldAndReleased, playTime);
      activeHoldAndReleased.releaseGraceUntil = transition.releaseGraceUntil;
      activeHoldAndReleased.isHoldFailed = transition.isHoldFailed;
      activeHoldAndReleased.isReleased = transition.isReleased;
      applyJudgement(missJudg, colIndex);
    }

    // Find earliest hittable note, or a head-missed LN that can still be salvaged for the tail
    const note = findEarliestInColumn(colIndex, isHittableOpen) ?? notesRef.current.find(
      (n) => n.column === colIndex && isHittableOpen(n)
    );
    
    if (!note) return;

    const missWindow = missJudg.windowMs;

    // Head already missed: pressing during the body/tail engages the LN for end scoring only
    if (note.type === 'hold' && note.isMissed && !note.isHit) {
      if (note.endTime && playTime - note.endTime > missWindow) {
        return;
      }
      if (note.endTime !== undefined && playTime >= note.endTime - missWindow) {
        markHoldReleaseZonePressed(note, playTime);
        return;
      }
      note.isHit = true;
      note.hitTime = playTime;
      markHoldTailEngaged(note, playTime);
      return;
    }

    // Absolute distance in timeline
    const diff = playTime - note.time;

    // The note must fall within the maximum allowable window (Bad/Miss window boundary)
    const maxWindow = missWindow;
    
    // If the note is too early to even register, disregard inputs
    if (diff < -maxWindow) {
      return; 
    }

    // Assign judgement
    const resolvedJudgement = resolveLazerJudgementWindow(diff, judgementWindows);

    if (resolvedJudgement.type !== 'miss') {
      // Registrations
      note.isHit = true;
      note.hitTime = playTime;
      markHoldStartHit(note);
      
      applyJudgement(resolvedJudgement, colIndex, note.type === 'hold' ? 'hold_head' : 'note', playTime - note.time);
      mainAudio.playBeatmapHitsound(note.hitSound, note.hitSample?.filename);

      // Calculate and store Hit Error details for timing feedback meter
      const hitError = playTime - note.time;
      recordHitErrorSample(hitError);

      let tickColor = '#3b82f6'; // Default great blue
      if (resolvedJudgement.type === 'perfect' || resolvedJudgement.type === 'great') {
        tickColor = '#3b82f6'; // Blue for 300 range
        } else if (resolvedJudgement.type === 'good') {
          tickColor = '#4ade80'; // Green for Good
        } else if (resolvedJudgement.type === 'ok') {
          tickColor = '#fb923c'; // Orange for Ok
        } else if (resolvedJudgement.type === 'meh') {
          tickColor = '#facc15'; // Yellow for Meh
        }
      
      hitErrorTicksRef.current.push({
        id: `tick-${++hitErrorTickIdRef.current}`,
        error: hitError,
        timestamp: Date.now(),
        color: tickColor
      });
    } else {
      // Tap in miss band (meh < |err| <= miss): head miss only; holds stay alive for tail salvage
      note.isMissed = true;
      if (note.type === 'hold') {
        applyJudgement(resolvedJudgement, colIndex, 'hold_head'); // Head miss only
        note.isHit = true; // Engage body/tail while key is down
        note.hitTime = playTime;
        if (note.holdRulesVersion === HOLD_TICK_RULES_VERSION) {
          markHoldTailEngaged(note, playTime);
        }
      } else {
        applyJudgement(resolvedJudgement, colIndex);
      }
    }
  };

  const triggerReleaseEvent = (colIndex: number, explicitTime?: number) => {
    const playTime = typeof explicitTime === 'number' && Number.isFinite(explicitTime)
      ? explicitTime
      : audioTimeRef.current;

    // Version 3 Lazer hold release rules:
    if (holdRulesVersion === LAZER_HOLD_RULES_VERSION) {
      const holdNote = findEarliestInColumn(colIndex, isHoldingOpen) ??
        notesRef.current.find((n) => n.column === colIndex && isHoldingOpen(n));

      if (!holdNote || !holdNote.endTime || !holdNote.holdState) return;

      const action = onHoldKeyRelease(holdNote.holdState, playTime, judgementWindows);
      if (!action) return;

      if (action.kind === 'body_break') {
        holdNote.isHoldFailed = true;
        holdNote.releaseTime = playTime;
        holdNote.earlyReleaseTime = playTime;
        scoreStateRef.current.combo = 0;
        if (scoreStateRef.current.comboBreakCount !== undefined) {
          scoreStateRef.current.comboBreakCount++;
        }
        // Route through the fast HUD queue; force the next rAF tick to flush
        // so the combo break surfaces without per-event reconciliation.
        // (Pending HP is synced below after the health judgement.)
        lastHudFlushRef.current = 0;
        if ((settings.selectedMods || []).includes('MU') && isPlayingRef.current && !isPausedRef.current) {
          mainAudio.setVolumes(settings.musicVolume, settings.hitsoundVolume, settings.masterVolume);
        }
        const justFailed = applyHealthJudgement(
          healthStateRef.current,
          'miss',
          beatmap.healthDrainRate,
          'body_break',
        );
        scoreStateRef.current.health = healthToDisplayPercent(healthStateRef.current.health);
        // Route through the fast HUD queue; force the next rAF tick to flush
        // so the combo break surfaces without per-event reconciliation.
        hudPendingRef.current.combo = 0;
        hudPendingRef.current.health = scoreStateRef.current.health;
        lastHudFlushRef.current = 0;
        if (justFailed && !isReplayMode) {
          scoreStateRef.current.failed = true;
          isPlayingRef.current = false;
          setIsFailed(true);
          mainAudio.pause();
          if (videoRef.current) {
            try { videoRef.current.pause(); } catch (e) {}
          }
          playFailSoundOnce();
        }
        handleJudgementSfx('miss');
        return;
      }

      if (action.kind === 'tail_hit') {
        holdNote.isReleased = true;
        holdNote.releaseTime = playTime;
        holdNote.isReleaseHit = true;
        holdNote.isReleaseMissed = false;

        const tailJudg = judgementByType.get(action.judgement) || missJudg;
        applyJudgement(tailJudg, colIndex, 'hold_tail', action.effectiveErrorMs);
        recordHitErrorSample(action.effectiveErrorMs);
        mainAudio.playBeatmapHitsound(holdNote.hitSound, holdNote.hitSample?.filename);

        let tickColor = '#3b82f6';
        if (action.judgement === 'perfect' || action.judgement === 'great') {
          tickColor = '#3b82f6';
        } else if (action.judgement === 'good') {
          tickColor = '#4ade80';
        } else if (action.judgement === 'ok') {
          tickColor = '#fb923c';
        } else if (action.judgement === 'meh') {
          tickColor = '#facc15';
        }

        hitErrorTicksRef.current.push({
          id: `tick-${++hitErrorTickIdRef.current}`,
          error: action.effectiveErrorMs,
          timestamp: Date.now(),
          color: tickColor
        });

        return;
      }

      if (action.kind === 'tail_miss') {
        holdNote.isReleased = true;
        holdNote.releaseTime = playTime;
        holdNote.isReleaseHit = false;
        holdNote.isReleaseMissed = true;
        holdNote.isHoldFailed = true;
        applyJudgement(missJudg, colIndex, 'hold_tail');
        return;
      }

      return;
    }
    
    // Find active hold note currently marked "Hit" but not yet "Released" or "HoldFailed"
    const holdNote = findEarliestInColumn(colIndex, isActiveHoldOpen) ??
      notesRef.current.find((n) => n.column === colIndex && isActiveHoldOpen(n));
    
    if (!holdNote || !holdNote.endTime) return;

    const endDiff = playTime - holdNote.endTime;
    const graceThreshold = -missJudg.windowMs;
    const graceDuration = missJudg.windowMs;

    if (holdNote.holdRulesVersion === HOLD_TICK_RULES_VERSION) {
      if (endDiff < -missJudg.windowMs) {
        markHoldEarlyRelease(holdNote, playTime);
        return;
      }
      holdNote.isReleased = true;
      holdNote.releaseTime = playTime;
      const releaseJudgement = getLazerTailJudgementWindow(endDiff, judgementWindows);
      const releaseMissed = releaseJudgement.type === 'miss';
      holdNote.isReleaseMissed = releaseMissed;
      holdNote.isReleaseHit = !releaseMissed;
       if (releaseMissed) markHoldEarlyRelease(holdNote, playTime);
      applyJudgement(releaseJudgement, colIndex, 'hold_tail', endDiff);
      if (!releaseMissed) {
        markHoldReleaseHit(holdNote);
        recordHitErrorSample(endDiff);
        mainAudio.playBeatmapHitsound(holdNote.hitSound, holdNote.hitSample?.filename);
      }
      return;
    }

    // If released prematurely: trigger a grace re-key window
    if (endDiff < graceThreshold) {
      holdNote.releaseTime = playTime;
      holdNote.releaseGraceUntil = playTime + graceDuration; // derived grace window
      return;
    }

    // Otherwise, they are releasing near the end (normal release window evaluation)
    holdNote.isReleased = true;
    holdNote.releaseTime = playTime;
    const tailJudgement = getLazerTailJudgementWindow(endDiff, judgementWindows);
    applyJudgement(tailJudgement, colIndex, 'hold_tail');
    if (tailJudgement.type !== 'miss') {
      recordHitErrorSample(endDiff);
      mainAudio.playBeatmapHitsound(holdNote.hitSound, holdNote.hitSample?.filename);
    } else {
      holdNote.isHoldFailed = true;
    }
  };

  // Score counter math accumulator
  const applyJudgement = (
    judg: JudgementWindow,
    col: number,
    healthContext: HealthJudgementContext = 'note',
    errorMs?: number,
  ) => {
    const state = scoreStateRef.current;
    if (!state.columnJudgements || state.columnJudgements.length === 0) {
      state.columnJudgements = initializeColumnJudgements(beatmap.keyCount);
    }
    if (typeof col === 'number' && col >= 0) {
      incrementColumnJudgement(state.columnJudgements, col, judg.type);
    }

    if (errorMs !== undefined && (settings.selectedMods || []).includes('AS') && Math.abs(errorMs) < 500) {
      adaptiveSpeedAvgErrorRef.current = adaptiveSpeedAvgErrorRef.current * 0.8 + errorMs * 0.2;
    }

    // Upgrades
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

    // osu!(lazer) ManiaHealthProcessor: health 0..1, no passive drain
    const justFailed = applyHealthJudgement(
      healthStateRef.current,
      judg.type,
      beatmap.healthDrainRate,
      healthContext,
    );
    state.health = healthToDisplayPercent(healthStateRef.current.health);

    if (justFailed && !isReplayMode) {
      state.failed = true;
      isPlayingRef.current = false;
      setIsFailed(true);
      mainAudio.pause();
      if (videoRef.current) {
        try { videoRef.current.pause(); } catch (e) {}
      }
    }

    // osu!lazer mania accuracy (Perfect=305) + standardised total score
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
    if (checkAccuracyChallengeFail(healthStateRef.current, state.accuracy, judgedCount)) {
      state.health = healthToDisplayPercent(healthStateRef.current.health);
      if (!isReplayMode) {
        state.failed = true;
        isPlayingRef.current = false;
        setIsFailed(true);
        mainAudio.pause();
        if (videoRef.current) {
          try { videoRef.current.pause(); } catch (e) {}
        }
      }
    }

    // Fail sting once per run; miss tick only for the first miss of a chain.
    if (state.failed) playFailSoundOnce();
    handleJudgementSfx(judg.type);

    if (holdRulesVersion === HOLD_TICK_RULES_VERSION) {
      maxComboPortionRef.current = extendMaxComboPortion(
        maxComboPortionRef.current,
        totalJudgementsRef.current,
        judgedCount,
      );
      totalJudgementsRef.current = judgedCount;
    }
    currentComboPortionRef.current += getComboScoreChange(judg.type, state.combo);
    const selectedMods = settings.selectedMods;
    let modMultiplier: number;
    if (cachedModsRef.current === selectedMods && selectedMods !== undefined) {
      modMultiplier = cachedModMultiplierRef.current;
    } else {
      modMultiplier = computeModMultiplier(selectedMods);
      cachedModsRef.current = selectedMods;
      cachedModMultiplierRef.current = modMultiplier;
    }
    state.score = computeTotalScore({
      currentComboPortion: currentComboPortionRef.current,
      maxComboPortion: maxComboPortionRef.current,
      accuracyPercent: state.accuracy,
      judgedCount,
      totalJudgements: totalJudgementsRef.current,
      modMultiplier,
    });

    // Live PENAR is refreshed at the slow tier by the HUD flush loop reusing the
    // cached chart difficulty; per-judgement PP would waste frame budget.

    // Muted (MU) mod: fade audio as combo builds, restore on break/miss
    const muMods = settings.selectedMods;
    let isMutedMod = false;
    if (muMods) {
      for (let i = 0; i < muMods.length; i++) {
        if (muMods[i] === 'MU') { isMutedMod = true; break; }
      }
    }
    if (isMutedMod && isPlayingRef.current && !isPausedRef.current) {
      const muteFactor = Math.max(0, 1 - state.combo / 30);
      mainAudio.setVolumes(settings.musicVolume * muteFactor, settings.hitsoundVolume, settings.masterVolume);
    }

    // Update canvas visual trackers (no React setState here — the rAF loop
    // flushes hudPendingRef at the fast tier so input never waits on reconciliation).
    const now = Date.now();
    currentJudgementRef.current = {
      text: judg.name,
      color: judg.color,
      time: now,
      size: 1.4 // trigger pulse size scaling
    };
    hudPendingRef.current.score = state.score;
    hudPendingRef.current.combo = state.combo;
    hudPendingRef.current.health = state.health;
    hudPendingRef.current.accuracy = state.accuracy;
    hudJudgementRef.current = { text: judg.name, color: judg.color, time: now, judgementType: judg.type };
    if (judg.type !== 'miss' && typeof col === 'number' && col >= 0) {
      if (lastHitTimesRef.current.length !== beatmap.keyCount) {
        lastHitTimesRef.current = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
      }
      lastHitTimesRef.current[col] = readGameplayTime();
    }
    // A miss/combo-break or fail must surface immediately even between flushes.
    if (judg.type === 'miss' || state.failed || state.combo === 0) {
      lastHudFlushRef.current = 0;
    }
  };

  return { triggerHitEvent, triggerReleaseEvent, applyJudgement };
}
