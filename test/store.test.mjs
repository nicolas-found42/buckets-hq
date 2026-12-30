import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { draft, root, store } from './helper.mjs';
const { appendJsonl, createPost, damaged, editPost, listPosts, readJsonl, readPost, updateIdea, deleteIdea, deleteShelvedIdeas, addIdea, listIdeas } = store, run = promisify(execFile);

test('two programs changing one post at once both keep their change', async () => {
  const x = await draft(), code = k => `import('./lib/store.mjs').then(async s => { for (let i = 0; i < 25; i++) await s.editPost('${x.id}', p => { p.${k} = (p.${k} || 0) + 1; }); })`;
  await Promise.all([...['a', 'a', 'b'].map(k => run(process.execPath, ['-e', code(k)], { env: process.env })), ...Array.from({ length: 25 }, () => editPost(x.id, p => { p.b = (p.b || 0) + 1; }))]);
  const { a, b } = await readPost(x.id); assert.deepEqual([a, b], [50, 50]);
});
test('a lock left by a program that died does not block', async () => { const x = await draft(); mkdirSync(path.join(root, 'data/.locks'), { recursive: true }); writeFileSync(path.join(root, 'data/.locks', `post+${x.id}.lock`), '999999'); assert.equal((await editPost(x.id, p => { p.title = 'ok'; })).title, 'ok'); });
test('new posts and ideas with the same name each get their own file', async () => {
  const posts = await Promise.all(Array.from({ length: 6 }, () => createPost('2026-01-01', 'Same', () => ({ date: '2026-01-01', slides: [] })))); assert.equal(new Set(posts.map(x => x.id)).size, 6);
  const ideas = await Promise.all(Array.from({ length: 6 }, () => addIdea({ title: 'Same idea' }))); assert.equal(new Set(ideas.map(x => x.id)).size, 6);
  await Promise.all([updateIdea(ideas[0].id, { starred: 'yes' }), updateIdea(ideas[0].id, { body: 'more' })]); const i = (await listIdeas()).find(x => x.id === ideas[0].id); assert.deepEqual([i.starred, i.body], ['yes', 'more']);
});
test('damaged files are named and the rest still loads', async () => {
  const x = await draft(), y = await draft(); writeFileSync(path.join(store.postDir(x.id), 'post.json'), '{"id": "half'); const ids = (await listPosts()).map(p => p.id); assert.ok(ids.includes(y.id) && !ids.includes(x.id)); assert.ok(damaged().some(d => d.file.includes(x.id.slice(11)))); await assert.rejects(editPost(x.id, () => { }));
  const f = path.join(root, 'data/test.jsonl'); await appendJsonl(f, { n: 1 }); appendFileSync(f, '{"n": 2, "cut'); await appendJsonl(f, { n: 3 }); assert.deepEqual((await readJsonl(f)).map(r => r.n), [1, 3]); assert.match(damaged().find(d => d.file.endsWith('test.jsonl')).why, /^1 line/);
});
test('shelving an idea clears its star, and used ideas cannot be edited or shelved', async () => {
  const open = await addIdea({ title: 'Starred open idea', body: 'Details' });
  await updateIdea(open.id, { starred: 'yes' });
  const shelved = await updateIdea(open.id, { status: 'shelved' });
  assert.equal(shelved.status, 'shelved');
  assert.equal(shelved.starred, '');

  const used = await addIdea({ title: 'Used idea', body: 'Original details' });
  const post = await draft({ title: 'Created post', idea: used.id });
  await updateIdea(used.id, { status: 'used', post: post.id });
  await assert.rejects(updateIdea(used.id, { status: 'shelved' }), err => err.code === 409);
  await assert.rejects(updateIdea(used.id, { title: 'Edited title' }), err => err.code === 409);
  const stored = (await listIdeas()).find(i => i.id === used.id);
  assert.equal(stored.status, 'used');
  assert.equal(stored.title, 'Used idea');
  assert.equal(stored.post, post.id);
});
test('only shelved ideas can be deleted individually or in bulk', async () => {
  const open = await addIdea({ title: 'Keep open idea' });
  const used = await addIdea({ title: 'Keep used idea' });
  await updateIdea(used.id, { status: 'used' });
  const shelvedOne = await addIdea({ title: 'Delete one shelved idea' });
  const shelvedTwo = await addIdea({ title: 'Delete second shelved idea' });
  const shelvedThree = await addIdea({ title: 'Delete third shelved idea' });
  for (const x of [shelvedOne, shelvedTwo, shelvedThree]) await updateIdea(x.id, { status: 'shelved' });

  await assert.rejects(deleteIdea(open.id), err => err.code === 409);
  await assert.rejects(deleteIdea(used.id), err => err.code === 409);
  assert.deepEqual(await deleteIdea(shelvedOne.id), { ok: true, id: shelvedOne.id });
  await assert.rejects(deleteIdea(shelvedOne.id), err => err.code === 404);

  const bulk = await deleteShelvedIdeas();
  assert.ok(bulk.deleted >= 2);
  const remainingIds = (await listIdeas()).map(i => i.id);
  assert.ok(remainingIds.includes(open.id));
  assert.ok(remainingIds.includes(used.id));
  assert.ok(!remainingIds.includes(shelvedOne.id));
  assert.ok(!remainingIds.includes(shelvedTwo.id));
  assert.ok(!remainingIds.includes(shelvedThree.id));
});
