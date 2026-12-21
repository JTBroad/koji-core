// "Copy prompt for your agent": an error you can see in the app becomes a ready-to-paste fix-it prompt, for this
// app's chat or any harness in a terminal. Borrowed from Kody (docs/principles/error-prompt-for-agents.md).
// Secrets are masked before anything reaches the clipboard (the same patterns as broadcast mode).
import { PATTERNS } from './broadcast';
import { toast, AGENT } from './ui';

export type Failure = {
  what: string; // one line: what failed ("Heartbeat failed", "The last app rebuild failed")
  error?: string; // the error text as shown
  when?: string; // ISO time
  look?: string[]; // files worth reading first (repo-relative)
  context?: string[]; // extra facts: "Chat: <title> (<id>)", "Harness: claude · opus"
};

const hideSecrets = (s: string) => PATTERNS.filter((p) => p.secret).reduce((t, { re }) => t.replace(re, '[secret removed]'), s);

export function agentPrompt(f: Failure): string {
  const lines = [
    'Something failed in my Koji app. Find the cause. If the fix is small and `git revert` can undo it, make it, test it, and commit it; otherwise tell me what you found and what you suggest.',
    '',
    `What failed: ${f.what}`,
    ...(f.when ? [`When: ${new Date(f.when).toString()}`] : []),
    ...(f.context ?? []),
    ...(f.error ? ['', 'Error, as shown in the app:', '```', f.error.trim().slice(0, 4000), '```'] : []),
    '',
    'Where to look:',
    ...(f.look ?? []).map((p) => `- ${p}`),
    '- state/runs.jsonl (one line per finished run; `logFile` points at its log)',
    '- logs/app.log (the app server)',
    '',
    'Koji home: the folder with AGENTS.md. After changing anything in app/, run `node app/up.mjs "<why>"`.',
  ];
  return hideSecrets(lines.join('\n'));
}

export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); }
  catch { // no clipboard API over plain http (e.g. a phone on Tailscale)
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
}

export async function copyAgentPrompt(f: Failure) {
  await copyText(agentPrompt(f));
  toast('Prompt copied. Paste it into a chat or your agent');
}

// The button, so every surface looks the same. `attrs` carries the data-* that says which failure it is.
export const promptButton = (attrs: string, cls = 'quiet-btn') =>
  `<button type="button" ${attrs} class="${cls}" title="Copy a fix-it prompt for ${AGENT} or any agent">Copy prompt</button>`;
