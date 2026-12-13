/**
 * KRUNKEDBONK — Web Audio Engine, Spam-Filtered Mixer, Adaptive Biome OST & Boombox Engine
 * (Sprint 4 "BONK!" Juice Pass)
 *
 * Implements IAudioEngine (src/contracts/index.ts):
 * - Safe browser autoplay unlock on first user gesture; graceful no-op in headless Node.
 * - Dual-mode playback: plays decoded clips from IAssetPack when available, seamlessly
 *   falling back to ProceduralSynth & procedural step-sequencer tracks with zero latency.
 * - Master dynamics bus:
 *     SFX:   sfxGain -> rumble HPF -> SFX bus compressor --\
 *     Music: duck -> musicGain -> warmth LPF ---------------+-> mix -> glue comp -> brickwall
 *            limiter -> transparent soft clip -> master -> mute -> destination
 * - AudioSpamFilter micro-cooldowns + per-cue / per-category / global polyphony caps, plus the
 *   synth's hard live-source ceiling, so 100+ enemy swarms never clip or spike CPU.
 * - Continuous loops (slide w/ biome surface, rail grind, desert wind, charge hum) that are
 *   fully stopped + disconnected on pause / death / menu.
 * - Adaptive biome/tier/boss music switching via `setMusicContext(mapId, tier, state)` with full
 *   Boombox override support (`setBoomboxTrack(trackId)` + 18-track `getAvailableBoomboxTracks()`).
 */

import {
  DEFAULT_RENDER_SETTINGS,
  type IAssetPack,
  type IAudioEngine,
  type MapId,
  type MapTier,
  type RenderSettings,
  type SimEvent,
} from '../contracts/index';
import { ProceduralSynth, type ChargeHumKind, type SlideSurface } from './ProceduralSynth';
import {
  AudioSpamFilter,
  BOOMBOX_TRACK_LIST,
  getCustomPackClipCandidates,
  mapSimEventToSfxRequests,
  MUSIC_TRACK_MANIFEST,
  normalizeMusicTrackId,
  resolveMusicTrackForContext,
  SFX_MANIFEST,
  type BoomboxTrackDescriptor,
  type MusicState,
  type MusicTrackId,
  type SfxCueId,
  type SfxTriggerRequest,
} from './soundManifest';
import { MusicSequencer } from './tracks';

export type AudioSettingsPatch = Pick<
  RenderSettings,
  'audioMaster' | 'audioSfx' | 'audioMusic' | 'audioMuted'
> & {
  boomboxTrack?: string;
};

export interface MusicContextSnapshot {
  readonly mapId: MapId;
  readonly tier: MapTier;
  readonly state: MusicState;
}

export interface AudioMixSettings {
  readonly audioMaster: number;
  readonly audioSfx: number;
  readonly audioMusic: number;
  readonly audioMuted: boolean;
}

export interface AudioDiagnostics {
  readonly contextState: AudioContextState | 'none';
  readonly unlocked: boolean;
  readonly liveSfxSources: number;
  readonly liveMusicSources: number;
  readonly liveCustomOneShots: number;
  readonly activeLoops: readonly string[];
  readonly activeTrackId: MusicTrackId | null;
  readonly sequencerTrackId: MusicTrackId | null;
  readonly droppedByCeiling: number;
}

/** Max simultaneous Custom Pack one-shot buffer sources before low-priority cues are shed. */
const MAX_CUSTOM_ONE_SHOTS = 48;

function slideSurfaceForMap(mapId: MapId): SlideSurface {
  switch (mapId) {
    case 'Desert':
      return 'sand';
    case 'Graveyard':
    case 'FinalBossMap':
      return 'stone';
    default:
      return 'gravel';
  }
}

/** Transparent below ~-3 dBFS, then a smooth tanh knee that can never exceed full scale. */
function createMasterSoftClipCurve(samples: number): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
  const knee = 0.7;
  const room = 1 - knee;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    const ax = Math.abs(x);
    const y = ax <= knee ? ax : knee + room * Math.tanh((ax - knee) / room);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

