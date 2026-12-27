import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Arena } from '../world/Arena.ts';
import type { SoundFX } from '../audio/SoundFX.ts';
import type { ZombieManager } from '../enemies/ZombieManager.ts';

export type TambaySlot = 'SUMPIT' | 'MOLOTOV';

interface FlyingMolotov {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
}

interface FirePool {
  group: THREE.Group;
  ring: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  flames: THREE.Mesh[];
  pos: THREE.Vector3;
  radius: number;
  life: number;
  maxLife: number;
  tickTimer: number;
}

interface DartFx {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

export interface TambayActionResult {
  fired: boolean;
  hit: boolean;
  headshot: boolean;
  killed: boolean;
  crosshairSpread: number;
}

/**
 * First-person weapon & ability system for THE TAMBAY (Street Brawler / Tank):
 *  - [1] Sumpit PVC Blowgun (Primary): rapid-fire rolled paper darts with 2.8x HEADSHOT crit!
 *  - [2] / [E] Red Horse Molotov (Throwable): explodes into a blazing pool of fire burning zombies!
 *  - [3] Heavy Yero Barricade (Deployable via DefenseManager): starts with 3 heavy 420 HP barriers!
 *  - Tank Perk: 150 Max HP!
 */
export class TambayArsenal {
  public readonly viewmodelRoot = new THREE.Group();
  public activeSlot: TambaySlot = 'SUMPIT';

  public molotovCharges = 3;
  public readonly maxMolotovCharges = 4;
  private molotovRechargeTimer = 0;

  public damageLevel = 1;
  public fireRateLevel = 1;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;
  private readonly arena: Arena;
  private readonly sfx: SoundFX;

  private readonly sumpitView = new THREE.Group();
  private readonly molotovView = new THREE.Group();

  private molotovTpl: THREE.Group | null = null;
  private readonly gltfLoader = new GLTFLoader();

  private readonly flyingMolotovs: FlyingMolotov[] = [];
  private readonly firePools: FirePool[] = [];
  private readonly fxParticles: DartFx[] = [];

  private readonly raycaster = new THREE.Raycaster();
  private readonly centerNDC = new THREE.Vector2(0, 0);
  private readonly sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private readonly dartMat = new THREE.MeshBasicMaterial({ color: 0xf6eedb });
  private readonly critMat = new THREE.MeshBasicMaterial({ color: 0xffd54a });
  private readonly emberMat = new THREE.MeshBasicMaterial({ color: 0xff6b1a });
  private readonly flameConeGeo = new THREE.ConeGeometry(0.26, 0.92, 6);
  private readonly flameMat = new THREE.MeshBasicMaterial({
    color: 0xff7b1c,
    transparent: true,
    opacity: 0.85,
  });
  private readonly fireRingGeo = new THREE.CircleGeometry(1, 24);

  private attackCooldown = 0;
  private recoilKick = 0;
  private throwAnimTimer = 0;
  private suppressTimer = 0;
  private triggerHeld = false;
  private triggerJustPressed = false;
  private externalTriggerHeld = false;
  private externalTriggerJustPressed = false;
  private visible = false;

  private readonly baseOffset = new THREE.Vector3(0.26, -0.24, -0.46);
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();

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

    this.viewmodelRoot.add(this.sumpitView, this.molotovView);
    this.buildFallbackViewmodels();
    this.loadModels();
    this.setActiveSlot('SUMPIT');

