// rooms/checkersRoom.js
// International (10x10) Draughts rules:
// - Men move forward diagonally (quiet moves) but capture forward OR backward.
// - Kings are "flying kings": slide any distance, capture at any distance.
// - Mandatory capture, with the MAJORITY rule: you must choose a sequence
//   that captures the maximum number of pieces achievable this turn.
// - A man promotes to king immediately upon reaching the last row, even
//   mid-capture, and must continue capturing as a king if possible.

const BOARD_SIZE = 10;
const ALL_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

function buildStartingBoard() {
  const board = Array.from({ length: BOARD_SIZE }, () => Array(BOARD_SIZE).fill(null));

  // Red occupies rows 0-3, Black occupies rows 6-9, dark squares only.
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      if ((row + col) % 2 === 1) board[row][col] = { color: 'red', king: false };
    }
  }
  for (let row = 6; row < 10; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      if ((row + col) % 2 === 1) board[row][col] = { color: 'black', king: false };
    }
  }

  return board;
}

function createInitialState() {
  return {
    board: buildStartingBoard(),
    turn: 'red',
    mustContinueFrom: null, // { row, col } while a capture chain is in progress
    winner: null,
    resignedBy: null
  };
}

function resetGame(state) {
  state.board = buildStartingBoard();
  state.turn = 'red';
  state.mustContinueFrom = null;
  state.winner = null;
  state.resignedBy = null;
}

function inBounds(row, col) {
  return row >= 0 && row < BOARD_SIZE && col >= 0 && col < BOARD_SIZE;
}

function opponentOf(color) {
  return color === 'red' ? 'black' : 'red';
}

function cloneBoard(board) {
  return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
}

function forwardDirsForColor(color) {
  const dr = color === 'red' ? 1 : -1;
  return [[dr, -1], [dr, 1]];
}

function maybePromote(piece, row) {
  if (piece.king) return;
  if (piece.color === 'red' && row === BOARD_SIZE - 1) piece.king = true;
  if (piece.color === 'black' && row === 0) piece.king = true;
}

// Returns the immediate (single-jump) capture options from (row, col).
// Each option: { to: {row, col}, capture: {row, col} }
function generateCaptureOptions(board, row, col, piece) {
  const options = [];

  if (!piece.king) {
    // Men capture in ALL four diagonal directions (forward AND backward).
    for (const [dr, dc] of ALL_DIRS) {
      const adjRow = row + dr, adjCol = col + dc;
      const landRow = row + dr * 2, landCol = col + dc * 2;
      if (
        inBounds(landRow, landCol) && !board[landRow][landCol] &&
        inBounds(adjRow, adjCol) && board[adjRow][adjCol] &&
        board[adjRow][adjCol].color === opponentOf(piece.color)
      ) {
        options.push({ to: { row: landRow, col: landCol }, capture: { row: adjRow, col: adjCol } });
      }
    }
    return options;
  }

  // Flying king: scan each diagonal ray for the first piece encountered.
  for (const [dr, dc] of ALL_DIRS) {
    let step = 1;
    let foundEnemyAt = null;

    while (inBounds(row + step * dr, col + step * dc)) {
      const r = row + step * dr, c = col + step * dc;
      const cell = board[r][c];
      if (!cell) {
        step++;
        continue;
      }
      if (cell.color === piece.color) break; // blocked by own piece
      foundEnemyAt = { row: r, col: c };
      break; // first enemy piece found on this ray
    }

    if (foundEnemyAt) {
      let landStep = Math.max(Math.abs(foundEnemyAt.row - row), Math.abs(foundEnemyAt.col - col)) + 1;
      while (inBounds(row + landStep * dr, col + landStep * dc) && !board[row + landStep * dr][col + landStep * dc]) {
        options.push({
          to: { row: row + landStep * dr, col: col + landStep * dc },
          capture: foundEnemyAt
        });
        landStep++;
      }
    }
  }

  return options;
}

// Non-capturing (quiet) moves — only used when NO captures exist anywhere for this color.
function generateQuietMoves(board, row, col, piece) {
  const moves = [];

  if (!piece.king) {
    for (const [dr, dc] of forwardDirsForColor(piece.color)) {
      const r = row + dr, c = col + dc;
      if (inBounds(r, c) && !board[r][c]) {
        moves.push({ from: { row, col }, to: { row: r, col: c }, capture: null });
      }
    }
    return moves;
  }

  for (const [dr, dc] of ALL_DIRS) {
    let step = 1;
    while (inBounds(row + step * dr, col + step * dc) && !board[row + step * dr][col + step * dc]) {
      moves.push({ from: { row, col }, to: { row: row + step * dr, col: col + step * dc }, capture: null });
      step++;
    }
  }
  return moves;
}

