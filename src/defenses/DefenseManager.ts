import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import RAPIER from '@dimforge/rapier3d-compat';
import {
  COLLISION_GROUP_DEFENSE,
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_WORLD,
  DefenseType,
  makeCollisionGroups,
} from '../types.ts';
import { round2, type NetDefenseSnapshot } from '../net/protocol.ts';
import type { Arena } from '../world/Arena.ts';
import type { SoundFX } from '../audio/SoundFX.ts';
import type { WeaponSystem } from '../weapons/WeaponSystem.ts';
import type { ZombieManager } from '../enemies/ZombieManager.ts';

export interface DefenseFireEvent {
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

export const BARRICADE_COST = 50;
export const TURRET_COST = 150;
const TURRET_RANGE = 18;
const TURRET_FIRE_INTERVAL = 0.24;
const TURRET_DAMAGE = 24;

export interface PlacedDefense {
  id: number;
  type: DefenseType;
  mesh: THREE.Group;
  position: THREE.Vector3;
  yaw: number;
  halfWidth: number;
  halfDepth: number;
  hp: number;
  maxHp: number;
  collider: RAPIER.Collider;
  hpBarGroup: THREE.Group;
  hpBarFill: THREE.Mesh;
  hpBarMat: THREE.MeshBasicMaterial;
  hitShakeTimer: number;
  // Turret-specific
  turretHead?: THREE.Group;
  turretMuzzle?: THREE.Object3D;
  turretLight?: THREE.PointLight;
  turretFlashMesh?: THREE.Mesh;
  turretLensMat?: THREE.MeshBasicMaterial;
  isYero?: boolean;
  isLantaka?: boolean;
  ownerDmgMult?: number;
  fireCooldown: number;
  flashTimer: number;
}

interface BlastWave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
  maxRadius: number;
}

interface SplinterParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  life: number;
}

/**
 * Manages player deployables (Wooden Barricade & Auto-Turret) with ghost-preview raycasting,
 * Rapier3D blocking colliders, HP/destruction, and automatic turret targeting/tracers.
 */
export class DefenseManager {
  public readonly group = new THREE.Group();
  public readonly defenses: PlacedDefense[] = [];

  public barricadeCount = 0;
  public turretCount = 0;
  public barricadeMaxHp = 220;
  public useYeroBarricade = false;
  public useLantakaTurret = false;
  public lantakaDmgMult = 1;
  public activePlacement: DefenseType | null = null;
  public placementValid = false;
  public placementReason = '';

  private yeroPanelTpl: THREE.Group | null = null;
  private lantakaTpl: THREE.Group | null = null;
  private readonly gltfLoader = new GLTFLoader();
  private readonly blastWaves: BlastWave[] = [];
  private readonly blastRingGeo = new THREE.RingGeometry(0.45, 1.0, 28);

  private readonly world: RAPIER.World;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly arena: Arena;
  private readonly sfx: SoundFX;

  private readonly defenseCollisionGroups = makeCollisionGroups(
    COLLISION_GROUP_DEFENSE,
    COLLISION_GROUP_PLAYER | COLLISION_GROUP_WORLD,
  );

