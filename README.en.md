# Codex Weekly Quota

[简体中文](README.md) · [Skills.sh](https://www.skills.sh/lanleyuan6/codex-weekly-quota/weekly-quota) · [Skill](weekly-quota/SKILL.md) · [Planner](weekly-quota/scripts/plan.mjs) · [Tests](weekly-quota.test.mjs)

Ask for a weekly usage budget before a Codex task starts in Persistent mode. The skill adjusts batch size, waits when usage runs ahead of schedule, and saves progress when it reaches the planned stopping point. The skill instructions and built-in prompts are written in Chinese. Codex can present the question in the language of your task.

## Quick start

Use a Codex desktop environment that can read weekly usage limits. Choose one installation method.

### One command for the current project

From the project directory, run the [Skills.sh](https://www.skills.sh/lanleyuan6/codex-weekly-quota/weekly-quota) CLI with Node.js 22.20 or newer and npx.

```sh
npx --yes skills@1.12.2 add LanLeYuan6/codex-weekly-quota --skill weekly-quota -a codex -y
```

Reopen the project and try `$weekly-quota Show my remaining weekly allowance and reset time` in a new chat. This project install leaves automatic prompts off.

### Automatic prompts across projects

Run this in an empty directory using Git, Node.js 18 or newer and a shell with `&&` support. The installer adds the skill and a [startup rule](setup.mjs) to your user-level Codex configuration.

```sh
git clone https://github.com/LanLeYuan6/codex-weekly-quota.git && cd codex-weekly-quota && node setup.mjs install && node setup.mjs enable
```

Open a new chat, turn on Persistent mode and send a task. If you already used the repository installer, run only `node setup.mjs enable` from the repository.

## 24-second demo

See how Codex paces four hours of work with a 20% reserve. The video uses simulated readings and Chinese captions. [Open the MP4](https://github.com/user-attachments/assets/6229d516-e9a9-4275-ab66-e2f12b38f218)

https://github.com/user-attachments/assets/6229d516-e9a9-4275-ab66-e2f12b38f218

## ZIP installation and settings

For installation without Git, download and extract the repository ZIP. Run the following from the directory containing `setup.mjs` with Node.js 18 or newer.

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
