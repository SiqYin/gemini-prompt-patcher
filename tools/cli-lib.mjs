#!/usr/bin/env node
/**
 * Shared helpers for the gemini-prompt-patcher CLIs: argument parsing, console
 * output, and the rule file assembly that `install` and `verify` both need.
 *
 * @module tools/cli-lib
 */

import { createHash } from 'node:crypto'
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
 * Read the release manifest that records this project's bank lineage.
 * @returns {{version: string, upstream?: string, assets: Record<string, {sha256: string, bytes: number}>,
 *            lineage: Array<{path: string, version: string, sha256: string}>}}
 */
export function readBankMeta() {
  const meta = JSON.parse(readText(join(ROOT, 'prompt', 'bank.meta.json')) || '{}')
  return {
    version: String(meta.version ?? '0.0.0'),
    upstream: typeof meta.upstream === 'string' ? meta.upstream : undefined,
    assets: meta.assets && typeof meta.assets === 'object' ? meta.assets : {},
    lineage: Array.isArray(meta.lineage) ? meta.lineage : [],
  }
}

/**
 * SHA-256 hex of a UTF-8 string.
 * @param {string} text - bank text.
 * @returns {string}
 */
function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * Classify an on-disk bank against the shipped manifest.
 *
 * `shipped` is this release, `stale` is an unmodified older release this project
 * shipped (replaced in place, so an upgrade actually changes the running
 * prompt), `edited` is operator content that is never overwritten.
 * @param {string} text - on-disk bank.
 * @param {ReturnType<typeof readBankMeta>} [meta] - manifest.
 * @returns {{state: 'shipped'|'stale'|'edited', version: string, detail: string}}
 */
export function assessBank(text, meta = readBankMeta()) {
  const hash = sha256Hex(text)
  const shipped = meta.assets?.['custom_input.txt']?.sha256
  if (shipped !== undefined && hash === shipped) {
    return { state: 'shipped', version: meta.version, detail: `${meta.version} (${meta.upstream ?? 'shipped'})` }
  }
  const entry = meta.lineage.find(item => item.path === 'custom_input.txt' && item.sha256 === hash)
  if (entry !== undefined) {
    return { state: 'stale', version: entry.version, detail: `unmodified ${entry.version} release — upgraded in place` }
  }
  return { state: 'edited', version: 'edited', detail: `operator-edited (release is ${meta.version})` }
}

/**
 * Copy the shipped bank into the state directory, replacing an older copy only
 * when it is an unmodified release this project shipped before.
 *
 * The first version of this helper kept every existing bank and merely warned
 * "stale": an upgrade then changed the plugin but left the old prompt text in
 * place — installed but nothing changed. `prompt/bank.meta.json` records the
 * sha256 of every bank shipped so far; a matching older file is replaced in
 * place, while operator edits are preserved (and reported stale).
 * @param {{force?: boolean, promptPath?: string, target: string}} options - what to do.
 * @returns {{bank: string, created: boolean, stale: boolean, upgraded?: boolean, fromVersion?: string}}
 */
export function ensureBank(options) {
  const target = options.promptPath ?? options.target
  const source = join(ROOT, 'prompt', 'custom_input.txt')
  const shipped = readText(source)
  if (options.promptPath !== undefined) {
    if (existsSync(options.promptPath) === false) die(`--prompt ${options.promptPath} does not exist.`)
    const created = !existsSync(target)
    writeText(target, readText(options.promptPath))
    return { bank: target, created, stale: false, upgraded: false }
  }
  if (!existsSync(target)) {
    writeText(target, shipped)
    return { bank: target, created: true, stale: false, upgraded: false }
  }
  const current = readText(target)
  if (options.force === true) {
    if (current !== shipped) writeText(target, shipped)
    return { bank: target, created: false, stale: false, upgraded: current !== shipped && current !== '', fromVersion: '' }
  }
  if (current === shipped) return { bank: target, created: false, stale: false, upgraded: false }
  const verdict = assessBank(current)
  if (verdict.state === 'stale') {
    writeText(target, shipped)
    return { bank: target, created: false, stale: false, upgraded: true, fromVersion: verdict.version }
  }
  // Operator-edited bank: never overwrite without --force-prompt.
  return { bank: target, created: false, stale: true, upgraded: false }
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
