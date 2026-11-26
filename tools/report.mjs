#!/usr/bin/env node
/**
 * Machine-readable report writer.
 *
 * Every tool can emit the same JSON shape so a remote operator can be handed one
 * file instead of a screenshot: host facts, the tool name, and whatever the tool
 * collected. Reports land under `<stateHome>/reports/` unless a path is given.
 *
 * @module tools/report
 */

import { join } from 'node:path'
import { configHome, geminiHome, stateHome, writeText } from '../lib/lib.mjs'

/**
 * Stamp for a file name, local time.
 * @returns {string} `20261127-003012`
 */
export function timestamp() {
  const now = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/**
 * Facts about this host that every report should carry.
 * @returns {Record<string, unknown>}
 */
export function hostFacts() {
  return {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    geminiHome: geminiHome(),
    configHome: configHome(),
    stateHome: stateHome(),
    pid: process.pid,
  }
}

/**
 * Write a report and return its path.
 * @param {Record<string, unknown>} payload - what to record.
 * @param {string} [targetPath] - explicit destination.
 * @returns {string} the file that was written.
 */
export function writeReport(payload, targetPath) {
  const body = { at: new Date().toISOString(), host: hostFacts(), ...payload }
  const file = targetPath !== undefined && targetPath !== ''
    ? targetPath
    : join(stateHome(), 'reports', `${payload.tool ?? 'report'}-${timestamp()}.json`)
  writeText(file, `${JSON.stringify(body, null, 2)}\n`)
  return file
}
