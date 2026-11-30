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

import { useEffect, type RefObject } from 'react';
import { HOLD_TICK_RULES_VERSION, advanceHoldTailTicks, TICK_BOUNDARY_EPSILON_MS } from '../../../utils/holdTickRules';
import { FullscreenManager } from '../../../utils/fullscreenManager';
import { findColumnForKeyboardEvent, resolveEventInputDelayMs } from '../../../utils/keyboardInput';
import { TouchInputAdapter } from '../../../utils/touchInputAdapter';
import { isInTouchZone, laneFromClientX, isInHoldStickyBand } from '../input/touchZones';
import type { Beatmap, ReplayFrame, JudgementWindow, HoldRulesVersion } from '../../../types';
import type { HealthJudgementContext } from '../../../ruleset/mania/healthProcessor';
import type { GameplayRefs } from './useGameplayRefs';

interface UseGameplayInputOptions {
  refs: GameplayRefs;
  onBack: () => void;
  beatmap: Beatmap;
  introSkippable: boolean;
  replayData: ReplayFrame[];
  holdRulesVersion: HoldRulesVersion;
  handleExitToSongSelect: () => void;
  readGameplayTime: () => number;
  updateKeyCounterUi: (colIndex: number, isPressed: boolean, incrementCount?: boolean) => void;
  keyBoxActiveRef: RefObject<(colIndex: number, pressed: boolean) => void>;
  isReplayMode: boolean;
  isAutoplay: boolean;
  isAudioLoaded: boolean;
  missJudg: JudgementWindow;
  performIntroSkip: () => boolean;
  triggerHitEvent: (colIndex: number, explicitTime?: number) => void;
  triggerReleaseEvent: (colIndex: number, explicitTime?: number) => void;
  applyJudgement: (judg: JudgementWindow, col: number, healthContext?: HealthJudgementContext, errorMs?: number) => void;
  togglePause: () => void;
  restartMap: () => void;
}

