import {
  FOV_MAX,
  FOV_MIN,
  GAME_TITLE,
  type ChallengeDef,
  type CharacterDef,
  type CharacterId,
  type DraftOfferChoice,
  type FpsCap,
  type GameCatalog,
  type GamepadProfile,
  type GamePhase,
  type GrassQuality,
  type InputDeviceKind,
  type MapDef,
  type MapId,
  type MapTier,
  type MetaShopUpgradeDef,
  type QuestDef,
  type RenderSettings,
  type SaveData,
  type ShopUpgradeId,
  type SimState,
} from '../contracts';
import {
  TOGGLER_MIN_ACTIVE_ITEMS,
  TOGGLER_MIN_ACTIVE_TOMES,
  TOGGLER_MIN_ACTIVE_WEAPONS,
} from '../data/shop';
import {
  createSvgIcon,
  getBrandCrestSvg,
  getCharacterAvatarSvg,
  getItemIconSvg,
  getShopIconSvg,
  getTomeIconSvg,
  getUiIconSvg,
  getWeaponIconSvg,
  RARITY_COLOR_HEX,
  type UiIconName,
} from './UiIcons';

const ELEMENT_COLORS: Record<string, string> = {
  Physical: '#cbd5e1',
  Fire: '#f97316',
  Ice: '#38bdf8',
  Lightning: '#facc15',
  Poison: '#4ade80',
  Void: '#a855f7',
  Holy: '#fde68a',
};

function shortMapName(mapId: MapId): string {
  switch (mapId) {
    case 'Forest':
      return 'FOREST';
    case 'Desert':
      return 'DESERT';
    case 'Graveyard':
      return 'GRAVEYARD';
    case 'FinalBossMap':
      return 'CITADEL';
    default:
      return String(mapId).toUpperCase();
  }
}

/** Signature biome hazard callouts shown on the Arena Select cards. */
const MAP_HAZARD_CALLOUTS: Partial<Record<MapId, string>> = {
  Forest: 'CLIFF LEDGES',
  Desert: 'TORNADOES',
  Graveyard: 'DARKNESS',
  FinalBossMap: 'WEAPON THEFT',
};

const MAP_ACCENT_HEX: Partial<Record<MapId, string>> = {
  Forest: '#6ad35a',
  Desert: '#ffc861',
  Graveyard: '#a98bff',
  FinalBossMap: '#ff6a4a',
};

export interface BoomboxTrackOption {
  readonly id: string;
  readonly label: string;
}

export interface UiCallbacks {
  onPlay: () => void;
  onOpenCharacters: () => void;
  onOpenQuests?: () => void;
  onOpenShop: () => void;
  onOpenOptions: () => void;
  onCloseOptions: () => void;
  onBackToTitle: () => void;
  onSelectCharacter: (characterId: CharacterId) => void;
  onSelectSkin?: (skinId: string | null) => void;
  onSelectHat?: (hatId: string | null) => void;
  onSelectMap: (mapId: MapId) => void;
  onSelectMapTier: (tier: MapTier) => void;
  onSelectChallenge?: (challengeId: string | null) => void;
  onStartRun: () => void;
  onResume: () => void;
  onRestartRun: () => void;
  onAbandonRun: () => void;
  onSelectDraftChoice: (choiceIndex: number) => void;
  onRerollDraft: () => void;
  onBanishDraftChoice: (choiceIndex: number) => void;
  onSkipDraft: () => void;
  onBuyShopUpgrade: (upgradeId: ShopUpgradeId, costSilver: number) => void;
  onRefundShopUpgrade?: (upgradeId: ShopUpgradeId) => void;
  onRefundAllShopUpgrades?: () => void;
  onTogglePoolEntry?: (entryId: string, category: 'weapon' | 'tome' | 'item') => boolean | void;
  onResetPoolCategory?: (category: 'weapon' | 'tome' | 'item') => void;
  onClaimQuest?: (questId: string) => void;
  onSelectBoomboxTrack?: (trackId: string) => void;
  onUpdateSettings: (patch: Partial<RenderSettings>) => void;
  onRecalibrateGamepad: () => boolean;
  onLoadCustomPack: () => void;
  onToggleCustomPack: (enabled: boolean) => void;
}

export interface MenusViewState {
  phase: GamePhase;
  state: Readonly<SimState> | null;
  catalog: Readonly<GameCatalog>;
  save: Readonly<SaveData>;
  settings: Readonly<RenderSettings>;
  activeDevice: InputDeviceKind;
  gamepadProfile: GamepadProfile;
  gamepadConnected: boolean;
  customPackLoaded: boolean;
  customPackName?: string | null;
  boomboxTracks?: readonly BoomboxTrackOption[];
}

export const DEFAULT_BOOMBOX_TRACKS: readonly BoomboxTrackOption[] = Object.freeze([
  { id: 'auto', label: 'AUTO (ADAPTIVE)' },
  { id: 'title', label: 'TITLE — GOTHIC SYNTH' },
  { id: 'forest_1', label: 'GREEN FOREST (T1)' },
  { id: 'forest_2', label: 'DEEP FOREST (T2)' },
  { id: 'forest_3', label: 'CURSED FOREST (T3)' },
  { id: 'forest_boss', label: 'FOREST BOSS — LIL BARK' },
  { id: 'desert_1', label: 'CRUSTY DESERT (T1)' },
  { id: 'desert_2', label: 'TWILIGHT DESERT (T2)' },
  { id: 'desert_3', label: 'SCORCHED DESERT (T3)' },
  { id: 'desert_boss', label: 'DESERT BOSS — PHARAOH' },
  { id: 'graveyard', label: 'HOLLOW GRAVEYARD' },
  { id: 'graveyard_boss', label: 'GRAVEYARD BOSS — BIG BOB' },
  { id: 'final_boss', label: 'FINAL BOSS CITADEL' },
  { id: 'final_swarm', label: 'FINAL SWARM OVERDRIVE' },
  { id: 'calcium', label: 'CALCIUM — SKATE PUNK' },
  { id: 'megachad', label: 'MEGACHAD — FLEX ANTHEM' },
  { id: 'dicy', label: 'DICEHEAD — FUNKY CHIP' },
  { id: 'space', label: 'SPACEMAN — COSMIC SYNTH' },
  { id: 'victory', label: 'VICTORY FANFARE' },
  { id: 'game_over', label: 'GAME OVER DIRGE' },
]);

export function computeShopUpgradeCost(def: MetaShopUpgradeDef, currentRank: number): number {
  const rank = Math.max(0, Math.floor(currentRank));
  return Math.max(1, Math.round(def.baseSilverCost * Math.pow(def.costGrowthMult, rank)));
}

function computeTotalUpgradeSpent(def: MetaShopUpgradeDef, rank: number): number {
  const clamped = Math.max(0, Math.min(def.maxRank, Math.floor(rank)));
  let total = 0;
  for (let r = 0; r < clamped; r++) {
    total += computeShopUpgradeCost(def, r);
  }
  return total;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const PERCENT_STAT_LABELS: Record<string, string> = {
  Evasion: 'Evasion',
  MoveSpeed: 'Move Speed',
  Luck: 'Luck',
  Armor: 'Armor',
  CritChance: 'Crit Chance',
  CritDamage: 'Crit Damage',
  MegacritMultiplier: 'Megacrit',
  BonkerChance: 'Bonker Chance',
  ExecuteThreshold: 'Execute',
  DamageMultiplier: 'Damage',
  AttackSpeed: 'Attack Speed',
  CooldownReduction: 'Cooldown',
  Lifesteal: 'Lifesteal',
  DamageReduction: 'Dmg Resist',
  FallDamageReduction: 'Fall Resist',
  EliteDamageMultiplier: 'Elite Dmg',
  BossDamageMultiplier: 'Boss Dmg',
  MeleeDamageMultiplier: 'Melee Dmg',
  SummonDamageMultiplier: 'Summon Dmg',
  FireDamageMultiplier: 'Fire Dmg',
  IceDamageMultiplier: 'Ice Dmg',
  LightningDamageMultiplier: 'Lightning Dmg',
  PoisonDamageMultiplier: 'Poison Dmg',
  VoidDamageMultiplier: 'Void Dmg',
  HolyDamageMultiplier: 'Holy Dmg',
  StatusChance: 'Status Chance',
  StatusDuration: 'Status Dur',
  StatusDamageMultiplier: 'Status Dmg',
  ProcCoefficientBonus: 'Proc Coeff',
  Knockback: 'Knockback',
  AreaSize: 'Area Size',
  ProjectileSpeed: 'Proj Speed',
  Duration: 'Duration',
  AttackRange: 'Range',
  JumpHeight: 'Jump Height',
  AirControl: 'Air Control',
  SlideSpeedMultiplier: 'Slide Speed',
  SlideAcceleration: 'Slide Accel',
  XpMultiplier: 'XP Gain',
  GoldMultiplier: 'Gold Gain',
  SilverMultiplier: 'Silver Gain',
  Difficulty: 'Difficulty',
};

const FLAT_STAT_META: Record<string, { label: string; unit?: string }> = {
  MaxHealth: { label: 'Max HP' },
  HealthRegen: { label: 'HP/min' },
  Overheal: { label: 'Overheal' },
  Shield: { label: 'Shield' },
  ShieldRegen: { label: 'Shield/s' },
  ExtraJumps: { label: 'Extra Jump' },
  PickupRange: { label: 'Pickup', unit: 'm' },
  ProjectileCount: { label: 'Proj' },
  ProjectileBounces: { label: 'Bounces' },
  ProjectilePierce: { label: 'Pierce' },
  ChainCount: { label: 'Chains' },
  SummonLimit: { label: 'Summons' },
  ExtraProcRolls: { label: 'Proc Rolls' },
  Thorns: { label: 'Thorns' },
  WallClimbLimit: { label: 'Wall Climbs' },
};

function formatStatChip(key: string, value: number): string {
  const sign = value >= 0 ? '+' : '';
  if (key in PERCENT_STAT_LABELS) {
    const pct = Math.round(value * 100);
    return `${sign}${pct}% ${PERCENT_STAT_LABELS[key]}`;
  }
  const flat = FLAT_STAT_META[key];
  const numStr = Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');
  if (flat) {
    return `${sign}${numStr}${flat.unit ?? ''} ${flat.label}`;
  }
  const friendly = key.replace(/([a-z])([A-Z])/g, '$1 $2');
  return `${sign}${numStr} ${friendly}`;
}

function formatDmg(n: number): string {
  const v = Math.max(0, Math.round(n));
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 10_000) return `${(v / 1_000).toFixed(1)}K`;
  return String(v);
}

function formatShopEffectPreview(upg: MetaShopUpgradeDef, rank: number): string {
  const maxed = rank >= upg.maxRank;
  switch (upg.id) {
    case 'Weapons':
      return maxed
        ? `ACTIVE: ${2 + rank} WEAPON SLOTS (MAX)`
        : `NOW: ${2 + rank} SLOTS -> NEXT: ${2 + rank + 1} SLOTS`;
    case 'Tomes':
      return maxed
        ? `ACTIVE: ${2 + rank} TOME SLOTS (MAX)`
        : `NOW: ${2 + rank} SLOTS -> NEXT: ${2 + rank + 1} SLOTS`;
    case 'Refresh':
      return maxed
        ? `ACTIVE: ${rank} REROLLS / RUN (MAX)`
        : `NOW: ${rank} REROLLS -> NEXT: ${rank + 1} / RUN`;
    case 'Skip':
      return maxed
        ? `ACTIVE: ${rank} SKIPS / RUN (MAX)`
        : `NOW: ${rank} SKIPS -> NEXT: ${rank + 1} / RUN`;
    case 'Banish':
      return maxed
        ? `ACTIVE: ${rank} BANISHES / RUN (MAX)`
        : `NOW: ${rank} BANISHES -> NEXT: ${rank + 1} / RUN`;
    case 'SilverMultiplier':
      return maxed
        ? `ACTIVE: +${rank * 5}% SILVER GAIN (MAX)`
        : `NOW: +${rank * 5}% -> NEXT: +${(rank + 1) * 5}% SILVER`;
    case 'Boombox':
      return rank >= 1
        ? 'UNLOCKED — CUSTOM OST IN PAUSE & OPTIONS'
        : 'UNLOCKS 18+ TRACKS IN PAUSE & OPTIONS';
    case 'Toggler':
      return rank >= 1
        ? 'UNLOCKED — CATALOG POOL TOGGLER ACTIVE'
        : 'UNLOCKS RUN POOL ITEM/WEAPON TOGGLING';
    default:
      return `RANK ${rank} / ${upg.maxRank}`;
  }
}

function formatChallengeRuleBadges(ch: ChallengeDef): string[] {
  const badges: string[] = [];
  if (ch.mapId) {
    badges.push(`${ch.mapId.toUpperCase()} ONLY`);
  }
  const r = ch.rules;
  if (r.oneHpMode) badges.push('1 HP');
  if (r.maxWeapons !== undefined) badges.push(`${r.maxWeapons} WPN MAX`);
  if (r.disableTomes) badges.push('NO TOMES');
  if (r.timerScale !== undefined && r.timerScale !== 1) {
    const pace = Math.round((1 / Math.max(0.1, r.timerScale)) * 10) / 10;
    badges.push(`${pace}x CLOCK`);
  }
  if (r.speedMultiplier !== undefined && r.speedMultiplier !== 1) {
    badges.push(`SPD x${r.speedMultiplier}`);
  }
  if (r.enemyHpMultiplier !== undefined && r.enemyHpMultiplier !== 1) {
    badges.push(`FOE HP x${r.enemyHpMultiplier}`);
  }
  if (r.enemyDamageMultiplier !== undefined && r.enemyDamageMultiplier !== 1) {
    badges.push(`FOE DMG x${r.enemyDamageMultiplier}`);
  }
  if (badges.length === 0 && ch.statModifiers && ch.statModifiers.length > 0) {
    for (const m of ch.statModifiers.slice(0, 2)) {
      const val = m.mult ?? m.add ?? m.flat ?? 0;
      if (val !== 0) badges.push(formatStatChip(m.stat, val).toUpperCase());
    }
  }
  if (badges.length === 0) {
    badges.push('SPECIAL RULES');
  }
  return badges;
}

function getQuestMetricValue(save: Readonly<SaveData>, metricKey: string): number {
  const direct = save.questProgress[metricKey];
  if (typeof direct === 'number' && Number.isFinite(direct)) {
    if (metricKey === 'totalKills' || metricKey === 'total_kills') {
      return Math.max(direct, save.totalKills);
    }
    return direct;
  }

  // Cross-match camelCase <-> snake_case progress keys gracefully
  const snake = metricKey.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  const camel = metricKey.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
  const aliasVal =
    save.questProgress[snake] ??
    save.questProgress[camel] ??
    (metricKey === 'megacritsLanded' ? save.questProgress.megacrits : undefined) ??
    (metricKey === 'bonkersLanded' ? save.questProgress.bonkers : undefined);

  const base = typeof aliasVal === 'number' && Number.isFinite(aliasVal) ? aliasVal : 0;
  if (metricKey === 'totalKills' || metricKey === 'total_kills') {
    return Math.max(base, save.totalKills);
  }
  return base;
}

