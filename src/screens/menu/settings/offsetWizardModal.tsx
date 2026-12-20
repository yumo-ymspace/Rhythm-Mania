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

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, RotateCcw, Volume2, X } from 'lucide-react';
import { mainAudio } from '../../../audio/AudioEngine';
import {
  BEAT_MS,
  COUNT_IN_BEATS,
  REQUIRED_TAPS,
  computeSuggestedOffsetMs,
  contextOutputLatencyMs,
  summariseTaps,
  wrapTapDiffMs,
  type TapSummary,
} from '../../../utils/gameplay/offsetWizard';

interface OffsetWizardModalProps {
  initial: number;
  compensateOutputLatency: boolean;
  onApply: (v: number) => void;
  onClose: () => void;
}

type WizardStep = 'start' | 'tap' | 'apply';
type TapPhase = 'countin' | 'tap';

const BEAT_SEC = BEAT_MS / 1000;
const SCHEDULE_AHEAD_SEC = 0.15;
const RING_R = 52;
const RING_C = 2 * Math.PI * RING_R;

export default function OffsetWizardModal({ initial, compensateOutputLatency, onApply, onClose }: OffsetWizardModalProps) {
  const [step, setStep] = useState<WizardStep>('start');
  const [phase, setPhase] = useState<TapPhase>('countin');
  const [tapCount, setTapCount] = useState(0);
  const [lastTap, setLastTap] = useState<{ diff: number; id: number } | null>(null);
  const [summary, setSummary] = useState<TapSummary | null>(null);
  const [outputLatencyMs, setOutputLatencyMs] = useState(() => Math.round(mainAudio.getOutputLatencyMs()));

  const ctxRef = useRef<AudioContext | null>(null);
  const schedulerRef = useRef<ReturnType<typeof window.setInterval> | null>(null);
  const rafRef = useRef<number | null>(null);
  const startAtRef = useRef(0);
  const nextBeatRef = useRef(0);
  const oscillatorsRef = useRef<OscillatorNode[]>([]);
  const tapsRef = useRef<number[]>([]);
  const phaseRef = useRef<TapPhase>('countin');
  const ringRef = useRef<SVGCircleElement | null>(null);
  const pulseRef = useRef<HTMLDivElement | null>(null);

  const stopTransport = useCallback(() => {
    if (schedulerRef.current) { clearInterval(schedulerRef.current); schedulerRef.current = null; }
    if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null; }
    for (const osc of oscillatorsRef.current) { try { osc.stop(); } catch { /* already ended */ } }
    oscillatorsRef.current = [];
  }, []);

  // Esc closes the wizard only (the drawer trap leaves Escape to us while open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
    };
    // Capture phase: the app-level Escape listener was registered first,
    // so a bubble listener here arrives too late to keep the drawer open.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  useEffect(() => () => {
    stopTransport();
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
  }, [stopTransport]);

  const beepAt = useCallback((ctx: AudioContext, when: number, freq: number, duration: number, gainValue: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(freq, when);
    gain.gain.setValueAtTime(gainValue, when);
    gain.gain.exponentialRampToValueAtTime(0.01, when + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(when);
    osc.stop(when + duration + 0.02);
    oscillatorsRef.current.push(osc);
    osc.onended = () => {
      oscillatorsRef.current = oscillatorsRef.current.filter((o) => o !== osc);
    };
  }, []);

  const finishRun = useCallback(() => {
    stopTransport();
    setSummary(summariseTaps(tapsRef.current));
    setStep('apply');
  }, [stopTransport]);

  const registerTap = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx || phaseRef.current !== 'tap') return;
    // Tap feedback click only; timing below is read from the audio clock,
    // the same clock the beats were scheduled on.
    beepAt(ctx, ctx.currentTime, 700, 0.03, 0.05);
    const diff = wrapTapDiffMs((ctx.currentTime - startAtRef.current) * 1000);
    tapsRef.current = [...tapsRef.current, diff].slice(-REQUIRED_TAPS);
    setTapCount(tapsRef.current.length);
    setLastTap({ diff: Math.round(diff), id: Date.now() });
    if (tapsRef.current.length >= REQUIRED_TAPS) finishRun();
  }, [beepAt, finishRun]);

  // Space taps. e.repeat is ignored: holding the key used to fill the run
  // with auto-repeated taps at one spot between beats.
  useEffect(() => {
    if (step !== 'tap') return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === ' ' || e.code === 'Space') && !e.repeat) {
        e.preventDefault();
        registerTap();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, registerTap]);

  const startMetronome = () => {
    try {
      const AudioCtxClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxClass) return;
      if (!ctxRef.current) ctxRef.current = new AudioCtxClass({ latencyHint: 'interactive' });
      const ctx = ctxRef.current;
      void ctx.resume().catch(() => {});
      stopTransport();
      tapsRef.current = [];
      phaseRef.current = 'countin';
      setPhase('countin');
      setTapCount(0);
      setLastTap(null);
      setSummary(null);
      setOutputLatencyMs(Math.round(contextOutputLatencyMs(ctx)) || Math.round(mainAudio.getOutputLatencyMs()));
      // First beat lands a short lead-in after the click, on the audio clock.
      startAtRef.current = ctx.currentTime + 0.35;
      nextBeatRef.current = 0;
      setStep('tap');

      schedulerRef.current = setInterval(() => {
        if (!ctxRef.current) return;
        while (startAtRef.current + nextBeatRef.current * BEAT_SEC < ctx.currentTime + SCHEDULE_AHEAD_SEC) {
          const beat = nextBeatRef.current;
          beepAt(ctx, startAtRef.current + beat * BEAT_SEC, beat < COUNT_IN_BEATS ? 880 : 1200, 0.05, 0.12);
          nextBeatRef.current = beat + 1;
        }
      }, 25);

      const draw = () => {
        if (!ctxRef.current) return;
        const elapsedBeats = (ctx.currentTime - startAtRef.current) / BEAT_SEC;
        const nextPhase: TapPhase = elapsedBeats >= COUNT_IN_BEATS ? 'tap' : 'countin';
        if (nextPhase !== phaseRef.current) { phaseRef.current = nextPhase; setPhase(nextPhase); }
        const progress = Math.max(0, Math.min(1, elapsedBeats - Math.floor(elapsedBeats)));
        if (ringRef.current) ringRef.current.style.strokeDashoffset = String(RING_C * (1 - progress));
        if (pulseRef.current) pulseRef.current.style.transform = `scale(${1 + Math.sin(progress * Math.PI) * 0.12})`;
        rafRef.current = requestAnimationFrame(draw);
      };
      rafRef.current = requestAnimationFrame(draw);
    } catch (err) {
      console.warn('Offset wizard failed to start:', err);
    }
  };

  const handleTapSurface = (e: React.SyntheticEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (step === 'tap') registerTap();
  };

  const suggested = summary ? computeSuggestedOffsetMs(summary.median, compensateOutputLatency, outputLatencyMs) : 0;
  const measured = summary ? Math.round(summary.median) : 0;

  return (
    <div
      className="fixed inset-0 z-[160] flex items-center justify-center bg-black/75 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Offset wizard"
    >
      <div
        className="bg-[#35344e] border border-black/30 rounded-xs w-[440px] max-w-[92vw] p-6 shadow-2xl flex flex-col gap-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center pb-3 border-b border-black/30">
          <h2 className="text-lg font-semibold text-white flex items-center gap-2 font-sans">
            <Volume2 className="w-5 h-5 text-[var(--skin-accent)]" />
            Offset wizard
          </h2>
          <button type="button" onClick={onClose} aria-label="Close offset wizard" className="p-1 hover:bg-white/10 rounded-xs text-[#9d9dbd] hover:text-white transition-colors cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <ol className="flex items-center gap-2 text-[11px] font-sans" aria-hidden="true">
          {(['Listen', 'Tap', 'Apply'] as const).map((label, i) => {
            const active = (step === 'start' && i === 0) || (step === 'tap' && i === 1) || (step === 'apply' && i === 2);
            return (
              <li key={label} className={`flex items-center gap-2 ${i < 2 ? 'flex-1' : ''}`}>
                <span className={`flex items-center gap-1.5 ${active ? 'text-white' : 'text-[#8f8fa8]'}`}>
                  <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold ${active ? 'bg-[var(--skin-accent)] text-slate-950' : 'bg-white/10'}`}>{i + 1}</span>
                  {label}
                </span>
                {i < 2 && <span className="flex-1 h-px bg-white/10" />}
              </li>
            );
          })}
        </ol>

        {step === 'start' && (
          <>
            <p className="text-sm text-[#cfcfe4] leading-relaxed font-sans">
              You will hear four lower count-in beats, then higher beats. Tap the pad (or press <strong>Spacebar</strong>) in time with the higher beats, {REQUIRED_TAPS} times.
              <br /><br />
              Your taps and the beats share one audio clock, and the result is the median tap, so one stray tap will not skew it.
            </p>
            <p className="text-xs text-[#8f8fa8] leading-relaxed font-sans">
              {compensateOutputLatency
                ? `“Compensate output latency” is on, so the measured device latency (about ${outputLatencyMs}ms) is subtracted from the result for you — it will not be counted twice.`
                : `Tip: with “Compensate output latency” off, this result bakes your device latency (about ${outputLatencyMs}ms) into the offset. That is expected.`}
            </p>
            <div className="flex justify-end pt-1">
              <button type="button" onClick={startMetronome} className="px-5 py-2 rounded-xs font-semibold bg-[var(--skin-accent)] text-slate-950 hover:opacity-90 transition-opacity cursor-pointer shadow-md">
                Start metronome
              </button>
            </div>
          </>
        )}

        {step === 'tap' && (
          <div className="flex flex-col items-center gap-4 py-2">
            <button
              type="button"
              onPointerDown={handleTapSurface}
              className="w-full min-h-[210px] rounded-xs border-2 border-[var(--skin-accent)]/40 bg-[#232234] active:bg-[var(--skin-accent)]/15 flex flex-col items-center justify-center gap-3 select-none touch-manipulation cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--skin-accent)]"
              aria-label={phase === 'countin' ? 'Listen to the count-in beats' : 'Tap to the beat'}
            >
              <span className="relative w-[120px] h-[120px] pointer-events-none">
                <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90">
                  <circle cx="60" cy="60" r={RING_R} fill="none" stroke="#4a4980" strokeWidth="5" />
                  <circle ref={ringRef} cx="60" cy="60" r={RING_R} fill="none" stroke="var(--skin-accent)" strokeWidth="5" strokeLinecap="round" strokeDasharray={RING_C} strokeDashoffset={RING_C} />
                </svg>
                <span ref={pulseRef} className="absolute inset-[14px] rounded-full bg-[var(--skin-accent)] opacity-15" />
                <span className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-3xl font-black text-white">{tapCount}</span>
                  <span className="text-[10px] text-[#8f8fa8] font-semibold">of {REQUIRED_TAPS} taps</span>
                </span>
              </span>
              <span className="text-sm text-[var(--skin-accent)] font-medium px-4 text-center pointer-events-none">
                {phase === 'countin' ? 'Listen… get ready' : 'Tap here (or Spacebar) to the beat!'}
              </span>
              <span className="h-5 text-xs font-sans pointer-events-none" aria-live="polite">
                {lastTap && phase === 'tap' && (
                  <span className={lastTap.diff > 0 ? 'text-red-300' : lastTap.diff < 0 ? 'text-emerald-300' : 'text-white'}>
                    {lastTap.diff === 0 ? 'On the beat' : `${Math.abs(lastTap.diff)}ms ${lastTap.diff > 0 ? 'late' : 'early'}`}
                  </span>
                )}
              </span>
            </button>
            <span className="flex gap-1.5" aria-hidden="true">
              {Array.from({ length: REQUIRED_TAPS }, (_, i) => (
                <span key={i} className={`w-2.5 h-2.5 rounded-full ${i < tapCount ? 'bg-[var(--skin-accent)]' : 'bg-white/15'}`} />
              ))}
            </span>
          </div>
        )}

        {step === 'apply' && summary && (
          <>
            <div className="flex flex-col items-center py-4 bg-[#232234] rounded-xs border border-black/30 px-4">
              <span className="text-sm text-[#8f8fa8] font-sans">Suggested audio offset</span>
              <span className={`text-4xl font-black tracking-tight mt-1 ${suggested > 0 ? 'text-red-400' : suggested < 0 ? 'text-emerald-400' : 'text-white'}`}>
                {suggested > 0 ? '+' : ''}{suggested}ms
              </span>
              <dl className="w-full mt-4 text-xs font-sans space-y-1.5">
                <div className="flex justify-between"><dt className="text-[#8f8fa8]">Measured median tap</dt><dd className="text-[#ececf5]">{measured > 0 ? '+' : ''}{measured}ms</dd></div>
                {compensateOutputLatency && (
                  <div className="flex justify-between"><dt className="text-[#8f8fa8]">Output latency (already compensated)</dt><dd className="text-[#ececf5]">−{outputLatencyMs}ms</dd></div>
                )}
                <div className="flex justify-between"><dt className="text-[#8f8fa8]">Previous value</dt><dd className="text-[#ececf5]">{initial > 0 ? '+' : ''}{initial}ms</dd></div>
                <div className="flex justify-between"><dt className="text-[#8f8fa8]">Tap consistency (±)</dt><dd className="text-[#ececf5]">{Math.round(summary.spread)}ms</dd></div>
              </dl>
              {!summary.consistent && (
                <p className="text-xs text-amber-300 font-sans mt-3 text-center">Your taps varied a lot, so this value may be off. Retry in a quiet moment for a tighter result.</p>
              )}
            </div>
            <div className="flex justify-end gap-3 pt-1">
              <button type="button" onClick={startMetronome} className="px-4 py-2 rounded-xs text-sm font-medium bg-white/[0.06] text-[#ececf5] hover:bg-white/[0.12] transition-colors cursor-pointer flex items-center gap-2">
                <RotateCcw className="w-4 h-4" /> Retry
              </button>
              <button type="button" onClick={() => onApply(suggested)} className="px-5 py-2 rounded-xs font-semibold bg-[var(--skin-accent)] text-slate-950 flex items-center gap-2 hover:opacity-90 transition-opacity cursor-pointer shadow-md">
                <Check className="w-4 h-4" /> Apply offset
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
