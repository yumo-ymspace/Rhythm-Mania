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

import type { GameSettings } from '../../../types';

export type SkinStyleId = 'argon' | 'triangles' | 'rhythmplus' | 'rhythmplus-dynamic';

export interface SkinStyle {
  id: SkinStyleId;
  label: string;
  category: 'default' | 'legacy';
  badge: string;
  subtitle: string;
  description: string;
  previewImage?: string;
}

export const DEFAULT_SKIN: SkinStyle = {
  id: 'argon',
  label: 'Argon',
  category: 'default',
  badge: 'DEFAULT',
  subtitle: 'Argon (lazer-style) Reference',
  description: 'Argon default mania skin. Authentic note geometry, receptors, darkened hold tails, and canonical 1K–10K column palettes on WebGL2.',
};

export const TRIANGLES_SKIN: SkinStyle = {
  id: 'triangles',
  label: 'Triangles',
  category: 'default',
  badge: 'NEW',
  subtitle: 'White bar notes, magenta/green lanes',
  description: 'osu! lazer Triangles mania as in the reference shots: near-white capsule notes with a lane-tinted bloom, bright magenta/green hold bodies, near-black magenta (outer) and green (inner) lanes, a thin hit line with small hollow-square receptors that burst white when pressed, plus the bottom-right key counter and full-width bottom progress squares.',
};

export const LEGACY_SKINS: SkinStyle[] = [
  {
    id: 'rhythmplus',
    label: 'RhythmPlus Classic',
    category: 'legacy',
    badge: 'LEGACY',
    subtitle: 'Slim classic bars',
    description: 'Slim classic bars with a clean, compact playfield read.',
    previewImage: '/skin/rhythmplus-classic-style-rectangular.webp',
  },
  {
    id: 'rhythmplus-dynamic',
    label: 'RhythmPlus Dynamic',
    category: 'legacy',
    badge: 'LEGACY',
    subtitle: 'Tall dynamic blocks',
    description: 'Tall hold blocks and bright timing bars for a more active read.',
    previewImage: '/skin/rhythmplus-dynamic-style-rectangular.webp',
  },
];

export const ALL_SKINS: SkinStyle[] = [DEFAULT_SKIN, TRIANGLES_SKIN, ...LEGACY_SKINS];

export const getSelectedStyle = (settings: GameSettings): SkinStyleId => {
  if (!settings.skinId || settings.skinId === 'argon') return 'argon';
  if (settings.barSkinStyle === 'triangles') return 'triangles';
  if (settings.barSkinStyle === 'rhythmplus-dynamic') return 'rhythmplus-dynamic';
  if (settings.barSkinStyle === 'rhythmplus') return 'rhythmplus';
  return 'argon';
};

export const styleSettings = (style: SkinStyleId): Partial<GameSettings> => ({
  skinId: style === 'argon' ? 'argon' : 'custom',
  barSkinStyle: style === 'argon'
    ? undefined
    : style === 'rhythmplus-dynamic'
      ? 'rhythmplus-dynamic'
      : style === 'triangles'
        ? 'triangles'
        : 'rhythmplus',
});
