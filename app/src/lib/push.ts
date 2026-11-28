import path from 'node:path';
// @ts-expect-error web-push ships no types
import webpush from 'web-push';
import { STATE_DIR, readJson, writeJson } from './paths';

// Web Push to the phone. VAPID keys and the phone's subscriptions live in state/push.json.
// Messages go through the browser's push service (Google's, for Chrome on Android), so this
// machine needs outbound internet. The phone doesn't need Tailscale on to receive them.

export interface Subscription { endpoint: string; keys: { p256dh: string; auth: string } }
interface PushFile { publicKey: string; privateKey: string; subscriptions: Subscription[] }

const FILE = path.join(STATE_DIR, 'push.json');

function load(): PushFile {
  const f = readJson<PushFile | null>(FILE, null);
  if (f) return f;
  const keys = webpush.generateVAPIDKeys();
  const fresh = { publicKey: keys.publicKey, privateKey: keys.privateKey, subscriptions: [] };
  writeJson(FILE, fresh);
  return fresh;
}

export const publicKey = (): string => load().publicKey;
export const subscriptionCount = (): number => load().subscriptions.length;

export function addSubscription(sub: Subscription) {
  const f = load();
  f.subscriptions = [...f.subscriptions.filter((s) => s.endpoint !== sub.endpoint), sub];
  writeJson(FILE, f);
}

export function removeSubscription(endpoint: string) {
  const f = load();
  f.subscriptions = f.subscriptions.filter((s) => s.endpoint !== endpoint);
  writeJson(FILE, f);
}

/** Send a notification to every subscribed device. `item` (an inbox slug) adds a Done button, or Later when `opts.choices`
 *  (the item asks a question, so one tap mustn't close it unanswered). Dead subscriptions (410/404) are dropped. Returns how many got it. */
export async function notify(title: string, body = '', url = '/', item?: string, opts: { choices?: boolean } = {}): Promise<number> {
  const f = load();
  webpush.setVapidDetails('mailto:admin@koji.local', f.publicKey, f.privateKey);
  const payload = JSON.stringify({ title, body, url, item, ...(opts.choices ? { choices: true } : {}) });
  const results = await Promise.all(f.subscriptions.map(async (s) => {
    try {
      await webpush.sendNotification(s, payload, { TTL: 86400 });
      return { s, ok: true, dead: false };
    } catch (e: any) {
      return { s, ok: false, dead: e?.statusCode === 404 || e?.statusCode === 410 };
    }
  }));
  const dead = results.filter((r) => r.dead).map((r) => r.s.endpoint);
  if (dead.length) writeJson(FILE, { ...f, subscriptions: f.subscriptions.filter((s) => !dead.includes(s.endpoint)) });
  return results.filter((r) => r.ok).length;
}
