import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME, STATE_DIR } from './paths';

type Root = { dir: string; label: string };
// The folders the Files page can browse. Both are gitignored: big files live here, not in git.
const BUILT_IN: Record<string, Root> = {
  downloads: { dir: path.join(KOJI_HOME, 'downloads'), label: 'Downloads' },
  uploads: { dir: path.join(KOJI_HOME, 'archive', 'uploads'), label: 'Chat uploads' },
};

// Extra folders for this machine only, from state/file-roots.json (gitignored, so paths never reach copies):
//   { "clips": { "dir": "D:/videos/clips", "label": "Video clips" } }
// Read on every call, so adding or removing one needs no rebuild. Delete the entry to hide the folder again.
function extraRoots(): [string, Root][] {
  let extra: Record<string, Root> = {};
  try { extra = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'file-roots.json'), 'utf8')); } catch {}
  return Object.entries(extra)
    .filter(([name, r]) => !BUILT_IN[name] && /^[\w-]+$/.test(name) && typeof r?.dir === 'string' && path.isAbsolute(r.dir))
    .map(([name, r]) => [name, { dir: r.dir, label: typeof r.label === 'string' ? r.label : name }]);
}

export function roots(): Record<string, Root> {
  const out = { ...BUILT_IN };
  for (const [name, r] of extraRoots()) if (fs.existsSync(r.dir)) out[name] = r;
  return out;
}

// Extra folders whose path doesn't exist (e.g. still the other machine's drive after a move). The Files page lists them
// so a wrong path shows up instead of the folder silently vanishing.
export function missingRoots(): Root[] {
  return extraRoots().filter(([, r]) => !fs.existsSync(r.dir)).map(([, r]) => r);
}

export type Kind = 'dir' | 'audio' | 'video' | 'image' | 'pdf' | 'text' | 'other';
export type Entry = { name: string; kind: Kind; size: number; modified: string };

const TYPES: Record<string, [Kind, string]> = {
  mp3: ['audio', 'audio/mpeg'], m4a: ['audio', 'audio/mp4'], aac: ['audio', 'audio/aac'], flac: ['audio', 'audio/flac'],
  ogg: ['audio', 'audio/ogg'], opus: ['audio', 'audio/ogg'], wav: ['audio', 'audio/wav'],
  mp4: ['video', 'video/mp4'], m4v: ['video', 'video/mp4'], webm: ['video', 'video/webm'], mov: ['video', 'video/quicktime'], mkv: ['video', 'video/x-matroska'],
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'], webp: ['image', 'image/webp'],
  pdf: ['pdf', 'application/pdf'],
  txt: ['text', 'text/plain; charset=utf-8'], md: ['text', 'text/plain; charset=utf-8'], log: ['text', 'text/plain; charset=utf-8'], json: ['text', 'text/plain; charset=utf-8'], csv: ['text', 'text/plain; charset=utf-8'],
};

export function typeOf(name: string): [Kind, string] {
  return TYPES[path.extname(name).slice(1).toLowerCase()] ?? ['other', 'application/octet-stream'];
}

// "downloads/music/Artist - Album" -> absolute path, or null if it leaves its root (.., symlinks).
export function resolve(rel: string): string | null {
  const [root, ...rest] = rel.split('/').filter(Boolean);
  const base = roots()[root]?.dir;
  if (!base || rest.some((s) => s === '..' || s === '.')) return null;
  const abs = path.join(base, ...rest);
  try {
    const real = fs.realpathSync(abs);
    const realBase = fs.realpathSync(base);
    return real === realBase || real.startsWith(realBase + path.sep) ? real : null;
  } catch {
    return null;
  }
}

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

// Folders first, then files, in natural order (track 2 before track 10).
export function list(abs: string): Entry[] {
  return fs.readdirSync(abs, { withFileTypes: true })
    .filter((d) => !d.name.startsWith('.') && d.name !== 'desktop.ini' && d.name !== 'Thumbs.db')
    .map((d) => {
      const st = fs.statSync(path.join(abs, d.name));
      return { name: d.name, kind: st.isDirectory() ? 'dir' : typeOf(d.name)[0], size: st.size, modified: st.mtime.toISOString() } as Entry;
    })
    .sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir') || natural(a.name, b.name));
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const size = (n: number) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
const FILE_ICON = '<svg viewBox="0 0 24 24" class="size-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5" /></svg>';
// archive/uploads/<folder>/<name> (plain or in backticks) in rendered markdown. Not inside a link or another path.
const UPLOAD_PATH = /(<code>)?(?<![\w/.="-])archive\/uploads\/([\w-]+)\/([\w.-]+)(<\/code>)?/g;

/** Upload paths in rendered HTML become chat-style file chips (name, type, size), or thumbnails for images. Missing files stay as text. */
export function uploadChips(html: string): string {
  return html.replace(UPLOAD_PATH, (m, _open, folder, name) => {
    const abs = resolve(`uploads/${folder}/${name}`);
    const st = abs ? fs.statSync(abs) : null;
    if (!st?.isFile()) return m;
    const url = `/api/files/uploads/${encodeURIComponent(folder)}/${encodeURIComponent(name)}`;
    const shown = name.replace(/^\d{8}T\d{6}-/, ''); // the upload's time stamp
    const ext = path.extname(name).slice(1).toLowerCase();
    if (typeOf(name)[0] === 'image')
      return `<a href="${url}" target="_blank" rel="noopener" class="file-thumb" title="${esc(shown)}"><img src="${url}" alt="${esc(shown)}" loading="lazy"></a>`;
    return `<a href="${url}" target="_blank" rel="noopener" class="file-chip" title="archive/uploads/${esc(folder)}/${esc(name)}">${FILE_ICON}<span class="min-w-0 truncate">${esc(shown)}</span>`
      + `<span class="shrink-0 uppercase text-stone-500">${esc(ext)}</span><span class="shrink-0 text-stone-500">${size(st.size)}</span></a>`;
  });
}
