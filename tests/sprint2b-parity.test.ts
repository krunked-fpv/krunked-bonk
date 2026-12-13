import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DARKNESS_LAMP_CHARGE_DURATION_SEC,
  FIXED_DT,
  SAVE_STORAGE_KEY,
  createEmptyInputFrame,
  type RunPoolFilterConfig,
} from '../src/contracts/index';
import {
  GAME_CATALOG,
  STAGE_TIMELINES,
  TOGGLER_MIN_ACTIVE_ITEMS,
  TOGGLER_MIN_ACTIVE_TOMES,
  TOGGLER_MIN_ACTIVE_WEAPONS,
  WEAPON_UPGRADE_POOLS,
  getShopUpgradeById,
} from '../src/data/index';
import { createSaveManager, sanitizeSaveData, type StorageLike } from '../src/app/SaveManager';
import { DRAFT_INPUT_GRACE_MS, KeyboardMouseDriver } from '../src/input/KeyboardMouseDriver';
import {
  BASE_TORNADO_VISUAL_RADIUS,
  computeDesertTornadoVisualState,
} from '../src/render/TerrainMeshBuilder';
import { stepBigBobEncounter } from '../src/sim/bosses';
import { applyDamageToEnemy } from '../src/sim/damage';
import { createSimEngine } from '../src/sim/engine';
import { createRngCallback } from '../src/sim/prng';
import {
  generateLevelUpOffer,
  generateMoaiItemOffer,
  generateShadyGuyOffer,
  resolveActiveRunPools,
  rollWeaponUpgradesFromPool,
} from '../src/sim/progression';
import { getContinuousPoolForTime } from '../src/sim/spawner';
import {
  createTerrainSampler,
  sampleDesertTornadoes,
  sampleTerrainHeight,
} from '../src/sim/terrain';
import { handleEnemyDeath } from '../src/sim/weapons';
import {
  normalizeDarknessLampProgress,
  resolveStolenPylonDisplayNumber,
} from '../src/ui/HudOverlay';

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

describe('Sprint 2B Deliverable 1: Desert Tornado Visuals 1:1 Sim Parity', () => {
  it('maps sampleDesertTornadoes (3 and 4 vortex seeds) 1:1 to visual positions, count, and radius', () => {
    const seeds = [101, 102, 204, 305, 408];
    const observedCounts = new Set<number>();

    for (const seed of seeds) {
      const bundle = createTerrainSampler('Desert', 1, seed);
      const terrain = bundle.sampler;

      for (const simTimeSec of [0, 12.5, 47.2, 118.8]) {
        const field = sampleDesertTornadoes(simTimeSec, seed, terrain.arenaRadius, terrain);
        expect(field.tornadoes.length).toBeGreaterThanOrEqual(3);
        expect(field.tornadoes.length).toBeLessThanOrEqual(4);
        observedCounts.add(field.tornadoes.length);

        const visuals = field.tornadoes.map((v) => computeDesertTornadoVisualState(v));
        expect(visuals).toHaveLength(field.tornadoes.length);

        for (let i = 0; i < field.tornadoes.length; i++) {
          const simV = field.tornadoes[i]!;
          const vis = visuals[i]!;
          expect(vis.id).toBe(simV.id);
          expect(vis.x).toBeCloseTo(simV.pos.x, 6);
          expect(vis.y).toBeCloseTo(simV.pos.y, 6);
          expect(vis.z).toBeCloseTo(simV.pos.z, 6);
          expect(vis.radius).toBeCloseTo(simV.radius, 6);
          expect(vis.scaleXZ).toBeCloseTo(simV.radius / BASE_TORNADO_VISUAL_RADIUS, 6);
          expect(vis.spinDir).toBe(simV.spinDir);
        }
      }
    }

    // Confirm both 3-tornado and 4-tornado Desert seeds are covered cleanly
    expect(observedCounts.has(3)).toBe(true);
    expect(observedCounts.has(4)).toBe(true);
  });
});

