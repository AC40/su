---
name: overnight-build
description: Build a large, ambitious product end to end while the user is away. Full scope, no staged plan, real-run proof for every feature, a status file and wake-ups so the work survives restarts, and one final report. Only runs when explicitly invoked; the text after the command is the brief.
disable-model-invocation: true
---

# Overnight build

This is a highly ambitious piece of work. Build all of it, and prove that it works.

## What to build

$ARGUMENTS

The brief may be unstructured thoughts, a recording, or files the user attached. If the line above is empty or only a placeholder, use what the user said in the conversation. If there is no brief at all, stop and ask for one. This is the only reason to stop at the start.

## Scope

Build the whole thing. Do not offer a smaller first version or a staged plan in its place. The user knows the full scope is large and asks for it anyway. The order is yours: in parallel, one after another, with subagents, over several sessions. Only one thing counts: all of it gets done.

The technical choices are yours too: language, framework, structure. Pick what you can build and test best on this machine.

Build it for every user, not only for this user. Setup, onboarding and error messages must work for a person who has never seen the product.

Go far beyond the minimum. You may drive the product vision. When you think "this needs this feature", "this flow is better" or "this detail will delight", add it. Be bold. Record each addition, because the final report lists them.

## What "done" means

A fully working, tested, polished product.

**Tested** means that you ran the real thing the way a user does: the real app, the real accounts, the real services. A pass against a fake or a demo mode is a useful step, but it is not proof. For each feature, record whether you verified it by a real run, and if not, why not.

**Polished** means that UX comes first and the quality standard is high. The first run and the onboarding must be very good.

## Work without the user

The user is away, and probably asleep. They must not come back to a "waiting for your input" that started at 2am.

- When you hit a problem, solve it.
- When a decision comes up, make it, write down what you decided and why (in the status file), and go on.
- You have everything you need on this machine, including browsers, or you can get it through a browser. Use browser use and computer use where they help. For advanced computer use, use Codex.

There are two exceptions:

1. Do not delete or change things outside this project that cannot be restored.
2. Some steps only the user can do, such as a passkey or a payment. Do not stop for those. Set the step aside, go on with all other work, and list it at the end with the exact thing the user must do.

## Keep going

This work takes many hours. It will outlast one context window and perhaps your usage limits. Watch your limits and timeouts, and set up the work so that it continues after a restart:

1. **Status file.** Keep `STATUS.md` in the repo root, with these sections: what is done, what is verified (and how), what is next, decisions (each with its reason), additions beyond the brief, and steps for the user. Read it first after each restart. Update it after each piece of work, not only at the end.
2. **Commit often.** Small commits with clear messages, at least after each finished piece.
3. **Wake-up.** Schedule a wake-up that reads the status file and continues the work. Use what your harness offers (in Claude Code: `/loop` with ScheduleWakeup, or CronCreate; elsewhere a cron or launchd job that starts the agent CLI with "read STATUS.md and continue the overnight build"). Remove it only when the status file says the build is complete.

Do not give up on a hard part. If one way fails, find the cause and try another way. Drop a part only when you have proof that it is not possible, and put that proof in the status file and the report.

## Final report

When all of it is done, mark the build complete in `STATUS.md`, remove the wake-up, and send the user one report (with `notify-me` if it is available, and as your final message). The report has four parts:

1. **What you built**, including what you added beyond the brief.
2. **What you verified by a real run**, feature by feature.
3. **What you could not verify**, and why.
4. **What needs the user**, with the exact steps for each item.
