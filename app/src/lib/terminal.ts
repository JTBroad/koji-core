import crypto from 'node:crypto';
import path from 'node:path';
import { STATE_DIR, readJson } from './paths';

// Talks to the terminal host (app/term-host.mjs), which owns the shells. See that file for the safety model.

/** How long an unlock lasts before the password is needed again */
export const TICKET_HOURS = 12;

export const termPort = () => Number(process.env.TERM_PORT || Number(process.env.PORT || 4321) + 10);

const secret = (): string | null => readJson<{ secret?: string } | null>(path.join(STATE_DIR, 'auth.json'), null)?.secret ?? null;
const hmac = (key: string, payload: string) => crypto.createHmac('sha256', key).update(payload).digest('base64url');

/** A signed, expiring ticket the browser hands the host to open or reattach a shell */
export function newTicket(): { ticket: string; exp: number } | null {
  const key = secret();
  if (!key) return null;
  const exp = Date.now() + TICKET_HOURS * 3600_000;
  return { ticket: `${exp}.${hmac(key, `koji-term-ticket:${exp}`)}`, exp };
}

/** Call the host's admin API. Returns null when the host isn't running. */
export async function hostCall<T>(pathname: string, body?: unknown): Promise<T | null> {
  const key = secret();
  if (!key) return null;
  try {
    const res = await fetch(`http://127.0.0.1:${termPort()}${pathname}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'x-koji-term': hmac(key, 'koji-term-admin'), 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export interface TermSession { id: string; title: string; createdAt: number; lastSeen: number; attached: number }
export interface TermState { enabled: boolean; sessions: TermSession[]; max: number }
