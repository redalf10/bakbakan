import { DefenseType, PlayerCharacterId } from '../types.ts';

export interface MobileControlCallbacks {
  onMove: (x: number, y: number, sprint: boolean) => void;
  onLook: (dx: number, dy: number) => void;
  onPrimaryDown: () => void;
  onPrimaryUp: () => void;
  onJump: () => void;
  onSkill: () => void;
  onReload: () => void;
  onRotate: () => void;
  onCancelPlacement: () => void;
  onOpenShop: () => void;
  onToggleMute: () => void;
  onPause: () => void;
}

export interface MobileControlState {
  visible: boolean;
  characterId: PlayerCharacterId;
  activePlacement: DefenseType | null;
  placementValid: boolean;
  muted: boolean;
  skillLabel: string;
  skillBadge: string;
  skillReady: boolean;
  showSkill: boolean;
  showReload: boolean;
}

/**
 * Multi-touch mobile FPS controls:
 * - Dynamic left thumbstick with auto-sprint when pushed near full forward range
 * - Right-side touch aim pad (plus aim-while-holding-fire on the Fire button!)
 * - Action cluster: Fire/Place, Jump, Skill [E], Reload/Rotate [R], Cancel Placement
 * - Compact top-right utility buttons: Shop, Mute, Pause
 * - Dismissible portrait rotate hint banner
 */
export class MobileControls {
  private readonly root: HTMLDivElement;
  private readonly callbacks: MobileControlCallbacks;

  private readonly lookZone: HTMLDivElement;
  private readonly joyZone: HTMLDivElement;
  private readonly joyBase: HTMLDivElement;
  private readonly joyKnob: HTMLDivElement;
  private readonly sprintBadge: HTMLDivElement;

  private readonly fireBtn: HTMLButtonElement;
  private readonly fireLabel: HTMLSpanElement;
  private readonly jumpBtn: HTMLButtonElement;
  private readonly skillBtn: HTMLButtonElement;
  private readonly skillLabelEl: HTMLSpanElement;
  private readonly skillBadgeEl: HTMLSpanElement;
  private readonly reloadBtn: HTMLButtonElement;
  private readonly reloadLabelEl: HTMLSpanElement;
  private readonly cancelBtn: HTMLButtonElement;

  private readonly topActions: HTMLDivElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly muteIconEl: HTMLSpanElement;

  private readonly rotateBanner: HTMLDivElement;
  private rotateDismissed = false;

  // Multi-touch pointer state
  private joyPointerId: number | null = null;
  private joyCenterX = 0;
  private joyCenterY = 0;
  private joyMaxRadius = 46;

  private lookPointerId: number | null = null;
  private lookLastX = 0;
  private lookLastY = 0;

  private firePointerId: number | null = null;
  private fireLastX = 0;
  private fireLastY = 0;

  private isVisible = false;
  private activePlacement: DefenseType | null = null;
  private readonly handleOrientationResize: () => void;

