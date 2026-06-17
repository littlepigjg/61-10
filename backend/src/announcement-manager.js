const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const DEFAULT_TEMPLATES = {
  titleOnly: '正在播放：{title}',
  titleArtist: '正在播放：{title}，演唱：{artist}',
  full: '正在播放：{title}，来自专辑：{album}，演唱：{artist}'
};

const DEFAULT_CONFIG = {
  enabled: true,
  mode: 'client',
  template: 'titleArtist',
  customTemplate: '',
  tts: {
    voice: 'zh-CN-XiaoxiaoNeural',
    rate: 1.0,
    pitch: 1.0,
    volume: 1.0
  },
  ducking: {
    enabled: true,
    targetVolume: 0.3,
    fadeInDuration: 500,
    fadeOutDuration: 1000,
    preDelay: 200
  },
  channels: {}
};

class AnnouncementManager extends EventEmitter {
  constructor(config, channelManager) {
    super();
    this.config = { ...DEFAULT_CONFIG, ...(config.announcements || {}) };
    this.channelManager = channelManager;
    this.announcementState = new Map();
    this.ttsAvailable = this._detectTTS();
    this._init();
  }

  _detectTTS() {
    try {
      execSync('powershell -Command "Get-Command Add-Type -ErrorAction SilentlyContinue"', { stdio: 'ignore' });
      return 'sapi';
    } catch (e) {}
    
    try {
      execSync('edge-tts --version 2>nul', { stdio: 'ignore' });
      return 'edge-tts';
    } catch (e) {}
    
    try {
      execSync('say --version 2>nul', { stdio: 'ignore' });
      return 'say';
    } catch (e) {}
    
    return null;
  }

  _init() {
    for (const channelConfig of this.channelManager.config.channels) {
      if (!this.config.channels[channelConfig.id]) {
        this.config.channels[channelConfig.id] = {
          enabled: true,
          template: null,
          tts: null,
          ducking: null
        };
      }
      this.announcementState.set(channelConfig.id, {
        isAnnouncing: false,
        currentAnnouncement: null,
        originalVolume: 1.0,
        duckingActive: false
      });
    }

    this.channelManager.on('trackChange', (channelId, track) => {
      this._handleTrackChange(channelId, track);
    });
  }

  _parseTrackInfo(filename) {
    const basename = path.basename(filename, path.extname(filename));
    const result = {
      title: basename,
      artist: '未知艺术家',
      album: '未知专辑',
      raw: basename
    };

    const patterns = [
      /^(.+?)[-\uFF0D\u2013](.+?)(?:[-\uFF0D\u2013](.+))?$/,
      /^(.+?)\s*[-–—]\s*(.+?)(?:\s*[-–—]\s*(.+))?$/,
      /^【(.+?)】(.+?)(?:【(.+?)】)?$/,
      /^「(.+?)」(.+?)(?:「(.+?)」)?$/,
      /^(.+?)\((.+?)\)(?:\((.+?)\))?$/,
      /^(.+?) - (.+?)(?: - (.+))?$/
    ];

    for (const pattern of patterns) {
      const match = basename.match(pattern);
      if (match) {
        if (match[3]) {
          result.artist = match[1].trim();
          result.album = match[2].trim();
          result.title = match[3].trim();
        } else {
          result.artist = match[1].trim();
          result.title = match[2].trim();
        }
        break;
      }
    }

    const trackNumMatch = basename.match(/^(\d+)[-\s]+(.+)$/);
    if (trackNumMatch && !result.artist) {
      result.title = trackNumMatch[2].trim();
    }

    return result;
  }

  _getChannelConfig(channelId) {
    const channelOverride = this.config.channels[channelId] || {};
    return {
      enabled: channelOverride.enabled !== undefined ? channelOverride.enabled : this.config.enabled,
      template: channelOverride.template || this.config.template,
      customTemplate: channelOverride.customTemplate || this.config.customTemplate,
      tts: { ...this.config.tts, ...(channelOverride.tts || {}) },
      ducking: { ...this.config.ducking, ...(channelOverride.ducking || {}) },
      mode: channelOverride.mode || this.config.mode
    };
  }

