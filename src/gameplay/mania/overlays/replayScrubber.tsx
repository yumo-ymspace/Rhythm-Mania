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

import type { Ref, RefObject } from 'react';
import { Pause, Play, StepBack, StepForward } from 'lucide-react';
import type { Beatmap } from '../../../types';
import { mainAudio } from '../../../audio/AudioEngine';
import { formatMsToMinSec } from '../hud/timeFormat';

export interface ReplayScrubberRefs {
  progressBarRef: RefObject<HTMLElement | HTMLInputElement | null>;
  timeLabelRef: RefObject<HTMLSpanElement | null>;
  timeLeftLabelRef: RefObject<HTMLSpanElement | null>;
  isScrubbingRef: RefObject<boolean>;
  wasPlayingRef: RefObject<boolean>;
  isPlayingRef: RefObject<boolean>;
  videoRef: RefObject<HTMLVideoElement | null>;
  audioTimeRef: RefObject<number>;
  lastSongTimeRef: RefObject<number>;
  songTimeJumpRef: RefObject<boolean>;
  missCursorRef: RefObject<number>;
  autoplayCursorRef: RefObject<number>;
  lastVideoSeekTimeRef: RefObject<number>;
}

interface ReplayScrubberProps {
  beatmap: Pick<Beatmap, 'duration' | 'bpm'>;
  audioOffsetMs: number;
  isPaused: boolean;
  isReplayMode: boolean;
  refs: ReplayScrubberRefs;
  handleSeek: (newTimeMs: number) => void;
  snapVideoToAudio: (audioTimeMs?: number, playIfReady?: boolean) => void;
  simulateGameToTime: (targetTimeMs: number) => void;
  stepReplayFrame: (direction: 1 | -1) => void;
  togglePause: () => void;
}

