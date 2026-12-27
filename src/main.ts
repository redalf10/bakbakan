import './style.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { DefenseType, GameState, PlayerCharacterId, ShopItemId, WeaponSlot } from './types.ts';
import { SoundFX } from './audio/SoundFX.ts';
import { Arena } from './world/Arena.ts';
import { PlayerController } from './player/PlayerController.ts';
import { WeaponSystem } from './weapons/WeaponSystem.ts';
import { NanayArsenal, type NanaySlot } from './weapons/NanayArsenal.ts';
import { TambayArsenal, type TambaySlot } from './weapons/TambayArsenal.ts';
import { KatipuneroArsenal, type KatipuneroSlot } from './weapons/KatipuneroArsenal.ts';
import { BatangKalyeArsenal, type BatangKalyeSlot } from './weapons/BatangKalyeArsenal.ts';
import { MangangasoArsenal, type MangangasoSlot } from './weapons/MangangasoArsenal.ts';
import { ZombieManager } from './enemies/ZombieManager.ts';
import { BARRICADE_COST, DefenseManager, TURRET_COST } from './defenses/DefenseManager.ts';
import { UIManager, type SlotTapTarget } from './ui/UIManager.ts';
import { MobileControls } from './ui/MobileControls.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// Capture install prompt as early as possible (before WASM init resolves)
let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
const installListeners = new Set<() => void>();

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e as BeforeInstallPromptEvent;
  for (const fn of installListeners) fn();
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  for (const fn of installListeners) fn();
});

function isRunningStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    nav.standalone === true
  );
}