type AudioContextConstructor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextConstructor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: AudioContextConstructor;
    webkitAudioContext?: AudioContextConstructor;
  };
  return g.AudioContext ?? g.webkitAudioContext ?? null;
}

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export class AudioEngine implements IAudioEngine {
  private ctx: AudioContext | null = null;
  /** Final brickwall limiter on the master bus */
  private compressor: DynamicsCompressorNode | null = null;
  /** Every permanent bus node, for clean teardown on dispose */
  private readonly busNodes: AudioNode[] = [];
  private liveCustomOneShots = 0;
  private masterGain: GainNode | null = null;
  private muteGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;

  private synth: ProceduralSynth | null = null;
  private sequencer: MusicSequencer | null = null;
  private readonly spamFilter = new AudioSpamFilter(24, 1150);

  private assetPack: IAssetPack | null = null;
  private assetPackGeneration = 0;
  private readonly decodedCache = new Map<string, AudioBuffer | null>();
  private readonly decodeInFlight = new Map<string, Promise<AudioBuffer | null>>();

  private customMusicSource: AudioBufferSourceNode | null = null;
  private customMusicGain: GainNode | null = null;
  private activeCustomTrackId: MusicTrackId | null = null;

  private settings: {
    audioMaster: number;
    audioSfx: number;
    audioMusic: number;
    audioMuted: boolean;
  } = {
    audioMaster: DEFAULT_RENDER_SETTINGS.audioMaster,
    audioSfx: DEFAULT_RENDER_SETTINGS.audioSfx,
    audioMusic: DEFAULT_RENDER_SETTINGS.audioMusic,
    audioMuted: DEFAULT_RENDER_SETTINGS.audioMuted,
  };

  private currentMapId: MapId = 'Forest';
  private currentMapTier: MapTier = 1;
  private musicState: MusicState = 'silent';
  private boomboxTrack: 'auto' | MusicTrackId = 'auto';
  private musicDuckFactor = 1.0;
  private activeTrackId: MusicTrackId | null = null;
  private finalSwarmActive = false;

  private initialized = false;
  private unlocked = false;
  private disposed = false;
  private gestureCleanup: (() => void) | null = null;

  // Tracked continuous movement & ambient state so pre-unlock calls apply cleanly on unlock
  private moveSpeed = 0;
  private moveSliding = false;
  private moveGrinding = false;
  private desertWindIntensity = 0;
  private desertWindManualOverride: number | null = null;

  // Shrine / pylon / lamp continuous charge hum + quarter-step tick chimes
  private chargeProgress: number | null = null;
  private chargeKind: ChargeHumKind = 'shrine';
  private lastChargeStep = -1;

  // ==========================================================================
  // LIFECYCLE (IAudioEngine)
  // ==========================================================================

  public init(): void {
    if (this.disposed || this.initialized) return;
    this.initialized = true;
    this.attachGestureUnlockListeners();
  }

  public unlock(): void {
    if (this.disposed) return;
    if (!this.initialized) {
      this.init();
    }

    const ctx = this.ensureAudioGraph();
    if (!ctx) {
      // Headless Node or unsupported runtime: remain in graceful no-op mode
      return;
    }

    const finalizeUnlock = (): void => {
      if (this.disposed) return;
      this.unlocked = true;
      this.detachGestureUnlockListeners();
      this.applyMixGains(false);
      this.syncActiveMusicTrack(true);
      this.synth?.setSlideSurface(slideSurfaceForMap(this.currentMapId));
      this.synth?.setContinuousMovement(this.moveSpeed, this.moveSliding, this.moveGrinding);
      this.synth?.setDesertWind(this.desertWindIntensity);
      this.synth?.setChargeHum(this.chargeProgress, this.chargeKind);
    };

    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      void ctx
        .resume()
        .then(() => {
          finalizeUnlock();
        })
        .catch(() => {
          // Autoplay gesture not yet granted; listeners remain armed for next gesture
        });
    } else if (ctx.state === 'running') {
      finalizeUnlock();
    }
  }

  public isUnlocked(): boolean {
    return this.unlocked && this.ctx !== null && this.ctx.state === 'running';
  }

  public setSettings(settings: AudioSettingsPatch): void {
    this.settings.audioMaster = clamp01(settings.audioMaster);
    this.settings.audioSfx = clamp01(settings.audioSfx);
    this.settings.audioMusic = clamp01(settings.audioMusic);
    this.settings.audioMuted = settings.audioMuted === true;

    if (typeof settings.boomboxTrack === 'string') {
      this.setBoomboxTrack(settings.boomboxTrack);
    }

    this.applyMixGains(true);
  }

  public setAssetPack(pack: IAssetPack | null): void {
    if (this.assetPack === pack) return;
    this.assetPack = pack;
    this.assetPackGeneration++;
    this.decodedCache.clear();
    this.decodeInFlight.clear();

    // Refresh active music track so custom pack BGM can take over if present
    if (this.activeTrackId && this.ctx) {
      this.syncActiveMusicTrack(true);
    }
  }

  // ==========================================================================
  // EVENT CONSUMPTION, SFX & CONTINUOUS AMBIENT LOOPS
  // ==========================================================================

  public consumeEvents(events: readonly SimEvent[]): void {
    if (this.disposed || events.length === 0) return;

    const ts = nowMs();

    for (let i = 0; i < events.length; i++) {
      const event = events[i];

      // Sync lightweight movement/music hints before emitting one-shot cues
      this.handleEventStateSideEffects(event);

      const requests = mapSimEventToSfxRequests(event);
      for (let j = 0; j < requests.length; j++) {
        this.triggerSfxRequest(requests[j], ts);
      }
    }
  }

  /** Play an explicit SFX cue (e.g., UI navigation, menus, lamp_lit, shady_buy, shrine ticks). */
  public playSfx(
    cueId: SfxCueId,
    options?: Omit<SfxTriggerRequest, 'cueId'>,
  ): void {
    if (this.disposed) return;
    this.triggerSfxRequest({ cueId, ...options }, nowMs());
  }

  /**
   * Modulate continuous slide and rail-grind procedural loops smoothly with speed.
   * Safe to invoke every frame from the main simulation/render loop.
   */
  public setContinuousMovement(
    speed: number,
    isSliding: boolean,
    isGrinding: boolean,
  ): void {
    this.moveSpeed = Number.isFinite(speed) ? Math.max(0, speed) : 0;
    this.moveSliding = isSliding;
    this.moveGrinding = isGrinding;

    if (this.disposed || !this.synth || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    this.synth.setContinuousMovement(this.moveSpeed, this.moveSliding, this.moveGrinding);
  }

  /**
   * Ambient `desert_wind` loop hook. Pass `null` to return to automatic biome-driven wind,
   * or a normalized intensity `[0..1]` to drive the desert wind ambience directly.
   */
  public setDesertWind(intensity: number | null): void {
    if (intensity === null) {
      this.desertWindManualOverride = null;
      this.syncAmbientDesertWind();
      return;
    }
    const clamped = clamp01(intensity);
    this.desertWindManualOverride = clamped;
    this.desertWindIntensity = clamped;
    if (!this.disposed && this.synth && this.ctx && this.ctx.state === 'running') {
      this.synth.setDesertWind(clamped);
    }
  }

  public getDesertWindIntensity(): number {
    return this.desertWindIntensity;
  }

  /**
   * Back-compat helper for ChargeShrine ring audio. Pass `null` when not charging.
   */
  public setShrineChargeProgress(progress: number | null): void {
    this.setChargeProgress(progress, 'shrine');
  }

  /**
   * Continuous ascending tension hum for Charge Shrines, Boss Pylons and Darkness Lamps.
   * `progress` in `[0, 1)`; `null` (or `>= 1`) releases the hum. Completion stingers are
   * fired separately by their events (`shrine_complete`, `pylon_charged`, `lamp_lit`).
   * Soft tick chimes mark every 25% so the player can "hear" the charge filling.
   */
  public setChargeProgress(progress: number | null, kind: ChargeHumKind = 'shrine'): void {
    const active =
      progress !== null && Number.isFinite(progress) && progress > 0 && progress < 1;
    const next = active ? progress : null;
    if (next === null) {
      this.lastChargeStep = -1;
    } else {
      if (kind !== this.chargeKind) this.lastChargeStep = -1;
      const step = Math.min(4, Math.floor(next * 4));
      if (step !== this.lastChargeStep) {
        if (this.lastChargeStep >= 0 && step > this.lastChargeStep) {
          this.playSfx('shrine_charge', { streak: step * 2.5, intensity: 0.75 + step * 0.05 });
        }
        this.lastChargeStep = step;
      }
    }
    const changed = next !== this.chargeProgress || kind !== this.chargeKind;
    this.chargeProgress = next;
    this.chargeKind = kind;
    if (!changed || this.disposed || !this.synth || !this.ctx || this.ctx.state !== 'running') {
      return;
    }
    this.synth.setChargeHum(next, kind);
  }

  public getChargeProgress(): number | null {
    return this.chargeProgress;
  }

  public getMixSettings(): AudioMixSettings {
    return { ...this.settings };
  }

  /** Live node/voice telemetry for tests, the debug drawer and smoke checks. */
  public getDiagnostics(): AudioDiagnostics {
    return {
      contextState: this.ctx ? this.ctx.state : 'none',
      unlocked: this.isUnlocked(),
      liveSfxSources: this.synth?.getLiveSourceCount() ?? 0,
      liveMusicSources: this.sequencer?.getLiveSourceCount() ?? 0,
      liveCustomOneShots: this.liveCustomOneShots,
      activeLoops: this.synth?.getActiveLoopIds() ?? [],
      activeTrackId: this.activeTrackId,
      sequencerTrackId: this.sequencer?.getCurrentTrackId() ?? null,
      droppedByCeiling: this.synth?.getDroppedByCeilingCount() ?? 0,
    };
  }

  // ==========================================================================
  // ADAPTIVE BIOME / TIER / BOSS MUSIC & BOOMBOX ENGINE
  // ==========================================================================

  /**
   * Switches adaptive soundtrack using current biome (`mapId`), stage `tier`, and `state`,
   * while respecting any manual `setBoomboxTrack(trackId)` override (`trackId !== 'auto'`).
   */
  public setMusicContext(mapId: MapId, tier: MapTier, state: MusicState): void {
    if (this.disposed) return;

    this.currentMapId = mapId;
    this.currentMapTier = tier;

    if (state === 'title' || state === 'explore') {
      this.finalSwarmActive = false;
    } else if (state === 'final_swarm') {
      this.finalSwarmActive = true;
    }

    this.musicState = state;
    if (!this.disposed && this.synth && this.ctx && this.ctx.state === 'running') {
      this.synth.setSlideSurface(slideSurfaceForMap(mapId));
    }
    this.syncAmbientDesertWind();
    this.syncActiveMusicTrack(false);
  }

  /** Full IAudioEngine compatibility: updates music state using the currently tracked map/tier. */
  public setMusicState(state: MusicState): void {
    this.setMusicContext(this.currentMapId, this.currentMapTier, state);
  }

  /**
   * Boombox override selector:
   * - `'auto'` restores adaptive biome/tier/boss soundtrack selection.
   * - Any valid `MusicTrackId` (including legacy `'forest_explore'` alias) locks playback
   *   to that track until reset to `'auto'`.
   */
  public setBoomboxTrack(trackId: string): void {
    if (this.disposed) return;
    const normalized = trackId.trim().toLowerCase();
    if (normalized === '' || normalized === 'auto' || normalized === 'default') {
      if (this.boomboxTrack === 'auto') return;
      this.boomboxTrack = 'auto';
      this.syncActiveMusicTrack(false);
      return;
    }

    const resolved = normalizeMusicTrackId(normalized);
    if (resolved) {
      if (this.boomboxTrack === resolved) return;
      this.boomboxTrack = resolved;
      this.syncActiveMusicTrack(true);
    }
  }

  public getBoomboxTrack(): string {
    return this.boomboxTrack;
  }

  /**
   * Returns all 18 `{ id, label }` Boombox track descriptors (`auto` + all 17 looping OST tracks)
   * for the UI Boombox selector.
   */
  public getAvailableBoomboxTracks(): readonly BoomboxTrackDescriptor[] {
    return BOOMBOX_TRACK_LIST;
  }

  public getActiveTrackId(): MusicTrackId | null {
    return this.activeTrackId;
  }

  public getMusicState(): MusicState {
    return this.musicState;
  }

  public getMusicContext(): MusicContextSnapshot {
    return {
      mapId: this.currentMapId,
      tier: this.currentMapTier,
      state: this.musicState,
    };
  }

  // ==========================================================================
  // PER-FRAME UPDATE & DISPOSE
  // ==========================================================================

  public update(_dtSec: number): void {
    if (this.disposed) return;
    // tick() also garbage-collects faded-out track buses; it no-ops while stopped.
    if (this.ctx && this.ctx.state === 'running' && this.sequencer) {
      this.sequencer.tick();
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.assetPackGeneration++;
    this.detachGestureUnlockListeners();

    this.stopCustomMusic(0.02);
    this.sequencer?.dispose();
    this.sequencer = null;

    this.synth?.dispose();
    this.synth = null;

    for (const node of this.busNodes) {
      try {
        node.disconnect();
      } catch {
        // Already disconnected
      }
    }
    this.busNodes.length = 0;

    this.spamFilter.reset();
    this.decodedCache.clear();
    this.decodeInFlight.clear();

    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      if (ctx.state !== 'closed' && typeof ctx.close === 'function') {
        void ctx.close().catch(() => {
          // Ignore close errors
        });
      }
    }

    this.compressor = null;
    this.masterGain = null;
    this.muteGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.musicDuckGain = null;
    this.unlocked = false;
  }

  // ==========================================================================
  // INTERNAL AUDIO GRAPH & MIXER
  // ==========================================================================

  private ensureAudioGraph(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = resolveAudioContextCtor();
    if (!Ctor) return null;

    try {
      const ctx = new Ctor();

      // --- SFX sub-bus: volume -> rumble HPF -> fast bus compressor (horde glue) ---
      const sfxGain = ctx.createGain();
      const sfxRumbleCut = ctx.createBiquadFilter();
      sfxRumbleCut.type = 'highpass';
      sfxRumbleCut.frequency.value = 32;
      sfxRumbleCut.Q.value = 0.7;
      const sfxBusComp = ctx.createDynamicsCompressor();
      sfxBusComp.threshold.value = -16;
      sfxBusComp.knee.value = 10;
      sfxBusComp.ratio.value = 4;
      sfxBusComp.attack.value = 0.002;
      sfxBusComp.release.value = 0.12;
      const sfxTrim = ctx.createGain();
      sfxTrim.gain.value = 1.15;

      // --- Music sub-bus: duck -> volume -> gentle warmth LPF ---
      const musicDuckGain = ctx.createGain();
      const musicGain = ctx.createGain();
      const musicWarmth = ctx.createBiquadFilter();
      musicWarmth.type = 'lowpass';
      musicWarmth.frequency.value = 12000;
      musicWarmth.Q.value = 0.5;
      const musicTrim = ctx.createGain();
      musicTrim.gain.value = 0.9;

      // --- Master: glue comp -> brickwall limiter -> soft clip -> master -> mute ---
      const mix = ctx.createGain();
      const glue = ctx.createDynamicsCompressor();
      glue.threshold.value = -18;
      glue.knee.value = 18;
      glue.ratio.value = 2.5;
      glue.attack.value = 0.008;
      glue.release.value = 0.22;
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.09;
      const softClip = ctx.createWaveShaper();
      softClip.curve = createMasterSoftClipCurve(2048);
      softClip.oversample = '2x';
      const masterGain = ctx.createGain();
      const muteGain = ctx.createGain();

      sfxGain.connect(sfxRumbleCut);
      sfxRumbleCut.connect(sfxBusComp);
      sfxBusComp.connect(sfxTrim);
      sfxTrim.connect(mix);

      musicDuckGain.connect(musicGain);
      musicGain.connect(musicWarmth);
      musicWarmth.connect(musicTrim);
      musicTrim.connect(mix);

      mix.connect(glue);
      glue.connect(limiter);
      limiter.connect(softClip);
      softClip.connect(masterGain);
      masterGain.connect(muteGain);
      muteGain.connect(ctx.destination);

      this.busNodes.push(
        sfxGain,
        sfxRumbleCut,
        sfxBusComp,
        sfxTrim,
        musicDuckGain,
        musicGain,
        musicWarmth,
        musicTrim,
        mix,
        glue,
        limiter,
        softClip,
        masterGain,
        muteGain,
      );

      this.ctx = ctx;
      this.compressor = limiter;
      this.masterGain = masterGain;
      this.muteGain = muteGain;
      this.sfxGain = sfxGain;
      this.musicGain = musicGain;
      this.musicDuckGain = musicDuckGain;

      this.synth = new ProceduralSynth(ctx, sfxGain);
      this.sequencer = new MusicSequencer(ctx, musicDuckGain);

      this.applyMixGains(false);
      return ctx;
    } catch {
      return null;
    }
  }

  private applyMixGains(smooth: boolean): void {
    if (
      !this.ctx ||
      !this.masterGain ||
      !this.muteGain ||
      !this.sfxGain ||
      !this.musicGain ||
      !this.musicDuckGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const setParam = (param: AudioParam, value: number): void => {
      if (smooth && typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(value, now, 0.025);
      } else {
        param.setValueAtTime(value, now);
      }
    };

    setParam(this.masterGain.gain, this.settings.audioMaster);
    setParam(this.sfxGain.gain, this.settings.audioSfx);
    setParam(this.musicGain.gain, this.settings.audioMusic);
    setParam(this.musicDuckGain.gain, this.musicDuckFactor);
    setParam(this.muteGain.gain, this.settings.audioMuted ? 0 : 1);
  }

  private setMusicDuck(factor: number): void {
    this.musicDuckFactor = Math.max(0.15, Math.min(1.0, factor));
    if (this.ctx && this.musicDuckGain) {
      this.musicDuckGain.gain.setTargetAtTime(this.musicDuckFactor, this.ctx.currentTime, 0.08);
    }
  }

  private syncAmbientDesertWind(): void {
    if (this.desertWindManualOverride !== null) {
      this.desertWindIntensity = this.desertWindManualOverride;
    } else if (
      this.currentMapId === 'Desert' &&
      (this.musicState === 'explore' ||
        this.musicState === 'boss' ||
        this.musicState === 'final_swarm')
    ) {
      this.desertWindIntensity = Math.min(1, 0.34 + (this.currentMapTier - 1) * 0.14);
    } else {
      this.desertWindIntensity = 0;
    }

    if (!this.disposed && this.synth && this.ctx && this.ctx.state === 'running') {
      this.synth.setDesertWind(this.desertWindIntensity);
    }
  }

  // ==========================================================================
  // INTERNAL EVENT SIDE-EFFECTS & DUAL-MODE PLAYBACK
  // ==========================================================================

  private handleEventStateSideEffects(event: SimEvent): void {
    switch (event.type) {
      case 'player_slide_start':
        this.setContinuousMovement(Math.max(event.speed, 10), true, this.moveGrinding);
        break;
      case 'player_slide_end':
        this.setContinuousMovement(this.moveSpeed, false, this.moveGrinding);
        break;
      case 'player_rail_attach':
        this.setContinuousMovement(Math.max(this.moveSpeed, 20), false, true);
        break;
      case 'player_rail_detach':
        this.setContinuousMovement(this.moveSpeed, this.moveSliding, false);
        break;
      case 'player_death':
        this.moveSliding = false;
        this.moveGrinding = false;
        this.chargeProgress = null;
        this.lastChargeStep = -1;
        this.synth?.stopContinuousLoops();
        break;
      case 'portal_activated':
        this.setMusicContext(event.targetMapId, event.targetTier, 'explore');
        break;
      case 'boss_spawn':
        this.setMusicState('boss');
        break;
      case 'boss_defeated':
        if (this.musicState === 'boss') {
          this.setMusicState(this.finalSwarmActive ? 'final_swarm' : 'explore');
        }
        break;
      case 'final_swarm_start':
        this.finalSwarmActive = true;
        this.setMusicState('final_swarm');
        break;
      case 'phase_changed': {
        const to = event.to;
        if (to === 'paused') {
          this.setMusicDuck(0.45);
          this.synth?.stopContinuousLoops();
        } else if (
          to === 'level_up' ||
          to === 'chest_open' ||
          to === 'merchant' ||
          to === 'microwave'
        ) {
          this.setMusicDuck(0.65);
          this.synth?.stopContinuousLoops();
        } else if (to === 'playing') {
          this.setMusicDuck(1.0);
          if (this.musicState === 'title' || this.musicState === 'silent') {
            this.setMusicState('explore');
          } else {
            this.syncAmbientDesertWind();
          }
        } else if (
          to === 'title' ||
          to === 'character_select' ||
          to === 'map_select' ||
          to === 'shop' ||
          to === 'quests' ||
          to === 'settings'
        ) {
          this.setMusicDuck(1.0);
          this.synth?.stopContinuousLoops();
          this.setMusicState('title');
        } else if (to === 'victory') {
          this.setMusicDuck(1.0);
          this.synth?.stopContinuousLoops();
          this.setMusicState('victory');
        } else if (to === 'game_over') {
          this.setMusicDuck(1.0);
          this.synth?.stopContinuousLoops();
          this.setMusicState('game_over');
        }
        break;
      }
      default:
        break;
    }
  }

  private triggerSfxRequest(req: SfxTriggerRequest, tsMs: number): void {
    const acquired = this.spamFilter.tryAcquire(req.cueId, tsMs);
    if (!acquired.allowed) return;

    const streak =
      req.cueId === 'xp'
        ? this.spamFilter.advanceXpStreak(tsMs)
        : req.streak ?? 0;

    if (!this.ctx || !this.sfxGain || !this.synth || this.ctx.state !== 'running') {
      return;
    }
    if (
      this.settings.audioMuted ||
      this.settings.audioMaster <= 0.001 ||
      this.settings.audioSfx <= 0.001
    ) {
      return;
    }

    const def = SFX_MANIFEST[req.cueId];
    const intensity = req.intensity ?? 1.0;
    const finalGain = def.gain * acquired.densityGainScale * intensity;

    // Dual-mode: attempt Custom Pack clip first, falling back instantly to ProceduralSynth
    const customUrl = this.findCustomPackClipUrl(
      getCustomPackClipCandidates(req.cueId, req.weaponId),
    );
    if (customUrl) {
      const cached = this.decodedCache.get(customUrl);
      if (cached) {
        if (this.liveCustomOneShots >= MAX_CUSTOM_ONE_SHOTS && def.priority < 8) {
          return;
        }
        const jitter =
          def.pitchJitter > 0 ? 1 + (Math.random() * 2 - 1) * def.pitchJitter : 1;
        // Custom clips climb the same pentatonic-ish ladder (~2 semitones per rung)
        const xpScale = req.cueId === 'xp' ? Math.pow(1.122, Math.min(12, streak)) : 1;
        const rate = (req.pitchScale ?? 1.0) * jitter * xpScale;
        this.playCustomBufferOneShot(cached, finalGain, rate);
        return;
      }
      if (!this.decodedCache.has(customUrl)) {
        void this.loadCustomAudioBuffer(customUrl);
      }
    }

    this.synth.playCue(req.cueId, {
      gain: finalGain,
      pitchScale: req.pitchScale,
      streak,
      debuff: req.debuff,
      intensity,
      variant: req.variant,
    });
  }

  private resolveDesiredTrackId(): MusicTrackId | null {
    if (this.musicState === 'silent') return null;
    if (this.musicState === 'victory' || this.musicState === 'game_over') {
      return resolveMusicTrackForContext(
        this.currentMapId,
        this.currentMapTier,
        this.musicState,
      );
    }
    if (this.boomboxTrack !== 'auto') {
      return this.boomboxTrack;
    }
    return resolveMusicTrackForContext(
      this.currentMapId,
      this.currentMapTier,
      this.musicState,
    );
  }

  private syncActiveMusicTrack(forceRestart: boolean): void {
    const desired = this.resolveDesiredTrackId();
    if (!forceRestart && desired === this.activeTrackId) {
      return;
    }
    this.activeTrackId = desired;

    if (!this.ctx || !this.musicDuckGain || !this.sequencer) {
      return;
    }

    if (!desired) {
      this.stopCustomMusic(0.2);
      this.sequencer.stop(0.2);
      return;
    }

    if (this.ctx.state !== 'running') {
      // Will resume automatically once unlock() resolves
      return;
    }

    const manifest = MUSIC_TRACK_MANIFEST[desired];
    const customUrl = this.findCustomPackClipUrl(manifest.customPackClipIds);
    if (customUrl) {
      const cached = this.decodedCache.get(customUrl);
      if (cached) {
        this.sequencer.stop(0.18);
        this.playCustomMusicBuffer(desired, cached, manifest.looping, manifest.gain);
        return;
      }
      // Start procedural soundtrack immediately so there is zero silence while decoding custom BGM
      this.stopCustomMusic(0.15);
      this.sequencer.playTrack(desired, forceRestart);

      if (!this.decodedCache.has(customUrl)) {
        const gen = this.assetPackGeneration;
        void this.loadCustomAudioBuffer(customUrl).then((buffer) => {
          if (
            this.disposed ||
            !buffer ||
            gen !== this.assetPackGeneration ||
            this.activeTrackId !== desired ||
            !this.ctx ||
            this.ctx.state !== 'running'
          ) {
            return;
          }
          this.sequencer?.stop(0.22);
          this.playCustomMusicBuffer(desired, buffer, manifest.looping, manifest.gain);
        });
      }
      return;
    }

    // Default built-in procedural Web Audio track
    this.stopCustomMusic(0.18);
    this.sequencer.playTrack(desired, forceRestart);
  }

  // ==========================================================================
  // CUSTOM PACK AUDIO LOADING & PLAYBACK
  // ==========================================================================

  private findCustomPackClipUrl(candidates: readonly string[]): string | null {
    if (!this.assetPack || !this.assetPack.isLoaded()) return null;
    for (let i = 0; i < candidates.length; i++) {
      const url = this.assetPack.getAudioUrl(candidates[i]);
      if (url) return url;
    }
    return null;
  }

  private async loadCustomAudioBuffer(url: string): Promise<AudioBuffer | null> {
    if (this.decodedCache.has(url)) {
      return this.decodedCache.get(url) ?? null;
    }
    const existing = this.decodeInFlight.get(url);
    if (existing) return existing;

    const ctx = this.ctx;
    if (!ctx || typeof fetch !== 'function') {
      this.decodedCache.set(url, null);
      return null;
    }

    const gen = this.assetPackGeneration;
    const promise = (async (): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          if (gen === this.assetPackGeneration) this.decodedCache.set(url, null);
          return null;
        }
        const raw = await res.arrayBuffer();
        if (this.disposed || gen !== this.assetPackGeneration || ctx.state === 'closed') {
          return null;
        }
        const decoded = await ctx.decodeAudioData(raw.slice(0));
        if (!this.disposed && gen === this.assetPackGeneration) {
          this.decodedCache.set(url, decoded);
        }
        return decoded;
      } catch {
        if (!this.disposed && gen === this.assetPackGeneration) {
          this.decodedCache.set(url, null);
        }
        return null;
      } finally {
        this.decodeInFlight.delete(url);
      }
    })();

    this.decodeInFlight.set(url, promise);
    return promise;
  }

  private playCustomBufferOneShot(buffer: AudioBuffer, gain: number, playbackRate: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(Math.max(0.5, Math.min(2.2, playbackRate)), now);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(Math.max(0.001, Math.min(1.5, gain)), now);

    src.connect(env);
    env.connect(this.sfxGain);
    this.liveCustomOneShots++;
    let ended = false;
    src.onended = () => {
      if (ended) return;
      ended = true;
      this.liveCustomOneShots = Math.max(0, this.liveCustomOneShots - 1);
      try {
        src.disconnect();
        env.disconnect();
      } catch {
        // Already disconnected
      }
    };
    src.start(now);
  }

  private playCustomMusicBuffer(
    trackId: MusicTrackId,
    buffer: AudioBuffer,
    looping: boolean,
    gain: number,
  ): void {
    if (!this.ctx || !this.musicDuckGain) return;
    if (this.activeCustomTrackId === trackId && this.customMusicSource) return;

    this.stopCustomMusic(0.18);

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = looping;

    const gainNode = this.ctx.createGain();
    gainNode.gain.setValueAtTime(0.0001, now);
    gainNode.gain.linearRampToValueAtTime(gain, now + 0.16);

    src.connect(gainNode);
    gainNode.connect(this.musicDuckGain);
    // Non-looping stingers end on their own: release refs + disconnect cleanly
    src.onended = () => {
      try {
        src.disconnect();
        gainNode.disconnect();
      } catch {
        // Already disconnected
      }
      if (this.customMusicSource === src) {
        this.customMusicSource = null;
        this.customMusicGain = null;
        this.activeCustomTrackId = null;
      }
    };
    src.start(now);

    this.customMusicSource = src;
    this.customMusicGain = gainNode;
    this.activeCustomTrackId = trackId;
  }

  private stopCustomMusic(fadeSec: number): void {
    const src = this.customMusicSource;
    const gainNode = this.customMusicGain;
    this.customMusicSource = null;
    this.customMusicGain = null;
    this.activeCustomTrackId = null;

    if (!src || !gainNode || !this.ctx || this.ctx.state === 'closed') return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.02, fadeSec);
    src.onended = () => {
      try {
        src.disconnect();
        gainNode.disconnect();
      } catch {
        // Already disconnected
      }
    };
    try {
      gainNode.gain.cancelScheduledValues(now);
      gainNode.gain.setValueAtTime(gainNode.gain.value, now);
      gainNode.gain.linearRampToValueAtTime(0.0001, now + dur);
      src.stop(now + dur + 0.02);
    } catch {
      // Ignore already-stopped source
    }
  }

  // ==========================================================================
  // AUTOPLAY GESTURE LISTENERS (BROWSER-ONLY, NO-OP IN HEADLESS NODE)
  // ==========================================================================

  private attachGestureUnlockListeners(): void {
    if (this.gestureCleanup) return;
    if (typeof globalThis === 'undefined') return;
    const target = globalThis as unknown as {
      addEventListener?: (
        type: string,
        listener: () => void,
        options?: { passive?: boolean; capture?: boolean },
      ) => void;
      removeEventListener?: (
        type: string,
        listener: () => void,
        options?: { capture?: boolean },
      ) => void;
    };
    if (
      typeof target.addEventListener !== 'function' ||
      typeof target.removeEventListener !== 'function'
    ) {
      return;
    }

    const onGesture = (): void => {
      this.unlock();
    };
    const events = ['pointerdown', 'keydown', 'touchstart'];
    for (const evt of events) {
      target.addEventListener(evt, onGesture, { passive: true, capture: true });
    }
    this.gestureCleanup = () => {
      for (const evt of events) {
        target.removeEventListener?.(evt, onGesture, { capture: true });
      }
      this.gestureCleanup = null;
    };
  }

  private detachGestureUnlockListeners(): void {
    this.gestureCleanup?.();
  }
}

export function createAudioEngine(): AudioEngine {
  return new AudioEngine();
}
