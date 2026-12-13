/**
 * KRUNKEDBONK — Built-In Procedural Low-Poly Asset Pack (Wave 2 Full Expansion)
 *
 * Implements IAssetPack with:
 * - Razor-sharp NearestFilter procedural pixel-palette DataTextures for all 4 biomes & materials
 * - Chunky faceted articulated low-poly 3D rigs with seamless inverted-hull ink outlines
 *   for ALL 21 playable characters, dynamic skinId palette overrides, and all 8 wearable hatId meshes
 * - 4 dedicated articulated Boss Rigs (EntStage1/2/3, Pharaoh1/2/3, Big Bob GhostKing, FinalBoss)
 * - Distinct iconic low-poly silhouettes for all Forest, Desert, Graveyard & FinalSwarm enemies
 * - Distinct outlined meshes for all 12 Interactables + CryptAltar, BossPortal, BossPylon & DarknessLamp
 * - Distinct low-poly biome props and all 30 weapon projectile/pickup visual archetypes
 */

import * as THREE from 'three';
import type {
  CharacterId,
  CustomPackFileEntry,
  IAssetPack,
  InteractableKind,
  InteractableVariant,
  PackManifest,
} from '../contracts/index';
import {
  createMkToonMaterial,
  createOutlineMaterial,
  createSmoothOutlineGeometry,
} from '../render/toonShader';
import { createEnergyBarrierMaterial } from '../render/CombatFxShaders';
import {
  buildAllPainterlyTextures,
  type PainterlyTextureId,
} from './PainterlyTextures';
import {
  createCalligraphicSlashGeometry,
  createCraggySpireGeometry,
  createSandstoneArchGeometry,
  createSculptedCanopyCluster,
  extrudePolyPart,
  lathePart,
} from './SculptedMeshes';
import { buildStylizedHero, type HeroBuildContext } from './StylizedHeroParts';
import { buildOakTreeParts, buildPineTreeParts } from './LeadPropMeshes';
import {
  beeParts,
  bigBobRigParts,
  boomerSpiderParts,
  cactusParts,
  calciumDadParts,
  entRigParts,
  floatingSkullParts,
  frogParts,
  ghostParts,
  goblinBruteParts,
  goblinParts,
  golemParts,
  mummyParts,
  pharaohRigParts,
  scorpionParts,
  skeletonParts,
  slimeParts,
  tumbleboneParts,
  undeadParts,
  warBoarParts,
  wispParts,
  type GhostKind,
} from './StylizedCreatureParts';

// ============================================================================
// HIGH-RESOLUTION PAINTERLY PROCEDURAL TEXTURES (128x128 & 256x256 NearestFilter)
// ============================================================================

function hexToRgb(hex: number): [number, number, number] {
  return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
}

export type ProceduralTextureId = PainterlyTextureId;

function buildAllProceduralTextures(): Record<ProceduralTextureId, THREE.DataTexture> {
  return buildAllPainterlyTextures();
}

// ============================================================================
// FACETED VERTEX-COLORED LOW-POLY GEOMETRY MERGER + COMPACT PART SHORTHANDS
// ============================================================================

type V3 = [number, number, number];

export interface ColoredPartSpec {
  geo: THREE.BufferGeometry;
  color: number;
  pos?: V3;
  rot?: V3;
  scale?: V3;
}

const box = (w: number, h: number, d: number, color: number, pos?: V3, rot?: V3, scale?: V3): ColoredPartSpec =>
  ({ geo: new THREE.BoxGeometry(w, h, d), color, pos, rot, scale });
const cyl = (rt: number, rb: number, h: number, seg: number, color: number, pos?: V3, rot?: V3, scale?: V3): ColoredPartSpec =>
  ({ geo: new THREE.CylinderGeometry(rt, rb, h, seg), color, pos, rot, scale });
const cone = (r: number, h: number, seg: number, color: number, pos?: V3, rot?: V3, scale?: V3): ColoredPartSpec =>
  ({ geo: new THREE.ConeGeometry(r, h, seg), color, pos, rot, scale });
const dodec = (r: number, color: number, pos?: V3, rot?: V3, scale?: V3): ColoredPartSpec =>
  ({ geo: new THREE.DodecahedronGeometry(r, 0), color, pos, rot, scale });
const octa = (r: number, color: number, pos?: V3, rot?: V3, scale?: V3): ColoredPartSpec =>
  ({ geo: new THREE.OctahedronGeometry(r, 0), color, pos, rot, scale });
const ico = (r: number, color: number, pos?: V3, rot?: V3, scale?: V3): ColoredPartSpec =>
  ({ geo: new THREE.IcosahedronGeometry(r, 0), color, pos, rot, scale });
const torus = (r: number, t: number, rs: number, ts: number, color: number, pos?: V3, rot?: V3, scale?: V3, arc?: number): ColoredPartSpec =>
  ({ geo: new THREE.TorusGeometry(r, t, rs, ts, arc), color, pos, rot, scale });

const _tmpMat = new THREE.Matrix4();
const _tmpQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpPos = new THREE.Vector3();
const _tmpScale = new THREE.Vector3();
const _tmpColor = new THREE.Color();

