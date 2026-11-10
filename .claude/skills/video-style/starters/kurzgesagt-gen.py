# Writes index.html for a Kurzgesagt-style video. Copy into a project as gen.py, then: python -I gen.py
# Seeded random only, so every build (and render) is identical.
import random

R = random.Random(7)
DUR = 108

def shadow(color, depth):  # stacked 1px shadows = iso tile thickness
    return ", ".join(f"{i}px {i}px 0 {color}" for i in range(1, depth + 1))

stars = "".join(
    f'<i style="left:{R.randint(0,1910)}px;top:{R.randint(0,1070)}px;width:{s}px;height:{s}px;opacity:{R.uniform(.25,.9):.2f}"></i>'
    for s in (R.choice([2, 2, 3, 3, 4, 5]) for _ in range(140)))
motes = "".join(
    f'<i style="left:{R.randint(0,1900)}px;top:{R.randint(100,1000)}px;width:{s}px;height:{s}px"></i>'
    for s in (R.choice([6, 8, 10, 12]) for _ in range(28)))
chats = "".join(
    f'<i style="left:{R.randint(120,1780)}px;top:{R.randint(90,820)}px;background:{R.choice(["#3ee0ff","#ff3ea5","#ffd23f","#9be22d","#ff8a1f"])}"></i>'
    for _ in range(90))

# frozen-brain network: nodes plus lines between near neighbours
nodes = [(R.randint(380, 1540), R.randint(150, 760)) for _ in range(46)]
lines = []
for i, (x, y) in enumerate(nodes):
    near = sorted(range(len(nodes)), key=lambda j: (nodes[j][0]-x)**2 + (nodes[j][1]-y)**2)[1:3]
    for j in near:
        if i < j: lines.append((x, y, *nodes[j]))
net = "".join(f'<line x1="{a}" y1="{b}" x2="{c}" y2="{d}"/>' for a, b, c, d in lines)
net += "".join(f'<circle cx="{x}" cy="{y}" r="{R.choice([9,11,14])}"/>' for x, y in nodes)

blob = lambda cls="", style="": f'<div class="blob {cls}" style="{style}"><i class="e l"><b></b></i><i class="e r"><b></b></i></div>'

def note(x, y, c="#fff"):
    return f'<div class="note" style="left:{x}px;top:{y}px;background:{c}"><s></s><s style="width:60%"></s></div>'

desk_notes = "".join(note(x, y) for x, y in [(60,60),(220,40),(380,90),(90,220),(260,250),(400,260),(140,380),(330,400)])
isle_pts = [(70,80),(300,60),(150,250),(380,230),(90,410),(320,420)]
isle_notes = "".join(note(x, y, c) for (x, y), c in zip(isle_pts, ["#fff","#ffe6f3","#fff","#e6fbff","#fff","#fff6d6"]))
isle_links = "".join(f'<line x1="{a[0]+60}" y1="{a[1]+40}" x2="{b[0]+60}" y2="{b[1]+40}"/>' for a, b in
                     [(isle_pts[0],isle_pts[1]),(isle_pts[0],isle_pts[2]),(isle_pts[1],isle_pts[3]),(isle_pts[2],isle_pts[3]),(isle_pts[2],isle_pts[4]),(isle_pts[3],isle_pts[5]),(isle_pts[4],isle_pts[5])])

# scenes: id, start, duration, inner html
S = []
def scene(i, start, dur, html, extra=""):
    S.append((i, start, dur))
    return f'<div id="{i}" class="clip" data-start="{start}" data-duration="{dur}" data-track-index="1" {extra}><div class="cam">{html}</div></div>'

def chapter(i, start, n, text):
    return scene(i, start, 3, f'<div class="chap"><span class="num">{n}</span>{text}</div>')

