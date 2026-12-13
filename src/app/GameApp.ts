/**
 * KRUNKEDBONK — Main Application Orchestrator (`GameApp`)
 *
 * Coordinates:
 * - Decoupled 50 Hz fixed-timestep simulation accumulator (`FIXED_DT = 0.02`,
 *   `MAX_ALLOWED_TIMESTEP = 0.20`, `MAX_SUBSTEPS_PER_FRAME = 10`)
 * - Configurable render pacing (`fpsCap: 30 | 60 | 90 | 120 | 0`) & `classic50HzSnap`
 * - `SimEngine`, `ThreeRenderer`, `AudioEngine`, `InputManager`, `UiController`,
 *   `SaveManager`, and `CustomAssetPack` / `AssetRegistry` live switching
 * - Live 3D orbiting MK-Toon Forest scenic backdrop behind Title & Menus
 * - Full `DebugBridge` implementation (`window.__KRUNKED_DEBUG__`)
 */

import {
  CUSTOM_PACK_DEV_PREFIX,
  DARKNESS_LAMP_CHARGE_DURATION_SEC,
  FIXED_DT,
  MAX_ALLOWED_TIMESTEP,
  MAX_SUBSTEPS_PER_FRAME,
  createEmptyInputFrame,
  type CharacterId,
  type DebugBridge,
  type DebugPerfMetrics,
  type EnemyRole,
  type GamePhase,
  type InputDeviceKind,
  type InputFrame,
  type MapId,
  type MapTier,
  type QaGameplayStateSnapshot,
  type QaHazardTelemetry,
  type QaInteractiveButtonTelemetry,
  type QaObjectiveTelemetry,
  type QaTelemetryHandle,
  type QaTelemetrySnapshot,
  type RenderSettings,
  type RunPoolFilterConfig,
  type ShopUpgradeId,
  type SimConfig,
  type SimEvent,
  type SimState,
  type Vec3,
} from '../contracts/index';
import { CustomAssetPack } from '../assets/AssetRegistry';
import {
  applyCustomPackLoadResult,
  loadCustomPackFromDevOrDb,
  pickCustomPackDirectory,
  saveCustomPackToDb,
} from '../assets/CustomPackLoader';
import { createAudioEngine, type AudioEngine } from '../audio/AudioEngine';
import { getShopUpgradeById } from '../data/index';
import { InputManager } from '../input/InputManager';
import { ThreeRenderer } from '../render/ThreeRenderer';
import { createSimEngine, type SimEngine } from '../sim/engine';
import { getMaxTomeSlots, getMaxWeaponSlots } from '../sim/progression';
import { UiController, type UiCallbacks } from '../ui/UiController';
import { createSaveManager, type SaveManager } from './SaveManager';

const DEBUG_BRIDGE_VERSION = '0.1.0';

function clearEdgeTriggers(frame: InputFrame): InputFrame {
  return {
    ...frame,
    jumpPressed: false,
    interactPressed: false,
    cameraTogglePressed: false,
    pausePressed: false,
    mapTogglePressed: false,
    draftChoiceIndex: null,
    rerollPressed: false,
    banishPressed: false,
    skipPressed: false,
    activeSkillPressed: false,
  };
}

/**
 * Pure 50 Hz fixed-timestep accumulator driver used by `GameApp.frameLoop`.
 * Consumes latched edge-triggered inputs ONLY when a simulation step actually executes,
 * firing edges exactly once on `substeps === 0` (zero drops at 60/90/120+ Hz, zero double-fires).
 */
export function stepFixedSimAccumulator(
  accumulatorSec: number,
  clampedDeltaSec: number,
  phase: GamePhase,
  inputFrame: InputFrame,
  onSimStep: (stepInput: InputFrame) => void,
  onConsumeSimEdges: () => void,
): { accumulatorSec: number; substeps: number } {
  let acc = accumulatorSec + clampedDeltaSec;
  let substeps = 0;

  const isPauseToggleable = phase === 'playing' || phase === 'paused';
  const isDraftPhase =
    phase === 'level_up' ||
    phase === 'chest_open' ||
    phase === 'merchant' ||
    phase === 'microwave';
  const hasImmediateControlEdge =
    (isPauseToggleable && inputFrame.pausePressed) ||
    (isDraftPhase &&
      (inputFrame.draftChoiceIndex !== null ||
        inputFrame.rerollPressed ||
        inputFrame.banishPressed ||
        inputFrame.skipPressed));

  if (acc < FIXED_DT && hasImmediateControlEdge) {
    onConsumeSimEdges();
    onSimStep(inputFrame);
    return { accumulatorSec: acc, substeps: 0 };
  }

  while (acc >= FIXED_DT && substeps < MAX_SUBSTEPS_PER_FRAME) {
    const stepInput = substeps === 0 ? inputFrame : clearEdgeTriggers(inputFrame);
    if (substeps === 0) {
      onConsumeSimEdges();
    }
    onSimStep(stepInput);
    acc -= FIXED_DT;
    substeps += 1;
  }

  if (substeps === MAX_SUBSTEPS_PER_FRAME && acc > FIXED_DT) {
    // Prevent spiral-of-death lag carry-over after tab switch
    acc = 0;
  }

  return { accumulatorSec: acc, substeps };
}

export class GameApp {
  private readonly sim: SimEngine;
  private readonly renderer: ThreeRenderer;
  private readonly audio: AudioEngine;
  private readonly input: InputManager;
  private readonly saveManager: SaveManager;
  private readonly ui: UiController;
  private readonly customPack: CustomAssetPack;

  private container: HTMLElement | null = null;
  private rafId: number | null = null;
  private running = false;
  private disposed = false;

  // Timing & pacing
  private lastRafMs = 0;
  private lastRenderMs = 0;
  private accumulatorSec = 0;
  private lastSimStepMs = 0;
  private lastInterpAlpha = 1;
  private lastFireHeld = false;

  // Run & menu lifecycle tracking
  private runCounter = 0;
  private recordedRunId = -1;
  private returnPhaseFromOptions: GamePhase = 'title';
  private activeLoadedMapKey = '';
  private customPackName: string | null = null;
  private debugDrawerOpen = false;
  private unsubscribePointerLock: (() => void) | null = null;
  /** Lit Darkness Lamp count last frame (lamps emit no SimEvent; audio diffs state) */
  private lastLitLampCount = 0;
  private lastLampTotal = 0;
  private consoleErrorCount = 0;
  private originalConsoleError: ((...args: unknown[]) => void) | null = null;

