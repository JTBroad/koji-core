// The stack's Undo (projects/koji-app/plans/10-one-list.md, step 4): an answer waits on the page for a few seconds before it is
// sent, so taking it back costs nothing and starts no run. It must never get lost or arrive twice:
// - it goes out at once when the page is hidden or closed, or when the next answer comes;
// - a copy sits in the browser until the server has it, and the next visit sends one that never arrived;
// - every send carries an id, and the server ignores an id it has already handled (api/inbox.ts).
// No page code in here, so app/stack-test.mjs can run it.
import { bucketOf, type TaskRow } from './one-list';

export const HOLD_MS = 6000;
/** After this long past its time, a copy nobody confirmed belongs to a page that is gone. */
const GRACE_MS = 10_000;
/** Waits between tries when the app can't be reached. */
const RETRY_MS = [1500, 4000];

export interface Held {
  id: string; slug: string; title: string;
  body: Record<string, unknown>; // the POST to /api/inbox
  as: Partial<TaskRow>; // how its row looks meanwhile
  at: string; // the task file's time when it was answered: a newer one means something got there
  by: number; // when it goes out
}

interface Port {
  /** null = the server has it. offline = it may not have arrived, so try again. */
  send: (body: Record<string, unknown>) => Promise<null | 'offline' | { error: string }>;
  store: { put: (h: Held) => void; drop: (id: string) => void; all: () => Held[] };
  /** The rows look different now. */
  changed: () => void;
  settled: (h: Held, error: string | null) => void;
}

export function holder(p: Port, retry = RETRY_MS) {
  const out = new Map<string, Held>(); // by task: waiting or on its way
  const landed = new Map<string, { as: Partial<TaskRow>; n: number }>(); // arrived, but the rows on the page may be from before that
  let count = 0;
  let waiting: Held | null = null, timer: ReturnType<typeof setTimeout> | undefined;

  async function deliver(h: Held) {
    let r = await p.send(h.body);
    for (const ms of retry) {
      if (r !== 'offline') break;
      await new Promise((ok) => setTimeout(ok, ms));
      r = await p.send(h.body);
    }
    out.delete(h.slug); p.store.drop(h.id);
    if (r === null) landed.set(h.slug, { as: h.as, n: ++count });
    p.settled(h, r === null ? null : r === 'offline' ? 'Could not reach the app' : r.error);
  }
  /** Send what waits now. With a slug: only if it's that task's. */
  function sendNow(slug?: string) {
    if (!waiting || (slug && waiting.slug !== slug)) return;
    const h = waiting;
    waiting = null; clearTimeout(timer);
    void deliver(h);
  }
  return {
    sendNow,
    /** One waits at a time, the one the Undo button is for. The one before it goes out. */
    hold(h: Held) {
      sendNow();
      waiting = h; out.set(h.slug, h); landed.delete(h.slug); p.store.put(h);
      timer = setTimeout(() => sendNow(), HOLD_MS);
      p.changed();
    },
    /** False: too late, it's on its way. */
    undo(id: string): boolean {
      if (waiting?.id !== id) return false;
      clearTimeout(timer);
      out.delete(waiting.slug); p.store.drop(id); waiting = null;
      p.changed();
      return true;
    },
    /** How many have arrived. Take it before asking for rows, and hand it to `over` with them. */
    arrived: () => count,
    /** The rows as they will be once everything held has arrived. `asked`: `arrived()` from before these rows were asked for,
     *  so an answer that landed since then stays on top and its question doesn't come back for a moment. */
    over(rows: TaskRow[], asked = 0): TaskRow[] {
      for (const [slug, l] of landed) if (l.n <= asked) landed.delete(slug);
      return rows.map((t) => { const as = out.get(t.slug)?.as ?? landed.get(t.slug)?.as; return as ? { ...t, ...as } : t; });
    },
    /** Copies left by a page that closed. Sends the ones that never arrived. `rows` must be fresh. Returns what it sent, and when to look again (0 = no need). */
    leftovers(rows: TaskRow[], now: number): { sent: Held[]; again: number } {
      const sent: Held[] = [];
      let again = 0;
      for (const h of p.store.all()) {
        if (out.has(h.slug)) continue;
        const from = h.by + GRACE_MS;
        if (now < from) { again = Math.min(again || Infinity, from - now); continue; } // another tab may still be holding it
        const t = rows.find((x) => x.slug === h.slug);
        if (!t || t.at !== h.at || bucketOf(t, now) !== 'needs') { p.store.drop(h.id); continue; }
        out.set(h.slug, h); sent.push(h);
        void deliver(h);
      }
      return { sent, again };
    },
  };
}
