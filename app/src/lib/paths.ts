import path from 'node:path';
import fs from 'node:fs';

// The Koji instance folder (brain/, memory/, inbox/ ...). Defaults to the folder above app/.
export const KOJI_HOME = path.resolve(process.env.KOJI_HOME ?? path.join(process.cwd(), '..'));

export const STATE_DIR = path.join(KOJI_HOME, 'state');
export const LOGS_DIR = path.join(KOJI_HOME, 'logs');
export const INBOX_DIR = path.join(KOJI_HOME, 'inbox');

export function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function writeJson(file: string, data: unknown) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}
