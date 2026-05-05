import RAPIER from "@dimforge/rapier3d-compat";

export let rapier;

/**
 * Initializes Rapier and creates the physics world.
 * @returns {Promise<import("@dimforge/rapier3d-compat").World>} Physics world with gravity.
 */
export async function initPhysics() {
  await RAPIER.init();
  rapier = RAPIER;

  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  return world;
}

/**
 * Creates a fixed cuboid rigid body and collider.
 * @param {import("@dimforge/rapier3d-compat").World} world Physics world.
 * @param {number} x Center X position.
 * @param {number} y Center Y position.
 * @param {number} z Center Z position.
 * @param {number} hw Half width.
 * @param {number} hh Half height.
 * @param {number} hd Half depth.
 * @returns {import("@dimforge/rapier3d-compat").RigidBody} Created rigid body.
 */
export function createFixedBody(world, x, y, z, hw, hh, hd) {
  const bodyDesc = rapier.RigidBodyDesc.fixed().setTranslation(x, y, z);
  const body = world.createRigidBody(bodyDesc);
  const colliderDesc = rapier.ColliderDesc.cuboid(hw, hh, hd);
  world.createCollider(colliderDesc, body);
  return body;
}

/**
 * Creates the dynamic capsule body used by the local player.
 * @param {import("@dimforge/rapier3d-compat").World} world Physics world.
 * @param {number} x Initial X position.
 * @param {number} y Initial Y position.
 * @param {number} z Initial Z position.
 * @returns {import("@dimforge/rapier3d-compat").RigidBody} Created player body.
 */
export function createDynamicCapsuleBody(world, x, y, z) {
  const bodyDesc = rapier.RigidBodyDesc.dynamic()
    .setTranslation(x, y, z)
    // プレイヤーが衝突で倒れたり回転したりしないよう、姿勢は固定する。
    .lockRotations()
    .setLinearDamping(4.0);
  const body = world.createRigidBody(bodyDesc);
  const colliderDesc = rapier.ColliderDesc.capsule(0.5, 0.35)
    // 移動速度は自前で制御するため、接地摩擦による引っ掛かりを避ける。
    .setFriction(0.0)
    .setRestitution(0.0);
  world.createCollider(colliderDesc, body);
  return body;
}
