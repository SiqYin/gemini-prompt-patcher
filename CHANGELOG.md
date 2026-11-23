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
- Static + offline: **24/25 checks passing**, 1 runtime check skipped without a
  signed-in session.
- **The real language server discovers the plugin.** A live headless server was
  started with the app's own flags and queried over its gRPC-gateway:
  `GetAllPlugins` returns `geminy-prompt-patcher` with `isGlobal: true`,
  `hooksJson` holding all four event bindings, and `rules` holding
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

### Known limitations

- **Hook firing at model time was not observed end to end on this machine.**
  `SessionStart` and `PreInvocation` fire on the path that calls the model, and
  that path needs a live signed-in session. The stored OAuth access token had
  expired and the refresh was rejected (`invalid_client`), so no model call
  could be made. What *was* proven: the server loads and registers the plugin,
  its `hooksJson` and `rules` are parsed into the server's own model, and the
  dispatcher produces contract-correct output when invoked exactly as the server
  invokes it. What is *not* proven here: that the server's hook runner executes
  the command. Re-run `node tools/verify.mjs --runtime` after signing in to close
  that gap.
- `hooks.json` command paths are **relative to the plugin directory**, which is
  the hook's working directory. `hook/dispatch.cjs` is correct;
  `../../hook/dispatch.cjs` silently resolves outside the plugin and makes the
  hook a no-op. `verify` now checks that every command path resolves.
- The **language server must be running** for `agentapi`-based runtime
  verification. `agentapi` requires `ANTIGRAVITY_LS_ADDRESS` and
  `ANTIGRAVITY_CSRF_TOKEN`, which the desktop app injects; the offline layer
  exists precisely so verification works without a live server.
- `agentapi` dials the server over TLS and rejects the server's self-signed
  certificate. The desktop app avoids this by passing `rejectUnauthorized: false`
  for loopback only; a standalone probe cannot, so `agentapi` cannot be pointed
  at a hand-started server.
- `~/.gemini/antigravity-ide` must be creatable. On a machine where it is not, a
  standalone language server fails with `Access is denied` before it can serve —
  an installation issue, not a patch issue.
- `hooks.json` command handlers are **synchronous and block the agent loop**;
  the dispatcher is kept to a single short-lived `node` process for that reason.
- `ask` respects Antigravity's "Always Allow" cache, so a guard is a speed bump,
  not an unbreakable lock.
- `<tool_gate>` prose is documentation, not an evaluated rule set. Bank-supplied
  regexes are deliberately **not** compiled into the gate, because that would
  turn a data file into executable policy.
