'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const vm = require('node:vm');
const { spawn, spawnSync } = require('node:child_process');

const project = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(project, 'public', 'app.js'), 'utf8').replace(/\binit\(\);\s*$/, '');

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(0, '127.0.0.1', resolve); });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

async function connectStream(base) {
  const res = await fetch(base + '/api/events');
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    cancel: () => reader.cancel(),
    async next() {
      for (;;) {
        const end = buffer.indexOf('\n\n');
        if (end >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (!frame.startsWith('event: ')) continue;
          return { event: frame.split('\n')[0].slice(7), data: JSON.parse(frame.split('\n').find(x => x.startsWith('data: ')).slice(6)) };
        }
        const chunk = await reader.read();
        assert.ok(!chunk.done, 'event stream ended before expected event');
        buffer += decoder.decode(chunk.value, { stream: true });
      }
    },
  };
}

test('closing a window leaves the server alive; tray exit notifies every remaining window and stops it', { timeout: 12000 }, async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-shutdown-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js', '--no-tray'], {
    cwd: project, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), PRESENCE_DATA_DIR: dataDir },
  });
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  const streams = [];
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      try { if ((await fetch(base + '/api/status')).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready);
    const first = await connectStream(base);
    assert.equal((await first.next()).event, 'init');
    await first.cancel(); // Equivalent to the X: no shutdown POST.
    assert.equal((await fetch(base + '/api/status')).status, 200);
    assert.equal(child.exitCode, null);

    const post = (route, body) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Presence-Local': '1' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/config', { draft: { appName: 'Saved test draft' } })).status, 200);
    const before = JSON.parse(fs.readFileSync(path.join(dataDir, 'data.json'), 'utf8'));
    const second = await connectStream(base); streams.push(second);
    const third = await connectStream(base); streams.push(third);
    assert.equal((await second.next()).event, 'init');
    assert.equal((await third.next()).event, 'init');

    // Tray requests exactly this endpoint, with an empty JSON object.
    const response = await post('/api/shutdown', {});
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.ok, true);
    assert.equal(result.windowTitle, `Presence - Cerrando (${child.pid})`);
    for (const stream of streams) {
      const event = await stream.next();
      assert.equal(event.event, 'shutdown');
      assert.equal(event.data.windowTitle, result.windowTitle);
    }
    const disposition = await exited;
    assert.equal(disposition.code, 0);
    await assert.rejects(fetch(base + '/api/status'));
    const after = JSON.parse(fs.readFileSync(path.join(dataDir, 'data.json'), 'utf8'));
    assert.deepEqual(after, before);
  } finally {
    for (const stream of streams) await stream.cancel().catch(() => {});
    if (child.exitCode === null && !child.signalCode) { child.kill(); await exited; }
    for (const file of ['data.json', 'data.json.tmp']) {
      const target = path.join(dataDir, file);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
    fs.rmdirSync(dataDir);
  }
});

test('window X only saves pending changes; shutdown event stops the interface and requests window.close', () => {
  const make = () => ({ hidden: false, open: false, classList: { add() {}, remove() {} }, close() {} });
  const ids = Object.fromEntries(['guideModal', 'shutdownModal', 'updateDialog', 'closedScreen'].map(id => [id, make()]));
  ids.clientId = { value: 'fixture-id' };
  const shell = make();
  let closeCalls = 0;
  let stream;
  const callbacks = [];
  const requests = [];
  class FakeEventSource {
    constructor() { this.events = {}; this.closed = false; stream = this; }
    addEventListener(event, handler) { this.events[event] = handler; }
    close() { this.closed = true; }
  }
  const context = vm.createContext({
    document: { title: 'Presence', getElementById: id => ids[id], querySelector: () => shell },
    window: { close() { closeCalls++; } }, EventSource: FakeEventSource,
    fetch: async (url, options) => { requests.push({ url, options }); return { ok: true, json: async () => ({}) }; },
    setTimeout: fn => { callbacks.push(fn); return callbacks.length; },
    clearTimeout() {}, clearInterval() {},
  });
  vm.runInContext(source, context);
  vm.runInContext('collectDraftFromForm = () => ({ appName: "Draft on X" }); draftSaveTimer = 1; connectEvents(); saveDraftOnWindowClose();', context);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/config');
  assert.equal(requests[0].options.keepalive, true);
  assert.equal(JSON.parse(requests[0].options.body).draft.appName, 'Draft on X');
  assert.equal(stream.closed, false);
  assert.equal(closeCalls, 0);
  assert.equal(vm.runInContext('closingWindow', context), false);

  stream.events.shutdown({ data: JSON.stringify({ windowTitle: 'Presence - Cerrando (1234)' }) });
  assert.equal(stream.closed, true);
  assert.equal(context.document.title, 'Presence - Cerrando (1234)');
  assert.equal(vm.runInContext('closingWindow', context), true);
  assert.equal(callbacks.length, 1);
  callbacks[0]();
  assert.equal(closeCalls, 1);
  vm.runInContext('saveDraftOnWindowClose(); closeInterface();', context);
  assert.equal(requests.length, 1);
  assert.equal(callbacks.length, 1);
});

