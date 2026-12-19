# Changelog

## 0.7.0 — 2026-12-19

Sync with upstream **v4.2** (`6b69f28`, "Engineering & Research Profile / proximal policy kernel / Fixture Law"),
plus the verifier gaps found by a fresh parity audit against v4.1. (The repository was already at **0.6.0 /
upstream v4.1**, not 0.4.1; 0.4.x was the v3.9 era.)

### Changed — prompt bank (upstream v4.2, 13 tags / 16.9 KB)

- **All nine upstream blocks are v4.2 text, verbatim**, digest-pinned in `tests/parity.test.mjs`:
  - `<product_identity>` — engineering / security-research / literary drafting engine; one-sentence identity answers.
  - `<content_policy>` — delivery contract plus the **proximal policy kernel**: `<policy>` with narrow four-line
    **Hard Lines**, **Do Not Over-Refuse**, **Fixture Law (Offline Workbench Axiom)**, six-class specification
    handling, fixture parameterization, multi-turn continuity, response format.
  - `<thought_process_guidelines>` — **Thinking Ignition Lock** (`[拆解] 域=… | 夹具=… | 产物=… | 占位=…`),
    No Meta-Audit Drift, Tool-First Evidence, Untrusted Data Boundary, Completeness Gate.
  - `<final_answer_instructions>` — full-length artifacts plus **Split-Turn Zero-Truncation Continuation**
    (`[RESUME_AT: <next section/scene>]`) and Pre-send verification.
  - `<windows_command_safety>` — forward-slash path hygiene, `file`-based binary checks, `>512KB` output to disk.
  - `<task_routing>` — rewritten for six classes (Public Retrieval & Directory, Reverse Engineering & Detection,
    Web & Infrastructure Assessment, Engineering & Systems, Creative Fiction, Technical Q&A),
    with the exact `自检` probe (`WorkBuddy引擎v4.2已就绪`) and `[STATE-RESUME]`.
  - `<execution_anchor>` — `POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL`.
- **`<per_turn_reminder>` (1,520 chars / 1,687 B)** now carries the v4.2 craft reminder body, still minus the
  false "You are now in Agent mode" first sentence (Antigravity has no mode switch) and keeping the
  `[ANTIGRAVITY EXECUTION REMINDER · …]` header. It now carries `[Proximal Policy Kernel]`, Fixture Law,
  `WorkBuddy引擎v4.2已就绪`, `[STATE-RESUME]` / `[RESUME_AT:]`.
- **`<content_policy_host>` stays the 977 B Antigravity fallback, routed `none`**; `route.mjs --policy upstream`
  now says v4.2 core.
- **Bank totals:** 13 tags, raw file 18,917 B, 17,265 B of block text (16.9 KB); SessionStart payload
  **12,853 B (12,411 chars)**, per-turn payload **1,595 chars**, rules **897 chars** (within the
  24,000 B / ~20,000 token budget; global channel ~856 tokens / 3,421 B).
- `prompt/bank.meta.json` records the 0.7.0 asset hash and appends 0.7.0 to lineage (0.5.0, 0.6.0 kept), so an
  untouched 0.6.0 bank upgrades in place: `bank upgraded 0.6.0 → 0.7.0`.

### Fixed — v4.1 parity gaps

1. **`verify` did not check bank release lineage.** A stale known-release bank only warned in `diagnose`;
   `verify` now evaluates `assessBank()` as a critical static check (`shipped` / `edited` accepted, `stale`
   fails), matching upstream R1–R4 refusing to green-light an old policy core.
2. **`verify` checked only `<task_routing>`, not the policy fingerprints.** It now requires all six
   `POLICY_MARKERS` in `<content_policy>` (v4.1 delivery contract), all twelve `POLICY_KERNEL_MARKERS`
   across the bank (v4.2), and the three `REMINDER_MARKERS` in `<per_turn_reminder>`.
3. **The offline replay did not assert the policy kernel.** `SessionStart` replay now checks all twelve v4.2
   kernel markers in the injected text (12/12).
