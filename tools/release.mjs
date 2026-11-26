#!/usr/bin/env node
/**
 * gemini-prompt-patcher release packager.
 *
 *   node tools/release.mjs [--dir-only] [--out <dir>]
 *
 * Two gates, same as the sibling projects: a whitelist (local state, backups,
 * reports, `dist/` and `.git` never enter the package) and a content gate (no
 * home directory, no absolute user path, no checkout path; batch files must be
 * CRLF and either ASCII or GBK; `.command` must be LF with a shebang). A package
 * that fails either gate is refused rather than shipped.
 *
 * Output: `dist/gemini-prompt-patcher-v<version>-<date>/`, a zip beside it, and
 * `release-manifest.json` with sha256 per file.
 *
 * @module tools/release
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import { ROOT, readJson, sha256Hex, zipStore } from '../lib/lib.mjs'
import { die, ok, parseArgs, say } from './cli-lib.mjs'
import { timestamp } from './report.mjs'

/** Directories copied wholesale when present. */
const DIRS = ['lib', 'hook', 'plugin', 'prompt', 'tools', 'tests', 'docs']

/** Individual files that ship. */
const FILES = [
  'package.json', 'index.js',
  'README.md', 'README.zh-CN.md', 'README.zh-TW.md', 'README.ja.md',
  'ATTRIBUTION.md', 'CHANGELOG.md', 'LICENSE',
  'install.bat', 'restore.bat', 'verify.bat', 'diagnose.bat', 'scan.bat', 'matrix.bat', 'menu.bat',
  'install.command', 'restore.command', 'verify.command', 'diagnose.command', 'menu.command',
]

/** Never copied, anywhere in the tree. */
const DENY = [
  /(^|\/)\.git(\/|$)/,
  /(^|\/)node_modules(\/|$)/,
  /(^|\/)dist(\/|$)/,
  /(^|\/)backups(\/|$)/,
  /(^|\/)reports(\/|$)/,
  /(^|\/)tmp(\/|$)/,
  /(^|\/)__pycache__(\/|$)/,
  /state\.json$/,
  /last-install\.json$/,
  /hook\.log$/,
  /\.(zip|log|tmp|bak)$/,
  /\.DS_Store$/,
]

/**
 * Collect the release file list.
 * @returns {Array<{abs: string, rel: string}>}
 */
export function collect() {
  /** @type {Array<{abs: string, rel: string}>} */
  const out = []
  for (const file of FILES) {
    const abs = join(ROOT, file)
    if (existsSync(abs)) out.push({ abs, rel: file.replace(/\\/g, '/') })
  }
  for (const dir of DIRS) {
    const abs = join(ROOT, dir)
    if (existsSync(abs)) walk(abs, out)
  }
  return out.filter(item => DENY.every(pattern => pattern.test(item.rel) === false))
}

/**
 * Depth-first walk keeping relative paths.
 * @param {string} dir - directory to enter.
 * @param {Array<{abs: string, rel: string}>} out - accumulator.
 */
function walk(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name)
    if (entry.isDirectory()) {
      walk(abs, out)
      continue
    }
    out.push({ abs, rel: relative(ROOT, abs).replace(/\\/g, '/') })
  }
}

/**
 * Content gate.
 * @param {Array<{abs: string, rel: string}>} files - release files.
 * @returns {string[]} violations.
 */
