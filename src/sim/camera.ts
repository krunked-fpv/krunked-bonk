/**
 * KRUNKEDBONK — Pure Math Camera Rig Solver (1st/3rd Orbit, Terrain Pull-In, Speed FOV & MilkShake)
 *
 * 100% pure TypeScript. Zero DOM, zero Three.js, zero Math.random().
 *
 * Wave 2 additions (100% backward-compatible):
 * - Optional `blindChallenge` fog/visibility & claustrophobic FOV squeeze hint
 * - Optional `darknessActive` visibility hint (Graveyard Big Bob Darkness phase)
 * - Smooth boss-arena 3rd-person camera pull-back (`bossArenaActive` / `stepBossCameraPullback`)
 */

import {
  CAMERA_1ST_EYE_HEIGHT,
  CAMERA_3RD_OFFSET_Y,
  CAMERA_3RD_OFFSET_Z,
  FOV_DEFAULT,
  FOV_MAX,
  FOV_MIN,
  PLAYER_CAPSULE_HEIGHT,
  PLAYER_CROUCH_SCALE,
  type CameraMode,
  type ITerrainSampler,
  type PlayerState,
  type RenderSettings,
  type Vec3,
} from '../contracts/index';

/**
 * Solid world-space prop obstacle volume (cylinder or yaw-oriented box) for 3rd-person
 * camera spring-arm collision so the camera never clips inside towers, walls, piers, or boulders.
 */
export interface CameraObstacleVolume {
  x: number;
  y: number;
  z: number;
  /** Horizontal bounding radius (exact radius for cylinders; bounding circle radius for boxes) */
  radius: number;
  /** Vertical extent above base `y` */
  height: number;
  /** Optional oriented-box half-width along local X */
  halfX?: number;
  /** Optional oriented-box half-depth along local Z */
  halfZ?: number;
  /** Precomputed cos(-rotY) for zero-trig rotated box test */
  cosNegY?: number;
  /** Precomputed sin(-rotY) for zero-trig rotated box test */
  sinNegY?: number;
}

export interface CameraRigOptions {
  /** Blind challenge mode: applies claustrophobic FOV squeeze (-8 deg) & dense fog hint */
  blindChallenge?: boolean;
  /** Graveyard Big Bob Darkness phase visibility squeeze hint */
  darknessActive?: boolean;
  /** Boss arena active (Stage Boss / Big Bob / Final Boss): pulls 3rd-person camera smoothly back */
  bossArenaActive?: boolean;
  /** Optional explicit normalized blend [0..1] for boss pull-back */
  bossPullbackFactor?: number;
  /** Maximum extra pull-back distance in meters for boss arenas (default 4.5m) */
  bossPullbackDistance?: number;
  /** Previous smoothed pull-back offset in meters (used with `dtSec` for continuous damping) */
  prevBossPullbackOffset?: number;
  /** Elapsed frame delta in seconds for smooth pull-back damping */
  dtSec?: number;
  /** Optional live uninterpolated yaw override (radians) for zero-latency mouse/stick look */
  liveYaw?: number;
  /** Optional live uninterpolated pitch override (radians) for zero-latency mouse/stick look */
  livePitch?: number;
  /** Previous 3rd-person camera distance (meters) for smooth outward recovery after terrain pull-in */
  prevActualDistance?: number;
  /** Optional static solid prop obstacles (towers, walls, piers, boulders) to keep 3rd-person camera outside */
  cameraObstacles?: readonly CameraObstacleVolume[];
}

export interface CameraRig {
  position: Vec3;
  lookTarget: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  fovDeg: number;
  mode: CameraMode;
  actualDistance: number;
  shakeOffset: Vec3;
  shakeRollRad: number;
  /** Fog density multiplier hint for the renderer (1.0 normal, ~4.2 Blind challenge, ~2.8 Darkness) */
  fogDensityMultiplier?: number;
  /** Suggested maximum visibility radius in meters when Blind or Darkness is active */
  visibilityRadiusHint?: number;
  /** True when Blind challenge camera/fog hint is active */
  blindChallengeActive?: boolean;
  /** Smooth pull-back distance applied for boss arenas in meters */
  bossPullbackOffset?: number;
}

