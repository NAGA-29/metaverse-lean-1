import { WebSocketServer } from "ws";
import { v4 as uuidv4 } from "uuid";
import {
  addPlayer,
  removePlayer,
  updatePlayer,
  updatePlayerAvatar,
  getPlayersData,
  getAvatarUpdates,
  broadcastToAll,
} from "./rooms.js";

const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || "0.0.0.0";
const ROOM_ID = "main";
const POSITION_LIMIT = 1e6;
const MB = 1024 * 1024;
const MAX_AVATAR_PAYLOAD_BYTES = Number(process.env.MAX_AVATAR_PAYLOAD_MB || 32) * MB;
const MAX_AVATAR_FILES = Number(process.env.MAX_AVATAR_FILES || 32);
const MAX_AVATAR_FILE_BYTES = Number(process.env.MAX_AVATAR_FILE_MB || 24) * MB;
const WEBSOCKET_MAX_PAYLOAD_BYTES = Number(process.env.WEBSOCKET_MAX_PAYLOAD_MB || 33) * MB;
const MAX_CHAT_TEXT_LENGTH = Number(process.env.MAX_CHAT_TEXT_LENGTH || 200);

/**
 * Validates and normalizes an incoming movement message.
 * @param {unknown} msg Parsed WebSocket message.
 * @returns {{position: {x: number, y: number, z: number}, rotationY: number, timestamp: number} | null} Sanitized movement state.
 */
function sanitizeMoveMessage(msg) {
  // クライアントからの座標は信用せず、数値範囲を絞ってから部屋状態へ反映する。
  const position = msg?.position;
  if (
    !position ||
    typeof position !== "object" ||
    !Number.isFinite(position.x) ||
    !Number.isFinite(position.y) ||
    !Number.isFinite(position.z) ||
    Math.abs(position.x) > POSITION_LIMIT ||
    Math.abs(position.y) > POSITION_LIMIT ||
    Math.abs(position.z) > POSITION_LIMIT
  ) {
    return null;
  }

  if (!Number.isFinite(msg.rotationY) || !Number.isFinite(msg.timestamp)) {
    return null;
  }

  return {
    position: { x: position.x, y: position.y, z: position.z },
    rotationY: msg.rotationY,
    timestamp: msg.timestamp,
  };
}

/**
 * Validates and normalizes an incoming avatar message.
 * @param {unknown} msg Parsed WebSocket message.
 * @returns {{avatar: object, avatarVersion: number} | null} Sanitized avatar update.
 */
function sanitizeAvatarMessage(msg) {
  // アバターpayloadはサイズが大きいため、総量・ファイル数・各ファイルの上限を先に検査する。
  const avatar = msg?.avatar;
  if (!avatar || avatar.version !== 1 || !Array.isArray(avatar.files)) {
    return null;
  }

  const payloadBytes = Buffer.byteLength(JSON.stringify(avatar), "utf8");
  if (payloadBytes > MAX_AVATAR_PAYLOAD_BYTES || avatar.files.length > MAX_AVATAR_FILES) {
    return null;
  }

  const files = [];
  for (const file of avatar.files) {
    if (
      !file ||
      typeof file.name !== "string" ||
      typeof file.relativePath !== "string" ||
      typeof file.dataUrl !== "string" ||
      !Number.isFinite(file.size) ||
      file.size < 0 ||
      file.size > MAX_AVATAR_FILE_BYTES ||
      file.name.length > 255 ||
      file.relativePath.length > 512 ||
      !file.dataUrl.startsWith("data:")
    ) {
      return null;
    }

    files.push({
      name: file.name,
      relativePath: file.relativePath,
      type: typeof file.type === "string" ? file.type.slice(0, 100) : "",
      size: file.size,
      dataUrl: file.dataUrl,
    });
  }

  const hasRootModel = files.some((file) => {
    const extension = file.name.split(".").pop()?.toLowerCase();
    return extension === "glb" || extension === "gltf";
  });

  if (!hasRootModel) {
    return null;
  }

  return {
    avatar: {
      version: 1,
      // rootが欠けていても、最初のモデルファイルを起点として扱えるようにする。
      root: typeof avatar.root === "string" ? avatar.root.slice(0, 512) : files[0].relativePath,
      files,
    },
    avatarVersion: Number.isFinite(msg.timestamp) ? msg.timestamp : Date.now(),
  };
}

