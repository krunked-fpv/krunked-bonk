/**
 * KRUNKEDBONK — Stylized Creature Parts (Sprint 3A creature facelift)
 *
 * Chunky faceted low-poly sculpt builders for every enemy archetype, miniboss and the
 * articulated stage-boss rigs (Ent, Pharaoh, Big Bob). Every builder returns plain
 * vertex-colored part lists that `ProceduralLowPolyPack` merges into ONE geometry per
 * archetype (enemies) or per articulated group (rigs) — no extra draw calls.
 *
 * Conventions: Y up, +Z is the creature's forward/face direction, origin at the feet.
 * Palettes use ink-friendly value steps (dark boots/belts, mid bodies, light accents)
 * and avoid pure saturated neon body colors; glow accents are small bright parts.
 */

import * as THREE from 'three';
import type { SculptPart, V3 } from './SculptedMeshes';

export type CreaturePart = SculptPart;
type P = CreaturePart;

// ============================================================================
// FACETED PRIMITIVE SHORTHANDS
// ============================================================================

const part = (geo: THREE.BufferGeometry, color: number, pos?: V3, rot?: V3, scale?: V3): P => ({ geo, color, pos, rot, scale });
/** Dodecahedron (36 tris) — chunky rounded facets for heads, torsos, boulders. */
const gem = (r: number, color: number, pos: V3, scale?: V3, rot?: V3): P =>
  part(new THREE.DodecahedronGeometry(r, 0), color, pos, rot, scale);
/** Icosahedron (20 tris) — cheaper faceted lumps (hands, knots, rocks). */
const rock = (r: number, color: number, pos: V3, scale?: V3, rot?: V3): P =>
  part(new THREE.IcosahedronGeometry(r, 0), color, pos, rot, scale);
/** Octahedron (8 tris) — eyes, gems, crystals, small accents. */
const oct = (r: number, color: number, pos: V3, scale?: V3, rot?: V3): P =>
  part(new THREE.OctahedronGeometry(r, 0), color, pos, rot, scale);
const slab = (w: number, h: number, d: number, color: number, pos: V3, rot?: V3, scale?: V3): P =>
  part(new THREE.BoxGeometry(w, h, d), color, pos, rot, scale);
const taper = (rt: number, rb: number, h: number, seg: number, color: number, pos: V3, rot?: V3, scale?: V3): P =>
  part(new THREE.CylinderGeometry(rt, rb, h, seg), color, pos, rot, scale);
const ring = (r: number, t: number, rs: number, ts: number, color: number, pos: V3, rot?: V3, scale?: V3, arc?: number): P =>
  part(new THREE.TorusGeometry(r, t, rs, ts, arc), color, pos, rot, scale);

function latheGeo(profile: ReadonlyArray<readonly [number, number]>, seg: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < profile.length; i++) {
    const p = profile[i]!;
    pts.push(new THREE.Vector2(Math.max(0.001, p[0]), p[1]));
  }
  return new THREE.LatheGeometry(pts, seg);
}
/** Lathe silhouette from `[radius, y]` control points ordered bottom → top. */
const lathe = (profile: ReadonlyArray<readonly [number, number]>, seg: number, color: number, pos?: V3, rot?: V3, scale?: V3): P =>
  part(latheGeo(profile, seg), color, pos, rot, scale);

const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _up = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3();

function orient(a: V3, b: V3): { pos: V3; rot: V3; len: number } {
  _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = Math.max(1e-4, _d.length());
  _d.divideScalar(len);
  _q.setFromUnitVectors(_up, _d);
  _e.setFromQuaternion(_q, 'XYZ');
  return { pos: [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5], rot: [_e.x, _e.y, _e.z], len };
}

const lerp3 = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Tapered faceted cylinder spanning joint `a` (radius ra) → joint `b` (radius rb). */
function limb(a: V3, b: V3, ra: number, rb: number, seg: number, color: number): P {
  const o = orient(a, b);
  return part(new THREE.CylinderGeometry(rb, ra, o.len, seg), color, o.pos, o.rot);
}

/** Cone with its base centered at `base` and its point at `tip`; `flat` squashes it into a blade/ear. */
function spike(base: V3, tip: V3, r: number, seg: number, color: number, flat = 1): P {
  const o = orient(base, tip);
  return part(new THREE.ConeGeometry(r, o.len, seg), color, o.pos, o.rot, flat !== 1 ? [1, 1, flat] : undefined);
}

/** Box spanning `a` → `b` (w across X-ish, t thickness) — blades, straps, lappets, bones. */
function bar(a: V3, b: V3, w: number, t: number, color: number): P {
  const o = orient(a, b);
  return part(new THREE.BoxGeometry(w, o.len, t), color, o.pos, o.rot);
}

const _hash = (k: number): number => {
  const s = Math.sin(k * 12.9898 + 4.1414) * 43758.5453;
  return s - Math.floor(s);
};

/**
 * Pushes the lowest vertex ring of a radial geometry into an alternating tattered/zig-zag hem.
 * Vertices are keyed by angle so seam duplicates stay welded. `seg` must be even.
 */
function jagBottom(geo: THREE.BufferGeometry, seg: number, jag: number, seed = 0): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) minY = Math.min(minY, pos.getY(i));
  const step = (Math.PI * 2) / seg;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getY(i) - minY) > 1e-4) continue;
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (x * x + z * z < 1e-6) continue;
    const k = Math.round(Math.atan2(x, z) / step);
    const kk = ((k % seg) + seg) % seg;
    const odd = kk % 2 === 1;
    const amp = 0.7 + _hash(kk + seed * 31) * 0.6;
    pos.setY(i, minY + (odd ? jag * 0.25 : -jag) * amp);
  }
  pos.needsUpdate = true;
  return geo;
}

/** Alternately pinches every other radial vertex inward → star-shaped ribbed column (cactus ribs). */
function ribify(geo: THREE.BufferGeometry, radialSeg: number, depth: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const step = (Math.PI * 2) / radialSeg;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    if (x * x + z * z < 1e-6) continue;
    const k = Math.round(Math.atan2(x, z) / step);
    if ((((k % radialSeg) + radialSeg) % radialSeg) % 2 === 1) {
      pos.setX(i, x * (1 - depth));
      pos.setZ(i, z * (1 - depth));
    }
  }
  pos.needsUpdate = true;
  return geo;
}

/** Tattered skirt / sheet hem (tapered cylinder with a zig-zag bottom edge). */
function hem(rTop: number, rBot: number, h: number, seg: number, jag: number, color: number, pos: V3, rot?: V3, scale?: V3, seed = 0): P {
  return part(jagBottom(new THREE.CylinderGeometry(rTop, rBot, h, seg), seg, jag, seed), color, pos, rot, scale);
}

/** Lathe with a tattered zig-zag lowest ring. */
function hemLathe(profile: ReadonlyArray<readonly [number, number]>, seg: number, jag: number, color: number, pos?: V3, rot?: V3, scale?: V3, seed = 0): P {
  return part(jagBottom(latheGeo(profile, seg), seg, jag, seed), color, pos, rot, scale);
}

/** Mirrors parts across the YZ plane (x → -x). Geometries are cloned. */
function mirrorX(parts: readonly P[]): P[] {
  const out: P[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const pos: V3 = p.pos ? [-p.pos[0], p.pos[1], p.pos[2]] : [0, 0, 0];
    const rot: V3 | undefined = p.rot ? [p.rot[0], -p.rot[1], -p.rot[2]] : undefined;
    out.push({ geo: p.geo.clone(), color: p.color, pos, rot, scale: p.scale });
  }
  return out;
}

/** Returns the given (right-side, +X) parts plus their mirrored left-side twins. */
function sym(parts: readonly P[]): P[] {
  return [...parts, ...mirrorX(parts)];
}

/** Uniformly scales a part list about the origin (feet). */
function scaleParts(parts: readonly P[], s: number): P[] {
  return parts.map((p) => ({
    geo: p.geo,
    color: p.color,
    rot: p.rot,
    pos: p.pos ? ([p.pos[0] * s, p.pos[1] * s, p.pos[2] * s] as V3) : undefined,
    scale: p.scale ? ([p.scale[0] * s, p.scale[1] * s, p.scale[2] * s] as V3) : [s, s, s],
  }));
}

const INK = 0x16110f;

// ============================================================================
// FOREST
// ============================================================================

/** Hunched big-headed sage goblin with huge ears, tattered loincloth and a crude dagger. */
export function goblinParts(): P[] {
  const skin = 0x89a94e;
  const skinDk = 0x617d36;
  const skinLt = 0xb0c879;
  const earIn = 0xc49478;
  const cloth = 0x6e4a2a;
  const clothDk = 0x4a2f1b;
  const belt = 0x3b2618;
  const steel = 0xbfc6c9;
  const wood = 0x5a3a22;
  const eye = 0xffd23f;
  const tooth = 0xf0e6c8;
  return [
    ...sym([
      slab(0.15, 0.08, 0.3, skinDk, [0.18, 0.04, 0.07], [0, -0.15, 0]),
      limb([0.12, 0.74, -0.02], [0.22, 0.42, 0.07], 0.085, 0.06, 5, skin),
      limb([0.22, 0.42, 0.07], [0.18, 0.08, 0.04], 0.06, 0.05, 5, skinDk),
      // Huge flared ears + warm inner ear
      spike([0.26, 1.56, 0.22], [0.72, 1.74, 0.06], 0.15, 4, skin, 0.42),
      spike([0.29, 1.565, 0.26], [0.64, 1.71, 0.13], 0.085, 4, earIn, 0.42),
      oct(0.065, eye, [0.13, 1.55, 0.53], [1.25, 0.85, 0.6]),
      slab(0.035, 0.055, 0.03, INK, [0.13, 1.55, 0.575]),
      spike([0.09, 1.34, 0.56], [0.095, 1.42, 0.57], 0.028, 3, tooth),
    ]),
    // Tattered loincloth + belt
    hem(0.22, 0.31, 0.34, 8, 0.07, cloth, [0, 0.66, 0]),
    taper(0.24, 0.25, 0.08, 8, belt, [0, 0.83, 0]),
    // Hunched pot-belly torso + shoulder hump
    gem(0.3, skin, [0, 1.07, 0.03], [1.0, 1.12, 0.92], [0.42, 0, 0]),
    gem(0.19, skinLt, [0, 0.97, 0.2], [1.0, 1.0, 0.55], [0.3, 0, 0]),
    gem(0.17, skinDk, [0, 1.31, -0.05], [1.7, 0.75, 1.1]),
    // Oversized head thrust forward: heavy brow, hooked nose, wide toothy mouth
    gem(0.3, skin, [0, 1.5, 0.27], [1.15, 0.92, 1.05]),
    slab(0.48, 0.09, 0.16, skinDk, [0, 1.61, 0.47], [0.3, 0, 0]),
    spike([0, 1.53, 0.52], [0, 1.4, 0.8], 0.075, 4, skinLt),
    slab(0.32, 0.055, 0.07, INK, [0, 1.37, 0.53]),
    // Lanky arms (left dangling, right brandishing)
    limb([-0.27, 1.25, 0.08], [-0.42, 0.98, 0.2], 0.062, 0.05, 5, skin),
    limb([-0.42, 0.98, 0.2], [-0.38, 0.74, 0.36], 0.05, 0.045, 5, skin),
    rock(0.08, skinDk, [-0.38, 0.7, 0.38]),
    limb([0.27, 1.25, 0.08], [0.46, 1.05, 0.2], 0.062, 0.05, 5, skin),
    limb([0.46, 1.05, 0.2], [0.44, 1.0, 0.46], 0.05, 0.045, 5, skin),
    rock(0.08, skinDk, [0.44, 1.0, 0.5]),
    // Crude jagged dagger
    limb([0.44, 0.9, 0.47], [0.44, 1.1, 0.53], 0.03, 0.03, 5, wood),
    slab(0.18, 0.04, 0.06, clothDk, [0.44, 1.11, 0.535], [-0.3, 0, 0]),
    spike([0.44, 1.12, 0.54], [0.44, 1.68, 0.7], 0.1, 4, steel, 0.28),
  ];
}

