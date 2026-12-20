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

export function RendererErrorNotice({ message }: { message: string; }) {
  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center pointer-events-none p-6">
      <div className="max-w-md rounded-xs border border-rose-400/40 bg-slate-950/90 px-5 py-4 text-center shadow-2xl">
        <div className="font-mono text-xs font-black uppercase tracking-[0.25em] text-rose-300">Renderer error</div>
        <div className="mt-2 font-mono text-xs text-slate-200 break-words">{message}</div>
        <div className="mt-2 font-mono text-[11px] text-slate-400">WebGL2 is required for the playfield. Try a browser with hardware acceleration enabled.</div>
      </div>
    </div>
  );
}

export function PipelineDiagnostics({ audioFailed, videoMissing, lowered }: { audioFailed: boolean; videoMissing: boolean; lowered: boolean; }) {
  return (
    <div className="absolute top-24 right-4 bg-red-950/95 border border-red-500/35 p-3 rounded-xs text-[10px] font-mono text-rose-250 z-50 max-w-xs shadow-2xl animate-fade-in"
      style={lowered ? { top: '12.5rem' } : undefined}
    >
      <h4 className="font-bold mb-1 text-red-400 uppercase tracking-widest flex items-center gap-1.5 text-[10px]">
        <span>⚠️</span> PIPELINE DIAGNOSTICS
      </h4>
      <div className="space-y-1 text-red-200">
        {audioFailed && <p className="font-bold text-red-400">⚠️ Audio failed to decode. PLEASE RELOAD THE BROWSER TO RESOLVE.</p>}
        {videoMissing && <p>• Video declared in metadata but missing in file archive.</p>}
      </div>
    </div>
  );
}

export function VideoFormatNotice({ format, onDismiss }: { format: string; onDismiss: () => void; }) {
  return (
    <div className="absolute top-24 right-4 bg-amber-950/95 border border-amber-500/40 p-3 rounded-xs text-[11px] font-sans text-amber-100 z-50 max-w-sm shadow-2xl animate-fade-in">
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <h4 className="font-bold text-amber-300 uppercase tracking-widest text-[10px] flex items-center gap-1.5">
          <span>⚠️</span> Video notice
        </h4>
        <button
          type="button"
          onClick={() => onDismiss()}
          className="text-amber-400/80 hover:text-amber-200 font-mono text-base leading-none px-1 cursor-pointer"
          title="Dismiss"
        >
          ×
        </button>
      </div>
      <p className="leading-relaxed text-amber-50/95">
        The video format <span className="font-black text-amber-200">({format})</span> is not supported on browsers.
        Gameplay will resume with a JPG/PNG background.
      </p>
    </div>
  );
}