export interface MilkShakeState {
  trauma: number;
  phaseSec: number;
  decayRate: number;
}

const MIN_TERRAIN_CLEARANCE = 0.72;
const SHOULDER_TERRAIN_CLEARANCE = 0.48;
const CAMERA_SHOULDER_HALF_WIDTH = 0.55;
const OBSTACLE_PAD = 0.55;
/** Minimum clearance kept between the final camera eye and any prop shell (covers outline hull + near plane). */
const CAMERA_SHELL_GUARD_PAD = 0.25;
const MIN_3RD_PULL_DISTANCE = 1.15;
const MIN_3RD_TIGHT_DISTANCE = 0.55;
const MAX_3RD_BASE_DISTANCE = 24.0;
const MAX_3RD_BOSS_DISTANCE = 28.5;
const DEFAULT_BOSS_PULLBACK_DIST = 4.5;
const BOSS_PULLBACK_SMOOTH_RATE = 3.5;
const BLIND_CHALLENGE_FOV_DELTA_DEG = -8.0;
const BLIND_CHALLENGE_FOG_MULT = 4.2;
const BLIND_CHALLENGE_VISIBILITY_RADIUS = 16.0;
const DARKNESS_FOV_DELTA_DEG = -5.0;
const DARKNESS_FOG_MULT = 2.8;
const DARKNESS_VISIBILITY_RADIUS = 28.0;
const RAYMARCH_STEPS = 18;
const RAYMARCH_REFINE_STEPS = 5;
const CAM_DIST_RECOVER_RATE = 7.5;
const SPEED_FOV_START = 11.5;
const SPEED_FOV_FULL = 28.0;
const SPEED_FOV_MAX_KICK_DEG = 12.0;

function pointHitsObstacle(
  sx: number,
  sy: number,
  sz: number,
  o: Readonly<CameraObstacleVolume>,
  pad: number,
): boolean {
  if (sy < o.y - pad || sy > o.y + o.height + pad) {
    return false;
  }
  const dx = sx - o.x;
  const dz = sz - o.z;
  const maxR = o.radius + pad;
  if (dx * dx + dz * dz > maxR * maxR) {
    return false;
  }
  if (
    o.halfX !== undefined &&
    o.halfZ !== undefined &&
    o.cosNegY !== undefined &&
    o.sinNegY !== undefined
  ) {
    // Inverse of Three.js Y-rotation (x' = lx*cosY + lz*sinY, z' = -lx*sinY + lz*cosY)
    // using cosNegY = cos(-rotY) = cosY and sinNegY = sin(-rotY) = -sinY
    const lx = dx * o.cosNegY + dz * o.sinNegY;
    const lz = -dx * o.sinNegY + dz * o.cosNegY;
    return Math.abs(lx) <= o.halfX + pad && Math.abs(lz) <= o.halfZ + pad;
  }
  return true;
}

function pointHitsAnyCameraObstacle(
  sx: number,
  sy: number,
  sz: number,
  pivotX: number,
  pivotY: number,
  pivotZ: number,
  obstacles: readonly CameraObstacleVolume[],
  pad: number,
): boolean {
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i]!;
    if (!pointHitsObstacle(sx, sy, sz, o, pad)) continue;
    // Obstacles that contain the pivot cannot be resolved by pulling the camera toward the pivot.
    // The sweep skips them here; `resolveContainingObstacleExit` then pushes the camera out of them.
    if (pointHitsObstacle(pivotX, pivotY, pivotZ, o, 0)) {
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Distance along the back ray at which the camera fully leaves every (convex) obstacle that
 * contains the pivot, including `OBSTACLE_PAD`. Returns 0 when the pivot is in no obstacle and
 * `Infinity` when the ray cannot exit within `maxDist`.
 */
function resolveContainingObstacleExit(
  pivotX: number,
  pivotY: number,
  pivotZ: number,
  backX: number,
  backY: number,
  backZ: number,
  obstacles: readonly CameraObstacleVolume[],
  maxDist: number,
): number {
  let exitDist = 0;
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i]!;
    if (!pointHitsObstacle(pivotX, pivotY, pivotZ, o, 0)) continue;
    const coarseStep = 0.25;
    let outside = -1;
    for (let d = coarseStep; d <= maxDist + 1e-6; d += coarseStep) {
      if (!pointHitsObstacle(pivotX + backX * d, pivotY + backY * d, pivotZ + backZ * d, o, OBSTACLE_PAD)) {
        outside = d;
        break;
      }
    }
    if (outside < 0) {
      return Infinity;
    }
    let lo = outside - coarseStep;
    let hi = outside;
    for (let r = 0; r < 8; r++) {
      const mid = (lo + hi) * 0.5;
      if (pointHitsObstacle(pivotX + backX * mid, pivotY + backY * mid, pivotZ + backZ * mid, o, OBSTACLE_PAD)) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    exitDist = Math.max(exitDist, hi);
  }
  return exitDist;
}

