#!/usr/bin/env node
// PR guide helper. Plain Node + `gh`, no model call.
//   node guide.mjs gather <pr-number|url> [-R owner/repo]   -> work/pr-guide/<slug>/{meta.json,diff.patch,changed.json}
//        GitHub uses `gh`. Azure DevOps (a dev.azure.com or *.visualstudio.com pullrequest URL) uses `az repos`
//        plus a blob-less bare clone under work/pr-guide/_git/ (the repo under review is never checked out).
//   node guide.mjs show   <dir> <path>                      -> print a file at the PR head commit
//   node guide.mjs check  <dir>                             -> validate <dir>/guide.json against the diff
//   node guide.mjs render <dir> [--out path.html]           -> check, then write the HTML tour (default pages/pr-guide-<slug>.html)
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const IS_WIN = process.platform === 'win32'
// az ships as az.cmd on Windows, which execFile can't run without a shell; quote args by hand there.
const az = (args) => IS_WIN
  ? execFileSync(['az', ...args.map((a) => '"' + String(a).replace(/"/g, '') + '"')].join(' '), { shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  : execFileSync('az', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const gh = (args) => execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
const die = (msg) => { console.error(msg); process.exit(1) }
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])

// ---------- diff parsing ----------
// Returns { path: { status, rows: [{t:'+'|'-'|' '|'@', o, n, text}] } }. Rows carry old/new line numbers.
export function parseDiff(patch) {
  const files = {}
  let cur = null, o = 0, n = 0
  for (const line of patch.split('\n')) {
    let m
    if ((m = line.match(/^diff --git a\/(.+?) b\/(.+)$/))) {
      cur = files[m[2]] = { status: 'modified', rows: [], binary: false }
      continue
    }
    if (!cur) continue
    if (line.startsWith('new file mode')) cur.status = 'added'
    else if (line.startsWith('deleted file mode')) cur.status = 'deleted'
    else if (line.startsWith('rename from')) cur.status = 'renamed'
    else if (line.startsWith('Binary files') || line.startsWith('GIT binary patch')) cur.binary = true
    else if ((m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/))) {
      o = +m[1]; n = +m[2]
      cur.rows.push({ t: '@', text: `@@ ${m[3].trim()}`.trim() })
    } else if (cur.rows.length || /^[+\- ]/.test(line)) {
      if (line.startsWith('+++') || line.startsWith('---')) { if (!cur.rows.length) continue }
      if (line.startsWith('+')) cur.rows.push({ t: '+', n: n++, text: line.slice(1) })
      else if (line.startsWith('-')) cur.rows.push({ t: '-', o: o++, text: line.slice(1) })
      else if (line.startsWith(' ')) cur.rows.push({ t: ' ', o: o++, n: n++, text: line.slice(1) })
    }
  }
  return files
}

const changedSummary = (files) =>
  Object.fromEntries(Object.entries(files).map(([p, f]) => [p, {
    status: f.status,
    binary: f.binary,
    // new-side lines that exist in the diff (added or context); notes must sit on these
    lines: f.rows.filter((r) => r.n != null).map((r) => r.n),
    added: f.rows.filter((r) => r.t === '+').length,
    removed: f.rows.filter((r) => r.t === '-').length,
  }]))

// ---------- gather ----------
// Azure DevOps: https://dev.azure.com/<org>/<project>/_git/<repo>/pullrequest/<id>
//               https://<org>.visualstudio.com/[DefaultCollection/]<project>/_git/<repo>/pullrequest/<id>
export function parseAdoUrl(arg) {
  let m = arg.match(/^https?:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)/)
  if (m) return { orgUrl: `https://dev.azure.com/${m[1]}`, project: decodeURIComponent(m[2]), repo: decodeURIComponent(m[3]), number: m[4] }
  m = arg.match(/^https?:\/\/([^./]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)/)
  if (m) return { orgUrl: `https://${m[1]}.visualstudio.com`, project: decodeURIComponent(m[2]), repo: decodeURIComponent(m[3]), number: m[4] }
  return null
}

