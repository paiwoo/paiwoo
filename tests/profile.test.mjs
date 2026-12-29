import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {collect} from '../scripts/github.mjs';
import {ranking, evaluate, localDay} from '../scripts/rank.mjs';
import {render} from '../scripts/render.mjs';

const now='2026-12-15T12:00:00Z';
const old='2025-11-01T00:00:00Z';
const base={owner:'paiwoo',limit:6,replaceGap:8,boostDays:30,exclude:[],projects:{},contributions:{}};
const config=JSON.parse(readFileSync(new URL('../config/projects.json',import.meta.url),'utf8'));
const readme=readFileSync(new URL('../README.md',import.meta.url),'utf8');
const repo=(name, extra={})=>({name,owner:{login:base.owner},visibility:'PUBLIC',stargazerCount:0,forkCount:0,
  createdAt:old,committedAt:old,readme:true, ...extra});
const record=(repositories,merged=[])=>({login:base.owner,repositories,merged});
const names=(items,opts={},previous=[])=>ranking(record(items),{...base,...opts},now,previous).selected.map(x=>x.name);
const pr=(name,n,date=now)=>({repository:{nameWithOwner:name,visibility:'PUBLIC'},author:{login:'paiwoo'},
  mergedAt:date,url:'https://github.com/'+name+'/pull/'+n,number:n});
const section=(text,id)=>text.split('<!--START_SECTION:'+id+'-->')[1].split('<!--END_SECTION:'+id+'-->')[0];

// Selection rules are tested with synthetic data, independently of current star counts.
test('only eligible original public projects can be selected, including when locked',()=>{
  const skip=[{visibility:'PRIVATE'},{visibility:'INTERNAL'},{isFork:true},{isMirror:true},{isArchived:true},
    {isEmpty:true},{isDisabled:true},{owner:{login:'another'}},{visibility:undefined}];
  const repos=skip.map((flags,i)=>repo('bad'+i,flags));
  assert.deepEqual(names([...repos,repo('paiwoo'),repo('honest'),repo('hidden')],
    {exclude:['hidden'],projects:{bad0:{locked:true},hidden:{locked:true}}}),['honest']);
});

test('score is bounded, with diminishing returns and no byte-size bonus',()=>{
  const item=repo('tiny',{createdAt:now,guide:true,visual:true,homepageUrl:'https://example.org',
    stargazerCount:50000,forkCount:10000,release:{downloads:5000,date:now}});
  const points=r=>evaluate(r,{priority:10},localDay(now),30).score;
  assert.equal(points(item),100);
  assert.equal(points({...item,diskUsage:5000000}),100);
  assert.ok(points({...item,stargazerCount:4})<100);
});

test('an incumbent is replaced at the eight-point gap, not seven',()=>{
  const repos=[repo('old'),repo('challenge')];
  const opts=priority=>({limit:1,projects:{challenge:{priority}}});
  assert.deepEqual(names(repos,opts(7),['old']),['old']);
  assert.deepEqual(names(repos,opts(8),['old']),['challenge']);
});

test('one new project can enter a full selection without overriding locks',()=>{
  const items=Array.from({length:7},(_,i)=>repo('item'+i,{guide:true,visual:true,homepageUrl:'https://example.org',stargazerCount:600}));
  const result=names([...items,repo('new',{readme:false,createdAt:now})],{projects:{item6:{locked:true}}},items.slice(0,6).map(r=>r.name));
  assert.equal(result[0],'item6'); assert.equal(result.length,6); assert.ok(result.includes('new'));
  assert.deepEqual(names([repo('locked'),repo('new',{createdAt:now})],{limit:1,projects:{locked:{locked:true}}}),['locked']);
});

test('manual exclusions, end dates and lock conflicts fail predictably',()=>{
  const repos=[repo('item'),repo('second')];
  assert.deepEqual(names(repos,{projects:{item:{until:'2026-12-14',locked:true}}}),['second']);
  assert.throws(()=>names(repos,{limit:1,projects:{item:{locked:true},second:{locked:true}}}),/locked/);
  assert.throws(()=>names(repos,{projects:{item:{priority:11}}}),/score/);
  assert.throws(()=>names(repos,{projects:{item:{until:'tomorrow'}}}),/date/);
  assert.throws(()=>names(repos,{limit:7}),/settings/);
});

