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

import { Info, X } from 'lucide-react';
import type { Beatmap } from '../../types';

export function BeatmapInfoModal({ beatmap, onClose }: { beatmap: Beatmap; onClose: () => void; }) {
  return (
    <div 
      className="fixed inset-0 z-55 flex items-center justify-center bg-black/80 p-4 animate-fade-in"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div 
        className="bg-[#0f0f1c] border border-white/10 rounded-xs p-6 shadow-2xl max-w-sm w-full space-y-5 animate-scale-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center border-b border-white/5 pb-3">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-cyan-400" />
            <span className="font-sans font-bold text-slate-200 uppercase tracking-wider text-xs">BEATMAP METRICS</span>
          </div>
          <button 
            onClick={() => onClose()}
            className="p-1 text-slate-400 hover:text-white hover:bg-white/5 rounded-xs transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5 font-sans text-xs text-left">
          <div className="flex justify-between items-center bg-[#050510] border border-white/5 px-3 py-1.5 rounded-xs">
            <span className="text-slate-400">Song Title</span>
            <span className="text-slate-100 font-bold max-w-[170px] truncate" title={beatmap.title}>
              {beatmap.title}
            </span>
          </div>

          <div className="flex justify-between items-center bg-[#050510] border border-white/5 px-3 py-1.5 rounded-xs">
            <span className="text-slate-400">Artist Name</span>
            <span className="text-slate-100 font-bold max-w-[170px] truncate" title={beatmap.artist}>
              {beatmap.artist}
            </span>
          </div>

          <div className="flex justify-between items-center bg-[#050510] border border-white/5 px-3 py-1.5 rounded-xs font-mono">
            <span className="text-slate-400 font-sans">BPM Clock Rate</span>
            <span className="text-cyan-400 font-black">{beatmap.bpm} BPM</span>
          </div>

          <div className="flex justify-between items-center bg-[#050510] border border-white/5 px-3 py-1.5 rounded-xs font-mono">
            <span className="text-slate-400 font-sans">Song Length</span>
            <span className="text-slate-100 font-bold">
              {Math.floor(beatmap.duration / 60)}m {Math.floor(beatmap.duration % 60)}s
            </span>
          </div>

          <div className="flex justify-between items-center bg-[#050510] border border-white/5 px-3 py-1.5 rounded-xs font-mono">
            <span className="text-slate-400 font-sans">Creator</span>
            <span className="text-slate-200 font-bold">{beatmap.creator}</span>
          </div>

          <div className="flex justify-between items-center bg-[#050510] border border-white/5 px-3 py-1.5 rounded-xs font-mono">
            <span className="text-slate-400 font-sans">HP Drain Intensity</span>
            <span className="text-right flex items-center gap-1.5">
              <span className="text-amber-400 font-black">{beatmap.healthDrainRate}/10</span>
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
            </span>
          </div>

          <div className="flex justify-between items-center bg-[#050510] border border-white/5 px-3 py-1.5 rounded-xs font-mono">
            <span className="text-slate-400 font-sans">Overall Accuracy Window</span>
            <span className="text-right flex items-center gap-1.5">
              <span className="text-cyan-400 font-black">{beatmap.overallDifficulty}/10</span>
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
            </span>
          </div>
        </div>

        <button
          onClick={() => onClose()}
          className="w-full py-2.5 bg-slate-900 border border-white/5 text-slate-300 hover:text-white font-bold uppercase tracking-wider text-[10px] rounded-xs transition cursor-pointer"
        >
          Dismiss metrics
        </button>
      </div>
    </div>
  );
}
