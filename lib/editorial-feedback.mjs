import { getPreferences, appendPreference } from './db.mjs';
import { readPost, listIdeas, updateIdea } from './store.mjs';
import { versionOf, sourceOf, shaOf } from './render.mjs';
import { resolve } from './editorial-evidence.mjs';

export const reasons = ['Weak idea','Good idea, poor execution','Missing discovery','Weak opening','Weak ending','Wrong photo','Too much copy','Wrong voice','Too similar','Fact concern','Would use with minor edits'];
const conflict = () => Object.assign(Error('The execution changed. Reopen it before recording a decision.'),{code:409});
const editable = p => p.status === 'draft' && !p.shelf && !p.attempt && !p.hosted;
export const material = p => shaOf(JSON.stringify([p.caption,p.hashtags,p.export?.files?.map(f => f.sha)]));

export function differences(post) {
  const ref = post.production?.revisions?.at(-1)?.snapshot?.ref;
  if (!ref) return [];
  let before;
  try { before = resolve(ref,'execution').content; } catch { return ['Original unavailable']; }
  const changes = [];
  if (before.caption !== post.caption) changes.push('Caption');
  if (before.look !== post.look || before.ink !== post.ink) changes.push('Design');
  if (before.slides.length !== post.slides.length) changes.push('Length');
  post.slides.forEach((s,i) => {
    const old = before.slides[i];
    if (s.photo !== old?.photo || s.file !== old?.file) changes.push('Media');
    if (JSON.stringify(s) !== JSON.stringify(old)) changes.push(i === 0 ? 'Cover' : i === post.slides.length-1 ? 'Ending' : 'Middle');
  });
  return [...new Set(changes)];
}

export async function feedback({id,version,reason,keep}) {
  const post = await readPost(id);
  if (!editable(post) || versionOf(post) !== version || (keep !== true && !reasons.includes(reason))) throw conflict();
  if (keep === true) {
    const idea = (await listIdeas()).find(i => i.id === post.idea);
    if (!idea || idea.status === 'shelved') throw conflict();
    if (idea.status !== 'used') await updateIdea(idea.id,{status:'used',post:id,problem:''},{expected:idea});
  }
  appendPreference({at:new Date().toISOString(), post:id, version, reason:keep === true ? 'Kept execution' : reason,
    genre:post.originalIdea?.treatment, edits:differences(post)});
  return {ok:true};
}

export async function compare({id,other,versions,outcome='preferred',reason,facets={}}) {
  if (!facets || typeof facets!=='object' || Array.isArray(facets) || Object.entries(facets).some(([axis,v])=>
    !['cover','humor','design','sequence'].includes(axis) || ![id,other,'both','neither','tie'].includes(v))) throw conflict();
  const pair = await Promise.all([readPost(id),readPost(other)]);
  if (Object.keys(versions || {}).length !== 2 || !pair[0].idea || pair[0].idea !== pair[1].idea || material(pair[0]) === material(pair[1]) ||
      !['preferred','both','neither','tie'].includes(outcome) || (reason && !reasons.includes(reason)) ||
      pair.some(p => !editable(p) || !p.export?.files?.length || sourceOf(p) !== p.export.of || versionOf(p) !== versions?.[p.id])) throw conflict();
  const chosen={};
  for (const [axis,value] of Object.entries(facets)) {
    const winner=pair.find(p=>p.id===value);
    if (!winner) continue;
    const otherPost=pair.find(p=>p!==winner);
    if (['cover','design'].includes(axis) && winner.look && winner.look!==otherPost.look) chosen[axis]=winner.look;
    if (['sequence','humor'].includes(axis) && winner.slides.length!==otherPost.slides.length)
      chosen[axis]=winner.slides.length<otherPost.slides.length?'shorter':'longer';
  }
  appendPreference({at:new Date().toISOString(), versions, outcome, reason, facets, chosen, pair:[id,other],
    ...(outcome === 'preferred' && {id,other}), genre:pair[0].originalIdea?.treatment, edits:pair.map(differences)});
  return {ok:true};
}

// Only the last decision for a version/pair is an observation. Repeated clicks
// and mirrored presentations cannot manufacture a new sample.
export function observations(rows = getPreferences()) {
  const latest = new Map();
  for (const r of rows) {
    const key = r.version ? [r.post,r.version] : Object.entries(r.versions || {}).sort();
    if (key.length) latest.set(JSON.stringify(key),r);
  }
  const decisions = [...latest.values()];
  const counts = field => {
    const result = new Map();
    for (const row of decisions) for (const k of new Set([row[field]].flat(2).filter(Boolean))) result.set(k,(result.get(k)||0)+1);
    return [...result].sort((a,b) => b[1]-a[1]);
  };
  return { samples:decisions.length, reasons:counts('reason'), edits:counts('edits'), outcomes:counts('outcome') };
}
