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

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import {
  RotateCcw,
  ChevronLeft,
  Video,
  Download,
  Check,
  Heart,
  ListMusic,
  Trash2,
} from 'lucide-react';
import { type Beatmap, type ScoreState, type PlayHistoryRecord } from '../../../types';
import { sanitizeCssUrl } from '../../../utils/ui-support/securityLimits';
import { downloadReplayExport } from '../../../utils/replays/replayTransfer';
import { computeGradeFromScoreState, countMapJudgements } from '../../../gameplay/mania/ruleset/scoreProcessor';
import { JUDGEMENT_COLORS, JUDGEMENT_UPPERCASE_NAMES } from '../../../gameplay/mania/ruleset/judgements';
import type { JudgementType } from '../../../types';
import HitErrorGraph from './hitErrorGraph';
import ScoreProgressionGraph from './scoreProgressionGraph';
import { buildColumnJudgementRows } from '../../../utils/scoring/performanceMetrics';
import { resolveStarRating } from '../../../utils/beatmaps/starRating';
import { getSpeedMultiplier } from '../../../gameplay/mania/ruleset/hitWindows';
import { formatPenar } from '../../../utils/scoring/penar';
import { resolvePanelDragScroll, resolveCenteredPanelScrollLeft } from '../../../utils/ui-support/panelDrag';
import { scoreRevealAt, FILL_DELAY_MS, FILL_DURATION_MS, type ScoreReveal } from '../../../utils/scoring/scoreReveal';
import { TriangleField } from '../../global/index';

interface ResultsScreenProps {
  scoreState: ScoreState;
  beatmap: Beatmap;
  playHistory?: PlayHistoryRecord[];
  currentMods?: string[] | undefined;
  hitErrors?: number[] | null;
  sessionStatsRecordId?: string | null | undefined;
  playerName?: string | undefined;
  onRetry: () => void;
  onWatchReplay?: ((record: PlayHistoryRecord) => Promise<{ success: boolean; error?: string }> | void) | undefined;
  onBack: () => void;
  onBackToHistory?: (() => void) | undefined;
  onDeleteRecord?: (id: string) => void;
}

/* lazer OsuColour.ForRank (ppy/osu, MIT) */
type RankGrade = 'SS' | 'S' | 'A' | 'B' | 'C' | 'D' | 'F';

const RANK_COLORS: Record<RankGrade, string> = {
  SS: '#de31ae',
  S: '#02b5c3',
  A: '#88da20',
  B: '#e3b130',
  C: '#ff8e5d',
  D: '#ff5a5a',
  F: '#ff5a5a',
};

/** Colour for a grade letter; unknown grades fall back to the F colour. */
function rankColorFor(grade: string): string {
  return grade in RANK_COLORS ? RANK_COLORS[grade as RankGrade] : RANK_COLORS.F;
}

/* lazer AccuracyCircle/GradedCircles bands (ppy/osu, MIT): accuracy fraction
 * ranges, 2deg gaps, badge angle in degrees clockwise from 12 o'clock.
 * DESIGN.md section 12. */
const RANK_SEGMENTS: Array<{
  grade: string;
  start: number;
  end: number;
  color: string;
  badgeDeg: number;
}> = [
  { grade: 'D', start: 0, end: 0.7, color: RANK_COLORS.D, badgeDeg: 126 },
  { grade: 'C', start: 0.7, end: 0.8, color: RANK_COLORS.C, badgeDeg: 270 },
  { grade: 'B', start: 0.8, end: 0.9, color: RANK_COLORS.B, badgeDeg: 306 },
  { grade: 'A', start: 0.9, end: 0.95, color: RANK_COLORS.A, badgeDeg: 328.5 },
  { grade: 'S', start: 0.95, end: 0.99, color: RANK_COLORS.S, badgeDeg: 349.2 },
  { grade: 'SS', start: 0.99, end: 1, color: RANK_COLORS.SS, badgeDeg: 0 },
];

const GAP_DEG = 2;

/* lazer jiggle: ScorePanel moves use Easing.OutElasticQuarter over 400ms
 * (ResultsScreen.onStatisticsStateChanged) and OutQuint for 200ms resizes.
 * Springs with overshoot are the web equivalent. */
const LAZER_SPRING = { type: 'spring', stiffness: 300, damping: 21, mass: 0.9 } as const;
const LAZER_SPRING_SOFT = { type: 'spring', stiffness: 190, damping: 19, mass: 0.9 } as const;

const JUDGEMENT_ORDER: JudgementType[] = ['perfect', 'great', 'good', 'ok', 'meh', 'miss'];

function songKeyForBeatmap(beatmap: Beatmap): string {
  const pkg = beatmap.parentPackageId || (beatmap.packageId ? String(beatmap.packageId).replace(/^pkg_/, '') : undefined);
  if (pkg) return `package_${pkg}`;
  return beatmap.id ? `local_map_${beatmap.id}` : `${beatmap.artist} - ${beatmap.title}`;
}

