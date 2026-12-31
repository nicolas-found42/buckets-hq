import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';

const { playerTranscripts } = await import('../lib/player-transcripts.mjs');
const { parseRss } = await import('../lib/feeds.mjs');
const { terminalProfile } = await import('../lib/player-terminal.mjs');
const { discover } = await import('../lib/player-sources.mjs');
const { setWarehouseRunner } = await import('../lib/warehouse.mjs');
const { buildPassages, buildSourceManifest } = await import('../lib/player-jev-pipeline.mjs');
const profile = { name: 'Pete Maravich', personId: 771122, bio: {} };
const day = '2020-05-05';
const caption = 'WEBVTT\n\n00:03:42.000 --> 00:03:45.000\nWe used to watch Pete\n\n00:03:45.000 --> 00:03:48.000\nMaravich throwing full court passes at practice before games.\n\n00:09:01.000 --> 00:09:17.000\nUnrelated closing remarks.';
const track = 'https://www.buzzsprout.com/1122/3344/transcript.srt';
const web = { title: 'Pete Maravich podcast', url: 'https://example.org/episode/one', date: day };

test('Apple descriptions match beyond the preview and resolve only the exact RSS GUID', async t => {
  const feedUrl = 'https://rss.buzzsprout.com/1122.rss';
  const apple = { trackName: 'Jazz history', trackViewUrl: 'https://podcasts.apple.com/show?i=22',
    releaseDate: day, description: 'Earlier chapters. '.repeat(80) + profile.name, feedUrl, episodeGuid: 'ep-2' };
  const result = await discover(profile, { allowExternal: true, refresh: true, reader: async url => {
    if (url.includes('itunes.apple.com')) return { results: [apple] };
    throw Error('offline');
  } });
  assert.equal(result.items.length, 1);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([url, init.redirect]);
    if (url === feedUrl) return new Response('<item><guid>ep-1</guid><podcast:transcript type="text/vtt" url="https://api.omny.fm/orgs/wrong"/></item>' +
      '<item><guid isPermaLink="false">ep-2</guid><podcast:transcript type="application/x-subrip" url="' + track + '"/></item>');
    return new Response(caption);
  });
  const [item] = result.items;
  const hits = await playerTranscripts(profile, [item, { ...item, url: web.url, episodeGuid: 'missing' },
    { ...item, url: web.url + '2', feedUrl: 'https://rss.buzzsprout.com.evil.org/1122.rss' }], { allowExternal: true, pageReader: async () => null });
  assert.deepEqual(requests, [[feedUrl, 'error'], [track, 'error']]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url, track);
  assert.equal(hits[0].transcriptOf, apple.trackViewUrl);
  assert.match(hits[0].title, /3:42/);
  assert.match(hits[0].passage, /Pete Maravich/);
});

