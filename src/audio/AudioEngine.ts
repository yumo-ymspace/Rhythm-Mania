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

import { assertSafeAssetUrl } from '../utils/ui-support/securityLimits';

type BrowserAudioContextConstructor = typeof AudioContext;

function createInteractiveAudioContext(AudioCtxClass: BrowserAudioContextConstructor): AudioContext {
  try {
    return new AudioCtxClass({ latencyHint: 'interactive' });
  } catch {
    return new AudioCtxClass();
  }
}

export type AudioTransportState =
  | 'stopped'
  | 'scheduled-lead-in'
  | 'playing'
  | 'paused-lead-in'
  | 'paused-playback';

/**
 * Gameplay one-shot SFX served from `public/sounds/`.
 *
 * - Default hitsound (no custom map hitsound): `soft-hitwhistle.mp3`.
 * - Map fail: `fail.mp3` (played once per fail).
 * - First miss of a miss chain: `miss-sound.mp3` (once until the next hit).
 * - Restart from pause/fail menu: `restart.mp3`.
 *
 * Low-latency path (same approach as the menu clicks in `menuSounds.ts`):
 * every file is fetched + decoded to an AudioBuffer ahead of time (boot via
 * `preloadSfx()`, gameplay load via `init()`), then played with a
 * synchronous BufferSource `start()` inside the event handler. When the
 * buffer isn't decoded yet (or Web Audio is missing), playback falls back
 * to a fresh HTMLAudio element hitting the HTTP cache warmed by boot.
 */
