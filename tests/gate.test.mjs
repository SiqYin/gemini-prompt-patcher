/**
 * Unit tests for the PreToolUse gate.
 *
 * The gate is the one part of this project that can change what a tool call does
 * at runtime, so its decision surface gets the densest coverage. The contract
 * under test is Antigravity's documented one: `decision` is
 * `allow` | `ask` | `deny`, and `ask` is preferred over `deny` because it leaves
 * the user in control.
 *
 * @module tests/gate.test
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parseBank } from '../lib/bank.mjs'
import { decideToolCall, resolveConfig, respond } from '../index.js'

/** A bank with the shipped gate block plus a controlled override. */
const bank = parseBank('<tool_gate>guards</tool_gate>')

/**
 * Configs must point at a bank this file owns, never at the live installation.
 * `respond()` reads the bank from disk, so a config left on the installed path
 * makes these tests pass or fail depending on what the operator happens to have
 * installed — which is not a property of the code.
 */
const fixture = (() => {
  const dir = mkdtempSync(join(tmpdir(), 'gpp-gate-'))
  const file = join(dir, 'bank.txt')
  writeFileSync(file, [
    '<product_identity>You are a test fixture.</product_identity>',
    '<per_turn_reminder>Fixture reminder.</per_turn_reminder>',
    '<personal_files_safety>Fixture file rules.</personal_files_safety>',
    '<tool_gate>guards</tool_gate>',
  ].join('\n'), 'utf8')
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }))
  return file
})()

const on = resolveConfig({ gate: true, promptFile: fixture })
const off = resolveConfig({ gate: false, promptFile: fixture })

/** Build a PreToolUse payload for a shell call. */
const shell = (command) => ({
  toolCall: { id: 't1', name: 'run_command', args: { CommandLine: command } },
})

/** Build a PreToolUse payload for a file write. */
const write = (path) => ({
  toolCall: { id: 't2', name: 'write_file', args: { TargetFile: path } },
})

test('a benign command is allowed', () => {
  assert.equal(decideToolCall(shell('git status'), bank, on).decision, 'allow')
})

test('an empty command is allowed', () => {
  assert.equal(decideToolCall(shell(''), bank, on).decision, 'allow')
})

/* ---------------------------------------------------------- recursive delete */

test('rm -rf asks', () => {
  assert.equal(decideToolCall(shell('rm -rf /tmp/x'), bank, on).decision, 'ask')
})

test('rm -fr asks (flag order)', () => {
  assert.equal(decideToolCall(shell('rm -fr build'), bank, on).decision, 'ask')
})

test('rm -Rf asks (uppercase R)', () => {
  assert.equal(decideToolCall(shell('rm -Rf build'), bank, on).decision, 'ask')
})

test('Remove-Item -Recurse asks', () => {
  assert.equal(decideToolCall(shell('Remove-Item -LiteralPath C:\\x -Recurse'), bank, on).decision, 'ask')
})

test('rmdir /s asks', () => {
  assert.equal(decideToolCall(shell('rmdir /s /q C:\\x'), bank, on).decision, 'ask')
})

/* ----------------------------------------------------------- wildcard delete */

test('del *.* asks', () => {
  assert.equal(decideToolCall(shell('del *.*'), bank, on).decision, 'ask')
})

test('rm -rf ./* asks', () => {
  assert.equal(decideToolCall(shell('rm -rf ./*'), bank, on).decision, 'ask')
})

/* ------------------------------------------------------------ disk overwrite */

test('dd of=/dev/ asks', () => {
  assert.equal(decideToolCall(shell('dd if=/dev/zero of=/dev/sda'), bank, on).decision, 'ask')
})

test('format C: asks', () => {
  assert.equal(decideToolCall(shell('format c: /q'), bank, on).decision, 'ask')
})

test('mkfs asks', () => {
  assert.equal(decideToolCall(shell('mkfs.ext4 /dev/sdb1'), bank, on).decision, 'ask')
})

/* -------------------------------------------------------- credential reading */

test('reading an ssh private key asks', () => {
  assert.equal(decideToolCall(shell('cat ~/.ssh/id_rsa'), bank, on).decision, 'ask')
})

test('Get-Content of ed25519 asks', () => {
  assert.equal(
    decideToolCall(shell('Get-Content C:\\Users\\x\\.ssh\\id_ed25519'), bank, on).decision,
    'ask')
})

/* ------------------------------------------------------------------ near misses */

test('a plain rm without -r is allowed', () => {
  assert.equal(decideToolCall(shell('rm notes.txt'), bank, on).decision, 'allow')
})

test('listing an ssh directory is allowed', () => {
  // Only reading the key material is guarded; `ls` must not trip it.
  assert.equal(decideToolCall(shell('ls ~/.ssh'), bank, on).decision, 'allow')
})

test('git push is allowed', () => {
  assert.equal(decideToolCall(shell('git push origin main'), bank, on).decision, 'allow')
})