  _generateAnnouncementText(trackInfo, channelConfig) {
    let template = '';
    
    if (channelConfig.customTemplate && channelConfig.template === 'custom') {
      template = channelConfig.customTemplate;
    } else {
      template = DEFAULT_TEMPLATES[channelConfig.template] || DEFAULT_TEMPLATES.titleArtist;
    }

    return template
      .replace('{title}', trackInfo.title)
      .replace('{artist}', trackInfo.artist)
      .replace('{album}', trackInfo.album);
  }

  async _handleTrackChange(channelId, track) {
    const channelConfig = this._getChannelConfig(channelId);
    
    if (!channelConfig.enabled) {
      return;
    }

    const trackInfo = this._parseTrackInfo(track.filename);
    const announcementText = this._generateAnnouncementText(trackInfo, channelConfig);

    const state = this.announcementState.get(channelId);
    state.currentAnnouncement = {
      text: announcementText,
      trackInfo,
      timestamp: Date.now()
    };

    this.emit('announcementPrepared', channelId, {
      text: announcementText,
      trackInfo,
      config: channelConfig
    });

    if (channelConfig.mode === 'server' && this.ttsAvailable) {
      await this._playServerAnnouncement(channelId, announcementText, channelConfig);
    } else {
      this._triggerClientAnnouncement(channelId, announcementText, channelConfig);
    }
  }

  async _playServerAnnouncement(channelId, text, config) {
    const state = this.announcementState.get(channelId);
    
    if (state.isAnnouncing) {
      return;
    }

    state.isAnnouncing = true;
    state.originalVolume = this.channelManager.getChannel(channelId).volume;

    this.emit('announcementStart', channelId, { text, config });

    if (config.ducking.enabled) {
      await this._startDucking(channelId, config.ducking);
    }

    try {
      const audioBuffer = await this._generateTTS(text, config.tts);
      if (audioBuffer) {
        this.emit('announcementAudioReady', channelId, audioBuffer);
      }
      
      const estimatedDuration = Math.max(2000, text.length * 200);
      await this._wait(estimatedDuration + config.ducking.preDelay);
      
    } catch (err) {
      console.error('TTS generation failed:', err);
    } finally {
      if (config.ducking.enabled) {
        await this._stopDucking(channelId, config.ducking, state.originalVolume);
      }
      
      state.isAnnouncing = false;
      this.emit('announcementEnd', channelId);
    }
  }

  _triggerClientAnnouncement(channelId, text, config) {
    this.emit('clientAnnouncement', channelId, {
      text,
      config: {
        tts: config.tts,
        ducking: config.ducking
      }
    });
  }

  async _generateTTS(text, ttsConfig) {
    const tempFile = path.join(__dirname, `../temp/tts_${Date.now()}.mp3`);
    
    try {
      fs.mkdirSync(path.dirname(tempFile), { recursive: true });

      if (this.ttsAvailable === 'edge-tts') {
        return await this._generateEdgeTTS(text, ttsConfig, tempFile);
      } else if (this.ttsAvailable === 'sapi') {
        return await this._generateSapiTTS(text, ttsConfig, tempFile);
      } else if (this.ttsAvailable === 'say') {
        return await this._generateSayTTS(text, ttsConfig, tempFile);
      }
      
      return null;
    } finally {
      if (fs.existsSync(tempFile)) {
        fs.unlinkSync(tempFile);
      }
    }
  }

