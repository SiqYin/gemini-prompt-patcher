#!/usr/bin/env node
/**
 * Single entry point for every gemini-prompt-patcher operation.
 *
 *   node tools/cli.mjs install   [--profile global] [--dry-run] [--require-closed] [--kill]
 *   node tools/cli.mjs verify    [--runtime] [--json] [--json-report]
 *   node tools/cli.mjs diagnose  [--json] [--json-report]
 *   node tools/cli.mjs scan      [--bank <file>] [--json] [--json-report]
 *   node tools/cli.mjs matrix    [--json] [--json-report]
 *   node tools/cli.mjs restore   [--keep-bank] [--keep-global] [--require-closed]
 *   node tools/cli.mjs release   [--dir-only]
 *   node tools/cli.mjs test
 *   node tools/cli.mjs menu
 *
 * Each subcommand is spawned as a child process rather than imported: the tools
 * are scripts with top-level side effects, and running them out-of-process keeps
 * their exit codes and stdio semantics exactly what a script would see.
 *
 * Exit codes follow the sibling projects: 0 clean, 1 failure, 2 blocked by the
 * process gate, 3 nothing installed.
 *
 * @module tools/cli
 */

import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { say } from './cli-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/** Subcommand → script, or null for a built-in. */
const COMMANDS = {
  install: 'install.mjs',
  verify: 'verify.mjs',
  diagnose: 'diagnose.mjs',
  scan: 'scan.mjs',
  matrix: 'matrix.mjs',
  restore: 'restore.mjs',
  release: 'release.mjs',
  menu: 'menu.mjs',
  test: null,
}

/** @type {string[]} */
const argv = process.argv.slice(2)
const command = argv[0]
const rest = argv.slice(1)

if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
  say('gemini-prompt-patcher — commands')
  for (const name of Object.keys(COMMANDS)) say(`  node tools/cli.mjs ${name}`)
  process.exitCode = command === undefined ? 1 : 0
} else if (Object.hasOwn(COMMANDS, command) === false) {
  say(`[fail] unknown command "${command}" — try: ${Object.keys(COMMANDS).join(', ')}`)
  process.exitCode = 1
} else if (command === 'test') {
  const result = spawnSync(process.execPath, ['--test'], { stdio: 'inherit', cwd: join(HERE, '..') })
  process.exitCode = result.status ?? 1
} else {
  const script = join(HERE, COMMANDS[command])
  const result = spawnSync(process.execPath, [script, ...rest], { stdio: 'inherit', cwd: join(HERE, '..') })
  process.exitCode = result.status ?? 1
}
