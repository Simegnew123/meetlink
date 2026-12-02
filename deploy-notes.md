# MeetLink — Cloud Deploy Notes

Companion to the README. Quick commands + post-deploy testing checklist.

---

## Part 1 — Push to GitHub

**Already done in this project**: git is initialized on branch `master` with a first
commit (`MeetLink v1.0`). No remote is configured yet — you only need to create the repo
on GitHub and push.

1. Create a repo on github.com (name it e.g. `meetlink`, keep it **Public**)
2. Add the new notes file to git and push:

```bash
# from C:\Users\s84398480\Documents\youtu idea
git add deploy-notes.md
git commit -m "Add deploy notes"
git remote add origin https://github.com/<YOUR-USERNAME>/meetlink.git
git push -u origin master
```

> Tip: if GitHub created a `README.md` or `.gitignore` when you made the repo, you'll
> need to pull first: `git pull origin master --rebase` then push again.

---

## Part 2 — Deploy on Render

1. Go to https://render.com → **Sign up** (free, no credit card)
2. From the dashboard: **New → Blueprint**
3. Select your `meetlink` repo
4. Render auto-detects `render.yaml` — click **Apply**
5. Wait ~1–2 min for the build. Your URL will be like:

   ```
   https://meetlink.onrender.com
   ```

> The blueprint is already configured: build `npm install`, start `node server.js`,
> health check on `/status`. Click the URL when the deploy says **Live**.

---

## Part 3 — Post-Deploy Test Checklist

Do these right after the deploy succeeds.

### 1. Health check
- Open `https://meetlink.onrender.com/status` in a browser
- ✅ Expect: `{"ok":true,"rooms":0}`

### 2. Create a room
- Open `https://meetlink.onrender.com` 
- Enter your name → click **Create Room**
- ✅ You land in the room, a 9-char code is generated and shown at the top

### 3. Second browser — join as the friend
- Open the URL in a **second browser** (or incognito / your phone on mobile data)
- Join with the room code and a different name
- ✅ Both browsers show 2 tiles — the friend appears in your grid and vice-versa

### 4. Chat + reactions
- ✅ Type a chat message in both directions
- ✅ Click a reaction emoji — the floating animation shows on the other side

### 5. WebRTC (real world network check)
- ✅ If the friend uses a **phone on mobile data** (not same Wi-Fi), you're testing true
  cross-network WebRTC. Cameras/mics work because the page is served over HTTPS.
- ⚠️ If video freezes but chat works, it's a NAT/ICE issue — the page will fall back
  to showing avatar initials. A later upgrade would add TURN relays (STUN is already
  configured in the code).

### 6. Admin features (optional)
- ✅ Join a **password-protected** room with wrong password → error shown
- ✅ Toggle **Waiting Room** on, join from browser 2 → goes to waiting, host admits
- ✅ Toggle **E2E mode** on — badge appears in both browsers
- ✅ Host clicks **Kick** on the guest → guest sees "You have been removed"

### 7. Sleep/wake note (free tier)
- ✅ Leave it idle 15+ min → first visitor may see a ~30s delay ("waking up").
  This is normal. Rooms created before sleep are lost.

---

## Part 4 — If Something Fails, Top Fixes

| Symptom | Likely cause / fix |
|---------|--------------------|
| `/status` hangs | Deploy still running — wait & refresh |
| Video not connecting | STUN blocked by one side's network; chat still works. No server fix without TURN |
| Can't create room | Check browser console (F12) for CORS/WS errors; refresh page |
| After redeploy, rooms gone | Expected — rooms are in-memory, single instance |

---

## Updating the deployed app (later)

```bash
# after making code changes:
git add .
git commit -m "update"
git push
```

Render auto-redeploys on push to the connected branch. ✅

---
*Project: MeetLink v1.0 — WebRTC mesh video conferencing. *
