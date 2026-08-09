// public/js/checkers-client.js
// Rules enforcement lives entirely on the server now (international draughts
// is too complex to safely re-validate client-side). This file renders both
// the 2D fallback board and (default) the 3D board, and forwards clicks.

let checkersSelected = null; // { row, col } — used by the 2D board only
let checkersSoundTracker = { roomId: null, pieceCount: null, turn: null, winner: null };
let checkersViewMode = '3d'; // '3d' | '2d'
let checkers3DHandle = null;

function nameWithStatus(playerEntry, fallback) {
  if (!playerEntry) return fallback;
  return playerEntry.connected === false ? `${playerEntry.name} (disconnected)` : playerEntry.name;
}

function checkersRoleLabel(role) {
  return role === 'red' ? 'Red' : role === 'black' ? 'Black' : '';
}

function countCheckersPieces(board) {
  let count = 0;
  for (let r = 0; r < board.length; r++) {
    for (let c = 0; c < board[r].length; c++) {
      if (board[r][c]) count++;
    }
  }
  return count;
}

function playCheckersSoundsForNewState(roomId, game) {
  if (!window.GameSounds) return;
  const currentPieceCount = countCheckersPieces(game.board);

  if (checkersSoundTracker.roomId !== roomId) {
    checkersSoundTracker = {
      roomId,
      pieceCount: currentPieceCount,
      turn: game.turn,
      winner: game.winner
    };
    return;
  }

  const pieceCountDropped = currentPieceCount < checkersSoundTracker.pieceCount;
  const turnChanged = game.turn !== checkersSoundTracker.turn;
  const moveHappened = turnChanged || pieceCountDropped;

  if (moveHappened) {
    if (pieceCountDropped) {
      window.GameSounds.capture();
    } else {
      window.GameSounds.move();
    }
  }

  if (game.winner && !checkersSoundTracker.winner) {
    window.GameSounds.gameOver();
  }

  checkersSoundTracker.pieceCount = currentPieceCount;
  checkersSoundTracker.turn = game.turn;
  checkersSoundTracker.winner = game.winner;
}

