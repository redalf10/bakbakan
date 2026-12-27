import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Arena } from '../world/Arena.ts';
import type { SoundFX } from '../audio/SoundFX.ts';
import type { ZombieManager } from '../enemies/ZombieManager.ts';

export type MangangasoSlot = 'PANA' | 'SIBAT';

interface FlyingSibat {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  pinned: boolean;
  pinnedZombieId: number;
  pinOffset: THREE.Vector3;
}

interface SuyakTrap {
  group: THREE.Group;
  pos: THREE.Vector3;
  radius: number;
  life: number;
  tickTimer: number;
}

interface FxParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
}

export interface MangangasoActionResult {
  fired: boolean;
  hit: boolean;
  headshot: boolean;
  killed: boolean;
  crosshairSpread: number;
}

/**
 * First-person precision & trap arsenal for THE MANGANGASO (Tribal Hunter):
 *  - [1] Bamboo Pana (Primary): high-damage bow & arrow piercing up to 3 zombies in a line!
 *  - [2] Sibat Spear (Secondary): throwable spear that impales & PINS tough zombies for 4.0s!
 *  - [E] Suyak Spike Trap (Deployable): sharpened bamboo stakes concealed in leaves impaling
 *        and slowing incoming waves!
 */
export class MangangasoArsenal {
  public readonly viewmodelRoot = new THREE.Group();
  public activeSlot: MangangasoSlot = 'PANA';

  public sibatCharges = 2;
  public readonly maxSibatCharges = 2;
  private sibatRechargeTimer = 0;

  public suyakCharges = 3;
  public readonly maxSuyakCharges = 4;
  private suyakRechargeTimer = 0;

  public damageLevel = 1;
  public fireRateLevel = 1;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly scene: THREE.Scene;
  private readonly arena: Arena;
  private readonly sfx: SoundFX;

  private readonly panaView = new THREE.Group();
  private readonly sibatView = new THREE.Group();
  private sibatTpl: THREE.Group | null = null;
  private readonly gltfLoader = new GLTFLoader();

  private readonly spears: FlyingSibat[] = [];
  private readonly suyakTraps: SuyakTrap[] = [];
  private readonly fxParticles: FxParticle[] = [];

  private readonly raycaster = new THREE.Raycaster();
  private readonly centerNDC = new THREE.Vector2(0, 0);
  private readonly sparkGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
  private readonly arrowStreakMat = new THREE.MeshBasicMaterial({ color: 0xf4df9c });
  private readonly critMat = new THREE.MeshBasicMaterial({ color: 0xffd24a });
  private readonly bleedMat = new THREE.MeshBasicMaterial({ color: 0xd9483b });
  private readonly stakeGeo = new THREE.ConeGeometry(0.08, 0.85, 6);
  private readonly bambooMat = new THREE.MeshStandardMaterial({ color: 0xc29e5a, roughness: 0.65 });
  private readonly leafMat = new THREE.MeshStandardMaterial({ color: 0x6f5a30, roughness: 0.92 });
  private readonly leafDiscGeo = new THREE.CircleGeometry(1, 18);

  private attackCooldown = 0;
  private recoilKick = 0;
  private suppressTimer = 0;
  private triggerHeld = false;
  private triggerJustPressed = false;
  private externalTriggerHeld = false;
  private externalTriggerJustPressed = false;
  private visible = false;

  private readonly baseOffset = new THREE.Vector3(0.26, -0.22, -0.46);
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