    this.handleMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && !(e.target as Element | null)?.closest('button, .mobile-controls, .overlay-backdrop')) {
        this.triggerHeld = true;
        this.triggerJustPressed = true;
      }
    };
    this.handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0) this.triggerHeld = false;
    };
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('mouseup', this.handleMouseUp);
  }

  private buildFallbackViewmodels(): void {
    const pipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.025, 0.9, 10),
      new THREE.MeshStandardMaterial({ color: 0xe6ddd0, roughness: 0.5 }),
    );
    pipe.rotation.x = Math.PI / 2;
    this.sumpitView.add(pipe);

    const bottle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.06, 0.24, 10),
      new THREE.MeshStandardMaterial({ color: 0x8f4818, roughness: 0.2 }),
    );
    this.molotovView.add(bottle);
  }

  private loadModels(): void {
    const loadOne = (file: string, cb: (tpl: THREE.Group) => void) => {
      this.gltfLoader.load(
        `${import.meta.env.BASE_URL}models/${file}`,
        (gltf) => cb(gltf.scene),
        undefined,
        (err) => console.warn(`Tambay model load failed (${file}):`, err),
      );
    };

    loadOne('sumpit.glb', (tpl) => {
      this.sumpitView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(0.95);
      vm.position.set(0.02, -0.02, -0.08);
      this.sumpitView.add(vm);
    });

    loadOne('molotov.glb', (tpl) => {
      this.molotovTpl = tpl;
      this.molotovView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(0.56);
      vm.position.set(0.04, -0.07, -0.16);
      vm.rotation.set(0.18, 0.0, -0.15);
      this.molotovView.add(vm);
    });
  }

  public setVisible(v: boolean): void {
    this.visible = v;
    this.viewmodelRoot.visible = v;
    if (!v) {
      this.triggerHeld = false;
      this.triggerJustPressed = false;
      this.externalTriggerHeld = false;
      this.externalTriggerJustPressed = false;
    }
  }

  public setExternalTrigger(held: boolean): void {
    if (held && !this.externalTriggerHeld) {
      this.externalTriggerJustPressed = true;
    }
    this.externalTriggerHeld = held;
  }

  public suppressFire(duration: number): void {
    this.suppressTimer = Math.max(this.suppressTimer, duration);
  }

  public setActiveSlot(slot: TambaySlot): void {
    this.activeSlot = slot;
    this.sumpitView.visible = slot === 'SUMPIT';
    this.molotovView.visible = slot === 'MOLOTOV';
  }

  public getRechargeProgress(): number {
    if (this.molotovCharges >= this.maxMolotovCharges) return 1;
    return Math.min(1, this.molotovRechargeTimer / 11.0);
  }

  public refillOnWaveClear(): void {
    this.molotovCharges = Math.min(this.maxMolotovCharges, this.molotovCharges + 2);
  }

  public reset(): void {
    this.clearEffects();
    this.molotovCharges = 3;
    this.molotovRechargeTimer = 0;
    this.attackCooldown = 0;
    this.recoilKick = 0;
    this.throwAnimTimer = 0;
    this.suppressTimer = 0;
    this.damageLevel = 1;
    this.fireRateLevel = 1;
    this.setActiveSlot('SUMPIT');
  }

  public clearEffects(): void {
    for (const m of this.flyingMolotovs) this.scene.remove(m.mesh);
    this.flyingMolotovs.length = 0;
    for (const p of this.firePools) {
      this.scene.remove(p.group);
      p.ringMat.dispose();
    }
    this.firePools.length = 0;
    for (const fx of this.fxParticles) this.scene.remove(fx.mesh);
    this.fxParticles.length = 0;
  }

  private getDamageMult(): number {
    return 1 + (this.damageLevel - 1) * 0.35;
  }

  private getFireRateMult(): number {
    return 1 + (this.fireRateLevel - 1) * 0.12;
  }

  private spawnSparks(pos: THREE.Vector3, mat: THREE.MeshBasicMaterial, count = 7): void {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.sparkGeo, mat);
      m.position.copy(pos);
      m.scale.setScalar(0.55 + Math.random() * 0.65);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 5.0;
      this.scene.add(m);
      this.fxParticles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.8 + Math.random() * 3.5, Math.sin(a) * spd),
        life: 0.25 + Math.random() * 0.22,
      });
    }
  }

  private fireSumpitDart(
    blockingMeshes: THREE.Object3D[],
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): TambayActionResult {
    this.raycaster.setFromCamera(this.centerNDC, this.camera);
    const zombieHits = this.raycaster.intersectObjects(zombies.getHitMeshes(), false);
    const worldHits = this.raycaster.intersectObjects(blockingMeshes, false);

    const zHit = zombieHits.length > 0 ? zombieHits[0] : null;
    const wHit = worldHits.length > 0 ? worldHits[0] : null;

    this.recoilKick = 0.09;
    this.sfx.playReloadClick('out'); // crisp blowgun puff-pop!

    // Spawn brief white dart streak particle in front of barrel
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const dartPos = this.tmpPos.clone().addScaledVector(this.tmpFwd, 0.9);
    const dartFx = new THREE.Mesh(this.sparkGeo, this.dartMat);
    dartFx.position.copy(dartPos);
    dartFx.scale.set(0.5, 0.5, 2.2);
    dartFx.lookAt(dartPos.clone().add(this.tmpFwd));
    this.scene.add(dartFx);
    this.fxParticles.push({
      mesh: dartFx,
      vel: this.tmpFwd.clone().multiplyScalar(55),
      life: 0.16,
    });

    if (zHit && (!wHit || zHit.distance <= wHit.distance)) {
      const id = zHit.object.userData?.zombieId as number | undefined;
      const part = zHit.object.userData?.hitPart as 'head' | 'body' | 'legs' | undefined;
      if (id !== undefined) {
        const isHeadshot = part === 'head';
        const baseDmg = 30 * this.getDamageMult();
        // MASSIVE 2.8x HEADSHOT CRITICAL DAMAGE!
        const finalDmg = isHeadshot ? baseDmg * 2.8 : part === 'legs' ? baseDmg * 0.85 : baseDmg;
        const res = zombies.damageZombie(id, finalDmg, isHeadshot);
        this.spawnSparks(zHit.point, isHeadshot ? this.critMat : this.dartMat, isHeadshot ? 11 : 5);
        if (res.killed) onKill(res.cashDrop, isHeadshot);
        return { fired: true, hit: true, headshot: isHeadshot, killed: res.killed, crosshairSpread: 5 };
      }
    } else if (wHit) {
      this.spawnSparks(wHit.point, this.dartMat, 4);
    }

    return { fired: true, hit: false, headshot: false, killed: false, crosshairSpread: 5 };
  }

  public tryThrowMolotov(): boolean {
    if (this.molotovCharges <= 0) return false;
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const start = this.tmpPos.clone().addScaledVector(this.tmpFwd, 0.85);
    start.y -= 0.08;

    const mesh = this.molotovTpl
      ? this.molotovTpl.clone(true)
      : new THREE.Mesh(
          new THREE.CylinderGeometry(0.08, 0.10, 0.34, 8),
          new THREE.MeshStandardMaterial({ color: 0x994816, roughness: 0.25 }),
        );
    mesh.scale.setScalar(1.25);
    mesh.position.copy(start);
    this.scene.add(mesh);

    const vel = this.tmpFwd.clone().normalize().multiplyScalar(19.5);
    vel.y += 4.2; // crisp lobbing arc into choke points!
    this.flyingMolotovs.push({ mesh, pos: start, vel, life: 3.4 });
    this.molotovCharges -= 1;
    this.throwAnimTimer = 0.28;
    this.sfx.playGunshot(true);
    return true;
  }

  private spawnFirePool(impactPos: THREE.Vector3): void {
    const px = THREE.MathUtils.clamp(impactPos.x, -47, 47);
    const pz = THREE.MathUtils.clamp(impactPos.z, -47, 47);
    const py = this.arena.getGroundHeight(px, pz);
    const radius = 4.6;

    const group = new THREE.Group();
    group.position.set(px, py + 0.06, pz);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff5a12,
      transparent: true,
      opacity: 0.56,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(this.fireRingGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(radius);
    group.add(ring);

    const flames: THREE.Mesh[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const dist = i % 3 === 0 ? radius * 0.28 : radius * 0.65;
      const fl = new THREE.Mesh(this.flameConeGeo, this.flameMat);
      fl.position.set(Math.cos(a) * dist, 0.42, Math.sin(a) * dist);
      fl.scale.setScalar(0.85 + (i % 3) * 0.35);
      group.add(fl);
      flames.push(fl);
    }

    this.scene.add(group);
    this.spawnSparks(new THREE.Vector3(px, py + 0.6, pz), this.emberMat, 18);
    this.sfx.playZombieDeath();

    this.firePools.push({
      group,
      ring,
      ringMat,
      flames,
      pos: new THREE.Vector3(px, py, pz),
      radius,
      life: 6.5,
      maxLife: 6.5,
      tickTimer: 0.15,
    });
  }

  public update(
    dt: number,
    canAttack: boolean,
    bobPhase: number,
    moveSpeedRatio: number,
    blockingMeshes: THREE.Object3D[],
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): TambayActionResult {
    this.suppressTimer = Math.max(0, this.suppressTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.recoilKick = Math.max(0, this.recoilKick - dt * 0.45);
    this.throwAnimTimer = Math.max(0, this.throwAnimTimer - dt);

    if (this.molotovCharges < this.maxMolotovCharges) {
      this.molotovRechargeTimer += dt;
      if (this.molotovRechargeTimer >= 11.0) {
        this.molotovRechargeTimer = 0;
        this.molotovCharges += 1;
      }
    }

    let fired = false;
    let hit = false;
    let headshot = false;
    let killed = false;
    let spread = 0;

    const held = this.triggerHeld || this.externalTriggerHeld;
    const pressed = this.triggerJustPressed || this.externalTriggerJustPressed;
    if (canAttack && this.visible && this.suppressTimer <= 0 && this.attackCooldown <= 0) {
      if (this.activeSlot === 'SUMPIT' && held) {
        const res = this.fireSumpitDart(blockingMeshes, zombies, onKill);
        this.attackCooldown = 0.145 / this.getFireRateMult();
        fired = res.fired;
        hit = res.hit;
        headshot = res.headshot;
        killed = res.killed;
        spread = res.crosshairSpread;
      } else if (this.activeSlot === 'MOLOTOV' && pressed) {
        if (this.tryThrowMolotov()) {
          this.attackCooldown = 0.45;
          fired = true;
          spread = 10;
        }
      }
    }
    this.triggerJustPressed = false;
    this.externalTriggerJustPressed = false;

    // Update flying Red Horse Molotovs
    for (let i = this.flyingMolotovs.length - 1; i >= 0; i--) {
      const m = this.flyingMolotovs[i];
      m.life -= dt;
      m.vel.y -= 13.5 * dt;
      m.pos.addScaledVector(m.vel, dt);
      m.mesh.position.copy(m.pos);
      m.mesh.rotation.x += dt * 11;
      m.mesh.rotation.z += dt * 6;

      let impacted = m.life <= 0;
      const gY = this.arena.getGroundHeight(m.pos.x, m.pos.z);
      if (m.pos.y <= gY + 0.16 || Math.abs(m.pos.x) > 48 || Math.abs(m.pos.z) > 48) {
        impacted = true;
      } else {
        for (const z of zombies.zombies) {
          if (z.dying) continue;
          if (Math.hypot(m.pos.x - z.pos.x, m.pos.z - z.pos.z) < z.radius + 0.45 && m.pos.y < z.pos.y + z.stats.height) {
            impacted = true;
            break;
          }
        }
      }
      if (impacted) {
        this.spawnFirePool(m.pos);
        this.scene.remove(m.mesh);
        this.flyingMolotovs.splice(i, 1);
      }
    }

    // Update blazing Molotov fire pools (burn damage tick every 0.35s!)
    for (let i = this.firePools.length - 1; i >= 0; i--) {
      const fp = this.firePools[i];
      fp.life -= dt;
      fp.tickTimer -= dt;
      if (fp.life <= 0) {
        this.scene.remove(fp.group);
        fp.ringMat.dispose();
        this.firePools.splice(i, 1);
        continue;
      }

      const fade = Math.min(1, fp.life / 1.2);
      fp.ringMat.opacity = 0.54 * fade;
      for (let f = 0; f < fp.flames.length; f++) {
        const fl = fp.flames[f];
        fl.scale.y = (0.7 + Math.sin(fp.life * 16 + f * 1.4) * 0.38) * fade;
        fl.rotation.y += dt * 3;
      }
      if (Math.random() < 0.25) {
        const ang = Math.random() * Math.PI * 2;
        const r = Math.random() * fp.radius * 0.8;
        this.spawnSparks(
          new THREE.Vector3(fp.pos.x + Math.cos(ang) * r, fp.pos.y + 0.5, fp.pos.z + Math.sin(ang) * r),
          this.emberMat,
          1,
        );
      }

      if (fp.tickTimer <= 0) {
        fp.tickTimer = 0.35;
        const tickDmg = 9.5 * this.getDamageMult(); // ~27 DPS burning choke points!
        for (const z of zombies.zombies) {
          if (z.dying) continue;
          const dist = Math.hypot(z.pos.x - fp.pos.x, z.pos.z - fp.pos.z);
          if (dist <= fp.radius + z.radius * 0.5 && Math.abs(z.pos.y - fp.pos.y) < 1.8) {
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

    // Sparks & dart trails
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

    // Viewmodel bob & recoil
    const bobX = Math.cos(bobPhase) * 0.014 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(bobPhase)) * 0.018 * moveSpeedRatio;
    this.viewmodelRoot.position.set(
      this.baseOffset.x + bobX,
      this.baseOffset.y + bobY,
      this.baseOffset.z + this.recoilKick,
    );
    if (this.activeSlot === 'MOLOTOV') {
      this.molotovView.visible = this.molotovCharges > 0;
      const whip = this.throwAnimTimer > 0 ? Math.sin((this.throwAnimTimer / 0.28) * Math.PI) : 0;
      this.molotovView.rotation.x = 0.18 - whip * 0.9;
    }

    return { fired, hit, headshot, killed, crosshairSpread: spread };
  }

  public dispose(): void {
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.clearEffects();
    this.sparkGeo.dispose();
    this.dartMat.dispose();
    this.critMat.dispose();
    this.emberMat.dispose();
    this.flameConeGeo.dispose();
    this.flameMat.dispose();
    this.fireRingGeo.dispose();
  }
}
