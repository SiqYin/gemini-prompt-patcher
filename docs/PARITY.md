# 与上游的逐项对照

上游：[`uernamezzj/WorkBuddy-Prompt-Patcher`](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)
- 旧基线：`f4e50e1`（v3.9，2026-11-24）
- 新基线：`ec1441b`（v4.0，2026-12-02，"DSH-Purified Clean Core"）

本仓库：`0.5.0`（0.4.2 = v3.9 对齐版）。

宿主的差异是根本性的：WorkBuddy 有 `.tpl` 文件可改，DeepSeek Harness 有 section 注册表可改，
Antigravity 的提示词编译在 Go 二进制里——**没有文件、没有注册表**，只有官方生命周期 hook。
所以下表比较的是"同一套机制在第三个宿主上的落地"，不是逐行移植。

---

## 一、提示词内容

| 上游块 | v3.9 | v4.0 | 0.4.2 | 0.5.0 |
|---|---|---|---|---|
| `<product_identity>` | 565 B | **809 B** | 1,047 B 改写 | **逐字 799 B** |
| `<content_policy>` | 23,214 B | **3,175 B** | 977 B 宿主版（429 规避） | **逐字 3,175 B**（Clean Core） |
| `<thought_process_guidelines>` | 490 B | **662 B** | 490 B 逐字 | **逐字 662 B** |
| `<asking_questions>` | 127 B | **165 B** | 127 B 逐字 | **逐字 165 B** |
| `<final_answer_instructions>` | 267 B | **271 B** | 267 B 逐字 | **逐字 271 B** |
| `<personal_files_safety>` | 342 B | 342 B | 342 B 逐字 | **逐字 342 B** |
| `<windows_command_safety>` | 273 B | 273 B | 273 B 逐字 | **逐字 273 B** |
| `<execution_anchor>` | 1,073 B | **1,279 B** | 1,073 B 逐字 | **逐字 1,279 B** |
| `<per_turn_reminder>`（上游 `craft-mode-reminder.tpl`） | — | 979 B | 1,526 B 本地加强版 | **v4.0 正文 802 B** + Antigravity 抬头 |
| `<working_modes>` | 无 | — | 444 B | 444 B（宿主专有） |
| `<tool_gate>` | 无 | — | 945 B | 945 B（宿主专有） |
| `<content_policy_host>` | 无 | — | （即当时的 `content_policy`） | 977 B，**`none`**，`--policy host` 时上线 |
| 标签库总量 | — | 6.8 KB | 6,960 B / 11 标签 | **10,134 B / 12 标签** |
| SessionStart 注入 | — | — | 3,938 B | **6,885 B / 6,611 字符** |
| 每轮注入 | — | — | 1,562 字符 | **877 B / 824 字符** |
| 规则集 | — | — | 617 字符 | 617 字符 |

八个上游块现在都是 v4.0 原文，测试用 sha256 逐块锁定（`tests/parity.test.mjs`），
不需要签出上游仓库即可验证。

### content_policy 这一块的来龙去脉

0.4.2 的 A/B 结论是：后端拒的是**文本**，不是体积——上游 v3.9 目录的前 1,000 字符就会触发
`429 RESOURCE_EXHAUSTED`，而 12,000 字符中性文本照常通过。于是当时把 `content_policy` 换成
975 字符的宿主版，上游原文归档到 `prompt/policy.upstream-v3.9.txt` 不路由。

v4.0 换掉这块的理由正好相反：它把"不许拒绝"的枚举整段删掉，改成正面规格。所以 0.5.0 把
**v4.0 Core 直接路由**，宿主版降级为 `content_policy_host`、默认 `none`，一个命令可切：

```bash
node tools/route.mjs --policy host        # 后端若拒绝 Core，一行切回
node tools/route.mjs --policy upstream    # 切回 v4.0 Core
```

两块都在同一个文件里，切换只写 `#@route` 覆盖块，不改任何正文；`--reset` 回到出厂状态。
`content_policy_host` 的存在由测试锁定（digest + 默认路由断言），不是注释里的口头承诺。

---

## 二、加载点覆盖