// Recursively finds every complete capture sequence starting at (row, col),
// simulating promotion mid-chain. Returns an array of sequences; each
// sequence is an array of { from, to, capture } steps.
function findCaptureSequences(board, row, col, piece, path, results) {
  const options = generateCaptureOptions(board, row, col, piece);

  if (options.length === 0) {
    if (path.length > 0) results.push(path.slice());
    return;
  }

  for (const opt of options) {
    const newBoard = cloneBoard(board);
    newBoard[row][col] = null;
    newBoard[opt.capture.row][opt.capture.col] = null;
    const newPiece = { ...piece };
    newBoard[opt.to.row][opt.to.col] = newPiece;
    maybePromote(newPiece, opt.to.row);

    path.push({ from: { row, col }, to: opt.to, capture: opt.capture });
    findCaptureSequences(newBoard, opt.to.row, opt.to.col, newPiece, path, results);
    path.pop();
  }
}

function countPieces(board, color) {
  let count = 0;
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] && board[r][c].color === color) count++;
    }
  }
  return count;
}

// Computes the set of legal first-steps a player may take right now,
// applying the majority-capture rule. Used both to validate moves and to
// expose "legalNextMoves" to the client for highlighting.
function getLegalOptions(state) {
  const { board, turn, mustContinueFrom } = state;

  if (mustContinueFrom) {
    const { row, col } = mustContinueFrom;
    const piece = board[row][col];
    if (!piece) return { candidates: [], mandatory: true };

    const sequences = [];
    findCaptureSequences(board, row, col, piece, [], sequences);
    const maxLen = sequences.reduce((m, s) => Math.max(m, s.length), 0);
    const candidates = sequences.filter((s) => s.length === maxLen).map((s) => s[0]);
    return { candidates, mandatory: true };
  }

  // Fresh turn: gather capture sequences from every piece of this color.
  let allCaptureSeqs = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const piece = board[r][c];
      if (piece && piece.color === turn) {
        const immediate = generateCaptureOptions(board, r, c, piece);
        if (immediate.length > 0) {
          const seqs = [];
          findCaptureSequences(board, r, c, piece, [], seqs);
          allCaptureSeqs = allCaptureSeqs.concat(seqs);
        }
      }
    }
  }

  if (allCaptureSeqs.length > 0) {
    const maxLen = allCaptureSeqs.reduce((m, s) => Math.max(m, s.length), 0);
    const candidates = allCaptureSeqs.filter((s) => s.length === maxLen).map((s) => s[0]);
    return { candidates, mandatory: true };
  }

  // No captures available anywhere — any quiet move is legal.
  let quiet = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const piece = board[r][c];
      if (piece && piece.color === turn) {
        quiet = quiet.concat(generateQuietMoves(board, r, c, piece));
      }
    }
  }
  return { candidates: quiet, mandatory: false };
}

function checkForWinner(state) {
  const nextColor = state.turn;
  if (countPieces(state.board, opponentOf(nextColor)) === 0) {
    state.winner = nextColor;
    return;
  }
  if (countPieces(state.board, nextColor) === 0) {
    state.winner = opponentOf(nextColor);
    return;
  }
  const { candidates } = getLegalOptions(state);
  if (candidates.length === 0) {
    state.winner = opponentOf(nextColor);
  }
}

function applyMove(state, role, from, to) {
  if (state.winner) return { success: false, error: 'Game is already over' };
  if (role !== state.turn) return { success: false, error: 'Not your turn' };

  const { candidates, mandatory } = getLegalOptions(state);
  const match = candidates.find(
    (m) => m.from.row === from.row && m.from.col === from.col &&
           m.to.row === to.row && m.to.col === to.col
  );

  if (!match) {
    return {
      success: false,
      error: mandatory ? 'A capture is mandatory — you must play the maximum available capture' : 'Illegal move'
    };
  }

  const { board } = state;
  const piece = board[from.row][from.col];
  board[from.row][from.col] = null;
  if (match.capture) board[match.capture.row][match.capture.col] = null;
  board[to.row][to.col] = piece;
  maybePromote(piece, to.row);

  if (match.capture) {
    const further = generateCaptureOptions(board, to.row, to.col, piece);
    if (further.length > 0) {
      state.mustContinueFrom = { row: to.row, col: to.col };
      return { success: true, chainContinues: true };
    }
  }

  state.mustContinueFrom = null;
  state.turn = opponentOf(role);
  checkForWinner(state);
  return { success: true, chainContinues: false };
}

function resign(state, role) {
  if (state.winner) {
    return { success: false, error: 'Game is already over' };
  }
  if (role !== 'red' && role !== 'black') {
    return { success: false, error: 'Only players can resign' };
  }
  state.winner = opponentOf(role);
  state.resignedBy = role;
  return { success: true };
}

function getPublicState(state) {
  const { candidates } = state.winner ? { candidates: [] } : getLegalOptions(state);
  return {
    board: state.board,
    turn: state.turn,
    mustContinueFrom: state.mustContinueFrom,
    winner: state.winner,
    resignedBy: state.resignedBy,
    isGameOver: !!state.winner,
    legalNextMoves: candidates.map((m) => ({ from: m.from, to: m.to }))
  };
}

module.exports = { createInitialState, getPublicState, applyMove, resign, resetGame };