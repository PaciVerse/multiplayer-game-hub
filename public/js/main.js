// public/js/main.js
const socket = io({
  transports: ['websocket', 'polling'],
  reconnection: true,
  reconnectionAttempts: 5,
  reconnectionDelay: 500
});

// ----- Defensive helpers -----
function onClick(id, handler) {
  const el = document.getElementById(id);
  if (!el) {
    console.warn(`[main.js] Expected element #${id} was not found in the page — skipping its click handler.`);
    return null;
  }
  el.addEventListener('click', handler);
  return el;
}

function getEl(id) {
  const el = document.getElementById(id);
  if (!el) {
    console.warn(`[main.js] Expected element #${id} was not found in the page.`);
  }
  return el;
}

// ----- Persistent player identity (survives refresh) -----
function getOrCreatePlayerId() {
  let id = localStorage.getItem('playerId');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : 'player-' + Date.now() + '-' + Math.random().toString(16).slice(2));
    localStorage.setItem('playerId', id);
  }
  return id;
}

const myPlayerId = getOrCreatePlayerId();

// ----- Element references -----
const nameEntry = getEl('nameEntry');
const nameInput = getEl('nameInput');
const joinLobbyBtn = getEl('joinLobbyBtn');
const lobbyPanel = getEl('lobbyPanel');
const roomList = getEl('roomList');
const createBtns = document.querySelectorAll('.create-btn');
const homePanel = getEl('homePanel');
const playBtn = getEl('playBtn');
const homeLinks = document.querySelectorAll('.back-to-home-link');
const changeNameLink = getEl('changeNameLink');
const roomChatPanel = getEl('roomChatPanel');

// homePanel lives outside .container and is toggled separately via its own
// 'home-hidden' class; the rest of the views live inside .container and use 'hidden'.
const allViews = ['nameEntry', 'lobbyPanel', 'chessPanel', 'checkersPanel', 'triviaPanel'];
const gameViews = ['chessPanel', 'checkersPanel', 'triviaPanel'];

window.currentRoom = null;
window.mySocketId = null;
window.myPlayerId = myPlayerId;
let pendingLobbyJoinName = null;
let hasJoinedLobbyOnServer = false;

function showHome() {
  if (homePanel) homePanel.classList.remove('home-hidden');
  allViews.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  });
  if (roomChatPanel) roomChatPanel.classList.add('hidden');
}

function showView(viewId) {
  if (homePanel) homePanel.classList.add('home-hidden');
  allViews.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', id !== viewId);
  });
  // The shared chat panel only appears alongside an actual game room.
  if (roomChatPanel) {
    roomChatPanel.classList.toggle('hidden', !gameViews.includes(viewId));
  }
}

// "Home" links are only meant to be usable when you're not mid-game — if
// you're actually in a room, leave it first via the room's Leave button.
homeLinks.forEach((link) => {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    if (window.currentRoom) return;
    showHome();
  });
});

// "Change Name" takes you back to the name-entry screen, pre-filled with
// your current name, without touching your room state.
if (changeNameLink) {
  changeNameLink.addEventListener('click', (e) => {
    e.preventDefault();
    const currentName = localStorage.getItem('playerName') || '';
    if (nameInput) nameInput.value = currentName;
    showView('nameEntry');
    if (nameInput) {
      nameInput.focus();
      nameInput.select();
    }
  });
}

// ----- Simple floating particle background for the home screen -----
function spawnParticles() {
  const container = document.getElementById('homeParticles');
  if (!container) return;
  const count = 30;
  for (let i = 0; i < count; i++) {
    const dot = document.createElement('span');
    dot.className = 'home-particle';
    dot.style.left = Math.random() * 100 + '%';
    dot.style.animationDelay = (Math.random() * 12).toFixed(2) + 's';
    dot.style.animationDuration = (10 + Math.random() * 10).toFixed(2) + 's';
    dot.style.opacity = (0.2 + Math.random() * 0.5).toFixed(2);
    const size = 2 + Math.random() * 3;
    dot.style.width = size + 'px';
    dot.style.height = size + 'px';
    container.appendChild(dot);
  }
}
spawnParticles();

// ----- Global PS5-like background particles (visible on all pages) -----
function spawnGlobalParticles() {
  const container = document.getElementById('bgParticles');
  if (!container) return;
  const count = 40;
  for (let i = 0; i < count; i++) {
    const dot = document.createElement('span');
    dot.className = 'bg-particle';
    dot.style.left = Math.random() * 100 + '%';
    dot.style.animationDelay = (Math.random() * 12).toFixed(2) + 's';
    dot.style.animationDuration = (10 + Math.random() * 10).toFixed(2) + 's';
    dot.style.opacity = (0.15 + Math.random() * 0.4).toFixed(2);
    const size = 1.5 + Math.random() * 2.5;
    dot.style.width = size + 'px';
    dot.style.height = size + 'px';
    container.appendChild(dot);
  }
}
spawnGlobalParticles();

// ----- Name entry / lobby join -----
function setJoinButtonState(isConnecting) {
  if (!joinLobbyBtn) return;
  joinLobbyBtn.disabled = isConnecting;
  joinLobbyBtn.textContent = isConnecting ? 'Connecting...' : 'Join Lobby';
}

function joinLobby(name, silent) {
  const safeName = (name || 'Guest').toString().trim();
  if (!safeName) return;

  if (!socket.connected) {
    pendingLobbyJoinName = { name: safeName, silent: !!silent };
    if (!silent) setJoinButtonState(true);
    return;
  }

  if (!silent) setJoinButtonState(false);
  socket.emit('lobby:join', { name: safeName, playerId: myPlayerId });
}

