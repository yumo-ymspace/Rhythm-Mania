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

import { useRef, type RefObject } from 'react';

interface KeyCounterUiOptions {
  keyCount: number;
  keysPressedRef: RefObject<boolean[]>;
}

export function useKeyCounterUi({ keyCount, keysPressedRef }: KeyCounterUiOptions) {
  const keyPressCountsRef = useRef<number[]>([]);

  // Key-counter DOM flushes at the fast HUD cadence. Input paths only bump
  // refs here; the rAF flush owns `innerText`/class writes. Canvas lane glow
  // stays per-frame so presses still feel instant. Element handles are cached
  // per keyCount so the flush never pays getElementById at 12.5Hz.
  const keyCounterElsRef = useRef<Array<{ count: HTMLElement | null; box: HTMLElement | null }>>([]);
  const cacheKeyCounterEls = () => {
    const cached: Array<{ count: HTMLElement | null; box: HTMLElement | null }> = [];
    for (let i = 0; i < keyCount; i++) {
      cached.push({
        count: document.getElementById(`argon-key-count-${i}`),
        box: document.getElementById(`argon-key-box-${i}`),
      });
    }
    keyCounterElsRef.current = cached;
  };
  const updateKeyCounterUi = (colIndex: number, _isPressed: boolean, incrementCount: boolean = false) => {
    if (colIndex < 0 || colIndex >= keyCount) return;
    if (incrementCount) {
      keyPressCountsRef.current[colIndex] = (keyPressCountsRef.current[colIndex] || 0) + 1;
    }
  };

  const flushKeyCounterUi = () => {
    const counts = keyPressCountsRef.current;
    const pressed = keysPressedRef.current;
    let cached = keyCounterElsRef.current;
    if (cached.length !== keyCount) {
      cacheKeyCounterEls();
      cached = keyCounterElsRef.current;
    }
    for (let i = 0; i < keyCount; i++) {
      const els = cached[i];
      // First flush after mount can race the HUD render: fall back to a
      // one-time lookup and keep the handle for subsequent flushes.
      let countEl = els?.count ?? null;
      if (!countEl) {
        countEl = document.getElementById(`argon-key-count-${i}`);
        if (els) els.count = countEl;
      }
      if (countEl) {
        const next = String(counts[i] || 0);
        if (countEl.innerText !== next) countEl.innerText = next;
      }
      let boxEl = els?.box ?? null;
      if (!boxEl) {
        boxEl = document.getElementById(`argon-key-box-${i}`);
        if (els) els.box = boxEl;
      }
      if (boxEl) {
        const shouldActive = !!pressed[i];
        const isActive = boxEl.classList.contains('argon-key-active');
        if (shouldActive !== isActive) {
          if (shouldActive) boxEl.classList.add('argon-key-active');
          else boxEl.classList.remove('argon-key-active');
        }
      }
    }
  };

  const resetKeyCounterUi = () => {
    keyPressCountsRef.current = new Array(keyCount).fill(0);
    cacheKeyCounterEls();
    const cached = keyCounterElsRef.current;
    for (let i = 0; i < keyCount; i++) {
      const countEl = cached[i]?.count ?? document.getElementById(`argon-key-count-${i}`);
      if (countEl) countEl.innerText = '0';
      const boxEl = cached[i]?.box ?? document.getElementById(`argon-key-box-${i}`);
      if (boxEl) boxEl.classList.remove('argon-key-active');
    }
  };

  // Single-lane press highlight, written synchronously so the bottom-right
  // key boxes react on the input event itself instead of waiting for the
  // next rAF / 80ms HUD flush. Count text still flushes on the slow tier.
  const setKeyBoxActiveImmediate = (colIndex: number, pressed: boolean) => {
    if (colIndex < 0 || colIndex >= keyCount) return;
    let cached = keyCounterElsRef.current;
    if (cached.length !== keyCount) {
      cacheKeyCounterEls();
      cached = keyCounterElsRef.current;
    }
    let boxEl = cached[colIndex]?.box ?? null;
    if (!boxEl) {
      boxEl = document.getElementById(`argon-key-box-${colIndex}`);
      const els = cached[colIndex];
      if (els) els.box = boxEl;
    }
    if (!boxEl) return;
    const isActive = boxEl.classList.contains('argon-key-active');
    if (pressed !== isActive) {
      if (pressed) boxEl.classList.add('argon-key-active');
      else boxEl.classList.remove('argon-key-active');
    }
  };

  // Per-frame press-highlight sync (class-only, no innerText reads): keeps
  // replay/autoplay/hold visuals at frame latency instead of the 80ms HUD
  // tier. Cheap: at most 10 cached class toggles, no layout reads.
  const flushKeyBoxesFast = () => {
    const pressed = keysPressedRef.current;
    let cached = keyCounterElsRef.current;
    if (cached.length !== keyCount) {
      cacheKeyCounterEls();
      cached = keyCounterElsRef.current;
    }
    for (let i = 0; i < keyCount; i++) {
      const els = cached[i];
      let boxEl = els?.box ?? null;
      if (!boxEl) {
        boxEl = document.getElementById(`argon-key-box-${i}`);
        if (els) els.box = boxEl;
      }
      if (boxEl) {
        const shouldActive = !!pressed[i];
        const isActive = boxEl.classList.contains('argon-key-active');
        if (shouldActive !== isActive) {
          if (shouldActive) boxEl.classList.add('argon-key-active');
          else boxEl.classList.remove('argon-key-active');
        }
      }
    }
  };
  // Ref-stable handle so the input-event effect (mounted once) can write the
  // highlight synchronously without a stale closure.
  const keyBoxActiveRef = useRef(setKeyBoxActiveImmediate);
  keyBoxActiveRef.current = setKeyBoxActiveImmediate;
  const flushKeyBoxesFastRef = useRef(flushKeyBoxesFast);
  flushKeyBoxesFastRef.current = flushKeyBoxesFast;

  return {
    updateKeyCounterUi,
    flushKeyCounterUi,
    resetKeyCounterUi,
    keyBoxActiveRef,
    flushKeyBoxesFastRef,
  };
}
