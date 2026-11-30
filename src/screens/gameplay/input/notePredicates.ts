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

import type { HitObject } from '../../../types';
import { LAZER_HOLD_RULES_VERSION } from '../../../ruleset/mania';
import { HOLD_TICK_RULES_VERSION } from '../../../utils/holdTickRules';

/** Note is done for lane/miss-cursor purposes; holds with an open tail are not settled. */
export const isFullySettled = (n: HitObject): boolean => {
  if (n.type !== 'hold') return n.isHit || n.isMissed;
  if (n.holdRulesVersion === LAZER_HOLD_RULES_VERSION && n.holdState) {
    return n.holdState.isHeadJudged && n.holdState.isTailJudged;
  }
  if (n.holdRulesVersion === HOLD_TICK_RULES_VERSION) {
    return !!n.isReleased;
  }
  return (!!n.isReleased || !!n.isHoldFailed) && (!!n.isHit || !!n.isMissed);
};

export const isHeadOpenV3 = (n: HitObject) => n.type === 'hold'
  ? (n.holdState ? !n.holdState.isHeadJudged : (!n.isHit && !n.isMissed))
  : (!n.isHit && !n.isMissed);

export const isEarlyReleasedOpen = (n: HitObject) => n.type === 'hold' && n.holdRulesVersion === HOLD_TICK_RULES_VERSION &&
  n.isHit && !n.isReleased && !n.isHoldFailed && n.earlyReleaseTime !== undefined;

export const isGraceOpen = (n: HitObject) => n.type === 'hold' && n.isHit && !n.isReleased && !n.isHoldFailed && n.releaseGraceUntil !== undefined;

export const isHittableOpen = (n: HitObject) => (!n.isHit && !n.isMissed) ||
  (n.type === 'hold' && n.isMissed && !n.isHit && !n.isReleased && !n.isHoldFailed);

export const isHoldingOpen = (n: HitObject) => n.type === 'hold' && n.holdRulesVersion === LAZER_HOLD_RULES_VERSION &&
  !!n.holdState && n.holdState.isHeadJudged && !n.holdState.isTailJudged && n.holdState.isHolding;

export const isActiveHoldOpen = (n: HitObject) => n.type === 'hold' && !n.isReleased &&
  (n.holdRulesVersion === HOLD_TICK_RULES_VERSION
    ? (n.isHeadHit || n.tailEngagedTime !== undefined || n.releaseZoneArmedTime !== undefined)
    : (n.isHit && !n.isHoldFailed));
