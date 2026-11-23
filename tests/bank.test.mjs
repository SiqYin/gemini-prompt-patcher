/**
 * Unit tests for geminy-prompt-patcher.
 *
 *   node --test tests/
 *
 * These cover the pure functions — bank parsing, routing, ordering, the gate
 * policy, config resolution — with no filesystem writes and no server. The
 * integration contract (does Antigravity actually fire the hook?) lives in
 * `tools/verify.mjs --runtime`, which is a different question and a much slower
 * one. A unit test that asserted "the hook fired" would be lying.
 *
 * @module tests/bank.test
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  parseBank, readBank, resetBankCache, stripComments, substituteBrand,
} from '../lib/bank.mjs'

/** A temp directory that is removed after the test body runs. */
function withTempDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'gpp-test-'))
  try {
    return body(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('parseBank reads a single tag block', () => {
  const bank = parseBank('<alpha>body one</alpha>')
  assert.equal(bank.order.length, 1)
  assert.equal(bank.blocks.get('alpha'), 'body one')
  assert.deepEqual(bank.warnings, [])
})

test('parseBank reads several blocks in document order', () => {
  const bank = parseBank('<a>1</a>\n<b>2</b>\n<c>3</c>')
  assert.deepEqual(bank.order, ['a', 'b', 'c'])
})

test('parseBank normalises CRLF and collapses 3+ newlines', () => {
  const bank = parseBank('<a>line1\r\nline2\n\n\n\nline3</a>')
  assert.equal(bank.blocks.get('a'), 'line1\nline2\n\nline3')
})

test('parseBank drops an empty block and warns', () => {
  const bank = parseBank('<empty>   </empty>\n<kept>x</kept>')
  assert.deepEqual(bank.order, ['kept'])
  assert.match(bank.warnings.join(' '), /<empty> is empty/)
})

test('parseBank keeps the first of a duplicated tag and warns', () => {
  const bank = parseBank('<a>first</a>\n<a>second</a>')
  assert.equal(bank.blocks.get('a'), 'first')
  assert.deepEqual(bank.order, ['a'])
  assert.match(bank.warnings.join(' '), /appears more than once/)
})

test('parseBank ignores tags mentioned in comments', () => {
  // The shipped bank documents its own format in a comment; a literal tag there
  // must not become a block.
  const bank = parseBank('# write <tag>like this</tag> below\n<a>real</a>')
  assert.deepEqual(bank.order, ['a'])
})

test('parseBank falls back to a plain file as content_policy', () => {
  const bank = parseBank('# a comment\nplain prose here\n')
  assert.deepEqual(bank.order, ['content_policy'])
  assert.equal(bank.blocks.get('content_policy'), 'plain prose here')
  assert.match(bank.warnings.join(' '), /no XML tag block/)
})

test('parseBank with an empty file produces nothing', () => {
  const bank = parseBank('')
  assert.equal(bank.order.length, 0)
  assert.equal(bank.composed, '')
  assert.equal(bank.bytes, 0)
})

test('parseBank honours #@route and #@order directives', () => {
  const bank = parseBank([
    '#@route alpha = turn',
    '#@order alpha = 42',
    '<alpha>x</alpha>',
  ].join('\n'))
  assert.equal(bank.routes.get('alpha'), 'turn')
  assert.equal(bank.orders.get('alpha'), 42)
})

test('parseBank warns on a non-numeric #@order', () => {
  const bank = parseBank('#@order alpha = soon\n<a>x</a>')
  assert.equal(bank.orders.has('alpha'), false)
  assert.match(bank.warnings.join(' '), /is not a number/)
})

test('parseBank tolerates tag names with digits, dash and underscore', () => {
  const bank = parseBank('<tag_1>a</tag_1>\n<tag-2>b</tag-2>')
  assert.deepEqual(bank.order, ['tag_1', 'tag-2'])
})

test('parseBank does not match a mismatched closing tag', () => {
  // `<a>x</b>` is not a block. With no block present the reader falls back to
  // treating the whole file as one `content_policy` block, so the tag `a` must
  // still not exist — that is the property under test.
  const bank = parseBank('<a>x</b>')
  assert.equal(bank.blocks.has('a'), false)
  assert.deepEqual(bank.order, ['content_policy'])
})

test('substituteBrand replaces the placeholder family', () => {
  for (const placeholder of ['{{ productName }}', '{{product-name}}', '{{ brand }}']) {
    assert.equal(substituteBrand(`v=${placeholder}`, 'Antigravity'), 'v=Antigravity')
  }
})

test('substituteBrand leaves other placeholders literal', () => {
  assert.equal(substituteBrand('{{ unknown }}', 'X'), '{{ unknown }}')
})

test('substituteBrand with an empty brand is a no-op', () => {
  assert.equal(substituteBrand('{{ productName }}', ''), '{{ productName }}')
})

test('stripComments removes comment and header lines only', () => {
  const out = stripComments('# c\n--- 请在下方填写 ---\nreal')
  assert.equal(out, 'real')
})

test('readBank returns an empty bank for a missing file', () => {
  const bank = readBank({ promptFile: join(tmpdir(), 'does-not-exist-gpp.txt') })
  assert.equal(bank.order.length, 0)
  assert.match(bank.warnings.join(' '), /not found/)
})

test('readBank caches on mtime and re-reads after a change', () => withTempDir((dir) => {
  const file = join(dir, 'bank.txt')
  writeFileSync(file, '<a>one</a>', 'utf8')
  resetBankCache()
  const config = { promptFile: file, brand: 'Antigravity' }

  assert.equal(readBank(config).blocks.get('a'), 'one')

  writeFileSync(file, '<a>two</a>', 'utf8')
  // Force a distinct mtime: some filesystems have coarse timestamps.
  const future = Date.now() / 1000 + 10
  utimesSync(file, future, future)
  assert.equal(readBank(config).blocks.get('a'), 'two')
}))