export function audit(files) {
  const problems = []
  const patterns = [
    [new RegExp(asPattern(homedir()), 'i'), 'contains the author home directory'],
    [/[A-Za-z]:\\Users\\(?!Public)[^\\\s"']+/i, 'contains an absolute path under a user profile'],
    [/(?<![\w.])Users\/(?!Shared|Public)[A-Za-z0-9._-]+\//, 'contains an absolute macOS user path'],
    [new RegExp(asPattern(ROOT), 'i'), 'contains this checkout path'],
  ]
  for (const file of files) {
    if (/\.(png|jpg|jpeg|ico|zip|gz|woff2?)$/i.test(file.rel)) continue
    const buffer = readFileSync(file.abs)
    if (buffer.length > 4 * 1024 * 1024) continue
    const utf8 = decode(buffer, 'utf-8')
    const text = utf8 ?? buffer.toString('latin1')
    for (const [pattern, reason] of patterns) {
      const hit = pattern.exec(text)
      if (hit !== null) problems.push(`${file.rel}: ${reason} → ${String(hit[0]).slice(0, 80)}`)
    }
    if (/\.bat$/i.test(file.rel)) {
      if (text.includes('\r\n') === false) problems.push(`${file.rel}: batch file is not CRLF`)
      if (utf8 === null && decode(buffer, 'gbk') === null) problems.push(`${file.rel}: batch file is neither UTF-8 nor GBK`)
      if (utf8 !== null && /[^\x00-\x7F]/.test(text) && /chcp\s+65001/i.test(text) === false) {
        problems.push(`${file.rel}: UTF-8 with non-ASCII text and no "chcp 65001"`)
      }
      if (utf8 === null && /chcp\s+65001/i.test(text)) {
        problems.push(`${file.rel}: GBK-encoded batch that switches the console to 65001`)
      }
    }
    if (/\.command$/i.test(file.rel)) {
      if (text.startsWith('#!') === false) problems.push(`${file.rel}: missing shebang`)
      if (text.includes('\r\n')) problems.push(`${file.rel}: .command must use LF, not CRLF`)
    }
  }
  return problems
}

/**
 * Strict decode, or null.
 * @param {Buffer} buffer - payload.
 * @param {string} encoding - encoding to try.
 * @returns {string|null}
 */
function decode(buffer, encoding) {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(buffer)
  } catch {
    return null
  }
}

/**
 * Turn a path into a separator-agnostic regex source.
 * @param {string} value - path.
 * @returns {string}
 */
function asPattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\\/g, '[\\\\/]')
}

/** CLI entry point. */
export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv)
  const pkg = readJson(join(ROOT, 'package.json'), {}) ?? {}
  const version = String(pkg.version ?? '0.0.0')
  const stamp = timestamp().slice(0, 8)
  const distRoot = typeof args.out === 'string' ? resolve(args.out) : join(ROOT, 'dist')
  const folder = `gemini-prompt-patcher-v${version}-${stamp}`
  const stage = join(distRoot, folder)

  const files = collect()
  if (files.length === 0) die('nothing to package — the whitelist matched no files.')

  say(`gemini-prompt-patcher release ${version}`)
  say(`  files : ${files.length}`)
  say('')

  const problems = audit(files)
  if (problems.length > 0) {
    for (const problem of problems) say(`[FAIL] ${problem}`)
    say('')
    say('[FAIL] content gate refused the package — fix the lines above and re-run.')
    process.exitCode = 1
    return 1
  }
  ok('content gate: no machine paths; batch and launcher encodings are consistent')

  for (const file of files) {
    const target = join(stage, file.rel)
    mkdirSync(join(target, '..'), { recursive: true })
    writeFileSync(target, readFileSync(file.abs))
  }

  /** @type {Array<{path: string, bytes: number, sha256: string}>} */
  const manifestFiles = files.map(file => {
    const buffer = readFileSync(file.abs)
    return { path: file.rel, bytes: buffer.length, sha256: sha256Hex(buffer) }
  })
  const manifest = {
    name: pkg.name,
    version,
    builtAt: new Date().toISOString(),
    node: process.version,
    files: manifestFiles,
    totalBytes: manifestFiles.reduce((sum, item) => sum + item.bytes, 0),
  }
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`
  writeFileSync(join(stage, 'release-manifest.json'), manifestText)
  ok(`staged  ${stage}`)

  if (args['dir-only'] !== true) {
    const zipFile = join(distRoot, `${folder}.zip`)
    const entries = manifestFiles.map(file => ({
      path: `${folder}/${file.path}`,
      data: readFileSync(join(ROOT, file.path)),
      mtime: statSync(join(ROOT, file.path)).mtime,
    }))
    entries.push({ path: `${folder}/release-manifest.json`, data: Buffer.from(manifestText), mtime: new Date() })
    const written = zipStore(entries, zipFile)
    ok(`packed  ${zipFile}  (${(written.bytes / 1024).toFixed(1)} KB, ${written.entries} entries)`)
    say(`       sha256 ${sha256Hex(readFileSync(zipFile))}`)
  }

  say('')
  say(`next: upload ${basename(stage)}${args['dir-only'] === true ? '' : '.zip'} as the release asset`)
  process.exitCode = 0
  return 0
}

const invoked = process.argv[1]?.replace(/\\/g, '/').toLowerCase().endsWith('/tools/release.mjs')
if (invoked) main()