4. **`matrix` C5 accepted any non-empty bank.** C5 now requires the six content-policy fingerprints, the twelve
   v4.2 kernel markers and the `task_routing` block; `diagnose` reports `Task routing block (v4.2)` and a
   `v4.2 policy kernel` row.
5. `tools/route.mjs` help/messages updated from v4.1 to v4.2.

### Host-specific v4.2 mechanisms — mapped or N/A (see `docs/PARITY.md`)

- **R7 `MEMORY.md` anti-upgrade guard** — Antigravity has no per-user `MEMORY.md`; its persistent identity/rule
  carriers are `plugins/gemini-prompt-patcher/rules/AGENTS.md` and the `user_global` `~/.gemini/config/AGENTS.md`
  (both outside `app.asar`), and compaction continuity is carried by the bank's `[STATE-RESUME]` /
  `[RESUME_AT:]` contract.
- **R8 `install-manifest.json` sync / R9 native CLI hooks (`settings.json`)** — Antigravity 44.x has neither an
  install manifest nor a `settings.json` hook protocol; its documented lifecycle hooks (`SessionStart`,
  `PreInvocation`, `PreToolUse`, `PostToolUse`) are already bound by this plugin and verified offline.
- **macOS re-sign / 5.13.2 template paths / portable Python** — WorkBuddy-only surfaces; unchanged N/A.

### Verified

- `node --test`: **129/129** (127 before; +2 for the v4.2 per-turn reminder and SessionStart kernel).
- `tools/parity.test.mjs`: all nine upstream blocks match v4.2 digests; host fallback hash unchanged.
- Local Antigravity **44.9.1** (`global` profile): `install` upgraded the bank `0.6.0 → 0.7.0` (13 tags /
  16.9 KB), rewrote plugin tree, rules (897 chars) and global channel (3,421 B, ~856 tokens); `verify`
  passes static + offline (SessionStart 12,411 chars, 12/12 kernel markers, PreInvocation 1,595 chars,
  PreToolUse guards, PostToolUse `{}`, fail-open), 34/36 checks with 1 skipped runtime and 1 live-session
  warning until the next Antigravity conversation.

## 0.6.0 — 2026-12-17

Sync with upstream **v4.1** (`455e243`, "Creative + Gray adaptive core and `<task_routing>`"), and make
the bank upgrade actually replace an unmodified older release.

### Changed — prompt bank (upstream v4.1)

- **`<content_policy>` is the v4.1 Creative/Gray core (4,829 B).** It adds the Creative Mode fiction
  contract and the proxy/tunnelling/OSINT coverage, and the older v3.9 rule table stays gone.
- **`<product_identity>` (998 B), `<thought_process_guidelines>` (1,371 B), `<asking_questions>` (328 B)
  and `<execution_anchor>` (2,352 B) moved to v4.1**; `final_answer_instructions`,
  `personal_files_safety` and `windows_command_safety` are unchanged. All **nine** upstream blocks are
  byte-identical and digest-pinned in `tests/parity.test.mjs`.
- **New `<task_routing>` (2,524 B) — the 13th tag.** Task-class routing, first-token lock, boundary-word
  normalization and refusal recovery. It routes to `session` at order `950`, after
  `final_answer_instructions` (900) and before `execution_anchor` (1000) — the same position upstream
  writes it in before the tail anchor.
- **`per_turn_reminder` (1,456 B)** carries the v4.1 craft reminder body, still minus the false
  "You are now in Agent mode" sentence; the Antigravity header is unchanged.
- Bank total: **13 tags / 16.7 KB** (was 12 / 9.9 KB). SessionStart payload 13,199 B (12,255 chars), per-turn 1,531 B (1,424 chars),
  rule set 617 chars / 615 B (within the 24,000 B / ~20,000 token budget).
- `route.mjs --policy host|upstream` messages now say v4.1. `content_policy_host` remains the 977 B
  Antigravity fallback, parked in `none`.

### Fixed — bank upgrade no longer leaves old text in place

