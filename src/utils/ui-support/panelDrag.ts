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

/**
 * Mouse-drag scrolling math for the results score panel list, mirroring the
 * osu!(lazer) scroll container: dragging past either end still moves the
 * content a little, but the movement is resisted and hard-limited, then the
 * panel list springs back on release.
 */
export const PANEL_DRAG_RESISTANCE = 0.35;
export const PANEL_DRAG_OVERSCROLL_LIMIT_PX = 70;

export interface PanelDragResolution {
  /** scrollLeft to apply (clamped to the scrollable range). */
  scrollLeft: number;
  /** Extra content translation in px while dragging past an end. */
  overscrollX: number;
}

/**
 * scrollLeft that centres a panel inside the panel-list viewport.
 * Computed only from the list's own geometry so centring can be applied
 * to the list alone — never via scrollIntoView, which also scrolls every
 * scrollable ancestor (including the full-screen results shell) and
 * leaves the background/footer shifted left after statistics close.
 */
export function resolveCenteredPanelScrollLeft(
  currentScrollLeft: number,
  panelLeftInViewport: number,
  panelWidth: number,
  viewportWidth: number,
  maxScroll: number,
): number {
  const max = Math.max(0, maxScroll);
  const target = currentScrollLeft + panelLeftInViewport - (viewportWidth - panelWidth) / 2;
  return Math.min(max, Math.max(0, target));
}

export function resolvePanelDragScroll(
  startScroll: number,
  dragDeltaX: number,
  maxScroll: number,
): PanelDragResolution {
  const max = Math.max(0, maxScroll);
  const raw = startScroll - dragDeltaX;
  if (raw < 0) {
    return {
      scrollLeft: 0,
      overscrollX: Math.min(-raw * PANEL_DRAG_RESISTANCE, PANEL_DRAG_OVERSCROLL_LIMIT_PX),
    };
  }
  if (raw > max) {
    return {
      scrollLeft: max,
      overscrollX: -Math.min((raw - max) * PANEL_DRAG_RESISTANCE, PANEL_DRAG_OVERSCROLL_LIMIT_PX),
    };
  }
  return { scrollLeft: raw, overscrollX: 0 };
}
