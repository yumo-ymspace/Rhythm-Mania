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
 * Parser for osu! `skin.ini` (the config inside every `.osk` skin archive).
 * Pure and Node-testable: no DOM, no zip handling. The mania-relevant
 * contract (per the osu! wiki skin.ini reference):
 * - `[Mania]` repeats once per keycount, each block starting with `Keys: N`.
 * - Image overrides are per column: `KeyImage#`, `KeyImage#D`, `NoteImage#`,
 *   `NoteImage#H` (hold head), `NoteImage#L` (hold body), `NoteImage#T`
 *   (hold tail), plus stage/lighting names and `Hit0/50/100/200/300/300g`.
 * - `[Fonts]` gives digit-sprite prefixes: `ScorePrefix` / `ComboPrefix`
 *   (both default `score`), with `ScoreOverlap` / `ComboOverlap` spacing.
 * - Geometry lives in a 480px-tall coordinate space (`HitPosition` 402).
 */

export interface ManiaSkinBlock {
  keys: number;
  columnStart?: number | undefined;
  columnRight?: number | undefined;
  columnWidth?: number[] | undefined;
  columnSpacing?: number[] | undefined;
  columnLineWidth?: number[] | undefined;
  barlineHeight?: number | undefined;
  hitPosition?: number | undefined;
  lightPosition?: number | undefined;
  scorePosition?: number | undefined;
  comboPosition?: number | undefined;
  judgementLine?: boolean | undefined;
  /** `LightingNWidth` per column (explosion scale numerator, lazer `ExplosionWidth`). */
  explosionWidth?: number[] | undefined;
  /** `LightingLWidth` per column (hold-light scale numerator, lazer `HoldNoteLightWidth`). */
  holdNoteLightWidth?: number[] | undefined;
  /** `LightFramePerSecond` (stage-light animation rate; lazer clamps <=0 to 24, default 60). */
  lightFramePerSecond?: number | undefined;
  noteBodyStyle?: number | undefined;
  widthForNoteHeightScale?: number | undefined;
  keysUnderNotes?: boolean | undefined;
  upsideDown?: boolean | undefined;
  /** `Colour*` entries converted to `#rrggbb`. */
  colors: Record<string, string>;
  /** Image overrides keyed by lowercased ini key, e.g. `noteimage0h`. */
  images: Record<string, string>;
  /** Every key in the block, lowercased key -> raw value. */
  raw: Record<string, string>;
}

export interface ParsedSkinIni {
  name: string;
  author: string;
  version: string;
  scorePrefix: string;
  comboPrefix: string;
  scoreOverlap: number;
  comboOverlap: number;
  mania: ManiaSkinBlock[];
  general: Record<string, string>;
  fonts: Record<string, string>;
}

function num(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function numList(value: string | undefined): number[] | undefined {
  if (value === undefined) return undefined;
  // Lazer parseArrayValue: an entry that does not parse reads as 0 instead
  // of discarding the whole list.
  const parts = value.split(',').map((p) => {
    const n = Number(p.trim());
    return Number.isFinite(n) ? n : 0;
  });
  return parts.length > 0 ? parts : undefined;
}

/** Fit a column array to its lazer length: truncate extras, pad lazer defaults. */
function fitColumnArray(list: number[] | undefined, length: number, pad: number): number[] | undefined {
  if (!list) return list;
  if (length <= 0) return [];
  const out = list.slice(0, length);
  while (out.length < length) out.push(pad);
  return out;
}

function bool01(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  if (value === '1') return true;
  if (value === '0') return false;
  return undefined;
}

/**
 * `255,128,0` -> `#ff8000`; a fourth component is alpha (`0,0,0,210` ->
 * `#000000d2`, the mania `Colour#` lane-background form). Invalid input
 * returns undefined.
 */
export function rgbToHex(value: string): string | undefined {
  const parts = value.split(',').map((p) => Number(p.trim()));
  if ((parts.length !== 3 && parts.length !== 4) || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return undefined;
  return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/** Normalise an asset path from the ini or a zip entry to a lookup key. */
export function normalizeSkinAssetPath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+/, '').trim().toLowerCase();
}

function toManiaBlock(raw: Record<string, string>): ManiaSkinBlock | null {
  const keys = num(raw['keys']);
  if (keys === undefined || !Number.isInteger(keys) || keys < 1 || keys > 18) return null;
  const colors: Record<string, string> = {};
  const images: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith('colour')) {
      const hex = rgbToHex(value);
      if (hex) colors[key] = hex;
    }
    if (
      /^(keyimage|noteimage|stage|lighting|warningarrow|hit\d)/.test(key)
      // `LightingNWidth`/`LightingLWidth` are float arrays in lazer, never
      // image lookups, even though they share the `Lighting` prefix.
      && key !== 'lightingnwidth' && key !== 'lightinglwidth'
    ) {
      images[key] = value;
    }
  }
  return {
    keys,
    columnStart: num(raw['columnstart']),
    columnRight: num(raw['columnright']),
    // Lazer arrays are fixed-length per keycount (width 30, spacing 0,
    // line width 2 defaults), so short lists pad and long lists truncate.
    columnWidth: fitColumnArray(numList(raw['columnwidth']), keys, 30),
    columnSpacing: fitColumnArray(numList(raw['columnspacing']), keys - 1, 0),
    columnLineWidth: fitColumnArray(numList(raw['columnlinewidth']), keys + 1, 2),
    barlineHeight: num(raw['barlineheight']),
    hitPosition: num(raw['hitposition']),
    lightPosition: num(raw['lightposition']),
    scorePosition: num(raw['scoreposition']),
    comboPosition: num(raw['comboposition']),
    judgementLine: bool01(raw['judgementline']),
    explosionWidth: fitColumnArray(numList(raw['lightingnwidth']), keys, 0),
    holdNoteLightWidth: fitColumnArray(numList(raw['lightinglwidth']), keys, 0),
    // Lazer: int.Parse, then `> 0 ? value : 24`. Unparseable stays unset.
    lightFramePerSecond: (() => {
      const n = num(raw['lightframepersecond']);
      return n === undefined ? undefined : (n > 0 ? Math.trunc(n) : 24);
    })(),
    noteBodyStyle: num(raw['notebodystyle']),
    widthForNoteHeightScale: num(raw['widthfornoteheightscale']),
    keysUnderNotes: bool01(raw['keysundernotes']),
    upsideDown: bool01(raw['upsidedown']),
    colors,
    images,
    raw,
  };
}