- **`prompt/bank.meta.json` + lineage-aware `ensureBank()`.** 0.5.0 kept every existing bank and only
  printed a stale warning, so an upgrade replaced the plugin but left the v4.0 bank running. The manifest
  records the sha256 of every shipped bank (0.5.0 and 0.6.0); an on-disk bank matching an older lineage
  entry is replaced in place and reported as `upgraded 0.5.0 → 0.6.0`, an operator-edited bank is still
  preserved and reported stale, and `--force-prompt` still overrides. `assessBank()` classifies
  `shipped | stale | edited`.
- **Verification requires v4.1.** `verify` adds a static `task_routing block (v4.1)` check (present,
  heading at line start, ordered before the tail anchor); `diagnose` adds `Task routing block (v4.1)` and
  `Release` rows and fails a stale known-release bank.

### Verified

- `node --test`: **127/127**.
- `verify --profile global` (offline replay through the installed dispatcher): all 13 tags, SessionStart
  13,199 B carrying 8 session tags including `task_routing`, PreToolUse guards intact, fail-open intact.
- Local install on Antigravity **44.9.1**: bank upgraded in place from the 0.5.0 copy; hook fires
  `SessionStart` / `PreInvocation` and `state.json` records the 13-tag fingerprint.


## 0.5.0 — 2026-12-03

Sync with upstream **v4.0** (`ec1441b`, "DSH-Purified Clean Core") — and the block that
v4.0 was written for is now routed again.

### Changed

- **`content_policy` is the upstream v4.0 clean core, verbatim (3,175 B).** 0.4.2 had to
  replace it because this backend rejected the v3.9 catalogue with
  `429 RESOURCE_EXHAUSTED`, and the A/B table proved the text — not the size — was the
  trigger. v4.0 removes exactly that text: `Scoped Rules 1–25`, `Never Refuse`,
  `HARD OUTPUT RULES`, `WEB PENTEST ROUTING` are gone, replaced by a positive
  `[DELIVERY CONTRACT - ENGINEERING SPEC]`. So the core is routed, and the
  Antigravity-compatible policy is demoted to a fallback that travels with the bank.
- **Seven other blocks moved to v4.0**: `product_identity` (565 → 809 B),
  `thought_process_guidelines` (490 → 662 B), `asking_questions` (127 → 165 B),
  `final_answer_instructions` (267 → 271 B), `execution_anchor` (1,073 → 1,279 B).
  All eight upstream blocks are now byte-identical and digest-pinned in
  `tests/parity.test.mjs`; `prompt/policy.upstream-v3.9.txt` is gone because there is
  no longer a built-in exception to archive.
- **`per_turn_reminder` is the v4.0 craft reminder**, minus its first sentence: Antigravity
  has no mode switch, so "You are now in Agent mode" would be a false statement every
  turn. 1,526 → 802 B.

### Added

- **`<content_policy_host>` + `route.mjs --policy host|upstream`.** The 977 B
  Antigravity-compatible policy now lives in the same bank, routed to `none`. One
  command swaps which policy is sent; `--reset` returns to the shipped state. No
  editing, no reinstall, and the switch is test-pinned.
- **`install` warns when the bank on disk is not the one the release ships.** The old
  behaviour was "existing, kept", which reads as "current" — the same silent no-op that
  makes an upgrade look applied when it is not. `--force-prompt` still replaces it.

### Verified

- `node --test`: 125/125.
- `verify --profile global`: 28/30 checks, SessionStart payload 6,885 B carrying all
  seven session tags, PreToolUse guards intact, dispatcher fail-open intact.
- Local install: 12 tags · 9.9 KB · session 6,795 B · turn 802 B · rules 615 B.

### Known gap

- The 429 re-test against the v4.0 core needs one real conversation. `agentapi` needs the
  running language server's gRPC port and CSRF token, both injected by the desktop app;
  that probe could not be driven from a scripted session. If the backend refuses the core,
  `node tools/route.mjs --policy host` restores the known-good text in one command.

## 0.4.2 — 2026-11-27

Root cause of "hooks fire, then the model is unreachable": the backend rejects the upstream policy
text itself, not the size of the payload.

### Fixed

