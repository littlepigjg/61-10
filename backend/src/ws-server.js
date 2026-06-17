const WebSocket = require('ws');

class WebSocketServer {
  constructor(port, channelManager, ffmpegAvailable = false, announcementManager = null) {
    this.port = port;
    this.channelManager = channelManager;
    this.ffmpegAvailable = ffmpegAvailable;
    this.announcementManager = announcementManager;
    this.wss = null;
    this.clients = new Map();
  }

  start() {
    this.wss = new WebSocket.Server({ port: this.port });

    this.wss.on('connection', (ws) => {
      let clientChannel = null;

      ws.on('message', (message) => {
        try {
          const data = JSON.parse(message);

          switch (data.action) {
            case 'join':
              clientChannel = data.channelId;
              ws._channelId = clientChannel;
              this.sendChannelStatus(ws, clientChannel);
              break;

            case 'leave':
              clientChannel = null;
              ws._channelId = null;
              break;

            case 'control':
              this.handleControl(ws, data);
              break;

            case 'getStatus':
              this.sendChannelStatus(ws, data.channelId || clientChannel);
              break;
          }
        } catch (e) {
          console.error('WebSocket message error:', e);
        }
      });

      ws.on('close', () => {
      });
    });

    this.channelManager.on('play', (channelId, track) => {
      this.broadcastToChannel(channelId, {
        type: 'trackChange',
        channelId,
        track: { title: track.title, filename: track.filename },
        isPlaying: true
      });
    });

    this.channelManager.on('pause', (channelId) => {
      this.broadcastToChannel(channelId, {
        type: 'statusChange',
        channelId,
        isPlaying: false
      });
    });

    this.channelManager.on('resume', (channelId) => {
      this.broadcastToChannel(channelId, {
        type: 'statusChange',
        channelId,
        isPlaying: true
      });
    });

    this.channelManager.on('volume', (channelId, volume) => {
      this.broadcastToChannel(channelId, {
        type: 'volumeChange',
        channelId,
        volume
      });
    });

    this.channelManager.on('listeners', (channelId, listeners) => {
      this.broadcastToChannel(channelId, {
        type: 'listenersChange',
        channelId,
        listeners
      });
    });

    if (this.announcementManager) {
      this.announcementManager.on('clientAnnouncement', (channelId, data) => {
        this.broadcastToChannel(channelId, {
          type: 'announcement',
          channelId,
          text: data.text,
          config: data.config
        });
      });

      this.announcementManager.on('announcementStart', (channelId, data) => {
        this.broadcastToChannel(channelId, {
          type: 'announcementStart',
          channelId,
          text: data.text,
          config: data.config
        });
      });

      this.announcementManager.on('announcementEnd', (channelId) => {
        this.broadcastToChannel(channelId, {
          type: 'announcementEnd',
          channelId
        });
      });

      this.announcementManager.on('configChanged', (config) => {
        this.broadcastAll({
          type: 'announcementConfigChanged',
          global: true,
          config
        });
      });

      this.announcementManager.on('channelConfigChanged', (channelId, config) => {
        this.broadcastToChannel(channelId, {
          type: 'announcementConfigChanged',
          channelId,
          global: false,
          config
        });
      });
    }

    console.log(`WebSocket server running on port ${this.port}`);
  }

  handleControl(ws, data) {
    const { channelId, command, params } = data;

    switch (command) {
      case 'play':
        this.channelManager.play(channelId, params?.index);
        break;
      case 'pause':
        this.channelManager.pause(channelId);
        break;
      case 'resume':
        this.channelManager.resume(channelId);
        break;
      case 'next':
        this.channelManager.next(channelId);
        break;
      case 'prev':
        this.channelManager.prev(channelId);
        break;
      case 'volume':
        this.channelManager.setVolume(channelId, params?.volume);
        break;
      case 'setAnnouncementConfig':
        if (this.announcementManager) {
          if (params?.global) {
            this.announcementManager.setGlobalConfig(params.config);
          } else {
            this.announcementManager.setChannelConfig(channelId, params.config);
          }
        }
        break;
      case 'testAnnouncement':
        if (this.announcementManager) {
          this.announcementManager.testAnnouncement(channelId, params?.text);
        }
        break;
      case 'getAnnouncementConfig':
        if (this.announcementManager) {
          const config = params?.global 
            ? this.announcementManager.getGlobalConfig()
            : this.announcementManager.getChannelConfig(channelId);
          ws.send(JSON.stringify({
            type: 'announcementConfig',
            channelId,
            global: params?.global || false,
            config
          }));
        }
        break;
    }
  }

  broadcastToChannel(channelId, message) {
    const data = JSON.stringify(message);
    this.wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN && client._channelId === channelId) {
        client.send(data);
      }
    });
  }

  broadcastAll(message) {
    const data = JSON.stringify(message);
    this.wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(data);
      }
    });
  }

  sendChannelStatus(ws, channelId) {
    const channel = this.channelManager.getChannel(channelId);
    if (!channel) return;

    const status = {
      type: 'status',
      channelId,
      name: channel.name,
      isPlaying: channel.isPlaying,
      currentTrack: channel.currentTrack ? {
        title: channel.currentTrack.title,
        filename: channel.currentTrack.filename
      } : null,
      volume: channel.volume,
      listeners: channel.listeners,
      playlist: channel.playlist.map((t, i) => ({
        index: i,
        title: t.title,
        filename: t.filename
      })),
      currentIndex: channel.currentIndex,
      ffmpegAvailable: this.ffmpegAvailable
    };

    if (this.announcementManager) {
      status.announcementConfig = this.announcementManager.getChannelConfig(channelId);
      status.announcementGlobalConfig = this.announcementManager.getGlobalConfig();
    }

    ws.send(JSON.stringify(status));
  }

  stop() {
    if (this.wss) {
      this.wss.close();
    }
  }
}

module.exports = WebSocketServer;