    this.viewmodelRoot.add(this.panaView, this.sibatView);
    this.buildFallbackViewmodels();
    this.loadModels();
    this.setActiveSlot('PANA');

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
    const bow = new THREE.Mesh(
      new THREE.TorusGeometry(0.32, 0.02, 8, 16, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0xb99450, roughness: 0.65 }),
    );
    bow.rotation.z = Math.PI / 2;
    this.panaView.add(bow);

    const spear = new THREE.Mesh(
      new THREE.CylinderGeometry(0.018, 0.018, 1.1, 8),
      new THREE.MeshStandardMaterial({ color: 0xb99450, roughness: 0.65 }),
    );
    spear.rotation.x = Math.PI / 2;
    this.sibatView.add(spear);
  }

  private loadModels(): void {
    const loadOne = (file: string, cb: (tpl: THREE.Group) => void) => {
      this.gltfLoader.load(
        `${import.meta.env.BASE_URL}models/${file}`,
        (gltf) => cb(gltf.scene),
        undefined,
        (err) => console.warn(`Mangangaso model load failed (${file}):`, err),
      );
    };

    loadOne('pana.glb', (tpl) => {
      this.panaView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(0.82);
      vm.position.set(0.04, 0.02, -0.06);
      // Flip Blender -Y arrow (+Z glTF) forward along -Z camera sightline!
      vm.rotation.y = Math.PI;
      this.panaView.add(vm);
    });

    loadOne('sibat.glb', (tpl) => {
      this.sibatTpl = tpl;
      this.sibatView.clear();
      const vm = tpl.clone(true);
      vm.scale.setScalar(0.86);
      vm.position.set(0.06, -0.04, -0.10);
      vm.rotation.set(0.12, Math.PI, 0.0);
      this.sibatView.add(vm);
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

  public setActiveSlot(slot: MangangasoSlot): void {
    this.activeSlot = slot;
    this.panaView.visible = slot === 'PANA';
    this.sibatView.visible = slot === 'SIBAT';
  }

  public getSibatRechargeProgress(): number {
    if (this.sibatCharges >= this.maxSibatCharges) return 1;
    return Math.min(1, this.sibatRechargeTimer / 6.0);
  }

  public getSuyakRechargeProgress(): number {
    if (this.suyakCharges >= this.maxSuyakCharges) return 1;
    return Math.min(1, this.suyakRechargeTimer / 11.0);
  }

  public refillOnWaveClear(): void {
    this.sibatCharges = this.maxSibatCharges;
    this.suyakCharges = Math.min(this.maxSuyakCharges, this.suyakCharges + 2);
  }

  public reset(): void {
    this.clearEffects();
    this.sibatCharges = this.maxSibatCharges;
    this.sibatRechargeTimer = 0;
    this.suyakCharges = 3;
    this.suyakRechargeTimer = 0;
    this.attackCooldown = 0;
    this.recoilKick = 0;
    this.suppressTimer = 0;
    this.damageLevel = 1;
    this.fireRateLevel = 1;
    this.setActiveSlot('PANA');
  }

  public clearEffects(): void {
    for (const s of this.spears) this.scene.remove(s.mesh);
    this.spears.length = 0;
    for (const t of this.suyakTraps) this.scene.remove(t.group);
    this.suyakTraps.length = 0;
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
      m.scale.setScalar(0.55 + Math.random() * 0.65);
      const a = Math.random() * Math.PI * 2;
      const spd = 2.0 + Math.random() * 4.8;
      this.scene.add(m);
      this.fxParticles.push({
        mesh: m,
        vel: new THREE.Vector3(Math.cos(a) * spd, 1.5 + Math.random() * 3.0, Math.sin(a) * spd),
        life: 0.24 + Math.random() * 0.2,
      });
    }
  }

  private firePanaArrow(
    blockingMeshes: THREE.Object3D[],
    zombies: ZombieManager,
    onKill: (cash: number, headshot: boolean) => void,
  ): MangangasoActionResult {
    this.raycaster.setFromCamera(this.centerNDC, this.camera);
    const zHits = this.raycaster.intersectObjects(zombies.getHitMeshes(), false);
    const wHits = this.raycaster.intersectObjects(blockingMeshes, false);
    const wallDist = wHits.length > 0 ? wHits[0].distance : Infinity;

    this.recoilKick = 0.12;
    this.sfx.playReloadClick('bolt');

    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const streak = new THREE.Mesh(this.sparkGeo, this.arrowStreakMat);
    streak.position.copy(this.tmpPos).addScaledVector(this.tmpFwd, 0.9);
    streak.scale.set(0.45, 0.45, 3.8);
    streak.lookAt(streak.position.clone().add(this.tmpFwd));
    this.scene.add(streak);
    this.fxParticles.push({ mesh: streak, vel: this.tmpFwd.clone().multiplyScalar(68), life: 0.18 });

    // PIERCE THROUGH UP TO 3 DISTINCT ZOMBIES IN A SINGLE LINE!
    const piercedIds = new Set<number>();
    let hitAny = false;
    let hsAny = false;
    let killAny = false;

    for (const hit of zHits) {
      if (hit.distance > wallDist) break;
      const id = hit.object.userData?.zombieId as number | undefined;
      if (id === undefined || piercedIds.has(id)) continue;
      piercedIds.add(id);

      const part = hit.object.userData?.hitPart as 'head' | 'body' | 'legs' | undefined;
      const isHs = part === 'head';
      const baseDmg = 72 * this.getDamageMult();
      const dmg = isHs ? baseDmg * 2.1 : part === 'legs' ? baseDmg * 0.85 : baseDmg;
      const res = zombies.damageZombie(id, dmg, isHs);
      this.spawnSparks(hit.point, isHs ? this.critMat : this.arrowStreakMat, isHs ? 10 : 6);
      hitAny = true;
      if (isHs) hsAny = true;
      if (res.killed) {
        killAny = true;
        onKill(res.cashDrop, isHs);
      }
      if (piercedIds.size >= 3) break;
    }

    if (hitAny) this.sfx.playGunshot(true);
    else if (wHits.length > 0) this.spawnSparks(wHits[0].point, this.arrowStreakMat, 4);

    return {
      fired: true,
      hit: hitAny,
      headshot: hsAny,
      killed: killAny,
      crosshairSpread: 7,
    };
  }

  public tryThrowSibat(): boolean {
    if (this.sibatCharges <= 0) return false;
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    const start = this.tmpPos.clone().addScaledVector(this.tmpFwd, 0.9);
    start.y -= 0.06;

    const mesh = this.sibatTpl
      ? this.sibatTpl.clone(true)
      : new THREE.Mesh(
          new THREE.CylinderGeometry(0.03, 0.03, 1.4, 8),
          this.bambooMat,
        );
    mesh.scale.setScalar(1.08);
    mesh.position.copy(start);
    const vel = this.tmpFwd.clone().normalize().multiplyScalar(32.0);
    vel.y += 1.8;
    // Align spear forward (-Y Blender mapped to +Z glTF points forward along vel!)
    mesh.lookAt(start.clone().add(vel));
    this.scene.add(mesh);

    this.spears.push({
      mesh,
      pos: start,
      vel,
      life: 5.5,
      pinned: false,
      pinnedZombieId: -1,
      pinOffset: new THREE.Vector3(),
    });
    this.sibatCharges -= 1;
    this.recoilKick = 0.14;
    this.sfx.playGunshot(false);
    return true;
  }

  public tryDeploySuyakTrap(): boolean {
    if (this.suyakCharges <= 0) return false;
    this.camera.getWorldPosition(this.tmpPos);
    this.camera.getWorldDirection(this.tmpFwd);
    this.tmpFwd.y = 0;
    if (this.tmpFwd.lengthSq() > 1e-4) this.tmpFwd.normalize();

    const dropX = THREE.MathUtils.clamp(this.tmpPos.x + this.tmpFwd.x * 3.0, -47, 47);
    const dropZ = THREE.MathUtils.clamp(this.tmpPos.z + this.tmpFwd.z * 3.0, -47, 47);
    const dropY = this.arena.getGroundHeight(dropX, dropZ);
    const radius = 4.5;

    const group = new THREE.Group();
    group.position.set(dropX, dropY + 0.05, dropZ);

    const leafDisc = new THREE.Mesh(this.leafDiscGeo, this.leafMat);
    leafDisc.rotation.x = -Math.PI / 2;
    leafDisc.scale.setScalar(radius * 0.96);
    group.add(leafDisc);

    // Concealed ring of sharpened angled bamboo suyak stakes!
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const r = i % 3 === 0 ? radius * 0.35 : radius * 0.72;
      const stake = new THREE.Mesh(this.stakeGeo, this.bambooMat);
      stake.position.set(Math.cos(a) * r, 0.34, Math.sin(a) * r);
      stake.rotation.set((Math.random() - 0.5) * 0.45, a, (Math.random() - 0.5) * 0.45);
      group.add(stake);
    }

    this.scene.add(group);
    this.suyakCharges -= 1;
    this.sfx.playDeploy();

    this.suyakTraps.push({
      group,
      pos: new THREE.Vector3(dropX, dropY, dropZ),
      radius,
      life: 14.0,
      tickTimer: 0.15,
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
  ): MangangasoActionResult {
    this.suppressTimer = Math.max(0, this.suppressTimer - dt);
    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.recoilKick = Math.max(0, this.recoilKick - dt * 0.5);

    if (this.sibatCharges < this.maxSibatCharges) {
      this.sibatRechargeTimer += dt;
      if (this.sibatRechargeTimer >= 6.0) {
        this.sibatRechargeTimer = 0;
        this.sibatCharges += 1;
      }
    }

    if (this.suyakCharges < this.maxSuyakCharges) {
      this.suyakRechargeTimer += dt;
      if (this.suyakRechargeTimer >= 11.0) {
        this.suyakRechargeTimer = 0;
        this.suyakCharges += 1;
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
      if (this.activeSlot === 'PANA' && held) {
        const res = this.firePanaArrow(blockingMeshes, zombies, onKill);
        this.attackCooldown = 0.52 / this.getFireRateMult();
        fired = res.fired;
        hit = res.hit;
        headshot = res.headshot;
        killed = res.killed;
        spread = res.crosshairSpread;
      } else if (this.activeSlot === 'SIBAT' && pressed) {
        if (this.tryThrowSibat()) {
          this.attackCooldown = 0.5;
          fired = true;
          spread = 11;
        }
      }
    }
    this.triggerJustPressed = false;
    this.externalTriggerJustPressed = false;

    // Update flying / pinned Sibat spears!
    for (let i = this.spears.length - 1; i >= 0; i--) {
      const s = this.spears[i];
      s.life -= dt;
      if (s.life <= 0) {
        this.scene.remove(s.mesh);
        this.spears.splice(i, 1);
        continue;
      }

      if (s.pinned) {
        if (s.pinnedZombieId !== -1) {
          const z = zombies.zombies.find((zz) => zz.id === s.pinnedZombieId);
          if (z && !z.dying) {
            s.mesh.position.copy(z.pos).add(s.pinOffset);
          }
        }
        continue;
      }

      s.vel.y -= 9.5 * dt;
      s.pos.addScaledVector(s.vel, dt);
      s.mesh.position.copy(s.pos);
      s.mesh.lookAt(s.pos.clone().add(s.vel));

      // Check zombie impale & PIN (4.0s root/stun!)
      let impaled = false;
      for (const z of zombies.zombies) {
        if (z.dying) continue;
        if (
          Math.hypot(s.pos.x - z.pos.x, s.pos.z - z.pos.z) <= z.radius + 0.45 &&
          s.pos.y >= z.pos.y &&
          s.pos.y <= z.pos.y + z.stats.height + 0.25
        ) {
          const isHs = s.pos.y >= z.pos.y + z.stats.height * 0.72;
          const dmg = (isHs ? 185 : 115) * this.getDamageMult();
          const res = zombies.damageZombie(z.id, dmg, isHs);
          zombies.stunZombie(z.id, 4.0); // PINNED in place!
          this.spawnSparks(s.pos, isHs ? this.critMat : this.bleedMat, 12);
          hit = true;
          if (isHs) headshot = true;
          if (res.killed) {
            killed = true;
            onKill(res.cashDrop, isHs);
          }
          s.pinned = true;
          s.pinnedZombieId = res.killed ? -1 : z.id;
          s.pinOffset.subVectors(s.pos, z.pos);
          s.life = 4.0;
          impaled = true;
          break;
        }
      }
      if (impaled) continue;

      const gY = this.arena.getGroundHeight(s.pos.x, s.pos.z);
      if (s.pos.y <= gY + 0.1 || Math.abs(s.pos.x) > 48 || Math.abs(s.pos.z) > 48) {
        s.pinned = true;
        s.life = 4.0;
        this.spawnSparks(s.pos, this.arrowStreakMat, 4);
      }
    }

    // Update Suyak bamboo spike pit traps (impale, slow/root & bleed DoT!)
    for (let i = this.suyakTraps.length - 1; i >= 0; i--) {
      const tr = this.suyakTraps[i];
      tr.life -= dt;
      tr.tickTimer -= dt;
      if (tr.life <= 0) {
        this.scene.remove(tr.group);
        this.suyakTraps.splice(i, 1);
        continue;
      }

      if (tr.tickTimer <= 0) {
        tr.tickTimer = 0.5;
        const dmg = 13.0 * this.getDamageMult(); // ~26 DPS impaling wave choke points!
        for (const z of zombies.zombies) {
          if (z.dying) continue;
          if (Math.hypot(z.pos.x - tr.pos.x, z.pos.z - tr.pos.z) <= tr.radius + z.radius * 0.4) {
            zombies.stunZombie(z.id, 1.0); // heavily pinned/slowed on bamboo stakes!
            const res = zombies.damageZombie(z.id, dmg, false);
            this.spawnSparks(new THREE.Vector3(z.pos.x, z.pos.y + 0.35, z.pos.z), this.bleedMat, 3);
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

    const bobX = Math.cos(bobPhase) * 0.014 * moveSpeedRatio;
    const bobY = Math.abs(Math.sin(bobPhase)) * 0.018 * moveSpeedRatio;
    this.viewmodelRoot.position.set(
      this.baseOffset.x + bobX,
      this.baseOffset.y + bobY,
      this.baseOffset.z + this.recoilKick,
    );
    if (this.activeSlot === 'SIBAT') {
      this.sibatView.visible = this.sibatCharges > 0;
    }

    return { fired, hit, headshot, killed, crosshairSpread: spread };
  }

  public dispose(): void {
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('mouseup', this.handleMouseUp);
    this.clearEffects();
    this.sparkGeo.dispose();
    this.arrowStreakMat.dispose();
    this.critMat.dispose();
    this.bleedMat.dispose();
    this.stakeGeo.dispose();
    this.bambooMat.dispose();
    this.leafMat.dispose();
    this.leafDiscGeo.dispose();
  }
}
