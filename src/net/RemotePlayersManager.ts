import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { PlayerCharacterId } from '../types.ts';
import { HERO_LABELS, SQUAD_COLORS, type NetPlayerSnapshot } from './protocol.ts';

interface RemoteAvatar {
  id: string;
  name: string;
  characterId: PlayerCharacterId;
  slot: number;
  root: THREE.Group;
  visualRoot: THREE.Group;
  bodyPivot: THREE.Object3D;
  headPivot: THREE.Object3D | null;
  leftArm: THREE.Object3D | null;
  rightArm: THREE.Object3D | null;
  leftLeg: THREE.Object3D | null;
  rightLeg: THREE.Object3D | null;
  usingGltf: boolean;
  labelCanvas: HTMLCanvasElement;
  labelCtx: CanvasRenderingContext2D;
  labelTex: THREE.CanvasTexture;
  labelSprite: THREE.Sprite;
  lastLabelKey: string;
  reviveRing: THREE.Mesh;
  reviveBeacon: THREE.Mesh;
  targetPos: THREE.Vector3;
  currentPos: THREE.Vector3;
  targetYaw: number;
  currentYaw: number;
  targetPitch: number;
  currentPitch: number;
  speed: number;
  grounded: boolean;
  walkPhase: number;
  hp: number;
  maxHp: number;
  downed: boolean;
  reviveProg: number;
  attackPulse: number;
}

const CHARACTER_MODEL_FILES: Partial<Record<PlayerCharacterId, string>> = {
  [PlayerCharacterId.NANAY]: 'nanay_player.glb',
  [PlayerCharacterId.TAMBAY]: 'tambay_player.glb',
  [PlayerCharacterId.KATIPUNERO]: 'katipunero_player.glb',
  [PlayerCharacterId.BATANG_KALYE]: 'batangkalye_player.glb',
  [PlayerCharacterId.MANGANGASO]: 'mangangaso_player.glb',
};

const CHARACTER_TARGET_HEIGHTS: Record<PlayerCharacterId, number> = {
  [PlayerCharacterId.NANAY]: 1.72,
  [PlayerCharacterId.TAMBAY]: 1.84,
  [PlayerCharacterId.KATIPUNERO]: 1.80,
  [PlayerCharacterId.BATANG_KALYE]: 1.56,
  [PlayerCharacterId.MANGANGASO]: 1.82,
  [PlayerCharacterId.SOLDIER]: 1.80,
};

/**
 * Renders and smoothly animates the other squadmates (up to 4 remote players) in 3D space
 * using the existing Blender GLB hero models + colored nameplates & downed revive beacons.
 */
