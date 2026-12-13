import type {
  ChallengeDef,
  EnemyDef,
  EnemyRole,
  EnemyState,
  GameCatalog,
  ITerrainSampler,
  SimEvent,
  SimState,
  Vec3,
} from '../contracts/index';
import { getEnemyById } from '../data/enemies';
import { STAGE_TIMELINES } from '../data/maps';
import { ensureFinalBossPylonsInitialized } from './bosses';
import { dispatchItemTrigger } from './items';

const MAX_NORMAL_ENEMIES = 180;
const MAX_SWARM_ENEMIES = 240;

export interface MinuteScaling {
  hpScale: number;
  dmgScale: number;
  spdScale: number;
}

/**
 * Escalating minute-based enemy pacing: snappy early HP that scales superlinearly
 * (+28%/min + 5.5% * min^2) so late-game demands real build synergy, +12% Dmg/min,
 * and +5% Spd/min, scaled by map tier, player Difficulty stat, and challenge modifiers.
 */
export function computeMinuteScaling(
  state: Readonly<SimState>,
  challenge?: ChallengeDef | null,
): MinuteScaling {
  const minutes = Math.max(0, state.simTimeSec / 60);
  const tierHpMult = 1 + (state.mapTier - 1) * 0.65;
  const tierDmgMult = 1 + (state.mapTier - 1) * 0.35;
  const diffStat = Math.max(0, state.player.stats.Difficulty);
  const diffMult = Math.max(0.5, state.difficultyMultiplier * (1 + diffStat));

  const chalHp = challenge?.rules.enemyHpMultiplier ?? 1;
  const chalDmg = challenge?.rules.enemyDamageMultiplier ?? 1;
  const chalSpd = challenge?.rules.speedMultiplier ?? 1;

  return {
    hpScale: (1 + 0.28 * minutes + 0.055 * minutes * minutes) * tierHpMult * diffMult * chalHp,
    dmgScale: (1 + 0.12 * minutes) * tierDmgMult * (1 + diffStat * 0.5) * chalDmg,
    spdScale: Math.min(2.2, (1 + 0.05 * minutes) * chalSpd),
  };
}

interface SpawnRingOptions {
  forwardBias?: number;
  minSafeDist?: number;
  coneHalfAngleRad?: number;
  /** Optional minimum angular offset from exact heading so high-speed slides don't slam headfirst into spawns */
  avoidCenterHalfAngleRad?: number;
}

function getPlayerHeadingAngleXZ(state: Readonly<SimState>): number {
  const vx = state.player.vel.x;
  const vz = state.player.vel.z;
  if (vx * vx + vz * vz > 3.5 * 3.5) {
    return Math.atan2(vz, vx);
  }
  // Right-handed camera forward is (-sin(yaw), -cos(yaw))
  return Math.atan2(-Math.cos(state.player.yaw), -Math.sin(state.player.yaw));
}

function chooseSpawnRingPosition(
  state: Readonly<SimState>,
  terrain: ITerrainSampler,
  rng: () => number,
  minDist: number,
  maxDist: number,
  opts?: SpawnRingOptions,
): Vec3 {
  const forwardBias = opts?.forwardBias ?? 0;
  const coneHalf = opts?.coneHalfAngleRad ?? 1.65;
  const minSafe = Math.max(12, opts?.minSafeDist ?? Math.min(minDist, 15.0));
  const minSafeSq = minSafe * minSafe;

  let baseAngle: number;
  if (forwardBias > 0 && rng() < forwardBias) {
    const avoidCenter = opts?.avoidCenterHalfAngleRad ?? 0;
    if (avoidCenter > 0 && avoidCenter < coneHalf) {
      const side = rng() < 0.5 ? -1 : 1;
      const offset = avoidCenter + rng() * (coneHalf - avoidCenter);
      baseAngle = getPlayerHeadingAngleXZ(state) + side * offset;
    } else {
      baseAngle = getPlayerHeadingAngleXZ(state) + (rng() * 2 - 1) * coneHalf;
    }
  } else {
    baseAngle = rng() * Math.PI * 2;
  }
  const dist = minDist + rng() * Math.max(1, maxDist - minDist);

  let bestPos: Vec3 | null = null;
  let bestDistSq = -1;

  for (let attempt = 0; attempt < 8; attempt++) {
    const angle = baseAngle + attempt * (Math.PI * 0.25);
    const raw: Vec3 = {
      x: state.player.pos.x + Math.cos(angle) * dist,
      y: state.player.pos.y,
      z: state.player.pos.z + Math.sin(angle) * dist,
    };
    const clamped = terrain.clampToArena(raw, 4);
    const dx = clamped.x - state.player.pos.x;
    const dz = clamped.z - state.player.pos.z;
    const dSq = dx * dx + dz * dz;
    if (dSq >= minSafeSq) {
      const sample = terrain.sample(clamped.x, clamped.z);
      return { x: clamped.x, y: sample.height, z: clamped.z };
    }
    if (dSq > bestDistSq) {
      bestDistSq = dSq;
      bestPos = clamped;
    }
  }

  const fallback = bestPos ?? terrain.clampToArena(state.player.pos, 4);
  const sample = terrain.sample(fallback.x, fallback.z);
  return { x: fallback.x, y: sample.height, z: fallback.z };
}

