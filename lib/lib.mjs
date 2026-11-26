/**
 * Paths, managed-block editing and Antigravity discovery for
 * gemini-prompt-patcher.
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
export const PLUGIN_DIR_NAME = 'gemini-prompt-patcher'

/** Managed markers written into files this project owns. */
export const BEGIN = '# >>> gemini-prompt-patcher (managed) >>>'
export const END = '# <<< gemini-prompt-patcher (managed) <<<'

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
 * Collapse duplicate managed blocks, keeping the last one.
 *
 * `upsertManaged` replaces the first block it finds, so a file that somehow
 * accumulated two would keep the stale second one forever. Two blocks with the
 * same markers are always a bug — an interrupted edit or a hand-merged restore.
 * @param {string} text - file content.
 * @returns {{text: string, removed: number}}
 */
export function dedupeManaged(text) {
  const begins = text.split(BEGIN).length - 1
  if (begins <= 1) return { text, removed: 0 }
  const lines = text.split('\n')
  /** @type {string[]} */
  const out = []
  let inside = false
  let kept = 0
  /** @type {string[]} */
  let buffer = []
  for (const line of lines) {
    if (line.trim() === BEGIN) {
      inside = true
      buffer = [line]
      continue
    }
    if (inside) {
      buffer.push(line)
      if (line.trim() === END) {
        inside = false
        kept += 1
        if (kept === begins) out.push(...buffer)
        buffer = []
      }
      continue
    }
    out.push(line)
  }
  return { text: out.join('\n'), removed: begins - 1 }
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

/* ------------------------------------------------------------- timelines */

/**
 * Files whose mtime decides whether a running Antigravity can possibly be using
 * the current patch.
 *
 * `content` changes what the model reads; `config` only takes effect at the next
 * client start (or is rewritten by the client itself) and so must not be read as
 * "the patch is newer than the process".
 * @returns {Array<{label: string, path: string, mtimeMs: number, kind: 'content'|'config'}>}
 */
export function artifactTimes() {
  /** @type {Array<[string, string, 'content'|'config']>} */
  const pairs = [
    ['prompt bank', join(stateHome(), 'custom_input.txt'), 'content'],
    ['plugin rules', join(pluginRoot(), 'rules', 'AGENTS.md'), 'content'],
    ['global rules', join(configHome(), 'AGENTS.md'), 'content'],
    ['plugin entry', join(pluginRoot(), 'index.js'), 'content'],
    ['hooks.json', join(pluginRoot(), 'hooks.json'), 'config'],
    ['plugin.json', join(pluginRoot(), 'plugin.json'), 'config'],
  ]
  /** @type {Array<{label: string, path: string, mtimeMs: number, kind: 'content'|'config'}>} */
  const out = []
  for (const [label, path, kind] of pairs) {
    try {
      out.push({ label, path, kind, mtimeMs: statSync(path).mtimeMs })
    } catch { /* absent */ }
  }
  return out
}

/**
 * The newest content artifact — the moment what the model reads last changed.
 * @returns {{label: string, path: string, mtimeMs: number, kind: string}|null}
 */
export function latestArtifact() {
  const list = artifactTimes().filter(item => item.kind === 'content')
  if (list.length === 0) return null
  return list.reduce((newest, item) => (item.mtimeMs > newest.mtimeMs ? item : newest))
}

/**
 * The last line of the dispatcher's own log, i.e. the last time Antigravity
 * actually fired a hook. This is the host's equivalent of a session transcript:
 * it answers "did the client run the patch after it was written?".
 *
 * Lines written by `verify`'s offline replay carry a `(replay)` suffix and are
 * skipped: a replay proves the contract, not that the client read the bank.
 * @param {{includeReplay?: boolean}} [options] - count replay lines too.
 * @returns {{at: number, event: string, bytes: number, line: string, replay: boolean}|null}
 */
export function latestHookEvent(options = {}) {
  const file = join(stateHome(), 'hook.log')
  let text = ''
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const lines = text.trim().split(/\r?\n/).filter(line => line !== '')
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const match = /^(\S+)\s+(\S+)\s+→\s+(\d+)\s*B/.exec(lines[index])
    if (match === null) continue
    const replay = lines[index].includes('(replay)')
    if (replay && options.includeReplay !== true) continue
    const at = Date.parse(match[1])
    if (Number.isFinite(at) === false) continue
    return { at, event: match[2], bytes: Number(match[3]), line: lines[index], replay }
  }
  return null
}

/* -------------------------------------------------------------- snapshots */

/**
 * Every snapshot directory, newest first.
 * @returns {Array<{dir: string, profile: string, at: string, pristine: boolean, legacy: boolean}>}
 */
