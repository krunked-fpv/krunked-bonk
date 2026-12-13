import { describe, expect, it } from 'vitest';
import {
  ALL_ESTATS,
  ARMOR_DR_CAP,
  BHOP_WINDOW_SEC,
  CHARACTER_IDS,
  COYOTE_TIME_SEC,
  createEmptyInputFrame,
  DEFAULT_RENDER_SETTINGS,
  EVASION_CAP,
  FALL_DAMAGE_SPEED_THRESHOLD,
  FINAL_BOSS_PYLON_COUNT,
  FIXED_DT,
  GRAVEYARD_GRID_SIZE,
  GRAVITY,
  JUMP_BUFFER_SEC,
  JUMP_PAD_VY,
  MIN_COOLDOWN_SEC,
  PLAYER_CAPSULE_HEIGHT,
  PLAYER_CROUCH_SCALE,
  RAIL_GRIND_SPEED,
  WALL_CLIMB_COOLDOWN_SEC,
  type ITerrainSampler,
  type MapId,
  type MapTier,
  type SimEvent,
  type SimState,
  type TerrainSample,
  type Vec3,
  type WallHit,
} from '../src/contracts/index';
import { GAME_CATALOG, getChallengeById } from '../src/data/index';
import { computeCameraRig, type CameraObstacleVolume } from '../src/sim/camera';
import { createSimEngine } from '../src/sim/engine';
import { computeSimStateHash } from '../src/sim/hash';
import {
  applyWindField,
  evaluateRailSpline,
  getHoverboardDistance,
  GRAVITY_LOW,
  GRAVITY_SLIGHT_FLOAT,
  GLIDE_MAX_FALL_SPEED,
  resolveCharacterPhysicsFlags,
  stepPlayerPhysics,
  verifyPosition,
} from '../src/sim/physics';
import {
  chance,
  createSeededRng,
  deriveSeed,
  nextFloat,
  nextInt,
  nextRange,
  nextUint32,
  normalizeSeed,
  pick,
  shuffleInPlace,
  weightedPick,
} from '../src/sim/prng';
import {
  computeArmorDamageReduction,
  computeEffectiveCooldown,
  computeStatBlock,
  createBaseStatBlock,
  recalculatePlayerStats,
} from '../src/sim/stats';
import {
  createTerrainSampler,
  DESERT_STAGE_PARAMS,
  FOREST_STAGE_PARAMS,
  sampleDesertTornadoes,
} from '../src/sim/terrain';

function createFlatTestTerrain(
  opts?: {
    arenaRadius?: number;
    heightFn?: (x: number, z: number) => number;
    wallAtX?: number;
  },
): ITerrainSampler {
  const arenaRadius = opts?.arenaRadius ?? 150;
  const heightFn = opts?.heightFn ?? (() => 0);
  const eps = 0.25;

  const sample = (x: number, z: number): TerrainSample => {
    const h = heightFn(x, z);
    const dhdx = (heightFn(x + eps, z) - heightFn(x - eps, z)) / (2 * eps);
    const dhdz = (heightFn(x, z + eps) - heightFn(x, z - eps)) / (2 * eps);
    const len = Math.hypot(dhdx, 1, dhdz);
    const nx = -dhdx / len;
    const ny = 1 / len;
    const nz = -dhdz / len;
    const inBounds = Math.hypot(x, z) <= arenaRadius;
    return {
      height: h,
      normal: { x: nx, y: ny, z: nz },
      slopeAngleRad: Math.acos(Math.max(-1, Math.min(1, ny))),
      inBounds,
      surfaceTag: inBounds ? 'ground' : 'void',
    };
  };

  const checkWallCollision = (pos: Vec3, radius: number): WallHit => {
    if (opts?.wallAtX !== undefined && pos.x + radius >= opts.wallAtX) {
      return {
        hit: true,
        normal: { x: -1, y: 0, z: 0 },
        penetration: Math.max(0.05, pos.x + radius - opts.wallAtX),
        point: { x: opts.wallAtX, y: pos.y + 1, z: pos.z },
      };
    }
    const dist = Math.hypot(pos.x, pos.z);
    if (dist > arenaRadius - radius) {
      const inv = 1 / Math.max(1e-6, dist);
      return {
        hit: true,
        normal: { x: -pos.x * inv, y: 0, z: -pos.z * inv },
        penetration: dist - (arenaRadius - radius),
        point: { x: pos.x * inv * arenaRadius, y: pos.y + 1, z: pos.z * inv * arenaRadius },
      };
    }
    return {
      hit: false,
      normal: { x: 0, y: 0, z: 0 },
      penetration: 0,
      point: { x: pos.x, y: pos.y, z: pos.z },
    };
  };

  return {
    mapId: 'Forest',
    seed: 1,
    arenaRadius,
    sample,
    checkWallCollision,
    clampToArena: (pos: Vec3, margin = 2) => {
      const maxR = Math.max(1, arenaRadius - margin);
      const d = Math.hypot(pos.x, pos.z);
      if (d <= maxR || d < 1e-6) return { ...pos };
      return { x: (pos.x / d) * maxR, y: pos.y, z: (pos.z / d) * maxR };
    },
    getSpawnPoint: () => ({ x: 0, y: heightFn(0, 0), z: 0 }),
  };
}