/** Keyboard, pointer and touch listeners for the play session. */
export function useGameplayInput({
  refs,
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
  triggerHitEvent,
  triggerReleaseEvent,
  applyJudgement,
  togglePause,
  restartMap,
}: UseGameplayInputOptions) {
  const {
    containerRef,
    lanePressCountRef,
    isPrePlayRef,
    isPausedRef,
    scoreStateRef,
    tickHoldsRef,
    keysPressedRef,
    activeColumnsRef,
    laneGlowRef,
    hasKeyPressedOnceRef,
    replayFramesRef,
    showSettingsModalRef,
    showInfoModalRef,
    settingsRef,
    unpauseCountdownRef,
    isFocusModeRef,
    hasSkippedIntroRef,
  } = refs;

  // Unified Keyboard processing & Multi-Touch Input Adapter
  // Listeners stay mounted for the play session; gate state is read from refs to avoid
  // teardown/reset mid-hold when pause/countdown/modals flip.
  useEffect(() => {
    const touchTarget = containerRef.current;
    const keyCount = beatmap.keyCount;

    if (lanePressCountRef.current.length !== keyCount) {
      lanePressCountRef.current = new Array(keyCount).fill(0);
    }
    
    // Refcounted lane press so keyboard + touch on the same column do not fight.
    // explicitTime is the event-time audio clock (already corrected for handler
    // delay). When omitted, a fresh audio-clock read is used.
    const virtualKeyDown = (colIndex: number, explicitTime?: number) => {
      if (isPrePlayRef.current || isPausedRef.current || scoreStateRef.current.failed || isAutoplay) return;
      if (colIndex < 0 || colIndex >= keyCount) return;

      const counts = lanePressCountRef.current;
      counts[colIndex] = (counts[colIndex] || 0) + 1;
      if (counts[colIndex] !== 1) return;

      updateKeyCounterUi(colIndex, true, true);

      const freshTime = readGameplayTime();
      const inputTime = typeof explicitTime === 'number' && Number.isFinite(explicitTime) ? explicitTime : freshTime;
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION && tickHoldsRef.current.length > 0) {
        advanceHoldTailTicks(tickHoldsRef.current, inputTime - TICK_BOUNDARY_EPSILON_MS, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
      }
      keysPressedRef.current[colIndex] = true;
      activeColumnsRef.current[colIndex] = true;
      laneGlowRef.current[colIndex] = 1.0;
      keyBoxActiveRef.current(colIndex, true);
      if (hasKeyPressedOnceRef.current) {
        hasKeyPressedOnceRef.current[colIndex] = true;
      }
      triggerHitEvent(colIndex, inputTime);
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION && tickHoldsRef.current.length > 0) {
        advanceHoldTailTicks(tickHoldsRef.current, inputTime, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
      }

      if (!isReplayMode) {
        replayFramesRef.current.push({
          timeMs: inputTime,
          keysPressed: [...keysPressedRef.current]
        });
      }
    };

    const virtualKeyUp = (colIndex: number, explicitTime?: number) => {
      if (isPrePlayRef.current || isPausedRef.current || scoreStateRef.current.failed || isAutoplay) return;
      if (colIndex < 0 || colIndex >= keyCount) return;

      const counts = lanePressCountRef.current;
      const pressCount = counts[colIndex] ?? 0;
      if (pressCount <= 0) return;
      counts[colIndex] = pressCount - 1;
      if (pressCount - 1 > 0) return;

      updateKeyCounterUi(colIndex, false, false);

      const freshTime = readGameplayTime();
      const inputTime = typeof explicitTime === 'number' && Number.isFinite(explicitTime) ? explicitTime : freshTime;
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION && tickHoldsRef.current.length > 0) {
        advanceHoldTailTicks(tickHoldsRef.current, inputTime - TICK_BOUNDARY_EPSILON_MS, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
      }
      keysPressedRef.current[colIndex] = false;
      activeColumnsRef.current[colIndex] = false;
      keyBoxActiveRef.current(colIndex, false);
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION && tickHoldsRef.current.length > 0) {
        advanceHoldTailTicks(tickHoldsRef.current, inputTime, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
      }
       
      triggerReleaseEvent(colIndex, inputTime);

      if (!isReplayMode) {
        replayFramesRef.current.push({
          timeMs: inputTime,
          keysPressed: [...keysPressedRef.current]
        });
      }
    };

    // 1. Keyboard event parsing listeners
    const handleKeyDown = (e: KeyboardEvent) => {
      // Replay/autoplay: literal Escape exits to Song Select (before the input guard, so it still works after using the scrubber). The custom pause key still pauses below.
      if (e.key === 'Escape' && (isReplayMode || isAutoplay) && !showSettingsModalRef.current && !showInfoModalRef.current) {
        if (e.repeat) return;
        e.preventDefault();
        handleExitToSongSelect();
        return;
      }
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;
      if (e.repeat) return;
      
      if (isPrePlayRef.current) {
        if (showSettingsModalRef.current || showInfoModalRef.current) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          onBack();
        }
        return;
      }

      const currentSettings = settingsRef.current;

      // 1.1 Quick Retry Check
      const retryKey = (currentSettings.retryKey || 'r').toLowerCase();
      if (e.key.toLowerCase() === retryKey) {
        e.preventDefault();
        restartMap();
        return;
      }

      // 1.2 Pause/Resume Check
      const pauseKey = (currentSettings.pauseKey || 'escape').toLowerCase();
      const isPauseTrigger = e.key.toLowerCase() === pauseKey || e.key === 'Escape';

      if (isPauseTrigger) {
        e.preventDefault();
        if (unpauseCountdownRef.current > 0) {
          return; // Ignore / disable Escape and pause key during active countdowns
        }
        if (!isPausedRef.current && isFocusModeRef.current) {
          // Programmatically exit focus mode which triggers the fullscreen change listener to exit and pause
          FullscreenManager.exitFocusMode();
        } else {
          togglePause();
        }
        return;
      }

      {
        const skipKey = (currentSettings.skipIntroKey || 'enter').toLowerCase();
        const pressed = e.key.toLowerCase();
        const code = (e.code || '').toLowerCase();
        const isSkipKey = pressed === skipKey || code === skipKey || (skipKey === 'enter' && (pressed === 'enter' || code === 'enter' || code === 'numpadenter')) || pressed === ' ' || code === 'space';
        if (isSkipKey && introSkippable && !hasSkippedIntroRef.current) {
          if (performIntroSkip()) {
            e.preventDefault();
            return;
          }
        }
      }

      if (isReplayMode || isAutoplay) return; // ignore user key taps in replay mode or autoplay

      const keyLayout = currentSettings.keyBindings[keyCount] || [];
      const colIndex = findColumnForKeyboardEvent(e, keyLayout);
      if (colIndex !== -1) {
        const corrected = readGameplayTime() - resolveEventInputDelayMs(e.timeStamp);
        virtualKeyDown(colIndex, corrected);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') return;
      
      if (isReplayMode || isAutoplay) return; // ignore user key taps in replay mode or autoplay

      const currentSettings = settingsRef.current;
      const keyLayout = currentSettings.keyBindings[keyCount] || [];
      const colIndex = findColumnForKeyboardEvent(e, keyLayout);
      if (colIndex !== -1) {
        const corrected = readGameplayTime() - resolveEventInputDelayMs(e.timeStamp);
        virtualKeyUp(colIndex, corrected);
      }
    };

    // On focus restore after blur/pause, drop stale press counts so holds do not stick forever
    const reconcileInputOnFocus = () => {
      if (isPausedRef.current || unpauseCountdownRef.current > 0) return;
      lanePressCountRef.current.fill(0);
      for (let i = 0; i < keyCount; i++) {
        if (keysPressedRef.current[i]) {
          keysPressedRef.current[i] = false;
          activeColumnsRef.current[i] = false;
          keyBoxActiveRef.current(i, false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('focus', reconcileInputOnFocus);

    // 2. Pointer + touch input. Pointer Events are preferred (lower latency,
    // no compatibility double-fire); Touch Events are the Safari fallback.
    // Interaction rects are cached (~500ms) to avoid layout thrash per event.
    let touchAdapter: TouchInputAdapter | null = null;
    let handleTouchStart: ((e: TouchEvent) => void) | null = null;
    let handleTouchMove: ((e: TouchEvent) => void) | null = null;
    let handleTouchEnd: ((e: TouchEvent) => void) | null = null;
    let handleTouchCancel: ((e: TouchEvent) => void) | null = null;
    let handlePointerDown: ((e: PointerEvent) => void) | null = null;
    let handlePointerMove: ((e: PointerEvent) => void) | null = null;
    let handlePointerUp: ((e: PointerEvent) => void) | null = null;
    let handlePointerCancel: ((e: PointerEvent) => void) | null = null;
    const activePointers = new Map<number, number>();
    let cachedRect: DOMRect | null = null;
    let cachedRectAt = 0;
    const getInteractionRect = (): DOMRect | null => {
      if (!touchTarget) return null;
      const now = performance.now();
      if (!cachedRect || now - cachedRectAt > 500) {
        cachedRect = touchTarget.getBoundingClientRect();
        cachedRectAt = now;
      }
      return cachedRect;
    };
    const invalidateInteractionRect = () => {
      cachedRect = null;
    };
    const usePointer = typeof window !== 'undefined' && 'PointerEvent' in window;

    if (touchTarget) {
      if (usePointer) {
        handlePointerDown = (e: PointerEvent) => {
          if (isReplayMode || isAutoplay) return;
          if (e.pointerType === 'mouse' && e.button !== 0) return;
          const rect = getInteractionRect();
          if (!rect) return;
          if (!isInTouchZone(e.clientY, rect, settingsRef.current.scrollUpwards)) return;
          const lane = laneFromClientX(e.clientX, rect, keyCount);
          if (lane < 0) return;
          if (activePointers.has(e.pointerId)) return;
          activePointers.set(e.pointerId, lane);
          const corrected = readGameplayTime() - resolveEventInputDelayMs(e.timeStamp);
          virtualKeyDown(lane, corrected);
        };
        handlePointerMove = (e: PointerEvent) => {
          if (isReplayMode || isAutoplay) return;
          const prevLane = activePointers.get(e.pointerId);
          if (prevLane === undefined) return;
          const rect = getInteractionRect();
          if (!rect) return;
          if (!isInHoldStickyBand(e.clientY, rect, settingsRef.current.scrollUpwards)) {
            activePointers.delete(e.pointerId);
            const corrected = readGameplayTime() - resolveEventInputDelayMs(e.timeStamp);
            virtualKeyUp(prevLane, corrected);
            return;
          }
          if (!isInTouchZone(e.clientY, rect, settingsRef.current.scrollUpwards)) return;
          const lane = laneFromClientX(e.clientX, rect, keyCount);
          if (lane < 0 || lane === prevLane) return;
          activePointers.set(e.pointerId, lane);
          const corrected = readGameplayTime() - resolveEventInputDelayMs(e.timeStamp);
          virtualKeyUp(prevLane, corrected);
          virtualKeyDown(lane, corrected);
        };
        handlePointerUp = (e: PointerEvent) => {
          if (isReplayMode || isAutoplay) return;
          const lane = activePointers.get(e.pointerId);
          if (lane === undefined) return;
          activePointers.delete(e.pointerId);
          const corrected = readGameplayTime() - resolveEventInputDelayMs(e.timeStamp);
          virtualKeyUp(lane, corrected);
        };
        handlePointerCancel = (e: PointerEvent) => {
          if (isReplayMode || isAutoplay) return;
          const lane = activePointers.get(e.pointerId);
          if (lane === undefined) return;
          activePointers.delete(e.pointerId);
          const corrected = readGameplayTime() - resolveEventInputDelayMs(e.timeStamp);
          virtualKeyUp(lane, corrected);
        };
        touchTarget.addEventListener('pointerdown', handlePointerDown);
        touchTarget.addEventListener('pointermove', handlePointerMove);
        touchTarget.addEventListener('pointerup', handlePointerUp);
        touchTarget.addEventListener('pointercancel', handlePointerCancel);
        window.addEventListener('resize', invalidateInteractionRect);
      } else {
        touchAdapter = new TouchInputAdapter(
          (lane) => virtualKeyDown(lane, readGameplayTime()),
          (lane) => virtualKeyUp(lane, readGameplayTime()),
        );

        handleTouchStart = (e: TouchEvent) => {
          if (isReplayMode || isAutoplay) return;
          const rect = getInteractionRect();
          if (!rect) return;
          touchAdapter?.handleTouchStart(e, rect, keyCount, settingsRef.current.scrollUpwards);
        };

        handleTouchMove = (e: TouchEvent) => {
          if (isReplayMode || isAutoplay) return;
          const rect = getInteractionRect();
          if (!rect) return;
          touchAdapter?.handleTouchMove(e, rect, keyCount, settingsRef.current.scrollUpwards);
        };

        handleTouchEnd = (e: TouchEvent) => {
          if (isReplayMode || isAutoplay) return;
          touchAdapter?.handleTouchEnd(e);
        };

        handleTouchCancel = (e: TouchEvent) => {
          if (isReplayMode || isAutoplay) return;
          touchAdapter?.handleTouchCancel(e);
        };

        // Register non-passive events to allow explicit preventDefault override inside raw handlers, blocking system browser zooms
        touchTarget.addEventListener('touchstart', handleTouchStart, { passive: false });
        touchTarget.addEventListener('touchmove', handleTouchMove, { passive: false });
        touchTarget.addEventListener('touchend', handleTouchEnd, { passive: false });
        touchTarget.addEventListener('touchcancel', handleTouchCancel, { passive: false });
        window.addEventListener('resize', invalidateInteractionRect);
      }
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('focus', reconcileInputOnFocus);
      window.removeEventListener('resize', invalidateInteractionRect);
      
      if (touchTarget) {
        if (handleTouchStart) touchTarget.removeEventListener('touchstart', handleTouchStart);
        if (handleTouchMove) touchTarget.removeEventListener('touchmove', handleTouchMove);
        if (handleTouchEnd) touchTarget.removeEventListener('touchend', handleTouchEnd);
        if (handleTouchCancel) touchTarget.removeEventListener('touchcancel', handleTouchCancel);
        if (handlePointerDown) touchTarget.removeEventListener('pointerdown', handlePointerDown);
        if (handlePointerMove) touchTarget.removeEventListener('pointermove', handlePointerMove);
        if (handlePointerUp) touchTarget.removeEventListener('pointerup', handlePointerUp);
        if (handlePointerCancel) touchTarget.removeEventListener('pointercancel', handlePointerCancel);
      }
      for (const lane of new Set(activePointers.values())) {
        try { virtualKeyUp(lane); } catch { /* ignore */ }
      }
      activePointers.clear();
      touchAdapter?.reset();
    };
  }, [beatmap.keyCount, replayData, isAudioLoaded, introSkippable, performIntroSkip]);
}
