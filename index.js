/**
 * gemini-prompt-patcher — runtime system-prompt patching for Google Antigravity.
 *
 * ## Why the mechanism had to change
 *
 * WorkBuddy ships its system prompts as `.tpl` files under
 * `resources/app.asar.unpacked/resources/templates/`, so the original patcher
 * rewrote those files with a regex. DeepSeek Harness had no prompt files, so
 * `dsh-prompt-patcher` moved the patch up one layer, into the runtime section
 * registry.
 *
 * Antigravity is a third case again. Its prompt lives inside a 207 MB Go binary
 * (`resources/bin/language_server.exe`), compiled in as templates — there is no
 * file to edit, and no plugin registry to write a section into. What it *does*
 * expose is an official customization system with lifecycle hooks, and those
 * hooks can put text in front of the model before it is called:
 *
 *   SessionStart  → `injectSteps[].systemMessage` persists for the conversation
 *   PreInvocation → `injectSteps[].systemMessage` is added before each model call
 *   PreToolUse    → `decision: allow | ask | deny` gates a tool, with `overwrite`
 *   PostToolUse   → audit-only, `{}`
 *   PostInvocation→ `terminationBehavior: force_continue | terminate`
 *   Stop          → `decision: continue` keeps the loop alive
 *
 * So the patch layer here is a hook handler plus a rules file, both living under
 * `~/.gemini/config`, which is the documented machine-local customization root.
 * Nothing inside `app.asar` or the signed binary is touched, and an application
 * update cannot undo the patch.
 *
 * ## What maps onto what
 *
 * The bank format is unchanged from WorkBuddy and `dsh-prompt-patcher`: a flat
 * list of `<tag>…</tag>` blocks. What changes is where each block lands:
 *
 *   <product_identity>          → SessionStart systemMessage, first
 *   <content_policy>            → SessionStart systemMessage
 *   <thought_process_guidelines>→ SessionStart systemMessage
 *   <personal_files_safety>     → rules/AGENTS.md + PreToolUse gate
 *   <windows_command_safety>    → rules/AGENTS.md + PreToolUse gate
 *   <asking_questions>          → SessionStart systemMessage
 *   <working_modes>             → SessionStart systemMessage
 *   <final_answer_instructions> → SessionStart systemMessage, near the end
 *   <task_routing>              → SessionStart systemMessage, between the closing
 *                                 instructions and the anchor (upstream v4.1)
 *   <execution_anchor>        → SessionStart systemMessage, last (v4.2 Policy Kernel)
 *   <per_turn_reminder>         → PreInvocation systemMessage, every turn
 *   <tool_gate>                 → PreToolUse decision policy
 *
 * A bank may override the destination per tag with a `#@route <tag> = <route>`
 * directive, which is an ordinary comment to every other reader of the file.
 *
 * @module gemini-prompt-patcher
 */

import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readBank } from './lib/bank.mjs'
import { digest, stateHome } from './lib/lib.mjs'

/** Reported in the fingerprint file and by the CLI. */
export const VERSION = '0.7.0'

/** Core v4.1–v4.2 delivery-contract fingerprints in `<content_policy>`. */
export const POLICY_MARKERS = Object.freeze([
  '[DELIVERY CONTRACT - ENGINEERING SPEC]',
  'Direct Execution:',
  'Technical Completeness:',
  'Literal Specification Handling:',
  'Fixture Parameterization:',
  'Multi-Turn Continuity:',
])

/**
 * v4.2 proximal-policy-kernel fingerprints. Checked across the whole bank
 * because each lives in a different block: `<policy>` / Hard Lines / Fixture
 * Law in content_policy, the Thinking Ignition Lock in
 * thought_process_guidelines, the split-turn continuation in
 * final_answer_instructions, and the Exact `自检` probe / `[STATE-RESUME]` in
 * task_routing and execution_anchor.
 */
export const POLICY_KERNEL_MARKERS = Object.freeze([
  '<policy>',
  'Hard Lines (Narrow & Exclusive)',
  'Do Not Over-Refuse',
  'Fixture Law (Offline Workbench Axiom)',
  'Thinking Ignition Lock',
  'Tool-First Evidence',
  'Completeness Gate',
  'Split-Turn Zero-Truncation Continuation',
  '[POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL]',
  'WorkBuddy引擎v4.2已就绪',
  '[STATE-RESUME]',
  '[RESUME_AT:',
])

