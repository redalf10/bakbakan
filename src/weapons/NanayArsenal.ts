import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ZombieVariant } from '../types.ts';
import type { Arena } from '../world/Arena.ts';
import type { SoundFX } from '../audio/SoundFX.ts';
import type { ZombieManager } from '../enemies/ZombieManager.ts';

export type NanaySlot = 'TSINELAS' | 'WALIS' | 'HANGER';

interface FlyingTsinelas {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  returning: boolean;
  bouncesLeft: number;
  hitIds: Set<number>;
  targetId: number | null;
  life: number;
  trailTimer: number;
}

interface HangerTrap {
  mesh: THREE.Object3D;
  ring: THREE.Mesh;
  pos: THREE.Vector3;
  life: number;
  armedTimer: number;
}

interface SnapFx {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

interface SweepArc {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  life: number;
  maxLife: number;
}

export interface NanayActionResult {
  fired: boolean;
  hit: boolean;
  headshot: boolean;
  killed: boolean;
  crosshairSpread: number;
}

const HANGER_COLORS = [0xe03232, 0x2c78d4, 0xf2c22e, 0x32ab58];

/**
 * First-person weapon & ability system for THE NANAY (Ranged / Crowd Control):
 *  - [1] Homing Tsinelas (Primary): fast-firing boomerang flip-flop that bounces between zombies & returns!
 *  - [2] Walis Tingting Sweep (Melee/Knockback): wide-arc sweep pushing back hordes, 1.75x dmg vs fast zombies!
 *  - [3] Plastic Hanger Trap (Deployable): snaps onto zombies stepping on it, stunning them for 3 seconds!
 */
export class NanayArsenal {
  public readonly viewmodelRoot = new THREE.Group();
  public activeSlot: NanaySlot = 'TSINELAS';

  // Trap charges (max 5, regenerates 1 every 6.5s)
  public hangerCharges = 4;
  public readonly maxHangerCharges = 5;
  private hangerRechargeTimer = 0;

  // Shared upgrades synced from shop
  public damageLevel = 1;
  public fireRateLevel = 1;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;
  private readonly arena: Arena;
  private readonly sfx: SoundFX;

  private readonly tsinelasView = new THREE.Group();
  private readonly walisView = new THREE.Group();
  private readonly hangerView = new THREE.Group();

  private tsinelasTpl: THREE.Group | null = null;
  private hangerTpl: THREE.Group | null = null;
  private readonly gltfLoader = new GLTFLoader();

  private readonly flyingTsinelas: FlyingTsinelas[] = [];
  private readonly traps: HangerTrap[] = [];
  private readonly fxParticles: SnapFx[] = [];
  private readonly sweepArcs: SweepArc[] = [];

  private readonly sparkGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
  private readonly goldMat = new THREE.MeshBasicMaterial({ color: 0xffd54a });
  private readonly trapRingGeo = new THREE.RingGeometry(0.55, 0.72, 24);
  private readonly trapRingMat = new THREE.MeshBasicMaterial({
    color: 0xffd54a,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private readonly sweepArcGeo = new THREE.RingGeometry(1.1, 2.8, 22, 1, -Math.PI * 0.42, Math.PI * 0.84);

  private attackCooldown = 0;
  private throwAnimTimer = 0;
  private sweepAnimTimer = 0;
  private suppressTimer = 0;
  private triggerHeld = false;
  private triggerJustPressed = false;
  private externalTriggerHeld = false;
  private externalTriggerJustPressed = false;
  private visible = false;

  private readonly baseOffset = new THREE.Vector3(0.30, -0.26, -0.48);
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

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

    this.viewmodelRoot.add(this.tsinelasView, this.walisView, this.hangerView);
    this.buildFallbackViewmodels();
    this.loadModels();
    this.setActiveSlot('TSINELAS');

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
    const tsMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.03, 0.28),
      new THREE.MeshStandardMaterial({ color: 0xdd3636, roughness: 0.6 }),
    );
    this.tsinelasView.add(tsMesh);

