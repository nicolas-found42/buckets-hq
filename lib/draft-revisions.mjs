import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { phoneMinimum } from './readiness.mjs';
import { archive, resolve } from './editorial-evidence.mjs';
import { postDir, createPost } from './store.mjs';
import { shaOf, versionOf, sourceOf } from './render.mjs';

// Keep only exportable content. Scheduling, approval, and mutable workflow fields
// never enter a recovered execution.
const fields = ['title','pillar','format','no','look','ink','subject','slides','sources','caption','hashtags','writer','idea','originalIdea'];
export const content = post => Object.fromEntries(fields.filter(k => k in post).map(k => [k,post[k]]));

export async function snapshot(post) {
  if (post.status !== 'draft' || post.attempt || post.shelf || post.hosted || post.export?.of !== sourceOf(post)) throw Error('Only a current draft export can be saved.');
  const version = versionOf(post), dir = postDir(post.id);
  const dest = path.join(dir,'versions',version);
  await mkdir(dest,{recursive:true});
  for (const f of post.export.files) {
    for (const name of [f.file,f.poster].filter(Boolean)) {
      if (!/^[\w.-]+\.(mp4|jpg)$/.test(name)) throw Error('Invalid export filename.');
      const file = path.join(dest,name);
      await copyFile(path.join(dir,'export',name), file, constants.COPYFILE_FICLONE);
      if (name === f.file && shaOf(await readFile(file)) !== f.sha) throw Error('The export changed during review.');
    }
  }
  const record = { post:post.id, version, content:content(post), export:post.export, verification:post.verification,
    brief:post.production?.commission, media:post.production?.media, usage:post.production?.usage, stats:post.production?.statRecords };
  return { version, at:post.export.at, ref:archive('execution',record), files:post.export.files, caption:post.caption, hashtags:post.hashtags };
}

export function bestRevision(rows) {
  // Important failures outweigh cosmetic differences. Preserve the earlier version on ties.
  const quality = r => [r.problems?.length || 0, r.promise?.checked ? r.promise.problems.length : 1,
    r.art?.grade === 'yes' ? 0 : 1, r.creative?.genre?.failedMust?.length ?? 1, r.creative?.phone?.score >= phoneMinimum ? 0 : 1];
  return rows.filter(r => r.snapshot).sort((a,b) => {
    const before = quality(a), after = quality(b);
    for (const [i,v] of before.entries()) if (v !== after[i]) return v - after[i];
    return 0;
  })[0];
}

export async function recoverExecution(post, ref) {
  if (post.status !== 'draft' || post.attempt || post.hosted || post.shelf ||
      !post.production?.revisions?.some(r => r.snapshot?.ref === ref)) throw Error('Reopen an available draft version.');
  const saved = resolve(ref,'execution');
  if (post.id !== saved.post) throw Error('Version belongs to another draft.');
  return createPost(post.date,post.title + ' version',() => ({
    ...saved.content, date:post.date, time:post.time, status:'draft', createdAt:new Date().toISOString(),
    regeneratedFrom:post.id, production:{recovered:ref, intent: saved.content.originalIdea || {}, commission:saved.brief, media:saved.media, statRecords:saved.stats || [], revisions:[]},
  }));
}
