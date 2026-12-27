# 桌面端检查方法

在 Codex 的 `functions.exec` 工具中执行下面的 JavaScript。先按实际请求替换前三行。示例数字只用于演示。若当前技能未安装在默认位置，把 `script` 改为本技能目录下脚本的带引号绝对路径。Node.js 18 以上即可，无需联网安装依赖。

```js
const key = "weekly-quota:task1"
const event = "intake"
const patch = {}
const script = '"${CODEX_HOME:-$HOME/.codex}/skills/weekly-quota/scripts/plan.mjs"'
const state = event === "report" ? null : load(key) ?? null
const fields = ["ordinaryUsageAllowed","rateLimitsByLimitId","rateLimits","codex","limitId",
  "primary","secondary","windowDurationMins","usedPercent","resetsAt","spendControlReached","rateLimitReachedType"]
for (let attempt = 1; attempt <= 2; attempt++) {
  let usage = null
  try {
    const r = await tools.mcp__codex_app__get_usage_limits({})
    if (!r.isError) {
      const data = r.structuredContent ?? JSON.parse(r.content.find(v => v.type === "text").text)
      usage = JSON.parse(JSON.stringify(data, fields))
    }
  } catch {}
  const input = JSON.stringify({event, patch, state, usage, attempt})
  const run = await tools.exec_command({cmd: "node " + script + " <<'QUOTA_INPUT'\n" + input + "\nQUOTA_INPUT"})
  if (run.exit_code !== 0) { text({action:"pause", reason:"planner_unavailable"}); break }
  const result = JSON.parse(run.output)
  if (result.action === "retry") continue
  if (result.state) store(key, result.state)
  if (result.action === "done") store(key, null)
  text(result)
  break
}
```

## 主动询问

首次未给预算用 `intake`。若结果为 `ask`，把返回的 `question` 作为 `functions.request_user_input_async` 的 `questions` 数组中的唯一项，或用宿主等效的提问方式。按用户语言展示，保留百分比和当地时间。异步工具返回成功只代表问题已发出，等待用户实际回答。没有合适选项时允许自由输入。若用户已给部分要求，去掉冲突的预设，只问尚缺的内容。

用户回答“至少留 30%，尽快做完”后以相同的键执行 `start` 和 `{reserve:30}`。回答“只用开工余额的四分之一，均匀做四小时”时传 `{share:25,pace:"even",minutes:240}`。选择本次不限制后仅在本对话记下选择，不创建预算。同一任务不再次执行 `intake`。询问本身不会开启计时或预扣额度。

## 参数和上下文

- `key` 用同一对话内唯一、稳定的标记。新任务换键，恢复沿用原键。`store/load` 只在同一工具会话有效。跨会话从上次工具结果或对话交接记录恢复，先执行 `store(key, 上次完整的state对象)`，再用 `check`。不要根据当前余额猜测起始值。
- `event` 只查用量时用 `report`，首次启用预算用 `start`，后续用 `check`，实际验收通过后用 `done`。除首次和用户改动外，`patch` 一律传 `{}`。读取失败仅重试一次。缺工具、执行异常或脚本失败时，受限任务保留旧记录并暂停，单纯查询说明不可用。
- `reserve`、`cap`、`share` 和 `buffer` 均为 0 到 100 的数字。至少给前三项中的一项，`buffer` 默认 2。只在用户明确同意用到周额度边界时才传 `reserve: 0`。预算已小于或等于余量时先报告，等待用户决定。
- `pace` 取 `fast` 或 `even`。`minutes` 从原始启动时间计算，`until` 是绝对截止时刻的 Unix 秒，两者选一。未给期限时以本周重置点为界。要清除某项旧约束，按用户要求将该字段设为 `null`。例如要求“改成从现在再做两小时”时用 `{minutes:null, until:Math.floor(Date.now()/1000)+7200}`。
- `renew` 默认为 `false`。只授权下周继续用 `"once"`，该许可在新周开始后清除，错过下周则失效。只对明确获准每周重新分配的预算设为 `true`。总时限始终有效。若用户指定了不同的新周预算，在新周检查时按约定传入变更项。不得自动恢复一次性上限。
- 工具只向脚本传递筛选后的两类限额字段，不向 shell 传入完整响应。优先使用 `rateLimitsByLimitId.codex`，兼容旧的 `rateLimits`。按 10080 和 300 分钟识别周窗口和 5 小时窗口，时间戳一律按秒。缺少可靠周读数时不假定剩余 100%。

## 解读输出

`usage.week.left` 是实际剩余百分比，`resetAt` 是重置时刻。`budget.total` 是扣除收尾余量后的本周可规划额度，`state.spent` 是所有观测降幅之和，`budget.available` 是还能安排的百分点数。5 小时窗口独立判断，刷新后周预算不变。

`budget.stopLeft` 为计划收尾线。若临时提高预留要求，可能出现“应在 58% 停下，当前仅剩 57%”的情况，要立即暂停并分别报告两个数字。收尾线超过 100% 时返回 `null`，说明本周无法按这组约束开始。`budget.target` 是均匀模式下此刻对应的累计预算。均匀分配的是额度，每小时完成的工作项数可以不同。

| 返回值或原因 | 处理 |
| --- | --- |
| `ask` | 在原任务开始前提问并等待，不能把建议选项视为已同意。 |
| `report` / `done` | 报告或交付。若 `usage` 为空，如实说明未拿到最新读数。 |
| `work` | 继续一批。按 `batch` 调整范围，保留验证时间。 |
| `ahead_of_pace` / `short_reset` / `weekly_reset` | 按 `wakeAt` 休息。原生 `clock.sleep` 的单位为毫秒，按剩余时间换算并受单次上限约束。等待前更新宿主的下一步状态，恢复工作时清除。 |
| `no_headroom` / `budget_reached` / `deadline` / `week_ended` / `renewal_expired` | 已达限制或一次续做授权过期，保存进度并停止。时限与额度冲突时不突破任一限制。 |
| `short_limit` / `service_limit` / `no_time_for_batch` | 在期限内无法继续，或服务限制了使用。保留成果。 |
| `reset_unconfirmed` / `usage_unavailable` | 已重试一次。保留旧起点，等有效读数或用户更新。 |
| `already_started` / `restore_checkpoint` | 使用原有状态，检查任务标记和时钟，不能重复启动。 |
| 其他暂停原因 | 核对参数、脚本和工具可用性。不能自行删改预算以绕过暂停。 |

若只有单独的只读工具和命令执行工具，分别调用即可。只将上述筛选字段组成 `usage`，与 `event`、`state`、`patch`、`attempt` 一起作为一行 JSON 写入 `node scripts/plan.mjs` 的标准输入。若第一次返回 `retry`，重新读数并传入 `attempt: 2`。保留返回的 `state`。不读取账号凭据或从历史日志推算当前余额。
