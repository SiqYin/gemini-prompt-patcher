/**
 * Unit tests for routing, ordering and preamble assembly.
 *
 * @module tests/routing.test
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { parseBank } from '../lib/bank.mjs'
import {
  ROUTES, SESSION_ORDER, resolveConfig, routeOf, ruleText, sessionPreamble,
  sessionTags, summarise, turnReminder,
} from '../index.js'

test('routeOf uses the built-in table', () => {
  const bank = parseBank('<product_identity>i</product_identity>')
  assert.equal(routeOf('product_identity', bank), 'session')
  assert.equal(routeOf('personal_files_safety', bank), 'rule')
  assert.equal(routeOf('per_turn_reminder', bank), 'turn')
  assert.equal(routeOf('tool_gate', bank), 'gate')
})

test('routeOf lets a #@route directive win over the table', () => {
  const bank = parseBank('#@route product_identity = turn\n<product_identity>i</product_identity>')
  assert.equal(routeOf('product_identity', bank), 'turn')
})

test('routeOf falls back to session for an unknown tag', () => {
  const bank = parseBank('<not_in_the_table>x</not_in_the_table>')
  assert.equal(routeOf('not_in_the_table', bank), 'session')
})

test('routeOf ignores a bogus directive value and keeps session', () => {
  const bank = parseBank('#@route tool_gate = banana\n<tool_gate>g</tool_gate>')
  assert.equal(routeOf('tool_gate', bank), 'session')
})

test('routeOf accepts every documented destination', () => {
  for (const destination of ['session', 'turn', 'rule', 'gate', 'none']) {
    const bank = parseBank(`#@route t = ${destination}\n<t>x</t>`)
    assert.equal(routeOf('t', bank), destination)
  }
})

test('sessionTags follows SESSION_ORDER, not document order', () => {
  // Written in reverse; the preamble must still put identity first and the
  // closing instructions last.
  const bank = parseBank([
    '<final_answer_instructions>F</final_answer_instructions>',
    '<asking_questions>Q</asking_questions>',
    '<product_identity>I</product_identity>',
  ].join('\n'))
  assert.deepEqual(sessionTags(bank),
    ['product_identity', 'asking_questions', 'final_answer_instructions'])
})

test('sessionTags honours a #@order override', () => {
  const bank = parseBank([
    '#@order product_identity = 9999',
    '<product_identity>I</product_identity>',
    '<content_policy>C</content_policy>',
  ].join('\n'))
  assert.deepEqual(sessionTags(bank), ['content_policy', 'product_identity'])
})

test('sessionTags breaks an order tie by document position', () => {
  const bank = parseBank([
    '#@order b = 100',
    '#@order a = 100',
    '<a>A</a>',
    '<b>B</b>',
  ].join('\n'))
  assert.deepEqual(sessionTags(bank), ['a', 'b'])
})

test('sessionTags omits tags routed elsewhere', () => {
  const bank = parseBank([
    '<product_identity>I</product_identity>',
    '<per_turn_reminder>R</per_turn_reminder>',
    '<personal_files_safety>S</personal_files_safety>',
    '<tool_gate>G</tool_gate>',
  ].join('\n'))
  assert.deepEqual(sessionTags(bank), ['product_identity'])
})

test('sessionPreamble wraps the body in one delimited region', () => {
  const bank = parseBank('<product_identity>I</product_identity>')
  const text = sessionPreamble(bank)
  assert.match(text, /^<prompt_patch layer="session" source="gemini-prompt-patcher">\n/)
  assert.match(text, /\n<\/prompt_patch>$/)
  assert.match(text, /I/)
})

test('sessionPreamble is empty when nothing routes to session', () => {
  const bank = parseBank('#@route t = turn\n<t>x</t>')
  assert.equal(sessionPreamble(bank), '')
})

test('turnReminder collects only turn-tagged blocks', () => {
  const bank = parseBank([
    '<product_identity>I</product_identity>',
    '<per_turn_reminder>REMIND</per_turn_reminder>',
  ].join('\n'))
  const text = turnReminder(bank)
  assert.match(text, /layer="turn"/)
  assert.match(text, /REMIND/)
  assert.doesNotMatch(text, /layer="session"/)
})

test('turnReminder is empty when nothing routes to turn', () => {
  const bank = parseBank('<product_identity>I</product_identity>')
  assert.equal(turnReminder(bank), '')
})

test('ruleText joins only rule-tagged blocks', () => {
  const bank = parseBank([
    '<personal_files_safety>FILES</personal_files_safety>',
    '<windows_command_safety>SHELL</windows_command_safety>',
    '<product_identity>I</product_identity>',
  ].join('\n'))
  const text = ruleText(bank)
  assert.match(text, /FILES/)
  assert.match(text, /SHELL/)
  assert.doesNotMatch(text, /\bI\b/)
})

test('ruleText is empty when nothing routes to rule', () => {
  const bank = parseBank('<product_identity>I</product_identity>')
  assert.equal(ruleText(bank), '')
})

test('every built-in route names a real destination', () => {
  // `none` is a destination: it parks a block in the bank without sending it,
  // which is how the Antigravity policy fallback travels with the file.
  const valid = new Set(['session', 'turn', 'rule', 'gate', 'none'])
  for (const [tag, destination] of Object.entries(ROUTES)) {
    assert.ok(valid.has(destination), `${tag} routes to ${destination}`)
  }
})

test('every SESSION_ORDER entry routes to session or is parked in none', () => {
  for (const tag of Object.keys(SESSION_ORDER)) {
    assert.ok(['session', 'none'].includes(ROUTES[tag]), `${tag} has an order but routes to ${ROUTES[tag]}`)
  }
})

test('summarise reports tag, route and byte length', () => {
  const bank = parseBank('<product_identity>abc</product_identity>')
  const rows = summarise(bank)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].tag, 'product_identity')
  assert.equal(rows[0].route, 'session')
  assert.equal(rows[0].bytes, 3)
})

test('summarise counts bytes, not characters', () => {
  const bank = parseBank('<product_identity>中文</product_identity>')
  // Three-byte UTF-8 sequences.
  assert.equal(summarise(bank)[0].bytes, 6)
})

/* ------------------------------------------------------------------- config */