function getStarterPackEnemyIds(mapId: SimState['mapId']): readonly string[] {
  if (mapId === 'Desert') {
    return ['Mummy', 'Tumblebone', 'Mummy', 'Wisp', 'SkeletonDusty'];
  }
  if (mapId === 'Graveyard') {
    return ['Ghost', 'Zombie', 'Ghost', 'Head', 'Zombie'];
  }
  return ['Goblin', 'Slime', 'Goblin', 'Slime', 'Bee'];
}

const STRAGGLER_RECYCLE_DIST_BASE = 75;
const STRAGGLER_RECYCLE_DIST_FAST_BEHIND = 56;
const STRAGGLER_FAST_SPEED_THRESHOLD = 13.0;
const MAX_STRAGGLER_RECYCLES_PER_SWEEP = 8;

/**
 * Deterministically recycles distant non-boss straggler enemies left behind during
 * high-speed crouch-slides or rail-grinds forward onto the player's perimeter.
 * Reassigns a fresh entity ID so renderers never stretch-interpolate recycled mobs
 * across the screen and no extra elite_spawn SFX fires.
 */
function recycleDistantStragglers(
  state: SimState,
  catalog: Readonly<GameCatalog>,
  terrain: ITerrainSampler,
  rng: () => number,
): void {
  if (state.mapId === 'FinalBossMap' || state.enemies.length === 0) return;

  const p = state.player;
  const pSpeed = Math.hypot(p.vel.x, p.vel.z);
  const isFast = pSpeed >= STRAGGLER_FAST_SPEED_THRESHOLD;
  const moveDirX = isFast ? p.vel.x / pSpeed : 0;
  const moveDirZ = isFast ? p.vel.z / pSpeed : 0;
  const baseCutoffSq = STRAGGLER_RECYCLE_DIST_BASE * STRAGGLER_RECYCLE_DIST_BASE;
  const fastBehindCutoffSq = STRAGGLER_RECYCLE_DIST_FAST_BEHIND * STRAGGLER_RECYCLE_DIST_FAST_BEHIND;

  let recycled = 0;
  for (let i = 0; i < state.enemies.length && recycled < MAX_STRAGGLER_RECYCLES_PER_SWEEP; i++) {
    const e = state.enemies[i];
    if (
      e.hp <= 0 ||
      e.isBoss ||
      e.role === 'miniboss' ||
      e.role === 'stage_boss' ||
      e.role === 'crypt_boss' ||
      e.role === 'final_boss' ||
      e.enemyId === 'GhostInvincible'
    ) {
      continue;
    }

    const dx = e.pos.x - p.pos.x;
    const dz = e.pos.z - p.pos.z;
    const dSq = dx * dx + dz * dz;
    if (dSq < fastBehindCutoffSq) continue;

    let shouldRecycle = dSq >= baseCutoffSq;
    if (!shouldRecycle && isFast) {
      const dist = Math.sqrt(dSq);
      const forwardDot = (dx * moveDirX + dz * moveDirZ) / dist;
      if (forwardDot < -0.15) {
        shouldRecycle = true;
      }
    }
    if (!shouldRecycle) continue;

    const def = catalog.enemies.find((d) => d.id === e.enemyId) ?? getEnemyById(e.enemyId);
    const nextRing = chooseSpawnRingPosition(state, terrain, rng, 24, 36, {
      forwardBias: 0.85,
      coneHalfAngleRad: 1.5,
      avoidCenterHalfAngleRad: isFast ? 0.45 : 0.2,
      minSafeDist: 18.0,
    });
    const nextY = def?.isFlying ? nextRing.y + 1.6 : nextRing.y;

    e.id = state.nextEntityId++;
    e.pos.x = nextRing.x;
    e.pos.y = nextY;
    e.pos.z = nextRing.z;
    e.prevPos.x = nextRing.x;
    e.prevPos.y = nextY;
    e.prevPos.z = nextRing.z;
    e.vel.x = 0;
    e.vel.y = 0;
    e.vel.z = 0;
    e.yaw = Math.atan2(p.pos.x - nextRing.x, p.pos.z - nextRing.z);
    e.attackTimer = Math.max(e.attackTimer, 0.55);
    recycled += 1;
  }
}

