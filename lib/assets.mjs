// Photos and clips. Every asset carries where it came from and its licence if it has one.
import { writeFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { p, slugify, withLock } from './store.mjs';
import { getAsset, getAssetsMap, upsertAsset, upsertAssets } from './db.mjs';
import { probe } from './render.mjs';
import { commonsFile, recentPhoto, download } from './photos.mjs';
export { searchPhotos } from './photos.mjs';

export const RIGHTS = {
  mine: 'I made it', licensed: 'I have a licence or permission', free: 'Free licence or public domain', unlicensed: 'From the web', unknown: 'Source not written down',
};
const VIDEO = /\.(mp4|mov|m4v|webm|mkv)$/i, IMAGE = /\.(jpe?g|png|webp)$/i;

// Anything dropped into photos/ or footage/clips/ shows up here, even if it was added in Finder.
export const listAssets = () => withLock('assets', scan);
async function scan() {
  const known = getAssetsMap(), added = [];
  for (const [dir, re, kind] of [[['photos'], IMAGE, 'photo'], [['footage', 'clips'], VIDEO, 'video']]) {
    const files = (await readdir(p(...dir)).catch(() => [])).filter(f => re.test(f));
    for (const f of files) {
      const rel = [...dir, f].join('/');
      if (known[rel]) continue;
      const a = { file: rel, kind, title: f.replace(/\.[^.]+$/, ''), rights: 'unknown', credit: '', source: '', addedAt: (await stat(p(...dir, f))).mtime.toISOString() };
      if (kind === 'video') try { Object.assign(a, await probe(p(...dir, f))); } catch (e) { a.error = 'This file could not be read as a video.'; }
      known[rel] = a; added.push(a);
    }
  }
  if (added.length) upsertAssets(added);
  return Object.values(known).filter(a => existsSync(p(a.file))).sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));
}
export const describeAsset = (file, patch) => withLock('assets', () => describe(file, patch));
async function describe(file, patch) {
  await scan();
  const item = getAsset(file);
  if (!item) throw new Error('No such asset');
  if (patch.rights && !RIGHTS[patch.rights]) throw new Error('Unknown rights value');
  for (const k of ['title', 'rights', 'credit', 'source', 'licence', 'people', 'image']) if (patch[k] !== undefined) item[k] = patch[k];
  upsertAsset(item);
  return item;
}

// Takes an id from the last searches, or a Commons title such as "File:Name.jpg".
export async function savePhoto(which) {
  const it = /^File:/i.test(which) ? await commonsFile(which) : await recentPhoto(which);
  if (!it) throw new Error('That photo isn\'t in the recent searches. Search again.');
  const { data, ext } = await download(it.image), name = slugify(it.name).slice(0, 60) || 'photo';
  return withLock('assets', async () => {
  const known = getAssetsMap();
  let file = `photos/${name}${ext}`; // two photos can end up with the same name
  for (let i = 2; existsSync(p(file)) && known[file]?.image !== it.image && !(it.from === 'Wikimedia Commons' && known[file]?.source === it.page); i++) file = `photos/${name}-${i}${ext}`;
  await writeFile(p(file), data);
  await listAssets();
  return describeAsset(file, { title: it.about || it.name, rights: it.free ? 'free' : 'unlicensed', licence: it.licence, credit: it.credit, source: it.page, image: it.image });
  });
}
