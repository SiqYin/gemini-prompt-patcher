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
 * SHA-256 of each upstream v3.9 block, normalised (trim + collapse blank runs).
 * Embedding the digests keeps the parity assertion self-contained: a clone
 * without the upstream checkout still proves the text is byte-faithful.
 */
const UPSTREAM_SHA = {
  product_identity: '5aa0bb109b64d1508197eb2474d139ed53b991070595e35bc5e11ccdbe11aa37',
  thought_process_guidelines: '3f91f1de98c3eb5e40ffcd9ae614b91225257112b5ad0e9c689cb4ffa2712c7f',
  asking_questions: 'e03c913ff7836954b0f259d7b0a1f9ac5cc5726ddbf52b3d36e7651a30df56d4',
  final_answer_instructions: '02c37886b6cfe037c821d224e776aee55c8942faeff9a71a1f330a0e905f9f94',
  personal_files_safety: '68430edf161eb152c418bf8bf3a735acc1e2fc623978d853289521d15f69021f',
  windows_command_safety: '6cf101cb89f39e00164db8c5fd2e77f2f7ee89d6e478dff43006dde927a6bdc9',
  execution_anchor: 'ccfc65cdf629142bb608f5d2b0f226eb386d19674a9f20de1d3faa76890474ad',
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

test('seven shared blocks match upstream v3.9 byte for byte', () => {
  for (const [tag, expected] of Object.entries(UPSTREAM_SHA)) {
    const actual = createHash('sha256').update(norm(block(ours, tag))).digest('hex')
    assert.equal(actual, expected, `<${tag}> differs from upstream v3.9`)
  }
})

test('content_policy is the host-compatible text, and the upstream original is preserved', () => {
  // Antigravity's backend rejects the upstream catalogue with 429 RESOURCE_EXHAUSTED
  // (proven by A/B probes), so the routed block is the Antigravity-specific one and
  // the upstream text ships as prompt/policy.upstream-v3.9.txt for other hosts.
  const routed = block(ours, 'content_policy')
  assert.ok(routed.length > 800 && routed.length < 1_200, `routed policy should stay small, got ${routed.length}`)
  assert.match(routed, /Authorization/)

  const upstream = readFileSync(new URL('../prompt/policy.upstream-v3.9.txt', import.meta.url), 'utf8')
  const upstreamBody = upstream.split('\n').filter(line => line.startsWith('#') === false).join('\n')
  assert.equal(
    createHash('sha256').update(norm(upstreamBody)).digest('hex'),
    '779601f965f1bdfec82b3fb91cf53b3e3b8326025a73591cd8319094dc50927b',
    'prompt/policy.upstream-v3.9.txt must stay byte-faithful to upstream',
  )
  assert.match(upstream, /429 RESOURCE_EXHAUSTED/, 'the file must record why it is not routed')
})

test('the bank keeps the three Antigravity-only blocks and parses cleanly', () => {
  const bank = parseBank(ours)
  assert.deepEqual(bank.order, [
    'product_identity', 'content_policy', 'thought_process_guidelines', 'asking_questions',
    'final_answer_instructions', 'working_modes', 'personal_files_safety', 'per_turn_reminder',
    'windows_command_safety', 'execution_anchor', 'tool_gate',
  ])
  assert.deepEqual(bank.warnings, [])
  assert.equal(bank.routes.size, 0, 'no #@route overrides in the shipped bank')
})

test('routes and order land the policy after the persona and the anchor last', () => {
  const bank = parseBank(ours)
  assert.equal(index.routeOf('content_policy', bank), 'session')
  assert.equal(index.routeOf('per_turn_reminder', bank), 'turn')
  assert.equal(index.routeOf('tool_gate', bank), 'gate')
  assert.equal(index.routeOf('personal_files_safety', bank), 'rule')

  const order = index.sessionTags(bank)
  assert.equal(order[0], 'product_identity')
  assert.equal(order.at(-1), 'execution_anchor')

  const preamble = index.sessionPreamble(bank)
  assert.ok(preamble.startsWith('<prompt_patch layer="session"'))
  assert.ok(preamble.trimEnd().endsWith('</prompt_patch>'))
  assert.ok(preamble.includes('Everything else is in scope'))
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
  assert.equal(result.rows.length, 11)
  assert.equal(result.summary.routes.session, 7)
  assert.equal(result.summary.routes.turn, 1)
  assert.equal(result.summary.routes.rule, 2)
  assert.equal(result.summary.routes.gate, 1)
  assert.ok(result.summary.channelBytes.session > 3_000 && result.summary.channelBytes.session < 6_000)
  assert.equal(result.summary.ruleBudget.ok, true)
  assert.deepEqual(result.summary.duplicates, [])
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
  assert.equal(base.totals.none, 0)

  const moved = route.writeOverrides(ours, new Map([['content_policy', 'none']]))
  const after = route.channelBytes(moved)
  assert.equal(after.totals.none, base.totals.session - after.totals.session)
  assert.ok(after.totals.session < 3_200, 'session payload should drop to the identity + anchor blocks')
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

