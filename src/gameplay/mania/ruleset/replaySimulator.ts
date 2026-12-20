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

import type { Beatmap, HitObject, JudgementWindow, ReplayFrame, ScoreState } from '../../../types';
import { getDifficultyMultiplier, getJudgementWindows, getSpeedMultiplier, isClassicMod } from './hitWindows';
import {
  createHoldNoteState,
  LAZER_HOLD_RULES_VERSION,
  missHoldHead,
  missHoldTail,
  onHoldKeyPress,
  onHoldKeyRelease,
  autoReleaseHoldTail,
  TAIL_RELEASE_WINDOW_LENIENCE,
} from './holdNote';
import { applyBeatmapMods, isNoReleaseMod } from './beatmapMods';
import {
  computeAccuracyPercent,
  computeMaxComboPortion,
  computeModMultiplier,
  computeTotalScore,
  countMapJudgements,
  countTotalHits,
  getComboScoreChange,
} from './scoreProcessor';
import {
  createHealthState,
  applyHealthJudgement,
  checkAccuracyChallengeFail,
  healthToDisplayPercent,
  type HealthJudgementContext,
} from './healthProcessor';
import { resolveLazerJudgementWindow } from './judgementTiming';
import { normalizeReplayFrames, upperBoundReplayFrame } from '../../../utils/replays/replayCursor';
import { incrementColumnJudgement, initializeColumnJudgements } from '../../../utils/scoring/performanceMetrics';

export interface SimulateReplayOptions {
  beatmap: Beatmap;
  replayFrames: ReplayFrame[];
  targetTimeMs?: number;
  selectedMods?: string[] | undefined;
}

export interface SimulateReplayResult {
  scoreState: ScoreState;
  notes: HitObject[];
  hitErrorSamples: number[];
  finalTimeMs: number;
}

