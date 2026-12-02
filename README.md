# MeetLink — WebRTC Video Conferencing

A browser-based video conferencing platform built with **WebRTC**, **Express**, and **Socket.IO**.
Peer-to-peer video calls, live chat, screen sharing, and room management — no plugins, no
downloads, just open a link and join.

## Features

| Feature                 | Description                                                        |
| ----------------------- | ------------------------------------------------------------------ |
| 🎥 HD Video & Audio     | Direct P2P WebRTC connections — low latency, high quality          |
| 🖥️ Screen Sharing       | Share your screen, window, or browser tab with one click           |
| 💬 Live Chat             | Send messages to all participants in real time                     |
| 🔒 Private by Design     | Media flows directly between peers — never through the server      |
| 👥 Participant List      | See who's in the meeting, who's muted, who's camera-off            |
| 📋 Mute / Camera         | Toggle your mic and camera anytime; others see your state live     |
| 🔗 Easy Invites          | Share a link or a 9-character meeting code                         |
| 📱 Responsive            | Works on desktop, tablet, and mobile browsers                      |
| 🔄 TURN Relay            | STUN/TURN fallback for connections behind strict firewalls         |
| ⏺️ Meeting Recording     | Local recording — all tiles composited into a downloadable .webm   |
| 🎉 Emoji Reactions       | Float reactions across the screen without unmuting                 |
| 🖼️ Virtual Background    | Blur or replace your background — no green screen needed           |
| 🚪 Waiting Room          | Host approves new participants before they join                    |
| 🔐 Password Protection   | Optional room password — guests must enter it to join              |
| 🔐 End-to-End Encryption | Chat messages encrypted with AES-GCM via Web Crypto API           |
| 👑 Host Controls         | Admit/deny waiting peers, kick participants, toggle settings       |

## Tech Stack

- **Backend:** Node.js + Express (static file serving + signaling relay)
- **Realtime:** Socket.IO (WebRTC signaling — offer/answer/ICE)
- **Frontend:** Vanilla JS + WebRTC API (full-mesh P2P topology)
- **NAT Traversal:** Public STUN servers (Google)

## Quick Start

```bash
# Install dependencies
npm install

# Start the server
npm start

# Open in your browser
# → http://localhost:3000
```

For development with auto-restart:

```bash
npm run dev
```

## How It Works

### Architecture

```
┌─────────────┐     Signaling (Socket.IO)     ┌─────────────┐
│  Browser A  │ ◄───────────────────────────► │  Browser B  │
│  (Host)     │                               │  (Guest)    │
└──────┬──────┘                               └──────┬──────┘
       │                                             │
       │      WebRTC P2P (audio/video/data)          │
       └─────────────────────────────────────────────┘
                           │
                   ┌───────┴───────┐
                   │  Express Server│
                   │  (signaling)   │
                   └───────────────┘
```

The server **only handles signaling** — room management and relaying WebRTC
offer/answer/ICE messages between peers. All audio and video traffic flows
**directly** between browsers over WebRTC, making the server lightweight and
scalable.

### Mesh Topology

MeetLink uses a **full-mesh** topology where every participant connects
directly to every other participant. This is ideal for small-group calls
(2–8 people). For larger meetings, a SFU (Selective Forwarding Unit) would
be needed — a natural future enhancement.

### Connection Flow

1. **Host creates a room** → server generates a unique 9-char code
2. **Guest joins** → server tells host a new peer arrived
3. **Newcomer initiates** → sends WebRTC offer to each existing peer
4. **Existing peers respond** → send WebRTC answer back
5. **ICE candidates exchange** → both sides discover network paths
6. **P2P connection established** → audio/video flows directly

## Project Structure

```
youtu idea/
├── server.js                 # Express + Socket.IO signaling server
├── restart.mjs               # Dev utility: restart server on port 3000
├── make-cert.mjs             # Dev utility: generate self-signed TLS certs
├── package.json
├── render.yaml               # Render blueprint (cloud deploy)
├── Procfile                  # Render classic web service
├── Dockerfile                # Production image (Fly.io / Render Docker)
├── fly.toml                  # Fly.io deploy config
├── .gitignore
├── .dockerignore
├── src/
│   ├── server/
│   │   └── rooms.js          # Room management (create/join/leave/waiting/E2EE)
│   └── public/
│       ├── index.html        # Landing page (create / join + advanced options)
│       ├── room.html         # Meeting room (video grid, controls, chat, overlays)
│       ├── css/
│       │   ├── style.css     # Global + landing page styles
│       │   └── room.css      # Meeting room styles
│       └── js/
│           ├── landing.js    # Landing page logic
│           └── room.js       # WebRTC mesh + E2EE + recording + reactions + BG
```

## Usage

### Create a Meeting

