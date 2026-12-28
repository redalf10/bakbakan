import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ZombieVariant } from '../types.ts';
import {
  BOSS_SKILL_CODES,
  ZOMBIE_VARIANT_CODES,
  round2,
  type NetBossHudInfo,
  type NetZombieTuple,
} from '../net/protocol.ts';
import { ARENA_HALF, type Arena } from '../world/Arena.ts';
import type { DefenseManager } from '../defenses/DefenseManager.ts';
import type { SoundFX } from '../audio/SoundFX.ts';

export interface PlayerTarget {
  id: string;
  footPos: THREE.Vector3;
  alive: boolean;
}

export interface ZombieRemoteCallbacks {
  onRequestDamage: (zId: number, amount: number, isHeadshot: boolean) => void;
  onRequestCc: (zId: number, stun?: number, kbX?: number, kbZ?: number, kbStr?: number) => void;
}

export interface ZombieFxPayload {
  kind:
    | 'shockwave'
    | 'violet'
    | 'gold'
    | 'ember'
    | 'smoke'
    | 'balut_splat'
    | 'balut_proj'
    | 'shadow_proj'
    | 'boulder_proj'
    | 'bolt_proj';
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

interface ZombieStats {
  hp: number;
  speed: number;
  damage: number;
  attackCooldown: number;
  attackRange: number;
  radius: number;
  cashDrop: number;
  scale: number;
  skinColor: number;
  shirtColor: number;
  pantsColor: number;
  eyeColor: number;
  height: number;
}

const VARIANT_STATS: Record<ZombieVariant, ZombieStats> = {
  [ZombieVariant.STANDARD]: {
    hp: 95,
    speed: 4.15,
    damage: 12,
    attackCooldown: 0.95,
    attackRange: 1.55,
    radius: 0.48,
    cashDrop: 20,
    scale: 1.0,
    skinColor: 0x5c8f46,
    shirtColor: 0x3b5878,
    pantsColor: 0x4b4238,
    eyeColor: 0xeaff78,
    height: 1.95,
  },
  [ZombieVariant.RUNNER]: {
    hp: 62,
    speed: 7.65,
    damage: 9,
    attackCooldown: 0.72,
    attackRange: 1.45,
    radius: 0.42,
    cashDrop: 25,
    scale: 0.88,
    skinColor: 0x829c5b,
    shirtColor: 0x9c2828,
    pantsColor: 0x2e2e36,
    eyeColor: 0xff5a2c,
    height: 1.72,
  },
  [ZombieVariant.RANGED]: {
    hp: 75,
    speed: 3.8,
    damage: 11,
    attackCooldown: 2.35,
    attackRange: 17.5,
    radius: 0.46,
    cashDrop: 30,
    scale: 0.96,
    skinColor: 0x7b9870,
    shirtColor: 0x3f4652,
    pantsColor: 0x3e5266,
    eyeColor: 0xfff07a,
    height: 1.95,
  },
  [ZombieVariant.TANK]: {
    hp: 340,
    speed: 2.85,
    damage: 26,
    attackCooldown: 1.35,
    attackRange: 1.95,
    radius: 0.74,
    cashDrop: 65,
    scale: 1.42,
    skinColor: 0x3e593c,
    shirtColor: 0x363942,
    pantsColor: 0x282624,
    eyeColor: 0xff2266,
    height: 2.75,
  },
  [ZombieVariant.BOSS]: {
    hp: 2400,
    speed: 4.9,
    damage: 28,
    attackCooldown: 1.15,
    attackRange: 2.85,
    radius: 1.02,
    cashDrop: 400,
    scale: 1.98,
    skinColor: 0xbac0ce,
    shirtColor: 0x3c2c44,
    pantsColor: 0x6b2834,
    eyeColor: 0xff2828,
    height: 3.82,
  },
  [ZombieVariant.KAPRE_BOSS]: {
    hp: 4200,
    speed: 4.15,
    damage: 34,
    attackCooldown: 1.35,
    attackRange: 3.3,
    radius: 1.18,
    cashDrop: 650,
    scale: 1.88,
    skinColor: 0x8b866e,
    shirtColor: 0x5c362e,
    pantsColor: 0x6d3832,
    eyeColor: 0xff7718,
    height: 4.15,
  },
  [ZombieVariant.TIKBALANG_BOSS]: {
    hp: 5600,
    speed: 6.4,
    damage: 32,
    attackCooldown: 1.05,
    attackRange: 3.1,
    radius: 1.08,
    cashDrop: 900,
    scale: 1.92,
    skinColor: 0x968678,
    shirtColor: 0x5c3630,
    pantsColor: 0x5c3630,
    eyeColor: 0xffc828,
    height: 4.35,
  },
};

type BossSkillState =
  | 'NONE'
  | 'SWOOP_TELEGRAPH'
  | 'SWOOP_AIR'
  | 'BARRAGE_TELEGRAPH'
  | 'SUMMON_TELEGRAPH'
  | 'SLAM_TELEGRAPH'
  | 'SLAM_DROP'
  | 'BOULDER_TELEGRAPH'
  | 'SMOKE_TELEGRAPH'
  | 'CHARGE_TELEGRAPH'
  | 'CHARGE_RUSH'
  | 'BOLT_TELEGRAPH'
  | 'STAMP_TELEGRAPH';

export interface ActiveBossInfo {
  name: string;
  hp: number;
  maxHp: number;
  skillLabel: string;
}

export interface ZombieEntity {
  id: number;
  variant: ZombieVariant;
  stats: ZombieStats;
  root: THREE.Group;
  visualRoot: THREE.Group;
  bodyPivot: THREE.Object3D;
  headPivot: THREE.Object3D | null;
  towelMesh: THREE.Object3D | null;
  pinggaPole: THREE.Object3D | null;
  wingL: THREE.Object3D | null;
  wingR: THREE.Object3D | null;
  tonguePivot: THREE.Object3D | null;
  cigarTip: THREE.Object3D | null;
  cigarSmokeTimer: number;
  bossAuraGroup: THREE.Group | null;
  bossSkillState: BossSkillState;
  bossSkillTimer: number;
  bossSkillCooldown: number;
  bossSummonUsed: boolean;
  bossSwoopStart: THREE.Vector3;
  bossSwoopTarget: THREE.Vector3;
  bossSwoopDuration: number;
  wingPhase: number;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  hitMeshes: THREE.Mesh[];
  flashMaterials: THREE.MeshStandardMaterial[];
  ownedMaterials: THREE.Material[];
  baseEmissiveColors: number[];
  baseEmissiveIntensities: number[];
  usingGltfModel: boolean;
  hpBarGroup: THREE.Group;
  hpBarFill: THREE.Mesh;
  hpBarMat: THREE.MeshBasicMaterial;
  hp: number;
  maxHp: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  radius: number;
  walkPhase: number;
  attackTimer: number;
  flashTimer: number;
  swingTimer: number;
  dying: boolean;
  deathTimer: number;
  stunTimer: number;
  knockbackVel: THREE.Vector3;
  stunRing: THREE.Mesh | null;
}

interface CashDropEffect {
  mesh: THREE.Group;
  velY: number;
  life: number;
  maxLife: number;
}

interface BalutProjectile {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  life: number;
}

interface SplatParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

interface ShadowOrb {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  life: number;
}

interface BoulderProjectile {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  life: number;
}

interface SmokeParticle {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  growRate: number;
}

interface LightningBolt {
  mesh: THREE.Mesh;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  life: number;
}

interface ShockwaveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxRadius: number;
}

export interface ZombieDamageResult {
  hit: boolean;
  killed: boolean;
  cashDrop: number;
}

/**
 * Manages spawning, pooling/cleanup, procedural low-poly models, hit feedback,
 * cash drops, obstacle avoidance, and escalating wave AI for 3 zombie variants.
 */
const MAX_ALIVE_ZOMBIES = 90;

export class ZombieManager {
  public readonly group = new THREE.Group();
  public readonly zombies: ZombieEntity[] = [];

  private readonly scene: THREE.Scene;
  private readonly arena: Arena;
  private readonly sfx: SoundFX;

  private nextId = 1;
  private gateRoundRobin = 0;
  private hitMeshesCache: THREE.Mesh[] = [];
  private hitMeshesDirty = true;

  // Co-op networking state
  private remoteGuestMode = false;
  private remoteCallbacks: ZombieRemoteCallbacks | null = null;
  private remoteBossInfo: NetBossHudInfo | null = null;
  private coopPlayerCount = 1;
  private fxEmitter: ((fx: ZombieFxPayload) => void) | null = null;
  private readonly remoteTargets = new Map<number, { x: number; y: number; z: number; yaw: number }>();
  private readonly tmpTargetPos = new THREE.Vector3();

  // Shared geometries for low allocation overhead
  private readonly torsoGeo = new THREE.BoxGeometry(0.68, 0.78, 0.36);
  private readonly headGeo = new THREE.BoxGeometry(0.46, 0.46, 0.46);
  private readonly eyeGeo = new THREE.BoxGeometry(0.08, 0.06, 0.04);
  private readonly armGeo = new THREE.BoxGeometry(0.24, 0.68, 0.24);
  private readonly legGeo = new THREE.BoxGeometry(0.26, 0.68, 0.26);
  private readonly armorGeo = new THREE.BoxGeometry(0.32, 0.22, 0.42);
  private readonly hpBgGeo = new THREE.PlaneGeometry(0.92, 0.11);
  private readonly hpFillGeo = new THREE.PlaneGeometry(0.86, 0.07);
  private readonly hpBgMat = new THREE.MeshBasicMaterial({ color: 0x11151b, side: THREE.DoubleSide });
  private readonly cashBillGeo = new THREE.BoxGeometry(0.36, 0.18, 0.04);
  private readonly cashBillMat = new THREE.MeshStandardMaterial({
    color: 0x38e27d,
    emissive: 0x188c46,
    emissiveIntensity: 0.7,
    roughness: 0.3,
  });
  private readonly cashBandMat = new THREE.MeshStandardMaterial({
    color: 0xffd447,
    roughness: 0.3,
    metalness: 0.6,
  });

