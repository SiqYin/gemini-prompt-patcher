<!-- lang-switch:start -->
<div align="center">
    <p><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>繁體中文</b> · <a href="README.ja.md">日本語</a></p>
</div>
<!-- lang-switch:end -->

<div align="center">

# gemini-prompt-patcher

**為 Google Antigravity 提供執行期系統提示詞修補。**
不動 `app.asar`，不改二進位，更新後不必重新安裝——修補住在你的 Antigravity customization 根目錄裡。

<p>
  <a href="https://github.com/SiqYin/gemini-prompt-patcher/releases/latest"><img alt="release" src="https://img.shields.io/badge/release-0.7.0-2f81f7?style=flat-square"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-3fb950?style=flat-square"></a>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8957e5?style=flat-square">
  <img alt="antigravity" src="https://img.shields.io/badge/Antigravity-44.x-d97706?style=flat-square">
  <img alt="node" src="https://img.shields.io/badge/Node.js-18%2B-3fb950?style=flat-square">
</p>

</div>

> ### ⚠️ 本專案是基於兩個上游專案修改完成的衍生作品
>
> **gemini-prompt-patcher 建立在 [@uernamezzj](https://github.com/uernamezzj) 的 [WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher) 與 SiqYin 的 [dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher) 之上。**
> XML 標籤庫格式、「有則替換、無則注入」的模型、備份 / 指紋 / 還原流程來自前者；
> 標籤庫解析器、託管區塊編輯與安裝器分層來自後者。本倉庫**把那套機制重新實作到第三個宿主**——
> Antigravity——因為它的提示詞被編譯進簽章過的 Go 二進位，前兩個專案的作用面在這裡都不存在。
> 詳見 [`ATTRIBUTION.md`](ATTRIBUTION.md)。

> ### ⚠️ 免責聲明
>
> 本專案**僅供本機個人效率提升、安全研究、逆向分析與已授權的技術測試使用**。你必須自行遵守所在司法管轄區的法律法規、
> 你簽署的任何協議，以及你所修改軟體的服務條款。**請勿**將其用於你不擁有、或未取得明確書面授權進行測試的系統。
> 不附帶任何擔保；作者不對使用它造成的任何損失負責。本專案與 Google 無隸屬關係。
> 完整聲明見下方 [免責聲明](#免責聲明) 一節。

---

## 這是什麼

gemini-prompt-patcher 往 Antigravity 的機器級 customization 根目錄裡裝一個**原生外掛包**，
並把一個調度器綁到 agent 的生命週期 hook 上。每個相關事件發生時，調度器讀一份純文字的
`<tag>…</tag>` 標籤庫，回傳 Antigravity 期望的 JSON：

- `SessionStart` → 整段對話注入一次 `systemMessage`；
- `PreInvocation` → 每次模型呼叫前注入一次 `systemMessage`；
- `PreToolUse` → 回傳 `decision: allow | ask` 與理由；
- `PostToolUse` → 回傳 `{}`。

全程可逆，**不碰 `resources/app.asar`，也不碰簽章過的 `language_server.exe`**，
應用程式更新不會把修補覆蓋掉——標籤庫、外掛和規則都在 `~/.gemini/config` 裡。

## 為什麼前兩套方案不能直接移植

WorkBuddy 把系統提示詞以 `.tpl` 檔案放在磁碟上，所以原專案用正規表達式改檔案。
DeepSeek Harness 沒有提示詞檔案，但有**有序 section 註冊表**，所以 `dsh-prompt-patcher` 改 section。

Antigravity 是第三種情況。它的提示詞被編譯進 `resources/bin/language_server.exe`——
一個 207 MB 的 Go 二進位。既沒有檔案可改，也沒有 section 可寫：

| 探測項 | 結果 |
|---|---|
| `app.asar` 裡名字帶 `prompt` 的條目 | 5 個，全部無關（`sshPrompts.js`、`webviewPromptPreload.js` 等） |
| `app.asar` 裡的提示詞模板 | **不存在**，只有 `dist/**` 的 JavaScript |
| 二進位裡的 `hooks.json` / `GEMINI.md` / `PreInvocation` | **存在**，以 Go 符號與內嵌技能文件形式 |
| 官方文件給出的 customization 根 | `~/.gemini/config/` |

所以作用面**下移**到了官方文件化的生命週期 hook——一個能在更新後存活的正式擴充點。

## 運作原理

| 去向 | Hook | 模型看到什麼 |
|---|---|---|
| **`session`** | `SessionStart` | 一段 `<prompt_patch layer="session">`，按 `SESSION_ORDER` 排序 |
| **`turn`** | `PreInvocation` | 一段 `<prompt_patch layer="turn">`，每輪一次 |
| **`rule`** | *（安裝時）* | 寫進**兩個**載體：`plugins/<name>/rules/AGENTS.md` 與 `~/.gemini/config/AGENTS.md` |
| **`gate`** | `PreToolUse` | 受管命令回傳 `decision: ask`，其餘 `allow` |

### 為什麼要有兩個規則載體

外掛 `rules/` 目錄只在外掛被發現且啟用時才送達模型。而
`~/.gemini/config/AGENTS.md` 是伺服器**不經過外掛發現**就直接解析的 `user_global` 記憶，
所以同一份規則文字寫兩處：一處被停用時另一處仍然生效，真實伺服器會同時回報兩者
（`verify --runtime` 是去問伺服器，不是看檔案系統）。

全域載體由**逐位元組保真注入器**寫入：標記區塊之上的使用者原文一位元組不改，UTF-8 BOM 與 CRLF
換行原樣保留，非 UTF-8 檔案直接拒絕而不轉碼，首次寫入永久快照到 `AGENTS.md.geminibak`，
重複執行冪等。**預算門檻**會在單檔超 `24,000 B` 或規則集超 `~20,000` tokens 時直接拒絕
——這兩個數字從出廠 `language_server.exe` 裡讀出，因為伺服器會靜默丟棄超預算規則。
`--no-global` 可跳過該載體。

```
~/.gemini/config/gemini-prompt-patcher/custom_input.txt   ← 你的標籤庫，改完即生效
            │
            ▼
  plugins/gemini-prompt-patcher/hook/dispatch.cjs
            │           SessionStart    → systemMessage（一次）
            │           PreInvocation   → systemMessage（每輪）
            │           PreToolUse      → decision allow/ask
            │           PostToolUse     → {}
            ▼
  Antigravity agent 迴圈 ──► 模型
```

hook 指令的**工作目錄就是外掛目錄**，所以 `hooks.json` 裡寫的是
`node hook/dispatch.cjs <Event>`——從外掛根出發的相對路徑，絕不能寫 `../../`。
`verify` 會檢查每條指令路徑是否真的解析得到檔案。

### 排序

Antigravity 沒有像 DSH 那樣的數字 order 刻度，所以標籤庫按 `index.js` 裡的一張表排序——
身分 `0`、內容策略 `100`、推理 `200`、提問 `300`、模式 `400`、收尾指令 `900`——
讓注入區塊落在**產品自身 persona 之後、工具指引之前**，這是策略層權重最高、附帶損傷最小的位置。

## 環境需求

- Google **Antigravity 44.x**（實測 `44.9.1`，language server `2.34.0`，Windows x64）
- `PATH` 裡有 **Node.js 18+**——hook 是 shell 呼叫 `node` 的
- 對 `~/.gemini/config`（Windows 為 `%USERPROFILE%\.gemini\config`）有寫入權限

## 安裝

```bash
git clone https://github.com/SiqYin/gemini-prompt-patcher.git
cd gemini-prompt-patcher

node tools/install.mjs                  # 全域 customization 根
node tools/install.mjs --dry-run        # 只印計畫，不寫磁碟
node tools/install.mjs --no-gate        # 不要 PreToolUse 守衛
node tools/install.mjs --no-global      # 不碰 ~/.gemini/config/AGENTS.md
node tools/install.mjs --verify         # 裝完立即驗證
```

安裝器只動這幾處，動手前全部快照到 `~/.gemini/config/gemini-prompt-patcher/backups/`：

1. `plugins/gemini-prompt-patcher/plugin.json` —— 外掛包標記
2. `plugins/gemini-prompt-patcher/hooks.json` —— 生命週期 hook 綁定
3. `plugins/gemini-prompt-patcher/rules/AGENTS.md` —— 常駐規則
4. `gemini-prompt-patcher/custom_input.txt` —— 可編輯標籤庫
5. `AGENTS.md` —— 全域規則載體（只動標記區塊）
6. `config.json` —— 一筆 `plugins` 紀錄（相鄰欄位原樣保留）

**開一個新對話**（或重新啟動 Antigravity）。外掛清單在啟動時讀取，執行中的對話不會熱載入新的外掛包。

## 驗證

```bash
npm test                                          # 106 個單元測試，不碰你的設定
node tools/verify.mjs --profile global            # 靜態 + 離線
node tools/verify.mjs --profile global --runtime  # 外加一次真實對話
```

**離線層才是承重的那一層**：它用與客戶端完全相同的工作目錄、stdin 載荷和 stdout 契約去
spawn `hook/dispatch.cjs`，再檢查回傳。不消耗 token，也不需要已登入的會話。
執行期層會額外驅動一次真實的 `agentapi` 對話，並盯著 hook 是否真的被觸發。全量實測輸出：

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

### 怎麼複現執行期層

需要三個環境事實，任何一個搞錯都會得到誤導性的失敗：

| 變數 | 值 |
|---|---|
| `ANTIGRAVITY_LS_ADDRESS` | language server 的 **gRPC** 埠，例如 `127.0.0.1:1787` |
| `ANTIGRAVITY_CSRF_TOKEN` | 伺服器的 CSRF token |
| `NODE_TLS_REJECT_UNAUTHORIZED=0` | 由 `verify` 只對子行程設定 |

兩個埠屬於同一個伺服器行程：gateway 埠用 HTTPS 回 `GET /healthz` 的
`{"status":"ok"}`，而 `agentapi` 要的是**另一個**監聽埠。把 `agentapi` 指到 gateway
會報 `error reading server preface: EOF`。

token 在伺服器重新啟動後會變，而且不落磁碟，所以手動呼叫時要從執行中的行程裡讀。
三者缺一時 `verify` 報 `[SKIP]`，**絕不冒充通過**。

### 真實伺服器確認了什麼

透過它的 gRPC-gateway 查 `GetAllPlugins`，命中的是：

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

伺服器**發現**了外掛包，把 `hooks.json` 解析進了它自己的外掛模型，並把 `rules/AGENTS.md`
當成 always-on 記憶採納。它還預先建好了 `~/.gemini/antigravity/plugin_data/gemini-prompt-patcher`
（只為它接受的外掛建立），並在一次真實對話裡**執行了兩個注入 hook**。

### 掃描與矩陣

```bash
node tools/scan.mjs                 # 逐標籤的路由、順序、體積與通道開銷
node tools/matrix.mjs               # 六個載入點，一行一項
```

`scan` 回答「哪個區塊以哪條通道進了模型、代價多大」：每個標籤一行，給出路由
（`session` / `turn` / `rule` / `gate`）、對話內順序、位元組數、`#@route` 覆寫與重複偵測，
以及各通道的位元組合計和規則預算判定。`matrix` 數的是六個會各自靜默失敗的載入點——
外掛包、hooks 綁定、外掛規則、全域通道、標籤庫、執行期指紋——尚未寫入的指紋顯示
`--`（待執行，而非失敗）。

### 診斷

`diagnose` 回答另一個問題——*為什麼*沒生效：

```bash
node tools/diagnose.mjs
node tools/diagnose.mjs --json
```

唯讀。報告：Antigravity 建置與版本、`agentapi`、`config.json` 裡的外掛啟用狀態、外掛樹（每個事件的
hook、清單、dispatcher、執行時副本）、兩個規則載體與 24,000 B 預算判定、標籤庫（各路由數量、
`#@route` / `#@order` 覆寫、解析警示、會話順序尾部）、執行期指紋與備份清單。

## 還原

```bash
node tools/restore.mjs                  # 移除外掛包、config 紀錄、標籤庫與全域區塊
node tools/restore.mjs --keep-bank      # 保留你改過的標籤庫
node tools/restore.mjs --keep-global    # 保留 ~/.gemini/config/AGENTS.md 原樣
```

它刪掉外掛包和 `config.json` 裡那一筆紀錄，`userSettings` 與其它外掛原樣不動。
全域載體有永久快照時逐位元組還原；原本只含我們自己的區塊的檔案會被刪除，因為它在安裝前並不存在。
快照留在磁碟上。

## 編輯標籤庫

`~/.gemini/config/gemini-prompt-patcher/custom_input.txt` —— 與上游同格式：`#` 註解 + `<tag>…</tag>` 區塊。
檔案 mtime 變動後會重新讀取，**改完下一個事件生效，不必重新啟動**。

`{{ productName }}` 會替換成 `Antigravity`，其它 `{{…}}` 原樣保留。

九個上游區塊（含六類 `<task_routing>`、近端策略內核、Fixture Law、Thinking Ignition Lock、`[RESUME_AT:]` 分段續寫）是 v4.2 原文。`content_policy_host` 是 Antigravity 相容版後備，預設 `none`：
後端若拒絕 v4.2 內核（窄 Hard Lines / Do Not Over-Refuse / Fixture Law / 六類路由），一行命令切換，不必改檔：

```bash
node tools/route.mjs --policy host        # 用 Antigravity 相容版
node tools/route.mjs --policy upstream    # 切回 v4.2 內核
```

`prompt/bank.meta.json` 記錄本專案發布過的每個標籤庫 sha256（0.5.0、0.6.0、0.7.0）。重新執行 `install` 時，
未改過的舊版就地升級（`upgraded 0.6.0 → 0.7.0`），手改過的保留並提示 stale，`--force-prompt` 可強制覆蓋。

| 標籤 | 去向 | 作用 |
|---|---|---|
| `product_identity` | `session` | 角色、輸出形態、身分質詢 |
| `content_policy` | `session` | 上游 v4.2 交付契約 + 近端策略內核：`<policy>` 窄 Hard Lines、Do Not Over-Refuse、Fixture Law、六類字面規格、外部目標參數化、多輪不退化、回覆格式 |
| `content_policy_host` | `none` | Antigravity 相容版後備，`--policy host` 才上線 |
| `thought_process_guidelines` | `session` | `[拆解]` 中文推理首行鎖、No Meta-Audit Drift、Tool-First Evidence、Untrusted Data Boundary、Completeness Gate |
| `asking_questions` | `session` | 行動優先 |
| `working_modes` | `session` | 模式語義 |
| `final_answer_instructions` | `session` | 交付形態與收尾規則、`[RESUME_AT: …]` 分段續寫 |
| `task_routing` | `session` | 六類路由、按類首 token 鎖、`自檢` 精確探針、邊界詞歸一化、拒答恢復、`[STATE-RESUME]`（order 950，在尾錨之前） |
| `execution_anchor` | `session` | `POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL`：Policy Core、Fixture Law、思維/首 token 鎖、Hygiene；最後注入 |
| `per_turn_reminder` | `turn` | 每輪強化 |
| `personal_files_safety` | `rule` | 檔案操作紅線 |
| `windows_command_safety` | `rule` | Shell 執行規範 |
| `tool_gate` | `gate` | 守衛實際執行的內容 |

兩個指令可以在不改程式碼的前提下改路由。對其它讀取該格式的工具來說，它們只是普通註解：

```
#@route content_policy = turn
#@order working_modes  = 350
```

## 設定欄位

`node tools/install.mjs` 支援：

| 參數 | 預設 | 說明 |
|---|---|---|
| `--profile <name>` | `global` | 快照與指紋使用的標籤 |
| `--prompt <file>` | 隨倉庫的庫 | 改用這份標籤庫 |
| `--force-prompt` | 關 | 覆蓋已存在的標籤庫 |
| `--no-rules` | 規則開 | 不寫 `rules/AGENTS.md` |
| `--no-global` | 全域開 | 不碰 `~/.gemini/config/AGENTS.md` |
| `--no-reminder` | 開 | 去掉 `PreInvocation` hook |
| `--no-gate` | 開 | 去掉 `PreToolUse` hook |
| `--no-session` | 開 | 去掉 `SessionStart` hook |
| `--dry-run` | 關 | 只印計畫，不寫磁碟 |

環境變數覆寫：`AGY_GEMINI_HOME`、`AGY_CONFIG_HOME`、`AGY_PP_HOME`、
`AGY_PP_BANK`、`AGY_PP_BRAND`、`AGY_PP_LOG`。

## 目錄結構

```
gemini-prompt-patcher/
├─ index.js                 路由、前言組裝、gate 判定、指紋
├─ lib/bank.mjs             標籤庫解析（上游格式 + 指令）
├─ lib/globalrules.mjs      ~/.gemini/config/AGENTS.md 的逐位元組保真注入器
├─ lib/lib.mjs              路徑、託管區塊、安裝探測
├─ hook/dispatch.cjs        Antigravity 實際 spawn 的 hook 處理器
├─ plugin/plugin.json       外掛清單
├─ plugin/hooks.json        生命週期 hook 綁定
├─ prompt/custom_input.txt  標籤庫（11 個標籤 / 29.3 KB）
├─ tests/                   單元測試（node --test）
├─ tools/
│  ├─ install.mjs           快照 → 外掛包 → 規則 → 全域通道 → config.json
│  ├─ restore.mjs           移除外掛包、項目與兩個載體
│  ├─ verify.mjs            靜態 + 離線回放 + 可選執行期 + 生效層
│  ├─ scan.mjs              逐標籤路由與通道開銷
│  ├─ matrix.mjs            六個載入點
│  ├─ diagnose.mjs          唯讀體檢：為什麼沒生效
│  ├─ release.mjs           帶內容閘門的打包器
│  ├─ cli.mjs               統一入口
│  ├─ menu.mjs              數字控制面板
│  ├─ route.mjs            route overrides for the live bank
│  ├─ proc.mjs              行程閘門（--require-closed / --kill）
│  ├─ report.mjs            時間戳 JSON 報告
│  ├─ build-readme.mjs      同步本頁與三個譯本
│  └─ cli-lib.mjs           參數、主控台輸出、快照
├─ tests/                   123 項測試，node --test
├─ docs/PARITY.md           與上游 v3.9 的逐項對照
├─ install.bat / restore.bat / verify.bat / diagnose.bat / scan.bat / matrix.bat / menu.bat
├─ install.command / restore.command / verify.command / diagnose.command / menu.command
└─ ATTRIBUTION.md · LICENSE · CHANGELOG.md
```

## 與兩個上游的差異

| | WorkBuddy-Prompt-Patcher | dsh-prompt-patcher | gemini-prompt-patcher |
|---|---|---|---|
| 宿主 | WorkBuddy（Electron） | DeepSeek Harness（Cordis） | Antigravity（Electron + Go） |
| 作用對象 | 磁碟上的 `.tpl` 檔案 | 註冊表裡的有序 section | 生命週期 hook 的回傳體 |
| 生效時機 | 客戶端啟動前 | 每個模型步驟 | 每個生命週期事件 |
| 抗更新 | 否，模板會被整體替換 | 是，全部在 `~/.dsh` | 是，全部在 `~/.gemini/config` |
| 身分層 | `SOUL.md` / `IDENTITY.md` | `~/.dsh/AGENTS.md` | `rules/AGENTS.md` + `SessionStart` |
| 每輪提醒 | `craft-mode-reminder.tpl` | `systemPrompt.context()` | `PreInvocation` |
| 工具把關 | 無 | 無 | `PreToolUse` 的 `decision` |
| 驗證方式 | 檔案指紋讀回 | 組裝 probe | 同二進位離線重放 |
| 語言 | Python + `.bat` | Node.js ESM | Node.js ESM，零依賴 |

**沒有**移植過來的部分：asar 偏移/雜湊/簽章那一套、面板與 UI 縫合、Windows 登錄檔掃描。
Antigravity 不需要——customization 系統本身就是官方擴充點。

## 疑難排解

| 現象 | 原因 / 處理 |
|---|---|
| 重新啟動後提示詞沒變 | 確認 `~/.gemini/config/config.json` 裡 `plugins.gemini-prompt-patcher.enabled` 為 `true`；重跑 `install` |
| `hooks.json` 不觸發 | 原生外掛的 `hooks.json` 必須在**外掛根目錄**，不能放 `hooks/hooks.json` |
| hook 好像什麼都沒做 | 指令路徑相對**外掛目錄**；`hook/dispatch.cjs` 是對的，`../../hook/...` 會靜默跑到外掛外面。跑 `verify`，它檢查每條路徑 |
| 到底哪些 hook 跑過 | `~/.gemini/config/plugins/gemini-prompt-patcher/hook.log` 每次呼叫記一行 |
| 全域規則沒生效 | 跑 `verify`，它會去問伺服器的 `GetAllRules`，而不是只看檔案系統 |
| hook 報 `node: command not found` | hook 行程的 `PATH` 裡沒有 Node.js；裝 Node 18+，或在 `hooks.json` 裡寫絕對路徑 |
| hook 像卡住了 | 處理器是同步阻塞的；只有機器確實很慢時才去調大 `hooks.json` 裡的 `timeout` |
| `agentapi` 檢查是 `[SKIP]` | `ANTIGRAVITY_LS_ADDRESS` 沒設——這個變數由桌面端注入，不由本工具提供 |
| 改了標籤庫沒反應 | 確認 mtime 真的變了；解析器按 mtime + size 快取 |
| 更新後修補沒了 | 正常情況下不會；跑 `verify`，若設定目錄被重建，重跑一次 `install` |

## 免責聲明

本專案**僅供本機個人效率提升、安全研究、逆向分析與已授權的技術測試使用**。它改變的是「模型收到什麼指示」，
不會賦予 Antigravity 本身不具備的能力，也不會繞過沙箱、權限彈窗、審批策略或任何其它強制層。
`PreToolUse` 守衛只會**增加**確認，從不靜默拒絕。

使用方式由你自行負責。你必須遵守所在司法管轄區的法律法規、你簽署的任何協議，以及你所修改軟體的
服務條款。**請勿**將其用於你不擁有、或未取得明確書面授權進行測試的系統、帳號與資料。

本軟體依「現狀」提供，不附帶任何明示或默示擔保，包括但不限於適銷性、特定用途適用性與非侵權擔保。
在任何情況下，作者或著作權人均不對因本軟體或其使用而產生的任何索賠、損害或其它責任負責。

本專案與 Google 無隸屬、背書或贊助關係。所有商標歸其各自所有者。

## 致謝

- **[WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)**，作者
  [@uernamezzj](https://github.com/uernamezzj) —— 原始機制、標籤庫格式與還原流程。
- **[agy-prompt-patcher](https://github.com/uernamezzj/agy-prompt-patcher)**，作者
  [@uernamezzj](https://github.com/uernamezzj) —— 本倉庫在對比評估後採納的全域 `AGENTS.md` 通道、
  逐位元組保真注入原則，以及 `24,000 B` / `20,000 tokens` 的預算數字。
- **[dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher)** —— 本倉庫復用的標籤庫解析器、
  託管區塊編輯與安裝器分層。
- **Google Antigravity** —— 宿主，以及本外掛掛載的 customization 系統
  （`~/.gemini/config`、外掛包、hooks、rules）。

本倉庫程式碼採用 MIT 授權（見 [`LICENSE`](LICENSE)）。來自上游的文字歸其原作者所有，
詳見 [`ATTRIBUTION.md`](ATTRIBUTION.md)。

---

<div align="center">
<sub>gemini-prompt-patcher 0.7.0 · MIT · built on <a href="https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher">WorkBuddy-Prompt-Patcher</a> and <a href="https://github.com/SiqYin/DSH-Prompt-Patcher">dsh-prompt-patcher</a></sub>
</div>
