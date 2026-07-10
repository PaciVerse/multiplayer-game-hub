// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const RoomManager = require('./rooms/roomManager');
const chessRoom = require('./rooms/chessRoom');
const checkersRoom = require('./rooms/checkersRoom');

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
  // trivia payload is added in Stage 4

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

    // Reconnect flow: if this player already has a live room, rejoin it directly.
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