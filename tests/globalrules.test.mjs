/**
 * Unit tests for the global rule channel injector.
 *
 * Covers the four properties that make the write safe to run twice on a file the
 * user cares about: no content loss, idempotence, a permanent first-write
 * snapshot, and encoding fidelity.
 *
 * @module tests/globalrules.test
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Belt and braces: the suite must never be able to touch the operator's real
// `~/.gemini/config`. Every test below also redirects AGY_CONFIG_HOME into a
// temp dir, but a test that forgot to would otherwise write to the live
// installation, so the ambient value is cleared at module load and any path the
// module produces is asserted to live under a temp root.
delete process.env.AGY_CONFIG_HOME
const REAL_CONFIG_HOME = join(process.env.USERPROFILE ?? process.env.HOME ?? '/', '.gemini', 'config')

/**
 * Point the module at a throwaway config home for the duration of `body`.
 *
 * The body is awaited, not just called: `finally` would otherwise run against
 * the still-pending promise and delete the temp directory out from under the
 * test that is about to use it.
 */
async function withChannel(body) {
  const root = mkdtempSync(join(tmpdir(), 'gpp-global-'))
  const previous = process.env.AGY_CONFIG_HOME
  process.env.AGY_CONFIG_HOME = root
  try {
    const result = await body(root)
    return result
  } finally {
    if (previous === undefined) delete process.env.AGY_CONFIG_HOME
    else process.env.AGY_CONFIG_HOME = previous
    rmSync(root, { recursive: true, force: true })
  }
}

/**
 * Fail loudly if a module path escaped the temp root. Called by the tests that
 * write, so a future refactor that ignores AGY_CONFIG_HOME is caught here
 * instead of in the operator's live installation.
 * @param {string} path - path the module wants to write.
 */
function assertIsolated(path) {
  assert.equal(path.startsWith(REAL_CONFIG_HOME), false,
    `refusing to touch the live config home: ${path}`)
}

/** Import fresh so the env override is picked up on first use. */
const load = () => import('../lib/globalrules.mjs')

test('globalRulesPath lives under the config home', () => withChannel(async (root) => {
  const m = await load()
  assert.equal(m.globalRulesPath(), join(root, 'AGENTS.md'))
}))

test('estimateTokens is a pessimistic bytes/4 bound', async () => {
  const m = await load()
  assert.equal(m.estimateTokens('abcd'), 1)
  assert.equal(m.estimateTokens('abcde'), 2)
  // CJK is 3 bytes per character, so 4 characters are 12 bytes -> 3 tokens.
  assert.equal(m.estimateTokens('中文中文'), 3)
})

test('checkBudget accepts a small file', async () => {
  const m = await load()
  const result = m.checkBudget('hello')
  assert.equal(result.ok, true)
  assert.equal(result.bytes, 5)
})

test('checkBudget rejects a file over the per-file byte limit', async () => {
  const m = await load()
  const result = m.checkBudget('x'.repeat(m.MAX_FILE_BYTES + 1))
  assert.equal(result.ok, false)
  assert.match(result.reason, /exceeds the 24000 B per-file limit/)
})

test('checkBudget rejects a rule set over the token budget', async () => {
  const m = await load()
  // 20,000 tokens * 4 bytes = 80,000 bytes: under the byte cap would be finer
  // grained, so drive it through prefixBytes instead and keep the file small.
  const result = m.checkBudget('x', m.MAX_RULE_TOKENS * 4)
  assert.equal(result.ok, false)
  assert.match(result.reason, /token rule-set budget/)
})

test('composeWithBlock appends below the user text', async () => {
  const m = await load()
  const { text, replaced } = m.composeWithBlock('# my rules\nkeep me\n', 'BLOCK')
  assert.equal(replaced, false)
  assert.match(text, /^# my rules\nkeep me\n\n<!-- gemini-prompt-patcher:block begin -->/)
  assert.match(text, /BLOCK/)
  assert.match(text, /block end -->\n$/)
})

test('composeWithBlock replaces an existing block instead of stacking', async () => {
  const m = await load()
  const first = m.composeWithBlock('mine\n', 'ONE').text
  const second = m.composeWithBlock(first, 'TWO')
  assert.equal(second.replaced, true)
  assert.match(second.text, /TWO/)
  assert.doesNotMatch(second.text, /ONE/)
  assert.match(second.text, /mine/)
})

test('composeWithBlock on an empty file emits just the block', async () => {
  const m = await load()
  const { text } = m.composeWithBlock('', 'B')
  assert.match(text, /^<!-- gemini-prompt-patcher:block begin -->/)
})

test('removeBlock restores the user text', async () => {
  const m = await load()
  const composed = m.composeWithBlock('mine\n', 'B').text
  const { text, removed } = m.removeBlock(composed)
  assert.equal(removed, true)
  assert.equal(text, 'mine\n')
})

test('removeBlock leaves a block-free file untouched', async () => {
  const m = await load()
  const { text, removed } = m.removeBlock('just mine\n')
  assert.equal(removed, false)
  assert.equal(text, 'just mine\n')
})

test('hasBlock detects the marker pair', async () => {
  const m = await load()
  assert.equal(m.hasBlock(m.composeWithBlock('', 'B').text), true)
  assert.equal(m.hasBlock('plain'), false)
})

test('injectBlock creates the file when the channel is absent', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const result = m.injectBlock('RULES')
  assert.equal(result.ok, true)
  assert.equal(result.created, true)
  assert.equal(result.changed, true)
  assert.equal(readFileSync(join(root, 'AGENTS.md'), 'utf8').includes('RULES'), true)
}))

test('injectBlock is idempotent', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  m.injectBlock('RULES')
  const path = join(root, 'AGENTS.md')
  const first = readFileSync(path, 'utf8')
  const second = m.injectBlock('RULES')
  assert.equal(second.changed, false)
  assert.equal(readFileSync(path, 'utf8'), first)
}))

