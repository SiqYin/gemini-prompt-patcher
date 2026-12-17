#!/usr/bin/env node
/**
 * Process discovery and the "is Antigravity still running?" gate.
 *
 * The prompt layer is read by the client at conversation start and by the
 * language server on every invocation, so deploying while the app is alive is
 * not always wrong — but it is never *verifyiable*, and a bundle added to a
 * running client is not discovered until restart. So the same gate the sibling
 * projects use applies here: warn by default, block with `--require-closed`,
 * close with `--kill`.
 *
 * @module tools/proc
 */

import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Names that count as "Antigravity is running". */
const PATTERN = /antigravity|language_server/i

/** Processes that are part of the toolchain, never the host. */
const EXCLUDE = /powershell|pwsh|cmd\.exe|conhost|^node(\.exe)?$/i

/**
 * @typedef {{pid: number, name: string, startedAt: number|null}} ProcInfo
 */

/**
 * Every plausible Antigravity process.
 * @returns {ProcInfo[]}
 */
export function listHarnessProcesses() {
  const raw = process.platform === 'win32' ? fromWindows() : fromPs()
  return raw.filter(item => item.pid !== process.pid
    && item.pid !== process.ppid
    && EXCLUDE.test(item.name) === false
    && PATTERN.test(item.name))
}

/**
 * Windows: CIM gives both the image name and the creation time. The query runs
 * from a temp `.ps1` so no quoting layer can mangle it.
 * @returns {ProcInfo[]}
 */
function fromWindows() {
  const dir = mkdtempSync(join(tmpdir(), 'gpp-proc-'))
  const script = join(dir, 'list.ps1')
  const body = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    'Get-CimInstance Win32_Process | ForEach-Object {',
    '  [pscustomobject]@{',
    '    pid = [int]$_.ProcessId',
    '    name = [string]$_.Name',
    "    started = $(if ($_.CreationDate) { ([datetime]$_.CreationDate).ToUniversalTime().ToString('o') } else { '' })",
    '  }',
    '} | ConvertTo-Json -Compress',
  ].join('\n')
  try {
    writeFileSync(script, body, 'utf8')
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script], {
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true,
    })
    const text = `${result.stdout ?? ''}`.trim()
    if (text === '') return fromTasklist()
    const parsed = JSON.parse(text)
    return (Array.isArray(parsed) ? parsed : [parsed]).map(item => ({
      pid: Number(item.pid),
      name: String(item.name ?? ''),
      startedAt: parseStarted(item.started),
    }))
  } catch {
    return fromTasklist()
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch { /* temp dir */ }
  }
}

/**
 * Fallback without PowerShell: names and pids only.
 * @returns {ProcInfo[]}
 */
function fromTasklist() {
  const result = spawnSync('tasklist', ['/fo', 'csv', '/nh'], { encoding: 'utf8', timeout: 30_000, windowsHide: true })
  /** @type {ProcInfo[]} */
  const out = []
  for (const line of `${result.stdout ?? ''}`.split(/\r?\n/)) {
    const cells = line.match(/"([^"]*)"/g)?.map(cell => cell.slice(1, -1)) ?? []
    if (cells.length < 2) continue
    out.push({ pid: Number(cells[1]), name: cells[0], startedAt: null })
  }
  return out
}

/**
 * `ConvertTo-Json` emits ISO on PowerShell 7 and `/Date(ms)/` on 5.1.
 * @param {unknown} value - the `started` field.
 * @returns {number|null} epoch milliseconds.
 */
function parseStarted(value) {
  if (typeof value !== 'string' || value === '') return null
  const iso = Date.parse(value)
  if (Number.isFinite(iso)) return iso
  const legacy = /\/Date\((-?\d+)/.exec(value)
  return legacy === null ? null : Number(legacy[1])
}

/**
 * macOS / Linux: `ps` with an explicit format.
 * @returns {ProcInfo[]}
 */
function fromPs() {
  const result = spawnSync('ps', ['-Ao', 'pid=,lstart=,comm='], { encoding: 'utf8', timeout: 30_000 })
  /** @type {ProcInfo[]} */
  const out = []
  for (const line of `${result.stdout ?? ''}`.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/)
    if (parts.length < 7) continue
    const pid = Number(parts[0])
    if (Number.isFinite(pid) === false) continue
    const started = Date.parse(parts.slice(1, 6).join(' '))
    out.push({ pid, name: parts.slice(6).join(' '), startedAt: Number.isFinite(started) ? started : null })
  }
  return out
}

/**
 * The gate.
 * @param {{kill?: boolean, force?: boolean, waitMs?: number}} [options] - close policy.
 * @returns {{blocked: boolean, running: ProcInfo[], killed: number[], remaining: ProcInfo[]}}
 */
export function gate(options = {}) {
  const running = listHarnessProcesses()
  if (running.length === 0) return { blocked: false, running, killed: [], remaining: [] }
  if (options.kill !== true) return { blocked: true, running, killed: [], remaining: running }
  const killed = []
  const wait = Number.isFinite(options.waitMs) ? Number(options.waitMs) : 2500
  for (const item of running) if (closeProcess(item.pid, options.force === true)) killed.push(item.pid)
  sleep(wait)
  let remaining = listHarnessProcesses()
  // Electron and its language server can ignore a graceful close; give it the
  // window, then force whatever is left (upstream's one-click scripts use
  // `taskkill /F /T` for the same reason) so `--kill` means closed.
  if (remaining.length > 0) {
    for (const item of remaining) if (closeProcess(item.pid, true)) killed.push(item.pid)
    sleep(wait)
    remaining = listHarnessProcesses()
  }
  return { blocked: remaining.length > 0, running, killed, remaining }
}

/**
 * Ask one process to exit, then force it.
 * @param {number} pid - target.
 * @param {boolean} force - skip the graceful attempt.
 * @returns {boolean} whether a signal was delivered.
 */
function closeProcess(pid, force) {
  if (process.platform === 'win32') {
    const args = ['/PID', String(pid), '/T']
    if (force) args.push('/F')
    return spawnSync('taskkill', args, { encoding: 'utf8', timeout: 20_000, windowsHide: true }).status === 0
  }
  try {
    process.kill(pid, force ? 'SIGKILL' : 'SIGTERM')
    return true
  } catch {
    return false
  }
}

/** Block the thread for a bounded time. */
function sleep(ms) {
  if (ms <= 0) return
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Human summary.
 * @param {ProcInfo[]} list - processes.
 * @returns {string}
 */
export function describe(list) {
  return list
    .map(item => `${item.name}#${item.pid}${item.startedAt === null ? '' : ` since ${new Date(item.startedAt).toISOString().slice(0, 19).replace('T', ' ')}`}`)
    .join(', ')
}
