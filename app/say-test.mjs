// Checks voice mode's text handling (src/lib/say.ts): what is said, what is kept, and that streaming says each sentence once.
// Run: node app/say-test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'say-test-')), out = path.join(dir, 'bundle.mjs');
await build({ stdin: { contents: "export * from './src/lib/say'; export * from './src/lib/stretch'; export * from './src/lib/heard'; export { renderSpoken } from './src/lib/markdown';", resolveDir: here, loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'silent' });
const { splitSaid, detailsOf, hideTags, sentences, liveLines, renderSpoken, trim, stretch, SPEEDS, DEFAULT_SPEED, isEcho, isHush, isMurmur, saidStop, trailsOff, called, afterEcho, thanked, talkTime, misheard, TEACH } = await import(pathToFileURL(out).href);
fs.rmSync(dir, { recursive: true, force: true });

const reply = '<say>Quiet night. The backup ran, and one thing needs you.</say>\n\n- Backup: 2:10 AM\n- `memory/daily.md`';
const s = splitSaid(reply);
assert.deepEqual(s.said, [{ text: 'Quiet night. The backup ran, and one thing needs you.' }]);
assert.ok(!s.text.includes('say>'), 'no tags kept');
assert.equal(detailsOf(s.text, s.said), '- Backup: 2:10 AM\n- `memory/daily.md`');

const two = splitSaid('<say>I asked the reviewer.</say>\n<say voice="Harper">One photo is missing.</say>\nDetails.');
assert.deepEqual(two.said, [{ text: 'I asked the reviewer.' }, { text: 'One photo is missing.', voice: 'Harper' }]);
assert.equal(detailsOf(two.text, two.said), 'Details.');

assert.deepEqual(splitSaid('<say>Forgot to close it.\n\nThe details.'), { said: [{ text: 'Forgot to close it.' }], text: 'Forgot to close it.\n\nThe details.' });
assert.deepEqual(splitSaid('Use `<say>hi</say>` for speech.').said, [], 'a tag in code is not speech');
assert.deepEqual(splitSaid('Plain reply.'), { said: [], text: 'Plain reply.' });

assert.deepEqual(sentences('Sure! I can do that for you today. Version 2.5 is out.'), ['Sure! I can do that for you today.', 'Version 2.5 is out.']);

// Streamed one character at a time: lines only ever get added, and the end result matches the finished text. Two messages
// in one turn arrive with nothing between them, as Claude sends them.
const turn = "<say>Give me a second, I'm checking your calendar.</say>" + reply + '<say voice="Harper">And one photo is missing from the map.</say>';
let before = [];
for (let i = 1; i <= turn.length; i++) {
  const now = liveLines(turn.slice(0, i));
  assert.deepEqual(now.slice(0, before.length), before, `stable at ${i}`);
  before = now;
  assert.ok(!/<\/?say/.test(hideTags(turn.slice(0, i))), `no tag on screen at ${i}`);
}
assert.deepEqual(before.map((l) => l.text), ["Give me a second, I'm checking your calendar.", 'Quiet night. The backup ran, and one thing needs you.', 'And one photo is missing from the map.']);
assert.ok(liveLines('<say>This first sentence is done. And this one is st').length === 1, 'said before the tag closes');

const html = renderSpoken(two.text, [{ text: '<img src=x onerror=1> hello there, this is long' }, two.said[1]]);
assert.ok(!html.includes('<img'), 'spoken text is escaped'); assert.ok(html.includes('said-helper'));
// Talking speed: the right length, the same pitch, no jumps in loudness; and the dead air around a sentence goes.
const rate = 24000, tone = Float32Array.from({ length: rate * 2 }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 180 * i) / rate));
const pitch = (x) => { let n = 0; for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) n++; return (n * rate) / x.length; };
for (const s of SPEEDS) {
  const y = stretch(tone, rate, s);
  assert.equal(y.length, Math.round(tone.length / s), `length at ${s}`);
  assert.ok(Math.abs(pitch(y) - 180) < 4, `pitch at ${s}: ${pitch(y)}`);
  const mid = y.subarray(2000, y.length - 4000);
  for (let i = 0; i + 400 <= mid.length; i += 400) { const top = Math.max(...mid.subarray(i, i + 400)); assert.ok(top > 0.4 && top < 0.6, `loudness at ${s}: ${top}`); }
}
assert.ok(SPEEDS.includes(DEFAULT_SPEED));
const padded = new Float32Array(rate * 3); padded.set(tone, rate * 0.5);
assert.ok(Math.abs(trim(padded, rate).length / rate - 2.28) < 0.01, 'half a second before and after becomes a breath');
assert.equal(trim(new Float32Array(500), rate).length, 500, 'all quiet stays as it is');
// Hands-free: Koji's own voice coming back, "stop", and a sentence that isn't finished
const said = ["Quiet night. The backup ran, and one thing needs you.", "Your dentist moved to Tuesday at three."];
for (const t of ['the backup ran and one thing needs you', 'dentist moved to choose day at three', 'one thing', '...']) assert.ok(isEcho(t, said), `echo: ${t}`);
for (const t of ['What needs me?', 'Can you move the dentist to Friday instead?', 'yes', 'Tell me about the backup, when did it last run?']) assert.ok(!isEcho(t, said), `not an echo: ${t}`);
for (const t of ['Stop.', 'Okay, stop talking.', 'Wait a second.', 'Hold on, please.', 'Koji, stop.', 'Never mind.']) assert.ok(isHush(t, 'Koji'), `hush: ${t}`);
for (const t of ['Stop the heartbeat.', 'Wait for the build and tell me.', 'Yes.']) assert.ok(!isHush(t), `a message: ${t}`);
const told = ['Just say stop while I am talking, and the backup ran.'];
for (const t of ['Stop.', 'The backup ran. Okay, stop.', 'Koji, stop.', 'Cody, stop.']) assert.ok(saidStop(t, told, 'Koji'), `stop: ${t}`);
for (const t of ['just say stop', 'the backup ran', 'Move the dentist and then stop.', '']) assert.ok(!saidStop(t, told), `not a stop: ${t}`);
for (const t of ['Mm.', 'Well.', 'Hmm.', 'Um', 'Oh.']) assert.ok(isMurmur(t), `murmur: ${t}`);
for (const t of ['Mm-hmm.', 'Uh-huh.', 'Okay.', 'Yes.', 'No.', 'Well, do it.']) assert.ok(!isMurmur(t), `an answer: ${t}`);
for (const t of ['Add milk to the list and', 'I was thinking, um', 'Can you check the.']) assert.ok(trailsOff(t), `unfinished: ${t}`);
for (const t of ['Add milk to the list.', 'What is it for?', 'Go ahead.']) assert.ok(!trailsOff(t), `finished: ${t}`);
// The Say "Koji" mode
for (const t of ['Koji, can you look at this?', 'Hey Koji, add milk to the list.', 'What do you think, Koji?', 'Hey, Cody, add milk.', 'It broke again. Goji, fix it.']) assert.equal(called(t, 'Koji'), 'yes', t);
for (const t of ['Koji', 'Hey Koji.', 'Okay, Koji.', 'Cody.', 'Code.', 'Coaching.']) assert.equal(called(t, 'Koji'), 'bare', t);
for (const t of ['Did you feed the dog yet?', 'The code is broken again.', 'Hey.', 'I have coaching at five.', '']) assert.equal(called(t, 'Koji'), 'no', t);
assert.equal(called('say Koji and I will listen', 'Koji', ['Just say Koji and I will listen.']), 'no', 'its own voice');
assert.equal(called('say Koji and I will. Hey Koji, stop the build', 'Koji', ['Just say Koji and I will listen.']), 'yes', 'its own voice, then you');
assert.ok(!saidStop('Quiet.', said), 'Koji said "Quiet night"'); assert.ok(saidStop('Quiet.', told), 'you said it');
assert.equal(afterEcho('The back up ran and one thing needs you. Koji, move the dentist.', 'Koji', said), 'Koji, move the dentist.');
assert.equal(afterEcho('The light is broken. Fix it, Koji.', 'Koji', said), 'The light is broken. Fix it, Koji.', 'your own words stay');
assert.equal(called('Hey Max, hello', 'Max'), 'yes'); assert.equal(called('Hey Koji, hello', 'Max'), 'no', 'another name');
// "Thanks, Koji" ends a talk
for (const t of ['Thanks, Koji.', 'Oh yeah, thanks, Koji.', 'Thank you.', 'Thanks.', 'Okay cool, thank you so much, Cody!', 'Awesome. Thank you. Koji.', 'Thanks, code.', 'Thanks, City.', 'Okay, thank you, City.', 'Thanks Koji, that’s all.', 'No thanks, Koji.', 'Perfect, thanks for the help.']) assert.equal(thanked(t, 'Koji'), 'bye', t);
for (const t of ['Add milk to the list, thanks Koji.', 'Add milk to the list. Thanks.', 'add milk thanks koji', 'Koji, move the dentist to Friday, thank you.']) assert.equal(thanked(t, 'Koji'), 'send', t);
for (const t of ['Thanks, Koji, now add milk.', 'Tell her thanks.', 'Write a thank you note.', 'Koji, add milk.', 'Thanks to Koji it works now.', 'Is Thanksgiving on Thursday?', '']) assert.equal(thanked(t, 'Koji'), 'no', t);
for (const t of ['Yes, thanks, Koji.', 'No thanks.', 'Sounds good, thank you.']) assert.equal(thanked(t, 'Koji', true), 'send', `an answer: ${t}`);
for (const t of ['Thanks, Koji.', 'Oh, thank you, Koji.']) assert.equal(thanked(t, 'Koji', true), 'bye', `not an answer: ${t}`);
assert.equal(thanked('Thanks, Max.', 'Max'), 'bye', 'another name');
// "City" is Koji misheard only as the last word after thanks, and only for a Koji
for (const t of ['Thanks, city hall called back.', 'Which city?', 'Thanks to the city.', 'Thanks, City, now add milk.']) assert.equal(thanked(t, 'Koji'), 'no', t);
assert.equal(called('City, state and zip.', 'Koji'), 'no'); assert.equal(thanked('Thanks, City.', 'Max'), 'no', 'only for a Koji');
// Any other name works as well as Koji, and Koji's own mishearings stay with Koji
for (const [n, t] of [['Max', 'Macs, add milk.'], ['Zoë', 'Zoe, add milk.'], ['Wren', 'Can you fix it, Ren?'], ['Mr. Robot', 'Hey Mr. Robot, add milk.'], ['Søren', 'Hey Soren, add milk.'], ['Mary Ann', 'Mary Ann, add milk.']]) assert.equal(called(t, n), 'yes', `${n}: ${t}`);
for (const [n, t] of [['Andy', 'Hey Angie, dinner is ready.'], ['Max', 'Hey Cody, add milk.'], ['Luna', 'Hey Lena, dinner is ready.'], ['Friday', 'Are we free on Friday night?'], ['Friday', 'How about Thursday, Friday, or Sunday?'], ['Max', 'What is the max?']]) assert.equal(called(t, n), 'no', `${n}: ${t}`);
for (const [n, t] of [['Friday', 'Hey Friday.'], ['Max', 'Max'], ['Mr. Robot', 'Mr. Robot.']]) assert.equal(called(t, n), 'bare', `${n}: ${t}`);
for (const [n, t] of [['Max', 'Max, stop.'], ['Mr. Robot', 'Mr. Robot, stop talking.'], ['Friday', 'Friday stop.']]) assert.ok(saidStop(t, told, n), `stop: ${t}`);
for (const n of ['Mr. Robot', 'Friday', 'Wren']) assert.equal(thanked(`Thanks, ${n}.`, n), 'bye', n);
// Taught: a misheard spelling counts where a name goes, not in the middle of a sentence, and other vowels are fine
const aiko = ['Aiko', 'echo', 'i go'];
for (const t of ['Hey Echo, add milk.', 'Iko, add milk.', 'Can you fix it, Eiko?', 'Hey I go, add milk.']) assert.equal(called(t, aiko), 'yes', t);
for (const t of ['There was an echo in the room.', 'I go there on Mondays.', 'Okay.', 'Oh, okay, thanks.']) assert.equal(called(t, aiko), 'no', t);
assert.equal(thanked('Thanks, Echo.', aiko), 'bye'); assert.ok(saidStop('Echo, stop.', told, aiko)); assert.equal(called('Hey Echo, add milk.', 'Aiko'), 'no', 'not before it was taught');
const [hey, front, back] = TEACH;
assert.equal(misheard('Hey, Echo.', 'Aiko', hey), 'echo'); assert.equal(misheard("I go, what's the weather today?", 'Aiko', front), 'i go'); assert.equal(misheard('Can you help me, Aiko?', 'Aiko', back), '', 'heard right');
for (const [t, l] of [['Hey.', hey], ['Hey you.', hey], ['What time is it?', front], ['Can you help me?', back], ['Can you help me with all of this, Aiko?', back], ['', hey]]) assert.equal(misheard(t, 'Aiko', l), null, `no use: ${t}`);
let clock = 0; const tt = talkTime(30, () => clock);
assert.ok(!tt.open(true), 'nothing started'); tt.spoke(); assert.ok(!tt.open(), 'Koji speaking first starts nothing');
tt.heard(); clock = 29; assert.ok(tt.open(), 'no name needed'); clock = 31; assert.ok(!tt.open(), 'quiet closed it'); assert.ok(tt.open(true), 'open while Koji answers');
clock = 90; tt.spoke(); clock = 100; assert.ok(tt.open(), 'its answer opens it again'); tt.end(); tt.spoke(); assert.ok(!tt.open(true), 'thanks: closed until the name');
console.log('say-test: ok');
