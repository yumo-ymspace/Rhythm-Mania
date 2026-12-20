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

import React, { useState, useEffect, useLayoutEffect, useCallback, useRef } from 'react';
import { MainMenu } from './screens/menu/mainMenu';
import SettingsScreen from './screens/menu/settings/settingsScreen';
import PlayHistoryScreen from './screens/postplay/playHistoryScreen';
import OnlineBeatmapCatalog from './screens/menu/onlineBeatmapCatalog';
import { type GameScreen, type GameSettings, type Beatmap, type ScoreState, type ReplayFrame, type PlayHistoryRecord } from './types';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import SongSelect from './screens/menu/songSelect';
import GameplayScreen from './gameplay/mania/gameplayScreen';
import ResultsScreen from './screens/postplay/results/resultsScreen';
import JSZip from 'jszip';
import { storageManager } from './utils/storage/storageManager';
import { parseBeatmap } from './utils/beatmaps/beatmapParser';
import { preloadBeatmapBackgrounds, unpackBeatmap } from './utils/beatmaps/unpackHelper';
import { sanitizeSettings, sanitizeHistoryRecord, sanitizeCssUrl, MAX_COMPRESSED_SIZE_BYTES, validateZipLimits, createZipExtractionBudget, decodeBoundedUtf8 } from './utils/ui-support/securityLimits';
import { createPlayHistoryRecord, migrateAndNormalizeBeatmaps, computeBeatmapHash, findMatchingBeatmap, getBeatmapRhythmManiaIdentity, getRecordRhythmManiaIdentity, normalizeBeatmapStatus, persistPlayHistory, PLAY_HISTORY_STORAGE_KEY } from './utils/replays/replayManager';
import { LAZER_HOLD_RULES_VERSION } from './gameplay/mania/ruleset/holdNote';
import { applyBeatmapMods } from './gameplay/mania/ruleset/beatmapMods';
import { extractZipEntry } from './utils/beatmaps/zipResolver';
import { AssetLifecycleManager } from './utils/media/assetLifecycle';
import { computeChecksum, inferChecksumAlgorithm } from './utils/beatmaps/checksum';
import {
  fetchOfficialChartsForSet,
  fetchOfficialSetStatus,
  findOfficialChartByChecksum,
  officialChartRevisionId,
} from './utils/beatmaps/mirrorStarRatings';
import { FullscreenManager } from './utils/media/fullscreenManager';
import { previewPlayer } from './audio/previewPlayer';
import { playClickSound } from './audio/menuSounds';
import { menuMusic, warmMenuMusic } from './audio/menuMusic';
import type { PreparedLaunchTrack } from './utils/media/launchMenuTrack';
import { findLaunchMenuTrackMap } from './utils/media/launchMenuTrack';
import LoadingScreen from './screens/boot/loadingScreen';
import { downloadBeatmapsetArchive, searchOsuBeatmapSetId } from './utils/beatmaps/osuTokenManager';
import { verifyRecordWithCatboy, type CatboyBeatmapLookup } from './utils/beatmaps/catboyIdLookup';
import type { ReplayImportProgressEvent, ReplayImportResolutionResult } from './utils/replays/replayTransfer';
import { applyCatalogRestamp, deriveSourceSetId, planCatalogRestamps, type RestampableMap } from './utils/beatmaps/catalogRescan';
import { convertCatalogMapToLocal, type CatalogUpdateCandidate } from './utils/beatmaps/catalogUpdates';
import { resolveSkinTheme } from './gameplay/mania/playfield/skins/skinTheme';
import { cssColorToHex, parseCssColor } from './gameplay/mania/playfield/helpers/cssColor';
import { applyLazerChrome, ComingSoonNotificationStack, LazerDebugSmoke, LazerToolbar, NowPlayingPanel, TriangleField, updateRmUnit, type LazerNotification, useComingSoonToasts } from './screens/global/index';
import { canUseNowPlaying, clampSeekTarget, pickAdjacentIndex, resolveNowPlayingDisplayTrack, resolveNowPlayingTrack, resolvePreviewMenuHandoff, shouldRestartTrack, type NowPlayingTrack, type PreviewMenuHandoff } from './utils/media/nowPlaying';
import type { LazerMenuPhase } from './screens/menu/mainMenu';
import GlobalFpsOverlay from './screens/global/globalFpsOverlay';
import SmallScreenGate from './screens/global/smallScreenGate';


const PAGE_TRANSITION_VARIANTS = {
  initial: { opacity: 0 },
  animate: { opacity: 1, transition: { duration: 0.12, ease: [0.22, 1, 0.36, 1] } },
  exit: { opacity: 0, transition: { duration: 0 } }
} satisfies Variants;

const LOCAL_STORAGE_SETTINGS_KEY = 'rhythm_mania_v1_settings';
const LOCAL_STORAGE_CUSTOM_MAPS_KEY = 'rhythm_mania_v1_custom_maps';

import { DEFAULT_SETTINGS, HISTORY_LIMIT_UNLIMITED } from './utils/settings/defaultSettings';

type AppRoute = {
  screen: GameScreen;
};

function isRemovedProfilePath(pathname: string): boolean {
  return pathname === '/profile' || pathname.startsWith('/profile/');
}

function isRemovedSettingsPath(pathname: string): boolean {
  return pathname === '/settings';
}

/** Effective output level for the game launch menu song. */
function launchMusicLevel(s: GameSettings): number {
  const slider = Number.isFinite(s.launchMusicVolume) ? s.launchMusicVolume : 0.1;
  return s.musicVolume * slider * s.masterVolume;
}

/** Parsed maps only carry raw art filenames until unpacked — only pass
    through URLs the panel can actually load (cache blobs win separately). */
function usableArtUrl(url: string | undefined): string {
  if (!url) return '';
  if (
    url.startsWith('blob:') ||
    url.startsWith('data:') ||
    url.startsWith('/') ||
    /^https?:\/\//i.test(url)
  ) {
    return url;
  }
  return '';
}

function resolveRoute(pathname: string): AppRoute {
  const paths: Record<string, GameScreen> = {
    '/select': 'select',
    '/play': 'play',
    '/results': 'results',
    '/history': 'history',
  };
  return {
    screen: paths[pathname] || 'menu',
  };
}

