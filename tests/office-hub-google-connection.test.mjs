/**
 * Keeping a Google connection alive (src/lib/office-hub-google-server.ts), against the in-memory
 * Firestore and a made-up Google.
 *
 * seltech.store and a local copy share one database. Each is loaded here as its own module, with its
 * own Google client and encryption key, because that is what they are: two servers, one record.
 *
 * Run: node --experimental-strip-types --no-warnings --import ./tests/helpers/server-module-hooks.mjs --test tests/office-hub-google-connection.test.mjs
 */

import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { FakeFirestore } from './helpers/fake-firestore.mjs';

const USER = 'asha';
const COLLECTION = 'officeHubGoogleConnections';
const CALENDAR = 'https://www.googleapis.com/auth/calendar.events';
const keyOf = (letter) => Buffer.alloc(32, letter).toString('base64');

/* ── a made-up Google ── */

const google = { tokens: new Map(), secrets: {}, issued: 0, endsIn: null, calls: 0 };

function answer(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

globalThis.fetch = async (input, init) => {
  const url = String(input);
  const form = init?.body instanceof URLSearchParams ? init.body : new URLSearchParams();
  google.calls += 1;

  if (url.endsWith('/revoke')) {
    const grant = google.tokens.get(form.get('token'));
    if (!grant) return answer(400, { error: 'invalid_token' });
    grant.ended = true;
    return answer(200, {});
  }
  if (!url.endsWith('/token')) throw new Error(`unexpected call to ${url}`);

  const client = form.get('client_id');
  if (google.secrets[client] !== form.get('client_secret')) return answer(401, { error: 'invalid_client' });
  const ends = google.endsIn === null ? {} : { refresh_token_expires_in: google.endsIn };

  if (form.get('grant_type') === 'authorization_code') {
    const token = `refresh-${++google.issued}`;
    google.tokens.set(token, { client, ended: false });
    return answer(200, { access_token: 'access', refresh_token: token, expires_in: 3600, scope: `${CALENDAR} openid email`, ...ends });
  }
  const grant = google.tokens.get(form.get('refresh_token'));
  if (!grant || grant.ended) return answer(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
  if (grant.client !== client) return answer(401, { error: 'unauthorized_client', error_description: 'Unauthorized' });
  return answer(200, { access_token: `access-for-${client}`, expires_in: 3600, ...ends });
};

/* ── the two copies ── */

let copies = 0;
async function copyOfTheApp({ client, key, secret = `secret-of-${client}` }) {
  const server = await import(`../src/lib/office-hub-google-server.ts?copy=${++copies}`);
  const settings = { client, key, secret };
  const run = (work) => {
    process.env.GOOGLE_OAUTH_CLIENT_ID = settings.client;
    process.env.GOOGLE_OAUTH_CLIENT_SECRET = settings.secret;
    process.env.OFFICE_HUB_GOOGLE_TOKEN_KEY = settings.key;
    return work();
  };
  return {
    settings,
    connect: () => run(() => server.completeGoogleConnection({ code: 'code', userId: USER })),
    use: () => run(() => server.googleAccessTokenFor(USER)),
    status: () => run(() => server.googleConnectionFor(USER)),
    disconnect: () => run(() => server.disconnectGoogle(USER)),
    share: () => run(() => server.setSharedGoogleAccount({ userId: USER, userName: 'Asha', share: true })),
    shared: () => run(() => server.sharedGoogleAccount()),
    /** The same copy after a restart: nothing cached, so Google is asked again. */
    restarted: () => copyOfTheApp(settings),
  };
}

const quiet = console.error;
beforeEach(() => {
  globalThis.__db = new FakeFirestore();
  google.tokens.clear();
  google.secrets = { live: 'secret-of-live', local: 'secret-of-local' };
  google.endsIn = null;
  console.error = () => {};
});
test.after(() => {
  console.error = quiet;
});

/** Background bookkeeping writes are not awaited by the code under test. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const record = () => globalThis.__db.read(COLLECTION, USER);

/** A connection as the version before this one stored it: one set of fields for every copy. */
function storeTheOldWay() {
  const { copies: held, ...rest } = record();
  const [grant] = Object.values(held ?? {});
  globalThis.__db.seed(COLLECTION, USER, { ...rest, ...(grant ?? {}) });
}

for (const [what, localKey] of [['different keys', keyOf('b')], ['the same key', keyOf('a')]]) {
  test(`connecting on the local copy leaves the live one connected (${what})`, async () => {
    const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
    const local = await copyOfTheApp({ client: 'local', key: localKey });

    await live.connect();
    await local.connect();

    assert.equal((await (await live.restarted()).use()), 'access-for-live');
    assert.equal((await (await local.restarted()).use()), 'access-for-local');
    await settle();
    assert.equal((await live.status()).health, 'connected');
    assert.equal((await local.status()).health, 'connected');
  });
}

test('a copy that cannot use an older connection does not mark it dead for the copy that can', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();
  storeTheOldWay();

  const local = await copyOfTheApp({ client: 'local', key: keyOf('a') });
  await assert.rejects(local.use());
  await settle();

  assert.equal((await local.status()).health, 'reauth-required', 'so the shared account is tried here instead');
  assert.equal((await live.status()).health, 'connected');
  assert.equal(await (await live.restarted()).use(), 'access-for-live');
});

test('an older connection keeps working without connecting again', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();
  storeTheOldWay();

  const updated = await live.restarted();
  assert.equal((await updated.status()).health, 'connected');
  assert.equal(await updated.use(), 'access-for-live');
});

