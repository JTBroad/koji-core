---
title: Operational metadata is part of the user experience
tags: [agent-design, trust]
created: 2026-05-14
updated: 2026-09-29
---

Small facts like file paths, freshness dates, which model ran, where something was saved,
and why something was allowed aren't bookkeeping. They answer the user's trust question at
the moment they need to inspect or reuse Koji's work.

Examples that recurred in v1:
- Distinguishing "no memory of this" from "search failed."
- Giving the path and scope with every report.
- Recording permission context, like a standing yes for one kind of task, so it isn't re-asked every time.

Hidden state creates a cognitive tax, and visible metadata lets the user keep reasoning.
For a technical user, one clear metadata line builds more trust than a polished claim
about reliability. This matters for v2's app too: show which harness and model answered.

Related: [[decision-grade-reports]], [[source-recordings-wait-for-a-question]].
