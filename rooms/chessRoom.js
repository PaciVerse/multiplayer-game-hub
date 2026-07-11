// rooms/chessRoom.js
const { Chess } = require('chess.js');

function createInitialState() {
  return {
    chess: new Chess(),
    resignedBy: null, // 'white' | 'black' | null
    drawOfferBy: null, // 'white' | 'black' | null (pending offer)
    drawAgreed: false
  };
}

function roleLabel(role) {
  return role === 'white' ? 'White' : role === 'black' ? 'Black' : null;
}

function getPublicState(state) {
  const chess = state.chess;
  const legalMoves = chess.moves({ verbose: true }).map((move) => ({ from: move.from, to: move.to }));

  const nativeGameOver = chess.isGameOver();
  const isGameOver = nativeGameOver || !!state.resignedBy || state.drawAgreed;

  let winnerRole = null;
  let gameOverReason = null;

  if (state.resignedBy) {
    winnerRole = state.resignedBy === 'white' ? 'black' : 'white';
    gameOverReason = 'resignation';
  } else if (state.drawAgreed) {
    gameOverReason = 'draw-agreed';
  } else if (chess.isCheckmate()) {
    winnerRole = chess.turn() === 'w' ? 'black' : 'white';
    gameOverReason = 'checkmate';
  } else if (chess.isStalemate()) {
    gameOverReason = 'stalemate';
  } else if (chess.isDraw()) {
    gameOverReason = 'draw';
  }

  return {
    fen: chess.fen(),
    turn: chess.turn(), // 'w' or 'b'
    isCheck: chess.isCheck(),
    isCheckmate: chess.isCheckmate(),
    isStalemate: chess.isStalemate(),
    isDraw: chess.isDraw(),
    isGameOver,
    history: chess.history(),
    legalMoves,
    resignedBy: state.resignedBy,
    drawOfferBy: state.drawOfferBy,
    drawAgreed: state.drawAgreed,
    winnerRole,
    gameOverReason
  };
}

// role is 'white' or 'black' (the role assigned to the player who sent the move)
function applyMove(state, role, from, to, promotion) {
  const chess = state.chess;

  if (chess.isGameOver() || state.resignedBy || state.drawAgreed) {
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
    // Making a move implicitly voids any pending draw offer.
    state.drawOfferBy = null;
    return { success: true, move };
  } catch (err) {
    return { success: false, error: 'Illegal move' };
  }
}

function resign(state, role) {
  if (state.chess.isGameOver() || state.resignedBy || state.drawAgreed) {
    return { success: false, error: 'Game is already over' };
  }
  if (role !== 'white' && role !== 'black') {
    return { success: false, error: 'Only players can resign' };
  }
  state.resignedBy = role;
  return { success: true };
}

function offerDraw(state, role) {
  if (state.chess.isGameOver() || state.resignedBy || state.drawAgreed) {
    return { success: false, error: 'Game is already over' };
  }
  if (role !== 'white' && role !== 'black') {
    return { success: false, error: 'Only players can offer a draw' };
  }
  if (state.drawOfferBy === role) {
    return { success: false, error: 'You already offered a draw' };
  }
  state.drawOfferBy = role;
  return { success: true };
}

function respondToDraw(state, role, accept) {
  if (!state.drawOfferBy) {
    return { success: false, error: 'There is no draw offer to respond to' };
  }
  if (state.drawOfferBy === role) {
    return { success: false, error: 'You cannot respond to your own draw offer' };
  }
  if (accept) {
    state.drawAgreed = true;
  }
  state.drawOfferBy = null;
  return { success: true };
}

function resetGame(state) {
  state.chess = new Chess();
  state.resignedBy = null;
  state.drawOfferBy = null;
  state.drawAgreed = false;
}

module.exports = {
  createInitialState,
  getPublicState,
  applyMove,
  resign,
  offerDraw,
  respondToDraw,
  resetGame
};