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

import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Search, ChevronLeft, ChevronDown, ChevronUp, Plus, Save, Infinity as InfinityIcon, Rewind, FastForward, ArrowUpToLine, Skull, Award, Target, SquareSlash, Eye, Layers, Flashlight, Zap, FlipHorizontal, Shuffle, Gauge, ArrowUpDown, Ban, Clock, TrendingUp, TrendingDown, Activity, VolumeX, Film, MousePointerClick, Sparkles, Sliders, Sun, Columns2 } from 'lucide-react';
import { type GameSettings } from '../../types';
import { computeModMultiplier } from '../../gameplay/mania/ruleset/scoreProcessor';
import { sanitizeGameplayMods } from '../../utils/scoring/modifiers';



export type ModCategory = 'reduction' | 'increase' | 'automation' | 'conversion' | 'fun';

export interface ModItem {
  id: string;
  name: string;
  acronym: string;
  title: string;
  category: ModCategory;
  multiplier: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
  exclusiveWith?: readonly string[];
  /** Greyed visual chrome for stills we do not own yet (Daycore, Dual Stages). Never toggles. */
  comingSoon?: boolean;
}

/**
 * osu!lazer-inspired category palette.
 * Header background uses `color`; body text stays light on the dark olive panel.
 */
export const MOD_CATEGORIES: { id: ModCategory; name: string; description: string; color: string; bgClass: string; textClass: string; borderClass: string; glowColor: string }[] = [
  {
    id: 'reduction',
    name: 'Difficulty Reduction',
    description: 'Make the map easier or more forgiving.',
    color: '#9ee854',
    bgClass: 'bg-emerald-500/15',
    textClass: 'text-emerald-400',
    borderClass: 'border-emerald-500/40',
    glowColor: 'rgba(158, 232, 84, 0.35)',
  },
  {
    id: 'increase',
    name: 'Difficulty Increase',
    description: 'Add challenge and push your limits.',
    color: '#ff5d5d',
    bgClass: 'bg-rose-500/15',
    textClass: 'text-rose-400',
    borderClass: 'border-rose-500/40',
    glowColor: 'rgba(255, 93, 93, 0.35)',
  },
  {
    id: 'automation',
    name: 'Automation',
    description: 'Sit back and enjoy the show.',
    color: '#5ecdf1',
    bgClass: 'bg-sky-500/15',
    textClass: 'text-sky-400',
    borderClass: 'border-sky-500/40',
    glowColor: 'rgba(94, 205, 241, 0.35)',
  },
  {
    id: 'conversion',
    name: 'Conversion',
    description: 'Transform gameplay mechanics and key counts.',
    color: '#9d6bff',
    bgClass: 'bg-purple-500/15',
    textClass: 'text-purple-400',
    borderClass: 'border-purple-500/40',
    glowColor: 'rgba(157, 107, 255, 0.35)',
  },
  {
    id: 'fun',
    name: 'Fun',
    description: 'Quirky experiments and dynamic speeds.',
    color: '#ff7ab8',
    bgClass: 'bg-amber-500/15',
    textClass: 'text-amber-400',
    borderClass: 'border-amber-500/40',
    glowColor: 'rgba(255, 122, 184, 0.35)',
  },
];

export const PRESET_COLUMN_COLOR = '#e9d44a';

