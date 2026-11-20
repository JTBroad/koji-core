import path from 'node:path';
import { STATE_DIR, readJson, writeJson } from './paths';

// Models a harness refused to run with a reasoning effort ("does not support reasoning effort configuration").
// Learned from the refusal itself, so no model table has to be kept up to date. state/effort-unsupported.json.
const FILE = path.join(STATE_DIR, 'effort-unsupported.json');
const key = (harness: string, model: string) => `${harness}:${model}`;

/** What the harness prints (stderr) when it rejects --effort for a model. */
export const EFFORT_REFUSED = /does not support reasoning effort/i;

export const effortUnsupported = (harness: string, model: string): boolean => readJson<string[]>(FILE, []).includes(key(harness, model));

export function rememberEffortUnsupported(harness: string, model: string) {
  const all = readJson<string[]>(FILE, []);
  if (!all.includes(key(harness, model))) writeJson(FILE, [...all, key(harness, model)]);
}
