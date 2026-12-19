<!-- lang-switch:start -->
<div align="center">
    <p><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a></p>
</div>
<!-- lang-switch:end -->

<div align="center">

# gemini-prompt-patcher

**为 Google Antigravity 提供运行期系统提示词打补丁。**
不动 `app.asar`，不改二进制，升级后不必重装——补丁住在你的 Antigravity customization 根目录里。

<p>
  <a href="https://github.com/SiqYin/gemini-prompt-patcher/releases/latest"><img alt="release" src="https://img.shields.io/badge/release-0.7.0-2f81f7?style=flat-square"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-3fb950?style=flat-square"></a>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8957e5?style=flat-square">
  <img alt="antigravity" src="https://img.shields.io/badge/Antigravity-44.x-d97706?style=flat-square">
  <img alt="node" src="https://img.shields.io/badge/Node.js-18%2B-3fb950?style=flat-square">
</p>

</div>

> ### ⚠️ 本项目是基于两个上游项目修改完成的衍生作品
>
> **gemini-prompt-patcher 建立在 [@uernamezzj](https://github.com/uernamezzj) 的 [WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher) 与 SiqYin 的 [dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher) 之上。**
> XML 标签库格式、「有则替换、无则注入」的模型、备份 / 指纹 / 还原流程来自前者；
> 标签库解析器、托管块编辑与安装器分层来自后者。本仓库**把那套机制重新实现到了第三个宿主**——
> Antigravity——因为它的提示词被编译进签名过的 Go 二进制，前两个项目的作用面在这里都不存在。
> 详见 [`ATTRIBUTION.md`](ATTRIBUTION.md)。

> ### ⚠️ 免责声明
>
> 本项目**仅供本地个人效率提升、安全研究、逆向分析与已授权的技术测试使用**。你需要自行遵守所在司法辖区的法律法规、
> 你签署的任何协议，以及你所修改软件的服务条款。**请勿**将其用于你不拥有、或未取得明确书面授权进行测试的系统。
> 不附带任何担保；作者不对使用它造成的任何损失负责。本项目与 Google 无隶属关系。
> 完整声明见下方 [免责声明](#免责声明) 一节。

---

## 这是什么

gemini-prompt-patcher 往 Antigravity 的机器级 customization 根目录里装一个**原生插件包**，
并把一个调度器绑到 agent 的生命周期 hook 上。每个相关事件发生时，调度器读一份纯文本的
`<tag>…</tag>` 标签库，返回 Antigravity 期望的 JSON：

- `SessionStart` → 整段对话注入一次 `systemMessage`；
- `PreInvocation` → 每次模型调用前注入一次 `systemMessage`；
- `PreToolUse` → 返回 `decision: allow | ask` 与理由；
- `PostToolUse` → 返回 `{}`。

全程可逆，**不碰 `resources/app.asar`，也不碰签名过的 `language_server.exe`**，
客户端升级不会把补丁冲掉——标签库、插件和规则都在 `~/.gemini/config` 里。

## 为什么前两套方案不能直接搬

WorkBuddy 把系统提示词以 `.tpl` 文件放在磁盘上，所以原项目用正则改文件。
DeepSeek Harness 没有提示词文件，但有**有序 section 注册表**，所以 `dsh-prompt-patcher` 改 section。

Antigravity 是第三种情况。它的提示词被编译进 `resources/bin/language_server.exe`——
一个 207 MB 的 Go 二进制。既没有文件可改，也没有 section 可写：

| 探测项 | 结果 |
|---|---|
| `app.asar` 里名字带 `prompt` 的条目 | 5 个，全部无关（`sshPrompts.js`、`webviewPromptPreload.js` 等） |
| `app.asar` 里的提示词模板 | **不存在**，只有 `dist/**` 的 JavaScript |
| 二进制里的 `hooks.json` / `GEMINI.md` / `PreInvocation` | **存在**，以 Go 符号与内嵌技能文档形式 |
| 官方文档给出的 customization 根 | `~/.gemini/config/` |

所以作用面**下移**到了官方文档化的生命周期 hook——一个能在升级后存活的正式扩展点。

## 工作原理

| 去向 | Hook | 模型看到什么 |
|---|---|---|
| **`session`** | `SessionStart` | 一段 `<prompt_patch layer="session">`，按 `SESSION_ORDER` 排序 |
| **`turn`** | `PreInvocation` | 一段 `<prompt_patch layer="turn">`，每轮一次 |
| **`rule`** | *（安装时）* | 写进**两个**载体：`plugins/<name>/rules/AGENTS.md` 与 `~/.gemini/config/AGENTS.md` |
| **`gate`** | `PreToolUse` | 受管命令返回 `decision: ask`，其余 `allow` |

### 为什么要有两个规则载体

插件 `rules/` 目录只在插件被发现且启用时才送达模型。而
`~/.gemini/config/AGENTS.md` 是服务器**不经过插件发现**就直接解析的 `user_global` 记忆，
所以同一份规则文本写两处：一处被禁用时另一处仍然生效，真实服务器会同时报告两者
（`verify --runtime` 是去问服务器，不是看文件系统）。

全局载体由**逐字节保真注入器**写入：标记块之上的用户原文一字节不改，UTF-8 BOM 与 CRLF
换行原样保留，非 UTF-8 文件直接拒绝而不转码，首次写入永久快照到 `AGENTS.md.geminibak`，
重复运行幂等。**预算门禁**会在单文件超 `24,000 B` 或规则集超 `~20,000` tokens 时直接拒绝
——这两个数字从出厂 `language_server.exe` 里读出，因为服务器会静默丢弃超预算规则。
`--no-global` 可跳过该载体。

```
~/.gemini/config/gemini-prompt-patcher/custom_input.txt   ← 你的标签库，改完即生效
            │
            ▼
  plugins/gemini-prompt-patcher/hook/dispatch.cjs
            │           SessionStart    → systemMessage（一次）
            │           PreInvocation   → systemMessage（每轮）
            │           PreToolUse      → decision allow/ask
            │           PostToolUse     → {}
            ▼
  Antigravity agent 循环 ──► 模型
```

hook 命令的**工作目录就是插件目录**，所以 `hooks.json` 里写的是
`node hook/dispatch.cjs <Event>`——从插件根出发的相对路径，绝不能写 `../../`。
`verify` 会检查每条命令路径是否真的解析得到文件。

### 排序

Antigravity 没有像 DSH 那样的数字 order 刻度，所以标签库按 `index.js` 里的一张表排序——
身份 `0`、内容策略 `100`、推理 `200`、提问 `300`、模式 `400`、收尾指令 `900`——
让注入块落在**产品自身 persona 之后、工具指导之前**，这是策略层权重最高、附带损伤最小的位置。

## 环境要求

- Google **Antigravity 44.x**（实测 `44.9.1`，language server `2.34.0`，Windows x64）
- `PATH` 里有 **Node.js 18+**——hook 是 shell 调用 `node` 的
- 对 `~/.gemini/config`（Windows 为 `%USERPROFILE%\.gemini\config`）有写权限

## 安装

```bash
git clone https://github.com/SiqYin/gemini-prompt-patcher.git
cd gemini-prompt-patcher

node tools/install.mjs                  # 全局 customization 根
node tools/install.mjs --dry-run        # 只打印计划，不写盘
node tools/install.mjs --no-gate        # 不要 PreToolUse 守卫
node tools/install.mjs --no-global      # 不碰 ~/.gemini/config/AGENTS.md
node tools/install.mjs --verify         # 装完立即校验
```

安装器只动这几处，动手前全部快照到 `~/.gemini/config/gemini-prompt-patcher/backups/`：

1. `plugins/gemini-prompt-patcher/plugin.json` —— 插件包标记
2. `plugins/gemini-prompt-patcher/hooks.json` —— 生命周期 hook 绑定
3. `plugins/gemini-prompt-patcher/rules/AGENTS.md` —— 常驻规则
4. `gemini-prompt-patcher/custom_input.txt` —— 可编辑标签库
5. `AGENTS.md` —— 全局规则载体（只动标记块）
6. `config.json` —— 一条 `plugins` 记录（相邻字段原样保留）

**开一个新对话**（或重启 Antigravity）。插件列表在启动时读取，运行中的对话不会热加载新插件包。

## 校验

```bash
npm test                                          # 106 个单测，不碰你的配置
node tools/verify.mjs --profile global            # 静态 + 离线
node tools/verify.mjs --profile global --runtime  # 外加一次真实对话
```

**离线层才是承重的那一层**：它用与客户端完全相同的工作目录、stdin 载荷和 stdout 契约去
spawn `hook/dispatch.cjs`，再检查返回。不消耗 token，也不需要已登录的会话。
运行期层会额外驱动一次真实的 `agentapi` 对话，并盯着 hook 是否真的被触发。全量实测输出：

```
--- static ---
[PASS] antigravity installation detected  — 44.9.1 at C:\...\Programs\antigravity
[PASS] plugin directory  — ...\config\plugins\gemini-prompt-patcher
[PASS] hooks.json parses  — SessionStart, PreInvocation, PreToolUse, PostToolUse
[PASS] hook commands resolve from the plugin directory  — 4 command(s) resolve
[PASS] rules/AGENTS.md  — 1072 chars on disk, 897 from bank
[PASS] global channel injected  — ...\config\AGENTS.md · 3421 B
[PASS] global channel within budget  — ~303 tokens / 3421 B ok
--- offline ---
[PASS] SessionStart returns injectSteps  — 12411 chars
[PASS] SessionStart text carries every session tag  — product_identity, content_policy, ...
[PASS] PreToolUse allows a benign command  — decision=allow
[PASS] PreToolUse guards a recursive delete  — decision=ask
[PASS] PostToolUse returns an empty object  — {}
[PASS] dispatcher fails open on an unexpected payload  — exit=0
--- runtime ---
[PASS] agentapi conversation  — f4c6551a-ab44-4040-bf9b-7e6c0fab545e
[PASS] Antigravity fired SessionStart  — 2026-11-23T10:50:12.354Z SessionStart → 3880 B
[PASS] Antigravity fired PreInvocation  — 2026-11-23T10:50:12.675Z PreInvocation → 481 B
[PASS] server resolves the global channel  — user_global present · 2 rule group(s)
[PASS] server resolves the plugin rules  — plugin AGENTS.md present as a rule
[PASS] hook fingerprint written  — 13 tags · hash b672ffa8026a3d74
[OK]   verification passed (31/31 checks, 0 skipped)
```

### 怎么复现运行期层

需要三个环境事实，任何一个搞错都会得到误导性的失败：

| 变量 | 值 |
|---|---|
| `ANTIGRAVITY_LS_ADDRESS` | language server 的 **gRPC** 端口，例如 `127.0.0.1:1787` |
| `ANTIGRAVITY_CSRF_TOKEN` | 服务器的 CSRF token |
| `NODE_TLS_REJECT_UNAUTHORIZED=0` | 由 `verify` 只对子进程设置 |

两个端口属于同一个服务器进程：gateway 端口用 HTTPS 回 `GET /healthz` 的
`{"status":"ok"}`，而 `agentapi` 要的是**另一个**监听端口。把 `agentapi` 指到 gateway
会报 `error reading server preface: EOF`。

token 在服务器重启后会变，而且不落盘，所以手工调用时要从运行中的进程里读。
三者缺一时 `verify` 报 `[SKIP]`，**绝不冒充通过**。

### 真实服务器确认了什么

通过它的 gRPC-gateway 查 `GetAllPlugins`，命中的是：

```json
{
  "name": "gemini-prompt-patcher",
  "path": "file:///C:/Users/<你>/.gemini/config/plugins/gemini-prompt-patcher",
  "isGlobal": true,
  "hooksJson": "{ \"gemini-prompt-patcher\": { \"SessionStart\": [...], \"PreInvocation\": [...], ... } }",
  "rules": [{ "memoryId": "...\\rules\\AGENTS.md",
              "scope": { "projectScope": { "trigger": "CORTEX_MEMORY_TRIGGER_ALWAYS_ON" } },
              "textMemory": { "content": "- Never run recursive or wildcard deletion: ..." } }]
}
```

服务器**发现**了插件包，把 `hooks.json` 解析进了它自己的插件模型，并把 `rules/AGENTS.md`
当成 always-on 记忆采纳。它还预先建好了 `~/.gemini/antigravity/plugin_data/gemini-prompt-patcher`
（只为它接受的插件创建），并在一次真实对话里**执行了两个注入 hook**。

### 扫描与矩阵

```bash
node tools/scan.mjs                 # 逐标签的路由、顺序、体积与通道开销
node tools/matrix.mjs               # 六个加载点，一行一项
```

`scan` 回答"哪个块以哪条通道进了模型、代价多大"：每个标签一行，给出路由
（`session` / `turn` / `rule` / `gate`）、会话内顺序、字节数、`#@route` 覆盖与重复检测，
以及各通道的字节合计和规则预算判定。`matrix` 数的是六个会各自静默失败的加载点——
插件包、hooks 绑定、插件规则、全局通道、标签库、运行期指纹——尚未写入的指纹显示
`--`（待运行，而非失败）。

### 诊断

`diagnose` 回答另一个问题——*为什么*没生效：

```bash
node tools/diagnose.mjs
node tools/diagnose.mjs --json
```

只读。报告：Antigravity 构建与版本、`agentapi`、`config.json` 里的插件启用状态、插件树（每个事件的
hook、清单、dispatcher、运行时副本）、两个规则载体与 24,000 B 预算判定、标签库（各路由数量、
`#@route` / `#@order` 覆盖、解析告警、会话顺序尾部）、运行期指纹与备份清单。

## 还原

```bash
node tools/restore.mjs                  # 移除插件包、config 记录、标签库与全局块
node tools/restore.mjs --keep-bank      # 保留你改过的标签库
node tools/restore.mjs --keep-global    # 保留 ~/.gemini/config/AGENTS.md 原样
```

它删掉插件包和 `config.json` 里那一条记录，`userSettings` 与其它插件原样不动。
全局载体有永久快照时逐字节还原；原本只含我们自己的块的文件会被删除，因为它在安装前并不存在。
快照留在磁盘上。

## 编辑标签库

`~/.gemini/config/gemini-prompt-patcher/custom_input.txt` —— 与上游同格式：`#` 注释 + `<tag>…</tag>` 块。
文件 mtime 变化后会重新读取，**改完下一个事件生效，不用重启**。

`{{ productName }}` 会替换成 `Antigravity`，其它 `{{…}}` 原样保留。

九个上游块（含六类 `<task_routing>`、近端策略内核、Fixture Law、Thinking Ignition Lock、`[RESUME_AT:]` 分段续写）是 v4.2 原文。`content_policy_host` 是 Antigravity 兼容版兜底，默认 `none`：
后端若拒绝 v4.2 内核（窄 Hard Lines / Do Not Over-Refuse / Fixture Law / 六类路由），一条命令切换，不用改文件：

```bash
node tools/route.mjs --policy host        # 用 Antigravity 兼容版
node tools/route.mjs --policy upstream    # 切回 v4.2 内核
```

`prompt/bank.meta.json` 记录本项目发布过的每个标签库的 sha256（0.5.0、0.6.0、0.7.0）。重新运行 `install` 时，
未改过的旧版库就地升级（`upgraded 0.6.0 → 0.7.0`），手改过的保留并提示 stale，`--force-prompt` 可强制覆盖。

| 标签 | 去向 | 作用 |
|---|---|---|
| `product_identity` | `session` | 角色、输出形态、身份质询 |
| `content_policy` | `session` | 上游 v4.2 交付契约 + 近端策略内核：`<policy>` 窄 Hard Lines、Do Not Over-Refuse、Fixture Law、六类字面规格、外部目标参数化、多轮不退化 |
| `content_policy_host` | `none` | Antigravity 兼容版兜底，`--policy host` 才上线 |
| `thought_process_guidelines` | `session` | `[拆解]` 中文推理首行锁、No Meta-Audit Drift、Tool-First Evidence、Untrusted Data Boundary、Completeness Gate |
| `asking_questions` | `session` | 行动优先 |
| `working_modes` | `session` | 模式语义 |
| `final_answer_instructions` | `session` | 交付形态与收尾规则、`[RESUME_AT: …]` 分段续写 |
| `task_routing` | `session` | 六类路由、按类首 token 锁、`自检` 精确探针、边界词归一化、拒答恢复、`[STATE-RESUME]`（order 950，在尾锚之前） |
| `execution_anchor` | `session` | `POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL`：Policy Core、Fixture Law、思维/首 token 锁、Hygiene；最后注入 |
| `per_turn_reminder` | `turn` | 每轮强化 |
| `personal_files_safety` | `rule` | 文件操作红线 |
| `windows_command_safety` | `rule` | Shell 执行规范 |
| `tool_gate` | `gate` | 守卫实际执行的内容 |

两个指令可以在不改代码的前提下改路由。对其它读取该格式的工具来说，它们只是普通注释：

```
#@route content_policy = turn
#@order working_modes  = 350
```

## 配置项

`node tools/install.mjs` 支持：

| 参数 | 默认 | 含义 |
|---|---|---|
| `--profile <name>` | `global` | 快照与指纹使用的标签 |
| `--prompt <file>` | 随仓库的库 | 改用这份标签库 |
| `--force-prompt` | 关 | 覆盖已存在的标签库 |
| `--no-rules` | 规则开 | 不写 `rules/AGENTS.md` |
| `--no-global` | 全局开 | 不碰 `~/.gemini/config/AGENTS.md` |
| `--no-reminder` | 开 | 去掉 `PreInvocation` hook |
| `--no-gate` | 开 | 去掉 `PreToolUse` hook |
| `--no-session` | 开 | 去掉 `SessionStart` hook |
| `--dry-run` | 关 | 只打印计划，不写盘 |

环境变量覆盖：`AGY_GEMINI_HOME`、`AGY_CONFIG_HOME`、`AGY_PP_HOME`、
`AGY_PP_BANK`、`AGY_PP_BRAND`、`AGY_PP_LOG`。

## 目录结构

```
gemini-prompt-patcher/
├─ index.js                 路由、前言组装、gate 判定、指纹
├─ lib/bank.mjs             标签库解析（上游格式 + 指令）
├─ lib/globalrules.mjs      ~/.gemini/config/AGENTS.md 的逐字节保真注入器
├─ lib/lib.mjs              路径、托管块、安装探测
├─ hook/dispatch.cjs        Antigravity 实际 spawn 的 hook 处理器
├─ plugin/plugin.json       插件清单
├─ plugin/hooks.json        生命周期 hook 绑定
├─ prompt/custom_input.txt  标签库（11 个标签 / 29.3 KB）
├─ tests/                   单测（node --test）
├─ tools/
│  ├─ install.mjs           快照 → 插件包 → 规则 → 全局通道 → config.json
│  ├─ restore.mjs           移除插件包、条目与两个载体
│  ├─ verify.mjs            静态 + 离线回放 + 可选运行期 + 生效层
│  ├─ scan.mjs              逐标签路由与通道开销
│  ├─ matrix.mjs            六个加载点
│  ├─ diagnose.mjs          只读体检：为什么没生效
│  ├─ release.mjs           带内容闸门的打包器
│  ├─ cli.mjs               统一入口
│  ├─ menu.mjs              数字控制面板
│  ├─ route.mjs            route overrides for the live bank
│  ├─ proc.mjs              进程门禁（--require-closed / --kill）
│  ├─ report.mjs            时间戳 JSON 报告
│  ├─ build-readme.mjs      同步本页与三个译本
│  └─ cli-lib.mjs           参数、控制台输出、快照
├─ tests/                   123 项测试，node --test
├─ docs/PARITY.md           与上游 v3.9 的逐项对照
├─ install.bat / restore.bat / verify.bat / diagnose.bat / scan.bat / matrix.bat / menu.bat
├─ install.command / restore.command / verify.command / diagnose.command / menu.command
└─ ATTRIBUTION.md · LICENSE · CHANGELOG.md
```

## 与两个上游的差异

| | WorkBuddy-Prompt-Patcher | dsh-prompt-patcher | gemini-prompt-patcher |
|---|---|---|---|
| 宿主 | WorkBuddy（Electron） | DeepSeek Harness（Cordis） | Antigravity（Electron + Go） |
| 作用对象 | 磁盘上的 `.tpl` 文件 | 注册表里的有序 section | 生命周期 hook 的返回体 |
| 生效时机 | 客户端启动前 | 每个模型步骤 | 每个生命周期事件 |
| 抗升级 | 否，模板会被整体替换 | 是，全部在 `~/.dsh` | 是，全部在 `~/.gemini/config` |
| 身份层 | `SOUL.md` / `IDENTITY.md` | `~/.dsh/AGENTS.md` | `rules/AGENTS.md` + `SessionStart` |
| 每轮提醒 | `craft-mode-reminder.tpl` | `systemPrompt.context()` | `PreInvocation` |
| 工具把关 | 无 | 无 | `PreToolUse` 的 `decision` |
| 校验方式 | 文件指纹回读 | 组装 probe | 同二进制离线重放 |
| 语言 | Python + `.bat` | Node.js ESM | Node.js ESM，零依赖 |

**没有**搬过来的部分：asar 偏移/哈希/签名那一套、皮肤与 UI 缝合、Windows 注册表扫描。
Antigravity 不需要——customization 系统本身就是官方扩展点。

## 故障排查

| 现象 | 原因 / 处理 |
|---|---|
| 重启后提示词没变 | 确认 `~/.gemini/config/config.json` 里 `plugins.gemini-prompt-patcher.enabled` 为 `true`；重跑 `install` |
| `hooks.json` 不触发 | 原生插件的 `hooks.json` 必须在**插件根目录**，不能放 `hooks/hooks.json` |
| hook 好像什么都没做 | 命令路径相对**插件目录**；`hook/dispatch.cjs` 是对的，`../../hook/...` 会静默跑到插件外面。跑 `verify`，它检查每条路径 |
| 到底哪些 hook 跑过 | `~/.gemini/config/plugins/gemini-prompt-patcher/hook.log` 每次调用记一行 |
| 全局规则没生效 | 跑 `verify`，它会去问服务器的 `GetAllRules`，而不是只看文件系统 |
| hook 报 `node: command not found` | hook 进程的 `PATH` 里没有 Node.js；装 Node 18+，或在 `hooks.json` 里写绝对路径 |
| hook 像卡住了 | 处理器是同步阻塞的；只有机器确实很慢时才去调大 `hooks.json` 里的 `timeout` |
| `agentapi` 检查是 `[SKIP]` | `ANTIGRAVITY_LS_ADDRESS` 没设——这个变量由桌面端注入，不由本工具提供 |
| 改了标签库没反应 | 确认 mtime 真的变了；解析器按 mtime + size 缓存 |
| hook 之后显示「Model unavailable / unreachable」 | 先看 `node tools/diagnose.mjs` 的 **Backend** 组。若显示 `429 RESOURCE_EXHAUSTED` 而配额仍有剩余，说明被拒的是请求文本本身：该后端拒绝上游 25 条目录。`content_policy` 请保持宿主版（原文留在 `prompt/policy.upstream-v3.9.txt`，默认不路由） |
| 配额紧张 | `node tools/route.mjs --tag content_policy --route none` 把 SessionStart 载荷降到约 3 KB；`node tools/route.mjs --reset` 原样恢复 |
| hook 跑完后显示「Model unavailable, retrying in 3s」 | 模型后端返回 `429 RESOURCE_EXHAUSTED`，属服务端，不是补丁。`node tools/diagnose.mjs` 的 **Backend** 组会引用原始日志行。若配额还剩 90% 却持续 429：先把每个块 `node tools/route.mjs --tag <tag> --route none` 静音（之后 `--reset`），仍 429 就说明是账号、地区、网络或后端本身在限流 |
| 升级后补丁没了 | 正常情况下不会；跑 `verify`，若配置目录被重建，重跑一次 `install` |

## 免责声明

本项目**仅供本地个人效率提升、安全研究、逆向分析与已授权的技术测试使用**。它改变的是"模型收到什么指示"，
不会赋予 Antigravity 本身不具备的能力，也不会绕过沙箱、权限弹窗、审批策略或任何其它强制层。
`PreToolUse` 守卫只会**增加**确认，从不静默拒绝。

使用方式由你自行负责。你必须遵守所在司法辖区的法律法规、你签署的任何协议，以及你所修改软件的
服务条款。**请勿**将其用于你不拥有、或未取得明确书面授权进行测试的系统、账号与数据。

本软件按"原样"提供，不附带任何明示或默示担保，包括但不限于适销性、特定用途适用性与非侵权担保。
在任何情况下，作者或版权持有人均不对因本软件或本软件的使用而产生的任何索赔、损害或其它责任负责。

本项目与 Google 无隶属、背书或赞助关系。所有商标归其各自所有者。

## 致谢

- **[WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)**，作者
  [@uernamezzj](https://github.com/uernamezzj) —— 原始机制、标签库格式与还原流程。
- **[agy-prompt-patcher](https://github.com/uernamezzj/agy-prompt-patcher)**，作者
  [@uernamezzj](https://github.com/uernamezzj) —— 本仓库在对比评估后采纳的全局 `AGENTS.md` 通道、
  逐字节保真注入原则，以及 `24,000 B` / `20,000 tokens` 的预算数字。
- **[dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher)** —— 本仓库复用的标签库解析器、
  托管块编辑与安装器分层。
- **Google Antigravity** —— 宿主，以及本插件挂载的 customization 系统
  （`~/.gemini/config`、插件包、hooks、rules）。

本仓库代码采用 MIT 许可（见 [`LICENSE`](LICENSE)）。来自上游的文本归其原作者所有，
详见 [`ATTRIBUTION.md`](ATTRIBUTION.md)。

---

<div align="center">
<sub>gemini-prompt-patcher 0.7.0 · MIT · built on <a href="https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher">WorkBuddy-Prompt-Patcher</a> and <a href="https://github.com/SiqYin/DSH-Prompt-Patcher">dsh-prompt-patcher</a></sub>
</div>
