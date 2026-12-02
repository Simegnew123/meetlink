/**
 * MeetLink — WebRTC video conferencing signaling server.
 *
 * Responsibilities:
 *   1. Serve the static frontend (landing page + meeting room).
 *   2. Manage rooms (create / join / leave / waiting room / password / E2EE).
 *   3. Relay WebRTC signaling (offer / answer / ICE candidates) between peers.
 *   4. Broadcast reactions, recording state, host controls.
 *   5. Provide TURN / SFU configuration via REST endpoints.
 *
 * Media (audio/video) is exchanged directly between browsers over WebRTC —
 * this server never touches media traffic (mesh mode), which keeps it
 * lightweight and scalable for small-group calls.
 */

import express from 'express';
import { createServer } from 'http';
import { createServer as createHttpsServer } from 'https';
import { readFileSync, existsSync } from 'fs';
import { Server } from 'socket.io';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import {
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
} from './src/server/rooms.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// ── TURN / SFU configuration from environment ──────────────────
const TURN_URL      = process.env.TURN_URL || '';
const TURN_USERNAME = process.env.TURN_USERNAME || '';
const TURN_CRED     = process.env.TURN_CREDENTIAL || '';
const SFU_MODE      = process.env.SFU_MODE === 'true';
const SFU_URL       = process.env.SFU_URL || '';

const app = express();
const httpServer = createServer(app);
const io = new Server({ maxHttpBufferSize: 1e6 });
io.attach(httpServer);

// ── Optional HTTPS server (for LAN access) ────────────────────
// Camera/mic require a secure context (https:// or localhost).
// Generate certs with: node make-cert.mjs
const TLS_PORT   = process.env.TLS_PORT || 3443;
const certPath   = join(__dirname, 'certs', 'server.crt');
const keyPath    = join(__dirname, 'certs', 'server.key');
const hasTLS     = existsSync(certPath) && existsSync(keyPath);
let httpsServer  = null;
if (hasTLS) {
  httpsServer = createHttpsServer({
    cert: readFileSync(certPath),
    key: readFileSync(keyPath),
  }, app);
  io.attach(httpsServer);
}

// ── Static files ───────────────────────────────────────────────
app.use(express.static(join(__dirname, 'src', 'public')));

app.get('/status', (_req, res) => {
  res.json({ ok: true, rooms: roomCount() });
});

// TURN server configuration (if env vars are set).
app.get('/turn-config', (_req, res) => {
  if (TURN_URL) {
    res.json({
      iceServers: [{
        urls: TURN_URL,
        username: TURN_USERNAME,
        credential: TURN_CRED,
      }],
    });
  } else {
    res.json({ iceServers: [] });
  }
});

// General configuration endpoint.
app.get('/config', (_req, res) => {
  res.json({
    sfuMode: SFU_MODE,
    sfuUrl: SFU_URL,
  });
});

