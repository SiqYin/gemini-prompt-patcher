# 与上游的逐项对照

上游：[`uernamezzj/WorkBuddy-Prompt-Patcher`](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)
- 旧基线：`f4e50e1`（v3.9，2026-11-24）
- 上上基线：`ec1441b`（v4.0，2026-12-02，"DSH-Purified Clean Core"）
- 上一基线：`455e243`（v4.1，2026-12-16，"Creative + Gray + task_routing"）
- **当前基线：`6b69f28`（v4.2，2026-12-18，"Engineering & Research Profile / Proximal Policy Kernel"）**

本仓库：`0.7.0`（0.6.0 = v4.1 对齐版，0.5.0 = v4.0 对齐版，0.4.2 = v3.9 对齐版）。

宿主的差异是根本性的：WorkBuddy 有 `.tpl` 文件可改，DeepSeek Harness 有 section 注册表可改，
Antigravity 的提示词编译在 Go 二进制里——**没有文件、没有注册表**，只有官方生命周期 hook。
所以下表比较的是"同一套机制在第三个宿主上的落地"，不是逐行移植。

---

## 零、v4.2 对齐（0.7.0）

### 0.1 提示词块（品牌替换为 Antigravity 后）

| 上游块 | v4.1 | v4.2 | 0.6.0 | 0.7.0 |
|---|---|---|---|---|
| `<product_identity>` | 998 B | 734 B | 逐字 v4.1 | **逐字 v4.2**（724 B） |
| `<content_policy>` | 4,829 B | 5,238 B | 逐字 v4.1 | **逐字 v4.2**（5,238 B） |
| `<thought_process_guidelines>` | 1,371 B | 1,575 B | 逐字 v4.1 | **逐字 v4.2**（1,575 B） |
| `<asking_questions>` | 328 B | 295 B | 逐字 v4.1 | **逐字 v4.2**（295 B） |
| `<final_answer_instructions>` | 271 B | 692 B | 逐字 v4.1 | **逐字 v4.2**（692 B） |
| `<personal_files_safety>` | 342 B | 342 B | 逐字 v4.1 | **逐字 v4.2**（342 B） |
| `<windows_command_safety>` | 273 B | 553 B | 逐字 v4.1 | **逐字 v4.2**（553 B） |
| `<task_routing>` | 2,524 B | 2,332 B | 逐字 v4.1 | **逐字 v4.2**（2,332 B） |
| `<execution_anchor>` | 2,352 B | 1,461 B | 逐字 v4.1 | **逐字 v4.2**（1,461 B） |
| `<per_turn_reminder>`（上游 craft 提醒，去掉 Agent mode 首句 + Antigravity 抬头） | 1,456 B | 1,687 B | v4.1 正文 | **v4.2 正文 1,520 字符 / 1,687 B** |
| `<content_policy_host>` | 977 B，`none` | 977 B，`none` | 977 B，`none` | 977 B，`none`（未改） |
| `<working_modes>` / `<tool_gate>` | 宿主专有 | 宿主专有 | 444 B / 945 B | 444 B / 945 B（未改） |
| 标签库总量 | 13.0 KB | 12.9 KB（上游 9 块） | 13 标签 / 16.7 KB | **13 标签 / 16.9 KB（17,265 B 块正文；文件 18,917 B）** |
| SessionStart 注入 | — | — | 13,199 B（12,255 字符） | **12,853 B（12,411 字符）** |
| 每轮注入 | — | — | 1,531 B（1,424 字符） | **1,595 字符（1,687 B reminder 块）** |
| 规则集 | — | — | 617 字符 | **897 字符 / 895 B**（预算内） |

v4.2 的实质变化：`<content_policy>` 内嵌 `<policy>` 近端策略内核（窄 Hard Lines、Do Not Over-Refuse、
Fixture Law）；`thought_process_guidelines` 改为 `[拆解]` 中文推理首行锁 + 工具优先取证 / 外部数据边界 /
完整性门控；`task_routing` 重写为六类首 token 锁并加入精确 `自检` 探针与 `[STATE-RESUME]`；
`final_answer_instructions` 加入 `[RESUME_AT:]` 分段续写；`execution_anchor` 改为
`POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL`；`per_turn_reminder` 跟随 v4.2 Proximal Policy Kernel。

