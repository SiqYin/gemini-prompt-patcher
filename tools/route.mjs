#!/usr/bin/env node
/**
 * Route overrides for the live bank.
 *
 *   node tools/route.mjs --show
 *   node tools/route.mjs --tag content_policy --route none
 *   node tools/route.mjs --tag content_policy --route session
 *   node tools/route.mjs --policy host
 *   node tools/route.mjs --policy upstream
 *   node tools/route.mjs --reset
 *
 * The bank format already understands `#@route <tag> = <session|turn|rule|gate|none>`
 * as an ordinary comment, so moving a block between channels needs no code
 * change — but hand-editing a 30 KB file to shave one channel is a poor way to
 * spend a quota. This tool owns one marked directive block at the top of the
 * bank, leaves every block untouched, and prints the resulting per-channel byte
 * counts.
 *
 * Typical use: a plan with a tight per-minute token budget. Moving
 * `content_policy` to `none` removes ~23 KB from the SessionStart payload, and
 * moving it back is one command.
 *
 * @module tools/route
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseBank } from '../lib/bank.mjs'
import { stateHome, readText } from '../lib/lib.mjs'
import { ROUTES, resolveConfig, routeOf } from '../index.js'
import { parseArgs, say } from './cli-lib.mjs'

/** Managed directive block markers. */
export const BLOCK_BEGIN = '# >>> gemini-prompt-patcher route overrides >>>'
export const BLOCK_END = '# <<< gemini-prompt-patcher route overrides <<<'

/** Routes a directive may name. */
export const VALID_ROUTES = ['session', 'turn', 'rule', 'gate', 'none']

/**
 * Directives currently owned by this tool.
 * @param {string} text - bank file.
 * @returns {Map<string, string>}
 */
export function readOverrides(text) {
  const overrides = new Map()
  const start = text.indexOf(BLOCK_BEGIN)
  const end = text.indexOf(BLOCK_END)
  if (start < 0 || end <= start) return overrides
  for (const line of text.slice(start, end).split('\n')) {
    const match = /^#\s*@route\s+(\S+)\s*=\s*(\S+)\s*$/.exec(line.trim())
    if (match !== null) overrides.set(match[1], match[2])
  }
  return overrides
}

/**
 * Rewrite the managed block so it carries `overrides`. An empty map removes the
 * block entirely, returning the file to its shipped state.
 * @param {string} text - bank file.
 * @param {Map<string, string>} overrides - tag → route.
 * @returns {string} new file content.
 */
export function writeOverrides(text, overrides) {
  const block = overrides.size === 0
    ? ''
    : [BLOCK_BEGIN, ...[...overrides.entries()].map(([tag, route]) => `#@route ${tag} = ${route}`), BLOCK_END, ''].join('\n')
  const start = text.indexOf(BLOCK_BEGIN)
  const end = text.indexOf(BLOCK_END)
  if (start >= 0 && end > start) {
    const before = text.slice(0, start).replace(/\n+$/, '\n')
    const after = text.slice(end + BLOCK_END.length).replace(/^\n+/, '')
    return block === '' ? `${before}${after}` : `${before}\n${block}${after}`
  }
  if (block === '') return text
  return `${text}${text.endsWith('\n') ? '\n' : '\n\n'}${block}`
}

/**
 * Per-channel byte totals for a bank text.
 * @param {string} text - bank file.
 * @returns {{rows: Array<{tag: string, route: string, defaultRoute: string, bytes: number, overridden: boolean}>,
 *            totals: Record<string, number>, tags: number}}
 */
export function channelBytes(text) {
  const parsed = parseBank(text, { brand: resolveConfig({}).brand })
  const overrides = readOverrides(text)
  const totals = { session: 0, turn: 0, rule: 0, gate: 0, none: 0 }
  const rows = parsed.order.map(tag => {
    const route = routeOf(tag, parsed)
    const bytes = Buffer.byteLength(parsed.blocks.get(tag) ?? '', 'utf8')
    totals[route] = (totals[route] ?? 0) + bytes
    return { tag, route, defaultRoute: ROUTES[tag] ?? 'session', bytes, overridden: overrides.has(tag) }
  })
  return { rows, totals, tags: parsed.order.length }
}