/**
 * Minimum-displacement push of a point out of a padded obstacle volume: horizontally out through
 * the nearest side (cylinder radius or oriented-box face) or vertically over the roof, whichever
 * is shorter. Pure & deterministic.
 */
function pushOutOfObstacle(
  sx: number,
  sy: number,
  sz: number,
  o: Readonly<CameraObstacleVolume>,
  pad: number,
): Vec3 {
  const roofDy = o.y + o.height + pad - sy;
  const dx = sx - o.x;
  const dz = sz - o.z;
  let hx = sx;
  let hz = sz;
  let horizDist: number;
  if (
    o.halfX !== undefined &&
    o.halfZ !== undefined &&
    o.cosNegY !== undefined &&
    o.sinNegY !== undefined
  ) {
    const lx = dx * o.cosNegY + dz * o.sinNegY;
    const lz = -dx * o.sinNegY + dz * o.cosNegY;
    const penX = o.halfX + pad - Math.abs(lx);
    const penZ = o.halfZ + pad - Math.abs(lz);
    let nlx = lx;
    let nlz = lz;
    if (penX <= penZ) {
      nlx = (lx >= 0 ? 1 : -1) * (o.halfX + pad);
      horizDist = penX;
    } else {
      nlz = (lz >= 0 ? 1 : -1) * (o.halfZ + pad);
      horizDist = penZ;
    }
    // Back to world space (inverse of the local transform above)
    hx = o.x + nlx * o.cosNegY - nlz * o.sinNegY;
    hz = o.z + nlx * o.sinNegY + nlz * o.cosNegY;
  } else {
    const d = Math.hypot(dx, dz);
    const target = o.radius + pad;
    const ux = d > 1e-6 ? dx / d : 1;
    const uz = d > 1e-6 ? dz / d : 0;
    hx = o.x + ux * target;
    hz = o.z + uz * target;
    horizDist = target - d;
  }
  if (roofDy <= horizDist) {
    return { x: sx, y: sy + roofDy, z: sz };
  }
  return { x: hx, y: sy, z: hz };
}

