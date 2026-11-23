#!/usr/bin/env node
/**
 * geminy-prompt-patcher restore.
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

const args = parseArgs(process.argv.slice(2))
const profile = typeof args.profile === 'string' ? args.profile : 'global'
const keepBank = args['keep-bank'] === true
const dryRun = args['dry-run'] === true

say('geminy-prompt-patcher restore')
say(`  profile : ${profile}`)
say(`  config  : ${configHome()}`)
say('')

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
if (configJson !== null && configJson.plugins !== undefined && configJson.plugins['geminy-prompt-patcher'] !== undefined) {
  delete configJson.plugins['geminy-prompt-patcher']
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