test('companions yield to independent projects and fold on the local date boundary',()=>{
  const c={...base,projects:{tree:{series:'x'},diy:{series:'x',soloUntil:'2026-12-25'}}};
  const data=record([repo('tree'),repo('diy')]);
  assert.equal(ranking(data,c,'2026-12-25T15:59:59Z').selected.length,2);
  const after=ranking(data,c,'2026-12-25T16:00:00Z').selected;
  assert.equal(after.length,1);assert.equal(after[0].related[0].name,'diy');
  const also=record([...data.repositories,repo('another')]);
  assert.deepEqual(ranking(also,{...c,limit:2},now).selected.map(x=>x.name),['another','tree']);
});

test('multiple cases and ordering of source pages cannot cause reshuffling on ties',()=>{
  const repos=[repo('zzz'),repo('AAA'),repo('other')];
  assert.deepEqual(names(repos),names([...repos].reverse()));
});

test('one activity per repository and merged totals exclude private and own PRs',()=>{
  const closed=pr('z/private',5);closed.repository.visibility='PRIVATE';
  const data=record([repo('project')],[pr('a/repo',1,old),pr('a/repo',3),pr('b/repo',4),closed,pr('paiwoo/repo',6)]);
  const out=render(readme,data,{...base,contributions:{'a/repo':'Integration','b/repo':'Compatibility'}},now);
  assert.equal(out.merged,3);
  const activity=section(out.text,'activity');
  assert.ok(activity.includes('🎉 Merged PR [#3]') && !activity.includes('Merged PR [#1]'));
  assert.ok(!out.text.includes('z/private'));
  assert.ok(section(out.text,'contributions').includes('| **2** |') && section(out.text,'contributions').includes('| **1** |'));
});

test('new projects get plain repository links without a card provider',()=>{
  const data=record([repo('some-new-thing',{description:'A tool for A & B <preview>'})]);
  const out=section(render(readme,data,base,now).text,'projects');
  assert.ok(out.includes('https://github.com/paiwoo/some-new-thing'));
  assert.ok(!out.includes('A tool for') && !out.includes('<preview>'));
  assert.doesNotMatch(out,/<(?:picture|source|img|table)|vercel[.]app/);
});

test('unfinished or undescribed repos never displace a usable project, even if brand new',()=>{
  const eligible=repo('usable',{description:'One click preview',homepageUrl:'https://example.org'});
  const repos=[eligible,repo('empty',{createdAt:now,description:'Work in progress'}),
    repo('not-ready',{createdAt:now,guide:true,visual:true}),repo('no-readme',{readme:false,description:'Test',release:{date:now}})];
  assert.deepEqual(names(repos,{requireReady:true}),['usable']);
  assert.deepEqual(names([repo('notes')],{requireReady:true}),[]);
  assert.deepEqual(names([repo('notes')],{requireReady:true,projects:{notes:{locked:true}}}),['notes']);
});

test('projects are just links, with no project covers or profile restyling',()=>{
  const page=render(readme,record([repo('arc-film-skill'),repo('codexhost-task-chimes',{release:{tag:'v1',date:now,downloads:2}}),repo('christmas-tree',{homepageUrl:'https://example.org'})]),config,now).text;
  const links=section(page,'projects');
  assert.ok(links.includes('Arc Film') && links.includes('Task Chimes') && links.includes('粒子圣诞树'));
  assert.ok(!links.includes('<img') && !links.includes('<table') && !links.includes('⭐'));
  assert.ok(page.includes('# Hi, I\'m Paiven 👋') && page.includes('img.shields.io/badge/X-'));
  assert.ok(page.includes('mp.weixin.qq.com') && page.includes('logo=wechat'));
  assert.equal((page.match(/<details>/g)??[]).length,2);
  const main=page.slice(page.indexOf('</details>'),page.lastIndexOf('<details>'));
  assert.ok(main.includes('🐍 Contribution Activity / 提交轨迹') && main.includes('github-snake-dark.svg'));
  assert.ok(main.includes('🤝 Open Source Contributions / 开源贡献'));
  assert.ok(main.includes('全部记录 ↗'));
  assert.ok(page.includes('⚡ Recent GitHub Activity / 最近动态（自动更新）'));
});

test('a scheduled update drops an expired recommendation, invalid boundaries stop the run',()=>{
  const data=record([repo('xmas')]);
  const oldPage=render(readme,data,base,now).text;
  const cfg={...base,projects:{xmas:{until:'2026-12-14'}}};
  const page=render(oldPage,data,cfg,now).text;
  assert.doesNotMatch(page,/xmas/);
  assert.throws(()=>render(oldPage.replace('<!--END_SECTION:projects-->',''),data,base,now),/Invalid section/);
});

