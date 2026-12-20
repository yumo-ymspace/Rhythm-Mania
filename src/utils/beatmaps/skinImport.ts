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

import JSZip from 'jszip';
import { extractZipEntry, RobustZipResolver } from './zipResolver.ts';
import {
  createZipExtractionBudget,
  decodeBoundedUtf8,
  MAX_SINGLE_ENTRY_SIZE_BYTES,
} from '../ui-support/securityLimits';
import { normalizeSkinAssetPath, parseSkinIni, type ParsedSkinIni } from './skinIni.ts';

/**
 * `.osk` import: an `.osk` is a ZIP archive holding `skin.ini` + PNG
 * sprites. Only the ini and whitelisted image entries are extracted;
 * audio and menu/song-select assets are ignored by design (gameplay-only
 * skinning). Fail-closed like the beatmap pipeline: hostile archives
 * throw and nothing is stored.
 */
export const MAX_SKIN_IMAGES = 3000;
export const MAX_SKIN_IMAGE_BYTES = 16 * 1024 * 1024;
export const MAX_SKIN_TOTAL_BYTES = 64 * 1024 * 1024;
/**
 * Skins are not beatmap packages: a full skin ships every game mode,
 * animation frames, `@2x` variants and hitsounds, so real archives hold
 * thousands of entries (the beatmap cap is 500). Only `skin.ini` and
 * whitelisted images are ever decompressed, each under the byte caps
 * above plus the streaming extraction budget, so a generous entry count
 * cannot become a decompression bomb.
 */
export const MAX_SKIN_ENTRIES = 10000;
export const OSK_SKIN_ID_PREFIX = 'osk:';

type ZipObjectWithData = JSZip.JSZipObject & { _data?: { uncompressedSize?: number } };

/** Structural zip checks for skins (entry count + advertised entry size). */
export function validateSkinZipLimits(zip: JSZip): void {
  const fileKeys = Object.keys(zip.files);
  if (fileKeys.length > MAX_SKIN_ENTRIES) {
    throw new Error(`Security Exception: Too many files in skin package (${fileKeys.length} files, limit: ${MAX_SKIN_ENTRIES})`);
  }
  for (const key of fileKeys) {
    const fileObj = zip.files[key];
    if (!fileObj || fileObj.dir) continue;
    const size = (fileObj as ZipObjectWithData)._data?.uncompressedSize;
    if (typeof size === 'number' && Number.isFinite(size) && size > MAX_SINGLE_ENTRY_SIZE_BYTES) {
      throw new Error(`Security Exception: File "${key}" exceeds single entry size limit`);
    }
  }
}

export interface StoredSkin {
  id: string;
  name: string;
  author: string;
  version: string;
  ini: ParsedSkinIni;
  /** Normalised zip path (lowercase, `/`) -> PNG/JPEG bytes. */
  assets: Record<string, ArrayBuffer>;
  importedAt: number;
}

export function isOskSkinId(skinId?: string | undefined): skinId is string {
  return typeof skinId === 'string' && skinId.startsWith(OSK_SKIN_ID_PREFIX) && skinId.length > OSK_SKIN_ID_PREFIX.length;
}

export function oskSkinStorageId(skinId: string): string {
  return skinId.slice(OSK_SKIN_ID_PREFIX.length);
}

const IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg'];

