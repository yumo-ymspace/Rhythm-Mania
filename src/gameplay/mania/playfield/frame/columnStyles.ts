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

import { getArgonColumnColor, isArgonSkinId } from '../skins/argonSkin';
import { getTrianglesColumnBackground, trianglesPaletteForKeyCount } from '../skins/trianglesSkin';

export interface ColumnStyle {
  width: number;
  color: string;
}

export function getColumnStyles(
  keyCount: number,
  baseWidth: number,
  skinId?: string,
  customSkinColors?: string[],
  laneColors?: string[] | null,
  renderStyle?: string,
): ColumnStyle[] {
  if (renderStyle === 'triangles') {
    const palette = trianglesPaletteForKeyCount(keyCount);
    return Array.from({ length: keyCount }, (_, i) => ({
      width: baseWidth,
      color: palette[i] ?? getTrianglesColumnBackground(keyCount, i),
    }));
  }
  if (isArgonSkinId(skinId)) {
    return Array.from({ length: keyCount }, (_, i) => ({
      width: baseWidth,
      color: getArgonColumnColor(keyCount, i),
    }));
  }

  let colors = {
    blue: '#2e6b9e',
    white: '#eceff1',
    accent: '#d32f2f',
    cyan: '#00b0ff',
  };

  if (skinId === 'custom' && customSkinColors && customSkinColors.length >= 4) {
    colors = {
      blue: customSkinColors[0] || '#2e6b9e',
      white: customSkinColors[1] || '#eceff1',
      accent: customSkinColors[2] || '#d32f2f',
      cyan: customSkinColors[3] || '#00b0ff',
    };
  } else if (skinId === 'classic-bar') {
    colors = { blue: '#00e5ff', white: '#ffc107', accent: '#f50057', cyan: '#00e676' };
  } else if (skinId === 'cyberpunk') {
    colors = { blue: '#ec4899', white: '#8b5cf6', accent: '#eab308', cyan: '#06b6d4' };
  } else if (skinId === 'emerald') {
    colors = { blue: '#10b981', white: '#34d399', accent: '#34d399', cyan: '#059669' };
  } else if (skinId === 'minimalist') {
    colors = { blue: '#475569', white: '#f8fafc', accent: '#cbd5e1', cyan: '#64748b' };
  }

  return Array.from({ length: keyCount }, (_, i) => {
    let color = colors.white;
    if (keyCount === 1) {
      color = colors.accent;
    } else if (keyCount === 5) {
      color = i === 2 ? colors.accent : i === 0 || i === 4 ? colors.blue : colors.white;
    } else if (keyCount === 7) {
      color = i === 3 ? colors.accent : i % 2 === 0 ? colors.blue : colors.white;
    } else if (keyCount === 8) {
      color = i === 0 ? colors.cyan : i % 2 === 1 ? colors.blue : colors.white;
    } else if (keyCount === 9) {
      color = i === 4 ? colors.accent : (i === 0 || i === 8) ? colors.cyan : i % 2 === 1 ? colors.blue : colors.white;
    } else if (keyCount === 10) {
      color = (i === 0 || i === 9) ? colors.cyan : i % 2 === 1 ? colors.blue : colors.white;
    } else if (keyCount === 6) {
      color = i === 0 || i === 2 || i === 3 || i === 5 ? colors.blue : colors.white;
    } else {
      color = i === 0 || i === keyCount - 1 ? colors.blue : colors.white;
    }
    return { width: baseWidth, color: laneColors?.[i] || color };
  });
}
