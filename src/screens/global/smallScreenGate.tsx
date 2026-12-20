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

import { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize, MonitorSmartphone, TriangleAlert } from 'lucide-react';
import { FullscreenManager } from '../../utils/media/fullscreenManager';

export const SMALL_SCREEN_MIN_WIDTH = 1166;
export const SMALL_SCREEN_MIN_HEIGHT = 576;
export const MOBILE_SITE_URL = 'https://mobile.rhythm-mania.com/';
export const SMALL_SCREEN_SESSION_KEY = 'rhythm_mania_v1_small_screen_dismissed';

/** True when either viewport dimension is below the 1166x576 minimum. */
export function isBelowMinimumScreen(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return false;
  if (width <= 0 || height <= 0) return false;
  return width < SMALL_SCREEN_MIN_WIDTH || height < SMALL_SCREEN_MIN_HEIGHT;
}

function readSessionDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(SMALL_SCREEN_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Top-priority small-screen gate. While visible it covers the whole app,
 * traps focus, and swallows every input aimed at the page behind it.
 * "Continue" dismisses it for the rest of the tab session (sessionStorage);
 * going fullscreen simply makes the size check pass.
 */
export default function SmallScreenGate() {
  const [size, setSize] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 0,
    height: typeof window !== 'undefined' ? window.innerHeight : 0,
  }));
  const [dismissed, setDismissed] = useState<boolean>(
    () => typeof window !== 'undefined' && readSessionDismissed(),
  );
  const [fullscreenFailed, setFullscreenFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const below = isBelowMinimumScreen(size.width, size.height);
  const visible = below && !dismissed;

  useEffect(() => {
    const update = () => setSize({ width: window.innerWidth, height: window.innerHeight });
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    document.addEventListener('fullscreenchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      document.removeEventListener('fullscreenchange', update);
    };
  }, []);

  useEffect(() => {
    if (below) setFullscreenFailed(false);
  }, [below]);

  /* Block the page behind: capture-phase listeners swallow pointer,
     wheel, touch and keyboard input whose target is outside the gate.
     Tab is trapped inside the dialog; Escape never dismisses it. */
  useEffect(() => {
    if (!visible) return;
    const root = rootRef.current;
    root?.querySelector<HTMLElement>('button')?.focus();

    const inside = (e: Event) => {
      const target = e.target as Node | null;
      return !!target && !!rootRef.current?.contains(target);
    };
    const block = (e: Event) => {
      if (inside(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        const focusable = Array.from(
          rootRef.current?.querySelectorAll<HTMLElement>('button:not([disabled])') ?? [],
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey && (active === first || !rootRef.current?.contains(active))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (active === last || !rootRef.current?.contains(active))) {
          e.preventDefault();
          first.focus();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (inside(e)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener('pointerdown', block, true);
    document.addEventListener('pointerup', block, true);
    document.addEventListener('click', block, true);
    document.addEventListener('wheel', block, { capture: true, passive: false });
    document.addEventListener('touchstart', block, { capture: true, passive: false });
    document.addEventListener('touchend', block, { capture: true, passive: false });
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('keyup', block, true);
    return () => {
      document.removeEventListener('pointerdown', block, true);
      document.removeEventListener('pointerup', block, true);
      document.removeEventListener('click', block, true);
      document.removeEventListener('wheel', block, { capture: true });
      document.removeEventListener('touchstart', block, { capture: true });
      document.removeEventListener('touchend', block, { capture: true });
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('keyup', block, true);
    };
  }, [visible]);

  const handleFullscreen = useCallback(async () => {
    const entered = await FullscreenManager.enterFocusMode(document.documentElement);
    if (!entered) setFullscreenFailed(true);
  }, []);

  const handleMobile = useCallback(() => {
    window.location.assign(MOBILE_SITE_URL);
  }, []);

  const handleContinue = useCallback(() => {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(SMALL_SCREEN_SESSION_KEY, '1');
    } catch {
      /* session dismissal still applies in memory */
    }
  }, []);

  if (!visible) return null;

  return (
    <div
      ref={rootRef}
      id="small-screen-gate"
      role="dialog"
      aria-modal="true"
      aria-labelledby="small-screen-gate-title"
      aria-describedby="small-screen-gate-desc"
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/85 p-4 font-sans text-white"
    >
      <div className="max-h-full w-full max-w-[430px] overflow-y-auto rounded-xs border border-white/15 bg-[#131a13] px-6 py-6 shadow-[0_24px_70px_rgba(0,0,0,0.65)]">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xs bg-[#e9d44a] text-[#171a08]">
            <TriangleAlert className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 id="small-screen-gate-title" className="text-[18px] font-bold leading-tight">
              Your screen is too small
            </h2>
            <p id="small-screen-gate-desc" className="mt-1.5 text-[13px] leading-snug text-white/65">
              Rhythm Mania needs at least {SMALL_SCREEN_MIN_WIDTH} × {SMALL_SCREEN_MIN_HEIGHT} to lay out
              correctly. Your current size is {size.width} × {size.height}. Go fullscreen, switch to the
              mobile site, or continue with a hindered experience.
            </p>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            onClick={handleFullscreen}
            className="flex w-full items-center justify-center gap-2 rounded-xs bg-[#88b300] px-4 py-3 text-[14px] font-bold text-[#10160a] transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white cursor-pointer"
          >
            <Maximize className="h-4 w-4" />
            Go fullscreen
          </button>
          <button
            type="button"
            onClick={handleMobile}
            className="flex w-full items-center justify-center gap-2 rounded-xs border border-white/20 bg-white/10 px-4 py-3 text-[14px] font-bold text-white transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white cursor-pointer"
          >
            <MonitorSmartphone className="h-4 w-4" />
            Go to mobile site
          </button>
          <button
            type="button"
            onClick={handleContinue}
            className="w-full rounded-xs px-4 py-2.5 text-[13px] font-bold text-white/60 transition hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white cursor-pointer"
          >
            Continue with a hindered experience
          </button>
        </div>

        {fullscreenFailed && (
          <p className="mt-3 text-center text-[12px] leading-snug text-[#e9d44a]">
            Fullscreen was blocked by the browser. Try pressing F11, or choose another option.
          </p>
        )}
      </div>
    </div>
  );
}