describe('Sprint 2B Deliverable 2: Graveyard Crypt Escape & Big Bob Darkness Lamps', () => {
  it('gates Graveyard BossSpawner behind CryptKey + 4 Crypt Escape pressure plates, spawns lamps at darknessLampSpots, and normalizes HUD lamp progress', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 2201, characterId: 'Vlad', mapId: 'Graveyard', mapTier: 1 });
    const terrain = engine.getTerrainSampler();

    expect(state.cryptUnlocked).toBe(false);
    expect(state.cryptPressurePlates).toHaveLength(4);
    expect(terrain.darknessLampSpots?.length).toBe(6);

    // 1. Sealed BossSpawner blocks summoning before Crypt Escape
    const altar = state.interactables.find((it) => it.kind === 'BossSpawner')!;
    expect(altar).toBeDefined();
    engine.teleportPlayer(altar.pos);
    engine.step({ ...createEmptyInputFrame(), interactPressed: true });
    expect(state.stageBossId).toBeNull();
    expect(altar.used).toBe(false);

    // 2. Kill GhostGrave4 -> drop & pick up CryptKey (must NOT immediately unlock Crypt)
    const garyId = engine.spawnEnemy('GhostGrave4', {
      x: state.player.pos.x + 2,
      y: state.player.pos.y,
      z: state.player.pos.z,
    });
    const gary = state.enemies.find((e) => e.id === garyId)!;
    const rng = createRngCallback(state);
    const killEvents: ReturnType<typeof engine.step> = [];
    applyDamageToEnemy(
      state,
      GAME_CATALOG,
      gary,
      { baseDamage: gary.maxHp * 3, element: 'Holy', procCoefficient: 1 },
      rng,
      killEvents,
      { onEnemyKilled: (k, ex, wid) => handleEnemyDeath(state, GAME_CATALOG, k, ex, wid, rng, killEvents) },
    );

    const keyPickup = state.pickups.find((p) => p.kind === 'crypt_key')!;
    expect(keyPickup).toBeDefined();
    engine.teleportPlayer(keyPickup.pos);
    for (let t = 0; t < 20 && !state.player.hasCryptKey; t++) {
      while (state.phase === 'level_up') engine.applyDraftChoice(0);
      engine.step(createEmptyInputFrame());
    }
    while (state.phase === 'level_up') engine.applyDraftChoice(0);
    expect(state.player.hasCryptKey).toBe(true);
    expect(state.cryptUnlocked).toBe(false);

    // Still sealed with 0/4 plates activated
    engine.teleportPlayer(altar.pos);
    engine.step({ ...createEmptyInputFrame(), interactPressed: true });
    expect(state.stageBossId).toBeNull();

    // 3. Step on all 4 Crypt Escape pressure plates -> unseals Crypt
    for (let i = 0; i < state.cryptPressurePlates.length; i++) {
      const plate = state.cryptPressurePlates[i]!;
      engine.teleportPlayer(plate.pos);
      engine.step(createEmptyInputFrame());
      expect(plate.activated).toBe(true);
      if (i < state.cryptPressurePlates.length - 1) {
        expect(state.cryptEscapeActive).toBe(true);
        expect(state.cryptUnlocked).toBe(false);
      }
    }
    expect(state.cryptUnlocked).toBe(true);
    expect(state.cryptEscapeActive).toBe(false);

    // 4. Unsealed BossSpawner summons Big Bob -> Darkness Phase spawns lamps at terrain.darknessLampSpots
    engine.teleportPlayer(altar.pos);
    engine.step({ ...createEmptyInputFrame(), interactPressed: true });
    const bob = state.enemies.find((e) => e.enemyId === 'GhostKing')!;
    expect(bob).toBeDefined();

    bob.hp = Math.round(bob.maxHp * 0.78);
    stepBigBobEncounter(state, bob, terrain, FIXED_DT, createRngCallback(state));
    expect(state.darknessActive).toBe(true);
    expect(state.darknessLamps).toHaveLength(terrain.darknessLampSpots!.length);

    for (let i = 0; i < terrain.darknessLampSpots!.length; i++) {
      const spot = terrain.darknessLampSpots![i]!;
      const lamp = state.darknessLamps[i]!;
      expect(lamp.pos.x).toBeCloseTo(spot.x, 3);
      expect(lamp.pos.z).toBeCloseTo(spot.z, 3);
      expect(lamp.chargeDurationSec).toBe(DARKNESS_LAMP_CHARGE_DURATION_SEC);
    }

    // 5. HUD progress normalization: 1.0s out of 2.5s MUST equal 0.40 (40%), NOT 1.0 (100%)
    const testLamp = state.darknessLamps[0]!;
    testLamp.chargeProgress = 1.0;
    expect(normalizeDarknessLampProgress(testLamp)).toBeCloseTo(0.4, 5);
    testLamp.chargeProgress = 2.5;
    expect(normalizeDarknessLampProgress(testLamp)).toBeCloseTo(1.0, 5);
  });
});

describe('Sprint 2B Deliverable 3: CageKey + Monke Cage Encounter & Dead Flag Cleanup', () => {
  it('drops CageKey in Forest, unlocks Monke Cage (and grants bonus chest + buff if Monke already unlocked), with zero hasBossKey dead flag', () => {
    const engine = createSimEngine();
    const state = engine.initRun({
      seed: 3301,
      characterId: 'Fox',
      mapId: 'Forest',
      mapTier: 1,
      unlockedCharacters: ['Fox', 'SirOofie', 'Calcium', 'Megachad'],
    });

    // Dead hasBossKey flag is completely gone; replaced with active hasCageKey
    expect('hasBossKey' in state.player).toBe(false);
    expect(state.player.hasCageKey).toBe(false);

    const cage = state.interactables.find((it) => it.kind === 'Chest' && it.variant === 'monke_cage')!;
    expect(cage).toBeDefined();
    expect(cage.costGold).toBe(0);

    // Interacting without CageKey stays locked
    engine.teleportPlayer(cage.pos);
    engine.step({ ...createEmptyInputFrame(), interactPressed: true });
    expect(cage.used).toBe(false);
    expect(state.monkeCageOpened).toBe(false);

    // Slaying a Forest Elite deterministically drops cage_key
    const eliteId = engine.spawnEnemy(
      'GoblinStrong',
      { x: state.player.pos.x + 2, y: state.player.pos.y, z: state.player.pos.z },
      'elite',
    );
    const elite = state.enemies.find((e) => e.id === eliteId)!;
    const rng = createRngCallback(state);
    const evs: ReturnType<typeof engine.step> = [];
    applyDamageToEnemy(
      state,
      GAME_CATALOG,
      elite,
      { baseDamage: elite.maxHp * 3, element: 'Fire', procCoefficient: 1 },
      rng,
      evs,
      { onEnemyKilled: (k, ex, wid) => handleEnemyDeath(state, GAME_CATALOG, k, ex, wid, rng, evs) },
    );

    const cageKeyPickup = state.pickups.find((p) => p.kind === 'cage_key')!;
    expect(cageKeyPickup).toBeDefined();
    engine.teleportPlayer(cageKeyPickup.pos);
    for (let t = 0; t < 20 && !state.player.hasCageKey; t++) {
      while (state.phase === 'level_up') engine.applyDraftChoice(0);
      engine.step(createEmptyInputFrame());
    }
    while (state.phase === 'level_up') engine.applyDraftChoice(0);
    expect(state.player.hasCageKey).toBe(true);
    expect(state.player.items.some((it) => it.itemId === 'CageKey')).toBe(true);

    // Unlocking the Monke Cage emits interactable_used(variant: 'monke_cage')
    engine.teleportPlayer(cage.pos);
    const unlockEvs = engine.step({ ...createEmptyInputFrame(), interactPressed: true });
    expect(cage.used).toBe(true);
    expect(state.monkeCageOpened).toBe(true);
    expect(unlockEvs.some((e) => e.type === 'interactable_used' && e.variant === 'monke_cage')).toBe(true);

    // Second run with Monke already unlocked -> spawns grounded bonus free chest + Jungle Blessing buff
    const state2 = engine.initRun({
      seed: 3302,
      characterId: 'Fox',
      mapId: 'Forest',
      mapTier: 1,
      unlockedCharacters: ['Fox', 'Monke'],
    });
    state2.player.hasCageKey = true;
    const cage2 = state2.interactables.find((it) => it.kind === 'Chest' && it.variant === 'monke_cage')!;
    const freeChestsBefore = state2.interactables.filter((it) => it.kind === 'Chest' && it.variant === 'free').length;
    engine.teleportPlayer(cage2.pos);
    engine.step({ ...createEmptyInputFrame(), interactPressed: true });
    const freeChestsAfter = state2.interactables.filter((it) => it.kind === 'Chest' && it.variant === 'free');
    expect(freeChestsAfter.length).toBe(freeChestsBefore + 1);
    const bonusChest = freeChestsAfter[freeChestsAfter.length - 1]!;
    expect(bonusChest.pos.y).toBeCloseTo(
      sampleTerrainHeight(engine.getTerrainSampler(), bonusChest.pos.x, bonusChest.pos.z),
      3,
    );
    expect(state2.player.buffs.some((b) => b.id.startsWith('monke_cage_blessing:'))).toBe(true);
  });
});