  constructor(container: HTMLElement, callbacks: MobileControlCallbacks) {
    this.callbacks = callbacks;

    this.root = document.createElement('div');
    this.root.className = 'mobile-controls hidden';
    this.root.innerHTML = `
      <div class="mc-look-zone" data-mc="lookZone"></div>

      <div class="mc-joy-zone" data-mc="joyZone">
        <div class="mc-joy-base" data-mc="joyBase">
          <div class="mc-sprint-badge" data-mc="sprintBadge">TAKBO</div>
          <div class="mc-joy-knob" data-mc="joyKnob"></div>
        </div>
      </div>

      <div class="mc-top-actions" data-mc="topActions">
        <button type="button" class="mc-util-btn mc-util-shop" data-mc="shopBtn" aria-label="Tindahan">
          <span class="mc-util-icon">🛒</span>
          <span>SHOP</span>
        </button>
        <button type="button" class="mc-util-btn" data-mc="muteBtn" aria-label="Tunog">
          <span class="mc-util-icon" data-mc="muteIcon">🔊</span>
        </button>
        <button type="button" class="mc-util-btn" data-mc="pauseBtn" aria-label="Pause">
          <span class="mc-util-icon">⏸</span>
        </button>
      </div>

      <div class="mc-actions">
        <button type="button" class="mc-btn mc-btn-cancel hidden" data-mc="cancelBtn" aria-label="Kansela">
          <span class="mc-btn-sub">✕</span>
          <span class="mc-btn-txt">KANS</span>
        </button>
        <button type="button" class="mc-btn mc-btn-reload hidden" data-mc="reloadBtn" aria-label="Reload">
          <span class="mc-btn-sub">R</span>
          <span class="mc-btn-txt" data-mc="reloadLabel">RELOAD</span>
        </button>
        <button type="button" class="mc-btn mc-btn-skill hidden" data-mc="skillBtn" aria-label="Skill">
          <span class="mc-btn-badge" data-mc="skillBadge">x4</span>
          <span class="mc-btn-txt" data-mc="skillLabel">TRAP</span>
        </button>
        <button type="button" class="mc-btn mc-btn-jump" data-mc="jumpBtn" aria-label="Talon">
          <span class="mc-btn-sub">▲</span>
          <span class="mc-btn-txt">TALON</span>
        </button>
        <button type="button" class="mc-btn mc-btn-fire" data-mc="fireBtn" aria-label="Atake">
          <span class="mc-fire-ring"></span>
          <span class="mc-fire-txt" data-mc="fireLabel">ATAKE</span>
        </button>
      </div>

      <div class="mc-rotate-banner hidden" data-mc="rotateBanner">
        <span>↻ I-rotate ang phone (landscape) para mas magandang laban</span>
        <button type="button" class="mc-rotate-close" data-mc="rotateClose" aria-label="Isara">✕</button>
      </div>
    `;
    container.appendChild(this.root);

    const q = <T extends HTMLElement>(key: string) =>
      this.root.querySelector<T>(`[data-mc="${key}"]`)!;

    this.lookZone = q('lookZone');
    this.joyZone = q('joyZone');
    this.joyBase = q('joyBase');
    this.joyKnob = q('joyKnob');
    this.sprintBadge = q('sprintBadge');

    this.fireBtn = q('fireBtn');
    this.fireLabel = q('fireLabel');
    this.jumpBtn = q('jumpBtn');
    this.skillBtn = q('skillBtn');
    this.skillLabelEl = q('skillLabel');
    this.skillBadgeEl = q('skillBadge');
    this.reloadBtn = q('reloadBtn');
    this.reloadLabelEl = q('reloadLabel');
    this.cancelBtn = q('cancelBtn');

    this.topActions = q('topActions');
    this.muteBtn = q('muteBtn');
    this.muteIconEl = q('muteIcon');

    this.rotateBanner = q('rotateBanner');

    this.bindEvents();

    this.handleOrientationResize = () => this.updateRotateHint();
    window.addEventListener('resize', this.handleOrientationResize);
    window.addEventListener('orientationchange', this.handleOrientationResize);
  }

