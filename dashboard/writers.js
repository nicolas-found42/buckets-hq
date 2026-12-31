export const WRITER_ORDER = ['codex', 'claude', 'antigravity', 'opencode-go'];
export const WRITER_NAMES = {
  codex: 'Codex',
  claude: 'Claude',
  antigravity: 'Antigravity',
  'opencode-go': 'OpenCode Go',
};
export const writerName = id => WRITER_NAMES[id] || id || '';

const FALLBACK_CATALOG = WRITER_ORDER.map(id => ({
  id,
  label: WRITER_NAMES[id],
  installed: true,
  defaultModel: id === 'opencode-go' ? 'opencode-go/deepseek-v4.1-flash' : '',
  models: [],
}));

let cache = null, cachedAt = 0, pending = null;
const TTL = 60_000;

export function loadWriters({ refresh = false } = {}) {
  if (!refresh && cache && Date.now() - cachedAt < TTL) return Promise.resolve(cache);
  if (!refresh && pending) return pending;
  const req = fetch(refresh ? '/api/writers?refresh=1' : '/api/writers')
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if (Array.isArray(data?.writers) && data.writers.length) {
        cache = data.writers;
        cachedAt = Date.now();
        return cache;
      }
      return cache || FALLBACK_CATALOG;
    })
    .catch(() => cache || FALLBACK_CATALOG)
    .finally(() => { if (pending === req) pending = null; });
  pending = req;
  return req;
}

