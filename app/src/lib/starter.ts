import fs from 'node:fs';
import path from 'node:path';
import { KOJI_HOME } from './paths';
import { createItem } from './inbox';

const GOALS = path.join(KOJI_HOME, 'GOALS.md');

/**
 * Onboarding: the user's starting goals become the first lines under "The Goals" in GOALS.md (one goal per line).
 * Returns the files it changed (relative to the instance), or [] when there is nothing to write.
 */
export function applyGoals(text: string): string[] {
  const goals = text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim()).filter(Boolean);
  if (!goals.length || !fs.existsSync(GOALS)) return [];
  const raw = fs.readFileSync(GOALS, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = goals.map((g) => `- ${g}`).join(eol);
  const next = raw.replace(/(^## The Goals[^\n]*\n)(?:[ \t]*\r?\n)*(?:- \(to set with the user\)[ \t]*\r?\n)?/m, `$1${lines}${eol}`);
  if (next === raw) return [];
  fs.writeFileSync(GOALS, next);
  return ['GOALS.md'];
}

/** Onboarding: three first tasks for the agent (interview, system scan, voice typing), then four for the user. Returns the item paths. */
export function fileStarterItems(): string[] {
  const make = (title: string, who: 'koji' | 'user', body: string) =>
    createItem(title, who, body, { from: 'onboarding', by: 'koji', note: 'filed by onboarding.' }).path;
  return [
    make('Interview me and fill brain/user.md', 'koji', [
      'Run the `get-to-know-you` skill: ask a few questions, show what you will save, then write `brain/user.md`.',
    ].join('\n')),
    make('Scan this computer and note what you have to work with', 'koji', [
      'Look at the machine you run on, read-only: OS and version, CPU, RAM, GPU, free disk, and which tools are installed',
      '(node, git, python, the harness CLIs, a package manager, tailscale, ffmpeg, a local model runner).',
      'Write one memory note, `memory/this-computer.md`, with what you found and what it makes possible (e.g. a GPU that',
      'can run a local model: see the `make-local-model-skill` skill). Add it to `memory/_index.md`.',
      'Stay out of personal folders (documents, photos, mail, browser data) and never record keys or passwords.',
      'Ask the user before looking anywhere outside this folder beyond system and tool information.',
    ].join('\n')),
    make('Set up voice typing in chat', 'koji', [
      'Chat has a mic button that turns speech into text on this computer (no cloud). It needs a model, about 490 MB:',
      'run `node app/voice-model.mjs`, then `node app/up.mjs "voice model installed"` to restart the app.',
      'Running `node app/voice-model.mjs` again should say "Already installed". Then ask the user to try the mic in a chat.',
      'If `node app/doctor.mjs` says voice input is off (sherpa-onnx-node did not install), tell the user it needs',
      '`npm install` again in `app/`, and that everything else works without it.',
    ].join('\n')),
    make('Pick a harness and press Test', 'user', [
      'On the Status page, switch on the harness you use (Claude Code or Copilot CLI) and press **Test** on its row.',
      'A green result means jobs can run.',
    ].join('\n')),
    make('Talk out loud (optional)', 'user', [
      'Talk instead of type, and hear the answers. It runs on this computer at no extra cost, and speaks English only.',
      'On the Status page, open **Setup**, go to **Voice** and press **Install**. It says what is missing and when it is ready.',
      'Then press **Start** next to **Teach Koji its name**, so hands-free knows how you say it.',
      'Open a chat and tap the wave button by the message box. Skip this if you would rather type. Close it either way.',
    ].join('\n')),
    make('Connect your phone (optional)', 'user', [
      'Serve the app over HTTPS (Tailscale works), open it on your phone, and turn on **Phone notifications** on the Status page.',
      'Skip this if you only use the app at your desk. Close it either way.',
    ].join('\n')),
    make('Run the first dream cycle', 'user', [
      'After a day or two of use, press **Run now** on the Dream cycle card on the Status page.',
      'It turns your notes into lasting memory. The `dream-cycle` skill says what it does.',
    ].join('\n')),
  ];
}
