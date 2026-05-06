import * as THREE from "three";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";
import { createDynamicCapsuleBody, rapier } from "../world/physics.js";
import { createDefaultLocalAvatar } from "./defaultAvatar.js";
import { AvatarAnimationController } from "./avatarAnimationController.js";
import { disposeObject3D } from "./avatarResources.js";

const MOVE_SPEED = 5;
const JUMP_FORCE = 5;
const BODY_HEIGHT = 0.85;
const GROUND_CHECK_TOLERANCE = 0.08;
const FIRST_PERSON_CAMERA_HEIGHT = 0.2;
const THIRD_PERSON_CAMERA_HEIGHT = 1.15;
const THIRD_PERSON_CAMERA_DISTANCE = 3.2;

const keys = {};

window.addEventListener("keydown", (e) => { keys[e.code] = true; });
window.addEventListener("keyup", (e) => { keys[e.code] = false; });

/**
 * Controls the local player's input, physics body, avatar model, and camera.
 */
export class LocalPlayer {
  /**
   * @param {THREE.Scene} scene Scene that owns the player avatar group.
   * @param {import("@dimforge/rapier3d-compat").World} physicsWorld Physics world that owns the player body.
   * @param {THREE.Camera} camera Camera controlled by the player.
   * @param {boolean} isMobile Whether mobile controls should be enabled.
   */
  constructor(scene, physicsWorld, camera, isMobile) {
    this.scene = scene;
    this.physicsWorld = physicsWorld;
    this.camera = camera;
    this.isMobile = isMobile;
    this.userId = null;
    this._canJump = false;
    this._cameraEuler = new THREE.Euler(0, 0, 0, "YXZ");
    this._sensorEuler = new THREE.Euler(0, 0, 0, "YXZ");
    this._touchEuler = new THREE.Euler(0, 0, 0, "YXZ");
    this._isTouching = false;
    this._avatarModel = null;
    this._avatarFacingGroup = null;
    this._avatarAnimation = null;
    this._isCustomAvatar = false;
    this._isAvatarForwardFlipped = false;

    this._buildMesh();
    this._buildPhysics();

    if (!isMobile) {
      this._initPointerLock();
    } else {
      this._initDeviceOrientation();
      this._initTouchCamera();
    }
  }

  /**
   * Creates the visible avatar group and attaches the default avatar.
   * @returns {void}
   */
  _buildMesh() {
    this.avatarGroup = new THREE.Group();
    this._replaceAvatarObject(createDefaultLocalAvatar(), [], false);
    this.scene.add(this.avatarGroup);
  }

  /**
   * Replaces the current local avatar with a loaded model.
   * @param {THREE.Object3D} object Avatar object to display.
   * @param {THREE.AnimationClip[]} [animations=[]] Animation clips bundled with the avatar.
   * @returns {void}
   */
  setAvatarObject(object, animations = [], options = {}) {
    this._isAvatarForwardFlipped = Boolean(options.flipForward);
    this._replaceAvatarObject(object, animations, true);
  }

  /**
   * Flips the custom avatar front/back without changing player movement.
   * @param {boolean} isFlipped Whether the model should face the opposite direction.
   * @returns {void}
   */
  setAvatarForwardFlipped(isFlipped) {
    this._isAvatarForwardFlipped = Boolean(isFlipped);
    this._applyAvatarFacing();
  }

  /**
   * Swaps the current avatar object and disposes the previous one.
   * @param {THREE.Object3D} object Avatar object to attach.
   * @param {THREE.AnimationClip[]} animations Animation clips bundled with the object.
   * @param {boolean} isCustomAvatar Whether the object came from user-uploaded data.
   * @returns {void}
   */
  _replaceAvatarObject(object, animations, isCustomAvatar) {
    if (this._avatarFacingGroup) {
      // Three.jsのGPUリソースは参照を外すだけでは解放されないため明示的に破棄する。
      this._avatarAnimation?.dispose();
      this.avatarGroup.remove(this._avatarFacingGroup);
      disposeObject3D(this._avatarFacingGroup);
    }

    this._avatarFacingGroup = new THREE.Group();
    this._avatarModel = object;
    this._avatarAnimation = new AvatarAnimationController(object, animations);
    this._isCustomAvatar = isCustomAvatar;
    this._avatarFacingGroup.add(object);
    this._applyAvatarFacing();
    this.avatarGroup.add(this._avatarFacingGroup);
  }

