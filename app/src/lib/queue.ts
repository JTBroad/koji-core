import crypto from 'node:crypto';
import path from 'node:path';
import { STATE_DIR, readJson, writeJson } from './paths';

// Chat messages waiting for room: sent while a cycle ran, while that chat was still replying, or past maxChats.
// state/queue.json, oldest first. The engine starts them in order as soon as it can; it survives restarts.

export interface Queued {
  id: string;
  chatId: string;
  message: string;
  at: string; // when it was queued
  notBefore?: string; // don't start before this time (a "Resume at reset" after a usage limit)
}

const FILE = path.join(STATE_DIR, 'queue.json');

export const listQueue = (): Queued[] => readJson<Queued[]>(FILE, []);

export function enqueue(chatId: string, message: string, notBefore?: string): Queued {
  const q: Queued = { id: crypto.randomUUID(), chatId, message, at: new Date().toISOString(), ...(notBefore ? { notBefore } : {}) };
  writeJson(FILE, [...listQueue(), q]);
  return q;
}

/** Take one message out of the queue (cancel, edit, or about to run). Returns it, or null if it's gone. */
export function unqueue(id: string): Queued | null {
  const all = listQueue();
  const q = all.find((x) => x.id === id) ?? null;
  if (q) writeJson(FILE, all.filter((x) => x.id !== id));
  return q;
}
