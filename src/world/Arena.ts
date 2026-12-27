import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { ArenaObstacle } from '../types.ts';
import {
  COLLISION_GROUP_DEFENSE,
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
} from '../types.ts';

export interface SpawnGate {
  position: THREE.Vector3;
  facing: THREE.Vector3;
  beaconMat: THREE.MeshStandardMaterial;
  light: THREE.PointLight;
}

export const ARENA_SIZE = 100;
export const ARENA_HALF = ARENA_SIZE / 2; // 50m
export const PLATFORM_HALF = 6.8; // 13.6m x 13.6m Barangay Covered Court deck
export const PLATFORM_HEIGHT = 1.5;
export const RAMP_WIDTH = 4.2;
export const RAMP_RUN = 4.8;
export const RAMP_END = PLATFORM_HALF + RAMP_RUN; // 11.6m

interface MistPlane {
  mesh: THREE.Mesh;
  baseX: number;
  baseZ: number;
  phase: number;
  amp: number;
  speed: number;
}

export class Arena {
  public readonly group = new THREE.Group();
  public readonly obstacles: ArenaObstacle[] = [];
  public readonly spawnGates: SpawnGate[] = [];
  public readonly blockingMeshes: THREE.Object3D[] = [];
  public readonly placementFloorMeshes: THREE.Object3D[] = [];
  public readonly rampEntrances: THREE.Vector3[] = [];
  public readonly spawnPadCenters: THREE.Vector2[] = [];

  private readonly world: RAPIER.World;
  private readonly worldCollisionGroups = makeCollisionGroups(
    COLLISION_GROUP_WORLD,
    COLLISION_GROUP_PLAYER | COLLISION_GROUP_DEFENSE | COLLISION_GROUP_WORLD,
  );
  private readonly mistPlanes: MistPlane[] = [];
  private elapsed = 0;

  // Shared procedural materials cached for crisp performance
  private rustyTinMat!: THREE.MeshStandardMaterial;
  private darkSteelMat!: THREE.MeshStandardMaterial;
  private weatheredConcreteMat!: THREE.MeshStandardMaterial;
  private tanodWallMat!: THREE.MeshStandardMaterial;
  private crateMat!: THREE.MeshStandardMaterial;
  private tireMat!: THREE.MeshStandardMaterial;
  private rimMat!: THREE.MeshStandardMaterial;
  private sandbagMat!: THREE.MeshStandardMaterial;
  private drumMat!: THREE.MeshStandardMaterial;
  private barrierMat!: THREE.MeshStandardMaterial;
  private woodPlankMat!: THREE.MeshStandardMaterial;
  private awningMat!: THREE.MeshStandardMaterial;
  private sariFacadeMat!: THREE.MeshStandardMaterial;
  private chainLinkMat!: THREE.MeshStandardMaterial;
  private cableMat!: THREE.MeshBasicMaterial;
  private lampBulbMat!: THREE.MeshStandardMaterial;

  constructor(world: RAPIER.World) {
    this.world = world;
    this.initSharedMaterials();

    this.buildSkyAndAtmosphere();
    this.buildGroundAndStreets();
    this.buildPerimeterWalls();
    this.buildBarangayCoveredCourt();
    this.buildJeepneys();
    this.buildSariSariStores();
    this.buildTanodOutposts();
    this.buildStreetCoverAndJunkyards();
    this.buildUtilityPolesAndPowerLines();
    this.buildStreetDressingAndMist();
    this.buildCornerSpawnGates();
    this.buildSurroundingManilaSkyline();
  }