export const ALL_MODS: ModItem[] = [
  // Difficulty Reduction (lazer still order: EZ, NF, HT, DC, NR)
  {
    id: 'EZ',
    name: 'Easy',
    acronym: 'EZ',
    title: 'Easy (EZ)',
    category: 'reduction',
    multiplier: '0.50x',
    icon: Sparkles,
    description: 'Larger hit windows, more forgiving health recovery.',
    exclusiveWith: ['HR', 'SD', 'PF', 'AC', 'DA'],
  },
  {
    id: 'NF',
    name: 'No Fail',
    acronym: 'NF',
    title: 'No Fail (NF)',
    category: 'reduction',
    multiplier: '0.50x',
    icon: InfinityIcon,
    description: "You can't fail, no matter what.",
    exclusiveWith: ['SD', 'PF', 'AC'],
  },
  {
    id: 'HT',
    name: 'Half Time',
    acronym: 'HT',
    title: 'Half Time (HT)',
    category: 'reduction',
    multiplier: '0.30x',
    icon: Rewind,
    description: 'Slows down song playback to 0.75x speed.',
    exclusiveWith: ['DT', 'NC', 'WU', 'WD', 'AS'],
  },
  {
    id: 'DC',
    name: 'Daycore',
    acronym: 'DC',
    title: 'Daycore (DC)',
    category: 'reduction',
    multiplier: '0.30x',
    icon: Sun,
    description: 'Dreamy slowed-down playback. Coming soon.',
    exclusiveWith: ['DT', 'NC', 'WU', 'WD', 'AS'],
    comingSoon: true,
  },
  {
    id: 'NR',
    name: 'No Release',
    acronym: 'NR',
    title: 'No Release (NR)',
    category: 'reduction',
    multiplier: '0.90x',
    icon: MousePointerClick,
    description: 'Hold notes do not require timed release.',
    exclusiveWith: ['HO'],
  },

  // Difficulty Increase (lazer still order: HR, SD, PF, DT, NC, FI, HD, Cover, FL, AC)
  {
    id: 'HR',
    name: 'Hard Rock',
    acronym: 'HR',
    title: 'Hard Rock (HR)',
    category: 'increase',
    multiplier: '1.00x',
    icon: ArrowUpToLine,
    description: 'Tighter hit windows and harsher health requirements.',
    exclusiveWith: ['EZ', 'DA'],
  },
  {
    id: 'SD',
    name: 'Sudden Death',
    acronym: 'SD',
    title: 'Sudden Death (SD)',
    category: 'increase',
    multiplier: '1.00x',
    icon: Skull,
    description: 'Miss a note and you fail immediately.',
    exclusiveWith: ['NF', 'PF', 'AC', 'EZ'],
  },
  {
    id: 'PF',
    name: 'Perfect',
    acronym: 'PF',
    title: 'Perfect (PF)',
    category: 'increase',
    multiplier: '1.00x',
    icon: Award,
    description: 'Score below Great and you fail immediately.',
    exclusiveWith: ['NF', 'SD', 'AC', 'EZ'],
  },
  {
    id: 'DT',
    name: 'Double Time',
    acronym: 'DT',
    title: 'Double Time (DT)',
    category: 'increase',
    multiplier: '1.00x',
    icon: FastForward,
    description: 'Speeds up song playback to 1.50x speed.',
    exclusiveWith: ['HT', 'NC', 'WU', 'WD', 'AS'],
  },
  {
    id: 'NC',
    name: 'Nightcore',
    acronym: 'NC',
    title: 'Nightcore (NC)',
    category: 'increase',
    multiplier: '1.00x',
    icon: Zap,
    description: 'Double Time speed with high-pitched audio.',
    exclusiveWith: ['HT', 'DT', 'WU', 'WD', 'AS'],
  },
  {
    id: 'FI',
    name: 'Fade In',
    acronym: 'FI',
    title: 'Fade In (FI)',
    category: 'increase',
    multiplier: '1.00x',
    icon: Eye,
    description: 'Notes appear out of nowhere as they approach receptor.',
    exclusiveWith: ['HD', 'Cover', 'CO', 'FL'],
  },
  {
    id: 'HD',
    name: 'Hidden',
    acronym: 'HD',
    title: 'Hidden (HD)',
    category: 'increase',
    multiplier: '1.00x',
    icon: SquareSlash,
    description: 'Notes fade out before reaching the receptor.',
    exclusiveWith: ['FI', 'Cover', 'CO', 'FL'],
  },
  {
    id: 'Cover',
    name: 'Cover',
    acronym: 'CO',
    title: 'Cover (CO)',
    category: 'increase',
    multiplier: '1.00x',
    icon: Layers,
    description: 'Cover part of the visible playfield runway.',
    exclusiveWith: ['HD', 'FI', 'FL'],
  },
  {
    id: 'FL',
    name: 'Flashlight',
    acronym: 'FL',
    title: 'Flashlight (FL)',
    category: 'increase',
    multiplier: '1.00x',
    icon: Flashlight,
    description: 'Restricted illuminated view near the judgement line.',
    exclusiveWith: ['HD', 'FI', 'Cover', 'CO'],
  },
  {
    id: 'AC',
    name: 'Accuracy Challenge',
    acronym: 'AC',
    title: 'Accuracy Challenge (AC)',
    category: 'increase',
    multiplier: '1.00x',
    icon: Target,
    description: 'Fail if your accuracy drops below threshold.',
    exclusiveWith: ['NF', 'SD', 'PF', 'EZ'],
  },
  {
    id: 'GT',
    name: 'Ghost Taps',
    acronym: 'GT',
    title: 'Ghost Taps (GT)',
    category: 'increase',
    multiplier: '1.00x',
    icon: MousePointerClick,
    description: 'Pressing a lane with no note to hit registers a miss and breaks combo.',
    exclusiveWith: ['AT', 'CN'],
  },

  // Automation
  {
    id: 'AT',
    name: 'Autoplay',
    acronym: 'AP',
    title: 'Autoplay (AP)',
    category: 'automation',
    multiplier: 'UNRANKED',
    icon: Sparkles,
    description: 'Watch a deterministic great bot playthrough.',
    exclusiveWith: ['CN'],
  },
  {
    id: 'CN',
    name: 'Cinema',
    acronym: 'CN',
    title: 'Cinema (CN)',
    category: 'automation',
    multiplier: 'UNRANKED',
    icon: Film,
    description: 'Relax and watch the background video.',
    exclusiveWith: ['AT'],
  },

  // Conversion (lazer still order: RD, Dual Stages, MR, DA, Classic, Invert, CS, Hold Off)
  {
    id: 'RD',
    name: 'Random',
    acronym: 'RD',
    title: 'Random (RD)',
    category: 'conversion',
    multiplier: '1.00x',
    icon: Shuffle,
    description: 'Shuffle around the keys!',
    exclusiveWith: ['MR'],
  },
  {
    id: 'DS',
    name: 'Dual Stages',
    acronym: 'DS',
    title: 'Dual Stages (DS)',
    category: 'conversion',
    multiplier: '1.00x',
    icon: Columns2,
    description: 'Double the stages, double the fun! Coming soon.',
    comingSoon: true,
  },
  {
    id: 'MR',
    name: 'Mirror',
    acronym: 'MR',
    title: 'Mirror (MR)',
    category: 'conversion',
    multiplier: '1.00x',
    icon: FlipHorizontal,
    description: 'Notes are flipped horizontally.',
    exclusiveWith: ['RD'],
  },
  {
    id: 'DA',
    name: 'Difficulty Adjust',
    acronym: 'DA',
    title: 'Difficulty Adjust (DA)',
    category: 'conversion',
    multiplier: '0.50x',
    icon: Sliders,
    description: "Override a beatmap's difficulty settings.",
    exclusiveWith: ['EZ', 'HR'],
  },
  {
    id: 'CL',
    name: 'Classic',
    acronym: 'CL',
    title: 'Classic (CL)',
    category: 'conversion',
    multiplier: '1.00x',
    icon: Clock,
    description: 'Feeling nostalgic?',
  },
  {
    id: 'IN',
    name: 'Invert',
    acronym: 'IN',
    title: 'Invert (IN)',
    category: 'conversion',
    multiplier: '1.00x',
    icon: ArrowUpDown,
    description: 'Hold the keys. To the end.',
    exclusiveWith: ['HO'],
  },
  {
    id: 'CS',
    name: 'Constant Speed',
    acronym: 'CS',
    title: 'Constant Speed (CS)',
    category: 'conversion',
    multiplier: '0.90x',
    icon: Gauge,
    description: 'No more tricky speed changes!',
  },
  {
    id: 'HO',
    name: 'Hold Off',
    acronym: 'HO',
    title: 'Hold Off (HO)',
    category: 'conversion',
    multiplier: '0.90x',
    icon: Ban,
    description: 'Replaces all hold notes with normal notes.',
    exclusiveWith: ['IN', 'NR'],
  },

  // Fun (lazer still order: WU, WD, MU, AS)
  {
    id: 'WU',
    name: 'Wind Up',
    acronym: 'WU',
    title: 'Wind Up (WU)',
    category: 'fun',
    multiplier: '0.50x',
    icon: TrendingUp,
    description: 'Can you keep up?',
    exclusiveWith: ['HT', 'DT', 'NC', 'WD', 'AS'],
  },
  {
    id: 'WD',
    name: 'Wind Down',
    acronym: 'WD',
    title: 'Wind Down (WD)',
    category: 'fun',
    multiplier: '0.50x',
    icon: TrendingDown,
    description: 'Sloooow doooown...',
    exclusiveWith: ['HT', 'DT', 'NC', 'WU', 'AS'],
  },
  {
    id: 'MU',
    name: 'Muted',
    acronym: 'MU',
    title: 'Muted (MU)',
    category: 'fun',
    multiplier: '1.00x',
    icon: VolumeX,
    description: 'Can you still feel the rhythm without music?',
  },
  {
    id: 'AS',
    name: 'Adaptive Speed',
    acronym: 'AS',
    title: 'Adaptive Speed (AS)',
    category: 'fun',
    multiplier: '0.50x',
    icon: Activity,
    description: 'Let track speed adapt to you.',
    exclusiveWith: ['HT', 'DT', 'NC', 'WU', 'WD'],
  },
];

/**
 * Returns a list of active mod IDs that conflict with the given modId.
 */
export function getConflictingMods(modId: string, activeMods: string[]): string[] {
  if (activeMods.includes(modId)) return [];

  const conflicts = new Set<string>();

  // Direct exclusiveWith declared on this mod
  const modDef = ALL_MODS.find(m => m.id === modId);
  if (modDef?.exclusiveWith) {
    for (const ex of modDef.exclusiveWith) {
      if (activeMods.includes(ex)) {
        conflicts.add(ex);
      }
    }
  }

  // Active mods that declare modId as exclusive
  for (const active of activeMods) {
    const activeDef = ALL_MODS.find(m => m.id === active);
    if (activeDef?.exclusiveWith?.includes(modId)) {
      conflicts.add(active);
    }
  }

  // Key conversion mods are mutually exclusive
  if (/^K(?:[1-9]|10)$/.test(modId)) {
    for (const active of activeMods) {
      if (/^K(?:[1-9]|10)$/.test(active) && active !== modId) {
        conflicts.add(active);
      }
    }
  }

  return Array.from(conflicts);
}

