/**
 * KRUNKEDBONK — Stylized Hero Sculpt Kit (Sprint 3A hero facelift)
 *
 * Shared chunky low-poly proportions for all 21 playable heroes so the cast reads as one family:
 * - Tapered faceted limbs (6-segment tapered cylinders + dodecahedron joints)
 * - Slightly oversized heads, mitten hands and boots for charm & readability at gameplay distance
 * - Strong value grouping (dark boots/belts, mid body, bright accent) + one small emissive accent
 * - Capes, hoods, scarf tails, bushy tails, skateboard & hoverboard helpers
 *
 * Conventions: rig root origin at the feet, +Z forward, +Y up. Limb pivots sit at the shoulder / hip and
 * the limb hangs along -Y so EntityInstancer's pose code can swing them with rotation.x (negative = forward).
 * All geometry is built once at rig construction; nothing here runs per-frame.
 */

import * as THREE from 'three';
import { createMkToonMaterial } from '../render/toonShader';
import { extrudePolyPart, lathePart, type SculptPart, type V3 } from './SculptedMeshes';

type Part = SculptPart;

export interface HeroPalette {
  primary: number;
  secondary: number;
  accent: number;
  skin: number;
  boots: number;
  weapon: number;
  weaponGlow: number;
  scale: number;
}

export type DiceFace = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

/** Build context handed over by ProceduralLowPolyPack.buildCharacterRig (pivots + mesh factories + outputs). */
export interface HeroBuildContext {
  readonly characterId: string;
  readonly pal: HeroPalette;
  readonly root: THREE.Group;
  readonly bodyPivot: THREE.Group;
  readonly headPivot: THREE.Group;
  readonly leftArm: THREE.Group;
  readonly rightArm: THREE.Group;
  readonly leftLeg: THREE.Group;
  readonly rightLeg: THREE.Group;
  readonly weaponPivot: THREE.Group;
  /** Merge parts into one outlined toon mesh (1 mesh + 1 outline). */
  add(parent: THREE.Object3D, parts: readonly Part[]): THREE.Mesh;
  /** Merge parts into one outlined emissive mesh using the hero's weaponGlow material. */
  addGlow(parent: THREE.Object3D, parts: readonly Part[]): THREE.Mesh;
  /** Append the equipped hat, re-fitted (uniform scale `s`, forward offset `z`) to this hero's head top. */
  addHat(parts: Part[], headTopY: number, s?: number, z?: number): void;
  addDicePips(parts: Part[], face: DiceFace, pipCount: number, half: number, centerY: number): void;
  trackGeometry(geo: THREE.BufferGeometry): void;
  trackToonMaterial(mat: THREE.ShaderMaterial): void;
  // ---- outputs ----
  tailPivot: THREE.Group | null;
  capePivot: THREE.Group | null;
  boardPivot: THREE.Group | null;
  wheelPivots: THREE.Object3D[];
  leftWingPivot: THREE.Group | null;
  rightWingPivot: THREE.Group | null;
  auraRing: THREE.Mesh | null;
  hoverMode: 'none' | 'skateboard' | 'hoverboard' | 'float';
}

// ============================================================================
// PRIMITIVE SHORTHANDS
// ============================================================================

const PI = Math.PI;
const HALF_PI = Math.PI * 0.5;

const box = (w: number, h: number, d: number, color: number, pos?: V3, rot?: V3, scale?: V3): Part =>
  ({ geo: new THREE.BoxGeometry(w, h, d), color, pos, rot, scale });
const cyl = (rt: number, rb: number, h: number, seg: number, color: number, pos?: V3, rot?: V3, scale?: V3): Part =>
  ({ geo: new THREE.CylinderGeometry(rt, rb, h, seg), color, pos, rot, scale });
const cone = (r: number, h: number, seg: number, color: number, pos?: V3, rot?: V3, scale?: V3): Part =>
  ({ geo: new THREE.ConeGeometry(r, h, seg), color, pos, rot, scale });
const dodec = (r: number, color: number, pos?: V3, rot?: V3, scale?: V3): Part =>
  ({ geo: new THREE.DodecahedronGeometry(r, 0), color, pos, rot, scale });
const octa = (r: number, color: number, pos?: V3, rot?: V3, scale?: V3): Part =>
  ({ geo: new THREE.OctahedronGeometry(r, 0), color, pos, rot, scale });
const torus = (r: number, t: number, rs: number, ts: number, color: number, pos?: V3, rot?: V3, scale?: V3, arc?: number): Part =>
  ({ geo: new THREE.TorusGeometry(r, t, rs, ts, arc), color, pos, rot, scale });
const glowPart = (geo: THREE.BufferGeometry, pos?: V3, rot?: V3, scale?: V3): Part => ({ geo, color: 0xffffff, pos, rot, scale });

const _e = new THREE.Euler();
const _v = new THREE.Vector3();

/** Unit direction of local -Y after an XYZ Euler rotation (the "down the limb" axis). */
function downDir(rot: V3): V3 {
  _v.set(0, -1, 0).applyEuler(_e.set(rot[0], rot[1], rot[2]));
  return [_v.x, _v.y, _v.z];
}
/** Unit direction of local +Y after an XYZ Euler rotation. */
function upDir(rot: V3): V3 {
  const d = downDir(rot);
  return [-d[0], -d[1], -d[2]];
}
const add3 = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const endOf = (top: V3, len: number, rot: V3): V3 => add3(top, downDir(rot), len);

/** Tapered faceted limb segment hanging from `top` along the rotated -Y axis. */
function taper(rTop: number, rBot: number, len: number, seg: number, color: number, top: V3, rot: V3 = [0, 0, 0], scale?: V3): Part {
  const c = add3(top, downDir(rot), len * 0.5);
  return { geo: new THREE.CylinderGeometry(rTop, rBot, len, seg), color, pos: c, rot, scale };
}