describe('Sprint 2B Deliverable 4: Meta Shop Toggler Pool UI, Save Migration & Pool Filtering', () => {
  it('migrates legacy saves cleanly without disabledPoolIds, enforces safe Toggler minimum floors, and filters progression rolls', () => {
    // 1. Legacy SaveData migration without disabledPoolIds
    const legacyRaw = {
      version: 1,
      silver: 120,
      unlockedCharacters: ['Fox', 'SirOofie', 'Calcium', 'Megachad'],
      unlockedMaps: ['Forest'],
      shopLevels: { Toggler: 1 },
    };
    const migrated = sanitizeSaveData(legacyRaw);
    expect(migrated.recovered).toBe(false);
    expect(migrated.data.disabledPoolIds).toEqual([]);
    expect(migrated.data.settings.autoFireAimWeapons).toBe(false);

    // 2. SaveManager Toggler ownership & minimum active floor enforcement
    const storage = new MemoryStorage();
    const mgr = createSaveManager({ storage });
    expect(mgr.togglePoolEntry('WeaponBone', 'weapon', GAME_CATALOG).reason).toBe('toggler_not_owned');

    mgr.addSilver(100);
    expect(mgr.purchaseShopUpgrade(getShopUpgradeById('Toggler')!).ok).toBe(true);

    const defaultWeapons = GAME_CATALOG.weapons.filter((w) => w.unlockedByDefault).map((w) => w.id);
    expect(defaultWeapons.length).toBeGreaterThan(TOGGLER_MIN_ACTIVE_WEAPONS);

    // Disable down to exact floor -> allowed; attempting 1 more -> rejected!
    let disabledCount = 0;
    for (const wid of defaultWeapons) {
      const res = mgr.togglePoolEntry(wid, 'weapon', GAME_CATALOG);
      if (res.ok) disabledCount += 1;
    }
    expect(defaultWeapons.length - disabledCount).toBe(TOGGLER_MIN_ACTIVE_WEAPONS);
    expect(mgr.getData().disabledPoolIds).toHaveLength(disabledCount);

    // Persists across reload
    const reloaded = createSaveManager({ storage });
    expect(reloaded.getData().disabledPoolIds).toEqual(mgr.getData().disabledPoolIds);

    // 3. Progression pool filtering respects unlock state, Toggler disabledPoolIds, minimum floor, and unlockAll bypass
    const disabledWeapon = defaultWeapons[0]!;
    const lockedWeapon = GAME_CATALOG.weapons.find((w) => !w.unlockedByDefault)!;
    const lockedTome = GAME_CATALOG.tomes.find((t) => !t.unlockedByDefault)!;
    const defaultItems = GAME_CATALOG.items.filter((it) => !it.isQuestItem && it.unlockedByDefault);

    const filter: RunPoolFilterConfig = {
      unlockedWeapons: [],
      unlockedTomes: [],
      unlockedItems: [],
      disabledPoolIds: [disabledWeapon, defaultItems[0]!.id],
      togglerOwned: true,
      unlockAll: false,
    };

    const resolved = resolveActiveRunPools(GAME_CATALOG, filter);
    expect(resolved.weapons.has(disabledWeapon)).toBe(false);
    expect(resolved.weapons.has(lockedWeapon.id)).toBe(false);
    expect(resolved.tomes.has(lockedTome.id)).toBe(false);
    expect(resolved.items.has(defaultItems[0]!.id)).toBe(false);

    // Even if every unlocked ID is disabled externally, resolveActiveRunPools enforces safe minimum floors
    const allDisabledFilter: RunPoolFilterConfig = {
      unlockedWeapons: [],
      unlockedTomes: [],
      unlockedItems: [],
      disabledPoolIds: [
        ...GAME_CATALOG.weapons.map((w) => w.id),
        ...GAME_CATALOG.tomes.map((t) => t.id),
        ...GAME_CATALOG.items.map((it) => it.id),
      ],
      togglerOwned: true,
      unlockAll: false,
    };
    const safePools = resolveActiveRunPools(GAME_CATALOG, allDisabledFilter);
    expect(safePools.weapons.size).toBeGreaterThanOrEqual(TOGGLER_MIN_ACTIVE_WEAPONS);
    expect(safePools.tomes.size).toBeGreaterThanOrEqual(TOGGLER_MIN_ACTIVE_TOMES);
    expect(safePools.items.size).toBeGreaterThanOrEqual(TOGGLER_MIN_ACTIVE_ITEMS);

    // Unlock All bypass exposes locked content while still respecting explicit Toggler disabled IDs
    const unlockAllPools = resolveActiveRunPools(GAME_CATALOG, {
      ...filter,
      unlockAll: true,
    });
    expect(unlockAllPools.weapons.has(lockedWeapon.id)).toBe(true);
    expect(unlockAllPools.tomes.has(lockedTome.id)).toBe(true);
    expect(unlockAllPools.weapons.has(disabledWeapon)).toBe(false);

    // Verify LevelUp, Moai, and ShadyGuy drafts NEVER roll locked or toggled-off entries
    const engine = createSimEngine();
    const runState = engine.initRun({
      seed: 4401,
      characterId: 'Fox',
      mapId: 'Forest',
      mapTier: 1,
      poolFilter: filter,
    });
    const rng = createRngCallback(runState);
    for (let i = 0; i < 20; i++) {
      const lvl = generateLevelUpOffer(runState, GAME_CATALOG, rng, undefined, null, filter);
      for (const ch of lvl.choices) {
        if (ch.category === 'weapon' && ch.nextLevel === 1) {
          expect(ch.refId).not.toBe(disabledWeapon);
          expect(ch.refId).not.toBe(lockedWeapon.id);
        }
        if (ch.category === 'tome' && ch.nextLevel === 1) {
          expect(ch.refId).not.toBe(lockedTome.id);
        }
      }
      const moai = generateMoaiItemOffer(runState, GAME_CATALOG, rng, filter);
      for (const ch of moai.choices) {
        expect(ch.refId).not.toBe(defaultItems[0]!.id);
      }
      const shady = generateShadyGuyOffer(runState, GAME_CATALOG, rng, undefined, filter);
      for (const ch of shady.choices) {
        expect(ch.refId).not.toBe(defaultItems[0]!.id);
      }
    }
  });
});

