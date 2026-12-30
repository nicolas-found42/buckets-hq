import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const read = file => readFileSync(file, 'utf8');
const pages = ['README.md', 'AGENTS.md', 'CLAUDE.md',
  ...readdirSync('docs').filter(file => file.endsWith('.md')).map(file => 'docs/' + file)];
const entries = read('docs/cli.md').split(/^### /m).slice(1);
const names = entries.map(entry => entry.split('\n')[0]);
const slug = name => name.toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-');
const urls = pages.flatMap(file => [
  file,
  ...Array.from(read(file).matchAll(/^#+ (.+)$/gm), m => file + '#' + slug(m[1])),
  ...Array.from(read(file).matchAll(/<a id="([^"]+)">/g), m => file + '#' + m[1]),
]);

test('documentation preserves published headings and resolves local links', () => {
  assert.deepEqual(urls.sort(), read('docs/urls.txt').trim().split('\n').sort());
  for (const file of pages) {
    for (const [, link] of read(file).matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(link)) continue;
      const [target, anchor] = link.split('#');
      const page = target ? path.join(path.dirname(file), target) : file;
      assert.ok(existsSync(page), file + ' links to missing ' + page);
      if (anchor) assert.ok(urls.includes(page + '#' + anchor), file + ' has broken link ' + link);
    }
  }
});

test('the command reference matches CLI help, database operations and options', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'hq-docs-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const help = execFileSync(process.execPath, ['hq.mjs'], { encoding: 'utf8', env: { HQ_ROOT: root } });
  const commands = new Set(Array.from(help.matchAll(/^  ([\w-]+) /gm), m => m[1]));
  const source = read('hq.mjs');
  const handlers = Array.from(source.matchAll(/^  '?([\w-]+)'?: async \(\) =>/gm), m => m[1]);
  assert.deepEqual([...commands].sort(), handlers.sort(), 'CLI help must match command handlers');
  const operations = Array.from(source.matchAll(/sub === '([a-z]+)'/g), m => 'db ' + m[1]);
  assert.deepEqual([...names].sort(), [...commands, ...operations].sort());
  for (const entry of entries) {
    const [name, , signature] = entry.split('\n');
    assert.ok(signature.startsWith('`' + name), name + ' needs a usage line');
    assert.match(entry, /\]\(README\.md#/, name + ' needs a link to Learn');
  }
  const flags = text => [...new Set(text.match(/--[a-z][a-z-]*/g))].sort();
  assert.deepEqual(flags(entries.map(entry => entry.split('\n')[2]).join('\n')), flags(source));
});

test('shell examples parse and command mentions link to the right entry', () => {
  for (const file of pages.filter(file => file !== 'docs/cli.md')) {
    const md = read(file);
    for (const [, lang, code] of md.matchAll(/^```(\w*)\n([\s\S]*?)^```/gm)) {
      assert.equal(lang, 'sh', file);
      execFileSync('sh', ['-n'], { input: code });
    }
    for (const [call, command, sub] of md.matchAll(/node hq\.mjs ([\w-]+)(?: (\w+))?/g)) {
      const name = command === 'db' && sub ? 'db ' + sub : command;
      assert.ok(names.includes(name), file + ' has unknown command ' + call);
    }
    for (const [, command, sub, link] of md.matchAll(/`node hq\.mjs ([\w-]+)(?: (\w+))?[^`]*`(?:\]\(([^)]+)\))?/g)) {
      const name = command === 'db' && sub ? 'db ' + sub : command;
      assert.ok(link?.endsWith('cli.md#' + slug(name)), file + ' needs a link for ' + name);
    }
  }
});
