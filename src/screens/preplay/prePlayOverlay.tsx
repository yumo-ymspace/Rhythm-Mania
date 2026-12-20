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

import { Home, Info, Maximize, Play, Settings } from 'lucide-react';
import type { Beatmap, GameSettings } from '../../types';
import { sanitizeCssUrl } from '../../utils/ui-support/securityLimits';
import { BeatmapInfoModal } from './beatmapInfoModal';
import { InPlaySettingsModal } from '../../gameplay/mania/overlays/inPlaySettingsModal';

interface PrePlayOverlayProps {
  beatmap: Beatmap;
  settings: GameSettings;
  updateSettings?: ((s: Partial<GameSettings>) => void) | undefined;
  bgUrl: string;
  isReplayMode: boolean;
  isAudioLoaded: boolean;
  loadingAudioProgress: number;
  lockedScrollSpeed: number;
  showSettingsModal: boolean;
  showInfoModal: boolean;
  onBack: () => void;
  onToggleFocus: () => void | Promise<void>;
  onStart: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onOpenInfo: () => void;
  onCloseInfo: () => void;
}

export function PrePlayOverlay({
  beatmap,
  settings,
  updateSettings,
  bgUrl,
  isReplayMode,
  isAudioLoaded,
  loadingAudioProgress,
  lockedScrollSpeed,
  showSettingsModal,
  showInfoModal,
  onBack,
  onToggleFocus,
  onStart,
  onOpenSettings,
  onCloseSettings,
  onOpenInfo,
  onCloseInfo,
}: PrePlayOverlayProps) {
  return (
    <div 
      className="absolute inset-0 z-50 bg-[#050508] flex flex-col justify-between p-6 select-none animate-fade-in"
      style={{ borderRadius: '0px' }}
      onClick={(e) => {
        e.stopPropagation();
        // Removed handleStartGameplay() so they must click the button
      }}
    >
      {/* Dynamic background image layer */}
      {bgUrl && (
        <div 
          className="absolute inset-0 bg-cover bg-center pointer-events-none"
          style={{
            backgroundImage: `url("${sanitizeCssUrl(bgUrl)}")`,
            zIndex: 0
          }}
        />
      )}
      {/* Dynamic real-time background dim layer */}
      <div 
        className="absolute inset-0 bg-black pointer-events-none transition-opacity duration-150"
        style={{ 
          opacity: settings.gameplayBackgroundDim !== undefined ? settings.gameplayBackgroundDim : 0.60,
          zIndex: 1
        }}
      />
      {/* Pre-play dim layer */}
      <div 
        className="absolute inset-0 bg-black/25 pointer-events-none"
        style={{ zIndex: 2 }}
      />

      {/* Top Row: Navigation and Fullscreen Controls */}
      <div className="w-full flex justify-between items-center z-10 relative">
        <div className="flex items-center bg-[#10101a]/95 p-1.5 rounded-xs border border-white/10 shadow-xl gap-1">
          <button
            id="preplay-home-btn"
            onClick={(e) => {
              e.stopPropagation();
              onBack();
            }}
            className="flex items-center justify-center p-2.5 text-slate-300 hover:text-white rounded-xs hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
            title="Return to selection"
          >
            <Home className="h-5 w-5" />
          </button>

          <button
            id="preplay-fullscreen-btn"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFocus();
            }}
            className="flex items-center gap-1.5 px-3 py-2 text-slate-300 hover:text-white rounded-xs hover:bg-white/10 active:scale-95 text-xs font-black uppercase tracking-wider transition-all cursor-pointer border-l border-white/10 pl-3"
            title="Toggle Fullscreen"
          >
            <Maximize className="h-4 w-4" />
            <span>Full</span>
          </button>
        </div>

        <div className="text-right">
          <span className="text-[9px] text-zinc-500 font-mono tracking-widest font-black uppercase">
            {isReplayMode ? "PRE-REPLAY ENGINE STAGE" : "PRE-PLAY ENGINE STAGE"}
          </span>
        </div>
      </div>

      {/* Middle Row: Start and Calibration popups */}
      <div className="flex-1 flex flex-col items-center justify-center gap-10 max-w-lg mx-auto w-full z-10 relative">
        {/* Beatmap details snippet */}
        <div className="text-center space-y-2">
          <span className="px-3 py-1 bg-cyan-950/40 text-cyan-400 font-mono text-xs font-bold rounded-full border border-cyan-500/20 shadow-sm shadow-cyan-500/5">
            {beatmap.keyCount}K Mode
          </span>
          <h2 className="text-3xl md:text-4xl font-extrabold font-sans text-slate-100 tracking-tight leading-tight mt-2">{beatmap.title}</h2>
          <p className="text-sm font-sans text-slate-400 font-normal">by {beatmap.artist}</p>
        </div>

        {/* Core Buttons Layout: Left Gear, Center Large Play, Right Info */}
        <div className="flex items-center justify-center gap-6 md:gap-8 w-full">
          {/* Settings button */}
          <button
            id="preplay-settings-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenSettings();
            }}
            className="p-5 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white rounded-full border border-white/5 transition-all active:scale-95 cursor-pointer flex items-center justify-center shadow-2xl"
            title="Adjust settings"
          >
            <Settings className="h-6 w-6" />
          </button>

          {/* Start Game Button */}
          <button
            id="preplay-start-btn"
            onClick={(e) => {
              e.stopPropagation();
              onStart();
            }}
             disabled={!isAudioLoaded}
             className={`flex items-center justify-center gap-4 px-12 py-5 hover:bg-slate-750 text-white rounded-xs border border-white/10 transition-all active:scale-95 cursor-pointer shadow-xl hover:shadow-[0_0_30px_rgba(255,255,255,0.07)] ${isReplayMode ? 'bg-indigo-600 hover:bg-indigo-500' : 'bg-slate-800'} ${!isAudioLoaded ? 'opacity-60 cursor-wait' : ''}`}
           >
             {!isAudioLoaded ? (
              <>
                <div className="h-5 w-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span className="font-sans font-black text-lg tracking-wider uppercase">Loading</span>
              </>
            ) : (
              <>
                <Play className="h-6 w-6 fill-current text-white" />
                <span className="font-sans font-black text-lg tracking-wider uppercase">
                  {isReplayMode ? "Watch" : "Start"}
                </span>
              </>
            )}
          </button>

          {/* Beatmap metadata button */}
          <button
            id="preplay-info-link"
            onClick={(e) => {
              e.stopPropagation();
              onOpenInfo();
            }}
            className="p-5 bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white rounded-full border border-white/5 transition-all active:scale-95 cursor-pointer flex items-center justify-center shadow-2xl"
            title="View map details"
          >
            <Info className="h-6 w-6" />
          </button>
        </div>

         <div className="text-zinc-500 font-mono text-[10px] tracking-widest text-center uppercase">
           {!isAudioLoaded
             ? `${loadingAudioProgress}% LOADING PLAY ENGINE`
             : isReplayMode ? "CLICK 'WATCH' TO BEGIN REPLAY" : "CLICK 'START' TO BEGIN PERFORMANCE"}
        </div>
      </div>

      {/* Bottom info */}
      <div className="w-full flex justify-between text-[10px] text-zinc-500 font-mono px-2 relative z-10">
        <span>BPM: {beatmap.bpm}</span>
        <span>DIFFICULTY: {beatmap.difficulty}</span>
      </div>

      {/* INSTANT SETTINGS MODAL POPUP */}
      {showSettingsModal && (
        <InPlaySettingsModal
          settings={settings}
          updateSettings={updateSettings}
          isReplayMode={isReplayMode}
          isPrePlay
          lockedScrollSpeed={lockedScrollSpeed}
          onClose={() => onCloseSettings()}
        />
      )}

      {/* BEATMAP INFO POPUP */}
      {showInfoModal && (
        <BeatmapInfoModal beatmap={beatmap} onClose={() => onCloseInfo()} />
      )}
    </div>
  );
}
