import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { root } from './helper.mjs';

const {
  HQ_TOOL_NAMES, WRITER_ORDER, WRITERS, clearWriterCatalogCache, isWriter,
  normalizeModel, parseWriterStreamLine, prepareDraftRun, prepareRefineRun, writerCatalog,
} = await import('../lib/writers.mjs');
const { saveSettings, settings } = await import('../lib/creation-settings.mjs');

test('writer registry and model normalization validate all four writers and prevent cross-provider routing', () => {
  assert.deepEqual(WRITER_ORDER, ['codex', 'claude', 'antigravity', 'opencode-go']);
  for (const w of WRITER_ORDER) assert.equal(isWriter(w), true);
  assert.equal(isWriter('unknown'), false);
  assert.equal(WRITERS.antigravity, 'Antigravity');
  assert.equal(WRITERS['opencode-go'], 'OpenCode Go');

  assert.equal(normalizeModel('codex', ''), '');
  assert.equal(normalizeModel('codex', 'gpt-6.2-sol'), 'gpt-6.2-sol');
  assert.equal(normalizeModel('claude', 'opus'), 'opus');
  assert.equal(normalizeModel('antigravity', 'gemini-4-neon-xhigh'), 'gemini-4-neon-xhigh');
  assert.equal(normalizeModel('opencode-go', 'deepseek-v4.1-flash'), 'opencode-go/deepseek-v4.1-flash');
  assert.equal(normalizeModel('opencode-go', 'opencode-go/glm-5.4'), 'opencode-go/glm-5.4');

  assert.throws(() => normalizeModel('codex', '--bad-flag'), /valid model/);
  assert.throws(() => normalizeModel('claude', 'bad model with spaces'), /valid model/);
  assert.throws(() => normalizeModel('opencode-go', 'anthropic/claude-opus-5-5'), /OpenCode Go model/);
  assert.throws(() => normalizeModel('opencode-go', 'opencode-go/'), /OpenCode Go model/);
  assert.throws(() => normalizeModel('opencode-go', 'opencode-go/a/b'), /OpenCode Go model/);
});

test('creation settings allow antigravity and opencode-go with optional dailyModel', async () => {
  const saved = await saveSettings({ dailyWriter: 'opencode-go', dailyModel: 'glm-5.4', jevRequests: 20, jevDollars: 0.2 });
  assert.equal(saved.dailyWriter, 'opencode-go');
  assert.equal(saved.dailyModel, 'opencode-go/glm-5.4');
  assert.deepEqual(await settings(), saved);

  const agy = await saveSettings({ dailyWriter: 'antigravity', dailyModel: 'gemini-4-neon-high', jevRequests: 15, jevDollars: 0.15 });
  assert.equal(agy.dailyWriter, 'antigravity');
  assert.equal(agy.dailyModel, 'gemini-4-neon-high');

  const blank = await saveSettings({ dailyWriter: '', dailyModel: 'opus', jevRequests: 10, jevDollars: 0.1 });
  assert.equal(blank.dailyWriter, '');
  assert.equal(blank.dailyModel, '');

  await assert.rejects(saveSettings({ dailyWriter: 'opencode-go', dailyModel: 'openai/gpt-5', jevRequests: 10, jevDollars: 0.1 }), /OpenCode Go/);
  await assert.rejects(saveSettings({ dailyWriter: 'nope', dailyModel: '', jevRequests: 10, jevDollars: 0.1 }), /daily writer/);
});

