'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const net = require('node:net');
const os = require('node:os');
const { spawn } = require('node:child_process');

const publicDir = path.join(__dirname, '..', 'public');
const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(publicDir, 'style.css'), 'utf8');

function frontend(document = {}) {
  const context = vm.createContext({ document });
  vm.runInContext(js.replace(/\binit\(\);\s*$/, ''), context);
  return context;
}

test('brand assets have the expected dimensions and Windows icon sizes', () => {
  const png = fs.readFileSync(path.join(publicDir, 'presence.png'));
  assert.equal(png.readUInt32BE(16), 128);
  assert.equal(png.readUInt32BE(20), 128);
  const ico = fs.readFileSync(path.join(publicDir, 'presence.ico'));
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  const sizes = [];
  for (let i = 0; i < ico.readUInt16LE(4); i++) {
    const entry = 6 + i * 16;
    const size = ico[entry] || 256;
    assert.equal(ico[entry + 1] || 256, size);
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    assert.ok(length > 0 && offset + length <= ico.length);
    assert.equal(ico.readUInt32BE(offset + 16), size);
    assert.equal(ico.readUInt32BE(offset + 20), size);
    sizes.push(size);
  }
  assert.deepEqual(sizes, [16, 24, 32, 48, 64, 128, 256]);
  assert.ok(png.length + ico.length < 24_000);
});

test('UI keeps the responsive layout, accessible tab relationships and unique IDs', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, new Set(ids).size, 'duplicated HTML IDs');
  for (const id of ['basico', 'texto', 'imagenes', 'tiempo', 'botones', 'presets']) {
    assert.ok(html.includes(`aria-controls="pane-${id}"`));
    assert.ok(html.includes(`role="tabpanel" aria-labelledby="tab-${id}"`));
  }
  assert.ok(html.includes('width=device-width, initial-scale=1.0'));
  for (const width of [860, 680, 460]) assert.ok(css.includes(`max-width: ${width}px`));
  assert.ok(css.includes('prefers-reduced-motion: reduce'));
  assert.ok(!/window\.resizeTo\(|window\.moveTo\(/.test(js));
  assert.ok(!/\bMoveWindow\b/.test(fs.readFileSync(path.join(__dirname, '..', 'tray.ps1'), 'utf8')));
});

test('every selectable accent has contrast of at least 4.5:1 on primary buttons', () => {
  const context = frontend();
  const colors = [...html.matchAll(/data-accent="(#[0-9a-f]{6})"/gi)].map((m) => m[1]);
  assert.ok(colors.length >= 6);
  for (const color of colors) {
    context.color = color;
    const contrast = vm.runInContext(`(() => {
      const a = colorLuminance(color);
      const b = colorLuminance(accentInk(color));
      return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
    })()`, context);
    assert.ok(contrast >= 4.5, `low contrast for ${color}: ${contrast}`);
  }
});

test('tab selection supports pointer, arrow keys, Home and End', () => {
  const make = (key, id) => {
    const attrs = {};
    const listeners = {};
    const classes = new Set();
    return {
      dataset: { [key]: id }, attrs, listeners, classes, tabIndex: -1,
      classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name) },
      setAttribute: (key, value) => { attrs[key] = value; },
      addEventListener: (name, callback) => { listeners[name] = callback; },
      focus() { this.focused = true; },
    };
  };
  const types = ['basico', 'texto', 'imagenes', 'tiempo', 'botones', 'presets'];
  const tabs = types.map((id) => make('tab', id));
  const panes = types.map((id) => make('pane', id));
  const context = frontend({ querySelectorAll: (selector) => selector === '.tab' ? tabs : panes });
  vm.runInContext('wireTabs()', context);
  tabs[1].listeners.click();
  assert.equal(tabs[1].attrs['aria-selected'], 'true');
  assert.ok(panes[1].classes.has('active'));
  let prevented = false;
  tabs[1].listeners.keydown({ key: 'ArrowRight', preventDefault() { prevented = true; } });
  assert.ok(prevented);
  assert.equal(tabs[2].tabIndex, 0);
  assert.ok(tabs[2].focused && panes[2].classes.has('active'));
  tabs[2].listeners.keydown({ key: 'End', preventDefault() {} });
  assert.equal(tabs[5].attrs['aria-selected'], 'true');
  tabs[5].listeners.keydown({ key: 'Home', preventDefault() {} });
  assert.equal(tabs[0].attrs['aria-selected'], 'true');
  assert.equal(panes.filter((pane) => pane.classes.has('active')).length, 1);
});

