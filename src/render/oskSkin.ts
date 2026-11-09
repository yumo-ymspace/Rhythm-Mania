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

import type { JudgementType } from '../types';
import { columnKind, maniaBlockForKeyCount, normalizeSkinAssetPath, type ManiaSkinBlock } from '../utils/skinIni';
import type { StoredSkin } from '../utils/skinImport';
import { AssetLifecycleManager } from '../utils/assetLifecycle';

/**
 * Runtime form of an imported `.osk` skin for one keycount: a packed
 * texture atlas for the WebGL2 playfield plus object URLs for the DOM
 * HUD (score/combo digits, judgement bursts). Every element is optional;
 * a missing region means the renderer/HUD keeps its procedural fallback
 * for that element only (the same per-element fallback osu! uses).
 */
export interface OskSpriteRegion {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Source size in px (drives aspect-correct drawing). */
  w: number;
  h: number;
  /** Display size in px: half of `w`/`h` for `@2x` assets (lazer `Texture.DisplayWidth`). */
  dw?: number | undefined;
  dh?: number;
}

export type OskNotePart = 'note' | 'noteH' | 'noteL' | 'noteT' | 'key' | 'keyD';

export interface ResolvedOskSkin {
  storageId: string;
  name: string;
  keyCount: number;
  atlas: HTMLCanvasElement | null;
  regions: Record<string, OskSpriteRegion>;
  columnWidthRatios: number[] | null;
  /** Fractions of stage width between columns (`ColumnSpacing`); null = contiguous. */
  columnSpacingRatios: number[] | null;
  /** `ColumnLineWidth[0..Keys]` as fractions of stage width (already x0.74 lazer scale). */
  columnLineWidthRatios: number[] | null;
  columnLineColor: OskColumnBackground | null;
  judgementLineColor: OskColumnBackground | null;
  showJudgementLine: boolean;
  /** Skin `Version:` as a number (e.g. 2.5); null when unparseable. */
  skinVersion: number | null;
  /** `WidthForNoteHeightScale / stage width`; null = height from column width. */
  noteHeightScaleRatio: number | null;
  noteBodyStyle: number | null;
  /** Animation frame counts per `${part}:${col}` region key; >1 = animated. */
  frameCounts: Record<string, number>;
  /** `lightingN` quad width per column as a fraction of stage width (lazer ExplosionScale x texture display width); null = no explosion sprite. */
  lightingNWidthRatios: number[] | null;
  /** Same for `lightingL` (lazer HoldNoteLightScale). */
  lightingLWidthRatios: number[] | null;
  /** Stage-light (`mania-stage-light`) animation rate: ini `LightFramePerSecond`, default 60. */
  lightFramePerSecond: number;
  /** Raw ini `LightPosition` (480-space, from top); null = lazer default 413. */
  lightPosition: number | null;
  /** Ini `ColourLight#` tints for the stage light; null entries keep white. */
  columnLightColors: Array<OskColumnBackground | null>;
  stageLeftUrl: string | null;
  stageRightUrl: string | null;
  /** Lazer-clamped `HitPosition / 480`; null keeps the default receptor. */
  hitPositionRatio: number | null;
  /** Ini `Colour#` lane backgrounds; null entries keep the fallback. */
  columnBackgrounds: Array<OskColumnBackground | null>;
  keysUnderNotes: boolean;
  hud: {
    scoreDigits: Record<string, string>;
    comboDigits: Record<string, string>;
    scoreOverlap: number;
    comboOverlap: number;
    judgements: Partial<Record<JudgementType, string>>;
    judgementFrames: Partial<Record<JudgementType, string[]>>;
  };
  dispose: () => void;
}

export const OSK_JUDGEMENT_BASENAMES: Record<JudgementType, string> = {
  perfect: 'mania-hit300g',
  great: 'mania-hit300',
  good: 'mania-hit200',
  ok: 'mania-hit100',
  meh: 'mania-hit50',
  miss: 'mania-hit0',
};

const INI_KEY_FOR_PART: Record<OskNotePart, (col: number) => string> = {
  note: (c) => `noteimage${c}`,
  noteH: (c) => `noteimage${c}h`,
  noteL: (c) => `noteimage${c}l`,
  noteT: (c) => `noteimage${c}t`,
  key: (c) => `keyimage${c}`,
  keyD: (c) => `keyimage${c}d`,
};