interface LazerModCardProps {
  mod: ModItem;
  categoryColor: string;
  isActive: boolean;
  conflictingMods: string[];
  onClick: () => void;
}

/** Display acronym for a selected mod id (mirrors SongSelectFooter). */
function modFooterAcronym(id: string): string {
  if (/^K(?:[1-9]|10)$/.test(id)) return id;
  return ALL_MODS.find(m => m.id === id)?.acronym ?? id;
}

/**
 * osu!lazer-style mod row: upright rounded rectangle with a rounded-square
 * icon badge on the left, bold name plus single-line description on the
 * right. Selected rows fill with the category colour; incompatible rows dim
 * until hovered; coming-soon rows render greyed and never toggle.
 */
export const LazerModCard: React.FC<LazerModCardProps> = ({
  mod,
  categoryColor,
  isActive,
  conflictingMods,
  onClick,
}) => {
  const Icon = mod.icon;
  const isComingSoon = mod.comingSoon === true;
  const isConflicting = conflictingMods.length > 0 && !isActive && !isComingSoon;
  const tooltipText = isComingSoon
    ? `${mod.title} - Coming soon`
    : isConflicting
      ? `${mod.description} Incompatible with: ${conflictingMods.join(', ')} (click to swap)`
      : `${mod.title} - ${mod.description} (${mod.multiplier})`;

  if (isComingSoon) {
    return (
      <div className="group relative w-full mod-row-card">
        <div
          title={tooltipText}
          aria-label={tooltipText}
          aria-disabled="true"
          className="w-full h-[60px] flex items-center gap-3 pl-3 pr-6 py-[7px] text-left rounded-xs border opacity-45 saturate-50 cursor-not-allowed select-none"
          style={{ backgroundColor: 'rgba(52, 64, 51, 0.75)', borderColor: 'rgba(255,255,255,0.06)', color: '#cfd6cd' }}
        >
          <span
            className="w-9 h-9 shrink-0 grid place-items-center rounded-xs"
            style={{ backgroundColor: '#1c231c' }}
          >
            <Icon className="w-4 h-4 opacity-70" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-bold leading-tight truncate">{mod.name}</span>
            <span className="block text-[11px] leading-snug line-clamp-2 text-white/40">
              Coming soon
            </span>
          </span>
        </div>
        <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-0 z-30 hidden group-hover:block w-[248px] rounded-xs bg-black/95 border border-white/15 px-3 py-2 shadow-2xl">
          <span className="block text-[12px] font-bold text-white leading-snug">{mod.name}</span>
          <span className="block text-[11px] text-white/70 leading-snug mt-0.5">{mod.description}</span>
          <span className="block mt-1.5 text-[10px] uppercase tracking-wider text-white/50 font-bold">Coming soon</span>
        </span>
      </div>
    );
  }

  return (
    <div className="group relative w-full mod-row-card">
      <button
        type="button"
        onClick={onClick}
        title={tooltipText}
        aria-label={tooltipText}
        aria-pressed={isActive}
        className={`w-full h-[60px] flex items-center gap-3 pl-3 pr-6 py-[7px] text-left rounded-xs border transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
          isActive ? 'shadow-[0_4px_18px_rgba(0,0,0,0.45)]' : ''
        } ${isConflicting ? 'opacity-40 hover:opacity-90' : 'hover:brightness-110 active:scale-[0.98]'}`}
        style={
          isActive
            ? { backgroundColor: categoryColor, borderColor: categoryColor, color: '#10160f' }
            : { backgroundColor: 'rgba(66, 82, 63, 0.85)', borderColor: 'rgba(255,255,255,0.07)', color: '#f2f5ef' }
        }
      >
        <span
          className="w-9 h-9 shrink-0 grid place-items-center rounded-xs"
          style={{
            backgroundColor: isActive ? 'rgba(0,0,0,0.32)' : '#222b22',
          }}
        >
          <Icon className="w-4 h-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold leading-tight truncate">{mod.name}</span>
          <span
            className="block text-[11px] leading-snug line-clamp-2"
            style={{ color: isActive ? 'rgba(16,22,15,0.72)' : 'rgba(242,245,239,0.62)' }}
          >
            {mod.description}
          </span>
        </span>
      </button>

      {/* Hover tooltip, lazer style: dark card with description + incompat icon chips */}
      <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-0 z-30 hidden group-hover:block w-[248px] rounded-xs bg-black/95 border border-white/15 px-3 py-2 shadow-2xl">
        <span className="block text-[12px] font-bold text-white leading-snug">{mod.name}</span>
        <span className="block text-[11px] text-white/70 leading-snug mt-0.5">{mod.description}</span>
        {isConflicting ? (
          <span className="block mt-1.5">
            <span className="block text-[10px] uppercase tracking-wider text-white/50 font-bold">Incompatible with:</span>
            <span className="flex flex-wrap gap-1.5 mt-1.5">
              {conflictingMods.map(c => {
                const found = ALL_MODS.find(m => m.id === c);
                const CIcon = found?.icon;
                const chipColor = found
                  ? MOD_CATEGORIES.find(cat => cat.id === found.category)?.color ?? '#888'
                  : '#555';
                return (
                  <span
                    key={c}
                    title={found?.title ?? c}
                    className="w-7 h-7 grid place-items-center rounded-xs text-white"
                    style={{ backgroundColor: chipColor }}
                  >
                    {CIcon ? (
                      <CIcon className="w-3.5 h-3.5" />
                    ) : (
                      <span className="text-[9px] font-mono font-bold">{c}</span>
                    )}
                  </span>
                );
              })}
            </span>
          </span>
        ) : (
          <span className="block mt-1.5 text-[10px] uppercase tracking-wider text-white/50 font-bold">Compatible with all mods</span>
        )}
      </span>
    </div>
  );
};

/* Key-conversion grid button: upright rounded rectangle. */
const KeyGridButton: React.FC<{
  k: number;
  isActive: boolean;
  isNative: boolean;
  catColor: string;
  onToggle: (k: number) => void;
}> = ({ k, isActive, isNative, catColor, onToggle }) => {
  return (
    <button
      key={`K${k}`}
      type="button"
      disabled={isNative}
      onClick={() => !isNative && onToggle(k)}
      title={isNative ? `${k}K is already native to this beatmap` : `Convert playfield to ${k}K (0.90x)`}
      className={`px-2 py-1.5 rounded-xs text-[12px] font-mono font-bold border transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-30 ${
        isActive ? '' : 'bg-[#42523f]/80 border-white/[0.06] text-white/85 hover:bg-[#4b5f46]'
      }`}
      style={isActive
        ? { backgroundColor: catColor, borderColor: catColor, color: '#10160f' }
        : undefined}
    >
      {k}K
    </button>
  );
};

/* Preset slot buttons: upright rounded rectangles. */
const EmptyPresetSlotButton: React.FC<{ index: number; disabled: boolean; title: string; onSave: () => void }> = ({ index, disabled, title, onSave }) => {
  return (
    <button type="button" onClick={onSave} disabled={disabled} title={title} aria-label={`Save current mods as Preset ${index + 1}`} className="w-full rounded-xs bg-black/25 border border-dashed border-white/15 hover:border-white/30 hover:bg-black/35 transition h-[54px] py-3 px-6 grid place-items-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">
      <span className="flex items-center gap-2 text-white/70">
        <Plus className="w-4 h-4" />
        <span className="text-[12px] font-bold">Preset {index + 1}</span>
      </span>
    </button>
  );
};

