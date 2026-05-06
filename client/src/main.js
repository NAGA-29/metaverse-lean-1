import { initScene, renderer, camera, scene } from "./world/scene.js";
import { initPhysics } from "./world/physics.js";
import { createFloor } from "./world/floor.js";
import { LocalPlayer } from "./player/localPlayer.js";
import { RemotePlayerManager } from "./player/remotePlayer.js";
import { initSocket, sendAvatar } from "./network/socket.js";
import { initJoystick, getJoystickInput } from "./ui/joystick.js";
import { initAvatarUploadPanel } from "./ui/avatarUploadPanel.js";
import {
  createAvatarPayloadFromFiles,
  loadAvatarModelFromFiles,
} from "./player/avatarModelLoader.js";

const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

let localPlayer = null;
let remotePlayerManager = null;
let physicsWorld = null;
let started = false;
let starting = false;
let lastTime = 0;
let accumulator = 0;
let avatarPayload = null;
let avatarFlipForward = false;
const fixedDelta = 1 / 60;
const MAX_FRAME_DELTA_SECONDS = 0.25;

/**
 * Initializes the scene, physics, local player, UI, and networking once.
 * @returns {Promise<void>}
 */
async function start() {
  // Enterボタンの連打や非同期初期化中の二重起動を防ぐ。
  if (started || starting) return;
  starting = true;
  const overlay = document.getElementById("overlay");

  try {
    initScene(document.getElementById("canvas-container"));

    physicsWorld = await initPhysics();

    createFloor(scene, physicsWorld);

    localPlayer = new LocalPlayer(scene, physicsWorld, camera, isMobile);
    remotePlayerManager = new RemotePlayerManager(scene);
    initAvatarUploadPanel({
      onFilesSelected: async (files, settings) => {
        avatarFlipForward = Boolean(settings.flipForward);
        // 先にローカル表示用モデルを作り、同じファイル群を同期用payloadに変換する。
        const avatar = await loadAvatarModelFromFiles(files);
        avatarPayload = await createAvatarPayloadFromFiles(files, { flipForward: avatarFlipForward });
        localPlayer.setAvatarObject(avatar.object, avatar.animations, { flipForward: avatarFlipForward });
        sendAvatar(avatarPayload);
      },
      onFlipForwardChanged: (isFlipped) => {
        avatarFlipForward = isFlipped;
        localPlayer.setAvatarForwardFlipped(isFlipped);

        if (avatarPayload) {
          avatarPayload = {
            ...avatarPayload,
            settings: {
              ...avatarPayload.settings,
              flipForward: isFlipped,
            },
          };
          sendAvatar(avatarPayload);
        }
      },
    });

    initSocket({
      onPlayers: (data) => remotePlayerManager.update(data, localPlayer.userId),
      onInit: (userId) => { localPlayer.userId = userId; },
      getPosition: () => localPlayer.getPosition(),
      getRotationY: () => localPlayer.getRotationY(),
      getAvatarPayload: () => avatarPayload,
    });

    if (isMobile) {
      initJoystick();
      document.getElementById("joystick-zone").style.display = "block";
      document.getElementById("jump-btn").style.display = "flex";
      document.getElementById("camera-area").style.display = "block";
      document.getElementById("hud").style.display = "none";
    }

    overlay.style.display = "none";
    lastTime = 0;
    accumulator = 0;
    animate();
    started = true;
  } catch (error) {
    overlay.style.display = "flex";
    console.error("Failed to start metaverse:", error);
  } finally {
    starting = false;
  }
}

/**
 * Runs the render loop and advances physics with a fixed timestep.
 * @param {number} [now=performance.now()] Current animation timestamp in milliseconds.
 * @returns {void}
 */
function animate(now = performance.now()) {
  requestAnimationFrame(animate);

  if (!lastTime) {
    lastTime = now;
  }

  const frameDelta = Math.min((now - lastTime) / 1000, MAX_FRAME_DELTA_SECONDS);
  lastTime = now;
  accumulator += frameDelta;

  // 物理演算は固定ステップで進め、描画FPSの揺れで挙動が変わらないようにする。
  physicsWorld.timestep = fixedDelta;
  while (accumulator >= fixedDelta) {
    physicsWorld.step();
    accumulator -= fixedDelta;
  }

  const input = isMobile ? getJoystickInput() : localPlayer.getKeyboardInput();

  localPlayer.update(input, frameDelta);

  remotePlayerManager.updateAll(frameDelta);

  renderer.render(scene, camera);
}

document.getElementById("enter-btn").addEventListener("click", () => {
  if (isMobile) {
    requestDeviceOrientationPermission().then(start);
  } else {
    start();
  }
});

/**
 * Requests iOS device orientation permission when the browser requires it.
 * @returns {Promise<void>}
 */
async function requestDeviceOrientationPermission() {
  if (typeof DeviceOrientationEvent !== "undefined" &&
      typeof DeviceOrientationEvent.requestPermission === "function") {
    try {
      await DeviceOrientationEvent.requestPermission();
    } catch {
      // permission denied or not supported
    }
  }
}
