import type { APIRoute } from 'astro';
import { listSkills } from '../../lib/skills';

// What the composer's "/" menu lists: skills by name with a one-line description. `folder` = the chat's workspace folder.
export const GET: APIRoute = ({ url }) => {
  const skills = listSkills(url.searchParams.get('folder') || null).map(({ name, description }) => ({ name, description }));
  return new Response(JSON.stringify({ skills }), { headers: { 'content-type': 'application/json' } });
};
