// public/js/sounds.js
// Self-contained sound engine using the Web Audio API — no external audio
// files needed, so there's nothing to license or host. All sounds are
// synthesized tones/chords generated on the fly.

(function () {
  let audioCtx = null;
  let muted = localStorage.getItem('soundMuted') === 'true';

  function getContext() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      audioCtx = new AudioContextClass();
    }
    // Browsers suspend the context until a user gesture — resume on every
    // play attempt so sounds work right after the first click anywhere.
    if (audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    return audioCtx;
  }

  function playTone(freq, startOffset, duration, type, volume) {
    if (muted) return;
    const ctx = getContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;

    const startTime = ctx.currentTime + (startOffset || 0);
    const vol = typeof volume === 'number' ? volume : 0.2;

    gain.gain.setValueAtTime(0, startTime);
    gain.gain.linearRampToValueAtTime(vol, startTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  const Sounds = {
    isMuted() {
      return muted;
    },
    setMuted(value) {
      muted = !!value;
      localStorage.setItem('soundMuted', muted ? 'true' : 'false');
    },
    toggleMuted() {
      Sounds.setMuted(!muted);
      return muted;
    },

    // ----- Chess / Checkers -----
    move() {
      playTone(520, 0, 0.09, 'triangle', 0.18);
    },
    capture() {
      playTone(300, 0, 0.09, 'square', 0.16);
      playTone(180, 0.05, 0.12, 'square', 0.14);
    },
    check() {
      playTone(700, 0, 0.08, 'sawtooth', 0.15);
      playTone(880, 0.09, 0.12, 'sawtooth', 0.15);
    },
    gameOver() {
      // Descending resolution chord, feels conclusive either way.
      playTone(523.25, 0, 0.18, 'triangle', 0.18); // C5
      playTone(392.0, 0.12, 0.2, 'triangle', 0.16); // G4
      playTone(261.63, 0.24, 0.3, 'triangle', 0.16); // C4
    },

    // ----- Trivia -----
    correct() {
      playTone(523.25, 0, 0.1, 'triangle', 0.2); // C5
      playTone(659.25, 0.09, 0.1, 'triangle', 0.2); // E5
      playTone(783.99, 0.18, 0.18, 'triangle', 0.2); // G5
    },
    incorrect() {
      playTone(220, 0, 0.14, 'sawtooth', 0.16);
      playTone(196, 0.1, 0.2, 'sawtooth', 0.16);
    },
    tick() {
      playTone(880, 0, 0.04, 'square', 0.08);
    },
    click() {
      playTone(440, 0, 0.03, 'sine', 0.08);
    }
  };

  window.GameSounds = Sounds;

  // ----- Mute toggle button wiring -----
  function initMuteButton() {
    const btn = document.getElementById('muteToggleBtn');
    if (!btn) return;

    function render() {
      btn.textContent = Sounds.isMuted() ? '🔇' : '🔊';
      btn.setAttribute('aria-label', Sounds.isMuted() ? 'Unmute sound' : 'Mute sound');
    }

    render();
    btn.addEventListener('click', () => {
      Sounds.toggleMuted();
      render();
      if (!Sounds.isMuted()) Sounds.click();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMuteButton);
  } else {
    initMuteButton();
  }
})();