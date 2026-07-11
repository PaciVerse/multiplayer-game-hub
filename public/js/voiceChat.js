(function () {
  class VoiceChat {
    constructor() {
      this.socket = null;
      this.room = null;
      this.localStream = null;
      this.peerConnections = new Map();
      this.remoteAudioElements = new Map();
      this.remoteParticipants = new Map();
      this.isJoined = false;
      this.isMuted = false;
      this.connectionStatus = 'Disconnected';
      this.initialized = false;
      this.boundOnBeforeUnload = this.handleBeforeUnload.bind(this);
      this.boundOnVisibilityChange = this.handleVisibilityChange.bind(this);
    }

    init(socket) {
      if (this.initialized && this.socket === socket) return;
      this.socket = socket;
      this.bindSocketEvents();
      this.attachButtonHandlers();
      this.updateUi();
      window.addEventListener('beforeunload', this.boundOnBeforeUnload);
      document.addEventListener('visibilitychange', this.boundOnVisibilityChange);
      this.initialized = true;
    }

    setRoom(roomInfo) {
      if (!roomInfo) {
        this.leaveVoice({ silent: true });
        this.room = null;
        this.updateUi();
        return;
      }

      if (this.room && this.room.roomId !== roomInfo.roomId) {
        this.leaveVoice({ silent: true });
      }

      this.room = roomInfo;
      this.updateUi();
    }

    attachButtonHandlers() {
      document.querySelectorAll('[data-voice-join]').forEach((btn) => {
        btn.onclick = () => this.toggleVoice();
      });

      document.querySelectorAll('[data-voice-mute]').forEach((btn) => {
        btn.onclick = () => this.toggleMute();
      });
    }

    async toggleVoice() {
      if (!this.socket) {
        this.setConnectionStatus('Disconnected');
        return;
      }
      if (!this.room) {
        alert('Join a game room before using voice chat.');
        return;
      }

      if (this.isJoined) {
        this.leaveVoice();
        return;
      }

      await this.joinVoice();
    }

    async joinVoice() {
      if (!navigator.mediaDevices?.getUserMedia) {
        alert('Your browser does not support microphone access for voice chat.');
        return;
      }

      this.setConnectionStatus('Connecting');
      this.updateUi();

      try {
        if (!this.localStream) {
          this.localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
      } catch (error) {
        console.error('Microphone permission denied:', error);
        this.setConnectionStatus('Disconnected');
        alert('Microphone access is required for voice chat.');
        return;
      }

      this.isJoined = true;
      this.socket.emit('voice:join', {
        roomId: this.room.roomId,
        userId: window.myPlayerId,
        displayName: localStorage.getItem('playerName') || 'Guest'
      });
      this.updateUi();
    }

    leaveVoice(options = {}) {
      if (!this.isJoined && !this.localStream && this.peerConnections.size === 0) {
        this.setConnectionStatus('Disconnected');
        this.updateUi();
        return;
      }

      this.isJoined = false;
      this.setConnectionStatus('Disconnected');

      if (this.socket && this.room) {
        this.socket.emit('voice:leave', { roomId: this.room.roomId });
      }

      this.closeAllPeerConnections();
      this.clearRemoteAudio();
      this.remoteParticipants.clear();
      this.updateUi();

      if (this.localStream) {
        this.localStream.getTracks().forEach((track) => track.stop());
        this.localStream = null;
      }

      if (!options.silent) {
        this.setConnectionStatus('Disconnected');
      }
    }

    toggleMute() {
      this.isMuted = !this.isMuted;
      if (this.localStream) {
        this.localStream.getAudioTracks().forEach((track) => {
          track.enabled = !this.isMuted;
        });
      }
      this.updateUi();
    }

    bindSocketEvents() {
      this.socket.off('voice:join');
      this.socket.off('voice:leave');
      this.socket.off('voice:offer');
      this.socket.off('voice:answer');
      this.socket.off('voice:ice-candidate');

      this.socket.on('voice:join', (payload) => {
        if (!this.room || payload.roomId !== this.room.roomId) return;
        if (payload.socketId === this.socket.id) return;
        if (this.remoteParticipants.has(payload.socketId)) return;

        this.remoteParticipants.set(payload.socketId, {
          socketId: payload.socketId,
          name: payload.displayName || 'Guest',
          status: 'Connecting',
          speaking: false
        });
        this.updateUi();

        if (this.isJoined && this.localStream) {
          this.createOffer(payload.socketId);
        }
      });

      this.socket.on('voice:leave', (payload) => {
        if (!this.room || payload.roomId !== this.room.roomId) return;
        this.removeRemoteParticipant(payload.socketId);
      });

      this.socket.on('voice:offer', (payload) => {
        if (!this.room || payload.roomId !== this.room.roomId) return;
        this.handleOffer(payload);
      });

      this.socket.on('voice:answer', (payload) => {
        if (!this.room || payload.roomId !== this.room.roomId) return;
        this.handleAnswer(payload);
      });

      this.socket.on('voice:ice-candidate', (payload) => {
        if (!this.room || payload.roomId !== this.room.roomId) return;
        this.handleIceCandidate(payload);
      });

      this.socket.on('disconnect', () => {
        this.isJoined = false;
        this.setConnectionStatus('Disconnected');
        this.closeAllPeerConnections();
        this.clearRemoteAudio();
        this.remoteParticipants.clear();
        this.updateUi();
      });
    }

    async createOffer(remoteSocketId) {
      // WebRTC offer step: this client starts a peer connection and sends an SDP offer
      // to another participant in the same room so audio can be exchanged directly.
      if (!this.localStream || this.peerConnections.has(remoteSocketId)) return;
      const peerConnection = this.createPeerConnection(remoteSocketId);

      this.localStream.getTracks().forEach((track) => {
        peerConnection.addTrack(track, this.localStream);
      });

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);

      this.socket.emit('voice:offer', {
        roomId: this.room.roomId,
        targetSocketId: remoteSocketId,
        offer
      });
    }

    async handleOffer(payload) {
      // WebRTC answer step: when an offer arrives, this client accepts it by creating
      // an answer and sending it back over the same signaling channel.
      if (!this.localStream || payload.targetSocketId !== this.socket.id) return;
      const peerConnection = this.createPeerConnection(payload.fromSocketId);

      this.localStream.getTracks().forEach((track) => {
        peerConnection.addTrack(track, this.localStream);
      });

      await peerConnection.setRemoteDescription(new RTCSessionDescription(payload.offer));
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);

      this.socket.emit('voice:answer', {
        roomId: this.room.roomId,
        targetSocketId: payload.fromSocketId,
        answer
      });
    }

    async handleAnswer(payload) {
      if (!payload.answer || payload.targetSocketId !== this.socket.id) return;
      const peerConnection = this.peerConnections.get(payload.fromSocketId);
      if (!peerConnection) return;
      await peerConnection.setRemoteDescription(new RTCSessionDescription(payload.answer));
    }

    async handleIceCandidate(payload) {
      if (payload.targetSocketId !== this.socket.id) return;
      const peerConnection = this.peerConnections.get(payload.fromSocketId);
      if (!peerConnection || !payload.candidate) return;
      await peerConnection.addIceCandidate(new RTCIceCandidate(payload.candidate));
    }

    createPeerConnection(remoteSocketId) {
      // The peer connection is the reusable WebRTC transport for one remote participant.
      // ICE candidates are exchanged through Socket.IO so audio streams stay peer-to-peer.
      if (this.peerConnections.has(remoteSocketId)) {
        return this.peerConnections.get(remoteSocketId);
      }

      const peerConnection = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
      });

      peerConnection.ontrack = (event) => {
        const [stream] = event.streams;
        this.attachRemoteAudio(remoteSocketId, stream);
      };

      peerConnection.onicecandidate = (event) => {
        if (!event.candidate || !this.socket || !this.room) return;
        this.socket.emit('voice:ice-candidate', {
          roomId: this.room.roomId,
          targetSocketId: remoteSocketId,
          candidate: event.candidate
        });
      };

      peerConnection.onconnectionstatechange = () => {
        const participant = this.remoteParticipants.get(remoteSocketId);
        if (!participant) return;
        if (peerConnection.connectionState === 'connected') {
          participant.status = 'Connected';
        } else if (peerConnection.connectionState === 'connecting') {
          participant.status = 'Connecting';
        } else {
          participant.status = 'Disconnected';
        }
        this.updateUi();
      };

      this.peerConnections.set(remoteSocketId, peerConnection);
      return peerConnection;
    }

    attachRemoteAudio(remoteSocketId, stream) {
      const participant = this.remoteParticipants.get(remoteSocketId);
      if (!participant) return;

      let audio = this.remoteAudioElements.get(remoteSocketId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        audio.playsInline = true;
        audio.hidden = true;
        document.body.appendChild(audio);
        this.remoteAudioElements.set(remoteSocketId, audio);
      }

      audio.srcObject = stream;
      audio.play().catch(() => {});
      participant.status = 'Connected';
      this.updateUi();
      this.attachSpeakingAnimation(remoteSocketId, stream);
    }

    attachSpeakingAnimation(remoteSocketId, stream) {
      const audioContext = new AudioContext();
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      const source = audioContext.createMediaStreamSource(stream);
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const frame = () => {
        const participant = this.remoteParticipants.get(remoteSocketId);
        if (!participant) {
          audioContext.close();
          return;
        }

        analyser.getByteFrequencyData(dataArray);
        const average = dataArray.reduce((sum, value) => sum + value, 0) / dataArray.length;
        participant.speaking = average > 35;
        this.updateUi();
        if (this.remoteAudioElements.has(remoteSocketId)) {
          requestAnimationFrame(frame);
        }
      };
      frame();
    }

    removeRemoteParticipant(remoteSocketId) {
      const peerConnection = this.peerConnections.get(remoteSocketId);
      if (peerConnection) {
        peerConnection.close();
        this.peerConnections.delete(remoteSocketId);
      }

      const audio = this.remoteAudioElements.get(remoteSocketId);
      if (audio) {
        audio.srcObject = null;
        audio.remove();
        this.remoteAudioElements.delete(remoteSocketId);
      }

      this.remoteParticipants.delete(remoteSocketId);
      this.updateUi();
    }

    closeAllPeerConnections() {
      this.peerConnections.forEach((peerConnection) => peerConnection.close());
      this.peerConnections.clear();
    }

    clearRemoteAudio() {
      this.remoteAudioElements.forEach((audio) => {
        audio.srcObject = null;
        audio.remove();
      });
      this.remoteAudioElements.clear();
    }

    setConnectionStatus(status) {
      this.connectionStatus = status;
      this.updateUi();
    }

    getActivePanel() {
      if (!this.room?.type) return null;
      return document.getElementById(`${this.room.type}VoicePanel`);
    }

    updateUi() {
      const panel = this.getActivePanel();
      if (!panel) return;

      const joinBtn = panel.querySelector('[data-voice-join]');
      const muteBtn = panel.querySelector('[data-voice-mute]');
      const statusEl = panel.querySelector('[data-voice-status]');
      const participantsEl = panel.querySelector('[data-voice-participants]');
      const micIconEl = panel.querySelector('[data-voice-mic-icon]');

      if (joinBtn) {
        joinBtn.textContent = this.isJoined ? 'Leave Voice' : 'Join Voice';
        joinBtn.classList.toggle('active', this.isJoined);
      }

      if (muteBtn) {
        muteBtn.textContent = this.isMuted ? 'Unmute Mic' : 'Mute Mic';
        muteBtn.classList.toggle('active', this.isMuted);
      }

      if (statusEl) {
        statusEl.textContent = this.connectionStatus;
        statusEl.className = `voice-status ${this.isJoined ? 'connected' : 'disconnected'}`;
      }

      if (micIconEl) {
        micIconEl.textContent = this.isMuted ? '🔇' : '🎙️';
      }

      if (participantsEl) {
        const entries = [
          {
            socketId: this.socket?.id || 'local',
            name: (localStorage.getItem('playerName') || 'Guest') + ' (you)',
            status: this.isJoined ? 'Connected' : 'Disconnected',
            speaking: false,
            muted: this.isMuted
          },
          ...Array.from(this.remoteParticipants.values())
        ];

        participantsEl.innerHTML = '';
        entries.forEach((entry) => {
          const li = document.createElement('li');
          li.className = `voice-participant${entry.speaking ? ' speaking' : ''}`;
          li.innerHTML = `
            <span class="voice-participant-name">${entry.name}</span>
            <span class="voice-participant-meta">
              <span class="voice-participant-icon">${entry.muted ? '🔇' : '🎙️'}</span>
              <span class="voice-participant-status">${entry.status}</span>
            </span>
          `;
          participantsEl.appendChild(li);
        });
      }
    }

    handleBeforeUnload() {
      this.leaveVoice({ silent: true });
    }

    handleVisibilityChange() {
      if (document.hidden && this.isJoined) {
        this.setConnectionStatus('Connecting');
      }
    }
  }

  window.VoiceChat = VoiceChat;
  window.voiceChat = new VoiceChat();
})();
