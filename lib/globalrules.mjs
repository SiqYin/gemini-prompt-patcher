/**
 * The global plaintext rule channel: `~/.gemini/config/AGENTS.md`.
 *
 * Antigravity resolves this file as a `user_global` memory — verified against a
 * live server, which returns it from `GetAllRules` with
 * `source: CORTEX_MEMORY_SOURCE_USER` and `scope: {globalScope:{}}`. Unlike the
 * plugin `rules/` directory, this channel does not depend on plugin discovery at
 * all, so it is the fallback that keeps working if the bundle is disabled.
 *
 * The injector's rules, borrowed from the upstream project because they are the
 * right ones:
 *
 *   * **incremental, never replace** — the user's own prose is preserved byte for
 *     byte above the block; only the block itself is ever rewritten.
 *   * **idempotent** — injecting the same payload twice yields identical bytes.
 *   * **first write is backed up permanently** — a later re-inject must not
 *     overwrite the snapshot of the user's original file.
 *   * **encoding is never guessed** — a file that is not valid UTF-8 is refused
 *     rather than silently transcoded, and a BOM / CRLF line endings are carried
 *     through untouched.
 *   * **budget is enforced before writing** — a rule set that would be silently
 *     dropped by the server is worse than a hard error here.
 *
 * @module lib/globalrules
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { digest, configHome } from './lib.mjs'

/** Marker pair delimiting the managed block. */
export const BEGIN = '<!-- geminy-prompt-patcher:block begin -->'
export const END = '<!-- geminy-prompt-patcher:block end -->'

/** Matches an existing managed block, tolerant of surrounding whitespace. */
const BLOCK_RE = /<!--\s*geminy-prompt-patcher:block begin[\s\S]*?geminy-prompt-patcher:block end\s*-->/

/**
 * Budget limits, measured from the shipping `language_server.exe`.
 *
 * The server caps a single rule file at 24,000 bytes and the whole always-on
 * rule set at ~20,000 tokens; over-budget rules are demoted or dropped without
 * an error the user can see. Both constants were confirmed present in the 2.34.0
 * binary as `mov ecx,24000` / `mov *,20000` immediates, matching the upstream
 * project's finding on 2.29.0.
 */
export const MAX_FILE_BYTES = 24_000
export const MAX_RULE_TOKENS = 20_000

/** Deliberately pessimistic for mixed English / CJK text. */
const BYTES_PER_TOKEN = 4

/** The `user_global` channel this module owns. */
export function globalRulesPath() {
  return join(configHome(), 'AGENTS.md')
}

/** The permanent snapshot of the file as it was before the first injection. */
export function globalRulesBackupPath() {
  return `${globalRulesPath()}.geminybak`
}

/**
 * Estimate a token count the way the budget gate needs it: bytes / 4, rounded
 * up. This is not a tokenizer; it is a bound that errs toward refusing.
 * @param {string} text - rule text.
 * @returns {number}
 */
export function estimateTokens(text) {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / BYTES_PER_TOKEN)
}

/**
 * Check one candidate file body against both budgets.
 * @param {string} text - the full file content that would be written.
 * @param {number} [prefixBytes] - bytes counted separately against the token
 *   budget (for example the plugin `rules/AGENTS.md` already on disk).
 * @returns {{ok: boolean, bytes: number, tokens: number, reason: string}}
 */
export function checkBudget(text, prefixBytes = 0) {
  const bytes = Buffer.byteLength(text, 'utf8')
  const tokens = estimateTokens(text) + Math.ceil(prefixBytes / BYTES_PER_TOKEN)
  if (bytes > MAX_FILE_BYTES) {
    return {
      ok: false, bytes, tokens,
      reason: `${bytes} B exceeds the ${MAX_FILE_BYTES} B per-file limit by ${bytes - MAX_FILE_BYTES} B — the server would truncate this file`,
    }
  }
  if (tokens > MAX_RULE_TOKENS) {
    return {
      ok: false, bytes, tokens,
      reason: `~${tokens} tokens exceeds the ~${MAX_RULE_TOKENS} token rule-set budget — over-budget rules are dropped silently, so this is refused instead`,
    }
  }
  return { ok: true, bytes, tokens, reason: '' }
}

