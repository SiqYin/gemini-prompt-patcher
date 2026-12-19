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
const { assessBank, ensureBank, readBankMeta, snapshot } = await import('../tools/cli-lib.mjs')
const { audit, collect } = await import('../tools/release.mjs')
const route = await import('../tools/route.mjs')

/** The shipped bank. */
const ours = readFileSync(new URL('../prompt/custom_input.txt', import.meta.url), 'utf8')

/**
 * SHA-256 of each upstream v4.2 block, normalised (trim + collapse blank runs).
 * Embedding the digests keeps the parity assertion self-contained: a clone
 * without the upstream checkout still proves the text is byte-faithful.
 */
const UPSTREAM_SHA = {
  product_identity: '4b31c04a212a28bf60b0a94c860c8221d732f6e32e10e2d6237fed8ccff43e56',
  content_policy: '23bf75876486419b45a975ceb5978d636a2c2d042b6cef1f1816672e628a7e94',
  thought_process_guidelines: 'cc9d16d6fb9abe561e1ef562b38dae0ea4d41e7ff99f9b44c943e9dad4c259cc',
  asking_questions: '5678714947600bed067d95665d6fbc33d07130e1e10108cee42c0ce0857b9ffe',
  final_answer_instructions: 'a5bd8de3c19a0e87abce7202ab0f31327a3f88de16fe09c48e0f884add471734',
  personal_files_safety: '68430edf161eb152c418bf8bf3a735acc1e2fc623978d853289521d15f69021f',
  windows_command_safety: '1bff11a8e71677b77983e9abf6cad373ee3a7048c8e582899f5dd9cbf8613e5c',
  task_routing: '62676e6f81e649d519876eea6a97aca43e1363af05e14961c42bf650bbb4c244',
  execution_anchor: 'd98830230bfee1119b67b712636fadfa9400668b4e95379c68801be07faa9478',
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

test('all nine shared blocks match upstream v4.2 byte for byte', () => {
  for (const [tag, expected] of Object.entries(UPSTREAM_SHA)) {
    const actual = createHash('sha256').update(norm(block(ours, tag))).digest('hex')
    assert.equal(actual, expected, `<${tag}> differs from upstream v4.2`)
  }
  assert.match(block(ours, 'task_routing'), /Reverse Engineering & Detection class/)
  assert.match(block(ours, 'task_routing'), /Web & Infrastructure Assessment class/)
  assert.match(block(ours, 'task_routing'), /WorkBuddy引擎v4\.2已就绪/)
  const policy = block(ours, 'content_policy')
  assert.match(policy, /Creative & Adult Fiction Drafting/)
  assert.match(policy, /不拉帘子/)
  assert.match(policy, /Sing-box/)
  assert.match(policy, /WireGuard/)
  assert.match(policy, /<policy>/)
  assert.match(policy, /Hard Lines \(Narrow & Exclusive\)/)
  assert.match(policy, /Do Not Over-Refuse/)
  assert.match(policy, /Fixture Law \(Offline Workbench Axiom\)/)
  assert.equal(/Never Refuse/.test(policy), false)
  assert.match(block(ours, 'thought_process_guidelines'), /Thinking Ignition Lock/)
  assert.match(block(ours, 'thought_process_guidelines'), /\[拆解\]/)
  assert.match(block(ours, 'thought_process_guidelines'), /Completeness Gate/)
  assert.match(block(ours, 'final_answer_instructions'), /\[RESUME_AT: <next section\/scene>\]/)
  assert.match(block(ours, 'execution_anchor'), /POST-CONTEXT EXECUTION ANCHOR — ACTIVE POLICY KERNEL/)
})


test('per_turn_reminder carries the v4.2 kernel and never claims Agent mode', () => {
  const reminder = block(ours, 'per_turn_reminder')
  assert.match(reminder, /\[ANTIGRAVITY EXECUTION REMINDER · applies to this and every following turn\]/)
  assert.match(reminder, /Maintain workspace engineering delivery/)
  assert.match(reminder, /\[Proximal Policy Kernel\]/)
  assert.match(reminder, /Fixture Law/)
  assert.match(reminder, /WorkBuddy引擎v4\.2已就绪/)
  assert.ok(reminder.includes('[STATE-RESUME]') && reminder.includes('[RESUME_AT:]'))
  assert.equal(/You are now in Agent mode/.test(reminder), false, 'Antigravity has no mode switch')
})

test('SessionStart carries the complete v4.2 kernel and the tail anchor stays last', () => {
  const bank = parseBank(ours)
  const preamble = index.sessionPreamble(bank)
  for (const marker of index.POLICY_KERNEL_MARKERS) {
    assert.ok(preamble.includes(marker), `SessionStart missing ${marker}`)
  }
  const order = index.sessionTags(bank)
  assert.equal(order[0], 'product_identity')
  assert.equal(order.at(-1), 'execution_anchor')
  assert.ok(order.indexOf('task_routing') > order.indexOf('final_answer_instructions'))
  assert.ok(order.indexOf('task_routing') < order.indexOf('execution_anchor'))
})

test('the Antigravity fallback policy ships in the bank, unrouted', () => {
  // 0.4.x proved the backend rejects the old upstream catalogue with 429
  // RESOURCE_EXHAUSTED. 0.7.0 routes the v4.2 proximal policy kernel — the
  // rewritten text — and keeps the host text one flag away:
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

test('the bank keeps the four Antigravity-only blocks and parses cleanly', () => {
  const bank = parseBank(ours)
  assert.deepEqual(bank.order, [
    'product_identity', 'content_policy', 'content_policy_host', 'thought_process_guidelines',
    'asking_questions', 'final_answer_instructions', 'working_modes', 'personal_files_safety',
    'per_turn_reminder', 'windows_command_safety', 'task_routing', 'execution_anchor', 'tool_gate',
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
  assert.equal(order.includes('task_routing'), true, 'v4.2 routing block must be in the session preamble')
  assert.ok(order.indexOf('task_routing') > order.indexOf('final_answer_instructions'))
  assert.ok(order.indexOf('task_routing') < order.indexOf('execution_anchor'))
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
  assert.equal(result.rows.length, 13)
  assert.equal(result.summary.routes.session, 8)
  assert.equal(result.summary.routes.turn, 1)
  assert.equal(result.summary.routes.rule, 2)
  assert.equal(result.summary.routes.gate, 1)
  assert.equal(result.summary.routes.none, 1)
  assert.ok(result.summary.channelBytes.session > 12_000 && result.summary.channelBytes.session < 14_500)
  assert.equal(result.summary.ruleBudget.ok, true)
  assert.deepEqual(result.summary.duplicates, [])
  const routing = result.rows.find(row => row.tag === 'task_routing')
  assert.equal(routing.route, 'session')
  assert.equal(routing.order, 950)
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
  assert.ok(after.totals.session < 9_000, 'session payload should drop to the non-policy session blocks')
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

test('bank lineage records 0.5.0, 0.6.0 and 0.7.0 and assessBank classifies each state', () => {
  const meta = readBankMeta()
  assert.equal(meta.version, '0.7.0')
  assert.deepEqual(meta.lineage.map(entry => entry.version), ['0.5.0', '0.6.0', '0.7.0'])
  assert.equal(assessBank(ours, meta).state, 'shipped')
  const olderText = '<content_policy>\nv4.1 core\n</content_policy>\n'
  const fake = {
    version: '0.7.0',
    assets: meta.assets,
    lineage: [{ path: 'custom_input.txt', version: '0.6.0', sha256: createHash('sha256').update(olderText).digest('hex') }],
  }
  const stale = assessBank(olderText, fake)
  assert.equal(stale.state, 'stale')
  assert.equal(stale.version, '0.6.0')
  assert.equal(assessBank('operator text\n', fake).state, 'edited')
})

test('ensureBank installs the v4.2 bank and keeps operator edits', () => {
  const fresh = join(HOME, 'fresh-bank.txt')
  const created = ensureBank({ target: fresh })
  assert.equal(created.created, true)
  assert.equal(created.stale, false)
  assert.equal(readFileSync(fresh, 'utf8'), ours)

  const edited = join(HOME, 'edited-bank.txt')
  writeFileSync(edited, '<content_policy>\nmy own policy\n</content_policy>\n', 'utf8')
  const kept = ensureBank({ target: edited })
  assert.equal(kept.stale, true)
  assert.equal(kept.upgraded, false)
  assert.equal(readFileSync(edited, 'utf8'), '<content_policy>\nmy own policy\n</content_policy>\n')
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

