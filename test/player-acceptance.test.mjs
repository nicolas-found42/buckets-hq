import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';

const { fetchSelectedArticles, invalidateArticles } = await import('../lib/player-sources.mjs');
const { buildSourceManifest } = await import('../lib/player-jev-pipeline.mjs');
const { samePage } = await import('../lib/web.mjs');

const article = 'https://example.org/feature';
const alias = 'https://www.example.org/feature/?utm_medium=feed#lead';
const second = article + '?page=2';
const passage = 'The guard practiced left-handed finishes after training. '.repeat(5).trim();

test('the page budget counts unique articles and a warm profile reuses the opened text', async () => {
  const reads = [];
  const options = { allowExternal:true, maxPages:2, pageReader:async url => {
    reads.push(url);
    return { title:'Feature', text:passage };
  }};
  const pages = await fetchSelectedArticles(['bad url', article, alias, second], options);
  assert.deepEqual(reads, [article, second]);
  assert.deepEqual(pages.map(p => p.url), reads);
  const warm = await fetchSelectedArticles([alias, second], options);
  assert.deepEqual(warm, pages);
  assert.equal(reads.length, 2);
  const manifest = buildSourceManifest({name:'Test Guard'}, {}, [{title:'Lead',url:alias,snippet:'Search result'}], warm);
  assert.equal(manifest.length, 2);
  assert.equal(manifest[0].text, passage);
});

test('a failed refresh reuses stale articles but never treats a known correction as current', async () => {
  const url = 'https://example.org/correction';
  db.setVaultCache('player-articles', samePage(url), { url, text:passage, time:1 });
  let reads = 0;
  const options = { allowExternal:true, pageReader:async () => { reads++; throw Error('offline'); } };
  const [saved] = await fetchSelectedArticles([url], options);
  assert.equal(saved?.text, passage);
  assert.equal(saved.time, 1);
  invalidateArticles([samePage(url)]);
  assert.deepEqual(await fetchSelectedArticles([url], options), []);
  assert.equal(reads, 2);
  assert.deepEqual(await fetchSelectedArticles([url], {allowExternal:false}), []);
  const [updated] = await fetchSelectedArticles([url], {...options, pageReader:async () => ({text:'Correction. ' + passage})});
  assert.match(updated.text, /^Correction/);
});

test('URL variants cannot crowd other candidates out of the screening budget during a Jev outage', async () => {
  const { stage1ScreenSources } = await import('../lib/player-jev-pipeline.mjs');
  const candidates = [...Array(30).fill(alias), article, second].map(url => ({url, title:'Feature'}));
  const batches = [];
  const screened = await stage1ScreenSources('Test Guard', candidates, async state => {
    batches.push(Object.keys(state.items).length);
    throw Error('unavailable');
  }, {});
  assert.deepEqual(batches, [2]);
  assert.deepEqual(screened.topUrlsToRead, ['https://www.example.org/feature/', second]);
});