/**
 * Validates and normalizes an incoming chat message.
 * @param {unknown} msg Parsed WebSocket message.
 * @returns {{text: string} | null} Sanitized chat text or null when rejected.
 */
function sanitizeChatMessage(msg) {
  // 制御文字や長すぎるテキスト、空白だけのメッセージは弾く。
  if (typeof msg?.text !== "string") return null;
  const stripped = msg.text.replace(/[\u0000-\u001F\u007F]/g, "");
  const trimmed = stripped.trim();
  if (!trimmed) return null;
  return { text: trimmed.slice(0, MAX_CHAT_TEXT_LENGTH) };
}

const wss = new WebSocketServer({
  port: PORT,
  host: HOST,
  maxPayload: WEBSOCKET_MAX_PAYLOAD_BYTES,
});

console.log(`WebSocket server listening on ${HOST}:${PORT}`);
console.log("Connect other devices using ws://<this-machine-lan-ip>:" + PORT);

wss.on("connection", (ws) => {
  const userId = uuidv4();
  addPlayer(ROOM_ID, userId, ws);

  ws.send(JSON.stringify({ type: "init", userId }));

  broadcastToAll(ROOM_ID, {
    type: "players",
    data: getPlayersData(ROOM_ID),
  });

  for (const update of getAvatarUpdates(ROOM_ID)) {
    ws.send(JSON.stringify({
      type: "avatar",
      ...update,
    }));
  }

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === "move") {
      const sanitized = sanitizeMoveMessage(msg);
      if (!sanitized) {
        console.warn(`Invalid move payload from ${userId}`);
        return;
      }

      updatePlayer(ROOM_ID, userId, {
        position: sanitized.position,
        rotationY: sanitized.rotationY,
        timestamp: sanitized.timestamp,
      });

      broadcastToAll(ROOM_ID, {
        type: "players",
        data: getPlayersData(ROOM_ID),
      });
    } else if (msg.type === "avatar") {
      // アバター変更もplayers一覧に含めて配信し、既存の同期経路に乗せる。
      const sanitized = sanitizeAvatarMessage(msg);
      if (!sanitized) {
        console.warn(`Invalid avatar payload from ${userId}`);
        return;
      }

      updatePlayerAvatar(ROOM_ID, userId, sanitized.avatar, sanitized.avatarVersion);

      broadcastToAll(ROOM_ID, {
        type: "players",
        data: getPlayersData(ROOM_ID),
      });
      broadcastToAll(ROOM_ID, {
        type: "avatar",
        userId,
        avatar: sanitized.avatar,
        avatarVersion: sanitized.avatarVersion,
      });
    } else if (msg.type === "chat") {
      const sanitized = sanitizeChatMessage(msg);
      if (!sanitized) {
        console.warn(`Invalid chat payload from ${userId}`);
        return;
      }

      // 送信者にもエコーして、ゲーム内チャットと同じ「自分の発言が見える」UXにする。
      broadcastToAll(ROOM_ID, {
        type: "chat",
        userId,
        text: sanitized.text,
        timestamp: Date.now(),
      });
    }
  });

  ws.on("close", () => {
    removePlayer(ROOM_ID, userId);
    broadcastToAll(ROOM_ID, {
      type: "players",
      data: getPlayersData(ROOM_ID),
    });
    console.log(`Player disconnected: ${userId}`);
  });

  ws.on("error", (err) => {
    console.error(`WebSocket error for ${userId}:`, err.message);
  });

  console.log(`Player connected: ${userId}`);
});