function resolveQuestUnlockBadges(
  quest: QuestDef,
  catalog: Readonly<GameCatalog>,
): { kind: string; label: string }[] {
  const out: { kind: string; label: string }[] = [];
  const u = quest.unlocks;
  if (!u) return out;
  if (u.characterId) {
    const c = catalog.characters.find((x) => x.id === u.characterId);
    out.push({ kind: 'CHAR', label: c?.displayName ?? u.characterId });
  }
  if (u.weaponId) {
    const w = catalog.weapons.find((x) => x.id === u.weaponId);
    out.push({ kind: 'WPN', label: w?.displayName ?? u.weaponId });
  }
  if (u.tomeId) {
    const t = catalog.tomes.find((x) => x.id === u.tomeId);
    out.push({ kind: 'TOME', label: t?.displayName ?? u.tomeId });
  }
  if (u.itemId) {
    const it = catalog.items.find((x) => x.id === u.itemId);
    out.push({ kind: 'ITEM', label: it?.displayName ?? u.itemId });
  }
  if (u.mapId) {
    const m = catalog.maps.find((x) => x.id === u.mapId);
    out.push({ kind: 'MAP', label: m?.displayName ?? u.mapId });
  }
  if (u.skinId) {
    const sk = catalog.skins.find((x) => x.id === u.skinId);
    out.push({ kind: 'SKIN', label: sk?.displayName ?? u.skinId });
  }
  if (u.hatId) {
    const h = catalog.hats.find((x) => x.id === u.hatId);
    out.push({ kind: 'HAT', label: h?.displayName ?? u.hatId });
  }
  return out;
}

function profileLabel(profile: GamepadProfile): string {
  switch (profile) {
    case 'xbox':
      return 'XBOX';
    case 'playstation':
      return 'PLAYSTATION';
    case 'switch':
      return 'NINTENDO SWITCH';
    case 'steam_deck':
      return 'STEAM DECK';
    case 'tesla':
      return 'TESLA GAMEPAD';
    default:
      return 'GAMEPAD';
  }
}

function deviceHintText(device: InputDeviceKind, profile: GamepadProfile): string {
  if (device === 'touch') {
    return 'TAP CONTROLS TO NAVIGATE  •  TOUCH CONTROLS AUTO-ACTIVATE IN RUN';
  }
  if (device === 'gamepad') {
    const confirm = profile === 'playstation' ? 'CROSS' : profile === 'switch' ? 'B' : 'A';
    const cancel = profile === 'playstation' ? 'CIRCLE' : profile === 'switch' ? 'A' : 'B';
    return `${profileLabel(profile)}: D-PAD / L-STICK MOVE  •  ${confirm} CONFIRM  •  ${cancel} BACK`;
  }
  return 'WASD / ARROWS NAVIGATE  •  ENTER / SPACE CONFIRM  •  ESC BACK';
}

type QuestFilter = 'all' | 'ready' | 'progress' | 'claimed';

const MENU_PHASES: ReadonlySet<GamePhase> = new Set([
  'title',
  'character_select',
  'map_select',
  'shop',
  'quests',
  'settings',
  'paused',
  'level_up',
  'chest_open',
  'merchant',
  'microwave',
  'victory',
  'game_over',
]);

export class MenusOverlay {
  private readonly callbacks: UiCallbacks;
  private root: HTMLDivElement | null = null;
  private lastSignature = '';
  private banishArmed = false;
  private calibrationMessage = '';
  private onRerenderCallback: (() => void) | null = null;

  public constructor(callbacks: UiCallbacks) {
    this.callbacks = callbacks;
  }

  public setOnRerender(cb: (() => void) | null): void {
    this.onRerenderCallback = cb;
  }

  public mount(host: HTMLElement): void {
    if (this.root || typeof document === 'undefined') return;
    const root = document.createElement('div');
    root.className = 'kb-menus';
    root.setAttribute('data-kb-menus', 'true');
    root.setAttribute('aria-hidden', 'true');
    root.style.pointerEvents = 'none';
    host.appendChild(root);
    this.root = root;
  }

  public getRoot(): HTMLDivElement | null {
    return this.root;
  }

  public isBanishArmed(): boolean {
    return this.banishArmed;
  }

  /** Set by the Title "CHALLENGES" entry so the Fighter & Arena screen lands focus on the challenge picker. */
  private pendingChallengeFocus = false;
  private togglerOpen = false;
  private togglerTab: 'weapon' | 'tome' | 'item' = 'weapon';
  private togglerNotice = '';
  private questFilter: QuestFilter = 'all';

  public isTogglerOpen(): boolean {
    return this.togglerOpen;
  }

  public setTogglerOpen(open: boolean): void {
    if (this.togglerOpen === open) return;
    this.togglerOpen = open;
    this.togglerNotice = '';
    this.lastSignature = '';
  }

  public setBanishArmed(armed: boolean): void {
    if (this.banishArmed === armed) return;
    this.banishArmed = armed;
    this.lastSignature = '';
  }

  public isMenuPhase(phase: GamePhase): boolean {
    return MENU_PHASES.has(phase);
  }

  /**
   * Renders the current menu screen only when relevant view state changes.
   * Returns true if DOM was rebuilt (so UiController can restore/assign focus).
   */
  public render(view: MenusViewState): boolean {
    if (!this.root) return false;
    const visible = this.isMenuPhase(view.phase);
    this.root.classList.toggle('is-visible', visible);
    this.root.classList.toggle('is-title', visible && view.phase === 'title');
    this.root.style.pointerEvents = visible ? 'auto' : 'none';
    this.root.setAttribute('aria-hidden', visible ? 'false' : 'true');
    if (!visible) {
      this.banishArmed = false;
      this.togglerOpen = false;
      this.togglerNotice = '';
      if (this.lastSignature !== '') {
        this.root.replaceChildren();
        this.lastSignature = '';
      }
      return false;
    }

    if (view.phase !== 'shop' && this.togglerOpen) {
      this.togglerOpen = false;
      this.togglerNotice = '';
    }

    const sig = this.buildSignature(view);
    if (sig === this.lastSignature) {
      return false;
    }
    this.lastSignature = sig;
    this.root.replaceChildren();

    switch (view.phase) {
      case 'title':
        this.root.appendChild(this.renderTitle(view));
        break;
      case 'character_select':
      case 'map_select':
        this.root.appendChild(this.renderCharacterAndMapSelect(view));
        break;
      case 'quests':
        this.root.appendChild(this.renderQuestsScreen(view));
        break;
      case 'level_up':
      case 'chest_open':
      case 'merchant':
      case 'microwave':
        this.root.appendChild(this.renderDraftModal(view));
        break;
      case 'shop':
        this.root.appendChild(this.renderMetaShop(view));
        break;
      case 'paused':
        this.root.appendChild(this.renderPauseMenu(view));
        break;
      case 'settings':
        this.root.appendChild(this.renderOptionsModal(view));
        break;
      case 'victory':
      case 'game_over':
        this.root.appendChild(this.renderSummaryScreen(view));
        break;
      default:
        break;
    }

    return true;
  }

  public dispose(): void {
    this.root?.remove();
    this.root = null;
    this.lastSignature = '';
    this.banishArmed = false;
  }

  private buildSignature(view: MenusViewState): string {
    const { phase, save, settings, state } = view;
    const offerSig = state?.pendingOffer
      ? `${state.pendingOffer.source}:${state.pendingOffer.title}:${state.pendingOffer.choices
          .map((c) => `${c.index}-${c.refId}-${c.nextLevel ?? 0}-${c.goldCost ?? 0}`)
          .join(',')}:${state.rerollsLeft}:${state.skipsLeft}:${state.banishesLeft}:${Math.floor(state.player.gold)}:${this.banishArmed}`
      : 'none';
    const shopSig = `${Object.entries(save.shopLevels)
      .map(([k, v]) => `${k}=${v}`)
      .join(',')}|${this.togglerOpen ? `${this.togglerTab}:${this.togglerNotice}:${save.disabledPoolIds.join(',')}` : ''}`;
    const settingsSig =
      phase === 'settings'
        ? JSON.stringify(settings) + `|${this.calibrationMessage}|${view.gamepadConnected}`
        : `${settings.unlockAll}|${settings.boomboxTrack}`;
    const runSig =
      phase === 'paused' || phase === 'victory' || phase === 'game_over'
        ? `${state?.simTimeSec.toFixed(0)}:${state?.player.level}:${state?.player.kills}:${state?.player.weapons.length}`
        : phase === 'microwave'
          ? state?.player.items.map((it) => `${it.itemId}:${it.stacks}`).join(',') ?? ''
          : '';
    const questSig =
      phase === 'quests' || phase === 'title'
        ? `${save.claimedQuests.join(',')}:${save.totalKills}:${JSON.stringify(save.questProgress)}:${this.questFilter}`
        : '';
    const unlockSig =
      phase === 'character_select' || phase === 'map_select'
        ? `${save.unlockedCharacters.length}:${save.unlockedSkins.length}:${save.unlockedHats.length}:${save.unlockedMaps.length}:${save.completedChallenges.length}`
        : '';

    return [
      phase,
      save.silver,
      save.selectedCharacter,
      save.selectedSkin ?? '',
      save.selectedHat ?? '',
      save.selectedMap,
      save.selectedMapTier,
      save.selectedChallenge ?? '',
      save.customPackEnabled,
      view.customPackLoaded,
      view.customPackName ?? '',
      view.activeDevice,
      view.gamepadProfile,
      view.catalog.characters.length,
      view.catalog.challenges.length,
      view.catalog.quests.length,
      view.boomboxTracks?.length ?? 0,
      shopSig,
      offerSig,
      settingsSig,
      runSig,
      questSig,
      unlockSig,
    ].join('|');
  }

  private getBoomboxOptions(view: MenusViewState): readonly { value: string; label: string }[] {
    const tracks = view.boomboxTracks;
    if (tracks && tracks.length > 0) {
      const seen = new Set<string>(['auto']);
      const list: { value: string; label: string }[] = [{ value: 'auto', label: 'AUTO (ADAPTIVE)' }];
      for (const t of tracks) {
        if (!seen.has(t.id)) {
          seen.add(t.id);
          list.push({ value: t.id, label: t.label.toUpperCase() });
        }
      }
      return list;
    }
    return DEFAULT_BOOMBOX_TRACKS.map((t) => ({ value: t.id, label: t.label }));
  }

  private handleSelectBoomboxTrack(trackId: string): void {
    if (this.callbacks.onSelectBoomboxTrack) {
      this.callbacks.onSelectBoomboxTrack(trackId);
    } else {
      this.callbacks.onUpdateSettings({ boomboxTrack: trackId });
    }
  }

  private renderBoomboxRow(view: MenusViewState, focusId: string): HTMLDivElement {
    const unlocked = (view.save.shopLevels.Boombox ?? 0) >= 1 || Boolean(view.settings.unlockAll);
    if (!unlocked) {
      const row = document.createElement('div');
      row.className = 'kb-opt-row kb-opt-row--locked';
      const lbl = document.createElement('span');
      lbl.className = 'kb-opt-label';
      lbl.textContent = 'BOOMBOX TRACK';
      const lockedBtn = this.makeButton(
        'LOCKED (META SHOP)',
        focusId,
        'kb-btn--sm',
        () => {},
      );
      lockedBtn.disabled = true;
      row.append(lbl, lockedBtn);
      return row;
    }

    const options = this.getBoomboxOptions(view);
    const current = view.settings.boomboxTrack || 'auto';
    return this.makeCycleRow('BOOMBOX TRACK', focusId, options, current, (nextTrack) =>
      this.handleSelectBoomboxTrack(nextTrack),
    );
  }

  // --------------------------------------------------------------------------
  // 1. TITLE SCREEN (HERO SHOWCASE DOCK)
  // --------------------------------------------------------------------------
  private renderTitle(view: MenusViewState): HTMLElement {
    // Transparent hero layout: emblem + menu column on the left, utility strip in the
    // bottom corner, so the live 3D hero + tower vista stays the star of the screen.
    const panel = document.createElement('div');
    panel.className = 'kb-title-screen';

    const column = document.createElement('div');
    column.className = 'kb-title-column';

    const brand = document.createElement('div');
    brand.className = 'kb-title-brand';
    const crest = createSvgIcon(getBrandCrestSvg(64), 'kb-title-crest');
    const brandText = document.createElement('div');
    brandText.className = 'kb-title-brand-text';
    const logo = document.createElement('h1');
    logo.className = 'kb-logo';
    logo.setAttribute('aria-label', GAME_TITLE);
    const splitAt = GAME_TITLE.indexOf('BONK') > 0 ? GAME_TITLE.indexOf('BONK') : GAME_TITLE.length;
    const logoTop = document.createElement('span');
    logoTop.className = 'kb-logo-top';
    logoTop.textContent = GAME_TITLE.slice(0, splitAt);
    const logoBottom = document.createElement('span');
    logoBottom.className = 'kb-logo-bottom';
    logoBottom.textContent = GAME_TITLE.slice(splitAt);
    logo.append(logoTop, logoBottom);
    const sub = document.createElement('p');
    sub.className = 'kb-logo-sub';
    sub.textContent = '3D KINETIC HORDE SURVIVOR';
    brandText.append(logo, sub);
    brand.append(crest, brandText);

    const statusRow = document.createElement('div');
    statusRow.className = 'kb-title-status';

    const selectedChar =
      view.catalog.characters.find((c) => c.id === view.save.selectedCharacter) ??
      view.catalog.characters[0];
    if (selectedChar) {
      const heroChip = document.createElement('span');
      heroChip.className = 'kb-badge kb-badge--hero';
      heroChip.append(
        createSvgIcon(getCharacterAvatarSvg(selectedChar, 24), 'kb-badge-avatar'),
        document.createTextNode(
          `${selectedChar.displayName.toUpperCase()} • ${shortMapName(view.save.selectedMap)} T${view.save.selectedMapTier}`,
        ),
      );
      statusRow.appendChild(heroChip);
    }

    const silverBadge = document.createElement('span');
    silverBadge.className = 'kb-badge kb-badge--silver';
    silverBadge.append(
      createSvgIcon(getUiIconSvg('silver', 13), 'kb-badge-icon'),
      document.createTextNode(`${view.save.silver} SILVER`),
    );

    const deviceIcon: UiIconName =
      view.activeDevice === 'gamepad'
        ? 'gamepad'
        : view.activeDevice === 'touch'
          ? 'touch'
          : 'keyboard';
    const deviceBadge = document.createElement('span');
    deviceBadge.className = 'kb-badge kb-badge--cyan';
    deviceBadge.append(
      createSvgIcon(getUiIconSvg(deviceIcon, 13), 'kb-badge-icon'),
      document.createTextNode(
        view.activeDevice === 'gamepad'
          ? profileLabel(view.gamepadProfile)
          : view.activeDevice === 'touch'
            ? 'TOUCH'
            : 'KB & MOUSE',
      ),
    );
    statusRow.append(silverBadge, deviceBadge);

    // Count claimable quests for live Title indicator
    const claimedSet = new Set(view.save.claimedQuests);
    let claimableCount = 0;
    for (const q of view.catalog.quests) {
      if (!claimedSet.has(q.id) && getQuestMetricValue(view.save, q.metricKey) >= q.targetValue) {
        claimableCount += 1;
      }
    }

    const nav = document.createElement('div');
    nav.className = 'kb-title-nav';

    const playBtn = this.makeButton(
      'PLAY',
      'title-play',
      'kb-btn--primary kb-btn--hero',
      () => this.callbacks.onPlay(),
      'play',
    );
    playBtn.setAttribute('data-kb-focus-default', 'true');

    const secondaryNav = document.createElement('div');
    secondaryNav.className = 'kb-title-nav-secondary';

    const questsLabel =
      claimableCount > 0
        ? `QUESTS (${claimableCount}!)`
        : `QUESTS ${view.save.claimedQuests.length}/${view.catalog.quests.length}`;
    const challengesDone = view.save.completedChallenges.length;

    secondaryNav.append(
      this.makeButton(
        'FIGHTERS',
        'title-chars',
        'kb-btn--menu',
        () => this.callbacks.onOpenCharacters(),
        'fighters',
      ),
      this.makeButton(
        `SHOP • ${view.save.silver}S`,
        'title-shop',
        'kb-btn--menu',
        () => this.callbacks.onOpenShop(),
        'shop',
      ),
      this.makeButton(
        questsLabel,
        'title-quests',
        claimableCount > 0 ? 'kb-btn--menu kb-btn--accent' : 'kb-btn--menu',
        () => this.callbacks.onOpenQuests?.(),
        'quests',
      ),
      this.makeButton(
        view.catalog.challenges.length > 0
          ? `CHALLENGES ${challengesDone}/${view.catalog.challenges.length}`
          : 'CHALLENGES',
        'title-challenges',
        'kb-btn--menu',
        () => {
          // Challenge picker lives on the Fighter & Arena screen: jump straight to it.
          this.pendingChallengeFocus = true;
          this.callbacks.onOpenCharacters();
        },
        'star',
      ),
      this.makeButton(
        'OPTIONS',
        'title-options',
        'kb-btn--menu',
        () => this.callbacks.onOpenOptions(),
        'settings',
      ),
    );

    nav.append(playBtn, secondaryNav);
    column.append(brand, nav, statusRow);

    // Low-profile bottom-corner utility strip: Custom Pack loader + live Art source toggle
    const utility = document.createElement('div');
    utility.className = 'kb-title-utility';

    const hints = document.createElement('div');
    hints.className = 'kb-hint-bar kb-title-hints';
    hints.textContent = deviceHintText(view.activeDevice, view.gamepadProfile);

    const packRow = document.createElement('div');
    packRow.className = 'kb-pack-row';

    const loadPackBtn = this.makeButton(
      view.customPackLoaded ? 'RELOAD PACK' : 'CUSTOM PACK',
      'title-load-pack',
      'kb-btn--sm kb-btn--ghost kb-btn--utility',
      () => this.callbacks.onLoadCustomPack(),
      'pack',
    );
    loadPackBtn.title = 'Load a local custom art/audio pack folder or manifest.json';

    const usingCustom = Boolean(view.save.customPackEnabled && view.customPackLoaded);
    const artToggleBtn = this.makeButton(
      usingCustom ? 'ART: CUSTOM' : 'ART: BUILT-IN',
      'title-toggle-pack',
      usingCustom
        ? 'kb-btn--sm kb-btn--accent kb-btn--utility'
        : 'kb-btn--sm kb-btn--ghost kb-btn--utility',
      () => this.callbacks.onToggleCustomPack(!view.save.customPackEnabled),
    );
    artToggleBtn.setAttribute('data-kb-art-toggle', usingCustom ? 'custom' : 'builtin');
    artToggleBtn.title = usingCustom
      ? 'Using custom pack art — click to USE BUILT-IN ART'
      : 'Using built-in art — click to USE CUSTOM PACK';

    packRow.append(loadPackBtn, artToggleBtn);
    utility.append(hints, packRow);

    panel.append(column, utility);
    return panel;
  }

