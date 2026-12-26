"""Koji's own voice (Phonon, English only): state/voice/venv python phonon.py lines.json out_dir
Same input and output as tts.py: lines.json = [{"id", "text", "voice": "Preston"}], writes out_dir/<id>.wav (24 kHz) and dur.json.
Voices: the names in state/voice/ready.json. Not there? node app/voice-out.mjs"""
import json, os, sys, wave
if len(sys.argv) < 3: sys.exit(__doc__)
HOME = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), *[".."] * 4))
os.environ["HF_HOME"] = os.path.join(HOME, "state", "voice", "hf"); os.environ["HF_HUB_OFFLINE"] = "1"
import numpy as np, ptts
lines, out = json.load(open(sys.argv[1], encoding="utf-8")), sys.argv[2]
ptts.set_num_threads(4); t = ptts.TTS("hf://gradium/phonon-31m-en", lang="en", quant="q8"); os.makedirs(out, exist_ok=True); dur = {}
for L in lines:
    a = np.clip(t.synth(L["text"], voice=L.get("voice", "Preston"), seed=7), -1, 1)
    with wave.open(os.path.join(out, L["id"] + ".wav"), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(t.sample_rate); w.writeframes((a * 32767).astype("<i2").tobytes())
    dur[L["id"]] = round(len(a) / t.sample_rate, 3); print(L["id"], dur[L["id"]], L["text"])
json.dump(dur, open(os.path.join(out, "dur.json"), "w", encoding="utf-8"), indent=1)
