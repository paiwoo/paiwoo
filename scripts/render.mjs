import {ranking} from './rank.mjs';
import {latest,validRepo} from './activity.mjs';

const base = 'https://github.com/';
const lines = list => list.join('\n');
const escape = text => String(text).replace(/[\r\n\t]+/g,' ').replaceAll('&','&amp;')
  .replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
// Text from GitHub must stay text even inside links, lists and table cells.
const plain = text => escape(text).replace(/[\\\[\]*_~|\x60]/g,c=>'&#'+c.charCodeAt(0)+';');
const safeURL = url => url.replace(/[\s()<>]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());

function projectRow({name,meta,repo},cfg) {
  const url=base+cfg.owner+'/'+name;
  const summary=meta.summary || meta.tool;
  // Let GitHub resolve the current release even when the next scheduled refresh is late.
  const release=repo.release?.tag ? ' [最新版 ↗]('+url+'/releases/latest)' : '';
  return '- [**'+plain(meta.title || name)+'**]('+url+')'+(summary?'　'+plain(summary):'')+release;
}

export function projects(items,cfg) {
  if (!items.length) return '';
  return lines(['<!-- featured: '+items.map(x=>x.name).join(',')+' -->',
    '### 🧩 Selected Projects / 精选项目','',...items.map(item=>projectRow(item,cfg))]);
}

function tools(eligible,selected,cfg) {
  const shown=new Set(selected.map(x=>x.name));
  const available=new Map(eligible.filter(x=>!shown.has(x.name) && (x.meta.tool || x.meta.summary) && x.repo.release?.tag)
    .map(x=>[x.name,x]));
  const rows=Object.keys(cfg.projects).filter(name=>available.has(name)).map(name=>projectRow(available.get(name),cfg));
  return rows.length ? lines(['### More Tools / 更多工具','',...rows]) : '';
}

export function contributions(prs,cfg) {
  const groups=new Map();
  for (const pr of prs) {
    const name=pr.repository.nameWithOwner;
    const key=name.toLowerCase();
    if (!groups.has(key)) groups.set(key,{name,items:[]});
    groups.get(key).items.push(pr);
  }
  // A short editorial selection, independent of the all-project totals and recent activity.
  const output=[];
  for (const [key,focus] of Object.entries(cfg.contributions)) {
    const group=groups.get(key.toLowerCase());
    if (!group || !focus.trim()) continue;
    groups.delete(key.toLowerCase());
    const label=cfg.repoLabels?.[key] || group.name;
    output.push('| [**'+plain(label)+'**]('+base+group.name+') | **'+group.items.length+'** | '+plain(focus)+' |');
    if (output.length===4) break;
  }
  if (!output.length) return '';
  return lines(['| Project | PRs | Focus / 贡献方向 |','| --- | :---: | --- |',...output]);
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
  const showcase=[projects(selected,cfg),tools(eligible,selected,cfg)].filter(Boolean).join('\n\n');
  let text=section(readme,'projects',showcase);
  const count=new Set(prs.map(p=>p.repository.nameWithOwner.toLowerCase())).size;
  const summary='**'+prs.length+' merged pull request'+(prs.length===1?'':'s')+' across '+
    count+' open-source project'+(count===1?'':'s')+'.**';
  const search=base+'search?q=is%3Apr+is%3Amerged+is%3Apublic+author%3A'+cfg.owner+'+-user%3A'+cfg.owner+'&type=pullrequests';
  const overview=summary+' [全部记录 ↗]('+search+')';
  text=section(text,'contributions',[overview,contributions(prs,cfg)].filter(Boolean).join('\n\n'));
  text=section(text,'activity',activity(data,prs));
  return {text,selected,eligible,merged:prs.length};
}
