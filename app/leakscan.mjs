// Small leak scan for a copy's proposals (app/propose.mjs). No denylist needed: path rules, secret patterns, machine paths.
// A copy's owner can add words of their own in state/proposal-denylist.txt (one per line, `re:` for a regex, `#` comments).
// The main repo runs the full library/leakcheck.mjs again on receipt, with the real denylist. This one is the first gate.
import fs from 'node:fs';

const PERSONAL = /^(memory|inbox|work|pages|projects|state|logs|archive|downloads)\/|^(GOALS\.md|brain\/user\.md)$/;
const SECRET_FILE = /(^|\/)\.env($|\.)(?!example$)|\.(pem|key|p12|pfx)$|(^|\/)denylist\.txt$/i;
const SECRETS = [
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/, 'private key block'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/, 'GitHub token'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}|\bsk-[A-Za-z0-9]{32,}/, 'API key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS key id'],
  [/\bBearer [A-Za-z0-9._~+/=-]{30,}/, 'bearer token'],
];
const PLACEHOLDER = /^(<[^>]*>|\$\{?\w+\}?|%\w+%|user|username|you|your-?name|name|me|example|someone|\.\.\.)$/i;
const MACHINE_PATHS = [/\b[A-Za-z]:[\\/]+Users[\\/]+([^\\/\s"'`<>]+)/g, /(?:^|[\s"'`(=:])\/Users\/([^/\s"'`<>]+)\//g, /(?:^|[\s"'`(=:])\/home\/([^/\s"'`<>]+)\//g];
const slashes = (s) => s.replace(/\\\\|\\/g, '/');

/** Denylist entries from text: `[id:] term [quiet]` or `re:<regex>`. Plain terms ignore case and slash style. */
export function parseDenylist(text) {
  const out = [];
  for (let raw of text.split(/\r?\n/)) {
    raw = raw.trim();
    if (!raw || raw.startsWith('#')) continue;
    const quiet = /\squiet$/i.test(raw);
    raw = raw.replace(/\s+quiet$/i, '').replace(/^[a-z][a-z0-9-]*:\s+/i, '');
    const re = raw.startsWith('re:') ? new RegExp(raw.slice(3), 'i') : null;
    const needle = slashes(raw.toLowerCase());
    out.push({ quiet, test: (line) => (re ? re.test(line) : slashes(line.toLowerCase()).includes(needle)) });
  }
  return out;
}

/** The copy's own denylist, plus the copy's folder path (every copy has one). */
export function loadDenylist(file, home) {
  const own = file && fs.existsSync(file) ? parseDenylist(fs.readFileSync(file, 'utf8')) : [];
  const terms = [home].filter((t) => t && t.length > 3);
  return { deny: [...own, ...terms.map((t) => parseDenylist(t)[0])], own: own.length };
}

/** Hits for one file: `{path, line, rule, text}`. `text` is the full file text (an added file, or the patch's `b` side). */
export function scanFile(p, text, deny) {
  const hits = [];
  const hit = (line, rule, quiet = false, t = '') => hits.push({ path: p, line, rule, text: quiet ? '' : t.trim().slice(0, 100) });
  if (PERSONAL.test(p)) hit(0, 'personal-file');
  if (SECRET_FILE.test(p)) hit(0, 'secret-file');
  for (const d of deny) if (d.test(p)) hit(0, 'denylist-name', d.quiet);
  text.split(/\r?\n/).forEach((line, i) => {
    if (!line) return;
    for (const [re, why] of SECRETS) if (re.test(line)) hit(i + 1, `secret: ${why}`);
    const n = slashes(line);
    for (const re of MACHINE_PATHS) for (const m of n.matchAll(re)) if (!PLACEHOLDER.test(m[1] ?? '')) hit(i + 1, 'machine-path', false, m[0]);
    for (const d of deny) if (d.test(line)) hit(i + 1, 'denylist', d.quiet, line);
  });
  return hits;
}
