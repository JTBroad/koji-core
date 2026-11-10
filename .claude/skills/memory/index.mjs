// Koji's meaning-based memory search. The notes stay the source of truth. This file only keeps
// an embedding index next to them in memory/.index.db (gitignored, rebuildable, safe to delete).
// Usage: node .claude/skills/memory/index.mjs build              re-embed notes whose text changed
//        node .claude/skills/memory/index.mjs search "<question>" top 5 notes by meaning (builds first)
//        node .claude/skills/memory/index.mjs status              how many notes are indexed
//        node .claude/skills/memory/index.mjs clear               delete the index
// Search is extra context only: run grep and memory/_index.md first, then add these hits.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const MEMORY = path.join(ROOT, 'memory');
const DB_FILE = path.join(MEMORY, '.index.db');
const MODEL = 'Xenova/all-MiniLM-L6-v2'; // small, runs on CPU, 384 dimensions
const SKIP = new Set(['_index.md', 'daily.md']);
const TOP = 5;

// Top-level notes only. Sections (subfolders of memory/) stay out of the index.
function listNotes() {
  return fs.readdirSync(MEMORY)
    .filter((f) => f.endsWith('.md') && !SKIP.has(f))
    .map((f) => path.join(MEMORY, f));
}

const rel = (file) => path.relative(ROOT, file).split(path.sep).join('/');

function parse(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const body = (m ? raw.slice(m[0].length) : raw).trim();
  const title = m?.[1].match(/^title:\s*"?(.+?)"?\s*$/m)?.[1] ?? path.basename(file, '.md');
  return { title, body, snippet: body.replace(/\s+/g, ' ').slice(0, 200) };
}

// The package is an app dependency, so it lives in app/node_modules. Resolve it from there.
async function loadEmbedder() {
  let entry;
  try {
    entry = createRequire(path.join(ROOT, 'app', 'package.json')).resolve('@huggingface/transformers');
  } catch {
    throw new Error("Embeddings aren't installed yet: cd app && npm i @huggingface/transformers. Grep and _index.md still work.");
  }
  const { pipeline } = await import(pathToFileURL(entry).href);
  const extract = await pipeline('feature-extraction', MODEL);
  return async (text) => Float32Array.from((await extract(text.slice(0, 2000), { pooling: 'mean', normalize: true })).data);
}

let embedderPromise = null;
const embedder = () => (embedderPromise ??= loadEmbedder());

function open() {
  const db = new DatabaseSync(DB_FILE);
  db.exec(`CREATE TABLE IF NOT EXISTS notes (
    path TEXT PRIMARY KEY, hash TEXT NOT NULL, title TEXT NOT NULL, snippet TEXT NOT NULL, vec BLOB NOT NULL)`);
  return db;
}

async function build(db) {
  const files = listNotes();
  const hashes = new Map(db.prepare('SELECT path, hash FROM notes').all().map((r) => [r.path, r.hash]));
  const upsert = db.prepare('INSERT OR REPLACE INTO notes (path, hash, title, snippet, vec) VALUES (?, ?, ?, ?, ?)');
  let added = 0;
  for (const file of files) {
    const { title, body, snippet } = parse(file);
    // The model name is part of the hash, so switching models re-embeds everything.
    const hash = crypto.createHash('sha256').update(`${MODEL}\n${title}\n${body}`).digest('hex');
    if (hashes.get(rel(file)) === hash) continue;
    const embed = await embedder();
    const vec = await embed(`${title}\n${body}`);
    upsert.run(rel(file), hash, title, snippet, Buffer.from(vec.buffer));
    added++;
  }
  // Forget notes that were deleted or renamed.
  const current = new Set(files.map(rel));
  const drop = db.prepare('DELETE FROM notes WHERE path = ?');
  for (const p of hashes.keys()) if (!current.has(p)) drop.run(p);
  return { added, total: files.length };
}

async function search(db, query) {
  const embed = await embedder();
  const q = await embed(query);
  return db.prepare('SELECT path, title, snippet, vec FROM notes').all()
    .map((r) => {
      const v = new Float32Array(r.vec.slice().buffer);
      // Vectors are normalized, so the dot product is the cosine similarity.
      let score = 0;
      for (let i = 0; i < q.length; i++) score += q[i] * v[i];
      return { path: r.path, title: r.title, snippet: r.snippet, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP);
}

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === 'clear') {
    fs.rmSync(DB_FILE, { force: true });
    console.log('Index deleted. Run "build" to make it again.');
  } else if (cmd === 'status') {
    if (!fs.existsSync(DB_FILE)) {
      console.log(`No index yet. ${listNotes().length} notes to index.`);
    } else {
      const db = open();
      console.log(`${db.prepare('SELECT COUNT(*) AS n FROM notes').get().n} notes indexed in memory/.index.db`);
      db.close();
    }
  } else if (cmd === 'build') {
    const db = open();
    const { added, total } = await build(db);
    db.close();
    console.log(`Index: ${total} notes, ${added} re-embedded.`);
  } else if (cmd === 'search' && args.length) {
    const db = open();
    await build(db);
    for (const h of await search(db, args.join(' '))) {
      console.log(`${h.score.toFixed(2)}  ${h.path}  (${h.title})\n      ${h.snippet}`);
    }
    db.close();
  } else {
    console.log('Usage: node .claude/skills/memory/index.mjs build | search "<question>" | status | clear');
    process.exitCode = cmd ? 1 : 0;
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
