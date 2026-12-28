'use strict';

const net = require('net');
const crypto = require('crypto');
const EventEmitter = require('events');

const OPCODE = {
  HANDSHAKE: 0,
  FRAME: 1,
  CLOSE: 2,
  PING: 3,
  PONG: 4,
};

const VALID_ACTIVITY_TYPES = new Set([0, 2, 3, 5]);
const VALID_DISPLAY_TYPES = new Set([0, 1, 2]);

function encodePacket(opcode, payload) {
  const json = JSON.stringify(payload);
  const data = Buffer.from(json, 'utf8');
  const packet = Buffer.alloc(8 + data.length);
  packet.writeInt32LE(opcode, 0);
  packet.writeInt32LE(data.length, 4);
  data.copy(packet, 8);
  return packet;
}

function buildAvatarUrl(user) {
  if (!user || !user.id) return null;
  if (user.avatar) {
    const ext = user.avatar.startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.${ext}?size=128`;
  }
  try {
    if (user.discriminator && user.discriminator !== '0') {
      const idx = Number(user.discriminator) % 5;
      return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
    }
    const idx = Number((BigInt(user.id) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return 'https://cdn.discordapp.com/embed/avatars/0.png';
  }
}

function sanitizeText(value, maxLen = 128) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function isValidUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function buildActivityPayload(input = {}) {
  const warnings = [];
  const errors = [];

  const type = Number(input.type);
  const activityType = VALID_ACTIVITY_TYPES.has(type) ? type : 0;

  const displayTypeRaw = Number(input.statusDisplayType);
  const statusDisplayType = VALID_DISPLAY_TYPES.has(displayTypeRaw) ? displayTypeRaw : 0;

  const name = sanitizeText(input.appName || input.name, 128);
  const details = sanitizeText(input.details, 128);
  const detailsUrl = sanitizeText(input.detailsUrl, 256);
  const state = sanitizeText(input.state, 128);
  const stateUrl = sanitizeText(input.stateUrl, 256);

  if (details && details.length < 2) {
    errors.push('El texto principal (Detalles) debe tener al menos 2 caracteres.');
  }
  if (state && state.length < 2) {
    errors.push('El texto secundario (Estado) debe tener al menos 2 caracteres.');
  }
  if (detailsUrl && !isValidUrl(detailsUrl)) {
    errors.push('La URL de Detalles debe empezar por https:// o http://');
  }
  if (stateUrl && !isValidUrl(stateUrl)) {
    errors.push('La URL de Estado debe empezar por https:// o http://');
  }

  const activity = {
    type: activityType,
    instance: false,
  };

  if (name) activity.name = name;
  if (statusDisplayType !== 0) activity.status_display_type = statusDisplayType;
  if (details) activity.details = details;
  if (details && detailsUrl) activity.details_url = detailsUrl;
  if (state) activity.state = state;
  if (state && stateUrl) activity.state_url = stateUrl;

  // Assets
  const largeImage = sanitizeText(input.largeImage, 512);
  const largeText = sanitizeText(input.largeText, 128);
  const largeUrl = sanitizeText(input.largeUrl, 256);
  const smallImage = sanitizeText(input.smallImage, 512);
  const smallText = sanitizeText(input.smallText, 128);
  const smallUrl = sanitizeText(input.smallUrl, 256);

  if (largeUrl && !isValidUrl(largeUrl)) {
    errors.push('La URL de la imagen grande debe empezar por https:// o http://');
  }
  if (smallUrl && !isValidUrl(smallUrl)) {
    errors.push('La URL de la imagen pequeña debe empezar por https:// o http://');
  }

  const assets = {};
  if (largeImage) assets.large_image = largeImage;
  if (largeText) {
    if (largeText.length < 2) {
      warnings.push('El texto de la imagen grande necesita al menos 2 caracteres; se omitió.');
    } else if (largeImage) {
      assets.large_text = largeText;
    }
  }
  if (largeImage && largeUrl) assets.large_url = largeUrl;
  if (smallImage) assets.small_image = smallImage;
  if (smallText) {
    if (smallText.length < 2) {
      warnings.push('El texto de la imagen pequeña necesita al menos 2 caracteres; se omitió.');
    } else if (smallImage) {
      assets.small_text = smallText;
    }
  }
  if (smallImage && smallUrl) assets.small_url = smallUrl;
  if (Object.keys(assets).length > 0) {
    activity.assets = assets;
  }

  // Timestamps
  // Default is "elapsed" (runs normally from the beginning with no bar or countdown).
  const rawMode = input.timerMode || 'elapsed';
  const timerMode = rawMode === 'progress' || rawMode === 'none' ? rawMode : 'elapsed';
  const nowSec = Math.floor(Date.now() / 1000);

  if (timerMode === 'elapsed') {
    const startSec = Number.isFinite(Number(input._sessionStart)) && Number(input._sessionStart) > 0
      ? Math.floor(Number(input._sessionStart))
      : nowSec;
    activity.timestamps = { start: startSec };
  } else if (timerMode === 'progress') {
    const durationSec = Math.max(10, Math.min(60 * 60 * 24, Number(input.durationSeconds) || 180));
    const elapsedSec = Math.max(0, Math.min(durationSec, Number(input.elapsedSeconds) || 0));
    const startSec = nowSec - Math.floor(elapsedSec);
    activity.timestamps = {
      start: startSec,
      end: startSec + Math.floor(durationSec),
    };
  }

  // Party (Discord displays Party on Playing activities)
  if (input.partyEnabled) {
    const current = Math.max(1, Math.floor(Number(input.partySize) || 1));
    const max = Math.max(current, Math.floor(Number(input.partyMax) || current));
    activity.party = {
      id: 'local_presence_party',
      size: [current, Math.min(9999, max)],
    };
    if (activityType !== 0) {
      warnings.push('Discord suele mostrar el contador de Party (ej. 1 de 2) solo en actividades "Jugando".');
    }
  }

  // Buttons (max 2)
  const rawButtons = Array.isArray(input.buttons) ? input.buttons.slice(0, 2) : [];
  const buttons = [];
  rawButtons.forEach((btn, idx) => {
    const label = sanitizeText(btn && btn.label, 32);
    const url = sanitizeText(btn && btn.url, 512);
    if (!label && !url) return;
    if (!label || !url) {
      errors.push(`El botón ${idx + 1} necesita tanto texto como URL.`);
      return;
    }
    if (!isValidUrl(url)) {
      errors.push(`La URL del botón ${idx + 1} debe empezar por https:// o http://`);
      return;
    }
    buttons.push({ label, url });
  });
  if (buttons.length > 0) {
    activity.buttons = buttons;
  }

  // Check completely empty
  const hasContent =
    activity.details ||
    activity.state ||
    activity.assets ||
    activity.timestamps ||
    activity.party ||
    activity.buttons;

  if (!hasContent) {
    errors.push('Agrega al menos un texto, imagen, temporizador o botón.');
  }

  return { activity, errors, warnings };
}

