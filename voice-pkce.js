'use strict';

const crypto = require('node:crypto');
const SCOPES = ['rpc', 'rpc.voice.read'];
const TTL = 5 * 60 * 1000;
const CLIENT_ID = /^\d{15,22}$/;

// Local, single-use OAuth session. The verifier and access token never go to
// the interface, config file or a Presence-operated server.
function createVoicePkce({ fetchImpl = fetch, now = Date.now } = {}) {
  let pending = null;
  let status = { status: 'idle' };
  let generation = 0;
  const normalize = () => {
    if (pending && pending.expires <= now()) {
      pending = null;
      status = { status: 'error', message: 'La autorización caducó. Inténtalo otra vez.' };
    }
    return { ...status };
  };

  function start(clientId, redirectUri) {
    if (!CLIENT_ID.test(clientId)) throw new Error('Presence no tiene un Client ID válido.');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const state = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    pending = { clientId, redirectUri, verifier, state, expires: now() + TTL };
    generation++;
    status = { status: 'waiting' };
    const url = new URL('https://discord.com/oauth2/authorize');
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri,
      response_type: 'code', scope: SCOPES.join(' '), state,
      code_challenge: challenge, code_challenge_method: 'S256', prompt: 'consent' }).toString();
    return { authorizeUrl: url.href, expiresIn: TTL / 1000 };
  }

  function cancel() {
    pending = null;
    generation++;
    status = { status: 'idle' };
  }

  async function complete(params, useToken) {
    normalize();
    // An unrelated or forged callback cannot invalidate a live request.
    if (!pending || params.getAll('state').length !== 1 || params.get('state') !== pending.state) return false;
    const session = pending;
    const attempt = generation;
    pending = null;
    status = { status: 'working' };
    const valid = () => attempt === generation;
    try {
      if (params.get('error') || params.getAll('code').length !== 1 || !params.get('code') ||
          (params.has('iss') && params.get('iss') !== 'https://discord.com')) {
        throw new Error('Discord no concedió la autorización de voz. Puedes seguir usando el Party manual.');
      }
      const response = await fetchImpl('https://discord.com/api/v10/oauth2/token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: session.clientId, grant_type: 'authorization_code',
          code: params.get('code'), redirect_uri: session.redirectUri, code_verifier: session.verifier }),
      });
      const token = await response.json().catch(() => ({}));
      if (!response.ok || !token.access_token || !SCOPES.every(scope => String(token.scope || '').split(/\s+/).includes(scope))) {
        throw new Error('Discord no habilitó los permisos de voz para Presence. El Party manual sigue disponible.');
      }
      if (!valid()) return false;
      await useToken(token.access_token, session.clientId, valid);
      if (!valid()) return false;
      status = { status: 'success' };
      return true;
    } catch {
      if (valid()) status = { status: 'error', message: 'No se pudo autorizar la voz con Discord. Comprueba los permisos; el Party manual sigue disponible.' };
      return false;
    }
  }

  return { start, complete, cancel, getStatus: normalize };
}

module.exports = { createVoicePkce };
