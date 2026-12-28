'use strict';

const TYPE_PREFIX = {
  0: 'JUGANDO A',
  2: 'ESCUCHANDO',
  3: 'VIENDO',
  5: 'COMPITIENDO EN',
};

const state = {
  ipc: { status: 'disconnected', user: null, lastError: null, activeActivity: null, voice: null },
  config: { connectionMode: 'custom', quickAvailable: false, clientId: '', hasClientSecret: false, voiceMaxMode: 'match', redirectUri: 'http://127.0.0.1:47291', autoReconnect: false, autoApply: false, accent: '#63d8b5', previewMode: 'profile' },
  draft: {},
  presets: [],
  sessionStart: null,
  presenceEnabled: false,
  voiceSyncActive: false,
  partyEnabled: false,
  timerMode: 'elapsed',
  previewTimerStart: Math.floor(Date.now() / 1000),
};

const $ = (id) => document.getElementById(id);

let autoApplyTimer = null;
let draftSaveTimer = null;
let updateResult = null;
let updateLoading = false;
let closingWindow = false;
let eventStream = null;
let previewTimer = null;
let voiceAuthPoll = null;
let voiceAuthPending = false;

function connectionPayload() {
  return state.config.connectionMode === 'quick'
    ? { connectionMode: 'quick' }
    : { connectionMode: 'custom', clientId: $('clientId').value.trim() };
}

function renderConnectionMode() {
  const quick = state.config.connectionMode === 'quick' && state.config.quickAvailable;
  const busy = ['connected', 'connecting'].includes(state.ipc.status);
  $('quickConnectionOption').disabled = !state.config.quickAvailable;
  $('connectionMode').value = quick ? 'quick' : 'custom';
  $('connectionMode').disabled = busy || voiceAuthPending;
  $('customClientField').classList.toggle('hidden', quick);
  $('clientId').disabled = busy;
  $('quickConnectionHint').classList.toggle('hidden', !quick);
  $('voiceSecretField').classList.toggle('hidden', quick);
  $('voiceRedirectField').classList.toggle('hidden', quick);
  $('voiceCustomHint').classList.toggle('hidden', quick);
  $('voiceQuickHint').classList.toggle('hidden', !quick);
}

function toast(message, type = 'info') {
  const stack = $('toastStack');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, 3400);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Presence-Local': '1',
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}

function renderUpdates() {
  const result = updateResult;
  const available = result?.status === 'available';
  const badge = $('updateBadge');
  badge.classList.toggle('update-available', available);
  $('updateBadgeText').textContent = available
    ? `Nueva v${result.latestVersion}`
    : (result?.currentVersion ? `v${result.currentVersion}` : 'Actualizaciones');
  badge.title = available ? `Actualización disponible: v${result.latestVersion}` : 'Buscar actualizaciones';
  badge.setAttribute('aria-label', badge.title);

  $('updateCurrent').textContent = result?.currentVersion ? `v${result.currentVersion}` : '—';
  $('updateLatestWrap').classList.toggle('hidden', !result?.latestVersion);
  $('updateLatest').textContent = result?.latestVersion ? `v${result.latestVersion}` : '—';
  const messages = {
    available: 'Hay una nueva versión disponible para descargar.',
    current: 'Tu versión está al día.',
    'no-release': 'Todavía no se encontró una release pública en GitHub.',
    unavailable: 'No se pudo comprobar la versión. Inténtalo de nuevo más tarde.',
  };
  $('updateStatus').textContent = updateLoading
    ? 'Consultando GitHub…'
    : (messages[result?.status] || messages.unavailable);

  $('updateNotesWrap').classList.toggle('hidden', !available);
  // GitHub release bodies are untrusted Markdown: display plain text, never HTML.
  $('updateNotesTitle').textContent = result?.releaseName || 'Novedades';
  $('updateNotes').textContent = result?.changelog || 'Esta release no incluye notas de cambios.';
  const download = $('updateDownload');
  download.classList.toggle('hidden', !result?.releasesUrl);
  if (result?.releasesUrl) download.href = result.releasesUrl;
  else download.removeAttribute('href');
  download.textContent = available ? 'Descargar en GitHub ↗' : 'Ver releases ↗';
  $('updateRetryBtn').disabled = updateLoading;
}

async function checkForUpdates() {
  if (updateLoading) return;
  updateLoading = true;
  renderUpdates();
  try {
    updateResult = await api('/api/updates');
  } catch {
    updateResult = { status: 'unavailable' };
  } finally {
    updateLoading = false;
    renderUpdates();
  }
}