/** Barrel-chested goblin brute: iron pauldrons, horned helm, tusks, big cleaver (+ shield for Tank). */
export function goblinBruteParts(isTank: boolean): P[] {
  const skin = isTank ? 0x6d8a3e : 0x7a9a45;
  const skinDk = isTank ? 0x4f6a2b : 0x5a7634;
  const skinLt = isTank ? 0x8fa860 : 0x9fb86a;
  const iron = isTank ? 0x5c6570 : 0x737c87;
  const ironDk = isTank ? 0x363d47 : 0x4a525d;
  const leather = 0x4e3220;
  const pants = 0x5e4430;
  const bone = 0xe9dcbc;
  const gold = 0xc99a3a;
  const eye = 0xff7a3d;
  const steel = 0xc6ccd0;
  const steelDk = 0x7d868f;
  const parts: P[] = [
    ...sym([
      gem(0.17, leather, [0.27, 0.13, 0.07], [1.0, 0.75, 1.35]),
      limb([0.22, 0.8, 0], [0.27, 0.36, 0.04], 0.16, 0.13, 6, pants),
      // Iron pauldrons with spikes
      gem(0.3, iron, [0.6, 1.68, -0.02], [1.2, 0.8, 1.1], [0, 0, -0.3]),
      spike([0.66, 1.84, -0.02], [0.82, 2.1, -0.04], 0.08, 4, ironDk),
      // Curved helm horns
      spike([0.22, 1.98, 0.22], [0.48, 2.2, 0.14], 0.08, 5, bone),
      spike([0.47, 2.19, 0.14], [0.52, 2.4, 0.04], 0.05, 5, bone),
      // Tusks + glaring eyes
      spike([0.09, 1.6, 0.5], [0.11, 1.74, 0.52], 0.04, 4, bone),
      oct(0.045, eye, [0.1, 1.79, 0.52], [1.4, 0.7, 0.6]),
      // Thick arms with iron bracers and fists
      limb([0.64, 1.55, 0.0], [0.8, 1.12, 0.16], 0.17, 0.15, 6, skin),
      limb([0.8, 1.12, 0.16], [0.72, 0.86, 0.44], 0.15, 0.13, 6, skin),
      limb([0.79, 1.06, 0.22], [0.74, 0.92, 0.38], 0.165, 0.155, 6, ironDk),
      rock(0.17, skinDk, [0.71, 0.8, 0.5]),
    ]),
    // Fur loin skirt, belt + buckle
    hem(0.42, 0.5, 0.36, 8, 0.07, leather, [0, 0.84, 0]),
    taper(0.43, 0.45, 0.11, 8, INK, [0, 1.02, 0]),
    slab(0.18, 0.15, 0.06, gold, [0, 1.02, 0.45]),
    // Barrel chest + belly + strap
    gem(0.55, skin, [0, 1.36, 0.03], [1.12, 0.95, 0.88]),
    gem(0.34, skinLt, [0, 1.18, 0.26], [1.15, 0.9, 0.6]),
    bar([-0.5, 1.72, 0.32], [0.42, 1.06, 0.46], 0.13, 0.08, leather),
    // Head sunk between the shoulders, underbite jaw, iron helm + nasal guard
    gem(0.27, skin, [0, 1.74, 0.3], [1.1, 0.95, 1.0]),
    slab(0.34, 0.12, 0.2, skinLt, [0, 1.6, 0.42]),
    lathe([[0.32, -0.05], [0.31, 0.0], [0.27, 0.14], [0.16, 0.24], [0.001, 0.26]], 7, iron, [0, 1.84, 0.28]),
    slab(0.07, 0.22, 0.07, ironDk, [0, 1.8, 0.59]),
    // Big cleaver (broad face toward the viewer)
    limb([0.71, 0.66, 0.5], [0.76, 1.3, 0.6], 0.04, 0.04, 6, leather),
    slab(0.58, 0.5, 0.06, steel, [0.92, 1.5, 0.62], [0, 0, -0.22]),
    slab(0.6, 0.08, 0.08, steelDk, [0.97, 1.74, 0.62], [0, 0, -0.22]),
  ];
  if (isTank) {
    parts.push(
      taper(0.5, 0.5, 0.1, 8, 0x6b4a2c, [-0.86, 1.05, 0.62], [Math.PI * 0.5, 0, 0]),
      taper(0.56, 0.56, 0.07, 8, ironDk, [-0.86, 1.05, 0.56], [Math.PI * 0.5, 0, 0]),
      gem(0.13, gold, [-0.86, 1.05, 0.69], [1, 1, 0.7]),
      slab(0.08, 0.86, 0.04, ironDk, [-0.86, 1.05, 0.68]),
    );
  }
  return parts;
}

/** Glossy teal gumdrop slime with big eyes, blush, drips and a swallowed crown on top. */
export function slimeParts(): P[] {
  const body = 0x46c7ad;
  const bodyDk = 0x2f9c8a;
  const shine = 0xd8fff5;
  const gold = 0xf2c23a;
  return [
    lathe([[0.001, 0.0], [0.6, 0.0], [0.74, 0.14], [0.72, 0.42], [0.58, 0.74], [0.36, 0.98], [0.14, 1.1], [0.001, 1.13]], 10, body),
    taper(0.7, 0.84, 0.08, 10, bodyDk, [0, 0.04, 0]),
    rock(0.15, bodyDk, [0.62, 0.08, 0.38], [1, 0.6, 1]),
    rock(0.13, bodyDk, [-0.66, 0.07, 0.12], [1, 0.6, 1]),
    rock(0.14, bodyDk, [0.18, 0.07, -0.72], [1, 0.6, 1]),
    gem(0.16, shine, [-0.26, 0.86, 0.4], [1.0, 0.6, 0.5], [0.5, 0, 0.3]),
    oct(0.06, shine, [-0.1, 1.0, 0.3]),
    ...sym([
      gem(0.12, 0xffffff, [0.2, 0.58, 0.6], [0.9, 1.15, 0.45]),
      oct(0.065, INK, [0.19, 0.56, 0.65], [1, 1.2, 0.6]),
      oct(0.06, 0xff9fb2, [0.38, 0.44, 0.55], [1.2, 0.6, 0.5]),
    ]),
    slab(0.14, 0.035, 0.05, INK, [0, 0.42, 0.67]),
    // Swallowed little crown poking out of the top
    taper(0.17, 0.13, 0.13, 6, gold, [0.05, 1.15, 0.0], [0, 0, 0.22]),
    spike([0.13, 1.2, 0.0], [0.17, 1.33, 0.0], 0.05, 4, gold),
    spike([0.0, 1.2, 0.12], [0.02, 1.34, 0.15], 0.05, 4, gold),
    spike([0.0, 1.2, -0.12], [0.02, 1.34, -0.15], 0.05, 4, gold),
    oct(0.05, 0xff3b5c, [0.06, 1.17, 0.16]),
  ];
}

/** Moss-covered boulder titan with asymmetric fists, sunken head, rune cracks and back crystals. */
export function golemParts(isSand: boolean): P[] {
  const st = isSand ? 0xb98a50 : 0x737a72;
  const stDk = isSand ? 0x8a5f34 : 0x50574f;
  const stDkr = isSand ? 0x5e3d22 : 0x363c38;
  const stLt = isSand ? 0xcfa66c : 0x8c9385;
  const moss = isSand ? 0xc49a3a : 0x4f7d2e;
  const mossLt = isSand ? 0xdcb854 : 0x6f9e3c;
  const rune = isSand ? 0xffa53a : 0x67f0ff;
  return [
    ...sym([
      gem(0.5, stDk, [0.72, 0.62, 0.0], [1.0, 1.25, 1.0]),
      rock(0.5, stDkr, [0.78, 0.2, 0.12], [1.2, 0.5, 1.4]),
    ]),
    rock(0.78, stDk, [0, 1.2, 0], [1.5, 0.7, 1.05]),
    // Hunched boulder torso, lighter chest slab, moss mantle over the back
    gem(1.2, st, [0, 2.25, -0.08], [1.35, 0.95, 1.0]),
    rock(0.9, stLt, [0, 2.05, 0.5], [1.25, 0.95, 0.6]),
    gem(1.0, moss, [0, 3.0, -0.25], [1.45, 0.42, 1.0]),
    // Asymmetric shoulder boulders with moss caps
    rock(0.85, st, [-1.55, 2.85, 0.0]),
    rock(0.55, moss, [-1.55, 3.45, -0.05], [1.3, 0.5, 1.2]),
    gem(0.98, st, [1.62, 2.92, -0.05], [1.05, 0.95, 1.0]),
    gem(0.6, moss, [1.62, 3.6, -0.08], [1.35, 0.45, 1.25]),
    // Small head sunk into the chest under a heavy brow ledge, glowing eyes
    gem(0.4, stDk, [0, 2.9, 0.9], [1.2, 0.85, 1.0]),
    slab(0.95, 0.2, 0.44, stDkr, [0, 3.14, 1.02], [0.35, 0, 0]),
    slab(0.22, 0.12, 0.08, rune, [-0.18, 2.94, 1.27], [0, 0, -0.2]),
    slab(0.22, 0.12, 0.08, rune, [0.18, 2.94, 1.27], [0, 0, 0.2]),
    // Rune cracks across the chest
    slab(0.12, 0.62, 0.07, rune, [0.12, 2.05, 1.07], [0, 0, 0.35]),
    slab(0.12, 0.38, 0.07, rune, [-0.06, 1.7, 1.03], [0, 0, -0.4]),
    slab(0.11, 0.36, 0.07, rune, [0.34, 2.36, 1.0], [0, 0, -0.9]),
    // Left arm → rounded boulder fist
    gem(0.45, stDk, [-1.85, 2.05, 0.15], [1.0, 1.45, 1.0]),
    gem(0.55, st, [-1.95, 1.25, 0.38], [1.1, 1.35, 1.1]),
    taper(0.5, 0.52, 0.12, 7, rune, [-1.95, 1.6, 0.34], [0.15, 0, 0]),
    rock(0.72, stDk, [-1.9, 0.55, 0.6], [1.15, 0.95, 1.2]),
    // Right arm → bigger crystal-studded maul fist
    gem(0.48, stDk, [1.92, 2.08, 0.1], [1.0, 1.45, 1.0]),
    gem(0.6, st, [2.0, 1.25, 0.38], [1.1, 1.35, 1.1]),
    gem(0.82, stDkr, [1.98, 0.62, 0.6], [1.1, 0.9, 1.1]),
    oct(0.3, rune, [2.25, 1.12, 0.55], [0.7, 1.7, 0.7], [0, 0, -0.5]),
    oct(0.24, rune, [1.72, 1.08, 0.88], [0.7, 1.6, 0.7], [0.5, 0, 0.3]),
    // Rune crystals erupting from the back
    oct(0.35, rune, [-0.55, 3.35, -0.7], [0.7, 1.7, 0.7], [-0.4, 0, 0.3]),
    oct(0.42, rune, [0.2, 3.45, -0.85], [0.7, 1.7, 0.7], [-0.5, 0, -0.1]),
    oct(0.28, rune, [0.8, 3.3, -0.75], [0.7, 1.6, 0.7], [-0.4, 0, -0.45]),
    // Moss tufts
    rock(0.22, mossLt, [-0.9, 3.22, 0.45]),
    rock(0.18, mossLt, [-1.95, 1.75, 0.58]),
    rock(0.2, mossLt, [1.1, 3.28, 0.42]),
    rock(0.25, moss, [0.9, 1.0, 0.5], [1.2, 0.6, 1]),
  ];
}