  // --------------------------------------------------------------------------
  // 2. 21-CHARACTER SELECT + SKINS & HATS + MAP, TIER & CHALLENGES
  // --------------------------------------------------------------------------
  private renderCharacterAndMapSelect(view: MenusViewState): HTMLElement {
    const modal = document.createElement('div');
    modal.className = 'kb-panel--gothic kb-modal kb-modal--wide kb-modal--select';
    const focusChallenges = this.pendingChallengeFocus;
    this.pendingChallengeFocus = false;

    const unlockedChars = new Set(view.save.unlockedCharacters);
    const unlockedCount = view.catalog.characters.filter(
      (c) => view.settings.unlockAll || c.unlockedByDefault || unlockedChars.has(c.id),
    ).length;

    const header = document.createElement('div');
    header.className = 'kb-modal-header';
    const title = document.createElement('h2');
    title.className = 'kb-modal-title';
    title.append(
      createSvgIcon(getUiIconSvg('fighters', 20), 'kb-title-icon'),
      document.createTextNode('CHOOSE FIGHTER & ARENA'),
    );
    const badgeWrap = document.createElement('div');
    badgeWrap.className = 'kb-header-badges';
    const countBadge = document.createElement('span');
    countBadge.className = 'kb-badge';
    countBadge.textContent = `${unlockedCount} / ${view.catalog.characters.length} FIGHTERS`;
    badgeWrap.appendChild(countBadge);
    if (view.settings.unlockAll) {
      const unlockBadge = document.createElement('span');
      unlockBadge.className = 'kb-badge kb-badge--cyan';
      unlockBadge.textContent = 'UNLOCK ALL';
      badgeWrap.appendChild(unlockBadge);
    }
    const backBtn = this.makeButton(
      'BACK',
      'select-back',
      'kb-btn--sm',
      () => this.callbacks.onBackToTitle(),
      'back',
    );
    badgeWrap.appendChild(backBtn);
    header.append(title, badgeWrap);

    const body = document.createElement('div');
    body.className = 'kb-modal-body kb-modal-body--compact kb-select-body';

    const layout = document.createElement('div');
    layout.className = 'kb-select-layout';

    // Left column: 21-Character Compact Scrollable Grid
    const charWrap = document.createElement('div');
    charWrap.className = 'kb-char-column';
    const charHeading = document.createElement('div');
    charHeading.className = 'kb-section-label';
    charHeading.textContent = `FIGHTERS (${view.catalog.characters.length})`;
    const charGrid = document.createElement('div');
    charGrid.className = 'kb-char-grid';
    charGrid.setAttribute('data-kb-char-grid', 'true');

    const selectedCharDef =
      view.catalog.characters.find((c) => c.id === view.save.selectedCharacter) ??
      view.catalog.characters[0];

    for (const ch of view.catalog.characters) {
      const unlocked =
        view.settings.unlockAll || ch.unlockedByDefault || unlockedChars.has(ch.id);
      const isSelected = ch.id === selectedCharDef?.id;
      const card = this.renderCharacterCard(ch, view.catalog, isSelected, unlocked);
      if (isSelected && unlocked && !focusChallenges) {
        card.setAttribute('data-kb-focus-default', 'true');
      }
      charGrid.appendChild(card);
    }

    charWrap.append(charHeading, charGrid);

    // Right column: Fighter Inspector + Skins/Hats + Map/Tier + Challenges
    const inspector = document.createElement('div');
    inspector.className = 'kb-inspector';

    if (selectedCharDef) {
      const startWep = view.catalog.weapons.find((w) => w.id === selectedCharDef.startingWeaponId);
      const startWepCol = ELEMENT_COLORS[startWep?.element ?? 'Physical'] ?? '#fbbf24';
      const fighterHead = document.createElement('div');
      fighterHead.className = 'kb-inspector-head';
      fighterHead.style.setProperty('--kb-accent', selectedCharDef.primaryColorHex);

      const avatarWrap = createSvgIcon(
        getCharacterAvatarSvg(selectedCharDef, 68),
        'kb-inspector-avatar',
      );
      avatarWrap.style.setProperty('--kb-accent', selectedCharDef.primaryColorHex);

      const headText = document.createElement('div');
      headText.className = 'kb-inspector-title-wrap';
      const inspTitle = document.createElement('div');
      inspTitle.className = 'kb-inspector-name';
      inspTitle.textContent = selectedCharDef.displayName.toUpperCase();
      const inspSub = document.createElement('div');
      inspSub.className = 'kb-inspector-sub';
      inspSub.textContent = selectedCharDef.title;
      // Iconic starter weapon callout pill (element-tinted)
      const wepLine = document.createElement('div');
      wepLine.className = 'kb-weapon-pill';
      wepLine.style.setProperty('--kb-elem', startWepCol);
      const wepName = document.createElement('span');
      wepName.className = 'kb-weapon-pill-name';
      wepName.textContent = startWep?.displayName ?? selectedCharDef.startingWeaponId;
      const wepElem = document.createElement('span');
      wepElem.className = 'kb-weapon-pill-elem';
      wepElem.textContent = (startWep?.element ?? 'Physical').toUpperCase();
      wepLine.append(
        createSvgIcon(
          getWeaponIconSvg(selectedCharDef.startingWeaponId, startWepCol, 16),
          'kb-inline-icon',
        ),
        wepName,
        wepElem,
      );
      headText.append(inspTitle, inspSub, wepLine);
      fighterHead.append(avatarWrap, headText);

      // Passive Card
      const passiveCard = document.createElement('div');
      passiveCard.className = 'kb-passive-card';
      const passiveTitle = document.createElement('div');
      passiveTitle.className = 'kb-passive-card-title';
      passiveTitle.append(
        createSvgIcon(getUiIconSvg('star', 13), 'kb-inline-icon'),
        document.createTextNode(`PASSIVE: ${selectedCharDef.passive.name}`),
      );
      const passiveDesc = document.createElement('div');
      passiveDesc.className = 'kb-passive-card-desc';
      passiveDesc.textContent = selectedCharDef.passive.description;
      passiveCard.append(passiveTitle, passiveDesc);

      // Human-formatted stat badges
      const statRow = document.createElement('div');
      statRow.className = 'kb-chip-row';
      for (const [k, v] of Object.entries(selectedCharDef.baseStats)) {
        if (typeof v !== 'number' || !Number.isFinite(v) || v === 0) continue;
        const chip = document.createElement('span');
        chip.className = v > 0 ? 'kb-stat-chip kb-stat-chip--pos' : 'kb-stat-chip kb-stat-chip--neg';
        chip.textContent = formatStatChip(k, v);
        statRow.appendChild(chip);
      }

      inspector.append(fighterHead, passiveCard, statRow);

      // Inline Skin Selector Pills for selected character
      const charSkins = view.catalog.skins.filter((sk) => sk.characterId === selectedCharDef.id);
      const unlockedSkins = new Set(view.save.unlockedSkins);
      const skinSec = document.createElement('div');
      skinSec.className = 'kb-cosmetic-sec';
      const skinHeading = document.createElement('div');
      skinHeading.className = 'kb-section-label';
      skinHeading.textContent = 'SKIN';
      const skinPills = document.createElement('div');
      skinPills.className = 'kb-cosmetic-pills';

      const defaultSkinSelected =
        !view.save.selectedSkin || !charSkins.some((sk) => sk.id === view.save.selectedSkin);
      skinPills.appendChild(
        this.makeCosmeticPill(
          'DEFAULT',
          'skin-default',
          selectedCharDef.primaryColorHex,
          selectedCharDef.accentColorHex,
          defaultSkinSelected,
          true,
          () => this.callbacks.onSelectSkin?.(null),
        ),
      );

      for (const sk of charSkins) {
        const skUnlocked =
          view.settings.unlockAll || !sk.unlockQuestId || unlockedSkins.has(sk.id);
        const skSelected = view.save.selectedSkin === sk.id;
        skinPills.appendChild(
          this.makeCosmeticPill(
            skUnlocked ? sk.displayName : `${sk.displayName} [LOCK]`,
            `skin-${sk.id}`,
            sk.primaryColorHex,
            sk.accentColorHex,
            skSelected,
            skUnlocked,
            () => this.callbacks.onSelectSkin?.(sk.id),
          ),
        );
      }

      skinSec.append(skinHeading, skinPills);
      inspector.appendChild(skinSec);

      // Inline Hat Selector Pills
      if (view.catalog.hats.length > 0) {
        const unlockedHats = new Set(view.save.unlockedHats);
        const hatSec = document.createElement('div');
        hatSec.className = 'kb-cosmetic-sec';
        const hatHeading = document.createElement('div');
        hatHeading.className = 'kb-section-label';
        hatHeading.textContent = 'HAT';
        const hatPills = document.createElement('div');
        hatPills.className = 'kb-cosmetic-pills';

        hatPills.appendChild(
          this.makeCosmeticPill(
            'NONE',
            'hat-none',
            '#475569',
            '#1e293b',
            view.save.selectedHat === null,
            true,
            () => this.callbacks.onSelectHat?.(null),
          ),
        );

        for (const hat of view.catalog.hats) {
          const hatUnlocked =
            view.settings.unlockAll || !hat.unlockQuestId || unlockedHats.has(hat.id);
          const hatSelected = view.save.selectedHat === hat.id;
          hatPills.appendChild(
            this.makeCosmeticPill(
              hatUnlocked ? hat.displayName : `${hat.displayName} [LOCK]`,
              `hat-${hat.id}`,
              hat.colorHex,
              hat.colorHex,
              hatSelected,
              hatUnlocked,
              () => this.callbacks.onSelectHat?.(hat.id),
            ),
          );
        }

        hatSec.append(hatHeading, hatPills);
        inspector.appendChild(hatSec);
      }
    }

    // Right column: dedicated always-visible ARENA dock (maps + tier + challenges + START RUN)
    const arenaCol = document.createElement('div');
    arenaCol.className = 'kb-arena-column';

    // Map Selector: All 3 active biomes + FinalBossMap (when unlocked or unlockAll)
    const mapHeading = document.createElement('div');
    mapHeading.className = 'kb-section-label';
    mapHeading.textContent = 'SELECT ARENA';
    const mapGrid = document.createElement('div');
    mapGrid.className = 'kb-map-grid';

    const unlockedMaps = new Set(view.save.unlockedMaps);
    const selectableMaps = view.catalog.maps.filter(
      (m) =>
        !m.isFinalBossMap ||
        view.settings.unlockAll ||
        m.unlockedByDefault ||
        unlockedMaps.has(m.id),
    );
    const activeMap: MapDef | undefined =
      selectableMaps.find((m) => m.id === view.save.selectedMap) ?? selectableMaps[0];

    for (const m of selectableMaps) {
      const mapUnlocked = view.settings.unlockAll || m.unlockedByDefault || unlockedMaps.has(m.id);
      const isSelected = m.id === activeMap?.id;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'kb-map-card';
      if (isSelected) card.classList.add('is-selected');
      if (!mapUnlocked) card.classList.add('is-locked');
      card.disabled = !mapUnlocked;
      card.title = m.description;
      card.setAttribute('data-kb-focus', 'true');
      card.setAttribute('data-kb-focus-id', `map-${m.id}`);
      card.setAttribute('data-kb-map', m.id);

      const swatch = document.createElement('span');
      swatch.className = 'kb-map-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      const mapText = document.createElement('span');
      mapText.className = 'kb-map-text';
      const mapName = document.createElement('span');
      mapName.className = 'kb-map-name';
      mapName.textContent = shortMapName(m.id);
      const mapSub = document.createElement('span');
      mapSub.className = 'kb-map-sub';
      mapSub.textContent = mapUnlocked ? m.displayName : 'LOCKED';
      mapText.append(mapName, mapSub);
      const hazard = MAP_HAZARD_CALLOUTS[m.id];
      if (hazard && mapUnlocked) {
        const hz = document.createElement('span');
        hz.className = 'kb-map-hazard';
        hz.textContent = hazard;
        mapText.appendChild(hz);
      }
      card.append(swatch, mapText);
      if (isSelected) {
        const check = document.createElement('span');
        check.className = 'kb-map-check';
        check.textContent = '✓';
        card.appendChild(check);
      }
      card.addEventListener('click', () => {
        if (mapUnlocked) this.callbacks.onSelectMap(m.id);
      });
      mapGrid.appendChild(card);
    }

    const mapDesc = document.createElement('div');
    mapDesc.className = 'kb-map-desc';
    mapDesc.textContent = activeMap?.description ?? '';
    if (activeMap) {
      mapDesc.style.setProperty(
        '--kb-biome-a',
        MAP_ACCENT_HEX[activeMap.id] ?? 'var(--kb-gold-bright)',
      );
    }

    // Tier 1 / 2 / 3 Selector
    const tierHeading = document.createElement('div');
    tierHeading.className = 'kb-section-label';
    tierHeading.textContent = 'SELECT TIER';
    const tierRow = document.createElement('div');
    tierRow.className = 'kb-tier-row';

    const tiers: readonly MapTier[] = activeMap?.tiers?.length ? activeMap.tiers : [1, 2, 3];
    for (const t of [1, 2, 3] as const) {
      const supported = tiers.includes(t);
      const isSelected = view.save.selectedMapTier === t;
      const btn = this.makeButton(
        `TIER ${t}`,
        `tier-${t}`,
        isSelected ? 'kb-btn--sm kb-btn--tier is-selected' : 'kb-btn--sm kb-btn--tier',
        () => this.callbacks.onSelectMapTier(t),
      );
      btn.setAttribute('data-kb-tier', String(t));
      btn.disabled = !supported;
      tierRow.appendChild(btn);
    }

    arenaCol.append(mapHeading, mapGrid, mapDesc, tierHeading, tierRow);

    // Challenges Selector List (Name + Rules Badges + Silver Multiplier)
    if (view.catalog.challenges.length > 0) {
      const chHeading = document.createElement('div');
      chHeading.className = 'kb-section-label';
      chHeading.textContent = `CHALLENGES (${view.catalog.challenges.length})`;

      const chList = document.createElement('div');
      chList.className = 'kb-challenge-list';
      chList.setAttribute('data-kb-challenge-list', 'true');

      const completedSet = new Set(view.save.completedChallenges);

      // Standard Run option (no challenge)
      chList.appendChild(
        this.makeChallengeRow(
          'STANDARD RUN',
          ['NORMAL RULES'],
          1.0,
          'Classic run with no extra modifiers.',
          view.save.selectedChallenge === null,
          false,
          'challenge-none',
          () => this.callbacks.onSelectChallenge?.(null),
        ),
      );

      for (const ch of view.catalog.challenges) {
        const isSelected = view.save.selectedChallenge === ch.id;
        const isDone = completedSet.has(ch.id);
        chList.appendChild(
          this.makeChallengeRow(
            ch.displayName,
            formatChallengeRuleBadges(ch),
            ch.silverMultiplier,
            ch.description,
            isSelected,
            isDone,
            `challenge-${ch.id}`,
            () => this.callbacks.onSelectChallenge?.(ch.id),
          ),
        );
      }

      if (focusChallenges) {
        const target =
          chList.querySelector<HTMLElement>('.kb-challenge-row.is-selected') ??
          chList.querySelector<HTMLElement>('.kb-challenge-row');
        target?.setAttribute('data-kb-focus-default', 'true');
      }

      arenaCol.append(chHeading, chList);
    }

    const startBtn = this.makeButton(
      'START RUN',
      'select-start',
      'kb-btn--primary kb-btn--start',
      () => this.callbacks.onStartRun(),
      'play',
    );
    arenaCol.appendChild(startBtn);

    layout.append(charWrap, inspector, arenaCol);
    body.appendChild(layout);

    modal.append(header, body);
    return modal;
  }