function assertAllFiniteNumbers(value: unknown, path = 'root'): void {
  if (typeof value === 'number') {
    expect(Number.isFinite(value), `Non-finite number at ${path}: ${value}`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      assertAllFiniteNumbers(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertAllFiniteNumbers(v, `${path}.${k}`);
    }
  }
}

describe('PRNG determinism, distribution & FNV-1a state hashing', () => {
  it('produces bit-for-bit identical sequences from identical seeds and diverges on consecutive seeds', () => {
    const a = createSeededRng(424242);
    const b = createSeededRng(424242);
    const c = createSeededRng(424243);

    const seqA = Array.from({ length: 64 }, () => nextUint32(a));
    const seqB = Array.from({ length: 64 }, () => nextUint32(b));
    const seqC = Array.from({ length: 64 }, () => nextUint32(c));

    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    expect(normalizeSeed(1)).not.toBe(normalizeSeed(2));
    expect(deriveSeed(100, 'forest')).toBe(deriveSeed(100, 'forest'));
    expect(deriveSeed(100, 'forest')).not.toBe(deriveSeed(100, 'desert'));
    expect(Number.isFinite(normalizeSeed(Number.NaN))).toBe(true);
  });

  it('maintains uniform float/int/weighted/shuffle distribution', () => {
    const rng = createSeededRng(999111);
    const N = 10_000;
    let sum = 0;
    const buckets = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

    for (let i = 0; i < N; i++) {
      const f = nextFloat(rng);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      sum += f;
      buckets[Math.floor(f * 10)] += 1;
    }

    const mean = sum / N;
    expect(mean).toBeGreaterThan(0.48);
    expect(mean).toBeLessThan(0.52);
    for (const count of buckets) {
      expect(count).toBeGreaterThan(850);
      expect(count).toBeLessThan(1150);
    }

    expect(nextRange(rng, 10, 20)).toBeGreaterThanOrEqual(10);
    expect(nextRange(rng, 10, 20)).toBeLessThan(20);
    for (let i = 0; i < 100; i++) {
      const n = nextInt(rng, -3, 3);
      expect(n).toBeGreaterThanOrEqual(-3);
      expect(n).toBeLessThanOrEqual(3);
    }
    expect(chance(rng, 0)).toBe(false);
    expect(chance(rng, 1)).toBe(true);
    expect(pick(rng, ['a', 'b', 'c'])).toBeDefined();
    expect(pick(rng, [])).toBeUndefined();

    const heavy = weightedPick(rng, ['low', 'high'], (x) => (x === 'high' ? 1000 : 1));
    expect(heavy).toBe('high');

    const arrA = [1, 2, 3, 4, 5, 6, 7, 8];
    const arrB = [1, 2, 3, 4, 5, 6, 7, 8];
    shuffleInPlace(createSeededRng(77), arrA);
    shuffleInPlace(createSeededRng(77), arrB);
    expect(arrA).toEqual(arrB);
    expect([...arrA].sort((x, y) => x - y)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('computes deterministic 8-char FNV-1a hashes sensitive to state mutations', () => {
    const engineA = createSimEngine();
    const engineB = createSimEngine();
    engineA.initRun({ seed: 202601, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    engineB.initRun({ seed: 202601, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });

    for (let t = 0; t < 120; t++) {
      const inp = createEmptyInputFrame(t * 0.03, 0);
      inp.moveZ = 1;
      inp.jumpPressed = t % 35 === 5;
      inp.jump = t % 35 >= 5 && t % 35 <= 12;
      engineA.step(inp);
      engineB.step(inp);
    }

    const hashA = engineA.computeStateHash();
    const hashB = engineB.computeStateHash();
    expect(hashA).toMatch(/^[0-9a-f]{8}$/);
    expect(hashA).toBe(hashB);

    // Mutating a single gameplay field must alter the hash
    const mutated: SimState = structuredClone(engineA.getState() as SimState);
    mutated.player.gold += 1;
    expect(computeSimStateHash(mutated)).not.toBe(hashA);

    // NaN/Infinity sentinel hashing does not throw
    const nanState: SimState = structuredClone(engineA.getState() as SimState);
    nanState.player.pos.x = Number.NaN;
    nanState.player.vel.y = Number.POSITIVE_INFINITY;
    expect(computeSimStateHash(nanState)).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('57-stat EStat engine', () => {
  it('initializes all 57 EStat keys cleanly and enforces (base + add) * mult + flat', () => {
    expect(ALL_ESTATS).toHaveLength(57);
    const base = createBaseStatBlock();
    expect(Object.keys(base)).toHaveLength(57);
    for (const stat of ALL_ESTATS) {
      expect(Number.isFinite(base[stat])).toBe(true);
    }

    const { stats, breakdown } = computeStatBlock(base, [
      { stat: 'MaxHealth', add: 50 },
      { stat: 'MaxHealth', mult: 0.2 },
      { stat: 'MaxHealth', mult: 0.3 },
      { stat: 'MaxHealth', flat: 25 },
      // Floor multiplier guard (1 + (-5) => clamped to 0.05)
      { stat: 'DamageMultiplier', mult: -5.0 },
    ]);

    // (100 + 50) * (1 + 0.5) + 25 = 250
    expect(stats.MaxHealth).toBeCloseTo(250, 5);
    expect(breakdown.MaxHealth.base).toBe(100);
    expect(breakdown.MaxHealth.add).toBe(50);
    expect(breakdown.MaxHealth.mult).toBeCloseTo(1.5, 5);
    expect(breakdown.MaxHealth.flat).toBe(25);
    // (1 + 0) * 0.05 = 0.05, then clamped to DamageMultiplier min 0.1
    expect(breakdown.DamageMultiplier.mult).toBeCloseTo(0.05, 5);
    expect(stats.DamageMultiplier).toBeCloseTo(0.1, 5);
  });

  it('enforces Armor hyperbolic DR cap 0.85, Evasion cap 0.75, and min cooldown 0.06s', () => {
    expect(computeArmorDamageReduction(0)).toBe(0);
    expect(computeArmorDamageReduction(-5)).toBe(0);
    expect(computeArmorDamageReduction(Number.NaN)).toBe(0);
    expect(computeArmorDamageReduction(1)).toBeCloseTo(0.5, 6);
    expect(computeArmorDamageReduction(4)).toBeCloseTo(0.8, 6);
    expect(computeArmorDamageReduction(10)).toBeCloseTo(ARMOR_DR_CAP, 6);
    expect(computeArmorDamageReduction(1000)).toBe(ARMOR_DR_CAP);

    const { stats } = computeStatBlock(createBaseStatBlock(), [
      { stat: 'Evasion', flat: 2.5 },
      { stat: 'DamageReduction', flat: 2.0 },
    ]);
    expect(stats.Evasion).toBe(EVASION_CAP);
    expect(stats.DamageReduction).toBe(ARMOR_DR_CAP);

    expect(computeEffectiveCooldown(1.0, 1.0, 0)).toBeCloseTo(1.0, 6);
    expect(computeEffectiveCooldown(1.0, 2.0, 0.5)).toBeCloseTo(0.25, 6);
    expect(computeEffectiveCooldown(0.1, 50.0, 0.99)).toBe(MIN_COOLDOWN_SEC);
  });

  it('applies character additive baseStats, per-level passives, ConvertStat, and oneHpMode', () => {
    const engine = createSimEngine();

    // Verify SirOofie baseStats & Reinforced per-level passive
    const oofie = engine.initRun({ seed: 10, characterId: 'SirOofie', mapId: 'Forest', mapTier: 1 });
    expect(oofie.player.stats.MaxHealth).toBeCloseTo(150, 5);
    expect(oofie.player.stats.Armor).toBeCloseTo(0.15, 5);
    oofie.player.level = 6; // +5 levels => +0.15 Armor
    recalculatePlayerStats(oofie.player, GAME_CATALOG, 'SirOofie', null);
    expect(oofie.player.stats.Armor).toBeCloseTo(0.30, 5);

    // Verify Cl4nk negative MaxHealth delta + Shield + CritHappens per-level passive
    const cl4nk = engine.initRun({ seed: 11, characterId: 'Cl4nk', mapId: 'Forest', mapTier: 1 });
    expect(cl4nk.player.stats.MaxHealth).toBeCloseTo(40, 5);
    expect(cl4nk.player.stats.Shield).toBeCloseTo(50, 5);
    cl4nk.player.level = 11; // +10 levels => +0.20 CritChance
    recalculatePlayerStats(cl4nk.player, GAME_CATALOG, 'Cl4nk', null);
    expect(cl4nk.player.stats.CritChance).toBeCloseTo(0.25, 5);

    // Verify PassiveStat ConvertStat second-pass (SpikyShield converts Armor -> Thorns)
    engine.grantItem('SpikyShield', 1);
    expect(engine.getState().player.stats.Armor).toBeGreaterThanOrEqual(0.15);
    expect(engine.getState().player.stats.Thorns).toBeGreaterThan(0);

    // Verify Fragile challenge enforces MaxHealth === 1
    const fragileChallenge = getChallengeById('Fragile') ?? null;
    expect(fragileChallenge?.rules.oneHpMode).toBe(true);
    recalculatePlayerStats(oofie.player, GAME_CATALOG, 'SirOofie', fragileChallenge);
    expect(oofie.player.stats.MaxHealth).toBe(1);
    expect(oofie.player.maxHp).toBe(1);
  });
});

describe('Kinetic 50 Hz movement physics', () => {
  it('gains >18 m/s on downhill slope crouch-slide with 0.55x crouch height', () => {
    // 22-degree downhill ramp along -Z (facing yaw=0 moves along -Z)
    const slope = Math.tan((22 * Math.PI) / 180);
    const rampTerrain = createFlatTestTerrain({
      arenaRadius: 300,
      heightFn: (_x, z) => z * slope,
    });

    const engine = createSimEngine();
    const state = engine.initRun({ seed: 7, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    state.player.pos = { x: 0, y: 0, z: 0 };
    state.player.vel = { x: 0, y: 0, z: -10 };
    state.player.grounded = true;

    const events: SimEvent[] = [];
    let peakSpeed = 0;
    let sawSlideStart = false;

    for (let t = 0; t < 110; t++) {
      state.tick += 1;
      const inp = createEmptyInputFrame(0, 0);
      inp.moveZ = 1;
      inp.crouchSlide = true;
      stepPlayerPhysics(state, inp, rampTerrain, events);
      const spd = Math.hypot(state.player.vel.x, state.player.vel.z);
      if (spd > peakSpeed) peakSpeed = spd;
      if (state.player.isSliding) {
        expect(state.player.capsuleHeight).toBeCloseTo(PLAYER_CAPSULE_HEIGHT * PLAYER_CROUCH_SCALE, 3);
      }
      if (events.some((e) => e.type === 'player_slide_start')) {
        sawSlideStart = true;
      }
    }

    expect(sawSlideStart).toBe(true);
    expect(peakSpeed).toBeGreaterThan(18.0);
    expect(state.summary.topSpeedReached).toBeGreaterThan(18.0);
  });

  it('supports Quake AirAccelerate, bunny-hop 0.14s window & streak, coyote 0.12s, and jump buffer 0.12s', () => {
    const flatTerrain = createFlatTestTerrain({ arenaRadius: 240 });
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 8, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    state.player.pos = { x: 0, y: 0, z: 0 };
    state.player.vel = { x: 0, y: 0, z: -11 };
    state.player.grounded = true;
    const events: SimEvent[] = [];

    // 1. Quake AirAccelerate: launch airborne and strafe perpendicularly to gain speed
    const jumpInp = createEmptyInputFrame(0, 0);
    jumpInp.moveZ = 1;
    jumpInp.jump = true;
    jumpInp.jumpPressed = true;
    state.tick += 1;
    stepPlayerPhysics(state, jumpInp, flatTerrain, events);
    expect(state.player.grounded).toBe(false);
    const initialAirSpeed = Math.hypot(state.player.vel.x, state.player.vel.z);

    for (let t = 0; t < 20; t++) {
      state.tick += 1;
      const strafeInp = createEmptyInputFrame(0.08 * t, 0);
      strafeInp.moveX = 1;
      stepPlayerPhysics(state, strafeInp, flatTerrain, events);
    }
    const postAirSpeed = Math.hypot(state.player.vel.x, state.player.vel.z);
    expect(postAirSpeed).toBeGreaterThan(initialAirSpeed);

    // 2. Jump buffer (0.12s) + Bunny-hop (0.14s window) streak
    let landedOnce = false;
    let bhopsTriggered = 0;
    for (let t = 0; t < 220; t++) {
      state.tick += 1;
      const inp = createEmptyInputFrame(0, 0);
      inp.moveZ = 1;
      // Press jump 2 ticks before landing (within JUMP_BUFFER_SEC = 0.12s) to chain bhops
      const aboutToLand = !state.player.grounded && state.player.vel.y < 0 && state.player.pos.y < 0.75;
      if (aboutToLand || (state.player.grounded && state.player.bhopTimer > 0)) {
        inp.jumpPressed = true;
        inp.jump = true;
      }
      const prevLen = events.length;
      stepPlayerPhysics(state, inp, flatTerrain, events);
      for (let i = prevLen; i < events.length; i++) {
        const ev = events[i];
        if (ev.type === 'player_land') landedOnce = true;
        if (ev.type === 'player_jump' && ev.isBhop) bhopsTriggered += 1;
      }
      if (bhopsTriggered >= 2) break;
    }

    expect(landedOnce).toBe(true);
    expect(BHOP_WINDOW_SEC).toBe(0.14);
    expect(JUMP_BUFFER_SEC).toBe(0.12);
    expect(bhopsTriggered).toBeGreaterThanOrEqual(2);
    expect(state.summary.longestBhopStreak).toBeGreaterThanOrEqual(2);

    // 3. Coyote Time (0.12s = 6 ticks): step off ledge and jump 4 ticks later (0.08s <= 0.12s)
    const ledgeTerrain = createFlatTestTerrain({
      heightFn: (_x, z) => (z > -2 ? 10 : 0),
    });
    const coyoteState = engine.initRun({ seed: 9, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    coyoteState.player.pos = { x: 0, y: 10, z: -1.9 };
    coyoteState.player.vel = { x: 0, y: 0, z: -10 };
    coyoteState.player.grounded = true;
    const coyoteEvents: SimEvent[] = [];

    // Step off ledge -> becomes airborne with coyoteTimer = COYOTE_TIME_SEC
    coyoteState.tick += 1;
    stepPlayerPhysics(coyoteState, { ...createEmptyInputFrame(0, 0), moveZ: 1 }, ledgeTerrain, coyoteEvents);
    expect(coyoteState.player.grounded).toBe(false);
    expect(coyoteState.player.coyoteTimer).toBeCloseTo(COYOTE_TIME_SEC, 4);

    // Wait 3 ticks (0.06s), then press jump -> must execute a coyote ground jump!
    for (let i = 0; i < 3; i++) {
      coyoteState.tick += 1;
      stepPlayerPhysics(coyoteState, createEmptyInputFrame(0, 0), ledgeTerrain, coyoteEvents);
    }
    coyoteState.tick += 1;
    stepPlayerPhysics(
      coyoteState,
      { ...createEmptyInputFrame(0, 0), jump: true, jumpPressed: true },
      ledgeTerrain,
      coyoteEvents,
    );
    expect(coyoteEvents.some((e) => e.type === 'player_jump' && !e.isAirJump)).toBe(true);
    expect(coyoteState.player.vel.y).toBeGreaterThan(10);
  });

  it('enforces wall-climb 0.25s cooldown for normal characters and unlimited climbs for Monke', () => {
    const wallTerrain = createFlatTestTerrain({ wallAtX: 5.0 });
    const engine = createSimEngine();

    // Standard character (Fox): 1 wall climb then cooldown = 0.25s and limit reached
    const foxState = engine.initRun({ seed: 12, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    foxState.player.pos = { x: 4.3, y: 3.0, z: 0 };
    foxState.player.vel = { x: 2, y: -1, z: 0 };
    foxState.player.grounded = false;
    const foxEvents: SimEvent[] = [];

    foxState.tick += 1;
    stepPlayerPhysics(
      foxState,
      { ...createEmptyInputFrame(0, 0), moveX: 1, jump: true, jumpPressed: true },
      wallTerrain,
      foxEvents,
      resolveCharacterPhysicsFlags('Fox'),
    );
    expect(foxEvents.filter((e) => e.type === 'player_wall_climb')).toHaveLength(1);
    expect(foxState.player.wallClimbCooldown).toBeCloseTo(WALL_CLIMB_COOLDOWN_SEC, 4);

    // Monke: unlimited wall climbs with 0s cooldown
    const monkeState = engine.initRun({ seed: 13, characterId: 'Monke', mapId: 'Forest', mapTier: 1 });
    const monkeFlags = resolveCharacterPhysicsFlags('Monke');
    expect(monkeFlags.infiniteWallClimb).toBe(true);
    monkeState.player.pos = { x: 4.3, y: 3.0, z: 0 };
    monkeState.player.vel = { x: 0, y: -1, z: 0 };
    monkeState.player.grounded = false;
    const monkeEvents: SimEvent[] = [];

    for (let i = 0; i < 4; i++) {
      monkeState.player.pos.x = 4.35;
      monkeState.tick += 1;
      stepPlayerPhysics(
        monkeState,
        { ...createEmptyInputFrame(0, 0), moveX: 1, jump: true, jumpPressed: true },
        wallTerrain,
        monkeEvents,
        monkeFlags,
      );
      expect(monkeState.player.wallClimbCooldown).toBe(0);
    }
    expect(monkeEvents.filter((e) => e.type === 'player_wall_climb').length).toBeGreaterThanOrEqual(4);
  });

  it('handles spline rail grinding (>=20 m/s), jump pads (vy=24), fall damage & slide/rail immunity, and verifyPosition()', () => {
    const flatTerrain = createFlatTestTerrain({ arenaRadius: 150 });
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 14, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    state.rails = [
      {
        id: 101,
        points: [
          { x: 0, y: 3, z: 0 },
          { x: 0, y: 3, z: -60 },
        ],
        totalLength: 60,
      },
    ];
    state.jumpPads = [
      {
        id: 201,
        pos: { x: 30, y: 0, z: 0 },
        radius: 3.0,
        launchVy: JUMP_PAD_VY,
      },
    ];

    const events: SimEvent[] = [];

    // 1. Rail attach & grind >= 20 m/s (with fall-damage immunity reset)
    state.player.pos = { x: 0, y: 3.2, z: -10 };
    state.player.vel = { x: 0, y: -28, z: -8 };
    state.player.peakFallSpeed = 28;
    state.player.grounded = false;
    state.tick += 1;
    stepPlayerPhysics(state, createEmptyInputFrame(0, 0), flatTerrain, events);

    expect(state.player.railId).toBe(101);
    expect(state.player.movementState).toBe('Grinding');
    expect(state.player.peakFallSpeed).toBe(0);
    expect(Math.hypot(state.player.vel.x, state.player.vel.z)).toBeGreaterThanOrEqual(RAIL_GRIND_SPEED - 0.01);
    expect(events.some((e) => e.type === 'player_rail_attach')).toBe(true);

    // Jump off rail
    state.tick += 1;
    stepPlayerPhysics(
      state,
      { ...createEmptyInputFrame(0, 0), jump: true, jumpPressed: true },
      flatTerrain,
      events,
    );
    expect(state.player.railId).toBeNull();
    expect(events.some((e) => e.type === 'player_rail_detach' && e.jumped)).toBe(true);

    // 2. Jump pad launch (vy = 24)
    state.player.pos = { x: 30, y: 0.2, z: 0 };
    state.player.vel = { x: 0, y: 0, z: 0 };
    state.player.grounded = true;
    state.tick += 1;
    stepPlayerPhysics(state, createEmptyInputFrame(0, 0), flatTerrain, events);
    expect(state.player.vel.y).toBeCloseTo(JUMP_PAD_VY, 4);
    expect(events.some((e) => e.type === 'player_jump_pad' && e.padId === 201)).toBe(true);

    // 3. Fall damage (> 22 m/s) without slide vs 100% immune when holding crouchSlide
    const hpBefore = state.player.hp;
    state.player.pos = { x: 0, y: 0.4, z: 0 };
    state.player.vel = { x: 0, y: -(FALL_DAMAGE_SPEED_THRESHOLD + 8), z: 0 };
    state.player.peakFallSpeed = FALL_DAMAGE_SPEED_THRESHOLD + 8;
    state.player.grounded = false;
    state.tick += 1;
    stepPlayerPhysics(state, { ...createEmptyInputFrame(0, 0), crouchSlide: true }, flatTerrain, events);
    expect(state.player.hp).toBe(hpBefore); // 100% slide immunity!

    // Now without crouchSlide -> takes fall damage!
    state.player.pos = { x: 0, y: 0.4, z: 0 };
    state.player.vel = { x: 0, y: -(FALL_DAMAGE_SPEED_THRESHOLD + 10), z: 0 };
    state.player.peakFallSpeed = FALL_DAMAGE_SPEED_THRESHOLD + 10;
    state.player.grounded = false;
    state.tick += 1;
    stepPlayerPhysics(state, createEmptyInputFrame(0, 0), flatTerrain, events);
    expect(state.player.hp).toBeLessThan(hpBefore);
    expect(events.some((e) => e.type === 'player_fall_damage')).toBe(true);

    // 4. verifyPosition() NaN and OOB recovery
    const prevRecoveries = state.summary.unstuckRecoveries;
    state.player.pos = { x: Number.NaN, y: 5, z: 0 };
    expect(verifyPosition(state, flatTerrain, events)).toBe(true);
    expect(Number.isFinite(state.player.pos.x)).toBe(true);
    expect(state.summary.unstuckRecoveries).toBe(prevRecoveries + 1);

    state.player.pos = { x: 999, y: 0, z: 999 };
    expect(verifyPosition(state, flatTerrain, events)).toBe(true);
    expect(Math.hypot(state.player.pos.x, state.player.pos.z)).toBeLessThanOrEqual(flatTerrain.arenaRadius);
    expect(state.summary.unstuckRecoveries).toBe(prevRecoveries + 2);
  });

  it('implements character gravity modes (Birdo glide, Spaceman lowG, Vlad float, TonyMcZoom hoverboard)', () => {
    const flatTerrain = createFlatTestTerrain();
    const engine = createSimEngine();

    // Birdo glide caps fall speed at -3.6 m/s
    const birdo = engine.initRun({ seed: 21, characterId: 'Birdo', mapId: 'Forest', mapTier: 1 });
    birdo.player.pos = { x: 0, y: 30, z: 0 };
    birdo.player.vel = { x: 0, y: -10, z: 0 };
    birdo.player.grounded = false;
    const birdoFlags = resolveCharacterPhysicsFlags('Birdo');
    let glideRes = stepPlayerPhysics(birdo, { ...createEmptyInputFrame(), jump: true }, flatTerrain, [], birdoFlags);
    for (let t = 0; t < 40; t++) {
      birdo.tick += 1;
      glideRes = stepPlayerPhysics(birdo, { ...createEmptyInputFrame(), jump: true }, flatTerrain, [], birdoFlags);
    }
    expect(glideRes.isGliding).toBe(true);
    expect(birdo.player.vel.y).toBeCloseTo(-GLIDE_MAX_FALL_SPEED, 1);

    // Spaceman low gravity vs Vlad slight float vs standard GRAVITY
    const space = engine.initRun({ seed: 22, characterId: 'Spaceman', mapId: 'Forest', mapTier: 1 });
    space.player.pos = { x: 0, y: 20, z: 0 };
    space.player.grounded = false;
    const spaceRes = stepPlayerPhysics(
      space,
      createEmptyInputFrame(),
      flatTerrain,
      [],
      resolveCharacterPhysicsFlags('Spaceman'),
    );
    expect(spaceRes.effectiveGravity).toBe(GRAVITY_LOW);
    expect(space.player.vel.y).toBeCloseTo(GRAVITY_LOW * FIXED_DT, 4);

    const vlad = engine.initRun({ seed: 23, characterId: 'Vlad', mapId: 'Forest', mapTier: 1 });
    vlad.player.pos = { x: 0, y: 20, z: 0 };
    vlad.player.grounded = false;
    const vladRes = stepPlayerPhysics(
      vlad,
      createEmptyInputFrame(),
      flatTerrain,
      [],
      resolveCharacterPhysicsFlags('Vlad'),
    );
    expect(vladRes.effectiveGravity).toBe(GRAVITY_SLIGHT_FLOAT);
    expect(GRAVITY).toBe(-19.62);

    // TonyMcZoom hoverboard tracks distance moved
    const tony = engine.initRun({ seed: 24, characterId: 'TonyMcZoom', mapId: 'Desert', mapTier: 1 });
    tony.player.pos = { x: 0, y: 0, z: 0 };
    tony.player.grounded = true;
    const tonyFlags = resolveCharacterPhysicsFlags('TonyMcZoom');
    for (let t = 0; t < 25; t++) {
      tony.tick += 1;
      stepPlayerPhysics(tony, { ...createEmptyInputFrame(), moveZ: 1 }, flatTerrain, [], tonyFlags);
    }
    expect(getHoverboardDistance(tony.player)).toBeGreaterThan(3);
  });

  it('guarantees zero flat-ground fall damage across ALL 21 characters for normal single and extra jumps while preserving JumpHeight hierarchy', () => {
    const flatTerrain = createFlatTestTerrain({ arenaRadius: 200 });
    const engine = createSimEngine();
    const jumpHeightByChar = new Map<string, number>();

    for (const characterId of CHARACTER_IDS) {
      const charDef = GAME_CATALOG.characters.find((c) => c.id === characterId)!;
      const flags = resolveCharacterPhysicsFlags(characterId, charDef.passive.specialFlags, null);

      // 1. Normal single jump on flat ground (no crouch-slide, no glide held)
      const stSingle = engine.initRun({ seed: 100, characterId, mapId: 'Forest', mapTier: 1 });
      jumpHeightByChar.set(characterId, stSingle.player.stats.JumpHeight);
      stSingle.player.pos = { x: 0, y: 0, z: 0 };
      stSingle.player.vel = { x: 0, y: 0, z: 0 };
      stSingle.player.grounded = true;
      const hpSingle0 = stSingle.player.hp;
      const shSingle0 = stSingle.player.shield;
      const singleEvents: SimEvent[] = [];

      stSingle.tick += 1;
      stepPlayerPhysics(
        stSingle,
        { ...createEmptyInputFrame(), jumpPressed: true, jump: false },
        flatTerrain,
        singleEvents,
        flags,
      );
      expect(stSingle.player.grounded, `${characterId} did not leave ground on single jump`).toBe(false);

      let landedSingle = false;
      for (let t = 0; t < 250; t++) {
        stSingle.tick += 1;
        stepPlayerPhysics(stSingle, createEmptyInputFrame(), flatTerrain, singleEvents, flags);
        if (stSingle.player.grounded) {
          landedSingle = true;
          break;
        }
      }
      expect(landedSingle, `${characterId} did not land from single jump`).toBe(true);
      expect(stSingle.player.hp, `${characterId} took HP fall damage on single flat jump`).toBe(hpSingle0);
      expect(stSingle.player.shield, `${characterId} took shield fall damage on single flat jump`).toBe(shSingle0);
      expect(singleEvents.filter((e) => e.type === 'player_fall_damage')).toHaveLength(0);

      // 2. Single jump + extra aerial jump at apex on flat ground (no crouch-slide, no glide)
      const stDouble = engine.initRun({ seed: 101, characterId, mapId: 'Forest', mapTier: 1 });
      stDouble.player.pos = { x: 0, y: 0, z: 0 };
      stDouble.player.vel = { x: 0, y: 0, z: 0 };
      stDouble.player.grounded = true;
      stDouble.player.stats.ExtraJumps = Math.max(1, stDouble.player.stats.ExtraJumps);
      stDouble.player.airJumpsRemaining = Math.max(1, Math.floor(stDouble.player.stats.ExtraJumps));
      const hpDouble0 = stDouble.player.hp;
      const shDouble0 = stDouble.player.shield;
      const doubleEvents: SimEvent[] = [];

      stDouble.tick += 1;
      stepPlayerPhysics(
        stDouble,
        { ...createEmptyInputFrame(), jumpPressed: true, jump: false },
        flatTerrain,
        doubleEvents,
        flags,
      );

      let usedExtraJump = false;
      let landedDouble = false;
      for (let t = 0; t < 350; t++) {
        stDouble.tick += 1;
        const triggerAirJump = !usedExtraJump && !stDouble.player.grounded && stDouble.player.vel.y <= 0;
        if (triggerAirJump) usedExtraJump = true;
        stepPlayerPhysics(
          stDouble,
          { ...createEmptyInputFrame(), jumpPressed: triggerAirJump, jump: false },
          flatTerrain,
          doubleEvents,
          flags,
        );
        if (usedExtraJump && stDouble.player.grounded) {
          landedDouble = true;
          break;
        }
      }
      expect(usedExtraJump, `${characterId} did not execute extra jump`).toBe(true);
      expect(landedDouble, `${characterId} did not land from extra jump`).toBe(true);
      expect(stDouble.player.hp, `${characterId} took HP fall damage on extra flat jump`).toBe(hpDouble0);
      expect(stDouble.player.shield, `${characterId} took shield fall damage on extra flat jump`).toBe(shDouble0);
      expect(doubleEvents.filter((e) => e.type === 'player_fall_damage')).toHaveLength(0);
    }

    // Verify authentic relative jump-height hierarchy across tiers is preserved
    expect(jumpHeightByChar.get('SirOofie')!).toBeLessThan(jumpHeightByChar.get('Ogre')!);
    expect(jumpHeightByChar.get('Ogre')!).toBeLessThan(jumpHeightByChar.get('Fox')!);
    expect(jumpHeightByChar.get('Fox')!).toBeLessThan(jumpHeightByChar.get('Calcium')!);
    expect(jumpHeightByChar.get('Calcium')!).toBeLessThan(jumpHeightByChar.get('Birdo')!);
    expect(jumpHeightByChar.get('Birdo')!).toBeLessThan(jumpHeightByChar.get('Robinette')!);
    expect(jumpHeightByChar.get('Robinette')!).toBeCloseTo(jumpHeightByChar.get('Noelle')!, 5);
    expect(jumpHeightByChar.get('Noelle')!).toBeCloseTo(jumpHeightByChar.get('TonyMcZoom')!, 5);
  });

  it('grants full Jump Pad arc fall immunity without crouch-sliding and applies crisp non-bhop ground stop friction', () => {
    const flatTerrain = createFlatTestTerrain({ arenaRadius: 200 });
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 202, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    state.jumpPads = [
      { id: 301, pos: { x: 0, y: 0, z: 0 }, radius: 3.0, launchVy: JUMP_PAD_VY },
    ];
    state.player.pos = { x: 0, y: 0, z: 0 };
    state.player.vel = { x: 0, y: 0, z: 0 };
    state.player.grounded = true;

    const hpBefore = state.player.hp;
    const events: SimEvent[] = [];

    // 1. Launch off Jump Pad (vy = 24.0 m/s) and fall back to flat ground WITHOUT crouch-sliding
    state.tick += 1;
    stepPlayerPhysics(state, createEmptyInputFrame(), flatTerrain, events);
    expect(state.player.vel.y).toBeCloseTo(JUMP_PAD_VY, 4);
    expect(state.player.launchedByJumpPad).toBe(true);

    // Move slightly off pad horizontally while airborne so we land cleanly on flat ground
    state.player.pos.x = 12;
    let landedImpact = 0;
    for (let t = 0; t < 200; t++) {
      state.tick += 1;
      const prevLen = events.length;
      stepPlayerPhysics(state, createEmptyInputFrame(), flatTerrain, events);
      for (let i = prevLen; i < events.length; i++) {
        const ev = events[i]!;
        if (ev.type === 'player_land') landedImpact = ev.impactSpeed;
      }
      if (state.player.grounded) break;
    }

    expect(state.player.grounded).toBe(true);
    expect(landedImpact).toBeGreaterThan(FALL_DAMAGE_SPEED_THRESHOLD);
    expect(state.player.hp).toBe(hpBefore); // 0 fall damage from Jump Pad arc!
    expect(state.player.launchedByJumpPad).toBe(false); // Flag cleared on landing
    expect(events.filter((e) => e.type === 'player_fall_damage')).toHaveLength(0);

    // 2. Subsequent normal high fall (NOT from a Jump Pad) still takes normal fall damage
    state.player.pos = { x: 12, y: 0.4, z: 0 };
    state.player.vel = { x: 0, y: -(FALL_DAMAGE_SPEED_THRESHOLD + 8), z: 0 };
    state.player.peakFallSpeed = FALL_DAMAGE_SPEED_THRESHOLD + 8;
    state.player.grounded = false;
    state.tick += 1;
    stepPlayerPhysics(state, createEmptyInputFrame(), flatTerrain, events);
    expect(state.player.hp).toBeLessThan(hpBefore);
    expect(events.filter((e) => e.type === 'player_fall_damage')).toHaveLength(1);

    // 3. Deliberate ground stop (releasing WASD right after landing without buffering jump) stops crisply <= 5 ticks (0.10s)
    state.player.pos = { x: 30, y: 0, z: 0 };
    state.player.vel = { x: 0, y: 0, z: -11.0 };
    state.player.grounded = true;
    state.player.bhopTimer = BHOP_WINDOW_SEC; // Just landed, but NOT chaining a bhop!
    state.player.jumpBufferTimer = 0;

    for (let t = 0; t < 5; t++) {
      state.tick += 1;
      stepPlayerPhysics(state, createEmptyInputFrame(), flatTerrain, events);
    }
    expect(Math.hypot(state.player.vel.x, state.player.vel.z)).toBeLessThan(0.1);
  });

  it('computes pure camera rig with immediate liveYaw/livePitch, 12-step terrain pull-in, boss pullback, and darkness FOV squeeze', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 303, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    const prevPlayer = structuredClone(state.player);
    const currPlayer = structuredClone(state.player);
    prevPlayer.pos = { x: 0, y: 0, z: 0 };
    currPlayer.pos = { x: 10, y: 0, z: 0 };
    prevPlayer.yaw = 0;
    currPlayer.yaw = 0.2;

    // Immediate liveYaw/livePitch overrides sim yaw without 20ms interpolation lag while position interpolates smoothly
    const rig = computeCameraRig(prevPlayer, currPlayer, 0.5, DEFAULT_RENDER_SETTINGS, null, 0, 0, {
      liveYaw: 1.2,
      livePitch: -0.3,
    });
    expect(rig.forward.x).toBeCloseTo(-Math.sin(1.2) * Math.cos(-0.3), 5);
    expect(rig.forward.y).toBeCloseTo(Math.sin(-0.3), 5);
    // Look target uses smoothly interpolated position x = 5.0
    expect(rig.lookTarget.x).toBeCloseTo(5.0 + rig.forward.x * 4.0, 4);

    // Terrain raymarch pulls camera in and never clips below terrain wall
    const cliffBehindTerrain = createFlatTestTerrain({
      heightFn: (_x, z) => (z > 4 ? 12 : 0),
    });
    const cliffRig = computeCameraRig(
      currPlayer,
      currPlayer,
      1.0,
      DEFAULT_RENDER_SETTINGS,
      cliffBehindTerrain,
      0,
      0,
      { liveYaw: 0, livePitch: 0 },
    );
    expect(cliffRig.actualDistance).toBeLessThan(DEFAULT_RENDER_SETTINGS.cameraDistance);
    expect(cliffRig.position.y).toBeGreaterThanOrEqual(
      cliffBehindTerrain.sample(cliffRig.position.x, cliffRig.position.z).height + 0.65 - 1e-4,
    );

    // Darkness FOV squeeze + Boss pull-back
    const normalRig = computeCameraRig(currPlayer, currPlayer, 1.0, DEFAULT_RENDER_SETTINGS, null, 0, 0);
    const bossDarkRig = computeCameraRig(currPlayer, currPlayer, 1.0, DEFAULT_RENDER_SETTINGS, null, 0, 0, {
      darknessActive: true,
      bossArenaActive: true,
    });
    expect(bossDarkRig.fovDeg).toBeLessThan(normalRig.fovDeg);
    expect(bossDarkRig.actualDistance).toBeGreaterThan(normalRig.actualDistance);
  });
});

describe('All 4 biome terrains & zero-NaN guarantees', () => {
  it('validates Forest T1-3, Desert T1-3 + tornadoes, Graveyard 19x19 + 6 lamps + crypt, and FinalBossMap 11 pylons', () => {
    // 1. Forest T1-3
    for (const tier of [1, 2, 3] as MapTier[]) {
      const forest = createTerrainSampler('Forest', tier, 100 + tier);
      const cfg = FOREST_STAGE_PARAMS[tier];
      expect(forest.sampler.arenaRadius).toBe(cfg.arenaRadius);
      expect(forest.rails).toHaveLength(cfg.railCount);
      expect(forest.jumpPads).toHaveLength(cfg.jumpPadCount);
      expect(forest.worldBounds?.gridSize).toBe(cfg.gridSize);
      expect(forest.worldBounds?.cellScale).toBe(cfg.cellScale);
    }

    // 2. Desert T1-3 Perlin dunes + sampleDesertTornadoes + applyWindField
    for (const tier of [1, 2, 3] as MapTier[]) {
      const desert = createTerrainSampler('Desert', tier, 200 + tier);
      const params = DESERT_STAGE_PARAMS[tier];
      expect(desert.sampler.arenaRadius).toBe(params.arenaRadius);
      expect(desert.oasisSpots?.length).toBe(3);

      // Verify analytical normal agrees closely with finite-difference gradient
      const x = 42;
      const z = -28;
      const s = desert.sampler.sample(x, z);
      const eps = 0.05;
      const dhdx = (desert.sampler.sample(x + eps, z).height - desert.sampler.sample(x - eps, z).height) / (2 * eps);
      const dhdz = (desert.sampler.sample(x, z + eps).height - desert.sampler.sample(x, z - eps).height) / (2 * eps);
      const len = Math.hypot(dhdx, 1, dhdz);
      expect(s.normal.x).toBeCloseTo(-dhdx / len, 2);
      expect(s.normal.y).toBeCloseTo(1 / len, 2);
      expect(s.normal.z).toBeCloseTo(-dhdz / len, 2);
    }

    const desertT1 = createTerrainSampler('Desert', 1, 777);
    const windA = sampleDesertTornadoes(12.5, 777, desertT1.sampler.arenaRadius, desertT1.sampler);
    const windB = sampleDesertTornadoes(12.5, 777, desertT1.sampler.arenaRadius, desertT1.sampler);
    expect(windA).toEqual(windB);
    expect(windA.tornadoes.length).toBeGreaterThanOrEqual(3);

    // Place player inside first tornado vortex and confirm updraft + swirl impulse
    const eng = createSimEngine();
    const dState = eng.initRun({ seed: 777, characterId: 'TonyMcZoom', mapId: 'Desert', mapTier: 1 });
    const vortex = windA.tornadoes[0]!;
    dState.player.pos = { x: vortex.pos.x + 2, y: vortex.pos.y + 1, z: vortex.pos.z };
    dState.player.vel = { x: 0, y: 0, z: 0 };
    const wRes = applyWindField(dState.player, windA, FIXED_DT);
    expect(wRes.affected).toBe(true);
    expect(wRes.inVortex).toBe(true);
    expect(wRes.updraftDeltaVy).toBeGreaterThan(0);
    expect(dState.player.vel.y).toBeGreaterThan(0);

    // 3. Graveyard 19x19 + 6 darknessLampSpots + cryptEscapeZone pressure plates
    const graveyard = createTerrainSampler('Graveyard', 1, 303);
    expect(graveyard.worldBounds?.gridSize).toBe(GRAVEYARD_GRID_SIZE);
    expect(graveyard.worldBounds?.worldSpan).toBe(380);
    expect(graveyard.sampler.arenaRadius).toBe(185);
    expect(graveyard.darknessLampSpots).toHaveLength(6);
    expect(graveyard.cryptEscapeZone?.pressurePlates).toHaveLength(4);
    expect(graveyard.sampler.sample(0, 100).surfaceTag).toBe('crypt');
    expect(graveyard.sampler.sample(0, 0).surfaceTag).toBe('stone');

    // 4. FinalBossMap 11 pylonPositions
    const citadel = createTerrainSampler('FinalBossMap', 1, 404);
    expect(citadel.sampler.arenaRadius).toBe(115);
    expect(citadel.pylonPositions).toHaveLength(FINAL_BOSS_PYLON_COUNT);
    expect(citadel.rails).toHaveLength(4);
    expect(citadel.jumpPads).toHaveLength(6);

    // 5. Exhaustive zero-NaN sweep across all 4 biomes including NaN/Infinity edge queries
    const allMaps: MapId[] = ['Forest', 'Desert', 'Graveyard', 'FinalBossMap'];
    for (const mapId of allMaps) {
      const bundle = createTerrainSampler(mapId, 1, 555);
      assertAllFiniteNumbers(bundle.rails, `${mapId}.rails`);
      assertAllFiniteNumbers(bundle.jumpPads, `${mapId}.jumpPads`);
      assertAllFiniteNumbers(bundle.interactableSpots, `${mapId}.interactableSpots`);
      assertAllFiniteNumbers(bundle.bossArenaCenter, `${mapId}.bossArenaCenter`);

      for (let gx = -180; gx <= 180; gx += 30) {
        for (let gz = -180; gz <= 180; gz += 30) {
          const sample = bundle.sampler.sample(gx, gz);
          assertAllFiniteNumbers(sample, `${mapId}.sample(${gx},${gz})`);
        }
      }
      // NaN / Infinity safety
      const nanSample = bundle.sampler.sample(Number.NaN, Number.POSITIVE_INFINITY);
      assertAllFiniteNumbers(nanSample, `${mapId}.nanSample`);
      expect(nanSample.inBounds).toBe(false);
      expect(nanSample.surfaceTag).toBe('void');
    }
  });
});

describe('Sprint 5 Fix Wave Regressions (tunneling, rail clearance, kinetic fall safety, camera obstacles)', () => {
  it('prevents airborne ascending uphill floor tunneling on Desert T1 seed=111252 (Megachad WallHugger)', () => {
    const engine = createSimEngine();
    engine.initRun({
      seed: 111252,
      characterId: 'Megachad',
      mapId: 'Desert',
      mapTier: 1,
      shopLevels: { Weapons: 1, Tomes: 1, Refresh: 2, Skip: 2, Banish: 2, Toggler: 0 },
      poolFilter: { unlockAll: true, togglerOwned: false, disabledPoolIds: [] },
    });
    const terrain = engine.getTerrainSampler();

    let worstClearance = Infinity;
    for (let t = 1; t <= 480; t++) {
      const st = engine.getState();
      if (st.phase === 'game_over' || st.phase === 'victory') break;
      if (st.pendingOffer) {
        engine.applyDraftChoice(0);
        continue;
      }
      const p = st.player;
      const angle = (t * 0.009 + 111252 * 0.37) % (Math.PI * 2);
      const targetX = Math.cos(angle) * (terrain.arenaRadius + 15);
      const targetZ = Math.sin(angle) * (terrain.arenaRadius + 15);
      const yaw = Math.atan2(-(targetX - p.pos.x), -(targetZ - p.pos.z));
      const inp = createEmptyInputFrame(yaw, 0);
      inp.moveZ = 1;
      inp.moveX = Math.sin(t * 0.08) > 0 ? 0.65 : -0.65;
      inp.crouchSlide = t % 40 >= 15 && t % 40 < 30;
      inp.jumpPressed = t % 18 === 0;
      inp.jump = t % 18 < 6;
      inp.interactPressed = t % 25 === 0;
      inp.fireHeld = true;
      engine.step(inp);

      const after = engine.getState().player;
      const smp = terrain.sample(after.pos.x, after.pos.z);
      if (smp.inBounds) {
        const diff = after.pos.y - smp.height;
        if (diff < worstClearance) worstClearance = diff;
      }
    }

    expect(worstClearance).toBeGreaterThanOrEqual(-0.05);
    expect(engine.getState().summary.unstuckRecoveries).toBe(0);
  });

  it('guarantees every point along every grind rail clears terrain across plateau lips (seed=113386 Forest T2 & all biomes)', () => {
    const cases: Array<{ mapId: MapId; tier: MapTier; seed: number }> = [
      { mapId: 'Forest', tier: 2, seed: 113386 },
      { mapId: 'Forest', tier: 1, seed: 102425 },
      { mapId: 'Forest', tier: 3, seed: 111155 },
      { mapId: 'Desert', tier: 2, seed: 101261 },
      { mapId: 'Graveyard', tier: 1, seed: 67001 },
      { mapId: 'FinalBossMap', tier: 1, seed: 404 },
    ];

    for (const c of cases) {
      const bundle = createTerrainSampler(c.mapId, c.tier, c.seed);
      for (const rail of bundle.rails) {
        for (let step = 0; step <= 50; step++) {
          const t = step / 50;
          const pt = evaluateRailSpline(rail, t).pos;
          const groundH = bundle.sampler.sample(pt.x, pt.z).height;
          expect(
            pt.y - groundH,
            `${c.mapId} T${c.tier} seed=${c.seed} rail=${rail.id} t=${t.toFixed(2)} dipped below terrain clearance`,
          ).toBeGreaterThanOrEqual(1.0);
        }
      }
    }
  });

  it('grants safe kinetic landing after rail detach and Desert tornado updrafts while preserving normal cliff fall damage', () => {
    const flatTerrain = createFlatTestTerrain({ arenaRadius: 160 });
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 102425, characterId: 'Calcium', mapId: 'Forest', mapTier: 1 });
    state.rails = [
      {
        id: 5,
        points: [
          { x: 0, y: 12, z: 0 },
          { x: 0, y: 20, z: -40 },
        ],
        totalLength: Math.hypot(8, 40),
      },
    ];

    // 1. Attach to high uphill rail, jump off, and fall back to ground -> 0 fall damage
    const events: SimEvent[] = [];
    state.player.pos = { x: 0, y: 14, z: -10 };
    state.player.vel = { x: 0, y: -2, z: -15 };
    state.player.grounded = false;
    state.tick += 1;
    stepPlayerPhysics(state, createEmptyInputFrame(0, 0), flatTerrain, events);
    expect(state.player.railId).toBe(5);

    state.tick += 1;
    stepPlayerPhysics(state, { ...createEmptyInputFrame(0, 0), jump: true, jumpPressed: true }, flatTerrain, events);
    expect(state.player.railId).toBeNull();
    expect(state.player.launchedByJumpPad).toBe(true);

    const hpAfterDetach = state.player.hp;
    let landedAfterRail = false;
    for (let t = 0; t < 240 && !landedAfterRail; t++) {
      state.tick += 1;
      const evs: SimEvent[] = [];
      stepPlayerPhysics(state, createEmptyInputFrame(0, 0), flatTerrain, evs);
      if (evs.some((e) => e.type === 'player_land')) {
        landedAfterRail = true;
        expect(evs.some((e) => e.type === 'player_fall_damage')).toBe(false);
      }
    }
    expect(landedAfterRail).toBe(true);
    expect(state.player.hp).toBe(hpAfterDetach);
    expect(state.player.launchedByJumpPad).toBe(false);

    // 2. Desert tornado updraft launch -> safe landing with 0 fall damage
    const desertEng = createSimEngine();
    const dState = desertEng.initRun({ seed: 103589, characterId: 'Roberto', mapId: 'Desert', mapTier: 2 });
    const dTerrain = desertEng.getTerrainSampler();
    const field = sampleDesertTornadoes(10, 103589, dTerrain.arenaRadius, dTerrain);
    const v = field.tornadoes[0]!;
    dState.player.pos = { x: v.pos.x + 1.0, y: v.pos.y + 0.2, z: v.pos.z };
    dState.player.vel = { x: 0, y: 0, z: 0 };
    dState.player.grounded = true;
    applyWindField(dState.player, field, FIXED_DT);
    expect(dState.player.launchedByJumpPad).toBe(true);

    // Drop player at high fall speed from that tornado launch -> 0 fall damage
    const hpPreTornadoLand = dState.player.hp;
    dState.player.pos = { x: 0, y: 0.4, z: 0 };
    dState.player.vel = { x: 0, y: -36, z: 0 };
    dState.player.peakFallSpeed = 36;
    dState.player.grounded = false;
    dState.tick += 1;
    const tornadoLandEvs: SimEvent[] = [];
    stepPlayerPhysics(dState, createEmptyInputFrame(), flatTerrain, tornadoLandEvs);
    expect(dState.player.hp).toBe(hpPreTornadoLand);
    expect(tornadoLandEvs.some((e) => e.type === 'player_fall_damage')).toBe(false);
    expect(dState.player.launchedByJumpPad).toBe(false);

    // 3. Subsequent unassisted high cliff fall (no slide, no pad/rail/tornado) MUST still take authentic fall damage!
    dState.player.pos = { x: 10, y: 0.4, z: 0 };
    dState.player.vel = { x: 0, y: -(FALL_DAMAGE_SPEED_THRESHOLD + 9), z: 0 };
    dState.player.peakFallSpeed = FALL_DAMAGE_SPEED_THRESHOLD + 9;
    dState.player.grounded = false;
    dState.tick += 1;
    const cliffEvs: SimEvent[] = [];
    stepPlayerPhysics(dState, createEmptyInputFrame(), flatTerrain, cliffEvs);
    expect(dState.player.hp).toBeLessThan(hpPreTornadoLand);
    expect(cliffEvs.some((e) => e.type === 'player_fall_damage')).toBe(true);
  });

  it('does not grant tornado fall immunity to a player who keeps descending through the funnel', () => {
    const flatTerrain = createFlatTestTerrain({ arenaRadius: 160 });
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 103589, characterId: 'Roberto', mapId: 'Desert', mapTier: 2 });
    const terrain = engine.getTerrainSampler();
    const field = sampleDesertTornadoes(10, 103589, terrain.arenaRadius, terrain);
    const v = field.tornadoes[0]!;

    // Airborne at -30 m/s, falling into the tornado core: one updraft tick cannot reverse the fall
    state.player.pos = { x: v.pos.x + 1.0, y: v.pos.y + 4.0, z: v.pos.z };
    state.player.vel = { x: 0, y: -30, z: 0 };
    state.player.grounded = false;
    state.player.peakFallSpeed = 30;
    state.player.launchedByJumpPad = false;
    applyWindField(state.player, field, FIXED_DT);
    expect(state.player.vel.y).toBeLessThan(0);
    expect(state.player.launchedByJumpPad).toBe(false);
    // Peak fall speed only reflects the honestly braked descent, never an arbitrary 8 m/s cushion
    expect(state.player.peakFallSpeed).toBeCloseTo(-state.player.vel.y, 6);
    expect(state.player.peakFallSpeed).toBeGreaterThan(FALL_DAMAGE_SPEED_THRESHOLD);

    // Landing after that still applies authentic fall damage
    const hpBefore = state.player.hp;
    state.player.pos = { x: 0, y: 0.4, z: 0 };
    state.tick += 1;
    const evs: SimEvent[] = [];
    stepPlayerPhysics(state, createEmptyInputFrame(), flatTerrain, evs);
    expect(evs.some((e) => e.type === 'player_fall_damage')).toBe(true);
    expect(state.player.hp).toBeLessThan(hpBefore);
  });

  it('pulls 3rd-person camera in front of solid stone towers, rotated walls, and lateral near-plane cliffs', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 910, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    const player = state.player;
    player.pos = { x: 0, y: 0, z: 0 };
    player.vel = { x: 0, y: 0, z: 0 };

    // 1. Stone Castle Tower cylinder directly behind player (+Z at z=8, radius=4.55)
    const tower: CameraObstacleVolume = { x: 0, y: -0.35, z: 8.5, radius: 4.55, height: 14.3 };
    const towerRig = computeCameraRig(player, player, 1.0, DEFAULT_RENDER_SETTINGS, null, 0, 0, {
      liveYaw: 0, // looking -Z -> camera sits toward +Z
      livePitch: 0,
      cameraObstacles: [tower],
    });
    const distFromTowerCenter = Math.hypot(towerRig.position.x - tower.x, towerRig.position.z - tower.z);
    expect(towerRig.actualDistance).toBeLessThan(DEFAULT_RENDER_SETTINGS.cameraDistance);
    expect(distFromTowerCenter).toBeGreaterThan(tower.radius);

    // 2. Rotated Castle Wall oriented box behind player
    const rotY = Math.PI / 4;
    const wall: CameraObstacleVolume = {
      x: 0,
      y: -0.35,
      z: 6.0,
      radius: Math.hypot(6.15, 1.55),
      height: 7.3,
      halfX: 6.15,
      halfZ: 1.55,
      cosNegY: Math.cos(-rotY),
      sinNegY: Math.sin(-rotY),
    };
    const wallRig = computeCameraRig(player, player, 1.0, DEFAULT_RENDER_SETTINGS, null, 0, 0, {
      liveYaw: 0,
      livePitch: 0,
      cameraObstacles: [wall],
    });
    expect(wallRig.actualDistance).toBeLessThan(5.0);

    // 3. Steep lateral cliff wall immediately to the left of the camera's near-plane shoulder (x <= -0.45)
    const sideCliffTerrain = createFlatTestTerrain({
      heightFn: (x, z) => (x <= -0.4 && z >= 4.0 ? 9.0 : 0),
    });
    const sideRig = computeCameraRig(player, player, 1.0, DEFAULT_RENDER_SETTINGS, sideCliffTerrain, 0, 0, {
      liveYaw: 0,
      livePitch: 0,
    });
    expect(sideRig.actualDistance).toBeLessThan(5.0);
  });

  it('never leaves the 3rd-person camera inside a walk-through tower or pillar that contains the player pivot', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 911, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    const player = state.player;
    player.vel = { x: 0, y: 0, z: 0 };
    const flat = createFlatTestTerrain({ arenaRadius: 160 });

    const tower: CameraObstacleVolume = { x: 0, y: -0.35, z: 0, radius: 4.55, height: 14.3 };
    const pillar: CameraObstacleVolume = { x: 30, y: -0.35, z: 0, radius: 1.75, height: 11.2 };
    const insideVolume = (p: { x: number; y: number; z: number }, o: CameraObstacleVolume) =>
      p.y >= o.y && p.y <= o.y + o.height && Math.hypot(p.x - o.x, p.z - o.z) <= o.radius;

    const cases: Array<{ pos: { x: number; y: number; z: number }; o: CameraObstacleVolume }> = [
      { pos: { x: 0, y: 0, z: 0 }, o: tower }, // dead centre of the tower
      { pos: { x: 2.5, y: 0, z: 1.0 }, o: tower }, // off-centre near the wall
      { pos: { x: 30.4, y: 0, z: 0 }, o: pillar },
    ];
    for (const c of cases) {
      player.pos = { ...c.pos };
      for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 3]) {
        for (const pitch of [-0.6, 0, 0.5, 1.2]) {
          for (const terrain of [null, flat]) {
            const rig = computeCameraRig(player, player, 1.0, DEFAULT_RENDER_SETTINGS, terrain, 0.6, 0.37, {
              liveYaw: yaw,
              livePitch: pitch,
              cameraObstacles: [tower, pillar],
            });
            expect(Number.isFinite(rig.position.x + rig.position.y + rig.position.z)).toBe(true);
            expect(insideVolume(rig.position, c.o)).toBe(false);
          }
        }
      }
    }

    // Short camera distance with the pivot near a wall: forced back out past the far face, not left inside
    player.pos = { x: 0, y: 0, z: 0 };
    const shortRig = computeCameraRig(
      player,
      player,
      1.0,
      { ...DEFAULT_RENDER_SETTINGS, cameraDistance: 2.0 },
      flat,
      0,
      0,
      { liveYaw: 0, livePitch: 0, cameraObstacles: [tower] },
    );
    expect(insideVolume(shortRig.position, tower)).toBe(false);
  });

  it('never grants tornado fall immunity on the tick an updraft merely flips a descent into a rise', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 103589, characterId: 'Roberto', mapId: 'Desert', mapTier: 2 });
    const terrain = engine.getTerrainSampler();
    const field = sampleDesertTornadoes(10, 103589, terrain.arenaRadius, terrain);
    const v = field.tornadoes[0]!;
    // Dead centre of the eye: full-strength updraft for this tick
    const strength = Math.min(1.25, Math.max(0, v.intensity));
    const dvY = v.updraftStrength * strength * FIXED_DT;
    expect(strength).toBeGreaterThan(0.22);
    expect(dvY).toBeGreaterThan(0.02);

    // Already descending (vel.y < 0) but slowly enough that one updraft tick reverses it
    state.player.pos = { x: v.pos.x, y: v.pos.y + 2.0, z: v.pos.z };
    state.player.vel = { x: 0, y: -dvY * 0.5, z: 0 };
    state.player.grounded = false;
    state.player.peakFallSpeed = 24;
    state.player.launchedByJumpPad = false;
    applyWindField(state.player, field, FIXED_DT);
    expect(state.player.vel.y).toBeGreaterThan(0);
    expect(state.player.launchedByJumpPad).toBe(false);
    // Braked fall speed is clamped at zero, never negative
    expect(state.player.peakFallSpeed).toBeGreaterThanOrEqual(0);

    // A genuine lift (not descending at tick start, accelerated upward) still earns the safe landing
    applyWindField(state.player, field, FIXED_DT);
    expect(state.player.launchedByJumpPad).toBe(true);
    expect(state.player.peakFallSpeed).toBeLessThanOrEqual(8.0);
  });

  it('consumes updraft/pad fall immunity on descending steep-slope contact so it never leaks into a later fall', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 4471, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    const steep = createFlatTestTerrain({ arenaRadius: 200, heightFn: (x) => -3.0 * x });
    const flat = createFlatTestTerrain({ arenaRadius: 200 });
    const p = state.player;

    // Updraft-launched player comes down onto an unwalkable cliff face
    p.pos = { x: 4, y: steep.sample(4, 0).height - 0.02, z: 0 };
    p.vel = { x: 0, y: -2.0, z: 0 };
    p.grounded = false;
    p.isSliding = false;
    p.railId = null;
    p.peakFallSpeed = 30;
    p.launchedByJumpPad = true;
    state.tick += 1;
    stepPlayerPhysics(state, createEmptyInputFrame(), steep, []);
    expect(p.grounded).toBe(false);
    expect(p.launchedByJumpPad).toBe(false);
    // The protected arc's accrued fall speed is consumed with the immunity
    expect(p.peakFallSpeed).toBeLessThan(FALL_DAMAGE_SPEED_THRESHOLD);

    // A later, unrelated hard fall onto walkable ground takes honest fall damage
    p.pos = { x: 0, y: 0.4, z: 0 };
    p.vel = { x: 0, y: -30, z: 0 };
    p.peakFallSpeed = 30;
    const hpBefore = p.hp;
    state.tick += 1;
    const evs: SimEvent[] = [];
    stepPlayerPhysics(state, createEmptyInputFrame(), flat, evs);
    expect(evs.some((e) => e.type === 'player_fall_damage')).toBe(true);
    expect(p.hp).toBeLessThan(hpBefore);
  });

  it('keeps the 3rd-person camera out of every tower/pillar/wall shell when the pivot hugs or enters the volume', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 912, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    const player = state.player;
    player.vel = { x: 0, y: 0, z: 0 };
    const flat = createFlatTestTerrain({ arenaRadius: 160 });

    const tower: CameraObstacleVolume = { x: 0, y: 0, z: 0, radius: 4.55, height: 14.3 };
    const pillar: CameraObstacleVolume = { x: 10, y: 0, z: 0, radius: 1.0, height: 4.4 };
    const wall: CameraObstacleVolume = {
      x: -9,
      y: 0,
      z: 0,
      radius: Math.hypot(6.15, 1.55),
      height: 7.3,
      halfX: 6.15,
      halfZ: 1.55,
      cosNegY: 1,
      sinNegY: 0,
    };
    const rotY = 0.7;
    const rotatedWall: CameraObstacleVolume = {
      x: 0,
      y: 0,
      z: 13,
      radius: Math.hypot(6.15, 1.55),
      height: 7.3,
      halfX: 6.15,
      halfZ: 1.55,
      cosNegY: Math.cos(rotY),
      sinNegY: -Math.sin(rotY),
    };
    const obstacles = [tower, pillar, wall, rotatedWall];
    // Eye must stay >= 0.2 m clear of every shell: near plane (0.15 m) + ink outline hull (<= 0.06 m)
    const CLEARANCE = 0.2;
    const insideShell = (c: Vec3, o: CameraObstacleVolume, pad = CLEARANCE) => {
      if (c.y < o.y - pad || c.y > o.y + o.height + pad) return false;
      const dx = c.x - o.x;
      const dz = c.z - o.z;
      if (dx * dx + dz * dz > (o.radius + pad) * (o.radius + pad)) return false;
      if (o.halfX !== undefined && o.halfZ !== undefined && o.cosNegY !== undefined && o.sinNegY !== undefined) {
        const lx = dx * o.cosNegY + dz * o.sinNegY;
        const lz = -dx * o.sinNegY + dz * o.cosNegY;
        return Math.abs(lx) <= o.halfX + pad && Math.abs(lz) <= o.halfZ + pad;
      }
      return true;
    };

    let checked = 0;
    // Sweep the pivot across, around and just outside every shell (incl. backed against the walls)
    for (let px = -16; px <= 12; px += 0.7) {
      for (let pz = -5.5; pz <= 17.5; pz += 0.9) {
        player.pos = { x: px, y: 0, z: pz };
        for (let yaw = 0; yaw < Math.PI * 2; yaw += Math.PI / 4) {
          for (const pitch of [-1.3, -0.4, 0, 0.6, 1.3]) {
            for (const trauma of [0, 0.9]) {
              const rig = computeCameraRig(player, player, 1.0, DEFAULT_RENDER_SETTINGS, flat, trauma, 1.234, {
                liveYaw: yaw,
                livePitch: pitch,
                cameraObstacles: obstacles,
              });
              checked++;
              expect(Number.isFinite(rig.position.x + rig.position.y + rig.position.z)).toBe(true);
              for (const o of obstacles) {
                if (insideShell(rig.position, o)) {
                  throw new Error(
                    `camera inside shell at pivot (${px.toFixed(2)}, ${pz.toFixed(2)}) yaw=${yaw.toFixed(2)} pitch=${pitch} trauma=${trauma}`,
                  );
                }
              }
              expect(rig.position.y).toBeGreaterThanOrEqual(0.48 - 1e-6);
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(10000);

    // Backed flush against the wall's +Z face looking away from it (the reported 0.55 m clamp case)
    player.pos = { x: -9, y: 0, z: 1.65 };
    const flushRig = computeCameraRig(player, player, 1.0, DEFAULT_RENDER_SETTINGS, flat, 0, 0, {
      liveYaw: Math.PI,
      livePitch: 0,
      cameraObstacles: obstacles,
    });
    expect(insideShell(flushRig.position, wall)).toBe(false);
  });
});

// ============================================================================
// SPRINT 6A REGRESSIONS — PACING, SPAWN TEMPO, STRAGGLER RECYCLING & MAGNETISM
// ============================================================================

describe('Sprint 6A Pacing, Spawn Tempo & Straggler Recycling', () => {
  it('recycles distant non-boss stragglers forward during high-speed slides while leaving bosses untouched', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 61001, characterId: 'Calcium', mapId: 'Desert', mapTier: 1 });

    // Place 5 trash stragglers far behind the player (>85m) plus a stage boss at 95m
    const stragglerOldIds: number[] = [];
    for (let i = 0; i < 5; i++) {
      const id = engine.spawnEnemy('Mummy', {
        x: state.player.pos.x + 88 + i * 3,
        y: state.player.pos.y,
        z: state.player.pos.z + 20,
      });
      stragglerOldIds.push(id);
    }
    const bossId = engine.spawnEnemy(
      'Pharaoh1',
      {
        x: state.player.pos.x + 95,
        y: state.player.pos.y,
        z: state.player.pos.z - 15,
      },
      'stage_boss',
    );

    // Simulate a fast downhill slide away from the stragglers across the 5 Hz recycle sweep
    state.player.vel.x = -22;
    state.player.vel.z = 0;
    for (let t = 0; t < 12; t++) {
      const inp = createEmptyInputFrame(Math.PI * 0.5, 0);
      inp.moveZ = 1;
      inp.crouchSlide = true;
      engine.step(inp);
    }

    const post = engine.getState();
    const mummies = post.enemies.filter((e) => e.enemyId === 'Mummy' && e.hp > 0);
    expect(mummies.length).toBeGreaterThanOrEqual(5);

    // All previously stranded mummies must have been recycled with fresh IDs into the active combat perimeter
    for (const oldId of stragglerOldIds) {
      expect(post.enemies.some((e) => e.id === oldId)).toBe(false);
    }
    for (const m of mummies) {
      const d = Math.hypot(m.pos.x - post.player.pos.x, m.pos.z - post.player.pos.z);
      expect(d).toBeGreaterThanOrEqual(14.0);
      expect(d).toBeLessThan(75.0);
    }

    // Stage boss must remain intact (same ID, never warped by straggler recycling)
    const boss = post.enemies.find((e) => e.id === bossId);
    expect(boss).toBeDefined();
    expect(Math.hypot(boss!.pos.x - post.player.pos.x, boss!.pos.z - post.player.pos.z)).toBeGreaterThan(75);
  });

  it('spawns an immediate fair starter pack with zero face-spawns even near arena edges', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 61002, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    const arenaR = engine.getTerrainSampler().arenaRadius;

    // Teleport player right near the circular arena wall to verify edge-clamping never collapses spawns onto player
    engine.teleportPlayer({ x: arenaR - 8, y: 0, z: 0 });

    let starterSpawns = 0;
    let minSpawnDist = Infinity;
    for (let t = 0; t < 150; t++) {
      const evs = engine.step(createEmptyInputFrame(0, 0));
      const cur = engine.getState();
      for (const ev of evs) {
        if (ev.type === 'enemy_spawn') {
          starterSpawns += 1;
          const d = Math.hypot(ev.pos.x - cur.player.pos.x, ev.pos.z - cur.player.pos.z);
          if (d < minSpawnDist) minSpawnDist = d;
        }
      }
      if (t === 20) {
        // Starter engagement pack must already be live by 0.4s (zero dead air)
        expect(starterSpawns).toBeGreaterThanOrEqual(5);
      }
    }

    expect(starterSpawns).toBeGreaterThanOrEqual(7);
    expect(minSpawnDist).toBeGreaterThanOrEqual(14.0);
  });

  it('delivers snappy early combat pacing (1st kill <= 5s, Lv.2 <= 22s, sightline interactables <= 32m)', () => {
    const engine = createSimEngine();
    const init = engine.initRun({ seed: 61003, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });

    // Starter sightline objectives (Pot, ChargeShrine, Chest) must sit within readable range on frame 0
    const distToNearest = (kind: string): number => {
      let best = Infinity;
      for (const it of init.interactables) {
        if (it.kind !== kind) continue;
        const d = Math.hypot(it.pos.x - init.player.pos.x, it.pos.z - init.player.pos.z);
        if (d < best) best = d;
      }
      return best;
    };
    expect(distToNearest('Pot')).toBeLessThanOrEqual(26);
    expect(distToNearest('ChargeShrine')).toBeLessThanOrEqual(30);
    expect(distToNearest('Chest')).toBeLessThanOrEqual(32);

    let firstKillSec: number | null = null;
    let lv2Sec: number | null = null;

    // Real non-god-mode opening loop (30s): actively collect nearby XP and engage enemies
    for (let step = 0; step < 1500; step++) {
      while (engine.getState().pendingOffer !== null) {
        engine.applyDraftChoice(0);
      }
      const st = engine.getState();
      if (st.player.dead) break;

      const p = st.player;
      let tx = p.pos.x;
      let tz = p.pos.z - 10;
      const nearPk = st.pickups.find(
        (pk) => Math.hypot(pk.pos.x - p.pos.x, pk.pos.z - p.pos.z) < 20,
      );
      const nearEnemy = st.enemies.find((e) => e.hp > 0);
      if (nearPk) {
        tx = nearPk.pos.x;
        tz = nearPk.pos.z;
      } else if (nearEnemy) {
        const d = Math.hypot(nearEnemy.pos.x - p.pos.x, nearEnemy.pos.z - p.pos.z);
        if (d < 6) {
          tx = p.pos.x - (nearEnemy.pos.x - p.pos.x);
          tz = p.pos.z - (nearEnemy.pos.z - p.pos.z);
        } else {
          tx = nearEnemy.pos.x;
          tz = nearEnemy.pos.z;
        }
      }

      const yaw = Math.atan2(-(tx - p.pos.x), -(tz - p.pos.z));
      const inp = createEmptyInputFrame(yaw, 0);
      inp.moveZ = 1;
      const evs = engine.step(inp);
      const post = engine.getState();
      for (const ev of evs) {
        if (ev.type === 'enemy_kill' && firstKillSec === null) firstKillSec = post.simTimeSec;
        if (ev.type === 'player_level_up' && ev.level >= 2 && lv2Sec === null) lv2Sec = post.simTimeSec;
      }
      if (firstKillSec !== null && lv2Sec !== null) break;
    }

    expect(firstKillSec).not.toBeNull();
    expect(firstKillSec!).toBeLessThanOrEqual(5.0);
    expect(lv2Sec).not.toBeNull();
    expect(lv2Sec!).toBeLessThanOrEqual(22.0);
  });

  it('pulls magnetized XP gems faster than a 22 m/s sliding player so pickups never trail forever', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 61004, characterId: 'Calcium', mapId: 'Desert', mapTier: 1 });
    state.pickups.push({
      id: state.nextEntityId++,
      kind: 'xp_small',
      pos: { x: state.player.pos.x, y: state.player.pos.y + 0.5, z: state.player.pos.z + 4.5 },
      vel: { x: 0, y: 0, z: 0 },
      value: 10,
      magnetized: true,
      ageSec: 0.1,
    });

    const xpBefore = state.player.xp;
    for (let t = 0; t < 25; t++) {
      state.player.vel.z = -22; // sustained 22 m/s slide directly away from gem
      const inp = createEmptyInputFrame(0, 0);
      inp.moveZ = 1;
      inp.crouchSlide = true;
      engine.step(inp);
      if (engine.getState().player.xp > xpBefore) break;
    }

    expect(engine.getState().player.xp).toBeGreaterThanOrEqual(xpBefore + 10);
  });
});
