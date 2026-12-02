/**
 * MeetLink — Landing page logic.
 * Handles name entry, room creation (with advanced options), and room joining.
 */

const nameInput        = document.getElementById('nameInput');
const codeInput        = document.getElementById('codeInput');
const createBtn        = document.getElementById('createBtn');
const joinBtn          = document.getElementById('joinBtn');
const errorMsg         = document.getElementById('errorMsg');
const advancedToggle   = document.getElementById('advancedToggle');
const advancedPanel    = document.getElementById('advancedPanel');
const passwordInput    = document.getElementById('passwordInput');
const waitingRoomToggle = document.getElementById('waitingRoomToggle');
const e2eeToggle       = document.getElementById('e2eeToggle');

// ── Helpers ───────────────────────────────────
function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.hidden = false;
}
function clearError() {
  errorMsg.hidden = true;
}

function getName() {
  return (nameInput.value || '').trim() || 'Guest';
}

/** Navigate to the meeting room with the room code + extra params in the URL. */
function goToRoom(code, name, extra = {}) {
  const params = new URLSearchParams({ code, name, ...extra });
  window.location.href = `/room.html?${params.toString()}`;
}

// ── Advanced panel toggle ─────────────────────
advancedToggle.addEventListener('click', () => {
  advancedPanel.hidden = !advancedPanel.hidden;
  advancedToggle.classList.toggle('open', !advancedPanel.hidden);
});

// ── Create meeting ────────────────────────────
createBtn.addEventListener('click', () => {
  clearError();
  const name = getName();
  const password = (passwordInput.value || '').trim();
  const waitingRoom = waitingRoomToggle.checked;
  const e2ee = e2eeToggle.checked;

  const socket = io();

  socket.on('connect', () => {
    socket.emit('create-room', { name, password, waitingRoom, e2ee });
  });

  socket.on('room-created', ({ code }) => {
    socket.disconnect();
    const extra = {};
    if (password) extra.pw = password; // pass to room.html for auto-fill
    if (e2ee) extra.e2ee = '1';
    goToRoom(code, name, extra);
  });

  socket.on('connect_error', () => {
    showError('Cannot reach the server. Is it running?');
  });
});

// ── Join meeting ──────────────────────────────
// We just navigate to room.html — the actual join (with password prompt,
// waiting room, etc.) is handled there. This avoids a double-socket join.
joinBtn.addEventListener('click', () => {
  clearError();
  const code = (codeInput.value || '').trim().toUpperCase();
  if (!code) {
    showError('Please enter a meeting code.');
    codeInput.focus();
    return;
  }
  const name = getName();
  goToRoom(code, name);
});

// Allow Enter key in fields.
codeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinBtn.click();
});
nameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createBtn.click();
});

// Auto-focus the name field on load.
nameInput.focus();