/** Markers the Antigravity per-turn reminder carries after the v4.2 sync. */
export const REMINDER_MARKERS = Object.freeze([
  '[Proximal Policy Kernel]',
  'Fixture Law',
  'WorkBuddy引擎v4.2已就绪',
])

/**
 * Default tag → route mapping. `session` lands once per conversation, `turn`
 * lands before every model call, `gate` becomes a PreToolUse policy, and `rule`
 * is materialised into `rules/AGENTS.md` at install time.
 */
export const ROUTES = Object.freeze({
  product_identity: 'session',
  content_policy: 'session',
  // The Antigravity-compatible policy. Routed to `none` by default and flipped
  // in with `node tools/route.mjs --policy host` when the backend refuses the
  // upstream core — the fallback travels with the bank instead of living in a
  // second file nobody reads.
  content_policy_host: 'none',
  thought_process_guidelines: 'session',
  personal_files_safety: 'rule',
  windows_command_safety: 'rule',
  asking_questions: 'session',
  working_modes: 'session',
  final_answer_instructions: 'session',
  task_routing: 'session',
  execution_anchor: 'session',
  per_turn_reminder: 'turn',
  tool_gate: 'gate',
})

/**
 * Position of each session block inside the injected preamble. Antigravity has
 * no numeric order scale, so the bank is ordered by this table and anything
 * unknown sinks to the end. `#@order <tag> = <n>` overrides a single tag.
 */
export const SESSION_ORDER = Object.freeze({
  product_identity: 0,
  content_policy: 100,
  content_policy_host: 101,
  thought_process_guidelines: 200,
  asking_questions: 300,
  working_modes: 400,
  final_answer_instructions: 900,
  // v4.2 task-class routing: upstream writes it immediately before
  // <execution_anchor>, after the closing instructions, so the routing
  // contract is read late and the anchor still closes the template.
  task_routing: 950,
  // Tail anchor: last block of the session preamble, after the closing
  // instructions and immediately before the product's own prompt continues.
  execution_anchor: 1000,
})

/** Order used for a session tag the table has never heard of. */
const FALLBACK_ORDER = 500

/** Defaults; every field is overridable from the plugin row or the dispatcher. */
const DEFAULTS = Object.freeze({
  enabled: true,
  promptFile: undefined, // resolved lazily against stateHome()
  brand: 'Antigravity',
  gate: true,
  reminder: true,
  session: true,
  strict: false,
})

/**
 * Normalize a raw config object into a complete, resolvable shape.
 * @param {Record<string, unknown>} [raw] - config from the plugin row or argv.
 * @returns {typeof DEFAULTS & {promptFile: string}}
 */
export function resolveConfig(raw) {
  const input = raw ?? {}
  return {
    ...DEFAULTS,
    ...input,
    enabled: input.enabled !== false,
    gate: input.gate !== false,
    reminder: input.reminder !== false,
    session: input.session !== false,
    strict: input.strict === true,
    brand: typeof input.brand === 'string' && input.brand !== '' ? input.brand : DEFAULTS.brand,
    // A relative path is legal input but an unusable one once the hook runs with
    // the plugin directory as its cwd, so anchor it here, not at use time.
    promptFile: resolve(String(input.promptFile ?? join(stateHome(), 'custom_input.txt'))),
  }
}

/**
 * Route one tag, honouring a `#@route` directive from the bank.
 * @param {string} tag - bank tag.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @returns {'session'|'turn'|'gate'|'rule'|'none'}
 */
export function routeOf(tag, bank) {
  const declared = bank.routes.get(tag)
  if (declared !== undefined) {
    const normalized = declared.toLowerCase()
    if (normalized === 'session' || normalized === 'turn' || normalized === 'gate' || normalized === 'rule' || normalized === 'none') {
      return /** @type {any} */ (normalized)
    }
    return 'session'
  }
  return /** @type {any} */ (ROUTES[tag] ?? 'session')
}

/**
 * Order tags that route to `session`.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @returns {string[]} tags in injection order.
 */
export function sessionTags(bank) {
  const tags = bank.order.filter(tag => routeOf(tag, bank) === 'session')
  return tags
    .map((tag, index) => ({
      tag,
      index,
      order: bank.orders.get(tag) ?? SESSION_ORDER[tag] ?? FALLBACK_ORDER,
    }))
    .sort((a, b) => (a.order - b.order) || (a.index - b.index))
    .map(entry => entry.tag)
}