  private renderCharacterCard(
    ch: CharacterDef,
    catalog: Readonly<GameCatalog>,
    selected: boolean,
    unlocked: boolean,
  ): HTMLButtonElement {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'kb-char-card';
    if (selected) card.classList.add('is-selected');
    if (!unlocked) card.classList.add('is-locked');
    card.disabled = !unlocked;
    card.setAttribute('data-kb-focus', 'true');
    card.setAttribute('data-kb-focus-id', `char-${ch.id}`);
    card.style.setProperty('--kb-char-color', ch.primaryColorHex);

    const top = document.createElement('div');
    top.className = 'kb-char-top';

    const avatarWrap = document.createElement('span');
    avatarWrap.className = 'kb-char-avatar';
    avatarWrap.innerHTML = getCharacterAvatarSvg(ch, 44);

    const meta = document.createElement('div');
    meta.className = 'kb-char-meta';

    const name = document.createElement('span');
    name.className = 'kb-char-name';
    name.textContent = ch.displayName;

    const wep = catalog.weapons.find((w) => w.id === ch.startingWeaponId);
    const wepCol = ELEMENT_COLORS[wep?.element ?? 'Physical'] ?? '#fbbf24';
    const weaponLine = document.createElement('div');
    weaponLine.className = 'kb-char-weapon kb-char-weapon--row';
    weaponLine.append(
      createSvgIcon(getWeaponIconSvg(ch.startingWeaponId, wepCol, 12), 'kb-inline-icon'),
      document.createTextNode(wep?.displayName ?? ch.startingWeaponId),
    );

    meta.append(name, weaponLine);
    top.append(avatarWrap, meta);

    const passive = document.createElement('div');
    if (unlocked) {
      passive.className = 'kb-char-passive';
      passive.textContent = ch.passive.name;
    } else {
      // Locked: darkened silhouette portrait, a corner padlock badge pinned to the card frame
      // (never inside the text flow) and a full-width bottom ribbon, so nothing can collide.
      passive.className = 'kb-char-lock-ribbon';
      passive.textContent = 'QUEST LOCKED';
      card.setAttribute('aria-label', `${ch.displayName} (quest locked)`);
      const lockBadge = createSvgIcon(getUiIconSvg('lock', 11), 'kb-char-lock-badge');
      lockBadge.setAttribute('aria-hidden', 'true');
      card.appendChild(lockBadge);
    }

    card.append(top, passive);
    card.addEventListener('click', () => {
      if (unlocked) this.callbacks.onSelectCharacter(ch.id);
    });
    return card;
  }

  private makeCosmeticPill(
    label: string,
    focusId: string,
    primaryHex: string,
    accentHex: string,
    selected: boolean,
    unlocked: boolean,
    onClick: () => void,
  ): HTMLButtonElement {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'kb-cosmetic-pill';
    if (selected) pill.classList.add('is-selected');
    if (!unlocked) pill.classList.add('is-locked');
    pill.disabled = !unlocked;
    pill.setAttribute('data-kb-focus', 'true');
    pill.setAttribute('data-kb-focus-id', focusId);

    const dot = document.createElement('span');
    dot.className = 'kb-cosmetic-dot';
    dot.style.background = `linear-gradient(135deg, ${primaryHex} 50%, ${accentHex} 50%)`;

    const text = document.createElement('span');
    text.textContent = label;
    pill.append(dot, text);
    pill.addEventListener('click', () => {
      if (unlocked) onClick();
    });
    return pill;
  }

  private makeChallengeRow(
    name: string,
    ruleBadges: readonly string[],
    silverMult: number,
    description: string,
    selected: boolean,
    completed: boolean,
    focusId: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kb-challenge-row';
    if (selected) btn.classList.add('is-selected');
    btn.setAttribute('data-kb-focus', 'true');
    btn.setAttribute('data-kb-focus-id', focusId);
    btn.title = description;

    const top = document.createElement('div');
    top.className = 'kb-challenge-top';

    const titleEl = document.createElement('span');
    titleEl.className = 'kb-challenge-name';
    titleEl.textContent = completed ? `${name} ✓` : name;

    const multBadge = document.createElement('span');
    multBadge.className =
      silverMult > 1 ? 'kb-challenge-mult kb-challenge-mult--boost' : 'kb-challenge-mult';
    const formattedMult = silverMult
      .toFixed(2)
      .replace(/(\.\d)0$/, '$1');
    multBadge.textContent = `${formattedMult}x SILVER`;

    top.append(titleEl, multBadge);

    const badgesWrap = document.createElement('div');
    badgesWrap.className = 'kb-chip-row';
    for (const rule of ruleBadges) {
      const b = document.createElement('span');
      b.className = 'kb-rule-badge';
      b.textContent = rule;
      badgesWrap.appendChild(b);
    }

    btn.append(top, badgesWrap);

    if (selected && description) {
      const descEl = document.createElement('div');
      descEl.className = 'kb-challenge-desc';
      descEl.textContent = description;
      btn.appendChild(descEl);
    }

    btn.addEventListener('click', onClick);
    return btn;
  }

  // --------------------------------------------------------------------------
  // 3. ENCOUNTER & DRAFT MODALS (LEVEL-UP / SHADY GUY / MICROWAVE / MOAI / SHRINE / CHEST)
  // --------------------------------------------------------------------------
  private renderDraftModal(view: MenusViewState): HTMLElement {
    const modal = document.createElement('div');
    modal.className = 'kb-panel--gothic kb-modal';

    const state = view.state;
    const offer = state?.pendingOffer;
    const source =
      offer?.source ??
      (view.phase === 'merchant'
        ? 'merchant'
        : view.phase === 'microwave'
          ? 'microwave'
          : view.phase === 'chest_open'
            ? 'chest'
            : 'level_up');

    const isMerchant = source === 'merchant' || view.phase === 'merchant';
    const isMicrowave = source === 'microwave' || view.phase === 'microwave';
    const isMoai = source === 'moai';
    const isChest = source === 'chest' || view.phase === 'chest_open';
    const isBalance =
      source === 'shrine' && Boolean(offer?.title.toUpperCase().includes('BALANCE'));
    const playerGold = state ? Math.floor(state.player.gold) : 0;

    modal.setAttribute('data-kb-encounter', source);

    const header = document.createElement('div');
    header.className = 'kb-modal-header';

    const title = document.createElement('h2');
    title.className = 'kb-modal-title';
    if (this.banishArmed) {
      title.textContent = 'SELECT AN OFFER TO BANISH';
      title.classList.add('kb-modal-title--crimson');
    } else if (offer?.title) {
      title.textContent = offer.title;
    } else if (isMerchant) {
      title.textContent = 'SHADY GUY — BLACK MARKET';
    } else if (isMicrowave) {
      title.textContent = 'MICROWAVE — ITEM CLONER';
    } else if (isMoai) {
      title.textContent = 'MOAI STATUE — ANCIENT OFFERING';
    } else if (isChest) {
      title.textContent = 'TREASURE CHEST';
    } else {
      title.textContent = 'CHOOSE AN UPGRADE';
    }

    const headerBadges = document.createElement('div');
    headerBadges.className = 'kb-header-badges';

    const choices: readonly DraftOfferChoice[] = offer?.choices ?? [];
    const hasGoldCosts =
      isMerchant || isMicrowave || choices.some((c) => c.goldCost !== undefined && c.goldCost > 0);
    if (hasGoldCosts && state) {
      const goldBadge = document.createElement('span');
      goldBadge.className = 'kb-badge kb-badge--gold';
      goldBadge.setAttribute('data-kb-player-gold', String(playerGold));
      goldBadge.append(
        createSvgIcon(getUiIconSvg('gold', 13), 'kb-badge-icon'),
        document.createTextNode(`${playerGold} GOLD`),
      );
      headerBadges.appendChild(goldBadge);
    }

    const sourceBadge = document.createElement('span');
    sourceBadge.className = 'kb-badge';
    sourceBadge.textContent = isMerchant
      ? 'SHADY GUY'
      : isMicrowave
        ? 'MICROWAVE'
        : isMoai
          ? 'MOAI SHRINE'
          : isBalance
            ? 'BALANCE SHRINE'
            : isChest
              ? 'CHEST'
              : source.replace('_', ' ').toUpperCase();
    headerBadges.appendChild(sourceBadge);
    header.append(title, headerBadges);

    const body = document.createElement('div');
    body.className = 'kb-modal-body';

    // Encounter contextual banner / warning
    if (isMicrowave) {
      const warn = document.createElement('div');
      warn.className = 'kb-encounter-warning';
      warn.textContent =
        'WARNING: Sacrifices 1 random same-tier item — explodes after max uses!';
      body.appendChild(warn);
    } else if (isMerchant) {
      const note = document.createElement('div');
      note.className = 'kb-encounter-note';
      note.textContent =
        'Spend Gold on a rare shady deal. Items you cannot afford are locked.';
      body.appendChild(note);
    } else if (isMoai) {
      const note = document.createElement('div');
      note.className = 'kb-encounter-note kb-encounter-note--cyan';
      note.textContent = 'Choose 1 relic from the ancient Moai carving.';
      body.appendChild(note);
    } else if (isBalance) {
      const note = document.createElement('div');
      note.className = 'kb-encounter-note kb-encounter-note--violet';
      note.textContent = 'Trade one stat down to amplify another permanently.';
      body.appendChild(note);
    }

    const grid = document.createElement('div');
    grid.className =
      choices.length > 3 ? 'kb-draft-grid kb-draft-grid--scroll' : 'kb-draft-grid';

    let affordableCount = 0;
    let firstFocusableAssigned = false;

    for (let i = 0; i < choices.length; i++) {
      const choice = choices[i]!;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'kb-offer-card';
      card.setAttribute('data-rarity', choice.rarity);
      card.setAttribute('data-kb-focus', 'true');
      card.setAttribute('data-kb-focus-id', `draft-choice-${choice.index}`);
      card.setAttribute('data-kb-draft-index', String(choice.index));
      if (this.banishArmed) card.classList.add('is-banish-armed');

      const goldCost = choice.goldCost ?? 0;
      const cantAfford = goldCost > 0 && state !== null && state.player.gold < goldCost;
      if (cantAfford && !this.banishArmed) {
        card.disabled = true;
        card.classList.add('is-unaffordable');
      } else {
        affordableCount += 1;
        if (!firstFocusableAssigned) {
          card.setAttribute('data-kb-focus-default', 'true');
          firstFocusableAssigned = true;
        }
      }

      // Resolve collectible SVG medallion icon & glow tint for this offer
      let medallionSvg = '';
      let medallionTint = RARITY_COLOR_HEX[choice.rarity] ?? '#f0bd4f';
      if (choice.category === 'weapon') {
        const wDef = view.catalog.weapons.find((w) => w.id === choice.refId);
        const elemCol = ELEMENT_COLORS[wDef?.element ?? 'Physical'] ?? '#f0bd4f';
        medallionTint = elemCol;
        medallionSvg = getWeaponIconSvg(choice.refId, elemCol, 44);
      } else if (choice.category === 'tome') {
        const tDef = view.catalog.tomes.find((t) => t.id === choice.refId);
        const tomeCol = tDef?.colorHex ?? '#38bdf8';
        medallionTint = tomeCol;
        medallionSvg = getTomeIconSvg(choice.refId, tomeCol, 44);
      } else if (choice.category === 'item' || choice.category === 'duplicate_item') {
        medallionSvg = getItemIconSvg(choice.refId, choice.rarity, 42);
      } else {
        medallionTint = isBalance ? '#c084fc' : '#38bdf8';
        medallionSvg = getUiIconSvg(isBalance ? 'flame' : 'bolt', 38);
      }

      const medallion = createSvgIcon(medallionSvg, 'kb-offer-medallion');
      medallion.style.setProperty('--kb-medallion-color', medallionTint);

      const main = document.createElement('div');
      main.className = 'kb-offer-main';

      // Rarity banner riding the top frame edge (Common steel → Quest crimson)
      const banner = document.createElement('span');
      banner.className = 'kb-offer-banner';
      banner.textContent = this.banishArmed ? 'BANISH' : choice.rarity.toUpperCase();

      const top = document.createElement('div');
      top.className = 'kb-offer-top';
      const tags = document.createElement('div');
      tags.className = 'kb-offer-tags';
      const ownedWeapon = state?.player.weapons.find((w) => w.weaponId === choice.refId);
      const ownedTome = state?.player.tomes.find((t) => t.tomeId === choice.refId);
      const ownedItemStacks =
        state?.player.items.find((it) => it.itemId === choice.refId)?.stacks ?? 0;
      let catLabel: string;
      let isNew = false;
      switch (choice.category) {
        case 'weapon':
          isNew = !ownedWeapon && (choice.nextLevel ?? 1) <= 1;
          catLabel = isNew ? 'NEW WEAPON' : 'WEAPON UP';
          break;
        case 'tome':
          isNew = !ownedTome && (choice.nextLevel ?? 1) <= 1;
          catLabel = isNew ? 'NEW TOME' : 'TOME UP';
          break;
        case 'item':
          isNew = ownedItemStacks <= 0;
          catLabel = isNew ? 'NEW ITEM' : 'ITEM STACK';
          break;
        case 'duplicate_item':
          catLabel = 'CLONE';
          break;
        default:
          catLabel = isBalance ? 'TRADE' : 'BLESSING';
          break;
      }
      const catTag = document.createElement('span');
      catTag.className = isNew ? 'kb-offer-tag kb-offer-tag--new' : 'kb-offer-tag';
      catTag.textContent = catLabel;
      tags.appendChild(catTag);
      if (state && this.isSynergyChoice(choice, view)) {
        const syn = document.createElement('span');
        syn.className = 'kb-offer-tag kb-offer-tag--synergy';
        syn.textContent = 'SYNERGY';
        syn.title = 'Matches the element of your current build';
        tags.appendChild(syn);
      }
      top.appendChild(tags);

      if (view.activeDevice !== 'touch') {
        const key = document.createElement('span');
        key.className = 'kb-offer-key';
        key.textContent = String(i + 1);
        key.setAttribute('aria-hidden', 'true');
        top.appendChild(key);
      }

      const name = document.createElement('div');
      name.className = 'kb-offer-name';
      name.textContent = choice.displayName;

      const diff = document.createElement('div');
      diff.className = 'kb-offer-diff';

      if (this.banishArmed) {
        diff.textContent = 'TAP / CONFIRM TO BANISH';
        diff.classList.add('is-danger');
      } else if (isMicrowave || choice.category === 'duplicate_item') {
        const ownedStacks =
          state?.player.items.find((it) => it.itemId === choice.refId)?.stacks ?? 1;
        diff.textContent = `CLONE x${ownedStacks} → x${ownedStacks + 1}`;
      } else if (choice.nextLevel !== undefined) {
        diff.textContent =
          choice.nextLevel <= 1
            ? 'UNLOCK AT LV 1'
            : `LV ${choice.nextLevel - 1} → LV ${choice.nextLevel}`;
      } else if (choice.category === 'item') {
        diff.textContent =
          ownedItemStacks > 0
            ? `STACK x${ownedItemStacks} → x${ownedItemStacks + 1}`
            : 'FIRST STACK (x1)';
      } else if (choice.category === 'stat_blessing') {
        diff.textContent = isBalance ? 'PERMANENT STAT TRADE' : 'PERMANENT BLESSING';
      } else {
        diff.textContent = '+1 STACK / BOON';
      }

      const desc = document.createElement('div');
      desc.className = 'kb-offer-desc';
      desc.textContent = choice.description;

      main.append(top, name, diff);
      const deltas = this.banishArmed ? [] : this.collectOfferDeltas(choice, view);
      if (deltas.length > 0) {
        const deltaRow = document.createElement('div');
        deltaRow.className = 'kb-offer-deltas';
        for (const d of deltas) {
          const chip = document.createElement('span');
          chip.className = d.startsWith('-') ? 'kb-offer-delta is-neg' : 'kb-offer-delta';
          chip.textContent = d;
          deltaRow.appendChild(chip);
        }
        main.appendChild(deltaRow);
      }
      main.appendChild(desc);

      // Explicit Gold price tag footer on Merchant / Microwave / paid offers
      if (choice.goldCost !== undefined) {
        const priceTag = document.createElement('div');
        priceTag.className = cantAfford
          ? 'kb-offer-price kb-offer-price--locked'
          : 'kb-offer-price';
        priceTag.textContent =
          goldCost <= 0
            ? 'FREE'
            : cantAfford
              ? `COST: ${goldCost} GOLD (LOCKED)`
              : `COST: ${goldCost} GOLD`;
        main.appendChild(priceTag);
      }

      card.append(banner, medallion, main);

      card.addEventListener('click', () => {
        if (this.banishArmed) {
          this.banishArmed = false;
          this.callbacks.onBanishDraftChoice(choice.index);
        } else if (!cantAfford) {
          this.callbacks.onSelectDraftChoice(choice.index);
        }
      });

      grid.appendChild(card);
    }

    if (choices.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'kb-encounter-note';
      empty.textContent = isMicrowave
        ? 'No eligible owned items available to clone.'
        : 'No offers available right now.';
      body.appendChild(empty);
    } else {
      body.appendChild(grid);
    }

    const footer = document.createElement('div');
    footer.className = 'kb-modal-footer';

    const actions = document.createElement('div');
    actions.className = 'kb-draft-actions';

    const rerolls = state?.rerollsLeft ?? 0;
    const skips = state?.skipsLeft ?? 0;
    const banishes = state?.banishesLeft ?? 0;

    if (isMerchant || isMicrowave) {
      if (offer?.canReroll) {
        const refreshBtn = this.makeButton(
          'REFRESH',
          'draft-reroll',
          'kb-btn--sm kb-btn--accent kb-btn--action',
          () => this.callbacks.onRerollDraft(),
          'refresh',
        );
        refreshBtn.disabled = rerolls <= 0;
        this.appendChargeBadge(refreshBtn, rerolls);
        actions.appendChild(refreshBtn);
      }

      const leaveLabel = isMerchant ? 'LEAVE SHOP' : 'LEAVE MICROWAVE';
      const leaveBtn = this.makeButton(
        leaveLabel,
        'draft-leave',
        'kb-btn--sm kb-btn--action',
        () => {
          this.banishArmed = false;
          this.callbacks.onSkipDraft();
        },
        'back',
      );
      if (!firstFocusableAssigned || affordableCount === 0) {
        leaveBtn.setAttribute('data-kb-focus-default', 'true');
      }
      actions.appendChild(leaveBtn);
    } else {
      const refreshBtn = this.makeButton(
        'REFRESH',
        'draft-reroll',
        'kb-btn--sm kb-btn--accent kb-btn--action',
        () => {
          this.banishArmed = false;
          this.callbacks.onRerollDraft();
        },
        'refresh',
      );
      refreshBtn.disabled = !offer?.canReroll || rerolls <= 0;
      this.appendChargeBadge(refreshBtn, rerolls);

      const skipBtn = this.makeButton(
        'SKIP',
        'draft-skip',
        'kb-btn--sm kb-btn--action',
        () => {
          this.banishArmed = false;
          this.callbacks.onSkipDraft();
        },
        'skip',
      );
      skipBtn.disabled = !offer?.canSkip || skips <= 0;
      this.appendChargeBadge(skipBtn, skips);

      const banishBtn = this.makeButton(
        this.banishArmed ? 'CANCEL BANISH' : 'BANISH',
        'draft-banish',
        'kb-btn--sm kb-btn--danger kb-btn--action',
        () => {
          this.banishArmed = !this.banishArmed;
          this.lastSignature = '';
          if (this.render(view)) {
            this.onRerenderCallback?.();
          }
        },
        'banish',
      );
      banishBtn.disabled = !this.banishArmed && (!offer?.canBanish || banishes <= 0);
      if (!this.banishArmed) this.appendChargeBadge(banishBtn, banishes);

      actions.append(refreshBtn, skipBtn, banishBtn);
    }

    const hint = document.createElement('div');
    hint.className = 'kb-hint-bar';
    if (view.activeDevice === 'touch') {
      hint.textContent =
        isMerchant || isMicrowave
          ? 'TAP A DEAL TO EQUIP  •  TAP LEAVE TO EXIT'
          : this.banishArmed
            ? 'TAP AN UPGRADE CARD TO BANISH IT FROM THIS RUN'
            : 'TAP AN UPGRADE CARD TO EQUIP';
    } else if (isMerchant || isMicrowave) {
      hint.textContent =
        view.activeDevice === 'gamepad'
          ? 'L-STICK / D-PAD SELECT  •  A BUY/CLONE  •  B LEAVE'
          : 'CLICK / ENTER SELECT  •  ESC LEAVE';
    } else {
      hint.textContent =
        view.activeDevice === 'gamepad'
          ? 'X REFRESH  •  Y BANISH  •  BACK SKIP'
          : '[1-3] PICK  •  [R] REFRESH  •  [B] BANISH  •  [X] SKIP';
    }

    footer.append(actions, hint);
    modal.append(header, body, footer);
    return modal;
  }

