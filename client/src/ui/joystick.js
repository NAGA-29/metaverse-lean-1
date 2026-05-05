import nipplejs from "nipplejs";

let joystickForward = 0;
let joystickStrafe = 0;

/**
 * Initializes the mobile joystick and stores normalized movement input.
 * @returns {void}
 */
export function initJoystick() {
  const zone = document.getElementById("joystick-zone");

  const manager = nipplejs.create({
    zone,
    mode: "static",
    position: { left: "75px", bottom: "75px" },
    color: "rgba(79, 70, 229, 0.7)",
    size: 120,
  });

  manager.on("move", (_, data) => {
    if (!data.vector) return;
    const maxDist = 50;
    // スティック中心からの距離を0〜1へ正規化し、倒し具合で速度を調整する。
    const dist = Math.min(data.distance, maxDist) / maxDist;
    joystickForward = -data.vector.y * dist;
    joystickStrafe = data.vector.x * dist;
  });

  manager.on("end", () => {
    joystickForward = 0;
    joystickStrafe = 0;
  });
}

/**
 * Gets the latest joystick movement values.
 * @returns {{forward: number, strafe: number}} Normalized joystick input.
 */
export function getJoystickInput() {
  return { forward: joystickForward, strafe: joystickStrafe };
}