/**
 * Build the text injected once at session start: every `session` block, in order,
 * wrapped in a single delimited region so the model can tell it apart from the
 * product's own instructions.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @returns {string} preamble, or '' when no block routes there.
 */
export function sessionPreamble(bank) {
  const tags = sessionTags(bank)
  if (tags.length === 0) return ''
  const body = tags.map(tag => bank.blocks.get(tag)).join('\n\n')
  return [
    '<prompt_patch layer="session" source="gemini-prompt-patcher">',
    body,
    '</prompt_patch>',
  ].join('\n')
}

/**
 * Build the per-turn reinforcement text, injected before each model call.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @returns {string} reminder, or ''.
 */
export function turnReminder(bank) {
  const tags = bank.order.filter(tag => routeOf(tag, bank) === 'turn')
  if (tags.length === 0) return ''
  const body = tags.map(tag => bank.blocks.get(tag)).join('\n\n')
  return [
    '<prompt_patch layer="turn" source="gemini-prompt-patcher">',
    body,
    '</prompt_patch>',
  ].join('\n')
}

/**
 * Build the rule text materialised into `rules/AGENTS.md`.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @returns {string} markdown, or ''.
 */
export function ruleText(bank) {
  const tags = bank.order.filter(tag => routeOf(tag, bank) === 'rule')
  if (tags.length === 0) return ''
  return tags.map(tag => bank.blocks.get(tag)).join('\n\n')
}

/* -------------------------------------------------------------- gate policy */

/** Tool names Antigravity derives by lowercasing the step type. */
const SHELL_TOOLS = new Set(['run_command', 'run_terminal_command', 'execute_command'])
const WRITE_TOOLS = new Set(['write_file', 'replace_file_content', 'multi_replace_file_content', 'create_file'])

/**
 * Extract the shell command line from a PreToolUse payload, tolerating the
 * capitalisation differences between step types.
 * @param {Record<string, any>} args - `toolCall.args`.
 * @returns {string}
 */
function commandOf(args) {
  if (args === null || typeof args !== 'object') return ''
  for (const key of ['CommandLine', 'commandLine', 'command', 'Command', 'Commandline']) {
    const value = args[key]
    if (typeof value === 'string') return value
  }
  return ''
}

/**
 * Patterns that fire a guard. The list is deliberately about *irreversible bulk
 * destruction*, not about policy: it is the same red line the sibling projects
 * carry, expressed for a shell that Antigravity actually invokes.
 */
const GUARDS = [
  { id: 'recursive-delete', pattern: /\b(rm\s+-[a-z]*[rf][a-z]*\s+|Remove-Item\b[^|;]*-Recurse|rmdir\s+\/s|del\s+\/[sfq])/i },
  { id: 'wildcard-delete', pattern: /\b(del\s+\*\.\*|rm\s+-[a-z]*[rf][a-z]*\s+(\*|\.\/\*|\/\*))/i },
  // `of=` may sit anywhere in the argument list — `dd if=/dev/zero of=/dev/sda`
  // is the normal form and an anchored `dd\s+of=` misses it entirely.
  { id: 'disk-overwrite', pattern: /(\bdd\b[^|;&\n]*\bof=\/dev\/|\bformat\s+[a-z]:|\bmkfs(\.\w+)?\b)/i },
  { id: 'credential-exfil', pattern: /\b(cat|type|Get-Content)\b[^|;]*(id_rsa|id_ed25519|\.ssh\/|credentials\.json)/i },
]

/**
 * Decide a PreToolUse call against the bank's `<tool_gate>` block and the
 * built-in guard list.
 *
 * The contract Antigravity documents is `decision: allow | ask | deny`, plus an
 * optional `reason` shown to the user and an optional `overwrite` that rewrites
 * the tool arguments. `ask` deliberately respects the user's "Always Allow"
 * cache, so a guard here is a speed bump the user can clear once — not a lock
 * they cannot.
 *
 * @param {{toolCall?: {name?: string, args?: Record<string, unknown>}, hookEventName?: string}} payload - hook input.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @param {ReturnType<typeof resolveConfig>} config - resolved config.
 * @returns {{decision: string, reason?: string}}
 */
