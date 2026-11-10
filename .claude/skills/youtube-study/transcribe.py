# Transcribe a 16 kHz mono .wav locally (for videos with no captions): python -I transcribe.py <audio.wav> <out.txt>
# Needs faster-whisper. Reads the wav with numpy because faster-whisper's PyAV decode breaks on newer av versions.
import sys, wave
import numpy as np
from faster_whisper import WhisperModel
w = wave.open(sys.argv[1])
audio = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
m = WhisperModel("small.en", device="cpu", compute_type="int8")
segs, _ = m.transcribe(audio, vad_filter=True)
with open(sys.argv[2], "w", encoding="utf-8") as f:
    for s in segs:
        f.write(f"[{int(s.start)//60}:{int(s.start)%60:02d}] {s.text.strip()}\n")
