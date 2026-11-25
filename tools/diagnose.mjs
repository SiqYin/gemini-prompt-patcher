#!/usr/bin/env node
/**
 * gemini-prompt-patcher diagnose.
 *
 *   node tools/diagnose.mjs [--profile global] [--json]
 *
 * Read-only full sweep, the counterpart of `verify`: verify answers "does the
 * hook fire", diagnose answers "why is the patch not live". It walks the host
 * (Antigravity build and version), the customization root (`config.json`, plugin
 * enablement), the plugin tree (hooks, manifest, dispatcher), both rule carriers
 * (plugin `rules/AGENTS.md` and the global `AGENTS.md` channel with its byte
 * budget), the tag bank (per-route counts, duplicates, overrides), the runtime
 * fingerprint and the backup inventory.
 *
 * Nothing is written and nothing is repaired.
 *
 * @module tools/diagnose
 */

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBank } from '../lib/bank.mjs'
import {
  agentApiPath, configHome, configJsonPath, detectInstall, pluginRoot,
  readJson, stateHome,
} from '../lib/lib.mjs'
import { MAX_FILE_BYTES, inspectChannel } from '../lib/globalrules.mjs'
import { routeOf, sessionTags } from '../index.js'
import { parseArgs, say } from './cli-lib.mjs'

const PLUGIN_NAME = 'gemini-prompt-patcher'
const ROUTE_NAMES = ['session', 'turn', 'rule', 'gate', 'none']

/**
 * Run the sweep.
 * @param {{profile?: string, json?: boolean}} options - target profile and output mode.
 * @returns {number} 0 when no FAIL was recorded.
 */