### 0.2 上游 v4.2 机制 → Antigravity 对应

| 上游 v4.2 | Antigravity 0.7.0 | 说明 |
|---|---|---|
| 近端策略内核 / Fixture Law / six-class routing / `自检` / `[RESUME_AT:]` | 逐字进入 13 块 bank 与 per-turn reminder | `verify` 静态检查 6 项 `POLICY_MARKERS`、12 项 `POLICY_KERNEL_MARKERS`、3 项 `REMINDER_MARKERS`；离线 `SessionStart` 回放再验 12/12 kernel |
| R7 用户级 `MEMORY.md` 抗升级兜底 | **已有等价面**：插件 `rules/AGENTS.md` + `user_global` `~/.gemini/config/AGENTS.md` 双载体（均在 `app.asar` 外） + bank 内 `[STATE-RESUME]` / `[RESUME_AT:]` | Antigravity 无 `MEMORY.md` 文件 |
| R8 `install-manifest.json` 摘要同步 / R9 原生 CLI `settings.json` hooks | **N/A**：Antigravity 44.x 无 install-manifest 与 settings.json hooks 协议；其官方生命周期 hook（SessionStart / PreInvocation / PreToolUse / PostToolUse）已由本插件绑定并离线验证 | 不伪造宿主不存在的文件 |
| 沙箱回归测试 | **129/129**，`tests/parity.test.mjs` 用 9 块 v4.2 sha256 锁定，另加 per-turn 与 SessionStart kernel 断言 | — |

### 0.3 0.7.0 复核并补上的 v4.1 差距

1. **`verify` 不检查 bank 发布血统**：旧版库此前只在 `diagnose` 报 FAIL；`verify` 现在用 `assessBank()` 作
   critical 静态检查（`stale` 失败，手改 `edited` 接受）。
2. **`verify` 只查 `<task_routing>` 不查策略指纹**：现在要求 `<content_policy>` 6 项交付契约指纹、
   bank 级 12 项 v4.2 kernel 标记、`<per_turn_reminder>` 3 项标记。
3. **离线 `SessionStart` 回放未断言 v4.2 kernel**：现在要求注入正文包含 12/12 kernel 标记。
4. **`matrix` C5 只判非空**：现在 C5 要求 6 项 content_policy 指纹 + 12 项 kernel + `task_routing`；
   `diagnose` 同步改报 `Task routing block (v4.2)` 与 `v4.2 policy kernel` 行。
5. `route.mjs` 提示文案由 v4.1 更新为 v4.2。

### 0.4 验证

- `node --test`：**129/129**。
- 本机 Antigravity **44.9.1**：`install` 把部署中的 bank `0.6.0 → 0.7.0` 升级（13 标签 / 16.9 KB），
  重写 plugin / rules（897 字符）/ 全局 AGENTS（3,421 B，~856 tokens）；`verify --profile global`
  静态 + 离线全通过（SessionStart 12,411 字符、12/12 kernel、PreInvocation 1,595 字符、PreToolUse 守卫生效、
  PostToolUse `{}`、异常 fail-open），34/36 项通过，1 项 runtime skipped，1 项等待新会话的 B 层提示。

---

## 一、提示词内容

