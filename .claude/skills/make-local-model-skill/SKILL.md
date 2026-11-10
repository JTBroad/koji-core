---
name: make-local-model-skill
description: >
  Makes a machine-specific "local model" skill for whatever computer Koji is running on. Probes the
  hardware, picks the right llama.cpp build (Vulkan for AMD on Windows, CUDA for NVIDIA, Metal for
  Apple, CPU otherwise), suggests models that fit, downloads one into downloads/, serves it, and writes
  the result as a new skill plus a memory note. Use when the user says "set up a local model", "make a
  local model skill", "this computer's models", or when Koji is copied to a new machine. Triggers: local
  model, llama.cpp, GGUF, cookbook, offline model.
---

# Make a local-model skill (for this machine)

Meta skill. Run it once per computer. It leaves behind a skill named `local-model-<machine>` that says
what this computer runs, how to start it, and how to stop it. Big files go to `downloads/`, which is
gitignored.

## Steps

1. **Probe the hardware.** Record: OS, CPU, RAM, GPU vendor and model, VRAM, free disk on the drive
   with `downloads/`. Windows: `Get-CimInstance Win32_VideoController` and `Win32_ComputerSystem`.
   Mac: `system_profiler SPDisplaysDataType`. Linux: `lspci`, plus `nvidia-smi` or `rocm-smi` if present.
   Write the findings to `memory/` as a short note, not in the skill.
2. **Pick the backend.**
   - NVIDIA: llama.cpp CUDA build.
   - AMD on Windows: llama.cpp **Vulkan** build. Don't use ROCm torch on Windows (it has
     segfaulted there). Vulkan works on recent Radeon cards.
   - Apple silicon: Metal build.
   - Anything else: CPU build, and say it will be slow.
3. **Suggest 2–3 models that fit.** A quantized (Q4_K_M) model needs roughly its file size in
   VRAM, plus room for context. Keep about 20% headroom. Give the user the file size and the reason for
   each pick. The first pick is the one that fits best, not the biggest.
4. **Ask before downloading.** A download is big and the user should pick the model. Put the question
   in the inbox item (`for: user`): the backend, the model, the size on disk.
5. **Download and serve** after the user says go. Put the binary and model in `downloads/`, serve on
   localhost only with a fixed port (8081, unless something already uses it), and write the start, stop, and status commands.
6. **Write the skill**: `.claude/skills/local-model-<machine>/SKILL.md` with the hardware, the backend,
   the model, the start/stop/status commands, and a test (one short prompt, reply in under a minute).
7. **Remember it**: a note in `memory/` with the steps and the date, linked from `memory/_index.md`.

## Rules

- Local models cost no API money, but they do cost disk and power. Say so.
- Every way in has a way out: the skill must include the stop command and a status check.
- Never download a model the user hasn't picked, and never put model files in git.
- Other machines: copy this skill, not the output. Each machine runs the probe again.
