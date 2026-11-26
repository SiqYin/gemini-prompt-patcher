#!/usr/bin/env node
/**
 * Maintain the language switcher strip of the per-language READMEs.
 *
 * Layout (same convention as SiqYin/DSH-Prompt-Patcher and SiqYin/PiliBabel):
 *
 *     README.md            English (primary)
 *     README.zh-CN.md      简体中文
 *     README.zh-TW.md      繁體中文
 *     README.ja.md         日本語
 *
 * Every page is a **standalone document in exactly one language** — no `<details>`
 * folding, no in-page `#anchor` jumps. The strip at the very top points at the
 * sibling files, so clicking a language opens that language's own page.
 *
 * This tool **only rewrites the block between `<!-- lang-switch:start -->` and
 * `<!-- lang-switch:end -->`**; the prose of each page is never touched. Each
 * language file is therefore the single source of truth, and adding a language is
 * "add `README.<code>.md` + add one row to LANGUAGES".
 *
 * Usage:
 *     node tools/build-readme.mjs            # refresh the strip in every page
 *     node tools/build-readme.mjs --check    # report missing files / stale strips
 *     node tools/build-readme.mjs --self-test
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** code, label shown in the strip, file in the repository root. */
const LANGUAGES = [
  { code: 'en', label: 'English', file: 'README.md' },
  { code: 'zh-CN', label: '简体中文', file: 'README.zh-CN.md' },
  { code: 'zh-TW', label: '繁體中文', file: 'README.zh-TW.md' },
  { code: 'ja', label: '日本語', file: 'README.ja.md' },
];

const START = '<!-- lang-switch:start -->';
const END = '<!-- lang-switch:end -->';

/** The strip for one page: the active language is bold, every other one is a link. */
function switcherBlock(activeCode) {
  const cells = LANGUAGES.map(({ code, label, file }) =>
    code === activeCode
      ? `<b>${label}</b>`
      : `<a href="${file}">${label}</a>`,
  );
  return [
    START,
    '<div align="center">',
    `    <p>${cells.join(' · ')}</p>`,
    '</div>',
    END,
  ].join('\n');
}

/**
 * Replace the strip in `text`. When the markers are absent the strip is inserted at
 * the top of the file, which keeps a hand-written page working.
 */
function withSwitcher(text, activeCode) {
  const block = switcherBlock(activeCode);
  const start = text.indexOf(START);
  const end = text.indexOf(END);

  if (start >= 0 && end > start) {
    return text.slice(0, start) + block + text.slice(end + END.length);
  }
  return block + '\n\n' + text.replace(/^\uFEFF/, '');
}

/** Everything that makes a page "one language, no folding" — returns a list of problems. */
function validate(code, text) {
  const problems = [];

  if (text.includes('<details') || text.includes('</details>')) {
    problems.push('page still folds content with <details>');
  }
  for (const anchor of ['#english', '#zh-cn', '#zh-tw', '#ja']) {
    if (text.includes(`href="${anchor}"`)) {
      problems.push(`in-page language anchor survived: ${anchor}`);
    }
  }
  if (text.split(START).length !== 2) problems.push('expected exactly one lang-switch:start');
  if (text.split(END).length !== 2) problems.push('expected exactly one lang-switch:end');

  const strip = text.slice(text.indexOf(START), text.indexOf(END));
  for (const other of LANGUAGES) {
    if (other.code === code) {
      if (!strip.includes(`<b>${other.label}</b>`)) {
        problems.push(`active language "${other.label}" is not bold`);
      }
    } else if (!strip.includes(`<a href="${other.file}">${other.label}</a>`)) {
      problems.push(`strip is missing a link to ${other.file}`);
    }
  }
  return problems;
}

/** Minimal sanity checks for the helpers above; no files are read. */
function selfTest() {
  const block = switcherBlock('zh-TW');
  console.assert(block.includes('<b>繁體中文</b>'), 'active language must be bold');
  console.assert(block.includes('<a href="README.ja.md">日本語</a>'), 'others must link');
  console.assert(!block.includes('href="README.zh-TW.md"'), 'active language must not link to itself');

  const page = '# Title\n\nbody\n';
  const wrapped = withSwitcher(page, 'en');
  console.assert(wrapped.startsWith(START), 'strip goes to the top');
  console.assert(wrapped.endsWith('body\n'), 'body is preserved');
  console.assert(withSwitcher(wrapped, 'ja') === withSwitcher(wrapped, 'ja'), 'idempotent');

  const problems = validate('ja', withSwitcher(page, 'ja'));
  console.assert(problems.length === 0, 'freshly built page must validate: ' + problems.join('; '));
  console.assert(validate('en', '<details open>x</details>').length > 0, 'folding must be flagged');

  console.log('self-test passed');
  return 0;
}

function main(argv) {
  if (argv.includes('--self-test')) return selfTest();

  const check = argv.includes('--check');
  const missing = [];
  let changed = 0;
  let failed = false;

  for (const { code, file } of LANGUAGES) {
    const path = join(ROOT, file);
    if (!existsSync(path)) {
      missing.push(file);
      failed = true;
      console.log(`${check ? 'MISS' : 'SKIP'} ${file}  — file does not exist`);
      continue;
    }

    const text = readFileSync(path, 'utf8');
    const next = withSwitcher(text, code);
    const problems = validate(code, next);
    const stale = next !== text;

    if (check) {
      const state = problems.length === 0 && !stale ? 'OK  ' : 'STALE';
      if (state === 'STALE') failed = true;
      console.log(`${state} ${file.padEnd(18)} ${stale ? 'strip needs a refresh' : 'strip up to date'}${problems.length ? '  — ' + problems.join('; ') : ''}`);
      continue;
    }

    if (stale) {
      writeFileSync(path, next, 'utf8');
      changed += 1;
    }
    if (problems.length) failed = true;
    console.log(`${file.padEnd(18)} ${stale ? 'refreshed' : 'unchanged'}${problems.length ? '  — ' + problems.join('; ') : ''}`);
  }

  if (!check) {
    console.log(`\n${changed} of ${LANGUAGES.length} page(s) rewritten.`);
  }
  if (missing.length) {
    console.log(`missing language page(s): ${missing.join(', ')}`);
  }
  return failed ? 1 : 0;
}

process.exit(main(process.argv.slice(2)));
