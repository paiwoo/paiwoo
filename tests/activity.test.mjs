import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {publicEvent,recent,latest} from '../scripts/activity.mjs';
import {activity,contributions,render} from '../scripts/render.mjs';
import {update} from '../scripts/profile.mjs';

const cfg=JSON.parse(readFileSync(new URL('../config/projects.json',import.meta.url),'utf8'));
const original=readFileSync(new URL('../README.md',import.meta.url),'utf8');
const login=cfg.owner;
const when=i=>new Date(Date.UTC(2026,11,12,0,i)).toISOString();
const org=name=>({nameWithOwner:name,visibility:'PUBLIC'});
const owner={login};
const row=(name,i,type,action,rest={})=>({actor:owner,public:true,repo:{name},type,created_at:when(i),payload:{action,...rest}});
const issue=(name,n)=>row(name,n,'IssuesEvent','opened',{issue:{number:n}});
const event=(...params)=>publicEvent(row(...params),login);
const record=(events=[])=>({login,repositories:[],events,merged:[]});
const pr=(name,n)=>({number:n,repository:org(name),author:owner,url:'https://github.com/'+name+'/pull/'+n,mergedAt:when(n),title:'Fix '+n});

test('seven releases from one repository use one of five slots, even on a shuffled feed',()=>{
  const releases=Array.from({length:7},(_,i)=>event('org/one',i+10,'ReleaseEvent','published',{release:{tag_name:'v'+i}}));
  const events=[1,2,3,4,5,6].map(i=>publicEvent(issue('repo/p'+i,i),login));
  const data=record([events[2],...releases.reverse(),...events]);
  const result=latest(data,[]);
  assert.equal(result.length,5);assert.equal(result[0].label,'v6');
  assert.deepEqual(result.map(e=>e.repo),['org/one','repo/p6','repo/p5','repo/p4','repo/p3']);
  assert.deepEqual(result,latest(record(data.events.reverse()),[]));
});

test('merge, comment, open and release are deduplicated across types and case by full name',()=>{
  const data=record([event('Vendor/tool',2,'PullRequestEvent','opened',{number:8}),
    event('vendor/TOOL',4,'IssueCommentEvent','created',{issue:{number:8,pull_request:{}},comment:{id:123}}),
    event('another/tool',5,'IssuesEvent','opened',{issue:{number:1}})]);
  const out=activity(data,[pr('vendor/tool',6)]);
  assert.ok(out.startsWith('1. 🎉 Merged PR [#6]'));
  assert.ok(out.includes('2. ❗ Opened issue [#1]'));
  assert.ok(!out.includes('Commented') && !out.includes('Opened PR'));
  assert.equal(latest(data,[])[1].url,'https://github.com/vendor/TOOL/pull/8#issuecomment-123');
});

test('activity uses actual publication and creation timestamps rather than ingestion order',()=>{
  const delayed=event('org/late',58,'IssuesEvent','opened',{issue:{number:2,created_at:when(1)}});
  const rel=event('org/release',57,'ReleaseEvent','published',{release:{tag_name:'v3',published_at:when(2),name:'Stable v3'}});
  const out=activity(record([delayed,rel]),[pr('org/pr',3)]);
  assert.match(out,/^1\. 🎉 Merged PR/);assert.ok(out.includes('2. 🚀 Published release [Stable v3]'));
  assert.ok(out.includes('3. ❗ Opened issue'));
});

test('the original emoji convention and issue/comment links remain intact',()=>{
  assert.equal(event('o/a',4,'PullRequestEvent','opened',{pull_request:{number:22}}).verb,'💪 Opened PR');
  assert.equal(event('o/a',4,'PullRequestEvent','closed',{number:22,pull_request:{merged:true}}).verb,'🎉 Merged PR');
  assert.equal(event('o/a',4,'PullRequestEvent','closed',{number:22}).verb,'❌ Closed PR');
  assert.equal(event('o/a',4,'IssuesEvent','closed',{issue:{number:1}}).verb,'🔒 Closed issue');
  assert.equal(event('o/a',4,'IssuesEvent','reopened',{issue:{number:1}}).verb,'🔓 Reopened issue');
  assert.equal(event('o/a',4,'IssueCommentEvent','created',{issue:{number:1},comment:{id:100}}).verb,'🗣 Commented on');
});

test('private events, unrelated actors, draft releases and profile bot noise disappear',()=>{
  const open=issue('o/a',1);
  assert.equal(publicEvent({...open,public:false},login),null);
  assert.equal(publicEvent({...open,actor:{login:'someone'}},login),null);
  assert.equal(event('o/a',1,'PushEvent','push'),null);
  assert.equal(event('o/a',1,'ReleaseEvent','published',{release:{tag_name:'rc',draft:true}}),null);
  assert.deepEqual(latest(record([publicEvent(issue(login+'/'+login,4),login),publicEvent(issue(login+'/now-private',3),login)]),[]),[]);
});

test('public releases remain eligible for the feed regardless of the featured project selection',()=>{
  const data=record(); data.repositories.push({name:'demo',owner,visibility:'PUBLIC',release:{tag:'v2',date:when(5),name:'Release #2'}});
  const page=render(original,data,{...cfg,exclude:['demo']},when(6));
  assert.equal(page.selected.length,0); assert.ok(page.text.includes('🚀 Published release [Release #2]'));
});

test('all merges count once, but new projects and PR titles never auto-fill editorial rows',()=>{
  const name='BytePioneer-AI/codex-host';
  const data=record();
  data.merged=[pr(name,1),pr(name,2),pr(name,2),{...pr('org/next',9),title:'<test> | fix [v]'}];
  const page=render(original,data,cfg,when(10));
  assert.equal(page.merged,3);
  assert.ok(page.text.includes('| **2** | '+cfg.contributions[name]+' |'));
  const block=page.text.split('<!--START_SECTION:contributions-->')[1].split('<!--END_SECTION:contributions-->')[0];
  assert.ok(block.includes('3 merged pull requests across 2 open-source projects.'));
  assert.doesNotMatch(block,/org\/next|test>|&lt;test|\/pull\/|\/pulls\?/);
  assert.equal(block.split('github.com/search?').length,2);
  assert.equal(page.text,render(page.text,data,cfg,when(10)).text);
  assert.equal(contributions(data.merged.slice(0,1),cfg).split('\n').length,3);
});

test('missing events can be supplemented with authored issues; the public feed does not carry body text',async()=>{
  const index={issues:{nodes:[{author:owner,repository:org('test/tool'),createdAt:when(2),number:5}]},pulls:{nodes:[]}};
  const result=await recent(async()=>index,async()=>[{...issue('o/a',1),payload:{action:'opened',issue:{number:1,body:'not-for-profile'}}}],login);
  assert.equal(result.events.length,2); assert.ok(!JSON.stringify(result).includes('not-for-profile'));
  await assert.rejects(recent(async()=>index,async()=>null,login),/Incomplete/);
});

test('if public data collection fails, the workflow entry point leaves README untouched',async()=>{
  const github={graphql:async()=>{throw Error('GitHub unavailable');},request:async()=>({data:[]})};
  await assert.rejects(update(github,true),/unavailable/);
  assert.equal(readFileSync(new URL('../README.md',import.meta.url),'utf8'),original);
});