export class RemotePlayersManager {
  public readonly group = new THREE.Group();
  private readonly avatars = new Map<string, RemoteAvatar>();
  private readonly templates = new Map<PlayerCharacterId, THREE.Group>();
  private readonly gltfLoader = new GLTFLoader();
  private readonly reviveRingGeo = new THREE.RingGeometry(0.95, 1.25, 32);
  private readonly reviveBeaconGeo = new THREE.CylinderGeometry(0.08, 0.36, 5.2, 10, 1, true);
  private readonly reviveRingMat = new THREE.MeshBasicMaterial({
    color: 0xffd257,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private readonly reviveBeaconMat = new THREE.MeshBasicMaterial({
    color: 0xffb830,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  private disposed = false;

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    this.preloadHeroModels();
  }

  private preloadHeroModels(): void {
    const entries = Object.entries(CHARACTER_MODEL_FILES) as Array<[PlayerCharacterId, string]>;
    for (const [id, filename] of entries) {
      this.gltfLoader.load(
        `${import.meta.env.BASE_URL}models/${filename}`,
        (gltf) => {
          if (this.disposed) return;
          const sceneRoot = gltf.scene;
          sceneRoot.traverse((obj) => {
            if (obj instanceof THREE.Mesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
            }
          });
          this.templates.set(id, sceneRoot);
          // Upgrade any avatar currently using fallback mesh
          for (const av of this.avatars.values()) {
            if (av.characterId === id && !av.usingGltf) {
              this.rebuildAvatarVisual(av);
            }
          }
        },
        undefined,
        (err) => {
          console.warn(`Failed to preload remote avatar ${filename}:`, err);
        },
      );
    }
  }

  private buildVisual(charId: PlayerCharacterId, slot: number): {
    visualRoot: THREE.Group;
    bodyPivot: THREE.Object3D;
    headPivot: THREE.Object3D | null;
    leftArm: THREE.Object3D | null;
    rightArm: THREE.Object3D | null;
    leftLeg: THREE.Object3D | null;
    rightLeg: THREE.Object3D | null;
    usingGltf: boolean;
  } {
    const visualRoot = new THREE.Group();
    const tpl = this.templates.get(charId);

    if (tpl) {
      const model = tpl.clone(true);
      const targetH = CHARACTER_TARGET_HEIGHTS[charId];
      // Ground and normalize scale cleanly via bounding box
      model.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(model);
      const sizeY = Math.max(0.1, box.max.y - box.min.y);
      const scale = targetH / sizeY;
      model.scale.setScalar(scale);
      model.updateMatrixWorld(true);
      const scaledBox = new THREE.Box3().setFromObject(model);
      model.position.y -= scaledBox.min.y;
      visualRoot.add(model);

      return {
        visualRoot,
        bodyPivot: model.getObjectByName('BodyPivot') ?? model,
        headPivot: model.getObjectByName('Head') ?? null,
        leftArm: model.getObjectByName('LeftArm') ?? null,
        rightArm: model.getObjectByName('RightArm') ?? null,
        leftLeg: model.getObjectByName('LeftLeg') ?? null,
        rightLeg: model.getObjectByName('RightLeg') ?? null,
        usingGltf: true,
      };
    }

    // Crisp procedural fallback (also used for Barangay Tanod / SOLDIER!)
    const bodyPivot = new THREE.Group();
    visualRoot.add(bodyPivot);

    const accentHex = SQUAD_COLORS[slot % SQUAD_COLORS.length];
    const isSoldier = charId === PlayerCharacterId.SOLDIER;
    const uniformMat = new THREE.MeshStandardMaterial({
      color: isSoldier ? 0x264b7e : accentHex,
      roughness: 0.72,
    });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x242833, roughness: 0.85 });
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc9966b, roughness: 0.78 });
    const capMat = new THREE.MeshStandardMaterial({
      color: isSoldier ? 0x1b3459 : accentHex,
      roughness: 0.6,
    });

