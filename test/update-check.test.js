'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const pkg = require('../package.json');
const { createUpdateChecker, isNewerStable, openReleasesPage } = require('../update-check');
const repoPath = new URL(pkg.repository.url).pathname.replace(/\.git\/?$/, '').replace(/\/$/, '');

test('release link opens Chrome with the fixed GitHub URL, otherwise the default browser', async () => {
  const chrome = 'C:\\Users\\Test\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe';
  const url = `https://github.com${repoPath}/releases`;
  const calls = [];
  let failChrome = false;
  const spawnImpl = (exe, args, options) => {
    calls.push({ exe, args });
    assert.equal(options.detached, true);
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => exe === chrome && failChrome ? child.emit('error', new Error('Cannot launch')) : child.emit('spawn'));
    return child;
  };
  const options = { platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\Test\\AppData\\Local' }, exists: p => p === chrome, spawnImpl };
  await openReleasesPage(options);
  assert.deepEqual(calls.shift(), { exe: chrome, args: [url] });
  await openReleasesPage({ ...options, exists: () => false });
  assert.deepEqual(calls.shift(), { exe: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] });
  failChrome = true;
  await openReleasesPage(options);
  assert.deepEqual(calls, [{ exe: chrome, args: [url] }, { exe: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] }]);
});

test('numeric comparison handles minor/patch rollover, v prefix and prereleases', () => {
  assert.equal(isNewerStable('1.9.0', 'v1.10.0'), true);
  assert.equal(isNewerStable('1.0.9', '1.0.10'), true);
  assert.equal(isNewerStable('2.0.0', 'v1.99.99'), false);
  assert.equal(isNewerStable('1.0.0', 'v1.0.0'), false);
  assert.equal(isNewerStable('1.0.0-beta.1', 'v1.0.0'), true);
  assert.equal(isNewerStable('1.0.0+build.12', 'v1.0.0'), false);
  assert.equal(isNewerStable('1.0.0', 'v1.1.0-rc.1'), null);
  assert.equal(isNewerStable('1.0.0', 'latest'), null);
});

function response(body, status = 200) {
  return { ok: status === 200, status, json: async () => body };
}

test('exposes a newer stable release and literal changelog without shipping credentials', async () => {
  const currentMajor = Number(pkg.version.split('.')[0]);
  const tag = `v${currentMajor + 1}.0.0`;
  const body = '<script>alert(1)</script>\n- New feature';
  const check = createUpdateChecker({
    fetchImpl: async (url, options) => {
      assert.equal(url, `https://api.github.com/repos${repoPath}/releases/latest`);
      assert.equal(options.headers.Authorization, undefined);
      assert.equal(options.body, undefined);
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return response({ tag_name: tag, name: 'Update', body });
    },
  });
  assert.deepEqual(await check(), {
    currentVersion: pkg.version,
    releasesUrl: `https://github.com${repoPath}/releases`,
    status: 'available',
    latestVersion: tag.slice(1),
    releaseName: 'Update',
    changelog: body,
  });
});

test('current release does not trigger an update badge', async () => {
  const check = createUpdateChecker({
    fetchImpl: async () => response({ tag_name: `v${pkg.version}`, body: null }),
  });
  const result = await check();
  assert.equal(result.status, 'current');
  assert.equal(result.changelog, '');
});

test('missing public release is separate from network, malformed and rate-limit failures', async () => {
  const cases = [
    [async () => response(null, 404), 'no-release'],
    [async () => response(null, 403), 'unavailable'],
    [async () => response(null, 429), 'unavailable'],
    [async () => { throw new Error('Offline'); }, 'unavailable'],
    [async () => response({ tag_name: 'latest' }), 'unavailable'],
    [async () => response({ tag_name: 'v9.0.0', draft: true }), 'unavailable'],
    [async () => response({ tag_name: 'v9.0.0', prerelease: true }), 'unavailable'],
  ];
  for (const [fetchImpl, expected] of cases) {
    assert.equal((await createUpdateChecker({ fetchImpl })()).status, expected);
  }
});

test('coalesces concurrent requests and caches results for one minute', async () => {
  let now = 0;
  let calls = 0;
  const check = createUpdateChecker({
    now: () => now,
    fetchImpl: async () => {
      calls++;
      return response({ tag_name: `v${pkg.version}` });
    },
  });
  await Promise.all([check(), check(), check()]);
  assert.equal(calls, 1);
  now = 59_999;
  await check();
  assert.equal(calls, 1);
  now = 60_000;
  await check();
  assert.equal(calls, 2);
});

test('frontend renders the newer-version badge, notes as text and release link', () => {
  const root = path.join(__dirname, '..', 'public');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const script = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const elements = new Map();
  // Minimal DOM stand-in: tests the actual frontend rendering function without
  // opening Discord or requiring a browser testing package.
  const document = {
    getElementById(id) {
      assert.ok(html.includes(`id="${id}"`), `Missing element: ${id}`);
      if (!elements.has(id)) {
        const classes = new Set();
        elements.set(id, {
          classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
          classes,
          setAttribute() {},
          removeAttribute(key) { delete this[key]; },
          set innerHTML(_) { assert.fail('Release data must not be inserted as HTML'); },
        });
      }
      return elements.get(id);
    },
  };
  const context = vm.createContext({ document });
  vm.runInContext(script.replace(/\binit\(\);\s*$/, ''), context);
  const sample = {
    status: 'available', currentVersion: '1.0.0', latestVersion: '1.1.0',
    changelog: '<script>unsafe</script>\n- Changes',
    releasesUrl: `https://github.com${repoPath}/releases`,
  };
  context.sample = sample;
  vm.runInContext('updateResult = sample; renderUpdates();', context);
  assert.equal(elements.get('updateBadgeText').textContent, 'Nueva v1.1.0');
  assert.ok(elements.get('updateBadge').classes.has('update-available'));
  assert.equal(elements.get('updateNotes').textContent, sample.changelog);
  assert.equal(elements.get('updateDownload').href, sample.releasesUrl);
  assert.ok(!elements.get('updateNotesWrap').classes.has('hidden'));
  vm.runInContext("updateResult = { status: 'no-release', currentVersion: '1.0.0' }; renderUpdates();", context);
  assert.ok(!elements.get('updateBadge').classes.has('update-available'));
  assert.ok(elements.get('updateNotesWrap').classes.has('hidden'));
  assert.match(elements.get('updateStatus').textContent, /no se encontró/);
});
