/**
 * KRUNKEDBONK — Sprint 3A hero foliage silhouettes (lead art lane).
 *
 * - Pine: 5 tiers of jagged drooping bough "star skirts" (concave Christmas-tree profile, cool underside),
 *   so pines read as layered boughs instead of black stacked cones.
 * - Oak: domed crown of 8 overlapping faceted leaf lobes with limbs reaching into the mass (sunlit top lobes,
 *   cooler lower/inner lobes) — no flat discs on sticks.
 *
 * All parts return plain ColoredPartSpec lists consumed by mergeColoredParts (single merged draw per prop kind).
 */

import * as THREE from 'three';
import type { ColoredPartSpec } from './ProceduralLowPolyPack';
import { lathePart } from './SculptedMeshes';

function hashf(seed: number, k: number): number {
  let h = Math.imul(seed * 374761393 + k * 668265263, 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967295;
}

function buildGeometry(pos: number[], uv: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return geo;
}

/**
 * One pine bough tier: apex -> concave mid ring -> jagged drooping rim (alternating tips & notches).
 * Returns the sunlit top surface and the shaded underside as separate geometries (separate vertex colors).
 */
function createPineTier(
  radius: number,
  height: number,
  points: number,
  droop: number,
  seed: number,
): { top: THREE.BufferGeometry; under: THREE.BufferGeometry } {
  const n = points * 2;
  const rim: Array<[number, number, number]> = [];
  const mid: Array<[number, number, number]> = [];
  for (let k = 0; k < n; k++) {
    const tip = (k & 1) === 0;
    const h = hashf(seed, k);
    const ang = (k / n) * Math.PI * 2 + (h - 0.5) * 0.2;
    const rr = tip ? radius * (0.9 + 0.2 * h) : radius * 0.6;
    const ry = tip ? -droop * (0.75 + 0.5 * h) : droop * 0.25;
    rim.push([Math.cos(ang) * rr, ry, Math.sin(ang) * rr]);
    const mr = tip ? radius * 0.5 : radius * 0.4;
    const my = height * (tip ? 0.41 : 0.49);
    mid.push([Math.cos(ang) * mr, my, Math.sin(ang) * mr]);
  }
  const apex: [number, number, number] = [0, height, 0];
  const under: [number, number, number] = [0, height * 0.14, 0];

  const tp: number[] = [];
  const tu: number[] = [];
  const up: number[] = [];
  const uu: number[] = [];
  const push = (P: number[], U: number[], p: readonly number[], u: number, v: number) => {
    P.push(p[0]!, p[1]!, p[2]!);
    U.push(u, v);
  };
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n;
    const u0 = (k / n) * 2;
    const u1 = ((k + 1) / n) * 2;
    // Outward winding: (top, next, current)
    push(tp, tu, apex, (u0 + u1) * 0.5, 1);
    push(tp, tu, mid[k2]!, u1, 0.55);
    push(tp, tu, mid[k]!, u0, 0.55);

    push(tp, tu, mid[k]!, u0, 0.55);
    push(tp, tu, rim[k2]!, u1, 0);
    push(tp, tu, rim[k]!, u0, 0);

    push(tp, tu, mid[k]!, u0, 0.55);
    push(tp, tu, mid[k2]!, u1, 0.55);
    push(tp, tu, rim[k2]!, u1, 0);

    // Concave underside facing down
    push(up, uu, under, (u0 + u1) * 0.5, 0.5);
    push(up, uu, rim[k]!, u0, 0);
    push(up, uu, rim[k2]!, u1, 0);
  }
  return { top: buildGeometry(tp, tu), under: buildGeometry(up, uu) };
}

