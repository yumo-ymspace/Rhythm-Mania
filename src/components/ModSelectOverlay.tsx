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

import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { X, Search, ChevronLeft, ChevronDown, ChevronUp, Plus, Save, Infinity as InfinityIcon, Rewind, FastForward, ArrowUpToLine, Skull, Award, Target, SquareSlash, Eye, Layers, Flashlight, Zap, FlipHorizontal, Shuffle, Gauge, ArrowUpDown, Ban, Clock, TrendingUp, TrendingDown, Activity, VolumeX, Film, MousePointerClick, Sparkles, Sliders, Sun, Columns2 } from 'lucide-react';
import { type GameSettings } from '../types';
import { computeModMultiplier } from '../ruleset/mania/scoreProcessor';
import { sanitizeGameplayMods } from '../utils/modifiers';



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
  /** Slanted-stepping left offset (px) so left paint edges stay colinear down the column. */
  offsetPx?: number;
  /** Live row box width (px) from the equal-visual-gap column layout. */
  widthPx?: number;
}

/** Display acronym for a selected mod id (mirrors SongSelectFooter). */
function modFooterAcronym(id: string): string {
  if (/^K(?:[1-9]|10)$/.test(id)) return id;
  return ALL_MODS.find(m => m.id === id)?.acronym ?? id;
}

/**
 * osu!lazer-style mod row: sheared parallelogram at the column's 10.1deg
 * (ROW_CLIP) with a rounded-square icon badge on the left, bold name plus
 * single-line description on the right. Selected rows fill with the
 * category colour; incompatible rows dim until hovered; coming-soon
 * rows render greyed and never toggle.
 */
