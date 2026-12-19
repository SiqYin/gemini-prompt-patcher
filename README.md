<!-- lang-switch:start -->
<div align="center">
    <p><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a></p>
</div>
<!-- lang-switch:end -->

<div align="center">

# gemini-prompt-patcher

**Runtime system-prompt patching for Google Antigravity.**
No `app.asar` surgery, no binary rewriting, no reinstall after every update — the
patch lives in your Antigravity customization root.

<p>
  <a href="https://github.com/SiqYin/gemini-prompt-patcher/releases/latest"><img alt="release" src="https://img.shields.io/badge/release-0.7.0-2f81f7?style=flat-square"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-MIT-3fb950?style=flat-square"></a>
  <img alt="platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-8957e5?style=flat-square">
  <img alt="antigravity" src="https://img.shields.io/badge/Antigravity-44.x-d97706?style=flat-square">
  <img alt="node" src="https://img.shields.io/badge/Node.js-18%2B-3fb950?style=flat-square">
</p>

</div>

> ### ⚠️ This is a derivative work
>
> **gemini-prompt-patcher is built on top of [WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher) by [@uernamezzj](https://github.com/uernamezzj) and [dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher) by SiqYin.**
> The XML tag-bank format, the *replace-first, inject-when-absent* model, and the
> backup / fingerprint / restore workflow originate with the former; the bank
> parser, the managed-block editor, and the installer split come from the latter.
> This repository **re-expresses that mechanism for a third host** — Antigravity —
> because its prompt is compiled into a signed Go binary, so neither of the
> previous two patch surfaces exists. Full details: [`ATTRIBUTION.md`](ATTRIBUTION.md);
> the feature-by-feature comparison with upstream v4.2 is [`docs/PARITY.md`](docs/PARITY.md).

> ### ⚠️ Disclaimer
>
> This tool is provided **solely for local personal productivity, security research, reverse engineering, and
> authorized technical testing**. You are responsible for complying with the laws of your jurisdiction, with any
> contract you have signed, and with the terms of service of any software you modify. Do not use it on systems
> you do not own or lack written authorization to test. No warranty of any kind; the authors are not liable for
> any loss arising from its use. Not affiliated with or endorsed by Google. The full text is in the
> [Disclaimer](#disclaimer) section below.

---

## What it is

gemini-prompt-patcher installs a **native plugin bundle** into Antigravity's
machine-local customization root and binds a dispatcher to the agent's lifecycle
hooks. On every relevant event the dispatcher reads a plain-text bank of
`<tag>…</tag>` blocks and answers with the JSON Antigravity expects:

- `SessionStart` → one `systemMessage` for the whole conversation;
- `PreInvocation` → one `systemMessage` before every model call;
- `PreToolUse` → `decision: allow | ask` with a reason;
- `PostToolUse` → `{}`.

Everything is reversible, nothing inside `resources/app.asar` or the signed
`language_server.exe` is touched, and an application update does not undo the
patch — your bank, plugin and rules all live in `~/.gemini/config`.

## Why the previous two approaches do not transfer

WorkBuddy ships its system prompts as `.tpl` files, so the upstream patcher
rewrote files with a regex. DeepSeek Harness has no prompt files but does have an
ordered **section registry**, so `dsh-prompt-patcher` rewrote sections.

Antigravity is a third case. Its prompt is compiled into
`resources/bin/language_server.exe` — a 207 MB Go binary. There is no file to
edit and no section to rewrite:

| Probe | Result |
|---|---|
| `app.asar` entries mentioning `prompt` | 5, all unrelated (`sshPrompts.js`, `webviewPromptPreload.js`, …) |
| prompt templates in `app.asar` | **none** — only `dist/**` JavaScript |
| `hooks.json`, `GEMINI.md`, `PreInvocation` in the binary | **present**, as Go symbols and embedded skill docs |
| customization root the docs name | `~/.gemini/config/` |

So the patch surface moved **down**, to the documented lifecycle hooks — an
official extension point that survives updates.

## How it works

| Destination | Hook | What the model sees |
|---|---|---|
| **`session`** | `SessionStart` | one `<prompt_patch layer="session">` block, ordered by `SESSION_ORDER` |
| **`turn`** | `PreInvocation` | one `<prompt_patch layer="turn">` block, every turn |
| **`rule`** | *(install time)* | materialised into **two** carriers: `plugins/<name>/rules/AGENTS.md` and `~/.gemini/config/AGENTS.md` |
| **`gate`** | `PreToolUse` | `decision: ask` for guarded commands, `allow` otherwise |

### Two rule carriers, on purpose

The plugin `rules/` directory only reaches the model while the bundle is
discovered and enabled. `~/.gemini/config/AGENTS.md` is a **`user_global`**
memory the server resolves without consulting plugin discovery at all, so the
rule text is installed in both places: one keeps working if the other is
disabled, and a live server reports both (`verify --runtime` checks this by
asking the server, not by looking at the filesystem).

The global carrier is written by a **byte-fidelity injector**: the user's own
prose above the marked block is preserved byte for byte, a UTF-8 BOM and CRLF
line endings survive, a non-UTF-8 file is refused rather than transcoded, the
first write is snapshotted permanently to `AGENTS.md.geminibak`, and repeated
runs are idempotent. A **budget gate** refuses a payload over `24,000 B` per file
or `~20,000` tokens for the rule set — both read out of the shipping
`language_server.exe` — because the server drops over-budget rules silently.
`--no-global` skips this carrier.

```
~/.gemini/config/gemini-prompt-patcher/custom_input.txt   ← your bank, hot-reloaded
            │
            ▼
  plugins/gemini-prompt-patcher/hook/dispatch.cjs
            │           SessionStart    → systemMessage (once)
            │           PreInvocation   → systemMessage (every turn)
            │           PreToolUse      → decision allow/ask
            │           PostToolUse     → {}
            ▼
  Antigravity agent loop ──► model
```

Hook commands run with the **plugin directory as their working directory**, so
`hooks.json` names the dispatcher as `node hook/dispatch.cjs <Event>` — a relative
path from the plugin root, never `../../`. `verify` checks that every command path
still resolves.

### Ordering

Antigravity has no numeric order scale, so the bank is ordered by a table in
`index.js` — identity `0`, content policy `100`, reasoning `200`, questions
`300`, modes `400`, closing instructions `900` — which lands the injected block
**after** the product's own persona and **before** tool guidance, where a policy
layer carries the most weight with the least collateral damage.

## Requirements

- Google **Antigravity 44.x** (verified on `44.9.1`, language server `2.34.0`,
  Windows x64)
- **Node.js 18+** on `PATH` — the hooks shell out to `node`
- Write access to `~/.gemini/config` (`%USERPROFILE%\.gemini\config` on Windows)

## Install

```bash
git clone https://github.com/SiqYin/gemini-prompt-patcher.git
cd gemini-prompt-patcher

node tools/install.mjs                  # global customization root
node tools/install.mjs --dry-run        # show what would change
node tools/install.mjs --no-gate        # skip the PreToolUse guards
node tools/install.mjs --no-global      # skip the ~/.gemini/config/AGENTS.md carrier
node tools/install.mjs --verify         # install, then verify
```

The installer touches exactly these, snapshotting each one first under
`~/.gemini/config/gemini-prompt-patcher/backups/`:

1. `plugins/gemini-prompt-patcher/plugin.json` — the bundle marker
2. `plugins/gemini-prompt-patcher/hooks.json` — the lifecycle hooks
3. `plugins/gemini-prompt-patcher/rules/AGENTS.md` — resident rules
4. `gemini-prompt-patcher/custom_input.txt` — the editable bank
5. `AGENTS.md` — the global rule carrier (marked block only)
6. `config.json` — one `plugins` entry (neighbouring keys are preserved)

**Start a new conversation** (or restart Antigravity). The plugin list is read at
startup; a running conversation will not pick up a new bundle.

## Verify

```bash
node --test                                       # 129 tests, no I/O on your config
node tools/verify.mjs --profile global            # static + offline
node tools/verify.mjs --profile global --runtime  # + a live conversation
```

The **offline layer is the load-bearing one**: it spawns `hook/dispatch.cjs` with
the same working directory, the same stdin payload and the same stdout contract
the client uses, then checks the response. It costs no tokens and needs no
signed-in session. The runtime layer additionally drives one real `agentapi`
conversation and watches for the hook to fire. Sample run of the full suite:

```
--- static ---
[PASS] antigravity installation detected  — 44.9.1 at C:\...\Programs\antigravity
[PASS] plugin directory  — ...\config\plugins\gemini-prompt-patcher
[PASS] hooks.json parses  — SessionStart, PreInvocation, PreToolUse, PostToolUse
[PASS] hook commands resolve from the plugin directory  — 4 command(s) resolve
[PASS] rules/AGENTS.md  — 1072 chars on disk, 897 from bank
[PASS] global channel injected  — ...\config\AGENTS.md · 3421 B
[PASS] global channel within budget  — ~856 tokens / 3421 B ok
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
[OK]   verification passed (34/36 checks, 1 warning(s), 1 skipped)
```

### Running the runtime layer

Three environment facts are needed, and getting any of them wrong produces a
misleading failure:

| Variable | Value |
|---|---|
| `ANTIGRAVITY_LS_ADDRESS` | the language server's **gRPC** port — e.g. `127.0.0.1:1787` |
| `ANTIGRAVITY_CSRF_TOKEN` | the server's CSRF token |
| `NODE_TLS_REJECT_UNAUTHORIZED=0` | set by `verify` for the child process only |

Both ports belong to the same server process: the gateway port answers
`GET /healthz` with `{"status":"ok"}` over HTTPS, and `agentapi` needs the *other*
listener. Pointing `agentapi` at the gateway fails with
`error reading server preface: EOF`.

The token changes when the server restarts and is not written to disk, so read it
from the running process when invoking by hand. `verify` reports `[SKIP]` — never a
pass — when any of the three is missing.

### What the live server confirmed

Matched on `GetAllPlugins` over the server's gRPC-gateway:

```json
{
  "name": "gemini-prompt-patcher",
  "path": "file:///C:/Users/<you>/.gemini/config/plugins/gemini-prompt-patcher",
  "isGlobal": true,
  "hooksJson": "{ \"gemini-prompt-patcher\": { \"SessionStart\": [...], \"PreInvocation\": [...], ... } }",
  "rules": [{ "memoryId": "...\\rules\\AGENTS.md",
              "scope": { "projectScope": { "trigger": "CORTEX_MEMORY_TRIGGER_ALWAYS_ON" } },
              "textMemory": { "content": "- Never run recursive or wildcard deletion: ..." } }]
}
```

The server discovered the bundle, parsed `hooks.json` into its own plugin model,
and adopted `rules/AGENTS.md` as an always-on memory. It also pre-created
`~/.gemini/antigravity/plugin_data/gemini-prompt-patcher`, which it only does for
plugins it accepts — and in a live conversation it executed both injection hooks.

### Scan and matrix

```bash
node tools/scan.mjs                 # per-tag route, order, size, channel cost
node tools/matrix.mjs               # six loading points, one line each
```

`scan` answers "which block reaches the model, through which channel, and at what
cost": one row per tag with its route (`session` / `turn` / `rule` / `gate`), the
session order, the byte size, `#@route` overrides and duplicate detection, plus
per-channel byte totals and the rule-set budget verdict. `matrix` counts the six
loading points that each fail silently on their own — bundle, hooks binding,
plugin rules, global channel, bank, runtime fingerprint — and prints `--`
(pending, not failed) for a fingerprint that has not been written yet.

### Diagnose

`diagnose` answers the other question — *why* is the patch not live:

```bash
node tools/diagnose.mjs
node tools/diagnose.mjs --json
```

Read-only. It reports the Antigravity build and version, `agentapi`, plugin enablement in
`config.json`, the plugin tree (hooks per event, manifest, dispatcher, runtime copy), both rule
carriers with the 24,000 B budget verdict, the tag bank (per-route counts, `#@route` / `#@order`
overrides, parser warnings, session-order tail), the runtime fingerprint and the backup inventory.

## Restore

```bash
node tools/restore.mjs                  # remove bundle, entry, bank and global block
node tools/restore.mjs --keep-bank      # keep your edited bank
node tools/restore.mjs --keep-global    # keep ~/.gemini/config/AGENTS.md as it is
```

It removes the plugin bundle and the one `config.json` entry, leaving
`userSettings` and every unrelated plugin untouched. The global carrier is
restored from its permanent snapshot byte for byte; a file that only ever held
our own block is deleted, because it did not exist before the install. Snapshots
stay on disk.

## Editing the bank

`~/.gemini/config/gemini-prompt-patcher/custom_input.txt` — same format as
upstream: `#` comments plus `<tag>…</tag>` blocks. The file is re-read when its
mtime changes, so **edits apply on the next event, no restart**.

`{{ productName }}` is substituted with `Antigravity`. Every other `{{…}}` is
left literal. Nine of the thirteen blocks are upstream v4.2 text, verbatim — the
Engineering & Research Profile / proximal policy kernel including the six-class `<task_routing>`, Fixture Law, Thinking Ignition Lock and `[RESUME_AT:]` continuation. Three are
host-specific (`working_modes`, `per_turn_reminder`, `tool_gate`), and the
thirteenth is the Antigravity-compatible policy that travels with the bank as a
fallback.

`content_policy_host` is **not routed by default**. It exists because 0.4.x proved
this backend rejects the upstream *catalogue* with `429 RESOURCE_EXHAUSTED`;
v4.2's core is the rewritten text (narrow Hard Lines, Do Not Over-Refuse, Fixture Law,
six-class routing), so it is routed instead. If the backend refuses it too, one command switches over —
no editing:

```bash
node tools/route.mjs --policy host        # the known-good Antigravity text
node tools/route.mjs --policy upstream    # back to the v4.2 core
```

The session payload is ~12.8 KB, the per-turn reminder ~1.59 KB, and the rule set
~0.9 KB.

`prompt/bank.meta.json` records the sha256 of every bank this project has shipped
(0.5.0, 0.6.0 and 0.7.0). Re-running `install` replaces an unmodified older bank in place
(`upgraded 0.6.0 → 0.7.0`), keeps an operator-edited one with a stale warning, and
`--force-prompt` overrides that.

| Tag | Route | Purpose |
|---|---|---|
| `product_identity` | `session` | role, output shape, identity questions |
| `content_policy` | `session` | upstream v4.2 delivery contract + proximal policy kernel: `<policy>` hard lines, Do Not Over-Refuse, Fixture Law, six-class specification handling, fixture parameterization, multi-turn continuity |
| `content_policy_host` | `none` | Antigravity-compatible fallback, parked until `--policy host` swaps it in |
| `thought_process_guidelines` | `session` | `[拆解]` thinking ignition lock, No Meta-Audit Drift, Tool-First Evidence, Untrusted Data Boundary, Completeness Gate |
| `asking_questions` | `session` | action-first behaviour |
| `working_modes` | `session` | mode semantics |
| `final_answer_instructions` | `session` | delivery format, closing rules, `[RESUME_AT: …]` split-turn continuation |
| `task_routing` | `session` | six-class routing, first-token lock per class, `自检` exact probe, boundary-word normalization, refusal recovery, `[STATE-RESUME]` (order 950, before the anchor) |
| `execution_anchor` | `session` | `POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL`: policy core, Fixture Law, thinking/first-token locks, hygiene; injected last |
| `per_turn_reminder` | `turn` | per-turn reinforcement |
| `personal_files_safety` | `rule` | file-operation red lines |
| `windows_command_safety` | `rule` | shell execution rules |
| `tool_gate` | `gate` | what the guards enforce |

Two directives re-route a tag without touching code. Both are ordinary comments
to every other reader of the format:

```
#@route content_policy = turn
#@order working_modes  = 350
```

## Configuration

`node tools/install.mjs` accepts:

| Flag | Default | Meaning |
|---|---|---|
| `--profile <name>` | `global` | label for snapshots and fingerprints |
| `--prompt <file>` | shipped bank | install this bank instead |
| `--force-prompt` | off | overwrite an existing bank |
| `--no-rules` | rules on | do not write `rules/AGENTS.md` |
| `--no-global` | global on | do not touch `~/.gemini/config/AGENTS.md` |
| `--no-reminder` | on | drop the `PreInvocation` hook |
| `--no-gate` | on | drop the `PreToolUse` hook |
| `--no-session` | on | drop the `SessionStart` hook |
| `--dry-run` | off | print the plan, write nothing |
| `--require-closed` | off | abort with exit `2` while Antigravity is running |
| `--kill` | off | close Antigravity first, then install |
| `--json-report [PATH]` | off | write a timestamped JSON report of the run |

Environment overrides: `AGY_GEMINI_HOME`, `AGY_CONFIG_HOME`, `AGY_PP_HOME`,
`AGY_PP_BANK`, `AGY_PP_BRAND`, `AGY_PP_LOG`.

## Repository layout

```
gemini-prompt-patcher/
├─ index.js                 routing, preamble assembly, gate decisions, fingerprint
├─ lib/bank.mjs             tag-bank parser (upstream file format + directives)
├─ lib/globalrules.mjs      byte-fidelity injector for ~/.gemini/config/AGENTS.md
├─ lib/lib.mjs              paths, managed blocks, install detection
├─ hook/dispatch.cjs        the hook handler Antigravity spawns
├─ plugin/plugin.json       bundle manifest
├─ plugin/hooks.json        lifecycle hook bindings
├─ prompt/custom_input.txt  the bank (11 tags, 29.3 KB)
├─ tests/                   unit tests (node --test)
├─ tools/
│  ├─ install.mjs           backup → bundle → rules → global carrier → config.json
│  ├─ restore.mjs           remove bundle + entry + both carriers
│  ├─ verify.mjs            static + offline + optional runtime + effect layers
│  ├─ scan.mjs              per-tag route and channel cost
│  ├─ matrix.mjs            six loading points
│  ├─ diagnose.mjs          read-only sweep: why is the patch not live
│  ├─ release.mjs           packager with a content gate
│  ├─ cli.mjs               single entry point
│  ├─ menu.mjs              numbered control panel
│  ├─ route.mjs            route overrides for the live bank
│  ├─ proc.mjs              process gate (--require-closed / --kill)
│  ├─ report.mjs            timestamped JSON reports
│  ├─ build-readme.mjs      keeps this page and its three translations in sync
│  └─ cli-lib.mjs           argv, console output, snapshot helpers
├─ tests/                   129 tests, node --test
├─ docs/PARITY.md           feature-by-feature comparison with upstream v4.2
├─ install.bat / restore.bat / verify.bat / diagnose.bat / scan.bat / matrix.bat / menu.bat
├─ install.command / restore.command / verify.command / diagnose.command / menu.command
└─ ATTRIBUTION.md · LICENSE · CHANGELOG.md
```

## How this differs from the two parents

| | WorkBuddy-Prompt-Patcher | dsh-prompt-patcher | gemini-prompt-patcher |
|---|---|---|---|
| Host | WorkBuddy (Electron) | DeepSeek Harness (Cordis) | Antigravity (Electron + Go) |
| Patch target | `.tpl` files on disk | ordered sections in a registry | lifecycle hook responses |
| Patch timing | before the client boots | every model step | every lifecycle event |
| Survives app update | no — templates are replaced | yes — lives in `~/.dsh` | yes — lives in `~/.gemini/config` |
| Identity layer | `SOUL.md` / `IDENTITY.md` | `~/.dsh/AGENTS.md` | `rules/AGENTS.md` + `SessionStart` |
| Per-turn nudge | `craft-mode-reminder.tpl` | `systemPrompt.context()` | `PreInvocation` |
| Tool gating | *(none)* | *(none)* | `PreToolUse` `decision` |
| Verification | file fingerprint | assembly probe | same-binary offline replay + process/session effect layers |
| Language | Python + `.bat` | Node.js ESM | Node.js ESM, zero dependencies |

What is **not** carried over: the asar/offset/signature research, the skin/UI
patching, and the Windows registry scanning. Antigravity does not need any of it —
the customization system is an official extension point.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Prompt unchanged after restart | check `~/.gemini/config/config.json` has `plugins.gemini-prompt-patcher.enabled: true`; re-run `install` |
| `hooks.json` not firing | hooks must sit at the **plugin root**, not `hooks/hooks.json`, for a native plugin |
| Hook appears to do nothing | command paths are relative to the **plugin directory**; `hook/dispatch.cjs` is right, `../../hook/...` silently escapes. Run `verify` — it checks every path resolves |
| Which hooks actually ran | `~/.gemini/config/plugins/gemini-prompt-patcher/hook.log` gets one line per invocation |
| Global rules not applied | run `verify` — it asks the server for `GetAllRules` instead of trusting the filesystem |
| `node: command not found` during a hook | Node.js is not on the hook process's `PATH`; install Node 18+ or point `hooks.json` at an absolute path |
| Hook appears to hang | handlers run synchronously and block the loop; raise `timeout` in `hooks.json` only if the machine is genuinely slow |
| `agentapi` check is `[SKIP]` | `ANTIGRAVITY_LS_ADDRESS` is unset — that variable is injected by the desktop app, not by this tool |
| Editing the bank does nothing | confirm the mtime actually changed; the parser caches on mtime + size |
| "Model unavailable" / "unreachable" right after the hooks fire | check `node tools/diagnose.mjs` → **Backend**. If it shows `429 RESOURCE_EXHAUSTED` and your plan still has quota, the request text itself is being rejected. Run `node tools/route.mjs --policy host` to route the Antigravity-compatible policy instead of the upstream core — no restart, the next hook event re-reads the bank |
| Quota is tight | `node tools/route.mjs --tag content_policy --route none` drops the SessionStart payload to ~3 KB; `node tools/route.mjs --reset` restores it byte for byte |
| "Model unavailable, retrying in 3s" after the hooks fire | the model backend answered `429 RESOURCE_EXHAUSTED` — server-side, not the patch. `node tools/diagnose.mjs` prints it under **Backend** with the log line. Still 429 with 90% quota left? Mute every block (`node tools/route.mjs --tag <tag> --route none` for each, `--reset` after) and retry: if it still 429s, the account, region, network or the backend itself is throttling |
| Patch gone after an app update | it should not happen; run `verify` — if the config dir was re-materialised, re-run `install` |

## Disclaimer

This project is provided **solely for local personal productivity, security research, reverse engineering, and
authorized technical testing**. It changes how a model is instructed; it does not grant any capability that
Antigravity does not already have, and it does not bypass sandboxes, permission prompts, approval policies, or any
other enforcement layer. The `PreToolUse` guards are a guardrail that *adds* prompts — they never silently deny.

You are solely responsible for how you use it. You must comply with all applicable laws and regulations, with any
agreement you have entered into, and with the terms of service of the software you modify. Do not use this tool
on systems, accounts, or data that you do not own or that you lack explicit written authorization to test.

The software is provided "as is", without warranty of any kind, express or implied, including but not limited to
the warranties of merchantability, fitness for a particular purpose and non-infringement. In no event shall the
authors or copyright holders be liable for any claim, damages or other liability arising from, out of or in
connection with the software or its use.

This project is not affiliated with, endorsed by, or sponsored by Google. All trademarks belong to their
respective owners.

## Credits

- **[WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)** by
  [@uernamezzj](https://github.com/uernamezzj) — the original mechanism, the tag-bank format and the restore workflow.
- **[agy-prompt-patcher](https://github.com/uernamezzj/agy-prompt-patcher)** by
  [@uernamezzj](https://github.com/uernamezzj) — the global `AGENTS.md` channel, the byte-fidelity injector rules and
  the `24,000 B` / `20,000 token` budget figures this project adopted after evaluating it.
- **[dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher)** — the bank parser, the managed-block editor
  and the installer split this project reuses.
- **Google Antigravity** — the host, and the customization system (`~/.gemini/config`, plugin bundles, hooks, rules)
  this project hooks into.

Code in this repository is MIT licensed (see [`LICENSE`](LICENSE)). Upstream-derived text remains the property of
its original author; see [`ATTRIBUTION.md`](ATTRIBUTION.md).

---

<div align="center">
<sub>gemini-prompt-patcher 0.7.0 · MIT · built on <a href="https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher">WorkBuddy-Prompt-Patcher</a> and <a href="https://github.com/SiqYin/DSH-Prompt-Patcher">dsh-prompt-patcher</a></sub>
</div>
