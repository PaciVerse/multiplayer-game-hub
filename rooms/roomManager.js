// rooms/roomManager.js
const chessRoom = require('./chessRoom');
const checkersRoom = require('./checkersRoom');
const triviaRoom = require('./triviaRoom');

const DISCONNECT_GRACE_MS = 5 * 60 * 1000; // 5 minutes to reconnect before losing your seat
const MAX_CHAT_HISTORY = 50;

class RoomManager {
  constructor() {
    this.rooms = new Map(); // roomId -> room
    this.players = new Map(); // playerId -> { name, roomId, socketId, disconnectTimer }
    this.socketToPlayerId = new Map(); // socketId -> playerId
    this.roomCounter = 1;
  }

  registerConnection(socketId, playerId, name) {
    let player = this.players.get(playerId);
    if (!player) {
      player = { name, roomId: null, socketId, disconnectTimer: null };
      this.players.set(playerId, player);
    } else {
      if (name) player.name = name;
      player.socketId = socketId;
      if (player.disconnectTimer) {
        clearTimeout(player.disconnectTimer);
        player.disconnectTimer = null;
      }
    }
    this.socketToPlayerId.set(socketId, playerId);

    if (player.roomId) {
      this.setConnected(player.roomId, playerId, true);
    }

    return player;
  }

  getPlayerIdForSocket(socketId) {
    return this.socketToPlayerId.get(socketId);
  }

  getPlayer(playerId) {
    return this.players.get(playerId);
  }

