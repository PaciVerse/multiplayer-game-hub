// public/js/chat-client.js
// One shared chat widget used by chess, checkers, and trivia rooms alike.
// It only cares about window.currentRoom (set by main.js) and whichever
// game-state payloads flow through room:state / chat:message.

(function () {
  let currentChatRoomId = null;
  let messages = [];

  function getEls() {
    return {
      panel: document.getElementById('roomChatPanel'),
      messagesEl: document.getElementById('roomChatMessages'),
      input: document.getElementById('roomChatInput'),
      sendBtn: document.getElementById('roomChatSendBtn'),
      toggleBtn: document.getElementById('roomChatToggleBtn')
    };
  }

  function formatTime(timestamp) {
    const d = new Date(timestamp);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function renderMessages() {
    const { messagesEl } = getEls();
    if (!messagesEl) return;

    const myPlayerId = window.myPlayerId;
    const wasScrolledToBottom =
      messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 40;

    messagesEl.innerHTML = '';

    if (messages.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'chat-empty-msg';
      empty.textContent = 'No messages yet — say hi!';
      messagesEl.appendChild(empty);
      return;
    }

    messages.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'chat-message-row';
      if (entry.playerId === myPlayerId) row.classList.add('mine');

      const meta = document.createElement('div');
      meta.className = 'chat-message-meta';
      meta.textContent = `${entry.name} · ${formatTime(entry.timestamp)}`;
      row.appendChild(meta);

      const bubble = document.createElement('div');
      bubble.className = 'chat-message-bubble';
      bubble.textContent = entry.message;
      row.appendChild(bubble);

      messagesEl.appendChild(row);
    });

    if (wasScrolledToBottom) {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
  }

  function sendCurrentInput(socket) {
    const { input } = getEls();
    if (!input || !currentChatRoomId) return;
    const text = input.value.trim();
    if (!text) return;
    socket.emit('chat:send', { roomId: currentChatRoomId, message: text });
    input.value = '';
  }

  function setupOnce(socket) {
    const { sendBtn, input, toggleBtn, panel } = getEls();

    if (sendBtn) {
      sendBtn.addEventListener('click', () => sendCurrentInput(socket));
    }
    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          sendCurrentInput(socket);
        }
      });
    }
    if (toggleBtn && panel) {
      toggleBtn.addEventListener('click', () => {
        panel.classList.toggle('chat-collapsed');
        toggleBtn.textContent = panel.classList.contains('chat-collapsed') ? '💬 Show Chat' : '💬 Hide Chat';
      });
    }

    socket.on('chat:message', ({ roomId, entry }) => {
      if (roomId !== currentChatRoomId) return;
      messages.push(entry);
      if (messages.length > 50) messages = messages.slice(-50);
      renderMessages();

      if (entry.playerId !== window.myPlayerId && window.GameSounds && window.GameSounds.click) {
        window.GameSounds.click();
      }
    });

    // room:state carries the full chat history — this is what lets a
    // reconnecting or newly-joining player see everything that happened
    // before they arrived.
    socket.on('room:state', (payload) => {
      if (!payload.roomId) return;
      if (payload.roomId !== currentChatRoomId) {
        currentChatRoomId = payload.roomId;
        messages = Array.isArray(payload.chat) ? payload.chat.slice(-50) : [];
        renderMessages();
        return;
      }
      if (Array.isArray(payload.chat)) {
        messages = payload.chat.slice(-50);
        renderMessages();
      }
    });
  }

  function waitForSocketThenInit() {
    // main.js defines a module-scope `socket` — this file loads after it,
    // but we still guard in case load order ever changes.
    if (typeof socket === 'undefined') {
      setTimeout(waitForSocketThenInit, 50);
      return;
    }
    setupOnce(socket);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', waitForSocketThenInit);
  } else {
    waitForSocketThenInit();
  }

  // Exposed so main.js can reset the chat panel when leaving a room.
  window.resetChatPanel = function () {
    currentChatRoomId = null;
    messages = [];
    renderMessages();
  };
})();