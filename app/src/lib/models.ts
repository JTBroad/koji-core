import path from 'node:path';
import { STATE_DIR, readJson, writeJson } from './paths';

// Claude model list that follows Claude Code instead of being edited by hand.
//  - Claude Code runs get the family alias ("fable", "opus", ...), so the CLI picks its own latest version.
//  - Every run's init event says which model that alias became. We keep it in state/models.json (a newer
//    version replaces an older one, never the reverse), and the pickers, effort defaults and the run gate use it.
//  - SEED is only the first guess before any run has reported. Bump it when you like; it never overrides a newer learned one.
// Saved settings that name an older version of a family ("claude-sonnet-5-5") are read as that family's current model.

export const FAMILIES = ['haiku', 'sonnet', 'opus', 'fable'] as const;
export type Family = (typeof FAMILIES)[number];

const SEED: Record<Family, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  opus: 'claude-opus-5-5',
  fable: 'claude-fable-5-2',
};
const FILE = path.join(STATE_DIR, 'models.json');

/** "claude-fable-5-2" → "fable" (null for anything that isn't one of our families). */
export const familyOf = (id: string): Family | null => {
  const f = /^claude-([a-z]+)-\d+-\d+$/.exec(id)?.[1];
  return (FAMILIES as readonly string[]).includes(f ?? '') ? (f as Family) : null;
};

const version = (id: string): [number, number] => {
  const m = /-(\d+)-(\d+)$/.exec(id);
  return m ? [Number(m[1]), Number(m[2])] : [0, 0];
};
const newer = (a: string, b: string) => {
  const [a1, a2] = version(a), [b1, b2] = version(b);
  return a1 > b1 || (a1 === b1 && a2 > b2);
};

let cache: { at: number; value: Record<Family, string> } | null = null;

/** The current model ID for each family: the newer of the seed and what Claude Code last reported. */
export function currentModels(): Record<Family, string> {
  if (cache && Date.now() - cache.at < 5000) return cache.value;
  const saved = readJson<Partial<Record<Family, string>>>(FILE, {});
  const value = { ...SEED };
  for (const f of FAMILIES) {
    const s = saved[f];
    if (typeof s === 'string' && familyOf(s) === f && newer(s, value[f])) value[f] = s;
  }
  cache = { at: Date.now(), value };
  return value;
}

/** The models Koji offers on Claude-based harnesses, cheapest first. */
export const routerModels = (): string[] => FAMILIES.map((f) => currentModels()[f]);

/** An older (or newer) saved ID of a known family becomes that family's current ID. Anything else is left alone. */
export function canonicalModel(id: string): string {
  const f = familyOf(id);
  return f ? currentModels()[f] : id;
}

/** Called with the model a Claude Code run reported. Records it if it's a newer version of a family. */
export function learnModel(id: unknown): void {
  if (typeof id !== 'string') return;
  const f = familyOf(id);
  if (!f || !newer(id, currentModels()[f])) return;
  writeJson(FILE, { ...readJson<Record<string, string>>(FILE, {}), [f]: id });
  cache = null;
}
