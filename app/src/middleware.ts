import type { APIContext, MiddlewareNext } from 'astro';
import { defineMiddleware } from 'astro:middleware';
import { COOKIE, hasPassword, validSession } from './lib/auth';
import { validMediaSig } from './lib/signed';
import './lib/engine'; // boot the clock with the server

const OPEN = ['/login', '/setup', '/api/login', '/api/setup', '/api/health'];

// State-changing requests must come from this app's own pages: this machine, or the
// Tailscale address (https://<machine>.<tailnet>.ts.net). Browsers send Origin on POST.
function trustedOrigin(origin: string | null): boolean {
  if (!origin) return true; // same-origin form posts from some browsers, curl health checks
  try {
    const u = new URL(origin);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || (u.protocol === 'https:' && u.hostname.endsWith('.ts.net'));
  } catch {
    return false;
  }
}

// Backstop for the app's own pages: scripts, images, and requests stay on this origin (the terminal's local
// WebSocket port aside). pages/*.html set their own sandbox CSP, so they're left alone.
const CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:", "media-src 'self' blob:", "font-src 'self' data:",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:*", "worker-src 'self'", "manifest-src 'self'",
  "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

export const onRequest = defineMiddleware(async (ctx, next) => {
  const res = await route(ctx, next);
  if (!ctx.url.pathname.startsWith('/pages/') && res.headers.get('content-type')?.startsWith('text/html')) {
    try { res.headers.set('content-security-policy', CSP); } catch { /* immutable (redirects): nothing to render anyway */ }
  }
  return res;
});

function route(ctx: APIContext, next: MiddlewareNext): Response | Promise<Response> {
  const p = ctx.url.pathname;
  if (ctx.request.method !== 'GET' && ctx.request.method !== 'HEAD' && !trustedOrigin(ctx.request.headers.get('origin'))) {
    return new Response(JSON.stringify({ error: 'untrusted origin' }), { status: 403 });
  }
  // Static files the browser fetches without a login (the manifest is requested without cookies).
  if (p.startsWith('/_astro/') || ['/favicon.svg', '/manifest.webmanifest', '/sw.js', '/icon-192.png', '/icon-512.png', '/badge.png'].includes(p)) return next();

  if (!hasPassword()) {
    if (p === '/setup' || p === '/api/setup' || p === '/api/health') return next();
    return ctx.redirect('/setup');
  }
  if (OPEN.includes(p) && p !== '/setup' && p !== '/api/setup') return next();
  // A page's signed media link opens that one file without a login (pages are sandboxed; see lib/signed.ts).
  if (ctx.request.method === 'GET' && p.startsWith('/api/files/') && validMediaSig(ctx.url)) return next();
  if (validSession(ctx.cookies.get(COOKIE)?.value)) return next();

  if (p.startsWith('/api/')) return new Response(JSON.stringify({ error: 'login required' }), { status: 401 });
  // Remember where they were headed (same-site paths only; api/login checks again).
  return ctx.redirect(p === '/' ? '/login' : `/login?next=${encodeURIComponent(p)}`);
}
