# Codex Weekly Quota

[简体中文](README.md) · [Skill](weekly-quota/SKILL.md) · [Planner](weekly-quota/scripts/plan.mjs) · [Tests](weekly-quota.test.mjs)

Ask for a weekly usage budget before a Codex task starts in Persistent mode. The skill adjusts batch size, waits when usage runs ahead of schedule, and saves progress when it reaches the planned stopping point. The skill instructions and built-in prompts are written in Chinese. Codex can present the question in the language of your task.

## Quick start

Use a Codex desktop environment with read-only usage limits and Node.js 18 or newer. The desktop example uses a POSIX shell. Download the repository ZIP, extract it, and run these commands from the directory containing `setup.mjs`.

```sh
node setup.mjs install
node setup.mjs enable
```

The first command installs the skill under `$CODEX_HOME/skills` (default `~/.codex/skills`). It refuses to overwrite an existing installation. The second adds a marked section to the user-level `AGENTS.md`. It leaves an active `AGENTS.override.md` untouched. Skip the second command for manual use, or run `node setup.mjs disable` to remove only the automatic rule.

Start a fresh chat, enable [Persistent mode](https://learn.chatgpt.com/docs/long-running-work), then send a task. The prompt occurs when Codex receives the task, not when the toggle is clicked. If the host does not signal the mode, or [global instructions](https://learn.chatgpt.com/docs/agent-configuration/agents-md) are unavailable, invoke `$weekly-quota` directly.

> $weekly-quota Fix the failing tests. Leave at least 20% of the weekly allowance and spread the available budget over four hours.

With 62% remaining, a 20% reserve and the default two-point buffer leave 40 percentage points for planned work. If the account uses 14 points in the first hour, the planner suggests waiting 24 minutes before rechecking. Verified work ends early. The skill does not spend the rest of the budget for its own sake.

## Limits and privacy

- A cap of 10% of the weekly total differs from 10% of the remaining allowance. The tightest constraint wins and the buffer applies once.
- Usage is account-wide. Concurrent tasks and delayed readings make a precise per-task cutoff impossible. The planner counts observed decreases conservatively.
- No background service or API key is required. The [desktop example](weekly-quota/references/desktop.md) filters account metadata before running the local planner. A budgeted task pauses if reliable data is unavailable after one retry.
- Automatic prompts rely on Codex following the rule. Waiting requires an active host. Weekly renewal requires explicit authorization. The skill does not purchase credits or apply bonus resets.

## Offline tests

```sh
node --test weekly-quota.test.mjs
```

Tests use synthetic readings and a temporary Codex home. There are no third-party runtime dependencies.
