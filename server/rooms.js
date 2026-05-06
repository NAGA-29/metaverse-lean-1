const rooms = new Map();

const DEFAULT_ROOM = "main";
const POSITION_LIMIT = 1e6;

/**
 * Checks whether a position object is finite and within the room bounds.
 * @param {unknown} position Position candidate.
 * @returns {boolean} True when the position can be stored.
 */
function isFinitePosition(position) {
  // rooms層でも検証して、server.js以外から呼ばれても不正な座標を保存しない。
  return (
    position &&
    typeof position === "object" &&
    Number.isFinite(position.x) &&
    Number.isFinite(position.y) &&
    Number.isFinite(position.z) &&
    Math.abs(position.x) <= POSITION_LIMIT &&
    Math.abs(position.y) <= POSITION_LIMIT &&
    Math.abs(position.z) <= POSITION_LIMIT
  );
}

/**
 * Gets or creates a room state map.
 * @param {string} [roomId=DEFAULT_ROOM] Room id.
 * @returns {Map<string, object>} Room player map.
 */
function getRoom(roomId = DEFAULT_ROOM) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, new Map());
  }
  return rooms.get(roomId);
}

/**
 * Adds a player to a room with default state.
 * @param {string} roomId Room id.
 * @param {string} userId Player id.
 * @param {import("ws").WebSocket} ws Player WebSocket connection.
 * @returns {void}
 */
export function addPlayer(roomId, userId, ws) {
  const room = getRoom(roomId);
  room.set(userId, {
    ws,
    position: { x: 0, y: 1, z: 0 },
    rotationY: 0,
    timestamp: Date.now(),
    avatar: null,
    avatarVersion: null,
  });
}

/**
 * Removes a player from a room.
 * @param {string} roomId Room id.
 * @param {string} userId Player id.
 * @returns {void}
 */
export function removePlayer(roomId, userId) {
  const room = getRoom(roomId);
  room.delete(userId);
}

/**
 * Updates a player's movement state after validation.
 * @param {string} roomId Room id.
 * @param {string} userId Player id.
 * @param {{position: {x: number, y: number, z: number}, rotationY: number, timestamp: number}} data Movement state.
 * @returns {void}
 */
export function updatePlayer(roomId, userId, data) {
  const room = getRoom(roomId);
  if (room.has(userId)) {
    const player = room.get(userId);
    const hasValidPosition = isFinitePosition(data.position);
    const hasValidRotation = Number.isFinite(data.rotationY);
    const hasValidTimestamp = Number.isFinite(data.timestamp);

    if (!hasValidPosition || !hasValidRotation || !hasValidTimestamp) {
      console.warn(`Ignored invalid player update for ${userId}`);
      return;
    }

    player.position = data.position;
    player.rotationY = data.rotationY;
    player.timestamp = data.timestamp;
  }
}

/**
 * Updates a player's avatar state.
 * @param {string} roomId Room id.
 * @param {string} userId Player id.
 * @param {object} avatar Sanitized avatar payload.
 * @param {number} avatarVersion Avatar version timestamp.
 * @returns {void}
 */
export function updatePlayerAvatar(roomId, userId, avatar, avatarVersion) {
  const room = getRoom(roomId);
  if (!room.has(userId)) return;

  const player = room.get(userId);
  player.avatar = avatar;
  player.avatarVersion = avatarVersion;
}

/**
 * Returns the serializable player state for a room.
 * @param {string} roomId Room id.
 * @returns {Record<string, object>} Player data keyed by user id.
 */
export function getPlayersData(roomId) {
  const room = getRoom(roomId);
  const data = {};
  for (const [id, player] of room.entries()) {
    // WebSocketオブジェクトは送らず、クライアントに必要な状態だけを公開する。
    data[id] = {
      position: player.position,
      rotationY: player.rotationY,
      timestamp: player.timestamp,
      avatarVersion: player.avatarVersion,
    };
  }
  return data;
}

/**
 * Returns stored avatar payloads for players that have selected custom avatars.
 * @param {string} roomId Room id.
 * @returns {Array<{userId: string, avatar: object, avatarVersion: number}>} Avatar updates.
 */
export function getAvatarUpdates(roomId) {
  const room = getRoom(roomId);
  const updates = [];

  for (const [id, player] of room.entries()) {
    if (player.avatar && player.avatarVersion != null) {
      updates.push({
        userId: id,
        avatar: player.avatar,
        avatarVersion: player.avatarVersion,
      });
    }
  }

  return updates;
}

/**
 * Broadcasts a message to all connected players in a room except an optional user.
 * @param {string} roomId Room id.
 * @param {object} message Serializable message.
 * @param {string | null} [excludeUserId=null] User id to skip.
 * @returns {void}
 */
export function broadcastToRoom(roomId, message, excludeUserId = null) {
  const room = getRoom(roomId);
  const payload = JSON.stringify(message);
  for (const [id, player] of room.entries()) {
    if (id !== excludeUserId && player.ws.readyState === 1) {
      player.ws.send(payload);
    }
  }
}

/**
 * Broadcasts a message to all connected players in a room.
 * @param {string} roomId Room id.
 * @param {object} message Serializable message.
 * @returns {void}
 */
export function broadcastToAll(roomId, message) {
  const room = getRoom(roomId);
  const payload = JSON.stringify(message);
  for (const [, player] of room.entries()) {
    if (player.ws.readyState === 1) {
      player.ws.send(payload);
    }
  }
}