test('a wrong app secret on the server does not end anybody’s connection', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();

  google.secrets.live = 'a-new-secret';
  await assert.rejects((await live.restarted()).use(), (error) => !/Reconnect/.test(error.message));
  await settle();
  assert.equal((await live.status()).health, 'connected');

  google.secrets.live = 'secret-of-live';
  assert.equal(await (await live.restarted()).use(), 'access-for-live', 'it works again once the secret is right');
});

test('a connection Google really ended asks for a reconnect, and reconnecting clears it', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();
  for (const grant of google.tokens.values()) grant.ended = true;

  const later = await live.restarted();
  await assert.rejects(later.use(), /Reconnect Google/);
  await settle();
  assert.equal((await later.status()).health, 'reauth-required');

  await later.connect();
  assert.equal((await later.status()).health, 'connected');
  assert.equal((await later.status()).reauthReason, null);
});

test('an end date from Google is shown while it runs, and named as the cause afterwards', async () => {
  google.endsIn = 604_799;
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();

  const days = (Date.parse((await live.status()).expiresAt) - Date.now()) / 86_400_000;
  assert.ok(days > 6.9 && days < 7.1, `expected about 7 days, got ${days}`);

  // Connecting again after the Google project is fixed: no end date, and the old one is gone.
  google.endsIn = null;
  await live.connect();
  assert.equal((await live.status()).expiresAt, null);

  google.endsIn = 0.001;
  await live.connect();
  for (const grant of google.tokens.values()) grant.ended = true;
  await settle();
  await assert.rejects((await live.restarted()).use(), /Testing/);
});

test('disconnecting one copy does not end the other’s connection', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  const local = await copyOfTheApp({ client: 'local', key: keyOf('b') });
  await live.connect();
  await live.share();
  await local.connect();

  assert.deepEqual(await local.disconnect(), { revoked: true });
  assert.equal((await local.status()).health, 'disconnected');
  assert.equal(await (await live.restarted()).use(), 'access-for-live');
  assert.equal((await live.shared()).available, true);

  assert.deepEqual(await live.disconnect(), { revoked: true });
  assert.equal(record(), undefined, 'nobody holds a connection any more, so nothing is kept');
});

for (const [when, triedFirst] of [['after trying it', true], ['without trying it', false]]) {
  test(`disconnecting where an older connection cannot be used leaves it alone (${when})`, async () => {
    const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });

    for (const key of [keyOf('a'), keyOf('b')]) {
      globalThis.__db = new FakeFirestore();
      await live.connect();
      storeTheOldWay();
      globalThis.__db.seed(COLLECTION, USER, { ...record(), sharedForOffice: true });

      const local = await copyOfTheApp({ client: 'local', key });
      if (triedFirst) await assert.rejects(local.use());
      await settle();
      assert.deepEqual(await local.disconnect(), { revoked: false });
      assert.equal((await local.status()).health, 'disconnected');
      assert.equal(await (await live.restarted()).use(), 'access-for-live');
      await settle();
      assert.equal((await live.shared()).available, true);

      await live.disconnect();
      assert.equal(record(), undefined, 'the other copy kept nothing of it');
    }
  });
}

