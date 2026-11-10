# Prompts that make an AI teach, not just answer

For Copilot (or any AI) when the `mental-model` skill isn't loaded. Swap in the real package or folder.
Ask in this order; each one builds on the last. Tell it to cite `file:line` so you can check it.

## 1. The map
> Read `<package or folder>`. Give me the 5–7 core concepts a person must hold in their head to work here.
> For each: one line on what it is, the main type or file (`file:line`), and which other concepts it talks to.
> Don't write code. If you're guessing, say so.

## 2. The spine
> I need to `<your task>`. Trace the flow that task runs through, from the entry point to where the work
> happens. One line per hop, with `file:line`. Stop at the edge of this package.

## 3. The pressure
> Why is `<the odd part>` built this way? What constraint (performance, the frontend/backend split,
> backward compatibility, a domain rule) pushed it into this shape? Point to comments, docs, or commits that show it.

## 4. The senior knowledge
> What would someone with 2 years on this code know that a newcomer wouldn't? Conventions, traps,
> deprecated APIs to avoid, where bugs usually hide. Only things you can point to in the code or docs.

## 5. Check me
> Ask me 4 questions that test whether I understand this area. Make me predict, not recite
> ("where would X live?", "what breaks if Y?"). Wait for my answers before telling me.

## 6. Teach-back
> Here's how I think `<flow>` works: `<your 3–5 sentences>`. Don't correct me directly. For each gap, ask me
> one guiding question that points at the right file or concept. Give the answer only if I miss twice.

## 7. Learn by doing
> For `<your task>`, do the routine parts, but leave me the one piece with a real design decision. Mark it
> `TODO(me)`, tell me what's already built, what to write, and what to weigh. Then wait for me.

## Habits
- Read the one file it points you to yourself before asking for code. That's the step that builds intuition.
- When an answer surprises you, ask "show me the line". Wrong confidence is the main way AI misleads here.
- Keep a running list of what you now know about the area. Next time, start by pasting it in.