/**
 * Read a file while preserving everything the writer must put back: BOM, CRLF
 * style, and exact byte length. A file that is not valid UTF-8 raises instead of
 * being mangled.
 * @param {string} path - absolute path.
 * @returns {{text: string, bom: boolean, crlf: boolean, bytes: number}}
 */
export function readPreservingEncoding(path) {
  const raw = readFileSync(path)
  const bom = raw.length >= 3 && raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF
  const body = bom ? raw.subarray(3) : raw
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    throw new Error(`${path} is not valid UTF-8 — refusing to rewrite it`)
  }
  return { text, bom, crlf: text.includes('\r\n'), bytes: raw.length }
}

/**
 * Compose the new file body: the user's original prose, then the managed block.
 * Whatever block was there before is removed first so repeated runs converge.
 * @param {string} original - current file text.
 * @param {string} block - the text to install inside the markers.
 * @returns {{text: string, replaced: boolean}}
 */
export function composeWithBlock(original, block) {
  const replaced = BLOCK_RE.test(original)
  const stripped = original.replace(BLOCK_RE, '').replace(/\s+$/, '')
  const body = `${BEGIN}\n${block.trim()}\n${END}`
  const text = stripped === '' ? `${body}\n` : `${stripped}\n\n${body}\n`
  return { text, replaced }
}

/**
 * Remove the managed block, restoring the file to the user's own prose.
 * @param {string} original - current file text.
 * @returns {{text: string, removed: boolean}}
 */
export function removeBlock(original) {
  if (!BLOCK_RE.test(original)) return { text: original, removed: false }
  const text = original.replace(BLOCK_RE, '').replace(/\s+$/, '')
  return { text: text === '' ? '' : `${text}\n`, removed: true }
}

/**
 * Whether a file currently carries the managed block.
 * @param {string} text - file text.
 * @returns {boolean}
 */
export function hasBlock(text) {
  return BLOCK_RE.test(text)
}

/**
 * Describe the channel without writing anything, for `status` output.
 * @returns {{path: string, exists: boolean, bytes: number, injected: boolean, backedUp: boolean, budget: ReturnType<typeof checkBudget>|null}}
 */
export function inspectChannel() {
  const path = globalRulesPath()
  const backup = globalRulesBackupPath()
  if (!existsSync(path)) {
    return { path, exists: false, bytes: 0, injected: false, backedUp: existsSync(backup), budget: null }
  }
  const raw = readFileSync(path, 'utf8')
  return {
    path,
    exists: true,
    bytes: statSync(path).size,
    injected: hasBlock(raw),
    backedUp: existsSync(backup),
    budget: checkBudget(raw),
  }
}

/**
 * Install the block into the global channel.
 *
 * The first successful write snapshots the pre-existing file to
 * `AGENTS.md.geminybak` and never touches that snapshot again — that snapshot is
 * the only copy of the user's original rules if they later want them back.
 *
 * @param {string} block - rule text to install.
 * @param {{dryRun?: boolean, prefixBytes?: number}} [options] - run options.
 * @returns {{ok: boolean, changed: boolean, created: boolean, path: string, backup: string|null, budget: ReturnType<typeof checkBudget>, reason: string}}
 */