/** Tusked armored war-boar (MinibossPig) / spectral variant (Ghostham). */
export function warBoarParts(isGhost: boolean): P[] {
  const hide = isGhost ? 0x9fd6ee : 0x8c5a48;
  const hideDk = isGhost ? 0x6fa8cc : 0x5e3a30;
  const bristle = isGhost ? 0x5a3f9a : 0x3a2620;
  const snout = isGhost ? 0xc4ecff : 0xd29a86;
  const tusk = isGhost ? 0x7af5ff : 0xf2e6c8;
  const iron = isGhost ? 0x4b2a85 : 0x5b6370;
  const ironDk = isGhost ? 0x2f1a5a : 0x3b424d;
  const trim = isGhost ? 0x70f5ff : 0xc08a32;
  const crest = isGhost ? 0xc05eff : 0xb02a3a;
  const hoof = isGhost ? 0x3b246e : 0x2a201c;
  const eye = isGhost ? 0xff2ec4 : 0xffc23a;
  return [
    // Barrel body + shoulder hump
    gem(0.95, hide, [0, 1.12, -0.25], [1.0, 0.85, 1.25]),
    gem(0.78, hideDk, [0, 1.36, 0.45], [1.15, 1.05, 1.0]),
    // Armored saddle plate with trim rails
    gem(0.9, iron, [0, 1.62, -0.3], [1.05, 0.4, 1.15]),
    ...sym([
      slab(0.1, 0.12, 1.7, trim, [0.86, 1.5, -0.3]),
      // Tusks curling up and out
      spike([0.22, 0.96, 1.62], [0.42, 1.38, 1.84], 0.09, 5, tusk),
      // Ears, eyes, angry brow
      spike([0.3, 1.6, 0.92], [0.5, 1.9, 0.76], 0.14, 4, hideDk, 0.4),
      oct(0.06, eye, [0.24, 1.3, 1.53], [1.3, 0.8, 0.6]),
      slab(0.22, 0.06, 0.1, INK, [0.22, 1.39, 1.54], [0, 0, -0.35]),
      // Stout legs + dark hooves
      limb([0.55, 0.9, 0.62], [0.55, 0.14, 0.66], 0.21, 0.15, 6, hideDk),
      limb([0.55, 0.9, -0.85], [0.55, 0.14, -0.9], 0.21, 0.15, 6, hideDk),
      taper(0.15, 0.18, 0.16, 6, hoof, [0.55, 0.08, 0.66]),
      taper(0.15, 0.18, 0.16, 6, hoof, [0.55, 0.08, -0.9]),
      // Pauldron plates
      gem(0.36, iron, [0.74, 1.42, 0.5], [0.8, 1.0, 1.1]),
    ]),
    // Head, snout, nostrils
    gem(0.55, hide, [0, 1.2, 1.12], [1.0, 0.9, 1.15]),
    taper(0.27, 0.32, 0.4, 7, snout, [0, 1.02, 1.62], [Math.PI * 0.5, 0, 0]),
    slab(0.07, 0.09, 0.04, INK, [-0.09, 1.04, 1.83]),
    slab(0.07, 0.09, 0.04, INK, [0.09, 1.04, 1.83]),
    // Chanfron head armor with nose horn
    slab(0.52, 0.42, 0.12, iron, [0, 1.44, 1.36], [0.75, 0, 0]),
    spike([0, 1.56, 1.42], [0, 1.88, 1.6], 0.09, 4, ironDk),
    // Studded iron collar (tucked behind the head so it doesn't read as a disc)
    taper(0.6, 0.66, 0.16, 8, ironDk, [0, 1.28, 0.78], [1.35, 0, 0]),
    oct(0.08, trim, [0.5, 1.5, 0.8]),
    oct(0.08, trim, [-0.5, 1.5, 0.8]),
    // Bristle mane + red war crest along the spine
    spike([0, 1.98, 0.72], [0, 2.26, 0.58], 0.12, 4, bristle),
    spike([0, 1.95, 0.3], [0, 2.24, 0.1], 0.13, 4, crest),
    spike([0, 1.88, -0.12], [0, 2.14, -0.36], 0.12, 4, crest),
    spike([0, 1.78, -0.55], [0, 1.98, -0.8], 0.1, 4, bristle),
    // Curly tail
    spike([0, 1.2, -1.38], [0, 1.45, -1.6], 0.06, 4, hideDk),
  ];
}

// ============================================================================
// GRAVEYARD
// ============================================================================

export interface SkeletonStyle {
  bone: number;
  boneDk: number;
  sash: number;
  eye: number;
  armored?: boolean;
  weapon?: 'sword' | 'none';
}

/** Readable skeleton: skull with deep sockets, dark ribcage hollow + ribs, spine, tattered sash, rusty sword. */
export function skeletonParts(o: SkeletonStyle): P[] {
  const { bone, boneDk, sash, eye } = o;
  const metal = 0x6e737a;
  const metalDk = 0x4a4f57;
  const parts: P[] = [
    ...sym([
      slab(0.1, 0.06, 0.2, boneDk, [0.15, 0.03, 0.06]),
      limb([0.15, 0.06, 0.02], [0.14, 0.38, 0.0], 0.04, 0.045, 4, bone),
      oct(0.055, bone, [0.14, 0.39, 0.03]),
      limb([0.14, 0.4, 0], [0.12, 0.68, -0.01], 0.045, 0.05, 4, bone),
      oct(0.06, bone, [0.26, 1.3, 0]),
      // Sockets + ember pupils
      oct(0.075, INK, [0.1, 1.62, 0.27], [1.0, 1.15, 0.55]),
      oct(0.028, eye, [0.1, 1.62, 0.315]),
    ]),
    gem(0.15, bone, [0, 0.72, 0], [1.35, 0.6, 0.85]),
    hem(0.17, 0.25, 0.26, 8, 0.06, sash, [0, 0.62, 0]),
    limb([0, 0.75, -0.04], [0, 1.3, -0.06], 0.035, 0.035, 4, boneDk),
    slab(0.5, 0.06, 0.08, bone, [0, 1.3, 0]),
    // Skull + jaw + nose hole + mouth gap
    gem(0.25, bone, [0, 1.6, 0.05], [1.05, 1.0, 1.1]),
    slab(0.24, 0.1, 0.18, bone, [0, 1.42, 0.12]),
    slab(0.2, 0.025, 0.05, INK, [0, 1.47, 0.2]),
    oct(0.032, INK, [0, 1.53, 0.3]),
    // Arms: left hanging, right raised with the blade
    limb([-0.27, 1.28, 0], [-0.32, 1.02, 0.06], 0.035, 0.032, 4, bone),
    limb([-0.32, 1.02, 0.06], [-0.3, 0.8, 0.18], 0.032, 0.03, 4, bone),
    oct(0.05, boneDk, [-0.3, 0.76, 0.2]),
    limb([0.27, 1.28, 0], [0.36, 1.04, 0.12], 0.035, 0.032, 4, bone),
    limb([0.36, 1.04, 0.12], [0.36, 1.0, 0.36], 0.032, 0.03, 4, bone),
    oct(0.05, boneDk, [0.36, 1.0, 0.4]),
  ];
  if (o.armored) {
    parts.push(
      gem(0.24, metal, [0, 1.12, 0.02], [1.15, 1.05, 0.85]),
      lathe([[0.29, -0.02], [0.28, 0.02], [0.25, 0.18], [0.15, 0.28], [0.001, 0.31]], 7, metal, [0, 1.6, 0.05]),
      slab(0.05, 0.2, 0.05, metalDk, [0, 1.6, 0.33]),
      rock(0.12, metalDk, [-0.27, 1.34, 0], [1.2, 0.8, 1.1]),
      taper(0.27, 0.27, 0.06, 7, 0x6a4a2c, [-0.36, 0.98, 0.3], [Math.PI * 0.5, 0, 0]),
      oct(0.07, metal, [-0.36, 0.98, 0.35]),
    );
  } else {
    // Dark ribcage hollow wrapped by three ribs + sternum
    parts.push(
      rock(0.17, 0x2a2430, [0, 1.1, 0.0], [1.15, 1.15, 0.8]),
      ring(0.19, 0.032, 3, 7, bone, [0, 1.2, 0.0], [Math.PI * 0.5, 0, 0], [1.15, 0.85, 1]),
      ring(0.18, 0.032, 3, 7, bone, [0, 1.09, 0.01], [Math.PI * 0.5, 0, 0], [1.12, 0.85, 1]),
      ring(0.15, 0.03, 3, 7, bone, [0, 0.98, 0.02], [Math.PI * 0.5, 0, 0], [1.1, 0.85, 1]),
      slab(0.05, 0.3, 0.04, bone, [0, 1.1, 0.16]),
    );
  }
  if ((o.weapon ?? 'sword') === 'sword') {
    const rust = 0x8c4f2c;
    const blade = 0xa39a8c;
    parts.push(
      limb([0.36, 0.92, 0.38], [0.36, 1.08, 0.44], 0.022, 0.022, 4, 0x3a2a20),
      slab(0.2, 0.04, 0.05, 0x5a4a3a, [0.36, 1.1, 0.45], [-0.35, 0, 0]),
      bar([0.36, 1.12, 0.46], [0.36, 1.74, 0.68], 0.085, 0.025, blade),
      bar([0.375, 1.3, 0.52], [0.375, 1.5, 0.6], 0.06, 0.03, rust),
      spike([0.36, 1.73, 0.675], [0.36, 1.9, 0.74], 0.06, 4, blade, 0.3),
    );
  }
  return parts;
}

