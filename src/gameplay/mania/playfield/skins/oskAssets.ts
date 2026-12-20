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

import { normalizeSkinAssetPath } from '../../../../utils/beatmaps/skinIni';

/** Candidate asset paths for a base name, HD (`@2x`) first. */
export function skinAssetCandidates(basePath: string): string[] {
  const normalized = normalizeSkinAssetPath(basePath);
  const withExt = /\.(png|jpe?g)$/.test(normalized) ? normalized : `${normalized}.png`;
  const hd = withExt.replace(/(\.(png|jpe?g))$/, '@2x$1');
  return hd === withExt ? [withExt] : [hd, withExt];
}

/** Find an asset key by exact path, else by basename (subfolder skins). */
export function findSkinAsset(assetKeys: ReadonlySet<string>, basePath: string): string | null {
  for (const candidate of skinAssetCandidates(basePath)) {
    if (assetKeys.has(candidate)) return candidate;
  }
  // Basename fallback prefers the shallowest path: lazer/stable resolve
  // mania images from the skin root, so a root file shadows nested copies.
  let best: string | null = null;
  let bestDepth = Infinity;
  for (const candidate of skinAssetCandidates(basePath)) {
    const base = candidate.split('/').pop() || candidate;
    for (const key of assetKeys) {
      if ((key.split('/').pop() || key) !== base) continue;
      const depth = key.split('/').length;
      if (depth < bestDepth) {
        bestDepth = depth;
        best = key;
      }
    }
    if (best) return best;
  }
  return best;
}

/** Animation frames for a base name: `base-0`, `base-1`, ... if present. */
export function findSkinAnimationFrames(assetKeys: ReadonlySet<string>, basePath: string): string[] {
  const frames: string[] = [];
  for (let i = 0; i < 120; i++) {
    const hit = findSkinAsset(assetKeys, `${basePath}-${i}`);
    if (!hit) break;
    frames.push(hit);
  }
  return frames;
}
