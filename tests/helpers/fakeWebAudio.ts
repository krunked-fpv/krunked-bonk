/**
 * Minimal deterministic Web Audio fake for headless Vitest.
 *
 * - Validates automation like browsers do (non-finite values throw TypeError,
 *   exponential ramps to 0 throw RangeError, double start / stop-before-start throw).
 * - Tracks every node and its outgoing connections so tests can assert zero leaks.
 * - `advance(sec)` moves `currentTime` forward and fires `onended` for sources whose
 *   scheduled end time has passed (looping sources only end once `stop()` is scheduled).
 */

type Listener = (() => void) | null;

export class FakeAudioParam {
  public value: number;
  public lastTarget: number | null = null;
  public automationCount = 0;

  constructor(initial = 0) {
    this.value = initial;
  }

  private check(v: number, t: number): void {
    if (!Number.isFinite(v) || !Number.isFinite(t)) {
      throw new TypeError(`Non-finite automation value ${v} @ ${t}`);
    }
    if (t < 0) throw new RangeError(`Negative automation time ${t}`);
  }

  setValueAtTime(v: number, t: number): this {
    this.check(v, t);
    this.value = v;
    this.automationCount++;
    return this;
  }

  linearRampToValueAtTime(v: number, t: number): this {
    this.check(v, t);
    this.value = v;
    this.automationCount++;
    return this;
  }

  exponentialRampToValueAtTime(v: number, t: number): this {
    this.check(v, t);
    if (v === 0) throw new RangeError('exponentialRampToValueAtTime target must be non-zero');
    this.value = v;
    this.automationCount++;
    return this;
  }

  setTargetAtTime(v: number, t: number, timeConstant: number): this {
    this.check(v, t);
    if (!Number.isFinite(timeConstant) || timeConstant <= 0) {
      throw new RangeError(`Invalid timeConstant ${timeConstant}`);
    }
    this.value = v;
    this.lastTarget = v;
    this.automationCount++;
    return this;
  }

  cancelScheduledValues(t: number): this {
    if (!Number.isFinite(t)) throw new TypeError('Non-finite cancel time');
    return this;
  }
}

export class FakeNode {
  public readonly ctx: FakeAudioContext;
  public readonly outputs = new Set<unknown>();

  constructor(ctx: FakeAudioContext) {
    this.ctx = ctx;
    ctx.allNodes.push(this);
  }

  connect<T>(dest: T): T {
    if (!dest) throw new TypeError('connect() requires a destination');
    this.outputs.add(dest);
    return dest;
  }

  disconnect(): void {
    this.outputs.clear();
  }
}

export class FakeGainNode extends FakeNode {
  public readonly gain = new FakeAudioParam(1);
}

export class FakeBiquadFilterNode extends FakeNode {
  public type = 'lowpass';
  public readonly frequency = new FakeAudioParam(350);
  public readonly Q = new FakeAudioParam(1);
  public readonly gain = new FakeAudioParam(0);
  public readonly detune = new FakeAudioParam(0);
}

export class FakeDelayNode extends FakeNode {
  public readonly delayTime = new FakeAudioParam(0);
}

export class FakeStereoPannerNode extends FakeNode {
  public readonly pan = new FakeAudioParam(0);
}

export class FakeWaveShaperNode extends FakeNode {
  public curve: Float32Array | null = null;
  public oversample = 'none';
}

export class FakeDynamicsCompressorNode extends FakeNode {
  public readonly threshold = new FakeAudioParam(-24);
  public readonly knee = new FakeAudioParam(30);
  public readonly ratio = new FakeAudioParam(12);
  public readonly attack = new FakeAudioParam(0.003);
  public readonly release = new FakeAudioParam(0.25);
  public readonly reduction = 0;
}

export class FakeScheduledSource extends FakeNode {
  public onended: Listener = null;
  public started = false;
  public ended = false;
  public startTime = 0;
  public endTime = Infinity;

  start(when = 0, _offset?: number, duration?: number): void {
    if (this.started) throw new Error('InvalidStateError: start() called twice');
    if (!Number.isFinite(when) || when < 0) throw new RangeError(`Invalid start time ${when}`);
    this.started = true;
    this.startTime = when;
    if (duration !== undefined) {
      if (!Number.isFinite(duration) || duration < 0) throw new RangeError(`Invalid duration ${duration}`);
      this.endTime = when + duration;
    }
    this.ctx.liveSources.add(this);
  }

  stop(when = 0): void {
    if (!this.started) throw new Error('InvalidStateError: stop() before start()');
    if (!Number.isFinite(when) || when < 0) throw new RangeError(`Invalid stop time ${when}`);
    this.endTime = Math.min(this.endTime, Math.max(when, this.startTime, this.ctx.currentTime));
  }
}