/** Skeleton King miniboss: giant crowned skeleton with royal cloak, soul-fire heart and bone greatsword. */
export function calciumDadParts(): P[] {
  const gold = 0xf2c23a;
  const purple = 0x5b2a86;
  const soul = 0x5cf7ff;
  const boneLt = 0xf8f2e2;
  const parts = scaleParts(skeletonParts({ bone: 0xf3ecd8, boneDk: 0xc9bd9e, sash: purple, eye: soul, weapon: 'none' }), 1.72);
  parts.push(
    hem(0.55, 0.98, 2.3, 8, 0.14, purple, [0, 1.42, -0.42], [0.12, 0, 0], [1.15, 1, 0.35], 3),
    taper(0.62, 0.7, 0.2, 8, 0xf0ecf5, [0, 2.26, -0.02]),
    oct(0.2, soul, [0, 1.9, 0.05], [1, 1.2, 1]),
    // Crown
    taper(0.5, 0.42, 0.3, 6, gold, [0, 3.3, 0.08]),
    spike([0, 3.42, 0.52], [0, 3.72, 0.56], 0.08, 4, gold),
    spike([0.42, 3.42, 0.28], [0.48, 3.68, 0.32], 0.07, 4, gold),
    spike([-0.42, 3.42, 0.28], [-0.48, 3.68, 0.32], 0.07, 4, gold),
    spike([0.3, 3.42, -0.3], [0.34, 3.66, -0.34], 0.07, 4, gold),
    spike([-0.3, 3.42, -0.3], [-0.34, 3.66, -0.34], 0.07, 4, gold),
    oct(0.1, 0xff2ec4, [0, 3.32, 0.52]),
    // Bone greatsword in the right hand
    limb([0.62, 1.55, 0.66], [0.62, 1.86, 0.74], 0.05, 0.05, 5, 0x3a2a20),
    slab(0.55, 0.1, 0.14, gold, [0.62, 1.9, 0.76], [-0.3, 0, 0]),
    bar([0.62, 1.95, 0.78], [0.7, 3.3, 1.2], 0.3, 0.08, boneLt),
    bar([0.625, 2.05, 0.83], [0.69, 3.15, 1.2], 0.08, 0.1, soul),
    spike([0.7, 3.28, 1.19], [0.73, 3.62, 1.3], 0.15, 4, boneLt, 0.3),
  );
  return parts;
}

export type GhostKind = 'Ghost' | 'GreaterGhost' | 'GhostPurple' | 'GhostRed' | 'GhostGrave' | 'GhostInvincible';

/** Teardrop sheet ghost: fading two-tone body, tattered hem, hollow eyes + "O" mouth, droopy arms, tail wisp. */
export function ghostParts(kind: GhostKind): P[] {
  const pal: Record<GhostKind, [number, number, number]> = {
    Ghost: [0xe2f1f7, 0xb0d6ea, 0x9ff6ff],
    GreaterGhost: [0x3d3358, 0x272040, 0xff3b5c],
    GhostPurple: [0xc6aaec, 0x9a7ad0, 0xff7af5],
    GhostRed: [0xf2a4a4, 0xd06a72, 0xfff0a3],
    GhostGrave: [0xc4f5e2, 0x86d8bf, 0xffffff],
    GhostInvincible: [0xff6b85, 0xd93a5c, 0xffe45e],
  };
  const [up, low, eye] = pal[kind];
  const ink = 0x161226;
  const parts: P[] = [
    lathe([[0.5, 1.1], [0.5, 1.5], [0.47, 1.8], [0.38, 2.02], [0.22, 2.16], [0.001, 2.2]], 12, up),
    hemLathe([[0.001, 0.6], [0.68, 0.42], [0.62, 0.6], [0.55, 0.85], [0.5, 1.16]], 12, 0.17, low, undefined, undefined, undefined, kind.length),
    ...sym([
      gem(0.1, ink, [0.17, 1.78, 0.42], [0.85, 1.3, 0.5]),
      oct(0.035, eye, [0.17, 1.76, 0.47]),
      spike([0.42, 1.52, 0.08], [0.66, 1.12, 0.42], 0.17, 5, up, 0.55),
    ]),
    gem(0.075, ink, [0, 1.5, 0.47], [1.0, 1.35, 0.5]),
    spike([0, 0.62, -0.42], [0.05, 0.3, -0.78], 0.16, 5, low),
  ];
  if (kind === 'GreaterGhost') {
    parts.push(
      spike([0, 2.0, -0.15], [0, 2.45, -0.58], 0.28, 5, up),
      ...sym([spike([0.28, 2.0, 0.06], [0.5, 2.36, 0.0], 0.09, 4, 0xff3b5c)]),
    );
  } else if (kind === 'GhostPurple') {
    parts.push(spike([0, 2.05, -0.12], [0, 2.4, -0.5], 0.24, 5, up));
  } else if (kind === 'GhostGrave') {
    parts.push(
      ...sym([
        slab(0.36, 0.5, 0.12, 0x6a7186, [0.64, 1.48, -0.1], [0, -0.2, -0.25]),
        taper(0.18, 0.18, 0.12, 6, 0x6a7186, [0.7, 1.72, -0.1], [Math.PI * 0.5, -0.2, -0.25]),
        ring(0.08, 0.025, 3, 6, 0x4a4f5e, [0.52, 1.28, 0.08], [0, 0.6, 0]),
        ring(0.08, 0.025, 3, 6, 0x4a4f5e, [0.47, 1.17, 0.14], [0, -0.6, 0]),
      ]),
    );
  } else if (kind === 'GhostInvincible') {
    const gold = 0xffd23f;
    parts.push(
      taper(0.36, 0.3, 0.24, 6, gold, [0, 2.2, 0.0]),
      spike([0, 2.3, 0.3], [0, 2.52, 0.33], 0.07, 4, gold),
      spike([0.28, 2.3, 0.1], [0.32, 2.5, 0.12], 0.06, 4, gold),
      spike([-0.28, 2.3, 0.1], [-0.32, 2.5, 0.12], 0.06, 4, gold),
      spike([0, 2.3, -0.3], [0, 2.5, -0.33], 0.06, 4, gold),
      oct(0.09, 0xff2ec4, [0, 2.22, 0.33]),
    );
  }
  return parts;
}

/** Shambling zombie (torn shirt, reaching arm, lolling head) or gaunt crouched ghoul with long claws. */
export function undeadParts(isZombie: boolean): P[] {
  if (isZombie) {
    const skin = 0x86a466;
    const skinDk = 0x5e7a48;
    const shirt = 0x56688a;
    const pants = 0x4a3f5c;
    const bone = 0xe6dcc0;
    const eye = 0xff6a4d;
    return [
      slab(0.15, 0.08, 0.28, 0x2c2430, [-0.16, 0.04, 0.06]),
      slab(0.15, 0.08, 0.28, 0x2c2430, [0.16, 0.04, 0.0], [0, 0.3, 0]),
      limb([-0.14, 0.74, 0], [-0.17, 0.4, 0.1], 0.11, 0.09, 5, pants),
      limb([-0.17, 0.4, 0.1], [-0.16, 0.06, 0.06], 0.09, 0.08, 5, pants),
      limb([0.14, 0.74, 0], [0.16, 0.38, -0.04], 0.11, 0.09, 5, pants),
      limb([0.16, 0.38, -0.04], [0.16, 0.06, 0.0], 0.09, 0.08, 5, skinDk),
      // Torn shirt torso hunched forward
      hem(0.28, 0.32, 0.6, 8, 0.08, shirt, [0, 1.0, 0.05], [0.28, 0, 0], undefined, 2),
      gem(0.16, skinDk, [0.08, 0.92, 0.27], [1.0, 1.0, 0.45]),
      slab(0.18, 0.025, 0.04, bone, [0.08, 0.96, 0.33]),
      slab(0.16, 0.025, 0.04, bone, [0.08, 0.89, 0.33]),
      gem(0.2, shirt, [-0.02, 1.32, 0.12], [1.9, 0.75, 1.1], [0, 0, 0.12]),
      // Lolling head, slack jaw, mismatched glowing eyes, hair tufts
      gem(0.24, skin, [0.06, 1.5, 0.24], [1.0, 1.05, 1.0], [0, 0, 0.3]),
      slab(0.18, 0.09, 0.06, INK, [0.05, 1.4, 0.46], [0, 0, 0.3]),
      oct(0.05, eye, [-0.05, 1.53, 0.45]),
      oct(0.035, eye, [0.13, 1.57, 0.44]),
      spike([0.0, 1.68, 0.2], [-0.04, 1.82, 0.12], 0.05, 3, 0x2c2430),
      spike([0.14, 1.66, 0.2], [0.22, 1.78, 0.1], 0.05, 3, 0x2c2430),
      // Right arm reaching forward, left dangling, torn sleeve
      limb([0.3, 1.32, 0.12], [0.38, 1.28, 0.48], 0.09, 0.08, 5, skin),
      limb([0.38, 1.28, 0.48], [0.36, 1.2, 0.82], 0.08, 0.07, 5, skin),
      rock(0.08, skinDk, [0.36, 1.18, 0.88]),
      hem(0.12, 0.13, 0.16, 6, 0.04, shirt, [0.32, 1.32, 0.2], [1.4, 0, 0]),
      limb([-0.32, 1.3, 0.08], [-0.38, 1.0, 0.2], 0.09, 0.08, 5, skin),
      limb([-0.38, 1.0, 0.2], [-0.36, 0.74, 0.32], 0.08, 0.07, 5, skin),
      rock(0.08, skinDk, [-0.36, 0.7, 0.34]),
    ];
  }
  const skin = 0x9aa59a;
  const skinDk = 0x6c7a72;
  const rag = 0x3e3548;
  const claw = 0xe8e0c8;
  const eye = 0xb8ff3b;
  return [
    ...sym([
      // Crouched digitigrade legs
      limb([0.16, 0.66, -0.05], [0.24, 0.42, 0.22], 0.1, 0.07, 5, skinDk),
      limb([0.24, 0.42, 0.22], [0.2, 0.06, -0.06], 0.07, 0.06, 5, skin),
      slab(0.13, 0.06, 0.24, skinDk, [0.2, 0.03, 0.02]),
      // Long gangly arms dragging to the ground with claws
      limb([0.3, 1.2, 0.2], [0.46, 0.82, 0.36], 0.08, 0.065, 5, skin),
      limb([0.46, 0.82, 0.36], [0.42, 0.36, 0.58], 0.065, 0.055, 5, skin),
      rock(0.08, skinDk, [0.42, 0.32, 0.6]),
      spike([0.38, 0.28, 0.64], [0.36, 0.06, 0.82], 0.03, 3, claw),
      spike([0.45, 0.28, 0.64], [0.48, 0.06, 0.84], 0.03, 3, claw),
      spike([0.5, 0.3, 0.58], [0.6, 0.08, 0.72], 0.03, 3, claw),
      // Pointy bat ears + eyes
      spike([0.17, 1.38, 0.38], [0.42, 1.56, 0.26], 0.07, 4, skin, 0.45),
      oct(0.05, eye, [0.1, 1.33, 0.62], [1.3, 0.8, 0.6]),
    ]),
    hem(0.2, 0.26, 0.3, 8, 0.07, rag, [0, 0.62, 0], undefined, undefined, 5),
    // Hunched gaunt torso with vertebra spikes
    gem(0.27, skin, [0, 1.0, 0.1], [1.05, 1.25, 0.85], [0.75, 0, 0]),
    gem(0.18, skinDk, [0, 0.9, 0.3], [1.0, 1.0, 0.5], [0.6, 0, 0]),
    spike([0, 1.25, -0.08], [0, 1.4, -0.2], 0.05, 4, skinDk),
    spike([0, 1.08, -0.18], [0, 1.2, -0.33], 0.05, 4, skinDk),
    spike([0, 0.88, -0.2], [0, 0.98, -0.36], 0.045, 4, skinDk),
    // Low, jutting bald head with toothy grin
    gem(0.22, skin, [0, 1.3, 0.44], [0.95, 0.9, 1.15]),
    slab(0.24, 0.06, 0.06, INK, [0, 1.2, 0.64]),
    slab(0.2, 0.03, 0.03, claw, [0, 1.225, 0.665]),
    slab(0.3, 0.06, 0.12, skinDk, [0, 1.39, 0.58], [0.3, 0, 0]),
  ];
}