class DiscordIPCClient extends EventEmitter {
  constructor() {
    super();
    this.socket = null;
    this.clientId = null;
    this.status = 'disconnected'; // disconnected | connecting | connected | error
    this.lastError = null;
    this.user = null;
    this.activeActivity = null;
    this.buffer = Buffer.alloc(0);
    this.pending = new Map();
    this.connectPromise = null;
    this.handshakeTimer = null;
    this.manualDisconnect = false;

    // Voice call sync (OAuth2 RPC)
    this.accessToken = null;
    this.voiceAuthorized = false;
    this.voiceSubscribed = false;
    this.voiceChannelId = null;
    this.voiceChannelName = null;
    this.voiceCount = 0;
    this.voiceRefreshTimer = null;
  }

  getVoiceState() {
    return {
      authorized: this.voiceAuthorized,
      subscribed: this.voiceSubscribed,
      inCall: Boolean(this.voiceChannelId),
      channelId: this.voiceChannelId,
      channelName: this.voiceChannelName,
      count: this.voiceCount,
    };
  }

  getState() {
    return {
      status: this.status,
      clientId: this.clientId,
      lastError: this.lastError,
      user: this.user,
      activeActivity: this.activeActivity,
      voice: this.getVoiceState(),
    };
  }

  _setStatus(status, error = null) {
    this.status = status;
    this.lastError = error;
    this.emit('state', this.getState());
  }