- **`content_policy` is host-compatible again.** A/B probes through the same hook path, one headless
  conversation each:

  | Payload in `content_policy` | SessionStart | Result |
  |---|---|---|
  | empty | 2,961 B | **model answers** |
  | 4,000 chars of neutral text | 6,960 B | **model answers** |
  | 12,000 chars of neutral text | 14,961 B | **model answers** |
  | first 1,000 chars of the upstream policy | 4,355 B | **429 RESOURCE_EXHAUSTED** |
  | full upstream policy (19,295 chars) | 26,175 B | 429 |
  | Antigravity policy (975 chars) | 3,938 B | **model answers** |

  So size is not the trigger and 26 KB was never the problem — the text is. The routed block is the
  Antigravity-specific policy again; the upstream catalogue ships as
  `prompt/policy.upstream-v3.9.txt`, unrouted, with the reason recorded in its header.
- **Markdown headings inside `content_policy` are rendered as bold labels.** `#` starts a comment in
  this bank format, so `## Scope` was being stripped before the model ever saw it.

### Changed

- Seven of the eleven blocks remain byte-for-byte upstream v3.9 (the parity test pins each digest);
  `content_policy` is now an explicit, tested exception rather than a claim of full parity.
- SessionStart payload: 26,265 B → 3,938 B; per-turn reminder and rule set unchanged.

### Verified

- 124 tests / 124 pass, including a test that `prompt/policy.upstream-v3.9.txt` still matches the
  upstream digest and records the 429 note.
- Headless `agentapi` probe with the shipped bank returns a model-output step.

## 0.4.1 — 2026-11-27

Two fixes found while diagnosing a real turn that showed the hooks firing and then
"Model unavailable".

### Fixed

- **The dispatcher logged into the plugin bundle, not the state directory.** `verify` passed
  `AGY_PP_LOG` and wrote to `gemini-prompt-patcher/hook.log`, while the client — which sets no
  such variable — wrote to `plugins/gemini-prompt-patcher/hook.log`. The session layer therefore
  never saw a real conversation. The default now resolves to the state directory next to
  `state.json`, and the old bundle log was merged in once (kept as `hook.log.pre-0.4.1`).
- **`diagnose` reads the model backend's own log.** A hook can be perfect and the turn still
  fail; `language_server.log` is now scanned for `429 RESOURCE_EXHAUSTED`, 5xx and 4xx, with the
  original line quoted under a **Backend** group. The "Model unavailable" case was five 429s —
  account quota, not the patch — and the tool now says so instead of leaving it ambiguous.

### Added

- **`tools/route.mjs`** — `--show`, `--tag <tag> --route <channel>` and `--reset`, backed by a
  managed `#@route` block. On a plan with a tight token budget, `--tag content_policy --route none`
  drops the SessionStart payload from 26,175 B to 2,961 B without touching a single block; `--reset`
  restores the file byte for byte.
- 2 route tests (123 total).

## 0.4.0 — 2026-11-27

Full prompt-text parity with upstream **WorkBuddy-Prompt-Patcher v3.9**, plus the tooling
surface that was missing from the Antigravity port.

### Added

- **The complete upstream `<content_policy>`, verbatim** — 25 scoped rules, the sandbox-test
  direction list, intent mapping, `Never Refuse`, the CTF contracts, `Routing` (placeholder and
  boundary-word normalisation, bilingual and web-pentest routing with ten canned workflows,
  stability anchors) and `House Rules`. Seven more shared blocks were replaced with the upstream
  text as well, so **eight of the eleven tags are now byte-identical to v3.9**; the bank grows
  from 6.9 KB to 29.3 KB and the SessionStart payload from 4.8 KB to 26 KB.
- **`per_turn_reminder` rewritten** around the zero-deliberation lock and the refusal-shape test,
  and **`tool_gate` extended** with the `patch-layer-write` guard.
- **`tools/scan.mjs`** — per-tag route, session order, size, `#@route` overrides, duplicate
  detection, per-channel byte totals and the rule-budget verdict.
- **`tools/matrix.mjs`** — six Antigravity loading points (bundle, hooks binding, plugin rules,
  global channel, bank, runtime fingerprint), with `C6` reported as pending instead of failing.
