// rooms/triviaRoom.js
// Trivia rooms fetch real questions from the Open Trivia DB API
// (https://opentdb.com) and run host-controlled, timed rounds shared
// live by everyone in the room (2 players up to 6+).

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
    lastRoundResults: null, // { [playerId]: { correct, pointsEarned, answerIndex } }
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

async function startGame(state, settings) {
  try {
    const questions = await fetchQuestions(settings);
    state.settings = settings;
    state.questions = questions;
    state.currentIndex = -1;
    state.scores = new Map();
    state.lastRoundResults = null;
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

function revealRound(state) {
  const q = state.questions[state.currentIndex];
  const roundStart = state.questionEndsAt - QUESTION_DURATION_MS;
  const results = {};

  for (const [playerId, ans] of state.answers.entries()) {
    const correct = ans.answerIndex === q.correctIndex;
    let points = 0;
    if (correct) {
      const elapsed = ans.answeredAt - roundStart;
      const fractionLeft = Math.max(0, Math.min(1, 1 - elapsed / QUESTION_DURATION_MS));
      points = Math.round(500 + 500 * fractionLeft); // 500-1000 points based on speed
    }
    results[playerId] = { correct, pointsEarned: points, answerIndex: ans.answerIndex };
    state.scores.set(playerId, (state.scores.get(playerId) || 0) + points);
  }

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
  state.lastRoundResults = null;
  state.questionEndsAt = null;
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
      score: state.scores.get(p.playerId) || 0
    }))
    .sort((a, b) => b.score - a.score);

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
    scoreboard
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
  QUESTION_DURATION_MS,
  REVEAL_DURATION_MS
};