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

// All ManiaHud overlay work flushes on two tiers so the overlay stays cheap
// while feeling live. The fast tier (12.5Hz) owns React score/combo/HP/
// accuracy/judgement, progress + time labels, key-counter DOM, and
// hit-error meters. The slow tier (3Hz) owns the live PENAR counter (slow
// moving, costs a difficulty-table lookup) and the FPS readout. The playfield canvas itself still renders
// every rAF; only the DOM/React overlay is throttled.
export const MANIA_HUD_UPDATE_INTERVAL_MS = 80;
export const MANIA_HUD_SLOW_UPDATE_INTERVAL_MS = 333;
