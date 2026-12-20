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

import { type TimingControlPoint } from '../../../../types';

export interface MultiplierSegment {
  timeMs: number;
  multiplier: number;
  cumulativeScroll: number; // S(timeMs) in ms-multiplier units
}

export interface ScrollModel {
  segments: MultiplierSegment[];
  baseBeatLength: number;
  sliderMultiplier: number;
  isEnabled: boolean;
  /** Precomputed min positive SV multiplier (>=0.05) or null when scroll can freeze/reverse; see getMinPositiveScrollVelocityMultiplier. */
  minPositiveMultiplier?: number | null;
}

/**
 * lazer's TimingControlPoint.DEFAULT_BEAT_LENGTH (60 BPM). The "current" red
 * beat length starts here until the first uninherited line, exactly like
 * lazer's merged control points (which seed lastTimingPoint with a default).
 */
export const DEFAULT_BEAT_LENGTH = 1000;

/**
 * lazer's EffectControlPoint.ScrollSpeed bindable range. BindableNumber
 * clamps on set, so decoder-produced scroll speeds always land in [0.01, 10].
 */
export const MIN_SCROLL_SPEED = 0.01;
export const MAX_SCROLL_SPEED = 10;

/**
 * Most common uninherited beat length, mirroring lazer's
 * Beatmap.GetMostCommonBeatLength (used with RelativeScaleBeatLengths for
 * mania): duration-weighted with the first point's span starting at 0
 * (osu-stable compat), the tail running to the last object, beat lengths
 * rounded to 1e-3ms for grouping, clamped to the raw range, and 1000 when
 * there is nothing to vote on.
 */
export function calculateMostCommonBeatLength(
  timingPoints: readonly TimingControlPoint[],
  lastObjectTimeMs?: number,
): number {
  const uninheritedPoints = timingPoints
    .filter(point => point.uninherited && Number.isFinite(point.beatLength) && point.beatLength > 0)
    .sort((a, b) => a.timeMs - b.timeMs);
  if (uninheritedPoints.length === 0) return DEFAULT_BEAT_LENGTH;

  // No objects: lazer falls back to the last timing point's time.
  const lastPoint = uninheritedPoints[uninheritedPoints.length - 1];
  const lastTime = typeof lastObjectTimeMs === 'number' && Number.isFinite(lastObjectTimeMs) && lastObjectTimeMs > 0
    ? lastObjectTimeMs
    : (lastPoint?.timeMs ?? 0);

  let minRaw = Infinity;
  let maxRaw = -Infinity;
  const totals = new Map<number, number>();
  const keyOrder: number[] = [];
  for (let i = 0; i < uninheritedPoints.length; i++) {
    const point = uninheritedPoints[i];
    if (!point) continue;
    const raw = point.beatLength;
    if (raw < minRaw) minRaw = raw;
    if (raw > maxRaw) maxRaw = raw;
    const key = Math.round(raw * 1000) / 1000;
    if (!totals.has(key)) {
      totals.set(key, 0);
      keyOrder.push(key);
    }
    if (point.timeMs > lastTime) continue;
    const start = i === 0 ? 0 : point.timeMs;
    const nextPoint = uninheritedPoints[i + 1];
    const end = i === uninheritedPoints.length - 1 || !nextPoint ? lastTime : nextPoint.timeMs;
    const duration = end - start;
    if (duration > 0) totals.set(key, (totals.get(key) ?? 0) + duration);
  }

  // Stable descending sort: ties keep first-occurrence order, like lazer's
  // OrderByDescending over insertion-ordered groups.
  let bestKey = 0;
  let bestDuration = -Infinity;
  for (const key of keyOrder) {
    const duration = totals.get(key) ?? 0;
    if (duration > bestDuration) {
      bestDuration = duration;
      bestKey = key;
    }
  }
  if (bestKey === 0) return DEFAULT_BEAT_LENGTH;
  if (bestKey < minRaw) return minRaw;
  if (bestKey > maxRaw) return maxRaw;
  return bestKey;
}

/**
 * Creates a ScrollModel from a beatmap-like object, mirroring lazer mania's
 * sequential scroll (DrawableManiaRuleset forces RelativeScaleBeatLengths,
 * Velocity = 1, and folds the slider multiplier out of the base beat length).
 * The base is always the most common beat length recomputed from the map's
 * own timing points, so stale or rounded stored values can never skew scroll.
 */