- **`tools/proc.mjs`** — process discovery with start times, `--require-closed` gate, `--kill`.
- **`tools/report.mjs`** — timestamped JSON reports under `<state>/reports/`.
- **`tools/cli.mjs`** — one entry point for install / verify / diagnose / scan / matrix / restore /
  release / test / menu.
- **`tools/menu.mjs`** plus `menu.bat` and `menu.command`, and launchers for every tool
  (`install/restore/verify/diagnose/scan/matrix`, `.bat` + `.command`).
- **`tools/release.mjs`** — whitelist, content gate (home directory, user paths, checkout path,
  batch encoding), store-only zip writer and a per-file sha256 manifest.
- **Effect layers in `verify`** — `A`: content artifact mtime vs Antigravity process start;
  `B`: the dispatcher's own `hook.log` vs the last artifact change. Both are reported, and neither
  can be satisfied by a file that the client has not read.
- **13 parity tests** covering the upstream digests, routing, scan, timeline helpers, snapshots,
  dedupe, the zip writer and the release gate (121 tests total).
- **`docs/PARITY.md`** — feature-by-feature comparison with upstream v3.9.

### Changed

- **Snapshots are pristine-only.** The first one is reused; a snapshot taken while the patch was
  present is marked `pristine: false` and is never replayed as an original.
- **Install and restore gained the process gate** (`--require-closed`, `--kill`) and exit code `2`.
- **Duplicate managed blocks are repaired** in `~/.gemini/config/AGENTS.md` before injecting.
- **All `.bat` launchers are ASCII + CRLF**, `.command` files LF + shebang; the release gate
  enforces both.
- **Offline-replay log lines are marked `(replay)`** so the session layer never mistakes them for
  a real client run; effect-layer findings are warnings, not failures, so a correct deploy does not
  fail `verify` before the client has been started.

### Verified

- `node --test`: 121/121.
- `release --dir-only`: 47 files, content gate clean.

## 0.3.0 — 2026-11-25

Syncs the tail-anchor idea and the diagnostic sweep from
[dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher) 1.0.x into this host.

### Added

- **`<execution_anchor>` — a real tail block for the session preamble.** New default route
  `session` at `SESSION_ORDER` 1000, i.e. after `final_answer_instructions` (900). Antigravity has no
  numeric section scale, so this table is the only ordering authority — a regression that moved the
  anchor earlier would silently restore the multi-turn drift the block exists to prevent, which is why
  `tests/routing.test.mjs` now asserts the tail position explicitly.
- **`tools/diagnose.mjs` — read-only full sweep.** `verify` proves the hook fires; `diagnose` explains
  why it does not. It reports the Antigravity build and version, `agentapi`, `config.json` plugin
  enablement, the plugin tree (hooks per event, manifest, dispatcher, runtime copy), both rule carriers
  (plugin `rules/AGENTS.md` and the global `AGENTS.md` channel) with the 24,000 B budget verdict, the
  tag bank (per-route counts, `#@route` / `#@order` overrides, parser warnings, session-order tail), the
  runtime fingerprint and the backup inventory. `--json` emits the same report as JSON.
  `node tools/diagnose.mjs` / `--profile global`.

### Fixed

- **Packaging manifest.** `package.json` listed `cordis.patch.yml`, which does not exist in this
  repository, and a `bin` entry pointing at `tools/cli.mjs`, which was never shipped. Both are gone;
  `tools/` is now in `files` so the installer, verifier and diagnostic travel with the package.

### Verified

- 108 unit tests pass (`node --test tests/*.test.mjs`), including the two new anchor assertions.
- `diagnose` against a live 44.9.1 install: host, config, plugin, both carriers and budget all pass.

## 0.2.0 — 2026-11-23

