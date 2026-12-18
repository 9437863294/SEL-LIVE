import test from 'node:test';
import assert from 'node:assert/strict';

import {
  INLINE_IMAGE_MAX_BYTES,
  clearInlineImageCache,
  loadEmailLogo,
  loadInlineEmailImage,
  mailAttachmentOf,
  publicEmailBase,
} from '../src/lib/email-inline-images.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);

const fakeFetch = (routes, calls = []) => async (url) => {
  calls.push(url);
  const route = routes[url];
  if (!route) return new Response('missing', { status: 404 });
  return new Response(route.body, { status: 200, headers: { 'content-type': route.type } });
};

test('emails never point pictures at a developer PC', () => {
  assert.equal(publicEmailBase({ NEXT_PUBLIC_APP_URL: 'http://localhost:3000', APP_BASE_URL: 'https://seltech.store' }), 'https://seltech.store');
  assert.equal(publicEmailBase({ NEXT_PUBLIC_APP_URL: 'http://localhost:3000' }), 'https://seltech.store');
  assert.equal(publicEmailBase({ NEXT_PUBLIC_APP_URL: 'http://192.168.1.20:3000' }), 'https://seltech.store');
  assert.equal(publicEmailBase({ APP_BASE_URL: 'https://hr.example.com/' }), 'https://hr.example.com');
  assert.equal(publicEmailBase({}), 'https://seltech.store');
});

test('a site path is downloaded from the live site and attached', async () => {
  clearInlineImageCache();
  const calls = [];
  const fetcher = fakeFetch({ 'https://seltech.store/logo.png': { body: PNG, type: 'image/png' } }, calls);
  const image = await loadInlineEmailImage('/logo.png', 'logo', 'company-logo', { bases: ['https://seltech.store', 'http://localhost:3000'], fetcher });
  assert.deepEqual(calls, ['https://seltech.store/logo.png']);
  assert.equal(image.cid, 'logo');
  assert.equal(image.filename, 'company-logo.png');
  assert.equal(image.contentType, 'image/png');
  assert.deepEqual([...image.content], [...PNG]);
});

test('when the live site does not have it, the next address is tried', async () => {
  clearInlineImageCache();
  const calls = [];
  const fetcher = fakeFetch({ 'http://localhost:3000/email/new.png': { body: PNG, type: 'image/png' } }, calls);
  const image = await loadInlineEmailImage('/email/new.png', 'header', 'header', { bases: ['https://seltech.store', 'http://localhost:3000'], fetcher });
  assert.deepEqual(calls, ['https://seltech.store/email/new.png', 'http://localhost:3000/email/new.png']);
  assert.ok(image);
});

test('a data: logo is decoded; SVG, oversized and non-pictures are left as links', async () => {
  clearInlineImageCache();
  const data = `data:image/jpeg;base64,${Buffer.from(PNG).toString('base64')}`;
  const decoded = await loadInlineEmailImage(data, 'logo', 'company-logo', { bases: [] });
  assert.equal(decoded.contentType, 'image/jpeg');
  assert.equal(decoded.filename, 'company-logo.jpg');

  assert.equal(await loadInlineEmailImage('data:image/svg+xml;base64,PHN2Zy8+', 'logo', 'x', { bases: [] }), null);
  const fetcher = fakeFetch({
    'https://cdn.example.com/a.svg': { body: '<svg/>', type: 'image/svg+xml' },
    'https://cdn.example.com/page': { body: '<html>', type: 'text/html' },
    'https://cdn.example.com/huge.png': { body: new Uint8Array(INLINE_IMAGE_MAX_BYTES + 1), type: 'image/png' },
  });
  for (const url of ['https://cdn.example.com/a.svg', 'https://cdn.example.com/page', 'https://cdn.example.com/huge.png']) {
    assert.equal(await loadInlineEmailImage(url, 'x', 'x', { bases: [], fetcher }), null, url);
  }
  assert.equal(await loadInlineEmailImage('', 'x', 'x', { bases: [] }), null);
  assert.equal(await loadInlineEmailImage('javascript:alert(1)', 'x', 'x', { bases: [], fetcher }), null);
});

test('a failed download is not fatal', async () => {
  clearInlineImageCache();
  const fetcher = async () => {
    throw new Error('network down');
  };
  assert.equal(await loadInlineEmailImage('/logo.png', 'x', 'x', { bases: ['https://seltech.store'], fetcher }), null);
});

test("the email logo: the company's own, else the app's, else a link", async () => {
  clearInlineImageCache();
  const bases = ['https://seltech.store'];
  const fetcher = fakeFetch({
    'https://cdn.example.com/own.png': { body: PNG, type: 'image/png' },
    'https://seltech.store/logo.png': { body: PNG, type: 'image/png' },
  });
  const own = await loadEmailLogo('https://cdn.example.com/own.png', { bases, fetcher });
  assert.equal(own.src, 'cid:sel-company-logo');
  assert.equal(own.image.cid, 'sel-company-logo');

  const svg = await loadEmailLogo('https://cdn.example.com/missing.svg', { bases, fetcher });
  assert.equal(svg.src, 'cid:sel-company-logo', 'falls back to the app logo');

  clearInlineImageCache();
  const offline = async () => {
    throw new Error('offline');
  };
  assert.deepEqual(await loadEmailLogo('', { bases, fetcher: offline, publicBase: 'https://seltech.store' }), { image: null, src: 'https://seltech.store/logo.png' });
  assert.equal((await loadEmailLogo('https://cdn.example.com/own.png', { bases, fetcher: offline })).src, 'https://cdn.example.com/own.png');

  const attachment = mailAttachmentOf(own.image);
  assert.equal(attachment.cid, 'sel-company-logo');
  assert.equal(attachment.contentDisposition, 'inline');
  assert.ok(Buffer.isBuffer(attachment.content));
});
