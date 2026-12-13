/**
 * KRUNKEDBONK — Stylized 4-Biome Terrain, Props, Weather, Rails, Jump Pads & Wind-Swayed Grass Builder
 *
 * Renders ALL 4 biomes cleanly from ITerrainSampler with crisp MK-Toon vertex coloring,
 * biome-specific outlined props, instanced wind-swayed foliage, and animated environmental weather:
 * - Forest (T1 emerald, T2 deep indigo-purple twilight, T3 cursed crimson-ash): pine/oak groves,
 *   mossy boulders, ruin pillars, bright 4-blade wind-swayed grass
 * - Desert (T1 golden dunes, T2 twilight blue dunes, T3 scorched crimson dunes): banded sandstone
 *   dunes, outlined saguaro cacti, sandstone obelisks, desert scrub tufts, Sandstorm dust motes,
 *   and towering spinning Tornado cyclone funnels!
 * - Graveyard (haunted violet 19x19 maze): stone flagstone lanes, crypt courtyard tinting, outlined
 *   tombstones, crooked dead trees, iron fence pillars, crypt archways, purple-tinted mist grass!
 * - FinalBossMap: circular obsidian & gold-trimmed colosseum floor, symmetrical perimeter pillars,
 *   and glowing molten magma/void rim outside the arena!
 */

import * as THREE from 'three';
import type {
  GrassQuality,
  ITerrainSampler,
  JumpPadDef,
  MapId,
  MapTier,
  RailSplineDef,
} from '../contracts/index';
import type { AssetRegistry } from '../assets/AssetRegistry';
import type { ProceduralTextureId, PropKind } from '../assets/ProceduralLowPolyPack';
import {
  createMkTerrainMaterial,
  createMkToonMaterial,
  setMkTerrainTextures,
  createOutlineMaterial,
  createSmoothOutlineGeometry,
  createTornadoVortexMaterial,
  getSoftContactShadowTexture,
  setMkToonTexture,
} from './toonShader';
import { createCraggySpireGeometry } from '../assets/SculptedMeshes';
import {
  CellInstanceField,
  CulledInstanceBatch,
  type FieldInstance,
  type ShadowRegion,
} from './InstanceCulling';
import { createGrassTuftGeometryV2, createScatterClusterGeometry } from './GroundDressing';

import {
  sampleDesertTornadoes,
  type DesertTornadoVortex,
} from '../sim/terrain';
import type { CameraObstacleVolume } from '../sim/camera';

/** Camera-local dense grass: tufts/m² authored at 'high', quality draws a per-cell fraction. */
const GRASS_FIELD_DENSITY = 1.05;
const GRASS_FIELD_MAX_INSTANCES = 72000;
const GRASS_MAX_VISIBLE = 4200;
const GRASS_VIEW_RADIUS = 54;
const GRASS_QUALITY_SCALE: Record<GrassQuality, number> = {
  low: 0.3,
  med: 0.62,
  high: 1.0,
};
/** Max distance (m) at which static props are still drawn in the main pass (deep fog beyond). */
const PROP_MAX_VIEW_DIST = 300;
const AMBIENT_MOTE_COUNT = 180;
export const MAX_DESERT_TORNADO_COUNT = 4;
/** Outer lathe top radius at t=1 (0.85 + 7.8 = 8.65m), used to scale visual radius 1:1 to sim vortex radius. */
export const BASE_TORNADO_VISUAL_RADIUS = 8.65;

export interface DesertTornadoVisualState {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  scaleXZ: number;
  scaleY: number;
  spinDir: 1 | -1;
  intensity: number;
}

/**
 * Pure 1:1 mapping from an authoritative `sampleDesertTornadoes()` vortex
 * to Three.js visual group world position and non-uniform radius/height scale.
 */
export function computeDesertTornadoVisualState(
  vortex: Readonly<DesertTornadoVortex>,
): DesertTornadoVisualState {
  const safeRadius = Number.isFinite(vortex.radius) && vortex.radius > 0.5 ? vortex.radius : BASE_TORNADO_VISUAL_RADIUS;
  const safeIntensity = Number.isFinite(vortex.intensity) ? Math.max(0.1, Math.min(1, vortex.intensity)) : 0.7;
  return {
    id: vortex.id,
    x: vortex.pos.x,
    y: vortex.pos.y,
    z: vortex.pos.z,
    radius: safeRadius,
    scaleXZ: safeRadius / BASE_TORNADO_VISUAL_RADIUS,
    scaleY: Math.max(0.55, 0.72 + safeIntensity * 0.45),
    spinDir: vortex.spinDir,
    intensity: safeIntensity,
  };
}

export interface BrazierLightPoint {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Minimal static merge (build-time only): flattens each geometry to non-indexed triangles and concatenates the
 * attributes present on the first geometry (position + optional normal/uv). Avoids pulling three/examples into
 * the bundle a second time.
 */
function mergeStaticGeometries(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (geos.length === 0) return null;
  const flat = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  const names = ['position', 'normal', 'uv'].filter((n) => flat.every((g) => g.getAttribute(n)));
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const itemSize = flat[0]!.getAttribute(name).itemSize;
    let total = 0;
    for (const g of flat) total += g.getAttribute(name).count * itemSize;
    const arr = new Float32Array(total);
    let off = 0;
    for (const g of flat) {
      const a = g.getAttribute(name) as THREE.BufferAttribute;
      arr.set(a.array as Float32Array, off);
      off += a.count * itemSize;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize));
  }
  for (let i = 0; i < flat.length; i++) if (flat[i] !== geos[i]) flat[i]!.dispose();
  out.computeBoundingSphere();
  return out;
}

