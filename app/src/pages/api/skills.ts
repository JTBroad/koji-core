import type { APIRoute } from 'astro';
import { listSkills, skillBody } from '../../lib/skills';

// What the composer's "/" menu lists: skills by name with a one-line description. `folder` = the chat's workspace folder.
// With ?body=<name>, returns the skill's instructions (frontmatter removed) for the ":" picker.
export const GET: APIRoute = ({ url }) => {
  const folder = url.searchParams.get('folder') || null;
  const want = url.searchParams.get('body');
  if (want) return new Response(JSON.stringify({ name: want, body: skillBody(want, folder) }), { headers: { 'content-type': 'application/json' } });
  const skills = listSkills(folder).map(({ name, description }) => ({ name, description }));
  return new Response(JSON.stringify({ skills }), { headers: { 'content-type': 'application/json' } });
};
