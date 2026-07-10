// public/js/main.js
const socket = io();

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
const nameEntry = document.getElementById('nameEntry');
const nameInput = document.getElementById('nameInput');
const joinLobbyBtn = document.getElementById('joinLobbyBtn');
const lobbyPanel = document.getElementById('lobbyPanel');
const roomList = document.getElementById('roomList');
const createBtns = document.querySelectorAll('.create-btn');

const allViews = ['nameEntry', 'lobbyPanel', 'chessPanel', 'checkersPanel', 'triviaPanel'];

window.currentRoom = null;
window.mySocketId = null;
window.myPlayerId = myPlayerId;

function showView(viewId) {
  allViews.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('hidden', id !== viewId);
  });
}

function joinLobby(name) {
  socket.emit('lobby:join', { name, playerId: myPlayerId });
}

joinLobbyBtn.addEventListener('click', () => {
  const name = nameInput.value.trim() || 'Guest';
  localStorage.setItem('playerName', name);
  joinLobby(name);
});

nameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinLobbyBtn.click();
});

// If we already have a saved name from before (e.g. this is a refresh),
// auto-join right away instead of making the person retype their name.
const savedName = localStorage.getItem('playerName');
if (savedName) {
  nameInput.value = savedName;
  joinLobby(savedName);
}

socket.on('lobby:joined', () => {
  window.mySocketId = socket.id;
  // If we were mid-game, the server will follow this immediately with a
  // room:joined event that switches the view to the right game panel.
  // Otherwise, stay/land on the lobby.
  showView('lobbyPanel');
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

// ----- Create / join rooms -----
createBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const type = btn.dataset.type;
    socket.emit('lobby:createRoom', { type });
  });
});

socket.on('lobby:rooms', (rooms) => {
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
    document.getElementById('chessRoomId').textContent = roomId;
  }
  if (type === 'checkers') {
    showView('checkersPanel');
    document.getElementById('checkersRoomId').textContent = roomId;
  }
  if (type === 'trivia') {
    showView('triviaPanel');
    const triviaRoomIdEl = document.getElementById('triviaRoomId');
    if (triviaRoomIdEl) triviaRoomIdEl.textContent = roomId;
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
  showView('lobbyPanel');
}

document.getElementById('chessLeaveBtn').addEventListener('click', leaveCurrentRoom);
document.getElementById('checkersLeaveBtn').addEventListener('click', leaveCurrentRoom);
const triviaLeaveBtn = document.getElementById('triviaLeaveBtn');
if (triviaLeaveBtn) triviaLeaveBtn.addEventListener('click', leaveCurrentRoom);