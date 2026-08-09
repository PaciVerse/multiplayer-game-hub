// public/js/trivia-client.js

let triviaAnsweredThisQuestion = null; // { qNum, answerIndex }
let triviaTimerInterval = null;

// Tracks per-room sound state so correct/incorrect only plays once per
// reveal, and the countdown tick only plays once per second.
let triviaSoundTracker = { roomId: null, lastRevealQNum: null, lastTickSecond: null };

const ANSWER_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

const CATEGORY_ICONS = [
  { match: /general knowledge/i, icon: '🧠' },
  { match: /science: computers|computers/i, icon: '💻' },
  { match: /science|nature/i, icon: '🔬' },
  { match: /sport/i, icon: '🏆' },
  { match: /geography/i, icon: '🌍' },
  { match: /history/i, icon: '📜' },
  { match: /film/i, icon: '🎬' },
  { match: /music/i, icon: '🎵' },
  { match: /video game/i, icon: '🎮' },
  { match: /animal/i, icon: '🐾' },
  { match: /art/i, icon: '🎨' },
  { match: /mythology/i, icon: '⚡' },
  { match: /book|literature/i, icon: '📚' },
  { match: /politic/i, icon: '🏛️' },
  { match: /celebrit/i, icon: '⭐' },
  { match: /vehicle/i, icon: '🚗' }
];

function iconForCategory(categoryText) {
  if (!categoryText) return '❓';
  const found = CATEGORY_ICONS.find((entry) => entry.match.test(categoryText));
  return found ? found.icon : '❓';
}

