import {
  DEFAULT_RENDER_SETTINGS,
  GAMEPAD_DEADZONE_DEFAULT,
  type GamepadCalibration,
  type GamepadProfile,
  type GamePhase,
  type UiNavAction,
} from '../contracts';
import { DRAFT_INPUT_GRACE_MS } from './KeyboardMouseDriver';

export interface GamepadNeutralOffset {
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

export interface GamepadInfo {
  connected: boolean;
  index: number | null;
  id: string;
  profile: GamepadProfile;
  neutralOffset: GamepadNeutralOffset;
}

export interface GamepadPollResult {
  moveX: number;
  moveZ: number;
  lookDeltaYaw: number;
  lookDeltaPitch: number;
  jump: boolean;
  jumpPressed: boolean;
  crouchSlide: boolean;
  fireHeld: boolean;
  interactPressed: boolean;
  cameraTogglePressed: boolean;
  pausePressed: boolean;
  mapTogglePressed: boolean;
  rerollPressed: boolean;
  banishPressed: boolean;
  skipPressed: boolean;
  activeSkillPressed: boolean;
  uiActions: UiNavAction[];
  hasActivity: boolean;
}

const DRAFT_PHASES: ReadonlySet<GamePhase> = new Set([
  'level_up',
  'chest_open',
  'merchant',
  'microwave',
]);

// Standard Gamepad API button indices
const BTN_SOUTH = 0; // Xbox A / PS Cross / Switch B
const BTN_EAST = 1; // Xbox B / PS Circle / Switch A
const BTN_WEST = 2; // Xbox X / PS Square / Switch Y
const BTN_NORTH = 3; // Xbox Y / PS Triangle / Switch X
const BTN_LB = 4;
const BTN_RB = 5;
const BTN_LT = 6;
const BTN_RT = 7;
const BTN_BACK = 8; // Back / View / Select / Share
const BTN_START = 9; // Start / Menu / Options
const BTN_L3 = 10;
const BTN_R3 = 11;
const BTN_DPAD_UP = 12;
const BTN_DPAD_DOWN = 13;
const BTN_DPAD_LEFT = 14;
const BTN_DPAD_RIGHT = 15;

const TRIGGER_THRESHOLD = 0.25;
const MAX_NEUTRAL_CLAMP = 0.25;
const AUTO_CALIBRATION_SAMPLES = 8;
const STEADY_SAMPLE_EPS = 0.03;
const RIGHT_STICK_YAW_RAD_PER_SEC = 3.1;
const RIGHT_STICK_PITCH_RAD_PER_SEC = 2.25;
const STICK_NAV_THRESHOLD = 0.55;
const NAV_INITIAL_DELAY_SEC = 0.38;
const NAV_REPEAT_INTERVAL_SEC = 0.11;

interface HapticActuatorLike {
  playEffect?: (
    type: string,
    params: {
      startDelay?: number;
      duration: number;
      weakMagnitude?: number;
      strongMagnitude?: number;
    },
  ) => Promise<string> | void;
  pulse?: (value: number, duration: number) => Promise<boolean> | void;
}

type ExtendedGamepad = Gamepad & {
  vibrationActuator?: HapticActuatorLike | null;
  hapticActuators?: readonly HapticActuatorLike[];
};

export function detectGamepadProfile(id: string, userAgent?: string): GamepadProfile {
  const lower = id.toLowerCase();
  if (lower.includes('tesla')) return 'tesla';
  if (
    lower.includes('steam deck') ||
    lower.includes('steamdeck') ||
    lower.includes('valve') ||
    lower.includes('28de') ||
    lower.includes('neptune')
  ) {
    return 'steam_deck';
  }
  if (
    lower.includes('xbox') ||
    lower.includes('x-box') ||
    lower.includes('xinput') ||
    lower.includes('microsoft') ||
    lower.includes('045e')
  ) {
    return 'xbox';
  }
  if (
    lower.includes('nintendo') ||
    lower.includes('switch') ||
    lower.includes('pro controller') ||
    lower.includes('joy-con') ||
    lower.includes('057e')
  ) {
    return 'switch';
  }
  if (
    lower.includes('dualsense') ||
    lower.includes('dualshock') ||
    lower.includes('playstation') ||
    lower.includes('sony') ||
    lower.includes('054c') ||
    lower.includes('ps4') ||
    lower.includes('ps5') ||
    lower.includes('wireless controller')
  ) {
    return 'playstation';
  }
  const ua = (userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')).toLowerCase();
  if (ua.includes('tesla')) {
    return 'tesla';
  }
  return 'generic';
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function readButtonValue(gp: Gamepad, index: number): number {
  const btn = gp.buttons[index];
  if (!btn) return 0;
  if (typeof btn.value === 'number' && Number.isFinite(btn.value)) {
    return btn.value;
  }
  return btn.pressed ? 1 : 0;
}

function isButtonDown(gp: Gamepad, index: number, threshold = 0.5): boolean {
  const btn = gp.buttons[index];
  if (!btn) return false;
  if (btn.pressed) return true;
  return typeof btn.value === 'number' && btn.value >= threshold;
}

function applyRadialDeadzone(x: number, y: number, deadzone: number): [number, number, number] {
  const dz = clamp(deadzone, 0.02, 0.65);
  const mag = Math.hypot(x, y);
  if (mag <= dz) return [0, 0, 0];
  const scaled = Math.min(1, (mag - dz) / Math.max(0.01, 1 - dz));
  const inv = scaled / mag;
  return [x * inv, y * inv, scaled];
}

function applyExponentialOrbitCurve(x: number, y: number, deadzone: number): [number, number] {
  const [dx, dy, mag] = applyRadialDeadzone(x, y, deadzone);
  if (mag <= 0) return [0, 0];
  // Smooth blend of linear micro-aim (20%) + exponential precision curve (80%, power 2.2)
  const curved = 0.2 * mag + 0.8 * Math.pow(mag, 2.2);
  const scale = curved / mag;
  return [dx * scale, dy * scale];
}

type NavDir = 'up' | 'down' | 'left' | 'right';

export class GamepadDriver {
  private calibration: GamepadCalibration = {
    ...DEFAULT_RENDER_SETTINGS.gamepad,
    deadzone: GAMEPAD_DEADZONE_DEFAULT,
  };

  private attached = false;
  private activeIndex: number | null = null;
  private activeId = '';
  private detectedProfile: GamepadProfile = 'xbox';

  private neutralOffset: GamepadNeutralOffset = { lx: 0, ly: 0, rx: 0, ry: 0 };
  private restingAnchor: GamepadNeutralOffset = { lx: 0, ly: 0, rx: 0, ry: 0 };
  private lastRawAxes: GamepadNeutralOffset | null = null;
  private autoCalibSamples: GamepadNeutralOffset[] = [];
  private autoCalibrated = false;
  private userSwapConfirmCancel = false;

  private prevButtons: boolean[] = [];
  private latchedJumpPressed = false;
  private latchedInteractPressed = false;
  private latchedPausePressed = false;
  private latchedRerollPressed = false;
  private latchedBanishPressed = false;
  private latchedSkipPressed = false;

  private navHoldDir: NavDir | null = null;
  private navHoldTimer = 0;
  private navRepeatTimer = 0;

  private currentPhase: GamePhase = 'boot';
  /** Timestamp when the current draft modal opened (-Infinity when no draft is open) */
  private draftOpenedAtMs = -Infinity;
  /** Button indices held when the draft opened (or pressed during grace); quarantined until released */
  private readonly draftCarriedButtons = new Set<number>();
  /** True when the left stick was deflected past nav threshold on draft open; quarantined until recentered */
  private draftCarriedStickNav = false;

  private onActivityCallback: (() => void) | null = null;
  private readonly nowMs: () => number;

  constructor(nowMs: () => number = () => performance.now()) {
    this.nowMs = nowMs;
  }

  public setOnActivity(cb: (() => void) | null): void {
    this.onActivityCallback = cb;
  }

  public attach(): void {
    if (this.attached) return;
    this.attached = true;
    if (typeof window !== 'undefined') {
      window.addEventListener('gamepadconnected', this.handleGamepadConnected);
      window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    }
    this.refreshConnectedPad();
  }

  public detach(): void {
    if (!this.attached) return;
    this.attached = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepadconnected', this.handleGamepadConnected);
      window.removeEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    }
    this.prevButtons = [];
    this.navHoldDir = null;
    this.draftCarriedButtons.clear();
    this.draftCarriedStickNav = false;
    this.consumeSimEdges();
  }

  /**
   * Modal open hook: call immediately on any game phase transition (and with `forceRearm = true`
   * when a back-to-back Level-Up replaces the previous draft modal). Starts the 350ms
   * DRAFT_INPUT_GRACE_MS window, quarantines any held buttons and deflected left stick until
   * physically released/recentered, and clears latched draft edges.
   */
  public notifyPhase(phase: GamePhase, forceRearm = false): boolean {
    const prevPhase = this.currentPhase;
    this.currentPhase = phase;

    if (DRAFT_PHASES.has(phase) && (forceRearm || !DRAFT_PHASES.has(prevPhase))) {
      this.armDraftGrace();
      return true;
    }
    if (!DRAFT_PHASES.has(phase)) {
      this.draftOpenedAtMs = -Infinity;
      this.draftCarriedButtons.clear();
      this.draftCarriedStickNav = false;
    }
    return false;
  }

  private armDraftGrace(): void {
    this.draftOpenedAtMs = this.nowMs();
    this.draftCarriedButtons.clear();
    this.draftCarriedStickNav = false;

    for (let i = 0; i < this.prevButtons.length; i++) {
      if (this.prevButtons[i]) {
        this.draftCarriedButtons.add(i);
      }
    }

    const gp = this.getActiveGamepad();
    if (gp) {
      const btnCount = Math.max(16, gp.buttons.length);
      for (let i = 0; i < btnCount; i++) {
        const threshold = i === BTN_LT || i === BTN_RT ? TRIGGER_THRESHOLD : 0.5;
        if (isButtonDown(gp, i, threshold)) {
          this.draftCarriedButtons.add(i);
        }
      }
      const axisLx = gp.axes[0] ?? 0;
      const axisLy = gp.axes[1] ?? 0;
      const [lx, ly] = applyRadialDeadzone(
        axisLx - this.neutralOffset.lx,
        axisLy - this.neutralOffset.ly,
        this.calibration.deadzone,
      );
      if (Math.abs(lx) > STICK_NAV_THRESHOLD || Math.abs(ly) > STICK_NAV_THRESHOLD) {
        this.draftCarriedStickNav = true;
      }
    }

    this.navHoldDir = null;
    this.navHoldTimer = 0;
    this.navRepeatTimer = 0;
    this.consumeSimEdges();
  }

  public consumeSimEdges(): void {
    this.latchedJumpPressed = false;
    this.latchedInteractPressed = false;
    this.latchedPausePressed = false;
    this.latchedRerollPressed = false;
    this.latchedBanishPressed = false;
    this.latchedSkipPressed = false;
  }

  public captureRestingAnchor(): void {
    const gp = this.getActiveGamepad();
    if (!gp) return;
    this.restingAnchor = {
      lx: gp.axes[0] ?? 0,
      ly: gp.axes[1] ?? 0,
      rx: gp.axes[2] ?? 0,
      ry: gp.axes[3] ?? 0,
    };
  }

  private isSwapConfirmCancelEnabled(): boolean {
    return this.calibration.swapConfirmCancel || this.getProfile() === 'switch';
  }

  public setCalibration(calibration: GamepadCalibration): void {
    this.userSwapConfirmCancel = Boolean(calibration.swapConfirmCancel);
    const activeProfile = this.isConnected() ? this.detectedProfile : calibration.profile;
    this.calibration = {
      ...calibration,
      profile: activeProfile,
      deadzone: clamp(
        Number.isFinite(calibration.deadzone) ? calibration.deadzone : GAMEPAD_DEADZONE_DEFAULT,
        0.02,
        0.65,
      ),
      sensitivityX: clamp(Number.isFinite(calibration.sensitivityX) ? calibration.sensitivityX : 1.0, 0.1, 5.0),
      sensitivityY: clamp(Number.isFinite(calibration.sensitivityY) ? calibration.sensitivityY : 1.0, 0.1, 5.0),
      swapConfirmCancel: activeProfile === 'switch' ? true : this.userSwapConfirmCancel,
    };
  }

  public getCalibration(): GamepadCalibration {
    return {
      ...this.calibration,
      profile: this.getProfile(),
      swapConfirmCancel: this.isSwapConfirmCancelEnabled(),
    };
  }

  public isConnected(): boolean {
    return this.getActiveGamepad() !== null;
  }

  public getProfile(): GamepadProfile {
    return this.isConnected() ? this.detectedProfile : this.calibration.profile;
  }

  public getInfo(): GamepadInfo {
    const gp = this.getActiveGamepad();
    return {
      connected: gp !== null,
      index: gp ? gp.index : null,
      id: gp ? gp.id : '',
      profile: this.getProfile(),
      neutralOffset: { ...this.neutralOffset },
    };
  }

  /**
   * Captures current resting stick axis positions to eliminate baseline stick drift.
   * Clamps offsets to [-0.25, 0.25] so holding a stick full-tilt cannot corrupt calibration.
   */
  public calibrateNeutral(): boolean {
    const gp = this.getActiveGamepad();
    if (!gp) return false;
    const raw: GamepadNeutralOffset = {
      lx: gp.axes[0] ?? 0,
      ly: gp.axes[1] ?? 0,
      rx: gp.axes[2] ?? 0,
      ry: gp.axes[3] ?? 0,
    };
    this.neutralOffset = {
      lx: clamp(raw.lx, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
      ly: clamp(raw.ly, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
      rx: clamp(raw.rx, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
      ry: clamp(raw.ry, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
    };
    this.restingAnchor = { ...raw };
    this.lastRawAxes = { ...raw };
    this.autoCalibrated = true;
    this.autoCalibSamples = [];
    return true;
  }

  public pulseHaptic(intensity: number, durationMs: number): void {
    if (!this.calibration.vibration) return;
    const gp = this.getActiveGamepad() as ExtendedGamepad | null;
    if (!gp) return;

    const strength = clamp(Number.isFinite(intensity) ? intensity : 0, 0, 1);
    const duration = clamp(Number.isFinite(durationMs) ? durationMs : 0, 10, 2000);
    if (strength <= 0.01) return;

    try {
      const actuator = gp.vibrationActuator;
      if (actuator && typeof actuator.playEffect === 'function') {
        const res = actuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration,
          weakMagnitude: clamp(strength * 0.7, 0, 1),
          strongMagnitude: strength,
        });
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
        return;
      }
      if (actuator && typeof actuator.pulse === 'function') {
        const res = actuator.pulse(strength, duration);
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
        return;
      }
      const legacy = gp.hapticActuators?.[0];
      if (legacy && typeof legacy.pulse === 'function') {
        const res = legacy.pulse(strength, duration);
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
    } catch {
      // Gracefully ignore unsupported haptic environments
    }
  }

  public poll(dtSec: number, phase: GamePhase, clearSimEdges = true): GamepadPollResult {
    this.notifyPhase(phase);

    const empty: GamepadPollResult = {
      moveX: 0,
      moveZ: 0,
      lookDeltaYaw: 0,
      lookDeltaPitch: 0,
      jump: false,
      jumpPressed: false,
      crouchSlide: false,
      fireHeld: false,
      interactPressed: false,
      cameraTogglePressed: false,
      pausePressed: false,
      mapTogglePressed: false,
      rerollPressed: false,
      banishPressed: false,
      skipPressed: false,
      activeSkillPressed: false,
      uiActions: [],
      hasActivity: false,
    };

    const gp = this.getActiveGamepad();
    if (!gp) {
      this.prevButtons = [];
      this.navHoldDir = null;
      this.draftCarriedButtons.clear();
      this.draftCarriedStickNav = false;
      this.consumeSimEdges();
      return empty;
    }

    this.sampleAutoNeutral(gp);

    const axisLx = gp.axes[0] ?? 0;
    const axisLy = gp.axes[1] ?? 0;
    const axisRx = gp.axes[2] ?? 0;
    const axisRy = gp.axes[3] ?? 0;

    const rawLx = axisLx - this.neutralOffset.lx;
    const rawLy = axisLy - this.neutralOffset.ly;
    const rawRx = axisRx - this.neutralOffset.rx;
    const rawRy = axisRy - this.neutralOffset.ry;

    const dz = this.calibration.deadzone;
    const [lx, ly, lMag] = applyRadialDeadzone(rawLx, rawLy, dz);
    const [rx, ry] = applyExponentialOrbitCurve(rawRx, rawRy, dz);

    const btnCount = Math.max(16, gp.buttons.length);
    const currButtons: boolean[] = new Array(btnCount);
    const pressedButtons: boolean[] = new Array(btnCount);
    let anyButtonPressed = false;

    for (let i = 0; i < btnCount; i++) {
      const threshold = i === BTN_LT || i === BTN_RT ? TRIGGER_THRESHOLD : 0.5;
      const down = isButtonDown(gp, i, threshold);
      currButtons[i] = down;
      const pressed = down && !(this.prevButtons[i] ?? false);
      pressedButtons[i] = pressed;
      if (pressed) anyButtonPressed = true;
    }
    this.prevButtons = currButtons;

    // Require either an actual button press OR post-calibration stick delta exceeding deadzone
    // from resting baseline so idle/drifting desk controllers never hijack keyboard/mouse mode.
    const claimDeadzone = Math.max(dz, GAMEPAD_DEADZONE_DEFAULT);
    if (this.autoCalibrated) {
      // If a stick returns inside the calibrated deadzone, re-center its resting anchor
      if (lMag === 0) {
        this.restingAnchor.lx = axisLx;
        this.restingAnchor.ly = axisLy;
      }
      if (rx === 0 && ry === 0) {
        this.restingAnchor.rx = axisRx;
        this.restingAnchor.ry = axisRy;
      }
    }
    const deltaL = Math.hypot(axisLx - this.restingAnchor.lx, axisLy - this.restingAnchor.ly);
    const deltaR = Math.hypot(axisRx - this.restingAnchor.rx, axisRy - this.restingAnchor.ry);
    const hasPostCalibStickClaim =
      this.autoCalibrated &&
      ((lMag > 0 && deltaL > claimDeadzone) || (Math.hypot(rx, ry) > 0 && deltaR > claimDeadzone));
    const hasActivity = anyButtonPressed || hasPostCalibStickClaim;
    if (hasActivity) {
      this.onActivityCallback?.();
    }

    const dt = clamp(dtSec, 0, 0.1);
    const uiActions: UiNavAction[] = [];

    if (phase === 'playing') {
      // Reset menu repeat timers & non-playing draft latches while playing
      this.navHoldDir = null;
      this.navHoldTimer = 0;
      this.navRepeatTimer = 0;
      this.latchedRerollPressed = false;
      this.latchedBanishPressed = false;
      this.latchedSkipPressed = false;

      // Forward is -Y on standard left stick
      const moveX = lx || 0;
      const moveZ = -ly || 0;

      // Right stick exponential 3D orbit
      const lookDeltaYaw = (-rx * RIGHT_STICK_YAW_RAD_PER_SEC * this.calibration.sensitivityX * dt) || 0;
      const lookDeltaPitch =
        ((this.calibration.invertY ? ry : -ry) * RIGHT_STICK_PITCH_RAD_PER_SEC * this.calibration.sensitivityY * dt) || 0;

      const ltHeld = readButtonValue(gp, BTN_LT) >= TRIGGER_THRESHOLD || currButtons[BTN_LT];
      const rtHeld = readButtonValue(gp, BTN_RT) >= TRIGGER_THRESHOLD || currButtons[BTN_RT];

      // Latch sim-consumed edges across high-refresh render frames until sim.step() executes
      if (pressedButtons[BTN_SOUTH] || pressedButtons[BTN_LB]) {
        this.latchedJumpPressed = true;
      }
      if (pressedButtons[BTN_WEST] || pressedButtons[BTN_RB]) {
        this.latchedInteractPressed = true;
      }
      if (pressedButtons[BTN_START]) {
        this.latchedPausePressed = true;
      }

      const result: GamepadPollResult = {
        moveX,
        moveZ,
        lookDeltaYaw,
        lookDeltaPitch,
        jump: currButtons[BTN_SOUTH] || currButtons[BTN_LB],
        jumpPressed: this.latchedJumpPressed,
        crouchSlide: currButtons[BTN_EAST] || ltHeld || currButtons[BTN_L3],
        fireHeld: rtHeld,
        interactPressed: this.latchedInteractPressed,
        cameraTogglePressed: pressedButtons[BTN_NORTH] || pressedButtons[BTN_R3],
        pausePressed: this.latchedPausePressed,
        mapTogglePressed: pressedButtons[BTN_BACK],
        rerollPressed: false,
        banishPressed: false,
        skipPressed: false,
        activeSkillPressed: false,
        uiActions,
        hasActivity,
      };

      if (clearSimEdges) {
        this.consumeSimEdges();
      }
      return result;
    }

    // Clear gameplay-only latches outside active gameplay
    this.latchedJumpPressed = false;
    this.latchedInteractPressed = false;
    this.latchedPausePressed = false;
    const isDraftPhase = DRAFT_PHASES.has(phase);
    if (!isDraftPhase) {
      this.latchedRerollPressed = false;
      this.latchedBanishPressed = false;
      this.latchedSkipPressed = false;
    }

    // Non-playing phases: repeat-gated D-pad & left-stick navigation
    // Only navigate via left stick when calibrated and deflected past resting baseline
    const stickNavAllowed = this.autoCalibrated && deltaL > claimDeadzone;

    if (isDraftPhase) {
      // Release carried buttons once physically released; release carried stick once recentered
      for (const btnIdx of Array.from(this.draftCarriedButtons)) {
        if (!currButtons[btnIdx]) {
          this.draftCarriedButtons.delete(btnIdx);
        }
      }
      if (
        this.draftCarriedStickNav &&
        Math.abs(lx) <= STICK_NAV_THRESHOLD &&
        Math.abs(ly) <= STICK_NAV_THRESHOLD
      ) {
        this.draftCarriedStickNav = false;
      }

      // Draft modal-open 350ms grace: ignore all confirm/nav/draft inputs and quarantine any
      // button or stick deflection held during the grace window until released/recentered.
      if (this.nowMs() - this.draftOpenedAtMs < DRAFT_INPUT_GRACE_MS) {
        for (let i = 0; i < currButtons.length; i++) {
          if (currButtons[i]) {
            this.draftCarriedButtons.add(i);
          }
        }
        if (stickNavAllowed && (Math.abs(lx) > STICK_NAV_THRESHOLD || Math.abs(ly) > STICK_NAV_THRESHOLD)) {
          this.draftCarriedStickNav = true;
        }
        this.navHoldDir = null;
        this.navHoldTimer = 0;
        this.navRepeatTimer = 0;
        this.latchedRerollPressed = false;
        this.latchedBanishPressed = false;
        this.latchedSkipPressed = false;
        return {
          ...empty,
          hasActivity,
        };
      }
    }

    const canUseButton = (idx: number): boolean => !isDraftPhase || !this.draftCarriedButtons.has(idx);
    const canUseStickNav = stickNavAllowed && (!isDraftPhase || !this.draftCarriedStickNav);

    let dir: NavDir | null = null;
    if ((currButtons[BTN_DPAD_UP] && canUseButton(BTN_DPAD_UP)) || (canUseStickNav && ly < -STICK_NAV_THRESHOLD)) {
      dir = 'up';
    } else if (
      (currButtons[BTN_DPAD_DOWN] && canUseButton(BTN_DPAD_DOWN)) ||
      (canUseStickNav && ly > STICK_NAV_THRESHOLD)
    ) {
      dir = 'down';
    } else if (
      (currButtons[BTN_DPAD_LEFT] && canUseButton(BTN_DPAD_LEFT)) ||
      (canUseStickNav && lx < -STICK_NAV_THRESHOLD)
    ) {
      dir = 'left';
    } else if (
      (currButtons[BTN_DPAD_RIGHT] && canUseButton(BTN_DPAD_RIGHT)) ||
      (canUseStickNav && lx > STICK_NAV_THRESHOLD)
    ) {
      dir = 'right';
    }

    if (dir !== null) {
      if (dir !== this.navHoldDir) {
        this.navHoldDir = dir;
        this.navHoldTimer = 0;
        this.navRepeatTimer = 0;
        uiActions.push(dir);
      } else if (!isDraftPhase) {
        // Outside draft modals, held D-pad/stick repeats smoothly for grids & sliders;
        // inside draft modals, one physical flick/press = one step so focus cannot sweep cards.
        this.navHoldTimer += dt;
        if (this.navHoldTimer >= NAV_INITIAL_DELAY_SEC) {
          this.navRepeatTimer += dt;
          while (this.navRepeatTimer >= NAV_REPEAT_INTERVAL_SEC) {
            this.navRepeatTimer -= NAV_REPEAT_INTERVAL_SEC;
            uiActions.push(dir);
          }
        }
      }
    } else {
      this.navHoldDir = null;
      this.navHoldTimer = 0;
      this.navRepeatTimer = 0;
    }

    const swapConfirmCancel = this.isSwapConfirmCancelEnabled();
    const confirmIdx = swapConfirmCancel ? BTN_EAST : BTN_SOUTH;
    const cancelIdx = swapConfirmCancel ? BTN_SOUTH : BTN_EAST;

    if (pressedButtons[confirmIdx] && canUseButton(confirmIdx)) uiActions.push('confirm');
    if (pressedButtons[cancelIdx] && canUseButton(cancelIdx)) uiActions.push('cancel');
    if (pressedButtons[BTN_LB] && canUseButton(BTN_LB)) uiActions.push('tab_prev');
    if (pressedButtons[BTN_RB] && canUseButton(BTN_RB)) uiActions.push('tab_next');
    if (pressedButtons[BTN_START] && canUseButton(BTN_START)) uiActions.push('pause');

    if (pressedButtons[BTN_WEST] && canUseButton(BTN_WEST)) {
      uiActions.push('reroll');
      if (isDraftPhase) this.latchedRerollPressed = true;
    }
    if (pressedButtons[BTN_NORTH] && canUseButton(BTN_NORTH)) {
      uiActions.push('banish');
      if (isDraftPhase) this.latchedBanishPressed = true;
    }
    if (pressedButtons[BTN_BACK] && canUseButton(BTN_BACK)) {
      uiActions.push('skip');
      if (isDraftPhase) this.latchedSkipPressed = true;
    }

    const result: GamepadPollResult = {
      ...empty,
      rerollPressed: this.latchedRerollPressed,
      banishPressed: this.latchedBanishPressed,
      skipPressed: this.latchedSkipPressed,
      uiActions,
      hasActivity,
    };

    if (clearSimEdges) {
      this.consumeSimEdges();
    }
    return result;
  }

  private sampleAutoNeutral(gp: Gamepad): void {
    if (this.autoCalibrated) return;
    const lx = gp.axes[0] ?? 0;
    const ly = gp.axes[1] ?? 0;
    const rx = gp.axes[2] ?? 0;
    const ry = gp.axes[3] ?? 0;

    const sample: GamepadNeutralOffset = { lx, ly, rx, ry };
    const prev = this.lastRawAxes;
    const isSteady =
      prev === null ||
      (Math.abs(lx - prev.lx) <= STEADY_SAMPLE_EPS &&
        Math.abs(ly - prev.ly) <= STEADY_SAMPLE_EPS &&
        Math.abs(rx - prev.rx) <= STEADY_SAMPLE_EPS &&
        Math.abs(ry - prev.ry) <= STEADY_SAMPLE_EPS);
    this.lastRawAxes = sample;

    if (isSteady) {
      this.autoCalibSamples.push(sample);
      if (this.autoCalibSamples.length >= AUTO_CALIBRATION_SAMPLES) {
        let slx = 0;
        let sly = 0;
        let srx = 0;
        let sry = 0;
        for (const s of this.autoCalibSamples) {
          slx += s.lx;
          sly += s.ly;
          srx += s.rx;
          sry += s.ry;
        }
        const n = this.autoCalibSamples.length;
        const avgLx = slx / n;
        const avgLy = sly / n;
        const avgRx = srx / n;
        const avgRy = sry / n;
        this.neutralOffset = {
          lx: clamp(avgLx, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
          ly: clamp(avgLy, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
          rx: clamp(avgRx, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
          ry: clamp(avgRy, -MAX_NEUTRAL_CLAMP, MAX_NEUTRAL_CLAMP),
        };
        this.restingAnchor = { lx: avgLx, ly: avgLy, rx: avgRx, ry: avgRy };
        this.autoCalibrated = true;
      }
    } else {
      // Stick moved during calibration window: restart steady baseline capture
      this.autoCalibSamples = [sample];
    }
  }

  private getActiveGamepad(): Gamepad | null {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return null;
    }
    let pads: (Gamepad | null)[];
    try {
      pads = Array.from(navigator.getGamepads());
    } catch {
      return null;
    }

    if (this.activeIndex !== null) {
      const current = pads[this.activeIndex];
      if (current && current.connected) {
        if (current.id !== this.activeId) {
          this.selectPad(current);
        }
        return current;
      }
      this.activeIndex = null;
      this.activeId = '';
    }

    for (const pad of pads) {
      if (pad && pad.connected) {
        this.selectPad(pad);
        return pad;
      }
    }
    return null;
  }

  private selectPad(pad: Gamepad): void {
    this.activeIndex = pad.index;
    this.activeId = pad.id;
    this.detectedProfile = detectGamepadProfile(pad.id);
    this.calibration.profile = this.detectedProfile;
    this.calibration.swapConfirmCancel =
      this.detectedProfile === 'switch' ? true : this.userSwapConfirmCancel;
    this.neutralOffset = { lx: 0, ly: 0, rx: 0, ry: 0 };
    this.restingAnchor = {
      lx: pad.axes[0] ?? 0,
      ly: pad.axes[1] ?? 0,
      rx: pad.axes[2] ?? 0,
      ry: pad.axes[3] ?? 0,
    };
    this.lastRawAxes = null;
    this.autoCalibSamples = [];
    this.autoCalibrated = false;
    this.prevButtons = [];
    this.draftCarriedButtons.clear();
    this.draftCarriedStickNav = false;
    this.consumeSimEdges();
  }

  private refreshConnectedPad(): void {
    this.getActiveGamepad();
  }

  private readonly handleGamepadConnected = (ev: GamepadEvent): void => {
    if (ev.gamepad && ev.gamepad.connected && this.activeIndex === null) {
      this.selectPad(ev.gamepad);
    }
  };

  private readonly handleGamepadDisconnected = (ev: GamepadEvent): void => {
    if (ev.gamepad && ev.gamepad.index === this.activeIndex) {
      this.activeIndex = null;
      this.activeId = '';
      this.prevButtons = [];
      this.navHoldDir = null;
      this.draftCarriedButtons.clear();
      this.draftCarriedStickNav = false;
      this.consumeSimEdges();
      this.refreshConnectedPad();
    }
  };
}
