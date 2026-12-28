import { Marked } from 'marked';
import { detailsOf, sentences, type Line } from './say';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

// Agents write this text after reading the web, so links can't run script (javascript:, data:) and
// images can't load from other sites (an image URL can carry data out without a click).
const scheme = (href: string) => /^([a-z][a-z0-9+.-]*):/i.exec(href.replace(/[\x00-\x20]/g, ''))?.[1].toLowerCase();
const safeLink = (href: string) => { const s = scheme(href); return !s || s === 'http' || s === 'https' || s === 'mailto'; };
const localImage = (href: string) => !scheme(href) && !/^[\s/\\]{2}/.test(href);

// Markdown to HTML for Koji's files. Raw HTML in the source is shown as text, not executed.
const md = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html({ text }) {
      return esc(text);
    },
    // Returning false falls back to marked's own renderer.
    link({ href, tokens }) {
      // [Report](/pages/x.html): the same link linkifyPages makes, so chat shows its page card and it opens in a new tab.
      const page = /^\/?pages\/([a-z0-9-]+)(?:\.html)?(#[\w-]+)?$/.exec(href);
      if (page) return `<a class="wikilink" href="/pages/${page[1]}${page[2] ?? ''}" target="_blank" rel="noopener">${this.parser.parseInline(tokens)}</a>`;
      return safeLink(href) ? false : this.parser.parseInline(tokens);
    },
    image({ href, text }) {
      if (localImage(href)) return false;
      return safeLink(href) ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text || href)}</a>` : esc(text);
    },
  },
  // [[note-slug]] links open the note in the memory viewer. Inside code they stay literal.
  extensions: [
    {
      name: 'wikilink',
      level: 'inline',
      start: (src) => src.indexOf('[['),
      tokenizer(src) {
        const m = /^\[\[([a-z0-9-]+)\]\]/.exec(src);
        if (m) return { type: 'wikilink', raw: m[0], slug: m[1] };
      },
      renderer: (t) => `<a class="wikilink" href="/memory/${t.slug}">${t.slug}</a>`,
    },
  ],
});

// pages/<slug>.html (plain or in backticks) becomes a link to the page, opening in a new tab.
const PAGE_PATH = /(<code>)?(?<![\w/.-])pages\/([a-z0-9-]+)\.html(<\/code>)?/g;

export function linkifyPages(html: string): string {
  return html.replace(PAGE_PATH, (_m, open, slug, close) =>
    `<a class="wikilink" href="/pages/${slug}" target="_blank" rel="noopener">${open ?? ''}pages/${slug}.html${close ?? ''}</a>`);
}

/** A voice mode reply: the spoken part on top (one <span data-line> a sentence, lit while it's said), the details under it. */
export function renderSpoken(text: string, said: Line[]): string {
  const top = said.map((l) => `<div class="said${l.voice ? ' said-helper' : ''}">${l.voice ? `<b>${esc(l.voice)}</b>` : ''}<p>${sentences(l.text).map((s) => `<span data-line>${esc(s)}</span>`).join(' ')}</p></div>`).join('');
  return top + renderMarkdown(detailsOf(text, said));
}

export function renderMarkdown(src: string): string {
  return linkifyPages(md.parse(src, { async: false }) as string);
}
