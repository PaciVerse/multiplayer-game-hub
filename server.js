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
const voiceRooms = new Map();

app.use(express.static(path.join(__dirname, 'public')));

function removeVoiceParticipant(socketId) {
  for (const [roomId, participants] of voiceRooms.entries()) {
    if (!participants.has(socketId)) continue;
    participants.delete(socketId);
    if (participants.size === 0) {
      voiceRooms.delete(roomId);
    } else {
      io.to(roomId).emit('voice:leave', { socketId, roomId });
    }
  }
}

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
    status: room.status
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

  // ----- Voice chat signaling (room-scoped) -----
  socket.on('voice:join', ({ roomId, userId, displayName }) => {
    const room = roomManager.getRoom(roomId);
    if (!room) return;

    if (!voiceRooms.has(roomId)) {
      voiceRooms.set(roomId, new Map());
    }

    const playerId = roomManager.getPlayerIdForSocket(socket.id) || userId;
    const participant = {
      socketId: socket.id,
      playerId,
      roomId,
      displayName: displayName || 'Guest'
    };

    voiceRooms.get(roomId).set(socket.id, participant);
    socket.join(roomId);

    const existingParticipants = Array.from(voiceRooms.get(roomId).values()).filter((item) => item.socketId !== socket.id);
    existingParticipants.forEach((existingParticipant) => {
      socket.emit('voice:join', existingParticipant);
    });

    socket.to(roomId).emit('voice:join', participant);
  });

  socket.on('voice:leave', ({ roomId }) => {
    const room = roomManager.getRoom(roomId);
    if (!room) return;
    removeVoiceParticipant(socket.id);
    socket.to(roomId).emit('voice:leave', { socketId: socket.id, roomId });
  });

  socket.on('voice:offer', ({ roomId, targetSocketId, offer }) => {
    const room = roomManager.getRoom(roomId);
    if (!room) return;
    socket.to(targetSocketId).emit('voice:offer', {
      roomId,
      fromSocketId: socket.id,
      targetSocketId,
      offer
    });
  });

  socket.on('voice:answer', ({ roomId, targetSocketId, answer }) => {
    const room = roomManager.getRoom(roomId);
    if (!room) return;
    socket.to(targetSocketId).emit('voice:answer', {
      roomId,
      fromSocketId: socket.id,
      targetSocketId,
      answer
    });
  });

  socket.on('voice:ice-candidate', ({ roomId, targetSocketId, candidate }) => {
    const room = roomManager.getRoom(roomId);
    if (!room) return;
    socket.to(targetSocketId).emit('voice:ice-candidate', {
      roomId,
      fromSocketId: socket.id,
      targetSocketId,
      candidate
    });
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

  // ----- Trivia-specific events -----
  socket.on('trivia:start', async ({ roomId, amount, category, difficulty }) => {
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
      difficulty: ['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'any'
    };

    const result = await triviaRoom.startGame(room.state, settings);
    if (!result.success) {
      socket.emit('trivia:error', { message: result.error });
      return;
    }

    room.status = 'playing';
    io.to(roomId).emit('room:state', getRoomStatePayload(room));
    scheduleQuestionTimeout(roomId);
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
    removeVoiceParticipant(socket.id);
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