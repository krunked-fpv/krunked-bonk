/**
 * KRUNKEDBONK — Stylized ground dressing geometry (Sprint 3A).
 *
 * - Multi-blade arched grass tuft with 3-tone vertex shading (dark root -> body -> sunlit tip),
 *   uv.y drives GPU wind sway in the MK-Toon vertex shader.
 * - Biome scatter clusters (wildflowers, mushrooms, pebbles, twigs, bones, cactus nubs, rubble)
 *   merged into single vertex-colored low-poly geometries for one instanced draw each.
 */

import * as THREE from 'three';
import type { MapId, MapTier } from '../contracts/index';
import { mergeColoredParts, type ColoredPartSpec } from '../assets/ProceduralLowPolyPack';

/**
 * 5-blade tuft (15 triangles): blades of varied height/lean fanned around the root, each a tapered
 * lower quad + pointed tip so silhouettes read as real grass blades rather than flat cards.
 */
export function createGrassTuftGeometryV2(): THREE.BufferGeometry {
  const blades = [
    { a: 0.0, h: 0.62, lean: 0.20, w: 0.075, r: 0.04 },
    { a: 1.31, h: 0.46, lean: 0.26, w: 0.085, r: 0.09 },
    { a: 2.52, h: 0.54, lean: 0.22, w: 0.07, r: 0.08 },
    { a: 3.77, h: 0.40, lean: 0.30, w: 0.09, r: 0.10 },
    { a: 5.02, h: 0.70, lean: 0.16, w: 0.065, r: 0.06 },
  ];
  const vertsPerBlade = 9;
  const total = blades.length * vertsPerBlade;
  const positions = new Float32Array(total * 3);
  const normals = new Float32Array(total * 3);
  const uvs = new Float32Array(total * 2);
  const colors = new Float32Array(total * 3);

  const root = new THREE.Color(0x3c4a34);
  const mid = new THREE.Color(0xa9b897);
  const tip = new THREE.Color(0xf4f8dc);

  let vi = 0;
  const push = (x: number, y: number, z: number, u: number, v: number, c: THREE.Color) => {
    positions[vi * 3] = x;
    positions[vi * 3 + 1] = y;
    positions[vi * 3 + 2] = z;
    normals[vi * 3] = 0;
    normals[vi * 3 + 1] = 1;
    normals[vi * 3 + 2] = 0;
    uvs[vi * 2] = u;
    uvs[vi * 2 + 1] = v;
    colors[vi * 3] = c.r;
    colors[vi * 3 + 1] = c.g;
    colors[vi * 3 + 2] = c.b;
    vi++;
  };

  for (const b of blades) {
    const cos = Math.cos(b.a);
    const sin = Math.sin(b.a);
    const px = -sin;
    const pz = cos;
    const bx = cos * b.r;
    const bz = sin * b.r;
    const hMid = b.h * 0.55;
    const mx = bx + cos * b.lean * 0.38;
    const mz = bz + sin * b.lean * 0.38;
    const tx = bx + cos * b.lean;
    const tz = bz + sin * b.lean;
    const midW = b.w * 0.62;

    push(bx - px * b.w, 0, bz - pz * b.w, 0, 0, root);
    push(bx + px * b.w, 0, bz + pz * b.w, 1, 0, root);
    push(mx - px * midW, hMid, mz - pz * midW, 0.2, 0.55, mid);

    push(bx + px * b.w, 0, bz + pz * b.w, 1, 0, root);
    push(mx + px * midW, hMid, mz + pz * midW, 0.8, 0.55, mid);
    push(mx - px * midW, hMid, mz - pz * midW, 0.2, 0.55, mid);

    push(mx - px * midW, hMid, mz - pz * midW, 0.2, 0.55, mid);
    push(mx + px * midW, hMid, mz + pz * midW, 0.8, 0.55, mid);
    push(tx, b.h, tz, 0.5, 1.0, tip);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeBoundingSphere();
  return geo;
}

type V3 = [number, number, number];
const part = (geo: THREE.BufferGeometry, color: number, pos?: V3, rot?: V3, scale?: V3): ColoredPartSpec => ({
  geo,
  color,
  pos,
  rot,
  scale,
});

function flower(color: number, x: number, z: number, h: number): ColoredPartSpec[] {
  return [
    part(new THREE.CylinderGeometry(0.012, 0.016, h, 3), 0x3f7a35, [x, h * 0.5, z]),
    part(new THREE.OctahedronGeometry(0.098, 0), color, [x, h + 0.01, z], [0, 0.4, 0], [1.24, 0.57, 1.24]),
    part(new THREE.OctahedronGeometry(0.042, 0), 0xffc235, [x, h + 0.065, z]),
  ];
}

function pebble(color: number, x: number, z: number, s: number, rotY = 0): ColoredPartSpec {
  return part(new THREE.IcosahedronGeometry(s, 0), color, [x, s * 0.35, z], [0.3, rotY, 0.2], [1.2, 0.55, 0.95]);
}

/**
 * variant 0 = "flora" (flowers/mushrooms/weeds/shrubs), variant 1 = "stones" (pebbles/bones/rubble).
 */
export function createScatterClusterGeometry(mapId: MapId, tier: MapTier, variant: 0 | 1): THREE.BufferGeometry {
  const parts: ColoredPartSpec[] = [];
  if (mapId === 'Forest') {
    if (variant === 0) {
      const petals =
        tier === 2 ? [0xb9a6ff, 0x8fd3ff, 0xf2f0ff] : tier === 3 ? [0xff9a5c, 0xffd36b, 0xf2e2c8] : [0xfff7e6, 0xffd23f, 0xf37ea4];
      parts.push(...flower(petals[0]!, 0, 0, 0.32), ...flower(petals[1]!, 0.23, 0.12, 0.46), ...flower(petals[2]!, -0.16, 0.2, 0.28));
      // Chunky toadstool
      parts.push(
        part(new THREE.CylinderGeometry(0.035, 0.05, 0.16, 5), 0xf2e8d0, [0.12, 0.08, -0.22]),
        part(new THREE.ConeGeometry(0.13, 0.11, 6), tier === 2 ? 0x6f8cff : 0xd9412b, [0.12, 0.2, -0.22]),
      );
    } else {
      parts.push(
        pebble(0x8a9196, 0, 0, 0.12, 0.3),
        pebble(0x6f777c, 0.2, 0.1, 0.08, 1.2),
        pebble(0x9aa1a5, -0.12, 0.18, 0.06, 2.0),
        // Fallen twig
        part(new THREE.CylinderGeometry(0.018, 0.024, 0.5, 4), 0x6b4a2b, [0.05, 0.03, -0.18], [0, 0.7, Math.PI * 0.5]),
      );
    }
  } else if (mapId === 'Desert') {
    if (variant === 0) {
      // Dry desert shrub + stubby cactus nub
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        parts.push(
          part(new THREE.ConeGeometry(0.03, 0.34, 3), 0x9c8550, [Math.cos(a) * 0.06, 0.16, Math.sin(a) * 0.06], [Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5]),
        );
      }
      parts.push(
        part(new THREE.CylinderGeometry(0.07, 0.09, 0.26, 6), 0x4f8a3a, [0.3, 0.13, 0.1]),
        part(new THREE.DodecahedronGeometry(0.075, 0), 0x5e9c45, [0.3, 0.28, 0.1], undefined, [1, 0.8, 1]),
        part(new THREE.OctahedronGeometry(0.035, 0), 0xff7aa8, [0.3, 0.36, 0.1]),
      );
    } else {
      parts.push(
        pebble(0xc79a63, 0, 0, 0.14, 0.4),
        pebble(0xa87a4b, 0.22, -0.08, 0.09, 1.4),
        // Bleached bone
        part(new THREE.CylinderGeometry(0.02, 0.02, 0.34, 4), 0xf2e8d2, [-0.18, 0.03, 0.12], [0, 0.4, Math.PI * 0.5]),
        part(new THREE.DodecahedronGeometry(0.035, 0), 0xf2e8d2, [-0.33, 0.03, 0.06]),
        part(new THREE.DodecahedronGeometry(0.035, 0), 0xf2e8d2, [-0.03, 0.03, 0.18]),
      );
    }
  } else if (mapId === 'Graveyard') {
    if (variant === 0) {
      // Dead weeds + glowing ghost-cap mushrooms
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.3;
        parts.push(part(new THREE.ConeGeometry(0.022, 0.38, 3), 0x4a4060, [Math.cos(a) * 0.05, 0.18, Math.sin(a) * 0.05], [Math.cos(a) * 0.45, 0, Math.sin(a) * 0.45]));
      }
      parts.push(
        part(new THREE.CylinderGeometry(0.025, 0.035, 0.12, 5), 0xd8d2e8, [0.2, 0.06, 0.1]),
        part(new THREE.ConeGeometry(0.09, 0.08, 6), 0x5cf2d6, [0.2, 0.15, 0.1]),
        part(new THREE.CylinderGeometry(0.02, 0.03, 0.09, 5), 0xd8d2e8, [0.3, 0.045, -0.05]),
        part(new THREE.ConeGeometry(0.065, 0.06, 6), 0x5cf2d6, [0.3, 0.11, -0.05]),
      );
    } else {
      parts.push(
        pebble(0x6c6a82, 0, 0, 0.11, 0.2),
        pebble(0x56546b, 0.18, 0.12, 0.07, 1.1),
        // Scattered bones + tiny skull
        part(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 4), 0xe8e2d0, [-0.16, 0.025, -0.1], [0, 1.1, Math.PI * 0.5]),
        part(new THREE.DodecahedronGeometry(0.07, 0), 0xefe9d8, [0.06, 0.06, -0.24], undefined, [1, 0.9, 1.1]),
        part(new THREE.BoxGeometry(0.03, 0.03, 0.02), 0x1b1826, [0.04, 0.07, -0.18]),
        part(new THREE.BoxGeometry(0.03, 0.03, 0.02), 0x1b1826, [0.09, 0.07, -0.18]),
      );
    }
  } else {
    // FinalBossMap: shattered obsidian rubble with gold flecks
    parts.push(
      part(new THREE.TetrahedronGeometry(0.16, 0), 0x3b2c35, [0, 0.07, 0], [0.4, 0.2, 0.3]),
      part(new THREE.TetrahedronGeometry(0.1, 0), 0x4a3742, [0.22, 0.04, 0.1], [1.1, 0.5, 0.2]),
      part(new THREE.OctahedronGeometry(0.05, 0), 0xe0a63a, [-0.15, 0.03, 0.14], undefined, [1, 0.5, 1]),
    );
  }
  return mergeColoredParts(parts);
}