function defaultBasenameForPart(part: OskNotePart, kind: 'S' | '1' | '2'): string {
  switch (part) {
    case 'note': return `mania-note${kind}`;
    case 'noteH': return `mania-note${kind}h`;
    case 'noteL': return `mania-note${kind}l`;
    case 'noteT': return `mania-note${kind}t`;
    case 'key': return `mania-key${kind}`;
    case 'keyD': return `mania-key${kind}d`;
  }
}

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

/** First animation frame (`base-0`) for a base name, extension-aware. */
function findFirstAnimationFrame(assetKeys: ReadonlySet<string>, basePath: string): string | null {
  return findSkinAsset(assetKeys, `${basePath.replace(/\.(png|jpe?g)$/i, '')}-0`);
}

/** Resolve one per-column playfield element to an asset key (or null). */
export function resolveOskColumnAsset(
  assetKeys: ReadonlySet<string>,
  block: ManiaSkinBlock | null,
  keyCount: number,
  column: number,
  part: OskNotePart,
): string | null {
  const iniPath = block?.images[INI_KEY_FOR_PART[part](column)];
  if (iniPath) {
    const hit = findSkinAsset(assetKeys, iniPath);
    if (hit) return hit;
  }
  const fallback = defaultBasenameForPart(part, columnKind(keyCount, column));
  const hit = findSkinAsset(assetKeys, fallback);
  if (hit) return hit;
  // Lazer GetAnimation also serves skins that ship only animation frames
  // (`mania-note1T-0.png`, no still), including a single-frame animation.
  if (iniPath) {
    const frame = findFirstAnimationFrame(assetKeys, iniPath);
    if (frame) return frame;
  }
  return findFirstAnimationFrame(assetKeys, fallback);
}

/**
 * Hold-note head sprite, lazer LegacyHoldNoteHeadPiece chain:
 * `NoteImage#H` / `mania-note{H}` first, then the plain note sprite.
 */
export function resolveOskHoldHeadAsset(
  assetKeys: ReadonlySet<string>,
  block: ManiaSkinBlock | null,
  keyCount: number,
  column: number,
): string | null {
  return resolveOskColumnAsset(assetKeys, block, keyCount, column, 'noteH')
    ?? resolveOskColumnAsset(assetKeys, block, keyCount, column, 'note');
}

/**
 * Hold-note tail (note end) sprite, lazer LegacyHoldNoteTailPiece chain:
 * `NoteImage#T` / `mania-note{T}`, then the head sprite, then the plain
 * note sprite. Many skins ship no dedicated tail file and rely on this.
 */
export function resolveOskHoldTailAsset(
  assetKeys: ReadonlySet<string>,
  block: ManiaSkinBlock | null,
  keyCount: number,
  column: number,
): string | null {
  return resolveOskColumnAsset(assetKeys, block, keyCount, column, 'noteT')
    ?? resolveOskHoldHeadAsset(assetKeys, block, keyCount, column);
}

/** Resolve a named stage/lighting element (`stagelight`, `lightingn`, ...). */
export function resolveOskNamedAsset(
  assetKeys: ReadonlySet<string>,
  block: ManiaSkinBlock | null,
  iniKey: string,
  defaultBasename: string,
): string | null {
  const iniPath = block?.images[iniKey];
  if (iniPath) {
    const hit = findSkinAsset(assetKeys, iniPath);
    if (hit) return hit;
  }
  // Some skins ship only animation frames (`lightingN-0.png`, no still).
  return findSkinAsset(assetKeys, defaultBasename) ?? findSkinAsset(assetKeys, `${defaultBasename}-0`);
}

export interface OskColumnBackground {
  r: number;
  g: number;
  b: number;
  /** 0..1 */
  a: number;
}

/**
 * Per-column lane backgrounds from the ini `Colour1..ColourN` entries
 * (`#rrggbb` or `#rrggbbaa`). Null entries keep the fallback lane look.
 */
