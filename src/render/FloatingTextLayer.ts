/**
 * KRUNKEDBONK — Zero-GC 2D Arcade Overlay: Chunky Toon-Inked Damage Numbers, Elite HP Bars,
 * Off-Screen Boss/Portal Indicators & Screen-Edge Kinetic Feedback (Speed Lines / Vignette)
 *
 * Renders directly onto an aligned 2D overlay canvas with zero DOM churn:
 * - Chunky arcade numbers with thick black-ink outlines + hard ink drop, elastic pop-in and a
 *   golden-angle radial/arc spread that pushes clusters clear of the center crosshair
 * - Unmistakable tiers: Normal (warm ivory), Crit (gold "!"), Megacrit (fiery "!!"),
 *   BONK / EXEC (oversized magenta-gold slam), Heal/Shield/XP/Gold/Silver (semantic colors)
 * - Projected overhead HP bars above wounded elites & minibosses
 * - Off-screen directional edge arrows for active Bosses & open Boss Portals
 * - High-speed kinetic streaks, damage-hit / low-HP crimson pulse, level-up golden flash
 *
 * ZERO per-frame allocations: the entry pool, style table, font strings, fill gradients,
 * vignette gradients and label strings (lazy number cache) are all built ahead of time.
 */

import * as THREE from 'three';
import type { ElementType, SimEvent, SimState } from '../contracts/index';
import { drawPixelIcon } from '../assets/PixelBitmapFont';

const MAX_FLOATING_TEXTS = 96;
const MAX_RENDERED_TEXTS = 18;
const LABEL_CACHE_SIZE = 4096;
const GOLDEN_ANGLE = 2.399963229728653;
const INK = '#0b0710';
const DISPLAY_FONT_STACK = '"Arial Black", "Segoe UI Black", Impact, system-ui, sans-serif';

/** Style ids (index into STYLES). */
const S_NORMAL = 0; // 0..6 = Physical + elemental normals
const S_CRIT = 7;
const S_MEGA = 8;
const S_EXEC = 9;
const S_BONK = 10;
const S_HEAL = 11;
const S_SHIELD = 12;
const S_XP = 13;
const S_GOLD = 14;
const S_SILVER = 15;
const S_LEVEL = 16;
const S_DODGE = 17;
const S_BHOP = 18;
const S_PYLON = 19;

interface TextStyle {
  /** Base font size in CSS px (pop & compact scaling are applied through the transform). */
  px: number;
  top: string;
  bottom: string;
  /** Optional outer glow ring stroked under the ink outline (BONK/EXEC slam). */
  glow: string | null;
  maxAge: number;
  /** Elastic pop amplitude: start scale = 1 - amp, peak ~= 1 + 0.35 * amp. */
  amp: number;
  /** Radial burst distance (px) and upward drift speed (px/s). */
  dist: number;
  rise: number;
  shake: number;
  priority: number;
  /** Text template kind for the label cache. */
  label: 'num' | 'crit' | 'mega' | 'exec' | 'bonk' | 'hp' | 'sh' | 'xp' | 'g' | 's' | 'lvl' | 'dodge' | 'bhop' | 'pylon';
}

const ELEMENT_INDEX: Record<ElementType, number> = {
  Physical: 0,
  Fire: 1,
  Ice: 2,
  Lightning: 3,
  Poison: 4,
  Void: 5,
  Holy: 6,
};

function normalStyle(bottom: string): TextStyle {
  return {
    px: 17,
    top: '#fffdf2',
    bottom,
    glow: null,
    maxAge: 0.62,
    amp: 0.78,
    dist: 24,
    rise: 34,
    shake: 0,
    priority: 1,
    label: 'num',
  };
}

