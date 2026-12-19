# Attribution

## Upstream lineage

**gemini-prompt-patcher is a derivative work.** It carries the mechanism and the
file format of two projects, re-expressed for a third host.

```
WorkBuddy-Prompt-Patcher            the original: XML tag bank, replace-first /
  @uernamezzj                       inject-when-absent, backup / fingerprint /
  (no LICENSE file upstream)        restore
        ▲
        │  ported to a host with no prompt files
        │
dsh-prompt-patcher                  same bank, applied to an ordered runtime
  SiqYin                            section registry instead of .tpl files
        ▲
        │  ported to a host whose prompt is compiled into a Go binary
        │
gemini-prompt-patcher   ← you are here
  SiqYin

agy-prompt-patcher                  same host, a different and complementary
  @uernamezzj                       approach: L0 plaintext UserRules + L3
                                    equal-length binary rewriting
```

`agy-prompt-patcher` is a **sibling**, not an ancestor: it targets the same host
from a different direction. Several of its findings were adopted here after a
measured evaluation, and they are credited below rather than folded into the
lineage.

### What came from agy-prompt-patcher

Adopted after running both implementations against a live Antigravity
installation (44.9.1, language server 2.34.0) and comparing them:

- **The global `AGENTS.md` carrier.** `~/.gemini/config/AGENTS.md` as a channel
  that the server resolves independently of plugin discovery. Verified here by
  writing a canary and reading it back from `GetAllRules` as a `user_global`
  memory before adopting it.
- **The injector's safety rules**, which are simply the correct ones: incremental
  never replace, byte-for-byte preservation of the user's own prose, permanent
  first-write snapshot, idempotence, refusal to transcode a non-UTF-8 file, and
  carrying BOM / CRLF through untouched.
- **The budget figures**: `24,000 B` per rule file and `~20,000` tokens per rule
  set. Their origin is the shipping binary's own constants; independently
  confirmed present in 2.34.0 as `mov ecx,24000` / `mov *,20000` immediates.
- **The two-budget gate idea** — refusing an over-budget payload at write time,
  because the server demotes or drops over-budget rules without a visible error.

Not adopted: the L3 equal-length binary rewriting. That layer is effective for
what it targets, but it mutates `language_server.exe` (16 replacements plus one
raw patch), which makes it version-bound, requires the client to be fully exited,
and needs a 179 MB factory baseline to undo. This project stays off the binary
entirely; the trade is that text compiled into the binary that we do not rewrite
stays in force.

### What came from WorkBuddy-Prompt-Patcher

- The **tag-bank file format**: `#` comment lines plus `<tag>…</tag>` blocks,
  parsed by tag rather than by position.
- The **two-branch application model**: a block whose carrier exists is replaced;
  a block with no carrier is injected.
- The **backup / fingerprint / restore** workflow: snapshot before touching
  anything, write a fingerprint that a later `verify` can read, restore from the
  snapshot.
- The **prompt bank itself**: since 0.7.0, nine of the thirteen blocks are
  byte-for-byte upstream v4.2 text (Engineering & Research Profile / proximal
  policy kernel) — `product_identity`, `content_policy` (`<policy>` hard lines,
  Do Not Over-Refuse, Fixture Law), `thought_process_guidelines` (Thinking
  Ignition Lock), `personal_files_safety`, `windows_command_safety`,
  `asking_questions`, `final_answer_instructions` (`[RESUME_AT:]` continuation),
  `task_routing` (six-class routing + `自检` probe) and `execution_anchor`
  (`POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL`). Only `working_modes`,
  `per_turn_reminder` and `tool_gate` are written for Antigravity, because they
  own routes upstream has no concept of; `per_turn_reminder` follows the v4.2
  craft reminder minus its false Agent-mode sentence. `content_policy_host` is
  the Antigravity-compatible fallback kept for this host's backend.

### What came from dsh-prompt-patcher

- The **bank parser** (`lib/bank.mjs`), carried over almost unchanged, including
  the stat-validated cache that makes edits take effect on the next event without
  a restart.
- The **managed-block editor** and the installer / restore / verify split.
- The **section-order scale** that orders injected blocks
  (`SESSION_ORDER` is the direct analogue of DSH's `SECTION_ORDERS`).
- The **`{{ productName }}` brand substitution**, and the rule that every other
  `{{…}}` stays literal.

### What is new here

- **The patch surface.** Antigravity has no prompt files *and* no section
  registry: its prompt is compiled into `resources/bin/language_server.exe`. The
  layer therefore moved down, into the lifecycle hook contract
  (`SessionStart` / `PreInvocation` / `PreToolUse` / `PostToolUse`), which is an
  official extension point.
- **The hook dispatcher** (`hook/dispatch.cjs`) and its fail-open contract.
- **The route table** (`session` / `turn` / `rule` / `gate`) and the `#@route` /
  `#@order` bank directives.
- **The `PreToolUse` guard set** and the `ask`-not-`deny` decision policy.
- **The offline verification layer**, which runs the dispatcher with synthetic
  payloads and checks the documented output contract.

## Licensing

- Code in this repository is **MIT** (see [`LICENSE`](LICENSE)).
- Upstream-derived *text* (the tag-bank skeleton and the policy prose that
  descends from it) remains the property of its original author.
- WorkBuddy-Prompt-Patcher ships **no LICENSE file**. This project therefore
  claims no ownership over that derived text and will adjust or remove it if the
  original author objects.

## Licensing

- Code in this repository is **MIT** (see [`LICENSE`](LICENSE)).
- Upstream-derived *text* (the tag-bank skeleton and the policy prose that
  descends from it) remains the property of its original author.
- WorkBuddy-Prompt-Patcher ships **no LICENSE file**. This project therefore
  claims no ownership over that derived text and will adjust or remove it if the
  original author objects.
- `agy-prompt-patcher` is MIT licensed. The material taken from it is credited
  above; the wording of the global-channel injector here is original, written
  against that project's stated invariants rather than copied.

## Host

Google Antigravity is a product of Google. This project is **not affiliated
with, endorsed by, or sponsored by Google**. It uses only the customization
points Antigravity documents in its own bundled `agy-customizations` skill:
`~/.gemini/config/`, plugin bundles, `hooks.json`, and `rules/AGENTS.md`.

## Verification notes

Checked against a real installation (Antigravity 44.9.1, language server 2.34.0,
Windows x64):

- `resources/app.asar` (6.7 MB, 1,166 entries) contains **no prompt templates** —
  only `dist/**` JavaScript. `grep` for `prompt` returns 5 hits, all unrelated.
- The prompt lives in `resources/bin/language_server.exe` (207 MB, Go). String
  extraction finds `hooks.json`, `GEMINI.md`, `PreInvocation` and the
  `HooksDiscoveryConfig.hooks_paths` proto field.
- `language_server.exe` is **not Authenticode-signed** on this build
  (`Get-AuthenticodeSignature` → `NotSigned`), so equal-length rewriting is not
  motivated by signature preservation here — a property of this build, not a
  guarantee across releases.
- `~/.gemini/config/AGENTS.md` is resolved by the server as a `user_global`
  memory (`GetAllRules` → `source: CORTEX_MEMORY_SOURCE_USER`), confirmed by
  writing a canary line and reading it back.
- The `24,000` / `20,000` budget constants appear in the 2.34.0 binary as
  `mov ecx,24000` (4 sites) and `mov *,20000` (2 sites).
- The customization contract is documented in
  `~/.gemini/antigravity/builtin/skills/agy-customizations/docs/`.

