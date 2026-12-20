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

export type NoteType = 'normal' | 'hold';
export type HoldRulesVersion = 3;

export type StarRatingSource = 'osu-api-download' | 'chart-content' | 'legacy-fallback';

export interface HitSample {
  normalSet: number;
  additionSet: number;
  index: number;
  volume: number;
  filename?: string | undefined;
}

export interface HitObject {
  id: string;
  time: number; // in milliseconds
  column: number;
  type: NoteType;
  endTime?: number | undefined; // for hold notes (in milliseconds)
  
  // Gameplay state trackers
  hitTime?: number | undefined;    // timestamp when hit
  releaseTime?: number | undefined; // timestamp when released (for hold notes)
  isHit: boolean;
  isReleased: boolean;
  isMissed: boolean;
  isHoldFailed: boolean; // if released early
  isHeadHit?: boolean | undefined;
  tailEngagedTime?: number | undefined;
  tailRequiresRepress?: boolean | undefined;
  releaseGraceUntil?: number | undefined; // For brief key-bounces / re-keying
  isReleaseMissed?: boolean | undefined;
  isReleaseHit?: boolean | undefined;
  earlyReleaseTime?: number | undefined;
  tailResumedTime?: number | undefined;
  releaseZoneArmedTime?: number | undefined;
  holdRulesVersion?: HoldRulesVersion | undefined;
  holdState?: import('./gameplay/mania/ruleset/holdNote').HoldNoteState | undefined;
  hitSound?: number | undefined;
  hitSample?: HitSample | undefined;

  // Source coordinates retained for shared lane/visual fallback geometry.
  x?: number | undefined; // 0-512
  y?: number | undefined; // 0-384
}

export interface TimingControlPoint {
  timeMs: number;
  beatLength: number;
  uninherited: boolean;
  scrollVelocityMultiplier: number;
}

export interface BeatmapMetadata {
  title: string;
  artist: string;
  bpm: number;
  creator: string;
  difficulty: string;
  keyCount: number;
  duration: number; // in seconds
  audioUrl?: string | undefined;
  videoUrl?: string | undefined;
  videoStartTime?: number | undefined; // storyboard video start offset (in milliseconds)
  previewTime?: number | undefined; // .osu General:PreviewTime in ms; negative/undefined means unset
  bgUrl?: string | undefined;
  coverUrl?: string | undefined;
  hitSoundUrls?: Record<string, string> | undefined;
  id: string;
  mode?: 3 | undefined; // osu!mania only

  // Canonical identity fields
  catalogSetId?: string | null | undefined;
  catalogMapId?: string | null | undefined;
  beatmapHash?: string | undefined;
  isServerMap?: boolean | undefined;
  chartRevisionId?: string | null | undefined;
  checksum?: string | undefined;
  checksumAlgorithm?: 'md5' | 'sha256' | undefined;
  checksumMd5?: string | undefined;
  checksumSha256?: string | undefined;
  // Owning beatmapset package, when the chart came from a saved/imported set.
  packageId?: string | undefined;
  parentPackageId?: string | undefined;
  isCached?: boolean | undefined;
  sourceSetId?: number | undefined;
  sourceChartId?: number | undefined;
  starRating?: number | undefined;
  starRatingSource?: StarRatingSource | undefined;
  starRatingVersion?: number | undefined;
  // Rank status persisted at catalog-download time (ranked/loved/graveyard
  // + raw osu! states like approved/qualified/pending/wip). Display mapping
  // lives in the rank-status resolver; missing means unknown (LOCAL pill).
  rankStatus?: string | undefined;
}

export interface Beatmap extends BeatmapMetadata {
  notes: HitObject[];
  healthDrainRate: number; // 0-10
  overallDifficulty: number; // 0-10 (affects judgement window)
  approachRate?: number | undefined; // 0-10 (display / DA; mania still ships AR in .osu)
  timingPoints: TimingControlPoint[];
  sliderMultiplier: number;
  baseBeatLength?: number | undefined;
  breaks?: Array<{ startTime: number; endTime: number }> | undefined;
}

export type JudgementType = 'perfect' | 'great' | 'good' | 'ok' | 'meh' | 'miss';

export interface ColumnJudgementCounts {
  column: number;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  okCount: number;
  mehCount: number;
  missCount: number;
}

export interface JudgementWindow {
  type: JudgementType;
  name: string;
  windowMs: number;
  baseScore: number;
  healthDelta: number;
  color: string;
  glowColor: string;
}

export interface PenarBreakdown {
  total: number | null; // null = not yet computed
  version: string; // e.g. 'penar-stub-0'
  starRating: number | null;
  accuracy: number;
  maxCombo: number;
  missCount: number;
  mods: string[];
}