export interface SpawnEnemyOptions {
  pos?: Vec3;
  roleOverride?: EnemyRole;
  isElite?: boolean;
  challenge?: ChallengeDef | null;
}

/**
 * Spawns a single enemy entity from catalog with minute/tier/elite scaling and emits `enemy_spawn`.
 */
export function spawnEnemyEntity(
  state: SimState,
  catalog: Readonly<GameCatalog>,
  enemyId: string,
  terrain: ITerrainSampler,
  rng: () => number,
  events: SimEvent[],
  opts?: SpawnEnemyOptions,
): EnemyState | null {
  const def: EnemyDef | undefined =
    catalog.enemies.find((e) => e.id === enemyId) ?? getEnemyById(enemyId);
  if (!def) return null;

  const scaling = computeMinuteScaling(state, opts?.challenge);
  const role: EnemyRole = opts?.roleOverride ?? def.role;
  const isBoss =
    role === 'stage_boss' || role === 'crypt_boss' || role === 'final_boss';
  const isElite = Boolean(opts?.isElite && (role === 'normal' || role === 'elite'));

  const eliteHpMult = isElite ? 2.6 : 1.0;
  const eliteDmgMult = isElite ? 1.4 : 1.0;
  const eliteSizeMult = isElite ? 1.25 : 1.0;

  // Big Bob (500k HP), Final Boss (25k HP), and Spooky Steve preserve iconic exact HP curves
  const hpMultiplier =
    def.id === 'GhostInvincible' || def.id === 'GhostKing' || def.id === 'FinalBoss'
      ? (opts?.challenge?.rules.enemyHpMultiplier ?? 1)
      : isBoss
        ? (1 + (state.mapTier - 1) * 0.75) *
          Math.max(1, state.difficultyMultiplier) *
          (opts?.challenge?.rules.enemyHpMultiplier ?? 1)
        : scaling.hpScale * eliteHpMult;

  const maxHp = Math.max(1, Math.round(def.maxHp * hpMultiplier));
  const damage = Math.max(
    1,
    Math.round(
      def.damage *
        (isBoss ? 1 + (state.mapTier - 1) * 0.35 : scaling.dmgScale * eliteDmgMult),
    ),
  );
  const moveSpeed = def.moveSpeed * (isBoss ? 1.0 : scaling.spdScale);

  let pos: Vec3;
  if (opts?.pos) {
    const clamped = terrain.clampToArena(opts.pos, 3);
    const sample = terrain.sample(clamped.x, clamped.z);
    pos = { x: clamped.x, y: def.isFlying ? sample.height + 1.6 : sample.height, z: clamped.z };
  } else {
    const ringPos = chooseSpawnRingPosition(
      state,
      terrain,
      rng,
      isBoss ? 18 : 19,
      isBoss ? 26 : 33,
      { forwardBias: isBoss ? 0.5 : 0.65, minSafeDist: 15.5 },
    );
    pos = { x: ringPos.x, y: def.isFlying ? ringPos.y + 1.6 : ringPos.y, z: ringPos.z };
  }

  const dx = state.player.pos.x - pos.x;
  const dz = state.player.pos.z - pos.z;

  const entity: EnemyState = {
    id: state.nextEntityId++,
    enemyId: def.id,
    role: isElite ? 'elite' : role,
    pos: { ...pos },
    prevPos: { ...pos },
    vel: { x: 0, y: 0, z: 0 },
    yaw: Math.atan2(dx, dz),
    hp: maxHp,
    maxHp,
    radius: def.radius * eliteSizeMult,
    height: def.height * eliteSizeMult,
    damage,
    moveSpeed,
    attackTimer: isBoss ? 1.8 : 0.6,
    stunTimer: 0,
    charmedTimer: 0,
    isBoss,
    isElite,
    eliteTags: isElite ? ['Empowered'] : [],
    debuffs: [],
    phaseIndex: 0,
    weaponStealCooldown: def.id === 'GhostKing' ? 18.0 : 0,
  };

  state.enemies.push(entity);
  events.push({
    type: 'enemy_spawn',
    tick: state.tick,
    entityId: entity.id,
    enemyId: entity.enemyId,
    role: entity.role,
    pos: { ...entity.pos },
  });

  return entity;
}