describe('Sprint 2B Deliverables 5 & 6: Keybinds, F9 Click-Bleed Guard & HUD Weapon/Pylon Parity', () => {
  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalElement = globalThis.Element;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow });
    }
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
    }
    if (originalElement === undefined) {
      delete (globalThis as Record<string, unknown>).Element;
    } else {
      Object.defineProperty(globalThis, 'Element', { configurable: true, value: originalElement });
    }
  });

  it('binds Tab/M to mapTogglePressed, P/Esc to pause, V/F5 to cameraToggle (no C collision), and blocks F9 drawer click-bleed', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const addListener = (type: string, fn: (ev: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const removeListener = (type: string, fn: (ev: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    };
    const emit = (type: string, ev: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        fn({ preventDefault: () => {}, ...ev });
      }
    };

    let pointerLockCount = 0;
    let exitLockCount = 0;
    let lockedEl: unknown = null;

    class FakeElement {
      constructor(public readonly insideDrawer: boolean) {}
      closest(selector: string): FakeElement | null {
        if (this.insideDrawer && selector.includes('data-kb-debug-drawer')) return this;
        return null;
      }
    }

    const fakeTarget = {
      addEventListener: addListener,
      removeEventListener: removeListener,
      requestPointerLock: () => {
        pointerLockCount += 1;
        lockedEl = fakeTarget;
      },
    } as unknown as HTMLElement;

    Object.defineProperty(globalThis, 'Element', { configurable: true, value: FakeElement });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { addEventListener: addListener, removeEventListener: removeListener },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        addEventListener: addListener,
        removeEventListener: removeListener,
        get pointerLockElement() {
          return lockedEl;
        },
        exitPointerLock: () => {
          exitLockCount += 1;
          lockedEl = null;
        },
      },
    });

    const driver = new KeyboardMouseDriver();
    driver.attach(fakeTarget);
    driver.poll(0.02, 'playing');

    // Tab and KeyM both trigger mapTogglePressed (NOT cameraTogglePressed)
    emit('keydown', { code: 'Tab', repeat: false });
    let res = driver.poll(0.02, 'playing');
    expect(res.mapTogglePressed).toBe(true);
    expect(res.cameraTogglePressed).toBe(false);
    emit('keyup', { code: 'Tab' });

    emit('keydown', { code: 'KeyM', repeat: false });
    res = driver.poll(0.02, 'playing');
    expect(res.mapTogglePressed).toBe(true);
    emit('keyup', { code: 'KeyM' });

    // KeyV and F5 trigger cameraTogglePressed; KeyC triggers crouchSlide ONLY (zero collision!)
    emit('keydown', { code: 'KeyV', repeat: false });
    res = driver.poll(0.02, 'playing');
    expect(res.cameraTogglePressed).toBe(true);
    emit('keyup', { code: 'KeyV' });

    emit('keydown', { code: 'KeyC', repeat: false });
    res = driver.poll(0.02, 'playing');
    expect(res.crouchSlide).toBe(true);
    expect(res.cameraTogglePressed).toBe(false);
    emit('keyup', { code: 'KeyC' });

    // KeyP and Escape trigger pausePressed in playing; KeyP pushes uiAction 'pause' in paused
    emit('keydown', { code: 'KeyP', repeat: false });
    res = driver.poll(0.02, 'playing');
    expect(res.pausePressed).toBe(true);
    emit('keyup', { code: 'KeyP' });

    driver.poll(0.02, 'paused');
    emit('keydown', { code: 'KeyP', repeat: false });
    res = driver.poll(0.02, 'paused');
    expect(res.uiActions).toContain('pause');
    expect(res.pausePressed).toBe(false);
    emit('keyup', { code: 'KeyP' });

    // Return to playing and verify F9 drawer guard blocks pointer lock & LMB bleed
    driver.poll(0.02, 'playing');
    lockedEl = fakeTarget;
    driver.setDebugDrawerOpen(true);
    expect(exitLockCount).toBe(1);
    expect(lockedEl).toBeNull();

    const drawerBtn = new FakeElement(true);
    emit('mousedown', { button: 0, target: drawerBtn });
    emit('pointerdown', { pointerType: 'mouse', button: 0, target: drawerBtn });
    res = driver.poll(0.02, 'playing');
    expect(pointerLockCount).toBe(0);
    expect(res.fireHeld).toBe(false);
    expect(driver.isLmbHeld()).toBe(false);

    // Close F9 drawer -> unlocked mousemove suppresses off-screen drift until re-locked;
    // clicking viewport re-locks immediately on frame 1 without sticking fireHeld, then locked look works!
    driver.setDebugDrawerOpen(false);
    emit('mousemove', { movementX: 20, movementY: -10, clientX: 520, clientY: 350, target: new FakeElement(false) });
    res = driver.poll(0.02, 'playing');
    expect(res.lookDeltaYaw).toBe(0);
    expect(res.lookDeltaPitch).toBe(0);

    // Clicking viewport re-locks on frame 1 without sticking fireHeld
    emit('pointerdown', { type: 'pointerdown', pointerType: 'mouse', button: 0, target: new FakeElement(false) });
    expect(pointerLockCount).toBe(1);
    expect(lockedEl).toBe(fakeTarget);
    res = driver.poll(0.02, 'playing');
    expect(res.fireHeld).toBe(false);
    expect(driver.isLmbHeld()).toBe(false);

    // Frame-1 locked mouse move immediately yields live look delta!
    emit('mousemove', { movementX: 20, movementY: -10, clientX: 520, clientY: 350, target: new FakeElement(false) });
    res = driver.poll(0.02, 'playing');
    expect(res.lookDeltaYaw).not.toBe(0);
    expect(res.lookDeltaPitch).not.toBe(0);

    driver.detach();
  });

  it('requests pointer lock with unadjustedMovement + safe fallback, catches Promise rejections, and re-arms back-to-back Level-Up grace', async () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const addListener = (type: string, fn: (ev: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const removeListener = (type: string, fn: (ev: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    };
    const emit = (type: string, ev: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        fn({ preventDefault: () => {}, ...ev });
      }
    };

    let lockedEl: unknown = null;
    const calls: Array<unknown> = [];
    let mode: 'ok' | 'sync-throw' | 'async-not-supported' | 'async-security' = 'ok';

    const fakeCanvas = {
      requestPointerLock: (opts?: { unadjustedMovement?: boolean }) => {
        calls.push(opts ?? null);
        if (opts?.unadjustedMovement) {
          if (mode === 'sync-throw') {
            throw new TypeError('unadjustedMovement unsupported');
          }
          if (mode === 'async-not-supported') {
            const err = new Error('not supported');
            err.name = 'NotSupportedError';
            return Promise.reject(err);
          }
          if (mode === 'async-security') {
            const err = new Error('cooldown');
            err.name = 'SecurityError';
            return Promise.reject(err);
          }
        }
        lockedEl = fakeCanvas;
        return Promise.resolve();
      },
    } as unknown as HTMLElement;

    const fakeHost = {
      addEventListener: addListener,
      removeEventListener: removeListener,
    } as unknown as HTMLElement;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { addEventListener: addListener, removeEventListener: removeListener },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        addEventListener: addListener,
        removeEventListener: removeListener,
        get pointerLockElement() {
          return lockedEl;
        },
        exitPointerLock: () => {
          lockedEl = null;
        },
      },
    });

    let clock = 1000;
    const driver = new KeyboardMouseDriver(() => clock);
    let lastLockCb: boolean | null = null;
    driver.setOnPointerLockChange((locked) => {
      lastLockCb = locked;
    });
    driver.attach(fakeHost);
    driver.setPointerLockTarget(fakeCanvas);
    driver.poll(0.02, 'playing');

    // 1. Prefers { unadjustedMovement: true } on the canvas target
    mode = 'ok';
    driver.requestPointerLock();
    expect(calls).toEqual([{ unadjustedMovement: true }]);
    expect(driver.isPointerLocked()).toBe(true);

    // pointerlockchange unlock clears held buttons and notifies listener
    lockedEl = null;
    emit('pointerlockchange', {});
    expect(lastLockCb).toBe(false);
    expect(driver.isLmbHeld()).toBe(false);

    // 2. Synchronous throw on options falls back immediately to plain requestPointerLock()
    calls.length = 0;
    mode = 'sync-throw';
    driver.requestPointerLock();
    expect(calls).toEqual([{ unadjustedMovement: true }, null]);
    expect(driver.isPointerLocked()).toBe(true);

    // 3. Async NotSupportedError rejection falls back silently to plain requestPointerLock()
    lockedEl = null;
    calls.length = 0;
    mode = 'async-not-supported';
    driver.requestPointerLock();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([{ unadjustedMovement: true }, null]);
    expect(driver.isPointerLocked()).toBe(true);

    // 4. Async SecurityError rejection is swallowed silently without a redundant retry
    lockedEl = null;
    calls.length = 0;
    mode = 'async-security';
    driver.requestPointerLock();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([{ unadjustedMovement: true }]);
    expect(driver.isPointerLocked()).toBe(false);

    // 5. F9 drawer open prevents pointer lock requests completely
    calls.length = 0;
    mode = 'ok';
    driver.setDebugDrawerOpen(true);
    driver.requestPointerLock();
    expect(calls).toEqual([]);
    driver.setDebugDrawerOpen(false);

    // 6. Back-to-back Level-Up grace re-arm on keyboard (forceRearm = true and playing -> level_up)
    expect(driver.notifyPhase('level_up')).toBe(true);
    clock += DRAFT_INPUT_GRACE_MS;
    emit('keydown', { code: 'Space', repeat: false });
    expect(driver.poll(0.02, 'level_up').uiActions).toEqual(['confirm']);

    // Back-to-back Level-Up immediately replaces previous Level-Up while Space is still held
    expect(driver.notifyPhase('level_up', true)).toBe(true);
    clock += 50;
    emit('keydown', { code: 'Space', repeat: true });
    emit('keydown', { code: 'Digit1', repeat: false });
    let res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual([]);
    expect(res.draftChoiceIndex).toBeNull();
    emit('keyup', { code: 'Digit1' });
    emit('keyup', { code: 'Space' });

    // Once the re-armed 350ms window finishes, fresh input works cleanly
    clock += DRAFT_INPUT_GRACE_MS;
    emit('keydown', { code: 'Space', repeat: false });
    res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual(['confirm']);
    emit('keyup', { code: 'Space' });

    driver.detach();
  });

  it('gives the Level-Up draft an input grace: held D auto-repeat and an immediate Space cannot move focus or confirm', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const addListener = (type: string, fn: (ev: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const removeListener = (type: string, fn: (ev: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    };
    const emit = (type: string, ev: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        fn({ preventDefault: () => {}, ...ev });
      }
    };
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { addEventListener: addListener, removeEventListener: removeListener },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { addEventListener: addListener, removeEventListener: removeListener, pointerLockElement: null },
    });

    let clock = 1000;
    const driver = new KeyboardMouseDriver(() => clock);
    driver.attach({ addEventListener: addListener, removeEventListener: removeListener } as unknown as HTMLElement);
    driver.poll(0.02, 'playing');

    // Player is strafing right (D held) when the Level-Up modal opens
    emit('keydown', { code: 'KeyD', repeat: false });
    let res = driver.poll(0.02, 'playing');
    expect(res.moveX).toBe(1);

    res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual([]);

    // Held-D auto-repeat and a fresh Space jump-mash inside the grace window are ignored
    clock += 50;
    emit('keydown', { code: 'KeyD', repeat: true });
    emit('keydown', { code: 'Space', repeat: false });
    emit('keydown', { code: 'Digit2', repeat: false });
    res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual([]);
    expect(res.draftChoiceIndex).toBeNull();
    emit('keyup', { code: 'Space' });
    emit('keyup', { code: 'Digit2' });

    // After the grace window, D auto-repeat still stays quarantined until D is released
    clock += DRAFT_INPUT_GRACE_MS;
    emit('keydown', { code: 'KeyD', repeat: true });
    res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual([]);

    // Deliberate fresh input after the grace window works normally
    emit('keyup', { code: 'KeyD' });
    emit('keydown', { code: 'KeyD', repeat: false });
    emit('keydown', { code: 'Space', repeat: false });
    res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual(['right', 'confirm']);

    driver.detach();
  });

  it('starts the draft grace at the modal-open hook and suppresses nav/confirm auto-repeat inside drafts', () => {
    const listeners = new Map<string, Set<(ev: unknown) => void>>();
    const addListener = (type: string, fn: (ev: unknown) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    };
    const removeListener = (type: string, fn: (ev: unknown) => void) => {
      listeners.get(type)?.delete(fn);
    };
    const emit = (type: string, ev: Record<string, unknown>) => {
      for (const fn of listeners.get(type) ?? []) {
        fn({ preventDefault: () => {}, ...ev });
      }
    };
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { addEventListener: addListener, removeEventListener: removeListener },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: { addEventListener: addListener, removeEventListener: removeListener, pointerLockElement: null },
    });

    let clock = 5000;
    const driver = new KeyboardMouseDriver(() => clock);
    driver.attach({ addEventListener: addListener, removeEventListener: removeListener } as unknown as HTMLElement);
    driver.poll(0.02, 'playing');

    // The sim opens Level-Up mid-frame; the GameApp phase hook fires before the next poll
    expect(driver.notifyPhase('level_up')).toBe(true);
    expect(driver.notifyPhase('level_up')).toBe(false); // idempotent

    // Frame-1 Space / D / Digit presses land BEFORE any poll: all inside the grace window
    clock += 16;
    emit('keydown', { code: 'Space', repeat: false });
    emit('keydown', { code: 'KeyD', repeat: false });
    emit('keydown', { code: 'Digit1', repeat: false });
    let res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual([]);
    expect(res.draftChoiceIndex).toBeNull();
    expect(res.jump).toBe(false);
    emit('keyup', { code: 'Space' });
    emit('keyup', { code: 'KeyD' });
    emit('keyup', { code: 'Digit1' });

    // Grace boundary: still blocked 1 ms before, accepted from the boundary on
    clock = 5000 + DRAFT_INPUT_GRACE_MS - 1;
    emit('keydown', { code: 'KeyD', repeat: false });
    emit('keyup', { code: 'KeyD' });
    expect(driver.poll(0.02, 'level_up').uiActions).toEqual([]);
    clock = 5000 + DRAFT_INPUT_GRACE_MS;

    // After grace: one physical D press = one focus step; held auto-repeat never sweeps the cards
    emit('keydown', { code: 'KeyD', repeat: false });
    emit('keydown', { code: 'KeyD', repeat: true });
    emit('keydown', { code: 'KeyD', repeat: true });
    emit('keydown', { code: 'ArrowRight', repeat: false });
    emit('keydown', { code: 'ArrowRight', repeat: true });
    res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual(['right', 'right']);
    emit('keyup', { code: 'KeyD' });
    emit('keyup', { code: 'ArrowRight' });

    // Confirm auto-repeat is ignored too: one Enter press confirms exactly once
    emit('keydown', { code: 'Enter', repeat: false });
    emit('keydown', { code: 'Enter', repeat: true });
    res = driver.poll(0.02, 'level_up');
    expect(res.uiActions).toEqual(['confirm']);
    emit('keyup', { code: 'Enter' });

    // Encounter modals (chest) get the same fresh grace after returning to gameplay
    driver.poll(0.02, 'playing');
    emit('keydown', { code: 'Space', repeat: false }); // jumping when the chest opens
    expect(driver.notifyPhase('chest_open')).toBe(true);
    emit('keydown', { code: 'Space', repeat: true });
    emit('keydown', { code: 'Enter', repeat: false });
    res = driver.poll(0.02, 'chest_open');
    expect(res.uiActions).toEqual([]);

    // Outside drafts (e.g. settings sliders), directional auto-repeat still scrubs
    emit('keyup', { code: 'Space' });
    emit('keyup', { code: 'Enter' });
    driver.poll(0.02, 'settings');
    emit('keydown', { code: 'ArrowLeft', repeat: false });
    emit('keydown', { code: 'ArrowLeft', repeat: true });
    res = driver.poll(0.02, 'settings');
    expect(res.uiActions).toEqual(['left', 'left']);

    driver.detach();
  });

  it('resolves stolen weapon lock badges to 1-based pylon index (P#1..P#11), never raw entity ID (P#70)', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 5501, characterId: 'Fox', mapId: 'FinalBossMap', mapTier: 1 });
    // Artificially verify high entity IDs map cleanly to 1-based pylon display index
    const pylon0 = state.pylons[0]!;
    const pylon2 = state.pylons[2]!;
    pylon0.id = 70;
    pylon2.id = 72;

    expect(resolveStolenPylonDisplayNumber(state, 70)).toBe(1);
    expect(resolveStolenPylonDisplayNumber(state, 72)).toBe(3);
  });
});