function isCameraSampleObstructed(
  sx: number,
  sy: number,
  sz: number,
  pivotX: number,
  pivotY: number,
  pivotZ: number,
  rightX: number,
  rightZ: number,
  terrain: ITerrainSampler | null,
  obstacles: readonly CameraObstacleVolume[] | undefined,
): boolean {
  if (terrain !== null) {
    const center = terrain.sample(sx, sz);
    if (sy < center.height + MIN_TERRAIN_CLEARANCE) {
      return true;
    }
    // Check lateral near-plane shoulders so adjacent cliffs never slice across the wide-FOV viewport
    const leftH = terrain.sample(sx - rightX * CAMERA_SHOULDER_HALF_WIDTH, sz - rightZ * CAMERA_SHOULDER_HALF_WIDTH).height;
    if (sy < leftH + SHOULDER_TERRAIN_CLEARANCE) {
      return true;
    }
    const rightH = terrain.sample(sx + rightX * CAMERA_SHOULDER_HALF_WIDTH, sz + rightZ * CAMERA_SHOULDER_HALF_WIDTH).height;
    if (sy < rightH + SHOULDER_TERRAIN_CLEARANCE) {
      return true;
    }
  }
  if (obstacles && obstacles.length > 0) {
    if (pointHitsAnyCameraObstacle(sx, sy, sz, pivotX, pivotY, pivotZ, obstacles, OBSTACLE_PAD)) {
      return true;
    }
  }
  return false;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Create a spring-damped `MilkShake` trauma tracker.
 */
export function createMilkShakeState(decayRate = 2.4): MilkShakeState {
  return { trauma: 0, phaseSec: 0, decayRate };
}

/**
 * Add impact trauma in `[0..1]` (additive, clamped to 1).
 */
export function addShakeTrauma(shake: MilkShakeState, amount: number): void {
  if (!Number.isFinite(amount) || amount <= 0) {
    return;
  }
  shake.trauma = clamp(shake.trauma + amount, 0, 1);
}

/**
 * Advance `MilkShake` decay deterministically by `dtSec`.
 */
export function stepMilkShake(shake: MilkShakeState, dtSec: number): void {
  if (!Number.isFinite(dtSec) || dtSec <= 0) {
    return;
  }
  shake.phaseSec += dtSec;
  shake.trauma = Math.max(0, shake.trauma - shake.decayRate * dtSec);
}

/**
 * Deterministically smooth 3rd-person boss-arena camera pull-back distance in meters.
 */
export function stepBossCameraPullback(
  currentOffset: number,
  bossArenaActive: boolean,
  dtSec: number,
  maxPullback = DEFAULT_BOSS_PULLBACK_DIST,
): number {
  const safeCurrent = Number.isFinite(currentOffset) ? Math.max(0, currentOffset) : 0;
  const safeMax = Number.isFinite(maxPullback) ? clamp(maxPullback, 0, 10.0) : DEFAULT_BOSS_PULLBACK_DIST;
  const target = bossArenaActive ? safeMax : 0;
  if (!Number.isFinite(dtSec) || dtSec <= 0) {
    return safeCurrent;
  }
  const alpha = 1 - Math.exp(-BOSS_PULLBACK_SMOOTH_RATE * dtSec);
  const next = lerp(safeCurrent, target, alpha);
  return Math.abs(next - target) < 0.005 ? target : next;
}

/**
 * Solve interpolated 1st-person or 3rd-person orbit camera rig with:
 * - Classic 50 Hz snap support (`settings.classic50HzSnap` forces `alpha = 1.0`)
 * - 3rd-person spring-arm terrain collision pull-in (camera never clips underground)
 * - Smooth boss-arena pull-back support (`options.bossArenaActive`)
 * - Dynamic speed FOV kick (`+0..12 deg` during high-speed slides, bhops, and rail grinds)
 * - Optional `blindChallenge` / `darknessActive` fog & FOV hints
 * - Deterministic spring-damped `MilkShake` translational & roll trauma offset
 */
export function computeCameraRig(
  prevPlayer: Readonly<PlayerState>,
  currPlayer: Readonly<PlayerState>,
  interpAlpha: number,
  settings: Readonly<RenderSettings>,
  terrain: ITerrainSampler | null,
  shakeTrauma: number,
  shakePhaseSec?: number,
  options?: CameraRigOptions,
): CameraRig {
  const alpha = settings.classic50HzSnap ? 1.0 : clamp(Number.isFinite(interpAlpha) ? interpAlpha : 1.0, 0, 1);

  // Interpolate player position smoothly at 60/90/120 Hz, while applying immediate
  // uninterpolated look yaw/pitch (zero 20ms camera interpolation lag).
  const px = lerp(prevPlayer.pos.x, currPlayer.pos.x, alpha);
  const py = lerp(prevPlayer.pos.y, currPlayer.pos.y, alpha);
  const pz = lerp(prevPlayer.pos.z, currPlayer.pos.z, alpha);
  const yaw =
    options?.liveYaw !== undefined && Number.isFinite(options.liveYaw)
      ? options.liveYaw
      : currPlayer.yaw;
  const rawPitch =
    options?.livePitch !== undefined && Number.isFinite(options.livePitch)
      ? options.livePitch
      : currPlayer.pitch;
  const pitch = clamp(rawPitch, -1.45, 1.45);

  const vx = lerp(prevPlayer.vel.x, currPlayer.vel.x, alpha);
  const vz = lerp(prevPlayer.vel.z, currPlayer.vel.z, alpha);
  const horizSpeed = Math.hypot(vx, vz);

  const capHeight = lerp(prevPlayer.capsuleHeight, currPlayer.capsuleHeight, alpha);
  const heightRatio = clamp(capHeight / PLAYER_CAPSULE_HEIGHT, PLAYER_CROUCH_SCALE, 2.0);

  // Right-handed Y-up camera basis (yaw=0 looks along -Z, right is +X)
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const sinP = Math.sin(pitch);
  const cosP = Math.cos(pitch);

  const forward: Vec3 = {
    x: -sinY * cosP,
    y: sinP,
    z: -cosY * cosP,
  };
  const right: Vec3 = {
    x: cosY,
    y: 0,
    z: -sinY,
  };
  const up: Vec3 = {
    x: right.y * forward.z - right.z * forward.y,
    y: right.z * forward.x - right.x * forward.z,
    z: right.x * forward.y - right.y * forward.x,
  };

  // Visibility & Blind challenge hints
  const blindChallengeActive = Boolean(options?.blindChallenge);
  const darknessActive = Boolean(options?.darknessActive);
  let fogDensityMultiplier = 1.0;
  let visibilityRadiusHint: number | undefined;
  if (blindChallengeActive) {
    fogDensityMultiplier = BLIND_CHALLENGE_FOG_MULT;
    visibilityRadiusHint = BLIND_CHALLENGE_VISIBILITY_RADIUS;
  } else if (darknessActive) {
    fogDensityMultiplier = DARKNESS_FOG_MULT;
    visibilityRadiusHint = DARKNESS_VISIBILITY_RADIUS;
  }

  // Smooth boss-arena pull-back calculation
  let bossPullbackOffset = 0;
  if (options) {
    const maxPullback = clamp(
      Number.isFinite(options.bossPullbackDistance)
        ? (options.bossPullbackDistance as number)
        : DEFAULT_BOSS_PULLBACK_DIST,
      0,
      10.0,
    );
    if (options.prevBossPullbackOffset !== undefined && options.dtSec !== undefined) {
      bossPullbackOffset = stepBossCameraPullback(
        options.prevBossPullbackOffset,
        Boolean(options.bossArenaActive),
        options.dtSec,
        maxPullback,
      );
    } else if (options.bossPullbackFactor !== undefined && Number.isFinite(options.bossPullbackFactor)) {
      bossPullbackOffset = maxPullback * smoothstep01(options.bossPullbackFactor);
    } else if (options.bossArenaActive) {
      bossPullbackOffset = maxPullback;
    }
  }

  // Dynamic speed FOV kick (+0..12 deg during high-speed slide/bhop/grind), with Blind / Darkness squeeze
  const visibilityFovDelta = blindChallengeActive
    ? BLIND_CHALLENGE_FOV_DELTA_DEG
    : darknessActive
      ? DARKNESS_FOV_DELTA_DEG
      : 0;
  const safeFov = Number.isFinite(settings.fov) ? settings.fov : FOV_DEFAULT;
  const baseFov = clamp(safeFov + visibilityFovDelta, FOV_MIN, FOV_MAX);
  const speedNorm = clamp((horizSpeed - SPEED_FOV_START) / (SPEED_FOV_FULL - SPEED_FOV_START), 0, 1);
  const kineticBonus =
    currPlayer.movementState === 'Sliding' || currPlayer.movementState === 'Grinding' ? 1.5 : 0;
  const fovKick = Math.min(
    SPEED_FOV_MAX_KICK_DEG,
    speedNorm * (2 - speedNorm) * SPEED_FOV_MAX_KICK_DEG + kineticBonus * speedNorm,
  );
  const fovDeg = baseFov + fovKick;

  // Spring-damped MilkShake offset (quadratic trauma curve, deterministic harmonic oscillators)
  const clampedTrauma = clamp(Number.isFinite(shakeTrauma) ? shakeTrauma : 0, 0, 1);
  const shakeIntensity = clamp(settings.screenShakeIntensity, 0, 2);
  const amp = clampedTrauma * clampedTrauma * shakeIntensity;
  const phase =
    shakePhaseSec !== undefined && Number.isFinite(shakePhaseSec)
      ? shakePhaseSec
      : px * 0.63 + pz * 0.71 + clampedTrauma * 19.0;

  const localShakeX = (Math.sin(phase * 47.0) * 0.6 + Math.sin(phase * 83.0 + 1.3) * 0.4) * 0.42 * amp;
  const localShakeY = (Math.cos(phase * 53.0 + 0.7) * 0.6 + Math.sin(phase * 97.0 + 2.1) * 0.4) * 0.36 * amp;
  const localShakeZ = Math.sin(phase * 39.0 + 2.7) * 0.16 * amp;
  const shakeRollRad = Math.sin(phase * 43.0 + 0.4) * 0.045 * amp;

  const shakeOffset: Vec3 = {
    x: right.x * localShakeX + up.x * localShakeY + forward.x * localShakeZ,
    y: right.y * localShakeX + up.y * localShakeY + forward.y * localShakeZ,
    z: right.z * localShakeX + up.z * localShakeY + forward.z * localShakeZ,
  };

  // 1st-Person Camera
  if (settings.cameraMode === 'first') {
    const eyeY = py + CAMERA_1ST_EYE_HEIGHT * heightRatio;
    const position: Vec3 = {
      x: px + shakeOffset.x,
      y: eyeY + shakeOffset.y,
      z: pz + shakeOffset.z,
    };
    const lookTarget: Vec3 = {
      x: position.x + forward.x * 24.0,
      y: position.y + forward.y * 24.0,
      z: position.z + forward.z * 24.0,
    };

    return {
      position,
      lookTarget,
      forward,
      right,
      up,
      fovDeg,
      mode: 'first',
      actualDistance: 0,
      shakeOffset,
      shakeRollRad,
      fogDensityMultiplier,
      visibilityRadiusHint,
      blindChallengeActive,
      bossPullbackOffset: 0,
    };
  }

  // 3rd-Person Orbit Camera (default z = 11.0, y = 3.2) with boss pull-back & terrain pull-in
  const baseDesiredDist = clamp(
    Number.isFinite(settings.cameraDistance) && settings.cameraDistance > 0
      ? settings.cameraDistance
      : CAMERA_3RD_OFFSET_Z,
    MIN_3RD_PULL_DISTANCE,
    MAX_3RD_BASE_DISTANCE,
  );
  const desiredDist = clamp(
    baseDesiredDist + bossPullbackOffset,
    MIN_3RD_PULL_DISTANCE,
    MAX_3RD_BOSS_DISTANCE,
  );

  const pivotHeight = CAMERA_3RD_OFFSET_Y * Math.max(0.68, heightRatio) + bossPullbackOffset * 0.18;
  const pivotX = px;
  const pivotY = py + pivotHeight;
  const pivotZ = pz;

  const backX = -forward.x;
  const backY = -forward.y;
  const backZ = -forward.z;

  const obstacles = options?.cameraObstacles;
  let actualDistance = desiredDist;
  let hitObstacleOrTerrain = false;
  if (terrain !== null || (obstacles && obstacles.length > 0)) {
    for (let step = 1; step <= RAYMARCH_STEPS; step++) {
      const dist = (desiredDist * step) / RAYMARCH_STEPS;
      const sx = pivotX + backX * dist;
      const sy = pivotY + backY * dist;
      const sz = pivotZ + backZ * dist;

      if (
        isCameraSampleObstructed(
          sx,
          sy,
          sz,
          pivotX,
          pivotY,
          pivotZ,
          right.x,
          right.z,
          terrain,
          obstacles,
        )
      ) {
        let lo = (desiredDist * (step - 1)) / RAYMARCH_STEPS;
        let hi = dist;
        for (let r = 0; r < RAYMARCH_REFINE_STEPS; r++) {
          const mid = (lo + hi) * 0.5;
          const mx = pivotX + backX * mid;
          const my = pivotY + backY * mid;
          const mz = pivotZ + backZ * mid;
          if (
            isCameraSampleObstructed(
              mx,
              my,
              mz,
              pivotX,
              pivotY,
              pivotZ,
              right.x,
              right.z,
              terrain,
              obstacles,
            )
          ) {
            hi = mid;
          } else {
            lo = mid;
          }
        }
        hitObstacleOrTerrain = true;
        // The tight comfort minimum must never shove the camera back into a prop shell that sits
        // right behind the pivot (player backed against a tower/wall): fall back to the refined
        // clear distance `lo` instead, which is outside every non-containing volume by construction.
        let tightDist = Math.max(MIN_3RD_TIGHT_DISTANCE, lo);
        if (
          tightDist > lo &&
          obstacles &&
          obstacles.length > 0 &&
          pointHitsAnyCameraObstacle(
            pivotX + backX * tightDist,
            pivotY + backY * tightDist,
            pivotZ + backZ * tightDist,
            pivotX,
            pivotY,
            pivotZ,
            obstacles,
            CAMERA_SHELL_GUARD_PAD,
          )
        ) {
          tightDist = lo;
        }
        actualDistance = tightDist;
        break;
      }
    }
  }

  // Keep a comfortable minimum orbit distance unless a solid obstacle/cliff is directly behind the hero
  if (!hitObstacleOrTerrain) {
    actualDistance = Math.max(MIN_3RD_PULL_DISTANCE, actualDistance);
  }

  // Smooth outward camera distance recovery after pull-in (instant pull-in when obstructed)
  if (
    options?.prevActualDistance !== undefined &&
    Number.isFinite(options.prevActualDistance) &&
    options.dtSec !== undefined &&
    Number.isFinite(options.dtSec) &&
    options.dtSec > 0 &&
    actualDistance > options.prevActualDistance
  ) {
    const recoverAlpha = 1 - Math.exp(-CAM_DIST_RECOVER_RATE * options.dtSec);
    actualDistance = lerp(options.prevActualDistance, actualDistance, recoverAlpha);
  }

  // Pivot inside a walk-through render prop (tower, pillar, ...): pulling in can never clear it,
  // so push the camera out along the back ray past the prop's far face. If that exit point is
  // blocked (cliff, another prop, or no exit within range), lift the camera above the prop roof.
  let liftAboveY = -Infinity;
  if (obstacles && obstacles.length > 0) {
    const exitDist = resolveContainingObstacleExit(
      pivotX,
      pivotY,
      pivotZ,
      backX,
      backY,
      backZ,
      obstacles,
      MAX_3RD_BOSS_DISTANCE,
    );
    if (exitDist > actualDistance) {
      const exitBlocked =
        !Number.isFinite(exitDist) ||
        isCameraSampleObstructed(
          pivotX + backX * exitDist,
          pivotY + backY * exitDist,
          pivotZ + backZ * exitDist,
          pivotX,
          pivotY,
          pivotZ,
          right.x,
          right.z,
          terrain,
          obstacles,
        );
      if (exitBlocked) {
        for (let i = 0; i < obstacles.length; i++) {
          const o = obstacles[i]!;
          if (pointHitsObstacle(pivotX, pivotY, pivotZ, o, 0)) {
            liftAboveY = Math.max(liftAboveY, o.y + o.height + OBSTACLE_PAD);
          }
        }
      } else {
        actualDistance = exitDist;
      }
    }
  }

  let camX = pivotX + backX * actualDistance + shakeOffset.x;
  let camY = pivotY + backY * actualDistance + shakeOffset.y;
  let camZ = pivotZ + backZ * actualDistance + shakeOffset.z;

  // Hard obstacle guard after shake: never push camera back into an obstacle shell
  if (
    obstacles &&
    obstacles.length > 0 &&
    (pointHitsAnyCameraObstacle(camX, camY, camZ, pivotX, pivotY, pivotZ, obstacles, 0.25) ||
      obstacles.some(
        (o) => pointHitsObstacle(pivotX, pivotY, pivotZ, o, 0) && pointHitsObstacle(camX, camY, camZ, o, 0),
      ))
  ) {
    camX = pivotX + backX * actualDistance;
    camY = pivotY + backY * actualDistance;
    camZ = pivotZ + backZ * actualDistance;
  }
  if (camY < liftAboveY) {
    camY = liftAboveY;
  }

  // Hard floor guarantee across center + near-plane shoulders: camera NEVER clips underground
  if (terrain !== null) {
    const centerH = terrain.sample(camX, camZ).height + MIN_TERRAIN_CLEARANCE;
    const leftH =
      terrain.sample(camX - right.x * CAMERA_SHOULDER_HALF_WIDTH, camZ - right.z * CAMERA_SHOULDER_HALF_WIDTH)
        .height + SHOULDER_TERRAIN_CLEARANCE;
    const rightH =
      terrain.sample(camX + right.x * CAMERA_SHOULDER_HALF_WIDTH, camZ + right.z * CAMERA_SHOULDER_HALF_WIDTH)
        .height + SHOULDER_TERRAIN_CLEARANCE;
    const minY = Math.max(centerH, leftH, rightH);
    if (camY < minY) {
      camY = minY;
    }
  }

  // Final shell invariant: the camera eye may NEVER end inside a tower/pillar/wall volume (hollow
  // BackSide outline shells black out the viewport from inside). Whatever moved it there (terrain
  // floor raise, recovery smoothing, a pivot hugging a shell), resolve per containing volume:
  // pull toward the pivot when the pivot is outside that volume, otherwise lift above its roof.
  if (obstacles && obstacles.length > 0) {
    for (let iter = 0; iter < 4; iter++) {
      let moved = false;
      for (let i = 0; i < obstacles.length; i++) {
        const o = obstacles[i]!;
        if (!pointHitsObstacle(camX, camY, camZ, o, CAMERA_SHELL_GUARD_PAD)) continue;
        if (!pointHitsObstacle(pivotX, pivotY, pivotZ, o, 0)) {
          // Convex volume + outside pivot: points on [pivot, cam] inside `o` form one interval
          // ending at the camera, so a bisection finds the last clear point before it (at worst the
          // pivot itself, which is outside the shell core).
          let lo = 0;
          let hi = 1;
          for (let r = 0; r < 12; r++) {
            const mid = (lo + hi) * 0.5;
            if (
              pointHitsObstacle(
                pivotX + (camX - pivotX) * mid,
                pivotY + (camY - pivotY) * mid,
                pivotZ + (camZ - pivotZ) * mid,
                o,
                CAMERA_SHELL_GUARD_PAD,
              )
            ) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          camX = pivotX + (camX - pivotX) * lo;
          camY = pivotY + (camY - pivotY) * lo;
          camZ = pivotZ + (camZ - pivotZ) * lo;
          if (pointHitsObstacle(camX, camY, camZ, o, CAMERA_SHELL_GUARD_PAD)) {
            // Pivot itself grazes the shell (inside the guard band): nudge the eye the minimum
            // distance out of the padded volume so the near plane never cuts the outline hull.
            const pushed = pushOutOfObstacle(camX, camY, camZ, o, CAMERA_SHELL_GUARD_PAD + 1e-3);
            camX = pushed.x;
            camY = pushed.y;
            camZ = pushed.z;
          }
        } else {
          camY = o.y + o.height + CAMERA_SHELL_GUARD_PAD + 1e-3;
        }
        moved = true;
      }
      if (!moved) break;
    }
  }

  const lookTarget: Vec3 = {
    x: px + forward.x * 4.0,
    y: py + 1.95 * heightRatio + forward.y * 4.0,
    z: pz + forward.z * 4.0,
  };

  return {
    position: { x: camX, y: camY, z: camZ },
    lookTarget,
    forward,
    right,
    up,
    fovDeg,
    mode: 'third',
    actualDistance,
    shakeOffset,
    shakeRollRad,
    fogDensityMultiplier,
    visibilityRadiusHint,
    blindChallengeActive,
    bossPullbackOffset,
  };
}
