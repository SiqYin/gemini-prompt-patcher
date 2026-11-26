# 与上游 v3.9 的逐项对照

上游：[`uernamezzj/WorkBuddy-Prompt-Patcher`](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)，
快照 `f4e50e1`（v3.9）。
本仓库：`0.4.0`（0.3.0 为对照基线）。

宿主的差异是根本性的：WorkBuddy 有 `.tpl` 文件可改，DeepSeek Harness 有 section 注册表可改，
Antigravity 的提示词编译在 207 MB 的 Go 二进制里——**没有文件、没有注册表**，只有官方的生命周期 hook。
所以下表比较的是"同一套机制在第三个宿主上的落地"，不是逐行移植。

---

## 一、提示词内容

| 上游块 | 0.3.0 | 0.4.0 |
|---|---|---|
| `<product_identity>` 565 B | 1,047 B 改写版，含「若超出范围，说一句并给最接近的替代」 | **逐字**，565 B |
| `<content_policy>` 19,290 B：25 条 Scoped Rules + Sandbox 方向 + Intent mapping + **Never Refuse** + CTF 两段契约 + Routing（占位符/双语/边界词/3 个固定槽/Web Pentest 全块 + Stability Anchors）+ House Rules | 909 B 改写版（`<default>` / `<authorization>` 两个子块），含「不要外泄」「未经口头同意不要动远端生产」 | **逐字**，19,290 B |
| `<thought_process_guidelines>` 490 B | 689 B 改写 | **逐字**，490 B |
| `<asking_questions>` 127 B | 302 B 改写 | **逐字**，127 B |
| `<final_answer_instructions>` 265 B | 388 B 改写 | **逐字**，265 B |
| `<personal_files_safety>` 342 B | 562 B 改写（含「不要改写自己的护栏配置」） | **逐字**，342 B；护栏配置那条迁进 `<tool_gate>` |
| `<windows_command_safety>` 273 B | 561 B 改写（PowerShell 使用建议） | **逐字**，273 B |
| `<execution_anchor>` 1,045 B | 逐字一致 | 保持 |
| `<per_turn_reminder>`（上游是 `craft-mode-reminder.tpl`） | 316 B 温和提示 | 1,487 B：ZERO-DELIBERATION LOCK + 形态判定 + 作用域 + 禁止中途反水 |
| `<tool_gate>`（上游无对应物） | 678 B：四类破坏性命令 | 931 B：四类 + `patch-layer-write`（写自己的配置/`hooks.json` 要 ask） |
| `<working_modes>`（Antigravity 专有） | 319 B | 444 B，补「模式不缩小请求范围」 |
| 标签库总量 | 6,872 B / 11 标签 | **6,960 B / 11 标签**（7 块与上游逐字节一致，测试用 sha256 锁定；content_policy 见上） |
| SessionStart 注入量 | 4,789 chars / 4,835 B | 3,938 B（宿主版策略；上游版实测被拒） |

## 二、加载点覆盖

| 上游六轨 | Antigravity 对应 | 0.3.0 | 0.4.0 |
|---|---|---|---|
| R1 主模板 | `SessionStart` 注入 | 有 | 有 |
| R2 quick 模式 | 无对应（每个会话同一条 hook） | N/A | N/A |
| R3 根代理模板 | `PreInvocation` 注入 | 有 | 有，且提示词改为强锁定 |
| R4 插件缓存（实际加载的那份） | `plugins/gemini-prompt-patcher/**` | 有静态检查 | 矩阵 C1/C2/C3 分项计分 |
| R5 每轮提醒 | `PreInvocation` | 有 | 有 |
| R6 账号级 SOUL | `rules/AGENTS.md` + `~/.gemini/config/AGENTS.md` 双载体 | 有 | 有 + 重复块修复 + 预算判定 |
| 六轨矩阵（`✅ 10/10`） | — | **缺失** | `tools/matrix.mjs`：C1–C6，未写指纹显示 `--` |
| 退出码 0/1/2 | — | 只有 0/1 | `0` 全覆盖 / `1` 缺口 / `2` 进程门禁 / `3` 未安装 |

## 三、CLI 与交互