export function buildPineTreeParts(): ColoredPartSpec[] {
  const parts: ColoredPartSpec[] = [
    // Sturdy flared trunk, mostly hidden by boughs but visible at the base
    lathePart([[0.56, 0.0], [0.38, 0.6], [0.27, 2.6], [0.12, 6.6]], 7, 0x5c3822),
  ];
  const tiers = [
    { r: 2.35, h: 2.0, y: 1.55, pts: 8, droop: 0.42, top: 0xb9cbb0, under: 0x6f8c80 },
    { r: 1.98, h: 1.8, y: 2.65, pts: 8, droop: 0.38, top: 0xc5d6ba, under: 0x7a9686 },
    { r: 1.62, h: 1.62, y: 3.65, pts: 7, droop: 0.34, top: 0xd1e0c4, under: 0x84a08c },
    { r: 1.24, h: 1.42, y: 4.6, pts: 7, droop: 0.28, top: 0xdcead0, under: 0x8eaa94 },
    { r: 0.84, h: 1.3, y: 5.45, pts: 6, droop: 0.22, top: 0xe8f2dc, under: 0x98b49c },
  ];
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i]!;
    const { top, under } = createPineTier(t.r * (i % 2 ? 1.04 : 1.16), t.h, t.pts, t.droop * 1.24, 31 + i * 17);
    const rot: [number, number, number] = [0, i * 0.47, 0];
    const pos: [number, number, number] = [Math.sin(i * 2) * 0.17, t.y, Math.cos(i * 2) * 0.15];
    parts.push({ geo: top, color: t.top, pos, rot });
    parts.push({ geo: under, color: t.under, pos, rot });
  }
  // Leader spike
  parts.push({ geo: new THREE.ConeGeometry(0.2, 0.9, 5), color: 0xeef6e2, pos: [0, 7.05, 0] });
  return parts;
}

/** Faceted leaf lobe: lobed icosahedron, gently domed (not pancaked), chunky facets for crisp cel bands. */
function createLeafLobe(radius: number, seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, radius < 1.15 ? 0 : 1);
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    dir.copy(v).normalize();
    const lobe =
      1.0 +
      Math.sin(dir.x * 3.6 + seed) * 0.13 +
      Math.cos(dir.z * 3.9 - seed * 1.3) * 0.12 +
      Math.sin(dir.y * 3.1 + seed * 0.7) * 0.08;
    v.multiplyScalar(lobe);
    v.y *= v.y < 0 ? 0.86 : 1.02;
    pos.setXYZ(i, v.x, v.y, v.z);
    if (uv) {
      uv.setXY(
        i,
        (Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5) * 1.6,
        (Math.asin(Math.max(-1, Math.min(1, dir.y))) / Math.PI + 0.5) * 1.4,
      );
    }
  }
  return geo;
}

export function buildOakTreeParts(): ColoredPartSpec[] {
  const cyl = (rt: number, rb: number, h: number, seg: number, color: number, pos: [number, number, number], rot: [number, number, number]): ColoredPartSpec => ({
    geo: new THREE.CylinderGeometry(rt, rb, h, seg),
    color,
    pos,
    rot,
  });
  const lobes: Array<[number, number, number, number, number]> = [
    // x, y, z, radius, vertex tint (cool/inner lower lobes -> sunlit crown)
    [0.0, 5.6, 0.0, 1.7, 0xc6d3ba],
    [-1.65, 4.84, 0.58, 1.5, 0x8fae9e],
    [1.63, 5.24, -0.45, 1.56, 0xa9c7a0],
    [0.3, 4.95, 1.3, 1.25, 0xb2c2a6],
    [-0.38, 5.1, -1.3, 1.25, 0xbac9ad],
    [0.36, 7.05, 0.1, 1.48, 0xfffac1],
    [-1.78, 6.1, 0.34, 1.08, 0xd7e490],
    [2.12, 5.98, -0.1, 1.1, 0xe7f2be],
    [-0.8, 6.45, -0.55, 1.08, 0xe0e9d3],
    [0.85, 6.4, 0.7, 1.05, 0xe6eed9],
  ];
  const parts: ColoredPartSpec[] = [
    // Root-flared crooked trunk
    lathePart([[0.74, 0.0], [0.46, 0.7], [0.36, 2.4], [0.3, 4.2]], 7, 0x59341e, [0, 0, 0], [0.05, 0, 0.06]),
    // Limbs reaching up into the crown mass
    cyl(0.16, 0.27, 2.1, 6, 0x52301b, [-0.78, 4.35, 0.3], [0.22, 0, 0.62]),
    cyl(0.15, 0.25, 2.2, 6, 0x52301b, [0.82, 4.5, -0.26], [-0.2, 0, -0.58]),
    cyl(0.13, 0.21, 1.8, 6, 0x4a2a17, [0.12, 4.6, 0.72], [0.58, 0, -0.08]),
  ];
  for (let i = 0; i < lobes.length; i++) {
    const [x, y, z, r, c] = lobes[i]!;
    parts.push({ geo: createLeafLobe(r, 3 + i * 11), color: c, pos: [x, y, z], rot: [0, i * 0.7, 0] });
  }
  return parts;
}
