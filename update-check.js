'use strict';

const pkg = require('./package.json');
const CACHE_MS = 60_000;
const TIMEOUT_MS = 6_000;

// GitHub's latest-release endpoint returns stable releases. Compare numeric
// components instead of strings (e.g. 1.10.0 > 1.9.0).
function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value.trim());
  if (!match) return null;
  const numbers = match.slice(1, 4).map(Number);
  if (!numbers.every(Number.isSafeInteger)) return null;
  const prerelease = match[4] ? match[4].split('.') : [];
  if (prerelease.some((id) => /^\d+$/.test(id) && !/^(0|[1-9]\d*)$/.test(id))) return null;
  return { numbers, prerelease };
}

function isNewerStable(current, latest) {
  const a = parseVersion(current);
  const b = parseVersion(latest);
  if (!a || !b || b.prerelease.length) return null;
  for (let i = 0; i < 3; i++) {
    if (a.numbers[i] !== b.numbers[i]) return b.numbers[i] > a.numbers[i];
  }
  return a.prerelease.length > 0;
}

function createUpdateChecker({ fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const repo = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(pkg.repository.url);
  if (!repo) throw new Error('Invalid GitHub repository in package.json');
  const [, owner, name] = repo;
  const releasesUrl = `https://github.com/${owner}/${name}/releases`;
  const apiUrl = `https://api.github.com/repos/${owner}/${name}/releases/latest`;
  const base = { currentVersion: pkg.version, releasesUrl };
  let cached = null;
  let expiresAt = 0;
  let pending = null;

  async function requestRelease() {
    try {
      // No Discord data, GitHub token or user-provided URL is sent.
      const response = await fetchImpl(apiUrl, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Presence/${pkg.version}`,
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
      if (response.status === 404) {
        return { ...base, status: 'no-release' };
      }
      if (!response.ok) return { ...base, status: 'unavailable' };

      const release = await response.json();
      const newer = isNewerStable(pkg.version, release.tag_name);
      if (release.draft || release.prerelease || newer === null) {
        return { ...base, status: 'unavailable' };
      }
      return {
        ...base,
        status: newer ? 'available' : 'current',
        latestVersion: release.tag_name.trim().replace(/^v/, ''),
        releaseName: typeof release.name === 'string' ? release.name.slice(0, 150) : '',
        changelog: typeof release.body === 'string' ? release.body.slice(0, 32_000) : '',
      };
    } catch {
      // Offline, rate limited, invalid reply, etc. must never prevent startup.
      return { ...base, status: 'unavailable' };
    }
  }

  return function checkForUpdates() {
    if (cached && now() < expiresAt) return Promise.resolve(cached);
    if (pending) return pending;
    pending = requestRelease().then((result) => {
      cached = result;
      expiresAt = now() + CACHE_MS;
      return result;
    }).finally(() => { pending = null; });
    return pending;
  };
}

module.exports = { createUpdateChecker, isNewerStable };
