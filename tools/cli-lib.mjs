#!/usr/bin/env node
/**
 * Shared helpers for the gemini-prompt-patcher CLIs: argument parsing, console
 * output, and the rule file assembly that `install` and `verify` both need.
 *
 * @module tools/cli-lib
 */

import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT, backupDir, backupFile, pristineBackup, readText, writeJson, writeText } from '../lib/lib.mjs'

/**
 * Parse `--key value` / `--flag` pairs.
 * @param {string[]} argv - arguments after the script name.
 * @returns {Record<string, string|boolean>}
 */
export function parseArgs(argv) {
  /** @type {Record<string, string|boolean>} */
  const out = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      out[key] = true
    } else {
      out[key] = next
      index += 1
    }
  }
  return out
}

export const say = (message = '') => process.stdout.write(`${message}\n`)
export const ok = (message) => say(`[ok]   ${message}`)
export const warn = (message) => say(`[warn] ${message}`)
export const fail = (message) => say(`[fail] ${message}`)

/**
 * Print an error and exit non-zero.
 * @param {string} message - reason.
 * @returns {never}
 */
export function die(message) {
  process.stderr.write(`\n[fail] ${message}\n`)
  process.exit(1)
}

/**
 * Copy the shipped bank into the state directory unless one is already there.
 * An existing bank is never overwritten without `--force-prompt`, because it is
 * the file the user is expected to edit.
 * @param {{force?: boolean, promptPath?: string, target: string}} options - what to do.
 * @returns {{bank: string, created: boolean}}
 */
export function ensureBank(options) {
  const target = options.promptPath ?? options.target
  const source = join(ROOT, 'prompt', 'custom_input.txt')
  const created = !existsSync(target)
  if (options.promptPath !== undefined) {
    if (existsSync(options.promptPath) === false) die(`--prompt ${options.promptPath} does not exist.`)
    writeText(target, readText(options.promptPath))
    return { bank: target, created: true, stale: false }
  }
  if (created || options.force === true) {
    writeText(target, readText(source))
    return { bank: target, created, stale: false }
  }
  // An existing bank is operator content and is never overwritten in place, but
  // "kept" must not read as "current": a release that changes the bank would
  // otherwise upgrade the plugin and leave the old text running, which is the
  // one failure this project cannot detect from the inside.
  const stale = readText(target) !== readText(source)
  return { bank: target, created: false, stale }
}

/**
 * Snapshot the files an install is about to touch — **once per profile**.
 *
 * The first snapshot is the only one worth keeping. A second install would
 * otherwise archive a plugin tree and an `AGENTS.md` that already carry the
 * patch, and that snapshot would later be indistinguishable from an original.
 * A snapshot taken while the patch was present is written anyway (it documents
 * the state) but marked `pristine: false`, and `restore` never replays it.
 * @param {string} profile - profile label.
 * @param {string[]} paths - absolute paths to snapshot when present.
 * @param {{patchedHint?: boolean, dryRun?: boolean}} [options] - whether a previous install exists.
 * @returns {{dir: string, copied: string[], reused: boolean, pristine: boolean}}
 */
export function snapshot(profile, paths, options = {}) {
  const existing = pristineBackup(profile)
  if (existing !== null) return { dir: existing, copied: [], reused: true, pristine: true }
  const dir = backupDir(profile)
  const copied = []
  for (const path of paths) {
    const name = path.replace(/[:\\/]+/g, '_')
    if (backupFile(path, join(dir, name))) copied.push(path)
  }
  mkdirSync(dirname(dir), { recursive: true })
  const pristine = options.patchedHint !== true
  if (options.dryRun !== true) {
    writeJson(join(dir, 'manifest.json'), {
      at: new Date().toISOString(),
      profile,
      pristine,
      files: copied.map(path => path.replace(/[:\\/]+/g, '_')),
      note: pristine
        ? 'state before the first install'
        : 'the patch was already present — this snapshot is NOT an original',
    })
  }
  return { dir, copied, reused: false, pristine }
}