export function resolveOskColor(block: ManiaSkinBlock | null, key: string): OskColumnBackground | null {
  const hex = block?.colors[key];
  if (!hex || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return null;
  return {
    r: parseInt(hex.slice(1, 3), 16) / 255,
    g: parseInt(hex.slice(3, 5), 16) / 255,
    b: parseInt(hex.slice(5, 7), 16) / 255,
    a: hex.length === 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1,
  };
}

export function resolveOskColumnBackgrounds(
  block: ManiaSkinBlock | null,
  keyCount: number,
): Array<OskColumnBackground | null> {
  return Array.from({ length: keyCount }, (_, i) => resolveOskColor(block, `colour${i + 1}`));
}

/** Stage width in skin.ini units: sum of column widths + spacings (defaults 30/col). */
function oskStageWidthUnits(block: ManiaSkinBlock, keyCount: number): number {
  const widths = block.columnWidth;
  const sumW = widths && widths.length === keyCount && widths.every((w) => w > 0)
    ? widths.reduce((a, b) => a + b, 0)
    : 30 * keyCount;
  const spacing = block.columnSpacing;
  const sumS = spacing && spacing.length === keyCount - 1 ? spacing.reduce((a, b) => a + Math.max(0, b), 0) : 0;
  return sumW + sumS;
}

export interface OskColumnLayout { widthRatios: number[]; spacingRatios: number[] }

/** Column widths + spacings as fractions of total stage width (lazer ColumnFlow parity). */
export function oskColumnLayout(block: ManiaSkinBlock | null, keyCount: number): OskColumnLayout | null {
  if (!block || block.keys !== keyCount) return null;
  const widths = block.columnWidth;
  if (!widths || widths.length !== keyCount || widths.some((w) => !(w > 0))) return null;
  const spacingRaw = block.columnSpacing;
  const spacing = spacingRaw && spacingRaw.length === keyCount - 1 && spacingRaw.every((s) => Number.isFinite(s) && s >= 0)
    ? spacingRaw
    : Array.from({ length: Math.max(0, keyCount - 1) }, () => 0);
  const total = widths.reduce((a, b) => a + b, 0) + spacing.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return null;
  return { widthRatios: widths.map((w) => w / total), spacingRatios: spacing.map((s) => s / total) };
}

/**
 * `ColumnLineWidth[0..Keys]` as fractions of stage width. Lazer fills the
 * array with a default of 2, does not apply the 1.6 scale factor to line
 * widths, then draws each line at x0.74 scale.
 */
/** Lane lines draw 1.5x thicker than the lazer x0.74 ColumnLineWidth scale. */
export const OSK_COLUMN_LINE_WIDTH_SCALE = 1.5;
export function oskColumnLineWidthRatios(block: ManiaSkinBlock | null, keyCount: number): number[] | null {
  if (!block || block.keys !== keyCount) return null;
  const stageW = oskStageWidthUnits(block, keyCount);
  if (!(stageW > 0)) return null;
  const raw = block.columnLineWidth;
  return Array.from({ length: keyCount + 1 }, (_, i) => {
    const rawValue = raw?.[i];
    const v = rawValue !== undefined && Number.isFinite(rawValue) ? Math.max(0, rawValue) : 2;
    return (v * 0.74 * OSK_COLUMN_LINE_WIDTH_SCALE) / stageW;
  });
}

/** `WidthForNoteHeightScale` relative to stage width; null = derive from column width. */
export function oskNoteHeightScaleRatio(block: ManiaSkinBlock | null, keyCount: number): number | null {
  const scale = block?.widthForNoteHeightScale;
  if (!block || block.keys !== keyCount || scale === undefined || !Number.isFinite(scale) || scale <= 0) return null;
  const stageW = oskStageWidthUnits(block, keyCount);
  return stageW > 0 ? scale / stageW : null;
}

export function oskSkinVersionNumber(version: string): number | null {
  // Lazer treats `Version: latest` as the current skin version.
  if (version.trim().toLowerCase() === 'latest') return 999;
  const n = Number.parseFloat(version);
  return Number.isFinite(n) ? n : null;
}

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

export function resolveOskKeyAsset(
  assetKeys: ReadonlySet<string>,
  block: ManiaSkinBlock | null,
  keyCount: number,
  column: number,
  down: boolean,
): string | null {
  const iniPath = block?.images[down ? `keyimage${column}d` : `keyimage${column}`];
  if (iniPath) {
    const hit = findSkinAsset(assetKeys, iniPath);
    if (hit) return hit;
  }
  return findSkinAsset(assetKeys, defaultBasenameForPart(down ? 'keyD' : 'key', columnKind(keyCount, column)));
}

/** Lazer lighting scale: skin < 2.5 always 1; else width/30 with ColumnWidth/30 fallback (DEFAULT_COLUMN_SIZE = 30 x 1.6). */
function lazerLightingScale(widths: number[] | undefined, block: ManiaSkinBlock | null, skinVersion: number | null, column: number): number {
  if (!block || (skinVersion ?? 1) < 2.5) return 1;
  const w = widths?.[column];
  if (w !== undefined && Number.isFinite(w) && w !== 0) return w / 30;
  const cw = block.columnWidth?.[column];
  return cw !== undefined && Number.isFinite(cw) && cw > 0 ? cw / 30 : 1;
}

export function oskExplosionScale(block: ManiaSkinBlock | null, skinVersion: number | null, column: number): number {
  return lazerLightingScale(block?.explosionWidth, block, skinVersion, column);
}

export function oskHoldNoteLightScale(block: ManiaSkinBlock | null, skinVersion: number | null, column: number): number {
  return lazerLightingScale(block?.holdNoteLightWidth, block, skinVersion, column);
}

/** Note/head/tail sprites: lazer GetAnimation default frame length (60fps), looping, global clock phase. */
export function lazerNoteFrameIndex(timeMs: number, frameCount: number): number {
  if (frameCount <= 1) return 0;
  return Math.floor(Math.max(0, timeMs) / (1000 / 60)) % frameCount;
}

/** Hold bodies: lazer LegacyBodyPiece frameLength 30ms, frame 0 until the hold is being hit. */
export function lazerBodyFrameIndex(holdAgeMs: number, frameCount: number): number {
  if (frameCount <= 1) return 0;
  return Math.floor(Math.max(0, holdAgeMs) / 30) % frameCount;
}

/** Hit explosion (lightingN) / hold light (lightingL): frameLength = max(60fps, 170ms spread over all frames). */
export function lazerLightingFrameLength(frameCount: number): number {
  return frameCount > 0 ? Math.max(1000 / 60, 170 / frameCount) : 1000 / 60;
}

/** Explosion envelope: FadeInFromZero(80) then FadeOut(120); frames never loop. Null = not showing. */
export function lazerExplosionState(ageMs: number, frameCount: number): { frame: number; alpha: number } | null {
  if (frameCount <= 0 || ageMs < 0 || ageMs >= 200) return null;
  const frame = Math.min(frameCount - 1, Math.floor(ageMs / lazerLightingFrameLength(frameCount)));
  const alpha = ageMs < 80 ? ageMs / 80 : 1 - (ageMs - 80) / 120;
  return { frame, alpha };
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
 * Native lazer sprite height on screen: skin sprites that are only
 * width-relative in lazer (hit target, keys, stage light, stage bottom)
 * keep their texture display height in the 768-unit playfield space,
 * scaled by canvas height — never aspect-stretched from their width.
 */
export function lazerSpriteHeightPx(displayHeight: number, canvasHeight: number, scale = 1): number {
  return displayHeight * scale * (canvasHeight / 768);
}

export function oskColumnWidthRatios(block: ManiaSkinBlock | null, keyCount: number): number[] | null {
  const widths = block?.columnWidth;
  if (!widths || widths.length !== keyCount || widths.some((w) => !(w > 0))) return null;
  const total = widths.reduce((a, b) => a + b, 0);
  return total > 0 ? widths.map((w) => w / total) : null;
}

export function oskHitPositionRatio(block: ManiaSkinBlock | null): number | null {
  const hit = block?.hitPosition;
  if (hit === undefined || !Number.isFinite(hit)) return null;
  // Lazer: HitPosition is clamped to 240..480 in the 480px space before the
  // (480 - value) * 1.6 conversion, so the receptor sits in the lower half.
  return Math.min(480, Math.max(240, hit)) / 480;
}

interface DecodedImage { bitmap: ImageBitmap | HTMLImageElement; w: number; h: number }

async function decodeSkinImage(bytes: ArrayBuffer): Promise<DecodedImage | null> {
  try {
    const blob = new Blob([bytes.slice(0)], { type: 'image/png' });
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      return { bitmap, w: bitmap.width, h: bitmap.height };
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return { bitmap: img, w: img.naturalWidth, h: img.naturalHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

const MAX_ATLAS_SIZE = 4096;

/** Shelf-pack decoded sprites into one atlas canvas. */
function packAtlas(
  images: Array<{ key: string; img: DecodedImage; dw?: number | undefined; dh?: number | undefined }>,
): { canvas: HTMLCanvasElement | null; regions: Record<string, OskSpriteRegion> } {
  const regions: Record<string, OskSpriteRegion> = {};
  if (images.length === 0 || typeof document === 'undefined') return { canvas: null, regions };
  const sorted = [...images].sort((a, b) => b.img.h - a.img.h);
  // First pass: shelf layout to learn the required height.
  const placements: Array<{ key: string; img: DecodedImage; x: number; y: number; dw?: number | undefined; dh?: number | undefined }> = [];
  let x = 0;
  let y = 0;
  let shelfH = 0;
  for (const item of sorted) {
    if (item.img.w > MAX_ATLAS_SIZE || item.img.h > MAX_ATLAS_SIZE) continue;
    if (x + item.img.w > MAX_ATLAS_SIZE) {
      x = 0;
      y += shelfH;
      shelfH = 0;
    }
    if (y + item.img.h > MAX_ATLAS_SIZE) break;
    placements.push({ key: item.key, img: item.img, x, y, dw: item.dw, dh: item.dh });
    x += item.img.w;
    shelfH = Math.max(shelfH, item.img.h);
  }
  const atlasH = y + shelfH;
  if (placements.length === 0 || atlasH === 0) return { canvas: null, regions };
  const canvas = document.createElement('canvas');
  canvas.width = MAX_ATLAS_SIZE;
  canvas.height = Math.min(MAX_ATLAS_SIZE, atlasH);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { canvas: null, regions };
  for (const p of placements) {
    ctx.drawImage(p.img.bitmap as CanvasImageSource, p.x, p.y);
    regions[p.key] = {
      u0: p.x / canvas.width,
      v0: p.y / canvas.height,
      u1: (p.x + p.img.w) / canvas.width,
      v1: (p.y + p.img.h) / canvas.height,
      w: p.img.w,
      h: p.img.h,
      dw: p.dw ?? p.img.w,
      dh: p.dh ?? p.img.h,
    };
  }
  return { canvas, regions };
}

const resolvedSkinCache = new Map<string, Promise<ResolvedOskSkin>>();

export function resolveOskSkin(skin: StoredSkin, keyCount: number): Promise<ResolvedOskSkin> {
  const cacheKey = `${skin.id}:${keyCount}`;
  const cached = resolvedSkinCache.get(cacheKey);
  if (cached) return cached;
  const promise = buildResolvedOskSkin(skin, keyCount);
  resolvedSkinCache.set(cacheKey, promise);
  return promise;
}

export function evictResolvedOskSkin(storageId: string): void {
  for (const key of [...resolvedSkinCache.keys()]) {
    if (key.startsWith(`${storageId}:`)) {
      void resolvedSkinCache.get(key)?.then((skin) => skin.dispose()).catch(() => undefined);
      resolvedSkinCache.delete(key);
    }
  }
}

async function buildResolvedOskSkin(skin: StoredSkin, keyCount: number): Promise<ResolvedOskSkin> {
  const ini = skin.ini;
  const block = maniaBlockForKeyCount(ini, keyCount);
  const assetKeys = new Set(Object.keys(skin.assets));
  const hudUrls: string[] = [];
  const urlFor = (assetKey: string | null): string | undefined => {
    if (!assetKey || !skin.assets[assetKey]) return undefined;
    const url = AssetLifecycleManager.registerArrayBuffer(skin.assets[assetKey].slice(0), 'image/png');
    hudUrls.push(url);
    return url;
  };

  // Playfield elements to decode into the atlas.
  const wanted = new Map<string, string>(); // region key -> asset key
  const frameCounts: Record<string, number> = {};
  for (let col = 0; col < keyCount; col++) {
    const parts: OskNotePart[] = ['note', 'noteH', 'noteL', 'noteT', 'key', 'keyD'];
    for (const part of parts) {
      // Hold heads/tails resolve through the lazer fallback chain
      // (tail -> head -> note, head -> note) so skins without a dedicated
      // tail sprite still draw their note ends.
      const chain: OskNotePart[] = part === 'noteT'
        ? ['noteT', 'noteH', 'note']
        : part === 'noteH'
          ? ['noteH', 'note']
          : [part];
      let assetKey: string | null = null;
      let provider: OskNotePart = part;
      for (const candidatePart of chain) {
        const hit = resolveOskColumnAsset(assetKeys, block, keyCount, col, candidatePart);
        if (hit) {
          assetKey = hit;
          provider = candidatePart;
          break;
        }
      }
      if (part === 'key' || part === 'keyD') {
        // Lazer KeyArea uses GetTexture, never GetAnimation: keys stay on
        // their still sprite and frame-only keys (`mania-key1-0.png` with
        // no still) draw nothing at all. Replicated on purpose.
        const keyAsset = resolveOskKeyAsset(assetKeys, block, keyCount, col, part === 'keyD');
        if (keyAsset) wanted.set(`${part}:${col}`, keyAsset);
        continue;
      }
      if (assetKey) wanted.set(`${part}:${col}`, assetKey);
      // Animated variants (`base-0`, `base-1`, ...): pack up to 24 frames so
      // the renderer can cycle them like lazer's GetAnimation does. Frames
      // come from the chain part that actually supplied the sprite.
      const iniPath = block?.images[INI_KEY_FOR_PART[provider](col)];
      const base = iniPath || defaultBasenameForPart(provider, columnKind(keyCount, col));
      const frames = findSkinAnimationFrames(assetKeys, base).slice(0, 24);
      if (frames.length > 1) {
        frameCounts[`${part}:${col}`] = frames.length;
        frames.forEach((frameKey, f) => wanted.set(`${part}:${col}#${f}`, frameKey));
      }
    }
  }
  // Stage left/right side art is not packed: it decorates the area
  // outside the lanes in osu!, but this playfield's canvas is exactly
  // the lane area, and the (often 2400px) panels would starve the atlas.
  const named: Array<[string, string, string]> = [
    ['stageBottom', 'stagebottom', 'mania-stage-bottom'],
    ['stageHint', 'stagehint', 'mania-stage-hint'],
    ['stageLight', 'stagelight', 'mania-stage-light'],
    ['lightingN', 'lightingn', 'lightingn'],
    ['lightingL', 'lightingl', 'lightingl'],
    ['warningArrow', 'warningarrow', 'mania-warningarrow'],
  ];
  for (const [regionKey, iniKey, basename] of named) {
    // Animated stage/lighting sprites (lazer GetAnimation callers:
    // stage-bottom, stage-light, lightingN, lightingL): pack every
    // sequential frame so the renderer can play them back. The stage
    // hint stays still-only (lazer HitTarget uses GetTexture).
    if (regionKey === 'stageBottom' || regionKey === 'stageLight' || regionKey === 'lightingN' || regionKey === 'lightingL') {
      const base = block?.images[iniKey] || basename;
      const frames = findSkinAnimationFrames(assetKeys, base);
      if (frames.length > 1) {
        frameCounts[regionKey] = frames.length;
        frames.forEach((frameKey, f) => wanted.set(`${regionKey}#${f}`, frameKey));
        const firstFrame = frames[0];
        if (firstFrame) wanted.set(regionKey, firstFrame);
        continue;
      }
    }
    if (regionKey === 'stageHint') {
      // Lazer HitTarget reads the hint with GetTexture: a frame-only
      // hint (`mania-stage-hint-0.png`, no still) draws no hint sprite.
      const iniPath = block?.images[iniKey];
      const hit = (iniPath ? findSkinAsset(assetKeys, iniPath) : null) ?? findSkinAsset(assetKeys, basename);
      if (hit) wanted.set(regionKey, hit);
      continue;
    }
    const assetKey = resolveOskNamedAsset(assetKeys, block, iniKey, basename);
    if (assetKey) wanted.set(regionKey, assetKey);
  }

  const decodedByAsset = new Map<string, DecodedImage | null>();
  await Promise.all([...new Set(wanted.values())].map(async (assetKey) => {
    const assetData = skin.assets[assetKey];
    decodedByAsset.set(assetKey, assetData ? await decodeSkinImage(assetData) : null);
  }));
  const atlasImages: Array<{ key: string; img: DecodedImage; dw?: number | undefined; dh?: number | undefined }> = [];
  for (const [regionKey, assetKey] of wanted) {
    const img = decodedByAsset.get(assetKey);
    // 1x1 sprites are empty placeholders in real skins (e.g. a blank
    // `mania-stage-hint.png`): treat them as missing so fallbacks draw.
    if (img && img.w > 1 && img.h > 1) {
      const hd = /@2x\.(png|jpe?g)$/i.test(assetKey);
      atlasImages.push({ key: regionKey, img, dw: hd ? img.w / 2 : img.w, dh: hd ? img.h / 2 : img.h });
    }
  }
  const { canvas, regions } = packAtlas(atlasImages);
  for (const img of decodedByAsset.values()) {
    if (img && typeof ImageBitmap !== 'undefined' && img.bitmap instanceof ImageBitmap) img.bitmap.close();
  }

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
  const judgements: ResolvedOskSkin['hud']['judgements'] = {};
  const judgementFrames: ResolvedOskSkin['hud']['judgementFrames'] = {};
  (Object.keys(OSK_JUDGEMENT_BASENAMES) as JudgementType[]).forEach((judgement) => {
    const { still, frames } = resolveOskJudgementAsset(assetKeys, block, judgement);
    const stillUrl = urlFor(still);
    if (stillUrl) judgements[judgement] = stillUrl;
    if (frames.length > 1) {
      const urls = frames.map((f) => urlFor(f)).filter((u): u is string => !!u);
      if (urls.length > 1) judgementFrames[judgement] = urls;
    }
  });

  const layout = oskColumnLayout(block, keyCount);
  const skinVersion = oskSkinVersionNumber(skin.version || ini.version);
  // Lighting quad widths as stage-width fractions: lazer draws the
  // texture at display width x lighting scale inside a stage whose
  // width is the sum of the (unscaled) column widths + spacings.
  const stageUnits = block ? oskStageWidthUnits(block, keyCount) : 30 * keyCount;
  const lightingRatios = (regionKey: string, scaleFor: (col: number) => number): number[] | null => {
    const region = regions[regionKey];
    if (!region || !(stageUnits > 0)) return null;
    const dw = region.dw ?? region.w;
    return Array.from({ length: keyCount }, (_, col) => (dw * scaleFor(col)) / stageUnits);
  };
  const stageLeftKey = resolveOskNamedAsset(assetKeys, block, 'stageleft', 'mania-stage-left');
  const stageRightKey = resolveOskNamedAsset(assetKeys, block, 'stageright', 'mania-stage-right');
  const white = { r: 1, g: 1, b: 1, a: 1 };
  let disposed = false;
  return {
    storageId: skin.id,
    name: skin.name,
    keyCount,
    atlas: canvas,
    regions,
    columnWidthRatios: layout?.widthRatios ?? oskColumnWidthRatios(block, keyCount),
    columnSpacingRatios: layout && layout.spacingRatios.some((s) => s > 0) ? layout.spacingRatios : null,
    columnLineWidthRatios: oskColumnLineWidthRatios(block, keyCount),
    columnLineColor: resolveOskColor(block, 'colourcolumnline') ?? (block ? white : null),
    judgementLineColor: resolveOskColor(block, 'colourjudgementline') ?? (block ? white : null),
    showJudgementLine: block?.judgementLine ?? true,
    skinVersion,
    noteHeightScaleRatio: oskNoteHeightScaleRatio(block, keyCount),
    noteBodyStyle: block?.noteBodyStyle ?? null,
    frameCounts,
    lightingNWidthRatios: lightingRatios('lightingN', (col) => oskExplosionScale(block, skinVersion, col)),
    lightingLWidthRatios: lightingRatios('lightingL', (col) => oskHoldNoteLightScale(block, skinVersion, col)),
    lightFramePerSecond: block?.lightFramePerSecond ?? 60,
    lightPosition: block?.lightPosition ?? null,
    columnLightColors: Array.from({ length: keyCount }, (_, i) => resolveOskColor(block, `colourlight${i + 1}`)),
    stageLeftUrl: urlFor(stageLeftKey) ?? null,
    stageRightUrl: urlFor(stageRightKey) ?? null,
    hitPositionRatio: oskHitPositionRatio(block),
    columnBackgrounds: resolveOskColumnBackgrounds(block, keyCount),
    keysUnderNotes: block?.keysUnderNotes === true,
    hud: {
      scoreDigits: toUrls(scoreDigitKeys),
      comboDigits: toUrls(comboDigitKeys),
      scoreOverlap: ini.scoreOverlap,
      comboOverlap: ini.comboOverlap,
      judgements,
      judgementFrames,
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const url of hudUrls) AssetLifecycleManager.releaseSpecific(url);
    },
  };
}
