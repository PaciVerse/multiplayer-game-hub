// public/js/checkers-client.js
// Rules enforcement lives entirely on the server now (international draughts
// is too complex to safely re-validate client-side). This file only renders
// the board and the server-provided legalNextMoves, and forwards clicks.

let checkersSelected = null; // { row, col }

function nameWithStatus(playerEntry, fallback) {
  if (!playerEntry) return fallback;
  return playerEntry.connected === false ? `${playerEntry.name} (disconnected)` : playerEntry.name;
}

function checkersRoleLabel(role) {
  return role === 'red' ? 'Red' : role === 'black' ? 'Black' : '';
}

window.renderCheckersRoom = function (payload, socket) {
  const { roomId, players, game } = payload;
  const myRole = window.currentRoom ? window.currentRoom.role : null;
  const flipped = myRole === 'red'; // red sees the board flipped so their pieces are at the bottom
  const isPlayer = myRole === 'red' || myRole === 'black';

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

  const boardEl = document.getElementById('checkersBoard');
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