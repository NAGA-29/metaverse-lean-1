import * as THREE from "three";
import { AvatarAnimationController } from "./avatarAnimationController.js";
import { disposeObject3D } from "./avatarResources.js";
import { loadAvatarModelFromPayload } from "./avatarModelLoader.js";

const LERP_FACTOR = 0.18;
const POSITION_LIMIT = 1e6;
const HEAD_SIZE = 0.5;
const MOVING_DISTANCE_SQ = 0.0004;

/**
 * Gets the model-local rotation needed for front/back correction.
 * @param {object | null | undefined} avatarPayload Serialized avatar payload.
 * @returns {number} Y-axis rotation in radians.
 */
function getAvatarFacingRotationY(avatarPayload) {
  return avatarPayload?.settings?.flipForward ? Math.PI : 0;
}

/**
 * Checks whether a server player snapshot is usable for rendering.
 * @param {unknown} info Player state received from the server.
 * @returns {boolean} True when position and rotation are finite and within bounds.
 */
function isValidPlayerState(info) {
  const position = info?.position;
  return (
    position &&
    typeof position === "object" &&
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Number.isFinite(position.z) &&
    Math.abs(position.x) <= POSITION_LIMIT &&
    Math.abs(position.y) <= POSITION_LIMIT &&
    Math.abs(position.z) <= POSITION_LIMIT &&
    Number.isFinite(info.rotationY)
  );
}

/**
 * Creates the fallback block avatar used until a remote custom avatar loads.
 * @returns {THREE.Group} Remote avatar placeholder.
 */
function createAvatarMesh() {
  const group = new THREE.Group();

  const bodyGeo = new THREE.BoxGeometry(0.6, 1.8, 0.6);
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xff6644 });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.castShadow = true;
  group.add(body);

  const headGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const headMat = new THREE.MeshLambertMaterial({ color: 0xff8866 });
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.y = 1.15;
  head.castShadow = true;
  group.add(head);

  const faceGeo = new THREE.PlaneGeometry(0.26, 0.18);
  const faceMat = new THREE.MeshBasicMaterial({ color: 0xfff36b });
  const face = new THREE.Mesh(faceGeo, faceMat);
  face.position.set(0, 1.15, HEAD_SIZE / 2 + 0.001);
  group.add(face);

  return group;
}

/**
 * Creates a floating name label sprite.
 * @param {string} text Text to render on the label.
 * @returns {THREE.Sprite} Label sprite.
 */
function createLabel(text) {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgba(0,0,0,0.5)";
  ctx.roundRect(0, 0, 256, 64, 8);
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 36px sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 128, 32);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.5, 0.4, 1);
  sprite.position.y = 1.8;
  return sprite;
}

/**
 * Releases all Three.js resources owned by a remote player group.
 * @param {THREE.Object3D} group Remote player root group.
 * @returns {void}
 */
function cleanupPlayerResources(group) {
  disposeObject3D(group);
}

/**
 * Maintains remote player objects from server snapshots.
 */
export class RemotePlayerManager {
  /**
   * @param {THREE.Scene} scene Scene that owns remote player groups.
   */
  constructor(scene) {
    this.scene = scene;
    this.players = new Map();
  }

  /**
   * Applies front/back correction to a loaded remote avatar object.
   * @param {object} player Internal remote player record.
   * @param {object | null | undefined} avatarPayload Serialized avatar payload.
   * @returns {void}
   */
  _applyRemoteAvatarFacing(player, avatarPayload) {
    const rotationY = getAvatarFacingRotationY(avatarPayload);
    player.avatarFacingRotationY = rotationY;

    if (player.avatarFacingGroup) {
      player.avatarFacingGroup.rotation.y = rotationY;
    }
  }

