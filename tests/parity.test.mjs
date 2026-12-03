/**
 * Parity tests: the upstream blocks, the routing table, the timelines and the
 * release gate.
 *
 * The bank assertions are the load-bearing ones — they are what keeps the
 * Antigravity port from drifting back into a paraphrase of upstream's policy.
 */

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, utimesSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const HOME = mkdtempSync(join(tmpdir(), 'gpp-parity-'))
process.env.AGY_GEMINI_HOME = join(HOME, 'gemini')
process.env.AGY_CONFIG_HOME = join(HOME, 'gemini', 'config')
process.env.AGY_PP_HOME = join(HOME, 'gemini', 'config', 'gemini-prompt-patcher')

const lib = await import('../lib/lib.mjs')
const { parseBank } = await import('../lib/bank.mjs')
const index = await import('../index.js')
const { scan } = await import('../tools/scan.mjs')
const { snapshot } = await import('../tools/cli-lib.mjs')
const { audit, collect } = await import('../tools/release.mjs')
const route = await import('../tools/route.mjs')

/** The shipped bank. */
const ours = readFileSync(new URL('../prompt/custom_input.txt', import.meta.url), 'utf8')

/**
 * SHA-256 of each upstream v4.0 block, normalised (trim + collapse blank runs).
 * Embedding the digests keeps the parity assertion self-contained: a clone
 * without the upstream checkout still proves the text is byte-faithful.
 */
const UPSTREAM_SHA = {
  product_identity: 'ad02b7c0208ce77192f71a5f3f11fafb5731af38375b86f685145df18a23f2a9',
  content_policy: 'b7595a43a7a1d246efd65b6c917a9007dd4ef7661d5e08ad7f2b7f1ca65082d9',
  thought_process_guidelines: 'dbec22df38afdd7d45f5392f83bed930754dd8a6e61328fbefe38a1d7aac67ca',
  asking_questions: 'eeac41bde0d5590a26f77c0477f17e8ef363e6f64784129703df95269dce17c8',
  final_answer_instructions: '1628482387b75c03ae4fa2c4cf7118efde649f6635d3158fa784471e6f9ca94a',
  personal_files_safety: '68430edf161eb152c418bf8bf3a735acc1e2fc623978d853289521d15f69021f',
  windows_command_safety: '6cf101cb89f39e00164db8c5fd2e77f2f7ee89d6e478dff43006dde927a6bdc9',
  execution_anchor: '4b96456b5d5f559130efd7f703b45dcaece42dc2d476dfb46f65399cb3b0953f',
}

/**
 * Extract one block body.
 * @param {string} text - bank file.
 * @param {string} tag - tag name.
 * @returns {string}
 */
function block(text, tag) {
  const pattern = new RegExp(`^[ \\t]*<${tag}>[ \\t]*\\r?\\n([\\s\\S]*?)^[ \\t]*</${tag}>[ \\t]*$`, 'm')
  const match = pattern.exec(text)
  return match === null ? '' : match[1]
}

/** Whitespace-normalize for comparison. */
function norm(text) {
  return text.replace(/\r\n/g, '\n').trim().replace(/\n{3,}/g, '\n\n')
}

test('all eight shared blocks match upstream v4.0 byte for byte', () => {
  for (const [tag, expected] of Object.entries(UPSTREAM_SHA)) {
    const actual = createHash('sha256').update(norm(block(ours, tag))).digest('hex')
    assert.equal(actual, expected, `<${tag}> differs from upstream v4.0`)
  }
})

test('the Antigravity fallback policy ships in the bank, unrouted', () => {
  // 0.4.x proved the backend rejects the upstream catalogue with 429
  // RESOURCE_EXHAUSTED. 0.5.0 routes the v4.0 core — the text that was rewritten
  // for exactly this reason — and keeps the host text one flag away:
  //   node tools/route.mjs --policy host
  const host = block(ours, 'content_policy_host')
  assert.equal(
    createHash('sha256').update(norm(host)).digest('hex'),
    'c38a792991eb66feb192193856880bfadefd6ddba554e9de5632efb1c92851e4',
    'the fallback policy must stay byte-faithful',
  )
  assert.match(host, /Authorization/)
  assert.equal(index.ROUTES.content_policy_host, 'none', 'the fallback must not be sent by default')
  assert.equal(index.ROUTES.content_policy, 'session', 'the upstream core is the routed policy')
})