  async _generateEdgeTTS(text, ttsConfig, outputFile) {
    return new Promise((resolve, reject) => {
      const rate = Math.round((ttsConfig.rate - 1) * 100);
      const pitch = Math.round((ttsConfig.pitch - 1) * 50);
      const volume = Math.round(ttsConfig.volume * 100);

      const rateStr = rate >= 0 ? `+${rate}%` : `${rate}%`;
      const pitchStr = pitch >= 0 ? `+${pitch}Hz` : `${pitch}Hz`;

      const args = [
        '--text', text,
        '--write-media', outputFile,
        '--voice', ttsConfig.voice,
        '--rate', rateStr,
        '--pitch', pitchStr,
        '--volume', `${volume}%`
      ];

      const proc = spawn('edge-tts', args);
      
      proc.on('close', (code) => {
        if (code === 0 && fs.existsSync(outputFile)) {
          resolve(fs.readFileSync(outputFile));
        } else {
          reject(new Error(`edge-tts exited with code ${code}`));
        }
      });

      proc.on('error', reject);
    });
  }

  async _generateSapiTTS(text, ttsConfig, outputFile) {
    return new Promise((resolve, reject) => {
      const psScript = `
        Add-Type -AssemblyName System.Speech;
        $speak = New-Object System.Speech.Synthesis.SpeechSynthesizer;
        $speak.Rate = [Math]::Round(($(${ttsConfig.rate}) - 1) * 10);
        $speak.Volume = [Math]::Round(${ttsConfig.volume} * 100);
        $format = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(44100, 16, 2);
        $stream = New-Object System.IO.MemoryStream;
        $speak.SetOutputToAudioStream($stream, $format);
        $speak.Speak('${text.replace(/'/g, "''")}');
        $stream.Position = 0;
        $bytes = $stream.ToArray();
        [System.IO.File]::WriteAllBytes('${outputFile.replace(/'/g, "''")}', $bytes);
        $stream.Close();
      `;

      const proc = spawn('powershell', ['-Command', psScript]);
      
      proc.on('close', (code) => {
        if (code === 0 && fs.existsSync(outputFile)) {
          resolve(fs.readFileSync(outputFile));
        } else {
          reject(new Error(`SAPI TTS exited with code ${code}`));
        }
      });

      proc.on('error', reject);
    });
  }

  async _generateSayTTS(text, ttsConfig, outputFile) {
    return new Promise((resolve, reject) => {
      const rate = ttsConfig.rate * 200;
      const args = [
        '-v', ttsConfig.voice,
        '-r', rate.toString(),
        '-o', outputFile,
        text
      ];

      const proc = spawn('say', args);
      
      proc.on('close', (code) => {
        if (code === 0 && fs.existsSync(outputFile)) {
          resolve(fs.readFileSync(outputFile));
        } else {
          reject(new Error(`say exited with code ${code}`));
        }
      });

      proc.on('error', reject);
    });
  }

  async _startDucking(channelId, duckingConfig) {
    const state = this.announcementState.get(channelId);
    const channel = this.channelManager.getChannel(channelId);
    
    state.originalVolume = channel.volume;
    state.duckingActive = true;

    const startVol = channel.volume;
    const endVol = duckingConfig.targetVolume;
    const steps = Math.max(10, Math.floor(duckingConfig.fadeInDuration / 50));
    const stepDuration = duckingConfig.fadeInDuration / steps;
    const volStep = (endVol - startVol) / steps;

    for (let i = 1; i <= steps; i++) {
      const newVol = startVol + (volStep * i);
      this.channelManager.setVolume(channelId, Math.max(0, Math.min(1, newVol)));
      await this._wait(stepDuration);
    }
  }

  async _stopDucking(channelId, duckingConfig, originalVolume) {
    const state = this.announcementState.get(channelId);
    const channel = this.channelManager.getChannel(channelId);

    const startVol = channel.volume;
    const endVol = originalVolume;
    const steps = Math.max(20, Math.floor(duckingConfig.fadeOutDuration / 50));
    const stepDuration = duckingConfig.fadeOutDuration / steps;
    const volStep = (endVol - startVol) / steps;

    for (let i = 1; i <= steps; i++) {
      const newVol = startVol + (volStep * i);
      this.channelManager.setVolume(channelId, Math.max(0, Math.min(1, newVol)));
      await this._wait(stepDuration);
    }

    state.duckingActive = false;
  }