export class FakeOscillatorNode extends FakeScheduledSource {
  public type: string = 'sine';
  public readonly frequency = new FakeAudioParam(440);
  public readonly detune = new FakeAudioParam(0);

  setPeriodicWave(_wave: unknown): void {
    this.type = 'custom';
  }
}

export class FakeAudioBuffer {
  public readonly length: number;
  public readonly sampleRate: number;
  public readonly numberOfChannels: number;
  public readonly duration: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.numberOfChannels = channels;
    this.duration = length / sampleRate;
    this.channels = Array.from({ length: channels }, () => new Float32Array(length));
  }

  getChannelData(i: number): Float32Array {
    return this.channels[i]!;
  }
}

export class FakeAudioBufferSourceNode extends FakeScheduledSource {
  public buffer: FakeAudioBuffer | null = null;
  public loop = false;
  public readonly playbackRate = new FakeAudioParam(1);
  public readonly detune = new FakeAudioParam(0);

  override start(when = 0, offset?: number, duration?: number): void {
    super.start(when, offset, duration);
    if (!this.loop && duration === undefined && this.buffer) {
      this.endTime = Math.min(this.endTime, when + this.buffer.duration - (offset ?? 0));
    }
  }
}

export class FakeAudioContext {
  /** Every context constructed (for tests that install the fake globally). */
  public static readonly instances: FakeAudioContext[] = [];
  public static initialState: 'suspended' | 'running' = 'suspended';

  public currentTime = 0;
  public readonly sampleRate = 8000;
  public state: 'suspended' | 'running' | 'closed';
  public readonly allNodes: FakeNode[] = [];
  public readonly liveSources = new Set<FakeScheduledSource>();
  public readonly destination: FakeNode;

  constructor() {
    this.state = FakeAudioContext.initialState;
    this.destination = new FakeNode(this);
    FakeAudioContext.instances.push(this);
  }

  resume(): Promise<void> {
    if (this.state !== 'closed') this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    if (this.state !== 'closed') this.state = 'suspended';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  createGain(): FakeGainNode {
    return new FakeGainNode(this);
  }
  createBiquadFilter(): FakeBiquadFilterNode {
    return new FakeBiquadFilterNode(this);
  }
  createDelay(_max?: number): FakeDelayNode {
    return new FakeDelayNode(this);
  }
  createStereoPanner(): FakeStereoPannerNode {
    return new FakeStereoPannerNode(this);
  }
  createWaveShaper(): FakeWaveShaperNode {
    return new FakeWaveShaperNode(this);
  }
  createDynamicsCompressor(): FakeDynamicsCompressorNode {
    return new FakeDynamicsCompressorNode(this);
  }
  createOscillator(): FakeOscillatorNode {
    return new FakeOscillatorNode(this);
  }
  createBufferSource(): FakeAudioBufferSourceNode {
    return new FakeAudioBufferSourceNode(this);
  }
  createBuffer(channels: number, length: number, sampleRate: number): FakeAudioBuffer {
    return new FakeAudioBuffer(channels, length, sampleRate);
  }
  createPeriodicWave(real: ArrayLike<number>, imag: ArrayLike<number>): object {
    if (real.length !== imag.length) throw new Error('IndexSizeError: real/imag length mismatch');
    return {};
  }
  decodeAudioData(_data: ArrayBuffer): Promise<FakeAudioBuffer> {
    return Promise.resolve(new FakeAudioBuffer(1, 800, this.sampleRate));
  }

  /** Move time forward and fire `onended` for every source that finished. */
  advance(sec: number): void {
    this.currentTime += sec;
    // onended handlers may schedule new sources; iterate a snapshot
    for (const src of Array.from(this.liveSources)) {
      if (src.endTime <= this.currentTime) {
        this.liveSources.delete(src);
        src.ended = true;
        src.onended?.();
      }
    }
  }

  /** Nodes that still have at least one outgoing connection. */
  connectedNodeCount(exclude: ReadonlySet<FakeNode> = new Set()): number {
    let n = 0;
    for (const node of this.allNodes) {
      if (!exclude.has(node) && node.outputs.size > 0) n++;
    }
    return n;
  }
}

/** Cast helper: the fake is structurally sufficient for the audio module. */
export function asAudioContext(ctx: FakeAudioContext): AudioContext {
  return ctx as unknown as AudioContext;
}

/** Install the fake as `globalThis.AudioContext`; returns an uninstall function. */
export function installFakeAudioContext(initialState: 'suspended' | 'running' = 'suspended'): () => void {
  const g = globalThis as unknown as { AudioContext?: unknown };
  const previous = g.AudioContext;
  FakeAudioContext.initialState = initialState;
  FakeAudioContext.instances.length = 0;
  g.AudioContext = FakeAudioContext;
  return () => {
    if (previous === undefined) delete g.AudioContext;
    else g.AudioContext = previous;
  };
}