export function createScrollModel(
  beatmapLike: { timingPoints?: TimingControlPoint[] | undefined; sliderMultiplier?: number | undefined; baseBeatLength?: number | undefined },
  isEnabled: boolean = true,
  lastObjectTimeMs?: number,
): ScrollModel {
  const timingPoints: TimingControlPoint[] = beatmapLike.timingPoints || [];
  const sliderMultiplier: number = beatmapLike.sliderMultiplier !== undefined ? beatmapLike.sliderMultiplier : 1.4;

  const baseBeatLength = calculateMostCommonBeatLength(timingPoints, lastObjectTimeMs);

  // Sort and filter timing points safely
  const sortedPoints = [...timingPoints].sort((a, b) => {
    if (a.timeMs !== b.timeMs) {
      return a.timeMs - b.timeMs;
    }
    if (a.uninherited !== b.uninherited) {
      return a.uninherited ? -1 : 1;
    }
    return 0;
  });

  const pointsByTime = new Map<number, TimingControlPoint[]>();
  for (const point of sortedPoints) {
    const bucket = pointsByTime.get(point.timeMs);
    if (bucket) bucket.push(point);
    else pointsByTime.set(point.timeMs, [point]);
  }

  const uniqueTimes = Array.from(pointsByTime.keys()).sort((a, b) => a - b);

  const segments: MultiplierSegment[] = [];
  // lazer seeds the "current" red beat length with the default (1000ms) until
  // the first uninherited line; green lines never change it.
  let currentBeatLength = DEFAULT_BEAT_LENGTH;
  // lazer mania scroll speed, exactly as the legacy decoder produces it for
  // ruleset 3: red lines reset to 1x, green lines use 100/-beatLength clamped
  // to the effect-point range. Negative and zero speeds cannot occur.
  let currentScrollSpeed = 1.0;

  const resolvedMultipliers = new Map<number, number>();

  // MultiplierControlPoint.Multiplier with mania's Velocity = 1:
  // ScrollSpeed * baseBeatLength / beatLength.
  for (const timeMs of uniqueTimes) {
    const points = pointsByTime.get(timeMs);
    if (!points) continue;
    for (const point of points) {
      if (point.uninherited) {
        if (Number.isFinite(point.beatLength) && point.beatLength > 0) {
          currentBeatLength = point.beatLength;
        }
        currentScrollSpeed = 1.0;
      } else {
        currentScrollSpeed = point.beatLength < 0 && Number.isFinite(point.beatLength)
          ? Math.min(MAX_SCROLL_SPEED, Math.max(MIN_SCROLL_SPEED, 100 / -point.beatLength))
          : 1.0;
      }
    }
    let multiplier = currentScrollSpeed * (baseBeatLength / currentBeatLength);
    if (!Number.isFinite(multiplier)) {
      multiplier = 1.0;
    }
    resolvedMultipliers.set(timeMs, multiplier);
  }

  const firstTimeMs = uniqueTimes[0];
  const firstMultiplier = firstTimeMs !== undefined ? resolvedMultipliers.get(firstTimeMs) : undefined;
  if (firstTimeMs !== undefined && firstMultiplier !== undefined) {
    segments.push({
      timeMs: firstTimeMs,
      multiplier: firstMultiplier,
      cumulativeScroll: 0,
    });

    for (let i = 1; i < uniqueTimes.length; i++) {
      const previousSegment = segments[i - 1];
      const currentTimeMs = uniqueTimes[i];
      const currentMultiplier = currentTimeMs !== undefined ? resolvedMultipliers.get(currentTimeMs) : undefined;
      if (!previousSegment || currentTimeMs === undefined || currentMultiplier === undefined) continue;
      const duration = currentTimeMs - previousSegment.timeMs;
      const nextCumulativeScroll = previousSegment.cumulativeScroll + duration * previousSegment.multiplier;

      segments.push({
        timeMs: currentTimeMs,
        multiplier: currentMultiplier,
        cumulativeScroll: nextCumulativeScroll,
      });
    }
  }

  return {
    segments,
    baseBeatLength,
    sliderMultiplier,
    isEnabled,
    minPositiveMultiplier: computeMinPositiveMultiplier(segments)
  };
}

/**
 * Gets the precomputed S(t) cumulative scroll position at a given time
 */
function computeMinPositiveMultiplier(segments: readonly MultiplierSegment[]): number | null {
  if (segments.length === 0) return null;
  let min = Infinity;
  for (const segment of segments) {
    if (!Number.isFinite(segment.multiplier) || segment.multiplier <= 0) return null;
    if (segment.multiplier < min) min = segment.multiplier;
  }
  return Number.isFinite(min) ? Math.max(0.05, min) : null;
}

const minMultiplierCache = new WeakMap<ScrollModel, number | null>();