  /**
   * Applies model-local front/back correction.
   * @returns {void}
   */
  _applyAvatarFacing() {
    if (!this._avatarFacingGroup) return;

    const rotationY = this._isCustomAvatar && this._isAvatarForwardFlipped ? Math.PI : 0;
    this._avatarFacingGroup.rotation.y = rotationY;
  }

  /**
   * Creates the Rapier rigid body used for movement and collisions.
   * @returns {void}
   */
  _buildPhysics() {
    this.rigidBody = createDynamicCapsuleBody(this.physicsWorld, 0, 2, 0);
  }

  /**
   * Enables desktop pointer-lock camera controls.
   * @returns {void}
   */
  _initPointerLock() {
    this.controls = new PointerLockControls(this.camera, document.body);

    document.addEventListener("click", (event) => {
      // アバター設定などのUI操作では視点ロックを奪わない。
      if (event.target.closest("[data-ui-interactive]")) return;
      if (document.getElementById("overlay").style.display === "none") {
        this.controls.lock();
      }
    });

    this.controls.addEventListener("lock", () => {
      document.getElementById("hud").style.display = "block";
    });
    this.controls.addEventListener("unlock", () => {
      document.getElementById("hud").style.display = "block";
    });
  }

  /**
   * Enables mobile device-orientation camera controls.
   * @returns {void}
   */
  _initDeviceOrientation() {
    window.addEventListener("deviceorientation", (e) => {
      if (e.alpha == null) return;
      // タッチ操作中は手動カメラを優先し、センサー値で上書きしない。
      if (this._isTouching) return;
      const alpha = THREE.MathUtils.degToRad(e.alpha);
      const beta = THREE.MathUtils.degToRad(e.beta);
      const gamma = THREE.MathUtils.degToRad(e.gamma);

      this._sensorEuler.set(beta - Math.PI / 2, alpha, -gamma, "YXZ");
      this._applyMobileCameraOrientation();
    });
  }

  /**
   * Enables touch-drag camera controls and touch jump input.
   * @returns {void}
   */
  _initTouchCamera() {
    const area = document.getElementById("camera-area");
    let lastX = null;
    let lastY = null;

    area.addEventListener("touchstart", (e) => {
      const t = e.changedTouches[0];
      lastX = t.clientX;
      lastY = t.clientY;
      this._isTouching = true;
    }, { passive: true });

    area.addEventListener("touchmove", (e) => {
      const t = e.changedTouches[0];
      const dx = t.clientX - lastX;
      const dy = t.clientY - lastY;
      lastX = t.clientX;
      lastY = t.clientY;

      this._touchEuler.y -= dx * 0.003;
      this._touchEuler.x -= dy * 0.003;
      this._applyMobileCameraOrientation();
    }, { passive: true });

    area.addEventListener("touchend", () => {
      lastX = null;
      lastY = null;
      this._isTouching = false;
    }, { passive: true });

    document.getElementById("jump-btn").addEventListener("touchstart", (e) => {
      e.preventDefault();
      this._tryJump();
    });
  }

  /**
   * Reads keyboard movement state and consumes a pending jump key press.
   * @returns {{forward: number, strafe: number}} Normalized movement input.
   */
  getKeyboardInput() {
    const forward = (keys["KeyW"] || keys["ArrowUp"]) ? 1 : 0;
    const backward = (keys["KeyS"] || keys["ArrowDown"]) ? 1 : 0;
    const left = (keys["KeyA"] || keys["ArrowLeft"]) ? 1 : 0;
    const right = (keys["KeyD"] || keys["ArrowRight"]) ? 1 : 0;

    if (keys["Space"]) {
      this._tryJump();
      keys["Space"] = false;
    }

    return { forward: forward - backward, strafe: right - left };
  }

