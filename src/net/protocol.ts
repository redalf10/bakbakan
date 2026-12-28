import type { DefenseType, GameState, PlayerCharacterId, ShopItemId, ZombieVariant } from '../types.ts';

export const MAX_MP_PLAYERS = 5;

export const SQUAD_COLORS = ['#ffd257', '#4cd6ff', '#62eb7d', '#ff8a4c', '#d978ff'] as const;

export const HERO_LABELS: Record<PlayerCharacterId, string> = {
  NANAY: 'The Nanay',
  TAMBAY: 'The Tambay',
  KATIPUNERO: 'The Katipunero',
  BATANG_KALYE: 'Batang Kalye',
  MANGANGASO: 'Mangangaso',
  SOLDIER: 'Barangay Tanod',
};

export interface MpRoomSummary {
  code: string;
  name: string;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  status: 'LOBBY' | 'PLAYING';
}

export interface MpLobbyMember {
  id: string;
  name: string;
  characterId: PlayerCharacterId;
  isHost: boolean;
  slot: number;
}

export interface MpRoomState {
  code: string;
  name: string;
  hostId: string;
  status: 'LOBBY' | 'PLAYING';
  autoSkip: boolean;
  maxPlayers: number;
  players: MpLobbyMember[];
}

export interface MpServerInfo {
  ok: boolean;
  maxPlayers: number;
  lanIps: string[];
  port: number;
  wsPath: string;
  activeRooms: number;
}

export interface NetPlayerInputState {
  t: 'p_state';
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  spd: number;
  gnd: boolean;
  revivingId: string | null;
}

export interface NetZombieDamageEvent {
  t: 'z_dmg';
  zId: number;
  dmg: number;
  hs: boolean;
}

export interface NetZombieCcEvent {
  t: 'z_cc';
  zId: number;
  stun?: number;
  kbX?: number;
  kbZ?: number;
  kbStr?: number;
}

export interface NetShopBuyEvent {
  t: 'shop_buy';
  item: ShopItemId;
}

export interface NetPlaceDefenseEvent {
  t: 'place_def';
  defType: DefenseType;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface NetShotFxEvent {
  t: 'fx_shot';
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
  color: number;
}

export type ClientToHostMessage =
  | NetPlayerInputState
  | NetZombieDamageEvent
  | NetZombieCcEvent
  | NetShopBuyEvent
  | NetPlaceDefenseEvent
  | NetShotFxEvent;

export interface NetPlayerSnapshot {
  id: string;
  name: string;
  char: PlayerCharacterId;
  slot: number;
  isHost: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  spd: number;
  gnd: boolean;
  hp: number;
  maxHp: number;
  downed: boolean;
  reviveProg: number;
  kills: number;
  hs: number;
  cash: number;
  totalCash: number;
  bar: number;
  tur: number;
  dmgLv: number;
  frLv: number;
}

// Compact zombie snapshot tuple:
// [id, variantCode, x, y, z, yaw, hp, maxHp, flags, walkPhase, bossSkillCode]
// flags: 1=dying, 2=stunned, 4=swinging, 8=flash
export type NetZombieTuple = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export const ZOMBIE_VARIANT_CODES: readonly ZombieVariant[] = [
  'STANDARD',
  'RUNNER',
  'RANGED',
  'TANK',
  'BOSS',
  'KAPRE_BOSS',
  'TIKBALANG_BOSS',
];

export const BOSS_SKILL_CODES = [
  'NONE',
  'SWOOP_TELEGRAPH',
  'SWOOP_AIR',
  'BARRAGE_TELEGRAPH',
  'SUMMON_TELEGRAPH',
  'SLAM_TELEGRAPH',
  'SLAM_DROP',
  'BOULDER_TELEGRAPH',
  'SMOKE_TELEGRAPH',
  'CHARGE_TELEGRAPH',
  'CHARGE_RUSH',
  'BOLT_TELEGRAPH',
  'STAMP_TELEGRAPH',
] as const;

export interface NetDefenseSnapshot {
  id: number;
  type: DefenseType;
  isYero: boolean;
  isLantaka: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
}

export interface NetScoreboardEntry {
  id: string;
  name: string;
  char: PlayerCharacterId;
  slot: number;
  kills: number;
  hs: number;
  totalCash: number;
}

export interface NetBossHudInfo {
  name: string;
  hp: number;
  maxHp: number;
  skillLabel: string;
}

export type HostToClientMessage =
  | {
      t: 'game_start';
      wave: number;
      autoSkip: boolean;
      spawns: Array<{
        id: string;
        name: string;
        char: PlayerCharacterId;
        slot: number;
        maxHp: number;
        x: number;
        z: number;
        bar: number;
        tur: number;
      }>;
    }
  | {
      t: 'world_snap';
      state: GameState;
      wave: number;
      intermissionTimer: number;
      autoSkip: boolean;
      autoSkipTimer: number;
      zombiesRemaining: number;
      boss: NetBossHudInfo | null;
      players: NetPlayerSnapshot[];
      zombies: NetZombieTuple[];
    }
  | {
      t: 'def_snap';
      defs: NetDefenseSnapshot[];
    }
  | {
      t: 'def_fire';
      defId: number;
      fromX: number;
      fromY: number;
      fromZ: number;
      toX: number;
      toY: number;
      toZ: number;
      isLantaka: boolean;
      blastRadius?: number;
    }
  | {
      t: 'fx_shot';
      fromId: string;
      fromX: number;
      fromY: number;
      fromZ: number;
      toX: number;
      toY: number;
      toZ: number;
      color: number;
    }
  | {
      t: 'z_kill';
      zId: number;
      killerId: string;
      cash: number;
      hs: boolean;
    }
  | {
      t: 'z_fx';
      kind: 'shockwave' | 'violet' | 'gold' | 'ember' | 'smoke' | 'balut_splat' | 'balut_proj' | 'shadow_proj' | 'boulder_proj' | 'bolt_proj';
      x: number;
      y: number;
      z: number;
      vx?: number;
      vy?: number;
      vz?: number;
      radius?: number;
      color?: number;
      count?: number;
    }
  | {
      t: 'p_hit';
      dmg: number;
    }
  | {
      t: 'p_revived';
      hp: number;
      byWaveClear?: boolean;
    }
  | {
      t: 'p_cash';
      amount: number;
      showPopup: boolean;
      hs?: boolean;
    }
  | {
      t: 'shop_ack';
      ok: boolean;
      item: ShopItemId;
      message: string;
      cash: number;
      totalCash: number;
      hp: number;
      maxHp: number;
      dmgLv: number;
      frLv: number;
      bar: number;
      tur: number;
    }
  | {
      t: 'banner';
      title: string;
      sub: string;
      isClear?: boolean;
      duration?: number;
    }
  | {
      t: 'toast';
      msg: string;
      duration?: number;
    }
  | {
      t: 'game_over';
      wave: number;
      scoreboard: NetScoreboardEntry[];
    }
  | {
      t: 'rematch_lobby';
    };

export interface SquadHudEntry {
  id: string;
  name: string;
  char: PlayerCharacterId;
  slot: number;
  isYou: boolean;
  isHost: boolean;
  hp: number;
  maxHp: number;
  downed: boolean;
  kills: number;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
