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

const VERTICAL_TOUCH_ZONE_THRESHOLD = 0.60;
// Once a finger owns a lane, allow mild upward drift before forced release (hold stickiness)
const VERTICAL_HOLD_RELEASE_THRESHOLD = 0.35;

export class TouchInputAdapter {
  private activeTouches: Map<number, number> = new Map();
  private onKeyDown: (lane: number) => void;
  private onKeyUp: (lane: number) => void;

  constructor(onKeyDown: (lane: number) => void, onKeyUp: (lane: number) => void) {
    this.onKeyDown = onKeyDown;
    this.onKeyUp = onKeyUp;
  }

  /**
   * Translates coordinates in the interaction surface, not the projected
   * runway width, into equal-width lanes.
   */
  public getLaneIndex(relativeX: number, containerWidth: number, keyCount: number): number {
    if (!Number.isFinite(relativeX) || !Number.isFinite(containerWidth) || containerWidth <= 0 || keyCount <= 0) {
      return -1;
    }
    const clampedX = Math.max(0, Math.min(containerWidth - 1, relativeX));
    const laneWidth = containerWidth / keyCount;
    const index = Math.floor(clampedX / laneWidth);
    if (index >= 0 && index < keyCount) return index;
    return -1;
  }

  /**
   * Tracks start of touchscreen gestures, routing hits directly to virtual key states
   */
  public handleTouchStart(e: TouchEvent, containerRect: DOMRect, keyCount: number, scrollUpwards: boolean = false) {
    e.preventDefault();

    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      if (!touch) continue;
      const relativeY = touch.clientY - containerRect.top;
      const verticalRatio = relativeY / containerRect.height;

      if (scrollUpwards) {
        if (verticalRatio > (1 - VERTICAL_TOUCH_ZONE_THRESHOLD)) {
          continue;
        }
      } else {
        if (verticalRatio < VERTICAL_TOUCH_ZONE_THRESHOLD) {
          continue;
        }
      }

      const relativeX = touch.clientX - containerRect.left;
      const lane = this.getLaneIndex(relativeX, containerRect.width, keyCount);

      if (lane >= 0 && lane < keyCount) {
        const laneHasTouch = Array.from(this.activeTouches.values()).includes(lane);
        this.activeTouches.set(touch.identifier, lane);
        if (!laneHasTouch) {
          this.onKeyDown(lane);
        }
      }
    }
  }

  /**
   * Tracks slide motions (sweeps) across vertical lanes for games like Piano Tiles / Tap Tap Reborn
   */
  public handleTouchMove(e: TouchEvent, containerRect: DOMRect, keyCount: number, scrollUpwards: boolean = false) {
    e.preventDefault();

    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      if (!touch) continue;
      const previousLane = this.activeTouches.get(touch.identifier);

      if (previousLane !== undefined) {
        const relativeY = touch.clientY - containerRect.top;
        const verticalRatio = relativeY / containerRect.height;

        if (scrollUpwards) {
          // Sticky holds: only release on large downward drift, not the tighter start zone
          if (verticalRatio > (1 - VERTICAL_HOLD_RELEASE_THRESHOLD)) {
            this.activeTouches.delete(touch.identifier);
            const laneStillHasTouch = Array.from(this.activeTouches.values()).includes(previousLane);
            if (!laneStillHasTouch) {
              this.onKeyUp(previousLane);
            }
            continue;
          }

          // While finger remains in the hold-sticky band, keep the owned lane pressed
          if (verticalRatio > (1 - VERTICAL_TOUCH_ZONE_THRESHOLD)) {
            continue;
          }
        } else {
          // Sticky holds: only release on large upward drift, not the tighter start zone
          if (verticalRatio < VERTICAL_HOLD_RELEASE_THRESHOLD) {
            this.activeTouches.delete(touch.identifier);
            const laneStillHasTouch = Array.from(this.activeTouches.values()).includes(previousLane);
            if (!laneStillHasTouch) {
              this.onKeyUp(previousLane);
            }
            continue;
          }

          // While finger remains in the hold-sticky band, keep the owned lane pressed
          // (ignore small vertical drift that would otherwise break long notes)
          if (verticalRatio < VERTICAL_TOUCH_ZONE_THRESHOLD) {
            continue;
          }
        }

        const relativeX = touch.clientX - containerRect.left;
        const currentLane = this.getLaneIndex(relativeX, containerRect.width, keyCount);

        if (currentLane >= 0 && currentLane < keyCount && currentLane !== previousLane) {
          // Release previous lane, slide into current lane dynamically
          this.activeTouches.delete(touch.identifier);
          const previousStillHasTouch = Array.from(this.activeTouches.values()).includes(previousLane);
          if (!previousStillHasTouch) {
            this.onKeyUp(previousLane);
          }

          const currentHasTouch = Array.from(this.activeTouches.values()).includes(currentLane);
          this.activeTouches.set(touch.identifier, currentLane);
          if (!currentHasTouch) {
            this.onKeyDown(currentLane);
          }
        }
      }
    }
  }

  /**
   * Releases pressed state of virtual keys when a tap lifts up
   */
  public handleTouchEnd(e: TouchEvent) {
    e.preventDefault();

    for (let i = 0; i < e.changedTouches.length; i++) {
      const touch = e.changedTouches[i];
      if (!touch) continue;
      const lane = this.activeTouches.get(touch.identifier);

      if (lane !== undefined) {
        this.activeTouches.delete(touch.identifier);
        const laneStillHasTouch = Array.from(this.activeTouches.values()).includes(lane);
        if (!laneStillHasTouch) {
          this.onKeyUp(lane);
        }
      }
    }
  }

  /**
   * Ensures physical boundary slips cleanly release held keys without holds sticking
   */
  public handleTouchCancel(e: TouchEvent) {
    // Treat cancellation as direct key lifts
    this.handleTouchEnd(e);
  }

  /**
   * Safe complete cleanup to release all active touch indicators
   */
  public reset() {
    const uniqueLanes = Array.from(new Set(this.activeTouches.values()));
    this.activeTouches.clear();
    uniqueLanes.forEach((lane) => {
      this.onKeyUp(lane);
    });
  }
}
