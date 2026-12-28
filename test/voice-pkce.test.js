'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createVoicePkce } = require('../voice-pkce');
const { DiscordIPCClient } = require('../discord-ipc');
const id = '123456789012345678';
const redirectUri = 'http://127.0.0.1:47291/oauth/callback';
const scopes = 'rpc rpc.voice.read';

function response(scope = scopes) {
  return { ok: true, json: async () => ({ access_token: 'test-token-not-a-real-secret', scope }) };
}

test('PKCE uses a random verifier and one-time state, without a shared secret', async () => {
  let requests = 0;
  let challenge;
  const pkce = createVoicePkce({ fetchImpl: async (url, options) => {
    requests++;
    assert.equal(url, 'https://discord.com/api/v10/oauth2/token');
    assert.equal(options.body.get('client_id'), id);
    assert.equal(options.body.get('redirect_uri'), redirectUri);
    assert.equal(options.body.has('client_secret'), false);
    const verifier = options.body.get('code_verifier');
    assert.equal(crypto.createHash('sha256').update(verifier).digest('base64url'), challenge);
    return response();
  } });
  const url = new URL(pkce.start(id, redirectUri).authorizeUrl);
  challenge = url.searchParams.get('code_challenge');
  assert.equal(url.origin, 'https://discord.com');
  assert.equal(url.searchParams.get('scope'), scopes);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.has('code_verifier'), false);
  const params = new URLSearchParams({ state: url.searchParams.get('state'), code: 'fixture-code', iss: 'https://discord.com' });
  assert.equal(await pkce.complete(new URLSearchParams({ state: 'forged', code: 'bad' }), () => assert.fail()), false);
  assert.equal(pkce.getStatus().status, 'waiting');
  let consumed = 0;
  assert.equal(await pkce.complete(params, async (token, appId, valid) => {
    consumed++;
    assert.equal(token, 'test-token-not-a-real-secret');
    assert.equal(appId, id);
    assert.equal(valid(), true);
  }), true);
  assert.equal(await pkce.complete(params, () => assert.fail()), false);
  assert.equal(requests, 1);
  assert.equal(consumed, 1);
  assert.deepEqual(pkce.getStatus(), { status: 'success' });
});

test('PKCE rejects expired, denied, cancelled or insufficiently scoped authorization', async () => {
  let now = 0;
  let requests = 0;
  const pkce = createVoicePkce({ now: () => now, fetchImpl: async () => { requests++; return response('identify'); } });
  const start = () => new URL(pkce.start(id, redirectUri).authorizeUrl).searchParams.get('state');
  let state = start();
  now += 300001;
  assert.equal(await pkce.complete(new URLSearchParams({ state, code: 'expired' }), () => assert.fail()), false);
  state = start();
  assert.equal(await pkce.complete(new URLSearchParams({ state, error: 'access_denied' }), () => assert.fail()), false);
  state = start();
  pkce.cancel();
  assert.equal(await pkce.complete(new URLSearchParams({ state, code: 'cancelled' }), () => assert.fail()), false);
  assert.equal(requests, 0);
  state = start();
  assert.equal(await pkce.complete(new URLSearchParams({ state, code: 'insufficient-scope' }), () => assert.fail()), false);
  assert.equal(requests, 1);
  assert.equal(pkce.getStatus().status, 'error');
});

test('cancellation during token exchange prevents the token reaching IPC', async () => {
  let finish;
  const pkce = createVoicePkce({ fetchImpl: () => new Promise(resolve => { finish = resolve; }) });
  const state = new URL(pkce.start(id, redirectUri).authorizeUrl).searchParams.get('state');
  const completion = pkce.complete(new URLSearchParams({ state, code: 'fixture-code' }), () => assert.fail());
  pkce.cancel();
  finish(response());
  assert.equal(await completion, false);
  assert.equal(pkce.getStatus().status, 'idle');
});

test('an OAuth access token authenticates the same IPC connection then subscribes to voice events', async () => {
  const ipc = new DiscordIPCClient();
  ipc.status = 'connected'; ipc.clientId = id; ipc.socket = {};
  const commands = [];
  ipc._request = async (cmd, args, event) => {
    commands.push({ cmd, args, event });
    return { data: {} };
  };
  await assert.rejects(() => ipc.authorizeVoiceWithToken('fixture-token', '999999999999999999'));
  assert.equal(commands.length, 0);
  await ipc.authorizeVoiceWithToken('fixture-token', id);
  assert.equal(commands[0].cmd, 'AUTHENTICATE');
  assert.equal(commands[1].event, 'VOICE_CHANNEL_SELECT');
  assert.equal(commands[2].cmd, 'GET_SELECTED_VOICE_CHANNEL');
  assert.equal(ipc.voiceAuthorized, true);
  assert.equal(JSON.stringify(ipc.getState()).includes('fixture-token'), false);
});
