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

import { useMemo } from 'react';
import type { ScoreProgressionSample } from '../../../types';
import { buildProgressionGraphModel, type ProgressionGraphPoint } from '../../../utils/scoring/scoreProgression';

interface ScoreProgressionGraphProps {
  samples?: ScoreProgressionSample[] | null | undefined;
}

const W = 600;
const H = 130;
const PLOT_TOP = 10;
const PLOT_BOTTOM = 104;

function toPolyline(points: ProgressionGraphPoint[]): string {
  return points
    .map((p) => `${(p.x * W).toFixed(1)},${(PLOT_BOTTOM - p.y * (PLOT_BOTTOM - PLOT_TOP)).toFixed(1)}`)
    .join(' ');
}

export default function ScoreProgressionGraph({ samples }: ScoreProgressionGraphProps) {
  const model = useMemo(() => buildProgressionGraphModel(samples), [samples]);
  if (!model) return null;

  const fmtDuration = (ms: number) => {
    const totalSec = Math.floor(ms / 1000);
    return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}`;
  };

  return (
    <div className="w-full">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px] font-mono uppercase tracking-wider">
        <span className="text-slate-400">
          <span className="mr-1 inline-block h-[3px] w-4 align-middle" style={{ backgroundColor: '#ffffff' }} />
          Score <span className="font-bold text-white">{model.maxScore.toLocaleString()}</span>
        </span>
        <span className="text-slate-400">
          <span className="mr-1 inline-block h-[3px] w-4 align-middle" style={{ backgroundColor: '#22d3ee' }} />
          Combo <span className="font-bold text-cyan-300">{model.maxCombo.toLocaleString()}x</span>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full select-none" preserveAspectRatio="none" aria-hidden="true">
        <line x1={0} y1={PLOT_BOTTOM} x2={W} y2={PLOT_BOTTOM} stroke="#e2e8f0" strokeWidth="1" opacity="0.35" />
        <polyline points={toPolyline(model.comboPoints)} fill="none" stroke="#22d3ee" strokeWidth="1.5" opacity="0.85" />
        <polyline points={toPolyline(model.scorePoints)} fill="none" stroke="#ffffff" strokeWidth="2" />
        <text x={2} y={H - 6} fill="#64748b" fontSize="10" fontFamily="monospace">0:00</text>
        <text x={W - 2} y={H - 6} fill="#64748b" fontSize="10" fontFamily="monospace" textAnchor="end">{fmtDuration(model.durationMs)}</text>
      </svg>
    </div>
  );
}
