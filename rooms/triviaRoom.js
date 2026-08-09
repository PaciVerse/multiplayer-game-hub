// rooms/triviaRoom.js
// Trivia rooms fetch real questions from the Open Trivia DB API
// (https://opentdb.com) and run host-controlled, timed rounds shared
// live by everyone in the room (2 players up to 6+). Supports optional
// team mode (combined team scoring) and answer-streak bonuses.

const QUESTION_DURATION_MS = 20000; // time allowed to answer each question
const REVEAL_DURATION_MS = 5000; // time spent showing the correct answer before advancing

function createInitialState(options = {}) {
  return {
    settings: { amount: 10, category: 'any', difficulty: 'any' },
    status: 'lobby', // lobby | question | reveal | finished
    questions: [], // [{ question, answers: [...], correctIndex, category, difficulty }]
    currentIndex: -1,
    questionEndsAt: null,
    answers: new Map(), // playerId -> { answerIndex, answeredAt }
    scores: new Map(), // playerId -> total score
    streaks: new Map(), // playerId -> current consecutive-correct streak
    lastRoundResults: null, // { [playerId]: { correct, pointsEarned, answerIndex, streak, streakBonus } }
    teamMode: false,
    teams: new Map(), // playerId -> 'A' | 'B'
    timerHandle: null
  };
}

function decodeHTMLEntities(text) {
  let result = text.replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)));
  result = result.replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

  const entities = {
    '&amp;': '&', '&quot;': '"', '&#039;': "'", '&apos;': "'",
    '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&hellip;': '…',
    '&rsquo;': '’', '&lsquo;': '‘', '&ldquo;': '“', '&rdquo;': '”',
    '&eacute;': 'é', '&egrave;': 'è', '&ecirc;': 'ê', '&uuml;': 'ü',
    '&ouml;': 'ö', '&auml;': 'ä', '&ntilde;': 'ñ', '&ccedil;': 'ç',
    '&deg;': '°', '&times;': '×', '&divide;': '÷',
    '&frac12;': '½', '&frac14;': '¼', '&frac34;': '¾'
  };
  Object.keys(entities).forEach((key) => {
    result = result.split(key).join(entities[key]);
  });
  return result;
}

function shuffle(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function fetchQuestions(settings) {
  const params = new URLSearchParams();
  params.set('amount', String(settings.amount));
  params.set('type', 'multiple');
  if (settings.category && settings.category !== 'any') {
    params.set('category', settings.category);
  }
  if (settings.difficulty && settings.difficulty !== 'any') {
    params.set('difficulty', settings.difficulty);
  }

  const url = `https://opentdb.com/api.php?${params.toString()}`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('Could not reach the trivia question service');
  }
  const data = await response.json();

  if (data.response_code !== 0 || !Array.isArray(data.results) || data.results.length === 0) {
    throw new Error('No questions available for that combination — try different settings');
  }

  return data.results.map((item) => {
    const correctAnswer = decodeHTMLEntities(item.correct_answer);
    const incorrect = item.incorrect_answers.map(decodeHTMLEntities);
    const shuffledAnswers = shuffle([correctAnswer, ...incorrect]);
    const correctIndex = shuffledAnswers.indexOf(correctAnswer);

    return {
      question: decodeHTMLEntities(item.question),
      answers: shuffledAnswers,
      correctIndex,
      category: decodeHTMLEntities(item.category || ''),
      difficulty: item.difficulty || 'medium'
    };
  });
}

// Assigns a team ('A' or 'B') to any player who doesn't already have one,
// balancing the two teams as evenly as possible.
function autoAssignTeams(state, players) {
  const counts = { A: 0, B: 0 };
  state.teams.forEach((team) => {
    if (team === 'A') counts.A++;
    else if (team === 'B') counts.B++;
  });

  players.forEach((p) => {
    if (!state.teams.has(p.playerId)) {
      const smaller = counts.A <= counts.B ? 'A' : 'B';
      state.teams.set(p.playerId, smaller);
      counts[smaller]++;
    }
  });
}

function setTeam(state, playerId, team) {
  if (team !== 'A' && team !== 'B') return { success: false, error: 'Invalid team' };
  state.teams.set(playerId, team);
  return { success: true };
}

async function startGame(state, settings, players) {
  try {
    const questions = await fetchQuestions(settings);
    state.settings = settings;
    state.questions = questions;
    state.currentIndex = -1;
    state.scores = new Map();
    state.streaks = new Map();
    state.lastRoundResults = null;
    state.teamMode = !!settings.teamMode;

    if (state.teamMode) {
      autoAssignTeams(state, players);
    } else {
      state.teams = new Map();
    }

    beginRound(state);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message || 'Failed to load trivia questions' };
  }
}

function beginRound(state) {
  state.currentIndex++;
  state.answers = new Map();
  state.lastRoundResults = null;

  if (state.currentIndex >= state.questions.length) {
    state.status = 'finished';
    return;
  }

  state.status = 'question';
  state.questionEndsAt = Date.now() + QUESTION_DURATION_MS;
}

