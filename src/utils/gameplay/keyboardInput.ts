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
 * Keyboard-event helpers for gameplay input: physical key-code lookup for
 * custom bindings (layout independent) with a legacy `e.key` fallback,
 * plus event-timestamp delay resolution for the audio clock.
 */
// Low-latency input helpers: resolve the audio-clock time of a DOM input event
// by subtracting main-thread handler delay (performance.now - event.timeStamp).
// Falls back to a fresh audio-clock read when no timestamp is available.
export function resolveEventInputDelayMs(eventTimeStamp?: number): number {
  if (typeof eventTimeStamp !== 'number' || !Number.isFinite(eventTimeStamp)) return 0;
  const delay = performance.now() - eventTimeStamp;
  if (!Number.isFinite(delay)) return 0;
  return Math.max(0, Math.min(100, delay));
}

function codeForBinding(binding: string): string | null {
  if (binding === ' ') return 'Space';
  if (binding === ';') return 'Semicolon';
  if (binding === ',') return 'Comma';
  if (binding === '.') return 'Period';
  if (binding === '/') return 'Slash';
  if (binding === "'") return 'Quote';
  if (binding === '[') return 'BracketLeft';
  if (binding === ']') return 'BracketRight';
  if (binding === '-') return 'Minus';
  if (binding === '=') return 'Equal';
  if (/^[a-zA-Z]$/.test(binding)) return `Key${binding.toUpperCase()}`;
  if (/^[0-9]$/.test(binding)) return `Digit${binding}`;
  return null;
}

// Physical-position lookup first (e.code, layout-independent), then legacy
// e.key fallback so custom key bindings keep working.
export function findColumnForKeyboardEvent(
  e: Pick<KeyboardEvent, 'key' | 'code'>,
  keyLayout: string[],
): number {
  if (e.code) {
    for (let i = 0; i < keyLayout.length; i++) {
      const layoutKey = keyLayout[i];
      if (!layoutKey) continue;
      const expected = codeForBinding(layoutKey);
      if (expected && expected === e.code) return i;
    }
  }
  const key = (e.key || '').toLowerCase();
  return keyLayout.findIndex((k) => (k || '').toLowerCase() === key);
}
