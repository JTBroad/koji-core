import type { APIRoute } from 'astro';
import { getChat, readMessages, deleteChat } from '../../../lib/chats';
import { engine } from '../../../lib/engine';
import { renderMarkdown } from '../../../lib/markdown';

export const GET: APIRoute = ({ params }) => {
  const chat = getChat(String(params.id ?? ''));
  if (!chat) return new Response(JSON.stringify({ error: 'Chat not found.' }), { status: 404 });
  const messages = readMessages(chat.id).map((m) => ({ ...m, html: m.role === 'assistant' ? renderMarkdown(m.text) : null }));
  return new Response(JSON.stringify({ chat, messages }), { headers: { 'content-type': 'application/json' } });
};

// Delete a chat with its archived messages and uploads. Not while it is replying.
export const DELETE: APIRoute = ({ params }) => {
  const id = String(params.id ?? '');
  if (!getChat(id)) return new Response(JSON.stringify({ error: 'Chat not found.' }), { status: 404 });
  if (engine.chatsReplying.includes(id)) return new Response(JSON.stringify({ error: 'This chat is still replying.' }), { status: 409 });
  deleteChat(id);
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
};
