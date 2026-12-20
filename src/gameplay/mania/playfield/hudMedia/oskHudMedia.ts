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

import type { JudgementType } from '../../../../types';
import type { ManiaSkinBlock, ParsedSkinIni } from '../../../../utils/beatmaps/skinIni';
import { findSkinAnimationFrames, findSkinAsset } from '../skins/oskAssets';

/**
 * Object URLs the DOM HUD draws from an imported `.osk` skin: score/combo
 * digit sprites and judgement bursts. Every entry is optional; a missing
 * sprite means the HUD keeps its procedural fallback for that element only.
 */
export interface OskHudMedia {
  scoreDigits: Record<string, string>;
  comboDigits: Record<string, string>;
  scoreOverlap: number;
  comboOverlap: number;
  judgements: Partial<Record<JudgementType, string>>;
  judgementFrames: Partial<Record<JudgementType, string[]>>;
}

export const OSK_JUDGEMENT_BASENAMES: Record<JudgementType, string> = {
  perfect: 'mania-hit300g',
  great: 'mania-hit300',
  good: 'mania-hit200',
  ok: 'mania-hit100',
  meh: 'mania-hit50',
  miss: 'mania-hit0',
};

/** Digit-sprite asset keys for a `[Fonts]` prefix (`score`, `combo`, ...). */
export function resolveOskDigitAssets(
  assetKeys: ReadonlySet<string>,
  prefix: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  const names: Array<[string, string]> = [
    ...Array.from({ length: 10 }, (_, d) => [String(d), `${prefix}-${d}`] as [string, string]),
    ['dot', `${prefix}-dot`],
    ['percent', `${prefix}-percent`],
    ['x', `${prefix}-x`],
    ['comma', `${prefix}-comma`],
  ];
  for (const [glyph, base] of names) {
    const hit = findSkinAsset(assetKeys, base) ?? findSkinAsset(assetKeys, base.replace(/-(\w)$/, '$1'));
    if (hit) out[glyph] = hit;
  }
  return out;
}

/** Judgement-burst asset key for a judgement (ini `Hit*` or default). */
export function resolveOskJudgementAsset(
  assetKeys: ReadonlySet<string>,
  block: ManiaSkinBlock | null,
  judgement: JudgementType,
): { still: string | null; frames: string[] } {
  const iniKey = {
    perfect: 'hit300g', great: 'hit300', good: 'hit200',
    ok: 'hit100', meh: 'hit50', miss: 'hit0',
  }[judgement];
  const iniPath = block?.images[iniKey];
  const base = iniPath || OSK_JUDGEMENT_BASENAMES[judgement];
  const frames = findSkinAnimationFrames(assetKeys, base);
  if (frames.length > 0) return { still: frames[0] ?? null, frames };
  return { still: findSkinAsset(assetKeys, base), frames: [] };
}

/** Judgement burst: 50ms frames looping; FadeIn 20 + 160 hold + FadeOut 40; lazer scale chains (miss tilts). */
export function lazerJudgementState(ageMs: number, isMiss: boolean, frameCount: number, seed: number): { frame: number; scale: number; opacity: number; rotationDeg: number } {
  const age = Math.max(0, ageMs);
  const frame = frameCount > 0 ? Math.floor(age / 50) % frameCount : 0;
  const opacity = age < 20 ? age / 20 : age <= 180 ? 1 : Math.max(0, 1 - (age - 180) / 40);
  let scale: number;
  let rotationDeg = 0;
  if (isMiss) {
    const t = Math.min(1, age / 100);
    const eased = 1 - (1 - t) * (1 - t) * (1 - t);
    scale = 1.2 + (1 - 1.2) * eased;
    const rand = Math.sin(seed * 127.1) * 43758.5453;
    rotationDeg = ((rand - Math.floor(rand)) * 2 - 1) * 5.73 * eased;
  } else if (age <= 40) scale = 0.8 + 0.2 * (age / 40);
  else if (age <= 80) scale = 0.85 + (0.7 - 0.85) * ((age - 40) / 40);
  else if (age < 180) scale = 0.7;
  else if (age < 220) scale = 0.7 + (0.4 - 0.7) * ((age - 180) / 40);
  else scale = 0.4;
  return { frame, scale, opacity, rotationDeg };
}

/**
 * Builds the HUD media for one skin. `urlFor` turns an asset key into an
 * object URL (and tracks it for disposal), so the caller keeps ownership of
 * the URL lifecycle.
 */
export function resolveOskHudMedia(
  assetKeys: ReadonlySet<string>,
  block: ManiaSkinBlock | null,
  ini: Pick<ParsedSkinIni, 'scorePrefix' | 'comboPrefix' | 'scoreOverlap' | 'comboOverlap'>,
  urlFor: (assetKey: string | null) => string | undefined,
): OskHudMedia {
  const scoreDigitKeys = resolveOskDigitAssets(assetKeys, ini.scorePrefix);
  const comboDigitKeys = resolveOskDigitAssets(assetKeys, ini.comboPrefix);
  const toUrls = (keys: Record<string, string>): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const [glyph, assetKey] of Object.entries(keys)) {
      const url = urlFor(assetKey);
      if (url) out[glyph] = url;
    }
    return out;
  };
  const judgements: OskHudMedia['judgements'] = {};
  const judgementFrames: OskHudMedia['judgementFrames'] = {};
  (Object.keys(OSK_JUDGEMENT_BASENAMES) as JudgementType[]).forEach((judgement) => {
    const { still, frames } = resolveOskJudgementAsset(assetKeys, block, judgement);
    const stillUrl = urlFor(still);
    if (stillUrl) judgements[judgement] = stillUrl;
    if (frames.length > 1) {
      const urls = frames.map((f) => urlFor(f)).filter((u): u is string => !!u);
      if (urls.length > 1) judgementFrames[judgement] = urls;
    }
  });
  return {
    scoreDigits: toUrls(scoreDigitKeys),
    comboDigits: toUrls(comboDigitKeys),
    scoreOverlap: ini.scoreOverlap,
    comboOverlap: ini.comboOverlap,
    judgements,
    judgementFrames,
  };
}