/**
 * Minimum positive SV multiplier in the model, or null when indexing is
 * unsafe (frozen/reverse/non-finite segments can park far-off-time notes
 * on screen, so callers must fall back to the full scan). Returns 1 for
 * disabled/empty models, matching the identity scroll. Uses the value
 * precomputed by createScrollModel; hand-built models are computed once
 * and cached. The arithmetic is the brute-force scan, done once — never
 * per frame.
 */
export function getMinPositiveScrollVelocityMultiplier(model?: ScrollModel | null): number | null {
  if (!model || !model.isEnabled || model.segments.length === 0) return 1;
  if (model.minPositiveMultiplier !== undefined) return model.minPositiveMultiplier;
  const cached = minMultiplierCache.get(model);
  if (cached !== undefined) return cached;
  const computed = computeMinPositiveMultiplier(model.segments);
  minMultiplierCache.set(model, computed);
  return computed;
}

/** Binary-search the segment containing timeMs (segments sorted by time). */
function findSegmentIndex(segments: readonly MultiplierSegment[], timeMs: number): number {
  let low = 0;
  let high = segments.length - 2;
  let segmentIndex = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const midSegment = segments[mid];
    if (midSegment && midSegment.timeMs <= timeMs) {
      segmentIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return segmentIndex;
}

export interface ScrollCursor {
  /** S(t) with a segment hint: O(1) amortized for ascending queries. */
  positionAt(timeMs: number): number;
  reset(): void;
}

/**
 * A scroll-position cursor for the per-frame projection sweep, where
 * note/end/segment times are queried in mostly ascending order. Results
 * are bit-identical to getScrollPosition (same segment formula and
 * arithmetic order); only the segment lookup is faster — a hint index
 * that advances monotonically, with the same binary search as fallback
 * for backwards jumps. No lazer-spec math is approximated or skipped.
 */
export function createScrollCursor(model?: ScrollModel | null): ScrollCursor {
  let segIndex = 0;
  const positionAt = (timeMs: number): number => {
    if (!model || !model.isEnabled || model.segments.length === 0) return timeMs;
    const segments = model.segments;
    const first = segments[0];
    if (!first) return timeMs;
    if (timeMs < first.timeMs) {
      segIndex = 0;
      return first.cumulativeScroll + (timeMs - first.timeMs) * first.multiplier;
    }
    const last = segments[segments.length - 1];
    if (!last) return timeMs;
    if (timeMs >= last.timeMs) {
      segIndex = segments.length - 1;
      return last.cumulativeScroll + (timeMs - last.timeMs) * last.multiplier;
    }
    if (segIndex < 0 || segIndex >= segments.length) segIndex = 0;
    const hintedSegment = segments[segIndex];
    if (!hintedSegment || hintedSegment.timeMs > timeMs) {
      segIndex = findSegmentIndex(segments, timeMs);
    } else {
      while (segIndex < segments.length - 2) {
        const nextSegment = segments[segIndex + 1];
        if (!nextSegment || nextSegment.timeMs > timeMs) break;
        segIndex++;
      }
      const advancedSegment = segments[segIndex];
      const followingSegment = segments[segIndex + 1];
      if (!advancedSegment || advancedSegment.timeMs > timeMs || (followingSegment && followingSegment.timeMs <= timeMs)) {
        segIndex = findSegmentIndex(segments, timeMs);
      }
    }
    const segment = segments[segIndex];
    if (!segment) return timeMs;
    return segment.cumulativeScroll + (timeMs - segment.timeMs) * segment.multiplier;
  };
  return {
    positionAt,
    reset() { segIndex = 0; },
  };
}

export function getScrollPosition(model: ScrollModel, timeMs: number): number {
  if (!model.isEnabled || model.segments.length === 0) {
    return timeMs;
  }

  const segments = model.segments;
  const first = segments[0];
  if (!first) return timeMs;
  if (timeMs < first.timeMs) {
    return first.cumulativeScroll + (timeMs - first.timeMs) * first.multiplier;
  }

  const last = segments[segments.length - 1];
  if (!last) return timeMs;
  if (timeMs >= last.timeMs) {
    return last.cumulativeScroll + (timeMs - last.timeMs) * last.multiplier;
  }

  let low = 0;
  let high = segments.length - 2;
  let segmentIndex = 0;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const midSegment = segments[mid];
    if (midSegment && midSegment.timeMs <= timeMs) {
      segmentIndex = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  const segment = segments[segmentIndex];
  if (!segment) return timeMs;
  return segment.cumulativeScroll + (timeMs - segment.timeMs) * segment.multiplier;
}

/**
 * Gets scroll delta between two times
 */
export function getScrollDelta(model: ScrollModel, fromMs: number, toMs: number): number {
  return getScrollPosition(model, toMs) - getScrollPosition(model, fromMs);
}