const DEFAULT_HITSOUND_SRC = '/sounds/soft-hitwhistle.mp3';
const FAIL_SOUND_SRC = '/sounds/fail.mp3';
const MISS_SOUND_SRC = '/sounds/miss-sound.mp3';
const RESTART_SOUND_SRC = '/sounds/restart.mp3';

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private musicSource: AudioBufferSourceNode | null = null;
  private musicBuffer: AudioBuffer | null = null;
  private hitsoundBuffer: AudioBuffer | null = null;
  private hihatNoiseBuffer: AudioBuffer | null = null;
  private beatmapHitsoundBuffers = new Map<string, AudioBuffer>();
  private failBuffer: AudioBuffer | null = null;
  private missBuffer: AudioBuffer | null = null;
  private restartBuffer: AudioBuffer | null = null;
  private sfxWarmStarted = false;
  private lastSfxVolume = 1;
  private lastMasterVolume = 1;
  
  // Volume controls
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;

  // Synchronization variables
  private startTime: number = 0; // audioContext.currentTime when absolute playback started
  private pauseTime: number = 0; // elapsed time in seconds when paused
  private transportState: AudioTransportState = 'stopped';
  private audioOffsetMs: number = 0; // Calibration offset
  private lastAudioTime: number = 0;
  private lastSystemTime: number = 0;
  private remainingStartDelayMs: number = 0;
  private currentPlaybackRate = 1.0;
  /** When true, judgement clock subtracts measured output path latency (off by default — user audioOffsetMs already calibrates) */
  public compensateOutputLatency: boolean = false;
  private cachedOutputLatencyMs: number = 0;
  private lastLatencySampleMs: number = 0;

  // Procedural backup synthesizer tracker
  private synthInterval: ReturnType<typeof setInterval> | null = null;
  private scheduledSources = new Set<AudioScheduledSourceNode>();
  private loadGeneration = 0;
  private proceduralBpm: number = 120;
  private loadAbortController: AbortController | null = null;
  private transportGeneration = 0;

  constructor() {
    // Lazy initialize to bypass auto-play restrictions on script load
  }

  public get playbackRate(): number {
    return this.currentPlaybackRate;
  }

  public set playbackRate(rate: number) {
    this.setPlaybackRate(rate);
  }

  private get isPlaying(): boolean {
    return this.transportState === 'scheduled-lead-in' || this.transportState === 'playing';
  }

  public getTransportState(): AudioTransportState {
    return this.transportState;
  }

  public beginLoadGeneration(): number {
    this.loadAbortController?.abort();
    this.loadAbortController = new AbortController();
    this.loadGeneration++;
    return this.loadGeneration;
  }

  public isLoadGenerationCurrent(generation: number): boolean {
    return generation === this.loadGeneration;
  }

  private trackSource<T extends AudioScheduledSourceNode>(source: T): T {
    this.scheduledSources.add(source);
    source.addEventListener('ended', () => this.scheduledSources.delete(source), { once: true });
    return source;
  }

  public init() {
    if (this.ctx) return;
    try {
      const AudioCtxClass = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxClass) return;
      this.ctx = createInteractiveAudioContext(AudioCtxClass);
      
      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      this.masterGain.connect(this.ctx.destination);
      this.musicGain.connect(this.masterGain);
      this.sfxGain.connect(this.masterGain);
      
      this.refreshOutputLatencyCache();
      // Warm the file-backed SFX (soft-hitwhistle default hitsound +
      // fail/miss/restart) so gameplay events play from decoded buffers.
      // There is no synthetic fallback voice: until the fetch decodes,
      // hits stay silent rather than playing a procedural stand-in.
      void this.warmSfxBuffers();
    } catch (e) {
      console.error('Failed to initialize Web Audio Context:', e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Fetch + decode the gameplay one-shot SFX ahead of time so event
   * handlers hit the instant buffered path. Safe to call multiple times
   * and before any user gesture (the context stays suspended until the
   * first gesture resumes it; decoding still completes). Never throws.
   * Call this as early as possible (main.tsx) for zero-startup playback.
   */
  public preloadSfx(): void {
    try {
      this.init();
      void this.warmSfxBuffers();
    } catch {
      /* never break startup because of a sound */
    }
  }

  private async warmSfxBuffers(): Promise<void> {
    if (this.sfxWarmStarted || !this.ctx) return;
    this.sfxWarmStarted = true;
    await Promise.all([
      this.warmOneSfx(DEFAULT_HITSOUND_SRC, (buf) => { this.hitsoundBuffer = buf; }),
      this.warmOneSfx(FAIL_SOUND_SRC, (buf) => { this.failBuffer = buf; }),
      this.warmOneSfx(MISS_SOUND_SRC, (buf) => { this.missBuffer = buf; }),
      this.warmOneSfx(RESTART_SOUND_SRC, (buf) => { this.restartBuffer = buf; }),
    ]);
  }

  private async warmOneSfx(src: string, assign: (buf: AudioBuffer) => void): Promise<void> {
    try {
      if (!this.ctx) return;
      const res = await fetch(src, { credentials: 'same-origin' });
      if (!res.ok) return;
      const bytes = await res.arrayBuffer();
      const current = this.ctx;
      if (!current) return;
      const decoded = await current.decodeAudioData(bytes);
      assign(decoded);
    } catch {
      /* decode/fetch failure: buffered play falls back to HTMLAudio */
    }
  }

  /**
   * Synchronous fire-and-forget playback of a pre-decoded SFX buffer
   * through the SFX gain (respects hitsound/master volumes). Returns true
   * when the buffered (instant) path played.
   */
  private playSfxBuffered(buffer: AudioBuffer | null): boolean {
    try {
      if (!this.ctx || !this.sfxGain || !buffer) return false;
      this.init();
      if (!this.ctx || !this.sfxGain) return false;
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.sfxGain);
      try {
        // Tiny schedule ahead reduces under-run clicks on some devices.
        source.start(this.ctx.currentTime + 0.003);
      } catch {
        try { source.disconnect(); } catch { /* ignore */ }
        return false;
      }
      source.onended = () => {
        try { source.disconnect(); } catch { /* ignore */ }
      };
      return true;
    } catch {
      return false;
    }
  }

  /** Fallback when Web Audio is missing or the buffer isn't decoded yet. */
  private playSfxFallback(src: string): void {
    try {
      if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
      // Fresh element per event: overlaps naturally and starts from the
      // HTTP cache without a pause()+seek round-trip.
      const audio = new Audio(src);
      audio.preload = 'auto';
      const volume = Math.max(0, Math.min(1, this.lastSfxVolume * this.lastMasterVolume));
      try { audio.volume = volume; } catch { /* ignore */ }
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => { /* autoplay blocked - gameplay continues */ });
      }
    } catch {
      /* never break gameplay because of a sound */
    }
  }

  /** Map-failed sting. Plays once per fail (callers guard with a ref). */
  public playFailSound(): void {
    try {
      if (typeof window === 'undefined') return;
      if (this.playSfxBuffered(this.failBuffer)) return;
      this.preloadSfx();
      this.playSfxFallback(FAIL_SOUND_SRC);
    } catch {
      /* never break gameplay because of a sound */
    }
  }

  /**
   * First-miss-of-chain tick. Callers only invoke this for the first miss
   * of any consecutive miss chain (a later hit re-arms it).
   */
  public playMissSound(): void {
    try {
      if (typeof window === 'undefined') return;
      if (this.playSfxBuffered(this.missBuffer)) return;
      this.preloadSfx();
      this.playSfxFallback(MISS_SOUND_SRC);
    } catch {
      /* never break gameplay because of a sound */
    }
  }

  /** Restart pressed in the pause/fail menu. */
  public playRestartSound(): void {
    try {
      if (typeof window === 'undefined') return;
      if (this.playSfxBuffered(this.restartBuffer)) return;
      this.preloadSfx();
      this.playSfxFallback(RESTART_SOUND_SRC);
    } catch {
      /* never break gameplay because of a sound */
    }
  }

  private refreshOutputLatencyCache() {
    if (!this.ctx) {
      this.cachedOutputLatencyMs = 0;
      return;
    }
    const base = (this.ctx.baseLatency ?? 0) * 1000;
    // outputLatency is not on all browsers; fall back to base only
    const out = ((this.ctx as AudioContext & { outputLatency?: number }).outputLatency ?? 0) * 1000;
    this.cachedOutputLatencyMs = Math.max(0, Math.min(120, base + out));
    this.lastLatencySampleMs = performance.now();
  }

  public getOutputLatencyMs(): number {
    if (!this.ctx) return 0;
    // Re-sample occasionally — Bluetooth / device switches can change latency
    if (performance.now() - this.lastLatencySampleMs > 2000) {
      this.refreshOutputLatencyCache();
    }
    return this.cachedOutputLatencyMs;
  }

  private async ensureRunning(): Promise<void> {
    this.init();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch (_e) {}
    }
    this.refreshOutputLatencyCache();
  }

  public setVolumes(musicVolume: number, sfxVolume: number, masterVolume = 1) {
    this.init();
    if (Number.isFinite(sfxVolume)) this.lastSfxVolume = Math.max(0, Math.min(1, sfxVolume));
    if (Number.isFinite(masterVolume)) this.lastMasterVolume = Math.max(0, Math.min(1, masterVolume));
    if (this.musicGain && this.sfxGain && this.masterGain && this.ctx) {
      this.masterGain.gain.setValueAtTime(masterVolume, this.ctx.currentTime);
      this.musicGain.gain.setValueAtTime(musicVolume, this.ctx.currentTime);
      this.sfxGain.gain.setValueAtTime(sfxVolume, this.ctx.currentTime);
    }
  }

  public setOffset(offsetMs: number) {
    this.audioOffsetMs = offsetMs;
  }

  /**
   * Pre-generated white-noise buffer for the backup synth hi-hat voice.
   * Reused across triggers so the sequencer only allocates the cheap
   * per-hit source/filter/gain nodes instead of a new AudioBuffer + fill
   * loop on every hit.
   */
  private createHiHatNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    const sampleRate = this.ctx.sampleRate;
    const bufferSize = Math.max(1, Math.floor(sampleRate * 0.04)); // 40ms hi-hat duration
    const buffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private getHiHatNoiseBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (!this.hihatNoiseBuffer || this.hihatNoiseBuffer.sampleRate !== this.ctx.sampleRate) {
      this.hihatNoiseBuffer = this.createHiHatNoiseBuffer();
    }
    return this.hihatNoiseBuffer;
  }

  /**
   * Play the low-latency default hitsound immediately
   * (`soft-hitwhistle.mp3`, pre-decoded at boot/gameplay load).
   * This is the default voice when the map provides no custom hitsound —
   * `playBeatmapHitsound` routes here when no custom buffer matches.
   * No synthetic fallback: if the buffer isn't decoded yet, the hit stays
   * silent.
   * Fire-and-forget: one-shot voices are NOT added to scheduledSources (that
   * Set + ended-listener per tap is GC churn in the input path). They decay
   * in <100ms, so reset() does not need to stop them; music/synth voices
   * remain tracked.
   */
  public playHitsound() {
    this.init();
    if (!this.ctx || !this.sfxGain || !this.hitsoundBuffer) return;

    // Ensure context is running (user interactions unlock it)
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const source = this.ctx.createBufferSource();
    source.buffer = this.hitsoundBuffer;
    source.connect(this.sfxGain);
    // Tiny schedule ahead reduces under-run clicks on some devices
    const when = this.ctx.currentTime + 0.003;
    try {
      source.start(when);
    } catch { /* context closed mid-hit */ }
    source.onended = () => {
      try { source.disconnect(); } catch { /* ignore */ }
    };
  }

  public async loadBeatmapHitsounds(urls: Record<string, string>, generation = this.loadGeneration): Promise<void> {
    this.init();
    const ctx = this.ctx;
    if (!ctx) return;
    const entries = Object.entries(urls);
    const decoded = new Map<string, AudioBuffer>();
    await Promise.all(entries.map(async ([key, url]) => {
      try {
        const response = await fetch(url, { referrerPolicy: 'no-referrer', signal: this.loadAbortController?.signal ?? null });
        if (!response.ok) return;
        const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
        decoded.set(key, buffer);
      } catch (error) {
        console.warn('Could not decode beatmap hitsound:', key, error instanceof Error ? error.message : String(error));
      }
    }));
    if (this.isLoadGenerationCurrent(generation)) {
      this.beatmapHitsoundBuffers = decoded;
    }
  }

  public playBeatmapHitsound(hitSound = 0, customFilename?: string): void {
    const sampleKey = (customFilename || '').replace(/\.[^/.]+$/, '') || (
      hitSound & 8 ? 'normal-hitclap' :
      hitSound & 4 ? 'normal-hitfinish' :
      hitSound & 2 ? 'normal-hitwhistle' :
      'normal-hitnormal'
    );
    const buffer = this.beatmapHitsoundBuffers.get(sampleKey);
    if (!buffer) {
      this.playHitsound();
      return;
    }
    this.init();
    if (!this.ctx || !this.sfxGain) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.sfxGain);
    try {
      source.start(this.ctx.currentTime + 0.003);
    } catch { /* context closed mid-hit */ }
    source.onended = () => {
      try { source.disconnect(); } catch { /* ignore */ }
    };
  }

  /**
   * Pre-load real track audio buffer from a URL, falls back to synthesized if failed
   */
  public async loadTrack(url: string, onProgress?: (p: number) => void, generation = this.loadGeneration): Promise<boolean> {
    this.init();
    if (!this.ctx) return false;

    // Use a try-catch for fetching
    try {
      if (!url || url.startsWith('syn:')) {
        throw new Error('Procedural Synth map requested');
      }

      assertSafeAssetUrl(url, 'AudioEngine loadTrack');

       if (this.isLoadGenerationCurrent(generation)) onProgress?.(10);
      const isBlob = url.startsWith('blob:');
       const res = await fetch(url, {
         ...(isBlob ? {} : { referrerPolicy: 'no-referrer' as const }),
         signal: this.loadAbortController?.signal ?? null,
       });
      if (!res.ok) throw new Error('CORS or Network error loading file');
       if (this.isLoadGenerationCurrent(generation)) onProgress?.(40);
      
      const arrayBuf = await res.arrayBuffer();
       if (this.isLoadGenerationCurrent(generation)) onProgress?.(70);
      
       const decodedBuffer = await this.ctx.decodeAudioData(arrayBuf);
       if (!this.isLoadGenerationCurrent(generation)) return false;
       this.musicBuffer = decodedBuffer;
       onProgress?.(100);
      return true;
    } catch (err) {
      console.warn('Could not load original audio track, creating beautiful backup synth tracker:', err instanceof Error ? err.message : String(err));
       if (this.isLoadGenerationCurrent(generation)) {
         this.musicBuffer = null;
         onProgress?.(100);
       }
      return false; // Tells gameplay to fall back on the beautiful internal sequencer
    }
  }

  /**
   * Check if currently running in procedural backup synthesis mode
   */
  public isUsingFallback(): boolean {
    return this.musicBuffer === null;
  }

  /**
   * Pre-load file from standard Blob/File object (e.g. from Drag & Drop)
   */
  public async loadTrackFromFile(file: File): Promise<boolean> {
    this.init();
    if (!this.ctx) return false;
    try {
      const arrayBuf = await file.arrayBuffer();
      const decodedBuffer = await this.ctx.decodeAudioData(arrayBuf);
      this.musicBuffer = decodedBuffer;
      return true;
    } catch (e) {
      console.error('Failed to parse dropped audio file:', e instanceof Error ? e.message : String(e));
      return false;
    }
  }

  /**
   * Start song playback with offset adjustment.
   * Awaits AudioContext resume so startTime is armed on a running clock.
   */
  public play(bpm: number = 120, offsetMs: number = 0, startDelayMs: number = 0) {
    void this.playAsync(bpm, offsetMs, startDelayMs);
  }

  public async playAsync(bpm: number = 120, offsetMs: number = 0, startDelayMs: number = 0): Promise<void> {
    const requestGeneration = ++this.transportGeneration;
    await this.ensureRunning();
    if (requestGeneration !== this.transportGeneration || !this.ctx || this.isPlaying) return;

    this.proceduralBpm = bpm;
    this.audioOffsetMs = offsetMs;
    if (startDelayMs > 0) {
      if (this.transportState === 'stopped' || this.pauseTime === 0) this.remainingStartDelayMs = startDelayMs;
    } else if (this.transportState === 'stopped' && this.pauseTime === 0 && startDelayMs === 0) {
      this.remainingStartDelayMs = 0;
    }
    
    const audioContextTime = this.ctx.currentTime;
    
    if (this.musicBuffer) {
      // Real Audio Buffer mode
      this.startTime = audioContextTime + (this.remainingStartDelayMs / 1000) / this.playbackRate;
      this.musicSource = this.trackSource(this.ctx.createBufferSource());
      this.musicSource.buffer = this.musicBuffer;
      const musicGain = this.musicGain;
      if (musicGain) this.musicSource.connect(musicGain);
      this.musicSource.playbackRate.value = this.playbackRate;
      
      // Start node at the previous paused position (in buffer seconds)
      this.musicSource.start(this.startTime, this.pauseTime);
    } else {
      // Procedural fallback drum & melody sequencer mode
      // Synchronized to timing clock ticks
      this.startTime = audioContextTime + (this.remainingStartDelayMs / 1000) / this.playbackRate;
      this.startBackupSynthSequencer();
    }
    this.transportState = this.remainingStartDelayMs > 0 ? 'scheduled-lead-in' : 'playing';

    // Set high-precision clock baseline values
    this.lastAudioTime = this.ctx.currentTime;
    this.lastSystemTime = performance.now();
    this.refreshOutputLatencyCache();
  }

  public pause() {
    this.transportGeneration++;
    if (!this.isPlaying || !this.ctx) return;
    const audioContextTime = this.ctx.currentTime;
    
    if (audioContextTime < this.startTime) {
      // Paused during the lead-in delay period!
      this.remainingStartDelayMs = Math.max(0, (this.startTime - audioContextTime) * this.playbackRate * 1000);
      this.transportState = 'paused-lead-in';
      // pauseTime remains unchanged
    } else {
      // Paused after the audio had already started playing!
      this.remainingStartDelayMs = 0;
      this.pauseTime += (audioContextTime - this.startTime) * this.playbackRate;
      this.transportState = 'paused-playback';
    }
    
    this.stopMusicSource();
    
    this.stopBackupSynthSequencer();
  }

  public setPlaybackRate(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0 || this.playbackRate === rate) return;
    
    // If playing, we need to precisely track elapsed time at the old rate before switching
    if (this.isPlaying && this.ctx) {
      const audioContextTime = this.ctx.currentTime;
      const inLeadIn = audioContextTime < this.startTime;
      if (inLeadIn) {
        this.remainingStartDelayMs = (this.startTime - audioContextTime) * this.playbackRate * 1000;
        this.stopMusicSource();
      } else {
        this.pauseTime += (audioContextTime - this.startTime) * this.playbackRate;
        this.startTime = audioContextTime;
      }
      this.lastAudioTime = this.ctx.currentTime;
      this.lastSystemTime = performance.now();
      this.currentPlaybackRate = rate;
      if (inLeadIn) {
        this.startTime = audioContextTime + (this.remainingStartDelayMs / 1000) / rate;
        this.startMusicSource();
      }
    } else {
      this.currentPlaybackRate = rate;
    }
    
    if (this.musicSource) {
      this.musicSource.playbackRate.value = rate;
    }
  }

  private stopMusicSource(): void {
    if (!this.musicSource) return;
    try { this.musicSource.stop(); } catch (_e) {}
    this.scheduledSources.delete(this.musicSource);
    this.musicSource = null;
  }

  private startMusicSource(): void {
    if (!this.ctx || !this.musicBuffer || !this.musicGain) return;
    this.musicSource = this.trackSource(this.ctx.createBufferSource());
    this.musicSource.buffer = this.musicBuffer;
    this.musicSource.connect(this.musicGain);
    this.musicSource.playbackRate.value = this.playbackRate;
    this.musicSource.start(this.startTime, this.pauseTime);
  }

  private seekRawSeconds(timeSeconds: number): void {
    this.pauseTime = timeSeconds;
    this.remainingStartDelayMs = 0; // Seek cancels any remaining lead-in start delay!
    
    if (this.isPlaying && this.ctx) {
      // Stop current playback to restart it from the new seek point
      this.stopMusicSource();
      this.stopBackupSynthSequencer();
      
      const audioContextTime = this.ctx.currentTime;
      this.startTime = audioContextTime;
      this.lastAudioTime = audioContextTime;
      this.lastSystemTime = performance.now();
      
      if (this.musicBuffer) {
        this.startMusicSource();
      } else {
        this.startBackupSynthSequencer();
      }
    }
  }

  /** Seek in gameplay-clock milliseconds; offset and output latency are applied once. */
  public seekGameplayTimeMs(gameplayTimeMs: number): void {
    const latencyComp = this.compensateOutputLatency ? this.getOutputLatencyMs() : 0;
    const rawSeconds = Math.max(0, (gameplayTimeMs + this.audioOffsetMs + latencyComp) / 1000);
    this.seekRawSeconds(rawSeconds);
  }

  public stop() {
    this.transportGeneration++;
    // pause() already stops the music source and backup synth sequencer.
    this.pause();
    this.pauseTime = 0;
    this.remainingStartDelayMs = 0;
    this.transportState = 'stopped';
  }

  public reset() {
    this.stop();
    this.musicBuffer = null;
    this.startTime = 0;
    this.pauseTime = 0;
    this.remainingStartDelayMs = 0;
    this.transportState = 'stopped';
    this.lastAudioTime = 0;
    this.lastSystemTime = 0;
    this.beatmapHitsoundBuffers.clear();
    this.beginLoadGeneration();
    for (const source of this.scheduledSources) {
      try { source.stop(); } catch (_e) {}
    }
    this.scheduledSources.clear();
  }

  public seek(posMs: number) {
    const isAlreadyPlaying = this.isPlaying;
    this.stop();
    this.seekGameplayTimeMs(posMs);
    if (isAlreadyPlaying) {
      this.play(this.proceduralBpm, this.audioOffsetMs);
    }
  }

  /**
   * Returns current song playback elapsed time in milliseconds.
   * Master judgement clock: buffer timeline + optional output-latency compensation + user offset.
   */
  public getCurrentTimeMs(): number {
    if (!this.isPlaying || !this.ctx) {
      if (this.remainingStartDelayMs > 0) {
        const latencyComp = this.compensateOutputLatency ? this.getOutputLatencyMs() : 0;
        return -this.remainingStartDelayMs - this.audioOffsetMs - latencyComp;
      }
      const latencyComp = this.compensateOutputLatency ? this.getOutputLatencyMs() : 0;
      return this.pauseTime * 1000 - this.audioOffsetMs - latencyComp;
    }
    
    const now = performance.now();
    const currentAudioTime = this.ctx.currentTime;
    
    // Smooth Web Audio step increments by checking when currentTime updates
    if (currentAudioTime !== this.lastAudioTime) {
      this.lastAudioTime = currentAudioTime;
      this.lastSystemTime = now;
    }
    
    // Linear interpolation based on high-resolution system clock since last block update
    const elapsedSinceLastUpdate = (now - this.lastSystemTime) / 1000;
    
    // Tight caps: absorb short audio-thread stalls without racing ahead at song start
    const isStartupSec = (currentAudioTime - this.startTime) < 0.75;
    const maxInterpolation = isStartupSec ? 0.064 : 0.02;
    const interpolatedAudioTime = this.lastAudioTime + Math.min(elapsedSinceLastUpdate, maxInterpolation);
    
    const currentSegmentElapsed = (interpolatedAudioTime - this.startTime) * this.playbackRate;
    const rawElapsedMs = (this.pauseTime + currentSegmentElapsed) * 1000;
    
    const latencyComp = this.compensateOutputLatency ? this.getOutputLatencyMs() : 0;
    return rawElapsedMs - this.audioOffsetMs - latencyComp;
  }

  /**
   * Generates rhythmic soundscape backing audio when native MP3 path fails or is offline
   */
  private startBackupSynthSequencer() {
    if (this.synthInterval) clearInterval(this.synthInterval);
    if (!this.ctx) return;

    let tickCount = 0;

    // Reschedule in real-time
    this.synthInterval = setInterval(() => {
      if (!this.isPlaying || !this.ctx || !this.musicGain) return;
      
      const currentTimeMs = this.getCurrentTimeMs();
      if (currentTimeMs < 0) return; // Wait for the lead-in delay to expire!
      
      const beatProgress = (currentTimeMs / 1000) * (this.proceduralBpm / 60);
      const index = Math.floor(beatProgress * 2);

      if (index > tickCount) {
        tickCount = index;
        const subBeat = tickCount % 8;
        
        // Schedule synth notes on the audioContext clock thread to ensure jitterless rhythm
        const lookaheadSc = 0.02; // 20ms audio scheduling lookahead
        const schedTime = this.ctx.currentTime + lookaheadSc;

        // Metronome bass kick
        if (subBeat === 0 || subBeat === 4) {
          this.triggerKickDrum(schedTime);
        }
        
        // Hi hat
        if (subBeat === 2 || subBeat === 6) {
          this.triggerHiHat(schedTime);
        }
        
        // Simple melodic arp synth chord pattern (8th notes) based on current beat
        const notes = [261.63, 293.66, 329.63, 392.00, 440.00]; // Pentatonic: C4, D4, E4, G4, A4
        const noteFreq = notes[subBeat % notes.length] ?? 261.63;
        this.triggerMelodySynth(noteFreq, schedTime);
      }
    }, 20);
  }

  private stopBackupSynthSequencer() {
    if (this.synthInterval) {
      clearInterval(this.synthInterval);
      this.synthInterval = null;
    }
  }

  private triggerKickDrum(time: number) {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.trackSource(this.ctx.createOscillator());
    const gain = this.ctx.createGain();
    
    osc.frequency.setValueAtTime(120, time);
    osc.frequency.exponentialRampToValueAtTime(45, time + 0.15);
    
    gain.gain.setValueAtTime(0.7, time);
    gain.gain.exponentialRampToValueAtTime(0.01, time + 0.17);
    
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.18);
  }

  private triggerHiHat(time: number) {
    if (!this.ctx || !this.musicGain) return;
    // Reuse the pre-generated white-noise buffer; only the lightweight
    // source/filter/gain nodes are allocated per hit.
    const buffer = this.getHiHatNoiseBuffer();
    if (!buffer) return;
    
    const noise = this.trackSource(this.ctx.createBufferSource());
    noise.buffer = buffer;
    
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7000, time);
    
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.2, time);
    gain.gain.exponentialRampToValueAtTime(0.01, time + 0.035);
    
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    
    noise.start(time);
    noise.stop(time + 0.04);
  }

  private triggerMelodySynth(freq: number, time: number) {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.trackSource(this.ctx.createOscillator());
    const gain = this.ctx.createGain();
    
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    
    // Add minor lowpass envelope for that EDM "pluck" sound
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1800, time);
    filter.frequency.exponentialRampToValueAtTime(300, time + 0.12);
    
    gain.gain.setValueAtTime(0.18, time);
    gain.gain.exponentialRampToValueAtTime(0.01, time + 0.15);
    
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    
    osc.start(time);
    osc.stop(time + 0.16);
  }
}

// Single instance representing standard audio lifecycle
export const mainAudio = new AudioEngine();
