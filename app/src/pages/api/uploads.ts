import type { APIRoute } from 'astro';
import fs from 'node:fs';
import path from 'node:path';
import { getChat, UPLOADS_DIR } from '../../lib/chats';
import { KOJI_HOME, ensureDir } from '../../lib/paths';
import { getItem } from '../../lib/inbox';

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_FILES = 10; // per message; the page enforces it, the server caps a chat's folder at 10x that

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });

// Raw-body upload: POST /api/uploads?chat=<id>&name=<file name> saves to archive/uploads/<chat-id>/; ?item=<slug> (an inbox
// item) saves to archive/uploads/inbox-<slug>/, and ?item=new (an item not created yet) to archive/uploads/inbox-new/.
// Returns the repo-relative path.
export const POST: APIRoute = async ({ url, request }) => {
  const chat = url.searchParams.get('chat'), item = url.searchParams.get('item') ?? '';
  if (chat !== null && !getChat(chat)) return json({ error: 'Chat not found.' }, 404);
  if (chat === null && item !== 'new' && !getItem(item)) return json({ error: 'Item not found.' }, 404);
  const id = chat ?? `inbox-${item}`;
  const len = Number(request.headers.get('content-length') ?? 0);
  if (len > MAX_BYTES) return json({ error: 'File is over 20 MB.' }, 413);
  const buf = Buffer.from(await request.arrayBuffer());
  if (!buf.length) return json({ error: 'Empty file.' }, 400);
  if (buf.length > MAX_BYTES) return json({ error: 'File is over 20 MB.' }, 413);
  const dir = path.join(UPLOADS_DIR, id);
  ensureDir(dir);
  if (fs.readdirSync(dir).length >= MAX_FILES * 10) return json({ error: 'Too many uploads in this chat.' }, 429);
  const clean = path.basename(url.searchParams.get('name') ?? 'file').replace(/[^\w.\- ]+/g, '_').replace(/ +/g, '-').slice(-80) || 'file';
  const name = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}-${clean}`;
  fs.writeFileSync(path.join(dir, name), buf);
  return json({ path: path.relative(KOJI_HOME, path.join(dir, name)).split(path.sep).join('/') });
};
