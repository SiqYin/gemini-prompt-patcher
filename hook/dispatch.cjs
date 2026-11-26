#!/usr/bin/env node
/**
 * Hook dispatcher for gemini-prompt-patcher.
 *
 * Antigravity runs hooks as `command` handlers: the event payload arrives as
 * JSON on **stdin**, and the handler's decision must come back as JSON on
 * **stdout**. This script is that handler for all six events.
 *
 *   node hook/dispatch.cjs <Event>
 *
 * The working directory is the directory containing `hooks.json`, which is why
 * `hooks.json` uses `node ../../hook/dispatch.cjs <Event>` relative paths.
 *
 * Failure policy is **fail open**: any error, unreadable bank or malformed
 * payload produces `{}` on stdout and a line on stderr, never a non-zero exit
 * that would abort the agent's loop. A broken prompt bank must not make the
 * editor unusable.
 *
 * @module hook/dispatch
 */

'use strict'

const { resolve } = require('node:path')
const { existsSync } = require('node:fs')

/** Absolute repository root, one level above `hook/`. */
const ROOT = resolve(__dirname, '..')

/**
 * Where invocations are logged when `AGY_PP_LOG` is unset.
 *
 * `ROOT` is the plugin directory (`.../config/plugins/gemini-prompt-patcher`),
 * so the state directory is two levels up and then into the project's own
 * folder — the same place `state.json` and the bank live. Logging inside the
 * bundle instead would split client evidence from replay evidence and leave
 * `verify`'s session layer blind to real conversations.
 */
const DEFAULT_LOG = resolve(ROOT, '..', '..', 'gemini-prompt-patcher', 'hook.log')

/**
 * Load the ESM entry point. `index.js` is ESM (`"type": "module"`), and this
 * file is CommonJS so Antigravity can spawn it with a bare `node` on every
 * platform without a loader flag.
 * @returns {Promise<any>}
 */
async function loadPatcher() {
  return import(`file://${ROOT.replace(/\\/g, '/')}/index.js`)
}

/**
 * Read all of stdin as UTF-8.
 * @returns {Promise<string>}
 */
function readStdin() {
  return new Promise((resolveStdin) => {
    let raw = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (chunk) => { raw += chunk })
    process.stdin.on('end', () => resolveStdin(raw))
    // A terminal-attached stdin never ends; do not hang the agent loop on it.
    setTimeout(() => resolveStdin(raw), 5000).unref()
  })
}

/**
 * Emit a JSON object on stdout, exactly once.
 * @param {unknown} value - payload.
 */
function emit(value) {
  process.stdout.write(`${JSON.stringify(value ?? {})}\n`)
}

/**
 * Append a diagnostic line to the hook log. A line is written on every
 * invocation, not only on error: when a hook is silently not firing, the log is
 * the only way to tell "never called" apart from "called and returned nothing".
 * The log is capped so a long session cannot grow it without bound.
 * @param {string} message - text.
 */
function log(message) {
  const file = process.env.AGY_PP_LOG || DEFAULT_LOG
  try {
    const { appendFileSync, statSync, writeFileSync } = require('node:fs')
    try {
      if (statSync(file).size > 256 * 1024) writeFileSync(file, '')
    } catch {
      // The file does not exist yet; appendFileSync creates it.
    }
    // `verify` replays the hook out-of-process to prove the contract; those lines
    // are marked so the effect layer never mistakes them for a real client run.
    const suffix = process.env.GPP_REPLAY === '1' ? ' (replay)' : ''
    appendFileSync(file, `${new Date().toISOString()} ${message}${suffix}\n`)
  } catch {
    // Diagnostics must never break the loop.
  }
}

async function main() {
  const event = process.argv[2] ?? process.env.AGY_HOOK_EVENT ?? ''
  if (event === '') {
    log('no event name given — nothing to do')
    emit({})
    return
  }

  let payload = {}
  const raw = await readStdin()
  if (raw.trim() !== '') {
    try {
      payload = JSON.parse(raw)
    } catch (error) {
      log(`stdin was not JSON: ${error.message}`)
    }
  }

  // The hook event also arrives inside the payload; prefer the argument because
  // a single dispatcher can be bound to one event by config.
  const resolvedEvent = event || String(payload.hookEventName ?? '')

  try {
    const patcher = await loadPatcher()
    const config = patcher.resolveConfig({
      promptFile: process.env.AGY_PP_BANK || undefined,
      brand: process.env.AGY_PP_BRAND || undefined,
      gate: process.env.AGY_PP_GATE !== '0',
      reminder: process.env.AGY_PP_REMINDER !== '0',
      session: process.env.AGY_PP_SESSION !== '0',
    })

    const out = patcher.respond(resolvedEvent, payload, config)

    if (resolvedEvent === 'SessionStart' && out !== null) {
      const bank = patcher.readBank(config)
      patcher.recordFingerprint({
        event: resolvedEvent,
        tags: bank.order,
        promptFile: config.promptFile,
        promptChars: String(out?.injectSteps?.[0]?.systemMessage?.systemMessage ?? '').length,
        hash: patcher.digest(JSON.stringify(out)),
        routes: Object.fromEntries(bank.order.map(tag => [tag, patcher.routeOf(tag, bank)])),
        warnings: bank.warnings,
      })
    }

    // One line per invocation, so the log shows the hook fired even when the
    // answer is `{}`.
    log(`${resolvedEvent} → ${out === null ? '{} (no opinion)' : `${JSON.stringify(out).length} B`}`)
    emit(out)
  } catch (error) {
    // Fail open, loudly in the log, silently to the user.
    log(`${resolvedEvent} failed: ${error && error.stack ? error.stack : error}`)
    emit({})
  }
}

main().catch((error) => {
  log(`dispatcher crashed: ${error && error.stack ? error.stack : error}`)
  emit({})
})
