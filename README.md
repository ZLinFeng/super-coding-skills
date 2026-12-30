# Super Coding Skills

一组面向 Codex 和 DeepSeek Harness（dsh）的中文编程助手技能。你可以单独用它们查代码、解释设计决策、初始化项目，也可以用 `explore` 澄清需求，交给 `propose` 拆成可验收的票，再用 `apply` 逐票实现和测试。

[安装到项目](#安装到项目) · [选择 Skill](#按需选择-skill) · [从需求到验收](#从需求到验收) · [运行条件](#运行条件) · [检查计划与运行测试](#检查计划与运行测试)

## 安装到项目

每个 Skill 都是一个以 `SKILL.md` 为入口的目录。有些技能会读取同级技能的说明或脚本，建议把它们放在一起。

在 macOS 或 Linux 上，先把本仓库克隆到目标项目之外。已有本地副本时可以跳过这一步。

```sh
git clone https://github.com/ZLinFeng/super-coding-skills.git "$HOME/src/super-coding-skills"
```

然后在**目标项目根目录**运行以下命令。把 `repo` 设为本地副本的绝对路径。示例为 Codex 创建链接，使用 dsh 时将 `dest` 改为 `.dsh/skills`。如果两个工具都用，分别执行一次。脚本会保留已有的同名文件、目录或链接。

```sh
repo="$HOME/src/super-coding-skills"
dest=".agents/skills"
mkdir -p "$dest"
for dir in "$repo"/*; do
  [ -f "$dir/SKILL.md" ] || continue
  target="$dest/${dir##*/}"
  if [ -e "$target" ] || [ -L "$target" ]; then
    printf '保留已有路径 %s\n' "$target"
    continue
  fi
  ln -s "$dir" "$target"
done
```

更新本地副本后，已有链接会指向更新后的内容。请避免把指向个人目录的链接提交到团队仓库。不方便创建链接时，也可以把各个 Skill 的完整目录复制到对应位置，保留 `references/`、`scripts/` 等子目录。

在目标项目中打开新会话，试着说「使用 in-your-own-words 复述我的目标。我想让财务按月下载报表，方便对账」。下文的 `$技能名` 是对话里的调用示例，也可以直接用自然语言指定技能。

## 按需选择 Skill

| 你想做什么 | Skill | 结果 |
| --- | --- | --- |
| 澄清需求，比较方案取舍 | [`explore`](explore/SKILL.md) | 通过只读讨论明确目标、边界和未决问题 |
| 核实代码行为或比较技术方案 | [`investigation`](investigation/SKILL.md) | 给出只读调查结论、出处和证据缺口 |
| 了解调用链、模块职责或代码放置位置 | [`how`](how/SKILL.md) | 沿着实际实现讲解系统如何工作 |
| 追溯设计动机或回归原因 | [`why`](why/SKILL.md) | 从提交和 PR 讨论中查找依据，区分记录与推断 |
| 把确定的需求写成实施计划 | [`propose`](propose/SKILL.md) | 生成提案、票据、任务清单，以及按需编写的规格和设计 |
| 实现一个任务、一张票或整个变更 | [`apply`](apply/SKILL.md) | 交付改动，在 `tasks.md` 中记录测试证据和进度 |
| 安排子代理实现、调查或评审 | [`subagents`](subagents/SKILL.md) | 明确读写范围、执行规范和结果核验方式 |
| 提取网站的设计规则 | [`copy-design`](copy-design/SKILL.md) | 从网址或已有采样生成 `DESIGN.md`，保留浏览器实测依据 |
| 初始化 TypeScript 全栈项目 | [`ts-template`](ts-template/SKILL.md) | 用 [固定模板](https://github.com/ZLinFeng/ts-template) 创建包含 Web、API、管理命令和共享包的 pnpm 工作区 |
| 确认助手理解了需求 | [`in-your-own-words`](in-your-own-words/SKILL.md) | 用自己的话复述用户目标和要解决的问题 |
| 润色已有文字 | [`unslop`](unslop/SKILL.md) | 保留原意和语气，删去套话与重复表达 |

## 从需求到验收

假设报表页已有月份筛选。财务人员希望下载全部可见记录留档，也希望只下载所选月份的记录对账。

### 1. 明确导出范围

> $explore 用户选了三月再点下载，应该导出三月的数据，还是导出全部？帮我梳理权限和筛选的边界。

`explore` 只读，结论留在对话里。假设讨论后决定保留两种下载方式，并且两种都要遵守现有的报表权限。

### 2. 生成并评审计划

> $propose 创建变更 add-report-export。报表页支持下载全部可见记录或当前月份的可见记录，格式为 CSV。无权查看的数据不能出现在文件里。

`propose` 把计划写到目标项目的 `super-coding/changes/add-report-export/`，交付后停下。先看 `proposal.md` 中的范围，再检查 `tickets/` 里的验收条件和 `tasks.md` 中的实施步骤。行为变化写入增量规格 `specs/`，需要提前权衡的技术决策写入 `design.md`。

一张票（Ticket）描述一个能独立验收的结果，票内的任务（Task）写清具体改动和验证方法。例如，当前用户能查看三月的 A 和四月的 B，无权查看三月的 C。

| 票据 | 前置票 | 从报表页下载后，实际打开 CSV 检查什么 |
| --- | --- | --- |
| 01 下载当前报表 | 无 | 全量文件恰好包含 A、B，含逗号、引号和换行的字段保持原值 |
| 02 下载筛选结果 | 01 | 选中三月后，筛选文件只有 A，全量文件仍有 A、B。两份文件都不含 C |

### 3. 指定实施范围

计划确认后，在目标项目的会话中选择一种请求。有多个变更时，把变更名放在 `$apply` 后面。

| 请求 | 执行范围 |
| --- | --- |
| `$apply add-report-export ticket 01` | 实现并验收第一张票，完成后停下 |
| `$apply task 2.1` | 前置票通过后，只做任务 2.1 及必要验证。若是本票末项，还要验收整票 |
| `$apply` | 优先续做一张已开始的可执行票，否则选择编号最小的可执行票 |
| `$apply all` | 持续逐票验收，直到全部完成或没有可继续的工作 |

在支持自定义名称的 dsh 中，实现任务的子代理依次命名为 `coder`、`coder-2` 等，只读调查或评审的子代理依次命名为 `viewer`、`viewer-2` 等。同一主代理下，两类名称分别计数。

### 4. 在 `tasks.md` 核对结果

- **每个任务单独验证。** 主代理为每个任务启动一个不继承对话历史的新 Worker。Worker 先读执行规范，再实现和测试。只有主代理可以更新任务清单，核对并写入证据后才勾选。
- **每张票都跑端到端测试（E2E）。** 主代理在最终实现上从真实入口操作，逐条核对验收条件并检查相关回归。全部通过后才能勾选末项，放行依赖这张票的后续工作。
- **界面 E2E 保留关键截图。** 在 `tasks.md` 的整票验收行点击链接即可查看。比如 `[E005]` 的报表页截图保存在 `super-coding/changes/add-report-export/screenshots/E005/download-all.png`。复验保留旧图。截图展示界面状态，CSV 内容仍要打开文件核对。纯 API 或 CLI 测试无需截图。
- **同一次运行只记录一次。** 首次用 `[E001]` 记录命令和结果，其他任务用 `@E001` 引用并说明各自的预期和实测。重跑使用新编号，保留失败记录。证据缺失或失效的任务需要复验。

完整示例见[两张票如何拆成五个任务](propose/references/vertical-slices.md)和[如何记录测试证据与复验结果](apply/references/report-export.md)。`apply` 不会自动提交、发布或归档。

## 运行条件

| 使用场景 | 需要准备 |
| --- | --- |
| `propose` 和 `apply` | Node.js 22.18+ 或 24+。规划脚本随仓库提供，可离线读取模板，无需安装额外依赖 |
| `apply` 实施 | 同级的 `propose` 和 `subagents`，以及目标项目的测试环境。如果编程助手无法启动不继承对话的子代理，实施会暂停 |
| `copy-design` 浏览器采集 | Node.js 20+、Playwright 和 Chromium。首次校验 `DESIGN.md` 时可能需要从 npm 获取校验器 |
| `ts-template` 初始化 | Node.js 24.15.0+、pnpm 11.20.0、Git，以及访问 GitHub 和 npm 的网络连接。详见[安装说明](ts-template/README.md) |

## 检查计划与运行测试

在**目标项目根目录**可以直接查看变更、校验计划。以下命令沿用上面的 Codex 安装路径和示例变更名。

```sh
node .agents/skills/propose/references/propose.ts list
node .agents/skills/propose/references/propose.ts validate add-report-export
```

`validate` 检查规划文件的结构、票据依赖和任务分组。实际功能是否通过验收，要看 `tasks.md` 中对应版本的测试证据。

在**本仓库根目录**运行以下命令，分别测试规划与截图保存脚本、设计采集工具。后者的浏览器用例需要 Playwright 和 Chromium。

```sh
node --test propose/references/propose.test.ts apply/scripts/save-screenshot.test.mjs
node --test --test-concurrency=3 copy-design/scripts/*.test.mjs
```
