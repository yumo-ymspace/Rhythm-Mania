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

import { type HitObject, type JudgementType, type JudgementWindow } from '../../types';
import {
  LAZER_HOLD_RULES_VERSION,
  TAIL_RELEASE_WINDOW_LENIENCE,
  autoReleaseHoldTail,
  missHoldHead,
  missHoldTail,
} from './holdNote';
import { isHoldGraceActive, resolveHoldGrace } from './judgementTiming';
import { HOLD_TICK_RULES_VERSION, markHoldTailEngaged } from '../../utils/holdTickRules';

/**
 * Autonomous miss sweep: advances every note whose head/tail deadline has
 * passed at `currentTime`, reporting each miss (and No-Release tail hits)
 * through callbacks. Pure note-state logic shared by the live canvas and
 * replay simulation tests — no DOM, React, or audio access.
 */
export function checkNotesAutonomousMisses(
  notes: HitObject[],
  currentTime: number,
  missBound: number,
  onMiss: (n: HitObject, isDoubleMiss: boolean) => void,
  keysPressed?: boolean[],
  isNoRelease: boolean = false,
  judgementWindows?: JudgementWindow[],
  onTailHit?: (n: HitObject, judgement: JudgementType, errorMs: number) => void,
  startIndex: number = 0,
  assumeSorted: boolean = false,
) {
  const begin = Number.isFinite(startIndex) && startIndex > 0 ? Math.min(startIndex, notes.length) : 0;
  for (let idx = begin; idx < notes.length; idx++) {
    const n = notes[idx];
    if (!n) continue;
    // Sorted fast path: heads (and therefore tails, since endTime >= time)
    // only move further into the future, so nothing past this point can miss.
    if (assumeSorted && n.time - currentTime > missBound) {
      const endFuture = n.type !== 'hold' || n.endTime === undefined || currentTime - n.endTime <= missBound;
      if (endFuture) break;
    }
    // 0. Lazer hold rules (version 3)
    if (n.holdRulesVersion === LAZER_HOLD_RULES_VERSION || (n.holdRulesVersion === undefined && n.holdState)) {
      if (n.type === 'hold' && n.holdState) {
        // Head timeout check
        if (!n.holdState.isHeadJudged && currentTime - n.time > missBound) {
          missHoldHead(n.holdState, n.time + missBound);
          n.isMissed = true;
          onMiss(n, false);
        }
        // No Release mod auto-release check
        if (isNoRelease && n.holdState.isHolding && !n.holdState.isTailJudged && n.endTime !== undefined && currentTime >= n.endTime && judgementWindows) {
          const action = autoReleaseHoldTail(n.holdState, judgementWindows);
          if (action && action.kind === 'tail_hit') {
            n.isReleased = true;
            n.releaseTime = n.endTime;
            n.isReleaseHit = true;
            n.isReleaseMissed = false;
            if (onTailHit) {
              onTailHit(n, action.judgement, action.effectiveErrorMs);
            }
          }
        }
        // Tail timeout check (1.5x lenience)
        if (!n.holdState.isTailJudged && n.holdState.isHeadJudged && n.endTime !== undefined) {
          const maxExpiry = n.endTime + missBound * TAIL_RELEASE_WINDOW_LENIENCE;
          if (currentTime > maxExpiry) {
            missHoldTail(n.holdState, currentTime);
            n.isReleased = true;
            n.isReleaseMissed = true;
            n.isHoldFailed = true;
            onMiss(n, false);
          }
        }
        continue;
      }
    }

    const usesTailTicks = n.holdRulesVersion === HOLD_TICK_RULES_VERSION;
    // 1. Head window expired: normal notes miss fully; holds only miss the head and stay salvageable for the tail
    if (!n.isHit && !n.isMissed && currentTime - n.time > missBound) {
      n.isMissed = true;
      if (n.type === 'hold') {
        onMiss(n, false);
        if (usesTailTicks) continue;
        // Head miss only — body/tail remain active
        // If the lane is already held when the head times out, engage the LN for tail scoring
        if (keysPressed && keysPressed[n.column]) {
          n.isHit = true;
          n.hitTime = currentTime;
          if (usesTailTicks) markHoldTailEngaged(n, currentTime);
        }
      } else {
        onMiss(n, false);
      }
    }

    if (usesTailTicks) {
      if (n.type === 'hold' && n.endTime !== undefined && !n.isReleased && currentTime - n.endTime > missBound) {
        n.isReleased = true;
        n.isReleaseMissed = true;
        onMiss(n, false);
      }
      continue;
    }

    // 1b. Head already missed, never engaged: tail times out separately
    if (
      n.type === 'hold' &&
      n.isMissed &&
      !n.isHit &&
      !n.isReleased &&
      !n.isHoldFailed &&
      n.endTime &&
      currentTime - n.endTime > missBound
    ) {
      n.isHoldFailed = true;
      n.isReleased = true;
      onMiss(n, false);
    }
    
    // 2. Continuous hold note missed intermediate bounds (engaged holds, including post-head-miss salvage)
    if (n.type === 'hold' && n.isHit && !n.isReleased && !n.isHoldFailed && n.endTime) {
      const stillHeld = !!(keysPressed && keysPressed[n.column]);

      // Spurious early release: if the lane is still logically held, heal grace
      // Resolve grace against the event clock, not RAF timing. A re-press at
      // the exact deadline is valid; anything later resolves before input.
      if (n.releaseGraceUntil !== undefined) {
        if (isHoldGraceActive(currentTime, n.releaseGraceUntil) && stillHeld) {
          n.releaseGraceUntil = undefined;
        } else if (!isHoldGraceActive(currentTime, n.releaseGraceUntil)) {
          const transition = resolveHoldGrace(n, currentTime);
          n.releaseGraceUntil = transition.releaseGraceUntil;
          n.isHoldFailed = transition.isHoldFailed;
          n.isReleased = transition.isReleased;
          onMiss(n, false);
        }
      }
      // Or if reached end without release, and time elapsed past miss boundary.
      else if (n.releaseGraceUntil === undefined && currentTime - n.endTime > missBound) {
        n.isHoldFailed = true;
        n.isReleased = true;
        onMiss(n, false);
      }
    }
  }
}
