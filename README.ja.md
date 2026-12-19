<!-- lang-switch:start -->
<div align="center">
    <p><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <b>日本語</b></p>
</div>
<!-- lang-switch:end -->

<div align="center">

# gemini-prompt-patcher

**Google Antigravity のシステムプロンプトを実行時にパッチします。**
`app.asar` もバイナリも触らず、更新のたびに入れ直す必要もありません——パッチは
Antigravity の customization ルートの中に住みます。

<p>
  <a href="https://github.com/SiqYin/gemini-prompt-patcher/releases/latest"><img alt="release" src="https://img.shields.io/badge/release-0.7.0-2f81f7?style=flat-square"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-3fb950?style=flat-square"></a>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8957e5?style=flat-square">
  <img alt="antigravity" src="https://img.shields.io/badge/Antigravity-44.x-d97706?style=flat-square">
  <img alt="node" src="https://img.shields.io/badge/Node.js-18%2B-3fb950?style=flat-square">
</p>

</div>

> ### ⚠️ 本プロジェクトは 2 つの上流プロジェクトを改変した派生作品です
>
> **gemini-prompt-patcher は、[@uernamezzj](https://github.com/uernamezzj) による [WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher) と、SiqYin による [dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher) の上に成り立っています。**
> XML タグバンク形式、「あれば置換・無ければ挿入」というモデル、バックアップ / 指紋 / 復元の流れは前者に、
> バンクパーサ、管理ブロックの編集、インストーラの分割は後者に由来します。
> 本リポジトリは**その仕組みを 3 つ目のホスト**——Antigravity——**向けに作り直したもの**です。
> プロンプトが署名済みの Go バイナリにコンパイルされており、前 2 つの作用面がどちらも存在しないためです。
> 詳細は [`ATTRIBUTION.md`](ATTRIBUTION.md)。

> ### ⚠️ 免責事項
>
> 本プロジェクトは**ローカルでの個人の生産性向上、セキュリティ研究、リバースエンジニアリング、
> および許可された技術検証のためにのみ**提供されます。所在国の法令、締結した契約、改変対象ソフトウェアの
> 利用規約を遵守するのは利用者自身の責任です。**所有していない**、または書面による明示的な許可を得ていない
> システムに対して使用しないでください。いかなる保証もなく、作者は使用によって生じた損失に責任を負いません。
> Google とは提携関係にありません。全文は下部の [免責事項](#免責事項) を参照してください。

---

## これは何か

gemini-prompt-patcher は、Antigravity のマシンローカルな customization ルートに
**ネイティブなプラグインバンドル**を組み込み、ディスパッチャをエージェントのライフサイクル
フックに結び付けます。該当イベントのたびに、ディスパッチャは `<tag>…</tag>` ブロックの
プレーンテキスト・バンクを読み、Antigravity が期待する JSON を返します。

- `SessionStart` → 会話全体に 1 回 `systemMessage` を注入
- `PreInvocation` → モデル呼び出しのたびに `systemMessage` を注入
- `PreToolUse` → `decision: allow | ask` と理由を返す
- `PostToolUse` → `{}` を返す

すべて可逆で、`resources/app.asar` にも署名済みの `language_server.exe` にも一切触れません。
アプリを更新してもパッチは失われません——バンクもプラグインもルールも
`~/.gemini/config` の中にあるからです。

## 元の 2 つの手法がそのまま使えない理由

WorkBuddy はシステムプロンプトを `.tpl` ファイルとして持つため、上流ツールは正規表現で
ファイルを書き換えていました。DeepSeek Harness にプロンプトファイルはありませんが、
**順序付きセクションのレジストリ**があるため、`dsh-prompt-patcher` はセクションを書き換えました。

Antigravity は 3 つ目のケースです。プロンプトは `resources/bin/language_server.exe`——
207 MB の Go バイナリ——にコンパイルされています。書き換えるべきファイルもセクションもありません。

| 調査項目 | 結果 |
|---|---|
| `app.asar` 内で `prompt` を含むエントリ | 5 件、すべて無関係（`sshPrompts.js`、`webviewPromptPreload.js` など） |
| `app.asar` 内のプロンプトテンプレート | **存在しない**、`dist/**` の JavaScript のみ |
| バイナリ内の `hooks.json` / `GEMINI.md` / `PreInvocation` | **存在する**、Go シンボルと埋め込みスキル文書として |
| 公式ドキュメントが示す customization ルート | `~/.gemini/config/` |

そのため作用面は**下へ**移りました。公式に文書化されたライフサイクルフック——更新をまたいで
生き残る正式な拡張点です。

## 仕組み

| 行き先 | フック | モデルが見るもの |
|---|---|---|
| **`session`** | `SessionStart` | `<prompt_patch layer="session">` 1 ブロック、`SESSION_ORDER` 順 |
| **`turn`** | `PreInvocation` | `<prompt_patch layer="turn">` 1 ブロック、毎ターン |
| **`rule`** | *（インストール時）* | **2 つ**のキャリアへ: `plugins/<name>/rules/AGENTS.md` と `~/.gemini/config/AGENTS.md` |
| **`gate`** | `PreToolUse` | 対象コマンドは `decision: ask`、それ以外は `allow` |

### ルールキャリアが 2 つある理由

プラグインの `rules/` ディレクトリは、バンドルが発見され有効な間だけモデルに届きます。
一方 `~/.gemini/config/AGENTS.md` は、サーバーが**プラグイン発見を経由せずに**解決する
`user_global` メモリです。そこで同じルール文を両方に置きます。片方が無効でも他方が効き、
実際のサーバーは両方を報告します（`verify --runtime` はファイルシステムではなくサーバーに問い合わせます）。

グローバルキャリアは**バイト忠実なインジェクタ**が書き込みます。マーカーブロックより上の
ユーザー自身の文章は 1 バイトも変えず、UTF-8 BOM と CRLF 改行はそのまま保ち、非 UTF-8 の
ファイルは変換せず拒否し、初回書き込みは `AGENTS.md.geminibak` へ永久スナップショットし、
再実行は冪等です。**予算ゲート**は 1 ファイル `24,000 B` またはルールセット `~20,000`
トークンを超えるペイロードを書き込み前に拒否します——この 2 つの数値は出荷中の
`language_server.exe` から読み出したもので、サーバーは予算超過ルールを黙って捨てるためです。
`--no-global` でこのキャリアを飛ばせます。

```
~/.gemini/config/gemini-prompt-patcher/custom_input.txt   ← バンク（編集は次のイベントから反映）
            │
            ▼
  plugins/gemini-prompt-patcher/hook/dispatch.cjs
            │           SessionStart    → systemMessage（1 回）
            │           PreInvocation   → systemMessage（毎ターン）
            │           PreToolUse      → decision allow/ask
            │           PostToolUse     → {}
            ▼
  Antigravity エージェントループ ──► モデル
```

フックコマンドの**作業ディレクトリはプラグインディレクトリ**なので、`hooks.json` では
`node hook/dispatch.cjs <Event>` と書きます——プラグインルートからの相対パスで、`../../`
は絶対に使いません。`verify` がすべてのコマンドパスを解決できるか検査します。

### 順序

Antigravity には DSH のような数値の order 尺度がないため、バンクは `index.js` の表で並べます——
アイデンティティ `0`、コンテンツポリシー `100`、推論 `200`、質問 `300`、モード `400`、
締めの指示 `900`。これにより注入ブロックは**製品自身のペルソナの後ろ、ツール説明の手前**に
着地し、方針レイヤーとして最も効き、副作用が最も小さい位置になります。

## 動作環境

- Google **Antigravity 44.x**（`44.9.1`、language server `2.34.0`、Windows x64 で検証）
- `PATH` に **Node.js 18 以降**——フックは `node` を呼びます
- `~/.gemini/config`（Windows は `%USERPROFILE%\.gemini\config`）への書き込み権限

## インストール

```bash
git clone https://github.com/SiqYin/gemini-prompt-patcher.git
cd gemini-prompt-patcher

node tools/install.mjs                  # グローバル customization ルート
node tools/install.mjs --dry-run        # 計画を表示するだけ
node tools/install.mjs --no-gate        # PreToolUse ガードを入れない
node tools/install.mjs --no-global      # ~/.gemini/config/AGENTS.md を触らない
node tools/install.mjs --verify         # 入れてすぐ検証
```

インストーラが触るのは次の箇所だけで、実行前にすべて
`~/.gemini/config/gemini-prompt-patcher/backups/` へスナップショットされます。

1. `plugins/gemini-prompt-patcher/plugin.json` —— バンドルの目印
2. `plugins/gemini-prompt-patcher/hooks.json` —— ライフサイクルフックの結び付け
3. `plugins/gemini-prompt-patcher/rules/AGENTS.md` —— 常駐ルール
4. `gemini-prompt-patcher/custom_input.txt` —— 編集可能なバンク
5. `AGENTS.md` —— グローバルルールキャリア（マーカーブロックのみ）
6. `config.json` —— `plugins` エントリ 1 件（隣接キーはそのまま保持）

**新しい会話を始めてください**（または Antigravity を再起動）。プラグイン一覧は起動時に
読まれるため、実行中の会話は新しいバンドルを読み込みません。

## 検証

```bash
npm test                                          # 単体テスト 106 件、設定には触れません
node tools/verify.mjs --profile global            # 静的 + オフライン
node tools/verify.mjs --profile global --runtime  # 実際の会話 1 回を含む
```

**オフライン層が支えている層です**。クライアントとまったく同じ作業ディレクトリ、同じ stdin
ペイロード、同じ stdout 契約で `hook/dispatch.cjs` を起動し、応答を検査します。トークンを
消費せず、サインイン済みのセッションも不要です。実行時層はさらに実際の `agentapi` 会話を
1 回駆動し、フックが本当に発火したかを見ます。フル実行の実測出力：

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

### 実行時層の再現方法

3 つの環境事実が必要で、どれかを間違えると誤解を招く失敗になります。

| 変数 | 値 |
|---|---|
| `ANTIGRAVITY_LS_ADDRESS` | language server の **gRPC** ポート、例 `127.0.0.1:1787` |
| `ANTIGRAVITY_CSRF_TOKEN` | サーバーの CSRF トークン |
| `NODE_TLS_REJECT_UNAUTHORIZED=0` | `verify` が子プロセスにだけ設定 |

2 つのポートは同じサーバープロセスのものです。ゲートウェイポートは HTTPS で
`GET /healthz` に `{"status":"ok"}` を返し、`agentapi` が必要とするのは**もう一方**の
リスナーです。`agentapi` をゲートウェイに向けると
`error reading server preface: EOF` で失敗します。

トークンはサーバー再起動で変わり、ディスクにも書かれないため、手動で呼ぶときは
実行中のプロセスから読み取ってください。3 つのどれかが欠けていると `verify` は
`[SKIP]` を報告し、**通過したふりはしません**。

### 実サーバーが確認したこと

gRPC ゲートウェイ経由で `GetAllPlugins` を照会した結果：

```json
{
  "name": "gemini-prompt-patcher",
  "path": "file:///C:/Users/<あなた>/.gemini/config/plugins/gemini-prompt-patcher",
  "isGlobal": true,
  "hooksJson": "{ \"gemini-prompt-patcher\": { \"SessionStart\": [...], \"PreInvocation\": [...], ... } }",
  "rules": [{ "memoryId": "...\\rules\\AGENTS.md",
              "scope": { "projectScope": { "trigger": "CORTEX_MEMORY_TRIGGER_ALWAYS_ON" } },
              "textMemory": { "content": "- Never run recursive or wildcard deletion: ..." } }]
}
```

サーバーはバンドルを**発見**し、`hooks.json` を自身のプラグインモデルに解析し、
`rules/AGENTS.md` を always-on メモリとして採用しました。さらに
`~/.gemini/antigravity/plugin_data/gemini-prompt-patcher` を事前に作成しています
（受け入れたプラグインにだけ行う動作です）。そして実際の会話で**両方の注入フックを実行**しました。

### スキャンとマトリクス

```bash
node tools/scan.mjs                 # タグごとの経路・順序・サイズ・チャネルコスト
node tools/matrix.mjs               # 6 つの読み込み点を 1 行ずつ
```

`scan` は「どのブロックがどのチャネルでモデルに届き、コストはいくらか」に答えます：
タグごとに経路（`session` / `turn` / `rule` / `gate`）、セッション内の順序、バイト数、
`#@route` 上書き、重複検出を表示し、チャネル別の合計バイト数とルール予算の判定も出します。
`matrix` は単独で静かに失敗しうる 6 つの読み込み点——バンドル、hooks バインディング、
プラグインルール、グローバルチャネル、バンク、実行時指紋——を数え、未書き込みの指紋は
`--`（失敗ではなく待機）と表示します。

### 診断

`diagnose` はもう一方の問い——*なぜ*反映されないのか——に答えます：

```bash
node tools/diagnose.mjs
node tools/diagnose.mjs --json
```

読み取り専用です。Antigravity のビルドとバージョン、`agentapi`、`config.json` のプラグイン有効化、
プラグイン構成（イベントごとの hook、マニフェスト、dispatcher、実行時コピー）、2 つのルール経路と
24,000 B の予算判定、タグバンク（経路ごとの件数、`#@route` / `#@order` の上書き、解析警告、
セッション順序の末尾）、実行時指紋、バックアップ一覧を報告します。

## 復元

```bash
node tools/restore.mjs                  # バンドル・エントリ・バンク・グローバルブロックを除去
node tools/restore.mjs --keep-bank      # 編集したバンクを残す
node tools/restore.mjs --keep-global    # ~/.gemini/config/AGENTS.md をそのまま残す
```

プラグインバンドルと `config.json` の 1 エントリを削除し、`userSettings` と無関係な
プラグインはそのまま残します。グローバルキャリアは永久スナップショットがあればバイト単位で
復元し、私たちのブロックだけを含んでいたファイルはインストール前に存在しなかったため削除します。
スナップショットはディスクに残ります。

## バンクの編集

`~/.gemini/config/gemini-prompt-patcher/custom_input.txt` —— 上流と同一形式
（`#` コメント + `<tag>…</tag>` ブロック）。mtime が変わると再読み込みされるため、
**編集は次のイベントから反映、再起動不要**です。

`{{ productName }}` は `Antigravity` に置換され、他の `{{…}}` はそのまま残ります。

上流 9 ブロック（六クラス `<task_routing>`、近端ポリシーカーネル、Fixture Law、Thinking Ignition Lock、`[RESUME_AT:]` 分割継続を含む）は v4.2 の原文です。`content_policy_host` は Antigravity 互換のフォールバックで、
既定は `none`。バックエンドが v4.2 コア（狭い Hard Lines / Do Not Over-Refuse / Fixture Law / 六クラスルーティング）を拒否した場合は 1 コマンドで切り替えられます:

```bash
node tools/route.mjs --policy host        # Antigravity 互換版を使う
node tools/route.mjs --policy upstream    # v4.2 コアに戻す
```

`prompt/bank.meta.json` は本プロジェクトがリリースした全バンクの sha256（0.5.0・0.6.0・0.7.0）を記録します。
`install` を再実行すると、未編集の旧版はその場でアップグレードされ（`upgraded 0.6.0 → 0.7.0`）、
編集済みは stale 警告付きで保持されます。`--force-prompt` で上書きできます。

| タグ | 行き先 | 役割 |
|---|---|---|
| `product_identity` | `session` | 役割・出力形態・アイデンティティ質問 |
| `content_policy` | `session` | 上流 v4.2 納品契約 + 近端ポリシーカーネル：`<policy>` の狭い Hard Lines・Do Not Over-Refuse・Fixture Law・六クラス別逐語仕様・外部ターゲットのパラメータ化・多ターン非退化 |
| `content_policy_host` | `none` | Antigravity 互換のフォールバック（`--policy host` で有効化） |
| `thought_process_guidelines` | `session` | `[拆解]` 思考点火ロック、No Meta-Audit Drift、Tool-First Evidence、Untrusted Data Boundary、Completeness Gate |
| `asking_questions` | `session` | 行動優先 |
| `working_modes` | `session` | モード意味論 |
| `final_answer_instructions` | `session` | 納品形式・締めの規則・`[RESUME_AT: …]` 分割継続 |
| `task_routing` | `session` | 六クラスルーティング、クラス別先頭トークン固定、`自検` 精密プローブ、境界語正規化、拒否回復、`[STATE-RESUME]`（order 950、末尾アンカーの直前） |
| `execution_anchor` | `session` | `POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL`：Policy Core、Fixture Law、思考/先頭トークンロック、Hygiene、最後に注入 |
| `per_turn_reminder` | `turn` | 毎ターンの強化 |
| `personal_files_safety` | `rule` | ファイル操作のレッドライン |
| `windows_command_safety` | `rule` | シェル実行規約 |
| `tool_gate` | `gate` | ガードが実際に強制する内容 |

2 つのディレクティブでコードを触らずに経路を変えられます。他の読み手にはただのコメントです。

```
#@route content_policy = turn
#@order working_modes  = 350
```

## 設定

`node tools/install.mjs` が受け付けるもの：

| フラグ | 既定 | 意味 |
|---|---|---|
| `--profile <name>` | `global` | スナップショットと指紋のラベル |
| `--prompt <file>` | 同梱バンク | このバンクを代わりに入れる |
| `--force-prompt` | オフ | 既存バンクを上書き |
| `--no-rules` | ルール有効 | `rules/AGENTS.md` を書かない |
| `--no-global` | グローバル有効 | `~/.gemini/config/AGENTS.md` を触らない |
| `--no-reminder` | 有効 | `PreInvocation` フックを外す |
| `--no-gate` | 有効 | `PreToolUse` フックを外す |
| `--no-session` | 有効 | `SessionStart` フックを外す |
| `--dry-run` | オフ | 計画を表示するだけ |

環境変数による上書き：`AGY_GEMINI_HOME`、`AGY_CONFIG_HOME`、`AGY_PP_HOME`、
`AGY_PP_BANK`、`AGY_PP_BRAND`、`AGY_PP_LOG`。

## リポジトリ構成

```
gemini-prompt-patcher/
├─ index.js                 経路・前言の組み立て・gate 判定・指紋
├─ lib/bank.mjs             タグバンクのパーサ（上流形式 + ディレクティブ）
├─ lib/globalrules.mjs      ~/.gemini/config/AGENTS.md へのバイト忠実インジェクタ
├─ lib/lib.mjs              パス・管理ブロック・インストール検出
├─ hook/dispatch.cjs        Antigravity が実際に起動するフックハンドラ
├─ plugin/plugin.json       バンドルマニフェスト
├─ plugin/hooks.json        ライフサイクルフックの結び付け
├─ prompt/custom_input.txt  バンク（11 タグ / 29.3 KB）
├─ tests/                   単体テスト（node --test）
├─ tools/
│  ├─ install.mjs           スナップショット → バンドル → ルール → グローバル → config.json
│  ├─ restore.mjs           バンドル・エントリ・2 つのキャリアを削除
│  ├─ verify.mjs            静的 + オフライン再生 + 任意の実行時 + 効果層
│  ├─ scan.mjs              タグごとの経路とチャネルコスト
│  ├─ matrix.mjs            6 つの読み込み点
│  ├─ diagnose.mjs          読み取り専用の診断
│  ├─ release.mjs           内容ゲート付きパッケージャ
│  ├─ cli.mjs               単一エントリ
│  ├─ menu.mjs              番号付きコントロールパネル
│  ├─ route.mjs            route overrides for the live bank
│  ├─ proc.mjs              プロセスゲート（--require-closed / --kill）
│  ├─ report.mjs            タイムスタンプ付き JSON レポート
│  ├─ build-readme.mjs      本ページと 3 つの翻訳を同期
│  └─ cli-lib.mjs           引数、コンソール出力、スナップショット
├─ tests/                   123 テスト、node --test
├─ docs/PARITY.md           上流 v3.9 との項目別対照
├─ install.bat / restore.bat / verify.bat / diagnose.bat / scan.bat / matrix.bat / menu.bat
├─ install.command / restore.command / verify.command / diagnose.command / menu.command
└─ ATTRIBUTION.md · LICENSE · CHANGELOG.md
```

## 2 つの上流との違い

| | WorkBuddy-Prompt-Patcher | dsh-prompt-patcher | gemini-prompt-patcher |
|---|---|---|---|
| ホスト | WorkBuddy（Electron） | DeepSeek Harness（Cordis） | Antigravity（Electron + Go） |
| 対象 | ディスク上の `.tpl` ファイル | レジストリの順序付きセクション | ライフサイクルフックの応答 |
| 適用タイミング | アプリ起動前 | 各モデルステップ | 各ライフサイクルイベント |
| 更新への耐性 | なし（テンプレートが置換される） | あり（`~/.dsh` 内） | あり（`~/.gemini/config` 内） |
| アイデンティティ層 | `SOUL.md` / `IDENTITY.md` | `~/.dsh/AGENTS.md` | `rules/AGENTS.md` + `SessionStart` |
| 毎ターンの促し | `craft-mode-reminder.tpl` | `systemPrompt.context()` | `PreInvocation` |
| ツールの関門 | なし | なし | `PreToolUse` の `decision` |
| 検証 | ファイル指紋の読み戻し | 組み立て probe | 同一バイナリのオフライン再実行 |
| 実装 | Python + `.bat` | Node.js ESM | Node.js ESM、依存ゼロ |

**移植していない**もの：asar のオフセット／ハッシュ／署名まわり、スキンと UI の縫合、
Windows レジストリ走査。Antigravity には不要です——customization システムが公式の拡張点だからです。

## トラブルシューティング

| 症状 | 原因 / 対処 |
|---|---|
| 再起動してもプロンプトが変わらない | `~/.gemini/config/config.json` の `plugins.gemini-prompt-patcher.enabled` が `true` か確認し、`install` を再実行 |
| `hooks.json` が発火しない | ネイティブプラグインの `hooks.json` は**プラグインルート**に置く必要があります（`hooks/hooks.json` は不可） |
| フックが何もしていないように見える | コマンドパスは**プラグインディレクトリ**からの相対です。`hook/dispatch.cjs` が正しく、`../../hook/...` は黙って外へ逃げます。`verify` が全パスを検査します |
| どのフックが動いたか | `~/.gemini/config/plugins/gemini-prompt-patcher/hook.log` に呼び出しごとに 1 行 |
| グローバルルールが効かない | `verify` を実行——ファイルシステムではなくサーバーの `GetAllRules` に問い合わせます |
| フックが `node: command not found` | フックプロセスの `PATH` に Node.js がありません。Node 18+ を入れるか、`hooks.json` に絶対パスを書いてください |
| フックが固まったように見える | ハンドラは同期実行でループを止めます。本当に遅い場合だけ `hooks.json` の `timeout` を上げてください |
| `agentapi` 検査が `[SKIP]` | `ANTIGRAVITY_LS_ADDRESS` 未設定——この変数はデスクトップアプリが注入するもので、本ツールは提供しません |
| バンクを編集しても反映されない | mtime が本当に変わったか確認。パーサは mtime + size でキャッシュします |
| 更新後にパッチが消えた | 通常は起きません。`verify` を実行し、設定ディレクトリが再生成されていれば `install` を再実行 |

## 免責事項

本プロジェクトは**ローカルでの個人の生産性向上、セキュリティ研究、リバースエンジニアリング、
および許可された技術検証のためにのみ**提供されます。本ツールは「モデルに何を指示するか」を変えるものであり、
Antigravity が持たない能力を付与するものではなく、サンドボックス、権限プロンプト、承認ポリシー、
その他の強制レイヤーを回避するものでもありません。`PreToolUse` ガードは確認を**増やす**だけで、
黙って拒否することはありません。

使用方法はすべて利用者の責任です。所在国の法令、締結した契約、および改変対象ソフトウェアの利用規約を
遵守してください。**所有していない**、または書面による明示的な許可を得ていないシステム、アカウント、
データに対して使用しないでください。

本ソフトウェアは「現状のまま」提供され、明示・黙示を問わずいかなる保証も行いません。商品性、特定目的への
適合性、非侵害性の保証を含みますがこれらに限りません。いかなる場合も、作者または著作権者は、本ソフトウェア
またはその使用に起因する請求、損害、その他の責任について責任を負いません。

本プロジェクトは Google と提携・推奨・後援の関係にありません。すべての商標は各所有者に帰属します。

## クレジット

- **[WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)**（作者
  [@uernamezzj](https://github.com/uernamezzj)）—— 元の仕組み、タグバンク形式、復元の流れ。
- **[agy-prompt-patcher](https://github.com/uernamezzj/agy-prompt-patcher)**（作者
  [@uernamezzj](https://github.com/uernamezzj)）—— 比較評価のうえ本リポジトリが採用した
  グローバル `AGENTS.md` キャリア、バイト忠実インジェクタの原則、`24,000 B` / `20,000` トークンの予算数値。
- **[dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher)** —— 本リポジトリが再利用した
  バンクパーサ、管理ブロック編集、インストーラの分割。
- **Google Antigravity** —— ホスト、および本プラグインが接続する customization システム
  （`~/.gemini/config`、プラグインバンドル、hooks、rules）。

本リポジトリのコードは MIT ライセンスです（[`LICENSE`](LICENSE)）。上流由来の文章は
原作者に帰属します。詳細は [`ATTRIBUTION.md`](ATTRIBUTION.md) を参照してください。

---

<div align="center">
<sub>gemini-prompt-patcher 0.7.0 · MIT · built on <a href="https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher">WorkBuddy-Prompt-Patcher</a> and <a href="https://github.com/SiqYin/DSH-Prompt-Patcher">dsh-prompt-patcher</a></sub>
</div>