/**
 * Summons the current stage's Boss (Forest EntStage1/2/3, Desert Pharaoh1/2/3,
 * Graveyard Big Bob `GhostKing`, FinalBossMap `FinalBoss`), honoring any Boss Curse stacks!
 */
export function triggerStageBoss(
  state: SimState,
  catalog: Readonly<GameCatalog>,
  terrain: ITerrainSampler,
  rng: () => number,
  events: SimEvent[],
  opts?: { pos?: Vec3; challenge?: ChallengeDef | null },
): EnemyState | null {
  if (state.stageBossId !== null) {
    const alive = state.enemies.find((e) => e.id === state.stageBossId && e.hp > 0);
    if (alive) return alive;
  }

  const mapDef = catalog.maps.find((m) => m.id === state.mapId);
  const bossId =
    state.mapId === 'FinalBossMap'
      ? 'FinalBoss'
      : state.mapId === 'Graveyard'
        ? 'GhostKing'
        : mapDef?.stageBossIds[state.mapTier] ?? mapDef?.stageBossIds[1] ?? 'EntStage1';

  const bossDef = catalog.enemies.find((e) => e.id === bossId) ?? getEnemyById(bossId);
  const roleOverride: EnemyRole =
    bossId === 'FinalBoss' ? 'final_boss' : bossId === 'GhostKing' ? 'crypt_boss' : 'stage_boss';

  const entity = spawnEnemyEntity(state, catalog, bossId, terrain, rng, events, {
    pos: opts?.pos,
    roleOverride,
    challenge: opts?.challenge,
  });

  if (!entity) return null;

  state.stageBossId = entity.id;
  if (bossId === 'FinalBoss') {
    state.finalBossId = entity.id;
    ensureFinalBossPylonsInitialized(state, terrain);
  } else if (bossId === 'GhostKing') {
    state.bigBobId = entity.id;
  }

  state.activeBannerText =
    bossId === 'GhostKing'
      ? 'BIG BOB AWAKENS — PREPARE FOR DARKNESS!'
      : bossId === 'FinalBoss'
        ? 'CITADEL OVERLORD DESCENDS — 11 PYLONS AWAIT!'
        : `STAGE BOSS: ${(bossDef?.displayName ?? bossId).toUpperCase()} AWAKENS!`;

  events.push({
    type: 'boss_spawn',
    tick: state.tick,
    entityId: entity.id,
    enemyId: entity.enemyId,
    displayName: bossDef?.displayName ?? entity.enemyId,
    pos: { ...entity.pos },
  });

  dispatchItemTrigger(
    state,
    catalog,
    'OnBossSpawn',
    { target: entity, pos: { ...entity.pos } },
    rng,
    events,
  );

  // ShrineCursed Boss Curse: spawn extra Stage Bosses for each Boss Curse invoked!
  if (roleOverride === 'stage_boss') {
    const curseBuffs = state.player.buffs.filter((b) => b.id.startsWith('cursed_shrine:'));
    for (let c = 0; c < curseBuffs.length; c++) {
      const ang = (c + 1) * 2.1;
      const extra = spawnEnemyEntity(state, catalog, bossId, terrain, rng, events, {
        pos: {
          x: entity.pos.x + Math.cos(ang) * 10,
          y: entity.pos.y,
          z: entity.pos.z + Math.sin(ang) * 10,
        },
        roleOverride: 'stage_boss',
        challenge: opts?.challenge,
      });
      if (extra) {
        events.push({
          type: 'boss_spawn',
          tick: state.tick,
          entityId: extra.id,
          enemyId: extra.enemyId,
          displayName: `Cursed ${bossDef?.displayName ?? bossId}`,
          pos: { ...extra.pos },
        });
      }
    }
  }

  return entity;
}