export interface ScoreState {
  score: number;
  combo: number;
  maxCombo: number;
  health: number; // 0 to 100
  greatCount: number;
  perfectCount: number;
  goodCount: number;
  okCount: number;
  mehCount: number;
  missCount: number;
  accuracy: number;
  completed: boolean;
  failed: boolean;
  recordId?: string | undefined;
  unstableRate: number | null;
  hitErrorSampleCount: number;
  comboBreakCount?: number | undefined;
  columnJudgements: ColumnJudgementCounts[];
  progressionSamples?: ScoreProgressionSample[] | undefined;
  isAutoplay?: boolean | undefined;
  penar?: PenarBreakdown | null | undefined;
}

export interface ReplayFrame {
  timeMs: number;
  keysPressed: boolean[];
}

/** One periodic (score, combo, accuracy) snapshot taken during a play. */
export interface ScoreProgressionSample {
  timeMs: number;
  score: number;
  combo: number;
  accuracy: number;
}

export type ReplaySource = 'guest-local' | 'account-local' | 'server-remote' | 'imported';

/** Chart provenance written to `.rmr` v4 files. `local` means no osu! origin. */
export type BeatmapStatus = 'ranked' | 'approved' | 'qualified' | 'loved' | 'graveyard' | 'pending' | 'wip' | 'local';

export type UploadEligibility =
  | 'eligible'
  | 'ineligible_local_map'
  | 'ineligible_autoplay'
  | 'ineligible_failed'
  | 'ineligible_mode'
  | 'ineligible_no_replay_frames';

export type UploadStatus = 'local_only' | 'pending' | 'uploaded' | 'failed';

export interface ReplayClientInfo {
  userAgent: string;
  browser: string;
  os: string;
  platform: string;
  language: string;
  timezone: string;
  timezoneOffset: number;
  screenWidth?: number | undefined;
  screenHeight?: number | undefined;
  appVersion: string;
}

/** Device info written at the top level (`exportDeviceInfo`) of a `.rmr` v4 file. */
export interface ReplayExportDeviceInfo extends ReplayClientInfo {
  exportedAt: number;
}

/** One record as written to a `.rmr` v4 file. Derived statistics are intentionally absent. */
export interface RmrRecord {
  playId: string;
  username: string;
  beatmapStatus: BeatmapStatus;
  timestamp: number;
  checksumAlgorithm: 'md5' | 'sha256';
  beatmapID: number;
  beatmapsetID: number;
  rhythmManiaID: string;
  beatmapHash: string;
  holdRulesVersion: 3;
  keyCount: number;
  score: number;
  accuracy: number;
  maxCombo: number;
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  okCount: number;
  mehCount: number;
  missCount: number;
  grade: string;
  completed: boolean;
  failed: boolean;
  mods: string[];
  replayFrames: ReplayFrame[];
}

export interface PlayHistoryRecord {
  id: string;
  timestamp: number;
  beatmapId: string;
  beatmapTitle: string;
  beatmapArtist: string;
  keyCount: number;
  score: number;
  accuracy: number;
  maxCombo: number;
  grade: string;
  failed: boolean;
  scoreState: ScoreState;
  replayFrames: ReplayFrame[];
  recordedSettings?: Partial<GameSettings> | undefined;
  mods?: string[] | undefined;

  // Versioned replay schema & canonical catalog identity fields
  schemaVersion?: number | undefined; // internal history shape; `.rmr` files are schema 4
  username?: string | undefined; // player label from `.rmr` v4 (`guest-local` until accounts exist)
  beatmapStatus?: BeatmapStatus | undefined;
  beatmapID?: number | undefined; // osu! difficulty id; 0 for local charts in `.rmr` v4
  beatmapsetID?: number | undefined; // osu! set id; -1 for local charts in `.rmr` v4
  rhythmManiaID?: string | undefined; // `rm_<beatmapID>_<beatmapsetID>_<checksum>` or `rm_local`
  replaySource?: ReplaySource | undefined;
  catalogSetId?: string | null | undefined; // e.g., 'osuapi_12345'
  catalogMapId?: string | null | undefined; // e.g., 'osuapi_12345_b67890_checksum'
  chartRevisionId?: string | null | undefined;
  checksum?: string | undefined;
  checksumAlgorithm?: 'md5' | 'sha256' | undefined;
  beatmapHash?: string | undefined; // deterministic hash of content or metadata
  uploadEligibility?: UploadEligibility | undefined;
  uploadStatus?: UploadStatus | undefined;
  isServerCatalogMap?: boolean | undefined;
  holdRulesVersion?: HoldRulesVersion | undefined;

  // Extended metadata for .rmr exports (v3)
  sourceSetId?: number | null | undefined;
  sourceChartId?: number | null | undefined;
  beatmapDifficulty?: string | undefined;
  playedBy?: string | null | undefined;
  clientInfo?: ReplayClientInfo | null | undefined;
}

