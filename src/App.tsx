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

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Settings as SettingsIcon,
  Music2,
  RotateCcw,
  Hammer,
  Swords,
  Compass,
  UserRound,
  MessageSquareWarning,
  LogOut,
  ChevronDown,
  Loader2,
  LogIn,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  Paintbrush,
  Menu,
  X,
} from 'lucide-react';
import { MainMenu } from './components/MainMenu';
import LoginModal from './components/LoginModal';
import BetaNoticeModal from './components/BetaNoticeModal';
import SettingsScreen from './components/SettingsScreen';
import PersonalHistoryScreen from './components/PersonalHistoryScreen';
import ProfileScreen from './components/ProfileScreen';
import EditProfileScreen from './components/EditProfileScreen';
import OnlineBeatmapCatalog from './components/OnlineBeatmapCatalog';
import SkinScreen from './components/SkinScreen';
import { GameScreen, GameSettings, Beatmap, ScoreState, ReplayFrame, PlayHistoryRecord, UploadStatus } from './types';
import { AnimatePresence, motion, type Variants } from 'motion/react';
import SongSelect from './components/SongSelect';
import GameplayCanvas from './components/GameplayCanvas';
import ResultsScreen from './components/ResultsScreen';
import JSZip from 'jszip';
import { storageManager } from './utils/storageManager';
import { convertBeatmapKeyCount, parseBeatmap } from './utils/beatmapParser';
import { unpackBeatmap } from './utils/unpackHelper';
import { sanitizeSettings, sanitizeHistoryRecord, sanitizeCssUrl, MAX_COMPRESSED_SIZE_BYTES, validateZipLimits, createZipExtractionBudget, decodeBoundedUtf8 } from './utils/securityLimits';
import { createPlayHistoryRecord, migrateAndNormalizeBeatmaps, computeBeatmapHash, findMatchingBeatmap } from './utils/replayManager';
import { HOLD_TICK_RULES_VERSION, holdTickIntervalMs } from './utils/holdTickRules';
import { extractZipEntry } from './utils/zipResolver';
import { uploadReplayRecord } from './utils/replayClient';
import { AssetLifecycleManager } from './utils/assetLifecycle';
import { computeChecksum, inferChecksumAlgorithm } from './utils/checksum';
import { AuthUser, fetchCurrentUser, logoutUser, initiateGoogleSignIn } from './utils/authClient';
import { FullscreenManager } from './utils/fullscreenManager';
import { previewPlayer } from './utils/previewPlayer';
import type { ProfileTarget, ProfileTargetInput } from './utils/profileClient';
import { downloadBeatmapsetArchive, searchOsuBeatmapSetId } from './utils/osuTokenManager';
import { resolveSkinTheme } from './render/skinTheme';
import { cssColorToHex, parseCssColor } from './render/color';


const DEFAULT_MENU_BACKGROUNDS = [
  '- Y u m i J i-.webp',
  'Arushii.webp',
  'Ferineon.webp',
  'MPDisplay.webp',
  'PEALEERD_TAK.webp',
  'Porukana.webp',
  'RedcXca.webp',
  'Sm0llBanana.webp',
  'THICC Jeff.webp',
  'Triantafyllia.webp',
  'YellowX21.webp',
  'mimile1606.webp',
  'nikio.webp',
  'serr.webp',
  'soncak.webp',
  'wxyz.webp'
] as const;

function getRandomDefaultBackground(): string {
  return `/backgrounds/${DEFAULT_MENU_BACKGROUNDS[Math.floor(Math.random() * DEFAULT_MENU_BACKGROUNDS.length)]}`;
}

const PAGE_TRANSITION_VARIANTS = {
  initial: { opacity: 0, y: 14, scale: 0.995 },
  animate: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] } },
  exit: { opacity: 0, y: -10, scale: 0.995, transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] } }
} satisfies Variants;

const LOCAL_STORAGE_SETTINGS_KEY = 'rhythm_mania_v1_settings';
const LOCAL_STORAGE_CUSTOM_MAPS_KEY = 'rhythm_mania_v1_custom_maps';

import {
  BABYLON_PLAYFIELD_WIDTH_MAX,
  BABYLON_PLAYFIELD_WIDTH_MIN,
  DEFAULT_SETTINGS,
  PLAYFIELD_WIDTH_MAX,
  PLAYFIELD_WIDTH_MIN,
  HISTORY_LIMIT_UNLIMITED,
  SCROLL_SPEED_MAX,
  SCROLL_SPEED_MIN,
} from './components/settings/defaultSettings';

const BETA_NOTICE_DISMISSED_KEY = 'rhythm_mania_beta_notice_dismissed';
const V1_BETA_URL = 'https://v1.rhythm-mania.com';

type AppRoute = {
  screen: GameScreen;
  profileTarget: ProfileTarget | null;
  settingsOpen: boolean;
};

function resolveRoute(pathname: string): AppRoute {
  if (pathname === '/profile/edit' || pathname === '/profile/edit/') {
    return { screen: 'editprofile', profileTarget: null, settingsOpen: false };
  }
  const profilePath = pathname.match(/^\/profile\/([^/]+)\/?$/);
  if (profilePath) {
    let value = profilePath[1];
    try { value = decodeURIComponent(value); } catch { /* keep the encoded route value for the API error */ }
    const kind = /^[A-Za-z0-9]{16}$/.test(value) ? 'userId' : 'handle';
    return { screen: 'profile', profileTarget: { kind, value }, settingsOpen: false };
  }
  if (pathname === '/profile' || pathname === '/profile/') {
    return { screen: 'profile', profileTarget: null, settingsOpen: false };
  }
  const paths: Record<string, GameScreen> = {
    '/select': 'select',
    '/play': 'play',
    '/results': 'results',
    '/history': 'history',
    '/settings': 'menu',
    '/skins': 'skins',
  };
  return {
    screen: paths[pathname] || 'menu',
    profileTarget: null,
    settingsOpen: pathname === '/settings',
  };
}

