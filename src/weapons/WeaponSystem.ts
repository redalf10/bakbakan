import * as THREE from 'three';
import { WeaponSlot } from '../types.ts';
import type { SoundFX } from '../audio/SoundFX.ts';
import type { ZombieManager } from '../enemies/ZombieManager.ts';

interface Tracer {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  life: number;
  maxLife: number;
}

interface SparkParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface WeaponConfig {
  name: string;
  magSize: number;
  initialReserve: number;
  infiniteReserve: boolean;
  baseDamage: number;
  baseCooldown: number;
  reloadDuration: number;
  automatic: boolean;
  recoilZ: number;
  recoilPitch: number;
  spreadCrosshair: number;
  isPistol: boolean;
}

const WEAPON_CONFIGS: Record<WeaponSlot, WeaponConfig> = {
  [WeaponSlot.RIFLE]: {
    name: 'M4 BARANGAY RIPLE',
    magSize: 30,
    initialReserve: 120,
    infiniteReserve: false,
    baseDamage: 30,
    baseCooldown: 0.105, // ~570 RPM
    reloadDuration: 1.45,
    automatic: true,
    recoilZ: 0.075,
    recoilPitch: 0.065,
    spreadCrosshair: 9,
    isPistol: false,
  },
  [WeaponSlot.PISTOL]: {
    name: 'KWATRO-SINGKO PISTOL',
    magSize: 12,
    initialReserve: 999,
    infiniteReserve: true,
    baseDamage: 24,
    baseCooldown: 0.21,
    reloadDuration: 1.05,
    automatic: false,
    recoilZ: 0.055,
    recoilPitch: 0.05,
    spreadCrosshair: 7,
    isPistol: true,
  },
};

export interface ShotResult {
  fired: boolean;
  hit: boolean;
  headshot: boolean;
  killed: boolean;
  crosshairSpread: number;
}

/**
 * First-person viewmodel weapon system with procedural low-poly Rifle & Pistol,
 * walking bob, recoil kickback, muzzle flash, tracers, impact sparks, and hitscan raycasting.
 */
export class WeaponSystem {
  public readonly viewmodelRoot = new THREE.Group();
  public activeSlot: WeaponSlot = WeaponSlot.RIFLE;

  // Ammo state per slot
  private magAmmo: Record<WeaponSlot, number> = {
    [WeaponSlot.RIFLE]: 30,
    [WeaponSlot.PISTOL]: 12,
  };
  private reserveAmmo: Record<WeaponSlot, number> = {
    [WeaponSlot.RIFLE]: 120,
    [WeaponSlot.PISTOL]: 999,
  };

  // Upgrades
  public damageLevel = 1;
  public fireRateLevel = 1;
  public readonly fireRateMaxLevel = 6;

  // Combat stats
  public shotsFired = 0;
  public shotsHit = 0;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;
  private readonly sfx: SoundFX;

  private rifleGroup!: THREE.Group;
  private rifleMagMesh!: THREE.Mesh;
  private rifleMuzzleAnchor!: THREE.Object3D;
  private pistolGroup!: THREE.Group;
  private pistolMagMesh!: THREE.Mesh;
  private pistolMuzzleAnchor!: THREE.Object3D;

  private muzzleFlashMesh!: THREE.Group;
  private muzzleLight!: THREE.PointLight;
  private flashTimer = 0;

  private fireCooldown = 0;
  private suppressTimer = 0;
  private reloadTimer = 0;
  private reloadStagePlayed = 0;
  private triggerHeld = false;
  private triggerJustPressed = false;
  private externalTriggerHeld = false;
  private externalTriggerJustPressed = false;
  private recoilKickZ = 0;
  private recoilKickPitch = 0;
  private swayX = 0;
  private swayY = 0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly centerNDC = new THREE.Vector2(0, 0);
  private readonly tracers: Tracer[] = [];
  private readonly particles: SparkParticle[] = [];
  private readonly sparkGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
  private readonly sparkMatWorld = new THREE.MeshBasicMaterial({ color: 0xffd07a });
  private readonly sparkMatBlood = new THREE.MeshBasicMaterial({ color: 0xd92530 });

