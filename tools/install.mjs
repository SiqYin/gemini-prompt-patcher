#!/usr/bin/env node
/**
 * gemini-prompt-patcher installer.
 *
 *   node tools/install.mjs [--profile global|ide|cli|antigravity2]
 *                          [--prompt <file>] [--force-prompt]
 *                          [--no-rules] [--no-reminder] [--no-gate] [--no-session]
 *                          [--dry-run] [--verify]
 *
 * What it changes, and nothing else:
 *
 *   ~/.gemini/config/plugins/gemini-prompt-patcher/plugin.json       bundle marker
 *   ~/.gemini/config/plugins/gemini-prompt-patcher/hooks.json        lifecycle hooks
 *   ~/.gemini/config/plugins/gemini-prompt-patcher/rules/AGENTS.md   resident rules
 *   ~/.gemini/config/gemini-prompt-patcher/custom_input.txt          the editable bank
 *   ~/.gemini/config/config.json                                     one `plugins` entry
 *
 * Nothing inside `resources/app.asar` or the signed `language_server.exe` is
 * touched, so an application update cannot undo the patch. Every file that is
 * overwritten is snapshotted under `~/.gemini/config/gemini-prompt-patcher/backups/`.
 *
 * @module tools/install
 */

import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parseBank, readBank } from '../lib/bank.mjs'
import {
  ROOT, configHome, configJsonPath, copyTree, dedupeManaged, detectInstall, fileStamp, pluginRoot,
  readJson, readText, stateHome, writeJson, writeText,
} from '../lib/lib.mjs'
import { die, ensureBank, ok, parseArgs, say, snapshot, warn } from './cli-lib.mjs'
import { injectBlock, globalRulesPath } from '../lib/globalrules.mjs'
import { describe, gate as processGate } from './proc.mjs'
import { writeReport } from './report.mjs'
import { VERSION, resolveConfig, ruleText, sessionPreamble, summarise, turnReminder } from '../index.js'

const args = parseArgs(process.argv.slice(2))
const profile = typeof args.profile === 'string' ? args.profile : 'global'
const dryRun = args['dry-run'] === true
const withRules = args['no-rules'] !== true
const withGlobal = args['no-global'] !== true
const reminder = args['no-reminder'] !== true
const gate = args['no-gate'] !== true
const session = args['no-session'] !== true

say('gemini-prompt-patcher installer')
say(`  version : ${VERSION}`)
say(`  profile : ${profile}`)
say(`  config  : ${configHome()}`)
say('')

/* ---------------------------------------------------------- process gate */

// A bundle added to a running client is not discovered until restart, and a plan
// written now can be clobbered by the client's own config save. Warn by default;
// block with --require-closed; close with --kill.
const verdict = processGate({ kill: args.kill === true && dryRun === false })
if (verdict.killed.length > 0) ok(`closed ${verdict.killed.length} process(es): ${verdict.killed.join(', ')}`)
if (verdict.blocked) {
  if (dryRun === false && (args['require-closed'] === true || args.kill === true)) {
    say('')
    say('[BLOCKED] Antigravity is still running:')
    say(`          ${describe(verdict.remaining.length > 0 ? verdict.remaining : verdict.running)}`)
    say('          Quit it completely, or re-run with --kill to close it first.')
    process.exitCode = 2
    process.exit(2)
  }
  warn(`Antigravity is running: ${describe(verdict.remaining.length > 0 ? verdict.remaining : verdict.running)}`)
  warn('the bundle is read at startup — restart or open a new conversation after this install')
}

/* --------------------------------------------------------------- install */

const install = detectInstall()
if (install === null) {
  warn('no Antigravity installation found — continuing, because the customization root is enough to install into.')
} else {
  ok(`antigravity ${install.version}  ${install.root}`)
}

/* ------------------------------------------------------------------ bank */

const state = stateHome()
const bankTarget = join(state, 'custom_input.txt')
if (dryRun) {
  say(`[dry]  would ensure bank at ${bankTarget}`)
} else {
  mkdirSync(state, { recursive: true })
}
const bankInfo = dryRun
  ? { bank: bankTarget, created: !existsSync(bankTarget) }
  : ensureBank({ force: args['force-prompt'] === true, promptPath: typeof args.prompt === 'string' ? args.prompt : undefined, target: bankTarget })
const bankText = existsSync(bankInfo.bank) ? readText(bankInfo.bank) : readText(join(ROOT, 'prompt', 'custom_input.txt'))
const bank = parseBank(bankText)
if (bank.order.length === 0) die(`the prompt bank at ${bankInfo.bank} has no usable blocks.`)