test('a featured plugin is listed once and other tools link to the current stable release',()=>{
  const released=(name,tag)=>repo(name,{description:'Demo',release:{tag,date:now,downloads:7}});
  const data=record([released('codexhost-task-chimes','v1.0'),released('codexhost-task-pet','v2.0'),
    released('visible','v3.0')]);
  const result=render(readme,data,config,now);
  assert.deepEqual(result.selected.map(x=>x.name),['codexhost-task-chimes','visible']);
  const block=section(result.text,'projects');
  assert.ok(block.includes('More Tools') && block.indexOf('Task Chimes')<block.indexOf('Task Pet'));
  assert.equal(block.split('Task Chimes').length,2);
  assert.equal(block.split('Task Pet').length,2);
  assert.match(block,/codexhost-task-pet[/]releases[/]latest/);
  data.repositories[1].release.tag='v2.1';
  const changed=render(result.text,data,config,now).text;
  assert.equal(section(changed,'projects'),block);
  assert.equal(render(changed,data,config,now).text,changed);
});

test('tools use only public active releases and never trust external link fields',()=>{
  const pet={release:{tag:'v1',date:now,downloads:1}};
  for (const values of [{visibility:'PRIVATE'},{owner:{login:'elsewhere'}},{isArchived:true},{isFork:true},
    {isDisabled:true},{isEmpty:true},{isMirror:true},{release:null}]) {
    const data=record([repo('codexhost-task-pet',{...pet,...values})]);
    const html=section(render(readme,data,config,now).text,'projects');
    assert.ok(!html.includes('Task Pet') && !html.includes('More Tools'));
  }
  const data=record([repo('codexhost-task-pet',{release:{tag:'v1](x)/a',url:'https://bad.example/',date:now,downloads:1}})]);
  const block=section(render(readme,data,config,now).text,'projects');
  assert.ok(block.includes('/releases/latest') && !block.includes('](x)') && !block.includes('bad.example'));
});

test('only a public guide and stable release let a preferred project replace the fallback',()=>{
  const release={tag:'v1',date:now,downloads:1};
  const names=['codexhost-task-chimes','photo-clue-skill','zhihu-search'];
  const data=record([...names,'arc-film-skill','christmas-tree','christmas-tree-skill','recipro'].reverse()
    .map(name=>repo(name,{release})));
  const after='2026-12-25T16:00:00Z';
  for(const changes of [{readme:false},{release:null},{visibility:'PRIVATE'},{isArchived:true},{isFork:true}]){
    const incomplete=record(data.repositories.map(r=>r.name==='zhihu-search'?{...r,...changes}:r));
    const page=render(readme,incomplete,config,after);
    assert.deepEqual(page.selected.map(x=>x.name),[...names.slice(0,2),'arc-film-skill']);
    assert.doesNotMatch(section(page.text,'projects'),/Zhihu Search|christmas-tree/);
  }
  const result=render(readme,data,config,after);
  assert.deepEqual(result.selected.map(x=>x.name),names);
  const block=section(result.text,'projects');
  assert.ok(block.includes('Photo Clue') && block.includes('Recipro'));
  assert.equal(block.split('Arc Film').length,2);
  assert.equal(render(result.text,data,config,after).text,result.text);
});

test('headline and selected rows use the same filtered merge set, without linking individual PRs',()=>{
  const one=pr('outside/X',5);
  const data=record([], [one,pr('outside/x',5),pr('paiwoo/x',99),{...one,number:6,mergedAt:null},
    {...one,number:7,author:{login:'someone-else'}}]);
  const custom={...config,contributions:{'outside/X':'Tools','outside/Y':'Runtime'}};
  const first=render(readme,data,custom,now).text;
  assert.ok(first.includes('1 merged pull request across 1 open-source project.'));
  const block=section(first,'contributions');
  assert.ok(block.includes('(https://github.com/outside/X)') && !block.includes('/pull/5'));
  data.merged.push(pr('outside/x',8),pr('outside/Y',9));
  const next=render(first,data,custom,now).text;
  assert.ok(next.includes('3 merged pull requests across 2 open-source projects.'));
  assert.equal(section(next,'contributions').split('| [**').length,3);
});

