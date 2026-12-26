import type { APIRoute } from 'astro';
import { getChat, readMessages, deleteChat } from '../../../lib/chats';
import { deleteItem, getItem, isMark } from '../../../lib/inbox';
import { engine } from '../../../lib/engine';
import { renderMarkdown, renderSpoken } from '../../../lib/markdown';

export const GET: APIRoute = ({ params }) => {
  const chat = getChat(String(params.id ?? ''));
  if (!chat) return new Response(JSON.stringify({ error: 'Chat not found.' }), { status: 404 });
  const messages = readMessages(chat.id).map((m) => ({ ...m, html: m.said?.length ? renderSpoken(m.text, m.said) : m.role === 'assistant' || m.reply ? renderMarkdown(m.text) : null }));
  return new Response(JSON.stringify({ chat, messages }), { headers: { 'content-type': 'application/json' } });
};

// Delete a chat with its archived messages and uploads. Not while it is replying.
export const DELETE: APIRoute = ({ params }) => {
  const id = String(params.id ?? '');
  const chat = getChat(id);
  if (!chat) return new Response(JSON.stringify({ error: 'Chat not found.' }), { status: 404 });
  if (engine.chatsReplying.includes(id)) return new Response(JSON.stringify({ error: 'This chat is still replying.' }), { status: 409 });
  // Its return time or Koji's question goes with it: without the chat it says nothing. A real task stays.
  const item = chat.task ? getItem(chat.task) : null;
  const path = item && isMark(item) ? deleteItem(item.slug) : null;
  deleteChat(id);
  if (path) engine.commitOrQueue([path], `inbox: -1 (${item!.slug}), its chat was deleted via app`);
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
};
