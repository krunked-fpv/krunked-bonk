/**
 * KRUNKEDBONK — Procedural Retro-Arcade Web Audio Synthesizer (Sprint 4 "BONK!" Juice Pass)
 *
 * Zero external audio files required; works offline immediately.
 *
 * Design rules:
 * - Every one-shot node path is built through a tiny set of tracked primitives
 *   (`tone`, `noise`, `metal`, `thump`, `arp`). Each scheduled source registers an
 *   `onended` handler that disconnects its whole voice chain, so nothing leaks.
 * - A hard live-source ceiling (`SYNTH_MAX_LIVE_SOURCES`) sheds low-priority cues under
 *   extreme bullet-heaven density before CPU or the limiter is ever stressed.
 * - Weapon families share recognizable signatures:
 *     slash  = filtered noise whoosh + inharmonic blade ring
 *     fire   = sub thump + warm roar + crackle
 *     arcane = crystalline chime / stepped electric zap / resonant sci-fi hum
 *     kinetic= transient crack + body boom / wooden-bone clack
 *     aura   = soft warm pulse, aegis = resonant shield clang
 * - Continuous loops (slide, rail grind, desert wind, charge hum) are created on demand,
 *   modulated with `setTargetAtTime` (click-free), and fully stopped + disconnected after
 *   they fade out, so pause/death/menu leave zero running oscillators.
 */

import type { DebuffType } from '../contracts/index';
import { CONTINUOUS_LOOP_MANIFEST, SFX_MANIFEST, type SfxCueId } from './soundManifest';

export interface SynthPlayParams {
  /** Combined gain multiplier (cue gain * density scale * intensity) */
  gain: number;
  /** Optional explicit pitch scale (multiplied with cue micro pitch jitter) */
  pitchScale?: number;
  /** Optional streak / progression index (xp combo, bhop streak, shrine ramp, etc.) */
  streak?: number;
  /** Optional debuff flavor */
  debuff?: DebuffType;
  /** Optional normalized intensity (0.2..1.5) */
  intensity?: number;
  /** Optional flavor variant (e.g. `golden`, `crypt_altar`) */
  variant?: string;
}

export type ChargeHumKind = 'shrine' | 'pylon' | 'lamp';
export type SlideSurface = 'gravel' | 'sand' | 'stone';

/** Hard ceiling of simultaneously scheduled one-shot + loop sources. */
export const SYNTH_MAX_LIVE_SOURCES = 160;
/** Cues at or above this priority still play when the ceiling is reached. */
const CEILING_BYPASS_PRIORITY = 8;
/** Peak gain of the shrine / pylon / lamp charge tension hum loop. */
export const CHARGE_HUM_GAIN = 0.3;

/** Major-pentatonic XP chime ladder (C5 -> C8), one rung per rapid pickup. */
export const XP_PENTATONIC_HZ: readonly number[] = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0, // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
  1567.98, // G6
  1760.0, // A6
  2093.0, // C7
  2349.32, // D7
  2637.02, // E7
  3135.96, // G7
  3520.0, // A7
  4186.01, // C8
];

const CHARGE_HUM_ROOT_HZ: Readonly<Record<ChargeHumKind, number>> = {
  shrine: 146.83, // D3
  pylon: 110.0, // A2
  lamp: 196.0, // G3
};

type NoiseKind = 'white' | 'pink' | 'crackle';

interface FilterOpts {
  type: BiquadFilterType;
  f0: number;
  f1?: number;
  q?: number;
}

interface ToneOpts {
  type?: OscillatorType;
  f0: number;
  f1?: number;
  /** Seconds over which f0 glides to f1 (defaults to full duration) */
  glide?: number;
  dur: number;
  gain: number;
  attack?: number;
  pan?: number;
  detune?: number;
  filter?: FilterOpts;
  /** Route through the shared tanh soft-saturation curve */
  drive?: boolean;
  vibrato?: { rate: number; depth: number };
}

interface NoiseOpts {
  buf: NoiseKind;
  type: BiquadFilterType;
  f0: number;
  f1?: number;
  q?: number;
  dur: number;
  gain: number;
  attack?: number;
  pan?: number;
}

interface VoiceGroup {
  pending: number;
  readonly nodes: AudioNode[];
}

interface LoopHandle {
  readonly group: VoiceGroup;
  readonly sources: AudioScheduledSourceNode[];
  readonly master: GainNode;
}

interface SlideLoop extends LoopHandle {
  readonly surface: SlideSurface;
  readonly skidFilter: BiquadFilterNode;
  readonly skidGain: GainNode;
  readonly gritFilter: BiquadFilterNode;
  readonly gritGain: GainNode;
  readonly windFilter: BiquadFilterNode;
  readonly windGain: GainNode;
}

interface GrindLoop extends LoopHandle {
  readonly sparkFilter: BiquadFilterNode;
  readonly scrapeFilterA: BiquadFilterNode;
  readonly scrapeFilterB: BiquadFilterNode;
  readonly whineA: OscillatorNode;
  readonly whineB: OscillatorNode;
  readonly sputterLfo: OscillatorNode;
}

interface WindLoop extends LoopHandle {
  readonly lowGustFilter: BiquadFilterNode;
  readonly sandHissFilter: BiquadFilterNode;
  readonly gustLfo: OscillatorNode;
  readonly lowGain: GainNode;
  readonly sandGain: GainNode;
}

interface ChargeLoop extends LoopHandle {
  readonly kind: ChargeHumKind;
  readonly oscA: OscillatorNode;
  readonly oscB: OscillatorNode;
  readonly oscC: OscillatorNode;
  readonly filter: BiquadFilterNode;
  readonly tremLfo: OscillatorNode;
}

