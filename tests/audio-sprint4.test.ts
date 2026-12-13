/**
 * Sprint 4 — Audio & "BONK!" Juice Pass coverage
 *
 * - 19-track OST + every SFX manifest key resolves & synthesizes cleanly
 * - AudioSpamFilter micro-cooldowns + per-cue / per-category / global polyphony under burst stress
 * - Continuous loops (slide / grind / desert wind / charge hum) start, modulate, and stop with
 *   zero leaked sources or connections on pause / death / dispose
 * - Master / Music / SFX / mute controls clamp to [0, 1]
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SimEvent, Vec3 } from '../src/contracts/index';
import { AudioEngine } from '../src/audio/AudioEngine';
import { ProceduralSynth, SYNTH_MAX_LIVE_SOURCES, XP_PENTATONIC_HZ } from '../src/audio/ProceduralSynth';
import {
  ALL_WEAPON_IDS,
  AudioSpamFilter,
  BOOMBOX_TRACK_LIST,
  MUSIC_TRACK_MANIFEST,
  SFX_CATEGORY_POLYPHONY_CAPS,
  SFX_MANIFEST,
  mapSimEventToSfxRequests,
  resolveWeaponAudioFamily,
  resolveWeaponFireCue,
  type SfxCueId,
} from '../src/audio/soundManifest';
import { MusicSequencer, PROCEDURAL_TRACKS, getTrackMixProfile } from '../src/audio/tracks';
import {
  FakeAudioContext,
  FakeGainNode,
  asAudioContext,
  installFakeAudioContext,
} from './helpers/fakeWebAudio';

const ORIGIN: Vec3 = { x: 0, y: 0, z: 0 };
const ALL_CUES = Object.keys(SFX_MANIFEST) as SfxCueId[];

function makeSynth(): { ctx: FakeAudioContext; out: FakeGainNode; synth: ProceduralSynth } {
  const ctx = new FakeAudioContext();
  ctx.state = 'running';
  const out = ctx.createGain();
  const synth = new ProceduralSynth(asAudioContext(ctx), out as unknown as AudioNode);
  return { ctx, out, synth };
}

async function makeUnlockedEngine(): Promise<{ engine: AudioEngine; ctx: FakeAudioContext }> {
  const engine = new AudioEngine();
  engine.init();
  engine.unlock();
  await Promise.resolve();
  await Promise.resolve();
  const ctx = FakeAudioContext.instances[FakeAudioContext.instances.length - 1]!;
  expect(ctx).toBeDefined();
  expect(engine.isUnlocked()).toBe(true);
  return { engine, ctx };
}

function damageEvent(i: number, flags: Partial<{ crit: number; mega: boolean; bonk: boolean; exec: boolean }> = {}): SimEvent {
  return {
    type: 'damage_dealt',
    tick: i,
    targetId: i,
    pos: ORIGIN,
    amount: 10,
    element: 'Physical',
    critTier: flags.crit ?? 0,
    isMegacrit: flags.mega ?? false,
    isBonker: flags.bonk ?? false,
    isExecute: flags.exec ?? false,
  };
}

function phaseEvent(from: string, to: string): SimEvent {
  return { type: 'phase_changed', tick: 1, from, to } as SimEvent;
}

// ============================================================================
// 1. MANIFEST / TRACK PARITY
// ============================================================================

describe('Sprint 4 audio — manifest & 19-track parity', () => {
  it('keeps exact 19-track parity between the music manifest and procedural tracks', () => {
    const manifestIds = Object.keys(MUSIC_TRACK_MANIFEST).sort();
    const trackIds = Object.keys(PROCEDURAL_TRACKS).sort();
    expect(manifestIds).toHaveLength(19);
    expect(trackIds).toEqual(manifestIds);
    expect(BOOMBOX_TRACK_LIST).toHaveLength(18);

    for (const id of manifestIds) {
      const track = PROCEDURAL_TRACKS[id as keyof typeof PROCEDURAL_TRACKS];
      const manifest = MUSIC_TRACK_MANIFEST[id as keyof typeof MUSIC_TRACK_MANIFEST];
      expect(track.id).toBe(id);
      expect(track.bpm).toBe(manifest.bpm);
      expect(track.looping).toBe(manifest.looping);
      for (const section of [track.intro, track.loop]) {
        if (!section) continue;
        expect(section.steps % 16).toBe(0);
        expect(section.lead).toHaveLength(section.steps);
        expect(section.harmony).toHaveLength(section.steps);
        expect(section.bass).toHaveLength(section.steps);
        expect(section.drums).toHaveLength(section.steps);
        if (section.counter) expect(section.counter).toHaveLength(section.steps);
      }
      const mix = getTrackMixProfile(track.id);
      expect(mix.delayMix).toBeGreaterThanOrEqual(0);
      expect(mix.delayMix).toBeLessThanOrEqual(0.4);
      expect(mix.pumpDepth).toBeGreaterThanOrEqual(0);
      expect(mix.pumpDepth).toBeLessThanOrEqual(0.4);
      expect(mix.width).toBeLessThanOrEqual(0.6);
    }
  });

  it('resolves every SFX manifest key with sane spam-filter metadata', () => {
    expect(ALL_CUES.length).toBeGreaterThanOrEqual(80);
    for (const cue of ALL_CUES) {
      const def = SFX_MANIFEST[cue];
      expect(def.id).toBe(cue);
      expect(def.cooldownMs).toBeGreaterThan(0);
      expect(def.maxPolyphony).toBeGreaterThanOrEqual(1);
      expect(def.priority).toBeGreaterThanOrEqual(1);
      expect(def.priority).toBeLessThanOrEqual(10);
      expect(def.customPackClipIds.length).toBeGreaterThan(0);
      expect(SFX_CATEGORY_POLYPHONY_CAPS[def.category]).toBeGreaterThan(0);
    }
  });

  it('gives all 30 weapons a distinct, non-generic weapon-family cue', () => {
    const cues = new Set<SfxCueId>();
    for (const weaponId of ALL_WEAPON_IDS) {
      const cue = resolveWeaponFireCue(weaponId);
      expect(cue.startsWith('weapon_fire_')).toBe(true);
      expect(SFX_MANIFEST[cue]).toBeDefined();
      if (weaponId !== 'WeaponAura') {
        expect(resolveWeaponAudioFamily(weaponId)).not.toBe('aura');
      }
      cues.add(cue);
    }
    expect(cues.size).toBe(30);
  });

  it('forwards golden / crypt-escape variants to the shrine stinger', () => {
    const golden = mapSimEventToSfxRequests({
      type: 'interactable_used',
      tick: 1,
      interactableId: 1,
      kind: 'ChargeShrine',
      variant: 'golden',
      pos: ORIGIN,
    });
    expect(golden[0]).toMatchObject({ cueId: 'shrine_complete', variant: 'golden', intensity: 1.15 });
    const crypt = mapSimEventToSfxRequests({
      type: 'interactable_used',
      tick: 1,
      interactableId: 2,
      kind: 'ChargeShrine',
      variant: 'crypt_altar',
      pos: ORIGIN,
    });
    expect(crypt[0]).toMatchObject({ cueId: 'shrine_complete', variant: 'crypt_altar' });
  });

  it('synthesizes every cue on a WebAudio graph and disconnects every voice on end', () => {
    const { ctx, synth } = makeSynth();
    const expectCleanAfter = (play: () => void): void => {
      expect(play).not.toThrow();
      expect(synth.getLiveSourceCount()).toBeGreaterThan(0);
      expect(ctx.connectedNodeCount()).toBeGreaterThan(0);
      ctx.advance(3.0);
      expect(synth.getLiveSourceCount()).toBe(0);
      expect(ctx.liveSources.size).toBe(0);
      expect(ctx.connectedNodeCount()).toBe(0);
    };
    for (const cue of ALL_CUES) {
      expectCleanAfter(() => synth.playCue(cue, { gain: 1, streak: 7, intensity: 1.2, variant: 'golden' }));
      expectCleanAfter(() => synth.playCue(cue, { gain: 0.5, streak: 0, intensity: 0.6 }));
    }
    // Extra flavor branches
    expectCleanAfter(() => synth.playCue('shrine_complete', { gain: 1, variant: 'crypt_altar' }));
    for (const debuff of ['Freeze', 'Burn', 'Poison', 'Stun', 'Echo', 'Charm', 'Bloodmark'] as const) {
      expectCleanAfter(() => synth.playCue('debuff', { gain: 1, debuff }));
    }
    // A pathological non-finite gain never reaches an AudioParam
    expectCleanAfter(() => synth.playCue('hit', { gain: Number.NaN, pitchScale: Number.POSITIVE_INFINITY }));
  });

  it('sheds low-priority cues at the hard live-source ceiling but always plays BONK', () => {
    const { ctx, synth } = makeSynth();
    for (let i = 0; i < 400; i++) {
      synth.playCue(i % 2 === 0 ? 'hit' : 'weapon_fire_revolver', { gain: 0.6 });
    }
    // A single cue adds at most a handful of layers past the ceiling check
    expect(synth.getLiveSourceCount()).toBeLessThanOrEqual(SYNTH_MAX_LIVE_SOURCES + 8);
    expect(synth.getDroppedByCeilingCount()).toBeGreaterThan(300);
    const beforeBonk = synth.getLiveSourceCount();
    synth.playCue('bonk', { gain: 1 });
    expect(synth.getLiveSourceCount()).toBeGreaterThan(beforeBonk);
    ctx.advance(3);
    expect(synth.getLiveSourceCount()).toBe(0);
    expect(ctx.connectedNodeCount()).toBe(0);
  });

  it('climbs the major-pentatonic XP ladder strictly upward', () => {
    expect(XP_PENTATONIC_HZ).toHaveLength(16);
    for (let i = 1; i < XP_PENTATONIC_HZ.length; i++) {
      expect(XP_PENTATONIC_HZ[i]!).toBeGreaterThan(XP_PENTATONIC_HZ[i - 1]!);
      // Pentatonic rungs are always a whole tone or minor third apart (2 or 3 semitones)
      const semis = 12 * Math.log2(XP_PENTATONIC_HZ[i]! / XP_PENTATONIC_HZ[i - 1]!);
      expect(Math.round(semis) === 2 || Math.round(semis) === 3).toBe(true);
    }
  });
});

// ============================================================================
// 2. SPAM FILTER & POLYPHONY UNDER BURST STRESS
// ============================================================================

describe('Sprint 4 audio — AudioSpamFilter burst stress', () => {
  it('lets exactly one of 100 simultaneous hit events through the micro-cooldown', () => {
    const filter = new AudioSpamFilter(24, 1150);
    let allowed = 0;
    for (let i = 0; i < 100; i++) {
      if (filter.tryAcquire('hit', 5000).allowed) allowed++;
    }
    expect(allowed).toBe(1);
    expect(filter.getCueVoiceCount('hit')).toBe(1);
  });

  it('spaces a 100-event hit stream by the per-cue cooldown', () => {
    const filter = new AudioSpamFilter(24, 1150);
    const cooldown = SFX_MANIFEST.hit.cooldownMs;
    let allowed = 0;
    for (let i = 0; i < 100; i++) {
      if (filter.tryAcquire('hit', 1000 + i).allowed) allowed++;
    }
    expect(allowed).toBe(Math.ceil(100 / cooldown));
  });

  it('never exceeds per-cue, per-category or global caps in a mixed 100+ enemy barrage', () => {
    const filter = new AudioSpamFilter(24, 1150);
    const barrage: SfxCueId[] = [
      'hit',
      'crit',
      'kill',
      'debuff',
      'item_proc',
      'weapon_fire_aura',
      'weapon_fire_revolver',
      'weapon_fire_lightning',
      'weapon_fire_katana_shing',
      'weapon_fire_dagger_zip',
      'weapon_fire_bone',
      'weapon_fire_fire',
      'weapon_fire_shotgun_boom',
      'weapon_fire_frost_crack',
      'weapon_fire_rocket_launch',
      'weapon_fire_sword',
      'xp',
      'gold',
    ];
    for (let frame = 0; frame < 120; frame++) {
      const now = 10_000 + frame * 4;
      for (let e = 0; e < 100; e++) {
        filter.tryAcquire(barrage[e % barrage.length]!, now);
      }
      expect(filter.getActiveVoiceCount(now)).toBeLessThanOrEqual(24);
      for (const [cat, cap] of Object.entries(SFX_CATEGORY_POLYPHONY_CAPS)) {
        expect(filter.getCategoryVoiceCount(cat as keyof typeof SFX_CATEGORY_POLYPHONY_CAPS, now)).toBeLessThanOrEqual(cap);
      }
      for (const cue of barrage) {
        expect(filter.getCueVoiceCount(cue, now)).toBeLessThanOrEqual(SFX_MANIFEST[cue].maxPolyphony);
      }
    }
  });

  it('lets critical stingers and higher-priority weapons steal voices when saturated', () => {
    const filter = new AudioSpamFilter(24, 1150);
    const weaponCues = ALL_CUES.filter(
      (c) => SFX_MANIFEST[c].category === 'weapon' && SFX_MANIFEST[c].priority === 5,
    );
    for (const cue of weaponCues.slice(0, SFX_CATEGORY_POLYPHONY_CAPS.weapon)) {
      expect(filter.tryAcquire(cue, 100).allowed).toBe(true);
    }
    expect(filter.getCategoryVoiceCount('weapon')).toBe(SFX_CATEGORY_POLYPHONY_CAPS.weapon);
    // Another same-priority weapon is shed...
    const extra = weaponCues[SFX_CATEGORY_POLYPHONY_CAPS.weapon]!;
    expect(filter.tryAcquire(extra, 100).allowed).toBe(false);
    // ...but the priority-8 sniper rail snap steals a slot
    expect(filter.tryAcquire('weapon_fire_sniper', 100).allowed).toBe(true);
    expect(filter.getCategoryVoiceCount('weapon')).toBe(SFX_CATEGORY_POLYPHONY_CAPS.weapon);

    // Fill the global cap with priority-5 voices; equal priority is shed, BONK & level-up land
    const small = new AudioSpamFilter(6, 1150);
    for (const cue of [
      'kill',
      'weapon_fire_bone',
      'weapon_fire_sword',
      'weapon_fire_fire',
      'weapon_fire_revolver',
      'weapon_fire_rock',
    ] as const) {
      expect(small.tryAcquire(cue, 50).allowed).toBe(true);
    }
    expect(small.tryAcquire('weapon_fire_bow_twang', 50).allowed).toBe(false);
    expect(small.tryAcquire('bonk', 50)).toEqual({ allowed: true, densityGainScale: 1.0 });
    expect(small.tryAcquire('level_up', 50).allowed).toBe(true);
    expect(small.getActiveVoiceCount()).toBe(6);
  });

  it('climbs the XP streak ladder across rapid pickups and resets gently after a pause', () => {
    const filter = new AudioSpamFilter(24, 1150);
    const streaks: number[] = [];
    for (let i = 0; i < 20; i++) streaks.push(filter.advanceXpStreak(2000 + i * 60));
    expect(streaks.slice(0, 16)).toEqual(Array.from({ length: 16 }, (_, i) => i));
    expect(streaks.slice(16)).toEqual([15, 15, 15, 15]);
    expect(filter.advanceXpStreak(2000 + 19 * 60 + 1200)).toBe(0);
  });
});

// ============================================================================
// 3. ENGINE END-TO-END: STRESS, LOOPS, LIFECYCLE, VOLUME
// ============================================================================

describe('Sprint 4 audio — AudioEngine on a WebAudio graph', () => {
  let uninstall: (() => void) | null = null;

  beforeEach(() => {
    uninstall = installFakeAudioContext('suspended');
  });

  afterEach(() => {
    uninstall?.();
    uninstall = null;
  });

  it('unlocks the AudioContext on the first gesture and starts the title theme', async () => {
    const engine = new AudioEngine();
    engine.init();
    engine.setMusicContext('Forest', 1, 'title');
    expect(FakeAudioContext.instances).toHaveLength(0); // no context before a gesture
    const { ctx } = await makeUnlockedEngineFrom(engine);
    expect(ctx.state).toBe('running');
    expect(engine.getDiagnostics().sequencerTrackId).toBe('title');
    expect(engine.getDiagnostics().liveMusicSources).toBeGreaterThan(0);
    engine.dispose();
    expect(ctx.state).toBe('closed');
  });

  it('survives a 100+ enemy damage / weapon / XP storm under the live-source ceiling with zero leaks', async () => {
    const { engine, ctx } = await makeUnlockedEngine();
    engine.setMusicContext('Forest', 3, 'explore');

    let peakLive = 0;
    for (let frame = 0; frame < 30; frame++) {
      const events: SimEvent[] = [];
      for (let i = 0; i < 100; i++) events.push(damageEvent(i));
      for (let i = 0; i < 30; i++) events.push(damageEvent(i, { crit: 1 }));
      for (let i = 0; i < 10; i++) events.push(damageEvent(i, { mega: true }));
      events.push(damageEvent(0, { bonk: true }), damageEvent(1, { exec: true }));
      for (const weaponId of ALL_WEAPON_IDS) {
        events.push({ type: 'weapon_fire', tick: frame, weaponId, pos: ORIGIN, dir: ORIGIN });
      }
      for (let i = 0; i < 40; i++) {
        events.push({ type: 'pickup_collected', tick: frame, kind: 'xp_small', value: 1, pos: ORIGIN });
      }
      expect(() => engine.consumeEvents(events)).not.toThrow();
      engine.update(1 / 60);
      const diag = engine.getDiagnostics();
      expect(diag.liveSfxSources).toBeLessThanOrEqual(SYNTH_MAX_LIVE_SOURCES + 64);
      peakLive = Math.max(peakLive, diag.liveSfxSources);
      ctx.advance(1 / 60);
    }
    // The spam filter (real-clock micro-cooldowns) admitted a burst of distinct voices
    expect(peakLive).toBeGreaterThan(30);

    engine.setMusicState('silent');
    for (let i = 0; i < 10; i++) {
      ctx.advance(0.5);
      engine.update(0.5);
    }
    const diag = engine.getDiagnostics();
    expect(diag.liveSfxSources).toBe(0);
    expect(diag.liveMusicSources).toBe(0);
    expect(diag.activeLoops).toEqual([]);
    engine.dispose();
  });

  it('starts, modulates and cleanly stops slide / grind / wind / charge loops on pause & death', async () => {
    const { engine, ctx } = await makeUnlockedEngine();
    engine.setMusicContext('Desert', 2, 'explore');
    expect(engine.getDiagnostics().activeLoops).toContain('desert_wind');

    engine.setContinuousMovement(24, true, false);
    engine.setChargeProgress(0.4, 'pylon');
    expect(engine.getDiagnostics().activeLoops).toEqual(
      expect.arrayContaining(['slide_loop', 'desert_wind', 'charge_hum']),
    );

    // Pause => every loop released and, after the fade, fully stopped
    engine.consumeEvents([phaseEvent('playing', 'paused')]);
    engine.setContinuousMovement(0, false, false);
    engine.setChargeProgress(null);
    expect(engine.getDiagnostics().activeLoops).toEqual([]);
    engine.setMusicState('silent');
    for (let i = 0; i < 6; i++) {
      ctx.advance(0.5);
      engine.update(0.5);
    }
    expect(engine.getDiagnostics().liveSfxSources).toBe(0);

    // Resume => wind comes back; grind starts; death kills everything
    engine.consumeEvents([phaseEvent('paused', 'playing')]);
    engine.setMusicContext('Desert', 2, 'explore');
    expect(engine.getDiagnostics().activeLoops).toContain('desert_wind');
    engine.setContinuousMovement(18, false, true);
    expect(engine.getDiagnostics().activeLoops).toContain('rail_grind_loop');
    engine.consumeEvents([{ type: 'player_death', tick: 9, pos: ORIGIN }]);
    expect(engine.getDiagnostics().activeLoops).toEqual([]);

    engine.dispose();
    expect(ctx.state).toBe('closed');
  });

  it('clamps Master / Music / SFX volume to [0, 1] and honours mute', async () => {
    const { engine } = await makeUnlockedEngine();
    engine.setSettings({ audioMaster: 1.7, audioSfx: -0.4, audioMusic: Number.NaN, audioMuted: false });
    expect(engine.getMixSettings()).toEqual({ audioMaster: 1, audioSfx: 0, audioMusic: 0, audioMuted: false });

    engine.setSettings({ audioMaster: 0.35, audioSfx: 0.8, audioMusic: Infinity, audioMuted: false });
    expect(engine.getMixSettings()).toEqual({ audioMaster: 0.35, audioSfx: 0.8, audioMusic: 0, audioMuted: false });

    const internals = engine as unknown as {
      masterGain: FakeGainNode;
      sfxGain: FakeGainNode;
      musicGain: FakeGainNode;
      muteGain: FakeGainNode;
    };
    expect(internals.masterGain.gain.value).toBeCloseTo(0.35);
    expect(internals.sfxGain.gain.value).toBeCloseTo(0.8);
    expect(internals.musicGain.gain.value).toBe(0);
    for (const node of [internals.masterGain, internals.sfxGain, internals.musicGain]) {
      expect(node.gain.value).toBeGreaterThanOrEqual(0);
      expect(node.gain.value).toBeLessThanOrEqual(1);
    }

    engine.setSettings({ audioMaster: 1, audioSfx: 1, audioMusic: 1, audioMuted: true });
    expect(internals.muteGain.gain.value).toBe(0);
    const before = engine.getDiagnostics().liveSfxSources;
    engine.playSfx('bonk');
    expect(engine.getDiagnostics().liveSfxSources).toBe(before); // muted: nothing scheduled

    engine.setSettings({ audioMaster: 1, audioSfx: 1, audioMusic: 1, audioMuted: false });
    expect(internals.muteGain.gain.value).toBe(1);
    engine.playSfx('level_up'); // (bonk's micro-cooldown was consumed by the muted attempt)
    expect(engine.getDiagnostics().liveSfxSources).toBeGreaterThan(before);
    engine.dispose();
  });

  it('switches Boombox tracks while keeping a single live track bus', async () => {
    const { engine, ctx } = await makeUnlockedEngine();
    engine.setMusicContext('Forest', 1, 'explore');
    for (const id of ['calcium', 'megachad', 'dicy', 'space', 'auto']) {
      engine.setBoomboxTrack(id);
      ctx.advance(0.2);
      engine.update(0.2);
    }
    expect(engine.getActiveTrackId()).toBe('forest_1');
    expect(engine.getDiagnostics().sequencerTrackId).toBe('forest_1');
    const seq = (engine as unknown as { sequencer: MusicSequencer }).sequencer;
    ctx.advance(1);
    engine.update(1);
    expect(seq.getRetiredBusCount()).toBe(0);
    engine.dispose();
  });
});

async function makeUnlockedEngineFrom(engine: AudioEngine): Promise<{ ctx: FakeAudioContext }> {
  engine.unlock();
  await Promise.resolve();
  await Promise.resolve();
  const ctx = FakeAudioContext.instances[FakeAudioContext.instances.length - 1]!;
  expect(engine.isUnlocked()).toBe(true);
  return { ctx };
}

// ============================================================================
// 4. SYNTH LOOPS & SEQUENCER LIFECYCLE (direct)
// ============================================================================

describe('Sprint 4 audio — continuous loop modulation & sequencer lifecycle', () => {
  it('rises slide cutoff & gain with speed 7 -> 26 m/s and releases with zero leaks', () => {
    const { ctx, synth } = makeSynth();
    type SlideInternals = {
      slideLoop: { windFilter: { frequency: { lastTarget: number } }; master: { gain: { lastTarget: number } } } | null;
      grindLoop: { whineA: { frequency: { lastTarget: number } } } | null;
      chargeLoop: { oscA: { frequency: { lastTarget: number } }; filter: { frequency: { lastTarget: number } } } | null;
    };
    const internals = synth as unknown as SlideInternals;

    synth.setContinuousMovement(7, true, false);
    const slowCut = internals.slideLoop!.windFilter.frequency.lastTarget;
    const slowGain = internals.slideLoop!.master.gain.lastTarget;
    synth.setContinuousMovement(26, true, false);
    expect(internals.slideLoop!.windFilter.frequency.lastTarget).toBeGreaterThan(slowCut);
    expect(internals.slideLoop!.master.gain.lastTarget).toBeGreaterThan(slowGain);

    // Grind whine rises with speed
    synth.setContinuousMovement(8, false, true);
    expect(internals.slideLoop).toBeNull();
    const slowWhine = internals.grindLoop!.whineA.frequency.lastTarget;
    synth.setContinuousMovement(28, false, true);
    expect(internals.grindLoop!.whineA.frequency.lastTarget).toBeGreaterThan(slowWhine);

    // Charge hum ascends an octave with progress
    synth.setChargeHum(0.05, 'lamp');
    const lowRoot = internals.chargeLoop!.oscA.frequency.lastTarget;
    const lowCut = internals.chargeLoop!.filter.frequency.lastTarget;
    synth.setChargeHum(0.95, 'lamp');
    expect(internals.chargeLoop!.oscA.frequency.lastTarget).toBeGreaterThan(lowRoot * 1.8);
    expect(internals.chargeLoop!.filter.frequency.lastTarget).toBeGreaterThan(lowCut);

    synth.setDesertWind(0.8);
    expect(synth.getActiveLoopCount()).toBe(3);
    synth.stopContinuousLoops();
    expect(synth.getActiveLoopCount()).toBe(0);
    ctx.advance(2);
    expect(synth.getLiveSourceCount()).toBe(0);
    expect(ctx.liveSources.size).toBe(0);
    expect(ctx.connectedNodeCount()).toBe(0);

    // Slide surface switch mid-slide rebuilds cleanly
    synth.setContinuousMovement(15, true, false);
    synth.setSlideSurface('sand');
    synth.setContinuousMovement(15, true, false);
    expect(synth.getActiveLoopCount()).toBe(1);
    synth.dispose();
    ctx.advance(1);
    expect(ctx.liveSources.size).toBe(0);
    expect(ctx.connectedNodeCount()).toBe(0);
  });

  it('plays all 19 tracks through intro -> loop, then stops with zero leaked handles', () => {
    for (const id of Object.keys(PROCEDURAL_TRACKS) as Array<keyof typeof PROCEDURAL_TRACKS>) {
      const ctx = new FakeAudioContext();
      ctx.state = 'running';
      const out = ctx.createGain();
      const seq = new MusicSequencer(asAudioContext(ctx), out as unknown as AudioNode);
      const track = PROCEDURAL_TRACKS[id];

      expect(() => seq.playTrack(id)).not.toThrow();
      expect(seq.getCurrentTrackId()).toBe(id);
      expect(seq.isInIntro()).toBe(track.intro !== null);

      const stepSec = 60 / track.bpm / 4;
      const introSec = track.intro ? track.intro.steps * stepSec : 0;
      const playSec = introSec + Math.min(track.loop.steps, 32) * stepSec + 0.3;
      for (let t = 0; t < playSec; t += 0.05) {
        ctx.advance(0.05);
        expect(() => seq.tick()).not.toThrow();
      }
      expect(seq.isInIntro()).toBe(false);
      if (track.looping) {
        expect(seq.isRunning()).toBe(true);
      }

      seq.stop(0.1);
      for (let i = 0; i < 20; i++) {
        ctx.advance(0.25);
        seq.tick();
      }
      expect(seq.getLiveSourceCount()).toBe(0);
      expect(seq.getRetiredBusCount()).toBe(0);
      expect(ctx.liveSources.size).toBe(0);
      expect(ctx.connectedNodeCount()).toBe(0);
      seq.dispose();
    }
  });

  it('finishes non-looping victory / game-over stingers on their own', () => {
    for (const id of ['victory', 'game_over'] as const) {
      const ctx = new FakeAudioContext();
      ctx.state = 'running';
      const seq = new MusicSequencer(asAudioContext(ctx), ctx.createGain() as unknown as AudioNode);
      seq.playTrack(id);
      const track = PROCEDURAL_TRACKS[id];
      const total = (track.loop.steps * 60) / track.bpm / 4 + 1;
      for (let t = 0; t < total; t += 0.05) {
        ctx.advance(0.05);
        seq.tick();
      }
      expect(seq.isRunning()).toBe(false);
      seq.dispose();
      ctx.advance(3);
      expect(ctx.liveSources.size).toBe(0);
    }
  });
});