/** CLI entry point. */
export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const file = typeof args.bank === 'string' ? args.bank : join(stateHome(), 'custom_input.txt')
  const text = readText(file)
  if (text === '') {
    say(`[fail] no bank at ${file} — run install first`)
    process.exitCode = 1
    return 1
  }

  const wantsShow = args.show === true
    || (typeof args.tag !== 'string' && args.reset !== true && typeof args.policy !== 'string')

  if (wantsShow) {
    const { rows, totals, tags } = channelBytes(text)
    say(`bank : ${file}`)
    say(`tags : ${tags}`)
    say('')
    say(`${'TAG'.padEnd(28)} ${'ROUTE'.padEnd(10)} ${'DEFAULT'.padEnd(8)} ${'BYTES'.padStart(6)}`)
    for (const row of rows) {
      say(`${row.tag.padEnd(28)} ${row.route.padEnd(10)} ${row.defaultRoute.padEnd(8)} `
        + `${String(row.bytes).padStart(6)}${row.overridden ? '  (override)' : ''}`)
    }
    say('')
    say(`session ${totals.session} B · turn ${totals.turn} B · rule ${totals.rule} B · gate ${totals.gate} B · none ${totals.none} B`)
    process.exitCode = 0
    return 0
  }

  if (args.reset === true) {
    writeFileSync(file, writeOverrides(text, new Map()), 'utf8')
    say(`cleared route overrides in ${file}`)
  } else if (typeof args.policy === 'string') {
    // One command for the one decision that matters: which <content_policy>
    // ships. Both texts live in the bank, so switching is a route flip and the
    // other one stays one flag away.
    const which = args.policy.toLowerCase()
    if (which !== 'upstream' && which !== 'host') {
      say('[fail] --policy must be `upstream` (v4.2 core) or `host` (Antigravity-compatible)')
      process.exitCode = 1
      return 1
    }
    const order = parseBank(text, { brand: resolveConfig({}).brand }).order
    for (const tag of ['content_policy', 'content_policy_host']) {
      if (order.includes(tag) === false) {
        say(`[fail] <${tag}> is not in the bank — the pair must both be present to switch`)
        process.exitCode = 1
        return 1
      }
    }
    const overrides = readOverrides(text)
    overrides.set('content_policy', which === 'upstream' ? 'session' : 'none')
    overrides.set('content_policy_host', which === 'host' ? 'session' : 'none')
    writeFileSync(file, writeOverrides(text, overrides), 'utf8')
    say(`content policy → ${which === 'upstream' ? '<content_policy> (upstream v4.2 proximal policy kernel)' : '<content_policy_host> (Antigravity-compatible fallback)'}`)
  } else {
    const tag = String(args.tag)
    const route = String(args.route ?? '')
    if (VALID_ROUTES.includes(route) === false) {
      say(`[fail] --route must be one of: ${VALID_ROUTES.join(', ')}`)
      process.exitCode = 1
      return 1
    }
    if (parseBank(text, { brand: resolveConfig({}).brand }).order.includes(tag) === false) {
      say(`[fail] <${tag}> is not in the bank — run --show to list tags`)
      process.exitCode = 1
      return 1
    }
    const overrides = readOverrides(text)
    overrides.set(tag, route)
    writeFileSync(file, writeOverrides(text, overrides), 'utf8')
    say(`<${tag}> → ${route}`)
  }

  const { totals } = channelBytes(readFileSync(file, 'utf8'))
  say(`session ${totals.session} B · turn ${totals.turn} B · rule ${totals.rule} B · gate ${totals.gate} B · none ${totals.none} B`)
  say('the next hook event re-reads the bank by mtime — no restart needed')
  process.exitCode = 0
  return 0
}

const invoked = process.argv[1]?.replace(/\\/g, '/').toLowerCase().endsWith('/tools/route.mjs')
if (invoked) main()