export const LazerModCard: React.FC<LazerModCardProps> = ({
  mod,
  categoryColor,
  isActive,
  conflictingMods,
  onClick,
  offsetPx = 0,
  widthPx,
}) => {
  const Icon = mod.icon;
  const isComingSoon = mod.comingSoon === true;
  const isConflicting = conflictingMods.length > 0 && !isActive && !isComingSoon;
  const tooltipText = isComingSoon
    ? `${mod.title} - Coming soon`
    : isConflicting
      ? `${mod.description} Incompatible with: ${conflictingMods.join(', ')} (click to swap)`
      : `${mod.title} - ${mod.description} (${mod.multiplier})`;
  const dyn = useDynamicSlantClip(4, 50, ROW_CLIP);

  if (isComingSoon) {
    return (
      <div className="group relative w-full mod-row-card" style={{ marginLeft: offsetPx, ...(widthPx ? { width: widthPx, maxWidth: widthPx } : {}) }}>
        <div
          ref={dyn.setRef}
          title={tooltipText}
          aria-label={tooltipText}
          aria-disabled="true"
          className="w-full h-[60px] flex items-center gap-3 pl-3 pr-6 py-[7px] text-left border opacity-45 saturate-50 cursor-not-allowed select-none"
          style={{ clipPath: dyn.clip, backgroundColor: 'rgba(52, 64, 51, 0.75)', borderColor: 'rgba(255,255,255,0.06)', color: '#cfd6cd' }}
        >
          <span
            className="w-9 h-9 shrink-0 grid place-items-center rounded-[10px]"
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
        <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-0 z-30 hidden group-hover:block w-[248px] rounded-lg bg-black/95 border border-white/15 px-3 py-2 shadow-2xl">
          <span className="block text-[12px] font-bold text-white leading-snug">{mod.name}</span>
          <span className="block text-[11px] text-white/70 leading-snug mt-0.5">{mod.description}</span>
          <span className="block mt-1.5 text-[10px] uppercase tracking-wider text-white/50 font-bold">Coming soon</span>
        </span>
      </div>
    );
  }

  return (
    <div className="group relative w-full mod-row-card" style={{ marginLeft: offsetPx, ...(widthPx ? { width: widthPx, maxWidth: widthPx } : {}) }}>
      <button
        type="button"
        ref={dyn.setRef}
        onClick={onClick}
        title={tooltipText}
        aria-label={tooltipText}
        aria-pressed={isActive}
        className={`w-full h-[60px] flex items-center gap-3 pl-3 pr-6 py-[7px] text-left border transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-white/50 ${
          isActive ? 'shadow-[0_4px_18px_rgba(0,0,0,0.45)]' : ''
        } ${isConflicting ? 'opacity-40 hover:opacity-90' : 'hover:brightness-110 active:scale-[0.98]'}`}
        style={
          isActive
            ? { clipPath: dyn.clip, backgroundColor: categoryColor, borderColor: categoryColor, color: '#10160f' }
            : { clipPath: dyn.clip, backgroundColor: 'rgba(66, 82, 63, 0.85)', borderColor: 'rgba(255,255,255,0.07)', color: '#f2f5ef' }
        }
      >
        <span
          className="w-9 h-9 shrink-0 grid place-items-center rounded-[10px]"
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
      <span className="pointer-events-none absolute bottom-[calc(100%+8px)] left-0 z-30 hidden group-hover:block w-[248px] rounded-lg bg-black/95 border border-white/15 px-3 py-2 shadow-2xl">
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
                    className="w-7 h-7 grid place-items-center rounded-md text-white"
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

interface HexModButtonProps {
  id: string;
  acronym: string;
  name: string;
  multiplier: string;
  categoryColor: string;
  icon: React.ComponentType<{ className?: string }>;
  isActive: boolean;
  conflictingMods: string[];
  isDisabled?: boolean;
  disabledReason?: string;
  onClick: () => void;
}

/**
 * Backwards-compatible hex button wrapper, restyled as a lazer row card.
 * Kept so existing imports keep working; new code should use LazerModCard.
 */
export const HexModButton: React.FC<HexModButtonProps> = ({
  id,
  name,
  multiplier,
  categoryColor,
  icon,
  isActive,
  conflictingMods,
  isDisabled = false,
  disabledReason,
  onClick,
}) => {
  const found = ALL_MODS.find(m => m.id === id);
  const mod: ModItem = found ?? {
    id,
    name,
    acronym: id,
    title: `${name} (${id})`,
    category: 'conversion',
    multiplier,
    icon,
    description: disabledReason ?? multiplier,
  };
  void multiplier;
  if (isDisabled) {
    return (
      <button
        type="button"
        disabled
        title={disabledReason}
        aria-label={disabledReason}
        className="w-full h-[60px] flex items-center gap-3 pl-3 pr-6 py-[7px] text-left border opacity-30 cursor-not-allowed"
        style={{ clipPath: ROW_CLIP, backgroundColor: 'rgba(66, 82, 63, 0.85)', borderColor: 'rgba(255,255,255,0.07)', color: '#f2f5ef' }}
      >
        <span className="w-9 h-9 shrink-0 grid place-items-center rounded-[10px]" style={{ backgroundColor: '#222b22' }}>
          {React.createElement(icon, { className: 'w-4 h-4' })}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold leading-tight truncate">{name}</span>
          <span className="block text-[11px] leading-snug line-clamp-2 text-white/50">{disabledReason ?? ''}</span>
        </span>
      </button>
    );
  }
  return <LazerModCard mod={{ ...mod, icon }} categoryColor={categoryColor} isActive={isActive} conflictingMods={conflictingMods} onClick={onClick} />;
};

/* Key-conversion grid button: measures its own height and cuts an
   exact-10.1deg small clip (same shear family as the full rows). */
const KeyGridButton: React.FC<{
  k: number;
  isActive: boolean;
  isNative: boolean;
  catColor: string;
  onToggle: (k: number) => void;
}> = ({ k, isActive, isNative, catColor, onToggle }) => {
  const dyn = useDynamicSlantClip(3, 30, ROW_CLIP_SM);
  return (
    <button
      key={`K${k}`}
      type="button"
      ref={dyn.setRef}
      disabled={isNative}
      onClick={() => !isNative && onToggle(k)}
      title={isNative ? `${k}K is already native to this beatmap` : `Convert playfield to ${k}K (0.90x)`}
      className={`px-2 py-1.5 text-[12px] font-mono font-bold border transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-30 ${
        isActive ? '' : 'bg-[#42523f]/80 border-white/[0.06] text-white/85 hover:bg-[#4b5f46]'
      }`}
      style={isActive
        ? { clipPath: dyn.clip, backgroundColor: catColor, borderColor: catColor, color: '#10160f' }
        : { clipPath: dyn.clip }}
    >
      {k}K
    </button>
  );
};

/* Preset slot buttons: EACH slot measures its OWN height and cuts its own
   exact-10.1deg clip. The empty (py-3, ~44px) and filled (py-2, two text
   lines, ~52px) variants have different heights, so one shared measured
   clip gave the other variant atan(S_other / H_own) != 10.1deg; the filled
   variant also never attached the shared ref, so it always fell back to
   the H=50 reference clip. One component per variant mounts fresh when a
   slot is saved/cleared, so its clip is re-measured for its real height. */
const EmptyPresetSlotButton: React.FC<{ index: number; disabled: boolean; title: string; onSave: () => void }> = ({ index, disabled, title, onSave }) => {
  const dyn = useDynamicSlantClip(4, 50, ROW_CLIP);
  return (
    <button type="button" ref={dyn.setRef} onClick={onSave} disabled={disabled} title={title} aria-label={`Save current mods as Preset ${index + 1}`} className="w-full bg-black/25 border border-dashed border-white/15 hover:border-white/30 hover:bg-black/35 transition h-[54px] py-3 px-6 grid place-items-center cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed" style={{ clipPath: dyn.clip }}>
      <span className="flex items-center gap-2 text-white/70">
        <Plus className="w-4 h-4" />
        <span className="text-[12px] font-bold">Preset {index + 1}</span>
      </span>
    </button>
  );
};

const FilledPresetSlotButton: React.FC<{ name: string; mods: string[]; onApply: () => void }> = ({ name, mods, onApply }) => {
  const dyn = useDynamicSlantClip(4, 50, ROW_CLIP);
  return (
    <button type="button" ref={dyn.setRef} onClick={onApply} title={`Apply ${name}: ${mods.join(', ') || 'no mods'}`} aria-label={`Apply ${name}`} className="w-full bg-[#42523f]/80 hover:bg-[#4b5f46] border border-white/[0.06] pl-[20px] pr-[68px] h-[54px] py-2 text-left transition cursor-pointer flex flex-col justify-center" style={{ clipPath: dyn.clip }}>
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
/* Mod column shell: parallelogram at the UI-standard 10.1deg lean with
   TRUE CIRCULAR R10 fillets baked into every corner (Slant Fillet
   method — a border-radius cannot round a clip-path cut). COLUMN_CLIP below
   is the reference-H output for H = 630px (slant run S = 630 x tan(10.1deg)
   = 112.2px, theta = atan(112.2/630) = 10.10deg), kept as the first-paint
   fallback; the live shell clip is rebuilt from the measured section height
   via buildSlantClip with R scaled by the fluid unit, so the slant stays
   exact at any viewport size. Design baseline is 1366x768 (fluid unit u = 1,
   live column height ≈ 521px); the 1600x900 H = 630px figure is the old
   tuning reference only.
   TL/BR are obtuse 100.1deg joints (T = 10/tan(50.05deg) = 8.4px),
   TR/BL acute 79.9deg joints (T = 10/tan(39.95deg) = 11.9px), arcs
   sampled every ~20deg so segment angles flow 0 -> 10 -> 30 -> 51 ->
   70 -> 90 -> 100 -> 109 (right slant) -> ... -> 180 (bottom) ->
   ... -> 270 (left slant) -> ... -> 352 -> 0 with no flat or kink
   (verified monotonic). Every fillet point is a FIXED offset from its
   own corner, so top corners use absolute px while bottom corners anchor
   with calc(100% - Ypx) — the polygon stays exact at ANY column height
   and any column width. The 40px (x fluid unit) category colour band is
   full-bleed paint inside the clipped layer, so its top corners inherit
   the fillets.
   Columns overlap so the SLANTED-perpendicular daylight stays constant
   (MOD_GAP_REF_PERP_PX x fluid unit — exactly -70px rectangular at the
   1366x768 baseline; see modColumnRectGap). Rows are sheared
   parallelograms at the same 10.1deg (see ROW_CLIP) hugging the top-left;
   content inset (112 x fluid unit) clears the top-left edge
   for header text and rows, and the scroll column keeps 16 (x fluid unit)
   breathing room on the
   right. The native bar is hidden; SlantedScrollList floats a custom
   10.1deg rail + thumb overlay on the column's right side (zero layout
   width, measured live). Personal Presets is half width
   (280px/lg:290px, widened so slot text fits the VISUAL parallelogram,
   not just the rectangular box) with 3 fixed non-scrolling slots; category columns are
   w-[460px]/lg:w-[480px] so the scroll container fits stepped 320px rows
   (maxShift + 300 <= W - 144 + maxShift, i.e. W >= 444) at every scroll
   position. Row boxes step left
   10.3px per index (see columnStepPlan) so left paint edges stay colinear
   down the 10.1deg slant; the top row stays aligned under the header. The
   live shell clip is rebuilt from the measured section height via
   buildSlantClip (same exact-10.1deg family as rows and scrollbar), so
   columns, buttons and rails share one true slant at any viewport size. */
const COLUMN_CLIP =
  'polygon(120.6px 0.0px, calc(100% - 11.9px) 0.0px, calc(100% - 8.5px) 0.6px, calc(100% - 5.5px) 2.3px, calc(100% - 3.3px) 5.0px, calc(100% - 2.1px) 8.3px, calc(100% - 2.1px) 11.8px, calc(100% - 110.7px) calc(100% - 8.2px), calc(100% - 111.6px) calc(100% - 5.6px), calc(100% - 113.2px) calc(100% - 3.3px), calc(100% - 115.3px) calc(100% - 1.5px), calc(100% - 117.8px) calc(100% - 0.4px), calc(100% - 120.6px) 100%, 11.9px 100%, 8.5px calc(100% - 0.6px), 5.5px calc(100% - 2.3px), 3.3px calc(100% - 5.0px), 2.1px calc(100% - 8.3px), 2.1px calc(100% - 11.8px), 110.7px 8.2px, 111.6px 5.6px, 113.2px 3.3px, 115.3px 1.5px, 117.8px 0.4px, 120.6px 0.0px)';
/* Mod row: sheared parallelogram at the same 10.1deg as its column, so
   each row's own left edge leans further left going down and the stack
   reads as leaning with the shell (lazer style). S = 8.9px sized as
   50 x tan(10.1deg) on the reference H = 50px row (py-[7px] + 36px icon
   zone), theta = 10.09deg. Obtuse joints T = 4/tan(50.05deg) = 3.4px,
   acute joints T = 4/tan(39.95deg) = 4.8px, R4 fillets sampled every
   ~20deg, travel verified monotonic. Bottom anchors use calc(100% - Ypx)
   so rows of any rendered height keep exact corners. CRUCIAL: the clip
   lives on the BUTTON only — each row is wrapped in an unclipped
   .group div so the hover tooltip (positioned above the row, outside the
   clip box) is never cut. Icon badge is a plain rounded square (lazer),
   not a hexagon. */
const ROW_CLIP =
  'polygon(12.3px 0.0px, calc(100% - 4.8px) 0.0px, calc(100% - 3.4px) 0.2px, calc(100% - 2.2px) 0.9px, calc(100% - 1.3px) 2.0px, calc(100% - 0.8px) 3.3px, calc(100% - 0.8px) 4.7px, calc(100% - 8.3px) calc(100% - 3.3px), calc(100% - 8.7px) calc(100% - 2.2px), calc(100% - 9.3px) calc(100% - 1.3px), calc(100% - 10.1px) calc(100% - 0.6px), calc(100% - 11.1px) calc(100% - 0.2px), calc(100% - 12.3px) 100%, 4.8px 100%, 3.4px calc(100% - 0.2px), 2.2px calc(100% - 0.9px), 1.3px calc(100% - 2.0px), 0.8px calc(100% - 3.3px), 0.8px calc(100% - 4.7px), 8.3px 3.3px, 8.7px 2.2px, 9.3px 1.3px, 10.1px 0.6px, 11.1px 0.2px, 12.3px 0.0px)';
/* 1366x768 fluid baseline + slant-perpendicular column gaps.
   Design baseline is 1366x768 (rmU = 1). At the baseline the live column
   height is MOD_COL_H_REF = 521px and the legacy rectangular box overlap
   MOD_RECT_REF = -70px leaves a POSITIVE daylight between the slanted sides:
     S_ref = H_ref * tan(10.1deg) ≈ 92.8px,
     top insets sum = S_ref + T_OBT + T_ACU ≈ 113.1px,
     horizontal daylight D_h = -70 + 113.1 ≈ 43.1px,
     perpendicular daylight G_ref = D_h * cos(10.1deg) ≈ 42.5px.
   A fixed -70px box overlap cannot hold that daylight when H changes (S grows
   with H, so the daylight grows ~1.5x from 1366x768 to 1600x900). Instead the
   rectangular overlap is derived live so the SLANTED-perpendicular gap stays
   G_ref * rmU:
     rectGap(H, u) = G_ref*u/cos - H*tan - (T_OBT+T_ACU)*u   (negative = overlap)
   Column/row widths, content insets, row steps and scrollbar widths scale as
   N * rmU, so at 1366x768 (u = 1) every value equals its legacy fixed px. */
export const MOD_SLANT_DEG = 10.1;
export const MOD_SLANT_TAN = Math.tan((MOD_SLANT_DEG * Math.PI) / 180);
export const MOD_SLANT_COS = Math.cos((MOD_SLANT_DEG * Math.PI) / 180);
export const MOD_COLUMN_R = 10;
export const MOD_T_OBT = MOD_COLUMN_R / Math.tan(((90 + MOD_SLANT_DEG) / 2) * (Math.PI / 180));
export const MOD_T_ACU = MOD_COLUMN_R / Math.tan(((90 - MOD_SLANT_DEG) / 2) * (Math.PI / 180));
export const MOD_BASE_W = 1366;
export const MOD_BASE_H = 768;
export const MOD_COMPACT_MAX_W = 720;
/** Live column height measured at the 1366x768 baseline (px). */
export const MOD_COL_H_REF = 521;
/** Legacy rectangular box overlap at the baseline (px, negative = overlap). */
export const MOD_RECT_REF_PX = -70;
/** Perpendicular daylight between slanted sides at the baseline (px). */
export const MOD_GAP_REF_PERP_PX =
  (MOD_RECT_REF_PX + MOD_COL_H_REF * MOD_SLANT_TAN + MOD_T_OBT + MOD_T_ACU) * MOD_SLANT_COS;

/** Fluid unit: 1 at 1366x768; min(vw/1366, vh/768) above 720px width, else 1. */
export function modRmUnit(viewportW: number, viewportH: number): number {
  if (!Number.isFinite(viewportW) || !Number.isFinite(viewportH)) return 1;
  if (viewportW <= 0 || viewportH <= 0) return 1;
  if (viewportW <= MOD_COMPACT_MAX_W) return 1;
  const u = Math.min(viewportW / MOD_BASE_W, viewportH / MOD_BASE_H);
  return Number.isFinite(u) && u > 0 ? u : 1;
}

/** Rectangular box offset (px, negative = overlap) that holds the slanted
    perpendicular daylight at G_ref * rmU for the live column height. */
export function modColumnRectGap(colH: number, rmU: number): number {
  const h = Number.isFinite(colH) && colH > 0 ? colH : MOD_COL_H_REF;
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const slantSum = h * MOD_SLANT_TAN + (MOD_T_OBT + MOD_T_ACU) * u;
  const daylightH = (MOD_GAP_REF_PERP_PX * u) / MOD_SLANT_COS;
  return daylightH - slantSum;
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

/** Tangent of the 10.1deg UI slant; maps vertical distances to horizontal run. */
const SLANT_TAN = MOD_SLANT_TAN;

/* One true slant: builds the sheared-parallelogram clip with TRUE CIRCULAR
   fillets for ANY height at EXACTLY 10.1deg (S = H x tan(10.1deg), so theta
   = atan(S/H) = 10.1deg by construction; T = R/tan(phi/2) depends only on R
   and the joint angle, never on H). Fixed-px polygons are only exact at
   their reference height, so columns (H varies with viewport), rows (H
   varies by kind: mod rows, preset rows, key buttons) and the scrollbar
   all cut their clips from this builder using live-measured heights —
   COLUMN_CLIP / ROW_CLIP / ROW_CLIP_SM below are just the reference-H
   outputs kept as first-paint fallbacks. Arcs sampled every ~20deg (5
   intervals), winding order and fixed-offset anchoring identical to the
   hand-verified reference polygons. */
function buildSlantClip(S: number, H: number, R: number): string {
  const fmt = (n: number): string => (Math.round(n * 10) / 10).toFixed(1);
  const theta = Math.atan(S / H);
  const sin = Math.sin(theta);
  const cos = Math.cos(theta);
  const phiObt = Math.PI / 2 + theta;
  const phiAcu = Math.PI / 2 - theta;
  const tObt = R / Math.tan(phiObt / 2);
  const tAcu = R / Math.tan(phiAcu / 2);
  const dxObt = R * (1 / cos - Math.tan(theta));
  const tlO = { x: S + dxObt, y: R };
  const tlTop = { x: S + tObt, y: 0 };
  const tlSlant = { x: S - tObt * sin, y: tObt * cos };
  const trO = { x: -(R * Math.tan(theta) + R / cos), y: R };
  const trTop = { x: -tAcu, y: 0 };
  const trSlant = { x: -tAcu * sin, y: tAcu * cos };
  const brO = { x: -dxObt, y: -R };
  const brBot = { x: -tObt, y: 0 };
  const brSl = { x: tObt * sin, y: -tObt * cos };
  const blO = { x: R * Math.tan(theta) + R / cos, y: H - R };
  const blBot = { x: tAcu, y: H };
  const blSl = { x: tAcu * sin, y: H - tAcu * cos };
  const arc = (O: { x: number; y: number }, Ta: { x: number; y: number }, Tb: { x: number; y: number }, n: number) => {
    const aa = Math.atan2(Ta.y - O.y, Ta.x - O.x);
    const ab = Math.atan2(Tb.y - O.y, Tb.x - O.x);
    let d = ab - aa;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d <= -Math.PI) d += 2 * Math.PI;
    const pts: { x: number; y: number }[] = [];
    for (let i = 0; i <= n; i++) {
      const a = aa + (d * i) / n;
      pts.push({ x: O.x + R * Math.cos(a), y: O.y + R * Math.sin(a) });
    }
    return pts;
  };
  const N = 5;
  const tr = arc(trO, trTop, trSlant, N);
  const br = arc(brO, brSl, brBot, N);
  const bl = arc(blO, blBot, blSl, N);
  const tl2 = arc(tlO, tlSlant, tlTop, N);
  const poly: string[] = [];
  poly.push(`${fmt(tlTop.x)}px 0.0px`);
  poly.push(`calc(100% - ${fmt(tAcu)}px) 0.0px`);
  for (let i = 1; i < tr.length; i++) {
    const point = tr[i];
    if (point) poly.push(`calc(100% - ${fmt(-point.x)}px) ${fmt(point.y)}px`);
  }
  for (let i = 0; i < br.length; i++) {
    const brPoint = br[i];
    if (!brPoint) continue;
    const X = S - brPoint.x;
    const Yb = -brPoint.y;
    poly.push(i === br.length - 1 ? `calc(100% - ${fmt(X)}px) 100%` : `calc(100% - ${fmt(X)}px) calc(100% - ${fmt(Yb)}px)`);
  }
  poly.push(`${fmt(blBot.x)}px 100%`);
  for (let i = 1; i < bl.length; i++) {
    const point = bl[i];
    if (point) poly.push(`${fmt(point.x)}px calc(100% - ${fmt(H - point.y)}px)`);
  }
  for (let i = 0; i < tl2.length; i++) {
    const point = tl2[i];
    if (point) poly.push(i === tl2.length - 1 ? `${fmt(point.x)}px 0.0px` : `${fmt(point.x)}px ${fmt(point.y)}px`);
  }
  return `polygon(${poly.join(', ')})`;
}

/* Measures its target once mounted (and on resize) and cuts an exact-10.1deg
   clip for the live height. Clip changes never affect layout (paint only),
   so the observer cannot loop; heights settling within 0.5px keep the
   reference fallback to avoid paint churn. */
function useDynamicSlantClip(R: number, refH: number, fallbackClip: string): { setRef: (el: HTMLElement | null) => void; clip: string } {
  const targetRef = useRef<HTMLElement | null>(null);
  const [h, setH] = useState(refH);
  useLayoutEffect(() => {
    const el = targetRef.current;
    if (!el) return;
    const measure = () => {
      const nh = el.getBoundingClientRect().height;
      setH(prev => (Math.abs(prev - nh) < 0.5 ? prev : nh));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const setRef = useCallback((el: HTMLElement | null) => {
    targetRef.current = el;
  }, []);
  const clip = useMemo(
    () => (Math.abs(h - refH) < 0.5 ? fallbackClip : buildSlantClip(h * SLANT_TAN, h, R)),
    [h, R, refH, fallbackClip],
  );
  return { setRef, clip };
}
/* Row stepping for slanted colinearity: every row box shifts left by
   10.3 x fluid-unit per index (10.3px ≈ 58px pitch x tan(10.1deg) at the
   1366x768 baseline, so the left paint edges land on one straight 10.1deg
   line parallel to the column slant). The outer content inset shrinks by the
   same maxShift (basePl x fluid unit minus maxShift) and the header takes
   marginLeft maxShift, so the TOP row stays aligned under the header while
   lower rows track the receding left edge — all boxes keep non-negative
   margins (never clipped by the scroll container's overflow-x-hidden).
   Stepping covers every shipped category (max 10 mod rows + key section)
   so bottom rows never clamp to one margin and break colinearity; scroll
   compensation (row stack glides right along the slant as it scrolls) keeps
   the alignment exact top/mid/bottom (see SlantedScrollList).
   Width budget (u = 1, all terms scale with rmU so it holds at any size):
   a row that is exactly under the header has right edge maxShift + rowW and
   must stay inside the scroller (colW - outerPl - padR - railMargin), which
   simplifies to rowW <= colW - basePl - padR - railMargin. Categories:
   320 <= 460 - 112 - 8 - 16 = 324. Presets use the VISUAL budget:
   visual interior; see presetRowBoxWidthPx below. */
/** Fixed mod-row height (px): icon/type do not scale with rmU, so neither does the pitch. */
export const MOD_ROW_H_PX = 60;
/** Row pitch (px): row height + the scroller's fixed 8px gap. */
export const MOD_ROW_PITCH_PX = MOD_ROW_H_PX + 8;
/** Horizontal step per row (px): pitch x tan(10.1deg), independent of rmU. */
const ROW_STEP_REF_PX = MOD_ROW_PITCH_PX * MOD_SLANT_TAN;
/** Equal visual gap (design px at u = 1) between row paint and both slanted shell edges. */
export const MOD_VISUAL_GAP_REF_PX = 16;
/** Row paint inset at mid-height (px, from ROW_CLIP: (12.3 + 4.8) / 2, rounded). */
export const MOD_ROW_PAINT_INSET_PX = 8.5;
const STEPPED_ROWS_CAP = 12;
const BASE_CONTENT_PL_REF = 112;
/** Tighter slant inset for the 3-slot Personal Presets column (less left padding). */
export const PRESET_BASE_PL_REF = 88;
/* Extra right shift for the Personal Presets header (design px at u = 1).
   At the 1366x768 baseline the shell's slanted left edge sits at
   MOD_COL_H_REF * tan(10.1deg) + MOD_T_OBT ~= 101.2px at the top of the
   40px header band (receding to ~96px at mid-band), so the bare 88px
   inset leaves the first glyphs on/outside the slant. +14px puts the
   text at 102px, clear of the edge at every point in the band. */
export const PRESET_HEADER_SHIFT_REF_PX = 14;
/* Hint text width (design px at u = 1): the horizontal distance between
   the shell's two parallel slanted sides is
   280 - MOD_COL_H_REF * tan(10.1deg) - MOD_T_OBT - MOD_T_ACU ~= 167px,
   so a hint wider than this can never fit inside the parallelogram. */
export const PRESET_HINT_W_REF = 116;
/** Content right breathing room beside rows (design px at u = 1). */
export const MOD_CONTENT_PR_REF = 8;
/** Rail zone the scroller reserves on the right (design px at u = 1). */
export const MOD_RAIL_MARGIN_REF = 16;
/** Mod row width (design px at u = 1; mirrors .mod-row-card max-width). */
export const MOD_ROW_W_REF = 320;
/** Preset slot width (design px at u = 1; mirrors .mod-row-preset max-width). */
export const PRESET_ROW_W_REF = 170;
/** Preset column shell width (design px at u = 1; mirrors .mod-col-preset). */
export const PRESET_COL_W_REF = 280;
/** Preset column shell width at lg (design px at u = 1). */
export const PRESET_COL_W_LG_REF = 290;
/** Filled preset row height (px; fixed type/padding, does not scale with rmU). */
export const PRESET_ROW_H_REF = 54;
/** Clearance between preset paint/text and the shell slant (design px at u = 1). */
export const PRESET_SLANT_MARGIN_REF = 8;
/** Painted slant inset of a preset row at mid-height (px, from ROW_CLIP). */
export const PRESET_ROW_SLANT_INSET_REF = 9;
/* Visual (not rectangular) preset fit. The shell is a parallelogram: at a
   given y its painted interval is [slantLeft(y), slantRight(y)], only
   interiorW wide, and that interval shifts left by tan(10.1deg) per px of
   height. A box that fits the shell's rectangular bounds can therefore
   still poke past the slanted sides. The helpers below anchor the header,
   rows and hint to the LIVE measured shell (colW x colH), so their text
   stays inside the painted parallelogram at any viewport size. */
export function presetColumnInteriorWidth(colW: number, colH: number, rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const w = Number.isFinite(colW) && colW > 0 ? colW : PRESET_COL_W_REF * u;
  const h = Number.isFinite(colH) && colH > 0 ? colH : MOD_COL_H_REF;
  return w - h * MOD_SLANT_TAN - (MOD_T_OBT + MOD_T_ACU) * u;
}
/** X of the shell's slanted left edge (relative to the shell) at height y. */
export function presetSlantLeftAt(colH: number, rmU: number, y: number): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const h = Number.isFinite(colH) && colH > 0 ? colH : MOD_COL_H_REF;
  return h * MOD_SLANT_TAN + MOD_T_OBT * u - y * MOD_SLANT_TAN;
}
/** X of the shell's slanted right edge (relative to the shell) at height y. */
export function presetSlantRightAt(colW: number, rmU: number, y: number): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const w = Number.isFinite(colW) && colW > 0 ? colW : PRESET_COL_W_REF * u;
  return w - MOD_T_ACU * u - y * MOD_SLANT_TAN;
}
/** Header text left: clears the slant at the middle of the 40px header band. */
export function presetHeaderTextLeftPx(colH: number, rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  return presetSlantLeftAt(colH, u, 20 * u) + 6 * u;
}
/** Top of preset row `index` (header + list top padding + stepped rows). */
export function presetRowTopPx(rmU: number, index: number): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const i = Math.max(0, Math.floor(index) || 0);
  return 40 * u + 12 + i * (PRESET_ROW_H_REF + 8);
}
/** Row box left: painted mid-height edge sits one margin inside the shell. */
export function presetRowLeftPx(colH: number, rmU: number, index: number): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  return presetSlantLeftAt(colH, u, presetRowTopPx(u, index) + PRESET_ROW_H_REF / 2)
    + PRESET_SLANT_MARGIN_REF * u - PRESET_ROW_SLANT_INSET_REF;
}
/** Row box width: never wider than the painted interior at mid-height. */
export function presetRowBoxWidthPx(colW: number, colH: number, rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const available = presetColumnInteriorWidth(colW, colH, u)
    - 2 * PRESET_SLANT_MARGIN_REF * u + 2 * PRESET_ROW_SLANT_INSET_REF;
  return Math.max(80 * u, available);
}
/** Top of the hint paragraph (below the three fixed slots). */
export function presetHintTopPx(rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  return 40 * u + 202;
}
/** Hint box left: clears the slant at the hint's top edge. */
export function presetHintLeftPx(colH: number, rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  return presetSlantLeftAt(colH, u, presetHintTopPx(u)) + PRESET_SLANT_MARGIN_REF * u;
}
/* Hint box width: a rectangle inside a parallelogram loses height*tan of
   usable width (its right edge must clear the slant at its BOTTOM while
   its left edge clears the slant at its TOP). 76px bounds the wrapped
   hint height at this width, so the box can never poke on either side. */
export function presetHintWidthPx(colW: number, colH: number, rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const available = presetColumnInteriorWidth(colW, colH, u)
    - 76 * MOD_SLANT_TAN - 2 * PRESET_SLANT_MARGIN_REF * u;
  return Math.max(60, Math.min(PRESET_HINT_W_REF * u, available));
}
/* Key-grid row pitch at u = 1: K buttons render 32px tall (py-1.5 + 12px
   mono line) with a 6px grid gap, so each pair-row advances 38px down the
   column. Stepping each pair left by pitch x tan(10.1deg) keeps the K
   buttons' left edges on the same 10.1deg slant line as the mod rows above
   (same convention as ROW_STEP_REF_PX: the step scales with rmU while the
   fixed-px pitch does not, so the shared angle is exact at the u = 1
   baseline and the grid stays consistent with the mod rows elsewhere). */
export const KEY_GRID_PITCH_REF_PX = 38;
export const KEY_ROW_STEP_REF_PX = KEY_GRID_PITCH_REF_PX * MOD_SLANT_TAN;
/** Deepest key-grid pair index (pairs are 1K/2K through 9K/10K). */
export const KEY_GRID_MAX_PAIR = 4;
/* How far the scroller's left clip edge is moved left (into the section's
   outerPl breathing room) for the key grid. The pairs keep their original
   positions on the mod rows' slant line, stepping left past the key
   section's left edge; without this bleed the scroller clips at its own
   left edge and cuts each pair's slanted left edge to a vertical line,
   worst (4 steps) on the 9K/10K pair. The bleed moves the transparent
   clip barrier, never the buttons. */
export function keyGridLeftBleedPx(rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  void u;
  return KEY_GRID_MAX_PAIR * KEY_ROW_STEP_REF_PX;
}
/** Paint inset at mid-height of a key button (px, from ROW_CLIP_SM: (7.8 + 3.6) / 2). */
export const KEY_PAINT_INSET_PX = 5.7;
/** Pair box width so the K buttons' PAINTED width matches a mod row's painted width. */
export function keyGridPairBoxWidthPx(rowBoxWidthPx: number): number {
  const w = Number.isFinite(rowBoxWidthPx) && rowBoxWidthPx > 0 ? rowBoxWidthPx : MOD_ROW_W_REF;
  return w - 2 * (MOD_ROW_PAINT_INSET_PX - KEY_PAINT_INSET_PX);
}

/** Distance (px) from the key section's top to the first pair's mid-height: mt-1 + pt-2 + label + pair half. */
export const KEY_PAIR0_MID_DROP_PX = 50;
/** Pair margin (px) inside the key section: steps down the slant, aligns K paint with mod-row paint. */
export function keyGridPairMarginPx(pair: number, rmU = 1): number {
  return keyGridPairLeftPx(pair, rmU) - keyGridLeftBleedPx(rmU)
    + (MOD_ROW_PAINT_INSET_PX - KEY_PAINT_INSET_PX)
    - (KEY_PAIR0_MID_DROP_PX - MOD_ROW_H_PX / 2) * MOD_SLANT_TAN;
}

/** Pair-row left edge (px) from the scroller's bled left clip edge. */
export function keyGridPairLeftPx(pair: number, rmU = 1): number {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const p = Math.max(0, Math.min(KEY_GRID_MAX_PAIR, Math.floor(pair) || 0));
  return keyGridLeftBleedPx(u) - p * KEY_ROW_STEP_REF_PX;
}
export function columnStepPlan(unitCount: number, rmU = 1, basePlRef = BASE_CONTENT_PL_REF): { outerPl: number; headerMl: number; offsetFor: (index: number) => number } {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const step = ROW_STEP_REF_PX;
  const basePl = basePlRef * u;
  const n = Math.max(1, Math.min(unitCount, STEPPED_ROWS_CAP));
  const maxShift = (n - 1) * step;
  const outerPl = Math.max(0, basePl - maxShift);
  const headerMl = basePl - outerPl;
  return {
    outerPl,
    headerMl,
    offsetFor: (index: number) => Math.max(0, maxShift - index * step),
  };
}

/**
 * Equal-visual-gap layout for a category column, from the LIVE shell size.
 * Row i's box left (shell-relative, before scroll glide) sits on the true
 * 10.1deg slant line: it steps left by pitch x tan per row (fixed px pitch,
 * never scaled by rmU), and its width fills the parallelogram interior
 * minus the same visual gap on both sides, so the painted left gap equals
 * the painted right gap at every row and — with the scroll glide
 * (scrollTop x tan) cancelling the slant's own shift — at every scroll
 * position. outerPl anchors the top row; deeper rows use negative offsets
 * and the scroller's left bleed keeps their slanted edges unclipped.
 */
export function modColumnRowLayout(colW: number, colH: number, rmU = 1, unitCount = 1): { gapPx: number; rowBoxWidthPx: number; outerPl: number; headerMl: number; headerLeftPx: number; bleedPx: number; stepPx: number; offsetFor: (index: number) => number } {
  const u = Number.isFinite(rmU) && rmU > 0 ? rmU : 1;
  const w = Number.isFinite(colW) && colW > 0 ? colW : 460 * u;
  const h = Number.isFinite(colH) && colH > 0 ? colH : MOD_COL_H_REF;
  const gapPx = MOD_VISUAL_GAP_REF_PX * u;
  const interior = presetColumnInteriorWidth(w, h, u);
  const paintW = Math.max(120 * u, interior - 2 * gapPx);
  const rowBoxWidthPx = paintW + 2 * MOD_ROW_PAINT_INSET_PX;
  const stepPx = ROW_STEP_REF_PX;
  const mid0 = 40 * u + 12 + MOD_ROW_H_PX / 2;
  const slantLeft0 = presetSlantLeftAt(h, u, mid0);
  const slantRight0 = presetSlantRightAt(w, u, mid0);
  const outerPl = (slantLeft0 + slantRight0 - rowBoxWidthPx) / 2;
  const headerLeftPx = presetSlantLeftAt(h, u, 20 * u) + gapPx;
  const n = Math.max(1, Math.floor(unitCount) || 1);
  return {
    gapPx,
    rowBoxWidthPx,
    outerPl,
    headerMl: headerLeftPx - outerPl,
    headerLeftPx,
    bleedPx: (n - 1) * stepPx,
    stepPx,
    offsetFor: (index: number) => -Math.max(0, Math.floor(index) || 0) * stepPx,
  };
}

/** Painted width of the custom slanted scrollbar strip (design px at u = 1). */
const SCROLLBAR_REF_W = 8;

/* Custom slanted scrollbar list: the native bar is hidden (see
   .lazer-column-scroll CSS) and replaced with a thin parallelogram rail +
   thumb sheared at the same 10.1deg as the column, floating in an overlay
   on the column's right side so it never consumes layout width. Track and
   thumb clip-paths are measured live (track run = trackH x tan(10.1deg)),
   so the bar stays exact at any column height. The thumb slides along the
   slanted line (right offset grows with depth); drag it, click the rail to
   jump (smooth), use the intercepted smooth wheel, or use keys/touch on the
   natively scrolling list. The rail always paints (design accent); the
   thumb only renders while scrollable.
   Scroll compensation: the row stack translates right by scrollTop x
   tan(10.1deg) — exactly the slant direction — so rows glide along the
   slanted line and keep their left-edge alignment at any scroll position
   instead of drifting off it. Wheel + rail jumps run through one rAF
   driver that sets scrollTop and paints the glide in the same frame, so
   motion is diagonal and smoothly eased instead of vertical-then-snap. */
const SlantedScrollList: React.FC<{ label: string; children: React.ReactNode; rmU?: number; leftBleedPx?: number }> = ({ label, children, rmU = 1, leftBleedPx = 0 }) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startY: number; startTop: number } | null>(null);
  /* Smooth wheel state: the wheel is intercepted (non-passive) and driven
     by an rAF loop so scrollTop + slant glide paint in the SAME frame.
     Native wheel paints the scroll on the compositor before the scroll
     event reaches JS, so compensating in the scroll handler always trails
     one frame (vertical jump, then horizontal correction). */
  const smoothTargetRef = useRef<number | null>(null);
  const smoothRafRef = useRef<number>(0);
  const smoothLastTRef = useRef<number>(0);
  /* Fluid-unit mirror so the scroll listener (subscribed once) always uses
     the live unit without re-subscribing on every resize. */
  const rmURef = useRef(rmU);
  const bleedRef = useRef(leftBleedPx);
  const [metrics, setMetrics] = useState({ trackH: 0, scrollH: 0, clientH: 0, scrollTop: 0, cap: 0 });

  const sync = useCallback(() => {
    const sc = scrollerRef.current;
    const tr = trackRef.current;
    const wrap = wrapRef.current;
    if (!sc || !tr || !wrap) return;
    /* Widest row footprint from LAYOUT boxes (offsetLeft/offsetWidth), which
       ignore the glide translateX paint transform — so the cap below is
       translate-invariant by construction and cannot feedback-loop. (The old
       getBoundingClientRect version had to back out the previous glide via a
       ref mirror; the mirror went stale mid-render and oscillated cap ->
       glide -> rects until React hit maximum update depth and blanked the
       page when Conversion scrolled to the bottom.)
       Crucially the cap only considers rows VISIBLE in the viewport right
       now. A global max would be set by the (scrolled-away) top row and bind
       the glide for the whole travel, so mid/bottom content would sit left
       of the slant line; visible rows have the most headroom exactly when
       the glide needs it, keeping the current-top row under the header at
       every scroll position. With exact glide each row's right edge lands at
       maxShift + rowW when it reaches the top, inside the scroller by the
       width-budget invariant above — so full compensation never clips. */
    const scRect = sc.getBoundingClientRect();
    let maxFoot = -1;
    const kids = wrap.children;
    for (let i = 0; i < kids.length; i++) {
      const kid = kids[i] as HTMLElement;
      if (kid.offsetWidth === 0 && kid.offsetHeight === 0) continue;
      // Rects are paint-space (glide-shifted): used ONLY for the visibility
      // test, never for the footprint, so the cap stays translate-invariant.
      const r = kid.getBoundingClientRect();
      if (r.bottom <= scRect.top + 1 || r.top >= scRect.bottom - 1) continue;
      maxFoot = Math.max(maxFoot, kid.offsetLeft + kid.offsetWidth);
    }
    if (maxFoot < 0) {
      for (let i = 0; i < kids.length; i++) {
        const kid = kids[i] as HTMLElement;
        if (kid.offsetWidth === 0 && kid.offsetHeight === 0) continue;
        maxFoot = Math.max(maxFoot, kid.offsetLeft + kid.offsetWidth);
      }
    }
    if (maxFoot < 0) maxFoot = 0;
    const next = {
      trackH: tr.clientHeight,
      scrollH: sc.scrollHeight,
      clientH: sc.clientHeight,
      scrollTop: sc.scrollTop,
      cap: Math.max(0, sc.clientWidth - (Number.isFinite(bleedRef.current) && bleedRef.current > 0 ? bleedRef.current : 0) - maxFoot),
    };
    /* Rigid tracking: paint the glide + thumb position SYNCHRONOUSLY in the
       scroll handler via refs. The state update below re-renders with the
       same values a frame later (convergence, no fight); without the direct
       write the native scroll paints first and the compensation trails a
       frame behind, so buttons visibly swim diagonally — the "deformation"
       during scrolling. Direct writes never feed back into measurement:
       footprints use layout boxes, which ignore paint transforms. */
    const u = Number.isFinite(rmURef.current) && rmURef.current > 0 ? rmURef.current : 1;
    const glideNow = Math.min(next.scrollTop * SLANT_TAN, next.cap);
    wrap.style.transform = `translateX(${glideNow.toFixed(2)}px)`;
    const thumbEl = thumbRef.current;
    if (thumbEl) {
      const tH = next.trackH;
      const tMinH = 28 * u;
      const tRange = next.scrollH - next.clientH;
      const scrollableNow = tRange > 1;
      if (scrollableNow && tH > 0) {
        const thH = Math.min(tH, Math.max(tMinH, (next.clientH / next.scrollH) * tH));
        const thMaxTop = Math.max(0, tH - thH);
        const thTop = thMaxTop > 0 ? Math.min(thMaxTop, Math.max(0, (next.scrollTop / tRange) * thMaxTop)) : 0;
        thumbEl.style.top = `${thTop.toFixed(1)}px`;
        thumbEl.style.right = `${(thTop * SLANT_TAN).toFixed(1)}px`;
      } else {
        thumbEl.style.top = '0px';
        thumbEl.style.right = '0px';
      }
    }
    setMetrics(prev => {
      const close = (a: number, b: number) => Math.abs(a - b) < 0.5;
      return close(prev.trackH, next.trackH) && close(prev.scrollH, next.scrollH) && close(prev.clientH, next.clientH) && close(prev.scrollTop, next.scrollTop) && close(prev.cap, next.cap)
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

  /* Drives scrollTop + slant glide together in one rAF frame so they paint
     atomically (diagonal motion). Every frame sets scrollTop then calls
     sync(), which paints the matching translateX + thumb position before
     the browser paints — no vertical-first frame. Frame-rate independent
     exponential smoothing (~150-200ms settle). */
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

  /* Mount + fluid-unit settle only. Deliberately NOT on every render: sync ->
     setMetrics -> render -> sync is the loop that blanked Conversion. Content
     changes (search filter, row count) arrive via the wrap ResizeObserver
     below; scrolling arrives via the scroll listener. */
  useLayoutEffect(() => {
    sync();
  }, [sync, rmU]);

  useEffect(() => {
    const sc = scrollerRef.current;
    const tr = trackRef.current;
    const wrap = wrapRef.current;
    if (!sc || !tr || !wrap) return;
    sync();
    const ro = new ResizeObserver(() => sync());
    ro.observe(sc);
    ro.observe(tr);
    ro.observe(wrap);
    sc.addEventListener('scroll', sync, { passive: true });
    /* Smooth slanted wheel: intercept vertical wheel (non-passive so we can
       preventDefault) and animate toward the accumulated target with the rAF
       loop above. Native wheel would paint scrollTop on the compositor
       before the scroll event fires, leaving the glide one frame behind
       (vertical jump, then horizontal correction). Preventing the native
       scroll and setting scrollTop + glide in the same frame keeps motion
       diagonal. Horizontal-dominant gestures and shift+wheel bubble to the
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
  /* Glide along the slant, capped by the VISIBLE rows' headroom so nothing
     paints past the scroller wall; because the cap tracks the viewport (not
     the scrolled-away top row) the current-top row lands back under the
     header at top, mid and bottom scroll alike. Rendered from state for
     convergence; the live value is written synchronously in sync(). */
  const glide = Math.min(metrics.scrollTop * SLANT_TAN, metrics.cap);
  rmURef.current = rmU;
  bleedRef.current = leftBleedPx;
  const bleedPx = Number.isFinite(leftBleedPx) && leftBleedPx > 0 ? leftBleedPx : 0;
  const trackH = metrics.trackH;
  const scrollbarW = SCROLLBAR_REF_W * (Number.isFinite(rmU) && rmU > 0 ? rmU : 1);
  const thumbMinH = 28 * (Number.isFinite(rmU) && rmU > 0 ? rmU : 1);
  const thumbH = !scrollable
    ? trackH
    : Math.min(trackH, Math.max(thumbMinH, (metrics.clientH / metrics.scrollH) * trackH));
  const maxTop = Math.max(0, trackH - thumbH);
  const range = metrics.scrollH - metrics.clientH;
  const thumbTop = scrollable && range > 0 && maxTop > 0
    ? Math.min(maxTop, Math.max(0, (metrics.scrollTop / range) * maxTop))
    : 0;
  const trackRun = trackH * SLANT_TAN;
  const thumbRun = thumbH * SLANT_TAN;

  const scrollToRatio = (ratio: number) => {
    const sc = scrollerRef.current;
    if (!sc) return;
    // Route rail jumps through the same smooth rAF driver so scrollTop +
    // glide stay atomic (no vertical-first frame).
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
    // Paint the matching glide in the SAME frame as the drag's scrollTop
    // so thumb drags also move diagonally instead of vertical-then-snap.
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
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-3 flex flex-col gap-2 lazer-column-scroll outline-none focus-visible:ring-1 focus-visible:ring-white/30 rounded"
        style={{ marginRight: 'calc(16px * var(--rm-u, 1))', marginLeft: -bleedPx, paddingLeft: bleedPx, scrollBehavior: 'auto' }}
      >
        <div
          ref={wrapRef}
          className="relative flex min-h-0 flex-col gap-2"
          style={{ transform: `translateX(${glide.toFixed(2)}px)`, willChange: 'transform' }}
        >
          {children}
        </div>
      </div>
      <div ref={trackRef} aria-hidden className="absolute top-[12px] bottom-[12px] w-[150px] pointer-events-none" style={{ right: 'calc(16px * var(--rm-u, 1))' }}>
        {trackH > 0 && (
          <div
            className="absolute inset-0 pointer-events-auto cursor-pointer"
            onPointerDown={onTrackPointerDown}
            style={{
              clipPath: `polygon(calc(100% - ${scrollbarW}px) 0px, 100% 0px, calc(100% - ${trackRun.toFixed(1)}px) 100%, calc(100% - ${(trackRun + scrollbarW).toFixed(1)}px) 100%)`,
              backgroundColor: 'rgba(255,255,255,0.14)',
            }}
          />
        )}
        {scrollable && thumbH > 0 && (
          <div
            ref={thumbRef}
            className="absolute pointer-events-auto cursor-grab active:cursor-grabbing hover:brightness-150"
            onPointerDown={onThumbPointerDown}
            onPointerMove={onThumbPointerMove}
            onPointerUp={onThumbPointerUp}
            onPointerCancel={onThumbPointerUp}
            style={{
              top: thumbTop,
              height: thumbH,
              right: thumbTop * SLANT_TAN,
              width: scrollbarW + thumbRun,
              clipPath: `polygon(${thumbRun.toFixed(1)}px 0px, 100% 0px, calc(100% - ${thumbRun.toFixed(1)}px) 100%, 0px 100%)`,
              backgroundColor: 'rgba(255,255,255,0.55)',
            }}
          />
        )}
      </div>
    </div>
  );
};
/* Key-conversion grid button: same 10.1deg shear, proportionally sized
   (S = 5.3px on H = 30px, R3, T 2.5/3.6px) so the small buttons lean with
   the full-size rows instead of cutting a steeper angle. Monotonic
   travel verified. */
const ROW_CLIP_SM =
  'polygon(7.8px 0.0px, calc(100% - 3.6px) 0.0px, calc(100% - 2.6px) 0.2px, calc(100% - 1.6px) 0.7px, calc(100% - 1.0px) 1.5px, calc(100% - 0.6px) 2.5px, calc(100% - 0.6px) 3.5px, calc(100% - 4.9px) calc(100% - 2.5px), calc(100% - 5.1px) calc(100% - 1.7px), calc(100% - 5.6px) calc(100% - 1.0px), calc(100% - 6.2px) calc(100% - 0.5px), calc(100% - 7.0px) calc(100% - 0.1px), calc(100% - 7.8px) 100%, 3.6px 100%, 2.6px calc(100% - 0.2px), 1.6px calc(100% - 0.7px), 1.0px calc(100% - 1.5px), 0.6px calc(100% - 2.5px), 0.6px calc(100% - 3.5px), 4.9px 2.5px, 5.1px 1.7px, 5.6px 1.0px, 6.2px 0.5px, 7.0px 0.1px, 7.8px 0.0px)';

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
  const [colW, setColW] = useState(PRESET_COL_W_REF);
  /* Preset text geometry is computed after colH is declared below. */
  /* No shared preset clip: each slot button measures its own height (see
     EmptyPresetSlotButton / FilledPresetSlotButton above). */
  const colRO = useRef<ResizeObserver | null>(null);
  const [colH, setColH] = useState(MOD_COL_H_REF);
  const catRO = useRef<ResizeObserver | null>(null);
  const [catW, setCatW] = useState(0);
  const [catH, setCatH] = useState(0);
  /* Measured via ref callback (not a mount effect): the callback provably
     fires when the section commits, while a parent layout effect can observe
     an empty tree on this mount path (AnimatePresence enter + StrictMode).
     Re-observes on every attach; disconnects on detach/unmount. */
  const measureSectionRef = useCallback((el: HTMLElement | null) => {
    colRO.current?.disconnect();
    colRO.current = null;
    if (!el) return;
    const measure = () => {
      const nh = el.getBoundingClientRect().height;
      setColH(prev => (Math.abs(prev - nh) < 0.5 ? prev : nh));
      setColW(prev => (Math.abs(prev - el.getBoundingClientRect().width) < 0.5 ? prev : el.getBoundingClientRect().width));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    colRO.current = ro;
  }, []);
  /* Category shells share one size; any attached section reports it. */
  const measureCategoryRef = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setCatH(prev => (Math.abs(prev - r.height) < 0.5 ? prev : r.height));
      setCatW(prev => (Math.abs(prev - r.width) < 0.5 ? prev : r.width));
    };
    measure();
    catRO.current?.disconnect();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    catRO.current = ro;
  }, []);
  const columnClip = useMemo(
    () => (Math.abs(colH - 630) < 0.5 ? COLUMN_CLIP : buildSlantClip(colH * SLANT_TAN, colH, MOD_COLUMN_R * rmU)),
    [colH, rmU],
  );
  /* Rectangular box overlap between adjacent shells. Negative = overlap.
     Derived live from the measured column height so the SLANTED-perpendicular
     daylight stays MOD_GAP_REF_PERP_PX * rmU: at the 1366x768 baseline
     (colH = 521, rmU = 1) this is exactly -70px; at 1600x900 it deepens to
     ≈-90px instead of holding -70px and letting the daylight balloon. */
  const colOverlapPx = useMemo(() => modColumnRectGap(colH, rmU), [colH, rmU]);
  /* Preset text anchored to the LIVE measured parallelogram (colW x colH),
     not the shell's rectangular box: header, slot rows and hint each clear
     the slanted edge at their own height. */
  const presetHeaderLeftPx = presetHeaderTextLeftPx(colH, rmU);
  const presetRowBoxWPx = presetRowBoxWidthPx(colW, colH, rmU);
  const presetHintLeftPxVal = presetHintLeftPx(colH, rmU);
  const presetHintWPx = presetHintWidthPx(colW, colH, rmU);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="mod-select-lazer"
          data-colh={colH}
          data-rmu={rmU.toFixed(4)}
          data-coloverlap={colOverlapPx.toFixed(1)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="fixed inset-0 z-[100] flex flex-col bg-black/30 font-sans text-slate-100"
          style={{ willChange: 'opacity' }}
        >
          {/* Beatmap-listing side dims at bg-black/30 with no blur; match that
              dim here and keep a light 2px blur so row text stays readable
              over the song select behind. Click outside panels closes. */}
          <button
            type="button"
            aria-label="Close mod select"
            onClick={onClose}
            className="absolute inset-0 cursor-default backdrop-blur-[2px]"
          />
          <div className="relative flex-1 min-h-0 flex flex-col">
            {/* Top info banner */}
            <div className="flex-none mx-2 sm:mx-6 lg:mx-10 mt-2 rounded-xl bg-[#2f442f]/95 border border-white/10 shadow-[0_10px_36px_rgba(0,0,0,0.55)] px-5 py-3 flex items-start gap-4">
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
                className="h-8 w-8 shrink-0 rounded-lg hover:bg-white/10 text-white/80 hover:text-white transition flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Search + Customise toolbar */}
            <div className="flex-none mx-2 sm:mx-6 lg:mx-10 mt-3 flex items-center gap-3">
              <div className="flex items-center bg-[#2b3b2b]/95 border border-white/10 rounded-xl overflow-hidden w-[280px] max-w-[46vw] focus-within:border-white/25 transition">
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
                  className={`flex items-center gap-2 rounded-xl px-5 py-2.5 text-[13px] font-bold transition cursor-pointer border ${
                    customiseOpen
                      ? 'bg-[#7ee65a] text-[#10210f] border-[#7ee65a]'
                      : 'bg-[#2b3b2b]/95 text-white/75 border-white/10 hover:text-white'
                  }`}
                >
                  <span>Customise</span>
                  {customiseOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {customiseOpen && (
                  <div className="absolute right-0 top-[calc(100%+8px)] w-[320px] max-w-[80vw] rounded-xl overflow-hidden border border-white/10 shadow-2xl z-40">
                    <div className="bg-[#7ee65a] text-[#10210f] px-4 py-2 text-[13px] font-bold flex items-center justify-between">
                      <span>Customise</span>
                      <ChevronUp className="w-4 h-4" />
                    </div>
                    <div className="bg-[#232f23]/95 backdrop-blur px-4 py-4 flex flex-col gap-4">
                      {selectedMods.includes('DA') && onUpdateDifficultyAdjust ? (
                        <>
                          <div>
                            <div className="flex items-center justify-between text-[12px]">
                              <span className="font-bold text-white">Difficulty Adjust</span>
                              <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-white/80">DA</span>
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
                              <span key={id} className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-white/10 text-white/85 border border-white/10">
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

            {/* Columns: sheared lazer panels with independent vertical scroll per column.
                The slanted background is a clipped paint-only layer (pointer-events-none).
                Row content lives in an unclipped overlay inset by ~30px so the
                per-column scrollbar is never cut by the slant. The row itself is
                h-full (not min-h-full) so tall columns scroll instead of growing
                and getting clipped by the outer overflow-y-hidden. */}
            <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden lazer-columns-scroll">
              {/* Columns overlap so the SLANTED-perpendicular daylight stays constant
                  (MOD_GAP_REF_PERP_PX * rmU): the rectangular box offset is derived
                  live from the measured column height (colOverlapPx, negative =
                  overlap). At the 1366x768 baseline this is exactly -70px. */}
              <div className="flex gap-0 px-2 sm:px-6 lg:px-10 py-4 items-stretch h-full w-max min-w-full">
                {/* Personal Presets column: fixed 3-slot mod configs, never
                    vertically scrollable. Each slot stores one mod combo
                    locally (same PRESETS_KEY, first 3 legacy entries
                    migrate into slots 1-3). Empty slot + saves the current
                    selection; filled slot click applies it, Save overwrites
                    it with the current selection, X clears it. */}
                <section aria-label="Personal Presets" ref={measureSectionRef} className="relative mod-col-preset shrink-0 h-full min-h-0 flex flex-col z-10">
                  <div
                    aria-hidden
                    className="absolute inset-0 overflow-hidden pointer-events-none"
                    style={{ clipPath: columnClip, backgroundColor: '#2c3a2d' }}
                  >
                    <div className="w-full" style={{ backgroundColor: PRESET_COLUMN_COLOR, height: 40 * rmU }} />
                  </div>
                  <div className="relative flex-1 min-h-0 h-full flex flex-col" style={{ paddingLeft: 0, paddingRight: 0 }}>
                    <header className="flex-none flex items-center text-[13px] font-bold truncate" style={{ color: '#141a10', marginLeft: presetHeaderLeftPx, height: 40 * rmU }}>
                      Personal Presets
                    </header>
                    <div role="group" aria-label="Personal presets list" className="flex-none flex flex-col gap-2 py-3 outline-none">
                      {presetSlots.map((slot, idx) => (
                        <div key={`preset-slot-${idx}`} className="group/preset relative mod-row-preset" style={{ marginLeft: presetRowLeftPx(colH, rmU, idx), width: presetRowBoxWPx, maxWidth: presetRowBoxWPx }}>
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
                                  className="h-6 w-6 rounded-md grid place-items-center bg-black/40 hover:bg-white/20 text-white/70 hover:text-white transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleClearPresetSlot(idx)}
                                  title={`Delete ${slot.name}`}
                                  aria-label={`Delete ${slot.name}`}
                                  className="h-6 w-6 rounded-md grid place-items-center bg-black/40 hover:bg-rose-500/70 text-white/70 hover:text-white transition cursor-pointer"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </span>
                            </>
                          )}
                        </div>
                      ))}
                      <p className="text-[11px] text-white/40 leading-snug text-center mt-1" style={{ marginLeft: presetHintLeftPxVal, width: presetHintWPx }}>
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
                  const step = modColumnRowLayout(catW > 0 ? catW : (typeof window !== 'undefined' && window.innerWidth >= 1024 ? 480 : 460) * rmU, catH > 0 ? catH : colH, rmU, catMods.length + (showKeySection ? 1 : 0));
                  return (
                    <section key={cat.id} ref={measureCategoryRef} aria-label={cat.name} className="relative mod-col-cat shrink-0 h-full min-h-0 flex flex-col" style={{ marginLeft: colOverlapPx }}>
                      <div
                        aria-hidden
                        className="absolute inset-0 overflow-hidden pointer-events-none"
                        style={{ clipPath: columnClip, backgroundColor: '#2c3a2d' }}
                      >
                        <div className="w-full" style={{ backgroundColor: cat.color, height: 40 * rmU }} />
                      </div>
                      <div className="relative flex-1 min-h-0 h-full flex flex-col" style={{ paddingLeft: step.outerPl, paddingRight: MOD_CONTENT_PR_REF * rmU }}>
                        <header className="flex-none flex items-center text-[13px] font-bold truncate" style={{ color: '#141a10', marginLeft: step.headerMl, height: 40 * rmU }}>
                          {cat.name}
                        </header>
                        <SlantedScrollList label={`${cat.name} mods list`} rmU={rmU} leftBleedPx={step.bleedPx + (showKeySection ? keyGridLeftBleedPx(rmU) : 0)}>
                          {catMods.map((mod, modIdx) => (
                            <LazerModCard
                              key={mod.id}
                              mod={mod}
                              categoryColor={cat.color}
                              isActive={selectedMods.includes(mod.id)}
                              conflictingMods={getConflictingMods(mod.id, selectedMods)}
                              onClick={() => handleToggleMod(mod)}
                              offsetPx={step.offsetFor(modIdx)} widthPx={step.rowBoxWidthPx}
                            />
                          ))}

                          {cat.id === 'conversion' && showKeySection && (
                            /* Same width budget as a mod row (MOD_ROW_W_REF): the block's
                               left edge steps with the slant line like every other unit,
                               and at full scroll-glide its right edge lands at
                               maxShift + rowW — inside the scroller, so the 1K-10K
                               grid is never clipped and never juts past the rows.
                               Each K pair-row steps left by KEY_ROW_STEP further, so
                               the K buttons' own left edges continue down the same
                               10.1deg slant instead of forming a vertical stack. The
                               deepest pair shifts 4 steps (27.2px at u = 1) past
                               the section edge into the scroller's left bleed. */
                            <div className="mt-1 pt-2 border-t border-white/10" style={{ marginLeft: step.offsetFor(catMods.length), width: step.rowBoxWidthPx, maxWidth: step.rowBoxWidthPx }}>
                              <p className="text-[10px] uppercase tracking-wider text-white/45 font-bold mb-1.5 px-0.5">
                                Key Conversion
                              </p>
                              <div className="flex flex-col" style={{ gap: 6 }}>
                                {[0, 1, 2, 3, 4].map(pair => (
                                  <div key={`Kpair${pair}`} className="grid grid-cols-2" style={{ gap: 6, width: keyGridPairBoxWidthPx(step.rowBoxWidthPx), maxWidth: keyGridPairBoxWidthPx(step.rowBoxWidthPx), marginLeft: keyGridPairMarginPx(pair, rmU) }}>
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
                        </SlantedScrollList>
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
                  className={`-skew-x-[12deg] rounded-lg px-5 py-2 text-[12px] font-bold ${
                    isUnranked ? 'bg-[#e9d44a] text-[#141a10]' : 'bg-[#2c332c] text-white/80 border border-white/10'
                  }`}
                >
                  <span className="skew-x-[12deg] block">{isUnranked ? 'Unranked' : 'Ranked'}</span>
                </span>
                <span className="text-[13px] font-mono font-bold text-white whitespace-nowrap">{currentMultiplier.toFixed(2)}x</span>
              </div>

              {/* Compact multiplier for small screens */}
              <div className="flex md:hidden items-center gap-2">
                <span
                  className={`rounded-lg px-3 py-1.5 text-[11px] font-bold ${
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
            /* Per-column scroll: native bar hidden (replaced by the slanted
               custom rail in SlantedScrollList); the list still scrolls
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