  // --------------------------------------------------------------------------
  // 4. QUESTS / UNLOCKS SCREEN (phase === 'quests')
  // --------------------------------------------------------------------------
  private renderQuestsScreen(view: MenusViewState): HTMLElement {
    const modal = document.createElement('div');
    modal.className = 'kb-panel--gothic kb-modal';

    const claimedSet = new Set(view.save.claimedQuests);
    const enriched = view.catalog.quests.map((q) => {
      const current = getQuestMetricValue(view.save, q.metricKey);
      const claimed = claimedSet.has(q.id);
      const ready = !claimed && current >= q.targetValue;
      return { quest: q, current, claimed, ready };
    });

    // Sort Ready-to-Claim first, then In-Progress, then Claimed
    enriched.sort((a, b) => {
      const rankA = a.ready ? 0 : a.claimed ? 2 : 1;
      const rankB = b.ready ? 0 : b.claimed ? 2 : 1;
      return rankA - rankB;
    });

    const readyCount = enriched.filter((e) => e.ready).length;
    const claimedCount = enriched.filter((e) => e.claimed).length;

    const header = document.createElement('div');
    header.className = 'kb-modal-header';
    const title = document.createElement('h2');
    title.className = 'kb-modal-title';
    title.append(
      createSvgIcon(getUiIconSvg('trophy', 20), 'kb-title-icon'),
      document.createTextNode('QUESTS & UNLOCKS'),
    );

    const headerBadges = document.createElement('div');
    headerBadges.className = 'kb-header-badges';
    if (readyCount > 0) {
      const readyBadge = document.createElement('span');
      readyBadge.className = 'kb-badge kb-badge--lime';
      readyBadge.textContent = `${readyCount} CLAIMABLE`;
      headerBadges.appendChild(readyBadge);
    }
    const progressBadge = document.createElement('span');
    progressBadge.className = 'kb-badge';
    progressBadge.textContent = `${claimedCount} / ${enriched.length} CLAIMED`;
    const silverBadge = document.createElement('span');
    silverBadge.className = 'kb-badge kb-badge--silver';
    silverBadge.append(
      createSvgIcon(getUiIconSvg('silver', 13), 'kb-badge-icon'),
      document.createTextNode(`${view.save.silver} SILVER`),
    );
    headerBadges.append(progressBadge, silverBadge);
    header.append(title, headerBadges);

    const body = document.createElement('div');
    body.className = 'kb-modal-body kb-modal-body--compact';

    // Category filter tabs (ALL / CLAIMABLE / IN PROGRESS / CLAIMED)
    const progressCount = enriched.length - readyCount - claimedCount;
    const filter = this.questFilter;
    const tabBar = document.createElement('div');
    tabBar.className = 'kb-tab-bar';
    tabBar.setAttribute('role', 'tablist');
    const questTabs: readonly { key: QuestFilter; label: string; count: number }[] = [
      { key: 'all', label: 'ALL', count: enriched.length },
      { key: 'ready', label: 'CLAIMABLE', count: readyCount },
      { key: 'progress', label: 'IN PROGRESS', count: progressCount },
      { key: 'claimed', label: 'CLAIMED', count: claimedCount },
    ];
    for (const t of questTabs) {
      const tabBtn = this.makeTabButton(
        t.label,
        t.count,
        `quest-tab-${t.key}`,
        filter === t.key,
        () => {
          this.questFilter = t.key;
          this.lastSignature = '';
          if (this.render(view)) this.onRerenderCallback?.();
        },
      );
      tabBar.appendChild(tabBtn);
    }
    body.appendChild(tabBar);

    const visible = enriched.filter((e) =>
      filter === 'all'
        ? true
        : filter === 'ready'
          ? e.ready
          : filter === 'claimed'
            ? e.claimed
            : !e.ready && !e.claimed,
    );

    const list = document.createElement('div');
    list.className = 'kb-quest-list';
    list.setAttribute('data-kb-quest-list', 'true');

    let defaultAssigned = false;

    for (const item of visible) {
      const { quest, current, claimed, ready } = item;
      const card = document.createElement('div');
      card.className = 'kb-quest-card';
      if (ready) card.classList.add('is-ready');
      if (claimed) card.classList.add('is-claimed');

      const main = document.createElement('div');
      main.className = 'kb-quest-main';

      const head = document.createElement('div');
      head.className = 'kb-quest-head';
      const qName = document.createElement('span');
      qName.className = 'kb-quest-name';
      qName.textContent = quest.displayName;

      const rewardBadge = document.createElement('span');
      rewardBadge.className = 'kb-badge kb-badge--silver';
      rewardBadge.textContent = `+${quest.rewardSilver} SILVER`;
      head.append(qName, rewardBadge);

      const qDesc = document.createElement('div');
      qDesc.className = 'kb-quest-desc';
      qDesc.textContent = quest.description;

      // Progress bar (current / target)
      const clampedCurrent = Math.min(quest.targetValue, Math.floor(current));
      const pct =
        quest.targetValue > 0 ? Math.min(100, (clampedCurrent / quest.targetValue) * 100) : 100;

      const barWrap = document.createElement('div');
      barWrap.className = 'kb-quest-progress-wrap';
      const barTrack = document.createElement('div');
      barTrack.className = 'kb-quest-bar';
      const barFill = document.createElement('div');
      barFill.className = claimed
        ? 'kb-quest-bar-fill is-claimed'
        : ready
          ? 'kb-quest-bar-fill is-ready'
          : 'kb-quest-bar-fill';
      barFill.style.width = `${pct.toFixed(1)}%`;
      barTrack.appendChild(barFill);

      const barLabel = document.createElement('span');
      barLabel.className = 'kb-quest-progress-text';
      barLabel.textContent = `${clampedCurrent} / ${quest.targetValue}`;
      barWrap.append(barTrack, barLabel);

      // Unlock badges
      const unlocks = resolveQuestUnlockBadges(quest, view.catalog);
      main.append(head, qDesc, barWrap);
      if (unlocks.length > 0) {
        const unlockRow = document.createElement('div');
        unlockRow.className = 'kb-chip-row';
        for (const u of unlocks) {
          const pill = document.createElement('span');
          pill.className = 'kb-unlock-pill';
          pill.textContent = `[${u.kind}] ${u.label}`;
          unlockRow.appendChild(pill);
        }
        main.appendChild(unlockRow);
      }

      // Claim button column
      const actionCol = document.createElement('div');
      actionCol.className = 'kb-quest-action';
      const claimBtn = this.makeButton(
        claimed ? 'CLAIMED ✓' : ready ? 'CLAIM' : `${Math.floor(pct)}%`,
        `quest-claim-${quest.id}`,
        ready ? 'kb-btn--sm kb-btn--primary' : 'kb-btn--sm',
        () => {
          if (ready) this.callbacks.onClaimQuest?.(quest.id);
        },
      );
      claimBtn.disabled = !ready;
      if (ready && !defaultAssigned) {
        claimBtn.setAttribute('data-kb-focus-default', 'true');
        defaultAssigned = true;
      }
      actionCol.appendChild(claimBtn);

      card.append(main, actionCol);
      list.appendChild(card);
    }

    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'kb-encounter-note';
      empty.textContent =
        enriched.length === 0
          ? 'No quests registered in catalog.'
          : filter === 'ready'
            ? 'Nothing to claim yet. Finish a milestone in a run to fill this tab.'
            : filter === 'claimed'
              ? 'No rewards claimed yet. Claimable quests show up in the CLAIMABLE tab.'
              : 'Every quest here is finished. Check the CLAIMABLE tab.';
      list.appendChild(empty);
    }

    body.appendChild(list);

    const footer = document.createElement('div');
    footer.className = 'kb-modal-footer';
    const hint = document.createElement('div');
    hint.className = 'kb-hint-bar';
    hint.textContent = 'COMPLETE MILESTONES IN RUNS TO UNLOCK FIGHTERS, ARENAS, SKINS & HATS';
    const backBtn = this.makeButton('BACK TO TITLE', 'quests-back', '', () =>
      this.callbacks.onBackToTitle(),
    );
    if (!defaultAssigned) {
      backBtn.setAttribute('data-kb-focus-default', 'true');
    }
    footer.append(hint, backBtn);

