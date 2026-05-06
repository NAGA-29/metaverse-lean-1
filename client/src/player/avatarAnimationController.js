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
const IDLE_CLIP_KEYWORDS = [
  "idle",
  "stand",
  "standing",
  "wait",
  "breath",
  "breathing",
  "待機",
  "立",
];
const REST_POSE_CLIP_KEYWORDS = [
  "tpose",
  "t-pose",
  "t_pose",
  "bind",
  "rest",
  "reference",
];
const ARM_LOWER_ANGLE = Math.PI / 3;

/**
 * Checks whether an animation clip is just a bind/rest pose candidate.
 * @param {THREE.AnimationClip} clip Animation clip.
 * @returns {boolean} True when the clip should not be auto-played.
 */
function isRestPoseClip(clip) {
  const name = clip.name.toLowerCase();
  return REST_POSE_CLIP_KEYWORDS.some((keyword) => name.includes(keyword));
}

/**
 * Finds an animation clip by preferred name keywords.
 * @param {THREE.AnimationClip[]} animations Animation clips from GLTF.
 * @param {string[]} keywords Name keywords.
 * @returns {THREE.AnimationClip | null} Selected clip.
 */
function findNamedClip(animations, keywords) {
  if (!Array.isArray(animations) || animations.length === 0) return null;

  return animations.find((clip) => {
    if (isRestPoseClip(clip)) return false;
    const name = clip.name.toLowerCase();
    return keywords.some((keyword) => name.includes(keyword));
  }) || null;
}

/**
 * Finds the most likely walking animation from a model's animation clips.
 * @param {THREE.AnimationClip[]} animations Animation clips from GLTF.
 * @returns {THREE.AnimationClip | null} Selected walking clip.
 */
function findWalkClip(animations) {
  const namedClip = findNamedClip(animations, WALK_CLIP_KEYWORDS);
  if (namedClip) return namedClip;

  const usableClips = Array.isArray(animations) ? animations.filter((clip) => !isRestPoseClip(clip)) : [];
  return usableClips.length === 1 ? usableClips[0] : null;
}

/**
 * Finds the most likely idle/standing animation from a model's animation clips.
 * @param {THREE.AnimationClip[]} animations Animation clips from GLTF.
 * @returns {THREE.AnimationClip | null} Selected idle clip.
 */
function findIdleClip(animations) {
  return findNamedClip(animations, IDLE_CLIP_KEYWORDS);
}

/**
 * Finds common humanoid upper-arm bones for a relaxed fallback pose.
 * @param {THREE.Object3D} root Avatar object root.
 * @returns {Array<{bone: THREE.Bone, relaxedQuaternion: THREE.Quaternion}>} Pose targets.
 */
function createRelaxedArmPose(root) {
  const targets = [];

  root.traverse((child) => {
    if (!child.isBone) return;

    const name = child.name.toLowerCase();
    if (name.includes("forearm") || name.includes("lowerarm") || name.includes("hand")) return;

    const isUpperArm = name.includes("upperarm") || name.includes("arm");
    const isLeft = name.includes("left") || name.includes("_l") || name.includes(".l") || name.includes("左");
    const isRight = name.includes("right") || name.includes("_r") || name.includes(".r") || name.includes("右");
    if (!isUpperArm || isLeft === isRight) return;

    const relaxedQuaternion = child.quaternion.clone();
    const side = isLeft ? 1 : -1;
    const adjustment = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 0, 1),
      ARM_LOWER_ANGLE * side
    );
    relaxedQuaternion.multiply(adjustment);
    targets.push({ bone: child, relaxedQuaternion });
  });

  return targets;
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
    this.idleAction = null;
    this.walkAction = null;
    this.isWalking = false;
    this.rootPosition = root.position.clone();
    this.rootQuaternion = root.quaternion.clone();
    this.rootScale = root.scale.clone();

    const idleClip = findIdleClip(animations);
    let walkClip = findWalkClip(animations);
    if (walkClip === idleClip) {
      walkClip = null;
    }
    const hasAnyClip = idleClip || walkClip;

    if (hasAnyClip) {
      this.mixer = new THREE.AnimationMixer(root);
    }

    if (idleClip) {
      this.idleAction = this.mixer.clipAction(idleClip);
      this.idleAction.setLoop(THREE.LoopRepeat);
      this.idleAction.clampWhenFinished = false;
      this.idleAction.enabled = true;
      this.idleAction.play();
    }

    if (walkClip) {
      this.walkAction = this.mixer.clipAction(walkClip);
      this.walkAction.setLoop(THREE.LoopRepeat);
      this.walkAction.clampWhenFinished = false;
      this.walkAction.enabled = true;
    }

    this.relaxedArmPose = this.idleAction ? [] : createRelaxedArmPose(root);
    this.applyRelaxedPose();
  }

  /**
   * Starts or stops walking playback.
   * @param {boolean} shouldWalk Whether the avatar is currently moving.
   * @returns {void}
   */
  setWalking(shouldWalk) {
    if (this.isWalking === shouldWalk) return;

    this.isWalking = shouldWalk;

    if (shouldWalk) {
      this.idleAction?.fadeOut(0.15);
      this.walkAction?.reset().fadeIn(0.15).play();
    } else {
      this.walkAction?.fadeOut(0.15);
      this.idleAction?.reset().fadeIn(0.15).play();
    }
  }

  /**
   * Applies a conservative A-pose fallback when the avatar has no idle clip.
   * @returns {void}
   */
  applyRelaxedPose() {
    if (this.isWalking || this.idleAction) return;

    for (const { bone, relaxedQuaternion } of this.relaxedArmPose) {
      bone.quaternion.copy(relaxedQuaternion);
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

    this.applyRelaxedPose();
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
    this.idleAction = null;
    this.walkAction = null;
    this.isWalking = false;
    this.relaxedArmPose = [];
  }
}