test('long YouTube descriptions lead to a distinct timestamped source across Refine, Update and reopen', async t => {
  const url = 'https://www.youtube.com/watch?v=abcde123456';
  const [video] = parseRss(`<entry><title>Jazz memories</title><yt:videoId>abcde123456</yt:videoId>
    <link rel="alternate" href="${url}"/><published>${day}</published>
    <media:description>${'Opening chapter. '.repeat(80)}Pete Maravich</media:description></entry>`, 'Show');
  assert.doesNotMatch(video.summary, /Pete/);
  db.setSnapshot('news', day, { items: [{ ...video, section: 'Video' }] });
  setWarehouseRunner(async action => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') return { found: true, player: { name: profile.name, personId: profile.personId } };
    if (action === 'player_ledger') return {};
  });
  t.after(() => { setWarehouseRunner(null); db.deleteSnapshot('news', day); });
  const offline = { allowExternal: false, includeBref: false };
  const first = await terminalProfile(profile.personId, offline);
  assert.match(first.terminal.mentions[0].summary, /Pete Maravich/);
  const saved = db.getSavedPlayerProfile(profile.personId);
  Object.assign(saved.profile.terminal.mentions[0], { jevScored: true, voice: 'Peer' });
  db.savePlayerProfile(saved);
  let loads = 0;
  const options = { allowExternal: true, refineTone: true, reader: async () => { throw Error('offline'); },
    searchWeb: async () => ({ results: [{ ...web, url: 'https://youtu.be/abcde123456' }] }),
    loadVideo: async u => { loads++; assert.equal(u, url); return caption; }, jevAsk: async () => ({ answers: {} }) };
  const refined = await terminalProfile(profile.personId, options);
  const hit = refined.terminal.discovery.find(r => r.transcriptOf);
  assert.equal(hit.url, url + '&t=222s');
  assert.equal(refined.terminal.mentions.filter(m => m.url.includes('abcde123456')).length, 1);
  assert.equal(refined.terminal.mentions[0].voice, 'Peer');
  assert.equal(refined.terminal.mentions[0].jevScored, true);
  assert.equal(refined.terminal.pendingLeads, true);
  await terminalProfile(profile.personId, options);
  assert.equal(loads, 1);
  const updated = await terminalProfile(profile.personId, { ...offline, refresh: true });
  assert.ok(updated.terminal.updateSummary.sectionsUpdated.includes('voice_history'));
  const reopened = await terminalProfile(profile.personId, offline);
  assert.equal(reopened.terminal.discovery.filter(x => x.transcriptOf).length, 1);
  assert.doesNotMatch(JSON.stringify(reopened), /Unrelated closing remarks/);
  const manifest = buildSourceManifest(reopened, null, reopened.terminal.discovery);
  const id = manifest.find(m => m.url === hit.url).id;
  assert.ok(buildPassages(reopened, null, manifest).some(p => p.sourceId === id && p.text.includes('Pete Maravich')));
});

test('provider transcripts require speech evidence and skip social links, failures and previously captured pages', async () => {
  const calls = [];
  const pageReader = async url => {
    calls.push(url);
    if (url.endsWith('slow')) return new Promise(() => {});
    if (url.endsWith('empty')) throw Error('offline');
    return { text: 'Pete Maravich show notes\n## Episode Transcript\nSpeaker 1 (00:11):\n' +
      (url.endsWith('one') ? 'Pete Maravich' : 'Another player') + ' drove inside.\nSpeaker 2 (00:17): Great move.\nSpeaker 1 (00:20): Yes.' };
  };
  const items = [web, ...['other', 'slow', 'empty'].map(id => ({ ...web, url: web.url + id })),
    { ...web, url: 'https://www.reddit.com/r/nba/comments/abc' }, { ...web, title: 'Different episode', url: web.url + 'unknown' }];
  assert.deepEqual(await playerTranscripts(profile, items, { allowExternal: false, pageReader }), []);
  const hits = await playerTranscripts(profile, items, { allowExternal: true, pageReader, timeoutMs: 50 });
  assert.equal(calls.length, 4);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url, web.url);
  assert.match(hits[0].title, /0:11/);
  assert.doesNotMatch(hits[0].passage, /show notes/);
  assert.deepEqual(await playerTranscripts(profile, [web, ...hits], { allowExternal: true, pageReader }), []);
  assert.equal(calls.length, 4);
});

test('a provider transcript supplies YouTube evidence when native captions fail, even late in a cue', async () => {
  const url = 'https://www.youtube.com/watch?v=765zyxwvuts';
  const hits = await playerTranscripts(profile, [{ ...web, url }], {
    allowExternal: true,
    loadVideo: async () => { throw Error('unavailable'); },
    readPages: async urls => {
      assert.deepEqual(urls, [url]);
      return [{ url, by: 'Keenable', text: '## Transcript\n[0:00] Welcome.\n[2:26] ' +
        'Other players. '.repeat(27) + 'Pete Maravich had superb vision.\n[3:04] Yes, he did.' }];
    },
  });
  assert.equal(hits.length, 1);
  assert.equal(hits[0].url, url + '&t=146s');
  assert.equal(hits[0].via, 'Keenable');
  assert.match(hits[0].passage.slice(0, 200), /Pete Maravich/);
});

test('bounded RSS lookup can read a complete early episode without accepting truncated caption bodies', async () => {
  const { readBody } = await import('../lib/feeds.mjs');
  const first = '<item><guid>first</guid></item>';
  const feed = first + '<item><guid>second</guid></item>';
  assert.equal(await readBody(new Response(feed), first.length, false, { allowPartial: true }), first);
  await assert.rejects(readBody(new Response(feed), first.length), /too large/);
});
