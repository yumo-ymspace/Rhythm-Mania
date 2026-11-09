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

import { type ColumnJudgementCounts, type JudgementType } from '../types';

export interface ColumnJudgementRow extends ColumnJudgementCounts {
  total: number;
}

/**
 * One display row per column (0..keyCount-1), zero-filled where the score
 * state has no entry, with the per-column judgement total attached.
 */
export function buildColumnJudgementRows(
  columnJudgements: readonly ColumnJudgementCounts[] | null | undefined,
  keyCount: number,
): ColumnJudgementRow[] {
  const count = Math.max(1, Math.min(10, Math.floor(keyCount || 4)));
  const byColumn = new Map<number, ColumnJudgementCounts>();
  if (Array.isArray(columnJudgements)) {
    for (const entry of columnJudgements) {
      if (entry && Number.isInteger(entry.column)) byColumn.set(entry.column, entry);
    }
  }
  const rows: ColumnJudgementRow[] = [];
  for (let column = 0; column < count; column++) {
    const entry = byColumn.get(column);
    const row: ColumnJudgementRow = {
      column,
      perfectCount: entry?.perfectCount ?? 0,
      greatCount: entry?.greatCount ?? 0,
      goodCount: entry?.goodCount ?? 0,
      okCount: entry?.okCount ?? 0,
      mehCount: entry?.mehCount ?? 0,
      missCount: entry?.missCount ?? 0,
      total: 0,
    };
    row.total = row.perfectCount + row.greatCount + row.goodCount + row.okCount + row.mehCount + row.missCount;
    rows.push(row);
  }
  return rows;
}
import { UnstableRateAccumulator } from './unstableRateAccumulator';

/**
 * Initializes one ColumnJudgementCounts object for each key/column (0 to keyCount - 1).
 */
export function initializeColumnJudgements(keyCount: number): ColumnJudgementCounts[] {
  const count = Math.max(1, Math.min(10, Math.floor(keyCount || 4)));
  const result: ColumnJudgementCounts[] = [];
  for (let col = 0; col < count; col++) {
    result.push({
      column: col,
      perfectCount: 0,
      greatCount: 0,
      goodCount: 0,
      okCount: 0,
      mehCount: 0,
      missCount: 0,
    });
  }
  return result;
}

/**
 * Increments the specified judgement count for a column in a columnJudgements array.
 * Mutates the array in-place or creates missing entries as needed.
 */
export function incrementColumnJudgement(
  columnJudgements: ColumnJudgementCounts[],
  column: number,
  judgement: JudgementType
): void {
  if (column < 0) return;

  let entry = columnJudgements.find(c => c.column === column);
  if (!entry) {
    entry = {
      column,
      perfectCount: 0,
      greatCount: 0,
      goodCount: 0,
      okCount: 0,
      mehCount: 0,
      missCount: 0,
    };
    columnJudgements.push(entry);
    columnJudgements.sort((a, b) => a.column - b.column);
  }

  switch (judgement) {
    case 'perfect':
      entry.perfectCount++;
      break;
    case 'great':
      entry.greatCount++;
      break;
    case 'good':
      entry.goodCount++;
      break;
    case 'ok':
      entry.okCount++;
      break;
    case 'meh':
      entry.mehCount++;
      break;
    case 'miss':
      entry.missCount++;
      break;
  }
}

/**
 * Calculates Unstable Rate (UR) as population standard deviation of finite signed millisecond errors times 10:
 * mean = sum(errors) / count
 * UR = sqrt(sum((error - mean)^2) / count) * 10
 * Returns null if errors length < 2 or count of finite numeric errors < 2.
 */
export function calculateUnstableRate(errors: number[]): number | null {
  if (!Array.isArray(errors)) return null;
  const accumulator = new UnstableRateAccumulator();
  for (const error of errors) {
    if (typeof error === 'number') accumulator.add(error);
  }
  return accumulator.unstableRate;
}
