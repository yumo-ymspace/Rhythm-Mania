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

import { Sliders, X } from 'lucide-react';
import type { GameSettings } from '../../../types';
import { PLAYFIELD_WIDTH_MAX, PLAYFIELD_WIDTH_MIN, SCROLL_SPEED_MAX, SCROLL_SPEED_MIN, SCROLL_SPEED_STEP } from '../../../utils/settings/defaultSettings';
import { computeScrollTravelTimeMs } from '../playfield/frame/playfieldLayout';
import { usesArgonAutoWidth, usesOskAutoWidth } from '../playfield/skins/playfieldWidth';

export function InPlaySettingsModal({ settings, updateSettings, isReplayMode, isPrePlay, lockedScrollSpeed, onClose }: { settings: GameSettings; updateSettings?: ((s: Partial<GameSettings>) => void) | undefined; isReplayMode: boolean; isPrePlay: boolean; lockedScrollSpeed: number; onClose: () => void; }) {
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
            <Sliders className="h-4 w-4 text-cyan-400" />
            <span className="font-sans font-bold text-slate-200 uppercase tracking-wider text-xs">CALIBRATION ROOM</span>
          </div>
          <button 
            onClick={() => onClose()}
            className="p-1 text-slate-400 hover:text-white hover:bg-white/5 rounded-xs transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 font-sans text-xs text-left">
          {/* Scroll speed */}
          {!isReplayMode && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-slate-400">
                <span>Scroll Speed</span>
                <span className="font-mono text-cyan-400 font-extrabold">
                  {settings.scrollSpeed}x (~{computeScrollTravelTimeMs(settings.scrollSpeed)}ms)
                </span>
              </div>
              <input 
                type="range" min={SCROLL_SPEED_MIN} max={SCROLL_SPEED_MAX} step={SCROLL_SPEED_STEP}
                value={(!isPrePlay && settings.lockScrollSpeedDuringPlay !== false) ? lockedScrollSpeed : settings.scrollSpeed} 
                disabled={!isPrePlay && settings.lockScrollSpeedDuringPlay !== false}
                onChange={(e) => {
                  if (!isPrePlay && settings.lockScrollSpeedDuringPlay !== false) return;
                  updateSettings?.({ scrollSpeed: Number(e.target.value) });
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className={`w-full accent-cyan-400 h-1 bg-slate-800 rounded-xs ${(!isPrePlay && settings.lockScrollSpeedDuringPlay !== false) ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
              />
              {!isPrePlay && settings.lockScrollSpeedDuringPlay !== false && (
                <p className="text-[10px] text-amber-400/80 font-mono uppercase tracking-wider">Locked mid-map</p>
              )}
            </div>
          )}

          {/* Audio latency offset */}
          {!isReplayMode && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-slate-400 font-sans">
                <span>Audio Offset / Latency</span>
                <span className="font-mono text-cyan-400 font-extrabold">
                  {settings.audioOffsetMs > 0 ? `+${settings.audioOffsetMs}` : settings.audioOffsetMs}ms
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button 
                  onClick={() => updateSettings?.({ audioOffsetMs: Math.max(-500, settings.audioOffsetMs - 5) })}
                  className="px-2 py-0.5 bg-slate-900 hover:bg-slate-850 text-slate-300 border border-white/5 hover:border-white/10 rounded-xs font-mono text-[10px] font-bold cursor-pointer"
                >
                  -5
                </button>
                <input 
                  type="range" min="-300" max="300" step="5"
                  value={settings.audioOffsetMs} 
                  onChange={(e) => updateSettings?.({ audioOffsetMs: Number(e.target.value) })}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  onTouchMove={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="flex-1 accent-cyan-400 h-1 bg-slate-800 rounded-xs cursor-pointer"
                />
                <button 
                  onClick={() => updateSettings?.({ audioOffsetMs: Math.min(500, settings.audioOffsetMs + 5) })}
                  className="px-2 py-0.5 bg-slate-900 hover:bg-slate-850 text-slate-300 border border-white/5 hover:border-white/10 rounded-xs font-mono text-[10px] font-bold cursor-pointer"
                >
                  +5
                </button>
              </div>
            </div>
          )}

          {/* Lane Background Dim */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-slate-400">
              <span>Gameplay Background Dim</span>
              <span className="font-mono text-cyan-400 font-extrabold">{Math.round((settings.gameplayBackgroundDim ?? 0.60) * 100)}%</span>
            </div>
            <input 
              type="range" min="0" max="1" step="0.05"
              value={settings.gameplayBackgroundDim ?? 0.60} 
              onChange={(e) => updateSettings?.({ gameplayBackgroundDim: Number(e.target.value) })}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-full accent-cyan-400 h-1 bg-slate-800 rounded-xs cursor-pointer"
            />
          </div>

          {/* Music Volume */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-slate-400">
              <span>Music Volume</span>
              <span className="font-mono text-cyan-400 font-extrabold">{Math.round((settings.musicVolume ?? 0.75) * 100)}%</span>
            </div>
            <input 
              type="range" min="0" max="1" step="0.05"
              value={settings.musicVolume} 
              onChange={(e) => updateSettings?.({ musicVolume: Number(e.target.value) })}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-full accent-cyan-400 h-1 bg-slate-800 rounded-xs cursor-pointer"
            />
          </div>

          {/* Hitsound Volume */}
          <div className="space-y-1.5">
            <div className="flex justify-between text-slate-400">
              <span>Hitsound Volume</span>
              <span className="font-mono text-cyan-400 font-extrabold">{Math.round((settings.hitsoundVolume ?? 0.60) * 100)}%</span>
            </div>
            <input 
              type="range" min="0" max="1" step="0.05"
              value={settings.hitsoundVolume} 
              onChange={(e) => updateSettings?.({ hitsoundVolume: Number(e.target.value) })}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
              onTouchMove={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="w-full accent-cyan-400 h-1 bg-slate-800 rounded-xs cursor-pointer"
            />
          </div>

          {/* Playfield Width (manual sizing; hidden for Argon/Triangles, which auto-size per key count) */}
          {!isReplayMode && !usesArgonAutoWidth(settings) && !usesOskAutoWidth(settings) && (
            <div className="space-y-1.5">
              {(() => {
                const widthMin = PLAYFIELD_WIDTH_MIN;
                const widthMax = PLAYFIELD_WIDTH_MAX;
                const width = Math.max(widthMin, Math.min(widthMax, settings.playfieldWidthPercent ?? 15));
                return (
                  <>
              <div className="flex justify-between text-slate-400">
                <span>Lane Playfield Width</span>
                <span className="font-mono text-cyan-400 font-extrabold">{width}%</span>
              </div>
              <input 
                type="range" min={widthMin} max={widthMax} step="1"
                value={width}
                onChange={(e) => updateSettings?.({ playfieldWidthPercent: Number(e.target.value) })}
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                onTouchMove={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                className="w-full accent-cyan-400 h-1 bg-slate-800 rounded-xs cursor-pointer"
              />
                  </>
                );
              })()}
            </div>
          )}

          {/* Upsurface note mode */}
          {!isReplayMode && (
            <div className="pt-2 flex justify-between items-center border-t border-white/5">
              <span className="text-slate-400">Scroll Direction</span>
              <button
                onClick={() => {
                  updateSettings?.({ scrollUpwards: !settings.scrollUpwards });
                }}
                className={`px-3 py-1 text-[10px] font-bold font-mono tracking-wider rounded-xs uppercase border transition cursor-pointer ${
                  settings.scrollUpwards
                      ? 'bg-cyan-500 text-slate-950 border-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.3)]'
                      : 'bg-slate-900 text-slate-400 border-white/5 hover:text-white animate-pulse'
                }`}
              >
                {settings.scrollUpwards ? 'Upward Scroll' : 'Downward Scroll'}
              </button>
            </div>
          )}
        </div>

        <button
          onClick={() => onClose()}
          className="w-full py-2.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black uppercase tracking-wider text-[10px] rounded-xs transition cursor-pointer"
        >
          Confirm calibrators
        </button>
      </div>
    </div>
  );
}