const STYLES: readonly TextStyle[] = [
  // Normal hits: bright warm ivory; elements only tint the lower half of the glyph
  normalStyle('#ffe1a8'), // Physical
  normalStyle('#ffa35c'), // Fire
  normalStyle('#a8f0ff'), // Ice
  normalStyle('#fff07a'), // Lightning
  normalStyle('#b6ff8c'), // Poison
  normalStyle('#e3b3ff'), // Void
  normalStyle('#fff3b0'), // Holy
  // Crit — vibrant gold + "!"
  { px: 22, top: '#fffbc8', bottom: '#ffc21a', glow: null, maxAge: 0.74, amp: 1.0, dist: 32, rise: 38, shake: 0.6, priority: 2, label: 'crit' },
  // Megacrit — fiery orange-gold + "!!"
  { px: 26, top: '#fff2a0', bottom: '#ff6a12', glow: '#7a1d06', maxAge: 0.86, amp: 1.12, dist: 38, rise: 40, shake: 1.4, priority: 3, label: 'mega' },
  // Execute — oversized magenta-gold slam
  { px: 28, top: '#ffe566', bottom: '#ff3fbf', glow: '#5c0a4a', maxAge: 0.92, amp: 1.22, dist: 40, rise: 36, shake: 1.8, priority: 4, label: 'exec' },
  // BONK 20x — the biggest slam on screen
  { px: 33, top: '#ffe96b', bottom: '#ff2fd6', glow: '#5c0a4a', maxAge: 1.02, amp: 1.32, dist: 44, rise: 34, shake: 2.6, priority: 4, label: 'bonk' },
  // Semantic pickups / sustain
  { px: 17, top: '#e6ffdc', bottom: '#2fdc68', glow: null, maxAge: 0.78, amp: 0.85, dist: 18, rise: 44, shake: 0, priority: 2, label: 'hp' },
  { px: 16, top: '#e8fbff', bottom: '#2cbcff', glow: null, maxAge: 0.74, amp: 0.85, dist: 18, rise: 44, shake: 0, priority: 1, label: 'sh' },
  { px: 15, top: '#eafff6', bottom: '#2dd4bf', glow: null, maxAge: 0.7, amp: 0.8, dist: 16, rise: 46, shake: 0, priority: 1, label: 'xp' },
  { px: 16, top: '#fff6c0', bottom: '#f0a817', glow: null, maxAge: 0.72, amp: 0.85, dist: 16, rise: 46, shake: 0, priority: 1, label: 'g' },
  { px: 15, top: '#ffffff', bottom: '#b9c0cf', glow: null, maxAge: 0.7, amp: 0.8, dist: 16, rise: 46, shake: 0, priority: 1, label: 's' },
  // Callouts
  { px: 24, top: '#ffffff', bottom: '#38f2ff', glow: '#0a3a52', maxAge: 1.15, amp: 1.1, dist: 0, rise: 30, shake: 0.8, priority: 4, label: 'lvl' },
  { px: 17, top: '#ffffff', bottom: '#62e8ff', glow: null, maxAge: 0.68, amp: 0.9, dist: 14, rise: 40, shake: 0, priority: 2, label: 'dodge' },
  { px: 17, top: '#fff4a3', bottom: '#ffae19', glow: null, maxAge: 0.66, amp: 0.9, dist: 14, rise: 40, shake: 0, priority: 2, label: 'bhop' },
  { px: 23, top: '#dcffe9', bottom: '#2fdc68', glow: '#0b3d22', maxAge: 1.1, amp: 1.1, dist: 0, rise: 30, shake: 0.8, priority: 4, label: 'pylon' },
];

const STYLE_COUNT = STYLES.length;

interface FloatingEntry {
  active: boolean;
  style: number;
  text: string;
  /** Approximate half label width in base-font px (cached at spawn; no per-frame measureText). */
  halfW: number;
  wx: number;
  wy: number;
  wz: number;
  /** Unit screen-space burst direction (golden-angle fan, biased upward). */
  dirX: number;
  dirY: number;
  age: number;
}

function easeOutElastic(p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  return Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
}

function easeOutCubic(p: number): number {
  const q = 1 - Math.min(1, Math.max(0, p));
  return 1 - q * q * q;
}

export class FloatingTextLayer {
  private readonly canvas: HTMLCanvasElement | null = null;
  private readonly ctx: CanvasRenderingContext2D | null = null;
  private readonly pool: FloatingEntry[] = [];
  private cursor = 0;
  private spawnCounter = 0;

  private width = 1280;
  private height = 720;
  private dpr = 1;
  private enabled = true;
  private jitterSeed = 0x1a2b3c4d;

  // Screen-edge feedback timers
  private hurtFlash = 0;
  private levelFlash = 0;
  private speedLinesAlpha = 0;
  private clockSec = 0;

  // Pre-built style assets (ZERO per-frame allocs)
  private readonly fonts: string[] = [];
  private readonly fills: (CanvasGradient | string)[] = [];
  private readonly labelCache: (string[] | null)[] = [];
  private redVignette: CanvasGradient | null = null;
  private goldVignette: CanvasGradient | null = null;