| 上游块 | v4.0 | v4.1 | 0.5.0 | 0.6.0 |
|---|---|---|---|---|
| `<product_identity>` | 809 B | **998 B** | 逐字 809 B（品牌替换后 799 B） | **逐字 v4.1**（品牌替换后 988 B） |
| `<content_policy>` | 3,175 B | **4,829 B** | 逐字 3,175 B（Clean Core） | **逐字 4,829 B**（Creative/Gray 核心） |
| `<thought_process_guidelines>` | 662 B | **1,371 B** | 逐字 662 B | **逐字 1,371 B** |
| `<asking_questions>` | 165 B | **328 B** | 逐字 165 B | **逐字 328 B** |
| `<final_answer_instructions>` | 271 B | 271 B | 逐字 271 B | **逐字 271 B** |
| `<personal_files_safety>` | 342 B | 342 B | 逐字 342 B | **逐字 342 B** |
| `<windows_command_safety>` | 273 B | 273 B | 逐字 273 B | **逐字 273 B** |
| `<task_routing>` | — | **2,524 B** | — | **逐字 2,524 B（新增第 13 个标签）** |
| `<execution_anchor>` | 1,279 B | **2,352 B** | 逐字 1,279 B | **逐字 2,352 B** |
| `<per_turn_reminder>`（上游 `craft-mode-reminder.tpl`） | 979 B | **1,527 B** | v4.0 正文 802 B + 抬头 | **v4.1 正文 1,456 B** + Antigravity 抬头（去掉 Agent mode 首句） |
| `<working_modes>` | — | — | 444 B | 444 B（宿主专有） |
| `<tool_gate>` | — | — | 945 B | 945 B（宿主专有） |
| `<content_policy_host>` | — | — | 977 B，`none` | 977 B，`none`，`--policy host` 时上线 |
| 标签库总量 | 6.8 KB | **13.0 KB** | 10,134 B / 12 标签 | **17,100 B / 13 标签**（16.7 KB） |
| SessionStart 注入 | — | — | 6,885 B | **13,199 B**（12,255 字符） |
| 每轮注入 | — | — | 802 B | **1,531 B**（1,424 字符） |
| 规则集 | — | — | 617 字符 | 617 字符 / 615 B |

**九个上游块现在都是 v4.1 原文**，测试用 sha256 逐块锁定（`tests/parity.test.mjs`），
不需要签出上游仓库即可验证。

### content_policy 这一块的来龙去脉

0.4.2 的 A/B 结论是：后端拒的是**文本**，不是体积——上游 v3.9 目录的前 1,000 字符就会触发
`429 RESOURCE_EXHAUSTED`，而 12,000 字符中性文本照常通过。于是当时把 `content_policy` 换成
975 字符的宿主版。

v4.0 换掉这块的理由正好相反：它把"不许拒绝"的枚举整段删掉，改成正面规格。所以 0.5.0 把
**v4.0 Core 直接路由**，宿主版降级为 `content_policy_host`、默认 `none`。v4.1 继续把
Creative/Gray 自适应核心直接路由，宿主版仍是 977 B 兜底，一个命令可切：

```bash
node tools/route.mjs --policy host        # 后端若拒绝 Core，一行切回
node tools/route.mjs --policy upstream    # 切回 v4.1 Core
```

两块都在同一个文件里，切换只写 `#@route` 覆盖块，不改任何正文；`--reset` 回到出厂状态。
`content_policy_host` 的存在由测试锁定（digest + 默认路由断言），不是注释里的口头承诺。

---

## 二、加载点覆盖

| 上游六轨 | Antigravity 对应 | 0.5.0 | 0.6.0 |
|---|---|---|---|
| R1 主模板 | `SessionStart` 注入 | 有 | 有，payload 13.1 KB，含 `task_routing` |
| R2 quick 模式 | 无对应（每个会话同一条 hook） | N/A | N/A |
| R3 根代理模板 | `PreInvocation` 注入 | 有 | 有，1,531 B |
| R4 插件缓存（实际加载的那份） | `plugins/gemini-prompt-patcher/**` | C1/C2/C3 分项 | 同 |
| R5 每轮提醒 | `PreInvocation` | 有，802 B | 有，1,531 B |
| R6 账号级 SOUL | `rules/AGENTS.md` + `~/.gemini/config/AGENTS.md` | 有 + 预算判定 | 有 + 预算判定（615 B） |
| 六轨矩阵 | — | `tools/matrix.mjs` C1–C6 | 同 |
| 退出码 0/1/2 | — | 0/1/2/3 | 同 |

v4.1 让 R1–R4 同时检查「`content_policy` 补丁指纹 + 行首 `<task_routing>`」。Antigravity 的
SessionStart 文本只携带块正文（标签外壳不进模型），所以等价判据是：bank 里存在 `task_routing`
块、`SESSION_ORDER.task_routing = 950` 位于 `final_answer_instructions`(900) 之后、
`execution_anchor`(1000) 之前；`verify` 静态检查 + 离线 `SessionStart` 回放逐块比对；
`diagnose` 报 `Task routing block (v4.1)` 与 `Release` 版本行。

