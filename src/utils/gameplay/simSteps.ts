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

/**
 * Decoupled simulation stepping.
 *
 * Rendering is capped by the display (rAF / vsync: 60 Hz on most panels,
 * less on a struggling low-end device). Judgement must not be: a miss
 * boundary, hold tick, or tail window that falls between two displayed
 * frames still has an exact song-time, and the simulation is evaluated at
 * that time — not at whenever the next frame happens to paint.
 *
 * This module is the pure time-domain half of that split. The render loop
 * owns one {@link SimClock}; once per displayed frame it calls
 * `advance(judgeTime, step)` with the audio-clock truth. The clock replays
 * the elapsed interval as fixed 240 Hz substeps (plus a final step landing
 * exactly on `judgeTime`), invoking `step(t)` for each. Step callbacks
 * therefore observe the same sequence of times they would have seen on a
 * 240 Hz display, while the canvas still draws exactly once per vsync.
 * No step is ever skipped inside the interval and no step time is ever
 * invented: substeps only subdivide the real [prev, now] span, so every
 * lazer-spec boundary (miss windows, 1.5x tail lenience, hold ticks) is
 * evaluated at its true time, at most one step late.
 *
 * Spiral-of-death guard: after a long hitch (GC pause, tab refocus) the
 * interval can span seconds. Catch-up is capped at
 * {@link MAX_SIM_STEPS_PER_FRAME} steps spaced evenly over the interval,
 * and the last step always lands exactly on `now`, so autonomous misses
 * still resolve on that frame instead of trickling in over many frames.
 * Intentional jumps (seek/skip/restart) move time backwards or set the
 * jump flag upstream; a backwards or non-finite interval collapses to a
 * single step at `now`.
 */

/** Fixed simulation rate: 240 Hz, independent of the display refresh. */
export const SIM_STEP_MS = 1000 / 240;

/** Max substeps replayed in one displayed frame before spacing widens. */
export const MAX_SIM_STEPS_PER_FRAME = 64;

export interface SimStepOptions {
  stepMs?: number;
  maxSteps?: number;
}

function resolveStepMs(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : SIM_STEP_MS;
}

function resolveMaxSteps(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1
    ? Math.floor(value)
    : MAX_SIM_STEPS_PER_FRAME;
}

/**
 * The step end-times for advancing the simulation from `prevMs` to
 * `nowMs`, in ascending order, always ending exactly at `nowMs`.
 * Returns a fresh array (test/debug helper); the hot path uses
 * {@link runSimSteps}, which allocates nothing.
 */
export function planSimSteps(
  prevMs: number,
  nowMs: number,
  options: SimStepOptions = {},
): number[] {
  const steps: number[] = [];
  runSimSteps(prevMs, nowMs, (t) => { steps.push(t); }, options);
  return steps;
}

/**
 * Invoke `step(t)` for every simulation substep in (prevMs, nowMs].
 * Exactly one call — at `nowMs` — when the interval is empty, backwards,
 * or non-finite (seek/first-frame semantics: judge the current time once).
 */
export function runSimSteps(
  prevMs: number,
  nowMs: number,
  step: (timeMs: number) => void,
  options: SimStepOptions = {},
): void {
  if (!Number.isFinite(nowMs)) return;
  if (!Number.isFinite(prevMs) || nowMs <= prevMs) {
    step(nowMs);
    return;
  }
  const stepMs = resolveStepMs(options.stepMs);
  const maxSteps = resolveMaxSteps(options.maxSteps);
  const span = nowMs - prevMs;
  const naturalCount = Math.ceil(span / stepMs);
  if (naturalCount <= maxSteps) {
    // Fixed-rate replay: prev + k*step, with the final step clamped to now
    // so judgement lands on the exact audio-clock time of this frame.
    for (let t = prevMs + stepMs; t < nowMs; t += stepMs) {
      step(t);
    }
    step(nowMs);
    return;
  }
  // Hitch catch-up: widen the spacing evenly, keep the count bounded,
  // and still finish exactly on now.
  const widened = span / maxSteps;
  for (let i = 1; i < maxSteps; i++) {
    step(prevMs + widened * i);
  }
  step(nowMs);
}

/** Stateful simulation clock: remembers the last judged song-time. */
export interface SimClock {
  readonly last: number;
  /** Advance to `nowMs`, invoking `step` per substep. Returns `nowMs`. */
  advance(nowMs: number, step: (timeMs: number) => void, options?: SimStepOptions): number;
  /** Re-anchor without stepping (seek/skip/restart/pause boundaries). */
  reset(timeMs: number): void;
}

export function createSimClock(initialMs: number = Number.NEGATIVE_INFINITY): SimClock {
  let last = initialMs;
  return {
    get last() { return last; },
    advance(nowMs, step, options) {
      if (!Number.isFinite(nowMs)) return last;
      runSimSteps(last, nowMs, step, options);
      last = nowMs;
      return last;
    },
    reset(timeMs) {
      last = timeMs;
    },
  };
}
