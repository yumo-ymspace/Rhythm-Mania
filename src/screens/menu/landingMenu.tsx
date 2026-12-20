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

import { AnimatePresence } from 'motion/react';
import { ButtonSystem, type ButtonSystemPhase } from '../global/index';
import type { LazerMenuPhase } from './mainMenu';

export type LandingMenuProps = {
  phase: LazerMenuPhase;
  onSelectPlay: () => void;
  onSelectSolo: () => void;
  onOpenSettings: () => void;
  onOpenBrowse?: (() => void) | undefined;
  onBackToTopLevel: () => void;
  onIdleTimeout: () => void;
  skipStripEnterAnimation: boolean;
};

/** The horizontal bar and its buttons, shown once the menu leaves idle. */
export const LandingMenu = ({
  phase,
  onSelectPlay,
  onSelectSolo,
  onOpenSettings,
  onOpenBrowse,
  onBackToTopLevel,
  onIdleTimeout,
  skipStripEnterAnimation,
}: LandingMenuProps) => (
  <AnimatePresence>
    {phase !== 'idle' && (
      <ButtonSystem
        key="lazer-button-system"
        phase={phase as ButtonSystemPhase}
        onSelectPlay={onSelectPlay}
        onSelectSolo={onSelectSolo}
        onOpenSettings={onOpenSettings}
        onOpenBrowse={onOpenBrowse}
        onBackToTopLevel={onBackToTopLevel}
        onIdleTimeout={onIdleTimeout}
        skipStripEnterAnimation={skipStripEnterAnimation}
      />
    )}
  </AnimatePresence>
);
