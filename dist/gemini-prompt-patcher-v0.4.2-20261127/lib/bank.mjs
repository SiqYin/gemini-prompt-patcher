/**
 * Prompt-bank reader for gemini-prompt-patcher.
 *
 * The bank keeps the WorkBuddy file format that both this project and
 * `dsh-prompt-patcher` consume: a flat list of `<tag>…</tag>` blocks, optionally
 * prefixed by `#` comment lines. Parsing is tag-driven, never position-driven, so
 * a bank written for either sibling project loads here unchanged.
 *
 * Two additions on top of the upstream format, both backward compatible:
 *
 *   `#@route <tag> = <event>`   — bind a tag to a lifecycle event
 *   `#@order <tag> = <number>`  — change its position inside that event's text
 *
 * Both are ordinary comments to every other reader of the file.
 *
 * @module lib/bank
 */

import { readFileSync, statSync } from 'node:fs'

/** `<tag>…</tag>` pairs, non-greedy, back-reference matched. */
const BLOCK = /<([a-zA-Z][a-zA-Z0-9_-]*)>([\s\S]*?)<\/\1>/g

/** `#@directive key = value` — parsed out of the comment lines. */
const DIRECTIVE = /^\s*#\s*@(route|order)\s+([A-Za-z][A-Za-z0-9_-]*)\s*=\s*(\S+)\s*$/i

/** Cached parse result per file path: re-read only when mtime/size/brand move. */
const bankCache = new Map()

/** Placeholders a brand name may appear as in a shared bank. */
const BRAND_PLACEHOLDERS = [
  /\{\{\s*product[-_ ]?name\s*\}\}/gi,
  /\{\{\s*productName\s*\}\}/g,
  /\{\{\s*brand\s*\}\}/gi,
]

/**
 * Replace the brand placeholder family and leave every other `{{…}}` literal.
 * Antigravity does no variable interpolation of its own, so an unknown
 * placeholder must survive to the model rather than abort anything.
 * @param {string} text - raw block text.
 * @param {string} brand - product name to substitute.
 * @returns {string} substituted text.
 */
export function substituteBrand(text, brand) {
  if (typeof brand !== 'string' || brand === '') return text
  let out = text
  for (const pattern of BRAND_PLACEHOLDERS) out = out.replace(pattern, brand)
  return out
}

/**
 * Drop comment lines and the WorkBuddy-style "edit below this line" header,
 * then return whatever prose is left. Used only for banks with no tags at all.
 * @param {string} raw - full file text.
 * @returns {string} plain prompt text, or ''.
 */
export function stripComments(raw) {
  const lines = []
  for (const line of raw.split('\n')) {
    if (/^\s*#/.test(line)) continue
    if (/^\s*---\s*请在下方/.test(line)) continue
    lines.push(line)
  }
  return lines.join('\n').trim()
}

/**
 * Parse one bank file.
 * @param {string} raw - file text.
 * @param {{brand?: string}} [options] - brand substitution.
 * @returns {{
 *   blocks: Map<string,string>,
 *   order: string[],
 *   routes: Map<string,string>,
 *   orders: Map<string,number>,
 *   warnings: string[],
 *   composed: string,
 *   bytes: number,
 * }}
 */
export function parseBank(raw, options = {}) {
  const brand = options.brand ?? 'Antigravity'
  /** @type {Map<string,string>} */
  const blocks = new Map()
  /** @type {string[]} */
  const order = []
  /** @type {string[]} */
  const warnings = []
  /** @type {Map<string,string>} */
  const routes = new Map()
  /** @type {Map<string,number>} */
  const orders = new Map()

  for (const line of raw.split('\n')) {
    const directive = DIRECTIVE.exec(line)
    if (directive === null) continue
    const [, kind, tag, value] = directive
    if (kind.toLowerCase() === 'route') {
      routes.set(tag, value)
    } else {
      const numeric = Number(value)
      if (Number.isFinite(numeric)) orders.set(tag, numeric)
      else warnings.push(`#@order ${tag} = ${value} is not a number — ignored`)
    }
  }

  BLOCK.lastIndex = 0
  let match
  // Comments may legitimately mention a tag in prose. Blank the comment lines
  // before scanning so `# 正文是 <tag>…</tag> 块` cannot become a real block;
  // the newlines are kept so line-anchored diagnostics still line up.
  const scannable = raw
    .split('\n')
    .map(line => (/^\s*#/.test(line) ? '' : line))
    .join('\n')
  while ((match = BLOCK.exec(scannable)) !== null) {
    const tag = match[1]
    const text = substituteBrand(match[2], brand)
      .replace(/\r\n/g, '\n')
      .trim()
      .replace(/\n{3,}/g, '\n\n')
    if (text === '') {
      warnings.push(`<${tag}> is empty — dropped`)
      continue
    }
    if (blocks.has(tag)) {
      warnings.push(`<${tag}> appears more than once — first occurrence kept`)
      continue
    }
    blocks.set(tag, text)
    order.push(tag)
  }

  if (blocks.size === 0) {
    const plain = substituteBrand(stripComments(raw), brand)
    if (plain !== '') {
      blocks.set('content_policy', plain)
      order.push('content_policy')
      warnings.push('no XML tag block found — the whole file is used as <content_policy>')
    }
  }

  const composed = order.map(tag => blocks.get(tag)).join('\n\n')
  const bytes = [...blocks.values()].reduce((total, text) => total + Buffer.byteLength(text, 'utf8'), 0)
  return { blocks, order, routes, orders, warnings, composed, bytes }
}

/**
 * Read the bank through a stat-validated cache, so editing the file takes effect
 * on the next lifecycle event without restarting the editor.
 * @param {{promptFile: string, brand?: string}} config - resolved config.
 * @returns {ReturnType<typeof parseBank>}
 */
export function readBank(config) {
  const file = config.promptFile
  let stat
  try {
    stat = statSync(file)
  } catch {
    return emptyBank(`prompt bank not found: ${file}`)
  }
  const cached = bankCache.get(file)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.brand === config.brand) {
    return cached.bank
  }
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    return emptyBank(`prompt bank unreadable: ${error?.message ?? error}`)
  }
  const bank = parseBank(raw, { brand: config.brand })
  bankCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, brand: config.brand, bank })
  return bank
}

/**
 * A parse result that contributes nothing, carrying the reason as a warning.
 * @param {string} reason - why the bank is empty.
 * @returns {ReturnType<typeof parseBank>}
 */
function emptyBank(reason) {
  return {
    blocks: new Map(),
    order: [],
    routes: new Map(),
    orders: new Map(),
    warnings: [reason],
    composed: '',
    bytes: 0,
  }
}

/** Drop cached parses (tests / verification after a forced rewrite). */
export function resetBankCache() {
  bankCache.clear()
}