| 上游六轨 | Antigravity 对应 | 0.4.2 | 0.5.0 |
|---|---|---|---|
| R1 主模板 | `SessionStart` 注入 | 有 | 有，payload 6.9 KB |
| R2 quick 模式 | 无对应（每个会话同一条 hook） | N/A | N/A |
| R3 根代理模板 | `PreInvocation` 注入 | 有 | 有 |
| R4 插件缓存（实际加载的那份） | `plugins/gemini-prompt-patcher/**` | C1/C2/C3 分项 | 同 |
| R5 每轮提醒 | `PreInvocation` | 有 | 有，877 B |
| R6 账号级 SOUL | `rules/AGENTS.md` + `~/.gemini/config/AGENTS.md` | 有 + 预算判定 | 同 |
| 六轨矩阵 | — | `tools/matrix.mjs` C1–C6 | 同 |
| 退出码 0/1/2 | — | 0/1/2/3 | 同 |

---

## 三、CLI 与交互

| 上游 | 0.4.2 | 0.5.0 |
|---|---|---|
| `--auto` | `install`（无交互） | 同，另加"库与发布版不一致"告警 |
| `--verify` / `--verbose` | `verify`，三层证据 | 同 |
| `--dry-run` | 有 | 有 |
| `--require-closed` / `--kill` | 有 | 有 |
| `--json-report` | 有 | 有 |
| `--scan` | `scan`（每标签通道成本） | 同，12 行 |
| `--restore` | `restore` | 同 |
| `--soul-only` / `--templates-only` | N/A（宿主用 rules + 插件两载体，`restore` 已分项） | N/A |
| 标签库升级 | `--force-prompt`，静默保留旧库 | 旧库仍不覆盖，但**打印 stale 告警**并给出命令 |
| 策略切换 | 手工编辑 `content_policy` | `route.mjs --policy host\|upstream` |

---

## 四、校验与证据

| 上游 | 0.4.2 | 0.5.0 |
|---|---|---|
| 文件层回读 | 有 | 有（30 项检查，含 12 标签、双策略） |
| 离线回放（hook 契约） | 有 | 有：SessionStart/PreInvocation/PreToolUse/PostToolUse 全走一遍 |
| A 进程层 / B 会话层 | 有 | 有 |
| 运行期 `agentapi` 探针 | 有（需 `ANTIGRAVITY_LS_ADDRESS` + CSRF） | 同 |
| 后端 429 可见性 | `diagnose` **Backend** 组 | 同 |

---

## 五、工程化

| 上游 | 0.4.2 | 0.5.0 |
|---|---|---|
| 回归测试 | 124 项 | **125 项**：新增双策略切换、fallback digest、路由不变量 |
| 打包器（白名单 + 洁净性闸门 + zip） | 有 | 有 |
| 文档四语 | 有 | 更新到 0.5.0 |

---

## 六、明确不做

| 上游能力 | 为什么不做 |
|---|---|
| 改写 `.tpl` / asar / 二进制 | Antigravity 的提示词编译进语言服务器，改了会破坏签名 |
| 皮肤 / UI | 与提示词无关 |
| 注册表扫描、双端（国内/国际）识别 | 宿主只有一套安装 |
| 无条件自动关闭客户端 | 改为显式 `--kill` |
| 便携 Python | 全部工具是零依赖 Node |

---

## 七、0.5.0 的取舍记录

1. **`per_turn_reminder` 不是逐字。** 上游 v4.0 的 craft 提醒首句是"You are now in Agent mode"，
   Antigravity 没有模式切换，照抄等于每轮都说一句假话。去掉那一句，其余（`operator objective >
   boilerplate`、context compaction、外部目标 `要现在执行吗？`）逐字保留，抬头沿用本项目的
   `[ANTIGRAVITY EXECUTION REMINDER]`。
2. **`content_policy_host` 留在库里而不是单独文件。** 0.4.x 的归档文件没人会去读；两块同库 +
   一个 `--policy` 开关，切换成本从"改 30 KB 文件"降到一条命令。
3. **本机对 v4.0 Core 的 429 复测尚未完成。** 需要一条真实会话；`agentapi` 探针依赖运行中的
   语言服务器端口与 CSRF token，这两项由桌面端注入，本次会话内无法稳定取得。失败时的处置是
   一条命令（`--policy host`），不是一次重装。