  private readonly cashDrops: CashDropEffect[] = [];
  private readonly balutProjectiles: BalutProjectile[] = [];
  private readonly splatParticles: SplatParticle[] = [];
  private readonly shadowOrbs: ShadowOrb[] = [];
  private readonly boulderProjectiles: BoulderProjectile[] = [];
  private readonly smokeParticles: SmokeParticle[] = [];
  private readonly lightningBolts: LightningBolt[] = [];
  private readonly shockwaves: ShockwaveRing[] = [];
  private readonly splatGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private readonly splatYolkMat = new THREE.MeshBasicMaterial({ color: 0xf6bc34 });
  private readonly splatShellMat = new THREE.MeshBasicMaterial({ color: 0xede0c6 });
  private readonly splatVioletMat = new THREE.MeshBasicMaterial({ color: 0xd152ff });
  private readonly splatEmberMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a });
  private readonly splatGoldMat = new THREE.MeshBasicMaterial({ color: 0xffe04a });
  private readonly lightningBoltGeo = new THREE.BoxGeometry(0.14, 0.14, 1.35);
  private readonly lightningBoltMat = new THREE.MeshBasicMaterial({ color: 0xffe85c });
  private readonly splatRockMat = new THREE.MeshStandardMaterial({ color: 0x625a46, roughness: 0.92 });
  private readonly boulderGeo = new THREE.DodecahedronGeometry(0.36, 0);
  private readonly boulderMat = new THREE.MeshStandardMaterial({
    color: 0x665e48,
    roughness: 0.92,
    emissive: 0x5c2208,
    emissiveIntensity: 0.35,
  });
  private readonly smokeGeo = new THREE.SphereGeometry(0.18, 8, 6);
  private readonly shadowOrbGeo = new THREE.SphereGeometry(0.24, 12, 10);
  private readonly shadowOrbMat = new THREE.MeshBasicMaterial({ color: 0xd94dff });
  private readonly shockwaveGeo = new THREE.RingGeometry(0.75, 1.0, 36);
  private readonly stunRingGeo = new THREE.TorusGeometry(0.55, 0.055, 6, 18);
  private readonly stunRingMat = new THREE.MeshBasicMaterial({ color: 0xffe04a });
  private readonly auraRingGeo = new THREE.RingGeometry(0.9, 1.65, 32);
  private readonly fallbackEggGeo = new THREE.SphereGeometry(0.14, 10, 8);
  private readonly fallbackEggMat = new THREE.MeshStandardMaterial({ color: 0xeee0c4, roughness: 0.6 });
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  // Loaded Blender GLB templates (all 7 unique Filipino models + thrown balut egg!)
  private standardTemplate: THREE.Group | null = null;
  private runnerTemplate: THREE.Group | null = null;
  private rangedTemplate: THREE.Group | null = null;
  private tankTemplate: THREE.Group | null = null;
  private bossTemplate: THREE.Group | null = null;
  private kapreTemplate: THREE.Group | null = null;
  private tikbalangTemplate: THREE.Group | null = null;
  private balutEggTemplate: THREE.Group | null = null;
  private readonly gltfLoader = new GLTFLoader();
  private disposed = false;

  constructor(scene: THREE.Scene, arena: Arena, sfx: SoundFX) {
    this.scene = scene;
    this.arena = arena;
    this.sfx = sfx;
    this.scene.add(this.group);
    this.loadZombieModels();
  }

  public setCoopPlayerCount(count: number): void {
    this.coopPlayerCount = Math.max(1, Math.min(5, count));
  }

  public setFxEmitter(emitter: ((fx: ZombieFxPayload) => void) | null): void {
    this.fxEmitter = emitter;
  }

  public setRemoteGuestMode(enabled: boolean, callbacks: ZombieRemoteCallbacks | null = null): void {
    this.remoteGuestMode = enabled;
    this.remoteCallbacks = callbacks;
    if (!enabled) {
      this.remoteBossInfo = null;
      this.remoteTargets.clear();
    }
  }

  public getActiveBossInfo(): ActiveBossInfo | null {
    if (this.remoteGuestMode) {
      return this.remoteBossInfo;
    }
    const boss = this.zombies.find(
      (z) =>
        (z.variant === ZombieVariant.BOSS ||
          z.variant === ZombieVariant.KAPRE_BOSS ||
          z.variant === ZombieVariant.TIKBALANG_BOSS) &&
        !z.dying,
    );
    if (!boss) return null;
    if (boss.variant === ZombieVariant.TIKBALANG_BOSS) {
      let skillLabel = '';
      if (boss.bossSkillState === 'CHARGE_TELEGRAPH' || boss.bossSkillState === 'CHARGE_RUSH') {
        skillLabel = 'THUNDER STAMPEDE!';
      } else if (boss.bossSkillState === 'BOLT_TELEGRAPH') {
        skillLabel = 'LIGHTNING LANCE!';
      } else if (boss.bossSkillState === 'STAMP_TELEGRAPH') {
        skillLabel = 'HOOF QUAKE!';
      }
      return {
        name: 'TIKBALANG CHARGER',
        hp: Math.max(0, boss.hp),
        maxHp: boss.maxHp,
        skillLabel,
      };
    }
    if (boss.variant === ZombieVariant.KAPRE_BOSS) {
      let skillLabel = '';
      if (boss.bossSkillState === 'SLAM_TELEGRAPH' || boss.bossSkillState === 'SLAM_DROP') {
        skillLabel = 'EARTHQUAKE SLAM!';
      } else if (boss.bossSkillState === 'BOULDER_TELEGRAPH') {
        skillLabel = 'BOULDER HURL!';
      } else if (boss.bossSkillState === 'SMOKE_TELEGRAPH') {
        skillLabel = 'SMOKE SCREEN!';
      }
      return {
        name: 'KAPRE BRUTE',
        hp: Math.max(0, boss.hp),
        maxHp: boss.maxHp,
        skillLabel,
      };
    }
    let skillLabel = '';
    if (boss.bossSkillState === 'SWOOP_TELEGRAPH' || boss.bossSkillState === 'SWOOP_AIR') {
      skillLabel = 'BLOOD SWOOP!';
    } else if (boss.bossSkillState === 'BARRAGE_TELEGRAPH') {
      skillLabel = 'SHADOW BARRAGE!';
    } else if (boss.bossSkillState === 'SUMMON_TELEGRAPH') {
      skillLabel = 'NIGHT SUMMON!';
    }
    return {
      name: 'ASWANG BOSS',
      hp: Math.max(0, boss.hp),
      maxHp: boss.maxHp,
      skillLabel,
    };
  }

  private getTemplateForVariant(variant: ZombieVariant): THREE.Group | null {
    if (variant === ZombieVariant.TIKBALANG_BOSS) return this.tikbalangTemplate;
    if (variant === ZombieVariant.KAPRE_BOSS) return this.kapreTemplate;
    if (variant === ZombieVariant.BOSS) return this.bossTemplate;
    if (variant === ZombieVariant.TANK) return this.tankTemplate;
    if (variant === ZombieVariant.RUNNER) return this.runnerTemplate;
    if (variant === ZombieVariant.RANGED) return this.rangedTemplate;
    return this.standardTemplate;
  }

  private loadZombieModels(): void {
    const loadOne = (
      filename: string,
      assign: (tpl: THREE.Group) => void,
      matches?: (variant: ZombieVariant) => boolean,
    ) => {
      const modelUrl = `${import.meta.env.BASE_URL}models/${filename}`;
      this.gltfLoader.load(
        modelUrl,
        (gltf) => {
          if (this.disposed) return;
          const tpl = gltf.scene;
          tpl.updateMatrixWorld(true);
          tpl.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
            }
          });
          assign(tpl);
          if (matches) {
            for (const z of this.zombies) {
              if (!z.usingGltfModel && matches(z.variant)) {
                this.upgradeZombieToGltf(z);
              }
            }
            this.hitMeshesDirty = true;
          }
        },
        undefined,
        (err) => {
          console.warn(`Failed to load ${filename}, keeping procedural fallback:`, err);
        },
      );
    };

    loadOne(
      'pinoy_zombie.glb',
      (tpl) => {
        this.standardTemplate = tpl;
      },
      (v) => v === ZombieVariant.STANDARD,
    );
    loadOne(
      'pinoy_taho_runner.glb',
      (tpl) => {
        this.runnerTemplate = tpl;
      },
      (v) => v === ZombieVariant.RUNNER,
    );
    loadOne(
      'pinoy_balut_ranged.glb',
      (tpl) => {
        this.rangedTemplate = tpl;
      },
      (v) => v === ZombieVariant.RANGED,
    );
    loadOne(
      'pinoy_tank_zombie.glb',
      (tpl) => {
        this.tankTemplate = tpl;
      },
      (v) => v === ZombieVariant.TANK,
    );
    loadOne(
      'aswang_boss.glb',
      (tpl) => {
        this.bossTemplate = tpl;
      },
      (v) => v === ZombieVariant.BOSS,
    );
    loadOne(
      'kapre_boss.glb',
      (tpl) => {
        this.kapreTemplate = tpl;
      },
      (v) => v === ZombieVariant.KAPRE_BOSS,
    );
    loadOne(
      'tikbalang_boss.glb',
      (tpl) => {
        this.tikbalangTemplate = tpl;
      },
      (v) => v === ZombieVariant.TIKBALANG_BOSS,
    );
    loadOne('balut_egg.glb', (tpl) => {
      this.balutEggTemplate = tpl;
    });
  }

  private inferHitPart(obj: THREE.Object3D): 'head' | 'body' | 'legs' {
    const extra = obj.userData?.hitPart;
    if (extra === 'head' || extra === 'body' || extra === 'legs') return extra;
    let cur: THREE.Object3D | null = obj;
    while (cur) {
      if (
        cur.name === 'Head' ||
        cur.name.startsWith('Salakot') ||
        cur.name.startsWith('Snapback') ||
        cur.name.startsWith('SunVisor') ||
        cur.name.startsWith('Beanie') ||
        cur.name.startsWith('Hair')
      ) {
        return 'head';
      }
      if (
        cur.name === 'LeftLeg' ||
        cur.name === 'RightLeg' ||
        cur.name.includes('Leg_') ||
        cur.name.includes('FlipFlop') ||
        cur.name.includes('Sandal') ||
        cur.name.startsWith('ShortLeg')
      ) {
        return 'legs';
      }
      cur = cur.parent;
    }
    return 'body';
  }

  private isPrimaryHitMesh(name: string): boolean {
    // Skip tiny cosmetic sub-parts from raycast list while keeping generous, accurate hitboxes
    return !(
      name.startsWith('Button_') ||
      name.startsWith('Teeth_') ||
      name === 'Mouth_Tongue' ||
      name === 'Mouth_Interior' ||
      name.startsWith('EyeSocket_') ||
      name.startsWith('Bandage_') ||
      name.startsWith('Shorts_Patch') ||
      name.startsWith('FlipFlopStrap_') ||
      name.startsWith('SandalBuckle_') ||
      name.startsWith('SandalStraps_') ||
      name.startsWith('SlingBag_Coin_') ||
      name.startsWith('SlingBag_Bill_') ||
      name === 'SlingBag_Buckle' ||
      name.startsWith('Rivet_') ||
      name === 'Shield_Antennas' ||
      name.endsWith('_SagoPearls') ||
      name.endsWith('_SyrupSplash') ||
      name.endsWith('_Ropes') ||
      name === 'Sandok_Syrup' ||
      name === 'Vinegar_Chili' ||
      name === 'Vinegar_Cork' ||
      name === 'Kapre_CigarEmber' ||
      name === 'Kapre_CigarAsh' ||
      name === 'Hair_Leaves' ||
      name === 'Hair_Twigs' ||
      name === 'Kapre_ChestLeaves' ||
      name === 'Club_Leaves' ||
      name === 'Head_LightningArcs'
    );
  }

  private buildGltfRig(variant: ZombieVariant, id: number, stats: ZombieStats): {
    visualRoot: THREE.Group;
    bodyPivot: THREE.Object3D;
    headPivot: THREE.Object3D | null;
    towelMesh: THREE.Object3D | null;
    pinggaPole: THREE.Object3D | null;
    wingL: THREE.Object3D | null;
    wingR: THREE.Object3D | null;
    tonguePivot: THREE.Object3D | null;
    cigarTip: THREE.Object3D | null;
    bossAuraGroup: THREE.Group | null;
    leftArm: THREE.Object3D;
    rightArm: THREE.Object3D;
    leftLeg: THREE.Object3D;
    rightLeg: THREE.Object3D;
    hitMeshes: THREE.Mesh[];
    flashMaterials: THREE.MeshStandardMaterial[];
    ownedMaterials: THREE.Material[];
    baseEmissiveColors: number[];
    baseEmissiveIntensities: number[];
  } {
    const visualRoot = new THREE.Group();
    const template = this.getTemplateForVariant(variant)!;
    const model = template.clone(true);
    // Boss: 1.93m * 1.98 (~3.82m tall, ~5m wingspan!); Tank: 2.66m; Standard: 2.08m; Ranged: 1.92m; Runner: 1.77m
    const scaleFactor =
      variant === ZombieVariant.TIKBALANG_BOSS
        ? stats.scale
        : variant === ZombieVariant.KAPRE_BOSS
          ? stats.scale
          : variant === ZombieVariant.BOSS
            ? stats.scale
            : variant === ZombieVariant.TANK
              ? stats.scale
              : variant === ZombieVariant.RUNNER
                ? 0.94
                : variant === ZombieVariant.RANGED
                  ? 1.02
                  : stats.scale * 0.96;
    model.scale.setScalar(scaleFactor);
    visualRoot.add(model);

    const bodyPivot = model.getObjectByName('BodyPivot') ?? model;
    const headPivot = model.getObjectByName('Head') ?? null;
    const towelMesh = model.getObjectByName('GoodMorning_Towel') ?? null;
    const pinggaPole = model.getObjectByName('Pingga_Pole_Root') ?? null;
    const wingL = model.getObjectByName('Wing_L') ?? null;
    const wingR = model.getObjectByName('Wing_R') ?? null;
    const tonguePivot = model.getObjectByName('Aswang_Tongue_Root') ?? null;
    const cigarTip = model.getObjectByName('Cigar_Tip') ?? null;
    const leftArm = model.getObjectByName('LeftArm') ?? new THREE.Group();
    const rightArm = model.getObjectByName('RightArm') ?? new THREE.Group();
    const leftLeg = model.getObjectByName('LeftLeg') ?? new THREE.Group();
    const rightLeg = model.getObjectByName('RightLeg') ?? new THREE.Group();

    const matMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const flashMaterials: THREE.MeshStandardMaterial[] = [];
    const ownedMaterials: THREE.Material[] = [];
    const baseEmissiveColors: number[] = [];
    const baseEmissiveIntensities: number[] = [];
    const hitMeshes: THREE.Mesh[] = [];

    // Mystical swirling violet-magenta mist aura around the Aswang Boss's feet!
    let bossAuraGroup: THREE.Group | null = null;
    if (variant === ZombieVariant.BOSS) {
      bossAuraGroup = new THREE.Group();
      const auraMat = new THREE.MeshBasicMaterial({
        color: 0xc84bff,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ownedMaterials.push(auraMat);
      const ring = new THREE.Mesh(this.auraRingGeo, auraMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.08;
      bossAuraGroup.add(ring);
      // Floating glowing violet energy wisps orbiting her body
      const wispMat = new THREE.MeshBasicMaterial({
        color: 0xe688ff,
        transparent: true,
        opacity: 0.85,
      });
      ownedMaterials.push(wispMat);
      for (let wi = 0; wi < 6; wi++) {
        const ang = (wi / 6) * Math.PI * 2;
        const wisp = new THREE.Mesh(this.splatGeo, wispMat);
        wisp.position.set(Math.cos(ang) * 1.45, 0.55 + (wi % 3) * 0.65, Math.sin(ang) * 1.45);
        wisp.scale.set(1.4, 2.6, 1.4);
        bossAuraGroup.add(wisp);
      }
      visualRoot.add(bossAuraGroup);
    } else if (variant === ZombieVariant.KAPRE_BOSS) {
      bossAuraGroup = new THREE.Group();
      const auraMat = new THREE.MeshBasicMaterial({
        color: 0xff621a,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ownedMaterials.push(auraMat);
      const ring = new THREE.Mesh(this.auraRingGeo, auraMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.09;
      ring.scale.setScalar(1.22);
      bossAuraGroup.add(ring);
      // Orbiting fiery ember sparks rising from the mossy brute's aura!
      const emberMat = new THREE.MeshBasicMaterial({
        color: 0xffa838,
        transparent: true,
        opacity: 0.9,
      });
      ownedMaterials.push(emberMat);
      for (let wi = 0; wi < 8; wi++) {
        const ang = (wi / 8) * Math.PI * 2;
        const wisp = new THREE.Mesh(this.splatGeo, emberMat);
        wisp.position.set(Math.cos(ang) * 1.78, 0.45 + (wi % 4) * 0.62, Math.sin(ang) * 1.78);
        wisp.scale.set(1.5, 2.2, 1.5);
        bossAuraGroup.add(wisp);
      }
      visualRoot.add(bossAuraGroup);
    } else if (variant === ZombieVariant.TIKBALANG_BOSS) {
      bossAuraGroup = new THREE.Group();
      const auraMat = new THREE.MeshBasicMaterial({
        color: 0xffd22e,
        transparent: true,
        opacity: 0.52,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      ownedMaterials.push(auraMat);
      const ring = new THREE.Mesh(this.auraRingGeo, auraMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.09;
      ring.scale.setScalar(1.16);
      bossAuraGroup.add(ring);
      // Crackling orbiting golden lightning sparks!
      const sparkMat = new THREE.MeshBasicMaterial({
        color: 0xfff078,
        transparent: true,
        opacity: 0.95,
      });
      ownedMaterials.push(sparkMat);
      for (let wi = 0; wi < 8; wi++) {
        const ang = (wi / 8) * Math.PI * 2;
        const wisp = new THREE.Mesh(this.splatGeo, sparkMat);
        wisp.position.set(Math.cos(ang) * 1.56, 0.55 + (wi % 4) * 0.65, Math.sin(ang) * 1.56);
        wisp.scale.set(0.95, 3.6, 0.95);
        bossAuraGroup.add(wisp);
      }
      visualRoot.add(bossAuraGroup);
    }

    model.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;

      const srcMat = node.material as THREE.MeshStandardMaterial;
      let cloned = matMap.get(srcMat);
      if (!cloned) {
        cloned = srcMat.clone();
        matMap.set(srcMat, cloned);
        ownedMaterials.push(cloned);

        const isEye = cloned.name.includes('GlowingEye') || node.name.startsWith('Eye_');
        const isHeadlight =
          cloned.name.includes('Headlight') || node.name.startsWith('Shield_HeadlightLens_');
        const isEmissiveProp =
          cloned.name.includes('Vinegar') ||
          cloned.name.includes('BalutEggCracked') ||
          cloned.name.includes('CigarEmber') ||
          cloned.name.includes('TikLightning');
        if (isEye) {
          cloned.emissiveIntensity = Math.max(cloned.emissiveIntensity, 2.5);
        } else if (isHeadlight) {
          cloned.emissiveIntensity = Math.max(cloned.emissiveIntensity, 0.9);
        } else if (isEmissiveProp) {
          // Keep warm amber vinegar & cracked egg glow intact during damage flashes
        } else {
          flashMaterials.push(cloned);
          baseEmissiveColors.push(cloned.emissive.getHex());
          baseEmissiveIntensities.push(cloned.emissiveIntensity);
        }
      }
      node.material = cloned;

      if (this.isPrimaryHitMesh(node.name)) {
        node.userData.zombieId = id;
        node.userData.hitPart = this.inferHitPart(node);
        hitMeshes.push(node);
      }
    });

    return {
      visualRoot,
      bodyPivot,
      headPivot,
      towelMesh,
      pinggaPole,
      wingL,
      wingR,
      tonguePivot,
      cigarTip,
      bossAuraGroup,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      hitMeshes,
      flashMaterials,
      ownedMaterials,
      baseEmissiveColors,
      baseEmissiveIntensities,
    };
  }

  private upgradeZombieToGltf(z: ZombieEntity): void {
    const oldVisual = z.visualRoot;
    const oldMats = z.ownedMaterials;
    const rig = this.buildGltfRig(z.variant, z.id, z.stats);
    z.root.remove(oldVisual);
    for (const m of oldMats) m.dispose();
    z.root.add(rig.visualRoot);
    z.visualRoot = rig.visualRoot;
    z.bodyPivot = rig.bodyPivot;
    z.headPivot = rig.headPivot;
    z.towelMesh = rig.towelMesh;
    z.pinggaPole = rig.pinggaPole;
    z.wingL = rig.wingL;
    z.wingR = rig.wingR;
    z.tonguePivot = rig.tonguePivot;
    z.cigarTip = rig.cigarTip;
    z.bossAuraGroup = rig.bossAuraGroup;
    z.leftArm = rig.leftArm;
    z.rightArm = rig.rightArm;
    z.leftLeg = rig.leftLeg;
    z.rightLeg = rig.rightLeg;
    z.hitMeshes = rig.hitMeshes;
    z.flashMaterials = rig.flashMaterials;
    z.ownedMaterials = rig.ownedMaterials;
    z.baseEmissiveColors = rig.baseEmissiveColors;
    z.baseEmissiveIntensities = rig.baseEmissiveIntensities;
    z.usingGltfModel = true;
    z.hpBarGroup.position.y = z.stats.height + 0.48;
  }

  /** Exact count of living zombies currently rendered on the map. */
  public get remainingCount(): number {
    let alive = 0;
    for (let i = 0; i < this.zombies.length; i++) {
      if (!this.zombies[i].dying) alive += 1;
    }
    return alive;
  }

  public getHitMeshes(): THREE.Mesh[] {
    if (this.hitMeshesDirty) {
      this.hitMeshesCache.length = 0;
      for (const z of this.zombies) {
        if (!z.dying) {
          for (const m of z.hitMeshes) {
            this.hitMeshesCache.push(m);
          }
        }
      }
      this.hitMeshesDirty = false;
    }
    return this.hitMeshesCache;
  }

  public startWave(wave: number, append = false): void {
    if (!append) {
      this.clearAll();
    }

    // Boss rotation: W15=Aswang, W30=Kapre Brute, W45=Tikbalang Charger, repeating!
    const isBossWave = wave % 15 === 0;
    const bossCycleIdx = isBossWave ? ((Math.floor(wave / 15) - 1) % 3) : -1;
    const isAswangWave = bossCycleIdx === 0;
    const isKapreWave = bossCycleIdx === 1;
    const isTikbalangWave = bossCycleIdx === 2;
    const baseTotal = isBossWave ? 10 : 8 + (wave - 1) * 4;
    const countScale = 1 + (this.coopPlayerCount - 1) * 0.4;
    const totalCount = Math.round(baseTotal * countScale);
    const tankCount = isBossWave
      ? Math.min(3, 1 + Math.floor((this.coopPlayerCount - 1) / 2))
      : wave >= 3
        ? Math.min(12, Math.floor((wave - 1) / 2 * countScale))
        : 0;
    const runnerCount = isBossWave
      ? Math.round(3 * countScale)
      : wave >= 2
        ? Math.min(Math.floor(totalCount * 0.34), Math.floor((2 + (wave - 2) * 2.0) * countScale))
        : 0;
    const rangedCount = isBossWave
      ? Math.round(2 * countScale)
      : wave >= 2
        ? Math.min(Math.floor(totalCount * 0.25), Math.max(1, Math.floor((1 + (wave - 2) * 1.2) * countScale)))
        : 1;
    const standardCount = Math.max(1, totalCount - tankCount - runnerCount - rangedCount);
    const hpMult = (1 + (wave - 1) * 0.16) * (1 + (this.coopPlayerCount - 1) * 0.32);

    const batch: ZombieVariant[] = [];
    for (let i = 0; i < standardCount; i++) batch.push(ZombieVariant.STANDARD);
    for (let i = 0; i < runnerCount; i++) batch.push(ZombieVariant.RUNNER);
    for (let i = 0; i < rangedCount; i++) batch.push(ZombieVariant.RANGED);
    for (let i = 0; i < tankCount; i++) batch.push(ZombieVariant.TANK);

    // Shuffle so runners & tanks are mixed evenly across all 4 corner gates
    for (let i = batch.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = batch[i];
      batch[i] = batch[j];
      batch[j] = tmp;
    }

    // Put the towering boss front-and-center on boss waves!
    if (isTikbalangWave) {
      batch.unshift(ZombieVariant.TIKBALANG_BOSS);
    } else if (isKapreWave) {
      batch.unshift(ZombieVariant.KAPRE_BOSS);
    } else if (isAswangWave) {
      batch.unshift(ZombieVariant.BOSS);
    }

    // Spawn the entire wave immediately on the map so HUD "LEFT" always equals visible live zombies
    const gateCounts = new Array<number>(this.arena.spawnGates.length).fill(0);
    const availableSlots = Math.max(0, MAX_ALIVE_ZOMBIES - this.remainingCount);
    const spawnCount = Math.min(batch.length, availableSlots);

    for (let i = 0; i < spawnCount; i++) {
      const gateIdx = this.gateRoundRobin % this.arena.spawnGates.length;
      this.gateRoundRobin += 1;
      const slotAtGate = gateCounts[gateIdx]++;
      this.spawnZombie(batch[i], hpMult, gateIdx, slotAtGate);
    }
  }

  private spawnZombie(
    variant: ZombieVariant,
    hpMult: number,
    gateIdx: number,
    slotAtGate: number,
    explicit?: { id: number; x: number; y: number; z: number; maxHp: number },
  ): void {
    const stats = VARIANT_STATS[variant];
    const id = explicit ? explicit.id : this.nextId++;

    const gate = this.arena.spawnGates[gateIdx % this.arena.spawnGates.length];

    // Fan formation in front of each spawn gate so simultaneous zombies don't stack on top of each other
    const perRow = 4;
    const row = Math.floor(slotAtGate / perRow);
    const col = slotAtGate % perRow;
    const lateralOffset = (col - 1.5) * 1.45 + (row % 2 === 1 ? 0.55 : 0);
    const forwardOffset = 0.25 + row * 1.55;
    const perpX = -gate.facing.z;
    const perpZ = gate.facing.x;
    const lim = ARENA_HALF - 1.6;
    const sx = explicit
      ? explicit.x
      : Math.max(-lim, Math.min(lim, gate.position.x + gate.facing.x * forwardOffset + perpX * lateralOffset));
    const sz = explicit
      ? explicit.z
      : Math.max(-lim, Math.min(lim, gate.position.z + gate.facing.z * forwardOffset + perpZ * lateralOffset));
    const sy = explicit ? explicit.y : 0;

    const root = new THREE.Group();
    root.position.set(sx, sy, sz);

    let visualRoot: THREE.Group;
    let bodyPivot: THREE.Object3D;
    let headPivot: THREE.Object3D | null = null;
    let towelMesh: THREE.Object3D | null = null;
    let pinggaPole: THREE.Object3D | null = null;
    let wingL: THREE.Object3D | null = null;
    let wingR: THREE.Object3D | null = null;
    let tonguePivot: THREE.Object3D | null = null;
    let cigarTip: THREE.Object3D | null = null;
    let bossAuraGroup: THREE.Group | null = null;
    let leftArm: THREE.Object3D;
    let rightArm: THREE.Object3D;
    let leftLeg: THREE.Object3D;
    let rightLeg: THREE.Object3D;
    let hitMeshes: THREE.Mesh[];
    let flashMaterials: THREE.MeshStandardMaterial[];
    let ownedMaterials: THREE.Material[];
    let baseEmissiveColors: number[];
    let baseEmissiveIntensities: number[];
    let usingGltfModel = false;

    if (this.getTemplateForVariant(variant)) {
      const rig = this.buildGltfRig(variant, id, stats);
      visualRoot = rig.visualRoot;
      bodyPivot = rig.bodyPivot;
      headPivot = rig.headPivot;
      towelMesh = rig.towelMesh;
      pinggaPole = rig.pinggaPole;
      wingL = rig.wingL;
      wingR = rig.wingR;
      tonguePivot = rig.tonguePivot;
      cigarTip = rig.cigarTip;
      bossAuraGroup = rig.bossAuraGroup;
      leftArm = rig.leftArm;
      rightArm = rig.rightArm;
      leftLeg = rig.leftLeg;
      rightLeg = rig.rightLeg;
      hitMeshes = rig.hitMeshes;
      flashMaterials = rig.flashMaterials;
      ownedMaterials = rig.ownedMaterials;
      baseEmissiveColors = rig.baseEmissiveColors;
      baseEmissiveIntensities = rig.baseEmissiveIntensities;
      usingGltfModel = true;
    } else {
      visualRoot = new THREE.Group();
      const fallbackPivot = new THREE.Group();
      visualRoot.add(fallbackPivot);
      bodyPivot = fallbackPivot;

      const skinMat = new THREE.MeshStandardMaterial({
        color: stats.skinColor,
        roughness: 0.78,
        metalness: 0.05,
      });
      const shirtMat = new THREE.MeshStandardMaterial({
        color: stats.shirtColor,
        roughness: 0.85,
        metalness: 0.08,
      });
      const pantsMat = new THREE.MeshStandardMaterial({
        color: stats.pantsColor,
        roughness: 0.9,
        metalness: 0.05,
      });
      const eyeMat = new THREE.MeshBasicMaterial({ color: stats.eyeColor });

      flashMaterials = [skinMat, shirtMat, pantsMat];
      ownedMaterials = [skinMat, shirtMat, pantsMat, eyeMat];
      baseEmissiveColors = [0x000000, 0x000000, 0x000000];
      baseEmissiveIntensities = [0, 0, 0];
      hitMeshes = [];

      const registerHitMesh = (mesh: THREE.Mesh, hitPart: 'head' | 'body' | 'legs') => {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData.zombieId = id;
        mesh.userData.hitPart = hitPart;
        hitMeshes.push(mesh);
      };

      const s = stats.scale;
      fallbackPivot.scale.setScalar(s);

      leftLeg = new THREE.Group();
      leftLeg.position.set(-0.17, 0.68, 0);
      const lLegMesh = new THREE.Mesh(this.legGeo, pantsMat);
      lLegMesh.position.y = -0.34;
      registerHitMesh(lLegMesh, 'legs');
      leftLeg.add(lLegMesh);

      rightLeg = new THREE.Group();
      rightLeg.position.set(0.17, 0.68, 0);
      const rLegMesh = new THREE.Mesh(this.legGeo, pantsMat);
      rLegMesh.position.y = -0.34;
      registerHitMesh(rLegMesh, 'legs');
      rightLeg.add(rLegMesh);

      const torso = new THREE.Mesh(this.torsoGeo, shirtMat);
      torso.position.y = 1.07;
      if (variant === ZombieVariant.TANK) {
        torso.scale.set(1.32, 1.05, 1.38);
      } else if (variant === ZombieVariant.RUNNER) {
        torso.scale.set(0.86, 1.0, 0.88);
        torso.rotation.x = 0.24;
      }
      registerHitMesh(torso, 'body');
      fallbackPivot.add(torso);

      const head = new THREE.Mesh(this.headGeo, skinMat);
      head.position.set(0, 1.72, variant === ZombieVariant.RUNNER ? 0.14 : 0.02);
      registerHitMesh(head, 'head');
      fallbackPivot.add(head);

      const leftEye = new THREE.Mesh(this.eyeGeo, eyeMat);
      leftEye.position.set(-0.1, 0.04, 0.235);
      const rightEye = new THREE.Mesh(this.eyeGeo, eyeMat);
      rightEye.position.set(0.1, 0.04, 0.235);
      head.add(leftEye, rightEye);

      const shoulderX = variant === ZombieVariant.TANK ? 0.56 : 0.44;
      leftArm = new THREE.Group();
      leftArm.position.set(-shoulderX, 1.36, 0);
      leftArm.rotation.x = -Math.PI / 2 + 0.18;
      const lArmMesh = new THREE.Mesh(this.armGeo, skinMat);
      lArmMesh.position.y = -0.28;
      if (variant === ZombieVariant.TANK) lArmMesh.scale.set(1.38, 1.15, 1.38);
      registerHitMesh(lArmMesh, 'body');
      leftArm.add(lArmMesh);

      rightArm = new THREE.Group();
      rightArm.position.set(shoulderX, 1.36, 0);
      rightArm.rotation.x = -Math.PI / 2 + 0.12;
      const rArmMesh = new THREE.Mesh(this.armGeo, skinMat);
      rArmMesh.position.y = -0.28;
      if (variant === ZombieVariant.TANK) rArmMesh.scale.set(1.38, 1.15, 1.38);
      registerHitMesh(rArmMesh, 'body');
      rightArm.add(rArmMesh);

      fallbackPivot.add(leftLeg, rightLeg, leftArm, rightArm);
    }

    root.add(visualRoot);

    // Diegetic overhead HP bar (floats cleanly above salakot tip when using GLB!)
    const hpBarGroup = new THREE.Group();
    hpBarGroup.position.y = stats.height + (usingGltfModel ? 0.48 : 0.34);
    hpBarGroup.visible = false;
    const hpBg = new THREE.Mesh(this.hpBgGeo, this.hpBgMat);
    const hpBarMat = new THREE.MeshBasicMaterial({ color: 0x38e27d, side: THREE.DoubleSide });
    const hpBarFill = new THREE.Mesh(this.hpFillGeo, hpBarMat);
    hpBarFill.position.z = 0.01;
    hpBarGroup.add(hpBg, hpBarFill);
    root.add(hpBarGroup);

    // Scale HP smoothly with the wave & player count (Aswang W15=2400; Kapre W30=4200; Tikbalang W45=5600...)
    const bossCoopMult = 1 + (this.coopPlayerCount - 1) * 0.55;
    const maxHp = explicit
      ? explicit.maxHp
      : variant === ZombieVariant.TIKBALANG_BOSS
        ? Math.round(stats.hp * (1 + Math.max(0, hpMult - 8.04) * 0.25) * bossCoopMult)
        : variant === ZombieVariant.KAPRE_BOSS
          ? Math.round(stats.hp * (1 + Math.max(0, hpMult - 5.64) * 0.25) * bossCoopMult)
          : variant === ZombieVariant.BOSS
            ? Math.round(stats.hp * (1 + Math.max(0, hpMult - 3.24) * 0.25) * bossCoopMult)
            : Math.round(stats.hp * hpMult);

    this.group.add(root);

    this.zombies.push({
      id,
      variant,
      stats,
      root,
      visualRoot,
      bodyPivot,
      headPivot,
      towelMesh,
      pinggaPole,
      wingL,
      wingR,
      tonguePivot,
      cigarTip,
      cigarSmokeTimer: 0.12,
      bossAuraGroup,
      bossSkillState: 'NONE',
      bossSkillTimer: 0,
      bossSkillCooldown: 3.2,
      bossSummonUsed: false,
      bossSwoopStart: new THREE.Vector3(),
      bossSwoopTarget: new THREE.Vector3(),
      bossSwoopDuration: 0.72,
      wingPhase: Math.random() * Math.PI * 2,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      hitMeshes,
      flashMaterials,
      ownedMaterials,
      baseEmissiveColors,
      baseEmissiveIntensities,
      usingGltfModel,
      hpBarGroup,
      hpBarFill,
      hpBarMat,
      hp: maxHp,
      maxHp,
      pos: new THREE.Vector3(sx, sy, sz),
      vel: new THREE.Vector3(),
      radius: stats.radius,
      walkPhase: Math.random() * Math.PI * 2,
      attackTimer: 0.4,
      flashTimer: 0,
      swingTimer: 0,
      dying: false,
      deathTimer: 0,
      stunTimer: 0,
      knockbackVel: new THREE.Vector3(),
      stunRing: null,
    });
    this.hitMeshesDirty = true;
  }

  public stunZombie(id: number, duration: number): void {
    const z = this.zombies.find((item) => item.id === id && !item.dying);
    if (!z) return;
    if (this.remoteGuestMode) {
      this.remoteCallbacks?.onRequestCc(id, duration);
    }
    // Bosses still get snapped cleanly, slightly shorter duration than regular horde
    const isBoss =
      z.variant === ZombieVariant.BOSS ||
      z.variant === ZombieVariant.KAPRE_BOSS ||
      z.variant === ZombieVariant.TIKBALANG_BOSS;
    const dur = isBoss ? Math.max(duration * 0.65, 1.8) : duration;
    z.stunTimer = Math.max(z.stunTimer, dur);
    if (!z.stunRing) {
      const ring = new THREE.Mesh(this.stunRingGeo, this.stunRingMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = z.stats.height + 0.18;
      z.root.add(ring);
      z.stunRing = ring;
    }
    z.stunRing.visible = true;
  }

  public applyKnockback(id: number, dir: THREE.Vector3, strength: number): void {
    const z = this.zombies.find((item) => item.id === id && !item.dying);
    if (!z) return;
    if (this.remoteGuestMode) {
      this.remoteCallbacks?.onRequestCc(id, undefined, dir.x, dir.z, strength);
      return;
    }
    const isBoss =
      z.variant === ZombieVariant.BOSS ||
      z.variant === ZombieVariant.KAPRE_BOSS ||
      z.variant === ZombieVariant.TIKBALANG_BOSS;
    const mult = isBoss ? 0.35 : z.variant === ZombieVariant.TANK ? 0.58 : 1.0;
    z.knockbackVel.x += dir.x * strength * mult;
    z.knockbackVel.z += dir.z * strength * mult;
  }

  public damageZombie(id: number, amount: number, isHeadshot = false): ZombieDamageResult {
    const z = this.zombies.find((item) => item.id === id && !item.dying);
    if (!z) return { hit: false, killed: false, cashDrop: 0 };

    // On a multiplayer guest, predict flash/HP visually and let host confirm kills & cash
    if (this.remoteGuestMode) {
      this.remoteCallbacks?.onRequestDamage(id, amount, isHeadshot);
      z.flashTimer = 0.11;
      for (const mat of z.flashMaterials) {
        mat.emissive.setHex(0xff1e1e);
        mat.emissiveIntensity = 1.65;
      }
      const predHp = Math.max(0, z.hp - amount);
      const ratio = Math.max(0, predHp / Math.max(1, z.maxHp));
      z.hpBarGroup.visible = true;
      z.hpBarFill.scale.x = Math.max(0.01, ratio);
      z.hpBarFill.position.x = -(1 - ratio) * 0.43;
      z.hpBarMat.color.setHex(ratio > 0.5 ? 0x38e27d : ratio > 0.25 ? 0xf5b942 : 0xff4d57);
      return { hit: true, killed: false, cashDrop: 0 };
    }

    z.hp -= amount;
    z.flashTimer = 0.11;
    for (const mat of z.flashMaterials) {
      mat.emissive.setHex(0xff1e1e);
      mat.emissiveIntensity = 1.65;
    }

    // Show & update overhead HP bar
    const ratio = Math.max(0, z.hp / z.maxHp);
    z.hpBarGroup.visible = true;
    z.hpBarFill.scale.x = Math.max(0.01, ratio);
    z.hpBarFill.position.x = -(1 - ratio) * 0.43;
    z.hpBarMat.color.setHex(ratio > 0.5 ? 0x38e27d : ratio > 0.25 ? 0xf5b942 : 0xff4d57);

    if (z.hp <= 0) {
      z.dying = true;
      z.deathTimer = 0.9;
      z.hpBarGroup.visible = false;
      this.hitMeshesDirty = true;
      this.sfx.playZombieDeath();

      // Bonus cash on headshot kill!
      const cash = isHeadshot ? Math.round(z.stats.cashDrop * 1.25) : z.stats.cashDrop;
      this.spawnCashDropEffect(z.pos, z.stats.height * 0.6);
      return { hit: true, killed: true, cashDrop: cash };
    }

    return { hit: true, killed: false, cashDrop: 0 };
  }

  public triggerRemoteKill(id: number): void {
    const z = this.zombies.find((item) => item.id === id && !item.dying);
    if (!z) return;
    z.dying = true;
    z.deathTimer = 0.9;
    z.hp = 0;
    z.hpBarGroup.visible = false;
    this.hitMeshesDirty = true;
    this.sfx.playZombieDeath();
    this.spawnCashDropEffect(z.pos, z.stats.height * 0.6);
  }

  private spawnCashDropEffect(pos: THREE.Vector3, height: number): void {
    const drop = new THREE.Group();
    const bill = new THREE.Mesh(this.cashBillGeo, this.cashBillMat);
    const band = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.19, 0.05), this.cashBandMat);
    drop.add(bill, band);
    drop.position.set(pos.x, pos.y + height, pos.z);
    this.group.add(drop);
    this.cashDrops.push({ mesh: drop, velY: 3.8, life: 0.9, maxLife: 0.9 });
  }

  public getNearestAliveZombie(
    origin: THREE.Vector3,
    maxRange: number,
    canSeeFn?: (targetPos: THREE.Vector3) => boolean,
  ): ZombieEntity | null {
    let best: ZombieEntity | null = null;
    let bestDistSq = maxRange * maxRange;

    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (z.dying) continue;
      const dx = z.pos.x - origin.x;
      const dy = z.pos.y + z.stats.height * 0.55 - origin.y;
      const dz = z.pos.z - origin.z;
      const dSq = dx * dx + dy * dy + dz * dz;
      if (dSq < bestDistSq) {
        if (canSeeFn) {
          this.tmpTarget.set(z.pos.x, z.pos.y + z.stats.height * 0.6, z.pos.z);
          if (!canSeeFn(this.tmpTarget)) continue;
        }
        bestDistSq = dSq;
        best = z;
      }
    }
    return best;
  }

  private spawnBalutProjectile(z: ZombieEntity, targetPos: THREE.Vector3): void {
    const start = new THREE.Vector3(z.pos.x, z.pos.y + 1.38, z.pos.z);
    // Lead slightly forward toward player torso/eye height
    const toX = targetPos.x - start.x;
    const toY = (targetPos.y + 1.15) - start.y;
    const toZ = targetPos.z - start.z;
    const horizDist = Math.hypot(toX, toZ);
    const speed = 15.5;
    const flightTime = Math.max(0.22, horizDist / speed);
    const gravity = 11.5;

    const vel = new THREE.Vector3(
      toX / flightTime,
      toY / flightTime + 0.5 * gravity * flightTime,
      toZ / flightTime,
    );

    let mesh: THREE.Object3D;
    if (this.balutEggTemplate) {
      mesh = this.balutEggTemplate.clone(true);
      mesh.scale.setScalar(1.05);
    } else {
      mesh = new THREE.Mesh(this.fallbackEggGeo, this.fallbackEggMat);
    }
    mesh.position.copy(start);
    this.group.add(mesh);

    this.balutProjectiles.push({
      mesh,
      pos: start,
      vel,
      damage: z.stats.damage,
      life: 3.2,
    });
    this.fxEmitter?.({
      kind: 'balut_proj',
      x: round2(start.x),
      y: round2(start.y),
      z: round2(start.z),
      vx: round2(vel.x),
      vy: round2(vel.y),
      vz: round2(vel.z),
    });
  }

  private spawnBalutSplat(pos: THREE.Vector3): void {
    this.fxEmitter?.({ kind: 'balut_splat', x: round2(pos.x), y: round2(pos.y), z: round2(pos.z) });
    for (let i = 0; i < 8; i++) {
      const mat = i % 2 === 0 ? this.splatYolkMat : this.splatShellMat;
      const mesh = new THREE.Mesh(this.splatGeo, mat);
      mesh.position.copy(pos);
      const scale = 0.7 + Math.random() * 0.7;
      mesh.scale.setScalar(scale);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 6.5,
        2.0 + Math.random() * 3.8,
        (Math.random() - 0.5) * 6.5,
      );
      this.group.add(mesh);
      this.splatParticles.push({ mesh, vel, life: 0.35 + Math.random() * 0.22 });
    }
  }

  private spawnVioletBurst(pos: THREE.Vector3, count = 14): void {
    this.fxEmitter?.({ kind: 'violet', x: round2(pos.x), y: round2(pos.y), z: round2(pos.z), count });
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.splatGeo, this.splatVioletMat);
      mesh.position.copy(pos);
      const s = 1.0 + Math.random() * 1.1;
      mesh.scale.setScalar(s);
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 5.8;
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 2.2 + Math.random() * 4.5, Math.sin(ang) * spd);
      this.group.add(mesh);
      this.splatParticles.push({ mesh, vel, life: 0.48 + Math.random() * 0.25 });
    }
  }

  private spawnGoldSparkBurst(pos: THREE.Vector3, count = 16): void {
    this.fxEmitter?.({ kind: 'gold', x: round2(pos.x), y: round2(pos.y), z: round2(pos.z), count });
    for (let i = 0; i < count; i++) {
      const mat = i % 3 === 0 ? this.splatShellMat : this.splatGoldMat;
      const mesh = new THREE.Mesh(this.splatGeo, mat);
      mesh.position.copy(pos);
      mesh.scale.setScalar(1.0 + Math.random() * 1.15);
      const ang = Math.random() * Math.PI * 2;
      const spd = 3.5 + Math.random() * 8.0;
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 2.5 + Math.random() * 5.2, Math.sin(ang) * spd);
      this.group.add(mesh);
      this.splatParticles.push({ mesh, vel, life: 0.42 + Math.random() * 0.24 });
    }
  }

  private spawnTikbalangLightningVolley(boss: ZombieEntity, playerFootPos: THREE.Vector3): void {
    const origin = new THREE.Vector3(boss.pos.x, boss.pos.y + 2.55, boss.pos.z);
    const dx = playerFootPos.x - origin.x;
    const dz = playerFootPos.z - origin.z;
    const baseYaw = Math.atan2(dx, dz);
    const speed = 28.0;
    for (let i = 0; i < 3; i++) {
      const spread = (i - 1) * 0.16;
      const yaw = baseYaw + spread;
      const vel = new THREE.Vector3(Math.sin(yaw) * speed, -0.55, Math.cos(yaw) * speed);
      const mesh = new THREE.Mesh(this.lightningBoltGeo, this.lightningBoltMat);
      mesh.position.copy(origin);
      mesh.rotation.y = yaw;
      this.group.add(mesh);
      this.lightningBolts.push({ mesh, pos: origin.clone(), vel, damage: 20, life: 2.2 });
      this.fxEmitter?.({
        kind: 'bolt_proj',
        x: round2(origin.x),
        y: round2(origin.y),
        z: round2(origin.z),
        vx: round2(vel.x),
        vy: round2(vel.y),
        vz: round2(vel.z),
      });
    }
    this.spawnGoldSparkBurst(origin, 14);
  }

  private spawnTikbalangStampedeMinions(boss: ZombieEntity): void {
    for (let k = 0; k < 3; k++) {
      if (this.remainingCount >= MAX_ALIVE_ZOMBIES) break;
      const ang = (k / 3) * Math.PI * 2 + Math.random() * 0.4;
      const mx = Math.max(-(ARENA_HALF - 2.5), Math.min(ARENA_HALF - 2.5, boss.pos.x + Math.cos(ang) * 3.8));
      const mz = Math.max(-(ARENA_HALF - 2.5), Math.min(ARENA_HALF - 2.5, boss.pos.z + Math.sin(ang) * 3.8));
      this.spawnZombie(ZombieVariant.RUNNER, 1.85, k % this.arena.spawnGates.length, 0);
      const spawned = this.zombies[this.zombies.length - 1];
      spawned.pos.set(mx, this.arena.getGroundHeight(mx, mz), mz);
      spawned.root.position.copy(spawned.pos);
      this.spawnGoldSparkBurst(spawned.pos.clone().add(new THREE.Vector3(0, 1.0, 0)), 10);
    }
  }

  private spawnEmberRockBurst(pos: THREE.Vector3, count = 18): void {
    this.fxEmitter?.({ kind: 'ember', x: round2(pos.x), y: round2(pos.y), z: round2(pos.z), count });
    for (let i = 0; i < count; i++) {
      const mat = i % 2 === 0 ? this.splatEmberMat : this.splatRockMat;
      const mesh = new THREE.Mesh(this.splatGeo, mat);
      mesh.position.copy(pos);
      const s = i % 2 === 0 ? 1.1 + Math.random() * 1.1 : 1.6 + Math.random() * 1.6;
      mesh.scale.setScalar(s);
      const ang = Math.random() * Math.PI * 2;
      const spd = 3.2 + Math.random() * 7.2;
      const vel = new THREE.Vector3(Math.cos(ang) * spd, 3.0 + Math.random() * 5.8, Math.sin(ang) * spd);
      this.group.add(mesh);
      this.splatParticles.push({ mesh, vel, life: 0.52 + Math.random() * 0.28 });
    }
  }

  private spawnSmokePuff(pos: THREE.Vector3, scale = 1.0, opacity = 0.55, colorHex = 0xd2d4d8, riseSpeed = 1.6, growRate = 2.1, maxLife = 1.35): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.smokeGeo, mat);
    mesh.position.copy(pos);
    mesh.scale.setScalar(scale);
    this.group.add(mesh);
    const vel = new THREE.Vector3(
      (Math.random() - 0.5) * 0.9,
      riseSpeed + Math.random() * 0.7,
      (Math.random() - 0.5) * 0.9,
    );
    this.smokeParticles.push({ mesh, mat, vel, life: maxLife, maxLife, growRate });
  }

  private spawnKapreBoulderBarrage(boss: ZombieEntity, playerFootPos: THREE.Vector3): void {
    const origin = new THREE.Vector3(boss.pos.x, boss.pos.y + 2.4, boss.pos.z);
    const dx = playerFootPos.x - origin.x;
    const dz = playerFootPos.z - origin.z;
    const baseYaw = Math.atan2(dx, dz);
    const horizDist = Math.hypot(dx, dz);
    const speed = 17.5;
    const flightTime = Math.max(0.32, horizDist / speed);
    const gravity = 11.5;
    const toY = (playerFootPos.y + 1.1) - origin.y;
    const vy = toY / flightTime + 0.5 * gravity * flightTime;

    for (let i = 0; i < 3; i++) {
      const spread = (i - 1) * 0.19;
      const yaw = baseYaw + spread;
      const vel = new THREE.Vector3(Math.sin(yaw) * speed, vy + (i === 1 ? 0.4 : 0), Math.cos(yaw) * speed);
      const mesh = new THREE.Mesh(this.boulderGeo, this.boulderMat);
      mesh.position.copy(origin);
      this.group.add(mesh);
      this.boulderProjectiles.push({ mesh, pos: origin.clone(), vel, damage: 22, life: 3.6 });
      this.fxEmitter?.({
        kind: 'boulder_proj',
        x: round2(origin.x),
        y: round2(origin.y),
        z: round2(origin.z),
        vx: round2(vel.x),
        vy: round2(vel.y),
        vz: round2(vel.z),
      });
    }
    this.spawnEmberRockBurst(origin, 12);
  }

  private spawnKapreSmokeMinions(boss: ZombieEntity): void {
    // Huge billowing cigar smoke cloud around Kapre Brute!
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      const p = new THREE.Vector3(
        boss.pos.x + Math.cos(a) * (1.2 + Math.random() * 2.4),
        boss.pos.y + 0.8 + Math.random() * 1.4,
        boss.pos.z + Math.sin(a) * (1.2 + Math.random() * 2.4),
      );
      this.spawnSmokePuff(p, 2.2 + Math.random() * 1.8, 0.52, k % 3 === 0 ? 0x5c534c : 0xcbc8c2, 1.3, 2.6, 1.75);
    }
    const summons: ZombieVariant[] = [
      ZombieVariant.RUNNER,
      ZombieVariant.RUNNER,
      ZombieVariant.TANK,
    ];
    for (let k = 0; k < summons.length; k++) {
      if (this.remainingCount >= MAX_ALIVE_ZOMBIES) break;
      const ang = (k / summons.length) * Math.PI * 2 + Math.random() * 0.4;
      const mx = Math.max(-(ARENA_HALF - 2.5), Math.min(ARENA_HALF - 2.5, boss.pos.x + Math.cos(ang) * 4.0));
      const mz = Math.max(-(ARENA_HALF - 2.5), Math.min(ARENA_HALF - 2.5, boss.pos.z + Math.sin(ang) * 4.0));
      this.spawnZombie(summons[k], 1.5, k % this.arena.spawnGates.length, 0);
      const spawned = this.zombies[this.zombies.length - 1];
      spawned.pos.set(mx, this.arena.getGroundHeight(mx, mz), mz);
      spawned.root.position.copy(spawned.pos);
      this.spawnEmberRockBurst(spawned.pos.clone().add(new THREE.Vector3(0, 1.1, 0)), 10);
    }
  }

  private spawnShockwaveRing(pos: THREE.Vector3, maxRadius: number, color = 0xc84bff): void {
    this.fxEmitter?.({
      kind: 'shockwave',
      x: round2(pos.x),
      y: round2(pos.y),
      z: round2(pos.z),
      radius: round2(maxRadius),
      color,
    });
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.shockwaveGeo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(pos.x, this.arena.getGroundHeight(pos.x, pos.z) + 0.14, pos.z);
    mesh.scale.setScalar(0.5);
    this.group.add(mesh);
    this.shockwaves.push({ mesh, mat, life: 0.55, maxLife: 0.55, maxRadius });
  }

  private spawnShadowBarrage(boss: ZombieEntity, playerFootPos: THREE.Vector3): void {
    const origin = new THREE.Vector3(boss.pos.x, boss.pos.y + 2.15, boss.pos.z);
    const dx = playerFootPos.x - origin.x;
    const dz = playerFootPos.z - origin.z;
    const baseYaw = Math.atan2(dx, dz);
    const speed = 15.0;
    const count = 5;
    for (let i = 0; i < count; i++) {
      const spread = (i - (count - 1) / 2) * 0.20;
      const yaw = baseYaw + spread;
      const vel = new THREE.Vector3(Math.sin(yaw) * speed, -0.35, Math.cos(yaw) * speed);
      const mesh = new THREE.Mesh(this.shadowOrbGeo, this.shadowOrbMat);
      mesh.position.copy(origin);
      this.group.add(mesh);
      this.shadowOrbs.push({ mesh, pos: origin.clone(), vel, damage: 14, life: 3.0 });
      this.fxEmitter?.({
        kind: 'shadow_proj',
        x: round2(origin.x),
        y: round2(origin.y),
        z: round2(origin.z),
        vx: round2(vel.x),
        vy: round2(vel.y),
        vz: round2(vel.z),
      });
    }
    this.spawnVioletBurst(origin, 10);
  }

  private spawnBossMinions(boss: ZombieEntity): void {
    const summons: ZombieVariant[] = [
      ZombieVariant.RUNNER,
      ZombieVariant.RUNNER,
      ZombieVariant.RANGED,
    ];
    for (let k = 0; k < summons.length; k++) {
      if (this.remainingCount >= MAX_ALIVE_ZOMBIES) break;
      const ang = (k / summons.length) * Math.PI * 2 + Math.random() * 0.4;
      const mx = Math.max(-(ARENA_HALF - 2.5), Math.min(ARENA_HALF - 2.5, boss.pos.x + Math.cos(ang) * 3.4));
      const mz = Math.max(-(ARENA_HALF - 2.5), Math.min(ARENA_HALF - 2.5, boss.pos.z + Math.sin(ang) * 3.4));
      this.spawnZombie(summons[k], 1.25, k % this.arena.spawnGates.length, 0);
      const spawned = this.zombies[this.zombies.length - 1];
      spawned.pos.set(mx, this.arena.getGroundHeight(mx, mz), mz);
      spawned.root.position.copy(spawned.pos);
      this.spawnVioletBurst(spawned.pos.clone().add(new THREE.Vector3(0, 1.0, 0)), 10);
    }
  }

  public spawnRemoteFx(fx: ZombieFxPayload): void {
    const savedEmitter = this.fxEmitter;
    this.fxEmitter = null;
    try {
      const p = new THREE.Vector3(fx.x, fx.y, fx.z);
      switch (fx.kind) {
        case 'shockwave':
          this.spawnShockwaveRing(p, fx.radius ?? 4.5, fx.color ?? 0xc84bff);
          break;
        case 'violet':
          this.spawnVioletBurst(p, fx.count ?? 10);
          break;
        case 'gold':
          this.spawnGoldSparkBurst(p, fx.count ?? 12);
          break;
        case 'ember':
          this.spawnEmberRockBurst(p, fx.count ?? 12);
          break;
        case 'smoke':
          this.spawnSmokePuff(p, 1.4, 0.45, fx.color ?? 0xcbc8c2, 1.4, 2.2, 1.1);
          break;
        case 'balut_splat':
          this.spawnBalutSplat(p);
          break;
        case 'balut_proj': {
          const mesh = this.balutEggTemplate
            ? this.balutEggTemplate.clone(true)
            : new THREE.Mesh(this.fallbackEggGeo, this.fallbackEggMat);
          if (this.balutEggTemplate) mesh.scale.setScalar(1.05);
          mesh.position.copy(p);
          this.group.add(mesh);
          this.balutProjectiles.push({
            mesh,
            pos: p,
            vel: new THREE.Vector3(fx.vx ?? 0, fx.vy ?? 0, fx.vz ?? 0),
            damage: 0,
            life: 3.2,
          });
          break;
        }
        case 'shadow_proj': {
          const mesh = new THREE.Mesh(this.shadowOrbGeo, this.shadowOrbMat);
          mesh.position.copy(p);
          this.group.add(mesh);
          this.shadowOrbs.push({
            mesh,
            pos: p,
            vel: new THREE.Vector3(fx.vx ?? 0, fx.vy ?? 0, fx.vz ?? 0),
            damage: 0,
            life: 3.0,
          });
          break;
        }
        case 'boulder_proj': {
          const mesh = new THREE.Mesh(this.boulderGeo, this.boulderMat);
          mesh.position.copy(p);
          this.group.add(mesh);
          this.boulderProjectiles.push({
            mesh,
            pos: p,
            vel: new THREE.Vector3(fx.vx ?? 0, fx.vy ?? 0, fx.vz ?? 0),
            damage: 0,
            life: 3.6,
          });
          break;
        }
        case 'bolt_proj': {
          const vel = new THREE.Vector3(fx.vx ?? 0, fx.vy ?? 0, fx.vz ?? 0);
          const mesh = new THREE.Mesh(this.lightningBoltGeo, this.lightningBoltMat);
          mesh.position.copy(p);
          mesh.rotation.y = Math.atan2(vel.x, vel.z);
          this.group.add(mesh);
          this.lightningBolts.push({ mesh, pos: p, vel, damage: 0, life: 2.2 });
          break;
        }
      }
    } finally {
      this.fxEmitter = savedEmitter;
    }
  }

  public exportNetSnapshots(): NetZombieTuple[] {
    const out: NetZombieTuple[] = [];
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      const vCode = Math.max(0, ZOMBIE_VARIANT_CODES.indexOf(z.variant));
      const sCode = Math.max(0, BOSS_SKILL_CODES.indexOf(z.bossSkillState));
      let flags = 0;
      if (z.dying) flags |= 1;
      if (z.stunTimer > 0) flags |= 2;
      if (z.swingTimer > 0) flags |= 4;
      if (z.flashTimer > 0) flags |= 8;
      out.push([
        z.id,
        vCode,
        round2(z.root.position.x),
        round2(z.root.position.y),
        round2(z.root.position.z),
        round2(z.root.rotation.y),
        Math.max(0, Math.round(z.hp)),
        z.maxHp,
        flags,
        round2(z.walkPhase),
        sCode,
      ]);
    }
    return out;
  }

  public applyNetSnapshots(tuples: NetZombieTuple[], bossInfo: NetBossHudInfo | null): void {
    this.remoteBossInfo = bossInfo;
    const seen = new Set<number>();
    let added = false;

    for (let i = 0; i < tuples.length; i++) {
      const [id, vCode, x, y, zPos, yaw, hp, maxHp, flags, walkPhase, sCode] = tuples[i];
      seen.add(id);
      let z = this.zombies.find((item) => item.id === id);
      if (!z) {
        const variant = ZOMBIE_VARIANT_CODES[vCode] ?? ZombieVariant.STANDARD;
        this.spawnZombie(variant, 1, 0, 0, { id, x, y, z: zPos, maxHp });
        z = this.zombies[this.zombies.length - 1];
        z.root.rotation.y = yaw;
        added = true;
      }

      this.remoteTargets.set(id, { x, y, z: zPos, yaw });
      z.hp = hp;
      z.maxHp = maxHp;
      z.walkPhase = walkPhase;
      z.bossSkillState = BOSS_SKILL_CODES[sCode] ?? 'NONE';

      const isDying = (flags & 1) !== 0;
      const isStunned = (flags & 2) !== 0;
      const isSwinging = (flags & 4) !== 0;
      const isFlashing = (flags & 8) !== 0;

      if (isDying && !z.dying) {
        z.dying = true;
        z.deathTimer = 0.9;
        z.hpBarGroup.visible = false;
        this.hitMeshesDirty = true;
        this.spawnCashDropEffect(z.pos, z.stats.height * 0.6);
      }

      if (!z.dying && hp < maxHp) {
        const ratio = Math.max(0, hp / Math.max(1, maxHp));
        z.hpBarGroup.visible = true;
        z.hpBarFill.scale.x = Math.max(0.01, ratio);
        z.hpBarFill.position.x = -(1 - ratio) * 0.43;
        z.hpBarMat.color.setHex(ratio > 0.5 ? 0x38e27d : ratio > 0.25 ? 0xf5b942 : 0xff4d57);
      }

      z.stunTimer = isStunned ? Math.max(z.stunTimer, 0.25) : 0;
      if (isStunned && !z.stunRing) {
        const ring = new THREE.Mesh(this.stunRingGeo, this.stunRingMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.y = z.stats.height + 0.18;
        z.root.add(ring);
        z.stunRing = ring;
      }
      if (z.stunRing) z.stunRing.visible = isStunned;

      if (isSwinging && z.swingTimer <= 0.05) {
        z.swingTimer = 0.28;
      }
      if (isFlashing && z.flashTimer <= 0.02) {
        z.flashTimer = 0.11;
        for (const mat of z.flashMaterials) {
          mat.emissive.setHex(0xff1e1e);
          mat.emissiveIntensity = 1.65;
        }
      }
    }

    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      if (!seen.has(z.id)) {
        this.remoteTargets.delete(z.id);
        this.disposeZombie(z);
        this.zombies.splice(i, 1);
        added = true;
      }
    }

    if (added) {
      this.hitMeshesDirty = true;
    }
  }

  public updateRemoteVisuals(dt: number, cameraPos: THREE.Vector3): void {
    // Advance visual-only projectiles & particles
    this.updateProjectiles(dt, [], null, () => undefined);

    // Cash drops
    for (let i = this.cashDrops.length - 1; i >= 0; i--) {
      const c = this.cashDrops[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.group.remove(c.mesh);
        this.cashDrops.splice(i, 1);
      } else {
        c.velY -= 7.5 * dt;
        c.mesh.position.y += c.velY * dt;
        c.mesh.rotation.y += dt * 7.5;
        c.mesh.scale.setScalar(Math.min(1, c.life / (c.maxLife * 0.35)));
      }
    }

    const posBlend = Math.min(1, dt * 15);
    const rotBlend = Math.min(1, dt * 14);
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      if (z.flashTimer > 0) {
        z.flashTimer -= dt;
        if (z.flashTimer <= 0) {
          for (let m = 0; m < z.flashMaterials.length; m++) {
            z.flashMaterials[m].emissive.setHex(z.baseEmissiveColors[m]);
            z.flashMaterials[m].emissiveIntensity = z.baseEmissiveIntensities[m];
          }
        }
      }

      if (z.dying) {
        z.deathTimer -= dt;
        const fallProgress = Math.min(1, (0.9 - z.deathTimer) / 0.32);
        z.bodyPivot.rotation.x = -fallProgress * (Math.PI / 2);
        if (z.wingL && z.wingR) {
          z.wingL.rotation.y = fallProgress * 0.95;
          z.wingR.rotation.y = -fallProgress * 0.95;
        }
        if (z.bossAuraGroup) z.bossAuraGroup.visible = false;
        if (z.deathTimer < 0.35) z.root.position.y -= dt * 1.6;
        continue;
      }

      const tgt = this.remoteTargets.get(z.id);
      if (tgt) {
        z.pos.x += (tgt.x - z.pos.x) * posBlend;
        z.pos.y += (tgt.y - z.pos.y) * posBlend;
        z.pos.z += (tgt.z - z.pos.z) * posBlend;
        z.root.position.copy(z.pos);
        z.root.rotation.y = this.lerpAngle(z.root.rotation.y, tgt.yaw, rotBlend);
      }

      if (z.hpBarGroup.visible) {
        z.hpBarGroup.lookAt(cameraPos);
      }
      z.swingTimer = Math.max(0, z.swingTimer - dt);

      if (z.stunTimer > 0 && z.stunRing) {
        z.stunRing.rotation.z += dt * 7.5;
        z.bodyPivot.rotation.z = Math.sin(performance.now() * 0.018) * 0.08;
        continue;
      }

      const legSwing = Math.sin(z.walkPhase) * (
        z.variant === ZombieVariant.RUNNER ? 0.85 : z.variant === ZombieVariant.TANK ? 0.44 : 0.56
      );
      z.leftLeg.rotation.x = legSwing;
      z.rightLeg.rotation.x = -legSwing;
      z.bodyPivot.position.y = Math.abs(Math.sin(z.walkPhase)) * 0.06;

      if (z.variant === ZombieVariant.BOSS) {
        z.wingPhase += dt * (z.bossSkillState === 'NONE' ? 5.2 : 11.5);
        if (z.bossAuraGroup) z.bossAuraGroup.rotation.y += dt * 1.85;
        if (z.wingL && z.wingR) {
          const flap = Math.sin(z.wingPhase) * 0.45;
          z.wingL.rotation.y = flap;
          z.wingR.rotation.y = -flap;
        }
      } else if (z.variant === ZombieVariant.KAPRE_BOSS) {
        if (z.bossAuraGroup) z.bossAuraGroup.rotation.y += dt * 1.4;
        z.cigarSmokeTimer -= dt;
        if (z.cigarSmokeTimer <= 0 && z.cigarTip) {
          z.cigarSmokeTimer = 0.22;
          z.cigarTip.getWorldPosition(this.tmpVec);
          this.spawnSmokePuff(this.tmpVec, 0.68, 0.48, 0xd8dadf, 1.8, 1.6, 1.1);
        }
      } else if (z.variant === ZombieVariant.TIKBALANG_BOSS) {
        if (z.bossAuraGroup) z.bossAuraGroup.rotation.y += dt * 3.1;
      }

      if (z.swingTimer > 0) {
        const swipe = Math.sin((z.swingTimer / 0.28) * Math.PI);
        z.leftArm.rotation.x = -Math.PI / 2 - swipe * 0.75;
        z.rightArm.rotation.x = -Math.PI / 2 - swipe * 0.75;
      } else if (!z.usingGltfModel || z.variant === ZombieVariant.STANDARD) {
        const wave = Math.sin(z.walkPhase * 0.9) * 0.18;
        z.leftArm.rotation.x = -Math.PI / 2 + 0.24 + wave;
        z.rightArm.rotation.x = -Math.PI / 2 + 0.18 - wave;
      }
    }
  }

  private findClosestLivingTarget(
    origin: THREE.Vector3,
    targets: PlayerTarget[],
  ): PlayerTarget | null {
    let best: PlayerTarget | null = null;
    let bestSq = Infinity;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      if (!t.alive) continue;
      const dx = t.footPos.x - origin.x;
      const dz = t.footPos.z - origin.z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestSq) {
        bestSq = dSq;
        best = t;
      }
    }
    return best;
  }

  private updateProjectiles(
    dt: number,
    playerTargets: PlayerTarget[],
    defenseManager: DefenseManager | null,
    onDamagePlayer: (amount: number, targetId: string) => void,
  ): void {
    const gravity = 11.5;

    for (let i = this.shadowOrbs.length - 1; i >= 0; i--) {
      const o = this.shadowOrbs[i];
      o.life -= dt;
      o.pos.addScaledVector(o.vel, dt);
      o.mesh.position.copy(o.pos);
      const pulse = 0.92 + Math.sin(o.life * 20) * 0.16;
      o.mesh.scale.setScalar(pulse);

      let hit = false;
      for (let ti = 0; ti < playerTargets.length; ti++) {
        const t = playerTargets[ti];
        if (!t.alive) continue;
        const horiz = Math.hypot(o.pos.x - t.footPos.x, o.pos.z - t.footPos.z);
        if (horiz < 0.85 && o.pos.y >= t.footPos.y && o.pos.y <= t.footPos.y + 2.0) {
          onDamagePlayer(o.damage, t.id);
          hit = true;
          break;
        }
      }
      if (!hit && (Math.abs(o.pos.x) > ARENA_HALF - 0.8 || Math.abs(o.pos.z) > ARENA_HALF - 0.8)) hit = true;
      if (!hit) {
        for (const obs of this.arena.obstacles) {
          if (obs.x === 0 && obs.z === 0) continue;
          if (Math.abs(o.pos.x - obs.x) < obs.halfX + 0.18 && Math.abs(o.pos.z - obs.z) < obs.halfZ + 0.18 && o.pos.y < obs.height) {
            hit = true;
            break;
          }
        }
      }
      if (!hit && defenseManager) {
        const hitDef = defenseManager.findBlockingDefense(o.pos, this.tmpVec.copy(o.vel).normalize(), 0.5);
        if (hitDef) {
          defenseManager.damageDefense(hitDef.id, o.damage);
          hit = true;
        }
      }
      if (hit || o.life <= 0) {
        if (hit && !this.remoteGuestMode) this.spawnVioletBurst(o.pos, 7);
        this.group.remove(o.mesh);
        this.shadowOrbs.splice(i, 1);
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const r = this.shockwaves[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.group.remove(r.mesh);
        r.mat.dispose();
        this.shockwaves.splice(i, 1);
      } else {
        const t = 1 - r.life / r.maxLife;
        r.mesh.scale.setScalar(0.5 + t * r.maxRadius);
        r.mat.opacity = (1 - t) * 0.9;
      }
    }

    for (let i = this.balutProjectiles.length - 1; i >= 0; i--) {
      const p = this.balutProjectiles[i];
      p.life -= dt;
      p.vel.y -= gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      p.mesh.rotation.x += dt * 11.5;
      p.mesh.rotation.z += dt * 7.5;

      let impacted = false;

      // Hit any living player torso/head capsule check
      for (let ti = 0; ti < playerTargets.length; ti++) {
        const t = playerTargets[ti];
        if (!t.alive) continue;
        const dx = p.pos.x - t.footPos.x;
        const dz = p.pos.z - t.footPos.z;
        const horiz = Math.hypot(dx, dz);
        if (horiz < 0.78 && p.pos.y >= t.footPos.y && p.pos.y <= t.footPos.y + 1.95) {
          onDamagePlayer(p.damage, t.id);
          impacted = true;
          break;
        }
      }

      // Hit arena floor / walls / obstacles
      if (!impacted) {
        const groundY = this.arena.getGroundHeight(p.pos.x, p.pos.z);
        if (p.pos.y <= groundY + 0.14 || Math.abs(p.pos.x) > ARENA_HALF - 0.8 || Math.abs(p.pos.z) > ARENA_HALF - 0.8) {
          impacted = true;
        } else {
          for (const obs of this.arena.obstacles) {
            if (obs.x === 0 && obs.z === 0) continue;
            if (
              Math.abs(p.pos.x - obs.x) < obs.halfX + 0.12 &&
              Math.abs(p.pos.z - obs.z) < obs.halfZ + 0.12 &&
              p.pos.y < obs.height
            ) {
              impacted = true;
              break;
            }
          }
        }
      }

      // Hit barricade / defense
      if (!impacted && defenseManager) {
        const hitDef = defenseManager.findBlockingDefense(
          p.pos,
          this.tmpVec.copy(p.vel).normalize(),
          0.45,
        );
        if (hitDef && p.pos.y <= hitDef.position.y + 1.65) {
          defenseManager.damageDefense(hitDef.id, p.damage);
          impacted = true;
        }
      }

      if (impacted || p.life <= 0) {
        if (impacted && !this.remoteGuestMode) this.spawnBalutSplat(p.pos);
        this.group.remove(p.mesh);
        this.balutProjectiles.splice(i, 1);
      }
    }

    // Update flying Kapre flaming mossy boulders!
    for (let i = this.boulderProjectiles.length - 1; i >= 0; i--) {
      const b = this.boulderProjectiles[i];
      b.life -= dt;
      b.vel.y -= gravity * dt;
      b.pos.addScaledVector(b.vel, dt);
      b.mesh.position.copy(b.pos);
      b.mesh.rotation.x += dt * 5.2;
      b.mesh.rotation.y += dt * 3.8;

      let hit = false;
      for (let ti = 0; ti < playerTargets.length; ti++) {
        const t = playerTargets[ti];
        if (!t.alive) continue;
        const horiz = Math.hypot(b.pos.x - t.footPos.x, b.pos.z - t.footPos.z);
        if (horiz < 1.05 && b.pos.y >= t.footPos.y && b.pos.y <= t.footPos.y + 2.1) {
          onDamagePlayer(b.damage, t.id);
          hit = true;
          break;
        }
      }
      if (!hit) {
        const groundY = this.arena.getGroundHeight(b.pos.x, b.pos.z);
        if (b.pos.y <= groundY + 0.34 || Math.abs(b.pos.x) > ARENA_HALF - 0.8 || Math.abs(b.pos.z) > ARENA_HALF - 0.8) {
          hit = true;
        } else {
          for (const obs of this.arena.obstacles) {
            if (obs.x === 0 && obs.z === 0) continue;
            if (Math.abs(b.pos.x - obs.x) < obs.halfX + 0.26 && Math.abs(b.pos.z - obs.z) < obs.halfZ + 0.26 && b.pos.y < obs.height) {
              hit = true;
              break;
            }
          }
        }
      }
      if (!hit && defenseManager) {
        const hitDef = defenseManager.findBlockingDefense(b.pos, this.tmpVec.copy(b.vel).normalize(), 0.65);
        if (hitDef) {
          defenseManager.damageDefense(hitDef.id, b.damage * 1.4);
          hit = true;
        }
      }
      if (hit || b.life <= 0) {
        if (hit && !this.remoteGuestMode) {
          this.spawnEmberRockBurst(b.pos, 16);
          this.spawnSmokePuff(b.pos, 1.35, 0.45, 0xb6aca2, 1.4, 2.4, 0.85);
        }
        this.group.remove(b.mesh);
        this.boulderProjectiles.splice(i, 1);
      }
    }

    // Update blazing golden Tikbalang lightning lances!
    for (let i = this.lightningBolts.length - 1; i >= 0; i--) {
      const lb = this.lightningBolts[i];
      lb.life -= dt;
      lb.pos.addScaledVector(lb.vel, dt);
      lb.mesh.position.copy(lb.pos);

      let hit = false;
      for (let ti = 0; ti < playerTargets.length; ti++) {
        const t = playerTargets[ti];
        if (!t.alive) continue;
        const horiz = Math.hypot(lb.pos.x - t.footPos.x, lb.pos.z - t.footPos.z);
        if (horiz < 0.85 && lb.pos.y >= t.footPos.y && lb.pos.y <= t.footPos.y + 2.05) {
          onDamagePlayer(lb.damage, t.id);
          hit = true;
          break;
        }
      }
      if (!hit && (Math.abs(lb.pos.x) > ARENA_HALF - 0.8 || Math.abs(lb.pos.z) > ARENA_HALF - 0.8)) hit = true;
      if (!hit) {
        for (const obs of this.arena.obstacles) {
          if (obs.x === 0 && obs.z === 0) continue;
          if (Math.abs(lb.pos.x - obs.x) < obs.halfX + 0.16 && Math.abs(lb.pos.z - obs.z) < obs.halfZ + 0.16 && lb.pos.y < obs.height) {
            hit = true;
            break;
          }
        }
      }
      if (!hit && defenseManager) {
        const hitDef = defenseManager.findBlockingDefense(lb.pos, this.tmpVec.copy(lb.vel).normalize(), 0.55);
        if (hitDef) {
          defenseManager.damageDefense(hitDef.id, lb.damage * 1.25);
          hit = true;
        }
      }
      if (hit || lb.life <= 0) {
        if (hit && !this.remoteGuestMode) this.spawnGoldSparkBurst(lb.pos, 10);
        this.group.remove(lb.mesh);
        this.lightningBolts.splice(i, 1);
      }
    }

    // Update rising billowing cigar smoke puffs
    for (let i = this.smokeParticles.length - 1; i >= 0; i--) {
      const s = this.smokeParticles[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.group.remove(s.mesh);
        s.mat.dispose();
        this.smokeParticles.splice(i, 1);
      } else {
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.scale.addScalar(s.growRate * dt);
        s.mat.opacity = (s.life / s.maxLife) * 0.55;
      }
    }

    // Update eggshell & yolk splat burst particles
    for (let i = this.splatParticles.length - 1; i >= 0; i--) {
      const sp = this.splatParticles[i];
      sp.life -= dt;
      if (sp.life <= 0) {
        this.group.remove(sp.mesh);
        this.splatParticles.splice(i, 1);
      } else {
        sp.vel.y -= 14 * dt;
        sp.mesh.position.addScaledVector(sp.vel, dt);
        sp.mesh.scale.multiplyScalar(Math.max(0.1, 1 - dt * 3.0));
      }
    }
  }

  public update(
    dt: number,
    playerFootPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    defenseManager: DefenseManager,
    onDamagePlayer: (amount: number, targetId: string) => void,
    coopTargets?: PlayerTarget[],
  ): void {
    const targets: PlayerTarget[] =
      coopTargets && coopTargets.length > 0
        ? coopTargets
        : [{ id: 'local', footPos: playerFootPos, alive: true }];

    // 0. Update flying thrown balut egg projectiles & splat particles
    this.updateProjectiles(dt, targets, defenseManager, onDamagePlayer);

    // 1. Animate spinning floating cash popups
    for (let i = this.cashDrops.length - 1; i >= 0; i--) {
      const c = this.cashDrops[i];
      c.life -= dt;
      if (c.life <= 0) {
        this.group.remove(c.mesh);
        this.cashDrops.splice(i, 1);
      } else {
        c.velY -= 7.5 * dt;
        c.mesh.position.y += c.velY * dt;
        c.mesh.rotation.y += dt * 7.5;
        const s = Math.min(1, c.life / (c.maxLife * 0.35));
        c.mesh.scale.setScalar(s);
      }
    }

    // 2. Update zombies
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];

      // Hit flash recovery
      if (z.flashTimer > 0) {
        z.flashTimer -= dt;
        if (z.flashTimer <= 0) {
          for (let m = 0; m < z.flashMaterials.length; m++) {
            z.flashMaterials[m].emissive.setHex(z.baseEmissiveColors[m]);
            z.flashMaterials[m].emissiveIntensity = z.baseEmissiveIntensities[m];
          }
        }
      }

      // Death topple animation & cleanup
      if (z.dying) {
        z.deathTimer -= dt;
        const fallProgress = Math.min(1, (0.9 - z.deathTimer) / 0.32);
        z.bodyPivot.rotation.x = -fallProgress * (Math.PI / 2);
        if (z.wingL && z.wingR) {
          z.wingL.rotation.y = fallProgress * 0.95;
          z.wingR.rotation.y = -fallProgress * 0.95;
        }
        if (z.bossAuraGroup) z.bossAuraGroup.visible = false;
        if (z.deathTimer < 0.35) {
          z.root.position.y -= dt * 1.6;
        }
        if (z.deathTimer <= 0) {
          this.disposeZombie(z);
          this.zombies.splice(i, 1);
        }
        continue;
      }

      // Billboard overhead HP bar toward player camera
      if (z.hpBarGroup.visible) {
        z.hpBarGroup.lookAt(cameraPos);
      }

      z.attackTimer = Math.max(0, z.attackTimer - dt);
      z.swingTimer = Math.max(0, z.swingTimer - dt);

      // Apply knockback velocity (from Nanay's Walis Tingting Sweep!)
      if (z.knockbackVel.lengthSq() > 0.04) {
        z.pos.x += z.knockbackVel.x * dt;
        z.pos.z += z.knockbackVel.z * dt;
        const damp = Math.exp(-dt * 7.5);
        z.knockbackVel.x *= damp;
        z.knockbackVel.z *= damp;
        const lim = ARENA_HALF - 1.2;
        z.pos.x = Math.max(-lim, Math.min(lim, z.pos.x));
        z.pos.z = Math.max(-lim, Math.min(lim, z.pos.z));
        this.resolveArenaCollisions(z, this.arena.isInsideCentralPlatform(z.pos.x, z.pos.z, 0.35));
        z.pos.y = this.arena.getGroundHeight(z.pos.x, z.pos.z);
        z.root.position.copy(z.pos);
      } else {
        z.knockbackVel.set(0, 0, 0);
      }

      // Handle Plastic Hanger Trap Stun (freezes zombie in place for 3 seconds!)
      if (z.stunTimer > 0) {
        z.stunTimer = Math.max(0, z.stunTimer - dt);
        if (z.stunRing) {
          z.stunRing.visible = true;
          z.stunRing.rotation.z += dt * 7.5;
          const wobble = Math.sin(z.stunTimer * 18) * 0.08;
          z.bodyPivot.rotation.z = wobble;
        }
        if (z.stunTimer <= 0 && z.stunRing) {
          z.stunRing.visible = false;
          z.bodyPivot.rotation.z = 0;
        }
        continue;
      }

      // Target the nearest living player (in solo mode, that's always the local player!)
      const activeTarget = this.findClosestLivingTarget(z.pos, targets);
      if (!activeTarget) continue;
      const targetPos = this.tmpTargetPos.copy(activeTarget.footPos);
      const targetId = activeTarget.id;
      const targetOnPlatform =
        this.arena.isInsideCentralPlatform(targetPos.x, targetPos.z, 0.2) ||
        targetPos.y > 0.75;

      // Decide navigation goal (if target is on central deck and zombie is on ground, route via nearest ramp!)
      this.tmpTarget.copy(targetPos);
      const zombieOnTopOrRamp =
        this.arena.isInsideCentralPlatform(z.pos.x, z.pos.z, 0.35) ||
        this.arena.isOnRamp(z.pos.x, z.pos.z, 0.55) ||
        z.pos.y > 0.55;

      if (targetOnPlatform && !zombieOnTopOrRamp) {
        let nearestRamp = this.arena.rampEntrances[0];
        let bestDistSq = Infinity;
        for (const r of this.arena.rampEntrances) {
          const dx = r.x - z.pos.x;
          const dz = r.z - z.pos.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            nearestRamp = r;
          }
        }
        this.tmpTarget.copy(nearestRamp);
      }

      this.tmpDir.set(this.tmpTarget.x - z.pos.x, 0, this.tmpTarget.z - z.pos.z);
      const navDist = this.tmpDir.length();
      if (navDist > 0.001) this.tmpDir.divideScalar(navDist);

      // Direct distance to chosen target player (for melee damage)
      const dxP = targetPos.x - z.pos.x;
      const dyP = Math.abs(targetPos.y - z.pos.y);
      const dzP = targetPos.z - z.pos.z;
      const distToPlayer = Math.hypot(dxP, dzP);

      // Check if a wooden barricade or turret blocks our path directly ahead
      const blockingDefense = defenseManager.findBlockingDefense(z.pos, this.tmpDir, z.radius + 0.55);

      let moving = true;
      let speedMult = 1.0;
      let kitingBack = false;
      let bossHoverY = 0;

      // ==================== TIKBALANG CHARGER BOSS AI & 3 SIGNATURE SKILLS ====================
      if (z.variant === ZombieVariant.TIKBALANG_BOSS) {
        if (z.bossAuraGroup) {
          z.bossAuraGroup.rotation.y += dt * 3.1;
        }

        if (z.bossSkillState !== 'NONE') {
          moving = false;
          z.bossSkillTimer -= dt;
          if (z.bossSkillState === 'CHARGE_TELEGRAPH') {
            const faceYaw = Math.atan2(dxP, dzP);
            z.root.rotation.y = this.lerpAngle(z.root.rotation.y, faceYaw, Math.min(1, dt * 10));
            // Paw ground leaning deep forward like a raging charging stallion!
            z.bodyPivot.rotation.x = 0.42;
            z.leftArm.rotation.x = -1.25;
            z.rightArm.rotation.x = -0.35;
            z.leftLeg.rotation.x = Math.sin(z.bossSkillTimer * 24) * 0.55;
            if (Math.random() < 0.35) {
              this.spawnSmokePuff(z.pos.clone().add(new THREE.Vector3(0, 0.25, 0)), 0.72, 0.42, 0xc8bfa8, 0.9, 1.4, 0.55);
            }
            if (z.bossSkillTimer <= 0) {
              z.bossSkillState = 'CHARGE_RUSH';
              z.bossSkillTimer = 0.85;
              const dir = new THREE.Vector3(dxP, 0, dzP).normalize();
              z.bossSwoopStart.copy(dir); // store charge unit vector
              z.bossSwoopTarget.set(0, 0, 0); // x = playerHit flag
            }
          } else if (z.bossSkillState === 'CHARGE_RUSH') {
            const chargeSpd = 25.0;
            z.pos.x += z.bossSwoopStart.x * chargeSpd * dt;
            z.pos.z += z.bossSwoopStart.z * chargeSpd * dt;
            z.bodyPivot.rotation.x = 0.48;
            z.walkPhase += dt * 28.0;
            z.leftLeg.rotation.x = Math.sin(z.walkPhase) * 0.95;
            z.rightLeg.rotation.x = -Math.sin(z.walkPhase) * 0.95;
            z.leftArm.rotation.x = -0.95 + Math.cos(z.walkPhase) * 0.65;
            z.rightArm.rotation.x = -0.95 - Math.cos(z.walkPhase) * 0.65;

            // Kicking dust trail + golden lightning sparks!
            if (Math.random() < 0.65) {
              this.spawnSmokePuff(z.pos.clone().add(new THREE.Vector3(0, 0.35, 0)), 0.95, 0.48, 0xd8cdb2, 1.2, 1.8, 0.65);
            }
            // Smash barricades right out of the way!
            const hitDef = defenseManager.findBlockingDefense(z.pos, z.bossSwoopStart, z.radius + 0.9);
            if (hitDef) {
              defenseManager.damageDefense(hitDef.id, 65);
              this.spawnGoldSparkBurst(hitDef.position.clone().add(new THREE.Vector3(0, 0.8, 0)), 12);
            }
            // Ram any living player once during rush!
            for (const pt of targets) {
              if (!pt.alive || z.bossSwoopTarget.x !== 0) continue;
              const ramDist = Math.hypot(pt.footPos.x - z.pos.x, pt.footPos.z - z.pos.z);
              if (ramDist <= 2.35 && Math.abs(pt.footPos.y - z.pos.y) < 2.2) {
                z.bossSwoopTarget.x = 1;
                onDamagePlayer(38, pt.id);
                this.spawnShockwaveRing(z.pos, 5.0, 0xffe04a);
                this.spawnGoldSparkBurst(z.pos.clone().add(new THREE.Vector3(0, 1.2, 0)), 22);
              }
            }
            const lim = ARENA_HALF - 1.5;
            const hitWall = Math.abs(z.pos.x) >= lim || Math.abs(z.pos.z) >= lim;
            z.pos.x = Math.max(-lim, Math.min(lim, z.pos.x));
            z.pos.z = Math.max(-lim, Math.min(lim, z.pos.z));
            if (hitWall || z.bossSkillTimer <= 0) {
              this.spawnShockwaveRing(z.pos, 4.6, 0xffc828);
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 3.8;
            }
          } else if (z.bossSkillState === 'BOLT_TELEGRAPH') {
            const faceYaw = Math.atan2(dxP, dzP);
            z.root.rotation.y = this.lerpAngle(z.root.rotation.y, faceYaw, Math.min(1, dt * 10));
            z.bodyPivot.rotation.x = -0.22;
            z.leftArm.rotation.x = -1.75;
            z.rightArm.rotation.x = -1.75;
            if (z.bossSkillTimer <= 0) {
              this.spawnTikbalangLightningVolley(z, targetPos);
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 3.6;
            }
          } else if (z.bossSkillState === 'STAMP_TELEGRAPH') {
            const faceYaw = Math.atan2(dxP, dzP);
            z.root.rotation.y = this.lerpAngle(z.root.rotation.y, faceYaw, Math.min(1, dt * 8));
            bossHoverY = Math.sin((1 - z.bossSkillTimer / 0.85) * Math.PI) * 2.2;
            z.bodyPivot.rotation.x = -0.35;
            if (z.bossSkillTimer <= 0) {
              // Massive double golden Hoof Quake shockwave!
              this.spawnShockwaveRing(z.pos, 8.2, 0xffe04a);
              this.spawnShockwaveRing(z.pos, 5.2, 0xffa820);
              this.spawnGoldSparkBurst(z.pos.clone().add(new THREE.Vector3(0, 0.4, 0)), 26);
              for (const pt of targets) {
                if (!pt.alive) continue;
                const qDist = Math.hypot(pt.footPos.x - z.pos.x, pt.footPos.z - z.pos.z);
                if (qDist <= 8.2 && Math.abs(pt.footPos.y - z.pos.y) < 2.1) {
                  onDamagePlayer(28, pt.id);
                }
              }
              this.spawnTikbalangStampedeMinions(z);
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 4.8;
            }
          }

          const gY = this.arena.getGroundHeight(z.pos.x, z.pos.z);
          z.pos.y = gY;
          z.root.position.set(z.pos.x, z.pos.y + bossHoverY, z.pos.z);
          continue;
        }

        z.bossSkillCooldown -= dt;
        if (z.bossSkillCooldown <= 0 && distToPlayer > 3.6) {
          if (!z.bossSummonUsed && z.hp < z.maxHp * 0.65) {
            z.bossSummonUsed = true;
            z.bossSkillState = 'STAMP_TELEGRAPH';
            z.bossSkillTimer = 0.85;
            this.spawnShockwaveRing(z.pos, 4.4, 0xffe04a);
            continue;
          } else if (distToPlayer > 6.5 && Math.random() < 0.62) {
            z.bossSkillState = 'CHARGE_TELEGRAPH';
            z.bossSkillTimer = 0.62;
            this.spawnShockwaveRing(z.pos, 3.8, 0xffc828);
            continue;
          } else {
            z.bossSkillState = 'BOLT_TELEGRAPH';
            z.bossSkillTimer = 0.65;
            this.spawnShockwaveRing(z.pos, 3.0, 0xffe85c);
            continue;
          }
        }
      }

      // ==================== KAPRE BRUTE BOSS AI, CIGAR SMOKE & 3 SIGNATURE SKILLS ====================
      if (z.variant === ZombieVariant.KAPRE_BOSS) {
        if (z.bossAuraGroup) {
          z.bossAuraGroup.rotation.y += dt * 1.4;
        }
        // Continuous curling tabako cigar smoke + occasional fiery ember spark!
        z.cigarSmokeTimer -= dt;
        if (z.cigarSmokeTimer <= 0 && z.cigarTip) {
          z.cigarSmokeTimer = 0.16;
          z.cigarTip.getWorldPosition(this.tmpVec);
          this.spawnSmokePuff(this.tmpVec, 0.68, 0.48, 0xd8dadf, 1.8, 1.6, 1.25);
          if (Math.random() < 0.35) {
            const spark = new THREE.Mesh(this.splatGeo, this.splatEmberMat);
            spark.position.copy(this.tmpVec);
            spark.scale.setScalar(0.75);
            this.group.add(spark);
            this.splatParticles.push({
              mesh: spark,
              vel: new THREE.Vector3((Math.random() - 0.5) * 1.8, 2.8 + Math.random() * 1.5, (Math.random() - 0.5) * 1.8),
              life: 0.38,
            });
          }
        }

        if (z.bossSkillState !== 'NONE') {
          moving = false;
          z.bossSkillTimer -= dt;
          const faceYaw = Math.atan2(dxP, dzP);
          z.root.rotation.y = this.lerpAngle(z.root.rotation.y, faceYaw, Math.min(1, dt * 8));

          if (z.bossSkillState === 'SLAM_TELEGRAPH') {
            // Raise giant Balete tree club high overhead!
            z.bodyPivot.rotation.x = -0.22;
            z.rightArm.rotation.x = -2.25;
            z.leftArm.rotation.x = -1.65;
            if (z.bossSkillTimer <= 0) {
              z.bossSkillState = 'SLAM_DROP';
              z.bossSkillTimer = z.bossSwoopDuration;
              z.bossSwoopStart.copy(z.pos);
              z.bossSwoopTarget.set(
                Math.max(-(ARENA_HALF - 4), Math.min(ARENA_HALF - 4, targetPos.x)),
                this.arena.getGroundHeight(targetPos.x, targetPos.z),
                Math.max(-(ARENA_HALF - 4), Math.min(ARENA_HALF - 4, targetPos.z)),
              );
            }
          } else if (z.bossSkillState === 'SLAM_DROP') {
            const p = Math.min(1, 1 - z.bossSkillTimer / z.bossSwoopDuration);
            z.pos.lerpVectors(z.bossSwoopStart, z.bossSwoopTarget, p);
            bossHoverY = Math.sin(p * Math.PI) * 3.8;
            z.bodyPivot.rotation.x = -0.15 + p * 0.58;
            z.rightArm.rotation.x = -2.35 + p * 2.15;
            z.leftArm.rotation.x = -1.6 + p * 1.3;
            if (z.bossSkillTimer <= 0) {
              // Massive Earthquake Slam impact!
              this.spawnShockwaveRing(z.pos, 7.2, 0xff6b1a);
              this.spawnEmberRockBurst(z.pos.clone().add(new THREE.Vector3(0, 0.35, 0)), 26);
              this.spawnSmokePuff(z.pos.clone().add(new THREE.Vector3(0, 0.6, 0)), 2.8, 0.48, 0x9c8b78, 1.5, 3.0, 1.4);
              for (const pt of targets) {
                if (!pt.alive) continue;
                const landDist = Math.hypot(pt.footPos.x - z.pos.x, pt.footPos.z - z.pos.z);
                if (landDist <= 7.2 && Math.abs(pt.footPos.y - z.pos.y) < 2.2) {
                  onDamagePlayer(30, pt.id);
                }
              }
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 4.6;
            }
          } else if (z.bossSkillState === 'BOULDER_TELEGRAPH') {
            z.bodyPivot.rotation.x = -0.16;
            z.leftArm.rotation.x = -2.0;
            z.rightArm.rotation.x = -0.65;
            if (z.bossSkillTimer <= 0) {
              this.spawnKapreBoulderBarrage(z, targetPos);
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 4.2;
            }
          } else if (z.bossSkillState === 'SMOKE_TELEGRAPH') {
            z.bodyPivot.rotation.x = 0.14;
            if (z.bossSkillTimer <= 0) {
              this.spawnShockwaveRing(z.pos, 6.8, 0xff9d3b);
              this.spawnKapreSmokeMinions(z);
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 5.4;
            }
          }

          z.root.position.set(z.pos.x, z.pos.y + bossHoverY, z.pos.z);
          continue;
        }

        z.bossSkillCooldown -= dt;
        if (z.bossSkillCooldown <= 0 && distToPlayer > 3.5) {
          if (!z.bossSummonUsed && z.hp < z.maxHp * 0.65) {
            z.bossSummonUsed = true;
            z.bossSkillState = 'SMOKE_TELEGRAPH';
            z.bossSkillTimer = 1.0;
            this.spawnShockwaveRing(z.pos, 4.4, 0xff9d3b);
            continue;
          } else if (distToPlayer > 7.0 && Math.random() < 0.56) {
            z.bossSkillState = 'SLAM_TELEGRAPH';
            z.bossSkillTimer = 0.78;
            this.spawnShockwaveRing(z.pos, 3.6, 0xff6b1a);
            continue;
          } else {
            z.bossSkillState = 'BOULDER_TELEGRAPH';
            z.bossSkillTimer = 0.75;
            this.spawnShockwaveRing(z.pos, 3.2, 0xffaa38);
            continue;
          }
        }
      }

      // ==================== ASWANG BOSS AI & 3 SIGNATURE SKILLS ====================
      if (z.variant === ZombieVariant.BOSS) {
        z.wingPhase += dt * (z.bossSkillState === 'NONE' ? 5.2 : 11.5);
        if (z.bossAuraGroup) {
          z.bossAuraGroup.rotation.y += dt * 1.85;
        }
        if (z.tonguePivot) {
          z.tonguePivot.rotation.z = Math.sin(z.wingPhase * 0.9) * 0.14;
          z.tonguePivot.rotation.y = Math.cos(z.wingPhase * 0.6) * 0.10;
        }

        if (z.bossSkillState !== 'NONE') {
          moving = false;
          z.bossSkillTimer -= dt;
          const faceYaw = Math.atan2(dxP, dzP);
          z.root.rotation.y = this.lerpAngle(z.root.rotation.y, faceYaw, Math.min(1, dt * 8));

          if (z.bossSkillState === 'SWOOP_TELEGRAPH') {
            z.bodyPivot.rotation.x = 0.28;
            if (z.wingL && z.wingR) {
              z.wingL.rotation.y = -0.68;
              z.wingR.rotation.y = 0.68;
            }
            if (z.bossSkillTimer <= 0) {
              z.bossSkillState = 'SWOOP_AIR';
              z.bossSkillTimer = z.bossSwoopDuration;
              z.bossSwoopStart.copy(z.pos);
              z.bossSwoopTarget.set(
                Math.max(-(ARENA_HALF - 4), Math.min(ARENA_HALF - 4, targetPos.x)),
                this.arena.getGroundHeight(targetPos.x, targetPos.z),
                Math.max(-(ARENA_HALF - 4), Math.min(ARENA_HALF - 4, targetPos.z)),
              );
            }
          } else if (z.bossSkillState === 'SWOOP_AIR') {
            const p = Math.min(1, 1 - z.bossSkillTimer / z.bossSwoopDuration);
            z.pos.lerpVectors(z.bossSwoopStart, z.bossSwoopTarget, p);
            bossHoverY = Math.sin(p * Math.PI) * 5.2;
            z.bodyPivot.rotation.x = 0.35;
            if (z.wingL && z.wingR) {
              const glide = Math.sin(p * Math.PI * 3) * 0.28;
              z.wingL.rotation.y = -0.35 + glide;
              z.wingR.rotation.y = 0.35 - glide;
            }
            if (z.bossSkillTimer <= 0) {
              // Massive landing shockwave!
              this.spawnShockwaveRing(z.pos, 5.4, 0xc84bff);
              this.spawnVioletBurst(z.pos.clone().add(new THREE.Vector3(0, 0.4, 0)), 18);
              for (const pt of targets) {
                if (!pt.alive) continue;
                const landDist = Math.hypot(pt.footPos.x - z.pos.x, pt.footPos.z - z.pos.z);
                if (landDist <= 5.4 && Math.abs(pt.footPos.y - z.pos.y) < 2.2) {
                  onDamagePlayer(24, pt.id);
                }
              }
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 4.5;
            }
          } else if (z.bossSkillState === 'BARRAGE_TELEGRAPH') {
            bossHoverY = 1.35 * (1 - z.bossSkillTimer / 0.7);
            z.bodyPivot.rotation.x = -0.14;
            if (z.wingL && z.wingR) {
              z.wingL.rotation.y = -0.75 + Math.sin(z.wingPhase) * 0.2;
              z.wingR.rotation.y = 0.75 - Math.sin(z.wingPhase) * 0.2;
            }
            if (z.bossSkillTimer <= 0) {
              this.spawnShadowBarrage(z, targetPos);
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 4.2;
            }
          } else if (z.bossSkillState === 'SUMMON_TELEGRAPH') {
            bossHoverY = 2.1 * Math.sin((1 - z.bossSkillTimer / 0.95) * Math.PI * 0.5);
            if (z.wingL && z.wingR) {
              const beat = Math.sin(z.wingPhase) * 0.55;
              z.wingL.rotation.y = beat;
              z.wingR.rotation.y = -beat;
            }
            if (z.bossSkillTimer <= 0) {
              this.spawnShockwaveRing(z.pos, 4.5, 0xff298a);
              this.spawnBossMinions(z);
              z.bossSkillState = 'NONE';
              z.bossSkillCooldown = 5.5;
            }
          }

          z.root.position.set(z.pos.x, z.pos.y + bossHoverY, z.pos.z);
          continue;
        }

        // Trigger next skill off cooldown!
        z.bossSkillCooldown -= dt;
        if (z.bossSkillCooldown <= 0 && distToPlayer > 3.2) {
          if (!z.bossSummonUsed && z.hp < z.maxHp * 0.65) {
            z.bossSummonUsed = true;
            z.bossSkillState = 'SUMMON_TELEGRAPH';
            z.bossSkillTimer = 0.95;
            this.spawnShockwaveRing(z.pos, 3.8, 0xff298a);
            continue;
          } else if (distToPlayer > 7.5 && Math.random() < 0.58) {
            z.bossSkillState = 'SWOOP_TELEGRAPH';
            z.bossSkillTimer = 0.65;
            this.spawnShockwaveRing(z.pos, 2.8, 0xc84bff);
            continue;
          } else {
            z.bossSkillState = 'BARRAGE_TELEGRAPH';
            z.bossSkillTimer = 0.7;
            this.spawnShockwaveRing(z.pos, 2.6, 0xd94dff);
            continue;
          }
        }

        // Standard menacing wing flap during pursuit
        if (z.wingL && z.wingR) {
          const flap = Math.sin(z.wingPhase) * 0.45;
          z.wingL.rotation.y = flap;
          z.wingR.rotation.y = -flap;
        }
      }

      if (z.variant === ZombieVariant.RANGED) {
        // Balut Vendor throws cracked arcing eggs from long range!
        if (distToPlayer <= z.stats.attackRange) {
          if (z.attackTimer <= 0) {
            z.attackTimer = z.stats.attackCooldown;
            z.swingTimer = 0.42;
            this.spawnBalutProjectile(z, targetPos);
          }
          if (distToPlayer < 6.5) {
            // Backpedal to maintain throwing range
            moving = true;
            kitingBack = true;
            speedMult = 0.72;
          } else {
            moving = false;
          }
        }
      } else if (distToPlayer <= z.stats.attackRange && dyP < 1.8) {
        moving = false;
        if (z.attackTimer <= 0) {
          z.attackTimer = z.stats.attackCooldown;
          z.swingTimer = 0.28;
          onDamagePlayer(z.stats.damage, targetId);
        }
      } else if (blockingDefense) {
        // Barricades slow/block zombies and take zombie attacks!
        moving = false;
        speedMult = 0.25;
        if (z.attackTimer <= 0) {
          z.attackTimer = z.stats.attackCooldown;
          z.swingTimer = 0.28;
          defenseManager.damageDefense(blockingDefense.id, z.stats.damage);
        }
      }

      if (moving) {
        // Soft separation from neighboring zombies
        let sepX = 0;
        let sepZ = 0;
        for (let j = 0; j < this.zombies.length; j++) {
          if (i === j) continue;
          const other = this.zombies[j];
          if (other.dying) continue;
          const ox = z.pos.x - other.pos.x;
          const oz = z.pos.z - other.pos.z;
          const minSep = z.radius + other.radius + 0.25;
          const dSq = ox * ox + oz * oz;
          if (dSq > 0.0001 && dSq < minSep * minSep) {
            const d = Math.sqrt(dSq);
            const push = (minSep - d) / minSep;
            sepX += (ox / d) * push * 1.4;
            sepZ += (oz / d) * push * 1.4;
          }
        }

        // Obstacle steering tangential slide (reverse when ranged vendor kites back!)
        const moveSign = kitingBack ? -1.0 : 1.0;
        this.tmpVec.set(
          this.tmpDir.x * moveSign + sepX * 0.65,
          0,
          this.tmpDir.z * moveSign + sepZ * 0.65,
        );
        this.applyObstacleAvoidance(z, this.tmpVec);
        if (this.tmpVec.lengthSq() > 0.0001) this.tmpVec.normalize();

        const spd = z.stats.speed * speedMult;
        z.pos.x += this.tmpVec.x * spd * dt;
        z.pos.z += this.tmpVec.z * spd * dt;

        // Hard push-out from arena obstacles so zombies never clip through pillars
        this.resolveArenaCollisions(z, zombieOnTopOrRamp);

        // Clamp inside arena walls
        const lim = ARENA_HALF - 1.2;
        z.pos.x = Math.max(-lim, Math.min(lim, z.pos.x));
        z.pos.z = Math.max(-lim, Math.min(lim, z.pos.z));

        // Smooth facing yaw (always face player when kiting backward!)
        const targetYaw = kitingBack
          ? Math.atan2(dxP, dzP)
          : Math.atan2(this.tmpVec.x, this.tmpVec.z);
        z.root.rotation.y = this.lerpAngle(z.root.rotation.y, targetYaw, Math.min(1, dt * 10));

        // Walk / sprint cycle animation
        z.walkPhase += dt * (spd * (z.variant === ZombieVariant.RUNNER ? 2.45 : 2.15));
        const legSwing = Math.sin(z.walkPhase) * (
          z.variant === ZombieVariant.RUNNER ? 0.85 : z.variant === ZombieVariant.TANK ? 0.44 : 0.56
        );
        z.leftLeg.rotation.x = legSwing;
        z.rightLeg.rotation.x = -legSwing;
        z.bodyPivot.position.y = Math.abs(Math.sin(z.walkPhase)) * (
          z.variant === ZombieVariant.RUNNER ? 0.095 : z.variant === ZombieVariant.TANK ? 0.055 : 0.065
        );
        if (z.usingGltfModel) {
          const lean = z.variant === ZombieVariant.RUNNER ? 0.24 : z.variant === ZombieVariant.TANK ? 0.08 : 0.11;
          const sway = Math.sin(z.walkPhase) * (z.variant === ZombieVariant.TANK ? 0.045 : 0.055);
          z.bodyPivot.rotation.x = lean;
          z.bodyPivot.rotation.z = sway;
          if (z.headPivot) {
            z.headPivot.rotation.x = -lean * 0.72;
            z.headPivot.rotation.z = -sway * 0.8;
          }
          if (z.towelMesh) {
            z.towelMesh.rotation.z = Math.sin(z.walkPhase * 1.4) * (z.variant === ZombieVariant.TANK ? 0.02 : 0.035);
          }
          if (z.pinggaPole) {
            z.pinggaPole.rotation.z = Math.sin(z.walkPhase) * 0.055;
            z.pinggaPole.rotation.x = Math.cos(z.walkPhase) * 0.04;
          }
        }
      } else {
        // Face target while swinging
        const faceX = blockingDefense ? blockingDefense.position.x - z.pos.x : dxP;
        const faceZ = blockingDefense ? blockingDefense.position.z - z.pos.z : dzP;
        const targetYaw = Math.atan2(faceX, faceZ);
        z.root.rotation.y = this.lerpAngle(z.root.rotation.y, targetYaw, Math.min(1, dt * 12));
        z.leftLeg.rotation.x *= 0.85;
        z.rightLeg.rotation.x *= 0.85;
        if (z.usingGltfModel) {
          z.bodyPivot.rotation.x *= 0.85;
          z.bodyPivot.rotation.z *= 0.85;
        }
      }

      // Arms: unique weapon/carry animations for Tikbalang Charger, Kapre Brute, Tank, Taho Sprinter & Balut Ranged!
      if (z.variant === ZombieVariant.TIKBALANG_BOSS && z.usingGltfModel) {
        if (z.swingTimer > 0) {
          const slash = Math.sin((z.swingTimer / 0.28) * Math.PI);
          z.leftArm.rotation.x = -0.65 - slash * 1.15;
          z.rightArm.rotation.x = -0.65 - slash * 1.15;
        } else {
          const gallop = Math.sin(z.walkPhase) * 0.48;
          z.leftArm.rotation.x = -0.78 + gallop;
          z.rightArm.rotation.x = -0.78 - gallop;
        }
      } else if (z.variant === ZombieVariant.KAPRE_BOSS && z.usingGltfModel) {
        if (z.swingTimer > 0) {
          const smash = Math.sin((z.swingTimer / 0.28) * Math.PI);
          // Massive Balete tree-trunk overhead club slam!
          z.rightArm.rotation.x = -0.35 - smash * 1.45;
          z.leftArm.rotation.x = -0.24 - smash * 0.45;
        } else {
          const wave = Math.sin(z.walkPhase * 0.85) * 0.14;
          z.rightArm.rotation.x = -0.22 - wave * 0.5;
          z.leftArm.rotation.x = -0.18 + wave;
        }
      } else if (z.variant === ZombieVariant.TANK && z.usingGltfModel) {
        if (z.swingTimer > 0) {
          const smash = Math.sin((z.swingTimer / 0.28) * Math.PI);
          // Steering wheel club overhead slam + shield bash forward!
          z.leftArm.rotation.x = -0.32 - smash * 1.25;
          z.rightArm.rotation.x = -0.18 - smash * 0.35;
        } else {
          const wave = Math.sin(z.walkPhase * 0.9) * 0.12;
          z.leftArm.rotation.x = -0.30 - wave;
          z.rightArm.rotation.x = -0.16 + wave * 0.6;
        }
      } else if (z.variant === ZombieVariant.RUNNER && z.usingGltfModel) {
        if (z.swingTimer > 0) {
          const swipe = Math.sin((z.swingTimer / 0.28) * Math.PI);
          // Swing shiny taho ladle forward aggressively!
          z.leftArm.rotation.x = -0.45 - swipe * 1.15;
          z.rightArm.rotation.x = -0.42;
        } else {
          const pump = Math.sin(z.walkPhase) * 0.45;
          // Right hand steadies bamboo pingga pole while left hand pumps the ladle!
          z.rightArm.rotation.x = -0.38 + pump * 0.18;
          z.leftArm.rotation.x = -0.22 - pump;
        }
      } else if (z.variant === ZombieVariant.RANGED && z.usingGltfModel) {
        if (z.swingTimer > 0) {
          const thr = Math.sin((z.swingTimer / 0.42) * Math.PI);
          // Whip left hand (holding balut egg!) overhead & hurl forward, right hand aiming!
          z.leftArm.rotation.x = -0.75 - thr * 1.45;
          z.rightArm.rotation.x = -1.25 - thr * 0.25;
        } else {
          const wave = Math.sin(z.walkPhase * 0.9) * 0.16;
          // Hold balut egg ready in raised left hand while right claw guides aim!
          z.leftArm.rotation.x = -0.95 + wave;
          z.rightArm.rotation.x = -0.58 - wave;
        }
      } else if (z.swingTimer > 0) {
        const swipe = Math.sin((z.swingTimer / 0.28) * Math.PI);
        z.leftArm.rotation.x = -Math.PI / 2 - swipe * 0.75;
        z.rightArm.rotation.x = -Math.PI / 2 - swipe * 0.75;
      } else {
        const armWave = Math.sin(z.walkPhase * 0.9) * (z.usingGltfModel ? 0.24 : 0.14);
        z.leftArm.rotation.x = -Math.PI / 2 + 0.24 + armWave;
        z.rightArm.rotation.x = -Math.PI / 2 + 0.18 - armWave;
      }

      // Match exact ground/ramp/platform surface height
      const targetGroundY = this.arena.getGroundHeight(z.pos.x, z.pos.z);
      z.pos.y += (targetGroundY - z.pos.y) * Math.min(1, dt * 16);
      z.root.position.set(z.pos.x, z.pos.y, z.pos.z);
    }
  }

  private applyObstacleAvoidance(z: ZombieEntity, dir: THREE.Vector3): void {
    const lookAhead = 1.75;
    const probeX = z.pos.x + dir.x * lookAhead;
    const probeZ = z.pos.z + dir.z * lookAhead;

    for (const obs of this.arena.obstacles) {
      // Skip central platform box when zombie is climbing ramps or already on top
      if (obs.x === 0 && obs.z === 0 && (this.arena.isOnRamp(probeX, probeZ, 0.35) || z.pos.y > 0.6)) {
        continue;
      }

      const margin = z.radius + 0.55;
      if (
        Math.abs(probeX - obs.x) < obs.halfX + margin &&
        Math.abs(probeZ - obs.z) < obs.halfZ + margin
      ) {
        // Push tangentially around the nearest obstacle face
        const dx = z.pos.x - obs.x;
        const dz = z.pos.z - obs.z;
        const ox = obs.halfX + margin - Math.abs(dx);
        const oz = obs.halfZ + margin - Math.abs(dz);
        if (ox < oz) {
          dir.x += Math.sign(dx || 1) * 1.1;
          dir.z += Math.sign(dir.z || dz || 1) * 0.45;
        } else {
          dir.z += Math.sign(dz || 1) * 1.1;
          dir.x += Math.sign(dir.x || dx || 1) * 0.45;
        }
      }
    }
  }

  private resolveArenaCollisions(z: ZombieEntity, zombieOnTopOrRamp: boolean): void {
    for (const obs of this.arena.obstacles) {
      // Skip central deck box when on deck or climbing a ramp
      if (obs.x === 0 && obs.z === 0 && (zombieOnTopOrRamp || this.arena.isOnRamp(z.pos.x, z.pos.z, 0.45))) {
        continue;
      }

      const closestX = Math.max(obs.x - obs.halfX, Math.min(z.pos.x, obs.x + obs.halfX));
      const closestZ = Math.max(obs.z - obs.halfZ, Math.min(z.pos.z, obs.z + obs.halfZ));
      const dx = z.pos.x - closestX;
      const dz = z.pos.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq < z.radius * z.radius) {
        if (distSq > 0.00001) {
          const dist = Math.sqrt(distSq);
          const overlap = z.radius - dist;
          z.pos.x += (dx / dist) * overlap;
          z.pos.z += (dz / dist) * overlap;
        } else {
          // Inside box center fallback
          const px = obs.halfX + z.radius - Math.abs(z.pos.x - obs.x);
          const pz = obs.halfZ + z.radius - Math.abs(z.pos.z - obs.z);
          if (px < pz) z.pos.x += (z.pos.x >= obs.x ? 1 : -1) * px;
          else z.pos.z += (z.pos.z >= obs.z ? 1 : -1) * pz;
        }
      }
    }
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  private disposeZombie(z: ZombieEntity): void {
    this.group.remove(z.root);
    for (const m of z.ownedMaterials) m.dispose();
    z.hpBarMat.dispose();
  }

  public clearAll(): void {
    for (const z of this.zombies) {
      this.disposeZombie(z);
    }
    this.zombies.length = 0;
    for (const c of this.cashDrops) {
      this.group.remove(c.mesh);
    }
    this.cashDrops.length = 0;
    for (const p of this.balutProjectiles) {
      this.group.remove(p.mesh);
    }
    this.balutProjectiles.length = 0;
    for (const sp of this.splatParticles) {
      this.group.remove(sp.mesh);
    }
    this.splatParticles.length = 0;
    for (const o of this.shadowOrbs) {
      this.group.remove(o.mesh);
    }
    this.shadowOrbs.length = 0;
    for (const b of this.boulderProjectiles) {
      this.group.remove(b.mesh);
    }
    this.boulderProjectiles.length = 0;
    for (const s of this.smokeParticles) {
      this.group.remove(s.mesh);
      s.mat.dispose();
    }
    this.smokeParticles.length = 0;
    for (const lb of this.lightningBolts) {
      this.group.remove(lb.mesh);
    }
    this.lightningBolts.length = 0;
    for (const r of this.shockwaves) {
      this.group.remove(r.mesh);
      r.mat.dispose();
    }
    this.shockwaves.length = 0;
    this.hitMeshesDirty = true;
  }

  public dispose(): void {
    this.disposed = true;
    this.clearAll();
    this.torsoGeo.dispose();
    this.headGeo.dispose();
    this.eyeGeo.dispose();
    this.armGeo.dispose();
    this.legGeo.dispose();
    this.armorGeo.dispose();
    this.hpBgGeo.dispose();
    this.hpFillGeo.dispose();
    this.hpBgMat.dispose();
    this.cashBillGeo.dispose();
    this.cashBillMat.dispose();
    this.cashBandMat.dispose();
    this.splatGeo.dispose();
    this.splatYolkMat.dispose();
    this.splatShellMat.dispose();
    this.splatVioletMat.dispose();
    this.splatEmberMat.dispose();
    this.splatRockMat.dispose();
    this.splatGoldMat.dispose();
    this.lightningBoltGeo.dispose();
    this.lightningBoltMat.dispose();
    this.boulderGeo.dispose();
    this.boulderMat.dispose();
    this.smokeGeo.dispose();
    this.shadowOrbGeo.dispose();
    this.shadowOrbMat.dispose();
    this.shockwaveGeo.dispose();
    this.auraRingGeo.dispose();
    this.stunRingGeo.dispose();
    this.stunRingMat.dispose();
    this.fallbackEggGeo.dispose();
    this.fallbackEggMat.dispose();
  }
}
