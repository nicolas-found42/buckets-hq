// All writes run inside the caller's SQLite transaction. A revision is a tree
// of references to immutable observations, never a second profile_json blob.
import { createHash, randomUUID } from 'node:crypto';
import { sections, statement, evidenceStatus } from '../dashboard/player-slots.js';

export const researchSchema = `
CREATE TABLE IF NOT EXISTS player_research (
  profile_key TEXT NOT NULL,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  payload TEXT NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (profile_key, id)
);
CREATE INDEX IF NOT EXISTS idx_research_subject ON player_research(profile_key, kind, subject);
CREATE TABLE IF NOT EXISTS player_revisions (
  profile_key TEXT NOT NULL,
  id TEXT NOT NULL,
  saved_at TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  metadata TEXT NOT NULL,
  parts TEXT NOT NULL,
  active TEXT NOT NULL,
  PRIMARY KEY (profile_key, id)
);
CREATE INDEX IF NOT EXISTS idx_research_revisions ON player_revisions(profile_key);
`;

const entries = (obj, fn) => Object.fromEntries(Object.entries(obj).map(([key,value])=>[key,fn(key,value)]));
const list = value => Array.isArray(value) ? value : [];
const compact = text => String(text || '').replace(/\s+/g,' ').trim();
const digest = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
function revision(db,key,id) {
  return id == null
    ? db.prepare('SELECT * FROM player_revisions WHERE profile_key=? ORDER BY rowid DESC LIMIT 1').get(key)
    : db.prepare('SELECT * FROM player_revisions WHERE profile_key=? AND id=?').get(key,id);
}