test('writerCatalog discovers models from local caches and CLIs and falls back cleanly on auth errors', async t => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'hq-home-'));
  const oldHome = process.env.HOME;
  const oldProbe = process.env.HQ_DISABLE_CLI_MODEL_PROBE;
  t.after(() => {
    process.env.HOME = oldHome;
    if (oldProbe === undefined) delete process.env.HQ_DISABLE_CLI_MODEL_PROBE;
    else process.env.HQ_DISABLE_CLI_MODEL_PROBE = oldProbe;
    clearWriterCatalogCache();
    rmSync(fakeHome, { recursive: true, force: true });
  });

  process.env.HOME = fakeHome;
  delete process.env.HQ_DISABLE_CLI_MODEL_PROBE;
  mkdirSync(path.join(fakeHome, '.local/bin'), { recursive: true });
  mkdirSync(path.join(fakeHome, '.codex'), { recursive: true });
  mkdirSync(path.join(fakeHome, '.claude'), { recursive: true });
  mkdirSync(path.join(fakeHome, '.gemini/antigravity-cli'), { recursive: true });
  mkdirSync(path.join(fakeHome, '.config/opencode'), { recursive: true });

  writeFileSync(path.join(fakeHome, '.codex/config.toml'), 'model = "gpt-6.2-sol"\n');
  writeFileSync(path.join(fakeHome, '.codex/models_cache.json'), JSON.stringify({
    models: [
      { slug: 'gpt-6.3-astra', display_name: 'GPT-6.3-Astra', visibility: 'list' },
      { slug: 'gpt-hidden', display_name: 'Hidden', visibility: 'hide' },
      { slug: 'gpt-6.2-sol', display_name: 'GPT-6.2-Sol', visibility: 'list' },
    ],
  }));
  writeFileSync(path.join(fakeHome, '.claude/settings.json'), JSON.stringify({ model: 'opus' }));
  writeFileSync(path.join(fakeHome, '.claude/stats-cache.json'), JSON.stringify({ modelUsage: { 'claude-opus-5-5': {} } }));
  writeFileSync(path.join(fakeHome, '.gemini/antigravity-cli/settings.json'), JSON.stringify({ model: 'gemini-4-neon-high' }));
  writeFileSync(path.join(fakeHome, '.config/opencode/opencode.json'), JSON.stringify({ model: 'opencode-go/kimi-k3.1-pro' }));

  for (const bin of ['codex', 'claude']) writeFileSync(path.join(fakeHome, '.local/bin', bin), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  writeFileSync(path.join(fakeHome, '.local/bin/agy'), `#!/bin/sh
if [ "$1" = "models" ]; then
  printf "gemini-4-neon-xhigh           Gemini Neon (XHigh)\\n"
  printf "gemini-helium-high            Gemini Helium (High)\\n"
  exit 0
fi
exit 0
`, { mode: 0o755 });
  writeFileSync(path.join(fakeHome, '.local/bin/opencode'), `#!/bin/sh
if [ "$1" = "models" ]; then
  printf "anthropic/claude-sonnet-5-5\\n"
  printf "opencode-go/deepseek-v4.1-flash\\n"
  printf "opencode-go/kimi-k3.1-pro\\n"
  printf "opencode/big-pickle\\n"
  exit 0
fi
exit 0
`, { mode: 0o755 });

  clearWriterCatalogCache();
  const list = await writerCatalog({ refresh: true });
  const byId = Object.fromEntries(list.map(w => [w.id, w]));

  assert.equal(byId.codex.defaultModel, 'gpt-6.2-sol');
  assert.deepEqual(byId.codex.models.map(m => m.id), ['gpt-6.3-astra', 'gpt-6.2-sol']);

  assert.equal(byId.claude.defaultModel, 'opus');
  assert.ok(byId.claude.models.some(m => m.id === 'opus'));
  assert.ok(byId.claude.models.some(m => m.id === 'claude-opus-5-5'));

  assert.equal(byId.antigravity.defaultModel, 'gemini-4-neon-high');
  assert.deepEqual(byId.antigravity.models.map(m => m.id), ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-helium-high']);

  assert.equal(byId['opencode-go'].defaultModel, 'opencode-go/kimi-k3.1-pro');
  assert.deepEqual(byId['opencode-go'].models, [
    { id: 'opencode-go/deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' },
    { id: 'opencode-go/kimi-k3.1-pro', label: 'kimi-k3.1-pro' },
  ]);

  // Simulate agy not signed in -> falls back to curated Antigravity model catalog.
  writeFileSync(path.join(fakeHome, '.local/bin/agy'), '#!/bin/sh\necho "Error: Please sign in" >&2\nexit 1\n', { mode: 0o755 });
  const fallback = await writerCatalog({ refresh: true });
  const agyEntry = fallback.find(w => w.id === 'antigravity');
  assert.ok(agyEntry.models.some(m => m.id === 'gemini-4-neon-xhigh'));
  assert.ok(agyEntry.models.some(m => m.id === 'gemini-pro-orchestrator-neon'));
});