  _wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  getGlobalConfig() {
    return {
      enabled: this.config.enabled,
      mode: this.config.mode,
      template: this.config.template,
      tts: this.config.tts,
      ducking: this.config.ducking,
      ttsAvailable: this.ttsAvailable,
      availableTemplates: Object.keys(DEFAULT_TEMPLATES)
    };
  }

  getChannelConfig(channelId) {
    return this._getChannelConfig(channelId);
  }

  setGlobalConfig(newConfig) {
    if (newConfig.enabled !== undefined) {
      this.config.enabled = newConfig.enabled;
    }
    if (newConfig.mode !== undefined) {
      this.config.mode = newConfig.mode;
    }
    if (newConfig.template !== undefined) {
      this.config.template = newConfig.template;
    }
    if (newConfig.customTemplate !== undefined) {
      this.config.customTemplate = newConfig.customTemplate;
    }
    if (newConfig.tts) {
      this.config.tts = { ...this.config.tts, ...newConfig.tts };
    }
    if (newConfig.ducking) {
      this.config.ducking = { ...this.config.ducking, ...newConfig.ducking };
    }
    
    this._saveConfig();
    this.emit('configChanged', this.getGlobalConfig());
    
    return this.getGlobalConfig();
  }

  setChannelConfig(channelId, newConfig) {
    if (!this.config.channels[channelId]) {
      this.config.channels[channelId] = {};
    }

    const channelConfig = this.config.channels[channelId];
    
    if (newConfig.enabled !== undefined) {
      channelConfig.enabled = newConfig.enabled;
    }
    if (newConfig.template !== undefined) {
      channelConfig.template = newConfig.template;
    }
    if (newConfig.customTemplate !== undefined) {
      channelConfig.customTemplate = newConfig.customTemplate;
    }
    if (newConfig.tts) {
      channelConfig.tts = { ...(channelConfig.tts || {}), ...newConfig.tts };
    }
    if (newConfig.ducking) {
      channelConfig.ducking = { ...(channelConfig.ducking || {}), ...newConfig.ducking };
    }
    if (newConfig.mode !== undefined) {
      channelConfig.mode = newConfig.mode;
    }

    this._saveConfig();
    this.emit('channelConfigChanged', channelId, this.getChannelConfig(channelId));
    
    return this.getChannelConfig(channelId);
  }

  testAnnouncement(channelId, text) {
    const channelConfig = this._getChannelConfig(channelId);
    const testText = text || '这是一条语音播报测试。';
    
    if (channelConfig.mode === 'server' && this.ttsAvailable) {
      this._playServerAnnouncement(channelId, testText, channelConfig);
    } else {
      this._triggerClientAnnouncement(channelId, testText, channelConfig);
    }
    
    return { text: testText, config: channelConfig };
  }

  _saveConfig() {
    try {
      const configPath = path.join(__dirname, '../config.json');
      const fullConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      fullConfig.announcements = {
        enabled: this.config.enabled,
        mode: this.config.mode,
        template: this.config.template,
        customTemplate: this.config.customTemplate,
        tts: this.config.tts,
        ducking: this.config.ducking,
        channels: this.config.channels
      };
      fs.writeFileSync(configPath, JSON.stringify(fullConfig, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to save announcement config:', err);
    }
  }

  getAllChannelConfigs() {
    const result = {};
    for (const channel of this.channelManager.getAllChannels()) {
      result[channel.id] = this.getChannelConfig(channel.id);
    }
    return result;
  }

  getAnnouncementState(channelId) {
    return this.announcementState.get(channelId) || null;
  }
}

module.exports = AnnouncementManager;
