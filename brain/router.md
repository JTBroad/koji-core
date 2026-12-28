# Router

Which model does which job. Koji reads this when it hands work to a subagent, runs a
cycle, or the user asks "what should run this?" It's a lookup table on purpose: change a
row and the routing changes.

**Claude versions below are the last ones seen, not pins.** On Claude Code, Koji asks for plain `opus` or `sonnet` and gets
the newest. An older version in this file or in the app's code doesn't mean Koji is behind. To see what a name runs now:
`claude -p "ok" --model opus --output-format json` and read `modelUsage`.

Prices are per million tokens (input / output), from Anthropic's pricing page. Opus and Sonnet checked 2026-12-21, the rest 2026-09-25.

| Job | Model | Effort | $ in / out | Why |
| --- | --- | --- | --- | --- |
| **Quick and cheap**: rename files, tag music, sort the inbox, small lookups, bulk reading | `claude-haiku-5-5` | high (xhigh for judgment calls) | 0.10 / 0.50 | Fast and cheap. Good when the job is clear and low-risk. Prompts over 100K tokens cost 0.50 / 2.50. |
| **Everyday**: chat, edits, research summaries, notes, the **dream cycle** | `claude-sonnet-5-6` | high | 2 / 10 | Strong for most work at half Opus's price. |
| **Hard thinking**: planning, architecture, self-improvement proposals, reviewing Koji's own changes, the **improvement cycle** | `claude-opus-5-6` | medium | 4 / 20 | Best judgment per dollar. Lower effort first, raise only if quality is short. |
| **Hardest problems, rarely**: only when the user asks, or Opus has clearly failed | `claude-fable-5-2` | low | 10 / 50 | Most capable model, priced to match. Needs usage credits on most plans: if `ask.mjs --model fable` fails with "requires usage credits", don't plan a job around it. |

## Rules
0. **Every model run sets an explicit effort level.** Different levels behave differently, so never
   leave it to a harness default. Defaults: Haiku 5.5 **high** (never lower; xhigh for judgment calls), Sonnet 5.6 **high**,
   Opus 5.6 **medium**, Fable 5.2 **low**. Raise effort only when quality is short.
   Versions on Claude Code follow its own latest: the app and `ask.mjs` send the alias (`fable`, `opus`, ...), learn the real ID from each run (`state/models.json`, `app/src/lib/models.ts`), and read saved older IDs as the current one. When a new version ships, nothing here needs editing.
1. **Default to the row that fits. When unsure, go one row up, not two.**
2. **Try lower effort before a bigger model.** A stronger model at lower effort often beats a
   cascade of cheaper ones, and one model keeps caching simple.
3. **Judge cost per finished task**, not per request. A cheap run that needs a redo isn't cheap.
4. **The user's choice wins.** If they picked a model in their harness, use it.

## Inbox tasks
Every `for: koji` item gets a model when it's filed (or by the next inbox scan if it has none), picked from the table
above and written as `harness:`, `model:`, `effort:` in its frontmatter. A beat on the item (Run now, or the heartbeat)
runs on it. The user can change it on the item's page; never overwrite a choice that's already there.
| The task is mostly… | Keys |
| --- | --- |
| Quick: a lookup, a rename, tagging, a short reply, sorting | `claude` · `claude-haiku-5-5` · `high` |
| Everyday: writing or changing code to a clear spec, notes, research summaries | `claude` · `claude-sonnet-5-6` · `high` |
| Hard thinking: design or architecture, security or trust, changes to Koji's identity or rules, reviewing Koji's own changes | `claude` · `claude-opus-5-6` · `medium` |
Fable is never a default. Use it only when the user picks it on the item. An item with no keys runs on the heartbeat's
model (Sonnet 5.6, high).

## How to route, per harness
| Harness | Interactive | Headless (scripts, cycles) |
| --- | --- | --- |
| Claude Code | `/model`, `/effort`; subagents take a model (`haiku`, `sonnet`, `opus`) | `claude -p --model claude-sonnet-5-5 --effort high "…"` |
| pi | `--model` or Ctrl+P to cycle models; `--thinking <level>` | `pi -p --model anthropic/claude-sonnet-5-5 --thinking high "…"` |
| Copilot CLI | `/model`; `--effort <level>`. Model IDs use dots (`claude-sonnet-5.5`). Runs on the Copilot subscription (premium requests, not dollars). | `copilot -p "…" --model claude-sonnet-5.5 --effort high --allow-tool=write` |
| Codex / t3code | runs OpenAI models; pick in its settings | `codex exec --json --sandbox workspace-write -c model_reasoning_effort=high "…"` (the app uses Codex's default model) |
| Antigravity (`agy`) | `/model`; `--effort <level>`. Base model ids (`gemini-4-hydrogen`); `agy models` lists them with an effort suffix, and a suffixed id plus `--effort` is an error. Google login, tokens not dollars. | `agy -p "…" --output-format stream-json --model gemini-4-hydrogen --effort high --settings '{"permissions":{"allow":["command(regex:git (add|commit)( .*)?)"]}}'` |
| Grok (`grok`) | `-m <model>`; `--effort <level>`. Lives in `~/.grok/bin` (not on PATH). Grok login: cost shown is list price, not billed. Needs `--trust` to load AGENTS.md; no `--add-dir`. | `grok -p --output-format streaming-messages-json -m grok-4.7 --effort high --trust --no-memory --permission-mode auto --allow 'Bash(git commit:*)' -- "…"` |
| OpenCode (`opencode`, v2) | `/models`. Model ids are `provider/model`, e.g. `local/…` for the model on this computer. An `opencode.jsonc` in this folder adds `brain/` and can limit which providers may be used; if it does, leave that list alone. The app starts the local model by itself; in a terminal run `node app/local-model.mjs start` first (`stop`, `status`). | `opencode run --standalone -m local/<model> "…"` |

**Delegating from a session:** `node app/ask.mjs --model haiku|sonnet|opus|fable [--effort E] [--max-usd 0.25] [--read] "task"`
runs one fresh-context Claude turn and prints only the answer. Effort defaults to the table above, `--read` allows
read-only file access, and it exits 1 on failure or when the $ cap is hit. Claude only for now.

**Workpads for multi-step work:** add `--pad work/<task>.md`. The pad goes in with each subagent's task, and its
answer is appended to the pad (by the script, in one write, so parallel runs are safe). The parent reads the pad,
keeps its Summary short, and continues from it in a later turn or session. Hand bulk reading to Haiku this way so the
raw files never enter the parent's context. When the work is done, distill what matters into a note or the inbox
item. The app deletes pads whose inbox item is done (pad named `work/<item-slug>.md`) or that sat untouched for 14 days.
Every ask is logged to `state/runs.jsonl` as job `ask`, so subagent spend counts toward the monthly cap.
Per harness: **Claude Code** runs it (app runs allow `node app/ask.mjs`). **pi** can run it from its shell. **Copilot CLI**: not
allowed (a Copilot seat shouldn't set off Claude billing). **Codex**: not supported (its sandbox has no network). Any harness
can still read a pad.

## Other providers (optional, not yet set)
v1 used Gemini for web search and GPT for some local work. pi defaults to Google, and Codex
runs OpenAI. Add a row here with the exact model ID once one earns a job. Don't guess IDs.