// ── Socket.IO signaling ────────────────────────────────────────
io.on('connection', (socket) => {
  console.log(`[connect] ${socket.id}`);

  // ── Create room ─────────────────────────────────────────────
  socket.on('create-room', ({ name, password, waitingRoom, e2ee }) => {
    const code = createRoom({ password, waitingRoom, e2ee });
    console.log(`[create] ${socket.id} created ${code} (pw:${!!password} wr:${!!waitingRoom} e2ee:${!!e2ee})`);
    socket.emit('room-created', { code, password: password || '', waitingRoom: !!waitingRoom, e2ee: !!e2ee });
  });

  // ── Join room (handles password + waiting room) ─────────────
  socket.on('join-room', ({ code, name, password }, ack) => {
    const roomCode = String(code || '').toUpperCase().trim();

    if (!roomExists(roomCode)) {
      if (ack) ack({ ok: false, error: 'Room not found' });
      return;
    }

    // Password check.
    if (!checkPassword(roomCode, password)) {
      if (ack) ack({ ok: false, error: 'Incorrect password' });
      return;
    }

    // If no one is in the room yet, the first joiner is the host —
    // bypass the waiting room.
    const peers = getPeers(roomCode);
    const settings = getSettings(roomCode);
    const isFirst = peers.length === 0;

    if (settings.waitingRoom && !isFirst) {
      // Put in waiting queue — host must admit.
      addToWaiting(socket.id, roomCode, name);
      console.log(`[waiting] ${socket.id} waiting for ${roomCode}`);
      if (ack) ack({ ok: false, waiting: true });

      // Notify the host.
      const hostId = getHost(roomCode);
      if (hostId) {
        io.to(hostId).emit('waiting-peer', { peerId: socket.id, name: name || 'Guest' });
      }
      return;
    }

    // Full join.
    const result = joinRoom(socket.id, roomCode, name);
    if (!result.ok) {
      if (ack) ack({ ok: false, error: result.error });
      return;
    }
    socket.join(roomCode);
    console.log(`[join] ${socket.id} joined ${roomCode} (${result.peers.length} peers, host:${result.isHost})`);

    if (ack) ack({ ok: true, code: roomCode, isHost: result.isHost, peers: result.peers, settings });

    // Notify existing peers.
    socket.to(roomCode).emit('peer-joined', {
      peerId: socket.id,
      name: getName(socket.id),
    });
  });

  // ── Host admits a waiting peer ──────────────────────────────
  socket.on('admit-peer', ({ peerId }) => {
    if (!isHost(socket.id)) return;
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;

    removeFromWaiting(peerId, roomCode);
    const name = getName(peerId);
    const result = joinRoom(peerId, roomCode, name);
    if (!result.ok) return;

    // Join the waiting socket to the Socket.IO room.
    const peerSocket = io.sockets.sockets.get(peerId);
    if (peerSocket) peerSocket.join(roomCode);

    // Tell the admitted peer they're in.
    io.to(peerId).emit('admitted', {
      ok: true,
      code: roomCode,
      isHost: false,
      peers: result.peers,
      settings: getSettings(roomCode),
    });

    // Notify existing members.
    socket.to(roomCode).emit('peer-joined', { peerId, name });
    console.log(`[admit] ${peerId} admitted to ${roomCode} by ${socket.id}`);
  });

  // ── Host denies a waiting peer ──────────────────────────────
  socket.on('deny-peer', ({ peerId }) => {
    if (!isHost(socket.id)) return;
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;

    removeFromWaiting(peerId, roomCode);
    io.to(peerId).emit('denied', { reason: 'Host denied your request to join.' });
    console.log(`[deny] ${peerId} denied from ${roomCode} by ${socket.id}`);
  });

  // ── Host requests waiting list ──────────────────────────────
  socket.on('get-waiting', () => {
    if (!isHost(socket.id)) return;
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    socket.emit('waiting-list', { list: getWaitingList(roomCode) });
  });

  // ── Host toggles waiting room ───────────────────────────────
  socket.on('toggle-waiting-room', () => {
    if (!isHost(socket.id)) return;
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    const enabled = toggleWaitingRoom(roomCode);
    io.to(roomCode).emit('waiting-room-toggled', { enabled });
    console.log(`[wr-toggle] ${roomCode} -> ${enabled}`);
  });

  // ── Host toggles E2EE ───────────────────────────────────────
  socket.on('toggle-e2ee', () => {
    if (!isHost(socket.id)) return;
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    const enabled = toggleE2EE(roomCode);
    io.to(roomCode).emit('e2ee-toggled', { enabled });
    console.log(`[e2ee-toggle] ${roomCode} -> ${enabled}`);
  });

  // ── Host kicks a participant ────────────────────────────────
  socket.on('kick-peer', ({ peerId }) => {
    if (!isHost(socket.id)) return;
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    io.to(peerId).emit('kicked', { reason: 'You were removed by the host.' });
    console.log(`[kick] ${peerId} kicked from ${roomCode} by ${socket.id}`);
  });

  // ── WebRTC signaling relay ──────────────────────────────────
  socket.on('signal-offer', ({ to, sdp }) => {
    io.to(to).emit('signal-offer', { from: socket.id, fromName: getName(socket.id), sdp });
  });

  socket.on('signal-answer', ({ to, sdp }) => {
    io.to(to).emit('signal-answer', { from: socket.id, sdp });
  });

  socket.on('signal-ice', ({ to, candidate }) => {
    io.to(to).emit('signal-ice', { from: socket.id, candidate });
  });

  // ── Chat (excludes sender — they add locally) ───────────────
  socket.on('chat-message', ({ text }) => {
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    socket.to(roomCode).emit('chat-message', {
      senderId: socket.id,
      senderName: getName(socket.id),
      text,
      ts: Date.now(),
    });
  });

  // ── Emoji reactions (broadcast to whole room) ───────────────
  socket.on('reaction', ({ emoji }) => {
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    socket.to(roomCode).emit('reaction', {
      peerId: socket.id,
      name: getName(socket.id),
      emoji,
      ts: Date.now(),
    });
  });

  // ── Recording state notification ────────────────────────────
  socket.on('recording-state', ({ recording }) => {
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    socket.to(roomCode).emit('peer-recording', {
      peerId: socket.id,
      name: getName(socket.id),
      recording,
    });
  });

  // ── Media state notification ────────────────────────────────
  socket.on('media-state', ({ audio, video }) => {
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    socket.to(roomCode).emit('peer-media-state', { peerId: socket.id, audio, video });
  });

  // ── Screen share notification ───────────────────────────────
  socket.on('screen-share', ({ sharing }) => {
    const roomCode = getRoomOf(socket.id);
    if (!roomCode) return;
    socket.to(roomCode).emit('peer-screen-share', { peerId: socket.id, sharing });
  });

  // ── Leave room ──────────────────────────────────────────────
  socket.on('leave-room', () => {
    const result = leaveRoom(socket.id);
    if (!result) return;
    const { roomCode, newHostId, wasWaiting } = result;
    if (wasWaiting) return; // Was only in the waiting queue.
    socket.leave(roomCode);
    socket.to(roomCode).emit('peer-left', { peerId: socket.id });
    if (newHostId) {
      io.to(roomCode).emit('host-changed', { hostId: newHostId, name: getName(newHostId) });
      io.to(newHostId).emit('you-are-host', {});
    }
    console.log(`[leave] ${socket.id} left ${roomCode}`);
  });

  // ── Disconnect cleanup ──────────────────────────────────────
  socket.on('disconnect', () => {
    const result = leaveRoom(socket.id);
    if (!result) {
      console.log(`[disconnect] ${socket.id} (no room)`);
      return;
    }
    const { roomCode, newHostId, wasWaiting } = result;
    if (wasWaiting) {
      // Remove from waiting — notify host.
      const hostId = getHost(roomCode);
      if (hostId) io.to(hostId).emit('waiting-peer-left', { peerId: socket.id });
      console.log(`[disconnect] ${socket.id} left waiting queue for ${roomCode}`);
      return;
    }
    socket.to(roomCode).emit('peer-left', { peerId: socket.id });
    if (newHostId) {
      io.to(roomCode).emit('host-changed', { hostId: newHostId, name: getName(newHostId) });
      io.to(newHostId).emit('you-are-host', {});
    }
    console.log(`[disconnect] ${socket.id} left ${roomCode}`);
  });
});

httpServer.listen(PORT, HOST, () => {
  console.log(`\n  MeetLink is running!\n`);
  console.log(`  ➜  Local:   http://localhost:${PORT}`);
  console.log(`  ➜  Network: http://<your-LAN-IP>:${PORT}`);
  if (TURN_URL) console.log(`  ➜  TURN:    ${TURN_URL}`);
  if (SFU_MODE) console.log(`  ➜  SFU:     ${SFU_URL || '(no URL)'}`);
  console.log();
});

if (httpsServer) {
  httpsServer.listen(TLS_PORT, HOST, () => {
    console.log(`  ➜  HTTPS:   https://<your-LAN-IP>:${TLS_PORT}  (for camera/mic on other devices)`);
    console.log();
  });
}

// Periodic cleanup of stale empty rooms (every 5 minutes).
setInterval(() => {
  const removed = cleanupStaleRooms();
  if (removed > 0) console.log(`[cleanup] Removed ${removed} stale room(s)`);
}, 5 * 60 * 1000);