function clampFreq(hz: number): number {
  if (!Number.isFinite(hz)) return 440;
  return Math.max(20, Math.min(18000, hz));
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function randPan(spread: number): number {
  return (Math.random() * 2 - 1) * spread;
}

export class ProceduralSynth {
  private readonly ctx: AudioContext;
  private readonly output: AudioNode;
  private readonly noiseBuffers: Record<NoiseKind, AudioBuffer>;
  private readonly softClipCurve: Float32Array<ArrayBuffer>;
  private readonly hasPanner: boolean;

  private liveSources = 0;
  private droppedByCeiling = 0;
  private slideSurface: SlideSurface = 'gravel';

  private slideLoop: SlideLoop | null = null;
  private grindLoop: GrindLoop | null = null;
  private windLoop: WindLoop | null = null;
  private chargeLoop: ChargeLoop | null = null;
  private disposed = false;

  constructor(ctx: AudioContext, output: AudioNode) {
    this.ctx = ctx;
    this.output = output;
    this.noiseBuffers = {
      white: this.createWhiteNoiseBuffer(2.0),
      pink: this.createPinkNoiseBuffer(2.0),
      crackle: this.createCrackleNoiseBuffer(1.5),
    };
    this.softClipCurve = this.createSoftClipCurve(512, 2.6);
    this.hasPanner = typeof (ctx as Partial<AudioContext>).createStereoPanner === 'function';
  }

  // ==========================================================================
  // DIAGNOSTICS (tests, debug overlays, Playwright smoke)
  // ==========================================================================

  /** Number of scheduled sources (one-shots + loops) that have not yet ended. */
  public getLiveSourceCount(): number {
    return this.liveSources;
  }

  /** Number of continuous loops currently alive (not yet released). */
  public getActiveLoopCount(): number {
    let n = 0;
    if (this.slideLoop) n++;
    if (this.grindLoop) n++;
    if (this.windLoop) n++;
    if (this.chargeLoop) n++;
    return n;
  }

  public getActiveLoopIds(): string[] {
    const ids: string[] = [];
    if (this.slideLoop) ids.push('slide_loop');
    if (this.grindLoop) ids.push('rail_grind_loop');
    if (this.windLoop) ids.push('desert_wind');
    if (this.chargeLoop) ids.push('charge_hum');
    return ids;
  }

  /** Cues skipped because the live-source ceiling was reached. */
  public getDroppedByCeilingCount(): number {
    return this.droppedByCeiling;
  }

  // ==========================================================================
  // ONE-SHOT CUE DISPATCH
  // ==========================================================================

  /** Trigger a synthesized procedural SFX cue with micro pitch jitter. */
  public playCue(cueId: SfxCueId, params: SynthPlayParams): void {
    if (this.disposed || this.ctx.state === 'closed') return;

    const def = SFX_MANIFEST[cueId];
    if (this.liveSources >= SYNTH_MAX_LIVE_SOURCES && def.priority < CEILING_BYPASS_PRIORITY) {
      this.droppedByCeiling++;
      return;
    }

    const t = this.ctx.currentTime + 0.002;
    const g = Math.max(0.001, Math.min(1.6, Number.isFinite(params.gain) ? params.gain : 0));
    const jitter = def.pitchJitter > 0 ? 1 + (Math.random() * 2 - 1) * def.pitchJitter : 1;
    const p = Math.max(0.25, Math.min(4, (params.pitchScale ?? 1) * jitter));
    const streak = params.streak ?? 0;
    const intensity = params.intensity ?? 1;
    const variant = params.variant;

    switch (cueId) {
      // --- Combat impact hierarchy ---
      case 'hit':
        return this.synthHit(t, g, p);
      case 'crit':
        return this.synthCrit(t, g, p);
      case 'megacrit':
        return this.synthMegacrit(t, g, p);
      case 'bonk':
        return this.synthBonk(t, g, p);
      case 'execute':
        return this.synthExecute(t, g, p);
      case 'kill':
        return this.synthKill(t, g, p, false);
      case 'kill_elite':
        return this.synthKill(t, g, p, true);
      case 'debuff':
        return this.synthDebuff(t, g, p, params.debuff);
      case 'item_proc':
        return this.synthItemProc(t, g, p);
      case 'player_hurt':
        return this.synthPlayerHurt(t, g, p);
      case 'player_hurt_shield':
        return this.synthShieldBlock(t, g, p);
      case 'player_dodge':
        return this.synthDodge(t, g, p);
      case 'player_death':
        return this.synthPlayerDeath(t, g);
      case 'player_revive':
        return this.synthPlayerRevive(t, g);

      // --- Heavy melee / slash family ---
      case 'weapon_fire_sword':
        return this.synthSword(t, g, p);
      case 'weapon_fire_hero_wave':
        return this.synthHeroWave(t, g, p);
      case 'weapon_fire_corrupted_slash':
        return this.synthCorruptedSlash(t, g, p);
      case 'weapon_fire_katana_shing':
        return this.synthKatana(t, g, p);
      case 'weapon_fire_scythe_reap':
        return this.synthScythe(t, g, p);
      case 'weapon_fire_axe_whoosh':
        return this.synthAxe(t, g, p);
      case 'weapon_fire_execution_blade':
        return this.synthDexecutioner(t, g, p);

      // --- Fire / explosive family ---
      case 'weapon_fire_fire':
        return this.synthFireStaff(t, g, p);
      case 'weapon_fire_dragon_flame':
        return this.synthDragonsBreath(t, g, p);
      case 'weapon_fire_flame_trail':
        return this.synthFlameWalker(t, g, p);
      case 'weapon_fire_mine_beep':
        return this.synthMines(t, g, p);
      case 'weapon_fire_rocket_launch':
        return this.synthRocket(t, g, p);
      case 'weapon_fire_flask_shatter':
        return this.synthPoisonFlask(t, g, p);

      // --- Ice / lightning / arcane family ---
      case 'weapon_fire_frost_crack':
        return this.synthFrostWalker(t, g, p);
      case 'weapon_fire_lightning':
        return this.synthLightning(t, g, p);
      case 'weapon_fire_dagger_zip':
        return this.synthWirelessDagger(t, g, p);
      case 'weapon_fire_blackhole_hum':
        return this.synthBlackHole(t, g, p);
      case 'weapon_fire_noodle_beam':
        return this.synthSpaceNoodle(t, g, p);
      case 'weapon_fire_blood_pulse':
        return this.synthBloodMagic(t, g, p);

      // --- Ballistic / kinetic family ---
      case 'weapon_fire_revolver':
        return this.synthRevolver(t, g, p);
      case 'weapon_fire_shotgun_boom':
        return this.synthShotgun(t, g, p);
      case 'weapon_fire_sniper':
        return this.synthSniper(t, g, p);
      case 'weapon_fire_bow':
      case 'weapon_fire_bow_twang':
        return this.synthBow(t, g, p);
      case 'weapon_fire_bone':
        return this.synthBone(t, g, p);
      case 'weapon_fire_rock':
        return this.synthChunkers(t, g, p);
      case 'weapon_fire_boomerang_whir':
        return this.synthBananarang(t, g, p);
      case 'weapon_fire_tornado_whoosh':
        return this.synthTornado(t, g, p);
      case 'weapon_fire_dice_rattle':
        return this.synthDice(t, g, p);

      // --- Aura / shield family ---
      case 'weapon_fire_aura':
        return this.synthAura(t, g, p);
      case 'weapon_fire_aegis_clang':
        return this.synthAegis(t, g, p);

      // --- Final boss weapon steal & return ---
      case 'weapon_stolen':
        return this.synthWeaponStolen(t, g);
      case 'weapon_reclaimed':
        return this.synthWeaponReclaimed(t, g);

      // --- Movement ---
      case 'jump':
        return this.synthJump(t, g, p, 0, false);
      case 'bhop':
        return this.synthJump(t, g, p, streak, false);
      case 'air_jump':
        return this.synthJump(t, g, p, 0, true);
      case 'land':
        return this.synthLand(t, g, p, intensity);
      case 'fall_damage':
        return this.synthFallDamage(t, g, p);
      case 'slide_start':
        return this.synthSlideStart(t, g, p);
      case 'slide_end':
        return this.synthSlideEnd(t, g, p);
      case 'wall_climb':
        return this.synthWallClimb(t, g, p);
      case 'rail_attach':
        return this.synthRailAttach(t, g, p);
      case 'rail_detach':
        return this.synthRailDetach(t, g, p);
      case 'jump_pad':
        return this.synthJumpPad(t, g, p);
      case 'unstuck':
        return this.synthUnstuck(t, g);

      // --- Pickups & progression ---
      case 'xp':
        return this.synthXp(t, g, p, streak, intensity);
      case 'gold':
        return this.synthGold(t, g, p);
      case 'silver':
        return this.synthSilver(t, g, p);
      case 'heal':
        return this.synthHeal(t, g, p);
      case 'powerup':
        return this.synthPowerup(t, g, p);
      case 'level_up':
        return this.synthLevelUp(t, g);

      // --- World, encounters & bosses ---
      case 'shrine_charge':
        return this.synthShrineCharge(t, g, p, streak);
      case 'shrine_complete':
        return this.synthShrineComplete(t, g, p, variant, intensity);
      case 'chest_open':
        return this.synthChestOpen(t, g, intensity);
      case 'pot_break':
        return this.synthPotBreak(t, g, p);
      case 'pylon_charged':
        return this.synthPylonCharged(t, g, p);
      case 'shady_buy':
        return this.synthShadyBuy(t, g, p);
      case 'microwave_clone':
        return this.synthMicrowaveClone(t, g, intensity);
      case 'moai_blessing':
        return this.synthMoaiBlessing(t, g);
      case 'lamp_lit':
        return this.synthLampLit(t, g, p);
      case 'portal_activated':
        return this.synthPortalActivated(t, g);
      case 'elite_spawn':
        return this.synthEliteSpawn(t, g, p);
      case 'boss_spawn':
        return this.synthBossSpawn(t, g);
      case 'boss_defeated':
        return this.synthBossDefeated(t, g);
      case 'final_swarm':
        return this.synthFinalSwarm(t, g);

      // --- UI ---
      case 'ui_move':
        return this.synthUiMove(t, g, p);
      case 'ui_confirm':
        return this.synthUiConfirm(t, g);
      case 'ui_cancel':
        return this.synthUiCancel(t, g);
      case 'ui_reroll':
        return this.synthUiReroll(t, g, p);
      case 'ui_banish':
        return this.synthUiBanish(t, g, p);

      default: {
        const _exhaustive: never = cueId;
        void _exhaustive;
      }
    }
  }

  // ==========================================================================
  // CONTINUOUS LOOPS (slide, rail grind, desert wind, charge hum)
  // ==========================================================================

  /** Surface flavor used by the next/current crouch-slide skid layer. */
  public setSlideSurface(surface: SlideSurface): void {
    if (this.slideSurface === surface) return;
    this.slideSurface = surface;
    // Rebuild the skid layer on the fly if a slide is in progress (short crossfade).
    if (this.slideLoop && this.slideLoop.surface !== surface) {
      this.releaseLoop(this.slideLoop, 0.04);
      this.slideLoop = null;
    }
  }

  /**
   * Smoothly modulate continuous crouch-slide & spline rail-grind loops.
   * Safe to call every frame: allocation-free once a loop is alive.
   */
  public setContinuousMovement(speed: number, isSliding: boolean, isGrinding: boolean): void {
    if (this.disposed || this.ctx.state === 'closed') return;
    const now = this.ctx.currentTime;
    const v = Number.isFinite(speed) ? Math.max(0, speed) : 0;

    // --- Slope crouch-slide: wind rush + surface skid, cutoff & gain rise 7 -> 26 m/s ---
    if (isSliding && v > 2) {
      const loop = this.ensureSlideLoop();
      const n = clamp01((v - 7) / 19);
      const base = CONTINUOUS_LOOP_MANIFEST.slide_loop.gain;
      const s = loop.surface;
      const skidHz =
        s === 'sand' ? 2000 + n * 2600 : s === 'stone' ? 520 + n * 980 : 700 + n * 1500;
      const gritHz = s === 'sand' ? 4800 + n * 2400 : s === 'stone' ? 1500 + n * 1300 : 2200 + n * 1800;
      loop.skidFilter.frequency.setTargetAtTime(skidHz, now, 0.05);
      loop.gritFilter.frequency.setTargetAtTime(gritHz, now, 0.05);
      loop.windFilter.frequency.setTargetAtTime(450 + n * 4800, now, 0.06);
      loop.skidGain.gain.setTargetAtTime(0.55 + n * 0.45, now, 0.05);
      loop.gritGain.gain.setTargetAtTime((s === 'sand' ? 0.22 : 0.48) * (0.5 + n * 0.5), now, 0.05);
      loop.windGain.gain.setTargetAtTime(0.12 + n * 0.78, now, 0.06);
      loop.master.gain.setTargetAtTime(base * (0.28 + n * 0.72), now, 0.05);
    } else if (this.slideLoop) {
      this.releaseLoop(this.slideLoop, 0.06);
      this.slideLoop = null;
    }

    // --- Spline rail-grind: spark scrape + metallic ring + harmonic whine ---
    if (isGrinding && v > 1) {
      const loop = this.ensureGrindLoop();
      const n = clamp01(v / 28);
      const base = CONTINUOUS_LOOP_MANIFEST.rail_grind_loop.gain;
      loop.sparkFilter.frequency.setTargetAtTime(2400 + n * 2800, now, 0.04);
      loop.scrapeFilterA.frequency.setTargetAtTime(1650 + n * 520, now, 0.05);
      loop.scrapeFilterB.frequency.setTargetAtTime(2890 + n * 880, now, 0.05);
      loop.whineA.frequency.setTargetAtTime(330 + n * 290, now, 0.06);
      loop.whineB.frequency.setTargetAtTime((330 + n * 290) * 1.5, now, 0.06);
      loop.sputterLfo.frequency.setTargetAtTime(10 + n * 16, now, 0.06);
      loop.master.gain.setTargetAtTime(base * (0.42 + n * 0.58), now, 0.04);
    } else if (this.grindLoop) {
      this.releaseLoop(this.grindLoop, 0.035);
      this.grindLoop = null;
    }
  }

  /** Desert biome ambient wind & drifting sand (`0` = silent / released, `1` = sandstorm). */
  public setDesertWind(intensity: number): void {
    if (this.disposed || this.ctx.state === 'closed') return;
    const now = this.ctx.currentTime;
    const k = clamp01(intensity);
    if (k > 0.01) {
      const loop = this.ensureWindLoop();
      const base = CONTINUOUS_LOOP_MANIFEST.desert_wind.gain;
      loop.lowGustFilter.frequency.setTargetAtTime(260 + k * 280, now, 0.18);
      loop.sandHissFilter.frequency.setTargetAtTime(1450 + k * 1250, now, 0.18);
      loop.gustLfo.frequency.setTargetAtTime(0.16 + k * 0.24, now, 0.25);
      loop.lowGain.gain.setTargetAtTime(0.65 + k * 0.35, now, 0.15);
      loop.sandGain.gain.setTargetAtTime(0.2 + k * 0.55, now, 0.15);
      loop.master.gain.setTargetAtTime(base * k, now, 0.2);
    } else if (this.windLoop) {
      this.releaseLoop(this.windLoop, 0.15);
      this.windLoop = null;
    }
  }

  /**
   * Ascending harmonic tension hum for Charge Shrines, Boss Pylons & Darkness Lamps.
   * `progress` in `[0, 1]`; `null` releases the hum (completion stingers are separate cues).
   */
  public setChargeHum(progress: number | null, kind: ChargeHumKind = 'shrine'): void {
    if (this.disposed || this.ctx.state === 'closed') return;
    if (progress === null || !Number.isFinite(progress) || progress <= 0) {
      if (this.chargeLoop) {
        this.releaseLoop(this.chargeLoop, 0.06);
        this.chargeLoop = null;
      }
      return;
    }
    if (this.chargeLoop && this.chargeLoop.kind !== kind) {
      this.releaseLoop(this.chargeLoop, 0.05);
      this.chargeLoop = null;
    }
    const loop = this.ensureChargeLoop(kind);
    const now = this.ctx.currentTime;
    const prog = clamp01(progress);
    // One full octave of rising tension across the charge
    const root = CHARGE_HUM_ROOT_HZ[kind] * Math.pow(2, prog);
    loop.oscA.frequency.setTargetAtTime(root, now, 0.08);
    loop.oscB.frequency.setTargetAtTime(root * 1.5, now, 0.08);
    loop.oscC.frequency.setTargetAtTime(root * 2.0, now, 0.08);
    loop.filter.frequency.setTargetAtTime(380 + prog * 3300, now, 0.08);
    loop.tremLfo.frequency.setTargetAtTime(3 + prog * 13, now, 0.1);
    loop.master.gain.setTargetAtTime(CHARGE_HUM_GAIN * (0.22 + prog * 0.78), now, 0.07);
  }

  /** Fade & stop every continuous loop (pause / level-up / death / menu). */
  public stopContinuousLoops(): void {
    if (this.disposed || this.ctx.state === 'closed') return;
    if (this.slideLoop) {
      this.releaseLoop(this.slideLoop, 0.035);
      this.slideLoop = null;
    }
    if (this.grindLoop) {
      this.releaseLoop(this.grindLoop, 0.035);
      this.grindLoop = null;
    }
    if (this.windLoop) {
      this.releaseLoop(this.windLoop, 0.08);
      this.windLoop = null;
    }
    if (this.chargeLoop) {
      this.releaseLoop(this.chargeLoop, 0.04);
      this.chargeLoop = null;
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    const loops: Array<LoopHandle | null> = [
      this.slideLoop,
      this.grindLoop,
      this.windLoop,
      this.chargeLoop,
    ];
    for (const loop of loops) {
      if (!loop) continue;
      for (const src of loop.sources) {
        try {
          src.stop();
        } catch {
          // Already stopped
        }
      }
      this.disconnectAll(loop.group.nodes);
    }
    this.slideLoop = null;
    this.grindLoop = null;
    this.windLoop = null;
    this.chargeLoop = null;
    this.disposed = true;
  }

  private releaseLoop(loop: LoopHandle, timeConstant: number): void {
    const now = this.ctx.currentTime;
    try {
      loop.master.gain.setTargetAtTime(0, now, timeConstant);
    } catch {
      // Ignore automation errors on a closing context
    }
    // ~7 time constants => below -60 dB before the hard stop: zero clicks.
    const stopAt = now + timeConstant * 7 + 0.02;
    for (const src of loop.sources) {
      try {
        src.stop(stopAt);
      } catch {
        // Already stopped
      }
    }
  }

  private loopSource<T extends AudioScheduledSourceNode>(group: VoiceGroup, src: T): T {
    this.track(group, src);
    src.start(this.ctx.currentTime);
    return src;
  }

  private loopNoise(group: VoiceGroup, kind: NoiseKind): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffers[kind];
    src.loop = true;
    group.nodes.push(src);
    this.track(group, src);
    const dur = this.noiseBuffers[kind].duration;
    src.start(this.ctx.currentTime, Math.random() * Math.max(0, dur - 0.1));
    return src;
  }

  private makeFilter(type: BiquadFilterType, hz: number, q: number, group: VoiceGroup): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    group.nodes.push(f);
    return f;
  }

  private makeGain(value: number, group: VoiceGroup): GainNode {
    const gn = this.ctx.createGain();
    gn.gain.value = value;
    group.nodes.push(gn);
    return gn;
  }

  private makeOsc(type: OscillatorType, hz: number, group: VoiceGroup): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz;
    group.nodes.push(o);
    return o;
  }

  private ensureSlideLoop(): SlideLoop {
    if (this.slideLoop) return this.slideLoop;
    const group: VoiceGroup = { pending: 0, nodes: [] };
    const surface = this.slideSurface;
    const master = this.makeGain(0, group);

    const skidFilter = this.makeFilter(
      'bandpass',
      surface === 'sand' ? 2200 : surface === 'stone' ? 560 : 760,
      surface === 'sand' ? 0.7 : surface === 'stone' ? 1.6 : 1.1,
      group,
    );
    const skidGain = this.makeGain(0.6, group);
    const gritFilter = this.makeFilter(
      'bandpass',
      surface === 'sand' ? 5200 : surface === 'stone' ? 1600 : 2400,
      surface === 'sand' ? 0.8 : surface === 'stone' ? 2.2 : 1.5,
      group,
    );
    const gritGain = this.makeGain(0.3, group);
    const windFilter = this.makeFilter('lowpass', 600, 0.7, group);
    const windGain = this.makeGain(0.2, group);

    const skidSrc = this.loopNoise(group, 'pink');
    const gritSrc = this.loopNoise(group, 'crackle');
    const windSrc = this.loopNoise(group, 'white');

    skidSrc.connect(skidFilter).connect(skidGain).connect(master);
    gritSrc.connect(gritFilter).connect(gritGain).connect(master);
    windSrc.connect(windFilter).connect(windGain).connect(master);
    master.connect(this.output);

    this.slideLoop = {
      group,
      sources: [skidSrc, gritSrc, windSrc],
      master,
      surface,
      skidFilter,
      skidGain,
      gritFilter,
      gritGain,
      windFilter,
      windGain,
    };
    return this.slideLoop;
  }

  private ensureGrindLoop(): GrindLoop {
    if (this.grindLoop) return this.grindLoop;
    const group: VoiceGroup = { pending: 0, nodes: [] };
    const master = this.makeGain(0, group);

    // Spark spray: crackle noise with a sputter LFO on its level
    const sparkFilter = this.makeFilter('bandpass', 3200, 1.6, group);
    const sparkGain = this.makeGain(0.55, group);
    const sputterLfo = this.makeOsc('triangle', 14, group);
    const sputterDepth = this.makeGain(0.25, group);
    sputterLfo.connect(sputterDepth).connect(sparkGain.gain);

    // Metallic scrape ring: two high-Q inharmonic resonators
    const scrapeFilterA = this.makeFilter('bandpass', 1870, 14, group);
    const scrapeFilterB = this.makeFilter('bandpass', 3150, 16, group);
    const scrapeGain = this.makeGain(1.6, group);

    // Harmonic whine (root + fifth) with a gentle vibrato
    const whineA = this.makeOsc('triangle', 360, group);
    const whineB = this.makeOsc('sine', 540, group);
    const vibLfo = this.makeOsc('sine', 6.2, group);
    const vibDepth = this.makeGain(5, group);
    vibLfo.connect(vibDepth);
    vibDepth.connect(whineA.frequency);
    vibDepth.connect(whineB.frequency);
    const whineFilter = this.makeFilter('lowpass', 1800, 0.8, group);
    const whineGain = this.makeGain(0.16, group);

    const sparkSrc = this.loopNoise(group, 'crackle');
    const scrapeSrc = this.loopNoise(group, 'white');
    sparkSrc.connect(sparkFilter).connect(sparkGain).connect(master);
    scrapeSrc.connect(scrapeFilterA).connect(scrapeGain);
    scrapeSrc.connect(scrapeFilterB).connect(scrapeGain);
    scrapeGain.connect(master);
    whineA.connect(whineFilter);
    whineB.connect(whineFilter);
    whineFilter.connect(whineGain).connect(master);
    master.connect(this.output);

    this.loopSource(group, sputterLfo);
    this.loopSource(group, whineA);
    this.loopSource(group, whineB);
    this.loopSource(group, vibLfo);

    this.grindLoop = {
      group,
      sources: [sparkSrc, scrapeSrc, sputterLfo, whineA, whineB, vibLfo],
      master,
      sparkFilter,
      scrapeFilterA,
      scrapeFilterB,
      whineA,
      whineB,
      sputterLfo,
    };
    return this.grindLoop;
  }

  private ensureWindLoop(): WindLoop {
    if (this.windLoop) return this.windLoop;
    const group: VoiceGroup = { pending: 0, nodes: [] };
    const master = this.makeGain(0, group);
    const lowGustFilter = this.makeFilter('bandpass', 340, 2.4, group);
    const sandHissFilter = this.makeFilter('bandpass', 1850, 1.2, group);
    const gustLfo = this.makeOsc('sine', 0.22, group);
    const gustDepth = this.makeGain(135, group);
    gustLfo.connect(gustDepth).connect(lowGustFilter.frequency);
    const lowGain = this.makeGain(0.72, group);
    const sandGain = this.makeGain(0.34, group);

    const src = this.loopNoise(group, 'pink');
    src.connect(lowGustFilter).connect(lowGain).connect(master);
    src.connect(sandHissFilter).connect(sandGain).connect(master);
    master.connect(this.output);
    this.loopSource(group, gustLfo);

    this.windLoop = {
      group,
      sources: [src, gustLfo],
      master,
      lowGustFilter,
      sandHissFilter,
      gustLfo,
      lowGain,
      sandGain,
    };
    return this.windLoop;
  }

  private ensureChargeLoop(kind: ChargeHumKind): ChargeLoop {
    if (this.chargeLoop) return this.chargeLoop;
    const group: VoiceGroup = { pending: 0, nodes: [] };
    const root = CHARGE_HUM_ROOT_HZ[kind];
    const master = this.makeGain(0, group);
    const oscA = this.makeOsc('triangle', root, group);
    const oscB = this.makeOsc('sine', root * 1.5, group);
    const oscC = this.makeOsc(kind === 'pylon' ? 'sawtooth' : 'triangle', root * 2, group);
    const cGain = this.makeGain(kind === 'pylon' ? 0.22 : 0.35, group);
    const filter = this.makeFilter('lowpass', 400, kind === 'pylon' ? 5 : 2.2, group);
    const trem = this.makeGain(0.72, group);
    const tremLfo = this.makeOsc('sine', 3, group);
    const tremDepth = this.makeGain(0.28, group);
    tremLfo.connect(tremDepth).connect(trem.gain);

    oscA.connect(filter);
    oscB.connect(filter);
    oscC.connect(cGain).connect(filter);
    filter.connect(trem).connect(master);
    master.connect(this.output);

    this.loopSource(group, oscA);
    this.loopSource(group, oscB);
    this.loopSource(group, oscC);
    this.loopSource(group, tremLfo);

    this.chargeLoop = {
      group,
      sources: [oscA, oscB, oscC, tremLfo],
      master,
      kind,
      oscA,
      oscB,
      oscC,
      filter,
      tremLfo,
    };
    return this.chargeLoop;
  }

  // ==========================================================================
  // COMBAT IMPACT HIERARCHY
  // ==========================================================================

  /** Normal hit: tight, low-fatigue percussive thwack. */
  private synthHit(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.tone(t, { type: 'triangle', f0: 240 * p, f1: 88 * p, glide: 0.05, dur: 0.07, gain: g * 0.42, attack: 0.001, pan });
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1350 * p, q: 1.4, dur: 0.035, gain: g * 0.26, attack: 0.001, pan });
  }

  /** Crit (!): crisp bright chime-snap layered over the impact. */
  private synthCrit(t: number, g: number, p: number): void {
    const pan = randPan(0.2);
    this.tone(t, { type: 'triangle', f0: 260 * p, f1: 100 * p, glide: 0.05, dur: 0.06, gain: g * 0.32, attack: 0.001, pan });
    this.noise(t, { buf: 'white', type: 'highpass', f0: 3200, q: 0.8, dur: 0.025, gain: g * 0.26, attack: 0.001, pan });
    this.tone(t + 0.004, { type: 'sine', f0: 1567.98 * p, dur: 0.15, gain: g * 0.2, attack: 0.001, pan });
    this.tone(t + 0.006, { type: 'sine', f0: 2349.32 * p, dur: 0.1, gain: g * 0.12, attack: 0.001, pan });
    this.tone(t + 0.006, { type: 'triangle', f0: 3135.96 * p, dur: 0.05, gain: g * 0.05, attack: 0.001, pan });
  }

  /** Megacrit (!!): layered harmonic power-chord crunch + sub punch + crit chime. */
  private synthMegacrit(t: number, g: number, p: number): void {
    const root = 146.83 * p;
    const chord: Array<[number, number]> = [
      [root, -7],
      [root * 1.4983, 6],
      [root * 2, -4],
    ];
    for (const [f, cents] of chord) {
      this.tone(t, {
        type: 'sawtooth',
        f0: f * 1.03,
        f1: f,
        glide: 0.03,
        dur: 0.3,
        gain: g * 0.15,
        attack: 0.002,
        detune: cents,
        drive: true,
        filter: { type: 'lowpass', f0: 3400, f1: 700, q: 1.2 },
      });
    }
    this.thump(t, 135 * p, 40, 0.22, g * 0.55);
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1900, q: 0.9, dur: 0.08, gain: g * 0.3, attack: 0.001 });
    this.tone(t + 0.012, { type: 'sine', f0: 1174.66 * p, dur: 0.24, gain: g * 0.16, attack: 0.002 });
    this.tone(t + 0.02, { type: 'sine', f0: 1760 * p, dur: 0.22, gain: g * 0.12, attack: 0.002 });
  }

  /**
   * BONK 20x: iconic comedic-yet-massive hollow wood-block knock + sub slam +
   * frying-pan clang + cartoon "boing" + triumphant C-major sting.
   */
  private synthBonk(t: number, g: number, p: number): void {
    const base = 196 * p;
    // 1. Hollow wood-block / slit-drum modes
    this.tone(t, { type: 'triangle', f0: base * 1.6, f1: base, glide: 0.018, dur: 0.26, gain: g * 0.4, attack: 0.001 });
    this.tone(t, { type: 'sine', f0: base * 2.57 * 1.05, f1: base * 2.57, glide: 0.02, dur: 0.16, gain: g * 0.22, attack: 0.001 });
    this.tone(t, { type: 'sine', f0: base * 4.21, dur: 0.09, gain: g * 0.12, attack: 0.001 });
    // 2. Massive sub slam
    this.thump(t, 165 * p, 38, 0.32, g * 0.68);
    // 3. Metallic frying-pan clang
    this.metal(t + 0.004, 640 * p, [1, 1.47, 2.09, 2.56, 3.9], 0.34, g * 0.2, 0);
    // 4. Transient crack
    this.noise(t, { buf: 'white', type: 'bandpass', f0: 2300 * p, q: 1.1, dur: 0.03, gain: g * 0.42, attack: 0.001 });
    // 5. Cartoon "boing" bend
    this.tone(t + 0.035, {
      type: 'triangle',
      f0: 220 * p,
      f1: 540 * p,
      glide: 0.16,
      dur: 0.24,
      gain: g * 0.15,
      attack: 0.006,
      vibrato: { rate: 22, depth: 18 },
    });
    // 6. Triumphant sting C6-E6-G6-C7
    this.arp(t + 0.075, [1046.5, 1318.51, 1567.98, 2093.0], 0.036, 0.26, g * 0.12, 'triangle', 0, p, true);
    this.noise(t + 0.19, { buf: 'white', type: 'highpass', f0: 6500, dur: 0.2, gain: g * 0.07, attack: 0.02 });
  }

  /** Execute: guillotine slam + iron ring + low doom chord. */
  private synthExecute(t: number, g: number, p: number): void {
    this.noise(t, { buf: 'white', type: 'bandpass', f0: 3600 * p, f1: 520 * p, q: 2.2, dur: 0.12, gain: g * 0.3, attack: 0.004 });
    this.thump(t + 0.01, 170 * p, 40, 0.26, g * 0.6);
    this.metal(t + 0.01, 520 * p, [1, 2.76, 5.4], 0.3, g * 0.16, 0);
    for (const f of [293.66, 349.23, 440.0]) {
      this.tone(t + 0.05, { type: 'triangle', f0: f * p, dur: 0.42, gain: g * 0.07, attack: 0.01 });
    }
    this.tone(t + 0.05, { type: 'sine', f0: 146.83 * p, dur: 0.4, gain: g * 0.14, attack: 0.01 });
  }

  private synthKill(t: number, g: number, p: number, elite: boolean): void {
    const pan = elite ? 0 : randPan(0.25);
    const base = (elite ? 220 : 310) * p;
    this.tone(t, {
      type: elite ? 'sawtooth' : 'triangle',
      f0: base,
      f1: base * 2.1,
      glide: 0.045,
      dur: elite ? 0.2 : 0.1,
      gain: g * (elite ? 0.3 : 0.32),
      attack: 0.002,
      pan,
      filter: elite ? { type: 'lowpass', f0: 2600, f1: 900, q: 1 } : undefined,
    });
    if (elite) {
      this.thump(t + 0.01, 140 * p, 42, 0.24, g * 0.45);
      this.arp(t + 0.05, [880, 1108.73, 1318.51], 0.04, 0.22, g * 0.12, 'triangle', 0, p, false);
    } else {
      this.noise(t + 0.008, { buf: 'white', type: 'bandpass', f0: 2500 * p, q: 2, dur: 0.03, gain: g * 0.16, pan });
    }
  }

  private synthDebuff(t: number, g: number, p: number, debuff?: DebuffType): void {
    const pan = randPan(0.3);
    switch (debuff) {
      case 'Freeze':
        this.tone(t, { type: 'sine', f0: 1760 * p, f1: 2349 * p, dur: 0.11, gain: g * 0.24, pan });
        this.noise(t, { buf: 'crackle', type: 'highpass', f0: 4200, q: 1.4, dur: 0.055, gain: g * 0.16, pan });
        break;
      case 'Burn':
        this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1500 * p, f1: 900 * p, q: 1.3, dur: 0.11, gain: g * 0.28, pan });
        this.noise(t, { buf: 'crackle', type: 'highpass', f0: 3000, dur: 0.09, gain: g * 0.12, pan });
        break;
      case 'Poison':
        this.tone(t, { type: 'sine', f0: 320 * p, f1: 510 * p, dur: 0.09, gain: g * 0.22, attack: 0.006, pan });
        this.tone(t + 0.04, { type: 'sine', f0: 410 * p, f1: 640 * p, dur: 0.07, gain: g * 0.12, attack: 0.006, pan });
        break;
      case 'Stun':
        this.tone(t, { type: 'triangle', f0: 660 * p, f1: 440 * p, dur: 0.1, gain: g * 0.22, pan, vibrato: { rate: 30, depth: 25 } });
        break;
      case 'Echo':
        this.tone(t, { type: 'triangle', f0: 987 * p, f1: 1480 * p, dur: 0.14, gain: g * 0.2, attack: 0.005, pan });
        this.tone(t + 0.07, { type: 'sine', f0: 1480 * p, dur: 0.1, gain: g * 0.09, attack: 0.005, pan: -pan });
        break;
      case 'Charm':
        this.tone(t, { type: 'sine', f0: 880 * p, f1: 1320 * p, dur: 0.13, gain: g * 0.22, attack: 0.008, pan });
        break;
      case 'Bloodmark':
      default:
        this.tone(t, {
          type: 'sawtooth',
          f0: 240 * p,
          f1: 150 * p,
          dur: 0.1,
          gain: g * 0.2,
          attack: 0.004,
          pan,
          filter: { type: 'lowpass', f0: 1400, q: 1 },
        });
        break;
    }
  }

  private synthItemProc(t: number, g: number, p: number): void {
    const pan = randPan(0.2);
    this.tone(t, { type: 'triangle', f0: 920 * p, f1: 1380 * p, dur: 0.09, gain: g * 0.2, attack: 0.004, pan });
    this.tone(t + 0.035, { type: 'sine', f0: 1380 * p, f1: 1840 * p, dur: 0.09, gain: g * 0.14, attack: 0.004, pan });
  }

  private synthPlayerHurt(t: number, g: number, p: number): void {
    this.tone(t, {
      type: 'sawtooth',
      f0: 235 * p,
      f1: 88 * p,
      dur: 0.21,
      gain: g * 0.3,
      attack: 0.003,
      drive: true,
      filter: { type: 'lowpass', f0: 2200, f1: 600, q: 1.1 },
    });
    this.thump(t, 140 * p, 42, 0.16, g * 0.45);
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 1400, q: 0.9, dur: 0.09, gain: g * 0.28 });
  }

  private synthShieldBlock(t: number, g: number, p: number): void {
    this.metal(t, 740 * p, [1, 1.59, 2.14, 2.83], 0.24, g * 0.24, 0);
    this.thump(t, 150 * p, 70, 0.1, g * 0.3);
    this.noise(t, { buf: 'white', type: 'highpass', f0: 3200, q: 1.5, dur: 0.04, gain: g * 0.2, attack: 0.001 });
  }

  private synthDodge(t: number, g: number, p: number): void {
    const pan = randPan(0.4);
    this.noise(t, { buf: 'white', type: 'bandpass', f0: 1200 * p, f1: 3200 * p, q: 1.4, dur: 0.12, gain: g * 0.26, attack: 0.01, pan });
    this.tone(t, { type: 'sine', f0: 520 * p, f1: 980 * p, dur: 0.11, gain: g * 0.2, attack: 0.004, pan });
  }

  private synthPlayerDeath(t: number, g: number): void {
    const notes = [392.0, 349.23, 311.13, 261.63, 196.0];
    for (let i = 0; i < notes.length; i++) {
      this.tone(t + i * 0.12, {
        type: 'sawtooth',
        f0: notes[i],
        f1: notes[i] * 0.94,
        dur: 0.24,
        gain: g * 0.22,
        attack: 0.008,
        filter: { type: 'lowpass', f0: 1600, f1: 700, q: 0.9 },
      });
    }
    this.thump(t, 120, 34, 0.65, g * 0.5);
  }

  private synthPlayerRevive(t: number, g: number): void {
    this.arp(t, [293.66, 369.99, 440.0, 587.33, 739.99, 880.0, 1174.66], 0.06, 0.32, g * 0.22, 'triangle', 0, 1, true);
    this.noise(t + 0.1, { buf: 'white', type: 'highpass', f0: 4000, f1: 9000, dur: 0.4, gain: g * 0.08, attack: 0.1 });
  }

  // ==========================================================================
  // HEAVY MELEE / SLASH FAMILY — filtered noise whoosh + metallic ring/bite
  // ==========================================================================

  private synthSword(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.whoosh(t, 3200 * p, 700 * p, 2.4, 0.14, g * 0.42, pan);
    this.metal(t + 0.03, 1250 * p, [1, 2.76, 5.4], 0.2, g * 0.14, pan);
    this.noise(t + 0.03, { buf: 'white', type: 'highpass', f0: 4200, dur: 0.015, gain: g * 0.18, attack: 0.001, pan });
  }

  private synthHeroWave(t: number, g: number, p: number): void {
    const pan = randPan(0.2);
    this.whoosh(t, 3000 * p, 900 * p, 2.0, 0.14, g * 0.38, pan);
    this.metal(t + 0.02, 1480 * p, [1, 2.76, 5.4], 0.2, g * 0.12, pan);
    this.tone(t, { type: 'triangle', f0: 587.33 * p, f1: 1174.66 * p, dur: 0.17, gain: g * 0.2, attack: 0.006, pan });
    this.tone(t + 0.025, { type: 'sine', f0: 1760 * p, dur: 0.2, gain: g * 0.12, attack: 0.006, pan, vibrato: { rate: 9, depth: 14 } });
  }

  private synthCorruptedSlash(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.whoosh(t, 2600 * p, 420 * p, 2.6, 0.18, g * 0.4, pan);
    // Tritone-detuned blade ring for void dissonance
    this.metal(t + 0.02, 990 * p, [1, 1.414, 2.76], 0.22, g * 0.13, pan);
    this.tone(t, {
      type: 'sawtooth',
      f0: 220 * p,
      f1: 104 * p,
      dur: 0.2,
      gain: g * 0.18,
      attack: 0.006,
      drive: true,
      filter: { type: 'lowpass', f0: 1200, f1: 380, q: 2 },
      pan,
    });
  }

  private synthKatana(t: number, g: number, p: number): void {
    const pan = randPan(0.3);
    this.whoosh(t, 5600 * p, 1900 * p, 1.8, 0.08, g * 0.34, pan);
    // Long, pure "SHING!" ring
    this.metal(t + 0.012, 2480 * p, [1, 1.51, 2.76], 0.34, g * 0.13, pan);
    this.noise(t + 0.01, { buf: 'white', type: 'highpass', f0: 6000, dur: 0.012, gain: g * 0.2, attack: 0.001, pan });
  }

  private synthScythe(t: number, g: number, p: number): void {
    this.whoosh(t, 3600 * p, 420 * p, 3.4, 0.26, g * 0.42, randPan(0.15));
    this.metal(t + 0.05, 880 * p, [1, 2.76, 5.4], 0.28, g * 0.12, 0);
    this.tone(t + 0.02, { type: 'sine', f0: 1640 * p, f1: 1120 * p, dur: 0.22, gain: g * 0.12, attack: 0.02, vibrato: { rate: 7, depth: 20 } });
  }

  private synthAxe(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1000 * p, f1: 260 * p, q: 2.2, dur: 0.2, gain: g * 0.5, attack: 0.015, pan });
    this.thump(t + 0.02, 180 * p, 70, 0.12, g * 0.34);
    this.metal(t + 0.02, 640 * p, [1, 2.76, 5.4], 0.14, g * 0.12, pan);
  }

  private synthDexecutioner(t: number, g: number, p: number): void {
    const pan = randPan(0.2);
    this.whoosh(t, 3400 * p, 650 * p, 2.2, 0.13, g * 0.36, pan);
    this.thump(t + 0.02, 175 * p, 44, 0.2, g * 0.48);
    this.metal(t + 0.02, 520 * p, [1, 2.76, 5.4, 8.9], 0.26, g * 0.14, pan);
    this.noise(t + 0.02, { buf: 'white', type: 'highpass', f0: 3800, dur: 0.014, gain: g * 0.22, attack: 0.001, pan });
  }

  // ==========================================================================
  // FIRE / EXPLOSIVE FAMILY — sub thump + warm crackle / roar
  // ==========================================================================

  private synthFireStaff(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.thump(t, 120 * p, 50, 0.12, g * 0.36);
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 500 * p, f1: 1600 * p, q: 1.2, dur: 0.2, gain: g * 0.4, attack: 0.03, pan });
    this.noise(t + 0.02, { buf: 'crackle', type: 'highpass', f0: 2600, q: 0.9, dur: 0.16, gain: g * 0.2, attack: 0.01, pan });
  }

  private synthDragonsBreath(t: number, g: number, p: number): void {
    const pan = randPan(0.2);
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 600 * p, f1: 1700 * p, q: 0.9, dur: 0.3, gain: g * 0.5, attack: 0.04, pan });
    this.tone(t, {
      type: 'sawtooth',
      f0: 110 * p,
      f1: 70 * p,
      dur: 0.28,
      gain: g * 0.22,
      attack: 0.03,
      drive: true,
      filter: { type: 'lowpass', f0: 700, q: 1.5 },
      vibrato: { rate: 13, depth: 6 },
      pan,
    });
    this.noise(t + 0.03, { buf: 'crackle', type: 'highpass', f0: 2400, dur: 0.24, gain: g * 0.24, attack: 0.02, pan });
    this.thump(t, 95 * p, 42, 0.14, g * 0.3);
  }

  private synthFlameWalker(t: number, g: number, p: number): void {
    const pan = randPan(0.3);
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1300 * p, f1: 650 * p, q: 1.4, dur: 0.18, gain: g * 0.32, attack: 0.02, pan });
    this.noise(t + 0.01, { buf: 'crackle', type: 'highpass', f0: 3000, dur: 0.15, gain: g * 0.24, attack: 0.005, pan });
  }

  private synthMines(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.metal(t, 380 * p, [1, 1.7, 2.9], 0.07, g * 0.16, pan);
    this.thump(t, 110 * p, 48, 0.1, g * 0.32);
    this.tone(t + 0.045, { type: 'sine', f0: 1240 * p, dur: 0.05, gain: g * 0.16, attack: 0.002, pan });
    this.tone(t + 0.105, { type: 'sine', f0: 1660 * p, dur: 0.06, gain: g * 0.18, attack: 0.002, pan });
    this.noise(t, { buf: 'crackle', type: 'bandpass', f0: 1800, q: 1, dur: 0.06, gain: g * 0.1, pan });
  }

  private synthRocket(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.thump(t, 190 * p, 60, 0.12, g * 0.44);
    this.noise(t + 0.015, { buf: 'pink', type: 'bandpass', f0: 520 * p, f1: 2600 * p, q: 1.4, dur: 0.28, gain: g * 0.42, attack: 0.02, pan });
    this.noise(t + 0.03, { buf: 'crackle', type: 'highpass', f0: 2800, dur: 0.22, gain: g * 0.18, attack: 0.02, pan });
    this.tone(t + 0.03, { type: 'triangle', f0: 320 * p, f1: 780 * p, dur: 0.22, gain: g * 0.12, attack: 0.02, pan });
  }

  private synthPoisonFlask(t: number, g: number, p: number): void {
    const pan = randPan(0.3);
    this.noise(t, { buf: 'crackle', type: 'highpass', f0: 3800 * p, q: 1.6, dur: 0.09, gain: g * 0.36, attack: 0.001, pan });
    this.tone(t, { type: 'sine', f0: 2950 * p, f1: 2100 * p, dur: 0.06, gain: g * 0.18, attack: 0.001, pan });
    this.tone(t + 0.022, { type: 'sine', f0: 4120 * p, f1: 3450 * p, dur: 0.06, gain: g * 0.14, attack: 0.001, pan });
    // Toxic bubbling fizz
    this.tone(t + 0.05, { type: 'sine', f0: 380 * p, f1: 720 * p, dur: 0.14, gain: g * 0.12, attack: 0.01, pan, vibrato: { rate: 26, depth: 60 } });
    this.noise(t + 0.04, { buf: 'white', type: 'bandpass', f0: 2200 * p, q: 2.2, dur: 0.16, gain: g * 0.18, pan });
  }

  // ==========================================================================
  // ICE / LIGHTNING / ARCANE FAMILY — crystalline chime, electric zap, sci-fi hum
  // ==========================================================================

  private synthFrostWalker(t: number, g: number, p: number): void {
    const pan = randPan(0.3);
    this.crystalShatter(t, g * 0.9, p, pan);
    this.noise(t, { buf: 'white', type: 'bandpass', f0: 1800 * p, q: 1.2, dur: 0.05, gain: g * 0.2, attack: 0.001, pan });
  }

  private synthLightning(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    // Stepped random square zap -> bandpass
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const env = this.ctx.createGain();
    osc.type = 'square';
    const steps = 6;
    for (let i = 0; i < steps; i++) {
      const f = (900 + Math.random() * 2200) * p * (1 - i * 0.1);
      osc.frequency.setValueAtTime(clampFreq(f), t + i * 0.014);
    }
    osc.frequency.exponentialRampToValueAtTime(clampFreq(300 * p), t + 0.16);
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2400, t);
    filter.Q.value = 0.9;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(g * 0.22, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    const group = this.chain([osc, filter, env], pan);
    this.track(group, osc);
    osc.start(t);
    osc.stop(t + 0.19);

    this.noise(t, { buf: 'crackle', type: 'highpass', f0: 2600, q: 1.4, dur: 0.14, gain: g * 0.32, attack: 0.001, pan });
    this.thump(t + 0.01, 92 * p, 38, 0.16, g * 0.3);
  }

  private synthWirelessDagger(t: number, g: number, p: number): void {
    const pan = randPan(0.35);
    this.tone(t, { type: 'triangle', f0: 2400 * p, f1: 900 * p, dur: 0.07, gain: g * 0.24, attack: 0.001, pan });
    this.noise(t, { buf: 'white', type: 'highpass', f0: 3600 * p, f1: 1800 * p, q: 2, dur: 0.065, gain: g * 0.24, attack: 0.004, pan });
    this.tone(t + 0.02, { type: 'square', f0: 3200 * p, dur: 0.03, gain: g * 0.05, attack: 0.001, pan, filter: { type: 'lowpass', f0: 5000, q: 0.7 } });
  }

  private synthBlackHole(t: number, g: number, p: number): void {
    this.tone(t, {
      type: 'sawtooth',
      f0: 130 * p,
      f1: 42 * p,
      dur: 0.42,
      gain: g * 0.3,
      attack: 0.05,
      filter: { type: 'lowpass', f0: 1000 * p, f1: 150, q: 4.5 },
      vibrato: { rate: 5, depth: 4 },
    });
    this.tone(t, { type: 'sine', f0: 92 * p, f1: 31 * p, dur: 0.42, gain: g * 0.32, attack: 0.05 });
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1400 * p, f1: 300, q: 2.8, dur: 0.34, gain: g * 0.2, attack: 0.08 });
    this.tone(t + 0.04, { type: 'sine', f0: 660 * p, f1: 440 * p, dur: 0.3, gain: g * 0.06, attack: 0.05, vibrato: { rate: 3.5, depth: 12 } });
  }

  private synthSpaceNoodle(t: number, g: number, p: number): void {
    const pan = randPan(0.2);
    this.tone(t, {
      type: 'sawtooth',
      f0: 520 * p,
      f1: 760 * p,
      glide: 0.11,
      dur: 0.26,
      gain: g * 0.26,
      attack: 0.015,
      filter: { type: 'bandpass', f0: 1450 * p, q: 2.6 },
      vibrato: { rate: 28, depth: 55 * p },
      pan,
    });
    this.tone(t + 0.01, { type: 'sine', f0: 1760 * p, f1: 2093 * p, dur: 0.18, gain: g * 0.08, attack: 0.01, pan });
  }

  private synthBloodMagic(t: number, g: number, p: number): void {
    // Heartbeat double thump + dark resonant swell
    this.thump(t, 125 * p, 48, 0.1, g * 0.46);
    this.thump(t + 0.085, 148 * p, 52, 0.13, g * 0.42);
    this.tone(t + 0.02, {
      type: 'sawtooth',
      f0: 260 * p,
      f1: 190 * p,
      dur: 0.2,
      gain: g * 0.16,
      attack: 0.02,
      filter: { type: 'lowpass', f0: 900, q: 3 },
    });
  }

  // ==========================================================================
  // BALLISTIC / KINETIC FAMILY — transient crack/boom, wooden/bone clack
  // ==========================================================================

  private synthRevolver(t: number, g: number, p: number): void {
    const pan = randPan(0.2);
    this.noise(t, { buf: 'white', type: 'highpass', f0: 2600, dur: 0.016, gain: g * 0.4, attack: 0.0005, pan });
    this.thump(t, 380 * p, 80, 0.07, g * 0.4);
    this.noise(t + 0.004, { buf: 'white', type: 'bandpass', f0: 1700 * p, f1: 900 * p, q: 1.1, dur: 0.08, gain: g * 0.3, attack: 0.001, pan });
    this.tone(t + 0.006, { type: 'sine', f0: 2450 * p, dur: 0.06, gain: g * 0.05, attack: 0.001, pan });
  }

  private synthShotgun(t: number, g: number, p: number): void {
    // Satisfying bark: big lowpassed blast + sub + pellet crackle + pump "chk-chk"
    this.noise(t, { buf: 'white', type: 'highpass', f0: 2000, dur: 0.02, gain: g * 0.42, attack: 0.0005 });
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 2400 * p, f1: 500, q: 0.8, dur: 0.18, gain: g * 0.58, attack: 0.001 });
    this.thump(t, 150 * p, 38, 0.22, g * 0.62);
    this.noise(t + 0.01, { buf: 'crackle', type: 'highpass', f0: 2600, q: 1.2, dur: 0.1, gain: g * 0.28 });
    this.noise(t + 0.17, { buf: 'white', type: 'bandpass', f0: 1800, q: 4, dur: 0.02, gain: g * 0.12, attack: 0.001 });
    this.noise(t + 0.22, { buf: 'white', type: 'bandpass', f0: 1300, q: 4, dur: 0.025, gain: g * 0.12, attack: 0.001 });
  }

  private synthSniper(t: number, g: number, p: number): void {
    // Piercing rail snap: ultra-bright transient + rail whine + deep boom tail
    this.noise(t, { buf: 'white', type: 'highpass', f0: 3200, dur: 0.012, gain: g * 0.5, attack: 0.0005 });
    this.tone(t, {
      type: 'sawtooth',
      f0: 3400 * p,
      f1: 900 * p,
      glide: 0.12,
      dur: 0.2,
      gain: g * 0.16,
      attack: 0.001,
      filter: { type: 'bandpass', f0: 2600, q: 2.2 },
    });
    this.thump(t, 140 * p, 32, 0.32, g * 0.6);
    this.noise(t + 0.006, { buf: 'pink', type: 'lowpass', f0: 1800, f1: 400, dur: 0.3, gain: g * 0.3, attack: 0.002 });
  }

  private synthBow(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    // Plucked string twang
    this.tone(t, {
      type: 'sawtooth',
      f0: 340 * p,
      f1: 300 * p,
      glide: 0.02,
      dur: 0.14,
      gain: g * 0.24,
      attack: 0.001,
      filter: { type: 'lowpass', f0: 2800, f1: 600, q: 2 },
      vibrato: { rate: 18, depth: 6 },
      pan,
    });
    this.noise(t + 0.012, { buf: 'white', type: 'bandpass', f0: 4200 * p, f1: 1500 * p, q: 2.5, dur: 0.085, gain: g * 0.24, attack: 0.004, pan });
  }

  private synthBone(t: number, g: number, p: number): void {
    const pan = randPan(0.3);
    this.tone(t, { type: 'triangle', f0: 1100 * p, f1: 820 * p, dur: 0.035, gain: g * 0.3, attack: 0.0008, pan });
    this.tone(t + 0.018, { type: 'triangle', f0: 760 * p, f1: 560 * p, dur: 0.04, gain: g * 0.24, attack: 0.0008, pan });
    this.noise(t, { buf: 'white', type: 'bandpass', f0: 2400 * p, q: 5, dur: 0.022, gain: g * 0.26, attack: 0.0008, pan });
    this.noise(t + 0.03, { buf: 'white', type: 'bandpass', f0: 1200 * p, f1: 3200 * p, q: 2, dur: 0.08, gain: g * 0.1, attack: 0.01, pan });
  }

  private synthChunkers(t: number, g: number, p: number): void {
    const pan = randPan(0.25);
    this.thump(t, 140 * p, 55, 0.16, g * 0.42);
    this.tone(t, { type: 'triangle', f0: 420 * p, f1: 300 * p, dur: 0.05, gain: g * 0.18, attack: 0.001, pan });
    this.noise(t, { buf: 'crackle', type: 'bandpass', f0: 520 * p, q: 1.4, dur: 0.18, gain: g * 0.32, attack: 0.002, pan });
  }

  private synthBananarang(t: number, g: number, p: number): void {
    const pan = randPan(0.3);
    this.wobbleNoise(t, 920 * p, 17 * p, 420 * p, 3.2, 0.22, g * 0.4, pan);
    this.tone(t, { type: 'triangle', f0: 1100 * p, f1: 900 * p, dur: 0.03, gain: g * 0.18, attack: 0.001, pan });
    this.tone(t, { type: 'triangle', f0: 460 * p, f1: 640 * p, dur: 0.15, gain: g * 0.12, attack: 0.01, pan });
  }

  private synthTornado(t: number, g: number, p: number): void {
    this.wobbleNoise(t, 620 * p, 9.5, 340 * p, 3.0, 0.32, g * 0.46, randPan(0.2));
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 300, f1: 900, dur: 0.3, gain: g * 0.16, attack: 0.08 });
  }

  private synthDice(t: number, g: number, p: number): void {
    const taps: Array<[number, number, number]> = [
      [0.0, 1480, 0.26],
      [0.034, 1840, 0.22],
      [0.064, 1320, 0.2],
      [0.096, 2060, 0.18],
      [0.128, 1620, 0.14],
    ];
    const pan = randPan(0.3);
    for (const [off, f, amp] of taps) {
      this.tone(t + off, { type: 'triangle', f0: f * p, f1: f * 0.72 * p, dur: 0.026, gain: g * amp, attack: 0.0008, pan });
      this.noise(t + off, { buf: 'white', type: 'bandpass', f0: f * 1.4 * p, q: 5, dur: 0.016, gain: g * amp * 0.6, attack: 0.0008, pan });
    }
  }

  // ==========================================================================
  // AURA / SHIELD FAMILY
  // ==========================================================================

  /** Aura: subtle warm pulse — deliberately soft because it procs constantly. */
  private synthAura(t: number, g: number, p: number): void {
    this.tone(t, {
      type: 'triangle',
      f0: 110 * p,
      dur: 0.26,
      gain: g * 0.26,
      attack: 0.04,
      filter: { type: 'lowpass', f0: 260, f1: 520, q: 1.6 },
    });
    this.tone(t, { type: 'sine', f0: 220.5 * p, dur: 0.24, gain: g * 0.12, attack: 0.05 });
  }

  /** Aegis: resonant shield-block clang. */
  private synthAegis(t: number, g: number, p: number): void {
    this.metal(t, 520 * p, [1, 1.58, 2.33, 3.41], 0.3, g * 0.24, 0);
    this.thump(t, 165 * p, 58, 0.14, g * 0.38);
    this.noise(t, { buf: 'white', type: 'highpass', f0: 3600, q: 2, dur: 0.035, gain: g * 0.22, attack: 0.001 });
  }

  // ==========================================================================
  // WEAPON STEAL & RETURN (Final Boss pylons)
  // ==========================================================================

  private synthWeaponStolen(t: number, g: number): void {
    const filter: FilterOpts = { type: 'lowpass', f0: 3400, f1: 220, q: 3.2 };
    this.tone(t, { type: 'sawtooth', f0: 780, f1: 110, dur: 0.52, gain: g * 0.24, attack: 0.015, filter });
    this.tone(t, { type: 'square', f0: 554.37, f1: 73.42, dur: 0.52, gain: g * 0.12, attack: 0.015, filter });
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 2200, f1: 320, q: 2, dur: 0.42, gain: g * 0.24, attack: 0.02 });
    this.thump(t + 0.04, 150, 38, 0.44, g * 0.42);
  }

  private synthWeaponReclaimed(t: number, g: number): void {
    this.arp(t, [440, 554.37, 659.25, 880, 1108.73, 1318.51], 0.045, 0.3, g * 0.22, 'triangle', 0, 1, true);
    this.tone(t, { type: 'sine', f0: 220, f1: 440, dur: 0.24, gain: g * 0.24, attack: 0.01 });
    this.noise(t + 0.2, { buf: 'white', type: 'highpass', f0: 5000, f1: 9000, dur: 0.3, gain: g * 0.08, attack: 0.05 });
  }

  // ==========================================================================
  // MOVEMENT
  // ==========================================================================

  private synthJump(t: number, g: number, p: number, bhopStreak: number, isAirJump: boolean): void {
    const boost = bhopStreak > 0 ? Math.pow(1.06, Math.min(10, bhopStreak)) : 1;
    if (isAirJump) {
      // Double-jump: airy whoosh-up + higher chirp + sparkle
      this.noise(t, { buf: 'white', type: 'bandpass', f0: 900, f1: 3400, q: 1.6, dur: 0.12, gain: g * 0.22, attack: 0.01 });
      this.tone(t, { type: 'triangle', f0: 330 * p, f1: 760 * p, dur: 0.1, gain: g * 0.3, attack: 0.003 });
      this.tone(t + 0.03, { type: 'sine', f0: 1567.98 * p, dur: 0.08, gain: g * 0.08, attack: 0.002 });
      return;
    }
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1200 * boost, q: 1.5, dur: 0.05, gain: g * 0.2, attack: 0.001 });
    this.tone(t, { type: 'triangle', f0: 210 * p * boost, f1: 470 * p * boost, dur: 0.09, gain: g * 0.32, attack: 0.002 });
    if (bhopStreak > 0) {
      this.tone(t + 0.018, { type: 'sine', f0: 940 * p * boost, f1: 1320 * p * boost, dur: 0.08, gain: g * 0.12, attack: 0.002 });
    }
  }

  private synthLand(t: number, g: number, p: number, intensity: number): void {
    const k = Math.max(0.3, Math.min(1.3, intensity));
    this.thump(t, 115 * p, 44, 0.1, g * 0.4 * k);
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 560, q: 1.1, dur: 0.07, gain: g * 0.26 * k, attack: 0.001 });
  }

  private synthFallDamage(t: number, g: number, p: number): void {
    this.thump(t, 150 * p, 36, 0.22, g * 0.6);
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 950, q: 1, dur: 0.15, gain: g * 0.4 });
    this.tone(t + 0.01, {
      type: 'sawtooth',
      f0: 190 * p,
      f1: 75,
      dur: 0.16,
      gain: g * 0.18,
      attack: 0.004,
      filter: { type: 'lowpass', f0: 900, q: 1 },
    });
  }

  private synthSlideStart(t: number, g: number, p: number): void {
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 1800 * p, f1: 520 * p, q: 1.4, dur: 0.16, gain: g * 0.36, attack: 0.008 });
    this.noise(t, { buf: 'crackle', type: 'bandpass', f0: 2400, q: 1.2, dur: 0.1, gain: g * 0.14 });
  }

  private synthSlideEnd(t: number, g: number, p: number): void {
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 640 * p, q: 1.4, dur: 0.08, gain: g * 0.24 });
  }

  /** Wall-climb kick: scuff + thump + upward chirp. */
  private synthWallClimb(t: number, g: number, p: number): void {
    this.thump(t, 165 * p, 80, 0.08, g * 0.32);
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 900 * p, q: 1.8, dur: 0.06, gain: g * 0.26, attack: 0.001 });
    this.tone(t + 0.01, { type: 'triangle', f0: 260 * p, f1: 520 * p, dur: 0.08, gain: g * 0.2, attack: 0.003 });
  }

  private synthRailAttach(t: number, g: number, p: number): void {
    this.metal(t, 820 * p, [1, 1.47, 2.31], 0.12, g * 0.22, 0);
    this.thump(t, 140 * p, 70, 0.07, g * 0.26);
    this.noise(t, { buf: 'crackle', type: 'highpass', f0: 2400, q: 1.5, dur: 0.07, gain: g * 0.3 });
  }

  /** Jump-off "pop": bright upward blip + spark flick. */
  private synthRailDetach(t: number, g: number, p: number): void {
    this.tone(t, { type: 'sine', f0: 620 * p, f1: 1240 * p, dur: 0.07, gain: g * 0.28, attack: 0.001 });
    this.tone(t + 0.005, { type: 'triangle', f0: 1240 * p, f1: 1860 * p, dur: 0.05, gain: g * 0.1, attack: 0.001 });
    this.noise(t, { buf: 'crackle', type: 'highpass', f0: 3000, q: 1.4, dur: 0.05, gain: g * 0.2 });
  }

  /** Jump-pad: spring "boing" + rising whoosh. */
  private synthJumpPad(t: number, g: number, p: number): void {
    this.tone(t, {
      type: 'triangle',
      f0: 140 * p,
      f1: 620 * p,
      glide: 0.18,
      dur: 0.28,
      gain: g * 0.34,
      attack: 0.004,
      vibrato: { rate: 24, depth: 30 },
    });
    this.thump(t, 120 * p, 60, 0.08, g * 0.3);
    this.noise(t + 0.02, { buf: 'white', type: 'bandpass', f0: 400, f1: 4200, q: 1.4, dur: 0.28, gain: g * 0.24, attack: 0.04 });
  }

  private synthUnstuck(t: number, g: number): void {
    this.tone(t, { type: 'sine', f0: 330, f1: 880, dur: 0.12, gain: g * 0.26, attack: 0.005 });
    this.tone(t + 0.06, { type: 'triangle', f0: 660, f1: 1320, dur: 0.12, gain: g * 0.2, attack: 0.005 });
  }

  // ==========================================================================
  // PICKUPS & PROGRESSION
  // ==========================================================================

  /** XP: one rung up the major-pentatonic chime ladder per rapid pickup. */
  private synthXp(t: number, g: number, p: number, streak: number, intensity: number): void {
    const idx = Math.max(0, Math.min(XP_PENTATONIC_HZ.length - 1, Math.floor(streak)));
    const f = XP_PENTATONIC_HZ[idx] * p;
    // Tilt keeps the top of the ladder sparkly but never shrill
    const tilt = 1 - idx * 0.024;
    const pan = randPan(0.15);
    this.tone(t, { type: 'sine', f0: f, dur: 0.17, gain: g * 0.32 * tilt, attack: 0.002, pan });
    this.tone(t, { type: 'sine', f0: f * 2, dur: 0.08, gain: g * 0.09 * tilt, attack: 0.002, pan });
    this.tone(t, { type: 'triangle', f0: f * 0.5, dur: 0.06, gain: g * 0.1, attack: 0.002, pan });
    if (intensity > 1.05) {
      this.tone(t + 0.035, { type: 'sine', f0: f * 1.5, dur: 0.12, gain: g * 0.12 * tilt, attack: 0.003, pan });
    }
  }

  private synthGold(t: number, g: number, p: number): void {
    this.tone(t, { type: 'triangle', f0: 987.77 * p, dur: 0.06, gain: g * 0.22, attack: 0.002 });
    this.tone(t + 0.052, { type: 'sine', f0: 1318.51 * p, dur: 0.16, gain: g * 0.28, attack: 0.002 });
    this.tone(t + 0.054, { type: 'sine', f0: 2637.02 * p, dur: 0.08, gain: g * 0.06, attack: 0.002 });
  }

  private synthSilver(t: number, g: number, p: number): void {
    this.tone(t, { type: 'triangle', f0: 1174.66 * p, dur: 0.075, gain: g * 0.24, attack: 0.002 });
    this.tone(t + 0.055, { type: 'sine', f0: 1760.0 * p, dur: 0.2, gain: g * 0.28, attack: 0.002 });
    this.tone(t + 0.058, { type: 'sine', f0: 3520.0 * p, dur: 0.1, gain: g * 0.05, attack: 0.002 });
  }

  private synthHeal(t: number, g: number, p: number): void {
    this.arp(t, [523.25, 659.25, 783.99, 1046.5], 0.048, 0.2, g * 0.22, 'sine', 0, p, false);
  }

  private synthPowerup(t: number, g: number, p: number): void {
    this.arp(t, [440, 554.37, 659.25, 880, 1108.73], 0.042, 0.18, g * 0.2, 'triangle', 0, p, true);
    this.noise(t, { buf: 'white', type: 'bandpass', f0: 1200, f1: 6000, q: 1.2, dur: 0.22, gain: g * 0.1, attack: 0.05 });
  }

  /** Level-up fanfare: rising D-major arpeggio -> shimmering chord + sub swell. */
  private synthLevelUp(t: number, g: number): void {
    this.arp(t, [293.66, 369.99, 440.0, 587.33, 739.99, 880.0], 0.05, 0.16, g * 0.18, 'triangle', 0, 1, true);
    const chordT = t + 0.3;
    for (const f of [587.33, 739.99, 880.0, 1174.66]) {
      this.tone(chordT, { type: 'triangle', f0: f, dur: 0.6, gain: g * 0.12, attack: 0.012, vibrato: { rate: 5.5, depth: f * 0.004 } });
    }
    this.tone(chordT, { type: 'sine', f0: 146.83, dur: 0.5, gain: g * 0.24, attack: 0.02 });
    this.noise(chordT - 0.05, { buf: 'white', type: 'highpass', f0: 4000, f1: 10000, dur: 0.5, gain: g * 0.08, attack: 0.08 });
  }

  // ==========================================================================
  // WORLD, ENCOUNTERS & BOSS STINGERS
  // ==========================================================================

  private synthShrineCharge(t: number, g: number, p: number, step: number): void {
    const prog = Math.max(0, Math.min(1, step / 10));
    const f = (523.25 * Math.pow(2, prog)) * p;
    this.tone(t, { type: 'sine', f0: f, dur: 0.14, gain: g * 0.2, attack: 0.004 });
    this.tone(t, { type: 'sine', f0: f * 1.5, dur: 0.1, gain: g * 0.08, attack: 0.004 });
  }

  /** Shrine completion chord burst (normal / golden / crypt-escape plate variants). */
  private synthShrineComplete(t: number, g: number, p: number, variant: string | undefined, intensity: number): void {
    if (variant === 'crypt_altar') {
      // Crypt escape plate: stone grind + gothic bell + minor triad
      this.noise(t, { buf: 'pink', type: 'lowpass', f0: 420, f1: 160, q: 1.4, dur: 0.45, gain: g * 0.34, attack: 0.03 });
      this.metal(t + 0.05, 146.83 * p, [1, 2.0, 2.4, 3.0, 4.2], 0.9, g * 0.18, 0);
      for (const f of [293.66, 349.23, 440.0]) {
        this.tone(t + 0.12, { type: 'triangle', f0: f * p, dur: 0.6, gain: g * 0.08, attack: 0.04 });
      }
      return;
    }
    const golden = variant === 'golden' || intensity > 1.1;
    this.arp(t, [349.23, 440.0, 523.25, 698.46, 880.0, 1046.5], 0.045, 0.24, g * 0.18, 'triangle', 0, p, true);
    const chordT = t + 0.27;
    for (const f of [698.46, 880.0, 1046.5]) {
      this.tone(chordT, { type: 'triangle', f0: f * p, dur: 0.5, gain: g * 0.1, attack: 0.01 });
    }
    this.noise(t, { buf: 'white', type: 'highpass', f0: 3000, f1: 9000, dur: 0.4, gain: g * 0.07, attack: 0.08 });
    if (golden) {
      this.arp(chordT + 0.03, [2093.0, 2637.02, 3135.96, 4186.01], 0.05, 0.22, g * 0.08, 'sine', 0.2, p, false);
      this.tone(t, { type: 'sine', f0: 87.31, f1: 174.61, dur: 0.6, gain: g * 0.22, attack: 0.1 });
    }
  }

  /** Chest open: wooden creak + latch + reveal shimmer + fanfare. */
  private synthChestOpen(t: number, g: number, intensity: number): void {
    this.tone(t, {
      type: 'sawtooth',
      f0: 90,
      f1: 150,
      dur: 0.2,
      gain: g * 0.12,
      attack: 0.03,
      filter: { type: 'bandpass', f0: 700, q: 4 },
      vibrato: { rate: 34, depth: 10 },
    });
    this.noise(t + 0.18, { buf: 'white', type: 'bandpass', f0: 2200, q: 3, dur: 0.025, gain: g * 0.24, attack: 0.001 });
    const r = t + 0.2;
    this.noise(r, { buf: 'white', type: 'highpass', f0: 2500, f1: 9000, dur: 0.45, gain: g * 0.1, attack: 0.1 });
    this.arp(r, [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98], 0.05, 0.22, g * 0.14, 'triangle', 0, 1, true);
    this.tone(r, { type: 'sine', f0: 130.81, dur: 0.45, gain: g * 0.2, attack: 0.02 });
    if (intensity > 1.1) {
      this.arp(r + 0.32, [2093.0, 2637.02, 3135.96], 0.04, 0.2, g * 0.07, 'sine', 0.2, 1, false);
    }
  }

  private synthPotBreak(t: number, g: number, p: number): void {
    const pan = randPan(0.3);
    this.noise(t, { buf: 'white', type: 'bandpass', f0: 2500 * p, q: 1.3, dur: 0.095, gain: g * 0.34, attack: 0.001, pan });
    this.tone(t, { type: 'triangle', f0: 940 * p, f1: 420 * p, dur: 0.06, gain: g * 0.22, attack: 0.001, pan });
    this.tone(t + 0.024, { type: 'triangle', f0: 1320 * p, f1: 780 * p, dur: 0.055, gain: g * 0.16, attack: 0.001, pan });
  }

  /** Boss pylon shatter: crystalline burst + ascending (pitchScale-driven) chord. */
  private synthPylonCharged(t: number, g: number, p: number): void {
    this.crystalShatter(t, g, p, 0);
    this.thump(t, 120, 40, 0.24, g * 0.4);
    const chord = [440, 554.37, 659.25, 987.77, 1318.51];
    for (let i = 0; i < chord.length; i++) {
      this.tone(t + 0.04 + i * 0.045, { type: 'sine', f0: chord[i] * p, dur: 0.44, gain: g * 0.16, attack: 0.005 });
      this.tone(t + 0.048 + i * 0.045, { type: 'triangle', f0: chord[i] * 2 * p, dur: 0.28, gain: g * 0.06, attack: 0.004 });
    }
  }

  /** ShadyGuy purchase: coin clinks + cash-register "ka-ching" + drawer slide. */
  private synthShadyBuy(t: number, g: number, p: number): void {
    this.tone(t, { type: 'triangle', f0: 1174.66 * p, dur: 0.05, gain: g * 0.2, attack: 0.001 });
    this.tone(t + 0.045, { type: 'triangle', f0: 1567.98 * p, dur: 0.08, gain: g * 0.22, attack: 0.001 });
    this.noise(t + 0.08, { buf: 'white', type: 'bandpass', f0: 1800, f1: 900, q: 2, dur: 0.08, gain: g * 0.14, attack: 0.01 });
    this.metal(t + 0.13, 2349.32 * p, [1, 1.5, 2.0], 0.36, g * 0.14, 0);
  }

  private synthMicrowaveClone(t: number, g: number, intensity: number): void {
    this.tone(t, { type: 'sawtooth', f0: 120, f1: 124, dur: 0.26, gain: g * 0.16, attack: 0.02, filter: { type: 'lowpass', f0: 800, q: 1 } });
    this.tone(t, { type: 'triangle', f0: 240, f1: 244, dur: 0.26, gain: g * 0.14, attack: 0.02 });
    const ding = t + 0.24;
    this.tone(ding, { type: 'sine', f0: 2093.0, dur: 0.44, gain: g * 0.3, attack: 0.002 });
    this.tone(ding, { type: 'triangle', f0: 4186.0, f1: 4180.0, dur: 0.26, gain: g * 0.12, attack: 0.002 });
    this.tone(ding + 0.004, { type: 'sine', f0: 3135.96, f1: 3130.0, dur: 0.32, gain: g * 0.1, attack: 0.002 });
    const boom = g * (intensity > 1.05 ? 0.5 : 0.3);
    this.thump(ding + 0.14, 135, 34, 0.3, boom);
    this.noise(ding + 0.14, { buf: 'pink', type: 'lowpass', f0: 950, q: 1, dur: 0.24, gain: boom * 0.7 });
  }

  private synthMoaiBlessing(t: number, g: number): void {
    const partials: Array<[number, number, number, OscillatorType]> = [
      [98.0, 0.44, 0.78, 'sine'],
      [146.83, 0.3, 0.68, 'triangle'],
      [233.08, 0.2, 0.56, 'sine'],
      [349.23, 0.13, 0.44, 'triangle'],
    ];
    for (const [f, amp, dur, type] of partials) {
      this.tone(t, { type, f0: f * 1.04, f1: f * 0.985, dur, gain: g * amp, attack: 0.008 });
    }
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 620, q: 1.2, dur: 0.14, gain: g * 0.3 });
    this.tone(t + 0.12, { type: 'sine', f0: 587.33, dur: 0.52, gain: g * 0.12, attack: 0.04 });
  }

  /** Darkness lamp lit: warm flame "whoomp" + amber bell triad. */
  private synthLampLit(t: number, g: number, p: number): void {
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 500, f1: 1950, q: 1.4, dur: 0.16, gain: g * 0.32, attack: 0.02 });
    this.thump(t, 110, 55, 0.12, g * 0.26);
    this.arp(t + 0.04, [523.25, 659.25, 783.99, 1046.5], 0.042, 0.38, g * 0.18, 'triangle', 0, p, true);
  }

  private synthPortalActivated(t: number, g: number): void {
    const filter: FilterOpts = { type: 'bandpass', f0: 340, f1: 2900, q: 3.2 };
    this.tone(t, { type: 'sawtooth', f0: 140, f1: 760, glide: 0.58, dur: 0.74, gain: g * 0.26, attack: 0.14, filter, vibrato: { rate: 11, depth: 12 } });
    this.tone(t, { type: 'triangle', f0: 210, f1: 1140, glide: 0.58, dur: 0.74, gain: g * 0.2, attack: 0.14, filter });
    this.tone(t + 0.14, { type: 'sine', f0: 587.33, f1: 1174.66, dur: 0.56, gain: g * 0.2, attack: 0.04 });
    this.tone(t, { type: 'sine', f0: 110, f1: 44, dur: 0.5, gain: g * 0.32, attack: 0.04 });
  }

  private synthEliteSpawn(t: number, g: number, p: number): void {
    const filter: FilterOpts = { type: 'lowpass', f0: 1400, f1: 500, q: 1.2 };
    this.tone(t, { type: 'sawtooth', f0: 146.83 * p, f1: 110 * p, dur: 0.34, gain: g * 0.22, attack: 0.02, filter });
    this.tone(t + 0.04, { type: 'triangle', f0: 220 * p, f1: 164.81 * p, dur: 0.32, gain: g * 0.2, attack: 0.02 });
    this.thump(t, 90, 40, 0.2, g * 0.3);
  }

  /** Boss spawn: ominous brass swell + war-drum triplet + sub drone. */
  private synthBossSpawn(t: number, g: number): void {
    const brass = [73.42, 110.0, 146.83, 155.56];
    const filter: FilterOpts = { type: 'lowpass', f0: 180, f1: 1250, q: 2.2 };
    for (let i = 0; i < brass.length; i++) {
      this.tone(t, {
        type: 'sawtooth',
        f0: brass[i] * (i === 3 ? 1.003 : 0.997),
        f1: brass[i],
        glide: 0.35,
        dur: 1.38,
        gain: g * 0.12,
        attack: 0.24,
        drive: true,
        filter,
      });
    }
    for (let i = 0; i < 3; i++) {
      this.thump(t + i * 0.18, 110 - i * 12, 40, 0.24, g * (0.42 + i * 0.06));
      this.noise(t + i * 0.18, { buf: 'pink', type: 'lowpass', f0: 700, q: 1, dur: 0.1, gain: g * 0.18 });
    }
    this.tone(t, { type: 'sine', f0: 55, f1: 36.71, dur: 1.3, gain: g * 0.42, attack: 0.08 });
    this.noise(t, { buf: 'pink', type: 'bandpass', f0: 420, q: 1.2, dur: 0.9, gain: g * 0.2, attack: 0.2 });
  }

  private synthBossDefeated(t: number, g: number): void {
    this.thump(t, 160, 34, 0.45, g * 0.56);
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 900, q: 1, dur: 0.38, gain: g * 0.38 });
    this.arp(t + 0.16, [293.66, 369.99, 440.0, 587.33, 880.0], 0.08, 0.5, g * 0.2, 'triangle', 0, 1, true);
    this.noise(t + 0.4, { buf: 'white', type: 'highpass', f0: 4000, f1: 9000, dur: 0.6, gain: g * 0.08, attack: 0.1 });
  }

  private synthFinalSwarm(t: number, g: number): void {
    const filter: FilterOpts = { type: 'lowpass', f0: 240, f1: 1600, q: 2.4 };
    for (const f of [73.42, 103.83, 146.83, 207.65]) {
      this.tone(t, { type: 'sawtooth', f0: f, f1: f * 1.06, dur: 1.3, gain: g * 0.12, attack: 0.14, filter, drive: true });
    }
    for (let i = 0; i < 4; i++) {
      this.thump(t + i * 0.14, 120, 42, 0.18, g * 0.36);
    }
    this.tone(t, { type: 'sine', f0: 65, f1: 36.71, dur: 1.2, gain: g * 0.4, attack: 0.04 });
  }

  // ==========================================================================
  // UI
  // ==========================================================================

  private synthUiMove(t: number, g: number, p: number): void {
    this.tone(t, { type: 'triangle', f0: 540 * p, f1: 680 * p, dur: 0.045, gain: g * 0.3, attack: 0.002 });
  }

  private synthUiConfirm(t: number, g: number): void {
    this.tone(t, { type: 'triangle', f0: 587.33, dur: 0.055, gain: g * 0.24, attack: 0.002 });
    this.tone(t + 0.045, { type: 'sine', f0: 880.0, dur: 0.11, gain: g * 0.28, attack: 0.002 });
  }

  private synthUiCancel(t: number, g: number): void {
    this.tone(t, { type: 'triangle', f0: 440, f1: 293.66, dur: 0.095, gain: g * 0.26, attack: 0.003 });
  }

  private synthUiReroll(t: number, g: number, p: number): void {
    this.arp(t, [440, 587.33, 523.25, 783.99], 0.042, 0.075, g * 0.24, 'triangle', 0, p, false);
  }

  private synthUiBanish(t: number, g: number, p: number): void {
    this.tone(t, { type: 'sawtooth', f0: 420 * p, f1: 140 * p, dur: 0.18, gain: g * 0.22, attack: 0.004, filter: { type: 'lowpass', f0: 1600, q: 1 } });
    this.noise(t, { buf: 'pink', type: 'lowpass', f0: 900, q: 1.2, dur: 0.14, gain: g * 0.22 });
  }

  // ==========================================================================
  // SHARED RECIPE LAYERS
  // ==========================================================================

  /** Bandpassed white-noise sweep (slash / swing whoosh). */
  private whoosh(t: number, hiHz: number, loHz: number, q: number, dur: number, gain: number, pan: number): void {
    this.noise(t, { buf: 'white', type: 'bandpass', f0: hiHz, f1: loHz, q, dur, gain, attack: Math.min(0.02, dur * 0.2), pan });
  }

  /** Inharmonic struck-metal partials (blade ring, clang, bell). */
  private metal(t: number, base: number, ratios: readonly number[], dur: number, gain: number, pan: number): void {
    for (let i = 0; i < ratios.length; i++) {
      const f = base * ratios[i];
      if (f > 16000) continue;
      this.tone(t, {
        type: 'sine',
        f0: f * 1.004,
        f1: f,
        glide: 0.03,
        dur: dur * (1 - i * 0.14),
        gain: gain / (1 + i * 0.9),
        attack: 0.001,
        pan,
      });
    }
  }

  /** Sine pitch-drop through soft saturation: punchy sub / body thump. */
  private thump(t: number, f0: number, f1: number, dur: number, gain: number): void {
    this.tone(t, { type: 'sine', f0, f1, glide: dur * 0.6, dur, gain, attack: 0.002, drive: true });
  }

  /** Crystalline shatter: random high sine cluster + crackle spray. */
  private crystalShatter(t: number, g: number, p: number, pan: number): void {
    const base = [2637, 3136, 3520, 4186];
    for (let i = 0; i < base.length; i++) {
      const f = base[i] * p * (0.97 + Math.random() * 0.06);
      this.tone(t + i * 0.012, { type: 'sine', f0: f, dur: 0.12 + i * 0.03, gain: g * (0.16 - i * 0.025), attack: 0.001, pan });
    }
    this.noise(t, { buf: 'crackle', type: 'highpass', f0: 4200, q: 1.8, dur: 0.1, gain: g * 0.32, attack: 0.001, pan });
  }

  /** Arpeggio of tones (optionally with a quiet octave sparkle layer). */
  private arp(
    t: number,
    freqs: readonly number[],
    step: number,
    dur: number,
    gain: number,
    type: OscillatorType,
    pan: number,
    pitch: number,
    octaveSparkle: boolean,
  ): void {
    for (let i = 0; i < freqs.length; i++) {
      const start = t + i * step;
      const f = freqs[i] * pitch;
      this.tone(start, { type, f0: f, dur, gain, attack: 0.004, pan });
      if (octaveSparkle && f * 2 < 12000) {
        this.tone(start + 0.006, { type: 'sine', f0: f * 2, dur: dur * 0.7, gain: gain * 0.35, attack: 0.004, pan });
      }
    }
  }

  /** Noise through an LFO-swept bandpass (boomerang whir / tornado vortex). */
  private wobbleNoise(
    t: number,
    centerHz: number,
    lfoHz: number,
    lfoDepthHz: number,
    q: number,
    dur: number,
    gain: number,
    pan: number,
  ): void {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffers.pink;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(clampFreq(centerHz), t);
    const lfo = this.ctx.createOscillator();
    const lfoGain = this.ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(Math.max(0.1, lfoHz), t);
    lfoGain.gain.setValueAtTime(lfoDepthHz, t);
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(Math.max(0.0002, gain), t + Math.min(0.04, dur * 0.2));
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const group = this.chain([src, filter, env], pan);
    group.nodes.push(lfo, lfoGain);
    this.track(group, src);
    this.track(group, lfo);
    src.start(t, Math.random() * Math.max(0, this.noiseBuffers.pink.duration - dur - 0.05));
    src.stop(t + dur + 0.02);
    lfo.start(t);
    lfo.stop(t + dur + 0.02);
  }

  // ==========================================================================
  // TRACKED LOW-LEVEL PRIMITIVES
  // ==========================================================================

  /** Single oscillator voice with ADSR-style envelope, optional filter/drive/vibrato/pan. */
  private tone(t: number, o: ToneOpts): void {
    const ctx = this.ctx;
    const dur = Math.max(0.012, o.dur);
    const peak = Math.max(0.0002, Number.isFinite(o.gain) ? o.gain : 0);
    const f0 = clampFreq(o.f0);
    const f1 = clampFreq(o.f1 ?? o.f0);

    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(f0, t);
    if (Math.abs(f1 - f0) > 0.5) {
      osc.frequency.exponentialRampToValueAtTime(f1, t + Math.min(dur, Math.max(0.005, o.glide ?? dur)));
    }
    if (o.detune) osc.detune.setValueAtTime(o.detune, t);

    const chainNodes: AudioNode[] = [osc];
    if (o.filter) {
      const filter = ctx.createBiquadFilter();
      filter.type = o.filter.type;
      filter.Q.value = o.filter.q ?? 1;
      filter.frequency.setValueAtTime(clampFreq(o.filter.f0), t);
      if (o.filter.f1 !== undefined && Math.abs(o.filter.f1 - o.filter.f0) > 0.5) {
        filter.frequency.exponentialRampToValueAtTime(clampFreq(o.filter.f1), t + dur);
      }
      chainNodes.push(filter);
    }
    if (o.drive) {
      chainNodes.push(this.createShaper());
    }
    const env = ctx.createGain();
    const atk = Math.min(Math.max(0.0005, o.attack ?? 0.003), dur * 0.5);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + atk);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    chainNodes.push(env);

    const group = this.chain(chainNodes, o.pan ?? 0);
    this.track(group, osc);
    osc.start(t);
    osc.stop(t + dur + 0.02);

    if (o.vibrato && o.vibrato.depth > 0) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(Math.max(0.1, o.vibrato.rate), t);
      depth.gain.setValueAtTime(o.vibrato.depth, t);
      lfo.connect(depth);
      depth.connect(osc.frequency);
      group.nodes.push(lfo, depth);
      this.track(group, lfo);
      lfo.start(t);
      lfo.stop(t + dur + 0.02);
    }
  }

  /** Filtered (optionally swept) noise burst from a pre-allocated buffer. */
  private noise(t: number, o: NoiseOpts): void {
    const ctx = this.ctx;
    const buffer = this.noiseBuffers[o.buf];
    const dur = Math.max(0.008, Math.min(buffer.duration - 0.05, o.dur));
    const peak = Math.max(0.0002, Number.isFinite(o.gain) ? o.gain : 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = o.type;
    filter.Q.value = o.q ?? 1;
    filter.frequency.setValueAtTime(Math.max(40, Math.min(16000, o.f0)), t);
    if (o.f1 !== undefined && Math.abs(o.f1 - o.f0) > 0.5) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, Math.min(16000, o.f1)), t + dur);
    }
    const env = ctx.createGain();
    const atk = Math.min(Math.max(0.0005, o.attack ?? 0.004), dur * 0.4);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(peak, t + atk);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    const group = this.chain([src, filter, env], o.pan ?? 0);
    this.track(group, src);
    const maxOffset = Math.max(0, buffer.duration - dur - 0.04);
    src.start(t, maxOffset > 0 ? Math.random() * maxOffset : 0, dur + 0.02);
  }

  /** Serially connect `nodes`, add an optional stereo panner, and route to the SFX bus. */
  private chain(nodes: AudioNode[], pan: number): VoiceGroup {
    for (let i = 0; i < nodes.length - 1; i++) {
      nodes[i].connect(nodes[i + 1]);
    }
    let tail = nodes[nodes.length - 1];
    if (this.hasPanner && Math.abs(pan) > 0.01) {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      tail.connect(panner);
      nodes.push(panner);
      tail = panner;
    }
    tail.connect(this.output);
    return { pending: 0, nodes };
  }

  /** Register a scheduled source so its voice chain disconnects when every source ends. */
  private track(group: VoiceGroup, src: AudioScheduledSourceNode): void {
    group.pending++;
    this.liveSources++;
    let ended = false;
    src.onended = () => {
      if (ended) return;
      ended = true;
      this.liveSources = Math.max(0, this.liveSources - 1);
      group.pending--;
      if (group.pending <= 0) {
        this.disconnectAll(group.nodes);
      }
    };
  }

  private disconnectAll(nodes: readonly AudioNode[]): void {
    for (const n of nodes) {
      try {
        n.disconnect();
      } catch {
        // Already disconnected
      }
    }
  }

  private createShaper(): WaveShaperNode {
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.softClipCurve;
    shaper.oversample = '2x';
    return shaper;
  }

  // ==========================================================================
  // BUFFER GENERATORS
  // ==========================================================================

  private createWhiteNoiseBuffer(durationSec: number): AudioBuffer {
    const sampleRate = this.ctx.sampleRate || 44100;
    const length = Math.max(1024, Math.floor(sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private createPinkNoiseBuffer(durationSec: number): AudioBuffer {
    const sampleRate = this.ctx.sampleRate || 44100;
    const length = Math.max(1024, Math.floor(sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }
    return buffer;
  }

  private createCrackleNoiseBuffer(durationSec: number): AudioBuffer {
    const sampleRate = this.ctx.sampleRate || 44100;
    const length = Math.max(1024, Math.floor(sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      const hiss = (Math.random() * 2 - 1) * 0.28;
      const spark = Math.random() > 0.988 ? (Math.random() * 2 - 1) * 0.95 : 0;
      data[i] = Math.max(-1, Math.min(1, hiss + spark));
    }
    return buffer;
  }

  private createSoftClipCurve(samples: number, drive: number): Float32Array<ArrayBuffer> {
    const curve = new Float32Array(new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT));
    const norm = Math.tanh(drive);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * drive) / norm;
    }
    return curve;
  }
}