    const leftLeg = new THREE.Group();
    leftLeg.position.set(-0.16, 0.72, 0);
    const lLegMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.24), pantsMat);
    lLegMesh.position.y = -0.36;
    lLegMesh.castShadow = true;
    leftLeg.add(lLegMesh);

    const rightLeg = new THREE.Group();
    rightLeg.position.set(0.16, 0.72, 0);
    const rLegMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.24), pantsMat);
    rLegMesh.position.y = -0.36;
    rLegMesh.castShadow = true;
    rightLeg.add(rLegMesh);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.68, 0.34), uniformMat);
    torso.position.y = 1.06;
    torso.castShadow = true;
    bodyPivot.add(torso);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 1.56, 0);
    const headMesh = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), skinMat);
    headMesh.castShadow = true;
    headPivot.add(headMesh);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.14, 0.48), capMat);
    cap.position.set(0, 0.22, 0.04);
    headPivot.add(cap);

    const leftArm = new THREE.Group();
    leftArm.position.set(-0.42, 1.32, 0);
    const lArmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.2), skinMat);
    lArmMesh.position.y = -0.26;
    leftArm.add(lArmMesh);

    const rightArm = new THREE.Group();
    rightArm.position.set(0.42, 1.32, 0);
    const rArmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.2), skinMat);
    rArmMesh.position.y = -0.26;
    rightArm.add(rArmMesh);
    if (isSoldier) {
      const gun = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.12, 0.64),
        new THREE.MeshStandardMaterial({ color: 0x1e2229, roughness: 0.4, metalness: 0.7 }),
      );
      gun.position.set(0, -0.28, 0.34);
      rightArm.add(gun);
    }

    bodyPivot.add(leftLeg, rightLeg, headPivot, leftArm, rightArm);

    return {
      visualRoot,
      bodyPivot,
      headPivot,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      usingGltf: false,
    };
  }

  private rebuildAvatarVisual(av: RemoteAvatar): void {
    av.root.remove(av.visualRoot);
    const built = this.buildVisual(av.characterId, av.slot);
    av.root.add(built.visualRoot);
    av.visualRoot = built.visualRoot;
    av.bodyPivot = built.bodyPivot;
    av.headPivot = built.headPivot;
    av.leftArm = built.leftArm;
    av.rightArm = built.rightArm;
    av.leftLeg = built.leftLeg;
    av.rightLeg = built.rightLeg;
    av.usingGltf = built.usingGltf;
  }

  private createAvatar(snap: NetPlayerSnapshot): RemoteAvatar {
    const root = new THREE.Group();
    root.position.set(snap.x, snap.y, snap.z);

    const built = this.buildVisual(snap.char, snap.slot);
    root.add(built.visualRoot);

    const reviveRing = new THREE.Mesh(this.reviveRingGeo, this.reviveRingMat);
    reviveRing.rotation.x = -Math.PI / 2;
    reviveRing.position.y = 0.08;
    reviveRing.visible = false;
    root.add(reviveRing);

    const reviveBeacon = new THREE.Mesh(this.reviveBeaconGeo, this.reviveBeaconMat);
    reviveBeacon.position.y = 2.6;
    reviveBeacon.visible = false;
    root.add(reviveBeacon);

    const labelCanvas = document.createElement('canvas');
    labelCanvas.width = 320;
    labelCanvas.height = 96;
    const labelCtx = labelCanvas.getContext('2d')!;
    const labelTex = new THREE.CanvasTexture(labelCanvas);
    labelTex.colorSpace = THREE.SRGBColorSpace;
    const labelMat = new THREE.SpriteMaterial({
      map: labelTex,
      transparent: true,
      depthTest: false,
    });
    const labelSprite = new THREE.Sprite(labelMat);
    labelSprite.scale.set(2.35, 0.7, 1);
    labelSprite.position.y = CHARACTER_TARGET_HEIGHTS[snap.char] + 0.55;
    labelSprite.renderOrder = 10;
    root.add(labelSprite);

    this.group.add(root);

    const avatar: RemoteAvatar = {
      id: snap.id,
      name: snap.name,
      characterId: snap.char,
      slot: snap.slot,
      root,
      visualRoot: built.visualRoot,
      bodyPivot: built.bodyPivot,
      headPivot: built.headPivot,
      leftArm: built.leftArm,
      rightArm: built.rightArm,
      leftLeg: built.leftLeg,
      rightLeg: built.rightLeg,
      usingGltf: built.usingGltf,
      labelCanvas,
      labelCtx,
      labelTex,
      labelSprite,
      lastLabelKey: '',
      reviveRing,
      reviveBeacon,
      targetPos: new THREE.Vector3(snap.x, snap.y, snap.z),
      currentPos: new THREE.Vector3(snap.x, snap.y, snap.z),
      targetYaw: snap.yaw,
      currentYaw: snap.yaw,
      targetPitch: snap.pitch,
      currentPitch: snap.pitch,
      speed: snap.spd,
      grounded: snap.gnd,
      walkPhase: 0,
      hp: snap.hp,
      maxHp: snap.maxHp,
      downed: snap.downed,
      reviveProg: snap.reviveProg,
      attackPulse: 0,
    };

    this.redrawLabel(avatar);
    return avatar;
  }

  private redrawLabel(av: RemoteAvatar): void {
    const key = `${av.name}|${av.slot}|${Math.ceil(av.hp)}|${av.maxHp}|${av.downed}|${Math.round(av.reviveProg * 20)}`;
    if (key === av.lastLabelKey) return;
    av.lastLabelKey = key;

    const ctx = av.labelCtx;
    const w = av.labelCanvas.width;
    const h = av.labelCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const accent = SQUAD_COLORS[av.slot % SQUAD_COLORS.length];

    // Dark wood-tinted pill background
    ctx.fillStyle = av.downed ? 'rgba(110, 22, 22, 0.88)' : 'rgba(26, 17, 12, 0.82)';
    ctx.beginPath();
    ctx.roundRect(14, 10, w - 28, h - 20, 14);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = av.downed ? '#ff6b5a' : accent;
    ctx.stroke();

    // P1-P5 badge dot
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(26, 20, 44, 28, 7);
    ctx.fill();
    ctx.fillStyle = '#1b120b';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`P${av.slot + 1}`, 48, 35);

    // Player name
    ctx.fillStyle = '#fff5e0';
    ctx.font = 'bold 21px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(av.name.slice(0, 14), 80, 35);

    if (av.downed) {
      ctx.fillStyle = '#ffd257';
      ctx.font = 'bold 17px sans-serif';
      ctx.textAlign = 'center';
      const txt =
        av.reviveProg > 0.02
          ? `BINABANGON... ${Math.round(av.reviveProg * 100)}%`
          : 'NATUMBA! [F] I-REVIVE';
      ctx.fillText(txt, w / 2, 68);
    } else {
      // Hero label + mini HP bar
      const pct = Math.max(0, Math.min(1, av.hp / Math.max(1, av.maxHp)));
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(28, 57, w - 56, 16);
      ctx.fillStyle = pct > 0.55 ? '#5be06d' : pct > 0.25 ? '#f5b942' : '#ff4d57';
      ctx.fillRect(30, 59, (w - 60) * pct, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${HERO_LABELS[av.characterId]}`, w - 30, 26);
    }

    av.labelTex.needsUpdate = true;
  }

  public syncPlayers(players: NetPlayerSnapshot[], localId: string): void {
    const aliveIds = new Set<string>();
    for (const p of players) {
      if (p.id === localId) continue;
      aliveIds.add(p.id);
      let av = this.avatars.get(p.id);
      if (!av) {
        av = this.createAvatar(p);
        this.avatars.set(p.id, av);
      } else {
        if (av.characterId !== p.char || av.slot !== p.slot) {
          av.characterId = p.char;
          av.slot = p.slot;
          this.rebuildAvatarVisual(av);
        }
        av.name = p.name;
        av.targetPos.set(p.x, p.y, p.z);
        av.targetYaw = p.yaw;
        av.targetPitch = p.pitch;
        av.speed = p.spd;
        av.grounded = p.gnd;
        av.hp = p.hp;
        av.maxHp = p.maxHp;
        av.downed = p.downed;
        av.reviveProg = p.reviveProg;
        this.redrawLabel(av);
      }
    }

    for (const [id, av] of this.avatars.entries()) {
      if (!aliveIds.has(id)) {
        this.disposeAvatar(av);
        this.avatars.delete(id);
      }
    }
  }

  public triggerAttackPulse(playerId: string): void {
    const av = this.avatars.get(playerId);
    if (av) {
      av.attackPulse = 0.22;
    }
  }

  public removePlayer(playerId: string): void {
    const av = this.avatars.get(playerId);
    if (av) {
      this.disposeAvatar(av);
      this.avatars.delete(playerId);
    }
  }

  public getDownedNearby(pos: THREE.Vector3, maxRange = 2.8): RemoteAvatar | null {
    let best: RemoteAvatar | null = null;
    let bestDist = maxRange;
    for (const av of this.avatars.values()) {
      if (!av.downed) continue;
      const d = Math.hypot(av.currentPos.x - pos.x, av.currentPos.z - pos.z);
      if (d < bestDist && Math.abs(av.currentPos.y - pos.y) < 2.2) {
        bestDist = d;
        best = av;
      }
    }
    return best;
  }

  public getAvatarPosition(playerId: string, out = new THREE.Vector3()): THREE.Vector3 | null {
    const av = this.avatars.get(playerId);
    if (!av) return null;
    return out.copy(av.currentPos);
  }

  public update(dt: number): void {
    const posBlend = Math.min(1, dt * 14);
    const rotBlend = Math.min(1, dt * 14);

    for (const av of this.avatars.values()) {
      av.currentPos.lerp(av.targetPos, posBlend);
      av.currentYaw = lerpAngle(av.currentYaw, av.targetYaw, rotBlend);
      av.currentPitch += (av.targetPitch - av.currentPitch) * rotBlend;

      av.root.position.copy(av.currentPos);
      av.visualRoot.rotation.y = av.currentYaw;

      if (av.attackPulse > 0) {
        av.attackPulse = Math.max(0, av.attackPulse - dt);
      }

      if (av.downed) {
        av.visualRoot.rotation.x = -Math.PI / 2 + 0.08;
        av.visualRoot.position.y = 0.24;
        av.reviveRing.visible = true;
        av.reviveBeacon.visible = true;
        const pulse = 1 + Math.sin(performance.now() * 0.008) * 0.14;
        av.reviveRing.scale.setScalar(pulse);
        av.reviveBeacon.rotation.y += dt * 1.4;
        av.labelSprite.position.y = 1.65;
        continue;
      }

      av.visualRoot.rotation.x = 0;
      av.visualRoot.position.y = 0;
      av.reviveRing.visible = false;
      av.reviveBeacon.visible = false;
      av.labelSprite.position.y = CHARACTER_TARGET_HEIGHTS[av.characterId] + 0.55;

      // Animate walk cycle based on synced movement speed
      if (av.grounded && av.speed > 0.08) {
        av.walkPhase += dt * (7.5 + av.speed * 7.5);
        const legSwing = Math.sin(av.walkPhase) * Math.min(0.85, 0.25 + av.speed * 0.55);
        if (av.leftLeg) av.leftLeg.rotation.x = legSwing;
        if (av.rightLeg) av.rightLeg.rotation.x = -legSwing;
        av.bodyPivot.position.y = Math.abs(Math.sin(av.walkPhase)) * 0.06 * av.speed;
      } else {
        if (av.leftLeg) av.leftLeg.rotation.x *= 0.84;
        if (av.rightLeg) av.rightLeg.rotation.x *= 0.84;
        av.bodyPivot.position.y *= 0.82;
      }

      const armAttack = av.attackPulse > 0 ? Math.sin((av.attackPulse / 0.22) * Math.PI) * 0.95 : 0;
      if (av.rightArm) {
        av.rightArm.rotation.x = -0.55 - armAttack + av.currentPitch * 0.45;
      }
      if (av.leftArm) {
        const swing = av.speed > 0.08 ? -Math.sin(av.walkPhase) * 0.35 : 0;
        av.leftArm.rotation.x = -0.18 + swing;
      }
      if (av.headPivot) {
        av.headPivot.rotation.x = THREE.MathUtils.clamp(-av.currentPitch * 0.65, -0.55, 0.55);
      }
    }
  }

  private disposeAvatar(av: RemoteAvatar): void {
    this.group.remove(av.root);
    av.labelTex.dispose();
    (av.labelSprite.material as THREE.SpriteMaterial).dispose();
  }

  public clearAll(): void {
    for (const av of this.avatars.values()) {
      this.disposeAvatar(av);
    }
    this.avatars.clear();
  }

  public dispose(): void {
    this.disposed = true;
    this.clearAll();
    this.reviveRingGeo.dispose();
    this.reviveBeaconGeo.dispose();
    this.reviveRingMat.dispose();
    this.reviveBeaconMat.dispose();
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
