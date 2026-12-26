import { listInbox, type InboxItem } from './inbox';
import { needsYou } from './task-rows';
import { queuedTasks } from './task-threads';
import { lastUserActivity } from './activity';
import { changedSince } from './git';

// "Since you were away": a few lines built from git and the inbox, no model call, nothing stored.
// Ranked by what needs the user, not by recency: (1) questions waiting on them, (2) finished items,
// (3) memory changes. Quiet means no receipt at all.

export interface ReceiptItem {
  rank: 1 | 2 | 3;
  text: string;
  link?: string; // app path, e.g. /chat?task=slug
}

export interface Receipt {
  since: string; // ISO time of the user's last activity
  headline: string; // reads like a subject, e.g. "2 things done, 1 needs your answer"
  items: ReceiptItem[]; // at most 3
  more: number; // items beyond those 3, so the headline count and the list agree
}

const MAX_ITEMS = 3;
const MEMORY_SKIP = /(^|\/)(_index|daily)\.md$/; // bookkeeping, not "what moved"

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const slugOf = (f: string) => f.replace(/^inbox\//, '').replace(/\.md$/, '');

/** First repo path (pages/, memory/, projects/, app/) mentioned in an item's last update, if any. */
function artifactPath(i: InboxItem): string | null {
  const last = i.updates[i.updates.length - 1] ?? '';
  return last.match(/\b(?:pages|memory|projects|app)\/[\w./-]+\w/)?.[0] ?? null;
}

export function buildReceipt(): Receipt | null {
  const since = lastUserActivity();
  if (!since) return null;
  const all = listInbox();
  const touched = changedSince(new Date(since), ['inbox', 'memory']);

  const waiting = needsYou(new Set(), queuedTasks());
  const doneSlugs = new Set(touched.filter((f) => f.startsWith('inbox/')).map(slugOf));
  const done = all.filter((i) => i.status === 'done' && doneSlugs.has(i.slug));
  const memory = touched.filter((f) => f.startsWith('memory/') && f.endsWith('.md') && !MEMORY_SKIP.test(f));

  const items: ReceiptItem[] = [
    ...waiting.map((i): ReceiptItem => ({ rank: 1, text: `Waiting on you: ${i.title}`, link: `/chat?task=${i.slug}` })),
    ...done.map((i): ReceiptItem => {
      const art = artifactPath(i);
      return { rank: 2, text: `Done: ${i.title}${art ? ` (${art})` : ''}`, link: `/chat?task=${i.slug}` };
    }),
    ...(memory.length ? [{ rank: 3, text: `Memory: ${plural(memory.length, 'note')} changed`, link: '/memory' } as ReceiptItem] : []),
  ];
  if (!items.length) return null;

  const parts = [
    done.length ? `${plural(done.length, 'thing')} done` : '',
    waiting.length ? `${waiting.length} ${waiting.length === 1 ? 'needs' : 'need'} your answer` : '',
    !done.length && !waiting.length && memory.length ? `${plural(memory.length, 'note')} changed` : '',
  ].filter(Boolean);
  return { since: new Date(since).toISOString(), headline: parts.join(', '), items: items.slice(0, MAX_ITEMS), more: Math.max(0, items.length - MAX_ITEMS) };
}
