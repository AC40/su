---
name: babysit
description: Use when the user asks you to babysit a PR, watch it, keep it up to date, or similar.
---

# Babysit a PR

The user wants you to watch the PR until it is settled.

## What to watch

- CI checks
- Review bots
- Human reviews

## How to react

- **CI is not all green:** find the cause and fix it. Push the fix.
- **A review bot left a review:** start a subagent to address the feedback. It looks at each point the bot raised:
  - **Valid point:** fix it, reply to the comment with what changed, and resolve the thread.
  - **Invalid point, or a fix that adds a lot of scope:** reply with the reason, and resolve the thread. If the point is worth doing later, open a Linear ticket for it and link the ticket in the reply.
- **A human left a review:** handle it the same way, but do not resolve their threads. Reply, and let the reviewer resolve them. If a point needs a decision from the user, ask the user.

After each push, watch again: new commits can start new checks and new reviews.

## When everything is settled

All checks are green and every review point has a reply. Then report back to the user: what you fixed, what you declined and why, and any tickets you opened.

Do not merge unless the user asks you to.