test('prepareDraftRun and prepareRefineRun isolate Antigravity and OpenCode Go cleanly without writing secrets to disk', async t => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'hq-run-home-'));
  const workDir = mkdtempSync(path.join(tmpdir(), 'hq-run-work-'));
  const oldHome = process.env.HOME;
  const oldGoKey = process.env.OPENCODE_GO_API_KEY;
  const oldOcKey = process.env.OPENCODE_API_KEY;
  t.after(() => {
    process.env.HOME = oldHome;
    if (oldGoKey === undefined) delete process.env.OPENCODE_GO_API_KEY;
    else process.env.OPENCODE_GO_API_KEY = oldGoKey;
    if (oldOcKey === undefined) delete process.env.OPENCODE_API_KEY;
    else process.env.OPENCODE_API_KEY = oldOcKey;
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(workDir, { recursive: true, force: true });
  });

  process.env.HOME = fakeHome;
  process.env.OPENCODE_GO_API_KEY = 'secret-go-token-never-on-disk';
  delete process.env.OPENCODE_API_KEY;

  mkdirSync(path.join(fakeHome, '.local/bin'), { recursive: true });
  mkdirSync(path.join(fakeHome, '.gemini/config'), { recursive: true });
  writeFileSync(path.join(fakeHome, '.gemini/config/mcp_config.json'), JSON.stringify({
    mcpServers: { firecrawl: { command: 'x' }, jev: { command: 'y' } },
  }));
  for (const bin of ['agy', 'opencode', 'codex', 'claude']) {
    writeFileSync(path.join(fakeHome, '.local/bin', bin), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  }

  // Antigravity draft run
  const agyDir = path.join(workDir, 'agy-draft');
  mkdirSync(agyDir, { recursive: true });
  const agyRun = await prepareDraftRun({
    writer: 'antigravity',
    model: 'gemini-4-neon-xhigh',
    dir: agyDir,
    key: 'job-123',
    toolsPath: '/tmp/writer-tools.mjs',
    promptText: 'Make a post about Jokic',
    envKeys: ['HQ_ROOT', 'OPENCODE_GO_API_KEY'],
  });
  assert.equal(agyRun.effectiveModel, 'gemini-4-neon-xhigh');
  assert.ok(agyRun.args.includes('--no-server'));
  assert.ok(agyRun.args.includes('--input-format'));
  assert.ok(agyRun.args.includes('--model'));
  assert.equal(agyRun.args[agyRun.args.indexOf('--model') + 1], 'gemini-4-neon-xhigh');
  const agySettings = JSON.parse(agyRun.args[agyRun.args.indexOf('--settings') + 1]);
  assert.deepEqual(agySettings.permissions.allow, ['mcp(hq/*)']);
  assert.ok(agySettings.permissions.deny.includes('command(*)'));
  assert.ok(agySettings.permissions.deny.includes('mcp(firecrawl/*)'));
  assert.ok(agySettings.permissions.deny.includes('mcp(jev/*)'));
  assert.ok(agySettings.trustedWorkspaces.includes(agyDir));
  const agyMcpRaw = readFileSync(path.join(agyDir, '.agents/mcp_config.json'), 'utf8');
  assert.doesNotMatch(agyMcpRaw, /secret-go-token/);
  const agyMcp = JSON.parse(agyMcpRaw);
  for (const toolName of HQ_TOOL_NAMES) assert.deepEqual(agyMcp.mcpServers.hq.tools[toolName], { eager: true });
  assert.deepEqual(JSON.parse(agyRun.stdin), { event: 'user', message: { content: 'Make a post about Jokic' } });

  // OpenCode Go draft run
  const ocDir = path.join(workDir, 'oc-draft');
  mkdirSync(ocDir, { recursive: true });
  const ocRun = await prepareDraftRun({
    writer: 'opencode-go',
    model: 'deepseek-v4.1-flash',
    dir: ocDir,
    key: 'job-456',
    toolsPath: '/tmp/writer-tools.mjs',
    promptText: 'Make a post about Curry',
    envKeys: ['HQ_ROOT', 'OPENCODE_GO_API_KEY'],
  });
  assert.equal(ocRun.effectiveModel, 'opencode-go/deepseek-v4.1-flash');
  assert.deepEqual(ocRun.args, ['run', '--standalone', '--format', 'json', '--archived', '--model', 'opencode-go/deepseek-v4.1-flash']);
  assert.equal(ocRun.env.XDG_CONFIG_HOME, ocDir);
  assert.equal(ocRun.env.OPENCODE_API_KEY, 'secret-go-token-never-on-disk');
  const ocCfgRaw = readFileSync(path.join(ocDir, 'opencode.json'), 'utf8');
  assert.doesNotMatch(ocCfgRaw, /secret-go-token/);
  const ocCfg = JSON.parse(ocCfgRaw);
  assert.equal(ocCfg.mcp.servers.hq.codemode, false);
  assert.equal(ocCfg.mcp.servers.hq.environment.OPENCODE_GO_API_KEY, '{env:OPENCODE_GO_API_KEY}');
  assert.deepEqual(ocCfg.permissions, [
    { action: '*', resource: '*', effect: 'deny' },
    { action: 'hq_*', resource: '*', effect: 'allow' },
  ]);

  // Antigravity & OpenCode Go refine parsers
  const agyRefDir = path.join(workDir, 'agy-ref');
  mkdirSync(agyRefDir, { recursive: true });
  const agyRefine = await prepareRefineRun({
    writer: 'antigravity', model: 'gemini-helium-high', dir: agyRefDir,
    schema: { type: 'object' }, specPath: path.join(agyRefDir, 'schema.json'), resultPath: path.join(agyRefDir, 'out.json'),
    promptText: 'Refine this',
  });
  const agyOut = await agyRefine.parseOutput(
    '{"event":"init","init":{"model":"gemini-helium-high"}}\n' +
    '{"event":"result","result":{"status":"SUCCESS","structured_output":{"title":"T","angle":"A","facts":[],"check":""}}}\n'
  );
  assert.equal(agyOut.title, 'T');
  await assert.rejects(agyRefine.parseOutput('{"event":"result","result":{"status":"ERROR","error":"auth required"}}'), /auth required/);

  const ocRefDir = path.join(workDir, 'oc-ref');
  mkdirSync(ocRefDir, { recursive: true });
  const ocRefine = await prepareRefineRun({
    writer: 'opencode-go', model: 'glm-5.4', dir: ocRefDir,
    schema: { type: 'object' }, specPath: path.join(ocRefDir, 'schema.json'), resultPath: path.join(ocRefDir, 'out.json'),
    promptText: 'Refine this',
  });
  const ocCfgRef = JSON.parse(readFileSync(path.join(ocRefDir, 'opencode.json'), 'utf8'));
  assert.equal(ocCfgRef.mcp, undefined);
  assert.deepEqual(ocCfgRef.permissions, [{ action: '*', resource: '*', effect: 'deny' }]);
  const ocOut = await ocRefine.parseOutput(
    '{"type":"text","part":{"type":"text","text":"```json\\n{\\"title\\":\\"G\\",\\"angle\\":\\"B\\",\\"facts\\":[],\\"check\\":\\"\\"}\\n```"}}\n'
  );
  assert.equal(ocOut.title, 'G');
  await assert.rejects(ocRefine.parseOutput('{"type":"error","error":{"message":"Model unavailable"}}'), /Model unavailable/);
});

