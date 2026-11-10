import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME } from './paths';
import { frontmatter } from './frontmatter';

// memory/*.md (plus each section folder, memory/<section>/*.md) and pages/*.html. Read-only: Koji edits memory, the user reads it.
// Always read fresh from disk; memory is small (a few dozen notes).

export const MEMORY_DIR = path.join(KOJI_HOME, 'memory');
export const PAGES_DIR = path.join(KOJI_HOME, 'pages');

export interface Note {
  slug: string;
  path: string; // repo-relative, e.g. "memory/<section>/some-note.md"
  section: string; // '' for top-level notes; a section is any subfolder of memory/

  title: string;
  tags: string[];
  updated: string;
  body: string; // markdown without frontmatter
}

export interface Page {
  slug: string;
  path: string;
  title: string;
  updated: string; // file date, YYYY-MM-DD (pages have no frontmatter)
  text: string; // visible text, for search
}

const SLUG = /^[a-z0-9-]+$/;

function readNote(dir: string, file: string, section: string): Note {
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  const { fm, body } = frontmatter(text);
  const slug = file.replace(/\.md$/, '');
  return {
    slug,
    path: `memory/${section ? `${section}/` : ''}${file}`,
    section,
    title: fm.title?.replace(/^["']|["']$/g, '') || body.match(/^#\s+(.+)$/m)?.[1] || slug,
    tags: (fm.tags ?? '').replace(/[[\]]/g, '').split(',').map((t) => t.trim()).filter(Boolean),
    updated: fm.updated ?? fm.created ?? '',
    body: body.trim(),
  };
}

function mdFiles(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.md') && SLUG.test(f.replace(/\.md$/, '')));
  } catch {
    return [];
  }
}

/** Subfolders of memory/ are sections: kept out of the main index, each with its own heading in the viewer. */
function sectionNames(): string[] {
  try {
    return fs.readdirSync(MEMORY_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && SLUG.test(d.name))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/** Every note, top-level first, then each section. `_index.md` isn't a note (see readIndex). */
export function listNotes(): Note[] {
  return [
    ...mdFiles(MEMORY_DIR).map((f) => readNote(MEMORY_DIR, f, '')),
    ...sectionNames().flatMap((s) => mdFiles(path.join(MEMORY_DIR, s)).map((f) => readNote(path.join(MEMORY_DIR, s), f, s))),
  ];
}

export function getNote(slug: string, notes = listNotes()): Note | null {
  return SLUG.test(slug) ? (notes.find((n) => n.slug === slug) ?? null) : null;
}

export function readIndex(): string {
  try {
    return fs.readFileSync(path.join(MEMORY_DIR, '_index.md'), 'utf8');
  } catch {
    return '';
  }
}

/** Slugs a markdown text links to with [[slug]]. */
export function linksIn(text: string): Set<string> {
  return new Set([...text.matchAll(/\[\[([a-z0-9-]+)\]\]/g)].map((m) => m[1]));
}

/** Notes that link to `slug`. Backlinks aren't stored in the files; they're computed here. */
export function backlinks(slug: string, notes = listNotes()): Note[] {
  return notes.filter((n) => n.slug !== slug && linksIn(n.body).has(slug));
}

export function listPages(): Page[] {
  let files: string[] = [];
  try {
    files = fs.readdirSync(PAGES_DIR).filter((f) => f.endsWith('.html') && SLUG.test(f.replace(/\.html$/, '')));
  } catch {
    return [];
  }
  return files.map((f) => {
    const file = path.join(PAGES_DIR, f);
    const html = fs.readFileSync(file, 'utf8');
    const slug = f.replace(/\.html$/, '');
    const title = html.match(/<title>([^<]*)<\/title>/i)?.[1].trim() || slug;
    const text = html.replace(/<(head|script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      slug,
      path: `pages/${f}`,
      title,
      updated: fs.statSync(file).mtime.toLocaleDateString('en-CA'),
      text: text.startsWith(title) ? text.slice(title.length).trim() : text, // the page's own h1 usually repeats the title
    };
  });
}

export function readPage(slug: string): string | null {
  if (!SLUG.test(slug)) return null;
  try {
    return fs.readFileSync(path.join(PAGES_DIR, `${slug}.html`), 'utf8');
  } catch {
    return null;
  }
}

export interface Hit {
  kind: 'note' | 'page';
  slug: string;
  title: string;
  path: string;
  section: string;
  updated: string;
  before: string;
  match: string;
  after: string;
}

/** Markdown as plain text for snippets: no **, [[ ]], link targets, heading marks, list dashes or table pipes. */
export function plainMd(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[\[([a-z0-9-]+)\]\]/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|[-*+]|\d+\.|>)\s+/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Plain case-insensitive text search over notes (daily.md too) and pages. Titles that start with it first, then other title hits. */
export function search(q: string): Hit[] {
  const needle = q.trim().toLowerCase();
  if (!needle) return [];
  const docs = [
    ...listNotes().map((n) => ({ kind: 'note' as const, ...n, text: plainMd(n.body) })),
    ...listPages().map((p) => ({ kind: 'page' as const, ...p, section: '', text: p.text.trim() })),
  ];
  const hits: (Hit & { score: number })[] = [];
  for (const d of docs) {
    const t = d.title.toLowerCase();
    const inTitle = t.includes(needle) || d.slug.includes(needle);
    const flat = d.text;
    const at = flat.toLowerCase().indexOf(needle);
    if (!inTitle && at < 0) continue;
    const i = Math.max(at, 0);
    hits.push({
      kind: d.kind,
      slug: d.slug,
      title: d.title,
      path: d.path,
      section: d.section,
      updated: d.updated,
      before: at < 0 ? '' : i > 40 ? '…' + flat.slice(i - 40, i).replace(/^\S*\s/, '') : flat.slice(0, i), // start on a whole word
      match: at < 0 ? '' : flat.slice(i, i + needle.length),
      after: at < 0 ? flat.slice(0, 140) : flat.slice(i + needle.length, i + needle.length + 120),
      score: t.startsWith(needle) || t.split(/\W+/).some((w) => w.startsWith(needle)) ? 0 : inTitle ? 1 : 2,
    });
  }
  return hits.sort((a, b) => a.score - b.score || a.title.localeCompare(b.title)).map(({ score, ...h }) => h);
}

export interface DailyEntry { time: string; md: string }
export interface DailyDay { date: string; head: string; entries: DailyEntry[] } // date '' for a non-date section ("Last dream cycle")

/**
 * memory/daily.md as days, newest first, each day's entries newest first. Reads the shapes Koji writes:
 * `## YYYY-MM-DD[ HH:MM]` headings with bullets (`- HH:MM text`) or a paragraph under them, and dated bullets
 * (`- YYYY-MM-DD[ HH:MM] · text`) under any heading. The preamble (the file's own how-to) is skipped.
 */
export function dailyDays(body: string): DailyDay[] {
  const days = new Map<string, DailyDay>();
  const other: DailyDay[] = [];
  const day = (date: string) => days.get(date) ?? days.set(date, { date, head: date, entries: [] }).get(date)!;
  let cur: DailyDay | null = null, curTime = '', para: string[] = [];
  const flush = () => { if (cur && para.length) cur.entries.push({ time: curTime, md: para.join(' ') }); para = []; };
  for (const l of body.split('\n')) {
    const h = l.match(/^##\s+(.+?)\s*$/);
    if (h) {
      flush();
      const d = h[1].match(/^(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?/);
      curTime = d?.[2] ?? '';
      cur = d ? day(d[1]) : (other.push({ date: '', head: h[1], entries: [] }), other.at(-1)!);
      continue;
    }
    if (!cur || /^#\s/.test(l)) continue;
    const b = l.match(/^\s*[-*]\s+(.*)/);
    if (b) {
      flush();
      const d = b[1].match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?\s*(?:·|-|:)?\s*(.*)/);
      if (d) day(d[1]).entries.push({ time: d[2] ?? '', md: d[3] });
      else {
        const t = b[1].match(/^(\d{1,2}:\d{2})\s*(?:·|-|:)?\s*(.*)/);
        cur.entries.push({ time: t?.[1] ?? curTime, md: t ? t[2] : b[1] });
      }
    } else if (l.trim()) para.push(l.trim());
    else flush();
  }
  flush();
  const byTime = (a: DailyEntry, b: DailyEntry) => (b.time.padStart(5, '0')).localeCompare(a.time.padStart(5, '0'));
  const dated = [...days.values()].filter((d) => d.entries.length).sort((a, b) => b.date.localeCompare(a.date));
  for (const d of dated) d.entries = d.entries.map((e, i) => ({ e, i })).sort((x, y) => byTime(x.e, y.e) || y.i - x.i).map(({ e }) => e);
  return [...dated, ...other.filter((d) => d.entries.length)];
}
