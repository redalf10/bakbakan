import { DefenseType, GameState, PlayerCharacterId, ShopItemId, WeaponSlot } from '../types.ts';
import type { HudSnapshot } from '../types.ts';

export type SlotTapTarget = 'SLOT1' | 'SLOT2' | 'SKILL' | 'BARRICADE' | 'TURRET' | 'SHOP';

export interface UIActions {
  onPlay: () => void;
  onSelectCharacter: (id: PlayerCharacterId) => void;
  onResume: () => void;
  onCloseShop: () => void;
  onSkipIntermission: () => void;
  onToggleAutoSkip: () => void;
  onBuyItem: (item: ShopItemId) => void;
  onRestart: () => void;
  onInstallApp?: () => void;
  onSlotTap?: (slot: SlotTapTarget) => void;
}

/**
 * Clean HTML/CSS overlay layered over the Three.js canvas:
 * Menu, Pause/Resume, Dynamic Crosshair + Hitmarkers, HUD, Intermission Shop, and Game Over.
 */
export class UIManager {
  public readonly root: HTMLElement;
  private readonly actions: UIActions;

  // Dynamic elements
  private damageVignette!: HTMLDivElement;
  private lowHpPulse!: HTMLDivElement;
  private crosshairEl!: HTMLDivElement;
  private xhTop!: HTMLDivElement;
  private xhBottom!: HTMLDivElement;
  private xhLeft!: HTMLDivElement;
  private xhRight!: HTMLDivElement;
  private hitmarkerEl!: HTMLDivElement;

  private hudEl!: HTMLDivElement;
  private waveBadgeEl!: HTMLDivElement;
  private zombiesPillEl!: HTMLDivElement;
  private muteLabelEl!: HTMLSpanElement;
  private hudAutoSkipBtn!: HTMLButtonElement;
  private hudAutoSkipLabel!: HTMLSpanElement;
  private cashValueEl!: HTMLDivElement;
  private killsValEl!: HTMLSpanElement;
  private hsValEl!: HTMLSpanElement;
  private hpValueEl!: HTMLDivElement;
  private hpTrailEl!: HTMLDivElement;
  private hpFillEl!: HTMLDivElement;
  private weaponNameEl!: HTMLDivElement;
  private ammoMagEl!: HTMLSpanElement;
  private ammoReserveEl!: HTMLSpanElement;
  private reloadWrapEl!: HTMLDivElement;
  private reloadFillEl!: HTMLDivElement;
  private placementHintEl!: HTMLDivElement;

  private slotRifle!: HTMLDivElement;
  private slotPistol!: HTMLDivElement;
  private slotHanger!: HTMLDivElement;
  private slotHangerCount!: HTMLSpanElement;
  private slotBarricade!: HTMLDivElement;
  private slotBarricadeCount!: HTMLSpanElement;
  private slotTurret!: HTMLDivElement;
  private slotTurretCount!: HTMLSpanElement;
  private slotShop!: HTMLDivElement;

  private bossHudEl!: HTMLDivElement;
  private bossNameEl!: HTMLDivElement;
  private bossSkillEl!: HTMLDivElement;
  private bossHpTextEl!: HTMLDivElement;
  private bossHpFillEl!: HTMLDivElement;

  private waveBannerEl!: HTMLDivElement;
  private waveBannerTitleEl!: HTMLDivElement;
  private waveBannerSubEl!: HTMLDivElement;
  private cashPopupsEl!: HTMLDivElement;
  private toastEl!: HTMLDivElement;

  private menuOverlay!: HTMLDivElement;
  private installBtn!: HTMLButtonElement;
  private installOverlay!: HTMLDivElement;
  private installStepsEl!: HTMLDivElement;
  private pauseOverlay!: HTMLDivElement;
  private touchMode = false;
  private shopOverlay!: HTMLDivElement;
  private shopSubtitleEl!: HTMLDivElement;
  private shopCashEl!: HTMLDivElement;
  private shopHpEl!: HTMLDivElement;
  private shopSkipBtn!: HTMLButtonElement;
  private shopAutoSkipBtn!: HTMLButtonElement;
  private shopAutoSkipLabel!: HTMLSpanElement;
  private shopItems: Record<ShopItemId, { meta: HTMLDivElement; btn: HTMLButtonElement }> =
    {} as Record<ShopItemId, { meta: HTMLDivElement; btn: HTMLButtonElement }>;

  private gameOverOverlay!: HTMLDivElement;
  private goWaveEl!: HTMLDivElement;
  private goKillsEl!: HTMLDivElement;
  private goCashEl!: HTMLDivElement;
  private goAccEl!: HTMLDivElement;
  private goHsEl!: HTMLDivElement;

  // Juice timers
  private crosshairSpread = 0;
  private hitmarkerTimer = 0;
  private hitmarkerHeadshot = false;
  private damageFlash = 0;
  private bannerTimer = 0;
  private toastTimer = 0;
  private lastCash = -1;
  private cashPopTimer = 0;

  constructor(container: HTMLElement, actions: UIActions) {
    this.actions = actions;
    this.root = document.createElement('div');
    this.root.className = 'ui-layer';
    container.appendChild(this.root);

    this.buildDOM();
    this.bindButtons();
  }

