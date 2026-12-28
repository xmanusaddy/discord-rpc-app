'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const crypto = require('crypto');
const { DiscordIPCClient } = require('./discord-ipc');
const { createUpdateChecker, openReleasesPage } = require('./update-check');
const { createVoicePkce } = require('./voice-pkce');
const checkForUpdates = createUpdateChecker();
const voicePkce = createVoicePkce();
const rawPublicId = require('./package.json').discordApplicationId || '';
const PUBLIC_CLIENT_ID = /^\d{15,22}$/.test(rawPublicId) ? rawPublicId : '';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT) || 47291;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.PRESENCE_DATA_DIR
  ? path.resolve(process.env.PRESENCE_DATA_DIR)
  : __dirname;
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const TRAY_SCRIPT = path.join(__dirname, 'tray.ps1');

const SHOULD_OPEN = process.argv.includes('--open');
const NO_TRAY = process.argv.includes('--no-tray');

const ALLOWED_HOSTS = new Set([`${HOST}:${PORT}`, `localhost:${PORT}`]);
const ALLOWED_ORIGINS = new Set([`http://${HOST}:${PORT}`, `http://localhost:${PORT}`]);

const STATIC_FILES = new Map([
  ['/', { file: path.join(PUBLIC_DIR, 'index.html'), type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: path.join(PUBLIC_DIR, 'index.html'), type: 'text/html; charset=utf-8' }],
  ['/style.css', { file: path.join(PUBLIC_DIR, 'style.css'), type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: path.join(PUBLIC_DIR, 'app.js'), type: 'application/javascript; charset=utf-8' }],
  ['/presence.png', { file: path.join(PUBLIC_DIR, 'presence.png'), type: 'image/png' }],
  ['/presence.ico', { file: path.join(PUBLIC_DIR, 'presence.ico'), type: 'image/x-icon' }],
]);

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
};