test('an active Discord session survives X; full exit disconnects even if clearActivity stalls', { timeout: 12000 }, async () => {
  // The fixture has its own IPC implementation; never connect to the user's
  // Discord or reuse the installed server/data directory in an automated test.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-active-shutdown-'));
  fs.copyFileSync(path.join(project, 'server.js'), path.join(dir, 'server.js'));
  fs.copyFileSync(path.join(project, 'update-check.js'), path.join(dir, 'update-check.js'));
  fs.copyFileSync(path.join(project, 'voice-pkce.js'), path.join(dir, 'voice-pkce.js'));
  fs.copyFileSync(path.join(project, 'package.json'), path.join(dir, 'package.json'));
  fs.writeFileSync(path.join(dir, 'discord-ipc.js'), `
    const { EventEmitter } = require('node:events');
    const fs = require('node:fs');
    function note(action) { fs.appendFileSync('ipc-calls.txt', action + '\\n'); }
    class DiscordIPCClient extends EventEmitter {
      status = 'disconnected'; activeActivity = null;
      getState() { return { status: this.status, activeActivity: this.activeActivity, clientId: this.clientId }; }
      getVoiceState() { return null; }
      async connect(id) { note('connect'); this.clientId=id; this.status='connected'; return this.getState(); }
      async setActivity(data) { note('setActivity'); this.activeActivity=data; return { activity:data, warnings:[] }; }
      async clearActivity() { note('clearActivity'); return new Promise(() => {}); }
      async disconnect() { note('disconnect'); this.status='disconnected'; this.activeActivity=null; }
    }
    module.exports = { DiscordIPCClient };
  `);
  const base = `http://127.0.0.1:${await freePort()}`;
  const child = spawn(process.execPath, ['server.js', '--no-tray'], {
    cwd: dir, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, PORT: new URL(base).port, PRESENCE_DATA_DIR: dir },
  });
  const exited = new Promise(resolve => child.once('exit', code => resolve(code)));
  let stream;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      try { if ((await fetch(base + '/api/status')).ok) { ready = true; break; } } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(ready);
    const post = (route, body) => fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Presence-Local': '1' }, body: JSON.stringify(body) });
    assert.equal((await post('/api/activity', { connectionMode: 'quick', data: { appName: 'Fixture activity' } })).status, 200);
    stream = await connectStream(base);
    const init = await stream.next();
    assert.equal(init.data.presenceEnabled, true);
    assert.equal(init.data.ipc.status, 'connected');
    assert.equal(init.data.ipc.clientId, require('../package.json').discordApplicationId);
    await stream.cancel(); stream = null;
    const background = await (await fetch(base + '/api/status')).json();
    assert.equal(background.presenceEnabled, true);
    assert.equal(background.ipc.status, 'connected');
    assert.equal(background.ipc.activeActivity.appName, 'Fixture activity');
    assert.equal(fs.readFileSync(path.join(dir, 'ipc-calls.txt'), 'utf8'), 'connect\nsetActivity\n');
    assert.equal((await post('/api/shutdown', {})).status, 200);
    const late = await post('/api/config', { draft: { appName: 'Must not overwrite' } });
    assert.equal(late.status, 503);
    assert.equal(await exited, 0);
    assert.equal(fs.readFileSync(path.join(dir, 'ipc-calls.txt'), 'utf8'), 'connect\nsetActivity\nclearActivity\ndisconnect\n');
  } finally {
    if (stream) await stream.cancel().catch(() => {});
    if (child.exitCode === null && !child.signalCode) { child.kill(); await exited; }
    for (const name of ['data.json', 'data.json.tmp', 'server.js', 'update-check.js', 'voice-pkce.js', 'package.json', 'discord-ipc.js', 'ipc-calls.txt']) {
      const file = path.join(dir, name);
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    fs.rmdirSync(dir);
  }
});

test('Windows native fallback matches only Presence app windows, never browser tabs or Discord', { skip: process.platform !== 'win32', timeout: 15000 }, () => {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(project, 'tray.ps1'), '-VerifyWindowCloser'], {
    windowsHide: true, encoding: 'utf8', timeout: 12000,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message || result.stdout);
  assert.match(result.stdout, /Presence-only window matcher verified/);
});
