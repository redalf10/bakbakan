import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Arena } from '../world/Arena.ts';
import type { SoundFX } from '../audio/SoundFX.ts';
import type { ZombieManager } from '../enemies/ZombieManager.ts';

export type BatangKalyeSlot = 'TIRADOR' | 'PELLET';

interface MarbleSpill {
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  pos: THREE.Vector3;
  radius: number;
  life: number;
  tickTimer: number;
  slippedIds: Set<number>;
}

interface FxParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

export interface BatangKalyeActionResult {
  fired: boolean;
  hit: boolean;
  headshot: boolean;
  killed: boolean;
  crosshairSpread: number;
}

/**
 * First-person hit-and-run arsenal for THE BATANG KALYE (+28% movement speed!):
 *  - [1] Tirador / Slingshot (Primary): high-velocity stones, HIGH knockback, zero ammo cost!
 *  - [2] Pellet Gun (Secondary): rapid-fire plastic BBs w/ huge 60-BB magazine (close-range shred!).
 *  - [E] Jolen (Marbles) Spill (Deployable): drops glossy marbles that trip, stun & DoT zombies!
 */
export class BatangKalyeArsenal {
  public readonly viewmodelRoot = new THREE.Group();
  public activeSlot: BatangKalyeSlot = 'TIRADOR';

  public bbMag = 60;
  public readonly bbMagSize = 60;
  public reloading = false;
  private reloadTimer = 0;
  private readonly reloadDuration = 1.05;

  public jolenCharges = 3;
  public readonly maxJolenCharges = 4;
  private jolenRechargeTimer = 0;

  public damageLevel = 1;
  public fireRateLevel = 1;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;
  private readonly arena: Arena;
  private readonly sfx: SoundFX;

  private readonly tiradorView = new THREE.Group();
  private readonly pelletView = new THREE.Group();
  private readonly gltfLoader = new GLTFLoader();

  private readonly marbleSpills: MarbleSpill[] = [];
  private readonly fxParticles: FxParticle[] = [];

  private readonly raycaster = new THREE.Raycaster();
  private readonly centerNDC = new THREE.Vector2(0, 0);
  private readonly sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private readonly marbleGeo = new THREE.SphereGeometry(0.11, 8, 6);
  private readonly spillRingGeo = new THREE.CircleGeometry(1, 24);
  private readonly stoneMat = new THREE.MeshBasicMaterial({ color: 0xbcb6ac });
  private readonly bbMat = new THREE.MeshBasicMaterial({ color: 0xffd268 });
  private readonly marbleMats = [
    new THREE.MeshStandardMaterial({ color: 0xeb3842, roughness: 0.12 }),
    new THREE.MeshStandardMaterial({ color: 0x2e8fff, roughness: 0.12 }),
    new THREE.MeshStandardMaterial({ color: 0x38d86b, roughness: 0.12 }),
    new THREE.MeshStandardMaterial({ color: 0xffc82a, roughness: 0.12 }),
  ];

  private attackCooldown = 0;
  private recoilKick = 0;
  private suppressTimer = 0;
  private triggerHeld = false;
  private externalTriggerHeld = false;
  private visible = false;

  private readonly baseOffset = new THREE.Vector3(0.24, -0.24, -0.44);
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpPush = new THREE.Vector3();

