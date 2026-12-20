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

export function SkipIntroButton({ skipIntroKey, onSkip }: { skipIntroKey: string | undefined; onSkip: () => void; }) {
  return (
    <button
      type="button"
      id="skip-intro-btn"
      onClick={onSkip}
      aria-label="Skip intro"
      className="absolute right-4 sm:right-6 bottom-[max(4.5rem,calc(3.5rem+env(safe-area-inset-bottom,0px)))] z-30 flex items-center gap-2 rounded-full border border-white/15 bg-slate-900/95 px-4 py-2 font-mono text-xs font-black uppercase tracking-widest text-white shadow-[0_8px_24px_rgba(0,0,0,0.35)] transition hover:border-cyan-400/40 hover:bg-slate-800 hover:text-cyan-200 active:scale-95 cursor-pointer"
    >
      <span>Skip</span>
      <span className="text-[10px] leading-none opacity-70">{((skipIntroKey || 'enter') === ' ' ? 'Space' : (skipIntroKey || 'enter').toUpperCase())}</span>
      <span aria-hidden>▶</span>
    </button>
  );
}
