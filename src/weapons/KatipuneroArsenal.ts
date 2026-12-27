import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { SoundFX } from '../audio/SoundFX.ts';
import type { ZombieManager } from '../enemies/ZombieManager.ts';

export type KatipuneroSlot = 'ITAK' | 'SIPA';

interface BowlingZombie {
  id: number;
  timer: number;
  hitIds: Set<number>;
}

interface SlashParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

export interface KatipuneroActionResult {
  fired: boolean;
  hit: boolean;
  headshot: boolean;
  killed: boolean;
  crosshairSpread: number;
}

/**
 * First-person close-quarters combat arsenal for THE KATIPUNERO:
 *  - [1] Itak / Bolo (Primary): heavy wide-arc cleave cutting through multiple zombies at once!
 *  - [2] / [E] Sipa Kick (Ability): high-impact flying kick launching one zombie backward
 *        into the crowd like a bowling pin (chain stun + AoE bowling damage)!
 *  - [4] Kalburo Lantaka (Deployable via DefenseManager): stationary bamboo cannon firing a
 *        massive AoE blast every 8 seconds!
 */
export class KatipuneroArsenal {
  public readonly viewmodelRoot = new THREE.Group();
  public activeSlot: KatipuneroSlot = 'ITAK';

  public sipaReady = true;
  private sipaCooldown = 0;
  public readonly sipaMaxCooldown = 3.2;

  public damageLevel = 1;
  public fireRateLevel = 1;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;
  private readonly sfx: SoundFX;

  private readonly itakView = new THREE.Group();
  private readonly kickView = new THREE.Group();
  private readonly gltfLoader = new GLTFLoader();

  private readonly bowlingZombies: BowlingZombie[] = [];
  private readonly fxParticles: SlashParticle[] = [];