/** Volatile bomb-spider: dark body, glowing striped abdomen with fuse, eye cluster, jointed legs. */
export function boomerSpiderParts(): P[] {
  const body = 0x2c2436;
  const bodyLt = 0x4a3d5a;
  const belly = 0xd8582a;
  const glow = 0xffc23a;
  const eye = 0xffd23f;
  const legs: P[] = [];
  const zs: Array<[number, number, number]> = [[0.5, 0.7, 0.9], [0.3, 0.2, 0.15], [0.1, -0.3, -0.6]];
  for (const [zb, zk, zf] of zs) {
    legs.push(
      limb([0.3, 0.58, zb], [0.78, 0.98, zk], 0.06, 0.05, 3, body),
      limb([0.78, 0.98, zk], [1.08, 0.02, zf], 0.05, 0.03, 3, bodyLt),
    );
  }
  return [
    gem(0.38, body, [0, 0.6, 0.42], [1.1, 0.8, 1.0]),
    rock(0.62, belly, [0, 0.86, -0.42], [1.05, 0.95, 1.15]),
    taper(0.66, 0.66, 0.1, 8, glow, [0, 0.86, -0.42], undefined, [1.05, 1, 1.15]),
    taper(0.5, 0.5, 0.08, 8, glow, [0, 1.22, -0.42], undefined, [1.05, 1, 1.15]),
    limb([0, 1.4, -0.45], [0.05, 1.52, -0.5], 0.05, 0.04, 5, 0x3a2a20),
    oct(0.08, 0xfff0a0, [0.06, 1.56, -0.5]),
    ...sym([
      oct(0.06, eye, [0.12, 0.72, 0.76]),
      oct(0.04, eye, [0.22, 0.78, 0.68]),
      spike([0.08, 0.48, 0.74], [0.06, 0.28, 0.82], 0.04, 3, 0xe8e0c8),
      ...legs,
    ]),
  ];
}

/** Chubby striped bee with big glossy eyes, antennae, stinger and pale wings. */
export function beeParts(): P[] {
  const fur = 0xf2c230;
  const furDk = 0xd99a20;
  const stripe = 0x231c18;
  const wing = 0xdff3ff;
  return [
    gem(0.42, fur, [0, 1.0, -0.2], [1.0, 0.95, 1.25]),
    taper(0.43, 0.43, 0.12, 8, stripe, [0, 1.0, -0.06], [Math.PI * 0.5, 0, 0]),
    taper(0.37, 0.37, 0.12, 8, stripe, [0, 1.0, -0.4], [Math.PI * 0.5, 0, 0]),
    spike([0, 0.98, -0.68], [0, 0.94, -0.98], 0.08, 4, stripe),
    gem(0.27, furDk, [0, 1.06, 0.3]),
    gem(0.24, 0x3a2a20, [0, 1.08, 0.56]),
    ...sym([
      gem(0.12, 0x111018, [0.14, 1.12, 0.7], [0.9, 1.2, 0.6]),
      oct(0.03, 0xffffff, [0.11, 1.17, 0.78]),
      limb([0.06, 1.28, 0.62], [0.16, 1.48, 0.78], 0.015, 0.015, 3, stripe),
      oct(0.04, stripe, [0.16, 1.5, 0.79]),
      gem(0.3, wing, [0.35, 1.38, 0.12], [1.3, 0.12, 0.7], [0, 0.3, 0.4]),
      limb([0.12, 0.88, 0.32], [0.16, 0.66, 0.4], 0.025, 0.02, 3, stripe),
      limb([0.14, 0.86, 0.1], [0.18, 0.64, 0.08], 0.025, 0.02, 3, stripe),
    ]),
  ];
}

/** Squat frog with bulging top eyes, wide mouth, folded legs and back spots (tinted per variant). */
export function frogParts(): P[] {
  const skin = 0x72c250;
  const skinDk = 0x4e8c38;
  const belly = 0xe0eab0;
  return [
    gem(0.52, skin, [0, 0.44, 0], [1.15, 0.78, 1.1]),
    gem(0.36, belly, [0, 0.36, 0.22], [1.2, 0.8, 0.7]),
    slab(0.56, 0.035, 0.05, INK, [0, 0.47, 0.56]),
    oct(0.08, skinDk, [-0.15, 0.78, -0.12], [1.2, 0.4, 1.2]),
    oct(0.07, skinDk, [0.2, 0.74, -0.25], [1.2, 0.4, 1.2]),
    ...sym([
      gem(0.17, skin, [0.24, 0.8, 0.24]),
      gem(0.13, 0xfff6d0, [0.25, 0.84, 0.33]),
      slab(0.12, 0.05, 0.04, INK, [0.25, 0.85, 0.45]),
      limb([0.3, 0.34, 0.34], [0.38, 0.05, 0.46], 0.07, 0.06, 5, skin),
      slab(0.16, 0.04, 0.16, skinDk, [0.4, 0.02, 0.52]),
      gem(0.2, skin, [0.44, 0.24, -0.18], [0.8, 0.65, 1.3]),
      slab(0.18, 0.05, 0.4, skinDk, [0.5, 0.03, -0.04]),
    ]),
  ];
}

/** Flame wisp: layered teardrop fire with flicker tongues, cute eyes and an orbiting ember ring. */
export function wispParts(): P[] {
  const flame = 0xffb43a;
  const flameDk = 0xff7a1f;
  const core = 0xfff3c0;
  return [
    lathe([[0.001, 0.55], [0.3, 0.68], [0.42, 0.92], [0.36, 1.2], [0.2, 1.5], [0.001, 1.85]], 8, flame),
    spike([0.18, 1.2, 0.0], [0.32, 1.72, -0.05], 0.13, 4, flameDk),
    spike([-0.18, 1.15, 0.02], [-0.3, 1.6, -0.08], 0.12, 4, flameDk),
    spike([0, 1.3, -0.18], [0.02, 1.9, -0.3], 0.13, 4, flameDk),
    gem(0.26, core, [0, 0.9, 0.18], [1.0, 1.1, 0.6]),
    oct(0.05, INK, [-0.09, 0.98, 0.34], [1, 1.5, 0.6]),
    oct(0.05, INK, [0.09, 0.98, 0.34], [1, 1.5, 0.6]),
    ring(0.68, 0.05, 3, 10, flameDk, [0, 1.0, 0], [1.2, 0.3, 0]),
    oct(0.12, core, [-0.58, 1.18, 0.28]),
    oct(0.1, core, [0.6, 0.82, -0.26]),
  ];
}

/** Rolling ball of bones with a grinning skull face. */
export function tumbleboneParts(): P[] {
  const bone = 0xeae0c6;
  const boneDk = 0xc2ae88;
  const parts: P[] = [rock(0.5, boneDk, [0, 0.66, 0])];
  const bones: Array<[V3, V3]> = [
    [[-0.62, 0.42, 0.12], [0.62, 0.92, -0.1]],
    [[-0.5, 0.95, -0.3], [0.55, 0.38, 0.28]],
    [[0.1, 0.05, -0.4], [-0.08, 1.28, 0.32]],
    [[-0.3, 0.62, -0.65], [0.32, 0.7, 0.6]],
  ];
  for (const [a, b] of bones) {
    parts.push(limb(a, b, 0.065, 0.065, 4, bone), oct(0.1, bone, a), oct(0.1, bone, b));
  }
  parts.push(
    gem(0.3, bone, [0, 0.72, 0.4], [1, 0.95, 0.9]),
    oct(0.07, INK, [-0.11, 0.76, 0.64], [1, 1.2, 0.6]),
    oct(0.07, INK, [0.11, 0.76, 0.64], [1, 1.2, 0.6]),
    slab(0.2, 0.03, 0.04, INK, [0, 0.6, 0.65]),
  );
  return parts;
}

/** Floating cackling skull: cracked cranium, cheekbones, toothy jaw, purple glow sockets, ghost-flame trail. */
export function floatingSkullParts(): P[] {
  const bone = 0xe8e2d5;
  const boneDk = 0xc9bfa8;
  const glow = 0xc05eff;
  const flame = 0x8a5ae0;
  return [
    gem(0.5, bone, [0, 1.1, -0.02], [1.0, 0.95, 1.05]),
    rock(0.36, bone, [0, 0.88, 0.24], [1.15, 0.8, 0.8]),
    slab(0.42, 0.14, 0.3, boneDk, [0, 0.62, 0.2]),
    slab(0.4, 0.06, 0.05, 0xf8f4ea, [0, 0.72, 0.36]),
    slab(0.38, 0.03, 0.05, INK, [0, 0.68, 0.37]),
    oct(0.05, INK, [0, 0.86, 0.5]),
    bar([0.12, 1.5, 0.22], [0.26, 1.28, 0.4], 0.035, 0.04, 0x6b6250),
    ...sym([
      gem(0.14, INK, [0.19, 1.02, 0.42], [1, 1.1, 0.5]),
      oct(0.05, glow, [0.19, 1.0, 0.48]),
    ]),
    spike([0.0, 1.25, -0.4], [0.0, 1.45, -1.0], 0.22, 5, flame),
    spike([0.25, 1.0, -0.35], [0.38, 1.12, -0.85], 0.15, 4, flame),
    spike([-0.25, 1.0, -0.35], [-0.38, 1.12, -0.85], 0.15, 4, flame),
  ];
}

// ============================================================================
// DESERT
// ============================================================================

