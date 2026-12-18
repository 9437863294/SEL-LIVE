/**
 * Pictures carried inside an email (`cid:` attachments) instead of linked from a web address.
 *
 * A linked picture only shows when the reader's mail service can fetch it: Gmail fetches through
 * Google's servers, so a picture on `localhost` (an email sent from a developer PC) or behind a
 * sign-in never shows, and Outlook hides linked pictures until the reader allows them. An attached
 * picture travels with the email and shows everywhere.
 *
 * Server only (uses `fetch` and `Buffer`). Dependency-free so node tests can load it.
 */

export interface InlineEmailImage {
  /** Referenced from the HTML as `cid:<cid>`. */
  cid: string;
  filename: string;
  content: Uint8Array;
  contentType: string;
}

/** Largest picture worth attaching; anything bigger falls back to its link. */
export const INLINE_IMAGE_MAX_BYTES = 3 * 1024 * 1024;

/** Formats every mail app shows. SVG is left out: Gmail and Outlook do not display it. */
const SHOWN_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const DEFAULT_PUBLIC_BASE = 'https://seltech.store';

const isPrivateHost = (hostname: string): boolean =>
  hostname === 'localhost' ||
  hostname === '0.0.0.0' ||
  hostname.startsWith('127.') ||
  hostname.startsWith('10.') ||
  hostname.startsWith('192.168.') ||
  hostname.endsWith('.local') ||
  hostname.includes(':');

/**
 * The app's address as the outside world reaches it: the configured one unless it is a private
 * address (a developer PC's `localhost`), then the live site. Used for links and picture fallbacks
 * in emails, which are read far from the machine that sent them.
 */
export function publicEmailBase(env: Record<string, string | undefined> = process.env): string {
  for (const candidate of [env.NEXT_PUBLIC_APP_URL, env.APP_BASE_URL]) {
    const value = (candidate || '').trim().replace(/\/+$/, '');
    if (!value) continue;
    try {
      const url = new URL(value);
      if ((url.protocol === 'https:' || url.protocol === 'http:') && !isPrivateHost(url.hostname)) return value;
    } catch {
      // not an address; try the next one
    }
  }
  return DEFAULT_PUBLIC_BASE;
}

const typeOf = (contentType: string | null | undefined): string => (contentType || '').split(';')[0].trim().toLowerCase();

const extensionOf = (contentType: string): string =>
  contentType === 'image/jpeg' ? 'jpg' : contentType === 'image/gif' ? 'gif' : contentType === 'image/webp' ? 'webp' : 'png';

function finish(content: Uint8Array, contentType: string, cid: string, name: string): InlineEmailImage | null {
  if (!SHOWN_TYPES.has(contentType) || !content.byteLength || content.byteLength > INLINE_IMAGE_MAX_BYTES) return null;
  return { cid, filename: `${name}.${extensionOf(contentType)}`, content, contentType };
}

/** Pictures fetched in the last hour, so a batch of invitations downloads each one once. */
const cache = new Map<string, { at: number; content: Uint8Array; contentType: string }>();
const CACHE_MS = 60 * 60 * 1000;

async function download(url: string, fetcher: typeof fetch): Promise<{ content: Uint8Array; contentType: string } | null> {
  const cached = cache.get(url);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  const response = await fetcher(url, { signal: AbortSignal.timeout(8000), redirect: 'follow' });
  if (!response.ok) return null;
  const contentType = typeOf(response.headers.get('content-type'));
  const declared = Number(response.headers.get('content-length') || 0);
  if (!SHOWN_TYPES.has(contentType) || declared > INLINE_IMAGE_MAX_BYTES) return null;
  const content = new Uint8Array(await response.arrayBuffer());
  const entry = { at: Date.now(), content, contentType };
  cache.set(url, entry);
  return entry;
}

export interface LoadInlineImageOptions {
  /** Where a site path such as `/logo.png` is fetched from, tried in order. */
  bases: readonly string[];
  fetcher?: typeof fetch;
}

/**
 * Turn a picture source into an attachment: a `data:` picture is decoded, a site path (`/logo.png`)
 * or an `https://` address is downloaded. Null when it cannot be had or no mail app would show it;
 * the caller then links it instead.
 */
export async function loadInlineEmailImage(
  source: string | null | undefined,
  cid: string,
  name: string,
  options: LoadInlineImageOptions,
): Promise<InlineEmailImage | null> {
  const value = (source || '').trim();
  if (!value) return null;
  const fetcher = options.fetcher ?? fetch;

  const data = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(value);
  if (data) {
    try {
      return finish(new Uint8Array(Buffer.from(data[2], 'base64')), typeOf(data[1]), cid, name);
    } catch {
      return null;
    }
  }

  const urls = value.startsWith('/') && !value.startsWith('//')
    ? options.bases.map((base) => `${base.replace(/\/+$/, '')}${value}`)
    : /^https?:\/\//i.test(value)
      ? [value]
      : [];
  for (const url of [...new Set(urls)]) {
    try {
      const got = await download(url, fetcher);
      const image = got ? finish(got.content, got.contentType, cid, name) : null;
      if (image) return image;
    } catch (error) {
      console.warn(`[email] Could not fetch the picture ${url}:`, error instanceof Error ? error.message : error);
    }
  }
  return null;
}

export const EMAIL_LOGO_CID = 'sel-company-logo';
const DEFAULT_LOGO_PATH = '/logo.png';

/**
 * The company logo for an email header: the Company Profile logo attached, else the app's own
 * `/logo.png` attached; when neither can be fetched, a link (https only) the reader may still load.
 * `src` goes in the <img>; `image` goes with the email (see mailAttachmentOf).
 */
export async function loadEmailLogo(
  companyLogo: string | null | undefined,
  options: LoadInlineImageOptions & { publicBase?: string },
): Promise<{ image: InlineEmailImage | null; src: string }> {
  const own = (companyLogo || '').trim();
  const image =
    (own ? await loadInlineEmailImage(own, EMAIL_LOGO_CID, 'company-logo', options) : null) ??
    (await loadInlineEmailImage(DEFAULT_LOGO_PATH, EMAIL_LOGO_CID, 'company-logo', options));
  if (image) return { image, src: `cid:${EMAIL_LOGO_CID}` };
  return { image: null, src: /^https:\/\//i.test(own) ? own : `${options.publicBase || publicEmailBase()}${DEFAULT_LOGO_PATH}` };
}

/** An attached picture in the shape the mailer (nodemailer) takes: inline, referenced by its cid. */
export function mailAttachmentOf(image: InlineEmailImage) {
  return {
    filename: image.filename,
    content: Buffer.from(image.content),
    contentType: image.contentType,
    cid: image.cid,
    contentDisposition: 'inline' as const,
  };
}

/** For tests: forget fetched pictures. */
export function clearInlineImageCache(): void {
  cache.clear();
}
