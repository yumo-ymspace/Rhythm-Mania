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

import React, { type CSSProperties, type ReactNode } from 'react';
import { LAZER_MENU_BUTTON_WIDTH_PX } from './motion';

export type MenuButtonState = 'normal' | 'exploding' | 'contracting';

export type MenuButtonProps = {
  id: string;
  label: string;
  icon: ReactNode;
  color: string;
  onClick?: (() => void) | undefined;
  baseWidth?: number;
  disabled?: boolean;
  hoverScale?: number;
  buttonState?: MenuButtonState;
  className?: string;
  style?: CSSProperties;
};

export const MenuButton: React.FC<MenuButtonProps> = ({
  id,
  label,
  icon,
  color,
  onClick,
  baseWidth = LAZER_MENU_BUTTON_WIDTH_PX,
  disabled = false,
  className = '',
  style,
}) => {
  return (
    <button
      id={id}
      type="button"
      className={`lazer-menu-button ${disabled ? 'is-disabled' : ''} ${className}`.trim()}
      style={{
        ...style,
        width: `${baseWidth}px`,
        backgroundColor: color,
      }}
      onClick={onClick}
      disabled={disabled}
      data-menu-button={label.toLowerCase()}
      aria-label={label}
      aria-disabled={disabled}
    >
      <div className="lazer-menu-button-inner lazer-unshear">
        <div className="lazer-menu-button-icon">{icon}</div>
        <span className="lazer-menu-button-label">{label}</span>
      </div>
    </button>
  );
};
