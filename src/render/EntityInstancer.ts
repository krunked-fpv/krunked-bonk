/**
 * KRUNKEDBONK — Zero-GC Pooled & Instanced Entity Renderer (Wave 2 Full Expansion)
 *
 * Syncs prevState -> currState with interpAlpha (or 1.0 when classic50HzSnap is enabled):
 * - ALL 21 Articulated Playable Character Rigs w/ signature animations (Birdo glide wings,
 *   TonyMcZoom neon hoverboard, Calcium skateboard, Dicehead tumbling D6 head, Megachad flex, etc.)
 * - 4 Dedicated Articulated Boss Rigs (EntStage1/2/3, Pharaoh1/2/3, Big Bob GhostKing, FinalBoss)
 * - Per-archetype InstancedMesh Enemy Pools covering all 52 Forest/Desert/Graveyard/Swarm enemies
 * - ALL 30 Weapon Projectile & AreaEffect visuals (Bananarang, BlackHole, Dragon's Breath,
 *   FlameWalker, FrostWalker, SpaceNoodle tether, Tornado funnel, Katana arcs, Mines,
 *   PoisonFlask pools, Aegis plates, Homing Rockets, tumbling Dice, etc.)
 * - FinalBossMap 11 Boss Pylons: rising hexagonal pillars, radial ground charge ring filling,
 *   pulsing crimson energy beams linked to FinalBoss, and spinning stolen-weapon holograms!
 * - Graveyard Big Bob Darkness Lamps: wrought-iron lamp posts, warm golden light pools & beams!
 */

import * as THREE from 'three';
import {
  DARKNESS_LAMP_CHARGE_DURATION_SEC,
  INTERACTABLE_KINDS,
  type AreaEffectState,
  type MapId,
  type CameraMode,
  type CharacterId,
  type EnemyState,
  type ITerrainSampler,
  type InteractableKind,
  type InteractableVariant,
  type SimEvent,
  type SimState,
} from '../contracts/index';
import type { AssetRegistry } from '../assets/AssetRegistry';
import {
  mergeColoredParts,
  type ArticulatedBossRig,
  type CharacterRig,
  type ColoredPartSpec,
} from '../assets/ProceduralLowPolyPack';
import {
  createEnergyBeamMaterial,
  createMkToonMaterial,
  createOutlineMaterial,
  createSlashArcMaterial,
  createSmoothOutlineGeometry,
  getSoftContactShadowTexture,
  setMkToonHitFlash,
  setMkToonTexture,
} from './toonShader';
import {
  createChargeRingMaterial,
  createCrystalShardMaterial,
  createHazardTelegraphMaterial,
  createTetherBeamMaterial,
} from './CombatFxShaders';
import { createCalligraphicSlashGeometry } from '../assets/SculptedMeshes';

const ENEMY_ARCHETYPES = [
  'Goblin',
  'GoblinStrong',
  'GoblinTank',
  'Skeleton',
  'GoldenSkeleton',
  'XpSkeleton',
  'ArmoredSkeleton',
  'SkeletonDusty',
  'Slime',
  'Ghoul',
  'Zombie',
  'BoomerSpider',
  'Bee',
  'Frog',
  'Mummy',
  'MummyTank',
  'Scorpion',
  'MinibossScorpion',
  'CactusShooter',
  'Wisp',
  'Tumblebone',
  'Head',
  'MinibossGolem',
  'MinibossGolemSand',
  'MinibossPig',
  'Ghostham',
  'CalciumDad',
  'Ghost',
  'GreaterGhost',
  'GhostPurple',
  'GhostRed',
  'GhostGrave',
  'GhostInvincible',
] as const;

const PROJECTILE_ARCHETYPES = [
  'fireball',
  'fire_cone',
  'bone',
  'sword_arc',
  'katana_arc',
  'hero_arc',
  'corrupt_arc',
  'scythe',
  'axe',
  'banana',
  'rocket',
  'arrow',
  'dagger',
  'dice',
  'flask',
  'aegis_shield',
  'blood_orb',
  'frost_shard',
  'noodle',
  'tornado_proj',
  'blackhole_orb',
  'mine',
  'bullet',
  'boulder',
  'lightning',
  'sniper',
  'orb',
] as const;

const PICKUP_POOLS = ['gem', 'coin', 'heart', 'orb'] as const;

const ENEMY_POOL_CAPACITY = 260;
const PROJECTILE_POOL_CAPACITY = 220;
const PICKUP_POOL_CAPACITY = 360;
const AREA_EFFECT_POOL_CAPACITY = 72;
const SHRINE_RING_POOL_CAPACITY = 24;
const PYLON_POOL_CAPACITY = 16;
const LAMP_POOL_CAPACITY = 12;
const ENTITY_SHADOW_CAPACITY = 360;

interface OutlinedInstancedPool {
  main: THREE.InstancedMesh;
  outline: THREE.InstancedMesh;
  mainMat: THREE.ShaderMaterial;
  outlineMat: THREE.ShaderMaterial;
  count: number;
  capacity: number;
}

interface AreaEffectVisualSlot {
  group: THREE.Group;
  ring: THREE.Mesh;
  disc: THREE.Mesh;
  column: THREE.Mesh;
  coreMesh: THREE.Mesh;
  accretionRing: THREE.Mesh;
  slashMesh: THREE.Mesh;
  ringMat: THREE.ShaderMaterial;
  discMat: THREE.ShaderMaterial;
  colMat: THREE.ShaderMaterial;
  coreMat: THREE.ShaderMaterial;
  accretionMat: THREE.ShaderMaterial;
  slashMat: THREE.ShaderMaterial;
}

interface InteractableBatch extends OutlinedInstancedPool {
  kind: InteractableKind;
  variant: InteractableVariant;
  used: boolean;
}