  private nextId = 1;
  private userYawOffset = 0;
  private remoteGuestMode = false;
  private onRequestPlace: ((type: DefenseType, pos: THREE.Vector3, yaw: number) => void) | null = null;
  private onTurretFireEvent: ((evt: DefenseFireEvent) => void) | null = null;
  private onDefsChanged: (() => void) | null = null;
  private ghostGroup = new THREE.Group();
  private ghostBarricade!: THREE.Group;
  private ghostTurret!: THREE.Group;
  private ghostRangeRing!: THREE.Mesh;
  private readonly ghostValidMat = new THREE.MeshStandardMaterial({
    color: 0x38e27d,
    emissive: 0x168042,
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  private readonly ghostInvalidMat = new THREE.MeshStandardMaterial({
    color: 0xff4d57,
    emissive: 0x991822,
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  private readonly ghostRangeMat = new THREE.MeshBasicMaterial({
    color: 0x38c9ff,
    transparent: true,
    opacity: 0.25,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  private readonly raycaster = new THREE.Raycaster();
  private readonly centerNDC = new THREE.Vector2(0, 0);
  private readonly losOrigin = new THREE.Vector3();
  private readonly losDir = new THREE.Vector3();
  private readonly muzzleWorld = new THREE.Vector3();
  private readonly targetAimPos = new THREE.Vector3();
  private readonly ghostPos = new THREE.Vector3();
  private ghostYaw = 0;

  private readonly hpBgGeo = new THREE.PlaneGeometry(1.4, 0.14);
  private readonly hpFillGeo = new THREE.PlaneGeometry(1.32, 0.09);
  private readonly hpBgMat = new THREE.MeshBasicMaterial({ color: 0x11151b, side: THREE.DoubleSide });
  private readonly splinterGeo = new THREE.BoxGeometry(0.28, 0.09, 0.08);
  private readonly splinterMat = new THREE.MeshStandardMaterial({ color: 0x8a5d32, roughness: 0.9 });
  private readonly splinters: SplinterParticle[] = [];

  constructor(
    world: RAPIER.World,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    arena: Arena,
    sfx: SoundFX,
  ) {
    this.world = world;
    this.scene = scene;
    this.camera = camera;
    this.arena = arena;
    this.sfx = sfx;

    this.scene.add(this.group);
    this.buildGhostPreviews();
    this.scene.add(this.ghostGroup);
    this.ghostGroup.visible = false;

    this.gltfLoader.load(
      `${import.meta.env.BASE_URL}models/yero_shield.glb`,
      (gltf) => {
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh && obj.material instanceof THREE.Material) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            obj.material.side = THREE.DoubleSide;
          }
        });
        this.yeroPanelTpl = gltf.scene;
      },
      undefined,
      (err) => console.warn('Failed loading yero_shield.glb for barricade:', err),
    );

    this.gltfLoader.load(
      `${import.meta.env.BASE_URL}models/lantaka.glb`,
      (gltf) => {
        gltf.scene.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        this.lantakaTpl = gltf.scene;
      },
      undefined,
      (err) => console.warn('Failed loading lantaka.glb for Katipunero cannon:', err),
    );
  }

  private buildGhostPreviews(): void {
    this.ghostBarricade = this.createBarricadeMesh(true);
    this.ghostTurret = this.createTurretMesh(true).root;

    this.ghostRangeRing = new THREE.Mesh(
      new THREE.RingGeometry(TURRET_RANGE - 0.18, TURRET_RANGE, 64),
      this.ghostRangeMat,
    );
    this.ghostRangeRing.rotation.x = -Math.PI / 2;
    this.ghostRangeRing.position.y = 0.06;
    this.ghostTurret.add(this.ghostRangeRing);

    this.ghostGroup.add(this.ghostBarricade, this.ghostTurret);
  }

  /**
   * Creates a procedural Wooden Barricade mesh.
   * TODO: Swap with GLTFLoader to drop in a Kenney/Quaternius .glb barricade model here.
   */
  private createBarricadeMesh(isGhost: boolean): THREE.Group {
    const g = new THREE.Group();
    const woodMat = isGhost
      ? this.ghostValidMat
      : new THREE.MeshStandardMaterial({ color: 0x9b6b3b, roughness: 0.88, metalness: 0.04 });
    const darkWoodMat = isGhost
      ? this.ghostValidMat
      : new THREE.MeshStandardMaterial({ color: 0x694524, roughness: 0.9, metalness: 0.05 });
    const sandbagMat = isGhost
      ? this.ghostValidMat
      : new THREE.MeshStandardMaterial({ color: 0xb3a586, roughness: 0.95, metalness: 0.02 });

    // 3 vertical sturdy posts
    for (const px of [-1.15, 0, 1.15]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.16, 0.2), darkWoodMat);
      post.position.set(px, 0.58, 0);
      post.castShadow = !isGhost;
      post.receiveShadow = !isGhost;
      g.add(post);
    }

    // 3 horizontal thick timber planks
    for (const py of [0.28, 0.62, 0.96]) {
      const plank = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.22, 0.14), woodMat);
      plank.position.set(0, py, 0.1);
      plank.castShadow = !isGhost;
      plank.receiveShadow = !isGhost;
      g.add(plank);
    }

    // Diagonal bracing rails
    for (const dir of [-1, 1]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.12, 0.12), darkWoodMat);
      brace.position.set(dir * 0.58, 0.58, -0.05);
      brace.rotation.z = dir * 0.55;
      brace.castShadow = !isGhost;
      g.add(brace);
    }

    // Sandbag stabilizers at base
    for (const sx of [-1.0, 0, 1.0]) {
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.22, 0.44), sandbagMat);
      bag.position.set(sx, 0.11, -0.06);
      bag.castShadow = !isGhost;
      bag.receiveShadow = !isGhost;
      g.add(bag);
    }

    return g;
  }

  /**
   * Creates a procedural Auto-Turret mesh with articulated head & muzzle anchor.
   * TODO: Swap with GLTFLoader to drop in a Kenney/Quaternius .glb turret model here.
   */
  private createTurretMesh(isGhost: boolean): {
    root: THREE.Group;
    head: THREE.Group;
    muzzle: THREE.Object3D;
    flash: THREE.Mesh;
    light: THREE.PointLight;
    lensMat: THREE.MeshBasicMaterial;
  } {
    const root = new THREE.Group();
    const steelMat = isGhost
      ? this.ghostValidMat
      : new THREE.MeshStandardMaterial({ color: 0x3b4452, roughness: 0.45, metalness: 0.65 });
    const accentMat = isGhost
      ? this.ghostValidMat
      : new THREE.MeshStandardMaterial({ color: 0xe6ad2e, roughness: 0.45, metalness: 0.45 });
    const darkMat = isGhost
      ? this.ghostValidMat
      : new THREE.MeshStandardMaterial({ color: 0x1d2229, roughness: 0.35, metalness: 0.8 });

    // Tripod legs
    for (let i = 0; i < 3; i++) {
      const angle = (i * Math.PI * 2) / 3 + Math.PI / 6;
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.92, 0.14), darkMat);
      leg.position.set(Math.sin(angle) * 0.42, 0.4, Math.cos(angle) * 0.42);
      leg.lookAt(0, 0.92, 0);
      leg.castShadow = !isGhost;
      leg.receiveShadow = !isGhost;
      root.add(leg);
    }

    // Center pedestal & base ring
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.42, 0.18, 12), steelMat);
    base.position.y = 0.09;
    root.add(base);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 0.78, 10), darkMat);
    pole.position.y = 0.56;
    pole.castShadow = !isGhost;
    root.add(pole);

    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.16, 12), accentMat);
    collar.position.y = 0.98;
    root.add(collar);

    // Rotating turret head (local +Z is aiming forward)
    const head = new THREE.Group();
    head.position.set(0, 1.24, 0);

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.38, 0.72), steelMat);
    chassis.castShadow = !isGhost;
    chassis.receiveShadow = !isGhost;
    head.add(chassis);

    const armorTop = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.54), accentMat);
    armorTop.position.set(0, 0.22, -0.04);
    head.add(armorTop);

    // Side ammo drum
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.2, 10), darkMat);
    drum.rotation.z = Math.PI / 2;
    drum.position.set(0.35, -0.02, -0.08);
    head.add(drum);

    // Twin barrels
    for (const bx of [-0.12, 0.12]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.62, 8), darkMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, 0.02, 0.58);
      barrel.castShadow = !isGhost;
      head.add(barrel);
    }

    // Glowing sensor eye
    const lensMat = new THREE.MeshBasicMaterial({ color: 0x38c9ff });
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), lensMat);
    lens.position.set(0, 0.09, 0.37);
    head.add(lens);

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.02, 0.92);
    head.add(muzzle);

    const flashMat = new THREE.MeshBasicMaterial({ color: 0x7ef2ff, transparent: true, opacity: 0.9 });
    const flash = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), flashMat);
    flash.position.copy(muzzle.position);
    flash.scale.set(0.8, 0.8, 1.8);
    flash.visible = false;
    head.add(flash);

    const light = new THREE.PointLight(0x38c9ff, 0, 7, 2);
    light.position.copy(muzzle.position);
    head.add(light);

    root.add(head);

    return { root, head, muzzle, flash, light, lensMat };
  }

  public setPlacementMode(type: DefenseType | null): void {
    this.activePlacement = type;
    if (!type) {
      this.ghostGroup.visible = false;
      this.placementValid = false;
      this.placementReason = '';
      return;
    }
    this.ghostGroup.visible = true;
    this.ghostBarricade.visible = type === DefenseType.BARRICADE;
    this.ghostTurret.visible = type === DefenseType.TURRET;
  }

  public rotatePreview(): void {
    this.userYawOffset += Math.PI / 4;
  }

  private setGhostMaterial(root: THREE.Group, valid: boolean): void {
    const mat = valid ? this.ghostValidMat : this.ghostInvalidMat;
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj !== this.ghostRangeRing) {
        obj.material = mat;
      }
    });
    this.ghostRangeMat.color.setHex(valid ? 0x38c9ff : 0xff4d57);
  }

  public updatePlacementPreview(playerFootPos: THREE.Vector3): void {
    if (!this.activePlacement) return;

    this.raycaster.setFromCamera(this.centerNDC, this.camera);
    this.raycaster.far = 16;
    const hits = this.raycaster.intersectObjects(this.arena.placementFloorMeshes, false);

    if (hits.length === 0) {
      // Project 5m ahead onto y = 0 fallback so ghost doesn't vanish abruptly
      const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      forward.y = 0;
      if (forward.lengthSq() < 0.001) forward.set(0, 0, -1);
      forward.normalize();
      this.ghostPos.set(playerFootPos.x + forward.x * 5, 0, playerFootPos.z + forward.z * 5);
    } else {
      const p = hits[0].point;
      this.ghostPos.set(Math.round(p.x * 2) / 2, p.y, Math.round(p.z * 2) / 2);
    }

    // Face player's yaw direction + manual rotation offset
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.ghostYaw = Math.atan2(forward.x, forward.z) + this.userYawOffset;

    this.ghostGroup.position.copy(this.ghostPos);
    this.ghostGroup.rotation.y = this.ghostYaw;

    // Validate placement
    let valid = true;
    let reason = '';

    const owned =
      this.activePlacement === DefenseType.BARRICADE ? this.barricadeCount : this.turretCount;
    if (owned <= 0) {
      valid = false;
      reason = 'None owned — press [B] to buy in Shop';
    } else if (Math.abs(this.ghostPos.x) > 27.5 || Math.abs(this.ghostPos.z) > 27.5) {
      valid = false;
      reason = 'Too close to arena wall';
    } else if (this.arena.isNearSpawnGate(this.ghostPos.x, this.ghostPos.z, 4.4)) {
      valid = false;
      reason = 'Cannot block zombie spawn gates';
    } else if (this.arena.isOnRamp(this.ghostPos.x, this.ghostPos.z, 0.4)) {
      valid = false;
      reason = 'Cannot place on ramps';
    } else if (
      Math.hypot(this.ghostPos.x - playerFootPos.x, this.ghostPos.z - playerFootPos.z) < 1.85
    ) {
      valid = false;
      reason = 'Too close to player';
    } else {
      // Avoid clipping into pillars/crates/barriers (skip central platform when placing on its flat top)
      for (const obs of this.arena.obstacles) {
        if (obs.x === 0 && obs.z === 0 && this.ghostPos.y > 1.0) continue;
        const pad = this.activePlacement === DefenseType.BARRICADE ? 1.25 : 0.85;
        if (
          Math.abs(this.ghostPos.x - obs.x) < obs.halfX + pad &&
          Math.abs(this.ghostPos.z - obs.z) < obs.halfZ + pad
        ) {
          valid = false;
          reason = 'Blocked by obstacle';
          break;
        }
      }
      if (valid) {
        for (const d of this.defenses) {
          const minDist =
            d.type === DefenseType.BARRICADE && this.activePlacement === DefenseType.BARRICADE
              ? 2.2
              : 1.55;
          if (Math.hypot(this.ghostPos.x - d.position.x, this.ghostPos.z - d.position.z) < minDist) {
            valid = false;
            reason = 'Overlaps another defense';
            break;
          }
        }
      }
    }

    this.placementValid = valid;
    this.placementReason = reason;
    const activeGhost =
      this.activePlacement === DefenseType.BARRICADE ? this.ghostBarricade : this.ghostTurret;
    this.setGhostMaterial(activeGhost, valid);
  }

  public setRemoteGuestMode(
    enabled: boolean,
    onRequestPlace: ((type: DefenseType, pos: THREE.Vector3, yaw: number) => void) | null = null,
  ): void {
    this.remoteGuestMode = enabled;
    this.onRequestPlace = onRequestPlace;
  }

  public setHostCallbacks(
    onTurretFire: ((evt: DefenseFireEvent) => void) | null,
    onDefsChanged: (() => void) | null,
  ): void {
    this.onTurretFireEvent = onTurretFire;
    this.onDefsChanged = onDefsChanged;
  }

  public tryPlaceActive(): boolean {
    if (!this.activePlacement || !this.placementValid) {
      if (this.activePlacement) this.sfx.playError();
      return false;
    }

    const type = this.activePlacement;
    if (this.remoteGuestMode) {
      const owned = type === DefenseType.BARRICADE ? this.barricadeCount : this.turretCount;
      if (owned <= 0) return false;
      this.onRequestPlace?.(type, this.ghostPos.clone(), this.ghostYaw);
      this.sfx.playDeploy();
      return true;
    }

    if (type === DefenseType.BARRICADE) {
      if (this.barricadeCount <= 0) return false;
      this.barricadeCount -= 1;
      this.spawnDefense(type, this.ghostPos.clone(), this.ghostYaw);
      if (this.barricadeCount <= 0) this.setPlacementMode(null);
    } else {
      if (this.turretCount <= 0) return false;
      this.turretCount -= 1;
      this.spawnDefense(type, this.ghostPos.clone(), this.ghostYaw);
      if (this.turretCount <= 0) this.setPlacementMode(null);
    }

    this.sfx.playDeploy();
    this.onDefsChanged?.();
    return true;
  }

  public spawnDefenseForOwner(
    type: DefenseType,
    pos: THREE.Vector3,
    yaw: number,
    opts: { isYero: boolean; isLantaka: boolean; maxHp: number; ownerDmgMult: number },
  ): void {
    this.spawnDefense(type, pos.clone(), yaw, opts);
    this.onDefsChanged?.();
  }

  private createYeroBarricadeMesh(): THREE.Group {
    const g = new THREE.Group();
    const steelPostMat = new THREE.MeshStandardMaterial({
      color: 0x454a52,
      roughness: 0.52,
      metalness: 0.65,
    });
    const rustSteelMat = new THREE.MeshStandardMaterial({
      color: 0x7b5642,
      roughness: 0.62,
      metalness: 0.45,
    });
    const sandbagMat = new THREE.MeshStandardMaterial({
      color: 0x9f9278,
      roughness: 0.95,
      metalness: 0.02,
    });

    // 3 steel support posts
    for (const px of [-1.2, 0, 1.2]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.24, 0.16), steelPostMat);
      post.position.set(px, 0.62, -0.06);
      post.castShadow = true;
      post.receiveShadow = true;
      g.add(post);
    }

    // 3 overlapping corrugated rusty yero sheet panels!
    if (this.yeroPanelTpl) {
      for (let i = -1; i <= 1; i++) {
        const panel = this.yeroPanelTpl.clone(true);
        panel.scale.set(1.85, 1.38, 1.35);
        panel.position.set(i * 0.92, 0.66, 0.06 + (i === 0 ? 0.03 : 0));
        panel.rotation.z = i * 0.04;
        g.add(panel);
      }
    } else {
      for (const py of [0.3, 0.66, 1.0]) {
        const plank = new THREE.Mesh(new THREE.BoxGeometry(2.85, 0.28, 0.08), rustSteelMat);
        plank.position.set(0, py, 0.08);
        plank.castShadow = true;
        plank.receiveShadow = true;
        g.add(plank);
      }
    }

    // Crossbar & base sandbags
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.09, 0.09), steelPostMat);
    bar.position.set(0, 0.64, -0.14);
    bar.castShadow = true;
    g.add(bar);

    for (const sx of [-0.95, 0, 0.95]) {
      const bag = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.24, 0.44), sandbagMat);
      bag.position.set(sx, 0.12, -0.08);
      bag.castShadow = true;
      bag.receiveShadow = true;
      g.add(bag);
    }

    return g;
  }

  private createLantakaMesh(): {
    root: THREE.Group;
    head: THREE.Group;
    muzzle: THREE.Object3D;
    flash: THREE.Mesh;
    light: THREE.PointLight;
  } {
    const root = new THREE.Group();
    const head = new THREE.Group();
    root.add(head);

    if (this.lantakaTpl) {
      const cannon = this.lantakaTpl.clone(true);
      cannon.scale.setScalar(1.32);
      // Blender muzzle points -Y -> glTF -Z; Three turret rotation aligns local +Z to target
      cannon.rotation.y = Math.PI;
      head.add(cannon);
    } else {
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.22, 1.3, 12),
        new THREE.MeshStandardMaterial({ color: 0xb99455, roughness: 0.65 }),
      );
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(0, 0.72, 0);
      head.add(barrel);
    }

    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.92, 0.85);
    head.add(muzzle);

    const flash = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffa629, transparent: true, opacity: 0.9 }),
    );
    flash.position.copy(muzzle.position);
    flash.visible = false;
    head.add(flash);

    const light = new THREE.PointLight(0xff9224, 0, 14);
    light.position.set(0, 1.1, 0.8);
    head.add(light);

    return { root, head, muzzle, flash, light };
  }

  private spawnDefense(
    type: DefenseType,
    pos: THREE.Vector3,
    yaw: number,
    opts?: { id?: number; isYero?: boolean; isLantaka?: boolean; maxHp?: number; ownerDmgMult?: number },
  ): void {
    const id = opts?.id ?? this.nextId++;
    const isBarricade = type === DefenseType.BARRICADE;
    const isYero = opts?.isYero ?? this.useYeroBarricade;
    const useLantaka = opts?.isLantaka ?? this.useLantakaTurret;

    let mesh: THREE.Group;
    let turretHead: THREE.Group | undefined;
    let turretMuzzle: THREE.Object3D | undefined;
    let turretLight: THREE.PointLight | undefined;
    let turretFlashMesh: THREE.Mesh | undefined;
    let turretLensMat: THREE.MeshBasicMaterial | undefined;
    let isLantaka = false;

    if (isBarricade) {
      mesh = isYero
        ? this.createYeroBarricadeMesh()
        : this.createBarricadeMesh(false);
    } else if (useLantaka) {
      const built = this.createLantakaMesh();
      mesh = built.root;
      turretHead = built.head;
      turretMuzzle = built.muzzle;
      turretFlashMesh = built.flash;
      turretLight = built.light;
      isLantaka = true;
    } else {
      const built = this.createTurretMesh(false);
      mesh = built.root;
      turretHead = built.head;
      turretMuzzle = built.muzzle;
      turretFlashMesh = built.flash;
      turretLight = built.light;
      turretLensMat = built.lensMat;
    }

    mesh.position.copy(pos);
    mesh.rotation.y = yaw;

    // Overhead diegetic HP bar (shown when damaged)
    const hpBarGroup = new THREE.Group();
    hpBarGroup.position.y = isBarricade ? 1.55 : 1.95;
    hpBarGroup.visible = false;
    const hpBg = new THREE.Mesh(this.hpBgGeo, this.hpBgMat);
    const hpBarMat = new THREE.MeshBasicMaterial({ color: 0x38e27d, side: THREE.DoubleSide });
    const hpBarFill = new THREE.Mesh(this.hpFillGeo, hpBarMat);
    hpBarFill.position.z = 0.01;
    hpBarGroup.add(hpBg, hpBarFill);
    mesh.add(hpBarGroup);

    this.group.add(mesh);

    const halfW = isBarricade ? 1.4 : 0.48;
    const halfD = isBarricade ? 0.25 : 0.48;
    const halfH = isBarricade ? 0.58 : 0.72;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));

    const colliderDesc = RAPIER.ColliderDesc.cuboid(halfW, halfH, halfD)
      .setTranslation(pos.x, pos.y + halfH, pos.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setCollisionGroups(this.defenseCollisionGroups);
    const collider = this.world.createCollider(colliderDesc);

    const maxHp = opts?.maxHp ?? (isBarricade ? this.barricadeMaxHp : isLantaka ? 280 : 240);
    this.defenses.push({
      id,
      type,
      mesh,
      position: pos,
      yaw,
      halfWidth: halfW,
      halfDepth: halfD,
      hp: maxHp,
      maxHp,
      collider,
      hpBarGroup,
      hpBarFill,
      hpBarMat,
      hitShakeTimer: 0,
      turretHead,
      turretMuzzle,
      turretLight,
      turretFlashMesh,
      turretLensMat,
      isYero,
      isLantaka,
      ownerDmgMult: opts?.ownerDmgMult,
      fireCooldown: isLantaka ? 1.8 : 0.2,
      flashTimer: 0,
    });
  }

  public exportNetSnapshots(): NetDefenseSnapshot[] {
    return this.defenses.map((d) => ({
      id: d.id,
      type: d.type,
      isYero: Boolean(d.isYero),
      isLantaka: Boolean(d.isLantaka),
      x: round2(d.position.x),
      y: round2(d.position.y),
      z: round2(d.position.z),
      yaw: round2(d.yaw),
      hp: Math.max(0, Math.round(d.hp)),
      maxHp: d.maxHp,
    }));
  }

  public applyNetSnapshots(defs: NetDefenseSnapshot[]): void {
    const seen = new Set<number>();
    for (const ds of defs) {
      seen.add(ds.id);
      let d = this.defenses.find((item) => item.id === ds.id);
      if (!d) {
        this.spawnDefense(ds.type, new THREE.Vector3(ds.x, ds.y, ds.z), ds.yaw, {
          id: ds.id,
          isYero: ds.isYero,
          isLantaka: ds.isLantaka,
          maxHp: ds.maxHp,
        });
        d = this.defenses[this.defenses.length - 1];
      }
      if (ds.hp < d.hp) d.hitShakeTimer = 0.14;
      d.hp = ds.hp;
      d.maxHp = ds.maxHp;
      if (d.hp < d.maxHp) {
        const ratio = Math.max(0, d.hp / Math.max(1, d.maxHp));
        d.hpBarGroup.visible = true;
        d.hpBarFill.scale.x = Math.max(0.01, ratio);
        d.hpBarFill.position.x = -(1 - ratio) * 0.66;
        d.hpBarMat.color.setHex(ratio > 0.5 ? 0x38e27d : ratio > 0.25 ? 0xf5b942 : 0xff4d57);
      }
    }

    for (let i = this.defenses.length - 1; i >= 0; i--) {
      const d = this.defenses[i];
      if (!seen.has(d.id)) {
        this.sfx.playBarricadeBreak();
        this.spawnSplinters(d.position, d.type === DefenseType.BARRICADE ? 12 : 10);
        this.group.remove(d.mesh);
        d.hpBarMat.dispose();
        this.world.removeCollider(d.collider, false);
        this.defenses.splice(i, 1);
      }
    }
  }

  public triggerRemoteFire(evt: DefenseFireEvent, weaponSystem: WeaponSystem): void {
    const d = this.defenses.find((item) => item.id === evt.defId);
    const from = new THREE.Vector3(evt.fromX, evt.fromY, evt.fromZ);
    const to = new THREE.Vector3(evt.toX, evt.toY, evt.toZ);
    if (d && d.turretHead) {
      d.turretHead.rotation.y = Math.atan2(evt.toX - d.position.x, evt.toZ - d.position.z) - d.yaw;
      d.flashTimer = evt.isLantaka ? 0.22 : 0.05;
      if (evt.isLantaka) d.hitShakeTimer = 0.28;
      if (d.turretFlashMesh) d.turretFlashMesh.visible = true;
      if (d.turretLight) d.turretLight.intensity = evt.isLantaka ? 9.5 : 3.2;
    }

    weaponSystem.spawnTracer(from, to, evt.isLantaka ? 0xffaa2b : 0x38d9ff);
    weaponSystem.spawnImpactSparks(to, new THREE.Vector3(0, 1, 0), true);
    if (evt.isLantaka) {
      this.spawnSplinters(to, 16);
      this.sfx.playBarricadeBreak();
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xff8a1a,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(this.blastRingGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(to.x, this.arena.getGroundHeight(to.x, to.z) + 0.14, to.z);
      this.scene.add(ring);
      this.blastWaves.push({
        mesh: ring,
        mat: ringMat,
        life: 0.55,
        maxLife: 0.55,
        maxRadius: evt.blastRadius ?? 6.5,
      });
    } else {
      this.sfx.playTurretShot();
    }
  }

  public findBlockingDefense(
    zombiePos: THREE.Vector3,
    moveDir: THREE.Vector3,
    reachRadius: number,
  ): PlacedDefense | null {
    for (let i = 0; i < this.defenses.length; i++) {
      const d = this.defenses[i];
      if (Math.abs(d.position.y - zombiePos.y) > 1.2) continue;

      const dx = d.position.x - zombiePos.x;
      const dz = d.position.z - zombiePos.z;
      const dist = Math.hypot(dx, dz);
      const effectiveRadius =
        d.type === DefenseType.BARRICADE ? 1.55 + reachRadius : 0.75 + reachRadius;

      if (dist <= effectiveRadius) {
        // Transform zombie delta into barricade local space for tight blocking check
        if (d.type === DefenseType.BARRICADE) {
          const cos = Math.cos(-d.yaw);
          const sin = Math.sin(-d.yaw);
          const lx = dx * cos - dz * sin;
          const lz = dx * sin + dz * cos;
          if (Math.abs(lx) > d.halfWidth + 0.55 || Math.abs(lz) > d.halfDepth + reachRadius) {
            continue;
          }
        }
        // Only treat as blocking if roughly in front of the zombie's heading
        if (dist > 0.01) {
          const dot = (dx * moveDir.x + dz * moveDir.z) / dist;
          if (dot < 0.05 && dist > 1.1) continue;
        }
        return d;
      }
    }
    return null;
  }

  public damageDefense(id: number, amount: number): void {
    const idx = this.defenses.findIndex((d) => d.id === id);
    if (idx === -1) return;
    const d = this.defenses[idx];
    d.hp -= amount;
    d.hitShakeTimer = 0.14;

    const ratio = Math.max(0, d.hp / d.maxHp);
    d.hpBarGroup.visible = true;
    d.hpBarFill.scale.x = Math.max(0.01, ratio);
    d.hpBarFill.position.x = -(1 - ratio) * 0.66;
    d.hpBarMat.color.setHex(ratio > 0.5 ? 0x38e27d : ratio > 0.25 ? 0xf5b942 : 0xff4d57);

    if (d.hp <= 0) {
      this.sfx.playBarricadeBreak();
      this.spawnSplinters(d.position, d.type === DefenseType.BARRICADE ? 12 : 10);
      this.group.remove(d.mesh);
      d.hpBarMat.dispose();
      this.world.removeCollider(d.collider, false);
      this.defenses.splice(idx, 1);
      this.onDefsChanged?.();
    }
  }

  private spawnSplinters(origin: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.splinterGeo, this.splinterMat);
      m.position.set(
        origin.x + (Math.random() - 0.5) * 1.6,
        origin.y + 0.5 + Math.random() * 0.7,
        origin.z + (Math.random() - 0.5) * 0.6,
      );
      this.scene.add(m);
      this.splinters.push({
        mesh: m,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 6,
          2.5 + Math.random() * 4,
          (Math.random() - 0.5) * 6,
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10,
          (Math.random() - 0.5) * 10,
        ),
        life: 0.55 + Math.random() * 0.25,
      });
    }
  }

  private hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    this.losDir.subVectors(to, from);
    const dist = this.losDir.length();
    if (dist < 0.001) return true;
    this.losDir.divideScalar(dist);

    // Quick slab intersection test against solid sight-blocking pillars
    for (const obs of this.arena.obstacles) {
      if (!obs.blocksSight) continue;
      if (this.segmentIntersectsBox(from, to, obs.x, obs.z, obs.halfX, obs.halfZ, obs.height)) {
        return false;
      }
    }
    return true;
  }

  private segmentIntersectsBox(
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    bx: number,
    bz: number,
    hx: number,
    hz: number,
    height: number,
  ): boolean {
    let tMin = 0;
    let tMax = 1;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dz = p1.z - p0.z;

    const minX = bx - hx;
    const maxX = bx + hx;
    if (Math.abs(dx) < 1e-6) {
      if (p0.x < minX || p0.x > maxX) return false;
    } else {
      let t1 = (minX - p0.x) / dx;
      let t2 = (maxX - p0.x) / dx;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return false;
    }

    const minY = 0;
    const maxY = height;
    if (Math.abs(dy) < 1e-6) {
      if (p0.y < minY || p0.y > maxY) return false;
    } else {
      let t1 = (minY - p0.y) / dy;
      let t2 = (maxY - p0.y) / dy;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return false;
    }

    const minZ = bz - hz;
    const maxZ = bz + hz;
    if (Math.abs(dz) < 1e-6) {
      if (p0.z < minZ || p0.z > maxZ) return false;
    } else {
      let t1 = (minZ - p0.z) / dz;
      let t2 = (maxZ - p0.z) / dz;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return false;
    }

    return true;
  }

  public update(
    dt: number,
    playerFootPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    zombieManager: ZombieManager,
    weaponSystem: WeaponSystem,
    onTurretKill: (cash: number) => void,
  ): void {
    // Update ghost placement preview
    if (this.activePlacement) {
      this.updatePlacementPreview(playerFootPos);
    }

    // Update splinter particles
    for (let i = this.splinters.length - 1; i >= 0; i--) {
      const s = this.splinters[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        this.splinters.splice(i, 1);
      } else {
        s.vel.y -= 15 * dt;
        s.mesh.position.addScaledVector(s.vel, dt);
        s.mesh.rotation.x += s.rotVel.x * dt;
        s.mesh.rotation.y += s.rotVel.y * dt;
        s.mesh.scale.setScalar(Math.min(1, s.life * 2.5));
      }
    }

    // Update Lantaka shockwave rings
    for (let i = this.blastWaves.length - 1; i >= 0; i--) {
      const bw = this.blastWaves[i];
      bw.life -= dt;
      if (bw.life <= 0) {
        this.scene.remove(bw.mesh);
        bw.mat.dispose();
        this.blastWaves.splice(i, 1);
      } else {
        const prog = 1 - bw.life / bw.maxLife;
        bw.mesh.scale.setScalar(0.5 + prog * bw.maxRadius);
        bw.mat.opacity = 0.78 * (1 - prog);
      }
    }

    // Update all placed defenses
    for (const d of this.defenses) {
      if (d.hpBarGroup.visible) {
        d.hpBarGroup.lookAt(cameraPos);
      }

      if (d.hitShakeTimer > 0) {
        d.hitShakeTimer -= dt;
        const jitter = d.hitShakeTimer > 0 ? (Math.random() - 0.5) * 0.09 : 0;
        d.mesh.position.set(d.position.x + jitter, d.position.y, d.position.z + jitter);
      } else {
        d.mesh.position.copy(d.position);
      }

      if (d.type !== DefenseType.TURRET || !d.turretHead || !d.turretMuzzle) continue;

      if (d.flashTimer > 0) {
        d.flashTimer -= dt;
        if (d.flashTimer <= 0) {
          if (d.turretFlashMesh) d.turretFlashMesh.visible = false;
          if (d.turretLight) d.turretLight.intensity = 0;
        }
      }

      if (this.remoteGuestMode) {
        continue;
      }

      d.fireCooldown = Math.max(0, d.fireCooldown - dt);

      // Fuse spark anticipation glow for Kalburo Lantaka!
      if (d.isLantaka && d.flashTimer <= 0 && d.turretLight) {
        if (d.fireCooldown < 1.2) {
          d.turretLight.intensity = 1.6 + Math.sin(d.fireCooldown * 28) * 1.1;
        } else {
          d.turretLight.intensity = 0.45;
        }
      }

      this.losOrigin.set(d.position.x, d.position.y + 1.24, d.position.z);
      const scanRange = d.isLantaka ? 24 : TURRET_RANGE;
      const target = zombieManager.getNearestAliveZombie(
        this.losOrigin,
        scanRange,
        (tPos) => this.hasLineOfSight(this.losOrigin, tPos),
      );

      if (!target) {
        // Idle scanning sweep
        d.turretHead.rotation.y += dt * (d.isLantaka ? 0.25 : 0.7);
        d.turretHead.rotation.x *= 0.9;
        d.turretLensMat?.color.setHex(0x38c9ff);
        continue;
      }

      d.turretLensMat?.color.setHex(0xff4d3b);

      // Compute world yaw relative to defense base yaw
      const dx = target.pos.x - d.position.x;
      const dz = target.pos.z - d.position.z;
      const desiredWorldYaw = Math.atan2(dx, dz);
      const desiredLocalYaw = desiredWorldYaw - d.yaw;

      let diff = ((desiredLocalYaw - d.turretHead.rotation.y + Math.PI) % (Math.PI * 2)) - Math.PI;
      if (diff < -Math.PI) diff += Math.PI * 2;
      d.turretHead.rotation.y += diff * Math.min(1, dt * (d.isLantaka ? 4.5 : 11));

      if (!d.isLantaka) {
        const targetY = target.pos.y + target.stats.height * 0.58;
        const flatDist = Math.max(0.1, Math.hypot(dx, dz));
        const desiredPitch = -Math.atan2(targetY - (d.position.y + 1.24), flatDist);
        d.turretHead.rotation.x += (desiredPitch - d.turretHead.rotation.x) * Math.min(1, dt * 10);
      }

      if (d.isLantaka && Math.abs(diff) < 0.35 && d.fireCooldown <= 0) {
        // MASSIVE KALBURO LANTAKA BLAST every 8 seconds!
        d.fireCooldown = 8.0;
        d.flashTimer = 0.22;
        d.hitShakeTimer = 0.28;
        if (d.turretFlashMesh) {
          d.turretFlashMesh.visible = true;
          d.turretFlashMesh.scale.setScalar(1.55);
        }
        if (d.turretLight) d.turretLight.intensity = 9.5;

        d.turretMuzzle.getWorldPosition(this.muzzleWorld);
        const blastPos = target.pos.clone();
        const blastRadius = 6.5;
        const blastDmg = 240 * (d.ownerDmgMult ?? this.lantakaDmgMult);

        weaponSystem.spawnTracer(this.muzzleWorld, blastPos, 0xffaa2b);
        weaponSystem.spawnImpactSparks(blastPos, new THREE.Vector3(0, 1, 0), true);
        this.spawnSplinters(blastPos, 16);
        this.sfx.playBarricadeBreak();
        this.onTurretFireEvent?.({
          defId: d.id,
          fromX: round2(this.muzzleWorld.x),
          fromY: round2(this.muzzleWorld.y),
          fromZ: round2(this.muzzleWorld.z),
          toX: round2(blastPos.x),
          toY: round2(blastPos.y),
          toZ: round2(blastPos.z),
          isLantaka: true,
          blastRadius,
        });

        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xff8a1a,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const ring = new THREE.Mesh(this.blastRingGeo, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(blastPos.x, this.arena.getGroundHeight(blastPos.x, blastPos.z) + 0.14, blastPos.z);
        this.scene.add(ring);
        this.blastWaves.push({ mesh: ring, mat: ringMat, life: 0.55, maxLife: 0.55, maxRadius: blastRadius });

        for (let i = zombieManager.zombies.length - 1; i >= 0; i--) {
          const z = zombieManager.zombies[i];
          if (z.dying) continue;
          const bdx = z.pos.x - blastPos.x;
          const bdz = z.pos.z - blastPos.z;
          const bDist = Math.hypot(bdx, bdz);
          if (bDist <= blastRadius + z.radius) {
            const falloff = 1 - Math.min(0.45, (bDist / blastRadius) * 0.45);
            const res = zombieManager.damageZombie(z.id, blastDmg * falloff, false);
            const push = new THREE.Vector3(bdx, 0, bdz);
            if (push.lengthSq() > 0.01) push.normalize();
            else push.set(dx, 0, dz).normalize();
            zombieManager.applyKnockback(z.id, push, 18.0);
            zombieManager.stunZombie(z.id, 1.1);
            if (res.killed) onTurretKill(res.cashDrop);
          }
        }
        continue;
      }

      // Fire crisp tracer bullets when roughly aligned (normal Auto-Turret)
      if (!d.isLantaka && Math.abs(diff) < 0.28 && d.fireCooldown <= 0) {
        const targetY = target.pos.y + target.stats.height * 0.58;
        d.fireCooldown = TURRET_FIRE_INTERVAL;
        d.flashTimer = 0.05;
        if (d.turretFlashMesh) {
          d.turretFlashMesh.visible = true;
          d.turretFlashMesh.rotation.z = Math.random() * Math.PI;
        }
        if (d.turretLight) d.turretLight.intensity = 3.2;

        d.turretMuzzle.getWorldPosition(this.muzzleWorld);
        this.targetAimPos.set(target.pos.x, targetY, target.pos.z);

        weaponSystem.spawnTracer(this.muzzleWorld, this.targetAimPos, 0x38d9ff);
        weaponSystem.spawnImpactSparks(this.targetAimPos, new THREE.Vector3(0, 1, 0), true);
        this.sfx.playTurretShot();
        this.onTurretFireEvent?.({
          defId: d.id,
          fromX: round2(this.muzzleWorld.x),
          fromY: round2(this.muzzleWorld.y),
          fromZ: round2(this.muzzleWorld.z),
          toX: round2(this.targetAimPos.x),
          toY: round2(this.targetAimPos.y),
          toZ: round2(this.targetAimPos.z),
          isLantaka: false,
        });

        const res = zombieManager.damageZombie(target.id, TURRET_DAMAGE, false);
        if (res.killed) {
          onTurretKill(res.cashDrop);
        }
      }
    }
  }

  public clearAll(): void {
    for (const d of this.defenses) {
      this.group.remove(d.mesh);
      d.hpBarMat.dispose();
      this.world.removeCollider(d.collider, false);
    }
    this.defenses.length = 0;
    for (const s of this.splinters) {
      this.scene.remove(s.mesh);
    }
    this.splinters.length = 0;
    for (const bw of this.blastWaves) {
      this.scene.remove(bw.mesh);
      bw.mat.dispose();
    }
    this.blastWaves.length = 0;
    this.barricadeCount = 0;
    this.turretCount = 0;
    this.userYawOffset = 0;
    this.setPlacementMode(null);
  }

  public dispose(): void {
    this.clearAll();
    this.hpBgGeo.dispose();
    this.hpFillGeo.dispose();
    this.hpBgMat.dispose();
    this.splinterGeo.dispose();
    this.splinterMat.dispose();
    this.blastRingGeo.dispose();
    this.ghostValidMat.dispose();
    this.ghostInvalidMat.dispose();
    this.ghostRangeMat.dispose();
  }
}
