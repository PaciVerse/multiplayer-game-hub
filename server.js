// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const RoomManager = require('./rooms/roomManager');
const chessRoom = require('./rooms/chessRoom');
const checkersRoom = require('./rooms/checkersRoom');
const triviaRoom = require('./rooms/triviaRoom');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const roomManager = new RoomManager();

app.use(express.static(path.join(__dirname, 'public')));

function broadcastRoomList() {
  io.emit('lobby:rooms', roomManager.listRooms());
}

function getRoomStatePayload(room) {
  const payload = {
    roomId: room.id,
    type: room.type,
    name: room.name,
    hostId: room.hostId,
    players: room.players,
    spectators: room.spectators,
    status: room.status,
    chat: room.chatHistory
  };

  if (room.type === 'chess') {
    payload.game = chessRoom.getPublicState(room.state);
  }
  if (room.type === 'checkers') {
    payload.game = checkersRoom.getPublicState(room.state);
  }
  if (room.type === 'trivia') {
    payload.game = triviaRoom.getPublicState(room.state, room.players);
  }

  return payload;
}

function broadcastRoomState(roomId) {
  const room = roomManager.getRoom(roomId);
  if (room) {
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  }
}

function roleForPlayerId(room, playerId) {
  const entry = room.players.find((p) => p.playerId === playerId);
  return entry ? entry.role : 'spectator';
}

// ----- Trivia round scheduling (server drives the clock for everyone) -----

function scheduleQuestionTimeout(roomId) {
  const room = roomManager.getRoom(roomId);
  if (!room || room.type !== 'trivia') return;
  if (room.state.timerHandle) clearTimeout(room.state.timerHandle);

  room.state.timerHandle = setTimeout(() => {
    revealAndScheduleNext(roomId);
  }, triviaRoom.QUESTION_DURATION_MS);
}

function revealAndScheduleNext(roomId) {
  const room = roomManager.getRoom(roomId);
  if (!room || room.type !== 'trivia') return;
  if (room.state.status !== 'question') return;

  if (room.state.timerHandle) {
    clearTimeout(room.state.timerHandle);
    room.state.timerHandle = null;
  }

  triviaRoom.revealRound(room.state);
  io.to(roomId).emit('room:state', getRoomStatePayload(room));

  room.state.timerHandle = setTimeout(() => {
    advanceQuestion(roomId);
  }, triviaRoom.REVEAL_DURATION_MS);
}

function advanceQuestion(roomId) {
  const room = roomManager.getRoom(roomId);
  if (!room || room.type !== 'trivia') return;

  if (triviaRoom.isLastQuestion(room.state)) {
    room.state.status = 'finished';
    room.status = 'finished';
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
    return;
  }

  triviaRoom.beginRound(room.state);
  room.status = 'playing';
  io.to(roomId).emit('room:state', getRoomStatePayload(room));
  scheduleQuestionTimeout(roomId);
}

