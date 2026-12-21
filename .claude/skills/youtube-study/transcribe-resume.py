# Resume a local transcript after the job died: python -I transcribe-resume.py <audio.wav> <out.txt> <resume_at_seconds>
# Keeps lines already in out.txt before resume_at, then transcribes from resume_at on and appends.
# Same model and output format as .claude/skills/youtube-study/transcribe.py.
import os, sys, wave
import numpy as np
from faster_whisper import WhisperModel

wav_path, out_path, resume_at = sys.argv[1], sys.argv[2], float(sys.argv[3])

def secs(line):
    # "[154:57] text" -> 9297
    try:
        mm, ss = line[1:line.index("]")].split(":")
        return int(mm) * 60 + int(ss)
    except (ValueError, IndexError):
        return None

kept = []
if os.path.exists(out_path):
    with open(out_path, encoding="utf-8") as f:
        for line in f:
            t = secs(line)
            if t is not None and t < resume_at:
                kept.append(line if line.endswith("\n") else line + "\n")
with open(out_path, "w", encoding="utf-8") as f:
    f.writelines(kept)
print(f"kept {len(kept)} lines before {resume_at}s", flush=True)

w = wave.open(wav_path)
rate = w.getframerate()
audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
audio = audio[int(resume_at * rate):]

m = WhisperModel("small.en", device="cpu", compute_type="int8")
segs, _ = m.transcribe(audio, vad_filter=True)
with open(out_path, "a", encoding="utf-8") as f:
    for s in segs:
        t = int(s.start + resume_at)
        f.write(f"[{t//60}:{t%60:02d}] {s.text.strip()}\n")
        f.flush()
print("done", flush=True)