  setConnected(roomId, playerId, connected) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const entry =
      room.players.find((p) => p.playerId === playerId) ||
      room.spectators.find((p) => p.playerId === playerId);
    if (entry) entry.connected = connected;
  }

  createRoom(type, hostPlayerId, options = {}) {
    const id = `room-${this.roomCounter++}`;

    let state;
    let maxPlayers;
    if (type === 'chess') {
      state = chessRoom.createInitialState();
      maxPlayers = 2;
    } else if (type === 'checkers') {
      state = checkersRoom.createInitialState();
      maxPlayers = 2;
    } else if (type === 'trivia') {
      state = triviaRoom.createInitialState(options);
      maxPlayers = 20; // trivia supports anywhere from 2 up to 6+ players
    } else {
      throw new Error('Unknown game type: ' + type);
    }

    const room = {
      id,
      type,
      name: options.name || `${type}-${id}`,
      hostId: hostPlayerId,
      players: [], // { playerId, name, role, connected }
      spectators: [], // { playerId, name, connected }
      maxPlayers,
      state,
      status: 'waiting', // waiting | playing | finished
      chatHistory: [] // { playerId, name, message, timestamp }
    };

    this.rooms.set(id, room);
    this.joinRoom(hostPlayerId, id);
    return room;
  }

  getRoom(roomId) {
    return this.rooms.get(roomId);
  }

  listRooms() {
    return Array.from(this.rooms.values()).map((r) => ({
      id: r.id,
      type: r.type,
      name: r.name,
      players: r.players.length,
      spectators: r.spectators.length,
      maxPlayers: r.maxPlayers,
      status: r.status
    }));
  }

  joinRoom(playerId, roomId) {
    const room = this.rooms.get(roomId);
    const player = this.players.get(playerId);
    if (!room || !player) return { error: 'Room or player not found' };

    const existingSeat =
      room.players.find((p) => p.playerId === playerId) ||
      room.spectators.find((p) => p.playerId === playerId);
    if (existingSeat) {
      existingSeat.connected = true;
      player.roomId = roomId;
      const role = room.players.find((p) => p.playerId === playerId)?.role || 'spectator';
      return { room, role };
    }

    if (player.roomId && player.roomId !== roomId) {
      this.leaveRoom(playerId, player.roomId);
    }

    let role = 'spectator';
    if (room.players.length < room.maxPlayers) {
      role = this.assignPlayerRole(room);
      room.players.push({ playerId, name: player.name, role, connected: true });
    } else {
      room.spectators.push({ playerId, name: player.name, connected: true });
    }

    player.roomId = roomId;

    if (room.type !== 'trivia' && room.players.length === room.maxPlayers) {
      room.status = 'playing';
    }

    return { room, role };
  }

  assignPlayerRole(room) {
    if (room.type === 'chess') {
      const hasWhite = room.players.some((p) => p.role === 'white');
      return hasWhite ? 'black' : 'white';
    }
    if (room.type === 'checkers') {
      const hasRed = room.players.some((p) => p.role === 'red');
      return hasRed ? 'black' : 'red';
    }
    return 'player';
  }

  leaveRoom(playerId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    room.players = room.players.filter((p) => p.playerId !== playerId);
    room.spectators = room.spectators.filter((s) => s.playerId !== playerId);

    const player = this.players.get(playerId);
    if (player) player.roomId = null;

    if (room.players.length === 0 && room.spectators.length === 0) {
      this.rooms.delete(roomId);
    }
  }

  // Host-initiated removal of a specific player/spectator from a room.
  // Only intended for use pre-game (lobby state) — the caller is
  // responsible for that check. Returns the removed player's socketId (if
  // currently connected) so the server can force their socket to leave the
  // Socket.IO room and notify them.
  kickPlayer(roomId, targetPlayerId) {
    const room = this.rooms.get(roomId);
    if (!room) return { error: 'Room not found' };

    const wasMember =
      room.players.some((p) => p.playerId === targetPlayerId) ||
      room.spectators.some((s) => s.playerId === targetPlayerId);
    if (!wasMember) return { error: 'That player is not in this room' };

    const targetPlayer = this.players.get(targetPlayerId);
    const socketId = targetPlayer ? targetPlayer.socketId : null;

    this.leaveRoom(targetPlayerId, roomId);
    return { success: true, socketId };
  }

  // Resets the game state for a rematch and swaps which side each player is
  // on, so the same room can be replayed fairly without recreating it.
  rematch(room) {
    if (room.type === 'chess') {
      chessRoom.resetGame(room.state);
      this.swapRoles(room, 'white', 'black');
    } else if (room.type === 'checkers') {
      checkersRoom.resetGame(room.state);
      this.swapRoles(room, 'red', 'black');
    } else {
      return { error: 'This game type does not support rematches' };
    }

    room.status = room.players.length === room.maxPlayers ? 'playing' : 'waiting';
    return { room };
  }

  swapRoles(room, roleA, roleB) {
    room.players.forEach((p) => {
      if (p.role === roleA) p.role = roleB;
      else if (p.role === roleB) p.role = roleA;
    });
  }

  addChatMessage(roomId, entry) {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    room.chatHistory.push(entry);
    if (room.chatHistory.length > MAX_CHAT_HISTORY) {
      room.chatHistory = room.chatHistory.slice(-MAX_CHAT_HISTORY);
    }
    return entry;
  }

  isMemberOfRoom(room, playerId) {
    return (
      room.players.some((p) => p.playerId === playerId) ||
      room.spectators.some((s) => s.playerId === playerId)
    );
  }

  handleDisconnect(socketId, onGraceExpired) {
    const playerId = this.socketToPlayerId.get(socketId);
    this.socketToPlayerId.delete(socketId);
    if (!playerId) return;

    const player = this.players.get(playerId);
    if (!player) return;

    player.socketId = null;

    if (player.roomId) {
      this.setConnected(player.roomId, playerId, false);

      player.disconnectTimer = setTimeout(() => {
        const roomId = player.roomId;
        this.leaveRoom(playerId, roomId);
        this.players.delete(playerId);
        if (roomId) onGraceExpired(roomId);
      }, DISCONNECT_GRACE_MS);
    } else {
      this.players.delete(playerId);
    }
  }
}

module.exports = RoomManager;