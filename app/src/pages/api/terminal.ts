import type { APIRoute } from 'astro';
import { checkPassword } from '../../lib/auth';
import { hostCall, newTicket, termPort, type TermState } from '../../lib/terminal';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

/** Is the terminal on, and which shells are open. `up: false` means the terminal host isn't running. */
export const GET: APIRoute = async () => {
  const state = await hostCall<TermState>('/sessions');
  return json(state ? { up: true, port: termPort(), ...state } : { up: false, port: termPort(), enabled: false, sessions: [], max: 0 });
};

// Actions: unlock (password -> ticket), enable (on/off), kill (one session).
export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => ({}));
  switch (body.action) {
    case 'unlock': {
      const check = checkPassword(String(body.password ?? ''));
      if (!check.ok) return json({ error: check.wait ? `Too many tries. Wait ${check.wait} s.` : 'Wrong password.' }, 401);
      const t = newTicket();
      return t ? json(t) : json({ error: 'No login set up.' }, 500);
    }
    case 'enable': {
      const r = await hostCall<{ enabled: boolean }>('/enable', { on: body.on === true });
      return r ? json(r) : json({ error: 'The terminal host is not running. Restart the app.' }, 503);
    }
    case 'kill': {
      const r = await hostCall<{ ok: boolean }>('/kill', { id: String(body.id ?? '') });
      return r ? json(r) : json({ error: 'The terminal host is not running.' }, 503);
    }
    default:
      return json({ error: 'unknown action' }, 400);
  }
};