/** Hunched mummy with layered tilted bandage bands, one glowing eye and trailing wraps (Tank: gold mask + collar). */
export function mummyParts(isTank: boolean): P[] {
  const s = isTank ? 1.28 : 1.0;
  const wrap = 0xdcd2b8;
  const wrapMid = 0xbcb093;
  const wrapDk = 0x8c8068;
  const gap = 0x3e3428;
  const eye = isTank ? 0x5ef2ff : 0xffb43a;
  const gold = 0xd9a83a;
  const lapis = 0x2a55b8;
  const parts: P[] = [
    ...sym([
      slab(0.18 * s, 0.1, 0.28, wrapDk, [0.17 * s, 0.05, 0.05]),
      limb([0.15 * s, 0.8, -0.02], [0.17 * s, 0.42, 0.02], 0.13 * s, 0.11 * s, 6, wrapMid),
      limb([0.17 * s, 0.42, 0.02], [0.17 * s, 0.1, 0.04], 0.11 * s, 0.1 * s, 6, wrap),
      // Arms stretched forward with dangling strips
      limb([0.38 * s, 1.5, 0.2], [0.44 * s, 1.4, 0.56], 0.1 * s, 0.09 * s, 5, wrap),
      limb([0.44 * s, 1.4, 0.56], [0.38 * s, 1.34, 0.9], 0.09 * s, 0.08 * s, 5, wrapMid),
      rock(0.08 * s, wrapDk, [0.37 * s, 1.33, 0.95]),
      bar([0.45 * s, 1.36, 0.6], [0.47 * s, 1.06, 0.64], 0.07, 0.02, wrapMid),
    ]),
    taper(0.27 * s, 0.28 * s, 0.8, 6, gap, [0, 1.2, 0.08], [0.3, 0, 0]),
    // Trailing loose wrap from the back
    bar([-0.15, 1.0, -0.24], [-0.26, 0.42, -0.42], 0.09, 0.02, wrapMid),
  ];
  const radii = [0.29, 0.31, 0.34, 0.37, 0.38, 0.33];
  for (let i = 0; i < radii.length; i++) {
    const r = radii[i]! * s;
    const odd = i % 2 === 1;
    parts.push(taper(r * 0.96, r, 0.15, 6, odd ? wrapMid : wrap, [0, 0.84 + i * 0.14, 0.02 + i * 0.045], [0.3 + (odd ? 0.1 : -0.06), 0, odd ? 0.14 : -0.12]));
  }
  parts.push(
    gem(0.24, wrap, [0, 1.58, 0.26], [1.9 * s, 0.7, 1.0]),
    gem(0.25, wrap, [0, 1.78, 0.36]),
  );
  if (isTank) {
    parts.push(
      // Gold death mask with cyan eyes + striped nemes lappets + usekh collar + chest gem
      gem(0.2, gold, [0, 1.76, 0.5], [1.0, 1.15, 0.5]),
      oct(0.045, eye, [-0.08, 1.8, 0.6], [1.4, 0.7, 0.6]),
      oct(0.045, eye, [0.08, 1.8, 0.6], [1.4, 0.7, 0.6]),
      ...sym([
        bar([0.26, 1.9, 0.32], [0.3, 1.5, 0.42], 0.14, 0.1, gold),
        bar([0.275, 1.76, 0.36], [0.285, 1.68, 0.38], 0.15, 0.11, lapis),
      ]),
      taper(0.58, 0.5, 0.1, 8, gold, [0, 1.58, 0.3], [0.3, 0, 0]),
      taper(0.6, 0.6, 0.05, 8, lapis, [0, 1.54, 0.29], [0.3, 0, 0]),
      oct(0.12, eye, [0, 1.32, 0.56]),
    );
  } else {
    parts.push(
      taper(0.255, 0.255, 0.08, 6, wrapMid, [0, 1.84, 0.36], [0.2, 0, 0.5]),
      taper(0.26, 0.26, 0.07, 6, wrapDk, [0, 1.7, 0.36], [-0.25, 0, -0.15]),
      slab(0.12, 0.08, 0.04, gap, [-0.09, 1.79, 0.59]),
      oct(0.045, eye, [-0.09, 1.79, 0.615]),
    );
  }
  return parts;
}

/** Low wide scorpion: segmented plates, arched segmented tail with venom stinger, open pincers, 8 jointed legs. */
export function scorpionParts(isMb: boolean): P[] {
  const shell = isMb ? 0x8a2433 : 0xb05a2e;
  const shellDk = isMb ? 0x4e1220 : 0x6a2f1a;
  const belly = isMb ? 0xd9a63a : 0xdc9a5c;
  const leg = isMb ? 0x3a0f18 : 0x4a2416;
  const venom = 0x9cff4a;
  const gold = 0xe0b040;
  const legs: P[] = [];
  for (let k = 0; k < 4; k++) {
    const zb = 0.45 - k * 0.3;
    legs.push(
      limb([0.45, 0.48, zb], [0.95, 0.78, zb + 0.05 - k * 0.08], 0.06, 0.05, 3, leg),
      limb([0.95, 0.78, zb + 0.05 - k * 0.08], [1.22, 0.02, zb + 0.1 - k * 0.2], 0.05, 0.03, 3, leg),
    );
  }
  const tail: V3[] = [[0, 0.72, -1.02], [0, 1.12, -1.18], [0, 1.56, -1.1], [0, 1.94, -0.84], [0, 2.12, -0.44]];
  const parts: P[] = [
    gem(0.55, shell, [0, 0.5, 0.5], [1.15, 0.5, 1.0]),
    rock(0.6, shellDk, [0, 0.52, -0.05], [1.12, 0.48, 0.8]),
    rock(0.52, shell, [0, 0.55, -0.45], [1.0, 0.5, 0.75]),
    rock(0.4, shellDk, [0, 0.58, -0.8], [0.9, 0.55, 0.7]),
  ];
  for (let i = 0; i < tail.length; i++) {
    parts.push(rock(0.24 - i * 0.018, i % 2 ? shellDk : shell, tail[i]!, [1, 0.9, 1.1]));
  }
  parts.push(
    rock(0.19, belly, [0, 2.0, -0.08], [1, 1, 1.3]),
    spike([0, 1.94, 0.04], [0, 1.66, 0.34], 0.09, 5, venom),
    ...sym([
      limb([0.4, 0.5, 0.82], [0.72, 0.55, 1.08], 0.1, 0.09, 5, shell),
      limb([0.72, 0.55, 1.08], [0.7, 0.6, 1.3], 0.09, 0.1, 5, shellDk),
      gem(0.22, shell, [0.7, 0.62, 1.42], [1.0, 0.75, 1.2]),
      spike([0.78, 0.68, 1.52], [0.66, 0.68, 1.84], 0.08, 4, belly),
      spike([0.64, 0.56, 1.52], [0.72, 0.58, 1.78], 0.06, 4, shellDk),
      oct(0.05, venom, [0.14, 0.78, 0.9]),
      ...legs,
    ]),
  );
  if (isMb) {
    parts.push(
      taper(0.26, 0.21, 0.16, 6, gold, [0, 0.82, 0.58]),
      spike([0, 0.88, 0.82], [0, 1.08, 0.86], 0.06, 4, gold),
      spike([0.2, 0.88, 0.5], [0.24, 1.06, 0.5], 0.05, 4, gold),
      spike([-0.2, 0.88, 0.5], [-0.24, 1.06, 0.5], 0.05, 4, gold),
      slab(1.1, 0.06, 0.14, gold, [0, 0.76, -0.05]),
    );
  }
  return parts;
}

/** Ribbed saguaro creature with angry face, raised arms, spines and a blossom "cannon" on top. */
export function cactusParts(): P[] {
  const g = 0x5e9a48;
  const gDk = 0x3f6e35;
  const spine = 0xf0e4bc;
  const flower = 0xff5c8a;
  const flowerC = 0xffd23f;
  const body = latheGeo([[0.001, 0], [0.42, 0.02], [0.45, 0.4], [0.41, 1.25], [0.37, 1.62], [0.27, 1.86], [0.001, 1.96]], 16);
  const parts: P[] = [
    part(ribify(body, 16, 0.16), g),
    // Saguaro arms
    limb([0.36, 1.0, 0], [0.72, 1.05, 0], 0.15, 0.14, 6, g),
    limb([0.72, 1.0, 0], [0.76, 1.52, 0], 0.14, 0.12, 6, g),
    gem(0.13, g, [0.76, 1.54, 0], [1, 0.8, 1]),
    limb([-0.36, 0.8, 0], [-0.68, 0.82, 0.05], 0.14, 0.13, 6, g),
    limb([-0.68, 0.78, 0.05], [-0.72, 1.16, 0.08], 0.13, 0.11, 6, g),
    gem(0.12, g, [-0.72, 1.18, 0.08], [1, 0.8, 1]),
    // Angry face
    slab(0.13, 0.07, 0.05, INK, [0.15, 1.34, 0.42], [0, 0, 0.35]),
    slab(0.13, 0.07, 0.05, INK, [-0.15, 1.34, 0.42], [0, 0, -0.35]),
    slab(0.16, 0.05, 0.06, gDk, [0.12, 1.45, 0.41], [0, 0, 0.45]),
    slab(0.16, 0.05, 0.06, gDk, [-0.12, 1.45, 0.41], [0, 0, -0.45]),
    gem(0.09, INK, [0, 1.12, 0.42], [1.2, 1.0, 0.45]),
    // Spines
    spike([0.38, 0.6, 0.18], [0.5, 0.64, 0.24], 0.025, 3, spine),
    spike([-0.36, 1.4, 0.18], [-0.48, 1.44, 0.24], 0.025, 3, spine),
    spike([0.2, 0.4, 0.4], [0.26, 0.42, 0.52], 0.025, 3, spine),
    spike([-0.2, 0.7, 0.4], [-0.26, 0.72, 0.52], 0.025, 3, spine),
    spike([0.3, 1.7, 0.1], [0.4, 1.76, 0.14], 0.025, 3, spine),
    spike([0.8, 1.3, 0.12], [0.86, 1.32, 0.24], 0.025, 3, spine),
    // Little root feet
    ...sym([gem(0.14, gDk, [0.22, 0.06, 0.14], [1.2, 0.6, 1.4])]),
    // Blossom cannon
    gem(0.08, flowerC, [0, 2.0, 0]),
  ];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    parts.push(oct(0.12, flower, [Math.sin(a) * 0.13, 1.97, Math.cos(a) * 0.13], [1, 0.4, 1], [0, a, 0]));
  }
  return parts;
}

// ============================================================================
// STAGE BOSS RIGS (articulated groups — parts per group)
// ============================================================================

export interface RigPartSet {
  body: P[];
  crown: P[];
  crownAlt?: P[];
  leftArm: P[];
  rightArm: P[];
}

