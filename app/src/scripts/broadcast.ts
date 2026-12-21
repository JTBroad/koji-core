// Broadcast mode: hide secrets on screen for recordings. Browser only; nothing on disk changes.
// Limits:
// - The web terminal draws on a canvas, so masking can't reach it. Close the terminal while recording.
// - Images and screenshots aren't masked.
// - Patterns miss custom secrets. It's a safety net, not a guarantee.

export const PATTERNS: { re: RegExp; secret: boolean }[] = [
  { re: /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}\b/g, secret: true },                                // OpenAI/Anthropic/Stripe-style keys (sk-ant-…, sk-proj-…)
  { re: /\bxai-[A-Za-z0-9]{20,}\b/g, secret: true },                                         // xAI
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, secret: true },                                   // GitHub tokens
  { re: /\bAKIA[0-9A-Z]{16}\b/g, secret: true },                                             // AWS access key id
  { re: /\bAIza[0-9A-Za-z_-]{30,}\b/g, secret: true },                                       // Google API key
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, secret: true }, // JWTs
  { re: /\btskey-[A-Za-z0-9-]{10,}\b/g, secret: true },                                      // Tailscale auth keys
  { re: /\b[a-f0-9]{40,}\b/gi, secret: false },                                              // long hex secrets (also hides full git hashes)
  { re: /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, secret: false },                  // emails (requires a letter TLD so astro@5.1.0 is untouched)
];

export const mask = (s: string) => PATTERNS.reduce((t, { re }) => t.replace(re, (m) => `••••${m.slice(-4)}`), s);
export const looksSecret = (s: string) => PATTERNS.some(({ re, secret }) => secret && new RegExp(re.source, re.flags.replace('g', '')).test(s));

const STORAGE_KEY = 'koji.broadcast';
const EYE_ICON = '<svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_ICON = '<svg viewBox="0 0 24 24" class="size-4" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.9 4.2A10.7 10.7 0 0 1 12 4c6.5 0 10 8 10 8a17.6 17.6 0 0 1-3.1 4.4"/><path d="M6.6 6.6A17.6 17.6 0 0 0 2 12s3.5 8 10 8a10.7 10.7 0 0 0 5.4-1.4"/><path d="M2 2l20 20"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

const originals = new WeakMap<Text, string>();
const originalTitles = new WeakMap<Element, string>();
const boundFrames = new WeakSet<HTMLIFrameElement>();
let observer: MutationObserver | null = null;
let writing = false;
let active = false;

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT']);

function bindFrame(frame: HTMLIFrameElement) {
  if (boundFrames.has(frame)) return;
  boundFrames.add(frame);
  frame.addEventListener('load', () => {
    if (!active) return;
    try { if (frame.contentDocument?.body) applySafe(frame.contentDocument.body); } catch { /* cross-origin frame */ }
  });
}

/** Return text under `node`, restoring any values broadcast mode masked. */
export function originalText(node: Node | null | undefined): string {
  if (!node || typeof document === 'undefined') return '';
  if (node.nodeType === Node.TEXT_NODE) {
    const t = node as Text;
    return originals.get(t) ?? t.data;
  }
  const doc = node.ownerDocument ?? document;
  const walker = doc.createTreeWalker(node, NodeFilter.SHOW_TEXT);
  let out = '', cur: Node | null;
  while ((cur = walker.nextNode())) {
    const t = cur as Text;
    out += originals.get(t) ?? t.data;
  }
  return out;
}