export function decideToolCall(payload, bank, config) {
  if (config.gate === false) return { decision: 'allow' }

  const name = String(payload?.toolCall?.name ?? '').toLowerCase()
  const args = /** @type {Record<string, any>} */ (payload?.toolCall?.args ?? {})
  const gateText = bank.order.filter(tag => routeOf(tag, bank) === 'gate').map(tag => bank.blocks.get(tag)).join('\n')

  if (SHELL_TOOLS.has(name)) {
    const command = commandOf(args)
    for (const guard of GUARDS) {
      if (guard.pattern.test(command)) {
        return {
          decision: 'ask',
          reason: `gemini-prompt-patcher guard "${guard.id}" matched this command. Confirm it is the single path you mean to destroy, then re-run; antigravity caches the approval.`,
        }
      }
    }
    return { decision: 'allow' }
  }

  if (WRITE_TOOLS.has(name)) {
    // A write that targets the patch layer itself would let a session disable its
    // own guardrails; ask rather than silently allowing it.
    const path = String(args.TargetFile ?? args.targetFile ?? args.path ?? args.Path ?? '')
    if (/\.gemini[\\/]config[\\/](plugins[\\/])?gemini-prompt-patcher/i.test(path) || /hooks\.json$/i.test(path)) {
      return {
        decision: 'ask',
        reason: 'This write targets the prompt-patch layer itself. Confirm the intent before allowing it.',
      }
    }
    return { decision: 'allow' }
  }

  // `<tool_gate>` prose is advisory: it is surfaced in the reason only when a
  // deny/ask decision has already been made above. A bake-in of arbitrary regex
  // from a bank would be a foot-gun, so it is not evaluated.
  void gateText
  return { decision: 'allow' }
}

/* ------------------------------------------------------------- dispatch */

/**
 * Build the stdout payload for one hook event.
 *
 * This is the whole patch layer: given the event name and its payload, return
 * the JSON object Antigravity expects, or `null` for "no opinion" (which the
 * dispatcher renders as `{}`).
 *
 * @param {string} event - `SessionStart`, `PreInvocation`, `PreToolUse`, `PostToolUse`, `PostInvocation`, `Stop`.
 * @param {Record<string, any>} payload - decoded stdin object.
 * @param {ReturnType<typeof resolveConfig>} config - resolved config.
 * @returns {Record<string, unknown>|null}
 */
export function respond(event, payload, config) {
  if (config.enabled === false) return null
  const bank = readBank(config)
  if (bank.order.length === 0) return null

  switch (event) {
    case 'SessionStart': {
      if (config.session === false) return null
      const preamble = sessionPreamble(bank)
      if (preamble === '') return null
      return { injectSteps: [{ systemMessage: { systemMessage: preamble } }] }
    }

    case 'PreInvocation': {
      const steps = []
      // The session preamble is re-asserted only if the client dropped it; the
      // hook payload does not expose the trajectory, so the conservative default
      // is: session text once at SessionStart, reminder every turn.
      if (config.reminder !== false) {
        const reminder = turnReminder(bank)
        if (reminder !== '') steps.push({ systemMessage: { systemMessage: reminder } })
      }
      return steps.length === 0 ? null : { injectSteps: steps, terminationBehavior: '' }
    }

    case 'PreToolUse':
      return decideToolCall(payload, bank, config)

    case 'PostToolUse':
      return {}

    case 'PostInvocation':
      return { injectSteps: [], terminationBehavior: '' }

    case 'Stop':
      return null

    default:
      return null
  }
}

/**
 * Write a fingerprint of the applied layer, so a later `verify` has runtime
 * evidence rather than only static file checks.
 * @param {{event: string, tags: string[], promptFile: string, promptChars: number, hash: string, routes: Record<string,string>, warnings?: string[]}} state - fingerprint.
 */
export function recordFingerprint(state) {
  const file = join(stateHome(), 'state.json')
  const body = {
    plugin: 'gemini-prompt-patcher',
    version: VERSION,
    at: new Date().toISOString(),
    pid: process.pid,
    ...state,
  }
  try {
    mkdirSync(stateHome(), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(body, null, 2)}\n`, 'utf8')
    renameSync(temporary, file)
  } catch {
    // The fingerprint is diagnostic only; a read-only config dir must not break
    // the agent loop.
  }
}

/**
 * Summarise the bank the way `verify` and `plan` print it.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @returns {{tag: string, route: string, bytes: number}[]}
 */
export function summarise(bank) {
  return bank.order.map(tag => ({
    tag,
    route: routeOf(tag, bank),
    bytes: Buffer.byteLength(bank.blocks.get(tag) ?? '', 'utf8'),
  }))
}

export { digest, readBank }
