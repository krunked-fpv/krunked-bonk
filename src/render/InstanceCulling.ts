/**
 * KRUNKEDBONK — Zero-allocation per-frame instance compaction for static world dressing.
 *
 * Static props (trees, towers, ruins, rocks) and ground dressing (grass, flowers, pebbles) are
 * authored once per map as huge instance lists. Drawing every instance in BOTH the main pass and
 * the real-time sun shadow pass would blow the GPU budget, so each frame we compact:
 *
 *  - CulledInstanceBatch: instances are re-packed as [in-shadow & in-view | in-shadow only | in-view only].
 *    The shadow pass draws the first two groups (exact shadow-frustum subset via `onBeforeShadow`), the
 *    main pass draws the union (via `onBeforeRender`). Off-screen props behind the camera cost nothing.
 *  - CellInstanceField: dense camera-local ground dressing bucketed into world cells; only cells inside
 *    the view radius & camera frustum are block-copied, with a distance density falloff.
 *
 * All buffers are pre-allocated at build time; `update()` performs ZERO allocations.
 */

import * as THREE from 'three';

const _sphere = new THREE.Sphere();
const _tmpMat = new THREE.Matrix4();
const _tmpCenter = new THREE.Vector3();
const _tmpScale = new THREE.Vector3();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();

export interface ShadowRegion {
  x: number;
  z: number;
  radius: number;
}

export class CulledInstanceBatch {
  public readonly mesh: THREE.InstancedMesh;
  public readonly outline: THREE.InstancedMesh | null;
  private readonly src: Float32Array;
  private readonly spheres: Float32Array;
  private readonly flags: Uint8Array;
  private readonly total: number;
  private shadowCount: number;
  private viewCount: number;

  constructor(
    mesh: THREE.InstancedMesh,
    outline: THREE.InstancedMesh | null,
    transforms: readonly THREE.Matrix4[],
    geometry: THREE.BufferGeometry,
  ) {
    this.mesh = mesh;
    this.outline = outline;
    this.total = transforms.length;
    this.src = new Float32Array(this.total * 16);
    this.spheres = new Float32Array(this.total * 4);
    this.flags = new Uint8Array(this.total);

    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const bs = geometry.boundingSphere!;
    for (let i = 0; i < this.total; i++) {
      const m = transforms[i]!;
      m.toArray(this.src, i * 16);
      m.decompose(_tmpPos, _tmpQuat, _tmpScale);
      _tmpCenter.copy(bs.center).applyMatrix4(m);
      const maxS = Math.max(Math.abs(_tmpScale.x), Math.abs(_tmpScale.y), Math.abs(_tmpScale.z));
      this.spheres[i * 4] = _tmpCenter.x;
      this.spheres[i * 4 + 1] = _tmpCenter.y;
      this.spheres[i * 4 + 2] = _tmpCenter.z;
      this.spheres[i * 4 + 3] = bs.radius * maxS;
    }

    // Outline hull shares the exact same instance buffer (one upload per frame)
    if (outline) outline.instanceMatrix = mesh.instanceMatrix;
    (mesh.instanceMatrix.array as Float32Array).set(this.src);
    mesh.instanceMatrix.needsUpdate = true;
    this.shadowCount = this.total;
    this.viewCount = this.total;
    mesh.count = this.total;
    if (outline) outline.count = this.total;

    mesh.onBeforeShadow = () => {
      mesh.count = this.shadowCount;
    };
    mesh.onBeforeRender = () => {
      mesh.count = this.viewCount;
    };
  }

