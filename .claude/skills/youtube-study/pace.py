# Pacing + look for downloaded videos: python -I pace.py <out-dir> <video> [<video> ...]
# Per video: hard cuts (scene > 0.3) and soft changes (scene > 0.12, for animation and screen recordings),
# median/mean shot length, changes per minute, and one 6x4 contact sheet spanning the whole video.
import os, re, statistics, subprocess, sys

def cuts(path, threshold):
    out = subprocess.run(["ffmpeg", "-hide_banner", "-i", path, "-vf", f"select='gt(scene,{threshold})',showinfo",
                          "-an", "-f", "null", "-"], capture_output=True, text=True, errors="ignore").stderr
    return [float(t) for t in re.findall(r"pts_time:([0-9.]+)", out)]

def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
                         capture_output=True, text=True).stdout.strip()
    return float(out or 0)

def stats(times, dur):
    edges = [0.0] + times + [dur]
    shots = [b - a for a, b in zip(edges, edges[1:]) if b > a]
    per_min = [sum(1 for t in times if m * 60 <= t < (m + 1) * 60) for m in range(int(dur // 60) + 1)]
    return f"{len(times)} changes | median shot {statistics.median(shots):.1f}s | mean {statistics.mean(shots):.1f}s | per minute {per_min}"

out_dir, videos = sys.argv[1], sys.argv[2:]
os.makedirs(out_dir, exist_ok=True)
for v in videos:
    name, dur = os.path.splitext(os.path.basename(v))[0], duration(v)
    print(f"{name} ({dur/60:.1f} min)")
    print("  hard (0.3): ", stats(cuts(v, 0.3), dur))
    print("  soft (0.12):", stats(cuts(v, 0.12), dur))
    sheet = os.path.join(out_dir, f"{name}.jpg")
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", v, "-vf",
                    f"fps=24/{max(dur, 1):.1f},scale=320:-1,tile=6x4", "-frames:v", "1", sheet])
    print("  sheet:", sheet, f"(one frame per {dur/24:.0f}s)")