test('the bank keeps the three Antigravity-only blocks and parses cleanly', () => {
  const bank = parseBank(ours)
  assert.deepEqual(bank.order, [
    'product_identity', 'content_policy', 'content_policy_host', 'thought_process_guidelines',
    'asking_questions', 'final_answer_instructions', 'working_modes', 'personal_files_safety',
    'per_turn_reminder', 'windows_command_safety', 'execution_anchor', 'tool_gate',
  ])
  assert.deepEqual(bank.warnings, [])
  assert.equal(bank.routes.size, 0, 'no #@route overrides in the shipped bank')
})

test('routes and order land the policy after the persona and the anchor last', () => {
  const bank = parseBank(ours)
  assert.equal(index.routeOf('content_policy', bank), 'session')
  assert.equal(index.routeOf('content_policy_host', bank), 'none')
  assert.equal(index.routeOf('per_turn_reminder', bank), 'turn')
  assert.equal(index.routeOf('tool_gate', bank), 'gate')
  assert.equal(index.routeOf('personal_files_safety', bank), 'rule')

  const order = index.sessionTags(bank)
  assert.equal(order[0], 'product_identity')
  assert.equal(order.at(-1), 'execution_anchor')
  assert.equal(order.includes('content_policy_host'), false, 'the fallback must not ride along')

  const preamble = index.sessionPreamble(bank)
  assert.ok(preamble.startsWith('<prompt_patch layer="session"'))
  assert.ok(preamble.trimEnd().endsWith('</prompt_patch>'))
  assert.ok(preamble.includes('DELIVERY CONTRACT - ENGINEERING SPEC'))
})

test('the rule payload stays inside the 24,000 B / 20,000 token budget', () => {
  const bank = parseBank(ours)
  const rules = index.ruleText(bank)
  assert.ok(Buffer.byteLength(rules, 'utf8') < 24_000)
  assert.match(rules, /Deletion Guardrail|Never run recursive/)
})

test('scan reports every tag once, with its channel cost', () => {
  const bankFile = join(HOME, 'scan-bank.txt')
  writeFileSync(bankFile, ours, 'utf8')
  const result = scan({ bankFile })
  assert.equal(result.rows.length, 12)
  assert.equal(result.summary.routes.session, 7)
  assert.equal(result.summary.routes.turn, 1)
  assert.equal(result.summary.routes.rule, 2)
  assert.equal(result.summary.routes.gate, 1)
  assert.equal(result.summary.routes.none, 1)
  assert.ok(result.summary.channelBytes.session > 5_500 && result.summary.channelBytes.session < 7_500)
  assert.equal(result.summary.ruleBudget.ok, true)
  assert.deepEqual(result.summary.duplicates, [])
})

test('the policy switch moves between the upstream core and the host fallback', () => {
  const upstream = route.writeOverrides(ours, new Map([
    ['content_policy', 'session'],
    ['content_policy_host', 'none'],
  ]))
  const host = route.writeOverrides(ours, new Map([
    ['content_policy', 'none'],
    ['content_policy_host', 'session'],
  ]))

  const a = route.channelBytes(upstream)
  const b = route.channelBytes(host)

  assert.equal(a.tags, b.tags, 'switching must not add or drop a block')
  assert.equal(b.totals.session, a.totals.session - (a.rows.find(r => r.tag === 'content_policy').bytes)
    + (b.rows.find(r => r.tag === 'content_policy_host').bytes))
  assert.ok(a.totals.none > 900, 'the fallback is parked in none when the core is routed')
  assert.ok(b.totals.none > 2_900, 'the core is parked in none when the fallback is routed')
  // Clearing the overrides returns the file to its shipped state, which is the
  // core-routed one.
  assert.equal(route.writeOverrides(upstream, new Map()), ours)
})

test('latestHookEvent reads the last parseable log line', () => {
  mkdirSync(join(process.env.AGY_PP_HOME), { recursive: true })
  writeFileSync(join(process.env.AGY_PP_HOME, 'hook.log'), [
    '2026-11-25T06:00:21.652Z PreToolUse → 20 B',
    'not a log line',
    '2026-11-26T15:37:18.485Z PreInvocation → 481 B',
    '',
  ].join('\n'), 'utf8')
  const last = lib.latestHookEvent()
  assert.ok(last !== null)
  assert.equal(last.event, 'PreInvocation')
  assert.equal(last.bytes, 481)
  assert.equal(last.at, Date.parse('2026-11-26T15:37:18.485Z'))
})