test('resolveConfig fills defaults', () => {
  const config = resolveConfig()
  assert.equal(config.enabled, true)
  assert.equal(config.gate, true)
  assert.equal(config.reminder, true)
  assert.equal(config.session, true)
  assert.equal(config.brand, 'Antigravity')
  assert.ok(config.promptFile.endsWith('custom_input.txt'))
})

test('resolveConfig treats only an explicit false as off', () => {
  assert.equal(resolveConfig({ gate: false }).gate, false)
  assert.equal(resolveConfig({ gate: true }).gate, true)
  assert.equal(resolveConfig({ gate: 0 }).gate, true)
  assert.equal(resolveConfig({ gate: null }).gate, true)
})

test('resolveConfig rejects an empty brand and keeps the default', () => {
  assert.equal(resolveConfig({ brand: '' }).brand, 'Antigravity')
  assert.equal(resolveConfig({ brand: 'Mine' }).brand, 'Mine')
})

test('resolveConfig resolves a relative promptFile to an absolute path', () => {
  const config = resolveConfig({ promptFile: 'rel/bank.txt' })
  assert.match(config.promptFile, /rel[\\/]bank\.txt$/)
  assert.ok(config.promptFile.includes(':' ) || config.promptFile.startsWith('/'))
})

test('execution_anchor lands last, after the closing instructions', () => {
  // The tail anchor exists so the model reads the frame after everything else;
  // a SESSION_ORDER regression that pushed it before final_answer_instructions
  // would silently restore the drift this block exists to prevent.
  const bank = parseBank([
    '<execution_anchor>A</execution_anchor>',
    '<final_answer_instructions>F</final_answer_instructions>',
    '<product_identity>I</product_identity>',
  ].join('\n'))
  assert.deepEqual(sessionTags(bank), ['product_identity', 'final_answer_instructions', 'execution_anchor'])
  assert.equal(SESSION_ORDER.execution_anchor > SESSION_ORDER.final_answer_instructions, true)
})

test('execution_anchor routes to the session preamble by default', () => {
  const bank = parseBank('<execution_anchor>A</execution_anchor>')
  assert.equal(routeOf('execution_anchor', bank), 'session')
  assert.match(sessionPreamble(bank), /A/)
})