  public update(frustum: THREE.Frustum, camX: number, camZ: number, maxViewDist: number, shadow: ShadowRegion): void {
    const sp = this.spheres;
    const flags = this.flags;
    const maxSq = maxViewDist * maxViewDist;
    for (let i = 0; i < this.total; i++) {
      const o = i * 4;
      const x = sp[o]!;
      const z = sp[o + 2]!;
      const r = sp[o + 3]!;
      let f = 0;
      const dx = x - camX;
      const dz = z - camZ;
      if (dx * dx + dz * dz < maxSq) {
        _sphere.center.set(x, sp[o + 1]!, z);
        _sphere.radius = r;
        if (frustum.intersectsSphere(_sphere)) f |= 1;
      }
      const sx = x - shadow.x;
      const sz = z - shadow.z;
      const sr = shadow.radius + r;
      if (sx * sx + sz * sz < sr * sr) f |= 2;
      flags[i] = f;
    }

    const dst = this.mesh.instanceMatrix.array as Float32Array;
    const src = this.src;
    let n = 0;
    for (let i = 0; i < this.total; i++) {
      if (flags[i] === 3) { dst.set(src.subarray(i * 16, i * 16 + 16), n * 16); n++; }
    }
    for (let i = 0; i < this.total; i++) {
      if (flags[i] === 2) { dst.set(src.subarray(i * 16, i * 16 + 16), n * 16); n++; }
    }
    this.shadowCount = n;
    for (let i = 0; i < this.total; i++) {
      if (flags[i] === 1) { dst.set(src.subarray(i * 16, i * 16 + 16), n * 16); n++; }
    }
    this.viewCount = n;
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.castShadow = this.shadowCount > 0;
    if (this.outline) {
      this.outline.count = n;
      this.outline.visible = n > 0;
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** One authored ground-dressing instance (pre-pack). */
export interface FieldInstance {
  x: number;
  y: number;
  z: number;
  rotY: number;
  sx: number;
  sy: number;
  sz: number;
  r: number;
  g: number;
  b: number;
}

export interface CellFieldOptions {
  cellSize: number;
  viewRadius: number;
  /** Distance at which density starts to fall off. */
  nearRadius: number;
  /** Fraction of each cell still drawn at viewRadius. */
  farFraction: number;
  /** Max instances drawn in one frame (GPU instance capacity). */
  maxVisible: number;
}

export class CellInstanceField {
  public readonly mesh: THREE.InstancedMesh;
  private readonly src: Float32Array;
  private readonly srcColor: Float32Array;
  private readonly cellStart: Int32Array;
  private readonly cellCount: Int32Array;
  private readonly cellY: Float32Array;
  private readonly cellsX: number;
  private readonly cellsZ: number;
  private readonly originX: number;
  private readonly originZ: number;
  private readonly opts: CellFieldOptions;
  private densityScale = 1;
  private lastCamX = Infinity;
  private lastCamZ = Infinity;
  private lastFx = 0;
  private lastFz = 0;
  private lastFy = 0;
  private dirty = true;

  constructor(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    instances: readonly FieldInstance[],
    bounds: { minX: number; minZ: number; maxX: number; maxZ: number },
    opts: CellFieldOptions,
  ) {
    this.opts = opts;
    this.originX = bounds.minX;
    this.originZ = bounds.minZ;
    this.cellsX = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) / opts.cellSize));
    this.cellsZ = Math.max(1, Math.ceil((bounds.maxZ - bounds.minZ) / opts.cellSize));
    const cellTotal = this.cellsX * this.cellsZ;
    this.cellStart = new Int32Array(cellTotal);
    this.cellCount = new Int32Array(cellTotal);
    this.cellY = new Float32Array(cellTotal);

    // Counting sort by cell (instances within a cell keep their authored random order)
    const cellOf = new Int32Array(instances.length);
    for (let i = 0; i < instances.length; i++) {
      const it = instances[i]!;
      const cx = Math.min(this.cellsX - 1, Math.max(0, Math.floor((it.x - this.originX) / opts.cellSize)));
      const cz = Math.min(this.cellsZ - 1, Math.max(0, Math.floor((it.z - this.originZ) / opts.cellSize)));
      const c = cz * this.cellsX + cx;
      cellOf[i] = c;
      this.cellCount[c]!++;
      this.cellY[c]! += it.y;
    }
    let acc = 0;
    for (let c = 0; c < cellTotal; c++) {
      this.cellStart[c] = acc;
      if (this.cellCount[c]! > 0) this.cellY[c] = this.cellY[c]! / this.cellCount[c]!;
      acc += this.cellCount[c]!;
    }
    const fill = new Int32Array(cellTotal);
    this.src = new Float32Array(instances.length * 16);
    this.srcColor = new Float32Array(instances.length * 3);
    for (let i = 0; i < instances.length; i++) {
      const it = instances[i]!;
      const c = cellOf[i]!;
      const slot = this.cellStart[c]! + fill[c]!;
      fill[c]!++;
      _tmpPos.set(it.x, it.y, it.z);
      _tmpQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, it.rotY);
      _tmpScale.set(it.sx, it.sy, it.sz);
      _tmpMat.compose(_tmpPos, _tmpQuat, _tmpScale);
      _tmpMat.toArray(this.src, slot * 16);
      this.srcColor[slot * 3] = it.r;
      this.srcColor[slot * 3 + 1] = it.g;
      this.srcColor[slot * 3 + 2] = it.b;
    }