/** Darken / brighten a hex color by factor. */
export function shade(hex: number, f: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * f));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * f));
  const b = Math.min(255, Math.round((hex & 255) * f));
  return (r << 16) | (g << 8) | b;
}
/** Linear blend between two hex colors. */
export function mixHex(a: number, b: number, t: number): number {
  const ch = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Closed lathe torso with bottom/top caps, squashed front-to-back by `depth`. Profile = [radius, y] bottom→top. */
function torso(profile: ReadonlyArray<readonly [number, number]>, color: number, depth = 0.82, seg = 8, pos?: V3, rot?: V3): Part[] {
  const first = profile[0]!;
  const last = profile[profile.length - 1]!;
  const ox = pos?.[0] ?? 0;
  const oy = pos?.[1] ?? 0;
  const oz = pos?.[2] ?? 0;
  return [
    lathePart(profile, seg, color, pos, rot, [1, 1, depth]),
    cyl(first[0], first[0], 0.03, seg, color, [ox, oy + first[1] + 0.015, oz], rot, [1, 1, depth]),
    cyl(last[0] * 1.02, last[0] * 1.02, 0.03, seg, color, [ox, oy + last[1] - 0.015, oz], rot, [1, 1, depth]),
  ];
}

// ============================================================================
// SHARED LIMB KIT (one proportion system for the whole cast)
// ============================================================================

export interface ArmStyle {
  sleeve: number;
  forearm?: number;
  hand: number;
  cuff?: number | null;
  /** Shoulder ball color (null = none, e.g. when a pauldron is supplied) */
  shoulder?: number | null;
  /** Thickness multiplier */
  t?: number;
  /** Shoulder → hand-center length */
  len?: number;
  /** Hand size multiplier */
  hs?: number;
  /** Outward splay (radians) */
  spread?: number;
  /** Forward elbow bend (radians) */
  bend?: number;
  /** Joint knob radius override (bony / mechanical joints) */
  knob?: number;
}

export interface ArmJoints {
  elbow: V3;
  wrist: V3;
  hand: V3;
  foreRot: V3;
}

export function armJoints(sign: -1 | 1, s: ArmStyle): ArmJoints {
  const A = s.len ?? 0.62;
  const spread = s.spread ?? 0.08;
  const bend = s.bend ?? 0.3;
  const upRot: V3 = [0, 0, sign * spread];
  const foreRot: V3 = [-bend, 0, sign * spread * 0.5];
  const elbow = endOf([0, -0.02, 0], A * 0.5, upRot);
  const wrist = endOf(elbow, A * 0.4, foreRot);
  const hand = endOf(wrist, 0.075 * (s.hs ?? 1), foreRot);
  return { elbow, wrist, hand, foreRot };
}

export function heroArm(sign: -1 | 1, s: ArmStyle): Part[] {
  const t = s.t ?? 1;
  const A = s.len ?? 0.62;
  const hs = s.hs ?? 1;
  const spread = s.spread ?? 0.08;
  const upRot: V3 = [0, 0, sign * spread];
  const j = armJoints(sign, s);
  const fore = s.forearm ?? s.sleeve;
  const knob = s.knob;
  const parts: Part[] = [];
  if (s.shoulder !== null) parts.push(dodec(knob ? knob * 1.2 : 0.128 * t, s.shoulder ?? s.sleeve, [sign * 0.012, -0.01, 0], undefined, [1.05, 1, 1]));
  parts.push(taper(0.096 * t, 0.08 * t, A * 0.5 + 0.03, 6, s.sleeve, [0, 0.01, 0], upRot));
  parts.push(dodec(knob ?? 0.08 * t, knob ? s.sleeve : fore, j.elbow, undefined, [1, 0.9, 1]));
  parts.push(taper(0.086 * t, 0.068 * t, A * 0.4, 6, fore, j.elbow, j.foreRot));
  if (s.cuff !== null && s.cuff !== undefined) {
    parts.push(taper(0.09 * t, 0.094 * t, 0.075, 6, s.cuff, endOf(j.elbow, A * 0.4 - 0.08, j.foreRot), j.foreRot));
  }
  const hr = 0.104 * hs * Math.max(1, Math.sqrt(t));
  parts.push(dodec(hr, s.hand, j.hand, j.foreRot, [0.9, 1.05, 1.08]));
  parts.push(dodec(hr * 0.42, s.hand, add3(j.hand, [-sign * hr * 0.7, hr * 0.25, hr * 0.45])));
  return parts;
}

export interface LegStyle {
  thigh: number;
  shin?: number;
  boot: number;
  cuff?: number | null;
  knee?: number | null;
  sole?: number;
  /** Thickness multiplier */
  t?: number;
  /** Hip → sole length (defaults to the layout hip height) */
  len?: number;
  /** Boot size multiplier */
  bs?: number;
  knob?: number;
}

export function heroLeg(s: LegStyle): Part[] {
  const t = s.t ?? 1;
  const L = s.len ?? 0.74;
  const bs = s.bs ?? 1;
  const shin = s.shin ?? s.thigh;
  const parts: Part[] = [
    taper(0.132 * t, 0.098 * t, L * 0.47 + 0.03, 6, s.thigh, [0, 0.03, 0]),
    taper(0.098 * t, 0.082 * t, L * 0.36, 6, shin, [0, -L * 0.46, 0]),
  ];
  if (s.knee !== null) parts.push(dodec(s.knob ?? 0.094 * t, s.knee ?? shin, [0, -L * 0.46, 0.022], undefined, [1, 0.9, 0.85]));
  parts.push(taper(0.11 * t, 0.12 * t, 0.13, 6, s.cuff ?? s.boot, [0, -L * 0.8 + 0.03, 0]));
  parts.push(dodec(0.15 * bs, s.boot, [0, -L + 0.088, 0.07 * bs], undefined, [0.95 * Math.sqrt(t), 0.6, 1.5]));
  parts.push(box(0.235 * bs * Math.sqrt(t), 0.045, 0.4 * bs, s.sole ?? shade(s.boot, 0.55), [0, -L + 0.0225, 0.075 * bs]));
  return parts;
}

interface StdLayout {
  base?: number;
  hipY?: number;
  legX?: number;
  legLen?: number;
  shoulderY?: number;
  armX?: number;
  armZ?: number;
  neckY?: number;
  neckZ?: number;
  arm: ArmStyle;
  armExtra?: (sign: -1 | 1, j: ArmJoints) => Part[];
  leg: LegStyle | null;
  legExtra?: (sign: -1 | 1) => Part[];
  /** Place the weaponPivot in the right hand (default true) */
  weapon?: boolean;
}

/** Shared humanoid layout: pivots, arms, legs, head pivot & weapon hand. */
function std(c: HeroBuildContext, o: StdLayout): void {
  const b = o.base ?? 0;
  const hipY = o.hipY ?? 0.74;
  const shoulderY = o.shoulderY ?? 1.36;
  const armX = o.armX ?? 0.4;
  const legX = o.legX ?? 0.17;
  const armZ = o.armZ ?? 0;
  c.leftArm.position.set(-armX, b + shoulderY, armZ);
  c.rightArm.position.set(armX, b + shoulderY, armZ);
  c.leftLeg.position.set(-legX, b + hipY, 0);
  c.rightLeg.position.set(legX, b + hipY, 0);
  c.headPivot.position.set(0, b + (o.neckY ?? 1.46), o.neckZ ?? 0.02);
  c.bodyPivot.add(c.leftArm, c.rightArm, c.leftLeg, c.rightLeg, c.headPivot);
  const jl = armJoints(-1, o.arm);
  const jr = armJoints(1, o.arm);
  c.add(c.leftArm, [...heroArm(-1, o.arm), ...(o.armExtra ? o.armExtra(-1, jl) : [])]);
  c.add(c.rightArm, [...heroArm(1, o.arm), ...(o.armExtra ? o.armExtra(1, jr) : [])]);
  if (o.leg) {
    const ls: LegStyle = { ...o.leg, len: o.leg.len ?? o.legLen ?? hipY };
    c.add(c.leftLeg, [...heroLeg(ls), ...(o.legExtra ? o.legExtra(-1) : [])]);
    c.add(c.rightLeg, [...heroLeg(ls), ...(o.legExtra ? o.legExtra(1) : [])]);
  }
  if (o.weapon !== false) {
    c.weaponPivot.position.set(jr.hand[0], jr.hand[1], jr.hand[2]);
    c.rightArm.add(c.weaponPivot);
  }
}

// ============================================================================
// FACE / HEAD / CLOTH HELPERS
// ============================================================================

interface EyeOpts {
  x: number;
  y: number;
  z: number;
  r?: number;
  iris?: number;
  white?: boolean;
  yaw?: number;
  sx?: number;
  sy?: number;
  brow?: number;
  browY?: number;
  browTilt?: number;
  browW?: number;
}

/** Big readable cartoon eyes (sclera + iris/pupil + shared-side glint) with optional determined brows. */
function eyePair(p: Part[], o: EyeOpts): void {
  const r = o.r ?? 0.07;
  const sx = o.sx ?? 0.85;
  const sy = o.sy ?? 1.1;
  for (const s of [-1, 1] as const) {
    const x = s * o.x;
    const ry = s * (o.yaw ?? 0.3);
    if (o.white !== false) p.push(dodec(r * 1.22, 0xfbf8ef, [x, o.y, o.z - 0.012], [0, ry, 0], [sx, sy, 0.4]));
    p.push(dodec(r * (o.white === false ? 1 : 0.86), o.iris ?? 0x15121c, [x + s * 0.006, o.y - r * 0.1, o.z + 0.006], [0, ry, 0], [sx, sy * 0.96, 0.42]));
    if (o.iris !== undefined && o.white !== false) {
      p.push(dodec(r * 0.46, 0x0d0b14, [x + s * 0.008, o.y - r * 0.1, o.z + 0.02], [0, ry, 0], [sx, sy, 0.4]));
    }
    p.push(octa(r * 0.3, 0xffffff, [x + r * 0.32, o.y + r * 0.36, o.z + 0.03]));
    if (o.brow !== undefined) {
      p.push(box(r * (o.browW ?? 2.5), r * 0.5, 0.055, o.brow, [x, o.browY ?? o.y + r * 1.75, o.z - 0.01], [0, ry, s * (o.browTilt ?? 0.2)]));
    }
  }
}

/** Cone spike rooted at `root`, pointing along the rotated +Y axis. */
function spike(r: number, len: number, seg: number, color: number, root: V3, rot: V3, scale?: V3): Part {
  return cone(r, len, seg, color, add3(root, upDir(rot), len * 0.5), rot, scale);
}

/** Pointed faceted hood: shell, shadowed face opening, brow brim and swept-back peak (face sits at ~[0, 0.29, 0.09]). */
function hoodParts(col: number, r: number, peak = true): Part[] {
  const p: Part[] = [
    dodec(r, col, [0, 0.36, -0.07], undefined, [1.0, 1.14, 1.08]),
    torus(r * 0.63, r * 0.085, 4, 10, shade(col, 0.42), [0, 0.3, r * 0.76], undefined, [1.0, 1.2, 1]),
    box(r * 1.35, r * 0.28, r * 0.5, shade(col, 0.88), [0, 0.32 + r * 0.66, r * 0.48], [0.4, 0, 0]),
  ];
  if (peak) p.push(spike(r * 0.52, r * 1.15, 5, col, [0, 0.36 + r * 0.8, -r * 0.3], [-1.0, 0, 0]));
  return p;
}

/** Hooded shoulder capelet (mantle) for hooded heroes. */
function capelet(col: number, base = 0): Part[] {
  return torso([[0.43, base + 1.16], [0.4, base + 1.3], [0.25, base + 1.47]], col, 0.9, 7);
}

/** Wrapping two-panel cape (shallow V for volume) with zigzag hem + trim. Hangs from its pivot along -Y. */
function capeParts(outer: number, trim: number, w: number, len: number, wrap = 0.3, tatter = false): Part[] {
  const hw = w * 0.5;
  const bw = w * 0.62;
  const p: Part[] = [];
  for (const s of [-1, 1] as const) {
    const pts: Array<[number, number]> = tatter
      ? [[0, 0], [s * hw, 0], [s * bw, -len * 0.86], [s * bw * 0.72, -len * 0.98], [s * bw * 0.48, -len * 0.82], [s * bw * 0.24, -len], [0, -len * 0.84]]
      : [[0, 0], [s * hw, 0], [s * bw, -len * 0.9], [s * bw * 0.5, -len], [0, -len * 0.93]];
    if (s > 0) pts.reverse();
    p.push(extrudePolyPart(pts, 0.05, 0.012, outer, [0, 0, 0], [0.06, s * -wrap, 0]));
    if (!tatter) {
      const band: Array<[number, number]> = [[s * bw * 1.01, -len * 0.9], [s * bw * 0.5, -len * 1.005], [0, -len * 0.935], [0, -len * 0.85], [s * bw * 0.5, -len * 0.91], [s * bw * 0.985, -len * 0.82]];
      if (s > 0) band.reverse();
      p.push(extrudePolyPart(band, 0.066, 0.006, trim, [0, 0, 0], [0.06, s * -wrap, 0]));
    }
  }
  p.push(cyl(0.035, 0.035, w * 0.92, 6, trim, [0, -0.01, 0.0], [0, 0, HALF_PI]));
  return p;
}

/** Two fluttering ribbon tails (scarf / headband) hanging from a pivot. */
function ribbonTails(col: number, len: number, width = 0.12): Part[] {
  const w = width * 0.5;
  return [
    extrudePolyPart([[-w, 0], [w, 0], [w * 1.2, -len], [0, -len * 0.86], [-w, -len * 1.06]], 0.035, 0.01, col, [0.05, 0, 0], [0.05, 0, 0.14]),
    extrudePolyPart([[-w, 0], [w, 0], [w * 0.9, -len * 0.78], [-w * 0.2, -len * 0.66], [-w * 1.2, -len * 0.82]], 0.035, 0.01, shade(col, 0.82), [-0.07, 0, -0.02], [0.1, 0, -0.16]),
  ];
}

function makePivot(parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  parent.add(g);
  return g;
}

// ============================================================================
// FLAGSHIP HEROES
// ============================================================================

function buildFox(c: HeroBuildContext): void {
  const P = c.pal;
  const fur = P.primary;
  const cream = P.accent;
  const tunic = P.secondary;
  const sock = 0x2a1c1b;
  const belt = 0x4a2c1c;
  const gold = 0xf2c14e;
  const scarf = 0xc9303c;
  std(c, {
    arm: { sleeve: fur, forearm: sock, hand: sock, cuff: null, shoulder: tunic, hs: 1.08 },
    leg: { thigh: fur, shin: sock, boot: P.boots, knee: null, cuff: sock, bs: 1.05 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.3, 0.6], [0.35, 0.68], [0.29, 0.9], [0.32, 1.14], [0.35, 1.3], [0.2, 1.46]], tunic, 0.84),
    dodec(0.19, cream, [0, 1.2, 0.17], undefined, [1.05, 1.3, 0.62]),
    cyl(0.318, 0.322, 0.09, 8, belt, [0, 0.86, 0], undefined, [1, 1, 0.86]),
    box(0.13, 0.11, 0.06, gold, [0, 0.86, 0.28]),
    box(0.15, 0.17, 0.11, 0x6b3e26, [-0.3, 0.78, 0.08], [0, 0.4, 0.08]),
    box(0.1, 0.05, 0.12, gold, [-0.3, 0.85, 0.08], [0, 0.4, 0.08]),
    // scarf collar + knot
    torus(0.2, 0.085, 5, 9, scarf, [0, 1.43, 0.0], [HALF_PI + 0.18, 0, 0]),
    dodec(0.085, shade(scarf, 0.9), [0.09, 1.37, 0.2]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0.04, 1.42, -0.17);
  c.add(c.capePivot, ribbonTails(scarf, 0.91, 0.2));

  const h: Part[] = [
    dodec(0.33, fur, [0, 0.34, 0], undefined, [1.12, 0.96, 1.0]),
    dodec(0.19, cream, [-0.19, 0.2, 0.13], undefined, [1.1, 0.8, 0.9]),
    dodec(0.19, cream, [0.19, 0.2, 0.13], undefined, [1.1, 0.8, 0.9]),
    cone(0.085, 0.22, 4, cream, [-0.36, 0.19, 0.04], [0, 0, 1.8]),
    cone(0.085, 0.22, 4, cream, [0.36, 0.19, 0.04], [0, 0, -1.8]),
    cone(0.165, 0.36, 5, fur, [0, 0.25, 0.39], [HALF_PI, 0, 0], [1.0, 1, 0.8]),
    cone(0.13, 0.3, 5, cream, [0, 0.19, 0.37], [HALF_PI, 0, 0], [1.0, 1, 0.6]),
    dodec(0.055, 0x15101a, [0, 0.265, 0.565]),
  ];
  eyePair(h, { x: 0.135, y: 0.38, z: 0.285, r: 0.072, iris: 0xffaa1f, brow: 0x3a1f14, browTilt: 0.22 });
  for (const s of [-1, 1] as const) {
    const er: V3 = [-0.14, 0, -s * 0.3];
    h.push(extrudePolyPart([[-0.15, 0], [0.15, 0], [0.03, 0.5]], 0.09, 0.02, fur, [s * 0.2, 0.56, -0.05], er));
    h.push(extrudePolyPart([[-0.085, 0.04], [0.085, 0.04], [0.025, 0.33]], 0.05, 0.01, cream, [s * 0.2, 0.56, -0.005], er));
    h.push(extrudePolyPart([[-0.072, 0.3], [0.068, 0.3], [0.03, 0.5]], 0.104, 0.021, sock, [s * 0.2, 0.56, -0.05], er));
  }
  c.addHat(h, 0.64, 1.05);
  c.add(c.headPivot, h);

  c.tailPivot = makePivot(c.bodyPivot, 0, 0.8, -0.26);
  c.add(c.tailPivot, [
    dodec(0.13, fur, [0, 0.02, -0.1], [0.9, 0, 0], [0.9, 1.3, 0.9]),
    dodec(0.2, fur, [0, 0.13, -0.33], [0.7, 0, 0], [0.95, 1.4, 0.95]),
    spike(0.145, 0.4, 5, fur, [0.11, 0.25, -0.48], [-0.58,0,-0.48]),
    spike(0.13, 0.35, 5, cream, [-0.08, 0.5, -0.6], [-0.52,0,0.39]),
    dodec(0.27, fur, [0, 0.35, -0.52], [0.35, 0, 0], [0.98, 1.25, 0.98]),
    dodec(0.19, cream, [0, 0.6, -0.6], [0.12, 0, 0], [0.92, 1.15, 0.92]),
    cone(0.15, 0.32, 5, cream, [0, 0.81, -0.62], [-0.05, 0, 0]),
  ]);

  // Ember staff: carved shaft, crescent head cradling a glowing ember.
  const tilt: V3 = [0.12, 0, -0.24];
  const up = upDir(tilt);
  const top = add3([0, 0, 0], up, 1.02);
  c.add(c.weaponPivot, [
    taper(0.038, 0.048, 1.58, 6, P.weapon, top, tilt),
    cyl(0.055, 0.055, 0.18, 6, 0x3a2418, [0, 0, 0], tilt),
    cyl(0.06, 0.05, 0.08, 6, gold, add3([0, 0, 0], up, 0.94), tilt),
    cyl(0.054,0.062,0.055,6,gold,add3([0,0,0],up,0.74),tilt),
    octa(0.074, gold, add3([0,0,0],up,-0.54),tilt,[1,1.62,1]),
    torus(0.205, 0.042, 4, 11, gold, add3([0, 0, 0], up, 1.18), [tilt[0], 0, HALF_PI - 1.75 * PI], undefined, 1.5 * PI),
    extrudePolyPart([[-0.05, 0], [0.05, 0], [0.12, -0.16], [0.0, -0.24]], 0.03, 0.006, tunic, add3([0, 0, 0], up, 0.9), tilt),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.OctahedronGeometry(0.127, 0), add3([0, 0, 0], up, 1.18))]);
}

