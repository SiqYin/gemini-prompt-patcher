# Attribution

## Upstream lineage

**geminy-prompt-patcher is a derivative work.** It carries the mechanism and the
file format of two projects, re-expressed for a third host.

```
WorkBuddy-Prompt-Patcher            the original: XML tag bank, replace-first /
  @uernamezzj                       inject-when-absent, backup / fingerprint /
  (MIT-less upstream)              restore
        ▲
        │  ported to a host with no prompt files
        │
dsh-prompt-patcher                  same bank, applied to an ordered runtime
  SiqYin                            section registry instead of .tpl files
        ▲
        │  ported to a host whose prompt is compiled into a Go binary
        │
geminy-prompt-patcher   ← you are here
  SiqYin
```

### What came from WorkBuddy-Prompt-Patcher

- The **tag-bank file format**: `#` comment lines plus `<tag>…</tag>` blocks,
  parsed by tag rather than by position.
- The **two-branch application model**: a block whose carrier exists is replaced;
  a block with no carrier is injected.
- The **backup / fingerprint / restore** workflow: snapshot before touching
  anything, write a fingerprint that a later `verify` can read, restore from the
  snapshot.
- The **prompt bank itself** is written fresh for Antigravity, but it descends
  from the same seven-tag skeleton the upstream bank established
  (`product_identity`, `content_policy`, `thought_process_guidelines`,
  `personal_files_safety`, `windows_command_safety`, `asking_questions`,
  `final_answer_instructions`).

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

## Host

Google Antigravity is a product of Google. This project is **not affiliated
with, endorsed by, or sponsored by Google**. It uses only the customization
points Antigravity documents in its own bundled `agy-customizations` skill:
`~/.gemini/config/`, plugin bundles, `hooks.json`, and `rules/AGENTS.md`.

## Verification notes

The penetration-testing-friendly guard patterns and the routes documented here
were checked against a real installation (Antigravity 44.9.1, Windows x64):

- `resources/app.asar` (6.7 MB, 1,166 entries) contains **no prompt templates** —
  only `dist/**` JavaScript. `grep` for `prompt` returns 5 hits, all unrelated.
- The prompt lives in `resources/bin/language_server.exe` (207 MB, Go). String
  extraction finds `hooks.json`, `GEMINI.md`, `PreInvocation` and the
  `HooksDiscoveryConfig.hooks_paths` proto field.
- The customization contract is documented in
  `~/.gemini/antigravity/builtin/skills/agy-customizations/docs/`.