  private readonly baseOffset = new THREE.Vector3(0.27, -0.24, -0.46);
  private readonly muzzleWorldPos = new THREE.Vector3();

  // Bound event listeners
  private readonly handleMouseDown: (e: MouseEvent) => void;
  private readonly handleMouseUp: (e: MouseEvent) => void;
  private readonly handleMouseMove: (e: MouseEvent) => void;

  constructor(camera: THREE.PerspectiveCamera, scene: THREE.Scene, sfx: SoundFX) {
    this.camera = camera;
    this.scene = scene;
    this.sfx = sfx;

    this.viewmodelRoot.position.copy(this.baseOffset);
    this.camera.add(this.viewmodelRoot);

    this.buildProceduralRifle();
    this.buildProceduralPistol();
    this.buildMuzzleFlash();
    this.setActiveSlot(WeaponSlot.RIFLE);

    // TODO: Swap with GLTFLoader to replace the procedural rifle/pistol with Kenney or Quaternius .glb models.
    // Example:
    //   const loader = new GLTFLoader();
    //   loader.load('/models/assault_rifle.glb', (gltf) => {
    //     this.rifleGroup.clear();
    //     gltf.scene.scale.setScalar(0.5);
    //     gltf.scene.rotation.y = Math.PI;
    //     this.rifleGroup.add(gltf.scene);
    //     this.rifleGroup.add(this.rifleMuzzleAnchor);
    //   });

    this.handleMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && !(e.target as Element | null)?.closest('button, .mobile-controls, .overlay-backdrop')) {
        this.triggerHeld = true;
        this.triggerJustPressed = true;
      }
    };
    this.handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        this.triggerHeld = false;
      }
    };
    this.handleMouseMove = (e: MouseEvent) => {
      this.swayX = THREE.MathUtils.clamp(this.swayX - e.movementX * 0.00018, -0.028, 0.028);
      this.swayY = THREE.MathUtils.clamp(this.swayY + e.movementY * 0.00018, -0.022, 0.022);
    };

    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
    window.addEventListener('mousemove', this.handleMouseMove);
  }

  private buildProceduralRifle(): void {
    this.rifleGroup = new THREE.Group();

    const bodyDark = new THREE.MeshStandardMaterial({ color: 0x262c35, roughness: 0.45, metalness: 0.65 });
    const polymer = new THREE.MeshStandardMaterial({ color: 0x3b434f, roughness: 0.72, metalness: 0.18 });
    const accent = new THREE.MeshStandardMaterial({ color: 0xc99630, roughness: 0.5, metalness: 0.45 });
    const barrelMat = new THREE.MeshStandardMaterial({ color: 0x191d24, roughness: 0.35, metalness: 0.85 });
    const sightGlass = new THREE.MeshBasicMaterial({ color: 0x38d9ff, transparent: true, opacity: 0.35 });
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xff3b47 });

    // Lower & upper receiver
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.36), bodyDark);
    receiver.position.set(0, 0, -0.04);
    this.rifleGroup.add(receiver);

    // Tan tactical side trim rail
    const trimL = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.024, 0.2), accent);
    trimL.position.set(0, 0.015, -0.14);
    this.rifleGroup.add(trimL);

    // Handguard
    const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.078, 0.24), polymer);
    handguard.position.set(0, 0.008, -0.32);
    this.rifleGroup.add(handguard);

    // Barrel & muzzle brake
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.018, 0.22, 10), barrelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.012, -0.5);
    this.rifleGroup.add(barrel);

    const brake = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.055, 8), barrelMat);
    brake.rotation.x = Math.PI / 2;
    brake.position.set(0, 0.012, -0.61);
    this.rifleGroup.add(brake);

    // Top picatinny rail & holographic reflex sight
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.018, 0.42), barrelMat);
    rail.position.set(0, 0.064, -0.12);
    this.rifleGroup.add(rail);

    const sightBase = new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.024, 0.09), bodyDark);
    sightBase.position.set(0, 0.082, -0.02);
    this.rifleGroup.add(sightBase);

    const sightHoodL = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.052, 0.075), bodyDark);
    sightHoodL.position.set(-0.026, 0.115, -0.02);
    this.rifleGroup.add(sightHoodL);
    const sightHoodR = sightHoodL.clone();
    sightHoodR.position.x = 0.026;
    this.rifleGroup.add(sightHoodR);
    const sightTop = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.009, 0.075), bodyDark);
    sightTop.position.set(0, 0.14, -0.02);
    this.rifleGroup.add(sightTop);

    const lens = new THREE.Mesh(new THREE.PlaneGeometry(0.044, 0.042), sightGlass);
    lens.position.set(0, 0.116, -0.02);
    this.rifleGroup.add(lens);

    const redDot = new THREE.Mesh(new THREE.SphereGeometry(0.0055, 6, 6), dotMat);
    redDot.position.set(0, 0.116, -0.02);
    this.rifleGroup.add(redDot);

    // Angled pistol grip
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.14, 0.068), polymer);
    grip.position.set(0, -0.1, 0.085);
    grip.rotation.x = 0.28;
    this.rifleGroup.add(grip);

    // Forward vertical grip
    const foreGrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.095, 0.042), polymer);
    foreGrip.position.set(0, -0.075, -0.32);
    this.rifleGroup.add(foreGrip);

    // Curved detachable magazine (animates on reload)
    this.rifleMagMesh = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.18, 0.075), accent);
    this.rifleMagMesh.position.set(0, -0.125, -0.12);
    this.rifleMagMesh.rotation.x = -0.18;
    this.rifleGroup.add(this.rifleMagMesh);

    // Rear buttstock
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.11, 0.22), polymer);
    stock.position.set(0, -0.01, 0.24);
    this.rifleGroup.add(stock);

    // Muzzle anchor
    this.rifleMuzzleAnchor = new THREE.Object3D();
    this.rifleMuzzleAnchor.position.set(0, 0.015, -0.65);
    this.rifleGroup.add(this.rifleMuzzleAnchor);

    this.viewmodelRoot.add(this.rifleGroup);
  }

  private buildProceduralPistol(): void {
    this.pistolGroup = new THREE.Group();

    const slideMat = new THREE.MeshStandardMaterial({ color: 0x303744, roughness: 0.35, metalness: 0.78 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e2229, roughness: 0.7, metalness: 0.25 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x38c9ff, emissive: 0x1177aa, emissiveIntensity: 0.6 });

    const slide = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.068, 0.28), slideMat);
    slide.position.set(0, 0.03, -0.1);
    this.pistolGroup.add(slide);

    const lower = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.045, 0.22), frameMat);
    lower.position.set(0, -0.015, -0.07);
    this.pistolGroup.add(lower);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.09, 8), frameMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.032, -0.25);
    this.pistolGroup.add(barrel);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.14, 0.072), frameMat);
    grip.position.set(0, -0.09, 0.01);
    grip.rotation.x = 0.24;
    this.pistolGroup.add(grip);

    this.pistolMagMesh = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.12, 0.05), slideMat);
    this.pistolMagMesh.position.set(0, -0.095, 0.01);
    this.pistolMagMesh.rotation.x = 0.24;
    this.pistolGroup.add(this.pistolMagMesh);

    const sight = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.014, 0.02), accentMat);
    sight.position.set(0, 0.07, -0.21);
    this.pistolGroup.add(sight);

    this.pistolMuzzleAnchor = new THREE.Object3D();
    this.pistolMuzzleAnchor.position.set(0, 0.035, -0.32);
    this.pistolGroup.add(this.pistolMuzzleAnchor);

    this.viewmodelRoot.add(this.pistolGroup);
  }

  private buildMuzzleFlash(): void {
    this.muzzleFlashMesh = new THREE.Group();
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffe484,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.085, 0), flashMat);
    core.scale.set(0.8, 0.8, 1.9);
    this.muzzleFlashMesh.add(core);

    const plane1 = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.09), flashMat);
    const plane2 = new THREE.Mesh(new THREE.PlaneGeometry(0.09, 0.24), flashMat);
    this.muzzleFlashMesh.add(plane1, plane2);

    this.muzzleFlashMesh.visible = false;
    this.viewmodelRoot.add(this.muzzleFlashMesh);

    this.muzzleLight = new THREE.PointLight(0xffb84d, 0, 8, 2);
    this.viewmodelRoot.add(this.muzzleLight);
  }

  public setActiveSlot(slot: WeaponSlot): void {
    if (this.activeSlot !== slot) {
      this.activeSlot = slot;
      this.reloadTimer = 0;
      this.reloadStagePlayed = 0;
      this.rifleMagMesh.position.set(0, -0.125, -0.12);
      this.pistolMagMesh.position.set(0, -0.095, 0.01);
    }
    this.rifleGroup.visible = slot === WeaponSlot.RIFLE;
    this.pistolGroup.visible = slot === WeaponSlot.PISTOL;

    const anchor = slot === WeaponSlot.RIFLE ? this.rifleMuzzleAnchor : this.pistolMuzzleAnchor;
    this.muzzleFlashMesh.position.copy(anchor.position);
    this.muzzleLight.position.copy(anchor.position);
  }

  public setVisible(visible: boolean): void {
    this.viewmodelRoot.visible = visible;
    if (!visible) {
      this.triggerHeld = false;
      this.triggerJustPressed = false;
      this.externalTriggerHeld = false;
      this.externalTriggerJustPressed = false;
      this.flashTimer = 0;
      this.muzzleFlashMesh.visible = false;
      this.muzzleLight.intensity = 0;
    } else {
      this.triggerHeld = false;
      this.triggerJustPressed = false;
      this.externalTriggerHeld = false;
      this.externalTriggerJustPressed = false;
      this.suppressTimer = Math.max(this.suppressTimer, 0.18);
    }
  }

  public setExternalTrigger(held: boolean): void {
    if (held && !this.externalTriggerHeld) {
      this.externalTriggerJustPressed = true;
    }
    this.externalTriggerHeld = held;
  }

  public suppressFire(durationSec: number): void {
    this.suppressTimer = Math.max(this.suppressTimer, durationSec);
    this.triggerHeld = false;
    this.triggerJustPressed = false;
    this.externalTriggerHeld = false;
    this.externalTriggerJustPressed = false;
  }

  public getWeaponName(): string {
    return WEAPON_CONFIGS[this.activeSlot].name;
  }

  public getMagAmmo(): number {
    return this.magAmmo[this.activeSlot];
  }

  public getMagSize(): number {
    return WEAPON_CONFIGS[this.activeSlot].magSize;
  }

  public getReserveAmmo(): number {
    return this.reserveAmmo[this.activeSlot];
  }

  public isInfiniteReserve(): boolean {
    return WEAPON_CONFIGS[this.activeSlot].infiniteReserve;
  }

  public isReloading(): boolean {
    return this.reloadTimer > 0;
  }

  public getReloadProgress(): number {
    if (this.reloadTimer <= 0) return 0;
    const dur = WEAPON_CONFIGS[this.activeSlot].reloadDuration;
    return 1 - this.reloadTimer / dur;
  }

  public getDamageCost(): number {
    return 75 + (this.damageLevel - 1) * 50;
  }

  public getFireRateCost(): number {
    return 80 + (this.fireRateLevel - 1) * 55;
  }

  public upgradeDamage(): void {
    this.damageLevel += 1;
  }

  public upgradeFireRate(): boolean {
    if (this.fireRateLevel >= this.fireRateMaxLevel) return false;
    this.fireRateLevel += 1;
    return true;
  }

  public getCurrentDamage(slot = this.activeSlot): number {
    const cfg = WEAPON_CONFIGS[slot];
    return Math.round(cfg.baseDamage * (1 + (this.damageLevel - 1) * 0.35));
  }

  public getCurrentCooldown(slot = this.activeSlot): number {
    const cfg = WEAPON_CONFIGS[slot];
    return cfg.baseCooldown * Math.pow(0.88, this.fireRateLevel - 1);
  }

  public refillReserveOnWaveClear(): void {
    // Generous wave reward so player stays engaged with the rifle
    this.reserveAmmo[WeaponSlot.RIFLE] = Math.min(180, this.reserveAmmo[WeaponSlot.RIFLE] + 90);
    if (this.magAmmo[WeaponSlot.RIFLE] === 0 && this.reserveAmmo[WeaponSlot.RIFLE] > 0) {
      const take = Math.min(WEAPON_CONFIGS[WeaponSlot.RIFLE].magSize, this.reserveAmmo[WeaponSlot.RIFLE]);
      this.magAmmo[WeaponSlot.RIFLE] = take;
      this.reserveAmmo[WeaponSlot.RIFLE] -= take;
    }
  }

  public startReload(): void {
    const cfg = WEAPON_CONFIGS[this.activeSlot];
    if (this.reloadTimer > 0) return;
    if (this.magAmmo[this.activeSlot] >= cfg.magSize) return;
    if (!cfg.infiniteReserve && this.reserveAmmo[this.activeSlot] <= 0) {
      this.sfx.playEmptyClick();
      return;
    }
    this.reloadTimer = cfg.reloadDuration;
    this.reloadStagePlayed = 1;
    this.sfx.playReloadClick('out');
  }

  public getAccuracy(): number {
    if (this.shotsFired === 0) return 0;
    return Math.round((this.shotsHit / this.shotsFired) * 100);
  }

  public reset(): void {
    this.magAmmo[WeaponSlot.RIFLE] = 30;
    this.reserveAmmo[WeaponSlot.RIFLE] = 120;
    this.magAmmo[WeaponSlot.PISTOL] = 12;
    this.reserveAmmo[WeaponSlot.PISTOL] = 999;
    this.damageLevel = 1;
    this.fireRateLevel = 1;
    this.shotsFired = 0;
    this.shotsHit = 0;
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.reloadStagePlayed = 0;
    this.triggerHeld = false;
    this.triggerJustPressed = false;
    this.recoilKickZ = 0;
    this.recoilKickPitch = 0;
    this.flashTimer = 0;
    this.muzzleFlashMesh.visible = false;
    this.muzzleLight.intensity = 0;
    this.setActiveSlot(WeaponSlot.RIFLE);
    this.clearEffects();
  }

  private clearEffects(): void {
    for (const t of this.tracers) {
      this.scene.remove(t.line);
      t.line.geometry.dispose();
      t.mat.dispose();
    }
    this.tracers.length = 0;
    for (const p of this.particles) {
      this.scene.remove(p.mesh);
    }
    this.particles.length = 0;
  }

  public spawnTracer(fromWorld: THREE.Vector3, toWorld: THREE.Vector3, color = 0xffe07d): void {
    const geo = new THREE.BufferGeometry().setFromPoints([fromWorld.clone(), toWorld.clone()]);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const line = new THREE.Line(geo, mat);
    this.scene.add(line);
    this.tracers.push({ line, mat, life: 0.075, maxLife: 0.075 });
  }

  public spawnImpactSparks(point: THREE.Vector3, normal: THREE.Vector3, isBlood: boolean): void {
    const count = isBlood ? 6 : 4;
    const mat = isBlood ? this.sparkMatBlood : this.sparkMatWorld;
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(this.sparkGeo, mat);
      mesh.position.copy(point);
      const scale = isBlood ? 0.8 + Math.random() * 0.7 : 0.5 + Math.random() * 0.5;
      mesh.scale.setScalar(scale);
      const vel = new THREE.Vector3(
        normal.x + (Math.random() - 0.5) * 1.8,
        normal.y + Math.random() * 1.4,
        normal.z + (Math.random() - 0.5) * 1.8,
      ).multiplyScalar(isBlood ? 3.5 + Math.random() * 3.0 : 4.2 + Math.random() * 3.5);
      this.scene.add(mesh);
      this.particles.push({ mesh, vel, life: 0.24 + Math.random() * 0.14, maxLife: 0.36 });
    }
  }

  public update(
    dt: number,
    canShoot: boolean,
    bobPhase: number,
    moveSpeedRatio: number,
    arenaBlockingMeshes: THREE.Object3D[],
    zombieManager: ZombieManager,
    onCameraKick: (pitch: number) => void,
    onKill: (cash: number, headshot: boolean) => void,
  ): ShotResult {
    const result: ShotResult = {
      fired: false,
      hit: false,
      headshot: false,
      killed: false,
      crosshairSpread: 0,
    };

    // Update active tracers & impact particles even while paused/placing
    this.updateEffects(dt);

    // Muzzle flash fade
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.muzzleFlashMesh.visible = false;
        this.muzzleLight.intensity = 0;
      }
    }

    // Cooldown & sway recovery
    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    if (this.suppressTimer > 0) this.suppressTimer -= dt;
    this.swayX *= Math.max(0, 1 - dt * 11);
    this.swayY *= Math.max(0, 1 - dt * 11);
    this.recoilKickZ *= Math.max(0, 1 - dt * 15);
    this.recoilKickPitch *= Math.max(0, 1 - dt * 14);

    // Reload timer & magazine slide animation
    const cfg = WEAPON_CONFIGS[this.activeSlot];
    let reloadTiltZ = 0;
    let reloadDropY = 0;
    if (this.reloadTimer > 0) {
      this.reloadTimer -= dt;
      const progress = Math.min(1, 1 - this.reloadTimer / cfg.reloadDuration);

      if (progress > 0.48 && this.reloadStagePlayed === 1) {
        this.reloadStagePlayed = 2;
        this.sfx.playReloadClick('in');
      }
      if (progress > 0.8 && this.reloadStagePlayed === 2) {
        this.reloadStagePlayed = 3;
        this.sfx.playReloadClick('bolt');
      }

      // Smooth tilt & mag drop curve
      const tiltCurve = Math.sin(progress * Math.PI);
      reloadTiltZ = 0.42 * tiltCurve;
      reloadDropY = -0.06 * tiltCurve;

      const magDrop = progress < 0.5 ? progress * 2 : (1 - progress) * 2;
      if (this.activeSlot === WeaponSlot.RIFLE) {
        this.rifleMagMesh.position.y = -0.125 - magDrop * 0.24;
      } else {
        this.pistolMagMesh.position.y = -0.095 - magDrop * 0.22;
      }

      if (this.reloadTimer <= 0) {
        this.reloadTimer = 0;
        this.reloadStagePlayed = 0;
        const needed = cfg.magSize - this.magAmmo[this.activeSlot];
        if (cfg.infiniteReserve) {
          this.magAmmo[this.activeSlot] = cfg.magSize;
        } else {
          const take = Math.min(needed, this.reserveAmmo[this.activeSlot]);
          this.magAmmo[this.activeSlot] += take;
          this.reserveAmmo[this.activeSlot] -= take;
        }
        this.rifleMagMesh.position.set(0, -0.125, -0.12);
        this.pistolMagMesh.position.set(0, -0.095, 0.01);
      }
    }

    // Apply bob + sway + recoil + reload pose to viewmodel
    const bobX = Math.cos(bobPhase) * 0.012 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(bobPhase)) * -0.014 * moveSpeedRatio;
    this.viewmodelRoot.position.set(
      this.baseOffset.x + bobX + this.swayX,
      this.baseOffset.y + bobY + this.swayY + reloadDropY,
      this.baseOffset.z + this.recoilKickZ,
    );
    this.viewmodelRoot.rotation.set(this.recoilKickPitch, this.swayX * 0.5, reloadTiltZ);

    // Check fire input
    const wantsFire = cfg.automatic
      ? this.triggerHeld || this.externalTriggerHeld
      : this.triggerJustPressed || this.externalTriggerJustPressed;
    this.triggerJustPressed = false;
    this.externalTriggerJustPressed = false;

    if (!canShoot || !wantsFire || this.reloadTimer > 0 || this.fireCooldown > 0 || this.suppressTimer > 0) {
      return result;
    }

    if (this.magAmmo[this.activeSlot] <= 0) {
      this.fireCooldown = 0.25;
      if (cfg.infiniteReserve || this.reserveAmmo[this.activeSlot] > 0) {
        this.startReload();
      } else {
        this.sfx.playEmptyClick();
      }
      return result;
    }

    // Execute shot!
    this.magAmmo[this.activeSlot] -= 1;
    this.fireCooldown = this.getCurrentCooldown();
    this.shotsFired += 1;
    this.recoilKickZ = Math.min(0.11, this.recoilKickZ + cfg.recoilZ);
    this.recoilKickPitch = Math.min(0.12, this.recoilKickPitch + cfg.recoilPitch);
    onCameraKick(cfg.recoilPitch);

    this.flashTimer = 0.048;
    this.muzzleFlashMesh.visible = true;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI;
    this.muzzleLight.intensity = 4.2;
    this.sfx.playGunshot(cfg.isPistol);

    result.fired = true;
    result.crosshairSpread = cfg.spreadCrosshair;

    // Hitscan raycast from exact screen center
    this.raycaster.setFromCamera(this.centerNDC, this.camera);
    this.raycaster.far = 140;

    const worldHits = this.raycaster.intersectObjects(arenaBlockingMeshes, false);
    const closestWorldDist = worldHits.length > 0 ? worldHits[0].distance : 120;

    const zombieHitMeshes = zombieManager.getHitMeshes();
    const zombieHits = this.raycaster.intersectObjects(zombieHitMeshes, false);

    const anchor = this.activeSlot === WeaponSlot.RIFLE ? this.rifleMuzzleAnchor : this.pistolMuzzleAnchor;
    anchor.getWorldPosition(this.muzzleWorldPos);

    if (zombieHits.length > 0 && zombieHits[0].distance <= closestWorldDist) {
      const zHit = zombieHits[0];
      const zombieId = zHit.object.userData.zombieId as number;
      const isHead = zHit.object.userData.hitPart === 'head';
      const dmg = this.getCurrentDamage() * (isHead ? 2.0 : 1.0);

      const damageRes = zombieManager.damageZombie(zombieId, dmg, isHead);
      if (damageRes.hit) {
        this.shotsHit += 1;
        result.hit = true;
        result.headshot = isHead;
        result.killed = damageRes.killed;
        this.sfx.playHitmarker(isHead);
        if (damageRes.killed) {
          onKill(damageRes.cashDrop, isHead);
        }
      }

      const normal = zHit.face
        ? zHit.face.normal.clone().transformDirection(zHit.object.matrixWorld)
        : new THREE.Vector3(0, 1, 0);
      this.spawnTracer(this.muzzleWorldPos, zHit.point, isHead ? 0xffd447 : 0xffe07d);
      this.spawnImpactSparks(zHit.point, normal, true);
    } else if (worldHits.length > 0) {
      const wHit = worldHits[0];
      const normal = wHit.face
        ? wHit.face.normal.clone().transformDirection(wHit.object.matrixWorld)
        : new THREE.Vector3(0, 1, 0);
      this.spawnTracer(this.muzzleWorldPos, wHit.point, 0xffe07d);
      this.spawnImpactSparks(wHit.point, normal, false);
    } else {
      const endPoint = this.raycaster.ray.origin
        .clone()
        .addScaledVector(this.raycaster.ray.direction, 90);
      this.spawnTracer(this.muzzleWorldPos, endPoint, 0xffe07d);
    }

    // Auto-reload smoothly on last bullet if reserve remains
    if (this.magAmmo[this.activeSlot] === 0 && (cfg.infiniteReserve || this.reserveAmmo[this.activeSlot] > 0)) {
      this.startReload();
    }

    return result;
  }

  private updateEffects(dt: number): void {
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.scene.remove(t.line);
        t.line.geometry.dispose();
        t.mat.dispose();
        this.tracers.splice(i, 1);
      } else {
        t.mat.opacity = t.life / t.maxLife;
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.particles.splice(i, 1);
      } else {
        p.vel.y -= 14 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.scale.multiplyScalar(Math.max(0.1, 1 - dt * 2.8));
      }
    }
  }

  public dispose(): void {
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    window.removeEventListener('mousemove', this.handleMouseMove);
    this.clearEffects();
    this.sparkGeo.dispose();
    this.sparkMatWorld.dispose();
    this.sparkMatBlood.dispose();
  }
}