  private readonly sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private readonly steelMat = new THREE.MeshBasicMaterial({ color: 0xffe09c });
  private readonly impactMat = new THREE.MeshBasicMaterial({ color: 0xff7b2c });
  private readonly dustMat = new THREE.MeshBasicMaterial({ color: 0xe6d4b2 });
  private readonly arcGeo = new THREE.RingGeometry(1.15, 1.85, 22, 1, -Math.PI * 0.42, Math.PI * 0.84);
  private readonly arcMat = new THREE.MeshBasicMaterial({
    color: 0xffde88,
    transparent: true,
    opacity: 0.72,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private activeArcMesh: THREE.Mesh | null = null;
  private arcTimer = 0;

  private attackCooldown = 0;
  private swingAnimTimer = 0;
  private swingDir = 1;
  private kickAnimTimer = 0;
  private suppressTimer = 0;
  private triggerHeld = false;
  private triggerJustPressed = false;
  private externalTriggerHeld = false;
  private externalTriggerJustPressed = false;
  private visible = false;

  private readonly baseOffset = new THREE.Vector3(0.30, -0.26, -0.44);
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpToZ = new THREE.Vector3();
  private readonly tmpPush = new THREE.Vector3();

  private readonly handleMouseDown: (e: MouseEvent) => void;
  private readonly handleMouseUp: (e: MouseEvent) => void;

  constructor(camera: THREE.PerspectiveCamera, scene: THREE.Scene, sfx: SoundFX) {
    this.camera = camera;
    this.scene = scene;
    this.sfx = sfx;

    this.viewmodelRoot.position.copy(this.baseOffset);
    this.viewmodelRoot.visible = false;
    this.camera.add(this.viewmodelRoot);

    this.viewmodelRoot.add(this.itakView, this.kickView);
    this.buildFallbackViewmodels();
    this.loadModels();
    this.setActiveSlot('ITAK');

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
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.03, 0.09, 0.72),
      new THREE.MeshStandardMaterial({ color: 0xd0d6e0, roughness: 0.25, metalness: 0.85 }),
    );
    blade.position.set(0, 0.05, -0.28);
    this.itakView.add(blade);

    // Simple crimson pants shin + leather sandal kick leg!
    const legGroup = new THREE.Group();
    const shin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.09, 0.07, 0.56, 10),
      new THREE.MeshStandardMaterial({ color: 0xb22826, roughness: 0.85 }),
    );
    shin.rotation.x = Math.PI / 2;
    const wrap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.078, 0.072, 0.22, 10),
      new THREE.MeshStandardMaterial({ color: 0xbca680, roughness: 0.92 }),
    );
    wrap.rotation.x = Math.PI / 2;
    wrap.position.z = -0.26;
    const sandal = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.06, 0.26),
      new THREE.MeshStandardMaterial({ color: 0x4b321d, roughness: 0.8 }),
    );
    sandal.position.set(0, 0.02, -0.44);
    sandal.rotation.x = 0.9;
    legGroup.add(shin, wrap, sandal);
    legGroup.position.set(-0.24, -0.34, 0.05);
    this.kickView.add(legGroup);
    this.kickView.visible = false;
  }

  private loadModels(): void {
    this.gltfLoader.load(
      `${import.meta.env.BASE_URL}models/itak.glb`,
      (gltf) => {
        this.itakView.clear();
        const vm = gltf.scene.clone(true);
        vm.scale.setScalar(0.92);
        vm.position.set(0.06, -0.06, -0.04);
        // Under glTF export_yup=True, Blender -Y blade maps to +Z; rotate X negative to raise blade UP!
        vm.rotation.set(-1.18, 0.24, -0.22);
        this.itakView.add(vm);
      },
      undefined,
      (err) => console.warn('Katipunero itak.glb load failed:', err),
    );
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

  public setActiveSlot(slot: KatipuneroSlot): void {
    this.activeSlot = slot;
    this.itakView.visible = slot === 'ITAK';
  }

  public getSipaCooldownProgress(): number {
    if (this.sipaCooldown <= 0) return 1;
    return Math.max(0, Math.min(1, 1 - this.sipaCooldown / this.sipaMaxCooldown));
  }

  public reset(): void {
    this.clearEffects();
    this.sipaCooldown = 0;
    this.sipaReady = true;
    this.attackCooldown = 0;
    this.swingAnimTimer = 0;
    this.kickAnimTimer = 0;
    this.suppressTimer = 0;
    this.damageLevel = 1;
    this.fireRateLevel = 1;
    this.setActiveSlot('ITAK');
  }

  public clearEffects(): void {
    this.bowlingZombies.length = 0;
    for (const fx of this.fxParticles) this.scene.remove(fx.mesh);
    this.fxParticles.length = 0;
    if (this.activeArcMesh) {
      this.scene.remove(this.activeArcMesh);
      this.activeArcMesh = null;
    }
  }

  private getDamageMult(): number {
    return 1 + (this.damageLevel - 1) * 0.35;
  }

  private getFireRateMult(): number {
    return 1 + (this.fireRateLevel - 1) * 0.12;
  }

  private spawnSparks(pos: THREE.Vector3, mat: THREE.MeshBasicMaterial, count = 8): void {
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.sparkGeo, mat);
      m.position.copy(pos);
      m.scale.setScalar(0.55 + Math.random() * 0.7);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 5.2;
      this.scene.add(m);
      this.fxParticles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.5 + Math.random() * 3.5, Math.sin(a) * spd),
        life: 0.22 + Math.random() * 0.2,
      });
    }
  }

  private spawnSlashArc(): void {
    if (this.activeArcMesh) this.scene.remove(this.activeArcMesh);
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const arc = new THREE.Mesh(this.arcGeo, this.arcMat.clone());
    arc.position.copy(this.tmpPos).addScaledVector(this.tmpFwd, 0.85);
    arc.position.y -= 0.12;
    const yaw = Math.atan2(this.tmpFwd.x, this.tmpFwd.z);
    arc.rotation.set(-Math.PI / 2, 0, -yaw + Math.PI / 2);
    this.scene.add(arc);
    this.activeArcMesh = arc;
    this.arcTimer = 0.16;
  }

  private performItakCleave(
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): KatipuneroActionResult {
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    this.tmpFwd.y = 0;
    if (this.tmpFwd.lengthSq() > 1e-4) this.tmpFwd.normalize();

    this.swingDir *= -1;
    this.swingAnimTimer = 0.26;
    this.sfx.playReloadClick('bolt');
    this.spawnSlashArc();

    const reach = 4.2;
    const minDot = Math.cos(THREE.MathUtils.degToRad(72)); // massive 144° sweeping cleave!
    const cleaveDmg = 58 * this.getDamageMult();

    let hitAny = false;
    let killedAny = false;
    for (let i = zombies.zombies.length - 1; i >= 0; i--) {
      const z = zombies.zombies[i];
      if (z.dying) continue;
      this.tmpToZ.set(z.pos.x - this.tmpPos.x, 0, z.pos.z - this.tmpPos.z);
      const dist = this.tmpToZ.length();
      if (dist > reach + z.radius) continue;
      if (dist > 0.01) this.tmpToZ.divideScalar(dist);
      if (dist > 1.2 && this.tmpToZ.dot(this.tmpFwd) < minDot) continue;

      const res = zombies.damageZombie(z.id, cleaveDmg, false);
      zombies.applyKnockback(z.id, this.tmpToZ, 6.5);
      if (res.hit) {
        hitAny = true;
        this.spawnSparks(new THREE.Vector3(z.pos.x, z.pos.y + 1.2, z.pos.z), this.steelMat, 7);
      }
      if (res.killed) {
        killedAny = true;
        onKill(res.cashDrop, false);
      }
    }

    if (hitAny) this.sfx.playGunshot(true);
    return {
      fired: true,
      hit: hitAny,
      headshot: false,
      killed: killedAny,
      crosshairSpread: 9,
    };
  }

  public trySipaKick(
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): { triggered: boolean; hit: boolean; killed: boolean } {
    if (this.sipaCooldown > 0) return { triggered: false, hit: false, killed: false };

    this.sipaCooldown = this.sipaMaxCooldown;
    this.sipaReady = false;
    this.kickAnimTimer = 0.34;
    this.sfx.playGunshot(false);

    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    this.tmpFwd.y = 0;
    if (this.tmpFwd.lengthSq() > 1e-4) this.tmpFwd.normalize();

    const reach = 4.6;
    const minDot = Math.cos(THREE.MathUtils.degToRad(52));
    let bestId = -1;
    let bestDist = Infinity;
    for (const z of zombies.zombies) {
      if (z.dying) continue;
      this.tmpToZ.set(z.pos.x - this.tmpPos.x, 0, z.pos.z - this.tmpPos.z);
      const dist = this.tmpToZ.length();
      if (dist > reach + z.radius) continue;
      const dirDot = dist > 0.01 ? this.tmpToZ.clone().divideScalar(dist).dot(this.tmpFwd) : 1;
      if (dist > 1.2 && dirDot < minDot) continue;
      if (dist < bestDist) {
        bestDist = dist;
        bestId = z.id;
      }
    }

    if (bestId === -1) {
      // Whiff dust puff!
      const whiffPos = this.tmpPos.clone().addScaledVector(this.tmpFwd, 1.8);
      whiffPos.y -= 0.7;
      this.spawnSparks(whiffPos, this.dustMat, 6);
      return { triggered: true, hit: false, killed: false };
    }

    const target = zombies.zombies.find((z) => z.id === bestId);
    if (!target) return { triggered: true, hit: false, killed: false };

    const kickDmg = 95 * this.getDamageMult();
    const res = zombies.damageZombie(target.id, kickDmg, false);
    zombies.stunZombie(target.id, 1.35);
    // Launch backward like a bowling ball!
    zombies.applyKnockback(target.id, this.tmpFwd, 29.0);
    this.spawnSparks(new THREE.Vector3(target.pos.x, target.pos.y + 1.0, target.pos.z), this.impactMat, 14);

    // Track for bowling-pin collisions through crowds!
    if (!res.killed) {
      this.bowlingZombies.push({
        id: target.id,
        timer: 0.85,
        hitIds: new Set([target.id]),
      });
    } else {
      onKill(res.cashDrop, false);
    }

    return { triggered: true, hit: true, killed: res.killed };
  }

  public update(
    dt: number,
    canAttack: boolean,
    bobPhase: number,
    moveSpeedRatio: number,
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): KatipuneroActionResult {
    this.suppressTimer = Math.max(0, this.suppressTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.swingAnimTimer = Math.max(0, this.swingAnimTimer - dt);
    this.kickAnimTimer = Math.max(0, this.kickAnimTimer - dt);

    if (this.sipaCooldown > 0) {
      this.sipaCooldown = Math.max(0, this.sipaCooldown - dt);
      if (this.sipaCooldown === 0) this.sipaReady = true;
    }

    let fired = false;
    let hit = false;
    let killed = false;
    let spread = 0;

    const held = this.triggerHeld || this.externalTriggerHeld;
    const pressed = this.triggerJustPressed || this.externalTriggerJustPressed;
    if (canAttack && this.visible && this.suppressTimer <= 0 && this.attackCooldown <= 0) {
      if (this.activeSlot === 'ITAK' && held) {
        const res = this.performItakCleave(zombies, onKill);
        this.attackCooldown = 0.40 / this.getFireRateMult();
        fired = res.fired;
        hit = res.hit;
        killed = res.killed;
        spread = res.crosshairSpread;
      } else if (this.activeSlot === 'SIPA' && pressed) {
        const k = this.trySipaKick(zombies, onKill);
        if (k.triggered) {
          this.attackCooldown = 0.45;
          fired = true;
          hit = k.hit;
          killed = k.killed;
          spread = 14;
        }
      }
    }
    this.triggerJustPressed = false;
    this.externalTriggerJustPressed = false;

    // Update bowling-pin zombies slamming into crowds!
    for (let i = this.bowlingZombies.length - 1; i >= 0; i--) {
      const bz = this.bowlingZombies[i];
      bz.timer -= dt;
      const bowler = zombies.zombies.find((z) => z.id === bz.id);
      if (!bowler || bowler.dying || bz.timer <= 0 || bowler.knockbackVel.lengthSq() < 12) {
        this.bowlingZombies.splice(i, 1);
        continue;
      }

      const pinDmg = 68 * this.getDamageMult();
      for (const other of zombies.zombies) {
        if (other.dying || bz.hitIds.has(other.id)) continue;
        const dx = other.pos.x - bowler.pos.x;
        const dz = other.pos.z - bowler.pos.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= bowler.radius + other.radius + 0.65) {
          bz.hitIds.add(other.id);
          if (dist > 0.01) this.tmpPush.set(dx / dist, 0, dz / dist);
          else this.tmpPush.set(bowler.knockbackVel.x, 0, bowler.knockbackVel.z).normalize();

          const res = zombies.damageZombie(other.id, pinDmg, false);
          zombies.stunZombie(other.id, 1.25);
          zombies.applyKnockback(other.id, this.tmpPush, 16.0);
          this.spawnSparks(new THREE.Vector3(other.pos.x, other.pos.y + 1.1, other.pos.z), this.impactMat, 9);
          hit = true;
          if (res.killed) {
            killed = true;
            onKill(res.cashDrop, false);
          }
        }
      }
    }

    // Slash arc fade
    if (this.activeArcMesh) {
      this.arcTimer -= dt;
      if (this.arcTimer <= 0) {
        this.scene.remove(this.activeArcMesh);
        (this.activeArcMesh.material as THREE.Material).dispose();
        this.activeArcMesh = null;
      } else {
        const t = this.arcTimer / 0.16;
        (this.activeArcMesh.material as THREE.MeshBasicMaterial).opacity = t * 0.72;
        this.activeArcMesh.scale.setScalar(1.0 + (1 - t) * 0.35);
      }
    }

    // Sparks & dust particles
    for (let i = this.fxParticles.length - 1; i >= 0; i--) {
      const p = this.fxParticles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        this.fxParticles.splice(i, 1);
      } else {
        p.mesh.position.addScaledVector(p.vel, dt);
        p.mesh.scale.multiplyScalar(Math.max(0.1, 1 - dt * 4.5));
      }
    }

    // Viewmodel bob, heavy Itak cleave swing & Sipa Kick leg extension!
    const bobX = Math.cos(bobPhase) * 0.014 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(bobPhase)) * 0.018 * moveSpeedRatio;
    this.viewmodelRoot.position.set(this.baseOffset.x + bobX, this.baseOffset.y + bobY, this.baseOffset.z);

    if (this.swingAnimTimer > 0) {
      const p = 1 - this.swingAnimTimer / 0.26;
      const sweep = Math.sin(p * Math.PI);
      this.itakView.position.set(-sweep * 0.36 * this.swingDir, -sweep * 0.08, -sweep * 0.16);
      this.itakView.rotation.set(0.28 + sweep * 0.65, sweep * 1.15 * this.swingDir, sweep * 0.9 * this.swingDir);
    } else {
      this.itakView.position.set(0, 0, 0);
      this.itakView.rotation.set(0, 0, 0);
    }

    if (this.kickAnimTimer > 0) {
      this.kickView.visible = true;
      const kp = Math.sin((1 - this.kickAnimTimer / 0.34) * Math.PI);
      this.kickView.position.set(0, kp * 0.22, -kp * 0.62);
      this.kickView.rotation.x = kp * 0.32;
    } else {
      this.kickView.visible = false;
    }

    return { fired, hit, headshot: false, killed, crosshairSpread: spread };
  }

  public dispose(): void {
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.clearEffects();
    this.sparkGeo.dispose();
    this.steelMat.dispose();
    this.impactMat.dispose();
    this.dustMat.dispose();
    this.arcGeo.dispose();
    this.arcMat.dispose();
  }
}