/** Single rune charge-ring disc (shrines & crypt pressure plates). */
interface ShrineRingSlot {
  group: THREE.Group;
  disc: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

interface PylonVisualSlot {
  group: THREE.Group;
  pillarMesh: THREE.Mesh;
  pillarMat: THREE.ShaderMaterial;
  /** State-colored crystal + obelisk rune bands (pure glow, per-slot material) */
  crystalMesh: THREE.Mesh;
  crystalMat: THREE.ShaderMaterial;
  ringDisc: THREE.Mesh;
  ringMat: THREE.ShaderMaterial;
  beamMesh: THREE.Mesh;
  beamMat: THREE.ShaderMaterial;
  holoGroup: THREE.Group;
  holoMat: THREE.ShaderMaterial;
  riseOffset: number;
}

interface DarknessLampVisualSlot {
  group: THREE.Group;
  postMat: THREE.ShaderMaterial;
  flameMesh: THREE.Mesh;
  flameMat: THREE.ShaderMaterial;
  ringDisc: THREE.Mesh;
  ringMat: THREE.ShaderMaterial;
  lightCone: THREE.Mesh;
  coneMat: THREE.ShaderMaterial;
}

/** Instanced enemy-hazard pools: 1 telegraph decal draw + crystal rupture shards (+outline) per style. */
interface HazardFxPools {
  decal: THREE.InstancedMesh;
  decalParams: THREE.InstancedBufferAttribute;
  decalMat: THREE.ShaderMaterial;
  shard: THREE.InstancedMesh;
  shardOutline: THREE.InstancedMesh;
  shardMat: THREE.ShaderMaterial;
  iceShard: THREE.InstancedMesh;
  iceShardOutline: THREE.InstancedMesh;
  iceShardMat: THREE.ShaderMaterial;
  shardOutlineMat: THREE.ShaderMaterial;
  geometries: THREE.BufferGeometry[];
  decalCount: number;
  shardCount: number;
  iceCount: number;
}

const SHARD_CLUSTER_HEIGHT = 1.9;

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export class EntityInstancer {
  public readonly rootGroup = new THREE.Group();
  private readonly assets: AssetRegistry;

  // Articulated Player Rig
  private playerRig: CharacterRig | null = null;
  private playerRigChar: CharacterId | null = null;
  private playerRigSkin: string | null = null;
  private playerRigHat: string | null = null;
  private playerHitFlash = 0;
  private playerAttackSwing = 0;
  private wheelAngle = 0;
  private diceSpinBoost = 0;

  // 4 Dedicated Articulated Boss Rigs
  private readonly entRigs: ArticulatedBossRig[];
  private readonly pharaohRigs: ArticulatedBossRig[];
  private readonly bigBobRig: ArticulatedBossRig;
  private readonly finalBossRig: ArticulatedBossRig;
  private readonly bossRigs: ArticulatedBossRig[];

  // Instanced Pools + flat iteration arrays (ZERO iterator allocations in hot loops!)
  private readonly enemyPools = new Map<string, OutlinedInstancedPool>();
  private readonly enemyPoolList: OutlinedInstancedPool[] = [];
  private readonly projectilePools = new Map<string, OutlinedInstancedPool>();
  private readonly projectilePoolList: OutlinedInstancedPool[] = [];
  private readonly pickupPools = new Map<string, OutlinedInstancedPool>();
  private readonly pickupPoolList: OutlinedInstancedPool[] = [];
  private readonly lowerCache = new Map<string, string>();

  // Pooled Area Effects
  private readonly areaSlots: AreaEffectVisualSlot[] = [];
  private readonly areaGeometries: THREE.BufferGeometry[] = [];
  private hazardFx!: HazardFxPools;

  private readonly interactableBatches: InteractableBatch[] = [];
  private readonly interactableBounds = new THREE.Sphere();
  private readonly shrineRings: ShrineRingSlot[] = [];
  private readonly shrineRingGeometries: THREE.BufferGeometry[] = [];

  // Boss Portal archway + swirling vortex
  private readonly bossPortalGroup = new THREE.Group();
  private portalVortexMesh: THREE.Mesh | null = null;
  private portalVortexMat: THREE.ShaderMaterial | null = null;
  private readonly portalGeometries: THREE.BufferGeometry[] = [];
  private readonly portalMaterials: THREE.Material[] = [];

  // FinalBossMap 11 Boss Pylons (rising pillars + charge rings + crimson beams + stolen-weapon holos!)
  private readonly pylonSlots: PylonVisualSlot[] = [];
  private readonly pylonGeometries: THREE.BufferGeometry[] = [];
  private readonly pylonExtraMaterials: THREE.Material[] = [];

  // Graveyard Big Bob Darkness Lamps (wrought-iron lanterns + warm golden light pools!)
  private readonly lampSlots: DarknessLampVisualSlot[] = [];
  private readonly lampGeometries: THREE.BufferGeometry[] = [];
  private readonly lampExtraMaterials: THREE.Material[] = [];

  // Hit-flash & interpolation maps (reused in place, ZERO allocations!)
  private readonly hitFlashTimers = new Map<number, number>();
  private readonly hitFlashIds: number[] = [];
  private readonly prevEnemyById = new Map<number, EnemyState>();
  private readonly prevProjById = new Map<number, { x: number; y: number; z: number }>();

  // Cached FinalBoss world position for pylon beam linking (ZERO allocations!)
  private finalBossWorldPos = new THREE.Vector3(0, 3.5, 0);
  private finalBossActive = false;

  // Dynamic soft radial contact shadow pool for enemies, bosses & interactables (ZERO allocs!)
  private currentTerrain: ITerrainSampler | null = null;
  private readonly entityShadowGeo: THREE.PlaneGeometry;
  private readonly entityShadowMat: THREE.MeshBasicMaterial;
  private readonly entityShadowMesh: THREE.InstancedMesh;
  private entityShadowCount = 0;

  // Pre-allocated scratch math objects (ZERO per-frame allocations!)
  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _vel = new THREE.Vector3();
  private readonly _vecA = new THREE.Vector3();
  private readonly _vecB = new THREE.Vector3();
  private readonly _mid = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _col = new THREE.Color();
  private readonly _zAxis = new THREE.Vector3(0, 0, 1);
  private readonly _yAxis = new THREE.Vector3(0, 1, 0);

  constructor(assets: AssetRegistry) {
    this.assets = assets;
    this.rootGroup.name = 'EntityInstancerRoot';

    this.entityShadowGeo = new THREE.PlaneGeometry(2.0, 2.0);
    this.entityShadowGeo.rotateX(-Math.PI * 0.5);
    this.entityShadowMat = new THREE.MeshBasicMaterial({
      map: getSoftContactShadowTexture(),
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.entityShadowMesh = new THREE.InstancedMesh(
      this.entityShadowGeo,
      this.entityShadowMat,
      ENTITY_SHADOW_CAPACITY,
    );
    this.entityShadowMesh.count = 0;
    this.entityShadowMesh.visible = false;
    this.entityShadowMesh.frustumCulled = false;
    this.entityShadowMesh.renderOrder = 1;
    this.rootGroup.add(this.entityShadowMesh);

    // Include off-biome debug spawns and tier changes without building a rig mid-fight.
    this.entRigs = [1, 2, 3].map(tier => assets.builtIn.buildEntBossRig(tier));
    this.pharaohRigs = [1, 2, 3].map(tier => assets.builtIn.buildPharaohBossRig(tier));
    this.bigBobRig = assets.builtIn.buildBigBobRig();
    this.finalBossRig = assets.builtIn.buildFinalBossRig();
    this.bossRigs = [...this.entRigs, ...this.pharaohRigs, this.bigBobRig, this.finalBossRig];
    for (const rig of this.bossRigs) {
      rig.root.visible = false;
      this.rootGroup.add(rig.root);
    }
    this.initEnemyPools();
    this.initProjectilePools();
    this.initPickupPools();
    this.initAreaEffectPool();
    this.initShrineRingPool();
    this.initInteractableBatches();
    this.initBossPortal();
    this.initPylonPool();
    this.initDarknessLampPool();
  }

  public setTerrain(terrain: ITerrainSampler | null): void {
    this.currentTerrain = terrain;
  }

  private pushContactShadow(x: number, y: number, z: number, radius: number): void {
    if (this.entityShadowCount >= ENTITY_SHADOW_CAPACITY) return;
    let gy = y;
    if (this.currentTerrain) {
      const s = this.currentTerrain.sample(x, z);
      gy = s.height;
      const heightAbove = Math.max(0, y - gy);
      if (heightAbove > 14) return;
      this._vecA.set(s.normal.x, s.normal.y, s.normal.z).normalize();
      this._quat.setFromUnitVectors(this._yAxis, this._vecA);
      const shrink = Math.max(0.45, 1.0 - heightAbove * 0.045);
      this._scale.set(radius * shrink, 1, radius * shrink);
    } else {
      this._quat.identity();
      this._scale.set(radius, 1, radius);
    }
    this._pos.set(x, gy + 0.055, z);
    this._mat.compose(this._pos, this._quat, this._scale);
    this.entityShadowMesh.setMatrixAt(this.entityShadowCount++, this._mat);
  }

  private initEnemyPools(): void {
    const white = new THREE.Color(0xffffff);
    for (const arch of ENEMY_ARCHETYPES) {
      const pair = this.assets.builtIn.getEnemyGeometryPair(arch);
      const mainMat = createMkToonMaterial({
        color: 0xffffff,
        map: this.assets.getTexture(pair.textureKey),
        mapStrength: 0.78,
        vertexColors: true,
        rimStrength: 0.28,
        emissive: pair.emissiveHex ?? 0x000000,
        emissiveIntensity: pair.emissiveIntensity ?? 0,
        gloss: pair.gloss ?? 0.12,
      });
      const outlineMat = createOutlineMaterial(pair.outlineThickness, 0x0b0d14);
      const isHeavy =
        arch.startsWith('Miniboss') ||
        arch === 'GhostInvincible' ||
        arch === 'CalciumDad' ||
        arch === 'Ghostham';
      const cap = isHeavy ? 28 : ENEMY_POOL_CAPACITY;

      const main = new THREE.InstancedMesh(pair.geometry, mainMat, cap);
      const outline = new THREE.InstancedMesh(pair.outlineGeometry, outlineMat, cap);
      main.count = 0;
      outline.count = 0;
      main.visible = false;
      outline.visible = false;
      main.frustumCulled = false;
      outline.frustumCulled = false;
      main.castShadow = true;
      main.receiveShadow = true;
      main.setColorAt(0, white);

      this.rootGroup.add(main, outline);
      const pool: OutlinedInstancedPool = { main, outline, mainMat, outlineMat, count: 0, capacity: cap };
      this.enemyPools.set(arch, pool);
      this.enemyPoolList.push(pool);
    }
  }

  private initProjectilePools(): void {
    const white = new THREE.Color(0xffffff);
    for (const arch of PROJECTILE_ARCHETYPES) {
      const pair = this.assets.builtIn.getProjectileGeometryPair(arch);
      const mainMat = createMkToonMaterial({
        color: 0xffffff,
        map: this.assets.getTexture(pair.textureKey),
        mapStrength: 0.35,
        vertexColors: true,
        rimStrength: 0.5,
        emissive: pair.emissiveHex ?? 0x000000,
        emissiveIntensity: pair.emissiveIntensity ?? 0.5,
        gloss: pair.gloss ?? 0.25,
      });
      const outlineMat = createOutlineMaterial(pair.outlineThickness, 0x0b0d14);
      const cap =
        arch === 'bullet' || arch === 'fireball' || arch === 'bone' || arch === 'arrow' || arch === 'dagger'
          ? PROJECTILE_POOL_CAPACITY
          : 96;

      const main = new THREE.InstancedMesh(pair.geometry, mainMat, cap);
      const outline = new THREE.InstancedMesh(pair.outlineGeometry, outlineMat, cap);
      main.count = 0;
      outline.count = 0;
      main.visible = false;
      outline.visible = false;
      main.frustumCulled = false;
      outline.frustumCulled = false;
      main.setColorAt(0, white);

      this.rootGroup.add(main, outline);
      const pool: OutlinedInstancedPool = { main, outline, mainMat, outlineMat, count: 0, capacity: cap };
      this.projectilePools.set(arch, pool);
      this.projectilePoolList.push(pool);
    }
  }

  private initPickupPools(): void {
    const white = new THREE.Color(0xffffff);
    for (const kind of PICKUP_POOLS) {
      const pair = this.assets.builtIn.getPickupGeometryPair(kind);
      const mainMat = createMkToonMaterial({
        color: 0xffffff,
        vertexColors: true,
        rimStrength: 0.55,
        emissive: pair.emissiveHex ?? 0x222222,
        emissiveIntensity: pair.emissiveIntensity ?? 0.35,
        gloss: pair.gloss ?? 0.5,
      });
      const outlineMat = createOutlineMaterial(pair.outlineThickness, 0x0b0d14);
      const cap = kind === 'gem' ? PICKUP_POOL_CAPACITY : 120;

      const main = new THREE.InstancedMesh(pair.geometry, mainMat, cap);
      const outline = new THREE.InstancedMesh(pair.outlineGeometry, outlineMat, cap);
      main.count = 0;
      outline.count = 0;
      main.visible = false;
      outline.visible = false;
      main.frustumCulled = false;
      outline.frustumCulled = false;
      main.setColorAt(0, white);

      this.rootGroup.add(main, outline);
      const pool: OutlinedInstancedPool = { main, outline, mainMat, outlineMat, count: 0, capacity: cap };
      this.pickupPools.set(kind, pool);
      this.pickupPoolList.push(pool);
    }
  }

  private initAreaEffectPool(): void {
    const ringGeo = new THREE.RingGeometry(0.84, 1.0, 28);
    ringGeo.rotateX(-Math.PI * 0.5);
    const discGeo = new THREE.CircleGeometry(1.0, 24);
    discGeo.rotateX(-Math.PI * 0.5);
    const colGeo = new THREE.CylinderGeometry(0.55, 0.28, 1.0, 10, 1, true);
    colGeo.translate(0, 0.5, 0);
    const coreGeo = new THREE.IcosahedronGeometry(0.45, 0);
    const accretionGeo = new THREE.TorusGeometry(0.85, 0.12, 5, 16);
    accretionGeo.rotateX(Math.PI * 0.5);
    const slashGeo = createCalligraphicSlashGeometry(0.42, 1.05, Math.PI * 1.18, 20);
    this.areaGeometries.push(ringGeo, discGeo, colGeo, coreGeo, accretionGeo, slashGeo);

    this.initHazardFxPools();

    for (let i = 0; i < AREA_EFFECT_POOL_CAPACITY; i++) {
      const group = new THREE.Group();
      group.visible = false;

      // Player nova crest: crisp normal-blended toon ring (no additive white-out)
      const ringMat = createMkToonMaterial({
        color: 0xffd84d,
        emissive: 0xffb703,
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      // Player aura / pool magic circle: rune ring shader (normal blending, full fill)
      const discMat = createChargeRingMaterial(0xffd84d, 0xffd84d, 0.5);
      discMat.uniforms.uProgress!.value = 1.0;
      discMat.uniforms.uActive!.value = 0.0;
      const colMat = createMkToonMaterial({
        color: 0x5cf7ff,
        emissive: 0x38f2ff,
        emissiveIntensity: 1.35,
        transparent: true,
        opacity: 0.62,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const coreMat = createMkToonMaterial({
        color: 0x10051f,
        emissive: 0x7b2cbf,
        emissiveIntensity: 1.05,
        rimStrength: 0.85,
        rimColor: 0xe66bff,
      });
      const accretionMat = createMkToonMaterial({
        color: 0xc05eff,
        emissive: 0xb938ff,
        emissiveIntensity: 0.9,
        transparent: true,
        opacity: 0.82,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const slashMat = createSlashArcMaterial(0x7df9ff, 0.96);

      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.14;
      const disc = new THREE.Mesh(discGeo, discMat);
      disc.position.y = 0.1;
      const column = new THREE.Mesh(colGeo, colMat);
      column.visible = false;
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.visible = false;
      const accretionRing = new THREE.Mesh(accretionGeo, accretionMat);
      accretionRing.visible = false;
      const slashMesh = new THREE.Mesh(slashGeo, slashMat);
      slashMesh.position.y = 0.65;
      slashMesh.visible = false;

      group.add(ring, disc, column, coreMesh, accretionRing, slashMesh);
      this.rootGroup.add(group);
      this.areaSlots.push({
        group,
        ring,
        disc,
        column,
        coreMesh,
        accretionRing,
        slashMesh,
        ringMat,
        discMat,
        colMat,
        coreMat,
        accretionMat,
        slashMat,
      });
    }
  }

  /**
   * Builds the jagged multi-shard rupture cluster (unit footprint radius ~1, height SHARD_CLUSTER_HEIGHT):
   * a tall crystal core, a mid ring of tilted shards, an outer ring of low shards and rubble chunks.
   * Vertex colors are light neutrals so instanceColor fully drives the biome tint.
   */
  private buildShardClusterGeometry(): THREE.BufferGeometry {
    const parts: ColoredPartSpec[] = [];
    const shard = (x: number, z: number, r: number, h: number, tiltX: number, tiltZ: number, yaw: number, color: number): void => {
      const body = h * 0.66;
      const tip = h - body;
      // Faceted 5-sided prism + pointed cap, pivoting at the ground contact point
      const prism = new THREE.CylinderGeometry(r * 0.82, r, body, 5);
      prism.rotateY(yaw);
      prism.translate(0, body * 0.5, 0);
      const cap = new THREE.ConeGeometry(r * 0.82, tip, 5);
      cap.rotateY(yaw);
      cap.translate(0, body + tip * 0.5, 0);
      parts.push({ geo: prism, color, pos: [x, -0.05, z], rot: [tiltX, 0, tiltZ] });
      parts.push({ geo: cap, color, pos: [x, -0.05, z], rot: [tiltX, 0, tiltZ] });
    };
    shard(0, 0, 0.22, SHARD_CLUSTER_HEIGHT, 0.05, 0.3, -0.06, 0xe8e2f0);
    shard(0.12, -0.1, 0.13, 1.25, 0.32, 0.4, 0.28, 0xd6cfe0);
    const mid = 5;
    for (let k = 0; k < mid; k++) {
      const a = (k / mid) * Math.PI * 2 + 0.3;
      const rr = 0.42 + (k % 2) * 0.08;
      const h = 0.95 + ((k * 37) % 5) * 0.12;
      shard(Math.sin(a) * rr, Math.cos(a) * rr, 0.15, h, Math.cos(a) * 0.42, k * 1.3, -Math.sin(a) * 0.42, k % 2 === 0 ? 0xdcd5e6 : 0xc9c2d4);
    }
    const outer = 7;
    for (let k = 0; k < outer; k++) {
      const a = (k / outer) * Math.PI * 2 + 0.9;
      const rr = 0.78 + (k % 3) * 0.06;
      const h = 0.45 + ((k * 53) % 4) * 0.1;
      shard(Math.sin(a) * rr, Math.cos(a) * rr, 0.11, h, Math.cos(a) * 0.62, k * 2.1, -Math.sin(a) * 0.62, 0xd2cbdc);
    }
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + 0.5;
      parts.push({
        geo: new THREE.DodecahedronGeometry(0.11 + (k % 2) * 0.04, 0),
        color: 0x8f8898,
        pos: [Math.sin(a) * 0.62, 0.02, Math.cos(a) * 0.62],
        rot: [k, k * 0.7, 0],
        scale: [1.2, 0.6, 1.0],
      });
    }
    return mergeColoredParts(parts);
  }

  private initHazardFxPools(): void {
    const cap = AREA_EFFECT_POOL_CAPACITY;
    const decalGeo = new THREE.CircleGeometry(1.0, 48);
    decalGeo.rotateX(-Math.PI * 0.5);
    const decalParams = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    decalParams.setUsage(THREE.DynamicDrawUsage);
    decalGeo.setAttribute('aParams', decalParams);
    const decalMat = createHazardTelegraphMaterial();
    const decal = new THREE.InstancedMesh(decalGeo, decalMat, cap);
    decal.count = 0;
    decal.visible = false;
    decal.frustumCulled = false;
    decal.renderOrder = 2;
    decal.setColorAt(0, new THREE.Color(0xff3a1a));

    const shardGeo = this.buildShardClusterGeometry();
    const shardOutGeo = createSmoothOutlineGeometry(shardGeo);
    const shardMat = createCrystalShardMaterial(0xff5a1a, 1.35, SHARD_CLUSTER_HEIGHT);
    const iceShardMat = createCrystalShardMaterial(0x6af2ff, 0.9, SHARD_CLUSTER_HEIGHT);
    const shardOutlineMat = createOutlineMaterial(0.045, 0x0b0812);
    const mkShardPool = (mat: THREE.ShaderMaterial): [THREE.InstancedMesh, THREE.InstancedMesh] => {
      const main = new THREE.InstancedMesh(shardGeo, mat, cap);
      const out = new THREE.InstancedMesh(shardOutGeo, shardOutlineMat, cap);
      main.count = 0;
      out.count = 0;
      main.visible = false;
      out.visible = false;
      main.frustumCulled = false;
      out.frustumCulled = false;
      main.castShadow = true;
      main.setColorAt(0, new THREE.Color(0xffffff));
      return [main, out];
    };
    const [shard, shardOutline] = mkShardPool(shardMat);
    const [iceShard, iceShardOutline] = mkShardPool(iceShardMat);
    this.rootGroup.add(decal, shard, shardOutline, iceShard, iceShardOutline);
    this.hazardFx = {
      decal,
      decalParams,
      decalMat,
      shard,
      shardOutline,
      shardMat,
      iceShard,
      iceShardOutline,
      iceShardMat,
      shardOutlineMat,
      geometries: [decalGeo, shardGeo, shardOutGeo],
      decalCount: 0,
      shardCount: 0,
      iceCount: 0,
    };
  }

  private initInteractableBatches(): void {
    const variants: Partial<Record<InteractableKind, InteractableVariant[]>> = {
      Pot: ['normal', 'pumpkin', 'tumbleweed'],
      ChargeShrine: ['normal', 'golden'],
      Chest: ['normal', 'free', 'evil', 'ghost', 'golden', 'monke_cage'],
      BossSpawner: ['normal', 'crypt_altar'],
    };
    for (const kind of INTERACTABLE_KINDS) {
      for (const variant of variants[kind] ?? ['normal']) {
        for (const used of [false, true]) {
          if (used && kind === 'Pot') continue;
          const pair = this.assets.builtIn.getInteractableGeometryPair(kind, variant, used);
          const mainMat = createMkToonMaterial({
            color: 0xffffff, map: this.assets.getTexture(pair.textureKey),
            mapStrength: 0.48, vertexColors: true, rimStrength: 0.4,
            emissive: pair.emissiveHex ?? 0, emissiveIntensity: pair.emissiveIntensity ?? 0,
            gloss: pair.gloss ?? 0.2,
          });
          const outlineMat = createOutlineMaterial(pair.outlineThickness, 0x0b0d14);
          const capacity = 128;
          const main = new THREE.InstancedMesh(pair.geometry, mainMat, capacity);
          const outline = new THREE.InstancedMesh(pair.outlineGeometry, outlineMat, capacity);
          outline.instanceMatrix = main.instanceMatrix;
          main.frustumCulled = outline.frustumCulled = false;
          main.visible = outline.visible = false;
          if (!pair.geometry.boundingSphere) pair.geometry.computeBoundingSphere();
          this.rootGroup.add(main, outline);
          this.interactableBatches.push({ kind, variant, used, main, outline, mainMat, outlineMat, capacity, count: 0 });
        }
      }
    }
  }

  private initShrineRingPool(): void {
    const discGeo = new THREE.CircleGeometry(1.0, 48);
    discGeo.rotateX(-Math.PI * 0.5);
    this.shrineRingGeometries.push(discGeo);

    for (let i = 0; i < SHRINE_RING_POOL_CAPACITY; i++) {
      const group = new THREE.Group();
      group.visible = false;
      const mat = createChargeRingMaterial(0x4df5ff, 0xffe066, 0.9);
      const disc = new THREE.Mesh(discGeo, mat);
      disc.position.y = 0.08;
      disc.renderOrder = 2;
      group.add(disc);
      this.rootGroup.add(group);
      this.shrineRings.push({ group, disc, mat });
    }
  }

  private initBossPortal(): void {
    this.bossPortalGroup.visible = false;
    const archPair = this.assets.builtIn.getInteractableGeometryPair('BossPortal', 'portal', false);
    const archMat = createMkToonMaterial({
      color: 0xffffff,
      map: this.assets.getTexture(archPair.textureKey),
      mapStrength: 0.5,
      vertexColors: true,
      emissive: 0x7b2cbf,
      emissiveIntensity: 0.45,
      rimStrength: 0.45,
    });
    const outMat = createOutlineMaterial(archPair.outlineThickness, 0x0b0d14);

    const archMesh = new THREE.Mesh(archPair.geometry, archMat);
    archMesh.add(new THREE.Mesh(archPair.outlineGeometry, outMat));

    const vortexGeo = new THREE.CircleGeometry(2.1, 18);
    const vortexMat = createMkToonMaterial({
      color: 0xffffff,
      map: this.assets.getTexture('portal_swirl'),
      emissive: 0xa855f7,
      emissiveIntensity: 0.95,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const vortexMesh = new THREE.Mesh(vortexGeo, vortexMat);
    vortexMesh.position.set(0, 3.05, 0);

    const beaconGeo = new THREE.CylinderGeometry(0.95, 1.55, 28, 12, 1, true);
    beaconGeo.translate(0, 14, 0);
    const beaconMat = createEnergyBeamMaterial(0xc05eff, 0.55);
    const beacon = new THREE.Mesh(beaconGeo, beaconMat);

    this.portalVortexMesh = vortexMesh;
    this.portalVortexMat = vortexMat;
    this.portalGeometries.push(vortexGeo, beaconGeo);
    this.portalMaterials.push(archMat, outMat, vortexMat, beaconMat);

    this.bossPortalGroup.add(archMesh, vortexMesh, beacon);
    this.rootGroup.add(this.bossPortalGroup);
  }

  /**
   * Pre-allocates all FinalBossMap 11-Pylon assemblies:
   * - Outlined hexagonal pillar rising smoothly from floor
   * - Radial ground charge ring + progress fill disc
   * - World-space pulsing crimson energy beam connecting active pylon -> Final Boss!
   * - Spinning stolen-weapon hologram hovering above pylons holding a stolen weapon!
   */
  private initPylonPool(): void {
    const pair = this.assets.builtIn.getInteractableGeometryPair('BossPylon', 'normal', false);
    const ringGeo = new THREE.CircleGeometry(1.0, 48);
    ringGeo.rotateX(-Math.PI * 0.5);
    const beamGeo = new THREE.CylinderGeometry(1.0, 1.0, 1.0, 8, 1, true);
    const holoBladeGeo = new THREE.OctahedronGeometry(0.55, 0);
    holoBladeGeo.scale(0.55, 1.85, 0.55);
    const holoRingGeo = new THREE.TorusGeometry(0.92, 0.08, 5, 12);
    const holoGuardGeo = new THREE.BoxGeometry(1.15, 0.16, 0.16);
    // Crystal + obelisk rune bands (matches the BossPylon obelisk dims in getInteractableGeometryPair)
    const crystalParts: ColoredPartSpec[] = [
      { geo: new THREE.OctahedronGeometry(0.6, 0), color: 0xffffff, pos: [0, 6.3, 0], rot: [0, 0.4, 0], scale: [0.72, 1.6, 0.72] },
      { geo: new THREE.OctahedronGeometry(0.16, 0), color: 0xffffff, pos: [0.62, 6.6, 0.2], scale: [0.6, 1.5, 0.6] },
      { geo: new THREE.OctahedronGeometry(0.13, 0), color: 0xffffff, pos: [-0.55, 6.0, -0.3], scale: [0.6, 1.5, 0.6] },
    ];
    for (let f = 0; f < 4; f++) {
      const a = f * Math.PI * 0.5;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const d1 = 0.475;
      const d2 = 0.55;
      crystalParts.push(
        { geo: new THREE.BoxGeometry(0.08, 1.15, 0.04), color: 0xffffff, pos: [sa * d1, 3.45, ca * d1], rot: [0, a, 0] },
        { geo: new THREE.BoxGeometry(0.26, 0.06, 0.04), color: 0xffffff, pos: [sa * (d1 + 0.01), 3.0, ca * (d1 + 0.01)], rot: [0, a, 0] },
        { geo: new THREE.OctahedronGeometry(0.08, 0), color: 0xffffff, pos: [sa * (d1 - 0.03), 4.25, ca * (d1 - 0.03)], rot: [0, a, 0], scale: [1, 1.4, 0.5] },
        { geo: new THREE.BoxGeometry(0.07, 0.55, 0.04), color: 0xffffff, pos: [sa * d2, 1.75, ca * d2], rot: [0, a, 0] },
      );
    }
    crystalParts.push({ geo: new THREE.TorusGeometry(0.89, 0.035, 4, 12), color: 0xffffff,
      pos: [0,6.3,0], rot: [1.22,0,0.2] });
    const crystalGeo = mergeColoredParts(crystalParts);
    this.pylonGeometries.push(ringGeo, beamGeo, holoBladeGeo, holoRingGeo, holoGuardGeo, crystalGeo);

    const sharedOutMat = createOutlineMaterial(pair.outlineThickness, 0x0b0d14);
    this.pylonExtraMaterials.push(sharedOutMat);

    for (let i = 0; i < PYLON_POOL_CAPACITY; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const pillarMat = createMkToonMaterial({
        color: 0xffffff,
        map: this.assets.getTexture(pair.textureKey),
        mapStrength: 0.5,
        vertexColors: true,
        emissive: 0x1a0612,
        emissiveIntensity: 0.2,
        rimStrength: 0.45,
        rimColor: 0xffc83b,
        gloss: 0.4,
      });
      const pillarMesh = new THREE.Mesh(pair.geometry, pillarMat);
      pillarMesh.castShadow = true;
      pillarMesh.receiveShadow = true;
      pillarMesh.add(new THREE.Mesh(pair.outlineGeometry, sharedOutMat));

      const crystalMat = createMkToonMaterial({
        color: 0xff2a55,
        vertexColors: true,
        emissive: 0xff2a55,
        emissiveIntensity: 1.1,
        rimStrength: 0.7,
        rimColor: 0xffffff,
        gloss: 0.6,
      });
      const crystalMesh = new THREE.Mesh(crystalGeo, crystalMat);
      pillarMesh.add(crystalMesh);

      const ringMat = createChargeRingMaterial(0xff2a55, 0xffd23f, 0.9);
      const ringDisc = new THREE.Mesh(ringGeo, ringMat);
      ringDisc.position.y = 0.1;
      ringDisc.renderOrder = 2;

      // Spinning stolen-weapon hologram assembly above pylon crystal!
      const holoMat = createMkToonMaterial({
        color: 0xffe45e,
        emissive: 0xffd23f,
        emissiveIntensity: 1.35,
        transparent: true,
        opacity: 0.88,
        rimStrength: 0.7,
        rimColor: 0xffffff,
      });
      const holoGroup = new THREE.Group();
      holoGroup.position.set(0, 7.6, 0);
      holoGroup.visible = false;
      const holoBlade = new THREE.Mesh(holoBladeGeo, holoMat);
      const holoGuard = new THREE.Mesh(holoGuardGeo, holoMat);
      holoGuard.position.y = -0.35;
      const holoRing = new THREE.Mesh(holoRingGeo, holoMat);
      holoRing.rotation.x = Math.PI * 0.35;
      holoGroup.add(holoBlade, holoGuard, holoRing);

      group.add(pillarMesh, ringDisc, holoGroup);
      this.rootGroup.add(group);

      // Screen-consistent tether beam in world space (crystal -> FinalBoss core, or skyward when cleansed)
      const beamMat = createTetherBeamMaterial(0xff2a55, 1.0, 0.16, 0.0034);
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.visible = false;
      beamMesh.frustumCulled = false;
      beamMesh.renderOrder = 3;
      this.rootGroup.add(beamMesh);

      this.pylonSlots.push({
        group,
        pillarMesh,
        pillarMat,
        crystalMesh,
        crystalMat,
        ringDisc,
        ringMat,
        beamMesh,
        beamMat,
        holoGroup,
        holoMat,
        riseOffset: -5.2,
      });
    }
  }

  /**
   * Pre-allocates Graveyard Big Bob Darkness Lamp assemblies:
   * - Outlined wrought-iron Gothic lamp post
   * - Glowing golden flame lantern core
   * - Warm golden ground safe-zone light pool + charge progress ring + lantern light cone!
   */
  private initDarknessLampPool(): void {
    const pair = this.assets.builtIn.getInteractableGeometryPair('DarknessLamp', 'normal', false);
    const ringGeo = new THREE.CircleGeometry(1.0, 48);
    ringGeo.rotateX(-Math.PI * 0.5);
    const flameGeo = new THREE.OctahedronGeometry(0.3, 0);
    flameGeo.scale(0.62, 1.2, 0.62);
    const coneGeo = new THREE.CylinderGeometry(0.45, 2.8, 3.6, 10, 1, true);
    coneGeo.translate(0, 1.8, 0);
    this.lampGeometries.push(ringGeo, flameGeo, coneGeo);

    const sharedOutMat = createOutlineMaterial(pair.outlineThickness, 0x090714);
    this.lampExtraMaterials.push(sharedOutMat);

    for (let i = 0; i < LAMP_POOL_CAPACITY; i++) {
      const group = new THREE.Group();
      group.visible = false;

      const postMat = createMkToonMaterial({
        color: 0xffffff,
        map: this.assets.getTexture(pair.textureKey),
        mapStrength: 0.55,
        vertexColors: true,
        emissive: 0x181c2b,
        emissiveIntensity: 0.1,
        rimStrength: 0.38,
        rimColor: 0xffe08a,
      });
      const postMesh = new THREE.Mesh(pair.geometry, postMat);
      postMesh.add(new THREE.Mesh(pair.outlineGeometry, sharedOutMat));

      const flameMat = createMkToonMaterial({
        color: 0xffe45e,
        emissive: 0xffb703,
        emissiveIntensity: 1.5,
        rimStrength: 0.7,
        rimColor: 0xffffff,
      });
      const flameMesh = new THREE.Mesh(flameGeo, flameMat);
      flameMesh.position.set(0, 3.12, 0.92);

      const ringMat = createChargeRingMaterial(0x7c6a99, 0xffd23f, 0.85);
      const coneMat = createEnergyBeamMaterial(0xffe066, 0.36);

      const ringDisc = new THREE.Mesh(ringGeo, ringMat);
      ringDisc.position.y = 0.08;
      ringDisc.renderOrder = 2;
      const lightCone = new THREE.Mesh(coneGeo, coneMat);
      lightCone.position.set(0, 0.05, 0.45);
      lightCone.visible = false;

      group.add(postMesh, flameMesh, ringDisc, lightCone);
      this.rootGroup.add(group);

      this.lampSlots.push({
        group,
        postMat,
        flameMesh,
        flameMat,
        ringDisc,
        ringMat,
        lightCone,
        coneMat,
      });
    }
  }

  public refreshTextures(): void {
    for (const [arch, pool] of this.enemyPools) {
      const pair = this.assets.builtIn.getEnemyGeometryPair(arch);
      setMkToonTexture(pool.mainMat, this.assets.getTexture(pair.textureKey));
    }
    for (const batch of this.interactableBatches) {
      const pair = this.assets.builtIn.getInteractableGeometryPair(batch.kind, batch.variant, batch.used);
      setMkToonTexture(batch.mainMat, this.assets.getTexture(pair.textureKey));
    }
    if (this.portalVortexMat) {
      setMkToonTexture(this.portalVortexMat, this.assets.getTexture('portal_swirl'));
    }
  }

  public consumeEvents(events: readonly SimEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i]!;
      if (ev.type === 'damage_dealt') {
        if (!this.hitFlashTimers.has(ev.targetId)) {
          this.hitFlashIds.push(ev.targetId);
        }
        this.hitFlashTimers.set(ev.targetId, 0.12);
      } else if (ev.type === 'player_hurt') {
        this.playerHitFlash = 0.22;
      } else if (ev.type === 'weapon_fire') {
        this.playerAttackSwing = 1.0;
        this.diceSpinBoost = Math.min(1.0, this.diceSpinBoost + 0.55);
      } else if (ev.type === 'player_level_up' || ev.type === 'player_jump') {
        this.diceSpinBoost = 1.0;
      }
    }
  }

  public sync(
    prevState: Readonly<SimState>,
    currState: Readonly<SimState>,
    interpAlpha: number,
    dtSec: number,
    timeSec: number,
    cameraMode: CameraMode,
    frustum?: THREE.Frustum,
  ): void {
    const dt = Math.min(0.05, Math.max(0, dtSec));

    for (let i = this.hitFlashIds.length - 1; i >= 0; i--) {
      const id = this.hitFlashIds[i]!;
      const rem = this.hitFlashTimers.get(id);
      if (rem === undefined || rem - dt <= 0) {
        this.hitFlashTimers.delete(id);
        const last = this.hitFlashIds.pop()!;
        if (i < this.hitFlashIds.length) this.hitFlashIds[i] = last;
      } else {
        this.hitFlashTimers.set(id, rem - dt);
      }
    }
    if (this.playerHitFlash > 0) this.playerHitFlash = Math.max(0, this.playerHitFlash - dt);
    if (this.playerAttackSwing > 0) this.playerAttackSwing = Math.max(0, this.playerAttackSwing - dt * 5.5);
    if (this.diceSpinBoost > 0) this.diceSpinBoost = Math.max(0, this.diceSpinBoost - dt * 2.2);

    this.entityShadowCount = 0;

    this.syncPlayer(prevState, currState, interpAlpha, dt, timeSec, cameraMode);
    this.syncEnemies(prevState, currState, interpAlpha, timeSec);
    this.syncPickups(currState, timeSec);
    this.syncProjectiles(prevState, currState, interpAlpha, timeSec);
    this.syncAreaEffects(currState, timeSec);
    this.syncInteractables(currState, timeSec, frustum);
    this.syncBossPortalPylonsAndLamps(currState, dt, timeSec);

    this.entityShadowMesh.count = this.entityShadowCount;
    this.entityShadowMesh.visible = this.entityShadowCount > 0;
    if (this.entityShadowCount > 0) {
      this.entityShadowMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private lowerCached(s: string): string {
    let out = this.lowerCache.get(s);
    if (out === undefined) {
      out = s.toLowerCase();
      this.lowerCache.set(s, out);
    }
    return out;
  }

  private ensurePlayerRig(characterId: CharacterId, skinId: string | null, hatId: string | null): CharacterRig {
    if (
      this.playerRig &&
      this.playerRigChar === characterId &&
      this.playerRigSkin === skinId &&
      this.playerRigHat === hatId
    ) {
      return this.playerRig;
    }
    if (this.playerRig) {
      this.rootGroup.remove(this.playerRig.root);
      this.playerRig.dispose();
    }
    this.playerRig = this.assets.builtIn.buildCharacterRig(characterId, skinId, hatId);
    // Per-rig pose blend state (allocated once per rig build; mutated in place by syncPlayer).
    this.playerRig.root.userData.heroPose = { phase: 0, run: 0, air: 0, slide: 0, rail: 0, lean: 0, land: 0, wasAir: 0, airTime: 0 };
    this.playerRigChar = characterId;
    this.playerRigSkin = skinId;
    this.playerRigHat = hatId;
    this.rootGroup.add(this.playerRig.root);
    return this.playerRig;
  }

  private syncPlayer(
    prevState: Readonly<SimState>,
    currState: Readonly<SimState>,
    alpha: number,
    dt: number,
    timeSec: number,
    cameraMode: CameraMode,
  ): void {
    const rig = this.ensurePlayerRig(currState.characterId, currState.skinId, currState.hatId);
    const p0 = prevState.player;
    const p1 = currState.player;

    rig.root.visible = cameraMode !== 'first' && !p1.dead;
    if (!rig.root.visible) return;

    const px = p0.pos.x + (p1.pos.x - p0.pos.x) * alpha;
    const py = p0.pos.y + (p1.pos.y - p0.pos.y) * alpha;
    const pz = p0.pos.z + (p1.pos.z - p0.pos.z) * alpha;
    const yaw = lerpAngle(p0.yaw, p1.yaw, alpha);

    rig.root.position.set(px, py, pz);
    rig.root.rotation.set(0, yaw + Math.PI, 0);

    const hSpeed = Math.hypot(p1.vel.x, p1.vel.z);
    const moving = hSpeed > 0.6;
    const floatOffset =
      rig.hoverMode === 'float'
        ? 0.22 + Math.sin(timeSec * 3.4) * 0.08
        : rig.hoverMode === 'hoverboard'
          ? Math.sin(timeSec * 5.2) * 0.05
          : 0;

    // ---- Smoothed pose weights (state lives on the rig, allocated once in ensurePlayerRig) ----
    const ps = rig.root.userData.heroPose as {
      phase: number;
      run: number;
      air: number;
      slide: number;
      rail: number;
      lean: number;
      land: number;
      wasAir: number;
      airTime: number;
    };
    const fdt = Math.min(0.1, Math.max(0, dt));
    const kPose = 1 - Math.exp(-fdt * 12);
    const onRail = p1.railId !== null;
    const sliding = !onRail && p1.isSliding;
    const airborne = !onRail && !sliding && !p1.grounded;
    ps.rail += ((onRail ? 1 : 0) - ps.rail) * kPose;
    ps.slide += ((sliding ? 1 : 0) - ps.slide) * kPose;
    ps.air += ((airborne ? 1 : 0) - ps.air) * (1 - Math.exp(-fdt * 16));
    ps.run += (Math.min(1, hSpeed / 7) - ps.run) * (1 - Math.exp(-fdt * 8));
    if (ps.wasAir > 0.5 && !airborne && p1.grounded) ps.land = 1;
    ps.wasAir = airborne ? 1 : 0;
    ps.airTime = airborne ? ps.airTime + fdt : 0;
    ps.land = Math.max(0, ps.land - fdt * 5);
    // Integrated gait phase (no phase pops when speed changes)
    ps.phase += fdt * Math.min(17, 7 + hSpeed * 0.75) * (moving ? 1 : 0.25);
    if (ps.phase > Math.PI * 2) ps.phase -= Math.PI * 2;
    // Carve lean from yaw rate (per-tick yaw delta * SIM_HZ 50)
    let dYaw = p1.yaw - p0.yaw;
    if (dYaw > Math.PI) dYaw -= Math.PI * 2;
    else if (dYaw < -Math.PI) dYaw += Math.PI * 2;
    const leanTarget = Math.max(-1, Math.min(1, dYaw * 50 * 0.3)) * Math.min(1, hSpeed / 5);
    ps.lean += (leanTarget - ps.lean) * (1 - Math.exp(-fdt * 6));

    const gait = Math.min(1, ps.run * 3);
    const r = ps.run;
    const s = Math.sin(ps.phase);
    const cs = Math.cos(ps.phase);
    const breathe = Math.sin(timeSec * 2.8);
    const up = Math.max(0, Math.min(1, (p1.vel.y + 1) / 6));
    const dn = 1 - up;

    // Pose channels: body (y, rx, ry, rz, stretch), arms/legs (x = swing, z = splay; out = -z left / +z right), head.
    let bY = 0;
    let bRx = 0;
    let bRy = 0;
    let bRz = 0;
    let bSy = 1;
    let laX = 0;
    let laZ = 0;
    let raX = 0;
    let raZ = 0;
    let llX = 0;
    let llZ = 0;
    let rlX = 0;
    let rlZ = 0;
    let hX = 0;
    let hY = 0;
    let hZ = 0;

    if (rig.hoverMode === 'skateboard' || rig.hoverMode === 'hoverboard') {
      // ---- Board riders: side-on stance, crouch with speed/air/slide, carve lean, balance arms ----
      const hover = rig.hoverMode === 'hoverboard';
      const crouch = 0.03 + r * 0.05 + ps.air * (0.05 + up * 0.05) + ps.slide * 0.1 + ps.rail * 0.06;
      const legA = Math.acos(Math.max(0.2, Math.min(1, (0.74 * Math.cos(0.22) - crouch) / 0.74)));
      const carve = ps.lean;
      bY = floatOffset - crouch;
      bRy = (hover ? 0.32 : 0.48) + ps.rail * 0.25;
      bRx = (hover ? 0.08 + r * 0.22 : 0.05 + r * 0.12) - ps.slide * 0.18 + ps.air * 0.08;
      bRz = -carve * 0.32 + Math.sin(timeSec * 2.1) * 0.02 * (1 - r);
      llX = -legA;
      rlX = legA;
      llZ = -0.05;
      rlZ = 0.05;
      const sway = Math.sin(timeSec * 3.1) * 0.06;
      laX = -0.25 - r * 0.15 - ps.air * up * 0.9;
      raX = 0.3 + r * 0.2 - ps.air * up * 0.9;
      laZ = -(0.35 + r * 0.3 + ps.slide * 0.4 + ps.rail * 0.5) + sway;
      raZ = 0.3 + r * 0.35 + ps.slide * 0.4 + ps.rail * 0.5 + sway;
      hY = -bRy * 0.8;
      hX = -bRx * 0.5 + 0.04;
      hZ = -bRz * 0.5;
      if (rig.boardPivot) {
        // A single kickflip after takeoff. Return to wheels down on rail contact.
        const flip = hover ? 0 : Math.min(1, ps.airTime * 2.8);
        rig.boardPivot.position.y = hover ? 0.16 + floatOffset : 0.29 * Math.sin(flip * Math.PI);
        rig.boardPivot.rotation.set(
          ps.air * (up * -0.16 + dn * 0.08) + (hover ? Math.sin(timeSec * 5.2) * 0.04 : 0) - ps.slide * 0.08,
          ps.rail * (hover ? 0.42 : 0.35),
          Math.PI * 2 * flip * flip * (3 - 2 * flip) - carve * (hover ? 0.52 : 0.32) + (hover ? Math.sin(timeSec * 3.7) * 0.03 : 0),
        );
        if (!hover) {
          this.wheelAngle += hSpeed * fdt * 4.5;
          for (let w = 0; w < rig.wheelPivots.length; w++) {
            rig.wheelPivots[w]!.rotation.x = this.wheelAngle;
          }
        }
      }
    } else {
      // ---- Base locomotion: idle <-> run (walkers) or idle <-> glide (floaters) ----
      const idle = 1 - gait;
      if (rig.hoverMode === 'float') {
        bY = floatOffset;
        bRx = 0.04 + r * 0.26;
        bRz = Math.sin(timeSec * 1.7) * 0.04 - ps.lean * 0.2;
        llX = r * 0.45 + s * 0.12 * gait + idle * Math.sin(timeSec * 2.2) * 0.06;
        rlX = r * 0.45 - s * 0.12 * gait - idle * Math.sin(timeSec * 2.2) * 0.06;
        llZ = -0.06;
        rlZ = 0.06;
        laX = r * 0.55 + Math.sin(timeSec * 2.6) * 0.06;
        raX = r * 0.45 - Math.sin(timeSec * 2.6) * 0.06;
        laZ = -0.14 - r * 0.2;
        raZ = 0.14 + r * 0.2;
        hX = -bRx * 0.6 + Math.sin(timeSec * 1.3) * 0.03;
        hY = idle * Math.sin(timeSec * 0.6) * 0.2;
      } else {
        const aLeg = (0.25 + 0.6 * r) * gait;
        const aArm = (0.2 + 0.55 * r) * gait;
        bY = idle * breathe * 0.012 + gait * ((Math.abs(cs) - 0.5) * 0.09 * (0.5 + r) + 0.02);
        bRx = 0.02 + gait * (0.06 + 0.16 * r);
        bRy = s * 0.1 * r;
        bRz = -cs * 0.04 * r - ps.lean * 0.15;
        bSy = 1 + idle * breathe * 0.015;
        llX = -s * aLeg;
        rlX = s * aLeg;
        llZ = -0.03;
        rlZ = 0.03;
        laX = s * aArm - 0.12 * r + idle * (-0.05 + breathe * 0.03);
        raX = -s * aArm - 0.12 * r + idle * (-0.05 - breathe * 0.03);
        laZ = -0.1 - 0.06 * r - idle * breathe * 0.03;
        raZ = 0.1 + 0.06 * r + idle * breathe * 0.03;
        hX = -bRx * 0.55 + gait * Math.abs(cs) * 0.03 + idle * Math.sin(timeSec * 1.3) * 0.03;
        hY = -bRy * 0.8 + idle * Math.sin(timeSec * 0.6) * 0.18;
      }

      // ---- Air: tucked legs + arms up while rising, dangling/flailing while falling ----
      const wa = ps.air;
      if (wa > 0.001) {
        bY += (0.04 - bY + (rig.hoverMode === 'float' ? floatOffset : 0)) * wa;
        bRx += (-0.12 * up + 0.2 * dn - bRx) * wa;
        bRy += (0 - bRy) * wa;
        llX += (-0.95 * up - 0.3 * dn - llX) * wa;
        rlX += (0.45 * up + 0.25 * dn - rlX) * wa;
        llZ += (-0.1 - llZ) * wa;
        rlZ += (0.1 - rlZ) * wa;
        laX += (-2.0 * up - 0.55 * dn - laX) * wa;
        raX += (-2.0 * up - 0.55 * dn - raX) * wa;
        laZ += (-0.45 * up - 1.0 * dn - laZ) * wa;
        raZ += (0.45 * up + 1.0 * dn - raZ) * wa;
        hX += (0.12 * up - 0.12 * dn - hX) * wa;
        hY += (0 - hY) * wa;
        bSy += Math.min(0.12, Math.abs(p1.vel.y) * 0.008) * wa;
      }
      // ---- Crouch-slide: low lean-back, lead leg out, arms out for balance ----
      const ws = ps.slide;
      if (ws > 0.001) {
        bY += (-0.24 - bY) * ws;
        bRx += (-0.5 - bRx) * ws;
        bRy += (0.3 - bRy) * ws;
        bRz += (-0.06 - bRz) * ws;
        llX += (-0.85 - llX) * ws;
        llZ += (-0.08 - llZ) * ws;
        rlX += (-0.2 - rlX) * ws;
        rlZ += (0.7 - rlZ) * ws;
        laX += (-0.5 - laX) * ws;
        laZ += (-1.0 - laZ) * ws;
        raX += (0.4 - raX) * ws;
        raZ += (1.05 - raZ) * ws;
        hX += (0.4 - hX) * ws;
        hY += (-0.28 - hY) * ws;
      }
      // ---- Rail grind: side-on crouch, wobbling balance arms ----
      const wr = ps.rail;
      if (wr > 0.001) {
        const wob = Math.sin(timeSec * 9);
        bY += (-0.06 + floatOffset + Math.sin(timeSec * 14) * 0.02 - bY) * wr;
        bRx += (0.15 - bRx) * wr;
        bRy += (1.0 - bRy) * wr;
        bRz += (wob * 0.12 - bRz) * wr;
        llX += (-0.35 - llX) * wr;
        rlX += (0.35 - rlX) * wr;
        llZ += (-0.1 - llZ) * wr;
        rlZ += (0.1 - rlZ) * wr;
        laX += (-0.1 - laX) * wr;
        raX += (0.1 - raX) * wr;
        laZ += (-1.2 - wob * 0.2 - laZ) * wr;
        raZ += (1.2 + wob * 0.2 - raZ) * wr;
        hX += (-0.1 - hX) * wr;
        hY += (-0.85 - hY) * wr;
      }
    }

    // Landing squash
    if (ps.land > 0) {
      bSy -= ps.land * 0.12;
      bY -= ps.land * 0.05;
    }

    const sx = 1 / Math.sqrt(Math.max(0.5, bSy));
    rig.bodyPivot.position.y = bY;
    rig.bodyPivot.rotation.set(bRx, bRy, bRz);
    rig.bodyPivot.scale.set(sx * rig.baseScale, bSy * rig.baseScale, sx * rig.baseScale);
    rig.leftArm.rotation.set(laX, 0, laZ);
    rig.rightArm.rotation.set(raX, 0, raZ);
    rig.leftLeg.rotation.set(llX, 0, llZ);
    rig.rightLeg.rotation.set(rlX, 0, rlZ);

    if (this.playerAttackSwing > 0) {
      rig.rightArm.rotation.x -= Math.sin(this.playerAttackSwing * Math.PI) * 1.15;
    }

    // Character-specific signature animations across all 21 fighters!
    if (rig.tailPivot) {
      rig.tailPivot.rotation.y = 0.57 + ps.lean * 0.38 + Math.sin(timeSec * (moving ? 11.5 : 4.2)) * (moving ? 0.42 : 0.22);
      rig.tailPivot.rotation.x = 0.1 - ps.slide * 0.45 + ps.air * (dn * 0.4 - up * 0.2) + r * 0.25;
    }
    if (rig.capePivot) {
      if (rig.characterId === 'Fox') {
        rig.capePivot.rotation.z = 0.84 + Math.sin(timeSec * 6.3) * 0.18 - ps.lean * 0.42;
        rig.capePivot.rotation.y = -0.34 - r * 0.28;
      }
      const speedBillow = Math.min(0.85, hSpeed * 0.048);
      rig.capePivot.rotation.x =
        0.12 + speedBillow + Math.sin(timeSec * 9.0) * (0.06 + speedBillow * 0.18) + ps.air * (dn * 0.55 + up * 0.1) + ps.slide * 0.3;
    }
    if (rig.leftWingPivot && rig.rightWingPivot) {
      // Birdo gliding pose when airborne + lively wing flap!
      const isGliding = !p1.grounded && p1.vel.y < -0.5;
      const flap = isGliding ? 0.08 + Math.sin(timeSec * 6.0) * 0.08 : Math.sin(timeSec * (moving ? 12 : 4)) * (moving ? 0.35 : 0.14);
      const flare = isGliding ? 0.35 : 0;
      rig.leftWingPivot.rotation.set(0, -flare, flap);
      rig.rightWingPivot.rotation.set(0, flare, -flap);
    }
    if (rig.isDiceHead) {
      // Dicehead giant tumbling D6 head!
      const spin = this.diceSpinBoost > 0.01 ? timeSec * 14.0 : Math.sin(timeSec * 2.2) * 0.12;
      rig.headPivot.rotation.set(
        this.diceSpinBoost * Math.sin(timeSec * 11.0) * 0.65,
        spin,
        this.diceSpinBoost * Math.cos(timeSec * 9.0) * 0.45,
      );
    } else {
      rig.headPivot.rotation.set(hX, hY, hZ);
    }
    if (rig.auraRing) {
      const flexing = p1.invulnTimer > 0;
      rig.auraRing.rotation.z = timeSec * (flexing ? 5.2 : 1.8);
      const auraScale = flexing ? 1.35 + Math.sin(timeSec * 22) * 0.12 : 1.0 + Math.sin(timeSec * 3.5) * 0.06;
      rig.auraRing.scale.setScalar(auraScale);
      if (flexing) {
        // Double-biceps flex: upper arms out, fists up
        rig.leftArm.rotation.set(-0.35, 0, -1.25);
        rig.rightArm.rotation.set(-0.35, 0, 1.25);
      }
    }

    const flashAmt = this.playerHitFlash > 0 ? Math.min(1, this.playerHitFlash * 5) : 0;
    for (let m = 0; m < rig.toonMaterials.length; m++) {
      setMkToonHitFlash(rig.toonMaterials[m]!, flashAmt);
    }
  }

  private animateBossRig(
    rig: ArticulatedBossRig,
    x: number,
    y: number,
    z: number,
    yaw: number,
    scale: number,
    timeSec: number,
    entityId: number,
    flashRem: number,
    hover: boolean,
    shieldActive = false,
  ): void {
    rig.root.visible = true;
    const stomp = hover
      ? 0.8 + Math.sin(timeSec * 2.6 + entityId) * 0.45
      : Math.abs(Math.sin(timeSec * 4.5 + entityId)) * 0.22;
    rig.root.position.set(x, y + stomp, z);
    rig.root.rotation.set(0, yaw, Math.sin(timeSec * 3.6) * 0.04);
    rig.root.scale.setScalar(scale);
    rig.leftArm.rotation.x = Math.sin(timeSec * 4.2 + entityId) * 0.52;
    rig.rightArm.rotation.x = -Math.sin(timeSec * 4.2 + entityId) * 0.52;
    // Sprint 3B parity: every boss rig (Big Bob, Ent stages, Pharaoh stages) uses the FinalBoss-style short
    // quadratic glint capped at ~14% white so constant aura/DoT ticks never wash the silhouette out.
    let flashScale = 0.14;
    if (rig.kind === 'FinalBoss') {
      // Heavy, deliberate sovereign gait (no bouncy stomp), slow menacing arm sway & levitating crown
      const sway = Math.sin(timeSec * 2.3 + entityId);
      rig.root.position.y = y + Math.abs(Math.sin(timeSec * 2.3 + entityId)) * 0.08;
      rig.root.rotation.z = sway * 0.015;
      rig.leftArm.rotation.x = sway * 0.26 - 0.08;
      rig.rightArm.rotation.x = -sway * 0.18 - 0.12;
      rig.rightArm.rotation.z = -0.28 + sway * 0.06;
      rig.crownGroup.rotation.y = timeSec * 0.7;
      rig.crownGroup.position.y = 7.25 + Math.sin(timeSec * 2.1) * 0.14;
      if (rig.shieldDome) {
        rig.shieldDome.visible = shieldActive;
        if (shieldActive) {
          rig.shieldDome.rotation.y = timeSec * 0.25;
          rig.shieldDome.scale.setScalar(1.0 + Math.sin(timeSec * 2.6) * 0.012);
        }
      }
      // Hits flare the barrier while shielded; armor flash is restrained so the silhouette stays readable
      // (polish: aura/DoT ticks hit every few frames, so a linear 0.55 flash kept the obsidian armor washed
      // to pale grey — use a short, quadratic glint capped at ~14% white instead)
      flashScale = shieldActive ? 0.12 : 0.22;
    } else if (rig.kind === 'BigBob' || rig.kind === 'Pharaoh') {
      if (rig.kind === 'BigBob') {
        rig.rightArm.rotation.x = -0.15 + Math.sin(timeSec * 2.2) * 0.22;
        rig.leftArm.rotation.z = -0.17 + Math.sin(timeSec * 2.6) * 0.08;
      }
      rig.crownGroup.rotation.y = timeSec * 1.6;
      rig.crownGroup.position.y = (rig.kind === 'BigBob' ? 8.85 : 5.95) + Math.sin(timeSec * 3.2) * 0.22;
    } else {
      rig.crownGroup.rotation.y = Math.sin(timeSec * 1.8) * 0.08;
    }

    const flash = flashRem > 0 ? Math.min(1, flashRem * 10) : 0;
    const armorFlash = flash * flash * flashScale;
    const shieldMat = rig.shieldDome ? (rig.shieldDome.material as THREE.ShaderMaterial) : null;
    for (let m = 0; m < rig.toonMaterials.length; m++) {
      const mat = rig.toonMaterials[m]!;
      setMkToonHitFlash(mat, mat === shieldMat ? flash : armorFlash);
    }
  }

  private syncEnemies(
    prevState: Readonly<SimState>,
    currState: Readonly<SimState>,
    alpha: number,
    timeSec: number,
  ): void {
    for (let i = 0; i < this.enemyPoolList.length; i++) {
      this.enemyPoolList[i]!.count = 0;
    }

    this.prevEnemyById.clear();
    const prevList = prevState.enemies;
    for (let i = 0; i < prevList.length; i++) {
      const e = prevList[i]!;
      this.prevEnemyById.set(e.id, e);
    }

    for (let i = 0; i < this.bossRigs.length; i++) this.bossRigs[i]!.root.visible = false;
    let sawEntBoss = false;
    let sawPharaohBoss = false;
    let sawBigBob = false;
    let sawFinalBoss = false;
    this.finalBossActive = false;

    // Check if FinalBoss has any active un-cleansed pylons (drives Boss Pylon Shield Dome!)
    let hasActivePylon = false;
    for (let i = 0; i < currState.pylons.length; i++) {
      const py = currState.pylons[i]!;
      if (py.active && !py.cleansed) {
        hasActivePylon = true;
        break;
      }
    }

    const currList = currState.enemies;
    for (let i = 0; i < currList.length; i++) {
      const e = currList[i]!;
      const prev = this.prevEnemyById.get(e.id);
      const x = prev ? prev.pos.x + (e.pos.x - prev.pos.x) * alpha : e.pos.x;
      const y = prev ? prev.pos.y + (e.pos.y - prev.pos.y) * alpha : e.pos.y;
      const z = prev ? prev.pos.z + (e.pos.z - prev.pos.z) * alpha : e.pos.z;

      const velSq = e.vel.x * e.vel.x + e.vel.z * e.vel.z;
      const yaw =
        velSq > 0.09
          ? Math.atan2(e.vel.x, e.vel.z)
          : prev
            ? lerpAngle(prev.yaw, e.yaw, alpha)
            : e.yaw;

      const arch = this.assets.builtIn.normalizeEnemyArchetype(e.enemyId);
      const flashRem = this.hitFlashTimers.get(e.id) ?? 0;

      // 1. Forest Ent Stage Bosses (EntStage1/2/3)
      if ((arch === 'EntStage1' || arch === 'EntStage2' || arch === 'EntStage3') && !sawEntBoss) {
        sawEntBoss = true;
        const tier = arch === 'EntStage3' ? 3 : arch === 'EntStage2' ? 2 : 1;
        const entSc = Math.max(0.85, e.radius / 2.2);
        this.animateBossRig(this.entRigs[tier - 1]!, x, y, z, yaw, entSc, timeSec, e.id, flashRem, false);
        this.pushContactShadow(x, y, z, entSc * 3.1);
        continue;
      }

      // 2. Desert Anubis Pharaoh Bosses (Pharaoh1/2/3)
      if ((arch === 'Pharaoh1' || arch === 'Pharaoh2' || arch === 'Pharaoh3') && !sawPharaohBoss) {
        sawPharaohBoss = true;
        const tier = arch === 'Pharaoh3' ? 3 : arch === 'Pharaoh2' ? 2 : 1;
        const phSc = Math.max(0.9, e.radius / 1.8);
        this.animateBossRig(this.pharaohRigs[tier - 1]!, x, y, z, yaw, phSc, timeSec, e.id, flashRem, false);
        this.pushContactShadow(x, y, z, phSc * 2.6);
        continue;
      }

      // 3. Graveyard Big Bob (GhostKing)
      if (arch === 'GhostKing' && !sawBigBob) {
        sawBigBob = true;
        const bobSc = Math.max(0.95, e.radius / 2.6);
        this.animateBossRig(this.bigBobRig, x, y, z, yaw, bobSc, timeSec, e.id, flashRem, true);
        this.pushContactShadow(x, y, z, bobSc * 3.2);
        continue;
      }

      // 4. Obsidian Citadel Final Boss
      if (arch === 'FinalBoss' && !sawFinalBoss) {
        sawFinalBoss = true;
        this.finalBossActive = true;
        const bossScale = Math.max(1.0, e.radius / 2.0);
        this.finalBossWorldPos.set(x, y + 3.5 * bossScale, z);
        this.animateBossRig(this.finalBossRig, x, y, z, yaw, bossScale, timeSec, e.id, flashRem, false, hasActivePylon);
        this.pushContactShadow(x, y, z, bossScale * 3.2);
        continue;
      }

      const pool = this.enemyPools.get(arch) ?? this.enemyPools.get('Goblin');
      if (!pool || pool.count >= pool.capacity) continue;

      const phase = timeSec * (e.isBoss ? 5.2 : 8.5) + e.id * 1.37;
      const isSlime = arch === 'Slime' || arch === 'Frog';
      const isFlying =
        arch.startsWith('Ghost') ||
        arch === 'GreaterGhost' ||
        arch === 'Bee' ||
        arch === 'Wisp' ||
        arch === 'Head';
      const isRolling = arch === 'Tumblebone';
      const hopY = isFlying ? 0.55 + Math.sin(phase * 0.65) * 0.28 : Math.abs(Math.sin(phase)) * 0.16;
      const rollZ = isFlying ? Math.sin(phase * 0.5) * 0.08 : Math.sin(phase) * 0.1;

      const baseScale = e.isBoss
        ? Math.max(1.25, e.radius / 1.1)
        : e.isElite
          ? Math.max(1.25, e.radius / 0.72)
          : Math.max(0.75, e.radius / 0.72);
      const squashY = isSlime ? 1.0 + Math.sin(phase * 1.4) * 0.18 : 1.0;
      const squashXZ = isSlime ? 1.0 / Math.sqrt(squashY) : 1.0;
      const hitPunch = flashRem > 0 ? 1.12 : 1.0;

      this._pos.set(x, y + hopY, z);
      if (isRolling) {
        this._euler.set(timeSec * 8.0 + e.id, yaw, 0);
      } else {
        this._euler.set(0, yaw, rollZ);
      }
      this._quat.setFromEuler(this._euler);
      this._scale.set(
        baseScale * squashXZ * hitPunch,
        baseScale * squashY * hitPunch,
        baseScale * squashXZ * hitPunch,
      );
      this._mat.compose(this._pos, this._quat, this._scale);

      const idx = pool.count++;
      pool.main.setMatrixAt(idx, this._mat);
      pool.outline.setMatrixAt(idx, this._mat);
      this.pushContactShadow(x, y, z, Math.max(0.85, e.radius * 1.45));

      if (flashRem > 0) {
        this._col.setRGB(3.2, 3.1, 2.9);
      } else if (e.debuffs.length > 0) {
        const d = e.debuffs[0]!.type;
        if (d === 'Freeze') this._col.setHex(0x80f5ff);
        else if (d === 'Poison') this._col.setHex(0x88ff66);
        else if (d === 'Burn') this._col.setHex(0xff8a47);
        else if (d === 'Charm') this._col.setHex(0xff80ec);
        else if (d === 'Bloodmark') this._col.setHex(0xff6b81);
        else this._col.setHex(0xffffff);
      } else if (arch === 'Frog') {
        const lid = this.lowerCached(e.enemyId);
        this._col.setHex(lid.includes('red') ? 0xff6b6b : lid.includes('blue') ? 0x60a5fa : 0xffffff);
      } else if (arch === 'GhostGrave') {
        const lid = this.lowerCached(e.enemyId);
        this._col.setHex(lid.includes('4') ? 0xff70a6 : lid.includes('3') ? 0xc084fc : lid.includes('2') ? 0x70f5ff : 0xffffff);
      } else if (e.isElite) {
        this._col.setHex(0xffe699);
      } else {
        this._col.setHex(0xffffff);
      }
      pool.main.setColorAt(idx, this._col);
    }


    for (let i = 0; i < this.enemyPoolList.length; i++) {
      const pool = this.enemyPoolList[i]!;
      pool.main.count = pool.count;
      pool.outline.count = pool.count;
      pool.main.visible = pool.count > 0;
      pool.outline.visible = pool.count > 0;
      if (pool.count > 0) {
        pool.main.instanceMatrix.needsUpdate = true;
        pool.outline.instanceMatrix.needsUpdate = true;
        if (pool.main.instanceColor) pool.main.instanceColor.needsUpdate = true;
      }
    }
  }

  private syncPickups(currState: Readonly<SimState>, timeSec: number): void {
    for (let i = 0; i < this.pickupPoolList.length; i++) {
      this.pickupPoolList[i]!.count = 0;
    }

    const list = currState.pickups;
    for (let i = 0; i < list.length; i++) {
      const pk = list[i]!;
      let poolKey: (typeof PICKUP_POOLS)[number] = 'orb';
      let hex = 0x52f2ff;
      let sc = 1.0;

      switch (pk.kind) {
        case 'xp_small': poolKey = 'gem'; hex = 0x4df5ff; sc = 0.85; break;
        case 'xp_medium': poolKey = 'gem'; hex = 0x52ff8a; sc = 1.1; break;
        case 'xp_large': poolKey = 'gem'; hex = 0xff5cf4; sc = 1.42; break;
        case 'gold': poolKey = 'coin'; hex = 0xffd23f; sc = 1.0; break;
        case 'silver': poolKey = 'coin'; hex = 0xdbe6f2; sc = 1.12; break;
        case 'health': poolKey = 'heart'; hex = 0xff3b5c; sc = 1.15; break;
        case 'magnet': poolKey = 'orb'; hex = 0x38bdf8; sc = 1.25; break;
        case 'nuke': poolKey = 'orb'; hex = 0xff4d2e; sc = 1.35; break;
        case 'freeze_clock': poolKey = 'orb'; hex = 0x80faff; sc = 1.25; break;
        case 'rage': poolKey = 'orb'; hex = 0xff2e54; sc = 1.25; break;
        case 'haste': poolKey = 'orb'; hex = 0xffe45e; sc = 1.25; break;
        case 'stonks': poolKey = 'coin'; hex = 0x52ff8a; sc = 1.3; break;
        case 'shield': poolKey = 'orb'; hex = 0x5cf7ff; sc = 1.25; break;
        case 'crypt_key': poolKey = 'orb'; hex = 0xc084fc; sc = 1.4; break;
        case 'cage_key': poolKey = 'orb'; hex = 0xffe047; sc = 1.4; break;
        default: poolKey = 'orb'; hex = 0xffd84d; sc = 1.3; break;
      }

      const pool = this.pickupPools.get(poolKey);
      if (!pool || pool.count >= pool.capacity) continue;

      const bob = 0.55 + Math.sin(timeSec * 4.2 + pk.id * 0.9) * 0.18;
      if (pk.magnetized) sc *= 1.18;

      this._pos.set(pk.pos.x, pk.pos.y + bob, pk.pos.z);
      this._euler.set(0, timeSec * 2.8 + pk.id, 0);
      this._quat.setFromEuler(this._euler);
      this._scale.setScalar(sc);
      this._mat.compose(this._pos, this._quat, this._scale);

      const idx = pool.count++;
      pool.main.setMatrixAt(idx, this._mat);
      pool.outline.setMatrixAt(idx, this._mat);
      this._col.setHex(hex);
      if (poolKey === 'gem') {
        const glint = Math.max(0, Math.sin(timeSec * 4.4 + pk.id * 1.8));
        this._col.multiplyScalar(1 + glint ** 12 * 2.6);
      }
      pool.main.setColorAt(idx, this._col);
    }

    for (let i = 0; i < this.pickupPoolList.length; i++) {
      const pool = this.pickupPoolList[i]!;
      pool.main.count = pool.count;
      pool.outline.count = pool.count;
      pool.main.visible = pool.count > 0;
      pool.outline.visible = pool.count > 0;
      if (pool.count > 0) {
        pool.main.instanceMatrix.needsUpdate = true;
        pool.outline.instanceMatrix.needsUpdate = true;
        if (pool.main.instanceColor) pool.main.instanceColor.needsUpdate = true;
      }
    }
  }

  private syncProjectiles(
    prevState: Readonly<SimState>,
    currState: Readonly<SimState>,
    alpha: number,
    timeSec: number,
  ): void {
    for (let i = 0; i < this.projectilePoolList.length; i++) {
      this.projectilePoolList[i]!.count = 0;
    }

    this.prevProjById.clear();
    const prevList = prevState.projectiles;
    for (let i = 0; i < prevList.length; i++) {
      const pr = prevList[i]!;
      this.prevProjById.set(pr.id, pr.pos);
    }

    const currList = currState.projectiles;
    const pPos = currState.player.pos;
    for (let i = 0; i < currList.length; i++) {
      const pr = currList[i]!;
      const prevPos = this.prevProjById.get(pr.id);
      const x = prevPos ? prevPos.x + (pr.pos.x - prevPos.x) * alpha : pr.pos.x;
      const y = prevPos ? prevPos.y + (pr.pos.y - prevPos.y) * alpha : pr.pos.y;
      const z = prevPos ? prevPos.z + (pr.pos.z - prevPos.z) * alpha : pr.pos.z;

      const arch = this.assets.builtIn.normalizeProjectileArchetype(pr.weaponId);
      const pool = this.projectilePools.get(arch) ?? this.projectilePools.get('orb');
      if (!pool || pool.count >= pool.capacity) continue;

      this._pos.set(x, y, z);

      if (arch === 'banana') {
        // Iconic horizontal spinning Bananarang crescent!
        this._euler.set(0.15, timeSec * 16.0 + pr.id, 0);
        this._quat.setFromEuler(this._euler);
      } else if (arch === 'bone' || arch === 'boulder' || arch === 'dice' || arch === 'flask') {
        // Expressive 3D tumbling dice / bone / boulder / flask!
        this._euler.set(timeSec * 10.0 + pr.id, timeSec * 13.0 + pr.id, timeSec * 7.5);
        this._quat.setFromEuler(this._euler);
      } else if (arch === 'axe' || arch === 'scythe') {
        // Cartwheeling battle axe / reaping scythe!
        const heading = Math.atan2(pr.vel.x, pr.vel.z);
        this._euler.set(timeSec * 15.0 + pr.id, heading, 0);
        this._quat.setFromEuler(this._euler);
      } else if (arch === 'aegis_shield') {
        // Orbiting Aegis shield plates facing radially outward around player!
        const outAngle = Math.atan2(x - pPos.x, z - pPos.z);
        this._euler.set(0, outAngle, Math.sin(timeSec * 6.0 + pr.id) * 0.12);
        this._quat.setFromEuler(this._euler);
      } else if (arch === 'tornado_proj' || arch === 'blackhole_orb') {
        this._euler.set(0, timeSec * 11.0 + pr.id, 0);
        this._quat.setFromEuler(this._euler);
      } else if (arch === 'mine') {
        this._euler.set(0, timeSec * 1.5, 0);
        this._quat.setFromEuler(this._euler);
      } else {
        this._vel.set(pr.vel.x, pr.vel.y, pr.vel.z);
        if (this._vel.lengthSq() > 0.001) {
          this._vel.normalize();
          this._quat.setFromUnitVectors(this._zAxis, this._vel);
        } else {
          this._quat.identity();
        }
      }

      const sc = Math.max(0.65, pr.radius * 1.45);
      this._scale.setScalar(sc);
      this._mat.compose(this._pos, this._quat, this._scale);

      const idx = pool.count++;
      pool.main.setMatrixAt(idx, this._mat);
      pool.outline.setMatrixAt(idx, this._mat);
      this._col.setHex(pr.ownerIsPlayer ? 0xffffff : 0xff4d6d);
      pool.main.setColorAt(idx, this._col);
    }

    for (let i = 0; i < this.projectilePoolList.length; i++) {
      const pool = this.projectilePoolList[i]!;
      pool.main.count = pool.count;
      pool.outline.count = pool.count;
      pool.main.visible = pool.count > 0;
      pool.outline.visible = pool.count > 0;
      if (pool.count > 0) {
        pool.main.instanceMatrix.needsUpdate = true;
        pool.outline.instanceMatrix.needsUpdate = true;
        if (pool.main.instanceColor) pool.main.instanceColor.needsUpdate = true;
      }
    }
  }

  private syncAreaEffects(currState: Readonly<SimState>, timeSec: number): void {
    const list = currState.areaEffects;
    const count = Math.min(list.length, AREA_EFFECT_POOL_CAPACITY);
    const pPos = currState.player.pos;
    const hz = this.hazardFx;
    hz.decalCount = 0;
    hz.shardCount = 0;
    hz.iceCount = 0;

    for (let i = 0; i < AREA_EFFECT_POOL_CAPACITY; i++) {
      const slot = this.areaSlots[i]!;
      if (i >= count) {
        slot.group.visible = false;
        continue;
      }

      const ae = list[i]!;
      const r = Math.max(0.5, ae.radius);
      const isEnemyHazard = !ae.ownerIsPlayer;
      const wid = this.lowerCached(ae.weaponId);

      // Enemy hazards -> instanced crisp telegraph decal + cel-outlined crystal rupture (no per-slot meshes)
      if (isEnemyHazard) {
        slot.group.visible = false;
        this.pushHazardFx(ae, wid, r, currState.mapId, timeSec);
        continue;
      }

      slot.group.visible = true;
      slot.group.position.set(ae.pos.x, ae.pos.y, ae.pos.z);
      // Elapsed fraction (sim lifeSec counts up 0 -> maxLifeSec)
      const frac = Math.max(0, Math.min(1, ae.lifeSec / Math.max(0.01, ae.maxLifeSec)));

      // Determine vibrant weapon/element palette (player-owned effects keep the player's own colors)
      let hex = 0xffd84d;
      if (wid.includes('noodle')) {
        hex = 0xff5cf4;
      } else if (wid.includes('dragon')) {
        hex = 0xff621f;
      } else if (wid.includes('frost') || ae.element === 'Ice') {
        hex = 0x70f5ff;
      } else if (wid.includes('poison') || ae.element === 'Poison') {
        hex = 0x6eff57;
      } else if (wid.includes('flame') || wid.includes('fire') || ae.element === 'Fire') {
        hex = 0xff6b24;
      } else if (ae.kind === 'blackhole' || wid.includes('blackhole')) {
        hex = 0xb938ff;
      } else if (ae.kind === 'tornado' || wid.includes('tornado')) {
        hex = 0x99f6ff;
      } else if (ae.kind === 'mine' || wid.includes('mine')) {
        hex = 0xff2644;
      } else if (ae.kind === 'beam') {
        hex = 0x5cf7ff;
      } else if (ae.kind === 'nova') {
        hex = 0xff9f43;
      } else if (wid.includes('katana')) {
        hex = 0x5cf7ff;
      } else if (wid.includes('corrupt')) {
        hex = 0xc05eff;
      } else if (wid.includes('scythe')) {
        hex = 0x4dff9e;
      }

      (slot.ringMat.uniforms.uBaseColor!.value as THREE.Color).setHex(hex);
      (slot.ringMat.uniforms.uEmissive!.value as THREE.Color).setHex(hex);
      (slot.discMat.uniforms.uColor!.value as THREE.Color).setHex(hex);
      (slot.discMat.uniforms.uFillColor!.value as THREE.Color).setHex(hex);

      // Nova: expanding crisp crest ring; auras/pools: calm rune magic circle (never an additive blob)
      const isNova = ae.kind === 'nova';
      slot.ring.visible = isNova;
      if (isNova) {
        const ringScale = r * (0.25 + frac * 0.85);
        slot.ring.scale.set(ringScale, 1, ringScale);
        slot.ringMat.uniforms.uOpacity!.value = 0.66 * (1 - frac * 0.85);
      }
      const discScale = r * (ae.kind === 'pool' ? 0.94 + Math.sin(timeSec * 8 + ae.id) * 0.03 : 0.98);
      slot.disc.scale.set(discScale, 1, discScale);
      slot.discMat.uniforms.uOpacity!.value = ae.kind === 'pool' ? 0.6 : isNova ? 0.5 * (1 - frac) : 0.42;

      // Reset optional sub-meshes cleanly
      slot.column.visible = false;
      slot.column.position.set(0, 0, 0);
      slot.column.quaternion.identity();
      slot.coreMesh.visible = false;
      slot.accretionRing.visible = false;
      slot.slashMesh.visible = false;

      // 1. SpaceNoodle Tether Beam (connects player <-> target position cleanly!)
      if (wid.includes('noodle')) {
        slot.column.visible = true;
        this._vecA.set(pPos.x - ae.pos.x, pPos.y + 1.3 - ae.pos.y, pPos.z - ae.pos.z);
        const len = Math.max(0.8, this._vecA.length());
        this._vecB.copy(this._vecA).normalize();
        slot.column.position.set(this._vecA.x * 0.5, this._vecA.y * 0.5, this._vecA.z * 0.5);
        this._quat.setFromUnitVectors(this._yAxis, this._vecB);
        slot.column.quaternion.copy(this._quat);
        slot.column.position.addScaledVector(this._vecB, -len * 0.5);
        const thickness = 0.35 + Math.sin(timeSec * 24 + ae.id) * 0.09;
        slot.column.scale.set(thickness, len, thickness);
        (slot.colMat.uniforms.uBaseColor!.value as THREE.Color).setHex(0xff66f5);
        (slot.colMat.uniforms.uEmissive!.value as THREE.Color).setHex(0x5cf7ff);
      } else if (ae.kind === 'beam' || ae.kind === 'tornado') {
        // Sky-smite lightning / Sniper beam / Tornado cyclone funnel!
        slot.column.visible = true;
        const h = Math.max(4, ae.height || (ae.kind === 'tornado' ? 11 : 14));
        slot.column.scale.set(r * (ae.kind === 'tornado' ? 0.85 : 0.55), h, r * (ae.kind === 'tornado' ? 0.85 : 0.55));
        slot.column.rotation.set(0, timeSec * (ae.kind === 'tornado' ? 12.0 : 8.0), 0);
        (slot.colMat.uniforms.uBaseColor!.value as THREE.Color).setHex(hex);
        (slot.colMat.uniforms.uEmissive!.value as THREE.Color).setHex(hex);
        if (ae.kind === 'tornado') {
          slot.accretionRing.visible = true;
          slot.accretionRing.position.set(0, 1.4, 0);
          slot.accretionRing.rotation.set(0, timeSec * 10.0, 0);
          slot.accretionRing.scale.setScalar(r * 0.9);
          (slot.accretionMat.uniforms.uBaseColor!.value as THREE.Color).setHex(0xd8faff);
          (slot.accretionMat.uniforms.uEmissive!.value as THREE.Color).setHex(0x5cf7ff);
        }
      }

      // 2. Black Hole Gravity Vortex (dark obsidian event-horizon + swirling amethyst accretion torus!)
      if (ae.kind === 'blackhole' || wid.includes('blackhole')) {
        slot.coreMesh.visible = true;
        slot.coreMesh.position.set(0, 1.45, 0);
        slot.coreMesh.rotation.set(timeSec * 2.5, timeSec * 4.0, 0);
        const coreSc = Math.max(0.9, r * 0.42) * (1.0 + Math.sin(timeSec * 12) * 0.08);
        slot.coreMesh.scale.setScalar(coreSc);
        (slot.coreMat.uniforms.uBaseColor!.value as THREE.Color).setHex(0x0b0414);
        (slot.coreMat.uniforms.uEmissive!.value as THREE.Color).setHex(0x5b189a);

        slot.accretionRing.visible = true;
        slot.accretionRing.position.set(0, 1.45, 0);
        slot.accretionRing.rotation.set(0.32, timeSec * 7.5, 0.25);
        slot.accretionRing.scale.setScalar(Math.max(1.1, r * 0.72));
        (slot.accretionMat.uniforms.uBaseColor!.value as THREE.Color).setHex(0xd946ef);
        (slot.accretionMat.uniforms.uEmissive!.value as THREE.Color).setHex(0xb938ff);
      }

      // 3. Mines Blinking Trap (metallic base + pulsing blinking red LED core!)
      if (ae.kind === 'mine' || wid.includes('mine')) {
        slot.coreMesh.visible = true;
        slot.coreMesh.position.set(0, 0.28, 0);
        slot.coreMesh.rotation.set(0, timeSec * 2.0, 0);
        slot.coreMesh.scale.set(0.95, 0.45, 0.95);
        const blink = Math.sin(timeSec * 14 + ae.id) > 0;
        (slot.coreMat.uniforms.uBaseColor!.value as THREE.Color).setHex(blink ? 0xff2644 : 0x334155);
        (slot.coreMat.uniforms.uEmissive!.value as THREE.Color).setHex(blink ? 0xff2644 : 0x450a0a);
      }

      // 4. FrostWalker Expanding Ice Nova Crystal Spikes!
      if ((wid.includes('frost') || (ae.kind === 'nova' && ae.element === 'Ice')) && hz.iceCount < AREA_EFFECT_POOL_CAPACITY) {
        const k = hz.iceCount++;
        const grow = Math.min(1, frac / 0.12);
        this._pos.set(ae.pos.x, ae.pos.y - 0.1, ae.pos.z);
        this._quat.setFromAxisAngle(this._yAxis, ae.id * 1.7);
        this._scale.set(r * 0.55, grow * (1.0 - frac * 0.55) * 0.72, r * 0.55);
        this._mat.compose(this._pos, this._quat, this._scale);
        hz.iceShard.setMatrixAt(k, this._mat);
        hz.iceShardOutline.setMatrixAt(k, this._mat);
        this._col.setHex(0xc8f6ff);
        hz.iceShard.setColorAt(k, this._col);
      }

      // 5. Hades Calligraphic Melee Slash Arc (Sword, Katana, HeroSword, CorruptedSword, Scythe, DragonsBreath)
      if (wid.includes('sword') || wid.includes('katana') || wid.includes('scythe') || wid.includes('dragon')) {
        slot.slashMesh.visible = true;
        slot.slashMesh.scale.setScalar(r * (0.78 + frac * 0.48));
        slot.slashMesh.rotation.y = timeSec * 11.5 + ae.id;
        (slot.slashMat.uniforms.uColor!.value as THREE.Color).setHex(hex);
        slot.slashMat.uniforms.uOpacity!.value = Math.max(0.15, (1 - frac) * 0.96);
      }

    }

    this.finishHazardFx();
  }

  /**
   * Writes one enemy hazard into the instanced telegraph + rupture pools. Telegraph timing is derived
   * from the sim fields: the first damage tick lands at lifeSec + tickTimer (tickTimer counts down and
   * jumps by tickIntervalSec after the tick, which pushes the sum past maxLifeSec => erupted).
   */
  private pushHazardFx(ae: AreaEffectState, wid: string, r: number, mapId: MapId, timeSec: number): void {
    const hz = this.hazardFx;
    if (hz.decalCount >= AREA_EFFECT_POOL_CAPACITY) return;
    const life = ae.lifeSec;
    const sum = life + ae.tickTimer;
    const erupted = sum > ae.maxLifeSec + 1e-3;
    const eruptAt = Math.max(0.05, erupted ? sum - ae.tickIntervalSec : sum);
    const prog = Math.max(0, Math.min(1, life / eruptAt));
    const post = erupted ? Math.max(0, Math.min(1, (life - eruptAt) / Math.max(0.05, ae.maxLifeSec - eruptAt))) : 0;
    const isShock = wid.includes('slam') || wid.includes('boomer');

    // Enemy danger language is always warm red/orange; rupture body tint follows the hazard/biome
    let danger = 0xff3a1a;
    let body = 0x3a2f48;
    if (wid.includes('sand')) {
      danger = 0xff7a1f;
      body = 0xd9a35b;
    } else if (wid.includes('ghost')) {
      danger = 0xff2f4a;
      body = 0xb5a6d6;
    } else if (wid.includes('root')) {
      danger = 0xff5a24;
      body = 0x7a5534;
    } else if (wid.includes('bone')) {
      danger = 0xff4a2a;
      body = 0xe8dfc8;
    } else if (wid.includes('scorpion')) {
      danger = 0xff6a1a;
      body = 0x8a5a3a;
    } else if (wid.includes('boomer')) {
      danger = 0xff7a00;
    } else if (wid.includes('slam')) {
      danger = 0xff6a1a;
    } else if (mapId === 'Desert') {
      body = 0xd9a35b;
    } else if (mapId === 'Graveyard') {
      body = 0xb5a6d6;
    } else if (mapId === 'Forest') {
      body = 0x7a5534;
    }

    const idx = hz.decalCount++;
    this._pos.set(ae.pos.x, ae.pos.y - 0.04, ae.pos.z);
    this._quat.setFromAxisAngle(this._yAxis, ae.id * 2.399);
    this._scale.set(r, 1, r);
    this._mat.compose(this._pos, this._quat, this._scale);
    hz.decal.setMatrixAt(idx, this._mat);
    this._col.setHex(danger);
    hz.decal.setColorAt(idx, this._col);
    const arr = hz.decalParams.array as Float32Array;
    const p4 = idx * 4;
    arr[p4] = prog;
    arr[p4 + 1] = post;
    arr[p4 + 2] = (ae.id * 0.618034) % 1;
    arr[p4 + 3] = isShock ? 1 : 0;

    if (isShock) return;
    // Rupture: anticipation rumble at the end of the telegraph, overshoot eruption, then retract
    let sy = 0;
    if (erupted) {
      const e = Math.min(1, post / 0.16) - 1;
      const back = 1 + 2.70158 * e * e * e + 1.70158 * e * e;
      sy = back * (post > 0.72 ? Math.max(0, 1 - (post - 0.72) / 0.28) : 1);
    } else if (prog > 0.82) {
      sy = ((prog - 0.82) / 0.18) * 0.14 * (0.8 + 0.2 * Math.sin(timeSec * 40 + ae.id));
    }
    if (sy <= 0.001 || hz.shardCount >= AREA_EFFECT_POOL_CAPACITY) return;
    const hy = Math.min(3.4, Math.max(2.0, ae.height * 0.62)) / SHARD_CLUSTER_HEIGHT;
    const k = hz.shardCount++;
    this._pos.set(ae.pos.x, ae.pos.y - 0.12, ae.pos.z);
    this._quat.setFromAxisAngle(this._yAxis, ae.id * 1.7);
    this._scale.set(r * 0.72, hy * sy, r * 0.72);
    this._mat.compose(this._pos, this._quat, this._scale);
    hz.shard.setMatrixAt(k, this._mat);
    hz.shardOutline.setMatrixAt(k, this._mat);
    this._col.setHex(body);
    hz.shard.setColorAt(k, this._col);
  }

  private finishHazardFx(): void {
    const hz = this.hazardFx;
    hz.decal.count = hz.decalCount;
    hz.decal.visible = hz.decalCount > 0;
    if (hz.decalCount > 0) {
      hz.decal.instanceMatrix.needsUpdate = true;
      if (hz.decal.instanceColor) hz.decal.instanceColor.needsUpdate = true;
      hz.decalParams.needsUpdate = true;
    }
    this.finishShardPool(hz.shard, hz.shardOutline, hz.shardCount);
    this.finishShardPool(hz.iceShard, hz.iceShardOutline, hz.iceCount);
  }

  private finishShardPool(main: THREE.InstancedMesh, out: THREE.InstancedMesh, n: number): void {
    main.count = n;
    out.count = n;
    main.visible = n > 0;
    out.visible = n > 0;
    if (n > 0) {
      main.instanceMatrix.needsUpdate = true;
      out.instanceMatrix.needsUpdate = true;
      if (main.instanceColor) main.instanceColor.needsUpdate = true;
    }
  }

  private syncInteractables(currState: Readonly<SimState>, timeSec: number, frustum?: THREE.Frustum): void {
    const batches = this.interactableBatches;
    for (let i = 0; i < batches.length; i++) batches[i]!.count = 0;
    let shrineRingIdx = 0;
    const list = currState.interactables;
    for (let i = 0; i < list.length; i++) {
      const it = list[i]!;
      if (it.kind === 'Pot' && it.used) continue;
      const variant = it.variant ?? 'normal';
      this._pos.set(it.pos.x, it.pos.y, it.pos.z);
      const yaw = it.kind === 'ChargeShrine' && !it.used ? Math.sin(timeSec * 0.8 + it.id) * 0.12 : 0;
      this._quat.setFromAxisAngle(this._yAxis, yaw);
      this._mat.compose(this._pos, this._quat, this._scale.setScalar(1));
      for (let j = 0; j < batches.length; j++) {
        const batch = batches[j]!;
        if (batch.kind !== it.kind || batch.variant !== variant || batch.used !== it.used) continue;
        const bounds = this.interactableBounds.copy(batch.main.geometry.boundingSphere!).applyMatrix4(this._mat);
        if (batch.count < batch.capacity && (!frustum || frustum.intersectsSphere(bounds))) {
          batch.main.setMatrixAt(batch.count++, this._mat);
        }
        break;
      }
      const shR = it.kind === 'Pot' ? 0.85 : it.kind === 'BossSpawner' ? 2.6 : 1.75;
      this.pushContactShadow(it.pos.x, it.pos.y, it.pos.z, shR);

      if (it.kind === 'ChargeShrine' && !it.used && shrineRingIdx < SHRINE_RING_POOL_CAPACITY) {
        const ringSlot = this.shrineRings[shrineRingIdx++]!;
        ringSlot.group.visible = true;
        ringSlot.group.position.set(it.pos.x, it.pos.y + 0.04, it.pos.z);

        // Rune charge ring: engraved glyph band lights up clockwise with charge progress
        const isGold = variant === 'golden';
        const u = ringSlot.mat.uniforms;
        (u.uColor!.value as THREE.Color).setHex(isGold ? 0xffb93b : 0x3fd8ff);
        (u.uFillColor!.value as THREE.Color).setHex(isGold ? 0xfff1b0 : 0xffe066);
        const r = Math.max(2.5, it.radius);
        ringSlot.disc.scale.set(r, 1, r);
        const chargeDur = Math.max(0.01, it.chargeDurationSec || 5.0);
        const charging = it.chargeProgress > 0.01;
        u.uProgress!.value = Math.max(0, Math.min(1, it.chargeProgress / chargeDur));
        u.uActive!.value = charging ? 0.3 : 1.0;
        u.uOpacity!.value = charging ? 1.0 : 0.75;
      }
    }

    // Graveyard Crypt Escape pressure plates rendered cleanly via shared shrine ring pool
    if (currState.mapId === 'Graveyard' && !currState.cryptUnlocked && currState.cryptPressurePlates.length > 0) {
      for (let i = 0; i < currState.cryptPressurePlates.length && shrineRingIdx < SHRINE_RING_POOL_CAPACITY; i++) {
        const plate = currState.cryptPressurePlates[i]!;
        const ringSlot = this.shrineRings[shrineRingIdx++]!;
        ringSlot.group.visible = true;
        ringSlot.group.position.set(plate.pos.x, plate.pos.y + 0.06, plate.pos.z);

        const hasKey = currState.player.hasCryptKey;
        const ringHex = plate.activated ? 0x4df5ff : hasKey ? 0xd946ef : 0x6b5b95;
        const u = ringSlot.mat.uniforms;
        (u.uColor!.value as THREE.Color).setHex(ringHex);
        (u.uFillColor!.value as THREE.Color).setHex(plate.activated ? 0xb8fbff : 0xf0a8ff);
        const r = Math.max(2.6, plate.radius);
        ringSlot.disc.scale.set(r, 1, r);
        u.uProgress!.value = plate.activated ? 1.0 : 0.0;
        u.uActive!.value = plate.activated ? 0.0 : hasKey ? 1.0 : 0.2;
        u.uOpacity!.value = plate.activated ? 1.0 : hasKey ? 0.85 : 0.5;
      }
    }

    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i]!;
      batch.main.count = batch.outline.count = batch.count;
      batch.main.visible = batch.outline.visible = batch.count > 0;
      if (batch.count) batch.main.instanceMatrix.needsUpdate = true;
    }

    for (let i = shrineRingIdx; i < SHRINE_RING_POOL_CAPACITY; i++) {
      this.shrineRings[i]!.group.visible = false;
    }
  }

  private syncBossPortalPylonsAndLamps(currState: Readonly<SimState>, dt: number, timeSec: number): void {
    // 1. Swirling BossPortal archway
    if (currState.bossPortalOpen && currState.bossPortalPos) {
      this.bossPortalGroup.visible = true;
      this.bossPortalGroup.position.set(
        currState.bossPortalPos.x,
        currState.bossPortalPos.y,
        currState.bossPortalPos.z,
      );
      if (this.portalVortexMesh) {
        this.portalVortexMesh.rotation.z = timeSec * 2.4;
        const pulse = 1.0 + Math.sin(timeSec * 5.0) * 0.06;
        this.portalVortexMesh.scale.setScalar(pulse);
      }
    } else {
      this.bossPortalGroup.visible = false;
    }

    // 2. FinalBossMap 11 Boss Pylons (rising pillar + radial charge ring + crimson beam + stolen-weapon holo!)
    const pylons = currState.pylons;
    const pylonCount = Math.min(pylons.length, PYLON_POOL_CAPACITY);
    for (let i = 0; i < PYLON_POOL_CAPACITY; i++) {
      const slot = this.pylonSlots[i]!;
      if (i >= pylonCount) {
        slot.group.visible = false;
        slot.beamMesh.visible = false;
        slot.riseOffset = -5.2;
        continue;
      }

      const py = pylons[i]!;
      slot.group.visible = true;
      slot.group.position.set(py.pos.x, py.pos.y, py.pos.z);

      // Smooth rise animation from floor when active or cleansed!
      const targetRise = py.active || py.cleansed ? 0.0 : -4.6;
      slot.riseOffset += (targetRise - slot.riseOffset) * (1 - Math.exp(-dt * 6));
      // Accentuate emergence without moving the crystal or its tether off the pylon axis.
      slot.pillarMesh.rotation.y = slot.riseOffset * 0.29;
      slot.pillarMesh.position.y = slot.riseOffset;

      const isCleansed = py.cleansed;
      const isActive = py.active && !py.cleansed;
      const hasStolen = py.stolenWeaponId !== null && !isCleansed;

      // State palette: uncleansed = crimson-magenta, holding a stolen weapon = gold, cleansed = jade
      const stateHex = isCleansed ? 0x3dffb0 : hasStolen ? 0xffc23d : isActive ? 0xff2a55 : 0x4a2a6e;
      (slot.pillarMat.uniforms.uEmissive!.value as THREE.Color).setHex(isCleansed ? 0x0c2a1e : isActive ? 0x2a0612 : 0x0e0818);
      slot.pillarMat.uniforms.uEmissiveIntensity!.value = isActive ? 0.25 + Math.sin(timeSec * 5 + i) * 0.08 : 0.2;
      (slot.crystalMat.uniforms.uBaseColor!.value as THREE.Color).setHex(stateHex);
      (slot.crystalMat.uniforms.uEmissive!.value as THREE.Color).setHex(stateHex);
      slot.crystalMat.uniforms.uEmissiveIntensity!.value = isActive
        ? 1.0 + Math.sin(timeSec * 6 + i) * 0.25
        : isCleansed
          ? 0.9
          : 0.18;

      // Rune charge ring: glyph band fills clockwise with py.chargeProgress
      const r = Math.max(2.6, py.radius);
      slot.ringDisc.visible = isActive || isCleansed;
      slot.ringDisc.scale.set(r, 1, r);
      const pylonDur = Math.max(0.01, py.chargeDurationSec || 4.0);
      const ru = slot.ringMat.uniforms;
      (ru.uColor!.value as THREE.Color).setHex(isCleansed ? 0x3dffb0 : hasStolen ? 0xffb93b : 0xff2a55);
      (ru.uFillColor!.value as THREE.Color).setHex(isCleansed ? 0xb8ffe4 : 0x5dffc0);
      ru.uProgress!.value = isCleansed ? 1.0 : Math.max(0, Math.min(1, py.chargeProgress / pylonDur));
      ru.uActive!.value = isCleansed ? 0.0 : py.chargeProgress > 0.01 ? 0.3 : 1.0;
      ru.uOpacity!.value = isCleansed ? 0.6 : 0.95;

      // Spinning stolen-weapon hologram above pylons holding a stolen weapon!
      if (hasStolen) {
        slot.holoGroup.visible = true;
        slot.holoGroup.position.y = 7.4 + slot.riseOffset + Math.sin(timeSec * 4.5 + i) * 0.35;
        slot.holoGroup.rotation.set(0, timeSec * 3.8 + i, Math.sin(timeSec * 3.0) * 0.15);
        const hs = 1.0 + Math.sin(timeSec * 9.0 + i) * 0.1;
        slot.holoGroup.scale.setScalar(hs);
      } else {
        slot.holoGroup.visible = false;
      }

      // Tether beams: active pylon crystal -> Overlord core (crimson / gold w/ stolen weapon);
      // cleansed pylons release a calm jade light shaft skyward.
      const crystalTopY = py.pos.y + 6.3 + slot.riseOffset;
      if (isActive && this.finalBossActive && slot.riseOffset > -2.5) {
        slot.beamMesh.visible = true;
        this._vecA.set(py.pos.x, crystalTopY, py.pos.z);
        this._vecB.subVectors(this.finalBossWorldPos, this._vecA);
        const beamLen = Math.max(0.5, this._vecB.length());
        this._mid.addVectors(this._vecA, this.finalBossWorldPos).multiplyScalar(0.5);
        this._vecB.normalize();
        this._quat.setFromUnitVectors(this._yAxis, this._vecB);
        slot.beamMesh.position.copy(this._mid);
        slot.beamMesh.quaternion.copy(this._quat);
        slot.beamMesh.scale.set(1, beamLen, 1);
        (slot.beamMat.uniforms.uColor!.value as THREE.Color).setHex(hasStolen ? 0xffb52e : 0xff2a55);
        slot.beamMat.uniforms.uOpacity!.value = 0.92;
        slot.beamMat.uniforms.uRadius!.value = 0.18;
        slot.beamMat.uniforms.uFlowSpeed!.value = 9.0;
      } else if (isCleansed && slot.riseOffset > -2.5) {
        slot.beamMesh.visible = true;
        const shaftLen = 16;
        slot.beamMesh.position.set(py.pos.x, crystalTopY + 0.6 + shaftLen * 0.5, py.pos.z);
        slot.beamMesh.quaternion.identity();
        slot.beamMesh.scale.set(1, shaftLen, 1);
        (slot.beamMat.uniforms.uColor!.value as THREE.Color).setHex(0x3dffb0);
        slot.beamMat.uniforms.uOpacity!.value = 0.5;
        slot.beamMat.uniforms.uRadius!.value = 0.16;
        slot.beamMat.uniforms.uFlowSpeed!.value = 4.0;
      } else {
        slot.beamMesh.visible = false;
      }
    }

    // 3. Graveyard Big Bob Darkness Lamps (wrought-iron lanterns + warm golden light pools!)
    const lamps = currState.darknessLamps;
    const lampCount = Math.min(lamps.length, LAMP_POOL_CAPACITY);
    const darkOn = currState.darknessActive;
    for (let i = 0; i < LAMP_POOL_CAPACITY; i++) {
      const slot = this.lampSlots[i]!;
      if (i >= lampCount) {
        slot.group.visible = false;
        continue;
      }

      const lamp = lamps[i]!;
      slot.group.visible = true;
      slot.group.position.set(lamp.pos.x, lamp.pos.y, lamp.pos.z);

      const lit = lamp.lit;
      const r = Math.max(2.6, lamp.radius);
      const lampDur = Math.max(0.01, lamp.chargeDurationSec || DARKNESS_LAMP_CHARGE_DURATION_SEC);
      const prog = lit ? 1.0 : Math.max(0, Math.min(1, lamp.chargeProgress / lampDur));

      // Lantern flame & iron rim glow vividly when lit (especially during Big Bob's Darkness!)
      const flamePulse = 1.0 + Math.sin(timeSec * 9.0 + i) * 0.14;
      slot.flameMesh.scale.setScalar(lit ? 0.95 * flamePulse : 0.4);
      slot.flameMesh.rotation.y = timeSec * 2.5 + i;
      (slot.flameMat.uniforms.uBaseColor!.value as THREE.Color).setHex(lit ? 0xfff08a : 0x3b4254);
      (slot.flameMat.uniforms.uEmissive!.value as THREE.Color).setHex(lit ? 0xffae19 : 0x1e2230);
      slot.flameMat.uniforms.uEmissiveIntensity!.value = lit ? (darkOn ? 2.4 : 1.5) : 0.15;

      (slot.postMat.uniforms.uEmissive!.value as THREE.Color).setHex(lit ? 0xffae19 : 0x2a1f45);
      slot.postMat.uniforms.uEmissiveIntensity!.value = lit ? (darkOn ? 0.55 : 0.3) : 0.08;

      // Ground rune charge ring (warm safe-zone once lit)
      const lu = slot.ringMat.uniforms;
      (lu.uColor!.value as THREE.Color).setHex(lit ? 0xffd86a : darkOn ? 0xb938ff : 0x6b5b95);
      (lu.uFillColor!.value as THREE.Color).setHex(lit ? 0xfff0b0 : 0xffc24a);
      slot.ringDisc.scale.set(r, 1, r);
      lu.uProgress!.value = prog;
      lu.uActive!.value = lit ? 0.0 : lamp.chargeProgress > 0.01 ? 0.3 : 1.0;
      lu.uOpacity!.value = lit ? (darkOn ? 1.0 : 0.75) : darkOn ? 0.9 : 0.55;

      // Warm golden light cone beam shining down when lit!
      slot.lightCone.visible = lit;
      if (lit) {
        const coneScale = (r / 2.8) * (0.95 + Math.sin(timeSec * 5.0 + i) * 0.05);
        slot.lightCone.scale.set(coneScale, 1.0, coneScale);
        slot.coneMat.uniforms.uOpacity!.value = darkOn ? 0.34 : 0.18;
      }
    }
  }

  public dispose(): void {
    if (this.playerRig) { this.playerRig.dispose(); this.playerRig = null; }
    for (const rig of this.bossRigs) rig.dispose();
    this.entityShadowGeo.dispose();
    this.entityShadowMat.dispose();

    for (const pool of [
      ...this.enemyPools.values(),
      ...this.projectilePools.values(),
      ...this.pickupPools.values(),
    ]) {
      pool.mainMat.dispose();
      pool.outlineMat.dispose();
    }
    for (const slot of this.areaSlots) {
      slot.ringMat.dispose();
      slot.discMat.dispose();
      slot.colMat.dispose();
      slot.coreMat.dispose();
      slot.accretionMat.dispose();
      slot.slashMat.dispose();
    }
    for (const g of this.areaGeometries) g.dispose();
    this.hazardFx.decalMat.dispose();
    this.hazardFx.shardMat.dispose();
    this.hazardFx.iceShardMat.dispose();
    this.hazardFx.shardOutlineMat.dispose();
    for (const g of this.hazardFx.geometries) g.dispose();
    for (const batch of this.interactableBatches) {
      batch.main.dispose();
      batch.outline.dispose();
      batch.mainMat.dispose();
      batch.outlineMat.dispose();
    }
    this.interactableBatches.length = 0;
    for (const sr of this.shrineRings) sr.mat.dispose();
    for (const g of this.shrineRingGeometries) g.dispose();
    for (const g of this.portalGeometries) g.dispose();
    for (const m of this.portalMaterials) m.dispose();

    for (const p of this.pylonSlots) {
      p.pillarMat.dispose();
      p.crystalMat.dispose();
      p.ringMat.dispose();
      p.beamMat.dispose();
      p.holoMat.dispose();
    }
    for (const g of this.pylonGeometries) g.dispose();
    for (const m of this.pylonExtraMaterials) m.dispose();

    for (const l of this.lampSlots) {
      l.postMat.dispose();
      l.flameMat.dispose();
      l.ringMat.dispose();
      l.coneMat.dispose();
    }
    for (const g of this.lampGeometries) g.dispose();
    for (const m of this.lampExtraMaterials) m.dispose();
  }
}
