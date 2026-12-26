// What's typed but not sent stays with the thread it was typed in: each chat, each task without a chat yet, and the new chat screen
// ("new") has its own draft. Kept in this browser (localStorage), so a reload or app restart doesn't lose it.
const KEY = 'koji.draft.';
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** `now`: the open thread. `fit`: resize the box and redraw the send button after its text changed here. */
export function mountDrafts(o: { box: () => { value: string }; now: () => string; fit: () => void; store?: Store }) {
  const spare = new Map<string, string>(); // storage full or blocked: this visit only
  const store = () => o.store ?? localStorage;
  const get = (at: string): string => { try { return spare.get(at) ?? store().getItem(KEY + at) ?? ''; } catch { return spare.get(at) ?? ''; } };
  function set(at: string, text: string) {
    spare.delete(at);
    try { if (text.trim()) store().setItem(KEY + at, text); else store().removeItem(KEY + at); } catch { if (text.trim()) spare.set(at, text); }
  }
  const keys = () => { try { return Array.from({ length: store().length }, (_, i) => store().key(i) ?? '').filter((k) => k.startsWith(KEY)).map((k) => k.slice(KEY.length)); } catch { return []; } };
  const moved = new Map<string, string>(); // a task that got its chat: old place → new place
  const home = (at: string) => moved.get(at) ?? at;
  const here = (at: string) => home(at) === home(o.now());
  const join = (a: string, b: string) => (a.trim() ? `${a.trimEnd()}\n\n${b}` : b);
  let put = ''; // the last text a button placed in the box: pressing another one replaces it
  function write(text: string) { o.box().value = text; set(home(o.now()), text); o.fit(); }

  return {
    get, set, here,
    /** The box changed: keep it. */
    save: () => set(home(o.now()), o.box().value),
    /** A thread opened: show its own draft, or an empty box. Same text: hands off, so the cursor stays. */
    show: () => { const t = get(home(o.now())); if (o.box().value !== t) o.box().value = t; o.fit(); },
    /** Add text to a thread's draft, also when you've moved on. True: it's the open one. */
    add: (at: string, text: string) => { if (here(at)) { write(join(o.box().value, text)); return true; } set(home(at), join(get(home(at)), text)); return false; },
    /** A button's text (a page's answer, a starter): replaces the last one, but never what you typed. */
    place: (text: string) => { const v = o.box().value; write(v === put ? text : join(v, text)); put = o.box().value === text ? text : ''; },
    /** `text` was sent from `at`: take it out of that thread's draft and leave what was typed since. */
    sent: (at: string, text: string) => {
      const v = here(at) ? o.box().value : get(home(at)), rest = text && v.startsWith(text) ? v.slice(text.length).trimStart() : v;
      if (rest === v) return;
      if (here(at)) write(rest); else set(home(at), rest);
    },
    /** A task got its chat: its draft goes there. */
    settle: (chatOf: (slug: string) => string | undefined, open: string | null) => {
      for (const at of new Set([...keys(), ...spare.keys(), ...(open ? [`task:${open}`] : [])])) {
        const to = at.startsWith('task:') ? chatOf(at.slice(5)) : undefined;
        if (!to || moved.get(at) === to && !get(at)) continue;
        const text = get(at);
        moved.set(at, to);
        if (text) { set(to, join(get(to), text)); set(at, ''); }
      }
    },
    /** Forget drafts of chats that are gone. */
    prune: (ids: string[]) => {
      if (!ids.length) return; // an empty list is more likely a hiccup than every chat deleted
      const have = new Set(ids);
      for (const at of keys()) if (at !== 'new' && !at.startsWith('task:') && !have.has(at.replace(/^side:/, ''))) set(at, '');
    },
  };
}