window.renderCheckersRoom = function (payload, socket) {
  const { roomId, players, game } = payload;
  const myRole = window.currentRoom ? window.currentRoom.role : null;
  const flipped = myRole === 'red'; // red sees the board flipped so their pieces are at the bottom
  const isPlayer = myRole === 'red' || myRole === 'black';

  playCheckersSoundsForNewState(roomId, game);

  const redPlayer = players.find((p) => p.role === 'red');
  const blackPlayer = players.find((p) => p.role === 'black');
  document.getElementById('checkersRedName').textContent = nameWithStatus(redPlayer, 'waiting...');
  document.getElementById('checkersBlackName').textContent = nameWithStatus(blackPlayer, 'waiting...');
  document.getElementById('checkersYourRole').textContent = myRole === 'spectator' ? 'Spectator' : (myRole || '-');

  const statusEl = document.getElementById('checkersStatus');
  if (players.length < 2) {
    statusEl.textContent = 'Waiting for a second player to join...';
  } else if (game.winner) {
    if (game.resignedBy) {
      statusEl.textContent = `${checkersRoleLabel(game.winner)} wins — ${checkersRoleLabel(game.resignedBy)} resigned.`;
    } else {
      statusEl.textContent = `Game over — ${checkersRoleLabel(game.winner)} wins!`;
    }
  } else if (game.mustContinueFrom) {
    statusEl.textContent = `${checkersRoleLabel(game.turn)} must continue capturing with the same piece.`;
  } else {
    statusEl.textContent = `${checkersRoleLabel(game.turn)} to move.`;
  }

  // ---- View toggle (2D / 3D) ----
  const viewToggleBtn = document.getElementById('checkersViewToggleBtn');
  if (viewToggleBtn) {
    viewToggleBtn.textContent = checkersViewMode === '3d' ? '🔲 2D View' : '🧊 3D View';
    viewToggleBtn.onclick = () => {
      checkersViewMode = checkersViewMode === '3d' ? '2d' : '3d';
      socket.emit('room:getState', { roomId });
    };
  }

  // ---- Resign button ----
  const resignBtn = document.getElementById('checkersResignBtn');
  const canResign = isPlayer && !game.winner && players.length >= 2;
  resignBtn.classList.toggle('hidden', !isPlayer);
  resignBtn.disabled = !canResign;
  resignBtn.onclick = () => {
    if (resignBtn.disabled) return;
    if (confirm('Are you sure you want to resign this game?')) {
      socket.emit('checkers:resign', { roomId });
    }
  };

  // ---- Game over / rematch panel ----
  const gameOverPanel = document.getElementById('checkersGameOverPanel');
  const gameOverText = document.getElementById('checkersGameOverText');
  const rematchBtn = document.getElementById('checkersRematchBtn');

  if (game.winner && players.length >= 2) {
    gameOverPanel.classList.remove('hidden');
    gameOverText.textContent = statusEl.textContent;
    rematchBtn.classList.toggle('hidden', !isPlayer);
    rematchBtn.onclick = () => socket.emit('checkers:rematch', { roomId });
  } else {
    gameOverPanel.classList.add('hidden');
  }

  // ---- Board (2D or 3D) ----
  const boardEl = document.getElementById('checkersBoard');
  const container3D = document.getElementById('checkers3dContainer');

  if (checkersViewMode === '3d' && window.Checkers3D) {
    boardEl.classList.add('hidden');
    container3D.classList.remove('hidden');

    if (!checkers3DHandle) {
      checkers3DHandle = window.Checkers3D.mount(container3D);
    }
    window.Checkers3D.update(checkers3DHandle, payload, socket, roomId);
  } else {
    container3D.classList.add('hidden');
    boardEl.classList.remove('hidden');

    const validFromSquares = new Set(game.legalNextMoves.map((m) => `${m.from.row},${m.from.col}`));
    if (game.mustContinueFrom) {
      checkersSelected = { row: game.mustContinueFrom.row, col: game.mustContinueFrom.col };
    } else if (checkersSelected && !validFromSquares.has(`${checkersSelected.row},${checkersSelected.col}`)) {
      checkersSelected = null;
    }

    const isMyTurn = myRole === game.turn;
    const canInteract = isPlayer && isMyTurn && !game.winner;

    const destinations = checkersSelected
      ? game.legalNextMoves
          .filter((m) => m.from.row === checkersSelected.row && m.from.col === checkersSelected.col)
          .map((m) => m.to)
      : [];

    boardEl.innerHTML = '';

    for (let row = 0; row < 10; row++) {
      for (let col = 0; col < 10; col++) {
        const displayRow = flipped ? 9 - row : row;
        const displayCol = flipped ? 9 - col : col;
        const piece = game.board[displayRow][displayCol];

        const squareEl = document.createElement('div');
        const isLight = (row + col) % 2 === 0;
        squareEl.className = `checkers-square ${isLight ? 'light' : 'dark'}`;

        if (piece) {
          const pieceEl = document.createElement('div');
          pieceEl.className = `checkers-piece piece-${piece.color}`;
          if (piece.king) {
            const crown = document.createElement('span');
            crown.className = 'king-mark';
            crown.textContent = '♛';
            pieceEl.appendChild(crown);
          }
          squareEl.appendChild(pieceEl);
        }

        const isSelected = checkersSelected && checkersSelected.row === displayRow && checkersSelected.col === displayCol;
        const isValidDest = destinations.some((d) => d.row === displayRow && d.col === displayCol);
        const isSelectableFrom = canInteract && validFromSquares.has(`${displayRow},${displayCol}`);

        if (isSelected) squareEl.classList.add('selected');
        if (isValidDest) squareEl.classList.add('valid-destination');
        if (isSelectableFrom || isValidDest) squareEl.classList.add('selectable-piece');

        squareEl.addEventListener('click', () => {
          handleCheckersClick(displayRow, displayCol, canInteract, isSelectableFrom, isValidDest, roomId, socket, game);
        });

        boardEl.appendChild(squareEl);
      }
    }
  }
};

function handleCheckersClick(row, col, canInteract, isSelectableFrom, isValidDest, roomId, socket, game) {
  if (!canInteract) return;

  if (!checkersSelected) {
    if (isSelectableFrom) {
      checkersSelected = { row, col };
      socket.emit('room:getState', { roomId });
    }
    return;
  }

  if (checkersSelected.row === row && checkersSelected.col === col) {
    if (!game.mustContinueFrom) {
      checkersSelected = null;
      socket.emit('room:getState', { roomId });
    }
    return;
  }

  if (isValidDest) {
    const from = { row: checkersSelected.row, col: checkersSelected.col };
    socket.emit('checkers:move', { roomId, from, to: { row, col } });
    return;
  }

  if (isSelectableFrom && !game.mustContinueFrom) {
    checkersSelected = { row, col };
    socket.emit('room:getState', { roomId });
  }
}