if (joinLobbyBtn) {
  joinLobbyBtn.addEventListener('click', () => {
    const name = (nameInput ? nameInput.value.trim() : '') || 'Guest';
    localStorage.setItem('playerName', name);
    joinLobby(name, false);
    showView('lobbyPanel');
  });
}

if (nameInput) {
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && joinLobbyBtn) joinLobbyBtn.click();
  });
}

if (playBtn) {
  playBtn.addEventListener('click', () => {
    const saved = localStorage.getItem('playerName');
    if (saved) {
      if (nameInput) nameInput.value = saved;
      joinLobby(saved, false);
      showView('lobbyPanel');
    } else {
      showView('nameEntry');
    }
  });
}

// On page load, if we have a saved name, silently register with the server.
// This is what allows a mid-game refresh to reconnect straight into the
// live match via the room:joined event below — but it does NOT skip the
// home screen on its own. The home screen only gets skipped if the server
// tells us we actually have an active room.
const savedName = localStorage.getItem('playerName');
if (savedName) {
  if (nameInput) nameInput.value = savedName;
  joinLobby(savedName, true);
}

socket.on('connect', () => {
  window.mySocketId = socket.id;
  if (pendingLobbyJoinName) {
    joinLobby(pendingLobbyJoinName.name, pendingLobbyJoinName.silent);
    pendingLobbyJoinName = null;
  }
});

socket.on('connect_error', () => {
  setJoinButtonState(false);
  pendingLobbyJoinName = null;
});

socket.on('disconnect', () => {
  setJoinButtonState(false);
});

socket.on('lobby:joined', ({ name }) => {
  setJoinButtonState(false);
  window.mySocketId = socket.id;
  hasJoinedLobbyOnServer = true;
  if (name) localStorage.setItem('playerName', name);
});

socket.on('chess:moveError', ({ message }) => {
  const statusEl = document.getElementById('chessStatus');
  if (statusEl) {
    const original = statusEl.textContent;
    statusEl.textContent = `⚠️ ${message}`;
    setTimeout(() => {
      statusEl.textContent = original;
    }, 1500);
  }
});

socket.on('checkers:moveError', ({ message }) => {
  const statusEl = document.getElementById('checkersStatus');
  if (statusEl) {
    const original = statusEl.textContent;
    statusEl.textContent = `⚠️ ${message}`;
    setTimeout(() => {
      statusEl.textContent = original;
    }, 1500);
  }
});

socket.on('trivia:error', ({ message }) => {
  alert('Trivia error: ' + message);
});

socket.on('trivia:answerError', ({ message }) => {
  const el = document.getElementById('triviaAnsweredCount');
  if (el) {
    const original = el.textContent;
    el.textContent = `⚠️ ${message}`;
    setTimeout(() => {
      el.textContent = original;
    }, 1500);
  }
});

// ----- Create / join rooms -----
createBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const type = btn.dataset.type;
    socket.emit('lobby:createRoom', { type });
  });
});

socket.on('lobby:rooms', (rooms) => {
  if (!roomList) return;

  if (rooms.length === 0) {
    roomList.innerHTML = '<p class="empty-msg">No rooms yet. Create one above!</p>';
    return;
  }

  roomList.innerHTML = '';
  rooms.forEach((room) => {
    const card = document.createElement('div');
    card.className = 'room-card';
    card.innerHTML = `
      <div class="room-info">
        <strong>${room.name} (${room.type})</strong>
        <span>Players: ${room.players}/${room.maxPlayers} • Spectators: ${room.spectators} • ${room.status}</span>
      </div>
      <button class="join-btn" data-id="${room.id}">Join</button>
    `;
    roomList.appendChild(card);
  });

  document.querySelectorAll('.join-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('lobby:joinRoom', { roomId: btn.dataset.id });
    });
  });
});

// ----- Entering a room (covers both a fresh join AND automatic reconnect) -----
socket.on('room:joined', ({ roomId, type, role }) => {
  window.currentRoom = { roomId, type, role };

  if (type === 'chess') {
    showView('chessPanel');
    const el = document.getElementById('chessRoomId');
    if (el) el.textContent = roomId;
  }
  if (type === 'checkers') {
    showView('checkersPanel');
    const el = document.getElementById('checkersRoomId');
    if (el) el.textContent = roomId;
  }
  if (type === 'trivia') {
    showView('triviaPanel');
    const el = document.getElementById('triviaRoomId');
    if (el) el.textContent = roomId;
  }

  socket.emit('room:getState', { roomId });
});

socket.on('room:state', (payload) => {
  if (payload.type === 'chess' && window.renderChessRoom) {
    window.renderChessRoom(payload, socket);
  }
  if (payload.type === 'checkers' && window.renderCheckersRoom) {
    window.renderCheckersRoom(payload, socket);
  }
  if (payload.type === 'trivia' && window.renderTriviaRoom) {
    window.renderTriviaRoom(payload, socket);
  }
});

socket.on('error', ({ message }) => {
  alert('Error: ' + message);
});

// ----- Leaving rooms (shared "Leave Room" buttons) -----
function leaveCurrentRoom() {
  if (!window.currentRoom) return;
  socket.emit('room:leave', { roomId: window.currentRoom.roomId });
  window.currentRoom = null;
  if (window.resetChatPanel) window.resetChatPanel();
  showView('lobbyPanel');
}

onClick('chessLeaveBtn', leaveCurrentRoom);
onClick('checkersLeaveBtn', leaveCurrentRoom);
onClick('triviaLeaveBtn', leaveCurrentRoom);