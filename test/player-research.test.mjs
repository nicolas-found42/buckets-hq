import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';
const { terminalProfile } = await import('../lib/player-terminal.mjs');
const { expandSourcesForProfile } = await import('../lib/player-sources.mjs');
const url = 'https://example.org/interview';
const sample = (pid, text = 'We practiced every morning.', verdict = 'supports') => {
  const name = 'Test Player ' + pid, excerpt = name + ' said “' + text + '”';
  const fact = { text, url, speaker:name, autoPopulated:true, verbatim:true,
    jevCheck:{url, statement:text+' · '+name, excerpt, verdict, verbatim:true} };
  return {profileKey:'person:'+pid, personId:pid, playerName:name, schemaVersion:2,
    profile:{found:true, name, personId:pid, history:{milestones:[{date:'1998-02-03',text:'Debut',url}]},
      terminal:{state:'RETIRED', ref:{tagline:'Guard',facts:{'Self 1':fact}},
        mentions:[{id:'W1',url,title:'Interview',date:'2000-01-01', summary:excerpt}],
        discovery:[{url,title:'Interview',snippet:excerpt}], stats:{lines:[{yr:1999,pts:145}],
          teammates:[{pid:1,name:'Test Guard'}], moves:[{date:'1999-01-07',kind:'Trade'}]},
        sectionsStatus:{persona:{status:'timeout'}}}}};
};
const rows = (key,kind) => db.getPlayerResearch(key,{kind});
test('reconstruct current and historical profiles from research alone after restart, without discovery',async () => {
  const old=sample(8101), key=old.profileKey;
  const initial = db.savePlayerProfile(old);
  const first = db.listPlayerRevisions(key)[0];
  db.savePlayerProfile(initial);
  assert.equal(db.listPlayerRevisions(key).length,1);
  const corrected = sample(8101,'We practiced every afternoon.');
  corrected.profile.terminal.stats.lines[0].pts = 144;
  const saved = db.savePlayerProfile(corrected);
  assert.equal(db.listPlayerRevisions(key).length,2);
  assert.equal(rows(key,'document').length,2);
  assert.equal(rows(key,'claim').length,2);
  assert.equal(rows(key,'event').length,2);
  assert.equal(rows(key,'relationship').length,1);
  assert.equal(rows(key,'perception').length,2);
  assert.equal(rows(key,'stat').length,2);
  // Deliberately break only the disposable display copy in the test database.
  db.getDb().prepare("UPDATE player_profiles SET profile_json='{}' WHERE profile_key=?").run(key);
  db.closeDb();
  assert.deepEqual(db.reconstructPlayerProfile(key,first.id).profile,old.profile);
  assert.deepEqual(db.reconstructPlayerProfile(key).profile,saved.profile);
  const reopened=await terminalProfile(8101,{allowExternal:false,searchWeb:assert.fail,jevAsk:assert.fail});
  assert.equal(reopened.terminal.persistence.fromCache,true);
  assert.deepEqual(reopened.terminal.ref,corrected.profile.terminal.ref);
  assert.equal(db.listPlayerRevisions(key).length,2);
});

test('passages and speaker attribution stay bound to the checked statement and source version',()=>{
  const old = sample(8102), key = old.profileKey;
  const excerpt = old.profile.terminal.mentions[0].summary;
  db.savePlayerProfile(old,{sources:[{id:'S1',url,title:'Interview',text:'Lead. '+excerpt+' End.'}]});
  const conflicting = sample(8102,'We practiced every night.','contradicts');
  db.savePlayerProfile(conflicting);
  const mismatch = sample(8102,'Different words');
  mismatch.profile.terminal.ref.facts['Self 1'].jevCheck.url += '-elsewhere';
  db.savePlayerProfile(mismatch);
  const links = rows(key,'evidence');
  assert.deepEqual(links.map(r=>r.data.verdict).sort(),['contradicts','supports']);
  const quote = rows(key,'quotation');
  assert.equal(quote.length,1);
  assert.equal(quote[0].data.speaker,old.playerName);
  const supporting = links.find(r=>r.data.verdict==='supports');
  assert.equal(quote[0].data.claimId,supporting.data.claimId);
  const passage = rows(key,'passage').find(r=>r.id===supporting.data.passageId);
  assert.equal(passage.data.text,excerpt);
  const source = rows(key,'document').find(r=>r.id===passage.data.documentId);
  assert.equal(source.data.text,'Lead. '+excerpt+' End.');
  assert.ok(db.getPlayerResearch(key,{kind:'question',current:true}).some(r=>r.subject==='Self 1'));
  assert.ok(db.getPlayerResearch(key,{kind:'question',current:true}).some(r=>r.subject==='persona'));
  assert.equal(db.getPlayerResearch(key,{kind:'quotation',current:true}).length,0);
});