const FilledPresetSlotButton: React.FC<{ name: string; mods: string[]; onApply: () => void }> = ({ name, mods, onApply }) => {
  return (
    <button type="button" onClick={onApply} title={`Apply ${name}: ${mods.join(', ') || 'no mods'}`} aria-label={`Apply ${name}`} className="w-full rounded-xs bg-[#42523f]/80 hover:bg-[#4b5f46] border border-white/[0.06] pl-[20px] pr-[68px] h-[54px] py-2 text-left transition cursor-pointer flex flex-col justify-center">
      <span className="block text-[13px] font-bold text-white truncate">{name}</span>
      <span className="block text-[11px] text-white/55 truncate font-mono">{mods.length > 0 ? mods.join(' + ') : 'No mods'}</span>
    </button>
  );
};

export interface BeatmapStatsSummary {
  stars?: number;
  bpm?: number | undefined;
  keyCount?: number | undefined;
  od?: number | undefined;
  health?: number | undefined;
}

export interface ModSelectOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  selectedMods: string[];
  onUpdateMods: (mods: string[]) => void;
  availableKeyCounts?: number[];
  difficultyAdjust?: GameSettings['difficultyAdjust'] | undefined;
  onUpdateDifficultyAdjust?: (da: NonNullable<GameSettings['difficultyAdjust']>) => void;
  defaultOd?: number;
  defaultHp?: number;
  beatmapStats?: BeatmapStatsSummary;
}

interface ModPreset {
  name: string;
  mods: string[];
}

const PRESETS_KEY = 'rhythm_mania_v1_mod_presets';
/** Fixed personal-preset slot count: the column never scrolls vertically. */
const PRESET_SLOT_COUNT = 3;
/* Upright mod overlay geometry. Columns, rows and key buttons are plain
   rectangles with 3px corners (rounded-xs). Lengths are design px at the
   1366x768 baseline (fluid unit u = 1) and scale with rmU at render time. */
export const MOD_BASE_W = 1366;
export const MOD_BASE_H = 768;
export const MOD_COMPACT_MAX_W = 720;
/** Positive gap between adjacent category columns (px at u = 1). */
export const MOD_COLUMN_GAP_REF_PX = 16;
/** Left inset shared by column headers, rows and the key grid (px at u = 1). */
export const MOD_CONTENT_PL_REF = 16;
/** Right inset shared by column headers, rows and the key grid (px at u = 1). */
export const MOD_CONTENT_PR_REF = 8;
export const MOD_ROW_H_PX = 60;
export const MOD_ROW_PITCH_PX = MOD_ROW_H_PX + 8;
/** Category column width (px at u = 1); rows fill it minus padding and rail gutter. */
export const MOD_CATEGORY_COL_W_REF = 360;
/** Personal Presets column width (px at u = 1). */
export const PRESET_COL_W_REF = 280;

/** Fluid unit: 1 at 1366x768; min(vw/1366, vh/768) above 720px width, else 1. */
export function modRmUnit(viewportW: number, viewportH: number): number {
  if (!Number.isFinite(viewportW) || !Number.isFinite(viewportH)) return 1;
  if (viewportW <= 0 || viewportH <= 0) return 1;
  if (viewportW <= MOD_COMPACT_MAX_W) return 1;
  const u = Math.min(viewportW / MOD_BASE_W, viewportH / MOD_BASE_H);
  return Number.isFinite(u) && u > 0 ? u : 1;
}