function initialsFor(name) {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

const AVATAR_PALETTE = ['#3b82f6', '#ef4444', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

function colorForPlayerId(playerId) {
  let hash = 0;
  for (let i = 0; i < playerId.length; i++) hash = (hash * 31 + playerId.charCodeAt(i)) >>> 0;
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

// Handle being removed from a room by the host — bounce back to the lobby.
if (typeof socket !== 'undefined') {
  socket.on('room:kicked', () => {
    alert('The host has removed you from this room.');
    window.currentRoom = null;
    if (window.resetChatPanel) window.resetChatPanel();
    const allViews = ['nameEntry', 'lobbyPanel', 'chessPanel', 'checkersPanel', 'triviaPanel'];
    allViews.forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', id !== 'lobbyPanel');
    });
    const homePanel = document.getElementById('homePanel');
    if (homePanel) homePanel.classList.add('home-hidden');
  });
}

window.renderTriviaRoom = function (payload, socket) {
  const { roomId, game, hostId, players, spectators } = payload;
  const myPlayerId = window.myPlayerId;
  const isHost = hostId === myPlayerId;

  if (triviaSoundTracker.roomId !== roomId) {
    triviaSoundTracker = { roomId, lastRevealQNum: null, lastTickSecond: null };
  }

  if (!triviaAnsweredThisQuestion || triviaAnsweredThisQuestion.qNum !== game.currentQuestionNumber) {
    triviaAnsweredThisQuestion = null;
  }

  const statusEl = document.getElementById('triviaStatus');
  if (game.status === 'lobby') {
    statusEl.textContent = isHost
      ? 'Choose your settings, then press Start whenever everyone has joined.'
      : 'Waiting for the host to start the game...';
  } else if (game.status === 'question') {
    statusEl.textContent = 'Answer before the timer runs out!';
  } else if (game.status === 'reveal') {
    statusEl.textContent = 'Here are the results for this question...';
  } else if (game.status === 'finished') {
    statusEl.textContent = 'Game over — final results below.';
  }

  const settingsEl = document.getElementById('triviaSettings');
  const waitingEl = document.getElementById('triviaWaiting');
  const questionAreaEl = document.getElementById('triviaQuestionArea');
  const finishedEl = document.getElementById('triviaFinished');

  settingsEl.classList.add('hidden');
  waitingEl.classList.add('hidden');
  questionAreaEl.classList.add('hidden');
  finishedEl.classList.add('hidden');
  clearInterval(triviaTimerInterval);

  const teamModeCheckbox = document.getElementById('triviaTeamModeCheckbox');
  const teamModeEnabled = teamModeCheckbox ? teamModeCheckbox.checked : false;

  if (game.status === 'lobby') {
    if (isHost) {
      settingsEl.classList.remove('hidden');
      renderJoinedList('triviaJoinedListHost', players, spectators, myPlayerId, {
        socket,
        roomId,
        isHost: true,
        showKick: true,
        showTeamPicker: teamModeEnabled,
        teamAssignments: game.teamAssignments || {}
      });
    } else {
      waitingEl.classList.remove('hidden');
      renderJoinedList('triviaJoinedListWaiting', players, spectators, myPlayerId, {
        socket,
        roomId,
        isHost: false,
        showKick: false,
        showTeamPicker: false,
        teamAssignments: game.teamAssignments || {}
      });
    }
  } else if (game.status === 'question' || game.status === 'reveal') {
    questionAreaEl.classList.remove('hidden');
    renderQuestion(game, roomId, socket, myPlayerId);
  } else if (game.status === 'finished') {
    finishedEl.classList.remove('hidden');
    renderFinalBoard(game);
    const playAgainBtn = document.getElementById('triviaPlayAgainBtn');
    playAgainBtn.classList.toggle('hidden', !isHost);
  }

  renderScoreboard(game, myPlayerId);

  document.getElementById('triviaStartBtn').onclick = () => {
    const category = document.getElementById('triviaCategory').value;
    const difficulty = document.getElementById('triviaDifficulty').value;
    const amount = document.getElementById('triviaAmount').value;
    const teamMode = teamModeCheckbox ? teamModeCheckbox.checked : false;
    socket.emit('trivia:start', { roomId, category, difficulty, amount, teamMode });
  };

  document.getElementById('triviaPlayAgainBtn').onclick = () => {
    socket.emit('trivia:reset', { roomId });
  };
};

function renderJoinedList(containerId, players, spectators, myPlayerId, opts) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = '';

  const allPeople = [
    ...players.map((p) => ({ ...p, isSpectator: false })),
    ...spectators.map((s) => ({ ...s, isSpectator: true }))
  ];

  if (allPeople.length === 0) {
    el.innerHTML = '<li class="empty-msg">No one has joined yet.</li>';
    return;
  }

  allPeople.forEach((person) => {
    const li = document.createElement('li');
    li.className = 'trivia-person-row';

    const avatar = document.createElement('span');
    avatar.className = 'trivia-avatar';
    avatar.style.background = colorForPlayerId(person.playerId);
    avatar.textContent = initialsFor(person.name);
    li.appendChild(avatar);

    const label = document.createElement('span');
    label.className = 'trivia-person-label';
    let text = person.name;
    if (person.connected === false) text += ' (disconnected)';
    if (person.isSpectator) text += ' — spectator';
    if (person.playerId === myPlayerId) text += ' (you)';
    if (person.playerId === (opts.hostId || null)) text += ' 👑';
    label.textContent = text;
    li.appendChild(label);

    if (person.playerId === myPlayerId) li.classList.add('me');

    // ---- Team picker (host only, team mode enabled, pre-game) ----
    if (opts.showTeamPicker && !person.isSpectator) {
      const currentTeam = opts.teamAssignments[person.playerId] || 'A';
      const select = document.createElement('select');
      select.className = 'trivia-team-select';
      ['A', 'B'].forEach((team) => {
        const option = document.createElement('option');
        option.value = team;
        option.textContent = `Team ${team}`;
        if (team === currentTeam) option.selected = true;
        select.appendChild(option);
      });
      select.addEventListener('change', () => {
        opts.socket.emit('trivia:setTeam', { roomId: opts.roomId, targetPlayerId: person.playerId, team: select.value });
      });
      li.appendChild(select);
    }

    // ---- Kick button (host only, pre-game, not on self) ----
    if (opts.showKick && opts.isHost && person.playerId !== myPlayerId) {
      const kickBtn = document.createElement('button');
      kickBtn.className = 'trivia-kick-btn';
      kickBtn.textContent = '✕ Remove';
      kickBtn.addEventListener('click', () => {
        if (confirm(`Remove ${person.name} from this room?`)) {
          opts.socket.emit('trivia:kick', { roomId: opts.roomId, targetPlayerId: person.playerId });
        }
      });
      li.appendChild(kickBtn);
    }

    el.appendChild(li);
  });
}