function parseTarget(arg, repoFlag) {
  const u = arg.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/)
  if (u) return { repo: u[1], number: u[2] }
  if (!/^\d+$/.test(arg)) die('Give a PR number, a github.com pull request URL, or an Azure DevOps pullrequest URL.')
  return { repo: repoFlag, number: arg }
}

// ---------- Azure DevOps ----------
// `az repos pr` gives metadata but no patch text, so the diff comes from git in a blob-less bare clone kept
// under work/pr-guide/_git/. Auth: an `az` access token for Azure DevOps if logged in, else whatever git has.
const ADO_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798'
const adoToken = () => { try { return az(['account', 'get-access-token', '--resource', ADO_RESOURCE, '--query', 'accessToken', '-o', 'tsv']).trim() } catch { return '' } }
const branchName = (ref) => String(ref).replace(/^refs\/heads\//, '')
const adoClone = (slug) => join(root, 'work', 'pr-guide', '_git', `${slug}.git`)
const adoGit = (cloneDir, args, token) => execFileSync('git',
  [...(token ? ['-c', `http.extraHeader=Authorization: Bearer ${token}`] : []), '-C', cloneDir, ...args],
  { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })

function gatherAdo(t) {
  const O = ['--org', t.orgUrl]
  const pr = JSON.parse(az(['repos', 'pr', 'show', '--id', t.number, ...O, '-o', 'json']))
  const slug = `ado-${t.repo.replace(/[^\w.-]+/g, '_')}-${pr.pullRequestId}`
  const srcSha = pr.lastMergeSourceCommit?.commitId, tgtSha = pr.lastMergeTargetCommit?.commitId
  if (!srcSha || !tgtSha) die(`PR ${t.number} has no merge commits yet (az returned no lastMergeSourceCommit/lastMergeTargetCommit).`)
  const remote = pr.repository?.remoteUrl
  if (!remote) die('az returned no repository.remoteUrl for this PR.')
  const clone = adoClone(slug), token = adoToken()
  mkdirSync(clone, { recursive: true })
  if (!existsSync(join(clone, 'HEAD'))) adoGit(clone, ['init', '--bare', '-q'], '')
  // fetch exact commits (works after the branches are deleted); blobs come lazily on diff
  adoGit(clone, ['fetch', '-q', '--filter=blob:none', '--no-tags', remote, srcSha, tgtSha], token)
  const patch = adoGit(clone, ['diff', '--no-color', '--no-ext-diff', '-M', `${tgtSha}...${srcSha}`], token)
  let additions = 0, deletions = 0, changedFiles = 0
  for (const l of adoGit(clone, ['diff', '--numstat', '-M', `${tgtSha}...${srcSha}`], token).split('\n').filter(Boolean)) {
    const [a, d] = l.split('\t'); additions += +a || 0; deletions += +d || 0; changedFiles++
  }
  // Stack: an active PR whose source branch is our target is the parent; one that targets our source is a child.
  const list = (flag, ref) => { try { return JSON.parse(az(['repos', 'pr', 'list', ...O, '--project', t.project, '--repository', t.repo,
    '--status', 'active', flag, branchName(ref), '-o', 'json'])).map((p) => ({ number: p.pullRequestId, title: p.title,
    url: `${t.orgUrl}/${encodeURIComponent(t.project)}/_git/${encodeURIComponent(t.repo)}/pullrequest/${p.pullRequestId}`,
    headRefName: branchName(p.sourceRefName), baseRefName: branchName(p.targetRefName) })) } catch { return [] } }
  const parents = list('--source-branch', pr.targetRefName)
  const children = list('--target-branch', pr.sourceRefName)
  return {
    meta: {
      number: pr.pullRequestId, title: pr.title, body: pr.description ?? '',
      url: `${t.orgUrl}/${encodeURIComponent(t.project)}/_git/${encodeURIComponent(t.repo)}/pullrequest/${pr.pullRequestId}`,
      author: { login: pr.createdBy?.displayName ?? pr.createdBy?.uniqueName ?? '' },
      baseRefName: branchName(pr.targetRefName), headRefName: branchName(pr.sourceRefName), headRefOid: srcSha, baseRefOid: tgtSha,
      isDraft: !!pr.isDraft, state: pr.status, additions, deletions, changedFiles,
      repo: `${t.project}/${t.repo}`, provider: 'ado', slug, parents, children, cloneDir: clone, orgUrl: t.orgUrl,
    },
    patch,
  }
}

function showFile(dir, path) {
  const meta = JSON.parse(readFileSync(join(resolve(dir), 'meta.json'), 'utf8'))
  if (meta.provider === 'ado') {
    const clone = meta.cloneDir
    process.stdout.write(adoGit(clone, ['show', `${meta.headRefOid}:${path}`], adoToken()))
  } else {
    const out = gh(['api', `repos/${meta.repo}/contents/${path}?ref=${meta.headRefOid}`, '-H', 'Accept: application/vnd.github.raw'])
    process.stdout.write(out)
  }
}

function gather(arg, repoFlag) {
  const ado = parseAdoUrl(arg)
  if (ado) {
    const { meta, patch } = gatherAdo(ado)
    return saveGather(meta, patch)
  }
  const { repo, number } = parseTarget(arg, repoFlag)
  const R = repo ? ['-R', repo] : []
  const meta = JSON.parse(gh(['pr', 'view', number, ...R, '--json',
    'number,title,body,url,author,baseRefName,headRefName,headRefOid,isDraft,additions,deletions,changedFiles,state']))
  const repoName = repo || meta.url.match(/github\.com\/([^/]+\/[^/]+)\/pull/)[1]
  const patch = gh(['pr', 'diff', number, '-R', repoName])
  // Stack: the PR whose head is our base is the parent; PRs whose base is our head are children.
  const list = (flag, branch) => JSON.parse(gh(['pr', 'list', '-R', repoName, flag, branch, '--state', 'open',
    '--json', 'number,title,url,headRefName,baseRefName']))
  const parents = list('--head', meta.baseRefName)
  const children = list('--base', meta.headRefName)
  saveGather({ ...meta, repo: repoName, slug: `${repoName.replace('/', '__')}-${meta.number}`, provider: 'github', parents, children }, patch)
}

function saveGather(meta, patch) {
  const dir = join(root, 'work', 'pr-guide', meta.slug)
  mkdirSync(dir, { recursive: true })
  const files = parseDiff(patch)
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2))
  writeFileSync(join(dir, 'diff.patch'), patch)
  writeFileSync(join(dir, 'changed.json'), JSON.stringify(changedSummary(files), null, 2))
  const names = Object.keys(files)
  console.log(`${meta.repo}#${meta.number} "${meta.title}"  (${names.length} files, +${meta.additions} -${meta.deletions})`)
  if (meta.parents.length) console.log(`stacked on #${meta.parents[0].number}: ${meta.parents[0].title}`)
  if (meta.children.length) console.log(`children: ${meta.children.map((c) => '#' + c.number).join(', ')}`)
  console.log(`dir: ${dir}`)
}