function buildCalcium(c: HeroBuildContext): void {
  const P = c.pal;
  const bone = P.primary;
  const boneD = shade(bone, 0.8);
  const cavity = 0x151826;
  c.hoverMode = 'skateboard';

  // ---- Skateboard (under root so the rider can lean independently) ----
  const deck = P.accent;
  const grip = 0x161a26;
  const bp = makePivot(c.root, 0, 0, 0);
  bp.scale.setScalar(P.scale);
  c.boardPivot = bp;
  c.add(bp, [
    ...[-1,1].map(s => box(0.04,0.034,0.82,0xffdc46,[s*0.244,0.25,0])),
    octa(0.15,0xffdc46,[0,0.219,0],undefined,[1,0.15,1.8]),
    box(0.5, 0.05, 0.92, deck, [0, 0.25, 0]),
    box(0.5, 0.05, 0.27, deck, [0, 0.29, 0.58], [-0.32, 0, 0]),
    box(0.5, 0.05, 0.27, deck, [0, 0.29, -0.58], [0.32, 0, 0]),
    box(0.46, 0.012, 0.9, grip, [0, 0.278, 0]),
    box(0.46, 0.012, 0.25, grip, [0, 0.318, 0.575], [-0.32, 0, 0]),
    box(0.46, 0.012, 0.25, grip, [0, 0.318, -0.575], [0.32, 0, 0]),
    box(0.12, 0.014, 0.7, P.boots, [0, 0.284, 0]),
    box(0.3, 0.05, 0.12, 0xc8d6e8, [0, 0.2, 0.34]),
    box(0.3, 0.05, 0.12, 0xc8d6e8, [0, 0.2, -0.34]),
  ]);
  for (const z of [0.34, -0.34]) {
    const axle = makePivot(bp, 0, 0.09, z);
    c.add(axle, [
      cyl(0.09, 0.09, 0.08, 8, 0xffe042, [-0.21, 0, 0], [0, 0, HALF_PI]),
      cyl(0.09, 0.09, 0.08, 8, 0xffe042, [0.21, 0, 0], [0, 0, HALF_PI]),
      cyl(0.04, 0.04, 0.5, 6, 0x5b6678, [0, 0, 0], [0, 0, HALF_PI]),
      box(0.05, 0.05, 0.19, 0x1e2536, [-0.21, 0, 0]),
      box(0.05, 0.05, 0.19, 0x1e2536, [0.21, 0, 0]),
    ]);
    c.wheelPivots.push(axle);
  }

  // ---- Rider (hips raised onto the deck) ----
  const b = 0.27;
  std(c, {
    base: b,
    armX: 0.35,
    legLen: 0.74,
    arm: { sleeve: bone, forearm: bone, hand: bone, cuff: null, t: 0.48, knob: 0.068, hs: 0.95 },
    leg: { thigh: bone, shin: bone, boot: P.boots, cuff: 0xf4f6fb, sole: 0xf4f6fb, knee: bone, knob: 0.075, t: 0.5, bs: 1.12 },
  });
  const rib = (r: number, y: number): Part => torus(r, 0.042, 4, 9, bone, [0, b + y, 0], [HALF_PI, 0, 0], [1, 0.72, 1]);
  c.add(c.bodyPivot, [
    // skate shorts + belt
    ...torso([[0.25, b + 0.6], [0.27, b + 0.7], [0.25, b + 0.86]], P.secondary, 0.82),
    cyl(0.255, 0.255, 0.06, 8, 0x111520, [0, b + 0.86, 0], undefined, [1, 1, 0.82]),
    box(0.09, 0.07, 0.04, 0xffd23f, [0, b + 0.86, 0.21]),
    dodec(0.17, bone, [0, b + 0.92, 0], undefined, [1.25, 0.5, 0.8]),
    // spine
    cyl(0.045, 0.05, 0.56, 6, boneD, [0, b + 1.16, -0.1]),
    dodec(0.055, bone, [0, b + 0.98, -0.08]),
    dodec(0.055, bone, [0, b + 1.04, -0.1]),
    ...[1.08,1.2,1.32].map(y => octa(0.074,bone,[0,b+y,-0.19],undefined,[1,0.81,1.14])),
    ...[-1,1].map(s => dodec(0.09,bone,[s*0.27,b+1.34,-0.092],[0,0,-s*0.5],[0.81,1.52,0.74])),
    // ribcage around a dark cavity
    dodec(0.22, cavity, [0, b + 1.19, -0.03], undefined, [1.05, 1.05, 0.72]),
    rib(0.25, 1.31),
    rib(0.245, 1.2),
    rib(0.21, 1.09),
    box(0.065, 0.32, 0.05, bone, [0, b + 1.2, 0.17]),
    cyl(0.04, 0.04, 0.68, 6, bone, [0, b + 1.39, 0.02], [0, 0, HALF_PI]),
    // neck vertebrae + scarf
    cyl(0.05, 0.05, 0.14, 6, boneD, [0, b + 1.47, 0]),
    torus(0.15, 0.07, 5, 9, P.accent, [0, b + 1.44, 0.0], [HALF_PI + 0.15, 0, 0]),
  ]);
  c.addGlow(c.bodyPivot, [glowPart(new THREE.OctahedronGeometry(0.085, 0), [0, b + 1.19, 0.03])]);
  c.capePivot = makePivot(c.bodyPivot, 0.03, b + 1.43, -0.13);
  c.add(c.capePivot, ribbonTails(P.accent, 0.62, 0.15));

  // ---- Skull ----
  const h: Part[] = [
    dodec(0.3, bone, [0, 0.38, -0.01], undefined, [1.06, 1.0, 1.1]),
    lathePart([[0.105,0.056],[0.16,0.12],[0.167,0.22]],7,bone,[0,0,0.101],undefined,[1,1,0.77]),
    box(0.018,0.083,0.02,boneD,[0.045,0.548,0.219],[-0.63,0,0.52]),
    box(0.018,0.092,0.02,boneD,[0.076,0.49,0.257],[-0.48,0,-0.68]),
    dodec(0.12, bone, [-0.15, 0.24, 0.15], undefined, [1, 0.75, 0.9]),
    dodec(0.12, bone, [0.15, 0.24, 0.15], undefined, [1, 0.75, 0.9]),
    dodec(0.09, cavity, [-0.12, 0.37, 0.25], [0, -0.3, 0], [1.1, 1.2, 0.55]),
    dodec(0.09, cavity, [0.12, 0.37, 0.25], [0, 0.3, 0], [1.1, 1.2, 0.55]),
    octa(0.034, P.boots, [-0.12, 0.36, 0.3]),
    octa(0.034, P.boots, [0.12, 0.36, 0.3]),
    cone(0.05, 0.1, 3, cavity, [0, 0.255, 0.29], [PI, 0, 0]),
    box(0.24, 0.022, 0.02, cavity, [0, 0.15, 0.212]),
    box(0.016, 0.1, 0.02, cavity, [-0.07, 0.15, 0.212]),
    box(0.016, 0.1, 0.02, cavity, [0, 0.15, 0.212]),
    box(0.016, 0.1, 0.02, cavity, [0.07, 0.15, 0.212]),
  ];
  c.addHat(h, 0.67, 1.0);
  c.add(c.headPivot, h);

  // Big bone club (angled out & forward so it separates from the white bone arm)
  const tilt: V3 = [0.5, 0, -0.6];
  const up = upDir(tilt);
  const tip = add3([0, 0, 0], up, 0.62);
  const butt = add3([0, 0, 0], up, -0.1);
  c.add(c.weaponPivot, [
    taper(0.055, 0.05, 0.72, 6, P.weapon, tip, tilt),
    dodec(0.1, P.weapon, add3(tip, [-0.07, 0, 0])),
    dodec(0.1, P.weapon, add3(tip, [0.07, 0, 0])),
    dodec(0.075, P.weapon, add3(butt, [-0.05, 0, 0])),
    dodec(0.075, P.weapon, add3(butt, [0.05, 0, 0])),
  ]);
}

function buildSirOofie(c: HeroBuildContext): void {
  const P = c.pal;
  const steel = P.primary;
  const steelD = shade(steel, 0.7);
  const mail = mixHex(steel, P.secondary, 0.55);
  const gold = P.accent;
  const plume = 0xd8323f;
  const arm: ArmStyle = { sleeve: steel, forearm: steel, hand: steelD, cuff: gold, shoulder: null, t: 1.12, hs: 1.18 };
  std(c, {
    armX: 0.44,
    shoulderY: 1.37,
    arm,
    armExtra: (s) => [
      dodec(0.21, steel, [s * 0.05, 0.04, 0], undefined, [1.2, 0.86, 1.15]),
      cyl(0.2, 0.25, 0.08, 7, steelD, [s * 0.07, -0.08, 0], [0, 0, s * 0.3], [1, 1, 1.1]),
      octa(0.04, gold, [s * 0.2, 0.1, 0.12]),
    ],
    leg: { thigh: mail, shin: steel, boot: P.boots, knee: steel, t: 1.1, bs: 1.12 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.29, 0.64], [0.33, 0.74], [0.3, 0.94], [0.38, 1.16], [0.41, 1.28], [0.26, 1.44]], steel, 0.84),
    box(0.055, 0.42, 0.05, steelD, [0, 1.14, 0.315]),
    box(0.06, 0.26, 0.03, gold, [0, 1.13, 0.33]),
    box(0.2, 0.06, 0.03, gold, [0, 1.18, 0.33]),
    cyl(0.31, 0.31, 0.09, 8, 0x2b2420, [0, 0.86, 0], undefined, [1, 1, 0.86]),
    box(0.12, 0.11, 0.05, gold, [0, 0.86, 0.275]),
    extrudePolyPart([[-0.19, 0], [0.19, 0], [0.17, -0.4], [0.07, -0.46], [0, -0.38], [-0.07, -0.46], [-0.17, -0.4]], 0.035, 0.008, P.secondary, [0, 0.84, 0.27], [-0.08, 0, 0]),
    extrudePolyPart([[-0.19, 0], [0.19, 0], [0.17, -0.06], [-0.17, -0.06]], 0.045, 0.006, gold, [0, 0.84, 0.272], [-0.08, 0, 0]),
    cyl(0.2, 0.27, 0.12, 8, steelD, [0, 1.44, 0]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.42, -0.25);
  c.add(c.capePivot, capeParts(P.secondary, gold, 0.74, 0.98, 0.32));

  const h: Part[] = [
    lathePart([[0.26, 0.0], [0.3, 0.08], [0.31, 0.38], [0.3, 0.52], [0.22, 0.6], [0.02, 0.635]], 8, steel, [0, 0, 0], [0, PI / 8, 0]),
    cyl(0.308, 0.312, 0.05, 8, gold, [0, 0.47, 0], [0, PI / 8, 0]),
    box(0.42, 0.06, 0.08, 0x0b0e14, [0, 0.36, 0.268]),
    box(0.045, 0.19, 0.06, 0x0b0e14, [0, 0.21, 0.285]),
    box(0.05, 0.1, 0.06, gold, [0, 0.42, 0.29]),
    cyl(0.05, 0.065, 0.08, 6, gold, [0, 0.66, 0]),
    dodec(0.12, plume, [0, 0.77, -0.02], [0.3, 0, 0], [0.7, 1.25, 1]),
    dodec(0.13, plume, [0, 0.84, -0.18], [0.9, 0, 0], [0.7, 1.3, 1]),
    dodec(0.11, shade(plume, 0.86), [0, 0.79, -0.35], [1.4, 0, 0], [0.65, 1.3, 0.9]),
    spike(0.096, 0.46, 5, shade(plume, 0.72), [0,0.82,-0.36], [-2.32, 0, 0]),
    spike(0.087, 0.43, 4, plume, [0,0.88,-0.24], [-1.73,0,-0.18]),
    spike(0.072, 0.34, 4, mixHex(plume,0xffd989,0.33), [0,0.87,-0.08], [-1.32,0,0.11]),
  ];
  c.addHat(h, 0.63, 1.05);
  c.add(c.headPivot, h);
  c.addGlow(c.headPivot, [
    glowPart(new THREE.BoxGeometry(0.08, 0.034, 0.03), [-0.095, 0.36, 0.305]),
    glowPart(new THREE.BoxGeometry(0.08, 0.034, 0.03), [0.095, 0.36, 0.305]),
  ]);

  // Broadsword
  const tilt: V3 = [0.35, 0, 0];
  const d = upDir(tilt);
  const o: V3 = [0, 0, 0];
  c.add(c.weaponPivot, [
    cyl(0.04, 0.045, 0.27, 6, 0x3a2618, o, tilt),
    octa(0.07, gold, add3(o, d, -0.16)),
    box(0.46, 0.07, 0.1, gold, add3(o, d, 0.16), tilt),
    octa(0.05, gold, add3(add3(o, d, 0.16), [0.24, 0, 0])),
    octa(0.05, gold, add3(add3(o, d, 0.16), [-0.24, 0, 0])),
    extrudePolyPart([[-0.075, 0], [0.075, 0], [0.07, 0.96], [0, 1.12], [-0.07, 0.96]], 0.035, 0.012, P.weapon, add3(o, d, 0.19), tilt),
    box(0.03, 0.78, 0.058, shade(P.weapon, 0.68), add3(o, d, 0.6), tilt),
  ]);
  // Heater shield on the left forearm
  const jl = armJoints(-1, arm);
  const sp: V3 = add3(add3(jl.elbow, jl.wrist), [0, 0, 0], 1);
  const sc: V3 = [sp[0] * 0.5 - 0.15, sp[1] * 0.5, sp[2] * 0.5 + 0.03];
  const sRot: V3 = [0, -0.92, 0];
  const n: V3 = [-0.796, 0, 0.606];
  const shape: Array<[number, number]> = [[-0.3, 0.27], [0.3, 0.27], [0.29, -0.02], [0.16, -0.3], [0, -0.43], [-0.16, -0.3], [-0.29, -0.02]];
  const inner = shape.map(([x, y]) => [x * 0.84, y * 0.84 + 0.01] as [number, number]);
  c.add(c.leftArm, [
    octa(0.1, 0x63eaff, add3(sc,n,0.112), sRot, [1,1.32,0.67]),
    extrudePolyPart(shape, 0.06, 0.02, gold, sc, sRot),
    extrudePolyPart(inner, 0.06, 0.01, P.secondary, add3(sc, n, 0.025), sRot),
    box(0.07, 0.36, 0.04, gold, add3(sc, n, 0.06), sRot),
    box(0.3, 0.07, 0.04, gold, add3(add3(sc, n, 0.06), [0, 0.07, 0]), sRot),
  ]);
}

