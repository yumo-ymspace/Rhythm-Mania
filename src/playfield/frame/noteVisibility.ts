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

/*
 * Visible-note selection is intentionally conservative. The input is normally
 * parser-sorted, but an imported/replayed map may not be, so the fallback sort
 * is kept at the boundary instead of making renderers defend themselves.
 */

import { type HitObject } from '../../types';
import { type PlayfieldVisualSettings, type VisibleNote } from '../types';
import { computeCoverRatio, getCoverOpacityForY } from './playfieldLayout';
import { type ScrollModel, createScrollCursor } from './scrollVelocity';
import { isHoldBodyAnchored, isHoldSuccessfullyCompleted } from './holdState';
import { HOLD_TICK_RULES_VERSION } from '../../utils/holdTickRules';
import { LAZER_HOLD_RULES_VERSION } from '../../ruleset/mania/holdNote';

const EMPTY_TAIL_INTERVALS: Array<{ startTime: number; endTime: number }> = [];

function mergeTailIntervals(
  intervals: Array<{ startTime: number; endTime: number }>,
): Array<{ startTime: number; endTime: number }> {
  if (intervals.length === 0) return EMPTY_TAIL_INTERVALS;
  if (intervals.length === 1) {
    const only = intervals[0];
    if (!only || !Number.isFinite(only.startTime) || !Number.isFinite(only.endTime) || only.endTime <= only.startTime) {
      return [];
    }
    return [{ startTime: only.startTime, endTime: only.endTime }];
  }
  const merged: Array<{ startTime: number; endTime: number }> = [];
  const ordered = [...intervals]
    .filter(interval => Number.isFinite(interval.startTime) && Number.isFinite(interval.endTime) && interval.endTime > interval.startTime)
    .sort((left, right) => left.startTime - right.startTime);
  for (const interval of ordered) {
    const previous = merged[merged.length - 1];
    if (previous && interval.startTime <= previous.endTime + 0.001) {
      previous.endTime = Math.max(previous.endTime, interval.endTime);
    } else {
      merged.push({ startTime: interval.startTime, endTime: interval.endTime });
    }
  }
  return merged;
}

const sortednessCache = new WeakMap<readonly HitObject[], boolean>();

function isSortedByTime(notes: readonly HitObject[]): boolean {
  const cached = sortednessCache.get(notes);
  if (cached !== undefined) return cached;
  let sorted = true;
  for (let i = 1; i < notes.length; i++) {
    const current = notes[i];
    const previous = notes[i - 1];
    if (current && previous && current.time < previous.time) {
      sorted = false;
      break;
    }
  }
  // Only cache sorted arrays: unsorted inputs are mutated/sorted by callers,
  // and a stale "unsorted" flag must never stick to a later-sorted array.
  // Unsorted arrays take the (correct) full-scan fallback below.
  if (sorted) sortednessCache.set(notes, true);
  return sorted;
}

