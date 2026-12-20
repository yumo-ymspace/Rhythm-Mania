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

import type { VisibleNote } from '../types';

export function isHoldBodyAnchored(note: Pick<VisibleNote, 'type' | 'isHit' | 'isMissed' | 'isReleased' | 'isHoldFailed' | 'isHolding'>): boolean {
  if (note.type !== 'hold' || !note.isHit || note.isMissed || note.isReleased || note.isHoldFailed) {
    return false;
  }
  return note.isHolding === true;
}

/**
 * True when a long note has been fully hit (head hit + tail released
 * successfully). The whole body has been consumed into the receptor, so
 * renderers must draw nothing - neither above nor underneath the receptor.
 *
 * Success is explicitly flagged by `isReleaseHit`.
 */
export function isHoldSuccessfullyCompleted(note: Pick<VisibleNote, 'type' | 'isReleaseHit'>): boolean {
  return note.type === 'hold' && note.isReleaseHit === true;
}