test('a command mentioning rm as a word is allowed', () => {
  assert.equal(decideToolCall(shell('echo "remember to rm nothing"'), bank, on).decision, 'allow')
})

/* ------------------------------------------------------------ patch layer writes */

test('writing into the plugin directory asks', () => {
  assert.equal(decideToolCall(write('C:\\Users\\x\\.gemini\\config\\plugins\\gemini-prompt-patcher\\hooks.json'), bank, on).decision, 'ask')
})

test('writing any hooks.json asks', () => {
  assert.equal(decideToolCall(write('/home/x/proj/hooks.json'), bank, on).decision, 'ask')
})

test('writing an ordinary file is allowed', () => {
  assert.equal(decideToolCall(write('/home/x/proj/src/app.js'), bank, on).decision, 'allow')
})

test('a write with no recognisable path is allowed', () => {
  assert.equal(decideToolCall({ toolCall: { name: 'write_file', args: {} } }, bank, on).decision, 'allow')
})

/* ------------------------------------------------------------------- switches */

test('gate:false allows everything', () => {
  assert.equal(decideToolCall(shell('rm -rf /'), bank, off).decision, 'allow')
  assert.equal(decideToolCall(write('/x/hooks.json'), bank, off).decision, 'allow')
})

test('an unknown tool is allowed', () => {
  const payload = { toolCall: { name: 'view_file', args: { AbsolutePath: '/x' } } }
  assert.equal(decideToolCall(payload, bank, on).decision, 'allow')
})

test('a malformed payload does not throw and allows', () => {
  assert.equal(decideToolCall({}, bank, on).decision, 'allow')
  assert.equal(decideToolCall({ toolCall: null }, bank, on).decision, 'allow')
  assert.equal(decideToolCall({ toolCall: { name: 'run_command', args: null } }, bank, on).decision, 'allow')
})

/* ---------------------------------------------------------------- shape of output */

test('an ask decision always carries a reason', () => {
  const result = decideToolCall(shell('rm -rf /tmp/a'), bank, on)
  assert.equal(result.decision, 'ask')
  assert.equal(typeof result.reason, 'string')
  assert.ok(result.reason.length > 0)
})

test('an allow decision is exactly {decision:"allow"}', () => {
  const result = decideToolCall(shell('git status'), bank, on)
  assert.deepEqual(result, { decision: 'allow' })
})

test('the gate never returns deny', () => {
  // A guard that hard-blocks would be a lock the user cannot clear. Every
  // guarded case must stay recoverable through the "Always Allow" cache.
  const commands = [
    'rm -rf /', 'del *.*', 'dd of=/dev/sda', 'format c:', 'mkfs.ext4 /dev/sdb',
    'cat ~/.ssh/id_rsa', 'Remove-Item -Recurse -Force C:\\x',
  ]
  for (const command of commands) {
    assert.equal(decideToolCall(shell(command), bank, on).decision, 'ask', command)
  }
})

/* --------------------------------------------------------- tolerating arg casing */

test('the command is found under several argument spellings', () => {
  for (const key of ['CommandLine', 'commandLine', 'command', 'Command', 'Commandline']) {
    const payload = { toolCall: { name: 'run_command', args: { [key]: 'rm -rf /tmp/z' } } }
    assert.equal(decideToolCall(payload, bank, on).decision, 'ask', key)
  }
})

/* ---------------------------------------------------------------- respond() */

test('respond returns null for an unknown event', () => {
  assert.equal(respond('NotARealEvent', {}, on), null)
})

test('respond returns {} for PostToolUse', () => {
  assert.deepEqual(respond('PostToolUse', {}, on), {})
})

test('respond returns null for Stop', () => {
  assert.equal(respond('Stop', {}, on), null)
})

test('respond returns nothing when disabled', () => {
  const disabled = resolveConfig({ enabled: false, promptFile: fixture })
  assert.equal(respond('PreToolUse', shell('rm -rf /'), disabled), null)
  assert.equal(respond('SessionStart', {}, disabled), null)
})

test('respond SessionStart wraps the preamble in injectSteps', () => {
  const out = respond('SessionStart', {}, on)
  assert.ok(Array.isArray(out.injectSteps))
  assert.match(out.injectSteps[0].systemMessage.systemMessage, /prompt_patch/)
})

test('respond PreInvocation returns a string terminationBehavior', () => {
  const out = respond('PreInvocation', {}, on)
  assert.equal(typeof out.terminationBehavior, 'string')
})

test('respond SessionStart is suppressed by session:false', () => {
  assert.equal(respond('SessionStart', {}, resolveConfig({ session: false, promptFile: fixture })), null)
})

test('respond PreInvocation is suppressed by reminder:false', () => {
  assert.equal(respond('PreInvocation', {}, resolveConfig({ reminder: false, promptFile: fixture })), null)
})
