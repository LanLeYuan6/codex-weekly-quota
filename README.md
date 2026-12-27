# Codex Weekly Quota｜持续任务周额度管理与自动调速

[English](README.en.md) · [Skills.sh](https://www.skills.sh/lanleyuan6/codex-weekly-quota/weekly-quota) · [技能说明](weekly-quota/SKILL.md) · [预算计算](weekly-quota/scripts/plan.mjs) · [测试](weekly-quota.test.mjs)

在 Codex 持续任务开始时查看周额度，先问你这次打算用多少，再决定每批做多少、什么时候休息，以及何时保留进度并停下。

## 一键安装

需要能读取周额度的 Codex 桌面端。下面两种方式任选一种。

### 当前项目手动调用

在项目目录使用 [Skills.sh](https://www.skills.sh/lanleyuan6/codex-weekly-quota/weekly-quota) 的 CLI 安装，需要 Node.js 22.20 或以上版本和 npx。

```sh
npx --yes skills@1.12.2 add LanLeYuan6/codex-weekly-quota --skill weekly-quota -a codex -y
```

重新打开项目，在新对话里试试 `$weekly-quota 查看本周余额和重置时间`。此命令只安装到当前项目，不启用跨项目自动提问。

### 自动提问

想让每个项目的新持续任务都先问预算，可以在空目录用下面这条命令。需要 Git、Node.js 18 或以上版本和支持 `&&` 的终端。它会安装用户级技能，并在用户级 `AGENTS.md` 加入[启动规则](setup.mjs)。

```sh
git clone https://github.com/LanLeYuan6/codex-weekly-quota.git && cd codex-weekly-quota && node setup.mjs install && node setup.mjs enable
```

新开对话，开启 **∞ 持续模式**，发出第一条任务消息。若已给出预算，会直接按要求推进。已用仓库脚本安装的用户只需在仓库目录运行 `node setup.mjs enable`。其他安装方式和关闭方法见[安装说明](#安装)。

## 24 秒演示

给明天留 20%，让 Codex 在 4 小时内均匀推进。视频使用模拟读数。[单独打开 MP4](https://github.com/user-attachments/assets/6229d516-e9a9-4275-ab66-e2f12b38f218)

https://github.com/user-attachments/assets/6229d516-e9a9-4275-ab66-e2f12b38f218

> **一次典型的开工对话**（模拟数据）
>
> **你**　把失败的测试逐个修好，优先解决登录问题。  
> **Codex**　账号本周剩余 62%，还有两天重置。这次要预留多少，或者最多用多少？  
> **你**　至少留 20%，接下来 4 小时均匀推进。  
> **Codex**　扣除 2 个百分点的收尾余量，可规划 40 个百分点。先修一个登录问题并验证，完成后再看用量。

如果一小时后只剩 48%，账号已消耗 14 个百分点，比计划多了 4 个。按每小时 10 个百分点计算，Codex 会建议休息 24 分钟后重新检查。任务提前通过验收就结束。

## 安装

如果不使用 Git，也可以下载 ZIP 后安装用户级技能。仓库内的安装脚本需要 Node.js 18 或更高版本，无第三方运行依赖。桌面端调用示例使用 macOS 或 Linux 的 shell。

1. 从 GitHub 的 **Code → Download ZIP** 下载并解压，或将仓库克隆到本机。
2. 在包含 `setup.mjs` 的目录运行以下命令。

```sh
node setup.mjs install
node setup.mjs enable
```

`install` 把技能复制到 `$CODEX_HOME/skills/weekly-quota`。未设置 `CODEX_HOME` 时使用 `~/.codex`。已存在同名目录时，安装程序会停止，便于你先核对或备份原版本。只想手动点名时可以跳过 `enable`。

`enable` 在用户级 `AGENTS.md` 中加入一段带标记的[启动规则](setup.mjs)，适用于各项目。它保留原有文字，不修改模型、付费设置或 `config.toml`。启用后新开一个对话，打开 **∞ 持续模式**，发送第一条任务消息。只要宿主明确标记了持续模式，且规则被加载，就会要求 Codex 在实际工作前检查额度。单击按钮时不会弹窗。

若用户级 `AGENTS.override.md` 正在生效，安装程序会保留原样并提示冲突。新对话没有自动提问时，可直接输入 `$weekly-quota` 并说明任务。参见 [Codex 的指令加载顺序](https://learn.chatgpt.com/docs/agent-configuration/agents-md) 与 [持续模式说明](https://learn.chatgpt.com/docs/long-running-work)。

关闭自动提问并保留手动调用功能，只需运行以下命令。

```sh
node setup.mjs disable
```

## 用自然语言设定预算

| 你的要求 | 执行方式 |
| --- | --- |
| 至少给我留 30%，尽快做完 | 默认在剩余 32% 时收尾。 |
| 本任务最多用周总额的 10% | 从任务启动时算起，默认安排最多 8 个百分点。 |
| 只用当前余额的四分之一 | 若开始时剩余 60%，预算为 15 个百分点，其中 2 个用于收尾。 |
| 改成至少留 50%，其他不变 | 保留原始起点与已计用量，立即重算。 |
| 下周只继续一次 | 在授权范围内确认新周读数后恢复，下一次周重置时停止。 |
| 本次不限额 | 跳过额外预算。平台原有限制仍生效。 |

多项约束同时存在时采用最紧的一项，收尾余量只扣一次。可以要求改变余量。已给出明确预算、已选择不限额或正在续做时，不重复询问。

## 工作原理与边界

- [桌面调用示例](weekly-quota/references/desktop.md)只将所需的额度字段交给本地脚本。按 10,080 分钟识别周窗口，若有 5 小时窗口也会单独检查。参见 [Codex 的限额数据结构](https://learn.chatgpt.com/docs/app-server#6-rate-limits-chatgpt)。
- 账号余额可能由多个会话共享。脚本保守累计观测到的下降，不能精确归因到单个任务。读数延迟或单批消耗可能使余额越过计划收尾线。
- 工作节奏由批次大小与宿主的休息功能控制。自动提问取决于模型遵循规则。没有后台监听进程，应用关闭或会话失效时不保证自动恢复。
- 读取失败会重试一次。受预算约束的工作在读数不可靠时暂停。技能不会购买额度、使用额外重置机会或自行创建定时任务。

## 本地验证

```sh
node --test weekly-quota.test.mjs
```

测试使用模拟读数、模拟时钟和临时的 Codex 目录，覆盖首次提问、跳过重复询问、预算计算、并发消耗、额度重置和启动规则的启停。无需登录，也不会消耗你的周额度。