  private initSharedMaterials(): void {
    this.rustyTinMat = new THREE.MeshStandardMaterial({
      map: this.createCorrugatedTinTexture(),
      roughness: 0.78,
      metalness: 0.36,
      side: THREE.DoubleSide,
    });
    this.darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x3b2f2a,
      roughness: 0.74,
      metalness: 0.56,
    });
    this.weatheredConcreteMat = new THREE.MeshStandardMaterial({
      color: 0x767477,
      roughness: 0.9,
      metalness: 0.05,
    });
    this.tanodWallMat = new THREE.MeshStandardMaterial({
      map: this.createStuccoTexture('#cbc0ad', '#968775'),
      roughness: 0.9,
      metalness: 0.04,
    });
    this.crateMat = new THREE.MeshStandardMaterial({
      map: this.createCrateTexture(),
      roughness: 0.88,
      metalness: 0.03,
    });
    this.tireMat = new THREE.MeshStandardMaterial({
      color: 0x1d1f24,
      roughness: 0.94,
      metalness: 0.06,
    });
    this.rimMat = new THREE.MeshStandardMaterial({
      color: 0x625a55,
      roughness: 0.55,
      metalness: 0.58,
    });
    this.sandbagMat = new THREE.MeshStandardMaterial({
      color: 0x9b8662,
      roughness: 0.96,
      metalness: 0.02,
    });
    this.drumMat = new THREE.MeshStandardMaterial({
      color: 0x8e3a28,
      roughness: 0.72,
      metalness: 0.38,
    });
    this.barrierMat = new THREE.MeshStandardMaterial({
      map: this.createJerseyBarrierTexture(),
      roughness: 0.86,
      metalness: 0.06,
    });
    this.woodPlankMat = new THREE.MeshStandardMaterial({
      color: 0x7e5a39,
      roughness: 0.92,
      metalness: 0.02,
    });
    this.awningMat = new THREE.MeshStandardMaterial({
      map: this.createRainbowAwningTexture(),
      roughness: 0.8,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    this.sariFacadeMat = new THREE.MeshStandardMaterial({
      map: this.createSariSariFacadeTexture(),
      roughness: 0.84,
      metalness: 0.06,
    });
    this.chainLinkMat = new THREE.MeshStandardMaterial({
      map: this.createChainLinkTexture(),
      transparent: true,
      alphaTest: 0.3,
      roughness: 0.65,
      metalness: 0.55,
      side: THREE.DoubleSide,
    });
    this.cableMat = new THREE.MeshBasicMaterial({
      color: 0x111018,
    });
    this.lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xffe6a6,
      emissive: 0xffaa44,
      emissiveIntensity: 2.2,
      roughness: 0.25,
    });
  }

  // ==================== PROCEDURAL MANILA CANVAS TEXTURES ====================

  private createTwilightSkyTexture(): THREE.CanvasTexture {
    const w = 1024;
    const h = 512;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Deep purple-indigo zenith -> rose-magenta -> burnt orange sunset horizon
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, '#191736');
    grad.addColorStop(0.22, '#34224d');
    grad.addColorStop(0.38, '#6e325d');
    grad.addColorStop(0.49, '#c75966');
    grad.addColorStop(0.56, '#eb864b');
    grad.addColorStop(0.63, '#f7be69');
    grad.addColorStop(0.72, '#624b5d');
    grad.addColorStop(1.0, '#1f1c29');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Warm sunset glow centered along western horizon
    const sunGlow = ctx.createRadialGradient(w * 0.28, h * 0.56, 12, w * 0.28, h * 0.56, 290);
    sunGlow.addColorStop(0, 'rgba(255, 226, 145, 0.72)');
    sunGlow.addColorStop(0.35, 'rgba(245, 134, 78, 0.40)');
    sunGlow.addColorStop(1, 'rgba(245, 134, 78, 0)');
    ctx.fillStyle = sunGlow;
    ctx.fillRect(0, 0, w, h);

    // Subtle faint twilight stars near top zenith
    for (let i = 0; i < 160; i++) {
      const sx = (i * 197.3) % w;
      const sy = ((i * 83.7) % (h * 0.34));
      const r = i % 5 === 0 ? 1.8 : 1.0;
      const a = 0.25 + ((i * 37) % 60) / 100;
      ctx.fillStyle = `rgba(255, 245, 220, ${a})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Layered moody twilight clouds
    const cloudBand = (cy: number, color: string, count: number, rxMax: number, ryMax: number, seed: number) => {
      ctx.fillStyle = color;
      for (let i = 0; i < count; i++) {
        const cx = ((i * 137 + seed * 53) % w);
        const yy = cy + Math.sin(i * 2.1 + seed) * 18;
        const rx = 46 + ((i * 29 + seed * 17) % rxMax);
        const ry = 10 + ((i * 13 + seed * 7) % ryMax);
        ctx.beginPath();
        ctx.ellipse(cx, yy, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    cloudBand(h * 0.22, 'rgba(54, 34, 76, 0.55)', 18, 80, 22, 1);
    cloudBand(h * 0.36, 'rgba(130, 56, 86, 0.42)', 22, 95, 18, 2);
    cloudBand(h * 0.47, 'rgba(232, 128, 82, 0.34)', 24, 110, 14, 3);
    cloudBand(h * 0.53, 'rgba(92, 126, 102, 0.16)', 16, 120, 14, 4);

    // Crisp glowing crescent moon visible right above the Manila skyline ridge
    const mx = w * 0.62;
    const my = h * 0.35;
    const moonGlow = ctx.createRadialGradient(mx, my, 10, mx, my, 82);
    moonGlow.addColorStop(0, 'rgba(255, 248, 210, 0.78)');
    moonGlow.addColorStop(0.45, 'rgba(255, 226, 175, 0.28)');
    moonGlow.addColorStop(1, 'rgba(255, 226, 175, 0)');
    ctx.fillStyle = moonGlow;
    ctx.beginPath();
    ctx.arc(mx, my, 82, 0, Math.PI * 2);
    ctx.fill();

    // Draw crescent via offscreen mask so sky stays cleanly transparent behind bite
    const mc = document.createElement('canvas');
    mc.width = 96;
    mc.height = 96;
    const mctx = mc.getContext('2d')!;
    mctx.fillStyle = '#fff5cf';
    mctx.beginPath();
    mctx.arc(48, 48, 28, 0, Math.PI * 2);
    mctx.fill();
    mctx.globalCompositeOperation = 'destination-out';
    mctx.beginPath();
    mctx.arc(38, 42, 24, 0, Math.PI * 2);
    mctx.fill();
    ctx.drawImage(mc, mx - 48, my - 48);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createManilaGroundTexture(): THREE.CanvasTexture {
    // Master 2048x2048 top-down Manila street & Barangay Plaza ground map!
    // Covers full 100x100m arena (x,z in [-50, +50]) => ~20.48 px per meter.
    const size = 2048;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    const toPx = (worldCoord: number) => ((worldCoord + ARENA_HALF) / ARENA_SIZE) * size;
    const lenPx = (meters: number) => (meters / ARENA_SIZE) * size;

    // 1. Base cracked concrete sidewalk & neighborhood ground
    ctx.fillStyle = '#6f6c6d';
    ctx.fillRect(0, 0, size, size);

    // Sidewalk slab expansion joints
    ctx.strokeStyle = 'rgba(32, 28, 34, 0.32)';
    ctx.lineWidth = 2;
    const slabStep = lenPx(3.0);
    for (let p = 0; p < size; p += slabStep) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Subtle dirt / oil / moss blotches across outer alleys
    for (let i = 0; i < 650; i++) {
      const x = (i * 419.7) % size;
      const y = (i * 293.3) % size;
      const r = 10 + ((i * 37) % 44);
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(54, 72, 56, 0.14)' // eerie damp moss near Manila curbs
          : i % 2 === 0
            ? 'rgba(38, 32, 34, 0.12)'
            : 'rgba(130, 120, 112, 0.10)';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Ring Avenue Cracked Asphalt (East-West z in [-27,-15] & [15,27], North-South x in [-27,-15] & [15,27])
    const drawAsphaltRect = (x0: number, z0: number, w: number, h: number) => {
      ctx.fillStyle = '#3c3b41';
      ctx.fillRect(toPx(x0), toPx(z0), lenPx(w), lenPx(h));
      // Edge shadow along concrete curb
      ctx.strokeStyle = '#242228';
      ctx.lineWidth = 6;
      ctx.strokeRect(toPx(x0), toPx(z0), lenPx(w), lenPx(h));
    };

    // Full East-West avenues & North-South connecting avenues
    drawAsphaltRect(-50, -27, 100, 12);
    drawAsphaltRect(-50, 15, 100, 12);
    drawAsphaltRect(-27, -50, 12, 100);
    drawAsphaltRect(15, -50, 12, 100);

    // Light curb lip border stripes around the central Barangay Plaza island (x,z in [-15, 15])
    ctx.strokeStyle = '#9c9895';
    ctx.lineWidth = 10;
    ctx.strokeRect(toPx(-15), toPx(-15), lenPx(30), lenPx(30));

    // Slightly cleaner lighter concrete plaza pavers around central court
    ctx.fillStyle = '#7c7776';
    ctx.fillRect(toPx(-14.6), toPx(-14.6), lenPx(29.2), lenPx(29.2));
    ctx.strokeStyle = 'rgba(40, 36, 44, 0.36)';
    ctx.lineWidth = 2;
    for (let wCoord = -14; wCoord <= 14; wCoord += 2) {
      ctx.beginPath();
      ctx.moveTo(toPx(wCoord), toPx(-14.6));
      ctx.lineTo(toPx(wCoord), toPx(14.6));
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(toPx(-14.6), toPx(wCoord));
      ctx.lineTo(toPx(14.6), toPx(wCoord));
      ctx.stroke();
    }

    // 3. Faded white dashed lane center lines on streets
    ctx.fillStyle = 'rgba(218, 214, 200, 0.56)';
    const dashLen = lenPx(2.8);
    const dashThick = lenPx(0.32);

    for (const laneZ of [-21, 21]) {
      for (let x = -48; x < 48; x += 5.2) {
        if ((x > -28 && x < -14) || (x > 14 && x < 28)) continue; // intersections clear
        ctx.fillRect(toPx(x), toPx(laneZ) - dashThick / 2, dashLen, dashThick);
      }
    }
    for (const laneX of [-21, 21]) {
      for (let z = -48; z < 48; z += 5.2) {
        if ((z > -28 && z < -14) || (z > 14 && z < 28)) continue;
        ctx.fillRect(toPx(laneX) - dashThick / 2, toPx(z), dashThick, dashLen);
      }
    }

    // Faded Filipino crosswalk zebra stripes near the 4 plaza ramp approaches
    ctx.fillStyle = 'rgba(220, 214, 198, 0.48)';
    for (let k = -2.4; k <= 2.4; k += 1.2) {
      ctx.fillRect(toPx(k - 0.35), toPx(-16.2), lenPx(0.7), lenPx(2.2));
      ctx.fillRect(toPx(k - 0.35), toPx(14.0), lenPx(0.7), lenPx(2.2));
      ctx.fillRect(toPx(-16.2), toPx(k - 0.35), lenPx(2.2), lenPx(0.7));
      ctx.fillRect(toPx(14.0), toPx(k - 0.35), lenPx(2.2), lenPx(0.7));
    }

    // 4. Asphalt potholes & jagged Manila street cracks (as seen in reference art!)
    ctx.strokeStyle = 'rgba(14, 12, 16, 0.85)';
    for (let i = 0; i < 65; i++) {
      let cx = ((i * 313 + 71) % 92) - 46;
      let cz = i % 2 === 0 ? (i % 4 === 0 ? -21 : 21) + ((i * 19) % 8) - 4 : ((i * 227) % 92) - 46;
      if (i % 2 !== 0) {
        cx = (i % 4 === 1 ? -21 : 21) + ((i * 17) % 8) - 4;
      }
      ctx.lineWidth = 2 + (i % 3);
      ctx.beginPath();
      ctx.moveTo(toPx(cx), toPx(cz));
      let px = cx;
      let pz = cz;
      for (let s = 0; s < 4; s++) {
        px += (((i + s * 7) % 5) - 2) * 0.75;
        pz += (((i * 3 + s * 11) % 5) - 2) * 0.75;
        ctx.lineTo(toPx(px), toPx(pz));
      }
      ctx.stroke();

      if (i % 5 === 0) {
        ctx.fillStyle = 'rgba(20, 18, 24, 0.65)';
        ctx.beginPath();
        ctx.ellipse(toPx(cx), toPx(cz), 14, 9, (i * 0.7) % Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Storm drain grates along street curbs
    const drainSpots: Array<[number, number]> = [
      [-12, -15.4], [12, -15.4], [-12, 15.4], [12, 15.4],
      [-15.4, -12], [15.4, -12], [-15.4, 12], [15.4, 12],
      [-28, -26.4], [28, -26.4], [-28, 26.4], [28, 26.4],
    ];
    for (const [dx, dz] of drainSpots) {
      const gx = toPx(dx - 0.55);
      const gz = toPx(dz - 0.35);
      ctx.fillStyle = '#1b1d20';
      ctx.fillRect(gx, gz, lenPx(1.1), lenPx(0.7));
      ctx.fillStyle = '#4e5258';
      for (let b = 0; b < 5; b++) {
        ctx.fillRect(gx + 3 + b * (lenPx(1.1) / 5.2), gz + 2, 2, lenPx(0.7) - 4);
      }
    }

    // 6. Subtle grain grit over whole ground
    for (let i = 0; i < 6500; i++) {
      const gx = (i * 733.1) % size;
      const gy = (i * 991.7) % size;
      const a = 0.04 + (i % 5) * 0.015;
      ctx.fillStyle = i % 2 === 0 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a * 1.4})`;
      ctx.fillRect(gx, gy, 2.5, 2.5);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createBasketballCourtTexture(): THREE.CanvasTexture {
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Classic weathered Philippine barangay court green outer apron
    ctx.fillStyle = '#336252';
    ctx.fillRect(0, 0, size, size);

    // Inner terracotta-red/dusty clay playing surface
    const pad = 76;
    ctx.fillStyle = '#8b463d';
    ctx.fillRect(pad, pad, size - pad * 2, size - pad * 2);

    // Weathered scuff grain
    for (let i = 0; i < 2400; i++) {
      const x = (i * 347.3) % size;
      const y = (i * 571.9) % size;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(20,14,18,0.08)';
      ctx.fillRect(x, y, 4, 4);
    }

    // Faded painted court lines (white & golden yellow)
    ctx.strokeStyle = 'rgba(242, 232, 206, 0.85)';
    ctx.lineWidth = 14;
    ctx.strokeRect(pad, pad, size - pad * 2, size - pad * 2);

    // Half-court dividing line
    ctx.beginPath();
    ctx.moveTo(size / 2, pad);
    ctx.lineTo(size / 2, size - pad);
    ctx.stroke();

    // Center circle painted golden yellow/blue barangay emblem
    ctx.fillStyle = '#325a82';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 118, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f2c14e';
    ctx.lineWidth = 14;
    ctx.stroke();

    // Inner basketball symbol lines
    ctx.strokeStyle = 'rgba(242, 232, 206, 0.72)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 62, 0, Math.PI * 2);
    ctx.stroke();

    // Left & right painted keys / free-throw arcs
    for (const side of [0, 1]) {
      const kx = side === 0 ? pad : size - pad - 210;
      ctx.fillStyle = '#325a82';
      ctx.fillRect(kx, size / 2 - 120, 210, 240);
      ctx.strokeStyle = 'rgba(242, 232, 206, 0.85)';
      ctx.lineWidth = 12;
      ctx.strokeRect(kx, size / 2 - 120, 210, 240);

      const arcX = side === 0 ? pad + 210 : size - pad - 210;
      ctx.beginPath();
      ctx.arc(arcX, size / 2, 110, side === 0 ? -Math.PI / 2 : Math.PI / 2, side === 0 ? Math.PI / 2 : -Math.PI / 2);
      ctx.stroke();

      // 3-point arc hint
      ctx.beginPath();
      ctx.arc(side === 0 ? pad + 35 : size - pad - 35, size / 2, 300, side === 0 ? -Math.PI * 0.42 : Math.PI * 0.58, side === 0 ? Math.PI * 0.42 : Math.PI * 1.42);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  private createCorrugatedTinTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#6c7076';
    ctx.fillRect(0, 0, size, size);

    // Corrugated vertical ribs
    for (let x = 0; x < size; x += 16) {
      const g = ctx.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0.0, '#44464b');
      g.addColorStop(0.4, '#8b8e93');
      g.addColorStop(0.85, '#595b60');
      g.addColorStop(1.0, '#3e4044');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 16, size);
    }

    // Heavy Manila tropical rust streaks
    for (let i = 0; i < 42; i++) {
      const rx = (i * 59) % size;
      const ry = (i * 73) % (size * 0.7);
      const rw = 8 + (i % 18);
      const rh = 38 + (i % 90);
      ctx.fillStyle = `rgba(${112 + (i % 34)}, ${52 + (i % 24)}, 30, ${0.26 + (i % 4) * 0.1})`;
      ctx.fillRect(rx, ry, rw, rh);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createRainbowAwningTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const colors = ['#c93c3c', '#e6b83f', '#3474b8', '#e6dcd0', '#3d8f58', '#d97636'];
    const stripeW = size / colors.length;
    for (let i = 0; i < colors.length; i++) {
      ctx.fillStyle = colors[i];
      ctx.fillRect(i * stripeW, 0, stripeW + 1, size);
    }
    // Weathered grime near front scalloped bottom
    const dirt = ctx.createLinearGradient(0, size * 0.65, 0, size);
    dirt.addColorStop(0, 'rgba(30,22,18,0)');
    dirt.addColorStop(1, 'rgba(30,22,18,0.42)');
    ctx.fillStyle = dirt;
    ctx.fillRect(0, size * 0.65, size, size * 0.35);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createSariSariFacadeTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Weathered painted wood/plywood front
    ctx.fillStyle = '#8b6f4e';
    ctx.fillRect(0, 0, w, h);

    // Lower concrete hollow-block base
    ctx.fillStyle = '#736d6a';
    ctx.fillRect(0, h * 0.66, w, h * 0.34);

    // Hanging snack sachet strips on both sides of the service window!
    const sachetColors = ['#df3f3a', '#f2bd37', '#3f8ad4', '#40a357', '#ea7b33', '#b34db3'];
    for (const startX of [48, 396]) {
      for (let col = 0; col < 3; col++) {
        for (let row = 0; row < 5; row++) {
          ctx.fillStyle = sachetColors[(col * 3 + row) % sachetColors.length];
          ctx.fillRect(startX + col * 24, 58 + row * 28, 19, 23);
          ctx.strokeStyle = 'rgba(0,0,0,0.4)';
          ctx.lineWidth = 2;
          ctx.strokeRect(startX + col * 24, 58 + row * 28, 19, 23);
        }
      }
    }

    // Dark recessed shop window
    ctx.fillStyle = '#1b161a';
    ctx.fillRect(136, 48, 240, 118);

    // Subtle colored jar silhouettes inside shelf
    for (let s = 0; s < 5; s++) {
      ctx.fillStyle = sachetColors[(s + 2) % sachetColors.length];
      ctx.fillRect(156 + s * 42, 74, 24, 30);
    }

    // Counter ledge
    ctx.fillStyle = '#5a432e';
    ctx.fillRect(126, 162, 260, 16);

    // Nailed diagonal & horizontal wooden planks boarding up the window!
    const drawPlank = (x: number, y: number, pw: number, ph: number, ang: number) => {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(ang);
      ctx.fillStyle = '#9c7143';
      ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
      ctx.strokeStyle = '#3b2615';
      ctx.lineWidth = 3;
      ctx.strokeRect(-pw / 2, -ph / 2, pw, ph);
      ctx.restore();
    };
    drawPlank(256, 78, 270, 20, -0.05);
    drawPlank(256, 116, 276, 22, 0.08);
    drawPlank(256, 146, 265, 19, -0.09);
    drawPlank(250, 108, 280, 18, 0.34);

    // Painted "SARI-SARI" header board
    ctx.fillStyle = '#c43e32';
    ctx.fillRect(116, 10, 280, 32);
    ctx.fillStyle = '#ffdf75';
    ctx.font = 'bold 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('TINDAHAN / SARI-SARI', 256, 33);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createJeepneySideTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Classic fiery Philippine jeepney red/orange/yellow/blue livery
    ctx.fillStyle = '#b9362d';
    ctx.fillRect(0, 0, w, h);

    // Yellow lower stripe + blue swoosh
    ctx.fillStyle = '#e7b132';
    ctx.fillRect(0, h * 0.56, w, h * 0.22);
    ctx.fillStyle = '#2d5fa3';
    ctx.fillRect(0, h * 0.72, w, h * 0.14);
    ctx.fillStyle = '#e9483b';
    ctx.fillRect(0, h * 0.86, w, h * 0.14);

    // Retro racing chevron stripes
    ctx.fillStyle = '#f2c14e';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.45);
    ctx.lineTo(w * 0.7, h * 0.62);
    ctx.lineTo(w, h * 0.44);
    ctx.lineTo(w, h * 0.52);
    ctx.lineTo(w * 0.7, h * 0.7);
    ctx.lineTo(0, h * 0.55);
    ctx.closePath();
    ctx.fill();

    // Passenger window cutouts along upper half
    ctx.fillStyle = '#1f232c';
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(108 + i * 94, 28, 78, 92);
      ctx.strokeStyle = '#d9d3c6';
      ctx.lineWidth = 4;
      ctx.strokeRect(108 + i * 94, 28, 78, 92);
    }

    // Small weathered signage
    ctx.fillStyle = '#fff5d4';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CUBAO - QUIAPO', w * 0.56, h * 0.69);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createWallTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;

    // Weathered Manila hollow-block concrete wall
    ctx.fillStyle = '#6f6968';
    ctx.fillRect(0, 0, w, h);

    // Hollow-block seams
    ctx.strokeStyle = 'rgba(22, 18, 22, 0.45)';
    ctx.lineWidth = 3;
    const rows = 6;
    const rowH = (h - 42) / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
      const offset = r % 2 === 0 ? 0 : 32;
      for (let x = offset; x < w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + rowH);
        ctx.stroke();
      }
    }

    // Tropical water stains streaking from top
    for (let i = 0; i < 18; i++) {
      const x = (i * 31) % w;
      const g = ctx.createLinearGradient(0, 0, 0, 120 + (i % 80));
      g.addColorStop(0, 'rgba(30, 34, 28, 0.44)');
      g.addColorStop(1, 'rgba(30, 34, 28, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, 14 + (i % 12), 180);
    }

    // Faded yellow/blue Barangay safety strip along base
    const stripeY = h - 42;
    ctx.fillStyle = '#252630';
    ctx.fillRect(0, stripeY, w, 42);
    ctx.fillStyle = '#d99e2b';
    for (let x = -42; x < w + 42; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, stripeY + 42);
      ctx.lineTo(x + 22, stripeY + 42);
      ctx.lineTo(x + 40, stripeY);
      ctx.lineTo(x + 18, stripeY);
      ctx.closePath();
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.repeat.set(9, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createStuccoTexture(base: string, stain: string): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);

    for (let i = 0; i < 16; i++) {
      const g = ctx.createLinearGradient(0, 0, 0, size);
      g.addColorStop(0, stain + '55');
      g.addColorStop(0.5, 'rgba(0,0,0,0)');
      g.addColorStop(1, stain + '77');
      ctx.fillStyle = g;
      ctx.fillRect((i * 23) % size, 0, 12 + (i % 10), size);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createJerseyBarrierTexture(): THREE.CanvasTexture {
    const w = 256;
    const h = 128;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#807d7c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#d49a28';
    for (let x = -64; x < w + 64; x += 48) {
      ctx.fillRect(x, 12, 24, 24);
    }
    ctx.fillStyle = '#1f2026';
    for (let x = -40; x < w + 64; x += 48) {
      ctx.fillRect(x, 12, 24, 24);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createCrateTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#9b7042';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = '#56391c';
    ctx.lineWidth = 8;
    for (let y = 0; y <= size; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(size, y);
      ctx.stroke();
    }

    ctx.lineWidth = 22;
    ctx.strokeStyle = '#7b542b';
    ctx.strokeRect(11, 11, size - 22, size - 22);
    ctx.beginPath();
    ctx.moveTo(20, 20);
    ctx.lineTo(size - 20, size - 20);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createHazardTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#1d1c22';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#c83135';
    for (let x = -size; x < size * 2; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, size);
      ctx.lineTo(x + 24, size);
      ctx.lineTo(x + size + 24, 0);
      ctx.lineTo(x + size, 0);
      ctx.closePath();
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createChainLinkTexture(): THREE.CanvasTexture {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, size, size);
    ctx.strokeStyle = '#9aa0a8';
    ctx.lineWidth = 3;
    const step = 16;
    for (let i = -size; i < size * 2; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(i + size, 0);
      ctx.lineTo(i, size);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createMistTexture(): THREE.CanvasTexture {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;
    const g = ctx.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(130, 198, 148, 0.55)');
    g.addColorStop(0.55, 'rgba(110, 178, 134, 0.25)');
    g.addColorStop(1, 'rgba(110, 178, 134, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private createBuildingWindowsTexture(rows: number, cols: number): THREE.CanvasTexture {
    const w = 256;
    const h = 512;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#262133';
    ctx.fillRect(0, 0, w, h);

    const cw = w / cols;
    const ch = h / rows;
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        const hash = (r * 37 + c * 17) % 11;
        if (hash < 4) {
          ctx.fillStyle = hash === 0 ? '#ffd77d' : '#ffab5e';
          ctx.fillRect(c * cw + cw * 0.24, r * ch + ch * 0.28, cw * 0.52, ch * 0.44);
        } else {
          ctx.fillStyle = '#171422';
          ctx.fillRect(c * cw + cw * 0.24, r * ch + ch * 0.28, cw * 0.52, ch * 0.44);
        }
      }
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ==================== STATIC COLLIDER HELPER ====================

  private addStaticBox(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    material: THREE.Material,
    options?: {
      rx?: number;
      ry?: number;
      rz?: number;
      castShadow?: boolean;
      receiveShadow?: boolean;
      isObstacle?: boolean;
      blocksSight?: boolean;
      isPlacementFloor?: boolean;
      isBlockingShot?: boolean;
    },
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.set(x, y, z);
    mesh.rotation.set(options?.rx ?? 0, options?.ry ?? 0, options?.rz ?? 0);
    mesh.castShadow = options?.castShadow ?? true;
    mesh.receiveShadow = options?.receiveShadow ?? true;
    this.group.add(mesh);

    if (options?.isBlockingShot !== false) {
      this.blockingMeshes.push(mesh);
    }
    if (options?.isPlacementFloor) {
      this.placementFloorMeshes.push(mesh);
    }

    const q = new THREE.Quaternion().setFromEuler(mesh.rotation);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
      .setTranslation(x, y, z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setCollisionGroups(this.worldCollisionGroups);
    this.world.createCollider(colliderDesc);

    if (options?.isObstacle) {
      this.obstacles.push({
        x,
        z,
        halfX: w / 2,
        halfZ: d / 2,
        height: h,
        blocksSight: options?.blocksSight ?? true,
      });
    }

    return mesh;
  }

  private registerSolidFootprint(
    x: number,
    z: number,
    w: number,
    h: number,
    d: number,
    blocksSight = true,
  ): void {
    const colliderDesc = RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
      .setTranslation(x, h / 2, z)
      .setCollisionGroups(this.worldCollisionGroups);
    this.world.createCollider(colliderDesc);

    this.obstacles.push({
      x,
      z,
      halfX: w / 2,
      halfZ: d / 2,
      height: h,
      blocksSight,
    });
  }

  // ==================== WORLD CONSTRUCTION ====================

  private buildSkyAndAtmosphere(): void {
    // 1. Manila twilight sunset sky dome with clouds & glowing crescent moon
    const skyGeo = new THREE.SphereGeometry(210, 40, 24);
    const skyMat = new THREE.MeshBasicMaterial({
      map: this.createTwilightSkyTexture(),
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    const skyMesh = new THREE.Mesh(skyGeo, skyMat);
    skyMesh.name = 'manila_sky_dome';
    this.group.add(skyMesh);

    // 2. Twilight lighting: purple-lavender sky bounce + warm burnt-orange sunset key light + subtle eerie green alley bounce
    const hemiLight = new THREE.HemisphereLight(0xc299d4, 0x3b493f, 1.18);
    this.group.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xffa96b, 2.05);
    sunLight.position.set(-48, 34, -36);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 175;
    const d = 62;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.035;
    this.group.add(sunLight);

    // Cool moonlight rim from opposite high side for crisp character readability
    const moonRim = new THREE.DirectionalLight(0x88b4ff, 0.58);
    moonRim.position.set(42, 46, 38);
    this.group.add(moonRim);
  }

  private buildGroundAndStreets(): void {
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.createManilaGroundTexture(),
      roughness: 0.9,
      metalness: 0.05,
    });
    const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_SIZE, ARENA_SIZE), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    floorMesh.name = 'arena_floor';
    this.group.add(floorMesh);

    this.placementFloorMeshes.push(floorMesh);
    this.blockingMeshes.push(floorMesh);

    // Slight decorative raised sidewalks along inner plaza corners (non-blocking visual trim, y = 0.04)
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x8b8682, roughness: 0.92 });
    const curbSpots: Array<[number, number, number, number]> = [
      [0, -14.7, 29.6, 0.45],
      [0, 14.7, 29.6, 0.45],
      [-14.7, 0, 0.45, 29.6],
      [14.7, 0, 0.45, 29.6],
    ];
    for (const [cx, cz, cw, cd] of curbSpots) {
      const curb = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.08, cd), curbMat);
      curb.position.set(cx, 0.04, cz);
      curb.receiveShadow = true;
      this.group.add(curb);
    }

    // Thick static ground collider with top surface strictly at y = 0
    const groundCollider = RAPIER.ColliderDesc.cuboid(ARENA_HALF + 4, 0.5, ARENA_HALF + 4)
      .setTranslation(0, -0.5, 0)
      .setCollisionGroups(this.worldCollisionGroups);
    this.world.createCollider(groundCollider);
  }

  private buildPerimeterWalls(): void {
    const wallMat = new THREE.MeshStandardMaterial({
      map: this.createWallTexture(),
      roughness: 0.88,
      metalness: 0.08,
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: 0x3b383d,
      roughness: 0.82,
      metalness: 0.16,
    });

    const wallH = 5.6;
    const wallT = 1.6;
    const span = ARENA_SIZE + wallT * 2;
    const offset = ARENA_HALF + wallT / 2;

    this.addStaticBox(span, wallH, wallT, 0, wallH / 2, -offset, wallMat);
    this.addStaticBox(span, wallH, wallT, 0, wallH / 2, offset, wallMat);
    this.addStaticBox(wallT, wallH, ARENA_SIZE, -offset, wallH / 2, 0, wallMat);
    this.addStaticBox(wallT, wallH, ARENA_SIZE, offset, wallH / 2, 0, wallMat);

    // Concrete coping cap
    const capH = 0.36;
    const capW = wallT + 0.45;
    const capCoords: Array<[number, number, number, number]> = [
      [span + 0.4, capW, 0, -offset],
      [span + 0.4, capW, 0, offset],
      [capW, ARENA_SIZE + 0.4, -offset, 0],
      [capW, ARENA_SIZE + 0.4, offset, 0],
    ];
    for (const [cw, cd, cx, cz] of capCoords) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(cw, capH, cd), capMat);
      cap.position.set(cx, wallH + capH / 2, cz);
      cap.castShadow = true;
      cap.receiveShadow = true;
      this.group.add(cap);
    }

    // Pilaster ribs along perimeter
    for (const pos of [-38, -24, -12, 0, 12, 24, 38]) {
      for (const side of [-1, 1]) {
        const rz = new THREE.Mesh(new THREE.BoxGeometry(1.1, wallH, 0.7), capMat);
        rz.position.set(pos, wallH / 2, side * (ARENA_HALF + 0.05));
        rz.castShadow = true;
        this.group.add(rz);

        const rx = new THREE.Mesh(new THREE.BoxGeometry(0.7, wallH, 1.1), capMat);
        rx.position.set(side * (ARENA_HALF + 0.05), wallH / 2, pos);
        rx.castShadow = true;
        this.group.add(rx);
      }
    }
  }

  private buildBarangayCoveredCourt(): void {
    const deckSize = PLATFORM_HALF * 2;
    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x6b6867,
      roughness: 0.86,
      metalness: 0.06,
    });
    const courtTopMat = new THREE.MeshStandardMaterial({
      map: this.createBasketballCourtTexture(),
      roughness: 0.84,
      metalness: 0.05,
    });
    const trimMat = new THREE.MeshStandardMaterial({
      color: 0xe6ad2e,
      roughness: 0.74,
      metalness: 0.12,
    });
    const rampMat = new THREE.MeshStandardMaterial({
      color: 0x5c5b60,
      roughness: 0.88,
      metalness: 0.08,
    });

    // Central raised deck (x:0, z:0 so ZombieManager ramp routing treats it cleanly!)
    this.addStaticBox(deckSize, PLATFORM_HEIGHT, deckSize, 0, PLATFORM_HEIGHT / 2, 0, deckMat, {
      isPlacementFloor: true,
      isObstacle: true,
      blocksSight: false,
    });

    // Painted Barangay basketball court top overlay
    const courtTop = new THREE.Mesh(new THREE.PlaneGeometry(deckSize - 0.18, deckSize - 0.18), courtTopMat);
    courtTop.rotation.x = -Math.PI / 2;
    courtTop.position.y = PLATFORM_HEIGHT + 0.015;
    courtTop.receiveShadow = true;
    this.group.add(courtTop);

    // Yellow safety edge trim around deck perimeter
    const trimOffsets: Array<[number, number, number, number]> = [
      [deckSize + 0.12, 0.28, 0, PLATFORM_HALF],
      [deckSize + 0.12, 0.28, 0, -PLATFORM_HALF],
      [0.28, deckSize + 0.12, PLATFORM_HALF, 0],
      [0.28, deckSize + 0.12, -PLATFORM_HALF, 0],
    ];
    for (const [tw, td, tx, tz] of trimOffsets) {
      const trim = new THREE.Mesh(new THREE.BoxGeometry(tw, 0.16, td), trimMat);
      trim.position.set(tx, PLATFORM_HEIGHT - 0.07, tz);
      this.group.add(trim);
    }

    // 4 wide smooth concrete ramps connecting floor y=0 to deck y=1.5
    const rampLen = Math.hypot(RAMP_RUN, PLATFORM_HEIGHT);
    const theta = Math.atan2(PLATFORM_HEIGHT, RAMP_RUN);
    const thickness = 0.34;
    const halfT = thickness / 2;
    const ny = Math.cos(theta);
    const nz = Math.sin(theta);
    const midDist = PLATFORM_HALF + RAMP_RUN / 2;

    this.addStaticBox(RAMP_WIDTH, thickness, rampLen, 0, PLATFORM_HEIGHT / 2 - ny * halfT, midDist - nz * halfT, rampMat, { rx: theta });
    this.addStaticBox(RAMP_WIDTH, thickness, rampLen, 0, PLATFORM_HEIGHT / 2 - ny * halfT, -(midDist - nz * halfT), rampMat, { rx: -theta });
    this.addStaticBox(rampLen, thickness, RAMP_WIDTH, midDist - nz * halfT, PLATFORM_HEIGHT / 2 - ny * halfT, 0, rampMat, { rz: -theta });
    this.addStaticBox(rampLen, thickness, RAMP_WIDTH, -(midDist - nz * halfT), PLATFORM_HEIGHT / 2 - ny * halfT, 0, rampMat, { rz: theta });

    this.rampEntrances.push(
      new THREE.Vector3(0, 0, RAMP_END + 1.0),
      new THREE.Vector3(0, 0, -(RAMP_END + 1.0)),
      new THREE.Vector3(RAMP_END + 1.0, 0, 0),
      new THREE.Vector3(-(RAMP_END + 1.0), 0, 0),
    );

    // Tall rusted steel truss columns at the 4 corners of the covered court
    const colPos = PLATFORM_HALF - 0.35;
    const colH = 6.7; // extends from y=1.5 to y=8.2
    const eaveY = PLATFORM_HEIGHT + colH; // 8.2m
    const ridgeY = eaveY + 2.35; // 10.55m

    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * colPos;
        const cz = sz * colPos;
        const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.9, 0.75), this.weatheredConcreteMat);
        plinth.position.set(cx, PLATFORM_HEIGHT + 0.45, cz);
        plinth.castShadow = true;
        this.group.add(plinth);

        const col = new THREE.Mesh(new THREE.BoxGeometry(0.36, colH, 0.36), this.darkSteelMat);
        col.position.set(cx, PLATFORM_HEIGHT + colH / 2, cz);
        col.castShadow = true;
        this.group.add(col);
        this.blockingMeshes.push(col);
      }
    }

    // Horizontal steel trusses with diagonal bracing around all 4 eaves (signature look from illustration!)
    const buildTrussSpan = (x1: number, z1: number, x2: number, z2: number, yBottom: number, h: number) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const ang = Math.atan2(dx, dz);
      const tg = new THREE.Group();
      tg.position.set((x1 + x2) / 2, yBottom, (z1 + z2) / 2);
      tg.rotation.y = ang;

      const chordGeo = new THREE.BoxGeometry(0.22, 0.22, len);
      const bot = new THREE.Mesh(chordGeo, this.darkSteelMat);
      bot.castShadow = true;
      tg.add(bot);
      const top = new THREE.Mesh(chordGeo, this.darkSteelMat);
      top.position.y = h;
      top.castShadow = true;
      tg.add(top);

      const segs = 8;
      const segLen = len / segs;
      const diagLen = Math.hypot(segLen, h);
      for (let i = 0; i <= segs; i++) {
        const zPos = -len / 2 + i * segLen;
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, h, 0.12), this.darkSteelMat);
        post.position.set(0, h / 2, zPos);
        tg.add(post);

        if (i < segs) {
          const diag = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, diagLen), this.darkSteelMat);
          diag.position.set(0, h / 2, zPos + segLen / 2);
          diag.rotation.x = (i % 2 === 0 ? 1 : -1) * Math.atan2(h, segLen);
          tg.add(diag);
        }
      }
      this.group.add(tg);
    };

    const trussBottom = eaveY - 1.15;
    buildTrussSpan(-colPos, -colPos, colPos, -colPos, trussBottom, 1.15);
    buildTrussSpan(-colPos, colPos, colPos, colPos, trussBottom, 1.15);
    buildTrussSpan(-colPos, -colPos, -colPos, colPos, trussBottom, 1.15);
    buildTrussSpan(colPos, -colPos, colPos, colPos, trussBottom, 1.15);

    // Pitched corrugated rusty tin roof (ridge runs along X-axis so both +/-X gable ends show classic Barangay court peak!)
    const roofHalfX = PLATFORM_HALF + 1.35; // 8.15m
    const roofSlopeRun = PLATFORM_HALF + 1.45; // 8.25m
    const rise = ridgeY - eaveY;
    const slopeLen = Math.hypot(roofSlopeRun, rise);
    const roofAngle = Math.atan2(rise, roofSlopeRun);

    for (const side of [-1, 1]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(roofHalfX * 2, 0.14, slopeLen), this.rustyTinMat);
      panel.position.set(0, eaveY + rise / 2, side * (roofSlopeRun / 2));
      panel.rotation.x = side * roofAngle;
      panel.castShadow = true;
      panel.receiveShadow = true;
      this.group.add(panel);
    }

    // Ridge beam cap
    const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(roofHalfX * 2 + 0.2, 0.28, 0.45), this.darkSteelMat);
    ridgeBeam.position.set(0, ridgeY + 0.08, 0);
    this.group.add(ridgeBeam);

    // Gable truss bars at x = ±colPos
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const rafter = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, Math.hypot(colPos, rise)), this.darkSteelMat);
        rafter.position.set(sx * colPos, eaveY + rise / 2, sz * (colPos / 2));
        rafter.rotation.x = sz * Math.atan2(rise, colPos);
        this.group.add(rafter);
      }
      const centerKing = new THREE.Mesh(new THREE.BoxGeometry(0.16, rise, 0.16), this.darkSteelMat);
      centerKing.position.set(sx * colPos, eaveY + rise / 2, 0);
      this.group.add(centerKing);
    }

    // 2 Overhead Hanging Basketball Hoops (zero floor poles blocking ramps!)
    const boardMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d5, roughness: 0.65 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xc93b2d, roughness: 0.6 });
    const rimOrangeMat = new THREE.MeshStandardMaterial({ color: 0xe86122, roughness: 0.45, metalness: 0.4 });
    const netMat = new THREE.MeshBasicMaterial({ color: 0xecebe6, wireframe: true });

    for (const sx of [-1, 1]) {
      const hg = new THREE.Group();
      hg.position.set(sx * (PLATFORM_HALF - 0.8), 0, 0);
      hg.rotation.y = sx === -1 ? Math.PI / 2 : -Math.PI / 2; // faces center court!

      // Twin steel drop hanger struts descending from roof truss (anchored straight up to truss)
      for (const dx of [-0.65, 0.65]) {
        const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.75, 6), this.darkSteelMat);
        hanger.position.set(dx, 6.25, -0.15);
        hg.add(hanger);
      }
      // Back anchor brace tying hanger neatly to end truss
      const brace = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.14, 0.5), this.darkSteelMat);
      brace.position.set(0, 7.12, -0.35);
      hg.add(brace);
      // Backboard (overhead bottom at y = 4.5m => total player head clearance!)
      const board = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.25, 0.1), boardMat);
      board.position.set(0, 5.15, 0);
      board.castShadow = true;
      hg.add(board);

      const border = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.08, 0.12), redMat);
      border.position.set(0, 4.55, 0);
      hg.add(border);

      const shooterBox = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.12), redMat);
      shooterBox.position.set(0, 4.92, 0.01);
      hg.add(shooterBox);

      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.032, 8, 16), rimOrangeMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.set(0, 4.72, 0.36);
      hg.add(rim);

      const net = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.16, 0.45, 10, 2, true), netMat);
      net.position.set(0, 4.48, 0.36);
      hg.add(net);

      this.group.add(hg);
    }

    // Chain-link fence corner segments flanking the 4 wide ramp openings
    const fenceH = 2.0;
    const fenceLen = 3.2;
    const fenceOffset = PLATFORM_HALF - 0.15;
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        const fx = end * (PLATFORM_HALF - fenceLen / 2 - 0.4);
        const fz = side * fenceOffset;
        const panelZ = new THREE.Mesh(new THREE.PlaneGeometry(fenceLen, fenceH), this.chainLinkMat);
        panelZ.position.set(fx, PLATFORM_HEIGHT + fenceH / 2, fz);
        this.group.add(panelZ);

        const panelX = new THREE.Mesh(new THREE.PlaneGeometry(fenceLen, fenceH), this.chainLinkMat);
        panelX.rotation.y = Math.PI / 2;
        panelX.position.set(side * fenceOffset, PLATFORM_HEIGHT + fenceH / 2, fx);
        this.group.add(panelX);
      }
    }

    // 2 Warm suspended barangay court sodium lights under the roof ridge
    for (const lx of [-2.8, 2.8]) {
      const fixture = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.48, 0.35, 8), this.darkSteelMat);
      fixture.position.set(lx, 7.6, 0);
      this.group.add(fixture);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), this.lampBulbMat);
      bulb.position.set(lx, 7.38, 0);
      this.group.add(bulb);

      const courtLight = new THREE.PointLight(0xffb866, 9.5, 22, 1.35);
      courtLight.position.set(lx, 7.1, 0);
      this.group.add(courtLight);
    }
  }

  private buildJeepneys(): void {
    const sideTex = this.createJeepneySideTexture();
    const sideMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 0.45, metalness: 0.25 });
    const redBodyMat = new THREE.MeshStandardMaterial({ color: 0xb9362d, roughness: 0.45, metalness: 0.28 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xe7b132, roughness: 0.55, metalness: 0.2 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd8dce0, roughness: 0.22, metalness: 0.86 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x1d2633, roughness: 0.15, metalness: 0.5 });
    const headlightMat = new THREE.MeshStandardMaterial({
      color: 0xfff5bf,
      emissive: 0xffd066,
      emissiveIntensity: 2.6,
      roughness: 0.2,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffe296,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // Axis-aligned jeepney placements along street curbs so collider & visual match 100%
    const configs: Array<{ x: number; z: number; rotY: number }> = [
      { x: -20.5, z: -24.2, rotY: Math.PI / 2 },  // Hero jeepney parked in front of NW Sari-Sari store!
      { x: 20.5, z: 24.2, rotY: -Math.PI / 2 },   // SE curb facing west
      { x: 24.2, z: -18.5, rotY: 0 },             // East avenue facing south
      { x: -24.2, z: 18.5, rotY: Math.PI },       // West avenue facing north
    ];

    for (const cfg of configs) {
      const g = new THREE.Group();
      g.position.set(cfg.x, 0, cfg.z);
      g.rotation.y = cfg.rotY;

      // Rear passenger cabin body (local width=2.25, length=5.3, front at +Z)
      const cabin = new THREE.Mesh(
        new THREE.BoxGeometry(2.2, 1.55, 3.85),
        [sideMat, sideMat, roofMat, redBodyMat, redBodyMat, redBodyMat],
      );
      cabin.position.set(0, 1.25, -0.65);
      cabin.castShadow = true;
      cabin.receiveShadow = true;
      g.add(cabin);
      this.blockingMeshes.push(cabin);

      // Sloped steel passenger roof + chrome rack rails
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.14, 4.1), roofMat);
      roof.position.set(0, 2.08, -0.55);
      roof.castShadow = true;
      g.add(roof);
      for (const rx of [-0.95, 0.95]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.16, 3.6), chromeMat);
        rail.position.set(rx, 2.22, -0.6);
        g.add(rail);
      }

      // Signboard above windshield ("CUBAO / QUIAPO")
      const signBoard = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.32, 0.1), roofMat);
      signBoard.position.set(0, 2.22, 1.48);
      g.add(signBoard);

      // Windshield
      const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.96, 0.65, 0.12), glassMat);
      windshield.position.set(0, 1.66, 1.25);
      windshield.rotation.x = -0.22;
      g.add(windshield);

      // Iconic extended Jeepney engine hood + chrome side trim
      const hood = new THREE.Mesh(new THREE.BoxGeometry(1.98, 0.92, 1.45), redBodyMat);
      hood.position.set(0, 0.92, 1.9);
      hood.castShadow = true;
      hood.receiveShadow = true;
      g.add(hood);
      this.blockingMeshes.push(hood);

      // Front fenders over wheels
      for (const fx of [-1.05, 1.05]) {
        const fender = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.45, 1.35), roofMat);
        fender.position.set(fx, 0.68, 1.9);
        g.add(fender);
      }

      // Classic chrome vertical-slat grille
      const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.62, 0.12), chromeMat);
      grilleFrame.position.set(0, 0.88, 2.64);
      g.add(grilleFrame);
      for (let s = -0.4; s <= 0.41; s += 0.16) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.5, 0.16), this.darkSteelMat);
        slat.position.set(s, 0.88, 2.66);
        g.add(slat);
      }

      // Double-tube stainless steel bullbar bumper
      for (const by of [0.46, 0.72]) {
        const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 2.38, 8), chromeMat);
        bar.rotation.z = Math.PI / 2;
        bar.position.set(0, by, 2.74);
        g.add(bar);
      }

      // Glowing twin headlights + warm soft ground headlight cone
      for (const hx of [-0.78, 0.78]) {
        const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.18, 12), chromeMat);
        housing.rotation.x = Math.PI / 2;
        housing.position.set(hx, 0.92, 2.66);
        g.add(housing);

        const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.16, 12), headlightMat);
        bulb.position.set(hx, 0.92, 2.76);
        g.add(bulb);
      }

      const groundCone = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 5.8), beamMat);
      groundCone.rotation.x = -Math.PI / 2;
      groundCone.position.set(0, 0.03, 5.5);
      g.add(groundCone);

      // Chrome horse hood ornament silhouette!
      const horse = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.22, 0.34), chromeMat);
      horse.position.set(0, 1.48, 2.48);
      g.add(horse);

      // 4 rubber wheels with rusted rims
      const wheelCoords: Array<[number, number]> = [
        [-1.08, 1.85], [1.08, 1.85],
        [-1.08, -1.55], [1.08, -1.55],
      ];
      for (const [wx, wz] of wheelCoords) {
        const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.34, 14), this.tireMat);
        tire.rotation.z = Math.PI / 2;
        tire.position.set(wx, 0.45, wz);
        tire.castShadow = true;
        g.add(tire);

        const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.36, 10), this.rimMat);
        rim.rotation.z = Math.PI / 2;
        rim.position.set(wx, 0.45, wz);
        g.add(rim);
      }

      this.group.add(g);

      // Axis-aligned collision box matched to rotation
      const rotated = Math.abs(Math.sin(cfg.rotY)) > 0.5;
      const bw = rotated ? 5.5 : 2.35;
      const bd = rotated ? 2.35 : 5.5;
      this.registerSolidFootprint(cfg.x, cfg.z, bw, 2.25, bd, true);
    }
  }

  private buildSariSariStores(): void {
    const stores: Array<{ x: number; z: number; rotY: number }> = [
      { x: -20.5, z: -33.2, rotY: 0 },       // Hero Sari-Sari Store behind Jeepney A!
      { x: 20.5, z: -33.2, rotY: 0 },        // NE Sari-Sari Store
      { x: -20.5, z: 33.2, rotY: Math.PI },  // SW Sari-Sari Store
      { x: 20.5, z: 33.2, rotY: Math.PI },   // SE Sari-Sari Store
    ];

    const greenCrateMat = new THREE.MeshStandardMaterial({ color: 0x3b7844, roughness: 0.72 });
    const redCrateMat = new THREE.MeshStandardMaterial({ color: 0xa63932, roughness: 0.72 });

    for (const s of stores) {
      const g = new THREE.Group();
      g.position.set(s.x, 0, s.z);
      g.rotation.y = s.rotY;

      // Main boarded-up tin/wood store building (6.8m wide x 4.4m deep x 3.6m tall)
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(6.8, 3.6, 4.4),
        [this.rustyTinMat, this.rustyTinMat, this.rustyTinMat, this.weatheredConcreteMat, this.sariFacadeMat, this.rustyTinMat],
      );
      body.position.set(0, 1.8, 0);
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      this.blockingMeshes.push(body);

      // 3D nailed wooden planks boarding up the window for extra depth
      const plankConfigs: Array<[number, number, number, number]> = [
        [0, 1.95, 2.25, -0.06],
        [0, 1.56, 2.25, 0.08],
        [-0.08, 1.76, 2.29, 0.34],
      ];
      for (const [px, py, pz, rz] of plankConfigs) {
        const plank = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.2, 0.06), this.woodPlankMat);
        plank.position.set(px, py, pz);
        plank.rotation.z = rz;
        g.add(plank);
      }

      // Sloped corrugated roof overhang
      const roof = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.16, 5.4), this.rustyTinMat);
      roof.position.set(0, 3.78, 0.25);
      roof.rotation.x = 0.14;
      roof.castShadow = true;
      g.add(roof);

      // Iconic colorful rainbow-striped Filipino awning shading the front window
      const awning = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.08, 1.95), this.awningMat);
      awning.position.set(0, 2.55, 2.95);
      awning.rotation.x = 0.36;
      awning.castShadow = true;
      g.add(awning);

      // Side corrugated lean-to storage shed
      const shed = new THREE.Mesh(new THREE.BoxGeometry(2.3, 2.5, 3.6), this.rustyTinMat);
      shed.position.set(-4.5, 1.25, -0.3);
      shed.castShadow = true;
      shed.receiveShadow = true;
      g.add(shed);
      this.blockingMeshes.push(shed);

      // Stacked green & red plastic soda bottle crates beside counter
      const crates: Array<[number, number, number, THREE.MeshStandardMaterial]> = [
        [2.6, 0.32, 2.55, greenCrateMat],
        [2.6, 0.96, 2.55, greenCrateMat],
        [1.85, 0.32, 2.55, redCrateMat],
      ];
      for (const [cx, cy, cz, mat] of crates) {
        const cm = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.62, 0.56), mat);
        cm.position.set(cx, cy, cz);
        cm.castShadow = true;
        g.add(cm);
      }

      this.group.add(g);

      // Register clean solid collider covering main store + lean-to shed
      const shedWorldX = s.x + Math.cos(s.rotY) * -1.1;
      this.registerSolidFootprint(shedWorldX, s.z, 9.0, 3.8, 4.8, true);
    }
  }

  private buildTanodOutposts(): void {
    const windowBarMat = new THREE.MeshStandardMaterial({ color: 0x1e2028, roughness: 0.7 });
    const outposts: Array<{ x: number; z: number; rotY: number }> = [
      { x: 33.5, z: -9.5, rotY: -Math.PI / 2 },
      { x: -33.5, z: 9.5, rotY: Math.PI / 2 },
      { x: 33.5, z: 19.5, rotY: -Math.PI / 2 },
      { x: -33.5, z: -19.5, rotY: Math.PI / 2 },
    ];

    for (const o of outposts) {
      const g = new THREE.Group();
      g.position.set(o.x, 0, o.z);
      g.rotation.y = o.rotY;

      // Cream weathered concrete booth
      const booth = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.85, 3.0), this.tanodWallMat);
      booth.position.set(0, 1.425, 0);
      booth.castShadow = true;
      booth.receiveShadow = true;
      g.add(booth);
      this.blockingMeshes.push(booth);

      // Corrugated rusty tin roof cap overhang
      const roof = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.16, 3.8), this.rustyTinMat);
      roof.position.set(0, 2.96, 0.1);
      roof.rotation.x = 0.08;
      roof.castShadow = true;
      g.add(roof);

      // Barred front & side dark guardhouse windows
      const winFront = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.05, 0.12), windowBarMat);
      winFront.position.set(0, 1.8, 1.48);
      g.add(winFront);
      for (let bx = -0.5; bx <= 0.51; bx += 0.25) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 1.05, 0.16), this.darkSteelMat);
        bar.position.set(bx, 1.8, 1.5);
        g.add(bar);
      }

      const winSide = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.05, 1.25), windowBarMat);
      winSide.position.set(1.68, 1.8, 0);
      g.add(winSide);

      // Barangay Tanod yellow band trim near base
      const band = new THREE.Mesh(
        new THREE.BoxGeometry(3.48, 0.42, 3.08),
        new THREE.MeshStandardMaterial({ color: 0x3b4d68, roughness: 0.85 }),
      );
      band.position.set(0, 0.21, 0);
      g.add(band);

      this.group.add(g);

      const rotated = Math.abs(Math.sin(o.rotY)) > 0.5;
      this.registerSolidFootprint(o.x, o.z, rotated ? 3.2 : 3.6, 3.0, rotated ? 3.6 : 3.2, true);
    }
  }

  private buildJunkyardCluster(x: number, z: number, rotY = 0): void {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = rotY;

    // Rusty corrugated *yero* tin barricade backdrop walls (signature cover prop!)
    for (let i = 0; i < 3; i++) {
      const sheet = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.05, 0.1), this.rustyTinMat);
      sheet.position.set(-1.5 + i * 1.48, 1.02, -0.75 + (i % 2) * 0.12);
      sheet.rotation.y = (i - 1) * 0.12;
      sheet.rotation.z = (i === 1 ? 0.06 : -0.05);
      sheet.castShadow = true;
      sheet.receiveShadow = true;
      g.add(sheet);
      this.blockingMeshes.push(sheet);
    }

    // Stacked rubber tires
    const tireStack = (tx: number, tz: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const tire = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.16, 8, 14), this.tireMat);
        tire.rotation.x = Math.PI / 2;
        tire.position.set(tx + (i % 2) * 0.05, 0.16 + i * 0.29, tz);
        tire.castShadow = true;
        tire.receiveShadow = true;
        g.add(tire);
      }
    };
    tireStack(-0.95, 0.2, 3);
    tireStack(-0.15, 0.55, 2);

    // Wooden supply crates
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 1.15), this.crateMat);
    c1.position.set(0.85, 0.575, 0.25);
    c1.castShadow = true;
    c1.receiveShadow = true;
    g.add(c1);
    this.blockingMeshes.push(c1);

    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.88, 0.88), this.crateMat);
    c2.position.set(-1.75, 0.44, 0.3);
    c2.castShadow = true;
    g.add(c2);

    // Sandbag pile
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3 - row; col++) {
        const bag = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.24, 0.42), this.sandbagMat);
        bag.position.set(1.78 + col * 0.58 + row * 0.25, 0.12 + row * 0.22, 0.42);
        bag.castShadow = true;
        g.add(bag);
      }
    }

    // Rusted red-brown oil drum
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 1.15, 12), this.drumMat);
    drum.position.set(2.35, 0.575, -0.15);
    drum.castShadow = true;
    drum.receiveShadow = true;
    g.add(drum);
    this.blockingMeshes.push(drum);

    this.group.add(g);

    const rotated = Math.abs(Math.sin(rotY)) > 0.5;
    this.registerSolidFootprint(x, z, rotated ? 2.1 : 5.2, 2.0, rotated ? 5.2 : 2.1, true);
  }

  private buildStreetCoverAndJunkyards(): void {
    // 1. 8 Junkyard cover clusters flanking the Barangay Plaza streets (matches reference illustration!)
    const junkyardSpots: Array<[number, number, number]> = [
      [-9.2, -20.6, 0],
      [9.2, -20.6, 0],
      [-9.2, 20.6, Math.PI],
      [9.2, 20.6, Math.PI],
      [-20.6, -9.2, Math.PI / 2],
      [20.6, -9.2, -Math.PI / 2],
      [-20.6, 9.2, Math.PI / 2],
      [20.6, 9.2, -Math.PI / 2],
    ];
    for (const [jx, jz, rot] of junkyardSpots) {
      this.buildJunkyardCluster(jx, jz, rot);
    }

    // 2. 4 Low concrete jersey barriers directly guarding the 4 court ramp avenues (shoot over / vault!)
    const barriers: Array<[number, number, number, number]> = [
      [0, -16.8, 4.6, 1.05],
      [0, 16.8, 4.6, 1.05],
      [-16.8, 0, 1.05, 4.6],
      [16.8, 0, 1.05, 4.6],
      // Outer avenue roadblocks!
      [0, -37.5, 5.2, 1.15],
      [0, 37.5, 5.2, 1.15],
      [-37.5, 0, 1.15, 5.2],
      [37.5, 0, 1.15, 5.2],
    ];
    for (const [bx, bz, bw, bd] of barriers) {
      this.addStaticBox(bw, 1.15, bd, bx, 0.575, bz, this.barrierMat, {
        isObstacle: true,
        blocksSight: false,
      });
    }

    // 3. Tactical Plaza Corner Crate + Tire + Drum clusters (for kiting & looping around central court!)
    const cornerClusters: Array<[number, number]> = [
      [11.5, 11.5], [-11.5, 11.5], [11.5, -11.5], [-11.5, -11.5],
      [27.5, 27.5], [-27.5, 27.5], [27.5, -27.5], [-27.5, -27.5],
      [11.5, 36.5], [-11.5, 36.5], [11.5, -36.5], [-11.5, -36.5],
      [36.5, 11.5], [-36.5, 11.5], [36.5, -11.5], [-36.5, -11.5],
    ];
    for (let i = 0; i < cornerClusters.length; i++) {
      const [cx, cz] = cornerClusters[i];
      if (i % 2 === 0) {
        this.addStaticBox(1.65, 1.55, 1.65, cx, 0.775, cz, this.crateMat, {
          isObstacle: true,
          blocksSight: true,
        });
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 1.18, 12), this.drumMat);
        drum.position.set(cx + 1.25, 0.59, cz + 0.15);
        drum.castShadow = true;
        this.group.add(drum);
      } else {
        // Double wooden crate step-up cover
        this.addStaticBox(1.9, 1.25, 1.45, cx, 0.625, cz, this.crateMat, {
          isObstacle: true,
          blocksSight: false,
        });
        const t = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.16, 8, 12), this.tireMat);
        t.rotation.x = Math.PI / 2;
        t.position.set(cx - 1.35, 0.16, cz + 0.2);
        this.group.add(t);
      }
    }

    // 4. Outer alley cargo/yero barricades (gives players tons of cover when retreating toward outer rim!)
    const outerWalls: Array<[number, number, number, number]> = [
      [-31, -39, 4.6, 1.2],
      [31, -39, 4.6, 1.2],
      [-31, 39, 4.6, 1.2],
      [31, 39, 4.6, 1.2],
      [-41, -24, 1.2, 4.6],
      [41, -24, 1.2, 4.6],
      [-41, 24, 1.2, 4.6],
      [41, 24, 1.2, 4.6],
    ];
    for (const [wx, wz, ww, wd] of outerWalls) {
      this.addStaticBox(ww, 1.85, wd, wx, 0.925, wz, this.rustyTinMat, {
        isObstacle: true,
        blocksSight: true,
      });
    }
  }

  private buildUtilityPolesAndPowerLines(): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x6f6b69, roughness: 0.9 });
    const transformerMat = new THREE.MeshStandardMaterial({ color: 0x5c6067, roughness: 0.6, metalness: 0.45 });

    // Concrete Manila utility poles along curbs (spaced neatly for crisscrossing catenary cables!)
    const poles: Array<[number, number, boolean, number]> = [
      [-14.2, -27.2, true, 0],
      [14.2, -27.2, true, 0],
      [-14.2, 27.2, true, Math.PI],
      [14.2, 27.2, true, Math.PI],
      [-27.2, -14.2, false, Math.PI / 2],
      [27.2, -14.2, false, -Math.PI / 2],
      [-27.2, 14.2, false, Math.PI / 2],
      [27.2, 14.2, false, -Math.PI / 2],
      [-43.5, -14.2, false, Math.PI / 2],
      [43.5, -14.2, false, -Math.PI / 2],
      [-43.5, 14.2, false, Math.PI / 2],
      [43.5, 14.2, false, -Math.PI / 2],
    ];

    const poleTops: THREE.Vector3[] = [];
    for (let i = 0; i < poles.length; i++) {
      const [px, pz, hasTransformers, facing] = poles[i];
      const pg = new THREE.Group();
      pg.position.set(px, 0, pz);
      pg.rotation.y = facing;

      const poleH = 11.4;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, poleH, 8), poleMat);
      pole.position.y = poleH / 2;
      pole.castShadow = true;
      pg.add(pole);

      // Crossarm near top
      const arm = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.18), this.darkSteelMat);
      arm.position.y = 10.6;
      pg.add(arm);

      // Twin cylindrical utility transformers on hero poles!
      if (hasTransformers) {
        for (const tx of [-0.68, 0.68]) {
          const xf = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 1.05, 10), transformerMat);
          xf.position.set(tx, 8.75, 0.22);
          pg.add(xf);
        }
      }

      // Gooseneck Manila sodium streetlamp
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6), this.darkSteelMat);
      neck.rotation.x = Math.PI / 2 - 0.32;
      neck.position.set(0, 9.65, 1.05);
      pg.add(neck);

      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.9), this.darkSteelMat);
      hood.position.set(0, 9.95, 2.02);
      pg.add(hood);

      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 8), this.lampBulbMat);
      bulb.position.set(0, 9.8, 2.02);
      pg.add(bulb);

      // Warm amber streetlamp PointLights on the 4 central hero intersection poles!
      if (i < 4) {
        const lamp = new THREE.PointLight(0xffb45c, 18.0, 26, 1.35);
        lamp.position.set(0, 9.1, 2.05);
        pg.add(lamp);
      }

      this.group.add(pg);
      this.registerSolidFootprint(px, pz, 0.62, 11.4, 0.62, false);
      poleTops.push(new THREE.Vector3(px, 10.6, pz));
    }

    // Iconic sagging black overhead Manila power cable crisscrossing!
    const pairs: Array<[number, number]> = [
      [0, 1], [2, 3], [0, 4], [1, 5], [2, 6], [3, 7],
      [4, 6], [5, 7], [4, 8], [5, 9], [6, 10], [7, 11],
      [0, 5], [1, 4], // subtle diagonal street web
    ];
    for (const [a, b] of pairs) {
      const p0 = poleTops[a];
      const p2 = poleTops[b];
      for (const strand of [-0.65, 0, 0.65]) {
        const start = new THREE.Vector3(p0.x + strand, p0.y - Math.abs(strand) * 0.25, p0.z);
        const end = new THREE.Vector3(p2.x + strand, p2.y - Math.abs(strand) * 0.25, p2.z);
        const mid = start.clone().lerp(end, 0.5);
        mid.y -= 1.2 + Math.abs(strand) * 0.35 + start.distanceTo(end) * 0.025;
        const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
        const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 14, 0.032, 4, false), this.cableMat);
        this.group.add(tube);
      }
    }
  }

  private createMonoblockChairMesh(colorHex: number): THREE.Group {
    const chairMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.45, metalness: 0.04 });
    const cg = new THREE.Group();

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.46), chairMat);
    seat.position.y = 0.44;
    cg.add(seat);

    // Curved slatted monoblock backrest
    const backLeft = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.46, 0.05), chairMat);
    backLeft.position.set(-0.2, 0.67, -0.2);
    cg.add(backLeft);
    const backRight = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.46, 0.05), chairMat);
    backRight.position.set(0.2, 0.67, -0.2);
    cg.add(backRight);
    const backTop = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.05), chairMat);
    backTop.position.set(0, 0.84, -0.2);
    cg.add(backTop);
    for (const sx of [-0.09, 0.09]) {
      const slat = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.34, 0.04), chairMat);
      slat.position.set(sx, 0.64, -0.2);
      cg.add(slat);
    }

    // 4 splayed legs
    for (const lx of [-0.2, 0.2]) {
      for (const lz of [-0.19, 0.19]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.46, 0.055), chairMat);
        leg.position.set(lx, 0.22, lz);
        leg.rotation.z = lx > 0 ? -0.08 : 0.08;
        cg.add(leg);
      }
    }
    return cg;
  }

  private buildStreetDressingAndMist(): void {
    // Overturned red & blue plastic monoblock chairs scattered on streets (purely decorative, non-blocking!)
    const chairConfigs: Array<{ x: number; z: number; color: number; ry: number; rx: number; rz: number; y: number }> = [
      { x: -13.5, z: -18.2, color: 0xc93b37, ry: 0.6, rx: 1.48, rz: 0.22, y: 0.24 },
      { x: -6.2, z: -23.5, color: 0x3569a8, ry: -0.9, rx: -1.5, rz: 0.15, y: 0.24 },
      { x: 12.8, z: -17.5, color: 0xc93b37, ry: 2.1, rx: 1.42, rz: -0.3, y: 0.24 },
      { x: 5.4, z: 22.8, color: 0x3569a8, ry: 1.4, rx: 1.52, rz: 0.12, y: 0.24 },
      { x: -14.2, z: 22.4, color: 0xc93b37, ry: -0.4, rx: 0, rz: 0, y: 0 },
      { x: 22.8, z: -6.4, color: 0x3569a8, ry: 0.3, rx: 1.48, rz: -0.2, y: 0.24 },
      { x: -22.2, z: 5.8, color: 0xc93b37, ry: -1.8, rx: -1.48, rz: 0.1, y: 0.24 },
      { x: -16.8, z: -26.5, color: 0x3569a8, ry: 0.8, rx: 1.48, rz: 0.1, y: 0.24 },
      { x: 18.2, z: 28.4, color: 0xc93b37, ry: 1.1, rx: 0, rz: 0, y: 0 },
      { x: 4.5, z: -3.8, color: 0x3569a8, ry: 2.4, rx: 1.48, rz: 0.05, y: PLATFORM_HEIGHT + 0.24 },
    ];
    for (const c of chairConfigs) {
      const m = this.createMonoblockChairMesh(c.color);
      m.position.set(c.x, c.y, c.z);
      m.rotation.set(c.rx, c.ry, c.rz);
      this.group.add(m);
    }

    // Scattered flattened cardboard scraps & soda cans along asphalt streets
    const cardMat = new THREE.MeshStandardMaterial({ color: 0x997a52, roughness: 0.96 });
    const canMat = new THREE.MeshStandardMaterial({ color: 0xc4483a, roughness: 0.4, metalness: 0.65 });
    for (let i = 0; i < 28; i++) {
      const x = ((i * 31.7) % 72) - 36;
      const z = i % 2 === 0 ? (i % 4 === 0 ? -21 : 21) + ((i * 7) % 9) - 4.5 : ((i * 23.3) % 72) - 36;
      const scrap = new THREE.Mesh(new THREE.BoxGeometry(0.95 + (i % 3) * 0.35, 0.04, 0.72 + (i % 2) * 0.3), cardMat);
      scrap.position.set(x, 0.025, z);
      scrap.rotation.y = (i * 1.1) % Math.PI;
      this.group.add(scrap);

      if (i % 3 === 0) {
        const can = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.22, 8), canMat);
        can.rotation.z = Math.PI / 2;
        can.position.set(x + 0.6, 0.08, z + 0.4);
        can.rotation.y = i;
        this.group.add(can);
      }
    }

    // Eerie low green-tinted street mist hugging outer alleys & avenue bases (non-blocking)
    const mistTex = this.createMistTexture();
    const mistSpots: Array<[number, number, number, number, number]> = [
      [-24, -29, 20, 0.42, 0.32], [24, -29, 19, 0.40, 0.32],
      [-24, 29, 20, 0.42, 0.32], [24, 29, 19, 0.40, 0.32],
      [0, -28, 22, 0.36, 0.28], [0, 28, 22, 0.36, 0.28],
      [-32, 0, 20, 0.40, 0.30], [32, 0, 20, 0.40, 0.30],
      [-40, -40, 22, 0.62, 0.36], [40, -40, 22, 0.62, 0.36],
      [-40, 40, 22, 0.62, 0.36], [40, 40, 22, 0.62, 0.36],
    ];
    for (let i = 0; i < mistSpots.length; i++) {
      const [mx, mz, scale, my, op] = mistSpots[i];
      const mat = new THREE.MeshBasicMaterial({
        map: mistTex,
        transparent: true,
        opacity: op,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(scale, scale), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(mx, my, mz);
      this.group.add(mesh);
      this.mistPlanes.push({
        mesh,
        baseX: mx,
        baseZ: mz,
        phase: i * 1.13,
        amp: 1.6,
        speed: 0.28 + (i % 4) * 0.06,
      });
    }
  }

  private buildCornerSpawnGates(): void {
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x2b2930,
      roughness: 0.62,
      metalness: 0.58,
    });
    const portalMat = new THREE.MeshStandardMaterial({
      color: 0x11060b,
      emissive: 0x620c14,
      emissiveIntensity: 0.95,
      roughness: 0.9,
    });
    const hazardPadMat = new THREE.MeshStandardMaterial({
      map: this.createHazardTexture(),
      roughness: 0.85,
      metalness: 0.08,
    });

    const corners: Array<{ x: number; z: number }> = [
      { x: -43.0, z: -43.0 },
      { x: 43.0, z: -43.0 },
      { x: -43.0, z: 43.0 },
      { x: 43.0, z: 43.0 },
    ];

    for (const c of corners) {
      const gateGroup = new THREE.Group();
      gateGroup.position.set(c.x, 0, c.z);
      gateGroup.rotation.y = Math.atan2(-c.x, -c.z);

      const postGeo = new THREE.BoxGeometry(0.95, 4.8, 1.0);
      const leftPost = new THREE.Mesh(postGeo, steelMat);
      leftPost.position.set(-2.6, 2.4, 0);
      leftPost.castShadow = true;
      gateGroup.add(leftPost);

      const rightPost = new THREE.Mesh(postGeo, steelMat);
      rightPost.position.set(2.6, 2.4, 0);
      rightPost.castShadow = true;
      gateGroup.add(rightPost);

      const header = new THREE.Mesh(new THREE.BoxGeometry(6.5, 1.1, 1.2), steelMat);
      header.position.set(0, 4.9, 0);
      header.castShadow = true;
      gateGroup.add(header);

      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0xff3647,
        emissive: 0xff2233,
        emissiveIntensity: 1.6,
        roughness: 0.3,
      });
      const beacon = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.3, 0.36), beaconMat);
      beacon.position.set(0, 4.9, 0.58);
      gateGroup.add(beacon);

      const portal = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 4.35), portalMat);
      portal.position.set(0, 2.18, -0.15);
      gateGroup.add(portal);

      for (const bx of [-1.35, 1.35]) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 4.35, 0.16), steelMat);
        bar.position.set(bx, 2.18, -0.05);
        gateGroup.add(bar);
      }

      const pad = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 4.8), hazardPadMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.set(0, 0.025, 2.2);
      pad.receiveShadow = true;
      gateGroup.add(pad);

      const light = new THREE.PointLight(0xff2c3d, 3.8, 16, 1.5);
      light.position.set(0, 3.6, 1.6);
      gateGroup.add(light);

      this.group.add(gateGroup);

      const facing = new THREE.Vector3(-c.x, 0, -c.z).normalize();
      const spawnPos = new THREE.Vector3(c.x, 0, c.z).addScaledVector(facing, 1.8);
      this.spawnGates.push({ position: spawnPos, facing, beaconMat, light });
      this.spawnPadCenters.push(new THREE.Vector2(c.x + facing.x * 1.9, c.z + facing.z * 1.9));
    }
  }

  private buildSurroundingManilaSkyline(): void {
    const winTex = this.createBuildingWindowsTexture(14, 6);
    const towerMat = new THREE.MeshStandardMaterial({
      map: winTex,
      emissiveMap: winTex,
      emissive: new THREE.Color(0xffb566),
      emissiveIntensity: 0.42,
      roughness: 0.9,
      metalness: 0.08,
    });
    const lowRiseWinTex = this.createBuildingWindowsTexture(4, 5);
    const lowRiseColors = [0x4c424c, 0x5c504b, 0x454556, 0x5a4c45];
    const lowRiseMats = lowRiseColors.map((c) => new THREE.MeshStandardMaterial({
      color: c,
      map: lowRiseWinTex,
      emissiveMap: lowRiseWinTex,
      emissive: new THREE.Color(0xffb566),
      emissiveIntensity: 0.26,
      roughness: 0.92,
    }));
    const waterTankMat = new THREE.MeshStandardMaterial({ color: 0x3b4958, roughness: 0.7, metalness: 0.45 });

    // Dense 2-4 story weathered Manila concrete neighborhood buildings hugging outside the 100x100 wall!
    const lowRises: Array<[number, number, number, number, number]> = [];
    for (let i = -46; i <= 46; i += 18) {
      lowRises.push([i, -62, 15, 11 + Math.abs(i % 9), 12]);
      lowRises.push([i, 62, 15, 12 + Math.abs((i + 4) % 9), 12]);
      lowRises.push([-62, i, 12, 11 + Math.abs((i + 2) % 10), 15]);
      lowRises.push([62, i, 12, 13 + Math.abs((i + 6) % 9), 15]);
    }
    for (let i = 0; i < lowRises.length; i++) {
      const [x, z, w, h, d] = lowRises[i];
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lowRiseMats[i % lowRiseMats.length]);
      b.position.set(x, h / 2 - 0.5, z);
      this.group.add(b);

      // Rooftop corrugated water tank & antenna mast on alternating buildings
      if (i % 2 === 0) {
        const tank = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 2.2, 8), waterTankMat);
        tank.position.set(x + 2.2, h + 1.0, z);
        this.group.add(tank);
      } else {
        const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 5.2, 4), this.darkSteelMat);
        ant.position.set(x - 1.5, h + 2.4, z);
        this.group.add(ant);
      }
    }

    // Tall distant Manila/Makati high-rise skyline silhouettes with twinkling sunset-lit windows!
    const towers: Array<[number, number, number, number, number]> = [
      [-86, -82, 22, 62, 20],
      [-52, -96, 18, 48, 18],
      [-14, -104, 24, 54, 22],
      [28, -98, 20, 74, 20],
      [74, -84, 26, 44, 22],
      [98, -32, 22, 58, 24],
      [102, 24, 20, 68, 20],
      [82, 82, 24, 52, 22],
      [34, 98, 22, 64, 20],
      [-24, 102, 26, 46, 20],
      [-78, 86, 22, 66, 22],
      [-100, 18, 20, 56, 24],
      [-98, -38, 22, 48, 20],
    ];
    for (const [x, z, w, h, d] of towers) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), towerMat);
      m.position.set(x, h / 2 - 2, z);
      this.group.add(m);
    }
  }

  // ==================== RUNTIME QUERIES & ANIMATION ====================

  public getGroundHeight(x: number, z: number): number {
    const ax = Math.abs(x);
    const az = Math.abs(z);

    if (ax <= PLATFORM_HALF && az <= PLATFORM_HALF) {
      return PLATFORM_HEIGHT;
    }
    if (ax <= RAMP_WIDTH / 2 + 0.15 && az >= PLATFORM_HALF && az <= RAMP_END) {
      const t = 1 - (az - PLATFORM_HALF) / RAMP_RUN;
      return Math.max(0, Math.min(PLATFORM_HEIGHT, t * PLATFORM_HEIGHT));
    }
    if (az <= RAMP_WIDTH / 2 + 0.15 && ax >= PLATFORM_HALF && ax <= RAMP_END) {
      const t = 1 - (ax - PLATFORM_HALF) / RAMP_RUN;
      return Math.max(0, Math.min(PLATFORM_HEIGHT, t * PLATFORM_HEIGHT));
    }
    return 0;
  }

  public isInsideCentralPlatform(x: number, z: number, margin = 0): boolean {
    return Math.abs(x) <= PLATFORM_HALF + margin && Math.abs(z) <= PLATFORM_HALF + margin;
  }

  public isNearSpawnGate(x: number, z: number, minRadius = 5.5): boolean {
    for (const c of this.spawnPadCenters) {
      const dx = x - c.x;
      const dz = z - c.y;
      if (dx * dx + dz * dz < minRadius * minRadius) {
        return true;
      }
    }
    return false;
  }

  public isOnRamp(x: number, z: number, margin = 0.25): boolean {
    const ax = Math.abs(x);
    const az = Math.abs(z);
    if (ax <= RAMP_WIDTH / 2 + margin && az > PLATFORM_HALF - 0.1 && az < RAMP_END + margin) return true;
    if (az <= RAMP_WIDTH / 2 + margin && ax > PLATFORM_HALF - 0.1 && ax < RAMP_END + margin) return true;
    return false;
  }

  public update(dt: number, activeWave: boolean): void {
    this.elapsed += dt;
    const pulse = activeWave
      ? 1.25 + Math.sin(this.elapsed * 5.2) * 0.55
      : 0.55 + Math.sin(this.elapsed * 2.2) * 0.2;

    for (let i = 0; i < this.spawnGates.length; i++) {
      const gate = this.spawnGates[i];
      gate.beaconMat.emissiveIntensity = pulse;
      gate.light.intensity = activeWave ? 2.8 + Math.sin(this.elapsed * 5.2 + i) * 1.15 : 1.2;
    }

    // Subtle drifting eerie green Manila street mist
    for (let i = 0; i < this.mistPlanes.length; i++) {
      const m = this.mistPlanes[i];
      m.mesh.position.x = m.baseX + Math.sin(this.elapsed * m.speed + m.phase) * m.amp;
      m.mesh.position.z = m.baseZ + Math.cos(this.elapsed * m.speed * 0.7 + m.phase) * m.amp * 0.7;
    }
  }
}