export function ReplayScrubber({
  beatmap,
  audioOffsetMs,
  isPaused,
  isReplayMode,
  refs,
  handleSeek,
  snapVideoToAudio,
  simulateGameToTime,
  stepReplayFrame,
  togglePause,
}: ReplayScrubberProps) {
  const {
    progressBarRef,
    timeLabelRef,
    timeLeftLabelRef,
    isScrubbingRef,
    wasPlayingRef,
    isPlayingRef,
    videoRef,
    audioTimeRef,
    lastSongTimeRef,
    songTimeJumpRef,
    missCursorRef,
    autoplayCursorRef,
    lastVideoSeekTimeRef,
  } = refs;

  return (
    <div className="absolute left-0 right-0 bottom-0 flex flex-col justify-end z-35 pointer-events-none transition-all duration-300">
      <div className="w-full flex flex-col items-center px-4 md:px-8 py-4 pb-[max(1rem,calc(0.5rem+env(safe-area-inset-bottom,0px)))] bg-slate-950/95 border-t border-white/10 pointer-events-auto shadow-[0_-15px_35px_rgba(0,0,0,0.95)] z-40">
        <div className="w-full max-w-5xl flex flex-col gap-2.5">

             {/* Slider track + Time stamp row */}
             <div className="w-full flex items-center justify-between gap-4">

                {/* Frame step back */}
                <button
                   type="button"
                   onClick={() => stepReplayFrame(-1)}
                   title="Step back one frame"
                   aria-label="Step back one frame"
                   className="text-white hover:text-cyan-400 hover:bg-white/10 active:scale-95 transition-all bg-white/5 rounded-full cursor-pointer h-9 w-9 flex items-center justify-center shrink-0 border border-white/10"
                >
                   <StepBack className="w-4 h-4 fill-current" />
                </button>

                {/* Play/Pause Button */}
                <button
                   onClick={togglePause}
                   className="text-white hover:text-cyan-400 hover:bg-white/10 active:scale-95 transition-all bg-white/5 rounded-full cursor-pointer h-10 w-10 flex items-center justify-center shrink-0 border border-white/10"
                >
                   {isPaused ? <Play className="w-5 h-5 fill-current ml-0.5" /> : <Pause className="w-5 h-5 fill-current" />}
                </button>

                {/* Frame step forward */}
                <button
                   type="button"
                   onClick={() => stepReplayFrame(1)}
                   title="Step forward one frame"
                   aria-label="Step forward one frame"
                   className="text-white hover:text-cyan-400 hover:bg-white/10 active:scale-95 transition-all bg-white/5 rounded-full cursor-pointer h-9 w-9 flex items-center justify-center shrink-0 border border-white/10"
                >
                   <StepForward className="w-4 h-4 fill-current" />
                </button>

                <div className="flex-1 w-full relative group py-2">
                   <input 
                      ref={progressBarRef as Ref<HTMLInputElement>}
                      type="range"
                      min="0"
                      max={beatmap.duration * 1000}
                      step="1"
                      defaultValue={0}
                      onPointerDown={() => {
                          isScrubbingRef.current = true;
                          wasPlayingRef.current = isPlayingRef.current && !isPaused;
                          mainAudio.pause();
                          if (videoRef.current) {
                              try { videoRef.current.pause(); } catch (e) {}
                          }
                      }}
                      onPointerUp={(e) => { 
                          isScrubbingRef.current = false; 
                          const newTime = Number((e.target as HTMLInputElement).value);
                          handleSeek(newTime);
                          if (wasPlayingRef.current) {
                              void mainAudio.playAsync(beatmap.bpm, audioOffsetMs).then(() => {
                                const now = mainAudio.getCurrentTimeMs();
                                audioTimeRef.current = now;
                                lastSongTimeRef.current = now;
                                songTimeJumpRef.current = true;
                                snapVideoToAudio(newTime, true);
                              });
                          }
                      }}
                      onChange={(e) => {
                          const newTime = Number(e.target.value);
                          const totalMs = beatmap.duration * 1000;
                          const progressPercent = totalMs > 0 ? (newTime / totalMs) * 100 : 0;
                          e.target.style.background = `linear-gradient(to right, #06b6d4 ${progressPercent}%, rgba(255,255,255,0.15) ${progressPercent}%)`;

                          if (timeLabelRef.current) {
                             timeLabelRef.current.innerText = `${formatMsToMinSec(newTime)} / ${formatMsToMinSec(totalMs)}`;
                          }
                          if (timeLeftLabelRef.current) {
                            const remainMs = Math.max(0, totalMs - Math.max(0, newTime));
                            timeLeftLabelRef.current.innerText = `-${formatMsToMinSec(remainMs)}`;
                          }
                          // Autoplay seeks rebuild via simulateAutoplayToTime
                          // on release (handleSeek); replay simulation here would
                          // reset every note without judging hold states.
                          if (isReplayMode) simulateGameToTime(newTime);
                          audioTimeRef.current = newTime;
                          lastSongTimeRef.current = newTime;
                          songTimeJumpRef.current = true;
                          missCursorRef.current = 0;
                          autoplayCursorRef.current = 0;
                          const now = performance.now();
                          if (now - lastVideoSeekTimeRef.current > 80) {
                              snapVideoToAudio(newTime, false);
                              lastVideoSeekTimeRef.current = now;
                          }
                      }}
                      className="w-full h-2 rounded-full appearance-none outline-none cursor-pointer group-hover:h-2.5 transition-all z-10 block bg-white/20"
                      style={{
                         background: `linear-gradient(to right, #06b6d4 0%, rgba(255,255,255,0.15) 0%)`,
                         WebkitAppearance: 'none',
                      }}
                   />
                   <style dangerouslySetInnerHTML={{__html: `
                      input[type=range]::-webkit-slider-thumb {
                        -webkit-appearance: none;
                        appearance: none;
                        width: 14px;
                        height: 14px;
                        border-radius: 50%;
                        background: #ffffff;
                        box-shadow: 0 0 10px rgba(6, 182, 212, 0.9), 0 0 4px rgba(255, 255, 255, 0.5);
                         border: 2px solid #06b6d4;
                         cursor: pointer;
                         transition: transform 0.15s ease-in-out, background-color 0.1s;
                      }
                      input[type=range]:hover::-webkit-slider-thumb, 
                      input[type=range]:active::-webkit-slider-thumb {
                        transform: scale(1.4);
                        background: #06b6d4;
                        border-color: #ffffff;
                      }
                   `}} />
                </div>

                {/* Direct readable Time Stamp HUD */}
                <span 
                   ref={timeLabelRef}
                   className="font-mono text-sm text-slate-300 font-bold shrink-0 min-w-[110px] text-right"
                >
                   00:00 / 00:00
                </span>

                <div className="flex items-center gap-2.5 shrink-0 border-l border-white/10 pl-4 h-8">
                    <span className="text-[10px] font-black text-slate-400 tracking-wider uppercase">Speed</span>
                    <select 
                       onChange={(e) => {
                           const spd = Number(e.target.value);
                           mainAudio.setPlaybackRate(spd);
                           if (videoRef.current) videoRef.current.playbackRate = spd;
                       }} 
                       defaultValue={mainAudio.playbackRate || 1} 
                       className="bg-white/10 hover:bg-white/15 text-white rounded-xs px-2.5 py-1 outline-none font-mono text-xs border border-white/10 cursor-pointer transition-all font-semibold"
                    >
                      <option value={0.5}>0.5x</option>
                      <option value={0.75}>0.75x</option>
                      <option value={1}>1.0x</option>
                      <option value={1.25}>1.25x</option>
                      <option value={1.5}>1.5x</option>
                      <option value={2}>2.0x</option>
                    </select>
                </div>

             </div>
        </div>
      </div>
    </div>
  );
}
