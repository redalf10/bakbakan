import * as THREE from 'three';
import { PointerLockControls } from 'three/examples/jsm/controls/PointerLockControls.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { ARENA_HALF } from '../world/Arena.ts';
import {
  COLLISION_GROUP_DEFENSE,
  COLLISION_GROUP_PLAYER,
  COLLISION_GROUP_WORLD,
  makeCollisionGroups,
} from '../types.ts';

export class PlayerController {
  public readonly controls: PointerLockControls;
  public readonly camera: THREE.PerspectiveCamera;
  public bobPhase = 0;
  public moveSpeedRatio = 0;
  public speedMultiplier = 1.0;
  public isGrounded = false;
  public isSprinting = false;

  private readonly world: RAPIER.World;
  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly filterGroups = makeCollisionGroups(
    COLLISION_GROUP_PLAYER,
    COLLISION_GROUP_WORLD | COLLISION_GROUP_DEFENSE,
  );

  // Capsule dimensions: total height = 2 * halfHeight + 2 * radius = 1.80m
  private readonly capsuleHalfHeight = 0.48;
  private readonly capsuleRadius = 0.42;
  private readonly eyeOffsetFromCenter = 0.68; // 1.58m above feet

  private readonly keys = new Set<string>();
  private touchMoveX = 0;
  private touchMoveY = 0;
  private touchSprint = false;
  private readonly moveDir = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly horizVelocity = new THREE.Vector3();
  private verticalVelocity = 0;
  private coyoteTimer = 0;
  private jumpBufferTimer = 0;
  private enabled = false;

  private readonly baseFov = 75;
  private readonly sprintFov = 82;
  private currentFov = 75;
  private cameraPitchKick = 0;
  private appliedRecoilKick = 0;
  private readonly tempEuler = new THREE.Euler(0, 0, 0, 'YXZ');

