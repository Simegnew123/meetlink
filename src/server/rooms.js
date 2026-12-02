/**
 * Room management for MeetLink.
 *
 * Each room is an object tracking:
 *   - members (Set<socketId>)
 *   - password (string | null)
 *   - hostId  (socketId of the host — first joiner, reassigned on leave)
 *   - waitingQueue (Map<socketId, name>)
 *   - settings { waitingRoom: boolean, e2ee: boolean }
 *
 * No media flows through here — all audio/video is direct P2P via WebRTC.
 */

/** @type {Map<string, object>} roomCode -> Room */
const rooms = new Map();

/** @type {Map<string, string>} socketId -> roomCode */
const socketRoom = new Map();

/** @type {Map<string, string>} socketId -> display name */
const socketName = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 9; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(code) ? generateRoomCode() : code;
}

/** Create a new room with optional password and settings. Returns its code. */
function createRoom({ password = null, waitingRoom = false, e2ee = false } = {}) {
  const code = generateRoomCode();
  rooms.set(code, {
    members: new Set(),
    password,
    hostId: null,
    waitingQueue: new Map(),
    settings: { waitingRoom, e2ee },
    createdAt: Date.now(),
  });
  return code;
}

/** Check if a room exists. */
function roomExists(roomCode) {
  return rooms.has(roomCode);
}

/** Validate a password against a room. Returns true if no password or match. */
function checkPassword(roomCode, password) {
  const room = rooms.get(roomCode);
  if (!room) return false;
  if (!room.password) return true;
  return room.password === password;
}

/**
 * Join a socket to a room (full join — after any waiting-room approval).
 * The first joiner becomes the host.
 * Returns { ok, host, peers } or { ok: false, error }.
 */
function joinRoom(socketId, roomCode, name) {
  const room = rooms.get(roomCode);
  if (!room) return { ok: false, error: 'Room not found' };

  room.members.add(socketId);
  socketRoom.set(socketId, roomCode);
  socketName.set(socketId, name || 'Guest');

  // First member is the host.
  if (!room.hostId) {
    room.hostId = socketId;
  }

  const peerIds = [...room.members].filter((id) => id !== socketId);
  const peers = peerIds.map((id) => ({ id, name: socketName.get(id) || 'Guest' }));

  return { ok: true, code: roomCode, isHost: room.hostId === socketId, peers };
}

/** Add a socket to the waiting queue (does NOT join the room). */
function addToWaiting(socketId, roomCode, name) {
  const room = rooms.get(roomCode);
  if (!room) return false;
  room.waitingQueue.set(socketId, name || 'Guest');
  socketName.set(socketId, name || 'Guest');
  return true;
}

/** Remove a socket from the waiting queue. */
function removeFromWaiting(socketId, roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return false;
  return room.waitingQueue.delete(socketId);
}

/** Get the waiting list for a room. */
function getWaitingList(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return [];
  return [...room.waitingQueue.entries()].map(([id, name]) => ({ id, name }));
}

/** Check if a socket is in the waiting queue. */
function isWaiting(socketId, roomCode) {
  const room = rooms.get(roomCode);
  return room ? room.waitingQueue.has(socketId) : false;
}

/** Is this socket the host of its room? */
function isHost(socketId) {
  const roomCode = socketRoom.get(socketId);
  if (!roomCode) return false;
  const room = rooms.get(roomCode);
  return room ? room.hostId === socketId : false;
}

/** Get the host socketId for a room. */
function getHost(roomCode) {
  const room = rooms.get(roomCode);
  return room ? room.hostId : null;
}

/** Toggle waiting room setting (host only). Returns new state. */
function toggleWaitingRoom(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return null;
  room.settings.waitingRoom = !room.settings.waitingRoom;
  return room.settings.waitingRoom;
}

/** Toggle E2EE setting (host only). Returns new state. */
function toggleE2EE(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return null;
  room.settings.e2ee = !room.settings.e2ee;
  return room.settings.e2ee;
}

/** Get room settings. */
function getSettings(roomCode) {
  const room = rooms.get(roomCode);
  return room ? room.settings : null;
}

/** Get the set of socket IDs in a room (excluding a given socket if needed). */
function getPeers(roomCode, excludeSocketId = null) {
  const room = rooms.get(roomCode);
  if (!room) return [];
  return [...room.members].filter((id) => id !== excludeSocketId);
}

/** Get the display name for a socket. */
function getName(socketId) {
  return socketName.get(socketId) || 'Guest';
}

/** Get the room code a socket belongs to. */
function getRoomOf(socketId) {
  return socketRoom.get(socketId) || null;
}

/**
 * Remove a socket from its room and clean up.
 * Reassigns host if the host leaves. Cleans up empty rooms.
 * Returns { roomCode, newHostId } or null.
 */
function leaveRoom(socketId) {
  const roomCode = socketRoom.get(socketId);
  if (!roomCode) {
    // Maybe they were in the waiting queue?
    for (const [code, room] of rooms) {
      if (room.waitingQueue.has(socketId)) {
        room.waitingQueue.delete(socketId);
        socketName.delete(socketId);
        return { roomCode: code, wasWaiting: true };
      }
    }
    return null;
  }

  const room = rooms.get(roomCode);
  let newHostId = null;

  if (room) {
    room.members.delete(socketId);
    room.waitingQueue.delete(socketId);

    // Reassign host if needed.
    if (room.hostId === socketId && room.members.size > 0) {
      room.hostId = [...room.members][0];
      newHostId = room.hostId;
    }

    if (room.members.size === 0 && room.waitingQueue.size === 0) {
      rooms.delete(roomCode);
    }
  }

  socketRoom.delete(socketId);
  socketName.delete(socketId);
  return { roomCode, newHostId };
}

/** Count total active rooms. */
function roomCount() {
  return rooms.size;
}

/**
 * Remove rooms that have been empty (no members, no waiting queue)
 * for longer than STALE_MS. Called periodically by the server.
 */
const STALE_MS = 10 * 60 * 1000; // 10 minutes
function cleanupStaleRooms() {
  const now = Date.now();
  let removed = 0;
  for (const [code, room] of rooms) {
    if (room.members.size === 0 && room.waitingQueue.size === 0) {
      const age = now - (room.createdAt || 0);
      if (age > STALE_MS) {
        rooms.delete(code);
        removed++;
      }
    }
  }
  return removed;
}

export {
  createRoom,
  roomExists,
  checkPassword,
  joinRoom,
  addToWaiting,
  removeFromWaiting,
  getWaitingList,
  isWaiting,
  isHost,
  getHost,
  toggleWaitingRoom,
  toggleE2EE,
  getSettings,
  getPeers,
  getName,
  getRoomOf,
  leaveRoom,
  roomCount,
  cleanupStaleRooms,
};
