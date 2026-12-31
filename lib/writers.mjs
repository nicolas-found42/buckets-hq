// Shared writer registry, model catalog, validation and CLI invocation builders for
// Codex, Claude, Antigravity (agy) and OpenCode Go (opencode).
import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { codexArgs, PLACES, program } from './codex.mjs';
import { parseJsonObject } from './profile-llm.mjs';
import { goKey } from './usage.mjs';

const execFileAsync = promisify(execFile);
const fail = (code, msg) => Object.assign(new Error(msg), { code });

export const WRITER_ORDER = ['codex', 'claude', 'antigravity', 'opencode-go'];
export const WRITERS = {
  codex: 'Codex',
  claude: 'Claude',
  antigravity: 'Antigravity',
  'opencode-go': 'OpenCode Go',
};
export const WRITER_BIN = {
  codex: 'codex',
  claude: 'claude',
  antigravity: 'agy',
  'opencode-go': 'opencode',
};
export const WRITER_LOGIN = {
  codex: 'codex',
  claude: 'claude',
  antigravity: 'agy login',
  'opencode-go': 'opencode auth login',
};
export const HQ_TOOL_NAMES = [
  'research_brief', 'directions', 'storyboard', 'captions',
  'search_web', 'read_page', 'query_nba_stats', 'resolve_franchise',
  'get_bref_page', 'check_facts', 'find_photos', 'look_at_photos',
  'save_photo', 'cut_out', 'find_clips', 'look_at_clips',
  'compare_covers', 'save_draft', 'fix_wording', 'give_up',
];

const DEFAULT_OPENCODE_GO_MODEL = 'opencode-go/deepseek-v4.1-flash';
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/#-]{0,119}$/;
const NON_SECRET_ENV_KEYS = ['HQ_ROOT', 'CHROME_PATH', 'NBA_WAREHOUSE_PATH', 'BREF_CACHE_DIR', 'BREF_SHARED_CACHE'];