function readModelMap() {
  try {
    const raw = JSON.parse(localStorage.getItem('writerModels') || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch { return {}; }
}

export function savedModel(writer) {
  if (!writer) return '';
  const v = readModelMap()[writer];
  return typeof v === 'string' ? v : '';
}

export function rememberModel(writer, model = '') {
  if (!writer) return;
  const map = readModelMap();
  const clean = String(model || '').trim();
  if (clean) map[writer] = clean;
  else delete map[writer];
  try { localStorage.setItem('writerModels', JSON.stringify(map)); } catch { /* ignore storage quota */ }
}

export function rememberWriter(writer, model) {
  if (WRITER_NAMES[writer]) {
    try { localStorage.setItem('writer', writer); } catch { /* ignore */ }
    if (model !== undefined) rememberModel(writer, model);
  }
}

export function savedWriter(preferred, available) {
  const valid = w => Boolean(WRITER_NAMES[w]);
  const usable = w => valid(w) && (!available?.length || available.includes(w));
  const stored = (() => { try { return localStorage.getItem('writer') || ''; } catch { return ''; } })();
  for (const candidate of [preferred, stored, 'codex', ...WRITER_ORDER]) {
    if (usable(candidate)) return candidate;
  }
  return available?.[0] || 'codex';
}

export function retryModelFor(retry, writer) {
  if (!retry || !writer || retry.writer !== writer) return '';
  if (retry.requestedModel) return retry.requestedModel;
  return retry.model && retry.model !== 'provider default' ? retry.model : '';
}

function shortModelLabel(writer, model) {
  if (!model) return '';
  return writer === 'opencode-go' ? model.replace(/^opencode-go\//, '') : model;
}

function syncDefaultSelected(select) {
  for (const o of select.options) o.defaultSelected = o.value === select.value;
}

function fillWriters(select, catalog, { selected = '', includeBlank = false, blankLabel = 'Choose before running', disableMissing = false, available = null, markDefault = false } = {}) {
  const list = catalog?.length ? catalog : FALLBACK_CATALOG;
  const availSet = available ? new Set(available) : null;
  select.replaceChildren();
  if (includeBlank) select.add(new Option(blankLabel, ''));
  for (const item of list) {
    const installed = availSet ? availSet.has(item.id) : item.installed !== false;
    const opt = new Option(installed ? item.label : `${item.label} (not installed)`, item.id);
    if (disableMissing && !installed) opt.disabled = true;
    select.add(opt);
  }
  if (selected && [...select.options].some(o => o.value === selected && !o.disabled)) {
    select.value = selected;
  } else if (includeBlank && !selected) {
    select.value = '';
  } else {
    const firstEnabled = [...select.options].find(o => !o.disabled);
    if (firstEnabled) select.value = firstEnabled.value;
  }
  if (markDefault) syncDefaultSelected(select);
}

function fillModels(select, catalog, writer, selected = '', locked = false, markDefault = false) {
  select.replaceChildren();
  if (!writer) {
    select.add(new Option('Choose a writer first', ''));
    select.value = '';
    select.disabled = true;
    if (markDefault) syncDefaultSelected(select);
    return;
  }
  const entry = (catalog || FALLBACK_CATALOG).find(x => x.id === writer);
  const def = entry?.defaultModel || '';
  const defEntry = def && entry?.models?.find(m => m.id === def);
  const defLabel = def ? `Default (${defEntry?.label || shortModelLabel(writer, def)})` : 'Default';
  select.add(new Option(defLabel, ''));
  const models = entry?.models || [];
  for (const m of models) select.add(new Option(m.label || shortModelLabel(writer, m.id), m.id));
  const clean = selected && selected !== 'provider default' ? selected : '';
  if (clean && ![...select.options].some(o => o.value === clean)) {
    select.add(new Option(shortModelLabel(writer, clean), clean));
  }
  select.value = clean;
  select.disabled = locked;
  if (markDefault) syncDefaultSelected(select);
}

/**
 * Keeps a Writer <select> and companion Model <select> synchronized against /api/writers.
 * Preserves any selection the user makes before the async catalog finishes loading.
 */
export function wireWriterModel(writerSelect, modelSelect, {
  initialWriter = '',
  initialModel = '',
  available = null,
  disableMissing = false,
  includeBlank = false,
  blankLabel = 'Choose before running',
  persist = false,
  rememberPerWriter = !includeBlank,
} = {}) {
  let catalog = cache || FALLBACK_CATALOG;
  let writerDirty = false, modelDirty = false;
  const fallbackModel = w => {
    if (!w) return '';
    if (initialModel && w === initialWriter) return initialModel;
    return rememberPerWriter ? savedModel(w) : '';
  };

  fillWriters(writerSelect, catalog, { selected: initialWriter, includeBlank, blankLabel, disableMissing, available, markDefault: true });
  fillModels(modelSelect, catalog, writerSelect.value, fallbackModel(writerSelect.value), writerSelect.disabled, true);

  writerSelect.addEventListener('change', () => {
    writerDirty = true;
    modelDirty = false;
    const w = writerSelect.value;
    const nextModel = rememberPerWriter ? savedModel(w) : '';
    fillModels(modelSelect, catalog, w, nextModel, writerSelect.disabled);
    if (persist && w) rememberWriter(w);
  });

  modelSelect.addEventListener('change', () => {
    modelDirty = true;
    if (persist && writerSelect.value) rememberModel(writerSelect.value, modelSelect.value);
  });

  const ready = loadWriters().then(liveCatalog => {
    catalog = liveCatalog;
    if (!writerSelect.isConnected || !modelSelect.isConnected) return catalog;
    const currentWriter = writerDirty ? writerSelect.value : (initialWriter || writerSelect.value);
    const liveAvailable = available || (disableMissing ? catalog.filter(w => w.installed).map(w => w.id) : null);
    fillWriters(writerSelect, catalog, { selected: currentWriter, includeBlank, blankLabel, disableMissing, available: liveAvailable, markDefault: !writerDirty });
    const resolvedWriter = writerSelect.value;
    const currentModel = modelDirty ? modelSelect.value : fallbackModel(resolvedWriter);
    fillModels(modelSelect, catalog, resolvedWriter, currentModel, writerSelect.disabled, !writerDirty && !modelDirty);
    return catalog;
  });

  return { ready };
}