export function runDiagnose(options = {}) {
  const asJson = options.json === true
  const profile = options.profile ?? 'global'
  /** @type {Array<{group: string, level: string, label: string, detail: string}>} */
  const rows = []
  const add = (group, level, label, detail = '') => rows.push({ group, level, label, detail })

  /* ------------------------------------------------------------- host */

  add('Host', 'INFO', 'Node.js', process.version)
  add('Host', 'INFO', 'Customization root', configHome())
  const install = detectInstall()
  if (install === null) {
    add('Host', 'FAIL', 'Antigravity install', 'not detected (set AGY_INSTALL_DIR)')
  } else {
    add('Host', 'PASS', 'Antigravity install', install.root)
    add('Host', 'PASS', 'Antigravity version', install.version)
    add('Host', install.languageServer ? 'PASS' : 'WARN', 'Language server',
      install.languageServer ?? 'not found next to the install root')
  }
  const api = agentApiPath()
  add('Host', api ? 'PASS' : 'WARN', 'agentapi', api ?? 'not found (runtime verification unavailable)')

  /* ----------------------------------------------------------- config */

  const configPath = configJsonPath()
  const config = readJson(configPath, null)
  add('Config', config === null ? 'FAIL' : 'PASS', 'config.json', configPath)
  if (config !== null) {
    const enabled = config?.plugins?.[PLUGIN_NAME]?.enabled === true
    add('Config', enabled ? 'PASS' : 'FAIL', 'Plugin enabled in config.json',
      enabled ? `${PLUGIN_NAME}: enabled` : 'not enabled — Antigravity will not load the bundle')
    const count = Object.keys(config?.plugins ?? {}).length
    add('Config', 'INFO', 'Registered plugins', String(count))
  }

  /* ----------------------------------------------------------- plugin */

  const plugin = pluginRoot()
  add('Plugin', existsSync(plugin) ? 'PASS' : 'FAIL', 'Plugin directory', plugin)
  const hooksPath = join(plugin, 'hooks.json')
  const hooks = readJson(hooksPath, null)
  add('Plugin', hooks === null ? 'FAIL' : 'PASS', 'hooks.json', hooksPath)
  if (hooks !== null) {
    const entry = hooks[PLUGIN_NAME] ?? {}
    const events = Object.keys(entry)
    add('Plugin', events.length > 0 ? 'PASS' : 'FAIL', 'Hook events', events.join(', ') || '(none)')
    for (const required of ['SessionStart', 'PreInvocation', 'PreToolUse']) {
      add('Plugin', entry[required] ? 'PASS' : 'WARN', `Hook ${required}`, entry[required] ? 'registered' : 'missing')
    }
  }
  const manifest = readJson(join(plugin, 'plugin.json'), null)
  add('Plugin', manifest === null ? 'WARN' : 'PASS', 'plugin.json',
    manifest === null ? 'missing or unreadable' : (manifest.name ?? PLUGIN_NAME))
  add('Plugin', existsSync(join(plugin, 'hook', 'dispatch.cjs')) ? 'PASS' : 'FAIL',
    'Dispatcher', join(plugin, 'hook', 'dispatch.cjs'))
  add('Plugin', existsSync(join(plugin, 'index.js')) ? 'PASS' : 'WARN',
    'Runtime copy', join(plugin, 'index.js'))

  /* -------------------------------------------------------- rule carriers */

  const pluginRules = join(plugin, 'rules', 'AGENTS.md')
  if (existsSync(pluginRules)) {
    const bytes = statSync(pluginRules).size
    add('Rules', bytes <= MAX_FILE_BYTES ? 'PASS' : 'FAIL', 'Plugin rules file',
      `${bytes} B of ${MAX_FILE_BYTES} B`)
    add('Rules', 'INFO', 'Plugin rules mtime', statSync(pluginRules).mtime.toISOString())
  } else {
    add('Rules', 'WARN', 'Plugin rules file', 'not written — no tag routes to `rule`?')
  }

  const channel = inspectChannel()
  add('Rules', channel.injected ? 'PASS' : 'WARN', 'Global rule channel',
    `${channel.path}${channel.injected ? '' : '  (no managed block)'}`)
  add('Rules', channel.exists ? 'INFO' : 'WARN', 'Global file', channel.exists ? `${channel.bytes} B` : 'missing')
  if (channel.budget) {
    const budget = channel.budget
    add('Rules', budget.ok ? 'PASS' : 'FAIL', 'Budget',
      budget.ok
        ? `${budget.tokens ?? '?'} tokens · ${budget.bytes ?? '?'} B  (cap ${MAX_FILE_BYTES} B)`
        : budget.reason)
  }
  add('Rules', channel.backedUp ? 'PASS' : 'WARN', 'Pre-install snapshot',
    channel.backedUp ? 'present' : 'absent — the user original cannot be restored')

  /* ------------------------------------------------------------- bank */

  const state = stateHome()
  const bankFile = join(state, 'custom_input.txt')
  const bank = readBank({ promptFile: bankFile, brand: 'Antigravity' })
  add('Bank', bank.order.length > 0 ? 'PASS' : 'FAIL', 'File', bankFile)
  add('Bank', bank.order.length > 0 ? 'PASS' : 'FAIL', 'Blocks',
    `${bank.order.length} tags · ${(bank.bytes / 1024).toFixed(1)} KB`)

  const perRoute = Object.fromEntries(ROUTE_NAMES.map(name => [name, []]))
  for (const tag of bank.order) perRoute[routeOf(tag, bank)].push(tag)
  add('Bank', 'INFO', 'By route',
    ROUTE_NAMES.filter(name => perRoute[name].length > 0)
      .map(name => `${name}:${perRoute[name].length}`).join(' · '))
  add('Bank', bank.routes.size > 0 ? 'INFO' : 'PASS', 'Route overrides',
    bank.routes.size === 0 ? 'none' : [...bank.routes].map(([tag, route]) => `${tag}=${route}`).join(', '))
  add('Bank', bank.orders.size > 0 ? 'INFO' : 'PASS', 'Order overrides',
    bank.orders.size === 0 ? 'none' : [...bank.orders].map(([tag, order]) => `${tag}=${order}`).join(', '))
  add('Bank', bank.warnings.length === 0 ? 'PASS' : 'WARN', 'Parser warnings',
    bank.warnings.length === 0 ? 'none' : bank.warnings.join(' | '))
  const session = sessionTags(bank)
  add('Bank', session.at(-1) === 'execution_anchor' ? 'PASS' : 'INFO', 'Session order tail',
    session.slice(-3).join(' → ') || '(none)')

  /* ---------------------------------------------------------- runtime */

  const installRecord = readJson(join(state, 'last-install.json'), null)
  add('Runtime', installRecord === null ? 'WARN' : 'PASS', 'Install record',
    join(state, 'last-install.json'))
  const fingerprintPath = join(state, 'state.json')
  const fingerprint = readJson(fingerprintPath, null)
  add('Runtime', fingerprint === null ? 'WARN' : 'PASS', 'Hook fingerprint', fingerprintPath)
  if (fingerprint !== null) {
    add('Runtime', 'INFO', 'Last event', `${fingerprint.event ?? '?'} · ${fingerprint.at ?? '?'}`)
    add('Runtime', 'INFO', 'Last assembly',
      `${fingerprint.promptChars ?? '?'} chars · hash ${fingerprint.hash ?? '?'}`)
    const missing = bank.order.filter(tag => (fingerprint.tags ?? []).includes(tag) === false)
    add('Runtime', missing.length === 0 ? 'PASS' : 'WARN', 'Runtime bank == disk bank',
      missing.length === 0 ? 'all tags' : `missing ${missing.join(', ')}`)
  } else {
    add('Runtime', 'INFO', 'Next step', 'run one Antigravity session so the hook records a fingerprint')
  }

  /* ---------------------------------------------------------- backups */

  const backupsRoot = join(stateHome(), 'backups')
  if (existsSync(backupsRoot)) {
    const entries = readdirSync(backupsRoot, { withFileTypes: true })
      .filter(item => item.isDirectory() && item.name.endsWith(`-${profile}`))
      .map(item => item.name)
      .sort()
    add('Backups', entries.length > 0 ? 'PASS' : 'WARN', 'Snapshots',
      entries.length > 0 ? `${entries.length} · latest ${entries.at(-1)}` : `none for profile "${profile}"`)
  } else {
    add('Backups', 'WARN', 'Snapshots', `no backup tree at ${backupsRoot}`)
  }

  /* ---------------------------------------------------------- verdict */

  const fails = rows.filter(row => row.level === 'FAIL')
  const warns = rows.filter(row => row.level === 'WARN')

  if (asJson) {
    const groups = {}
    for (const row of rows) (groups[row.group] ??= []).push({ level: row.level, label: row.label, detail: row.detail })
    process.stdout.write(`${JSON.stringify({
      at: new Date().toISOString(),
      profile,
      groups,
      verdict: { fail: fails.length, warn: warns.length, pass: rows.filter(r => r.level === 'PASS').length },
    }, null, 2)}\n`)
    return fails.length === 0 ? 0 : 1
  }

  say('gemini-prompt-patcher — diagnose')
  say(`  profile : ${profile}`)
  say('')
  let group = ''
  for (const row of rows) {
    if (row.group !== group) {
      group = row.group
      say(`[${group}]`)
    }
    say(`  ${row.level.padEnd(4)}  ${row.label.padEnd(30)} ${row.detail}`)
  }
  say('')
  if (fails.length === 0) {
    say(`[OK]   ${rows.filter(r => r.level === 'PASS').length} pass · ${warns.length} warn · 0 fail`)
  } else {
    say(`[FAIL] ${fails.length} fail · ${warns.length} warn`)
    for (const row of fails) say(`       · ${row.label} — ${row.detail}`)
  }
  return fails.length === 0 ? 0 : 1
}

/** True when this module is the process entry point. */
function invokedDirectly() {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return resolve(entry).toLowerCase() === resolve(fileURLToPath(import.meta.url)).toLowerCase()
  } catch {
    return false
  }
}

if (invokedDirectly()) {
  const args = parseArgs(process.argv.slice(2))
  process.exitCode = runDiagnose({
    profile: typeof args.profile === 'string' ? args.profile : undefined,
    json: args.json === true,
  })
}