describe('Sprint 2B Deliverable 7: Weapon Upgrade Pools, Manual-Aim, 52/52 Enemies & Grounded Chests', () => {
  it('rolls per-level weapon upgrades from WEAPON_UPGRADE_POOLS and applies bonuses to weapon combat stats', () => {
    const engine = createSimEngine();
    const state = engine.initRun({ seed: 7701, characterId: 'Fox', mapId: 'Forest', mapTier: 1 });
    const weaponId = state.player.weapons[0]!.weaponId;
    expect(WEAPON_UPGRADE_POOLS[weaponId]?.length).toBeGreaterThan(0);

    const rng = createRngCallback(state);
    const rolls = rollWeaponUpgradesFromPool(weaponId, 'Epic', false, rng);
    expect(rolls.length).toBe(2);
    for (const r of rolls) {
      expect(WEAPON_UPGRADE_POOLS[weaponId]!.some((opt) => opt.stat === r.stat)).toBe(true);
    }

    // Apply a level-up weapon upgrade with explicit multi-stat rolls and verify projectile count + damage increase
    state.pendingOffer = {
      source: 'level_up',
      title: 'TEST UPGRADE',
      choices: [
        {
          index: 0,
          category: 'weapon',
          refId: weaponId,
          displayName: 'Firestaff',
          description: 'Multi-stat test',
          rarity: 'Epic',
          nextLevel: 2,
          upgradeRolls: [
            { stat: 'DamageMultiplier', mode: 'flat', delta: 5, label: '+5 Base Damage' },
            { stat: 'ProjectileCount', mode: 'flat', delta: 2, label: '+2 Projectile' },
          ],
        },
      ],
      canReroll: false,
      canBanish: false,
      canSkip: false,
    };
    state.phase = 'level_up';
    engine.applyDraftChoice(0);

    const slot = state.player.weapons[0]!;
    expect(slot.level).toBe(2);
    expect(slot.upgradeBonuses?.damage).toBe(5);
    expect(slot.upgradeBonuses?.projectiles).toBe(2);

    // Fire the upgraded weapon and confirm +2 projectiles were spawned!
    slot.cooldownTimer = 0;
    engine.spawnEnemy('Goblin', { x: state.player.pos.x, y: state.player.pos.y, z: state.player.pos.z - 8 });
    engine.step(createEmptyInputFrame());
    const projs = state.projectiles.filter((p) => p.weaponId === weaponId);
    expect(projs.length).toBeGreaterThanOrEqual(3);
  });

  it('respects manual-aim fireHeld on WeaponSniper and WeaponShotgun with responsive autoFireAimWeapons fallback', () => {
    const engine = createSimEngine();
    for (const wid of ['WeaponSniper', 'WeaponShotgun'] as const) {
      const state = engine.initRun({
        seed: 7702,
        characterId: 'Fox',
        mapId: 'Forest',
        mapTier: 1,
        autoFireAimWeapons: false,
      });
      state.player.weapons = [{ ...state.player.weapons[0]!, weaponId: wid, cooldownTimer: 0 }];
      engine.spawnEnemy('Goblin', { x: state.player.pos.x, y: state.player.pos.y, z: state.player.pos.z - 8 });

      // Without fireHeld and with autoFireAimWeapons = false -> holds fire
      engine.step({ ...createEmptyInputFrame(0, 0), fireHeld: false });
      expect(state.projectiles.filter((p) => p.weaponId === wid)).toHaveLength(0);

      // With fireHeld = true -> fires along crosshair lookYaw (-PI/2 => +X)
      state.player.weapons[0]!.cooldownTimer = 0;
      engine.step({ ...createEmptyInputFrame(-Math.PI / 2, 0), fireHeld: true });
      const manualProjs = state.projectiles.filter((p) => p.weaponId === wid);
      expect(manualProjs.length).toBeGreaterThan(0);
      expect(manualProjs[0]!.vel.x).toBeGreaterThan(10);

      // With autoFireAimWeapons = true and fireHeld = false -> auto-fires at enemy in range
      state.projectiles.length = 0;
      state.player.weapons[0]!.cooldownTimer = 0;
      engine.setAutoFireAimWeapons(true);
      engine.step({ ...createEmptyInputFrame(Math.PI, 0), fireHeld: false });
      const autoProjs = state.projectiles.filter((p) => p.weaponId === wid);
      expect(autoProjs.length).toBeGreaterThan(0);
    }
  });

  it('clamps Roberto passive and TomeHoarder spawned free chests onto exact terrain height', () => {
    const engine = createSimEngine();

    // 1. Roberto passive Hoarder chest (even while player is airborne high above terrain!)
    const robState = engine.initRun({ seed: 7703, characterId: 'Roberto', mapId: 'Desert', mapTier: 1 });
    const robTerrain = engine.getTerrainSampler();
    robState.player.pos.y += 28; // airborne high above dunes
    robState.player.passiveMeter = 0.999;
    const beforeRob = robState.interactables.length;
    for (let t = 0; t < 5; t++) {
      engine.step(createEmptyInputFrame());
    }
    const spawnedRob = robState.interactables.slice(beforeRob).find((it) => it.kind === 'Chest' && it.variant === 'free');
    expect(spawnedRob).toBeDefined();
    expect(spawnedRob!.pos.y).toBeCloseTo(
      sampleTerrainHeight(robTerrain, spawnedRob!.pos.x, spawnedRob!.pos.z),
      3,
    );

    // 2. TomeHoarder free chest (even while player is airborne high above terrain!)
    const hoarderState = engine.initRun({ seed: 7704, characterId: 'Fox', mapId: 'Desert', mapTier: 1 });
    const hoarderTerrain = engine.getTerrainSampler();
    hoarderState.player.pos.y += 30;
    const beforeHoarder = hoarderState.interactables.length;
    hoarderState.pendingOffer = {
      source: 'level_up',
      title: 'HOARDER',
      choices: [
        {
          index: 0,
          category: 'tome',
          refId: 'TomeHoarder',
          displayName: 'Hoarder Tome',
          description: 'Free chest',
          rarity: 'Rare',
          nextLevel: 1,
        },
      ],
      canReroll: false,
      canBanish: false,
      canSkip: false,
    };
    hoarderState.phase = 'level_up';
    engine.applyDraftChoice(0);
    const spawnedHoarder = hoarderState.interactables
      .slice(beforeHoarder)
      .find((it) => it.kind === 'Chest' && it.variant === 'free');
    expect(spawnedHoarder).toBeDefined();
    expect(spawnedHoarder!.pos.y).toBeCloseTo(
      sampleTerrainHeight(hoarderTerrain, spawnedHoarder!.pos.x, spawnedHoarder!.pos.z),
      3,
    );
  });

  it('includes all 52/52 catalog enemies (including Bandit, Bush, FrogBlue, FrogRed) across gameplay spawn tables', () => {
    const engine = createSimEngine();
    const reachable = new Set<string>();

    // 1. Stage bosses, crypt bosses, and final swarm bosses from MAPS
    for (const m of GAME_CATALOG.maps) {
      for (const bid of Object.values(m.stageBossIds)) {
        if (bid) reachable.add(bid);
      }
      if (m.cryptBossId) reachable.add(m.cryptBossId);
      if (m.finalSwarmBossId) reachable.add(m.finalSwarmBossId);
    }

    // 2. Scripted timeline events across all maps
    for (const events of Object.values(STAGE_TIMELINES)) {
      for (const ev of events) {
        for (const eid of ev.enemyIds) reachable.add(eid);
      }
    }

    // 3. Continuous spawn pools across all biomes and minute brackets (including Final Swarm overtime)
    for (const mapId of ['Forest', 'Desert', 'Graveyard'] as const) {
      const st = engine.initRun({ seed: 7705, characterId: 'Fox', mapId, mapTier: 1 });
      for (const timeSec of [30, 150, 270, 450, 720]) {
        st.simTimeSec = timeSec;
        st.finalSwarmActive = false;
        for (const eid of getContinuousPoolForTime(st)) reachable.add(eid);
      }
      st.finalSwarmActive = true;
      for (const overtime of [10, 40, 80]) {
        st.simTimeSec = st.stageDurationSec + overtime;
        for (const eid of getContinuousPoolForTime(st)) reachable.add(eid);
      }
    }

    const missing = GAME_CATALOG.enemies.map((e) => e.id).filter((id) => !reachable.has(id));
    expect(missing).toEqual([]);
    expect(reachable.size).toBe(52);
  });

  it('constrains desktop HUD loadout width so 5-8 FinalBoss weapon slots wrap instead of overlapping the Boss HP bar', () => {
    const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8');
    const loadoutMatch = css.match(/\.kb-hud-loadout\s*\{([^}]*)\}/);
    expect(loadoutMatch).not.toBeNull();
    const loadoutRule = loadoutMatch![1]!;
    expect(loadoutRule).toMatch(/max-width:\s*min\(204px,\s*calc\(50vw - 276px\)\)/);

    // At 1280px desktop width: loadout right edge <= 12 + 204 = 216px, centered Boss bar left edge = (1280 - 520) / 2 = 380px
    const topCenterMatch = css.match(/\.kb-hud-top-center\s*\{([^}]*)\}/);
    expect(topCenterMatch).not.toBeNull();
    expect(topCenterMatch![1]!).toMatch(/width:\s*min\(520px,\s*calc\(100vw - 460px\)\)/);
  });
});