function lowerBoundNoteTime(notes: readonly HitObject[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const midNote = notes[mid];
    if (midNote && midNote.time < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBoundNoteTime(notes: readonly HitObject[], t: number): number {
  let lo = 0;
  let hi = notes.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const midNote = notes[mid];
    if (midNote && midNote.time <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Minimum positive scroll-velocity multiplier in the model, or null when indexing is
// unsafe (frozen/reverse/non-finite segments can park far-off-time notes
// on screen, so callers must fall back to the full scan).
function minPositiveScrollVelocityMultiplier(model?: ScrollModel | null): number | null {
  // Fast path: models from createScrollModel carry the precomputed value.
  if (model && model.segments.length === 0) return 1;
  if (model && model.minPositiveMultiplier !== undefined) return model.minPositiveMultiplier;
  // Hand-built models fall through to the identical brute-force scan below.
  if (!model || !model.isEnabled || model.segments.length === 0) return 1;
  let minimum = Infinity;
  for (const segment of model.segments) {
    if (!Number.isFinite(segment.multiplier) || segment.multiplier <= 0) return null;
    if (segment.multiplier < minimum) minimum = segment.multiplier;
  }
  return Number.isFinite(minimum) ? Math.max(0.05, minimum) : 1;
}

export function getVisibleNotes(
  notes: HitObject[],
  settings: PlayfieldVisualSettings,
  height: number,
  receptorY: number,
  visualTime: number,
  speedFactor: number,
  scrollModel?: ScrollModel | null,
  combo: number = 0,
  breaks: Array<{ startTime: number; endTime: number }> = [],
  out?: VisibleNote[],
): VisibleNote[] {
  const visible: VisibleNote[] = out ?? [];
  // Pool capacity before truncation: supplied buffers recycle their
  // VisibleNote shells across frames (fields are fully reassigned below).
  const outCapacity = out ? out.length : 0;
  let outIndex = 0;
  // Length is truncated to outIndex at the end instead of clearing here,
  // so pooled shells stay available for reuse during the sweep.
  const paddingLimit = 100;
  const up = settings.scrollUpwards;
  // Note opacity is permanently locked at 100% for all skins (non-adjustable).
  const noteOpacityVal = 1.0;
  const coverState = computeCoverRatio(settings.selectedMods, combo, visualTime, breaks);
  // One S(visualTime) per frame + a segment cursor for every other
  // projection: identical S(t) arithmetic to getScrollYPosition, but the
  // segment lookup is O(1) amortized instead of two binary searches per Y.
  const scrollCursor = createScrollCursor(scrollModel);
  const visualScrollPos = scrollCursor.positionAt(visualTime);
  const yForTime = (t: number): number => {
    const delta = scrollCursor.positionAt(t) - visualScrollPos;
    return up ? receptorY + delta * speedFactor : receptorY - delta * speedFactor;
  };
  const sorted = isSortedByTime(notes);
  const orderedNotes: readonly HitObject[] = sorted
    ? notes
    : [...notes].sort((a, b) => a.time - b.time);

  // Indexed fast path for constant/positive SV scroll: binary-search a
  // conservative time window instead of projecting every note. Falls back to
  // the full scan when SV can freeze/reverse (a global time window is not
  // safe then) or when the window degenerates (tiny multipliers).
  // Holds that started before the window but extend into/through it are
  // picked up by a bounded backward scan (2-minute max hold span).
  let windowed: readonly HitObject[] | null = null;
  let windowStart = -1;
  let windowEnd = -1;
  if (sorted && Number.isFinite(speedFactor) && speedFactor > 0) {
    const minMult = minPositiveScrollVelocityMultiplier(scrollModel);
    if (minMult !== null) {
      const travelWindowMs = (height + paddingLimit * 2) / speedFactor / minMult;
      if (Number.isFinite(travelWindowMs) && travelWindowMs <= 15000) {
        const windowMs = travelWindowMs + 1000;
        const loTime = visualTime - windowMs;
        const hiTime = visualTime + windowMs;
        const startIdx = lowerBoundNoteTime(orderedNotes, loTime);
        const endIdx = upperBoundNoteTime(orderedNotes, hiTime);
        if (endIdx - startIdx < orderedNotes.length) {
          const picked: HitObject[] = [];
          // Bounded backward scan for holds spanning into the window.
          const spanCutoff = loTime - 120000;
          let spanFallback = false;
          for (let i = startIdx - 1; i >= 0; i--) {
            const n = orderedNotes[i];
            if (!n || n.time < spanCutoff) break;
            if (n.type === 'hold' && n.endTime !== undefined && n.endTime >= loTime) {
              picked.push(n);
            } else if (n.type !== 'hold') {
              // Non-holds before the window can never be visible; keep
              // scanning past them only while a spanning hold is plausible.
              // (No early break: an earlier long hold may still span.)
              continue;
            }
            // Bound the scan so hold-heavy maps cannot degenerate to O(n).
            if (picked.length >= 512 || startIdx - i >= 4096) {
              // Give up windowing and fall back to the exact full scan.
              spanFallback = true;
              break;
            }
          }
          if (!spanFallback) {
            picked.reverse();
            if (picked.length === 0) {
              // Index range into orderedNotes: no per-frame slice alloc.
              windowStart = startIdx;
              windowEnd = endIdx;
            } else {
              // Concatenate without spread allocs: the windowed list is
              // rebuilt every frame on the render hot path.
              const sliceLen = endIdx - startIdx;
              const combined: HitObject[] = new Array(picked.length + sliceLen);
              for (let p = 0; p < picked.length; p++) {
                const pickedNote = picked[p];
                if (pickedNote) combined[p] = pickedNote;
              }
              for (let s = 0; s < sliceLen; s++) {
                const windowNote = orderedNotes[startIdx + s];
                if (windowNote) combined[picked.length + s] = windowNote;
              }
              windowed = combined;
            }
          }
        }
      }
    }
  }

  // Evaluate every note against its actual SV-projected position. A global
  // time window is not safe when timing points change scroll direction or
  // speed, because a note outside that window can still be on screen.
  const sweepCount = windowed ? windowed.length : (windowStart >= 0 ? windowEnd - windowStart : orderedNotes.length);
  for (let sweepIdx = 0; sweepIdx < sweepCount; sweepIdx++) {
    const n = windowed ? windowed[sweepIdx] : (windowStart >= 0 ? orderedNotes[windowStart + sweepIdx] : orderedNotes[sweepIdx]);
    if (!n) continue;

    // A fully-hit long note is completely consumed into the receptor: draw
    // nothing, neither above nor underneath it. Only skip once the release
    // has happened in the timeline so future-dated test fixtures still show
    // the approaching tail.
    if (n.type === 'hold') {
      const completedByFlags = isHoldSuccessfullyCompleted({
        type: n.type,
        isHit: n.isHit,
        isReleased: n.isReleased,
        isHoldFailed: n.isHoldFailed,
        isReleaseMissed: n.isReleaseMissed,
        isReleaseHit: n.isReleaseHit,
        holdRulesVersion: n.holdRulesVersion,
      });
      const completedByState = n.holdRulesVersion === LAZER_HOLD_RULES_VERSION &&
        !!n.holdState?.isTailJudged && !n.holdState.tailMissed;
      if (completedByFlags || completedByState) {
        const releaseTime = n.releaseTime ?? n.endTime;
        if (releaseTime === undefined || visualTime >= releaseTime - 0.001) {
          continue;
        }
      }
    }

    // Hold geometry is timeline-driven. Judgement state may change its color or
    // anchoring, but it must not consume the note before it scrolls off-screen.
    const usesTailTicks = n.holdRulesVersion === HOLD_TICK_RULES_VERSION;
    const isHoldBodyActive = n.type === 'hold' && n.endTime !== undefined;
    const isEndPassed = isHoldBodyActive && n.endTime !== undefined && visualTime > n.endTime;
    const isHolding = n.type === 'hold' && (
      n.holdRulesVersion === LAZER_HOLD_RULES_VERSION && n.holdState
        ? n.holdState.isHolding
        : (n.isHit && !n.isReleased && !n.isHoldFailed && (n.earlyReleaseTime === undefined || n.tailResumedTime !== undefined))
    );

    const y = yForTime(n.time);
    const endY = n.endTime !== undefined
      ? yForTime(n.endTime)
      : undefined;

    const isHeadAtOrPastReceptor = up ? y <= receptorY : y >= receptorY;
    // Once a hold head is hit and actively held, the consumed middle
    // disappears into the receptor: anchor the body start to the receptor
    // immediately instead of waiting for the head sprite to scroll past.
    const isHoldBodyGrounded = isHoldBodyActive && isHolding && isHoldBodyAnchored({
      type: n.type,
      isHit: n.isHit,
      isMissed: n.isMissed,
      isReleased: n.isReleased,
      isHoldFailed: n.isHoldFailed,
      isEndPassed,
      earlyReleaseTime: n.earlyReleaseTime,
      tailResumedTime: n.tailResumedTime,
      isHolding,
      holdRulesVersion: n.holdRulesVersion,
    });
    const shouldDrawHead = (n.type === 'normal' && !n.isHit && !n.isMissed) ||
      (n.type === 'hold' && (n.isMissed || (!n.isHit && !n.isHoldFailed) || (n.isHit && !isHeadAtOrPastReceptor)));
    const shouldDrawEnd = n.type === 'hold' && n.endTime !== undefined && (!usesTailTicks || !n.isReleaseHit);

    if (!isHoldBodyActive && !shouldDrawHead && !shouldDrawEnd) continue;

    // Hold-body start. Live (non-tick) holds are consumed into the receptor:
    // - actively held -> grounded at the receptor (the renderer clips it);
    // - early release -> keep the un-pressed remainder from the release point;
    // - head hit, never early-released (late/tail miss) -> the held tail was
    //   fully consumed, so collapse the body onto the tail so nothing trails
    //   below the receptor.
    const bodyIsConsumed = n.holdRulesVersion === LAZER_HOLD_RULES_VERSION && n.isHit && !n.isMissed &&
      n.earlyReleaseTime === undefined && endY !== undefined;
    const bodyStartY = isHoldBodyGrounded && !usesTailTicks
      ? receptorY
      : (n.isHit && n.earlyReleaseTime !== undefined && n.earlyReleaseTime > n.time && !usesTailTicks)
        ? yForTime(n.earlyReleaseTime)
        : bodyIsConsumed
          ? (endY ?? y)
          : y;
    const hitSegmentStartY = n.type === 'hold' && n.isHoldFailed && n.isReleased &&
      n.hitTime !== undefined && n.releaseTime !== undefined && n.releaseTime > n.hitTime
      ? yForTime(n.hitTime)
      : undefined;
    const hitSegmentEndY = hitSegmentStartY !== undefined && n.releaseTime !== undefined
      ? yForTime(n.releaseTime)
      : undefined;

    let isVisible = false;
    if (isHoldBodyActive && endY !== undefined) {
      const minY = Math.min(bodyStartY, endY);
      const maxY = Math.max(bodyStartY, endY);
      isVisible = maxY >= -paddingLimit && minY <= height + paddingLimit;
      if (!isVisible && shouldDrawHead) {
        isVisible = y >= -paddingLimit && y <= height + paddingLimit;
      }
      if (!isVisible && shouldDrawEnd) {
        isVisible = endY >= -paddingLimit && endY <= height + paddingLimit;
      }
    } else if (shouldDrawHead) {
      isVisible = y >= -paddingLimit && y <= height + paddingLimit;
    } else if (shouldDrawEnd && endY !== undefined) {
      isVisible = endY >= -paddingLimit && endY <= height + paddingLimit;
    }
    if (!isVisible) continue;

    const opacity = getCoverOpacityForY(bodyStartY, height, receptorY, up, coverState) * noteOpacityVal;
    const endOpacity = endY !== undefined
      ? getCoverOpacityForY(endY, height, receptorY, up, coverState) * noteOpacityVal
      : undefined;

    const tailEngaged = n.isHeadHit || n.tailEngagedTime !== undefined;
    const engagementTime = n.isHeadHit
      ? n.hitTime ?? n.time
      : n.tailEngagedTime ?? n.time;
    const isLateTailStart = tailEngaged && !n.isHeadHit;
    const isEarlyReleased = n.earlyReleaseTime !== undefined && n.tailResumedTime === undefined;
    const frontierTime = tailEngaged
      ? Math.max(n.time, engagementTime, visualTime)
      : n.time;
    const bodyStartTime = isEarlyReleased
      ? Math.max(n.time, n.earlyReleaseTime ?? n.time)
      : isLateTailStart
      ? n.time
      : tailEngaged
        ? frontierTime
        : n.time;
    const judgedBodyEndTime = n.isReleaseHit && n.releaseTime !== undefined
      ? Math.min(n.endTime ?? n.releaseTime, Math.max(n.time, n.releaseTime))
      : n.endTime;
    // Entering the endpoint window arms a later release judgement, but does
    // not consume the tail. The endpoint remains an unhit note until that
    // release is actually judged successfully.
    const bodyEndTime = judgedBodyEndTime;
    const endpointTailStartTime = usesTailTicks && !n.isReleaseHit && n.tailTickEndTime !== undefined
      ? Math.max(bodyStartTime, n.tailTickEndTime)
      : undefined;
    const baseBodyEndTime = endpointTailStartTime !== undefined
      ? Math.min(bodyEndTime ?? endpointTailStartTime, endpointTailStartTime)
      : bodyEndTime;
    const visualMissedIntervals = usesTailTicks && n.missedTailIntervals && n.missedTailIntervals.length > 0
      ? mergeTailIntervals(n.missedTailIntervals)
      : EMPTY_TAIL_INTERVALS;

    // When a late-start player begins holding immediately after a missed run,
    // bridge only that small visual handoff gap. This keeps the missed run as
    // one solid tail without hiding a genuinely cleared interval.
    const trailingMiss = visualMissedIntervals[visualMissedIntervals.length - 1];
    const hasClearedAfterEngagement = isLateTailStart
      ? (n.clearedTailIntervals || []).some(interval =>
        interval.startTime < frontierTime && interval.endTime > engagementTime)
      : false;
    const hasClearedGap = trailingMiss && tailEngaged
      ? (n.clearedTailIntervals || []).some(interval =>
        interval.startTime < frontierTime && interval.endTime > trailingMiss.endTime)
      : false;
    if (
      trailingMiss &&
      tailEngaged &&
      !isEarlyReleased &&
      bodyEndTime !== undefined &&
      bodyStartTime <= bodyEndTime &&
      n.tailTickIntervalMs !== undefined &&
      frontierTime > trailingMiss.endTime &&
      (isLateTailStart || frontierTime - trailingMiss.endTime <= n.tailTickIntervalMs + 0.001) &&
      !hasClearedGap
    ) {
      trailingMiss.endTime = frontierTime;
    }

    const tailSegments = usesTailTicks && n.tailTickStartTime !== undefined && n.tailTickEndTime !== undefined
      ? (() => {
        const segments: Array<{ startY: number; endY: number }> = [];
        // Once the head is hit, consume the unmissed tail from the moving
        // receptor edge. This keeps the remaining body continuous instead of
        // making each successful tick look like a detached visual chunk.
        if (isLateTailStart) {
          const visualPrefixEndTime = isEarlyReleased
            ? Math.max(engagementTime, n.earlyReleaseTime ?? engagementTime)
            : hasClearedAfterEngagement ? engagementTime : frontierTime;
          const prefixEndTime = baseBodyEndTime === undefined
            ? visualPrefixEndTime
            : Math.min(baseBodyEndTime, visualPrefixEndTime);
          if (prefixEndTime > n.time) {
            const clearedIntervals = isEarlyReleased && n.clearedTailIntervals && n.clearedTailIntervals.length > 0
              ? mergeTailIntervals(n.clearedTailIntervals)
              : EMPTY_TAIL_INTERVALS;
            let prefixCursor = n.time;
            for (const cleared of clearedIntervals) {
              const clearedStart = Math.max(prefixCursor, cleared.startTime);
              const clearedEnd = Math.min(prefixEndTime, cleared.endTime);
              if (clearedEnd <= n.time || clearedStart >= clearedEnd) continue;
              if (clearedStart > prefixCursor) {
                segments.push({
                  startY: yForTime(prefixCursor),
                  endY: yForTime(clearedStart),
                });
              }
              prefixCursor = Math.max(prefixCursor, clearedEnd);
            }
            if (prefixCursor < prefixEndTime) {
              segments.push({
                startY: yForTime(prefixCursor),
                endY: yForTime(prefixEndTime),
              });
            }
          }
          if (baseBodyEndTime !== undefined && frontierTime < baseBodyEndTime) {
            segments.push({
              startY: yForTime(frontierTime),
              endY: yForTime(baseBodyEndTime),
            });
          }
          return segments;
        }

        let cursor = bodyStartTime;
        // Successful intervals are already consumed by the moving start edge
        // once the head is engaged. Subtracting them again would create a
        // visible gap at every tick. Missed intervals remain explicit holes so
        // their unhit texture can stay on-screen until it scrolls away.
        const clearedForConsume = tailEngaged ? undefined : n.clearedTailIntervals;
        const hasClearedForConsume = !!clearedForConsume && clearedForConsume.length > 0;
        const hasMissedForConsume = visualMissedIntervals.length > 0;
        const consumedIntervals = (!hasClearedForConsume && !hasMissedForConsume)
          ? EMPTY_TAIL_INTERVALS
          : mergeTailIntervals([
              ...(clearedForConsume ?? []),
              ...visualMissedIntervals,
            ]);
        for (const consumed of consumedIntervals) {
          const consumedStart = Math.max(bodyStartTime, consumed.startTime);
          const consumedEnd = baseBodyEndTime === undefined
            ? consumed.endTime
            : Math.min(baseBodyEndTime, consumed.endTime);
          if (consumedEnd <= bodyStartTime || consumedStart >= consumedEnd) continue;
          if (consumedStart > cursor) {
            segments.push({
              startY: yForTime(cursor),
              endY: yForTime(consumedStart),
            });
          }
          cursor = Math.max(cursor, consumedEnd);
        }
        if (baseBodyEndTime !== undefined && cursor < baseBodyEndTime) {
          segments.push({
            startY: yForTime(cursor),
            endY: yForTime(baseBodyEndTime),
          });
        }
        return segments;
      })()
      : undefined;
    const missedTailSegments = usesTailTicks && visualMissedIntervals.length > 0
      ? visualMissedIntervals.map(segment => ({
        startY: yForTime(segment.startTime),
        endY: yForTime(segment.endTime),
      }))
      : undefined;
    const endpointTailSegment = endpointTailStartTime !== undefined && bodyEndTime !== undefined && endpointTailStartTime < bodyEndTime
      ? {
        startY: yForTime(endpointTailStartTime),
        endY: yForTime(bodyEndTime),
      }
      : undefined;

    const reuseShell = outIndex < outCapacity;
    const pooledShell = reuseShell ? visible[outIndex] : undefined;
    const target: VisibleNote = pooledShell ?? ({} as VisibleNote);
    outIndex++;
    if (!pooledShell) visible.push(target);
    Object.assign(target, {
      id: n.id,
      column: n.column,
      type: n.type,
      time: n.time,
      endTime: n.endTime,
      isHit: n.isHit,
      isReleased: n.isReleased,
      isMissed: n.isMissed,
      isHoldFailed: n.isHoldFailed,
      isReleaseMissed: n.isReleaseMissed,
      isReleaseHit: n.isReleaseHit,
      isHolding,
      isEndPassed,
      earlyReleaseTime: n.earlyReleaseTime,
      tailResumedTime: n.tailResumedTime,
      releaseZoneArmedTime: n.releaseZoneArmedTime,
      holdRulesVersion: n.holdRulesVersion,
      releaseTime: n.releaseTime,
      releaseGraceUntil: n.releaseGraceUntil,
      y,
      bodyStartY,
      hitSegmentStartY,
      hitSegmentEndY,
      endY,
      opacity,
      endOpacity,
      tailSegments,
      missedTailSegments,
      endpointTailSegment,
      styleKey: n.type === 'hold' ? 'hold' : 'normal',
    });
  }

  if (out) visible.length = outIndex;
  return visible;
}