export function injectBlock(block, options = {}) {
  const path = globalRulesPath()
  const backup = globalRulesBackupPath()
  const dryRun = options.dryRun === true
  const created = !existsSync(path)

  let original = ''
  let bom = false
  let crlf = false
  if (!created) {
    try {
      const read = readPreservingEncoding(path)
      original = read.text
      bom = read.bom
      crlf = read.crlf
    } catch (error) {
      return {
        ok: false, changed: false, created, path, backup: null,
        budget: checkBudget(''), reason: String(error.message ?? error),
      }
    }
  }

  // Compose in LF space, then put the file's own line ending back. Composing
  // directly in CRLF space would leave the appended block with mixed endings,
  // and composing after conversion would rewrite the user's own line endings.
  const lfOriginal = crlf ? original.replace(/\r\n/g, '\n') : original
  const composed = composeWithBlock(lfOriginal, block)
  const text = crlf ? composed.text.replace(/\n/g, '\r\n') : composed.text
  const budget = checkBudget(text, options.prefixBytes ?? 0)
  if (!budget.ok) {
    return { ok: false, changed: false, created, path, backup: null, budget, reason: budget.reason }
  }
  if (text === original) {
    return { ok: true, changed: false, created, path, backup: existsSync(backup) ? backup : null, budget, reason: 'already up to date' }
  }

  if (dryRun) {
    return { ok: true, changed: false, created, path, backup: existsSync(backup) ? backup : null, budget, reason: 'dry run — not written' }
  }

  // Snapshot before the first write only. Overwriting it on a later run would
  // destroy the user's original rules forever.
  //
  // The snapshot records *intent as well as content*: a file that held nothing
  // but our own block (or did not exist) is recorded as zero bytes, which
  // `removeBlockFromChannel` reads as "this file should not exist afterwards".
  // Copying the pre-write bytes verbatim would instead record an empty file and
  // a later restore would recreate it.
  let saved = null
  if (!created && !existsSync(backup)) {
    mkdirSync(dirname(backup), { recursive: true })
    const userProse = lfOriginal
      .replace(BLOCK_RE, '')
      .replace(/<!--\s*geminy-prompt-patcher:block begin[\s\S]*?block end\s*-->/g, '')
      .trim()
    if (userProse === '') writeFileSync(backup, '')
    else copyFileSync(path, backup)
    saved = backup
  }

  mkdirSync(dirname(path), { recursive: true })
  const payload = bom ? Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(text, 'utf8')]) : Buffer.from(text, 'utf8')
  writeFileSync(path, payload)

  return { ok: true, changed: true, created, path, backup: saved ?? (existsSync(backup) ? backup : null), budget, reason: 'written' }
}

/**
 * Remove the managed block from the global channel.
 *
 * When a permanent snapshot exists the whole file is restored from it byte for
 * byte, because that is the only way to guarantee the user's original file comes
 * back exactly — block removal alone cannot restore trailing whitespace.
 *
 * @param {{dryRun?: boolean, restoreBackup?: boolean}} [options] - run options.
 * @returns {{ok: boolean, changed: boolean, path: string, from: string, reason: string}}
 */
export function removeBlockFromChannel(options = {}) {
  const path = globalRulesPath()
  const backup = globalRulesBackupPath()
  const dryRun = options.dryRun === true

  if (!existsSync(path)) {
    return { ok: true, changed: false, path, from: 'nothing to do', reason: 'channel file does not exist' }
  }

  const useBackup = options.restoreBackup !== false && existsSync(backup)
  if (useBackup) {
    const snapshot = readFileSync(backup)
    // A zero-length snapshot means the file did not exist before install: the
    // snapshot was taken of an empty file, or of a file that held only our own
    // block. Writing zero bytes back would leave an empty rule file for the
    // server to load, so the file is removed instead.
    if (snapshot.length === 0) {
      if (!dryRun) rmSync(path, { force: true })
      return {
        ok: true, changed: true, path,
        from: 'empty permanent snapshot (file did not exist before install)',
        reason: dryRun ? 'dry run — would delete' : 'removed',
      }
    }
    if (!dryRun) copyFileSync(backup, path)
    return {
      ok: true, changed: true, path,
      from: `permanent snapshot (${snapshot.length} B, sha256 ${createHash('sha256').update(snapshot).digest('hex').slice(0, 16)})`,
      reason: dryRun ? 'dry run — not written' : 'restored',
    }
  }

  let read
  try {
    read = readPreservingEncoding(path)
  } catch (error) {
    return { ok: false, changed: false, path, from: 'refused', reason: String(error.message ?? error) }
  }
  const stripped = removeBlock(read.text)
  if (!stripped.removed) {
    return { ok: true, changed: false, path, from: 'no block present', reason: 'nothing to remove' }
  }

  // When the channel holds nothing but our block and there is no snapshot, the
  // file did not exist before the install — deleting it restores the machine to
  // its prior state instead of leaving an empty file behind for the server to
  // load as a blank rule.
  if (stripped.text.trim() === '') {
    if (!dryRun) rmSync(path, { force: true })
    return {
      ok: true, changed: true, path,
      from: 'created by install, now empty',
      reason: dryRun ? 'dry run — would delete' : 'removed',
    }
  }

  const text = read.crlf ? stripped.text.replace(/\n/g, '\r\n') : stripped.text
  if (!dryRun) {
    const payload = read.bom ? Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(text, 'utf8')]) : Buffer.from(text, 'utf8')
    writeFileSync(path, payload)
  }
  return { ok: true, changed: true, path, from: 'block stripped', reason: dryRun ? 'dry run — not written' : 'written' }
}

export { digest }