test('adaptive view uses the available height as well as width, and honors manual choice', () => {
  const context = frontend();
  const layout = (mode, width, height) => vm.runInContext(`layoutForViewport(${JSON.stringify(mode)}, ${width}, ${height})`, context);
  assert.equal(layout('auto', 390, 844), 0);
  assert.equal(layout('auto', 1200, 690), 0);
  assert.equal(layout('auto', 1250, 1320), 2);
  assert.equal(layout('auto', 1920, 1080), 3);
  assert.equal(layout('auto', 2560, 1440), 3);
  assert.equal(layout('tabs', 2560, 1440), 0);
  assert.equal(layout('panels', 390, 844), 1);
  assert.equal(layout('panels', 1280, 720), 2);
  assert.ok(html.includes('id="layoutMode"'));
  for (const id of ['basico', 'texto', 'imagenes', 'tiempo', 'botones', 'presets']) {
    assert.ok(html.includes(`id="heading-${id}"`));
  }
});

test('switching or resizing the workspace moves original inputs and restores accessible tabs', () => {
  const el = (id, kind = '') => ({
    id, dataset: kind ? { pane: kind } : {}, children: [], hidden: false, isConnected: true,
    attrs: {}, events: {}, classes: new Set(),
    classList: { add() {}, remove() {} },
    append(...items) { for (const item of items) { if (item.parent) item.parent.children = item.parent.children.filter(x => x !== item); item.parent = this; this.children.push(item); } },
    replaceChildren(...items) { for (const item of this.children) item.parent = null; this.children = []; this.append(...items); },
    querySelectorAll() { return this.children.filter(x => x.dataset.pane); },
    contains(item) { return this === item || this.children.some(x => x.contains(item)); },
    addEventListener(name, callback) { this.events[name] = callback; },
    setAttribute(key, value) { this.attrs[key] = value; },
    getClientRects() { return [1]; },
    focus() {}, click() { this.clicked = true; },
  });
  const keys = ['basico', 'texto', 'imagenes', 'tiempo', 'botones', 'presets'];
  const panes = keys.map(key => el('pane-' + key, key));
  const sampleInput = el('clientId'); sampleInput.value = 'personal value'; panes[0].append(sampleInput);
  const editor = el('editor'); editor.append(...panes);
  const sidebar = el('sidebar'); const side = [el('preview'), el('preferences'), el('logs')]; sidebar.append(...side);
  const selector = el('layoutMode'); selector.value = 'auto';
  const board = el('dashboardBoard'); board.hidden = true;
  const shell = el('shell'); const body = el('body'); const tab = el('tab-basico');
  const document = { body, activeElement: body, getElementById: id => ({ layoutMode: selector, dashboardBoard: board, 'tab-basico': tab }[id]),
    querySelector: sel => ({ '.app-shell': shell, '.editor-panel': editor, '.preview-col': sidebar }[sel]), createElement: () => el('column') };
  const context = frontend(document);
  context.window = { innerWidth: 1920, innerHeight: 1080, addEventListener() {} };
  const storage = new Map(); context.localStorage = { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) };
  vm.runInContext('wireLayout()', context);
  assert.equal(board.children.length, 3);
  assert.deepEqual(board.children.map(col => col.children.map(panel => panel.id)), [
    ['pane-basico', 'pane-tiempo', 'pane-botones'],
    ['pane-texto', 'pane-imagenes', 'logs'],
    ['preview', 'pane-presets', 'preferences'],
  ]);
  assert.ok(editor.hidden && sidebar.hidden && !board.hidden);
  assert.equal(panes[0].attrs.role, 'region');
  assert.ok(board.contains(sampleInput));
  context.window.innerWidth = 1250; context.window.innerHeight = 1320;
  selector.value = 'panels'; selector.events.change();
  assert.equal(board.children.length, 2);
  assert.deepEqual(board.children.map(col => col.children.map(panel => panel.id)), [
    ['pane-basico', 'pane-texto', 'pane-imagenes', 'logs'],
    ['preview', 'pane-presets', 'pane-tiempo', 'pane-botones', 'preferences'],
  ]);
  assert.equal(sampleInput.value, 'personal value');
  document.activeElement = sampleInput; selector.value = 'tabs'; selector.events.change();
  assert.ok(!editor.hidden && !sidebar.hidden && board.hidden);
  assert.deepEqual(editor.children, panes);
  assert.deepEqual(sidebar.children, side);
  assert.equal(panes[0].attrs['aria-labelledby'], 'tab-basico');
  assert.equal(panes[0].attrs.role, 'tabpanel');
  assert.ok(tab.clicked);
  assert.equal(storage.get('presence.layoutMode'), 'tabs');
  assert.equal(sampleInput.value, 'personal value');
});