1. Go to `http://localhost:3000`
2. Enter your name
3. Click **New meeting**
4. Share the **meeting code** or **invite link** with others

### Join a Meeting

1. Go to `http://localhost:3000`
2. Enter your name
3. Type the **meeting code** you received
4. Click **Join**

### In-Meeting Controls

- **🎤 Mute** — Toggle your microphone
- **📹 Video** — Toggle your camera
- **🖥️ Share** — Start/stop screen sharing
- **💬 Chat** — Open the chat sidebar
- **🎉 React** — Send floating emoji reactions
- **🖼️ BG** — Virtual background (blur / image)
- **⏺️ Record** — Start/stop local meeting recording (.webm)
- **👥 People** — View participant list + host controls
- **🔴 Leave** — Exit the meeting

## Browser Support

| Browser             | Supported |
| ------------------- | --------- |
| Chrome / Edge 90+   | ✅        |
| Firefox 88+         | ✅        |
| Safari 14+          | ✅        |
| Chrome Android      | ✅        |
| Safari iOS 14+      | ✅        |

> **Note:** Requires HTTPS or localhost for camera/mic access.
> For LAN testing on other devices, you'll need a self-signed TLS certificate.

## Advanced Features

### 🔐 Password-Protected Rooms

When creating a meeting, set an optional password. Guests must enter it
before joining. Wrong passwords are rejected with an inline error message.

### 🚪 Waiting Room

Enable the waiting room to screen incoming participants. New joiners are
placed in a queue — the host sees their name and can **Admit** or **Deny**
each one individually.

### 🔐 End-to-End Encryption (Chat)

When E2EE is enabled, chat messages are encrypted client-side using
**AES-GCM** via the Web Crypto API. The encryption key is derived from the
room code, so only participants in the room can decrypt messages.

### ⏺️ Meeting Recording

Record the meeting locally using `canvas.captureStream()` + `MediaRecorder`.
All participant video tiles are composited onto a canvas and saved as a
`.webm` file when recording stops. No server-side storage needed.

### 🎉 Emoji Reactions

Send floating emoji reactions (👍 ❤️ 😂 🎉 etc.) that animate across the
screen for ~3 seconds. Perfect for non-verbal feedback during presentations.

### 🖼️ Virtual Background

Choose between no background, blur, or a custom image. Uses canvas
processing to replace the camera background — no green screen required.

### 🔄 TURN Server

Configure a TURN server via environment variables for NAT traversal in
restrictive network environments:

```bash
TURN_URL=turn:turn.example.com:3478
TURN_USERNAME=user
TURN_CREDENTIAL=pass
```

The server exposes a `/turn-config` REST endpoint that returns the ICE
server configuration to the client.

### 👑 Host Controls

The first person to join a room becomes the host. Hosts can:

- Admit or deny waiting-room participants
- Kick participants from the meeting
- Toggle the waiting room on/off mid-meeting
- Toggle E2EE on/off mid-meeting
- Host status is automatically reassigned if the host leaves

## Future Enhancements

- [ ] SFU mode for large meetings (mediasoup / LiveKit)
- [ ] E2EE for media streams (Insertable Streams API)
- [ ] Persistent meeting history
- [ ] Custom reaction emoji
- [ ] Push-to-talk mode
- [ ] Breakout rooms

## Deploy to the Cloud (work across any network)

Running on `localhost` only works on your own PC. To let friends on **different networks**
join, deploy the server to a public host — everyone then connects to the public HTTPS URL.

### Option A — Render (recommended, free, no credit card)

1. Create a GitHub repository and push this project:
   ```bash
   git init
   git add .
   git commit -m "MeetLink"
   git remote add origin https://github.com/<you>/meetlink.git
   git push -u origin main
   ```
2. Go to [render.com](https://render.com) → sign up (free) → **New → Blueprint**
3. Select the repo you just pushed — Render auto-detects `render.yaml`
4. Click **Apply**. A minute later your app is live at:
   ```
   https://meetlink.onrender.com
   ```
5. Share that URL with friends — they can join with your room code from anywhere.

> The `render.yaml` blueprint already sets build (`npm install`), start (`node server.js`),
> and health check (`/status`). No extra config needed.

### Option B — Fly.io (requires credit card for sign-up)

```bash
# 1. Install flyctl:  https://fly.io/docs/flyctl/install/
flyctl auth login
# 2. From the project folder:
flyctl launch --no-deploy    # uses fly.toml + Dockerfile
flyctl deploy
# 3. Done — your app is live at:  https://meetlink.fly.dev
```

### After deploying (both options)

- The server binds `0.0.0.0` and reads the `PORT` env var automatically.
- HTTPS is terminated by the host's edge, so browser camera/mic access works.
- No certs needed in production (the `certs/` folder and `make-cert.mjs` are dev-only).

## License

MIT
