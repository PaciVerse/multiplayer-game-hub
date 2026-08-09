// public/js/chess-client.js

const PIECE_SYMBOLS = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟'
};

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

let selectedSquare = null; // e.g. "e2" (used by the 2D board only)
let chessSoundTracker = { roomId: null, historyLength: 0, wasCheck: false, wasGameOver: false };
let chessViewMode = '3d'; // '3d' | '2d' — defaults to 3D, one click falls back to 2D
let chess3DHandle = null;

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

function nameWithStatus(playerEntry, fallback) {
  if (!playerEntry) return fallback;
  return playerEntry.connected === false ? `${playerEntry.name} (disconnected)` : playerEntry.name;
}

function roleLabel(role) {
  return role === 'white' ? 'White' : role === 'black' ? 'Black' : '';
}

function playChessSoundsForNewState(roomId, game) {
  if (!window.GameSounds) return;

  if (chessSoundTracker.roomId !== roomId) {
    chessSoundTracker = {
      roomId,
      historyLength: game.history.length,
      wasCheck: game.isCheck,
      wasGameOver: game.isGameOver
    };
    return;
  }

  const newMoveHappened = game.history.length > chessSoundTracker.historyLength;
  if (newMoveHappened) {
    const lastMove = game.history[game.history.length - 1] || '';
    if (lastMove.includes('x')) {
      window.GameSounds.capture();
    } else {
      window.GameSounds.move();
    }
  }

  if (game.isGameOver && !chessSoundTracker.wasGameOver) {
    window.GameSounds.gameOver();
  } else if (game.isCheck && !chessSoundTracker.wasCheck && !game.isGameOver) {
    window.GameSounds.check();
  }

  chessSoundTracker.historyLength = game.history.length;
  chessSoundTracker.wasCheck = game.isCheck;
  chessSoundTracker.wasGameOver = game.isGameOver;
}