test('local server serves the packaged icon assets and keeps user data separate', async () => {
  const project = path.join(publicDir, '..');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-identity-'));
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(process.execPath, ['server.js', '--no-tray'], {
    cwd: project,
    windowsHide: true,
    env: { ...process.env, PORT: String(port), PRESENCE_DATA_DIR: dataDir },
    stdio: 'ignore',
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      try {
        const response = await fetch(base + '/api/status');
        if (response.ok) { ready = true; break; }
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(ready, 'test server unavailable');
    for (const [file, type] of [['presence.png', 'image/png'], ['presence.ico', 'image/x-icon']]) {
      const response = await fetch(base + '/' + file);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), type);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(publicDir, file)));
    }
    assert.equal((await fetch(base + '/data.json')).status, 404);
    const config = JSON.parse(fs.readFileSync(path.join(dataDir, 'data.json'), 'utf8')).config;
    assert.equal(config.clientId, '');
    assert.equal(config.clientSecret, '');
    assert.equal(config.connectionMode, 'quick');
    assert.equal(config.accent, '#63d8b5');
    const post = async (route, body) => {
      const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Presence-Local': '1' }, body: JSON.stringify(body) });
      assert.equal(response.ok, true);
      return response.json();
    };
    const custom = await post('/api/config', { connectionMode: 'custom', clientId: '123456789012345678', clientSecret: 'fixture-secret' });
    assert.equal(custom.config.connectionMode, 'custom');
    assert.equal(custom.config.hasClientSecret, true);
    assert.equal(JSON.stringify(custom).includes('fixture-secret'), false);
    const quick = await post('/api/config', { connectionMode: 'quick' });
    assert.equal(quick.config.connectionMode, 'quick');
    assert.equal(quick.config.clientId, '123456789012345678');
    const again = await post('/api/config', { connectionMode: 'custom' });
    assert.equal(again.config.clientId, '123456789012345678');
    assert.equal(again.config.hasClientSecret, true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'data.json'), 'utf8')).config.clientSecret, 'fixture-secret');
  } finally {
    if (child.exitCode === null) {
      const closed = new Promise((resolve) => child.once('exit', resolve));
      child.kill();
      await closed;
    }
    for (const file of ['data.json', 'data.json.tmp']) {
      const target = path.join(dataDir, file);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
    fs.rmdirSync(dataDir);
  }
});
