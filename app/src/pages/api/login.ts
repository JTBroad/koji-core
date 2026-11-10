import type { APIRoute } from 'astro';
import { COOKIE, checkPassword, cookieOptions, newSession } from '../../lib/auth';

export const POST: APIRoute = async ({ request, cookies, redirect }) => {
  const form = await request.formData();
  const res = checkPassword(String(form.get('password') ?? ''));
  if (!res.ok) return redirect(res.wait ? `/login?wait=${res.wait}` : '/login?error=1', 303);
  const s = newSession();
  cookies.set(COOKIE, s.value, cookieOptions(request, s.maxAge));
  const next = String(form.get('next') ?? '');
  return redirect(/^\/(?![/\\])/.test(next) ? next : '/', 303);
};