function renderQuestion(game, roomId, socket, myPlayerId) {
  document.getElementById('triviaQNum').textContent = game.currentQuestionNumber;
  document.getElementById('triviaQTotal').textContent = game.totalQuestions;
  document.getElementById('triviaQuestionText').textContent = game.question;

  const categoryBadge = document.getElementById('triviaCategoryBadge');
  categoryBadge.textContent = `${iconForCategory(game.category)} ${game.category || 'General'}`;

  const difficultyBadge = document.getElementById('triviaDifficultyBadge');
  const diff = (game.difficulty || 'medium').toLowerCase();
  difficultyBadge.textContent = diff.charAt(0).toUpperCase() + diff.slice(1);
  difficultyBadge.className = `trivia-difficulty-badge diff-${diff}`;

  const answersEl = document.getElementById('triviaAnswers');
  answersEl.innerHTML = '';

  const alreadyAnswered = !!triviaAnsweredThisQuestion;
  const myChosenIndex = triviaAnsweredThisQuestion ? triviaAnsweredThisQuestion.answerIndex : null;

  if (
    game.status === 'reveal' &&
    triviaSoundTracker.lastRevealQNum !== game.currentQuestionNumber &&
    window.GameSounds
  ) {
    triviaSoundTracker.lastRevealQNum = game.currentQuestionNumber;
    const mine = game.roundResults ? game.roundResults[myPlayerId] : null;
    if (mine) {
      if (mine.correct) window.GameSounds.correct();
      else window.GameSounds.incorrect();
    }
  }

  game.answers.forEach((answerText, idx) => {
    const btn = document.createElement('button');
    btn.className = 'trivia-answer-btn';

    const letter = document.createElement('span');
    letter.className = 'trivia-answer-letter';
    letter.textContent = ANSWER_LETTERS[idx] || '?';
    btn.appendChild(letter);

    const text = document.createElement('span');
    text.className = 'trivia-answer-text';
    text.textContent = answerText;
    btn.appendChild(text);

    const icon = document.createElement('span');
    icon.className = 'trivia-answer-icon';
    btn.appendChild(icon);

    if (game.status === 'reveal') {
      if (idx === game.correctIndex) {
        btn.classList.add('correct');
        icon.textContent = '✔';
      } else if (idx === myChosenIndex) {
        btn.classList.add('incorrect');
        icon.textContent = '✕';
      }
      btn.disabled = true;
    } else {
      if (idx === myChosenIndex) btn.classList.add('selected');
      btn.disabled = alreadyAnswered;
      btn.addEventListener('click', () => {
        if (alreadyAnswered) return;
        triviaAnsweredThisQuestion = { qNum: game.currentQuestionNumber, answerIndex: idx };
        socket.emit('trivia:answer', { roomId, answerIndex: idx });
        Array.from(answersEl.children).forEach((b) => (b.disabled = true));
        btn.classList.add('selected');
        if (window.GameSounds) window.GameSounds.click();
      });
    }

    answersEl.appendChild(btn);
  });

  const answeredCountEl = document.getElementById('triviaAnsweredCount');
  answeredCountEl.textContent = `${game.answeredPlayerIds.length} player(s) have answered`;

  if (game.status === 'reveal' && game.roundResults && game.roundResults[myPlayerId]) {
    const mine = game.roundResults[myPlayerId];
    if (mine.correct) {
      let text = ` — Correct! +${mine.pointsEarned} points`;
      if (mine.streak > 1) text += ` (🔥 ${mine.streak} streak, +${mine.streakBonus} bonus)`;
      answeredCountEl.textContent += text;
    } else {
      answeredCountEl.textContent += ' — Incorrect';
    }
  }

  const fillEl = document.getElementById('triviaTimerFill');
  const numberEl = document.getElementById('triviaTimerNumber');

  if (game.status === 'question' && game.questionEndsAt) {
    const totalDuration = game.questionDurationMs || 20000;
    const update = () => {
      const remaining = Math.max(0, game.questionEndsAt - Date.now());
      const pct = Math.max(0, Math.min(100, (remaining / totalDuration) * 100));
      fillEl.style.width = pct + '%';
      const secondsLeft = Math.ceil(remaining / 1000);
      numberEl.textContent = secondsLeft;
      numberEl.classList.toggle('urgent', remaining < 5000);

      if (
        remaining > 0 &&
        remaining <= 5000 &&
        triviaSoundTracker.lastTickSecond !== secondsLeft &&
        window.GameSounds
      ) {
        triviaSoundTracker.lastTickSecond = secondsLeft;
        window.GameSounds.tick();
      }

      if (remaining <= 0) clearInterval(triviaTimerInterval);
    };
    update();
    triviaTimerInterval = setInterval(update, 200);
  } else {
    fillEl.style.width = '0%';
    numberEl.textContent = '';
    triviaSoundTracker.lastTickSecond = null;
  }
}

