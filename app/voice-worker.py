# Koji's voice: keeps the Phonon speech model loaded and turns lines into sound, on this computer only.
# Started by app/src/lib/tts.ts (one per app, on first use) and by app/voice-out.mjs (--prepare downloads the voices).
# In: one JSON per line {"id", "text", "voice"}. Out: one JSON per line {"id", "wav"} (base64) or {"id", "error"}.
import base64, io, json, os, sys, wave
import numpy as np, ptts

ptts.set_num_threads(4)
tts = ptts.TTS("hf://gradium/phonon-31m-en", lang="en", quant="q8")

def wav(text, voice):
    a = np.clip(tts.synth(text, voice=voice, seed=7), -1, 1)
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(tts.sample_rate)
        w.writeframes((a * 32767).astype("<i2").tobytes())
    return base64.b64encode(out.getvalue()).decode()

if sys.argv[1:2] == ["--prepare"]:
    for v in sys.argv[2:]: wav("Hello there.", v); print("ready:", v, flush=True)
    sys.exit(0)

for line in iter(sys.stdin.buffer.readline, b""):  # ends when the app closes the pipe
    r = json.loads(line)
    try: out = {"id": r["id"], "wav": wav(r["text"], r["voice"])}
    except Exception as e: out = {"id": r["id"], "error": str(e)[:300]}
    sys.stdout.write(json.dumps(out) + "\n"); sys.stdout.flush()