function isIosDevice(): boolean {
  const ua = navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function isAndroidDevice(): boolean {
  return /Android/i.test(navigator.userAgent);
}

const AUTO_SKIP_DURATION = 10.0;
const MEDKIT_COST = 40;
const STARTING_CASH = 100;

class ZombieRushGame {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly world: RAPIER.World;
  private readonly sfx: SoundFX;
  private readonly arena: Arena;
  private readonly player: PlayerController;
  private readonly weapons: WeaponSystem;
  private readonly nanay: NanayArsenal;
  private readonly tambay: TambayArsenal;
  private readonly katipunero: KatipuneroArsenal;
  private readonly batangKalye: BatangKalyeArsenal;
  private readonly mangangaso: MangangasoArsenal;
  private readonly zombies: ZombieManager;
  private readonly defenses: DefenseManager;
  private readonly ui: UIManager;
  private readonly mobileControls: MobileControls;

  // Game state
  private selectedCharacter: PlayerCharacterId = PlayerCharacterId.NANAY;
  private state: GameState = GameState.MENU;
  private shopOpen = false;
  private touchMode = false;
  private touchEngaged = false;
  private wave = 1;
  private intermissionTimer = 0;
  private autoSkip = true;
  private autoSkipTimer = AUTO_SKIP_DURATION;
  private cash = STARTING_CASH;
  private totalCashEarned = 0;
  private kills = 0;
  private headshots = 0;
  private playerMaxHp = 100;
  private hp = 100;

  private menuOrbitAngle = 0.65;
  private lastTime = 0;
  private rafId = 0;
  private readonly playerFootPos = new THREE.Vector3();
  private readonly cameraWorldPos = new THREE.Vector3();

  private readonly handleResize: () => void;
  private readonly handleKeyDown: (e: KeyboardEvent) => void;
  private readonly handleMouseDown: (e: MouseEvent) => void;
  private readonly handleWheel: (e: WheelEvent) => void;
  private readonly handleContextMenu: (e: MouseEvent) => void;
  private readonly handleVisibilityChange: () => void;
  private readonly handleFirstTouch: (e: PointerEvent) => void;
  private readonly handleInstallChange: () => void;

  constructor(container: HTMLElement) {
    this.touchMode = window.matchMedia?.('(pointer: coarse)').matches ?? false;

    // WebGLRenderer setup
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.touchMode ? 1.5 : 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.id = 'game-canvas';
    container.appendChild(this.renderer.domElement);

    // Scene & Manila twilight-sunset atmospheric fog (kept subtle so the bigger 100x100 map stays readable!)
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x3a2a47);
    this.scene.fog = new THREE.FogExp2(0x4b354e, 0.0046);

    // Camera (must be added to scene so child weapon viewmodel renders; far plane covers 210m sky dome & skyline)
    this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 320);
    this.scene.add(this.camera);

    // Rapier3D physics world
    this.world = new RAPIER.World({ x: 0, y: -24, z: 0 });

    // Core systems
    this.sfx = new SoundFX();
    this.arena = new Arena(this.world);
    this.scene.add(this.arena.group);

    // Check pause state cleanly on pointer unlock
    this.player = new PlayerController(this.camera, this.renderer.domElement, this.world, (locked) => {
      if (this.touchMode) return;
      if (!locked) {
        this.player.setEnabled(false);
        this.weapons.suppressFire(0.2);
      } else if (this.state === GameState.PLAYING || this.state === GameState.INTERMISSION) {
        if (!this.shopOpen) {
          this.player.setEnabled(true);
          this.weapons.suppressFire(0.18);
        }
      }
    });

    this.weapons = new WeaponSystem(this.camera, this.scene, this.sfx);
    this.weapons.setVisible(false);

    this.nanay = new NanayArsenal(this.camera, this.scene, this.arena, this.sfx);
    this.nanay.setVisible(false);

    this.tambay = new TambayArsenal(this.camera, this.scene, this.arena, this.sfx);
    this.tambay.setVisible(false);

    this.katipunero = new KatipuneroArsenal(this.camera, this.scene, this.sfx);
    this.katipunero.setVisible(false);

    this.batangKalye = new BatangKalyeArsenal(this.camera, this.scene, this.arena, this.sfx);
    this.batangKalye.setVisible(false);

    this.mangangaso = new MangangasoArsenal(this.camera, this.scene, this.arena, this.sfx);
    this.mangangaso.setVisible(false);

    this.zombies = new ZombieManager(this.scene, this.arena, this.sfx);
    this.defenses = new DefenseManager(this.world, this.scene, this.camera, this.arena, this.sfx);

    this.ui = new UIManager(container, {
      onPlay: () => this.startNewGame(),
      onSelectCharacter: (id) => {
        this.selectedCharacter = id;
        this.sfx.playBuy();
      },
      onResume: () => this.resumePointerLock(),
      onCloseShop: () => this.setShopOpen(false),
      onSkipIntermission: () => this.skipIntermission(),
      onToggleAutoSkip: () => this.toggleAutoSkip(),
      onBuyItem: (item) => this.buyShopItem(item),
      onRestart: () => this.startNewGame(),
      onInstallApp: () => void this.handleInstallApp(),
      onSlotTap: (slot) => this.handleSlotTap(slot),
    });

    this.mobileControls = new MobileControls(this.ui.root, {
      onMove: (x, y, sprint) => this.player.setTouchMove(x, y, sprint),
      onLook: (dx, dy) => this.player.addLookDelta(dx, dy, 0.0052),
      onPrimaryDown: () => this.handleMobilePrimaryDown(),
      onPrimaryUp: () => this.releaseAllExternalTriggers(),
      onJump: () => this.player.queueJump(),
      onSkill: () => this.useActiveSkill(),
      onReload: () => this.triggerReload(),
      onRotate: () => this.defenses.rotatePreview(),
      onCancelPlacement: () => {
        this.defenses.setPlacementMode(null);
        this.showActiveCharacterWeapon();
      },
      onOpenShop: () => this.setShopOpen(!this.shopOpen),
      onToggleMute: () => {
        this.sfx.unlock();
        const muted = this.sfx.toggleMute();
        this.ui.showToast(muted ? 'Audio Muted' : 'Audio Enabled', 1.2);
      },
      onPause: () => this.pauseFromMobile(),
    });

    this.ui.setTouchMode(this.touchMode);
    this.handleInstallChange = () => this.syncInstallButton();
    installListeners.add(this.handleInstallChange);
    this.syncInstallButton();

    // Global handlers
    this.handleResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    };
    this.handleKeyDown = (e: KeyboardEvent) => this.onKeyDown(e);
    this.handleMouseDown = (e: MouseEvent) => this.onMouseDown(e);
    this.handleWheel = (e: WheelEvent) => this.onWheel(e);
    this.handleContextMenu = (e: MouseEvent) => {
      if (this.state === GameState.PLAYING || this.state === GameState.INTERMISSION) {
        e.preventDefault();
      }
    };
    this.handleVisibilityChange = () => {
      if (
        document.hidden &&
        this.touchMode &&
        (this.state === GameState.PLAYING || this.state === GameState.INTERMISSION) &&
        !this.shopOpen &&
        this.touchEngaged
      ) {
        this.pauseFromMobile();
      }
    };
    this.handleFirstTouch = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !this.touchMode) {
        this.setTouchMode(true);
      }
    };

    window.addEventListener('resize', this.handleResize);
    window.addEventListener('orientationchange', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('wheel', this.handleWheel, { passive: true });
    window.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointerdown', this.handleFirstTouch, { passive: true });
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Place camera at nice initial overview position for the Menu screen
    this.updateMenuCamera(0);
    this.lastTime = performance.now();
    this.loop(this.lastTime);
  }

  private isPlayActive(): boolean {
    return this.touchMode ? this.touchEngaged : this.player.isLocked;
  }

  private setTouchMode(enabled: boolean): void {
    this.touchMode = enabled;
    this.ui.setTouchMode(enabled);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, enabled ? 1.5 : 2));
    if (
      enabled &&
      (this.state === GameState.PLAYING || this.state === GameState.INTERMISSION) &&
      !this.shopOpen
    ) {
      this.touchEngaged = true;
      this.player.setEnabled(true);
    }
  }

  private syncInstallButton(): void {
    if (isRunningStandalone()) {
      this.ui.setInstallButtonVisible(false);
      return;
    }
    if (deferredInstallPrompt) {
      this.ui.setInstallButtonVisible(true, '📲 INSTALL APP');
    } else if (isIosDevice() || isAndroidDevice()) {
      this.ui.setInstallButtonVisible(true, '📲 ILAGAY SA PHONE');
    } else {
      this.ui.setInstallButtonVisible(false);
    }
  }

  private async handleInstallApp(): Promise<void> {
    if (deferredInstallPrompt) {
      await deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice.catch(() => undefined);
      deferredInstallPrompt = null;
      this.syncInstallButton();
      return;
    }
    this.ui.showInstallGuide(isIosDevice() ? 'ios' : 'manual');
  }

  private requestImmersiveMode(): void {
    if (!this.touchMode) return;
    try {
      const docEl = document.documentElement as HTMLElement & {
        requestFullscreen?: (opts?: FullscreenOptions) => Promise<void>;
      };
      if (!document.fullscreenElement && docEl.requestFullscreen) {
        docEl.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
          // Safe to ignore on iOS Safari or restricted webviews
        });
      }
      const orientation = screen.orientation as ScreenOrientation & {
        lock?: (orientation: string) => Promise<void>;
      };
      orientation?.lock?.('landscape').catch(() => {
        // Safe to ignore when unsupported outside fullscreen
      });
    } catch {
      // Ignore unsupported fullscreen/orientation APIs cleanly
    }
  }

  private pauseFromMobile(): void {
    this.releaseAllExternalTriggers();
    this.mobileControls.resetInputs();
    this.touchEngaged = false;
    this.player.setEnabled(false);
    this.weapons.suppressFire(0.2);
  }

  private releaseAllExternalTriggers(): void {
    this.weapons.setExternalTrigger(false);
    this.nanay.setExternalTrigger(false);
    this.tambay.setExternalTrigger(false);
    this.katipunero.setExternalTrigger(false);
    this.batangKalye.setExternalTrigger(false);
    this.mangangaso.setExternalTrigger(false);
  }

  private handleMobilePrimaryDown(): void {
    const inRun = this.state === GameState.PLAYING || this.state === GameState.INTERMISSION;
    if (!inRun || this.shopOpen || !this.isPlayActive()) return;
    this.sfx.unlock();

    if (this.defenses.activePlacement) {
      this.placeActiveDefense();
      return;
    }

    switch (this.selectedCharacter) {
      case PlayerCharacterId.NANAY:
        this.nanay.setExternalTrigger(true);
        break;
      case PlayerCharacterId.TAMBAY:
        this.tambay.setExternalTrigger(true);
        break;
      case PlayerCharacterId.KATIPUNERO:
        this.katipunero.setExternalTrigger(true);
        break;
      case PlayerCharacterId.BATANG_KALYE:
        this.batangKalye.setExternalTrigger(true);
        break;
      case PlayerCharacterId.MANGANGASO:
        this.mangangaso.setExternalTrigger(true);
        break;
      default:
        this.weapons.setExternalTrigger(true);
        break;
    }
  }

  private placeActiveDefense(): void {
    const placed = this.defenses.tryPlaceActive();
    this.weapons.suppressFire(0.24);
    this.nanay.suppressFire(0.24);
    this.tambay.suppressFire(0.24);
    this.katipunero.suppressFire(0.24);
    this.batangKalye.suppressFire(0.24);
    this.mangangaso.suppressFire(0.24);
    if (placed && !this.defenses.activePlacement) {
      this.showActiveCharacterWeapon();
    }
  }

  private triggerReload(): void {
    if (this.defenses.activePlacement) {
      this.defenses.rotatePreview();
    } else if (this.selectedCharacter === PlayerCharacterId.BATANG_KALYE) {
      this.batangKalye.startReload();
    } else if (this.selectedCharacter === PlayerCharacterId.SOLDIER) {
      this.weapons.startReload();
    }
  }

  private useActiveSkill(): void {
    const inRun = this.state === GameState.PLAYING || this.state === GameState.INTERMISSION;
    if (!inRun || this.shopOpen) return;
    this.sfx.unlock();

    if (this.selectedCharacter === PlayerCharacterId.NANAY) {
      if (this.nanay.tryDeployHangerTrap()) {
        this.ui.showToast(`Plastic Hanger Trap inilapag! (${this.nanay.hangerCharges} natira)`, 1.2);
      } else {
        this.sfx.playError();
        this.ui.showToast('Nagre-charge pa ang Hanger Trap!', 1.1);
      }
    } else if (this.selectedCharacter === PlayerCharacterId.TAMBAY) {
      if (this.tambay.tryThrowMolotov()) {
        this.ui.showToast(`Red Horse Molotov! (${this.tambay.molotovCharges} natira)`, 1.2);
      } else {
        this.sfx.playError();
        this.ui.showToast('Nagre-charge pa ang Molotov!', 1.1);
      }
    } else if (this.selectedCharacter === PlayerCharacterId.KATIPUNERO) {
      const k = this.katipunero.trySipaKick(this.zombies, (cash, headshot) => {
        this.kills += 1;
        this.awardCash(cash, true, headshot);
      });
      if (k.triggered) {
        this.ui.addCrosshairSpread(14);
        if (k.hit) this.ui.triggerHitmarker(false);
        this.ui.showToast(k.hit ? 'SIPA STRIKE! Bowling-pin!' : 'Sipa Kick!', 1.0);
      } else {
        this.sfx.playError();
        this.ui.showToast('Nagre-charge pa ang Sipa Kick!', 1.0);
      }
    } else if (this.selectedCharacter === PlayerCharacterId.BATANG_KALYE) {
      if (this.batangKalye.tryDropJolenSpill()) {
        this.ui.showToast(`Jolen Spill! (${this.batangKalye.jolenCharges} natira)`, 1.1);
      } else {
        this.sfx.playError();
        this.ui.showToast('Nagre-charge pa ang Jolen!', 1.0);
      }
    } else if (this.selectedCharacter === PlayerCharacterId.MANGANGASO) {
      if (this.mangangaso.tryDeploySuyakTrap()) {
        this.ui.showToast(`Suyak Spike Trap inilapag! (${this.mangangaso.suyakCharges} natira)`, 1.2);
      } else {
        this.sfx.playError();
        this.ui.showToast('Nagre-charge pa ang Suyak Trap!', 1.1);
      }
    }
  }

  private handleSlotTap(slot: SlotTapTarget): void {
    const inRun = this.state === GameState.PLAYING || this.state === GameState.INTERMISSION;
    if (!inRun) return;
    this.sfx.unlock();

    if (slot === 'SHOP') {
      this.setShopOpen(!this.shopOpen);
      return;
    }
    if (this.shopOpen) return;

    if (slot === 'SLOT1') {
      if (this.selectedCharacter === PlayerCharacterId.NANAY) this.selectNanaySlot('TSINELAS');
      else if (this.selectedCharacter === PlayerCharacterId.TAMBAY) this.selectTambaySlot('SUMPIT');
      else if (this.selectedCharacter === PlayerCharacterId.KATIPUNERO) this.selectKatipuneroSlot('ITAK');
      else if (this.selectedCharacter === PlayerCharacterId.BATANG_KALYE) this.selectBatangKalyeSlot('TIRADOR');
      else if (this.selectedCharacter === PlayerCharacterId.MANGANGASO) this.selectMangangasoSlot('PANA');
      else this.selectWeaponSlot(WeaponSlot.RIFLE);
    } else if (slot === 'SLOT2') {
      if (this.selectedCharacter === PlayerCharacterId.NANAY) this.selectNanaySlot('WALIS');
      else if (this.selectedCharacter === PlayerCharacterId.TAMBAY) this.selectTambaySlot('MOLOTOV');
      else if (this.selectedCharacter === PlayerCharacterId.KATIPUNERO) this.selectKatipuneroSlot('SIPA');
      else if (this.selectedCharacter === PlayerCharacterId.BATANG_KALYE) this.selectBatangKalyeSlot('PELLET');
      else if (this.selectedCharacter === PlayerCharacterId.MANGANGASO) this.selectMangangasoSlot('SIBAT');
      else this.selectWeaponSlot(WeaponSlot.PISTOL);
    } else if (slot === 'SKILL') {
      this.useActiveSkill();
    } else if (slot === 'BARRICADE') {
      this.selectDefenseSlot(DefenseType.BARRICADE);
    } else if (slot === 'TURRET') {
      this.selectDefenseSlot(DefenseType.TURRET);
    }
  }

  private startNewGame(): void {
    this.sfx.unlock();
    this.zombies.clearAll();
    this.defenses.clearAll();
    this.weapons.reset();
    this.nanay.reset();
    this.tambay.reset();
    this.katipunero.reset();
    this.batangKalye.reset();
    this.mangangaso.reset();
    this.player.reset();

    const isTambay = this.selectedCharacter === PlayerCharacterId.TAMBAY;
    const isKatipunero = this.selectedCharacter === PlayerCharacterId.KATIPUNERO;
    const isBatangKalye = this.selectedCharacter === PlayerCharacterId.BATANG_KALYE;
    this.wave = 1;
    this.intermissionTimer = 0;
    this.autoSkipTimer = AUTO_SKIP_DURATION;
    this.cash = STARTING_CASH;
    this.totalCashEarned = 0;
    this.kills = 0;
    this.headshots = 0;
    this.playerMaxHp = isTambay ? 150 : isKatipunero ? 120 : 100;
    this.hp = this.playerMaxHp;
    this.player.speedMultiplier = isBatangKalye ? 1.28 : 1.0;
    this.defenses.barricadeMaxHp = isTambay ? 420 : 220;
    this.defenses.useYeroBarricade = isTambay;
    this.defenses.useLantakaTurret = isKatipunero;
    this.defenses.lantakaDmgMult = 1;
    this.defenses.barricadeCount = isTambay ? 3 : 0;
    this.defenses.turretCount = isKatipunero ? 1 : 0;
    this.shopOpen = false;
    this.state = GameState.PLAYING;
    this.releaseAllExternalTriggers();

    this.showActiveCharacterWeapon();
    this.player.setEnabled(true);
    if (this.touchMode) {
      this.touchEngaged = true;
      this.requestImmersiveMode();
    } else {
      this.player.lock();
    }

    this.startWave(1);
  }

  private startWave(waveNum: number, append = false): void {
    this.wave = waveNum;
    this.state = GameState.PLAYING;
    this.autoSkipTimer = AUTO_SKIP_DURATION;
    this.zombies.startWave(waveNum, append);
    this.sfx.playWaveStart();
    const isBossWave = waveNum % 15 === 0;
    const bossIdx = isBossWave ? ((Math.floor(waveNum / 15) - 1) % 3) : -1;
    if (bossIdx === 2) {
      this.ui.showBanner(
        `WAVE ${waveNum} · TIKBALANG CHARGER`,
        append
          ? `HUMANDA! SUMUSUGOD NA ANG KIDLAT-KABAYO!`
          : `PATUMBAHIN ANG TIKBALANG CHARGER!`,
        false,
        4.4,
      );
    } else if (bossIdx === 1) {
      this.ui.showBanner(
        `WAVE ${waveNum} · KAPRE BRUTE`,
        append
          ? `NANDITO NA ANG HIGANTE NG BALETE!`
          : `PATUMBAHIN ANG KAPRE BRUTE!`,
        false,
        4.4,
      );
    } else if (bossIdx === 0) {
      this.ui.showBanner(
        `WAVE ${waveNum} · ASWANG BOSS`,
        append
          ? `BUMABA NA ANG MAY-PAKPAK NA HALIMAW!`
          : `PATUMBAHIN ANG ASWANG BOSS!`,
        false,
        4.2,
      );
    } else if (append) {
      this.ui.showBanner(
        `WAVE ${waveNum}`,
        `AUTO-SKIP! MAY BAGONG HORDE SA KALYE`,
        false,
        2.4,
      );
    } else {
      this.ui.showBanner(
        `WAVE ${waveNum}`,
        waveNum === 1 ? 'RAKRAKAN NA! BANTAYAN ANG PLAZA' : 'SUMUSUGOD NA ANG MGA ZOMBIE!',
      );
    }
  }

  private enterIntermission(): void {
    this.state = GameState.INTERMISSION;
    this.intermissionTimer = AUTO_SKIP_DURATION;
    this.weapons.refillReserveOnWaveClear();
    this.nanay.refillOnWaveClear();
    this.tambay.refillOnWaveClear();
    this.batangKalye.refillOnWaveClear();
    this.mangangaso.refillOnWaveClear();
    if (this.selectedCharacter === PlayerCharacterId.TAMBAY) {
      this.defenses.barricadeCount += 1;
    } else if (this.selectedCharacter === PlayerCharacterId.KATIPUNERO && this.wave % 2 === 0) {
      this.defenses.turretCount += 1;
    }

    const waveBonus = 50 + this.wave * 15;
    this.awardCash(waveBonus, false);

    this.sfx.playWaveClear();
    this.ui.showBanner(
      `WAVE ${this.wave} MALINIS!`,
      this.autoSkip
        ? `+₱${waveBonus} BONUS · +90 BALA · [B] Tindahan · [5-9] Quick Buy`
        : `+₱${waveBonus} BONUS · +90 BALA · [G] Next Wave · [5-9] Quick Buy`,
      true,
      3.5,
    );
  }

  private toggleAutoSkip(): void {
    this.autoSkip = !this.autoSkip;
    if (this.autoSkip) {
      this.autoSkipTimer = AUTO_SKIP_DURATION;
      if (this.state === GameState.INTERMISSION) {
        this.intermissionTimer = AUTO_SKIP_DURATION;
      }
    }
    this.ui.showToast(
      this.autoSkip
        ? 'Auto Skip ON — bagong wave kada 10s'
        : 'Auto Skip OFF — hintayin maubos ang horde',
      2.0,
    );
  }

  private skipIntermission(): void {
    if (this.state !== GameState.INTERMISSION) return;
    this.setShopOpen(false);
    this.startWave(this.wave + 1);
  }

  private resumePointerLock(): void {
    this.sfx.unlock();
    if (this.state === GameState.PLAYING || this.state === GameState.INTERMISSION) {
      this.shopOpen = false;
      this.player.setEnabled(true);
      if (this.touchMode) {
        this.touchEngaged = true;
        this.requestImmersiveMode();
      } else {
        this.player.lock();
      }
    }
  }

  private setShopOpen(open: boolean): void {
    if (this.state !== GameState.PLAYING && this.state !== GameState.INTERMISSION) return;
    this.shopOpen = open;
    if (open) {
      this.releaseAllExternalTriggers();
      this.mobileControls.resetInputs();
      this.player.setEnabled(false);
      if (this.touchMode) {
        this.touchEngaged = false;
      } else {
        this.player.unlock();
      }
    } else {
      this.player.setEnabled(true);
      if (this.touchMode) {
        this.touchEngaged = true;
      } else {
        this.player.lock();
      }
    }
  }

  private showActiveCharacterWeapon(): void {
    const isNanay = this.selectedCharacter === PlayerCharacterId.NANAY;
    const isTambay = this.selectedCharacter === PlayerCharacterId.TAMBAY;
    const isKatipunero = this.selectedCharacter === PlayerCharacterId.KATIPUNERO;
    const isBatangKalye = this.selectedCharacter === PlayerCharacterId.BATANG_KALYE;
    const isMangangaso = this.selectedCharacter === PlayerCharacterId.MANGANGASO;
    this.weapons.setVisible(!isNanay && !isTambay && !isKatipunero && !isBatangKalye && !isMangangaso);
    this.nanay.setVisible(isNanay);
    this.tambay.setVisible(isTambay);
    this.katipunero.setVisible(isKatipunero);
    this.batangKalye.setVisible(isBatangKalye);
    this.mangangaso.setVisible(isMangangaso);
  }

  private selectDefenseSlot(type: DefenseType): void {
    if (this.defenses.activePlacement === type) {
      // Toggle back to weapon
      this.defenses.setPlacementMode(null);
      this.showActiveCharacterWeapon();
      return;
    }
    this.defenses.setPlacementMode(type);
    this.weapons.setVisible(false);
    this.nanay.setVisible(false);
    this.tambay.setVisible(false);
    this.katipunero.setVisible(false);
    this.batangKalye.setVisible(false);
    this.mangangaso.setVisible(false);
    const count = type === DefenseType.BARRICADE ? this.defenses.barricadeCount : this.defenses.turretCount;
    if (count === 0) {
      this.ui.showToast('Pindutin ang [B] para bumili sa Tindahan!');
    }
  }

  private selectWeaponSlot(slot: WeaponSlot): void {
    this.defenses.setPlacementMode(null);
    if (this.selectedCharacter === PlayerCharacterId.NANAY) {
      this.nanay.setActiveSlot(slot === WeaponSlot.RIFLE ? 'TSINELAS' : 'WALIS');
    } else if (this.selectedCharacter === PlayerCharacterId.TAMBAY) {
      this.tambay.setActiveSlot(slot === WeaponSlot.RIFLE ? 'SUMPIT' : 'MOLOTOV');
    } else if (this.selectedCharacter === PlayerCharacterId.KATIPUNERO) {
      this.katipunero.setActiveSlot(slot === WeaponSlot.RIFLE ? 'ITAK' : 'SIPA');
    } else if (this.selectedCharacter === PlayerCharacterId.BATANG_KALYE) {
      this.batangKalye.setActiveSlot(slot === WeaponSlot.RIFLE ? 'TIRADOR' : 'PELLET');
    } else if (this.selectedCharacter === PlayerCharacterId.MANGANGASO) {
      this.mangangaso.setActiveSlot(slot === WeaponSlot.RIFLE ? 'PANA' : 'SIBAT');
    } else {
      this.weapons.setActiveSlot(slot);
    }
    this.showActiveCharacterWeapon();
  }

  private selectNanaySlot(slot: NanaySlot): void {
    this.defenses.setPlacementMode(null);
    this.nanay.setActiveSlot(slot);
    this.showActiveCharacterWeapon();
  }

  private selectTambaySlot(slot: TambaySlot): void {
    this.defenses.setPlacementMode(null);
    this.tambay.setActiveSlot(slot);
    this.showActiveCharacterWeapon();
  }

  private selectKatipuneroSlot(slot: KatipuneroSlot): void {
    this.defenses.setPlacementMode(null);
    this.katipunero.setActiveSlot(slot);
    this.showActiveCharacterWeapon();
  }

  private selectBatangKalyeSlot(slot: BatangKalyeSlot): void {
    this.defenses.setPlacementMode(null);
    this.batangKalye.setActiveSlot(slot);
    this.showActiveCharacterWeapon();
  }

  private selectMangangasoSlot(slot: MangangasoSlot): void {
    this.defenses.setPlacementMode(null);
    this.mangangaso.setActiveSlot(slot);
    this.showActiveCharacterWeapon();
  }

  private buyShopItem(item: ShopItemId): void {
    this.sfx.unlock();

    switch (item) {
      case ShopItemId.DAMAGE: {
        const cost = this.weapons.getDamageCost();
        if (this.cash < cost) {
          this.sfx.playError();
          this.ui.showToast(`Kulang ang peso! Kailangan ₱${cost} (Lakas ng Bala)`, 1.4);
          return;
        }
        this.cash -= cost;
        this.weapons.upgradeDamage();
        this.nanay.damageLevel = this.weapons.damageLevel;
        this.tambay.damageLevel = this.weapons.damageLevel;
        this.katipunero.damageLevel = this.weapons.damageLevel;
        this.batangKalye.damageLevel = this.weapons.damageLevel;
        this.mangangaso.damageLevel = this.weapons.damageLevel;
        this.defenses.lantakaDmgMult = 1 + (this.weapons.damageLevel - 1) * 0.35;
        this.sfx.playBuy();
        this.ui.showToast(`Lakas ng Bala: Level ${this.weapons.damageLevel}!`);
        break;
      }
      case ShopItemId.FIRE_RATE: {
        if (this.weapons.fireRateLevel >= this.weapons.fireRateMaxLevel) {
          this.sfx.playError();
          this.ui.showToast('Max level na ang Bilis ng Putok!', 1.4);
          return;
        }
        const cost = this.weapons.getFireRateCost();
        if (this.cash < cost) {
          this.sfx.playError();
          this.ui.showToast(`Kulang ang peso! Kailangan ₱${cost} (Bilis ng Putok)`, 1.4);
          return;
        }
        this.cash -= cost;
        this.weapons.upgradeFireRate();
        this.nanay.fireRateLevel = this.weapons.fireRateLevel;
        this.tambay.fireRateLevel = this.weapons.fireRateLevel;
        this.katipunero.fireRateLevel = this.weapons.fireRateLevel;
        this.batangKalye.fireRateLevel = this.weapons.fireRateLevel;
        this.mangangaso.fireRateLevel = this.weapons.fireRateLevel;
        this.sfx.playBuy();
        this.ui.showToast(`Bilis ng Putok: Level ${this.weapons.fireRateLevel}!`);
        break;
      }
      case ShopItemId.MEDKIT: {
        if (this.hp >= this.playerMaxHp) {
          this.sfx.playError();
          this.ui.showToast('Puno na ang buhay mo!', 1.3);
          return;
        }
        if (this.cash < MEDKIT_COST) {
          this.sfx.playError();
          this.ui.showToast(`Kulang ang peso! Kailangan ₱${MEDKIT_COST} (Medkit)`, 1.4);
          return;
        }
        this.cash -= MEDKIT_COST;
        this.hp = Math.min(this.playerMaxHp, this.hp + 50);
        this.sfx.playBuy();
        this.ui.showToast('Gumaling +50 Buhay!');
        break;
      }
      case ShopItemId.BARRICADE: {
        if (this.cash < BARRICADE_COST) {
          this.sfx.playError();
          this.ui.showToast(`Kulang ang peso! Kailangan ₱${BARRICADE_COST} (Barricade)`, 1.4);
          return;
        }
        this.cash -= BARRICADE_COST;
        this.defenses.barricadeCount += 1;
        this.sfx.playBuy();
        this.ui.showToast(`Yero Barricade handa na! Pindutin [3] (${this.defenses.barricadeCount} hawak)`);
        break;
      }
      case ShopItemId.TURRET: {
        if (this.cash < TURRET_COST) {
          this.sfx.playError();
          this.ui.showToast(`Kulang ang peso! Kailangan ₱${TURRET_COST} (Auto-Turret)`, 1.4);
          return;
        }
        this.cash -= TURRET_COST;
        this.defenses.turretCount += 1;
        this.sfx.playBuy();
        this.ui.showToast(`Auto-Turret handa na! Pindutin [4] (${this.defenses.turretCount} hawak)`);
        break;
      }
    }
  }

  private awardCash(amount: number, showPopup: boolean, headshot = false): void {
    this.cash += amount;
    this.totalCashEarned += amount;
    if (showPopup) {
      this.ui.spawnCashFloat(amount, headshot);
    }
  }

  private damagePlayer(amount: number): void {
    if (this.state !== GameState.PLAYING && this.state !== GameState.INTERMISSION) return;
    this.hp = Math.max(0, this.hp - amount);
    this.sfx.playPlayerDamage();
    this.ui.triggerDamageFlash();

    if (this.hp <= 0) {
      this.state = GameState.GAME_OVER;
      this.shopOpen = false;
      this.touchEngaged = false;
      this.releaseAllExternalTriggers();
      this.mobileControls.resetInputs();
      this.defenses.setPlacementMode(null);
      this.weapons.setVisible(false);
      this.nanay.setVisible(false);
      this.tambay.setVisible(false);
      this.katipunero.setVisible(false);
      this.batangKalye.setVisible(false);
      this.mangangaso.setVisible(false);
      this.player.setEnabled(false);
      if (!this.touchMode) {
        this.player.unlock();
      }
      this.sfx.playGameOver();
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return;

    if (e.code === 'KeyM') {
      const muted = this.sfx.toggleMute();
      this.ui.showToast(muted ? 'Audio Muted' : 'Audio Enabled', 1.2);
      return;
    }

    const inRun = this.state === GameState.PLAYING || this.state === GameState.INTERMISSION;
    if (!inRun) return;

    if (e.code === 'KeyB') {
      this.setShopOpen(!this.shopOpen);
      return;
    }

    if (e.code === 'KeyG' && this.state === GameState.INTERMISSION) {
      this.skipIntermission();
      return;
    }

    // Quick-buy shop shortcut keys [5]-[9] work anytime (inside Shop OR live in combat/intermission!)
    if (e.code === 'Digit5') {
      this.buyShopItem(ShopItemId.DAMAGE);
      return;
    } else if (e.code === 'Digit6') {
      this.buyShopItem(ShopItemId.FIRE_RATE);
      return;
    } else if (e.code === 'Digit7') {
      this.buyShopItem(ShopItemId.MEDKIT);
      return;
    } else if (e.code === 'Digit8') {
      this.buyShopItem(ShopItemId.BARRICADE);
      return;
    } else if (e.code === 'Digit9') {
      this.buyShopItem(ShopItemId.TURRET);
      return;
    }

    if (this.shopOpen) return;

    if (e.code === 'Digit1') {
      this.handleSlotTap('SLOT1');
    } else if (e.code === 'Digit2') {
      this.handleSlotTap('SLOT2');
    } else if (e.code === 'Digit3') {
      this.selectDefenseSlot(DefenseType.BARRICADE);
    } else if (e.code === 'Digit4') {
      this.selectDefenseSlot(DefenseType.TURRET);
    } else if (e.code === 'KeyE') {
      this.useActiveSkill();
    } else if (e.code === 'KeyR') {
      this.triggerReload();
    } else if (e.code === 'KeyQ' && this.defenses.activePlacement) {
      this.defenses.setPlacementMode(null);
      this.showActiveCharacterWeapon();
    }
  }

  private onMouseDown(e: MouseEvent): void {
    const inRun = this.state === GameState.PLAYING || this.state === GameState.INTERMISSION;
    if (!inRun || this.shopOpen || !this.player.isLocked || this.touchMode) return;

    // Right click cancels defense placement mode cleanly
    if (e.button === 2 && this.defenses.activePlacement) {
      this.defenses.setPlacementMode(null);
      this.showActiveCharacterWeapon();
      return;
    }

    // Left click deploys defense when in placement mode (shooting is suppressed while placing)
    if (e.button === 0 && this.defenses.activePlacement) {
      this.placeActiveDefense();
    }
  }

  private onWheel(e: WheelEvent): void {
    const inRun = this.state === GameState.PLAYING || this.state === GameState.INTERMISSION;
    if (!inRun || this.shopOpen || !this.player.isLocked) return;
    if (Math.abs(e.deltaY) < 4) return;
    if (this.selectedCharacter === PlayerCharacterId.TAMBAY) {
      this.selectTambaySlot(this.tambay.activeSlot === 'SUMPIT' ? 'MOLOTOV' : 'SUMPIT');
      return;
    }
    if (this.selectedCharacter === PlayerCharacterId.KATIPUNERO) {
      this.selectKatipuneroSlot(this.katipunero.activeSlot === 'ITAK' ? 'SIPA' : 'ITAK');
      return;
    }
    if (this.selectedCharacter === PlayerCharacterId.BATANG_KALYE) {
      this.selectBatangKalyeSlot(this.batangKalye.activeSlot === 'TIRADOR' ? 'PELLET' : 'TIRADOR');
      return;
    }
    if (this.selectedCharacter === PlayerCharacterId.MANGANGASO) {
      this.selectMangangasoSlot(this.mangangaso.activeSlot === 'PANA' ? 'SIBAT' : 'PANA');
      return;
    }
    if (this.selectedCharacter === PlayerCharacterId.NANAY) {
      this.selectNanaySlot(this.nanay.activeSlot === 'TSINELAS' ? 'WALIS' : 'TSINELAS');
      return;
    }
    const nextSlot =
      this.weapons.activeSlot === WeaponSlot.RIFLE ? WeaponSlot.PISTOL : WeaponSlot.RIFLE;
    this.selectWeaponSlot(nextSlot);
  }

  private updateMenuCamera(dt: number): void {
    this.menuOrbitAngle += dt * 0.12;
    const radius = 42;
    this.camera.position.set(
      Math.cos(this.menuOrbitAngle) * radius,
      15.5,
      Math.sin(this.menuOrbitAngle) * radius,
    );
    this.camera.lookAt(0, 3.0, 0);
  }

  private loop(now: number): void {
    this.rafId = requestAnimationFrame((t) => this.loop(t));

    // Clamp dt to protect physics/timers against tab switching spikes
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    // Animate arena gate beacons
    this.arena.update(dt, this.state === GameState.PLAYING);

    if (this.state === GameState.MENU) {
      this.updateMenuCamera(dt);
    } else if (this.state === GameState.PLAYING || this.state === GameState.INTERMISSION) {
      // Advance Rapier physics world
      this.world.timestep = dt;
      this.world.step();

      // Update first-person player controller
      this.player.update(dt);
      this.player.getFootPosition(this.playerFootPos);
      this.camera.getWorldPosition(this.cameraWorldPos);

      // Pause zombie movement only while player hasn't clicked back in from pause (shop keeps intermission running cleanly)
      const playActive = this.isPlayActive();
      const activeSimulation = playActive || this.state === GameState.INTERMISSION;

      if (
        this.state === GameState.INTERMISSION &&
        this.autoSkip &&
        (this.shopOpen || playActive || !this.touchMode)
      ) {
        this.intermissionTimer -= dt;
        if (this.intermissionTimer <= 0) {
          this.shopOpen = false;
          this.player.setEnabled(playActive);
          this.startWave(this.wave + 1, false);
        }
      } else if (this.state === GameState.PLAYING && this.autoSkip && playActive && !this.shopOpen) {
        // Stack the next wave every 10s even if zombies from the current wave remain!
        this.autoSkipTimer -= dt;
        if (this.autoSkipTimer <= 0) {
          const skipBonus = 35 + this.wave * 10;
          this.awardCash(skipBonus, true, false);
          this.weapons.refillReserveOnWaveClear();
          this.startWave(this.wave + 1, true);
        }
      }

      // Weapons / Nanay / Tambay Arsenal update
      const canShoot =
        playActive &&
        !this.shopOpen &&
        this.defenses.activePlacement === null;
      const isNanay = this.selectedCharacter === PlayerCharacterId.NANAY;
      const isTambay = this.selectedCharacter === PlayerCharacterId.TAMBAY;
      const isKatipunero = this.selectedCharacter === PlayerCharacterId.KATIPUNERO;
      const isBatangKalye = this.selectedCharacter === PlayerCharacterId.BATANG_KALYE;
      const isMangangaso = this.selectedCharacter === PlayerCharacterId.MANGANGASO;
      const shot = isNanay
        ? this.nanay.update(
            dt,
            canShoot,
            this.player.bobPhase,
            this.player.moveSpeedRatio,
            this.zombies,
            (cash, headshot) => {
              this.kills += 1;
              if (headshot) this.headshots += 1;
              this.awardCash(cash, true, headshot);
            },
          )
        : isTambay
          ? this.tambay.update(
              dt,
              canShoot,
              this.player.bobPhase,
              this.player.moveSpeedRatio,
              this.arena.blockingMeshes,
              this.zombies,
              (cash, headshot) => {
                this.kills += 1;
                if (headshot) this.headshots += 1;
                this.awardCash(cash, true, headshot);
              },
            )
          : isKatipunero
            ? this.katipunero.update(
                dt,
                canShoot,
                this.player.bobPhase,
                this.player.moveSpeedRatio,
                this.zombies,
                (cash, headshot) => {
                  this.kills += 1;
                  if (headshot) this.headshots += 1;
                  this.awardCash(cash, true, headshot);
                },
              )
            : isBatangKalye
              ? this.batangKalye.update(
                  dt,
                  canShoot,
                  this.player.bobPhase,
                  this.player.moveSpeedRatio,
                  this.arena.blockingMeshes,
                  this.zombies,
                  (cash, headshot) => {
                    this.kills += 1;
                    if (headshot) this.headshots += 1;
                    this.awardCash(cash, true, headshot);
                  },
                )
              : isMangangaso
                ? this.mangangaso.update(
                    dt,
                    canShoot,
                    this.player.bobPhase,
                    this.player.moveSpeedRatio,
                    this.arena.blockingMeshes,
                    this.zombies,
                    (cash, headshot) => {
                      this.kills += 1;
                      if (headshot) this.headshots += 1;
                      this.awardCash(cash, true, headshot);
                    },
                  )
                : this.weapons.update(
            dt,
            canShoot,
            this.player.bobPhase,
            this.player.moveSpeedRatio,
            this.arena.blockingMeshes,
            this.zombies,
            (kick) => this.player.addRecoilKick(kick),
            (cash, headshot) => {
              this.kills += 1;
              if (headshot) this.headshots += 1;
              this.awardCash(cash, true, headshot);
            },
          );
      if (shot.fired) {
        this.ui.addCrosshairSpread(shot.crosshairSpread);
      }
      if (shot.hit) {
        this.ui.triggerHitmarker(shot.headshot);
      }

      // Update defenses (placement ghost preview & auto-turret scanning/firing)
      this.defenses.update(
        dt,
        this.playerFootPos,
        this.cameraWorldPos,
        this.zombies,
        this.weapons,
        (cash) => {
          this.kills += 1;
          this.awardCash(cash, true, false);
        },
      );

      // Update zombies AI
      if (activeSimulation) {
        this.zombies.update(
          dt,
          this.playerFootPos,
          this.cameraWorldPos,
          this.defenses,
          (dmg) => this.damagePlayer(dmg),
        );
      }

      // Wave clear check
      if (this.state === GameState.PLAYING && this.zombies.remainingCount === 0) {
        this.enterIntermission();
      }
    }

    // Update UI overlay snapshot (including Wave 15+ Aswang Boss bar!)
    const bossInfo = this.zombies.getActiveBossInfo();
    this.ui.update(
      dt,
      {
        state: this.state,
        wave: this.wave,
        intermissionTimer: Math.max(0, this.intermissionTimer),
        autoSkip: this.autoSkip,
        autoSkipTimer: Math.max(0, this.autoSkipTimer),
        zombiesRemaining: this.zombies.remainingCount,
        cash: this.cash,
        kills: this.kills,
        headshots: this.headshots,
        hp: this.hp,
        maxHp: this.playerMaxHp,
        weaponSlot: this.weapons.activeSlot,
        weaponName: this.weapons.getWeaponName(),
        magAmmo: this.weapons.getMagAmmo(),
        magSize: this.weapons.getMagSize(),
        reserveAmmo: this.weapons.getReserveAmmo(),
        infiniteReserve: this.weapons.isInfiniteReserve(),
        reloading: this.weapons.isReloading(),
        reloadProgress: this.weapons.getReloadProgress(),
        barricadeCount: this.defenses.barricadeCount,
        turretCount: this.defenses.turretCount,
        activePlacement: this.defenses.activePlacement,
        placementValid: this.defenses.placementValid,
        placementReason: this.defenses.placementReason,
        damageLevel: this.weapons.damageLevel,
        damageCost: this.weapons.getDamageCost(),
        fireRateLevel: this.weapons.fireRateLevel,
        fireRateMaxLevel: this.weapons.fireRateMaxLevel,
        fireRateCost: this.weapons.getFireRateCost(),
        medkitCost: MEDKIT_COST,
        barricadeCost: BARRICADE_COST,
        turretCost: TURRET_COST,
        muted: this.sfx.isMuted,
        shopOpen: this.shopOpen,
        pointerLocked: this.isPlayActive(),
        accuracy: this.weapons.getAccuracy(),
        totalCashEarned: this.totalCashEarned,
        bossActive: bossInfo !== null,
        bossName: bossInfo?.name ?? '',
        bossHp: bossInfo?.hp ?? 0,
        bossMaxHp: bossInfo?.maxHp ?? 1,
        bossSkillLabel: bossInfo?.skillLabel ?? '',
        characterId: this.selectedCharacter,
        nanaySlot: this.nanay.activeSlot,
        hangerCharges: this.nanay.hangerCharges,
        hangerMaxCharges: this.nanay.maxHangerCharges,
        hangerRechargeProgress: this.nanay.getRechargeProgress(),
        tambaySlot: this.tambay.activeSlot,
        molotovCharges: this.tambay.molotovCharges,
        molotovMaxCharges: this.tambay.maxMolotovCharges,
        molotovRechargeProgress: this.tambay.getRechargeProgress(),
        katipuneroSlot: this.katipunero.activeSlot,
        sipaReady: this.katipunero.sipaReady,
        sipaCooldownProgress: this.katipunero.getSipaCooldownProgress(),
        batangKalyeSlot: this.batangKalye.activeSlot,
        bbMag: this.batangKalye.bbMag,
        bbMagSize: this.batangKalye.bbMagSize,
        bbReloading: this.batangKalye.reloading,
        bbReloadProgress: this.batangKalye.getReloadProgress(),
        jolenCharges: this.batangKalye.jolenCharges,
        jolenMaxCharges: this.batangKalye.maxJolenCharges,
        jolenRechargeProgress: this.batangKalye.getJolenRechargeProgress(),
        mangangasoSlot: this.mangangaso.activeSlot,
        sibatCharges: this.mangangaso.sibatCharges,
        sibatMaxCharges: this.mangangaso.maxSibatCharges,
        sibatRechargeProgress: this.mangangaso.getSibatRechargeProgress(),
        suyakCharges: this.mangangaso.suyakCharges,
        suyakMaxCharges: this.mangangaso.maxSuyakCharges,
        suyakRechargeProgress: this.mangangaso.getSuyakRechargeProgress(),
      },
      this.player.moveSpeedRatio,
    );

    const inRun = this.state === GameState.PLAYING || this.state === GameState.INTERMISSION;
    let skillLabel = 'TRAP';
    let skillBadge = '';
    let skillReady = false;
    let showSkill = false;
    let showReload = false;

    if (this.selectedCharacter === PlayerCharacterId.NANAY) {
      skillLabel = 'HANGER';
      skillBadge = `x${this.nanay.hangerCharges}`;
      skillReady = this.nanay.hangerCharges > 0;
      showSkill = true;
    } else if (this.selectedCharacter === PlayerCharacterId.TAMBAY) {
      skillLabel = 'MOLOTOV';
      skillBadge = `x${this.tambay.molotovCharges}`;
      skillReady = this.tambay.molotovCharges > 0;
      showSkill = true;
    } else if (this.selectedCharacter === PlayerCharacterId.KATIPUNERO) {
      skillLabel = 'SIPA';
      skillBadge = this.katipunero.sipaReady
        ? 'RDY'
        : `${Math.round(this.katipunero.getSipaCooldownProgress() * 100)}%`;
      skillReady = this.katipunero.sipaReady;
      showSkill = true;
    } else if (this.selectedCharacter === PlayerCharacterId.BATANG_KALYE) {
      skillLabel = 'JOLEN';
      skillBadge = `x${this.batangKalye.jolenCharges}`;
      skillReady = this.batangKalye.jolenCharges > 0;
      showSkill = true;
      showReload = this.batangKalye.activeSlot === 'PELLET';
    } else if (this.selectedCharacter === PlayerCharacterId.MANGANGASO) {
      skillLabel = 'SUYAK';
      skillBadge = `x${this.mangangaso.suyakCharges}`;
      skillReady = this.mangangaso.suyakCharges > 0;
      showSkill = true;
    } else {
      showReload = true;
    }

    this.mobileControls.sync({
      visible: this.touchMode && inRun && !this.shopOpen && this.isPlayActive(),
      characterId: this.selectedCharacter,
      activePlacement: this.defenses.activePlacement,
      placementValid: this.defenses.placementValid,
      muted: this.sfx.isMuted,
      skillLabel,
      skillBadge,
      skillReady,
      showSkill,
      showReload,
    });

    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    installListeners.delete(this.handleInstallChange);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('orientationchange', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointerdown', this.handleFirstTouch);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.mobileControls.dispose();
    this.player.dispose();
    this.weapons.dispose();
    this.nanay.dispose();
    this.tambay.dispose();
    this.katipunero.dispose();
    this.batangKalye.dispose();
    this.mangangaso.dispose();
    this.zombies.dispose();
    this.defenses.dispose();
    this.world.free();
    this.renderer.dispose();
  }
}

function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    navigator.serviceWorker
      .register(swUrl, { scope: import.meta.env.BASE_URL })
      .then((reg) => {
        const triggerWarm = () => {
          reg.active?.postMessage({ type: 'WARM_ASSETS' });
        };
        if (reg.active) {
          window.setTimeout(triggerWarm, 2000);
        } else {
          reg.addEventListener('updatefound', () => {
            const worker = reg.installing;
            if (!worker) return;
            worker.addEventListener('statechange', () => {
              if (worker.state === 'activated') {
                window.setTimeout(triggerWarm, 1500);
              }
            });
          });
        }
      })
      .catch((err) => console.warn('Service worker registration failed:', err));
  });
}

async function bootstrap(): Promise<void> {
  registerServiceWorker();

  const app = document.querySelector<HTMLDivElement>('#app');
  if (!app) {
    throw new Error('Missing #app container element.');
  }

  // Initialize Rapier3D WASM before creating physics world
  await RAPIER.init();

  new ZombieRushGame(app);
}

void bootstrap();