  private buildDOM(): void {
    this.root.innerHTML = `
      <div class="damage-vignette" data-el="damageVignette"></div>
      <div class="low-hp-pulse hidden" data-el="lowHpPulse"></div>

      <!-- Crosshair & Hitmarker -->
      <div class="crosshair hidden" data-el="crosshair">
        <div class="xh-dot"></div>
        <div class="xh-tick xh-top" data-el="xhTop"></div>
        <div class="xh-tick xh-bottom" data-el="xhBottom"></div>
        <div class="xh-tick xh-left" data-el="xhLeft"></div>
        <div class="xh-tick xh-right" data-el="xhRight"></div>
      </div>
      <div class="hitmarker hidden" data-el="hitmarker">
        <div class="hm-line hm-1"></div>
        <div class="hm-line hm-2"></div>
        <div class="hm-line hm-3"></div>
        <div class="hm-line hm-4"></div>
      </div>

      <!-- In-Game HUD -->
      <div class="hud hidden" data-el="hud">
        <div class="hud-top-left">
          <div class="hud-card pinoy-trim">
            <div class="wave-row">
              <div class="wave-badge" data-el="waveBadge">WAVE 1</div>
              <div class="zombies-pill" data-el="zombiesPill">8 NATITIRA</div>
            </div>
            <div class="hud-sub-info">
              <span>[B] Tindahan</span>
              <span>[5-9] Quick Buy</span>
              <span data-el="muteLabel">[M] Tunog ON</span>
            </div>
            <button type="button" class="hud-autoskip-btn on" data-btn="autoSkipHud" aria-pressed="true" title="Kapag ON, kusang magsisimula ang susunod na wave kada 10s">
              <span class="hud-autoskip-dot"></span>
              <span data-el="hudAutoSkipLabel">Auto Skip: ON (10s)</span>
            </button>
          </div>
        </div>

        <div class="hud-top-right">
          <div class="hud-card cash-card pinoy-trim">
            <span class="cash-label">PESO</span>
            <div class="cash-value" data-el="cashValue">₱100</div>
          </div>
          <div class="hud-card stats-mini">
            <span>PATAY: <strong data-el="killsVal">0</strong></span>
            <span>SAPOL: <strong data-el="hsVal">0</strong></span>
          </div>
        </div>

        <div class="boss-hud hidden" data-el="bossHud">
          <div class="boss-header">
            <div class="boss-name" data-el="bossName">ASWANG BOSS</div>
            <div class="boss-skill hidden" data-el="bossSkill"></div>
            <div class="boss-hp-text" data-el="bossHpText">2400 / 2400</div>
          </div>
          <div class="boss-bar-track">
            <div class="boss-bar-fill" data-el="bossHpFill" style="width: 100%"></div>
          </div>
        </div>

        <div class="hud-bottom-left">
          <div class="hud-card pinoy-trim">
            <div class="hp-header">
              <span class="hp-label">BUHAY</span>
              <div class="hp-value" data-el="hpValue">100 / 100</div>
            </div>
            <div class="hp-bar-track">
              <div class="hp-bar-trail" data-el="hpTrail" style="width: 100%"></div>
              <div class="hp-bar-fill" data-el="hpFill" style="width: 100%"></div>
            </div>
          </div>
        </div>

        <div class="hud-bottom-center">
          <div class="placement-hint hidden" data-el="placementHint"></div>
          <div class="slot-strip">
            <div class="slot-box active" data-el="slotRifle">
              <span class="slot-key">1</span>
              <span class="slot-name">RIPLE</span>
            </div>
            <div class="slot-box" data-el="slotPistol">
              <span class="slot-key">2</span>
              <span class="slot-name">PISTOL</span>
            </div>
            <div class="slot-box hidden" data-el="slotHanger">
              <span class="slot-key">E</span>
              <span class="slot-name">HANGER</span>
              <span class="slot-count" data-el="slotHangerCount">x4</span>
            </div>
            <div class="slot-box" data-el="slotBarricade">
              <span class="slot-key">3</span>
              <span class="slot-name">HARANG</span>
              <span class="slot-count" data-el="slotBarricadeCount">x0</span>
            </div>
            <div class="slot-box" data-el="slotTurret">
              <span class="slot-key">4</span>
              <span class="slot-name">TURRET</span>
              <span class="slot-count" data-el="slotTurretCount">x0</span>
            </div>
            <div class="slot-box shop-slot" data-el="slotShop">
              <span class="slot-key">B</span>
              <span class="slot-name">TINDAHAN</span>
            </div>
          </div>
        </div>

        <div class="hud-bottom-right hud-card pinoy-trim">
          <div class="weapon-name" data-el="weaponName">M4 BARANGAY RIPLE</div>
          <div class="ammo-row">
            <span class="ammo-mag" data-el="ammoMag">30</span>
            <span class="ammo-sep">/</span>
            <span class="ammo-reserve" data-el="ammoReserve">120</span>
          </div>
          <div class="hidden" data-el="reloadWrap">
            <div class="reload-track">
              <div class="reload-fill" data-el="reloadFill"></div>
            </div>
            <div class="reload-label">NAGRERELOAD...</div>
          </div>
        </div>

        <div class="wave-banner" data-el="waveBanner">
          <div class="wave-banner-title" data-el="waveBannerTitle">WAVE 1</div>
          <div class="wave-banner-sub" data-el="waveBannerSub">RAKRAKAN NA!</div>
        </div>

        <div class="cash-popups" data-el="cashPopups"></div>
        <div class="toast-msg" data-el="toast"></div>
      </div>

      <!-- Menu / Character Select Overlay -->
      <div class="overlay-backdrop" data-el="menuOverlay">
        <div class="overlay-card menu-card">
          <div class="pinoy-flag-bar"></div>
          <div class="menu-crest">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <circle cx="12" cy="12" r="4.2"/>
              <path d="M12 1l1.2 4.8h-2.4L12 1zm0 22l-1.2-4.8h2.4L12 23zM1 12l4.8-1.2v2.4L1 12zm22 0l-4.8 1.2v-2.4L23 12zM4.2 4.2l4.3 2.5-1.7 1.7-2.6-4.2zm15.6 15.6l-4.3-2.5 1.7-1.7 2.6 4.2zm0-15.6l-2.6 4.2-1.7-1.7 4.3-2.5zM4.2 19.8l2.6-4.2 1.7 1.7-4.3 2.5z"/>
            </svg>
            <span>MANILA STREET · BARANGAY PLAZA</span>
            <span class="menu-stars">★★★</span>
          </div>
          <h1 class="game-title rakrakan-title">RAKRAKAN</h1>
          <div class="jeepney-sign">★ PUMILI NG KARAKTER ★</div>

          <div class="char-select-grid">
            <button type="button" class="char-card selected" data-char="NANAY">
              <span class="char-badge">NAPILI</span>
              <div class="char-portrait">
                <img src="${import.meta.env.BASE_URL}portraits/nanay.png" alt="The Nanay" />
              </div>
              <div class="char-info">
                <div class="char-name">THE NANAY</div>
                <div class="char-role">Ranged / Crowd Control</div>
                <ul class="char-skills">
                  <li><strong>[1] Homing Tsinelas:</strong> Bounces &amp; returns!</li>
                  <li><strong>[2] Walis Sweep:</strong> Knockback + runner bonus!</li>
                  <li><strong>[E] Hanger Trap:</strong> Stuns zombies for 3s!</li>
                </ul>
              </div>
            </button>

            <button type="button" class="char-card" data-char="TAMBAY">
              <span class="char-badge">PILI</span>
              <div class="char-portrait">
                <img src="${import.meta.env.BASE_URL}portraits/tambay.png" alt="The Tambay" />
              </div>
              <div class="char-info">
                <div class="char-name">THE TAMBAY</div>
                <div class="char-role">Street Brawler / Tank · 150 HP</div>
                <ul class="char-skills">
                  <li><strong>[1] Sumpit:</strong> 2.8x headshot crits!</li>
                  <li><strong>[2]/[E] Molotov:</strong> Burns choke points!</li>
                  <li><strong>[3] Yero:</strong> 3 free 420 HP barriers!</li>
                </ul>
              </div>
            </button>

            <button type="button" class="char-card" data-char="KATIPUNERO">
              <span class="char-badge">PILI</span>
              <div class="char-portrait">
                <img src="${import.meta.env.BASE_URL}portraits/katipunero.png" alt="The Katipunero" />
              </div>
              <div class="char-info">
                <div class="char-name">THE KATIPUNERO</div>
                <div class="char-role">Close-Quarters · 120 HP</div>
                <ul class="char-skills">
                  <li><strong>[1] Itak:</strong> Wide 144° cleave!</li>
                  <li><strong>[2]/[E] Sipa:</strong> Bowling kick!</li>
                  <li><strong>[4] Lantaka:</strong> 8s cannon!</li>
                </ul>
              </div>
            </button>

            <button type="button" class="char-card" data-char="BATANG_KALYE">
              <span class="char-badge">PILI</span>
              <div class="char-portrait">
                <img src="${import.meta.env.BASE_URL}portraits/batangkalye.png" alt="Batang Kalye" />
              </div>
              <div class="char-info">
                <div class="char-name">BATANG KALYE</div>
                <div class="char-role">Fast / Hit-and-Run · +28%</div>
                <ul class="char-skills">
                  <li><strong>[1] Tirador:</strong> Knockback stones!</li>
                  <li><strong>[2] Pellet Gun:</strong> 60-BB shred!</li>
                  <li><strong>[E] Jolen:</strong> Trip &amp; DoT spill!</li>
                </ul>
              </div>
            </button>

            <button type="button" class="char-card" data-char="MANGANGASO">
              <span class="char-badge">PILI</span>
              <div class="char-portrait">
                <img src="${import.meta.env.BASE_URL}portraits/mangangaso.png" alt="The Mangangaso" />
              </div>
              <div class="char-info">
                <div class="char-name">MANGANGASO</div>
                <div class="char-role">Precision / Trap Specialist</div>
                <ul class="char-skills">
                  <li><strong>[1] Pana Bow:</strong> Pierces 3 zombies!</li>
                  <li><strong>[2] Sibat Spear:</strong> Pins for 4s!</li>
                  <li><strong>[E] Suyak Trap:</strong> Impales &amp; slows!</li>
                </ul>
              </div>
            </button>

            <button type="button" class="char-card" data-char="SOLDIER">
              <span class="char-badge">PILI</span>
              <div class="char-portrait char-portrait-soldier">
                <svg width="58" height="58" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
                  <path d="M2 12h14l3-2h3v4h-3l-2-1H9l-1 4H5l1-4H2z"/>
                  <circle cx="15" cy="8" r="2"/>
                </svg>
              </div>
              <div class="char-info">
                <div class="char-name">BARANGAY TANOD</div>
                <div class="char-role">Assault / Marksman</div>
                <ul class="char-skills">
                  <li><strong>[1] M4 Barangay Riple:</strong> High-DPS auto rifle</li>
                  <li><strong>[2] Kwatro-Singko:</strong> Infinite reserve sidearm</li>
                  <li><strong>[R] Reload · [5-9] Quick Buy</strong></li>
                </ul>
              </div>
            </button>
          </div>

          <div class="controls-grid menu-controls-compact">
            <div class="ctrl-item"><span class="kbd">WASD</span> Galaw</div>
            <div class="ctrl-item"><span class="kbd">SHIFT</span> Takbo</div>
            <div class="ctrl-item"><span class="kbd">SPACE</span> Talon</div>
            <div class="ctrl-item"><span class="kbd">LMB</span> Atake / Lagay</div>
            <div class="ctrl-item"><span class="kbd">1-4</span> Armas &amp; Harang</div>
            <div class="ctrl-item"><span class="kbd">E</span> Skill / Trap</div>
            <div class="ctrl-item"><span class="kbd">B</span> Tindahan</div>
            <div class="ctrl-item"><span class="kbd">5-9</span> Quick Buy</div>
          </div>
          <div class="menu-touch-hint hidden">
            <strong>Kaliwang Joystick:</strong> Galaw (itulak nang todo para tumakbo) ·
            <strong>Kanang Screen:</strong> Ikot / Asinta ·
            <strong>Buttons:</strong> Atake, Talon, Skill, Tindahan
          </div>
          <div class="menu-cta-row">
            <button class="btn-primary btn-rakrakan" data-btn="play">SIMULAN ANG RAKRAKAN</button>
            <button type="button" class="btn-secondary btn-install hidden" data-btn="installApp">📲 ILAGAY SA PHONE</button>
          </div>
        </div>
      </div>

      <!-- PWA Install Guide Overlay (iOS Safari / Manual Add to Home Screen) -->
      <div class="overlay-backdrop hidden" data-el="installOverlay">
        <div class="overlay-card dialog-card install-card">
          <div class="pinoy-flag-bar"></div>
          <div class="game-eyebrow">Shortcut sa Phone</div>
          <h2 class="game-title" style="font-size: 32px;">ILAGAY ANG RAKRAKAN</h2>
          <div class="install-steps" data-el="installSteps"></div>
          <button type="button" class="btn-primary" style="padding: 12px 28px; font-size: 16px;" data-btn="closeInstall">SIGE, OK!</button>
        </div>
      </div>

      <!-- Pause / Resume Pointer Lock Overlay -->
      <div class="overlay-backdrop hidden" data-el="pauseOverlay">
        <div class="overlay-card dialog-card">
          <div class="pinoy-flag-bar"></div>
          <div class="game-eyebrow">Pahinga Muna</div>
          <h2 class="game-title" style="font-size: 38px;">NAKAHINTO</h2>
          <p class="game-desc">Pindutin ang button sa ibaba para bumalik sa rakrakan sa Barangay Plaza.</p>
          <button class="btn-primary btn-rakrakan" data-btn="resume">BALIK SA LABAN</button>
        </div>
      </div>

      <!-- Intermission Shop Overlay (Sari-Sari Supply Store!) -->
      <div class="overlay-backdrop hidden" data-el="shopOverlay">
        <div class="overlay-card shop-card">
          <div class="sari-awning-bar"></div>
          <div class="shop-header">
            <div>
              <div class="shop-eyebrow">★ ALING MARITES SUPPLY ★</div>
              <div class="shop-title">SARI-SARI TINDAHAN</div>
              <div class="shop-subtitle" data-el="shopSubtitle">Pahinga — 10s bago ang susunod na wave</div>
            </div>
            <div class="shop-wallet">
              <div class="shop-hp" data-el="shopHp">BUHAY: 100/100</div>
              <div class="shop-cash" data-el="shopCash">₱100</div>
            </div>
          </div>

          <div class="shop-grid">
            <div class="shop-item">
              <span class="kbd shop-hotkey">5</span>
              <div class="shop-item-top">
                <div class="shop-icon" style="color: #ff6b6b;">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 2l3 7h7l-5.5 4.2L18.5 21 12 16.8 5.5 21l2-7.8L2 9h7z"/></svg>
                </div>
                <div>
                  <div class="shop-item-name">Lakas ng Bala</div>
                  <div class="shop-item-meta" data-meta="DAMAGE">Level 1</div>
                </div>
              </div>
              <div class="shop-item-desc">Dagdag +35% lakas ng armas kada level.</div>
              <button class="shop-buy-btn" data-buy="DAMAGE">[5] BILI — ₱75</button>
            </div>

            <div class="shop-item">
              <span class="kbd shop-hotkey">6</span>
              <div class="shop-item-top">
                <div class="shop-icon" style="color: #f5b942;">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                </div>
                <div>
                  <div class="shop-item-name">Bilis ng Putok</div>
                  <div class="shop-item-meta" data-meta="FIRE_RATE">Level 1 / 6</div>
                </div>
              </div>
              <div class="shop-item-desc">Dagdag +12% bilis ng ratrat kada level.</div>
              <button class="shop-buy-btn" data-buy="FIRE_RATE">[6] BILI — ₱80</button>
            </div>

            <div class="shop-item">
              <span class="kbd shop-hotkey">7</span>
              <div class="shop-item-top">
                <div class="shop-icon" style="color: #38e27d;">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 9v6M9 12h6"/></svg>
                </div>
                <div>
                  <div class="shop-item-name">Medkit / Gamot</div>
                  <div class="shop-item-meta" data-meta="MEDKIT">+50 Buhay</div>
                </div>
              </div>
              <div class="shop-item-desc">Bumabalik agad ng hanggang 50 HP kapag may tama.</div>
              <button class="shop-buy-btn" data-buy="MEDKIT">[7] BILI — ₱40</button>
            </div>

            <div class="shop-item">
              <span class="kbd shop-hotkey">8</span>
              <div class="shop-item-top">
                <div class="shop-icon" style="color: #e6a963;">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="5" width="18" height="4"/><rect x="3" y="12" width="18" height="4"/><path d="M6 3v18M18 3v18"/></svg>
                </div>
                <div>
                  <div class="shop-item-name">Yero Barricade</div>
                  <div class="shop-item-meta" data-meta="BARRICADE">Hawak: 0 · Slot [3]</div>
                </div>
              </div>
              <div class="shop-item-desc">Pangharang na may 220 HP (420 HP kay Tambay) sa mga zombie. Puwedeng talunan!</div>
              <button class="shop-buy-btn" data-buy="BARRICADE">[8] BILI — ₱50</button>
            </div>

            <div class="shop-item">
              <span class="kbd shop-hotkey">9</span>
              <div class="shop-item-top">
                <div class="shop-icon" style="color: #ffd447;">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="10" r="4"/><path d="M16 10h6M12 14l-5 7M12 14l5 7"/></svg>
                </div>
                <div>
                  <div class="shop-item-name">Auto-Turret</div>
                  <div class="shop-item-meta" data-meta="TURRET">Hawak: 0 · Slot [4]</div>
                </div>
              </div>
              <div class="shop-item-desc">18m auto-turret (8s Kalburo Lantaka kay Katipunero!).</div>
              <button class="shop-buy-btn" data-buy="TURRET">[9] BILI — ₱150</button>
            </div>
          </div>

          <div class="shop-footer">
            <div class="shop-tip">Tip: Pindutin ang [5]–[9] kahit nasa laban para bumili agad! May +90 libreng bala kada wave.</div>
            <div class="shop-actions">
              <button type="button" class="btn-toggle on" data-btn="autoSkipShop" aria-pressed="true" title="Kapag ON, kusang magsisimula ang susunod na wave kada 10s">
                <span class="toggle-dot"></span>
                <span data-el="shopAutoSkipLabel">Auto Skip: ON</span>
              </button>
              <button type="button" class="btn-secondary hidden" data-btn="skipIntermission">Next Wave [G]</button>
              <button type="button" class="btn-primary" style="padding: 11px 22px; font-size: 14px;" data-btn="closeShop">Isara at Laban [B]</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Game Over Overlay -->
      <div class="overlay-backdrop hidden" data-el="gameOverOverlay">
        <div class="overlay-card dialog-card">
          <div class="pinoy-flag-bar"></div>
          <div class="game-eyebrow" style="color: #ff6e76;">Na-overrun ang Barangay</div>
          <h2 class="game-title rakrakan-title" style="font-size: 46px;">TAPOS NA!</h2>
          <div class="go-stats">
            <div class="go-stat">
              <div class="go-stat-label">Wave na Naabot</div>
              <div class="go-stat-val" style="color: var(--accent-amber);" data-el="goWave">1</div>
            </div>
            <div class="go-stat">
              <div class="go-stat-label">Zombies na Napatay</div>
              <div class="go-stat-val" data-el="goKills">0</div>
            </div>
            <div class="go-stat">
              <div class="go-stat-label">Kabuuang Kita</div>
              <div class="go-stat-val" style="color: var(--accent-gold);" data-el="goCash">₱0</div>
            </div>
            <div class="go-stat">
              <div class="go-stat-label">Accuracy</div>
              <div class="go-stat-val" style="color: var(--accent-cyan);" data-el="goAcc">0%</div>
            </div>
            <div class="go-stat" style="grid-column: span 2;">
              <div class="go-stat-label">Sapol sa Ulo (Headshots)</div>
              <div class="go-stat-val" style="color: var(--accent-gold);" data-el="goHs">0</div>
            </div>
          </div>
          <button class="btn-primary btn-danger" data-btn="restart">ULITIN ANG LABAN</button>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(sel: string) => this.root.querySelector<T>(`[data-el="${sel}"]`)!;

    this.damageVignette = q('damageVignette');
    this.lowHpPulse = q('lowHpPulse');
    this.crosshairEl = q('crosshair');
    this.xhTop = q('xhTop');
    this.xhBottom = q('xhBottom');
    this.xhLeft = q('xhLeft');
    this.xhRight = q('xhRight');
    this.hitmarkerEl = q('hitmarker');

    this.hudEl = q('hud');
    this.waveBadgeEl = q('waveBadge');
    this.zombiesPillEl = q('zombiesPill');
    this.muteLabelEl = q('muteLabel');
    this.hudAutoSkipBtn = this.root.querySelector<HTMLButtonElement>('[data-btn="autoSkipHud"]')!;
    this.hudAutoSkipLabel = q('hudAutoSkipLabel');
    this.cashValueEl = q('cashValue');
    this.killsValEl = q('killsVal');
    this.hsValEl = q('hsVal');
    this.hpValueEl = q('hpValue');
    this.hpTrailEl = q('hpTrail');
    this.hpFillEl = q('hpFill');
    this.weaponNameEl = q('weaponName');
    this.ammoMagEl = q('ammoMag');
    this.ammoReserveEl = q('ammoReserve');
    this.reloadWrapEl = q('reloadWrap');
    this.reloadFillEl = q('reloadFill');
    this.placementHintEl = q('placementHint');

    this.slotRifle = q('slotRifle');
    this.slotPistol = q('slotPistol');
    this.slotHanger = q('slotHanger');
    this.slotHangerCount = q('slotHangerCount');
    this.slotBarricade = q('slotBarricade');
    this.slotBarricadeCount = q('slotBarricadeCount');
    this.slotTurret = q('slotTurret');
    this.slotTurretCount = q('slotTurretCount');
    this.slotShop = q('slotShop');

    this.bossHudEl = q('bossHud');
    this.bossNameEl = q('bossName');
    this.bossSkillEl = q('bossSkill');
    this.bossHpTextEl = q('bossHpText');
    this.bossHpFillEl = q('bossHpFill');

    this.waveBannerEl = q('waveBanner');
    this.waveBannerTitleEl = q('waveBannerTitle');
    this.waveBannerSubEl = q('waveBannerSub');
    this.cashPopupsEl = q('cashPopups');
    this.toastEl = q('toast');

    this.menuOverlay = q('menuOverlay');
    this.installBtn = this.root.querySelector<HTMLButtonElement>('[data-btn="installApp"]')!;
    this.installOverlay = q('installOverlay');
    this.installStepsEl = q('installSteps');
    this.pauseOverlay = q('pauseOverlay');
    this.shopOverlay = q('shopOverlay');
    this.shopSubtitleEl = q('shopSubtitle');
    this.shopCashEl = q('shopCash');
    this.shopHpEl = q('shopHp');
    this.shopSkipBtn = this.root.querySelector<HTMLButtonElement>('[data-btn="skipIntermission"]')!;
    this.shopAutoSkipBtn = this.root.querySelector<HTMLButtonElement>('[data-btn="autoSkipShop"]')!;
    this.shopAutoSkipLabel = q('shopAutoSkipLabel');

    const ids: ShopItemId[] = [
      ShopItemId.DAMAGE,
      ShopItemId.FIRE_RATE,
      ShopItemId.MEDKIT,
      ShopItemId.BARRICADE,
      ShopItemId.TURRET,
    ];
    for (const id of ids) {
      this.shopItems[id] = {
        meta: this.root.querySelector<HTMLDivElement>(`[data-meta="${id}"]`)!,
        btn: this.root.querySelector<HTMLButtonElement>(`[data-buy="${id}"]`)!,
      };
    }

    this.gameOverOverlay = q('gameOverOverlay');
    this.goWaveEl = q('goWave');
    this.goKillsEl = q('goKills');
    this.goCashEl = q('goCash');
    this.goAccEl = q('goAcc');
    this.goHsEl = q('goHs');
  }

  private bindButtons(): void {
    this.root.querySelector('[data-btn="play"]')?.addEventListener('click', () => this.actions.onPlay());
    this.root.querySelector('[data-btn="resume"]')?.addEventListener('click', () => this.actions.onResume());
    this.root.querySelector('[data-btn="closeShop"]')?.addEventListener('click', () => this.actions.onCloseShop());
    this.root
      .querySelector('[data-btn="skipIntermission"]')
      ?.addEventListener('click', () => this.actions.onSkipIntermission());
    this.hudAutoSkipBtn.addEventListener('click', () => this.actions.onToggleAutoSkip());
    this.shopAutoSkipBtn.addEventListener('click', () => this.actions.onToggleAutoSkip());
    this.root.querySelector('[data-btn="restart"]')?.addEventListener('click', () => this.actions.onRestart());
    this.installBtn.addEventListener('click', () => this.actions.onInstallApp?.());
    this.root.querySelector('[data-btn="closeInstall"]')?.addEventListener('click', () => {
      this.installOverlay.classList.add('hidden');
    });

    // Make bottom slot strip directly tappable for mobile players (and clickable on desktop)
    const bindSlot = (el: HTMLElement, target: SlotTapTarget) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.actions.onSlotTap?.(target);
      });
    };
    bindSlot(this.slotRifle, 'SLOT1');
    bindSlot(this.slotPistol, 'SLOT2');
    bindSlot(this.slotHanger, 'SKILL');
    bindSlot(this.slotBarricade, 'BARRICADE');
    bindSlot(this.slotTurret, 'TURRET');
    bindSlot(this.slotShop, 'SHOP');

    const ids: ShopItemId[] = [
      ShopItemId.DAMAGE,
      ShopItemId.FIRE_RATE,
      ShopItemId.MEDKIT,
      ShopItemId.BARRICADE,
      ShopItemId.TURRET,
    ];
    for (const id of ids) {
      this.shopItems[id].btn.addEventListener('click', () => this.actions.onBuyItem(id));
    }

    // Character select cards on Title Screen
    const charCards = Array.from(this.root.querySelectorAll<HTMLButtonElement>('[data-char]'));
    for (const card of charCards) {
      card.addEventListener('click', () => {
        const chosen = card.dataset.char as PlayerCharacterId;
        for (const c of charCards) {
          const active = c === card;
          c.classList.toggle('selected', active);
          const badge = c.querySelector('.char-badge');
          if (badge) badge.textContent = active ? 'NAPILI' : 'PILI';
        }
        this.actions.onSelectCharacter(chosen);
      });
    }
  }

  public setTouchMode(enabled: boolean): void {
    this.touchMode = enabled;
    this.root.classList.toggle('touch-mode', enabled);
    const touchHint = this.root.querySelector('.menu-touch-hint');
    const kbHint = this.root.querySelector('.menu-controls-compact');
    touchHint?.classList.toggle('hidden', !enabled);
    kbHint?.classList.toggle('hidden', enabled);
  }

  public setInstallButtonVisible(visible: boolean, label = '📲 ILAGAY SA PHONE'): void {
    this.installBtn.classList.toggle('hidden', !visible);
    this.installBtn.textContent = label;
  }

  public showInstallGuide(mode: 'ios' | 'manual'): void {
    if (mode === 'ios') {
      this.installStepsEl.innerHTML = `
        <p>Para magkaroon ng <strong>Rakrakan</strong> icon sa Home Screen ng iPhone/iPad mo:</p>
        <ol>
          <li>Pindutin ang <strong>Share</strong> button (parisukat na may arrow pataas) sa Safari.</li>
          <li>Mag-scroll pababa at piliin ang <strong>Add to Home Screen</strong>.</li>
          <li>Pindutin ang <strong>Add</strong> — tapos buksan ang shortcut para maglaro nang fullscreen at offline!</li>
        </ol>
      `;
    } else {
      this.installStepsEl.innerHTML = `
        <p>Para magkaroon ng <strong>Rakrakan</strong> shortcut sa phone o browser mo:</p>
        <ol>
          <li>Pindutin ang menu ng browser mo (<strong>⋮</strong> o <strong>⋯</strong>).</li>
          <li>Piliin ang <strong>Install app</strong> o <strong>Add to Home screen</strong>.</li>
          <li>Pagkatapos i-install, puwede nang laruin kahit offline!</li>
        </ol>
      `;
    }
    this.installOverlay.classList.remove('hidden');
  }

  public addCrosshairSpread(amount: number): void {
    this.crosshairSpread = Math.min(26, this.crosshairSpread + amount);
  }

  public triggerHitmarker(headshot: boolean): void {
    this.hitmarkerTimer = 0.14;
    this.hitmarkerHeadshot = headshot;
    this.hitmarkerEl.classList.add('active');
    this.hitmarkerEl.classList.toggle('headshot', headshot);
    this.crosshairEl.classList.toggle('is-hit', !headshot);
    this.crosshairEl.classList.toggle('is-headshot', headshot);
  }

  public triggerDamageFlash(): void {
    this.damageFlash = 0.85;
  }

  public showBanner(title: string, sub: string, isClear = false, duration = 2.6): void {
    this.waveBannerTitleEl.textContent = title;
    this.waveBannerTitleEl.classList.toggle('clear', isClear);
    this.waveBannerSubEl.textContent = sub;
    this.waveBannerEl.classList.add('visible');
    this.bannerTimer = duration;
  }

  public showToast(msg: string, duration = 1.6): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.add('visible');
    this.toastTimer = duration;
  }

  public spawnCashFloat(amount: number, headshot = false): void {
    const el = document.createElement('div');
    el.className = headshot ? 'cash-float headshot' : 'cash-float';
    el.textContent = headshot ? `+₱${amount} SAPOL SA ULO!` : `+₱${amount}`;
    el.style.left = `${(Math.random() - 0.5) * 32}px`;
    el.style.top = `${(Math.random() - 0.5) * 18}px`;
    this.cashPopupsEl.appendChild(el);
    window.setTimeout(() => el.remove(), 880);
  }

  public update(dt: number, snap: HudSnapshot, moveSpeedRatio: number): void {
    // Decay visual timers
    this.crosshairSpread = Math.max(0, this.crosshairSpread - dt * 36);
    const gap = 6 + this.crosshairSpread + moveSpeedRatio * 5;
    this.xhTop.style.top = `${-(gap + 9)}px`;
    this.xhBottom.style.top = `${gap}px`;
    this.xhLeft.style.left = `${-(gap + 9)}px`;
    this.xhRight.style.left = `${gap}px`;

    if (this.hitmarkerTimer > 0) {
      this.hitmarkerTimer -= dt;
      if (this.hitmarkerTimer <= 0) {
        this.hitmarkerEl.classList.remove('active', 'headshot');
        this.crosshairEl.classList.remove('is-hit', 'is-headshot');
        this.hitmarkerHeadshot = false;
      }
    } else if (this.hitmarkerHeadshot) {
      this.hitmarkerHeadshot = false;
    }

    if (this.damageFlash > 0) {
      this.damageFlash = Math.max(0, this.damageFlash - dt * 2.4);
      this.damageVignette.style.opacity = this.damageFlash.toFixed(2);
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.waveBannerEl.classList.remove('visible');
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
      }
    }

    if (this.cashPopTimer > 0) {
      this.cashPopTimer -= dt;
      if (this.cashPopTimer <= 0) {
        this.cashValueEl.classList.remove('pop');
      }
    }

    // Toggle top-level overlays
    const inRun = snap.state === GameState.PLAYING || snap.state === GameState.INTERMISSION;
    this.menuOverlay.classList.toggle('hidden', snap.state !== GameState.MENU);
    this.gameOverOverlay.classList.toggle('hidden', snap.state !== GameState.GAME_OVER);
    this.hudEl.classList.toggle('hidden', !inRun);
    this.shopOverlay.classList.toggle('hidden', !(inRun && snap.shopOpen));
    this.pauseOverlay.classList.toggle(
      'hidden',
      !(inRun && !snap.shopOpen && !snap.pointerLocked),
    );
    this.crosshairEl.classList.toggle('hidden', !(inRun && !snap.shopOpen && snap.pointerLocked));
    this.hitmarkerEl.classList.toggle('hidden', !(inRun && !snap.shopOpen && snap.pointerLocked));

    if (snap.state === GameState.GAME_OVER) {
      this.goWaveEl.textContent = String(snap.wave);
      this.goKillsEl.textContent = String(snap.kills);
      this.goCashEl.textContent = `₱${snap.totalCashEarned}`;
      this.goAccEl.textContent = `${snap.accuracy}%`;
      this.goHsEl.textContent = String(snap.headshots);
      this.lowHpPulse.classList.add('hidden');
      return;
    }

    if (!inRun) {
      this.lowHpPulse.classList.add('hidden');
      return;
    }

    // Wave / Intermission HUD
    const isIntermission = snap.state === GameState.INTERMISSION;
    this.waveBadgeEl.textContent = isIntermission ? `PAHINGA` : `WAVE ${snap.wave}`;
    this.waveBadgeEl.classList.toggle('intermission', isIntermission);
    this.zombiesPillEl.textContent = isIntermission
      ? snap.autoSkip
        ? `${Math.ceil(snap.intermissionTimer)}s · NEXT W${snap.wave + 1}`
        : `HANDA · NEXT W${snap.wave + 1}`
      : `${snap.zombiesRemaining} NATITIRA`;
    this.zombiesPillEl.classList.toggle('intermission', isIntermission);
    this.muteLabelEl.textContent = snap.muted ? '[M] Tunog OFF' : '[M] Tunog ON';

    // Sync Auto Skip toggle buttons (HUD + Shop)
    const activeCountdown = isIntermission ? snap.intermissionTimer : snap.autoSkipTimer;
    const autoSkipText = snap.autoSkip
      ? `Auto Skip: ON (${Math.ceil(activeCountdown)}s)`
      : 'Auto Skip: OFF';

    this.hudAutoSkipBtn.classList.toggle('on', snap.autoSkip);
    this.hudAutoSkipBtn.setAttribute('aria-pressed', String(snap.autoSkip));
    this.hudAutoSkipLabel.textContent = autoSkipText;

    this.shopAutoSkipBtn.classList.toggle('on', snap.autoSkip);
    this.shopAutoSkipBtn.setAttribute('aria-pressed', String(snap.autoSkip));
    this.shopAutoSkipLabel.textContent = autoSkipText;

    // Cash & pop animation
    if (this.lastCash !== snap.cash) {
      if (this.lastCash >= 0 && snap.cash > this.lastCash) {
        this.cashValueEl.classList.add('pop');
        this.cashPopTimer = 0.16;
      }
      this.lastCash = snap.cash;
      this.cashValueEl.textContent = `₱${snap.cash}`;
    }

    this.killsValEl.textContent = String(snap.kills);
    this.hsValEl.textContent = String(snap.headshots);

    // Health bar & low-HP vignette
    const hpPct = Math.max(0, Math.min(100, (snap.hp / snap.maxHp) * 100));
    this.hpValueEl.textContent = `${Math.ceil(snap.hp)} / ${snap.maxHp}`;
    this.hpFillEl.style.width = `${hpPct}%`;
    this.hpTrailEl.style.width = `${hpPct}%`;
    this.hpFillEl.classList.toggle('medium', hpPct <= 60 && hpPct > 30);
    this.hpFillEl.classList.toggle('low', hpPct <= 30);
    this.lowHpPulse.classList.toggle('hidden', hpPct > 30);

    // Boss HUD bar (Wave 15+ Aswang Boss / Wave 30+ Kapre Brute!)
    this.bossHudEl.classList.toggle('hidden', !snap.bossActive);
    if (snap.bossActive) {
      const bPct = Math.max(0, Math.min(100, (snap.bossHp / Math.max(1, snap.bossMaxHp)) * 100));
      this.bossHudEl.classList.toggle('kapre', snap.bossName === 'KAPRE BRUTE');
      this.bossHudEl.classList.toggle('tikbalang', snap.bossName === 'TIKBALANG CHARGER');
      this.bossNameEl.textContent = snap.bossName;
      this.bossHpTextEl.textContent = `${Math.ceil(snap.bossHp)} / ${snap.bossMaxHp}`;
      this.bossHpFillEl.style.width = `${bPct}%`;
      this.bossSkillEl.classList.toggle('hidden', !snap.bossSkillLabel);
      this.bossSkillEl.textContent = snap.bossSkillLabel;
    }

    // Ammo & Weapon / Nanay / Tambay / Katipunero / Batang Kalye / Mangangaso Arsenal
    const isNanay = snap.characterId === PlayerCharacterId.NANAY;
    const isTambay = snap.characterId === PlayerCharacterId.TAMBAY;
    const isKatipunero = snap.characterId === PlayerCharacterId.KATIPUNERO;
    const isBatangKalye = snap.characterId === PlayerCharacterId.BATANG_KALYE;
    const isMangangaso = snap.characterId === PlayerCharacterId.MANGANGASO;
    this.slotRifle.querySelector('.slot-name')!.textContent = isNanay
      ? 'TSINELAS'
      : isTambay
        ? 'SUMPIT'
        : isKatipunero
          ? 'ITAK'
          : isBatangKalye
            ? 'TIRADOR'
            : isMangangaso
              ? 'PANA'
              : 'RIPLE';
    this.slotPistol.querySelector('.slot-name')!.textContent = isNanay
      ? 'WALIS'
      : isTambay
        ? 'MOLOTOV'
        : isKatipunero
          ? 'SIPA'
          : isBatangKalye
            ? 'PELLET'
            : isMangangaso
              ? 'SIBAT'
              : 'PISTOL';
    this.slotHanger.classList.toggle(
      'hidden',
      !(isNanay || isTambay || isKatipunero || isBatangKalye || isMangangaso),
    );
    this.slotHanger.querySelector('.slot-name')!.textContent = isTambay
      ? 'MOLOTOV'
      : isKatipunero
        ? 'SIPA'
        : isBatangKalye
          ? 'JOLEN'
          : isMangangaso
            ? 'SUYAK'
            : 'HANGER';
    this.slotHangerCount.textContent = isTambay
      ? `x${snap.molotovCharges}`
      : isKatipunero
        ? snap.sipaReady
          ? 'RDY'
          : `${Math.round(snap.sipaCooldownProgress * 100)}%`
        : isBatangKalye
          ? `x${snap.jolenCharges}`
          : isMangangaso
            ? `x${snap.suyakCharges}`
            : `x${snap.hangerCharges}`;
    this.slotBarricade.querySelector('.slot-name')!.textContent = isTambay ? 'YERO' : 'HARANG';
    this.slotTurret.querySelector('.slot-name')!.textContent = isKatipunero ? 'LANTAKA' : 'TURRET';

    const reloadLabel = this.reloadWrapEl.querySelector('.reload-label');
    if (reloadLabel) {
      reloadLabel.textContent = isNanay
        ? 'HANGER CHARGE...'
        : isTambay
          ? 'MOLOTOV CHARGE...'
          : isKatipunero
            ? 'SIPA CHARGE...'
            : isBatangKalye
              ? snap.bbReloading
                ? 'RELOAD BB...'
                : 'JOLEN CHARGE...'
              : isMangangaso
                ? snap.mangangasoSlot === 'SIBAT'
                  ? 'SIBAT CHARGE...'
                  : 'SUYAK CHARGE...'
                : 'NAGRERELOAD...';
    }

    if (snap.activePlacement) {
      const placingBarricade = snap.activePlacement === DefenseType.BARRICADE;
      this.weaponNameEl.textContent = placingBarricade
        ? isTambay
          ? 'INILALAGAY: YERO'
          : 'INILALAGAY: HARANG'
        : isKatipunero
          ? 'INILALAGAY: LANTAKA'
          : 'INILALAGAY: TURRET';
      if (isNanay || isTambay || isKatipunero || isBatangKalye || isMangangaso) {
        this.ammoMagEl.textContent = `x${placingBarricade ? snap.barricadeCount : snap.turretCount}`;
        this.ammoMagEl.classList.remove('low');
        this.ammoReserveEl.textContent =
          placingBarricade && isTambay
            ? '420 HP'
            : !placingBarricade && isKatipunero
              ? '8s BOOM'
              : 'READY';
      } else {
        this.ammoMagEl.textContent = String(snap.magAmmo);
        this.ammoMagEl.classList.remove('low');
        this.ammoReserveEl.textContent = snap.infiniteReserve ? '∞' : String(snap.reserveAmmo);
      }
      this.reloadWrapEl.classList.add('hidden');
    } else if (isNanay) {
      this.weaponNameEl.textContent =
        snap.nanaySlot === 'WALIS'
          ? 'WALIS TINGTING SWEEP'
          : snap.nanaySlot === 'HANGER'
            ? 'PLASTIC HANGER TRAP'
            : 'HOMING TSINELAS';
      this.ammoMagEl.textContent = snap.nanaySlot === 'WALIS' ? 'SWEEP' : '∞';
      this.ammoMagEl.classList.remove('low');
      this.ammoReserveEl.textContent = `TRAP x${snap.hangerCharges}`;
      this.reloadWrapEl.classList.toggle('hidden', snap.hangerCharges >= snap.hangerMaxCharges);
      this.reloadFillEl.style.width = `${Math.round(snap.hangerRechargeProgress * 100)}%`;
    } else if (isTambay) {
      this.weaponNameEl.textContent =
        snap.tambaySlot === 'MOLOTOV' ? 'RED HORSE MOLOTOV' : 'SUMPIT PVC BLOWGUN';
      this.ammoMagEl.textContent =
        snap.tambaySlot === 'MOLOTOV' ? `x${snap.molotovCharges}` : '∞';
      this.ammoMagEl.classList.toggle(
        'low',
        snap.tambaySlot === 'MOLOTOV' && snap.molotovCharges === 0,
      );
      this.ammoReserveEl.textContent =
        snap.tambaySlot === 'MOLOTOV'
          ? `${snap.molotovMaxCharges} MAX`
          : `FIRE x${snap.molotovCharges}`;
      this.reloadWrapEl.classList.toggle('hidden', snap.molotovCharges >= snap.molotovMaxCharges);
      this.reloadFillEl.style.width = `${Math.round(snap.molotovRechargeProgress * 100)}%`;
    } else if (isKatipunero) {
      this.weaponNameEl.textContent =
        snap.katipuneroSlot === 'SIPA' ? 'SIPA KICK (BOWLING)' : 'ITAK / BOLO CLEAVE';
      this.ammoMagEl.textContent =
        snap.katipuneroSlot === 'SIPA' ? (snap.sipaReady ? 'RDY' : 'WAIT') : 'CLEAVE';
      this.ammoMagEl.classList.toggle('low', snap.katipuneroSlot === 'SIPA' && !snap.sipaReady);
      this.ammoReserveEl.textContent = `SIPA ${snap.sipaReady ? 'RDY' : '...'}`;
      this.reloadWrapEl.classList.toggle('hidden', snap.sipaReady);
      this.reloadFillEl.style.width = `${Math.round(snap.sipaCooldownProgress * 100)}%`;
    } else if (isBatangKalye) {
      this.weaponNameEl.textContent =
        snap.batangKalyeSlot === 'PELLET' ? 'PELLET GUN (60-BB)' : 'TIRADOR SLINGSHOT';
      this.ammoMagEl.textContent =
        snap.batangKalyeSlot === 'PELLET' ? String(snap.bbMag) : '∞';
      this.ammoMagEl.classList.toggle(
        'low',
        snap.batangKalyeSlot === 'PELLET' && snap.bbMag <= 12,
      );
      this.ammoReserveEl.textContent =
        snap.batangKalyeSlot === 'PELLET' ? '∞' : `JOLEN x${snap.jolenCharges}`;
      const showBar = snap.bbReloading || snap.jolenCharges < snap.jolenMaxCharges;
      this.reloadWrapEl.classList.toggle('hidden', !showBar);
      this.reloadFillEl.style.width = `${Math.round(
        (snap.bbReloading ? snap.bbReloadProgress : snap.jolenRechargeProgress) * 100,
      )}%`;
    } else if (isMangangaso) {
      this.weaponNameEl.textContent =
        snap.mangangasoSlot === 'SIBAT' ? 'SIBAT SPEAR (PIN 4s)' : 'BAMBOO PANA (PIERCE 3)';
      this.ammoMagEl.textContent =
        snap.mangangasoSlot === 'SIBAT' ? `x${snap.sibatCharges}` : '∞';
      this.ammoMagEl.classList.toggle(
        'low',
        snap.mangangasoSlot === 'SIBAT' && snap.sibatCharges === 0,
      );
      this.ammoReserveEl.textContent =
        snap.mangangasoSlot === 'SIBAT'
          ? `${snap.sibatMaxCharges} MAX`
          : `SUYAK x${snap.suyakCharges}`;
      const showBar =
        snap.mangangasoSlot === 'SIBAT'
          ? snap.sibatCharges < snap.sibatMaxCharges
          : snap.suyakCharges < snap.suyakMaxCharges;
      this.reloadWrapEl.classList.toggle('hidden', !showBar);
      this.reloadFillEl.style.width = `${Math.round(
        (snap.mangangasoSlot === 'SIBAT'
          ? snap.sibatRechargeProgress
          : snap.suyakRechargeProgress) * 100,
      )}%`;
    } else {
      this.weaponNameEl.textContent = snap.weaponName;
      this.ammoMagEl.textContent = String(snap.magAmmo);
      this.ammoMagEl.classList.toggle('low', snap.magAmmo <= Math.ceil(snap.magSize * 0.25));
      this.ammoReserveEl.textContent = snap.infiniteReserve ? '∞' : String(snap.reserveAmmo);
      this.reloadWrapEl.classList.toggle('hidden', !snap.reloading);
      if (snap.reloading) {
        this.reloadFillEl.style.width = `${Math.round(snap.reloadProgress * 100)}%`;
      }
    }

    // Slot highlights
    this.slotRifle.classList.toggle(
      'active',
      !snap.activePlacement &&
        (isNanay
          ? snap.nanaySlot === 'TSINELAS'
          : isTambay
            ? snap.tambaySlot === 'SUMPIT'
            : isKatipunero
              ? snap.katipuneroSlot === 'ITAK'
              : isBatangKalye
                ? snap.batangKalyeSlot === 'TIRADOR'
                : isMangangaso
                  ? snap.mangangasoSlot === 'PANA'
                  : snap.weaponSlot === WeaponSlot.RIFLE),
    );
    this.slotPistol.classList.toggle(
      'active',
      !snap.activePlacement &&
        (isNanay
          ? snap.nanaySlot === 'WALIS'
          : isTambay
            ? snap.tambaySlot === 'MOLOTOV'
            : isKatipunero
              ? snap.katipuneroSlot === 'SIPA'
              : isBatangKalye
                ? snap.batangKalyeSlot === 'PELLET'
                : isMangangaso
                  ? snap.mangangasoSlot === 'SIBAT'
                  : snap.weaponSlot === WeaponSlot.PISTOL),
    );
    this.slotHanger.classList.toggle(
      'active',
      !snap.activePlacement &&
        ((isTambay && snap.tambaySlot === 'MOLOTOV') ||
          (isKatipunero && snap.katipuneroSlot === 'SIPA')),
    );
    this.slotBarricade.classList.toggle('active', snap.activePlacement === DefenseType.BARRICADE);
    this.slotTurret.classList.toggle('active', snap.activePlacement === DefenseType.TURRET);
    this.slotBarricadeCount.textContent = `x${snap.barricadeCount}`;
    this.slotTurretCount.textContent = `x${snap.turretCount}`;

    // Placement hint
    if (snap.activePlacement) {
      this.placementHintEl.classList.remove('hidden');
      this.placementHintEl.classList.toggle('invalid', !snap.placementValid);
      this.placementHintEl.textContent = this.touchMode
        ? snap.placementValid
          ? `Pindutin [ITAYO] · [IKOT] · [KANS]`
          : `${snap.placementReason} · [KANS]`
        : snap.placementValid
          ? `[LMB] Itayo · [R] Ikot · [RMB / 1] Kansela`
          : `${snap.placementReason} · [RMB / 1] Kansela`;
    } else {
      this.placementHintEl.classList.add('hidden');
    }

    // Shop details
    if (snap.shopOpen) {
      this.shopSubtitleEl.textContent = isIntermission
        ? snap.autoSkip
          ? `Auto Skip ON — ${Math.ceil(snap.intermissionTimer)}s bago ang Wave ${snap.wave + 1}`
          : `Auto Skip OFF — Pindutin Next Wave [G] kapag handa na`
        : snap.autoSkip
          ? `Wave ${snap.wave} tuloy — Susunod na wave sa ${Math.ceil(snap.autoSkipTimer)}s`
          : `Wave ${snap.wave} tuloy — Mabilisang Tindahan`;
      this.shopCashEl.textContent = `₱${snap.cash}`;
      this.shopHpEl.textContent = `BUHAY: ${Math.ceil(snap.hp)}/${snap.maxHp}`;
      this.shopSkipBtn.classList.toggle('hidden', !isIntermission);

      this.shopItems[ShopItemId.DAMAGE].meta.textContent = `Level ${snap.damageLevel}`;
      this.shopItems[ShopItemId.DAMAGE].btn.textContent = `[5] BILI — ₱${snap.damageCost}`;
      this.shopItems[ShopItemId.DAMAGE].btn.disabled = snap.cash < snap.damageCost;

      const maxFr = snap.fireRateLevel >= snap.fireRateMaxLevel;
      this.shopItems[ShopItemId.FIRE_RATE].meta.textContent = `Level ${snap.fireRateLevel} / ${snap.fireRateMaxLevel}`;
      this.shopItems[ShopItemId.FIRE_RATE].btn.textContent = maxFr
        ? 'MAX LEVEL'
        : `[6] BILI — ₱${snap.fireRateCost}`;
      this.shopItems[ShopItemId.FIRE_RATE].btn.disabled = maxFr || snap.cash < snap.fireRateCost;

      const fullHp = snap.hp >= snap.maxHp;
      this.shopItems[ShopItemId.MEDKIT].meta.textContent = fullHp ? 'Puno ang Buhay' : '+50 Buhay';
      this.shopItems[ShopItemId.MEDKIT].btn.textContent = fullHp
        ? 'PUNO NA'
        : `[7] BILI — ₱${snap.medkitCost}`;
      this.shopItems[ShopItemId.MEDKIT].btn.disabled = fullHp || snap.cash < snap.medkitCost;

      this.shopItems[ShopItemId.BARRICADE].meta.textContent = `Hawak: ${snap.barricadeCount} · Slot [3]`;
      this.shopItems[ShopItemId.BARRICADE].btn.textContent = `[8] BILI — ₱${snap.barricadeCost}`;
      this.shopItems[ShopItemId.BARRICADE].btn.disabled = snap.cash < snap.barricadeCost;

      this.shopItems[ShopItemId.TURRET].meta.textContent = `Hawak: ${snap.turretCount} · Slot [4]`;
      this.shopItems[ShopItemId.TURRET].btn.textContent = `[9] BILI — ₱${snap.turretCost}`;
      this.shopItems[ShopItemId.TURRET].btn.disabled = snap.cash < snap.turretCost;
    }
  }
}
