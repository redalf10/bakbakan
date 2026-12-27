export const GameState = {
  MENU: 'MENU',
  PLAYING: 'PLAYING',
  INTERMISSION: 'INTERMISSION',
  GAME_OVER: 'GAME_OVER',
} as const;

export type GameState = (typeof GameState)[keyof typeof GameState];

export const ZombieVariant = {
  STANDARD: 'STANDARD',
  RUNNER: 'RUNNER',
  RANGED: 'RANGED',
  TANK: 'TANK',
  BOSS: 'BOSS',
  KAPRE_BOSS: 'KAPRE_BOSS',
  TIKBALANG_BOSS: 'TIKBALANG_BOSS',
} as const;

export type ZombieVariant = (typeof ZombieVariant)[keyof typeof ZombieVariant];

export const DefenseType = {
  BARRICADE: 'BARRICADE',
  TURRET: 'TURRET',
} as const;

export type DefenseType = (typeof DefenseType)[keyof typeof DefenseType];

export const PlayerCharacterId = {
  NANAY: 'NANAY',
  TAMBAY: 'TAMBAY',
  KATIPUNERO: 'KATIPUNERO',
  BATANG_KALYE: 'BATANG_KALYE',
  MANGANGASO: 'MANGANGASO',
  SOLDIER: 'SOLDIER',
} as const;

export type PlayerCharacterId = (typeof PlayerCharacterId)[keyof typeof PlayerCharacterId];

export const WeaponSlot = {
  RIFLE: 'RIFLE',
  PISTOL: 'PISTOL',
} as const;

export type WeaponSlot = (typeof WeaponSlot)[keyof typeof WeaponSlot];

export const ShopItemId = {
  DAMAGE: 'DAMAGE',
  FIRE_RATE: 'FIRE_RATE',
  MEDKIT: 'MEDKIT',
  BARRICADE: 'BARRICADE',
  TURRET: 'TURRET',
} as const;

export type ShopItemId = (typeof ShopItemId)[keyof typeof ShopItemId];

// Rapier3D collision groups (upper 16 bits = membership, lower 16 bits = filter)
export const COLLISION_GROUP_WORLD = 0x0001;
export const COLLISION_GROUP_PLAYER = 0x0002;
export const COLLISION_GROUP_DEFENSE = 0x0004;

export function makeCollisionGroups(membership: number, filter: number): number {
  return ((membership & 0xffff) << 16) | (filter & 0xffff);
}

export interface ArenaObstacle {
  x: number;
  z: number;
  halfX: number;
  halfZ: number;
  height: number;
  blocksSight: boolean;
}

export interface HudSnapshot {
  state: GameState;
  wave: number;
  intermissionTimer: number;
  autoSkip: boolean;
  autoSkipTimer: number;
  zombiesRemaining: number;
  cash: number;
  kills: number;
  headshots: number;
  hp: number;
  maxHp: number;
  weaponSlot: WeaponSlot;
  weaponName: string;
  magAmmo: number;
  magSize: number;
  reserveAmmo: number;
  infiniteReserve: boolean;
  reloading: boolean;
  reloadProgress: number;
  barricadeCount: number;
  turretCount: number;
  activePlacement: DefenseType | null;
  placementValid: boolean;
  placementReason: string;
  damageLevel: number;
  damageCost: number;
  fireRateLevel: number;
  fireRateMaxLevel: number;
  fireRateCost: number;
  medkitCost: number;
  barricadeCost: number;
  turretCost: number;
  muted: boolean;
  shopOpen: boolean;
  pointerLocked: boolean;
  accuracy: number;
  totalCashEarned: number;
  bossActive: boolean;
  bossName: string;
  bossHp: number;
  bossMaxHp: number;
  bossSkillLabel: string;
  characterId: PlayerCharacterId;
  nanaySlot: 'TSINELAS' | 'WALIS' | 'HANGER';
  hangerCharges: number;
  hangerMaxCharges: number;
  hangerRechargeProgress: number;
  tambaySlot: 'SUMPIT' | 'MOLOTOV';
  molotovCharges: number;
  molotovMaxCharges: number;
  molotovRechargeProgress: number;
  katipuneroSlot: 'ITAK' | 'SIPA';
  sipaReady: boolean;
  sipaCooldownProgress: number;
  batangKalyeSlot: 'TIRADOR' | 'PELLET';
  bbMag: number;
  bbMagSize: number;
  bbReloading: boolean;
  bbReloadProgress: number;
  jolenCharges: number;
  jolenMaxCharges: number;
  jolenRechargeProgress: number;
  mangangasoSlot: 'PANA' | 'SIBAT';
  sibatCharges: number;
  sibatMaxCharges: number;
  sibatRechargeProgress: number;
  suyakCharges: number;
  suyakMaxCharges: number;
  suyakRechargeProgress: number;
}