function buildMegachad(c: HeroBuildContext): void {
  const P = c.pal;
  const skin = P.primary;
  const skinD = shade(skin, 0.78);
  const gold = P.accent;
  std(c, {
    hipY: 0.8,
    legX: 0.24,
    shoulderY: 1.58,
    armX: 0.68,
    neckY: 1.7,
    neckZ: 0.05,
    arm: { sleeve: skin, forearm: skin, hand: skin, cuff: gold, shoulder: skin, t: 1.8, hs: 1.4, spread: 0.18, len: 0.7 },
    leg: { thigh: skin, shin: skin, boot: P.boots, cuff: gold, knee: null, t: 1.5, bs: 1.25 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.27, 0.7], [0.31, 0.8], [0.3, 0.96], [0.42, 1.16], [0.6, 1.4], [0.62, 1.5], [0.32, 1.66]], skin, 0.6, 7),
    dodec(0.22, skin, [-0.19, 1.4, 0.24], undefined, [1.15, 0.72, 0.55]),
    dodec(0.22, skin, [0.19, 1.4, 0.24], undefined, [1.15, 0.72, 0.55]),
    box(0.1, 0.075, 0.05, skinD, [-0.065, 1.18, 0.22]),
    box(0.1, 0.075, 0.05, skinD, [0.065, 1.18, 0.22]),
    box(0.1, 0.075, 0.05, skinD, [-0.065, 1.08, 0.2]),
    box(0.1, 0.075, 0.05, skinD, [0.065, 1.08, 0.2]),
    ...[-1,1].map(s => dodec(0.24, skin, [s*0.29,1.38,-0.16], [0,0,-s*0.54], [0.88,1.48,0.7])),
    ...[-1,1].map(s => dodec(0.19, skin, [s*0.59,1.54,0], [0,0,s*0.25], [1.26,1.14,1.26])),
    dodec(0.2, skin, [0, 1.6, -0.04], undefined, [2.3, 0.7, 1.1]),
    ...torso([[0.3, 0.62], [0.32, 0.74], [0.3, 0.86]], P.secondary, 0.78),
    cyl(0.31, 0.31, 0.13, 8, gold, [0, 0.88, 0], undefined, [1, 1, 0.78]),
    box(0.3, 0.22, 0.06, gold, [0, 0.88, 0.24]),
    box(0.2, 0.14, 0.03, shade(gold, 0.75), [0, 0.88, 0.27]),
    octa(0.06, 0xff3b5c, [0, 0.88, 0.29]),
    cyl(0.13, 0.17, 0.16, 6, skin, [0, 1.7, 0.03]),
  ]);
  const h: Part[] = [
    dodec(0.17, skin, [0, 0.2, 0], undefined, [1.05, 1.15, 1.0]),
    box(0.26, 0.13, 0.22, skin, [0, 0.1, 0.04]),
    lathePart([[0.17,0.29],[0.195,0.38],[0.14,0.46],[0.001,0.48]],7,0x1a1e2b),
    spike(0.09,0.25,5,0x27354a,[0,0.38,0.08],[0.72,0,0.52]),
    box(0.32, 0.075, 0.07, 0x0d1018, [0, 0.24, 0.155]),
    box(0.11, 0.04, 0.02, 0x52f2ff, [-0.07, 0.25, 0.19]),
    box(0.11, 0.04, 0.02, 0x52f2ff, [0.07, 0.25, 0.19]),
    box(0.11, 0.025, 0.03, 0xffffff, [0, 0.085, 0.15]),
  ];
  c.addHat(h, 0.43, 0.72);
  c.add(c.headPivot, h);

  const auraGeo = new THREE.TorusGeometry(1.42, 0.085, 6, 18);
  c.trackGeometry(auraGeo);
  const auraMat = createMkToonMaterial({
    color: 0xffd84d,
    emissive: 0xffb703,
    emissiveIntensity: 1.15,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
  });
  c.trackToonMaterial(auraMat);
  const aura = new THREE.Mesh(auraGeo, auraMat);
  aura.rotation.x = HALF_PI;
  aura.position.y = 0.26;
  c.root.add(aura);
  c.auraRing = aura;
}

function buildRobinette(c: HeroBuildContext): void {
  const P = c.pal;
  const green = P.primary;
  const hood = shade(green, 0.72);
  const leather = P.secondary;
  const gold = P.accent;
  const arm: ArmStyle = { sleeve: green, forearm: leather, hand: P.skin, cuff: shade(leather, 0.7) };
  std(c, {
    arm,
    leg: { thigh: shade(leather, 0.62), shin: P.boots, boot: P.boots, cuff: shade(P.boots, 1.25), knee: null },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.33, 0.56], [0.31, 0.7], [0.27, 0.92], [0.31, 1.16], [0.33, 1.3], [0.2, 1.46]], green, 0.84),
    cyl(0.29, 0.295, 0.08, 8, leather, [0, 0.88, 0], undefined, [1, 1, 0.86]),
    box(0.1, 0.09, 0.05, gold, [0, 0.88, 0.25]),
    box(0.07, 0.72, 0.36, leather, [0, 1.17, 0.0], [0, 0, -0.62], [1, 1, 1]),
    // quiver + arrows
    cyl(0.11, 0.095, 0.62, 6, leather, [0.14, 1.16, -0.29], [0.22, 0, -0.38]),
    cyl(0.12, 0.12, 0.06, 6, gold, [0.24, 1.42, -0.35], [0.22, 0, -0.38]),
    cone(0.06, 0.2, 3, 0xff3b5c, [0.28, 1.56, -0.38], [0.22, 0, -0.38]),
    cone(0.06, 0.2, 3, 0xfff4d6, [0.2, 1.57, -0.33], [0.22, 0, -0.3]),
    cone(0.06, 0.2, 3, gold, [0.31, 1.52, -0.29], [0.3, 0, -0.45]),
    ...capelet(hood),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.42, -0.22);
  c.add(c.capePivot, capeParts(hood, gold, 0.7, 0.84, 0.34, true));

  const h: Part[] = [
    ...hoodParts(hood, 0.38),
    dodec(0.28, P.skin, [0, 0.29, 0.09], undefined, [1.0, 1.0, 0.95]),
    box(0.4, 0.06, 0.12, shade(hood, 0.6), [0, 0.42, 0.24]),
    cone(0.05, 0.42, 4, 0xff3b5c, [0.3, 0.6, -0.08], [-0.25, 0, -0.65]),
  ];
  eyePair(h, { x: 0.1, y: 0.31, z: 0.31, r: 0.058, iris: 0x2e7d4a, brow: 0x5c361d, browTilt: 0.15 });
  h.push(box(0.05, 0.02, 0.03, 0x8a3b2e, [0, 0.19, 0.335]));
  c.addHat(h, 0.76, 1.05);
  c.add(c.headPivot, h);

  // Longbow held vertically, string toward the archer.
  const R = 0.68;
  const arc = 0.72 * PI;
  const cz = -R + 0.03;
  const tipZ = cz + R * Math.cos(arc * 0.5);
  const tipY = R * Math.sin(arc * 0.5);
  c.add(c.weaponPivot, [
    torus(R, 0.038, 4, 10, P.weapon, [0, 0, cz], [0, -HALF_PI, -arc * 0.5], undefined, arc),
    cyl(0.05, 0.05, 0.16, 6, leather, [0, 0, 0.03]),
    cyl(0.012, 0.012, tipY * 2, 4, 0xfff4d6, [0, 0, tipZ]),
    octa(0.04, gold, [0, tipY, tipZ]),
    octa(0.04, gold, [0, -tipY, tipZ]),
  ]);
}

function buildTonyMcZoom(c: HeroBuildContext): void {
  const P = c.pal;
  const pink = P.primary;
  const navy = P.secondary;
  const cyan = P.accent;
  c.hoverMode = 'hoverboard';

  const bp = makePivot(c.root, 0, 0.16, 0);
  bp.scale.setScalar(P.scale);
  c.boardPivot = bp;
  const deckPts: Array<[number, number]> = [[-0.2, -0.78], [0.2, -0.78], [0.3, -0.42], [0.3, 0.34], [0.18, 0.72], [0, 0.88], [-0.18, 0.72], [-0.3, 0.34], [-0.3, -0.42]];
  const inlay = deckPts.map(([x, y]) => [x * 0.78, y * 0.86] as [number, number]);
  c.add(bp, [
    extrudePolyPart(deckPts, 0.08, 0.02, navy, [0, 0.12, 0], [HALF_PI, 0, 0]),
    extrudePolyPart(inlay, 0.02, 0.006, pink, [0, 0.172, 0], [HALF_PI, 0, 0]),
    box(0.07, 0.024, 1.3, cyan, [0, 0.186, 0.02]),
    extrudePolyPart([[0, 0], [0.22, 0], [0.04, 0.2]], 0.03, 0.006, pink, [0.27, 0.16, -0.62], [0, -HALF_PI, 0.4]),
    extrudePolyPart([[0, 0], [0.22, 0], [0.04, 0.2]], 0.03, 0.006, pink, [-0.27, 0.16, -0.62], [0, -HALF_PI, -0.4]),
    box(0.5, 0.05, 0.2, shade(navy, 0.7), [0, 0.07, 0.38]),
    box(0.5, 0.05, 0.2, shade(navy, 0.7), [0, 0.07, -0.38]),
  ]);
  c.addGlow(bp, [
    glowPart(new THREE.CylinderGeometry(0.17, 0.2, 0.06, 8), [0, 0.03, 0.38]),
    glowPart(new THREE.CylinderGeometry(0.17, 0.2, 0.06, 8), [0, 0.03, -0.38]),
    ...[-1,1].map(s => glowPart(new THREE.OctahedronGeometry(0.099),[s*0.19,0.11,-0.84],undefined,[1,0.74,3.2])),
    glowPart(new THREE.BoxGeometry(0.56, 0.03, 1.3), [0, 0.085, 0]),
  ]);

  const b = 0.33;
  std(c, {
    base: b,
    legLen: 0.74,
    arm: { sleeve: pink, forearm: pink, hand: 0x1a2236, cuff: cyan, hs: 1.05 },
    leg: { thigh: navy, shin: navy, boot: 0xf4f6fb, cuff: cyan, sole: cyan, knee: null, bs: 1.12 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.28, b + 0.64], [0.3, b + 0.74], [0.27, b + 0.92], [0.32, b + 1.16], [0.35, b + 1.3], [0.2, b + 1.46]], pink, 0.82),
    box(0.06, 0.62, 0.05, cyan, [-0.12, b + 1.1, 0.27]),
    box(0.06, 0.62, 0.05, cyan, [0.12, b + 1.1, 0.27]),
    cyl(0.29, 0.29, 0.08, 8, navy, [0, b + 0.84, 0], undefined, [1, 1, 0.84]),
    cyl(0.22, 0.3, 0.16, 8, navy, [0, b + 1.47, -0.02], undefined, [1, 1, 0.9]),
    box(0.08, 0.08, 0.04, cyan, [0, b + 0.84, 0.25]),
  ]);
  const h: Part[] = [
    dodec(0.3, P.skin, [0, 0.31, 0.02], undefined, [1.0, 1.0, 1.0]),
    // speed-swept spiky hair
    dodec(0.29, pink, [0, 0.45, -0.05], undefined, [1.08, 0.66, 1.08]),
    dodec(0.28, pink, [0, 0.33, -0.1], undefined, [1.06, 0.95, 0.95]),
    spike(0.12, 0.42, 4, pink, [0.08, 0.56, 0.18], [-0.9, 0, -0.2]),
    spike(0.14, 0.62, 4, pink, [0, 0.6, -0.04], [-1.35, 0, 0]),
    spike(0.13, 0.56, 4, shade(pink, 0.88), [-0.17, 0.52, -0.08], [-1.55, 0, 0.35]),
    spike(0.13, 0.56, 4, shade(pink, 0.88), [0.17, 0.52, -0.08], [-1.55, 0, -0.35]),
    spike(0.11, 0.48, 4, pink, [0, 0.42, -0.2], [-1.85, 0, 0]),
    spike(0.1, 0.4, 4, shade(pink, 0.8), [-0.2, 0.36, -0.14], [-1.9, 0, 0.45]),
    spike(0.1, 0.4, 4, shade(pink, 0.8), [0.2, 0.36, -0.14], [-1.9, 0, -0.45]),
    box(0.5, 0.12, 0.12, cyan, [0, 0.34, 0.24], [0, 0, 0]),
    box(0.44, 0.035, 0.13, 0xe9feff, [0, 0.37, 0.25]),
    box(0.1, 0.03, 0.03, 0x8a3b2e, [0.02, 0.17, 0.3], [0, 0, -0.12]),
  ];
  c.addHat(h, 0.6, 1.0);
  c.add(c.headPivot, h);

  // Zap baton with a glowing tip
  c.add(c.weaponPivot, [
    cyl(0.04, 0.045, 0.34, 6, navy, [0, 0.06, 0.04], [0.5, 0, 0]),
    cyl(0.06, 0.06, 0.05, 6, pink, [0, 0.2, 0.12], [0.5, 0, 0]),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.OctahedronGeometry(0.07, 0), [0, 0.34, 0.19], [0.5, 0, 0], [0.8, 2.6, 0.8])]);
}

