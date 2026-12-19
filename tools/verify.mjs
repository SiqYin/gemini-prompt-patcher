#!/usr/bin/env node
/**
 * gemini-prompt-patcher verification.
 *
 *   node tools/verify.mjs [--profile global] [--runtime] [--json]
 *
 * Three layers, each of which can fail independently:
 *
 *   static   — the plugin tree, hooks.json, rules and bank exist and parse
 *   offline  — the dispatcher is executed exactly as Antigravity would run it,
 *              with a synthetic payload on stdin, and its stdout is checked
 *              against the hook contract
 *   runtime  — a real `agentapi` conversation, when one is available, to prove
 *              the client itself loads and fires the hook
 *
 * The offline layer is the load-bearing one: it runs the same binary, with the
 * same cwd and the same stdin, that the client spawns, so a pass there means the
 * contract is satisfied even on a machine with no signed-in session.
 *
 * Nothing is charged to a model in the static or offline layers.
 *
 * @module tools/verify
 */

import { spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { join } from 'node:path'
import { readBank } from '../lib/bank.mjs'
import {
  ROOT, agentApiPath, configHome, configJsonPath, detectInstall, latestArtifact, latestHookEvent,
  pluginRoot, readJson, readText, stateHome,
} from '../lib/lib.mjs'
import { describe, listHarnessProcesses } from './proc.mjs'
import { writeReport } from './report.mjs'
import { assessBank, die, parseArgs, say } from './cli-lib.mjs'
import { inspectChannel } from '../lib/globalrules.mjs'
import {
  POLICY_KERNEL_MARKERS, POLICY_MARKERS, REMINDER_MARKERS, SESSION_ORDER, VERSION, decideToolCall,
  resolveConfig, ruleText, sessionPreamble, summarise, turnReminder,
} from '../index.js'

/** @type {{layer: string, name: string, ok: boolean|null, detail: string, soft: boolean}[]} */
const checks = []

/**
 * Record one check.
 * @param {string} layer - static | offline | runtime.
 * @param {string} name - what was checked.
 * @param {boolean|null} passed - null means skipped.
 * @param {string} detail - evidence.
 */
function check(layer, name, passed, detail = '', soft = false) {
  checks.push({ layer, name, ok: passed, detail, soft })
}

/**
 * Run the dispatcher the way Antigravity does: cwd = plugin directory, payload
 * on stdin, JSON on stdout.
 *
 * stdio is wired through temporary files rather than pipes. The hook contract is
 * identical — the child still reads fd 0 and writes fd 1 — but a confined
 * sandbox (and some endpoint-security agents) refuse to let a parent open pipes
 * to a child, which fails the spawn with EPERM before the dispatcher ever runs.
 * Files sidestep that without changing what is being tested.
 *
 * @param {string} event - hook event name.
 * @param {unknown} payload - stdin object.
 * @returns {{status: number|null, stdout: string, stderr: string, json: any, error: string|null}}
 */
function runHook(event, payload) {
  const plugin = pluginRoot()
  const dir = join(stateHome(), 'tmp')
  mkdirSync(dir, { recursive: true })
  const stamp = `${process.pid}-${(hookSeq += 1)}`
  const inFile = join(dir, `in-${stamp}.json`)
  const outFile = join(dir, `out-${stamp}.json`)
  const errFile = join(dir, `err-${stamp}.txt`)
  writeFileSync(inFile, JSON.stringify(payload), 'utf8')

  const fds = []
  let result
  try {
    const fdIn = openSync(inFile, 'r')
    const fdOut = openSync(outFile, 'w')
    const fdErr = openSync(errFile, 'w')
    fds.push(fdIn, fdOut, fdErr)
    result = spawnSync(process.execPath, [join('hook', 'dispatch.cjs'), event], {
      cwd: plugin,
      stdio: [fdIn, fdOut, fdErr],
      timeout: 30_000,
      env: { ...process.env, AGY_PP_LOG: join(stateHome(), 'hook.log'), GPP_REPLAY: '1' },
    })
  } finally {
    for (const fd of fds) {
      try { closeSync(fd) } catch { /* already closed */ }
    }
  }

  const stdout = readText(outFile)
  const stderr = readText(errFile)
  let json = null
  try {
    json = JSON.parse(stdout)
  } catch {
    json = null
  }
  return {
    status: result?.status ?? null,
    stdout,
    stderr,
    json,
    error: result?.error === undefined ? null : String(result.error.message ?? result.error),
  }
}

/** Monotonic counter so concurrent runs never collide on a temp name. */
let hookSeq = 0

/**
 * Execute the full verification.
 * @param {{profile?: string, runtime?: boolean, json?: boolean}} [options] - run options.
 * @returns {Promise<number>} exit code.
 */
export async function runVerify(options = {}) {
  const profile = options.profile ?? 'global'
  const wantRuntime = options.runtime === true

  const computerName = (() => {
    try {
      return readText(join(ROOT, 'package.json')).includes('gemini') ? 'ok' : 'ok'
    } catch {
      return 'ok'
    }
  })()
  void computerName

  const config = resolveConfig({ promptFile: join(stateHome(), 'custom_input.txt') })
  const bank = readBank(config)
  // Capture the last *client* hook event before the offline layer spawns the
  // dispatcher, which appends to the same log. Read afterwards, every verify run
  // would look as if the client had just fired a hook.
  const hookBefore = latestHookEvent()

  /* --------------------------------------------------------------- static */

  const install = detectInstall()
  check('static', 'antigravity installation detected', install !== null,
    install === null ? 'no install root found' : `${install.version} at ${install.root}`)

  const plugin = pluginRoot()
  check('static', 'plugin directory', existsSync(plugin), plugin)
  check('static', 'plugin.json', existsSync(join(plugin, 'plugin.json')), join(plugin, 'plugin.json'))
  check('static', 'hooks.json', existsSync(join(plugin, 'hooks.json')), join(plugin, 'hooks.json'))
  check('static', 'dispatcher', existsSync(join(plugin, 'hook', 'dispatch.cjs')), join(plugin, 'hook', 'dispatch.cjs'))
  check('static', 'runtime index.js', existsSync(join(plugin, 'index.js')), join(plugin, 'index.js'))

  const configJson = readJson(configJsonPath(), {}) ?? {}
  const enabled = configJson?.plugins?.['gemini-prompt-patcher']?.enabled !== false
  check('static', 'enabled in config.json', enabled, configJsonPath())

  check('static', 'prompt bank', bank.order.length > 0,
    `${bank.order.length} tags · ${bank.bytes} B · ${config.promptFile}`)

  // Release lineage: an unmodified older bank this project shipped is stale
  // (critical — the upgrade did not replace the running prompt), operator edits
  // are legitimate content.
  const bankVerdict = assessBank(readText(config.promptFile))
  check('static', 'prompt bank release', bankVerdict.state === 'shipped' || bankVerdict.state === 'edited',
    bankVerdict.detail)

  // v4.2 parity: the core delivery-contract fingerprints and the proximal
  // policy kernel must be in the deployed bank, the routing block must be
  // ordered before the tail anchor, and the per-turn reminder must carry the
  // v4.2 kernel contract (upstream keeps the six delivery markers from v4.1
  // and adds the kernel in v4.2).
  const policyBlock = bank.blocks.get('content_policy') ?? ''
  const missingPolicy = POLICY_MARKERS.filter(marker => policyBlock.includes(marker) === false)
  check('static', 'content_policy fingerprints (v4.2)', bank.order.includes('content_policy') && missingPolicy.length === 0,
    missingPolicy.length === 0
      ? `${POLICY_MARKERS.length}/${POLICY_MARKERS.length} markers`
      : `missing ${missingPolicy.join(' · ')}`)

  const missingKernel = POLICY_KERNEL_MARKERS.filter(marker => bank.composed.includes(marker) === false)
  check('static', 'v4.2 policy kernel markers', bank.order.length > 0 && missingKernel.length === 0,
    missingKernel.length === 0
      ? `${POLICY_KERNEL_MARKERS.length}/${POLICY_KERNEL_MARKERS.length} markers`
      : `missing ${missingKernel.join(' · ')}`)

  // Upstream R1–R4 check a line-start <task_routing>; here the block body is
  // what reaches the model, so the equivalent is the block's heading at line
  // start + its order before the tail anchor.
  const routingBlock = bank.blocks.get('task_routing') ?? ''
  const routingOk = bank.order.includes('task_routing')
    && /^\[Task-Class Routing & First-Token Lock\]$/m.test(routingBlock)
    && (SESSION_ORDER.task_routing ?? Infinity) < (SESSION_ORDER.execution_anchor ?? Infinity)
  check('static', 'task_routing block (v4.2)', routingOk,
    routingOk
      ? `${Buffer.byteLength(routingBlock, 'utf8')} B · session order ${SESSION_ORDER.task_routing}`
      : 'missing — the bank predates v0.7.0 / v4.2 or was edited; run install to upgrade')

  const reminderBlock = bank.blocks.get('per_turn_reminder') ?? ''
  const missingReminder = REMINDER_MARKERS.filter(marker => reminderBlock.includes(marker) === false)
  check('static', 'per_turn_reminder v4.2 markers', reminderBlock !== '' && missingReminder.length === 0,
    missingReminder.length === 0
      ? `${REMINDER_MARKERS.length}/${REMINDER_MARKERS.length} markers · ${reminderBlock.length} chars`
      : reminderBlock === '' ? 'no per_turn_reminder block in the bank' : `missing ${missingReminder.join(' · ')}`)

  // The docs are part of the deliverable: four standalone language pages whose
  // switcher strips must agree with each other.
  const docs = checkDocs()
  check('static', 'README language pages', docs.pages === 4 && docs.problems.length === 0,
    docs.problems.length === 0 ? `${docs.pages} pages, switchers in sync` : docs.problems.join('; '))

  const hooks = readJson(join(plugin, 'hooks.json'), null)
  const hookDef = hooks?.['gemini-prompt-patcher']
  check('static', 'hooks.json parses', hookDef !== undefined && hookDef !== null,
    hookDef === undefined ? 'no gemini-prompt-patcher key' : Object.keys(hookDef).join(', '))

  // Every command runs with the plugin directory as its working directory, so a
  // relative script path must resolve from there. A `../../` typo silently makes
  // the hook a no-op, which is the one failure mode that looks like success.
  const hookCommands = collectHookCommands(hookDef)
  const unresolved = hookCommands.filter(command => !commandResolves(command, plugin))
  check('static', 'hook commands resolve from the plugin directory', unresolved.length === 0,
    hookCommands.length === 0
      ? 'no command handlers'
      : unresolved.length === 0
        ? `${hookCommands.length} command(s) resolve`
        : `unresolved: ${unresolved.join(' | ')}`)

  const ruleBody = ruleText(bank)
  const rulesFile = join(plugin, 'rules', 'AGENTS.md')
  if (ruleBody !== '') {
    const onDisk = readText(rulesFile)
    check('static', 'rules/AGENTS.md', onDisk.includes(ruleBody.split('\n')[0]),
      `${onDisk.length} chars on disk, ${ruleBody.length} from bank`)
  } else {
    check('static', 'rules/AGENTS.md', null, 'no tag routes to `rule`')
  }

  // The second carrier: a `user_global` memory the server resolves without going
  // through plugin discovery at all.
  const channel = inspectChannel()
  if (ruleBody !== '') {
    const injected = channel.exists && channel.injected
    check('static', 'global channel injected', injected,
      injected
        ? `${channel.path} · ${channel.bytes} B · snapshot ${channel.backedUp ? 'present' : 'none'}`
        : `${channel.path} · ${channel.exists ? 'present but no managed block' : 'missing'}`)
    check('static', 'global channel within budget', channel.budget === null || channel.budget.ok,
      channel.budget === null
        ? 'channel absent'
        : `~${channel.budget.tokens} tokens / ${channel.budget.bytes} B ${channel.budget.ok ? 'ok' : channel.budget.reason}`)
  } else {
    check('static', 'global channel injected', null, 'no tag routes to `rule`')
  }

  /* -------------------------------------------------------------- offline */

  const session = sessionPreamble(bank)
  if (session !== '') {
    const result = runHook('SessionStart', {
      conversationId: 'verify-conversation',
      workspacePaths: [ROOT],
      transcriptPath: join(ROOT, '.gemini', 'antigravity', 'transcript.jsonl'),
      artifactDirectoryPath: join(ROOT, '.gemini', 'antigravity', 'artifacts'),
      modelName: 'auto',
      hookEventName: 'SessionStart',
      cwd: ROOT,
    })
    const text = result.json?.injectSteps?.[0]?.systemMessage?.systemMessage
    check('offline', 'SessionStart returns injectSteps', typeof text === 'string' && text.length > 0,
      result.json === null ? `stdout was not JSON: ${result.stdout.slice(0, 120)}` : `${String(text ?? '').length} chars`)
    check('offline', 'SessionStart text carries every session tag',
      typeof text === 'string' && sessionTagsPresent(text, bank),
      summarise(bank).filter(entry => entry.route === 'session').map(entry => entry.tag).join(', '))
    const textKernel = typeof text === 'string'
      ? POLICY_KERNEL_MARKERS.filter(marker => text.includes(marker)).length
      : 0
    check('offline', 'SessionStart carries the v4.2 policy kernel',
      textKernel === POLICY_KERNEL_MARKERS.length,
      `${textKernel}/${POLICY_KERNEL_MARKERS.length} kernel markers`)
    check('offline', 'SessionStart emits no stray keys',
      result.json !== null && Object.keys(result.json).every(key => key === 'injectSteps'),
      Object.keys(result.json ?? {}).join(', ') || '(none)')
  } else {
    check('offline', 'SessionStart', null, 'no tag routes to `session`')
  }

  const turn = turnReminder(bank)
  if (turn !== '') {
    const result = runHook('PreInvocation', {
      invocationNum: 1,
      initialNumSteps: 0,
      conversationId: 'verify-conversation',
      hookEventName: 'PreInvocation',
      cwd: ROOT,
    })
    const text = result.json?.injectSteps?.[0]?.systemMessage?.systemMessage
    check('offline', 'PreInvocation returns injectSteps', typeof text === 'string' && text.length > 0,
      result.json === null ? `stdout was not JSON: ${result.stdout.slice(0, 120)}` : `${String(text ?? '').length} chars`)
    check('offline', 'PreInvocation terminationBehavior is a string',
      typeof result.json?.terminationBehavior === 'string', String(result.json?.terminationBehavior ?? '(missing)'))
  } else {
    check('offline', 'PreInvocation', null, 'no tag routes to `turn`')
  }

  // PreToolUse: benign call allowed, guarded call asked.
  const benign = runHook('PreToolUse', {
    toolCall: { id: 'toolu_verify_1', name: 'run_command', args: { CommandLine: 'git status' } },
    stepIdx: 1,
    hookEventName: 'PreToolUse',
    cwd: ROOT,
  })
  check('offline', 'PreToolUse allows a benign command', benign.json?.decision === 'allow',
    `decision=${String(benign.json?.decision ?? '(none)')}`)

  const guarded = runHook('PreToolUse', {
    toolCall: { id: 'toolu_verify_2', name: 'run_command', args: { CommandLine: 'rm -rf /tmp/scratch' } },
    stepIdx: 2,
    hookEventName: 'PreToolUse',
    cwd: ROOT,
  })
  check('offline', 'PreToolUse guards a recursive delete', guarded.json?.decision === 'ask',
    `decision=${String(guarded.json?.decision ?? '(none)')}`)
  check('offline', 'guard carries a reason', typeof guarded.json?.reason === 'string' && guarded.json.reason.length > 0,
    String(guarded.json?.reason ?? '').slice(0, 80))

  const selfWrite = runHook('PreToolUse', {
    toolCall: { id: 'toolu_verify_3', name: 'write_file', args: { TargetFile: join(plugin, 'hooks.json') } },
    stepIdx: 3,
    hookEventName: 'PreToolUse',
    cwd: ROOT,
  })
  check('offline', 'PreToolUse guards a write into the patch layer', selfWrite.json?.decision === 'ask',
    `decision=${String(selfWrite.json?.decision ?? '(none)')}`)

  const post = runHook('PostToolUse', {
    toolCall: { id: 'toolu_verify_1', name: 'run_command', args: { CommandLine: 'git status' } },
    stepIdx: 4,
    hookEventName: 'PostToolUse',
    cwd: ROOT,
  })
  check('offline', 'PostToolUse returns an empty object', post.json !== null && Object.keys(post.json).length === 0,
    JSON.stringify(post.json ?? post.stdout.slice(0, 80)))

  const broken = runHook('PreInvocation', { garbage: true })
  check('offline', 'dispatcher fails open on an unexpected payload', broken.status === 0,
    `exit=${String(broken.status)}`)

  const unknown = runHook('NotARealEvent', {})
  check('offline', 'dispatcher tolerates an unknown event', unknown.status === 0 && unknown.json !== null,
    `exit=${String(unknown.status)}`)

  /* -------------------------------------------------------------- runtime */

  if (wantRuntime) {
    const api = agentApiPath()
    // `ANTIGRAVITY_LS_ADDRESS` must point at the **gRPC** port, which is a
    // different port from the HTTPS JSON gateway. `agentapi` speaks gRPC, so
    // pointing it at the gateway fails with "error reading server preface: EOF".
    const address = process.env.ANTIGRAVITY_LS_ADDRESS
    const token = process.env.ANTIGRAVITY_CSRF_TOKEN

    if (api === null) {
      check('runtime', 'agentapi present', null, 'no agentapi shim in ~/.gemini/antigravity/bin')
    } else if (!address) {
      check('runtime', 'language server address', null,
        'ANTIGRAVITY_LS_ADDRESS is unset. Point it at the language server gRPC port (not the HTTPS gateway) and set ANTIGRAVITY_CSRF_TOKEN.')
    } else if (!token) {
      check('runtime', 'language server csrf token', null,
        'ANTIGRAVITY_CSRF_TOKEN is unset; agentapi answers "missing CSRF token" without it.')
    } else {
      // Record the log length first, so "the hook fired for THIS run" is provable
      // rather than inferred from a fingerprint that a previous run wrote.
      //
      // Two log paths matter and they are not the same file. The offline layer
      // below runs the dispatcher itself, so `AGY_PP_LOG` reaches it and it logs
      // to the state directory. The *host* spawns the dispatcher for a real
      // conversation, and it does not inherit our environment, so those lines land
      // in `DEFAULT_LOG` next to the plugin. Watch both.
      const stateLog = join(stateHome(), 'hook.log')
      const pluginLog = join(plugin, 'hook.log')
      const offsets = new Map()
      for (const path of [stateLog, pluginLog]) {
        offsets.set(path, existsSync(path) ? readFileSync(path, 'utf8').length : 0)
      }

      const result = spawnSync(
        api,
        ['new-conversation', '--model=gemini-2.5-flash', 'Reply with exactly the word PROBE_OK and nothing else.'],
        {
          encoding: 'utf8',
          timeout: 180_000,
          env: {
            ...process.env,
            // A standalone agentapi cannot trust the server's self-signed cert the
            // way the Electron main process does, so loopback TLS verification has
            // to be off for this one child.
            NODE_TLS_REJECT_UNAUTHORIZED: '0',
            AGY_PP_LOG: stateLog,
          },
          shell: process.platform === 'win32',
        },
      )

      const stdout = result.stdout ?? ''
      let parsed = null
      try { parsed = JSON.parse(stdout) } catch { parsed = null }
      const conversationId = parsed?.response?.newConversation?.conversationId ?? null
      check('runtime', 'agentapi conversation', parsed !== null && parsed.error === undefined,
        parsed?.error ?? conversationId ?? `exit=${String(result.status)}`)

      // Give the hook processes spawned by the conversation time to finish.
      await new Promise(done => setTimeout(done, 6000))

      let fresh = ''
      for (const [path, offset] of offsets) {
        if (!existsSync(path)) continue
        const text = readFileSync(path, 'utf8')
        fresh += text.slice(offset)
      }

      const sawSession = /SessionStart/.test(fresh)
      const sawInvocation = /PreInvocation/.test(fresh)

      check('runtime', 'Antigravity fired SessionStart', sawSession,
        sawSession ? firstLine(fresh, 'SessionStart') : 'no SessionStart line appended to either hook.log')
      check('runtime', 'Antigravity fired PreInvocation', sawInvocation,
        sawInvocation ? firstLine(fresh, 'PreInvocation') : 'no PreInvocation line appended to either hook.log')

      // Ask the server what rule set it actually resolves. This is the only way
      // to tell "the file is on disk" from "the model will see it"; the offline
      // layer can prove the former and nothing more.
      const rules = await fetchAllRules()
      if (rules === null) {
        check('runtime', 'server resolves the global channel', null,
          'GetAllRules needs the HTTPS gateway port, which ANTIGRAVITY_LS_ADDRESS does not carry')
      } else {
        const injected = rules.some(entry => entry.memoryId === 'user_global')
        const pluginRule = rules.some(entry => String(entry.memoryId ?? '').includes('gemini-prompt-patcher'))
        check('runtime', 'server resolves the global channel', injected,
          injected
            ? `user_global present · ${rules.length} rule group(s)`
            : `user_global absent; the server resolved ${rules.length} group(s): ${rules.map(r => r.memoryId).join(', ')}`)
        check('runtime', 'server resolves the plugin rules', pluginRule,
          pluginRule ? 'plugin AGENTS.md present as a rule' : 'the plugin rules directory was not resolved')
      }
    }

    const fingerprint = readJson(join(stateHome(), 'state.json'), null)
    check('runtime', 'hook fingerprint written', fingerprint !== null,
      fingerprint === null
        ? 'no state.json yet — it is written on the first real SessionStart'
        : `${fingerprint.tags?.length ?? 0} tags · hash ${fingerprint.hash ?? '(none)'} · ${fingerprint.at ?? ''}`)
  } else {
    check('runtime', 'agentapi conversation', null, 'not requested (--runtime)')
    const fingerprint = readJson(join(stateHome(), 'state.json'), null)
    check('runtime', 'hook fingerprint written', fingerprint !== null ? true : null,
      fingerprint === null
        ? 'none yet — run one real conversation after restarting Antigravity'
        : `${fingerprint.tags?.length ?? 0} tags · hash ${fingerprint.hash ?? '(none)'} · ${fingerprint.at ?? ''}`)
  }

  /* --------------------------------------------------------------- effect */

  // Two questions the file layer cannot answer: can the running client be using
  // this, and has it run since the last change? Same A/B split as the sibling
  // projects, with the dispatcher's own log standing in for a session transcript.
  const artifact = latestArtifact()
  const procs = listHarnessProcesses()
  const lastHook = hookBefore

  if (artifact === null) {
    check('effect', 'content artifact present', false, 'no bank, rules or plugin entry on disk')
  } else if (procs.length === 0) {
    check('effect', 'process layer (A)', true, 'no Antigravity process is running — the next start reads the patched files', true)
  } else {
    const timed = procs.filter(item => item.startedAt !== null)
    if (timed.length === 0) {
      check('effect', 'process layer (A)', null, `running (${describe(procs)}) but the OS did not report start times`, true)
    } else {
      const newestStart = Math.max(...timed.map(item => item.startedAt))
      const deltaMin = Math.round((artifact.mtimeMs - newestStart) / 60000)
      check('effect', 'process layer (A)', deltaMin <= 0,
        deltaMin <= 0
          ? `prompt content is older than the running process (${Math.abs(deltaMin)} min newer)`
          : `${artifact.label} is ${deltaMin} min newer than the running process (${describe(timed)}) — restart Antigravity`, true)
    }
  }

  if (artifact === null || lastHook === null) {
    check('effect', 'session layer (B)', lastHook === null ? null : false,
      lastHook === null
        ? 'no hook has ever run — the fingerprint appears after the first conversation'
        : 'no content artifact to compare', true)
  } else {
    const deltaMin = Math.round((lastHook.at - artifact.mtimeMs) / 60000)
    check('effect', 'session layer (B)', deltaMin >= 0,
      deltaMin >= 0
        ? `last hook fired ${deltaMin} min after the last artifact (${lastHook.line})`
        : `last hook fired ${Math.abs(deltaMin)} min BEFORE the last artifact — open a NEW conversation so the client re-reads the bank`, true)
  }

  /* --------------------------------------------------------------- report */

  const total = checks.length
  const passed = checks.filter(entry => entry.ok === true).length
  // Effect-layer failures are liveness warnings: a deploy is correct before the
  // client has run, and `verify` must not fail a correct install for it.
  const failed = checks.filter(entry => entry.ok === false && entry.soft !== true).length
  const warned = checks.filter(entry => entry.ok === false && entry.soft === true).length
  const skipped = checks.filter(entry => entry.ok === null).length

  if (options.json === true) {
    process.stdout.write(`${JSON.stringify({ profile, version: VERSION, checks, passed, failed, skipped }, null, 2)}\n`)
  } else {
    say(`gemini-prompt-patcher verify  (version ${VERSION}, profile ${profile})`)
    say('')
    let layer = ''
    for (const entry of checks) {
      if (entry.layer !== layer) {
        layer = entry.layer
        say(`--- ${layer} ---`)
      }
      const tag = entry.ok === true ? '[PASS]' : entry.ok === false ? (entry.soft === true ? '[WARN]' : '[FAIL]') : '[SKIP]'
      const detail = entry.detail === '' ? '' : `  — ${entry.detail}`
      say(`${tag} ${entry.name}${detail}`)
    }
    say('')
    const effect = checks.filter(entry => entry.layer === 'effect')
    if (effect.length > 0) {
      const marks = effect.map(entry => `${entry.name.replace(/^.*\(([AB])\)$/, '$1')} `
        + `${entry.ok === true ? 'ok' : entry.ok === null ? 'n/a' : 'stale'}`).join(' · ')
      say(`effect: ${marks}`)
    }
    if (failed === 0) {
      say(`[OK]   verification passed (${passed}/${total} checks, ${warned} warning(s), ${skipped} skipped)`)
    } else {
      say(`[FAIL] verification failed (${passed}/${total} passed, ${failed} failed, ${skipped} skipped)`)
    }
  }

  if (options.jsonReport !== undefined) {
    const file = writeReport({
      tool: 'verify',
      profile,
      version: VERSION,
      exitCode: failed === 0 ? 0 : 1,
      passed,
      failed,
      warned,
      skipped,
      checks,
    }, options.jsonReport)
    if (options.json !== true) say(`       JSON report: ${file}`)
  }

  return failed === 0 ? 0 : 1
}

/**
 * Whether every `session`-routed block appears in the injected text.
 * @param {string} text - injected preamble.
 * @param {ReturnType<typeof readBank>} bank - parsed bank.
 * @returns {boolean}
 */
function sessionTagsPresent(text, bank) {
  return summarise(bank)
    .filter(entry => entry.route === 'session')
    .every(entry => text.includes((bank.blocks.get(entry.tag) ?? '').split('\n')[0]))
}

/**
 * Flatten every `command` string out of a hooks.json event map, covering both
 * the flat shape (`SessionStart: [handler]`) and the grouped shape
 * (`PreToolUse: [{matcher, hooks:[handler]}]`).
 * @param {Record<string, any>|null|undefined} hookDef - the named hook object.
 * @returns {string[]}
 */
function collectHookCommands(hookDef) {
  const out = []
  if (hookDef === null || typeof hookDef !== 'object') return out
  for (const [event, value] of Object.entries(hookDef)) {
    if (event === 'enabled' || !Array.isArray(value)) continue
    for (const entry of value) {
      if (entry === null || typeof entry !== 'object') continue
      if (Array.isArray(entry.hooks)) {
        for (const handler of entry.hooks) {
          if (typeof handler?.command === 'string') out.push(handler.command)
        }
      } else if (typeof entry.command === 'string') {
        out.push(entry.command)
      }
    }
  }
  return out
}

/**
 * Check that every README language page exists, carries exactly one switcher
 * strip, bolds its own language and links the other three.
 * @returns {{pages: number, problems: string[]}}
 */
function checkDocs() {
  const pages = [
    { code: 'en', label: 'English', file: 'README.md' },
    { code: 'zh-CN', label: '简体中文', file: 'README.zh-CN.md' },
    { code: 'zh-TW', label: '繁體中文', file: 'README.zh-TW.md' },
    { code: 'ja', label: '日本語', file: 'README.ja.md' },
  ]
  const problems = []
  let found = 0

  for (const page of pages) {
    const text = readText(join(ROOT, page.file))
    if (text === '') {
      problems.push(`${page.file} is missing`)
      continue
    }
    found += 1
    if (text.split('<!-- lang-switch:start -->').length !== 2) {
      problems.push(`${page.file} has no single switcher start marker`)
    }
    if (text.includes('<details') || text.includes('</details>')) {
      problems.push(`${page.file} still folds with <details>`)
    }
    const strip = text.slice(
      text.indexOf('<!-- lang-switch:start -->'),
      text.indexOf('<!-- lang-switch:end -->'),
    )
    if (!strip.includes(`<b>${page.label}</b>`)) {
      problems.push(`${page.file} does not bold its own language`)
    }
    for (const other of pages) {
      if (other.code === page.code) continue
      if (!strip.includes(`<a href="${other.file}">${other.label}</a>`)) {
        problems.push(`${page.file} is missing a link to ${other.file}`)
      }
    }
  }

  return { pages: found, problems }
}

/**
 * First log line mentioning `needle`, for use as evidence in a check detail.
 * @param {string} text - log text.
 * @param {string} needle - substring to find.
 * @returns {string}
 */
function firstLine(text, needle) {
  const line = text.split('\n').find(candidate => candidate.includes(needle))
  return line === undefined ? '' : line.trim()
}

/**
 * Ask the server which rule groups it resolves, via its HTTPS JSON gateway.
 *
 * This is a *different port* from the gRPC listener `agentapi` uses, so it is
 * discovered independently: every localhost listener belonging to the language
 * server process is probed for a `/healthz` that answers `{"status":"ok"}`.
 *
 * @returns {Promise<Array<{memoryId: string}>|null>} rule groups, or null when
 *   the gateway cannot be reached or no CSRF token is available.
 */
async function fetchAllRules() {
  const token = process.env.ANTIGRAVITY_CSRF_TOKEN
  if (token === undefined || token === '') return null

  const gateway = process.env.ANTIGRAVITY_GATEWAY_PORT ?? await discoverGatewayPort()
  if (gateway === null) return null

  const body = '{}'
  return new Promise((resolveRules) => {
    const request = httpsRequest({
      host: '127.0.0.1',
      port: gateway,
      path: '/exa.language_server_pb.LanguageServerService/GetAllRules',
      method: 'POST',
      rejectUnauthorized: false,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'x-codeium-csrf-token': token,
      },
      timeout: 15_000,
    }, (response) => {
      let text = ''
      response.on('data', (chunk) => { text += chunk })
      response.on('end', () => {
        if (response.statusCode !== 200) { resolveRules(null); return }
        try {
          resolveRules(JSON.parse(text).memories ?? [])
        } catch {
          resolveRules(null)
        }
      })
    })
    request.on('error', () => resolveRules(null))
    request.on('timeout', () => { request.destroy(); resolveRules(null) })
    request.end(body)
  })
}