test('legacy saves backfill articles, prior conclusions, revised mentions and timestamped transcripts once',()=>{
  const rec=sample(8103), key=rec.profileKey, t=rec.profile.terminal;
  t.earlier=[{label:'origin',value:'Earlier conclusion'}];
  t.mentions[0].revisions=[{url,title:'Original',summary:'Initial report'}];
  t.discovery.push({url:url+'?t=80s',transcriptOf:url,passage:'A transcript excerpt',title:'Transcript · 1:20'});
  db.setVaultCache('player-articles','example.org/interview',{url,text:'Historic cached article'});
  db.getDb().prepare('INSERT INTO player_profiles(profile_key,player_name,profile_json,created_at,updated_at) VALUES (?,?,?,?,?)')
    .run(key,rec.playerName,JSON.stringify(rec.profile),'2024','2024');
  db.closeDb();
  assert.ok(rows(key,'document').some(r=>r.data.text==='Historic cached article'));
  assert.ok(rows(key,'document').some(r=>r.data.text==='Initial report'));
  assert.ok(rows(key,'passage').some(r=>r.data.url.endsWith('?t=80s') && r.data.text==='A transcript excerpt'));
  assert.equal(rows(key,'conclusion').some(r=>r.data.value==='Earlier conclusion'),true);
  db.closeDb();
  assert.equal(db.listPlayerRevisions(key).length,1);
  assert.deepEqual(db.reconstructPlayerProfile(key).profile,rec.profile);
  assert.equal(db.getSavedPlayerProfile(key).updatedAt,'2024');
});

test('attempts distinguish empty results, outages and cache hits without retaining raw errors',async()=>{
  const rec=sample(8104), key=rec.profileKey;
  const searchWeb=async q=>{ if(q.includes('podcast')) throw Error('private test detail'); return {results:[]}; };
  const expanded=await expandSourcesForProfile(rec.profile,{allowExternal:true,searchWeb});
  db.savePlayerProfile(rec,{attempts:expanded.attempts});
  const attempts=rows(key,'attempt');
  assert.ok(attempts.some(r=>r.data.outcome==='unavailable' && r.data.query.includes('podcast')));
  assert.ok(attempts.some(r=>r.data.outcome==='empty'));
  assert.ok(!JSON.stringify(attempts).includes('private test detail'));
  const cached=await expandSourcesForProfile(rec.profile,{allowExternal:true,searchWeb:assert.fail});
  assert.deepEqual(cached.attempts,[]);
});

test('portable backups restore revision history, isolate players, and roll back nested saves',()=>{
  const rec=sample(8105), key=rec.profileKey;
  db.savePlayerProfile(rec);
  const before=db.listPlayerRevisions(key)[0];
  db.savePlayerProfile(sample(8105,'Corrected.'));
  assert.throws(()=>db.withTx(()=>{ db.savePlayerProfile(sample(8105,'Not committed.')); throw Error('rollback'); }),/rollback/);
  assert.equal(rows(key,'claim').length,2);
  assert.equal(db.reconstructPlayerProfile('person:8104',before.id),null);
  const backup=db.exportDatabase();
  db.withTx(sql=>{for(const table of ['player_revisions','player_research']) sql.prepare('DELETE FROM '+table+' WHERE profile_key=?').run(key);});
  db.importDatabase(backup);
  db.importDatabase(backup);
  assert.equal(db.listPlayerRevisions(key).length,2);
  assert.deepEqual(db.reconstructPlayerProfile(key,before.id).profile,rec.profile);
  assert.equal(rows(key,'quotation').length,2);
});

