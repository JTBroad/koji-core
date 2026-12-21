import type { APIRoute } from 'astro';
import fs from 'node:fs';
import path from 'node:path';
import { STATE_DIR, ensureDir, readJson } from '../../lib/paths';
import { engine } from '../../lib/engine';
import { getItem, setSchedule } from '../../lib/inbox';
import { getControl, setControl, validZone, EFFORTS, type CycleSettings, type Effort } from '../../lib/control';
import { named } from '../../lib/identity';
import { ADAPTERS, HARNESS_IDS, type HarnessId } from '../../lib/harnesses';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const blank = (v: unknown) => v !== undefined && String(v).trim() === '';

/** A job's harness and model: the model must be one that harness can run (else keep the old one, or the harness's first). */
const pick = (s: any, cur: { harness: HarnessId; model: string }, modelKey = 'model', curModel = cur.model) => {
  const harness: HarnessId = HARNESS_IDS.includes(s.harness) ? s.harness : cur.harness;
  const models = ADAPTERS[harness].models;
  return { harness, model: models.includes(s[modelKey]) ? s[modelKey] : models.includes(curModel) ? curModel : models[0] };
};

const num = (v: unknown, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : undefined;
};

// One endpoint for every control-panel action.
export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => ({}));
  switch (body.action) {
    case 'pause':
    case 'resume':
      setControl({ paused: body.action === 'pause' });
      engine.emit('change');
      if (body.action === 'resume') engine.tick();
      return json({ ok: true });
    case 'run': {
      if (!['dream', 'improve', 'scan', 'gate', 'beat', 'check'].includes(body.job)) return json({ error: 'unknown job' }, 400);
      let opts: { harness?: HarnessId; items?: any[]; slug?: string; intent?: string } = {};
      if (body.job === 'check' && HARNESS_IDS.includes(body.harness)) opts.harness = body.harness; // "Test" on a harness
      if (body.job === 'beat' && body.slug) {
        // "Run now" on an item: a heartbeat beat aimed at it, on the item's own model if set (else the heartbeat's).
        const item = getItem(String(body.slug));
        if (!item) return json({ error: 'Item not found.' }, 404);
        opts = { slug: item.slug, intent: named(`the user pressed Run now on inbox/${item.slug}.md ("${item.title}"): work on this item now, as far as it can go in one beat`) };
      }
      if (body.job === 'scan') {
        // One item ("Run now" on a task) or everything flagged.
        if (body.slug) {
          const item = getItem(String(body.slug));
          if (!item) return json({ error: 'Item not found.' }, 404);
          opts = { items: [{ slug: item.slug, title: item.title, reason: named('the user asked Koji to work on this now') }] };
        } else {
          opts = { items: engine.scanPending() };
        }
      }
      const err = engine.run(body.job, 'manual', opts);
      if (err && /^Busy/.test(err) && body.job === 'beat' && opts.slug) {
        // Run now while another job runs: schedule it for this minute, so the clock starts it as soon as Koji is free.
        const d = new Date(), local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
        const res = setSchedule(opts.slug, { remind: local }, 'user', 'Run now while busy: starts as soon as the current job ends.');
        if (res && typeof res === 'object' && 'item' in res) {
          if (res.path) engine.commitOrQueue([res.path], `inbox: ${opts.slug} runs when free (Run now while busy)`);
          return json({ ok: true, queued: true });
        }
      }
      return err ? json({ error: err }, 409) : json({ ok: true });
    }
    case 'stop': {
      // A chat's Stop ends only that chat's reply; anything else stops every running job.
      if (body.chatId) {
        const id = engine.runForChat(String(body.chatId));
        if (id && body.sendNow) engine.sendNext = String(body.chatId); // Send now: its queued message gets the freed slot
        return json({ ok: !!id && engine.stop('stopped', id) });
      }
      if (body.runId) return json({ ok: engine.stop('stopped', String(body.runId)) }); // Stop on an inbox item: just its run

      return json({ ok: engine.stop('stopped') });
    }
    case 'stop-leftover':
      return json({ ok: engine.stopLeftover(String(body.id ?? '')) });
    case 'restart': {
      // The supervisor (app/start.mjs) picks this up, builds, and swaps in the new build after the current job.
      if (process.ppid !== readJson<{ supervisorPid?: number }>(path.join(STATE_DIR, 'app.json'), {}).supervisorPid) {
        return json({ error: 'The app was started without the supervisor (npm start or node app/up.mjs), so it can’t restart itself.' }, 409);
      }
      ensureDir(STATE_DIR);
      fs.writeFileSync(path.join(STATE_DIR, 'restart'), 'the user pressed Rebuild app');
      return json({ ok: true });
    }
    case 'settings': {
      const c = getControl();
      // Empty = no monthly cap.
      const capRaw = String(body.monthlyCapUsd ?? '').trim();
      const cap = capRaw === '' ? null : num(capRaw, 0, 1000);
      const cycle = (job: 'dream' | 'improve'): CycleSettings => {
        const s = body[job] ?? {};
        return {
          ...c[job],
          ...pick(s, c[job]),
          effort: EFFORTS.includes(s.effort) ? (s.effort as Effort) : s.effort === 'n/a' ? null : c[job].effort,
          everyHours: num(s.everyHours, 1, 24 * 60) ?? c[job].everyHours,
          // Empty = no limit.
          maxUsd: blank(s.maxUsd) ? null : num(s.maxUsd, 0.01, 50) ?? c[job].maxUsd,
          maxMinutes: blank(s.maxMinutes) ? null : num(s.maxMinutes, 1, 24 * 60) ?? c[job].maxMinutes,
        };
      };
      const sc = body.scan ?? {};
      const scan = {
        ...c.scan,
        ...pick(sc, c.scan),
        effort: EFFORTS.includes(sc.effort) ? (sc.effort as Effort) : sc.effort === 'n/a' ? null : c.scan.effort,
        everyMinutes: num(sc.everyMinutes, 5, 24 * 60) ?? c.scan.everyMinutes,
        maxUsd: blank(sc.maxUsd) ? null : num(sc.maxUsd, 0.01, 50) ?? c.scan.maxUsd,
        maxMinutes: blank(sc.maxMinutes) ? null : num(sc.maxMinutes, 1, 24 * 60) ?? c.scan.maxMinutes,
      };
      const hb = body.heartbeat ?? {};
      const hhmm = (v: unknown, d: string) => (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : d);
      const heartbeat = {
        ...c.heartbeat,
        enabled: typeof hb.enabled === 'boolean' ? hb.enabled : c.heartbeat.enabled,
        ...pick(hb, c.heartbeat),
        gateModel: pick(hb, c.heartbeat, 'gateModel', c.heartbeat.gateModel).model,
        gateEffort: EFFORTS.includes(hb.gateEffort) ? (hb.gateEffort as Effort) : hb.gateEffort === 'n/a' ? null : c.heartbeat.gateEffort,
        effort: EFFORTS.includes(hb.effort) ? (hb.effort as Effort) : hb.effort === 'n/a' ? null : c.heartbeat.effort,
        minHours: num(hb.minHours, 0.05, 72) ?? c.heartbeat.minHours,
        maxHours: num(hb.maxHours, 0.05, 168) ?? c.heartbeat.maxHours,
        quietStart: hhmm(hb.quietStart, c.heartbeat.quietStart),
        quietEnd: hhmm(hb.quietEnd, c.heartbeat.quietEnd),
        timeZone: validZone(hb.timeZone) ? hb.timeZone.trim() : c.heartbeat.timeZone,
        maxUsd: blank(hb.maxUsd) ? null : num(hb.maxUsd, 0.01, 50) ?? c.heartbeat.maxUsd,
        maxMinutes: blank(hb.maxMinutes) ? null : num(hb.maxMinutes, 1, 24 * 60) ?? c.heartbeat.maxMinutes,
      };
      if (heartbeat.maxHours < heartbeat.minHours) heartbeat.maxHours = heartbeat.minHours;
      // Which harnesses are options. One that a job still runs on can't be switched off.
      const hs = body.harnesses ?? {};
      const harnesses = Object.fromEntries(HARNESS_IDS.map((id) => [id, typeof hs[id] === 'boolean' ? hs[id] : c.harnesses[id]])) as Record<HarnessId, boolean>;
      const used = new Set([cycle('dream').harness, cycle('improve').harness, scan.harness, heartbeat.harness]);
      const off = [...used].filter((id) => !harnesses[id]);
      if (off.length) return json({ error: `${off.map((id) => ADAPTERS[id].label).join(', ')} is still used by a job. Move that job to another harness first.` }, 400);
      setControl({ harnesses, monthlyCapUsd: cap === undefined ? c.monthlyCapUsd : cap, dream: cycle('dream'), improve: cycle('improve'), scan, heartbeat });
      engine.emit('change');
      return json({ ok: true });
    }
    default:
      return json({ error: 'unknown action' }, 400);
  }
};