body = "\n".join([
    scene("k1", 0, 6.5, f'<div class="chats">{chats}</div>'),
    scene("k2", 6.5, 3.5, '<div class="title">Where Do<br>AI Thoughts Go?</div><div class="pill sub">memory in a nutshell</div>'),
    scene("k3", 10, 6.5, blob("", "left:860px;top:400px") + '<div class="bubble q" style="left:1080px;top:270px">?</div>'),
    chapter("k4", 16.5, 1, "The Desk"),
    scene("k5", 19.5, 12, f'<div class="iso desk" style="left:700px;top:330px;box-shadow:{shadow("#16857f", 34)}">{desk_notes}</div>'
                          '<div class="pill count" style="left:760px;top:120px"><span id="words">0</span> words</div>'
                          '<div class="pill tag" style="left:330px;top:300px">context window</div>'),
    chapter("k6", 31.5, 2, "The Frozen Part"),
    scene("k7", 34.5, 16.5, f'<svg class="net" width="1920" height="1080">{net}</svg>'
                            '<div class="pill tag ice" style="left:1380px;top:110px">≈ 1 number per star<br>in the Milky Way</div>'),
    scene("k8", 51, 15, '<div class="bowl"><div class="water"></div>'
                        '<div class="fish"><div class="tail"></div><div class="body"><i></i></div></div>'
                        '<i class="bub b1"></i><i class="bub b2"></i><i class="bub b3"></i></div>'
                        '<div class="bubble who" style="left:1180px;top:250px">…who are you?</div>'),
    chapter("k9", 66, 3, "Writing It Down"),
    scene("k10", 69, 4, '<div class="tablet"><s></s><s></s><s style="width:55%"></s><s></s><s style="width:70%"></s><s></s></div>'),
    scene("k11", 73, 18, f'<div class="moon"></div>'
                         f'<div class="iso isle" style="left:700px;top:360px;box-shadow:{shadow("#4a2fa8", 40)}">'
                         f'<svg class="links" width="520" height="520">{isle_links}</svg>{isle_notes}</div>'
                         + blob("small", "left:880px;top:300px")
                         + '<div class="pill tag" style="left:1330px;top:640px">memory/</div>'),
    scene("k12", 91, 12, f'<div class="far"><div class="iso isle" style="left:700px;top:360px;box-shadow:{shadow("#4a2fa8", 40)}">'
                         f'<svg class="links" width="520" height="520">{isle_links}</svg>{isle_notes}</div>'
                         + blob("small", "left:880px;top:300px") + '</div>'),
    scene("k13", 103, 5, '<div class="title end">Koji<span>.</span></div><div class="pill sub">style: kurzgesagt · made with make-video</div>'),
])

CAPS = [  # start, duration, text (narration, one line per scene beat)
    (0.3, 3.0, "Every day, AIs have <b>billions</b> of conversations."),
    (3.3, 3.2, "And when each one ends, they <b>forget all of it.</b>"),
    (10.2, 3.0, "So what <b>is</b> an AI's memory?"),
    (13.2, 3.3, "And why does it disappear?"),
    (19.5, 4.0, "An AI thinks on a kind of desk: the <b>context window.</b>"),
    (23.5, 4.0, "It's big. About <b>two novels</b> of words fit on it."),
    (27.5, 4.0, "But when the chat ends, the desk is <b>wiped clean.</b>"),
    (34.5, 4.0, "Its real knowledge was set during <b>training.</b>"),
    (38.5, 4.5, "Hundreds of billions of numbers, <b>frozen in place.</b>"),
    (43.0, 4.0, "Roughly one for every star in our galaxy."),
    (47.0, 4.0, "A chat can <b>use</b> this part. It can't <b>change</b> it."),
    (51.0, 3.5, "But this is a problem."),
    (54.5, 4.0, "A helper that forgets you every night isn't a companion."),
    (58.5, 3.5, "It's a very smart <b>goldfish.</b>"),
    (62.0, 4.0, "Well… what if the memory lived <b>outside</b> the brain?"),
    (69.0, 4.0, "Humans hit the same wall. So we invented <b>writing.</b>"),
    (73.0, 4.0, "Koji writes its memory down: <b>one idea per note.</b>"),
    (77.0, 4.5, "Each night a <b>dream cycle</b> sorts the day, like sleep does for you."),
    (81.5, 4.5, "Next chat, it reads them back. The desk <b>starts full.</b>"),
    (86.0, 5.0, "It isn't a real brain. But it works, <b>today.</b>"),
    (91.0, 4.5, "Maybe memory was never just about the brain."),
    (95.5, 4.5, "It's about <b>what you choose to keep.</b>"),
]
caps = "\n".join(f'<div class="clip capw" data-start="{s}" data-duration="{d}" data-track-index="2"><div class="cap">{t}</div></div>' for s, d, t in CAPS)

