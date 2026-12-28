// Checks links to Koji's pages: every way an agent writes one must become /pages/<slug>, which the app serves and chat previews.
// Run: node app/page-link-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'page-link-test-')), out = path.join(dir, 'bundle.mjs');
process.env.KOJI_HOME = dir;
fs.mkdirSync(path.join(dir, 'pages'));
fs.writeFileSync(path.join(dir, 'pages', 'my-report.html'), '<!doctype html><title>Hi</title>');
await build({ stdin: { contents: "export { renderMarkdown } from './src/lib/markdown'; export { GET } from './src/pages/pages/[slug]';", resolveDir: here, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
const { renderMarkdown, GET } = await import(pathToFileURL(out).href);

for (const src of ['[Report](/pages/my-report.html)', '**[Report](/pages/my-report.html)**', '[Report](/pages/my-report)', '[Report](pages/my-report.html)', 'pages/my-report.html', '`pages/my-report.html`'])
  assert.ok(renderMarkdown(src).includes('href="/pages/my-report"'), `${src} -> ${renderMarkdown(src)}`);
assert.ok(renderMarkdown('[Report](/pages/my-report.html#pick)').includes('href="/pages/my-report#pick"'), 'keeps the anchor');
assert.ok(renderMarkdown('[Docs](https://example.com/pages/a.html)').includes('href="https://example.com/pages/a.html"'), 'other sites stay as written');

const status = async (slug) => (await GET({ params: { slug } })).status;
assert.deepEqual([await status('my-report'), await status('my-report.html'), await status('nope.html'), await status('../auth')], [200, 200, 404, 404]);
fs.rmSync(dir, { recursive: true, force: true });
console.log('ok: page links');