/**
 * Activates Final Swarm (`0:00` countdown expiration) and spawns Spooky Steve (`GhostInvincible`).
 */
export function triggerFinalSwarm(
  state: SimState,
  catalog: Readonly<GameCatalog>,
  terrain: ITerrainSampler,
  rng: () => number,
  events: SimEvent[],
  challenge?: ChallengeDef | null,
): EnemyState | null {
  state.finalSwarmActive = true;

  let steve: EnemyState | null = null;
  if (state.spookySteveId !== null) {
    steve = state.enemies.find((e) => e.id === state.spookySteveId && e.hp > 0) ?? null;
  }

  if (!steve) {
    const mapDef = catalog.maps.find((m) => m.id === state.mapId);
    const swarmBossId = mapDef?.finalSwarmBossId ?? 'GhostInvincible';
    steve = spawnEnemyEntity(state, catalog, swarmBossId, terrain, rng, events, {
      roleOverride: 'final_swarm',
      challenge,
    });
    if (steve) {
      state.spookySteveId = steve.id;
      state.activeBannerText = 'FINAL SWARM — SPOOKY STEVE HUNTS YOU!';
      events.push({
        type: 'final_swarm_start',
        tick: state.tick,
        spookySteveId: steve.id,
        pos: { ...steve.pos },
      });
    }
  }

  return steve;
}

export function getContinuousPoolForTime(state: Readonly<SimState>): readonly string[] {
  const minutes = state.simTimeSec / 60;
  if (state.finalSwarmActive) {
    const overtime = Math.max(0, state.simTimeSec - state.stageDurationSec);
    if (overtime >= 60) return ['GhostRed', 'GhostPurple', 'GhostRed'];
    if (overtime >= 30) return ['GhostPurple', 'Ghost', 'GhostPurple'];
    return ['Ghost', 'Ghost', 'GhostPurple'];
  }

  if (state.mapId === 'Desert') {
    if (minutes < 1.5) return ['Mummy', 'SkeletonDusty', 'Tumblebone', 'Wisp'];
    if (minutes < 3.5) return ['Mummy', 'Scorpion', 'CactusShooter', 'ArmoredSkeletonDusty', 'Tumblebone'];
    if (minutes < 6.0) return ['ScorpionMedium', 'MummyTank', 'CactusShooter', 'Scorpion', 'GoldenSkeleton', 'FrogBlue'];
    return ['MummyAncient', 'MummyTank', 'ScorpionMedium', 'CactusShooter', 'XpSkeleton', 'FrogBlue', 'FrogRed'];
  }

  if (state.mapId === 'Graveyard') {
    if (minutes < 2.0) return ['Ghost', 'Zombie', 'Head', 'Skeleton'];
    if (minutes < 5.0) return ['Ghost', 'Ghoul', 'Zombie', 'GreaterGhost', 'ArmoredSkeleton'];
    if (minutes < 10.0) return ['GreaterGhost', 'GhostPurple', 'Zombie', 'Head', 'GoldenSkeleton', 'FrogRed'];
    return ['GhostPurple', 'GhostRed', 'GreaterGhost', 'ArmoredSkeleton', 'XpSkeleton', 'FrogRed'];
  }

  // Forest default
  if (minutes < 1.5) return ['Goblin', 'Slime', 'Bee'];
  if (minutes < 3.5) return ['Goblin', 'Skeleton', 'Slime', 'Ghoul', 'BoomerSpider'];
  if (minutes < 6.0) return ['GoblinStrong', 'ArmoredSkeleton', 'Golem', 'BoomerSpider', 'FrogGreen', 'FrogBlue'];
  return ['GoblinTank', 'GoblinStrong', 'ArmoredSkeleton', 'Golem', 'GoldenSkeleton', 'XpSkeleton', 'FrogBlue', 'FrogRed'];
}

