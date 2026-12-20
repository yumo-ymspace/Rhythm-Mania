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

import type { HitObject } from '../../../types';
import { LAZER_HOLD_RULES_VERSION } from '../ruleset/index';

/** Note is done for lane/miss-cursor purposes; holds with an open tail are not settled. */
export const isFullySettled = (n: HitObject): boolean => {
  if (n.type !== 'hold') return n.isHit || n.isMissed;
  return !!n.holdState && n.holdState.isHeadJudged && n.holdState.isTailJudged;
};

export const isHeadOpenV3 = (n: HitObject) => n.type === 'hold'
  ? !n.holdState?.isHeadJudged
  : (!n.isHit && !n.isMissed);

export const isGraceOpen = (n: HitObject) => n.type === 'hold' && n.isHit && !n.isReleased && !n.isHoldFailed && n.releaseGraceUntil !== undefined;

export const isHittableOpen = (n: HitObject) => (!n.isHit && !n.isMissed) ||
  (n.type === 'hold' && n.isMissed && !n.isHit && !n.isReleased && !n.isHoldFailed);

export const isHoldingOpen = (n: HitObject) => n.type === 'hold' && n.holdRulesVersion === LAZER_HOLD_RULES_VERSION &&
  !!n.holdState && n.holdState.isHeadJudged && !n.holdState.isTailJudged && n.holdState.isHolding;

export const isActiveHoldOpen = (n: HitObject) => n.type === 'hold' && !n.isReleased &&
  !!n.holdState && n.holdState.isHeadJudged && !n.holdState.isTailJudged;
