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
import { MultiplayerClient, type MpTransportMode } from './net/MultiplayerClient.ts';
import { RemotePlayersManager } from './net/RemotePlayersManager.ts';
import {
  round2,
  type ClientToHostMessage,
  type HostToClientMessage,
  type NetPlayerSnapshot,
  type NetScoreboardEntry,
  type SquadHudEntry,
} from './net/protocol.ts';
import type { PlayerTarget } from './enemies/ZombieManager.ts';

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
  private readonly mp: MultiplayerClient;
  private readonly remotePlayers: RemotePlayersManager;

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

  // Multiplayer runtime state
  private mpMode = false;
  private mpIsHost = false;
  private mpPlayers = new Map<string, NetPlayerSnapshot>();
  private mpGuestReviving = new Map<string, string | null>();
  private mpDowned = false;
  private mpReviveHeld = false;
  private mpTouchReviveHeld = false;
  private mpCurrentReviveTargetId: string | null = null;
  private mpSnapTimer = 0;
  private mpInputTimer = 0;
  private mpDefBeatTimer = 0;
  private mpDefDirty = false;
  private mpGuestZombiesRemaining = 0;
  private readonly mpTmpPlayerTargets: PlayerTarget[] = [];
  private readonly mpTmpFootPos = new THREE.Vector3();
  private readonly mpTmpAimDir = new THREE.Vector3();
  private readonly mpTmpAimEnd = new THREE.Vector3();

  private menuOrbitAngle = 0.65;
  private lastTime = 0;
  private rafId = 0;
  private readonly playerFootPos = new THREE.Vector3();
  private readonly cameraWorldPos = new THREE.Vector3();

  private readonly handleResize: () => void;
  private readonly handleKeyDown: (e: KeyboardEvent) => void;
  private readonly handleKeyUp: (e: KeyboardEvent) => void;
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
          this.player.setEnabled(!this.mpDowned);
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
    this.remotePlayers = new RemotePlayersManager(this.scene);

    this.mp = new MultiplayerClient({
      onStatusChange: (status, detail) => this.ui.setMpStatus(status, detail),
      onTransportChange: (transport) => this.ui.setMpTransport(transport),
      onRooms: (rooms) => this.ui.renderMpRooms(rooms),
      onRoomJoined: (room, youId, isHost) => {
        this.ui.setMpLanIps(this.mp.lanIps);
        this.ui.renderMpRoom(room, youId, isHost);
        const me = room.players.find((p) => p.id === youId);
        if (me) this.selectedCharacter = me.characterId;
      },
      onRoomState: (room) => {
        this.ui.renderMpRoom(room, this.mp.youId, this.mp.isHost);
        if (this.mpMode && this.mpIsHost) {
          this.zombies.setCoopPlayerCount(Math.max(1, room.players.length));
        }
      },
      onPeerLeft: (peerId) => {
        this.remotePlayers.removePlayer(peerId);
        this.mpPlayers.delete(peerId);
        this.mpGuestReviving.delete(peerId);
        if (this.mpMode && this.mpIsHost && this.mpPlayers.size > 0) {
          this.zombies.setCoopPlayerCount(this.mpPlayers.size);
          this.checkAllPlayersDowned();
        }
      },
      onHostLeft: (message) => {
        this.ui.showToast(message, 2.8);
        if (this.mpMode) {
          this.exitMultiplayerToMenu();
        } else {
          this.ui.renderMpRoom(null, this.mp.youId, false);
        }
      },
      onError: (message) => {
        this.sfx.playError();
        this.ui.showToast(message, 2.4);
      },
      onClientToHost: (fromId, msg) => this.handleClientToHostMessage(fromId, msg),
      onHostToClient: (msg) => this.handleHostToClientMessage(msg),
    });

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
      onOpenMultiplayer: () => void this.openMultiplayerLobby(),
      onCloseMultiplayer: () => {
        if (this.mp.inRoom) this.mp.leaveRoom();
        this.ui.renderMpRoom(null, this.mp.youId, false);
        this.ui.setMultiplayerLobbyOpen(false);
      },
      onMpConnectServer: (url) => {
        void this.mp.connect('LAN', url).then((ok) => {
          if (ok) {
            this.ui.setMpLanIps(this.mp.lanIps);
            this.mp.refreshRooms();
          }
        });
      },
      onMpSwitchTransport: (mode) => {
        if (this.mp.inRoom) this.mp.leaveRoom();
        this.ui.renderMpRoom(null, this.mp.youId, false);
        void this.mp.connect(mode).then((ok) => {
          if (ok && mode === 'LAN') {
            this.ui.setMpLanIps(this.mp.lanIps);
            this.mp.refreshRooms();
          }
        });
      },
      onMpRefreshRooms: () => this.mp.refreshRooms(),
      onMpCreateRoom: (playerName) => {
        this.mp.createRoom(playerName, this.selectedCharacter, `${playerName}'s Barangay`);
      },
      onMpJoinRoom: (code, playerName) => {
        if (!code.trim()) {
          this.ui.showToast('Ilagay muna ang 4-letter Room Code!', 1.8);
          return;
        }
        this.mp.joinRoom(code, playerName, this.selectedCharacter, true);
      },
      onMpLeaveRoom: () => {
        this.mp.leaveRoom();
        this.ui.renderMpRoom(null, this.mp.youId, false);
      },
      onMpSelectHero: (id) => {
        this.selectedCharacter = id;
        this.sfx.playBuy();
        this.mp.updateMember({ characterId: id });
      },
      onMpRename: (playerName) => this.mp.updateMember({ playerName }),
      onMpToggleAutoSkip: () => {
        if (!this.mp.isHostInRoom || !this.mp.room) return;
        this.mp.updateMember({ autoSkip: !this.mp.room.autoSkip });
      },
      onMpStartMatch: () => this.startMultiplayerAsHost(),
      onMpRematch: () => this.rematchToLobby(),
      onMpReturnMenu: () => this.exitMultiplayerToMenu(),
      onReviveHold: (holding) => {
        this.mpTouchReviveHeld = holding;
      },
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
    this.handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'KeyF') this.mpReviveHeld = false;
    };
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
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('mousedown', this.handleMouseDown);
    window.addEventListener('wheel', this.handleWheel, { passive: true });
    window.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointerdown', this.handleFirstTouch, { passive: true });
    document.addEventListener('visibilitychange', this.handleVisibilityChange);

    // Check if opened from an invite link (?join=CODE or ?join=CODE&mp=p2p)
    const params = new URLSearchParams(window.location.search);
    const joinCode = params.get('join');
    const mpParam = params.get('mp');
    if (joinCode) {
      this.ui.setMpJoinCode(joinCode);
      const mode: MpTransportMode = mpParam === 'p2p' ? 'P2P' : mpParam === 'lan' ? 'LAN' : 'AUTO';
      void this.openMultiplayerLobby(mode).then(() => {
        this.ui.showToast(`Code ${joinCode.toUpperCase()} handa na — i-tap ang SUMALI!`, 2.8);
      });
    }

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
    if (!inRun || this.shopOpen || !this.isPlayActive() || this.mpDowned) return;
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
    this.mpMode = false;
    this.mpIsHost = false;
    this.mpDowned = false;
    this.mpPlayers.clear();
    this.mpGuestReviving.clear();
    this.remotePlayers.clearAll();
    this.zombies.setRemoteGuestMode(false, null);
    this.zombies.setFxEmitter(null);
    this.zombies.setCoopPlayerCount(1);
    this.defenses.setRemoteGuestMode(false, null);
    this.defenses.setHostCallbacks(null, null);
    this.ui.setMultiplayerMode(false, false);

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
    let title = `WAVE ${waveNum}`;
    let sub = waveNum === 1 ? 'RAKRAKAN NA! BANTAYAN ANG PLAZA' : 'SUMUSUGOD NA ANG MGA ZOMBIE!';
    let duration = 2.6;
    if (bossIdx === 2) {
      title = `WAVE ${waveNum} · TIKBALANG CHARGER`;
      sub = append ? 'HUMANDA! SUMUSUGOD NA ANG KIDLAT-KABAYO!' : 'PATUMBAHIN ANG TIKBALANG CHARGER!';
      duration = 4.4;
    } else if (bossIdx === 1) {
      title = `WAVE ${waveNum} · KAPRE BRUTE`;
      sub = append ? 'NANDITO NA ANG HIGANTE NG BALETE!' : 'PATUMBAHIN ANG KAPRE BRUTE!';
      duration = 4.4;
    } else if (bossIdx === 0) {
      title = `WAVE ${waveNum} · ASWANG BOSS`;
      sub = append ? 'BUMABA NA ANG MAY-PAKPAK NA HALIMAW!' : 'PATUMBAHIN ANG ASWANG BOSS!';
      duration = 4.2;
    } else if (append) {
      title = `WAVE ${waveNum}`;
      sub = 'AUTO-SKIP! MAY BAGONG HORDE SA KALYE';
      duration = 2.4;
    }
    this.ui.showBanner(title, sub, false, duration);
    if (this.mpMode && this.mpIsHost) {
      this.mp.broadcastFromHost({ t: 'banner', title, sub, isClear: false, duration });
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

    if (this.mpMode && this.mpIsHost) {
      for (const [pid, p] of this.mpPlayers.entries()) {
        if (pid === this.mp.youId) {
          if (this.mpDowned) {
            this.mpDowned = false;
            this.hp = Math.round(this.playerMaxHp * 0.6);
            this.player.setEnabled(this.isPlayActive() && !this.shopOpen);
            this.ui.showToast('Nabuhay ka muli! (+60% HP)', 1.8);
          }
          p.downed = false;
          p.reviveProg = 0;
          p.hp = this.hp;
          p.cash = this.cash;
          p.totalCash = this.totalCashEarned;
          p.bar = this.defenses.barricadeCount;
          p.tur = this.defenses.turretCount;
        } else {
          if (p.downed) {
            p.downed = false;
            p.reviveProg = 0;
            p.hp = Math.round(p.maxHp * 0.6);
            this.mp.sendToClient(pid, { t: 'p_revived', hp: p.hp, byWaveClear: true });
          }
          p.cash += waveBonus;
          p.totalCash += waveBonus;
          if (p.char === PlayerCharacterId.TAMBAY) p.bar += 1;
          else if (p.char === PlayerCharacterId.KATIPUNERO && this.wave % 2 === 0) p.tur += 1;
          this.mp.sendToClient(pid, { t: 'p_cash', amount: waveBonus, showPopup: true });
        }
      }
    }

    this.sfx.playWaveClear();
    const title = `WAVE ${this.wave} MALINIS!`;
    const sub = this.autoSkip
      ? `+₱${waveBonus} BONUS · +90 BALA · [B] Tindahan · [5-9] Quick Buy`
      : `+₱${waveBonus} BONUS · +90 BALA · [G] Next Wave · [5-9] Quick Buy`;
    this.ui.showBanner(title, sub, true, 3.5);
    if (this.mpMode && this.mpIsHost) {
      this.mp.broadcastFromHost({ t: 'banner', title, sub, isClear: true, duration: 3.5 });
    }
  }

  private toggleAutoSkip(): void {
    if (this.mpMode && !this.mpIsHost) {
      this.ui.showToast('Si Host lang ang puwedeng magpalit ng Auto Skip.', 1.5);
      return;
    }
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
    if (this.mpMode && !this.mpIsHost) {
      this.ui.showToast('Si Host lang ang puwedeng mag-Next Wave.', 1.5);
      return;
    }
    this.setShopOpen(false);
    this.startWave(this.wave + 1);
  }

  private resumePointerLock(): void {
    this.sfx.unlock();
    if (this.state === GameState.PLAYING || this.state === GameState.INTERMISSION) {
      this.shopOpen = false;
      this.player.setEnabled(!this.mpDowned);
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
      this.player.setEnabled(!this.mpDowned);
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

    // Multiplayer guests forward shop purchases to host for authoritative wallet validation
    if (this.mpMode && !this.mpIsHost) {
      this.mp.sendToHost({ t: 'shop_buy', item });
      return;
    }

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

  private damagePlayer(amount: number, targetId?: string): void {
    if (this.state !== GameState.PLAYING && this.state !== GameState.INTERMISSION) return;

    // On multiplayer host, route damage to the hit teammate
    if (this.mpMode && this.mpIsHost && targetId && targetId !== this.mp.youId) {
      const p = this.mpPlayers.get(targetId);
      if (!p || p.downed) return;
      p.hp = Math.max(0, p.hp - amount);
      this.mp.sendToClient(targetId, { t: 'p_hit', dmg: amount });
      if (p.hp <= 0) {
        p.downed = true;
        p.reviveProg = 0;
        this.mp.broadcastFromHost({
          t: 'toast',
          msg: `Natumba si ${p.name}! I-revive gamit ang [F]!`,
          duration: 2.8,
        });
        this.ui.showToast(`Natumba si ${p.name}! I-revive gamit ang [F]!`, 2.8);
        this.checkAllPlayersDowned();
      }
      return;
    }

    if (this.mpDowned) return;
    this.hp = Math.max(0, this.hp - amount);
    this.sfx.playPlayerDamage();
    this.ui.triggerDamageFlash();

    if (this.hp <= 0) {
      if (this.mpMode) {
        this.mpDowned = true;
        this.releaseAllExternalTriggers();
        this.defenses.setPlacementMode(null);
        this.player.setEnabled(false);
        if (this.mpIsHost) {
          const selfRec = this.mpPlayers.get(this.mp.youId);
          if (selfRec) {
            selfRec.hp = 0;
            selfRec.downed = true;
            selfRec.reviveProg = 0;
          }
          this.checkAllPlayersDowned();
        }
        return;
      }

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
    if (e.code === 'KeyF') {
      this.mpReviveHeld = true;
    }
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

      // Pause zombie movement only in solo mode while unlocked (in multiplayer, world stays live!)
      const playActive = this.isPlayActive();
      const activeSimulation = this.mpMode || playActive || this.state === GameState.INTERMISSION;
      const isGuest = this.mpMode && !this.mpIsHost;

      if (!isGuest) {
        if (
          this.state === GameState.INTERMISSION &&
          this.autoSkip &&
          (this.mpMode || this.shopOpen || playActive || !this.touchMode)
        ) {
          this.intermissionTimer -= dt;
          if (this.intermissionTimer <= 0) {
            this.shopOpen = false;
            this.player.setEnabled(playActive && !this.mpDowned);
            this.startWave(this.wave + 1, false);
          }
        } else if (
          this.state === GameState.PLAYING &&
          this.autoSkip &&
          (this.mpMode || (playActive && !this.shopOpen))
        ) {
          // Stack the next wave every 10s even if zombies from the current wave remain!
          this.autoSkipTimer -= dt;
          if (this.autoSkipTimer <= 0) {
            const skipBonus = 35 + this.wave * 10;
            this.awardCash(skipBonus, true, false);
            this.weapons.refillReserveOnWaveClear();
            if (this.mpMode && this.mpIsHost) {
              for (const [pid, p] of this.mpPlayers.entries()) {
                if (pid === this.mp.youId) continue;
                p.cash += skipBonus;
                p.totalCash += skipBonus;
                this.mp.sendToClient(pid, { t: 'p_cash', amount: skipBonus, showPopup: true });
              }
            }
            this.startWave(this.wave + 1, true);
          }
        }
      }

      // Weapons / Nanay / Tambay Arsenal update
      const canShoot =
        playActive &&
        !this.shopOpen &&
        !this.mpDowned &&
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
        if (this.mpMode) {
          this.broadcastLocalShotFx(shot.headshot ? 0xffd447 : 0xffe07d);
        }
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

      // Update zombies AI (host/solo) or smooth interpolation (multiplayer guest)
      if (isGuest) {
        this.zombies.updateRemoteVisuals(dt, this.cameraWorldPos);
      } else if (activeSimulation) {
        let targets: PlayerTarget[] | undefined;
        if (this.mpMode && this.mpIsHost) {
          this.syncHostLocalPlayerRecord();
          this.mpTmpPlayerTargets.length = 0;
          for (const p of this.mpPlayers.values()) {
            this.mpTmpPlayerTargets.push({
              id: p.id,
              footPos: new THREE.Vector3(p.x, p.y, p.z),
              alive: !p.downed,
            });
          }
          targets = this.mpTmpPlayerTargets;
        }
        this.zombies.update(
          dt,
          this.playerFootPos,
          this.cameraWorldPos,
          this.defenses,
          (dmg, targetId) => this.damagePlayer(dmg, targetId),
          targets,
        );
      }

      // Multiplayer avatar smoothing, revives & network sync ticks
      if (this.mpMode) {
        this.remotePlayers.update(dt);
        this.updateMultiplayerReviveAndSync(dt);
      }

      // Wave clear check (host or solo)
      if (!isGuest && this.state === GameState.PLAYING && this.zombies.remainingCount === 0) {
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
        zombiesRemaining:
          this.mpMode && !this.mpIsHost
            ? this.mpGuestZombiesRemaining
            : this.zombies.remainingCount,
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
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('mousedown', this.handleMouseDown);
    window.removeEventListener('wheel', this.handleWheel);
    window.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointerdown', this.handleFirstTouch);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.mp.dispose();
    this.remotePlayers.dispose();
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

  // ==================== SAME-WIFI MULTIPLAYER CO-OP (MAX 5) ====================

  private async openMultiplayerLobby(mode: MpTransportMode = 'AUTO'): Promise<void> {
    this.sfx.unlock();
    this.ui.setMultiplayerLobbyOpen(true);
    this.ui.renderMpRoom(this.mp.room, this.mp.youId, this.mp.isHost);
    const ok = await this.mp.connect(mode);
    if (ok && this.mp.transport === 'LAN') {
      this.ui.setMpLanIps(this.mp.lanIps);
      this.mp.refreshRooms();
    }
  }

  private getHeroBaseMaxHp(charId: PlayerCharacterId): number {
    if (charId === PlayerCharacterId.TAMBAY) return 150;
    if (charId === PlayerCharacterId.KATIPUNERO) return 120;
    return 100;
  }

  private getSpawnPositionForSlot(slot: number, total: number): { x: number; z: number } {
    if (total <= 1) return { x: 0, z: 2.0 };
    const angle = (slot / total) * Math.PI * 2;
    const radius = 2.6;
    return {
      x: round2(Math.sin(angle) * radius),
      z: round2(Math.cos(angle) * radius),
    };
  }

  private startMultiplayerAsHost(): void {
    const room = this.mp.room;
    if (!room || !this.mp.isHost) return;
    this.sfx.unlock();

    this.mpMode = true;
    this.mpIsHost = true;
    this.mpDowned = false;
    this.mpPlayers.clear();
    this.mpGuestReviving.clear();
    this.remotePlayers.clearAll();
    this.autoSkip = room.autoSkip;

    const total = room.players.length;
    const spawns = room.players.map((m, idx) => {
      const sp = this.getSpawnPositionForSlot(idx, total);
      const maxHp = this.getHeroBaseMaxHp(m.characterId);
      const bar = m.characterId === PlayerCharacterId.TAMBAY ? 3 : 0;
      const tur = m.characterId === PlayerCharacterId.KATIPUNERO ? 1 : 0;
      this.mpPlayers.set(m.id, {
        id: m.id,
        name: m.name,
        char: m.characterId,
        slot: m.slot,
        isHost: m.isHost,
        x: sp.x,
        y: 1.5,
        z: sp.z,
        yaw: 0,
        pitch: 0,
        spd: 0,
        gnd: true,
        hp: maxHp,
        maxHp,
        downed: false,
        reviveProg: 0,
        kills: 0,
        hs: 0,
        cash: STARTING_CASH,
        totalCash: 0,
        bar,
        tur,
        dmgLv: 1,
        frLv: 1,
      });
      return {
        id: m.id,
        name: m.name,
        char: m.characterId,
        slot: m.slot,
        maxHp,
        x: sp.x,
        z: sp.z,
        bar,
        tur,
      };
    });

    const hostSpawn = spawns.find((s) => s.id === this.mp.youId) ?? spawns[0];
    this.selectedCharacter = hostSpawn.char;

    this.mp.setRoomStatus('PLAYING');
    this.mp.broadcastFromHost({
      t: 'game_start',
      wave: 1,
      autoSkip: this.autoSkip,
      spawns,
    });

    this.setupMatchWorld(hostSpawn.x, hostSpawn.z);
    this.zombies.setRemoteGuestMode(false, null);
    this.zombies.setCoopPlayerCount(total);
    this.zombies.setFxEmitter((fx) => {
      this.mp.broadcastFromHost({ t: 'z_fx', ...fx });
    });
    this.defenses.setRemoteGuestMode(false, null);
    this.defenses.setHostCallbacks(
      (evt) => this.mp.broadcastFromHost({ t: 'def_fire', ...evt }),
      () => {
        this.mpDefDirty = true;
      },
    );
    this.ui.setMultiplayerLobbyOpen(false);
    this.ui.setMultiplayerMode(true, true);
    this.mpSnapTimer = 0;
    this.mpDefBeatTimer = 0;
    this.mpDefDirty = true;
    this.startWave(1, false);
  }

  private startMultiplayerAsGuest(msg: Extract<HostToClientMessage, { t: 'game_start' }>): void {
    this.sfx.unlock();
    this.mpMode = true;
    this.mpIsHost = false;
    this.mpDowned = false;
    this.mpPlayers.clear();
    this.remotePlayers.clearAll();
    this.autoSkip = msg.autoSkip;
    this.mpGuestZombiesRemaining = 0;

    const mySpawn = msg.spawns.find((s) => s.id === this.mp.youId);
    if (mySpawn) {
      this.selectedCharacter = mySpawn.char;
    }

    this.setupMatchWorld(mySpawn?.x ?? 0, mySpawn?.z ?? 2.0);
    if (mySpawn) {
      this.playerMaxHp = mySpawn.maxHp;
      this.hp = mySpawn.maxHp;
      this.defenses.barricadeCount = mySpawn.bar;
      this.defenses.turretCount = mySpawn.tur;
    }

    this.zombies.setFxEmitter(null);
    this.zombies.setRemoteGuestMode(true, {
      onRequestDamage: (zId, dmg, hs) => {
        this.mp.sendToHost({ t: 'z_dmg', zId, dmg: round2(dmg), hs });
      },
      onRequestCc: (zId, stun, kbX, kbZ, kbStr) => {
        this.mp.sendToHost({ t: 'z_cc', zId, stun, kbX, kbZ, kbStr });
      },
    });

    this.defenses.setHostCallbacks(null, null);
    this.defenses.setRemoteGuestMode(true, (defType, pos, yaw) => {
      this.mp.sendToHost({
        t: 'place_def',
        defType,
        x: round2(pos.x),
        y: round2(pos.y),
        z: round2(pos.z),
        yaw: round2(yaw),
      });
    });

    this.ui.setMultiplayerLobbyOpen(false);
    this.ui.setMultiplayerMode(true, false);
    this.mpInputTimer = 0;
  }

  private setupMatchWorld(spawnX: number, spawnZ: number): void {
    this.zombies.clearAll();
    this.defenses.clearAll();
    this.weapons.reset();
    this.nanay.reset();
    this.tambay.reset();
    this.katipunero.reset();
    this.batangKalye.reset();
    this.mangangaso.reset();
    this.player.resetAt(spawnX, spawnZ, 0);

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
    this.playerMaxHp = this.getHeroBaseMaxHp(this.selectedCharacter);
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
  }

  private handleClientToHostMessage(fromId: string, msg: ClientToHostMessage): void {
    if (!this.mpMode || !this.mpIsHost) return;
    const player = this.mpPlayers.get(fromId);
    if (!player) return;

    switch (msg.t) {
      case 'p_state': {
        player.x = msg.x;
        player.y = msg.y;
        player.z = msg.z;
        player.yaw = msg.yaw;
        player.pitch = msg.pitch;
        player.spd = msg.spd;
        player.gnd = msg.gnd;
        this.mpGuestReviving.set(fromId, msg.revivingId);
        break;
      }
      case 'z_dmg': {
        const res = this.zombies.damageZombie(msg.zId, msg.dmg, msg.hs);
        if (res.killed) {
          player.kills += 1;
          if (msg.hs) player.hs += 1;
          player.cash += res.cashDrop;
          player.totalCash += res.cashDrop;
          this.mp.broadcastFromHost({
            t: 'z_kill',
            zId: msg.zId,
            killerId: fromId,
            cash: res.cashDrop,
            hs: msg.hs,
          });
        }
        break;
      }
      case 'z_cc': {
        if (msg.stun && msg.stun > 0) {
          this.zombies.stunZombie(msg.zId, msg.stun);
        }
        if (msg.kbStr && msg.kbStr > 0 && msg.kbX !== undefined && msg.kbZ !== undefined) {
          this.zombies.applyKnockback(msg.zId, new THREE.Vector3(msg.kbX, 0, msg.kbZ), msg.kbStr);
        }
        break;
      }
      case 'shop_buy': {
        this.processGuestShopPurchase(player, msg.item);
        break;
      }
      case 'place_def': {
        const isBar = msg.defType === DefenseType.BARRICADE;
        if (isBar && player.bar <= 0) return;
        if (!isBar && player.tur <= 0) return;
        if (isBar) player.bar -= 1;
        else player.tur -= 1;
        this.defenses.spawnDefenseForOwner(
          msg.defType,
          new THREE.Vector3(msg.x, msg.y, msg.z),
          msg.yaw,
          {
            isYero: isBar && player.char === PlayerCharacterId.TAMBAY,
            isLantaka: !isBar && player.char === PlayerCharacterId.KATIPUNERO,
            maxHp: isBar ? (player.char === PlayerCharacterId.TAMBAY ? 420 : 220) : 260,
            ownerDmgMult: 1 + (player.dmgLv - 1) * 0.35,
          },
        );
        this.mpDefDirty = true;
        break;
      }
      case 'fx_shot': {
        this.weapons.spawnTracer(
          new THREE.Vector3(msg.fromX, msg.fromY, msg.fromZ),
          new THREE.Vector3(msg.toX, msg.toY, msg.toZ),
          msg.color,
        );
        this.remotePlayers.triggerAttackPulse(fromId);
        this.mp.broadcastFromHost({
          t: 'fx_shot',
          fromId,
          fromX: msg.fromX,
          fromY: msg.fromY,
          fromZ: msg.fromZ,
          toX: msg.toX,
          toY: msg.toY,
          toZ: msg.toZ,
          color: msg.color,
        });
        break;
      }
    }
  }

  private processGuestShopPurchase(p: NetPlayerSnapshot, item: ShopItemId): void {
    let ok = false;
    let message = '';

    if (item === ShopItemId.DAMAGE) {
      const cost = 75 + (p.dmgLv - 1) * 50;
      if (p.cash >= cost) {
        p.cash -= cost;
        p.dmgLv += 1;
        ok = true;
        message = `Lakas ng Bala: Level ${p.dmgLv}!`;
      } else {
        message = `Kulang ang peso! Kailangan ₱${cost}`;
      }
    } else if (item === ShopItemId.FIRE_RATE) {
      const cost = 80 + (p.frLv - 1) * 55;
      if (p.frLv >= this.weapons.fireRateMaxLevel) {
        message = 'Max level na ang Bilis ng Putok!';
      } else if (p.cash >= cost) {
        p.cash -= cost;
        p.frLv += 1;
        ok = true;
        message = `Bilis ng Putok: Level ${p.frLv}!`;
      } else {
        message = `Kulang ang peso! Kailangan ₱${cost}`;
      }
    } else if (item === ShopItemId.MEDKIT) {
      if (p.hp >= p.maxHp) {
        message = 'Puno na ang buhay mo!';
      } else if (p.cash >= MEDKIT_COST) {
        p.cash -= MEDKIT_COST;
        p.hp = Math.min(p.maxHp, p.hp + 50);
        ok = true;
        message = 'Gumaling +50 Buhay!';
      } else {
        message = `Kulang ang peso! Kailangan ₱${MEDKIT_COST}`;
      }
    } else if (item === ShopItemId.BARRICADE) {
      if (p.cash >= BARRICADE_COST) {
        p.cash -= BARRICADE_COST;
        p.bar += 1;
        ok = true;
        message = `Yero Barricade handa na! (${p.bar} hawak)`;
      } else {
        message = `Kulang ang peso! Kailangan ₱${BARRICADE_COST}`;
      }
    } else if (item === ShopItemId.TURRET) {
      if (p.cash >= TURRET_COST) {
        p.cash -= TURRET_COST;
        p.tur += 1;
        ok = true;
        message = `Auto-Turret handa na! (${p.tur} hawak)`;
      } else {
        message = `Kulang ang peso! Kailangan ₱${TURRET_COST}`;
      }
    }

    this.mp.sendToClient(p.id, {
      t: 'shop_ack',
      ok,
      item,
      message,
      cash: p.cash,
      totalCash: p.totalCash,
      hp: p.hp,
      maxHp: p.maxHp,
      dmgLv: p.dmgLv,
      frLv: p.frLv,
      bar: p.bar,
      tur: p.tur,
    });
  }

  private handleHostToClientMessage(msg: HostToClientMessage): void {
    switch (msg.t) {
      case 'game_start':
        this.startMultiplayerAsGuest(msg);
        break;
      case 'world_snap': {
        if (!this.mpMode || this.mpIsHost) return;
        this.state = msg.state;
        this.wave = msg.wave;
        this.intermissionTimer = msg.intermissionTimer;
        this.autoSkip = msg.autoSkip;
        this.autoSkipTimer = msg.autoSkipTimer;
        this.mpGuestZombiesRemaining = msg.zombiesRemaining;

        const me = msg.players.find((p) => p.id === this.mp.youId);
        if (me) {
          this.hp = me.hp;
          this.playerMaxHp = me.maxHp;
          this.mpDowned = me.downed;
          this.kills = me.kills;
          this.headshots = me.hs;
          this.cash = me.cash;
          this.totalCashEarned = me.totalCash;
          this.defenses.barricadeCount = me.bar;
          this.defenses.turretCount = me.tur;
          if (me.bar === 0 && this.defenses.activePlacement === DefenseType.BARRICADE) {
            this.defenses.setPlacementMode(null);
            this.showActiveCharacterWeapon();
          } else if (me.tur === 0 && this.defenses.activePlacement === DefenseType.TURRET) {
            this.defenses.setPlacementMode(null);
            this.showActiveCharacterWeapon();
          }
        }

        this.remotePlayers.syncPlayers(msg.players, this.mp.youId);
        this.zombies.applyNetSnapshots(msg.zombies, msg.boss);
        this.ui.updateSquadHud(this.toSquadHudEntries(msg.players));
        break;
      }
      case 'def_snap':
        this.defenses.applyNetSnapshots(msg.defs);
        break;
      case 'def_fire':
        this.defenses.triggerRemoteFire(msg, this.weapons);
        break;
      case 'fx_shot':
        if (msg.fromId !== this.mp.youId) {
          this.weapons.spawnTracer(
            new THREE.Vector3(msg.fromX, msg.fromY, msg.fromZ),
            new THREE.Vector3(msg.toX, msg.toY, msg.toZ),
            msg.color,
          );
          this.remotePlayers.triggerAttackPulse(msg.fromId);
        }
        break;
      case 'z_kill':
        this.zombies.triggerRemoteKill(msg.zId);
        if (msg.killerId === this.mp.youId) {
          this.ui.spawnCashFloat(msg.cash, msg.hs);
        }
        break;
      case 'z_fx':
        this.zombies.spawnRemoteFx(msg);
        break;
      case 'p_hit':
        this.sfx.playPlayerDamage();
        this.ui.triggerDamageFlash();
        this.hp = Math.max(0, this.hp - msg.dmg);
        if (this.hp <= 0) {
          this.mpDowned = true;
          this.releaseAllExternalTriggers();
          this.defenses.setPlacementMode(null);
          this.player.setEnabled(false);
        }
        break;
      case 'p_revived':
        this.mpDowned = false;
        this.hp = msg.hp;
        this.player.setEnabled(this.isPlayActive() && !this.shopOpen);
        this.sfx.playBuy();
        this.ui.showToast(
          msg.byWaveClear ? 'Nabuhay ka muli! (+60% HP)' : 'Na-revive ka ng kakampi!',
          2.0,
        );
        break;
      case 'p_cash':
        if (msg.showPopup) {
          this.ui.spawnCashFloat(msg.amount, Boolean(msg.hs));
        }
        break;
      case 'shop_ack': {
        this.cash = msg.cash;
        this.totalCashEarned = msg.totalCash;
        this.hp = msg.hp;
        this.playerMaxHp = msg.maxHp;
        this.weapons.damageLevel = msg.dmgLv;
        this.nanay.damageLevel = msg.dmgLv;
        this.tambay.damageLevel = msg.dmgLv;
        this.katipunero.damageLevel = msg.dmgLv;
        this.batangKalye.damageLevel = msg.dmgLv;
        this.mangangaso.damageLevel = msg.dmgLv;
        this.weapons.fireRateLevel = msg.frLv;
        this.nanay.fireRateLevel = msg.frLv;
        this.tambay.fireRateLevel = msg.frLv;
        this.katipunero.fireRateLevel = msg.frLv;
        this.batangKalye.fireRateLevel = msg.frLv;
        this.mangangaso.fireRateLevel = msg.frLv;
        this.defenses.lantakaDmgMult = 1 + (msg.dmgLv - 1) * 0.35;
        this.defenses.barricadeCount = msg.bar;
        this.defenses.turretCount = msg.tur;
        if (msg.ok) this.sfx.playBuy();
        else this.sfx.playError();
        this.ui.showToast(msg.message, 1.5);
        break;
      }
      case 'banner':
        if (msg.isClear) this.sfx.playWaveClear();
        else this.sfx.playWaveStart();
        this.ui.showBanner(msg.title, msg.sub, Boolean(msg.isClear), msg.duration ?? 2.6);
        break;
      case 'toast':
        this.ui.showToast(msg.msg, msg.duration ?? 1.8);
        break;
      case 'game_over':
        this.enterGameOverUI(msg.wave, msg.scoreboard);
        break;
      case 'rematch_lobby':
        this.returnToLobbyClean();
        break;
    }
  }

  private broadcastLocalShotFx(color: number): void {
    this.camera.getWorldDirection(this.mpTmpAimDir);
    this.mpTmpAimEnd.copy(this.cameraWorldPos).addScaledVector(this.mpTmpAimDir, 28);
    const fx = {
      fromX: round2(this.cameraWorldPos.x),
      fromY: round2(this.cameraWorldPos.y - 0.12),
      fromZ: round2(this.cameraWorldPos.z),
      toX: round2(this.mpTmpAimEnd.x),
      toY: round2(this.mpTmpAimEnd.y),
      toZ: round2(this.mpTmpAimEnd.z),
      color,
    };
    if (this.mpIsHost) {
      this.mp.broadcastFromHost({ t: 'fx_shot', fromId: this.mp.youId, ...fx });
    } else {
      this.mp.sendToHost({ t: 'fx_shot', ...fx });
    }
  }

  private syncHostLocalPlayerRecord(): void {
    const selfRec = this.mpPlayers.get(this.mp.youId);
    if (!selfRec) return;
    selfRec.x = round2(this.playerFootPos.x);
    selfRec.y = round2(this.playerFootPos.y);
    selfRec.z = round2(this.playerFootPos.z);
    selfRec.yaw = round2(this.player.getYaw());
    selfRec.pitch = round2(this.player.getPitch());
    selfRec.spd = round2(this.player.moveSpeedRatio);
    selfRec.gnd = this.player.isGrounded;
    selfRec.hp = Math.ceil(this.hp);
    selfRec.maxHp = this.playerMaxHp;
    selfRec.downed = this.mpDowned;
    selfRec.kills = this.kills;
    selfRec.hs = this.headshots;
    selfRec.cash = this.cash;
    selfRec.totalCash = this.totalCashEarned;
    selfRec.bar = this.defenses.barricadeCount;
    selfRec.tur = this.defenses.turretCount;
    selfRec.dmgLv = this.weapons.damageLevel;
    selfRec.frLv = this.weapons.fireRateLevel;
  }

  private updateMultiplayerReviveAndSync(dt: number): void {
    // Detect nearby downed teammate for local revive prompt
    const nearbyDowned = !this.mpDowned
      ? this.remotePlayers.getDownedNearby(this.playerFootPos, 2.8)
      : null;
    const holdingRevive = this.mpReviveHeld || this.mpTouchReviveHeld;
    this.mpCurrentReviveTargetId = nearbyDowned && holdingRevive ? nearbyDowned.id : null;
    this.ui.setDownedAndReviveUI(
      this.mpDowned,
      nearbyDowned ? nearbyDowned.name : null,
      nearbyDowned ? nearbyDowned.reviveProg : 0,
    );

    if (this.mpIsHost) {
      // Advance revives for all downed players on host
      for (const target of this.mpPlayers.values()) {
        if (!target.downed) {
          target.reviveProg = 0;
          continue;
        }
        let revivers = 0;
        // Host reviving?
        if (this.mpCurrentReviveTargetId === target.id && !this.mpDowned) {
          revivers += 1;
        }
        // Any guest reviving?
        for (const [gid, revTarget] of this.mpGuestReviving.entries()) {
          if (revTarget !== target.id) continue;
          const gp = this.mpPlayers.get(gid);
          if (!gp || gp.downed) continue;
          const dist = Math.hypot(gp.x - target.x, gp.z - target.z);
          if (dist < 3.4) revivers += 1;
        }
        if (revivers > 0) {
          target.reviveProg = Math.min(1, target.reviveProg + (dt * revivers) / 2.2);
          if (target.reviveProg >= 1) {
            target.downed = false;
            target.reviveProg = 0;
            target.hp = Math.round(target.maxHp * 0.5);
            if (target.id === this.mp.youId) {
              this.mpDowned = false;
              this.hp = target.hp;
              this.player.setEnabled(this.isPlayActive() && !this.shopOpen);
              this.sfx.playBuy();
              this.ui.showToast('Na-revive ka ng kakampi!', 1.8);
            } else {
              this.mp.sendToClient(target.id, { t: 'p_revived', hp: target.hp });
            }
          }
        } else {
          target.reviveProg = Math.max(0, target.reviveProg - dt * 0.4);
        }
      }

      // Sync remote avatars & squad HUD on host
      const list = [...this.mpPlayers.values()];
      this.remotePlayers.syncPlayers(list, this.mp.youId);
      this.ui.updateSquadHud(this.toSquadHudEntries(list));

      // Broadcast compact world snapshot ~14 Hz
      this.mpSnapTimer -= dt;
      if (this.mpSnapTimer <= 0) {
        this.mpSnapTimer = 0.072;
        this.mp.broadcastFromHost({
          t: 'world_snap',
          state: this.state,
          wave: this.wave,
          intermissionTimer: round2(Math.max(0, this.intermissionTimer)),
          autoSkip: this.autoSkip,
          autoSkipTimer: round2(Math.max(0, this.autoSkipTimer)),
          zombiesRemaining: this.zombies.remainingCount,
          boss: this.zombies.getActiveBossInfo(),
          players: list,
          zombies: this.zombies.exportNetSnapshots(),
        });
      }

      // Broadcast defenses on change + 2 Hz heartbeat for HP bars
      this.mpDefBeatTimer -= dt;
      if (this.mpDefDirty || this.mpDefBeatTimer <= 0) {
        this.mpDefDirty = false;
        this.mpDefBeatTimer = 0.5;
        this.mp.broadcastFromHost({
          t: 'def_snap',
          defs: this.defenses.exportNetSnapshots(),
        });
      }
    } else {
      // Guest sends local transform/input at ~18 Hz
      this.mpInputTimer -= dt;
      if (this.mpInputTimer <= 0) {
        this.mpInputTimer = 0.055;
        this.player.getFootPosition(this.mpTmpFootPos);
        this.mp.sendToHost({
          t: 'p_state',
          x: round2(this.mpTmpFootPos.x),
          y: round2(this.mpTmpFootPos.y),
          z: round2(this.mpTmpFootPos.z),
          yaw: round2(this.player.getYaw()),
          pitch: round2(this.player.getPitch()),
          spd: round2(this.player.moveSpeedRatio),
          gnd: this.player.isGrounded,
          revivingId: this.mpCurrentReviveTargetId,
        });
      }
    }
  }

  private toSquadHudEntries(list: NetPlayerSnapshot[]): SquadHudEntry[] {
    return list
      .slice()
      .sort((a, b) => a.slot - b.slot)
      .map((p) => ({
        id: p.id,
        name: p.name,
        char: p.char,
        slot: p.slot,
        isYou: p.id === this.mp.youId,
        isHost: p.isHost,
        hp: p.hp,
        maxHp: p.maxHp,
        downed: p.downed,
        kills: p.kills,
      }));
  }

  private checkAllPlayersDowned(): void {
    if (!this.mpMode || !this.mpIsHost) return;
    if (this.state === GameState.GAME_OVER) return;
    const anyAlive = [...this.mpPlayers.values()].some((p) => !p.downed);
    if (anyAlive) return;

    const scoreboard: NetScoreboardEntry[] = [...this.mpPlayers.values()].map((p) => ({
      id: p.id,
      name: p.name,
      char: p.char,
      slot: p.slot,
      kills: p.kills,
      hs: p.hs,
      totalCash: p.totalCash,
    }));
    this.mp.broadcastFromHost({ t: 'game_over', wave: this.wave, scoreboard });
    this.enterGameOverUI(this.wave, scoreboard);
  }

  private enterGameOverUI(wave: number, scoreboard: NetScoreboardEntry[]): void {
    this.wave = wave;
    this.state = GameState.GAME_OVER;
    this.shopOpen = false;
    this.touchEngaged = false;
    this.mpDowned = false;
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
    if (!this.touchMode) this.player.unlock();
    this.sfx.playGameOver();
    this.ui.showMultiplayerGameOver(wave, scoreboard, this.mpIsHost);
  }

  private rematchToLobby(): void {
    if (!this.mpMode || !this.mpIsHost) return;
    this.mp.setRoomStatus('LOBBY');
    this.mp.broadcastFromHost({ t: 'rematch_lobby' });
    this.returnToLobbyClean();
  }

  private returnToLobbyClean(): void {
    this.zombies.clearAll();
    this.defenses.clearAll();
    this.remotePlayers.clearAll();
    this.zombies.setRemoteGuestMode(false, null);
    this.zombies.setFxEmitter(null);
    this.zombies.setCoopPlayerCount(1);
    this.defenses.setRemoteGuestMode(false, null);
    this.defenses.setHostCallbacks(null, null);
    this.mpMode = false;
    this.mpDowned = false;
    this.shopOpen = false;
    this.state = GameState.MENU;
    this.player.setEnabled(false);
    if (!this.touchMode) this.player.unlock();
    this.ui.setMultiplayerMode(false, false);
    this.ui.setMultiplayerLobbyOpen(true);
    this.ui.renderMpRoom(this.mp.room, this.mp.youId, this.mp.isHost);
  }

  private exitMultiplayerToMenu(): void {
    if (this.mp.inRoom) this.mp.leaveRoom();
    this.zombies.clearAll();
    this.defenses.clearAll();
    this.remotePlayers.clearAll();
    this.zombies.setRemoteGuestMode(false, null);
    this.zombies.setFxEmitter(null);
    this.zombies.setCoopPlayerCount(1);
    this.defenses.setRemoteGuestMode(false, null);
    this.defenses.setHostCallbacks(null, null);
    this.mpMode = false;
    this.mpIsHost = false;
    this.mpDowned = false;
    this.shopOpen = false;
    this.state = GameState.MENU;
    this.player.setEnabled(false);
    if (!this.touchMode) this.player.unlock();
    this.ui.setMultiplayerMode(false, false);
    this.ui.renderMpRoom(null, this.mp.youId, false);
    this.ui.setMultiplayerLobbyOpen(false);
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