  private readonly handleMouseDown: (e: MouseEvent) => void;
  private readonly handleMouseUp: (e: MouseEvent) => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    scene: THREE.Scene,
    arena: Arena,
    sfx: SoundFX,
  ) {
    this.camera = camera;
    this.scene = scene;
    this.arena = arena;
    this.sfx = sfx;

    this.viewmodelRoot.position.copy(this.baseOffset);
    this.viewmodelRoot.visible = false;
    this.camera.add(this.viewmodelRoot);

    this.viewmodelRoot.add(this.tiradorView, this.pelletView);
    this.buildFallbackViewmodels();
    this.loadModels();
    this.setActiveSlot('TIRADOR');

    this.handleMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && !(e.target as Element | null)?.closest('button, .mobile-controls, .overlay-backdrop')) {
        this.triggerHeld = true;
      }
    };
    this.handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.triggerHeld = false;
    };
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
  }

  private buildFallbackViewmodels(): void {
    const fork = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.35, 8),
      new THREE.MeshStandardMaterial({ color: 0x8e5c34, roughness: 0.8 }),
    );
    this.tiradorView.add(fork);

    const gun = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.09, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x22242a, roughness: 0.45 }),
    );
    this.pelletView.add(gun);
  }

  private loadModels(): void {
    const loadOne = (file: string, cb: (tpl: THREE.Group) => void) => {
      this.gltfLoader.load(
        `${import.meta.env.BASE_URL}models/${file}`,
        (gltf) => cb(gltf.scene),
        undefined,
        (err) => console.warn(`Batang Kalye model load failed (${file}):`, err),
      );
    };

    loadOne('tirador.glb', (tpl) => {
      this.tiradorView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(0.95);
      vm.position.set(0.02, -0.02, -0.04);
      this.tiradorView.add(vm);
    });

    loadOne('pellet_gun.glb', (tpl) => {
      this.pelletView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(1.08);
      vm.position.set(0.02, -0.03, -0.06);
      // Flip Blender -Y muzzle (+Z glTF) forward along -Z camera sightline!
      vm.rotation.y = Math.PI;
      this.pelletView.add(vm);
    });
  }

  public setVisible(v: boolean): void {
    this.visible = v;
    this.viewmodelRoot.visible = v;
    if (!v) {
      this.triggerHeld = false;
      this.externalTriggerHeld = false;
    }
  }

  public setExternalTrigger(held: boolean): void {
    this.externalTriggerHeld = held;
  }

  public suppressFire(duration: number): void {
    this.suppressTimer = Math.max(this.suppressTimer, duration);
  }

  public setActiveSlot(slot: BatangKalyeSlot): void {
    this.activeSlot = slot;
    this.tiradorView.visible = slot === 'TIRADOR';
    this.pelletView.visible = slot === 'PELLET';
    if (slot === 'TIRADOR') {
      this.reloading = false;
      this.reloadTimer = 0;
    }
  }

  public startReload(): void {
    if (this.activeSlot !== 'PELLET' || this.reloading || this.bbMag >= this.bbMagSize) return;
    this.reloading = true;
    this.reloadTimer = this.reloadDuration;
    this.sfx.playReloadClick('out');
  }

  public getReloadProgress(): number {
    if (!this.reloading) return 1;
    return Math.max(0, Math.min(1, 1 - this.reloadTimer / this.reloadDuration));
  }

  public getJolenRechargeProgress(): number {
    if (this.jolenCharges >= this.maxJolenCharges) return 1;
    return Math.min(1, this.jolenRechargeTimer / 10.0);
  }

  public refillOnWaveClear(): void {
    this.jolenCharges = Math.min(this.maxJolenCharges, this.jolenCharges + 2);
  }

  public reset(): void {
    this.clearEffects();
    this.bbMag = this.bbMagSize;
    this.reloading = false;
    this.reloadTimer = 0;
    this.jolenCharges = 3;
    this.jolenRechargeTimer = 0;
    this.attackCooldown = 0;
    this.recoilKick = 0;
    this.suppressTimer = 0;
    this.damageLevel = 1;
    this.fireRateLevel = 1;
    this.setActiveSlot('TIRADOR');
  }

  public clearEffects(): void {
    for (const sp of this.marbleSpills) {
      this.scene.remove(sp.group);
      sp.ringMat.dispose();
    }
    this.marbleSpills.length = 0;
    for (const fx of this.fxParticles) this.scene.remove(fx.mesh);
    this.fxParticles.length = 0;
  }

  private getDamageMult(): number {
    return 1 + (this.damageLevel - 1) * 0.35;
  }

  private getFireRateMult(): number {
    return 1 + (this.fireRateLevel - 1) * 0.12;
  }

  private spawnSparks(pos: THREE.Vector3, mat: THREE.MeshBasicMaterial, count = 6): void {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.sparkGeo, mat);
      m.position.copy(pos);
      m.scale.setScalar(0.55 + Math.random() * 0.6);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 4.8;
      this.scene.add(m);
      this.fxParticles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.5 + Math.random() * 3.0, Math.sin(a) * spd),
        life: 0.22 + Math.random() * 0.2,
      });
    }
  }

  private fireTirador(
    blockingMeshes: THREE.Object3D[],
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): BatangKalyeActionResult {
    this.raycaster.setFromCamera(this.centerNDC, this.camera);
    const zHits = this.raycaster.intersectObjects(zombies.getHitMeshes(), false);
    const wHits = this.raycaster.intersectObjects(blockingMeshes, false);
    const zHit = zHits.length > 0 ? zHits[0] : null;
    const wHit = wHits.length > 0 ? wHits[0] : null;

    this.recoilKick = 0.10;
    this.sfx.playReloadClick('bolt');

    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const fx = new THREE.Mesh(this.sparkGeo, this.stoneMat);
    fx.position.copy(this.tmpPos).addScaledVector(this.tmpFwd, 0.8);
    fx.scale.setScalar(1.1);
    this.scene.add(fx);
    this.fxParticles.push({ mesh: fx, vel: this.tmpFwd.clone().multiplyScalar(62), life: 0.18 });

    if (zHit && (!wHit || zHit.distance <= wHit.distance)) {
      const id = zHit.object.userData?.zombieId as number | undefined;
      const part = zHit.object.userData?.hitPart as 'head' | 'body' | 'legs' | undefined;
      if (id !== undefined) {
        const isHs = part === 'head';
        const baseDmg = 48 * this.getDamageMult();
        const dmg = isHs ? baseDmg * 1.9 : baseDmg;
        const res = zombies.damageZombie(id, dmg, isHs);
        // HIGH KNOCKBACK stone shot!
        this.tmpPush.set(this.tmpFwd.x, 0, this.tmpFwd.z).normalize();
        zombies.applyKnockback(id, this.tmpPush, 17.5);
        this.spawnSparks(zHit.point, this.stoneMat, isHs ? 10 : 6);
        if (res.killed) onKill(res.cashDrop, isHs);
        return { fired: true, hit: true, headshot: isHs, killed: res.killed, crosshairSpread: 8 };
      }
    } else if (wHit) {
      this.spawnSparks(wHit.point, this.stoneMat, 5);
    }

    return { fired: true, hit: false, headshot: false, killed: false, crosshairSpread: 8 };
  }

  private firePelletBB(
    blockingMeshes: THREE.Object3D[],
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): BatangKalyeActionResult {
    if (this.bbMag <= 0) {
      this.startReload();
      return { fired: false, hit: false, headshot: false, killed: false, crosshairSpread: 0 };
    }
    this.bbMag -= 1;
    this.recoilKick = 0.05;
    this.sfx.playReloadClick('out');

    this.raycaster.setFromCamera(this.centerNDC, this.camera);
    const zHits = this.raycaster.intersectObjects(zombies.getHitMeshes(), false);
    const wHits = this.raycaster.intersectObjects(blockingMeshes, false);
    const zHit = zHits.length > 0 ? zHits[0] : null;
    const wHit = wHits.length > 0 ? wHits[0] : null;

    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const fx = new THREE.Mesh(this.sparkGeo, this.bbMat);
    fx.position.copy(this.tmpPos).addScaledVector(this.tmpFwd, 0.7);
    fx.scale.setScalar(0.55);
    this.scene.add(fx);
    this.fxParticles.push({ mesh: fx, vel: this.tmpFwd.clone().multiplyScalar(58), life: 0.14 });

    if (this.bbMag === 0) this.startReload();

    if (zHit && (!wHit || zHit.distance <= wHit.distance)) {
      const id = zHit.object.userData?.zombieId as number | undefined;
      const part = zHit.object.userData?.hitPart as 'head' | 'body' | 'legs' | undefined;
      if (id !== undefined) {
        const isHs = part === 'head';
        // Close-range shred bonus (full 18 dmg inside 12m, gentle falloff beyond)
        const falloff = zHit.distance <= 12 ? 1.0 : Math.max(0.55, 1 - (zHit.distance - 12) * 0.02);
        const dmg = (isHs ? 28 : 18) * this.getDamageMult() * falloff;
        const res = zombies.damageZombie(id, dmg, isHs);
        this.spawnSparks(zHit.point, this.bbMat, 4);
        if (res.killed) onKill(res.cashDrop, isHs);
        return { fired: true, hit: true, headshot: isHs, killed: res.killed, crosshairSpread: 4 };
      }
    } else if (wHit) {
      this.spawnSparks(wHit.point, this.bbMat, 3);
    }

    return { fired: true, hit: false, headshot: false, killed: false, crosshairSpread: 4 };
  }

  public tryDropJolenSpill(): boolean {
    if (this.jolenCharges <= 0) return false;
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    this.tmpFwd.y = 0;
    if (this.tmpFwd.lengthSq() > 1e-4) this.tmpFwd.normalize();

    const dropX = THREE.MathUtils.clamp(this.tmpPos.x + this.tmpFwd.x * 3.0, -47, 47);
    const dropZ = THREE.MathUtils.clamp(this.tmpPos.z + this.tmpFwd.z * 3.0, -47, 47);
    const dropY = this.arena.getGroundHeight(dropX, dropZ);
    const radius = 4.4;

    const group = new THREE.Group();
    group.position.set(dropX, dropY + 0.05, dropZ);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x62d9ff,
      transparent: true,
      opacity: 0.30,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.spillRingGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(radius);
    group.add(ring);

    for (let i = 0; i < 24; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius * 0.88;
      const m = new THREE.Mesh(this.marbleGeo, this.marbleMats[i % this.marbleMats.length]);
      m.position.set(Math.cos(a) * r, 0.09, Math.sin(a) * r);
      group.add(m);
    }

    this.scene.add(group);
    this.jolenCharges -= 1;
    this.sfx.playBuy();

    this.marbleSpills.push({
      group,
      ring,
      ringMat,
      pos: new THREE.Vector3(dropX, dropY, dropZ),
      radius,
      life: 8.5,
      tickTimer: 0.15,
      slippedIds: new Set(),
    });
    return true;
  }

  public update(
    dt: number,
    canAttack: boolean,
    bobPhase: number,
    moveSpeedRatio: number,
    blockingMeshes: THREE.Object3D[],
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): BatangKalyeActionResult {
    this.suppressTimer = Math.max(0, this.suppressTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.recoilKick = Math.max(0, this.recoilKick - dt * 0.55);

    if (this.reloading) {
      this.reloadTimer -= dt;
      if (this.reloadTimer <= 0) {
        this.reloading = false;
        this.bbMag = this.bbMagSize;
        this.sfx.playReloadClick('in');
      }
    }

    if (this.jolenCharges < this.maxJolenCharges) {
      this.jolenRechargeTimer += dt;
      if (this.jolenRechargeTimer >= 10.0) {
        this.jolenRechargeTimer = 0;
        this.jolenCharges += 1;
      }
    }

    let fired = false;
    let hit = false;
    let headshot = false;
    let killed = false;
    let spread = 0;

    if (canAttack && this.visible && !this.reloading && this.suppressTimer <= 0 && this.attackCooldown <= 0 && (this.triggerHeld || this.externalTriggerHeld)) {
      if (this.activeSlot === 'TIRADOR') {
        const res = this.fireTirador(blockingMeshes, zombies, onKill);
        this.attackCooldown = 0.36 / this.getFireRateMult();
        fired = res.fired;
        hit = res.hit;
        headshot = res.headshot;
        killed = res.killed;
        spread = res.crosshairSpread;
      } else {
        const res = this.firePelletBB(blockingMeshes, zombies, onKill);
        this.attackCooldown = 0.085 / this.getFireRateMult();
        fired = res.fired;
        hit = res.hit;
        headshot = res.headshot;
        killed = res.killed;
        spread = res.crosshairSpread;
      }
    }

    // Update Jolen marble spills: zombies slip, tumble/stun & take DoT!
    for (let i = this.marbleSpills.length - 1; i >= 0; i--) {
      const sp = this.marbleSpills[i];
      sp.life -= dt;
      sp.tickTimer -= dt;
      if (sp.life <= 0) {
        this.scene.remove(sp.group);
        sp.ringMat.dispose();
        this.marbleSpills.splice(i, 1);
        continue;
      }
      sp.ringMat.opacity = 0.30 * Math.min(1, sp.life / 1.4);

      if (sp.tickTimer <= 0) {
        sp.tickTimer = 0.45;
        const tickDmg = 7.5 * this.getDamageMult();
        for (const z of zombies.zombies) {
          if (z.dying) continue;
          const dist = Math.hypot(z.pos.x - sp.pos.x, z.pos.z - sp.pos.z);
          if (dist <= sp.radius + z.radius * 0.4 && Math.abs(z.pos.y - sp.pos.y) < 1.5) {
            if (!sp.slippedIds.has(z.id)) {
              sp.slippedIds.add(z.id);
              // Initial comical slip & fall tumble!
              zombies.stunZombie(z.id, 1.85);
              const randAng = Math.random() * Math.PI * 2;
              zombies.applyKnockback(
                z.id,
                new THREE.Vector3(Math.cos(randAng), 0, Math.sin(randAng)),
                7.5,
              );
              this.spawnSparks(new THREE.Vector3(z.pos.x, z.pos.y + 0.5, z.pos.z), this.bbMat, 5);
            } else {
              zombies.stunZombie(z.id, 0.55);
            }
            const res = zombies.damageZombie(z.id, tickDmg, false);
            if (res.hit) hit = true;
            if (res.killed) {
              killed = true;
              onKill(res.cashDrop, false);
            }
          }
        }
      }
    }

    for (let i = this.fxParticles.length - 1; i >= 0; i--) {
      const p = this.fxParticles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.fxParticles.splice(i, 1);
      } else {
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.scale.multiplyScalar(Math.max(0.1, 1 - dt * 4));
      }
    }

    const bobX = Math.cos(bobPhase) * 0.015 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(bobPhase)) * 0.02 * moveSpeedRatio;
    this.viewmodelRoot.position.set(
      this.baseOffset.x + bobX,
      this.baseOffset.y + bobY,
      this.baseOffset.z + this.recoilKick,
    );

    return { fired, hit, headshot, killed, crosshairSpread: spread };
  }

  public dispose(): void {
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.clearEffects();
    this.sparkGeo.dispose();
    this.marbleGeo.dispose();
    this.spillRingGeo.dispose();
    this.stoneMat.dispose();
    this.bbMat.dispose();
    for (const m of this.marbleMats) m.dispose();
  }
}