// ---------- check ----------
function loadDir(dir) {
  dir = resolve(dir)
  for (const f of ['meta.json', 'diff.patch']) if (!existsSync(join(dir, f))) die(`${f} missing in ${dir}. Run gather first.`)
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  const files = parseDiff(readFileSync(join(dir, 'diff.patch'), 'utf8'))
  if (!existsSync(join(dir, 'guide.json'))) die(`guide.json missing in ${dir}. Write it first.`)
  let guide
  try { guide = JSON.parse(readFileSync(join(dir, 'guide.json'), 'utf8')) } catch (e) { die(`guide.json is not valid JSON: ${e.message}`) }
  return { dir, meta, files, guide }
}

// Rules: every changed file lands in some stop; excerpt ranges and note lines sit on lines the diff shows.
function validate({ files, guide }) {
  const errs = []
  if (!guide.summary) errs.push('guide.summary is missing')
  if (!Array.isArray(guide.stops) || !guide.stops.length) { errs.push('guide.stops is empty'); return errs }
  const onLine = (path, line) => files[path]?.rows.some((r) => r.n === line)
  const covered = new Set()
  guide.stops.forEach((s, i) => {
    const at = `stop ${i + 1} ("${s.title ?? '?'}")`
    if (!s.title || !s.summary) errs.push(`${at}: needs title and summary`)
    for (const x of s.excerpts ?? []) {
      const f = files[x.path]
      if (!f) { errs.push(`${at}: excerpt path ${x.path} is not in the diff`); continue }
      covered.add(x.path)
      const hasNew = f.rows.some((r) => r.n != null)
      if (hasNew && (x.start == null || x.end == null)) errs.push(`${at}: excerpt for ${x.path} needs start and end (new-side lines)`)
      else if (hasNew && !f.rows.some((r) => r.t === '+' && r.n >= x.start && r.n <= x.end) &&
               !f.rows.some((r) => r.t === '-' && r.o != null && rowNear(f, r, x.start, x.end)))
        errs.push(`${at}: excerpt ${x.path}:${x.start}-${x.end} touches no changed line`)
    }
    for (const kind of ['notes', 'lookClosely']) for (const nt of s[kind] ?? []) {
      if (!nt.text) errs.push(`${at}: a ${kind} entry has no text`)
      if (!onLine(nt.path, nt.line)) errs.push(`${at}: ${kind} ${nt.path}:${nt.line} is not a line the diff shows`)
    }
  })
  for (const p of Object.keys(files)) if (!covered.has(p)) errs.push(`file not in any stop: ${p}`)
  return errs
}
// a removed row counts when the nearest new-side line after it falls in the range
function rowNear(f, row, start, end) {
  const i = f.rows.indexOf(row)
  for (let j = i; j < f.rows.length; j++) if (f.rows[j].n != null) return f.rows[j].n >= start && f.rows[j].n <= end
  return false
}