test('reconnecting replaces an older connection, so a later Disconnect leaves nothing', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();
  storeTheOldWay();
  globalThis.__db.seed(COLLECTION, USER, { ...record(), sharedForOffice: true });

  await live.connect();
  assert.equal(record().refreshTokenCipher, null);
  assert.equal((await live.shared()).available, true, 'still shared');

  await live.disconnect();
  assert.equal(record(), undefined);
});

test('disconnecting where the account was shared ends the sharing, even if another copy is connected', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  const local = await copyOfTheApp({ client: 'local', key: keyOf('b') });
  await live.connect();
  await live.share();
  await local.connect();

  await live.disconnect();
  assert.equal(await live.shared(), null);
  assert.equal(await (await local.restarted()).use(), 'access-for-local');

  await live.connect();
  assert.equal(await live.shared(), null, 'connecting again does not share again');
});

test('a reconnect made on a server still running the older version counts after it is updated', async () => {
  // Same client and key on both, so both are the same copy.
  const updated = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await updated.connect();
  for (const grant of google.tokens.values()) grant.ended = true;
  await assert.rejects((await updated.restarted()).use());
  await settle();
  assert.equal((await updated.status()).health, 'reauth-required');

  const refused = record().copies;
  globalThis.__db = new FakeFirestore();
  await settle();
  await updated.connect();
  storeTheOldWay();
  globalThis.__db.seed(COLLECTION, USER, { ...record(), copies: refused });

  assert.equal((await updated.status()).health, 'connected');
  assert.equal(await (await updated.restarted()).use(), 'access-for-live');
});

test('a connection past its end date is not offered as connected', async () => {
  google.endsIn = 0.001;
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();
  await settle();
  const status = await live.status();
  assert.equal(status.health, 'reauth-required');
  assert.match(status.reauthReason, /Testing/);
});

test('a copy that connects while another is disconnecting keeps its connection', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  const local = await copyOfTheApp({ client: 'local', key: keyOf('b') });
  await live.connect();

  const realFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    if (String(args[0]).endsWith('/revoke')) {
      globalThis.fetch = realFetch;
      await local.connect();
    }
    return realFetch(...args);
  };
  await live.disconnect();
  assert.equal(await (await local.restarted()).use(), 'access-for-local');
});

test('Google’s answer returns the person to the site, not to the server’s own address', async () => {
  // On the live server a request arrives addressed to the container, which no browser can open.
  const before = process.env.APP_BASE_URL;
  delete process.env.NEXT_PUBLIC_APP_URL;
  process.env.APP_BASE_URL = 'https://seltech.store';
  try {
    const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
    await live.status(); // sets this copy's client and key

    const server = await import('../src/lib/office-hub-google-server.ts');
    const { GET } = await import('../src/app/api/office-hub/google/callback/route.ts');
    const state = new URL(server.googleAuthorizeUrl({ userId: USER, returnTo: '/office-hub/settings' })).searchParams.get('state');
    const come = async (query) => new URL((await GET(new Request(`https://0.0.0.0:8080/api/office-hub/google/callback?${query}`))).headers.get('location'));

    const connected = await come(new URLSearchParams({ state, code: 'code' }));
    assert.equal(connected.origin + connected.pathname, 'https://seltech.store/office-hub/settings');
    assert.equal(connected.searchParams.get('google'), 'connected');

    const refused = await come('state=forged');
    assert.equal(refused.origin, 'https://seltech.store');
    assert.equal(refused.searchParams.get('google'), 'invalid-state');
  } finally {
    if (before === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = before;
  }
});

test('disconnecting the only copy removes the record, an older one included', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();
  await live.disconnect();
  assert.equal(record(), undefined);

  await live.connect();
  storeTheOldWay();
  await live.disconnect();
  assert.equal(record(), undefined);
});

test('a refusal that arrives after a reconnect does not mark the new connection', async () => {
  const live = await copyOfTheApp({ client: 'live', key: keyOf('a') });
  await live.connect();
  for (const grant of google.tokens.values()) grant.ended = true;

  // The refusal of the old token is on its way back while the owner connects again.
  const realFetch = globalThis.fetch;
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  globalThis.fetch = async (...args) => { const response = await realFetch(...args); await held; return response; };
  const late = (await live.restarted()).use();
  await settle();
  globalThis.fetch = realFetch;
  await live.connect();
  release();
  await assert.rejects(late);
  await settle();

  assert.equal((await live.status()).health, 'connected');
});
