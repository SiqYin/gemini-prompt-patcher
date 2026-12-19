#!/usr/bin/env node
/**
 * gemini-prompt-patcher coverage matrix.
 *
 *   node tools/matrix.mjs [--json] [--json-report [PATH]]
 *
 * Upstream's six-track matrix, re-expressed for Antigravity's loading points.
 * Each one can silently fail on its own, which is why they are counted
 * separately instead of being folded into one "installed" boolean:
 *
 *   C1  plugin bundle        plugins/gemini-prompt-patcher/{plugin.json,index.js,hook/dispatch.cjs}
 *   C2  hooks binding        hooks.json parses and every command resolves from the plugin dir
 *   C3  plugin rules         rules/AGENTS.md exists and matches the bank's `rule` blocks
 *   C4  global channel       ~/.gemini/config/AGENTS.md carries the managed block, within budget
 *   C5  prompt bank          the editable bank parses and has blocks
 *   C6  runtime fingerprint  state.json written by a real hook (pending until the first run)
 *
 * `C6` is `--` (pending) rather than a failure when the client has not run since
 * the install; only a fingerprint that exists and disagrees is red.
 *
 * Exit codes: 0 covered · 1 a loading point is missing · 3 nothing installed.
 *
 * @module tools/matrix
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { readBank } from '../lib/bank.mjs'
import { inspectChannel } from '../lib/globalrules.mjs'
import {
  configHome, pluginRoot, readJson, readText, stateHome,
} from '../lib/lib.mjs'
import { POLICY_KERNEL_MARKERS, POLICY_MARKERS, resolveConfig, routeOf, ruleText } from '../index.js'
import { parseArgs, say } from './cli-lib.mjs'
import { writeReport } from './report.mjs'

/**
 * One row of the matrix.
 * @returns {{rows: any[], installed: number, complete: boolean, pending: string[], failures: string[]}}
 */
export function matrix() {
  const plugin = pluginRoot()
  const hooked = ['plugin.json', 'index.js', join('hook', 'dispatch.cjs'), 'hooks.json']
    .every(relative => existsSync(join(plugin, relative)))
  const patched = existsSync(join(plugin, 'plugin.json'))

  const config = resolveConfig({})
  const bank = readBank(config)
  const rulesText = ruleText(bank)
  const rulesFile = join(plugin, 'rules', 'AGENTS.md')
  const rulesOnDisk = readText(rulesFile)
  const hooks = readJson(join(plugin, 'hooks.json'), null)
  const hooksOk = hooks !== null
    && typeof hooks === 'object'
    && Object.keys(hooks).length > 0
    && commandPathsResolve(hooks, plugin)
  const channel = inspectChannel()
  const fingerprint = readJson(join(stateHome(), 'state.json'), null)
  const enabled = readJson(join(configHome(), 'config.json'), {})?.plugins?.['gemini-prompt-patcher']?.enabled === true
  const policyBlock = bank.blocks.get('content_policy') ?? ''
  const bankOk = bank.order.length > 0
    && POLICY_MARKERS.every(marker => policyBlock.includes(marker))
    && POLICY_KERNEL_MARKERS.every(marker => bank.composed.includes(marker))
    && bank.order.includes('task_routing')

  const cells = patched
    ? {
      C1: hooked,
      C2: hooksOk,
      C3: rulesOnDisk !== '' && (rulesText === '' || rulesOnDisk.includes(rulesText.trim().slice(0, 64))),
      C4: channel.injected === true && channel.budget !== null && channel.budget.ok === true,
      C5: bankOk,
      C6: fingerprint === null ? null : (fingerprint.tags?.length ?? 0) > 0,
    }
    : { C1: null, C2: null, C3: null, C4: null, C5: null, C6: null }

  const row = {
    host: 'antigravity',
    config: configHome(),
    patched,
    enabled,
    cells,
    passed: Object.values(cells).filter(value => value === true).length,
    total: Object.keys(cells).length,
    tags: bank.order.length,
    sessionBytes: bank.order
      .filter(tag => routeOf(tag, bank) === 'session')
      .reduce((sum, tag) => sum + Buffer.byteLength(bank.blocks.get(tag) ?? '', 'utf8'), 0),
    rulesBytes: Buffer.byteLength(rulesText, 'utf8'),
    channel: { path: channel.path, bytes: channel.bytes, tokens: channel.budget?.tokens ?? null },
    fingerprintAt: fingerprint?.at ?? null,
  }

  const hardCells = patched ? ['C1', 'C2', 'C3', 'C4', 'C5'] : []
  const failures = hardCells.filter(cell => cells[cell] !== true)
  const pending = cells.C6 === null ? ['C6'] : []
  return {
    rows: [row],
    installed: patched ? 1 : 0,
    complete: patched && failures.length === 0,
    pending: patched ? pending : [],
    failures,
    hooksOk,
    enabled,
  }
}

