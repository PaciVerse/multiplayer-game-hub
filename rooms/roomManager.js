// rooms/roomManager.js
const chessRoom = require('./chessRoom');
const checkersRoom = require('./checkersRoom');
const triviaRoom = require('./triviaRoom');

class RoomManager {
  constructor() {
    // roomId -> room object
    this.rooms = new Map();
    // socketId -> { name, roomId }
    this.users = new Map();
    this.roomCounter = 1;
  }

  registerUser(socketId, name) {
    this.users.set(socketId, { name, roomId: null });
  }

  getUser(socketId) {
    return this.users.get(socketId);
  }

  removeUser(socketId) {
    const user = this.users.get(socketId);
    if (user && user.roomId) {
      this.leaveRoom(socketId, user.roomId);
    }
    this.users.delete(socketId);
  }

  createRoom(type, hostSocketId, options = {}) {
    const id = `room-${this.roomCounter++}`;
    const hostUser = this.getUser(hostSocketId);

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
      maxPlayers = 20; // effectively unlimited for our purposes
    } else {
      throw new Error('Unknown game type: ' + type);
    }

    const room = {
      id,
      type,
      name: options.name || `${type}-${id}`,
      hostId: hostSocketId,
      players: [], // array of { id, name, role }
      spectators: [], // array of { id, name }
      maxPlayers,
      state,
      status: 'waiting' // waiting | playing | finished
    };

    this.rooms.set(id, room);
    this.joinRoom(hostSocketId, id);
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

  joinRoom(socketId, roomId) {
    const room = this.rooms.get(roomId);
    const user = this.users.get(socketId);
    if (!room || !user) return { error: 'Room or user not found' };

    // Leave any previous room first
    if (user.roomId && user.roomId !== roomId) {
      this.leaveRoom(socketId, user.roomId);
    }

    let role = 'spectator';
    if (room.players.length < room.maxPlayers) {
      role = this.assignPlayerRole(room);
      room.players.push({ id: socketId, name: user.name, role });
    } else {
      room.spectators.push({ id: socketId, name: user.name });
    }

    user.roomId = roomId;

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
    // trivia: everyone is just "player"
    return 'player';
  }

  leaveRoom(socketId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return;

    room.players = room.players.filter((p) => p.id !== socketId);
    room.spectators = room.spectators.filter((s) => s.id !== socketId);

    const user = this.users.get(socketId);
    if (user) user.roomId = null;

    if (room.players.length === 0 && room.spectators.length === 0) {
      this.rooms.delete(roomId);
    }
  }
}

module.exports = RoomManager;