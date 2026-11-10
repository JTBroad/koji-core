// What did Koji change on its own? `node app/changes.mjs [--days N] [--limit N] [--prefix p1,p2]`
// Lists Koji's self-commits (default: heartbeat, improve, dream cycle) newest first: hash, time, subject, files,
// and the exact undo line. Read-only: it only runs `git log`. Undo lines are printed, never run.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = path.resolve(process.env.KOJI_HOME ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : def;
};
const days = Number(arg('days', 7));
const limit = Number(arg('limit', 30));
const prefixes = arg('prefix', 'heartbeat,improve,dream cycle').split(',').map((s) => s.trim()).filter(Boolean);

const SEP = '\u001e';
const out = execFileSync(
  'git',
  ['log', `--since=${days}.days`, '--name-only', `--format=${SEP}%h|%cI|%s`],
  { cwd: HOME, encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 },
);

const rows = out.split(SEP).filter(Boolean).map((chunk) => {
  const [head, ...files] = chunk.split(/\r?\n/);
  const [hash, when, ...rest] = head.split('|');
  return { hash, when, subject: rest.join('|'), files: files.filter(Boolean) };
}).filter((r) => prefixes.some((p) => r.subject.startsWith(`${p}:`) || r.subject.startsWith(p)));

const shown = rows.slice(0, limit);
if (!shown.length) {
  console.log(`No self-commits (${prefixes.join(', ')}) in the last ${days} days.`);
  process.exit(0);
}
console.log(`${rows.length} self-commit(s) in the last ${days} days${rows.length > shown.length ? ` (showing ${shown.length})` : ''}:\n`);
for (const r of shown) {
  const shownFiles = r.files.slice(0, 4).join(', ') + (r.files.length > 4 ? `, +${r.files.length - 4} more` : '');
  console.log(`${r.hash}  ${r.when.slice(0, 16).replace('T', ' ')}  ${r.subject}`);
  console.log(`    files: ${shownFiles || '(none)'}`);
  console.log(`    undo:  git revert ${r.hash}`);
}