window.renderChessRoom = function (payload, socket) {
  const { roomId, players, game } = payload;
  const myRole = window.currentRoom ? window.currentRoom.role : null;
  const flipped = myRole === 'black';
  const isPlayer = myRole === 'white' || myRole === 'black';

  playChessSoundsForNewState(roomId, game);

  const whitePlayer = players.find((p) => p.role === 'white');
  const blackPlayer = players.find((p) => p.role === 'black');
  document.getElementById('chessWhiteName').textContent = nameWithStatus(whitePlayer, 'waiting...');
  document.getElementById('chessBlackName').textContent = nameWithStatus(blackPlayer, 'waiting...');
  document.getElementById('chessYourRole').textContent = myRole === 'spectator' ? 'Spectator' : (myRole || '-');

  const statusEl = document.getElementById('chessStatus');
  if (players.length < 2) {
    statusEl.textContent = 'Waiting for a second player to join...';
  } else if (game.isGameOver) {
    if (game.gameOverReason === 'resignation') {
      statusEl.textContent = `${roleLabel(game.winnerRole)} wins — ${roleLabel(game.resignedBy)} resigned.`;
    } else if (game.gameOverReason === 'draw-agreed') {
      statusEl.textContent = 'Draw agreed.';
    } else if (game.gameOverReason === 'checkmate') {
      statusEl.textContent = `Checkmate! ${roleLabel(game.winnerRole)} wins.`;
    } else if (game.gameOverReason === 'stalemate') {
      statusEl.textContent = 'Stalemate — the game is a draw.';
    } else {
      statusEl.textContent = 'The game is a draw.';
    }
  } else if (game.isCheck) {
    statusEl.textContent = `${game.turn === 'w' ? 'White' : 'Black'} is in check. ${game.turn === 'w' ? 'White' : 'Black'} to move.`;
  } else {
    statusEl.textContent = `${game.turn === 'w' ? 'White' : 'Black'} to move.`;
  }

  // ---- Resign / offer draw buttons ----
  const resignBtn = document.getElementById('chessResignBtn');
  const offerDrawBtn = document.getElementById('chessOfferDrawBtn');
  const canUseGameControls = isPlayer && !game.isGameOver && players.length >= 2;

  resignBtn.classList.toggle('hidden', !isPlayer);
  offerDrawBtn.classList.toggle('hidden', !isPlayer);
  resignBtn.disabled = !canUseGameControls;
  offerDrawBtn.disabled = !canUseGameControls || game.drawOfferBy === myRole;
  offerDrawBtn.textContent = game.drawOfferBy === myRole ? 'Draw Offered...' : 'Offer Draw';

  resignBtn.onclick = () => {
    if (resignBtn.disabled) return;
    if (confirm('Are you sure you want to resign this game?')) {
      socket.emit('chess:resign', { roomId });
    }
  };

  offerDrawBtn.onclick = () => {
    if (offerDrawBtn.disabled) return;
    socket.emit('chess:offerDraw', { roomId });
  };

  // ---- View toggle (2D / 3D) ----
  const viewToggleBtn = document.getElementById('chessViewToggleBtn');
  if (viewToggleBtn) {
    viewToggleBtn.textContent = chessViewMode === '3d' ? '🔲 2D View' : '🧊 3D View';
    viewToggleBtn.onclick = () => {
      chessViewMode = chessViewMode === '3d' ? '2d' : '3d';
      socket.emit('room:getState', { roomId });
    };
  }

  // ---- Draw offer banner ----
  const banner = document.getElementById('chessDrawBanner');
  const bannerText = document.getElementById('chessDrawBannerText');
  const acceptDrawBtn = document.getElementById('chessAcceptDrawBtn');
  const declineDrawBtn = document.getElementById('chessDeclineDrawBtn');

  if (game.drawOfferBy && !game.isGameOver) {
    banner.classList.remove('hidden');
    if (game.drawOfferBy === myRole) {
      bannerText.textContent = 'Draw offer sent — waiting for your opponent to respond.';
      acceptDrawBtn.classList.add('hidden');
      declineDrawBtn.classList.add('hidden');
    } else if (isPlayer) {
      bannerText.textContent = `${roleLabel(game.drawOfferBy)} has offered a draw.`;
      acceptDrawBtn.classList.remove('hidden');
      declineDrawBtn.classList.remove('hidden');
    } else {
      bannerText.textContent = `${roleLabel(game.drawOfferBy)} has offered a draw.`;
      acceptDrawBtn.classList.add('hidden');
      declineDrawBtn.classList.add('hidden');
    }
  } else {
    banner.classList.add('hidden');
  }

  acceptDrawBtn.onclick = () => socket.emit('chess:respondDraw', { roomId, accept: true });
  declineDrawBtn.onclick = () => socket.emit('chess:respondDraw', { roomId, accept: false });

  // ---- Game over / rematch panel ----
  const gameOverPanel = document.getElementById('chessGameOverPanel');
  const gameOverText = document.getElementById('chessGameOverText');
  const rematchBtn = document.getElementById('chessRematchBtn');

  if (game.isGameOver && players.length >= 2) {
    gameOverPanel.classList.remove('hidden');
    gameOverText.textContent = statusEl.textContent;
    rematchBtn.classList.toggle('hidden', !isPlayer);
    rematchBtn.onclick = () => socket.emit('chess:rematch', { roomId });
  } else {
    gameOverPanel.classList.add('hidden');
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

  // ---- Board (2D or 3D) ----
  const boardEl = document.getElementById('chessBoard');
  const container3D = document.getElementById('chess3dContainer');

  if (chessViewMode === '3d' && window.Chess3D) {
    boardEl.classList.add('hidden');
    container3D.classList.remove('hidden');

    if (!chess3DHandle) {
      chess3DHandle = window.Chess3D.mount(container3D);
    }
    window.Chess3D.update(chess3DHandle, payload, socket, roomId);
  } else {
    container3D.classList.add('hidden');
    boardEl.classList.remove('hidden');

    const board = parseFenBoard(game.fen);
    boardEl.innerHTML = '';

    const isMyTurn = (myRole === 'white' && game.turn === 'w') || (myRole === 'black' && game.turn === 'b');
    const canInteract = isPlayer && isMyTurn && !game.isGameOver;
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

        if (canInteract) squareEl.classList.add('selectable');
        if (selectedSquare === sqName) squareEl.classList.add('selected');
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
  }
};

function handleSquareClick(sqName, pieceChar, canInteract, myRole, roomId, socket) {
  if (!canInteract) return;

  const clickedColor = pieceColor(pieceChar);

  if (!selectedSquare) {
    if (clickedColor === myRole) {
      selectedSquare = sqName;
      requestRerender(roomId, socket);
    }
    return;
  }

  if (selectedSquare === sqName) {
    selectedSquare = null;
    requestRerender(roomId, socket);
    return;
  }

  if (clickedColor === myRole) {
    selectedSquare = sqName;
    requestRerender(roomId, socket);
    return;
  }

  const from = selectedSquare;
  const to = sqName;
  selectedSquare = null;
  socket.emit('chess:move', { roomId, from, to, promotion: 'q' });
}

function requestRerender(roomId, socket) {
  socket.emit('room:getState', { roomId });
}