import crypto from 'node:crypto';
import { typeOf } from './files';

// Signed media links for pages/*.html. Pages run in an opaque sandbox with no login cookie, so a <video> there
// can't fetch /api/files. When the app serves a page, it signs each media src the page names; the signature opens
// that one file (audio, video or image only) for a few hours, nothing else. The key lives in memory: a restart voids
// old links, and reloading the page (served no-store) signs fresh ones. On globalThis so every bundle chunk shares it.
const g = globalThis as { __kojiMediaKey?: Buffer };
const KEY = (g.__kojiMediaKey ??= crypto.randomBytes(32));
const TTL = 6 * 3600; // seconds: long enough to leave a tab open and still seek
const MEDIA = new Set(['audio', 'video', 'image']);

const mac = (rel: string, exp: number) => crypto.createHmac('sha256', KEY).update(`${rel}\n${exp}`).digest('base64url');

// "/api/files/downloads/a%20b.mp4" -> "downloads/a b.mp4", or null if it doesn't decode.
function relOf(pathname: string): string | null {
  try { return pathname.replace(/^\/api\/files\/?/, '').split('/').map(decodeURIComponent).join('/'); } catch { return null; }
}

/** Adds ?exp=…&sig=… to every src="/api/files/…" (and poster) in a page that points at audio, video or an image. */
export function signPage(html: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + TTL;
  return html.replace(/(\s(?:src|poster)=["'])(\/api\/files\/[^"'?#]+)(["'])/gi, (all, a: string, p: string, b: string) => {
    const rel = relOf(p);
    if (!rel || !MEDIA.has(typeOf(rel)[0])) return all;
    return `${a}${p}?exp=${exp}&sig=${mac(rel, exp)}${b}`;
  });
}

/** True when a GET to /api/files carries a live signature for exactly this media file. */
export function validMediaSig(url: URL, now = Date.now()): boolean {
  const rel = relOf(url.pathname);
  const exp = Number(url.searchParams.get('exp'));
  const sig = url.searchParams.get('sig') ?? '';
  if (!rel || !MEDIA.has(typeOf(rel)[0]) || !Number.isInteger(exp) || exp * 1000 < now) return false;
  const want = Buffer.from(mac(rel, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
