#!/usr/bin/env node
/**
 * Numbered control panel — the counterpart of upstream's `一键修改提示词.bat`.
 *
 *   node tools/menu.mjs
 *
 * ASCII output on purpose: the Windows launcher does not switch the console code
 * page, so anything non-ASCII here would render as mojibake on a zh-CN console.
 *
 * @module tools/menu
 */

import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readText, stateHome } from '../lib/lib.mjs'
import { say } from './cli-lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/** key → label + tool. */
const ACTIONS = {
  1: { label: 'Install (global customization root)', tool: 'install.mjs', args: [] },
  2: { label: 'Install, dry run (writes nothing)', tool: 'install.mjs', args: ['--dry-run'] },
  3: { label: 'Verify: static + offline replay', tool: 'verify.mjs', args: [] },
  4: { label: 'Scan: per-tag route and channel cost', tool: 'scan.mjs', args: [] },
  5: { label: 'Matrix: six loading points', tool: 'matrix.mjs', args: [] },
  6: { label: 'Diagnose: read-only full sweep', tool: 'diagnose.mjs', args: [] },
  7: { label: 'Restore the official prompt layer', tool: 'restore.mjs', args: [] },
  8: { label: 'Show the bank path and size', tool: null, args: [] },
}

/** Run one tool with inherited stdio. */
function runTool(tool, args) {
  return spawnSync(process.execPath, [join(HERE, tool), ...args], { stdio: 'inherit', cwd: join(HERE, '..') }).status ?? 1
}

/** Print the menu. */
function header() {
  say('')
  say('=============================================================')
  say('  gemini-prompt-patcher - control panel')
  say('=============================================================')
  say(`  state : ${stateHome()}`)
  say('')
  for (const [key, action] of Object.entries(ACTIONS)) say(`  [${key}] ${action.label}`)
  say('  [0] Quit')
  say('')
}

/** CLI entry point. */
export async function main() {
  const rl = createInterface({ input: stdin, output: stdout })
  try {
    for (;;) {
      header()
      const answer = (await rl.question('  choice> ')).trim()
      if (answer === '0' || answer.toLowerCase() === 'q') break
      const action = ACTIONS[answer]
      if (action === undefined) {
        say('  [?] unknown choice')
        continue
      }
      say('')
      if (action.tool === null) {
        const bank = join(stateHome(), 'custom_input.txt')
        say(`  bank : ${bank}`)
        say(`  size : ${readText(bank).length} chars`)
        say('  edit it with any editor; the hooks re-read it by mtime, no restart')
        continue
      }
      const code = runTool(action.tool, action.args)
      say('')
      say(`  exit ${code}${code === 0 ? '' : ' - see the output above'}`)
    }
  } finally {
    rl.close()
  }
  process.exitCode = 0
  return 0
}

const invoked = process.argv[1]?.replace(/\\/g, '/').toLowerCase().endsWith('/tools/menu.mjs')
if (invoked) await main()