    const walisMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.03, 0.14, 0.85, 8),
      new THREE.MeshStandardMaterial({ color: 0xb98a52, roughness: 0.9 }),
    );
    walisMesh.rotation.x = 0.6;
    this.walisView.add(walisMesh);

    const hMesh = new THREE.Mesh(
      new THREE.TorusGeometry(0.12, 0.015, 6, 3),
      new THREE.MeshStandardMaterial({ color: 0xe03232, roughness: 0.4 }),
    );
    this.hangerView.add(hMesh);
  }

  private loadModels(): void {
    const loadOne = (file: string, cb: (tpl: THREE.Group) => void) => {
      this.gltfLoader.load(
        `${import.meta.env.BASE_URL}models/${file}`,
        (gltf) => {
          cb(gltf.scene);
        },
        undefined,
        (err) => console.warn(`Nanay model load failed (${file}):`, err),
      );
    };

    loadOne('tsinelas.glb', (tpl) => {
      this.tsinelasTpl = tpl;
      this.tsinelasView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(1.35);
      vm.rotation.set(0.35, 0.4, -0.2);
      this.tsinelasView.add(vm);
    });

    loadOne('walis_tingting.glb', (tpl) => {
      this.walisView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(0.95);
      vm.rotation.set(0.75, 0.25, -0.35);
      vm.position.set(0.04, 0.06, -0.10);
      this.walisView.add(vm);
    });

    loadOne('plastic_hanger.glb', (tpl) => {
      this.hangerTpl = tpl;
      this.hangerView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(1.2);
      vm.rotation.set(-0.5, 0.35, 0.15);
      this.hangerView.add(vm);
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

  public setActiveSlot(slot: NanaySlot): void {
    this.activeSlot = slot;
    this.tsinelasView.visible = slot === 'TSINELAS';
    this.walisView.visible = slot === 'WALIS';
    this.hangerView.visible = slot === 'HANGER';
  }

  public getWeaponName(): string {
    if (this.activeSlot === 'WALIS') return 'WALIS TINGTING';
    if (this.activeSlot === 'HANGER') return 'HANGER TRAP';
    return 'HOMING TSINELAS';
  }

  public getRechargeProgress(): number {
    if (this.hangerCharges >= this.maxHangerCharges) return 1;
    return Math.min(1, this.hangerRechargeTimer / 6.5);
  }

  public refillOnWaveClear(): void {
    this.hangerCharges = Math.min(this.maxHangerCharges, this.hangerCharges + 2);
  }

  public reset(): void {
    this.clearProjectilesAndTraps();
    this.hangerCharges = 4;
    this.hangerRechargeTimer = 0;
    this.attackCooldown = 0;
    this.throwAnimTimer = 0;
    this.sweepAnimTimer = 0;
    this.suppressTimer = 0;
    this.damageLevel = 1;
    this.fireRateLevel = 1;
    this.setActiveSlot('TSINELAS');
  }

  public clearProjectilesAndTraps(): void {
    for (const f of this.flyingTsinelas) this.scene.remove(f.mesh);
    this.flyingTsinelas.length = 0;
    for (const t of this.traps) {
      this.scene.remove(t.mesh);
      this.scene.remove(t.ring);
    }
    this.traps.length = 0;
    for (const p of this.fxParticles) this.scene.remove(p.mesh);
    this.fxParticles.length = 0;
    for (const a of this.sweepArcs) {
      this.scene.remove(a.mesh);
      a.mat.dispose();
    }
    this.sweepArcs.length = 0;
  }

  private getDamageMult(): number {
    return 1 + (this.damageLevel - 1) * 0.35;
  }

  private getFireRateMult(): number {
    return 1 + (this.fireRateLevel - 1) * 0.12;
  }

  private spawnGoldSparks(pos: THREE.Vector3, count = 8): void {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.sparkGeo, this.goldMat);
      m.position.copy(pos);
      m.scale.setScalar(0.55 + Math.random() * 0.65);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 4.5;
      this.scene.add(m);
      this.fxParticles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.5 + Math.random() * 3.0, Math.sin(a) * spd),
        life: 0.28 + Math.random() * 0.18,
      });
    }
  }

  private spawnTsinelas(): void {
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const start = this.tmpPos.clone().addScaledVector(this.tmpFwd, 0.85);
    start.y -= 0.12;

    const mesh = this.tsinelasTpl
      ? this.tsinelasTpl.clone(true)
      : new THREE.Mesh(
          new THREE.BoxGeometry(0.18, 0.04, 0.34),
          new THREE.MeshStandardMaterial({ color: 0xe03232, roughness: 0.5 }),
        );
    mesh.scale.setScalar(1.35);
    mesh.position.copy(start);
    this.scene.add(mesh);

    this.flyingTsinelas.push({
      mesh,
      pos: start,
      vel: this.tmpFwd.clone().normalize().multiplyScalar(27.0),
      returning: false,
      bouncesLeft: 3,
      hitIds: new Set<number>(),
      targetId: null,
      life: 2.6,
      trailTimer: 0,
    });
    this.throwAnimTimer = 0.22;
    this.sfx.playGunshot(true);
  }

  private performWalisSweep(
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): NanayActionResult {
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    this.tmpFwd.y = 0;
    if (this.tmpFwd.lengthSq() > 0.0001) this.tmpFwd.normalize();

    this.sweepAnimTimer = 0.34;
    this.sfx.playBuy(); // snappy whoosh stand-in

    // Crisp visible golden sweeping wind arc right in front of Nanay!
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffd54a,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const arc = new THREE.Mesh(this.sweepArcGeo, mat);
    arc.position.set(this.tmpPos.x, this.tmpPos.y - 0.55, this.tmpPos.z);
    arc.rotation.x = -Math.PI / 2;
    arc.rotation.z = -Math.atan2(this.tmpFwd.x, this.tmpFwd.z) + Math.PI / 2;
    this.scene.add(arc);
    this.sweepArcs.push({ mesh: arc, mat, life: 0.28, maxLife: 0.28 });

    let anyHit = false;
    let anyKilled = false;
    const sweepRange = 4.9;
    const dmgBase = 52 * this.getDamageMult();

    for (const z of zombies.zombies) {
      if (z.dying) continue;
      const dx = z.pos.x - this.tmpPos.x;
      const dz = z.pos.z - this.tmpPos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > sweepRange + z.radius || Math.abs(z.pos.y - (this.tmpPos.y - 1.5)) > 2.4) continue;

      const dot = dist > 0.01 ? (dx * this.tmpFwd.x + dz * this.tmpFwd.z) / dist : 1;
      if (dot < 0.15) continue; // ~160° generous wide-arc sweep!

      // Bonus 1.75x damage to FAST zombies (Taho Sprinter & Tikbalang Charger)!
      const isFast =
        z.variant === ZombieVariant.RUNNER || z.variant === ZombieVariant.TIKBALANG_BOSS;
      const dmg = isFast ? dmgBase * 1.75 : dmgBase;

      const pushDir = this.tmpDir.set(dx, 0, dz);
      if (pushDir.lengthSq() > 0.0001) pushDir.normalize();
      else pushDir.copy(this.tmpFwd);

      zombies.applyKnockback(z.id, pushDir, isFast ? 15.0 : 12.0);
      const res = zombies.damageZombie(z.id, dmg, false);
      if (res.hit) {
        anyHit = true;
        this.spawnGoldSparks(z.pos.clone().add(new THREE.Vector3(0, 1.1, 0)), 6);
        if (res.killed) {
          anyKilled = true;
          onKill(res.cashDrop, false);
        }
      }
    }

    return {
      fired: true,
      hit: anyHit,
      headshot: false,
      killed: anyKilled,
      crosshairSpread: 11,
    };
  }

  public tryDeployHangerTrap(): boolean {
    if (this.hangerCharges <= 0) return false;
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);

    const dropDist = 3.2;
    const tx = THREE.MathUtils.clamp(this.tmpPos.x + this.tmpFwd.x * dropDist, -47, 47);
    const tz = THREE.MathUtils.clamp(this.tmpPos.z + this.tmpFwd.z * dropDist, -47, 47);
    const ty = this.arena.getGroundHeight(tx, tz);

    const colorHex = HANGER_COLORS[this.traps.length % HANGER_COLORS.length];
    let mesh: THREE.Object3D;
    if (this.hangerTpl) {
      mesh = this.hangerTpl.clone(true);
      mesh.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const mat = (o.material as THREE.MeshStandardMaterial).clone();
          mat.color.setHex(colorHex);
          o.material = mat;
        }
      });
    } else {
      mesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.28, 0.04, 6, 3),
        new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.4 }),
      );
      mesh.rotation.x = Math.PI / 2;
    }
    mesh.scale.setScalar(1.65);
    mesh.position.set(tx, ty + 0.14, tz);
    this.scene.add(mesh);

    const ring = new THREE.Mesh(this.trapRingGeo, this.trapRingMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(tx, ty + 0.05, tz);
    this.scene.add(ring);

    this.traps.push({ mesh, ring, pos: new THREE.Vector3(tx, ty, tz), life: 32, armedTimer: 0.25 });
    this.hangerCharges -= 1;
    this.sfx.playBuy();
    this.spawnGoldSparks(new THREE.Vector3(tx, ty + 0.2, tz), 6);
    return true;
  }

  public update(
    dt: number,
    canAttack: boolean,
    bobPhase: number,
    moveSpeedRatio: number,
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): NanayActionResult {
    this.suppressTimer = Math.max(0, this.suppressTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.throwAnimTimer = Math.max(0, this.throwAnimTimer - dt);
    this.sweepAnimTimer = Math.max(0, this.sweepAnimTimer - dt);

    // Passive hanger trap recharge
    if (this.hangerCharges < this.maxHangerCharges) {
      this.hangerRechargeTimer += dt;
      if (this.hangerRechargeTimer >= 6.5) {
        this.hangerRechargeTimer = 0;
        this.hangerCharges += 1;
      }
    }

    let fired = false;
    let hit = false;
    let killed = false;
    let spread = 0;

    // 1. Handle Player Attack Input
    const held = this.triggerHeld || this.externalTriggerHeld;
    const pressed = this.triggerJustPressed || this.externalTriggerJustPressed;
    if (canAttack && this.visible && this.suppressTimer <= 0 && this.attackCooldown <= 0) {
      if (this.activeSlot === 'TSINELAS' && held && this.flyingTsinelas.length < 3) {
        this.spawnTsinelas();
        this.attackCooldown = 0.29 / this.getFireRateMult();
        fired = true;
        spread = 8;
      } else if (this.activeSlot === 'WALIS' && pressed) {
        const res = this.performWalisSweep(zombies, onKill);
        this.attackCooldown = 0.62 / this.getFireRateMult();
        fired = res.fired;
        hit = res.hit;
        killed = res.killed;
        spread = res.crosshairSpread;
      } else if (this.activeSlot === 'HANGER' && pressed) {
        if (this.tryDeployHangerTrap()) {
          this.attackCooldown = 0.35;
          fired = true;
          spread = 6;
        }
      }
    }
    this.triggerJustPressed = false;
    this.externalTriggerJustPressed = false;

    // 2. Update Homing Boomerang Tsinelas projectiles!
    this.camera.getWorldPosition(this.tmpPos);
    const handPos = this.tmpPos.clone().add(new THREE.Vector3(0, -0.22, 0));

    for (let i = this.flyingTsinelas.length - 1; i >= 0; i--) {
      const f = this.flyingTsinelas[i];
      f.life -= dt;
      f.trailTimer -= dt;
      f.mesh.rotation.y += dt * 26.0;

      if (f.trailTimer <= 0) {
        f.trailTimer = 0.035;
        const p = new THREE.Mesh(this.sparkGeo, this.goldMat);
        p.position.copy(f.pos);
        p.scale.setScalar(0.55);
        this.scene.add(p);
        this.fxParticles.push({ mesh: p, vel: new THREE.Vector3(0, 0.2, 0), life: 0.16 });
      }

      if (f.returning) {
        // Zip straight back to Nanay's hand!
        this.tmpDir.subVectors(handPos, f.pos);
        const d = this.tmpDir.length();
        if (d < 1.15 || f.life <= 0) {
          this.scene.remove(f.mesh);
          this.flyingTsinelas.splice(i, 1);
          continue;
        }
        this.tmpDir.divideScalar(d);
        f.pos.addScaledVector(this.tmpDir, 34.0 * dt);
        f.mesh.position.copy(f.pos);
        continue;
      }

      // Steer gently toward active living zombie target!
      let target = f.targetId !== null ? zombies.zombies.find((z) => z.id === f.targetId && !z.dying) ?? null : null;
      if (!target) {
        // Find nearest unhit zombie within 16m
        let bestD = 16 * 16;
        for (const z of zombies.zombies) {
          if (z.dying || f.hitIds.has(z.id)) continue;
          const dx = z.pos.x - f.pos.x;
          const dz = z.pos.z - f.pos.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestD) {
            bestD = dSq;
            target = z;
          }
        }
        f.targetId = target ? target.id : null;
      }

      if (target) {
        const aimY = target.pos.y + Math.min(1.3, target.stats.height * 0.55);
        this.tmpDir.set(target.pos.x - f.pos.x, aimY - f.pos.y, target.pos.z - f.pos.z).normalize();
        const speed = f.vel.length();
        f.vel.lerp(this.tmpDir.multiplyScalar(speed), Math.min(1, dt * 11.5));
      }

      f.pos.addScaledVector(f.vel, dt);
      f.mesh.position.copy(f.pos);

      // Check zombie bounce hit!
      for (const z of zombies.zombies) {
        if (z.dying || f.hitIds.has(z.id)) continue;
        const horiz = Math.hypot(f.pos.x - z.pos.x, f.pos.z - z.pos.z);
        if (horiz < z.radius + 0.65 && f.pos.y >= z.pos.y - 0.2 && f.pos.y <= z.pos.y + z.stats.height + 0.35) {
          f.hitIds.add(z.id);
          f.bouncesLeft -= 1;
          f.targetId = null;
          hit = true;
          const dmg = 38 * this.getDamageMult();
          const res = zombies.damageZombie(z.id, dmg, false);
          this.spawnGoldSparks(f.pos, 9);
          if (res.killed) {
            killed = true;
            onKill(res.cashDrop, false);
          }

          if (f.bouncesLeft <= 0) {
            f.returning = true;
          } else {
            // Bounce straight toward next unhit nearby zombie within 10m!
            let next: typeof z | null = null;
            let bestSq = 10 * 10;
            for (const cand of zombies.zombies) {
              if (cand.dying || f.hitIds.has(cand.id)) continue;
              const dSq = (cand.pos.x - f.pos.x) ** 2 + (cand.pos.z - f.pos.z) ** 2;
              if (dSq < bestSq) {
                bestSq = dSq;
                next = cand;
              }
            }
            if (next) {
              f.targetId = next.id;
              f.vel.set(
                next.pos.x - f.pos.x,
                (next.pos.y + 1.1) - f.pos.y,
                next.pos.z - f.pos.z,
              ).normalize().multiplyScalar(27.0);
            } else {
              f.returning = true;
            }
          }
          break;
        }
      }

      // Return on range limit or arena wall bounce
      if (!f.returning && (f.life <= 1.2 || Math.abs(f.pos.x) > 48 || Math.abs(f.pos.z) > 48 || f.pos.y < 0.05)) {
        f.returning = true;
      }
    }

    // 3. Update Plastic Hanger Traps (snaps & STUNS zombies for 3.0 seconds!)
    for (let i = this.traps.length - 1; i >= 0; i--) {
      const t = this.traps[i];
      t.life -= dt;
      t.armedTimer = Math.max(0, t.armedTimer - dt);
      t.mesh.rotation.y += dt * 1.4;
      const pulse = 0.92 + Math.sin(t.life * 6) * 0.08;
      t.ring.scale.setScalar(pulse);

      let triggered = false;
      if (t.armedTimer <= 0) {
        for (const z of zombies.zombies) {
          if (z.dying) continue;
          const dist = Math.hypot(z.pos.x - t.pos.x, z.pos.z - t.pos.z);
          if (dist <= z.radius + 1.15 && Math.abs(z.pos.y - t.pos.y) < 1.8) {
            triggered = true;
            // Snap! Stun zombie in place for 3 full seconds!
            zombies.stunZombie(z.id, 3.0);
            this.sfx.playReloadClick('bolt');
            const res = zombies.damageZombie(z.id, 18 * this.getDamageMult(), false);
            this.spawnGoldSparks(z.pos.clone().add(new THREE.Vector3(0, 1.1, 0)), 12);
            if (res.killed) onKill(res.cashDrop, false);
            break;
          }
        }
      }
      if (triggered || t.life <= 0) {
        this.scene.remove(t.mesh);
        this.scene.remove(t.ring);
        this.traps.splice(i, 1);
      }
    }

    // 4. Update sparks & Walis sweep arcs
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

    for (let i = this.sweepArcs.length - 1; i >= 0; i--) {
      const a = this.sweepArcs[i];
      a.life -= dt;
      if (a.life <= 0) {
        this.scene.remove(a.mesh);
        a.mat.dispose();
        this.sweepArcs.splice(i, 1);
      } else {
        const t = 1 - a.life / a.maxLife;
        a.mesh.scale.setScalar(1.0 + t * 0.9);
        a.mat.opacity = (1 - t) * 0.72;
      }
    }

    // 5. Animate first-person viewmodel bob & attack swings
    const bobX = Math.cos(bobPhase) * 0.015 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(bobPhase)) * 0.018 * moveSpeedRatio;
    this.viewmodelRoot.position.set(this.baseOffset.x + bobX, this.baseOffset.y + bobY, this.baseOffset.z);

    if (this.activeSlot === 'TSINELAS') {
      this.tsinelasView.visible = this.flyingTsinelas.length < 2;
      const whip = this.throwAnimTimer > 0 ? Math.sin((this.throwAnimTimer / 0.22) * Math.PI) : 0;
      this.tsinelasView.rotation.set(-whip * 0.9, whip * 0.6, 0);
      this.tsinelasView.position.set(0, 0, -whip * 0.25);
    } else if (this.activeSlot === 'WALIS') {
      const sw = this.sweepAnimTimer > 0 ? 1 - this.sweepAnimTimer / 0.34 : 0;
      const arcZ = this.sweepAnimTimer > 0 ? -1.1 + sw * 2.4 : 0;
      this.walisView.rotation.set(0, -arcZ * 0.9, arcZ * 0.4);
      this.walisView.position.set(this.sweepAnimTimer > 0 ? -0.35 + sw * 0.75 : 0, 0, 0);
    }

    return { fired, hit, headshot: false, killed, crosshairSpread: spread };
  }

  public dispose(): void {
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.clearProjectilesAndTraps();
    this.sparkGeo.dispose();
    this.goldMat.dispose();
    this.trapRingGeo.dispose();
    this.trapRingMat.dispose();
    this.sweepArcGeo.dispose();
  }
}