function createLocalRng(seed: number): () => number {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface TerrainColorPalette {
  flatLow: number;
  flatMid: number;
  flatHigh: number;
  slopeRim: number;
  cliffLow: number;
  cliffHigh: number;
  aoTint: number;
  detailTexture: ProceduralTextureId;
  cliffTexture: ProceduralTextureId;
  /** World meters per ground texture tile (crisp pixel texel density, anti-tiled in the shader). */
  groundTileMeters?: number;
  cliffTileMeters?: number;
  grassRoot: number;
  grassTip: number;
  grassDensityScale: number;
  showGrass: boolean;
  dustColor: number;
  tornadoColor: number;
}

function getTerrainPalette(mapId: MapId, tier: MapTier): TerrainColorPalette {
  if (mapId === 'Desert') {
    if (tier === 2) {
      // StageDesert2: Twilight Desert (cool blue twilight dunes!)
      return {
        flatLow: 0x5c7db5,
        flatMid: 0x7ba0d9,
        flatHigh: 0xa6c8f5,
        slopeRim: 0x4c689e,
        cliffLow: 0x354773,
        cliffHigh: 0x50699c,
        aoTint: 0x222d52,
        detailTexture: 'terrain_desert',
        cliffTexture: 'desert_sandstone',
        grassRoot: 0x4b6e78,
        grassTip: 0x8cc8d9,
        grassDensityScale: 0.28,
        showGrass: true,
        dustColor: 0x99c4ff,
        tornadoColor: 0x7aa8e8,
      };
    }
    if (tier === 3) {
      // StageDesert3: Scorched Desert (crimson-rust dunes!)
      return {
        flatLow: 0x993a2b,
        flatMid: 0xc25238,
        flatHigh: 0xe3764d,
        slopeRim: 0x802b24,
        cliffLow: 0x591b1a,
        cliffHigh: 0x7a2824,
        aoTint: 0x331014,
        detailTexture: 'terrain_desert',
        cliffTexture: 'desert_sandstone',
        grassRoot: 0x6b2f24,
        grassTip: 0xd96b38,
        grassDensityScale: 0.24,
        showGrass: true,
        dustColor: 0xe68866,
        tornadoColor: 0xc94a36,
      };
    }
    // StageDesert1: Sun-bleached dusty peach-ochre sand dunes!
    return {
      flatLow: 0xb4834a,
      flatMid: 0xd2a066,
      flatHigh: 0xecc68a,
      slopeRim: 0xa06e3c,
      cliffLow: 0x7a5432,
      cliffHigh: 0xa87c4e,
      aoTint: 0x5c3e26,
      detailTexture: 'terrain_desert',
      cliffTexture: 'desert_sandstone',
      grassRoot: 0x6e5e38,
      grassTip: 0xb39a5c,
      grassDensityScale: 0.08,
      showGrass: true,
      dustColor: 0xf7dca0,
      tornadoColor: 0xd9a259,
    };
  }

  if (mapId === 'Graveyard') {
    // StageGraveyard: Haunted violet 19x19 flagstone & moody slate turf!
    return {
      flatLow: 0x2d2c47,
      flatMid: 0x3e3c5e,
      flatHigh: 0x524f78,
      slopeRim: 0x3d385c,
      cliffLow: 0x222038,
      cliffHigh: 0x393657,
      aoTint: 0x141224,
      detailTexture: 'terrain_graveyard',
      cliffTexture: 'graveyard_cobble',
      grassRoot: 0x2d244a,
      grassTip: 0x64548f,
      grassDensityScale: 0.25,
      showGrass: true,
      dustColor: 0xb299e6,
      tornadoColor: 0x8b6ec4,
    };
  }

  if (mapId === 'FinalBossMap') {
    // FinalBossMap: carved obsidian/basalt colosseum (dark value floor so gold inlays, magma & combatants pop)
    return {
      flatLow: 0x3b2a33,
      flatMid: 0x4a323b,
      flatHigh: 0x5a3c42,
      slopeRim: 0x4a2a28,
      cliffLow: 0x2a1a1e,
      cliffHigh: 0x452628,
      aoTint: 0x120a0d,
      groundTileMeters: 7,
      cliffTileMeters: 7,
      detailTexture: 'terrain_citadel',
      cliffTexture: 'desert_sandstone',
      grassRoot: 0x421c5e,
      grassTip: 0xb938ff,
      grassDensityScale: 0,
      showGrass: false,
      dustColor: 0xff9b42,
      tornadoColor: 0xff4d2e,
    };
  }

  // Forest T2 (Deep Twilight Woods — atmospheric indigo-slate mossy grass!) & T3 (Cursed Crimson-Ash)
  if (tier === 2) {
    return {
      flatLow: 0x273452,
      flatMid: 0x36486b,
      flatHigh: 0x485e87,
      slopeRim: 0x3a3b61,
      cliffLow: 0x282b47,
      cliffHigh: 0x42476b,
      aoTint: 0x171b33,
      detailTexture: 'terrain_grass',
      cliffTexture: 'terrain_cliff',
      grassRoot: 0x263252,
      grassTip: 0x566996,
      grassDensityScale: 0.28,
      showGrass: true,
      dustColor: 0x9c8ce0,
      tornadoColor: 0x6b56b3,
    };
  }
  if (tier === 3) {
    return {
      flatLow: 0x5c2f26,
      flatMid: 0x7d4232,
      flatHigh: 0x9e563b,
      slopeRim: 0x522624,
      cliffLow: 0x331b1a,
      cliffHigh: 0x522c28,
      aoTint: 0x1f0d0e,
      detailTexture: 'terrain_grass',
      cliffTexture: 'terrain_cliff',
      grassRoot: 0x542620,
      grassTip: 0xb85236,
      grassDensityScale: 0.24,
      showGrass: true,
      dustColor: 0xff7547,
      tornadoColor: 0xb83226,
    };
  }

  // Flagship StageForest1: Cohesive Earthy Valheim Olive-Moss Forest Turf & Weathered Grey Stone Cliffs!
  return {
    flatLow: 0x355025,
    flatMid: 0x41672f,
    flatHigh: 0x608538,
    slopeRim: 0x4f634b,
    cliffLow: 0x576168,
    cliffHigh: 0x7b858c,
    aoTint: 0x112720,
    detailTexture: 'terrain_grass',
    cliffTexture: 'terrain_cliff',
    grassRoot: 0x2b451f,
    grassTip: 0x5c8236,
    grassDensityScale: 0.28,
    showGrass: true,
    dustColor: 0xe6f2c2,
    tornadoColor: 0x88b872,
  };
}

interface DesertTornadoRig {
  group: THREE.Group;
  tiers: THREE.Mesh[];
  vortexId: number;
  visualRadius: number;
}

export class TerrainMeshBuilder {
  public readonly rootGroup = new THREE.Group();
  private readonly staticGroup = new THREE.Group();
  private readonly featuresGroup = new THREE.Group();

  private readonly assets: AssetRegistry;
  private terrainMat: THREE.ShaderMaterial | null = null;
  private grassMesh: THREE.InstancedMesh | null = null;
  private grassMat: THREE.ShaderMaterial | null = null;
  private railMat: THREE.ShaderMaterial | null = null;
  private magmaRimMat: THREE.ShaderMaterial | null = null;
  private jumpPadRings: THREE.Mesh[] = [];

  // Ambient floating biome particles & flickering sanctuary braziers (ZERO per-frame allocs!)
  private ambientMotesMesh: THREE.InstancedMesh | null = null;
  private readonly ambientMoteSeed = new Float32Array(AMBIENT_MOTE_COUNT * 4);
  private readonly desertTornadoes: DesertTornadoRig[] = [];
  private activeDesertTornadoCount = 0;
  private lastSandstormIntensity = 0;
  private readonly brazierLights: BrazierLightPoint[] = [];
  private readonly brazierFlames: THREE.Mesh[] = [];
  private readonly cameraObstacles: CameraObstacleVolume[] = [];
  private currentSeed = 1;
  /** Frustum/shadow-compacted static prop batches (trees, towers, ruins, rocks). */
  private readonly propBatches: CulledInstanceBatch[] = [];
  /** Camera-local ground dressing fields (grass + biome scatter). */
  private grassField: CellInstanceField | null = null;
  private readonly scatterFields: CellInstanceField[] = [];

  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];
  private readonly featureGeometries: THREE.BufferGeometry[] = [];
  private readonly featureMaterials: THREE.Material[] = [];

  private currentTerrain: ITerrainSampler | null = null;
  private currentMapId: MapId = 'Forest';
  private currentMapTier: MapTier = 1;
  private currentGrassQuality: GrassQuality = 'high';
  private builtRailsLen = -1;
  private builtFirstRailId = -1;
  private builtPadsLen = -1;
  private builtFirstPadId = -1;

  // Soft radial-gradient contact shadow under player (pre-allocated)
  private readonly contactShadow: THREE.Mesh;
  private readonly contactShadowGeo: THREE.PlaneGeometry;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;

  // Scratch math objects for ZERO-GC updates
  private readonly _up = new THREE.Vector3(0, 1, 0);
  private readonly _normal = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _mat = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _euler = new THREE.Euler();
  private readonly _scale = new THREE.Vector3();
  private readonly _lavaColor = new THREE.Color(0xff4214);
  private readonly _lavaBase = new THREE.Color(1.0, 0.72, 0.56);
  private readonly _white = new THREE.Color(0xffffff);
  private readonly _black = new THREE.Color(0x000000);
  private floorIsLavaActive = false;

  constructor(assets: AssetRegistry) {
    this.assets = assets;
    this.rootGroup.name = 'TerrainRoot';
    this.rootGroup.add(this.staticGroup, this.featuresGroup);

    this.contactShadowGeo = new THREE.PlaneGeometry(2.35, 2.35);
    this.contactShadowGeo.rotateX(-Math.PI * 0.5);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: getSoftContactShadowTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.contactShadow = new THREE.Mesh(this.contactShadowGeo, this.contactShadowMat);
    this.contactShadow.renderOrder = 1;
    this.rootGroup.add(this.contactShadow);
  }

  public buildMap(
    mapId: MapId,
    mapTier: MapTier,
    seed: number,
    terrain: ITerrainSampler,
    grassQuality: GrassQuality,
  ): void {
    this.clearStatic();
    this.clearFeatures();

    this.currentMapId = mapId;
    this.currentMapTier = mapTier;
    this.currentSeed = seed;
    this.currentTerrain = terrain;
    this.currentGrassQuality = grassQuality;
    this.builtRailsLen = -1;
    this.builtFirstRailId = -1;
    this.builtPadsLen = -1;
    this.builtFirstPadId = -1;

    const palette = getTerrainPalette(mapId, mapTier);
    const rng = createLocalRng(seed ^ (mapTier * 7919));

    this.buildTerrainSurface(mapId, terrain, palette, seed);
    this.buildBoundaryEnvironment(mapId, terrain, palette, rng);
    // Keep Sanctuary Braziers strictly for FinalBossMap & Graveyard — Forest & Desert stay pure open Valheim/wilderness!
    if (mapId === 'FinalBossMap' || mapId === 'Graveyard') {
      this.buildSanctuaryBraziers(mapId, mapTier, terrain);
    }
    this.buildProceduralProps(mapId, mapTier, terrain, rng);
    this.buildWindGrass(terrain, palette, rng, grassQuality);
    this.buildAmbientAtmosphere(mapId, mapTier, terrain, palette, rng);
  }

  /**
   * Returns the nearest glowing sanctuary brazier for real-time warm firelight illumination.
   */
  public getNearestBrazier(x: number, z: number): BrazierLightPoint | null {
    let best: BrazierLightPoint | null = null;
    let bestSq = 28 * 28;
    for (let i = 0; i < this.brazierLights.length; i++) {
      const b = this.brazierLights[i]!;
      const dx = b.x - x;
      const dz = b.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = b;
      }
    }
    return best;
  }

  /**
   * Returns static solid prop obstacle volumes (towers, walls, piers, boulders) built for the active
   * map so the 3rd-person camera spring-arm never clips inside hollow BackSide outline shells.
   */
  public getCameraObstacles(): readonly CameraObstacleVolume[] {
    return this.cameraObstacles;
  }

  public setGrassQuality(quality: GrassQuality): void {
    this.currentGrassQuality = quality;
    if (this.grassField) this.grassField.setDensityScale(GRASS_QUALITY_SCALE[quality]);
    const scatterScale = quality === 'low' ? 0.45 : quality === 'med' ? 0.75 : 1.0;
    for (let i = 0; i < this.scatterFields.length; i++) this.scatterFields[i]!.setDensityScale(scatterScale);
  }

  /**
   * Per-frame zero-allocation visibility compaction for static props (main pass + shadow pass subsets)
   * and camera-local ground dressing.
   */
  public updateVisibility(
    frustum: THREE.Frustum,
    camX: number,
    camZ: number,
    fx: number,
    fy: number,
    fz: number,
    shadow: ShadowRegion,
  ): void {
    for (let i = 0; i < this.propBatches.length; i++) {
      this.propBatches[i]!.update(frustum, camX, camZ, PROP_MAX_VIEW_DIST, shadow);
    }
    if (this.grassField) this.grassField.update(frustum, camX, camZ, fx, fy, fz);
    for (let i = 0; i < this.scatterFields.length; i++) {
      this.scatterFields[i]!.update(frustum, camX, camZ, fx, fy, fz);
    }
  }

  /**
   * Toggles glowing molten lava floor tint for "The Floor is Lava" challenge (ZERO allocations!).
   */
  public setFloorIsLava(active: boolean, timeSec: number): void {
    if (!this.terrainMat) return;
    if (!active && !this.floorIsLavaActive) return;
    this.floorIsLavaActive = active;

    const uBase = this.terrainMat.uniforms.uBaseColor?.value as THREE.Color | undefined;
    const uEmissive = this.terrainMat.uniforms.uEmissive?.value as THREE.Color | undefined;
    const uEmissiveInt = this.terrainMat.uniforms.uEmissiveIntensity;

    if (active) {
      const pulse = 0.26 + Math.sin(timeSec * 4.5) * 0.08;
      if (uBase) uBase.copy(this._lavaBase);
      if (uEmissive) uEmissive.copy(this._lavaColor);
      if (uEmissiveInt) uEmissiveInt.value = pulse;
    } else {
      if (uBase) uBase.copy(this._white);
      if (uEmissive) uEmissive.copy(this._black);
      if (uEmissiveInt) uEmissiveInt.value = 0;
    }
  }

  public refreshTextures(): void {
    if (this.terrainMat) {
      const pal = getTerrainPalette(this.currentMapId, this.currentMapTier);
      setMkTerrainTextures(
        this.terrainMat,
        this.assets.getTexture(pal.detailTexture),
        this.assets.getTexture(pal.cliffTexture),
      );
    }
    if (this.railMat) {
      setMkToonTexture(this.railMat, this.assets.getTexture('rail_energy'));
    }
    if (this.magmaRimMat) {
      setMkToonTexture(this.magmaRimMat, this.assets.getTexture('citadel_magma'));
    }
  }

  public ensureWorldFeatures(
    rails: readonly RailSplineDef[],
    jumpPads: readonly JumpPadDef[],
  ): void {
    const rLen = rails.length;
    const rFirst = rLen > 0 ? rails[0]!.id : -1;
    const pLen = jumpPads.length;
    const pFirst = pLen > 0 ? jumpPads[0]!.id : -1;
    if (
      rLen === this.builtRailsLen &&
      rFirst === this.builtFirstRailId &&
      pLen === this.builtPadsLen &&
      pFirst === this.builtFirstPadId
    ) {
      return;
    }
    this.builtRailsLen = rLen;
    this.builtFirstRailId = rFirst;
    this.builtPadsLen = pLen;
    this.builtFirstPadId = pFirst;
    this.clearFeatures();
    if (!this.currentTerrain) return;

    this.buildRailMeshes(rails, this.currentTerrain);
    this.buildJumpPadMeshes(jumpPads, this.currentTerrain);
    this.featuresGroup.traverse(object => {
      if (object instanceof THREE.Mesh && !object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
    });
  }

  /**
   * Returns live read-only snapshots of active Desert tornado visual meshes
   * (world x/y/z and visual radius directly from the rendered Three.js groups).
   */
  public getActiveDesertTornadoVisuals(): Array<{
    id: number;
    x: number;
    y: number;
    z: number;
    radius: number;
  }> {
    const out: Array<{ id: number; x: number; y: number; z: number; radius: number }> = [];
    for (let i = 0; i < this.desertTornadoes.length; i++) {
      const rig = this.desertTornadoes[i]!;
      if (!rig.group.visible) continue;
      out.push({
        id: rig.vortexId,
        x: rig.group.position.x,
        y: rig.group.position.y,
        z: rig.group.position.z,
        radius: rig.visualRadius,
      });
    }
    return out;
  }

  public getDesertSandstormIntensity(): number {
    return this.currentMapId === 'Desert' ? this.lastSandstormIntensity : 0;
  }

  /**
   * Updates animated world prop cues (jump pad rings, Desert sandstorm motes, Desert tornadoes,
   * FinalBossMap magma rim pulse) with ZERO per-frame geometry/material allocations!
   */
  public updateAnimatedProps(
    timeSec: number,
    playerX = 0,
    playerZ = 0,
    simTimeSec?: number,
    simSeed?: number,
  ): void {
    // 1. Pulsing Jump Pad chevrons
    const padCount = this.jumpPadRings.length;
    for (let i = 0; i < padCount; i++) {
      const ring = this.jumpPadRings[i]!;
      const phase = (timeSec * 1.85 + i * 0.37) % 1.0;
      ring.position.y = 0.28 + phase * 1.45;
      const s = 0.82 + phase * 0.38;
      ring.scale.set(s, s, 1);
    }

    // 2. FinalBossMap glowing magma/void chasm rim pulse & flickering Sanctuary Brazier flames!
    if (this.magmaRimMat) {
      const uInt = this.magmaRimMat.uniforms.uEmissiveIntensity;
      if (uInt) uInt.value = 1.42 + Math.sin(timeSec * 2.8) * 0.24;
    }
    for (let i = 0; i < this.brazierFlames.length; i++) {
      const fl = this.brazierFlames[i]!;
      const flicker = 0.88 + Math.sin(timeSec * 11.5 + i * 2.1) * 0.14 + Math.cos(timeSec * 17.3 + i) * 0.08;
      fl.scale.set(0.92 + Math.sin(timeSec * 8.4 + i) * 0.1, flicker * 1.15, 0.92 + Math.cos(timeSec * 7.8 + i) * 0.1);
      fl.rotation.y = timeSec * 1.8 + i;
    }

    // 3. All-Biome Ambient Atmospheric Particles (pollen/fireflies/embers/sand/soul-wisps!)
    if (this.ambientMotesMesh) {
      const span = 104;
      const half = span * 0.5;
      const isDesert = this.currentMapId === 'Desert';
      const isRising =
        this.currentMapId === 'FinalBossMap' ||
        this.currentMapId === 'Graveyard' ||
        (this.currentMapId === 'Forest' && this.currentMapTier === 3);
      const windX = isDesert ? timeSec * 15.5 : isRising ? timeSec * 1.6 : timeSec * 2.4;
      const windZ = isDesert ? timeSec * 6.8 : isRising ? timeSec * 0.9 : timeSec * 1.4;
      const riseRate = isRising ? 2.2 : 0.35;

      for (let i = 0; i < AMBIENT_MOTE_COUNT; i++) {
        const b = i * 4;
        const ox = this.ambientMoteSeed[b]!;
        const oy = this.ambientMoteSeed[b + 1]!;
        const oz = this.ambientMoteSeed[b + 2]!;
        const sc = this.ambientMoteSeed[b + 3]!;

        const wx = (((ox + windX - playerX + half) % span) + span) % span - half + playerX;
        const wz = (((oz + windZ - playerZ + half) % span) + span) % span - half + playerZ;
        const groundY = this.currentTerrain ? this.currentTerrain.sample(wx, wz).height : 0;
        const yCycle = (((oy + timeSec * riseRate) % 13.0) + 13.0) % 13.0;
        const wy = groundY + 0.65 + yCycle + Math.sin(timeSec * 2.1 + i * 0.7) * 0.75;

        this._pos.set(wx, wy, wz);
        this._euler.set(timeSec * 2.2 + i, timeSec * 3.1 + i, 0);
        this._quat.setFromEuler(this._euler);
        const pulse = isDesert ? 1.0 : 0.72 + Math.sin(timeSec * 4.5 + i * 1.3) * 0.32;
        if (isDesert) {
          this._scale.set(sc * 1.65, sc * 0.65, sc * 0.65);
        } else {
          this._scale.setScalar(sc * pulse);
        }
        this._mat.compose(this._pos, this._quat, this._scale);
        this.ambientMotesMesh.setMatrixAt(i, this._mat);
      }
      this.ambientMotesMesh.instanceMatrix.needsUpdate = true;
    }

    // 4. Towering spinning Desert Tornado cyclone funnels synced 1:1 to authoritative sim physics!
    if (this.currentMapId === 'Desert' && this.desertTornadoes.length > 0 && this.currentTerrain) {
      const authoritativeTimeSec =
        simTimeSec !== undefined && Number.isFinite(simTimeSec) ? simTimeSec : timeSec;
      const authoritativeSeed =
        simSeed !== undefined && Number.isFinite(simSeed) ? simSeed : this.currentSeed;
      const field = sampleDesertTornadoes(
        authoritativeTimeSec,
        authoritativeSeed,
        this.currentTerrain.arenaRadius,
        this.currentTerrain,
      );
      this.lastSandstormIntensity = field.sandstormIntensity;
      this.activeDesertTornadoCount = Math.min(field.tornadoes.length, this.desertTornadoes.length);

      for (let i = 0; i < this.desertTornadoes.length; i++) {
        const tRig = this.desertTornadoes[i]!;
        if (i >= this.activeDesertTornadoCount) {
          tRig.group.visible = false;
          continue;
        }
        const vortex = field.tornadoes[i]!;
        const vis = computeDesertTornadoVisualState(vortex);

        tRig.vortexId = vis.id;
        tRig.visualRadius = vis.radius;
        tRig.group.visible = true;
        tRig.group.position.set(vis.x, vis.y, vis.z);
        tRig.group.scale.set(vis.scaleXZ, vis.scaleY, vis.scaleXZ);
        // Subtle leaning sway of towering funnel
        tRig.group.rotation.set(
          Math.sin(timeSec * 1.8 + i) * 0.06,
          0,
          Math.cos(timeSec * 1.5 + i) * 0.06,
        );
        for (let k = 0; k < tRig.tiers.length; k++) {
          const tierMesh = tRig.tiers[k]!;
          tierMesh.rotation.y =
            timeSec * (5.5 + k * 1.4) * vis.spinDir * (k % 2 === 0 ? 1 : -0.85);
        }
      }
    } else {
      this.activeDesertTornadoCount = 0;
      this.lastSandstormIntensity = 0;
    }
  }

  public updateContactShadow(
    playerX: number,
    playerY: number,
    playerZ: number,
    visible: boolean,
  ): void {
    if (!visible || !this.currentTerrain) {
      this.contactShadow.visible = false;
      return;
    }
    const sample = this.currentTerrain.sample(playerX, playerZ);
    const heightAboveGround = Math.max(0, playerY - sample.height);
    if (heightAboveGround > 16) {
      this.contactShadow.visible = false;
      return;
    }

    this.contactShadow.visible = true;
    this.contactShadow.position.set(playerX, sample.height + 0.06, playerZ);
    this._normal.set(sample.normal.x, sample.normal.y, sample.normal.z).normalize();
    this._quat.setFromUnitVectors(this._up, this._normal);
    this.contactShadow.quaternion.copy(this._quat);

    const t = Math.min(1, heightAboveGround / 12);
    const scale = 1.0 - t * 0.52;
    this.contactShadow.scale.setScalar(scale);
    this.contactShadowMat.opacity = 0.87 * (1.0 - t * 0.76);
  }

  // ---- Internal Builders ----

  private buildTerrainSurface(
    mapId: MapId,
    terrain: ITerrainSampler,
    palette: TerrainColorPalette,
    seed: number,
  ): void {
    const gridCells = mapId === 'Graveyard' ? 128 : 120;
    const span = Math.max(300, terrain.arenaRadius * 2 + 12);
    const halfSpan = span * 0.5;
    const step = span / gridCells;
    const vertsPerSide = gridCells + 1;

    const heights = new Float32Array(vertsPerSide * vertsPerSide);
    const slopes = new Float32Array(vertsPerSide * vertsPerSide);
    const tags = new Uint8Array(vertsPerSide * vertsPerSide); // 0=normal, 1=crypt, 2=void

    let minH = Infinity;
    let maxH = -Infinity;
    for (let gz = 0; gz < vertsPerSide; gz++) {
      const wz = -halfSpan + gz * step;
      for (let gx = 0; gx < vertsPerSide; gx++) {
        const wx = -halfSpan + gx * step;
        const idx = gz * vertsPerSide + gx;
        const s = terrain.sample(wx, wz);
        const h = Number.isFinite(s.height) ? s.height : 0;
        heights[idx] = h;
        slopes[idx] = Number.isFinite(s.slopeAngleRad) ? s.slopeAngleRad : 0;
        tags[idx] = !s.inBounds || s.surfaceTag === 'void' ? 2 : s.surfaceTag === 'crypt' ? 1 : 0;
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
    const hRange = Math.max(1, maxH - minH);

    // Subtle baked cliff-base AO per vertex
    const aoFactors = new Float32Array(vertsPerSide * vertsPerSide);
    for (let gz = 0; gz < vertsPerSide; gz++) {
      for (let gx = 0; gx < vertsPerSide; gx++) {
        const idx = gz * vertsPerSide + gx;
        const centerH = heights[idx]!;
        let maxNeighborDiff = 0;
        for (let dz = -1; dz <= 1; dz++) {
          const nz = gz + dz;
          if (nz < 0 || nz >= vertsPerSide) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= vertsPerSide) continue;
            const diff = heights[nz * vertsPerSide + nx]! - centerH;
            if (diff > maxNeighborDiff) maxNeighborDiff = diff;
          }
        }
        aoFactors[idx] = Math.min(0.45, Math.max(0, (maxNeighborDiff - 0.85) * 0.14));
      }
    }

    const quadCount = gridCells * gridCells;
    const vertCount = quadCount * 6;
    const positions = new Float32Array(vertCount * 3);
    const uvs = new Float32Array(vertCount * 2);
    const colors = new Float32Array(vertCount * 3);

    const colFlatLow = new THREE.Color(palette.flatLow);
    const colFlatMid = new THREE.Color(palette.flatMid);
    const colFlatHigh = new THREE.Color(palette.flatHigh);
    const colSlopeRim = new THREE.Color(palette.slopeRim);
    const colCliffLow = new THREE.Color(palette.cliffLow);
    const colCliffHigh = new THREE.Color(palette.cliffHigh);
    const colAo = new THREE.Color(palette.aoTint);
    const colGoldTrim = new THREE.Color(0xf5c542);
    const colCrypt = new THREE.Color(0x523b7a);
    const colGraveLane = new THREE.Color(0x41485d);
    const colMagmaEdge = new THREE.Color(0xd93826);
    const tmpCol = new THREE.Color();

    const uvTileScale = 1 / 5.0;
    const arenaR = terrain.arenaRadius;
    let outIdx = 0;

    const writeTri = (
      ax: number, ay: number, az: number, aoA: number,
      bx: number, by: number, bz: number, aoB: number,
      cx: number, cy: number, cz: number, aoC: number,
      slopeAvg: number,
      cellHash: number,
      tagCode: number,
    ) => {
      const avgX = (ax + bx + cx) / 3;
      const avgY = (ay + by + cy) / 3;
      const avgZ = (az + bz + cz) / 3;
      const normH = Math.min(1, Math.max(0, (avgY - minH) / hRange));

      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const faceUp = Math.abs(ny) / nLen;
      const effectiveSlope = Math.max(slopeAvg, Math.acos(Math.min(1, faceUp)));

      if (effectiveSlope >= 0.62) {
        tmpCol.copy(colCliffLow).lerp(colCliffHigh, (normH * 0.7 + cellHash * 0.3) % 1);
      } else if (effectiveSlope >= 0.38) {
        tmpCol.copy(colSlopeRim).lerp(colCliffHigh, (effectiveSlope - 0.38) / 0.24);
      } else {
        if (normH < 0.5) {
          tmpCol.copy(colFlatLow).lerp(colFlatMid, normH * 2);
        } else {
          tmpCol.copy(colFlatMid).lerp(colFlatHigh, (normH - 0.5) * 2);
        }

        // Biome-specific stylized surface details!
        if (mapId === 'Desert') {
          // Crisp sandstone dune contour bands!
          const band = Math.sin(avgY * 1.45 + avgX * 0.04) * 0.5 + 0.5;
          tmpCol.multiplyScalar(0.92 + band * 0.14);
        } else if (mapId === 'Graveyard') {
          if (tagCode === 1) {
            tmpCol.lerp(colCrypt, 0.55);
          } else {
            // Crisp flagstone graveyard avenue lanes every 20m matching 19x19 grid!
            const lx = Math.abs(((avgX + 10) % 20 + 20) % 20 - 10);
            const lz = Math.abs(((avgZ + 10) % 20 + 20) % 20 - 10);
            if (lx < 2.4 || lz < 2.4) {
              tmpCol.lerp(colGraveLane, 0.45);
            }
          }
          tmpCol.multiplyScalar(0.95 + cellHash * 0.09);
        } else if (mapId === 'FinalBossMap') {
          // Clean smooth obsidian-violet colosseum floor — ALL razor-sharp gold rings & 11 spokes are rendered analytically in MK_TERRAIN_FRAGMENT_SHADER (ZERO jagged triangles!)
          const r = Math.hypot(avgX, avgZ);
          if (r > arenaR - 1.2) {
            tmpCol.lerp(colMagmaEdge, 0.65);
          } else {
            const radialTone = 0.94 + Math.min(0.14, (r / Math.max(1, arenaR)) * 0.12);
            tmpCol.multiplyScalar(radialTone);
          }
        } else {
          tmpCol.multiplyScalar(0.95 + cellHash * 0.1);
        }
      }

      const verts: [number, number, number, number][] = [
        [ax, ay, az, aoA],
        [bx, by, bz, aoB],
        [cx, cy, cz, aoC],
      ];

      for (let i = 0; i < 3; i++) {
        const v = verts[i]!;
        const o3 = outIdx * 3;
        const o2 = outIdx * 2;
        positions[o3] = v[0];
        positions[o3 + 1] = v[1];
        positions[o3 + 2] = v[2];
        uvs[o2] = v[0] * uvTileScale;
        uvs[o2 + 1] = v[2] * uvTileScale;

        const ao = v[3];
        colors[o3] = tmpCol.r * (1 - ao) + colAo.r * ao;
        colors[o3 + 1] = tmpCol.g * (1 - ao) + colAo.g * ao;
        colors[o3 + 2] = tmpCol.b * (1 - ao) + colAo.b * ao;
        outIdx++;
      }
    };

    for (let gz = 0; gz < gridCells; gz++) {
      const z0 = -halfSpan + gz * step;
      const z1 = z0 + step;
      for (let gx = 0; gx < gridCells; gx++) {
        const x0 = -halfSpan + gx * step;
        const x1 = x0 + step;

        const i00 = gz * vertsPerSide + gx;
        const i10 = i00 + 1;
        const i01 = i00 + vertsPerSide;
        const i11 = i01 + 1;

        const h00 = heights[i00]!;
        const h10 = heights[i10]!;
        const h01 = heights[i01]!;
        const h11 = heights[i11]!;

        const s00 = slopes[i00]!;
        const s10 = slopes[i10]!;
        const s01 = slopes[i01]!;
        const s11 = slopes[i11]!;

        const ao00 = aoFactors[i00]!;
        const ao10 = aoFactors[i10]!;
        const ao01 = aoFactors[i01]!;
        const ao11 = aoFactors[i11]!;

        const tag = tags[i00]!;
        const hBits = Math.imul(gx * 73856093 ^ gz * 19349663 ^ seed, 2654435761) >>> 0;
        const cellHash = (hBits & 255) / 255;

        writeTri(x0, h00, z0, ao00, x0, h01, z1, ao01, x1, h10, z0, ao10, (s00 + s01 + s10) / 3, cellHash, tag);
        writeTri(x1, h10, z0, ao10, x0, h01, z1, ao01, x1, h11, z1, ao11, (s10 + s01 + s11) / 3, cellHash, tag);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const biomeMode: 0 | 1 | 2 | 3 =
      mapId === 'Desert'
        ? 1
        : mapId === 'Graveyard'
          ? 2
          : mapId === 'FinalBossMap'
            ? 3
            : 0;

    const mat = createMkTerrainMaterial({
      groundMap: this.assets.getTexture(palette.detailTexture),
      cliffMap: this.assets.getTexture(palette.cliffTexture),
      rimStrength: mapId === 'FinalBossMap' ? 0.24 : 0.16,
      rimColor:
        mapId === 'FinalBossMap'
          ? 0xffc83b
          : mapId === 'Desert'
            ? 0xffe4a3
            : mapId === 'Graveyard'
              ? 0xbba3f5
              : 0xc2f7ff,
      biomeMode,
      arenaRadius: terrain.arenaRadius,
      groundTileMeters: palette.groundTileMeters,
      cliffTileMeters: palette.cliffTileMeters,
    });
    this.terrainMat = mat;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.staticGroup.add(mesh);
    this.disposableGeometries.push(geo);
    this.disposableMaterials.push(mat);
  }

  private buildBoundaryEnvironment(
    mapId: MapId,
    terrain: ITerrainSampler,
    palette: TerrainColorPalette,
    rng: () => number,
  ): void {
    if (mapId === 'FinalBossMap') {
      // Glowing molten Magma / Void Chasm Ring encircling the circular Obsidian Colosseum!
      const innerR = Math.max(60, terrain.arenaRadius - 2);
      const outerR = innerR + 64;
      const rimGeo = new THREE.RingGeometry(innerR, outerR, 44, 3);
      rimGeo.rotateX(-Math.PI * 0.5);
      const rimMat = createMkToonMaterial({
        color: 0xff5a1f,
        map: this.assets.getTexture('citadel_magma'),
        uvScale: [12, 12],
        emissive: 0xff3b1f,
        emissiveIntensity: 0.92,
        side: THREE.DoubleSide,
      });
      this.magmaRimMat = rimMat;
      const rimMesh = new THREE.Mesh(rimGeo, rimMat);
      rimMesh.position.y = -0.35;
      this.staticGroup.add(rimMesh);
      this.disposableGeometries.push(rimGeo);
      this.disposableMaterials.push(rimMat);

      // Symmetrical Colosseum Perimeter Obsidian-Bronze Monoliths (22 around rim!)
      const pillarPair = this.assets.builtIn.getPropGeometryPair('citadel_pillar');
      const pillarMat = createMkToonMaterial({
        color: 0xffffff,
        map: this.assets.getTexture(pillarPair.textureKey),
        mapStrength: 0.80,
        vertexColors: true,
        emissive: pillarPair.emissiveHex ?? 0x000000,
        emissiveIntensity: pillarPair.emissiveIntensity ?? 0.10,
        rimStrength: 0.24,
        rimColor: 0xffb84d,
      });
      const pillarOutMat = createOutlineMaterial(pillarPair.outlineThickness, 0x08060e);
      const pCount = 22;
      const pInst = new THREE.InstancedMesh(pillarPair.geometry, pillarMat, pCount);
      const pOut = new THREE.InstancedMesh(pillarPair.outlineGeometry, pillarOutMat, pCount);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < pCount; i++) {
        const angle = (i / pCount) * Math.PI * 2;
        const r = terrain.arenaRadius - 2.5;
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        const h = terrain.sample(x, z).height;
        dummy.position.set(x, h - 0.3, z);
        dummy.rotation.set(0, -angle, 0);
        const sc = i % 2 === 0 ? 1.45 : 1.1;
        dummy.scale.set(sc, sc * 1.15, sc);
        dummy.updateMatrix();
        pInst.setMatrixAt(i, dummy.matrix);
        pOut.setMatrixAt(i, dummy.matrix);
      }
      pInst.instanceMatrix.needsUpdate = true;
      pOut.instanceMatrix.needsUpdate = true;
      pInst.frustumCulled = false;
      pOut.frustumCulled = false;
      this.staticGroup.add(pInst, pOut);
      this.disposableMaterials.push(pillarMat, pillarOutMat);
      return;
    }

    // Broad rolling weathered boundary cliff ridges & rounded foothills (clean natural skyline!)
    const count = 48;
    const radius = terrain.arenaRadius + 7.5;
    const geoA = createCraggySpireGeometry(11.5, 11.2, 19, 0.72);
    const geoOutA = createSmoothOutlineGeometry(geoA);
    const mat = createMkToonMaterial({
      color: palette.cliffHigh,
      map: this.assets.getTexture(palette.cliffTexture),
      mapStrength: 0.82,
      rimStrength: 0.14,
      flatShading: true,
      hatchStrength: 0.0,
    });
    const outMat = createOutlineMaterial(0.06, 0x10131a);
    const inst = new THREE.InstancedMesh(geoA, mat, count);
    const instOut = new THREE.InstancedMesh(geoOutA, outMat, count);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.06;
      const r = radius + (rng() - 0.25) * 7.5;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;
      const s = terrain.sample(
        Math.cos(angle) * (terrain.arenaRadius - 2),
        Math.sin(angle) * (terrain.arenaRadius - 2),
      );
      dummy.position.set(x, s.height - 3.2, z);
      dummy.rotation.set((rng() - 0.5) * 0.10, rng() * Math.PI * 2, (rng() - 0.5) * 0.10);
      const sx = 1.15 + rng() * 1.15;
      const sy = (i % 3 === 0 ? 0.85 : 0.48) + rng() * 0.42;
      dummy.scale.set(sx, sy, sx * (0.85 + rng() * 0.35));
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      instOut.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    instOut.instanceMatrix.needsUpdate = true;
    inst.frustumCulled = false;
    instOut.frustumCulled = false;
    this.staticGroup.add(inst, instOut);
    this.disposableGeometries.push(geoA, geoOutA);
    this.disposableMaterials.push(mat, outMat);
  }

  /**
   * Places Hades-inspired flickering bronze & stone Sanctuary Braziers around spawn & cardinal vistas,
   * creating rich warm firelight landmarks & focal framing on the Title Screen and in every biome!
   */
  private buildSanctuaryBraziers(
    mapId: MapId,
    mapTier: MapTier,
    terrain: ITerrainSampler,
  ): void {
    const spawn = terrain.getSpawnPoint();
    const isGrave = mapId === 'Graveyard';
    const isCitadel = mapId === 'FinalBossMap';
    const isDesert = mapId === 'Desert';

    const flameHex = isGrave
      ? 0xb95cff
      : isCitadel
        ? 0xff4d1f
        : mapId === 'Forest' && mapTier === 2
          ? 0x5cf7ff
          : 0xff7b1f;
    const coreHex = isGrave ? 0xe9d5ff : 0xfff3a8;
    const lightRgb: [number, number, number] = isGrave
      ? [0.72, 0.35, 1.0]
      : mapId === 'Forest' && mapTier === 2
        ? [0.35, 0.92, 1.0]
        : [1.0, 0.56, 0.18];

    const stoneMat = createMkToonMaterial({
      color: isDesert ? 0xc7813c : isCitadel ? 0x261b38 : isGrave ? 0x454c63 : 0x627080,
      map: this.assets.getTexture(isDesert ? 'desert_sandstone' : isCitadel ? 'citadel_obsidian' : 'shrine_rune'),
      mapStrength: 0.55,
      rimStrength: 0.36,
      gloss: 0.45,
    });
    const goldMat = createMkToonMaterial({
      color: 0xe6b43c,
      rimStrength: 0.55,
      rimColor: 0xfff3b0,
      gloss: 0.78,
    });
    const flameMat = createMkToonMaterial({
      color: flameHex,
      emissive: flameHex,
      emissiveIntensity: 1.65,
      rimStrength: 0.65,
      rimColor: coreHex,
    });
    const outMat = createOutlineMaterial(0.056, 0x080712);

    const pedPoints = [
      new THREE.Vector2(0.68, 0.0),
      new THREE.Vector2(0.64, 0.16),
      new THREE.Vector2(0.46, 0.28),
      new THREE.Vector2(0.32, 0.65),
      new THREE.Vector2(0.26, 1.18),
      new THREE.Vector2(0.40, 1.38),
      new THREE.Vector2(0.32, 1.48),
    ];
    const bowlPoints = [
      new THREE.Vector2(0.28, 0.0),
      new THREE.Vector2(0.56, 0.16),
      new THREE.Vector2(0.76, 0.44),
      new THREE.Vector2(0.84, 0.56),
      new THREE.Vector2(0.70, 0.58),
      new THREE.Vector2(0.52, 0.34),
    ];
    const pedGeo = new THREE.LatheGeometry(pedPoints, 8);
    const bowlGeo = new THREE.LatheGeometry(bowlPoints, 8);
    const prongGeo = new THREE.ConeGeometry(0.11, 0.58, 4);
    const emberBedGeo = new THREE.CylinderGeometry(0.56, 0.42, 0.12, 8);

    // Stylized multi-tongue curling cel-shaded Hades flame cluster!
    const flameOuterMat = createMkToonMaterial({
      color: isGrave ? 0x9333ea : 0xe63917,
      emissive: isGrave ? 0xa855f7 : 0xff4514,
      emissiveIntensity: 1.45,
      rimStrength: 0.6,
      rimColor: coreHex,
    });
    const flameCoreMat = createMkToonMaterial({
      color: coreHex,
      emissive: coreHex,
      emissiveIntensity: 1.85,
      rimStrength: 0.5,
      rimColor: 0xffffff,
    });
    const mainTongueGeo = new THREE.ConeGeometry(0.30, 1.18, 6);
    mainTongueGeo.translate(0, 0.52, 0);
    const sideTongueGeo = new THREE.ConeGeometry(0.20, 0.82, 5);
    sideTongueGeo.translate(0, 0.36, 0);
    const coreTongueGeo = new THREE.ConeGeometry(0.17, 0.68, 6);
    coreTongueGeo.translate(0, 0.30, 0);

    const pedOut = createSmoothOutlineGeometry(pedGeo);
    const bowlOut = createSmoothOutlineGeometry(bowlGeo);
    const prongOut = createSmoothOutlineGeometry(prongGeo);

    this.disposableGeometries.push(
      pedGeo,
      bowlGeo,
      prongGeo,
      emberBedGeo,
      mainTongueGeo,
      sideTongueGeo,
      coreTongueGeo,
      pedOut,
      bowlOut,
      prongOut,
    );
    this.disposableMaterials.push(stoneMat, goldMat, flameMat, flameOuterMat, flameCoreMat, outMat);

    // Carefully angled 6-brazier sanctuary circle (frames the hero vista without blocking bottom camera corners!)
    const ringRadius = isCitadel ? 25.0 : 15.8;
    const angles = [0.42, 1.18, 2.08, 2.86, 4.12, 5.28];
    // Batch the fixed bronze/stone pieces by geometry. Keep only the flame pivots animated.
    const bases = new Map<THREE.BufferGeometry, THREE.InstancedMesh>();
    const bakeBase = (mesh: THREE.Mesh) => {
      let batch = bases.get(mesh.geometry);
      if (!batch) {
        batch = new THREE.InstancedMesh(mesh.geometry, mesh.material, angles.length * 4);
        batch.count = 0;
        bases.set(mesh.geometry, batch);
        this.staticGroup.add(batch);
      }
      batch.setMatrixAt(batch.count++, mesh.matrixWorld);
    };
    for (let i = 0; i < angles.length; i++) {
      const ang = angles[i]!;
      const bx = spawn.x + Math.cos(ang) * ringRadius;
      const bz = spawn.z + Math.sin(ang) * ringRadius;
      const s = terrain.sample(bx, bz);
      if (!s.inBounds || s.slopeAngleRad > 0.42) continue;

      const g = new THREE.Group();
      g.position.set(bx, s.height - 0.08, bz);

      const ped = new THREE.Mesh(pedGeo, stoneMat);
      ped.add(new THREE.Mesh(pedOut, outMat));

      const bowl = new THREE.Mesh(bowlGeo, goldMat);
      bowl.position.y = 1.40;
      bowl.add(new THREE.Mesh(bowlOut, outMat));

      const coals = new THREE.Mesh(emberBedGeo, flameOuterMat);
      coals.position.y = 1.88;

      // 4 gothic bronze crown prongs cradling the fire cauldron
      for (let p = 0; p < 4; p++) {
        const pa = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
        const prong = new THREE.Mesh(prongGeo, stoneMat);
        prong.position.set(Math.cos(pa) * 0.72, 2.08, Math.sin(pa) * 0.72);
        prong.rotation.set(Math.sin(pa) * 0.24, -pa, -Math.cos(pa) * 0.24);
        prong.add(new THREE.Mesh(prongOut, outMat));
        g.add(prong);
      }

      // Multi-tongue sculpted fire flame group (animated smoothly in updateAnimatedProps!)
      const flameCenter = new THREE.Mesh(mainTongueGeo, flameMat);
      flameCenter.position.y = 1.86;
      const coreMesh = new THREE.Mesh(coreTongueGeo, flameCoreMat);
      coreMesh.position.y = 0.04;
      flameCenter.add(coreMesh);
      for (let t = 0; t < 3; t++) {
        const ta = (t / 3) * Math.PI * 2;
        const lick = new THREE.Mesh(sideTongueGeo, flameOuterMat);
        lick.position.set(Math.cos(ta) * 0.24, 0.02, Math.sin(ta) * 0.24);
        lick.rotation.set(Math.sin(ta) * 0.28, ta, -Math.cos(ta) * 0.28);
        flameCenter.add(lick);
      }

      g.add(ped, bowl, coals);
      g.updateMatrixWorld();
      g.traverse(child => { if (child instanceof THREE.Mesh) bakeBase(child); });
      flameCenter.position.add(g.position);
      this.staticGroup.add(flameCenter);
      this.brazierFlames.push(flameCenter);
      this.brazierLights.push({
        x: bx,
        y: s.height,
        z: bz,
        r: lightRgb[0],
        g: lightRgb[1],
        b: lightRgb[2],
      });
    }
  }

  private buildProceduralProps(
    mapId: MapId,
    mapTier: MapTier,
    terrain: ITerrainSampler,
    rng: () => number,
  ): void {
    const spawn = terrain.getSpawnPoint();
    const maxR = Math.max(40, terrain.arenaRadius - 10);

    const shadowTransforms: THREE.Matrix4[] = [];
    const shadowDummy = new THREE.Object3D();
    const shadowNorm = new THREE.Vector3();
    const shadowUp = new THREE.Vector3(0, 1, 0);

    const registerCameraObstacle = (
      propKind: PropKind,
      wx: number,
      baseY: number,
      wz: number,
      rotY: number,
      scXZ: number,
      scY: number,
    ): void => {
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);
      const pushLocalCylinder = (lx: number, lz: number, radius: number, height: number) => {
        // Three.js rotation around +Y: x' = x*cosY + z*sinY, z' = -x*sinY + z*cosY
        const ox = wx + (lx * cosY + lz * sinY) * scXZ;
        const oz = wz + (-lx * sinY + lz * cosY) * scXZ;
        this.cameraObstacles.push({
          x: ox,
          y: baseY,
          z: oz,
          radius: radius * scXZ,
          height: height * scY,
        });
      };

      switch (propKind) {
        case 'castle_tower':
          this.cameraObstacles.push({
            x: wx,
            y: baseY,
            z: wz,
            radius: 4.55 * scXZ,
            height: 14.3 * scY,
          });
          break;
        case 'castle_wall': {
          const halfX = 6.15 * scXZ;
          const halfZ = 1.55 * scXZ;
          this.cameraObstacles.push({
            x: wx,
            y: baseY,
            z: wz,
            radius: Math.hypot(halfX, halfZ),
            height: 7.3 * scY,
            halfX,
            halfZ,
            cosNegY: cosY,
            sinNegY: -sinY,
          });
          break;
        }
        case 'boulder':
          this.cameraObstacles.push({
            x: wx,
            y: baseY,
            z: wz,
            radius: 2.05 * scXZ,
            height: 2.35 * scY,
          });
          break;
        case 'desert_boulder':
          this.cameraObstacles.push({
            x: wx,
            y: baseY,
            z: wz,
            radius: 1.75 * scXZ,
            height: 2.75 * scY,
          });
          break;
        case 'sandstone_obelisk':
          this.cameraObstacles.push({
            x: wx,
            y: baseY,
            z: wz,
            radius: 1.35 * scXZ,
            height: 8.2 * scY,
          });
          break;
        case 'ruin_pillar':
          this.cameraObstacles.push({
            x: wx,
            y: baseY,
            z: wz,
            radius: 1.0 * scXZ,
            height: 4.4 * scY,
          });
          break;
        case 'citadel_pillar':
          this.cameraObstacles.push({
            x: wx,
            y: baseY,
            z: wz,
            radius: 1.75 * scXZ,
            height: 11.2 * scY,
          });
          break;
        case 'desert_ruin':
          pushLocalCylinder(-2.45, 0, 1.35, 6.8);
          pushLocalCylinder(2.45, 0, 1.35, 4.0);
          break;
        case 'woodland_arch':
        case 'citadel_arch':
          pushLocalCylinder(-3.25, 0, 1.35, 8.6);
          pushLocalCylinder(3.25, 0, 1.35, 8.6);
          break;
        case 'sandstone_arch':
          pushLocalCylinder(-10.0, 0.35, 2.85, 8.2);
          pushLocalCylinder(9.4, 0.4, 2.65, 6.8);
          break;
        default:
          break;
      }
    };

    const placeInstancedProp = (
      propKind: PropKind,
      targetCount: number,
      minClearanceFromSpawn: number,
      scaleMin: number,
      scaleMax: number,
      tintHex = 0xffffff,
      shadowRadius = 2.4,
    ) => {
      const pair = this.assets.builtIn.getPropGeometryPair(propKind);
      const transforms: THREE.Matrix4[] = [];
      const dummy = new THREE.Object3D();
      const maxAttempts = targetCount * 6;

      for (let attempt = 0; attempt < maxAttempts && transforms.length < targetCount; attempt++) {
        const angle = rng() * Math.PI * 2;
        const r = minClearanceFromSpawn + Math.sqrt(rng()) * (maxR - minClearanceFromSpawn);
        const x = spawn.x + Math.cos(angle) * r;
        const z = spawn.z + Math.sin(angle) * r;

        const sample = terrain.sample(x, z);
        if (!sample.inBounds || sample.slopeAngleRad > 0.36) continue;
        if (Math.hypot(x - spawn.x, z - spawn.z) < minClearanceFromSpawn) continue;

        const sc = scaleMin + rng() * (scaleMax - scaleMin);
        const baseY = sample.height - 0.15;
        const rotX = (rng() - 0.5) * 0.08;
        const rotY = rng() * Math.PI * 2;
        const rotZ = (rng() - 0.5) * 0.08;
        const scY = sc * (0.9 + rng() * 0.28);
        dummy.position.set(x, baseY, z);
        dummy.rotation.set(rotX, rotY, rotZ);
        dummy.scale.set(sc, scY, sc);
        dummy.updateMatrix();
        transforms.push(dummy.matrix.clone());
        registerCameraObstacle(propKind, x, baseY, z, rotY, sc, scY);

        // Tight grounded contact-occlusion pad right under the prop (real sun shadows do the cast part)
        if (shadowRadius > 0) {
          const sx = x;
          const sz = z;
          const sSample = terrain.sample(sx, sz);
          shadowNorm.set(sSample.normal.x, sSample.normal.y, sSample.normal.z).normalize();
          shadowDummy.position.set(sx, sSample.height + 0.055, sz);
          shadowDummy.quaternion.setFromUnitVectors(shadowUp, shadowNorm);
          const sRad = shadowRadius * sc * 0.77;
          shadowDummy.scale.set(sRad, 1, sRad);
          shadowDummy.updateMatrix();
          shadowTransforms.push(shadowDummy.matrix.clone());
        }
      }

      if (transforms.length === 0) return;

      const mat = createMkToonMaterial({
        color: tintHex,
        map: this.assets.getTexture(pair.textureKey),
        mapStrength: propKind === 'citadel_pillar' ? 0.48 : 0.8,
        vertexColors: true,
        rimStrength: 0.18,
        emissive: pair.emissiveHex ?? 0x000000,
        emissiveIntensity: pair.emissiveIntensity ?? 0,
      });
      const outMat = createOutlineMaterial(pair.outlineThickness, 0x0a0b0f);

      const mesh = new THREE.InstancedMesh(pair.geometry, mat, transforms.length);
      const outMesh = new THREE.InstancedMesh(pair.outlineGeometry, outMat, transforms.length);

      for (let i = 0; i < transforms.length; i++) {
        mesh.setMatrixAt(i, transforms[i]!);
        outMesh.setMatrixAt(i, transforms[i]!);
      }
      mesh.instanceMatrix.needsUpdate = true;
      outMesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      outMesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.propBatches.push(new CulledInstanceBatch(mesh, outMesh, transforms, pair.geometry));

      this.staticGroup.add(mesh, outMesh);
      this.disposableMaterials.push(mat, outMat);
    };

    /** Places hero vista landmark props at guaranteed dramatic sightlines around spawn! */
    type Landmark = { x: number; z: number; rotY: number; scale: number; shadowR: number };
    const placeHeroLandmarks = (
      propKind: PropKind,
      placements: readonly Landmark[],
      tintHex = 0xffffff,
    ) => {
      const pair = this.assets.builtIn.getPropGeometryPair(propKind);
      const transforms: THREE.Matrix4[] = [];
      const dummy = new THREE.Object3D();
      for (let i = 0; i < placements.length; i++) {
        const p = placements[i]!;
        const wx = spawn.x + p.x;
        const wz = spawn.z + p.z;
        const s = terrain.sample(wx, wz);
        if (!s.inBounds) continue;
        const baseY = s.height - 0.35;
        dummy.position.set(wx, baseY, wz);
        dummy.rotation.set(0, p.rotY, 0);
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        transforms.push(dummy.matrix.clone());
        registerCameraObstacle(propKind, wx, baseY, wz, p.rotY, p.scale, p.scale);

        if (p.shadowR > 0) {
          shadowNorm.set(s.normal.x, s.normal.y, s.normal.z).normalize();
          shadowDummy.position.set(wx, s.height + 0.06, wz);
          shadowDummy.quaternion.setFromUnitVectors(shadowUp, shadowNorm);
          shadowDummy.scale.set(p.shadowR * p.scale * 0.77, 1, p.shadowR * p.scale * 0.77);
          shadowDummy.updateMatrix();
          shadowTransforms.push(shadowDummy.matrix.clone());
        }
      }
      if (transforms.length === 0) return;
      const mat = createMkToonMaterial({
        color: tintHex,
        map: this.assets.getTexture(pair.textureKey),
        mapStrength: propKind === 'citadel_arch' || propKind === 'waylight' ? 0.42 : 0.72,
        vertexColors: true,
        rimStrength: 0.16,
      });
      const outMat = createOutlineMaterial(pair.outlineThickness, 0x0a0b0f);
      const mesh = new THREE.InstancedMesh(pair.geometry, mat, transforms.length);
      const outMesh = new THREE.InstancedMesh(pair.outlineGeometry, outMat, transforms.length);
      for (let i = 0; i < transforms.length; i++) {
        mesh.setMatrixAt(i, transforms[i]!);
        outMesh.setMatrixAt(i, transforms[i]!);
      }
      mesh.instanceMatrix.needsUpdate = true;
      outMesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      outMesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.propBatches.push(new CulledInstanceBatch(mesh, outMesh, transforms, pair.geometry));
      this.staticGroup.add(mesh, outMesh);
      this.disposableMaterials.push(mat, outMat);
    };

    if (mapId === 'Desert') {
      const rockTint = mapTier === 2 ? 0x99bdf5 : mapTier === 3 ? 0xe08270 : 0xffffff;
      const cactusTint = mapTier === 2 ? 0x8cc8f5 : mapTier === 3 ? 0xd98f70 : 0xffffff;
      // Dramatic framed Sandstone Rock Arches & Half-Buried Adobe Ruins right on the Desert skyline!
      placeHeroLandmarks(
        'sandstone_arch',
        [
          { x: -16, z: -38, rotY: 0.32, scale: 1.15, shadowR: 9.0 },
          { x: 24, z: -48, rotY: -0.45, scale: 1.28, shadowR: 9.5 },
          { x: -34, z: 32, rotY: 1.12, scale: 1.10, shadowR: 8.5 },
        ],
        rockTint,
      );
      placeHeroLandmarks(
        'desert_ruin',
        [
          { x: 14, z: -26, rotY: -0.55, scale: 1.05, shadowR: 5.5 },
          { x: -18, z: -22, rotY: 0.72, scale: 0.95, shadowR: 5.0 },
        ],
        rockTint,
      );
      placeInstancedProp('sandstone_arch', 9, 44, 0.95, 1.40, rockTint, 8.5);
      placeInstancedProp('desert_ruin', 14, 30, 0.85, 1.25, rockTint, 5.2);
      placeInstancedProp('cactus', 72, 16, 0.85, 1.45, cactusTint, 2.0);
      placeInstancedProp('dead_tree', 24, 24, 0.9, 1.38, 0xb88f64, 3.0);
      placeInstancedProp('desert_boulder', 48, 18, 0.85, 1.65, rockTint, 2.8);
      placeInstancedProp('sandstone_obelisk', 14, 36, 0.9, 1.35, rockTint, 3.2);
    } else if (mapId === 'Graveyard') {
      placeInstancedProp('tombstone', 110, 16, 0.85, 1.38, 0xffffff, 1.9);
      placeInstancedProp('dead_tree', 56, 22, 0.9, 1.45, 0xffffff, 3.6);
      placeInstancedProp('iron_fence', 44, 22, 0.95, 1.25, 0xffffff, 1.8);
      placeInstancedProp('crypt_arch', 10, 34, 1.0, 1.3, 0xffffff, 4.4);
    } else if (mapId === 'FinalBossMap') {
      // Leave the original two flank anchors intact. The high arcade sits beyond the parapet.
      const arcade = [];
      for (let i = 0; i < 22; i++) {
        const angle = (i + 0.5) * Math.PI / 11;
        if (i % 5 === 2) continue;
        const radius = terrain.arenaRadius - 1.8;
        arcade.push({
          x: Math.sin(angle) * radius - spawn.x, z: Math.cos(angle) * radius - spawn.z,
          rotY: angle + Math.PI, scale: i % 3 === 0 ? 3.9 : 3.2, shadowR: 0,
        });
      }
      placeHeroLandmarks('citadel_arch', arcade);
      placeHeroLandmarks(
        'citadel_arch',
        [
          { x: -24, z: -26, rotY: 0.4, scale: 1.1, shadowR: 5.5 },
          { x: 26, z: -24, rotY: -0.6, scale: 1.15, shadowR: 5.5 },
        ],
        0xffffff,
      );
      placeInstancedProp('citadel_pillar', 12, 34, 0.72, 0.95, 0xffffff, 3.4);
    } else {
      // Forest T1 (earthy olive-moss + iconic ivy-draped stone Castle Ruin Towers!), T2 (violet twilight woods), T3 (crimson ash)
      const treeTint = mapTier === 2 ? 0x8d95d6 : mapTier === 3 ? 0xd9806c : 0xffffff;
      const stoneTint = mapTier === 2 ? 0x9aa3cf : mapTier === 3 ? 0xc9968c : 0xffffff;

      // Iconic Mossy Ivy-Draped Castle Towers & Ruined Fortress Walls framing the Forest vista!
      placeHeroLandmarks(
        'castle_tower',
        [
          { x: 18, z: -24, rotY: 0.42, scale: 1.12, shadowR: 6.5 },
          { x: -28, z: -34, rotY: 1.65, scale: 1.24, shadowR: 7.0 },
          { x: 24, z: 26, rotY: -0.9, scale: 1.08, shadowR: 6.2 },
          { x: -24, z: 22, rotY: 2.3, scale: 1.02, shadowR: 6.0 },
        ],
        stoneTint,
      );
      placeHeroLandmarks(
        'woodland_arch',
        [
          { x: 10, z: -32, rotY: 0.25, scale: 1.0, shadowR: 5.0 },
          { x: -16, z: -38, rotY: -0.22, scale: 1.0, shadowR: 5.0 },
        ],
        stoneTint,
      );
      placeHeroLandmarks(
        'fallen_log',
        [
          { x: 7.5, z: -9.5, rotY: 0.65, scale: 1.05, shadowR: 2.2 },
          { x: -9.5, z: -12.0, rotY: -0.48, scale: 0.95, shadowR: 2.0 },
        ],
        treeTint,
      );

      placeInstancedProp('castle_tower', 8, 46, 0.95, 1.32, stoneTint, 6.5);
      placeInstancedProp('castle_wall', 12, 40, 0.90, 1.20, stoneTint, 5.2);
      placeInstancedProp('oak', 86, 17, 0.92, 1.48, treeTint, 4.6);
      placeInstancedProp('pine', 64, 24, 0.90, 1.45, treeTint, 4.2);
      placeInstancedProp('fallen_log', 34, 14, 0.85, 1.28, treeTint, 2.0);
      if (mapTier === 3) {
        placeInstancedProp('dead_tree', 32, 24, 0.9, 1.35, 0xbfa39e, 3.6);
      }
      placeInstancedProp('boulder', 54, 15, 0.78, 1.65, stoneTint, 2.6);

      // Search out actual terrace lips. Skip steep faces and space the beacons along each rim.
      const lights: Landmark[] = [];
      for (let ray = 0; ray < 32; ray++) {
        const a = ray * Math.PI / 16;
        const dx = Math.sin(a), dz = Math.cos(a);
        for (let r = 8; r < maxR - 5; r += 2) {
          const x = dx * r, z = dz * r;
          const s = terrain.sample(spawn.x + x, spawn.z + z);
          if (!s.inBounds || s.slopeAngleRad > 0.16) continue;
          if (s.height - terrain.sample(spawn.x + x + dx * 4, spawn.z + z + dz * 4).height < 2) continue;
          if (lights.some(l => Math.hypot(l.x - x, l.z - z) < 9)) continue;
          lights.push({ x, z, rotY: a, scale: 1.12, shadowR: 1.6 });
          break;
        }
      }
      placeHeroLandmarks('waylight', lights);
      placeInstancedProp('ruin_pillar', 19, 17, 0.82, 1.34, stoneTint, 2.1);
    }

    // Batch ALL static prop shadows into a SINGLE ultra-fast InstancedMesh draw call!
    if (shadowTransforms.length > 0) {
      const shGeo = new THREE.PlaneGeometry(1.0, 1.0);
      shGeo.rotateX(-Math.PI * 0.5);
      const shMat = new THREE.MeshBasicMaterial({
        map: getSoftContactShadowTexture(),
        transparent: true,
        opacity: mapId === 'Graveyard' || mapId === 'FinalBossMap' ? 0.44 : 0.58,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      });
      const shMesh = new THREE.InstancedMesh(shGeo, shMat, shadowTransforms.length);
      for (let i = 0; i < shadowTransforms.length; i++) {
        shMesh.setMatrixAt(i, shadowTransforms[i]!);
      }
      shMesh.instanceMatrix.needsUpdate = true;
      shMesh.frustumCulled = false;
      shMesh.renderOrder = 1;
      this.staticGroup.add(shMesh);
      this.disposableGeometries.push(shGeo);
      this.disposableMaterials.push(shMat);
    }
  }

  private buildWindGrass(
    terrain: ITerrainSampler,
    palette: TerrainColorPalette,
    rng: () => number,
    quality: GrassQuality,
  ): void {
    const mapId = this.currentMapId;
    const maxR = Math.max(30, terrain.arenaRadius - 4);
    const bounds = { minX: -maxR, minZ: -maxR, maxX: maxR, maxZ: maxR };

    // ---- 1. Dense camera-local multi-blade wind-swayed grass (respects Grass Quality) ----
    if (palette.showGrass && palette.grassDensityScale > 0) {
      const geo = createGrassTuftGeometryV2();
      const mat = createMkToonMaterial({
        color: 0xffffff,
        vertexColors: true,
        side: THREE.DoubleSide,
        windStrength: mapId === 'Desert' ? 0.34 : 0.26,
        rimStrength: 0.2,
        rimColor: palette.grassTip,
        grassFadeDistance: GRASS_VIEW_RADIUS,
      });
      const cA = new THREE.Color(palette.grassRoot);
      const cB = new THREE.Color(palette.grassTip);
      const tmp = new THREE.Color();
      const density = GRASS_FIELD_DENSITY * Math.min(1.2, palette.grassDensityScale / 0.28);
      const instances: FieldInstance[] = [];
      const cell = 2.0;
      const perCell = cell * cell * density;
      for (let gz = bounds.minZ; gz < bounds.maxZ && instances.length < GRASS_FIELD_MAX_INSTANCES; gz += cell) {
        for (let gx = bounds.minX; gx < bounds.maxX && instances.length < GRASS_FIELD_MAX_INSTANCES; gx += cell) {
          // Organic clumping: some cells lush, some bare (no uniform carpet)
          const clump = Math.sin(gx * 0.11 + Math.sin(gz * 0.07) * 2.0) * Math.cos(gz * 0.09 - gx * 0.03);
          const n = Math.floor(perCell * (0.55 + clump * 0.65 + rng() * 0.4) + rng());
          for (let k = 0; k < n; k++) {
            const x = gx + rng() * cell;
            const z = gz + rng() * cell;
            const r = Math.hypot(x, z);
            // Keep the spawn plinth clean so grass never clips the hero on the Title Screen
            if (r < 4.4 || r > maxR) continue;
            const sample = terrain.sample(x, z);
            if (!sample.inBounds || sample.slopeAngleRad > 0.38) continue;
            // Leave the compressed center of the footpath clear of tall blades.
            if (mapId === 'Forest' && Math.abs(x + Math.sin(z * 0.18) * 2.2) < 0.83) continue;
            if (mapId === 'Graveyard') {
              // Keep cobblestone avenues clear of turf
              const lx = Math.abs((((x + 10) % 20) + 20) % 20 - 10);
              const lz = Math.abs((((z + 10) % 20) + 20) % 20 - 10);
              if (lx < 2.4 || lz < 2.4) continue;
            }
            tmp.copy(cA).lerp(cB, 0.28 + rng() * 0.66);
            const s = 0.7 + rng() * 0.6;
            instances.push({
              x,
              y: sample.height - 0.04,
              z,
              rotY: rng() * Math.PI * 2,
              sx: s,
              sy: (mapId === 'Desert' ? 0.55 : 0.72) + rng() * 0.7,
              sz: s,
              r: tmp.r,
              g: tmp.g,
              b: tmp.b,
            });
          }
        }
      }
      const field = new CellInstanceField(geo, mat, instances, bounds, {
        cellSize: 8,
        viewRadius: GRASS_VIEW_RADIUS,
        nearRadius: 16,
        farFraction: 0.22,
        maxVisible: GRASS_MAX_VISIBLE,
      });
      field.setDensityScale(GRASS_QUALITY_SCALE[quality]);
      field.mesh.receiveShadow = true;
      this.grassField = field;
      this.grassMesh = field.mesh;
      this.grassMat = mat;
      this.staticGroup.add(field.mesh);
      this.disposableGeometries.push(geo);
      this.disposableMaterials.push(mat);
    }

    // ---- 2. Biome ground scatter: wildflowers/mushrooms, pebbles/bones/twigs, cactus nubs, rubble ----
    const scatterKinds: Array<{ variant: 0 | 1; density: number }> =
      mapId === 'FinalBossMap'
        ? [{ variant: 1, density: 0.018 }]
        : [
            { variant: 0, density: mapId === 'Desert' ? 0.03 : 0.07 },
            { variant: 1, density: 0.04 },
          ];
    for (const kind of scatterKinds) {
      const geo = createScatterClusterGeometry(mapId, this.currentMapTier, kind.variant);
      const mat = createMkToonMaterial({
        color: 0xffffff,
        vertexColors: true,
        rimStrength: 0.25,
        emissive: mapId === 'Graveyard' && kind.variant === 0 ? 0x2ee6c8 : 0x000000,
        emissiveIntensity: mapId === 'Graveyard' && kind.variant === 0 ? 0.18 : 0,
      });
      const instances: FieldInstance[] = [];
      const area = Math.PI * maxR * maxR;
      const target = Math.min(9000, Math.floor(area * kind.density));
      let attempts = 0;
      while (instances.length < target && attempts < target * 3) {
        attempts++;
        const ang = rng() * Math.PI * 2;
        const r = 5 + Math.sqrt(rng()) * (maxR - 5);
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        const sample = terrain.sample(x, z);
        if (!sample.inBounds || sample.slopeAngleRad > 0.34) continue;
        const s = 0.75 + rng() * 0.6;
        const tint = 0.88 + rng() * 0.2;
        instances.push({
          x,
          y: sample.height - 0.02,
          z,
          rotY: rng() * Math.PI * 2,
          sx: s,
          sy: s * (0.85 + rng() * 0.3),
          sz: s,
          r: tint,
          g: tint,
          b: tint,
        });
      }
      if (instances.length === 0) {
        geo.dispose();
        mat.dispose();
        continue;
      }
      const field = new CellInstanceField(geo, mat, instances, bounds, {
        cellSize: 10,
        viewRadius: 62,
        nearRadius: 26,
        farFraction: mapId === 'Forest' && kind.variant === 1 ? 0.2 : 0.35,
        maxVisible: 900,
      });
      field.mesh.receiveShadow = true;
      this.scatterFields.push(field);
      this.staticGroup.add(field.mesh);
      this.disposableGeometries.push(geo);
      this.disposableMaterials.push(mat);
    }
    this.setGrassQuality(quality);
  }

  /**
   * Builds ambient floating atmospheric particles across ALL 4 biomes
   * + towering spinning Desert Tornado cyclone funnels!
   */
  private buildAmbientAtmosphere(
    mapId: MapId,
    mapTier: MapTier,
    terrain: ITerrainSampler,
    palette: TerrainColorPalette,
    rng: () => number,
  ): void {
    // 1. All-biome floating ambient motes (pollen, fireflies, embers, sand dust, soul wisps)
    const isGlowingMote =
      mapId === 'Graveyard' ||
      mapId === 'FinalBossMap' ||
      (mapId === 'Forest' && mapTier >= 2);
    const moteGeo = new THREE.OctahedronGeometry(mapId === 'Desert' ? 0.16 : 0.12, 0);
    const moteMat = createMkToonMaterial({
      color: palette.dustColor,
      emissive: palette.dustColor,
      emissiveIntensity: isGlowingMote ? 1.15 : 0.45,
      transparent: true,
      opacity: mapId === 'Desert' ? 0.68 : isGlowingMote ? 0.82 : 0.62,
      blending: isGlowingMote ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false,
    });
    const moteInst = new THREE.InstancedMesh(moteGeo, moteMat, AMBIENT_MOTE_COUNT);
    moteInst.frustumCulled = false;
    for (let i = 0; i < AMBIENT_MOTE_COUNT; i++) {
      const b = i * 4;
      this.ambientMoteSeed[b] = (rng() - 0.5) * 104;
      this.ambientMoteSeed[b + 1] = rng() * 13;
      this.ambientMoteSeed[b + 2] = (rng() - 0.5) * 104;
      this.ambientMoteSeed[b + 3] = 0.55 + rng() * 0.9;
    }
    this.ambientMotesMesh = moteInst;
    this.staticGroup.add(moteInst);
    this.disposableGeometries.push(moteGeo);
    this.disposableMaterials.push(moteMat);

    if (mapId !== 'Desert') return;

    // 2. Swirling Atmospheric Shader Desert Tornado Cyclones (ZERO traffic-cone cylinders!)
    const vortexMat = createTornadoVortexMaterial(palette.tornadoColor, palette.dustColor);
    const innerMat = createTornadoVortexMaterial(palette.dustColor, 0xfff8dc);
    const ringMat = createMkToonMaterial({
      color: palette.dustColor,
      emissive: palette.dustColor,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.disposableMaterials.push(vortexMat, innerMat, ringMat);

    // Smooth curved trumpet vortex lathe silhouette (slightly buried at y=-0.35 so group.position.y matches terrain height 1:1)
    const outerPts: THREE.Vector2[] = [];
    const innerPts: THREE.Vector2[] = [];
    for (let s = 0; s <= 12; s++) {
      const t = s / 12;
      const y = -0.35 + t * 23.35;
      const rOut = 0.85 + Math.pow(t, 1.65) * 7.8;
      const rIn = 0.42 + Math.pow(t, 1.55) * 4.4;
      outerPts.push(new THREE.Vector2(rOut, y));
      innerPts.push(new THREE.Vector2(rIn, -0.35 + t * 21.5));
    }
    const outerFunnelGeo = new THREE.LatheGeometry(outerPts, 20);
    const innerFunnelGeo = new THREE.LatheGeometry(innerPts, 16);
    // Broken curls and suspended angular clods share a horizontal, Y-spinning mesh.
    const pieces: THREE.BufferGeometry[] = [];
    for (let j = 0; j < 3; j++) {
      pieces.push(new THREE.TorusGeometry(4.6, 0.16, 4, 12, 1.53)
        .rotateX(Math.PI * 0.5).rotateZ(0.14).rotateY(j * 2.094));
    }
    for (let j = 0; j < 22; j++) {
      const radius = 2.3 + (j % 6) * 0.7;
      pieces.push(new THREE.OctahedronGeometry(0.16 + (j % 4) * 0.05)
        .scale(2.2, 0.8, 0.92).rotateX(j).translate(0, Math.sin(j * 4) * 0.88, radius).rotateY(j * 2.4));
    }
    const dustRingGeo = mergeStaticGeometries(pieces)!;
    for (const piece of pieces) piece.dispose();
    this.disposableGeometries.push(outerFunnelGeo, innerFunnelGeo, dustRingGeo);

    // Pre-allocate all 4 tornado rigs (3 baseline + 4th sandstorm surge vortex) with ZERO runtime allocations
    for (let i = 0; i < MAX_DESERT_TORNADO_COUNT; i++) {
      const g = new THREE.Group();
      g.visible = false;
      const tiers: THREE.Mesh[] = [];

      const t0 = new THREE.Mesh(outerFunnelGeo, vortexMat);
      const t1 = new THREE.Mesh(innerFunnelGeo, innerMat);
      const t2 = new THREE.Mesh(dustRingGeo, ringMat);
      t2.position.y = 1.4;
      const t3 = new THREE.Mesh(dustRingGeo, ringMat);
      t3.position.y = 3.6;
      t3.scale.setScalar(0.68);

      g.add(t0, t1, t2, t3);
      tiers.push(t0, t1, t2, t3);
      this.staticGroup.add(g);

      this.desertTornadoes.push({
        group: g,
        tiers,
        vortexId: i + 1,
        visualRadius: BASE_TORNADO_VISUAL_RADIUS,
      });
    }

    // Position immediately at simTimeSec = 0 so initial frame matches sim physics cleanly
    this.updateAnimatedProps(0, 0, 0, 0, this.currentSeed);
  }

  private buildRailMeshes(rails: readonly RailSplineDef[], terrain: ITerrainSampler): void {
    if (rails.length === 0) return;

    const railMat = createMkToonMaterial({
      color: 0xffffff,
      map: this.assets.getTexture('rail_energy'),
      uvScale: [1, 1],
      emissive: 0x26d8ff,
      emissiveIntensity: 0.55,
      rimStrength: 0.5,
      rimColor: 0xffffff,
      gloss: 0.6,
    });
    const postMat = createMkToonMaterial({
      color: 0x4b596b,
      map: this.assets.getTexture('terrain_cliff'),
      mapStrength: 0.45,
      rimStrength: 0.25,
    });
    const outMat = createOutlineMaterial(0.052, 0x0b0d14);

    this.railMat = railMat;
    this.featureMaterials.push(railMat, postMat, outMat);

    const p0 = new THREE.Vector3();
    const p1 = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const zAxis = new THREE.Vector3(0, 0, 1);
    const one = new THREE.Vector3(1, 1, 1);
    const xform = new THREE.Matrix4();

    // Rails are fully static: bake every beam segment & post into world space and merge them so the whole
    // rail network costs 4 draw calls (beams, beam outlines, posts, post outlines) instead of 2 per piece.
    const beamGeos: THREE.BufferGeometry[] = [];
    const beamOutGeos: THREE.BufferGeometry[] = [];
    const postGeos: THREE.BufferGeometry[] = [];

    for (const rail of rails) {
      if (rail.points.length < 2) continue;

      for (let i = 0; i < rail.points.length - 1; i++) {
        const a = rail.points[i]!;
        const b = rail.points[i + 1]!;
        p0.set(a.x, a.y, a.z);
        p1.set(b.x, b.y, b.z);
        const segLen = p0.distanceTo(p1);
        if (segLen < 0.05) continue;

        mid.addVectors(p0, p1).multiplyScalar(0.5);
        dir.subVectors(p1, p0).normalize();
        quat.setFromUnitVectors(zAxis, dir);
        xform.compose(mid, quat, one);

        const beamGeo = new THREE.BoxGeometry(0.46, 0.24, segLen + 0.08);
        const beamOutGeo = createSmoothOutlineGeometry(beamGeo);
        beamGeo.applyMatrix4(xform);
        beamOutGeo.applyMatrix4(xform);
        beamGeos.push(beamGeo);
        beamOutGeos.push(beamOutGeo);
      }

      for (let i = 0; i < rail.points.length; i++) {
        if (i !== 0 && i !== rail.points.length - 1 && i % 2 !== 0) continue;
        const pt = rail.points[i]!;
        const groundY = terrain.sample(pt.x, pt.z).height;
        const postHeight = Math.max(0.5, pt.y - groundY + 0.4);
        const postGeo = new THREE.CylinderGeometry(0.18, 0.26, postHeight, 6);
        postGeo.translate(pt.x, groundY + postHeight * 0.5 - 0.2, pt.z);
        postGeos.push(postGeo);
      }
    }

    const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, outline: THREE.BufferGeometry | null) => {
      if (geos.length === 0) return;
      const merged = mergeStaticGeometries(geos);
      for (let i = 0; i < geos.length; i++) geos[i]!.dispose();
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, mat);
      this.featuresGroup.add(mesh);
      this.featureGeometries.push(merged);
      const outGeo = outline ?? merged;
      const outMesh = new THREE.Mesh(outGeo, outMat);
      this.featuresGroup.add(outMesh);
      if (outline) this.featureGeometries.push(outline);
    };

    let beamOutline: THREE.BufferGeometry | null = null;
    if (beamOutGeos.length > 0) {
      beamOutline = mergeStaticGeometries(beamOutGeos);
      for (let i = 0; i < beamOutGeos.length; i++) beamOutGeos[i]!.dispose();
    }
    addMerged(beamGeos, railMat, beamOutline);
    addMerged(postGeos, postMat, null);
  }

  private buildJumpPadMeshes(jumpPads: readonly JumpPadDef[], terrain: ITerrainSampler): void {
    if (jumpPads.length === 0) return;

    const baseMat = createMkToonMaterial({ color: 0x354052, rimStrength: 0.35, gloss: 0.5 });
    const discMat = createMkToonMaterial({
      color: 0x5cf7ff,
      map: this.assets.getTexture('jump_pad'),
      emissive: 0x38e8ff,
      emissiveIntensity: 0.95,
      rimStrength: 0.65,
      rimColor: 0xffffff,
    });
    const ringMat = createMkToonMaterial({
      color: 0x80faff,
      emissive: 0x38f2ff,
      emissiveIntensity: 1.25,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });
    const outMat = createOutlineMaterial(0.055, 0x0b0d14);
    this.featureMaterials.push(baseMat, discMat, ringMat, outMat);

    for (const pad of jumpPads) {
      const r = Math.max(1.2, pad.radius);
      const groundY = Math.max(pad.pos.y, terrain.sample(pad.pos.x, pad.pos.z).height);

      const group = new THREE.Group();
      group.position.set(pad.pos.x, groundY + 0.05, pad.pos.z);

      const baseGeo = new THREE.CylinderGeometry(r * 0.96, r * 1.12, 0.34, 8);
      const baseMesh = new THREE.Mesh(baseGeo, baseMat);
      baseMesh.position.y = 0.17;
      baseMesh.add(new THREE.Mesh(baseGeo, outMat));

      const discGeo = new THREE.CylinderGeometry(r * 0.78, r * 0.82, 0.22, 8);
      const discMesh = new THREE.Mesh(discGeo, discMat);
      discMesh.position.y = 0.36;

      const chevGeo = new THREE.TorusGeometry(r * 0.66, 0.08, 4, 12);
      const chevMesh = new THREE.Mesh(chevGeo, ringMat);
      chevMesh.rotation.x = Math.PI * 0.5;
      chevMesh.position.y = 0.6;

      group.add(baseMesh, discMesh, chevMesh);
      this.featuresGroup.add(group);
      this.jumpPadRings.push(chevMesh);
      this.featureGeometries.push(baseGeo, discGeo, chevGeo);
    }
  }

  private clearStatic(): void {
    while (this.staticGroup.children.length > 0) {
      const child = this.staticGroup.children[0]!;
      if (child instanceof THREE.InstancedMesh) child.dispose();
      this.staticGroup.remove(child);
    }
    for (const g of this.disposableGeometries) g.dispose();
    for (const m of this.disposableMaterials) m.dispose();
    this.disposableGeometries.length = 0;
    this.disposableMaterials.length = 0;
    this.terrainMat = null;
    this.grassMesh = null;
    this.grassMat = null;
    this.propBatches.length = 0;
    this.grassField = null;
    this.scatterFields.length = 0;
    this.magmaRimMat = null;
    this.ambientMotesMesh = null;
    this.desertTornadoes.length = 0;
    this.activeDesertTornadoCount = 0;
    this.lastSandstormIntensity = 0;
    this.brazierLights.length = 0;
    this.brazierFlames.length = 0;
    this.cameraObstacles.length = 0;
    this.floorIsLavaActive = false;
  }

  private clearFeatures(): void {
    while (this.featuresGroup.children.length > 0) {
      this.featuresGroup.remove(this.featuresGroup.children[0]!);
    }
    for (const g of this.featureGeometries) g.dispose();
    for (const m of this.featureMaterials) m.dispose();
    this.featureGeometries.length = 0;
    this.featureMaterials.length = 0;
    this.jumpPadRings.length = 0;
    this.railMat = null;
  }

  public dispose(): void {
    this.clearStatic();
    this.clearFeatures();
    this.contactShadowGeo.dispose();
    this.contactShadowMat.dispose();
  }
}