export function archiveResearch(db, record, {sources=[], passages=[], attempts=[], candidates={}, migration=false}={}) {
  const {profile, ...metadata} = record;
  const key = record.profileKey, at = record.updatedAt;
  const previous = revision(db,key);
  const fingerprint = digest({...record, updatedAt:undefined});
  const t = profile.terminal || {};
  const active = new Set();
  const insert = db.prepare(`INSERT INTO player_research(profile_key,id,kind,subject,payload,added_at)
    VALUES (?,?,?,?,?,?) ON CONFLICT(profile_key,id) DO NOTHING`);
  function put(kind, subject, data, current=true) {
    subject = String(subject || kind);
    const id = digest(kind, subject, data);
    insert.run(key,id,kind,subject,JSON.stringify(data),at);
    if (current) active.add(id);
    return id;
  }

  const run = randomUUID();
  for (const attempt of attempts) put('attempt',attempt.topic,{...attempt,run},false);
  // Backup imports and direct saves lack the live source manifest. Keep the
  // original passage bindings when the saved record itself is unchanged.
  if (previous?.fingerprint === fingerprint && !sources.length && !Object.keys(candidates).length) return;

  // Document identities are stable URLs. A new text at the same URL has its
  // own id. Positional S1/W1 labels are never used as durable citations.
  const docs = new Map(), sourceIds = new Map();
  function document(item, current=true) {
    if (!item?.url) return;
    const {url, title='', source='', transcriptOf, via} = item;
    const text = item.passage || item.text || item.snippet || item.summary || '';
    const data = {url,title,source,date:item.date || item.published || '',transcriptOf,via,text,speaker:item.speaker,seconds:item.seconds,investigationSlot:item.investigationSlot};
    if (item.ocr) data.ocr=true;
    if (item.fetchedPage===true && item.text && text===item.text) data.fetchedPage=true;
    const id = put('document',url,data,current);
    if (current) docs.set(url,{id,text});
    return id;
  }
  function passage(documentId,url,text) {
    return put('passage',url,{documentId,url,text});
  }
  for (const m of list(t.mentions)) {
    for (const name of list(m?.entities)) {
      put('relationship',name,{type:'co-mention',entity:m.entityKinds?.[name],context:m.context,date:m.date,url:m.url});
    }
    for (const prior of list(m?.revisions)) if (prior) document({...prior,url:prior.url || m.url},false);
  }
  const cached = migration && db.prepare("SELECT payload FROM vault_cache WHERE namespace='player-articles' AND key=?");
  for (const item of [...sources,...list(t.discovery),...list(t.mentions)]) {
    if (typeof item?.url !== 'string' || !item.url || docs.has(item.url)) continue;
    if (cached) {
      let article;
      try {
        const u = new URL(item.url);
        const cacheKey = u.hostname.replace(/^(www|m)\./,'') + u.pathname.replace(/\/+$/,'') + u.search;
        const hit = cached.get(cacheKey);
        article = hit && JSON.parse(hit.payload);
      } catch { /* Skip malformed legacy cache entries. */ }
      if (article?.text && article.url === item.url) document(article,false);
    }
    const id = document(item);
    const excerpt = item.passage || item.snippet || item.summary;
    if (excerpt && compact(docs.get(item.url).text).includes(compact(excerpt))) passage(id,item.url,excerpt);
  }
  for (const src of sources) if (src.id && src.url) sourceIds.set(src.id,src.url);
  for (const p of passages) {
    const url = sourceIds.get(p.sourceId), doc = docs.get(url);
    // Exclude computed warehouse summaries attached to a manifest label.
    if (doc && p.text && compact(doc.text).includes(compact(p.text))) passage(doc.id,url,p.text);
  }

  function claim(slot, fact, current=true) {
    const claimId = put('claim',slot,fact,current);
    const check = fact?.jevCheck || fact?.pendingCheck;
    if (!check?.excerpt || !fact.url || check.url !== fact.url || check.statement !== statement(fact)) return claimId;
    const status = evidenceStatus(fact);
    const doc = docs.get(fact.url);
    // An older check must not become evidence from a corrected article.
    const documentId = doc && compact(doc.text).includes(compact(check.excerpt)) ? doc.id :
      put('document',fact.url,{url:fact.url,text:check.excerpt,excerptOnly:true},current);
    const passageId = put('passage',fact.url,{documentId,url:fact.url,text:check.excerpt},current);
    const verdict = status === 'Verified' ? 'supports' :
      ['contradicts','partial','unsupported'].includes(check.verdict) ? check.verdict : 'pending';
    put('evidence',slot,{claimId,passageId,verdict},current);
    if (verdict==='supports' && fact.verbatim && fact.speaker && fact.text &&
        compact(check.excerpt).includes(compact(fact.text))) {
      put('quotation',slot,{claimId,passageId,speaker:fact.speaker,text:fact.text},current);
    }
    return claimId;
  }
  const facts = t.ref?.facts || {};
  for (const [slot,fact] of Object.entries(candidates)) {
    if (fact && JSON.stringify(fact)!==JSON.stringify(facts[slot])) claim(slot,fact,false);
  }
  for (const old of list(t.earlier)) {
    if (old?.value?.text) claim(old.label,old.value,false);
  }
  if (t.ref) for (const slot of Object.values(sections).flat()) {
    const fact = facts[slot], status = evidenceStatus(fact);
    if (status !== 'Verified' && !(status==='Reference' && fact?.url && fact.text)) {
      put('question',slot,{reason:fact?.text ? status : 'Missing',question:'What reliable evidence documents '+slot+' for '+record.playerName+'?'});
    }
  }
  for (const [section,result] of Object.entries({...t.sectionsStatus, ...record.sectionsStatus})) {
    if (result?.status && result.status !== 'ok') put('question',section,{reason:result.status,section});
  }

  // Split high-churn collections at their natural row boundary. Only the
  // changed rows are new on the next save. Unknown fields round-trip too.
  function field(path, value) {
    const object = value && typeof value === 'object' && !Array.isArray(value);
    if (path==='terminal.ref.facts' && object) return entries(value,claim);
    if (['terminal','terminal.ref','terminal.stats','history','league'].includes(path) && object) {
      return entries(value,(k,v)=>field(path+'.'+k,v));
    }
    if (['terminal.peerStories','terminal.comentionStories','terminal.clusterStories'].includes(path) && object) {
      return entries(value,(k,v)=>put('conclusion',path+'.'+k,v));
    }
    const label = path.split('.').at(-1);
    if (Array.isArray(value)) {
      if (['moves','milestones','honors','regularHighs','playoffHighs','highHistory','recentGames','injuries'].includes(label))
        return value.map(v=>put('event',label,v));
      if (['teammates','opponents','comps','teams','rosterHistory'].includes(label))
        return value.map(v=>put('relationship',label,v));
      if (path==='terminal.mentions') return value.map(m=>put('perception',m?.url || m?.id || label,m));
      if (path==='terminal.discovery') return value.map(s=>put('source',s?.url || label,s));
      if (path==='terminal.earlier') return value.map(v=>put('conclusion',v?.label,v,false));
      if (path.startsWith('terminal.stats.')) return value.map(v=>put('stat',label,v));
    }
    if (path.startsWith('terminal.stats.')) return put('stat',label,value);
    if (path.startsWith('terminal.ref.')) return put('conclusion',label,value);
    return put('field',path,value);
  }
  const parts = JSON.stringify(entries(profile,field));
  const links = JSON.stringify([...active].sort());
  if (previous?.fingerprint === fingerprint && previous.active === links) return;
  db.prepare('INSERT INTO player_revisions(profile_key,id,saved_at,fingerprint,metadata,parts,active) VALUES (?,?,?,?,?,?,?)')
    .run(key,run,at,fingerprint,JSON.stringify(metadata),parts,links);
}

export function reconstruct(db,key,id) {
  const rev = revision(db,key,id);
  if (!rev) return null;
  const read = db.prepare('SELECT payload FROM player_research WHERE profile_key=? AND id=?');
  function resolve(node) {
    if (Array.isArray(node)) return node.map(resolve);
    if (typeof node === 'object') return entries(node,(_,v)=>resolve(v));
    const row = read.get(key,node);
    if (!row) throw Error('Incomplete player research revision');
    return JSON.parse(row.payload);
  }
  return {...JSON.parse(rev.metadata),profile:resolve(JSON.parse(rev.parts))};
}

export function researchRows(db,key,{kind,subject,current=false,revisionId}={}) {
  const params = [key];
  let sql = 'SELECT id,kind,subject,payload,added_at FROM player_research WHERE profile_key=?';
  if (kind) { sql+=' AND kind=?'; params.push(kind); }
  if (subject) { sql+=' AND subject=?'; params.push(subject); }
  const ids = (current || revisionId != null) && new Set(JSON.parse(revision(db,key,revisionId)?.active || '[]'));
  return db.prepare(sql+' ORDER BY rowid').all(...params).filter(r=>!ids || ids.has(r.id))
    .map(r=>({id:r.id,kind:r.kind,subject:r.subject,data:JSON.parse(r.payload),addedAt:r.added_at}));
}