const config = resolveConfig({
  promptFile: bankInfo.bank,
  brand: args.brand,
  gate,
  reminder,
  session,
})
/* `readBank` reads the file, which a dry run must not have created yet, so the
 * dry-run path parses the shipped text directly. */
const runtimeBank = dryRun ? parseBank(bankText, { brand: config.brand }) : readBank(config)

/** Rule text, filled in below; declared here because `report()` reads it. */
let rules = ''

/* ---------------------------------------------------------------- backup */

const plugin = pluginRoot()
const hooksPath = join(plugin, 'hooks.json')
const manifestPath = join(plugin, 'plugin.json')
const rulesPath = join(plugin, 'rules', 'AGENTS.md')
const configPath = configJsonPath()

const touched = [hooksPath, manifestPath, rulesPath, configPath, globalRulesPath()]
const previouslyInstalled = existsSync(hooksPath)
const backup = dryRun
  ? { dir: '(dry run — nothing snapshotted)', copied: [], reused: false, pristine: true }
  : snapshot(profile, touched, { patchedHint: previouslyInstalled })
ok(`backup ${backup.dir}${backup.reused ? '  (pre-install snapshot reused)' : ''}`)
if (backup.copied.length > 0) {
  for (const path of backup.copied) say(`       ${path}`)
}
if (backup.pristine === false) {
  warn('the patch was already present and no original snapshot existed — this snapshot is marked dirty,')
  warn('so restore will not replay it as an original.')
}

/* Computed before the dry-run exit so the report is identical either way. */
rules = withRules ? ruleText(runtimeBank) : ''

if (dryRun) {
  say('')
  say(`[dry]  would enable gemini-prompt-patcher in ${configPath}`)
  warn('dry run — nothing was written')
  report()
  process.exit(0)
}

/* ------------------------------------------------------------ plugin tree */

mkdirSync(plugin, { recursive: true })
writeJson(manifestPath, readJson(join(ROOT, 'plugin', 'plugin.json'), { name: 'gemini-prompt-patcher' }))

/* The hook commands are relative to the directory containing hooks.json, so the
 * dispatcher has to be reachable from there. Copy the runtime into the plugin
 * directory rather than referencing the checkout, which the user may move. */
copyTree(join(ROOT, 'hook'), join(plugin, 'hook'))
copyTree(join(ROOT, 'lib'), join(plugin, 'lib'))
writeText(join(plugin, 'index.js'), readText(join(ROOT, 'index.js')))
writeText(join(plugin, 'package.json'), readText(join(ROOT, 'package.json')))

const hooks = readJson(join(ROOT, 'plugin', 'hooks.json'), {})
if (gate === false) delete hooks['gemini-prompt-patcher'].PreToolUse
if (reminder === false) delete hooks['gemini-prompt-patcher'].PreInvocation
if (session === false) delete hooks['gemini-prompt-patcher'].SessionStart
writeJson(hooksPath, hooks)

/* ---------------------------------------------------------------- rules */

if (rules !== '') {
  writeText(rulesPath, [
    '<!-- gemini-prompt-patcher: generated from custom_input.txt at install time. -->',
    '<!-- Edit ~/.gemini/config/gemini-prompt-patcher/custom_input.txt, then re-run install. -->',
    '',
    rules,
    '',
  ].join('\n'))
  ok(`rules    ${rulesPath}`)
  say(`         ${rules.length} chars`)
} else if (withRules) {
  warn('no tag routes to `rule` — rules/AGENTS.md not written')
}

/* ------------------------------------------------------- global rule channel */

// The plugin `rules/` directory only reaches the model while the plugin is
// discovered and enabled. `~/.gemini/config/AGENTS.md` is a `user_global` memory
// the server resolves independently of plugin discovery, so the same rule text
// is installed there as a second, independent carrier.
let globalResult = null
if (withGlobal && rules !== '') {
  // Repair a file that accumulated two managed blocks before injecting the new
  // one: upsert replaces the first block only, leaving a stale second behind.
  const repaired = dedupeManaged(readText(globalRulesPath()))
  if (repaired.removed > 0) {
    writeText(globalRulesPath(), repaired.text)
    warn(`removed ${repaired.removed} duplicate managed block(s) from ${globalRulesPath()}`)
  }
  // prefixBytes counts the plugin rules file too: both carriers land in the same
  // always-on rule-set budget, so the gate must see their combined weight.
  globalResult = injectBlock(rules, {
    dryRun,
    prefixBytes: Buffer.byteLength(rules, 'utf8'),
  })
  if (globalResult.ok) {
    ok(`global   ${globalRulesPath()}`)
    say(`         ${globalResult.changed ? (globalResult.created ? 'created' : 'written') : 'unchanged'}`
      + ` · ~${globalResult.budget.tokens} tokens of ${globalResult.budget.bytes} B`
      + (globalResult.backup === null ? '' : ` · snapshot ${globalResult.backup}`))
  } else {
    warn(`global channel refused: ${globalResult.reason}`)
  }
} else if (withGlobal) {
  warn('no tag routes to `rule` — the global channel was left alone')
}