  private bindEvents(): void {
    // 1. Dynamic Joystick on left side
    this.joyZone.addEventListener('pointerdown', (e) => {
      if (this.joyPointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.joyPointerId = e.pointerId;
      this.joyZone.setPointerCapture(e.pointerId);

      const zoneRect = this.joyZone.getBoundingClientRect();
      this.joyMaxRadius = Math.max(38, Math.min(54, Math.min(zoneRect.width, zoneRect.height) * 0.24));

      // Center floating thumbstick on touch point (clamped cleanly inside zone)
      const half = this.joyMaxRadius + 16;
      const localX = Math.max(half, Math.min(zoneRect.width - half, e.clientX - zoneRect.left));
      const localY = Math.max(half, Math.min(zoneRect.height - half, e.clientY - zoneRect.top));

      this.joyCenterX = zoneRect.left + localX;
      this.joyCenterY = zoneRect.top + localY;
      this.joyBase.classList.add('active');
      this.joyBase.style.left = `${localX}px`;
      this.joyBase.style.top = `${localY}px`;
      this.joyBase.style.bottom = 'auto';
      this.joyBase.style.transform = 'translate(-50%, -50%)';
      this.updateJoystick(e.clientX, e.clientY);
    });

    this.joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joyPointerId) return;
      e.preventDefault();
      this.updateJoystick(e.clientX, e.clientY);
    });

    const releaseJoy = (e: PointerEvent) => {
      if (e.pointerId !== this.joyPointerId) return;
      this.joyPointerId = null;
      this.joyBase.classList.remove('active', 'sprinting');
      this.joyBase.style.left = '';
      this.joyBase.style.top = '';
      this.joyBase.style.bottom = '';
      this.joyBase.style.transform = '';
      this.joyKnob.style.transform = 'translate(-50%, -50%)';
      this.sprintBadge.classList.remove('on');
      this.callbacks.onMove(0, 0, false);
    };
    this.joyZone.addEventListener('pointerup', releaseJoy);
    this.joyZone.addEventListener('pointercancel', releaseJoy);
    this.joyZone.addEventListener('lostpointercapture', releaseJoy);

    // 2. Touch Look / Aim Pad (full screen behind interactive buttons)
    this.lookZone.addEventListener('pointerdown', (e) => {
      if (this.lookPointerId !== null) return;
      e.preventDefault();
      this.lookPointerId = e.pointerId;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.lookZone.setPointerCapture(e.pointerId);
    });

    this.lookZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.lookPointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.lookLastX;
      const dy = e.clientY - this.lookLastY;
      this.lookLastX = e.clientX;
      this.lookLastY = e.clientY;
      this.callbacks.onLook(dx, dy);
    });

    const releaseLook = (e: PointerEvent) => {
      if (e.pointerId !== this.lookPointerId) return;
      this.lookPointerId = null;
    };
    this.lookZone.addEventListener('pointerup', releaseLook);
    this.lookZone.addEventListener('pointercancel', releaseLook);
    this.lookZone.addEventListener('lostpointercapture', releaseLook);

    // 3. Primary Fire / Place button (supports drag-to-aim while holding fire!)
    this.fireBtn.addEventListener('pointerdown', (e) => {
      if (this.firePointerId !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.firePointerId = e.pointerId;
      this.fireLastX = e.clientX;
      this.fireLastY = e.clientY;
      this.fireBtn.setPointerCapture(e.pointerId);
      this.fireBtn.classList.add('pressed');
      this.callbacks.onPrimaryDown();
    });

    this.fireBtn.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.firePointerId) return;
      e.preventDefault();
      const dx = e.clientX - this.fireLastX;
      const dy = e.clientY - this.fireLastY;
      this.fireLastX = e.clientX;
      this.fireLastY = e.clientY;
      if (Math.abs(dx) > 0 || Math.abs(dy) > 0) {
        this.callbacks.onLook(dx, dy);
      }
    });

    const releaseFire = (e: PointerEvent) => {
      if (e.pointerId !== this.firePointerId) return;
      this.firePointerId = null;
      this.fireBtn.classList.remove('pressed');
      this.callbacks.onPrimaryUp();
    };
    this.fireBtn.addEventListener('pointerup', releaseFire);
    this.fireBtn.addEventListener('pointercancel', releaseFire);
    this.fireBtn.addEventListener('lostpointercapture', releaseFire);

    // 4. Jump, Skill, Reload/Rotate, Cancel buttons
    this.bindTapButton(this.jumpBtn, () => this.callbacks.onJump());
    this.bindTapButton(this.skillBtn, () => this.callbacks.onSkill());
    this.bindTapButton(this.reloadBtn, () => {
      if (this.activePlacement) {
        this.callbacks.onRotate();
      } else {
        this.callbacks.onReload();
      }
    });
    this.bindTapButton(this.cancelBtn, () => this.callbacks.onCancelPlacement());

    // 5. Top utility buttons (Shop, Mute, Pause)
    const shopBtn = this.root.querySelector<HTMLButtonElement>('[data-mc="shopBtn"]')!;
    const pauseBtn = this.root.querySelector<HTMLButtonElement>('[data-mc="pauseBtn"]')!;
    this.bindTapButton(shopBtn, () => this.callbacks.onOpenShop());
    this.bindTapButton(this.muteBtn, () => this.callbacks.onToggleMute());
    this.bindTapButton(pauseBtn, () => this.callbacks.onPause());

    // 6. Portrait rotate hint dismiss
    const rotateClose = this.root.querySelector<HTMLButtonElement>('[data-mc="rotateClose"]')!;
    rotateClose.addEventListener('click', (e) => {
      e.stopPropagation();
      this.rotateDismissed = true;
      this.updateRotateHint();
    });
  }

  private bindTapButton(btn: HTMLButtonElement, action: () => void): void {
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.classList.add('pressed');
      action();
    });
    const clear = () => btn.classList.remove('pressed');
    btn.addEventListener('pointerup', clear);
    btn.addEventListener('pointercancel', clear);
    btn.addEventListener('pointerleave', clear);
  }

  private updateJoystick(clientX: number, clientY: number): void {
    const dx = clientX - this.joyCenterX;
    const dy = clientY - this.joyCenterY;
    const rawDist = Math.hypot(dx, dy);
    const maxR = this.joyMaxRadius;
    const clampedDist = Math.min(rawDist, maxR);
    const angle = rawDist > 0.001 ? Math.atan2(dy, dx) : 0;

    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;
    this.joyKnob.style.transform = `translate(calc(-50% + ${knobX}px), calc(-50% + ${knobY}px))`;

    const deadzone = 0.14;
    const normMag = rawDist / maxR;
    if (normMag < deadzone) {
      this.sprintBadge.classList.remove('on');
      this.joyBase.classList.remove('sprinting');
      this.callbacks.onMove(0, 0, false);
      return;
    }

    const strength = Math.min(1, (normMag - deadzone) / (1 - deadzone));
    const moveX = Math.cos(angle) * strength;
    const moveY = -Math.sin(angle) * strength; // Screen up = forward (+Y)
    const sprint = normMag > 0.88 && moveY > 0.45;
    this.sprintBadge.classList.toggle('on', sprint);
    this.joyBase.classList.toggle('sprinting', sprint);
    this.callbacks.onMove(moveX, moveY, sprint);
  }

  public resetInputs(): void {
    this.joyPointerId = null;
    this.lookPointerId = null;
    this.firePointerId = null;
    this.joyBase.classList.remove('active', 'sprinting');
    this.joyBase.style.left = '';
    this.joyBase.style.top = '';
    this.joyBase.style.bottom = '';
    this.joyBase.style.transform = '';
    this.joyKnob.style.transform = 'translate(-50%, -50%)';
    this.sprintBadge.classList.remove('on');
    this.fireBtn.classList.remove('pressed');
    this.callbacks.onMove(0, 0, false);
    this.callbacks.onPrimaryUp();
  }

  public sync(state: MobileControlState): void {
    if (this.isVisible && !state.visible) {
      this.resetInputs();
    }
    this.isVisible = state.visible;
    this.activePlacement = state.activePlacement;
    this.root.classList.toggle('hidden', !state.visible);

    if (!state.visible) return;

    this.topActions.classList.remove('hidden');
    this.muteIconEl.textContent = state.muted ? '🔇' : '🔊';
    this.muteBtn.classList.toggle('muted', state.muted);

    const placing = state.activePlacement !== null;
    this.fireBtn.classList.toggle('placing', placing);
    this.fireBtn.classList.toggle('invalid', placing && !state.placementValid);
    this.fireLabel.textContent = placing ? 'ITAYO' : 'ATAKE';

    this.cancelBtn.classList.toggle('hidden', !placing);
    this.reloadBtn.classList.toggle('hidden', !(placing || state.showReload));
    this.reloadLabelEl.textContent = placing ? 'IKOT' : 'RELOAD';

    this.skillBtn.classList.toggle('hidden', placing || !state.showSkill);
    this.skillBtn.classList.toggle('not-ready', !state.skillReady);
    this.skillLabelEl.textContent = state.skillLabel;
    this.skillBadgeEl.textContent = state.skillBadge;

    this.updateRotateHint();
  }

  private updateRotateHint(): void {
    const isPortrait = window.innerHeight > window.innerWidth;
    const show = this.isVisible && isPortrait && !this.rotateDismissed;
    this.rotateBanner.classList.toggle('hidden', !show);
  }

  public dispose(): void {
    window.removeEventListener('resize', this.handleOrientationResize);
    window.removeEventListener('orientationchange', this.handleOrientationResize);
    this.root.remove();
  }
}