/** Gnarled bark Ent (Lil Bark / Chad Bark / Vader Bark) — tiers recolor bark, moss and leaves. */
export function entRigParts(tier: number): RigPartSet {
  const isT2 = tier === 2;
  const isT3 = tier >= 3;
  const barkLight = isT3 ? 0x7a4430 : isT2 ? 0x66587a : 0x8a6a3c;
  const barkMid = isT3 ? 0x5a2e20 : isT2 ? 0x4a3d60 : 0x6a4c28;
  const barkDark = isT3 ? 0x381a14 : isT2 ? 0x2f2440 : 0x45301a;
  const face = isT3 ? 0x92573c : isT2 ? 0x7c6e92 : 0xa3824e;
  const moss = isT3 ? 0xb8452a : isT2 ? 0x7a52b8 : 0x55823a;
  const leafA = isT3 ? 0xd2603a : isT2 ? 0x8c6ad0 : 0x6a9c40;
  const leafB = isT3 ? 0xe89a48 : isT2 ? 0xa98ae6 : 0x8cbc52;
  const leafC = isT3 ? 0x9a3424 : isT2 ? 0x5e4296 : 0x4a7a32;
  const mouth = 0x160e0a;

  const body: P[] = [
    ...sym([
      // Rooted feet with splayed root tendrils
      gem(0.6, barkDark, [0.95, 0.3, 0.12], [1.1, 0.6, 1.3]),
      spike([0.95, 0.28, 0.6], [1.3, 0.02, 1.42], 0.24, 5, barkDark),
      spike([1.3, 0.28, 0.1], [2.0, 0.02, 0.18], 0.22, 5, barkMid),
      spike([0.72, 0.28, -0.32], [0.9, 0.02, -1.05], 0.2, 5, barkDark),
      // Gnarled legs + knee knots
      limb([0.95, 0.5, 0.1], [0.9, 1.8, 0.05], 0.5, 0.42, 6, barkMid),
      limb([0.9, 1.8, 0.05], [0.8, 3.05, 0.0], 0.44, 0.52, 6, barkLight),
      gem(0.3, barkDark, [0.94, 1.82, 0.34]),
      // Bark ridges on the chest
      bar([0.98, 3.6, 0.72], [1.28, 5.3, 1.1], 0.2, 0.16, barkDark),
      // Mossy shoulders + arm sockets
      gem(0.65, moss, [1.3, 6.2, 0.0], [1.4, 0.45, 1.1], [0, 0, -0.25]),
      gem(0.72, barkMid, [1.85, 5.72, 0.05]),
      // Angry V brows
      bar([0.06, 6.0, 1.32], [0.86, 6.24, 1.16], 0.26, 0.32, barkDark),
      // Wooden teeth + root beard
      spike([0.3, 4.72, 1.38], [0.32, 4.98, 1.42], 0.07, 4, face),
      spike([0.15, 5.14, 1.38], [0.13, 4.9, 1.42], 0.07, 4, face),
      spike([0.42, 4.74, 1.18], [0.52, 4.24, 1.26], 0.18, 5, moss),
      // Moss tufts
      rock(0.32, moss, [0.7, 3.4, 0.82], [1.3, 0.6, 1]),
    ]),
    gem(1.0, barkDark, [0, 3.3, 0.0], [1.15, 0.55, 0.75]),
    // V-tapered gnarled bark torso (lathe, flattened front-to-back)
    lathe([[0.9, 3.0], [1.05, 3.6], [1.45, 4.6], [1.75, 5.5], [1.65, 6.1], [1.1, 6.6], [0.4, 6.82]], 7, barkLight, [0, 0, 0.05], undefined, [1, 1, 0.72]),
    // Carved face plate, branch nose, deep mouth, root beard
    gem(0.95, face, [0, 5.45, 0.95], [1.0, 1.15, 0.45]),
    spike([0, 5.5, 1.3], [0, 5.12, 1.86], 0.17, 5, barkMid),
    slab(1.0, 0.42, 0.3, mouth, [0, 4.92, 1.26]),
    spike([0, 4.7, 1.24], [0, 4.06, 1.34], 0.26, 5, moss),
    // Hollow knot on the belly
    gem(0.22, mouth, [0.42, 4.05, 1.08], [1, 1.3, 0.5]),
  ];

  const crown: P[] = [
    ...sym([
      limb([0.45, 0.3, 0.0], [1.45, 1.55, -0.1], 0.3, 0.18, 5, barkDark),
      limb([1.45, 1.55, -0.1], [2.3, 1.95, 0.05], 0.17, 0.08, 5, barkMid),
      limb([0.95, 0.92, -0.05], [1.25, 2.05, -0.3], 0.13, 0.06, 5, barkMid),
    ]),
    limb([0, 0.4, -0.3], [0.1, 1.6, -0.5], 0.28, 0.14, 5, barkDark),
  ];
  const crownAlt: P[] = [
    gem(1.0, leafA, [0, 1.75, -0.35], [1.4, 0.8, 1.1]),
    rock(0.7, leafB, [0.1, 2.35, -0.5], [1.2, 0.7, 1.0]),
    ...sym([
      gem(0.72, leafB, [1.42, 1.85, -0.12], [1.2, 0.75, 1.0]),
      rock(0.6, leafC, [2.25, 1.98, 0.05], [1.1, 0.75, 1]),
      rock(0.5, leafC, [0.72, 2.25, 0.28]),
      rock(0.36, leafA, [1.25, 2.3, -0.4]),
    ]),
  ];

  const leftArm: P[] = [
    limb([-0.15, 0.0, 0.0], [-0.55, -2.0, 0.25], 0.55, 0.45, 6, barkMid),
    gem(0.5, barkDark, [-0.55, -2.0, 0.25]),
    limb([-0.55, -2.0, 0.25], [-0.7, -3.8, 0.6], 0.48, 0.6, 6, barkLight),
    bar([-0.95, -2.4, 0.5], [-1.08, -3.6, 0.75], 0.16, 0.14, barkDark),
    // Twig offshoot with a leafy moss tuft
    spike([-0.5, -1.2, 0.2], [-1.35, -0.55, 0.0], 0.14, 4, barkMid),
    rock(0.36, moss, [-1.35, -0.5, 0.0]),
    // Gnarled knot fist with root-claw fingers
    gem(0.85, barkDark, [-0.72, -4.4, 0.72], [1.0, 0.9, 1.05]),
    spike([-0.4, -4.8, 1.1], [-0.32, -5.25, 1.45], 0.2, 4, barkMid),
    spike([-0.82, -4.92, 1.15], [-0.86, -5.3, 1.5], 0.2, 4, barkMid),
    spike([-1.2, -4.7, 0.9], [-1.45, -5.1, 1.12], 0.18, 4, barkMid),
  ];
  return { body, crown, crownAlt, leftArm, rightArm: mirrorX(leftArm) };
}

/** Anubis pharaoh: long linen robe, gold/lapis usekh collar, striped nemes, jackal head, crook + ankh-was staff. */
export function pharaohRigParts(trimHex: number, gemHex: number): RigPartSet {
  const gold = 0xf2c23a;
  const goldDk = 0xb8862a;
  const linen = 0xf0e6cc;
  const linenDk = 0xcfc2a2;
  const skin = 0x231f30;
  const skinLt = 0x3a3450;
  const lapis = trimHex;

  const lapStripe = (a: V3, b: V3, t: number): P => bar(lerp3(a, b, t - 0.05), lerp3(a, b, t + 0.05), 0.4, 0.2, lapis);
  const lapA: V3 = [0.62, 4.62, 0.26];
  const lapB: V3 = [0.72, 3.66, 0.5];

  const body: P[] = [
    ...sym([
      slab(0.4, 0.15, 0.7, goldDk, [0.45, 0.08, 0.2]),
      // Nemes lappets falling over the collar, gold with lapis stripes
      bar(lapA, lapB, 0.38, 0.18, gold),
      lapStripe(lapA, lapB, 0.28),
      lapStripe(lapA, lapB, 0.55),
      lapStripe(lapA, lapB, 0.82),
      // Tall jackal ears with gold inner
      spike([0.3, 5.2, 0.12], [0.45, 6.25, 0.0], 0.25, 4, skin, 0.5),
      spike([0.31, 5.25, 0.18], [0.44, 6.05, 0.08], 0.13, 4, gold, 0.5),
    ]),
    // Long linen robe with front gold apron
    lathe([[1.3, 0.1], [1.15, 0.8], [0.95, 1.7], [0.85, 2.32]], 8, linen),
    taper(1.32, 1.32, 0.1, 8, linenDk, [0, 0.12, 0]),
    bar([0, 2.2, 0.92], [0, 0.4, 1.26], 0.5, 0.08, gold),
    bar([0, 1.9, 0.98], [0, 1.7, 1.02], 0.52, 0.1, lapis),
    bar([0, 1.3, 1.08], [0, 1.1, 1.12], 0.52, 0.1, lapis),
    bar([0, 0.7, 1.18], [0, 0.5, 1.22], 0.52, 0.1, lapis),
    taper(0.9, 0.9, 0.22, 8, gold, [0, 2.32, 0]),
    taper(0.93, 0.93, 0.08, 8, lapis, [0, 2.32, 0]),
    // Obsidian V-torso
    lathe([[0.82, 2.3], [1.0, 3.0], [1.25, 3.6], [1.05, 3.95], [0.45, 4.15]], 7, skin, undefined, undefined, [1, 1, 0.75]),
    // Layered usekh broad collar
    taper(1.45, 1.25, 0.18, 10, gold, [0, 3.82, 0], undefined, [1, 1, 0.85]),
    taper(1.3, 1.1, 0.12, 10, lapis, [0, 3.96, 0], undefined, [1, 1, 0.85]),
    taper(1.12, 0.92, 0.12, 10, gold, [0, 4.07, 0], undefined, [1, 1, 0.85]),
    oct(0.22, gemHex, [0, 3.66, 1.12], [1, 1.2, 0.6]),
    // Nemes headcloth + stripes + queue
    gem(0.82, gold, [0, 4.78, -0.18], [1.15, 1.0, 1.0]),
    taper(0.9, 0.95, 0.1, 8, lapis, [0, 4.98, -0.18], undefined, [1.1, 1, 0.98]),
    taper(0.86, 0.92, 0.1, 8, lapis, [0, 4.6, -0.18], undefined, [1.12, 1, 1.0]),
    limb([0, 4.4, -0.85], [0, 3.6, -0.95], 0.22, 0.14, 6, gold),
    // Jackal head + long muzzle + nose
    gem(0.6, skin, [0, 4.78, 0.25], [0.95, 1.0, 1.05]),
    limb([0, 4.62, 0.7], [0, 4.46, 1.48], 0.28, 0.12, 5, skin),
    oct(0.1, INK, [0, 4.5, 1.52]),
    slab(0.04, 0.04, 0.6, gold, [0, 4.74, 0.95], [-0.2, 0, 0]),
    slab(0.5, 0.06, 0.12, skinLt, [0, 4.98, 0.72], [0.2, 0, 0]),
  ];

  const crown: P[] = [
    // Floating sun disc lifted above the ears
    ring(0.74, 0.12, 6, 12, gold, [0, 1.0, 0]),
    taper(0.62, 0.62, 0.08, 10, goldDk, [0, 1.0, 0], [Math.PI * 0.5, 0, 0]),
    oct(0.42, gemHex, [0, 1.0, 0.08]),
    spike([0.55, 0.45, 0], [0.75, 0.85, 0], 0.1, 4, gold),
    spike([-0.55, 0.45, 0], [-0.75, 0.85, 0], 0.1, 4, gold),
  ];

  const arm = (side: 1 | -1): P[] => [
    gem(0.48, gold, [-0.05 * side, 0, 0], [1, 0.85, 1]),
    limb([-0.1 * side, -0.1, 0], [-0.25 * side, -1.1, 0.25], 0.27, 0.23, 6, skin),
    limb([-0.25 * side, -1.1, 0.25], [-0.2 * side, -1.9, 0.75], 0.23, 0.2, 6, skin),
    limb(lerp3([-0.25 * side, -1.1, 0.25], [-0.2 * side, -1.9, 0.75], 0.45), lerp3([-0.25 * side, -1.1, 0.25], [-0.2 * side, -1.9, 0.75], 0.9), 0.26, 0.24, 7, gold),
    taper(0.3, 0.3, 0.12, 7, lapis, [-0.18 * side, -0.62, 0.12], [0.24, 0, 0]),
    gem(0.22, skin, [-0.2 * side, -2.0, 0.85]),
  ];
  const leftArm: P[] = [
    ...arm(1),
    // Crook (heka) with striped hook
    limb([-0.2, -2.7, 0.9], [-0.2, -0.75, 1.0], 0.07, 0.07, 6, gold),
    ring(0.24, 0.07, 4, 8, lapis, [-0.2, -0.75, 1.24], [0, Math.PI * 0.5, 0], undefined, Math.PI),
  ];
  const rightArm: P[] = [
    ...arm(-1),
    // Towering ankh-was staff
    limb([0.2, -3.4, 0.95], [0.2, 1.25, 1.2], 0.1, 0.09, 6, gold),
    ring(0.42, 0.1, 4, 10, gold, [0.2, 1.78, 1.22]),
    slab(0.92, 0.16, 0.16, gold, [0.2, 1.3, 1.21]),
    oct(0.16, gemHex, [0.2, 1.78, 1.22]),
    taper(0.16, 0.16, 0.14, 6, lapis, [0.2, 0.6, 1.17]),
  ];
  return { body, crown, leftArm, rightArm };
}