const DEFAULT_PRESETS = [
  {
    id: 'preset-music',
    name: 'Escuchando música',
    emoji: '🎧',
    data: {
      appName: 'YouTube Music',
      type: 2,
      statusDisplayType: 0,
      details: 'Rick Astley',
      detailsUrl: '',
      state: 'Never Gonna Give You Up',
      stateUrl: '',
      largeImage: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      largeText: 'Whenever You Need Somebody',
      largeUrl: '',
      smallImage: 'https://cdn.rcd.gg/PreMiD/resources/play.png',
      smallText: 'Reproduciendo',
      smallUrl: '',
      timerMode: 'elapsed',
      durationSeconds: 180,
      elapsedSeconds: 0,
      partyEnabled: false,
      partySize: 1,
      partyMax: 2,
      buttons: [
        { label: 'Escuchar junto a mí', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ' },
        { label: '', url: '' },
      ],
    },
  },
  {
    id: 'preset-gaming',
    name: 'Jugando en dúo',
    emoji: '🎮',
    data: {
      appName: 'Valorant',
      type: 0,
      statusDisplayType: 0,
      details: 'Competitivo',
      detailsUrl: '',
      state: 'En partida',
      stateUrl: '',
      largeImage: '',
      largeText: 'Ascent',
      largeUrl: '',
      smallImage: '',
      smallText: 'En cola',
      smallUrl: '',
      timerMode: 'elapsed',
      durationSeconds: 180,
      elapsedSeconds: 0,
      partyEnabled: true,
      partySize: 1,
      partyMax: 2,
      buttons: [
        { label: '', url: '' },
        { label: '', url: '' },
      ],
    },
  },
  {
    id: 'preset-coding',
    name: 'Programando',
    emoji: '💻',
    data: {
      appName: 'VS Code',
      type: 0,
      statusDisplayType: 0,
      details: 'Construyendo un proyecto local',
      detailsUrl: '',
      state: 'En modo concentración',
      stateUrl: '',
      largeImage: 'https://raw.githubusercontent.com/leonardssh/vscord/main/assets/icons/js.png',
      largeText: 'JavaScript',
      largeUrl: '',
      smallImage: '',
      smallText: '',
      smallUrl: '',
      timerMode: 'elapsed',
      durationSeconds: 180,
      elapsedSeconds: 0,
      partyEnabled: false,
      partySize: 1,
      partyMax: 4,
      buttons: [
        { label: 'Mi GitHub', url: 'https://github.com' },
        { label: '', url: '' },
      ],
    },
  },
];

// Whitelist draft properties to prevent prototype pollution / unexpected keys.
function sanitizeDraft(input, fallback = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const str = (key, max = 512) => {
    const val = src[key] !== undefined ? src[key] : fallback[key];
    return typeof val === 'string' ? val.slice(0, max) : '';
  };
  const num = (key, def, min, max) => {
    const raw = src[key] !== undefined ? src[key] : fallback[key];
    const n = Number(raw);
    if (!Number.isFinite(n)) return def;
    return Math.max(min, Math.min(max, Math.floor(n)));
  };
  const rawMode = str('timerMode', 20);
  const timerMode = rawMode === 'progress' || rawMode === 'none' ? rawMode : 'elapsed';

  const rawButtons = Array.isArray(src.buttons)
    ? src.buttons
    : (Array.isArray(fallback.buttons) ? fallback.buttons : []);
  const buttons = [0, 1].map((i) => {
    const b = rawButtons[i] && typeof rawButtons[i] === 'object' ? rawButtons[i] : {};
    return {
      label: typeof b.label === 'string' ? b.label.slice(0, 32) : '',
      url: typeof b.url === 'string' ? b.url.trim().slice(0, 512) : '',
    };
  });

  const type = num('type', 0, 0, 5);
  const validType = [0, 2, 3, 5].includes(type) ? type : 0;
  const displayType = num('statusDisplayType', 0, 0, 2);

  return {
    appName: str('appName', 128),
    type: validType,
    statusDisplayType: displayType,
    details: str('details', 128),
    detailsUrl: str('detailsUrl', 256),
    state: str('state', 128),
    stateUrl: str('stateUrl', 256),
    largeImage: str('largeImage', 512),
    largeText: str('largeText', 128),
    largeUrl: str('largeUrl', 256),
    smallImage: str('smallImage', 512),
    smallText: str('smallText', 128),
    smallUrl: str('smallUrl', 256),
    timerMode,
    durationSeconds: num('durationSeconds', 180, 10, 86400),
    elapsedSeconds: num('elapsedSeconds', 0, 0, 86400),
    partyEnabled: Boolean(src.partyEnabled !== undefined ? src.partyEnabled : fallback.partyEnabled),
    partySize: num('partySize', 1, 1, 9999),
    partyMax: num('partyMax', 2, 1, 9999),
    buttons,
  };
}

function sanitizeConfig(input, fallback = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const clientId = typeof src.clientId === 'string' ? src.clientId.trim().slice(0, 32) : (fallback.clientId || '');
  const clientSecret = typeof src.clientSecret === 'string' && src.clientSecret.trim()
    ? src.clientSecret.trim().slice(0, 128)
    : (clientId !== (fallback.clientId || '') && fallback.clientId ? '' : (fallback.clientSecret || ''));
  const requestedMode = ['quick', 'custom'].includes(src.connectionMode)
    ? src.connectionMode : (fallback.connectionMode || (clientId ? 'custom' : 'quick'));
  const connectionMode = requestedMode === 'quick' && PUBLIC_CLIENT_ID ? 'quick' : 'custom';
  const accent = typeof src.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.accent)
    ? src.accent
    : (fallback.accent || '#63d8b5');
  const previewMode = src.previewMode === 'compact' || src.previewMode === 'profile'
    ? src.previewMode
    : (fallback.previewMode || 'profile');
  const voiceMaxMode = src.voiceMaxMode === 'match' || src.voiceMaxMode === 'fixed'
    ? src.voiceMaxMode
    : (fallback.voiceMaxMode || 'match');
  return {
    connectionMode,
    clientId,
    clientSecret,
    voiceMaxMode,
    autoReconnect: typeof src.autoReconnect === 'boolean' ? src.autoReconnect : Boolean(fallback.autoReconnect),
    autoApply: typeof src.autoApply === 'boolean' ? src.autoApply : Boolean(fallback.autoApply),
    accent,
    previewMode,
  };
}

