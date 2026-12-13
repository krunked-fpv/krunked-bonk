/**
 * KRUNKEDBONK — Crunchy Valheim / PS1 Hand-Painted Pixel-Art Procedural DataTextures
 *
 * Authors crisp 64x64 low-poly pixel-art textures with cohesive earthy color harmony,
 * deliberate chunky texel clusters, mossy ruined castle stone bricks with pixel ivy,
 * dappled Valheim-style multi-tone leaf canopies, warm sunlit desert dunes & carved
 * sandstone, gnarled bark, pixel-shaded plate armor, dusty linen bandages, and clean
 * retro-fantasy cloth/fur shading.
 *
 * 100% deterministic, zero external files, strict THREE.NearestFilter + generateMipmaps=false
 * to satisfy every Gate A procedural contract.
 */

import * as THREE from 'three';

export type PainterlyTextureId =
  | 'terrain_grass'
  | 'terrain_cliff'
  | 'terrain_desert'
  | 'terrain_graveyard'
  | 'terrain_citadel'
  | 'desert_sandstone'
  | 'desert_cactus'
  | 'graveyard_cobble'
  | 'graveyard_iron'
  | 'citadel_obsidian'
  | 'citadel_magma'
  | 'mummy_wraps'
  | 'metal_armor'
  | 'spectral_ectoplasm'
  | 'bark_grain'
  | 'foliage_pine'
  | 'foliage_oak'
  | 'shrine_rune'
  | 'chest_wood'
  | 'rail_energy'
  | 'portal_swirl'
  | 'character_palette'
  | 'stone_golem'
  | 'bone_ivory'
  | 'slime_gel'
  | 'ceramic_pot'
  | 'jump_pad';

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Tileable smooth value noise on a period-N torus so pixel-art tiles repeat seamlessly. */
function tileNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const ix0 = ((x0 % period) + period) % period;
  const iy0 = ((y0 % period) + period) % period;
  const ix1 = (ix0 + 1) % period;
  const iy1 = (iy0 + 1) % period;

  const a = hash2(ix0, iy0, seed);
  const b = hash2(ix1, iy0, seed);
  const c = hash2(ix0, iy1, seed);
  const d = hash2(ix1, iy1, seed);
  return (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
}

function tileFbm(u: number, v: number, basePeriod: number, seed: number): number {
  return (
    tileNoise(u, v, basePeriod, seed) * 0.56 +
    tileNoise(u, v, basePeriod * 2, seed + 19) * 0.29 +
    tileNoise(u, v, basePeriod * 4, seed + 47) * 0.15
  );
}

