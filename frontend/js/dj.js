class DJPanel {
  constructor() {
    this.currentChannel = null;
    this.ws = null;
    this.playlist = [];
    this.currentIndex = -1;
    this.isPlaying = false;
    this.announcementConfig = null;
    this.announcementGlobalConfig = null;

    this.channelList = document.getElementById('channelList');
    this.djChannelName = document.getElementById('djChannelName');
    this.statusBadge = document.getElementById('statusBadge');
    this.nowPlaying = document.getElementById('nowPlaying');
    this.playPauseBtn = document.getElementById('playPauseBtn');
    this.prevBtn = document.getElementById('prevBtn');
    this.nextBtn = document.getElementById('nextBtn');
    this.channelVolume = document.getElementById('channelVolume');
    this.djListenerCount = document.getElementById('djListenerCount');
    this.playlistCount = document.getElementById('playlistCount');
    this.playlistEl = document.getElementById('playlist');

    this.globalAnnouncementToggle = document.getElementById('globalAnnouncementToggle');
    this.channelAnnouncementToggle = document.getElementById('channelAnnouncementToggle');
    this.announcementMode = document.getElementById('announcementMode');
    this.announcementTemplate = document.getElementById('announcementTemplate');
    this.customTemplateGroup = document.getElementById('customTemplateGroup');
    this.customTemplate = document.getElementById('customTemplate');
    this.duckingEnabled = document.getElementById('duckingEnabled');
    this.ttsRate = document.getElementById('ttsRate');
    this.ttsPitch = document.getElementById('ttsPitch');
    this.ttsVolume = document.getElementById('ttsVolume');
    this.duckingVolume = document.getElementById('duckingVolume');
    this.fadeInDuration = document.getElementById('fadeInDuration');
    this.fadeOutDuration = document.getElementById('fadeOutDuration');
    this.testAnnouncementText = document.getElementById('testAnnouncementText');
    this.testAnnouncementBtn = document.getElementById('testAnnouncementBtn');
    this.saveAnnouncementBtn = document.getElementById('saveAnnouncementBtn');
    this.announcementConfigEl = document.getElementById('announcementConfig');

    this.init();
  }

  async init() {
    await this.loadChannels();
    this.bindEvents();
  }

  async loadChannels() {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/channels`);
      const channels = await response.json();
      this.renderChannels(channels);
    } catch (err) {
      console.error('Failed to load channels:', err);
    }
  }

  renderChannels(channels) {
    this.channelList.innerHTML = channels.map(ch => `
      <div class="channel-item ${this.currentChannel === ch.id ? 'active' : ''}" data-id="${ch.id}">
        <h3><span class="channel-status ${ch.isPlaying ? 'playing' : ''}"></span>${ch.name}</h3>
        <p>${ch.description}</p>
        <div class="channel-meta">
          <span>👥 ${ch.listeners} 人在线</span>
          <span>${ch.isPlaying ? '播放中' : '已停止'}</span>
        </div>
      </div>
    `).join('');

    this.channelList.querySelectorAll('.channel-item').forEach(item => {
      item.addEventListener('click', () => {
        const channelId = item.dataset.id;
        this.selectChannel(channelId);
      });
    });
  }

  selectChannel(channelId) {
    if (this.currentChannel === channelId) return;

    if (this.ws) {
      this.ws.close();
    }

    this.currentChannel = channelId;
    this.connectWebSocket(channelId);
    this.loadPlaylist(channelId);
    this.loadChannels();
  }

  connectWebSocket(channelId) {
    this.ws = new WebSocket(CONFIG.WS_URL);

    this.ws.onopen = () => {
      this.ws.send(JSON.stringify({
        action: 'join',
        channelId: channelId
      }));
    };

    this.ws.onmessage = (event) => {
      const data = JSON.parse(event.data);
      this.handleWebSocketMessage(data);
    };

    this.ws.onclose = () => {
    };

    this.ws.onerror = (err) => {
      console.error('WebSocket error:', err);
    };
  }

  handleWebSocketMessage(data) {
    switch (data.type) {
      case 'status':
        this.handleStatus(data);
        break;
      case 'trackChange':
        this.handleTrackChange(data);
        break;
      case 'statusChange':
        this.handleStatusChange(data);
        break;
      case 'listenersChange':
        this.handleListenersChange(data);
        break;
      case 'volumeChange':
        this.handleVolumeChange(data);
        break;
      case 'announcementConfig':
        this.handleAnnouncementConfig(data);
        break;
      case 'announcementConfigChanged':
        this.handleAnnouncementConfigChanged(data);
        break;
      case 'announcementStart':
        console.log('播报开始:', data.text);
        break;
      case 'announcementEnd':
        console.log('播报结束');
        break;
    }
  }

  handleStatus(data) {
    this.djChannelName.textContent = data.name;
    this.isPlaying = data.isPlaying;
    this.currentIndex = data.currentIndex || -1;

    if (data.currentTrack) {
      this.nowPlaying.textContent = data.currentTrack.title;
    } else {
      this.nowPlaying.textContent = '--';
    }

    this.djListenerCount.textContent = data.listeners;

    if (data.playlist) {
      this.playlist = data.playlist;
      this.playlistCount.textContent = data.playlist.length;
      this.renderPlaylist();
    }

    this.updatePlayPauseButton();
    this.updateStatusBadge();
    this.channelVolume.value = Math.round((data.volume || 1) * 100);

    if (data.announcementConfig) {
      this.announcementConfig = data.announcementConfig;
    }
    if (data.announcementGlobalConfig) {
      this.announcementGlobalConfig = data.announcementGlobalConfig;
      this.populateAnnouncementForm();
    }
  }

  handleAnnouncementConfig(data) {
    if (data.global) {
      this.announcementGlobalConfig = data.config;
    } else {
      this.announcementConfig = data.config;
    }
    this.populateAnnouncementForm();
  }

  handleAnnouncementConfigChanged(data) {
    if (data.global) {
      this.announcementGlobalConfig = data.config;
    } else {
      this.announcementConfig = data.config;
    }
    this.populateAnnouncementForm();
  }

  populateAnnouncementForm() {
    const globalConfig = this.announcementGlobalConfig || {};
    const channelConfig = this.announcementConfig || {};

    this.globalAnnouncementToggle.checked = globalConfig.enabled !== false;
    this.channelAnnouncementToggle.checked = channelConfig.enabled !== false;
    this.announcementMode.value = channelConfig.mode || globalConfig.mode || 'client';
    this.announcementTemplate.value = channelConfig.template || globalConfig.template || 'titleArtist';
    this.customTemplate.value = channelConfig.customTemplate || globalConfig.customTemplate || '';
    this.customTemplateGroup.style.display = this.announcementTemplate.value === 'custom' ? 'block' : 'none';
    
    const tts = { ...(globalConfig.tts || {}), ...(channelConfig.tts || {}) };
    const ducking = { ...(globalConfig.ducking || {}), ...(channelConfig.ducking || {}) };

    this.duckingEnabled.checked = ducking.enabled !== false;
    this.ttsRate.value = tts.rate || 1.0;
    this.ttsPitch.value = tts.pitch || 1.0;
    this.ttsVolume.value = (tts.volume || 1.0) * 100;
    this.duckingVolume.value = (ducking.targetVolume || 0.3) * 100;
    this.fadeInDuration.value = ducking.fadeInDuration || 500;
    this.fadeOutDuration.value = ducking.fadeOutDuration || 1000;

    document.getElementById('rateValue').textContent = this.ttsRate.value;
    document.getElementById('pitchValue').textContent = this.ttsPitch.value;
    document.getElementById('ttsVolumeValue').textContent = this.ttsVolume.value;
    document.getElementById('duckingVolumeValue').textContent = this.duckingVolume.value;
    document.getElementById('fadeInValue').textContent = this.fadeInDuration.value;
    document.getElementById('fadeOutValue').textContent = this.fadeOutDuration.value;

    this.announcementConfigEl.style.opacity = this.globalAnnouncementToggle.checked ? '1' : '0.5';
    this.announcementConfigEl.style.pointerEvents = this.globalAnnouncementToggle.checked ? 'auto' : 'none';
  }

  handleTrackChange(data) {
    if (data.track) {
      this.nowPlaying.textContent = data.track.title;
      const idx = this.playlist.findIndex(t => t.filename === data.track.filename);
      if (idx >= 0) {
        this.currentIndex = idx;
      }
    }
    this.isPlaying = data.isPlaying;
    this.updatePlayPauseButton();
    this.updateStatusBadge();
    this.renderPlaylist();
  }

  handleStatusChange(data) {
    this.isPlaying = data.isPlaying;
    this.updatePlayPauseButton();
    this.updateStatusBadge();
  }

  handleListenersChange(data) {
    this.djListenerCount.textContent = data.listeners;
    this.loadChannels();
  }

  handleVolumeChange(data) {
    this.channelVolume.value = Math.round(data.volume * 100);
  }

  updatePlayPauseButton() {
    if (this.isPlaying) {
      this.playPauseBtn.textContent = '⏸';
    } else {
      this.playPauseBtn.textContent = '▶';
    }
  }

  updateStatusBadge() {
    this.statusBadge.classList.remove('playing', 'paused', 'stopped');
    if (this.isPlaying) {
      this.statusBadge.textContent = '播放中';
      this.statusBadge.classList.add('playing');
    } else if (this.currentIndex >= 0) {
      this.statusBadge.textContent = '已暂停';
      this.statusBadge.classList.add('paused');
    } else {
      this.statusBadge.textContent = '已停止';
      this.statusBadge.classList.add('stopped');
    }
  }

  async loadPlaylist(channelId) {
    try {
      const response = await fetch(`${CONFIG.API_BASE}/api/channels/${channelId}/playlist`);
      const playlist = await response.json();
      this.playlist = playlist;
      this.playlistCount.textContent = playlist.length;
      this.renderPlaylist();
    } catch (err) {
      console.error('Failed to load playlist:', err);
    }
  }

  renderPlaylist() {
    if (this.playlist.length === 0) {
      this.playlistEl.innerHTML = '<div style="padding:20px;text-align:center;color:#666;">播放列表为空</div>';
      return;
    }

    this.playlistEl.innerHTML = this.playlist.map(track => `
      <div class="playlist-item ${track.index === this.currentIndex ? 'current' : ''}" data-index="${track.index}">
        <span class="track-index">${track.index === this.currentIndex ? '♪' : track.index + 1}</span>
        <span class="track-title">${track.title}</span>
      </div>
    `).join('');

    this.playlistEl.querySelectorAll('.playlist-item').forEach(item => {
      item.addEventListener('click', () => {
        const index = parseInt(item.dataset.index);
        this.playTrack(index);
      });
    });
  }

  sendControl(command, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    this.ws.send(JSON.stringify({
      action: 'control',
      channelId: this.currentChannel,
      command: command,
      params: params
    }));
  }

  playTrack(index) {
    this.sendControl('play', { index });
    this.currentIndex = index;
  }

  togglePlayPause() {
    if (this.isPlaying) {
      this.sendControl('pause');
    } else {
      if (this.currentIndex >= 0) {
        this.sendControl('resume');
      } else {
        this.sendControl('play');
      }
    }
  }

  nextTrack() {
    this.sendControl('next');
  }

  prevTrack() {
    this.sendControl('prev');
  }

  setVolume(value) {
    this.sendControl('volume', { volume: value / 100 });
  }

  bindEvents() {
    this.playPauseBtn.addEventListener('click', () => {
      if (!this.currentChannel) return;
      this.togglePlayPause();
    });

    this.nextBtn.addEventListener('click', () => {
      if (!this.currentChannel) return;
      this.nextTrack();
    });

    this.prevBtn.addEventListener('click', () => {
      if (!this.currentChannel) return;
      this.prevTrack();
    });

    this.channelVolume.addEventListener('input', (e) => {
      if (!this.currentChannel) return;
      this.setVolume(parseInt(e.target.value));
    });

    this.bindAnnouncementEvents();
  }

  bindAnnouncementEvents() {
    this.globalAnnouncementToggle.addEventListener('change', () => {
      this.populateAnnouncementForm();
    });

    this.announcementTemplate.addEventListener('change', () => {
      this.customTemplateGroup.style.display = this.announcementTemplate.value === 'custom' ? 'block' : 'none';
    });

    this.ttsRate.addEventListener('input', (e) => {
      document.getElementById('rateValue').textContent = e.target.value;
    });

    this.ttsPitch.addEventListener('input', (e) => {
      document.getElementById('pitchValue').textContent = e.target.value;
    });

    this.ttsVolume.addEventListener('input', (e) => {
      document.getElementById('ttsVolumeValue').textContent = e.target.value;
    });

    this.duckingVolume.addEventListener('input', (e) => {
      document.getElementById('duckingVolumeValue').textContent = e.target.value;
    });

    this.fadeInDuration.addEventListener('input', (e) => {
      document.getElementById('fadeInValue').textContent = e.target.value;
    });

    this.fadeOutDuration.addEventListener('input', (e) => {
      document.getElementById('fadeOutValue').textContent = e.target.value;
    });

    this.saveAnnouncementBtn.addEventListener('click', () => {
      this.saveAnnouncementConfig();
    });

    this.testAnnouncementBtn.addEventListener('click', () => {
      this.testAnnouncement();
    });
  }

  saveAnnouncementConfig() {
    const globalConfig = {
      enabled: this.globalAnnouncementToggle.checked
    };
    this.sendAnnouncementControl('setAnnouncementConfig', { global: true, config: globalConfig });

    const channelConfig = {
      enabled: this.channelAnnouncementToggle.checked,
      mode: this.announcementMode.value,
      template: this.announcementTemplate.value,
      customTemplate: this.customTemplate.value,
      tts: {
        rate: parseFloat(this.ttsRate.value),
        pitch: parseFloat(this.ttsPitch.value),
        volume: parseInt(this.ttsVolume.value) / 100
      },
      ducking: {
        enabled: this.duckingEnabled.checked,
        targetVolume: parseInt(this.duckingVolume.value) / 100,
        fadeInDuration: parseInt(this.fadeInDuration.value),
        fadeOutDuration: parseInt(this.fadeOutDuration.value)
      }
    };
    this.sendAnnouncementControl('setAnnouncementConfig', { global: false, config: channelConfig });
  }

  testAnnouncement() {
    const text = this.testAnnouncementText.value.trim() || '这是一条语音播报测试。';
    this.sendAnnouncementControl('testAnnouncement', { text });
  }

  sendAnnouncementControl(command, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;

    this.ws.send(JSON.stringify({
      action: 'control',
      channelId: this.currentChannel,
      command: command,
      params: params
    }));
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new DJPanel();
});