  private onLockChange: ((locked: boolean) => void) | null = null;
  private readonly handleKeyDown: (e: KeyboardEvent) => void;
  private readonly handleKeyUp: (e: KeyboardEvent) => void;
  private readonly handleBlur: () => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    domElement: HTMLElement,
    world: RAPIER.World,
    onLockChange?: (locked: boolean) => void,
  ) {
    this.camera = camera;
    this.world = world;
    this.onLockChange = onLockChange ?? null;
    this.controls = new PointerLockControls(camera, domElement);

    // Create Rapier3D kinematic capsule body + CharacterController for butter-smooth wall sliding & ramp climbing
    const startPos = { x: 0, y: 1.5 + this.capsuleHalfHeight + this.capsuleRadius + 0.05, z: 1.8 };
    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      startPos.x,
      startPos.y,
      startPos.z,
    );
    this.body = this.world.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.capsule(this.capsuleHalfHeight, this.capsuleRadius)
      .setCollisionGroups(this.filterGroups);
    this.collider = this.world.createCollider(colliderDesc, this.body);

    this.controller = this.world.createCharacterController(0.05);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setMaxSlopeClimbAngle((42 * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((50 * Math.PI) / 180);
    this.controller.enableAutostep(0.4, 0.25, true);
    this.controller.enableSnapToGround(0.35);
    this.controller.setApplyImpulsesToDynamicBodies(false);

    this.syncCameraToBody(0);

    this.controls.addEventListener('lock', () => {
      this.onLockChange?.(true);
    });
    this.controls.addEventListener('unlock', () => {
      this.keys.clear();
      this.onLockChange?.(false);
    });

    this.handleKeyDown = (e: KeyboardEvent) => {
      this.keys.add(e.code);
      if (e.code === 'Space' && this.enabled) {
        this.jumpBufferTimer = 0.14;
        e.preventDefault();
      }
    };
    this.handleKeyUp = (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    };
    this.handleBlur = () => {
      this.keys.clear();
    };

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
  }

  public get isLocked(): boolean {
    return this.controls.isLocked;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.touchMoveX = 0;
      this.touchMoveY = 0;
      this.touchSprint = false;
      this.moveSpeedRatio = 0;
      this.isSprinting = false;
    }
  }

  public setTouchMove(x: number, y: number, sprint: boolean): void {
    this.touchMoveX = THREE.MathUtils.clamp(x, -1, 1);
    this.touchMoveY = THREE.MathUtils.clamp(y, -1, 1);
    this.touchSprint = sprint;
  }

  public queueJump(): void {
    if (this.enabled) {
      this.jumpBufferTimer = 0.14;
    }
  }

  public addLookDelta(dx: number, dy: number, sensitivity = 0.0046): void {
    if (!this.enabled) return;
    this.tempEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    // Remove temporary recoil kick before updating base aim so recoil never drifts
    this.tempEuler.x -= this.appliedRecoilKick;
    this.tempEuler.y -= dx * sensitivity;
    this.tempEuler.x = THREE.MathUtils.clamp(
      this.tempEuler.x - dy * sensitivity,
      -Math.PI / 2 + 0.04,
      Math.PI / 2 - 0.04,
    );
    this.tempEuler.x = THREE.MathUtils.clamp(
      this.tempEuler.x + this.appliedRecoilKick,
      -Math.PI / 2,
      Math.PI / 2,
    );
    this.camera.quaternion.setFromEuler(this.tempEuler);
  }

  public lock(): void {
    const dom = this.controls.domElement;
    if (!dom) return;
    try {
      const result = dom.requestPointerLock() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Gracefully ignore pointer lock rejections (e.g. iframe preview or user cooldown)
        });
      }
    } catch {
      // Ignore synchronous SecurityError/NotSupportedError rejections cleanly
    }
  }

  public unlock(): void {
    if (this.controls.isLocked) {
      this.controls.unlock();
    }
  }

  public addRecoilKick(pitchRadians: number): void {
    this.cameraPitchKick = Math.min(0.08, this.cameraPitchKick + pitchRadians);
  }

  public getFootPosition(out = new THREE.Vector3()): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y - (this.capsuleHalfHeight + this.capsuleRadius), t.z);
  }

  public getEyePosition(out = new THREE.Vector3()): THREE.Vector3 {
    const t = this.body.translation();
    return out.set(t.x, t.y + this.eyeOffsetFromCenter, t.z);
  }

  public getYaw(): number {
    this.tempEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    return this.tempEuler.y + Math.PI;
  }

  public getPitch(): number {
    this.tempEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
    return this.tempEuler.x - this.appliedRecoilKick;
  }

  public reset(): void {
    this.resetAt(0, 2.0, 0);
  }

  public resetAt(x: number, z: number, facingYaw = 0): void {
    const spawnY = 1.5 + this.capsuleHalfHeight + this.capsuleRadius + 0.08;
    this.body.setNextKinematicTranslation({ x, y: spawnY, z });
    this.body.setTranslation({ x, y: spawnY, z }, true);
    this.horizVelocity.set(0, 0, 0);
    this.verticalVelocity = 0;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.bobPhase = 0;
    this.moveSpeedRatio = 0;
    this.cameraPitchKick = 0;
    this.appliedRecoilKick = 0;
    this.keys.clear();
    this.camera.rotation.set(0, facingYaw, 0, 'YXZ');
    this.syncCameraToBody(0);
  }

  public update(dt: number): void {
    // Undo previous frame's temporary recoil offset so PointerLockControls never drifts
    if (this.appliedRecoilKick !== 0) {
      this.tempEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.tempEuler.x = THREE.MathUtils.clamp(
        this.tempEuler.x - this.appliedRecoilKick,
        -Math.PI / 2,
        Math.PI / 2,
      );
      this.camera.quaternion.setFromEuler(this.tempEuler);
      this.appliedRecoilKick = 0;
    }

    // Recover recoil camera kick smoothly
    if (this.cameraPitchKick > 0.0001) {
      this.cameraPitchKick = Math.max(0, this.cameraPitchKick - dt * 0.24);
    }

    if (!this.enabled) {
      this.syncCameraToBody(0);
      return;
    }

    // Gather horizontal input relative to camera yaw (keyboard + virtual touch stick)
    const kbForward =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const kbRight =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);
    const moveForward = kbForward !== 0 ? kbForward : this.touchMoveY;
    const moveRight = kbRight !== 0 ? kbRight : this.touchMoveX;

    this.forward.set(0, 0, -1).applyQuaternion(this.camera.quaternion);
    this.forward.y = 0;
    if (this.forward.lengthSq() > 0.0001) this.forward.normalize();

    this.right.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
    this.right.y = 0;
    if (this.right.lengthSq() > 0.0001) this.right.normalize();

    this.moveDir.set(0, 0, 0);
    this.moveDir.addScaledVector(this.forward, moveForward);
    this.moveDir.addScaledVector(this.right, moveRight);
    const moveMag = Math.min(1, this.moveDir.length());
    const hasInput = moveMag > 0.001;
    if (hasInput) this.moveDir.normalize();

    const sprintHeld = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.touchSprint;
    this.isSprinting = hasInput && sprintHeld && moveForward >= 0;

    const walkSpeed = 7.4 * this.speedMultiplier;
    const sprintSpeed = 11.2 * this.speedMultiplier;
    const targetSpeed = hasInput ? (this.isSprinting ? sprintSpeed : walkSpeed) * moveMag : 0;

    // Smooth responsive acceleration & deceleration
    const accel = this.isGrounded ? (hasInput ? 18 : 14) : 7.5;
    const blend = Math.min(1, accel * dt);
    this.horizVelocity.x += (this.moveDir.x * targetSpeed - this.horizVelocity.x) * blend;
    this.horizVelocity.z += (this.moveDir.z * targetSpeed - this.horizVelocity.z) * blend;

    // Coyote time & jump buffer
    if (this.isGrounded) {
      this.coyoteTimer = 0.12;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this.verticalVelocity = 8.4; // ~1.47m peak — clears 1.15m wooden barricades cleanly
      this.jumpBufferTimer = 0;
      this.coyoteTimer = 0;
      this.isGrounded = false;
    }

    // Gravity
    const gravity = 24.0;
    if (this.isGrounded && this.verticalVelocity < 0) {
      this.verticalVelocity = -1.5; // Gentle downward stickiness for ramps
    } else {
      this.verticalVelocity -= gravity * dt;
      if (this.verticalVelocity < -32) this.verticalVelocity = -32;
    }

    // Compute collision-resolved displacement using Rapier CharacterController
    const desired = {
      x: this.horizVelocity.x * dt,
      y: this.verticalVelocity * dt,
      z: this.horizVelocity.z * dt,
    };

    this.controller.computeColliderMovement(
      this.collider,
      desired,
      undefined,
      this.filterGroups,
    );

    const corrected = this.controller.computedMovement();
    this.isGrounded = this.controller.computedGrounded();

    if (this.isGrounded && this.verticalVelocity < 0) {
      this.verticalVelocity = 0;
    }

    // Prevent ceiling bounce momentum lingering
    if (!this.isGrounded && this.verticalVelocity > 0 && Math.abs(corrected.y) < Math.abs(desired.y) * 0.2) {
      this.verticalVelocity = 0;
    }

    const pos = this.body.translation();
    let nx = pos.x + corrected.x;
    let ny = pos.y + corrected.y;
    let nz = pos.z + corrected.z;

    // Hard safety clamp inside arena bounds
    const maxBound = ARENA_HALF - 0.8;
    nx = Math.max(-maxBound, Math.min(maxBound, nx));
    nz = Math.max(-maxBound, Math.min(maxBound, nz));
    if (ny < this.capsuleHalfHeight + this.capsuleRadius) {
      ny = this.capsuleHalfHeight + this.capsuleRadius;
      this.verticalVelocity = 0;
      this.isGrounded = true;
    }

    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });
    this.body.setTranslation({ x: nx, y: ny, z: nz }, true);

    // Bob phase & dynamic FOV for tactile sprint feel
    const horizSpeed = Math.hypot(corrected.x, corrected.z) / Math.max(dt, 0.0001);
    this.moveSpeedRatio = Math.min(1, horizSpeed / sprintSpeed);
    if (this.isGrounded && horizSpeed > 0.4) {
      this.bobPhase += dt * (this.isSprinting ? 13.5 : 9.8);
    }

    const targetFov = this.isSprinting && horizSpeed > 6 ? this.sprintFov : this.baseFov;
    if (Math.abs(targetFov - this.currentFov) > 0.05) {
      this.currentFov += (targetFov - this.currentFov) * Math.min(1, dt * 8);
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    const headBobY = this.isGrounded ? Math.sin(this.bobPhase * 2) * 0.032 * this.moveSpeedRatio : 0;
    this.syncCameraToBody(headBobY);
  }

  private syncCameraToBody(headBobY: number): void {
    const t = this.body.translation();
    this.camera.position.set(t.x, t.y + this.eyeOffsetFromCenter + headBobY, t.z);
    // Apply temporary recoil pitch kick cleanly without accumulating drift
    if (this.cameraPitchKick > 0.0001) {
      const apply = this.cameraPitchKick * 0.34;
      this.tempEuler.setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.tempEuler.x = THREE.MathUtils.clamp(
        this.tempEuler.x + apply,
        -Math.PI / 2,
        Math.PI / 2,
      );
      this.camera.quaternion.setFromEuler(this.tempEuler);
      this.appliedRecoilKick = apply;
    }
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.controls.dispose();
  }
}