io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  socket.on('lobby:join', ({ name, playerId }) => {
    if (!playerId) {
      socket.emit('error', { message: 'Missing player ID' });
      return;
    }
    const safeName = (name || 'Guest').toString().slice(0, 20);
    const player = roomManager.registerConnection(socket.id, playerId, safeName);

    socket.emit('lobby:joined', { playerId, name: player.name });

    if (player.roomId && roomManager.getRoom(player.roomId)) {
      const room = roomManager.getRoom(player.roomId);
      socket.join(room.id);
      const role = roleForPlayerId(room, playerId);
      socket.emit('room:joined', { roomId: room.id, type: room.type, role });
      broadcastRoomState(room.id);
    } else {
      socket.emit('lobby:rooms', roomManager.listRooms());
    }

    broadcastRoomList();
  });

  socket.on('lobby:createRoom', ({ type, name }) => {
    try {
      const playerId = roomManager.getPlayerIdForSocket(socket.id);
      if (!playerId) return;
      const room = roomManager.createRoom(type, playerId, { name });
      socket.join(room.id);
      const role = roleForPlayerId(room, playerId);
      socket.emit('room:joined', { roomId: room.id, type: room.type, role });
      broadcastRoomList();
      broadcastRoomState(room.id);
    } catch (err) {
      socket.emit('error', { message: err.message });
    }
  });

  socket.on('lobby:joinRoom', ({ roomId }) => {
    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    if (!playerId) return;
    const result = roomManager.joinRoom(playerId, roomId);
    if (result.error) {
      socket.emit('error', { message: result.error });
      return;
    }
    socket.join(roomId);
    socket.emit('room:joined', {
      roomId,
      type: result.room.type,
      role: result.role
    });
    broadcastRoomList();
    broadcastRoomState(roomId);
  });

  socket.on('room:getState', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (room) {
      socket.emit('room:state', getRoomStatePayload(room));
    }
  });

  socket.on('room:leave', ({ roomId }) => {
    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    socket.leave(roomId);
    if (playerId) roomManager.leaveRoom(playerId, roomId);
    broadcastRoomList();
    broadcastRoomState(roomId);
  });

  // ----- Chat (shared across chess/checkers/trivia rooms) -----
  socket.on('chat:send', ({ roomId, message }) => {
    const room = roomManager.getRoom(roomId);
    if (!room) return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    if (!playerId || !roomManager.isMemberOfRoom(room, playerId)) {
      socket.emit('error', { message: 'You are not in this room' });
      return;
    }

    const trimmed = (message || '').toString().trim().slice(0, 300);
    if (!trimmed) return;

    const player = roomManager.getPlayer(playerId);
    const entry = {
      playerId,
      name: player ? player.name : 'Guest',
      message: trimmed,
      timestamp: Date.now()
    };

    roomManager.addChatMessage(roomId, entry);
    io.to(roomId).emit('chat:message', { roomId, entry });
  });

  // ----- Chess-specific events -----
  socket.on('chess:move', ({ roomId, from, to, promotion }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'chess') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = chessRoom.applyMove(room.state, player.role, from, to, promotion);
    if (!result.success) {
      socket.emit('chess:moveError', { message: result.error });
      return;
    }

    const publicState = chessRoom.getPublicState(room.state);
    if (publicState.isGameOver) {
      room.status = 'finished';
    }

    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('chess:resign', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'chess') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = chessRoom.resign(room.state, player.role);
    if (!result.success) {
      socket.emit('error', { message: result.error });
      return;
    }

    room.status = 'finished';
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('chess:offerDraw', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'chess') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = chessRoom.offerDraw(room.state, player.role);
    if (!result.success) {
      socket.emit('error', { message: result.error });
      return;
    }

    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('chess:respondDraw', ({ roomId, accept }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'chess') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = chessRoom.respondToDraw(room.state, player.role, !!accept);
    if (!result.success) {
      socket.emit('error', { message: result.error });
      return;
    }

    if (accept) {
      room.status = 'finished';
    }

    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('chess:rematch', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'chess') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = roomManager.rematch(room);
    if (result.error) {
      socket.emit('error', { message: result.error });
      return;
    }

    broadcastRoomList();
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  // ----- Checkers-specific events -----
  socket.on('checkers:move', ({ roomId, from, to }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'checkers') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = checkersRoom.applyMove(room.state, player.role, from, to);
    if (!result.success) {
      socket.emit('checkers:moveError', { message: result.error });
      return;
    }

    const publicState = checkersRoom.getPublicState(room.state);
    if (publicState.isGameOver) {
      room.status = 'finished';
    }

    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('checkers:resign', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'checkers') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = checkersRoom.resign(room.state, player.role);
    if (!result.success) {
      socket.emit('error', { message: result.error });
      return;
    }

    room.status = 'finished';
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('checkers:rematch', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'checkers') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    const player = room.players.find((p) => p.playerId === playerId);
    if (!player) {
      socket.emit('error', { message: 'You are not a player in this room' });
      return;
    }

    const result = roomManager.rematch(room);
    if (result.error) {
      socket.emit('error', { message: result.error });
      return;
    }

    broadcastRoomList();
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  // ----- Trivia-specific events -----
  socket.on('trivia:start', async ({ roomId, amount, category, difficulty, teamMode }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'trivia') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    if (!playerId || playerId !== room.hostId) {
      socket.emit('error', { message: 'Only the host can start the game' });
      return;
    }

    const allowedAmounts = [5, 10, 15, 20];
    const settings = {
      amount: allowedAmounts.includes(Number(amount)) ? Number(amount) : 10,
      category: category || 'any',
      difficulty: ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'any',
      teamMode: !!teamMode
    };

    const result = await triviaRoom.startGame(room.state, settings, room.players);
    if (!result.success) {
      socket.emit('trivia:error', { message: result.error });
      return;
    }

    room.status = 'playing';
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
    scheduleQuestionTimeout(roomId);
  });

  socket.on('trivia:setTeam', ({ roomId, targetPlayerId, team }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'trivia') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    if (!playerId || playerId !== room.hostId) {
      socket.emit('error', { message: 'Only the host can assign teams' });
      return;
    }
    if (room.status !== 'waiting') {
      socket.emit('error', { message: 'Teams can only be changed before the game starts' });
      return;
    }

    const result = triviaRoom.setTeam(room.state, targetPlayerId, team);
    if (!result.success) {
      socket.emit('error', { message: result.error });
      return;
    }

    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('trivia:kick', ({ roomId, targetPlayerId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'trivia') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    if (!playerId || playerId !== room.hostId) {
      socket.emit('error', { message: 'Only the host can remove players' });
      return;
    }
    if (room.status !== 'waiting') {
      socket.emit('error', { message: 'Players can only be removed before the game starts' });
      return;
    }
    if (targetPlayerId === room.hostId) {
      socket.emit('error', { message: 'The host cannot remove themself' });
      return;
    }

    const result = roomManager.kickPlayer(roomId, targetPlayerId);
    if (result.error) {
      socket.emit('error', { message: result.error });
      return;
    }

    if (result.socketId) {
      const targetSocket = io.sockets.sockets.get(result.socketId);
      if (targetSocket) {
        targetSocket.leave(roomId);
        targetSocket.emit('room:kicked', { roomId });
      }
    }

    broadcastRoomList();
    broadcastRoomState(roomId);
  });

  socket.on('trivia:answer', ({ roomId, answerIndex }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'trivia') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    if (!playerId) return;

    const result = triviaRoom.submitAnswer(room.state, playerId, answerIndex);
    if (!result.success) {
      socket.emit('trivia:answerError', { message: result.error });
      return;
    }

    io.to(roomId).emit('room:state', getRoomStatePayload(room));

    const connectedPlayers = room.players.filter((p) => p.connected !== false);
    const allAnswered =
      connectedPlayers.length > 0 &&
      connectedPlayers.every((p) => room.state.answers.has(p.playerId));

    if (allAnswered) {
      revealAndScheduleNext(roomId);
    }
  });

  socket.on('trivia:reset', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room || room.type !== 'trivia') return;

    const playerId = roomManager.getPlayerIdForSocket(socket.id);
    if (!playerId || playerId !== room.hostId) {
      socket.emit('error', { message: 'Only the host can reset the game' });
      return;
    }

    triviaRoom.resetToLobby(room.state);
    room.status = 'waiting';
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
  });

  socket.on('disconnect', () => {
    roomManager.handleDisconnect(socket.id, (roomId) => {
      broadcastRoomList();
      broadcastRoomState(roomId);
    });
    broadcastRoomList();
    console.log('Disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});