import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME, STATE_DIR, readJson, writeJson } from './paths';
import { getControl } from './control';
import { ADAPTERS, unusable } from './harnesses';
import { canonicalModel } from './models';
import { named } from './identity';
import { appendMessage, feedThread, setArchived } from './chats';
import { NOTES_FILE, notesBetween, notesText, syncsIn, versionAt } from '../../whats-new.mjs';

// The What's new thread (copies only): after an update, the app posts the notes for it as a message from Koji in one chat, which
// comes back to the top of the list, unread. No model runs until the user asks something there; the notes reach it as chat history.
// Runs at app start, so it's always the new version that posts: an old updater can bring this feature in. What came in is read
// from git ("engine sync" commits), never from something the updater saved. Off switch: Status → Setup → Engine → Tell me what's new.

const FILE = path.join(STATE_DIR, 'whats-new.json');
interface NewsState { on?: boolean; seen?: string; undone?: string } // seen: the last update handled; undone: the last undo told
const load = () => readJson<NewsState>(FILE, {});

export const newsOn = () => load().on !== false;
export const setNewsOn = (on: boolean) => writeJson(FILE, { ...load(), on });

/** Said once at the start of a session in the thread, so "undo this" and "how does that work?" need no searching. */
export const NEWS_NOTE = `[Koji: this is the What's new thread. The app posts here by itself after each engine update. All notes: ${NOTES_FILE}; how things work: APP.md. If the user asks to undo the update, run \`node app/sync-engine.mjs --undo\` and say how it went; if it worked, run \`node app/up.mjs "undo the update"\` as the last step.]`;

function post(text: string) {
  const c = getControl(), hb = c.heartbeat;
  const first = Object.keys(c.harnesses).find((h) => !unusable(h as any, c.harnesses)) as typeof hb.harness | undefined;
  const r = !unusable(hb.harness, c.harnesses) || !first ? hb : { harness: first, model: ADAPTERS[first].models[0], effort: null };
  const chat = feedThread('whats-new', "What's new", { harness: r.harness, model: canonicalModel(r.model), effort: r.effort ?? null });
  appendMessage(chat.id, { time: new Date().toISOString(), role: 'assistant', text: named(text) });
  if (chat.archived) setArchived([chat.id], false);
}

/** Post what the newest update brought, or that it was undone, once each. Returns what it posted, or null. */
export function postWhatsNew(): 'update' | 'undo' | null {
  if (!fs.existsSync(path.join(KOJI_HOME, '.engine-version'))) return null; // the main Koji: nothing comes in here
  const syncs = syncsIn(KOJI_HOME), last = syncs[0], st = load();
  if (!last) return null; // a new copy
  const on = st.on !== false;
  if (last.hash === st.seen) {
    if (!last.undone || st.undone === last.hash) return null;
    if (on) {
      const was = versionAt(KOJI_HOME, last.hash) ?? 'The last update', back = versionAt(KOJI_HOME, `${last.hash}^`);
      post(`**${was} is undone.**${back ? ` You're back on ${back}.` : ''} It stays away until a newer version comes out.\n\nWant it back sooner? Status → Setup → Engine → **Apply update**.`);
    }
    writeJson(FILE, { ...st, undone: last.hash });
    return on ? 'undo' : null;
  }
  // Several can have come in since the last start. A first run only tells about the newest.
  const at = syncs.findIndex((s) => s.hash === st.seen);
  const fresh = syncs.slice(0, at < 0 ? 1 : at).filter((s) => !s.undone);
  let posted = false;
  if (on && fresh.length) {
    let md = '';
    try { md = fs.readFileSync(path.join(KOJI_HOME, NOTES_FILE), 'utf8'); } catch { /* none shipped */ }
    const from = versionAt(KOJI_HOME, `${fresh.at(-1)!.hash}^`), to = versionAt(KOJI_HOME, fresh[0].hash);
    const notes = notesBetween(md, from, to);
    if (notes.length) {
      post(`**Updated to ${to}**${from ? ` from ${from}` : ''}\n\n${notesText(notes)}\n\nAsk me about any of it right here. To go back, say "undo this update".`);
      posted = true;
    }
  }
  writeJson(FILE, { ...st, seen: last.hash, ...(last.undone ? { undone: last.hash } : {}) }); // after the post: a crash repeats it rather than loses it
  return posted ? 'update' : null;
}