function check(dir) {
  const d = loadDir(dir)
  const errs = validate(d)
  if (errs.length) { console.error(`${errs.length} problem(s):\n- ` + errs.join('\n- ')); process.exit(1) }
  const lc = d.guide.stops.reduce((a, s) => a + (s.lookClosely?.length ?? 0), 0)
  console.log(`ok: ${d.guide.stops.length} stops, ${Object.keys(d.files).length} files covered, ${lc} "look closely" callout(s)`)
  return d
}

// ---------- render ----------
function excerptRows(f, x) {
  if (x.start == null) return f.rows.filter((r) => r.t !== '@')
  const out = []
  let pendingMinus = []
  for (const r of f.rows) {
    if (r.t === '@') continue
    if (r.t === '-') { pendingMinus.push(r); continue }
    if (r.n >= x.start && r.n <= x.end) out.push(...pendingMinus, r)
    pendingMinus = []
  }
  return out
}

function renderHtml({ meta, files, guide }) {
  const noteMap = {}
  guide.stops.forEach((s, i) => {
    for (const kind of ['notes', 'lookClosely']) for (const nt of s[kind] ?? [])
      (noteMap[`${i}|${nt.path}|${nt.line}`] ??= []).push({ kind, text: nt.text })
  })
  const stops = guide.stops.map((s, i) => {
    const ex = (s.excerpts ?? []).map((x) => {
      const f = files[x.path]
      const rows = excerptRows(f, x).map((r) => {
        const notes = r.n != null ? (noteMap[`${i}|${x.path}|${r.n}`] ?? []) : []
        const line = `<div class="row ${r.t === '+' ? 'add' : r.t === '-' ? 'del' : ''}"><span class="no">${r.n ?? r.o ?? ''}</span><span class="tx">${esc(r.t === ' ' ? ' ' : r.t)}${esc(r.text)}</span></div>`
        return line + notes.map((nt) => `<div class="note ${nt.kind === 'lookClosely' ? 'look' : ''}"><b>${nt.kind === 'lookClosely' ? 'Look closely' : 'Note'}</b> ${esc(nt.text)}</div>`).join('')
      }).join('')
      const range = x.start != null ? `:${x.start}-${x.end}` : ` (${f.binary ? 'binary' : f.status})`
      return `<div class="file"><div class="fh">${esc(x.path)}${range}</div>${rows || '<div class="row"><span class="tx dim">(no text lines)</span></div>'}</div>`
    }).join('')
    return `<section id="s${i + 1}"><h2>${i + 1}. ${esc(s.title)}</h2><p class="sum">${esc(s.summary)}</p>${ex}</section>`
  }).join('\n')
  const rail = guide.stops.map((s, i) => `<a href="#s${i + 1}">${i + 1}. ${esc(s.title)}</a>`).join('')
  const stack = [...(meta.parents ?? []).map((p) => `on #${p.number}`), ...(meta.children ?? []).map((c) => `under #${c.number}`)].join(', ')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Guide: ${esc(meta.title)}</title><style>
:root{color-scheme:dark;--bg:#12141a;--fg:#e6e8ee;--dim:#8b92a5;--card:#1a1d26;--line:#2a2f3d;--add:#12301f;--del:#38161b;--acc:#7aa2ff;--warn:#ffb454}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;display:flex}
nav{position:sticky;top:0;align-self:flex-start;width:260px;height:100vh;overflow:auto;padding:16px;border-right:1px solid var(--line);flex:none}
nav a{display:block;color:var(--dim);text-decoration:none;padding:4px 0;font-size:13px}nav a:hover{color:var(--acc)}
main{padding:24px 32px;max-width:980px;min-width:0}h1{font-size:22px;margin:0 0 4px}h2{font-size:17px;margin:32px 0 6px}
.meta{color:var(--dim);font-size:13px}.meta a{color:var(--acc)}.sum{margin:4px 0 12px}
.file{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:10px 0;overflow:auto}
.fh{padding:6px 12px;border-bottom:1px solid var(--line);font:12px ui-monospace,monospace;color:var(--dim)}
.row{display:flex;font:12.5px/1.45 ui-monospace,Consolas,monospace;white-space:pre}.row.add{background:var(--add)}.row.del{background:var(--del)}
.no{width:48px;text-align:right;padding-right:10px;color:var(--dim);flex:none;user-select:none}.dim{color:var(--dim)}
.note{margin:4px 12px 4px 58px;padding:6px 10px;border-left:3px solid var(--acc);background:#1c2233;font-size:13px;white-space:normal}
.note.look{border-color:var(--warn);background:#2a2214}.note.look b{color:var(--warn)}
@media(max-width:800px){body{display:block}nav{position:static;width:auto;height:auto;border:0}main{padding:16px}}
</style></head><body><nav><div class="meta" style="margin-bottom:8px">Stops</div>${rail}</nav><main>
<h1>${esc(meta.title)}</h1>
<div class="meta"><a href="${esc(meta.url)}">${esc(meta.repo)}#${meta.number}</a> · ${esc(meta.author?.login ?? '')} · ${esc(meta.baseRefName)} ← ${esc(meta.headRefName)} · +${meta.additions} −${meta.deletions} in ${meta.changedFiles} files${stack ? ' · stack: ' + esc(stack) : ''} · head ${esc(String(meta.headRefOid).slice(0, 8))}</div>
<p>${esc(guide.summary)}</p>
${stops}
</main></body></html>`
}

function render(dir, out) {
  const d = check(dir)
  const target = out ? resolve(out) : join(root, 'pages', `pr-guide-${d.meta.slug}.html`)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, renderHtml(d))
  console.log(`wrote ${target}`)
}

// ---------- main ----------
const [cmd, arg, ...rest] = process.argv.slice(2)
const flag = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined }
if (cmd === 'gather' && arg) gather(arg, flag('-R'))
else if (cmd === 'check' && arg) check(arg)
else if (cmd === 'render' && arg) render(arg, flag('--out'))
else if (cmd === 'show' && arg && rest[0]) showFile(arg, rest[0])
else die('usage: guide.mjs gather <pr|url> [-R owner/repo] | show <dir> <path> | check <dir> | render <dir> [--out file.html]')