/** Big Bob the Ghost King: tattered royal robe, ermine mantle, draped chains, giant skull, manacled claws. */
export function bigBobRigParts(): RigPartSet {
  const robe = 0x3a2766;
  const robeDk = 0x261a48;
  const mantle = 0x7a3cb8;
  const ermine = 0xf2eef8;
  const spectral = 0x5fe8f5;
  const skull = 0xdcefff;
  const skullDk = 0xa9c6dc;
  const iron = 0x5a5f72;
  const gold = 0xffd23f;
  const ink = 0x0b0817;

  const robeProfile: Array<[number, number]> = [[0.001, 1.6], [2.4, 0.9], [2.25, 2.2], [2.0, 3.6], [1.8, 4.8], [1.75, 5.6]];
  const robeR = (y: number): number => {
    for (let i = 1; i < robeProfile.length; i++) {
      const a = robeProfile[i - 1]!;
      const b = robeProfile[i]!;
      if (y <= b[1]) {
        const t = (y - a[1]) / Math.max(1e-4, b[1] - a[1]);
        return a[0] + (b[0] - a[0]) * Math.max(0, Math.min(1, t));
      }
    }
    return 1.75;
  };

  const body: P[] = [
    part(ribify(jagBottom(latheGeo(robeProfile, 28), 28, 0.62, 7), 28, 0.12), robe),
    // Scalloped shoulder fall and a second bell of pleats, pulled out behind the spine.
    part(ribify(jagBottom(latheGeo([[2.86, 2.38], [2.5, 3.04], [2.16, 4.22], [2.28, 5.46]], 24), 24, 0.88, 8), 24, 0.15),
      0x5a309b, [0,0,-1.0], [0.21, 0, 0], [1, 1, 1.08]),
    part(ribify(jagBottom(latheGeo([[2.82,4.12], [2.6,4.75], [2.27,5.64]], 24), 24, 0.6, 2),24,0.1),
      mantle, [0,0,-0.24], undefined, [1,1,0.85]),
    hemLathe([[0.001, 1.3], [1.95, 0.55], [1.9, 1.4]], 12, 0.36, spectral, undefined, [0, Math.PI / 12, 0], undefined, 11),
    lathe([[1.75, 5.5], [1.6, 6.0], [1.2, 6.4]], 12, robeDk),
    // Royal mantle + ermine collar with spots
    lathe([[2.52,5.05],[2.68,5.36],[2.38,5.76],[1.74,5.92]], 16, mantle),
    taper(2.72, 2.64, 0.13, 16, gold, [0,5.28,0]),
    taper(2.0, 2.25, 0.4, 10, ermine, [0, 6.08, 0]),
    // Giant skull: cranium, cheeks, jaw, teeth, sockets, nasal cavity
    gem(1.5, skull, [0, 7.1, 0.2], [1.08, 1.0, 1.0]),
    rock(1.0, skull, [0, 6.42, 0.72], [1.2, 0.7, 0.85]),
    slab(1.5, 0.5, 1.0, skullDk, [0, 5.92, 0.78]),
    slab(1.3, 0.16, 0.12, 0xf6fbff, [0, 6.12, 1.3]),
    slab(1.25, 0.1, 0.1, ink, [0, 6.02, 1.3]),
    oct(0.22, ink, [0, 6.65, 1.48], [1, 1.3, 0.6]),
    // Crown-shaped clasp and suspended ghost light
    oct(0.44, gold, [0,5.43,2.68], [1.18,1.23,0.43]),
    oct(0.32, spectral, [0,5.43,2.83], [1,1.23,0.42]),
    spike([0, 5.18, 2.7], [0, 4.25, 2.83], 0.2, 5, spectral),
    // Tattered robe tails at the back
    spike([0, 2.4, -1.9], [0, 0.6, -2.6], 0.6, 5, robeDk),
  ];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    body.push(slab(0.14, 0.2, 0.06, ink, [Math.sin(a) * 2.18, 6.0, Math.cos(a) * 2.18], [0, a, 0]));
  }
  body.push(
    ...sym([
      gem(0.42, ink, [0.54, 7.15, 1.52], [1.15, 1.2, 0.5]),
      spike([0.63, 5.52, 2.51], [0.97, 4.73, 2.66], 0.17, 5, gold),
    ]),
  );
  // Diadem motif repeated on the back and the ghost lights hanging off the mantle.
  body.push(oct(0.66, gold, [0,4.61,-2.56], [1,1.5,0.36]),
    oct(0.44, spectral, [0,4.61,-2.75], [1,1.5,0.36]));
  for (const side of [-1,1]) {
    body.push(
      limb([side * 1.8,5.62,-1.44], [0,4.58,-2.58], 0.09,0.06,5,gold),
      limb([side * 1.68,2.5,-2.28], [side * 2.96,1.46,-3.56], 0.32,0.2,5,spectral),
      spike([side * 2.96,1.46,-3.56], [side * 3.24,2.16,-5.46],0.21,5,spectral),
      spike([side * 1.46,1.64,-1.49], [side * 2.21,0.45,-4.5],0.32,5,0x739cff),
    );
  }
  // Iron chain draped diagonally across the robe front (left shoulder → right hip)
  const links = 9;
  for (let i = 0; i < links; i++) {
    const t = i / (links - 1);
    const x = -1.25 + t * 2.3;
    const y = 5.15 - t * 2.75 - Math.sin(t * Math.PI) * 0.25;
    const r = robeR(y);
    const z = Math.sqrt(Math.max(0.05, r * r - x * x)) + 0.08;
    const yaw = Math.atan2(x, z);
    body.push(ring(0.2, 0.065, 3, 6, iron, [x, y, z], [0, yaw + (i % 2 ? Math.PI * 0.5 : 0), -0.85], [1, 1.35, 1]));
  }

  // Gold crown band with tall jeweled points + spectral halo ring
  const crown: P[] = [
    taper(1.55, 1.25, 0.95, 8, gold, [0, 0.45, 0]),
    taper(1.58, 1.58, 0.14, 8, 0xc9982a, [0, 0.12, 0]),
    oct(0.38, 0xff2ec4, [0, 0.5, 1.45], [1, 1.2, 0.6]),
    ring(2.2, 0.12, 4, 14, spectral, [0, 0.2, 0], [Math.PI * 0.5, 0, 0]),
  ];
  const crownPts: Array<[number, number]> = [[0, 1.3], [-1.1, 0.62], [1.1, 0.62], [-0.92, -0.9], [0.92, -0.9]];
  for (const [x, z] of crownPts) {
    const tip: V3 = [x * 1.37, z > 1 ? 2.42 : 2.05, z * 1.37];
    crown.push(spike([x, 0.82, z], tip, 0.48, 4, gold), oct(0.22, spectral, tip, [1,1.65,1]),
      oct(0.21, spectral, [x*1.15,0.48,z*1.15]));
  }

  const arm = (): P[] => [
    limb([-0.1, 0, 0], [-0.85, -2.1, 1.2], 0.6, 0.9, 7, robe),
    hem(0.95, 1.05, 0.5, 8, 0.2, mantle, [-0.88, -2.22, 1.28], orient([-0.1, 0, 0], [-0.85, -2.1, 1.2]).rot, undefined, 5),
    gem(0.5, skull, [-1.0, -2.55, 1.55]),
    spike([-0.8, -2.75, 1.85], [-0.75, -3.2, 2.3], 0.13, 4, skull),
    spike([-1.05, -2.85, 1.9], [-1.08, -3.3, 2.35], 0.13, 4, skull),
    spike([-1.3, -2.75, 1.75], [-1.45, -3.15, 2.15], 0.12, 4, skull),
    taper(0.5, 0.5, 0.2, 8, iron, [-0.98, -2.3, 1.45], orient([-0.1, 0, 0], [-0.85, -2.1, 1.2]).rot),
    ring(0.18, 0.06, 3, 6, iron, [-1.0, -2.75, 1.3], [0, 0, 0]),
    ring(0.18, 0.06, 3, 6, iron, [-1.0, -3.08, 1.3], [0, Math.PI * 0.5, 0]),
    ring(0.18, 0.06, 3, 6, iron, [-1.0, -3.41, 1.3], [0, 0, 0]),
  ];
  const leftArm = arm();
  const rightArm = mirrorX(leftArm);
  // Suspended reliquary on the manacle and a long, forked sceptre.
  leftArm.push(
    taper(0.3,0.59,0.4,6,gold,[-1,-3.85,1.3]),
    oct(0.54,spectral,[-1,-4.4,1.3],[1,1.48,1]),
    taper(0.56,0.26,0.34,6,iron,[-1,-5.02,1.3]));
  rightArm.push(
    limb([1,-4.9,1.8],[1.66,1.12,1.8],0.11,0.16,7,gold),
    ring(0.77,0.14,5,10,gold,[1.7,1.72,1.8]),
    oct(0.48,spectral,[1.7,1.72,1.8],[1,1.47,1]),
    spike([2.36,1.84,1.8],[2.58,3.06,1.8],0.24,5,gold),
    spike([1.04,1.84,1.8],[0.86,3.06,1.8],0.24,5,gold));
  return { body, crown, leftArm, rightArm };
}