test('parseWriterStreamLine extracts resolved model and text across all four CLI stream formats', () => {
  assert.deepEqual(parseWriterStreamLine('{"type":"assistant","message":{"model":"claude-opus-5-5"}}'), { resolvedModel: 'claude-opus-5-5', text: '' });
  assert.deepEqual(parseWriterStreamLine('{"type":"turn.failed","error":{"message":"usage limit"}}'), { resolvedModel: '', text: 'usage limit' });
  assert.deepEqual(parseWriterStreamLine('{"event":"init","init":{"model":"gemini-4-neon-xhigh"}}'), { resolvedModel: 'gemini-4-neon-xhigh', text: '' });
  assert.deepEqual(parseWriterStreamLine('{"event":"result","result":{"status":"ERROR","error":"authentication failed"}}'), { resolvedModel: '', text: 'authentication failed' });
  assert.deepEqual(parseWriterStreamLine('{"type":"error","error":{"message":"Model unavailable: opencode-go/bad"}}'), { resolvedModel: '', text: 'Model unavailable: opencode-go/bad' });
  assert.deepEqual(parseWriterStreamLine('{"type":"text","part":{"text":"Draft saved."}}'), { resolvedModel: '', text: 'Draft saved.' });
});

test('dashboard writer-model picker syncs models on writer change and preserves per-writer memory', async () => {
  // Lightweight DOM/storage harness to verify dashboard/writers.js state transitions.
  const storeMap = new Map();
  globalThis.localStorage = {
    getItem: k => storeMap.has(k) ? storeMap.get(k) : null,
    setItem: (k, v) => storeMap.set(k, String(v)),
  };
  globalThis.Option = class {
    constructor(text, value = text) { this.text = text; this.value = value; this.disabled = false; }
  };
  class FakeSelect {
    constructor() { this.options = []; this.value = ''; this.disabled = false; this.isConnected = true; this._listeners = {}; }
    replaceChildren() { this.options = []; }
    add(opt) { this.options.push(opt); }
    addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
    emit(ev) { for (const fn of this._listeners[ev] || []) fn(); }
  }
  const catalogPayload = {
    writers: [
      { id: 'codex', label: 'Codex', installed: true, defaultModel: 'gpt-6.3-astra', models: [{ id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' }, { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' }] },
      { id: 'claude', label: 'Claude', installed: true, defaultModel: 'sonnet', models: [{ id: 'sonnet', label: 'Sonnet (latest)' }, { id: 'opus', label: 'Opus (latest)' }] },
      { id: 'antigravity', label: 'Antigravity', installed: false, defaultModel: '', models: [{ id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' }] },
      { id: 'opencode-go', label: 'OpenCode Go', installed: true, defaultModel: 'opencode-go/deepseek-v4.1-flash', models: [{ id: 'opencode-go/deepseek-v4.1-flash', label: 'deepseek-v4.1-flash' }, { id: 'opencode-go/glm-5.4', label: 'glm-5.4' }] },
    ],
  };
  globalThis.fetch = async () => new Response(JSON.stringify(catalogPayload), { status: 200, headers: { 'content-type': 'application/json' } });

  const { wireWriterModel, rememberWriter, retryModelFor, savedModel, savedWriter } = await import('../dashboard/writers.js');
  rememberWriter('codex', 'gpt-6.2-sol');
  rememberWriter('opencode-go', 'opencode-go/glm-5.4');

  // Retry restores requestedModel/model only when the retry writer is still selected.
  const goRetry = { writer: 'opencode-go', requestedModel: 'opencode-go/glm-5.4', model: 'opencode-go/glm-5.4' };
  const fallbackPick = savedWriter(goRetry.writer, ['codex', 'claude']);
  assert.equal(fallbackPick, 'codex');
  assert.equal(retryModelFor(goRetry, fallbackPick), '');
  assert.equal(retryModelFor(goRetry, fallbackPick) || savedModel(fallbackPick), 'gpt-6.2-sol');
  assert.equal(retryModelFor(goRetry, 'opencode-go'), 'opencode-go/glm-5.4');
  assert.equal(retryModelFor({ writer: 'codex', model: 'provider default' }, 'codex'), '');
  assert.equal(retryModelFor({ writer: 'codex', model: 'gpt-6.3-astra' }, 'codex'), 'gpt-6.3-astra');

  // Wiring the picker with the fallback writer never injects the removed writer's model.
  const fbW = new FakeSelect(), fbM = new FakeSelect();
  const { ready: rFallback } = wireWriterModel(fbW, fbM, {
    initialWriter: fallbackPick,
    initialModel: retryModelFor(goRetry, fallbackPick) || savedModel(fallbackPick),
    available: ['codex', 'claude'],
    disableMissing: true,
  });
  await rFallback;
  assert.equal(fbW.value, 'codex');
  assert.equal(fbM.value, 'gpt-6.2-sol');
  assert.equal(fbM.options.some(o => o.value === 'opencode-go/glm-5.4'), false);

  const wSel = new FakeSelect(), mSel = new FakeSelect();
  const { ready } = wireWriterModel(wSel, mSel, { initialWriter: 'codex', initialModel: 'gpt-6.2-sol', disableMissing: true });
  await ready;

  assert.equal(wSel.value, 'codex');
  assert.equal(wSel.options.find(o => o.value === 'antigravity').disabled, true);
  assert.match(wSel.options.find(o => o.value === 'antigravity').text, /not installed/);
  assert.equal(mSel.value, 'gpt-6.2-sol');
  assert.equal(mSel.options[0].text, 'Default (GPT-6.3-Astra)');

  // Switch to OpenCode Go -> automatically restores OpenCode Go's saved model and lists Go models.
  wSel.value = 'opencode-go';
  wSel.emit('change');
  assert.equal(mSel.value, 'opencode-go/glm-5.4');
  assert.equal(mSel.options[0].text, 'Default (deepseek-v4.1-flash)');

  // Creation settings blank mode disables model select when no daily writer is chosen.
  const dw = new FakeSelect(), dm = new FakeSelect();
  const { ready: r2 } = wireWriterModel(dw, dm, { initialWriter: '', initialModel: '', includeBlank: true, rememberPerWriter: false });
  await r2;
  assert.equal(dw.value, '');
  assert.equal(dm.disabled, true);
  dw.value = 'opencode-go';
  dw.emit('change');
  assert.equal(dm.disabled, false);
  assert.equal(dm.value, ''); // does not leak manual localStorage model into Creation settings
});

test('idea unsaved-edits check ignores unnamed inline writer/model pickers while catching real edits', async () => {
  const { hasUnsavedFormEdits } = await import('../dashboard/form-state.js');
  const { wireWriterModel } = await import('../dashboard/writers.js');

  const storeMap = new Map([
    ['writer', 'claude'],
    ['writerModels', JSON.stringify({ claude: 'opus', codex: 'gpt-6.3-astra' })],
  ]);
  globalThis.localStorage = {
    getItem: k => storeMap.has(k) ? storeMap.get(k) : null,
    setItem: (k, v) => storeMap.set(k, String(v)),
  };
  globalThis.Option = class {
    constructor(text, value = text, defaultSelected = false, selected = false) {
      this.text = text;
      this.value = value;
      this.defaultSelected = defaultSelected;
      this.selected = selected;
      this.disabled = false;
    }
  };
  class FakeSelect {
    constructor(name = '') {
      this.tagName = 'SELECT';
      this.name = name;
      this.options = [];
      this.value = '';
      this.disabled = false;
      this.isConnected = true;
      this._listeners = {};
    }
    replaceChildren() { this.options = []; }
    add(opt) { this.options.push(opt); }
    addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
    emit(ev) { for (const fn of this._listeners[ev] || []) fn(); }
  }

  const writerSel = new FakeSelect(''); // unnamed inline Refine writer picker
  const modelSel = new FakeSelect('');  // unnamed inline Refine model picker
  const { ready } = wireWriterModel(writerSel, modelSel, { initialWriter: 'claude', initialModel: 'opus' });
  await ready;

  // Initial options mark defaultSelected on the chosen initial writer/model.
  assert.equal(writerSel.options.find(o => o.value === 'claude')?.defaultSelected, true);
  assert.equal(writerSel.options.find(o => o.value === 'codex')?.defaultSelected, false);
  assert.equal(modelSel.options.find(o => o.value === 'opus')?.defaultSelected, true);

  const statusSel = new FakeSelect('status');
  statusSel.add(new Option('New', 'new', true, true));
  statusSel.add(new Option('Working on it', 'developing', false, false));
  statusSel.value = 'new';

  const titleInput = { tagName: 'INPUT', name: 'title', value: 'Unedited title', defaultValue: 'Unedited title' };
  const bodyArea = { tagName: 'TEXTAREA', name: 'body', value: 'Unedited body', defaultValue: 'Unedited body' };
  const form = { elements: [titleInput, bodyArea, statusSel, writerSel, modelSel] };

  // Unedited idea must NEVER be reported dirty when writer/model differ from options[0].
  assert.equal(hasUnsavedFormEdits(form), false);

  // Changing the unnamed inline Refine writer/model selectors also must NOT mark the idea dirty.
  writerSel.value = 'opencode-go';
  writerSel.emit('change');
  modelSel.value = 'opencode-go/glm-5.4';
  modelSel.emit('change');
  assert.equal(hasUnsavedFormEdits(form), false);

  // Editing any real named idea field MUST still be detected as unsaved.
  titleInput.value = 'Edited title';
  assert.equal(hasUnsavedFormEdits(form), true);
  titleInput.value = 'Unedited title';
  assert.equal(hasUnsavedFormEdits(form), false);

  statusSel.value = 'developing';
  assert.equal(hasUnsavedFormEdits(form), true);
});
