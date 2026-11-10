import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, readJson, writeJson } from './paths';

// Single-user login. The password is set in the browser on first run and stored only as a
// salted scrypt hash in state/auth.json. To reset: delete that file on the home machine.

interface AuthFile { salt: string; hash: string; secret: string; createdAt: string }

const FILE = path.join(STATE_DIR, 'auth.json');
const SESSION_DAYS = 30;
// Named per instance (by app port): browsers share cookies across ports on one host, and two agents
// on one machine are both served from <machine>.<tailnet>.ts.net.
export const COOKIE = `koji_session_${process.env.PORT || '4321'}`;

export function hasPassword(): boolean {
  return fs.existsSync(FILE);
}

function scrypt(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

export function setPassword(password: string) {
  const salt = crypto.randomBytes(16).toString('hex');
  writeJson(FILE, {
    salt,
    hash: scrypt(password, salt),
    secret: crypto.randomBytes(32).toString('hex'),
    createdAt: new Date().toISOString(),
  } satisfies AuthFile);
}

// Simple global rate limit: everything arrives from localhost via Tailscale, so per-IP is moot.
let failures = 0;
let lockedUntil = 0;

export function checkPassword(password: string): { ok: boolean; wait?: number } {
  const now = Date.now();
  if (now < lockedUntil) return { ok: false, wait: Math.ceil((lockedUntil - now) / 1000) };
  const a = readJson<AuthFile | null>(FILE, null);
  if (!a) return { ok: false };
  const ok = crypto.timingSafeEqual(Buffer.from(scrypt(password, a.salt), 'hex'), Buffer.from(a.hash, 'hex'));
  if (ok) {
    failures = 0;
    return { ok };
  }
  failures++;
  if (failures >= 5) lockedUntil = now + Math.min(60_000 * 2 ** (failures - 5), 3600_000);
  return { ok: false };
}

function sign(payload: string, secret: string) {
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function newSession(): { value: string; maxAge: number } {
  const a = readJson<AuthFile | null>(FILE, null)!;
  const exp = String(Date.now() + SESSION_DAYS * 86400_000);
  return { value: `${exp}.${sign(exp, a.secret)}`, maxAge: SESSION_DAYS * 86400 };
}

export function validSession(value: string | undefined): boolean {
  if (!value) return false;
  const a = readJson<AuthFile | null>(FILE, null);
  if (!a) return false;
  const [exp, sig] = value.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const got = Buffer.from(sig), expected = Buffer.from(sign(exp, a.secret));
  return got.length === expected.length && crypto.timingSafeEqual(got, expected); // byte lengths: non-ASCII would throw
}

/** End every session and terminal ticket (both are signed with the secret). The password stays. */
export function signOutEverywhere() {
  const a = readJson<AuthFile | null>(FILE, null);
  if (a) writeJson(FILE, { ...a, secret: crypto.randomBytes(32).toString('hex') } satisfies AuthFile);
}

/** New password after checking the current one (same lockout as login). Also signs out every other device. */
export function changePassword(current: string, next: string): { ok: boolean; wait?: number; error?: string } {
  if (next.length < 10) return { ok: false, error: 'The new password needs at least 10 characters.' };
  const res = checkPassword(current);
  if (!res.ok) return { ...res, error: res.wait ? `Too many tries. Wait ${res.wait} s.` : 'The current password is wrong.' };
  setPassword(next); // new salt and new secret
  return { ok: true };
}

export function cookieOptions(request: Request, maxAge: number) {
  const https = new URL(request.url).protocol === 'https:' || request.headers.get('x-forwarded-proto') === 'https';
  return { httpOnly: true, secure: https, sameSite: 'strict' as const, path: '/', maxAge };
}