function effectiveClientId(config = store.config) {
  return config.connectionMode === 'quick' ? PUBLIC_CLIENT_ID : config.clientId;
}

function setConnectionConfig(body) {
  const next = sanitizeConfig({ clientId: body.clientId, connectionMode: body.connectionMode }, store.config);
  if ((ipc.status === 'connected' || ipc.status === 'connecting') && effectiveClientId(next) !== effectiveClientId()) {
    throw new Error('Desconecta Discord antes de cambiar la aplicación de conexión.');
  }
  if (next.connectionMode !== store.config.connectionMode || next.clientId !== store.config.clientId) voicePkce.cancel();
  store.config = next;
  return effectiveClientId();
}

function getPublicConfig() {
  const { clientSecret, ...rest } = store.config;
  return {
    ...rest,
    quickAvailable: Boolean(PUBLIC_CLIENT_ID),
    hasClientSecret: Boolean(clientSecret),
    redirectUri: `http://${HOST}:${PORT}`,
  };
}

function createDefaultStore() {
  return {
    config: {
      connectionMode: PUBLIC_CLIENT_ID ? 'quick' : 'custom',
      clientId: '',
      clientSecret: '',
      voiceMaxMode: 'match',
      autoReconnect: false,
      autoApply: false,
      accent: '#63d8b5',
      previewMode: 'profile',
    },
    draft: sanitizeDraft({ appName: 'Presence', type: 0, timerMode: 'elapsed' }),
    presets: DEFAULT_PRESETS.map((p) => ({ ...p, data: sanitizeDraft(p.data) })),
  };
}

function saveStore(data) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, DATA_FILE);
  } catch (err) {
    console.error('No se pudo guardar data.json:', err.message);
  }
}

function loadStore() {
  try {
    if (!fs.existsSync(DATA_FILE)) {
      const initial = createDefaultStore();
      saveStore(initial);
      return initial;
    }
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    const defaults = createDefaultStore();
    const presets = Array.isArray(parsed.presets)
      ? parsed.presets
          .filter((p) => p && typeof p.name === 'string' && p.data && typeof p.data === 'object')
          .slice(0, 100)
          .map((p) => ({
            id: typeof p.id === 'string' && p.id ? p.id.slice(0, 64) : `preset-${crypto.randomUUID().slice(0, 8)}`,
            name: String(p.name).trim().slice(0, 40) || 'Preset',
            emoji: String(p.emoji || '✨').trim().slice(0, 4) || '✨',
            data: sanitizeDraft(p.data),
          }))
      : defaults.presets;

    return {
      config: sanitizeConfig({ ...parsed.config, connectionMode: parsed.config?.connectionMode || (parsed.config?.clientId ? 'custom' : defaults.config.connectionMode) }, defaults.config),
      draft: sanitizeDraft(parsed.draft, defaults.draft),
      presets,
    };
  } catch {
    return createDefaultStore();
  }
}

const store = loadStore();
const ipc = new DiscordIPCClient();
const sseClients = new Set();
const logs = [];
let reconnectTimer = null;
let sessionStart = null;
let presenceEnabled = false;
// Always start disconnected. Auto-reconnect only activates AFTER the user connects in this session.
let sessionAuthorized = false;
let voiceSyncActive = false;
let lastAppliedPartyKey = null;
let trayProcess = null;
let shuttingDown = false;
const shutdownWindowTitle = `Presence - Cerrando (${process.pid})`;

function applyVoicePartyToDraft(baseDraft, voice) {
  if (!voiceSyncActive || !voice || !voice.authorized) return baseDraft;
  if (!voice.inCall || voice.count < 1) {
    return { ...baseDraft, partyEnabled: false };
  }
  const count = Math.max(1, Math.min(9999, Math.floor(voice.count)));
  const max = store.config.voiceMaxMode === 'fixed'
    ? Math.max(count, Math.max(1, Number(baseDraft.partyMax) || count))
    : count;
  return {
    ...baseDraft,
    partyEnabled: true,
    partySize: count,
    partyMax: max,
  };
}