  /**
   * Applies an upward impulse if the player is grounded.
   * @returns {void}
   */
  _tryJump() {
    const pos = this.rigidBody.translation();
    // 足元に短いRayを飛ばして、地面に接している時だけジャンプを許可する。
    const ray = new rapier.Ray(
      { x: pos.x, y: pos.y, z: pos.z },
      { x: 0, y: -1, z: 0 }
    );
    const hit = this.physicsWorld.castRay(
      ray,
      BODY_HEIGHT + GROUND_CHECK_TOLERANCE,
      true,
      undefined,
      undefined,
      undefined,
      this.rigidBody
    );
    const isGrounded = hit != null;

    if (isGrounded) {
      this.rigidBody.applyImpulse({ x: 0, y: JUMP_FORCE, z: 0 }, true);
    }
  }

  /**
   * Combines sensor and touch orientation into the mobile camera quaternion.
   * @returns {void}
   */
  _applyMobileCameraOrientation() {
    if (!this.isMobile) return;
    const pitch = Math.max(
      -Math.PI / 2,
      Math.min(Math.PI / 2, this._sensorEuler.x + this._touchEuler.x)
    );
    const yaw = this._sensorEuler.y + this._touchEuler.y;
    this._cameraEuler.set(pitch, yaw, this._sensorEuler.z, "YXZ");
    this.camera.quaternion.setFromEuler(this._cameraEuler);
  }

  /**
   * Applies movement input, syncs the avatar transform, and updates the camera.
   * @param {{forward: number, strafe: number}} input Movement input from keyboard or joystick.
   * @param {number} deltaSeconds Time since the last rendered frame.
   * @returns {void}
   */
  update(input, deltaSeconds) {
    const { forward, strafe } = input;

    // 入力方向はカメラの向きを基準にする。上下成分は移動に使わない。
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    dir.y = 0;
    dir.normalize();

    const right = new THREE.Vector3();
    right.crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();

    const move = new THREE.Vector3();
    move.addScaledVector(dir, forward * MOVE_SPEED);
    move.addScaledVector(right, strafe * MOVE_SPEED);
    const isMoving = move.lengthSq() > 0.0001;

    const currentVel = this.rigidBody.linvel();
    this.rigidBody.setLinvel(
      { x: move.x, y: currentVel.y, z: move.z },
      true
    );

    const pos = this.rigidBody.translation();
    const avatarY = this._isCustomAvatar ? pos.y : pos.y - BODY_HEIGHT;
    this.avatarGroup.position.set(pos.x, avatarY, pos.z);
    this.avatarGroup.rotation.y = this.getRotationY();
    this._avatarAnimation?.setWalking(isMoving);
    this._avatarAnimation?.update(deltaSeconds);

    this._updateCameraPosition(pos);
  }

  /**
   * Places the camera for either first-person default view or third-person custom avatar view.
   * @param {{x: number, y: number, z: number}} pos Current physics body position.
   * @returns {void}
   */
  _updateCameraPosition(pos) {
    if (!this._isCustomAvatar) {
      // デフォルトアバターは半透明なので一人称に近い位置で操作する。
      this.camera.position.set(pos.x, pos.y + FIRST_PERSON_CAMERA_HEIGHT, pos.z);
      return;
    }

    // カスタムモデルは全身が見えるように、向いている方向の後ろへカメラを置く。
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;

    if (forward.lengthSq() === 0) {
      forward.set(0, 0, -1);
    } else {
      forward.normalize();
    }

    this.camera.position.set(
      pos.x - forward.x * THIRD_PERSON_CAMERA_DISTANCE,
      pos.y + THIRD_PERSON_CAMERA_HEIGHT,
      pos.z - forward.z * THIRD_PERSON_CAMERA_DISTANCE
    );
  }

  /**
   * Gets the current player position for network synchronization.
   * @returns {{x: number, y: number, z: number}} Current physics body position.
   */
  getPosition() {
    const pos = this.rigidBody.translation();
    return { x: pos.x, y: pos.y, z: pos.z };
  }

  /**
   * Gets the yaw angle derived from the camera direction.
   * @returns {number} Rotation around the Y axis in radians.
   */
  getRotationY() {
    const dir = new THREE.Vector3();
    this.camera.getWorldDirection(dir);
    return Math.atan2(dir.x, dir.z);
  }
}