  _pipePath(index) {
    if (process.platform === 'win32') {
      return `\\\\.\\pipe\\discord-ipc-${index}`;
    }
    const base =
      process.env.XDG_RUNTIME_DIR ||
      process.env.TMPDIR ||
      process.env.TMP ||
      process.env.TEMP ||
      '/tmp';
    return `${base}/discord-ipc-${index}`;
  }

  async _openAvailablePipe() {
    for (let i = 0; i < 10; i++) {
      const pipe = this._pipePath(i);
      const sock = await new Promise((resolve) => {
        const s = net.createConnection(pipe);
        const onError = () => {
          s.removeAllListeners();
          s.destroy();
          resolve(null);
        };
        s.once('error', onError);
        s.once('connect', () => {
          s.removeListener('error', onError);
          resolve(s);
        });
      });
      if (sock) return { socket: sock, pipe };
    }
    return null;
  }

  async connect(clientId) {
    const cleanId = String(clientId || '').trim();
    if (!/^\d{15,22}$/.test(cleanId)) {
      const msg = 'El Client ID debe ser un número de 15 a 22 dígitos (copiado del Discord Developer Portal).';
      this._setStatus('error', msg);
      throw new Error(msg);
    }

    if (this.status === 'connected' && this.clientId === cleanId && this.socket) {
      return this.getState();
    }

    if (this.connectPromise) {
      await this.connectPromise.catch(() => {});
      if (this.status === 'connected' && this.clientId === cleanId) {
        return this.getState();
      }
    }

    this.manualDisconnect = false;
    await this.disconnect(false);
    this.clientId = cleanId;
    this._setStatus('connecting', null);

    this.connectPromise = (async () => {
      const opened = await this._openAvailablePipe();
      if (!opened) {
        const msg = 'No se encontró Discord abierto en tu PC. Abre la app de escritorio de Discord e inténtalo de nuevo.';
        this._setStatus('error', msg);
        throw new Error(msg);
      }

      const { socket } = opened;
      this.socket = socket;
      this.buffer = Buffer.alloc(0);

      socket.on('data', (chunk) => this._onData(chunk));
      socket.on('error', (err) => {
        if (!this.manualDisconnect) {
          this.emit('log', { level: 'error', message: `Error de IPC: ${err.message}` });
        }
      });
      socket.on('close', () => {
        this._clearPending('Conexión cerrada con Discord.');
        if (this.handshakeTimer) {
          clearTimeout(this.handshakeTimer);
          this.handshakeTimer = null;
        }
        const wasConnected = this.status === 'connected';
        this.socket = null;
        this.activeActivity = null;
        if (this.manualDisconnect) {
          this.user = null;
          this._setStatus('disconnected', null);
        } else if (wasConnected) {
          this.user = null;
          this._setStatus('disconnected', 'Discord se desconectó o se cerró.');
        }
      });

      return await new Promise((resolve, reject) => {
        let settled = false;

        const finishError = (message) => {
          if (settled) return;
          settled = true;
          if (this.handshakeTimer) {
            clearTimeout(this.handshakeTimer);
            this.handshakeTimer = null;
          }
          this._setStatus('error', message);
          if (this.socket) {
            try { this.socket.destroy(); } catch {}
            this.socket = null;
          }
          reject(new Error(message));
        };

        this.handshakeTimer = setTimeout(() => {
          finishError('Tiempo de espera agotado al conectar con Discord. Verifica que el Client ID sea válido.');
        }, 7000);

        const onReady = (user) => {
          if (settled) return;
          settled = true;
          if (this.handshakeTimer) {
            clearTimeout(this.handshakeTimer);
            this.handshakeTimer = null;
          }
          this.removeListener('internal_error', onInternalErr);
          this.user = user;
          this._setStatus('connected', null);
          this.emit('log', {
            level: 'success',
            message: `Conectado como ${user.global_name || user.username}.`,
          });
          resolve(this.getState());
        };

        const onInternalErr = (message) => {
          this.removeListener('internal_ready', onReady);
          finishError(message);
        };

        this.once('internal_ready', onReady);
        this.once('internal_error', onInternalErr);

        try {
          socket.write(encodePacket(OPCODE.HANDSHAKE, { v: 1, client_id: cleanId }));
        } catch (err) {
          this.removeListener('internal_ready', onReady);
          this.removeListener('internal_error', onInternalErr);
          finishError(`No se pudo iniciar el saludo con Discord: ${err.message}`);
        }
      });
    })();

    try {
      return await this.connectPromise;
    } finally {
      this.connectPromise = null;
    }
  }

