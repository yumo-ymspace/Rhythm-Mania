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

import { useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { getEffectivePixelRatio, nextAdaptivePixelRatio } from '../../../playfield/helpers/pixelRatio';
import { isFullySettled } from '../input/notePredicates';
import { HOLD_TICK_RULES_VERSION, advanceHoldTailTicks, TICK_BOUNDARY_EPSILON_MS, markHoldStartHit, markHoldReleaseHit } from '../../../utils/holdTickRules';
import { checkNotesAutonomousMisses } from '../../../ruleset/mania/autonomousMisses';
import { mainAudio } from '../../../audio/AudioEngine';
import { MANIA_HUD_UPDATE_INTERVAL_MS, MANIA_HUD_SLOW_UPDATE_INTERVAL_MS } from '../hud/hudTiming';
import { isSkipWindowActive, INTRO_SKIP_THRESHOLD_MS } from '../../../utils/introSkip';
import { resolvePlayfieldStyle } from '../../../playfield/skins/skinTheme';
import { formatMsToMinSec } from '../hud/timeFormat';
import { drawVerticalHitErrorMeter } from '../hud/maniaHud';
import { appendProgressionSample } from '../../../utils/scoreProgression';
import { computeLivePenar, computePenar } from '../../../utils/penar';
import { consumeReplayFrames } from '../../../utils/replayCursor';
import type { HitObject, GameSettings, ReplayFrame, PenarBreakdown, JudgementType, HoldRulesVersion, JudgementWindow } from '../../../types';
import { LAZER_HOLD_RULES_VERSION } from '../../../ruleset/mania';
import { VideoSyncController } from '../../../utils/videoSyncController';
import { calculateScrollSpeedFactor, updateColumnsLayout, getScrollYPosition } from '../../../playfield/frame/playfieldLayout';
import { getVisibleNotes } from '../../../playfield/frame/noteVisibility';
import { getMinPositiveScrollVelocityMultiplier } from '../../../playfield/frame/scrollVelocity';
import type { SavedBeatmap } from '../../../utils/storageManager';
import type { BarLine } from '../../../playfield/frame/barLines';
import type { IPlayfieldRenderer } from '../../../playfield/types';
import type { HealthJudgementContext } from '../../../ruleset/mania/healthProcessor';
import type { GameplayRefs } from './useGameplayRefs';

interface UseGameplayFrameLoopOptions {
  refs: GameplayRefs;
  beatmap: SavedBeatmap;
  settings: GameSettings;
  firstNoteTime: number;
  introSkippable: boolean;
  barLineSource: BarLine[];
  replayData: ReplayFrame[];
  holdRulesVersion: HoldRulesVersion;
  activeHoldTickIntervalMs: number | undefined;
  recordHitErrorSample: (error: number) => void;
  setUiScore: Dispatch<SetStateAction<number>>;
  setUiCombo: Dispatch<SetStateAction<number>>;
  setUiHp: Dispatch<SetStateAction<number>>;
  setUiAccuracy: Dispatch<SetStateAction<number>>;
  setUiPenar: Dispatch<SetStateAction<PenarBreakdown | null>>;
  setUiJudgement: Dispatch<SetStateAction<{ text: string; color: string; time: number; judgementType?: JudgementType } | null>>;
  isPaused: boolean;
  unpauseCountdown: number;
  flushKeyCounterUi: () => void;
  updateKeyCounterUi: (colIndex: number, _isPressed: boolean, incrementCount?: boolean) => void;
  flushKeyBoxesFastRef: RefObject<() => void>;
  isReplayMode: boolean;
  isAutoplay: boolean;
  showAutoplayKeys: boolean;
  AUTOPLAY_TAP_VISUAL_MS: number;
  isNoRelease: boolean;
  setIsSkipVisible: Dispatch<SetStateAction<boolean>>;
  isPrePlay: boolean;
  activeRendererRef: RefObject<IPlayfieldRenderer | null>;
  judgementWindows: JudgementWindow[];
  perfectJudg: JudgementWindow;
  missJudg: JudgementWindow;
  judgementByTypeRef: RefObject<Map<string, JudgementWindow>>;
  applyJudgement: (judg: JudgementWindow, col: number, healthContext?: HealthJudgementContext, errorMs?: number) => void;
  triggerHitEvent: (colIndex: number, explicitTime?: number) => void;
  triggerReleaseEvent: (colIndex: number, explicitTime?: number) => void;
}

/** Main render loop: advances the song clock, judges autonomous misses, replays and autoplay, flushes the HUD and draws each frame. */
export function useGameplayFrameLoop({
  refs,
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
}: UseGameplayFrameLoopOptions) {
  const {
    canvasRef,
    containerRef,
    settingsRef,
    adaptiveDprRef,
    canvasCssSizeRef,
    notesRef,
    missCursorRef,
    tickHoldsRef,
    keysPressedRef,
    lastFrameWallRef,
    frameEmaRef,
    lastAdaptiveCheckRef,
    smoothOffsetRef,
    isScrubbingRef,
    audioTimeRef,
    lastSongTimeRef,
    songTimeJumpRef,
    audioStartPendingRef,
    isPlayingRef,
    isPausedRef,
    adaptiveSpeedAvgErrorRef,
    fpsFramesRef,
    lastHudFlushRef,
    lastHudSlowFlushRef,
    breakLabelRef,
    hasSkippedIntroRef,
    isPrePlayRef,
    scoreStateRef,
    skipVisibleRef,
    progressBarRef,
    lastProgressPercentRef,
    trianglesProgressRef,
    lastScrubberBgRef,
    timeLabelRef,
    lastElapsedSecRef,
    timeLeftLabelRef,
    lastRemainSecRef,
    hudPendingRef,
    hudJudgementRef,
    hitErrorTicksRef,
    leftHitErrorCanvasRef,
    rightHitErrorCanvasRef,
    hitErrorTickIdRef,
    lastMeterSigRef,
    fpsLabelRef,
    fpsLastSampleRef,
    penarDifficultyRef,
    timedPenarRef,
    replayCursorRef,
    activeColumnsRef,
    laneGlowRef,
    hasKeyPressedOnceRef,
    autoplayCursorRef,
    autoplayTapReleaseRef,
    autoplayHoldCountRef,
    autoplayHoldKeysRef,
    lastAutoplayTimeRef,
    simClockRef,
    videoRef,
    syncControllerRef,
    oskSkinRef,
    lockedScrollSpeedRef,
    renderSettingsCacheRef,
    frameSettingsCacheRef,
    colsLayoutBufferRef,
    lastHitTimesRef,
    scrollModelRef,
    visibleNotesBufferRef,
    visibleBarLinesBufferRef,
    keyLabelsBufferRef,
    isFocusModeRef,
    finishTimeoutRef,
    isMountedRef,
    onFinishRef,
    replayFramesRef,
    hitErrorSamplesRef,
    animationFrameRef,
  } = refs;

  // Main rendering loop (RequestAnimationFrame)
  useEffect(() => {
    let requestId: number;
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Handle high-dpi monitors for pristine retina canvas crispness with performance caps
    const resizeCanvas = () => {
      const container = containerRef.current;
      if (!container || !canvas) return;

       const rect = canvas.getBoundingClientRect();
      const currentSettings = settingsRef.current;
      const dpr = adaptiveDprRef.current ?? getEffectivePixelRatio(currentSettings);
      const cssW = rect.width || container.getBoundingClientRect().width;
      const cssH = rect.height || container.getBoundingClientRect().height;
      canvasCssSizeRef.current.width = cssW;
      canvasCssSizeRef.current.height = cssH;
      
      if (activeRendererRef.current) {
           activeRendererRef.current.resize(cssW, cssH, dpr);
      }
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    const sizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resizeCanvas()) : null;
    try {
      if (sizeObserver && canvas) sizeObserver.observe(canvas);
    } catch { /* ResizeObserver unavailable */ }

    // Track notes elapsed to trigger automatic Miss judgments.
    // Notes are time-sorted: advance a cursor past fully-settled prefixes so
    // each frame scans only the active window instead of the whole chart.
    // v2 tail ticks iterate only holds that own ticks (usually hundreds, not
    // tens of thousands). Skipped work is judgement-neutral: settled notes
    // can never auto-miss again, and future notes break early by sort order.
    const advanceMissCursor = () => {
      const all = notesRef.current;
      let cursor = missCursorRef.current;
      if (cursor < 0) cursor = 0;
      if (cursor > all.length) cursor = all.length;
      let settled = all[cursor];
      while (settled && isFullySettled(settled)) {
        cursor++;
        settled = all[cursor];
      }
      missCursorRef.current = cursor;
      return cursor;
    };
    const checkAutonomousMisses = (currentTime: number) => {
      if (holdRulesVersion === HOLD_TICK_RULES_VERSION && activeHoldTickIntervalMs !== undefined) {
        const ticks = tickHoldsRef.current;
        if (ticks.length > 0) {
          advanceHoldTailTicks(ticks, currentTime, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
        }
      }
      const startIndex = advanceMissCursor();
      checkNotesAutonomousMisses(
        notesRef.current,
        currentTime,
        missJudg.windowMs,
        (n, isDoubleMiss) => {
          if (isDoubleMiss) {
            applyJudgement(missJudg, n.column, 'hold_head');
            applyJudgement(missJudg, n.column, 'hold_tail');
          } else {
            applyJudgement(missJudg, n.column);
          }
        },
        keysPressedRef.current,
        isNoRelease,
        judgementWindows,
        (n, judgType, errorMs) => {
          const tailJudg = judgementByTypeRef.current.get(judgType) || missJudg;
          applyJudgement(tailJudg, n.column, 'hold_tail');
          recordHitErrorSample(errorMs);
          mainAudio.playBeatmapHitsound(n.hitSound, n.hitSample?.filename);
        },
        startIndex,
        true,
      );
    };

    // Canvas Draw Thread
    const render = () => {
      const currentSettings = settingsRef.current;
      const activeCanvas = canvasRef.current;
      if (!activeCanvas) return;

      const dpr = adaptiveDprRef.current ?? getEffectivePixelRatio(currentSettings);
      const cached = canvasCssSizeRef.current;
      const width = cached.width || activeCanvas.clientWidth || activeCanvas.width / dpr;
      const height = cached.height || activeCanvas.clientHeight || activeCanvas.height / dpr;

      const frameWallNow = performance.now();
      const lastWall = lastFrameWallRef.current;
      const wallDtMs = lastWall > 0 ? Math.max(0, Math.min(100, frameWallNow - lastWall)) : 16.7;
      lastFrameWallRef.current = frameWallNow;
      // Adaptive DPR: EMA of frame time; every 1.5s, if sustained above
      // budget, step DPR down one level and resize (never above the
      // user's setting, never below 1, never back up mid-song).
      frameEmaRef.current = frameEmaRef.current > 0
        ? frameEmaRef.current * 0.95 + wallDtMs * 0.05
        : wallDtMs;
      if (frameWallNow - lastAdaptiveCheckRef.current > 1500) {
        lastAdaptiveCheckRef.current = frameWallNow;
        const ceiling = getEffectivePixelRatio(currentSettings);
        const current = adaptiveDprRef.current ?? ceiling;
        const next = nextAdaptivePixelRatio(Math.min(current, ceiling), frameEmaRef.current);
        if (next < current) {
          adaptiveDprRef.current = next;
          resizeCanvas();
        }
      }

      // Frame-rate independent offset smoothing (tau ~125ms). The old fixed
      // 0.08 factor converged faster on high-refresh displays, making offset
      // touches teleport notes further per second on 120Hz+ screens.
      {
        const target = currentSettings.audioOffsetMs || 0;
        const alpha = 1 - Math.exp(-wallDtMs / 125);
        smoothOffsetRef.current += (target - smoothOffsetRef.current) * alpha;
      }

      let songTime;
      let judgeTime;
      if (isScrubbingRef.current) {
        songTime = audioTimeRef.current;
        judgeTime = songTime;
        lastSongTimeRef.current = songTime;
        songTimeJumpRef.current = true;
      } else if (audioStartPendingRef.current) {
        // AudioContext still resuming: hold the parked lead-in value instead
        // of reading the stopped clock (0), which previously caused a full
        // startDelay teleport on the first armed frame.
        songTime = lastSongTimeRef.current;
        judgeTime = songTime;
        audioTimeRef.current = judgeTime;
      } else {
        const offsetDiff = (currentSettings.audioOffsetMs || 0) - smoothOffsetRef.current;
        const rawSongTime = mainAudio.getCurrentTimeMs();
        const targetSongTime = rawSongTime + offsetDiff;
        if (!Number.isFinite(targetSongTime)) {
          songTime = lastSongTimeRef.current;
          judgeTime = songTime;
        } else {
          judgeTime = targetSongTime;
          if (songTimeJumpRef.current) {
            songTime = targetSongTime;
            songTimeJumpRef.current = false;
          } else {
            const last = lastSongTimeRef.current;
            let delta = targetSongTime - last;
            // Intentional seeks/skips/rate edges set the jump flag upstream,
            // so anything reaching here should be continuous. Clamp hitches
            // (GC, video seek, audio quant) to a quick glide instead of a
            // one-frame teleport. Judgement below uses judgeTime (audio
            // truth); only visuals use the slewed songTime.
            const liveRate = mainAudio.playbackRate;
            const rate = Number.isFinite(liveRate) && liveRate > 0 ? liveRate : 1;
            const maxForward = wallDtMs * rate + 40;
            const maxBackward = 25;
            if (delta > maxForward) {
              delta = maxForward + (delta - maxForward) * 0.15;
            } else if (delta < -maxBackward) {
              delta = -maxBackward + (delta + maxBackward) * 0.15;
            }
            // Never run ahead of the audio truth by more than the slack, and
            // never fall more than ~250ms behind even under sustained hitches.
            const hardAhead = 60;
            const hardBehind = 250;
            let next = last + delta;
            if (next > targetSongTime + hardAhead) next = targetSongTime + hardAhead;
            if (next < targetSongTime - hardBehind) next = targetSongTime - hardBehind;
            songTime = next;
          }
        }
        lastSongTimeRef.current = songTime;
        audioTimeRef.current = judgeTime;
      }

      // Dynamic playback rate updates for WU (Wind Up), WD (Wind Down), and AS (Adaptive Speed)
      // Allocation-free mod scan (no `|| []` / includes churn per frame).
      const activeMods = settingsRef.current.selectedMods;
      let isWU = false;
      let isWD = false;
      let isAS = false;
      if (activeMods) {
        for (let i = 0; i < activeMods.length; i++) {
          const m = activeMods[i];
          if (m === 'WU') isWU = true;
          else if (m === 'WD') isWD = true;
          else if (m === 'AS') isAS = true;
          if (isWU && isWD && isAS) break;
        }
      }

      if ((isWU || isWD) && isPlayingRef.current && !isPausedRef.current) {
        const totalDuration = Math.max(1, (beatmap.duration || 10) * 1000);
        const progress = Math.max(0, Math.min(1, (judgeTime - firstNoteTime) / totalDuration));
        const targetRate = isWU ? (1.0 + 0.5 * progress) : (1.0 - 0.25 * progress);
        if (Math.abs(mainAudio.playbackRate - targetRate) > 0.01) {
          mainAudio.setPlaybackRate(targetRate);
        }
      } else if (isAS && isPlayingRef.current && !isPausedRef.current) {
        const targetRate = Math.max(0.75, Math.min(1.5, 1.0 - adaptiveSpeedAvgErrorRef.current / 150));
        if (Math.abs(mainAudio.playbackRate - targetRate) > 0.01) {
          mainAudio.setPlaybackRate(targetRate);
        }
      }

      // Frame counter for the FPS readout; the DOM write happens in the slow
      // HUD flush below so per-frame work stays an integer increment.
      fpsFramesRef.current++;

      // Two-tier HUD flush: the fast 12.5Hz tier owns every live
      // ManiaHud/DOM update (React score/combo/HP/accuracy/judgement/burst,
      // progress + time labels, break label, key-counter DOM, hit-error
      // meters). The slow 3Hz tier owns the live PENAR counter and the FPS
      // readout. The playfield
      // canvas above still renders every rAF.
      {
        const nowMs = performance.now();
        const forceFlush = isPausedRef.current || !isPlayingRef.current;
        const fastDue = forceFlush || nowMs - lastHudFlushRef.current >= MANIA_HUD_UPDATE_INTERVAL_MS;
        const slowDue = forceFlush || nowMs - lastHudSlowFlushRef.current >= MANIA_HUD_SLOW_UPDATE_INTERVAL_MS;
        if (fastDue) {
          lastHudFlushRef.current = nowMs;

          if (breakLabelRef.current) {
            const songBreaks = beatmap.breaks ?? [];
            let inBreak = false;
            for (let i = 0; i < songBreaks.length; i++) {
              const section = songBreaks[i];
              if (section && judgeTime >= section.startTime && judgeTime < section.endTime) {
                inBreak = true;
                break;
              }
            }
            const nextOpacity = inBreak ? '1' : '0';
            if (breakLabelRef.current.style.opacity !== nextOpacity) {
              breakLabelRef.current.style.opacity = nextOpacity;
            }
          }

          if (introSkippable && !hasSkippedIntroRef.current && !isPrePlayRef.current) {
            const shouldShow = !isPausedRef.current && !scoreStateRef.current.failed && isSkipWindowActive(judgeTime, firstNoteTime, false, INTRO_SKIP_THRESHOLD_MS);
            if (shouldShow !== skipVisibleRef.current) {
              skipVisibleRef.current = shouldShow;
              setIsSkipVisible(shouldShow);
            }
          } else if (skipVisibleRef.current) {
            skipVisibleRef.current = false;
            setIsSkipVisible(false);
          }

          // Progress bar (replay scrubber input and HUD div share the ref).
          // Quantized so the gradient/width strings stay stable between flushes.
          if (progressBarRef.current) {
            const totalDurationMs = beatmap.duration * 1000;
            const rawPercent = totalDurationMs > 0 ? Math.min(100, Math.max(0, (judgeTime / totalDurationMs) * 100)) : 0;
            const progressPercent = Math.round(rawPercent * 10) / 10;
            if (progressPercent !== lastProgressPercentRef.current) {
              lastProgressPercentRef.current = progressPercent;
              if (trianglesProgressRef.current) {
                const pctText = `${Math.floor(progressPercent)}%`;
                if (trianglesProgressRef.current.innerText !== pctText) trianglesProgressRef.current.innerText = pctText;
              }
              if (progressBarRef.current.tagName === 'INPUT') {
                const inputEl = progressBarRef.current as HTMLInputElement;
                if (!isScrubbingRef.current) {
                  inputEl.value = (Math.max(0, judgeTime)).toString();
                  const bg = `linear-gradient(to right, #06b6d4 ${progressPercent}%, rgba(255,255,255,0.15) ${progressPercent}%)`;
                  if (bg !== lastScrubberBgRef.current) {
                    lastScrubberBgRef.current = bg;
                    inputEl.style.background = bg;
                  }
                }
              } else {
                const nextWidth = `${progressPercent}%`;
                if ((progressBarRef.current as HTMLElement).style.width !== nextWidth) {
                  (progressBarRef.current as HTMLElement).style.width = nextWidth;
                }
              }
            } else if (progressBarRef.current.tagName === 'INPUT' && !isScrubbingRef.current) {
              // Percent bucket unchanged but judgeTime moved: keep scrubber
              // position live without rebuilding the gradient string.
              (progressBarRef.current as HTMLInputElement).value = (Math.max(0, judgeTime)).toString();
            }
          }

          if (timeLabelRef.current && !isScrubbingRef.current) {
            const totalMs = beatmap.duration * 1000;
            const elapsedSec = Math.floor(Math.max(0, judgeTime) / 1000);
            if (elapsedSec !== lastElapsedSecRef.current) {
              lastElapsedSecRef.current = elapsedSec;
              const nextText = resolvePlayfieldStyle(settings) === 'triangles'
                ? formatMsToMinSec(judgeTime)
                : `${formatMsToMinSec(judgeTime)} / ${formatMsToMinSec(totalMs)}`;
              if (timeLabelRef.current.innerText !== nextText) {
                timeLabelRef.current.innerText = nextText;
              }
            }
          }
          if (timeLeftLabelRef.current && !isScrubbingRef.current) {
            if (isReplayMode || (!isAutoplay && !isPrePlay)) {
              const totalMs = beatmap.duration * 1000;
              const remainMs = Math.max(0, totalMs - Math.max(0, judgeTime));
              const remainSec = Math.floor(remainMs / 1000);
              if (remainSec !== lastRemainSecRef.current) {
                lastRemainSecRef.current = remainSec;
                const nextText = resolvePlayfieldStyle(settings) === 'triangles'
                  ? formatMsToMinSec(remainMs)
                  : `-${formatMsToMinSec(remainMs)}`;
                if (timeLeftLabelRef.current.innerText !== nextText) {
                  timeLeftLabelRef.current.innerText = nextText;
                }
              }
              if (timeLeftLabelRef.current.style.display !== '') {
                timeLeftLabelRef.current.style.display = '';
              }
            } else if (timeLeftLabelRef.current.style.display !== 'none') {
              timeLeftLabelRef.current.style.display = 'none';
            }
          }

          const pending = hudPendingRef.current;
          setUiScore((prev) => (prev === pending.score ? prev : pending.score));
          setUiCombo((prev) => (prev === pending.combo ? prev : pending.combo));
          // Quantize HP to 0.5 steps so fractional health churn between
          // judgements never re-renders the bar at 12.5Hz for no visual gain.
          const quantizedHp = Math.round(pending.health * 2) / 2;
          setUiHp((prev) => (prev === quantizedHp ? prev : quantizedHp));
          setUiAccuracy((prev) => (prev === pending.accuracy ? prev : pending.accuracy));
          const wallNow = Date.now();
          const j = hudJudgementRef.current;
          if (j && wallNow - j.time < 600) {
            setUiJudgement((prev) => (prev && prev.time === j.time ? prev : j));
          } else {
            if (j) hudJudgementRef.current = null;
            setUiJudgement((prev) => (prev === null ? prev : null));
          }

          // Key-counter DOM (counts + active classes) at the fast tier. Flush
          // unconditionally with cached handles: press/release states change
          // without count bumps.
          flushKeyCounterUi();

          // Hit-error running average + dual meters at the fast tier. Skips
          // the canvas redraw when neither the tick list nor the average
          // moved since the last flush.
          let hitErrorAvgMs: number | null = null;
          {
            const ticks = hitErrorTicksRef.current;
            const count = Math.min(30, ticks.length);
            if (count > 0) {
              let sum = 0;
              for (let i = ticks.length - count; i < ticks.length; i++) {
                const tick = ticks[i];
                if (tick) sum += tick.error;
              }
              hitErrorAvgMs = sum / count;
            }
          }
          if (leftHitErrorCanvasRef.current || rightHitErrorCanvasRef.current) {
            const roundedAvg = hitErrorAvgMs === null ? 'n' : String(Math.round(hitErrorAvgMs * 4) / 4);
            const meterSig = `${hitErrorTicksRef.current.length}:${hitErrorTickIdRef.current}:${roundedAvg}`;
            if (meterSig !== lastMeterSigRef.current) {
              lastMeterSigRef.current = meterSig;
              drawVerticalHitErrorMeter(leftHitErrorCanvasRef.current, hitErrorTicksRef.current, hitErrorAvgMs, 150);
              drawVerticalHitErrorMeter(rightHitErrorCanvasRef.current, hitErrorTicksRef.current, hitErrorAvgMs, 150);
            }
          }
        }
        if (slowDue) {
          lastHudSlowFlushRef.current = nowMs;
          if (isPlayingRef.current && !isPrePlayRef.current && judgeTime >= 0) {
            const state = scoreStateRef.current;
            state.progressionSamples = appendProgressionSample(state.progressionSamples ?? [], {
              timeMs: judgeTime,
              score: state.score,
              combo: state.combo,
              accuracy: state.accuracy,
            });
          }

          // FPS readout averaged since the last sample (500ms window).
          if (fpsLabelRef.current) {
            if (fpsLastSampleRef.current === 0) {
              fpsLastSampleRef.current = nowMs;
              fpsFramesRef.current = 0;
            } else {
              const elapsed = nowMs - fpsLastSampleRef.current;
              if (elapsed >= 500) {
                const nextText = `${Math.round((fpsFramesRef.current * 1000) / elapsed)} FPS`;
                if (fpsLabelRef.current.innerText !== nextText) {
                  fpsLabelRef.current.innerText = nextText;
                }
                fpsFramesRef.current = 0;
                fpsLastSampleRef.current = nowMs;
              }
            }
          }

          // Live PENAR refresh on the slow 3Hz tier: same PP formula,
          // evaluated with the progressive difficulty at the current progress
          // time, exactly like lazer's live PP counter.
          const live = scoreStateRef.current;
          const difficulty = penarDifficultyRef.current;
          live.penar = computeLivePenar({
            timedAttributes: timedPenarRef.current,
            progressTime: judgeTime,
            fallbackStarRating: difficulty ? difficulty.starRating : null,
            perfectCount: live.perfectCount,
            greatCount: live.greatCount,
            goodCount: live.goodCount,
            okCount: live.okCount,
            mehCount: live.mehCount,
            missCount: live.missCount,
            maxCombo: live.maxCombo,
            mods: settingsRef.current.selectedMods,
          });
          const flushedPenar = scoreStateRef.current.penar ?? null;
          setUiPenar((prev) => (prev === flushedPenar ? prev : flushedPenar));
        }
      }

      // Replay simulation playback
      if (replayData && replayData.length > 0 && isPlayingRef.current && !isPaused) {
        consumeReplayFrames(replayData, replayCursorRef.current, judgeTime, frame => {
          audioTimeRef.current = frame.timeMs;
          if (holdRulesVersion === HOLD_TICK_RULES_VERSION && tickHoldsRef.current.length > 0) {
            advanceHoldTailTicks(tickHoldsRef.current, frame.timeMs - TICK_BOUNDARY_EPSILON_MS, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
          }
          checkNotesAutonomousMisses(
            notesRef.current,
            frame.timeMs,
            missJudg.windowMs,
            (note) => applyJudgement(missJudg, note.column),
            keysPressedRef.current,
            isNoRelease,
            judgementWindows,
            undefined,
            0,
            false,
          );
          for (let col = 0; col < beatmap.keyCount; col++) {
            const wasPressed = keysPressedRef.current[col];
            const isCurrentlyPressed = frame.keysPressed[col];
            if (!wasPressed && isCurrentlyPressed) {
              updateKeyCounterUi(col, true, true);
              keysPressedRef.current[col] = true;
              activeColumnsRef.current[col] = true;
              laneGlowRef.current[col] = 1.0;
              hasKeyPressedOnceRef.current[col] = true;
              triggerHitEvent(col, frame.timeMs);
            } else if (wasPressed && !isCurrentlyPressed) {
              updateKeyCounterUi(col, false, false);
              keysPressedRef.current[col] = false;
              activeColumnsRef.current[col] = false;
              triggerReleaseEvent(col, frame.timeMs);
            }
          }
          if (holdRulesVersion === HOLD_TICK_RULES_VERSION && tickHoldsRef.current.length > 0) {
            advanceHoldTailTicks(tickHoldsRef.current, frame.timeMs, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
          }
        });
        audioTimeRef.current = judgeTime;
        checkNotesAutonomousMisses(
          notesRef.current,
          judgeTime,
          missJudg.windowMs,
          (note) => applyJudgement(missJudg, note.column),
          keysPressedRef.current,
          isNoRelease,
          judgementWindows,
          undefined,
          missCursorRef.current,
          true,
        );
        if (holdRulesVersion === HOLD_TICK_RULES_VERSION && activeHoldTickIntervalMs !== undefined) {
          const ticks = tickHoldsRef.current;
          if (ticks.length > 0) {
            advanceHoldTailTicks(ticks, judgeTime, keysPressedRef.current, note => applyJudgement(missJudg, note.column));
          }
        }
      }

      if (isPlayingRef.current && !isPaused && unpauseCountdown === 0) {
        if (isAutoplay) {
          // Cursor-accelerated autoplay: notes are time-sorted, so advance a
          // pointer instead of scanning the whole chart every frame. Backwards
          // seeks reset the cursor via songTimeJump handling in handleSeek.
          const allAutoNotes = notesRef.current;
          let autoCursor = autoplayCursorRef.current;
          if (autoCursor < 0) autoCursor = 0;
          if (autoCursor > allAutoNotes.length) autoCursor = allAutoNotes.length;
          // Rewind the cursor only as far as needed when judgeTime moved
          // backwards (smoothing never moves logic time backwards except on
          // jumps, which reset the cursor upstream).
          if (autoCursor > 0 && autoCursor <= allAutoNotes.length) {
            const probe = allAutoNotes[autoCursor - 1];
            if (probe) {
              const probeEnd = probe.type === 'hold' && probe.endTime !== undefined ? probe.endTime : probe.time;
              if (probeEnd > judgeTime + missJudg.windowMs + 1) {
                autoCursor = 0;
              }
            }
          }
          const dueEvents: { type: 'head' | 'tail'; note: HitObject; eventTime: number }[] = [];
          // Notes are sorted by head time, but hold tails can end long after
          // later notes begin. The cursor must not advance past a hold whose
          // tail is still in the future, or its sliderend is never visited.
          let firstPendingHoldIndex = -1;

          for (let ai = autoCursor; ai < allAutoNotes.length; ai++) {
            const note = allAutoNotes[ai];
            if (!note) continue;
            if (note.time > judgeTime && (note.endTime === undefined || note.endTime > judgeTime)) {
              // Heads beyond this point are all future (sorted), but an
              // earlier hold tail may still be pending — resume from it.
              autoCursor = firstPendingHoldIndex !== -1 ? firstPendingHoldIndex : ai;
              break;
            }
            if (ai === allAutoNotes.length - 1) {
              autoCursor = firstPendingHoldIndex !== -1 ? firstPendingHoldIndex : allAutoNotes.length;
            }
            if (!note.isHit && !note.isMissed && note.time <= judgeTime) {
              dueEvents.push({ type: 'head', note, eventTime: note.time });
            }
            if (
              note.type === 'hold' &&
              !note.isReleased &&
              note.endTime !== undefined &&
              note.endTime <= judgeTime &&
              (note.holdRulesVersion === LAZER_HOLD_RULES_VERSION || note.holdRulesVersion === HOLD_TICK_RULES_VERSION || (note.isHit && !note.isHoldFailed))
            ) {
              dueEvents.push({ type: 'tail', note, eventTime: note.endTime });
            }
            if (
              firstPendingHoldIndex === -1 &&
              note.type === 'hold' &&
              !note.isReleased &&
              !note.isHoldFailed &&
              note.endTime !== undefined &&
              note.endTime > judgeTime &&
              (note.isHit || (!note.isMissed && note.time <= judgeTime))
            ) {
              firstPendingHoldIndex = ai;
            }
          }
          // The scan above may have found a pending tail after the break
          // point was already assigned (tail due later in the same pass).
          if (firstPendingHoldIndex !== -1 && autoCursor > firstPendingHoldIndex) {
            autoCursor = firstPendingHoldIndex;
          }
          autoplayCursorRef.current = autoCursor;

          if (dueEvents.length > 0) {
            dueEvents.sort((a, b) => a.eventTime - b.eventTime);

            for (const evt of dueEvents) {
              const n = evt.note;
              if (evt.type === 'head') {
                if (n.isHit || n.isMissed) continue;
                n.isHit = true;
                n.hitTime = n.time;
                n.isHeadHit = true;
                if (n.holdState) {
                  n.holdState.isHeadJudged = true;
                  n.holdState.headJudgement = 'perfect';
                  n.holdState.isHolding = true;
                }
                markHoldStartHit(n);

                applyJudgement(perfectJudg, n.column);
                recordHitErrorSample(0);

                hitErrorTicksRef.current.push({
                  id: `tick-${++hitErrorTickIdRef.current}`,
                  error: 0,
                  timestamp: Date.now(),
                  color: '#3b82f6'
                });

                updateKeyCounterUi(n.column, true, true);
                if (showAutoplayKeys) {
                  // Replay-style press: lane receptor + bottom-right key box
                  // light via keysPressed (flushed to DOM), same sources as
                  // live/replay input. Judgement stays forced perfect.
                  keysPressedRef.current[n.column] = true;
                  activeColumnsRef.current[n.column] = true;
                  if (hasKeyPressedOnceRef.current) {
                    hasKeyPressedOnceRef.current[n.column] = true;
                  }
                  if (n.type !== 'hold') {
                    // Tap: hold the visual press briefly; the per-frame
                    // maintenance below releases it (pause/seek safe).
                    let expiries = autoplayTapReleaseRef.current;
                    if (expiries.length !== beatmap.keyCount) {
                      expiries = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
                      autoplayTapReleaseRef.current = expiries;
                    }
                    expiries[n.column] = Math.max(
                      expiries[n.column] ?? Number.NEGATIVE_INFINITY,
                      evt.eventTime + AUTOPLAY_TAP_VISUAL_MS,
                    );
                  } else {
                    // Track the held lane incrementally so the per-frame
                    // receptor update stays O(keys) (see below).
                    const counts = autoplayHoldCountRef.current;
                    if (counts.length !== beatmap.keyCount) {
                      autoplayHoldCountRef.current = new Array(beatmap.keyCount).fill(0);
                    }
                    autoplayHoldCountRef.current[n.column] =
                      (autoplayHoldCountRef.current[n.column] || 0) + 1;
                  }
                } else if (n.type === 'hold') {
                  // Cinema legacy path: holds track the lane, taps only bump
                  // the counter (no lane/key-box press).
                  const counts = autoplayHoldCountRef.current;
                  if (counts.length !== beatmap.keyCount) {
                    autoplayHoldCountRef.current = new Array(beatmap.keyCount).fill(0);
                  }
                  autoplayHoldCountRef.current[n.column] =
                    (autoplayHoldCountRef.current[n.column] || 0) + 1;
                  keysPressedRef.current[n.column] = true;
                  activeColumnsRef.current[n.column] = true;
                }
                mainAudio.playBeatmapHitsound(n.hitSound, n.hitSample?.filename);
                laneGlowRef.current[n.column] = 1.0;
              } else if (evt.type === 'tail') {
                updateKeyCounterUi(n.column, false, false);
                if (n.isReleased || n.isHoldFailed) continue;
                n.isReleased = true;
                n.releaseTime = n.endTime ?? n.time;
                n.isReleaseHit = true;
                if (n.holdState) {
                  n.holdState.isTailJudged = true;
                  n.holdState.tailJudgement = 'perfect';
                  n.holdState.isHolding = false;
                  n.holdState.isComplete = true;
                }
                markHoldReleaseHit(n);
                // Release one held-lane refcount; the lane clears only when
                // no overlapping hold in the same column remains.
                {
                  const counts = autoplayHoldCountRef.current;
                  const next = Math.max(0, (counts[n.column] || 1) - 1);
                  counts[n.column] = next;
                  if (showAutoplayKeys) {
                    // Keep the lane lit if a tap flash is still active in
                    // the same column (hold + tap overlap).
                    const tapActive =
                      (autoplayTapReleaseRef.current[n.column] ?? Number.NEGATIVE_INFINITY) > judgeTime;
                    if (next === 0 && !tapActive) {
                      keysPressedRef.current[n.column] = false;
                      activeColumnsRef.current[n.column] = false;
                    }
                  } else if (next === 0) {
                    keysPressedRef.current[n.column] = false;
                    activeColumnsRef.current[n.column] = false;
                  }
                }

                applyJudgement(perfectJudg, n.column);
                recordHitErrorSample(0);
              }
            }
          }

          if (holdRulesVersion === HOLD_TICK_RULES_VERSION) {
            let holdKeys = autoplayHoldKeysRef.current;
            if (holdKeys.length !== beatmap.keyCount) {
              holdKeys = new Array(beatmap.keyCount).fill(true);
              autoplayHoldKeysRef.current = holdKeys;
            } else {
              holdKeys.fill(true);
            }
            const autoTicks = tickHoldsRef.current;
            if (autoTicks.length > 0) {
              advanceHoldTailTicks(
                autoTicks,
                judgeTime,
                holdKeys,
                note => applyJudgement(missJudg, note.column),
              );
            } else {
              advanceHoldTailTicks(
                notesRef.current,
                judgeTime,
                holdKeys,
                note => applyJudgement(missJudg, note.column),
              );
            }
          }

          // Maintain active receptor/lane state from the incremental hold
          // refcounts (O(keys)). A backwards timeline move (seek/restart)
          // rebuilds the counts once instead of scanning every frame.
          {
            if (judgeTime < lastAutoplayTimeRef.current - 1) {
              const rebuilt = new Array(beatmap.keyCount).fill(0);
              for (const n of notesRef.current) {
                if (n.time > judgeTime) break;
                if (n.type !== 'hold') continue;
                if (n.endTime !== undefined && n.endTime <= judgeTime) continue;
                const holding = n.holdState
                  ? (n.holdState.isHolding && !n.holdState.isTailJudged)
                  : (n.isHit && !n.isReleased && !n.isHoldFailed);
                if (holding) rebuilt[n.column] = (rebuilt[n.column] || 0) + 1;
              }
              autoplayHoldCountRef.current = rebuilt;
              if (showAutoplayKeys) {
                // Timeline jumped backwards: taps from the future must not
                // stay lit.
                autoplayTapReleaseRef.current = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
              }
              for (let col = 0; col < beatmap.keyCount; col++) {
                const held = rebuilt[col] > 0;
                keysPressedRef.current[col] = held;
                activeColumnsRef.current[col] = held;
              }
            }
            lastAutoplayTimeRef.current = judgeTime;
            const counts = autoplayHoldCountRef.current;
            if (showAutoplayKeys) {
              // Replay-style sustain: holds + active tap flashes drive the
              // receptors, lane glow, and bottom-right key boxes every frame.
              let expiries = autoplayTapReleaseRef.current;
              if (expiries.length !== beatmap.keyCount) {
                expiries = new Array(beatmap.keyCount).fill(Number.NEGATIVE_INFINITY);
                autoplayTapReleaseRef.current = expiries;
              }
              for (let col = 0; col < beatmap.keyCount; col++) {
                const held = (counts[col] || 0) > 0;
                const tapActive = (expiries[col] ?? Number.NEGATIVE_INFINITY) > judgeTime;
                const shouldPressed = held || tapActive;
                if (shouldPressed) {
                  keysPressedRef.current[col] = true;
                  activeColumnsRef.current[col] = true;
                  laneGlowRef.current[col] = Math.max(laneGlowRef.current[col] || 0, 0.8);
                } else if ((counts[col] || 0) === 0) {
                  keysPressedRef.current[col] = false;
                  activeColumnsRef.current[col] = false;
                }
              }
            } else {
              for (let col = 0; col < beatmap.keyCount; col++) {
                if ((counts[col] || 0) > 0) {
                  laneGlowRef.current[col] = Math.max(laneGlowRef.current[col] || 0, 0.8);
                }
              }
            }
          }
        }

        // Decoupled simulation: replay the frame's judge-time interval as
        // 240 Hz substeps so miss/hold-tick boundaries resolve at their
        // exact song-times even when vsync only paints at 60 Hz or less.
        // Rendering below still happens exactly once, for this frame.
        if (!isReplayMode) {
          simClockRef.current.advance(judgeTime, (simTime) => checkAutonomousMisses(simTime));
        }

        // Frame-latency key-box highlights (class-only): replay/autoplay/hold
        // state set above reaches the DOM this frame instead of the 80ms HUD
        // tier. Live keydown/up already write synchronously on the event.
        flushKeyBoxesFastRef.current();
        
        // Continuous Video-Audio phase lock (PI PLL + transport snaps elsewhere)
        if (videoRef.current) {
          if (!syncControllerRef.current) {
            syncControllerRef.current = new VideoSyncController(
              videoRef.current,
              () => audioTimeRef.current,
              beatmap.videoStartTime || 0,
              () => settingsRef.current,
              () => mainAudio.playbackRate
            );
          }
          try {
            syncControllerRef.current.update();
          } catch (e) {
            // Fail-safe warnings ignored safely
          }
        }
      } else if (videoRef.current) {
        // Paused or count down: keep video matched to start or paused
        try {
          if (!videoRef.current.paused) {
            videoRef.current.pause();
          }
        } catch (e) {}
      }

      const oskHitRatio = oskSkinRef.current?.hitPositionRatio ?? null;
      const receptorY = oskHitRatio !== null
        ? Math.max(60, Math.min(height - 60, currentSettings.scrollUpwards ? height * (1 - oskHitRatio) : height * oskHitRatio))
        : (currentSettings.scrollUpwards ? 60 : height - 155);

      // --- HIGH PERFORMANCE RENDERER HANDLER ---
      if (activeRendererRef.current) {
        const keyCount = beatmap.keyCount;
        const isScrollLocked = (isPlayingRef.current || !isPrePlayRef.current) && (currentSettings.lockScrollSpeedDuringPlay !== false);
        const activeScrollSpeed = isScrollLocked ? lockedScrollSpeedRef.current : currentSettings.scrollSpeed;
        let renderSettings: GameSettings = currentSettings;
        if (activeScrollSpeed !== currentSettings.scrollSpeed) {
          const cache = renderSettingsCacheRef.current;
          if (cache && cache.base === currentSettings && cache.speed === activeScrollSpeed) {
            renderSettings = cache.out;
          } else {
            renderSettings = { ...currentSettings, scrollSpeed: activeScrollSpeed };
            renderSettingsCacheRef.current = { base: currentSettings, speed: activeScrollSpeed, out: renderSettings };
          }
        }
        // (locked-scroll slice above is cached; the unlocked path aliases settings)
        // Rate-compensated scroll: keep wall-clock px/sec constant so DT/HT/WU/WD/AS
        // change note density, not visual scroll speed.
        const liveRate = mainAudio.playbackRate;
        const rateForScroll = Number.isFinite(liveRate) && liveRate > 0 ? liveRate : 1;
        const speedFactor = calculateScrollSpeedFactor(height, receptorY, renderSettings, rateForScroll);
        let frameSettings: GameSettings & { columnWidthRatios?: number[] | undefined; columnSpacingRatios?: number[] | undefined } = renderSettings;
        {
          const ratios = oskSkinRef.current?.columnWidthRatios;
          const spacing = oskSkinRef.current?.columnSpacingRatios ?? undefined;
          if (ratios) {
            const cache = frameSettingsCacheRef.current;
            if (cache && cache.base === renderSettings && cache.ratios === ratios && cache.spacing === spacing) {
              frameSettings = cache.out;
            } else {
              frameSettings = { ...renderSettings, columnWidthRatios: ratios, columnSpacingRatios: spacing };
              frameSettingsCacheRef.current = { base: renderSettings, ratios, spacing, out: frameSettings };
            }
          }
        }

        // Calculate dynamic layouts
        const colsLayout = updateColumnsLayout(
          colsLayoutBufferRef.current,
          keyCount,
          width,
          frameSettings,
          activeColumnsRef.current,
          laneGlowRef.current
        );
        for (let ci = 0; ci < colsLayout.length; ci++) {
          const hitAt = lastHitTimesRef.current[ci];
          const colLayout = colsLayout[ci];
          if (colLayout) colLayout.lastHitTimeMs = hitAt !== undefined && Number.isFinite(hitAt) ? hitAt : undefined;
        }

        const visualTime = songTime - (currentSettings.visualOffsetMs || 0);

        // Cull and fetch visible notes (reuse buffer, no per-frame array alloc).
        const songBreaks = beatmap.breaks ?? [];
        const visibleNotes = getVisibleNotes(
          notesRef.current,
          renderSettings,
          height,
          receptorY,
          visualTime,
          speedFactor,
          scrollModelRef.current,
          scoreStateRef.current.combo,
          songBreaks,
          visibleNotesBufferRef.current
        );

        // Project visible measure guide lines (reuse buffer, no per-frame alloc).
        const visibleBarLines = visibleBarLinesBufferRef.current;
        let barLineCount = 0;
        if (renderSettings.showMeasureLines !== false && barLineSource.length > 0) {
          const upscroll = !!renderSettings.scrollUpwards;
          const scrollModel = scrollModelRef.current;
          // Binary-search the time window that can project on screen
          // (barLineSource is time-sorted; the exact Y check below still
          // decides visibility, so SV freeze/reverse falls back to full scan).
          let barStart = 0;
          let barEnd = barLineSource.length;
          const minMult = getMinPositiveScrollVelocityMultiplier(scrollModel);
          if (minMult !== null && Number.isFinite(speedFactor) && speedFactor > 0) {
            const windowMs = (height + 40) / speedFactor / minMult + 1;
            if (Number.isFinite(windowMs) && windowMs > 0) {
              let lo = 0;
              let hi = barLineSource.length;
              while (lo < hi) { const mid = (lo + hi) >> 1; const midBar = barLineSource[mid]; if (midBar && midBar.time < visualTime - windowMs) lo = mid + 1; else hi = mid; }
              barStart = lo;
              lo = barStart;
              hi = barLineSource.length;
              while (lo < hi) { const mid = (lo + hi) >> 1; const midBar = barLineSource[mid]; if (midBar && midBar.time <= visualTime + windowMs) lo = mid + 1; else hi = mid; }
              barEnd = lo;
            }
          }
          for (let i = barStart; i < barEnd; i++) {
            const bar = barLineSource[i];
            if (!bar) continue;
            const y = getScrollYPosition(bar.time, visualTime, receptorY, speedFactor, upscroll, scrollModel);
            if (y < -20 || y > height + 20) continue;
            const pooledBar = barLineCount < visibleBarLines.length ? visibleBarLines[barLineCount] : undefined;
            if (pooledBar) { pooledBar.y = y; pooledBar.time = bar.time; pooledBar.major = bar.major; } else { visibleBarLines.push({ y, time: bar.time, major: bar.major }); }
            barLineCount++;
          }
        }

        visibleBarLines.length = barLineCount;
        // Decay lane glows (frame-rate independent: 0.88 per 60 Hz frame,
        // exponentiated by real elapsed time so 120/240 Hz displays and
        // low-end 30 Hz displays fade at the same wall-clock rate).
        const glowDecay = Math.pow(0.88, wallDtMs / (1000 / 60));
        for (let i = 0; i < keyCount; i++) {
          const glow = laneGlowRef.current[i] ?? 0;
          if (glow > 0) {
            laneGlowRef.current[i] = glow * glowDecay;
          }
        }

        // Compact expired hit ticks (> 2000ms old) in place. Ticks are
        // push-ordered, so expiry is a prefix that can be spliced once.
        // (Average + meter draws live in the fast HUD flush above.)
        {
          const ticks = hitErrorTicksRef.current;
          const nowScale = Date.now();
          let expired = 0;
          let firstTick = ticks[expired];
          while (firstTick && nowScale - firstTick.timestamp >= 2000) {
            expired++;
            firstTick = ticks[expired];
          }
          if (expired > 0) ticks.splice(0, expired);
        }

        // Map key bindings for labels (reuse buffer, no per-frame array;
        // pre-uppercased once here so the renderer never calls toUpperCase).
        const layoutKeys = currentSettings.keyBindings[keyCount] || [];
        const keyLabelsMapped = keyLabelsBufferRef.current;
        keyLabelsMapped.length = layoutKeys.length;
        for (let i = 0; i < layoutKeys.length; i++) {
          const hasPressed = hasKeyPressedOnceRef.current && hasKeyPressedOnceRef.current[i];
          const raw = !hasPressed ? layoutKeys[i] : '';
          keyLabelsMapped[i] = raw ? raw.toUpperCase() : '';
        }

        // Execute drawing call (playfield-only; HUD meters are drawn below
        // from the same tick data via the ManiaHud overlay helper)
        activeRendererRef.current.render({
          width,
          height,
          timeMs: visualTime,
          receptorY,
          columns: colsLayout,
          notes: visibleNotes,
          barLines: visibleBarLines,
          settingsSlice: frameSettings,
          oskSkin: oskSkinRef.current,
          showKeyLabels: true,
          keyLabels: keyLabelsMapped,
          isFocusMode: isFocusModeRef.current,
          combo: scoreStateRef.current.combo,
          breaks: songBreaks
        });

        // Hit-error meters draw in the fast HUD flush above, never per-frame.
      }

      // Check if song completed naturally or run loops (audio truth, not the
      // slewed visual clock, so completion never lags a catch-up glide).
      const songDurationMs = Number.isFinite(beatmap.duration) && beatmap.duration > 0 ? beatmap.duration * 1000 : 10 * 1000;
      if (judgeTime >= songDurationMs && !scoreStateRef.current.completed && isPlayingRef.current) {
        scoreStateRef.current.completed = true;
        isPlayingRef.current = false;
        mainAudio.stop();
        if (videoRef.current) {
          try { videoRef.current.pause(); } catch (e) {}
        }
        
        if (finishTimeoutRef.current) {
          clearTimeout(finishTimeoutRef.current);
        }
        finishTimeoutRef.current = setTimeout(() => {
          finishTimeoutRef.current = null;
          if (isMountedRef.current) {
            scoreStateRef.current.penar = computePenar({
              starRating: penarDifficultyRef.current ? penarDifficultyRef.current.starRating : null,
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
        }, 1200);
      }

      if ((isPlayingRef.current && !isPaused) || audioStartPendingRef.current || unpauseCountdown > 0) {
        requestId = requestAnimationFrame(render);
        animationFrameRef.current = requestId;
      }
    };

    // Begin looping
    if ((isPlayingRef.current && !isPaused) || audioStartPendingRef.current || unpauseCountdown > 0) {
      requestId = requestAnimationFrame(render);
      animationFrameRef.current = requestId;
    } else {
      render(); // Single tick render on draw pause state
    }

    return () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
        animationFrameRef.current = null;
      }
      window.removeEventListener('resize', resizeCanvas);
      try { sizeObserver?.disconnect(); } catch { /* ignore */ }
    };
  }, [beatmap, isPaused, isPrePlay, unpauseCountdown]);
}
