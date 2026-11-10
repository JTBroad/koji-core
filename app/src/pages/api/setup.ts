import type { APIRoute } from 'astro';
import fs from 'node:fs';
import path from 'node:path';
import { COOKIE, cookieOptions, hasPassword, newSession, setPassword } from '../../lib/auth';
import { applyIdentity, validName } from '../../lib/identity';
import { createItem } from '../../lib/inbox';
import { applyGoals, fileStarterItems } from '../../lib/starter';
import { engine } from '../../lib/engine';
import { getControl, setControl, validZone } from '../../lib/control';

// First run only: onboarding. Name the agent, add tweaks to its soul, set starting goals, file the interview and starter items, optionally queue a v1 import,
// and set the password. Refuses once a password exists (reset = delete state/auth.json).
export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  if (hasPassword()) return new Response('Password already set.', { status: 403 });
  const form = await request.formData();
  const pw = String(form.get('password') ?? '');
  const name = String(form.get('name') ?? '').trim();
  const tweaks = String(form.get('tweaks') ?? '').slice(0, 2000);
  const goals = String(form.get('goals') ?? '').slice(0, 2000);
  const v1 = String(form.get('v1') ?? '').trim().replace(/^["']|["']$/g, ''); // pasted paths often come quoted
  if (pw.length < 10 || pw !== String(form.get('confirm') ?? '')) return redirect('/setup?error=pw', 303);
  if (!validName(name)) return redirect('/setup?error=name', 303);
  const timeZone = String(form.get('timeZone') ?? '').trim();
  if (!validZone(timeZone)) return redirect('/setup?error=tz', 303);
  if (v1 && !(fs.existsSync(v1) && fs.statSync(v1).isDirectory())) return redirect('/setup?error=v1', 303);

  setPassword(pw);
  setControl({ heartbeat: { ...getControl().heartbeat, timeZone } }); // asked, never assumed
  const changed = [...applyIdentity(name, tweaks), ...applyGoals(goals), ...fileStarterItems()];
  if (v1) {
    const { path: p } = createItem('Bring in data from v1', 'koji', [
      `The user asked to bring in data from a v1 folder at onboarding: \`${path.resolve(v1)}\``,
      '',
      'Follow the `migrate-v1` skill: one phase per run, checklist kept in this item. The v1 folder is read-only.',
    ].join('\n'), { from: 'onboarding', by: 'user', note: 'filed by onboarding.' });
    changed.push(p);
  }
  if (changed.length) {
    const what = [changed.includes('AGENTS.md') && `named ${name}`, tweaks.trim() && 'soul tweaks', goals.trim() && 'starting goals', v1 && 'v1 import queued'].filter(Boolean).join(', ');
    engine.commitOrQueue(changed, `onboarding: ${what || 'identity'}`);
  }
  const s = newSession();
  cookies.set(COOKIE, s.value, cookieOptions(request, s.maxAge));
  return redirect('/', 303);
};