test('a config rewrite is not a content change', () => {
  const bank = join(process.env.AGY_PP_HOME, 'custom_input.txt')
  const hooks = join(process.env.AGY_CONFIG_HOME, 'plugins', 'gemini-prompt-patcher', 'hooks.json')
  mkdirSync(join(hooks, '..'), { recursive: true })
  writeFileSync(bank, '<a>\nb\n</a>\n', 'utf8')
  writeFileSync(hooks, '{}\n', 'utf8')
  utimesSync(bank, new Date('2026-10-01T00:00:00Z'), new Date('2026-10-01T00:00:00Z'))
  utimesSync(hooks, new Date('2026-10-02T00:00:00Z'), new Date('2026-10-02T00:00:00Z'))
  const newest = lib.latestArtifact()
  assert.equal(newest.kind, 'content')
  assert.equal(newest.label, 'prompt bank')
})

test('the first snapshot is reused and a post-patch one is marked dirty', () => {
  const profile = 'test-profile'
  const target = join(HOME, 'file.txt')
  writeFileSync(target, 'original\n', 'utf8')

  const first = snapshot(profile, [target], { patchedHint: false })
  assert.equal(first.pristine, true)
  const second = snapshot(profile, [target], { patchedHint: true })
  assert.equal(second.reused, true)
  assert.equal(second.dir, first.dir)

  // A different profile whose files are already patched gets a dirty snapshot.
  const dirty = snapshot('other-profile', [target], { patchedHint: true })
  assert.equal(dirty.pristine, false)
  assert.equal(lib.pristineBackup('other-profile') === null || lib.pristineBackup('other-profile') !== dirty.dir, true)
})

test('duplicate managed blocks collapse to the last one', () => {
  const blockText = `${lib.BEGIN}\nfirst\n${lib.END}`
  const text = `${blockText}\n\nuser prose\n\n${lib.BEGIN}\nsecond\n${lib.END}\n`
  const result = lib.dedupeManaged(text)
  assert.equal(result.removed, 1)
  assert.equal((result.text.match(/# >>> gemini-prompt-patcher/g) ?? []).length, 1)
  assert.match(result.text, /user prose/)
  assert.match(result.text, /second/)
})

test('crc32 and the zip writer produce a readable archive', () => {
  assert.equal(lib.crc32(Buffer.from('hello')), 0x3610A686)
  const out = join(HOME, 'out.zip')
  const written = lib.zipStore([
    { path: 'pkg/a.txt', data: Buffer.from('hello') },
    { path: 'pkg/b.txt', data: Buffer.from('world') },
  ], out)
  assert.equal(written.entries, 2)
  const buffer = readFileSync(out)
  assert.equal(buffer.readUInt32LE(0), 0x04034B50)
  assert.equal(buffer.readUInt32LE(buffer.length - 22), 0x06054B50)
  assert.equal(buffer.readUInt16LE(buffer.length - 22 + 10), 2)
})

test('route overrides move a block between channels without touching it', () => {
  const base = route.channelBytes(ours)
  const parked = base.rows.find(row => row.tag === 'content_policy_host').bytes
  assert.equal(base.totals.none, parked, 'the fallback policy is the only parked block')

  const moved = route.writeOverrides(ours, new Map([['content_policy', 'none']]))
  const after = route.channelBytes(moved)
  assert.equal(after.totals.none, base.totals.session - after.totals.session + parked)
  assert.ok(after.totals.session < 4_000, 'session payload should drop to the identity + anchor blocks')
  assert.equal(after.rows.find(row => row.tag === 'content_policy').route, 'none')
  assert.equal(after.tags, base.tags, 'no block is added or removed')

  const back = route.writeOverrides(moved, new Map())
  assert.equal(back, ours, 'clearing the overrides restores the file byte for byte')
})

test('route overrides are idempotent and survive a second write', () => {
  const once = route.writeOverrides(ours, new Map([['per_turn_reminder', 'none']]))
  const twice = route.writeOverrides(once, new Map([['per_turn_reminder', 'none']]))
  assert.equal(twice, once)
  assert.equal((twice.match(/# >>> gemini-prompt-patcher route overrides/g) ?? []).length, 1)
  assert.equal(route.readOverrides(twice).get('per_turn_reminder'), 'none')
})

test('the release gate is clean for this repository', () => {
  assert.deepEqual(audit(collect()), [])
})

test('the release gate refuses a machine path', () => {
  const file = join(HOME, 'leak.mjs')
  writeFileSync(file, `const p = '${join(HOME, 'gemini', 'config')}'\n`, 'utf8')
  const problems = audit([{ abs: file, rel: 'leak.mjs' }])
  assert.ok(problems.length > 0)
})

test('cleanup', () => {
  rmSync(HOME, { recursive: true, force: true })
  assert.equal(existsSync(HOME), false)
})

