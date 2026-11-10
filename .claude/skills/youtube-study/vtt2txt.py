# Turn YouTube .vtt captions into ~20 s timestamped paragraphs: python -I vtt2txt.py <subs-dir> <out-dir>
import re, sys, pathlib
src = pathlib.Path(sys.argv[1]); out = pathlib.Path(sys.argv[2]); out.mkdir(exist_ok=True)
seen = {}
for f in sorted(src.glob("*.vtt")):
    vid = f.name.split(".")[0]
    if vid in seen: continue
    seen[vid] = 1
    lines, last, t = [], "", "0:00"
    for row in f.read_text(encoding="utf-8", errors="ignore").splitlines():
        m = re.match(r"(\d+):(\d+):(\d+)\.\d+ -->", row)
        if m:
            h, mi, s = map(int, m.groups()); t = f"{h*60+mi}:{s:02d}"; continue
        row = re.sub(r"<[^>]+>", "", row).strip()
        if not row or row == last or row.startswith(("WEBVTT","Kind:","Language:")): continue
        if lines and row in lines[-1]: continue
        last = row; lines.append(f"[{t}] {row}")
    # merge into ~20s paragraphs
    paras, cur, start = [], [], None
    for l in lines:
        ts, txt = l[1:].split("] ", 1)
        mm, ss = map(int, ts.split(":")); sec = mm*60+ss
        if start is None: start = sec
        cur.append(txt)
        if sec - start >= 20:
            paras.append(f"[{start//60}:{start%60:02d}] " + " ".join(cur)); cur, start = [], None
    if cur: paras.append(f"[{start//60}:{start%60:02d}] " + " ".join(cur))
    (out / f"{vid}.txt").write_text("\n".join(paras), encoding="utf-8")
    print(vid, len(" ".join(paras).split()), "words")
