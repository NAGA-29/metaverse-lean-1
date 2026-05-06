import * as THREE from "three";

const WALK_CLIP_KEYWORDS = [
  "walk",
  "walking",
  "run",
  "running",
  "jog",
  "move",
  "locomotion",
  "歩",
  "走",
];

/**
 * Finds the most likely walking animation from a model's animation clips.
 * @param {THREE.AnimationClip[]} animations Animation clips from GLTF.
 * @returns {THREE.AnimationClip | null} Selected walking clip.
 */
function findWalkClip(animations) {
  if (!Array.isArray(animations) || animations.length === 0) return null;

  const namedClip = animations.find((clip) => {
    const name = clip.name.toLowerCase();
    return WALK_CLIP_KEYWORDS.some((keyword) => name.includes(keyword));
  });

  return namedClip || (animations.length === 1 ? animations[0] : null);
}

/**
 * Owns avatar animation playback so player classes only decide movement state.
 */
export class AvatarAnimationController {
  /**
   * @param {THREE.Object3D} root Avatar object root.
   * @param {THREE.AnimationClip[]} animations Animation clips available for the avatar.
   */
  constructor(root, animations = []) {
    this.root = root;
    this.mixer = null;
    this.walkAction = null;
    this.isWalking = false;
    this.rootPosition = root.position.clone();
    this.rootQuaternion = root.quaternion.clone();
    this.rootScale = root.scale.clone();

    const walkClip = findWalkClip(animations);

    if (walkClip) {
      this.mixer = new THREE.AnimationMixer(root);
      this.walkAction = this.mixer.clipAction(walkClip);
      this.walkAction.setLoop(THREE.LoopRepeat);
      this.walkAction.clampWhenFinished = false;
      this.walkAction.enabled = true;
    }
  }

  /**
   * Starts or stops walking playback.
   * @param {boolean} shouldWalk Whether the avatar is currently moving.
   * @returns {void}
   */
  setWalking(shouldWalk) {
    if (!this.walkAction || this.isWalking === shouldWalk) return;

    this.isWalking = shouldWalk;

    if (shouldWalk) {
      this.walkAction.reset().fadeIn(0.15).play();
    } else {
      this.walkAction.fadeOut(0.15);
    }
  }

  /**
   * Advances the active animation mixer.
   * @param {number} deltaSeconds Time since the last rendered frame.
   * @returns {void}
   */
  update(deltaSeconds) {
    if (this.mixer && Number.isFinite(deltaSeconds) && deltaSeconds > 0) {
      this.mixer.update(deltaSeconds);
      this.root.position.copy(this.rootPosition);
      this.root.quaternion.copy(this.rootQuaternion);
      this.root.scale.copy(this.rootScale);
    }
  }

  /**
   * Releases animation mixer references before the avatar object is disposed.
   * @returns {void}
   */
  dispose() {
    if (!this.mixer) return;

    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.mixer = null;
    this.walkAction = null;
    this.isWalking = false;
  }
}