export default function App() {
  const [path, setPath] = useState<string>(() => typeof window !== 'undefined' ? window.location.pathname : '/');
  const initialRoute = resolveRoute(typeof window !== 'undefined' ? window.location.pathname : '/');
  const [currentScreen, setCurrentScreen] = useState<GameScreen>(initialRoute.screen);
  const [selectedBeatmap, setSelectedBeatmap] = useState<Beatmap | null>(null);
  const customMapsRef = useRef<Beatmap[]>([]);
  const currentScreenRef = useRef<GameScreen>(initialRoute.screen);
  currentScreenRef.current = currentScreen;
  /** Latest Song Select preview identity, for the menu handoff capture. */
  const previewSnapshotRef = useRef<{ id: string; audioUrl?: string | undefined } | null>(null);
  /** Preview adopted by the menu on Song Select -> menu, consumed once. */
  const menuHandoffRef = useRef<PreviewMenuHandoff | null>(null);
  /** Menu track transferred into Song Select, consumed after mounting. */
  const [songSelectHandoff, setSongSelectHandoff] = useState<PreviewMenuHandoff | null>(null);
  const [freshSongSelectEntry, setFreshSongSelectEntry] = useState(false);
  const songSelectVisitRef = useRef(false);
  const previewPausedRef = useRef(false);
  const capturePreviewHandoff = useCallback(() => {
    if (menuHandoffRef.current) return;
    const snap = previewSnapshotRef.current;
    const handoff = resolvePreviewMenuHandoff({
      previewMapId: snap?.id ?? null,
      previewSrc: previewPlayer.getCurrentSrc() ?? snap?.audioUrl ?? null,
      isPlaying: previewPlayer.isPlaying(),
      userPaused: previewPausedRef.current,
      currentTimeSec: previewPlayer.getCurrentTime(),
    });
    if (handoff) menuHandoffRef.current = handoff;
  }, []);

  // Song Select can remain mounted during the page transition, so cut its
  // independent HTMLAudio preview before gameplay takes over audio focus.
  useEffect(() => {
    if (currentScreen === 'play') {
      previewPlayer.stopImmediately();
    }
  }, [currentScreen]);

  const navigateToPath = useCallback((href: string) => {
    if (typeof window !== 'undefined' && window.location.pathname !== href) {
      window.history.pushState({}, '', href);
    }
    setPath(href);
  }, []);

  const navigateScreen = useCallback((screen: GameScreen) => {
    // Leaving Song Select for the menu: capture the live preview before
    // Song Select unmounts and stops it, so the menu can adopt the track.
    if (screen === 'menu' && currentScreenRef.current === 'select') capturePreviewHandoff();
    // Entering Song Select transfers the current menu track into the preview
    // player at its live position. A later effect completes the async media
    // handoff after the Song Select map list is mounted.
    if (screen === 'select') {
      const returningFromGameplay = currentScreenRef.current === 'play';
      const isFirstSongSelectEntry = !songSelectVisitRef.current;
      songSelectVisitRef.current = true;
      menuHandoffRef.current = null;
      if (returningFromGameplay) {
        // Gameplay temporarily owns the audio clock. The preview player kept
        // its parked source and pending offset, so let Song Select restore it
        // instead of handing over the unrelated parked menu track.
        setSongSelectHandoff(null);
        setFreshSongSelectEntry(false);
        setShowSettings(false);
        setShowFindBeatmapOverlay(false);
        navigateToPath('/select');
        return;
      }
      const src = menuMusic.getCurrentSrc();
      const mapId = menuChoiceRef.current.mapId;
      const selectedMenuMap = mapId ? customMapsRef.current.find((map) => map.id === mapId) : null;
      if (!isFirstSongSelectEntry && src && mapId && selectedMenuMap) {
        setSongSelectHandoff({
          mapId,
          src,
          positionSec: menuMusic.getCurrentTime(),
          wasPlaying: menuMusic.isPlaying(),
        });
      } else {
        setSongSelectHandoff(null);
      }
    }
    // Overlay state is not URL-backed. Clear it before every route change so
    // a menu overlay cannot travel over gameplay or another screen.
    setShowSettings(false);
    setShowFindBeatmapOverlay(false);
    const href = screen === 'menu' ? '/' : `/${screen}`;
    navigateToPath(href);
  }, [navigateToPath, capturePreviewHandoff]);

  const openSettings = useCallback(() => {
    if (currentScreenRef.current === 'play') return;
    setShowSettings(true);
  }, []);

  const leaveProfilePath = useCallback((screen: GameScreen = 'menu') => {
    navigateScreen(screen);
  }, [navigateScreen]);

  // Listen to popstate for browser back/forward buttons
  useEffect(() => {
    const handlePopState = () => {
      setPath(window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Sync screen from URL path. Retired /profile and /settings routes fall back to the menu.
  useEffect(() => {
    const route = resolveRoute(path);
    // Overlay state is independent from browser history. Reset it whenever
    // the path changes so back/forward cannot reveal a stale global panel on
    // an unrelated screen.
    setShowSettings(false);
    setShowFindBeatmapOverlay(false);
    if (isRemovedProfilePath(path) || isRemovedSettingsPath(path) || ((route.screen === 'play' || route.screen === 'results') && !selectedBeatmap)) {
      setCurrentScreen('menu');
      if (typeof window !== 'undefined' && window.location.pathname === path) {
        window.history.replaceState({}, '', '/');
      }
      if (path !== '/') setPath('/');
      return;
    }
    setCurrentScreen(route.screen);
  }, [path, selectedBeatmap]);

  // Globally intercept local link clicks to enable single-page transitions
  useEffect(() => {
    const handleAnchorClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const anchor = target.closest('a');
      if (anchor) {
        const href = anchor.getAttribute('href');
        if (href && href.startsWith('/')) {
          e.preventDefault();
          window.history.pushState({}, '', href);
          setPath(new URL(href, window.location.origin).pathname);
        }
      }
    };
    document.addEventListener('click', handleAnchorClick);
    return () => document.removeEventListener('click', handleAnchorClick);
  }, []);

  // Global UI click sound: every click that actually lands on an interactive
  // element plays the pre-decoded click.mp3 with a synchronous start(0).
  // Capture phase so overlay stopPropagation() calls never swallow it.
  // Non-interactive background clicks stay silent.
  useEffect(() => {
    const handleClickSound = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const interactive = target.closest(
        'button, a, input, select, textarea, summary, ' +
        '[role="button"], [role="link"], [role="tab"], [role="option"], ' +
        '[role="menuitem"], [role="switch"], [role="checkbox"], [role="radio"]',
      );
      if (!interactive) return;
      if ((interactive as HTMLButtonElement).disabled) return;
      if (interactive.getAttribute('aria-disabled') === 'true') return;
      playClickSound();
    };
    document.addEventListener('click', handleClickSound, true);
    return () => document.removeEventListener('click', handleClickSound, true);
  }, []);
  const { toasts: errorToasts, addToast: addErrorToast, handleClickDismiss: dismissErrorToast } = useComingSoonToasts();
  const [scoreState, setScoreState] = useState<ScoreState | null>(null);
  const [lastHitErrors, setLastHitErrors] = useState<number[] | null>(null);
  // Derived stats (UR, timing graph, per-column, progression) are session-only:
  // set when a live run or a watched replay finishes in this session, cleared
  // when a stored history record is merely viewed.
  const [sessionStatsRecordId, setSessionStatsRecordId] = useState<string | null>(null);
  const [customMaps, setCustomMaps] = useState<Beatmap[]>([]);
  customMapsRef.current = customMaps;
  const [settings, setSettings] = useState<GameSettings>(() => {
    if (typeof window !== 'undefined') {
      try {
        const savedSettingsText = localStorage.getItem('rhythm_mania_v1_settings');
        if (savedSettingsText) {
          const parsed = JSON.parse(savedSettingsText);
          return sanitizeSettings(parsed, DEFAULT_SETTINGS);
        }
      } catch (e) {
        console.warn('Failed reading settings from local storage, fallback applied.');
      }
    }
    return DEFAULT_SETTINGS;
  });
  const [historyBgUrl, setHistoryBgUrl] = useState<string>('');

  // Song Select owns its own backdrop (dim overlay + triangle-field fallback
  // in songSelect.tsx), so 'select' resolves to no unified background here.
  // Rendering the undimmed unified copy underneath it made the Song Select
  // dim ineffective mid-switch (the bright copy showed through the fading
  // dimmed copy, even at 100% dim) and the mismatched geometry (bg-fixed vs
  // scale-105) read as a positional jump on diff/song switches.
  const activeBackgroundUrl = React.useMemo(() => {
    if (currentScreen === 'select') return '';
    if (currentScreen === 'history') return historyBgUrl;
    if (currentScreen === 'results') {
      return selectedBeatmap?.bgUrl || '';
    }
    return '';
  }, [currentScreen, historyBgUrl, selectedBeatmap]);

  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showFindBeatmapOverlay, setShowFindBeatmapOverlay] = useState<boolean>(false);
  const [menuPhase, setMenuPhase] = useState<LazerMenuPhase>('idle');
  const [isNowPlayingOpen, setIsNowPlayingOpen] = useState<boolean>(false);
  // Hover-to-open: hovering the toolbar music button (or the panel itself)
  // opens the bar; leaving both closes it after a short delay unless pinned.
  const [isNowPlayingHoverOpen, setIsNowPlayingHoverOpen] = useState<boolean>(false);
  const nowPlayingHoverTimer = useRef<number | null>(null);
  // Last audible track: the panel keeps showing it frozen instead of ever
  // flashing an empty state while switching songs or when paused.
  const lastNowPlayingTrackRef = useRef<NowPlayingTrack | null>(null);
  // Now Playing bar state: shuffle mode (lazer default on), explicit preview
  // pause (suppresses Song Select autoplay until the next track change), and
  // a poll tick that refreshes progress while the panel is open.
  const [nowPlayingShuffle, setNowPlayingShuffle] = useState<boolean>(true);
  const [nowPlayingPreviewPaused, setNowPlayingPreviewPaused] = useState<boolean>(false);
  const [nowPlayingPausedPosition, setNowPlayingPausedPosition] = useState<{
    src: string;
    seconds: number;
  } | null>(null);
  const [nowPlayingTick, setNowPlayingTick] = useState<number>(0);
  // True from a switch click until the new track is actually audible.
  const [nowPlayingLoading, setNowPlayingLoading] = useState<boolean>(false);
  const nowPlayingLoadingTimer = useRef<number | null>(null);
  const [previewTrack, setPreviewTrack] = useState<{
    id: string; title: string; artist: string; bgUrl?: string | undefined; audioUrl?: string | undefined;
  } | null>(null);
  const songSelectStepRef = useRef<((dir: 1 | -1, shuffle: boolean) => boolean) | null>(null);
  useEffect(() => { previewPausedRef.current = nowPlayingPreviewPaused; }, [nowPlayingPreviewPaused]);
  // Warm the menu player's copy of the preview track so a Home handoff can
  // start buffered at the live position instead of via the slow fallback.
  useEffect(() => {
    const src = previewTrack?.audioUrl;
    if (currentScreen !== 'select' || !src?.startsWith('blob:')) return;
    // Song Select owns the audible preview once a chart has resolved. The
    // menu player remains parked, preserving its position for a later handoff.
    if (menuMusic.isPlaying()) menuMusic.stop();
    void warmMenuMusic(src);
  }, [currentScreen, previewTrack]);
  // Explicit menu-music pause from the Now Playing bar (mirrors lazer
  // MusicController.UserPauseRequested): the menu effect must not auto-resume
  // until the user presses play again.
  const nowPlayingUserPausedRef = useRef(false);
  const lastMenuSrcRef = useRef<string | null>(null);
  const previewTrackIdRef = useRef<string | null>(null);
  // Menu-track background art (blob URL) for the Now Playing panel.
  const [menuTrackArt, setMenuTrackArt] = useState<{ id: string; url: string } | null>(null);
  const menuArtEnsuredRef = useRef<string | null>(null);

  // Performance history states
  const [playHistory, setPlayHistory] = useState<PlayHistoryRecord[]>([]);
  const [historyLimit, setHistoryLimit] = useState<number>(50);
  const [notifications, setNotifications] = useState<LazerNotification[]>([]);
  const dismissedNotificationIdsRef = useRef<Set<string>>(new Set());

  const addNotification = useCallback((title: string, detail: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    setNotifications((prev) => [{ id, title, detail, time: 'just now' }, ...prev].slice(0, 50));
    return id;
  }, []);

  const dismissNotification = useCallback((id: string) => {
    dismissedNotificationIdsRef.current.add(id);
    setNotifications((prev) => prev.filter((notification) => notification.id !== id));
  }, []);

  const clearNotifications = useCallback(() => {
    setNotifications((prev) => {
      for (const notification of prev) dismissedNotificationIdsRef.current.add(notification.id);
      return [];
    });
  }, []);

  const updateNotification = useCallback((id: string, title: string, detail: string) => {
    if (dismissedNotificationIdsRef.current.has(id)) return;
    setNotifications((prev) => prev.map((notification) => notification.id === id
      ? { ...notification, title, detail, time: 'just now', read: false }
      : notification));
  }, []);

  useLayoutEffect(() => {
    if (typeof document !== 'undefined') {
      applyLazerChrome(settings);
    }
  }, [settings]);

  // Keep the fluid --rm-u scale (1366x768 baseline) live across resizes.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    updateRmUnit();
    const onResize = () => updateRmUnit();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [activeReplayRecord, setActiveReplayRecord] = useState<PlayHistoryRecord | null>(null);
  const [downloadingSetIds, setDownloadingSetIds] = useState<number[]>([]);
  const replayLoadGenerationRef = useRef(0);
  const [viewingHistoryResult, setViewingHistoryResult] = useState(false);
  // Tracks whether the user has played a map this browser session. Used to
  // decide whether Song Select should auto-resume the last selected map: only
  // post-gameplay returns auto-select; fresh app loads do not.
  const [hasPlayedThisSession, setHasPlayedThisSession] = useState(false);
  // True once the IndexedDB/legacy map load settles, so launch menu music can
  // resolve the beatmapset-2153231 track against the real installed-song pool.
  const [mapsReady, setMapsReady] = useState(false);
  // The loading screen waits for the bundled Triangles beatmapset to finish
  // checking/downloading before it resolves the startup audio.
  const [startupMapReady, setStartupMapReady] = useState(false);
  // Launch menu music starts from the audio extracted from beatmapset 2153231.
  // Returning to the menu resumes the resolved track.
  const menuChoiceRef = useRef<{ rolled: boolean; mapId: string | null }>({ rolled: false, mapId: null });
  const menuMusicGenRef = useRef(0);
  // Boot gate: the loading screen owns the launch until its start button
  // fires. The click is a real user gesture, so the launch song starts
  // audibly at once instead of fighting browser autoplay policy.
  // The boot loading screen only runs on a fresh root (/) launch. Refreshing
  // or deep-linking into /select or any other page boots straight in.
  const [booted, setBooted] = useState(
    () => typeof window === 'undefined' || window.location.pathname !== '/',
  );

  // Fired synchronously from the start-button click (a real user gesture),
  // so the launch song starts audibly at once. The curtain lifts later via
  // handleBootEntered once the farewell sequence finishes.
  const handleBootStartPressed = useCallback((track: PreparedLaunchTrack) => {
    menuChoiceRef.current = { rolled: Boolean(track.mapId), mapId: track.mapId };
    if (!track.src || !track.mapId) return;
    if (track.mapId && track.bgUrl) {
      menuArtEnsuredRef.current = track.mapId;
      setMenuTrackArt({ id: track.mapId, url: track.bgUrl });
    }
    menuMusic.play(track.src, launchMusicLevel(settings));
  }, [settings]);

  const handleBootEntered = useCallback(() => {
    setBooted(true);
  }, []);

  // Before boot completes, ignore every input outside the loading screen so
  // stray key presses can't trigger menu sounds or navigate behind the black
  // curtain. Capture-phase runs before the menus' own window listeners, and
  // events targeting the loading screen (the start button) stay exempt.
  useEffect(() => {
    if (booted) return;
    const block = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('#boot-loading-screen')) return;
      e.stopPropagation();
      e.preventDefault();
    };
    window.addEventListener('keydown', block, true);
    window.addEventListener('keyup', block, true);
    window.addEventListener('pointerdown', block, true);
    window.addEventListener('pointerup', block, true);
    window.addEventListener('wheel', block, { capture: true, passive: false });
    return () => {
      window.removeEventListener('keydown', block, true);
      window.removeEventListener('keyup', block, true);
      window.removeEventListener('pointerdown', block, true);
      window.removeEventListener('pointerup', block, true);
      window.removeEventListener('wheel', block, { capture: true });
    };
  }, [booted]);

  useEffect(() => {
    menuMusic.setVolume(launchMusicLevel(settings));
  }, [settings]);

  // Resolve a menu-track map's audio (cached blob, parsed URL, or unpack)
  // and start it on the menu player. Shared by the menu effect and the Now
  // Playing random-start.
  const ensureMenuTrackArt = useCallback(async (map: Beatmap) => {
    if (menuArtEnsuredRef.current === map.id) return;
    try {
      await unpackBeatmap(map, false, { backgroundOnly: true });
    } catch {
      /* art is best-effort; audio already plays */
    }
    if (menuChoiceRef.current.mapId !== map.id) return;
    const url = storageManager.lruMediaCache.get(map.id)?.bgUrl || '';
    if (url) menuArtEnsuredRef.current = map.id;
    setMenuTrackArt({ id: map.id, url });
  }, []);

  const playMenuMapTrack = useCallback(async (map: Beatmap, generation: number, volume: number, handoff?: PreviewMenuHandoff | null) => {
    try {
      const cached = storageManager.lruMediaCache.get(map.id);
      let src = cached?.audioUrl || map.audioUrl;
      if (!src) {
        const clone: Beatmap = {
          ...map,
          notes: map.notes ? map.notes.map(n => ({ ...n })) : [],
        };
        await unpackBeatmap(clone);
        const fresh = storageManager.lruMediaCache.get(map.id);
        src = fresh?.audioUrl || clone.audioUrl;
      }
      if (menuMusicGenRef.current !== generation) return;
      if (src) {
        if (handoff) menuMusic.playAt(src, volume, handoff.positionSec);
        else menuMusic.play(src, volume);
      } else {
        menuMusic.stop();
      }
      void ensureMenuTrackArt(map);
      } catch (err) {
        console.warn('Menu music track unpack failed:', err instanceof Error ? err.message : String(err));
        if (menuMusicGenRef.current !== generation) return;
        menuMusic.stop();
      }
  }, [ensureMenuTrackArt]);

  // Browser back/forward bypasses navigateScreen: capture the preview on
  // the select -> menu screen edge here too (declared before the menu
  // music effect so the handoff is ready in the same commit).
  const prevScreenForHandoffRef = useRef<GameScreen>(initialRoute.screen);
  useEffect(() => {
    const prev = prevScreenForHandoffRef.current;
    prevScreenForHandoffRef.current = currentScreen;
    if (prev === 'select' && currentScreen === 'menu') capturePreviewHandoff();
    if (currentScreen === 'select') menuHandoffRef.current = null;
  }, [currentScreen, capturePreviewHandoff]);

  useEffect(() => {
    if (!booted) {
      menuMusic.stop();
      return;
    }
    if (currentScreen === 'select') {
      menuMusicGenRef.current++;
      menuMusic.stop();
      return;
    }
    if (currentScreen === 'play') {
      menuMusicGenRef.current++;
      menuMusic.stop();
      return;
    }
    if (!mapsReady) return;
    // Song Select -> menu handoff (lazer global track): adopt the preview
    // as the menu track at its live position instead of switching back to
    // the launch track. A paused preview stays paused on the menu.
    const handoff = menuHandoffRef.current;
    if (handoff) {
      menuHandoffRef.current = null;
      menuChoiceRef.current = { rolled: true, mapId: handoff.mapId };
      lastMenuSrcRef.current = handoff.src;
      const adopted = customMaps.find(m => m.id === handoff.mapId);
      if (adopted) void ensureMenuTrackArt(adopted);
      if (!handoff.wasPlaying) {
        nowPlayingUserPausedRef.current = true;
        menuMusic.seekPaused(handoff.src, handoff.positionSec);
        return;
      }
      nowPlayingUserPausedRef.current = false;
      if (menuMusic.getCurrentSrc() === handoff.src && menuMusic.isPlaying()) return;
      // Park the position now: if this effect re-runs while the track is
      // still unpacking, the plain resume path below replays from here.
      menuMusic.seekPaused(handoff.src, handoff.positionSec);
      const handoffGeneration = ++menuMusicGenRef.current;
      if (adopted) {
        void playMenuMapTrack(adopted, handoffGeneration, launchMusicLevel(settings), handoff);
      } else {
        menuMusic.playAt(handoff.src, launchMusicLevel(settings), handoff.positionSec);
      }
      return;
    }
    // Explicit pause from the Now Playing bar wins over auto-resume.
    if (nowPlayingUserPausedRef.current) return;
    const volume = launchMusicLevel(settings);

    if (!menuChoiceRef.current.rolled) {
      menuChoiceRef.current.rolled = true;
      const picked = findLaunchMenuTrackMap(customMaps);
      if (!picked) {
        menuChoiceRef.current.mapId = null;
        menuMusic.stop();
        return;
      }
      menuChoiceRef.current.mapId = picked.id;
      const generation = ++menuMusicGenRef.current;
      void playMenuMapTrack(picked, generation, volume);
      return;
    }

    // Upgrade: the bundled fallback only plays because the launch set had
    // not installed yet — switch to the downloaded beatmap once it arrives.
    if (!menuChoiceRef.current.mapId) {
      const arrived = findLaunchMenuTrackMap(customMaps);
      if (arrived) {
        menuChoiceRef.current.mapId = arrived.id;
        const arrivalGeneration = ++menuMusicGenRef.current;
        void playMenuMapTrack(arrived, arrivalGeneration, volume);
        return;
      }
    }

    if (menuMusic.isPlaying()) return;
    const chosenId = menuChoiceRef.current.mapId;
    if (!chosenId) {
      menuMusic.stop();
      return;
    }
    const chosen = customMaps.find(m => m.id === chosenId);
    if (!chosen) {
      menuMusic.stop();
      return;
    }
    const generation = ++menuMusicGenRef.current;
    void playMenuMapTrack(chosen, generation, volume);
  }, [booted, currentScreen, mapsReady, customMaps, settings, playMenuMapTrack]);

  // --- Now Playing bar ------------------------------------------------
  // Leaving Song Select clears an explicit preview pause; only gameplay
  // forces the panel closed — it can be shown on every other screen.
  useEffect(() => {
    if (currentScreen !== 'select') {
      setNowPlayingPreviewPaused(false);
      setNowPlayingPausedPosition(null);
    }
    if (currentScreen === 'play') {
      setIsNowPlayingOpen(false);
      setIsNowPlayingHoverOpen(false);
    }
  }, [currentScreen]);

  const isNowPlayingPanelOpen = isNowPlayingOpen || isNowPlayingHoverOpen;

  const handleNowPlayingHoverChange = useCallback((hovering: boolean) => {
    if (nowPlayingHoverTimer.current !== null) {
      window.clearTimeout(nowPlayingHoverTimer.current);
      nowPlayingHoverTimer.current = null;
    }
    if (hovering) {
      setIsNowPlayingHoverOpen(true);
      return;
    }
    // Leaving button/panel: linger briefly so the cursor can travel between them.
    nowPlayingHoverTimer.current = window.setTimeout(() => {
      nowPlayingHoverTimer.current = null;
      setIsNowPlayingHoverOpen(false);
    }, 250);
  }, []);

  useEffect(() => () => {
    if (nowPlayingHoverTimer.current !== null) {
      window.clearTimeout(nowPlayingHoverTimer.current);
    }
    if (nowPlayingLoadingTimer.current !== null) {
      window.clearTimeout(nowPlayingLoadingTimer.current);
    }
  }, []);

  // "Loading song..." from a switch click until the new track is audible
  // (10s backstop in case a track fails to start). Clears when the audible
  // src differs from the one observed at click time.
  const loadingFromRef = useRef<string | null>(null);
  const markNowPlayingLoading = useCallback((fromSrc: string | null) => {
    loadingFromRef.current = fromSrc;
    setNowPlayingLoading(true);
    if (nowPlayingLoadingTimer.current !== null) {
      window.clearTimeout(nowPlayingLoadingTimer.current);
    }
    nowPlayingLoadingTimer.current = window.setTimeout(() => {
      nowPlayingLoadingTimer.current = null;
      setNowPlayingLoading(false);
    }, 10000);
  }, []);

  const clearNowPlayingLoading = useCallback(() => {
    if (nowPlayingLoadingTimer.current !== null) {
      window.clearTimeout(nowPlayingLoadingTimer.current);
      nowPlayingLoadingTimer.current = null;
    }
    setNowPlayingLoading(false);
  }, []);

  // Progress poll while the panel is open (matches the ~6 Hz mania HUD cadence).
  useEffect(() => {
    if (!isNowPlayingPanelOpen) return;
    const timer = window.setInterval(() => setNowPlayingTick((t) => t + 1), 160);
    return () => window.clearInterval(timer);
  }, [isNowPlayingPanelOpen]);

  // Close on outside pointer-down or Escape (toolbar button is exempt).
  useEffect(() => {
    if (!isNowPlayingPanelOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      const panel = document.getElementById('now-playing-panel');
      const btn = document.getElementById('toolbar-btn-now-playing');
      const target = e.target as Node | null;
      if ((panel && target && panel.contains(target)) || (btn && target && btn.contains(target))) return;
      setIsNowPlayingOpen(false);
      setIsNowPlayingHoverOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      setIsNowPlayingOpen(false);
      setIsNowPlayingHoverOpen(false);
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isNowPlayingPanelOpen]);

  // Song Select reports its selection; a new track clears an explicit pause
  // (lazer track-change restarts playback).
  const handlePreviewTrackChange = useCallback((track: {
    id: string; title: string; artist: string; bgUrl?: string | undefined; audioUrl?: string | undefined;
  } | null) => {
    previewSnapshotRef.current = track ? { id: track.id, audioUrl: track.audioUrl } : null;
    const id = track?.id ?? null;
    if (previewTrackIdRef.current !== id) {
      previewTrackIdRef.current = id;
      setNowPlayingPreviewPaused(false);
      setNowPlayingPausedPosition(null);
    }
    setPreviewTrack(track);
  }, []);

  const handleRegisterSongSelectStep = useCallback((step: (dir: 1 | -1, shuffle: boolean) => boolean) => {
    songSelectStepRef.current = step;
  }, []);

  // Resolve the audible track: Song Select preview wins on /select, otherwise
  // the menu launch track. Sources are gated on actual playback so the panel
  // never advertises a silent track.
  const nowPlayingMenuMap = React.useMemo(() => {
    const id = menuChoiceRef.current.mapId;
    if (!id) return null;
    return customMaps.find((m) => m.id === id) ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customMaps, nowPlayingTick]);
  // Parked (paused) menu tracks still own the panel, like lazer's current
  // track; on Song Select the preview branch below still wins.
  const nowPlayingMenuSrc = currentScreen === 'menu'
    ? menuMusic.getCurrentSrc()
    : (menuMusic.isPlaying() ? menuMusic.getCurrentSrc() : null);
  if (nowPlayingMenuSrc) lastMenuSrcRef.current = nowPlayingMenuSrc;
  const nowPlayingPreviewSrc = currentScreen === 'select' && previewTrack?.audioUrl?.startsWith('blob:')
    ? previewTrack.audioUrl
    : null;
  const nowPlayingTrack: NowPlayingTrack | null = resolveNowPlayingTrack({
    previewMap: currentScreen === 'select' ? previewTrack : null,
    menuMap: nowPlayingMenuMap
      ? {
          title: nowPlayingMenuMap.title,
          artist: nowPlayingMenuMap.artist,
          // Cache-resolved art wins (parsed maps only hold raw filenames
          // until unpacked, which is why the menu background was missing).
          bgUrl: menuTrackArt?.id === nowPlayingMenuMap.id && menuTrackArt.url
            ? menuTrackArt.url
            : usableArtUrl(nowPlayingMenuMap.bgUrl),
        }
      : nowPlayingMenuSrc
        ? { title: 'triangles', artist: '', bgUrl: '' }
        : null,
    menuSrc: nowPlayingMenuSrc,
    previewSrc: nowPlayingPreviewSrc,
  });

  const nowPlayingOwner = nowPlayingTrack?.kind ?? null;
  const nowPlayingPlayer = nowPlayingOwner === 'preview' ? previewPlayer : menuMusic;
  const nowPlayingIsPlaying = nowPlayingOwner ? nowPlayingPlayer.isPlaying() : false;
  const nowPlayingDuration = nowPlayingOwner ? nowPlayingPlayer.getDuration() : 0;
  const liveNowPlayingPosition = nowPlayingOwner ? nowPlayingPlayer.getCurrentTime() : 0;
  const nowPlayingPosition = nowPlayingPausedPosition && nowPlayingTrack?.src === nowPlayingPausedPosition.src
    ? nowPlayingPausedPosition.seconds
    : liveNowPlayingPosition;
  // Song switches never flash an empty state: hold the last audible track.
  if (nowPlayingTrack) lastNowPlayingTrackRef.current = nowPlayingTrack;
  const nowPlayingDisplayTrack = resolveNowPlayingDisplayTrack({
    screen: currentScreen,
    audible: nowPlayingTrack,
    last: lastNowPlayingTrackRef.current,
    resultsMap: selectedBeatmap
      ? {
          title: selectedBeatmap.title,
          artist: selectedBeatmap.artist,
          bgUrl: storageManager.lruMediaCache.get(selectedBeatmap.id)?.bgUrl || usableArtUrl(selectedBeatmap.bgUrl),
          audioUrl: usableArtUrl(selectedBeatmap.audioUrl),
        }
      : null,
  });
  // Transport stays usable with nothing audible: play/next/prev pick and
  // play a random song (menu fallback when no maps are installed).
  const nowPlayingScreenOk = canUseNowPlaying(currentScreen);
  const nowPlayingCanStartRandom = currentScreen === 'menu' || customMaps.length > 0;
  const nowPlayingControlsEnabled = nowPlayingScreenOk && (nowPlayingTrack !== null || nowPlayingCanStartRandom);

  // Clear "Loading song..." once the new track is actually audible.
  useEffect(() => {
    if (!nowPlayingLoading) return;
    if (nowPlayingIsPlaying && nowPlayingTrack && nowPlayingTrack.src !== loadingFromRef.current) {
      clearNowPlayingLoading();
    }
  }, [nowPlayingLoading, nowPlayingIsPlaying, nowPlayingTrack, clearNowPlayingLoading]);

  // Idle transport (first load, nothing playing): pick and play a random
  // installed song — a shuffle step on Song Select (auto-plays the preview),
  // the menu player everywhere else.
  const startRandomNowPlayingTrack = useCallback(() => {
    if (currentScreen === 'select' && songSelectStepRef.current) {
      if (songSelectStepRef.current(1, true)) markNowPlayingLoading(null);
      return;
    }
    if (currentScreen === 'play') return;
    markNowPlayingLoading(null);
    nowPlayingUserPausedRef.current = false;
    if (customMaps.length === 0) {
      menuChoiceRef.current = { rolled: true, mapId: null };
      menuMusic.stop();
      return;
    }
    const pick = customMaps[Math.floor(Math.random() * customMaps.length)];
    if (!pick) return;
    menuChoiceRef.current = { rolled: true, mapId: pick.id };
    const generation = ++menuMusicGenRef.current;
    void playMenuMapTrack(pick, generation, launchMusicLevel(settings));
  }, [currentScreen, customMaps, settings, playMenuMapTrack, markNowPlayingLoading]);

  // Menu next/previous step across installed maps (sequential or shuffle);
  // a single-map pool (or no maps) restarts the current track instead.
  // Returns true when a new track is starting (panel shows "Loading song...").
  const stepMenuTrack = useCallback((dir: 1 | -1): boolean => {
    if (customMaps.length === 0) {
      menuMusic.seekTo(0);
      return false;
    }
    const currentId = menuChoiceRef.current.mapId;
    const currentIdx = currentId ? customMaps.findIndex((m) => m.id === currentId) : -1;
    const nextIdx = pickAdjacentIndex(customMaps.length, currentIdx, dir, nowPlayingShuffle);
    const next = nextIdx >= 0 ? customMaps[nextIdx] : undefined;
    if (!next || next.id === currentId) {
      menuMusic.seekTo(0);
      return false;
    }
    nowPlayingUserPausedRef.current = false;
    menuChoiceRef.current = { rolled: true, mapId: next.id };
    const generation = ++menuMusicGenRef.current;
    void playMenuMapTrack(next, generation, launchMusicLevel(settings));
    return true;
  }, [customMaps, nowPlayingShuffle, settings, playMenuMapTrack]);

  const handleNowPlayingTogglePlay = useCallback(() => {
    if (!nowPlayingTrack) {
      startRandomNowPlayingTrack();
      return;
    }
    if (nowPlayingTrack.kind === 'preview') {
      // Pause stops audibly at once and stores the current position. Resume
      // the same source explicitly so it cannot fall back to the preview start.
      if (previewPlayer.isPlaying()) {
        const seconds = previewPlayer.getCurrentTime();
        previewPlayer.stop();
        setNowPlayingPausedPosition({ src: nowPlayingTrack.src, seconds });
        setNowPlayingPreviewPaused(true);
      } else {
        const seconds = nowPlayingPausedPosition?.src === nowPlayingTrack.src
          ? nowPlayingPausedPosition.seconds
          : previewPlayer.getCurrentTime();
        previewPlayer.play(
          nowPlayingTrack.src,
          seconds * 1000,
          settings.musicVolume * settings.previewVolume * settings.masterVolume,
        );
        setNowPlayingPausedPosition(null);
        setNowPlayingPreviewPaused(false);
      }
      return;
    }
    if (menuMusic.isPlaying()) {
      const seconds = menuMusic.getCurrentTime();
      menuMusic.stop();
      setNowPlayingPausedPosition({ src: nowPlayingTrack.src, seconds });
      nowPlayingUserPausedRef.current = true;
    } else {
      nowPlayingUserPausedRef.current = false;
      const src = lastMenuSrcRef.current;
      if (src) {
        const seconds = nowPlayingPausedPosition?.src === src
          ? nowPlayingPausedPosition.seconds
          : menuMusic.getCurrentTime();
        menuMusic.seekPaused(src, seconds);
        menuMusic.play(src, launchMusicLevel(settings));
      }
      setNowPlayingPausedPosition(null);
    }
  }, [nowPlayingTrack, nowPlayingPausedPosition, settings, startRandomNowPlayingTrack]);

  const handleNowPlayingPrevious = useCallback(() => {
    if (!nowPlayingTrack) {
      startRandomNowPlayingTrack();
      return;
    }
    const player = nowPlayingTrack.kind === 'preview' ? previewPlayer : menuMusic;
    // Lazer rule: restart past the 5s cutoff, step otherwise.
    if (shouldRestartTrack(player.getCurrentTime())) {
      player.seekTo(0);
      return;
    }
    const fromSrc = nowPlayingTrack.src;
    if (nowPlayingTrack.kind === 'preview') {
      if (songSelectStepRef.current?.(-1, nowPlayingShuffle)) markNowPlayingLoading(fromSrc);
    } else if (stepMenuTrack(-1)) {
      markNowPlayingLoading(fromSrc);
    }
  }, [nowPlayingTrack, nowPlayingShuffle, startRandomNowPlayingTrack, stepMenuTrack, markNowPlayingLoading]);

  const handleNowPlayingNext = useCallback(() => {
    if (!nowPlayingTrack) {
      startRandomNowPlayingTrack();
      return;
    }
    const fromSrc = nowPlayingTrack.src;
    if (nowPlayingTrack.kind === 'preview') {
      if (songSelectStepRef.current?.(1, nowPlayingShuffle)) markNowPlayingLoading(fromSrc);
    } else if (stepMenuTrack(1)) {
      markNowPlayingLoading(fromSrc);
    }
  }, [nowPlayingTrack, nowPlayingShuffle, startRandomNowPlayingTrack, stepMenuTrack, markNowPlayingLoading]);

  const handleNowPlayingSeek = useCallback((seconds: number) => {
    if (!nowPlayingTrack) return;
    const player = nowPlayingTrack.kind === 'preview' ? previewPlayer : menuMusic;
    const target = clampSeekTarget(seconds, player.getDuration());
    if (player.isPlaying()) {
      player.seekTo(target);
      return;
    }
    // Paused seeks park the resume position (and frozen readout) so the bar
    // follows now and playback continues from there on play.
    const src = nowPlayingTrack.kind === 'preview' ? nowPlayingPreviewSrc : lastMenuSrcRef.current;
    if (src) player.seekPaused(src, target);
  }, [nowPlayingTrack, nowPlayingPreviewSrc]);

  const activePlayBeatmap = React.useMemo(() => {
    if (!selectedBeatmap) return null;
    
    const activeMods = activeReplayRecord
      ? (activeReplayRecord.mods || activeReplayRecord.recordedSettings?.selectedMods || [])
      : (settings.selectedMods || []);
    
    return applyBeatmapMods(selectedBeatmap, activeMods, { difficultyAdjust: settings.difficultyAdjust });
  }, [selectedBeatmap, settings.selectedMods, settings.difficultyAdjust, activeReplayRecord]);


  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        // Parse retention first so the history load can enforce it immediately.
        // Otherwise a stored list longer than the limit loads in full and the
        // next finished play slices to the limit, wiping many old plays at once.
        let effectiveLimit = 50;
        const storedLimit = localStorage.getItem('rhythm_mania_v1_history_limit');
        if (storedLimit) {
          const parsedLimit = Number(storedLimit);
           if (parsedLimit === 9999 || parsedLimit === HISTORY_LIMIT_UNLIMITED || storedLimit.toLowerCase() === 'unlimited') {
              effectiveLimit = HISTORY_LIMIT_UNLIMITED;
            } else if (!isNaN(parsedLimit) && parsedLimit >= 5 && parsedLimit <= 500) {
            effectiveLimit = parsedLimit;
          } else {
            effectiveLimit = 50;
          }
        }
        setHistoryLimit(effectiveLimit);

        const storedHistory = localStorage.getItem(PLAY_HISTORY_STORAGE_KEY);
        if (storedHistory) {
          const parsed = JSON.parse(storedHistory);
          if (Array.isArray(parsed)) {
            const sanitized = parsed
              .map(item => sanitizeHistoryRecord(item, DEFAULT_SETTINGS, customMaps, {
                allowFailed: Boolean((item as { replaySource?: string } | null)?.replaySource === 'imported'),
              }))
              .filter((item): item is PlayHistoryRecord => item !== null);
            const limited = effectiveLimit > 0 ? sanitized.slice(0, effectiveLimit) : sanitized;
            // Quota-safe: if sanitization dropped entries, the limit trimmed
            // rows, or the payload no longer fits, persist the pruned list
            // with oldest-first eviction so disk and memory never diverge
            // into ghost plays.
            const persisted = (limited.length !== parsed.length || sanitized.length !== parsed.length)
              ? persistPlayHistory(limited)
              : limited;
            setPlayHistory(persisted);
          }
        }
      } catch (e) {
        console.error('Failed to load local history logs:', e);
      }
    }
  }, []);

  // Re-migrate play history when customMaps become available to populate catalog identity & beatmap hashes
  useEffect(() => {
    if (customMaps.length === 0 || playHistory.length === 0) return;
    setPlayHistory(prev => {
      let changed = false;
      const reSanitized = prev.map(record => {
        const migrated = sanitizeHistoryRecord(record, DEFAULT_SETTINGS, customMaps, {
          allowFailed: record.replaySource === 'imported',
        });
        if (!migrated) {
          changed = true;
          return null;
        }
        if (
          migrated.catalogSetId !== record.catalogSetId ||
          migrated.catalogMapId !== record.catalogMapId ||
          migrated.beatmapHash !== record.beatmapHash ||
          migrated.schemaVersion !== record.schemaVersion ||
          migrated.isServerCatalogMap !== record.isServerCatalogMap ||
          migrated.uploadStatus !== record.uploadStatus
        ) {
          changed = true;
          return migrated;
        }
        return record;
      }).filter((item): item is PlayHistoryRecord => item !== null);

      if (changed && typeof window !== 'undefined') {
        return persistPlayHistory(reSanitized);
      }
      return changed ? reSanitized : prev;
    });
  }, [customMaps]);

  const handleClearHistory = () => {
    setPlayHistory([]);
    if (typeof window !== 'undefined') {
      try {
        localStorage.removeItem('rhythm_mania_v1_play_history');
      } catch (e) {
        console.error('Failed to wipe local history logs:', e);
      }
    }
  };

  const handleDeleteHistoryRecord = (id: string) => {
    setPlayHistory(prev => {
      const updated = prev.filter(r => r.id !== id);
      if (typeof window !== 'undefined') {
        return persistPlayHistory(updated);
      }
      return updated;
    });
  };

  // Merges sanitized imported replay records into history; returns how many were new.
  // Also auto-downloads any missing beatmapsets referenced by sourceSetId.
  const extractRecordSourceSetId = (record: PlayHistoryRecord): number | null => {
    if (typeof record?.beatmapsetID === 'number' && Number.isFinite(record.beatmapsetID) && record.beatmapsetID > 0) {
      return record.beatmapsetID;
    }
    if (typeof record?.sourceSetId === 'number' && Number.isFinite(record.sourceSetId) && record.sourceSetId > 0) {
      return record.sourceSetId;
    }
    const chartRevisionId = record?.chartRevisionId;
    if (typeof chartRevisionId === 'string') {
      const match = /^osuapi_(\d+)/.exec(chartRevisionId);
      if (match) return Number(match[1]);
    }
    const catalogSetId = record?.catalogSetId;
    if (typeof catalogSetId === 'string') {
      const match = /^osuapi_(\d+)$/.exec(catalogSetId);
      if (match) return Number(match[1]);
    }
    const beatmapId = record?.beatmapId;
    if (typeof beatmapId === 'string') {
      const match = /^osuapi_(\d+)/.exec(beatmapId);
      if (match) return Number(match[1]);
    }
    return null;
  };

  const downloadAndStoreBeatmapset = async (
    setId: number,
    options: {
      onProgress?: ((loaded: number, total: number) => void) | undefined;
      knownChart?: { beatmapID: number; checksum: string; checksumAlgorithm: 'md5' | 'sha256' } | null | undefined;
      rankStatus?: string | null | undefined;
    } = {},
  ): Promise<Beatmap[]> => {
    setDownloadingSetIds(prev => Array.from(new Set([...prev, setId])));
    try {
      const blob = await downloadBeatmapsetArchive(
        setId,
        () => {},
        (loaded, total) => options.onProgress?.(loaded, total),
        MAX_COMPRESSED_SIZE_BYTES,
      );
      if (blob.size > MAX_COMPRESSED_SIZE_BYTES) {
        throw new Error('Security Exception: Downloaded package exceeds the size limit.');
      }
      const arrayBuffer = await blob.arrayBuffer();
      const zip = await JSZip.loadAsync(arrayBuffer);
      validateZipLimits(zip);
      const extractionBudget = createZipExtractionBudget();
      const osuFiles = Object.keys(zip.files).filter(f => {
        const entry = zip.files[f];
        return !!entry && !entry.dir && f.toLowerCase().endsWith('.osu');
      });
      if (osuFiles.length === 0) throw new Error('Downloaded beatmapset contained no .osu files.');

      const staged: Array<{ parsed: Beatmap; rawContent: ArrayBuffer; md5: string; sha256: string }> = [];
      for (const fileKey of osuFiles) {
        const zipEntry = zip.files[fileKey];
        if (!zipEntry) continue;
        const rawContent = await extractZipEntry(zipEntry, fileKey, extractionBudget);
        const content = decodeBoundedUtf8(rawContent, `Beatmap file ${fileKey}`);
        const parsed = parseBeatmap(content, fileKey);
        if (!parsed) continue;
        const md5 = await computeChecksum(rawContent, 'md5');
        const sha256 = await computeChecksum(rawContent, 'sha256');
        staged.push({ parsed, rawContent, md5: md5.toLowerCase(), sha256: sha256.toLowerCase() });
      }
      if (staged.length === 0) throw new Error('Downloaded beatmapset contained no playable .osu files.');

      const officialCharts = await fetchOfficialChartsForSet(
        setId,
        staged[0]?.parsed.title,
        staged[0]?.parsed.artist,
      );
      const pkgId = `osuapi_${setId}`;
      const importedMaps: Beatmap[] = [];
      for (const item of staged) {
        const { parsed, md5, sha256 } = item;
        const matched = findOfficialChartByChecksum(officialCharts, md5, sha256);
        const chartRevisionId = matched
          ? officialChartRevisionId(setId, matched)
          : `osuapi_${setId}_b0_${md5}`;
        parsed.id = chartRevisionId;
        parsed.catalogSetId = pkgId;
        parsed.catalogMapId = chartRevisionId;
        parsed.chartRevisionId = chartRevisionId;
        parsed.checksum = matched ? matched.checksum.toLowerCase() : md5;
        parsed.checksumMd5 = md5;
        parsed.checksumSha256 = sha256;
        parsed.checksumAlgorithm = matched ? inferChecksumAlgorithm(matched.checksum) : 'md5';
        if (matched && Number.isFinite(matched.starRating) && matched.starRating > 0) {
          parsed.starRating = Number(matched.starRating);
          parsed.starRatingSource = 'osu-api-download';
          parsed.starRatingVersion = undefined;
        }
        if (matched) parsed.sourceChartId = matched.id;
        const knownChecksum = options.knownChart?.checksum.toLowerCase();
        if (options.knownChart && knownChecksum && (md5 === knownChecksum || sha256 === knownChecksum)) {
          parsed.sourceChartId = options.knownChart.beatmapID;
        }
        const rankStatus = normalizeBeatmapStatus(options.rankStatus);
        if (rankStatus) parsed.rankStatus = rankStatus;
        parsed.isServerMap = true;
        parsed.packageId = pkgId;
        parsed.parentPackageId = pkgId;
        parsed.sourceSetId = setId;
        parsed.coverUrl = `https://assets.ppy.sh/beatmaps/${setId}/covers/slimcover@2x.jpg`;
        parsed.isCached = true;
        parsed.beatmapHash = computeBeatmapHash(parsed);
        importedMaps.push(parsed);
      }

      await storageManager.savePackageWithBeatmaps(pkgId, `Beatmapset ${setId}`, new Blob([arrayBuffer]), importedMaps);
      setCustomMaps(prev => {
        const existing = new Set(prev.map(m => m.id));
        const newOnes = importedMaps.filter(m => !existing.has(m.id));
        return [...newOnes, ...prev];
      });
      preloadBeatmapBackgrounds(importedMaps);
      return importedMaps;
    } finally {
      setDownloadingSetIds(prev => prev.filter(id => id !== setId));
    }
  };

  const enrichRecordWithBeatmap = (
    record: PlayHistoryRecord,
    beatmap: Beatmap,
    lookup?: CatboyBeatmapLookup | undefined,
  ): PlayHistoryRecord => {
    const identity = getBeatmapRhythmManiaIdentity(beatmap);
    const isLocal = record.beatmapStatus === 'local' || identity.isLocal;
    return {
      ...record,
      beatmapId: beatmap.id,
      beatmapTitle: beatmap.title || lookup?.title || record.beatmapTitle,
      beatmapArtist: beatmap.artist || lookup?.artist || record.beatmapArtist,
      beatmapStatus: isLocal ? 'local' : (record.beatmapStatus ?? identity.beatmapStatus),
      beatmapID: isLocal ? 0 : (record.beatmapID && record.beatmapID > 0 ? record.beatmapID : identity.beatmapID),
      beatmapsetID: isLocal ? -1 : (record.beatmapsetID && record.beatmapsetID > 0 ? record.beatmapsetID : identity.beatmapsetID),
      rhythmManiaID: isLocal
        ? 'rm_local'
        : (record.rhythmManiaID && record.rhythmManiaID !== 'rm_local' ? record.rhythmManiaID : identity.rhythmManiaID),
      catalogSetId: isLocal ? null : (beatmap.catalogSetId || record.catalogSetId),
      catalogMapId: isLocal ? null : (beatmap.catalogMapId || record.catalogMapId),
      chartRevisionId: isLocal ? null : (beatmap.chartRevisionId || record.chartRevisionId),
      checksum: isLocal ? undefined : (beatmap.checksum || record.checksum),
      checksumAlgorithm: isLocal
        ? (record.checksumAlgorithm ?? 'md5')
        : (beatmap.checksumAlgorithm || record.checksumAlgorithm),
      beatmapHash: isLocal ? (record.beatmapHash || beatmap.beatmapHash) : (beatmap.beatmapHash || record.beatmapHash),
      isServerCatalogMap: !isLocal,
      sourceSetId: isLocal ? null : (record.sourceSetId && record.sourceSetId > 0 ? record.sourceSetId : identity.beatmapsetID),
      sourceChartId: isLocal ? null : (record.sourceChartId && record.sourceChartId > 0 ? record.sourceChartId : identity.beatmapID),
      beatmapDifficulty: beatmap.difficulty || lookup?.difficultyName || record.beatmapDifficulty,
    };
  };

  /**
   * Import gate for `.rmr` v4 records: local records must match a chart already
   * on this device by `beatmapHash`; online records are verified against
   * Catboy by ID and downloaded first when missing.
   */
  const handleResolveReplayImport = async (
    records: PlayHistoryRecord[],
    onProgress: (event: ReplayImportProgressEvent) => void,
  ): Promise<ReplayImportResolutionResult> => {
    const accepted: PlayHistoryRecord[] = [];
    const rejectionReasons: string[] = [];
    let rejectedCount = 0;
    const total = records.length;

    let storedMaps: Beatmap[] = [];
    try {
      storedMaps = await storageManager.getAllBeatmaps();
    } catch {
      storedMaps = customMaps;
    }
    const byId = new Map<string, Beatmap>();
    for (const map of [...customMaps, ...storedMaps]) {
      if (!byId.has(map.id)) byId.set(map.id, map);
    }
    let available = [...byId.values()];
    const downloadedSets = new Map<number, Beatmap[]>();

    for (let index = 0; index < records.length; index++) {
      const record = records[index];
      if (!record) continue;
      const identity = getRecordRhythmManiaIdentity(record);
      onProgress({
        stage: 'verifying',
        message: `Checking replay ${index + 1} of ${total}: looking for its map on this device…`,
        current: index,
        total,
      });

      if (identity.isLocal) {
        const matched = record.beatmapHash
          ? available.find(b => b.beatmapHash === record.beatmapHash) ?? null
          : null;
        if (!matched) {
          rejectedCount++;
          rejectionReasons.push(`Map for this replay does not exist on this device (beatmapHash ${record.beatmapHash || 'missing'}).`);
          continue;
        }
        accepted.push(enrichRecordWithBeatmap(record, matched));
        continue;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        rejectedCount++;
        rejectionReasons.push('You are offline. Online replay maps must be verified with Catboy before import.');
        continue;
      }

      let lookup: CatboyBeatmapLookup;
      try {
        lookup = await verifyRecordWithCatboy(record);
      } catch (e) {
        rejectedCount++;
        rejectionReasons.push(`Catboy verification failed for ${record.id}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }

      let matched = findMatchingBeatmap(record, available);
      if (!matched) {
        const setId = identity.beatmapsetID;
        let downloaded = downloadedSets.get(setId);
        if (!downloaded) {
          onProgress({
            stage: 'downloading-map',
            message: `Downloading beatmapset ${setId}…`,
            current: index,
            total,
            percent: 0,
          });
          try {
            downloaded = await downloadAndStoreBeatmapset(setId, {
              knownChart: {
                beatmapID: identity.beatmapID,
                checksum: identity.checksum ?? '',
                checksumAlgorithm: identity.checksumAlgorithm ?? 'md5',
              },
              rankStatus: lookup.status,
              onProgress: (loaded, totalBytes) => onProgress({
                stage: 'downloading-map',
                message: `Downloading beatmapset ${setId}…`,
                current: index,
                total,
                percent: totalBytes > 0 ? (loaded / totalBytes) * 100 : undefined,
              }),
            });
            downloadedSets.set(setId, downloaded);
            available = [...downloaded, ...available];
          } catch (e) {
            rejectedCount++;
            rejectionReasons.push(`Could not download beatmapset ${setId} for ${record.id}: ${e instanceof Error ? e.message : String(e)}`);
            continue;
          }
        }
        matched = findMatchingBeatmap(record, available)
          || downloaded.find(b => {
            const bid = getBeatmapRhythmManiaIdentity(b);
            return bid.beatmapID === identity.beatmapID && bid.beatmapsetID === identity.beatmapsetID;
          })
          || downloaded.find(b => b.checksum?.toLowerCase() === identity.checksum?.toLowerCase())
          || null;
        if (!matched) {
          rejectedCount++;
          rejectionReasons.push(`Downloaded beatmapset ${setId} does not contain verified difficulty ${identity.beatmapID}.`);
          continue;
        }
      }

      onProgress({
        stage: 'loading-replay',
        message: `Loading replay ${index + 1} of ${total}…`,
        current: index + 1,
        total,
        percent: total > 0 ? ((index + 1) / total) * 100 : 100,
      });
      accepted.push(enrichRecordWithBeatmap(record, matched, lookup));
    }

    onProgress({
      stage: 'ready',
      message: 'Replay import ready.',
      current: total,
      total,
      percent: 100,
    });
    return { records: accepted, rejectedCount, rejectionReasons };
  };

  const handleImportRecords = (records: PlayHistoryRecord[]): number => {
    const existingIds = new Set(playHistory.map(r => r.id));
    const fresh = records.filter(r => !existingIds.has(r.id));
    if (fresh.length === 0) return 0;
    setPlayHistory(prev => {
      const merged = historyLimit > 0 ? [...fresh, ...prev].slice(0, historyLimit) : [...fresh, ...prev];
      if (typeof window !== 'undefined') {
        return persistPlayHistory(merged);
      }
      return merged;
    });
    return fresh.length;
  };

  const handleSetHistoryLimit = (limit: number) => {
    const normalizedLimit = limit === 9999 || limit === HISTORY_LIMIT_UNLIMITED
      ? HISTORY_LIMIT_UNLIMITED
      : Math.max(5, Math.min(500, limit));
    setHistoryLimit(normalizedLimit);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('rhythm_mania_v1_history_limit', normalizedLimit === HISTORY_LIMIT_UNLIMITED ? 'unlimited' : String(normalizedLimit));
        
        // Trim current logs that overflow the threshold
        setPlayHistory(prev => {
          if (normalizedLimit > 0 && prev.length > normalizedLimit) {
            const truncated = prev.slice(0, normalizedLimit);
            return persistPlayHistory(truncated);
          }
          return prev;
        });
      } catch (e) {
        console.error('Failed to update history retention policy:', e);
      }
    }
  };

  const handleWatchReplay = async (
    record: PlayHistoryRecord,
    providedMap?: Beatmap
  ): Promise<{ success: boolean; error?: string }> => {
    const operation = ++replayLoadGenerationRef.current;
    const isCurrentOperation = () => replayLoadGenerationRef.current === operation;
    let targetMap = providedMap;

    if (!targetMap) {
      targetMap = findMatchingBeatmap(record, customMaps) || undefined;
    }

    if (!targetMap) {
      try {
        const storedMaps = await storageManager.getAllBeatmaps();
        const found = findMatchingBeatmap(record, storedMaps);
        if (found) {
          targetMap = found;
          setCustomMaps(prev => {
            if (!prev.some(m => m.id === found.id)) return [found, ...prev];
            return prev;
          });
        }
      } catch (err) {
        console.warn('Error querying IndexedDB in handleWatchReplay:', err);
      }
    }

    if (targetMap) {
      if (!isCurrentOperation()) return { success: false, error: 'Replay loading was superseded.' };

      const cached = storageManager.lruMediaCache.get(targetMap.id);
      const cloned: Beatmap = {
        ...targetMap,
        audioUrl: cached?.audioUrl || targetMap.audioUrl,
        videoUrl: cached?.videoUrl || targetMap.videoUrl,
        bgUrl: cached?.bgUrl || targetMap.bgUrl,
        notes: targetMap.notes ? targetMap.notes.map(n => ({ ...n })) : []
      };

      setSelectedBeatmap(cloned);
      setActiveReplayRecord(record);
      setViewingHistoryResult(false);
      navigateScreen('play');
      return { success: true };
    }

    // Auto-download missing osu! mirror beatmaps for replay playback (browser → Catboy/Nekoha).
    // Catalog chart/set APIs were removed in the offline cut (TASK-009).
    const catalogSetId = record.catalogSetId;
    const chartRevisionId = record.chartRevisionId;
    let sourceSetId = extractRecordSourceSetId(record);

    if (!sourceSetId && record.beatmapTitle) {
      try {
        const foundId = await searchOsuBeatmapSetId(record.beatmapTitle, record.beatmapArtist);
        if (foundId) sourceSetId = foundId;
      } catch (err) {
        console.warn('Error searching osu! catalog for replay beatmapset:', err);
      }
    }

    if (!sourceSetId) {
      return {
        success: false,
        error: 'Beatmap is missing locally and could not be located in the osu! mirror for auto-download.'
      };
    }
    const resolvedSourceSetId: number = sourceSetId;

    setDownloadingSetIds(prev => Array.from(new Set([...prev, resolvedSourceSetId])));

    try {
      const blob = await downloadBeatmapsetArchive(
        sourceSetId,
        () => {},
        () => {},
        MAX_COMPRESSED_SIZE_BYTES,
      );
      if (!isCurrentOperation()) return { success: false, error: 'Replay loading was superseded.' };
      if (blob.size > MAX_COMPRESSED_SIZE_BYTES) throw new Error('Security Exception: Downloaded package exceeds the size limit.');
      const arrayBuffer = await blob.arrayBuffer();

      const zip = await JSZip.loadAsync(arrayBuffer);
      validateZipLimits(zip);
      const extractionBudget = createZipExtractionBudget();
      const osuFiles = Object.keys(zip.files).filter(f => {
            const entry = zip.files[f];
            return !!entry && !entry.dir && f.toLowerCase().endsWith('.osu');
          });
      if (osuFiles.length === 0) throw new Error('No .osu files in beatmap package');

      const importedMaps: Beatmap[] = [];
      const pkgId = catalogSetId || (sourceSetId ? `osuapi_${sourceSetId}` : null) || (chartRevisionId && /^osuapi_\d+/.test(chartRevisionId) ? chartRevisionId.split('_').slice(0, 2).join('_') : null);
      if (!pkgId) throw new Error('Replay has no verified cloud set identity');
      const targetChecksum = typeof record.checksum === 'string' ? record.checksum.toLowerCase() : null;

      const stagedReplay: Array<{ fileKey: string; parsed: Beatmap; md5: string; sha256: string }> = [];
      for (const fileKey of osuFiles) {
        const zipEntry = zip.files[fileKey];
            if (!zipEntry) continue;
            const rawContent = await extractZipEntry(zipEntry, fileKey, extractionBudget);
        const content = decodeBoundedUtf8(rawContent, `Beatmap file ${fileKey}`);
        const parsed = parseBeatmap(content, fileKey);
        if (!parsed) continue;

        const [md5, sha256] = await Promise.all([
          computeChecksum(rawContent, 'md5'),
          computeChecksum(rawContent, 'sha256'),
        ]);
        stagedReplay.push({ fileKey, parsed, md5: md5.toLowerCase(), sha256: sha256.toLowerCase() });
      }
      const replayOfficialCharts = sourceSetId
        ? await fetchOfficialChartsForSet(
            sourceSetId,
            stagedReplay[0]?.parsed.title,
            stagedReplay[0]?.parsed.artist,
          )
        : [];

      for (const item of stagedReplay) {
        const { parsed, md5, sha256 } = item;
        const official = findOfficialChartByChecksum(replayOfficialCharts, md5, sha256);

        const isTarget = Boolean(
          (targetChecksum && (md5.toLowerCase() === targetChecksum || sha256.toLowerCase() === targetChecksum)) ||
          (chartRevisionId && (chartRevisionId.includes(md5) || chartRevisionId.includes(sha256))) ||
          (official && chartRevisionId === officialChartRevisionId(resolvedSourceSetId, official)) ||
          (record.beatmapDifficulty && parsed.difficulty?.toLowerCase() === record.beatmapDifficulty.toLowerCase() && parsed.keyCount === record.keyCount)
        );

        const officialRevisionId = official && sourceSetId ? officialChartRevisionId(sourceSetId, official) : null;
        const mapChartRevisionId = isTarget && chartRevisionId
          ? chartRevisionId
          : (officialRevisionId || `osuapi_${sourceSetId}_b0_${md5}`);

        const mapId = isTarget && chartRevisionId ? chartRevisionId : mapChartRevisionId;

        const fullMap: Beatmap & Record<string, unknown> = {
          ...parsed,
          id: mapId,
          catalogSetId: pkgId,
          catalogMapId: mapChartRevisionId,
          chartRevisionId: isTarget ? (chartRevisionId || mapChartRevisionId) : mapChartRevisionId,
          checksum: official ? official.checksum.toLowerCase() : md5,
          checksumAlgorithm: official ? inferChecksumAlgorithm(official.checksum) : 'md5',
          isServerMap: Boolean(isTarget),
          packageId: pkgId,
          parentPackageId: pkgId,
          sourceSetId: sourceSetId || parsed.sourceSetId,
          coverUrl: (sourceSetId || parsed.sourceSetId)
            ? `https://assets.ppy.sh/beatmaps/${sourceSetId || parsed.sourceSetId}/covers/slimcover@2x.jpg`
            : parsed.coverUrl,
          isCached: true,
          beatmapHash: computeBeatmapHash(parsed),
        };
        if (official && Number.isFinite(official.starRating) && official.starRating > 0) {
          fullMap.starRating = Number(official.starRating);
          fullMap.starRatingSource = 'osu-api-download';
          fullMap.starRatingVersion = undefined;
        }
        importedMaps.push(fullMap as Beatmap);
      }

      if (importedMaps.length === 0) throw new Error('Failed to parse beatmap files');

      await storageManager.savePackageWithBeatmaps(pkgId, importedMaps[0]?.title || 'Downloaded Beatmap', new Blob([arrayBuffer]), importedMaps);
      preloadBeatmapBackgrounds(importedMaps);
      if (!isCurrentOperation()) return { success: false, error: 'Replay loading was superseded.' };

      setCustomMaps(prev => {
        const existingIds = new Set(prev.map(m => m.id));
        const newOnes = importedMaps.filter(m => !existingIds.has(m.id));
        return [...newOnes, ...prev];
      });

      const matchMap = importedMaps.find(m =>
        (targetChecksum && (m.checksum?.toLowerCase() === targetChecksum)) ||
        (chartRevisionId && (m.chartRevisionId === chartRevisionId || m.id === chartRevisionId)) ||
        (record.catalogMapId && (m.catalogMapId === record.catalogMapId || m.id === record.catalogMapId)) ||
        (record.beatmapId && m.id === record.beatmapId) ||
        (record.beatmapDifficulty && m.difficulty?.toLowerCase() === record.beatmapDifficulty.toLowerCase() && m.keyCount === record.keyCount) ||
        (m.keyCount === record.keyCount)
      ) || importedMaps[0];
      if (!matchMap) return { success: false, error: 'No matching beatmap in downloaded package.' };

      if (!isCurrentOperation()) return { success: false, error: 'Replay loading was superseded.' };

      const cachedMatch = storageManager.lruMediaCache.get(matchMap.id);
      const clonedMatch: Beatmap = {
        ...matchMap,
        audioUrl: cachedMatch?.audioUrl || matchMap.audioUrl,
        videoUrl: cachedMatch?.videoUrl || matchMap.videoUrl,
        bgUrl: cachedMatch?.bgUrl || matchMap.bgUrl,
        notes: matchMap.notes ? matchMap.notes.map(n => ({ ...n })) : []
      };

      setSelectedBeatmap(clonedMatch);
      setActiveReplayRecord(record);
      setViewingHistoryResult(false);
      navigateScreen('play');
      return { success: true };
    } catch (e: unknown) {
      console.error('Failed to auto-download mirror beatmap for replay:', e);
      return {
        success: false,
        error: e instanceof Error ? e.message : 'Failed to auto-download mirror beatmap for replay playback'
      };
    } finally {
      if (sourceSetId) {
        setDownloadingSetIds(prev => prev.filter(id => id !== sourceSetId));
      }
    }
  };

  // Dynamically apply selected skin colors to the site theme/UI elements!
  useEffect(() => {
    const accentHex = cssColorToHex(resolveSkinTheme(settings).colors.cyan, '#00b0ff');
    const { r, g, b } = parseCssColor(accentHex);

    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--skin-accent', accentHex);
      document.documentElement.style.setProperty('--skin-accent-rgb', `${r}, ${g}, ${b}`);
    }
  }, [settings.skinId, settings.customSkinColors]);

  // Autoscroll to the top of the viewport whenever a page component loads or changes
  // Lock body overflow on gameplay screen to prevent any unwanted scrolling context
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.getElementById('application-container')?.scrollTo({ top: 0, behavior: 'auto' });
    if (currentScreen === 'play' || showSettings) {
      document.body.style.overflow = 'hidden';
      document.body.style.height = '100vh';
      document.documentElement.style.overflow = 'hidden';
      document.documentElement.style.height = '100vh';
    } else {
      document.body.style.overflow = '';
      document.body.style.height = '';
      document.documentElement.style.overflow = '';
      document.documentElement.style.height = '';
    }
    return () => {
      document.body.style.overflow = '';
      document.body.style.height = '';
      document.documentElement.style.overflow = '';
      document.documentElement.style.height = '';
    };
  }, [currentScreen, showSettings]);

  // Debounced settings persistence to local storage
  const isInitialSettingsLoad = useRef(true);
  useEffect(() => {
    if (isInitialSettingsLoad.current) {
      isInitialSettingsLoad.current = false;
      return;
    }
    const timer = setTimeout(() => {
      try {
        localStorage.setItem(LOCAL_STORAGE_SETTINGS_KEY, JSON.stringify(settings));
      } catch (err) {
        console.error("Failed to serialize settings:", err instanceof Error ? err.message : String(err));
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [settings]);

  useEffect(() => {
    const loadMapsFromIndexedDB = async () => {
      const loadLegacyMaps = async () => {
        try {
          const savedCustomMapsText = localStorage.getItem(LOCAL_STORAGE_CUSTOM_MAPS_KEY);
          if (!savedCustomMapsText) return;
          const parsed: unknown = JSON.parse(savedCustomMapsText);
          if (!Array.isArray(parsed) || parsed.length === 0) return;
          const { maps: migratedMaps } = await migrateAndNormalizeBeatmaps(parsed);
          setCustomMaps(migratedMaps);
          for (const map of migratedMaps) {
            try {
              await storageManager.saveBeatmap(map);
            } catch (error) {
              console.warn('Could not migrate a legacy custom map into IndexedDB:', error instanceof Error ? error.message : String(error));
            }
          }
        } catch (error) {
          console.warn('Could not retrieve legacy custom maps:', error instanceof Error ? error.message : String(error));
        }
      };

      try {
        const maps = await storageManager.getAllBeatmaps();
        if (maps && maps.length > 0) {
          const { maps: migratedMaps } = await migrateAndNormalizeBeatmaps(maps);
          setCustomMaps(migratedMaps);
        } else {
          await loadLegacyMaps();
        }
      } catch (err) {
        console.warn('Could not retrieve custom maps from IndexedDB:', err instanceof Error ? err.message : String(err));
        await loadLegacyMaps();
      }
    };
    loadMapsFromIndexedDB().finally(() => {
      setMapsReady(true);
    });
  }, []);

  // One-time startup rescan: old beatmap-listing downloads saved before
  // rank status / official ratings were stamped still carry catalog
  // identity (or a checksum matching the set's Catboy charts). Confirm
  // them per set and restamp status + official rating + server flag in
  // IndexedDB. Manual file imports have no catalog trace and stay LOCAL.
  const catalogRescanRef = useRef(false);
  useEffect(() => {
    if (!mapsReady || catalogRescanRef.current || customMaps.length === 0) return;
    catalogRescanRef.current = true;
    void (async () => {
      try {
        const candidates = customMaps as RestampableMap[];
        const setIds = new Set<number>();
        for (const m of candidates) {
          if (m.rankStatus && m.starRatingSource === 'osu-api-download' && m.isServerMap) continue;
          const sid = deriveSourceSetId(m);
          if (sid !== null) setIds.add(sid);
        }
        if (setIds.size === 0) return;
        const chartsBySet = new Map<number, Awaited<ReturnType<typeof fetchOfficialChartsForSet>>>();
        const statusBySet = new Map<number, string | null>();
        for (const sid of setIds) {
          const sample = candidates.find((m) => deriveSourceSetId(m) === sid);
          const [charts, status] = await Promise.all([
            fetchOfficialChartsForSet(sid, sample?.title, sample?.artist),
            fetchOfficialSetStatus(sid, sample?.title, sample?.artist),
          ]);
          chartsBySet.set(sid, charts);
          statusBySet.set(sid, status);
        }
        const patches = planCatalogRestamps(candidates, chartsBySet, statusBySet);
        if (patches.length === 0) return;
        const byId = new Map(candidates.map((m) => [m.id, m]));
        const updated: Beatmap[] = [];
        for (const patch of patches) {
          const orig = byId.get(patch.id);
          if (!orig) continue;
          const next = applyCatalogRestamp(orig, patch);
          await storageManager.saveBeatmap(next);
          updated.push(next as Beatmap);
        }
        if (updated.length > 0) {
          const byUpdated = new Map(updated.map((m) => [m.id, m]));
          setCustomMaps((prev) => prev.map((m) => byUpdated.get(m.id) ?? m));
        }
      } catch (err) {
        console.warn('Catalog rescan failed:', err instanceof Error ? err.message : String(err));
      }
    })();
  }, [mapsReady, customMaps]);

  // Bundled startup map: "ranked triangles" (beatmapset 2153231). Download once
  // on first load when it is not already installed so fresh users have a
  // playable ranked map immediately.
  const bundledStartupDownloadRef = useRef(false);
  useEffect(() => {
    if (bundledStartupDownloadRef.current) return;
    bundledStartupDownloadRef.current = true;
    const BUNDLED_STARTUP_SET_ID = 2153231;
    const downloadBundledStartupMap = async () => {
      try {
        const stored = await storageManager.getAllBeatmaps();
        const installed = stored.filter((m) =>
          (m as Beatmap & { sourceSetId?: number }).sourceSetId === BUNDLED_STARTUP_SET_ID ||
          String((m as Beatmap & { catalogSetId?: string }).catalogSetId || '').replace(/^osuapi_/, '') === String(BUNDLED_STARTUP_SET_ID) ||
          (m as Beatmap & { packageId?: string }).packageId === `osuapi_${BUNDLED_STARTUP_SET_ID}` ||
          (m as Beatmap & { parentPackageId?: string }).parentPackageId === `osuapi_${BUNDLED_STARTUP_SET_ID}`
        );
        if (installed.length > 0) {
          // Backfill official star ratings + rank status for installs
          // predating the mirror lookups (they fell back to the local
          // heuristic and showed as LOCAL instead of RANKED).
          const missing = installed.filter((m) =>
            typeof (m as Beatmap).starRating !== 'number' ||
            (m as Beatmap).starRatingSource !== 'osu-api-download',
          );
          const missingRank = installed.filter((m) => !(m as Beatmap).rankStatus);
          if (missing.length > 0 || missingRank.length > 0) {
            try {
              const [charts, fetchedStatus] = await Promise.all([
                fetchOfficialChartsForSet(
                  BUNDLED_STARTUP_SET_ID,
                  installed[0]?.title,
                  installed[0]?.artist,
                ),
                fetchOfficialSetStatus(
                  BUNDLED_STARTUP_SET_ID,
                  installed[0]?.title,
                  installed[0]?.artist,
                ),
              ]);
              // The bundled set is the ranked Triangles set; Catboy's
              // status wins when reachable, ranked is the fallback.
              const rankStatus = fetchedStatus ?? 'ranked';
              let patched = 0;
              const targets = new Map<string, Beatmap>();
              for (const m of missing) targets.set(m.id, m as Beatmap);
              for (const m of missingRank) targets.set(m.id, m as Beatmap);
              for (const m of targets.values()) {
                let next = { ...m } as Beatmap & Record<string, unknown>;
                let changed = false;
                if (!next.rankStatus || next.isServerMap !== true) {
                  next = { ...next, rankStatus, isServerMap: true };
                  changed = true;
                }
                if (missing.some((x) => x.id === m.id) && charts.length > 0) {
                  const checksum = String((m as Beatmap).checksum || '').toLowerCase();
                  const matched = checksum
                    ? charts.find((c) => c.checksum.toLowerCase() === checksum)
                    : undefined;
                  if (matched && Number.isFinite(matched.starRating) && matched.starRating > 0) {
                    next = {
                      ...next,
                      id: officialChartRevisionId(BUNDLED_STARTUP_SET_ID, matched),
                      catalogMapId: officialChartRevisionId(BUNDLED_STARTUP_SET_ID, matched),
                      chartRevisionId: officialChartRevisionId(BUNDLED_STARTUP_SET_ID, matched),
                      isServerMap: true,
                      checksum: matched.checksum.toLowerCase(),
                      checksumAlgorithm: inferChecksumAlgorithm(matched.checksum),
                      starRating: Number(matched.starRating),
                      starRatingSource: 'osu-api-download' as const,
                      starRatingVersion: undefined,
                    };
                    changed = true;
                  }
                }
                if (!changed) continue;
                await storageManager.saveBeatmap(next as Beatmap);
                patched++;
              }
              if (patched > 0) {
                const refreshed = await storageManager.getAllBeatmaps();
                const { maps: migratedMaps } = await migrateAndNormalizeBeatmaps(refreshed);
                setCustomMaps(migratedMaps);
              }
            } catch (err) {
              console.warn('Bundled startup map rating backfill failed:', err instanceof Error ? err.message : String(err));
            }
          }
          setStartupMapReady(true);
          return;
        }
        setDownloadingSetIds((prev) => prev.includes(BUNDLED_STARTUP_SET_ID) ? prev : [...prev, BUNDLED_STARTUP_SET_ID]);
        const blob = await downloadBeatmapsetArchive(BUNDLED_STARTUP_SET_ID, () => {}, () => {}, MAX_COMPRESSED_SIZE_BYTES);
        if (!blob || blob.size === 0 || blob.size > MAX_COMPRESSED_SIZE_BYTES) return;
        const arrayBuffer = await blob.arrayBuffer();
        const zip = await JSZip.loadAsync(arrayBuffer);
        validateZipLimits(zip);
        const extractionBudget = createZipExtractionBudget();
        const osuFiles = Object.keys(zip.files).filter((f) => {
          const entry = zip.files[f];
          return !!entry && !entry.dir && f.toLowerCase().endsWith('.osu');
        });
        if (osuFiles.length === 0) return;
        const pkgId = `osuapi_${BUNDLED_STARTUP_SET_ID}`;
        const stagedBundled: Array<{ parsed: Beatmap; md5: string; sha256: string }> = [];
        for (const fileKey of osuFiles) {
          const zipEntry = zip.files[fileKey];
            if (!zipEntry) continue;
            const rawContent = await extractZipEntry(zipEntry, fileKey, extractionBudget);
          const content = decodeBoundedUtf8(rawContent, `Beatmap file ${fileKey}`);
          const parsed = parseBeatmap(content, fileKey);
          if (!parsed || parsed.notes.length === 0) continue;
          const md5 = await computeChecksum(rawContent, 'md5');
          const sha256 = await computeChecksum(rawContent, 'sha256').catch(() => '');
          stagedBundled.push({ parsed, md5: md5.toLowerCase(), sha256: String(sha256 || '').toLowerCase() });
        }
        if (stagedBundled.length === 0) return;
        const bundledStatus = await fetchOfficialSetStatus(
          BUNDLED_STARTUP_SET_ID,
          stagedBundled[0]?.parsed.title,
          stagedBundled[0]?.parsed.artist,
        );
        const bundledCharts = await fetchOfficialChartsForSet(
          BUNDLED_STARTUP_SET_ID,
          stagedBundled[0]?.parsed.title,
          stagedBundled[0]?.parsed.artist,
        );
        const importedMaps: Beatmap[] = [];
        for (const item of stagedBundled) {
          const { parsed, md5, sha256 } = item;
          const matched = findOfficialChartByChecksum(bundledCharts, md5, sha256);
          const chartRevisionId = matched
            ? officialChartRevisionId(BUNDLED_STARTUP_SET_ID, matched)
            : `osuapi_${BUNDLED_STARTUP_SET_ID}_b0_${md5}`;
          const fullMap = {
            ...parsed,
            id: chartRevisionId,
            catalogSetId: pkgId,
            catalogMapId: chartRevisionId,
            chartRevisionId,
            checksum: matched ? matched.checksum.toLowerCase() : md5,
            checksumAlgorithm: matched ? inferChecksumAlgorithm(matched.checksum) : 'md5',
            isServerMap: true,
            // Catboy-listed set, not a local import: carry its official
            // rank status so banners/wedge show RANKED, not LOCAL. The
            // bundled set is the ranked Triangles set, hence the fallback.
            rankStatus: bundledStatus ?? 'ranked',
            packageId: pkgId,
            parentPackageId: pkgId,
            sourceSetId: BUNDLED_STARTUP_SET_ID,
            coverUrl: `https://assets.ppy.sh/beatmaps/${BUNDLED_STARTUP_SET_ID}/covers/slimcover@2x.jpg`,
            isCached: true,
            beatmapHash: computeBeatmapHash(parsed),
          } as Beatmap & Record<string, unknown>;
          if (matched && Number.isFinite(matched.starRating) && matched.starRating > 0) {
            fullMap.starRating = Number(matched.starRating);
            fullMap.starRatingSource = 'osu-api-download';
            fullMap.starRatingVersion = undefined;
          }
          importedMaps.push(fullMap as Beatmap);
        }
        if (importedMaps.length === 0) return;
        await storageManager.savePackageWithBeatmaps(pkgId, importedMaps[0]?.title || 'Ranked Triangles', new Blob([arrayBuffer]), importedMaps);
        preloadBeatmapBackgrounds(importedMaps);
        setCustomMaps((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const fresh = importedMaps.filter((m) => !existingIds.has(m.id));
          return fresh.length > 0 ? [...fresh, ...prev] : prev;
        });
      } catch (err) {
        console.warn('Bundled startup map auto-download failed:', err instanceof Error ? err.message : String(err));
      } finally {
        setDownloadingSetIds((prev) => prev.filter((id) => id !== BUNDLED_STARTUP_SET_ID));
        setStartupMapReady(true);
      }
    };
    void downloadBundledStartupMap();
  }, []);

  const updateSettings = useCallback((newSettings: Partial<GameSettings>) => {
    setSettings(prev => sanitizeSettings({ ...prev, ...newSettings }, DEFAULT_SETTINGS));
  }, []);

  const handleImportBeatmap = async (map: Beatmap) => {
    setCustomMaps(prev => {
      const filtered = prev.filter(m => m.id !== map.id);
      return [map, ...filtered];
    });
    try {
      await storageManager.saveBeatmap(map);
    } catch (e) {
      console.error('Failed to persist imported beatmap to IndexedDB:', e instanceof Error ? e.message : String(e));
    }
  };

  const handleImportPackage = async (packageId: string, name: string, blob: Blob, maps: Beatmap[]) => {
    await storageManager.savePackageWithBeatmaps(packageId, name, blob, maps);
    setCustomMaps(prev => {
      const importedIds = new Set(maps.map(map => map.id));
      return [...maps, ...prev.filter(map => !importedIds.has(map.id))];
    });
    // Unzip song art immediately (background-only) so Song Select backdrops
    // and banners are ready before the user browses to the new songs.
    preloadBeatmapBackgrounds(maps);
  };

  const handleDeleteSongGroup = async (mapIds: string[]) => {
    try {
      for (const mapId of mapIds) {
        await storageManager.deleteBeatmapAndCleanup(mapId);
      }
      setCustomMaps(prev => prev.filter(m => !mapIds.includes(m.id)));
      setSelectedBeatmap(prev => prev && mapIds.includes(prev.id) ? null : prev);
    } catch (e) {
      console.error('Failed to delete song group:', e instanceof Error ? e.message : String(e));
    }
  };

  const handleApplyCatalogUpdates = async (selected: CatalogUpdateCandidate[], declined: CatalogUpdateCandidate[]) => {
    const declinedIds = new Set(declined.map((candidate) => candidate.map.id));
    for (const candidate of declined) {
      const localMap = convertCatalogMapToLocal(candidate.map);
      await storageManager.saveBeatmap(localMap);
    }
    if (declined.length > 0) {
      setCustomMaps((prev) => prev.map((map) => declinedIds.has(map.id) ? convertCatalogMapToLocal(map) : map));
    }

    for (const candidate of selected) {
      const replacementBlob = await downloadBeatmapsetArchive(
        candidate.sourceSetId,
        () => {},
        () => {},
        MAX_COMPRESSED_SIZE_BYTES,
      );
      const replacementBuffer = await replacementBlob.arrayBuffer();
      const zip = await JSZip.loadAsync(replacementBuffer);
      validateZipLimits(zip);
      const extractionBudget = createZipExtractionBudget();
      const replacementMaps: Beatmap[] = [];
      for (const fileKey of Object.keys(zip.files)) {
        const entry = zip.files[fileKey];
        if (!entry || entry.dir || !fileKey.toLowerCase().endsWith('.osu')) continue;
        const raw = await extractZipEntry(entry, fileKey, extractionBudget);
        const content = decodeBoundedUtf8(raw, `Beatmap file ${fileKey}`);
        const parsed = parseBeatmap(content, fileKey);
        if (!parsed || parsed.notes.length === 0) continue;
        const [md5, sha256] = await Promise.all([computeChecksum(raw, 'md5'), computeChecksum(raw, 'sha256')]);
        if (candidate.latestChart.checksum.toLowerCase() !== md5.toLowerCase() && candidate.latestChart.checksum.toLowerCase() !== sha256.toLowerCase()) continue;
        parsed.id = candidate.latestRevisionId;
        parsed.catalogSetId = `osuapi_${candidate.sourceSetId}`;
        parsed.catalogMapId = candidate.latestRevisionId;
        parsed.chartRevisionId = candidate.latestRevisionId;
        parsed.sourceSetId = candidate.sourceSetId;
        parsed.sourceChartId = candidate.latestChart.id;
        parsed.checksum = candidate.latestChart.checksum.toLowerCase();
        parsed.checksumMd5 = md5;
        parsed.checksumSha256 = sha256;
        parsed.checksumAlgorithm = inferChecksumAlgorithm(candidate.latestChart.checksum);
        parsed.rankStatus = candidate.latestSet.status;
        parsed.isServerMap = true;
        const replacementPackageId = `osuapi_${candidate.sourceSetId}_rev_${candidate.latestChart.checksum.toLowerCase()}`;
        parsed.packageId = replacementPackageId;
        parsed.parentPackageId = replacementPackageId;
        (parsed as Beatmap & { originalContent?: string }).originalContent = content;
        parsed.beatmapHash = computeBeatmapHash(parsed);
        if (candidate.latestChart.starRating > 0) {
          parsed.starRating = candidate.latestChart.starRating;
          parsed.starRatingSource = 'osu-api-download';
        }
        replacementMaps.push(parsed);
      }
      if (replacementMaps.length === 0) throw new Error(`Could not validate the replacement chart for ${candidate.map.title}.`);
      const packageId = `osuapi_${candidate.sourceSetId}_rev_${candidate.latestChart.checksum.toLowerCase()}`;
      // Stage the validated replacement before touching the existing map or
      // its history. A storage failure must not destroy the user's playable
      // chart, scores, or replays without a replacement being persisted.
      await storageManager.savePackageWithBeatmaps(packageId, `${candidate.latestSet.title}.osz`, replacementBlob, replacementMaps);
      await storageManager.deleteBeatmapAndCleanup(candidate.map.id);
      setPlayHistory((prev) => {
        const next = prev.filter((record) =>
          record.beatmapId !== candidate.map.id &&
          record.chartRevisionId !== candidate.map.chartRevisionId &&
          record.catalogMapId !== candidate.map.catalogMapId &&
          record.beatmapHash !== candidate.map.beatmapHash,
        );
        return persistPlayHistory(next);
      });
      setCustomMaps((prev) => [
        ...replacementMaps,
        ...prev.filter((map) => map.id !== candidate.map.id),
      ]);
    }
  };

  const handleSelectMap = (map: Beatmap) => {
    replayLoadGenerationRef.current++;
    setActiveReplayRecord(null); // Fresh clean live playthrough
    const cloned = {
      ...map,
      notes: map.notes ? map.notes.map(n => ({ ...n })) : []
    };
    setSelectedBeatmap(cloned);
    setHasPlayedThisSession(true);
    navigateScreen('play');
  };

  const releaseBeatmapAssets = (map: Beatmap | null) => {
    if (!map) return;
    const cached = storageManager.lruMediaCache.get(map.id);
    if (!cached) {
      AssetLifecycleManager.releaseSpecific(map.audioUrl);
      AssetLifecycleManager.releaseSpecific(map.videoUrl);
      AssetLifecycleManager.releaseSpecific(map.bgUrl);
      for (const url of Object.values(map.hitSoundUrls || {})) AssetLifecycleManager.releaseSpecific(url);
      return;
    }
    for (const [current, retained] of [
      [map.audioUrl, cached.audioUrl],
      [map.videoUrl, cached.videoUrl],
      [map.bgUrl, cached.bgUrl],
    ] as Array<[string | undefined, string]>) {
      if (current && current !== retained) AssetLifecycleManager.releaseSpecific(current);
    }
    for (const [name, current] of Object.entries(map.hitSoundUrls || {})) {
      if (current && current !== cached.hitSoundUrls[name]) AssetLifecycleManager.releaseSpecific(current);
    }
  };

  const handleGameplayFinish = (finalScore: ScoreState, replayFrames: ReplayFrame[] = [], hitErrors?: number[]) => {
    // Session-only precision samples; never persisted (AGENTS.md storage contract).
    setLastHitErrors(hitErrors && hitErrors.length > 0 ? [...hitErrors] : null);
    void FullscreenManager.exitFocusMode();

    // Only commit to performance logs if they are NOT playing a spectator replay and it's a mania map (mode 3, or undefined/null/keyCount in mania range)
    const isMania = selectedBeatmap && (
      selectedBeatmap.mode === 3 ||
      selectedBeatmap.mode === undefined ||
      selectedBeatmap.mode === null ||
      (selectedBeatmap.keyCount >= 1 && selectedBeatmap.keyCount <= 10)
    );

    const newRecordId = `play_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

    const hasNoFailMod = (settings.selectedMods || []).some(mod => mod.toUpperCase() === 'NF');
    const shouldKeepRun = !finalScore.failed || hasNoFailMod;

    if (selectedBeatmap && !activeReplayRecord && isMania && (finalScore.completed || finalScore.failed) && !finalScore.isAutoplay && shouldKeepRun) {
      const targetBm = activePlayBeatmap || selectedBeatmap;
      const localName = settings.localDisplayName?.trim();

      const newRecord = createPlayHistoryRecord({
        id: newRecordId,
        timestamp: Date.now(),
        beatmap: targetBm,
        scoreState: finalScore,
        replayFrames,
        recordedSettings: settings,
        mods: settings.selectedMods,
        replaySource: 'guest-local',
        holdRules: { holdRulesVersion: LAZER_HOLD_RULES_VERSION },
      });
      if (localName) newRecord.playedBy = localName;

      setPlayHistory(prev => {
         const appended = historyLimit > 0 ? [newRecord, ...prev].slice(0, historyLimit) : [newRecord, ...prev];
        if (typeof window !== 'undefined') {
          // Quota-safe: evict oldest-first until the payload fits so the
          // newest play is never a memory-only ghost that vanishes on reload.
          return persistPlayHistory(appended);
        }
        return appended;
      });
    }

    if (!finalScore.completed || finalScore.failed) {
      // "pre exited or failed maps will not get the score screen/ will just replay the song/ go back to the song select"
      releaseBeatmapAssets(selectedBeatmap);
      setActiveReplayRecord(null);
      setSelectedBeatmap(null);
      setScoreState(null);
       navigateScreen('select');
      return;
    }

    // Do NOT clear spectator frames here so that the results selection knows we are in replay mode.
    // When finishing a spectator replay, anchor the results screen to that exact record so the
    // detailed options (watch/export/delete) resolve for own-history replays; for autoplay and
    // others' replays (not in playHistory) the lookup naturally yields no activeRecord, which
    // keeps the limited results view as intended.
    setScoreState({ ...finalScore, recordId: activeReplayRecord?.id || newRecordId });
    setSessionStatsRecordId(activeReplayRecord?.id || newRecordId);
    navigateScreen('results');
  };

  const handleRetrySong = () => {
    replayLoadGenerationRef.current++;
    releaseBeatmapAssets(selectedBeatmap);
    setActiveReplayRecord(null);
    setLastHitErrors(null);
    setSessionStatsRecordId(null);
    setSelectedBeatmap(null);
    navigateScreen('select');
  };

  // Lazer toolbar is position:fixed (out of flow), so the main viewport must
  // reserve its height — otherwise page tops (e.g. Song Select search/filters)
  // render underneath it. All skins use the Argon top bar (single implementation).
  const showLazerToolbar = !(currentScreen === 'menu' && menuPhase === 'idle') && currentScreen !== 'play';
  // Retired /backgrounds/ art (and any unsafe URL) sanitizes to '', which
  // means no picture: fall back to the triangles animation, never a file request.
  const activeSanitizedBg = activeBackgroundUrl ? sanitizeCssUrl(activeBackgroundUrl) : '';

  return (
    <div
      id="application-container" 
      className={`bg-[#050508] text-white flex flex-col font-sans selection:bg-cyan-300 selection:text-[#041321] relative h-screen h-dvh ${
        (currentScreen === 'menu' || currentScreen === 'play' || currentScreen === 'select' || currentScreen === 'history' || currentScreen === 'results') ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'
      }`}
    >
      <LazerDebugSmoke />
      <ComingSoonNotificationStack toasts={errorToasts} onDismiss={dismissErrorToast} />
      {/* UNIFIED DYNAMIC CROSS-FADING BACKGROUND LAYER */}
      <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden select-none bg-[#050508]">
        {currentScreen !== 'play' && currentScreen !== 'menu' && currentScreen !== 'select' && currentScreen !== 'history' && currentScreen !== 'results' && !activeSanitizedBg && (
          <TriangleField uncapped={settings.uncappedMenuMotion === true} />
        )}
        <AnimatePresence initial={false}>
          {currentScreen !== 'play' && currentScreen !== 'menu' && activeSanitizedBg && (
            <motion.div
              key={activeSanitizedBg}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 bg-cover bg-center bg-no-repeat bg-fixed"
              style={{
                backgroundImage: `url("${activeSanitizedBg}")`
              }}
            />
          )}
        </AnimatePresence>
        {/* Atmospheric vignette to ensure contrast */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/25 pointer-events-none" />
      </div>

      {/* 1. ARGON TOP BAR (all skins, single implementation) */}
      {/* Hidden on menu idle cookie and during live play. */}
      <LazerToolbar
        visible={showLazerToolbar}
        onOpenSettings={openSettings}
        onGoHome={() => {
          setMenuPhase('idle');
          leaveProfilePath('menu');
        }}
        onOpenListing={() => {
          if (currentScreenRef.current === 'play') return;
          setShowFindBeatmapOverlay((prev) => !prev);
        }}
        onToggleNowPlaying={() => {
          if (!canUseNowPlaying(currentScreenRef.current)) return;
          setIsNowPlayingOpen((prev) => !prev);
        }}
        onNowPlayingHoverChange={handleNowPlayingHoverChange}
        isListingOpen={showFindBeatmapOverlay}
        isNowPlayingOpen={isNowPlayingPanelOpen}
        localDisplayName={settings.localDisplayName}
        notifications={notifications}
        onDismissNotification={dismissNotification}
        onClearNotifications={clearNotifications}
      />

      {/* Now Playing player bar (hover opens, click/F6 pins), docked top-right. */}
      <AnimatePresence>
        {isNowPlayingPanelOpen && canUseNowPlaying(currentScreen) && (
          <NowPlayingPanel
            track={nowPlayingDisplayTrack}
            isPlaying={nowPlayingIsPlaying}
            currentTime={nowPlayingPosition}
            duration={nowPlayingDuration}
            shuffle={nowPlayingShuffle}
            controlsEnabled={nowPlayingControlsEnabled}
            loading={nowPlayingLoading}
            onToggleShuffle={() => setNowPlayingShuffle((prev) => !prev)}
            onPrevious={handleNowPlayingPrevious}
            onTogglePlay={handleNowPlayingTogglePlay}
            onNext={handleNowPlayingNext}
            onSeek={handleNowPlayingSeek}
            onHoverChange={handleNowPlayingHoverChange}
          />
        )}
      </AnimatePresence>

      {/* 2. CORE VIEWPORTS */}
      <main
        id="app-main-viewport"
        className={`flex-1 flex flex-col min-h-0 relative ${
          (currentScreen === 'menu' || currentScreen === 'play' || currentScreen === 'select' || currentScreen === 'history' || currentScreen === 'results')
            ? 'w-full h-full'
            : 'py-6 md:py-12 px-4 md:px-6 z-10'
        }${showLazerToolbar ? ' pt-[40px]' : ''}`}
      >
        <AnimatePresence mode="wait">
          {currentScreen === 'menu' && (
            <motion.div
              key="menu"
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="w-full h-full relative"
            >
              <MainMenu
                onNavigate={(screen) => {
                  leaveProfilePath(screen as GameScreen);
                }}
                onOpenSettings={openSettings}
                onOpenBrowse={() => setShowFindBeatmapOverlay(true)}
                phase={menuPhase}
                onPhaseChange={setMenuPhase}
                inputDisabled={showSettings || showFindBeatmapOverlay}
                menuMotionUncapped={settings.uncappedMenuMotion === true}
              />
            </motion.div>
          )}

          {currentScreen === 'select' && (
            <motion.div
              key="select"
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="w-full flex-1 min-h-0 h-full flex flex-col"
            >
              <SongSelect
                settings={settings}
                updateSettings={updateSettings}
                onSelectMap={handleSelectMap}
                onOpenSettings={openSettings}
                customMaps={customMaps}
                shouldAutoSelectOnMount={hasPlayedThisSession || songSelectVisitRef.current}
                freshEntry={freshSongSelectEntry}
                isLoading={!mapsReady}
                previewPaused={nowPlayingPreviewPaused}
                previewHandoff={songSelectHandoff}
                onPreviewTrackChange={handlePreviewTrackChange}
                onRegisterStep={handleRegisterSongSelectStep}
                 onImportBeatmap={handleImportBeatmap}
                 onImportPackage={handleImportPackage}
                onDeleteSongGroup={handleDeleteSongGroup}
                onBack={() => navigateScreen('menu')}
                onOpenOnlineCatalog={() => setShowFindBeatmapOverlay(true)}
                onNotification={(title, detail) => addNotification(title, detail)}
                onErrorNotification={(detail) => addErrorToast('Song Select error', detail, 'ban')}
                onWatchReplay={handleWatchReplay}
                playHistory={playHistory}
              />
            </motion.div>
          )}

          {currentScreen === 'play' && selectedBeatmap && activePlayBeatmap && (
            <motion.div
              key="play"
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="w-full flex-1 flex flex-col"
            >
                <GameplayScreen
                  beatmap={activePlayBeatmap}
                  settings={settings}
                  updateSettings={updateSettings}
                  onFinish={handleGameplayFinish}
                  onBack={() => {
                    replayLoadGenerationRef.current++;
                    void FullscreenManager.exitFocusMode();
                    const returnScreen = activeReplayRecord ? 'history' : 'select';
                    setActiveReplayRecord(null);
                    releaseBeatmapAssets(selectedBeatmap);
                    setSelectedBeatmap(null);
                    navigateScreen(returnScreen);
                  }}
                  onExitToSelect={() => {
                    replayLoadGenerationRef.current++;
                    void FullscreenManager.exitFocusMode();
                    setActiveReplayRecord(null);
                    releaseBeatmapAssets(selectedBeatmap);
                    setSelectedBeatmap(null);
                    navigateScreen('select');
                  }}
                  replayRecord={activeReplayRecord}
                />
            </motion.div>
          )}

          {currentScreen === 'results' && scoreState && selectedBeatmap && activePlayBeatmap && (
            <motion.div
              key="results"
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="w-full h-full overflow-hidden flex items-center justify-center"
            >
              <ResultsScreen
                scoreState={scoreState}
                beatmap={activePlayBeatmap}
                playHistory={playHistory}
                currentMods={settings.selectedMods}
                hitErrors={lastHitErrors}
                sessionStatsRecordId={sessionStatsRecordId}
                playerName={settings.localDisplayName}
                onRetry={handleRetrySong}
                onWatchReplay={(record) => {
                  setViewingHistoryResult(false);
                  return handleWatchReplay(record);
                }}
                onDeleteRecord={handleDeleteHistoryRecord}
                onBack={() => {
                  replayLoadGenerationRef.current++;
                  void FullscreenManager.exitFocusMode();
                  const returnScreen = activeReplayRecord ? 'history' : (viewingHistoryResult ? 'history' : 'select');
                  setActiveReplayRecord(null);
                  setViewingHistoryResult(false);
                  releaseBeatmapAssets(selectedBeatmap);
                  setSelectedBeatmap(null);
                  navigateScreen(returnScreen);
                }}
                onBackToHistory={viewingHistoryResult ? () => {
                  releaseBeatmapAssets(selectedBeatmap);
                  setViewingHistoryResult(false);
                  setScoreState(null);
                  setSelectedBeatmap(null);
                  navigateScreen('history');
                } : undefined}
              />
            </motion.div>
          )}

          {currentScreen === 'history' && (
            <motion.div
              key="history"
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="w-full h-full overflow-hidden"
            >
                <PlayHistoryScreen
                  history={playHistory}
                  allBeatmaps={customMaps}
                  setHistoryBgUrl={setHistoryBgUrl}
                  downloadingSetIds={downloadingSetIds}
                  onWatchReplay={(record) => {
                    setViewingHistoryResult(false);
                    return handleWatchReplay(record);
                  }}
                  onViewResult={(record) => {
                    setActiveReplayRecord(null);
                    setLastHitErrors(null);
                    setSessionStatsRecordId(null);
                    setScoreState(record.scoreState);
                    const baseId = record.beatmapId.includes('_converted_')
                      ? record.beatmapId.split('_converted_')[0]
                      : record.beatmapId;
                    const bm = customMaps.find(m =>
                      m.id === record.beatmapId ||
                      (baseId && m.id === baseId) ||
                      (record.catalogMapId && m.catalogMapId === record.catalogMapId) ||
                      (record.beatmapHash && m.beatmapHash === record.beatmapHash)
                    );
                    if (bm) {
                        const cloned = {
                          ...bm,
                          notes: bm.notes ? bm.notes.map(n => ({ ...n })) : []
                        };
                        setSelectedBeatmap(cloned);
                        setViewingHistoryResult(true);
                        navigateScreen('results');
                    }
                  }}
                  onClearHistory={handleClearHistory}
                  onDeleteRecord={handleDeleteHistoryRecord}
                  onImportRecords={handleImportRecords}
                  onResolveReplayImport={handleResolveReplayImport}
                  historyLimit={historyLimit}
                  onSetHistoryLimit={handleSetHistoryLimit}
                  settings={settings}
                  onBack={() => navigateScreen('menu')}
                  onSelectSong={() => navigateScreen('select')}
               />
            </motion.div>
          )}

        </AnimatePresence>
      </main>

      <SettingsScreen
        open={showSettings && currentScreen !== 'play'}
        onClose={() => setShowSettings(false)}
        settings={settings}
        updateSettings={updateSettings}
        onNotification={addNotification}
        onUpdateNotification={updateNotification}
        onErrorNotification={(detail) => addErrorToast('Settings import error', detail, 'ban')}
      />

      <OnlineBeatmapCatalog
        open={showFindBeatmapOverlay && currentScreen !== 'play'}
        onClose={() => setShowFindBeatmapOverlay(false)}
        customMaps={customMaps}
        playHistory={playHistory}
        onImportPackage={handleImportPackage}
        onApplyCatalogUpdates={handleApplyCatalogUpdates}
        onNotification={addNotification}
        onUpdateNotification={updateNotification}
        onErrorNotification={(detail) => addErrorToast('Catalogue error', detail, 'ban')}
      />

      {!booted && (
        <LoadingScreen
          customMaps={customMaps}
          mapsReady={mapsReady}
          startupMapReady={startupMapReady}
          onStartPressed={handleBootStartPressed}
          onEntered={handleBootEntered}
        />
      )}

      {settings.showFpsCounter === true && (
        <GlobalFpsOverlay belowToolbar={showLazerToolbar} />
      )}

      <SmallScreenGate />
    </div>
  );
}