/* --------------------------------------------------------------- enable */

const configJson = readJson(configPath, {}) ?? {}
configJson.plugins = configJson.plugins ?? {}
configJson.plugins['gemini-prompt-patcher'] = { enabled: true }
writeJson(configPath, configJson)

/* ------------------------------------------------------------- fingerprint */

const record = {
  plugin: 'gemini-prompt-patcher',
  version: VERSION,
  at: new Date().toISOString(),
  profile,
  configHome: configHome(),
  pluginRoot: plugin,
  bank: bankInfo.bank,
  bankCreated: bankInfo.created,
  hooks: hooksPath,
  rules: rules === '' ? null : rulesPath,
  globalRules: globalResult === null || globalResult.ok === false ? null : globalResult.path,
  globalRulesBackup: globalResult?.backup ?? null,
  backup: backup.dir,
  antigravity: install === null ? null : { version: install.version, root: install.root },
  tags: summarise(runtimeBank),
  sessionBytes: Buffer.byteLength(sessionPreamble(runtimeBank), 'utf8'),
  turnBytes: Buffer.byteLength(turnReminder(runtimeBank), 'utf8'),
  rulesBytes: Buffer.byteLength(rules, 'utf8'),
  backupPristine: backup.pristine,
}
writeJson(join(stateHome(), 'last-install.json'), record)
if (args['json-report'] !== undefined) {
  record.report = writeReport({ tool: 'install', ...record }, typeof args['json-report'] === 'string' ? args['json-report'] : undefined)
}

/* ---------------------------------------------------------------- report */

say('')
report()
say('')
say('Next:')
say('  1. Restart Antigravity (or start a new conversation) so the plugin bundle is loaded.')
say(`  2. Verify:  node "${join(ROOT, 'tools', 'verify.mjs')}" --profile ${profile}`)
say('  3. Edit the bank; hook events re-read it by mtime — no restart needed.')
say('')

if (args.verify === true) {
  const { runVerify } = await import('./verify.mjs')
  await runVerify({ profile, runtime: args['no-runtime'] !== true })
}

/* ------------------------------------------------------------------ helpers */

function report() {
  ok(`bank     ${bankInfo.bank}${bankInfo.created ? '  (created)' : (bankInfo.upgraded ? `  (upgraded ${bankInfo.fromVersion || 'older release'} → ${VERSION})` : (bankInfo.stale ? '  (existing, kept — DIFFERS from the shipped bank)' : '  (existing, current)'))}`)
  if (bankInfo.stale === true) {
    warn('the bank on disk is not the one this release ships; `--force-prompt` replaces it,')
    warn('backing the current one up first. Everything else was still upgraded.')
  }
  say(`         ${runtimeBank.order.length} tags · ${(runtimeBank.bytes / 1024).toFixed(1)} KB`)
  for (const entry of summarise(runtimeBank)) {
    say(`         ${entry.tag.padEnd(28)} ${entry.route.padEnd(8)} ${String(entry.bytes).padStart(6)} B`)
  }
  for (const warning of runtimeBank.warnings) warn(warning)

  const sessionText = sessionPreamble(runtimeBank)
  const turnText = turnReminder(runtimeBank)
  say('')
  ok(`plugin   ${plugin}`)
  say(`         manifest  ${manifestPath}`)
  say(`         hooks     ${hooksPath}`)
  const sessionBytes = Buffer.byteLength(sessionText, 'utf8')
  say(`         session   ${sessionBytes} B per conversation (${sessionText.length} chars)`)
  say(`         reminder  ${turnText.length} chars per turn`)
  say(`         rules     ${rules.length} chars`)
  say(`         config    ${configPath}`)
  if (sessionBytes > 32_000) {
    warn(`the SessionStart payload is ${sessionBytes} B — large enough that a client-side cap, if one exists, would truncate it`)
  }
  say('')
  say(`bank mtime : ${fileStamp(bankInfo.bank)}`)
}
