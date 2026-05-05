const DEFAULT_WS_PORT = "3001";
const SEND_INTERVAL_MS = 50;
const RECONNECT_DELAY_MS = 3000;

let ws = null;
let callbacks = null;
let sendTimer = null;
let lastPos = null;
let lastRotY = null;
let currentAvatarPayload = null;

/**
 * Initializes the WebSocket client and starts connecting to the server.
 * @param {object} options Socket callbacks.
 * @param {(data: object) => void} options.onPlayers Called when player snapshots arrive.
 * @param {(userId: string) => void} options.onInit Called with the assigned user id.
 * @param {() => {x: number, y: number, z: number}} options.getPosition Gets the current local position.
 * @param {() => number} options.getRotationY Gets the current local yaw.
 * @param {() => object | null} [options.getAvatarPayload] Gets the latest avatar payload.
 * @returns {void}
 */
export function initSocket({ onPlayers, onInit, getPosition, getRotationY, getAvatarPayload }) {
  callbacks = { onPlayers, onInit, getPosition, getRotationY, getAvatarPayload };
  connect();
}

/**
 * Sends and stores the latest avatar payload for reconnects.
 * @param {object | null} payload Serialized avatar payload.
 * @returns {void}
 */
export function sendAvatar(payload) {
  currentAvatarPayload = payload;
  if (!ws || ws.readyState !== WebSocket.OPEN) return;

  // 再接続後にも同じアバターを再送できるよう、送信前に最新payloadを保持する。
  ws.send(JSON.stringify({
    type: "avatar",
    avatar: payload,
    timestamp: Date.now(),
  }));
}

/**
 * Resolves the WebSocket endpoint from environment or current page location.
 * @returns {string} WebSocket URL.
 */
function resolveWsUrl() {
  if (import.meta.env.VITE_WS_URL) {
    return import.meta.env.VITE_WS_URL;
  }

  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const hostname = window.location.hostname || "localhost";
  return `${protocol}//${hostname}:${DEFAULT_WS_PORT}`;
}

/**
 * Opens the WebSocket connection and wires lifecycle handlers.
 * @returns {void}
 */
function connect() {
  ws = new WebSocket(resolveWsUrl());

  ws.addEventListener("open", () => {
    console.log("WebSocket connected");
    currentAvatarPayload = callbacks.getAvatarPayload?.() || currentAvatarPayload;
    const pos = callbacks.getPosition();
    const rotY = callbacks.getRotationY();
    if (pos && Number.isFinite(rotY)) {
      // 接続直後に現在位置を送って、他クライアントの初期表示遅れを減らす。
      lastPos = { ...pos };
      lastRotY = rotY;
      sendMove(pos, rotY);
    }
    if (currentAvatarPayload) {
      sendAvatar(currentAvatarPayload);
    }
    startSending();
  });

  ws.addEventListener("message", (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }

    if (msg.type === "init") {
      callbacks.onInit(msg.userId);
    } else if (msg.type === "players") {
      callbacks.onPlayers(msg.data);
    }
  });

  ws.addEventListener("close", () => {
    console.warn("WebSocket disconnected, reconnecting in 3s...");
    stopSending();
    setTimeout(connect, RECONNECT_DELAY_MS);
  });

  ws.addEventListener("error", (e) => {
    console.error("WebSocket error:", e);
  });
}

/**
 * Starts periodic movement synchronization.
 * @returns {void}
 */
function startSending() {
  stopSending();
  sendTimer = setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    const pos = callbacks.getPosition();
    const rotY = callbacks.getRotationY();

    // 位置や向きがほぼ変わっていないフレームは送信せず、通信量を抑える。
    if (
      lastPos &&
      Math.abs(pos.x - lastPos.x) < 0.001 &&
      Math.abs(pos.y - lastPos.y) < 0.001 &&
      Math.abs(pos.z - lastPos.z) < 0.001 &&
      Math.abs(rotY - lastRotY) < 0.001
    ) {
      return;
    }

    lastPos = { ...pos };
    lastRotY = rotY;

    sendMove(pos, rotY);
  }, SEND_INTERVAL_MS);
}

/**
 * Sends a validated movement message.
 * @param {{x: number, y: number, z: number}} pos Current position.
 * @param {number} rotY Current yaw in radians.
 * @returns {void}
 */
function sendMove(pos, rotY) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  if (
    !pos ||
    !Number.isFinite(pos.x) ||
    !Number.isFinite(pos.y) ||
    !Number.isFinite(pos.z) ||
    !Number.isFinite(rotY)
  ) {
    return;
  }
  ws.send(JSON.stringify({
    type: "move",
    position: pos,
    rotationY: rotY,
    timestamp: Date.now(),
  }));
}

/**
 * Stops the periodic movement sync timer.
 * @returns {void}
 */
function stopSending() {
  if (sendTimer != null) {
    clearInterval(sendTimer);
    sendTimer = null;
  }
}
