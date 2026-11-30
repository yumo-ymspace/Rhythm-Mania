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

import React, { useEffect, useRef } from 'react';
import { type GameSettings } from '../../../types';
import { type IPlayfieldRenderer } from '../../../playfield/types';
import { WebGL2PlayfieldRenderer } from '../../../playfield/renderer/webGL2PlayfieldRenderer';
import { getEffectivePixelRatio } from '../../../playfield/helpers/pixelRatio';

/** Width/height pair used for the renderer's first resize. */
export interface RendererSize {
  width: number;
  height: number;
}

/**
 * Initial renderer size: the canvas box wins, then the container box, then
 * a fixed 400x700 fallback for a not-yet-laid-out tree. A present container
 * with a zero box keeps that zero, matching the pre-extraction behaviour.
 */
export function resolveInitialRendererSize(
  canvasRect: RendererSize,
  containerRect: RendererSize | null,
): RendererSize {
  return {
    width: canvasRect.width || (containerRect ? containerRect.width : 400),
    height: canvasRect.height || (containerRect ? containerRect.height : 700),
  };
}

export interface PlayfieldRendererOptions {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** Settings snapshot passed to the renderer at init time. */
  settings: GameSettings;
  keyCount: number;
  isAudioLoaded: boolean;
  /** Reports a hard renderer failure (or clears it with null). */
  onRendererError: (message: string | null) => void;
}

/**
 * Owns the playfield renderer lifecycle: creates the WebGL2 renderer when
 * the pixel-ratio setting, key count, or audio readiness changes, destroys
 * the previous instance first, and destroys it again on unmount. Returns
 * the live renderer ref for the frame loop. WebGL2 is the only renderer;
 * it consumes the same SV-projected PlayfieldFrame as before.
 */
export function usePlayfieldRenderer(
  options: PlayfieldRendererOptions,
): React.RefObject<IPlayfieldRenderer | null> {
  const { canvasRef, containerRef, settings, keyCount, isAudioLoaded, onRendererError } = options;
  const activeRendererRef = useRef<IPlayfieldRenderer | null>(null);

  useEffect(() => {
    let active = true;

    const initRenderer = async () => {
      // 1. Destroy existing renderer if any
      if (activeRendererRef.current) {
        try {
          activeRendererRef.current.destroy();
        } catch (e) {
          console.warn('Error destroying active playfield renderer:', e);
        }
        activeRendererRef.current = null;
      }

      if (!canvasRef.current) return;
      // Non-null local: canvasRef.current stays the source of truth for the
      // rAF loop.
      const canvas: HTMLCanvasElement = canvasRef.current;

      // WebGL2 is the only playfield renderer. SV/judgement are untouched:
      // the renderer consumes the same SV-projected PlayfieldFrame.
      // Flashlight's dark vignette renders in-shader (see flashlight.ts).
      try {
        onRendererError(null);
        const renderer: IPlayfieldRenderer = new WebGL2PlayfieldRenderer();
        await renderer.init(canvas, { settings, keyCount });

        if (!active) {
          renderer.destroy();
          return;
        }

        activeRendererRef.current = renderer;

        // Force initial resize
        const container = containerRef.current;
        const canvasRect = canvas.getBoundingClientRect();
        const { width, height } = resolveInitialRendererSize(
          canvasRect,
          container ? container.getBoundingClientRect() : null,
        );
        const dpr = getEffectivePixelRatio(settings);
        renderer.resize(width, height, dpr);
      } catch (err) {
        console.error('Failed to initialize playfield renderer:', err);
        if (active) {
          const msg = err instanceof Error ? err.message : String(err);
          onRendererError(`Playfield renderer failed: ${msg}`);
        }
      }
    };

    initRenderer();

    return () => {
      active = false;
      if (activeRendererRef.current) {
        try {
          activeRendererRef.current.destroy();
        } catch (e) {}
        activeRendererRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.renderPixelRatio, keyCount, isAudioLoaded]);

  return activeRendererRef;
}