function addLog(entry) {
  const item = {
    time: new Date().toLocaleTimeString('es-ES', { hour12: false }),
    level: entry.level || 'info',
    message: entry.message || '',
  };
  logs.unshift(item);
  if (logs.length > 25) logs.pop();
  broadcast('log', item);
}

function getFullStatus() {
  return {
    ipc: ipc.getState(),
    config: getPublicConfig(),
    draft: store.draft,
    presets: store.presets,
    logs,
    sessionStart,
    presenceEnabled,
    voiceSyncActive,
  };
}

function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

function beginShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  voicePkce.cancel();
  clearReconnect();
  sessionAuthorized = false;
  voiceSyncActive = false;
  presenceEnabled = false;
  saveStore(store);
  // Notify every open interface, not just the window which initiated the exit.
  // Closing an SSE connection on its own (the window X) never triggers this.
  broadcast('shutdown', { windowTitle: shutdownWindowTitle });
  setTimeout(async () => {
    // Discord can occasionally stop responding. A stalled IPC request must
    // not leave the server and its tray icon alive indefinitely.
    const forceExit = setTimeout(() => process.exit(0), 4500);
    let deadline;
    try {
      await Promise.race([
        ipc.clearActivity().catch(() => {}),
        new Promise((resolve) => { deadline = setTimeout(resolve, 2000); }),
      ]);
    } finally {
      clearTimeout(deadline);
      try { await ipc.disconnect(true); } catch {}
    }
    // The tray watches this server process and will close any remaining
    // Presence app-mode windows before disposing its own icon. Do not kill it.
    for (const clientRes of sseClients) {
      try { clientRes.end(); } catch {}
    }
    sseClients.clear();
    server.close(() => {
      clearTimeout(forceExit);
      process.exit(0);
    });
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  }, 250);
}

ipc.on('state', (state) => {
  if (state.status === 'disconnected') {
    voicePkce.cancel();
    voiceSyncActive = false;
    lastAppliedPartyKey = null;
  }
  broadcast('state', { ipc: state, sessionStart, presenceEnabled, voiceSyncActive });
  if (
    state.status === 'disconnected' &&
    sessionAuthorized &&
    store.config.autoReconnect &&
    effectiveClientId() &&
    !ipc.manualDisconnect
  ) {
    scheduleReconnect();
  }
});

ipc.on('voice', async (voice) => {
  if (!voiceSyncActive || !presenceEnabled || ipc.status !== 'connected') {
    broadcast('state', { ipc: ipc.getState(), sessionStart, presenceEnabled, voiceSyncActive });
    return;
  }
  const effective = applyVoicePartyToDraft(store.draft, voice);
  const partyKey = effective.partyEnabled
    ? `${effective.partySize}/${effective.partyMax}`
    : 'none';
  if (partyKey === lastAppliedPartyKey) return;
  lastAppliedPartyKey = partyKey;
  try {
    await ipc.setActivity({ ...effective, _sessionStart: sessionStart });
    addLog({
      level: 'info',
      message: effective.partyEnabled
        ? `Party actualizado automáticamente: ${effective.partySize} de ${effective.partyMax}.`
        : 'Saliste de la llamada: Party ocultado.',
    });
  } catch (err) {
    addLog({ level: 'warn', message: `No se pudo actualizar el Party: ${err.message}` });
  }
});

ipc.on('log', (entry) => addLog(entry));

function scheduleReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = null;
    if (!sessionAuthorized || !store.config.autoReconnect || !effectiveClientId() || ipc.manualDisconnect) return;
    if (ipc.status === 'connected' || ipc.status === 'connecting') return;
    try {
      await ipc.connect(effectiveClientId());
      if (presenceEnabled && store.draft) {
        await ipc.setActivity({ ...store.draft, _sessionStart: sessionStart });
      }
    } catch {
      if (sessionAuthorized && store.config.autoReconnect && !ipc.manualDisconnect) {
        scheduleReconnect();
      }
    }
  }, 5000);
}

function clearReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

