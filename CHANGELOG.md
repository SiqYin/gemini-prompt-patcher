# Changelog

## 0.1.0 — 2026-11-23

First release. The port of
[WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)
and [dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher) to
**Google Antigravity**.

### Added

- **Runtime prompt patcher for Antigravity.** A native plugin bundle under
  `~/.gemini/config/plugins/geminy-prompt-patcher/` whose `hooks.json` binds a
  dispatcher to four lifecycle events. `SessionStart` and `PreInvocation` inject
  `systemMessage` steps; `PreToolUse` returns a `decision`; `PostToolUse` returns
  `{}`. Nothing inside `resources/app.asar` or the signed `language_server.exe`
  is touched, so an application update cannot undo the patch.
- **Upstream-compatible tag bank.** `prompt/custom_input.txt` keeps the
  WorkBuddy file format — `#` comments plus XML tag blocks, hot-reloaded on mtime
  change, no restart required. Ten tags ship by default.
- **Route directives.** `#@route <tag> = session|turn|rule|gate|none` and
  `#@order <tag> = <n>` bind a tag to a destination. Both are ordinary comments
  to every other reader of the format, so an unmodified WorkBuddy or
  dsh-prompt-patcher bank still loads.
- **Four destinations.** `session` → one preamble per conversation;
  `turn` → a reminder before every model call; `rule` → materialised into
  `rules/AGENTS.md` as resident workspace rules; `gate` → the `PreToolUse`
  decision policy.
- **`PreToolUse` guards.** Recursive delete, wildcard delete, disk overwrite,
  credential reads, and any write into the patch layer itself return `ask`
  rather than `deny`, so the user can clear the prompt once and keep working.
- **Fail-open dispatcher.** A corrupt bank, malformed JSON, missing file, or
  unknown event yields `{}` and exit 0. A broken prompt bank must not make the
  editor unusable.
- **Installer with non-destructive semantics.** `tools/install.mjs` snapshots
  every file it will touch, writes the plugin bundle, materialises the rules,
  and adds one `plugins` entry to `config.json` while preserving every
  neighbouring key. Idempotent: two runs leave one entry.
- **Restore.** `tools/restore.mjs` removes the bundle and the `config.json`
  entry, keeps or drops the bank on request, and never replays another profile's
  snapshot.
- **Verification.** `tools/verify.mjs` runs three layers: static file checks, an
  offline layer that executes the dispatcher exactly as the client does (same
  cwd, same stdin, same stdout contract), and an optional runtime layer through
  `agentapi`.

### Verified

- Antigravity **44.9.1**, Windows x64, language server **1.11.0**.
- Static + offline + runtime: **27/27 checks passing, 0 skipped.**
- **The real client fires both injection hooks.** With the desktop app running and
  signed in, `agentapi new-conversation` produced a live conversation and the
  server executed our handlers for real:
  ```
  2026-11-23T10:09:18.945Z SessionStart → 3880 B
  2026-11-23T10:09:19.055Z PreInvocation → 481 B
  ```
  The fingerprint was rewritten by the hook process at the same instant, so the
  text genuinely reached the assembly path rather than the offline replay.
- **The real language server discovers the plugin.** Queried over its
  gRPC-gateway, `GetAllPlugins` returns `geminy-prompt-patcher` with
  `isGlobal: true`, `hooksJson` holding all four event bindings with the
  correct `node hook/dispatch.cjs <Event>` command, and `rules` holding
  `rules/AGENTS.md` as a `CORTEX_MEMORY_TRIGGER_ALWAYS_ON` memory whose
  `textMemory.content` carries the bank text. The server also pre-created
  `~/.gemini/antigravity/plugin_data/geminy-prompt-patcher`, which it only does
  for plugins it has accepted.
- Bank hot reload: an edit to `custom_input.txt` appears in the next
  `SessionStart` output with no restart.
- Idempotence: two consecutive installs leave exactly one `plugins` entry and
  preserve `userSettings` and unrelated plugins.
- Restore: removes the bundle and the `plugins` entry, keeps the neighbouring
  plugin and `userSettings` intact.
- Failure modes: corrupt bank → `{}`; malformed stdin → `{}` with a log line;
  missing bank → `{}`; empty stdin → `{"decision":"allow"}`.

### How the runtime layer is reproduced

`node tools/verify.mjs --runtime` needs three environment facts, and getting any
of them wrong produces a misleading failure:

| Variable | Value |
|---|---|
| `ANTIGRAVITY_LS_ADDRESS` | the language server's **gRPC** port, e.g. `127.0.0.1:1787` — *not* the HTTPS JSON gateway port, which answers gRPC clients with `error reading server preface: EOF` |
| `ANTIGRAVITY_CSRF_TOKEN` | the server's CSRF token; without it every RPC answers `missing CSRF token` |
| `NODE_TLS_REJECT_UNAUTHORIZED=0` | set by `verify` for the child only: a standalone `agentapi` cannot trust the server's self-signed certificate the way the Electron main process does |

Both ports belong to the same server process. The gateway port is the one whose
`GET /healthz` returns `{"status":"ok"}` over HTTPS; the gRPC port is another
listener on the same pid.

### Known limitations

- The runtime layer needs a **signed-in** desktop session. `agentapi` requires a
  live language server plus its CSRF token, and the token changes on restart, so
  it has to be read from the running process. `verify` reports `[SKIP]` — never a
  pass — when the facts above are absent.
- Two log paths exist and they are not the same file. The offline layer passes
  `AGY_PP_LOG`, so its lines land in the state directory. The **host** spawns the
  hook without inheriting that environment, so real invocations land in
  `plugins/geminy-prompt-patcher/hook.log`. `verify` watches both.
- `hooks.json` command paths are **relative to the plugin directory**, which is
  the hook's working directory. `hook/dispatch.cjs` is correct;
  `../../hook/dispatch.cjs` silently resolves outside the plugin and makes the
  hook a no-op. `verify` now checks that every command path resolves.
- `agentapi` dials the server over TLS and rejects the server's self-signed
  certificate unless loopback verification is disabled for that child process.
- `~/.gemini/antigravity-ide` must be creatable. On a machine where it is not, a
  hand-started standalone language server fails with `Access is denied` before it
  can serve — an installation issue, not a patch issue.
- `hooks.json` command handlers are **synchronous and block the agent loop**;
  the dispatcher is kept to a single short-lived `node` process for that reason.
- `ask` respects Antigravity's "Always Allow" cache, so a guard is a speed bump,
  not an unbreakable lock.
- `<tool_gate>` prose is documentation, not an evaluated rule set. Bank-supplied
  regexes are deliberately **not** compiled into the gate, because that would
  turn a data file into executable policy.