export interface KeyBindings {
  [keyCount: number]: string[]; // maps column counts (1..10) to key arrays (e.g. ['d', 'f', 'j', 'k'])
}

/** User-selectable canvas pixel ratio. Higher is sharper at more GPU cost. */
export type RenderPixelRatio = 1 | 1.5 | 2;

/** Note-body drawing style for the non-Argon bar skins. */
export type BarSkinStyle = 'rhythmplus' | 'rhythmplus-dynamic' | 'triangles';

export interface DifficultyAdjustSettings {
  overallDifficulty?: number | undefined; // 0..10
  healthDrainRate?: number | undefined; // 0..10
}

export interface GameSettings {
  scrollSpeed: number; // multiplier or speed factor (e.g., 20)
  lockScrollSpeedDuringPlay?: boolean | undefined; // lock scroll speed during gameplay (cannot change mid-map)
  audioOffsetMs: number; // in milliseconds (positive means audio is delayed)
  visualOffsetMs: number; // in milliseconds (positive means visual notes are delayed)
  hitsoundVolume: number; // 0 to 1
  musicVolume: number; // 0 to 1
  previewVolume: number; // 0 to 1 multiplier applied to song previews
  launchMusicVolume: number; // 0 to 1 multiplier applied to the game launch menu song
  masterVolume: number; // 0 to 1 applied to all gameplay audio
  defaultKeyCount: number; // 1..10
  keyBindings: KeyBindings;
  scrollUpwards: boolean; // whether notes scroll upwards rather than downwards
  backgroundVideoOpacity: number; // background video opacity (0 to 1)
  gameplayBackgroundDim: number; // gameplay background dim / solid-black lane background shielding opacity (0 to 1)
  songSelectBackgroundDim?: number | undefined; // song select cover artwork dim overlay opacity (0 to 1)
  songSelectBackgroundDisabled?: boolean | undefined; // whether the Song Select backdrop picture is completely disabled
  backgroundVideoDisabled?: boolean | undefined; // whether background video playback is completely disabled
  backgroundVideoOffsetMs?: number | undefined; // manual user adjuster for video playback delay (milliseconds)
  renderPixelRatio?: RenderPixelRatio | undefined; // user-selectable canvas pixel ratio
  skinId?: string | undefined; // 'argon' (default) | 'custom' (RhythmPlus bar skins) | 'osk:<id>' (imported .osk skin)
  customSkinColors?: string[] | undefined; // user parsed custom colors: [blueKeyColor, whiteKeyColor, accentKeyColor, cyanKeyColor, holdNoteColor]
  customSkinName?: string | undefined;
  barSkinStyle?: BarSkinStyle | undefined;
  laneColorsByKeyCount?: Record<number, string[]> | undefined; // per-lane receptor colors for 1K-10K

  judgementOpacity?: number | undefined; // 0.0 to 1.0 (opacity for judgement text)
  judgementSize?: number | undefined; // 0.1 to 1.0 (font size scaling multiplier, default 0.5 = 50%)
  judgementPositionY?: number | undefined; // vertical screen position in percent
  comboPositionY?: number | undefined; // vertical screen position of the combo counter in percent (separate from judgement text)
  laneSeparatorOpacity?: number | undefined; // 0.0 to 1.0 (opacity for lane divider lines)
  playfieldWidthPercent?: number | undefined; // width of lanes as percent of screen width (5 to 30, default 15)
  selectedMods?: string[] | undefined; // list of active gameplay modifiers (e.g., 'NF', 'HD', 'HR', 'DT')
  startKey?: string | undefined; // pre-play start keybind
  backKey?: string | undefined; // pre-play/replay back or exit keybind
  pauseKey?: string | undefined; // gameplay pause/resume keybind
  retryKey?: string | undefined; // gameplay quick retry keybind
  skipIntroKey?: string | undefined; // gameplay skip-intro keybind
  compensateOutputLatency?: boolean | undefined; // subtract measured baseLatency+outputLatency from the judgement clock
  applyBeatmapScrollVelocity?: boolean | undefined;
  showMeasureLines?: boolean | undefined; // visual-only osu!lazer-style measure guide lines across the lanes
  enableSongPreview?: boolean | undefined; // play an audio preview of the selected map on Song Select
  showFpsCounter?: boolean | undefined; // render a small performance readout (FPS, frame time, input latency) on every screen
  uncappedMenuMotion?: boolean | undefined; // render the menu background at full display rate instead of the ~30fps eco throttle
  showPenarDuringPlay?: boolean | undefined; // display PENAR slot below accuracy during gameplay
  localDisplayName?: string | undefined; // optional device-local player name; not an account
  difficultyAdjust?: DifficultyAdjustSettings | undefined; // Difficulty Adjust (DA) mod overrides
}

export type GameScreen = 'menu' | 'select' | 'play' | 'results' | 'settings' | 'history';