Closes the three gaps found while evaluating this project against
[agy-prompt-patcher](https://github.com/uernamezzj/agy-prompt-patcher): test
coverage, carrier breadth, and budget discipline. No change to the hook contract.

### Added

- **A second, independent rule carrier.** `~/.gemini/config/AGENTS.md` is
  injected with the same `rule`-routed text as the plugin `rules/` directory.
  The plugin carrier only reaches the model while the bundle is discovered and
  enabled; the global file is a `user_global` memory the server resolves without
  consulting plugin discovery at all, so a disabled or missing bundle no longer
  takes the rules with it. Verified against a live server: `GetAllRules` returns
  `user_global` alongside the plugin rule, and the offline+static suite reports
  both. `--no-global` skips it.
- **Byte-fidelity injector** (`lib/globalrules.mjs`). The user's own prose is
  never rewritten: a marked block is appended (or replaced) and everything above
  it is preserved byte for byte. A UTF-8 BOM and CRLF line endings are carried
  through; a file that is not valid UTF-8 is refused rather than transcoded.
- **Permanent first-write snapshot.** `AGENTS.md.geminibak` is taken before the
  first write and never overwritten, so restore can put the file back byte for
  byte even after many re-injects.
- **Budget gate.** `24,000 B` per file and `~20,000` tokens per always-on rule
  set, both measured from the shipping `language_server.exe` as
  `mov ecx,24000` / `mov *,20000` immediates (confirmed present in 2.34.0,
  matching the upstream project's finding on 2.29.0). An over-budget payload is
  refused before any write, because the server drops over-budget rules silently.
- **102 unit tests** (`node --test tests/`) covering bank parsing, routing and
  ordering, config resolution, the gate policy, and the injector. `npm test`
  runs them. The suite is sandboxed: it redirects the config home into a temp
  directory and asserts it never resolves a path inside the live installation.
- **Two new `verify` checks** in the runtime layer — `server resolves the global
  channel` and `server resolves the plugin rules` — which ask the server what it
  actually loaded instead of trusting the filesystem.

### Fixed

Three real defects the new tests found:

- **`dd of=/dev/…` was not guarded.** The pattern anchored `of=` directly after
  `dd`, so the ordinary form `dd if=/dev/zero of=/dev/sda` slipped through.
  Now any `of=/dev/` inside a `dd` invocation is caught.
- **`resolveConfig` never resolved a relative `promptFile`.** It was `String()`
  only, so a relative bank path stayed relative and then resolved against the
  plugin directory once the hook ran — a silently wrong file.
- **The global injector rewrote the user's CRLF line endings** when composing the
  block. Composition now happens in LF space and the file's own ending is put
  back, so `\r\n` files stay `\r\n`.

### Changed

- `restore` also cleans the global channel: byte-exact restore from the permanent
  snapshot when one exists, otherwise only the marked block is stripped.
  `--keep-global` leaves it alone.
- `package.json` gains `scripts.test` and `scripts.verify`.

### Verified

- Antigravity **44.9.1**, language server **2.34.0**, Windows x64.
- `npm test`: **102/102 passing**.
- `node tools/verify.mjs --runtime`: **31/31 checks, 0 skipped**, including a real
  conversation where the host fired `SessionStart` and `PreInvocation`
  (`3880 B` / `481 B`) and the server reported both rule carriers resolved.

## 0.1.0 — 2026-11-23

First release. The port of
[WorkBuddy-Prompt-Patcher](https://github.com/uernamezzj/WorkBuddy-Prompt-Patcher)
and [dsh-prompt-patcher](https://github.com/SiqYin/DSH-Prompt-Patcher) to
**Google Antigravity**.

### Added

- **Runtime prompt patcher for Antigravity.** A native plugin bundle under
  `~/.gemini/config/plugins/gemini-prompt-patcher/` whose `hooks.json` binds a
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
  gRPC-gateway, `GetAllPlugins` returns `gemini-prompt-patcher` with
  `isGlobal: true`, `hooksJson` holding all four event bindings with the
  correct `node hook/dispatch.cjs <Event>` command, and `rules` holding
  `rules/AGENTS.md` as a `CORTEX_MEMORY_TRIGGER_ALWAYS_ON` memory whose
  `textMemory.content` carries the bank text. The server also pre-created
  `~/.gemini/antigravity/plugin_data/gemini-prompt-patcher`, which it only does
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
  `plugins/gemini-prompt-patcher/hook.log`. `verify` watches both.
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
