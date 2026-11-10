// Free health check for memory/: no model call. Prints one line per problem, or "ok".
// Usage: node .claude/skills/memory/lint.mjs
// Checks: [[links]] that point at no note (section folders like memory/<section>/ count), top-level notes missing
// from _index.md, and notes with no `title:` in the frontmatter. Exit code 1 if anything is found.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MEMORY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'memory');
const SKIP = new Set(['_index.md', 'daily.md']);

const mdIn = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !SKIP.has(f)).map((f) => path.join(dir, f));
const sections = fs.readdirSync(MEMORY, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(MEMORY, d.name));
const top = mdIn(MEMORY);
const files = [...top, ...sections.flatMap(mdIn)];
const slugs = new Set(files.map((f) => path.basename(f, '.md')));
const index = fs.readFileSync(path.join(MEMORY, '_index.md'), 'utf8');
const rel = (f) => path.relative(MEMORY, f).split(path.sep).join('/');

const problems = [];
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  if (!/^---\r?\n[\s\S]*?^title:/m.test(text)) {
    const harness = /^---\r?\n[\s\S]*?^(name|metadata):/m.test(text);
    problems.push(`${rel(f)}: no title in the frontmatter${harness ? ' (harness auto-memory format; Koji notes use title/tags/created/updated)' : ''}`);
  }
  for (const m of text.matchAll(/\[\[([^\]|#]+)/g)) {
    if (!slugs.has(m[1].trim())) problems.push(`${rel(f)}: link [[${m[1].trim()}]] points at no note`);
  }
}
for (const f of top) {
  if (!index.includes(`[[${path.basename(f, '.md')}]]`)) problems.push(`${rel(f)}: not in _index.md`);
}

console.log(problems.length ? problems.join('\n') : 'ok');
process.exit(problems.length ? 1 : 0);