test('1,000 merges across 100 projects keep the same four summary rows as 4 merges',()=>{
  const entries=Array.from({length:100},(_,i)=>['org/tool'+i,'Shared direction '+i]);
  const info={...config,contributions:Object.fromEntries(entries)};
  const merges=Array.from({length:1000},(_,i)=>({...pr(entries[i%100][0],i+1),title:'One-off title '+i}));
  const build=arr=>section(render(readme,record([],arr),info,now).text,'contributions');
  const few=build(merges.slice(0,4)),many=build(merges);
  assert.ok(many.includes('1000 merged pull requests across 100 open-source projects.'));
  assert.equal(many.split('| [**').length-1,4);
  assert.equal(many.split('| **10** |').length-1,4);
  assert.equal(many.split('github.com/search?').length-1,1);
  assert.equal(many.split('\n').length,few.split('\n').length);
  assert.doesNotMatch(many,/One-off title|\/pull\/|\/pulls\?|Shared direction 4/);
  assert.equal(many,build([...merges].reverse()));
});

test('a stale or malformed README is never partly updated; user text is preserved',()=>{
  const data=record([repo('test')]);
  const invalid=readme.replace('<!--END_SECTION:activity-->','');
  assert.throws(()=>render(invalid,data,base,now),/Invalid section/);
  assert.throws(()=>render(readme+'<!--START_SECTION:projects-->',data,base,now),/Invalid section/);
  const changed='Intro\r\n'+readme.replace(/\r?\n/g,'\r\n')+'\r\nCustom footer';
  const first=render(changed,data,base,now).text;
  assert.ok(first.startsWith('Intro\r\n') && first.endsWith('Custom footer'));
  assert.ok(!first.replaceAll('\r\n','').includes('\n'));
  assert.equal(render(first,data,base,now).text,first);
});

test('a scheduled refresh recomputes links, activity and PRs together',()=>{
  const data=record([repo('example')]);
  const first=render(readme,data,base,now).text;
  const more=record([...data.repositories,repo('later')],[pr('upstream/project',9)]);
  const updated=render(first,more,base,now).text;
  assert.ok(section(updated,'projects').includes('later'));
  assert.match(section(updated,'activity'),/🎉 Merged PR \[#9\]/);
  assert.ok(section(updated,'contributions').includes('1 merged pull request across 1 open-source project.'));
  assert.ok(!section(updated,'contributions').includes('upstream/project'));
  more.repositories[0].visibility='PRIVATE';
  assert.ok(!section(render(updated,more,base,now).text,'projects').includes('example'));
});

test('current profile template preserves the social bar, snake and contribution anchors',()=>{
  const example=record([repo('arc-film-skill'),repo('christmas-tree')]);
  const page=render(readme,example,config,now).text;
  assert.ok(page.includes('wechat-qrcode.png') && page.includes('github-snake-dark.svg'));
  assert.ok(page.indexOf('START_SECTION:projects')>page.indexOf('github-snake.svg'));
  assert.equal(render(page,example,config,now).text,page);
});

const page=(nodes,totalCount,after)=>({nodes,totalCount,pageInfo:{hasNextPage:!!after,endCursor:after}});
test('pagination and public merged PR ingestion use explicit constraints',async()=>{
  const data=await collect(async (query,vars)=>{
    if (vars.q) {
      assert.match(vars.q,/is:public is:pr is:merged/);
      return {search:{issueCount:1,nodes:[pr('open/project',8)],pageInfo:{hasNextPage:false}}};
    }
    assert.match(query,/privacy:PUBLIC/);
    return {user:{repositories:vars.after?page([repo('paiwoo')],2,null):page([repo('new')],2,'cursor')}};
  },'paiwoo');
  assert.equal(data.repositories.length,2); assert.equal(data.merged.length,1);
});

test('the collector rejects truncated searches, repeated cursors and private data',async()=>{
  const call=p=>collect(async(q,v)=>v.q?{search:page([],0,null)}:{user:{repositories:p}},'paiwoo');
  await assert.rejects(call(page([repo('paiwoo')],101,null)),/Incomplete/);
  await assert.rejects(call(page([repo('paiwoo')],1,'loop')),/cursor/);
  await assert.rejects(call(page([repo('paiwoo'),repo('hidden',{visibility:'PRIVATE'})],2,null)),/visibility/);
  await assert.rejects(call(page([],0,null)),/Missing profile/);
});
