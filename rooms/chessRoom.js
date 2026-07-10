// rooms/chessRoom.js
const { Chess } = require('chess.js');

function createInitialState() {
  return { chess: new Chess() };
}

function getPublicState(state) {
  const chess = state.chess;
  const legalMoves = chess.moves({ verbose: true }).map((move) => ({ from: move.from, to: move.to }));

  return {
    fen: chess.fen(),
    turn: chess.turn(), // 'w' or 'b'
    isCheck: chess.isCheck(),
    isCheckmate: chess.isCheckmate(),
    isStalemate: chess.isStalemate(),
    isDraw: chess.isDraw(),
    isGameOver: chess.isGameOver(),
    history: chess.history(),
    legalMoves
  };
}

// role is 'white' or 'black' (the role assigned to the player who sent the move)
function applyMove(state, role, from, to, promotion) {
  const chess = state.chess;

  if (chess.isGameOver()) {
    return { success: false, error: 'Game is already over' };
  }

  const turnColor = chess.turn() === 'w' ? 'white' : 'black';
  if (role !== turnColor) {
    return { success: false, error: 'Not your turn' };
  }

  try {
    const move = chess.move({ from, to, promotion: promotion || 'q' });
    if (!move) {
      return { success: false, error: 'Illegal move' };
    }
    return { success: true, move };
  } catch (err) {
    return { success: false, error: 'Illegal move' };
  }
}

function resetState(state) {
  state.chess.reset();
}

module.exports = { createInitialState, getPublicState, applyMove, resetState };