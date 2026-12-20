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

export function UnpauseCountdown({ count }: { count: number; }) {
  return (
    <div className="absolute inset-0 z-45 flex items-center justify-center bg-black/45 select-none pointer-events-none animate-fade-in">
      <div className="relative flex items-center justify-center rounded-full bg-[#0a0a10]/85 shadow-[0_0_60px_rgba(0,0,0,0.8)]">
        <svg className="w-40 h-40 transform -rotate-90">
          <circle cx="80" cy="80" r="64" fill="transparent" stroke="rgba(255,255,255,0.08)" strokeWidth="3" />
          <circle
            cx="80"
            cy="80"
            r="64"
            stroke="#ffffff"
            className="unpause-circle-animation"
            strokeWidth="3"
            fill="transparent"
            strokeDasharray="402.12"
            strokeLinecap="round"
            style={{ filter: 'drop-shadow(0 0 6px rgba(255, 255, 255, 0.5))' }}
          />
        </svg>
        <div
          className="absolute font-[300] text-5xl text-white"
          style={{ fontFamily: "'Nunito', system-ui, sans-serif" }}
        >
          {count}
        </div>
      </div>
    </div>
  );
}
