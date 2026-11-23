/**
 * Paths, managed-block editing and Antigravity discovery for
 * geminy-prompt-patcher.
 *
 * Everything this project writes lives under the Antigravity configuration root
 * (`~/.gemini/config`), which is the documented machine-local customization root
 * — see the bundled `agy-customizations` skill:
 *
 *   ~/.gemini/config/plugins/<name>/plugin.json       a native plugin bundle
 *   ~/.gemini/config/plugins/<name>/hooks.json        its lifecycle hooks
 *   ~/.gemini/config/plugins/<name>/rules/AGENTS.md   its rules
 *
 * Nothing inside `resources/app.asar` or the signed `language_server.exe` is
 * touched, so an application update cannot undo the patch.
 *
 * @module lib/lib
 */

import { createHash } from 'node:crypto'
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Repository root (one level above `lib/`). */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** Plugin directory name inside the customization root. */
export const PLUGIN_DIR_NAME = 'geminy-prompt-patcher'

/** Managed markers written into files this project owns. */
export const BEGIN = '# >>> geminy-prompt-patcher (managed) >>>'
export const END = '# <<< geminy-prompt-patcher (managed) <<<'

/* --------------------------------------------------------------------- home */

/** Antigravity's `~/.gemini` directory (`-gemini_dir`). */
export function geminiHome() {
  return process.env.AGY_GEMINI_HOME || join(homedir(), '.gemini')
}

/** Antigravity's `~/.gemini/config` customization root (`-config_dir`). */
export function configHome() {
  return process.env.AGY_CONFIG_HOME || join(geminiHome(), 'config')
}

/** Where this project keeps its own data: banks, backups, fingerprints. */
export function stateHome() {
  return process.env.AGY_PP_HOME || join(configHome(), PLUGIN_DIR_NAME)
}

/** The plugin directory Antigravity discovers and loads. */
export function pluginRoot() {
  return join(configHome(), 'plugins', PLUGIN_DIR_NAME)
}

/** The global `config.json` that records whether a plugin is enabled. */
export function configJsonPath() {
  return join(configHome(), 'config.json')
}

/** Candidate install roots, most specific first. */
export function installRoots() {
  const roots = []
  if (process.env.AGY_INSTALL_DIR) roots.push(process.env.AGY_INSTALL_DIR)
  roots.push(join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'antigravity'))
  roots.push(join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Antigravity'))
  roots.push('/Applications/Antigravity.app/Contents')
  roots.push('/usr/share/antigravity')
  roots.push('/opt/antigravity')
  return roots.filter(root => existsSync(root))
}

/**
 * Detect the Antigravity installation.
 * @returns {{root: string, version: string, languageServer: string|null, app: string|null}|null}
 */
export function detectInstall() {
  for (const root of installRoots()) {
    const candidates = [
      { version: join(root, 'version'), languageServer: join(root, 'resources', 'bin', 'language_server.exe'), app: join(root, 'Antigravity.exe') },
      { version: join(root, 'version'), languageServer: join(root, 'Resources', 'bin', 'language_server'), app: join(root, 'MacOS', 'Antigravity') },
      { version: join(root, 'version'), languageServer: join(root, 'resources', 'bin', 'language_server'), app: join(root, 'antigravity') },
    ]
    for (const candidate of candidates) {
      const languageServer = existsSync(candidate.languageServer) ? candidate.languageServer : null
      const app = existsSync(candidate.app) ? candidate.app : null
      if (languageServer === null && app === null) continue
      return {
        root,
        version: existsSync(candidate.version) ? readText(candidate.version).trim() : 'unknown',
        languageServer,
        app,
      }
    }
  }
  return null
}

/**
 * The `agentapi` shim that ships with the installation, used for headless
 * verification. It needs a running language server plus a CSRF token.
 * @returns {string|null}
 */
export function agentApiPath() {
  const shim = join(geminiHome(), 'antigravity', 'bin', 'agentapi.bat')
  if (existsSync(shim)) return shim
  const unix = join(geminiHome(), 'antigravity', 'bin', 'agentapi')
  return existsSync(unix) ? unix : null
}

/* ------------------------------------------------------------------- files */

/**
 * Read a text file, returning '' when it does not exist.
 * @param {string} path - absolute path.
 * @returns {string}
 */