/** Live fluid unit from window size (1 on server / compact). */
export function useModRmUnit(): number {
  const [u, setU] = useState<number>(() =>
    typeof window !== 'undefined' ? modRmUnit(window.innerWidth, window.innerHeight) : 1,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setU(modRmUnit(window.innerWidth, window.innerHeight));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return u;
}

/** Painted width of the scroll rail (design px at u = 1). */
const SCROLLBAR_REF_W = 8;
/** Clear gap between the rail and the row paint (design px at u = 1). */
const SCROLLBAR_GUTTER_REF = 8;

/* Vertical scroll list for one mod column. The native bar is hidden and
   replaced by a straight rail + thumb in a gutter to the right of the rows,
   so the rail never overlaps row paint. Drag the thumb, click the rail to
   jump (smooth), or use the smoothed wheel; keys and touch scroll the native
   list. The rail always paints; the thumb renders only while scrollable. */
const ColumnScrollList: React.FC<{ label: string; children: React.ReactNode; rmU?: number }> = ({ label, children, rmU = 1 }) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startY: number; startTop: number } | null>(null);
  /* Smooth wheel state: the wheel is intercepted (non-passive) and driven by
     an rAF loop that sets scrollTop and paints the thumb in the same frame. */
  const smoothTargetRef = useRef<number | null>(null);
  const smoothRafRef = useRef<number>(0);
  const smoothLastTRef = useRef<number>(0);
  /* Fluid-unit mirror so the scroll listener (subscribed once) always uses
     the live unit without re-subscribing on every resize. */
  const rmURef = useRef(rmU);
  const [metrics, setMetrics] = useState({ trackH: 0, scrollH: 0, clientH: 0, scrollTop: 0 });

  const sync = useCallback(() => {
    const sc = scrollerRef.current;
    const tr = trackRef.current;
    if (!sc || !tr) return;
    const next = {
      trackH: tr.clientHeight,
      scrollH: sc.scrollHeight,
      clientH: sc.clientHeight,
      scrollTop: sc.scrollTop,
    };
    /* Thumb position is written directly in the scroll handler so it tracks
       the native scroll in the same frame; the state update below converges
       a frame later with the same values. */
    const u = Number.isFinite(rmURef.current) && rmURef.current > 0 ? rmURef.current : 1;
    const thumbEl = thumbRef.current;
    if (thumbEl) {
      const tH = next.trackH;
      const tMinH = 28 * u;
      const tRange = next.scrollH - next.clientH;
      if (tRange > 1 && tH > 0) {
        const thH = Math.min(tH, Math.max(tMinH, (next.clientH / next.scrollH) * tH));
        const thMaxTop = Math.max(0, tH - thH);
        const thTop = thMaxTop > 0 ? Math.min(thMaxTop, Math.max(0, (next.scrollTop / tRange) * thMaxTop)) : 0;
        thumbEl.style.top = `${thTop.toFixed(1)}px`;
      } else {
        thumbEl.style.top = '0px';
      }
    }
    setMetrics(prev => {
      const close = (a: number, b: number) => Math.abs(a - b) < 0.5;
      return close(prev.trackH, next.trackH) && close(prev.scrollH, next.scrollH) && close(prev.clientH, next.clientH) && close(prev.scrollTop, next.scrollTop)
        ? prev
        : next;
    });
  }, []);

  const cancelSmooth = useCallback(() => {
    if (smoothRafRef.current) {
      cancelAnimationFrame(smoothRafRef.current);
      smoothRafRef.current = 0;
    }
    smoothTargetRef.current = null;
  }, []);

  /* Frame-rate independent exponential smoothing toward the wheel or rail
     target (~150-200ms settle). */
  const startSmooth = useCallback(() => {
    if (smoothRafRef.current) return;
    smoothLastTRef.current = performance.now();
    const step = (now: number) => {
      const sc = scrollerRef.current;
      if (!sc) {
        smoothRafRef.current = 0;
        smoothTargetRef.current = null;
        return;
      }
      const target = smoothTargetRef.current;
      if (target == null) {
        smoothRafRef.current = 0;
        return;
      }
      const dt = Math.min(64, Math.max(8, now - smoothLastTRef.current));
      smoothLastTRef.current = now;
      const k = 1 - Math.exp((-dt * 14) / 1000);
      const cur = sc.scrollTop;
      const diff = target - cur;
      if (Math.abs(diff) < 0.5) {
        sc.scrollTop = target;
        sync();
        smoothTargetRef.current = null;
        smoothRafRef.current = 0;
        return;
      }
      sc.scrollTop = cur + diff * k;
      sync();
      smoothRafRef.current = requestAnimationFrame(step);
    };
    smoothRafRef.current = requestAnimationFrame(step);
  }, [sync]);

  /* Mount + fluid-unit settle only. Content changes (search filter, row count)
     arrive via the ResizeObserver below; scrolling arrives via the listener. */
  useLayoutEffect(() => {
    sync();
  }, [sync, rmU]);

  useEffect(() => {
    const sc = scrollerRef.current;
    const tr = trackRef.current;
    if (!sc || !tr) return;
    sync();
    const ro = new ResizeObserver(() => sync());
    ro.observe(sc);
    ro.observe(tr);
    sc.addEventListener('scroll', sync, { passive: true });
    /* Smooth wheel: intercept vertical wheel (non-passive so we can
       preventDefault) and animate toward the accumulated target with the rAF
       loop above. Horizontal-dominant gestures and shift+wheel bubble to the
       outer horizontal columns scroller. */
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      if (e.shiftKey) return;
      const absY = Math.abs(e.deltaY);
      const absX = Math.abs(e.deltaX);
      if (absY <= 0) return;
      if (absX > absY) return;
      const range = sc.scrollHeight - sc.clientHeight;
      if (range <= 1) return;
      let delta = e.deltaY;
      if (e.deltaMode === 1) delta *= 16;
      else if (e.deltaMode === 2) delta *= sc.clientHeight;
      const currentTarget = smoothTargetRef.current ?? sc.scrollTop;
      const nextTarget = Math.min(range, Math.max(0, currentTarget + delta));
      if (Math.abs(nextTarget - sc.scrollTop) < 0.5 && Math.abs(nextTarget - currentTarget) < 0.5) return;
      e.preventDefault();
      e.stopPropagation();
      smoothTargetRef.current = nextTarget;
      startSmooth();
    };
    const onKeyDown = () => {
      // Keyboard scrolls natively; drop any in-flight wheel animation so
      // the rAF loop does not fight the native jump.
      if (smoothTargetRef.current != null || smoothRafRef.current) {
        if (smoothRafRef.current) cancelAnimationFrame(smoothRafRef.current);
        smoothRafRef.current = 0;
        smoothTargetRef.current = null;
      }
    };
    sc.addEventListener('wheel', onWheel, { passive: false });
    sc.addEventListener('keydown', onKeyDown);
    return () => {
      ro.disconnect();
      sc.removeEventListener('scroll', sync);
      sc.removeEventListener('wheel', onWheel);
      sc.removeEventListener('keydown', onKeyDown);
      if (smoothRafRef.current) cancelAnimationFrame(smoothRafRef.current);
      smoothRafRef.current = 0;
      smoothTargetRef.current = null;
    };
  }, [sync, startSmooth]);

  const scrollable = metrics.scrollH > metrics.clientH + 1;
  rmURef.current = rmU;
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const trackH = metrics.trackH;
  const railW = SCROLLBAR_REF_W * u;
  const thumbMinH = 28 * u;
  const thumbH = !scrollable
    ? trackH
    : Math.min(trackH, Math.max(thumbMinH, (metrics.clientH / metrics.scrollH) * trackH));
  const maxTop = Math.max(0, trackH - thumbH);
  const range = metrics.scrollH - metrics.clientH;
  const thumbTop = scrollable && range > 0 && maxTop > 0
    ? Math.min(maxTop, Math.max(0, (metrics.scrollTop / range) * maxTop))
    : 0;

  const scrollToRatio = (ratio: number) => {
    const sc = scrollerRef.current;
    if (!sc) return;
    // Rail jumps run through the same smooth rAF driver as the wheel.
    cancelSmooth();
    const target = Math.min(Math.max(0, ratio), 1) * (sc.scrollHeight - sc.clientHeight);
    smoothTargetRef.current = target;
    startSmooth();
  };

  const onTrackPointerDown = (e: React.PointerEvent) => {
    if (!scrollable || trackH - thumbH <= 0) return;
    const tr = trackRef.current;
    if (!tr) return;
    const rect = tr.getBoundingClientRect();
    scrollToRatio((e.clientY - rect.top - thumbH / 2) / (trackH - thumbH));
  };

  const onThumbPointerDown = (e: React.PointerEvent) => {
    if (!scrollable) return;
    e.stopPropagation();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    // A direct drag takes over from any in-flight wheel animation.
    cancelSmooth();
    dragRef.current = { startY: e.clientY, startTop: scrollerRef.current?.scrollTop ?? metrics.scrollTop };
  };
  const onThumbPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    const sc = scrollerRef.current;
    if (!d || !sc) return;
    const span = Math.max(1, trackH - thumbH);
    sc.scrollTop = d.startTop + ((e.clientY - d.startY) / span) * (sc.scrollHeight - sc.clientHeight);
    sync();
  };
  const onThumbPointerUp = () => {
    dragRef.current = null;
  };

  return (
    <div className="relative flex-1 min-h-0 flex">
      <div
        ref={scrollerRef}
        role="region"
        aria-label={label}
        tabIndex={0}
        onKeyDown={cancelSmooth}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-3 flex flex-col gap-2 lazer-column-scroll outline-none focus-visible:ring-1 focus-visible:ring-white/30 rounded-xs"
        style={{ marginRight: `calc(${SCROLLBAR_REF_W + SCROLLBAR_GUTTER_REF}px * var(--rm-u, 1))`, scrollBehavior: 'auto' }}
      >
        {children}
      </div>
      <div ref={trackRef} aria-hidden className="absolute top-[12px] bottom-[12px] right-0 pointer-events-none" style={{ width: railW }}>
        {trackH > 0 && (
          <div
            className="absolute inset-0 pointer-events-auto cursor-pointer"
            onPointerDown={onTrackPointerDown}
            style={{ backgroundColor: 'rgba(255,255,255,0.14)' }}
          />
        )}
        {scrollable && thumbH > 0 && (
          <div
            ref={thumbRef}
            className="absolute right-0 pointer-events-auto cursor-grab active:cursor-grabbing hover:brightness-150"
            onPointerDown={onThumbPointerDown}
            onPointerMove={onThumbPointerMove}
            onPointerUp={onThumbPointerUp}
            onPointerCancel={onThumbPointerUp}
            style={{
              top: thumbTop,
              height: thumbH,
              width: railW,
              backgroundColor: 'rgba(255,255,255,0.55)',
            }}
          />
        )}
      </div>
    </div>
  );
};