    modal.append(header, body, footer);
    return modal;
  }

  // --------------------------------------------------------------------------
  // 5. META SHOP MODAL (ALL 8 SILVER UPGRADES + LIVE PREVIEWS + REFUND)
  // --------------------------------------------------------------------------
  private renderMetaShop(view: MenusViewState): HTMLElement {
    const togglerOwned = (view.save.shopLevels.Toggler ?? 0) >= 1 || view.settings.unlockAll;
    if (this.togglerOpen && togglerOwned) {
      return this.renderPoolTogglerModal(view);
    }

    const modal = document.createElement('div');
    modal.className = 'kb-panel--gothic kb-modal kb-modal--wide';

    const header = document.createElement('div');
    header.className = 'kb-modal-header';
    const title = document.createElement('h2');
    title.className = 'kb-modal-title';
    title.append(
      createSvgIcon(getUiIconSvg('shop', 20), 'kb-title-icon'),
      document.createTextNode('META SHOP'),
    );
    const silverBadge = document.createElement('span');
    silverBadge.className = 'kb-badge kb-badge--silver';
    silverBadge.append(
      createSvgIcon(getUiIconSvg('silver', 13), 'kb-badge-icon'),
      document.createTextNode(`${view.save.silver} SILVER`),
    );
    header.append(title, silverBadge);

    const body = document.createElement('div');
    body.className = 'kb-modal-body';

    const grid = document.createElement('div');
    grid.className = 'kb-shop-grid';

    let totalSpentSilver = 0;

    for (const upg of view.catalog.shopUpgrades) {
      const rank = view.save.shopLevels[upg.id] ?? 0;
      const maxed = rank >= upg.maxRank;
      const cost = computeShopUpgradeCost(upg, rank);
      const canBuy = !maxed && view.save.silver >= cost;
      const refundVal = rank > 0 ? computeShopUpgradeCost(upg, rank - 1) : 0;
      totalSpentSilver += computeTotalUpgradeSpent(upg, rank);

      const card = document.createElement('div');
      card.className = 'kb-shop-card';
      if (maxed) card.classList.add('is-maxed');

      const cardHead = document.createElement('div');
      cardHead.className = 'kb-shop-card-head';
      const iconBox = createSvgIcon(getShopIconSvg(upg.id, 22), 'kb-shop-icon-box');
      const headText = document.createElement('div');
      headText.className = 'kb-shop-head-text';
      const name = document.createElement('div');
      name.className = 'kb-char-name';
      name.textContent = upg.displayName;
      const rankText = document.createElement('div');
      rankText.className = maxed ? 'kb-shop-rank is-maxed' : 'kb-shop-rank';
      rankText.textContent = maxed ? 'FULLY UPGRADED' : `NEXT RANK: ${cost} SILVER`;
      headText.append(name, rankText);
      cardHead.append(iconBox, headText);

      const desc = document.createElement('div');
      desc.className = 'kb-char-passive';
      desc.textContent = upg.description;

      const preview = document.createElement('div');
      preview.className = rank > 0 ? 'kb-shop-preview is-active' : 'kb-shop-preview';
      preview.textContent = formatShopEffectPreview(upg, rank);

      // Segmented level meter: exactly one segment per rank (1, 2, 6 or 20), so the meter
      // always agrees with "LV X / maxRank" — no more 10 pips for a 20-rank upgrade.
      const meter = document.createElement('div');
      meter.className = 'kb-shop-meter';
      meter.setAttribute('role', 'meter');
      meter.setAttribute('aria-valuemin', '0');
      meter.setAttribute('aria-valuemax', String(upg.maxRank));
      meter.setAttribute('aria-valuenow', String(rank));
      meter.setAttribute('data-kb-shop-meter', upg.id);
      const segs = document.createElement('div');
      segs.className = upg.maxRank > 10 ? 'kb-shop-segs is-dense' : 'kb-shop-segs';
      for (let i = 0; i < upg.maxRank; i++) {
        const seg = document.createElement('span');
        seg.className = i < rank ? 'kb-shop-seg is-filled' : 'kb-shop-seg';
        segs.appendChild(seg);
      }
      const meterLabel = document.createElement('span');
      meterLabel.className = 'kb-shop-meter-label';
      meterLabel.textContent = `LV ${Math.min(rank, upg.maxRank)} / ${upg.maxRank}`;
      meter.append(segs, meterLabel);
      const pips = meter;

      const btnRow = document.createElement('div');
      btnRow.className = 'kb-shop-actions';

      const buyBtn = this.makeButton(
        maxed ? 'MAXED' : `BUY (${cost}S)`,
        `shop-buy-${upg.id}`,
        canBuy ? 'kb-btn--sm kb-btn--primary' : 'kb-btn--sm',
        () => this.callbacks.onBuyShopUpgrade(upg.id, cost),
      );
      buyBtn.disabled = !canBuy;

      const refundBtn = this.makeButton(
        rank > 0 ? `REFUND (+${refundVal}S)` : 'REFUND',
        `shop-refund-${upg.id}`,
        'kb-btn--sm',
        () => this.callbacks.onRefundShopUpgrade?.(upg.id),
      );
      refundBtn.disabled = rank <= 0;

      btnRow.append(buyBtn, refundBtn);
      if (upg.id === 'Toggler' && togglerOwned) {
        const openTogglerBtn = this.makeButton(
          'OPEN POOL TOGGLER',
          'shop-open-toggler',
          'kb-btn--sm kb-btn--accent',
          () => {
            this.togglerOpen = true;
            this.togglerNotice = '';
            this.lastSignature = '';
            if (this.render(view)) {
              this.onRerenderCallback?.();
            }
          },
        );
        btnRow.appendChild(openTogglerBtn);
      }
      card.append(cardHead, desc, preview, pips, btnRow);
      grid.appendChild(card);
    }

    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kb-modal-footer';

    const backBtn = this.makeButton(
      'BACK TO TITLE',
      'shop-back',
      '',
      () => this.callbacks.onBackToTitle(),
      'back',
    );

    const refundAllBtn = this.makeButton(
      totalSpentSilver > 0 ? `REFUND ALL (+${totalSpentSilver} SILVER)` : 'REFUND ALL',
      'shop-refund-all',
      totalSpentSilver > 0 ? 'kb-btn--sm kb-btn--danger' : 'kb-btn--sm',
      () => {
        if (this.callbacks.onRefundAllShopUpgrades) {
          this.callbacks.onRefundAllShopUpgrades();
        } else if (this.callbacks.onRefundShopUpgrade) {
          for (const upg of view.catalog.shopUpgrades) {
            const rank = view.save.shopLevels[upg.id] ?? 0;
            for (let r = 0; r < rank; r++) {
              this.callbacks.onRefundShopUpgrade(upg.id);
            }
          }
        }
      },
    );
    refundAllBtn.disabled = totalSpentSilver <= 0;

    footer.append(backBtn, refundAllBtn);
    modal.append(header, body, footer);
    return modal;
  }

  private renderPoolTogglerModal(view: MenusViewState): HTMLElement {
    const modal = document.createElement('div');
    modal.className = 'kb-panel--gothic kb-modal kb-modal--wide';
    modal.setAttribute('data-kb-pool-toggler', 'true');

    const disabledSet = new Set(view.save.disabledPoolIds);
    const unlockAll = view.settings.unlockAll;
    const tab = this.togglerTab;

    type PoolRowItem = { id: string; name: string; sub: string; iconSvg: string };
    let entries: PoolRowItem[] = [];
    let minFloor = TOGGLER_MIN_ACTIVE_WEAPONS;

    if (tab === 'weapon') {
      minFloor = TOGGLER_MIN_ACTIVE_WEAPONS;
      entries = view.catalog.weapons
        .filter((w) => unlockAll || w.unlockedByDefault || view.save.unlockedWeapons.includes(w.id))
        .map((w) => ({
          id: w.id,
          name: w.displayName,
          sub: w.element.toUpperCase(),
          iconSvg: getWeaponIconSvg(w.id, ELEMENT_COLORS[w.element] ?? '#f5a623', 18),
        }));
    } else if (tab === 'tome') {
      minFloor = TOGGLER_MIN_ACTIVE_TOMES;
      entries = view.catalog.tomes
        .filter((t) => unlockAll || t.unlockedByDefault || view.save.unlockedTomes.includes(t.id))
        .map((t) => ({
          id: t.id,
          name: t.displayName,
          sub: t.stat,
          iconSvg: getTomeIconSvg(t.id, t.colorHex ?? '#38bdf8', 18),
        }));
    } else {
      minFloor = TOGGLER_MIN_ACTIVE_ITEMS;
      entries = view.catalog.items
        .filter(
          (it) =>
            !it.isQuestItem &&
            (unlockAll || it.unlockedByDefault || view.save.unlockedItems.includes(it.id)),
        )
        .map((it) => ({
          id: it.id,
          name: it.displayName,
          sub: it.rarity.toUpperCase(),
          iconSvg: getItemIconSvg(it.id, it.rarity, 18),
        }));
    }

    const activeCount = entries.filter((e) => !disabledSet.has(e.id)).length;
    const effectiveFloor = Math.min(minFloor, entries.length);

    const header = document.createElement('div');
    header.className = 'kb-modal-header';
    const title = document.createElement('h2');
    title.className = 'kb-modal-title';
    title.append(
      createSvgIcon(getShopIconSvg('Toggler', 20), 'kb-title-icon'),
      document.createTextNode('POOL TOGGLER'),
    );
    const countBadge = document.createElement('span');
    countBadge.className = 'kb-badge kb-badge--cyan';
    countBadge.textContent = `ACTIVE ${activeCount}/${entries.length} • MIN ${effectiveFloor}`;
    header.append(title, countBadge);

    const body = document.createElement('div');
    body.className = 'kb-modal-body';

    const tabBar = document.createElement('div');
    tabBar.className = 'kb-tab-bar';
    tabBar.setAttribute('role', 'tablist');
    const tabs: readonly { key: 'weapon' | 'tome' | 'item'; label: string }[] = [
      { key: 'weapon', label: 'WEAPONS' },
      { key: 'tome', label: 'TOMES' },
      { key: 'item', label: 'ITEMS' },
    ];
    for (const t of tabs) {
      const btn = this.makeTabButton(
        t.label,
        t.key === tab ? activeCount : null,
        `toggler-tab-${t.key}`,
        tab === t.key,
        () => {
          this.togglerTab = t.key;
          this.togglerNotice = '';
          this.lastSignature = '';
          if (this.render(view)) {
            this.onRerenderCallback?.();
          }
        },
      );
      if (tab === t.key) {
        btn.setAttribute('data-kb-focus-default', 'true');
      }
      tabBar.appendChild(btn);
    }
    body.appendChild(tabBar);

    if (this.togglerNotice) {
      const notice = document.createElement('div');
      notice.className = 'kb-hint-bar kb-toggler-notice';
      notice.textContent = this.togglerNotice;
      body.appendChild(notice);
    }

    const listGrid = document.createElement('div');
    listGrid.className = 'kb-shop-grid kb-toggler-grid';

    for (const entry of entries) {
      const isEnabled = !disabledSet.has(entry.id);
      const rowBtn = this.makeButton(
        `${entry.name} [${isEnabled ? 'ON' : 'OFF'}]`,
        `toggler-entry-${entry.id}`,
        isEnabled ? 'kb-btn--sm kb-btn--primary' : 'kb-btn--sm',
        () => {
          const ok = this.callbacks.onTogglePoolEntry?.(entry.id, tab);
          if (ok === false) {
            this.togglerNotice = `CANNOT DISABLE — MINIMUM ${effectiveFloor} ACTIVE ${tab.toUpperCase()}S REQUIRED!`;
            this.lastSignature = '';
            if (this.render(view)) {
              this.onRerenderCallback?.();
            }
          } else {
            this.togglerNotice = '';
          }
        },
      );
      rowBtn.setAttribute('data-kb-toggler-id', entry.id);
      rowBtn.setAttribute('data-kb-toggler-enabled', String(isEnabled));
      rowBtn.classList.add('kb-toggler-row');
      rowBtn.setAttribute('aria-pressed', String(isEnabled));
      rowBtn.replaceChildren();

      const left = document.createElement('span');
      left.className = 'kb-toggler-row-name';
      left.append(createSvgIcon(entry.iconSvg, 'kb-badge-icon'), document.createTextNode(entry.name));

      const right = document.createElement('span');
      right.className = 'kb-toggler-row-state';
      right.textContent = isEnabled ? 'ON' : 'OFF';

      rowBtn.append(left, right);
      listGrid.appendChild(rowBtn);
    }
    body.appendChild(listGrid);

    const footer = document.createElement('div');
    footer.className = 'kb-modal-footer';

    const backBtn = this.makeButton(
      'BACK TO SHOP',
      'toggler-back',
      '',
      () => {
        this.togglerOpen = false;
        this.togglerNotice = '';
        this.lastSignature = '';
        if (this.render(view)) {
          this.onRerenderCallback?.();
        }
      },
      'back',
    );

    const resetBtn = this.makeButton(
      'ENABLE ALL IN TAB',
      'toggler-reset-tab',
      'kb-btn--sm kb-btn--accent',
      () => {
        this.togglerNotice = '';
        this.callbacks.onResetPoolCategory?.(tab);
      },
    );

    footer.append(backBtn, resetBtn);
    modal.append(header, body, footer);
    return modal;
  }

  // --------------------------------------------------------------------------
  // 6. PAUSE MENU (WITH BOOMBOX TRACK SELECTOR)
  // --------------------------------------------------------------------------
  private renderPauseMenu(view: MenusViewState): HTMLElement {
    const modal = document.createElement('div');
    modal.className = view.state
      ? 'kb-panel--gothic kb-modal kb-modal--pause'
      : 'kb-panel--gothic kb-modal kb-modal--narrow';

    const header = document.createElement('div');
    header.className = 'kb-modal-header';
    const title = document.createElement('h2');
    title.className = 'kb-modal-title';
    title.append(
      createSvgIcon(getUiIconSvg('pause', 19), 'kb-title-icon'),
      document.createTextNode('PAUSED'),
    );
    const stageBadge = document.createElement('span');
    stageBadge.className = 'kb-badge';
    stageBadge.textContent = view.state
      ? `${shortMapName(view.state.mapId)} T${view.state.mapTier} • LV ${view.state.player.level}`
      : 'IN RUN';
    header.append(title, stageBadge);

    const body = document.createElement('div');
    body.className = view.state ? 'kb-modal-body kb-pause-body' : 'kb-modal-body';

    // Right-hand side dock: run tiles, boombox, and the resume / exit actions
    const side = document.createElement('div');
    side.className = 'kb-pause-side';

    if (view.state) {
      body.appendChild(this.renderBuildInspector(view.state, view.catalog));
      const mini = document.createElement('div');
      mini.className = 'kb-pause-tiles';
      mini.append(
        this.makeSummaryTile('TIME', formatClock(view.state.simTimeSec)),
        this.makeSummaryTile('LEVEL', String(view.state.player.level)),
        this.makeSummaryTile('KILLS', String(view.state.player.kills)),
        this.makeSummaryTile('GOLD', String(Math.floor(view.state.player.gold))),
      );
      side.appendChild(mini);
    }

    // Boombox Track Selector right inside Pause Menu
    side.appendChild(this.renderBoomboxRow(view, 'pause-boombox'));

    const nav = document.createElement('div');
    nav.className = 'kb-title-nav kb-pause-nav';
    const resumeBtn = this.makeButton(
      'RESUME',
      'pause-resume',
      'kb-btn--primary kb-btn--resume',
      () => this.callbacks.onResume(),
      'play',
    );
    resumeBtn.setAttribute('data-kb-focus-default', 'true');
    nav.append(
      resumeBtn,
      this.makeButton(
        'OPTIONS',
        'pause-options',
        '',
        () => this.callbacks.onOpenOptions(),
        'settings',
      ),
      this.makeButton(
        'RESTART RUN',
        'pause-restart',
        '',
        () => this.callbacks.onRestartRun(),
        'refresh',
      ),
      this.makeButton(
        'ABANDON TO TITLE',
        'pause-abandon',
        'kb-btn--danger',
        () => this.callbacks.onAbandonRun(),
        'back',
      ),
    );
    side.appendChild(nav);
    body.appendChild(side);

    modal.append(header, body);
    return modal;
  }

  /**
   * Pause-screen Current Build Inspector: equipped weapons & tomes with levels, collected
   * items with stack counts, and the key live combat stats, all read from the paused SimState.
   */
  private renderBuildInspector(
    state: Readonly<SimState>,
    catalog: Readonly<GameCatalog>,
  ): HTMLElement {
    const wrap = document.createElement('div');
    wrap.className = 'kb-build-inspector';
    wrap.setAttribute('data-kb-build-inspector', 'true');
    const p = state.player;
    const st = p.stats;

    const section = (label: string, count: string | null): [HTMLDivElement, HTMLDivElement] => {
      const sec = document.createElement('div');
      sec.className = 'kb-build-sec';
      const head = document.createElement('div');
      head.className = 'kb-section-label';
      head.textContent = count ? `${label} (${count})` : label;
      const grid = document.createElement('div');
      grid.className = 'kb-build-grid';
      sec.append(head, grid);
      wrap.appendChild(sec);
      return [sec, grid];
    };

    const makeSlot = (
      iconSvg: string,
      name: string,
      badge: string,
      tint: string,
      extraClass = '',
    ): HTMLDivElement => {
      const slot = document.createElement('div');
      slot.className = extraClass ? `kb-build-slot ${extraClass}` : 'kb-build-slot';
      slot.style.setProperty('--kb-slot-tint', tint);
      slot.title = name;
      const n = document.createElement('span');
      n.className = 'kb-build-slot-name';
      n.textContent = name;
      const b = document.createElement('span');
      b.className = 'kb-build-slot-badge';
      b.textContent = badge;
      slot.append(createSvgIcon(iconSvg, 'kb-build-slot-icon'), n, b);
      return slot;
    };

    const empty = (text: string): HTMLDivElement => {
      const e = document.createElement('div');
      e.className = 'kb-build-empty';
      e.textContent = text;
      return e;
    };

    // Weapons
    const [, wGrid] = section('WEAPONS', String(p.weapons.length));
    for (const w of p.weapons) {
      const def = catalog.weapons.find((d) => d.id === w.weaponId);
      const col = ELEMENT_COLORS[def?.element ?? 'Physical'] ?? '#fbbf24';
      wGrid.appendChild(
        makeSlot(
          getWeaponIconSvg(w.weaponId, col, 18),
          def?.displayName ?? w.weaponId,
          w.stolenByPylonId !== null ? 'STOLEN' : `LV ${w.level}`,
          col,
          w.stolenByPylonId !== null ? 'is-stolen' : '',
        ),
      );
    }
    if (p.weapons.length === 0) wGrid.appendChild(empty('No weapons equipped.'));

    // Tomes
    const [, tGrid] = section('TOMES', String(p.tomes.length));
    for (const t of p.tomes) {
      const def = catalog.tomes.find((d) => d.id === t.tomeId);
      const col = def?.colorHex ?? '#38bdf8';
      tGrid.appendChild(
        makeSlot(getTomeIconSvg(t.tomeId, col, 18), def?.displayName ?? t.tomeId, `LV ${t.level}`, col),
      );
    }
    if (p.tomes.length === 0) tGrid.appendChild(empty('No tomes yet. Level up to draft one.'));

    // Items
    const totalStacks = p.items.reduce((sum, it) => sum + it.stacks, 0);
    const [, iGrid] = section('ITEMS', `${p.items.length} • ${totalStacks} STACKS`);
    iGrid.classList.add('kb-build-grid--items');
    for (const it of p.items) {
      const def = catalog.items.find((d) => d.id === it.itemId);
      const rarity = def?.rarity ?? 'Common';
      iGrid.appendChild(
        makeSlot(
          getItemIconSvg(it.itemId, rarity, 18),
          def?.displayName ?? it.itemId,
          `x${it.stacks}`,
          RARITY_COLOR_HEX[rarity] ?? '#d6cbb8',
        ),
      );
    }
    if (p.items.length === 0) iGrid.appendChild(empty('No items yet. Open chests to collect some.'));

    // Live combat stats (4 x 2)
    const statSec = document.createElement('div');
    statSec.className = 'kb-build-sec';
    const statHead = document.createElement('div');
    statHead.className = 'kb-section-label';
    statHead.textContent = 'COMBAT STATS';
    const statGrid = document.createElement('div');
    statGrid.className = 'kb-build-stats';
    const pct = (v: number): string => `${Math.round(v * 100)}%`;
    const mult = (v: number): string => `x${v.toFixed(2)}`;
    const armorDr = Math.min(0.85, Math.max(0, st.Armor / (st.Armor + 1)));
    const stats: readonly [string, string, string][] = [
      ['HP', `${Math.ceil(p.hp)}/${Math.ceil(p.maxHp)}`, 'hp'],
      ['ARMOR', `${pct(armorDr)} DR`, 'armor'],
      ['MOVE SPEED', pct(st.MoveSpeed), 'speed'],
      ['DAMAGE', mult(st.DamageMultiplier), 'dmg'],
      ['ATTACK SPEED', mult(st.AttackSpeed), 'atk'],
      ['CRIT', pct(st.CritChance), 'crit'],
      ['LUCK', `${st.Luck >= 0 ? '+' : ''}${pct(st.Luck)}`, 'luck'],
      ['PICKUP', `${st.PickupRange.toFixed(1)}m`, 'pickup'],
    ];
    for (const [label, val, key] of stats) {
      const cell = document.createElement('div');
      cell.className = 'kb-build-stat';
      cell.setAttribute('data-kb-stat', key);
      const l = document.createElement('span');
      l.className = 'kb-build-stat-label';
      l.textContent = label;
      const v = document.createElement('span');
      v.className = 'kb-build-stat-val';
      v.textContent = val;
      cell.append(l, v);
      statGrid.appendChild(cell);
    }
    statSec.append(statHead, statGrid);
    wrap.insertBefore(statSec, wrap.firstChild);

    return wrap;
  }

  // --------------------------------------------------------------------------
  // 7. OPTIONS MODAL (WITH BOOMBOX TRACK SELECTOR)
  // --------------------------------------------------------------------------
  private renderOptionsModal(view: MenusViewState): HTMLElement {
    const s = view.settings;
    const modal = document.createElement('div');
    modal.className = 'kb-panel--gothic kb-modal kb-modal--wide';

    const header = document.createElement('div');
    header.className = 'kb-modal-header';
    const title = document.createElement('h2');
    title.className = 'kb-modal-title';
    title.append(
      createSvgIcon(getUiIconSvg('settings', 20), 'kb-title-icon'),
      document.createTextNode('OPTIONS & CALIBRATION'),
    );
    const gpBadge = document.createElement('span');
    gpBadge.className = 'kb-badge kb-badge--cyan';
    gpBadge.append(
      createSvgIcon(getUiIconSvg('gamepad', 13), 'kb-badge-icon'),
      document.createTextNode(
        view.gamepadConnected
          ? `CONNECTED: ${profileLabel(view.gamepadProfile)}`
          : 'NO GAMEPAD',
      ),
    );
    header.append(title, gpBadge);

    const body = document.createElement('div');
    body.className = 'kb-modal-body';

    const grid = document.createElement('div');
    grid.className = 'kb-options-grid';

    // Section A: Display & Graphics
    const displaySec = document.createElement('div');
    displaySec.className = 'kb-options-section';
    const dispLabel = document.createElement('div');
    dispLabel.className = 'kb-section-label';
    dispLabel.textContent = 'VIDEO, CAMERA & RENDERING';
    displaySec.appendChild(dispLabel);

    const fpsOptions: readonly { value: FpsCap; label: string }[] = [
      { value: 30, label: '30 FPS' },
      { value: 60, label: '60 FPS' },
      { value: 90, label: '90 FPS' },
      { value: 120, label: '120 FPS' },
      { value: 0, label: 'UNLIMITED' },
    ];
    displaySec.appendChild(
      this.makeCycleRow('FPS CAP', 'opt-fps-cap', fpsOptions, s.fpsCap, (fpsCap) =>
        this.callbacks.onUpdateSettings({ fpsCap }),
      ),
    );

    displaySec.appendChild(
      this.makeToggleRow(
        'CLASSIC 50 HZ SNAP',
        'opt-50hz-snap',
        s.classic50HzSnap,
        (classic50HzSnap) => this.callbacks.onUpdateSettings({ classic50HzSnap }),
      ),
    );

    displaySec.appendChild(
      this.makeSliderRow(
        'FIELD OF VIEW',
        'opt-fov',
        FOV_MIN,
        FOV_MAX,
        5,
        s.fov,
        (v) => `${Math.round(v)}°`,
        (fov) => this.callbacks.onUpdateSettings({ fov }),
      ),
    );

    displaySec.appendChild(
      this.makeCycleRow(
        'CAMERA VIEW',
        'opt-camera-mode',
        [
          { value: 'third' as const, label: '3RD PERSON' },
          { value: 'first' as const, label: '1ST PERSON' },
        ],
        s.cameraMode,
        (cameraMode) => this.callbacks.onUpdateSettings({ cameraMode }),
      ),
    );

    displaySec.appendChild(
      this.makeToggleRow('INK OUTLINES', 'opt-outlines', s.outlineEnabled, (outlineEnabled) =>
        this.callbacks.onUpdateSettings({ outlineEnabled }),
      ),
    );

    displaySec.appendChild(
      this.makeCycleRow(
        'CEL BANDS',
        'opt-cel-bands',
        [
          { value: 2 as const, label: '2 BANDS' },
          { value: 3 as const, label: '3 BANDS' },
        ],
        s.celBands,
        (celBands) => this.callbacks.onUpdateSettings({ celBands }),
      ),
    );

    const grassOpts: readonly { value: GrassQuality; label: string }[] = [
      { value: 'low', label: 'LOW' },
      { value: 'med', label: 'MED' },
      { value: 'high', label: 'HIGH' },
    ];
    displaySec.appendChild(
      this.makeCycleRow('GRASS QUALITY', 'opt-grass', grassOpts, s.grassQuality, (grassQuality) =>
        this.callbacks.onUpdateSettings({ grassQuality }),
      ),
    );

    displaySec.appendChild(
      this.makeToggleRow('SHOW FPS COUNTER', 'opt-show-fps', s.showFpsCounter, (showFpsCounter) =>
        this.callbacks.onUpdateSettings({ showFpsCounter }),
      ),
    );

    // Section B: Audio, Boombox, Controls & Gamepad Calibration
    const ctrlSec = document.createElement('div');
    ctrlSec.className = 'kb-options-section';
    const ctrlLabel = document.createElement('div');
    ctrlLabel.className = 'kb-section-label';
    ctrlLabel.textContent = 'AUDIO & GAMEPLAY';
    ctrlSec.appendChild(ctrlLabel);

    ctrlSec.appendChild(
      this.makeSliderRow(
        'AUDIO MASTER',
        'opt-audio-master',
        0,
        1,
        0.05,
        s.audioMaster,
        (v) => `${Math.round(v * 100)}%`,
        (audioMaster) => this.callbacks.onUpdateSettings({ audioMaster }),
      ),
    );

    ctrlSec.appendChild(
      this.makeSliderRow(
        'AUDIO MUSIC',
        'opt-audio-music',
        0,
        1,
        0.05,
        s.audioMusic,
        (v) => `${Math.round(v * 100)}%`,
        (audioMusic) => this.callbacks.onUpdateSettings({ audioMusic }),
      ),
    );

    ctrlSec.appendChild(
      this.makeSliderRow(
        'AUDIO SFX',
        'opt-audio-sfx',
        0,
        1,
        0.05,
        s.audioSfx,
        (v) => `${Math.round(v * 100)}%`,
        (audioSfx) => this.callbacks.onUpdateSettings({ audioSfx }),
      ),
    );

    ctrlSec.appendChild(
      this.makeToggleRow('MUTE AUDIO', 'opt-audio-mute', s.audioMuted, (audioMuted) =>
        this.callbacks.onUpdateSettings({ audioMuted }),
      ),
    );

    // Boombox Track Selector in Options
    ctrlSec.appendChild(this.renderBoomboxRow(view, 'opt-boombox'));

    // Section C: Mouse, Gamepad & Content
    const inputSec = document.createElement('div');
    inputSec.className = 'kb-options-section';
    const inputLabel = document.createElement('div');
    inputLabel.className = 'kb-section-label';
    inputLabel.textContent = 'MOUSE & GAMEPAD';
    inputSec.appendChild(inputLabel);

    inputSec.appendChild(
      this.makeSliderRow(
        'MOUSE SENSITIVITY',
        'opt-mouse-sens',
        0.2,
        3.0,
        0.1,
        s.mouseSensitivity,
        (v) => `${v.toFixed(1)}x`,
        (mouseSensitivity) => this.callbacks.onUpdateSettings({ mouseSensitivity }),
      ),
    );

    inputSec.appendChild(
      this.makeToggleRow('INVERT MOUSE Y', 'opt-mouse-invert', s.invertMouseY, (invertMouseY) =>
        this.callbacks.onUpdateSettings({ invertMouseY }),
      ),
    );

    ctrlSec.appendChild(
      this.makeToggleRow(
        'AUTO-FIRE AIM WEAPONS',
        'opt-auto-fire-aim',
        s.autoFireAimWeapons,
        (autoFireAimWeapons) => this.callbacks.onUpdateSettings({ autoFireAimWeapons }),
      ),
    );

    inputSec.appendChild(
      this.makeSliderRow(
        'GAMEPAD SENSITIVITY',
        'opt-gp-sens',
        0.2,
        3.0,
        0.1,
        s.gamepad.sensitivityX,
        (v) => `${v.toFixed(1)}x`,
        (val) =>
          this.callbacks.onUpdateSettings({
            gamepad: { ...s.gamepad, sensitivityX: val, sensitivityY: val },
          }),
      ),
    );

    inputSec.appendChild(
      this.makeSliderRow(
        'GAMEPAD DEADZONE',
        'opt-gp-deadzone',
        0.05,
        0.4,
        0.01,
        s.gamepad.deadzone,
        (v) => v.toFixed(2),
        (deadzone) =>
          this.callbacks.onUpdateSettings({
            gamepad: { ...s.gamepad, deadzone },
          }),
      ),
    );

    inputSec.appendChild(
      this.makeToggleRow('GAMEPAD INVERT Y', 'opt-gp-invert', s.gamepad.invertY, (invertY) =>
        this.callbacks.onUpdateSettings({
          gamepad: { ...s.gamepad, invertY },
        }),
      ),
    );

    inputSec.appendChild(
      this.makeToggleRow('GAMEPAD RUMBLE', 'opt-gp-rumble', s.gamepad.vibration, (vibration) =>
        this.callbacks.onUpdateSettings({
          gamepad: { ...s.gamepad, vibration },
        }),
      ),
    );

    // Recalibrate sticks row
    const recalRow = document.createElement('div');
    recalRow.className = 'kb-opt-row';
    const recalLbl = document.createElement('span');
    recalLbl.className = 'kb-opt-label';
    recalLbl.textContent = this.calibrationMessage
      ? `STICK CALIBRATION (${this.calibrationMessage})`
      : 'STICK DRIFT CALIBRATION';
    const recalBtn = this.makeButton(
      'RECALIBRATE STICKS',
      'opt-recalibrate',
      'kb-btn--sm kb-btn--accent',
      () => {
        const ok = this.callbacks.onRecalibrateGamepad();
        this.calibrationMessage = ok ? 'CALIBRATED!' : 'NO PAD FOUND';
        this.lastSignature = '';
        if (this.render(view)) {
          this.onRerenderCallback?.();
        }
      },
    );
    recalRow.append(recalLbl, recalBtn);
    inputSec.appendChild(recalRow);

    ctrlSec.appendChild(
      this.makeToggleRow('UNLOCK ALL CONTENT', 'opt-unlock-all', s.unlockAll, (unlockAll) =>
        this.callbacks.onUpdateSettings({ unlockAll }),
      ),
    );

    grid.append(displaySec, ctrlSec, inputSec);
    body.appendChild(grid);

    const footer = document.createElement('div');
    footer.className = 'kb-modal-footer';
    const hint = document.createElement('div');
    hint.className = 'kb-hint-bar';
    hint.textContent = 'USE LEFT / RIGHT TO ADJUST FOCUSED SLIDERS, OPTIONS & BOOMBOX';
    const backBtn = this.makeButton('BACK', 'options-back', 'kb-btn--primary', () => {
      this.calibrationMessage = '';
      this.callbacks.onCloseOptions();
    });
    footer.append(hint, backBtn);

    modal.append(header, body, footer);
    return modal;
  }

  private makeToggleRow(
    label: string,
    focusId: string,
    checked: boolean,
    onChange: (next: boolean) => void,
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'kb-opt-row';
    const lbl = document.createElement('span');
    lbl.className = 'kb-opt-label';
    lbl.textContent = label;
    const btn = this.makeButton(
      checked ? 'ON' : 'OFF',
      focusId,
      checked ? 'kb-btn--sm kb-btn--primary' : 'kb-btn--sm',
      () => onChange(!checked),
    );
    btn.setAttribute('data-kb-stepper', 'toggle');
    row.append(lbl, btn);
    return row;
  }

  private makeCycleRow<T>(
    label: string,
    focusId: string,
    options: readonly { value: T; label: string }[],
    current: T,
    onChange: (next: T) => void,
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'kb-opt-row';
    const lbl = document.createElement('span');
    lbl.className = 'kb-opt-label';
    lbl.textContent = label;

    const idx = Math.max(
      0,
      options.findIndex((o) => o.value === current),
    );
    const active = options[idx] ?? options[0];

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kb-btn kb-btn--sm kb-btn--cycle';
    btn.textContent = `< ${active.label} >`;
    btn.setAttribute('data-kb-focus', 'true');
    btn.setAttribute('data-kb-focus-id', focusId);
    btn.setAttribute('data-kb-stepper', 'cycle');

    btn.addEventListener('click', (ev: MouseEvent) => {
      let delta = 1;
      if (ev.clientX > 0) {
        const rect = btn.getBoundingClientRect();
        if (rect.width > 0 && ev.clientX - rect.left < rect.width * 0.32) {
          delta = -1;
        }
      }
      const nextIdx = (idx + delta + options.length) % options.length;
      onChange(options[nextIdx].value);
    });
    btn.addEventListener('kb-step', ((ev: CustomEvent<{ delta: number }>) => {
      const delta = ev.detail?.delta ?? 1;
      const nextIdx = (idx + delta + options.length) % options.length;
      onChange(options[nextIdx].value);
    }) as EventListener);

    row.append(lbl, btn);
    return row;
  }

  private makeSliderRow(
    label: string,
    focusId: string,
    min: number,
    max: number,
    step: number,
    value: number,
    format: (v: number) => string,
    onChange: (v: number) => void,
  ): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'kb-opt-row';
    const lbl = document.createElement('span');
    lbl.className = 'kb-opt-label';
    lbl.textContent = label;

    const ctrl = document.createElement('div');
    ctrl.className = 'kb-opt-control';

    const input = document.createElement('input');
    input.type = 'range';
    input.className = 'kb-range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.setAttribute('data-kb-focus', 'true');
    input.setAttribute('data-kb-focus-id', focusId);
    input.setAttribute('data-kb-slider', 'true');

    const valSpan = document.createElement('span');
    valSpan.className = 'kb-opt-val';
    valSpan.textContent = format(value);

    input.addEventListener('input', () => {
      const num = Number(input.value);
      valSpan.textContent = format(num);
      onChange(num);
    });

    ctrl.append(input, valSpan);
    row.append(lbl, ctrl);
    return row;
  }

  // --------------------------------------------------------------------------
  // 8. VICTORY & GAME OVER SUMMARY SCREENS
  // --------------------------------------------------------------------------
  private renderSummaryScreen(view: MenusViewState): HTMLElement {
    const isVictory = view.phase === 'victory';
    const state = view.state;
    const modal = document.createElement('div');
    modal.className = 'kb-panel--gothic kb-modal';

    const header = document.createElement('div');
    header.className = 'kb-modal-header';
    const title = document.createElement('h2');
    title.className = isVictory ? 'kb-modal-title' : 'kb-modal-title kb-modal-title--crimson';
    title.append(
      createSvgIcon(getUiIconSvg(isVictory ? 'crown' : 'skull', 22), 'kb-title-icon'),
      document.createTextNode(isVictory ? 'VICTORY!' : 'GAME OVER — BONKED'),
    );
    const charBadge = document.createElement('span');
    charBadge.className = 'kb-badge';
    charBadge.textContent = state
      ? `${state.characterId.toUpperCase()} • ${shortMapName(state.mapId)} T${state.mapTier}`
      : 'RUN SUMMARY';
    header.append(title, charBadge);

    const body = document.createElement('div');
    body.className = 'kb-modal-body kb-modal-body--compact';
    modal.classList.add('kb-modal--summary');
    modal.setAttribute('data-kb-outcome', isVictory ? 'victory' : 'game_over');

    // Balanced 4 x 2 run-summary board (always exactly 8 tiles)
    const statsGrid = document.createElement('div');
    statsGrid.className = 'kb-summary-board';
    if (state) {
      statsGrid.append(
        this.makeSummaryTile('TIME', formatClock(state.simTimeSec)),
        this.makeSummaryTile('LEVEL', String(state.player.level)),
        this.makeSummaryTile('KILLS', String(state.summary.enemiesKilled || state.player.kills)),
        this.makeSummaryTile(
          'ELITES / BOSSES',
          `${state.summary.elitesKilled} / ${state.summary.bossesKilled}`,
        ),
        this.makeSummaryTile('HIGHEST HIT', formatDmg(state.summary.highestSingleHit)),
        this.makeSummaryTile('TOP SPEED', `${state.summary.topSpeedReached.toFixed(1)} m/s`),
        this.makeSummaryTile('MAX BHOP', `x${state.summary.longestBhopStreak}`),
        this.makeSummaryTile(
          'CRITS / BONKERS',
          `${state.summary.critsLanded} / ${state.summary.bonkersLanded}`,
        ),
      );
      body.appendChild(statsGrid);

      // Rewards callout strip: silver earned + quests now ready to claim
      const claimedSet = new Set(view.save.claimedQuests);
      let readyQuests = 0;
      for (const q of view.catalog.quests) {
        if (!claimedSet.has(q.id) && getQuestMetricValue(view.save, q.metricKey) >= q.targetValue) {
          readyQuests += 1;
        }
      }
      const rewards = document.createElement('div');
      rewards.className = 'kb-summary-rewards';
      const silverCallout = document.createElement('div');
      silverCallout.className = 'kb-reward-callout kb-reward-callout--silver';
      silverCallout.append(
        createSvgIcon(getUiIconSvg('silver', 22), 'kb-reward-icon'),
        this.makeRewardText(`+${state.player.silverEarned}`, 'SILVER EARNED'),
      );
      const questCallout = document.createElement('div');
      questCallout.className =
        readyQuests > 0 ? 'kb-reward-callout kb-reward-callout--quest' : 'kb-reward-callout';
      questCallout.append(
        createSvgIcon(getUiIconSvg('trophy', 22), 'kb-reward-icon'),
        this.makeRewardText(
          String(readyQuests),
          readyQuests === 1 ? 'QUEST READY TO CLAIM' : 'QUESTS READY TO CLAIM',
        ),
      );
      rewards.append(silverCallout, questCallout);
      body.appendChild(rewards);
    }

    // Per-Weapon Damage Breakdown
    const dmgHeading = document.createElement('div');
    dmgHeading.className = 'kb-section-label';
    dmgHeading.textContent = 'PER-WEAPON DAMAGE BREAKDOWN';
    const dmgList = document.createElement('div');
    dmgList.className = 'kb-dmg-list';

    if (state && state.player.weapons.length > 0) {
      const sorted = [...state.player.weapons].sort((a, b) => b.totalDamage - a.totalDamage);
      const totalDmg = Math.max(
        1,
        sorted.reduce((sum, w) => sum + Math.max(0, w.totalDamage), 0),
      );
      for (const slot of sorted) {
        const def = view.catalog.weapons.find((w) => w.id === slot.weaponId);
        const elemCol = ELEMENT_COLORS[def?.element ?? 'Physical'] ?? '#fbbf24';
        const pct = Math.min(100, (Math.max(0, slot.totalDamage) / totalDmg) * 100);
        const row = document.createElement('div');
        row.className = 'kb-dmg-row';

        const head = document.createElement('div');
        head.className = 'kb-dmg-row-head';
        const left = document.createElement('span');
        left.className = 'kb-dmg-weapon-name';
        left.append(
          createSvgIcon(getWeaponIconSvg(slot.weaponId, elemCol, 16), 'kb-inline-icon'),
          document.createTextNode(`${def?.displayName ?? slot.weaponId} (LV ${slot.level})`),
        );
        const right = document.createElement('span');
        right.className = 'kb-dmg-weapon-val';
        right.textContent = `${formatDmg(slot.totalDamage)} DMG (${pct.toFixed(0)}%) • ${slot.kills} KILLS`;
        head.append(left, right);

        const barBg = document.createElement('div');
        barBg.className = 'kb-dmg-bar-bg';
        const barFill = document.createElement('div');
        barFill.className = 'kb-dmg-bar-fill';
        barFill.style.width = `${pct.toFixed(1)}%`;
        barBg.appendChild(barFill);

        row.append(head, barBg);
        dmgList.appendChild(row);
      }
    } else {
      const empty = document.createElement('div');
      empty.className = 'kb-offer-desc';
      empty.textContent = 'No weapon damage recorded.';
      dmgList.appendChild(empty);
    }

    body.append(dmgHeading, dmgList);

    const footer = document.createElement('div');
    footer.className = 'kb-modal-footer kb-summary-footer';
    const replayBtn = this.makeButton(
      'RETRY',
      'summary-replay',
      'kb-btn--primary kb-btn--retry',
      () => this.callbacks.onRestartRun(),
      'play',
    );
    replayBtn.setAttribute('data-kb-focus-default', 'true');
    const secondary = document.createElement('div');
    secondary.className = 'kb-summary-secondary';
    secondary.append(
      this.makeButton(
        'TITLE',
        'summary-title',
        '',
        () => this.callbacks.onBackToTitle(),
        'back',
      ),
      this.makeButton(
        'FIGHTER SELECT',
        'summary-fighters',
        '',
        () => {
          // Rebuild the title preview backdrop first, then land on Fighter & Arena select.
          this.callbacks.onBackToTitle();
          this.callbacks.onOpenCharacters();
        },
        'fighters',
      ),
      this.makeButton('META SHOP', 'summary-shop', '', () => this.callbacks.onOpenShop(), 'shop'),
    );
    footer.append(secondary, replayBtn);

    modal.append(header, body, footer);
    return modal;
  }

  /** Category tab pill with a live count chip (Quests filters, Pool Toggler tabs). */
  private makeTabButton(
    label: string,
    count: number | null,
    focusId: string,
    active: boolean,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = this.makeButton(label, focusId, active ? 'kb-tab is-active' : 'kb-tab', onClick);
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(active));
    if (count !== null) {
      const c = document.createElement('span');
      c.className = 'kb-tab-count';
      c.textContent = String(count);
      btn.appendChild(c);
    }
    return btn;
  }

  /** Small round remaining-charge counter riding the right edge of a draft action pill. */
  private appendChargeBadge(btn: HTMLButtonElement, charges: number): void {
    const badge = document.createElement('span');
    badge.className = charges > 0 ? 'kb-charge' : 'kb-charge is-empty';
    badge.textContent = String(Math.max(0, charges));
    badge.setAttribute('aria-label', `${Math.max(0, charges)} left`);
    btn.appendChild(badge);
  }

  /** Element synergy: offered weapon/tome element matches an owned element tome/weapon. */
  private isSynergyChoice(choice: DraftOfferChoice, view: MenusViewState): boolean {
    const player = view.state?.player;
    if (!player) return false;
    const elementTomeStat = (el: string): string => `${el}DamageMultiplier`;
    if (choice.category === 'weapon') {
      const el = view.catalog.weapons.find((w) => w.id === choice.refId)?.element;
      if (!el || el === 'Physical') return false;
      return player.tomes.some(
        (t) => view.catalog.tomes.find((d) => d.id === t.tomeId)?.stat === elementTomeStat(el),
      );
    }
    if (choice.category === 'tome') {
      const stat = view.catalog.tomes.find((t) => t.id === choice.refId)?.stat;
      if (!stat) return false;
      return player.weapons.some((w) => {
        const el = view.catalog.weapons.find((d) => d.id === w.weaponId)?.element;
        return Boolean(el && el !== 'Physical' && stat === elementTomeStat(el));
      });
    }
    return false;
  }

  /** Scannable green ▲ stat-delta callouts for weapon rolls and tome levels. */
  private collectOfferDeltas(choice: DraftOfferChoice, view: MenusViewState): string[] {
    const out: string[] = [];
    if (choice.upgradeRolls && choice.upgradeRolls.length > 0) {
      for (const roll of choice.upgradeRolls.slice(0, 3)) {
        if (roll.label) out.push(roll.label);
      }
      return out;
    }
    if (choice.category === 'tome') {
      const def = view.catalog.tomes.find((t) => t.id === choice.refId);
      if (def && def.deltaPerLevel !== 0) {
        out.push(formatStatChip(def.stat, def.deltaPerLevel));
        if (def.secondaryStat && def.secondaryStat.deltaPerLevel !== 0) {
          out.push(formatStatChip(def.secondaryStat.stat, def.secondaryStat.deltaPerLevel));
        }
      }
    }
    return out;
  }

  private makeRewardText(value: string, label: string): HTMLSpanElement {
    const wrap = document.createElement('span');
    wrap.className = 'kb-reward-text';
    const v = document.createElement('span');
    v.className = 'kb-reward-val';
    v.textContent = value;
    const l = document.createElement('span');
    l.className = 'kb-reward-label';
    l.textContent = label;
    wrap.append(v, l);
    return wrap;
  }

  private makeSummaryTile(label: string, val: string): HTMLDivElement {
    const tile = document.createElement('div');
    tile.className = 'kb-summary-tile';
    const l = document.createElement('span');
    l.className = 'kb-summary-tile-label';
    l.textContent = label;
    const v = document.createElement('span');
    v.className = 'kb-summary-tile-val';
    v.textContent = val;
    tile.append(l, v);
    return tile;
  }

  private makeButton(
    text: string,
    focusId: string,
    extraClass: string,
    onClick: () => void,
    icon?: UiIconName,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = extraClass ? `kb-btn ${extraClass}` : 'kb-btn';
    if (icon) {
      btn.append(createSvgIcon(getUiIconSvg(icon, 15), 'kb-btn-icon'));
    }
    const labelSpan = document.createElement('span');
    labelSpan.className = 'kb-btn-label';
    labelSpan.textContent = text;
    btn.appendChild(labelSpan);
    btn.setAttribute('data-kb-focus', 'true');
    btn.setAttribute('data-kb-focus-id', focusId);
    btn.addEventListener('click', onClick);
    return btn;
  }
}