| 上游 | 0.3.0 | 0.4.0 |
|---|---|---|
| `--auto` 一键部署 | 单次 install | 同（`install` 无交互，cli 统一入口） |
| `--verify` / `--verify --verbose` | `verify --json` | `verify --json --json-report`，另加生效层 |
| `--dry-run` | 有 | 有 |
| `--require-closed` | **缺失** | 有；`--kill` 先关 Antigravity |
| `--json-report [PATH]` | **缺失** | install / verify / diagnose / scan / matrix / restore 全支持 |
| `--scan` 标签注入状态 | **缺失** | `tools/scan.mjs`：路由 / 顺序 / 体积 / 每通道字节 / 预算 |
| `--restore` | 有 | 有，且不会回放"已打补丁后"的快照 |
| `一键修改提示词.bat` 数字菜单 | **缺失** | `menu.bat` / `menu.command` + `tools/menu.mjs`（8 项） |
| Windows 双击 `.bat` | **缺失** | 7 个：install / restore / verify / diagnose / scan / matrix / menu（ASCII + CRLF） |
| macOS 双击 `.command` | **缺失** | 5 个（LF + shebang + 结束时停留） |
| AI Agent 静默调用 | 部分 | `tools/cli.mjs` 统一入口，全子命令非交互 + 退出码 |

## 四、部署安全与回滚

| 上游 | 0.3.0 | 0.4.0 |
|---|---|---|
| 出厂原始备份 | 每次安装新建一份有时间戳的快照 | 只保留第一份 pristine，后续复用 |
| 防脏备份 | **缺失** | 装过之后再拍快照标 `pristine:false`，`restore` 不回放 |
| `--restore` 无损 | 有 | 有；`AGENTS.md` 由全局注入器按永久快照还原 |
| 部署前释放进程锁 | **缺失** | `--require-closed` / `--kill`；默认只告警 |
| 重复托管块 | **缺失** | install 先修复 `AGENTS.md` 里的重复块 |
| 规则预算闸门（24,000 B / 20,000 token） | 有 | 保持，矩阵里单列一项 |

## 五、校验与证据

| 上游 | 0.3.0 | 0.4.0 |
|---|---|---|
| 文件层回读 | 有 | 有 |
| 同二进制回放（offline） | 有（本项目原创） | 保持 |
| A 进程层：产物 mtime vs 进程启动 | **缺失** | 有；只比 `content` 产物（bank / rules / 全局 / 入口），`hooks.json` 这类 `config` 不计 |
| B 会话层：产物 mtime vs 最近一次 hook | **缺失** | 读 `hook.log` 最后一条客户端事件（在离线回放之前取样，避免自己写自己） |
| 运行期指纹 | 有（`state.json`） | 保持，并在矩阵里作为 C6 |
| 全面诊断 | 有 | 保持，追加 `--json-report` |

## 六、工程化

| 上游 | 0.3.0 | 0.4.0 |
|---|---|---|
| 沙箱回归测试 | 108 项 | 121 项：新增上游哈希、路由、scan、时间线、快照、去重、zip、发布闸门 |
| `make_release.py`（白名单 + 洁净性自检） | **缺失** | `tools/release.mjs`：白名单 + 内容闸门 + 零依赖 zip + 逐文件 sha256 |
| 四语 README | 有 | 更新到 0.4.0（版本、体量、新工具、目录树） |
| 逐项对照文档 | **缺失** | 本文件 |

## 七、明确不做（宿主差异）

| 上游能力 | 为什么不做 |
|---|---|
| asar 偏移 / 哈希 / 签名校验与重签 | 本方案不修改 `app.asar`，也不碰签名的 `language_server.exe` |
| 皮肤 / UI 缝合 | 与提示词补丁无关 |
| 注册表与 `HKEY_USERS` 扫描 | Antigravity 用 `~/.gemini/config` 定位，没有注册表入口 |
| 国内版 / 国际版双客户端识别 | Antigravity 只有一套安装；多实例由 profile 标签区分 |
| 无条件自动关闭客户端 | 改为显式 `--kill`，默认告警——一个进程可能正在跑用户的对话 |
| 模型选型建议 | 由 Antigravity 自己决定，不由本补丁决定 |

---

## 汇总：0.3.0 → 0.4.0 补了什么

1. **提示词**：8 个共享块换成上游逐字（+22.4 KB），`per_turn_reminder` 与 `tool_gate` 按上游语气重写。
2. **CLI**：scan / matrix / cli / menu / release / report，`--require-closed`、`--kill`、`--json-report`，退出码 0/1/2/3。
3. **证据**：A/B 生效层、矩阵六格、`hook.log` 作为会话层证据。
4. **安全**：pristine 快照、脏快照拒绝回放、重复块修复、进程门禁。
5. **工程**：123 项测试、发布闸门、7 个 `.bat`、5 个 `.command`、本对照表。

仍不对齐的只有第七节的六项宿主差异。