drift = "\n".join(f'      tl.fromTo("#{i} .cam", {{ scale: 1 }}, {{ scale: 1.07, x: -30, duration: {d}, ease: "none" }}, {s});' for i, s, d in S if i != "k12")

html = f'''<!doctype html>
<html lang="en" data-resolution="landscape">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>
    <!--
      Kurzgesagt style sample · "Where do AI thoughts go?" · {DUR} s · silent · GENERATED by gen.py, edit that instead.
      Built from .claude/skills/video-style/styles/kurzgesagt.md. Beat sheet:
        0-6.5    1 big claim     billions of chats blink out
        6.5-10   2 title card    "Where Do AI Thoughts Go?" / memory in a nutshell
        10-16.5  3 question      "So what IS an AI's memory?"
        16.5-51  4-5 basics      ch.1 the desk (context window, two novels, wiped) · ch.2 the frozen part (weights, stars)
        51-66    6 twist         "But this is a problem." the smart goldfish · "Well… what if"
        66-91    8 best answer   ch.3 writing it down: tablet, note island, dream cycle, honest limit
        91-103   9 takeaway      pull back to a tiny island in space: "what you choose to keep"
        103-108  10 end card
      Every scene drifts (camera always moving); one caption per 3.5-4.5 s.
    -->
    <style>
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1920px; height: 1080px; overflow: hidden; background: #1b1145; }}
      #root {{ position: relative; width: 1920px; height: 1080px; overflow: hidden; font-family: "Montserrat", sans-serif; color: #fff; }}
      .clip {{ position: absolute; inset: 0; }}
      .cam {{ position: absolute; inset: 0; transform-origin: 50% 50%; }}
      #sky {{ background: radial-gradient(ellipse at 50% 110%, #4a2a9e 0%, #2b1d6b 40%, #1b1145 75%); }}
      #stars i, #motes i {{ position: absolute; border-radius: 50%; background: #fff; }}
      #motes i {{ background: rgba(140,220,255,.35); box-shadow: 0 0 14px rgba(140,220,255,.6); }}

      .cap {{ position: absolute; left: 50%; bottom: 64px; transform: translateX(-50%); white-space: nowrap; background: rgba(20,10,50,.72);
        padding: 16px 34px; border-radius: 40px; font-weight: 700; font-size: 46px; line-height: 1; }}
      .cap b {{ color: #ffd23f; font-weight: 800; }}
      .pill {{ position: absolute; border-radius: 40px; padding: 14px 30px; font: 800 40px/1.2 "Montserrat", sans-serif; text-align: center; }}
      .tag {{ background: #ff3ea5; box-shadow: 0 0 30px rgba(255,62,165,.5); }}
      .tag.ice {{ background: #3a8fe0; box-shadow: 0 0 30px rgba(62,224,255,.5); font-size: 34px; }}
      .count {{ background: #ffd23f; color: #2b1d6b; font-size: 64px; padding: 16px 40px; }}
      .sub {{ left: 50%; top: 700px; transform: translateX(-50%); background: #ff3ea5; font-size: 38px; white-space: nowrap; }}
      .title {{ position: absolute; left: 0; right: 0; top: 280px; text-align: center; font: 900 130px/1.05 "Montserrat", sans-serif;
        text-shadow: 0 0 40px rgba(62,224,255,.6); }}
      .title.end {{ top: 330px; font-size: 220px; }} .title.end span {{ color: #ff8a1f; }}
      .chap {{ position: absolute; left: 50%; top: 470px; transform: translateX(-50%); white-space: nowrap; display: flex; align-items: center; gap: 30px;
        font: 800 80px/1 "Montserrat", sans-serif; }}
      .chap .num {{ width: 120px; height: 120px; border-radius: 50%; background: #ff3ea5; display: flex; align-items: center; justify-content: center;
        box-shadow: 0 0 40px rgba(255,62,165,.6); }}

      .chats i {{ position: absolute; width: 22px; height: 22px; border-radius: 50%; box-shadow: 0 0 18px currentColor; }}

      .blob {{ position: absolute; width: 200px; height: 200px; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #ffc078, #f28c28 60%, #d4691a);
        box-shadow: 0 0 60px rgba(255,138,31,.55); }}
      .blob.small {{ transform: scale(.7); }}
      .blob .e {{ position: absolute; top: 58px; width: 54px; height: 64px; border-radius: 50%; background: #fff; }}
      .blob .e.l {{ left: 44px; }} .blob .e.r {{ right: 44px; }}
      .blob .e b {{ position: absolute; left: 16px; top: 20px; width: 26px; height: 30px; border-radius: 50%; background: #2b1d6b; }}
      .bubble {{ position: absolute; background: #fff; color: #2b1d6b; border-radius: 40px; padding: 18px 34px; font: 900 64px/1 "Montserrat", sans-serif; }}
      .bubble.who {{ font-size: 44px; font-weight: 800; }}

      .iso {{ position: absolute; width: 520px; height: 520px; border-radius: 30px; transform: rotateX(58deg) rotateZ(-45deg); }}
      .desk {{ background: linear-gradient(135deg, #5ff2e2, #2fd1c5); }}
      .isle {{ background: linear-gradient(135deg, #a58bff, #7b5cff); }}
      .note {{ position: absolute; width: 120px; height: 80px; border-radius: 12px; padding: 14px 12px; box-shadow: 0 0 22px rgba(255,255,255,.6); }}
      .note s {{ display: block; height: 9px; border-radius: 5px; background: #b9a8e8; margin-bottom: 9px; width: 85%; }}
      svg.links {{ position: absolute; left: 0; top: 0; }}
      svg.links line {{ stroke: #ffd23f; stroke-width: 6; stroke-linecap: round; filter: drop-shadow(0 0 6px #ffd23f); }}

      svg.net {{ position: absolute; left: 0; top: 0; }}
      svg.net line {{ stroke: #3ee0ff; stroke-width: 3; opacity: .7; }}
      svg.net circle {{ fill: #3ee0ff; filter: drop-shadow(0 0 10px #3ee0ff); }}

      .bowl {{ position: absolute; left: 700px; top: 200px; width: 520px; height: 520px; border-radius: 50%; border: 10px solid rgba(255,255,255,.45);
        overflow: hidden; background: rgba(62,224,255,.08); box-shadow: 0 0 60px rgba(62,224,255,.25); }}
      .water {{ position: absolute; left: 0; right: 0; top: 140px; bottom: 0; background: linear-gradient(#3ee0ff66, #2b9be0aa); }}
      .fish {{ position: absolute; left: 150px; top: 270px; width: 230px; height: 120px; }}
      .fish .body {{ position: absolute; left: 60px; top: 0; width: 170px; height: 110px; border-radius: 50%; background: radial-gradient(circle at 60% 35%, #ffb066, #ff8a1f 70%); }}
      .fish .body i {{ position: absolute; right: 30px; top: 30px; width: 30px; height: 30px; border-radius: 50%; background: #fff; box-shadow: inset -8px 0 0 6px #2b1d6b; }}
      .fish .tail {{ position: absolute; left: 0; top: 10px; border-right: 80px solid #ff3ea5; border-top: 45px solid transparent; border-bottom: 45px solid transparent; }}
      .bub {{ position: absolute; width: 22px; height: 22px; border-radius: 50%; border: 4px solid rgba(255,255,255,.7); }}
      .b1 {{ left: 400px; top: 300px; }} .b2 {{ left: 420px; top: 340px; width: 14px; height: 14px; }} .b3 {{ left: 390px; top: 380px; }}

      .tablet {{ position: absolute; left: 780px; top: 200px; width: 360px; height: 480px; border-radius: 30px; padding: 50px 40px;
        background: linear-gradient(160deg, #f0c48a, #c98a4b); box-shadow: 0 0 70px rgba(255,210,63,.45); transform: rotate(-6deg); }}
      .tablet s {{ display: block; height: 18px; border-radius: 9px; background: #8a5a2b; margin-bottom: 40px; }}
      .moon {{ position: absolute; left: 1500px; top: 110px; width: 150px; height: 150px; border-radius: 50%; background: #fff6d6;
        box-shadow: -40px 0 0 0 #2b1d6b inset, 0 0 60px rgba(255,246,214,.5); }}
      .far {{ position: absolute; inset: 0; transform-origin: 960px 520px; }}
      #black {{ background: #000; opacity: 0; }}
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="{DUR}" data-width="1920" data-height="1080">
      <div id="sky" class="clip" data-start="0" data-duration="{DUR}" data-track-index="0"><div id="stars">{stars}</div><div id="motes">{motes}</div></div>
{body}
{caps}
      <div id="black" class="clip" data-start="0" data-duration="{DUR}" data-track-index="3"></div>
    </div>
    <script>
      const tl = gsap.timeline({{ paused: true }});
      const pop = (sel, t, d = 0.6, to = 1) => tl.fromTo(sel, {{ scale: to * 0.3, opacity: 0 }}, {{ scale: to, opacity: 1, duration: d, ease: "back.out(1.6)" }}, t);
      const fade = (sel, t, d = 0.8) => tl.fromTo(sel, {{ opacity: 0 }}, {{ opacity: 1, duration: d, ease: "power1.out" }}, t);

      // camera drift on every scene; stars and motes breathe the whole film
{drift}
      tl.fromTo("#motes", {{ y: 0 }}, {{ y: -160, duration: {DUR}, ease: "none" }}, 0);
      tl.fromTo("#stars", {{ x: 0 }}, {{ x: -80, duration: {DUR}, ease: "none" }}, 0);

      // 1 claim: chats appear, then blink out
      tl.fromTo("#k1 .chats i", {{ scale: 0, opacity: 0 }}, {{ scale: 1, opacity: 1, duration: 0.4, stagger: 0.02, ease: "back.out(2)" }}, 0.2);
      tl.to("#k1 .chats i", {{ scale: 0, opacity: 0, duration: 0.3, stagger: 0.025 }}, 3.6);
      // 2 title
      pop("#k2 .title", 6.6, 0.8); fade("#k2 .sub", 7.4);
      // 3 question
      pop("#k3 .blob", 10.1); pop("#k3 .q", 11.0, 0.5);
      tl.to("#k3 .blob", {{ y: -18, duration: 0.6, yoyo: true, repeat: 7, ease: "sine.inOut" }}, 11.5);
      // chapters
      ["#k4", "#k6", "#k9"].forEach((c, i) => pop(c + " .chap", [16.6, 31.6, 66.1][i], 0.7));
      // 5 desk: notes slide on, count to two novels, wipe
      fade("#k5 .desk", 19.6, 0.6); fade("#k5 .tag", 20.6);
      tl.fromTo("#k5 .note", {{ opacity: 0, y: -90 }}, {{ opacity: 1, y: 0, duration: 0.5, stagger: 0.3, ease: "power2.out" }}, 20.2);
      fade("#k5 .count", 23.6, 0.4);
      const w = {{ v: 0 }};
      tl.fromTo(w, {{ v: 0 }}, {{ v: 150000, duration: 2.6, ease: "power2.out", onUpdate: () => {{ document.getElementById("words").textContent = Math.round(w.v).toLocaleString("en-US"); }} }}, 23.8);
      tl.to("#k5 .note", {{ x: 700, opacity: 0, duration: 0.6, stagger: 0.08, ease: "power2.in" }}, 28.4);
      tl.to("#k5 .count", {{ opacity: 0, duration: 0.4 }}, 28.4);
      // 7 frozen part: lines draw, nodes glow, then freeze ice-blue
      tl.fromTo("#k7 svg.net line", {{ opacity: 0 }}, {{ opacity: 0.7, duration: 0.3, stagger: 0.03 }}, 34.6);
      tl.fromTo("#k7 svg.net circle", {{ scale: 0, transformOrigin: "50% 50%" }}, {{ scale: 1, duration: 0.4, stagger: 0.03, ease: "back.out(2)" }}, 34.8);
      tl.to("#k7 svg.net circle", {{ fill: "#d6f3ff", duration: 1.2 }}, 39.5);
      tl.to("#k7 svg.net line", {{ stroke: "#9fd8ff", duration: 1.2 }}, 39.5);
      fade("#k7 .tag", 43.2);
      tl.to("#stars", {{ opacity: 1, scale: 1.04, duration: 2, yoyo: true, repeat: 1 }}, 43.0);
      // 8 goldfish
      fade("#k8 .bowl", 51.1);
      tl.fromTo("#k8 .fish", {{ x: -40 }}, {{ x: 120, duration: 3.5, yoyo: true, repeat: 3, ease: "sine.inOut" }}, 51.2);
      tl.fromTo("#k8 .bub", {{ y: 0, opacity: 1 }}, {{ y: -260, opacity: 0, duration: 2.2, stagger: 0.5, repeat: 5, ease: "none" }}, 51.5);
      pop("#k8 .who", 59.0, 0.5);
      tl.to("#k8 .who", {{ opacity: 0, duration: 0.4 }}, 62.0);
      tl.to("#k8 .bowl", {{ opacity: 0.25, duration: 1 }}, 62.2);
      // 10 writing
      pop("#k10 .tablet", 69.1, 0.7, 1);
      tl.fromTo("#k10 .tablet s", {{ scaleX: 0, transformOrigin: "left center" }}, {{ scaleX: 1, duration: 0.3, stagger: 0.25 }}, 69.8);
      // 11 note island
      fade("#k11 .isle", 73.1, 0.7);
      tl.fromTo("#k11 .note", {{ opacity: 0, y: -60 }}, {{ opacity: 1, y: 0, duration: 0.5, stagger: 0.35, ease: "power2.out" }}, 73.5);
      tl.fromTo("#k11 svg.links line", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.4, stagger: 0.25 }}, 75.6);
      pop("#k11 .blob", 74.0, 0.6, 0.7);
      fade("#k11 .moon", 77.2, 1.2);
      tl.fromTo("#k11 .note", {{ boxShadow: "0 0 22px rgba(255,255,255,.6)" }}, {{ boxShadow: "0 0 50px rgba(255,210,63,1)", duration: 0.4, stagger: 0.3, yoyo: true, repeat: 1 }}, 81.8);
      fade("#k11 .tag", 82.0);
      // 12 pull back: the island shrinks into a tiny light in space
      tl.fromTo("#k12 .far", {{ scale: 1 }}, {{ scale: 0.32, duration: 11, ease: "power2.inOut" }}, 91);
      // 13 end
      pop("#k13 .title", 103.1, 0.8); fade("#k13 .sub", 103.9);
      tl.to("#black", {{ opacity: 1, duration: 1.2, ease: "power1.in" }}, {DUR - 1.2});

      window.__timelines = window.__timelines || {{}};
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
'''
open("index.html", "w", encoding="utf-8").write(html)
print("wrote index.html", len(html), "bytes")
