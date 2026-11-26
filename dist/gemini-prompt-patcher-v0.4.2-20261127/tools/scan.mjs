#!/usr/bin/env node
/**
 * gemini-prompt-patcher tag scan.
 *
 *   node tools/scan.mjs [--bank <file>] [--json] [--json-report [PATH]]
 *
 * Answers "which block reaches the model, through which channel, and at what
 * cost" for every tag in the bank. The four channels here are genuinely
 * different carriers, so a tag that routes nowhere is invisible in a way a
 * file-level check cannot see:
 *
 *   session — one SessionStart injection per conversation
 *   turn    — one PreInvocation injection per model call
 *   rule    — rules/AGENTS.md + the global AGENTS.md channel
 *   gate    — PreToolUse decision policy (text is advisory, guards are code)
 *
 * Read-only.
 *
 * @module tools/scan
 */

import { join } from 'node:path'
import { readBank } from '../lib/bank.mjs'
import { checkBudget } from '../lib/globalrules.mjs'
import { stateHome, readText } from '../lib/lib.mjs'
import { ROUTES, SESSION_ORDER, VERSION, resolveConfig, routeOf } from '../index.js'
import { parseArgs, say } from './cli-lib.mjs'
import { writeReport } from './report.mjs'

/** Order used for a session tag the table does not know. */
const FALLBACK_ORDER = 500

/**
 * Build the scan rows.
 * @param {{bankFile?: string}} [options] - override the bank.
 * @returns {{rows: any[], summary: Record<string, any>, bankFile: string}}
 */
export function scan(options = {}) {
  const config = resolveConfig({ promptFile: options.bankFile ?? join(stateHome(), 'custom_input.txt') })
  const bank = readBank(config)
  // parseBank dedupes but records the collision, which is the only signal that
  // matters here: a second block with the same tag is silently ignored.
  const duplicates = new Set(bank.warnings
    .filter(warning => /appears more than once/.test(warning))
    .map(warning => /<([^>]+)>/.exec(warning)?.[1] ?? '')
    .filter(Boolean))
  const fingerprint = (() => {
    try {
      return JSON.parse(readText(join(stateHome(), 'state.json')))
    } catch {
      return null
    }
  })()
  const lastTags = new Set(fingerprint?.tags ?? [])
  const lastRoutes = fingerprint?.routes ?? {}

  const rows = bank.order.map(tag => {
    const text = bank.blocks.get(tag) ?? ''
    const route = routeOf(tag, bank)
    const order = route === 'session'
      ? (bank.orders.get(tag) ?? SESSION_ORDER[tag] ?? FALLBACK_ORDER)
      : null
    return {
      tag,
      route,
      order,
      bytes: Buffer.byteLength(text, 'utf8'),
      chars: text.length,
      duplicate: duplicates.has(tag),
      declared: bank.routes.has(tag),
      inFingerprint: fingerprint === null ? null : lastTags.has(tag),
      fingerprintRoute: lastRoutes[tag] ?? null,
      overridden: ROUTES[tag] !== undefined && ROUTES[tag] !== route,
    }
  })

  const sessionBytes = rows.filter(row => row.route === 'session').reduce((sum, row) => sum + row.bytes, 0)
  const turnBytes = rows.filter(row => row.route === 'turn').reduce((sum, row) => sum + row.bytes, 0)
  const ruleBytes = rows.filter(row => row.route === 'rule').reduce((sum, row) => sum + row.bytes, 0)
  const ruleBudget = checkBudget('x'.repeat(ruleBytes))

  const summary = {
    tags: bank.order.length,
    bytes: bank.bytes,
    routes: {
      session: rows.filter(row => row.route === 'session').length,
      turn: rows.filter(row => row.route === 'turn').length,
      rule: rows.filter(row => row.route === 'rule').length,
      gate: rows.filter(row => row.route === 'gate').length,
      none: rows.filter(row => row.route === 'none').length,
    },
    channelBytes: { session: sessionBytes, turn: turnBytes, rule: ruleBytes },
    ruleBudget,
    duplicates: rows.filter(row => row.duplicate).map(row => row.tag),
    declared: rows.filter(row => row.declared).map(row => row.tag),
    overridden: rows.filter(row => row.overridden).map(row => row.tag),
    unknownRoute: [...bank.routes.entries()].filter(([, route]) => ['session', 'turn', 'rule', 'gate', 'none'].includes(String(route).toLowerCase()) === false).map(([tag]) => tag),
    missingFromFingerprint: fingerprint === null ? null : rows.filter(row => row.inFingerprint === false).map(row => row.tag),
    fingerprintAt: fingerprint?.at ?? null,
    pluginVersion: VERSION,
  }
  return { rows, summary, bankFile: config.promptFile }
}

/** CLI entry point. */
export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const asJson = args.json === true
  const result = scan({ bankFile: typeof args.bank === 'string' ? args.bank : undefined })

  if (asJson) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  } else {
    say(`gemini-prompt-patcher scan  (version ${result.summary.pluginVersion})`)
    say(`  bank : ${result.bankFile}`)
    say('')
    say(`${'TAG'.padEnd(28)} ${'ROUTE'.padEnd(8)} ${'ORDER'.padStart(5)} ${'BYTES'.padStart(6)}  FLAGS`)
    for (const row of result.rows) {
      const flags = [
        row.duplicate ? 'duplicate' : '',
        row.declared ? 'declared' : '',
        row.overridden ? 'override' : '',
        result.summary.missingFromFingerprint === null ? 'no-fingerprint' : (row.inFingerprint ? '' : 'not-in-fingerprint'),
      ].filter(Boolean).join(' ')
      say(`${row.tag.padEnd(28)} ${row.route.padEnd(8)} ${row.order === null ? '-' : String(row.order).padStart(5)} `
        + `${String(row.bytes).padStart(6)}  ${flags}`)
    }
    say('')
    const s = result.summary
    say(`${s.tags} tags · ${(s.bytes / 1024).toFixed(1)} KB · session ${s.routes.session} · turn ${s.routes.turn} · `
      + `rule ${s.routes.rule} · gate ${s.routes.gate} · none ${s.routes.none}`)
    say(`channel bytes: session ${s.channelBytes.session} · turn ${s.channelBytes.turn} · rule ${s.channelBytes.rule} `
      + `(rule budget ${s.ruleBudget.ok ? 'ok' : 'OVER'}, ~${s.ruleBudget.tokens} tokens)`)
    if (s.declared.length > 0) say(`  #@route overrides : ${s.declared.join(', ')}`)
    if (s.duplicates.length > 0) say(`  duplicate tags    : ${s.duplicates.join(', ')}`)
    if (s.unknownRoute.length > 0) say(`  unknown route     : ${s.unknownRoute.join(', ')} → treated as session`)
    if (s.fingerprintAt === null) say('  runtime evidence  : none yet (run one conversation after restarting Antigravity)')
  }

  const reportTarget = args['json-report'] === true ? '' : (typeof args['json-report'] === 'string' ? args['json-report'] : undefined)
  if (args['json-report'] !== undefined) {
    const file = writeReport({ tool: 'scan', ...result }, reportTarget)
    if (asJson === false) say(`       JSON report: ${file}`)
  }

  const code = result.summary.tags === 0 ? 1 : 0
  process.exitCode = code
  return code
}

const invoked = process.argv[1]?.replace(/\\/g, '/').toLowerCase().endsWith('/tools/scan.mjs')
if (invoked) main()