  /**
   * Loads and applies a remote custom avatar when its version changes.
   * @param {object} player Internal remote player record.
   * @param {object | null} avatarPayload Serialized avatar payload from the server.
   * @param {number | null} avatarVersion Avatar version timestamp.
   * @returns {Promise<void>}
   */
  async _setRemoteAvatar(player, avatarPayload, avatarVersion) {
    if (!avatarPayload) return;

    if (player.avatarVersion === avatarVersion) {
      this._applyRemoteAvatarFacing(player, avatarPayload);
      return;
    }

    // avatarVersionで同じモデルの再読み込みを避ける。
    player.avatarVersion = avatarVersion;

    try {
      const avatar = await loadAvatarModelFromPayload(avatarPayload);

      if (player.avatarObject) {
        player.avatarAnimation?.dispose();
        player.group.remove(player.avatarObject);
        disposeObject3D(player.avatarObject);
      }

      const avatarFacingGroup = new THREE.Group();
      avatarFacingGroup.add(avatar.object);
      player.avatarObject = avatarFacingGroup;
      player.avatarFacingGroup = avatarFacingGroup;
      player.avatarModel = avatar.object;
      player.avatarAnimation = new AvatarAnimationController(avatar.object, avatar.animations);
      this._applyRemoteAvatarFacing(player, avatarPayload);
      player.group.add(player.avatarObject);
    } catch (error) {
      console.error("Failed to load remote avatar:", error);
    }
  }

  /**
   * Reconciles remote player objects with the latest server state.
   * @param {Record<string, object>} serverData Player states keyed by user id.
   * @param {string | null} localUserId Current user's id, excluded from remote rendering.
   * @returns {void}
   */
  update(serverData, localUserId) {
    const serverIds = new Set(Object.keys(serverData));

    for (const [id, info] of Object.entries(serverData)) {
      // 自分自身はLocalPlayerが描画・物理更新するため、リモート表示から除外する。
      if (id === localUserId) continue;
      if (!isValidPlayerState(info)) continue;

      if (!this.players.has(id)) {
        const group = new THREE.Group();
        const avatarObject = createAvatarMesh();
        const label = createLabel(id.slice(0, 4));
        group.add(avatarObject);
        group.add(label);
        this.scene.add(group);
        const player = {
          group,
          avatarObject,
          avatarFacingGroup: avatarObject,
          avatarModel: avatarObject,
          avatarAnimation: new AvatarAnimationController(avatarObject, []),
          avatarFacingRotationY: 0,
          avatarVersion: null,
          targetPos: new THREE.Vector3(info.position.x, info.position.y, info.position.z),
          targetRotY: info.rotationY,
        };
        this.players.set(id, player);
        this._setRemoteAvatar(player, info.avatar, info.avatarVersion);
      } else {
        const p = this.players.get(id);
        p.targetPos.set(info.position.x, info.position.y, info.position.z);
        p.targetRotY = info.rotationY;
        this._setRemoteAvatar(p, info.avatar, info.avatarVersion);
      }
    }

    for (const [id] of this.players) {
      if (!serverIds.has(id)) {
        // サーバー側にいなくなったプレイヤーはシーンとGPUリソースの両方から取り除く。
        const p = this.players.get(id);
        p.avatarAnimation?.dispose();
        this.scene.remove(p.group);
        cleanupPlayerResources(p.group);
        this.players.delete(id);
      }
    }
  }

  /**
   * Smoothly interpolates all remote player transforms toward their targets.
   * @param {number} deltaSeconds Time since the last rendered frame.
   * @returns {void}
   */
  updateAll(deltaSeconds) {
    for (const [, p] of this.players) {
      const isMoving = p.group.position.distanceToSquared(p.targetPos) > MOVING_DISTANCE_SQ;

      // ネットワーク更新間隔の粗さを補間で隠して、移動を滑らかに見せる。
      p.group.position.lerp(p.targetPos, LERP_FACTOR);

      const currentRotY = p.group.rotation.y;
      let diff = p.targetRotY - currentRotY;
      // -PI〜PIに丸めて、反対方向へ大回りして回転しないようにする。
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      p.group.rotation.y += diff * LERP_FACTOR;
      p.avatarAnimation?.setWalking(isMoving);
      p.avatarAnimation?.update(deltaSeconds);
    }
  }
}