async function activateVoice(voice) {
  voiceSyncActive = true;
  lastAppliedPartyKey = null;
  if (presenceEnabled && ipc.status === 'connected') {
    const effective = applyVoicePartyToDraft(store.draft, voice);
    lastAppliedPartyKey = effective.partyEnabled ? `${effective.partySize}/${effective.partyMax}` : 'none';
    await ipc.setActivity({ ...effective, _sessionStart: sessionStart }).catch(() => {});
  }
  broadcast('state', { ipc: ipc.getState(), sessionStart, presenceEnabled, voiceSyncActive });
  return { ok: true, voice, voiceSyncActive, ipc: ipc.getState(), config: getPublicConfig() };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function isTrustedRequest(req, isMutating) {
  const host = String(req.headers.host || '').toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) return false;

  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(String(origin).toLowerCase())) {
    return false;
  }

  // Block cross-site form/fetch requests without JSON content-type or our local header.
  if (isMutating) {
    const hasLocalHeader = req.headers['x-presence-local'] === '1';
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    const isJson = ct.startsWith('application/json');
    if (!hasLocalHeader && !isJson) return false;
  }

  return true;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > 512 * 1024) {
        reject(new Error('Solicitud demasiado grande.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        reject(new Error('JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const entry = STATIC_FILES.get(reqPath);
  if (!entry) {
    res.writeHead(404, SECURITY_HEADERS);
    res.end('Not found');
    return;
  }
  fs.readFile(entry.file, (err, content) => {
    if (err) {
      res.writeHead(404, SECURITY_HEADERS);
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': entry.type,
      'Cache-Control': 'no-store',
    });
    res.end(content);
  });
}

async function handleApi(req, res, url) {
  const { pathname } = url;

  if (req.method === 'POST' && pathname === '/api/shutdown') {
    if (!shuttingDown) {
      const body = await readJsonBody(req);
      // Only the UI may send an optional last edited draft; the tray sends {}.
      if (!shuttingDown && body.draft && typeof body.draft === 'object') {
        store.draft = sanitizeDraft(body.draft);
        store.config = sanitizeConfig({ clientId: body.clientId }, store.config);
      }
    }
    sendJson(res, 200, { ok: true, windowTitle: shutdownWindowTitle });
    beginShutdown();
    return;
  }
  if (shuttingDown) {
    return sendJson(res, 503, { ok: false, error: 'Presence se está cerrando.' });
  }

  if (req.method === 'GET' && pathname === '/api/updates') {
    return sendJson(res, 200, await checkForUpdates());
  }

  if (req.method === 'POST' && pathname === '/api/updates/open') {
    await openReleasesPage();
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET' && pathname === '/api/status') {
    return sendJson(res, 200, getFullStatus());
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    if (sseClients.size >= 10) {
      return sendJson(res, 429, { ok: false, error: 'Demasiadas ventanas abiertas.' });
    }
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`event: init\ndata: ${JSON.stringify(getFullStatus())}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/connect') {
    const body = await readJsonBody(req);
    const clientId = setConnectionConfig(body);
    saveStore(store);
    clearReconnect();
    const state = await ipc.connect(clientId);
    sessionAuthorized = true;
    return sendJson(res, 200, { ok: true, ipc: state, config: getPublicConfig() });
  }

  if (req.method === 'POST' && pathname === '/api/disconnect') {
    voicePkce.cancel();
    clearReconnect();
    sessionAuthorized = false;
    voiceSyncActive = false;
    lastAppliedPartyKey = null;
    presenceEnabled = false;
    sessionStart = null;
    await ipc.disconnect(true);
    return sendJson(res, 200, { ok: true, ipc: ipc.getState(), voiceSyncActive });
  }

  if (req.method === 'POST' && pathname === '/api/voice/authorize') {
    const body = await readJsonBody(req);
    if (store.config.connectionMode !== 'custom') {
      return sendJson(res, 400, { ok: false, error: 'La conexión rápida usa la autorización segura de Discord, sin Client Secret.' });
    }
    const clientId = setConnectionConfig(body);
    const incomingSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
    if (incomingSecret) store.config.clientSecret = incomingSecret.slice(0, 128);
    if (body.voiceMaxMode === 'match' || body.voiceMaxMode === 'fixed') {
      store.config.voiceMaxMode = body.voiceMaxMode;
    }
    saveStore(store);

    if (!store.config.clientSecret) {
      return sendJson(res, 400, {
        ok: false,
        error: 'Pega tu Client Secret del Discord Developer Portal (OAuth2) para autorizar.',
      });
    }

    if (ipc.status !== 'connected') {
      if (!store.config.clientId) {
        return sendJson(res, 400, { ok: false, error: 'Primero ingresa tu Client ID de Discord.' });
      }
      clearReconnect();
      await ipc.connect(store.config.clientId);
      sessionAuthorized = true;
    }

    const redirectUri = `http://${HOST}:${PORT}`;
    const voice = await ipc.authorizeVoice(store.config.clientSecret, redirectUri);
    return sendJson(res, 200, await activateVoice(voice));
  }

  if (req.method === 'POST' && pathname === '/api/voice/pkce/start') {
    const body = await readJsonBody(req);
    if (!PUBLIC_CLIENT_ID || store.config.connectionMode !== 'quick') {
      return sendJson(res, 400, { ok: false, error: 'La autorización rápida requiere la aplicación oficial de Presence.' });
    }
    if (body.voiceMaxMode === 'match' || body.voiceMaxMode === 'fixed') store.config.voiceMaxMode = body.voiceMaxMode;
    saveStore(store);
    if (ipc.status !== 'connected' || ipc.clientId !== PUBLIC_CLIENT_ID) {
      clearReconnect();
      await ipc.connect(PUBLIC_CLIENT_ID);
      sessionAuthorized = true;
    }
    if (ipc.voiceAuthorized) {
      return sendJson(res, 200, await activateVoice(await ipc.resumeVoiceSync()));
    }
    return sendJson(res, 200, { ok: true, ...voicePkce.start(PUBLIC_CLIENT_ID, `http://${HOST}:${PORT}/oauth/callback`) });
  }

  if (req.method === 'GET' && pathname === '/api/voice/pkce/status') {
    return sendJson(res, 200, voicePkce.getStatus());
  }

  if (req.method === 'POST' && pathname === '/api/voice/pkce/cancel') {
    voicePkce.cancel();
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'POST' && pathname === '/api/voice/stop') {
    voicePkce.cancel();
    voiceSyncActive = false;
    lastAppliedPartyKey = null;
    await ipc.stopVoiceSync();
    if (presenceEnabled && ipc.status === 'connected') {
      await ipc.setActivity({ ...store.draft, _sessionStart: sessionStart }).catch(() => {});
    }
    broadcast('state', { ipc: ipc.getState(), sessionStart, presenceEnabled, voiceSyncActive });
    return sendJson(res, 200, { ok: true, voiceSyncActive, ipc: ipc.getState() });
  }

  if (req.method === 'POST' && pathname === '/api/voice/clear-secret') {
    store.config.clientSecret = '';
    saveStore(store);
    return sendJson(res, 200, { ok: true, config: getPublicConfig() });
  }

  if (req.method === 'POST' && pathname === '/api/activity') {
    const body = await readJsonBody(req);
    const activityData = sanitizeDraft(body.data || body, store.draft);
    const clientId = setConnectionConfig(body);
    const resetTimer = Boolean(body.resetTimer);

    store.draft = activityData;
    saveStore(store);

    if (ipc.status !== 'connected' || (clientId && ipc.clientId !== clientId)) {
      if (!clientId) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Primero ingresa tu Client ID de Discord (tienes una guía rápida arriba).',
        });
      }
      clearReconnect();
      await ipc.connect(clientId);
      sessionAuthorized = true;
    }

    if (resetTimer || !sessionStart || activityData.timerMode !== 'elapsed') {
      sessionStart = Math.floor(Date.now() / 1000);
    }

    const effective = applyVoicePartyToDraft(store.draft, ipc.getVoiceState());
    if (voiceSyncActive) {
      lastAppliedPartyKey = effective.partyEnabled
        ? `${effective.partySize}/${effective.partyMax}`
        : 'none';
    }

    const result = await ipc.setActivity({ ...effective, _sessionStart: sessionStart });
    presenceEnabled = true;
    broadcast('state', { ipc: ipc.getState(), sessionStart, presenceEnabled, voiceSyncActive });
    return sendJson(res, 200, {
      ok: true,
      activity: result.activity,
      warnings: result.warnings,
      sessionStart,
      presenceEnabled,
      voiceSyncActive,
      ipc: ipc.getState(),
    });
  }

  if (req.method === 'POST' && pathname === '/api/clear') {
    presenceEnabled = false;
    sessionStart = null;
    lastAppliedPartyKey = null;
    await ipc.clearActivity();
    broadcast('state', { ipc: ipc.getState(), sessionStart, presenceEnabled, voiceSyncActive });
    return sendJson(res, 200, { ok: true, presenceEnabled });
  }

  if (req.method === 'POST' && pathname === '/api/config') {
    const body = await readJsonBody(req);
    if (typeof body.clientId === 'string' || typeof body.connectionMode === 'string') setConnectionConfig(body);
    store.config = sanitizeConfig(body, store.config);
    if (body.draft && typeof body.draft === 'object') {
      store.draft = sanitizeDraft(body.draft, store.draft);
    }
    saveStore(store);
    return sendJson(res, 200, { ok: true, config: getPublicConfig() });
  }

  if (req.method === 'POST' && pathname === '/api/presets') {
    const body = await readJsonBody(req);
    const name = String(body.name || '').trim().slice(0, 40);
    const emoji = String(body.emoji || '✨').trim().slice(0, 4) || '✨';
    if (!name || !body.data || typeof body.data !== 'object') {
      return sendJson(res, 400, { ok: false, error: 'El preset necesita un nombre y datos válidos.' });
    }
    const data = sanitizeDraft(body.data);
    const existingId = body.id ? String(body.id) : null;
    let preset;
    if (existingId) {
      const idx = store.presets.findIndex((p) => p.id === existingId);
      if (idx >= 0) {
        store.presets[idx] = { id: existingId, name, emoji, data };
        preset = store.presets[idx];
      }
    }
    if (!preset) {
      if (store.presets.length >= 100) {
        return sendJson(res, 400, { ok: false, error: 'Alcanzaste el límite de 100 presets.' });
      }
      preset = { id: `preset-${crypto.randomUUID().slice(0, 8)}`, name, emoji, data };
      store.presets.unshift(preset);
    }
    saveStore(store);
    addLog({ level: 'info', message: `Preset guardado: "${name}".` });
    return sendJson(res, 200, { ok: true, preset, presets: store.presets });
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/presets/')) {
    const id = decodeURIComponent(pathname.slice('/api/presets/'.length));
    const before = store.presets.length;
    store.presets = store.presets.filter((p) => p.id !== id);
    if (store.presets.length !== before) {
      saveStore(store);
      addLog({ level: 'info', message: 'Preset eliminado.' });
    }
    return sendJson(res, 200, { ok: true, presets: store.presets });
  }

  if (req.method === 'POST' && pathname === '/api/presets/import') {
    const body = await readJsonBody(req);
    if (!Array.isArray(body.presets)) {
      return sendJson(res, 400, { ok: false, error: 'Archivo de presets inválido.' });
    }
    const valid = body.presets
      .filter((p) => p && typeof p.name === 'string' && p.data && typeof p.data === 'object')
      .slice(0, 50)
      .map((p) => ({
        id: `preset-${crypto.randomUUID().slice(0, 8)}`,
        name: String(p.name).trim().slice(0, 40) || 'Preset',
        emoji: String(p.emoji || '✨').trim().slice(0, 4) || '✨',
        data: sanitizeDraft(p.data),
      }));
    store.presets = [...valid, ...store.presets].slice(0, 100);
    saveStore(store);
    addLog({ level: 'success', message: `${valid.length} preset(s) importado(s).` });
    return sendJson(res, 200, { ok: true, presets: store.presets });
  }

  return sendJson(res, 404, { ok: false, error: 'Ruta no encontrada.' });
}