/**
 * Whether every hook command's script path resolves from the plugin directory,
 * which is the working directory Antigravity runs hooks in.
 * @param {Record<string, any>} hooks - parsed hooks.json.
 * @param {string} plugin - plugin directory.
 * @returns {boolean}
 */
function commandPathsResolve(hooks, plugin) {
  for (const group of Object.values(hooks)) {
    if (group === null || typeof group !== 'object') continue
    for (const list of Object.values(group)) {
      if (Array.isArray(list) === false) continue
      for (const hook of list) {
        const command = String(hook?.command ?? '')
        const script = /(?:^|\s)([\w./-]+\.(?:cjs|mjs|js|sh|ps1|bat|cmd|py))\b/.exec(command)
        if (script === null) continue
        const relative = script[1]
        const absolute = relative.startsWith('/') || /^[A-Za-z]:/.test(relative)
        if (absolute ? existsSync(relative) : existsSync(join(plugin, relative))) continue
        return false
      }
    }
  }
  return true
}

/** CLI entry point. */
export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const result = matrix()
  const row = result.rows[0]

  if (args.json === true) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else {
    say('gemini-prompt-patcher — coverage matrix')
    say('')
    say('POINT                          STATE   DETAIL')
    const labels = {
      C1: 'plugin bundle',
      C2: 'hooks binding',
      C3: 'plugin rules',
      C4: 'global channel',
      C5: 'prompt bank',
      C6: 'runtime fingerprint',
    }
    const details = {
      C1: row.patched ? pluginRoot() : 'not installed',
      C2: result.hooksOk ? 'every command resolves' : 'hooks.json missing or a command does not resolve',
      C3: `${row.rulesBytes} B from bank`,
      C4: `${row.channel.bytes} B · ~${row.channel.tokens ?? '?'} tokens`,
      C5: `${row.tags} tags · session ${row.sessionBytes} B`,
      C6: row.fingerprintAt === null ? 'pending first run' : row.fingerprintAt,
    }
    for (const key of Object.keys(labels)) {
      const value = row.cells[key]
      const mark = value === true ? 'ok' : value === null ? '--' : 'XX'
      say(`${`${key} ${labels[key]}`.padEnd(30)} ${mark.padEnd(6)}  ${details[key]}`)
    }
    say('')
    say(`score ${row.passed}/${row.total} · plugin enabled: ${row.enabled ? 'yes' : 'NO'} · config ${row.config}`)
    say('C6 "--" means no hook has run since the install — pending, not a gap.')
  }

  const code = result.installed === 0 ? 3 : (result.complete ? 0 : 1)
  if (args.json !== true) {
    say('')
    if (code === 3) say('[WARN] nothing installed yet — run install first')
    else if (code === 1) say(`[FAIL] missing loading point(s): ${result.failures.join(', ')}`)
    else say('[OK]   every loading point covered')
    if (result.pending.length > 0) {
      say('[WARN] runtime fingerprint pending — start Antigravity and open one conversation, or ignore until you do')
    }
    if (code !== 3 && row.enabled === false) {
      say('[WARN] the plugin is disabled in config.json — install re-enables it')
    }
  }

  const target = args['json-report'] === true ? '' : (typeof args['json-report'] === 'string' ? args['json-report'] : undefined)
  if (args['json-report'] !== undefined) {
    const file = writeReport({ tool: 'matrix', exitCode: code, ...result }, target)
    if (args.json !== true) say(`       JSON report: ${file}`)
  }

  process.exitCode = code
  return code
}

const invoked = process.argv[1]?.replace(/\\/g, '/').toLowerCase().endsWith('/tools/matrix.mjs')
if (invoked) main()