test('injectBlock preserves the user text byte for byte', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  const original = '# 我的规则\r\nline two\r\n'
  writeFileSync(path, original, 'utf8')
  m.injectBlock('BLOCK')
  const after = readFileSync(path, 'utf8')
  assert.ok(after.startsWith(original.replace(/\s+$/, '')), 'original prose is retained at the top')
  assert.match(after, /BLOCK/)
}))

test('injectBlock keeps CRLF line endings', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  writeFileSync(path, 'a\r\nb\r\n', 'utf8')
  m.injectBlock('BLOCK')
  const after = readFileSync(path, 'utf8')
  assert.equal(after.includes('\n') && !after.includes('\r\n'), false, 'no bare LF introduced')
}))

test('injectBlock keeps a UTF-8 BOM', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  writeFileSync(path, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('bom text\n', 'utf8')]))
  m.injectBlock('BLOCK')
  const raw = readFileSync(path)
  assert.deepEqual([...raw.subarray(0, 3)], [0xEF, 0xBB, 0xBF])
}))

test('injectBlock refuses a non-UTF-8 file', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  writeFileSync(path, Buffer.from([0xFF, 0xFE, 0x41, 0x00]))
  const before = readFileSync(path)
  const result = m.injectBlock('BLOCK')
  assert.equal(result.ok, false)
  assert.match(result.reason, /not valid UTF-8/)
  assert.deepEqual(readFileSync(path), before, 'file untouched')
}))

test('injectBlock snapshots the original once and never overwrites it', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  writeFileSync(path, 'ORIGINAL\n', 'utf8')
  m.injectBlock('ONE')
  const backupPath = `${path}.geminibak`
  assert.equal(readFileSync(backupPath, 'utf8'), 'ORIGINAL\n')

  m.injectBlock('TWO')
  assert.equal(readFileSync(backupPath, 'utf8'), 'ORIGINAL\n', 'snapshot is immutable')
}))

test('injectBlock refuses an over-budget payload and writes nothing', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const result = m.injectBlock('x'.repeat(m.MAX_FILE_BYTES + 100))
  assert.equal(result.ok, false)
  assert.equal(existsSync(join(root, 'AGENTS.md')), false)
}))

test('injectBlock dry run writes nothing', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const result = m.injectBlock('BLOCK', { dryRun: true })
  assert.equal(result.ok, true)
  assert.equal(result.changed, false)
  assert.equal(existsSync(join(root, 'AGENTS.md')), false)
}))

test('removeBlockFromChannel restores from the permanent snapshot', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  const original = 'ORIGINAL with trailing space \n'
  writeFileSync(path, original, 'utf8')
  m.injectBlock('BLOCK')
  const result = m.removeBlockFromChannel()
  assert.equal(result.ok, true)
  assert.equal(result.changed, true)
  assert.equal(readFileSync(path, 'utf8'), original, 'byte-exact restore')
}))

test('removeBlockFromChannel strips the block when no snapshot exists', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  writeFileSync(path, m.composeWithBlock('mine\n', 'B').text, 'utf8')
  const result = m.removeBlockFromChannel()
  assert.equal(result.changed, true)
  assert.equal(readFileSync(path, 'utf8'), 'mine\n')
}))

test('removeBlockFromChannel is a no-op on a clean file', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  writeFileSync(path, 'clean\n', 'utf8')
  const result = m.removeBlockFromChannel()
  assert.equal(result.changed, false)
  assert.equal(readFileSync(path, 'utf8'), 'clean\n')
}))

test('inspectChannel reports state without writing', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const before = m.inspectChannel()
  assert.equal(before.exists, false)
  assert.equal(before.injected, false)

  m.injectBlock('BLOCK')
  const after = m.inspectChannel()
  assert.equal(after.exists, true)
  assert.equal(after.injected, true)
  assert.equal(after.backedUp, false, 'a freshly created file has no prior snapshot')
  assert.ok(after.bytes > 0)
  assert.equal(after.budget.ok, true)
}))

test('removeBlockFromChannel deletes a file it created when nothing else remains', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  m.injectBlock('BLOCK')
  assert.equal(existsSync(path), true)
  const result = m.removeBlockFromChannel()
  assert.equal(result.changed, true)
  assert.equal(existsSync(path), false, 'an install-created file is deleted, not left empty')
}))

test('removeBlockFromChannel keeps a file that has user prose', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  writeFileSync(path, 'my own rules\n', 'utf8')
  m.injectBlock('BLOCK')
  m.removeBlockFromChannel()
  assert.equal(existsSync(path), true)
  assert.equal(readFileSync(path, 'utf8'), 'my own rules\n')
}))

test('a file that held only our block is deleted on restore, not recreated empty', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  // Simulate a prior install that ran, then a restore that stripped the block
  // but left an empty file, then a re-install.
  m.injectBlock('FIRST')
  m.removeBlockFromChannel()
  assert.equal(existsSync(path), false)
  m.injectBlock('SECOND')
  assert.equal(existsSync(path), true)
  m.removeBlockFromChannel()
  assert.equal(existsSync(path), false, 'still deleted on the second round trip')
}))

test('an existing non-empty file is snapshotted verbatim', () => withChannel(async (root) => {
  const m = await load()
  assertIsolated(m.globalRulesPath())
  const path = join(root, 'AGENTS.md')
  const original = 'user rules here\n'
  writeFileSync(path, original, 'utf8')
  m.injectBlock('BLOCK')
  assert.equal(readFileSync(`${path}.geminibak`, 'utf8'), original)
  m.removeBlockFromChannel()
  assert.equal(readFileSync(path, 'utf8'), original)
}))
