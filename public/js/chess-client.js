// public/js/chess-client.js

const PIECE_SYMBOLS = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟'
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

let selectedSquare = null; // e.g. "e2"

// Parses the board portion of a FEN string into an 8x8 array.
// boardArray[0] = rank 8 (top row as White sees it), boardArray[7] = rank 1
function parseFenBoard(fen) {
  const boardPart = fen.split(' ')[0];
  const rows = boardPart.split('/');
  return rows.map((row) => {
    const squares = [];
    for (const char of row) {
      if (/\d/.test(char)) {
        for (let i = 0; i < Number(char); i++) squares.push(null);
      } else {
        squares.push(char);
      }
    }
    return squares;
  });
}

function squareName(rowIndex, colIndex, flipped) {
  const rank = flipped ? rowIndex + 1 : 8 - rowIndex;
  const fileIndex = flipped ? 7 - colIndex : colIndex;
  return FILES[fileIndex] + rank;
}

function pieceColor(pieceChar) {
  if (!pieceChar) return null;
  return pieceChar === pieceChar.toUpperCase() ? 'white' : 'black';
}

window.renderChessRoom = function (payload, socket) {
  const { roomId, players, status, game } = payload;
  const myRole = window.currentRoom ? window.currentRoom.role : null;
  const flipped = myRole === 'black'; // black players see the board flipped

  // ---- Sidebar: player names ----
  const whitePlayer = players.find((p) => p.role === 'white');
  const blackPlayer = players.find((p) => p.role === 'black');
  document.getElementById('chessWhiteName').textContent = whitePlayer ? whitePlayer.name : 'waiting...';
  document.getElementById('chessBlackName').textContent = blackPlayer ? blackPlayer.name : 'waiting...';
  document.getElementById('chessYourRole').textContent = myRole === 'spectator' ? 'Spectator' : (myRole || '-');

  // ---- Status message ----
  const statusEl = document.getElementById('chessStatus');
  if (players.length < 2) {
    statusEl.textContent = 'Waiting for a second player to join...';
  } else if (game.isCheckmate) {
    const winner = game.turn === 'w' ? 'Black' : 'White';
    statusEl.textContent = `Checkmate! ${winner} wins.`;
  } else if (game.isStalemate) {
    statusEl.textContent = 'Stalemate — the game is a draw.';
  } else if (game.isDraw) {
    statusEl.textContent = 'The game is a draw.';
  } else if (game.isCheck) {
    statusEl.textContent = `${game.turn === 'w' ? 'White' : 'Black'} is in check. ${game.turn === 'w' ? 'White' : 'Black'} to move.`;
  } else {
    statusEl.textContent = `${game.turn === 'w' ? 'White' : 'Black'} to move.`;
  }

  // ---- Move history ----
  const historyEl = document.getElementById('chessHistory');
  historyEl.innerHTML = '';
  game.history.forEach((move) => {
    const li = document.createElement('li');
    li.textContent = move;
    historyEl.appendChild(li);
  });
  historyEl.scrollTop = historyEl.scrollHeight;

  // ---- Board ----
  const board = parseFenBoard(game.fen);
  const boardEl = document.getElementById('chessBoard');
  boardEl.innerHTML = '';

  const isMyTurn = (myRole === 'white' && game.turn === 'w') || (myRole === 'black' && game.turn === 'b');
  const canInteract = (myRole === 'white' || myRole === 'black') && isMyTurn && !game.isGameOver;
  const legalMoves = Array.isArray(game.legalMoves) ? game.legalMoves : [];
  const legalDestinations = selectedSquare
    ? legalMoves.filter((move) => move.from === selectedSquare).map((move) => move.to)
    : [];

  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const displayRow = flipped ? 7 - row : row;
      const displayCol = flipped ? 7 - col : col;
      const pieceChar = board[displayRow][displayCol];
      const sqName = squareName(displayRow, displayCol, false);

      const squareEl = document.createElement('div');
      const isLight = (row + col) % 2 === 0;
      squareEl.className = `chess-square ${isLight ? 'light' : 'dark'}`;
      squareEl.dataset.square = sqName;

      if (pieceChar) {
        const span = document.createElement('span');
        const color = pieceColor(pieceChar);
        span.className = color === 'white' ? 'piece-white' : 'piece-black';
        span.textContent = PIECE_SYMBOLS[pieceChar];
        squareEl.appendChild(span);
      }

      if (canInteract) {
        squareEl.classList.add('selectable');
      }
      if (selectedSquare === sqName) {
        squareEl.classList.add('selected');
      }
      if (legalDestinations.includes(sqName)) {
        squareEl.classList.add('move-target');
        const marker = document.createElement('span');
        marker.className = 'move-marker';
        squareEl.appendChild(marker);
      }

      squareEl.addEventListener('click', () => {
        handleSquareClick(sqName, pieceChar, canInteract, myRole, roomId, socket);
      });

      boardEl.appendChild(squareEl);
    }
  }
};

function handleSquareClick(sqName, pieceChar, canInteract, myRole, roomId, socket) {
  if (!canInteract) return;

  const clickedColor = pieceColor(pieceChar);

  if (!selectedSquare) {
    // Nothing selected yet — only allow selecting your own piece
    if (clickedColor === myRole) {
      selectedSquare = sqName;
      requestRerender(roomId, socket);
    }
    return;
  }

  if (selectedSquare === sqName) {
    // Clicked the same square again — deselect
    selectedSquare = null;
    requestRerender(roomId, socket);
    return;
  }

  if (clickedColor === myRole) {
    // Clicked a different piece of your own color — switch selection
    selectedSquare = sqName;
    requestRerender(roomId, socket);
    return;
  }

  // Attempt the move (auto-queen promotion for simplicity)
  const from = selectedSquare;
  const to = sqName;
  selectedSquare = null;
  socket.emit('chess:move', { roomId, from, to, promotion: 'q' });
}

function requestRerender(roomId, socket) {
  socket.emit('room:getState', { roomId });
}

// Show a brief alert if the server rejects our move
document.addEventListener('DOMContentLoaded', () => {
  // socket is defined globally in main.js, loaded before this file
});