function readFavourites(): string[] {
  try {
    const raw = localStorage.getItem('rhythm_mania_v1_favorite_songs');
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/* Reveal timeline lives in utils/scoreReveal (lazer AccuracyCircle timings). */
function useScoreReveal(accuracy: number, score: number, resetKey: string): ScoreReveal {
  const [state, setState] = useState<ScoreReveal>({ displayAccuracy: 0, displayScore: 0, gradeShown: false, ringReveal: 0 });
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setState({ displayAccuracy: accuracy, displayScore: score, gradeShown: true, ringReveal: 1 });
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start;
      setState(scoreRevealAt(elapsed, accuracy, score));
      if (elapsed < FILL_DELAY_MS + FILL_DURATION_MS) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [accuracy, score, resetKey]);
  return state;
}

function GradeRing({ accuracy, displayAccuracy, ringReveal, gradeShown, grade }: {
  accuracy: number;
  displayAccuracy: number;
  ringReveal: number;
  gradeShown: boolean;
  grade: string;
}) {
  const accDeg = (displayAccuracy / 100) * 360;
  const revealDeg = ringReveal * 360;
  const size = 208;
  const centre = size / 2;
  const outerR = 88;
  const innerR = 73;
  const rankColor = rankColorFor(grade);

  return (
    <div
      className="relative shrink-0"
      style={{ width: 'min(232px, 27vh)', height: 'min(232px, 27vh)' }}
      role="img"
      aria-label={`Grade ${grade}, accuracy ${accuracy.toFixed(2)}%`}
    >
      <svg viewBox={`0 0 ${size} ${size}`} className="absolute inset-0 h-full w-full">
        {RANK_SEGMENTS.map((seg) => {
          const startDeg = seg.start * 360 + GAP_DEG / 2;
          const segLen = Math.max(0, (seg.end - seg.start) * 360 - GAP_DEG);
          const bgLen = Math.max(0, Math.min(segLen, revealDeg - startDeg));
          const filledLen = Math.max(0, Math.min(segLen, accDeg - startDeg));
          return (
            <g key={seg.grade}>
              {bgLen > 0 && (
                <circle
                  cx={centre} cy={centre} r={outerR} fill="none"
                  stroke={seg.color} strokeWidth={13} opacity={0.22}
                  pathLength={360}
                  strokeDasharray={`${bgLen} ${360 - bgLen}`}
                  transform={`rotate(${startDeg - 90} ${centre} ${centre})`}
                />
              )}
              {filledLen > 0 && (
                <circle
                  cx={centre} cy={centre} r={outerR} fill="none"
                  stroke={seg.color} strokeWidth={13}
                  pathLength={360}
                  strokeDasharray={`${filledLen} ${360 - filledLen}`}
                  transform={`rotate(${startDeg - 90} ${centre} ${centre})`}
                />
              )}
            </g>
          );
        })}
        <circle cx={centre} cy={centre} r={innerR} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth={3} />
        <circle
          cx={centre} cy={centre} r={innerR} fill="none"
          stroke={rankColor} strokeWidth={3} strokeLinecap="round"
          pathLength={360}
          strokeDasharray={`${accDeg} ${360 - accDeg}`}
          transform={`rotate(-90 ${centre} ${centre})`}
        />
      </svg>
      {RANK_SEGMENTS.map((seg) => {
        const rad = (seg.badgeDeg * Math.PI) / 180;
        const x = 50 + 49 * Math.sin(rad);
        const y = 50 - 49 * Math.cos(rad);
        const reached = displayAccuracy / 100 >= seg.start && (seg.grade !== 'D' || displayAccuracy > 0);
        return (
          <span
            key={seg.grade}
            className="absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full px-1 font-black text-black/70 transition-opacity duration-200"
            style={{
              left: `${x}%`, top: `${y}%`,
              height: 'min(18px, 2.6vh)', minWidth: 'min(26px, 3.6vh)', fontSize: 'min(10px, 1.5vh)',
              backgroundColor: seg.color, opacity: reached ? 1 : 0.3,
            }}
          >
            {seg.grade}
          </span>
        );
      })}
      <motion.span
        initial={false}
        animate={{ opacity: gradeShown ? 1 : 0, scale: gradeShown ? 1 : 1.3 }}
        transition={LAZER_SPRING_SOFT}
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 font-bold leading-none"
        style={{
          fontFamily: '"Space Grotesk", sans-serif',
          fontSize: 'min(88px, 10.5vh)',
          color: rankColor,
          textShadow: `0 0 24px ${rankColor}66, 0 2px 10px rgba(0,0,0,0.55)`,
        }}
      >
        {grade}
      </motion.span>
    </div>
  );
}

export default function ResultsScreen({
  scoreState,
  beatmap,
  playHistory = [],
  currentMods,
  hitErrors,
  sessionStatsRecordId,
  playerName,
  onRetry,
  onWatchReplay,
  onBack,
  onBackToHistory,
  onDeleteRecord,
}: ResultsScreenProps) {
  const mapRecords = useMemo(() => {
    const baseId = beatmap.id.includes('_converted_')
      ? beatmap.id.split('_converted_')[0]
      : beatmap.id;
    return playHistory.filter(
      (r) =>
        !r.failed &&
        (r.beatmapId === beatmap.id ||
          (baseId && r.beatmapId === baseId) ||
          (beatmap.catalogMapId && r.catalogMapId === beatmap.catalogMapId) ||
          (beatmap.beatmapHash && r.beatmapHash === beatmap.beatmapHash) ||
          (beatmap.chartRevisionId && r.chartRevisionId === beatmap.chartRevisionId)),
    );
  }, [playHistory, beatmap.id, beatmap.catalogMapId, beatmap.beatmapHash, beatmap.chartRevisionId]);

  const rankedRecords = useMemo(
    () =>
      [...mapRecords].sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.accuracy !== a.accuracy) return b.accuracy - a.accuracy;
        return (b.timestamp || 0) - (a.timestamp || 0);
      }),
    [mapRecords],
  );

  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);
  /* lazer StatisticsPanel visibility: toggled by clicking the already-expanded
   * panel (ScorePanel.PostExpandAction), Enter, or closed with Esc/Back. */
  const [statsOpen, setStatsOpen] = useState(false);
  const panelListRef = useRef<HTMLDivElement | null>(null);
  const expandedPanelRef = useRef<HTMLElement | null>(null);
  /* Mouse drag scrolling for the panel list (lazer scroll container drag):
   * drag moves the list, release carries momentum, and dragging past either
   * end is resisted and limited before springing back. */
  const dragRef = useRef({ down: false, startX: 0, startScroll: 0, lastX: 0, lastT: 0, vel: 0, moved: 0 });
  const dragMovedRef = useRef<{ time: number; moved: number }>({ time: 0, moved: 0 });
  const momentumRef = useRef(0);
  const [overscrollX, setOverscrollX] = useState(0);
  const [isDraggingList, setIsDraggingList] = useState(false);

  const activeRecord = useMemo(() => {
    if (selectedRecordId) return mapRecords.find((r) => r.id === selectedRecordId) || null;
    if (scoreState.recordId) {
      const matchById = mapRecords.find((r) => r.id === scoreState.recordId);
      if (matchById) return matchById;
    }
    return null;
  }, [selectedRecordId, mapRecords, scoreState]);

  const activeScoreState = activeRecord ? activeRecord.scoreState : scoreState;
  // Derived statistics are session-only: they render from the just-finished
  // live/watch `scoreState` prop, never from a stored/imported record. Viewing
  // a history result clears `sessionStatsRecordId` in App, so those panels
  // fall back to the "watch the replay" prompt.
  const hasSessionStats = Boolean(
    sessionStatsRecordId
    && (activeRecord ? activeRecord.id === sessionStatsRecordId : scoreState.recordId === sessionStatsRecordId),
  );
  const derivedScoreState = hasSessionStats ? scoreState : null;
  const activeMods = activeRecord ? activeRecord.mods : currentMods || undefined;
  const { score, maxCombo, accuracy } = activeScoreState;
  const scoreReveal = useScoreReveal(accuracy, score, activeRecord?.id ?? scoreState.recordId ?? 'current');
  const gradeChar = computeGradeFromScoreState(activeScoreState);

  const isNewRecord = useMemo(() => {
    if (activeScoreState.isAutoplay || (activeMods && activeMods.includes('AT'))) return false;
    if (mapRecords.length <= 1) return true;
    const otherScores = mapRecords
      .filter((r) => r.id !== (activeRecord?.id || scoreState.recordId))
      .map((r) => r.score);
    if (otherScores.length === 0) return true;
    return score >= Math.max(...otherScores);
  }, [mapRecords, activeRecord, scoreState.recordId, score, activeScoreState.isAutoplay, activeMods]);

  const penarStarRating =
    derivedScoreState?.penar &&
    typeof derivedScoreState.penar.starRating === 'number' &&
    Number.isFinite(derivedScoreState.penar.starRating) &&
    derivedScoreState.penar.starRating >= 0
      ? derivedScoreState.penar.starRating
      : null;
  const starRating = penarStarRating ?? resolveStarRating(beatmap, getSpeedMultiplier(activeMods));
  const totalJudgements = countMapJudgements(beatmap.notes);
  const displayName = (activeRecord?.username && activeRecord.username !== 'guest-local' ? activeRecord.username : activeRecord?.playedBy?.trim()) || playerName?.trim() || 'Guest';
  const isJustFinished = !onBackToHistory;
  const playedAt = activeRecord?.timestamp ?? null;

  const judgements = JUDGEMENT_ORDER.map((type) => ({
    type,
    name: JUDGEMENT_UPPERCASE_NAMES[type],
    count:
      type === 'perfect'
        ? activeScoreState.perfectCount
        : type === 'great'
          ? activeScoreState.greatCount
          : type === 'good'
            ? activeScoreState.goodCount
            : type === 'ok'
              ? activeScoreState.okCount
              : type === 'meh'
                ? activeScoreState.mehCount
                : activeScoreState.missCount,
    color: JUDGEMENT_COLORS[type].color,
  }));

  const activeRank = activeRecord ? rankedRecords.findIndex((r) => r.id === activeRecord.id) + 1 : 0;
  const columnRows = buildColumnJudgementRows(derivedScoreState?.columnJudgements ?? [], beatmap.keyCount);
  const hasColumnData = columnRows.some((r) => r.total > 0);
  const hasProgressionData = Boolean(derivedScoreState?.progressionSamples && derivedScoreState.progressionSamples.length >= 2);

  /* lazer ScorePanel.OnClick: contracted click expands (focuses) the panel;
   * clicking the already-expanded panel fires PostExpandAction, which toggles
   * the StatisticsPanel. Selecting a different panel re-attaches the expanded
   * panel, so statistics close. */
  const draggedJustNow = () => Date.now() - dragMovedRef.current.time < 120 && dragMovedRef.current.moved > 6;

  const handleContractedClick = (run: PlayHistoryRecord) => {
    if (draggedJustNow()) return;
    setStatsOpen(false);
    setSelectedRecordId(run.id);
  };
  const handleExpandedClick = () => {
    if (draggedJustNow()) return;
    setStatsOpen((open) => !open);
  };

  const hasTimingData = Boolean(
    hasSessionStats && hitErrors && hitErrors.length >= 2,
  );
  const averageHitError = useMemo(() => {
    if (!hasTimingData || !hitErrors || hitErrors.length === 0) return null;
    const finite = hitErrors.filter((e) => Number.isFinite(e));
    if (finite.length === 0) return null;
    return finite.reduce((sum, e) => sum + e, 0) / finite.length;
  }, [hasTimingData, hitErrors]);

  /* lazer ScorePanelList: keep the expanded panel centred in the list.
   * Scroll only the list itself: scrollIntoView would also scroll every
   * scrollable ancestor (the full-screen results shell, app viewport and
   * root), shifting the background and footer left and leaving empty
   * space on the right after the statistics panel closes. */
  useEffect(() => {
    if (statsOpen) return;
    const el = expandedPanelRef.current;
    const list = panelListRef.current;
    if (!el || !list) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const centreInList = () => {
      const listRect = list.getBoundingClientRect();
      const panelRect = el.getBoundingClientRect();
      const left = resolveCenteredPanelScrollLeft(
        list.scrollLeft,
        panelRect.left - listRect.left,
        panelRect.width,
        list.clientWidth,
        list.scrollWidth - list.clientWidth,
      );
      list.scrollTo({ left, behavior: reduced ? 'auto' : 'smooth' });
    };
    centreInList();
    if (reduced) return;
    /* Side panels spring back to full width after statistics close, which
     * moves the expanded panel; re-centre once in the settled layout. */
    const settleTimer = window.setTimeout(centreInList, 500);
    return () => window.clearTimeout(settleTimer);
  }, [activeRecord?.id, statsOpen]);

  const cancelMomentum = () => {
    if (momentumRef.current) cancelAnimationFrame(momentumRef.current);
    momentumRef.current = 0;
  };

  const onPanelListPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (statsOpen || e.button !== 0) return;
    const el = panelListRef.current;
    if (!el) return;
    cancelMomentum();
    dragRef.current = { down: true, startX: e.clientX, startScroll: el.scrollLeft, lastX: e.clientX, lastT: performance.now(), vel: 0, moved: 0 };
    setIsDraggingList(true);
    const onWinMove = (ev: PointerEvent) => onPanelListPointerMove(ev);
    const onWinUp = () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinUp);
      window.removeEventListener('pointercancel', onWinUp);
      endPanelDrag();
    };
    window.addEventListener('pointermove', onWinMove);
    window.addEventListener('pointerup', onWinUp);
    window.addEventListener('pointercancel', onWinUp);
  };

  const onPanelListPointerMove = (e: { clientX: number }) => {
    const drag = dragRef.current;
    const el = panelListRef.current;
    if (!drag.down || !el) return;
    const dx = e.clientX - drag.startX;
    drag.moved = Math.max(drag.moved, Math.abs(dx));
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastT);
    drag.vel = (e.clientX - drag.lastX) / dt;
    drag.lastX = e.clientX;
    drag.lastT = now;
    const resolved = resolvePanelDragScroll(drag.startScroll, dx, el.scrollWidth - el.clientWidth);
    el.scrollLeft = resolved.scrollLeft;
    setOverscrollX(resolved.overscrollX);
  };

  const endPanelDrag = () => {
    const drag = dragRef.current;
    if (!drag.down) return;
    drag.down = false;
    setIsDraggingList(false);
    if (drag.moved > 6) dragMovedRef.current = { time: Date.now(), moved: drag.moved };
    drag.moved = 0;
    setOverscrollX(0);
    const el = panelListRef.current;
    if (!el) return;
    let velocity = -drag.vel * 16;
    const step = () => {
      if (Math.abs(velocity) < 0.4) { momentumRef.current = 0; return; }
      const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
      const next = el.scrollLeft + velocity;
      if (next <= 0 || next >= maxScroll) {
        el.scrollLeft = Math.max(0, Math.min(maxScroll, next));
        momentumRef.current = 0;
        return;
      }
      el.scrollLeft = next;
      velocity *= 0.94;
      momentumRef.current = requestAnimationFrame(step);
    };
    if (Math.abs(velocity) > 0.4) momentumRef.current = requestAnimationFrame(step);
  };

  const onPanelListWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (statsOpen) return;
    const el = panelListRef.current;
    if (!el) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) el.scrollLeft += e.deltaY;
  };

  /* lazer ScorePanelList.OnKeyDown (Left/Right change SelectedScore),
   * ResultsScreen GlobalAction.Select (Enter toggles statistics) and
   * OnBackButton (Esc closes statistics before leaving the screen). */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && statsOpen) {
        e.preventDefault();
        e.stopPropagation();
        setStatsOpen(false);
        return;
      }
      if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, input, select, textarea, a, [contenteditable]')) return;
        e.preventDefault();
        setStatsOpen((open) => !open);
        return;
      }
      if (statsOpen) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (rankedRecords.length < 2) return;
      const currentIndex = activeRecord ? rankedRecords.findIndex((r) => r.id === activeRecord.id) : -1;
      const nextIndex =
        e.key === 'ArrowRight'
          ? Math.min(rankedRecords.length - 1, currentIndex + 1)
          : Math.max(0, currentIndex - 1);
      if (nextIndex !== currentIndex && rankedRecords[nextIndex]) {
        e.preventDefault();
        setSelectedRecordId(rankedRecords[nextIndex].id);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [statsOpen, rankedRecords, activeRecord]);

  /* Favourite (footer heart) — same storage/key as Song Select. */
  const songKey = useMemo(() => songKeyForBeatmap(beatmap), [beatmap]);
  const [isFavourite, setIsFavourite] = useState<boolean>(() => readFavourites().includes(songKey));
  useEffect(() => {
    setIsFavourite(readFavourites().includes(songKey));
  }, [songKey]);
  const toggleFavourite = () => {
    const next = isFavourite ? readFavourites().filter((k) => k !== songKey) : [...readFavourites(), songKey];
    try {
      localStorage.setItem('rhythm_mania_v1_favorite_songs', JSON.stringify(next));
    } catch {
      /* storage full/blocked: keep in-memory state only */
    }
    setIsFavourite(!isFavourite);
  };

  const formatPlayedOn = (timestamp: number) => {
    try {
      const d = new Date(timestamp);
      return `Played on ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })} ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    } catch {
      return '';
    }
  };

  const renderSideCard = (run: PlayHistoryRecord, rank: number, sideIndex: number) => {
    const runGrade = run.grade;
    const counts: Array<[string, number, string]> = JUDGEMENT_ORDER.map((type) => [
      JUDGEMENT_UPPERCASE_NAMES[type] === 'PERFECT'
        ? 'Perfect'
        : type === 'great'
          ? 'Great'
          : type === 'good'
            ? 'Good'
            : type === 'ok'
              ? 'Ok'
              : type === 'meh'
                ? 'Meh'
                : 'Miss',
      type === 'perfect'
        ? run.scoreState.perfectCount
        : type === 'great'
          ? run.scoreState.greatCount
          : type === 'good'
            ? run.scoreState.goodCount
            : type === 'ok'
              ? run.scoreState.okCount
              : type === 'meh'
                ? run.scoreState.mehCount
                : run.scoreState.missCount,
      JUDGEMENT_COLORS[type].color,
    ]);
    return (
      <motion.button
        key={run.id}
        type="button"
        initial={{ opacity: 0, y: 12 }}
        animate={{ width: statsOpen ? 0 : 130, opacity: statsOpen ? 0 : 1, y: 0 }}
        whileHover={{ y: -4 }}
        whileTap={{ scale: 0.96 }}
        transition={{ ...LAZER_SPRING, delay: statsOpen ? 0 : 0.08 + sideIndex * 0.06 }}
        onClick={() => handleContractedClick(run)}
        aria-hidden={statsOpen}
        tabIndex={statsOpen ? -1 : 0}
        className={`h-[min(385px,64vh)] shrink-0 overflow-hidden rounded-xs bg-[#353535] text-left shadow-[0_10px_30px_rgba(0,0,0,0.5)] hover:bg-[#404040] ${statsOpen ? 'pointer-events-none' : 'cursor-pointer'}`}
      >
       <div className="w-[130px] p-2.5">
        <div className="mb-2 text-center text-[13px] font-bold text-white/90">#{rank}</div>
        <img src="/avatars/preset_01.png" alt="" className="mx-auto h-[64px] w-[64px] rounded-xs object-cover" />
        <div className="mt-2 truncate text-center text-[12px] font-semibold text-white">
          {run.playedBy?.trim() || displayName}
        </div>
        <div className="mt-2 space-y-0.5">
          {counts.map(([label, count]) => (
            <div key={label} className="flex items-center justify-between text-[10px]">
              <span className="text-white/75">{label}</span>
              <span className="font-semibold tabular-nums text-[#e8c15a]">{count.toLocaleString()}</span>
            </div>
          ))}
          <div className="flex items-center justify-between pt-1 text-[10px]">
            <span className="text-white/75">Max Combo</span>
            <span className="font-semibold tabular-nums text-[#e8c15a]">x{run.maxCombo.toLocaleString()}</span>
          </div>
          <div className="flex items-center justify-between text-[10px]">
            <span className="text-white/75">Accuracy</span>
            <span className="font-semibold tabular-nums text-[#e8c15a]">{run.accuracy.toFixed(2)}%</span>
          </div>
        </div>
        <div className="mt-2 border-t border-white/10 pt-2 text-center">
          <div className="text-[15px] font-semibold tabular-nums text-white">{run.score.toLocaleString()}</div>
          <span
            className="mt-1 inline-flex min-w-[26px] items-center justify-center rounded-full px-1.5 py-px text-[10px] font-black text-black/70"
            style={{ backgroundColor: rankColorFor(runGrade) }}
          >
            {runGrade}
          </span>
        </div>
       </div>
      </motion.button>
    );
  };

  /* lazer ExpandedScorePanel: 360px wide. Clicking it when already
   * expanded fires PostExpandAction (statistics toggle). */
  const expandedPanel = (
    <motion.main
      ref={expandedPanelRef}
      layout
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      whileHover={{ scale: 1.006 }}
      whileTap={{ scale: 0.985 }}
      transition={LAZER_SPRING_SOFT}
      onClick={handleExpandedClick}
      role="button"
      tabIndex={0}
      aria-expanded={statsOpen}
      className={`relative w-[min(360px,calc(100vw-2.5rem))] shrink-0 cursor-pointer rounded-xs bg-gradient-to-b from-[#555] to-[#333] px-4 pt-9 pb-3 shadow-[0_20px_60px_rgba(0,0,0,0.65)] ${statsOpen ? 'mx-0' : 'mx-[15px]'}`}
    >
              <img
                src="/avatars/preset_01.png"
                alt=""
                className="absolute left-1/2 top-0 h-[72px] w-[72px] -translate-x-1/2 -translate-y-1/2 rounded-xs object-cover shadow-lg"
              />
              <div className="truncate text-center text-[14px] font-semibold text-white">{displayName}</div>
              {activeRank > 0 && <div className="mt-0.5 text-center text-[11px] font-semibold text-white/50">#{activeRank} local</div>}

              <h2 className="mt-3 truncate text-center text-[18px] font-semibold text-white" style={{ fontFamily: '"Space Grotesk", sans-serif' }}>
                {beatmap.title}
              </h2>
              <div className="truncate text-center text-[12px] font-medium tracking-wide text-white/75 uppercase">{beatmap.artist}</div>

              <div className="mt-1 flex justify-center">
                <GradeRing accuracy={accuracy} displayAccuracy={scoreReveal.displayAccuracy} ringReveal={scoreReveal.ringReveal} gradeShown={scoreReveal.gradeShown} grade={gradeChar} />
              </div>

              <div className="text-center leading-tight font-semibold tabular-nums text-white" style={{ fontFamily: '"Space Grotesk", sans-serif', fontSize: 'clamp(26px, 4.8vh, 40px)' }}>
                {scoreReveal.displayScore.toLocaleString()}
              </div>

              {(activeScoreState.isAutoplay || (activeMods && activeMods.includes('AT'))) ? (
                <div className="mt-1 text-center">
                  <span className="rounded-full bg-sky-500/25 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-sky-300 uppercase">Unranked (Autoplay)</span>
                </div>
              ) : isNewRecord && activeRecord ? (
                <div className="mt-1 text-center">
                  <span className="rounded-full bg-[#88b300] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-white uppercase">New local best</span>
                </div>
              ) : null}

              <div className="mt-2 flex items-center justify-center gap-2">
                <span className="rounded-full bg-[#02b5c3] px-2 py-0.5 text-[12px] font-bold tabular-nums text-black/75">★ {starRating.toFixed(2)}</span>
                <span className="flex h-[20px] w-[20px] items-center justify-center rounded-full bg-white/85 text-[9px] font-black text-black/70">{beatmap.keyCount}K</span>
              </div>
              <div className="mt-1.5 truncate text-center text-[13px] font-semibold text-white">
                {beatmap.creator ? `${beatmap.creator}'s ` : ''}{beatmap.difficulty}
              </div>
              {beatmap.creator && <div className="text-center text-[11px] text-white/55">mapped by {beatmap.creator}</div>}

              {activeMods && activeMods.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center justify-center gap-1">
                  {activeMods.map((m) => (
                    <span key={m} className="rounded-xs bg-[#de31ae]/25 px-1.5 py-0.5 text-[9px] font-black tracking-widest text-[#ff9ed2] uppercase">{m}</span>
                  ))}
                </div>
              )}

              {/* stats bars */}
              <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                {[
                  { label: 'ACCURACY', value: `${scoreReveal.displayAccuracy.toFixed(2)}%` },
                  { label: 'MAX COMBO', value: `${maxCombo.toLocaleString()}`, suffix: `/${totalJudgements.toLocaleString()}` },
                  { label: 'PENAR', value: formatPenar(activeScoreState.penar), id: 'results-penar-value' },
                ].map((stat) => (
                  <div key={stat.label}>
                    <div className="rounded-xs bg-black/35 px-1 py-0.5 text-[9px] font-bold tracking-widest text-white/60">{stat.label}</div>
                    <div id={stat.id} className="mt-1 text-[16px] font-semibold tabular-nums text-white">
                      {stat.value}
                      {stat.suffix && <span className="text-[11px] text-white/55">{stat.suffix}</span>}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2">
                {judgements.map((j) => (
                  <div key={j.type} className="text-center">
                    <div className="rounded-xs bg-black/35 px-1 py-0.5 text-[9px] font-bold tracking-widest" style={{ color: j.color }}>{j.name}</div>
                    <div className="mt-0.5 text-[15px] font-medium tabular-nums text-white">{j.count.toLocaleString()}</div>
                  </div>
                ))}
              </div>

              {playedAt && <div className="mt-3 text-center text-[11px] text-white/45">{formatPlayedOn(playedAt)}</div>}
    </motion.main>
  );

  const sanitizedBg = beatmap.bgUrl ? sanitizeCssUrl(beatmap.bgUrl) : '';

  return (
    <div
      id="results-screen-container"
      className="absolute inset-0 flex flex-col overflow-hidden bg-zinc-950 text-slate-100 select-none"
    >
      {sanitizedBg ? (
        <div
          className="pointer-events-none absolute inset-0 z-0 scale-105 bg-cover bg-center opacity-30 blur-[10px]"
          style={{ backgroundImage: `url("${sanitizedBg}")` }}
        />
      ) : (
        <div className="pointer-events-none absolute inset-0 z-0 opacity-60">
          <TriangleField />
        </div>
      )}
      <div className={`pointer-events-none absolute inset-0 z-0 transition-colors duration-300 ${statsOpen ? 'bg-black/70' : 'bg-black/55'}`} />

      {/* lazer ScorePanelList: one score-ordered horizontal row. The expanded
       * panel stays in flow; clicking it spills StatisticsPanel out to its
       * right while the contracted panels fade/collapse away. */}
      <div className="relative z-10 flex w-full min-w-0 flex-1 flex-col overflow-hidden">
        <div
          ref={panelListRef}
          onPointerDown={onPanelListPointerDown}
          onWheel={onPanelListWheel}
          className={`flex w-full min-w-0 flex-1 overflow-x-auto overflow-y-hidden [touch-action:pan-y] ${isDraggingList ? 'cursor-grabbing' : 'cursor-grab'}`}
        >
         <motion.div
          animate={{ x: overscrollX }}
          transition={isDraggingList ? { type: 'tween', duration: 0.08 } : LAZER_SPRING}
          style={{ paddingLeft: statsOpen ? 'clamp(20px, 6vw, 96px)' : undefined }}
          className={`flex min-h-full w-max min-w-full items-center gap-[5px] px-5 pt-9 pb-3 transition-[padding] duration-500 ${statsOpen ? 'justify-start' : 'justify-center'}`}
         >
          {!activeRecord && expandedPanel}
          {rankedRecords.map((run) => {
            const rank = rankedRecords.indexOf(run) + 1;
            return run.id === activeRecord?.id ? (<React.Fragment key={run.id}>{expandedPanel}</React.Fragment>) : renderSideCard(run, rank, rank);
          })}

          {statsOpen && (
            <motion.aside
              initial={{ opacity: 0, x: 90 }}
              animate={{ opacity: 1, x: 0 }}
              transition={LAZER_SPRING}
              className="h-full w-[min(560px,calc(100vw-420px))] min-w-[300px] shrink-0 overflow-y-auto pr-1 pl-[15px]"
              aria-label="Score statistics"
            >
              <div className="mx-auto max-w-[560px] space-y-8 py-2">
                <section>
                  <h3 className="text-[14px] font-semibold text-white">Performance Breakdown</h3>
                  <div className="mt-2">
                    {[
                      { label: 'PENAR', value: formatPenar(derivedScoreState?.penar ?? null) },
                      { label: 'Star Rating', value: `★ ${starRating.toFixed(2)}` },
                      { label: 'Accuracy', value: `${accuracy.toFixed(2)}%` },
                      { label: 'Max Combo', value: `${maxCombo.toLocaleString()} / ${totalJudgements.toLocaleString()}` },
                      { label: 'Combo Breaks', value: derivedScoreState?.comboBreakCount != null ? String(derivedScoreState.comboBreakCount) : '—' },
                      { label: 'Misses', value: activeScoreState.missCount.toLocaleString() },
                      { label: 'Total Hits', value: judgements.reduce((sum, j) => sum + j.count, 0).toLocaleString() },
                      { label: 'Keys', value: `${beatmap.keyCount}K` },
                      { label: 'Mods', value: activeMods && activeMods.length > 0 ? activeMods.join(', ') : 'None' },
                    ].map((row) => (
                      <div key={row.label} className="flex items-center justify-between border-b border-white/8 py-1.5 text-[13px]">
                        <span className="text-white/65">{row.label}</span>
                        <span className="font-semibold tabular-nums text-white">{row.value}</span>
                      </div>
                    ))}
                  </div>
                </section>

                <section>
                  <h3 className="text-[14px] font-semibold text-white">Timing Distribution</h3>
                  {hasTimingData && hitErrors ? (
                    <>
                      <HitErrorGraph errors={hitErrors} unstableRate={derivedScoreState?.unstableRate ?? null} />
                      <div className="mt-2">
                        {[
                          { label: 'Average Hit Error', value: averageHitError != null ? `${averageHitError >= 0 ? '+' : ''}${averageHitError.toFixed(1)}ms` : '—' },
                          { label: 'Unstable Rate', value: derivedScoreState?.unstableRate != null ? derivedScoreState.unstableRate.toFixed(1) : '—' },
                        ].map((row) => (
                          <div key={row.label} className="flex items-center justify-between border-b border-white/8 py-1.5 text-[13px]">
                            <span className="text-white/65">{row.label}</span>
                            <span className="font-semibold tabular-nums text-white">{row.value}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="mt-3">
                      <p className="text-[13px] text-white/55">Extended statistics are only available after watching a replay!</p>
                      {onWatchReplay && activeRecord && activeRecord.replayFrames && activeRecord.replayFrames.length > 0 && (
                        <button
                          id="results-stats-watch-replay-btn"
                          type="button"
                          onClick={async () => {
                            setReplayError(null);
                            const result = await onWatchReplay(activeRecord);
                            if (result && !result.success) setReplayError(result.error || 'Replay playback could not be started.');
                          }}
                          className="mt-3 flex h-[44px] cursor-pointer items-center gap-2 rounded-xs bg-white/10 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-white/15 active:scale-95"
                        >
                          <Video className="h-4 w-4" />
                          Watch replay
                        </button>
                      )}
                    </div>
                  )}
                </section>

                {hasColumnData && (
                  <section>
                    <h3 className="text-[14px] font-semibold text-white">Per-column Judgements</h3>
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-[12px] tabular-nums">
                        <thead>
                          <tr className="border-b border-white/10 text-left">
                            <th className="py-1 pr-2 font-semibold text-white/55">Lane</th>
                            {JUDGEMENT_ORDER.map((type) => (
                              <th key={type} className="px-1 py-1 text-right font-semibold" style={{ color: JUDGEMENT_COLORS[type].color }}>
                                {JUDGEMENT_UPPERCASE_NAMES[type]}
                              </th>
                            ))}
                            <th className="py-1 pl-1 text-right font-semibold text-white/55">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {columnRows.map((row) => (
                            <tr key={row.column} className="border-b border-white/8">
                              <td className="py-1 pr-2 font-semibold text-white">{row.column + 1}</td>
                              <td className="px-1 py-1 text-right text-white/85">{row.perfectCount.toLocaleString()}</td>
                              <td className="px-1 py-1 text-right text-white/85">{row.greatCount.toLocaleString()}</td>
                              <td className="px-1 py-1 text-right text-white/85">{row.goodCount.toLocaleString()}</td>
                              <td className="px-1 py-1 text-right text-white/85">{row.okCount.toLocaleString()}</td>
                              <td className="px-1 py-1 text-right text-white/85">{row.mehCount.toLocaleString()}</td>
                              <td className="px-1 py-1 text-right text-white/85">{row.missCount.toLocaleString()}</td>
                              <td className="py-1 pl-1 text-right font-semibold text-white">{row.total.toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {hasProgressionData && (
                  <section>
                    <h3 className="text-[14px] font-semibold text-white">Score Progression</h3>
                    <div className="mt-2">
                      <ScoreProgressionGraph samples={derivedScoreState?.progressionSamples} />
                    </div>
                  </section>
                )}
              </div>
            </motion.aside>
          )}
         </motion.div>
        </div>
      </div>

      {/* Footer */}
      <footer className="relative z-20 flex min-h-[64px] w-full shrink-0 flex-wrap items-center gap-2 bg-[#1f1f21]/95 py-2 pr-3 pl-0 sm:pr-4">
        <button
          id="results-select-btn"
          type="button"
          onClick={onBack}
          className="flex h-[50px] min-w-[94px] cursor-pointer items-center justify-center gap-1 rounded-l-none rounded-r-xs bg-[#e91e8a] px-4 text-[15px] font-medium text-white shadow-md transition-[filter] hover:brightness-110 active:scale-95"
        >
          <span className="flex items-center gap-1">
            <ChevronLeft className="h-[18px] w-[18px]" strokeWidth={2.4} />
            back
          </span>
        </button>

        {onBackToHistory && (
          <button
            type="button"
            onClick={onBackToHistory}
            className="h-[44px] cursor-pointer rounded-xs bg-white/10 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-white/15"
          >
            History
          </button>
        )}

        <div className="mx-auto flex flex-wrap items-center justify-center gap-2">
          {isJustFinished && (
            <>
              <button
                id="results-retry-btn"
                type="button"
                onClick={onRetry}
                className="flex h-[50px] min-w-[108px] cursor-pointer items-center justify-center gap-1.5 rounded-xs bg-white/10 px-3 text-[13px] font-semibold text-white transition-colors hover:bg-white/20 active:scale-95"
              >
                <RotateCcw className="h-4 w-4" />
                Retry
              </button>
              {onWatchReplay && activeRecord && activeRecord.replayFrames && activeRecord.replayFrames.length > 0 && (
                <button
                  id="results-watch-replay-btn"
                  type="button"
                  onClick={async () => {
                    setReplayError(null);
                    const result = await onWatchReplay(activeRecord);
                    if (result && !result.success) setReplayError(result.error || 'Replay playback could not be started.');
                  }}
                  className="flex h-[50px] min-w-[108px] cursor-pointer items-center justify-center gap-1.5 rounded-xs bg-white/10 px-3 text-[13px] font-semibold text-white transition-colors hover:bg-white/20 active:scale-95"
                >
                  <Video className="h-4 w-4" />
                  Replay
                </button>
              )}
            </>
          )}

          <button
            id="results-export-btn"
            type="button"
            title={activeRecord ? 'Export this run as a replay file' : 'No saved run to export'}
            disabled={!activeRecord}
            onClick={() => activeRecord && downloadReplayExport([activeRecord], `${activeRecord.beatmapArtist} - ${activeRecord.beatmapTitle}`, { beatmaps: [beatmap] })}
            className="flex h-[50px] w-[288px] max-w-[52vw] cursor-pointer items-center justify-center gap-2 rounded-xs bg-[#88b300] text-white shadow-md transition-[filter] hover:brightness-110 active:scale-[0.98] disabled:cursor-default disabled:opacity-40"
          >
            <Download className="h-5 w-5" />
            <Check className="h-4 w-4 -ml-1" strokeWidth={3} />
          </button>

          <button
            type="button"
            title="Coming soon"
            aria-disabled="true"
            className="flex h-[48px] w-[48px] cursor-default items-center justify-center rounded-xs bg-white/10 text-white opacity-50"
          >
            <ListMusic className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={toggleFavourite}
            title={isFavourite ? 'Remove from favourites' : 'Add to favourites'}
            className="flex h-[48px] w-[48px] cursor-pointer items-center justify-center rounded-xs bg-white/10 text-white transition-colors hover:bg-white/15 active:scale-95"
          >
            <Heart className={`h-5 w-5 ${isFavourite ? 'fill-[#e91e8a] text-[#e91e8a]' : ''}`} />
          </button>

          {onDeleteRecord && (
            <button
              id="results-delete-btn"
              type="button"
              disabled={!activeRecord}
              title="Delete this play record from your history"
              onClick={() => {
                if (!activeRecord) return;
                if (!showConfirmDelete) {
                  setShowConfirmDelete(true);
                  setTimeout(() => setShowConfirmDelete(false), 3000);
                } else {
                  onDeleteRecord(activeRecord.id);
                  setSelectedRecordId(null);
                  setShowConfirmDelete(false);
                }
              }}
              className={`flex h-[48px] cursor-pointer items-center justify-center gap-1.5 rounded-xs px-3 text-[12px] font-semibold active:scale-95 disabled:cursor-default disabled:opacity-30 ${
                showConfirmDelete ? 'bg-[#aa1b27] text-white' : 'bg-white/10 text-white/75 hover:bg-white/15'
              }`}
            >
              <Trash2 className="h-4 w-4" />
              <span className="hidden sm:inline">{showConfirmDelete ? 'Confirm?' : 'Delete'}</span>
            </button>
          )}
        </div>
      </footer>

      {replayError && (
        <div className="absolute bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-xs border border-rose-500 bg-rose-950 px-4 py-2 font-mono text-xs text-rose-200 shadow-2xl">
          {replayError}
        </div>
      )}
    </div>
  );
}