export default function App() {
  const [path, setPath] = useState<string>(() => typeof window !== 'undefined' ? window.location.pathname : '/');
  const initialRoute = resolveRoute(typeof window !== 'undefined' ? window.location.pathname : '/');
  const [profileTarget, setProfileTarget] = useState<ProfileTarget | null>(initialRoute.profileTarget);
  const [currentScreen, setCurrentScreen] = useState<GameScreen>(initialRoute.screen);
  const [selectedBeatmap, setSelectedBeatmap] = useState<Beatmap | null>(null);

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
    const href = screen === 'menu' ? '/' : `/${screen}`;
    navigateToPath(href);
  }, [navigateToPath]);

  const openSettings = useCallback(() => setShowSettings(true), []);

  const openProfile = useCallback((target: ProfileTargetInput) => {
    const resolved: ProfileTarget = typeof target === 'string' ? { kind: 'userId', value: target } : target;
    navigateToPath(`/profile/${encodeURIComponent(resolved.value)}`);
  }, [navigateToPath]);

  const openEditProfile = useCallback(() => {
    navigateToPath('/profile/edit');
  }, [navigateToPath]);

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

  // Sync profile route from URL path
  useEffect(() => {
    const route = resolveRoute(path);
    if ((route.screen === 'play' || route.screen === 'results') && !selectedBeatmap) {
      setProfileTarget(null);
      setCurrentScreen('menu');
      setShowSettings(false);
      if (typeof window !== 'undefined' && window.location.pathname === path) {
        window.history.replaceState({}, '', '/');
      }
      if (path !== '/') setPath('/');
      return;
    }
    setProfileTarget(route.profileTarget);
    setCurrentScreen(route.screen);
    setShowSettings(route.settingsOpen);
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
  const [scoreState, setScoreState] = useState<ScoreState | null>(null);
  const [lastHitErrors, setLastHitErrors] = useState<number[] | null>(null);
  const [customMaps, setCustomMaps] = useState<Beatmap[]>([]);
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
  const [menuBgUrl] = useState<string>(() => getRandomDefaultBackground());
  const [skinBgUrl] = useState<string>(() => getRandomDefaultBackground());
  const [songSelectBgUrl, setSongSelectBgUrl] = useState<string>(() => getRandomDefaultBackground());
  const [historyBgUrl, setHistoryBgUrl] = useState<string>(() => getRandomDefaultBackground());

  const activeBackgroundUrl = React.useMemo(() => {
    if (currentScreen === 'select') return songSelectBgUrl;
    if (currentScreen === 'history') return historyBgUrl;
    if (currentScreen === 'skins') return skinBgUrl;
    if (currentScreen === 'results') {
      return selectedBeatmap?.bgUrl || menuBgUrl;
    }
    return menuBgUrl;
  }, [currentScreen, songSelectBgUrl, historyBgUrl, skinBgUrl, selectedBeatmap, menuBgUrl]);

  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showFindBeatmapOverlay, setShowFindBeatmapOverlay] = useState<boolean>(false);

  // Performance history states
  const [playHistory, setPlayHistory] = useState<PlayHistoryRecord[]>([]);
  const [historyLimit, setHistoryLimit] = useState<number>(50);

  // User account & auth state
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showBetaNotice, setShowBetaNotice] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const previousMasterVolumeRef = useRef<number | null>(null);

  const openLoginModal = () => {
    setAuthError(null);
    setShowLoginModal(true);
  };

  // Bootstrap current user session on mount
  useEffect(() => {
    fetchCurrentUser().then((user) => {
      setCurrentUser(user);
      setAuthLoading(false);
    });
  }, []);

  // Pre-release beta notice on startup (unless "Do not ask me again" was checked)
  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && localStorage.getItem(BETA_NOTICE_DISMISSED_KEY) !== 'true') {
        setShowBetaNotice(true);
      }
    } catch {
      setShowBetaNotice(true);
    }
  }, []);

  const handleBetaStay = useCallback((doNotAskAgain: boolean) => {
    if (doNotAskAgain) {
      try {
        localStorage.setItem(BETA_NOTICE_DISMISSED_KEY, 'true');
      } catch {
        /* storage unavailable — popup will show again next visit */
      }
    }
    setShowBetaNotice(false);
  }, []);

  const handleBetaGoToV1 = useCallback((doNotAskAgain: boolean) => {
    if (doNotAskAgain) {
      try {
        localStorage.setItem(BETA_NOTICE_DISMISSED_KEY, 'true');
      } catch {
        /* storage unavailable — still navigate */
      }
    }
    setShowBetaNotice(false);
    window.location.href = V1_BETA_URL;
  }, []);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    await initiateGoogleSignIn(
      (user) => {
        setCurrentUser(user);
        setAuthError(null);
        setShowLoginModal(false);
      },
      (errMsg) => {
        setAuthError(errMsg);
      }
    );
  };

  const requestSignOut = () => {
    setIsAccountMenuOpen(false);
    setShowLogoutConfirm(true);
  };

  const handleSignOut = async () => {
    setShowLogoutConfirm(false);
    const success = await logoutUser();
    if (success) {
      setCurrentUser(null);
      setAuthError(null);
    } else {
      setAuthError('Sign out failed. Please try again.');
    }
  };

  useEffect(() => {
    if (!isAccountMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(event.target as Node)) {
        setIsAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsAccountMenuOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAccountMenuOpen]);

  useEffect(() => {
    if (!isMobileMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        mobileMenuRef.current &&
        !mobileMenuRef.current.contains(event.target as Node) &&
        !(event.target as HTMLElement)?.closest('#header-mobile-menu-btn')
      ) {
        setIsMobileMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsMobileMenuOpen(false);
    };
    const handleResize = () => {
      if (window.innerWidth >= 768) {
        setIsMobileMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    setIsAccountMenuOpen(false);
    setIsMobileMenuOpen(false);
  }, [path]);

  useEffect(() => {
    const syncFullscreenState = () => setIsFullscreen(FullscreenManager.isFullscreenActive());
    syncFullscreenState();
    document.addEventListener('fullscreenchange', syncFullscreenState);
    document.addEventListener('webkitfullscreenchange', syncFullscreenState);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreenState);
      document.removeEventListener('webkitfullscreenchange', syncFullscreenState);
    };
  }, []);

  const toggleFullscreen = async () => {
    if (FullscreenManager.isFullscreenActive()) {
      await FullscreenManager.exitFocusMode();
    } else {
      await FullscreenManager.enterFocusMode(document.documentElement);
    }
    setIsFullscreen(FullscreenManager.isFullscreenActive());
  };

  const toggleMute = () => {
    if (isMuted) {
      updateSettings({ masterVolume: previousMasterVolumeRef.current ?? DEFAULT_SETTINGS.masterVolume });
      previousMasterVolumeRef.current = null;
      setIsMuted(false);
      return;
    }

    previousMasterVolumeRef.current = settings.masterVolume > 0
      ? settings.masterVolume
      : DEFAULT_SETTINGS.masterVolume;
    updateSettings({ masterVolume: 0 });
    setIsMuted(true);
  };
  const [activeReplayRecord, setActiveReplayRecord] = useState<PlayHistoryRecord | null>(null);
  const [downloadingSetIds, setDownloadingSetIds] = useState<number[]>([]);
  const replayLoadGenerationRef = useRef(0);
  const [viewingHistoryResult, setViewingHistoryResult] = useState(false);
  // Tracks whether the user has played a map this browser session. Used to
  // decide whether Song Select should auto-resume the last selected map: only
  // post-gameplay returns auto-select; fresh app loads do not.
  const [hasPlayedThisSession, setHasPlayedThisSession] = useState(false);

  const activePlayBeatmap = React.useMemo(() => {
    if (!selectedBeatmap) return null;
    
    const activeMods = activeReplayRecord
      ? (activeReplayRecord.mods || activeReplayRecord.recordedSettings?.selectedMods || [])
      : (settings.selectedMods || []);
    const activeKeyChangeMod = activeMods.find(m => /^K[2-9]$/.test(m));
    
    if (activeKeyChangeMod) {
      const targetKeys = parseInt(activeKeyChangeMod.substring(1), 10);
      if (targetKeys >= 2 && targetKeys <= 9 && targetKeys !== selectedBeatmap.keyCount) {
        return convertBeatmapKeyCount(selectedBeatmap, targetKeys);
      }
    }
    return selectedBeatmap;
  }, [selectedBeatmap, settings.selectedMods, activeReplayRecord]);

  // Preload default backgrounds for instant, low-latency visual performance
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const defaultBgs = [
        '/backgrounds/- Y u m i J i-.webp',
        '/backgrounds/Arushii.webp',
        '/backgrounds/Ferineon.webp',
        '/backgrounds/MPDisplay.webp',
        '/backgrounds/PEALEERD_TAK.webp',
        '/backgrounds/Porukana.webp',
        '/backgrounds/RedcXca.webp',
        '/backgrounds/Sm0llBanana.webp',
        '/backgrounds/THICC Jeff.webp',
        '/backgrounds/Triantafyllia.webp',
        '/backgrounds/YellowX21.webp',
        '/backgrounds/mimile1606.webp',
        '/backgrounds/nikio.webp',
        '/backgrounds/serr.webp',
        '/backgrounds/soncak.webp',
        '/backgrounds/wxyz.webp'
      ];
      defaultBgs.forEach(src => {
        const img = new Image();
        img.src = src;
      });
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      try {
        const storedHistory = localStorage.getItem('rhythm_mania_v1_play_history');
        if (storedHistory) {
          const parsed = JSON.parse(storedHistory);
          if (Array.isArray(parsed)) {
            const sanitized = parsed
              .map(item => sanitizeHistoryRecord(item, DEFAULT_SETTINGS, customMaps, {
                allowFailed: Boolean((item as { replaySource?: string } | null)?.replaySource === 'imported'),
              }))
              .filter((item): item is PlayHistoryRecord => item !== null);
            setPlayHistory(sanitized);
            if (sanitized.length !== parsed.length) {
              localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(sanitized));
            }
          }
        }
        
        const storedLimit = localStorage.getItem('rhythm_mania_v1_history_limit');
        if (storedLimit) {
          const parsedLimit = Number(storedLimit);
           if (parsedLimit === 9999 || parsedLimit === HISTORY_LIMIT_UNLIMITED || storedLimit.toLowerCase() === 'unlimited') {
             setHistoryLimit(HISTORY_LIMIT_UNLIMITED);
           } else if (!isNaN(parsedLimit) && parsedLimit >= 5 && parsedLimit <= 500) {
            setHistoryLimit(parsedLimit);
          } else {
            setHistoryLimit(50);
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
          migrated.uploadEligibility !== record.uploadEligibility
        ) {
          changed = true;
          return migrated;
        }
        return record;
      }).filter((item): item is PlayHistoryRecord => item !== null);

      if (changed && typeof window !== 'undefined') {
        try {
          localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(reSanitized));
        } catch (e) {
          console.error('Failed to persist re-migrated play history:', e);
        }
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
        try {
          localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(updated));
        } catch (e) {
          console.error('Failed to persist history deleted state:', e);
        }
      }
      return updated;
    });
  };

  // Merges sanitized imported replay records into history; returns how many were new.
  // Also auto-downloads any missing beatmapsets referenced by sourceSetId.
  const extractRecordSourceSetId = (record: PlayHistoryRecord | any): number | null => {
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

  const handleImportRecords = (records: PlayHistoryRecord[]): number => {
    const existingIds = new Set(playHistory.map(r => r.id));
    const fresh = records.filter(r => !existingIds.has(r.id));
    if (fresh.length === 0) return 0;
    setPlayHistory(prev => {
       const merged = historyLimit > 0 ? [...fresh, ...prev].slice(0, historyLimit) : [...fresh, ...prev];
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(merged));
        } catch (e) {
          console.error('Failed to persist imported replays:', e);
        }
      }
      return merged;
    });
    void (async () => {
      const resolvedSetIds: number[] = [];
      for (const r of fresh) {
        let setId = extractRecordSourceSetId(r);
        if (!setId && r.beatmapTitle) {
          setId = await searchOsuBeatmapSetId(r.beatmapTitle, r.beatmapArtist);
        }
        if (typeof setId === 'number' && Number.isFinite(setId) && setId > 0 && !resolvedSetIds.includes(setId)) {
          resolvedSetIds.push(setId);
        }
      }
      const missingSetIds = resolvedSetIds.filter(setId =>
        !customMaps.some(m => m.sourceSetId === setId || String(m.catalogSetId || '').replace(/^osuapi_/, '') === String(setId))
      );
      if (missingSetIds.length > 0) {
        setDownloadingSetIds(prev => Array.from(new Set([...prev, ...missingSetIds])));
      }
      for (const setId of missingSetIds) {
        try {
          const blob = await downloadBeatmapsetArchive(setId, () => {}, () => {}, MAX_COMPRESSED_SIZE_BYTES);
          if (blob.size > MAX_COMPRESSED_SIZE_BYTES) continue;
          const arrayBuffer = await blob.arrayBuffer();
          const zip = await JSZip.loadAsync(arrayBuffer);
          validateZipLimits(zip);
          const extractionBudget = createZipExtractionBudget();
          const osuFiles = Object.keys(zip.files).filter(f => f.toLowerCase().endsWith('.osu') && !zip.files[f].dir);
          if (osuFiles.length === 0) continue;
          const importedMaps: Beatmap[] = [];
          const pkgId = `osuapi_${setId}`;
          for (const fileKey of osuFiles) {
            const rawContent = await extractZipEntry(zip.files[fileKey], fileKey, extractionBudget);
            const content = decodeBoundedUtf8(rawContent, `Beatmap file ${fileKey}`);
            const parsed = parseBeatmap(content, fileKey);
            if (!parsed) continue;
            const md5 = await computeChecksum(rawContent, 'md5');
            const sha256 = await computeChecksum(rawContent, 'sha256');
            const chartRevisionId = `osuapi_${setId}_b0_${md5}`;
            (parsed as unknown as Record<string, unknown>).id = chartRevisionId;
            (parsed as unknown as Record<string, unknown>).catalogSetId = pkgId;
            (parsed as unknown as Record<string, unknown>).catalogMapId = chartRevisionId;
            (parsed as unknown as Record<string, unknown>).chartRevisionId = chartRevisionId;
            (parsed as unknown as Record<string, unknown>).checksum = md5;
            (parsed as unknown as Record<string, unknown>).checksumMd5 = md5;
            (parsed as unknown as Record<string, unknown>).checksumSha256 = sha256;
            (parsed as unknown as Record<string, unknown>).checksumAlgorithm = 'md5';
            (parsed as unknown as Record<string, unknown>).isServerMap = true;
            (parsed as unknown as Record<string, unknown>).packageId = pkgId;
            (parsed as unknown as Record<string, unknown>).parentPackageId = pkgId;
            (parsed as unknown as Record<string, unknown>).sourceSetId = setId;
            (parsed as unknown as Record<string, unknown>).coverUrl = `https://assets.ppy.sh/beatmaps/${setId}/covers/slimcover@2x.jpg`;
            (parsed as unknown as Record<string, unknown>).isCached = true;
            (parsed as unknown as Record<string, unknown>).beatmapHash = computeBeatmapHash(parsed);
            importedMaps.push(parsed as Beatmap);
          }
          if (importedMaps.length > 0) {
            await storageManager.savePackageWithBeatmaps(pkgId, `Beatmapset ${setId}`, new Blob([arrayBuffer]), importedMaps);
            setCustomMaps(prev => {
              const existing = new Set(prev.map(m => m.id));
              const newOnes = importedMaps.filter(m => !existing.has(m.id));
              return [...newOnes, ...prev];
            });
          }
        } catch (e) {
          console.warn(`Auto-download for beatmapset ${setId} failed:`, e);
        } finally {
          setDownloadingSetIds(prev => prev.filter(id => id !== setId));
        }
      }
    })();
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
            localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(truncated));
            return truncated;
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

    // Auto-download missing osu! mirror beatmaps for replay playback (browser → Catboy/osudl).
    const catalogSetId = record.catalogSetId;
    const chartRevisionId = record.chartRevisionId;
    let catalogEntry: any = null;
    let sourceSetId = extractRecordSourceSetId(record);

    if (chartRevisionId) {
      try {
        const res = await fetch(`/api/catalog/chart?chartRevisionId=${encodeURIComponent(chartRevisionId)}`, { credentials: 'include' });
        if (!isCurrentOperation()) return { success: false, error: 'Replay loading was superseded.' };
        if (res.ok) {
          const json = await res.json();
          if (json.success && json.data) {
            catalogEntry = json.data;
            const sid = Number(json.data.sourceSetId);
            if (Number.isInteger(sid) && sid > 0) sourceSetId = sid;
          }
        }
      } catch (err) {
        console.warn('Error querying catalog for replay auto-download:', err);
      }
    }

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

    setDownloadingSetIds(prev => Array.from(new Set([...prev, sourceSetId!])));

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
      const osuFiles = Object.keys(zip.files).filter(f => f.toLowerCase().endsWith('.osu') && !zip.files[f].dir);
      if (osuFiles.length === 0) throw new Error('No .osu files in beatmap package');

      const importedMaps: Beatmap[] = [];
      const pkgId = catalogEntry?.cloudSetId || catalogSetId || (sourceSetId ? `osuapi_${sourceSetId}` : null) || (chartRevisionId && /^osuapi_\d+/.test(chartRevisionId) ? chartRevisionId.split('_').slice(0, 2).join('_') : null);
      if (!pkgId) throw new Error('Replay has no verified cloud set identity');
      const targetChecksum = typeof catalogEntry?.checksum === 'string'
        ? catalogEntry.checksum.toLowerCase()
        : typeof record.checksum === 'string' ? record.checksum.toLowerCase() : null;
      const targetChecksumAlgorithm = catalogEntry?.checksumAlgorithm === 'sha256' || catalogEntry?.checksumAlgorithm === 'md5'
        ? catalogEntry.checksumAlgorithm
        : record.checksumAlgorithm || (targetChecksum ? inferChecksumAlgorithm(targetChecksum) : null);
      const targetFilename = typeof catalogEntry?.originalOsuFilename === 'string'
        ? catalogEntry.originalOsuFilename.replace(/\\/g, '/').split('/').pop()?.toLowerCase()
        : null;

      for (const fileKey of osuFiles) {
        const rawContent = await extractZipEntry(zip.files[fileKey], fileKey, extractionBudget);
        const content = decodeBoundedUtf8(rawContent, `Beatmap file ${fileKey}`);
        const parsed = parseBeatmap(content, fileKey);
        if (!parsed) continue;

        const [md5, sha256] = await Promise.all([
          computeChecksum(rawContent, 'md5'),
          computeChecksum(rawContent, 'sha256'),
        ]);

        const normalizedFileName = fileKey.replace(/\\/g, '/').split('/').pop()?.toLowerCase();
        const isTarget = Boolean(
          (targetChecksum && (md5.toLowerCase() === targetChecksum || sha256.toLowerCase() === targetChecksum)) ||
          (targetFilename && normalizedFileName === targetFilename) ||
          (chartRevisionId && (chartRevisionId.includes(md5) || chartRevisionId.includes(sha256))) ||
          (record.beatmapDifficulty && parsed.difficulty?.toLowerCase() === record.beatmapDifficulty.toLowerCase() && parsed.keyCount === record.keyCount)
        );

        const mapChartRevisionId = isTarget && chartRevisionId
          ? chartRevisionId
          : `osuapi_${sourceSetId}_b0_${md5}`;

        const mapId = isTarget && chartRevisionId ? chartRevisionId : mapChartRevisionId;

        const fullMap: Beatmap & Record<string, unknown> = {
          ...parsed,
          id: mapId,
          catalogSetId: pkgId,
          catalogMapId: mapChartRevisionId,
          chartRevisionId: isTarget ? (chartRevisionId || mapChartRevisionId) : mapChartRevisionId,
          checksum: md5,
          checksumAlgorithm: 'md5',
          isServerMap: Boolean(catalogEntry?.isActive || isTarget),
          packageId: pkgId,
          parentPackageId: pkgId,
          sourceSetId: sourceSetId || parsed.sourceSetId,
          coverUrl: (sourceSetId || parsed.sourceSetId)
            ? `https://assets.ppy.sh/beatmaps/${sourceSetId || parsed.sourceSetId}/covers/slimcover@2x.jpg`
            : parsed.coverUrl,
          isCached: true,
          beatmapHash: computeBeatmapHash(parsed),
        };
        importedMaps.push(fullMap as Beatmap);
      }

      if (importedMaps.length === 0) throw new Error('Failed to parse beatmap files');

      await storageManager.savePackageWithBeatmaps(pkgId, catalogEntry?.title || importedMaps[0]?.title || 'Downloaded Beatmap', new Blob([arrayBuffer]), importedMaps);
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
    loadMapsFromIndexedDB();
  }, []);

  const updateSettings = useCallback((newSettings: Partial<GameSettings>) => {
    setSettings(prev => {
      const updated = { ...prev, ...newSettings };
      const renderEngine = updated.skinId === 'rhythmmania-3d' || updated.renderEngine === 'babylon' ? 'babylon' : 'canvas';
      const widthMin = renderEngine === 'babylon' ? BABYLON_PLAYFIELD_WIDTH_MIN : PLAYFIELD_WIDTH_MIN;
      const widthMax = renderEngine === 'babylon' ? BABYLON_PLAYFIELD_WIDTH_MAX : PLAYFIELD_WIDTH_MAX;
      const requestedWidth = Number(updated.playfieldWidthPercent !== undefined ? updated.playfieldWidthPercent : 40);
       const playfieldWidthPercent = Number.isFinite(requestedWidth)
        ? Math.max(widthMin, Math.min(widthMax, requestedWidth))
         : Math.max(widthMin, Math.min(widthMax, 40));
       const sizeMax = renderEngine === 'babylon'
          ? 1.2
          : updated.playfieldStyle === 'circle'
            ? 1.5
            : (updated.squareRenderStyle === 'rhythmplus' || updated.squareRenderStyle === 'rhythmplus-dynamic') ? 1.1 : 1.05;
      const safePayload: GameSettings = {
        scrollSpeed: Number(updated.scrollSpeed !== undefined ? updated.scrollSpeed : 21),
        audioOffset: Number(updated.audioOffset !== undefined ? updated.audioOffset : 0),
        visualOffset: Number(updated.visualOffset !== undefined ? updated.visualOffset : 0),
        hitsoundVolume: Number(updated.hitsoundVolume !== undefined ? updated.hitsoundVolume : 0.60),
        musicVolume: Number(updated.musicVolume !== undefined ? updated.musicVolume : 0.75),
        previewVolume: Number(updated.previewVolume !== undefined ? updated.previewVolume : 0.70),
        masterVolume: Number(updated.masterVolume !== undefined ? updated.masterVolume : 1.0),
        keyMode: Number(updated.keyMode !== undefined ? updated.keyMode : 4),
        bindings: {},
        upsurfaceNoteMode: renderEngine === 'babylon'
          ? false
          : (updated.upsurfaceNoteMode === true || String(updated.upsurfaceNoteMode) === 'true'),
        videoOpacity: 1.0,
        backgroundDim: Number(updated.backgroundDim !== undefined ? updated.backgroundDim : 0.60),
        menuBackgroundDim: Number(updated.menuBackgroundDim !== undefined ? updated.menuBackgroundDim : 0.30),
        disableVideo: Boolean(updated.disableVideo),
        videoOffset: Number(updated.videoOffset !== undefined ? updated.videoOffset : 0),
        disableParticles: Boolean(updated.disableParticles),
        limitDprToOne: false,
        skinId: updated.skinId || 'custom',
        customSkinColors: updated.customSkinColors,
        customSkinName: updated.customSkinName,
        squareRenderStyle: updated.squareRenderStyle || 'rhythmmania',
         receptorColorsByKeyCount: updated.receptorColorsByKeyCount || {},
        noteOpacity: updated.noteOpacity !== undefined ? Number(updated.noteOpacity) : 1.0,
        receptorOpacity: updated.receptorOpacity !== undefined ? Number(updated.receptorOpacity) : 1.0,
        judgementOpacity: updated.judgementOpacity !== undefined ? Number(updated.judgementOpacity) : 1.0,
         judgementSize: updated.judgementSize !== undefined ? Number(updated.judgementSize) : 1.0,
         judgementPositionY: updated.judgementPositionY !== undefined ? Math.max(20, Math.min(85, Number(updated.judgementPositionY))) : 50,
        laneSeparatorOpacity: updated.laneSeparatorOpacity !== undefined ? Number(updated.laneSeparatorOpacity) : 0.30,
        circleSize: updated.circleSize !== undefined ? Number(updated.circleSize) : 1.0,
        noteSizeMultiplier: updated.noteSizeMultiplier !== undefined ? Math.max(0.60, Math.min(1.00, Number(updated.noteSizeMultiplier))) : 1.0,
        receptorSizeMultiplier: updated.receptorSizeMultiplier !== undefined ? Math.max(0.60, Math.min(1.00, Number(updated.receptorSizeMultiplier))) : 1.0,
        playfieldStyle: updated.playfieldStyle || 'square',
         playfieldWidthPercent,
        progressBarTop: updated.progressBarTop === true || String(updated.progressBarTop) === 'true',
        selectedMods: updated.selectedMods || [],
        bindPause: updated.bindPause !== undefined ? String(updated.bindPause) : 'escape',
        bindRetry: updated.bindRetry !== undefined ? String(updated.bindRetry) : 'r',
        bindSkipIntro: updated.bindSkipIntro !== undefined ? String(updated.bindSkipIntro) : 'enter',
         renderEngine,
        babylonFloor: updated.babylonFloor !== undefined ? Boolean(updated.babylonFloor) : true,
        enableMapSV: updated.enableMapSV !== false,
        disableLaneShake: Boolean(updated.disableLaneShake),
        enableSongPreview: updated.enableSongPreview !== false,
        showFpsCounter: Boolean(updated.showFpsCounter),
      };

      if (updated.bindings) {
        for (const k of Object.keys(updated.bindings)) {
          const numKey = Number(k);
          if (!isNaN(numKey) && Array.isArray(updated.bindings[numKey])) {
            safePayload.bindings[numKey] = updated.bindings[numKey].map(bind => String(bind));
          }
        }
      }

      return safePayload;
    });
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
      (selectedBeatmap.keyCount >= 2 && selectedBeatmap.keyCount <= 9)
    );

    const newRecordId = `play_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;

    const hasNoFailMod = (settings.selectedMods || []).some(mod => mod.toUpperCase() === 'NF');
    const shouldKeepRun = !finalScore.failed || hasNoFailMod;

    if (selectedBeatmap && !activeReplayRecord && isMania && (finalScore.completed || finalScore.failed) && !finalScore.isAutoplay && shouldKeepRun) {
      const targetBm = activePlayBeatmap || selectedBeatmap;
      const isUserLoggedIn = Boolean(currentUser);
      const replaySource = isUserLoggedIn ? 'account-local' : 'guest-local';

      let newRecord = createPlayHistoryRecord({
        id: newRecordId,
        timestamp: Date.now(),
        beatmap: targetBm,
        scoreState: finalScore,
        replayFrames,
        recordedSettings: settings,
        mods: settings.selectedMods,
        replaySource: replaySource,
        holdRules: { holdRulesVersion: HOLD_TICK_RULES_VERSION, holdTickIntervalMs },
      });
      if (currentUser?.username) newRecord.playedBy = currentUser.username;

      const shouldUpload = isUserLoggedIn && newRecord.uploadEligibility === 'eligible';

      if (shouldUpload) {
        newRecord = {
          ...newRecord,
          uploadStatus: 'pending',
        };
      }

      setPlayHistory(prev => {
         const appended = historyLimit > 0 ? [newRecord, ...prev].slice(0, historyLimit) : [newRecord, ...prev];
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(appended));
          } catch (e) {
            console.error('History save error:', e);
          }
        }
        return appended;
      });

      if (shouldUpload) {
        uploadReplayRecord(newRecord).then((result) => {
          const finalStatus: UploadStatus = result.success ? result.uploadStatus : 'failed';
          setPlayHistory(prev => {
            const updated = prev.map(rec => rec.id === newRecordId ? { ...rec, uploadStatus: finalStatus } : rec);
            if (typeof window !== 'undefined') {
              try {
                localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(updated));
              } catch (e) {
                console.error('History save error:', e);
              }
            }
            return updated;
          });
        });
      }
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
    navigateScreen('results');
  };

  const handleRetrySong = () => {
    replayLoadGenerationRef.current++;
    releaseBeatmapAssets(selectedBeatmap);
    setActiveReplayRecord(null);
    setLastHitErrors(null);
    setSelectedBeatmap(null);
    navigateScreen('select');
  };

  return (
    <div
      id="application-container" 
      className={`bg-[#050508] text-white flex flex-col font-sans selection:bg-cyan-300 selection:text-[#041321] relative h-screen h-dvh ${
        (currentScreen === 'menu' || currentScreen === 'play' || currentScreen === 'select' || currentScreen === 'history' || currentScreen === 'results' || currentScreen === 'skins') ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'
      }`}
    >
      {/* UNIFIED DYNAMIC CROSS-FADING BACKGROUND LAYER */}
      <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden select-none bg-[#050508]">
        <AnimatePresence initial={false}>
          {currentScreen !== 'play' && activeBackgroundUrl && (
            <motion.div
              key={activeBackgroundUrl}
              initial={{ opacity: 0, scale: 1.02 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="absolute inset-0 bg-cover bg-center bg-no-repeat bg-fixed"
              style={{
                backgroundImage: `linear-gradient(rgba(0, 0, 0, ${settings.menuBackgroundDim ?? 0.3}), rgba(0, 0, 0, ${settings.menuBackgroundDim ?? 0.3})), url("${sanitizeCssUrl(activeBackgroundUrl)}")`
              }}
            />
          )}
        </AnimatePresence>
        {/* Atmospheric vignette to ensure contrast */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-black/25 pointer-events-none" />
      </div>

      {/* Soft glow backdrop (no grid overlay — background art stays clean) */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none z-1">
        <div className="absolute top-[-300px] left-1/4 w-[600px] h-[600px] rounded-full bg-cyan-500/5 blur-[120px] pointer-events-none" />
        <div className="absolute bottom-[-100px] right-10 w-[500px] h-[500px] rounded-full bg-indigo-500/5 blur-[120px] pointer-events-none" />
      </div>

      {/* 1. MASTER HEADER */}
      {currentScreen !== 'play' && (
        <>
          <header
            id="main-header"
            className="sticky top-0 z-30 h-[60px] shrink-0 border-b border-white/[0.08] bg-[#061a34]/95 px-3 shadow-[0_8px_30px_rgba(0,0,0,0.22)] backdrop-blur-xl sm:h-[68px] sm:px-5 md:px-7"
          >
            <div className="mx-auto flex h-full w-full max-w-[1440px] items-center justify-between gap-1 sm:gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  leaveProfilePath('menu');
                }}
                className="group flex shrink-0 items-center gap-2 rounded-xl py-2 pr-2 text-left transition-transform duration-150 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70"
                title="Back to menu"
              >
                <img
                  src="/icons/favicon-64.png"
                  alt="RhythmMania logo"
                  className="h-8 w-8 rounded-lg object-cover shadow-[0_0_16px_rgba(0,176,255,0.4)] transition-shadow duration-150 group-hover:shadow-[0_0_22px_rgba(0,176,255,0.7)] sm:h-9 sm:w-9"
                  draggable={false}
                />
                <span className="text-[1.2rem] font-black leading-none tracking-[-0.04em] text-white sm:text-[1.35rem] md:text-[1.55rem]">
                  Rhythm<span className="text-cyan-300">Mania</span>
                </span>
              </button>

              <nav id="top-nav" aria-label="Primary navigation" className="scrollbar-none hidden min-w-0 flex-1 items-center gap-0.5 overflow-x-auto md:ml-3 md:flex md:gap-1">
                <button
                  id="header-nav-song-select"
                  type="button"
                  onClick={() => leaveProfilePath('select')}
                  className={`group flex h-10 w-9 items-center justify-center gap-2 rounded-xl px-0 text-[11px] font-bold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-auto sm:justify-start sm:px-3 md:px-4 ${currentScreen === 'select' ? 'bg-[#193454] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'}`}
                  title="Song Select"
                >
                  <Music2 className="h-[19px] w-[19px] shrink-0 text-slate-300 transition-colors group-hover:text-cyan-200" />
                  <span className="hidden sm:inline">Song Select</span>
                </button>

                <button
                  id="header-nav-map-maker"
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="group flex h-10 w-9 items-center justify-center gap-2 rounded-xl px-0 text-[11px] font-bold tracking-wide text-slate-500 opacity-75 sm:h-11 sm:w-auto sm:justify-start sm:px-3 md:px-4"
                  title="Map Maker is coming soon"
                >
                  <Hammer className="h-[19px] w-[19px] shrink-0 text-slate-400" />
                  <span className="hidden sm:inline">Map Maker</span>
                </button>

                <button
                  id="header-nav-party"
                  type="button"
                  disabled
                  aria-disabled="true"
                  className="group flex h-10 w-9 items-center justify-center gap-2 rounded-xl px-0 text-[11px] font-bold tracking-wide text-slate-500 opacity-75 sm:h-11 sm:w-auto sm:justify-start sm:px-3 md:px-4"
                  title="Party is coming soon"
                >
                  <Swords className="h-[19px] w-[19px] shrink-0 text-slate-400" />
                  <span className="hidden sm:inline">Party</span>
                </button>

                <button
                  id="header-nav-beatmap-listing"
                  type="button"
                  onClick={() => setShowFindBeatmapOverlay(true)}
                  className="group flex h-10 w-9 items-center justify-center gap-2 rounded-xl px-0 text-[11px] font-bold tracking-wide text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-auto sm:justify-start sm:px-3 md:px-4"
                  title="Beatmap Listing"
                >
                  <Compass className="h-[19px] w-[19px] shrink-0 text-slate-300 transition-colors group-hover:text-cyan-200" />
                  <span className="hidden sm:inline">Beatmap Listing</span>
                </button>

                <button
                  id="header-nav-skins"
                  type="button"
                  onClick={() => {
                    setShowSettings(false);
                    leaveProfilePath('skins');
                  }}
                  className={`group flex h-10 w-9 items-center justify-center gap-2 rounded-xl px-0 text-[11px] font-bold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-auto sm:justify-start sm:px-3 md:px-4 ${currentScreen === 'skins' ? 'bg-[#193454] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'}`}
                  title="Skins"
                >
                  <Paintbrush className="h-[19px] w-[19px] shrink-0 text-slate-300 transition-colors group-hover:text-cyan-200" />
                  <span className="hidden sm:inline">Skins</span>
                </button>

                <button
                  id="header-nav-settings"
                  type="button"
                  onClick={() => showSettings ? setShowSettings(false) : openSettings()}
                  className={`group flex h-10 w-9 items-center justify-center gap-2 rounded-xl px-0 text-[11px] font-bold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-auto sm:justify-start sm:px-3 md:px-4 ${showSettings ? 'bg-[#193454] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'}`}
                  title="Settings"
                >
                  <SettingsIcon className="h-[19px] w-[19px] shrink-0 text-slate-300 transition-colors group-hover:text-cyan-200" />
                  <span className="hidden sm:inline">Settings</span>
                </button>

                <button
                  id="header-nav-history"
                  type="button"
                  onClick={() => leaveProfilePath('history')}
                  className={`group flex h-10 w-9 items-center justify-center gap-2 rounded-xl px-0 text-[11px] font-bold tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-auto sm:justify-start sm:px-3 md:px-4 ${currentScreen === 'history' ? 'bg-[#193454] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'}`}
                  title="History"
                >
                  <RotateCcw className="h-[19px] w-[19px] shrink-0 text-slate-300 transition-colors group-hover:text-cyan-200" />
                  <span className="hidden sm:inline">History</span>
                </button>
              </nav>

              <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
                {/* Desktop Account Menu / Log In (hidden on mobile) */}
                <div className="hidden md:flex items-center gap-1 sm:gap-2">
                  {authLoading ? (
                    <div className="flex h-10 w-9 items-center justify-center rounded-xl border border-white/10 bg-white/[0.04] text-slate-400 sm:h-11 sm:w-[118px]">
                      <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />
                      <span className="ml-2 hidden text-[11px] font-bold sm:inline">Loading</span>
                    </div>
                  ) : currentUser ? (
                    <div ref={accountMenuRef} className="relative">
                      <button
                        id="header-nav-account"
                        type="button"
                        onClick={() => setIsAccountMenuOpen((open) => !open)}
                        className={`group flex h-10 max-w-[9rem] items-center gap-2 rounded-xl border px-2 text-cyan-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:max-w-none sm:px-3.5 ${isAccountMenuOpen ? 'border-cyan-200/50 bg-cyan-300/[0.16]' : 'border-cyan-300/25 bg-cyan-300/[0.08] hover:border-cyan-200/50 hover:bg-cyan-300/[0.14]'}`}
                        title="Open account menu"
                        aria-label={`Open account menu for ${currentUser.username}`}
                        aria-haspopup="menu"
                        aria-expanded={isAccountMenuOpen}
                      >
                        {currentUser.avatarUrl ? (
                          <img src={currentUser.avatarUrl} alt="" className="h-6 w-6 shrink-0 rounded-full object-cover ring-1 ring-cyan-200/40" />
                        ) : (
                          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-cyan-300/20 text-[10px] font-black text-cyan-100 ring-1 ring-cyan-200/40">
                            {currentUser.username.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <span className="min-w-0 truncate text-[11px] font-bold">{currentUser.username}</span>
                        <ChevronDown className={`h-4 w-4 shrink-0 text-cyan-200/80 transition-transform duration-150 ${isAccountMenuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                      </button>

                      {isAccountMenuOpen && (
                        <div
                          role="menu"
                          aria-label="Account menu"
                          className="absolute left-1/2 top-full z-50 mt-2 w-56 -translate-x-1/2 overflow-hidden rounded-lg border border-white/[0.12] bg-[#071932]/95 p-1.5 shadow-[0_14px_35px_rgba(0,0,0,0.42)] backdrop-blur-xl"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAccountMenuOpen(false);
                              openEditProfile();
                            }}
                            className="group flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium text-white/90 transition-colors hover:bg-white/[0.1] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70"
                          >
                            <SettingsIcon className="h-[18px] w-[18px] shrink-0 text-white/90" aria-hidden="true" />
                            <span>Account Settings</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setIsAccountMenuOpen(false);
                              openProfile({ kind: 'userId', value: currentUser.id });
                            }}
                            className="group flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium text-white/90 transition-colors hover:bg-white/[0.1] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70"
                          >
                            <UserRound className="h-[18px] w-[18px] shrink-0 text-white/90" aria-hidden="true" />
                            <span>My Profile</span>
                          </button>
                          <div className="my-1.5 border-t border-white/[0.12]" aria-hidden="true" />
                          <a
                            role="menuitem"
                            href="https://bug-report.rhythm-mania.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setIsAccountMenuOpen(false)}
                            className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium text-white/90 transition-colors hover:bg-white/[0.1] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70"
                          >
                            <MessageSquareWarning className="h-[18px] w-[18px] shrink-0 text-white/90" aria-hidden="true" />
                            <span>Bug Report</span>
                          </a>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={requestSignOut}
                            className="group flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm font-medium text-rose-300 transition-colors hover:bg-rose-400/[0.12] hover:text-rose-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-300/70"
                          >
                            <LogOut className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                            <span>Logout</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <button
                      id="header-nav-login"
                      type="button"
                      onClick={openLoginModal}
                      className="group flex h-10 w-9 items-center justify-center gap-2 rounded-xl border border-cyan-300/25 bg-cyan-300/[0.08] px-0 text-[11px] font-bold text-cyan-100 transition-colors hover:border-cyan-200/50 hover:bg-cyan-300/[0.14] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-auto sm:justify-start sm:px-3.5 cursor-pointer"
                      title="Log in"
                    >
                      <LogIn className="h-[18px] w-[18px] text-cyan-200" />
                      <span className="hidden sm:inline">Log in</span>
                    </button>
                  )}
                </div>

                {/* Fullscreen Button: Visible on both mobile and desktop! */}
                <button
                  id="header-nav-fullscreen"
                  type="button"
                  onClick={() => void toggleFullscreen()}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-11"
                  title={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                >
                  {isFullscreen ? <Minimize2 className="h-[19px] w-[19px]" /> : <Maximize2 className="h-[19px] w-[19px]" />}
                </button>

                {/* Desktop Mute Button (hidden on mobile) */}
                <button
                  id="header-nav-mute"
                  type="button"
                  onClick={toggleMute}
                  className={`hidden md:flex h-10 w-9 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 sm:h-11 sm:w-11 ${isMuted ? 'text-rose-200 hover:bg-white/[0.06]' : 'text-slate-400 hover:bg-white/[0.06] hover:text-white'}`}
                  title={isMuted ? 'Unmute audio' : 'Mute audio'}
                  aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                >
                  {isMuted ? <VolumeX className="h-[19px] w-[19px]" /> : <Volume2 className="h-[19px] w-[19px]" />}
                </button>

                {/* Mobile Hamburger Menu Toggle Button (visible on mobile only) */}
                <button
                  id="header-mobile-menu-btn"
                  type="button"
                  onClick={() => setIsMobileMenuOpen((open) => !open)}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors md:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/70 ${
                    isMobileMenuOpen
                      ? 'border border-cyan-400/40 bg-cyan-500/20 text-cyan-200 shadow-[0_0_12px_rgba(0,176,255,0.3)]'
                      : 'border border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
                  }`}
                  title={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                  aria-label={isMobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
                  aria-expanded={isMobileMenuOpen}
                >
                  {isMobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </button>
              </div>
            </div>
          </header>

          {/* Mobile Navigation Drawer / Dropdown */}
          <AnimatePresence>
            {isMobileMenuOpen && (
              <>
                <motion.div
                  key="mobile-nav-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15 }}
                  onClick={() => setIsMobileMenuOpen(false)}
                  className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm md:hidden"
                  aria-hidden="true"
                />

                <motion.div
                  key="mobile-nav-panel"
                  ref={mobileMenuRef}
                  initial={{ opacity: 0, y: -12, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -12, scale: 0.98 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="fixed left-3 right-3 top-[66px] z-50 max-h-[calc(100vh-80px)] overflow-y-auto rounded-2xl border border-white/[0.14] bg-[#071932]/95 p-3.5 shadow-[0_20px_50px_rgba(0,0,0,0.6),0_0_24px_rgba(0,176,255,0.12)] backdrop-blur-2xl md:hidden"
                >
                  {/* Account / Login Section */}
                  <div className="mb-3">
                    {authLoading ? (
                      <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-slate-400">
                        <Loader2 className="h-4 w-4 animate-spin text-cyan-300" />
                        <span className="text-xs font-bold text-slate-300">Checking authentication...</span>
                      </div>
                    ) : currentUser ? (
                      <div className="rounded-xl border border-cyan-400/20 bg-gradient-to-b from-cyan-500/[0.08] to-transparent p-3">
                        <div className="flex items-center gap-3">
                          {currentUser.avatarUrl ? (
                            <img src={currentUser.avatarUrl} alt="" className="h-10 w-10 rounded-full object-cover ring-2 ring-cyan-400/40" />
                          ) : (
                            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-cyan-300/20 text-sm font-black text-cyan-100 ring-2 ring-cyan-400/40">
                              {currentUser.username.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-bold text-white">{currentUser.username}</div>
                            <div className="truncate font-mono text-[10px] uppercase font-bold tracking-wider text-cyan-300/70">{currentUser.role || 'Player'}</div>
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-1.5 border-t border-white/[0.08] pt-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              setIsMobileMenuOpen(false);
                              openProfile({ kind: 'userId', value: currentUser.id });
                            }}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/[0.08] hover:text-white"
                          >
                            <UserRound className="h-4 w-4 text-cyan-300" />
                            <span>My Profile</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setIsMobileMenuOpen(false);
                              openEditProfile();
                            }}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/[0.08] hover:text-white"
                          >
                            <SettingsIcon className="h-4 w-4 text-cyan-300" />
                            <span>Edit Profile</span>
                          </button>
                          <a
                            href="https://bug-report.rhythm-mania.com"
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => setIsMobileMenuOpen(false)}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-white/[0.08] hover:text-white"
                          >
                            <MessageSquareWarning className="h-4 w-4 text-amber-300" />
                            <span>Bug Report</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => {
                              setIsMobileMenuOpen(false);
                              requestSignOut();
                            }}
                            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/[0.12] hover:text-rose-200"
                          >
                            <LogOut className="h-4 w-4 text-rose-400" />
                            <span>Logout</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          openLoginModal();
                        }}
                        className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-cyan-400/40 bg-gradient-to-r from-cyan-500/20 to-blue-600/20 py-2.5 text-sm font-bold text-cyan-100 shadow-[0_0_20px_rgba(0,176,255,0.15)] transition-all hover:border-cyan-300/60 hover:from-cyan-500/30 hover:to-blue-600/30 cursor-pointer"
                      >
                        <LogIn className="h-4 w-4 text-cyan-300" />
                        <span>Log in with Google</span>
                      </button>
                    )}
                  </div>

                  {/* Navigation Links */}
                  <div className="space-y-1">
                    <div className="px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400">Navigation</div>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        leaveProfilePath('select');
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-colors ${
                        currentScreen === 'select'
                          ? 'border border-cyan-400/30 bg-cyan-500/20 text-cyan-200'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <Music2 className="h-[18px] w-[18px] text-cyan-300" />
                      <span>Song Select</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        setShowFindBeatmapOverlay(true);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      <Compass className="h-[18px] w-[18px] text-cyan-300" />
                      <span>Beatmap Listing</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        setShowSettings(false);
                        leaveProfilePath('skins');
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-colors ${
                        currentScreen === 'skins'
                          ? 'border border-cyan-400/30 bg-cyan-500/20 text-cyan-200'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <Paintbrush className="h-[18px] w-[18px] text-cyan-300" />
                      <span>Skins</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        leaveProfilePath('history');
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-colors ${
                        currentScreen === 'history'
                          ? 'border border-cyan-400/30 bg-cyan-500/20 text-cyan-200'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <RotateCcw className="h-[18px] w-[18px] text-cyan-300" />
                      <span>History</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        openSettings();
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-colors ${
                        showSettings
                          ? 'border border-cyan-400/30 bg-cyan-500/20 text-cyan-200'
                          : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <SettingsIcon className="h-[18px] w-[18px] text-cyan-300" />
                      <span>Settings</span>
                    </button>

                    <div className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-500 opacity-60">
                      <div className="flex items-center gap-3">
                        <Hammer className="h-[18px] w-[18px]" />
                        <span>Map Maker</span>
                      </div>
                      <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Soon</span>
                    </div>

                    <div className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-500 opacity-60">
                      <div className="flex items-center gap-3">
                        <Swords className="h-[18px] w-[18px]" />
                        <span>Party</span>
                      </div>
                      <span className="rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Soon</span>
                    </div>
                  </div>

                  {/* Utilities & Audio */}
                  <div className="mt-3 border-t border-white/[0.08] pt-2.5">
                    <div className="px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400">Controls</div>
                    <button
                      type="button"
                      onClick={toggleMute}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-bold transition-colors ${
                        isMuted ? 'border border-rose-400/20 bg-rose-500/10 text-rose-200' : 'text-slate-300 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        {isMuted ? <VolumeX className="h-[18px] w-[18px] text-rose-400" /> : <Volume2 className="h-[18px] w-[18px] text-cyan-300" />}
                        <span>{isMuted ? 'Audio Muted' : 'Audio Active'}</span>
                      </div>
                      <span className="text-xs font-medium text-slate-400">{isMuted ? 'Tap to unmute' : 'Tap to mute'}</span>
                    </button>
                  </div>
                </motion.div>
              </>
            )}
          </AnimatePresence>
          {authError && (
            <div className="absolute right-4 top-[76px] z-40 max-w-[min(22rem,calc(100vw-2rem))] rounded-xl border border-rose-300/25 bg-rose-950/90 px-4 py-2.5 text-xs text-rose-100 shadow-xl sm:right-6">
              {authError}
            </div>
          )}
        </>
      )}

      {/* 2. CORE VIEWPORTS */}
      <main 
        id="app-main-viewport" 
        className={`flex-1 flex flex-col min-h-0 relative ${
          (currentScreen === 'menu' || currentScreen === 'play' || currentScreen === 'select' || currentScreen === 'history' || currentScreen === 'results' || currentScreen === 'skins')
            ? 'w-full h-full' 
            : 'py-6 md:py-12 px-4 md:px-6 z-10'
        }`}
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
                  if (screen === 'profile') {
                    if (currentUser) openProfile({ kind: 'userId', value: currentUser.id });
                    else openLoginModal();
                    return;
                  }
                  leaveProfilePath(screen as GameScreen);
                }} 
                onOpenSettings={openSettings}
                settings={settings}
                 currentUser={currentUser}
                 authLoading={authLoading}
                onSignIn={openLoginModal}
                onSignOut={requestSignOut}
                authError={authError}
              />
            </motion.div>
          )}

          {currentScreen === 'skins' && (
            <motion.div
              key="skins"
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="h-full w-full overflow-hidden"
            >
                <SkinScreen
                  settings={settings}
                  updateSettings={updateSettings}
                />
            </motion.div>
          )}

          {currentScreen === 'editprofile' && (
            <motion.div
              key="edit-profile"
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="h-full w-full overflow-hidden"
            >
                <EditProfileScreen
                onDone={() => currentUser && openProfile({ kind: 'userId', value: currentUser.id })}
                onBack={() => {
                  if (currentUser) openProfile({ kind: 'userId', value: currentUser.id });
                  else leaveProfilePath('menu');
                }}
               />
            </motion.div>
          )}

          {currentScreen === 'profile' && (
            <motion.div
              key={`profile-${profileTarget ? `${profileTarget.kind}-${profileTarget.value}` : 'search'}`}
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="h-full w-full overflow-hidden"
            >
                <ProfileScreen
                user={currentUser}
                profileTarget={profileTarget}
                onBack={() => leaveProfilePath('menu')}
                onEditProfile={openEditProfile}
                onOpenProfile={openProfile}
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
              className="w-full"
            >
              <SongSelect
                settings={settings}
                updateSettings={updateSettings}
                onSelectMap={handleSelectMap}
                onOpenSettings={openSettings}
                customMaps={customMaps}
                shouldAutoSelectOnMount={hasPlayedThisSession}
                 onImportBeatmap={handleImportBeatmap}
                 onImportPackage={handleImportPackage}
                onDeleteSongGroup={handleDeleteSongGroup}
                 setSongSelectBgUrl={setSongSelectBgUrl}
                 onBack={() => navigateScreen('menu')}
                onOpenOnlineCatalog={() => setShowFindBeatmapOverlay(true)}
                onWatchReplay={handleWatchReplay}
                playHistory={playHistory}
                onAddHistoryRecord={(record) => {
                  setPlayHistory(prev => {
                    if (prev.some(r => r.id === record.id)) return prev;
                     const updated = historyLimit > 0 ? [record, ...prev].slice(0, historyLimit) : [record, ...prev];
                    if (typeof window !== 'undefined') {
                      try {
                        localStorage.setItem('rhythm_mania_v1_play_history', JSON.stringify(updated));
                      } catch (e) {
                        console.error('History save error:', e);
                      }
                    }
                    return updated;
                  });
                }}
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
                <GameplayCanvas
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
                <PersonalHistoryScreen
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
        open={showSettings}
        onClose={() => setShowSettings(false)}
        settings={settings}
        updateSettings={updateSettings}
      />

      <OnlineBeatmapCatalog
        open={showFindBeatmapOverlay}
        onClose={() => setShowFindBeatmapOverlay(false)}
        customMaps={customMaps}
        onImportPackage={handleImportPackage}
      />

      <LoginModal
        isOpen={showLoginModal}
        onClose={() => setShowLoginModal(false)}
        onSignIn={handleGoogleSignIn}
        authLoading={authLoading}
        authError={authError}
      />

      <BetaNoticeModal
        isOpen={showBetaNotice}
        onStay={handleBetaStay}
        onGoToV1={handleBetaGoToV1}
      />

      {showLogoutConfirm && (
        <div
          className="fixed inset-0 z-[200] flex items-center justify-center bg-black/70 px-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="logout-confirm-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-zinc-950 p-6 text-center shadow-2xl">
            <h2 id="logout-confirm-title" className="text-lg font-black text-white">
              Sign out?
            </h2>
            <p className="mt-2 text-sm text-slate-400">
              Are you sure you want to log out of your account?
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-xs font-bold text-slate-300 transition hover:bg-white/10 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSignOut}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-black text-white transition hover:bg-rose-500"
              >
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