function renderScoreboard(game, myPlayerId) {
  const el = document.getElementById('triviaScoreboard');
  el.innerHTML = '';

  if (game.teamMode && game.teamScoreboard) {
    game.teamScoreboard.forEach((teamEntry) => {
      const li = document.createElement('li');
      li.className = `trivia-team-row team-${teamEntry.team}`;
      li.innerHTML = `
        <span class="trivia-team-name">Team ${teamEntry.team}</span>
        <span class="trivia-team-members">${teamEntry.members.join(', ') || 'no players'}</span>
        <span class="trivia-team-score">${teamEntry.score}</span>
      `;
      el.appendChild(li);
    });
    return;
  }

  game.scoreboard.forEach((entry, idx) => {
    const li = document.createElement('li');
    li.className = 'trivia-score-row';

    const rank = document.createElement('span');
    rank.className = 'trivia-score-rank';
    rank.textContent = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}`;
    li.appendChild(rank);

    const avatar = document.createElement('span');
    avatar.className = 'trivia-avatar small';
    avatar.style.background = colorForPlayerId(entry.playerId);
    avatar.textContent = initialsFor(entry.name);
    li.appendChild(avatar);

    const name = document.createElement('span');
    name.className = 'trivia-score-name';
    name.textContent = entry.name + (entry.streak > 1 ? ` 🔥${entry.streak}` : '');
    li.appendChild(name);

    const score = document.createElement('span');
    score.className = 'trivia-score-value';
    score.textContent = entry.score;
    li.appendChild(score);

    if (entry.playerId === myPlayerId) li.classList.add('me');
    el.appendChild(li);
  });
}

function renderFinalBoard(game) {
  const podiumEl = document.getElementById('triviaPodium');
  const listEl = document.getElementById('triviaFinalBoard');
  podiumEl.innerHTML = '';
  listEl.innerHTML = '';

  if (game.teamMode && game.teamScoreboard) {
    game.teamScoreboard.forEach((teamEntry, idx) => {
      const div = document.createElement('div');
      div.className = 'trivia-final-row';
      div.textContent = `${idx + 1}. Team ${teamEntry.team} — ${teamEntry.score} points (${teamEntry.members.join(', ')})`;
      listEl.appendChild(div);
    });
    return;
  }

  const top3 = game.scoreboard.slice(0, 3);
  const podiumOrder = [1, 0, 2];
  const heights = { 0: 110, 1: 80, 2: 60 };
  const medals = { 0: '🥇', 1: '🥈', 2: '🥉' };

  podiumOrder.forEach((rankIdx) => {
    const entry = top3[rankIdx];
    if (!entry) return;
    const col = document.createElement('div');
    col.className = `trivia-podium-col place-${rankIdx + 1}`;

    const avatar = document.createElement('span');
    avatar.className = 'trivia-avatar';
    avatar.style.background = colorForPlayerId(entry.playerId);
    avatar.textContent = initialsFor(entry.name);
    col.appendChild(avatar);

    const name = document.createElement('div');
    name.className = 'trivia-podium-name';
    name.textContent = entry.name;
    col.appendChild(name);

    const score = document.createElement('div');
    score.className = 'trivia-podium-score';
    score.textContent = `${entry.score} pts`;
    col.appendChild(score);

    const bar = document.createElement('div');
    bar.className = 'trivia-podium-bar';
    bar.style.height = heights[rankIdx] + 'px';
    bar.textContent = medals[rankIdx];
    col.appendChild(bar);

    podiumEl.appendChild(col);
  });

  game.scoreboard.forEach((entry, idx) => {
    const div = document.createElement('div');
    div.className = 'trivia-final-row';
    div.textContent = `${idx + 1}. ${entry.name} — ${entry.score} points`;
    listEl.appendChild(div);
  });
}