function submitAnswer(state, playerId, answerIndex) {
  if (state.status !== 'question') {
    return { success: false, error: 'There is no active question right now' };
  }
  if (Date.now() > state.questionEndsAt) {
    return { success: false, error: 'Time is up for this question' };
  }
  if (state.answers.has(playerId)) {
    return { success: false, error: 'You already answered this question' };
  }

  const q = state.questions[state.currentIndex];
  if (typeof answerIndex !== 'number' || answerIndex < 0 || answerIndex >= q.answers.length) {
    return { success: false, error: 'Invalid answer' };
  }

  state.answers.set(playerId, { answerIndex, answeredAt: Date.now() });
  return { success: true };
}

// Streak bonus: every consecutive correct answer beyond the first adds a
// scaling bonus (capped) on top of the normal speed-based points.
function streakBonusFor(streak) {
  const extra = Math.max(0, streak - 1);
  return Math.min(extra, 5) * 50; // +50 per streak level beyond the first, capped at +250
}

function revealRound(state) {
  const q = state.questions[state.currentIndex];
  const roundStart = state.questionEndsAt - QUESTION_DURATION_MS;
  const results = {};

  for (const [playerId, ans] of state.answers.entries()) {
    const correct = ans.answerIndex === q.correctIndex;
    let points = 0;
    let streakBonus = 0;
    let newStreak = 0;

    if (correct) {
      const elapsed = ans.answeredAt - roundStart;
      const fractionLeft = Math.max(0, Math.min(1, 1 - elapsed / QUESTION_DURATION_MS));
      points = Math.round(500 + 500 * fractionLeft); // 500-1000 points based on speed

      newStreak = (state.streaks.get(playerId) || 0) + 1;
      streakBonus = streakBonusFor(newStreak);
      points += streakBonus;
    } else {
      newStreak = 0;
    }

    state.streaks.set(playerId, newStreak);
    results[playerId] = { correct, pointsEarned: points, answerIndex: ans.answerIndex, streak: newStreak, streakBonus };
    state.scores.set(playerId, (state.scores.get(playerId) || 0) + points);
  }

  // Anyone who didn't answer at all this round has their streak reset too.
  state.streaks.forEach((_, playerId) => {
    if (!state.answers.has(playerId)) {
      state.streaks.set(playerId, 0);
    }
  });

  state.lastRoundResults = results;
  state.status = 'reveal';
}

function isLastQuestion(state) {
  return state.currentIndex >= state.questions.length - 1;
}

function resetToLobby(state) {
  state.status = 'lobby';
  state.questions = [];
  state.currentIndex = -1;
  state.answers = new Map();
  state.scores = new Map();
  state.streaks = new Map();
  state.lastRoundResults = null;
  state.questionEndsAt = null;
  // Team assignments are intentionally kept so the host doesn't have to
  // re-assign teams for a "Play Again" round.
  if (state.timerHandle) {
    clearTimeout(state.timerHandle);
    state.timerHandle = null;
  }
}

function getPublicState(state, players) {
  const q =
    state.currentIndex >= 0 && state.currentIndex < state.questions.length
      ? state.questions[state.currentIndex]
      : null;

  const scoreboard = players
    .map((p) => ({
      playerId: p.playerId,
      name: p.name,
      score: state.scores.get(p.playerId) || 0,
      streak: state.streaks.get(p.playerId) || 0,
      team: state.teams.get(p.playerId) || null
    }))
    .sort((a, b) => b.score - a.score);

  let teamScoreboard = null;
  if (state.teamMode) {
    const totals = { A: 0, B: 0 };
    const members = { A: [], B: [] };
    scoreboard.forEach((entry) => {
      if (entry.team === 'A' || entry.team === 'B') {
        totals[entry.team] += entry.score;
        members[entry.team].push(entry.name);
      }
    });
    teamScoreboard = [
      { team: 'A', score: totals.A, members: members.A },
      { team: 'B', score: totals.B, members: members.B }
    ].sort((a, b) => b.score - a.score);
  }

  return {
    status: state.status,
    settings: state.settings,
    currentQuestionNumber: state.currentIndex + 1,
    totalQuestions: state.questions.length,
    question: q ? q.question : null,
    answers: q ? q.answers : [],
    category: q ? q.category : null,
    difficulty: q ? q.difficulty : null,
    questionEndsAt: state.status === 'question' ? state.questionEndsAt : null,
    questionDurationMs: QUESTION_DURATION_MS,
    answeredPlayerIds: Array.from(state.answers.keys()),
    correctIndex: (state.status === 'reveal' || state.status === 'finished') && q ? q.correctIndex : null,
    roundResults: state.status === 'reveal' ? state.lastRoundResults : null,
    scoreboard,
    teamMode: state.teamMode,
    teamScoreboard,
    teamAssignments: Object.fromEntries(state.teams)
  };
}

module.exports = {
  createInitialState,
  startGame,
  beginRound,
  submitAnswer,
  revealRound,
  isLastQuestion,
  resetToLobby,
  getPublicState,
  setTeam,
  QUESTION_DURATION_MS,
  REVEAL_DURATION_MS
};