export function simulateManiaReplay(options: SimulateReplayOptions): SimulateReplayResult {
  const {
    beatmap,
    replayFrames,
    targetTimeMs: rawTargetTime,
    selectedMods = [],
  } = options;

  const activeBeatmap = applyBeatmapMods(beatmap, selectedMods);
  const isNoRelease = isNoReleaseMod(selectedMods);
  const keyCount = activeBeatmap.keyCount || 4;
  const od = activeBeatmap.overallDifficulty ?? 8;
  const healthDrainRate = activeBeatmap.healthDrainRate ?? 5;
  const isClassic = isClassicMod(selectedMods);
  const difficultyMultiplier = getDifficultyMultiplier(selectedMods);
  // Lazer Classic branch still uses totalMultiplier = speed / difficulty.
  const speedMultiplier = getSpeedMultiplier(selectedMods);
  const judgementWindows = getJudgementWindows(od, difficultyMultiplier, speedMultiplier, isClassic);

  const perfectJudg = judgementWindows.find((w) => w.type === 'perfect') || judgementWindows[0];
  const mehJudg = judgementWindows.find((w) => w.type === 'meh') || judgementWindows[judgementWindows.length - 2];
  const missJudg = judgementWindows.find((w) => w.type === 'miss') || judgementWindows[judgementWindows.length - 1];
  if (!perfectJudg || !mehJudg || !missJudg) {
    throw new Error('simulateReplay requires perfect, meh, and miss judgement windows');
  }

  // Initialize notes
  const notes: HitObject[] = (activeBeatmap.notes || []).map((note) => {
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
      holdRulesVersion: LAZER_HOLD_RULES_VERSION,
      hitTime: undefined,
      releaseTime: undefined,
      releaseGraceUntil: undefined,
    };

    if (playNote.type === 'hold') {
      playNote.holdState = createHoldNoteState({
        id: playNote.id,
        startTime: playNote.time,
        endTime: playNote.endTime ?? playNote.time,
        column: playNote.column,
      });
    }

    return playNote;
  });

  const columnJudgements = initializeColumnJudgements(keyCount);

  const scoreState: ScoreState = {
    score: 0,
    combo: 0,
    maxCombo: 0,
    comboBreakCount: 0,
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
    columnJudgements,
  };

  let totalJudgements = countMapJudgements(beatmap.notes);
  let maxComboPortion = computeMaxComboPortion(totalJudgements);
  let currentComboPortion = 0;
  const hitErrorSamples: number[] = [];
  const healthState = createHealthState(healthDrainRate, selectedMods, activeBeatmap.notes);

  const applyJudgement = (judg: JudgementWindow, col: number, healthContext: HealthJudgementContext = 'note') => {
    if (col >= 0 && col < columnJudgements.length) {
      incrementColumnJudgement(columnJudgements, col, judg.type);
    }

    if (judg.type === 'miss') {
      scoreState.missCount++;
      scoreState.combo = 0;
    } else {
      scoreState.combo++;
      if (scoreState.combo > scoreState.maxCombo) {
        scoreState.maxCombo = scoreState.combo;
      }
      if (judg.type === 'perfect') scoreState.perfectCount++;
      else if (judg.type === 'great') scoreState.greatCount++;
      else if (judg.type === 'good') scoreState.goodCount++;
      else if (judg.type === 'ok') scoreState.okCount++;
      else if (judg.type === 'meh') scoreState.mehCount++;
    }

    applyHealthJudgement(healthState, judg.type, healthDrainRate, healthContext);
    scoreState.health = healthToDisplayPercent(healthState.health);
    scoreState.failed = healthState.failed;

    const counts = {
      perfectCount: scoreState.perfectCount,
      greatCount: scoreState.greatCount,
      goodCount: scoreState.goodCount,
      okCount: scoreState.okCount,
      mehCount: scoreState.mehCount,
      missCount: scoreState.missCount,
    };
    scoreState.accuracy = computeAccuracyPercent(counts);
    const judgedCount = countTotalHits(counts);

    if (checkAccuracyChallengeFail(healthState, scoreState.accuracy, judgedCount)) {
      scoreState.health = healthToDisplayPercent(healthState.health);
      scoreState.failed = healthState.failed;
    }


    currentComboPortion += getComboScoreChange(judg.type, scoreState.combo);
    const modMultiplier = computeModMultiplier(selectedMods);
    scoreState.score = computeTotalScore({
      currentComboPortion,
      maxComboPortion,
      accuracyPercent: scoreState.accuracy,
      judgedCount,
      totalJudgements,
      modMultiplier,
    });
  };

  const normalizedReplay = normalizeReplayFrames(replayFrames, keyCount);
  const endTimeMs = rawTargetTime !== undefined
    ? rawTargetTime
    : (normalizedReplay.length > 0 ? (normalizedReplay[normalizedReplay.length - 1]?.timeMs ?? 0) + 1000 : (beatmap.duration || 10) * 1000);

  const checkAutonomousMisses = (currentTime: number) => {
    notes.forEach((n) => {
      if (n.type === 'hold' && n.holdState) {
        if (!n.holdState.isHeadJudged && currentTime - n.time > missJudg.windowMs) {
          missHoldHead(n.holdState, n.time + missJudg.windowMs);
          n.isMissed = true;
          applyJudgement(missJudg, n.column, 'hold_head');
        }
        if (isNoRelease && n.holdState.isHolding && !n.holdState.isTailJudged && n.endTime !== undefined && currentTime >= n.endTime) {
          const action = autoReleaseHoldTail(n.holdState, judgementWindows);
          if (action?.kind === 'tail_hit') {
            n.isReleased = true;
            n.releaseTime = n.endTime;
            n.isReleaseHit = true;
            n.isReleaseMissed = false;
            const tailJudg = judgementWindows.find((w) => w.type === action.judgement) || missJudg;
            applyJudgement(tailJudg, n.column, 'hold_tail');
            hitErrorSamples.push(action.effectiveErrorMs);
          }
        }
        if (!n.holdState.isTailJudged && n.holdState.isHeadJudged && n.endTime !== undefined && currentTime > n.endTime + missJudg.windowMs * TAIL_RELEASE_WINDOW_LENIENCE) {
          missHoldTail(n.holdState, currentTime);
          n.isReleased = true;
          n.isReleaseMissed = true;
          n.isHoldFailed = true;
          applyJudgement(missJudg, n.column, 'hold_tail');
        }
        return;
      }
      if (!n.isHit && !n.isMissed && currentTime - n.time > missJudg.windowMs) {
        n.isMissed = true;
        applyJudgement(missJudg, n.column);
      }
    });
  };
  const triggerHit = (colIndex: number, frameTime: number) => {
    const activeHold = notes.find((n) => n.column === colIndex && n.type === 'hold' && n.holdState?.isHeadJudged && !n.holdState.isTailJudged);
    if (activeHold?.holdState && !activeHold.holdState.isHolding && activeHold.endTime !== undefined && frameTime < activeHold.endTime) {
      onHoldKeyPress(activeHold.holdState, frameTime, judgementWindows);
      return;
    }
    const note = notes.find((n) => n.column === colIndex && (n.type === 'hold' ? !n.holdState?.isHeadJudged : (!n.isHit && !n.isMissed)));
    if (!note) return;
    const diff = frameTime - note.time;
    if (diff < -missJudg.windowMs) return;
    if (note.type === 'hold' && note.holdState) {
      const action = onHoldKeyPress(note.holdState, frameTime, judgementWindows);
      if (!action) return;
      if (action.kind === 'head_hit') {
        note.isHit = true; note.hitTime = frameTime; note.isHeadHit = true;
        applyJudgement(judgementWindows.find((w) => w.type === action.judgement) || perfectJudg, colIndex, 'hold_head');
        hitErrorSamples.push(action.errorMs);
      } else if (action.kind === 'head_miss') {
        note.isMissed = true; note.hitTime = frameTime; applyJudgement(missJudg, colIndex, 'hold_head');
      }
      return;
    }
    const resolved = resolveLazerJudgementWindow(diff, judgementWindows);
    if (resolved.type !== 'miss') { note.isHit = true; note.hitTime = frameTime; applyJudgement(resolved, colIndex); hitErrorSamples.push(diff); }
    else { note.isMissed = true; applyJudgement(resolved, colIndex); }
  };

  const triggerRelease = (colIndex: number, frameTime: number) => {
    const holdNote = notes.find((n) => n.column === colIndex && n.type === 'hold' && n.holdState?.isHeadJudged && !n.holdState.isTailJudged && n.holdState.isHolding);
    if (!holdNote?.holdState || holdNote.endTime === undefined) return;
    const action = onHoldKeyRelease(holdNote.holdState, frameTime, judgementWindows);
    if (!action) return;
    if (action.kind === 'body_break') {
      holdNote.isHoldFailed = true; holdNote.releaseTime = frameTime; holdNote.earlyReleaseTime = frameTime;
      scoreState.combo = 0; if (scoreState.comboBreakCount !== undefined) scoreState.comboBreakCount++;
      applyHealthJudgement(healthState, 'miss', healthDrainRate, 'body_break'); scoreState.health = healthToDisplayPercent(healthState.health); scoreState.failed = healthState.failed; return;
    }
    if (action.kind === 'tail_hit') {
      holdNote.isReleased = true; holdNote.releaseTime = frameTime; holdNote.isReleaseHit = true; holdNote.isReleaseMissed = false;
      applyJudgement(judgementWindows.find((w) => w.type === action.judgement) || missJudg, colIndex, 'hold_tail'); hitErrorSamples.push(action.effectiveErrorMs); return;
    }
    if (action.kind === 'tail_miss') {
      holdNote.isReleased = true; holdNote.releaseTime = frameTime; holdNote.isReleaseHit = false; holdNote.isReleaseMissed = true; holdNote.isHoldFailed = true;
      applyJudgement(missJudg, colIndex, 'hold_tail');
    }
  };

  const historicalFrameCount = upperBoundReplayFrame(normalizedReplay, endTimeMs);
  let prevKeys = new Array(keyCount).fill(false);

  for (let frameIndex = 0; frameIndex < historicalFrameCount; frameIndex++) {
    const frame = normalizedReplay[frameIndex];
    if (!frame) continue;
    checkAutonomousMisses(frame.timeMs);

    for (let col = 0; col < keyCount; col++) {
      const wasPressed = prevKeys[col];
      const isCurrentlyPressed = frame.keysPressed[col];
      if (!wasPressed && isCurrentlyPressed) {
        triggerHit(col, frame.timeMs);
      } else if (wasPressed && !isCurrentlyPressed) {
        triggerRelease(col, frame.timeMs);
      }
      prevKeys[col] = isCurrentlyPressed;
    }

  }

  checkAutonomousMisses(endTimeMs);

  scoreState.completed = true;
  scoreState.hitErrorSampleCount = hitErrorSamples.length;

  return {
    scoreState,
    notes,
    hitErrorSamples,
    finalTimeMs: endTimeMs,
  };
}
