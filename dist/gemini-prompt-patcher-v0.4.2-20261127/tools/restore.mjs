#!/usr/bin/env node
/**
 * gemini-prompt-patcher restore.
 *
 *   node tools/restore.mjs [--profile global|ide|cli|antigravity2] [--keep-bank]
 *
 * Removes the plugin bundle, the `config.json` entry and (unless `--keep-bank`)
 * the editable bank, restoring any file that this profile's own pre-install
 * snapshot holds. It never replays another profile's snapshot.
 *
 * @module tools/restore
 */

import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  ROOT, backupDir, configHome, configJsonPath, listFiles, pluginRoot, readJson, readText,
  stateHome, writeJson, writeText,
} from '../lib/lib.mjs'
import { ok, parseArgs, say, warn } from './cli-lib.mjs'
import { describe, gate as processGate } from './proc.mjs'
import { writeReport } from './report.mjs'
import { globalRulesPath, removeBlockFromChannel } from '../lib/globalrules.mjs'

const args = parseArgs(process.argv.slice(2))
const profile = typeof args.profile === 'string' ? args.profile : 'global'
const keepBank = args['keep-bank'] === true
const keepGlobal = args['keep-global'] === true
const dryRun = args['dry-run'] === true

say('gemini-prompt-patcher restore')
say(`  profile : ${profile}`)
say(`  config  : ${configHome()}`)
say('')

// A running client holds the plugin list and the injected text; removing files
// under it is safe but the effect is only visible after a restart, so say so.
const verdict = processGate({ kill: args.kill === true && dryRun === false })
if (verdict.killed.length > 0) ok(`closed ${verdict.killed.length} process(es): ${verdict.killed.join(', ')}`)
if (verdict.blocked) {
  if (dryRun === false && (args['require-closed'] === true || args.kill === true)) {
    say('')
    say('[BLOCKED] Antigravity is still running:')
    say(`          ${describe(verdict.remaining.length > 0 ? verdict.remaining : verdict.running)}`)
    say('          Quit it completely, or re-run with --kill to close it first.')
    process.exit(2)
  }
  warn(`Antigravity is running: ${describe(verdict.remaining.length > 0 ? verdict.remaining : verdict.running)}`)
}

/* --------------------------------------------------------- last-install */

const record = readJson(join(stateHome(), 'last-install.json'), null)
if (record === null) {
  warn('no last-install.json — restoring from the newest snapshot for this profile')
} else if (record.profile !== profile) {
  warn(`last install was for profile "${record.profile}", not "${profile}". Only this profile's snapshot will be used.`)
}

/* -------------------------------------------------------------- snapshot */

const snapshots = existsSync(join(stateHome(), 'backups'))
  ? listFiles(join(stateHome(), 'backups'))
    .map(path => path)
    .filter(path => path.includes(`-${profile}`))
  : []

const newest = snapshots.length === 0
  ? null
  : snapshots
    .map(path => ({ path, dir: path.slice(0, path.lastIndexOf(javaSafeSep())) }))
    .sort((a, b) => a.path.localeCompare(b.path))
    .at(-1)

function javaSafeSep() {
  return process.platform === 'win32' ? '\\' : '/'
}

/* ---------------------------------------------------------------- remove */

const plugin = pluginRoot()
const removed = []

if (existsSync(plugin)) {
  if (dryRun) {
    say(`[dry] would remove ${plugin}`)
  } else {
    rmSync(plugin, { recursive: true, force: true })
    removed.push(plugin)
  }
}

const configPath = configJsonPath()
const configJson = readJson(configPath, null)
if (configJson !== null && configJson.plugins !== undefined && configJson.plugins['gemini-prompt-patcher'] !== undefined) {
  delete configJson.plugins['gemini-prompt-patcher']
  if (Object.keys(configJson.plugins).length === 0) delete configJson.plugins
  if (dryRun) {
    say(`[dry] would drop the plugins entry from ${configPath}`)
  } else {
    writeJson(configPath, configJson)
    removed.push(`${configPath} (plugins entry)`)
  }
}

if (keepBank === false) {
  const state = stateHome()
  if (existsSync(state)) {
    if (dryRun) {
      say(`[dry] would remove ${state}`)
    } else {
      rmSync(state, { recursive: true, force: true })
      removed.push(state)
    }
  }
} else {
  say(`[keep] bank left in place: ${join(stateHome(), 'custom_input.txt')}`)
}

/* ------------------------------------------------- global rule channel */

// The global channel is a channel the user's own rules may also live in, so it
// is handled by the injector rather than by deleting the file: a permanent
// snapshot is restored byte for byte, and without one only our marked block is
// stripped.
if (keepGlobal === false) {
  const result = removeBlockFromChannel({ dryRun })
  if (result.ok === false) {
    warn(`global channel refused: ${result.reason}`)
  } else if (result.changed) {
    if (dryRun) {
      say(`[dry] would clean ${result.path} (${result.from})`)
    } else {
      removed.push(`${result.path} (${result.from})`)
    }
  } else {
    say(`[keep] global channel already clean: ${result.path}`)
  }
} else {
  say(`[keep] global channel left in place: ${globalRulesPath()}`)
}

/* ---------------------------------------------------------------- report */

say('')
if (removed.length === 0) {
  say('nothing to remove — the patch layer was not installed for this profile.')
} else {
  for (const path of removed) ok(`removed ${path}`)
}
if (newest !== null) {
  say('')
  say(`snapshot available : ${newest.dir}`)
  say('  (the snapshot is kept on disk; copy a file back from it if you need a prior hooks.json)')
}
say('')
say('Restart Antigravity so the plugin list is re-read.')

if (args['json-report'] !== undefined) {
  const file = writeReport({
    tool: 'restore',
    profile,
    removed,
    snapshot: newest?.dir ?? null,
    globalChannel: keepGlobal ? 'kept' : 'cleaned',
    bank: keepBank ? 'kept' : join(stateHome(), 'custom_input.txt'),
  }, typeof args['json-report'] === 'string' ? args['json-report'] : undefined)
  say(`JSON report: ${file}`)
}
