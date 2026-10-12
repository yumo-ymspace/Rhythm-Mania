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

import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check } from 'lucide-react';

interface BetaNoticeModalProps {
  isOpen: boolean;
  onStay: (doNotAskAgain: boolean) => void;
  onGoToV1: (doNotAskAgain: boolean) => void;
}

export default function BetaNoticeModal({ isOpen, onStay, onGoToV1 }: BetaNoticeModalProps) {
  const [doNotAskAgain, setDoNotAskAgain] = useState(false);

  useEffect(() => {
    if (isOpen) setDoNotAskAgain(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onStay(doNotAskAgain);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, doNotAskAgain, onStay]);

  const toggleCheckbox = () => setDoNotAskAgain((prev) => !prev);

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="beta-notice-title"
        >
          {/* Backdrop (intentionally non-dismissible — user must pick Stay / Go) */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            className="fixed inset-0 bg-black/75 backdrop-blur-md"
            aria-hidden="true"
          />

          {/* Modal Card */}
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 12 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-cyan-400/25 bg-[#071932]/95 p-6 shadow-[0_25px_60px_rgba(0,0,0,0.7),0_0_30px_rgba(0,176,255,0.15)] backdrop-blur-2xl"
          >
            <h2 id="beta-notice-title" className="text-xl font-black tracking-tight text-white">
              Pre-release Beta Notice
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              This is the pre-release beta version, the v1 Beta is out now. There are more gameplay
              features in v1 Beta, but account functionality is currently work in progress. This beta
              will no longer be updated.
            </p>

            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row">
              <button
                type="button"
                onClick={() => onStay(doNotAskAgain)}
                className="flex-1 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm font-bold text-slate-200 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 active:scale-[0.98]"
              >
                Stay here
              </button>
              <button
                type="button"
                onClick={() => onGoToV1(doNotAskAgain)}
                className="flex-1 rounded-xl border border-cyan-300/30 bg-cyan-500/20 px-4 py-2.5 text-sm font-bold text-cyan-100 shadow-[0_0_20px_rgba(0,176,255,0.15)] transition hover:bg-cyan-500/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 active:scale-[0.98]"
              >
                Go to v1 Beta
              </button>
            </div>

            <label
              className="mt-4 flex cursor-pointer select-none items-center gap-3 group"
              onClick={(e) => {
                // Only toggle when clicking the box/text itself, not nested interactive elements.
                if ((e.target as HTMLElement).closest('button,a')) return;
                toggleCheckbox();
              }}
            >
              <div
                role="checkbox"
                aria-checked={doNotAskAgain}
                aria-label="Do not ask me again"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === ' ' || e.key === 'Enter') {
                    e.preventDefault();
                    toggleCheckbox();
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCheckbox();
                }}
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 ${
                  doNotAskAgain
                    ? 'border-cyan-400 bg-cyan-500 text-slate-950'
                    : 'border-slate-600 bg-slate-800/80 group-hover:border-slate-400'
                }`}
              >
                {doNotAskAgain && <Check className="h-3 w-3 stroke-[3]" />}
              </div>
              <span
                className="text-xs text-slate-300 leading-tight"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCheckbox();
                }}
              >
                Do not ask me again
              </span>
            </label>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