  // Pre-allocated scratch Vector3 & screen-space de-overlap buffers
  private readonly _proj = new THREE.Vector3();
  private readonly _camFwd = new THREE.Vector3();
  private readonly _camRight = new THREE.Vector3();
  private readonly _camUp = new THREE.Vector3();
  private readonly _toTarget = new THREE.Vector3();
  private readonly placedX = new Float32Array(MAX_FLOATING_TEXTS);
  private readonly placedY = new Float32Array(MAX_FLOATING_TEXTS);
  private readonly placedW = new Float32Array(MAX_FLOATING_TEXTS);
  private readonly placedH = new Float32Array(MAX_FLOATING_TEXTS);
  private readonly activeIndices = new Int32Array(MAX_FLOATING_TEXTS);

  constructor() {
    for (let i = 0; i < MAX_FLOATING_TEXTS; i++) {
      this.pool.push({
        active: false,
        style: S_NORMAL,
        text: '',
        halfW: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        dirX: 0,
        dirY: -1,
        age: 0,
      });
    }
    for (let s = 0; s < STYLE_COUNT; s++) {
      this.fonts.push(`900 ${STYLES[s]!.px}px ${DISPLAY_FONT_STACK}`);
      this.fills.push(STYLES[s]!.bottom);
      this.labelCache.push(null);
    }

    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.style.position = 'absolute';
      c.style.inset = '0';
      c.style.width = '100%';
      c.style.height = '100%';
      c.style.pointerEvents = 'none';
      c.style.zIndex = '4';
      this.canvas = c;
      this.ctx = c.getContext('2d');
      this.buildStyleGradients();
      this.buildVignettes();
    }
  }

  /** Two-stop vertical fills built once in glyph-local space (text is drawn at origin). */
  private buildStyleGradients(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    for (let s = 0; s < STYLE_COUNT; s++) {
      const st = STYLES[s]!;
      const half = st.px * 0.5;
      const g = ctx.createLinearGradient(0, -half, 0, half);
      g.addColorStop(0, st.top);
      g.addColorStop(0.46, st.top);
      g.addColorStop(0.54, st.bottom);
      g.addColorStop(1, st.bottom);
      this.fills[s] = g;
    }
  }

  /** Radial edge vignettes are rebuilt only on resize and faded via globalAlpha. */
  private buildVignettes(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const outerR = Math.hypot(cx, cy);
    const red = ctx.createRadialGradient(cx, cy, outerR * 0.45, cx, cy, outerR);
    red.addColorStop(0, 'rgba(220, 38, 38, 0)');
    red.addColorStop(1, 'rgba(220, 38, 38, 1)');
    this.redVignette = red;
    const gold = ctx.createRadialGradient(cx, cy, outerR * 0.4, cx, cy, outerR);
    gold.addColorStop(0, 'rgba(255, 214, 92, 0)');
    gold.addColorStop(1, 'rgba(255, 214, 92, 1)');
    this.goldVignette = gold;
  }

  public mount(container: HTMLElement): void {
    if (this.canvas && this.canvas.parentElement !== container) {
      container.appendChild(this.canvas);
    }
  }

  public unmount(): void {
    if (this.canvas && this.canvas.parentElement) {
      this.canvas.parentElement.removeChild(this.canvas);
    }
    this.clear();
  }

  public resize(width: number, height: number, dpr = 1): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.dpr = Math.min(2, Math.max(1, dpr));
    if (this.canvas) {
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
    }
    this.buildVignettes();
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public clear(): void {
    for (let i = 0; i < MAX_FLOATING_TEXTS; i++) {
      this.pool[i]!.active = false;
    }
    this.hurtFlash = 0;
    this.levelFlash = 0;
    this.speedLinesAlpha = 0;
    if (this.ctx && this.canvas) {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  private nextJitter(): number {
    let x = this.jitterSeed;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.jitterSeed = x >>> 0;
    return (this.jitterSeed / 4294967296) * 2 - 1;
  }

  /** Builds (once) and returns the label for a style/value pair. */
  private label(style: number, value: number, value2 = 0): string {
    const v = Math.max(0, Math.floor(value));
    const key = style === S_PYLON ? v * 64 + Math.min(63, Math.max(0, Math.floor(value2))) : v;
    let cache = this.labelCache[style];
    if (key < LABEL_CACHE_SIZE) {
      if (!cache) {
        cache = new Array<string>(LABEL_CACHE_SIZE);
        this.labelCache[style] = cache;
      }
      const hit = cache[key];
      if (hit !== undefined) return hit;
    }
    let text: string;
    switch (STYLES[style]!.label) {
      case 'crit':
        text = `${v}!`;
        break;
      case 'mega':
        text = `${v}!!`;
        break;
      case 'exec':
        text = `EXEC! ${v}`;
        break;
      case 'bonk':
        text = `BONK! ${v}`;
        break;
      case 'hp':
        text = `+${v} HP`;
        break;
      case 'sh':
        text = `+${v} SH`;
        break;
      case 'xp':
        text = `+${v} XP`;
        break;
      case 'g':
        text = `+${v} G`;
        break;
      case 's':
        text = `+${v} S`;
        break;
      case 'lvl':
        text = `LEVEL UP! LV.${v}`;
        break;
      case 'dodge':
        text = 'DODGE!';
        break;
      case 'bhop':
        text = `BHOP x${v}`;
        break;
      case 'pylon':
        text = `PYLON ${v}/${Math.floor(value2)}!`;
        break;
      default:
        text = `${v}`;
        break;
    }
    if (cache && key < LABEL_CACHE_SIZE) cache[key] = text;
    return text;
  }

  private countActiveLowPriority(): number {
    let n = 0;
    for (let i = 0; i < MAX_FLOATING_TEXTS; i++) {
      const p = this.pool[i]!;
      if (p.active && STYLES[p.style]!.priority <= 1) n++;
    }
    return n;
  }

  private spawn(style: number, text: string, x: number, y: number, z: number): void {
    const st = STYLES[style]!;
    // Keep dense swarms clean and readable by capping excess normal-hit / pickup spam
    if (st.priority <= 1 && this.countActiveLowPriority() >= 12) {
      return;
    }

    // Refresh (rather than stack) repeated LEVEL UP callouts
    if (style === S_LEVEL) {
      for (let i = 0; i < MAX_FLOATING_TEXTS; i++) {
        const cur = this.pool[i]!;
        if (cur.active && cur.style === S_LEVEL) {
          cur.text = text;
          cur.halfW = text.length * st.px * 0.34;
          cur.wx = x;
          cur.wy = y;
          cur.wz = z;
          cur.age = 0;
          return;
        }
      }
    }

    let slot = this.pool[this.cursor]!;
    for (let attempt = 0; attempt < 12; attempt++) {
      const candidate = this.pool[(this.cursor + attempt) % MAX_FLOATING_TEXTS]!;
      if (!candidate.active || STYLES[candidate.style]!.priority <= st.priority) {
        slot = candidate;
        this.cursor = (this.cursor + attempt + 1) % MAX_FLOATING_TEXTS;
        break;
      }
    }

    // Golden-angle fan restricted to the upper ~220° arc so numbers burst up-and-out
    this.spawnCounter = (this.spawnCounter + 1) % 1024;
    const ang = -Math.PI * 0.5 + Math.sin(this.spawnCounter * GOLDEN_ANGLE) * 1.92 + this.nextJitter() * 0.12;

    slot.active = true;
    slot.style = style;
    slot.text = text;
    // Arial Black glyphs average ~0.68em wide
    slot.halfW = text.length * st.px * 0.34;
    slot.wx = x + this.nextJitter() * 0.45;
    slot.wy = y + this.nextJitter() * 0.2;
    slot.wz = z + this.nextJitter() * 0.45;
    slot.dirX = Math.cos(ang);
    slot.dirY = Math.sin(ang);
    slot.age = 0;
  }

  public consumeEvents(events: readonly SimEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i]!;
      if (ev.type === 'player_hurt') {
        this.hurtFlash = Math.min(1, this.hurtFlash + 0.72);
      } else if (ev.type === 'player_level_up') {
        this.levelFlash = 0.85;
      }

      if (!this.enabled) continue;

      switch (ev.type) {
        case 'damage_dealt': {
          const dmg = Math.max(1, Math.round(ev.amount));
          let style: number;
          let lift: number;
          if (ev.isBonker) {
            style = S_BONK;
            lift = 2.4;
          } else if (ev.isExecute) {
            style = S_EXEC;
            lift = 2.1;
          } else if (ev.isMegacrit) {
            style = S_MEGA;
            lift = 2.0;
          } else if (ev.critTier >= 1) {
            style = S_CRIT;
            lift = 1.75;
          } else {
            style = S_NORMAL + (ELEMENT_INDEX[ev.element] ?? 0);
            lift = 1.5;
          }
          this.spawn(style, this.label(style, dmg), ev.pos.x, ev.pos.y + lift, ev.pos.z);
          break;
        }

        case 'player_level_up':
          this.spawn(S_LEVEL, this.label(S_LEVEL, ev.level), ev.pos.x, ev.pos.y + 3.5, ev.pos.z);
          break;

        case 'player_heal': {
          const amt = Math.round(ev.amount);
          if (amt >= 1) {
            this.spawn(S_HEAL, this.label(S_HEAL, amt), ev.pos.x, ev.pos.y + 2.4, ev.pos.z);
          }
          break;
        }

        case 'pickup_collected': {
          const amt = Math.round(ev.value);
          if (amt < 1) break;
          let style = -1;
          if (ev.kind === 'gold') style = S_GOLD;
          else if (ev.kind === 'silver') style = S_SILVER;
          else if (ev.kind === 'shield') style = S_SHIELD;
          else if (ev.kind === 'xp_large') style = S_XP;
          if (style >= 0) {
            this.spawn(style, this.label(style, amt), ev.pos.x, ev.pos.y + 1.6, ev.pos.z);
          }
          break;
        }

        case 'player_dodge':
          this.spawn(S_DODGE, this.label(S_DODGE, 0), ev.pos.x, ev.pos.y + 2.5, ev.pos.z);
          break;

        case 'player_jump':
          if (ev.isBhop && ev.streak >= 2) {
            this.spawn(S_BHOP, this.label(S_BHOP, ev.streak), ev.pos.x, ev.pos.y + 2.3, ev.pos.z);
          }
          break;

        case 'pylon_charged':
          this.spawn(
            S_PYLON,
            this.label(S_PYLON, ev.cleansedCount, ev.totalPylons),
            ev.pos.x,
            ev.pos.y + 4.5,
            ev.pos.z,
          );
          break;

        default:
          break;
      }
    }
  }

  public render(camera: THREE.Camera, dtSec: number, state?: Readonly<SimState>): void {
    const ctx = this.ctx;
    const canvas = this.canvas;
    if (!ctx || !canvas) return;

    const dt = Math.min(0.05, Math.max(0, dtSec));
    this.clockSec += dt;
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.6);
    this.levelFlash = Math.max(0, this.levelFlash - dt * 1.9);

    const dpr = this.dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.imageSmoothingEnabled = false;

    const inGameplay = state?.phase === 'playing';
    const isCompactViewport = this.width <= 640 || this.height <= 460;

    // 1. Screen-edge kinetic streaks, hurt & level-up feedback
    if (state && inGameplay) {
      this.renderScreenFeedback(ctx, state, dt);
    }

    // 2. Projected overhead HP bars for wounded Elites/Minibosses & off-screen Boss/Portal arrows
    if (state && inGameplay) {
      this.renderWorldIndicators(ctx, camera, state, isCompactViewport);
    }

    // 3. Floating damage numbers & combat callouts
    if (!this.enabled) return;

    const w = this.width;
    const h = this.height;
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    const scaleMult = isCompactViewport ? 0.82 : 1.0;
    const clearR = (isCompactViewport ? 46 : 64) * scaleMult;

    // Advance & collect active entries
    let activeCount = 0;
    for (let i = 0; i < MAX_FLOATING_TEXTS; i++) {
      const e = this.pool[i]!;
      if (!e.active) continue;
      e.age += dt;
      if (e.age >= STYLES[e.style]!.maxAge) {
        e.active = false;
        continue;
      }
      this.activeIndices[activeCount++] = i;
    }

    // Insertion-sort active indices by priority desc, age asc (highest impact is placed first)
    for (let i = 1; i < activeCount; i++) {
      const idx = this.activeIndices[i]!;
      const cur = this.pool[idx]!;
      const curP = STYLES[cur.style]!.priority;
      let j = i - 1;
      while (j >= 0) {
        const prev = this.pool[this.activeIndices[j]!]!;
        const prevP = STYLES[prev.style]!.priority;
        if (prevP > curP || (prevP === curP && prev.age <= cur.age)) break;
        this.activeIndices[j + 1] = this.activeIndices[j]!;
        j--;
      }
      this.activeIndices[j + 1] = idx;
    }

    const renderLimit = Math.min(activeCount, isCompactViewport ? 12 : MAX_RENDERED_TEXTS);
    let placedCount = 0;

    ctx.imageSmoothingEnabled = true;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    let lastStyle = -1;

    // Draw lowest-priority first so slams land on top: walk the sorted list in reverse after placement.
    // Pass A: place (priority order). Pass B: draw (reverse order).
    for (let n = 0; n < renderLimit; n++) {
      const e = this.pool[this.activeIndices[n]!]!;
      const st = STYLES[e.style]!;
      this._proj.set(e.wx, e.wy, e.wz).project(camera);
      if (this._proj.z > 1.0 || this._proj.z < -1.0) {
        this.placedW[n] = -1;
        continue;
      }

      let sx = (this._proj.x + 1) * halfW;
      let sy = (1 - this._proj.y) * halfH;

      // Crosshair clearance: anchors inside the reticle ring are pushed outward along their burst dir
      const cdx = sx - halfW;
      const cdy = sy - halfH;
      const cd = Math.sqrt(cdx * cdx + cdy * cdy);
      if (cd < clearR) {
        if (cd > 4) {
          sx = halfW + (cdx / cd) * clearR;
          sy = halfH + (cdy / cd) * clearR;
        } else {
          sx = halfW + e.dirX * clearR;
          sy = halfH + e.dirY * clearR;
        }
      }

      // Radial burst + upward arc drift
      const burst = easeOutCubic(e.age / 0.26) * st.dist * scaleMult;
      sx += e.dirX * burst;
      sy += e.dirY * burst - st.rise * e.age * scaleMult;

      if (sx < -80 || sx > w + 80 || sy < 34 || sy > h - 34) {
        this.placedW[n] = -1;
        continue;
      }

      const halfLabelW = e.halfW * scaleMult + 6;
      const halfLabelH = st.px * scaleMult * 0.56 + 3;

      // Bounding-box de-overlap: slide along the entry's own burst direction (fan, not column)
      let stepX = e.dirX;
      let stepY = e.dirY;
      if (stepY > -0.25) stepY = -0.25;
      for (let nudge = 0; nudge < 8; nudge++) {
        let collided = false;
        for (let k = 0; k < placedCount; k++) {
          const kw = this.placedW[k]!;
          if (kw < 0) continue;
          if (Math.abs(sx - this.placedX[k]!) < halfLabelW + kw && Math.abs(sy - this.placedY[k]!) < halfLabelH + this.placedH[k]!) {
            const push = halfLabelH + this.placedH[k]! + 2;
            sx += stepX * push * 0.9;
            sy += stepY * push;
            collided = true;
            break;
          }
        }
        if (!collided) break;
        stepX = -stepX * 0.85;
      }

      this.placedX[n] = sx;
      this.placedY[n] = sy;
      this.placedW[n] = halfLabelW;
      this.placedH[n] = halfLabelH;
      placedCount = n + 1;
    }

    for (let n = placedCount - 1; n >= 0; n--) {
      if (this.placedW[n]! < 0) continue;
      const e = this.pool[this.activeIndices[n]!]!;
      const st = STYLES[e.style]!;
      const t = e.age / st.maxAge;

      // Juicy elastic pop-in (overshoot ~+35% * amp, then settle) and a soft shrink while fading
      let scale = 1 + (easeOutElastic(e.age / 0.34) - 1) * st.amp;
      if (scale < 0.08) scale = 0.08;
      if (t > 0.72) scale *= 1 - (t - 0.72) * 0.35;
      scale *= scaleMult;

      let sx = this.placedX[n]!;
      const sy = this.placedY[n]!;
      if (st.shake > 0 && t < 0.3) {
        sx += Math.sin(e.age * 78) * st.shake * (1 - t / 0.3);
      }

      ctx.globalAlpha = t > 0.7 ? Math.max(0, 1 - (t - 0.7) / 0.3) : 1;
      const k = dpr * scale;
      ctx.setTransform(k, 0, 0, k, sx * dpr, sy * dpr);
      if (e.style !== lastStyle) {
        ctx.font = this.fonts[e.style]!;
        lastStyle = e.style;
      }

      const outline = Math.max(4.5, st.px * 0.3);
      // Optional colored slam ring (BONK / EXEC / megacrit / callouts)
      if (st.glow) {
        ctx.strokeStyle = st.glow;
        ctx.lineWidth = outline + 5;
        ctx.strokeText(e.text, 0, 0);
      }
      // Hard ink drop + thick ink outline
      ctx.strokeStyle = INK;
      ctx.lineWidth = outline;
      ctx.strokeText(e.text, 1.5, 2.6);
      ctx.strokeText(e.text, 0, 0);
      ctx.fillStyle = this.fills[e.style]!;
      ctx.fillText(e.text, 0, 0);
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1.0;
  }

  private renderScreenFeedback(ctx: CanvasRenderingContext2D, state: Readonly<SimState>, dt: number): void {
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const outerR = Math.hypot(cx, cy);

    // Kinetic high-speed streaks when sliding downhill / grinding rails / bhopping fast!
    const hSpeed = Math.hypot(state.player.vel.x, state.player.vel.z);
    const onRail = state.player.railId !== null;
    const targetLines =
      state.player.isSliding || onRail
        ? Math.min(1, Math.max(0.25, (hSpeed - 10) / 14))
        : Math.max(0, Math.min(1, (hSpeed - 15) / 12));
    this.speedLinesAlpha += (targetLines - this.speedLinesAlpha) * Math.min(1, dt * 8);

    if (this.speedLinesAlpha > 0.04) {
      const lineCount = 16;
      ctx.globalAlpha = this.speedLinesAlpha * (onRail ? 0.36 : 0.28);
      ctx.strokeStyle = onRail ? '#5cf7ff' : '#fff4c8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < lineCount; i++) {
        const ang = (i / lineCount) * Math.PI * 2 + Math.sin(this.clockSec * 9 + i * 2.3) * 0.06;
        const jitter = ((this.clockSec * 14 + i * 0.61) % 1.0) * 0.14;
        const r0 = outerR * (0.64 + jitter);
        const r1 = outerR * 1.06;
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Low-HP heartbeat / damage-hit crimson edge pulse
    const hpRatio = state.player.maxHp > 0 ? state.player.hp / state.player.maxHp : 1;
    const lowHpPulse =
      hpRatio < 0.28 && !state.player.dead
        ? (0.22 + Math.sin(this.clockSec * 7.5) * 0.12) * (1 - hpRatio / 0.28)
        : 0;
    const redAmt = Math.min(0.62, this.hurtFlash * 0.48 + lowHpPulse);
    if (redAmt > 0.01 && this.redVignette) {
      ctx.globalAlpha = redAmt;
      ctx.fillStyle = this.redVignette;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }

    // Level-up golden radiance pulse
    if (this.levelFlash > 0.01 && this.goldVignette) {
      ctx.globalAlpha = this.levelFlash * 0.34;
      ctx.fillStyle = this.goldVignette;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
    }
  }

  private renderWorldIndicators(
    ctx: CanvasRenderingContext2D,
    camera: THREE.Camera,
    state: Readonly<SimState>,
    isCompact: boolean,
  ): void {
    const halfW = this.width * 0.5;
    const halfH = this.height * 0.5;
    const pPos = state.player.pos;
    const enemies = state.enemies;

    // 0. Compact world-space HP bar (+ shield bar) right beneath the hero's boots
    if (!state.player.dead) {
      this._proj.set(pPos.x, pPos.y - 0.08, pPos.z).project(camera);
      if (this._proj.z >= -1.0 && this._proj.z <= 1.0) {
        const px = (this._proj.x + 1) * halfW;
        const py = (1 - this._proj.y) * halfH + (isCompact ? 10 : 14);
        if (px > 40 && px < this.width - 40 && py > 40 && py < this.height - 24) {
          const barW = isCompact ? 46 : 58;
          const hpH = isCompact ? 5 : 6;
          const bx = Math.round(px - barW * 0.5);
          const by = Math.round(py);
          const hpRatio = state.player.maxHp > 0 ? Math.max(0, Math.min(1, state.player.hp / state.player.maxHp)) : 0;

          if (state.player.maxShield > 0) {
            const shH = 3;
            const shRatio = Math.max(0, Math.min(1, state.player.shield / Math.max(1, state.player.maxShield)));
            ctx.fillStyle = INK;
            ctx.fillRect(bx - 1, by - shH - 2, barW + 2, shH + 2);
            ctx.fillStyle = '#14a3f5';
            ctx.fillRect(bx, by - shH - 1, Math.round(barW * shRatio), shH);
          }

          ctx.fillStyle = INK;
          ctx.fillRect(bx - 1, by - 1, barW + 2, hpH + 2);
          ctx.fillStyle = '#e81e1e';
          ctx.fillRect(bx, by, Math.round(barW * hpRatio), hpH);
        }
      }
    }

    // A. Slim overhead HP bars above wounded Elites & Minibosses (max 10)
    let barsDrawn = 0;
    for (let i = 0; i < enemies.length && barsDrawn < 10; i++) {
      const e = enemies[i]!;
      if (e.hp <= 0 || e.hp >= e.maxHp || e.isBoss) continue;
      if (!e.isElite && e.role !== 'miniboss') continue;

      const dx = e.pos.x - pPos.x;
      const dz = e.pos.z - pPos.z;
      if (dx * dx + dz * dz > 58 * 58) continue;

      this._proj.set(e.pos.x, e.pos.y + Math.max(2.2, e.radius * 2.5 + 0.7), e.pos.z).project(camera);
      if (this._proj.z > 1.0 || this._proj.z < -1.0) continue;

      const sx = (this._proj.x + 1) * halfW;
      const sy = (1 - this._proj.y) * halfH;
      if (sx < 24 || sx > this.width - 24 || sy < 48 || sy > this.height - 48) continue;

      const barW = e.role === 'miniboss' ? (isCompact ? 46 : 58) : isCompact ? 34 : 44;
      const barH = 5;
      const ratio = Math.max(0, Math.min(1, e.hp / Math.max(1, e.maxHp)));
      const bx = Math.round(sx - barW * 0.5);
      const by = Math.round(sy - barH * 0.5);

      ctx.fillStyle = INK;
      ctx.fillRect(bx - 2, by - 2, barW + 4, barH + 4);
      ctx.fillStyle = '#1f1626';
      ctx.fillRect(bx, by, barW, barH);
      ctx.fillStyle = e.role === 'miniboss' ? '#ff4d6d' : '#fbbf24';
      ctx.fillRect(bx, by, Math.max(1, Math.round(barW * ratio)), barH);
      barsDrawn++;
    }

    // B. Off-screen directional indicator arrows for the primary Boss & an open Boss Portal
    camera.matrixWorld.extractBasis(this._camRight, this._camUp, this._camFwd);
    this._camFwd.negate(); // Three.js cameras look down -Z

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i]!;
      if (e.isBoss && e.hp > 0) {
        this.drawEdgePointer(ctx, camera, isCompact, e.pos.x, e.pos.y + 3.0, e.pos.z, '#ff4d6d', 'skull');
        break;
      }
    }

    if (state.bossPortalOpen && state.bossPortalPos) {
      this.drawEdgePointer(
        ctx,
        camera,
        isCompact,
        state.bossPortalPos.x,
        state.bossPortalPos.y + 3.0,
        state.bossPortalPos.z,
        '#d946ef',
        'portal',
      );
    }
  }

  private drawEdgePointer(
    ctx: CanvasRenderingContext2D,
    camera: THREE.Camera,
    isCompact: boolean,
    wx: number,
    wy: number,
    wz: number,
    color: string,
    icon: 'skull' | 'portal',
  ): void {
    this._proj.set(wx, wy, wz).project(camera);
    const onScreen =
      this._proj.z >= -1.0 && this._proj.z <= 1.0 && Math.abs(this._proj.x) <= 0.92 && Math.abs(this._proj.y) <= 0.88;
    if (onScreen) return;

    const halfW = this.width * 0.5;
    const halfH = this.height * 0.5;
    this._toTarget.set(wx - camera.position.x, wy - camera.position.y, wz - camera.position.z);
    const rx = this._toTarget.dot(this._camRight);
    const ry = this._toTarget.dot(this._camUp);
    const ang = Math.atan2(-ry, rx);

    const padX = isCompact ? 30 : 44;
    const padY = isCompact ? 62 : 76;
    const maxX = halfW - padX;
    const maxY = halfH - padY;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const scale = Math.min(
      Math.abs(cos) > 0.001 ? maxX / Math.abs(cos) : 9999,
      Math.abs(sin) > 0.001 ? maxY / Math.abs(sin) : 9999,
    );
    const ex = halfW + cos * scale;
    const ey = halfH + sin * scale;

    // Ink-framed badge + directional chevron
    ctx.save();
    ctx.translate(ex, ey);
    ctx.fillStyle = 'rgba(14, 8, 18, 0.88)';
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(23, 0);
    ctx.lineTo(13, -7);
    ctx.lineTo(13, 7);
    ctx.closePath();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.rotate(-ang);

    drawPixelIcon(ctx, icon, 0, 0, 1.5, color);
    ctx.restore();
  }
}