export function parseSkinIni(text: string): ParsedSkinIni {
  const clean = text.replace(/^\uFEFF/, '');
  const general: Record<string, string> = {};
  const fonts: Record<string, string> = {};
  const maniaBlocks: ManiaSkinBlock[] = [];
  let section = '';
  let maniaRaw: Record<string, string> | null = null;

  const flushMania = () => {
    if (!maniaRaw) return;
    const block = toManiaBlock(maniaRaw);
    if (block) maniaBlocks.push(block);
    maniaRaw = null;
  };

  for (const rawLine of clean.split(/\r\n|\r|\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('//')) continue;
    const sectionMatch = line.match(/^\[(.+)\]$/);
    if (sectionMatch) {
      flushMania();
      section = (sectionMatch[1] ?? '').trim().toLowerCase();
      if (section === 'mania') maniaRaw = {};
      continue;
    }
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!key) continue;
    // Lazer starts a new mania configuration at each `Keys:` line, even
    // when several keycounts share one [Mania] header.
    if (section === 'mania' && maniaRaw && key === 'keys' && 'keys' in maniaRaw) {
      flushMania();
      maniaRaw = {};
    }
    if (section === 'mania' && maniaRaw) maniaRaw[key] = value;
    else if (section === 'general') general[key] = value;
    else if (section === 'fonts') fonts[key] = value;
  }
  flushMania();

  return {
    name: general['name'] || 'Imported Skin',
    author: general['author'] || '',
    version: general['version'] || '',
    scorePrefix: fonts['scoreprefix'] || 'score',
    comboPrefix: fonts['comboprefix'] || fonts['scoreprefix'] || 'score',
    scoreOverlap: num(fonts['scoreoverlap']) ?? 0,
    comboOverlap: num(fonts['combooverlap']) ?? 0,
    mania: maniaBlocks,
    general,
    fonts,
  };
}

/**
 * Pick the mania block for a keycount: exact match, else the block whose
 * keycount is closest (real skins often ship only 4K/7K blocks). Returns
 * null when the skin defines no mania blocks at all.
 */
export function maniaBlockForKeyCount(ini: ParsedSkinIni, keyCount: number): ManiaSkinBlock | null {
  if (ini.mania.length === 0) return null;
  let best: ManiaSkinBlock | null = null;
  let bestDist = Infinity;
  for (const block of ini.mania) {
    const dist = Math.abs(block.keys - keyCount);
    if (block.keys === keyCount) return block;
    if (dist < bestDist) {
      bestDist = dist;
      best = block;
    }
  }
  return best;
}

/**
 * Column kind used for default sprite names: `S` is the centre column of
 * an odd keycount; other columns mirror `1,2,2,1` from the edges (4K).
 */
export function columnKind(keyCount: number, column: number): 'S' | '1' | '2' {
  const n = Math.max(1, Math.round(keyCount));
  const col = Math.max(0, Math.min(n - 1, Math.round(column)));
  if (n % 2 === 1 && col === Math.floor(n / 2)) return 'S';
  const distToEdge = Math.min(col, n - 1 - col);
  return distToEdge % 2 === 0 ? '1' : '2';
}