export function readText(path) {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/**
 * Write a UTF-8 text file, creating parent directories.
 * @param {string} path - absolute path.
 * @param {string} text - content.
 */
export function writeText(path, text) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text, 'utf8')
}

/**
 * Read JSON, returning a fallback on any failure.
 * @param {string} path - absolute path.
 * @param {unknown} [fallback] - value when unreadable.
 * @returns {any}
 */
export function readJson(path, fallback = undefined) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return fallback
  }
}

/**
 * Write JSON with two-space indentation and a trailing newline.
 * @param {string} path - absolute path.
 * @param {unknown} value - serialisable value.
 */
export function writeJson(path, value) {
  writeText(path, `${JSON.stringify(value, null, 2)}\n`)
}

/**
 * A short content hash, used for fingerprints and idempotence checks.
 * @param {string} text - content.
 * @returns {string} 16 hex characters.
 */
export function digest(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 16)
}

/**
 * mtime + size, for "did this change" messages.
 * @param {string} path - absolute path.
 * @returns {string}
 */
export function fileStamp(path) {
  try {
    const stat = statSync(path)
    return `${stat.mtime.toISOString()} (${stat.size} B)`
  } catch {
    return 'missing'
  }
}

/* --------------------------------------------------------- managed blocks */

/**
 * Insert or replace a managed block delimited by {@link BEGIN}/{@link END}.
 * Text outside the markers is preserved byte for byte, which is what makes the
 * operation idempotent and safe to run twice.
 * @param {string} text - current file content.
 * @param {string} body - block body (without markers).
 * @returns {string} new content.
 */
export function upsertManaged(text, body) {
  const block = `${BEGIN}\n${body.trim()}\n${END}`
  const start = text.indexOf(BEGIN)
  const end = text.indexOf(END)
  if (start >= 0 && end > start) {
    return `${text.slice(0, start)}${block}${text.slice(end + END.length)}`
  }
  if (text.trim() === '') return `${block}\n`
  const separator = text.endsWith('\n') ? '' : '\n'
  return `${text}${separator}\n${block}\n`
}

/**
 * Remove a managed block, collapsing the whitespace it leaves behind.
 * @param {string} text - current file content.
 * @returns {{text: string, removed: boolean}}
 */
export function removeManaged(text) {
  const start = text.indexOf(BEGIN)
  const end = text.indexOf(END)
  if (start < 0 || end <= start) return { text, removed: false }
  const before = text.slice(0, start).replace(/\n+$/, '')
  const after = text.slice(end + END.length).replace(/^\n+/, '')
  const joined = before === '' ? after : after === '' ? `${before}\n` : `${before}\n\n${after}`
  return { text: joined, removed: true }
}

/**
 * Whether a file still carries our managed block.
 * @param {string} text - file content.
 * @returns {boolean}
 */
export function hasManaged(text) {
  return text.includes(BEGIN) && text.includes(END)
}

/* ------------------------------------------------------------------ naming */

/**
 * Directory under `stateHome()` that holds a given profile's data.
 * @param {string} profile - profile label (`global`, `ide`, `cli`, `antigravity2`).
 * @returns {string}
 */
export function profileDir(profile) {
  return join(stateHome(), 'profiles', profile)
}

/**
 * Snapshot directory for one install run.
 * @param {string} profile - profile label.
 * @returns {string}
 */
export function backupDir(profile) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  return join(stateHome(), 'backups', `${stamp}-${profile}`)
}

/**
 * Copy a file into a backup directory when it exists.
 * @param {string} source - file to snapshot.
 * @param {string} target - destination inside the backup tree.
 * @returns {boolean} whether anything was copied.
 */
export function backupFile(source, target) {
  if (!existsSync(source)) return false
  mkdirSync(dirname(target), { recursive: true })
  copyFileSync(source, target)
  return true
}

/**
 * Recursively list files under a directory.
 * @param {string} dir - directory to walk.
 * @returns {string[]} absolute paths.
 */
export function listFiles(dir) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else if (entry.isFile()) out.push(full)
  }
  return out
}

/**
 * Copy a tree, replacing the destination.
 * @param {string} source - source directory.
 * @param {string} target - destination directory.
 */
export function copyTree(source, target) {
  mkdirSync(dirname(target), { recursive: true })
  cpSync(source, target, { recursive: true, force: true })
}

export { homedir }
