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

export function laneFromClientX(clientX: number, rect: DOMRect, keyCount: number): number {
  if (!Number.isFinite(clientX) || rect.width <= 0 || keyCount <= 0) return -1;
  const relX = Math.max(0, Math.min(rect.width - 1, clientX - rect.left));
  const idx = Math.floor(relX / (rect.width / keyCount));
  return idx >= 0 && idx < keyCount ? idx : -1;
}

export function isInTouchZone(clientY: number, rect: DOMRect, scrollUpwards: boolean | undefined): boolean {
  const ratio = (clientY - rect.top) / rect.height;
  return scrollUpwards ? ratio <= 0.4 : ratio >= 0.6;
}

export function isInHoldStickyBand(clientY: number, rect: DOMRect, scrollUpwards: boolean | undefined): boolean {
  const ratio = (clientY - rect.top) / rect.height;
  if (scrollUpwards) return ratio <= 0.65;
  return ratio >= 0.35;
}