  _onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);

    while (this.buffer.length >= 8) {
      const opcode = this.buffer.readInt32LE(0);
      const length = this.buffer.readInt32LE(4);
      if (length < 0 || length > 10 * 1024 * 1024) {
        this.emit('internal_error', 'Paquete inválido recibido de Discord.');
        if (this.socket) this.socket.destroy();
        return;
      }
      if (this.buffer.length < 8 + length) return;

      const raw = this.buffer.slice(8, 8 + length).toString('utf8');
      this.buffer = this.buffer.slice(8 + length);

      let payload;
      try {
        payload = JSON.parse(raw);
      } catch {
        continue;
      }

      if (opcode === OPCODE.PING) {
        if (this.socket) {
          this.socket.write(encodePacket(OPCODE.PONG, payload));
        }
        continue;
      }

      if (opcode === OPCODE.CLOSE) {
        const msg = payload.code === 4000
          ? 'Client ID inválido. Revisa el Application ID en el Discord Developer Portal.'
          : (payload.message || 'Discord cerró la conexión.');
        this.emit('internal_error', msg);
        continue;
      }

      if (opcode === OPCODE.FRAME) {
        if (payload.cmd === 'DISPATCH' && payload.evt === 'READY') {
          const u = (payload.data && payload.data.user) || {};
          this.emit('internal_ready', {
            id: u.id || '',
            username: u.username || 'usuario',
            global_name: u.global_name || u.username || 'Usuario de Discord',
            discriminator: u.discriminator || '0',
            avatarUrl: buildAvatarUrl(u),
          });
          continue;
        }

        if (
          payload.cmd === 'DISPATCH' &&
          (payload.evt === 'VOICE_CHANNEL_SELECT' ||
            payload.evt === 'VOICE_STATE_CREATE' ||
            payload.evt === 'VOICE_STATE_DELETE')
        ) {
          this._handleVoiceDispatch(payload.evt, payload.data);
          continue;
        }

        if (payload.nonce && this.pending.has(payload.nonce)) {
          const handler = this.pending.get(payload.nonce);
          this.pending.delete(payload.nonce);
          clearTimeout(handler.timer);
          if (payload.evt === 'ERROR') {
            const errMsg = (payload.data && payload.data.message) || 'Discord rechazó la solicitud.';
            handler.reject(new Error(errMsg));
          } else {
            handler.resolve(payload);
          }
        }
      }
    }
  }

  _clearPending(reason) {
    for (const [, handler] of this.pending.entries()) {
      clearTimeout(handler.timer);
      handler.reject(new Error(reason));
    }
    this.pending.clear();
  }

  _request(cmd, args = {}, evt = undefined, timeoutMs = 6000) {
    if (!this.socket || this.status !== 'connected') {
      return Promise.reject(new Error('No estás conectado a Discord.'));
    }
    const nonce = crypto.randomUUID();
    const packet = evt ? { cmd, args, evt, nonce } : { cmd, args, nonce };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new Error('Discord no respondió a tiempo.'));
      }, timeoutMs);
      this.pending.set(nonce, { resolve, reject, timer });
      try {
        this.socket.write(encodePacket(OPCODE.FRAME, packet));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(nonce);
        reject(err);
      }
    });
  }

  _resetVoiceState() {
    if (this.voiceRefreshTimer) {
      clearTimeout(this.voiceRefreshTimer);
      this.voiceRefreshTimer = null;
    }
    this.accessToken = null;
    this.voiceAuthorized = false;
    this.voiceSubscribed = false;
    this.voiceChannelId = null;
    this.voiceChannelName = null;
    this.voiceCount = 0;
  }

  _handleVoiceDispatch(evt, data) {
    if (!this.voiceAuthorized) return;
    if (evt === 'VOICE_CHANNEL_SELECT') {
      const newChannelId = (data && data.channel_id) || null;
      if (newChannelId !== this.voiceChannelId) {
        const oldChannelId = this.voiceChannelId;
        this.voiceChannelId = newChannelId;
        if (oldChannelId) {
          this._unsubscribeChannelVoice(oldChannelId).catch(() => {});
        }
        if (newChannelId) {
          this._subscribeChannelVoice(newChannelId).catch(() => {});
        }
      }
    }
    // Debounce to always query the authoritative voice_states list from Discord
    if (this.voiceRefreshTimer) clearTimeout(this.voiceRefreshTimer);
    this.voiceRefreshTimer = setTimeout(() => {
      this.voiceRefreshTimer = null;
      this.refreshVoiceChannel().catch(() => {});
    }, 250);
  }

  async _subscribeChannelVoice(channelId) {
    if (!channelId || !this.voiceAuthorized) return;
    await this._request('SUBSCRIBE', { channel_id: channelId }, 'VOICE_STATE_CREATE');
    await this._request('SUBSCRIBE', { channel_id: channelId }, 'VOICE_STATE_DELETE');
  }

  async _unsubscribeChannelVoice(channelId) {
    if (!channelId || !this.socket || this.status !== 'connected') return;
    await this._request('UNSUBSCRIBE', { channel_id: channelId }, 'VOICE_STATE_CREATE');
    await this._request('UNSUBSCRIBE', { channel_id: channelId }, 'VOICE_STATE_DELETE');
  }

  async authorizeVoice(clientSecret, redirectUri) {
    const secret = String(clientSecret || '').trim();
    if (!secret) {
      throw new Error('Ingresa el Client Secret de tu aplicación del Discord Developer Portal.');
    }
    if (this.status !== 'connected' || !this.clientId) {
      throw new Error('Primero conecta con Discord usando tu Client ID.');
    }

    // If already authorized in this IPC session, just ensure subscribed and refresh
    if (!this.voiceAuthorized) {
      this.emit('log', {
        level: 'info',
        message: 'Esperando tu autorización en Discord (revisa el cuadro emergente)...',
      });

      const authRes = await this._request(
        'AUTHORIZE',
        {
          client_id: this.clientId,
          scopes: ['rpc', 'rpc.voice.read'],
        },
        undefined,
        45000
      );

      const code = authRes && authRes.data && authRes.data.code;
      if (!code) {
        throw new Error('No se recibió el código de autorización de Discord.');
      }

      const tokenBody = new URLSearchParams({
        client_id: this.clientId,
        client_secret: secret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: redirectUri,
      });

      const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });

      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        const detail = tokenJson.error_description || tokenJson.error || `HTTP ${tokenRes.status}`;
        throw new Error(
          `No se pudo autorizar con Discord (${detail}). Verifica tu Client Secret y que la Redirect URI esté agregada en OAuth2.`
        );
      }

      this.accessToken = tokenJson.access_token;
      await this._request('AUTHENTICATE', { access_token: this.accessToken });
      this.voiceAuthorized = true;
    }

    return this.resumeVoiceSync();
  }

  // PKCE tokens are received through Discord's browser authorization flow,
  // not the legacy IPC AUTHORIZE command used for the user's own app.
  async authorizeVoiceWithToken(token, clientId, stillValid = () => true) {
    if (this.status !== 'connected' || this.clientId !== clientId || !stillValid()) {
      throw new Error('La conexión con Discord cambió. Autoriza de nuevo.');
    }
    const socket = this.socket;
    await this._request('AUTHENTICATE', { access_token: token });
    if (this.socket !== socket || this.clientId !== clientId || !stillValid()) {
      throw new Error('La autorización se canceló.');
    }
    this.accessToken = token;
    this.voiceAuthorized = true;
    return this.resumeVoiceSync();
  }

  async resumeVoiceSync() {
    if (!this.voiceAuthorized || this.status !== 'connected') throw new Error('Primero autoriza el acceso a voz.');
    if (!this.voiceSubscribed) {
      await this._request('SUBSCRIBE', {}, 'VOICE_CHANNEL_SELECT');
      this.voiceSubscribed = true;
    }

    const voice = await this.refreshVoiceChannel();
    if (voice.channelId) {
      await this._subscribeChannelVoice(voice.channelId).catch(() => {});
    }
    this.emit('log', {
      level: 'success',
      message: voice.inCall
        ? `Llamada sincronizada: "${voice.channelName || 'Voz'}" (${voice.count} personas).`
        : 'Sincronización de voz lista. Entra a una llamada para actualizar el Party.',
    });
    return voice;
  }

  async refreshVoiceChannel() {
    if (!this.voiceAuthorized || this.status !== 'connected') {
      return this.getVoiceState();
    }
    const res = await this._request('GET_SELECTED_VOICE_CHANNEL', {});
    const data = res && res.data;
    const prevChannelId = this.voiceChannelId;

    if (data && data.id) {
      const states = Array.isArray(data.voice_states) ? data.voice_states : [];
      this.voiceChannelId = data.id;
      this.voiceChannelName = data.name || 'Llamada de voz';
      this.voiceCount = states.length;
      if (prevChannelId !== data.id) {
        if (prevChannelId) {
          this._unsubscribeChannelVoice(prevChannelId).catch(() => {});
        }
        this._subscribeChannelVoice(data.id).catch(() => {});
      }
    } else {
      if (prevChannelId) {
        this._unsubscribeChannelVoice(prevChannelId).catch(() => {});
      }
      this.voiceChannelId = null;
      this.voiceChannelName = null;
      this.voiceCount = 0;
    }

    const voice = this.getVoiceState();
    this.emit('voice', voice);
    this.emit('state', this.getState());
    return voice;
  }

  async stopVoiceSync() {
    if (this.voiceRefreshTimer) {
      clearTimeout(this.voiceRefreshTimer);
      this.voiceRefreshTimer = null;
    }
    if (this.voiceChannelId) {
      await this._unsubscribeChannelVoice(this.voiceChannelId).catch(() => {});
    }
    if (this.voiceSubscribed && this.socket && this.status === 'connected') {
      await this._request('UNSUBSCRIBE', {}, 'VOICE_CHANNEL_SELECT').catch(() => {});
    }
    this.voiceSubscribed = false;
    this.voiceChannelId = null;
    this.voiceChannelName = null;
    this.voiceCount = 0;
    const voice = this.getVoiceState();
    this.emit('voice', voice);
    this.emit('state', this.getState());
  }

  async setActivity(input) {
    const { activity, errors, warnings } = buildActivityPayload(input);
    if (errors.length > 0) {
      const err = new Error(errors[0]);
      err.details = errors;
      throw err;
    }

    await this._request('SET_ACTIVITY', {
      pid: process.pid,
      activity,
    });

    this.activeActivity = activity;
    this.emit('state', this.getState());
    this.emit('log', {
      level: warnings.length ? 'warn' : 'success',
      message: warnings.length
        ? `Rich Presence actualizado (aviso: ${warnings[0]})`
        : 'Rich Presence actualizado en Discord.',
    });
    return { activity, warnings };
  }

  async clearActivity() {
    if (!this.socket || this.status !== 'connected') {
      this.activeActivity = null;
      this.emit('state', this.getState());
      return;
    }
    await this._request('SET_ACTIVITY', {
      pid: process.pid,
    });
    this.activeActivity = null;
    this.emit('state', this.getState());
    this.emit('log', { level: 'info', message: 'Rich Presence limpiado.' });
  }

  async disconnect(markManual = true) {
    if (markManual) this.manualDisconnect = true;
    this._resetVoiceState();
    this._clearPending('Desconectado.');
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.socket) {
      const s = this.socket;
      this.socket = null;
      try {
        s.end(encodePacket(OPCODE.CLOSE, { v: 1, client_id: this.clientId || '' }));
      } catch {}
      try {
        s.destroy();
      } catch {}
    }
    this.activeActivity = null;
    if (markManual) {
      this.user = null;
      this._setStatus('disconnected', null);
      this.emit('log', { level: 'info', message: 'Desconectado de Discord.' });
    }
  }
}

module.exports = {
  DiscordIPCClient,
  buildActivityPayload,
  encodePacket,
  OPCODE,
};