// ============================================================================
// SUPPORTING CAST (shared kit pass)
// ============================================================================

function buildAmog(c: HeroBuildContext): void {
  const P = c.pal;
  const robe = P.secondary;
  std(c, {
    arm: { sleeve: robe, forearm: robe, hand: P.skin, cuff: 0x5c3c24, hs: 1.08 },
    leg: { thigh: shade(robe, 0.7), boot: P.boots, knee: null },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.38, 0.5], [0.34, 0.66], [0.28, 0.92], [0.31, 1.18], [0.33, 1.32], [0.2, 1.46]], robe, 0.86),
    cyl(0.29, 0.3, 0.08, 8, 0x5c3c24, [0, 0.9, 0], undefined, [1, 1, 0.86]),
    box(0.07, 0.7, 0.34, 0x5c3c24, [0, 1.16, 0.02], [0, 0, 0.58]),
    cyl(0.05, 0.05, 0.15, 6, P.accent, [-0.13, 1.21, 0.27], [0, 0, 0.58]),
    cyl(0.05, 0.05, 0.15, 6, 0x4dc3ff, [0.0, 1.13, 0.29], [0, 0, 0.58]),
    cyl(0.05, 0.05, 0.15, 6, 0xff6b4d, [0.13, 1.05, 0.27], [0, 0, 0.58]),
    cyl(0.17, 0.19, 0.52, 7, 0x45355e, [0, 1.12, -0.33]),
    dodec(0.15, P.accent, [0, 1.42, -0.33]),
    cyl(0.2, 0.2, 0.06, 7, 0x2a2438, [0, 0.88, -0.33]),
  ]);
  const h: Part[] = [
    dodec(0.27, 0x1a1524, [0, 0.27, 0.02]),
    dodec(0.075, P.accent, [-0.1, 0.29, 0.22], [0, -0.3, 0], [1, 0.8, 0.5]),
    dodec(0.075, P.accent, [0.1, 0.29, 0.22], [0, 0.3, 0], [1, 0.8, 0.5]),
    cyl(0.6, 0.56, 0.08, 9, 0xe8e0c5, [0, 0.46, 0]),
    lathePart([[0.7, 0.42], [0.68, 0.52], [0.56, 0.66], [0.34, 0.78], [0.02, 0.84]], 9, P.primary),
    dodec(0.12, 0xf7f0dc, [-0.36, 0.64, 0.32], [0.6, 0, 0.4], [1, 0.5, 1]),
    dodec(0.14, 0xf7f0dc, [0.34, 0.68, 0.24], [0.5, 0, -0.5], [1, 0.5, 1]),
    dodec(0.11, 0xf7f0dc, [0.02, 0.74, -0.36], [-0.5, 0, 0], [1, 0.5, 1]),
    dodec(0.1, 0xf7f0dc, [-0.3, 0.72, -0.18], [-0.3, 0, 0.4], [1, 0.5, 1]),
    dodec(0.09, 0xf7f0dc, [0.08, 0.82, 0.12], [0.2, 0, 0], [1, 0.5, 1]),
  ];
  c.addHat(h, 0.86, 1.1);
  c.add(c.headPivot, h);
  c.add(c.weaponPivot, [
    cyl(0.05, 0.06, 0.14, 6, 0xd9f7ff, [0, 0.16, 0.06]),
    cyl(0.06, 0.06, 0.06, 6, 0x8a5a2e, [0, 0.25, 0.06]),
    dodec(0.16, 0xd9f7ff, [0, 0.0, 0.06], undefined, [1, 0.95, 1]),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.DodecahedronGeometry(0.12, 0), [0, -0.01, 0.06])]);
}

function buildAthena(c: HeroBuildContext): void {
  const P = c.pal;
  const gold = P.accent;
  const blue = P.secondary;
  const arm: ArmStyle = { sleeve: P.skin, forearm: P.skin, hand: P.skin, cuff: gold, shoulder: gold };
  std(c, {
    armX: 0.42,
    arm,
    leg: { thigh: P.skin, shin: P.skin, boot: P.boots, cuff: gold, knee: null },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.38, 0.5], [0.33, 0.66], [0.28, 0.9], [0.32, 1.14], [0.35, 1.3], [0.2, 1.46]], P.primary, 0.84, 10),
    dodec(0.27, gold, [0, 1.18, 0.1], undefined, [1.2, 1.0, 0.75]),
    cyl(0.29, 0.29, 0.08, 8, gold, [0, 0.9, 0], undefined, [1, 1, 0.86]),
    extrudePolyPart([[-0.09, 0], [0.09, 0], [0.07, -0.34], [-0.07, -0.34]], 0.03, 0.006, blue, [0, 0.87, 0.3], [-0.12, 0, 0]),
    dodec(0.16, gold, [-0.4, 1.4, 0], undefined, [1.2, 0.7, 1.1]),
    dodec(0.16, gold, [0.4, 1.4, 0], undefined, [1.2, 0.7, 1.1]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.42, -0.24);
  c.add(c.capePivot, capeParts(blue, gold, 0.74, 1.0, 0.3));
  const h: Part[] = [
    dodec(0.28, P.skin, [0, 0.28, 0.04]),
    lathePart([[0.3, 0.26], [0.33, 0.36], [0.31, 0.5], [0.22, 0.62], [0.02, 0.66]], 9, gold),
    box(0.07, 0.22, 0.08, gold, [0, 0.33, 0.29]),
    box(0.1, 0.24, 0.24, gold, [-0.25, 0.22, 0.1], [0, 0, 0.12]),
    box(0.1, 0.24, 0.24, gold, [0.25, 0.22, 0.1], [0, 0, -0.12]),
    extrudePolyPart([[-0.36, 0.0], [0.3, 0.0], [0.36, 0.2], [0.18, 0.38], [-0.12, 0.42], [-0.42, 0.3], [-0.58, 0.04]], 0.07, 0.014, blue, [0, 0.6, -0.04], [0, -HALF_PI, 0]),
    extrudePolyPart([[-0.3, 0.3], [-0.12, 0.42], [0.18, 0.38], [0.1, 0.32], [-0.12, 0.35]], 0.085, 0.006, shade(blue, 1.3), [0, 0.6, -0.04], [0, -HALF_PI, 0]),
  ];
  eyePair(h, { x: 0.1, y: 0.27, z: 0.27, r: 0.055, iris: 0x2a7de0, brow: 0x6b4a2a, browTilt: 0.12, white: true });
  c.addHat(h, 0.84, 1.05);
  c.add(c.headPivot, h);
  // Aegis shield
  const jl = armJoints(-1, arm);
  const sc: V3 = [(jl.elbow[0] + jl.wrist[0]) * 0.5 - 0.14, (jl.elbow[1] + jl.wrist[1]) * 0.5, (jl.elbow[2] + jl.wrist[2]) * 0.5 + 0.03];
  c.add(c.leftArm, [
    cyl(0.4, 0.4, 0.07, 10, gold, sc, [0, 0.37, HALF_PI]),
    cyl(0.31, 0.31, 0.09, 10, blue, add3(sc, [-0.93, 0, 0.36], 0.012), [0, 0.37, HALF_PI]),
    dodec(0.1, gold, add3(sc, [-0.93, 0, 0.36], 0.06)),
  ]);
  // Spear
  const tilt: V3 = [0.22, 0, 0];
  const up = upDir(tilt);
  c.add(c.weaponPivot, [
    taper(0.035, 0.04, 2.0, 6, 0x8f562e, add3([0, 0, 0], up, 1.25), tilt),
    octa(0.12, P.weapon, add3([0, 0, 0], up, 1.42), tilt, [0.7, 2.2, 0.35]),
    cyl(0.05, 0.05, 0.08, 6, gold, add3([0, 0, 0], up, 1.24), tilt),
  ]);
}

function buildBandit(c: HeroBuildContext): void {
  const P = c.pal;
  const dark = P.primary;
  const red = P.secondary;
  const arm: ArmStyle = { sleeve: dark, forearm: shade(dark, 0.75), hand: 0x262030, cuff: red };
  std(c, {
    arm,
    leg: { thigh: dark, shin: shade(dark, 0.8), boot: P.boots, knee: null, cuff: 0x5c361d },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.3, 0.62], [0.32, 0.72], [0.27, 0.92], [0.31, 1.16], [0.34, 1.3], [0.2, 1.46]], dark, 0.84),
    cyl(0.29, 0.29, 0.08, 8, 0x5c361d, [0, 0.88, 0], undefined, [1, 1, 0.86]),
    box(0.09, 0.09, 0.05, P.accent, [0, 0.88, 0.25]),
    box(0.07, 0.72, 0.36, 0x5c361d, [0, 1.15, 0.0], [0, 0, 0.6]),
    box(0.13, 0.15, 0.1, 0x5c361d, [0.27, 0.8, 0.12], [0, -0.4, 0]),
    box(0.13, 0.15, 0.1, 0x5c361d, [-0.27, 0.8, 0.12], [0, 0.4, 0]),
    ...capelet(shade(dark, 0.85)),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.42, -0.22);
  c.add(c.capePivot, capeParts(red, P.accent, 0.68, 0.82, 0.32, true));
  const h: Part[] = [
    ...hoodParts(dark, 0.38),
    dodec(0.27, 0x14121f, [0, 0.29, 0.07]),
    dodec(0.24, red, [0, 0.2, 0.13], undefined, [1.15, 0.7, 0.95]),
    cone(0.1, 0.24, 4, red, [0.2, 0.18, -0.2], [-1.8, 0, -0.3]),
  ];
  eyePair(h, { x: 0.1, y: 0.33, z: 0.3, r: 0.05, iris: P.accent, white: false, brow: 0x0b0a12, browTilt: 0.3 });
  c.addHat(h, 0.76, 1.05);
  c.add(c.headPivot, h);
  const dagger = (flip: number): Part[] => {
    const tilt: V3 = [1.25, 0, 0.15 * flip];
    const d = upDir(tilt);
    return [
      cyl(0.03, 0.035, 0.14, 6, 0x3a2618, [0, 0, 0], tilt),
      box(0.2, 0.05, 0.06, P.accent, add3([0, 0, 0], d, 0.08), tilt),
      extrudePolyPart([[-0.045, 0], [0.045, 0], [0.03, 0.34], [0, 0.44], [-0.035, 0.3]], 0.02, 0.006, P.weapon, add3([0, 0, 0], d, 0.1), tilt),
    ];
  };
  const jl = armJoints(-1, arm);
  c.add(c.weaponPivot, dagger(-1));
  c.add(c.leftArm, dagger(1).map((p) => ({ ...p, pos: add3(p.pos ?? [0, 0, 0], jl.hand) })));
}