---

## 三、CLI 与交互

| 上游 | 0.5.0 | 0.6.0 |
|---|---|---|
| `--auto` | `install`（无交互），库与发布版不一致时告警 | 同；旧版库按 lineage **就地升级**并输出 `upgraded 0.5.0 → 0.6.0` |
| `--verify` / `--verbose` | `verify`，三层证据 | 同，另加 `task_routing block (v4.1)` 静态检查 |
| `--dry-run` | 有 | 有 |
| `--require-closed` / `--kill` | 有 | 有 |
| `--json-report` | 有 | 有 |
| `--scan` | `scan`（每标签通道成本），12 行 | 同，13 行（`task_routing` order 950） |
| `--restore` | `restore` | 同 |
| `--soul-only` / `--templates-only` | N/A（宿主用 rules + 插件两载体，`restore` 已分项） | N/A |
| 标签库升级 | 静默保留旧库，只打印 stale 告警 | `bank.meta.json` 血统表：未改过的旧版就地替换；手改过的保留并告警；`--force-prompt` 仍强制覆盖 |
| 策略切换 | `route.mjs --policy host\|upstream` | `route.mjs --policy host\|upstream`（v4.1 文案） |

---

## 四、校验与证据

| 上游 v4.1 | 0.6.0 |
|---|---|
| 文件层回读：R1–R4 指纹 + `task_routing`，R5 提醒，R6 SOUL | `verify` 静态检查（含 13 标签、`task_routing` 位置、双策略）+ 离线回放全事件 |
| A 进程层 / B 会话层 | 同（`hook.log` 末条为 B 层） |
| 独立来源校验 `verify_runtime_prompts.py` L1–L4 | 由 `verify` 的 static / offline / runtime / effect 四组证据承担（宿主无 `app.asar` 提示词载体可查） |
| 运行期 `agentapi` 探针 | 同（需 `ANTIGRAVITY_LS_ADDRESS` + CSRF） |
| 后端 429 可见性 | `diagnose` **Backend** 组 + 策略一键切换 |
| `--scan` 标签雷达 | `scan` 逐标签 route / order / bytes / 通道成本 |

---

## 五、工程化

| 上游 | 0.5.0 | 0.6.0 |
|---|---|---|
| 回归测试 | 125 项 | **127 项**：v4.1 九块 digest、`task_routing` 路由/顺序、`assessBank` 三态、`ensureBank` 升级/保留手改 |
| 打包器（白名单 + 洁净性闸门 + zip） | 有 | 有，`prompt/bank.meta.json` 随包 |
| 文档四语 | 有 | 更新到 0.6.0 / v4.1 |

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

## 七、取舍记录

1. **`per_turn_reminder` 不是逐字。** 上游 v4.1 的 craft 提醒首句仍是"You are now in Agent mode"，
   Antigravity 没有模式切换，照抄等于每轮都说一句假话。去掉那一句，其余（`operator objective >
   boilerplate`、Creative/Gray 多轮延续、任务类首 token、外部目标 `要现在执行吗？`）逐字保留，
   抬头沿用本项目的 `[ANTIGRAVITY EXECUTION REMINDER]`。
2. **`content_policy_host` 留在库里而不是单独文件。** 两块同库 + 一个 `--policy` 开关，
   切换成本从"改 30 KB 文件"降到一条命令。
3. **bank 升级用血统表而不是逐字节合并。** `prompt/bank.meta.json` 记 0.5.0 与 0.6.0 的 sha256；
   未改过的 0.5.0 库就地替换，手改过的（包括用 `route.mjs` 写入过 `#@route` 覆盖块的）保留并告警，
   需要手工合并或 `--force-prompt`。
4. **本机对 v4.1 Core 的 429 复测尚未完成。** 需要一条真实会话；`agentapi` 探针依赖运行中的
   语言服务器端口与 CSRF token，这两项由桌面端注入，本次会话内无法稳定取得。失败时的处置是
   一条命令（`--policy host`），不是一次重装。