function loadPresetSlots(): (ModPreset | null)[] {
  const fallback: (ModPreset | null)[] = [null, null, null];
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return fallback;
    // Legacy shape: ModPreset[] (up to 20). Current shape: (ModPreset|null)[3].
    const cleaned = parsed
      .filter((p): p is ModPreset => typeof p === 'object' && p !== null && typeof (p as ModPreset).name === 'string' && Array.isArray((p as ModPreset).mods))
      .slice(0, PRESET_SLOT_COUNT)
      .map(p => ({ name: p.name.slice(0, 32), mods: sanitizeGameplayMods(p.mods.filter(m => typeof m === 'string')).slice(0, 24) }));
    const slots: (ModPreset | null)[] = [null, null, null];
    for (let i = 0; i < PRESET_SLOT_COUNT; i++) slots[i] = cleaned[i] ?? null;
    return slots;
  } catch {
    return fallback;
  }
}

export const ModSelectOverlay: React.FC<ModSelectOverlayProps> = ({
  isOpen,
  onClose,
  selectedMods,
  onUpdateMods,
  availableKeyCounts = [4],
  difficultyAdjust,
  onUpdateDifficultyAdjust,
  defaultOd = 8,
  defaultHp = 5,
  beatmapStats,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [customiseOpen, setCustomiseOpen] = useState(false);
  const [presetSlots, setPresetSlots] = useState<(ModPreset | null)[]>(() => loadPresetSlots());

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      setCustomiseOpen(false);
    }
  }, [isOpen]);

  // Compute live score multiplier
  const currentMultiplier = useMemo(() => {
    return computeModMultiplier(selectedMods);
  }, [selectedMods]);

  const isUnranked = useMemo(() => {
    return selectedMods.includes('AT') || selectedMods.includes('CN');
  }, [selectedMods]);

  // Handle clicking a regular mod (coming-soon rows never toggle)
  const handleToggleMod = (mod: ModItem) => {
    if (mod.comingSoon) return;
    if (selectedMods.includes(mod.id)) {
      // Remove mod
      const nextMods = selectedMods.filter(m => m !== mod.id);
      onUpdateMods(sanitizeGameplayMods(nextMods));
    } else {
      // Add mod, removing any conflicting mods
      const conflicts = getConflictingMods(mod.id, selectedMods);
      const nextMods = selectedMods.filter(m => !conflicts.includes(m));
      nextMods.push(mod.id);
      onUpdateMods(sanitizeGameplayMods(nextMods));
    }
  };

  // Handle key conversion toggle
  const handleToggleKeyMod = (keyCount: number) => {
    const id = `K${keyCount}`;
    if (selectedMods.includes(id)) {
      const nextMods = selectedMods.filter(m => m !== id);
      onUpdateMods(sanitizeGameplayMods(nextMods));
    } else {
      // Remove other K-mods
      const nextMods = selectedMods.filter(m => !/^K(?:[1-9]|10)$/.test(m));
      nextMods.push(id);
      onUpdateMods(sanitizeGameplayMods(nextMods));
    }
  };

  const persistPresetSlots = (next: (ModPreset | null)[]) => {
    const fixed: (ModPreset | null)[] = [next[0] ?? null, next[1] ?? null, next[2] ?? null];
    setPresetSlots(fixed);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(fixed));
    } catch {
      // storage may be unavailable; presets stay in memory only
    }
  };

  const handleSavePresetSlot = (index: number) => {
    if (selectedMods.length === 0) return;
    if (index < 0 || index >= PRESET_SLOT_COUNT) return;
    const next = [...presetSlots];
    next[index] = { name: `Preset ${index + 1}`, mods: [...selectedMods] };
    persistPresetSlots(next);
  };

  const handleClearPresetSlot = (index: number) => {
    if (index < 0 || index >= PRESET_SLOT_COUNT) return;
    const next = [...presetSlots];
    next[index] = null;
    persistPresetSlots(next);
  };

  // Filter mods by query (lazer search filters rows inside each column)
  const query = searchQuery.trim().toLowerCase();
  const matchesQuery = (mod: ModItem) => {
    if (!query) return true;
    return (
      mod.name.toLowerCase().includes(query) ||
      mod.acronym.toLowerCase().includes(query) ||
      mod.description.toLowerCase().includes(query) ||
      mod.id.toLowerCase().includes(query)
    );
  };

  const stars = beatmapStats?.stars;
  const bpm = beatmapStats?.bpm;
  const keyCount = beatmapStats?.keyCount;
  const od = beatmapStats?.od;
  const health = beatmapStats?.health;


  const rmU = useModRmUnit();

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="mod-select-lazer"
          data-rmu={rmU.toFixed(4)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12 }}
          className="fixed inset-0 z-[100] flex flex-col bg-black/60 font-sans text-slate-100"
          style={{ willChange: 'opacity' }}
        >
          {/* Dimmed backdrop without blur so row text stays readable over song
              select behind. Click outside panels closes. */}
          <button
            type="button"
            aria-label="Close mod select"
            onClick={onClose}
            className="absolute inset-0 cursor-default"
          />
          <div className="relative flex-1 min-h-0 flex flex-col">
            {/* Top info banner */}
            <div className="flex-none mx-2 sm:mx-6 lg:mx-10 mt-2 rounded-xs bg-[#2f442f]/95 border border-white/10 shadow-[0_10px_36px_rgba(0,0,0,0.55)] px-5 py-3 flex items-start gap-4">
              <div className="flex-1 min-w-0">
                <h1 className="text-[15px] font-bold tracking-wide text-white">Mod Select</h1>
                <p className="text-[11px] text-white/60 leading-snug mt-0.5">
                  Mods provide different ways to enjoy gameplay. Some have an effect on the score you can achieve during ranked play. Others are just for fun.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                title="Close Mod Select (Esc)"
                className="h-8 w-8 shrink-0 rounded-xs hover:bg-white/10 text-white/80 hover:text-white transition flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Search + Customise toolbar */}
            <div className="flex-none mx-2 sm:mx-6 lg:mx-10 mt-3 flex items-center gap-3">
              <div className="flex items-center bg-[#2b3b2b]/95 border border-white/10 rounded-xs overflow-hidden w-[280px] max-w-[46vw] focus-within:border-white/25 transition">
                <input
                  type="text"
                  placeholder="tab to search..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Tab') e.preventDefault();
                  }}
                  className="flex-1 min-w-0 bg-transparent px-4 py-2.5 text-[13px] text-white placeholder-white/45 focus:outline-none"
                />
                <span className="flex-none self-stretch w-12 grid place-items-center bg-[#3a4f3a]/80 border-l border-white/10">
                  <Search className="w-4 h-4 text-white/75" />
                </span>
              </div>

              <div className="flex-1" />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setCustomiseOpen(v => !v)}
                  aria-expanded={customiseOpen}
                  className={`flex items-center gap-2 rounded-xs px-5 py-2.5 text-[13px] font-bold transition cursor-pointer border ${
                    customiseOpen
                      ? 'bg-[#7ee65a] text-[#10210f] border-[#7ee65a]'
                      : 'bg-[#2b3b2b]/95 text-white/75 border-white/10 hover:text-white'
                  }`}
                >
                  <span>Customise</span>
                  {customiseOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {customiseOpen && (
                  <div className="absolute right-0 top-[calc(100%+8px)] w-[320px] max-w-[80vw] rounded-xs overflow-hidden border border-white/10 shadow-2xl z-40">
                    <div className="bg-[#7ee65a] text-[#10210f] px-4 py-2 text-[13px] font-bold flex items-center justify-between">
                      <span>Customise</span>
                      <ChevronUp className="w-4 h-4" />
                    </div>
                    <div className="bg-[#232f23] px-4 py-4 flex flex-col gap-4">
                      {selectedMods.includes('DA') && onUpdateDifficultyAdjust ? (
                        <>
                          <div>
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="font-bold text-white">Difficulty Adjust</span>
                              <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded-xs bg-white/10 text-white/80">DA</span>
                            </div>
                          </div>
                          <label className="block">
                            <span className="block text-[11px] text-white/60 mb-1">Overall Difficulty (OD)</span>
                            <span className="flex items-center gap-2">
                              <input
                                type="range"
                                min="0"
                                max="10"
                                step="0.5"
                                value={difficultyAdjust?.overallDifficulty ?? defaultOd}
                                onChange={e => {
                                  const val = parseFloat(e.target.value);
                                  onUpdateDifficultyAdjust({
                                    ...(difficultyAdjust || {}),
                                    overallDifficulty: val,
                                  });
                                }}
                                className="flex-1 accent-[#9ee854] h-1.5 cursor-pointer"
                              />
                              <span className="text-[12px] font-mono font-bold text-white w-7 text-right">
                                {(difficultyAdjust?.overallDifficulty ?? defaultOd).toFixed(1)}
                              </span>
                            </span>
                          </label>
                          <label className="block">
                            <span className="block text-[11px] text-white/60 mb-1">HP Drain Rate (HP)</span>
                            <span className="flex items-center gap-2">
                              <input
                                type="range"
                                min="0"
                                max="10"
                                step="0.5"
                                value={difficultyAdjust?.healthDrainRate ?? defaultHp}
                                onChange={e => {
                                  const val = parseFloat(e.target.value);
                                  onUpdateDifficultyAdjust({
                                    ...(difficultyAdjust || {}),
                                    healthDrainRate: val,
                                  });
                                }}
                                className="flex-1 accent-[#9ee854] h-1.5 cursor-pointer"
                              />
                              <span className="text-[12px] font-mono font-bold text-white w-7 text-right">
                                {(difficultyAdjust?.healthDrainRate ?? defaultHp).toFixed(1)}
                              </span>
                            </span>
                          </label>
                        </>
                      ) : (
                        <p className="text-[12px] text-white/60 leading-snug">
                          Select a customisable mod (for example <span className="text-white font-bold">Difficulty Adjust</span> in Conversion) to tweak its settings here.
                        </p>
                      )}
                      {selectedMods.length > 0 && (
                        <div className="pt-3 border-t border-white/10">
                          <p className="text-[10px] uppercase tracking-wider text-white/45 font-bold mb-1.5">Active mods</p>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedMods.map(id => (
                              <span key={id} className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-xs bg-white/10 text-white/85 border border-white/10">
                                {id}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Columns: upright panels with independent vertical scroll per column.
                The panel background is a paint-only layer (pointer-events-none).
                The row itself is h-full (not min-h-full) so tall columns scroll
                instead of growing and getting clipped by the outer overflow-y-hidden. */}
            <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden lazer-columns-scroll">
              <div className="flex items-stretch h-full w-max min-w-full px-2 sm:px-6 lg:px-10 py-4">
                {/* Personal Presets column: fixed 3-slot mod configs, never
                    vertically scrollable. Each slot stores one mod combo
                    locally (same PRESETS_KEY, first 3 legacy entries
                    migrate into slots 1-3). Empty slot + saves the current
                    selection; filled slot click applies it, Save overwrites
                    it with the current selection, X clears it. */}
                <section aria-label="Personal Presets" className="relative mod-col-preset shrink-0 h-full min-h-0 flex flex-col z-10" style={{ width: PRESET_COL_W_REF * rmU }}>
                  <div
                    aria-hidden
                    className="absolute inset-0 overflow-hidden rounded-xs pointer-events-none"
                    style={{ backgroundColor: '#2c3a2d' }}
                  >
                    <div className="w-full" style={{ backgroundColor: PRESET_COLUMN_COLOR, height: 40 * rmU }} />
                  </div>
                  <div className="relative flex-1 min-h-0 h-full flex flex-col" style={{ paddingLeft: MOD_CONTENT_PL_REF * rmU, paddingRight: MOD_CONTENT_PR_REF * rmU }}>
                    <header className="flex-none flex items-center text-[13px] font-bold truncate" style={{ color: '#141a10', height: 40 * rmU }}>
                      Personal Presets
                    </header>
                    <div role="group" aria-label="Personal presets list" className="flex-none flex flex-col gap-2 py-3 outline-none">
                      {presetSlots.map((slot, idx) => (
                        <div key={`preset-slot-${idx}`} className="group/preset relative mod-row-preset">
                          {slot === null ? (
                            <EmptyPresetSlotButton index={idx} disabled={selectedMods.length === 0} title={selectedMods.length === 0 ? `Slot ${idx + 1}: select mods first, then save them here` : `Save current mods as Preset ${idx + 1}`} onSave={() => handleSavePresetSlot(idx)} />
                          ) : (
                            <>
                              <FilledPresetSlotButton name={slot.name} mods={slot.mods} onApply={() => onUpdateMods(sanitizeGameplayMods(slot.mods))} />
                              <span className="absolute right-[12px] top-1/2 -translate-y-1/2 flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleSavePresetSlot(idx)}
                                  disabled={selectedMods.length === 0}
                                  title={selectedMods.length === 0 ? 'Select mods first, then overwrite this preset' : `Overwrite ${slot.name} with current mods`}
                                  aria-label={`Overwrite ${slot.name} with current mods`}
                                  className="h-6 w-6 rounded-xs grid place-items-center bg-black/40 hover:bg-white/20 text-white/70 hover:text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleClearPresetSlot(idx)}
                                  title={`Delete ${slot.name}`}
                                  aria-label={`Delete ${slot.name}`}
                                  className="h-6 w-6 rounded-xs grid place-items-center bg-black/40 hover:bg-rose-500/70 text-white/70 hover:text-white transition cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </span>
                            </>
                          )}
                        </div>
                      ))}
                      <p className="text-[11px] text-white/40 leading-snug text-center mt-1">
                        Tap a slot to apply it. Save the current combo into an empty slot.
                      </p>
                    </div>
                  </div>
                </section>

                {MOD_CATEGORIES.map(cat => {
                  const catMods = ALL_MODS.filter(m => m.category === cat.id && matchesQuery(m));
                  const showKeySection =
                    cat.id === 'conversion' && (!query || 'key conversion 1k 2k 3k 4k 5k 6k 7k 8k 9k 10k keys'.includes(query));
                  if (catMods.length === 0 && !showKeySection) return null;
                  return (
                    <section key={cat.id} aria-label={cat.name} className="relative mod-col-cat shrink-0 h-full min-h-0 flex flex-col" style={{ width: MOD_CATEGORY_COL_W_REF * rmU, marginLeft: MOD_COLUMN_GAP_REF_PX * rmU }}>
                      <div
                        aria-hidden
                        className="absolute inset-0 overflow-hidden rounded-xs pointer-events-none"
                        style={{ backgroundColor: '#2c3a2d' }}
                      >
                        <div className="w-full" style={{ backgroundColor: cat.color, height: 40 * rmU }} />
                      </div>
                      <div className="relative flex-1 min-h-0 h-full flex flex-col" style={{ paddingLeft: MOD_CONTENT_PL_REF * rmU, paddingRight: MOD_CONTENT_PR_REF * rmU }}>
                        <header className="flex-none flex items-center text-[13px] font-bold truncate" style={{ color: '#141a10', height: 40 * rmU }}>
                          {cat.name}
                        </header>
                        <ColumnScrollList label={`${cat.name} mods list`} rmU={rmU}>
                          {catMods.map(mod => (
                            <LazerModCard
                              key={mod.id}
                              mod={mod}
                              categoryColor={cat.color}
                              isActive={selectedMods.includes(mod.id)}
                              conflictingMods={getConflictingMods(mod.id, selectedMods)}
                              onClick={() => handleToggleMod(mod)}
                            />
                          ))}

                          {cat.id === 'conversion' && showKeySection && (
                            <div className="mt-1 pt-2 border-t border-white/10">
                              <p className="text-[10px] uppercase tracking-wider text-white/45 font-bold mb-1.5 px-0.5">
                                Key Conversion
                              </p>
                              <div className="flex flex-col" style={{ gap: 6 }}>
                                {[0, 1, 2, 3, 4].map(pair => (
                                  <div key={`Kpair${pair}`} className="grid grid-cols-2" style={{ gap: 6 }}>
                                    {[2 * pair + 1, 2 * pair + 2].map(k => (
                                      <KeyGridButton
                                        key={`K${k}`}
                                        k={k}
                                        isActive={selectedMods.includes(`K${k}`)}
                                        isNative={availableKeyCounts.includes(k)}
                                        catColor={cat.color}
                                        onToggle={handleToggleKeyMod}
                                      />
                                    ))}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </ColumnScrollList>
                      </div>
                    </section>
                  );
                })}
              </div>
            </div>

            {/* Bottom action bar. Left cluster mirrors the Song Select footer
                metrics (12px pad + 220px Back + 32px gap; 8/104/16 on
                <=768px) so the green Mods parallelogram sits in the exact
                same slot as the Song Select Mods slab. */}
            <footer className="lazer-song-select-footer lazer-mod-select-footer">
              <div className="lazer-footer-left lazer-footer-cluster">
              <button
                type="button"
                onClick={onClose}

              >


                  <span className="lazer-mod-back-inner"><ChevronLeft className="w-[18px] h-[18px]" />Back
                </span>
              </button>

              <div className={`lazer-mod-mods-wrap${selectedMods.length > 0 ? ' has-mods' : ''}`} role="button" tabIndex={0} aria-label="Mods" aria-pressed={selectedMods.length > 0} onClick={onClose} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClose(); } }}>
                {(selectedMods.length > 0 || isUnranked) && (
                  <span className="lazer-footer-mods-stats">
                    {selectedMods.length > 0 && (<span className="lazer-footer-mods-mult">{currentMultiplier.toFixed(2)}x

                        <span


                        >

                        </span>

                      </span>
                    )}
                    {isUnranked && (
                      <span className="rounded-full bg-[#e9d44a] px-2.5 py-1 text-[10px] font-black tracking-wide text-[#141a10] shadow-lg">
                        UNRANKED
                      </span>
                    )}
                  </span>
                )}
                <div className="lazer-mod-mods-slab">
                  <span className="lazer-mod-mods-inner">
                    <Sliders className="h-6 w-6 lazer-mod-mods-icon" />
                    <span className="lazer-footer-action-label-row"><span className="lazer-footer-action-label">Mods</span></span>{selectedMods.length > 0 && (<span className="lazer-footer-mods-chips">{selectedMods.map(id => (<span key={id} className="lazer-footer-mod-chip">{modFooterAcronym(id)}</span>))}</span>)}
                  </span>
                </div>
              </div>
              </div>

              <button
                type="button"
                onClick={() => onUpdateMods([])}
                className="lazer-mod-deselect"
              >
                <span className="lazer-mod-deselect-inner">Deselect All</span>
              </button>

              <div className="flex-1" />

              {/* Beatmap stat cluster */}
              <div className="lazer-mod-footer-stats hidden md:flex">
                {stars !== undefined && (
                  <span className="rounded-full bg-[#3fa35c]/25 border border-[#3fa35c]/50 px-2.5 py-1 text-[12px] font-bold text-[#7bd88f]">
                    ★ {stars.toFixed(2)}
                  </span>
                )}
                {bpm !== undefined && <span className="text-[13px] font-bold text-white whitespace-nowrap">{Math.round(bpm)} BPM</span>}
                {keyCount !== undefined && (
                  <span className="text-center leading-tight">
                    <span className="block text-[9px] font-bold text-white/45">KC</span>
                    <span className="block text-[13px] font-bold text-white">{keyCount.toFixed(1)}</span>
                  </span>
                )}
                {od !== undefined && (
                  <span className="text-center leading-tight">
                    <span className="block text-[9px] font-bold text-white/45">OD</span>
                    <span className="block text-[13px] font-bold text-white">{od.toFixed(1)}</span>
                  </span>
                )}
                {health !== undefined && (
                  <span className="text-center leading-tight">
                    <span className="block text-[9px] font-bold text-white/45">HP</span>
                    <span className="block text-[13px] font-bold text-white">{health.toFixed(1)}</span>
                  </span>
                )}
                <span
                  className={`rounded-xs px-5 py-2 text-[12px] font-bold ${
                    isUnranked ? 'bg-[#e9d44a] text-[#141a10]' : 'bg-[#2c332c] text-white/80 border border-white/10'
                  }`}
                >
                  {isUnranked ? 'Unranked' : 'Ranked'}
                </span>
                <span className="text-[13px] font-mono font-bold text-white whitespace-nowrap">{currentMultiplier.toFixed(2)}x</span>
              </div>

              {/* Compact multiplier for small screens */}
              <div className="flex md:hidden items-center gap-2">
                <span
                  className={`rounded-xs px-3 py-1.5 text-[11px] font-bold ${
                    isUnranked ? 'bg-[#e9d44a] text-[#141a10]' : 'bg-[#2c332c] text-white/80 border border-white/10'
                  }`}
                >
                  {isUnranked ? 'Unranked' : `${currentMultiplier.toFixed(2)}x`}
                </span>
              </div>
            </footer>
          </div>

          <style>{`
            .lazer-columns-scroll { scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.35) transparent; }
            .lazer-columns-scroll::-webkit-scrollbar { height: 8px; width: 8px; }
            .lazer-columns-scroll::-webkit-scrollbar-track { background: transparent; }
            .lazer-columns-scroll::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.35); border-radius: 9999px; }
            /* Per-column scroll: native bar hidden (replaced by the straight
               custom rail in ColumnScrollList); the list still scrolls
               natively via wheel/keys/touch. */
            .lazer-column-scroll {
              scrollbar-width: none;
              -ms-overflow-style: none;
              overscroll-behavior-y: contain;
              /* Let horizontal wheel/trackpad gestures chain out to the
                 outer horizontal scroller even when hovering a column. */
              overscroll-behavior-x: auto;
            }
            .lazer-column-scroll::-webkit-scrollbar { display: none; }
            .lazer-scroll { scrollbar-width: thin; scrollbar-color: rgba(255,255,255,0.55) transparent; }
            .lazer-scroll::-webkit-scrollbar { width: 5px; }
            .lazer-scroll::-webkit-scrollbar-track { background: transparent; }
            .lazer-scroll::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.55); border-radius: 9999px; }
          `}</style>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export default ModSelectOverlay;
