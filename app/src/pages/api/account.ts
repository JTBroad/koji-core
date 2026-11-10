import type { APIRoute } from 'astro';
import { COOKIE, changePassword, cookieOptions, newSession, signOutEverywhere } from '../../lib/auth';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// The Status page's Sign-in card. signout-all: every device (this one too) needs the password again.
// password: change it; this browser stays signed in with a fresh session, every other device is signed out.
export const POST: APIRoute = async ({ request, cookies }) => {
  const b = await request.json().catch(() => ({}));
  if (b.action === 'signout-all') {
    signOutEverywhere();
    cookies.delete(COOKIE, { path: '/' });
    return json({ ok: true });
  }
  if (b.action === 'password') {
    if (String(b.password ?? '') !== String(b.confirm ?? '')) return json({ error: "The new passwords don't match." }, 400);
    const res = changePassword(String(b.current ?? ''), String(b.password ?? ''));
    if (!res.ok) return json({ error: res.error }, res.wait ? 429 : 400);
    const s = newSession();
    cookies.set(COOKIE, s.value, cookieOptions(request, s.maxAge));
    return json({ ok: true });
  }
  return json({ error: 'unknown action' }, 400);
};