function buildBirdo(c: HeroBuildContext): void {
  const P = c.pal;
  const blue = P.primary;
  const white = P.secondary;
  const beak = P.accent;
  const legC = P.boots;
  std(c, {
    shoulderY: 1.26,
    armX: 0.4,
    armZ: 0.06,
    neckY: 1.42,
    neckZ: 0.04,
    hipY: 0.6,
    arm: { sleeve: blue, forearm: blue, hand: white, cuff: null, t: 0.9, len: 0.5 },
    leg: null,
  });
  const birdLeg = (): Part[] => [
    dodec(0.15, blue, [0, -0.04, 0], undefined, [1, 1.1, 1]),
    taper(0.05, 0.04, 0.48, 5, legC, [0, -0.1, 0]),
    cone(0.05, 0.26, 4, legC, [0, -0.56, 0.14], [HALF_PI, 0, 0]),
    cone(0.045, 0.22, 4, legC, [-0.08, -0.56, 0.1], [HALF_PI, 0, 0.5]),
    cone(0.045, 0.22, 4, legC, [0.08, -0.56, 0.1], [HALF_PI, 0, -0.5]),
    cone(0.04, 0.14, 4, legC, [0, -0.56, -0.07], [-HALF_PI, 0, 0]),
  ];
  c.add(c.leftLeg, birdLeg());
  c.add(c.rightLeg, birdLeg());
  c.add(c.bodyPivot, [
    dodec(0.42, blue, [0, 0.98, 0], undefined, [1.0, 1.15, 0.95]),
    dodec(0.33, white, [0, 0.94, 0.15], undefined, [0.9, 1.08, 0.62]),
    torus(0.24, 0.085, 5, 9, 0xff4d5e, [0, 1.38, 0.02], [HALF_PI + 0.2, 0, 0]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0.04, 1.37, -0.18);
  c.add(c.capePivot, ribbonTails(0xff4d5e, 0.5, 0.14));
  const h: Part[] = [
    dodec(0.34, blue, [0, 0.32, 0], undefined, [1.05, 1.0, 1.0]),
    cone(0.13, 0.34, 4, beak, [0, 0.27, 0.42], [HALF_PI, 0, 0], [1.15, 1, 0.65]),
    cone(0.09, 0.2, 4, shade(beak, 0.8), [0, 0.19, 0.36], [HALF_PI + 0.3, 0, 0], [1.1, 1, 0.6]),
    cone(0.08, 0.36, 4, blue, [0, 0.7, -0.08], [-0.5, 0, 0]),
    cone(0.07, 0.3, 4, white, [0, 0.64, -0.22], [-0.9, 0, 0]),
    cone(0.06, 0.26, 4, blue, [0, 0.6, 0.06], [-0.15, 0, 0]),
  ];
  eyePair(h, { x: 0.15, y: 0.38, z: 0.27, r: 0.08, white: true, brow: 0x1c4f8a, browTilt: 0.15 });
  c.addHat(h, 0.65, 1.0);
  c.add(c.headPivot, h);
  c.leftWingPivot = makePivot(c.bodyPivot, -0.3, 1.18, -0.16);
  c.rightWingPivot = makePivot(c.bodyPivot, 0.3, 1.18, -0.16);
  const wing = (s: -1 | 1): Part[] => {
    const pts: Array<[number, number]> = [[0, 0.1], [s * 0.3, 0.2], [s * 0.78, 0.1], [s * 0.98, -0.08], [s * 0.72, -0.14], [s * 0.62, -0.28], [s * 0.42, -0.2], [s * 0.3, -0.32], [0, -0.12]];
    const tips: Array<[number, number]> = [[s * 0.6, 0.02], [s * 0.98, -0.08], [s * 0.72, -0.14], [s * 0.62, -0.28], [s * 0.5, -0.16]];
    if (s > 0) {
      pts.reverse();
      tips.reverse();
    }
    return [
      extrudePolyPart(pts, 0.06, 0.015, blue, [0, 0, 0], [0, -s * 0.4, 0]),
      extrudePolyPart(tips, 0.075, 0.01, white, [0, 0, 0], [0, -s * 0.4, 0]),
    ];
  };
  c.add(c.leftWingPivot, wing(-1));
  c.add(c.rightWingPivot, wing(1));
  c.tailPivot = makePivot(c.bodyPivot, 0, 0.74, -0.32);
  c.add(c.tailPivot, [
    extrudePolyPart([[-0.2, 0], [0.2, 0], [0.26, -0.5], [0.1, -0.42], [0, -0.56], [-0.1, -0.42], [-0.26, -0.5]], 0.05, 0.012, blue, [0, 0, 0], [-1.1, 0, 0]),
    extrudePolyPart([[-0.1, -0.1], [0.1, -0.1], [0.12, -0.44], [0, -0.52], [-0.12, -0.44]], 0.065, 0.01, white, [0, 0, 0], [-1.1, 0, 0]),
  ]);
  const tilt: V3 = [0.2, 0, 0];
  const up = upDir(tilt);
  c.add(c.weaponPivot, [taper(0.035, 0.04, 1.2, 6, white, add3([0, 0, 0], up, 0.72), tilt)]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.OctahedronGeometry(0.12, 0), add3([0, 0, 0], up, 0.86), tilt, [0.8, 1.6, 0.8])]);
}

function buildBush(c: HeroBuildContext): void {
  const P = c.pal;
  const g1 = P.primary;
  const g2 = shade(P.primary, 0.75);
  const g3 = P.accent;
  std(c, {
    shoulderY: 1.3,
    armX: 0.44,
    arm: { sleeve: g2, forearm: P.secondary, hand: 0x3a2a1e, cuff: null },
    armExtra: (s) => [dodec(0.17, g1, [s * 0.04, 0.02, 0])],
    leg: { thigh: P.secondary, shin: shade(P.secondary, 0.8), boot: P.boots, knee: null },
  });
  c.add(c.bodyPivot, [
    dodec(0.48, g1, [0, 1.04, 0], undefined, [1.05, 1.0, 0.95]),
    dodec(0.3, g3, [-0.3, 1.2, 0.18]),
    dodec(0.3, g2, [0.3, 1.18, -0.12]),
    dodec(0.28, g3, [0.1, 0.82, 0.28], undefined, [1.1, 0.7, 0.8]),
    dodec(0.3, g2, [0, 1.1, -0.34]),
    dodec(0.22, g1, [-0.32, 0.86, -0.1]),
  ]);
  const h: Part[] = [
    dodec(0.4, g1, [0, 0.3, 0], undefined, [1.1, 0.95, 1.05]),
    dodec(0.24, g3, [-0.24, 0.48, 0.1]),
    dodec(0.22, g2, [0.26, 0.46, -0.08]),
    dodec(0.2, g3, [0.02, 0.62, 0.04]),
    box(0.4, 0.16, 0.12, 0x151a24, [0, 0.28, 0.36]),
    cyl(0.085, 0.085, 0.14, 6, 0xffd23f, [-0.11, 0.28, 0.42], [HALF_PI, 0, 0]),
    cyl(0.085, 0.085, 0.14, 6, 0xffd23f, [0.11, 0.28, 0.42], [HALF_PI, 0, 0]),
    cyl(0.06, 0.06, 0.15, 6, 0x0d1018, [-0.11, 0.28, 0.43], [HALF_PI, 0, 0]),
    cyl(0.06, 0.06, 0.15, 6, 0x0d1018, [0.11, 0.28, 0.43], [HALF_PI, 0, 0]),
  ];
  c.addHat(h, 0.7, 1.05);
  c.add(c.headPivot, h);
  c.add(c.weaponPivot, [
    box(0.12, 0.16, 0.7, P.secondary, [0, 0, 0.1]),
    cyl(0.04, 0.045, 1.2, 6, P.weapon, [0, 0.03, 1.0], [HALF_PI, 0, 0]),
    cyl(0.055, 0.055, 0.4, 6, 0x262f3b, [0, 0.16, 0.36], [HALF_PI, 0, 0]),
    box(0.08, 0.2, 0.08, 0x262f3b, [0, -0.14, 0.18]),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.CylinderGeometry(0.045, 0.045, 0.04, 6), [0, 0.16, 0.57], [HALF_PI, 0, 0])]);
}

function buildSirChadwell(c: HeroBuildContext): void {
  const P = c.pal;
  const plate = P.primary;
  const black = P.secondary;
  const arm: ArmStyle = { sleeve: plate, forearm: plate, hand: black, cuff: P.accent, shoulder: null, t: 1.15, hs: 1.2 };
  std(c, {
    armX: 0.5,
    shoulderY: 1.38,
    arm,
    armExtra: (s) => [
      dodec(0.25, black, [s * 0.06, 0.05, 0], undefined, [1.2, 0.85, 1.15]),
      cone(0.08, 0.32, 4, P.accent, [s * 0.18, 0.28, 0], [0, 0, -s * 0.5]),
    ],
    leg: { thigh: black, shin: plate, boot: P.boots, knee: plate, t: 1.15, bs: 1.15 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.31, 0.64], [0.35, 0.74], [0.32, 0.94], [0.42, 1.16], [0.46, 1.3], [0.26, 1.46]], plate, 0.8, 7),
    box(0.06, 0.34, 0.05, P.accent, [0, 1.14, 0.33]),
    cyl(0.33, 0.33, 0.1, 7, black, [0, 0.86, 0], undefined, [1, 1, 0.82]),
    octa(0.07, P.accent, [0, 0.86, 0.28]),
    cyl(0.22, 0.28, 0.12, 7, black, [0, 1.45, 0]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.42, -0.27);
  c.add(c.capePivot, capeParts(black, P.accent, 0.86, 1.15, 0.3, true));
  const h: Part[] = [
    lathePart([[0.28, 0.0], [0.31, 0.12], [0.31, 0.4], [0.26, 0.56], [0.02, 0.62]], 7, black),
    box(0.44, 0.07, 0.1, 0x0c0814, [0, 0.34, 0.27]),
    cone(0.12, 0.36, 5, black, [-0.36, 0.6, 0.02], [0.2, 0, 0.95]),
    cone(0.09, 0.36, 5, shade(black, 1.6), [-0.6, 0.86, 0.06], [0.15, 0, 0.25]),
    cone(0.06, 0.24, 5, P.accent, [-0.66, 1.12, 0.08], [0.1, 0, -0.15]),
    cone(0.12, 0.36, 5, black, [0.36, 0.6, 0.02], [0.2, 0, -0.95]),
    cone(0.09, 0.36, 5, shade(black, 1.6), [0.6, 0.86, 0.06], [0.15, 0, -0.25]),
    cone(0.06, 0.24, 5, P.accent, [0.66, 1.12, 0.08], [0.1, 0, 0.15]),
  ];
  c.addHat(h, 0.62, 1.05);
  c.add(c.headPivot, h);
  c.addGlow(c.headPivot, [
    glowPart(new THREE.BoxGeometry(0.1, 0.04, 0.03), [-0.1, 0.34, 0.32]),
    glowPart(new THREE.BoxGeometry(0.1, 0.04, 0.03), [0.1, 0.34, 0.32]),
  ]);
  const tilt: V3 = [0.32, 0, 0];
  const d = upDir(tilt);
  const o: V3 = [0, 0, 0];
  c.add(c.weaponPivot, [
    cyl(0.045, 0.05, 0.36, 6, black, o, tilt),
    octa(0.08, P.accent, add3(o, d, -0.2)),
    extrudePolyPart([[-0.36, 0], [0.36, 0], [0.26, 0.1], [0, 0.06], [-0.26, 0.1]], 0.1, 0.015, black, add3(o, d, 0.18), tilt),
    extrudePolyPart([[-0.12, 0], [0.12, 0], [0.11, 1.3], [0, 1.58], [-0.11, 1.3]], 0.05, 0.015, 0x2a1842, add3(o, d, 0.24), tilt),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.BoxGeometry(0.05, 1.2, 0.07), add3(o, d, 0.88), tilt)]);
}

function buildCl4nk(c: HeroBuildContext): void {
  const P = c.pal;
  const blue = P.primary;
  const leather = P.skin;
  const arm: ArmStyle = { sleeve: blue, forearm: 0xa6b8cc, hand: 0x1d2536, cuff: P.accent, knob: 0.085 };
  std(c, {
    arm,
    leg: { thigh: 0x262c38, shin: blue, boot: P.boots, knee: P.accent, knob: 0.085 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.28, 0.66], [0.3, 0.76], [0.26, 0.94], [0.33, 1.18], [0.36, 1.3], [0.2, 1.46]], blue, 0.82, 7),
    box(0.3, 0.26, 0.06, 0x9ecbff, [0, 1.2, 0.27]),
    box(0.16, 0.1, 0.05, P.accent, [0, 1.2, 0.3]),
    cyl(0.29, 0.29, 0.09, 8, leather, [0, 0.88, 0], undefined, [1, 1, 0.84]),
    box(0.13, 0.11, 0.05, 0xf5c542, [0, 0.88, 0.25]),
    box(0.13, 0.24, 0.16, leather, [0.3, 0.76, 0.04], [0, 0, -0.12]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.44, -0.22);
  c.add(c.capePivot, capeParts(0x131720, 0x8a522b, 0.74, 0.86, 0.34, true));
  const h: Part[] = [
    box(0.42, 0.38, 0.4, blue, [0, 0.24, 0]),
    box(0.36, 0.11, 0.06, 0x0d1526, [0, 0.27, 0.2]),
    box(0.3, 0.06, 0.07, P.accent, [0, 0.27, 0.205]),
    cyl(0.04, 0.04, 0.16, 5, 0xa6b8cc, [0.24, 0.3, 0], [0, 0, HALF_PI]),
    cyl(0.04, 0.04, 0.16, 5, 0xa6b8cc, [-0.24, 0.3, 0], [0, 0, HALF_PI]),
    cyl(0.58, 0.6, 0.05, 10, leather, [0, 0.45, 0], [0.06, 0, 0]),
    cyl(0.24, 0.3, 0.28, 8, leather, [0, 0.6, -0.02], [0.06, 0, 0]),
    cyl(0.305, 0.305, 0.06, 8, 0x261710, [0, 0.49, -0.01], [0.06, 0, 0]),
    box(0.08, 0.06, 0.05, 0xf5c542, [0, 0.49, 0.31]),
  ];
  c.addHat(h, 0.76, 1.0);
  c.add(c.headPivot, h);
  const revolver = (): Part[] => [
    box(0.08, 0.18, 0.11, leather, [0, -0.04, 0.0], [0.3, 0, 0]),
    cyl(0.075, 0.075, 0.16, 6, P.weapon, [0, 0.07, 0.1], [HALF_PI, 0, 0]),
    box(0.07, 0.09, 0.4, 0x364152, [0, 0.09, 0.32]),
  ];
  c.add(c.weaponPivot, revolver());
  const jl = armJoints(-1, arm);
  c.add(c.leftArm, revolver().map((p) => ({ ...p, pos: add3(p.pos ?? [0, 0, 0], jl.hand) })));
}