export function mergeColoredParts(parts: readonly ColoredPartSpec[]): THREE.BufferGeometry {
  const nonIndexedParts: Array<{ geo: THREE.BufferGeometry; color: number }> = [];
  let totalVerts = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    const raw = part.geo;
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    raw.dispose();

    _tmpPos.set(part.pos?.[0] ?? 0, part.pos?.[1] ?? 0, part.pos?.[2] ?? 0);
    _tmpEuler.set(part.rot?.[0] ?? 0, part.rot?.[1] ?? 0, part.rot?.[2] ?? 0);
    _tmpQuat.setFromEuler(_tmpEuler);
    _tmpScale.set(part.scale?.[0] ?? 1, part.scale?.[1] ?? 1, part.scale?.[2] ?? 1);
    _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
    g.applyMatrix4(_tmpMat);
    g.computeVertexNormals();

    const posAttr = g.getAttribute('position');
    totalVerts += posAttr.count;
    nonIndexedParts.push({ geo: g, color: part.color });
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (let i = 0; i < nonIndexedParts.length; i++) {
    const entry = nonIndexedParts[i]!;
    const g = entry.geo;
    const posAttr = g.getAttribute('position');
    const normAttr = g.getAttribute('normal');
    const uvAttr = g.getAttribute('uv');
    const count = posAttr.count;

    _tmpColor.setHex(entry.color);
    const cr = _tmpColor.r;
    const cg = _tmpColor.g;
    const cb = _tmpColor.b;

    for (let v = 0; v < count; v++) {
      const o3 = (offset + v) * 3;
      const o2 = (offset + v) * 2;
      positions[o3] = posAttr.getX(v);
      positions[o3 + 1] = posAttr.getY(v);
      positions[o3 + 2] = posAttr.getZ(v);

      normals[o3] = normAttr.getX(v);
      normals[o3 + 1] = normAttr.getY(v);
      normals[o3 + 2] = normAttr.getZ(v);

      if (uvAttr) {
        uvs[o2] = uvAttr.getX(v);
        uvs[o2 + 1] = uvAttr.getY(v);
      } else {
        uvs[o2] = (positions[o3]! + positions[o3 + 2]!) * 0.5;
        uvs[o2 + 1] = positions[o3 + 1]! * 0.5;
      }

      colors[o3] = cr;
      colors[o3 + 1] = cg;
      colors[o3 + 2] = cb;
    }

    offset += count;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.computeBoundingSphere();
  return merged;
}

export interface LowPolyGeometryPair {
  geometry: THREE.BufferGeometry;
  outlineGeometry: THREE.BufferGeometry;
  textureKey: ProceduralTextureId;
  outlineThickness: number;
  emissiveHex?: number;
  emissiveIntensity?: number;
  gloss?: number;
}

function makePair(
  parts: readonly ColoredPartSpec[],
  textureKey: ProceduralTextureId,
  outlineThickness = 0.048,
  extra?: { emissiveHex?: number; emissiveIntensity?: number; gloss?: number; uvScale?: [number, number] },
): LowPolyGeometryPair {
  const geometry = mergeColoredParts(parts);
  if (extra?.uvScale) {
    const uvAttr = geometry.getAttribute('uv');
    if (uvAttr) {
      const [su, sv] = extra.uvScale;
      for (let i = 0; i < uvAttr.count; i++) {
        uvAttr.setXY(i, uvAttr.getX(i) * su, uvAttr.getY(i) * sv);
      }
      uvAttr.needsUpdate = true;
    }
  }
  const outlineGeometry = createSmoothOutlineGeometry(geometry);
  return {
    geometry,
    outlineGeometry,
    textureKey,
    outlineThickness,
    emissiveHex: extra?.emissiveHex,
    emissiveIntensity: extra?.emissiveIntensity,
    gloss: extra?.gloss,
  };
}

// ============================================================================
// ARTICULATED PLAYABLE CHARACTER RIGS — ALL 21 CHARACTERS + SKINS + 8 HATS
// ============================================================================

export interface CharacterRig {
  characterId: CharacterId;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  tailPivot: THREE.Group | null;
  capePivot: THREE.Group | null;
  weaponPivot: THREE.Group;
  boardPivot: THREE.Group | null;
  wheelPivots: THREE.Object3D[];
  leftWingPivot: THREE.Group | null;
  rightWingPivot: THREE.Group | null;
  auraRing: THREE.Mesh | null;
  baseScale: number;
  hoverMode: 'none' | 'skateboard' | 'hoverboard' | 'float';
  isDiceHead: boolean;
  toonMaterials: THREE.ShaderMaterial[];
  outlineMeshes: THREE.Mesh[];
  dispose: () => void;
}

export interface ArticulatedBossRig {
  kind: 'Ent' | 'Pharaoh' | 'BigBob' | 'FinalBoss';
  root: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  crownGroup: THREE.Group;
  shieldDome: THREE.Mesh | null;
  toonMaterials: THREE.ShaderMaterial[];
  dispose: () => void;
}

interface CharacterStylePalette {
  primary: number;
  secondary: number;
  accent: number;
  skin: number;
  boots: number;
  weapon: number;
  weaponGlow: number;
  scale: number;
}

const CHARACTER_PALETTES: Record<CharacterId, CharacterStylePalette> = {
  Fox: { primary: 0xf27127, secondary: 0x2e8555, accent: 0xfff1d6, skin: 0xf58438, boots: 0x452d24, weapon: 0x7d4c2a, weaponGlow: 0xff8b1f, scale: 1.0 },
  Calcium: { primary: 0xf5f0de, secondary: 0x232a3b, accent: 0xff3b5c, skin: 0xf7f2e1, boots: 0x3ad5ff, weapon: 0xfcf9ed, weaponGlow: 0xffe89e, scale: 1.0 },
  SirOofie: { primary: 0xd0d9e3, secondary: 0x3b4454, accent: 0xf0be3c, skin: 0x6c7a8f, boots: 0x454f5e, weapon: 0xe3ecf5, weaponGlow: 0x7df9ff, scale: 1.06 },
  Megachad: { primary: 0xe6a67c, secondary: 0x1d2333, accent: 0xffd23f, skin: 0xebae86, boots: 0x252c40, weapon: 0xffd23f, weaponGlow: 0xffd84d, scale: 1.42 },
  Amog: { primary: 0xd93838, secondary: 0x3b2a54, accent: 0x8cff3b, skin: 0x73e069, boots: 0x2a2438, weapon: 0x8cff3b, weaponGlow: 0xaaff00, scale: 1.0 },
  Athena: { primary: 0xf4f1e6, secondary: 0x2a7de0, accent: 0xffd24c, skin: 0xf5cba7, boots: 0xd4a437, weapon: 0xffdf6b, weaponGlow: 0x70e4ff, scale: 1.02 },
  Bandit: { primary: 0x342c42, secondary: 0xa8243a, accent: 0xffc43d, skin: 0xe8ba95, boots: 0x211a2b, weapon: 0xd8dee9, weaponGlow: 0xff4d6d, scale: 0.98 },
  Birdo: { primary: 0x3ebeff, secondary: 0xf5f9ff, accent: 0xffb703, skin: 0x4fc8ff, boots: 0xf29f29, weapon: 0xa6f7ff, weaponGlow: 0x5ef2ff, scale: 0.96 },
  Bush: { primary: 0x45a336, secondary: 0x6b4d32, accent: 0xbef25c, skin: 0x38802c, boots: 0x473322, weapon: 0x4b5866, weaponGlow: 0x70ff98, scale: 1.0 },
  SirChadwell: { primary: 0x432763, secondary: 0x1d132b, accent: 0xd938ff, skin: 0x675080, boots: 0x191124, weapon: 0xc138ff, weaponGlow: 0xe66bff, scale: 1.08 },
  Cl4nk: { primary: 0x1d6de8, secondary: 0x262c38, accent: 0x52d6ff, skin: 0x6b3e1f, boots: 0x5c3318, weapon: 0xa6b8cc, weaponGlow: 0x52f2ff, scale: 1.02 },
  Dicehead: { primary: 0xc92a3e, secondary: 0x1e2436, accent: 0xffd23f, skin: 0xf7f8fc, boots: 0x181d2b, weapon: 0xf7f8fc, weaponGlow: 0xffd23f, scale: 1.0 },
  Monke: { primary: 0x5c361a, secondary: 0x303645, accent: 0xffe03b, skin: 0xcf9f6b, boots: 0xc99663, weapon: 0xffe03b, weaponGlow: 0xfff078, scale: 1.08 },
  Ninja: { primary: 0x1d222e, secondary: 0x2b3447, accent: 0x3a6ec4, skin: 0xe6ba95, boots: 0x141824, weapon: 0xedf4fc, weaponGlow: 0xffe84d, scale: 1.02 },
  Noelle: { primary: 0x64d6ff, secondary: 0xf0f9ff, accent: 0x3b82f6, skin: 0xf7d6c3, boots: 0x2b5eb0, weapon: 0xb8f3ff, weaponGlow: 0x7ae5ff, scale: 0.98 },
  Ogre: { primary: 0x69a842, secondary: 0x734b30, accent: 0xe8d5a8, skin: 0x77b84f, boots: 0x4a301e, weapon: 0xa3b1c2, weaponGlow: 0xff9f43, scale: 1.25 },
  Roberto: { primary: 0x28233b, secondary: 0x622f7d, accent: 0x4dff9e, skin: 0x12101c, boots: 0x181526, weapon: 0xc4d0e0, weaponGlow: 0x4dff9e, scale: 1.02 },
  Robinette: { primary: 0x2b9952, secondary: 0x8a522b, accent: 0xffd242, skin: 0xf5c8a4, boots: 0x5c361d, weapon: 0xb5763a, weaponGlow: 0xffe066, scale: 0.96 },
  Spaceman: { primary: 0xedf2f7, secondary: 0x2e78e6, accent: 0xffa62b, skin: 0x1b2438, boots: 0x4a5568, weapon: 0x7b3fe4, weaponGlow: 0xc05eff, scale: 1.02 },
  TonyMcZoom: { primary: 0xff3d77, secondary: 0x1a2236, accent: 0x38f2ff, skin: 0xf2c29b, boots: 0x38f2ff, weapon: 0x52f2ff, weaponGlow: 0x38f2ff, scale: 0.98 },
  Vlad: { primary: 0x211626, secondary: 0xb81a35, accent: 0xff4567, skin: 0xe2dce6, boots: 0x150e1a, weapon: 0xff2e54, weaponGlow: 0xff3b5c, scale: 1.04 },
};

const KNOWN_SKIN_OVERRIDES: Record<string, Partial<CharacterStylePalette>> = {
  skin_fox_ember: { primary: 0xf06a24, accent: 0xfff0d6, weaponGlow: 0xff8b1f },
  skin_fox_frost: { primary: 0xe0f2fe, secondary: 0x1e5c8a, accent: 0x38bdf8, skin: 0xeef8ff, weaponGlow: 0x5cf7ff },
  skin_calcium_classic: { primary: 0xede6d3, accent: 0xff4d6d },
  skin_calcium_neon: { primary: 0xd8b4fe, secondary: 0x181633, accent: 0x22d3ee, skin: 0xe9d5ff, boots: 0xff2ec4, weaponGlow: 0x22d3ee },
  skin_siroofie_steel: { primary: 0x8d99ae, secondary: 0xd90429, accent: 0xffcb3b },
  skin_siroofie_gilded: { primary: 0xfbbf24, secondary: 0x7c2d12, accent: 0xfef08a, boots: 0xb45309, weapon: 0xfff4c2, weaponGlow: 0xffe45e },
  skin_megachad_gold: { primary: 0xffb703, secondary: 0x78350f, accent: 0xfb8500, skin: 0xffc940, weaponGlow: 0xffe45e },
  skin_megachad_obsidian: { primary: 0x334155, secondary: 0x1e1b4b, accent: 0xc084fc, skin: 0x475569, boots: 0x0f172a, weaponGlow: 0xd946ef },
};

function resolveCharacterPalette(characterId: CharacterId, skinId?: string | null): CharacterStylePalette {
  const base = { ...(CHARACTER_PALETTES[characterId] ?? CHARACTER_PALETTES.Fox) };
  if (!skinId) return base;

  const exact = KNOWN_SKIN_OVERRIDES[skinId];
  if (exact) return { ...base, ...exact };

  const s = skinId.toLowerCase();
  if (s.includes('default') || s.includes('classic') || s.includes('base')) return base;
  if (s.includes('frost') || s.includes('arctic') || s.includes('ice') || s.includes('snow')) {
    return { ...base, primary: 0xdbf4ff, secondary: 0x1e5a8c, accent: 0x38f2ff, weaponGlow: 0x6ef7ff };
  }
  if (s.includes('gold') || s.includes('gilded') || s.includes('royal') || s.includes('solar')) {
    return { ...base, primary: 0xf5c542, secondary: 0x6b2f12, accent: 0xfff4a3, weaponGlow: 0xffe45e };
  }
  if (s.includes('obsidian') || s.includes('shadow') || s.includes('void') || s.includes('dark') || s.includes('eclipse')) {
    return { ...base, primary: 0x2d2640, secondary: 0x141021, accent: 0xc05eff, weaponGlow: 0xd946ef };
  }
  if (s.includes('neon') || s.includes('cyber') || s.includes('synth') || s.includes('plasma')) {
    return { ...base, primary: 0xff2ec4, secondary: 0x161b33, accent: 0x38f2ff, weaponGlow: 0x38f2ff };
  }
  if (s.includes('crimson') || s.includes('blood') || s.includes('inferno') || s.includes('ruby') || s.includes('lava')) {
    return { ...base, primary: 0xd92638, secondary: 0x2b1018, accent: 0xff9f43, weaponGlow: 0xff4d2e };
  }
  if (s.includes('emerald') || s.includes('toxic') || s.includes('jade') || s.includes('plague') || s.includes('forest')) {
    return { ...base, primary: 0x34d364, secondary: 0x1a382c, accent: 0xb8ff3b, weaponGlow: 0x76f562 };
  }
  if (s.includes('ghost') || s.includes('spectral') || s.includes('phantom') || s.includes('spirit')) {
    return { ...base, primary: 0xb8f3ff, secondary: 0x392b66, accent: 0x70ffcf, weaponGlow: 0x5cf7ff };
  }
  if (s.includes('sand') || s.includes('desert') || s.includes('pharaoh') || s.includes('dune')) {
    return { ...base, primary: 0xe6b566, secondary: 0x7d4524, accent: 0x38f2ff, weaponGlow: 0xffd23f };
  }
  if (s.includes('sakura') || s.includes('pink') || s.includes('rose') || s.includes('pastel')) {
    return { ...base, primary: 0xff8fab, secondary: 0x592647, accent: 0xffe5ec, weaponGlow: 0xff66b3 };
  }

  // Deterministic vibrant hue shift for any other custom Wave 2 skinId
  let hash = 2166136261;
  for (let i = 0; i < skinId.length; i++) {
    hash ^= skinId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const shift = ((hash >>> 0) % 360) / 360;
  const c1 = new THREE.Color(base.primary).offsetHSL(shift, 0.08, 0.02);
  const c2 = new THREE.Color(base.accent).offsetHSL(shift * 0.7, 0.06, 0.02);
  return { ...base, primary: c1.getHex(), accent: c2.getHex(), weaponGlow: c2.getHex() };
}

function attachOutlinedParts(
  parent: THREE.Object3D,
  parts: readonly ColoredPartSpec[],
  toonMat: THREE.ShaderMaterial,
  outlineMat: THREE.ShaderMaterial,
  outlines: THREE.Mesh[],
  geometriesToDispose: THREE.BufferGeometry[],
): THREE.Mesh {
  const geo = mergeColoredParts(parts);
  const outGeo = createSmoothOutlineGeometry(geo);
  geometriesToDispose.push(geo, outGeo);

  const mesh = new THREE.Mesh(geo, toonMat);
  // Opaque rig parts cast & receive the real directional sun shadow map (Sprint 3A).
  mesh.castShadow = !toonMat.transparent;
  mesh.receiveShadow = true;
  const outline = new THREE.Mesh(outGeo, outlineMat);
  mesh.add(outline);
  parent.add(mesh);
  outlines.push(outline);
  return mesh;
}

/** All 8 wearable hatId meshes matching HatDef['meshStyle'] */
function addHatParts(parts: ColoredPartSpec[], hatId: string | null | undefined, headTopY: number): void {
  if (!hatId) return;
  const h = hatId.toLowerCase();
  if (h.includes('crown')) {
    parts.push(
      cyl(0.3, 0.25, 0.22, 6, 0xffd23f, [0, headTopY + 0.11, 0]),
      cone(0.08, 0.16, 4, 0xffe45e, [-0.18, headTopY + 0.26, 0.12]),
      cone(0.08, 0.16, 4, 0xffe45e, [0.18, headTopY + 0.26, 0.12]),
      cone(0.09, 0.2, 4, 0xffe45e, [0, headTopY + 0.28, 0.22]),
      octa(0.08, 0xff385c, [0, headTopY + 0.13, 0.26]),
    );
  } else if (h.includes('wizard')) {
    parts.push(
      cyl(0.48, 0.48, 0.06, 8, 0x4b339e, [0, headTopY + 0.03, 0]),
      cyl(0.3, 0.31, 0.09, 8, 0xffd23f, [0, headTopY + 0.1, 0]),
      cone(0.28, 0.66, 7, 0x6345cc, [0, headTopY + 0.4, -0.05], [-0.18, 0, 0]),
      octa(0.08, 0xffe45e, [0, headTopY + 0.72, -0.16]),
    );
  } else if (h.includes('halo')) {
    parts.push(
      torus(0.3, 0.05, 5, 10, 0xffe875, [0, headTopY + 0.26, 0], [Math.PI * 0.5, 0, 0]),
      octa(0.06, 0xffffff, [0, headTopY + 0.26, 0.3]),
    );
  } else if (h.includes('horn')) {
    parts.push(
      cone(0.09, 0.34, 5, 0xd62839, [-0.22, headTopY + 0.14, 0.04], [0.18, 0, 0.45]),
      cone(0.06, 0.22, 5, 0xff4d6d, [-0.34, headTopY + 0.32, 0.08], [0.05, 0, 0.15]),
      cone(0.09, 0.34, 5, 0xd62839, [0.22, headTopY + 0.14, 0.04], [0.18, 0, -0.45]),
      cone(0.06, 0.22, 5, 0xff4d6d, [0.34, headTopY + 0.32, 0.08], [0.05, 0, -0.15]),
    );
  } else if (h.includes('tophat')) {
    parts.push(
      cyl(0.44, 0.44, 0.06, 8, 0x1d2330, [0, headTopY + 0.03, 0]),
      cyl(0.29, 0.25, 0.48, 8, 0x262d3d, [0, headTopY + 0.28, 0]),
      cyl(0.27, 0.26, 0.1, 8, 0xe63946, [0, headTopY + 0.11, 0]),
      box(0.11, 0.11, 0.08, 0xffd23f, [0, headTopY + 0.11, 0.26]),
    );
  } else if (h.includes('visor')) {
    parts.push(
      cyl(0.39, 0.4, 0.11, 8, 0x1e293b, [0, headTopY - 0.02, 0]),
      box(0.56, 0.11, 0.34, 0x22d3ee, [0, headTopY - 0.03, 0.28], [0.16, 0, 0]),
      box(0.48, 0.04, 0.36, 0xccf8ff, [0, headTopY + 0.01, 0.29], [0.16, 0, 0]),
    );
  } else if (h.includes('bucket')) {
    parts.push(
      cyl(0.35, 0.42, 0.44, 8, 0x94a3b8, [0, headTopY + 0.16, 0], [0, 0, 0.1]),
      cyl(0.44, 0.44, 0.06, 8, 0x64748b, [0, headTopY - 0.02, 0], [0, 0, 0.1]),
      torus(0.38, 0.035, 4, 10, 0x475569, [0, headTopY + 0.14, 0], [0.55, 0, 0.1], undefined, Math.PI),
    );
  } else {
    // Skater Beanie (hat_beanie or fallback)
    parts.push(
      cyl(0.36, 0.39, 0.12, 8, 0xb91c1c, [0, headTopY + 0.02, 0]),
      dodec(0.32, 0xef4444, [0, headTopY + 0.14, -0.02], undefined, [1.05, 0.78, 1.05]),
      octa(0.11, 0xfff4c2, [0, headTopY + 0.38, -0.04]),
    );
  }
}

function addDicePipCluster(parts: ColoredPartSpec[], face: 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom', pipCount: number, half: number, centerY: number): void {
  const coords: Array<[number, number]> =
    pipCount === 1
      ? [[0, 0]]
      : pipCount === 2
        ? [[-0.17, -0.17], [0.17, 0.17]]
        : pipCount === 3
          ? [[-0.18, -0.18], [0, 0], [0.18, 0.18]]
          : pipCount === 4
            ? [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]
            : pipCount === 5
              ? [[-0.18, -0.18], [0.18, -0.18], [0, 0], [-0.18, 0.18], [0.18, 0.18]]
              : [[-0.18, -0.19], [0.18, -0.19], [-0.18, 0], [0.18, 0], [-0.18, 0.19], [0.18, 0.19]];
  const col = pipCount === 1 ? 0xe63946 : 0x161a26;
  for (let i = 0; i < coords.length; i++) {
    const [u, v] = coords[i]!;
    if (face === 'front') parts.push(box(0.095, 0.095, 0.04, col, [u, centerY + v, half + 0.015]));
    else if (face === 'back') parts.push(box(0.095, 0.095, 0.04, col, [u, centerY + v, -half - 0.015]));
    else if (face === 'right') parts.push(box(0.04, 0.095, 0.095, col, [half + 0.015, centerY + v, u]));
    else if (face === 'left') parts.push(box(0.04, 0.095, 0.095, col, [-half - 0.015, centerY + v, u]));
    else if (face === 'top') parts.push(box(0.095, 0.04, 0.095, col, [u, centerY + half + 0.015, v]));
    else parts.push(box(0.095, 0.04, 0.095, col, [u, centerY - half - 0.015, v]));
  }
}

export type PropKind =
  | 'pine'
  | 'oak'
  | 'boulder'
  | 'ruin_pillar'
  | 'castle_tower'
  | 'castle_wall'
  | 'fallen_log'
  | 'sandstone_arch'
  | 'desert_ruin'
  | 'cactus'
  | 'tombstone'
  | 'desert_boulder'
  | 'sandstone_obelisk'
  | 'dead_tree'
  | 'iron_fence'
  | 'crypt_arch'
  | 'citadel_pillar'
  | 'citadel_arch'
  | 'woodland_arch'
  | 'waylight';

// ============================================================================
// MAIN PROCEDURAL PACK CLASS (IMPLEMENTS IAssetPack)
// ============================================================================

export class ProceduralLowPolyPack implements IAssetPack {
  private readonly textures: Record<ProceduralTextureId, THREE.DataTexture>;
  private readonly manifest: PackManifest;
  private readonly palettes: Record<string, readonly string[]>;
  private readonly localization: Record<string, string>;

  private readonly enemyCache = new Map<string, LowPolyGeometryPair>();
  private readonly propCache = new Map<string, LowPolyGeometryPair>();
  private readonly interactableCache = new Map<string, LowPolyGeometryPair>();
  private readonly projectileCache = new Map<string, LowPolyGeometryPair>();
  private readonly pickupCache = new Map<string, LowPolyGeometryPair>();
  private readonly enemyArchetypeNameCache = new Map<string, string>();
  private readonly projArchetypeNameCache = new Map<string, string>();

  constructor() {
    this.textures = buildAllProceduralTextures();
    this.palettes = {
      forest_stage1: ['#7fd145', '#59b048', '#007a9e', '#fff4d4', '#26345e', '#f5c542'],
      forest_stage2: ['#4b7a78', '#2f525c', '#62489f', '#fff4d4', '#231b45', '#c084fc'],
      forest_stage3: ['#854836', '#5e2c26', '#4d1414', '#ffe0b8', '#290f14', '#ff4d2e'],
      desert_stage1: ['#f2c26b', '#dba14d', '#ecd097', '#fff4d4', '#5c3638', '#4df3ff'],
      desert_stage2: ['#7ea4d9', '#4f72ad', '#6c9ef0', '#99c4ff', '#1f2c5c', '#38f2ff'],
      desert_stage3: ['#b84b39', '#8a2b24', '#933030', '#e0bdb7', '#3b1218', '#ff621f'],
      graveyard_stage1: ['#566275', '#5d4c82', '#7e6a9f', '#f1d7ff', '#1c1730', '#a855f7'],
      citadel_final: ['#3c304f', '#21192e', '#7a3826', '#ffea94', '#160d24', '#ffc83b'],
      fox: ['#f27127', '#fff1d6', '#2e8555', '#ff8b1f'],
      calcium: ['#f5f0de', '#ff3b5c', '#3ad5ff', '#232a3b'],
      siroofie: ['#9aa8ba', '#d62839', '#ffcb3b', '#dbe6f2'],
      megachad: ['#e6a67c', '#ffd23f', '#1d2333', '#52f2ff'],
      amog: ['#d93838', '#8cff3b', '#3b2a54', '#aaff00'],
      athena: ['#f4f1e6', '#2a7de0', '#ffd24c', '#70e4ff'],
      bandit: ['#342c42', '#a8243a', '#ffc43d', '#ff4d6d'],
      birdo: ['#3ebeff', '#f5f9ff', '#ffb703', '#5ef2ff'],
      bush: ['#45a336', '#6b4d32', '#bef25c', '#70ff98'],
      sirchadwell: ['#432763', '#1d132b', '#d938ff', '#e66bff'],
      cl4nk: ['#d19c3b', '#425263', '#52f2ff', '#a6b8cc'],
      dicehead: ['#c92a3e', '#f7f8fc', '#ffd23f', '#1e2436'],
      monke: ['#8f5633', '#2d7a47', '#ffe03b', '#dba06b'],
      ninja: ['#1f2638', '#ff3355', '#e6eef7', '#5cf2ff'],
      noelle: ['#64d6ff', '#f0f9ff', '#3b82f6', '#b8f3ff'],
      ogre: ['#69a842', '#734b30', '#e8d5a8', '#ff9f43'],
      roberto: ['#28233b', '#622f7d', '#4dff9e', '#c4d0e0'],
      robinette: ['#2b9952', '#8a522b', '#ffd242', '#ffe066'],
      spaceman: ['#edf2f7', '#2e78e6', '#ffa62b', '#c05eff'],
      tonymczoom: ['#ff3d77', '#1a2236', '#38f2ff', '#52f2ff'],
      vlad: ['#211626', '#b81a35', '#ff4567', '#e2dce6'],
    };
    this.localization = {
      'game.title': 'KRUNKEDBONK',
      'prompt.interact': '[E] INTERACT',
      'prompt.shrine': 'HOLD RING TO CHARGE',
      'prompt.boss': '[E] SUMMON BOSS',
      'prompt.portal': '[E] ENTER PORTAL',
      'prompt.lamp': 'CHARGE LAMP TO BANISH DARKNESS',
      'prompt.pylon': 'STAND IN RING TO CLEANSE PYLON',
    };

    const textureEntries: PackManifest['textures'] = {};
    for (const key of Object.keys(this.textures) as ProceduralTextureId[]) {
      textureEntries[key] = {
        id: key,
        path: `procedural://${key}`,
        width: this.textures[key].image.width,
        height: this.textures[key].image.height,
        format: 'rgba-procedural-nearest',
        category: key.startsWith('terrain_') ? 'world' : 'palette',
      };
    }

    const paletteEntries: PackManifest['palettes'] = {};
    for (const [id, colors] of Object.entries(this.palettes)) {
      paletteEntries[id] = { id, colors: [...colors] };
    }

    this.manifest = {
      version: '2.0.0-procedural',
      generatedAt: '2026-01-01T00:00:00.000Z',
      sourceVerified: true,
      textures: textureEntries,
      audio: {},
      localization: { ...this.localization },
      palettes: paletteEntries,
    };
  }

  // ---- IAssetPack interface ----

  public isLoaded(): boolean { return true; }
  public getManifest(): PackManifest | null { return this.manifest; }
  public async loadFromDevEndpoint(_prefix?: string): Promise<boolean> { return true; }
  public async loadFromFiles(_files: readonly CustomPackFileEntry[]): Promise<boolean> { return true; }
  public clear(): void { /* built-in pack stays loaded */ }
  public getTextureUrl(_id: string): string | null { return null; }
  public getAudioUrl(_id: string): string | null { return null; }
  public getLocalizedString(key: string, fallback = key): string { return this.localization[key] ?? fallback; }
  public getPalette(id: string): readonly string[] | null { return this.palettes[id] ?? null; }
  public getProceduralTexture(id: ProceduralTextureId): THREE.DataTexture { return this.textures[id]; }

  // ---- Articulated Character Rig Builder (ALL 21 CHARACTERS!) ----

  public buildCharacterRig(
    characterId: CharacterId,
    skinId?: string | null,
    hatId?: string | null,
  ): CharacterRig {
    const pal = resolveCharacterPalette(characterId, skinId);
    const root = new THREE.Group();
    const bodyPivot = new THREE.Group();
    const headPivot = new THREE.Group();
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    const leftLeg = new THREE.Group();
    const rightLeg = new THREE.Group();
    const weaponPivot = new THREE.Group();
    let tailPivot: THREE.Group | null = null;
    let capePivot: THREE.Group | null = null;
    let boardPivot: THREE.Group | null = null;
    let leftWingPivot: THREE.Group | null = null;
    let rightWingPivot: THREE.Group | null = null;
    const wheelPivots: THREE.Object3D[] = [];
    let auraRing: THREE.Mesh | null = null;
    let hoverMode: CharacterRig['hoverMode'] = 'none';
    const isDiceHead = characterId === 'Dicehead';

    const toonMaterials: THREE.ShaderMaterial[] = [];
    const outlineMeshes: THREE.Mesh[] = [];
    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const extraMaterials: THREE.Material[] = [];

    const bodyTex =
      characterId === 'Calcium'
        ? this.textures.bone_ivory
        : characterId === 'SirOofie' || characterId === 'SirChadwell' || characterId === 'Cl4nk' || characterId === 'Athena'
          ? this.textures.metal_armor
          : characterId === 'Bush'
            ? this.textures.foliage_oak
            : characterId === 'Roberto'
              ? this.textures.spectral_ectoplasm
              : this.textures.character_palette;

    const mainMat = createMkToonMaterial({
      color: 0xffffff,
      map: bodyTex,
      mapStrength: 0.78,
      vertexColors: true,
      rimStrength: 0.28,
      rimColor: 0xe6fbff,
      gloss: characterId === 'SirOofie' || characterId === 'Spaceman' || characterId === 'Athena' ? 0.50 : characterId === 'Cl4nk' ? 0.24 : 0.14,
    });
    toonMaterials.push(mainMat);

    const glowMat = createMkToonMaterial({
      color: pal.weaponGlow,
      emissive: pal.weaponGlow,
      emissiveIntensity: 0.95,
      rimStrength: 0.5,
      rimColor: 0xffffff,
      vertexColors: false,
    });
    toonMaterials.push(glowMat);

    const outlineMat = createOutlineMaterial(0.038, 0x0a0b0f);
    extraMaterials.push(outlineMat);

    const add = (parent: THREE.Object3D, parts: readonly ColoredPartSpec[]) =>
      attachOutlinedParts(parent, parts, mainMat, outlineMat, outlineMeshes, geometriesToDispose);

    const ctx: HeroBuildContext = {
      characterId,
      pal,
      root,
      bodyPivot,
      headPivot,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      weaponPivot,
      add,
      addGlow: (parent, parts) => {
        const geo = mergeColoredParts(parts);
        const outGeo = createSmoothOutlineGeometry(geo);
        geometriesToDispose.push(geo, outGeo);
        const m = new THREE.Mesh(geo, glowMat);
        const o = new THREE.Mesh(outGeo, outlineMat);
        m.add(o);
        parent.add(m);
        outlineMeshes.push(o);
        return m;
      },
      addHat: (parts, headTopY, s = 1, z = 0) => {
        // Hats are authored around a ~0.3 radius head at y=0; re-fit them per hero head.
        const hat: ColoredPartSpec[] = [];
        addHatParts(hat, hatId, 0);
        for (const p of hat) {
          const pp = p.pos ?? [0, 0, 0];
          const ps = p.scale ?? [1, 1, 1];
          parts.push({
            geo: p.geo,
            color: p.color,
            rot: p.rot,
            pos: [pp[0] * s, headTopY + pp[1] * s, pp[2] * s + z],
            scale: [ps[0] * s, ps[1] * s, ps[2] * s],
          });
        }
      },
      addDicePips: addDicePipCluster,
      trackGeometry: (g) => {
        geometriesToDispose.push(g);
      },
      trackToonMaterial: (m) => {
        toonMaterials.push(m);
      },
      tailPivot: null,
      capePivot: null,
      boardPivot: null,
      wheelPivots,
      leftWingPivot: null,
      rightWingPivot: null,
      auraRing: null,
      hoverMode: 'none',
    };

    root.add(bodyPivot);
    bodyPivot.scale.setScalar(pal.scale);

    // Sprint 3A stylized hero sculpts (shared chunky proportions; see StylizedHeroParts.ts)
    buildStylizedHero(ctx);
    tailPivot = ctx.tailPivot;
    capePivot = ctx.capePivot;
    boardPivot = ctx.boardPivot;
    leftWingPivot = ctx.leftWingPivot;
    rightWingPivot = ctx.rightWingPivot;
    auraRing = ctx.auraRing;
    hoverMode = ctx.hoverMode;

    return {
      characterId,
      root,
      bodyPivot,
      headPivot,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      tailPivot,
      capePivot,
      weaponPivot,
      boardPivot,
      wheelPivots,
      leftWingPivot,
      rightWingPivot,
      auraRing,
      baseScale: pal.scale,
      hoverMode,
      isDiceHead,
      toonMaterials,
      outlineMeshes,
      dispose: () => {
        for (const g of geometriesToDispose) g.dispose();
        for (const m of toonMaterials) m.dispose();
        for (const m of extraMaterials) m.dispose();
      },
    };
  }

  // ---- 4 DEDICATED ARTICULATED BOSS RIGS ----

  public buildEntBossRig(tier = 1): ArticulatedBossRig {
    // TOWERING GNARLED BARK-GOLEM ENT GIANT (two rooted wooden legs, V-tapered bark torso,
    // carved scowling wooden face with glowing bright CYAN eyes, spiked shoulder branches & colossal blocky fists!)
    const root = new THREE.Group();
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    const crownGroup = new THREE.Group();
    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const toonMaterials: THREE.ShaderMaterial[] = [];
    const extraMaterials: THREE.Material[] = [];
    const outlines: THREE.Mesh[] = [];

    const isT2 = tier === 2;
    const isT3 = tier >= 3;
    const eyeHex = isT3 ? 0xff2e44 : isT2 ? 0x6ef7ff : 0x00f5ff;
    const entParts = entRigParts(tier);

    const barkMat = createMkToonMaterial({
      color: 0xffffff,
      map: this.textures.bark_grain,
      mapStrength: 0.90,
      vertexColors: true,
      rimStrength: 0.24,
      rimColor: eyeHex,
    });
    const eyeMat = createMkToonMaterial({
      color: eyeHex,
      emissive: eyeHex,
      emissiveIntensity: 1.65,
      rimStrength: 0.45,
      rimColor: 0xffffff,
    });
    const outlineMat = createOutlineMaterial(0.068, 0x090a0e);
    toonMaterials.push(barkMat, eyeMat);
    extraMaterials.push(outlineMat);

    const add = (p: THREE.Object3D, parts: readonly ColoredPartSpec[]) =>
      attachOutlinedParts(p, parts, barkMat, outlineMat, outlines, geometriesToDispose);

    // Sprint 3A sculpt: rooted gnarled legs, V-tapered lathe bark torso with ridges, carved scowling
    // face (V brows, branch nose, toothy maw, root beard), mossy shoulders (see StylizedCreatureParts).
    add(root, entParts.body);

    // Glowing fierce angled eyes under the V brows
    const eyeGeo = new THREE.BoxGeometry(0.36, 0.22, 0.18);
    geometriesToDispose.push(eyeGeo);
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.42, 5.74, 1.38);
    leftEye.rotation.z = -0.22;
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.42, 5.74, 1.38);
    rightEye.rotation.z = 0.22;
    root.add(leftEye, rightEye);

    // Gnarled branch antlers (bark) + faceted leafy canopy crown (separate foliage-textured mesh)
    crownGroup.position.set(0, 6.15, -0.15);
    root.add(crownGroup);
    add(crownGroup, entParts.crown);
    if (entParts.crownAlt) {
      const leafMat = createMkToonMaterial({
        color: 0xffffff,
        map: this.textures.foliage_oak,
        mapStrength: 0.55,
        vertexColors: true,
        rimStrength: 0.3,
        rimColor: eyeHex,
      });
      toonMaterials.push(leafMat);
      attachOutlinedParts(crownGroup, entParts.crownAlt, leafMat, outlineMat, outlines, geometriesToDispose);
    }

    // Long branch arms (pivot at the shoulder) ending in knotted fists with root-claw fingers
    leftArm.position.set(-2.12, 5.55, 0.10);
    rightArm.position.set(2.12, 5.55, 0.10);
    root.add(leftArm, rightArm);
    add(leftArm, entParts.leftArm);
    add(rightArm, entParts.rightArm);

    return {
      kind: 'Ent',
      root,
      leftArm,
      rightArm,
      crownGroup,
      shieldDome: null,
      toonMaterials,
      dispose: () => {
        for (const g of geometriesToDispose) g.dispose();
        for (const m of toonMaterials) m.dispose();
        for (const m of extraMaterials) m.dispose();
      },
    };
  }

  public buildPharaohBossRig(tier = 1): ArticulatedBossRig {
    // Golden-crowned Anubis Jackal Pharaoh Boss (Pharaoh1/2/3)!
    const root = new THREE.Group();
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    const crownGroup = new THREE.Group();
    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const toonMaterials: THREE.ShaderMaterial[] = [];
    const extraMaterials: THREE.Material[] = [];
    const outlines: THREE.Mesh[] = [];

    const gemHex = tier >= 3 ? 0xff2e54 : tier === 2 ? 0x38f2ff : 0xffd23f;
    const trimHex = tier >= 3 ? 0xd92638 : tier === 2 ? 0x2563eb : 0x1d4ed8;
    const mat = createMkToonMaterial({
      color: 0xffffff,
      map: this.textures.desert_sandstone,
      mapStrength: 0.4,
      vertexColors: true,
      rimStrength: 0.45,
      rimColor: 0xffe48f,
      gloss: 0.55,
    });
    const glowMat = createMkToonMaterial({
      color: gemHex,
      emissive: gemHex,
      emissiveIntensity: 1.35,
      rimStrength: 0.55,
    });
    const outlineMat = createOutlineMaterial(0.082, 0x0b0d14);
    toonMaterials.push(mat, glowMat);
    extraMaterials.push(outlineMat);

    const add = (p: THREE.Object3D, parts: readonly ColoredPartSpec[]) =>
      attachOutlinedParts(p, parts, mat, outlineMat, outlines, geometriesToDispose);

    // Sprint 3A sculpt: long linen robe + gold apron, obsidian V-torso, layered usekh collar,
    // striped gold/lapis nemes with lappets, jackal head with long muzzle & tall ears.
    const phParts = pharaohRigParts(trimHex, gemHex);
    add(root, phParts.body);

    const eyeGeo = new THREE.BoxGeometry(0.22, 0.12, 0.16);
    geometriesToDispose.push(eyeGeo);
    const lEye = new THREE.Mesh(eyeGeo, glowMat);
    lEye.position.set(-0.25, 4.86, 0.8);
    lEye.rotation.z = -0.25;
    const rEye = new THREE.Mesh(eyeGeo, glowMat);
    rEye.position.set(0.25, 4.86, 0.8);
    rEye.rotation.z = 0.25;
    root.add(lEye, rEye);

    // Floating golden sun-disc crown (lifted above the ears; group Y is driven by the animator)
    crownGroup.position.set(0, 5.95, 0.05);
    root.add(crownGroup);
    add(crownGroup, phParts.crown);

    // Arms (pivot at the shoulder): gold pauldrons/bracers, crook (left) + towering ankh-was staff (right)
    leftArm.position.set(-1.35, 3.75, 0.1);
    rightArm.position.set(1.35, 3.75, 0.1);
    root.add(leftArm, rightArm);
    add(leftArm, phParts.leftArm);
    add(rightArm, phParts.rightArm);

    return {
      kind: 'Pharaoh',
      root,
      leftArm,
      rightArm,
      crownGroup,
      shieldDome: null,
      toonMaterials,
      dispose: () => {
        for (const g of geometriesToDispose) g.dispose();
        for (const m of toonMaterials) m.dispose();
        for (const m of extraMaterials) m.dispose();
      },
    };
  }

  public buildBigBobRig(): ArticulatedBossRig {
    // BIG BOB (GhostKing) — Colossal Crowned Spectral King of the Graveyard!
    const root = new THREE.Group();
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    const crownGroup = new THREE.Group();
    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const toonMaterials: THREE.ShaderMaterial[] = [];
    const extraMaterials: THREE.Material[] = [];
    const outlines: THREE.Mesh[] = [];

    const ghostMat = createMkToonMaterial({
      color: 0xffffff,
      map: this.textures.spectral_ectoplasm,
      mapStrength: 0.5,
      vertexColors: true,
      emissive: 0x3b186e,
      emissiveIntensity: 0.3,
      rimStrength: 0.92,
      rimThreshold: 0.28,
      rimPower: 1.8,
      rimColor: 0x80faff,
    });
    const eyeMat = createMkToonMaterial({
      color: 0xff2ec4,
      emissive: 0xff2ec4,
      emissiveIntensity: 1.6,
      rimStrength: 0.6,
    });
    const outlineMat = createOutlineMaterial(0.095, 0x090714);
    toonMaterials.push(ghostMat, eyeMat);
    extraMaterials.push(outlineMat);

    const add = (p: THREE.Object3D, parts: readonly ColoredPartSpec[]) => {
      const mesh = attachOutlinedParts(p, parts, ghostMat, outlineMat, outlines, geometriesToDispose);
      this.boostGlowColors(mesh.geometry, [[0x5fe8f5, 2.6], [0x739cff, 1.75]]);
    };

    // Pleated mantle, ermine collar, iron chain draped across the
    // chest, giant skull with jaw/teeth & deep sockets, spectral beard wisps (see StylizedCreatureParts).
    const bobParts = bigBobRigParts();
    add(root, bobParts.body);

    const eyeGeo = new THREE.OctahedronGeometry(0.28, 0);
    geometriesToDispose.push(eyeGeo);
    const lEye = new THREE.Mesh(eyeGeo, eyeMat);
    lEye.position.set(-0.54, 7.15, 1.68);
    lEye.scale.set(1, 1.25, 0.7);
    const rEye = new THREE.Mesh(eyeGeo, eyeMat);
    rEye.position.set(0.54, 7.15, 1.68);
    rEye.scale.set(1, 1.25, 0.7);
    root.add(lEye, rEye);

    // Gigantic floating gold crown with tall jeweled points + spectral halo (group Y driven by animator)
    crownGroup.position.set(0, 8.85, 0.15);
    root.add(crownGroup);
    add(crownGroup, bobParts.crown);

    // Flared tattered sleeves (pivot at the shoulder) with skeletal claws, manacles and dangling chains
    leftArm.position.set(-2.15, 5.45, 0.25);
    rightArm.position.set(2.15, 5.45, 0.25);
    root.add(leftArm, rightArm);
    add(leftArm, bobParts.leftArm);
    add(rightArm, bobParts.rightArm);

    return {
      kind: 'BigBob',
      root,
      leftArm,
      rightArm,
      crownGroup,
      shieldDome: null,
      toonMaterials,
      dispose: () => {
        for (const g of geometriesToDispose) g.dispose();
        for (const m of toonMaterials) m.dispose();
        for (const m of extraMaterials) m.dispose();
      },
    };
  }

  public buildFinalBossRig(): ArticulatedBossRig {
    // FINAL BOSS — Imposing Dark-Gold Obsidian Citadel Overlord + Toggleable Pylon Shield Dome!
    const root = new THREE.Group();
    const leftArm = new THREE.Group();
    const rightArm = new THREE.Group();
    const crownGroup = new THREE.Group();
    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const toonMaterials: THREE.ShaderMaterial[] = [];
    const extraMaterials: THREE.Material[] = [];
    const outlines: THREE.Mesh[] = [];

    // Sprint 3A: articulated obsidian-plate Overlord w/ gold trim, layered pauldrons, tattered cape,
    // molten rune core, floating segmented crown & Fresnel hex-rune energy barrier.
    // 10 meshes total: body(+outline), crown(+outline), crown glow, 2 arms(+outline), shield.
    const OBS = 0x1b1526;
    const OBS2 = 0x2c2340;
    const GOLD = 0xf2b33d;
    const GOLD_D = 0xa8742a;
    const CRIM = 0xcd1835;
    const CRIM_D = 0x751327;
    const GRIP = 0x2a1c14;
    // HDR glow keys (boosted after merge so they read as emissive under the toon lighting)
    const RUNE = 0xff7a1e;
    const EYE = 0xff4121;
    const CORE = 0xffb348;
    const glowKeys: ReadonlyArray<readonly [number, number]> = [[RUNE, 3.4], [EYE, 4.2], [CORE, 3.8]];

    const armorMat = createMkToonMaterial({
      color: 0xffffff,
      map: this.textures.citadel_obsidian,
      mapStrength: 0.45,
      vertexColors: true,
      emissive: 0x1a0610,
      emissiveIntensity: 0.22,
      rimStrength: 0.55,
      rimColor: 0xffc65a,
      gloss: 0.25,
    });
    const coreMat = createMkToonMaterial({
      color: 0xffb04a,
      emissive: 0xff6a1f,
      emissiveIntensity: 1.5,
      rimStrength: 0.6,
      rimColor: 0xffe8a0,
    });
    const shieldMat = createEnergyBarrierMaterial(0xff4a1a, 0xffc23d, 1.0);
    const outlineMat = createOutlineMaterial(0.08, 0x08060e);
    toonMaterials.push(armorMat, coreMat, shieldMat);
    extraMaterials.push(outlineMat);

    const add = (p: THREE.Object3D, parts: readonly ColoredPartSpec[]): THREE.Mesh => {
      const mesh = attachOutlinedParts(p, parts, armorMat, outlineMat, outlines, geometriesToDispose);
      this.boostGlowColors(mesh.geometry, glowKeys);
      return mesh;
    };

    const body: ColoredPartSpec[] = [];
    // --- Armored legs: faceted thigh plates, gold knee cops, flared greaves & pointed sabatons ---
    for (const sx of [-1, 1]) {
      const x = sx * 0.78;
      body.push(
        cyl(0.42, 0.35, 1.05, 6, OBS2, [x, 1.58, 0]),
        dodec(0.3, GOLD, [x, 1.06, 0.12], undefined, [1, 0.85, 1]),
        cyl(0.33, 0.44, 1.0, 6, OBS, [x, 0.56, 0.02]),
        box(0.34, 0.78, 0.1, OBS2, [x, 0.62, 0.4], [-0.1, 0, 0]),
        box(0.62, 0.24, 0.92, OBS, [x, 0.12, 0.14]),
        cone(0.2, 0.42, 4, GOLD, [x, 0.13, 0.78], [Math.PI * 0.5, Math.PI * 0.25, 0], [1, 1, 0.55]),
      );
    }
    // --- Hips, belt, rune buckle & side tassets ---
    body.push(
      cyl(1.05, 0.92, 0.5, 8, OBS, [0, 2.22, 0], undefined, [1, 1, 0.74]),
      cyl(1.1, 1.1, 0.16, 8, GOLD, [0, 2.46, 0], undefined, [1, 1, 0.78]),
      box(0.36, 0.3, 0.12, GOLD_D, [0, 2.42, 0.84]),
      octa(0.12, RUNE, [0, 2.42, 0.92], undefined, [1, 1, 0.5]),
    );
    for (const sx of [-1, 1]) {
      body.push(
        box(0.62, 0.78, 0.12, OBS2, [sx * 0.64, 1.86, 0.6], [-0.2, 0, sx * 0.14]),
        box(0.64, 0.08, 0.14, GOLD, [sx * 0.66, 1.5, 0.68], [-0.2, 0, sx * 0.14]),
      );
    }
    // --- Tattered crimson front tabard w/ gold hem & rune sigil ---
    const tabard: Array<[number, number, number, number]> = [
      [-0.26, 0.26, 1.55, CRIM],
      [0.0, 0.26, 1.85, CRIM_D],
      [0.26, 0.26, 1.4, CRIM],
    ];
    for (const [tx, tw, tl, tc] of tabard) {
      const cy = 2.3 - tl * 0.5;
      body.push(
        box(tw, tl, 0.06, tc, [tx, cy, 0.76], [-0.05, 0, tx * 0.1]),
        cone(tw * 0.55, 0.32, 3, tc, [tx, cy - tl * 0.5 - 0.12, 0.78], [Math.PI, 0, 0], [1, 1, 0.3]),
      );
    }
    body.push(
      box(0.9, 0.12, 0.1, GOLD, [0, 2.28, 0.78]),
      octa(0.14, RUNE, [0, 1.9, 0.82], undefined, [1, 1.3, 0.4]),
    );
    // --- Keeled obsidian breastplate, gold ribs & collar ---
    body.push(
      cyl(1.35, 0.98, 1.95, 6, OBS, [0, 3.47, 0], undefined, [1, 1, 0.68]),
      cyl(1.02, 1.0, 0.14, 6, GOLD, [0, 2.56, 0], undefined, [1, 1, 0.72]),
      cyl(0.86, 1.05, 0.24, 8, GOLD, [0, 4.46, 0], undefined, [1, 1, 0.76]),
      box(1.0, 0.18, 0.2, OBS2, [0, 2.86, 0.66]),
      box(0.86, 0.16, 0.2, OBS2, [0, 3.06, 0.72]),
    );
    // Molten rune core in a gold frame + chevron rune channels on the chest facets
    body.push(
      torus(0.36, 0.08, 4, 8, GOLD, [0, 3.62, 0.9]),
      octa(0.3, CORE, [0, 3.62, 0.94], undefined, [1, 1.3, 0.6]),
    );
    for (const sx of [-1, 1]) {
      body.push(
        box(0.07, 0.72, 0.05, RUNE, [sx * 0.48, 3.28, 0.64], [0, sx * 0.374, sx * -0.42]),
        box(0.07, 0.5, 0.05, RUNE, [sx * 0.62, 3.95, 0.58], [0, sx * 0.374, sx * 0.5]),
      );
    }
    // --- Broad layered cathedral pauldrons w/ gold rims, spikes & rune gems ---
    for (const sx of [-1, 1]) {
      body.push(
        extrudePolyPart([[-0.5,0],[0.83,-0.38],[1.42,0.88],[0.78,0.46],[0.79,1.06],[0.27,0.54],[-0.46,0.42]],
          0.49, 0.056, GOLD_D, [sx*1.52,4.28,-0.2], [0,sx < 0 ? Math.PI : 0,0]),
        dodec(0.84, OBS2, [sx * 1.6, 4.42, 0], undefined, [1.15, 0.85, 1.0]),
        box(1.32, 0.16, 1.24, OBS, [sx * 1.78, 4.0, 0], [0, 0, sx * -0.45]),
        box(1.36, 0.06, 1.28, GOLD, [sx * 1.8, 3.92, 0], [0, 0, sx * -0.45]),
        box(1.2, 0.14, 1.12, OBS, [sx * 1.98, 3.72, 0], [0, 0, sx * -0.62]),
        cone(0.18, 0.95, 4, GOLD, [sx * 1.72, 5.08, -0.12], [-0.15, 0, sx * -0.35]),
        cone(0.14, 0.7, 4, GOLD, [sx * 2.1, 4.75, 0.18], [0.1, 0, sx * -0.75]),
        octa(0.13, RUNE, [sx * 1.6, 4.45, 0.8], undefined, [1, 1.2, 0.5]),
      );
    }
    // --- Gorget, keeled helm, faceplate, molten visor slits, crest & swept horns ---
    body.push(
      cyl(0.5, 0.62, 0.45, 8, OBS, [0, 4.72, 0.05]),
      box(0.72, 0.22, 0.3, GOLD_D, [0, 4.9, 0.42]),
      cyl(0.52, 0.6, 1.05, 6, OBS, [0, 5.38, 0.05]),
      box(0.64, 0.6, 0.18, OBS2, [0, 5.24, 0.54], [-0.05, 0, 0]),
      box(0.84, 0.13, 0.22, GOLD, [0, 5.62, 0.52]),
      box(0.24, 0.1, 0.07, EYE, [-0.15, 5.42, 0.64], [0, 0, -0.22]),
      box(0.24, 0.1, 0.07, EYE, [0.15, 5.42, 0.64], [0, 0, 0.22]),
      box(0.08, 0.5, 1.0, GOLD_D, [0, 6.02, -0.06]),
      ...[-1,1].map(s => extrudePolyPart([[0,0],[0.28,0.04],[0.82,0.67],[0.67,1.46],[0.51,0.8],[0,0.42]],
        0.17, 0.035, GOLD, [s*0.36,5.47,-0.08], [-0.22,s < 0 ? Math.PI : 0,0])),
    );
    // --- Tattered sovereign cape (jagged strips) on a gold mantle bar ---
    body.push(box(2.0, 0.16, 0.22, GOLD, [0, 4.32, -0.74]));
    // Flared folds with a gold embroidered edge and a split, wind-torn hem.
    for (let k = -3; k <= 3; k++) {
      const drop = 3.13 + Math.cos(k * 3.8) * 0.42;
      const dx = k * 0.22;
      const fold: V3 = [k*0.31, 4.29, -0.82];
      const tilt: V3 = [0.27 + (k % 2 === 0 ? 0.09 : 0), 0, 0];
      body.push(
        extrudePolyPart([[-0.17,0],[0.17,0],[dx+0.29,-drop],[dx+0.16,-drop+0.08],
          [dx+0.07,-drop-0.5],[dx-0.29,-drop+0.04]],0.08,0.014,k % 2 === 0 ? CRIM : 0x97122f,fold,tilt),
        extrudePolyPart([[dx-0.28,-drop+0.36],[dx+0.27,-drop+0.28],[dx+0.27,-drop+0.16],
          [dx-0.28,-drop+0.24]],0.13,0,GOLD,fold,tilt));
    }
    body.push(octa(0.47,GOLD,[0,3.38,-1.22],[0.36,0,0],[1,1.6,0.32]),
      octa(0.26,RUNE,[0,3.38,-1.36],[0.36,0,0],[1,1.8,0.32]));
    add(root, body);

    // --- Floating segmented crown: 8 gold blade-prongs + band segments w/ gaps + rune gems ---
    crownGroup.position.set(0, 7.25, 0);
    root.add(crownGroup);
    const crownParts: ColoredPartSpec[] = [];
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const sa = Math.sin(a);
      const ca = Math.cos(a);
      const h = k % 2 === 0 ? 0.85 : 0.55;
      crownParts.push(
        cone(0.13, h, 4, GOLD, [sa * 0.66, h * 0.5, ca * 0.66], [ca * 0.2, a, -sa * 0.2], [1, 1, 0.45]),
        box(0.34, 0.12, 0.09, GOLD_D, [Math.sin(a + Math.PI / 8) * 0.66, -0.02, Math.cos(a + Math.PI / 8) * 0.66], [0, a + Math.PI / 8, 0]),
      );
      if (k % 2 === 0) crownParts.push(octa(0.08, RUNE, [sa * 0.72, 0.05, ca * 0.72]));
    }
    add(crownGroup, crownParts);
    // Unoutlined molten halo ring + orbiting rune shards (pure glow, keeps the crown silhouette crisp)
    const haloGeo = mergeColoredParts([
      ...Array.from({ length: 12 }, (_, i) => {
        const a = i * Math.PI / 6;
        return octa(0.09, 0xffffff, [1.48*Math.sin(a),-0.16,1.48*Math.cos(a)], [0,a,0], [1, i%3 ? 1.5 : 3,1]);
      }),
      torus(1.48, 0.032, 3, 36, 0xffffff, [0, -0.12, 0], [Math.PI * 0.5, 0, 0]),
      octa(0.09, 0xffffff, [0, 0.32, 0], undefined, [1, 2.2, 1]),
      octa(0.07, 0xffffff, [1.02, -0.1, 0], undefined, [1, 2.0, 1]),
      octa(0.07, 0xffffff, [-1.02, -0.1, 0], undefined, [1, 2.0, 1]),
    ]);
    geometriesToDispose.push(haloGeo);
    crownGroup.add(new THREE.Mesh(haloGeo, coreMat));

    // --- Arms: faceted pauldron-hung plate arms, gold cuffs, rune-lit gauntlets ---
    leftArm.position.set(-1.75, 4.2, 0.05);
    rightArm.position.set(1.75, 4.2, 0.05);
    root.add(leftArm, rightArm);
    const armParts = (sx: number): ColoredPartSpec[] => [
      cyl(0.3, 0.26, 1.0, 6, OBS2, [sx * 0.15, -0.55, 0]),
      dodec(0.27, GOLD, [sx * 0.17, -1.1, 0.05]),
      cyl(0.32, 0.38, 0.95, 6, OBS, [sx * 0.18, -1.62, 0.1]),
      cyl(0.41, 0.41, 0.12, 6, GOLD, [sx * 0.18, -1.3, 0.1]),
      box(0.06, 0.55, 0.05, RUNE, [sx * 0.18, -1.62, 0.47]),
      box(0.46, 0.42, 0.46, OBS2, [sx * 0.18, -2.27, 0.14]),
      box(0.5, 0.12, 0.18, GOLD, [sx * 0.18, -2.2, 0.38]),
    ];
    // Left: floating molten siphon orb in a gold ring
    add(leftArm, [
      ...armParts(-1),
      octa(0.24, CORE, [-0.18, -2.32, 0.78], undefined, [1, 1.3, 1]),
      torus(0.34, 0.04, 3, 12, GOLD, [-0.18, -2.32, 0.78], [0.3, 0, 0]),
    ]);
    // Right: colossal obsidian greatsword w/ molten rune fuller, gold guard & pommel
    const sdx = 0;
    const sdy = Math.cos(0.55);
    const sdz = Math.sin(0.55);
    const hx = 0.18;
    const hy = -2.25;
    const hz = 0.32;
    const at = (t: number): V3 => [hx + sdx * t, hy + sdy * t, hz + sdz * t];
    add(rightArm, [
      ...armParts(1),
      cyl(0.07, 0.07, 0.75, 5, GRIP, at(0), [0.55, 0, 0]),
      octa(0.13, GOLD, at(-0.44)),
      box(1.0, 0.16, 0.24, GOLD, at(0.42), [0.55, 0, 0]),
      octa(0.1, RUNE, at(0.42), [0.55, 0, 0], [1, 1, 2.2]),
      extrudePolyPart([[-0.16,0],[-0.5,0.52],[-0.32,0.58],[-0.31,3.65],[0,4.86],[0.31,3.65],
        [0.32,0.58],[0.5,0.52],[0.16,0]],0.105,0.028,OBS,at(0.44),[0.55,0,0]),
      ...[-1,1].map(s => extrudePolyPart([[0.08,0],[0.54,0],[0.92,0.68],[0.48,0.35],[0.23,0.43]],
        0.23,0.035,GOLD,at(0.38),[0.55,s < 0 ? Math.PI : 0,0])),
      box(0.145, 3.86, 0.22, RUNE, at(2.52), [0.55, 0, 0]),
      ...[1.12,1.75,2.38].map(t => octa(0.22,CORE,at(t),[0.55,0,0],[1,1.38,1.08])),
    ]);

    // --- Toggleable invulnerable pylon Energy Barrier (Fresnel hex-rune shader carries the look) ---
    const shieldGeo = new THREE.IcosahedronGeometry(4.6, 4);
    geometriesToDispose.push(shieldGeo);
    const shieldDome = new THREE.Mesh(shieldGeo, shieldMat);
    shieldDome.position.set(0, 3.9, 0);
    shieldDome.visible = false;
    shieldDome.renderOrder = 3;
    root.add(shieldDome);

    return {
      kind: 'FinalBoss',
      root,
      leftArm,
      rightArm,
      crownGroup,
      shieldDome,
      toonMaterials,
      dispose: () => {
        for (const g of geometriesToDispose) g.dispose();
        for (const m of toonMaterials) m.dispose();
        for (const m of extraMaterials) m.dispose();
      },
    };
  }

  // ---- Enemy Archetype Low-Poly Geometry Pairs (ALL 52 ENEMIES COVERED!) ----

  public normalizeEnemyArchetype(enemyId: string): string {
    const cached = this.enemyArchetypeNameCache.get(enemyId);
    if (cached !== undefined) return cached;
    const resolved = this.resolveEnemyArchetype(enemyId);
    this.enemyArchetypeNameCache.set(enemyId, resolved);
    return resolved;
  }

  private resolveEnemyArchetype(enemyId: string): string {
    const id = enemyId.toLowerCase();
    if (id === 'finalboss' || id === 'final_boss' || id === 'b_finalboss') return 'FinalBoss';
    if (id === 'ghostking' || id === 'ghostkingdata' || id.includes('bigbob') || id.includes('big_bob')) return 'GhostKing';
    if (id.includes('ghostham')) return 'Ghostham';
    if (id.includes('calciumdad') || id.includes('skeletonking')) return 'CalciumDad';
    if (id.includes('pharaoh3') || id.includes('juge')) return 'Pharaoh3';
    if (id.includes('pharaoh2') || id.includes('anubruh')) return 'Pharaoh2';
    if (id.includes('pharaoh') || id.includes('anubis')) return 'Pharaoh1';
    if (id === 'ent3' || id === 'entstage3' || id.includes('vader')) return 'EntStage3';
    if (id === 'ent2' || id === 'entstage2' || id.includes('chadbark')) return 'EntStage2';
    if (id === 'ent1' || id === 'entstage1' || id.includes('ent') || id.includes('bark')) return 'EntStage1';
    if (id.includes('golemsand') || id.includes('sandgolem') || id.includes('desert_golem')) return 'MinibossGolemSand';
    if (id.includes('golem')) return 'MinibossGolem';
    if (id.includes('minibossscorpion') || id.includes('scorpionussy')) return 'MinibossScorpion';
    if (id.includes('scorpion')) return 'Scorpion';
    if (id.includes('minibosspig') || id.includes('pig') || id.includes('boar') || id.includes('chunkham')) return 'MinibossPig';
    if (id.includes('mummytank') || id.includes('mummyancient')) return 'MummyTank';
    if (id.includes('mummy')) return 'Mummy';
    if (id.includes('cactus') || id === 'bush') return 'CactusShooter';
    if (id.includes('tumblebone')) return 'Tumblebone';
    if (id.includes('wisp')) return 'Wisp';
    if (id.includes('boomer') || id.includes('spider')) return 'BoomerSpider';
    if (id.includes('bee')) return 'Bee';
    if (id.includes('frog')) return 'Frog';
    if (id.includes('zombie')) return 'Zombie';
    if (id.includes('ghoul')) return 'Ghoul';
    if (id === 'head') return 'Head';
    if (id.includes('goblintank')) return 'GoblinTank';
    if (id.includes('goblinstrong') || id.includes('strong') || id.includes('brute') || id.includes('orc') || id === 'bandit') return 'GoblinStrong';
    if (id.includes('goblin')) return 'Goblin';
    if (id.includes('goldenskeleton') || id.includes('skeletongold')) return 'GoldenSkeleton';
    if (id.includes('xpskeleton') || id.includes('skeletonxp')) return 'XpSkeleton';
    if (id.includes('armoredskeleton') || id.includes('skeletonarmored')) return 'ArmoredSkeleton';
    if (id.includes('skeletondusty')) return 'SkeletonDusty';
    if (id.includes('skeleton') || id.includes('bone')) return 'Skeleton';
    if (id.includes('slime') || id.includes('blob')) return 'Slime';
    if (id === 'ghostinvincible' || id.includes('steve') || id.includes('invincible')) return 'GhostInvincible';
    if (id.includes('ghostgrave')) return 'GhostGrave';
    if (id.includes('greaterghost') || id.includes('ghostgreater')) return 'GreaterGhost';
    if (id === 'ghostred' || id.includes('redghost')) return 'GhostRed';
    if (id === 'ghostpurple' || id.includes('purple') || id.includes('wraith')) return 'GhostPurple';
    if (id.includes('ghost') || id.includes('specter')) return 'Ghost';
    return 'Goblin';
  }

  public getEnemyGeometryPair(archetypeKey: string): LowPolyGeometryPair {
    const key = this.normalizeEnemyArchetype(archetypeKey);
    const cached = this.enemyCache.get(key);
    if (cached) return cached;

    let pair: LowPolyGeometryPair;
    switch (key) {
      case 'Goblin':
        // Hunched big-headed sage goblin: huge ears, tattered loincloth, crude dagger (Sprint 3A sculpt)
        pair = makePair(goblinParts(), 'character_palette', 0.04);
        break;

      case 'GoblinStrong':
      case 'GoblinTank':
        // Barrel-chested brute: iron pauldrons, horned helm, tusks, cleaver (+ round shield for Tank)
        pair = makePair(goblinBruteParts(key === 'GoblinTank'), 'metal_armor', 0.05, { gloss: 0.3 });
        break;

      case 'Skeleton':
      case 'GoldenSkeleton':
      case 'XpSkeleton':
      case 'ArmoredSkeleton':
      case 'SkeletonDusty': {
        const boneCol =
          key === 'GoldenSkeleton' ? 0xe8b84a : key === 'XpSkeleton' ? 0x9fe8f0 : key === 'SkeletonDusty' ? 0xcdb48a : 0xe9e1cc;
        const boneDk =
          key === 'GoldenSkeleton' ? 0xb8862a : key === 'XpSkeleton' ? 0x5fb8c8 : key === 'SkeletonDusty' ? 0x9c8460 : 0xbfb49a;
        const sashCol =
          key === 'GoldenSkeleton' ? 0x8a3b12 : key === 'XpSkeleton' ? 0x1e4fb8 : key === 'SkeletonDusty' ? 0x8a5a33 : 0x5c377d;
        const eyeCol = key === 'XpSkeleton' ? 0x7af5ff : key === 'GoldenSkeleton' ? 0xfff0a0 : 0xffa23a;
        pair = makePair(
          skeletonParts({ bone: boneCol, boneDk, sash: sashCol, eye: eyeCol, armored: key === 'ArmoredSkeleton' }),
          'bone_ivory',
          0.045,
          {
            emissiveHex: key === 'GoldenSkeleton' ? 0xb45309 : key === 'XpSkeleton' ? 0x0ea5e9 : 0x000000,
            emissiveIntensity: key === 'GoldenSkeleton' || key === 'XpSkeleton' ? 0.22 : 0,
            gloss: key === 'ArmoredSkeleton' ? 0.3 : undefined,
          },
        );
        break;
      }

      case 'Slime':
        // Glossy gumdrop with big eyes, blush, drips and a swallowed crown
        pair = makePair(slimeParts(), 'slime_gel', 0.045, { gloss: 0.72 });
        break;

      case 'Ghoul':
      case 'Zombie':
        // Zombie: torn shirt, reaching arm, lolling head. Ghoul: crouched, gaunt, long claws, bat ears.
        pair = makePair(undeadParts(key === 'Zombie'), 'character_palette', 0.045);
        break;

      case 'BoomerSpider':
        // Bomb-spider with glowing striped abdomen + lit fuse and jointed legs
        pair = makePair(boomerSpiderParts(), 'character_palette', 0.045, { emissiveHex: 0xcc2818, emissiveIntensity: 0.14 });
        break;

      case 'Bee':
        pair = makePair(beeParts(), 'character_palette', 0.042);
        break;

      case 'Frog':
        pair = makePair(frogParts(), 'character_palette', 0.045);
        break;

      case 'Mummy':
      case 'MummyTank': {
        // Hunched layered-bandage mummy, one glowing eye (Tank: bulkier, gold death mask + usekh collar)
        const isTank = key === 'MummyTank';
        pair = makePair(mummyParts(isTank), 'mummy_wraps', isTank ? 0.05 : 0.04);
        break;
      }

      case 'Scorpion':
      case 'MinibossScorpion': {
        // Low wide segmented scorpion with arched tail + venom stinger, open pincers, 8 jointed legs
        const isMb = key === 'MinibossScorpion';
        pair = makePair(scorpionParts(isMb), 'character_palette', isMb ? 0.055 : 0.045, {
          emissiveHex: isMb ? 0x2b6e16 : 0x164a0a,
          emissiveIntensity: 0.1,
          gloss: 0.45,
        });
        break;
      }

      case 'CactusShooter':
        // Ribbed saguaro creature with an angry face, raised arms and a blossom cannon
        pair = makePair(cactusParts(), 'desert_cactus', 0.045);
        break;

      case 'Wisp':
        pair = makePair(wispParts(), 'character_palette', 0.04, { emissiveHex: 0xff8b1f, emissiveIntensity: 0.6 });
        break;

      case 'Tumblebone':
        pair = makePair(tumbleboneParts(), 'bone_ivory', 0.045);
        break;

      case 'Head':
        // Floating cracked skull with toothy jaw, purple glow sockets and ghost-flame trail
        pair = makePair(floatingSkullParts(), 'bone_ivory', 0.045, { emissiveHex: 0x6b21a8, emissiveIntensity: 0.16 });
        break;

      case 'MinibossGolem':
      case 'MinibossGolemSand': {
        // Moss/lichen-covered boulder titan: massive asymmetric shoulders & fists, sunken head,
        // glowing rune cracks + back crystals (Sprint 3A sculpt; replaces the flat craggy slabs)
        const isSand = key === 'MinibossGolemSand';
        pair = makePair(golemParts(isSand), isSand ? 'desert_sandstone' : 'stone_golem', 0.055, {
          emissiveHex: isSand ? 0xb55a14 : 0x1aa8cc,
          emissiveIntensity: 0.06,
          gloss: 0.2,
        });
        break;
      }

      case 'MinibossPig':
      case 'Ghostham': {
        // Tusked armored war-boar (Ghostham = spectral palette swap)
        const isGhost = key === 'Ghostham';
        pair = makePair(warBoarParts(isGhost), isGhost ? 'spectral_ectoplasm' : 'character_palette', 0.055, {
          emissiveHex: isGhost ? 0x5c2d91 : 0x000000,
          emissiveIntensity: isGhost ? 0.28 : 0,
          gloss: isGhost ? undefined : 0.25,
        });
        break;
      }

      case 'CalciumDad':
        // Giant crowned Skeleton King: readable ribcage, royal cloak, soul-fire heart, bone greatsword
        pair = makePair(calciumDadParts(), 'bone_ivory', 0.055, { emissiveHex: 0x3b186e, emissiveIntensity: 0.16 });
        break;

      case 'Ghost':
      case 'GreaterGhost':
      case 'GhostPurple':
      case 'GhostRed':
      case 'GhostGrave':
      case 'GhostInvincible': {
        // Teardrop sheet ghosts: fading two-tone body, tattered hem, hollow eyes + "O" mouth, droopy arms
        const isSteve = key === 'GhostInvincible';
        const isGreater = key === 'GreaterGhost';
        const glowHex =
          isSteve ? 0x6b0f32 : isGreater ? 0x2a1640 : key === 'GhostRed' ? 0x8a2a36 : key === 'GhostPurple' ? 0x5a3a9a : key === 'GhostGrave' ? 0x2a8a6a : 0x5a9ab8;
        pair = makePair(ghostParts(key as GhostKind), 'spectral_ectoplasm', isSteve ? 0.055 : 0.045, {
          emissiveHex: glowHex,
          emissiveIntensity: isSteve ? 0.4 : 0.22,
        });
        break;
      }

      default:
        pair = this.getEnemyGeometryPair('Goblin');
        break;
    }

    this.enemyCache.set(key, pair);
    return pair;
  }

  // ---- Stylized Biome Props (ALL 4 BIOMES!) ----

  public getPropGeometryPair(kind: PropKind): LowPolyGeometryPair {
    const cached = this.propCache.get(kind);
    if (cached) return cached;

    let pair: LowPolyGeometryPair;
    switch (kind) {
      case 'pine':
        // Valheim / PS1 Tall Woodland Pine: sturdy dark trunk & layered earthy dappled pixel-pine boughs!
        // Sprint 3A: 5 tiers of jagged drooping bough skirts with cool undersides (LeadPropMeshes)
        pair = makePair(buildPineTreeParts(), 'foliage_pine', 0.05);
        break;

      case 'oak':
        // SIGNATURE VALHEIM / PS1 CROOKED WOODLAND TREE: tall lean dark bark trunk, forked limbs & bold dappled pixel-leaf puff clusters!
        // Sprint 3A: domed crown of 8 faceted overlapping leaf lobes with limbs reaching in (LeadPropMeshes)
        pair = makePair(buildOakTreeParts(), 'foliage_oak', 0.054);
        break;

      case 'castle_tower':
        // ICONIC MOSSY RUINED STONE-BRICK CASTLE TOWER DRAPED IN GREEN PIXEL IVY!
        pair = makePair([
          // Wide weathered cylindrical stone base & tall tower body
          cyl(4.15, 4.45, 2.2, 12, 0xc8cfd4, [0, 1.1, 0]),
          cyl(3.85, 4.10, 9.6, 12, 0xd8dfe3, [0, 6.8, 0]),
          // Upper flared parapet gallery collar
          cyl(4.35, 3.95, 1.35, 12, 0xcfd6db, [0, 12.1, 0]),
          // Broken notched medieval crenelated merlon battlements around the crown!
          box(1.55, 1.55, 1.15, 0xd6dde0, [0.0, 13.45, 3.72]),
          box(1.55, 1.45, 1.15, 0xcdd4d9, [3.22, 13.40, 1.86], [0, Math.PI / 3, 0]),
          box(1.55, 1.60, 1.15, 0xd6dde0, [3.22, 13.48, -1.86], [0, (2 * Math.PI) / 3, 0]),
          box(1.45, 1.15, 1.15, 0xc5ccd1, [0.0, 13.25, -3.72]),
          box(1.55, 1.55, 1.15, 0xd6dde0, [-3.22, 13.45, -1.86], [0, Math.PI / 3, 0]),
          box(1.55, 1.40, 1.15, 0xc8cfd4, [-3.22, 13.38, 1.86], [0, (2 * Math.PI) / 3, 0]),
          // Recessed dark medieval arrow-slit windows
          box(0.46, 1.65, 0.35, 0x161a21, [0, 8.2, 3.88]),
          box(0.46, 1.65, 0.35, 0x161a21, [3.88, 7.6, 0], [0, Math.PI * 0.5, 0]),
          box(0.46, 1.65, 0.35, 0x161a21, [-3.88, 8.6, 0], [0, Math.PI * 0.5, 0]),
          // Crumbled mossy base stones
          box(1.85, 1.25, 1.45, 0xb8c0c7, [3.65, 0.62, 2.35], [0.08, 0.5, -0.06]),
          box(1.55, 0.95, 1.35, 0xadb6bd, [-3.85, 0.48, 2.15], [-0.06, -0.4, 0.08]),
        ], 'shrine_rune', 0.088, { uvScale: [4.2, 2.6] });
        break;

      case 'waylight':
        pair = makePair([
          cyl(0.32, 0.55, 1.36, 6, 0x687c72, [0, 0.68, 0]),
          cyl(0.51, 0.36, 0.24, 6, 0x513931, [0, 1.4, 0]),
          octa(0.34, 0x63ffca, [0, 1.96, 0], undefined, [1, 1.55, 1]),
          cone(0.53, 0.48, 6, 0x316753, [0, 2.6, 0]),
          cone(0.12, 0.48, 4, 0xffc947, [0, 2.94, 0]),
          ...[-1, 1].map(s => cyl(0.06, 0.08, 1, 4, 0xb68a42, [s * 0.37, 1.98, 0])),
          ...[-1, 1].map(s => octa(0.16, 0x63ffca, [0, 0.92, s * 0.39], undefined, [1, 2, 0.6])),
        ], 'shrine_rune', 0.044);
        this.boostGlowColors(pair.geometry, [[0x63ffca, 6]]);
        break;
      case 'woodland_arch':
      case 'citadel_arch': {
        // Two halves of a fractured pointed arch with a deep reveal and alternating flutes.
        const grove = kind === 'woodland_arch';
        const stone = grove ? 0x99a29b : 0x514968;
        const trim = grove ? 0x647975 : 0xc48a45;
        const parts: ColoredPartSpec[] = [];
        for (const side of [-1, 1]) {
          const x = side * 3.25;
          const shaft = lathePart([[1.25, -0.3], [1.18, 0.65], [0.92, 1.1], [0.76, 5.1], [1.04, 5.52]], 16, stone, [x, 0, 0]);
          const pos = shaft.geo.getAttribute('position');
          // Pinch the two shaft vertices in odd radial slices. Both seam copies stay full width.
          for (let slice = 1; slice < 16; slice += 2) {
            for (let j = slice * 5 + 2; j <= slice * 5 + 3; j++) {
              pos.setXYZ(j, pos.getX(j) * 0.78, pos.getY(j), pos.getZ(j) * 0.78);
            }
          }
          parts.push(shaft,
            cyl(1.12, 1.21, 0.24, 8, trim, [x, 1.04, 0]),
            cyl(1.22, 1.03, 0.38, 8, trim, [x, 5.45, 0]),
            extrudePolyPart([[2.35,5.62],[4.38,5.62],[4.14,6.32],[3.66,6.15],[3.12,7.48],
              [2.4,7.93],[2.64,7.2],[2.16,7.31],[1.88,6.68]], 1.63, 0.07, stone, [0,0,0], [0,side < 0 ? Math.PI : 0,0]),
            extrudePolyPart([[1.82,6.76],[2.05,7.4],[2.46,7.33],[2.27,8.02],[0.23,9.66],
              [0.46,8.92],[0.04,8.72],[0.12,8.09]], 1.52, 0.065, stone, [0,0,0], [0,side < 0 ? Math.PI : 0,0]),
            octa(0.51, trim, [x, 6.08, 0.88], undefined, [0.74, 1.32, 0.4]),
          );
          if (grove) {
            parts.push(ico(0.92, 0x89bc46, [x, 6.62, 0.28], undefined, [1.4,0.56,1]),
              cone(0.36, 2.4, 5, 0x477338, [x + 0.35, 5.34, 0.98], [Math.PI,0,0.1]));
          } else {
            parts.push(cone(0.64, side < 0 ? 4.3 : 2.75, 5, stone, [x * 1.14, 7.26, 0]),
              cyl(0.82, 0.31, 0.74, 7, trim, [x, 3.26, 1.28]),
              octa(0.62, 0xff7123, [x, 4.19, 1.28], [0,0,0.18], [1,2.1,1]),
              octa(0.37, 0xffde61, [x, 4.1, 1.65], [0,0,-0.26], [1,2.6,1]));
          }
        }
        parts.push(octa(0.88, trim, [0, 8.92, 0], undefined, [0.65,1.48,1.32]));
        pair = makePair(parts, grove ? 'terrain_cliff' : 'citadel_obsidian', 0.076);
        if (!grove) this.boostGlowColors(pair.geometry, [[0xff7123, 7], [0xffde61, 6]]);
        break;
      }

      case 'castle_wall':
        // Ruined ivy-draped medieval stone fortress curtain wall segment with broken battlements!
        pair = makePair([
          box(11.5, 5.2, 2.35, 0xd4dbe0, [0, 2.6, 0]),
          box(11.8, 0.85, 2.75, 0xc5cdd4, [0, 5.45, 0]),
          // Broken crenelated merlons along top
          box(1.65, 1.45, 1.05, 0xd8dfe3, [-4.4, 6.55, 0.72]),
          box(1.65, 1.35, 1.05, 0xcfd6db, [-1.5, 6.50, 0.72]),
          box(1.45, 0.85, 1.05, 0xc2cad1, [1.5, 6.25, 0.72]),
          box(1.65, 1.50, 1.05, 0xd8dfe3, [4.4, 6.58, 0.72]),
          // Flanking broken rubble buttress piers
          box(2.55, 6.4, 2.85, 0xcad1d6, [-5.6, 3.2, 0]),
          box(2.45, 5.6, 2.75, 0xc4cbd1, [5.6, 2.8, 0]),
        ], 'shrine_rune', 0.084, { uvScale: [3.2, 1.5] });
        break;

      case 'fallen_log':
        // Thick mossy fallen forest tree log with tan sawed heartwood end-caps!
        pair = makePair([
          cyl(0.46, 0.54, 3.4, 8, 0x8c5e34, [0, 0.44, 0], [0, 0, Math.PI * 0.5]),
          cyl(0.41, 0.41, 0.08, 8, 0xe0c08d, [-1.72, 0.44, 0], [0, 0, Math.PI * 0.5]),
          cyl(0.48, 0.48, 0.08, 8, 0xe0c08d, [1.72, 0.44, 0], [0, 0, Math.PI * 0.5]),
          cone(0.16, 0.65, 5, 0x6b4524, [0.45, 0.76, 0.25], [0.45, 0.2, -0.35]),
        ], 'bark_grain', 0.044);
        break;

      case 'sandstone_arch':
        // MONUMENTAL CURVED DESERT SANDSTONE ROCK ARCH spanning dramatically over dunes!
        pair = makePair([
          { geo: createCraggySpireGeometry(2.7, 8.2, 12, 0.34), color: 0xb86a40, pos: [-10.4,-0.45,0.4] },
          { geo: createCraggySpireGeometry(2.35, 6.2, 7, 0.24), color: 0xc77946, pos: [9.8,-0.2,0.8] },
          { geo: createSandstoneArchGeometry(17.5, 11.8, 2.55, 13), color: 0xe8c48e, pos: [0, 0.0, 0] },
          { geo: createCraggySpireGeometry(3.4, 4.6, 29, 0.62), color: 0xd9ae75, pos: [-8.4, -0.6, 0.3] },
          { geo: createCraggySpireGeometry(3.2, 4.2, 41, 0.64), color: 0xd9ae75, pos: [8.4, -0.6, -0.2] },
        ], 'desert_sandstone', 0.095);
        break;

      case 'desert_ruin':
        // A shattered sun temple. The short column ends in a chipped stone spur.
        pair = makePair([
          ...[-1,1].flatMap(s => {
            const y = s < 0 ? 5.6 : 2.78;
            return [
              lathePart([[1.26,-0.52],[1.12,0.65],[0.87,0.92],[0.69,y],[1.02,y+0.36],[0.01,y+0.36]], 9, 0xe5ad68, [s*2.45,0,0]),
              cyl(0.87,0.87,0.24,9,0x337e89,[s*2.45,y-0.25,0]),
              cyl(1.12,1.16,0.17,9,0xa65c34,[s*2.45,0.64,0]),
            ];
          }),
          extrudePolyPart([[-3.7,5.96],[0.26,5.96],[0.53,6.35],[0.1,6.28],[0.8,7.1],[-3.92,7.1]],1.98,0.1,0xe5b579),
          { geo: createCraggySpireGeometry(0.86, 1.12, 5, 0.46), color: 0xc4874a, pos: [2.45,3,0] },
          cyl(0.82,0.94,3.4,8,0xce8d48,[0.32,0.48,1.17],[0,0.18,1.38]),
        ], 'desert_sandstone', 0.072);
        break;

      case 'boulder':
        // Clean faceted weathered grey low-poly boulder cluster!
        pair = makePair([
          ico(1.34, 0x85b546, [-0.28, 1.48, 0.1], [0.16, 0.4, -0.16], [1.17,0.4,1.1]),
          ico(0.77, 0x557d35, [1.04, 0.94, 0.72], [0,0,0.1], [1,0.46,0.92]),
          dodec(1.55, 0x9aa3ab, [0, 0.72, 0], [0.12, 0.4, -0.08], [1.28, 0.78, 1.15]),
          dodec(0.98, 0x828c94, [1.15, 0.46, 0.58], [-0.1, 1.1, 0.14], [1.12, 0.72, 1.05]),
        ], 'terrain_cliff', 0.056);
        break;

      case 'desert_boulder':
        // Wind-carved stepped terracotta canyon spire outcrop!
        pair = makePair([
          { geo: createCraggySpireGeometry(1.55, 2.35, 17, 0.58), color: 0xc9803c, pos: [0, 0.0, 0] },
          { geo: createCraggySpireGeometry(1.08, 1.45, 31, 0.64), color: 0xa8622c, pos: [1.02, 0.0, 0.46], rot: [0, 0.8, 0.08] },
          { geo: createCraggySpireGeometry(1.25, 0.52, 47, 0.86), color: 0xebb76a, pos: [-0.06, 2.15, -0.05] },
        ], 'desert_sandstone', 0.068);
        break;

      case 'sandstone_obelisk':
        // Sculpted Egyptian sandstone obelisk with stepped temple base, inlaid lapis band & gilded solar pyramidion!
        pair = makePair([
          box(2.35, 0.48, 2.35, 0x99582a, [0, 0.24, 0]),
          box(1.85, 0.46, 1.85, 0xbd7338, [0, 0.72, 0]),
          cyl(0.56, 0.94, 5.4, 4, 0xe3a558, [0, 3.65, 0], [0, Math.PI * 0.25, 0]),
          box(1.24, 0.22, 1.24, 0x2688d9, [0, 4.95, 0]),
          box(1.30, 0.12, 1.30, 0xffd23f, [0, 5.14, 0]),
          cone(0.59, 1.28, 4, 0xffd23f, [0, 6.95, 0], [0, Math.PI * 0.25, 0]),
          ...[1.9,2.75,3.55].map(y => octa(0.23, 0x214867, [0,y,0.64-y*0.043], undefined, [1,1.42,0.38])),
          ico(0.95, 0xb96b3c, [-0.68,0.46,0.38], undefined,[1,1.45,1]),
          octa(0.32, 0x5cf7ff, [0, 7.95, 0]),
        ], 'desert_sandstone', 0.074, { emissiveHex: 0x1ca8d9, emissiveIntensity: 0.28, gloss: 0.45 });
        break;

      case 'ruin_pillar':
        // Classical fluted temple column with fractured capital, gold band & cascading emerald moss!
        pair = makePair([
          box(1.65, 0.36, 1.65, 0x5c6b7c, [0, 0.18, 0]),
          lathePart(
            [
              [0.72, 0.36],
              [0.64, 0.62],
              [0.54, 0.78],
              [0.48, 3.45],
              [0.64, 3.68],
              [0.76, 3.88],
            ],
            10,
            0x8c9cad,
          ),
          box(1.48, 0.28, 1.48, 0x6f7f91, [0, 4.02, 0], [0.06, 0.18, 0.05]),
          cyl(0.55, 0.55, 0.14, 10, 0xd4a437, [0, 3.46, 0]),
          { geo: createSculptedCanopyCluster(0.74, 0.42, 5), color: 0x58bd42, pos: [0.35, 4.28, 0.18] },
        ], 'shrine_rune', 0.068);
        break;

      case 'cactus':
        pair = makePair([
          lathePart([[0.48, 0.0], [0.45, 2.2], [0.40, 3.8], [0.22, 4.12]], 8, 0x5c8744),
          cyl(0.24, 0.28, 1.15, 7, 0x4b7537, [-0.62, 2.15, 0], [0, 0, 1.25]),
          lathePart([[0.25, 0], [0.24, 1.28], [0.12, 1.48]], 7, 0x5c8744, [-1.1, 2.35, 0]),
          cyl(0.24, 0.28, 1.05, 7, 0x4b7537, [0.58, 1.72, 0], [0, 0, -1.25]),
          lathePart([[0.24, 0], [0.22, 1.15], [0.10, 1.35]], 7, 0x5c8744, [1.02, 1.88, 0]),
          octa(0.27, 0xff5471, [0, 4.28, 0]),
          octa(0.16, 0xffcf42, [-1.1,3.9,0]),
          ...[-1,1].map(s => cone(0.13,0.42,5,0xe43c76,[s*0.19,4.28,0],[0,0,-s*0.72])),
          ...[-1,1].map(s => cyl(0.06,0.08,3.45,4,0x97bd52,[s*0.26,1.9,0.33])),
        ], 'desert_cactus', 0.058);
        break;

      case 'tombstone':
        // Sculpted gothic pointed-arch gravestone with bevelled plinth & carved chthonic cross!
        pair = makePair([
          box(1.52, 0.34, 0.92, 0x353c4f, [0, 0.17, 0]),
          extrudePolyPart(
            [
              [-0.58, 0.0],
              [0.58, 0.0],
              [0.54, 1.65],
              [0.32, 2.12],
              [0.0, 2.36],
              [-0.32, 2.12],
              [-0.54, 1.65],
            ],
            0.34,
            0.04,
            0x66708a,
            [0, 0.32, 0],
            [0, 0, 0.04],
          ),
          box(0.14, 0.78, 0.09, 0x3b4257, [0, 1.56, 0.22], [0, 0, 0.04]),
          box(0.50, 0.14, 0.09, 0x3b4257, [0, 1.74, 0.22], [0, 0, 0.04]),
          octa(0.14, 0xa855f7, [0, 1.74, 0.28]),
        ], 'graveyard_cobble', 0.062, { emissiveHex: 0x6b21a8, emissiveIntensity: 0.18 });
        break;

      case 'dead_tree':
        // Twisted gothic haunted silhouette tree with clawed roots & eerie glowing violet ember wisps!
        pair = makePair([
          lathePart([[0.82, 0.0], [0.46, 0.9], [0.34, 2.6], [0.22, 3.9]], 7, 0x302638, [0, 0, 0], [0.06, 0, 0.08]),
          cyl(0.16, 0.26, 2.4, 6, 0x261e2e, [0.34, 3.85, 0.12], [-0.14, 0, -0.28]),
          cyl(0.11, 0.22, 2.2, 6, 0x211a29, [-0.95, 3.45, 0.28], [0.22, 0, 0.82]),
          cyl(0.10, 0.20, 2.1, 6, 0x211a29, [1.12, 4.25, -0.25], [-0.26, 0, -0.76]),
          cone(0.13, 1.25, 4, 0x1c1524, [-1.88, 4.28, 0.45], [0.26, 0, 0.58]),
          cone(0.12, 1.25, 4, 0x1c1524, [1.96, 5.02, -0.48], [-0.24, 0, -0.52]),
          cone(0.10, 1.05, 4, 0x1c1524, [0.45, 5.15, 0.42], [0.45, 0, -0.15]),
        ], 'bark_grain', 0.068);
        break;

      case 'iron_fence':
        pair = makePair([
          box(0.92, 2.85, 0.92, 0x454d63, [0, 1.42, 0]),
          box(1.12, 0.34, 1.12, 0x5c6680, [0, 2.94, 0]),
          octa(0.36, 0xa855f7, [0, 3.42, 0]),
          box(2.7, 0.14, 0.14, 0x1f2433, [1.7, 2.12, 0]),
          box(2.7, 0.14, 0.14, 0x1f2433, [1.7, 0.65, 0]),
          cyl(0.06, 0.06, 2.2, 6, 0x1f2433, [0.95, 1.4, 0]),
          cyl(0.06, 0.06, 2.2, 6, 0x1f2433, [1.65, 1.4, 0]),
          cyl(0.06, 0.06, 2.2, 6, 0x1f2433, [2.35, 1.4, 0]),
          cone(0.12, 0.36, 4, 0x55627d, [0.95, 2.62, 0]),
          cone(0.12, 0.36, 4, 0x55627d, [1.65, 2.62, 0]),
          cone(0.12, 0.36, 4, 0x55627d, [2.35, 2.62, 0]),
        ], 'graveyard_iron', 0.062, { emissiveHex: 0x6b21a8, emissiveIntensity: 0.15 });
        break;

      case 'crypt_arch':
        // Sculpted Haunted Gothic Pointed-Arch Crypt Gatehouse!
        pair = makePair([
          box(1.38, 5.4, 1.38, 0x3b4257, [-2.45, 2.7, 0]),
          box(1.38, 5.4, 1.38, 0x3b4257, [2.45, 2.7, 0]),
          extrudePolyPart(
            [
              [-3.35, 0.0],
              [3.35, 0.0],
              [3.15, 1.15],
              [0.0, 2.65],
              [-3.15, 1.15],
            ],
            1.35,
            0.08,
            0x4f5873,
            [0, 5.25, 0],
          ),
          octa(0.62, 0xc05eff, [0, 6.55, 0.78]),
          octa(0.42, 0x70f5ff, [-2.45, 5.85, 0.74]),
          octa(0.42, 0x70f5ff, [2.45, 5.85, 0.74]),
        ], 'graveyard_cobble', 0.082, { emissiveHex: 0x7e22ce, emissiveIntensity: 0.42 });
        break;

      case 'citadel_pillar':
        // Towering Dark Volcanic Basalt & Bronze Fluted Arena Monolith with ember brazier crown!
        pair = makePair([
          lathePart(
            [
              [1.92, 0.0],
              [1.65, 0.72],
              [1.38, 1.05],
              [1.12, 1.35],
              [0.86, 8.2],
              [1.24, 8.65],
              [1.48, 9.15],
              [1.15, 9.35],
            ],
            8,
            0x36282a,
          ),
          cyl(1.42, 1.48, 0.28, 8, 0xd49c3b, [0, 1.05, 0]),
          cyl(1.38, 1.24, 0.34, 8, 0xd49c3b, [0, 8.85, 0]),
          ...[-1,1].map(s => cone(0.54, 5.42, 5, 0x594968, [s*1.14, 8.76, 0], [0,0,-s*0.14])),
          ...[-1,1].map(s => octa(0.38, 0xff7123, [0,6.42,s*0.96], undefined, [1,3.5,0.5])),
          // Sculpted flaming brazier chalice top!
          lathePart([[0.45, 9.35], [0.95, 9.95], [0.65, 10.65], [0.05, 11.45]], 6, 0xff5a1f),
          octa(0.55, 0xffe066, [0, 10.25, 0], undefined, [0.9, 1.4, 0.9]),
        ], 'citadel_obsidian', 0.074, { emissiveHex: 0x8f2414, emissiveIntensity: 0.10, gloss: 0.42, uvScale: [1.8, 3.0] });
        break;
    }

    if (kind === 'citadel_pillar') this.boostGlowColors(pair.geometry, [[0xff7123, 7], [0xff5a1f, 8], [0xffe066, 6]]);
    this.propCache.set(kind, pair);
    return pair;
  }

  // ---- ALL 12 Interactables + World Structures + Darkness Lamps ----

  /**
   * Multiplies merged vertex colors that exactly match a glow key hex by an HDR factor so runes,
   * crystals & lantern panes read as emissive under the toon lighting (one material, zero extra meshes).
   */
  private boostGlowColors(geo: THREE.BufferGeometry, keys: ReadonlyArray<readonly [number, number]>): void {
    const col = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (!col) return;
    const c = new THREE.Color();
    const kr: number[] = [];
    const kg: number[] = [];
    const kb: number[] = [];
    for (let k = 0; k < keys.length; k++) {
      c.setHex(keys[k]![0]);
      kr.push(c.r);
      kg.push(c.g);
      kb.push(c.b);
    }
    for (let i = 0; i < col.count; i++) {
      const r = col.getX(i);
      const g = col.getY(i);
      const b = col.getZ(i);
      for (let k = 0; k < keys.length; k++) {
        if (Math.abs(r - kr[k]!) < 1e-5 && Math.abs(g - kg[k]!) < 1e-5 && Math.abs(b - kb[k]!) < 1e-5) {
          const m = keys[k]![1];
          col.setXYZ(i, r * m, g * m, b * m);
          break;
        }
      }
    }
    col.needsUpdate = true;
  }

  public getInteractableGeometryPair(
    kind: InteractableKind | 'BossPortal' | 'BossPylon' | 'CryptAltar' | 'DarknessLamp',
    variant: InteractableVariant = 'normal',
    used = false,
  ): LowPolyGeometryPair {
    const cacheKey = `${kind}:${variant}:${used ? '1' : '0'}`;
    const cached = this.interactableCache.get(cacheKey);
    if (cached) return cached;

    let pair: LowPolyGeometryPair;
    const effectiveKind = kind === 'BossSpawner' && variant === 'crypt_altar' ? 'CryptAltar' : kind;

    // HDR glow keys (unique hexes boosted after merge -> self-lit runes / crystals / panes)
    const G_CYAN = 0x4ef6fe;
    const G_GOLD = 0xffe25d;
    const G_RED = 0xff2d4f;
    const G_GREEN = 0x5dff8f;
    const G_VIOLET = 0xc964fe;
    const G_EMBER = 0xffb02e;
    const G_SOFT = 0x6cf2ff;
    const glowKeys: ReadonlyArray<readonly [number, number]> = [
      [G_CYAN, 2.8], [G_GOLD, 2.4], [G_RED, 2.8], [G_GREEN, 2.6], [G_VIOLET, 2.8], [G_EMBER, 2.6], [G_SOFT, 1.6],
    ];
    const glowPair = (
      parts: readonly ColoredPartSpec[],
      textureKey: ProceduralTextureId,
      outline: number,
      extra?: { emissiveHex?: number; emissiveIntensity?: number; gloss?: number },
    ): LowPolyGeometryPair => {
      const p = makePair(parts, textureKey, outline, extra);
      this.boostGlowColors(p.geometry, glowKeys);
      return p;
    };

    switch (effectiveKind) {
      case 'ChargeShrine': {
        // Rune-carved stepped stone plinth + tapered pedestal holding a floating faceted crystal.
        const isGold = variant === 'golden';
        const stoneA = isGold ? 0xd6a84e : 0x9aa5b4;
        const stoneB = isGold ? 0xae7f2e : 0x6f7c8e;
        const stoneC = isGold ? 0x7f5c22 : 0x525d6d;
        const glow = used ? 0x58626f : isGold ? G_GOLD : G_CYAN;
        const parts: ColoredPartSpec[] = [
          cyl(1.45, 1.6, 0.3, 8, stoneC, [0, 0.15, 0]),
          cyl(1.12, 1.26, 0.28, 8, stoneB, [0, 0.44, 0]),
          torus(1.3, 0.04, 3, 16, glow, [0, 0.31, 0], [Math.PI * 0.5, 0, 0]),
          cyl(0.62, 0.82, 0.22, 4, stoneB, [0, 0.69, 0], [0, Math.PI * 0.25, 0]),
          cyl(0.5, 0.68, 2.0, 4, stoneA, [0, 1.8, 0], [0, Math.PI * 0.25, 0]),
          cyl(0.84, 0.62, 0.3, 4, stoneB, [0, 2.95, 0], [0, Math.PI * 0.25, 0]),
        ];
        for (let f = 0; f < 4; f++) {
          const a = f * Math.PI * 0.5;
          const sa = Math.sin(a);
          const ca = Math.cos(a);
          const d = 0.44;
          parts.push(
            box(0.07, 1.05, 0.05, glow, [sa * d, 1.75, ca * d], [0, a, 0]),
            box(0.26, 0.06, 0.05, glow, [sa * (d + 0.01), 1.42, ca * (d + 0.01)], [0, a, 0]),
            box(0.2, 0.06, 0.05, glow, [sa * (d - 0.01), 2.06, ca * (d - 0.01)], [0, a, 0]),
            octa(0.08, glow, [sa * (d - 0.02), 2.48, ca * (d - 0.02)], [0, a, 0], [1, 1.3, 0.5]),
          );
          const pa = a + Math.PI * 0.25;
          parts.push(
            cone(0.07, 0.6, 4, stoneA, [Math.sin(pa) * 0.5, 3.36, Math.cos(pa) * 0.5], [Math.cos(pa) * -0.28, 0, Math.sin(pa) * 0.28]),
          );
        }
        parts.push(
          octa(0.5, glow, [0, 3.85, 0], [0, 0.35, 0], [0.72, 1.55, 0.72]),
          octa(0.16, glow, [0.78, 3.95, 0.22], [0, 0.6, 0.25], [0.6, 1.4, 0.6]),
          octa(0.13, glow, [-0.64, 3.5, -0.42], [0, 0.2, -0.3], [0.6, 1.4, 0.6]),
        );
        pair = glowPair(parts, 'shrine_rune', 0.062, {
          emissiveHex: used ? 0x000000 : isGold ? 0x3a2600 : 0x00262e,
          emissiveIntensity: used ? 0 : 0.5,
          gloss: 0.15,
        });
        break;
      }

      case 'Chest': {
        // Iron/brass-bound plank chest with a domed hinged lid (opens back when used).
        type ChestPal = { wood: number; dark: number; metal: number; trim: number; gem: number | null };
        const pal: ChestPal =
          variant === 'evil'
            ? { wood: 0x3d1a33, dark: 0x260d20, metal: 0x1d1724, trim: 0x8a2a3e, gem: G_RED }
            : variant === 'ghost'
              ? { wood: 0x2f6f84, dark: 0x1f4b5c, metal: 0x9fe9f2, trim: 0x70e5f0, gem: G_CYAN }
              : variant === 'free'
                ? { wood: 0x2f7a46, dark: 0x1f5530, metal: 0x3d4452, trim: 0xa6e86a, gem: G_GREEN }
                : variant === 'golden'
                  ? { wood: 0xe2b043, dark: 0xb3842a, metal: 0xfff2cc, trim: 0xfff6dc, gem: G_CYAN }
                  : { wood: 0x8f5832, dark: 0x5f3820, metal: 0x3b4250, trim: 0xd9a640, gem: null };
        const parts: ColoredPartSpec[] = [];
        if (variant === 'monke_cage') {
          // Bamboo monke cage w/ glowing banana
          parts.push(
            box(1.5, 0.16, 1.1, 0x6b4a22, [0, 0.08, 0]),
            box(1.5, 0.14, 1.1, 0x6b4a22, [0, 1.5, 0]),
            dodec(0.18, 0x9c6a3a, [0, 1.65, 0], undefined, [1.6, 0.5, 1.2]),
          );
          for (let b = 0; b < 6; b++) {
            const bx = -0.6 + b * 0.24;
            parts.push(cyl(0.045, 0.045, 1.3, 5, 0xc7a35a, [bx, 0.8, 0.48]), cyl(0.045, 0.045, 1.3, 5, 0xc7a35a, [bx, 0.8, -0.48]));
          }
          parts.push(
            cyl(0.045, 0.045, 1.3, 5, 0xc7a35a, [-0.68, 0.8, 0]),
            cyl(0.045, 0.045, 1.3, 5, 0xc7a35a, [0.68, 0.8, 0]),
            torus(0.2, 0.06, 3, 8, used ? 0x8a7a4a : G_GOLD, [0, 0.55, 0], [0, 0, 0], undefined, Math.PI * 0.8),
          );
          pair = glowPair(parts, 'chest_wood', 0.05, { gloss: 0.2 });
          break;
        }
        parts.push(
          box(1.48, 0.1, 1.0, pal.dark, [0, 0.05, 0]),
          box(1.4, 0.64, 0.92, pal.wood, [0, 0.42, 0]),
          box(1.41, 0.025, 0.93, pal.dark, [0, 0.3, 0]),
          box(1.41, 0.025, 0.93, pal.dark, [0, 0.52, 0]),
          box(1.44, 0.07, 0.96, pal.trim, [0, 0.72, 0]),
          box(0.26, 0.3, 0.06, pal.trim, [0, 0.58, 0.48]),
          box(0.06, 0.1, 0.03, 0x15100c, [0, 0.56, 0.515]),
        );
        for (const sx of [-1, 1]) {
          parts.push(
            box(0.12, 0.66, 0.95, pal.metal, [sx * 0.38, 0.41, 0]),
            box(0.15, 0.7, 0.15, pal.metal, [sx * 0.67, 0.41, 0.43]),
            box(0.15, 0.7, 0.15, pal.metal, [sx * 0.67, 0.41, -0.43]),
          );
        }
        if (used) parts.push(box(1.3, 0.04, 0.82, 0x1a120c, [0, 0.735, 0]));
        // Hinged domed lid (local offsets relative to the back-top hinge, rotated about X when open)
        const hingeY = 0.755;
        const hingeZ = -0.46;
        const ang = used ? -1.95 : 0;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const lid = (geo: THREE.BufferGeometry, color: number, o: V3, rot: V3, scale?: V3): ColoredPartSpec => ({
          geo,
          color,
          pos: [o[0], hingeY + o[1] * ca - o[2] * sa, hingeZ + o[1] * sa + o[2] * ca],
          rot: [rot[0] + ang, rot[1], rot[2]],
          scale,
        });
        const half = (r: number, len: number) => new THREE.CylinderGeometry(r, r, len, 8, 1, false, 0, Math.PI);
        parts.push(
          lid(half(0.46, 1.4), pal.wood, [0, 0, 0.46], [0, 0, Math.PI * 0.5]),
          lid(half(0.485, 0.13), pal.metal, [-0.38, 0, 0.46], [0, 0, Math.PI * 0.5]),
          lid(half(0.485, 0.13), pal.metal, [0.38, 0, 0.46], [0, 0, Math.PI * 0.5]),
          lid(new THREE.BoxGeometry(1.44, 0.06, 0.96), pal.trim, [0, 0.03, 0.46], [0, 0, 0]),
          lid(new THREE.BoxGeometry(0.2, 0.18, 0.06), pal.trim, [0, 0.06, 0.95], [0, 0, 0]),
        );
        if (pal.gem !== null) {
          parts.push(lid(new THREE.OctahedronGeometry(0.11, 0), used ? 0x5a5560 : pal.gem, [0, 0.5, 0.46], [0, 0, 0], [1, 1.2, 1]));
        }
        if (variant === 'evil') {
          parts.push(
            lid(new THREE.ConeGeometry(0.07, 0.3, 4), 0xe6dccb, [-0.5, 0.44, 0.46], [0, 0, 0.4]),
            lid(new THREE.ConeGeometry(0.07, 0.3, 4), 0xe6dccb, [0.5, 0.44, 0.46], [0, 0, -0.4]),
          );
        }
        pair = glowPair(parts, 'chest_wood', 0.052, {
          emissiveHex: used || pal.gem === null ? 0x000000 : pal.trim,
          emissiveIntensity: used ? 0 : 0.05,
          gloss: variant === 'golden' ? 0.6 : 0.35,
        });
        break;
      }

      case 'Pot': {
        if (variant === 'pumpkin') {
          // Ribbed low-poly Jack-O-Lantern: 6 lobes, curly stem + leaf, glowing carved face.
          const parts: ColoredPartSpec[] = [dodec(0.42, 0xd95f1c, [0, 0.46, 0], undefined, [1.0, 0.9, 1.0])];
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * Math.PI * 2;
            parts.push(ico(0.36, k % 2 === 0 ? 0xf27a27 : 0xe86a1e, [Math.sin(a) * 0.3, 0.44, Math.cos(a) * 0.3], [0, a, 0], [0.78, 1.08, 1.0]));
          }
          const face = used ? 0x3a2412 : G_EMBER;
          parts.push(
            cyl(0.06, 0.09, 0.3, 5, 0x4a6e26, [0.02, 0.92, 0], [0.2, 0, 0.18]),
            box(0.26, 0.02, 0.14, 0x3f8a2e, [0.16, 0.86, 0.06], [0.1, 0.5, 0.35]),
            box(0.13, 0.13, 0.06, face, [-0.17, 0.56, 0.645], [0, 0, Math.PI * 0.25]),
            box(0.13, 0.13, 0.06, face, [0.17, 0.56, 0.645], [0, 0, Math.PI * 0.25]),
            box(0.38, 0.09, 0.06, face, [0, 0.33, 0.62], [-0.15, 0, 0]),
            box(0.08, 0.08, 0.06, face, [-0.1, 0.39, 0.63], [-0.15, 0, 0]),
            box(0.08, 0.08, 0.06, face, [0.1, 0.39, 0.63], [-0.15, 0, 0]),
          );
          pair = glowPair(parts, 'character_palette', 0.048, { emissiveHex: 0x2a0e00, emissiveIntensity: used ? 0 : 0.4 });
        } else if (variant === 'tumbleweed') {
          pair = makePair([
            ico(0.64, 0xc29353, [0, 0.64, 0]),
            cone(0.14, 0.46, 4, 0x9e7138, [0.5, 0.72, 0.2], [0, 0, -1.1]),
            cone(0.14, 0.46, 4, 0x9e7138, [-0.5, 0.68, -0.2], [0, 0, 1.1]),
            cone(0.14, 0.46, 4, 0xa87c42, [0.1, 1.15, 0]),
          ], 'bark_grain', 0.048);
        } else {
          // Lathe-turned terracotta amphora w/ painted band, zigzag glaze & dark mouth.
          pair = makePair([
            lathePart([
              [0.0, 0], [0.28, 0], [0.36, 0.07], [0.5, 0.32], [0.56, 0.55], [0.5, 0.78],
              [0.33, 0.96], [0.25, 1.06], [0.3, 1.16], [0.33, 1.22], [0.27, 1.24], [0.2, 1.2],
            ], 9, 0xcf7346),
            cyl(0.565, 0.555, 0.12, 9, 0xf0d29a, [0, 0.52, 0]),
            cyl(0.53, 0.5, 0.05, 9, 0x8a3a22, [0, 0.66, 0]),
            cyl(0.5, 0.53, 0.05, 9, 0x8a3a22, [0, 0.38, 0]),
            cyl(0.21, 0.21, 0.02, 9, 0x2a1610, [0, 1.205, 0]),
            torus(0.13, 0.035, 3, 6, 0xb5603a, [0.36, 0.98, 0], [0, 0, 0.5], undefined, Math.PI),
            torus(0.13, 0.035, 3, 6, 0xb5603a, [-0.36, 0.98, 0], [0, Math.PI, 0.5], undefined, Math.PI),
          ], 'ceramic_pot', 0.046, { gloss: 0.35 });
        }
        break;
      }

      case 'ShrineMoai': {
        // Stylized Moai: tapered monolith head w/ heavy brow, long nose, pursed lips, glowing eye
        // sockets, elongated ears, red scoria pukao topknot & moss tufts on a carved torso.
        const st = 0x7f8b98;
        const stD = 0x5d6774;
        const stL = 0x9aa6b3;
        const eye = used ? 0x323a46 : G_CYAN;
        pair = glowPair([
          box(2.0, 0.4, 1.6, stD, [0, 0.2, 0]),
          dodec(0.22, stD, [0.85, 0.48, 0.55]),
          dodec(0.16, stD, [-0.9, 0.45, -0.4]),
          box(1.5, 0.82, 1.05, st, [0, 0.81, 0]),
          box(0.12, 0.6, 0.1, stD, [-0.52, 0.86, 0.53]),
          box(0.12, 0.6, 0.1, stD, [0.52, 0.86, 0.53]),
          box(0.42, 0.1, 0.1, stD, [-0.26, 0.6, 0.54]),
          box(0.42, 0.1, 0.1, stD, [0.26, 0.6, 0.54]),
          cyl(0.8, 0.66, 2.1, 4, st, [0, 2.27, -0.02], [0, Math.PI * 0.25, 0], [1, 1, 0.82]),
          box(1.2, 0.3, 0.44, stD, [0, 2.78, 0.33]),
          box(0.32, 0.18, 0.1, 0x262b34, [-0.27, 2.52, 0.42]),
          box(0.32, 0.18, 0.1, 0x262b34, [0.27, 2.52, 0.42]),
          box(0.17, 0.08, 0.06, eye, [-0.27, 2.52, 0.47]),
          box(0.17, 0.08, 0.06, eye, [0.27, 2.52, 0.47]),
          box(0.26, 0.85, 0.3, stL, [0, 2.22, 0.5], [0.1, 0, 0]),
          box(0.38, 0.18, 0.32, stL, [0, 1.84, 0.56]),
          box(0.62, 0.12, 0.14, stD, [0, 1.56, 0.45]),
          box(0.5, 0.08, 0.12, stD, [0, 1.44, 0.46]),
          box(0.82, 0.32, 0.5, st, [0, 1.3, 0.25]),
          box(0.12, 0.95, 0.28, stD, [-0.6, 2.22, 0.0]),
          box(0.12, 0.95, 0.28, stD, [0.6, 2.22, 0.0]),
          cyl(0.52, 0.57, 0.42, 8, 0xa5513a, [0, 3.55, -0.04]),
          cyl(0.42, 0.52, 0.1, 8, 0x8a3f2c, [0, 3.8, -0.04]),
          dodec(0.42, 0x5aa844, [0.28, 3.86, 0.08], undefined, [1.1, 0.3, 0.9]),
          dodec(0.3, 0x5aa844, [-0.6, 1.24, 0.3], undefined, [1, 0.35, 1]),
        ], 'terrain_cliff', 0.066, { emissiveHex: used ? 0x000000 : 0x001e24, emissiveIntensity: used ? 0 : 0.4 });
        break;
      }

      case 'ShadyGuy': {
        // Hooded wandering merchant: robe + pointed hood w/ glowing eyes in the void, lantern staff,
        // heavy wares backpack & a patterned rug laid with potions.
        const lantern = used ? 0x4b5563 : variant === 'golden' ? G_GOLD : variant === 'evil' ? G_VIOLET : G_CYAN;
        const eyes = used ? 0x4b5563 : variant === 'evil' ? G_RED : G_GOLD;
        const robe = 0x2e2645;
        const cloak = 0x3b3159;
        pair = glowPair([
          box(1.9, 0.04, 1.25, 0x8a2a3a, [0.15, 0.02, 0.9]),
          box(1.92, 0.045, 0.12, 0xd9a640, [0.15, 0.025, 0.9]),
          box(0.12, 0.045, 1.27, 0xd9a640, [0.15, 0.026, 0.9]),
          cone(0.62, 1.7, 7, robe, [0, 0.85, -0.1]),
          cone(0.5, 0.62, 7, cloak, [0, 1.62, -0.1]),
          cone(0.36, 0.72, 6, 0x2a2240, [0, 2.17, -0.16], [-0.28, 0, 0]),
          dodec(0.26, 0x0b0912, [0, 1.98, 0.06], undefined, [1, 1.05, 0.7]),
          box(0.08, 0.05, 0.04, eyes, [-0.08, 2.0, 0.24]),
          box(0.08, 0.05, 0.04, eyes, [0.08, 2.0, 0.24]),
          cyl(0.1, 0.15, 0.6, 5, cloak, [-0.36, 1.32, 0.18], [0.9, 0, 0.35]),
          cyl(0.1, 0.15, 0.6, 5, cloak, [0.38, 1.4, 0.12], [0.6, 0, -0.4]),
          cyl(0.04, 0.05, 2.35, 5, 0x5c3a1d, [0.56, 1.16, 0.28]),
          box(0.32, 0.05, 0.05, 0x26222e, [0.68, 2.32, 0.28]),
          cone(0.17, 0.13, 6, 0x26222e, [0.8, 2.22, 0.28]),
          cyl(0.13, 0.13, 0.22, 6, lantern, [0.8, 2.04, 0.28]),
          cyl(0.15, 0.15, 0.04, 6, 0x26222e, [0.8, 1.92, 0.28]),
          box(0.72, 0.82, 0.45, 0x7d4c2a, [0, 1.32, -0.62]),
          box(0.74, 0.08, 0.47, 0x4a2c16, [0, 1.5, -0.62]),
          cyl(0.15, 0.15, 0.82, 6, 0xa8452a, [0, 1.86, -0.62], [0, 0, Math.PI * 0.5]),
          dodec(0.14, 0xd97a48, [-0.44, 1.0, -0.56]),
          dodec(0.12, 0xc9d3dd, [0.44, 1.1, -0.58]),
          cyl(0.08, 0.1, 0.24, 6, G_RED, [-0.25, 0.14, 1.0]),
          cyl(0.08, 0.1, 0.24, 6, G_CYAN, [0.05, 0.14, 1.12]),
          cyl(0.08, 0.1, 0.24, 6, G_GREEN, [0.35, 0.14, 0.98]),
          box(0.4, 0.3, 0.3, 0x9c6138, [0.78, 0.17, 0.95]),
          octa(0.12, G_GOLD, [0.78, 0.44, 0.95]),
          box(0.6, 0.5, 0.6, 0x9c6138, [-0.85, 0.25, 0.6]),
          box(0.62, 0.06, 0.62, 0x6a4022, [-0.85, 0.42, 0.6]),
        ], 'chest_wood', 0.054, { gloss: 0.15 });
        break;
      }

      case 'Microwave': {
        // Chunky retro countertop microwave on a slatted crate: glowing window, LCD, keypad & dial.
        const shell = used ? 0x5a544c : 0xe6dcc4;
        const shellD = used ? 0x48433c : 0xc9bea4;
        const parts: ColoredPartSpec[] = [
          box(1.4, 0.66, 1.1, 0x8a5a32, [0, 0.33, 0]),
          box(1.42, 0.08, 1.12, 0x5f3c20, [0, 0.12, 0]),
          box(1.42, 0.08, 1.12, 0x5f3c20, [0, 0.54, 0]),
          box(1.6, 0.95, 1.0, shell, [0, 1.2, 0]),
          box(1.5, 0.08, 0.92, shellD, [0, 1.7, 0]),
          box(1.0, 0.72, 0.06, 0x3a4250, [-0.24, 1.2, 0.51]),
          box(0.82, 0.54, 0.05, used ? 0x1e242e : G_SOFT, [-0.24, 1.2, 0.54]),
          box(0.08, 0.5, 0.03, used ? 0x2a313c : 0xffffff, [-0.48, 1.2, 0.565], [0, 0, 0.45]),
          box(0.06, 0.5, 0.1, 0xc0c8d0, [0.3, 1.2, 0.58]),
          box(0.36, 0.72, 0.06, 0x2a3342, [0.56, 1.2, 0.51]),
          box(0.26, 0.12, 0.04, used ? 0x2a2a2a : G_GREEN, [0.56, 1.46, 0.55]),
          cyl(0.08, 0.08, 0.06, 8, 0xff4d5e, [0.56, 1.0, 0.55], [Math.PI * 0.5, 0, 0]),
        ];
        for (const sx of [-1, 1]) {
          parts.push(
            box(0.12, 0.06, 0.12, 0x222831, [sx * 0.66, 0.69, 0.4]),
            box(0.12, 0.06, 0.12, 0x222831, [sx * 0.66, 0.69, -0.4]),
          );
        }
        for (let k = 0; k < 3; k++) {
          parts.push(
            box(0.08, 0.06, 0.04, 0xd0d6de, [0.5, 1.32 - k * 0.1, 0.55]),
            box(0.08, 0.06, 0.04, 0xd0d6de, [0.62, 1.32 - k * 0.1, 0.55]),
            box(0.02, 0.06, 0.5, 0x3a3a40, [0.81, 1.08 + k * 0.12, 0]),
          );
        }
        pair = glowPair(parts, 'character_palette', 0.054, { gloss: 0.35 });
        break;
      }

      case 'ShrineGreed':
        // Opulent Golden Altar of Greed w/ overflowing chalice & coin mounds!
        pair = makePair([
          cyl(1.18, 1.42, 0.46, 8, 0x6b4c1e, [0, 0.23, 0]),
          cyl(0.68, 0.85, 1.75, 6, 0xc79528, [0, 1.32, 0]),
          cyl(0.98, 0.55, 0.82, 8, 0xffd23f, [0, 2.6, 0]),
          dodec(0.45, 0xffe45e, [-0.85, 0.45, 0.65], undefined, [1.1, 0.65, 1.1]),
          dodec(0.4, 0xffd23f, [0.85, 0.42, -0.5], undefined, [1.1, 0.6, 1.1]),
          octa(0.46, used ? 0x5c5346 : 0xffe45e, [0, 3.45, 0]),
        ], 'chest_wood', 0.064, { emissiveHex: used ? 0x000000 : 0xffb703, emissiveIntensity: used ? 0 : 0.35, gloss: 0.75 });
        break;

      case 'ShrineChallenge':
        // Fierce Crimson War-Challenge Shrine w/ crossed blades & glowing battle crystal!
        pair = makePair([
          box(1.9, 0.52, 1.4, 0x3b2c36, [0, 0.26, 0]),
          box(1.15, 1.75, 0.92, 0x4f3542, [0, 1.38, 0]),
          box(0.24, 2.35, 0.12, 0xcbd5e1, [0, 2.3, 0.48], [0, 0, 0.58]),
          box(0.24, 2.35, 0.12, 0xcbd5e1, [0, 2.3, 0.48], [0, 0, -0.58]),
          octa(0.56, used ? 0x4b5563 : 0xff2e54, [0, 3.35, 0]),
        ], 'metal_armor', 0.066, { emissiveHex: used ? 0x000000 : 0xff2644, emissiveIntensity: used ? 0 : 0.42 });
        break;

      case 'ShrineCursed':
        // Twisted Dark-Violet Cursed Altar w/ horned obsidian crown & floating skulls!
        pair = makePair([
          cyl(1.18, 1.45, 0.48, 7, 0x211430, [0, 0.24, 0]),
          cyl(0.48, 0.78, 2.45, 6, 0x361e52, [0, 1.65, 0]),
          cone(0.2, 0.9, 5, 0x1c1029, [-0.62, 2.75, 0], [0, 0, 0.55]),
          cone(0.2, 0.9, 5, 0x1c1029, [0.62, 2.75, 0], [0, 0, -0.55]),
          octa(0.58, used ? 0x3f374d : 0xd946ef, [0, 3.4, 0]),
          torus(0.86, 0.07, 5, 10, used ? 0x3f374d : 0xb938ff, [0, 3.4, 0], [0.55, 0.35, 0]),
        ], 'citadel_obsidian', 0.068, { emissiveHex: used ? 0x000000 : 0xa855f7, emissiveIntensity: used ? 0 : 0.45 });
        break;

      case 'ShrineMagnet':
        // Shrine of Succ — Iconic Chunky Red-and-Silver U-Shaped Horseshoe Magnet Monument!
        pair = makePair([
          cyl(1.15, 1.35, 0.5, 8, 0x4b596b, [0, 0.25, 0]),
          cyl(0.65, 0.82, 1.25, 8, 0x627387, [0, 1.1, 0]),
          // Iconic Horseshoe Magnet arch
          torus(0.74, 0.22, 6, 12, 0xe63946, [0, 2.55, 0], [0, 0, Math.PI], undefined, Math.PI),
          box(0.42, 0.62, 0.42, 0xe63946, [-0.74, 2.86, 0]),
          box(0.42, 0.62, 0.42, 0xe63946, [0.74, 2.86, 0]),
          box(0.44, 0.38, 0.44, 0xdbe6f2, [-0.74, 3.35, 0]),
          box(0.44, 0.38, 0.44, 0xdbe6f2, [0.74, 3.35, 0]),
          octa(0.26, used ? 0x4b5563 : 0x38f2ff, [0, 3.25, 0]),
        ], 'metal_armor', 0.064, { emissiveHex: used ? 0x000000 : 0x38f2ff, emissiveIntensity: used ? 0 : 0.35 });
        break;

      case 'ShrineBalance':
        // Shrine of Balance — Ancient Pillar topped with Twin Hanging Golden Scales!
        pair = makePair([
          cyl(1.1, 1.32, 0.45, 8, 0x5c6878, [0, 0.22, 0]),
          cyl(0.38, 0.52, 2.65, 8, 0x94a3b8, [0, 1.75, 0]),
          box(2.45, 0.18, 0.18, 0xffd23f, [0, 3.05, 0]),
          cyl(0.04, 0.04, 0.85, 4, 0xffd23f, [-1.1, 2.58, 0]),
          cyl(0.04, 0.04, 0.85, 4, 0xffd23f, [1.1, 2.58, 0]),
          cyl(0.48, 0.26, 0.18, 8, used ? 0x4b5563 : 0xffd23f, [-1.1, 2.1, 0]),
          cyl(0.48, 0.26, 0.18, 8, used ? 0x4b5563 : 0x5cf7ff, [1.1, 2.1, 0]),
          octa(0.32, used ? 0x4b5563 : 0x62f58d, [0, 3.48, 0]),
        ], 'shrine_rune', 0.062, { emissiveHex: used ? 0x000000 : 0x38e88c, emissiveIntensity: used ? 0 : 0.3 });
        break;

      case 'BossSpawner':
        pair = makePair([
          cyl(1.75, 2.05, 0.45, 8, 0x262033, [0, 0.22, 0]),
          cyl(1.25, 1.55, 0.55, 8, 0x382d4a, [0, 0.72, 0]),
          cyl(0.75, 0.92, 1.35, 8, 0x2d243b, [0, 1.62, 0]),
          dodec(0.84, 0xf2ebd9, [0, 2.75, 0.1]),
          box(0.62, 0.34, 0.48, 0xe6dec8, [0, 2.25, 0.32]),
          box(0.24, 0.22, 0.16, 0xff2644, [-0.28, 2.78, 0.78]),
          box(0.24, 0.22, 0.16, 0xff2644, [0.28, 2.78, 0.78]),
          cone(0.2, 0.95, 5, 0x3b2c40, [-0.72, 3.32, 0], [0.1, 0, 0.58]),
          cone(0.2, 0.95, 5, 0x3b2c40, [0.72, 3.32, 0], [0.1, 0, -0.58]),
        ], 'terrain_citadel', 0.075, { emissiveHex: used ? 0x241630 : 0xcc1838, emissiveIntensity: used ? 0.05 : 0.38 });
        break;

      case 'CryptAltar':
        // Haunted Gothic Crypt Altar w/ sarcophagus plinth, twin amethyst braziers & rune arch!
        pair = makePair([
          box(3.4, 0.55, 2.4, 0x343a4d, [0, 0.28, 0]),
          box(2.2, 1.05, 1.2, 0x4b536b, [0, 1.05, 0]),
          box(0.65, 3.6, 0.65, 0x434b63, [-1.45, 2.05, -0.4]),
          box(0.65, 3.6, 0.65, 0x434b63, [1.45, 2.05, -0.4]),
          box(3.8, 0.72, 0.85, 0x555f7a, [0, 4.15, -0.4]),
          octa(0.45, used ? 0x4b5563 : 0xa855f7, [-1.45, 4.25, 0.1]),
          octa(0.45, used ? 0x4b5563 : 0xa855f7, [1.45, 4.25, 0.1]),
          octa(0.62, used ? 0x4b5563 : 0x70f5ff, [0, 2.4, 0]),
        ], 'graveyard_cobble', 0.076, { emissiveHex: used ? 0x000000 : 0x7b2cbf, emissiveIntensity: used ? 0 : 0.4 });
        break;

      case 'BossPortal':
        pair = makePair([
          box(5.6, 0.55, 1.8, 0x2d2642, [0, 0.28, 0]),
          box(0.95, 5.2, 1.05, 0x3f365c, [-2.15, 3.0, 0]),
          box(0.95, 5.2, 1.05, 0x3f365c, [2.15, 3.0, 0]),
          box(5.6, 1.0, 1.2, 0x4c4170, [0, 5.75, 0]),
          octa(0.65, 0x5cf7ff, [0, 6.75, 0]),
          octa(0.36, 0xd946ef, [-2.15, 5.95, 0.55]),
          octa(0.36, 0xd946ef, [2.15, 5.95, 0.55]),
        ], 'shrine_rune', 0.085, { emissiveHex: 0x7b2cbf, emissiveIntensity: 0.4 });
        break;

      case 'BossPylon':
        // Obsidian obelisk pylon: stepped hex base, buttress fins, gold collars & a pronged cradle.
        // The state-colored crystal + rune bands are a separate per-slot glow mesh (EntityInstancer).
        pair = makePair([
          cyl(1.35, 1.6, 0.5, 6, 0x1e162e, [0, 0.25, 0]),
          cyl(1.05, 1.2, 0.32, 6, 0x2a1f3c, [0, 0.66, 0]),
          cyl(1.08, 1.08, 0.08, 6, 0xd9a03a, [0, 0.84, 0]),
          cyl(0.5, 0.82, 4.0, 4, 0x2a2040, [0, 2.88, 0], [0, Math.PI * 0.25, 0]),
          cyl(0.76, 0.76, 0.12, 4, 0xd9a03a, [0, 2.4, 0], [0, Math.PI * 0.25, 0]),
          cyl(0.58, 0.58, 0.12, 4, 0xd9a03a, [0, 4.82, 0], [0, Math.PI * 0.25, 0]),
          cyl(0.78, 0.52, 0.32, 4, 0x1e162e, [0, 5.04, 0], [0, Math.PI * 0.25, 0]),
          box(0.14, 1.5, 0.62, 0x1e162e, [0.84, 1.5, 0], [0, 0, 0.12]),
          box(0.14, 1.5, 0.62, 0x1e162e, [-0.84, 1.5, 0], [0, 0, -0.12]),
          box(0.62, 1.5, 0.14, 0x1e162e, [0, 1.5, 0.84], [-0.12, 0, 0]),
          box(0.62, 1.5, 0.14, 0x1e162e, [0, 1.5, -0.84], [0.12, 0, 0]),
          cone(0.08, 0.75, 4, 0xd9a03a, [0.48, 5.5, 0], [0, 0, -0.3]),
          cone(0.08, 0.75, 4, 0xd9a03a, [-0.48, 5.5, 0], [0, 0, 0.3]),
          cone(0.08, 0.75, 4, 0xd9a03a, [0, 5.5, 0.48], [0.3, 0, 0]),
          cone(0.08, 0.75, 4, 0xd9a03a, [0, 5.5, -0.48], [-0.3, 0, 0]),
        ], 'citadel_obsidian', 0.07, { emissiveHex: used ? 0x0c2a1e : 0x1a0612, emissiveIntensity: 0.2, gloss: 0.4 });
        break;

      case 'DarknessLamp': {
        // Wrought-iron lantern post: stone foot, ringed post, braced crook arm w/ scroll and an
        // open-cage lantern (flame mesh sits inside at (0, 3.12, 0.92), see EntityInstancer).
        const iron = 0x23283a;
        const ironL = 0x3b4256;
        const parts: ColoredPartSpec[] = [
          cyl(0.5, 0.62, 0.35, 6, 0x5a6070, [0, 0.17, 0]),
          cyl(0.3, 0.38, 0.3, 6, iron, [0, 0.48, 0]),
          cyl(0.1, 0.14, 3.6, 6, iron, [0, 2.3, 0]),
          cyl(0.17, 0.17, 0.1, 6, ironL, [0, 1.2, 0]),
          cyl(0.16, 0.16, 0.1, 6, ironL, [0, 3.0, 0]),
          cone(0.12, 0.35, 6, ironL, [0, 4.28, 0]),
          octa(0.09, ironL, [0, 4.52, 0]),
          box(0.08, 0.08, 0.98, iron, [0, 3.95, 0.45]),
          box(0.06, 0.06, 0.74, iron, [0, 3.7, 0.275], [-0.738, 0, 0]),
          torus(0.12, 0.025, 3, 8, iron, [0, 3.82, 0.24], [0, Math.PI * 0.5, 0]),
          box(0.04, 0.2, 0.04, iron, [0, 3.83, 0.92]),
          cone(0.36, 0.3, 4, iron, [0, 3.58, 0.92], [0, Math.PI * 0.25, 0]),
          box(0.5, 0.06, 0.5, ironL, [0, 3.42, 0.92]),
          box(0.46, 0.06, 0.46, ironL, [0, 2.8, 0.92]),
          cone(0.1, 0.18, 4, iron, [0, 2.68, 0.92], [Math.PI, Math.PI * 0.25, 0]),
        ];
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) parts.push(box(0.05, 0.58, 0.05, iron, [sx * 0.21, 3.11, 0.92 + sz * 0.21]));
        }
        pair = makePair(parts, 'graveyard_iron', 0.05, {
          emissiveHex: used ? 0xffae19 : 0x181c2b,
          emissiveIntensity: used ? 0.4 : 0.06,
          gloss: 0.3,
        });
        break;
      }
    }

    this.interactableCache.set(cacheKey, pair);
    return pair;
  }

  // ---- Distinct Projectile & Pickup Meshes (ALL 30 WEAPONS!) ----

  public normalizeProjectileArchetype(weaponId: string): string {
    const cached = this.projArchetypeNameCache.get(weaponId);
    if (cached !== undefined) return cached;
    const resolved = this.resolveProjectileArchetype(weaponId);
    this.projArchetypeNameCache.set(weaponId, resolved);
    return resolved;
  }

  private resolveProjectileArchetype(weaponId: string): string {
    const id = weaponId.toLowerCase();
    if (id.includes('dragon')) return 'fire_cone';
    if (id.includes('fire') || id.includes('flame')) return 'fireball';
    if (id.includes('bone')) return 'bone';
    if (id.includes('katana')) return 'katana_arc';
    if (id.includes('herosword') || id.includes('hero_sword')) return 'hero_arc';
    if (id.includes('corrupt') || id.includes('dexecutioner')) return 'corrupt_arc';
    if (id.includes('scythe')) return 'scythe';
    if (id.includes('sword')) return 'sword_arc';
    if (id.includes('axe')) return 'axe';
    if (id.includes('banana')) return 'banana';
    if (id.includes('rocket')) return 'rocket';
    if (id.includes('dagger') || id.includes('bluetooth') || id.includes('wireless')) return 'dagger';
    if (id.includes('dice')) return 'dice';
    if (id.includes('poison') || id.includes('flask')) return 'flask';
    if (id.includes('aegis')) return 'aegis_shield';
    if (id.includes('blood')) return 'blood_orb';
    if (id.includes('frost') || id.includes('ice')) return 'frost_shard';
    if (id.includes('bow') || id.includes('arrow')) return 'arrow';
    if (id.includes('sniper') || id.includes('rail')) return 'sniper';
    if (id.includes('noodle')) return 'noodle';
    if (id.includes('tornado')) return 'tornado_proj';
    if (id.includes('blackhole') || id.includes('black_hole')) return 'blackhole_orb';
    if (id.includes('mine')) return 'mine';
    if (id.includes('revolver') || id.includes('shotgun')) return 'bullet';
    if (id.includes('chunker') || id.includes('rock') || id.includes('boulder')) return 'boulder';
    if (id.includes('lightning') || id.includes('bolt')) return 'lightning';
    return 'orb';
  }

  public getProjectileGeometryPair(kind: string): LowPolyGeometryPair {
    const key = this.normalizeProjectileArchetype(kind);
    const cached = this.projectileCache.get(key);
    if (cached) return cached;

    let pair: LowPolyGeometryPair;
    switch (key) {
      case 'fireball':
        pair = makePair([
          ico(0.42, 0xffe45e),
          cone(0.44, 0.95, 6, 0xff621f, [0, 0, -0.45], [-Math.PI * 0.5, 0, 0]),
        ], 'character_palette', 0.036, { emissiveHex: 0xff621f, emissiveIntensity: 0.95 });
        break;

      case 'fire_cone':
        // Dragon's Breath blazing cel flame jet!
        pair = makePair([
          cone(0.62, 1.65, 7, 0xff5a1f, [0, 0, 0.25], [-Math.PI * 0.5, 0, 0]),
          cone(0.38, 1.15, 6, 0xffe45e, [0, 0, 0.05], [-Math.PI * 0.5, 0, 0]),
        ], 'character_palette', 0.034, { emissiveHex: 0xff621f, emissiveIntensity: 1.1 });
        break;

      case 'bone':
        pair = makePair([
          cyl(0.11, 0.11, 0.85, 6, 0xfaf5e6, undefined, [0, 0, Math.PI * 0.5]),
          octa(0.17, 0xfaf5e6, [-0.44, 0.1, 0]),
          octa(0.17, 0xfaf5e6, [-0.44, -0.1, 0]),
          octa(0.17, 0xfaf5e6, [0.44, 0.1, 0]),
          octa(0.17, 0xfaf5e6, [0.44, -0.1, 0]),
        ], 'bone_ivory', 0.038);
        break;

      case 'sword_arc':
        pair = makePair([
          { geo: createCalligraphicSlashGeometry(0.58, 1.32, Math.PI * 1.08, 18), color: 0x7df9ff },
          { geo: createCalligraphicSlashGeometry(1.12, 1.38, Math.PI * 0.98, 18), color: 0xffffff, pos: [0, 0.03, 0] },
        ], 'character_palette', 0.022, { emissiveHex: 0x5cf7ff, emissiveIntensity: 1.35 });
        break;

      case 'katana_arc':
        pair = makePair([
          { geo: createCalligraphicSlashGeometry(0.76, 1.52, Math.PI * 1.24, 20), color: 0x38f2ff },
          { geo: createCalligraphicSlashGeometry(1.32, 1.56, Math.PI * 1.14, 20), color: 0xffffff, pos: [0, 0.025, 0] },
        ], 'character_palette', 0.018, { emissiveHex: 0x38f2ff, emissiveIntensity: 1.55 });
        break;

      case 'hero_arc':
        pair = makePair([
          { geo: createCalligraphicSlashGeometry(0.62, 1.46, Math.PI * 1.12, 18), color: 0xffc83b },
          { geo: createCalligraphicSlashGeometry(1.22, 1.52, Math.PI * 1.02, 18), color: 0xfff8c2, pos: [0, 0.03, 0] },
        ], 'character_palette', 0.022, { emissiveHex: 0xffb703, emissiveIntensity: 1.45 });
        break;

      case 'corrupt_arc':
        pair = makePair([
          { geo: createCalligraphicSlashGeometry(0.62, 1.44, Math.PI * 1.15, 18), color: 0x9b22d9 },
          { geo: createCalligraphicSlashGeometry(1.20, 1.50, Math.PI * 1.04, 18), color: 0xff385c, pos: [0, 0.03, 0] },
        ], 'character_palette', 0.024, { emissiveHex: 0xd946ef, emissiveIntensity: 1.48 });
        break;

      case 'scythe':
        pair = makePair([
          cyl(0.06, 0.06, 1.35, 5, 0x3b2d4d, [0, 0, 0], [Math.PI * 0.5, 0, 0]),
          torus(0.75, 0.11, 4, 10, 0xcbd5e1, [0, 0, 0.45], [Math.PI * 0.5, 0, -0.4], undefined, Math.PI * 0.85),
          torus(0.84, 0.05, 4, 10, 0x4dff9e, [0, 0, 0.45], [Math.PI * 0.5, 0, -0.4], undefined, Math.PI * 0.8),
        ], 'character_palette', 0.034, { emissiveHex: 0x2ecc71, emissiveIntensity: 0.75 });
        break;

      case 'axe':
        pair = makePair([
          cyl(0.07, 0.07, 1.15, 5, 0x7d4c2a),
          box(0.74, 0.48, 0.1, 0xd8e2ee, [0, 0.35, 0]),
          box(0.82, 0.38, 0.06, 0xffffff, [0, 0.35, 0]),
        ], 'metal_armor', 0.036, { gloss: 0.7 });
        break;

      case 'banana':
        // Spinning bright golden Bananarang crescent!
        pair = makePair([
          torus(0.56, 0.14, 5, 10, 0xffe03b, [0, 0, 0], [Math.PI * 0.5, 0, 0], undefined, Math.PI * 0.88),
          box(0.14, 0.12, 0.14, 0x5c371d, [0.56, 0, 0.04]),
          box(0.12, 0.12, 0.12, 0x5c371d, [-0.52, 0, 0.18]),
        ], 'character_palette', 0.036, { emissiveHex: 0xd9a816, emissiveIntensity: 0.35 });
        break;

      case 'rocket':
        // Chunky Homing Rocket missile with red nosecone, white body, fins & blazing exhaust!
        pair = makePair([
          cyl(0.2, 0.2, 0.92, 7, 0xf8fafc, [0, 0, 0], [Math.PI * 0.5, 0, 0]),
          cone(0.21, 0.45, 7, 0xff3b5c, [0, 0, 0.68], [Math.PI * 0.5, 0, 0]),
          box(0.66, 0.06, 0.28, 0xff3b5c, [0, 0, -0.36]),
          box(0.06, 0.66, 0.28, 0xff3b5c, [0, 0, -0.36]),
          cone(0.16, 0.42, 6, 0xffb703, [0, 0, -0.66], [-Math.PI * 0.5, 0, 0]),
        ], 'character_palette', 0.032, { emissiveHex: 0xff621f, emissiveIntensity: 0.55 });
        break;

      case 'arrow':
        pair = makePair([
          cyl(0.05, 0.05, 1.35, 5, 0x9c6138, [0, 0, 0], [Math.PI * 0.5, 0, 0]),
          cone(0.14, 0.36, 4, 0xe2e8f0, [0, 0, 0.82], [Math.PI * 0.5, 0, 0]),
          box(0.28, 0.04, 0.32, 0x4dff77, [0, 0, -0.58]),
          box(0.04, 0.28, 0.32, 0x4dff77, [0, 0, -0.58]),
        ], 'character_palette', 0.025, { emissiveHex: 0xffe45e, emissiveIntensity: 0.35 });
        break;

      case 'dagger':
        // Sleek glowing cyan Wireless Dagger!
        pair = makePair([
          cone(0.14, 0.86, 4, 0x5cf7ff, [0, 0, 0.32], [Math.PI * 0.5, 0, 0]),
          box(0.34, 0.08, 0.1, 0xffd23f, [0, 0, -0.1]),
          cyl(0.06, 0.06, 0.32, 5, 0x262f42, [0, 0, -0.28], [Math.PI * 0.5, 0, 0]),
        ], 'character_palette', 0.028, { emissiveHex: 0x38f2ff, emissiveIntensity: 0.95 });
        break;

      case 'dice': {
        // Giant tumbling white D6 cube projectile with crisp dark pips!
        const h = 0.38;
        const parts: ColoredPartSpec[] = [box(h * 2, h * 2, h * 2, 0xf7f8fc)];
        addDicePipCluster(parts, 'front', 6, h, 0);
        addDicePipCluster(parts, 'back', 1, h, 0);
        addDicePipCluster(parts, 'top', 5, h, 0);
        addDicePipCluster(parts, 'bottom', 2, h, 0);
        addDicePipCluster(parts, 'right', 3, h, 0);
        addDicePipCluster(parts, 'left', 4, h, 0);
        pair = makePair(parts, 'character_palette', 0.036, { emissiveHex: 0xffd23f, emissiveIntensity: 0.25 });
        break;
      }

      case 'flask':
        // Lobbed glowing emerald glass Poison Flask!
        pair = makePair([
          dodec(0.38, 0x52f55a, [0, -0.05, 0]),
          cyl(0.12, 0.14, 0.28, 6, 0x8cff85, [0, 0.38, 0]),
          cyl(0.1, 0.1, 0.12, 6, 0x8f562e, [0, 0.54, 0]),
        ], 'slime_gel', 0.034, { emissiveHex: 0x4dff57, emissiveIntensity: 0.7, gloss: 0.7 });
        break;

      case 'aegis_shield':
        // Orbiting glowing golden-cyan hexagonal Aegis Shield Plate!
        pair = makePair([
          cyl(0.68, 0.68, 0.12, 6, 0xffd23f, [0, 0, 0], [Math.PI * 0.5, 0, 0]),
          cyl(0.5, 0.5, 0.16, 6, 0x38bdf8, [0, 0, 0], [Math.PI * 0.5, 0, 0]),
          octa(0.22, 0xffffff, [0, 0, 0.12]),
        ], 'metal_armor', 0.038, { emissiveHex: 0x38f2ff, emissiveIntensity: 0.75, gloss: 0.75 });
        break;

      case 'blood_orb':
        pair = makePair([
          ico(0.38, 0xff2644),
          torus(0.54, 0.06, 4, 8, 0xff6b81, [0, 0, 0], [0.7, 0.4, 0]),
        ], 'character_palette', 0.032, { emissiveHex: 0xe61c3a, emissiveIntensity: 0.95 });
        break;

      case 'frost_shard':
        pair = makePair([
          octa(0.38, 0x80f7ff, [0, 0, 0], undefined, [0.7, 0.7, 1.85]),
          octa(0.22, 0xffffff, [0, 0, 0.25]),
        ], 'character_palette', 0.03, { emissiveHex: 0x38e8ff, emissiveIntensity: 0.95, gloss: 0.85 });
        break;

      case 'noodle':
        // Space Noodle neon plasma segment!
        pair = makePair([
          cyl(0.14, 0.14, 2.2, 6, 0xff66f5, [0, 0, 0], [Math.PI * 0.5, 0, 0]),
          torus(0.26, 0.06, 4, 8, 0x5cf7ff, [0, 0, 0]),
        ], 'character_palette', 0.026, { emissiveHex: 0xff38d9, emissiveIntensity: 1.2 });
        break;

      case 'tornado_proj':
        pair = makePair([
          cone(0.72, 1.85, 8, 0xa6f7ff, [0, 0.5, 0], [Math.PI, 0, 0]),
          torus(0.58, 0.08, 4, 10, 0xffffff, [0, 0.9, 0], [Math.PI * 0.5, 0, 0]),
        ], 'character_palette', 0.032, { emissiveHex: 0x5cf7ff, emissiveIntensity: 0.7 });
        break;

      case 'blackhole_orb':
        pair = makePair([
          ico(0.45, 0x12081f),
          torus(0.78, 0.1, 5, 12, 0xc05eff, [0, 0, 0], [Math.PI * 0.45, 0.2, 0]),
        ], 'character_palette', 0.034, { emissiveHex: 0x8b2ce6, emissiveIntensity: 0.95 });
        break;

      case 'mine':
        pair = makePair([
          cyl(0.54, 0.62, 0.24, 8, 0x334155, [0, 0.12, 0]),
          cyl(0.22, 0.26, 0.16, 6, 0xff2644, [0, 0.28, 0]),
        ], 'metal_armor', 0.036, { emissiveHex: 0xff2644, emissiveIntensity: 0.75 });
        break;

      case 'bullet':
        pair = makePair([
          cone(0.13, 0.45, 5, 0xfff4c2, [0, 0, 0.25], [Math.PI * 0.5, 0, 0]),
          cyl(0.08, 0.03, 1.15, 5, 0xffb703, [0, 0, -0.45], [Math.PI * 0.5, 0, 0]),
        ], 'character_palette', 0.025, { emissiveHex: 0xffbe0b, emissiveIntensity: 0.95 });
        break;

      case 'boulder':
        pair = makePair([
          dodec(0.56, 0x7e8f9e),
          dodec(0.32, 0x69c748, [0.16, 0.34, 0.08]),
        ], 'terrain_cliff', 0.048);
        break;

      case 'lightning':
        pair = makePair([
          box(0.18, 1.1, 0.18, 0x80f7ff, [0.12, 0.45, 0], [0, 0, -0.32]),
          box(0.18, 1.1, 0.18, 0xffffff, [-0.12, -0.35, 0], [0, 0, 0.36]),
        ], 'character_palette', 0.03, { emissiveHex: 0x5cf7ff, emissiveIntensity: 1.2 });
        break;

      case 'sniper':
        pair = makePair([
          cyl(0.09, 0.09, 3.2, 6, 0xffffff, undefined, [Math.PI * 0.5, 0, 0]),
          torus(0.32, 0.05, 5, 8, 0x38f2ff, [0, 0, -0.6]),
        ], 'character_palette', 0.025, { emissiveHex: 0x38f2ff, emissiveIntensity: 1.2 });
        break;

      default:
        pair = makePair([octa(0.34, 0xc56cf0)], 'character_palette', 0.032, { emissiveHex: 0xa855f7, emissiveIntensity: 0.85 });
        break;
    }

    this.projectileCache.set(key, pair);
    return pair;
  }

  public getPickupGeometryPair(kind: 'gem' | 'coin' | 'heart' | 'orb'): LowPolyGeometryPair {
    const cached = this.pickupCache.get(kind);
    if (cached) return cached;

    let pair: LowPolyGeometryPair;
    switch (kind) {
      case 'gem':
        pair = makePair([
          octa(0.32, 0xffffff, undefined, undefined, [0.85, 1.38, 0.85]),
          octa(0.046, 0xffffff, [0.23,0.32,0], undefined, [3,0.73,0.73]),
          octa(0.046, 0xffffff, [0.23,0.32,0], undefined, [0.73,4,0.73]),
        ], 'character_palette', 0.035, {
          emissiveHex: 0x38f2ff,
          emissiveIntensity: 0.35,
          gloss: 0.7,
        });
        break;
      case 'coin':
        pair = makePair([cyl(0.32, 0.32, 0.12, 8, 0xffffff, undefined, [Math.PI * 0.5, 0, 0])], 'character_palette', 0.032, {
          emissiveHex: 0xffb703,
          emissiveIntensity: 0.3,
          gloss: 0.8,
        });
        break;
      case 'heart':
        pair = makePair([
          octa(0.28, 0xff3b5c, [-0.14, 0.14, 0]),
          octa(0.28, 0xff3b5c, [0.14, 0.14, 0]),
          cone(0.34, 0.44, 4, 0xff3b5c, [0, -0.14, 0], [Math.PI, Math.PI * 0.25, 0]),
        ], 'character_palette', 0.032, { emissiveHex: 0xff2e54, emissiveIntensity: 0.45 });
        break;
      case 'orb':
        pair = makePair([
          ico(0.36, 0xffffff),
          torus(0.5, 0.05, 4, 8, 0xffe45e, undefined, [Math.PI * 0.35, 0, 0]),
        ], 'character_palette', 0.035, { emissiveHex: 0xffffff, emissiveIntensity: 0.4 });
        break;
    }

    this.pickupCache.set(kind, pair);
    return pair;
  }

  public dispose(): void {
    for (const tex of Object.values(this.textures)) {
      tex.dispose();
    }
    for (const map of [
      this.enemyCache,
      this.propCache,
      this.interactableCache,
      this.projectileCache,
      this.pickupCache,
    ]) {
      for (const pair of map.values()) {
        pair.geometry.dispose();
        pair.outlineGeometry.dispose();
      }
      map.clear();
    }
  }
}

export { hexToRgb };