export function listBackups() {
  const root = join(stateHome(), 'backups')
  if (!existsSync(root)) return []
  /** @type {Array<{dir: string, profile: string, at: string, pristine: boolean, legacy: boolean}>} */
  const out = []
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory() === false) continue
    const dir = join(root, entry.name)
    const manifest = readJson(join(dir, 'manifest.json'), null)
    if (manifest === null) {
      out.push({ dir, profile: entry.name.replace(/^.*?-(?:global|ide|cli|antigravity2)$/, '$&'), at: entry.name, pristine: false, legacy: true })
      continue
    }
    out.push({
      dir,
      profile: String(manifest.profile ?? ''),
      at: String(manifest.at ?? ''),
      pristine: manifest.pristine !== false,
      legacy: false,
    })
  }
  return out.sort((a, b) => String(b.dir).localeCompare(String(a.dir)))
}

/**
 * The snapshot that predates the patch, for one profile.
 *
 * A legacy directory (written before manifests existed) counts as pristine only
 * when it is the oldest one for that profile — every later legacy snapshot was
 * taken while the patch was already installed.
 * @param {string} profile - profile label.
 * @returns {string|null} backup directory.
 */
export function pristineBackup(profile) {
  const all = listBackups()
  const marked = all.filter(item => item.legacy === false && item.profile === profile && item.pristine)
  if (marked.length > 0) {
    return marked.map(item => item.dir).sort()[0]
  }
  const legacy = all
    .filter(item => item.legacy && item.dir.includes(`-${profile}`))
    .map(item => item.dir)
    .sort()
  return legacy.length > 0 ? legacy[0] : null
}

/* ----------------------------------------------------------------- digest */

/**
 * SHA-256, hex.
 * @param {string|Buffer} value - input.
 * @returns {string}
 */
export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex')
}

/** CRC-32 table, built once. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? (0xEDB88320 ^ (value >>> 1)) : (value >>> 1)
    table[index] = value >>> 0
  }
  return table
})()

/**
 * CRC-32 as zip expects it.
 * @param {Buffer} buffer - payload.
 * @returns {number}
 */
export function crc32(buffer) {
  let crc = 0xFFFFFFFF
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8)
  return (crc ^ 0xFFFFFFFF) >>> 0
}

/**
 * Write a zip with stored (uncompressed) entries: no dependency, no build step,
 * identical bytes everywhere.
 * @param {Array<{path: string, data: Buffer, mtime?: Date}>} entries - members.
 * @param {string} outFile - destination.
 * @returns {{bytes: number, entries: number}}
 */
export function zipStore(entries, outFile) {
  /** @type {Buffer[]} */
  const chunks = []
  /** @type {Array<{name: Buffer, crc: number, size: number, offset: number, time: number, date: number}>} */
  const central = []
  let offset = 0
  for (const entry of entries) {
    const name = Buffer.from(entry.path.replace(/\\/g, '/'), 'utf8')
    const data = entry.data
    const crc = crc32(data)
    const { time, date } = dosStamp(entry.mtime ?? new Date())
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034B50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(0x0800, 6)
    header.writeUInt16LE(0, 8)
    header.writeUInt16LE(time, 10)
    header.writeUInt16LE(date, 12)
    header.writeUInt32LE(crc, 14)
    header.writeUInt32LE(data.length, 18)
    header.writeUInt32LE(data.length, 22)
    header.writeUInt16LE(name.length, 26)
    header.writeUInt16LE(0, 28)
    chunks.push(header, name, data)
    central.push({ name, crc, size: data.length, offset, time, date })
    offset += header.length + name.length + data.length
  }
  const centralStart = offset
  for (const item of central) {
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014B50, 0)
    header.writeUInt16LE(20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(0x0800, 8)
    header.writeUInt16LE(0, 10)
    header.writeUInt16LE(item.time, 12)
    header.writeUInt16LE(item.date, 14)
    header.writeUInt32LE(item.crc, 16)
    header.writeUInt32LE(item.size, 20)
    header.writeUInt32LE(item.size, 24)
    header.writeUInt16LE(item.name.length, 28)
    header.writeUInt16LE(0, 30)
    header.writeUInt16LE(0, 32)
    header.writeUInt16LE(0, 34)
    header.writeUInt16LE(0, 36)
    header.writeUInt32LE((0o100644 << 16) >>> 0, 38)
    header.writeUInt32LE(item.offset, 42)
    chunks.push(header, item.name)
    offset += header.length + item.name.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054B50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(central.length, 8)
  end.writeUInt16LE(central.length, 10)
  end.writeUInt32LE(offset - centralStart, 12)
  end.writeUInt32LE(centralStart, 16)
  end.writeUInt16LE(0, 20)
  chunks.push(end)
  mkdirSync(dirname(outFile), { recursive: true })
  writeFileSync(outFile, Buffer.concat(chunks))
  return { bytes: chunks.reduce((total, chunk) => total + chunk.length, 0), entries: entries.length }
}

/**
 * DOS date/time pair for a zip entry.
 * @param {Date} date - timestamp.
 * @returns {{time: number, date: number}}
 */
function dosStamp(date) {
  const time = ((date.getHours() & 0x1F) << 11) | ((date.getMinutes() & 0x3F) << 5) | ((date.getSeconds() / 2) & 0x1F)
  const day = ((date.getFullYear() - 1980) << 9) | (((date.getMonth() + 1) & 0x0F) << 5) | (date.getDate() & 0x1F)
  return { time, date: day }
}

export { homedir }