function buildDicehead(c: HeroBuildContext): void {
  const P = c.pal;
  std(c, {
    neckY: 1.44,
    arm: { sleeve: P.primary, forearm: P.primary, hand: 0xffffff, cuff: 0xffffff },
    leg: { thigh: P.secondary, boot: P.boots, knee: null },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.3, 0.64], [0.32, 0.74], [0.28, 0.94], [0.33, 1.18], [0.35, 1.3], [0.2, 1.45]], P.primary, 0.8),
    extrudePolyPart([[-0.13, 0], [0.13, 0], [0, -0.38]], 0.03, 0.006, 0xffffff, [0, 1.42, 0.25], [-0.2, 0, 0]),
    cone(0.06, 0.32, 4, P.accent, [0, 1.2, 0.29], [PI - 0.15, 0, 0]),
    dodec(0.05, P.accent, [0, 1.38, 0.27]),
    cyl(0.29, 0.29, 0.08, 8, P.secondary, [0, 0.86, 0], undefined, [1, 1, 0.82]),
    box(0.1, 0.06, 0.03, P.accent, [-0.17, 1.24, 0.26], [0, 0.3, 0]),
  ]);
  const half = 0.35;
  const cy = 0.4;
  const h: Part[] = [box(half * 2, half * 2, half * 2, P.skin, [0, cy, 0])];
  c.addDicePips(h, 'front', 6, half, cy);
  c.addDicePips(h, 'back', 1, half, cy);
  c.addDicePips(h, 'top', 5, half, cy);
  c.addDicePips(h, 'bottom', 2, half, cy);
  c.addDicePips(h, 'right', 3, half, cy);
  c.addDicePips(h, 'left', 4, half, cy);
  c.addHat(h, cy + half + 0.02, 1.15);
  c.add(c.headPivot, h);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.BoxGeometry(0.24, 0.24, 0.24), [0, 0.06, 0.1], [0.5, 0.6, 0.2])]);
}

function buildMonke(c: HeroBuildContext): void {
  const P = c.pal;
  const fur = P.primary;
  const tan = P.skin;
  std(c, {
    hipY: 0.64,
    legX: 0.22,
    shoulderY: 1.38,
    armX: 0.54,
    armZ: 0.04,
    neckY: 1.42,
    neckZ: 0.16,
    arm: { sleeve: fur, forearm: fur, hand: tan, cuff: null, shoulder: fur, t: 1.65, len: 1.0, hs: 1.5, spread: 0.1, bend: 0.2 },
    leg: { thigh: P.secondary, shin: P.secondary, boot: P.boots, knee: null, t: 1.35, bs: 1.25, sole: shade(P.boots, 0.7) },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.34, 0.6], [0.36, 0.8], [0.46, 1.14], [0.54, 1.36], [0.4, 1.5]], fur, 0.8, 8, [0, 0, -0.02], [0.12, 0, 0]),
    dodec(0.24, tan, [-0.14, 1.22, 0.26], undefined, [1.05, 0.85, 0.6]),
    dodec(0.24, tan, [0.14, 1.22, 0.26], undefined, [1.05, 0.85, 0.6]),
    dodec(0.22, tan, [0, 0.98, 0.24], undefined, [1.3, 1.0, 0.6]),
    ...torso([[0.36, 0.56], [0.37, 0.76], [0.35, 0.86]], P.secondary, 0.82),
    cyl(0.36, 0.36, 0.07, 8, 0x1a1e26, [0, 0.86, 0], undefined, [1, 1, 0.82]),
  ]);
  const h: Part[] = [
    dodec(0.33, fur, [0, 0.3, -0.02], undefined, [1.05, 1.0, 1.0]),
    box(0.52, 0.1, 0.18, fur, [0, 0.43, 0.2]),
    cyl(0.12, 0.12, 0.07, 7, fur, [-0.34, 0.3, 0.0], [0, 0, HALF_PI]),
    cyl(0.075, 0.075, 0.08, 7, tan, [-0.36, 0.3, 0.0], [0, 0, HALF_PI]),
    cyl(0.12, 0.12, 0.07, 7, fur, [0.34, 0.3, 0.0], [0, 0, HALF_PI]),
    cyl(0.075, 0.075, 0.08, 7, tan, [0.36, 0.3, 0.0], [0, 0, HALF_PI]),
    dodec(0.26, tan, [0, 0.17, 0.2], undefined, [1.2, 0.85, 0.95]),
    box(0.22, 0.03, 0.04, 0x5c361a, [0, 0.11, 0.43], [0, 0, 0]),
    box(0.045, 0.035, 0.04, 0x3b2210, [-0.05, 0.22, 0.44]),
    box(0.045, 0.035, 0.04, 0x3b2210, [0.05, 0.22, 0.44]),
    box(0.56, 0.15, 0.1, 0x0b0d12, [0, 0.33, 0.3]),
    box(0.05, 0.04, 0.11, 0xffffff, [-0.1, 0.36, 0.305]),
    box(0.05, 0.04, 0.11, 0xffffff, [0.18, 0.36, 0.305]),
  ];
  c.addHat(h, 0.62, 1.05);
  c.add(c.headPivot, h);
  c.add(c.weaponPivot, [
    torus(0.36, 0.085, 5, 10, P.weapon, [0, 0.12, 0.18], [0.2, 0.4, 0.6], undefined, PI * 0.85),
    box(0.09, 0.09, 0.09, 0x4f3018, [0.3, 0.3, 0.24]),
  ]);
}

function buildNinja(c: HeroBuildContext): void {
  const P = c.pal;
  const suit = P.primary;
  const wrap = P.secondary;
  std(c, {
    armX: 0.38,
    arm: { sleeve: suit, forearm: wrap, hand: 0x141824, cuff: P.accent, t: 0.92 },
    leg: { thigh: suit, shin: wrap, boot: P.boots, knee: null, t: 0.94, cuff: wrap },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.29, 0.64], [0.31, 0.74], [0.25, 0.94], [0.31, 1.18], [0.34, 1.3], [0.2, 1.46]], suit, 0.8),
    box(0.07, 0.64, 0.32, wrap, [0, 1.16, 0.0], [0, 0, 0.56]),
    cyl(0.28, 0.28, 0.1, 8, P.accent, [0, 0.86, 0], undefined, [1, 1, 0.8]),
    extrudePolyPart([[-0.06, 0], [0.06, 0], [0.05, -0.28], [-0.05, -0.24]], 0.03, 0.006, P.accent, [0.12, 0.84, 0.23], [0, 0, 0.2]),
    // scabbard on back
    cyl(0.04, 0.05, 0.95, 6, 0x1a1420, [0.0, 1.1, -0.27], [0, 0, 0.75]),
    torus(0.24, 0.07, 4, 9, wrap, [0, 1.44, 0], [HALF_PI, 0, 0]),
  ]);
  const h: Part[] = [
    dodec(0.31, suit, [0, 0.31, 0.0], undefined, [1.02, 1.05, 1.0]),
    box(0.4, 0.12, 0.1, P.skin, [0, 0.33, 0.24]),
    cyl(0.3, 0.3, 0.08, 8, P.accent, [0, 0.46, 0], undefined, [1.04, 1, 1.04]),
    box(0.08, 0.06, 0.04, 0xd8dee9, [0, 0.46, 0.3]),
  ];
  eyePair(h, { x: 0.085, y: 0.33, z: 0.29, r: 0.042, white: false, iris: 0x0d1018, brow: 0x0d1018, browTilt: 0.35, browW: 2.8 });
  c.addHat(h, 0.62, 1.0);
  c.add(c.headPivot, h);
  c.capePivot = makePivot(c.headPivot, 0, 0.46, -0.28);
  c.add(c.capePivot, ribbonTails(P.accent, 0.6, 0.1));
  const tilt: V3 = [0.48, 0, 0];
  const d = upDir(tilt);
  const o: V3 = [0, 0, 0];
  c.add(c.weaponPivot, [
    cyl(0.034, 0.036, 0.3, 6, 0x1a1420, o, tilt),
    cyl(0.09, 0.09, 0.04, 8, 0xd4a437, add3(o, d, 0.16), tilt),
    extrudePolyPart([[-0.04, 0.0], [0.04, 0.0], [0.055, 0.86], [0.01, 1.2], [-0.035, 1.08], [-0.022, 0.7]], 0.026, 0.008, P.weapon, add3(o, d, 0.18), tilt),
  ]);
}

function buildNoelle(c: HeroBuildContext): void {
  const P = c.pal;
  const parka = P.primary;
  const fur = P.secondary;
  std(c, {
    arm: { sleeve: parka, forearm: parka, hand: P.accent, cuff: fur, hs: 1.12 },
    leg: { thigh: P.accent, boot: P.boots, cuff: fur, knee: null, bs: 1.08 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.42, 0.5], [0.38, 0.62], [0.3, 0.92], [0.33, 1.18], [0.35, 1.3], [0.2, 1.46]], parka, 0.86, 9),
    cyl(0.43, 0.44, 0.11, 9, fur, [0, 0.52, 0], undefined, [1, 1, 0.86]),
    box(0.11, 0.8, 0.06, fur, [0, 0.96, 0.31], [-0.06, 0, 0]),
    torus(0.24, 0.1, 5, 9, fur, [0, 1.44, 0], [HALF_PI, 0, 0]),
    dodec(0.05, P.accent, [0, 1.12, 0.34]),
    dodec(0.05, P.accent, [0, 0.92, 0.36]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.4, -0.24);
  c.add(c.capePivot, capeParts(P.accent, fur, 0.66, 0.86, 0.3));
  const h: Part[] = [
    ...hoodParts(parka, 0.39),
    torus(0.27, 0.095, 5, 10, fur, [0, 0.3, 0.29]),
    dodec(0.28, P.skin, [0, 0.29, 0.1]),
    octa(0.1, 0xb8f3ff, [0.2, 0.55, 0.22]),
    dodec(0.04, 0xff9fb0, [-0.15, 0.22, 0.33], undefined, [1.2, 0.7, 0.5]),
    dodec(0.04, 0xff9fb0, [0.15, 0.22, 0.33], undefined, [1.2, 0.7, 0.5]),
  ];
  eyePair(h, { x: 0.1, y: 0.31, z: 0.32, r: 0.06, iris: 0x1d4ed8, brow: 0x8fb8d8, browTilt: -0.08 });
  c.addHat(h, 0.78, 1.05);
  c.add(c.headPivot, h);
  const tilt: V3 = [0.15, 0, 0];
  const up = upDir(tilt);
  c.add(c.weaponPivot, [
    taper(0.035, 0.045, 1.7, 6, 0xe0f2fe, add3([0, 0, 0], up, 1.1), tilt),
    octa(0.12, P.accent, add3([0, 0, 0], up, 1.12), tilt, [1, 0.7, 1]),
    octa(0.07, P.accent, add3(add3([0, 0, 0], up, 1.2), [0.14, 0, 0]), [0, 0, -0.6], [0.6, 1.4, 0.6]),
    octa(0.07, P.accent, add3(add3([0, 0, 0], up, 1.2), [-0.14, 0, 0]), [0, 0, 0.6], [0.6, 1.4, 0.6]),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.OctahedronGeometry(0.15, 0), add3([0, 0, 0], up, 1.34), tilt, [0.85, 1.4, 0.85])]);
}

function buildOgre(c: HeroBuildContext): void {
  const P = c.pal;
  const green = P.primary;
  const greenSkin = P.skin;
  std(c, {
    hipY: 0.66,
    legX: 0.28,
    shoulderY: 1.44,
    armX: 0.74,
    neckY: 1.56,
    neckZ: 0.16,
    arm: { sleeve: greenSkin, forearm: greenSkin, hand: greenSkin, cuff: 0x4a301e, shoulder: green, t: 1.85, hs: 1.55, spread: 0.16, len: 0.74 },
    armExtra: (s) => (s < 0 ? [dodec(0.3, P.accent, [s * 0.06, 0.08, 0], undefined, [1.15, 0.8, 1.1]), cone(0.07, 0.26, 4, 0xfff8e6, [s * 0.2, 0.3, 0], [0, 0, -s * 0.4])] : []),
    leg: { thigh: greenSkin, shin: greenSkin, boot: P.boots, knee: null, t: 1.7, bs: 1.35, cuff: 0x4a301e },
  });
  c.add(c.bodyPivot, [
    dodec(0.62, green, [0, 1.1, 0], undefined, [1.15, 1.0, 0.95]),
    dodec(0.42, shade(green, 1.1), [0, 0.94, 0.24], undefined, [1.15, 1.0, 0.7]),
    ...torso([[0.48, 0.5], [0.5, 0.66], [0.46, 0.8]], P.secondary, 0.8),
    extrudePolyPart([[-0.2, 0], [0.2, 0], [0.16, -0.36], [0, -0.42], [-0.16, -0.36]], 0.04, 0.01, P.secondary, [0, 0.7, 0.36]),
    box(0.9, 0.12, 0.66, 0x4a301e, [0, 1.12, 0.04], [0, 0, 0.45]),
    box(0.1, 0.1, 0.06, P.accent, [0, 0.76, 0.42]),
  ]);
  const h: Part[] = [
    dodec(0.3, greenSkin, [0, 0.24, 0], undefined, [1.15, 0.95, 1.05]),
    box(0.46, 0.13, 0.2, green, [0, 0.36, 0.2]),
    dodec(0.24, greenSkin, [0, 0.1, 0.12], undefined, [1.35, 0.8, 1.05]),
    cone(0.07, 0.3, 5, 0xfff8e6, [-0.17, 0.2, 0.32], [0.2, 0, 0.25]),
    cone(0.07, 0.3, 5, 0xfff8e6, [0.17, 0.2, 0.32], [0.2, 0, -0.25]),
    box(0.1, 0.06, 0.05, 0xffd23f, [-0.12, 0.28, 0.3]),
    box(0.1, 0.06, 0.05, 0xffd23f, [0.12, 0.28, 0.3]),
    box(0.035, 0.05, 0.06, 0x14100a, [-0.12, 0.28, 0.315]),
    box(0.035, 0.05, 0.06, 0x14100a, [0.12, 0.28, 0.315]),
    cone(0.09, 0.28, 4, greenSkin, [-0.38, 0.28, 0], [0, 0, 1.25]),
    cone(0.09, 0.28, 4, greenSkin, [0.38, 0.28, 0], [0, 0, -1.25]),
  ];
  c.addHat(h, 0.52, 1.05);
  c.add(c.headPivot, h);
  const tilt: V3 = [0.35, 0, 0];
  const up = upDir(tilt);
  const head: V3 = add3([0, 0, 0], up, 1.05);
  c.add(c.weaponPivot, [
    taper(0.06, 0.07, 1.6, 6, P.secondary, add3([0, 0, 0], up, 1.25), tilt),
    extrudePolyPart([[0, 0.28], [0.18, 0.34], [0.5, 0.42], [0.58, 0.0], [0.5, -0.42], [0.18, -0.34], [0, -0.28]], 0.08, 0.02, P.weapon, add3(head, [0.04, 0, 0]), [tilt[0], -HALF_PI, 0]),
    extrudePolyPart([[0.44, 0.38], [0.54, 0.4], [0.62, 0.0], [0.54, -0.4], [0.44, -0.38], [0.52, 0.0]], 0.09, 0.01, 0xe2e8f0, add3(head, [0.04, 0, 0]), [tilt[0], -HALF_PI, 0]),
    cyl(0.09, 0.09, 0.14, 6, 0x4a301e, head, tilt),
  ]);
}

