import {ranking} from './rank.mjs';
import {latest,validRepo} from './activity.mjs';

const base = 'https://github.com/';
const lines = list => list.join('\n');
const escape = text => String(text).replace(/[\r\n\t]+/g,' ').replaceAll('&','&amp;')
  .replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
// Text from GitHub must stay text even inside links, lists and table cells.
const plain = text => escape(text).replace(/[\\\[\]*_~|\x60]/g,c=>'&#'+c.charCodeAt(0)+';');
const safeURL = url => url.replace(/[\s()<>]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());

export function projects(items,cfg) {
  if (!items.length) return '';
  const links=items.map(({name,meta})=>'<a href="'+base+cfg.owner+'/'+name+'">'+escape(meta.title || name)+'</a>');
  return lines(['<!-- featured: '+items.map(x=>x.name).join(',')+' -->',
    '<p align="center">📌 '+links.join(' · ')+'</p>']);
}

export function contributions(prs,cfg) {
  const groups=new Map();
  for (const pr of prs) {
    const name=pr.repository.nameWithOwner;
    const key=name.toLowerCase();
    if (!groups.has(key)) groups.set(key,{name,items:[]});
    groups.get(key).items.push(pr);
  }
  // Retain the original wording and row order. Newly seen repositories follow those rows.
  const order=new Map(Object.keys(cfg.contributions).map((key,i)=>[key.toLowerCase(),i]));
  const pos=name=>order.get(name.toLowerCase())??Number.MAX_SAFE_INTEGER;
  const rows=[...groups.values()].sort((a,b)=>pos(a.name)-pos(b.name)||b.items.length-a.items.length||a.name.localeCompare(b.name,'en'));
  const output=['| Repository | Merged PRs | Focus / 主要贡献 |','| --- | :---: | --- |'];
  for (const {name,items} of rows) {
    items.sort((a,b)=>Date.parse(b.mergedAt)-Date.parse(a.mergedAt)||b.number-a.number);
    const recent=items[0];
    const url=items.length===1 ? base+name+'/pull/'+recent.number : base+name+'/pulls?q=is%3Apr+author%3A'+cfg.owner+'+is%3Amerged';
    const focus=cfg.contributions[name] || plain(recent.title || 'PR #'+recent.number);
    output.push('| [**'+name+'**]('+url+') | **'+items.length+'** | '+focus+' |');
  }
  return lines(output);
}

export function activity(data,prs) {
  return lines(latest(data,prs).map((e,i)=>(i+1)+'. '+e.verb+' ['+plain(e.label)+']('+safeURL(e.url)+') in ['+e.repo+']('+base+e.repo+')'));
}

// Replace only bounded blocks. Incomplete markers must never erase a hand-edited section.
function section(text,id,content) {
  const start='<!--START_SECTION:'+id+'-->', end='<!--END_SECTION:'+id+'-->';
  const a=text.indexOf(start), b=text.indexOf(end);
  if (a<0 || b<a+start.length || a!==text.lastIndexOf(start) || b!==text.lastIndexOf(end) ||
      text.slice(a+start.length,b).includes('<!--START_SECTION:')) throw Error('Invalid section: '+id);
  const nl=text.includes('\r\n')?'\r\n':'\n';
  return text.slice(0,a+start.length)+nl+content.replaceAll('\n',nl)+nl+text.slice(b);
}

export function render(readme,data,cfg,at) {
  const previous=readme.match(/<!-- featured: ([\w.,-]+) -->/)?.[1].split(',') ?? [];
  const {selected,eligible}=ranking(data,cfg,at,previous);
  const seen=new Set();
  const prs=data.merged.filter(p=>{
    const name=p.repository?.nameWithOwner;
    if (!validRepo(name) || p.repository.visibility!=='PUBLIC' || p.author?.login!==cfg.owner ||
        !p.mergedAt || name.toLowerCase().startsWith(cfg.owner.toLowerCase()+'/')) return false;
    const key=name.toLowerCase()+'#'+p.number;
    if (seen.has(key)) return false;
    seen.add(key);return true;
  });
  let text=section(readme,'projects',projects(selected,cfg));
  text=section(text,'contributions',contributions(prs,cfg));
  text=section(text,'activity',activity(data,prs));
  return {text,selected,eligible,merged:prs.length};
}