/**
 * Deterministic per-tick stage timeline, continuous biome pacing, FinalBossMap auto-summon,
 * and Final Swarm escalation.
 */
export function stepSpawner(
  state: SimState,
  catalog: Readonly<GameCatalog>,
  terrain: ITerrainSampler,
  _dt: number,
  rng: () => number,
  events: SimEvent[],
  challenge?: ChallengeDef | null,
): void {
  if (state.phase !== 'playing' || state.player.dead) return;

  // FinalBossMap: auto-spawn FinalBoss immediately & park the 11 pylons until shield phases
  if (state.mapId === 'FinalBossMap') {
    ensureFinalBossPylonsInitialized(state, terrain);
    if (state.finalBossId === null && !state.stageBossDefeated) {
      triggerStageBoss(state, catalog, terrain, rng, events, {
        pos: { x: 0, y: 0, z: -32 },
        challenge,
      });
    }
    return;
  }

  // 1. Trigger Final Swarm when countdown hits 0:00
  if (!state.finalSwarmActive && state.simTimeSec >= state.stageDurationSec) {
    triggerFinalSwarm(state, catalog, terrain, rng, events, challenge);
  }

  // 1b. Immediate starter pack at 0:00 (0.30s) along forward/flank sightline — zero dead air!
  if (state.tick >= 15 && !state.stageEventsFired.includes('starter_pack_0')) {
    state.stageEventsFired.push('starter_pack_0');
    const starterIds = getStarterPackEnemyIds(state.mapId);
    const heading = getPlayerHeadingAngleXZ(state);
    const clusterOffsets = [-0.52, 0.52];
    for (let k = 0; k < starterIds.length; k++) {
      const clusterAngle = heading + clusterOffsets[k % 2] + (rng() - 0.5) * 0.25;
      const dist = 17.5 + rng() * 5.0;
      const raw: Vec3 = {
        x: state.player.pos.x + Math.cos(clusterAngle) * dist,
        y: state.player.pos.y,
        z: state.player.pos.z + Math.sin(clusterAngle) * dist,
      };
      const clamped = terrain.clampToArena(raw, 4);
      const dx = clamped.x - state.player.pos.x;
      const dz = clamped.z - state.player.pos.z;
      const safePos =
        dx * dx + dz * dz >= 15 * 15
          ? clamped
          : chooseSpawnRingPosition(state, terrain, rng, 16.5, 22, {
              forwardBias: 0.9,
              minSafeDist: 15.0,
            });
      spawnEnemyEntity(state, catalog, starterIds[k], terrain, rng, events, {
        pos: safePos,
        challenge,
      });
    }
  }

  // 1c. Periodic smart perimeter recycling for stragglers left behind during high-speed slides
  if (state.tick > 0 && state.tick % 10 === 0) {
    recycleDistantStragglers(state, catalog, terrain, rng);
  }

  // 2. Scripted biome stage timeline milestones
  const timeline = STAGE_TIMELINES[state.mapId] ?? [];
  for (let i = 0; i < timeline.length; i++) {
    const ev = timeline[i];
    if (state.simTimeSec >= ev.timeSec && !state.stageEventsFired.includes(ev.id)) {
      state.stageEventsFired.push(ev.id);
      state.activeBannerText = ev.bannerText;

      const clusterCount = ev.kind === 'swarm' ? Math.max(2, Math.min(4, Math.ceil(ev.count / 5))) : 1;
      const anchors: Vec3[] = [];
      for (let c = 0; c < clusterCount; c++) {
        anchors.push(
          chooseSpawnRingPosition(state, terrain, rng, 19, 31, {
            forwardBias: 0.72,
            minSafeDist: 16.0,
          }),
        );
      }

      for (let k = 0; k < ev.count; k++) {
        const enemyId = ev.enemyIds[k % ev.enemyIds.length];
        const isElite = ev.eliteChance ? rng() < ev.eliteChance : false;
        const anchor = anchors[k % anchors.length];
        const jitterAngle = rng() * Math.PI * 2;
        const jitterDist = ev.kind === 'miniboss' ? 0 : 1.0 + rng() * 3.8;
        const rawPos: Vec3 = {
          x: anchor.x + Math.cos(jitterAngle) * jitterDist,
          y: anchor.y,
          z: anchor.z + Math.sin(jitterAngle) * jitterDist,
        };
        const dx = rawPos.x - state.player.pos.x;
        const dz = rawPos.z - state.player.pos.z;
        const safePos = dx * dx + dz * dz >= 14.5 * 14.5 ? rawPos : anchor;
        spawnEnemyEntity(state, catalog, enemyId, terrain, rng, events, {
          pos: safePos,
          isElite,
          challenge,
        });
      }
    }
  }

  // 3. Continuous enemy pacing with rhythmic wave crests & pickup breathers (100% deterministic)
  const cap = state.finalSwarmActive ? MAX_SWARM_ENEMIES : MAX_NORMAL_ENEMIES;
  const minutes = state.simTimeSec / 60;
  const softCap = state.finalSwarmActive
    ? cap
    : Math.min(cap, Math.round(24 + minutes * 20) + (state.mapTier - 1) * 16);
  if (state.enemies.length >= softCap) return;

  const swarmSpeedup = state.challengeId === 'Swarm' ? 0.72 : 1.0;
  const cycleSec = state.simTimeSec % 45;
  const isCrest = !state.finalSwarmActive && state.simTimeSec >= 27 && cycleSec >= 27 && cycleSec < 37;
  const isBreather = !state.finalSwarmActive && state.simTimeSec >= 37 && cycleSec >= 37;

  const baseIntervalTicks = state.finalSwarmActive
    ? 18
    : Math.max(26, Math.round((70 - minutes * 5.0) * swarmSpeedup));
  const spawnIntervalTicks = isBreather ? baseIntervalTicks * 2 : baseIntervalTicks;

  if (state.tick <= 0 || state.tick % spawnIntervalTicks !== 0) return;

  const pool = getContinuousPoolForTime(state);
  let packSize = state.finalSwarmActive
    ? 4
    : Math.min(
        6,
        (minutes < 0.75 ? 2 : 2 + Math.floor((minutes + 0.5) / 1.5)) +
          (state.mapTier - 1) +
          (state.challengeId === 'Swarm' ? 1 : 0) +
          (isCrest ? 1 : 0),
      );
  if (isBreather) {
    packSize = Math.max(1, Math.floor(packSize * 0.5));
  }
  const eliteChance = state.finalSwarmActive
    ? 0
    : Math.min(0.24, 0.045 + minutes * 0.015 + (isCrest ? 0.03 : 0));

  const anchor = chooseSpawnRingPosition(state, terrain, rng, 19, 33, {
    forwardBias: 0.68,
    avoidCenterHalfAngleRad: 0.25,
    minSafeDist: 16.0,
  });
  for (let i = 0; i < packSize; i++) {
    if (state.enemies.length >= softCap) break;
    const enemyId = pool[Math.floor(rng() * pool.length) % pool.length];
    const jitterAngle = rng() * Math.PI * 2;
    const jitterDist = rng() * 3.8;
    const candidate: Vec3 = {
      x: anchor.x + Math.cos(jitterAngle) * jitterDist,
      y: anchor.y,
      z: anchor.z + Math.sin(jitterAngle) * jitterDist,
    };
    const cdx = candidate.x - state.player.pos.x;
    const cdz = candidate.z - state.player.pos.z;
    const safePos = cdx * cdx + cdz * cdz >= 14.5 * 14.5 ? candidate : anchor;
    spawnEnemyEntity(state, catalog, enemyId, terrain, rng, events, {
      pos: safePos,
      isElite: rng() < eliteChance,
      challenge,
    });
  }
}