function startSystemTray() {
  if (process.platform !== 'win32' || NO_TRAY || !fs.existsSync(TRAY_SCRIPT)) return;
  try {
    trayProcess = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-STA',
        '-WindowStyle',
        'Hidden',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        TRAY_SCRIPT,
        '-Port',
        String(PORT),
        '-ServerPid',
        String(process.pid),
      ],
      { detached: false, stdio: 'ignore', windowsHide: true }
    );
    trayProcess.on('error', () => { trayProcess = null; });
    trayProcess.on('exit', () => { trayProcess = null; });
  } catch {
    trayProcess = null;
  }
}

function openAppWindow(url) {
  if (process.platform === 'win32') {
    const edgePaths = [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const browser = edgePaths.find((p) => fs.existsSync(p));
    if (browser) {
      const child = spawn(
        browser,
        [`--app=${url}`, '--window-size=1080,700', '--disable-extensions'],
        { detached: true, stdio: 'ignore' }
      );
      child.unref();
      return;
    }
    const fallback = spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
    fallback.unref();
    return;
  }
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(opener, [url], { detached: true, stdio: 'ignore' });
  child.unref();
}

const server = http.createServer(async (req, res) => {
  const isApi = (req.url || '').startsWith('/api/');
  const isMutating = isApi && req.method !== 'GET' && req.method !== 'HEAD';

  if (!isTrustedRequest(req, isMutating)) {
    sendJson(res, 403, { ok: false, error: 'Solicitud bloqueada por seguridad local.' });
    return;
  }

  let url;
  try {
    url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  } catch {
    sendJson(res, 400, { ok: false, error: 'URL inválida.' });
    return;
  }

  try {
    if (req.method === 'GET' && url.pathname === '/oauth/callback') {
      // Only a valid, unexpired one-time state can exchange the OAuth code.
      // Redirect immediately after handling; never expose tokens to the page.
      await voicePkce.complete(url.searchParams, async (token, clientId, stillValid) => {
        if (shuttingDown || store.config.connectionMode !== 'quick' || clientId !== PUBLIC_CLIENT_ID) throw new Error('Cancelled');
        const voice = await ipc.authorizeVoiceWithToken(token, clientId, stillValid);
        if (!stillValid() || shuttingDown || store.config.connectionMode !== 'quick') throw new Error('Cancelled');
        await activateVoice(voice);
      });
      res.writeHead(303, { ...SECURITY_HEADERS, 'Cache-Control': 'no-store', Location: '/oauth/result' });
      res.end();
      return;
    }
    if (req.method === 'GET' && url.pathname === '/oauth/result') {
      res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Presence</title><style>body{background:#101415;color:#edf6f3;font:16px system-ui;display:grid;place-items:center;min-height:90vh;margin:20px;text-align:center}main{max-width:420px}h1{color:#63d8b5}</style><main><h1>Presence</h1><p>Vuelve a la ventana de Presence para ver el resultado de la autorización.</p><p>Puedes cerrar esta pestaña.</p></main></html>');
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
      return;
    }
    serveStatic(url.pathname, res);
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      error: err.message || 'Error inesperado.',
      details: err.details || undefined,
    });
  }
});

// Keep SSE connections alive
setInterval(() => {
  for (const res of sseClients) {
    try { res.write(': ping\n\n'); } catch { sseClients.delete(res); }
  }
}, 20000).unref();

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    const url = `http://${HOST}:${PORT}`;
    console.log(`La app ya está ejecutándose en ${url}`);
    if (SHOULD_OPEN) openAppWindow(url);
    process.exit(0);
  }
  console.error('Error al iniciar servidor:', err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`Presence local activo en ${url} (inicia desconectado)`);
  addLog({ level: 'info', message: 'Servidor listo (inicia desconectado).' });
  startSystemTray();
  if (SHOULD_OPEN) {
    openAppWindow(url);
  }
});

process.on('SIGINT', beginShutdown);
process.on('SIGTERM', beginShutdown);