function buildRoberto(c: HeroBuildContext): void {
  const P = c.pal;
  const robe = P.primary;
  c.hoverMode = 'float';
  const arm: ArmStyle = { sleeve: robe, forearm: robe, hand: 0xd8d2e6, cuff: P.secondary, t: 1.0 };
  std(c, {
    hipY: 0.42,
    arm,
    armExtra: (s, j) => [cone(0.17, 0.32, 6, robe, add3(j.wrist, [0, 0.1, -0.02]), [PI - 0.3, 0, -s * 0.1])],
    leg: null,
  });
  c.add(c.bodyPivot, [
    lathePart([[0.5, 0.18], [0.46, 0.4], [0.36, 0.8], [0.32, 1.12], [0.35, 1.3], [0.2, 1.46]], 8, robe, [0, 0, 0], undefined, [1, 1, 0.9]),
    cone(0.16, 0.36, 4, robe, [-0.32, 0.12, 0.12], [PI, 0, 0.18]),
    cone(0.18, 0.42, 4, robe, [0.3, 0.1, 0.1], [PI, 0, -0.18]),
    cone(0.18, 0.4, 4, robe, [0.0, 0.1, -0.34], [PI, 0, 0]),
    cone(0.14, 0.34, 4, robe, [0.12, 0.14, 0.38], [PI, 0, 0]),
    cyl(0.31, 0.33, 0.12, 7, P.secondary, [0, 1.42, 0]),
    box(0.06, 0.8, 0.05, P.secondary, [0, 0.9, 0.31], [-0.12, 0, 0]),
  ]);
  const h: Part[] = [
    ...hoodParts(robe, 0.4),
    dodec(0.29, 0x090812, [0, 0.29, 0.07]),
  ];
  c.addHat(h, 0.78, 1.05);
  c.add(c.headPivot, h);
  c.addGlow(c.headPivot, [
    glowPart(new THREE.OctahedronGeometry(0.055, 0), [-0.1, 0.32, 0.3], undefined, [1.2, 0.8, 0.6]),
    glowPart(new THREE.OctahedronGeometry(0.055, 0), [0.1, 0.32, 0.3], undefined, [1.2, 0.8, 0.6]),
  ]);
  const tilt: V3 = [0.22, 0, 0];
  const up = upDir(tilt);
  const top = add3([0, 0, 0], up, 1.4);
  c.add(c.weaponPivot, [
    taper(0.04, 0.045, 2.1, 6, 0x3b2d4d, top, tilt),
    cyl(0.06, 0.06, 0.1, 6, P.accent, add3([0, 0, 0], up, 1.36), tilt),
    extrudePolyPart([[0, 0.06], [-0.3, 0.1], [-0.66, 0.0], [-0.92, -0.3], [-0.6, -0.12], [-0.3, -0.06], [0, -0.06]], 0.035, 0.01, P.weapon, top, [tilt[0], 0, 0]),
    extrudePolyPart([[-0.66, 0.0], [-0.92, -0.3], [-0.72, -0.12]], 0.045, 0.006, P.accent, top, [tilt[0], 0, 0]),
  ]);
}

function buildSpaceman(c: HeroBuildContext): void {
  const P = c.pal;
  const suit = P.primary;
  c.hoverMode = 'float';
  std(c, {
    armX: 0.44,
    arm: { sleeve: suit, forearm: suit, hand: P.secondary, cuff: P.accent, t: 1.25, hs: 1.15 },
    leg: { thigh: suit, shin: suit, boot: P.boots, cuff: P.accent, knee: shade(suit, 0.85), t: 1.25, bs: 1.15 },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.33, 0.64], [0.36, 0.74], [0.34, 0.94], [0.38, 1.16], [0.4, 1.3], [0.24, 1.44]], suit, 0.84),
    box(0.36, 0.26, 0.08, P.secondary, [0, 1.12, 0.3]),
    box(0.09, 0.08, 0.06, P.accent, [-0.08, 1.14, 0.34]),
    box(0.09, 0.08, 0.06, 0x52f2ff, [0.08, 1.14, 0.34]),
    cyl(0.33, 0.33, 0.1, 8, P.accent, [0, 0.86, 0], undefined, [1, 1, 0.84]),
    box(0.52, 0.6, 0.24, 0xcbd5e1, [0, 1.12, -0.38]),
    cyl(0.12, 0.14, 0.5, 7, P.secondary, [-0.2, 1.06, -0.46]),
    cyl(0.12, 0.14, 0.5, 7, P.secondary, [0.2, 1.06, -0.46]),
    cone(0.12, 0.3, 6, 0xff9f1c, [-0.2, 0.66, -0.46], [PI, 0, 0]),
    cone(0.12, 0.3, 6, 0xff9f1c, [0.2, 0.66, -0.46], [PI, 0, 0]),
  ]);
  const h: Part[] = [
    cyl(0.32, 0.36, 0.12, 8, P.accent, [0, 0.04, 0]),
    dodec(0.41, suit, [0, 0.39, -0.02]),
    dodec(0.31, 0x162038, [0, 0.38, 0.13], undefined, [1.05, 0.78, 0.78]),
    torus(0.27, 0.035, 4, 10, P.accent, [0, 0.38, 0.27], undefined, [1.12, 0.86, 1]),
    box(0.13, 0.05, 0.04, 0x9ee8ff, [0.11, 0.47, 0.37], [0, 0.25, -0.35]),
    box(0.05, 0.035, 0.04, 0x9ee8ff, [0.2, 0.42, 0.35], [0, 0.35, -0.35]),
    cyl(0.02, 0.02, 0.24, 4, 0xa0aec0, [0.26, 0.7, -0.08], [0, 0, -0.3]),
    octa(0.04, P.accent, [0.3, 0.82, -0.08]),
  ];
  c.addHat(h, 0.8, 1.05);
  c.add(c.headPivot, h);
  c.add(c.weaponPivot, [
    cyl(0.1, 0.08, 0.5, 7, P.secondary, [0, 0.06, 0.2], [HALF_PI, 0, 0]),
    box(0.07, 0.2, 0.1, 0x2d3748, [0, -0.06, 0.02]),
    torus(0.15, 0.04, 5, 10, P.accent, [0, 0.06, 0.46]),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.IcosahedronGeometry(0.12, 0), [0, 0.06, 0.5])]);
}

function buildVlad(c: HeroBuildContext): void {
  const P = c.pal;
  const coat = P.primary;
  const red = P.secondary;
  c.hoverMode = 'float';
  std(c, {
    arm: { sleeve: coat, forearm: coat, hand: P.skin, cuff: red, hs: 0.95 },
    leg: { thigh: coat, boot: P.boots, knee: null, cuff: shade(coat, 0.7) },
  });
  c.add(c.bodyPivot, [
    ...torso([[0.5, 0.42], [0.4, 0.66], [0.3, 0.94], [0.36, 1.18], [0.38, 1.3], [0.22, 1.46]], coat, 0.84, 9),
    box(0.2, 0.62, 0.08, red, [0, 1.12, 0.29]),
    box(0.12, 0.2, 0.1, 0xf7eed8, [0, 1.38, 0.3]),
    octa(0.08, P.accent, [0, 1.3, 0.36]),
    extrudePolyPart([[-0.44, 0], [0.44, 0], [0.58, 0.52], [0.24, 0.44], [0, 0.58], [-0.24, 0.44], [-0.58, 0.52]], 0.06, 0.014, coat, [0, 1.38, -0.2], [-0.28, 0, 0]),
    extrudePolyPart([[-0.36, 0.04], [0.36, 0.04], [0.46, 0.44], [0, 0.48], [-0.46, 0.44]], 0.05, 0.01, red, [0, 1.4, -0.15], [-0.28, 0, 0]),
  ]);
  c.capePivot = makePivot(c.bodyPivot, 0, 1.42, -0.27);
  c.add(c.capePivot, [...capeParts(coat, red, 1.0, 1.28, 0.32, true), ...capeParts(red, red, 0.9, 1.16, 0.32, true).map((p) => ({ ...p, pos: [0, 0, 0.035] as V3 }))]);
  const h: Part[] = [
    dodec(0.29, P.skin, [0, 0.3, 0.02], undefined, [0.95, 1.08, 1.0]),
    dodec(0.31, 0x100b18, [0, 0.42, -0.06], undefined, [1.05, 0.8, 1.05]),
    cone(0.1, 0.2, 3, 0x100b18, [0, 0.47, 0.25], [PI, 0, 0]),
    cone(0.03, 0.09, 3, 0xffffff, [-0.06, 0.12, 0.27], [PI, 0, 0]),
    cone(0.03, 0.09, 3, 0xffffff, [0.06, 0.12, 0.27], [PI, 0, 0]),
    box(0.16, 0.025, 0.03, 0x5a1020, [0, 0.16, 0.27]),
    cone(0.06, 0.16, 4, P.skin, [-0.3, 0.32, -0.02], [0, 0, 1.3]),
    cone(0.06, 0.16, 4, P.skin, [0.3, 0.32, -0.02], [0, 0, -1.3]),
  ];
  c.addHat(h, 0.66, 1.0);
  c.add(c.headPivot, h);
  c.addGlow(c.headPivot, [
    glowPart(new THREE.BoxGeometry(0.09, 0.05, 0.04), [-0.095, 0.31, 0.26], [0, -0.3, -0.15]),
    glowPart(new THREE.BoxGeometry(0.09, 0.05, 0.04), [0.095, 0.31, 0.26], [0, 0.3, 0.15]),
  ]);
  const tilt: V3 = [0.15, 0, 0];
  const up = upDir(tilt);
  c.add(c.weaponPivot, [
    taper(0.03, 0.045, 1.5, 6, 0x261224, add3([0, 0, 0], up, 1.0), tilt),
    torus(0.15, 0.035, 4, 10, red, add3([0, 0, 0], up, 1.16), tilt),
    cone(0.06, 0.16, 4, P.accent, add3([0, 0, 0], up, 0.94), [tilt[0] + PI, 0, 0]),
  ]);
  c.addGlow(c.weaponPivot, [glowPart(new THREE.OctahedronGeometry(0.11, 1), add3([0, 0, 0], up, 1.16))]);
}

// ============================================================================
// DISPATCH
// ============================================================================

const BUILDERS: Record<string, (c: HeroBuildContext) => void> = {
  Fox: buildFox,
  Calcium: buildCalcium,
  SirOofie: buildSirOofie,
  Megachad: buildMegachad,
  Amog: buildAmog,
  Athena: buildAthena,
  Bandit: buildBandit,
  Birdo: buildBirdo,
  Bush: buildBush,
  SirChadwell: buildSirChadwell,
  Cl4nk: buildCl4nk,
  Dicehead: buildDicehead,
  Monke: buildMonke,
  Ninja: buildNinja,
  Noelle: buildNoelle,
  Ogre: buildOgre,
  Roberto: buildRoberto,
  Robinette: buildRobinette,
  Spaceman: buildSpaceman,
  TonyMcZoom: buildTonyMcZoom,
  Vlad: buildVlad,
};

/** Builds the stylized hero into the context's pivots. Returns false for unknown ids (caller falls back to Fox). */
export function buildStylizedHero(c: HeroBuildContext): boolean {
  const fn = BUILDERS[c.characterId];
  if (!fn) return false;
  fn(c);
  return true;
}