  constructor() {
    this.saveManager = createSaveManager();
    this.sim = createSimEngine();
    this.renderer = new ThreeRenderer();
    this.audio = createAudioEngine();
    this.input = new InputManager();
    this.customPack = new CustomAssetPack();

    const callbacks: UiCallbacks = {
      onPlay: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        this.startNewRun();
        this.requestGameplayPointerLock();
      },
      onOpenCharacters: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_move');
        this.enterMenuPhase('character_select');
      },
      onOpenQuests: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_move');
        this.enterMenuPhase('quests');
      },
      onOpenShop: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_move');
        this.enterMenuPhase('shop');
      },
      onOpenOptions: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_move');
        const curr = this.sim.getState().phase;
        this.returnPhaseFromOptions = curr === 'paused' ? 'paused' : 'title';
        this.sim.setPhase('settings');
        this.syncInputAndAudioForPhase();
      },
      onCloseOptions: () => {
        this.audio.playSfx('ui_cancel');
        this.sim.setPhase(this.returnPhaseFromOptions);
        this.syncInputAndAudioForPhase();
      },
      onBackToTitle: () => {
        this.audio.playSfx('ui_cancel');
        this.returnToTitleScene();
      },
      onSelectCharacter: (characterId: CharacterId) => {
        this.audio.playSfx('ui_move');
        this.saveManager.setSelection({ selectedCharacter: characterId });
        this.refreshPreviewBackdrop();
      },
      onSelectSkin: (skinId: string | null) => {
        this.audio.playSfx('ui_move');
        this.saveManager.setSelection({ selectedSkin: skinId });
        this.refreshPreviewBackdrop();
      },
      onSelectHat: (hatId: string | null) => {
        this.audio.playSfx('ui_move');
        this.saveManager.setSelection({ selectedHat: hatId });
        this.refreshPreviewBackdrop();
      },
      onSelectMap: (mapId: MapId) => {
        this.audio.playSfx('ui_move');
        this.saveManager.setSelection({ selectedMap: mapId });
        this.refreshPreviewBackdrop();
      },
      onSelectMapTier: (tier: MapTier) => {
        this.audio.playSfx('ui_move');
        this.saveManager.setSelection({ selectedMapTier: tier });
        this.refreshPreviewBackdrop();
      },
      onSelectChallenge: (challengeId: string | null) => {
        this.audio.playSfx('ui_move');
        this.saveManager.setSelection({ selectedChallenge: challengeId });
      },
      onStartRun: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        this.startNewRun();
        this.requestGameplayPointerLock();
      },
      onResume: () => {
        this.audio.playSfx('ui_confirm');
        if (this.sim.getState().phase === 'paused') {
          this.sim.setPhase('playing');
          this.syncInputAndAudioForPhase();
          this.requestGameplayPointerLock();
        }
      },
      onRestartRun: () => {
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        this.startNewRun();
        this.requestGameplayPointerLock();
      },
      onAbandonRun: () => {
        this.audio.playSfx('ui_cancel');
        this.recordRunOutcomeIfNeeded(false);
        this.returnToTitleScene();
      },
      onSelectDraftChoice: (choiceIndex: number) => {
        this.audio.playSfx('ui_confirm');
        const evs = this.sim.applyDraftChoice(choiceIndex);
        this.dispatchSimEvents(evs);
        this.syncInputAndAudioForPhase();
        this.requestGameplayPointerLock();
      },
      onRerollDraft: () => {
        this.audio.playSfx('ui_reroll');
        const evs = this.sim.rerollDraft();
        this.dispatchSimEvents(evs);
      },
      onBanishDraftChoice: (choiceIndex: number) => {
        this.audio.playSfx('ui_banish');
        const evs = this.sim.banishDraftChoice(choiceIndex);
        this.dispatchSimEvents(evs);
      },
      onSkipDraft: () => {
        this.audio.playSfx('ui_cancel');
        const evs = this.sim.skipDraft();
        this.dispatchSimEvents(evs);
        this.syncInputAndAudioForPhase();
        this.requestGameplayPointerLock();
      },
      onBuyShopUpgrade: (upgradeId: ShopUpgradeId) => {
        const def = getShopUpgradeById(upgradeId);
        if (!def) return;
        const result = this.saveManager.purchaseShopUpgrade(def);
        if (result.ok) {
          this.audio.playSfx('gold');
        } else {
          this.audio.playSfx('ui_cancel');
        }
      },
      onRefundShopUpgrade: (upgradeId: ShopUpgradeId) => {
        const def = getShopUpgradeById(upgradeId);
        if (!def) return;
        const result = this.saveManager.refundShopUpgrade(def);
        this.audio.playSfx(result.ok ? 'gold' : 'ui_cancel');
      },
      onRefundAllShopUpgrades: () => {
        const result = this.saveManager.refundAllShopUpgrades(this.sim.getCatalog().shopUpgrades);
        this.audio.playSfx(result.refundedSilver > 0 ? 'gold' : 'ui_cancel');
      },
      onTogglePoolEntry: (entryId: string, category: 'weapon' | 'tome' | 'item') => {
        const res = this.saveManager.togglePoolEntry(entryId, category, this.sim.getCatalog());
        this.audio.playSfx(res.ok ? 'ui_move' : 'ui_cancel');
        return res.ok;
      },
      onResetPoolCategory: (category: 'weapon' | 'tome' | 'item') => {
        const count = this.saveManager.enableAllInPoolCategory(category, this.sim.getCatalog());
        this.audio.playSfx(count > 0 ? 'ui_confirm' : 'ui_move');
      },
      onClaimQuest: (questId: string) => {
        const quest = this.sim.getCatalog().quests.find((q) => q.id === questId);
        if (!quest) return;
        const result = this.saveManager.claimQuest(quest);
        this.audio.playSfx(result.ok ? 'gold' : 'ui_cancel');
      },
      onSelectBoomboxTrack: (trackId: string) => {
        this.audio.unlock();
        this.applySettingsPatch({ boomboxTrack: trackId });
        this.audio.playSfx('ui_move');
      },
      onUpdateSettings: (patch: Partial<RenderSettings>) => {
        this.applySettingsPatch(patch);
      },
      onRecalibrateGamepad: () => {
        const ok = this.input.calibrateGamepadNeutral();
        this.audio.playSfx(ok ? 'ui_confirm' : 'ui_cancel');
        return ok;
      },
      onLoadCustomPack: () => {
        void this.openCustomPackFolderPicker();
      },
      onToggleCustomPack: (enabled: boolean) => {
        this.audio.playSfx('ui_move');
        this.setCustomPackEnabled(enabled);
      },
    };

    this.ui = new UiController(callbacks);
  }

  public mount(container: HTMLElement): void {
    if (this.running || this.disposed) return;
    this.container = container;

    const save = this.saveManager.getData();
    const settings = save.settings;

    // 1. Mount 3D renderer, UI, input, and Web Audio
    this.renderer.mount(container, settings);
    this.ui.mount(container);
    this.input.attach(container);
    this.input.setPointerLockTarget(this.renderer.getCanvas());
    this.input.setCalibration(settings.gamepad);
    this.input.setMouseSettings(settings.mouseSensitivity, settings.invertMouseY);
    this.input.setPointerLockAllowed(false);
    this.unsubscribePointerLock = this.input.onPointerLockChange((locked) => {
      if (!locked) {
        this.lastFireHeld = false;
      }
      this.ui.setPointerLockPromptVisible(this.shouldShowPointerLockPrompt());
    });

    this.audio.init();
    this.audio.setSettings(settings);
    this.audio.setBoomboxTrack(settings.boomboxTrack);

    // 2. Build live 3D orbiting Forest title backdrop immediately from frame 1
    this.setupBackdropScene('title');

    // 3. Auto-restore persisted IndexedDB custom pack or probe dev-only `/__custom_pack__/manifest.json`
    void this.restorePersistedOrDevCustomPack();

    // 4. Bind window resize, QA error counters & click-to-pointerlock during active KBM gameplay
    this.installErrorTracking();
    window.addEventListener('resize', this.handleWindowResize);
    container.addEventListener('pointerdown', this.handleContainerPointerDown);

    // 5. Kick off main render + 50 Hz fixed-step loop
    this.running = true;
    this.lastRafMs = performance.now();
    this.lastRenderMs = this.lastRafMs;
    this.accumulatorSec = 0;
    this.rafId = requestAnimationFrame(this.frameLoop);
  }

  public unmount(): void {
    this.running = false;
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleWindowResize);
    this.uninstallErrorTracking();
    this.container?.removeEventListener('pointerdown', this.handleContainerPointerDown);
    this.unsubscribePointerLock?.();
    this.unsubscribePointerLock = null;
    this.input.detach();
    this.ui.dispose();
    this.audio.dispose();
    this.renderer.unmount();
    this.customPack.clear();
    this.container = null;
  }

  public setDebugDrawerOpen(open: boolean): void {
    const next = Boolean(open);
    this.debugDrawerOpen = next;
    this.input.setDebugDrawerOpen(next);
    this.ui.setDebugDrawerOpen(next);
    if (next) {
      this.lastFireHeld = false;
      this.input.setPointerLockAllowed(false);
    } else {
      const isPlaying = this.sim.getState().phase === 'playing';
      this.input.setPointerLockAllowed(isPlaying);
      if (isPlaying) {
        const liveLook = this.input.getLookAngles();
        this.renderer.setLiveLookAngles(liveLook.yaw, liveLook.pitch);
      }
    }
    this.ui.setPointerLockPromptVisible(this.shouldShowPointerLockPrompt());
  }

  public getPerfMetrics(): DebugPerfMetrics {
    const r = this.renderer.getPerfMetrics();
    return {
      ...r,
      simStepMs: Math.round(this.lastSimStepMs * 1000) / 1000,
      interpAlpha: this.lastInterpAlpha,
    };
  }

  public getQaTelemetrySnapshot(): QaTelemetrySnapshot {
    const st = this.sim.getState();
    const p = st.player;
    const perf = this.getPerfMetrics();
    const settings = this.saveManager.getData().settings;
    const look = this.input.getLookAngles();
    const speed = Math.round(Math.hypot(p.vel.x, p.vel.z) * 1000) / 1000;
    const desertTornadoes = this.renderer.getActiveDesertTornadoVisuals().map((t) =>
      Object.freeze({
        id: t.id,
        x: Math.round(t.x * 1000) / 1000,
        y: Math.round(t.y * 1000) / 1000,
        z: Math.round(t.z * 1000) / 1000,
        radius: Math.round(t.radius * 1000) / 1000,
      }),
    );

    return Object.freeze({
      hp: Math.round(p.hp * 100) / 100,
      maxHp: Math.round(p.maxHp * 100) / 100,
      maxHP: Math.round(p.maxHp * 100) / 100,
      level: p.level,
      biome: st.mapId,
      mapId: st.mapId,
      stage: st.mapTier,
      mapTier: st.mapTier,
      playerPos: Object.freeze({
        x: Math.round(p.pos.x * 1000) / 1000,
        y: Math.round(p.pos.y * 1000) / 1000,
        z: Math.round(p.pos.z * 1000) / 1000,
      }),
      speed,
      fps: perf.fps,
      state: st.phase,
      mode: st.phase,
      phase: st.phase,
      activeEnemies: perf.activeEnemies,
      consoleErrorCount: this.consoleErrorCount,
      drawCalls: perf.drawCalls,
      triangles: perf.triangles,
      hash: this.sim.computeStateHash(),
      tick: st.tick,
      simTimeSec: Math.round(st.simTimeSec * 1000) / 1000,
      cameraMode: settings.cameraMode,
      pointerLocked: this.input.isPointerLocked(),
      debugDrawerOpen: this.debugDrawerOpen,
      fireHeld: this.lastFireHeld,
      lookYaw: Math.round(look.yaw * 10000) / 10000,
      lookPitch: Math.round(look.pitch * 10000) / 10000,
      desertTornadoes: Object.freeze(desertTornadoes),
    });
  }

  public getQaStateSnapshot(): QaGameplayStateSnapshot {
    const st = this.sim.getState();
    const p = st.player;
    const perf = this.getPerfMetrics();
    const settings = this.saveManager.getData().settings;
    const look = this.input.getLookAngles();
    const speed = Math.round(Math.hypot(p.vel.x, p.vel.z) * 1000) / 1000;
    const r3 = (v: number): number => Math.round(v * 1000) / 1000;

    const desertTornadoes = this.renderer.getActiveDesertTornadoVisuals().map((t) =>
      Object.freeze({
        id: t.id,
        x: r3(t.x),
        y: r3(t.y),
        z: r3(t.z),
        radius: r3(t.radius),
      }),
    );

    const enemies = st.enemies
      .filter((e) => e.hp > 0)
      .map((e) =>
        Object.freeze({
          id: e.id,
          enemyId: e.enemyId,
          role: e.role,
          x: r3(e.pos.x),
          y: r3(e.pos.y),
          z: r3(e.pos.z),
          hp: Math.round(e.hp * 100) / 100,
          maxHp: Math.round(e.maxHp * 100) / 100,
          radius: r3(e.radius),
          isBoss: e.isBoss,
          isElite: e.isElite,
        }),
      );

    const projectiles = st.projectiles.map((pr) =>
      Object.freeze({
        id: pr.id,
        weaponId: pr.weaponId,
        ownerIsPlayer: pr.ownerIsPlayer,
        x: r3(pr.pos.x),
        y: r3(pr.pos.y),
        z: r3(pr.pos.z),
        vx: r3(pr.vel.x),
        vy: r3(pr.vel.y),
        vz: r3(pr.vel.z),
        radius: r3(pr.radius),
      }),
    );

    const hazards: QaHazardTelemetry[] = [];
    for (let i = 0; i < st.areaEffects.length; i++) {
      const ae = st.areaEffects[i]!;
      hazards.push(
        Object.freeze({
          id: ae.id,
          kind: ae.kind,
          ownerIsPlayer: ae.ownerIsPlayer,
          x: r3(ae.pos.x),
          y: r3(ae.pos.y),
          z: r3(ae.pos.z),
          radius: r3(ae.radius),
        }),
      );
    }
    for (let i = 0; i < desertTornadoes.length; i++) {
      const t = desertTornadoes[i]!;
      hazards.push(
        Object.freeze({
          id: 900000 + t.id,
          kind: 'desert_tornado',
          ownerIsPlayer: false,
          x: t.x,
          y: t.y,
          z: t.z,
          radius: t.radius,
        }),
      );
    }

    const pickups = st.pickups.map((pk) =>
      Object.freeze({
        id: pk.id,
        kind: pk.kind,
        x: r3(pk.pos.x),
        y: r3(pk.pos.y),
        z: r3(pk.pos.z),
        value: pk.value,
        magnetized: pk.magnetized,
      }),
    );

    const objectives: QaObjectiveTelemetry[] = [];
    for (let i = 0; i < st.interactables.length; i++) {
      const it = st.interactables[i]!;
      if (it.used) continue;
      objectives.push(
        Object.freeze({
          id: it.id,
          kind: it.kind,
          variant: it.variant,
          x: r3(it.pos.x),
          y: r3(it.pos.y),
          z: r3(it.pos.z),
          radius: r3(it.radius),
          active: it.active,
          progress: it.chargeDurationSec > 0 ? r3(it.chargeProgress / it.chargeDurationSec) : 0,
          costGold: it.costGold,
        }),
      );
    }
    for (let i = 0; i < st.pylons.length; i++) {
      const py = st.pylons[i]!;
      if (py.cleansed) continue;
      objectives.push(
        Object.freeze({
          id: py.id,
          kind: 'BossPylon',
          x: r3(py.pos.x),
          y: r3(py.pos.y),
          z: r3(py.pos.z),
          radius: r3(py.radius),
          active: py.active,
          progress: py.chargeDurationSec > 0 ? r3(py.chargeProgress / py.chargeDurationSec) : 0,
        }),
      );
    }
    for (let i = 0; i < st.darknessLamps.length; i++) {
      const lamp = st.darknessLamps[i]!;
      if (lamp.lit) continue;
      const dur = lamp.chargeDurationSec && lamp.chargeDurationSec > 0 ? lamp.chargeDurationSec : DARKNESS_LAMP_CHARGE_DURATION_SEC;
      objectives.push(
        Object.freeze({
          id: lamp.id,
          kind: 'DarknessLamp',
          x: r3(lamp.pos.x),
          y: r3(lamp.pos.y),
          z: r3(lamp.pos.z),
          radius: r3(lamp.radius),
          active: st.darknessActive,
          progress: r3(lamp.chargeProgress / dur),
        }),
      );
    }
    for (let i = 0; i < st.cryptPressurePlates.length; i++) {
      const plate = st.cryptPressurePlates[i]!;
      if (plate.activated) continue;
      objectives.push(
        Object.freeze({
          id: plate.id,
          kind: 'CryptPressurePlate',
          x: r3(plate.pos.x),
          y: r3(plate.pos.y),
          z: r3(plate.pos.z),
          radius: r3(plate.radius),
          active: st.player.hasCryptKey && !st.cryptUnlocked,
        }),
      );
    }
    if (st.bossPortalOpen && st.bossPortalPos) {
      objectives.push(
        Object.freeze({
          id: 990001,
          kind: 'BossPortal',
          x: r3(st.bossPortalPos.x),
          y: r3(st.bossPortalPos.y),
          z: r3(st.bossPortalPos.z),
          radius: 3.0,
          active: true,
        }),
      );
    }

    const interactiveButtons: QaInteractiveButtonTelemetry[] = [];
    if (this.container && typeof window !== 'undefined') {
      const btns = this.container.querySelectorAll('button');
      for (let i = 0; i < btns.length; i++) {
        const btn = btns[i]!;
        if (btn.closest('[data-kb-debug-drawer]')) continue;
        const style = window.getComputedStyle(btn);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        interactiveButtons.push(
          Object.freeze({
            text: (btn.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 64),
            tag: btn.getAttribute('data-action') ?? btn.className.split(/\s+/)[0] ?? 'button',
            disabled: btn.disabled,
            x: Math.round(rect.left + rect.width * 0.5),
            y: Math.round(rect.top + rect.height * 0.5),
            w: Math.round(rect.width),
            h: Math.round(rect.height),
          }),
        );
      }
    }

    const pendingOffer = st.pendingOffer
      ? Object.freeze({
          source: st.pendingOffer.source,
          title: st.pendingOffer.title,
          choices: Object.freeze(
            st.pendingOffer.choices.map((c) =>
              Object.freeze({
                index: c.index,
                category: c.category,
                refId: c.refId,
                displayName: c.displayName,
                rarity: c.rarity,
                goldCost: c.goldCost,
              }),
            ),
          ),
        })
      : null;

    const audioDiag = this.audio.getDiagnostics();

    return Object.freeze({
      mode: st.phase,
      screen: st.phase,
      phase: st.phase,
      godMode: Boolean(st.invincible),
      mapId: st.mapId,
      mapTier: st.mapTier,
      characterId: st.characterId,
      seed: st.seed,
      tick: st.tick,
      simTimeSec: r3(st.simTimeSec),
      stageDurationSec: st.stageDurationSec,
      arenaRadius: this.sim.getTerrainSampler().arenaRadius,
      fps: perf.fps,
      drawCalls: perf.drawCalls,
      triangles: perf.triangles,
      consoleErrorCount: this.consoleErrorCount,
      pointerLocked: this.input.isPointerLocked(),
      debugDrawerOpen: this.debugDrawerOpen,
      touchOverlayVisible: this.input.isTouchOverlayVisible(),
      activeInputDevice: this.input.getActiveDevice(),
      fpsCap: settings.fpsCap,
      cameraMode: settings.cameraMode,
      player: Object.freeze({
        x: r3(p.pos.x),
        y: r3(p.pos.y),
        z: r3(p.pos.z),
        vx: r3(p.vel.x),
        vy: r3(p.vel.y),
        vz: r3(p.vel.z),
        hp: Math.round(p.hp * 100) / 100,
        maxHp: Math.round(p.maxHp * 100) / 100,
        shield: Math.round(p.shield * 100) / 100,
        maxShield: Math.round(p.maxShield * 100) / 100,
        aim: Math.round(look.yaw * 10000) / 10000,
        pitch: Math.round(look.pitch * 10000) / 10000,
        level: p.level,
        xp: Math.round(p.xp * 100) / 100,
        xpToNext: Math.round(p.xpToNext * 100) / 100,
        gold: p.gold,
        kills: p.kills,
        speed,
        grounded: p.grounded,
        isSliding: p.isSliding,
        railId: p.railId,
        movementState: p.movementState,
        dead: p.dead,
        hasCryptKey: p.hasCryptKey,
        hasCageKey: p.hasCageKey,
        weapons: Object.freeze(
          p.weapons.map((w) =>
            Object.freeze({
              slotIndex: w.slotIndex,
              weaponId: w.weaponId,
              level: w.level,
              stolenByPylonId: w.stolenByPylonId,
            }),
          ),
        ),
      }),
      enemies: Object.freeze(enemies),
      projectiles: Object.freeze(projectiles),
      hazards: Object.freeze(hazards),
      pickups: Object.freeze(pickups),
      objectives: Object.freeze(objectives),
      interactiveButtons: Object.freeze(interactiveButtons),
      pendingOffer,
      summary: Object.freeze({
        totalDamageDealt: Math.round(st.summary.totalDamageDealt * 100) / 100,
        enemiesKilled: st.summary.enemiesKilled,
        elitesKilled: st.summary.elitesKilled,
        bossesKilled: st.summary.bossesKilled,
        chestsOpened: st.summary.chestsOpened,
        shrinesCompleted: st.summary.shrinesCompleted,
        pylonsCleansed: st.summary.pylonsCleansed,
        topSpeedReached: r3(st.summary.topSpeedReached),
        unstuckRecoveries: st.summary.unstuckRecoveries,
      }),
      audio: Object.freeze({
        contextState: audioDiag.contextState,
        unlocked: audioDiag.unlocked,
        liveSfxSources: audioDiag.liveSfxSources,
        liveMusicSources: audioDiag.liveMusicSources,
        liveCustomOneShots: audioDiag.liveCustomOneShots,
        activeLoops: Object.freeze([...audioDiag.activeLoops]),
        activeTrackId: audioDiag.activeTrackId,
        sequencerTrackId: audioDiag.sequencerTrackId,
        droppedByCeiling: audioDiag.droppedByCeiling,
      }),
      desertTornadoes: Object.freeze(desertTornadoes),
    });
  }

  public getQaTelemetryHandle(): QaTelemetryHandle {
    const getSnap = (): QaTelemetrySnapshot => this.getQaTelemetrySnapshot();
    const getStateSnap = (): QaGameplayStateSnapshot => this.getQaStateSnapshot();
    const handle = {
      get hp() { return getSnap().hp; },
      get maxHp() { return getSnap().maxHp; },
      get maxHP() { return getSnap().maxHP; },
      get level() { return getSnap().level; },
      get biome() { return getSnap().biome; },
      get mapId() { return getSnap().mapId; },
      get stage() { return getSnap().stage; },
      get mapTier() { return getSnap().mapTier; },
      get playerPos() { return getSnap().playerPos; },
      get speed() { return getSnap().speed; },
      get fps() { return getSnap().fps; },
      get state() { return getSnap().state; },
      get mode() { return getSnap().mode; },
      get phase() { return getSnap().phase; },
      get activeEnemies() { return getSnap().activeEnemies; },
      get consoleErrorCount() { return getSnap().consoleErrorCount; },
      get drawCalls() { return getSnap().drawCalls; },
      get triangles() { return getSnap().triangles; },
      get hash() { return getSnap().hash; },
      get tick() { return getSnap().tick; },
      get simTimeSec() { return getSnap().simTimeSec; },
      get cameraMode() { return getSnap().cameraMode; },
      get pointerLocked() { return getSnap().pointerLocked; },
      get debugDrawerOpen() { return getSnap().debugDrawerOpen; },
      get fireHeld() { return getSnap().fireHeld; },
      get lookYaw() { return getSnap().lookYaw; },
      get lookPitch() { return getSnap().lookPitch; },
      get desertTornadoes() { return getSnap().desertTornadoes; },
      getTelemetry: () => getSnap(),
      snapshot: () => getSnap(),
      getState: () => getStateSnap(),
    };
    return Object.freeze(handle);
  }

  public getDebugBridge(): DebugBridge {
    return {
      version: DEBUG_BRIDGE_VERSION,
      getState: () => this.sim.getState() as SimState,
      getSettings: () => this.saveManager.getData().settings,
      setSettings: (patch: Partial<RenderSettings>) => {
        this.applySettingsPatch(patch);
      },
      getPerfMetrics: () => this.getPerfMetrics(),
      getActiveInputDevice: (): InputDeviceKind => this.input.getActiveDevice(),
      isTouchOverlayVisible: (): boolean => this.input.isTouchOverlayVisible(),
      getStateHash: (): string => this.sim.computeStateHash(),
      stepTicks: (count: number, inputPatch?: Partial<InputFrame>): SimEvent[] => {
        const n = Math.max(0, Math.min(10000, Math.floor(count)));
        const allEvents: SimEvent[] = [];
        const baseLook = this.input.getLookAngles();
        const frame: InputFrame = {
          ...createEmptyInputFrame(baseLook.yaw, baseLook.pitch),
          ...inputPatch,
        };
        if (inputPatch?.lookYaw !== undefined || inputPatch?.lookPitch !== undefined) {
          this.input.setLookAngles(frame.lookYaw, frame.lookPitch);
        }
        for (let i = 0; i < n; i++) {
          const stepInput = i === 0 ? frame : clearEdgeTriggers(frame);
          const evs = this.sim.step(stepInput);
          if (evs.length > 0) {
            allEvents.push(...evs);
            this.dispatchSimEvents(evs);
          }
        }
        this.syncInputAndAudioForPhase();
        return allEvents;
      },
      startRun: (config: SimConfig) => {
        this.startRunWithConfig(config);
      },
      setPhase: (phase: GamePhase) => {
        const evs = this.sim.setPhase(phase);
        this.dispatchSimEvents(evs);
        this.syncInputAndAudioForPhase();
      },
      teleportPlayer: (pos: Vec3) => {
        this.sim.teleportPlayer(pos);
      },
      grantXp: (amount: number) => {
        const evs = this.sim.grantXp(amount);
        this.dispatchSimEvents(evs);
        this.syncInputAndAudioForPhase();
      },
      grantGold: (amount: number) => {
        this.sim.grantGold(amount);
      },
      grantWeapon: (weaponId: string, level = 1) => {
        this.sim.grantWeapon(weaponId, level);
      },
      grantTome: (tomeId: string, level = 1) => {
        this.sim.grantTome(tomeId, level);
      },
      grantItem: (itemId: string, stacks = 1) => {
        this.sim.grantItem(itemId, stacks);
      },
      spawnEnemy: (enemyId: string, pos?: Vec3, role?: EnemyRole) => {
        return this.sim.spawnEnemy(enemyId, pos, role);
      },
      triggerBoss: () => {
        const evs = this.sim.triggerBoss();
        this.dispatchSimEvents(evs);
        this.syncMusicForCurrentState();
      },
      triggerFinalSwarm: () => {
        const evs = this.sim.triggerFinalSwarm();
        this.dispatchSimEvents(evs);
        this.syncMusicForCurrentState();
      },
      cleansePylon: (pylonIndex: number) => {
        const evs = this.sim.cleansePylon(pylonIndex);
        this.dispatchSimEvents(evs);
      },
      applyDraftChoice: (choiceIndex: number) => {
        const evs = this.sim.applyDraftChoice(choiceIndex);
        this.dispatchSimEvents(evs);
        this.syncInputAndAudioForPhase();
      },
      simulateTouch: (active: boolean) => {
        this.input.setSimulatedTouch(Boolean(active));
      },
      setInvincible: (enabled: boolean) => {
        this.sim.setInvincible(Boolean(enabled));
      },
      warpStage: (mapId: MapId, tier: MapTier) => {
        const st = this.sim.warpStage(mapId, tier);
        this.ensureMapVisualsLoaded(st.mapId, st.mapTier, st.seed, true);
        this.syncInputAndAudioForPhase();
      },
    };
  }

  // ==========================================================================
  // CORE LOOP: 50 HZ FIXED SIM + DECOUPLED RENDER PACING
  // ==========================================================================

  private readonly frameLoop = (nowMs: number): void => {
    if (!this.running || this.disposed) return;
    this.rafId = requestAnimationFrame(this.frameLoop);

    const rawDeltaSec = Math.max(0, (nowMs - this.lastRafMs) * 0.001);
    this.lastRafMs = nowMs;

    const settings = this.saveManager.getData().settings;
    const clampedDeltaSec = Math.min(MAX_ALLOWED_TIMESTEP, rawDeltaSec);

    // 1. Poll input & forward UI navigation actions
    const currentPhase = this.sim.getState().phase;
    const inputFrame = this.input.pollFrame(clampedDeltaSec, currentPhase);
    this.lastFireHeld = inputFrame.fireHeld;

    const uiActions = this.input.consumeUiActions();
    if (uiActions.length > 0) {
      if (currentPhase !== 'playing') {
        this.audio.playSfx('ui_move');
      }
      this.ui.handleNavActions(uiActions);
    }

    // 2. Non-simulation quick toggles (1st/3rd camera & full map)
    if (inputFrame.cameraTogglePressed && currentPhase === 'playing') {
      const nextCam = settings.cameraMode === 'third' ? 'first' : 'third';
      this.applySettingsPatch({ cameraMode: nextCam });
      this.audio.playSfx('ui_move');
    }
    if (inputFrame.mapTogglePressed && currentPhase === 'playing') {
      this.renderer.toggleFullMap();
      this.audio.playSfx('ui_move');
    }

    // 3. Fixed 50 Hz simulation accumulator (max 10 substeps/frame)
    // Edge-triggered inputs stay latched across render frames and are consumed ONLY when sim.step() runs.
    const simStartMs = performance.now();
    const accResult = stepFixedSimAccumulator(
      this.accumulatorSec,
      clampedDeltaSec,
      currentPhase,
      inputFrame,
      (stepInput) => {
        const evs = this.sim.step(stepInput);
        if (evs.length > 0) {
          this.dispatchSimEvents(evs);
          this.syncInputAndAudioForPhase();
        }
      },
      () => {
        this.input.consumeSimEdges();
      },
    );
    this.accumulatorSec = accResult.accumulatorSec;
    const substeps = accResult.substeps;

    if (substeps > 0) {
      this.lastSimStepMs = performance.now() - simStartMs;
    }

    // 4. Sync continuous audio loops (slide, rail grind, ChargeShrine ramp, BGM lookahead)
    const state = this.sim.getState();
    this.syncContinuousAudio(state, clampedDeltaSec);

    // 5. Render pacing according to fpsCap (30 | 60 | 90 | 120 | 0 uncapped)
    const fpsCap = settings.fpsCap;
    if (fpsCap > 0) {
      const minIntervalMs = 1000 / fpsCap - 0.5;
      if (nowMs - this.lastRenderMs < minIntervalMs) {
        return;
      }
    }
    this.lastRenderMs = nowMs;

    // 6. Render 3D scene with smooth positional interpAlpha (or 1.0 in Classic 50Hz Snap)
    //    and immediate uninterpolated look yaw/pitch for zero-lag mouse & stick aiming
    const interpAlpha = settings.classic50HzSnap
      ? 1.0
      : Math.max(0, Math.min(1, this.accumulatorSec / FIXED_DT));
    this.lastInterpAlpha = interpAlpha;

    if (state.phase === 'title' || state.phase === 'character_select' || state.phase === 'map_select') {
      this.renderer.clearLiveLookAngles();
    } else {
      const liveLook = this.input.getLookAngles();
      this.renderer.setLiveLookAngles(liveLook.yaw, liveLook.pitch);
    }

    this.renderer.render(this.sim.getPrevState(), state, interpAlpha);

    // 7. Update retro pixel-gothic HUD & Menus + contextual interact prompt for TouchOverlay
    const save = this.saveManager.getData();
    const challenge = state.challengeId
      ? this.sim.getCatalog().challenges.find((c) => c.id === state.challengeId) ?? null
      : null;

    const interactPrompt = this.ui.update({
      phase: state.phase,
      state,
      catalog: this.sim.getCatalog(),
      save,
      settings: save.settings,
      activeDevice: this.input.getActiveDevice(),
      gamepadProfile: this.input.getGamepadProfile(),
      gamepadConnected: this.input.isGamepadConnected(),
      customPackLoaded: this.customPack.isLoaded(),
      customPackName: this.customPackName,
      boomboxTracks: this.audio.getAvailableBoomboxTracks(),
      perf: this.getPerfMetrics(),
      fireHeld: this.lastFireHeld,
      showPointerLockPrompt: this.shouldShowPointerLockPrompt(),
      maxWeaponSlots: getMaxWeaponSlots(save.shopLevels, challenge),
      maxTomeSlots: getMaxTomeSlots(save.shopLevels, challenge),
    });
    this.input.setInteractPrompt(interactPrompt);
  };

  // ==========================================================================
  // RUN & SCENE LIFECYCLE HELPERS
  // ==========================================================================

  private buildPoolFilterFromSave(): RunPoolFilterConfig {
    const save = this.saveManager.getData();
    return {
      unlockedWeapons: save.unlockedWeapons,
      unlockedTomes: save.unlockedTomes,
      unlockedItems: save.unlockedItems,
      disabledPoolIds: save.disabledPoolIds,
      togglerOwned: (save.shopLevels.Toggler ?? 0) >= 1,
      unlockAll: save.settings.unlockAll,
    };
  }

  private setupBackdropScene(targetPhase: GamePhase): void {
    const save = this.saveManager.getData();
    const previewConfig: SimConfig = {
      seed: 1337,
      characterId: save.selectedCharacter,
      mapId: save.selectedMap,
      mapTier: save.selectedMapTier,
      skinId: save.selectedSkin,
      hatId: save.selectedHat,
      challengeId: save.selectedChallenge,
      shopLevels: save.shopLevels,
      poolFilter: this.buildPoolFilterFromSave(),
      unlockedCharacters: save.unlockedCharacters,
      autoFireAimWeapons: save.settings.autoFireAimWeapons,
    };
    const st = this.sim.initRun(previewConfig);
    this.sim.setPhase(targetPhase);
    this.ensureMapVisualsLoaded(st.mapId, st.mapTier, st.seed, false);
    this.renderer.setFullMapOpen(false);
    this.syncInputAndAudioForPhase();
  }

  private refreshPreviewBackdrop(): void {
    const phase = this.sim.getState().phase;
    if (phase === 'title' || phase === 'character_select' || phase === 'map_select') {
      this.setupBackdropScene(phase);
    }
  }

  private enterMenuPhase(phase: GamePhase): void {
    this.sim.setPhase(phase);
    this.renderer.setFullMapOpen(false);
    this.syncInputAndAudioForPhase();
  }

  private returnToTitleScene(): void {
    this.setupBackdropScene('title');
  }

  private startNewRun(): void {
    const save = this.saveManager.getData();
    const seed = (Date.now() ^ (this.runCounter * 2654435761)) >>> 0 || 1;
    this.startRunWithConfig({
      seed,
      characterId: save.selectedCharacter,
      mapId: save.selectedMap,
      mapTier: save.selectedMapTier,
      skinId: save.selectedSkin,
      hatId: save.selectedHat,
      challengeId: save.selectedChallenge,
      shopLevels: save.shopLevels,
      poolFilter: this.buildPoolFilterFromSave(),
      unlockedCharacters: save.unlockedCharacters,
      autoFireAimWeapons: save.settings.autoFireAimWeapons,
    });
  }

  private startRunWithConfig(config: SimConfig): void {
    this.runCounter += 1;
    this.accumulatorSec = 0;
    const st = this.sim.initRun(config);
    this.input.setLookAngles(0, 0);
    this.input.consumeSimEdges();
    this.renderer.setLiveLookAngles(0, 0);
    this.renderer.setFullMapOpen(false);
    this.ensureMapVisualsLoaded(st.mapId, st.mapTier, st.seed, true);
    this.syncInputAndAudioForPhase();
  }

  private ensureMapVisualsLoaded(
    mapId: MapId,
    mapTier: MapTier,
    seed: number,
    forceReload: boolean,
  ): void {
    const key = `${mapId}:${mapTier}:${seed}`;
    if (!forceReload && this.activeLoadedMapKey === key) return;
    this.activeLoadedMapKey = key;
    this.renderer.loadMapVisuals(mapId, mapTier, seed, this.sim.getTerrainSampler());
  }

  private applySettingsPatch(patch: Partial<RenderSettings>): void {
    const updated = this.saveManager.updateSettings(patch);
    this.renderer.setSettings(updated);
    this.audio.setSettings(updated);
    this.audio.setBoomboxTrack(updated.boomboxTrack);
    this.input.setCalibration(updated.gamepad);
    this.input.setMouseSettings(updated.mouseSensitivity, updated.invertMouseY);
    this.sim.setAutoFireAimWeapons(updated.autoFireAimWeapons);
  }

  private dispatchSimEvents(events: readonly SimEvent[]): void {
    if (events.length === 0) return;

    this.renderer.consumeEvents(events);
    this.audio.consumeEvents(events);

    const vibrationEnabled = this.saveManager.getData().settings.gamepad.vibration;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i]!;

      if (ev.type === 'interactable_used' && ev.variant === 'monke_cage') {
        this.saveManager.unlockCharacter('Monke');
      }

      if (ev.type === 'portal_activated' && this.sim.getState().phase === 'playing') {
        const st = this.sim.getState();
        this.ensureMapVisualsLoaded(ev.targetMapId, ev.targetTier, st.seed, true);
        this.syncMusicForCurrentState();
      }

      if (ev.type === 'phase_changed') {
        // Forward every phase transition in exact sim-event order so back-to-back Level-Up
        // replacements (level_up -> playing -> level_up in one applyDraftChoice/skipDraft call)
        // reliably re-arm the 350ms draft input grace on both Keyboard/Mouse and Gamepad.
        this.input.notifyPhase(ev.to, ev.from === ev.to);
        if (ev.to === 'victory') {
          this.recordRunOutcomeIfNeeded(true);
        } else if (ev.to === 'game_over') {
          this.recordRunOutcomeIfNeeded(false);
        }
      }

      if (!vibrationEnabled) continue;

      switch (ev.type) {
        case 'damage_dealt':
          if (ev.isBonker) this.input.pulseHaptic(1.0, 260);
          else if (ev.isMegacrit) this.input.pulseHaptic(0.65, 130);
          else if (ev.isExecute) this.input.pulseHaptic(0.55, 110);
          break;
        case 'player_hurt':
          this.input.pulseHaptic(0.75, 160);
          break;
        case 'player_jump_pad':
          this.input.pulseHaptic(0.45, 95);
          break;
        case 'player_jump':
          if (ev.isBhop && ev.streak >= 2) this.input.pulseHaptic(0.25, 45);
          break;
        case 'boss_spawn':
        case 'final_swarm_start':
          this.input.pulseHaptic(0.85, 320);
          break;
        case 'player_level_up':
          this.input.pulseHaptic(0.5, 140);
          break;
        case 'pickup_collected':
          if (ev.kind === 'nuke') this.input.pulseHaptic(0.95, 280);
          break;
        default:
          break;
      }
    }
  }

  private recordRunOutcomeIfNeeded(victory: boolean): void {
    if (this.runCounter <= 0 || this.recordedRunId === this.runCounter) return;
    this.recordedRunId = this.runCounter;

    const st = this.sim.getState();
    const p = st.player;
    const sum = st.summary;

    this.saveManager.recordRun({
      timestamp: new Date().toISOString(),
      characterId: st.characterId,
      mapId: st.mapId,
      mapTier: st.mapTier,
      victory,
      durationSec: st.simTimeSec,
      level: p.level,
      kills: p.kills,
      silverEarned: p.silverEarned,
      highestHit: sum.highestSingleHit,
    });

    if (victory && st.challengeId) {
      this.saveManager.markChallengeCompleted(st.challengeId);
    }

    // Update persistent quest progress metrics & auto-claim completed milestones
    this.saveManager.recordQuestProgress('total_kills', p.kills, 'add');
    this.saveManager.recordQuestProgress('bosses_killed', sum.bossesKilled, 'add');
    this.saveManager.recordQuestProgress('megacrits', sum.megacritsLanded, 'add');
    this.saveManager.recordQuestProgress('bonkers', sum.bonkersLanded, 'add');
    this.saveManager.recordQuestProgress('shrines_completed', sum.shrinesCompleted, 'add');
    this.saveManager.recordQuestProgress('chests_opened', sum.chestsOpened, 'add');
    this.saveManager.recordQuestProgress('pylons_cleansed', sum.pylonsCleansed, 'add');
    this.saveManager.recordQuestProgress('top_speed', sum.topSpeedReached, 'max');
    if (victory) {
      this.saveManager.recordQuestProgress('victories', 1, 'add');
    }

    for (const quest of this.sim.getCatalog().quests) {
      this.saveManager.claimQuest(quest);
    }
  }

  private shouldShowPointerLockPrompt(): boolean {
    return (
      this.sim.getState().phase === 'playing' &&
      !this.debugDrawerOpen &&
      this.input.getActiveDevice() === 'keyboard_mouse' &&
      !this.input.isPointerLocked()
    );
  }

  private requestGameplayPointerLock(): void {
    if (this.sim.getState().phase !== 'playing') return;
    if (this.debugDrawerOpen) return;
    if (this.input.isTouchOverlayVisible()) return;
    this.input.requestPointerLock();
  }

  private syncInputAndAudioForPhase(): void {
    const phase = this.sim.getState().phase;
    // Modal open hook: start the draft input grace window the instant a Level-Up/encounter opens
    this.input.notifyPhase(phase);
    const isPlaying = phase === 'playing';
    this.input.setPointerLockAllowed(isPlaying && !this.debugDrawerOpen);
    if ((!isPlaying || this.debugDrawerOpen) && this.input.isPointerLocked()) {
      this.input.exitPointerLock();
    }
    this.ui.setPointerLockPromptVisible(this.shouldShowPointerLockPrompt());
    this.syncMusicForCurrentState();
  }

  private syncMusicForCurrentState(): void {
    const st = this.sim.getState();
    switch (st.phase) {
      case 'boot':
      case 'title':
      case 'character_select':
      case 'map_select':
      case 'shop':
      case 'quests':
      case 'settings':
        this.audio.setMusicContext(st.mapId, st.mapTier, 'title');
        break;
      case 'victory':
        this.audio.setMusicContext(st.mapId, st.mapTier, 'victory');
        break;
      case 'game_over':
        this.audio.setMusicContext(st.mapId, st.mapTier, 'game_over');
        break;
      default: {
        if (st.finalSwarmActive) {
          this.audio.setMusicContext(st.mapId, st.mapTier, 'final_swarm');
        } else {
          const bossAlive = st.enemies.some((e) => e.isBoss && e.hp > 0);
          this.audio.setMusicContext(st.mapId, st.mapTier, bossAlive ? 'boss' : 'explore');
        }
        break;
      }
    }
  }

  private syncContinuousAudio(state: Readonly<SimState>, dtSec: number): void {
    if (state.phase === 'playing' && !state.player.dead) {
      const p = state.player;
      const horizSpeed = Math.hypot(p.vel.x, p.vel.z);
      this.audio.setContinuousMovement(horizSpeed, p.isSliding, p.railId !== null);

      // Find any ChargeShrine / Boss Pylon / Darkness Lamp currently being charged by player
      let chargeRatio: number | null = null;
      let chargeKind: 'shrine' | 'pylon' | 'lamp' = 'shrine';
      const inRing = (pos: { x: number; z: number }, radius: number): boolean => {
        const dx = p.pos.x - pos.x;
        const dz = p.pos.z - pos.z;
        return dx * dx + dz * dz <= radius * radius;
      };
      for (let i = 0; i < state.interactables.length && chargeRatio === null; i++) {
        const it = state.interactables[i]!;
        if (
          it.kind === 'ChargeShrine' &&
          !it.used &&
          it.active &&
          it.chargeProgress > 0 &&
          it.chargeDurationSec > 0 &&
          inRing(it.pos, it.radius)
        ) {
          chargeRatio = it.chargeProgress / it.chargeDurationSec;
        }
      }
      for (let i = 0; i < state.pylons.length && chargeRatio === null; i++) {
        const py = state.pylons[i]!;
        if (
          py.active &&
          !py.cleansed &&
          py.chargeProgress > 0 &&
          py.chargeDurationSec > 0 &&
          inRing(py.pos, py.radius)
        ) {
          chargeRatio = py.chargeProgress / py.chargeDurationSec;
          chargeKind = 'pylon';
        }
      }
      let litLamps = 0;
      for (let i = 0; i < state.darknessLamps.length; i++) {
        const lamp = state.darknessLamps[i]!;
        if (lamp.lit) {
          litLamps++;
          continue;
        }
        const dur =
          lamp.chargeDurationSec && lamp.chargeDurationSec > 0
            ? lamp.chargeDurationSec
            : DARKNESS_LAMP_CHARGE_DURATION_SEC;
        if (chargeRatio === null && lamp.chargeProgress > 0 && inRing(lamp.pos, lamp.radius)) {
          chargeRatio = lamp.chargeProgress / dur;
          chargeKind = 'lamp';
        }
      }
      const lampTotal = state.darknessLamps.length;
      // The sim clears the lamp array on the same tick the final lamp lights
      const finalLampLit =
        lampTotal === 0 &&
        this.lastLampTotal > 0 &&
        this.lastLitLampCount === this.lastLampTotal - 1 &&
        !state.darknessActive;
      if (litLamps > this.lastLitLampCount || finalLampLit) {
        this.audio.playSfx('lamp_lit', finalLampLit ? { intensity: 1.15 } : undefined);
      }
      this.lastLitLampCount = litLamps;
      this.lastLampTotal = lampTotal;
      this.audio.setChargeProgress(chargeRatio, chargeKind);
    } else {
      this.audio.setContinuousMovement(0, false, false);
      this.audio.setChargeProgress(null);
      const runOver =
        state.phase === 'title' ||
        state.phase === 'character_select' ||
        state.phase === 'map_select' ||
        state.phase === 'game_over' ||
        state.phase === 'victory';
      if (runOver) {
        this.lastLitLampCount = 0;
        this.lastLampTotal = 0;
      }
    }

    this.audio.update(dtSec);
  }

  // ==========================================================================
  // CUSTOM ASSET PACK LOADER (IndexedDB + Dev Endpoint) & LIVE SWITCHING
  // ==========================================================================

  private async restorePersistedOrDevCustomPack(): Promise<void> {
    const loaded = await loadCustomPackFromDevOrDb({ devPrefix: CUSTOM_PACK_DEV_PREFIX });
    if (this.disposed || loaded.source === 'none') return;

    const ok = await applyCustomPackLoadResult(this.customPack, loaded, CUSTOM_PACK_DEV_PREFIX);
    if (!ok || this.disposed) return;

    this.customPackName =
      loaded.packName ?? (loaded.source === 'indexeddb' ? 'Saved Custom Pack' : 'Local Dev Pack');
    const enabled = this.saveManager.getData().customPackEnabled;
    const registry = this.renderer.getAssetRegistry();
    registry.setCustomPack(this.customPack);
    registry.setCustomPackEnabled(enabled);
    this.audio.setAssetPack(enabled ? this.customPack : null);
  }

  private setCustomPackEnabled(enabled: boolean): void {
    this.saveManager.setCustomPackEnabled(enabled);
    const registry = this.renderer.getAssetRegistry();
    registry.setCustomPackEnabled(enabled);
    this.audio.setAssetPack(enabled && this.customPack.isLoaded() ? this.customPack : null);
  }

  private async openCustomPackFolderPicker(): Promise<void> {
    const picked = await pickCustomPackDirectory({ persistToDb: false });
    if (this.disposed || picked.cancelled) return;

    if (!picked.manifest || picked.files.length === 0) {
      this.audio.playSfx('ui_cancel');
      return;
    }

    const ok = await this.customPack.loadFromFiles(picked.files);
    if (this.disposed) return;

    if (ok) {
      const packName = picked.packName ?? 'Custom Pack';
      this.customPackName = packName;
      await saveCustomPackToDb(picked.files, packName);
      const registry = this.renderer.getAssetRegistry();
      registry.setCustomPack(this.customPack);
      this.setCustomPackEnabled(true);
      this.audio.playSfx('ui_confirm');
    } else {
      this.audio.playSfx('ui_cancel');
    }
  }

  // ==========================================================================
  // WINDOW & POINTER EVENTS
  // ==========================================================================

  private readonly handleWindowResize = (): void => {
    if (!this.container) return;
    const rect = this.container.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : window.innerWidth;
    const h = rect.height > 0 ? rect.height : window.innerHeight;
    this.renderer.resize(w, h, window.devicePixelRatio || 1);
  };

  private readonly handleWindowError = (): void => {
    this.consoleErrorCount += 1;
  };

  private readonly handleUnhandledRejection = (): void => {
    this.consoleErrorCount += 1;
  };

  private installErrorTracking(): void {
    if (typeof window !== 'undefined') {
      window.addEventListener('error', this.handleWindowError);
      window.addEventListener('unhandledrejection', this.handleUnhandledRejection);
    }
    if (typeof console !== 'undefined' && this.originalConsoleError === null) {
      const orig = console.error.bind(console);
      this.originalConsoleError = console.error;
      console.error = (...args: unknown[]): void => {
        this.consoleErrorCount += 1;
        orig(...args);
      };
    }
  }

  private uninstallErrorTracking(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('error', this.handleWindowError);
      window.removeEventListener('unhandledrejection', this.handleUnhandledRejection);
    }
    if (typeof console !== 'undefined' && this.originalConsoleError !== null) {
      console.error = this.originalConsoleError;
      this.originalConsoleError = null;
    }
  }

  private readonly handleContainerPointerDown = (ev: PointerEvent): void => {
    this.audio.unlock();
    if (ev.pointerType !== 'mouse') return;
    if (this.sim.getState().phase !== 'playing') return;
    if (this.debugDrawerOpen) return;

    // Only request pointer lock when clicking the active gameplay viewport (not DebugDrawer / Menus / Touch)
    const target = ev.target;
    if (
      target instanceof Element &&
      target.closest('[data-kb-debug-drawer], [data-kb-menus], [data-kb-touch-overlay="true"]')
    ) {
      return;
    }
    if (ev.button === 0 && !this.input.isPointerLocked()) {
      this.lastFireHeld = false;
      this.input.requestPointerLock(ev);
    }
  };
}

export function createGameApp(): GameApp {
  return new GameApp();
}
