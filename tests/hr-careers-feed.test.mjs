/**
 * `GET /api/careers/feed` against the in-memory Firestore: which vacancies are in the job feed, what
 * each carries from HR Settings, and that the feed is off with its switch.
 *
 * Needs the server-module hooks:
 * `node --experimental-strip-types --import ./tests/helpers/server-module-hooks.mjs --test …`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeFirestore } from './helpers/fake-firestore.mjs';
import { GET } from '../src/app/api/careers/feed/route.ts';

async function feed(careers = {}) {
  const db = new FakeFirestore();
  globalThis.__db = db;
  await db.collection('hrSettings').doc('default').set({ careers });
  const add = async (id, channels, { posting = {}, jd = {}, status = 'OPEN' } = {}) => {
    await db.collection('hrRequirements').doc(`req-${id}`).set({ status, designation: id });
    await db.collection('jobDescriptions').doc(id).set({
      status: 'Published',
      title: id,
      location: 'Angul, Odisha',
      requirementId: `req-${id}`,
      ...jd,
      posting: { slug: `${id}-abc123`, status: 'LIVE', channels, publishedAt: '2026-12-20T05:00:00.000Z', closesOn: null, ...posting },
    });
  };
  await add('careers-only', ['careers']);
  await add('indeed-only', ['indeed']);
  await add('both', ['careers', 'indeed']);
  await add('referral-only', ['referral']);
  await add('past-closing', ['careers', 'indeed'], { posting: { closesOn: '2020-01-01' } });
  await add('closed', ['careers', 'indeed'], { posting: { status: 'CLOSED' } });
  await add('not-recruiting', ['careers', 'indeed'], { status: 'DRAFT' });
  const response = await GET(new Request('https://seltech.store/api/careers/feed', { headers: { host: 'seltech.store', 'x-forwarded-proto': 'https' } }));
  return { response, xml: await response.text() };
}

test('the feed has every open careers-page vacancy, ticked for Indeed or not, once each', async () => {
  const { response, xml } = await feed({ indeedAccountEmail: 'hr@example.com' });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/xml/);
  const titles = [...xml.matchAll(/<title><!\[CDATA\[(.*?)\]\]><\/title>/g)].map((match) => match[1]).sort();
  assert.deepEqual(titles, ['both', 'careers-only', 'indeed-only']);
  assert.equal((xml.match(/<email><!\[CDATA\[hr@example\.com\]\]><\/email>/g) || []).length, 3);
  assert.equal((xml.match(/src=indeed&source=Indeed/g) || []).length, 3);
});

test('without an Indeed account email the element is there, empty', async () => {
  const { xml } = await feed();
  assert.equal((xml.match(/<email><\/email>/g) || []).length, 3);
});

test('switched off, the feed is not found', async () => {
  const { response } = await feed({ jobFeed: false });
  assert.equal(response.status, 404);
});