/** Quantizes a scalar value to crisp pixel-art shade ramps (authentic PS1/Valheim hand-painted feel). */
function quantize(t: number, steps: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return Math.round(c * (steps - 1)) / (steps - 1);
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function lerpHex(hexA: number, hexB: number, t: number): number {
  const k = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const ar = (hexA >> 16) & 255;
  const ag = (hexA >> 8) & 255;
  const ab = hexA & 255;
  const br = (hexB >> 16) & 255;
  const bg = (hexB >> 8) & 255;
  const bb = hexB & 255;
  return (
    (clampByte(ar + (br - ar) * k) << 16) |
    (clampByte(ag + (bg - ag) * k) << 8) |
    clampByte(ab + (bb - ab) * k)
  );
}

function rampHex(palette: readonly number[], t: number): number {
  const k = t <= 0 ? 0 : t >= 1 ? 0.9999 : t;
  const idx = Math.min(palette.length - 1, Math.floor(k * palette.length));
  return palette[idx]!;
}

/**
 * Tileable jittered Voronoi on a `cells` x `cells` torus. Writes [nearest dist, edge gap (d2 - d1), cell hash]
 * into `out` (normalized to cell size) — used for crisp cobble/slab/pebble layouts with seamless wrap.
 */
function tileVoronoi(u: number, v: number, cells: number, seed: number, out: Float64Array): void {
  const x = u * cells;
  const y = v * cells;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let d1 = 9;
  let d2 = 9;
  let id = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const gx = cx + ox;
      const gy = cy + oy;
      const wx = ((gx % cells) + cells) % cells;
      const wy = ((gy % cells) + cells) % cells;
      const px = gx + 0.15 + hash2(wx, wy, seed) * 0.7;
      const py = gy + 0.15 + hash2(wx, wy, seed + 7) * 0.7;
      const d = Math.hypot(px - x, py - y);
      if (d < d1) {
        d2 = d1;
        d1 = d;
        id = hash2(wx, wy, seed + 13);
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  out[0] = d1;
  out[1] = d2 - d1;
  out[2] = id;
}

const _vor = new Float64Array(3);

/** Full-resolution terrain texel size (no 2x downsample — crisp, intentional pixel clusters). */
const TERRAIN_TEX = 128;

function makeDataTexture(
  width: number,
  height: number,
  painter: (x: number, y: number, u: number, v: number) => number,
): THREE.DataTexture {
  const data = new Uint8Array(width * height * 4);
  const invW = 1 / width;
  const invH = 1 / height;
  for (let y = 0; y < height; y++) {
    const v = y * invH;
    for (let x = 0; x < width; x++) {
      const hex = painter(x, y, x * invW, v);
      const idx = (y * width + x) * 4;
      data[idx] = (hex >> 16) & 255;
      data[idx + 1] = (hex >> 8) & 255;
      data[idx + 2] = hex & 255;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function buildAllPainterlyTextures(): Record<PainterlyTextureId, THREE.DataTexture> {
  return {
    // 128x128 full-res multi-tone turf: quantized clump tones + crisp leaning blade strokes (root shade -> sunlit tip)
    terrain_grass: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (x, y, u, v) => {
      const macro = tileFbm(u, v, 4, 11);
      const patch = tileNoise(u, v, 8, 23);
      // Neutralized luminance-rich moss ramp so biome vertex colors drive Forest T1/T2/T3 hue cleanly
      const turfRamp = [0x8a9c78, 0x9db08a, 0xb1c497, 0xc3d3a2];
      let col = rampHex(turfRamp, quantize(macro * 0.62 + patch * 0.38, 4));
      // Two staggered 8px cell grids, each live cell holds one curved leaning blade (wraps seamlessly at 128)
      for (let layer = 0; layer < 2; layer++) {
        const gx = (x + layer * 4) & 127;
        const gy = (y + layer * 4) & 127;
        const cx = gx >> 3;
        const cy = gy >> 3;
        const lx = gx & 7;
        const ly = gy & 7;
        if (hash2(cx, cy, 41 + layer * 17) < 0.2) continue;
        const bx = 1 + Math.floor(hash2(cx, cy, 43 + layer) * 5);
        const len = 3 + Math.floor(hash2(cx, cy, 47 + layer) * 4);
        const lean = hash2(cx, cy, 53 + layer) < 0.5 ? -1 : 1;
        if (ly >= len) continue;
        const bxAt = bx + Math.round((lean * ly * ly) / (len * 2));
        const t = ly / Math.max(1, len - 1);
        if (lx === bxAt) {
          col =
            t > 0.7
              ? lerpHex(col, 0xe9f2b6, 0.5)
              : t < 0.25
                ? lerpHex(col, 0x55684a, 0.5)
                : lerpHex(col, 0xd2e0a6, 0.32);
        } else if (lx === bxAt + 1 && ly < len - 1) {
          col = lerpHex(col, 0x6f8360, 0.28);
        }
      }
      // Sparse clover/blossom specks on lighter clumps
      if (hash2(x >> 1, y >> 1, 61) > 0.987 && macro > 0.5) col = lerpHex(col, 0xf3f0c4, 0.55);
      return col;
    }),

    // 128x128 mossy slate strata: warped ledges split into blocks, lit ledge lips, undercut shadow, moss on tops
    terrain_cliff: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (_x, _y, u, v) => {
      const warp = (tileFbm(u, v, 3, 41) - 0.5) * 0.1;
      const strata = (v + warp + Math.sin(u * Math.PI * 4) * 0.012) * 7;
      const row = Math.floor(strata);
      const rowFrac = strata - row;
      const rowW = ((row % 7) + 7) % 7;
      const blocks = 3 + Math.floor(hash2(rowW, 0, 53) * 3);
      const bu = u * blocks + hash2(rowW, 1, 53);
      const bIdx = Math.floor(bu);
      const bFrac = bu - bIdx;
      const blockTone = hash2(((bIdx % blocks) + blocks) % blocks, rowW, 59);
      const grain = tileNoise(u, v, 16, 67);
      if (rowFrac < 0.075 || (bFrac < 0.03 && rowFrac < 0.9)) return 0x2a3036;
      const stoneRamp = [0x5e676e, 0x737d85, 0x89939b, 0x9fa9b0, 0xb6bec5];
      let col = rampHex(stoneRamp, quantize(blockTone * 0.55 + grain * 0.45, 5));
      if (rowFrac > 0.86) col = lerpHex(col, 0xd2dae0, 0.32);
      else if (rowFrac < 0.16) col = lerpHex(col, 0x3c444b, 0.35);
      const mossN = tileNoise(u, v, 12, 79);
      if (mossN > 0.5 && rowFrac > 0.74 - mossN * 0.3) {
        col = rampHex([0x3b6431, 0x4d7c3a, 0x659848], quantize(grain * 0.7 + mossN * 0.3, 3));
      }
      return col;
    }),

    // 128x128 wind-combed sand: tileable warped ripple crests/troughs, 5-tone dune values, sparse grains & glints
    terrain_desert: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (x, y, u, v) => {
      const warp = tileFbm(u, v, 3, 83);
      const ripple = Math.sin((v * 6 + u * 2 + warp * 1.6) * Math.PI * 2) * 0.5 + 0.5;
      const macro = tileFbm(u, v, 4, 89);
      let col = rampHex(
        [0xc8b490, 0xd6c3a0, 0xe3d2b2, 0xeee0c4, 0xf7ecd5],
        quantize(macro * 0.86 + ripple * 0.14, 5),
      );
      if (ripple > 0.88) col = lerpHex(col, 0xfff6e2, 0.16);
      else if (ripple < 0.1) col = lerpHex(col, 0xae9874, 0.14);
      const grain = hash2(x, y, 97);
      if (grain > 0.978) col = lerpHex(col, 0x9c8462, 0.45);
      else if (grain < 0.01) col = lerpHex(col, 0xffffff, 0.5);
      return col;
    }),

    // 128x128 layered sandstone: 9 warped strata, eroded seams, lit ledges, weathering pits & vertical fractures
    desert_sandstone: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (_x, _y, u, v) => {
      const warp = (tileFbm(u, v, 3, 101) - 0.5) * 0.08;
      const s = (v + warp) * 9;
      const layer = Math.floor(s);
      const lf = s - layer;
      const lw = ((layer % 9) + 9) % 9;
      const grain = tileNoise(u, v, 16, 107);
      const sandRamp = [0x8a6644, 0xa57d55, 0xc19668, 0xd8b081, 0xeacb9c];
      let col = rampHex(sandRamp, quantize(hash2(lw, 0, 103) * 0.55 + grain * 0.45, 5));
      if (lf < 0.1) col = lerpHex(col, 0x6a4a30, 0.55);
      else if (lf > 0.88) col = lerpHex(col, 0xf6dfb4, 0.35);
      if (tileNoise(u, v, 32, 109) > 0.8) col = lerpHex(col, 0x7a5a3c, 0.4);
      const fr = Math.abs((((u * 4 + hash2(lw, 1, 111)) % 1) + 1) % 1 - 0.5);
      if (fr < 0.012 && hash2(lw, 2, 113) > 0.4) col = lerpHex(col, 0x5c3f28, 0.6);
      return col;
    }),

    // 64x64 Ribbed saguaro cactus skin with chunky vertical pixel flutes & subtle pale spines
    desert_cactus: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const flute = (px % 4) / 4;
      const n = tileNoise(px / 32, py / 32, 6, 113);
      if (px % 4 === 0) return 0x26421f;
      if (px % 4 === 2 && py % 5 === 0) return 0xc9cca0;
      return lerpHex(0x3e6b2e, 0x649144, quantize(flute * 0.65 + n * 0.35, 4));
    }),

    // 128x128 grave-earth: cool soil clumps, teal-grey moss, outlined pebbles strewn between the plots
    terrain_graveyard: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (_x, _y, u, v) => {
      const macro = tileFbm(u, v, 4, 127);
      const clump = tileNoise(u, v, 12, 129);
      let col = rampHex([0x6f6f8a, 0x7e7f9a, 0x8e90ab, 0x9fa1bb], quantize(macro * 0.7 + clump * 0.3, 4));
      if (clump > 0.72) col = lerpHex(col, 0x7d9a94, 0.38);
      tileVoronoi(u, v, 14, 131, _vor);
      if (_vor[2] > 0.72) {
        if (_vor[0] < 0.16) col = lerpHex(col, 0xb9bbd0, 0.45);
        else if (_vor[0] < 0.22) col = lerpHex(col, 0x55556e, 0.55);
      }
      return col;
    }),

    // 128x128 irregular slate flagstones/cobbles: tileable Voronoi stones, deep mortar, bevels, mossy joints
    graveyard_cobble: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (_x, _y, u, v) => {
      tileVoronoi(u, v, 7, 137, _vor);
      const gap = _vor[1];
      const tone = _vor[2];
      if (gap < 0.085) return tone > 0.48 ? 0x233932 : 0x131924;
      const grain = tileNoise(u, v, 32, 139);
      let c = rampHex([0x4f566c, 0x626a84, 0x77809c, 0x8d96b2, 0xa2abc6], quantize(tone * 0.6 + grain * 0.4, 5));
      if (gap < 0.13) c = lerpHex(c, 0x2c3142, 0.5);
      if (gap < 0.2 && tileNoise(u, v, 10, 141) > 0.62) c = lerpHex(c, 0x395944, 0.74);
      if (_vor[0] < 0.18 && tone > 0.5) c = lerpHex(c, 0xc4cbe0, 0.22);
      return c;
    }),

    // 64x64 Forged dark wrought-iron fence & gate metalwork
    graveyard_iron: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const n = tileNoise(px / 32, py / 32, 8, 149);
      if (px === 0 || px === 31 || py === 0 || py === 31) return 0x161b26;
      const band = Math.sin((px + py) * 0.45) * 0.5 + 0.5;
      return lerpHex(0x323b4f, 0x73829e, quantize(n * 0.6 + band * 0.4, 4));
    }),

    // 128x128 polished obsidian/basalt: glassy sheen streaks, hairline fractures, rare gold mineral flecks
    terrain_citadel: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (x, y, u, v) => {
      const n = tileFbm(u, v, 4, 157);
      tileVoronoi(u, v, 5, 159, _vor);
      const sheen = Math.sin((u * 3 + v * 2 + n * 1.4) * Math.PI * 2) * 0.5 + 0.5;
      let c = rampHex(
        [0x5a4a52, 0x6a5860, 0x7c6870, 0x8f7a80, 0xa38c90],
        quantize(n * 0.55 + _vor[2] * 0.25 + sheen * 0.2, 5),
      );
      if (sheen > 0.93) c = lerpHex(c, 0xd8c4c4, 0.35);
      if (_vor[1] < 0.035) c = 0x2a1e24;
      else if (_vor[1] < 0.07) c = lerpHex(c, 0x3a2a30, 0.5);
      if (hash2(x, y, 163) > 0.993 && n > 0.55) c = 0xf0c060;
      return c;
    }),

    // 64x64 Dark carved boss-arena monolith & armor basalt with weathered bronze trim
    citadel_obsidian: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const n = tileNoise(px / 32, py / 32, 8, 167);
      if (py === 3 || py === 4 || py === 27 || py === 28) return lerpHex(0xc98c2c, 0xf2c95e, n);
      if (py === 5 || py === 26) return 0x1a141c;
      const ramp = [0x2d2433, 0x42354a, 0x5c4a66, 0x786285];
      return rampHex(ramp, n);
    }),

    // 64x64 Glowing molten volcanic lava crust
    citadel_magma: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const qu = px / 32;
      const qv = py / 32;
      const w = tileFbm(qu, qv, 4, 173);
      const flow = tileFbm(qu + w * 0.2, qv - w * 0.16, 6, 179);
      if (flow > 0.72) return 0xfff099;
      if (flow > 0.55) return 0xff7b1c;
      if (flow > 0.38) return 0xc4201c;
      return 0x3b0f14;
    }),

    // 64x64 Layered dusty grey-cream Mummy bandages (matches Desert mummy horde!)
    mummy_wraps: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const band = (py + ((px >> 2) & 1)) % 5;
      const n = tileNoise(px / 32, py / 32, 8, 181);
      if (band === 0) return 0x524f49;
      if (band === 1) return 0x858077;
      const ramp = [0xa8a399, 0xc4bfb4, 0xdcd7cb];
      return rampHex(ramp, n);
    }),

    // 64x64 Crunchy PS1 pixel-shaded steel plate armor with dark seams & crisp highlight band!
    metal_armor: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const n = tileNoise(px / 32, py / 32, 6, 191);
      const sheen = Math.sin((px / 32 + py / 32) * Math.PI * 2) * 0.5 + 0.5;
      if (py === 0 || py === 15 || py === 31) return 0x3c444f;
      if (px === 0 || px === 31) return 0x4d5766;
      const steelRamp = [0x828e9c, 0xa8b4c2, 0xcbd5e0, 0xebf2fa, 0xffffff];
      return rampHex(steelRamp, sheen * 0.62 + n * 0.38);
    }),

    // 64x64 Spectral ghostly ectoplasm pixel shading
    spectral_ectoplasm: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const qu = px / 32;
      const qv = py / 32;
      const w = tileFbm(qu, qv, 4, 197);
      const sw = Math.sin((qu * 3 + w * 2.5) * Math.PI * 2) * 0.5 + 0.5;
      const ramp = [0x6e59a8, 0x9180cc, 0x9ec9ed, 0xd4f7ff];
      return rampHex(ramp, sw * 0.6 + w * 0.4);
    }),

    // 64x64 Deeply grooved gnarled ancient tree bark + olive moss flecks (trees & Ent Boss!)
    bark_grain: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (_x, _y, qu, qv) => {
      const warp = (tileNoise(qu, qv, 4, 211) - 0.5) * 0.14;
      const furrow = Math.sin((qu * 6 + warp * 5) * Math.PI * 2) * 0.5 + 0.5;
      const grain = tileFbm(qu * 2, qv * 0.5, 6, 223);
      const moss = tileNoise(qu, qv, 4, 229);
      if (furrow < 0.18) return 0x331f10;
      if (moss > 0.77 && grain > 0.46) return lerpHex(0x4b7029, 0x739c3c, quantize(grain, 3));
      const barkRamp = [0x5e3c20, 0x7d532d, 0x9c6b3b, 0xb8854d];
      return rampHex(barkRamp, furrow * 0.56 + grain * 0.44);
    }),

    // 64x64 SIGNATURE VALHEIM / PS1 DAPPLED PIXEL-LEAF PINE CANOPY (deep blue-teal shadow -> olive -> pale sunlit leaf dabs!)
    // (Sprint 3A: 128x128 full-res, lifted shadow floor so pines never crush to black under cel shadow)
    foliage_pine: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (x, y, u, v) => {
      const clump = tileFbm(u, v, 4, 227) * 0.75 + tileNoise(u, v, 12, 231) * 0.25;
      let col = rampHex([0x3f6650, 0x4e7a58, 0x62905e, 0x7aa868, 0x98c27a], quantize(clump, 5));
      // Herringbone needle strokes in 4px cells: lit stroke one way, shaded stroke the other
      const lx = x & 3;
      const ly = y & 3;
      const h = hash2(x >> 2, y >> 2, 235);
      if (h > 0.3) {
        if (lx === ly) col = lerpHex(col, 0xc4df98, 0.32 + h * 0.18);
        else if (lx + ly === 3 && h > 0.6) col = lerpHex(col, 0x2c4a40, 0.35);
      }
      return col;
    }),

    // 64x64 SIGNATURE VALHEIM / PS1 DAPPLED PIXEL-LEAF OAK CANOPY (bold chunky leaf clusters!)
    // (Sprint 3A: 128x128 full-res Voronoi leaf clumps — convex lit clumps, shaded crevices, lifted floor)
    foliage_oak: makeDataTexture(TERRAIN_TEX, TERRAIN_TEX, (_x, _y, u, v) => {
      tileVoronoi(u, v, 11, 233, _vor);
      const cluster = tileFbm(u, v, 4, 237);
      if (_vor[1] < 0.06) return 0x2f4f3c;
      const val = (1 - Math.min(1, _vor[0] * 1.35)) * 0.55 + _vor[2] * 0.2 + cluster * 0.25;
      let col = rampHex([0x3a5f43, 0x4b744c, 0x5f8c54, 0x79a662, 0x9cc677, 0xc6e094], quantize(val, 6));
      if (_vor[1] < 0.12) col = lerpHex(col, 0x2f4f3c, 0.4);
      return col;
    }),

    // 64x64 ICONIC MOSSY RUINED CASTLE STONE BRICK WITH HANGING GREEN PIXEL IVY!
    shrine_rune: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const qu = px / 32;
      const qv = py / 32;
      // Staggered 8-row medieval stone brick courses
      const row = py >> 2; // 8 courses per tile
      const off = (row & 1) * 4;
      const bx = (px + off) & 7;
      const by = py & 3;
      const brickId = hash2((px + off) >> 3, row, 239);
      const wear = tileNoise(qu, qv, 8, 243);

      // Draped pixel-art emerald ivy hanging down from upper brick courses & organic tendrils!
      const ivyNoise = tileFbm(qu, qv * 0.7, 4, 247);
      const hangEdge = 0.54 + Math.sin(qu * Math.PI * 4) * 0.16 + (ivyNoise - 0.5) * 0.36;
      const isIvy =
        (qv > hangEdge && ivyNoise > 0.36) ||
        (ivyNoise > 0.74 && qv > 0.22);
      if (isIvy) {
        const ivyRamp = [0x153b1c, 0x225728, 0x337030, 0x4b8c3b];
        return rampHex(ivyRamp, quantize(wear * 0.65 + hash2(px, py, 251) * 0.35, 4));
      }

      // Crisp dark weathered mortar seams between bricks
      if (bx === 0 || by === 0) return 0x242a30;
      // Weathered medieval grey-warm stone bricks
      const brickRamp = [0x545b61, 0x6b737a, 0x828b91, 0x9aa2a8, 0xb2babf];
      let col = rampHex(brickRamp, brickId * 0.55 + wear * 0.45);
      // Warm mossy/tan stone weathering on selected bricks
      if (brickId > 0.78) col = lerpHex(col, 0x827d68, 0.36);
      if (by === 3) col = lerpHex(col, 0xd0d7de, 0.28); // sunlit top brick edge
      if (by === 1) col = lerpHex(col, 0x394047, 0.28); // lower shadow lip
      return col;
    }),

    // 64x64 Chunky retro treasure chest wooden planks with iron-steel banding & rivets
    chest_wood: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const n = tileNoise(px / 32, py / 32, 8, 241);
      const isBand = px < 4 || px > 27 || py < 3 || py > 28 || (py >= 14 && py <= 17);
      if (isBand) {
        if (px === 4 || px === 27 || py === 3 || py === 28) return 0x242933;
        if ((px === 2 || px === 29) && py % 6 === 2) return 0xf2f7ff;
        return lerpHex(0x8c98a8, 0xd4dfe8, quantize(n, 3));
      }
      if (py % 5 === 0) return 0x3b2010;
      const woodRamp = [0x6e3d1e, 0x8a5029, 0xa86738, 0xc27e48];
      return rampHex(woodRamp, tileNoise(px / 32, py / 16, 6, 251));
    }),

    // 64x64 Crisp kinetic energy rail chevrons
    rail_energy: makeDataTexture(64, 64, (_x, _y, u, v) => {
      const chevron = ((u * 4 + Math.abs(v - 0.5) * 2) % 1 + 1) % 1;
      if (chevron < 0.16) return 0xffffff;
      if (chevron < 0.48) return 0x4df5ff;
      if (chevron < 0.68) return 0x1e8ec9;
      return 0x26354d;
    }),

    // 64x64 Swirling dimensional boss portal vortex
    portal_swirl: makeDataTexture(64, 64, (x, y) => {
      const u = (x >> 1) / 32;
      const v = (y >> 1) / 32;
      const dx = u - 0.5;
      const dy = v - 0.5;
      const r = Math.hypot(dx, dy) * 2.0;
      const ang = Math.atan2(dy, dx);
      const spiral = Math.sin(r * 10.0 - ang * 4.0) * 0.5 + 0.5;
      if (r < 0.24) return 0xffffff;
      const ramp = [0x241047, 0x6b28b8, 0x9b4dff, 0x62e8ff, 0xe8ffff];
      return rampHex(ramp, spiral);
    }),

    // 64x64 Crunchy PS1/Valheim hand-painted cloth/fur/skin shading (gives characters crisp pixel texels!)
    character_palette: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const qu = px / 32;
      const qv = py / 32;
      const brush = tileFbm(qu, qv, 5, 257);
      const grain = hash2(px, py, 261);
      const q = quantize(brush * 0.72 + grain * 0.28, 5);
      const lum = 0.80 + q * 0.24; // 0.80..1.04 crisp visible PS1 shading while preserving vivid vertex colors!
      const b = clampByte(Math.min(255, lum * 255));
      return (b << 16) | (b << 8) | b;
    }),

    // 64x64 Ancient moss-veined carved rock golem texture
    stone_golem: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const qu = px / 32;
      const qv = py / 32;
      const w = tileFbm(qu, qv, 4, 263);
      const crack = Math.abs(Math.sin((qu * 4 + qv * 3 + w * 2.2) * Math.PI));
      const n = tileNoise(qu, qv, 8, 269);
      if (crack < 0.06) return 0x45f5ff;
      if (crack < 0.11) return 0x222c38;
      if (n > 0.76) return 0x52823c;
      const ramp = [0x586470, 0x73808c, 0x8f9ca8, 0xb0bcc7];
      return rampHex(ramp, n);
    }),

    // 64x64 Crisp pixel-shaded ivory bone (Calcium & Skeletons!)
    bone_ivory: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const n = tileFbm(px / 32, py / 32, 6, 271);
      const ramp = [0xc9c2b2, 0xded8c8, 0xf2ede0, 0xffffff];
      return rampHex(ramp, n);
    }),

    // 64x64 Glossy pixel slime gel with crisp bubble highlights
    slime_gel: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const cx = ((px % 8) - 3.5) / 4;
      const cy = ((py % 8) - 3.5) / 4;
      const d = Math.hypot(cx, cy);
      if (d < 0.35 && hash2(px >> 3, py >> 3, 277) > 0.45) return 0xffffff;
      const n = tileNoise(px / 32, py / 32, 6, 281);
      return lerpHex(0xb8f2e8, 0xf0fffe, quantize(n, 4));
    }),

    // 64x64 Rustic clay pottery & barrels
    ceramic_pot: makeDataTexture(64, 64, (x, y) => {
      const px = x >> 1;
      const py = y >> 1;
      const n = tileNoise(px / 32, py / 32, 8, 283);
      if (py === 12 || py === 19) return 0x3b2112;
      if (py > 12 && py < 19) return ((px + py) & 2) ? 0xe6b86a : 0x784323;
      const ramp = [0xa85832, 0xc46d3f, 0xde8752, 0xf0a670];
      return rampHex(ramp, n);
    }),

    // 64x64 Crisp jump pad energy disc
    jump_pad: makeDataTexture(64, 64, (x, y) => {
      const u = (x >> 1) / 32;
      const v = (y >> 1) / 32;
      const r = Math.hypot(u - 0.5, v - 0.5) * 2.0;
      if (r < 0.25) return 0xffffff;
      if (Math.abs(r - 0.55) < 0.1 || Math.abs(r - 0.85) < 0.08) return 0x5cf7ff;
      return 0x26354d;
    }),
  };
}