    const cap = Math.max(1, Math.min(opts.maxVisible, instances.length));
    this.mesh = new THREE.InstancedMesh(geometry, material, cap);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
  }

  /** Quality scale [0..1] = fraction of each cell drawn (no rebuild needed). */
  public setDensityScale(scale: number): void {
    const s = Math.max(0, Math.min(1, scale));
    if (s !== this.densityScale) {
      this.densityScale = s;
      this.dirty = true;
    }
  }

  public update(frustum: THREE.Frustum, camX: number, camZ: number, fx: number, fy: number, fz: number): void {
    const moved = Math.abs(camX - this.lastCamX) + Math.abs(camZ - this.lastCamZ);
    const turned = fx * this.lastFx + fy * this.lastFy + fz * this.lastFz;
    if (!this.dirty && moved < 0.6 && turned > 0.9994) return;
    this.dirty = false;
    this.lastCamX = camX;
    this.lastCamZ = camZ;
    this.lastFx = fx;
    this.lastFy = fy;
    this.lastFz = fz;

    const { cellSize, viewRadius, nearRadius, farFraction } = this.opts;
    const capacity = this.mesh.instanceMatrix.count;
    const dst = this.mesh.instanceMatrix.array as Float32Array;
    const dstCol = this.mesh.instanceColor!.array as Float32Array;
    const halfDiag = cellSize * 0.7072;
    const ix0 = Math.max(0, Math.floor((camX - viewRadius - this.originX) / cellSize));
    const ix1 = Math.min(this.cellsX - 1, Math.floor((camX + viewRadius - this.originX) / cellSize));
    const iz0 = Math.max(0, Math.floor((camZ - viewRadius - this.originZ) / cellSize));
    const iz1 = Math.min(this.cellsZ - 1, Math.floor((camZ + viewRadius - this.originZ) / cellSize));
    const ds = this.densityScale;
    let n = 0;

    for (let iz = iz0; iz <= iz1 && n < capacity; iz++) {
      for (let ix = ix0; ix <= ix1 && n < capacity; ix++) {
        const c = iz * this.cellsX + ix;
        const count = this.cellCount[c]!;
        if (count === 0) continue;
        const cx = this.originX + (ix + 0.5) * cellSize;
        const cz = this.originZ + (iz + 0.5) * cellSize;
        const dist = Math.max(0, Math.hypot(cx - camX, cz - camZ) - halfDiag);
        if (dist > viewRadius) continue;
        _sphere.center.set(cx, this.cellY[c]! + 0.6, cz);
        _sphere.radius = halfDiag + 1.8;
        if (!frustum.intersectsSphere(_sphere)) continue;
        const t = dist <= nearRadius ? 0 : (dist - nearRadius) / Math.max(0.001, viewRadius - nearRadius);
        const frac = (1 - t) + t * farFraction;
        let k = Math.min(count, Math.ceil(count * frac * ds));
        if (n + k > capacity) k = capacity - n;
        if (k <= 0) continue;
        const s0 = this.cellStart[c]!;
        dst.set(this.src.subarray(s0 * 16, (s0 + k) * 16), n * 16);
        dstCol.set(this.srcColor.subarray(s0 * 3, (s0 + k) * 3), n * 3);
        n += k;
      }
    }
    this.mesh.count = n;
    this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}