function isUrl(str) {
  if (typeof str !== 'string') return false;
  try {
    const parsed = new URL(str.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function safeCssUrl(str) {
  if (!isUrl(str)) return '';
  try {
    const normalized = new URL(str.trim()).href;
    return `url("${normalized.replace(/["'()\\]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)}")`;
  } catch {
    return '';
  }
}

function formatClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

function colorLuminance(color) {
  const rgb = color.slice(1).match(/.{2}/g).map((part) => {
    const v = parseInt(part, 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

function accentInk(color) {
  const luminance = colorLuminance(color);
  const darkContrast = (luminance + 0.05) / (colorLuminance('#101415') + 0.05);
  const whiteContrast = 1.05 / (luminance + 0.05);
  if (darkContrast >= 4.5 && darkContrast >= whiteContrast) return '#101415';
  return whiteContrast >= 4.5 ? '#ffffff' : '#000000';
}

function setAccent(color) {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return;
  document.documentElement.style.setProperty('--accent', color);
  document.documentElement.style.setProperty('--accent-ink', accentInk(color));
  state.config.accent = color;
  document.querySelectorAll('.accent-dot').forEach((btn) => {
    const active = btn.dataset.accent.toLowerCase() === color.toLowerCase();
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function setOptionalFieldVisible(inputId, toggleBtnId, visible) {
  const input = $(inputId);
  const btn = $(toggleBtnId);
  input.classList.toggle('hidden', !visible);
  btn.textContent = visible ? 'Ocultar URL' : '+ Agregar URL';
}

function setPartyVisible(visible) {
  state.partyEnabled = visible;
  $('partyInputs').classList.toggle('hidden', !visible);
  $('togglePartyBtn').textContent = visible ? 'Quitar Party' : '+ Agregar Party';
}

function setButton2Visible(visible) {
  $('buttonCard2').classList.toggle('hidden', !visible);
  $('addBtn2Btn').classList.toggle('hidden', visible);
}

function setTimerMode(mode) {
  state.timerMode = mode === 'progress' || mode === 'none' ? mode : 'elapsed';
  const normalBtn = $('useNormalTimeBtn');
  const barBtn = $('toggleBarBtn');
  const hideBtn = $('toggleHideTimeBtn');
  const title = $('timerStatusTitle');
  const hint = $('timerStatusHint');

  normalBtn.className = `btn btn-sm ${state.timerMode === 'elapsed' ? 'btn-primary' : 'btn-soft'}`;
  barBtn.className = `btn btn-sm ${state.timerMode === 'progress' ? 'btn-primary' : 'btn-soft'}`;
  barBtn.textContent = state.timerMode === 'progress' ? 'Quitar barra' : '+ Agregar barra de progreso';
  hideBtn.className = `btn btn-sm ${state.timerMode === 'none' ? 'btn-primary' : 'btn-ghost'}`;
  hideBtn.textContent = state.timerMode === 'none' ? 'Mostrar tiempo' : 'Ocultar tiempo';

  if (state.timerMode === 'progress') {
    title.textContent = 'Barra de progreso activa';
    hint.innerHTML = 'Si no la quieres, pulsa <strong>Quitar barra</strong> y el tiempo correrá solo.';
  } else if (state.timerMode === 'none') {
    title.textContent = 'Tiempo oculto';
    hint.innerHTML = 'Pulsa <strong>Sin barra (tiempo normal)</strong> para que el contador corra solo.';
  } else {
    title.textContent = 'Tiempo normal activo';
    hint.innerHTML = 'El tiempo corre solo desde <strong>00:00</strong>, sin barra ni cuenta atrás.';
  }

  $('timerProgress').classList.toggle('hidden', state.timerMode !== 'progress');
  $('elapsedClockHint').textContent = formatClock(Number($('elapsedSeconds').value) || 0);
  $('durationClockHint').textContent = formatClock(Number($('durationSeconds').value) || 180);
}

function collectDraftFromForm() {
  return {
    appName: $('appName').value.trim(),
    type: Number($('activityType').value) || 0,
    statusDisplayType: Number($('statusDisplayType').value) || 0,
    details: $('details').value,
    detailsUrl: $('detailsUrl').value.trim(),
    state: $('state').value,
    stateUrl: $('stateUrl').value.trim(),
    largeImage: $('largeImage').value.trim(),
    largeText: $('largeText').value.trim(),
    largeUrl: $('largeUrl').value.trim(),
    smallImage: $('smallImage').value.trim(),
    smallText: $('smallText').value.trim(),
    smallUrl: $('smallUrl').value.trim(),
    timerMode: state.timerMode,
    elapsedSeconds: Math.max(0, Number($('elapsedSeconds').value) || 0),
    durationSeconds: Math.max(10, Number($('durationSeconds').value) || 180),
    partyEnabled: state.partyEnabled,
    partySize: Math.max(1, Number($('partySize').value) || 1),
    partyMax: Math.max(1, Number($('partyMax').value) || 2),
    buttons: [
      { label: $('btn1Label').value, url: $('btn1Url').value.trim() },
      { label: $('btn2Label').value, url: $('btn2Url').value.trim() },
    ],
  };
}

function applyDraftToForm(draft = {}) {
  $('activityType').value = String(draft.type ?? 0);
  $('appName').value = draft.appName || '';
  $('statusDisplayType').value = String(draft.statusDisplayType ?? 0);
  $('details').value = draft.details || '';
  $('detailsUrl').value = draft.detailsUrl || '';
  $('state').value = draft.state || '';
  $('stateUrl').value = draft.stateUrl || '';
  $('largeImage').value = draft.largeImage || '';
  $('largeText').value = draft.largeText || '';
  $('largeUrl').value = draft.largeUrl || '';
  $('smallImage').value = draft.smallImage || '';
  $('smallText').value = draft.smallText || '';
  $('smallUrl').value = draft.smallUrl || '';
  $('elapsedSeconds').value = draft.elapsedSeconds ?? 0;
  $('durationSeconds').value = draft.durationSeconds ?? 180;
  $('partySize').value = draft.partySize ?? 1;
  $('partyMax').value = draft.partyMax ?? 2;

  setPartyVisible(Boolean(draft.partyEnabled));
  setOptionalFieldVisible('detailsUrl', 'toggleDetailsUrlBtn', Boolean(draft.detailsUrl));
  setOptionalFieldVisible('stateUrl', 'toggleStateUrlBtn', Boolean(draft.stateUrl));
  setOptionalFieldVisible('largeUrl', 'toggleLargeUrlBtn', Boolean(draft.largeUrl));
  setOptionalFieldVisible('smallUrl', 'toggleSmallUrlBtn', Boolean(draft.smallUrl));

  const btns = Array.isArray(draft.buttons) ? draft.buttons : [];
  $('btn1Label').value = (btns[0] && btns[0].label) || '';
  $('btn1Url').value = (btns[0] && btns[0].url) || '';
  const b2Label = (btns[1] && btns[1].label) || '';
  const b2Url = (btns[1] && btns[1].url) || '';
  $('btn2Label').value = b2Label;
  $('btn2Url').value = b2Url;
  setButton2Visible(Boolean(b2Label || b2Url));

  const rawMode = draft.timerMode || 'elapsed';
  setTimerMode(rawMode === 'progress' || rawMode === 'none' ? rawMode : 'elapsed');

  updateCounters();
  updateAssetThumbs();
  renderPreview();
}

function syncConditionalUI() {
  $('elapsedClockHint').textContent = formatClock(Number($('elapsedSeconds').value) || 0);
  $('durationClockHint').textContent = formatClock(Number($('durationSeconds').value) || 180);
}

function updateCounters() {
  $('detailsCount').textContent = `${$('details').value.length}/128`;
  $('stateCount').textContent = `${$('state').value.length}/128`;
  $('btn1Count').textContent = `${$('btn1Label').value.length}/32`;
  $('btn2Count').textContent = `${$('btn2Label').value.length}/32`;
}

function updateAssetThumbs() {
  const setThumb = (elId, val) => {
    const el = $(elId);
    const cssUrl = safeCssUrl(val);
    if (cssUrl) {
      el.style.backgroundImage = cssUrl;
      el.classList.add('has-img');
    } else {
      el.style.backgroundImage = '';
      el.classList.remove('has-img');
    }
  };
  setThumb('largeThumb', $('largeImage').value.trim());
  setThumb('smallThumb', $('smallImage').value.trim());
}

function renderConnection() {
  const { status, user, lastError } = state.ipc;
  const pill = $('connPill');
  const label = $('connLabel');
  const avatar = $('connAvatar');
  const connectBtn = $('connectBtn');
  const isLive = state.presenceEnabled && status === 'connected';

  pill.classList.remove('connected', 'connecting', 'error');

  if (status === 'connected' && user) {
    pill.classList.add('connected');
    label.textContent = `@${user.username}`;
    if (user.avatarUrl) {
      avatar.src = user.avatarUrl;
      avatar.classList.remove('hidden');
    } else {
      avatar.classList.add('hidden');
    }
    connectBtn.textContent = 'Desconectar';
    $('dcDisplayName').textContent = user.global_name || user.username;
    $('dcUsername').textContent = `@${user.username}`;
    if (user.avatarUrl) {
      $('dcAvatar').src = user.avatarUrl;
      $('dcAvatar').classList.remove('hidden');
      $('dcAvatarFallback').classList.add('hidden');
    } else {
      $('dcAvatar').classList.add('hidden');
      $('dcAvatarFallback').textContent = (user.global_name || user.username || 'D')[0].toUpperCase();
      $('dcAvatarFallback').classList.remove('hidden');
    }
  } else if (status === 'connecting') {
    pill.classList.add('connecting');
    label.textContent = 'Conectando...';
    avatar.classList.add('hidden');
    connectBtn.textContent = 'Conectando...';
  } else if (status === 'error') {
    pill.classList.add('error');
    label.textContent = 'Sin conexión';
    pill.title = lastError || 'Error de conexión';
    avatar.classList.add('hidden');
    connectBtn.textContent = 'Reintentar';
    $('dcDisplayName').textContent = 'Tu Perfil de Discord';
    $('dcUsername').textContent = '@conectate_para_verlo';
    $('dcAvatar').classList.add('hidden');
    $('dcAvatarFallback').classList.remove('hidden');
  } else {
    label.textContent = 'Sin conectar';
    pill.title = 'Conecta con tu app de Discord de escritorio';
    avatar.classList.add('hidden');
    connectBtn.textContent = 'Conectar';
    $('dcDisplayName').textContent = 'Tu Perfil de Discord';
    $('dcUsername').textContent = '@conectate_para_verlo';
    $('dcAvatar').classList.add('hidden');
    $('dcAvatarFallback').classList.remove('hidden');
  }

  $('liveSpark').classList.toggle('hidden', !isLive);
  $('applyBtnText').textContent = isLive ? 'Actualizar' : 'Aplicar';
  $('clearBtn').disabled = !state.presenceEnabled && status !== 'connected';

  const badge = $('previewBadge');
  badge.textContent = isLive ? 'En vivo' : 'Editando';
  badge.classList.toggle('live', isLive);

  const strip = $('activeStrip');
  strip.classList.toggle('live', isLive);
  $('activeStripText').textContent = isLive
    ? `Activo en Discord como @${user.username}`
    : 'Sin estado activo en Discord';

  renderConnectionMode();
  renderVoiceStatus();
}

function renderVoiceStatus() {
  const voice = (state.ipc && state.ipc.voice) || {};
  const dot = $('voiceDot');
  const txt = $('voiceStatusText');
  const syncBtn = $('voiceSyncBtn');
  const stopBtn = $('voiceStopBtn');
  const secretInput = $('clientSecret');
  const clearSecretBtn = $('clearSecretBtn');

  dot.classList.remove('active', 'waiting');
  clearSecretBtn.classList.toggle('hidden', !state.config.hasClientSecret);
  secretInput.placeholder = state.config.hasClientSecret
    ? '•••••••• (guardado — escribe solo para cambiarlo)'
    : 'Developer Portal → OAuth2 → Client Secret';
  $('redirectUriBox').value = state.config.redirectUri || 'http://127.0.0.1:47291';
  $('voiceMaxMode').value = state.config.voiceMaxMode || 'match';

  if (voiceAuthPending) {
    syncBtn.disabled = true;
    syncBtn.textContent = 'Esperando autorización';
    txt.textContent = 'Completa la autorización en Discord.';
  } else if (state.voiceSyncActive && voice.authorized) {
    stopBtn.classList.remove('hidden');
    syncBtn.textContent = 'Actualizar llamada';
    if (voice.inCall) {
      dot.classList.add('active');
      txt.textContent = `En llamada «${voice.channelName || 'Voz'}»: ${voice.count} persona(s) — Party auto-actualizado.`;
    } else {
      dot.classList.add('waiting');
      txt.textContent = 'Sincronización activa. Entra a una llamada para detectar integrantes.';
    }
  } else {
    stopBtn.classList.add('hidden');
    syncBtn.textContent = 'Autorizar y sincronizar';
    txt.textContent = 'Desactivado · puedes configurar el Party manualmente.';
  }
}

function finishVoiceAuthorization(message = '') {
  clearTimeout(voiceAuthPoll);
  voiceAuthPoll = null;
  voiceAuthPending = false;
  $('voiceAuthorizeLink').classList.add('hidden');
  $('voiceAuthorizeLink').removeAttribute('href');
  $('voiceCancelBtn').classList.add('hidden');
  $('voiceSyncBtn').disabled = false;
  $('voiceAuthorizationStatus').classList.toggle('hidden', !message);
  $('voiceAuthorizationStatus').textContent = message;
  renderConnectionMode();
  renderVoiceStatus();
}

async function pollVoiceAuthorization() {
  if (!voiceAuthPending || closingWindow) return;
  try {
    const result = await api('/api/voice/pkce/status');
    if (!voiceAuthPending) return;
    if (result.status === 'success') {
      const data = await api('/api/status');
      state.ipc = data.ipc;
      state.voiceSyncActive = data.voiceSyncActive;
      state.config = data.config;
      finishVoiceAuthorization('Autorización completada.');
      renderConnection();
      toast('Sincronización de voz autorizada.', 'success');
      return;
    }
    if (result.status === 'error' || result.status === 'idle') {
      finishVoiceAuthorization(result.message || 'Autorización cancelada.');
      toast(result.message || 'Autorización cancelada.', 'warn');
      return;
    }
  } catch {
    finishVoiceAuthorization('No se pudo consultar la autorización. Inténtalo otra vez.');
    return;
  }
  voiceAuthPoll = setTimeout(pollVoiceAuthorization, 1000);
}

function setTextOrLink(el, text, url) {
  el.innerHTML = '';
  if (!text) return;
  if (isUrl(url)) {
    const a = document.createElement('a');
    a.className = 'dc-link';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = text;
    el.appendChild(a);
  } else {
    el.textContent = text;
  }
}

function renderPreview() {
  const d = collectDraftFromForm();
  state.draft = d;

  const card = $('dcCard');
  card.classList.toggle('compact', state.config.previewMode === 'compact');
  document.querySelectorAll('#previewModeGroup .mini-seg').forEach((b) => {
    const active = b.dataset.mode === state.config.previewMode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });

  const prefix = TYPE_PREFIX[d.type] || 'JUGANDO A';
  const displayName = d.appName || 'Tu Actividad';
  const isListeningOrWatching = d.type === 2 || d.type === 3;

  // Compact header mirrors real Discord ("LISTENING TO YOUTUBE MUSIC" / "ESCUCHANDO YOUTUBE MUSIC")
  $('dcActivityHeader').textContent = isListeningOrWatching
    ? `${prefix} ${displayName.toUpperCase()}`
    : prefix;

  // On Listening/Watching, app name is already in header so details leads cleanly
  const appNameEl = $('dcAppName');
  appNameEl.textContent = displayName;
  appNameEl.classList.toggle('hidden', isListeningOrWatching);

  const detailsEl = $('dcDetails');
  setTextOrLink(detailsEl, d.details, d.detailsUrl);
  detailsEl.style.fontWeight = isListeningOrWatching ? '700' : '400';
  detailsEl.style.color = isListeningOrWatching ? '#f2f3f5' : '#dbdee1';
  detailsEl.classList.toggle('hidden', !d.details);

  const stateEl = $('dcState');
  let stateText = d.state || '';
  if (d.partyEnabled && d.type === 0) {
    const cur = Math.max(1, d.partySize || 1);
    const max = Math.max(cur, d.partyMax || cur);
    stateText = stateText ? `${stateText} (${cur} de ${max})` : `(${cur} de ${max})`;
  }
  setTextOrLink(stateEl, stateText, d.stateUrl);
  stateEl.classList.toggle('hidden', !stateText);

  // On Listening/Watching, Discord displays large_text as the 3rd line (e.g. album name)
  const thirdEl = $('dcThirdLine');
  const showThird = isListeningOrWatching && Boolean(d.largeImage && d.largeText);
  thirdEl.textContent = showThird ? d.largeText : '';
  thirdEl.classList.toggle('hidden', !showThird);

  // Images
  const largeEl = $('dcLargeImg');
  largeEl.title = d.largeText || '';
  largeEl.classList.toggle('clickable', isUrl(d.largeUrl));
  largeEl.onclick = isUrl(d.largeUrl) ? () => window.open(d.largeUrl, '_blank', 'noreferrer') : null;
  const largeCss = safeCssUrl(d.largeImage);
  if (largeCss) {
    largeEl.style.backgroundImage = largeCss;
    largeEl.classList.add('has-img');
  } else {
    largeEl.style.backgroundImage = '';
    largeEl.classList.remove('has-img');
  }

  const smallEl = $('dcSmallImg');
  smallEl.title = d.smallText || '';
  smallEl.classList.toggle('clickable', isUrl(d.smallUrl));
  smallEl.onclick = isUrl(d.smallUrl) ? () => window.open(d.smallUrl, '_blank', 'noreferrer') : null;
  if (d.smallImage) {
    smallEl.classList.remove('hidden');
    smallEl.style.backgroundImage = safeCssUrl(d.smallImage);
  } else {
    smallEl.classList.add('hidden');
  }

  // Buttons
  const btnWrap = $('dcButtons');
  btnWrap.innerHTML = '';
  const validBtns = (d.buttons || []).filter((b) => b.label.trim());
  if (validBtns.length) {
    btnWrap.classList.remove('hidden');
    validBtns.forEach((b) => {
      const a = document.createElement('a');
      a.className = 'dc-btn';
      a.textContent = b.label.trim();
      if (isUrl(b.url)) {
        a.href = b.url;
        a.target = '_blank';
        a.rel = 'noreferrer';
      } else {
        a.href = '#';
        a.onclick = (e) => e.preventDefault();
      }
      btnWrap.appendChild(a);
    });
  } else {
    btnWrap.classList.add('hidden');
  }

  updatePreviewTimer();
}

function updatePreviewTimer() {
  const d = state.draft;
  const timerEl = $('dcTimer');
  const progWrap = $('dcProgressWrap');
  const nowSec = Math.floor(Date.now() / 1000);

  if (d.timerMode === 'none') {
    timerEl.classList.add('hidden');
    progWrap.classList.add('hidden');
    return;
  }

  if (d.timerMode === 'progress') {
    timerEl.classList.add('hidden');
    progWrap.classList.remove('hidden');
    const total = Math.max(10, Number(d.durationSeconds) || 180);
    const baseElapsed = Math.max(0, Math.min(total, Number(d.elapsedSeconds) || 0));
    const delta = Math.max(0, nowSec - state.previewTimerStart);
    const current = state.presenceEnabled ? Math.min(total, baseElapsed + delta) : baseElapsed;
    const pct = Math.min(100, Math.max(2, (current / total) * 100));
    $('dcProgElapsed').textContent = formatClock(current);
    $('dcProgTotal').textContent = formatClock(total);
    $('dcProgFill').style.width = `${pct}%`;
    return;
  }

  progWrap.classList.add('hidden');
  timerEl.classList.remove('hidden');
  const start = state.presenceEnabled && state.sessionStart ? state.sessionStart : state.previewTimerStart;
  timerEl.textContent = `${formatClock(nowSec - start)} transcurrido`;
}

function renderPresets() {
  const list = $('presetList');
  list.innerHTML = '';
  if (!state.presets.length) {
    const empty = document.createElement('div');
    empty.className = 'muted';
    empty.style.cssText = 'text-align:center;padding:18px;font-size:12px;';
    empty.textContent = 'Aún no tienes presets guardados.';
    list.appendChild(empty);
    return;
  }

  state.presets.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'preset-item';

    const emoji = document.createElement('div');
    emoji.className = 'preset-emoji';
    emoji.textContent = p.emoji || '✨';

    const meta = document.createElement('div');
    meta.className = 'preset-meta';
    const name = document.createElement('div');
    name.className = 'preset-name';
    name.textContent = p.name;
    const sub = document.createElement('div');
    sub.className = 'preset-sub';
    sub.textContent = [p.data.appName, p.data.details || p.data.state].filter(Boolean).join(' · ') || 'Preset';
    meta.append(name, sub);

    const actions = document.createElement('div');
    actions.className = 'preset-actions';

    const loadBtn = document.createElement('button');
    loadBtn.className = 'btn btn-ghost btn-xs';
    loadBtn.textContent = 'Cargar';
    loadBtn.onclick = () => {
      applyDraftToForm(p.data);
      state.previewTimerStart = Math.floor(Date.now() / 1000);
      scheduleDraftSave();
      toast(`Preset "${p.name}" cargado.`, 'info');
    };

    const useBtn = document.createElement('button');
    useBtn.className = 'btn btn-primary btn-xs';
    useBtn.textContent = 'Usar';
    useBtn.onclick = async () => {
      applyDraftToForm(p.data);
      state.previewTimerStart = Math.floor(Date.now() / 1000);
      await applyPresence(true);
    };

    const delBtn = document.createElement('button');
    delBtn.className = 'trash-btn';
    delBtn.title = 'Eliminar preset';
    delBtn.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/></svg>';
    delBtn.onclick = async () => {
      try {
        const res = await api(`/api/presets/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
        state.presets = res.presets;
        renderPresets();
        toast('Preset eliminado.', 'info');
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    actions.append(loadBtn, useBtn, delBtn);
    row.append(emoji, meta, actions);
    list.appendChild(row);
  });
}

function renderLogs(entries) {
  const list = $('logList');
  list.innerHTML = '';
  if (!entries.length) return;
  $('logLatest').textContent = entries[0].message;
  entries.slice(0, 20).forEach((entry) => {
    const row = document.createElement('div');
    row.className = `log-item ${entry.level || 'info'}`;
    const t = document.createElement('span');
    t.className = 'log-time';
    t.textContent = entry.time;
    const m = document.createElement('span');
    m.className = 'log-msg';
    m.textContent = entry.message;
    row.append(t, m);
    list.appendChild(row);
  });
}

function prependLog(entry) {
  const list = $('logList');
  $('logLatest').textContent = entry.message;
  const row = document.createElement('div');
  row.className = `log-item ${entry.level || 'info'}`;
  const t = document.createElement('span');
  t.className = 'log-time';
  t.textContent = entry.time;
  const m = document.createElement('span');
  m.className = 'log-msg';
  m.textContent = entry.message;
  row.append(t, m);
  list.prepend(row);
  while (list.children.length > 20) list.lastChild.remove();
}

function scheduleDraftSave() {
  if (closingWindow) return;
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(() => {
    draftSaveTimer = null;
    api('/api/config', {
      method: 'POST',
      body: JSON.stringify({
        ...connectionPayload(),
        draft: collectDraftFromForm(),
      }),
    }).catch(() => {});
  }, 400);
}

function scheduleAutoApply() {
  if (closingWindow || !state.config.autoApply || state.ipc.status !== 'connected') return;
  clearTimeout(autoApplyTimer);
  autoApplyTimer = setTimeout(() => {
    autoApplyTimer = null;
    if (!closingWindow) applyPresence(false, true);
  }, 950);
}

function closeInterface(data = {}) {
  if (closingWindow) return;
  closingWindow = true;
  clearTimeout(autoApplyTimer);
  clearTimeout(draftSaveTimer);
  clearInterval(previewTimer);
  clearTimeout(voiceAuthPoll);
  autoApplyTimer = draftSaveTimer = previewTimer = null;
  if (eventStream) eventStream.close();
  eventStream = null;
  // The tray can recognize this server-specific window if Chromium refuses
  // JavaScript's window.close(). Regular browser tabs are never force-closed.
  if (/^Presence - Cerrando \(\d+\)$/.test(data.windowTitle || '')) document.title = data.windowTitle;
  document.querySelector('.app-shell').classList.add('hidden');
  $('guideModal').classList.add('hidden');
  $('shutdownModal').classList.add('hidden');
  if ($('updateDialog').open) $('updateDialog').close();
  $('closedScreen').classList.remove('hidden');
  setTimeout(() => { try { window.close(); } catch {} }, 100);
}

function saveDraftOnWindowClose() {
  // Closing the window is not a full application shutdown.
  if (closingWindow || draftSaveTimer === null) return;
  clearTimeout(draftSaveTimer);
  draftSaveTimer = null;
  api('/api/config', {
    method: 'POST', keepalive: true,
    body: JSON.stringify({ ...connectionPayload(), draft: collectDraftFromForm() }),
  }).catch(() => {});
}

async function applyPresence(resetTimer = false, silent = false) {
  const data = collectDraftFromForm();
  try {
    const res = await api('/api/activity', {
      method: 'POST',
      body: JSON.stringify({ ...connectionPayload(), data, resetTimer }),
    });
    state.ipc = res.ipc;
    state.sessionStart = res.sessionStart;
    state.presenceEnabled = res.presenceEnabled;
    state.previewTimerStart = Math.floor(Date.now() / 1000);
    renderConnection();
    updatePreviewTimer();
    if (!silent) {
      if (res.warnings && res.warnings.length) {
        toast(res.warnings[0], 'warn');
      } else {
        toast('Rich Presence actualizado en Discord.', 'success');
      }
    }
  } catch (err) {
    toast(err.message, 'error');
    if (/Client ID/i.test(err.message)) $('clientId').focus();
  }
}

async function clearPresence() {
  try {
    await api('/api/clear', { method: 'POST' });
    state.presenceEnabled = false;
    state.sessionStart = null;
    renderConnection();
    updatePreviewTimer();
    toast('Estado limpiado.', 'info');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function toggleConnect() {
  if (state.ipc.status === 'connected') {
    try {
      await api('/api/disconnect', { method: 'POST' });
      if (voiceAuthPending) finishVoiceAuthorization();
      state.presenceEnabled = false;
      renderConnection();
      toast('Desconectado de Discord.', 'info');
    } catch (err) {
      toast(err.message, 'error');
    }
    return;
  }

  const connection = connectionPayload();
  if (connection.connectionMode === 'custom' && !connection.clientId) {
    toast('Pega tu Client ID primero (pulsa "¿Cómo lo obtengo?").', 'warn');
    $('clientId').focus();
    return;
  }

  state.ipc.status = 'connecting';
  renderConnection();
  try {
    const res = await api('/api/connect', {
      method: 'POST',
      body: JSON.stringify(connection),
    });
    state.ipc = res.ipc;
    state.config = res.config;
    renderConnection();
    toast(`Conectado como ${res.ipc.user.global_name || res.ipc.user.username}.`, 'success');
  } catch (err) {
    state.ipc.status = 'error';
    state.ipc.lastError = err.message;
    renderConnection();
    toast(err.message, 'error');
  }
}

function wireTabs() {
  const tabs = Array.from(document.querySelectorAll('.tab'));
  const selectTab = (tab, focus = false) => {
    const target = tab.dataset.tab;
    tabs.forEach((t) => {
      const active = t.dataset.tab === target;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
      t.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll('.tab-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.dataset.pane === target);
    });
    if (focus) tab.focus();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      const targets = {
        ArrowLeft: (i - 1 + tabs.length) % tabs.length,
        ArrowRight: (i + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      selectTab(tabs[targets[event.key]], true);
    });
  });
}

// The user's chosen mode is browser-local, independent of their RPC configuration.
// Reparent the original controls rather than cloning them: values, handlers and
// preset/preview state survive both resizing and changing the view.
function layoutForViewport(preference, width, height) {
  if (preference === 'tabs') return 0;
  if (preference === 'auto' && !((width >= 1450 && height >= 650) || (width >= 960 && height >= 880))) return 0;
  return width >= 1450 ? 3 : width >= 960 ? 2 : 1;
}

function wireLayout() {
  const selector = $('layoutMode');
  const board = $('dashboardBoard');
  const shell = document.querySelector('.app-shell');
  const editor = document.querySelector('.editor-panel');
  const sidebar = document.querySelector('.preview-col');
  const panes = Array.from(editor.querySelectorAll('.tab-pane'));
  const sidePanels = Array.from(sidebar.children);
  const [preview, preferences, logs] = sidePanels;
  const [basic, text, images, time, buttons, presets] = panes;
  let current = 0;
  let frame = 0;
  const storageKey = 'presence.layoutMode';
  const allowed = ['auto', 'panels', 'tabs'];
  try {
    const saved = localStorage.getItem(storageKey);
    if (allowed.includes(saved)) selector.value = saved;
  } catch { /* Storage may be unavailable in a private browser. */ }

  function applyLayout() {
    const count = layoutForViewport(selector.value, window.innerWidth, window.innerHeight);
    if (count === current) return;
    const focused = document.activeElement;
    const focusedPane = panes.find((pane) => pane.contains(focused));

    if (count === 0) {
      for (const pane of panes) {
        editor.append(pane);
        pane.setAttribute('role', 'tabpanel');
        pane.setAttribute('aria-labelledby', `tab-${pane.dataset.pane}`);
      }
      sidebar.append(...sidePanels);
      editor.hidden = false;
      sidebar.hidden = false;
      board.hidden = true;
      board.replaceChildren();
      shell.classList.remove('dashboard-mode');
      if (focusedPane) $('tab-' + focusedPane.dataset.pane).click();
    } else {
      const groups = count === 3 ? [
        [basic, time, buttons], [text, images, logs], [preview, presets, preferences],
      ] : count === 2 ? [
        [basic, text, images, logs], [preview, presets, time, buttons, preferences],
      ] : [[basic, preview, text, images, time, buttons, presets, preferences, logs]];
      const columns = groups.map((group) => {
        const column = document.createElement('div');
        column.className = 'dashboard-column';
        column.append(...group);
        return column;
      });
      for (const pane of panes) {
        pane.setAttribute('role', 'region');
        pane.setAttribute('aria-labelledby', `heading-${pane.dataset.pane}`);
      }
      board.dataset.columns = String(count);
      board.replaceChildren(...columns);
      editor.hidden = true;
      sidebar.hidden = true;
      board.hidden = false;
      shell.classList.add('dashboard-mode');
    }
    current = count;
    if (focused && focused !== document.body && focused.isConnected && focused.getClientRects().length) {
      focused.focus({ preventScroll: true });
    } else if (focused && focused !== document.body && focused.isConnected) {
      selector.focus({ preventScroll: true });
    }
  }

  selector.addEventListener('change', () => {
    try { localStorage.setItem(storageKey, selector.value); } catch {}
    applyLayout();
  });
  window.addEventListener('resize', () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(applyLayout);
  });
  applyLayout();
}

function wireEvents() {
  wireTabs();
  wireLayout();
  // Accent dots
  document.querySelectorAll('.accent-dot').forEach((btn) => {
    btn.addEventListener('click', () => {
      const color = btn.dataset.accent;
      setAccent(color);
      api('/api/config', { method: 'POST', body: JSON.stringify({ accent: color }) }).catch(() => {});
    });
  });

  // Voice sync controls
  $('toggleVoiceConfigBtn').addEventListener('click', () => {
    const box = $('voiceConfig');
    const opening = box.classList.contains('hidden');
    box.classList.toggle('hidden', !opening);
    $('toggleVoiceConfigBtn').textContent = opening ? 'Ocultar' : 'Configurar';
  });

  $('copyRedirectBtn').addEventListener('click', async () => {
    const val = $('redirectUriBox').value;
    try {
      await navigator.clipboard.writeText(val);
      toast('Redirect URI copiada.', 'success');
    } catch {
      $('redirectUriBox').select();
      toast('Selecciona y copia la URL manualmente.', 'info');
    }
  });

  $('voiceMaxMode').addEventListener('change', () => {
    state.config.voiceMaxMode = $('voiceMaxMode').value;
    api('/api/config', {
      method: 'POST',
      body: JSON.stringify({ voiceMaxMode: state.config.voiceMaxMode }),
    }).catch(() => {});
  });

  $('clearSecretBtn').addEventListener('click', async () => {
    try {
      const res = await api('/api/voice/clear-secret', { method: 'POST' });
      state.config = res.config;
      $('clientSecret').value = '';
      renderVoiceStatus();
      toast('Client Secret borrado.', 'info');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('voiceSyncBtn').addEventListener('click', async () => {
    const btn = $('voiceSyncBtn');
    const prev = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Autorizando en Discord...';
    try {
      const quick = state.config.connectionMode === 'quick';
      const res = await api(quick ? '/api/voice/pkce/start' : '/api/voice/authorize', {
        method: 'POST',
        body: JSON.stringify(quick ? { voiceMaxMode: $('voiceMaxMode').value } : {
          ...connectionPayload(), clientSecret: $('clientSecret').value.trim(), voiceMaxMode: $('voiceMaxMode').value,
        }),
      });
      if (res.authorizeUrl) {
        const url = new URL(res.authorizeUrl);
        if (url.origin !== 'https://discord.com' || url.pathname !== '/oauth2/authorize') throw new Error('URL de autorización inesperada.');
        voiceAuthPending = true;
        $('voiceAuthorizeLink').href = url.href;
        $('voiceAuthorizeLink').classList.remove('hidden');
        $('voiceCancelBtn').classList.remove('hidden');
        $('voiceAuthorizationStatus').textContent = 'Pulsa Abrir Discord y acepta los permisos si están disponibles. Luego vuelve a Presence.';
        $('voiceAuthorizationStatus').classList.remove('hidden');
        renderConnectionMode();
        pollVoiceAuthorization();
        return;
      }
      state.ipc = res.ipc;
      state.config = res.config;
      state.voiceSyncActive = res.voiceSyncActive;
      $('clientSecret').value = '';
      renderConnection();
      toast(
        res.voice && res.voice.inCall
          ? `Llamada detectada: ${res.voice.count} persona(s).`
          : 'Sincronización de voz lista. Entra a una llamada para activar el Party.',
        'success'
      );
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = voiceAuthPending;
      renderVoiceStatus();
      if (btn.textContent === 'Autorizando en Discord...') btn.textContent = prev;
    }
  });

  $('voiceCancelBtn').addEventListener('click', async () => {
    try { await api('/api/voice/pkce/cancel', { method: 'POST' }); }
    catch (err) { toast(err.message, 'error'); return; }
    finishVoiceAuthorization('Autorización cancelada.');
  });

  $('voiceStopBtn').addEventListener('click', async () => {
    try {
      const res = await api('/api/voice/stop', { method: 'POST' });
      state.ipc = res.ipc;
      state.voiceSyncActive = res.voiceSyncActive;
      renderConnection();
      toast('Sincronización de llamada desactivada.', 'info');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  // Party toggle
  $('togglePartyBtn').addEventListener('click', () => {
    setPartyVisible(!state.partyEnabled);
    renderPreview();
    scheduleDraftSave();
    scheduleAutoApply();
  });

  // Optional URL toggles
  const urlPairs = [
    ['detailsUrl', 'toggleDetailsUrlBtn'],
    ['stateUrl', 'toggleStateUrlBtn'],
    ['largeUrl', 'toggleLargeUrlBtn'],
    ['smallUrl', 'toggleSmallUrlBtn'],
  ];
  urlPairs.forEach(([inputId, btnId]) => {
    $(btnId).addEventListener('click', () => {
      const showing = $(inputId).classList.contains('hidden');
      setOptionalFieldVisible(inputId, btnId, showing);
      if (showing) $(inputId).focus();
      else {
        $(inputId).value = '';
        renderPreview();
        scheduleDraftSave();
        scheduleAutoApply();
      }
    });
  });

  // Trash clear buttons
  document.querySelectorAll('.trash-btn[data-clear]').forEach((btn) => {
    btn.addEventListener('click', () => {
      btn.dataset.clear.split(',').forEach((id) => {
        const el = $(id.trim());
        if (el) el.value = '';
      });
      updateCounters();
      updateAssetThumbs();
      renderPreview();
      scheduleDraftSave();
      scheduleAutoApply();
    });
  });

  // Button 2 add/remove
  $('addBtn2Btn').addEventListener('click', () => {
    setButton2Visible(true);
    $('btn2Label').focus();
  });
  $('removeBtn2').addEventListener('click', () => {
    $('btn2Label').value = '';
    $('btn2Url').value = '';
    setButton2Visible(false);
    updateCounters();
    renderPreview();
    scheduleDraftSave();
    scheduleAutoApply();
  });

  // Timer quick one-click buttons
  const switchTimer = (mode, reset = false) => {
    setTimerMode(mode);
    if (reset) {
      state.previewTimerStart = Math.floor(Date.now() / 1000);
    }
    renderPreview();
    scheduleDraftSave();
    if (state.ipc.status === 'connected' && state.presenceEnabled) {
      applyPresence(reset, true);
    }
  };

  $('useNormalTimeBtn').addEventListener('click', () => {
    switchTimer('elapsed', false);
    toast('Modo normal: el tiempo corre solo sin barra.', 'info');
  });

  $('toggleBarBtn').addEventListener('click', () => {
    if (state.timerMode === 'progress') {
      switchTimer('elapsed', false);
      toast('Barra quitada: el tiempo corre solo.', 'info');
    } else {
      switchTimer('progress', false);
    }
  });

  $('removeBarBtn').addEventListener('click', () => {
    switchTimer('elapsed', false);
    toast('Barra quitada: el tiempo corre solo.', 'info');
  });

  $('toggleHideTimeBtn').addEventListener('click', () => {
    switchTimer(state.timerMode === 'none' ? 'elapsed' : 'none', false);
  });

  $('resetTimerBtn').addEventListener('click', () => {
    $('elapsedSeconds').value = 0;
    state.previewTimerStart = Math.floor(Date.now() / 1000);
    syncConditionalUI();
    renderPreview();
    if (state.ipc.status === 'connected' && state.presenceEnabled) {
      applyPresence(true, false);
    } else {
      toast('Contador reiniciado a 00:00.', 'info');
    }
  });

  // Preview mode toggle
  document.querySelectorAll('#previewModeGroup .mini-seg').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.config.previewMode = btn.dataset.mode;
      renderPreview();
      api('/api/config', {
        method: 'POST',
        body: JSON.stringify({ previewMode: state.config.previewMode }),
      }).catch(() => {});
    });
  });

  // Live form listeners
  [
    'activityType', 'appName', 'statusDisplayType', 'details', 'detailsUrl', 'state', 'stateUrl',
    'largeImage', 'largeText', 'largeUrl', 'smallImage', 'smallText', 'smallUrl',
    'elapsedSeconds', 'durationSeconds',
    'partySize', 'partyMax', 'btn1Label', 'btn1Url', 'btn2Label', 'btn2Url',
  ].forEach((id) => {
    const el = $(id);
    const evt = el.tagName === 'SELECT' ? 'change' : 'input';
    el.addEventListener(evt, () => {
      if (id === 'elapsedSeconds') {
        state.previewTimerStart = Math.floor(Date.now() / 1000);
      }
      syncConditionalUI();
      updateCounters();
      updateAssetThumbs();
      renderPreview();
      scheduleDraftSave();
      scheduleAutoApply();
    });
  });

  $('clientId').addEventListener('input', scheduleDraftSave);
  $('clientId').addEventListener('change', () => {
    api('/api/config', {
      method: 'POST',
      body: JSON.stringify(connectionPayload()),
    }).catch(() => {});
  });

  $('connectionMode').addEventListener('change', async () => {
    const mode = $('connectionMode').value;
    $('connectionMode').disabled = true;
    clearTimeout(draftSaveTimer);
    draftSaveTimer = null;
    try {
      const res = await api('/api/config', { method: 'POST', body: JSON.stringify({
        connectionMode: mode, clientId: $('clientId').value.trim(), draft: collectDraftFromForm(),
      }) });
      state.config = res.config;
      $('clientId').value = res.config.clientId || '';
      $('clientSecret').value = '';
      finishVoiceAuthorization();
    } catch (err) { toast(err.message, 'error'); }
    finally { renderConnection(); }
  });

  $('autoReconnect').addEventListener('change', () => {
    state.config.autoReconnect = $('autoReconnect').checked;
    api('/api/config', {
      method: 'POST',
      body: JSON.stringify({ autoReconnect: state.config.autoReconnect }),
    }).catch(() => {});
  });

  $('autoApply').addEventListener('change', () => {
    state.config.autoApply = $('autoApply').checked;
    api('/api/config', {
      method: 'POST',
      body: JSON.stringify({ autoApply: state.config.autoApply }),
    }).catch(() => {});
  });

  $('connectBtn').addEventListener('click', toggleConnect);
  $('applyBtn').addEventListener('click', () => applyPresence(false));
  $('clearBtn').addEventListener('click', clearPresence);

  // Presets
  document.querySelectorAll('.emoji-chip').forEach((chip) => {
    chip.addEventListener('click', () => { $('presetEmoji').value = chip.textContent; });
  });

  $('savePresetBtn').addEventListener('click', async () => {
    const name = $('presetName').value.trim();
    if (!name) {
      toast('Escribe un nombre para el preset.', 'warn');
      $('presetName').focus();
      return;
    }
    try {
      const res = await api('/api/presets', {
        method: 'POST',
        body: JSON.stringify({
          name,
          emoji: $('presetEmoji').value.trim() || '✨',
          data: collectDraftFromForm(),
        }),
      });
      state.presets = res.presets;
      $('presetName').value = '';
      renderPresets();
      toast(`Preset "${name}" guardado.`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('exportPresetsBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state.presets, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'discord-presence-presets.json';
    a.click();
    URL.revokeObjectURL(url);
  });

  $('importPresetsBtn').addEventListener('click', () => $('importFileInput').click());
  $('importFileInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      const res = await api('/api/presets/import', {
        method: 'POST',
        body: JSON.stringify({ presets: parsed }),
      });
      state.presets = res.presets;
      renderPresets();
      toast('Presets importados.', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo importar el archivo.', 'error');
    }
  });

  // Modals
  $('updateBadge').addEventListener('click', () => {
    $('updateDialog').showModal();
    if (updateResult?.status !== 'available') void checkForUpdates();
  });
  $('updateCloseBtn').addEventListener('click', () => $('updateDialog').close());
  $('updateRetryBtn').addEventListener('click', () => void checkForUpdates());
  $('updateDownload').addEventListener('click', async (event) => {
    event.preventDefault();
    try {
      await api('/api/updates/open', { method: 'POST' });
    } catch {
      toast('No se pudo abrir GitHub. Inténtalo de nuevo.', 'error');
    }
  });

  const closeGuide = () => $('guideModal').classList.add('hidden');
  $('guideToggleBtn').addEventListener('click', () => $('guideModal').classList.remove('hidden'));
  $('guideCloseBtn').addEventListener('click', closeGuide);
  $('guideOkBtn').addEventListener('click', closeGuide);
  $('guideModal').addEventListener('click', (e) => { if (e.target === $('guideModal')) closeGuide(); });

  const closeShutdown = () => $('shutdownModal').classList.add('hidden');
  $('shutdownBtn').addEventListener('click', () => $('shutdownModal').classList.remove('hidden'));
  $('shutdownCancelBtn').addEventListener('click', closeShutdown);
  $('shutdownNoBtn').addEventListener('click', closeShutdown);
  $('shutdownModal').addEventListener('click', (e) => { if (e.target === $('shutdownModal')) closeShutdown(); });
  $('shutdownConfirmBtn').addEventListener('click', async () => {
    if (closingWindow) return;
    const button = $('shutdownConfirmBtn');
    button.disabled = true;
    try {
      const pendingDraft = draftSaveTimer !== null
        ? { ...connectionPayload(), draft: collectDraftFromForm() }
        : {};
      const result = await api('/api/shutdown', { method: 'POST', body: JSON.stringify(pendingDraft) });
      closeInterface(result);
    } catch (err) {
      if (!closingWindow) toast(err.message || 'No se pudo cerrar Presence. Reintenta.', 'error');
    } finally {
      button.disabled = false;
    }
  });

  // X / browser tab close: save a pending draft, but leave the server, Discord
  // IPC and the tray running. It is not equivalent to the full-exit command.
  window.addEventListener('pagehide', saveDraftOnWindowClose);

  window.addEventListener('keydown', (e) => {
    if ($('updateDialog').open) return;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      applyPresence(false);
    }
    if (e.key === 'Escape') {
      closeGuide();
      closeShutdown();
    }
  });
}

function hydrate(data) {
  state.ipc = data.ipc || state.ipc;
  state.config = { ...state.config, ...(data.config || {}) };
  state.draft = data.draft || {};
  state.presets = data.presets || [];
  state.sessionStart = data.sessionStart || null;
  state.presenceEnabled = Boolean(data.presenceEnabled);
  state.voiceSyncActive = Boolean(data.voiceSyncActive);

  $('clientId').value = state.config.clientId || '';
  $('autoReconnect').checked = Boolean(state.config.autoReconnect);
  $('autoApply').checked = Boolean(state.config.autoApply);
  setAccent(state.config.accent || '#63d8b5');
  applyDraftToForm(state.draft);
  renderConnection();
  renderPresets();
  if (Array.isArray(data.logs)) renderLogs(data.logs);
}

function connectEvents() {
  const es = new EventSource('/api/events');
  eventStream = es;
  es.addEventListener('shutdown', (e) => {
    let data = {};
    try { data = JSON.parse(e.data); } catch {}
    closeInterface(data);
  });
  es.addEventListener('init', (e) => hydrate(JSON.parse(e.data)));
  es.addEventListener('state', (e) => {
    const payload = JSON.parse(e.data);
    if (payload.ipc) state.ipc = payload.ipc;
    if ('sessionStart' in payload) state.sessionStart = payload.sessionStart;
    if ('presenceEnabled' in payload) state.presenceEnabled = payload.presenceEnabled;
    if ('voiceSyncActive' in payload) state.voiceSyncActive = payload.voiceSyncActive;
    renderConnection();
    updatePreviewTimer();
  });
  es.addEventListener('log', (e) => prependLog(JSON.parse(e.data)));
}

async function init() {
  wireEvents();
  void checkForUpdates();
  try {
    const status = await api('/api/status');
    hydrate(status);
  } catch {
    toast('No se pudo conectar al servidor local.', 'error');
  }
  if (closingWindow) return;
  connectEvents();
  previewTimer = setInterval(updatePreviewTimer, 1000);
}

init();