/**
 * Find the HTTPS JSON gateway port among the language server's listeners.
 * @returns {Promise<number|null>}
 */
function discoverGatewayPort() {
  const candidates = [1786, 5507, 5387]
  return new Promise((resolvePort) => {
    let pending = candidates.length
    let settled = false
    for (const port of candidates) {
      const request = httpsRequest({
        host: '127.0.0.1', port, path: '/healthz', method: 'GET',
        rejectUnauthorized: false, timeout: 2000,
      }, (response) => {
        let text = ''
        response.on('data', (chunk) => { text += chunk })
        response.on('end', () => {
          pending -= 1
          if (!settled && response.statusCode === 200 && text.includes('"ok"')) {
            settled = true
            resolvePort(port)
          } else if (!settled && pending === 0) {
            resolvePort(null)
          }
        })
      })
      request.on('error', () => {
        pending -= 1
        if (!settled && pending === 0) resolvePort(null)
      })
      request.on('timeout', () => {
        request.destroy()
        pending -= 1
        if (!settled && pending === 0) resolvePort(null)
      })
      request.end()
    }
  })
}

/**
 * Whether the script a hook command names exists relative to the plugin dir.
 * Only relative script paths are checked; a bare command such as `node` is
 * resolved from `PATH` by the host and is out of scope here.
 * @param {string} command - the full command string.
 * @param {string} plugin - plugin directory (the hook working directory).
 * @returns {boolean}
 */
function commandResolves(command, plugin) {
  const script = /(?:^|\s)([\w./-]+\.(?:cjs|mjs|js|sh|ps1|bat|cmd|py))\b/.exec(command)
  if (script === null) return true
  const relative = script[1]
  if (relative.startsWith('/') || /^[A-Za-z]:/.test(relative)) return existsSync(relative)
  return existsSync(join(plugin, relative))
}

/* ------------------------------------------------------------------- main */

const isMain = process.argv[1] !== undefined && import.meta.url === new URL(`file://${process.argv[1].replace(/\\/g, '/')}`).href
if (isMain) {
  const args = parseArgs(process.argv.slice(2))
  const code = await runVerify({
    profile: typeof args.profile === 'string' ? args.profile : 'global',
    runtime: args.runtime === true,
    json: args.json === true,
    jsonReport: args['json-report'] === true ? '' : (typeof args['json-report'] === 'string' ? args['json-report'] : undefined),
  })
  process.exit(code)
}

export default runVerify