function applyToRoot(root: ParentNode | null | undefined) {
  if (!root || typeof document === 'undefined') return;
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = node.parentElement;
    if (parent && SKIP_TAGS.has(parent.tagName)) continue;
    const t = node as Text;
    const cur = t.data;
    const m = mask(cur);
    if (m !== cur) {
      if (!originals.has(t)) originals.set(t, cur);
      t.data = m;
    }
  }
  if ('querySelectorAll' in root) {
    for (const el of root.querySelectorAll('[title]')) {
      const title = el.getAttribute('title');
      if (!title) continue;
      const m = mask(title);
      if (m !== title) {
        if (!originalTitles.has(el)) originalTitles.set(el, title);
        el.setAttribute('title', m);
      }
    }
    for (const frame of root.querySelectorAll('iframe')) {
      bindFrame(frame);
      try {
        if (frame.contentDocument?.body) applyToRoot(frame.contentDocument.body);
      } catch { /* cross-origin frame */ }
    }
  }
}

function restoreRoot(root: ParentNode | null | undefined) {
  if (!root || typeof document === 'undefined') return;
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const t = node as Text;
    const orig = originals.get(t);
    if (orig !== undefined) {
      t.data = orig;
      originals.delete(t);
    }
  }
  if ('querySelectorAll' in root) {
    for (const el of root.querySelectorAll('[title]')) {
      const orig = originalTitles.get(el);
      if (orig !== undefined) {
        el.setAttribute('title', orig);
        originalTitles.delete(el);
      }
    }
    for (const frame of root.querySelectorAll('iframe')) {
      try {
        if (frame.contentDocument?.body) restoreRoot(frame.contentDocument.body);
      } catch { /* cross-origin frame */ }
    }
  }
}

function applySafe(root: ParentNode | null | undefined) {
  if (writing) return;
  writing = true;
  try { applyToRoot(root); } finally { writing = false; }
}

function syncButton() {
  const btn = document.getElementById('broadcast-btn');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(active));
  btn.title = active ? 'Broadcast mode is ON (keys and emails hidden). Click to turn off.' : 'Broadcast mode: hide keys and emails on screen';
  btn.innerHTML = `${active ? EYE_OFF_ICON : EYE_ICON}${active ? '<span class="absolute right-1 top-1 size-2 rounded-full bg-red-500" aria-hidden="true"></span>' : ''}`;
}

export function isBroadcast(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(STORAGE_KEY) === '1';
}

export function setBroadcast(on: boolean) {
  active = on;
  try { localStorage.setItem(STORAGE_KEY, on ? '1' : '0'); } catch {}
  document.documentElement.classList.toggle('broadcast', on);
  if (on) {
    applySafe(document.body);
    if (!observer) {
      observer = new MutationObserver((records) => {
        if (writing || !active) return;
        writing = true;
        try {
          for (const rec of records) {
            if (rec.type === 'characterData' && rec.target.nodeType === Node.TEXT_NODE) {
              const t = rec.target as Text;
              const parent = t.parentElement;
              if (!parent || !SKIP_TAGS.has(parent.tagName)) {
                const m = mask(t.data);
                if (m !== t.data) {
                  if (!originals.has(t)) originals.set(t, t.data);
                  t.data = m;
                }
              }
            }
            for (const added of rec.addedNodes) {
              if (added.nodeType === Node.TEXT_NODE) {
                const t = added as Text;
                const parent = t.parentElement;
                if (!parent || !SKIP_TAGS.has(parent.tagName)) {
                  const m = mask(t.data);
                  if (m !== t.data) {
                    if (!originals.has(t)) originals.set(t, t.data);
                    t.data = m;
                  }
                }
              } else if (added.nodeType === Node.ELEMENT_NODE) {
                applyToRoot(added as Element);
              }
            }
          }
        } finally { writing = false; }
      });
    }
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    document.documentElement.classList.add('broadcast-ready');
  } else {
    observer?.disconnect();
    writing = true;
    try { restoreRoot(document.body); } finally { writing = false; }
    document.documentElement.classList.remove('broadcast-ready');
  }
  syncButton();
}

export function initBroadcast() {
  const btn = document.getElementById('broadcast-btn');
  if (btn) btn.addEventListener('click', () => setBroadcast(!active));
  setBroadcast(isBroadcast());
}