test('a source-only correction is a revision even if the displayed summary stays unchanged',()=>{
  const rec=sample(8106), key=rec.profileKey;
  const save=text=>db.savePlayerProfile(rec,{sources:[{url,id:'S1',title:'Interview',text}]});
  const original=rec.profile.terminal.mentions[0].summary;
  save(original);
  const revisionId=db.listPlayerRevisions(key)[0].id;
  save('Correction to an unrelated paragraph. '+original);
  save('Correction to an unrelated paragraph. '+original);
  assert.equal(db.listPlayerRevisions(key).length,2);
  const historical=db.getPlayerResearch(key,{kind:'document',revisionId});
  assert.deepEqual(historical.map(r=>r.data.text),[original]);
  const current=db.getPlayerResearch(key,{kind:'document',current:true});
  assert.equal(current.length,1);
  assert.match(current[0].data.text,/Correction/);
  const backup=db.exportDatabase();
  const count=rows(key,'document').length;
  db.importDatabase(backup);
  assert.equal(db.listPlayerRevisions(key).length,2);
  assert.equal(rows(key,'document').length,count);
});

test('real assembly, retry and full rebuild preserve corrected stories, attempts and prior connections',async t=>{
  const {setWarehouseRunner}=await import('../lib/warehouse.mjs');
  const {retryProfileSection}=await import('../lib/player-terminal.mjs');
  const personId=8107, name='Test Wing', key='person:'+personId;
  let calls=0;
  setWarehouseRunner(async action=>{
    calls++;
    if(action==='status') return {available:true};
    if(action==='player_dossier') return {found:true,player:{name,personId,fromYear:2000}};
    if(action==='player_ledger') return {names:['Test Guard'],stints:[{tm:'AAA',yr:2001,g:12,mp:230,pts:142}]};
  });
  t.after(()=>setWarehouseRunner(null));
  const report=summary=>db.setSnapshot('news','2001-01-01',{items:[{title:'Test Wing and Test Guard',summary,url,published:'2001-01-01'}]});
  const opts={allowExternal:false,includeBref:false};
  report('Original report.');
  await terminalProfile(personId,opts);
  const first=db.listPlayerRevisions(key)[0];
  const count=rows(key,'attempt').length;
  assert.ok(count>0);
  await retryProfileSection({personId,section:'persona'},opts);
  assert.equal(rows(key,'attempt').length,count+1);
  report('Corrected report.');
  await terminalProfile(personId,{...opts,rebuild:true});
  const doc=rows(key,'document');
  assert.ok(doc.some(r=>r.data.text==='Original report.'));
  assert.ok(doc.some(r=>r.data.text==='Corrected report.'));
  assert.ok(rows(key,'relationship').some(r=>r.subject==='Test Guard' && r.data.url===url));
  assert.equal(db.reconstructPlayerProfile(key,first.id).profile.terminal.mentions[0].summary,'Original report.');
  const saved=db.getSavedPlayerProfile(key);
  assert.deepEqual(db.reconstructPlayerProfile(key),saved);
  const before=calls;
  db.getDb().prepare("UPDATE player_profiles SET profile_json='broken' WHERE profile_key=?").run(key);
  const cached=await terminalProfile(personId,opts);
  assert.equal(calls,before);
  assert.equal(cached.terminal.mentions[0].summary,'Corrected report.');
  assert.ok(db.exportDatabase().player_profiles.some(p=>p.profileKey===key));
});

test('changing only the saved section status keeps question history and updates recovery metadata',()=>{
  const rec=sample(8108), key=rec.profileKey;
  db.savePlayerProfile(rec);
  rec.sectionsStatus={persona:{status:'ok'}};
  db.savePlayerProfile(rec);
  assert.ok(!db.getPlayerResearch(key,{kind:'question',current:true}).some(r=>r.subject==='persona'));
  assert.ok(rows(key,'question').some(r=>r.subject==='persona'));
  assert.deepEqual(db.reconstructPlayerProfile(key).sectionsStatus,rec.sectionsStatus);
});

test('malformed optional legacy entries cannot block database startup or a neighboring migration',()=>{
  const old=sample(8109), good=sample(8110);
  old.profile.terminal.discovery.push(null);
  old.profile.terminal.mentions.push(null);
  old.profile.terminal.earlier=[null];
  const insert=db.getDb().prepare('INSERT INTO player_profiles(profile_key,player_name,profile_json,created_at,updated_at) VALUES (?,?,?,?,?)');
  for(const rec of [old,good]) insert.run(rec.profileKey,rec.playerName,JSON.stringify(rec.profile),'2024','2024');
  db.closeDb();
  assert.deepEqual(db.reconstructPlayerProfile(good.profileKey).profile,good.profile);
  assert.deepEqual(db.reconstructPlayerProfile(old.profileKey).profile,old.profile);
});
