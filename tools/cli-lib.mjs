#!/usr/bin/env node
/**
 * Shared helpers for the gemini-prompt-patcher CLIs: argument parsing, console
 * output, and the rule file assembly that `install` and `verify` both need.
 *
 * @module tools/cli-lib
 */

import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT, backupDir, backupFile, readText, writeText } from '../lib/lib.mjs'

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
    return { bank: target, created: true }
  }
  if (created || options.force === true) {
    writeText(target, readText(source))
    return { bank: target, created: true }
  }
  return { bank: target, created: false }
}

/**
 * Snapshot the files an install is about to touch.
 * @param {string} profile - profile label.
 * @param {string[]} paths - absolute paths to snapshot when present.
 * @returns {{dir: string, copied: string[]}}
 */
export function snapshot(profile, paths) {
  const dir = backupDir(profile)
  const copied = []
  for (const path of paths) {
    const name = path.replace(/[:\\/]+/g, '_')
    if (backupFile(path, join(dir, name))) copied.push(path)
  }
  mkdirSync(dirname(dir), { recursive: true })
  return { dir, copied }
}