const FALLBACK_MODELS = {
  codex: [
    { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
    { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
    { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol' },
    { id: 'gpt-6-luna', label: 'GPT-6-Luna' },
    { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna' },
  ],
  claude: [
    { id: 'sonnet', label: 'Sonnet (latest)' },
    { id: 'opus', label: 'Opus (latest)' },
    { id: 'haiku', label: 'Haiku (latest)' },
    { id: 'fable', label: 'Fable (latest)' },
  ],
  antigravity: [
    { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' },
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
    { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
    { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
    { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
    { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)' },
    { id: 'gemini-helium-high', label: 'Gemini Helium (High)' },
    { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)' },
    { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
    { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini Hydrogen (XHigh)' },
    { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)' },
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)' },
    { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
    { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' },
    { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)' },
    { id: 'gemini-4-argon-high', label: 'Gemini Argon (High)' },
  ],
  'opencode-go': [
    'deepseek-v4.1-flash',
    'deepseek-v4.1-flash-fast',
    'deepseek-v4-pro',
    'glm-5.4',
    'glm-5.3',
    'kimi-k3.1-pro',
    'kimi-k3',
    'minimax-m4',
    'minimax-m3',
    'qwen4-max',
    'qwen3.8-max',
    'gpt-6-luna',
    'claude-haiku-5-5',
    'gemini-4-argon',
    'grok-4.7',
  ].map(slug => ({ id: `opencode-go/${slug}`, label: slug })),
};

export const isWriter = writer => typeof writer === 'string' && Object.hasOwn(WRITERS, writer);
export const writerProgram = writer => isWriter(writer) ? program(WRITER_BIN[writer]) : undefined;
export const writers = () => WRITER_ORDER.filter(writerProgram);
export const writerListText = () => 'Codex, Claude, Antigravity or OpenCode Go';

export function normalizeModel(writer, model) {
  if (model === undefined || model === null) return '';
  if (typeof model !== 'string') throw fail(400, 'Choose a valid model name.');
  const trimmed = model.trim();
  if (!trimmed) return '';
  if (!MODEL_RE.test(trimmed)) throw fail(400, 'Choose a valid model name.');
  if (writer === 'opencode-go') {
    if (trimmed.includes('/')) {
      const [provider, slug, ...extra] = trimmed.split('/');
      if (provider !== 'opencode-go' || !slug || extra.length) throw fail(400, 'Choose an OpenCode Go model.');
      return `opencode-go/${slug}`;
    }
    return `opencode-go/${trimmed}`;
  }
  return trimmed;
}

async function readJsonQuiet(file, fallback = {}) {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    return data && typeof data === 'object' ? data : fallback;
  } catch { return fallback; }
}

async function codexConfiguredModel() {
  const own = await readFile(path.join(homedir(), '.codex/config.toml'), 'utf8').catch(() => '');
  const top = own.split(/^\s*\[/m)[0];
  return top.match(/^model\s*=\s*"([\w.:/-]+)"/m)?.[1] || '';
}

export async function defaultModelFor(writer) {
  if (writer === 'codex') return codexConfiguredModel();
  if (writer === 'claude') {
    const s = await readJsonQuiet(path.join(homedir(), '.claude/settings.json'));
    return typeof s.model === 'string' ? s.model.trim() : '';
  }
  if (writer === 'antigravity') {
    const s = await readJsonQuiet(path.join(homedir(), '.gemini/antigravity-cli/settings.json'));
    return typeof s.model === 'string' ? s.model.trim() : '';
  }
  if (writer === 'opencode-go') {
    const s = await readJsonQuiet(path.join(homedir(), '.config/opencode/opencode.json'));
    if (typeof s.model === 'string' && /^opencode-go\/[A-Za-z0-9._#-]+$/.test(s.model.trim())) return s.model.trim();
    return DEFAULT_OPENCODE_GO_MODEL;
  }
  return '';
}

function dedupeModels(list) {
  const seen = new Set(), out = [];
  for (const item of list) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    out.push({ id: item.id, label: item.label || item.id });
  }
  return out;
}

async function probeCli(bin, args, timeout = 2500) {
  if (!bin || process.env.HQ_DISABLE_CLI_MODEL_PROBE === '1') return '';
  try {
    const { stdout } = await execFileAsync(bin, args, {
      timeout,
      killSignal: 'SIGKILL',
      maxBuffer: 1024 * 1024,
      env: { ...process.env, PATH: [...new Set(PLACES)].join(':') },
    });
    return stdout || '';
  } catch { return ''; }
}

async function discoverModels(writer, bin, configuredDefault) {
  const withDefault = list => {
    const extra = configuredDefault && !list.some(m => m.id === configuredDefault)
      ? [{ id: configuredDefault, label: writer === 'opencode-go' ? configuredDefault.replace(/^opencode-go\//, '') : configuredDefault }]
      : [];
    return dedupeModels([...extra, ...list]);
  };
  if (writer === 'codex') {
    const cache = await readJsonQuiet(path.join(homedir(), '.codex/models_cache.json'), null);
    const raw = Array.isArray(cache) ? cache : Array.isArray(cache?.models) ? cache.models : [];
    const visible = raw.filter(m => m?.slug && m.visibility !== 'hide');
    const items = (visible.length ? visible : raw.filter(m => m?.slug))
      .map(m => ({ id: m.slug, label: m.display_name || m.slug }));
    return withDefault(items.length ? items : FALLBACK_MODELS.codex);
  }
  if (writer === 'claude') {
    const settings = await readJsonQuiet(path.join(homedir(), '.claude/settings.json'));
    const stats = await readJsonQuiet(path.join(homedir(), '.claude/stats-cache.json'));
    const observed = [
      ...Object.keys(settings.modelSettings || {}),
      ...Object.keys(stats.modelUsage || {}),
    ].filter(id => MODEL_RE.test(id)).map(id => ({ id, label: id }));
    return withDefault([...FALLBACK_MODELS.claude, ...observed]);
  }
  if (writer === 'antigravity') {
    const out = await probeCli(bin, ['models'], 2500);
    const parsed = out.split(/\r?\n/).map(line => {
      const m = /^\s*([A-Za-z0-9][A-Za-z0-9._:/-]+)\s{2,}(.+?)\s*$/.exec(line);
      if (!m || /^error:?$/i.test(m[1])) return null;
      return { id: m[1], label: m[2] };
    }).filter(Boolean);
    return withDefault(parsed.length ? parsed : FALLBACK_MODELS.antigravity);
  }
  if (writer === 'opencode-go') {
    const out = await probeCli(bin, ['models'], 3000);
    const parsed = out.split(/\r?\n/).map(line => line.trim())
      .filter(line => /^opencode-go\/[A-Za-z0-9._#-]+$/.test(line))
      .map(id => ({ id, label: id.slice('opencode-go/'.length) }));
    const list = parsed.length ? parsed : FALLBACK_MODELS['opencode-go'];
    return withDefault(list);
  }
  return [];
}

let catalogCache = null;
const CATALOG_TTL_MS = 60_000;
export function clearWriterCatalogCache() { catalogCache = null; }

export async function writerCatalog({ refresh = false } = {}) {
  const cacheKey = `${homedir()}|${process.env.PATH || ''}|${process.env.HQ_DISABLE_CLI_MODEL_PROBE || ''}`;
  if (!refresh && catalogCache && catalogCache.key === cacheKey && Date.now() - catalogCache.at < CATALOG_TTL_MS) {
    return catalogCache.data;
  }
  const data = await Promise.all(WRITER_ORDER.map(async id => {
    const bin = writerProgram(id);
    let defaultModel = await defaultModelFor(id);
    const models = await discoverModels(id, bin, defaultModel);
    if (id === 'opencode-go' && !models.some(m => m.id === defaultModel) && models.length) {
      defaultModel = models[0].id;
    }
    return { id, label: WRITERS[id], installed: Boolean(bin), defaultModel, models };
  }));
  catalogCache = { key: cacheKey, at: Date.now(), data };
  return data;
}

async function agyGlobalMcpDenies() {
  const cfg = await readJsonQuiet(path.join(homedir(), '.gemini/config/mcp_config.json'));
  return Object.keys(cfg.mcpServers || {}).filter(name => name !== 'hq').map(name => `mcp(${name}/*)`);
}

function opencodeEnvPlaceholders(keys) {
  const out = {};
  for (const k of keys) if (process.env[k] !== undefined) out[k] = `{env:${k}}`;
  return out;
}

function agyPathEnv() {
  const out = {};
  for (const k of NON_SECRET_ENV_KEYS) if (process.env[k] !== undefined) out[k] = String(process.env[k]);
  return out;
}

function withOpenCodeAuthEnv(env, dir) {
  const out = { ...env, XDG_CONFIG_HOME: dir };
  const key = out.OPENCODE_API_KEY || goKey();
  if (key) out.OPENCODE_API_KEY = key;
  return out;
}

export async function prepareDraftRun({ writer, model = '', dir, key, toolsPath, promptText, envKeys = [] }) {
  const bin = writerProgram(writer);
  if (!bin) throw fail(409, `${WRITERS[writer] || writer} isn't installed on this Mac.`);
  const explicit = normalizeModel(writer, model);
  const baseEnv = { ...process.env, PATH: [...new Set(PLACES)].join(':'), MCP_TOOL_TIMEOUT: '300000' };
  for (const k of Object.keys(baseEnv)) if (/^CLAUDE/.test(k)) delete baseEnv[k];

  if (writer === 'claude') {
    const effective = explicit || await defaultModelFor('claude');
    const server = { command: process.execPath, args: [toolsPath, key] };
    const args = [
      '-p', ...(effective ? ['--model', effective] : []),
      '--output-format', 'stream-json', '--verbose',
      '--tools', '', '--strict-mcp-config',
      '--mcp-config', JSON.stringify({ mcpServers: { hq: { type: 'stdio', ...server } } }),
      '--allowedTools', 'mcp__hq', '--permission-mode', 'dontAsk',
      '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
    ];
    return { bin, args, env: baseEnv, stdin: promptText, effectiveModel: effective || 'provider default' };
  }

  if (writer === 'codex') {
    const server = { command: process.execPath, args: [toolsPath, key] };
    const args = await codexArgs(dir, {
      ...(explicit && { model: explicit }),
      'mcp_servers.hq.command': server.command,
      'mcp_servers.hq.args': server.args,
      'mcp_servers.hq.env_vars': envKeys,
      'mcp_servers.hq.default_tools_approval_mode': 'approve',
      'mcp_servers.hq.tool_timeout_sec': 300,
      'mcp_servers.hq.startup_timeout_sec': 30,
    });
    const configured = args.find(x => x.startsWith('model='))?.slice(6).replaceAll('"', '');
    return { bin, args, env: baseEnv, stdin: promptText, effectiveModel: explicit || configured || 'provider default' };
  }

  if (writer === 'antigravity') {
    const effective = explicit || await defaultModelFor('antigravity');
    const realDir = await realpath(dir).catch(() => dir);
    const trustedWorkspaces = [...new Set([dir, realDir])];
    const eagerTools = Object.fromEntries(HQ_TOOL_NAMES.map(name => [name, { eager: true }]));
    const mcpEnv = agyPathEnv();
    await mkdir(path.join(dir, '.agents'), { recursive: true });
    await writeFile(path.join(dir, '.agents', 'mcp_config.json'), JSON.stringify({
      mcpServers: {
        hq: {
          command: process.execPath,
          args: [toolsPath, key],
          timeoutSeconds: 300,
          ...(Object.keys(mcpEnv).length && { env: mcpEnv }),
          tools: eagerTools,
        },
      },
    }, null, 2));
    const globalDenies = await agyGlobalMcpDenies();
    const sessionSettings = {
      agentMode: '',
      toolPermission: 'request-review',
      allowNonWorkspaceAccess: false,
      disableSlashCommands: true,
      trustedWorkspaces,
      permissions: {
        allow: ['mcp(hq/*)'],
        deny: [
          'command(*)', 'read_file(*)', 'write_file(*)',
          'read_url(*)', 'execute_url(*)', 'download_url(*)',
          ...globalDenies,
        ],
      },
    };
    const args = [
      '--no-server', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--disable-slash-commands',
      ...(effective ? ['--model', effective] : []),
      '--settings', JSON.stringify(sessionSettings),
    ];
    const stdin = JSON.stringify({ event: 'user', message: { content: promptText } }) + '\n';
    return { bin, args, env: baseEnv, stdin, effectiveModel: effective || 'provider default' };
  }

  if (writer === 'opencode-go') {
    const effective = explicit || await defaultModelFor('opencode-go');
    const mcpEnv = opencodeEnvPlaceholders(envKeys);
    await writeFile(path.join(dir, 'opencode.json'), JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      model: effective,
      mcp: {
        servers: {
          hq: {
            type: 'local',
            command: [process.execPath, toolsPath, key],
            codemode: false,
            timeout: { startup: 30000, execution: 300000 },
            ...(Object.keys(mcpEnv).length && { environment: mcpEnv }),
          },
        },
      },
      permissions: [
        { action: '*', resource: '*', effect: 'deny' },
        { action: 'hq_*', resource: '*', effect: 'allow' },
      ],
    }, null, 2));
    const args = ['run', '--standalone', '--format', 'json', '--archived', '--model', effective];
    return { bin, args, env: withOpenCodeAuthEnv(baseEnv, dir), stdin: promptText, effectiveModel: effective };
  }

  throw fail(400, `Pick ${writerListText()}.`);
}

function parseAgyStructuredOutput(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  let lastResult = null;
  for (const line of lines) {
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    if (m.event === 'result' && m.result) lastResult = m.result;
    else if (m.status && (m.structured_output || m.response || m.error)) lastResult = m;
  }
  if (!lastResult) return parseJsonObject(stdout);
  if (lastResult.status && lastResult.status !== 'SUCCESS') {
    throw fail(502, `Antigravity could not finish: ${lastResult.error || lastResult.status}`);
  }
  if (lastResult.structured_output && typeof lastResult.structured_output === 'object') return lastResult.structured_output;
  return parseJsonObject(lastResult.response);
}

function parseOpenCodeJsonOutput(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const chunks = [];
  let sawJson = false;
  for (const line of lines) {
    let m;
    try { m = JSON.parse(line); } catch { continue; }
    sawJson = true;
    if (m.type === 'error') {
      throw fail(502, `OpenCode Go could not finish: ${m.error?.message || m.message || 'Unknown error'}`);
    }
    if (m.type === 'text' && typeof m.part?.text === 'string') chunks.push(m.part.text);
  }
  return parseJsonObject(sawJson ? chunks.join('') : stdout);
}

export async function prepareRefineRun({ writer, model = '', dir, schema, specPath, resultPath, promptText }) {
  const bin = writerProgram(writer);
  const name = WRITERS[writer] || writer;
  if (!bin) throw fail(409, `Install ${name} and sign in before refining an idea.`);
  const explicit = normalizeModel(writer, model);
  const baseEnv = {
    USER: process.env.USER, LOGNAME: process.env.LOGNAME, SHELL: process.env.SHELL,
    LANG: process.env.LANG, HOME: process.env.HOME, PATH: [...new Set(PLACES)].join(':'), TMPDIR: tmpdir(),
  };

  if (writer === 'claude') {
    const effective = explicit || await defaultModelFor('claude');
    const args = [
      '-p', ...(effective ? ['--model', effective] : []),
      '--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}',
      '--setting-sources', '', '--permission-mode', 'dontAsk', '--no-session-persistence',
      '--disable-slash-commands', '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    ];
    return {
      bin, args, env: baseEnv, stdin: promptText,
      parseOutput: async stdout => JSON.parse(stdout).structured_output,
    };
  }

  if (writer === 'codex') {
    const args = await codexArgs(dir, explicit ? { model: explicit } : {}, ['--output-schema', specPath, '-o', resultPath]);
    return {
      bin, args, env: baseEnv, stdin: promptText,
      parseOutput: async () => JSON.parse(await readFile(resultPath, 'utf8')),
    };
  }

  if (writer === 'antigravity') {
    const effective = explicit || await defaultModelFor('antigravity');
    const sessionSettings = {
      agentMode: '',
      toolPermission: 'request-review',
      allowNonWorkspaceAccess: false,
      disableSlashCommands: true,
      permissions: {
        allow: [],
        deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'],
      },
    };
    const args = [
      '--no-server', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--disable-slash-commands', '--json-schema', specPath,
      ...(effective ? ['--model', effective] : []),
      '--settings', JSON.stringify(sessionSettings),
    ];
    const stdin = JSON.stringify({ event: 'user', message: { content: promptText } }) + '\n';
    return { bin, args, env: baseEnv, stdin, parseOutput: async stdout => parseAgyStructuredOutput(stdout) };
  }

  if (writer === 'opencode-go') {
    const effective = explicit || await defaultModelFor('opencode-go');
    await writeFile(path.join(dir, 'opencode.json'), JSON.stringify({
      $schema: 'https://opencode.ai/config.json',
      model: effective,
      permissions: [{ action: '*', resource: '*', effect: 'deny' }],
    }, null, 2));
    const args = ['run', '--standalone', '--format', 'json', '--archived', '--model', effective];
    const stdin = `${promptText}\n\nReturn ONLY one valid JSON object matching this exact schema (no markdown fences, no commentary): ${JSON.stringify(schema)}`;
    return {
      bin, args, env: withOpenCodeAuthEnv(baseEnv, dir), stdin,
      parseOutput: async stdout => parseOpenCodeJsonOutput(stdout),
    };
  }

  throw fail(400, 'Choose a writer.');
}

export function parseWriterStreamLine(line) {
  let m;
  try { m = JSON.parse(line); } catch { return { resolvedModel: '', text: '' }; }
  if (!m || typeof m !== 'object') return { resolvedModel: '', text: '' };
  let resolvedModel = '';
  if (m.type === 'assistant' && typeof m.message?.model === 'string') resolvedModel = m.message.model;
  else if (m.event === 'init' && typeof m.init?.model === 'string') resolvedModel = m.init.model;
  else if (typeof m.part?.model === 'string') resolvedModel = m.part.model;
  else if (typeof m.info?.modelID === 'string') resolvedModel = m.info.modelID;

  let text = '';
  if (m.type === 'result') text = typeof m.result === 'string' ? m.result : '';
  else if (m.type === 'error') text = m.error?.message || m.message || '';
  else if (m.type === 'turn.failed') text = m.error?.message || '';
  else if (m.item?.type === 'agent_message') text = m.item.text || '';
  else if (m.type === 'text') text = m.part?.text || '';
  else if (m.event === 'result') text = m.result?.error || m.result?.response || '';
  return { resolvedModel, text: typeof text === 'string' ? text : '' };
}