function isSkinImagePath(path: string): boolean {
  const lower = path.toLowerCase();
  return IMAGE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function isSafeEntryPath(normalized: string): boolean {
  if (!normalized || normalized.startsWith('/') || /^[a-z]:/.test(normalized)) return false;
  return !normalized.split('/').some((seg) => seg === '..' || seg === '.');
}

function safeSkinText(value: unknown, maxLength: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (cleaned || fallback).slice(0, maxLength);
}

/** Runtime guard for skin records read back from IndexedDB. */
export function sanitizeStoredSkin(raw: unknown): StoredSkin | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = safeSkinText(rec.id, 300);
  if (!id) return null;
  if (!rec.ini || typeof rec.ini !== 'object' || Array.isArray(rec.ini)) return null;
  if (!rec.assets || typeof rec.assets !== 'object' || Array.isArray(rec.assets)) return null;
  const assetEntries = Object.entries(rec.assets as Record<string, unknown>);
  if (assetEntries.length > MAX_SKIN_IMAGES) return null;
  const assets: Record<string, ArrayBuffer> = {};
  let total = 0;
  for (const [key, value] of assetEntries) {
    const normalized = normalizeSkinAssetPath(key);
    if (!isSafeEntryPath(normalized) || !isSkinImagePath(normalized)) return null;
    if (!(value instanceof ArrayBuffer)) return null;
    if (value.byteLength === 0 || value.byteLength > MAX_SKIN_IMAGE_BYTES) return null;
    total += value.byteLength;
    if (total > MAX_SKIN_TOTAL_BYTES) return null;
    assets[normalized] = value;
  }
  // Re-parse the ini from its serialised form so a tampered record can
  // only ever yield parser-produced shapes.
  let ini: ParsedSkinIni;
  try {
    ini = parseSkinIni(JSON.stringify(rec.ini) === '' ? '' : serialiseIniForReparse(rec.ini as ParsedSkinIni));
  } catch {
    return null;
  }
  const importedAt = typeof rec.importedAt === 'number' && Number.isFinite(rec.importedAt) ? rec.importedAt : Date.now();
  return {
    id,
    name: safeSkinText(rec.name, 120, ini.name || 'Imported Skin'),
    author: safeSkinText(rec.author, 120),
    version: safeSkinText(rec.version, 40),
    ini,
    assets,
    importedAt,
  };
}

/**
 * Rebuild ini text from a parsed ini so `sanitizeStoredSkin` can run the
 * real parser over stored data instead of trusting its shape.
 */
function serialiseIniForReparse(ini: ParsedSkinIni): string {
  const lines: string[] = ['[General]', `Name: ${ini.name}`, `Author: ${ini.author}`, `Version: ${ini.version}`, '[Fonts]',
    `ScorePrefix: ${ini.scorePrefix}`, `ComboPrefix: ${ini.comboPrefix}`,
    `ScoreOverlap: ${ini.scoreOverlap}`, `ComboOverlap: ${ini.comboOverlap}`];
  for (const block of ini.mania ?? []) {
    lines.push('[Mania]', `Keys: ${block.keys}`);
    for (const [key, value] of Object.entries(block.raw ?? {})) {
      if (key === 'keys') continue;
      lines.push(`${key}: ${value}`);
    }
  }
  return lines.join('\n');
}

export async function importOskSkin(data: ArrayBuffer): Promise<StoredSkin> {
  if (!(data instanceof ArrayBuffer) || data.byteLength === 0) {
    throw new Error('Skin file is empty.');
  }
  const zip = await JSZip.loadAsync(data);
  validateSkinZipLimits(zip);
  const resolver = new RobustZipResolver(zip);
  const iniFile = resolver.findFile('skin.ini');
  if (!iniFile) {
    throw new Error('Not an osu! skin: no skin.ini found in the archive.');
  }
  const budget = createZipExtractionBudget();
  const iniText = decodeBoundedUtf8(await extractZipEntry(iniFile, 'skin.ini', budget), 'skin.ini');
  const ini = parseSkinIni(iniText);

  const assets: Record<string, ArrayBuffer> = {};
  let totalBytes = 0;
  let imageCount = 0;
  for (const [path, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const normalized = normalizeSkinAssetPath(path);
    if (!isSafeEntryPath(normalized) || !isSkinImagePath(normalized)) continue;
    imageCount += 1;
    if (imageCount > MAX_SKIN_IMAGES) {
      throw new Error(`Security Exception: Skin contains too many images (limit: ${MAX_SKIN_IMAGES}).`);
    }
    const bytes = await extractZipEntry(entry, path, budget);
    if (bytes.byteLength > MAX_SKIN_IMAGE_BYTES) {
      throw new Error(`Security Exception: Skin image "${path}" exceeds the size limit.`);
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_SKIN_TOTAL_BYTES) {
      throw new Error('Security Exception: Skin images exceed the total size limit.');
    }
    // First writer wins so a root-level file shadows a nested duplicate.
    if (!(normalized in assets)) assets[normalized] = bytes;
  }
  if (Object.keys(assets).length === 0) {
    throw new Error('Skin contains no usable images.');
  }

  const id = `skin_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return {
    id,
    name: safeSkinText(ini.name, 120, 'Imported Skin'),
    author: safeSkinText(ini.author, 120),
    version: safeSkinText(ini.version, 40),
    ini,
    assets,
    importedAt: Date.now(),
  };
}
