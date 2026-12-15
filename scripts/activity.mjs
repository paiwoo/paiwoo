// Match the profile's existing public event types. A user's events can be delayed,
// so also read the creation/merge/publish timestamps from GitHub's underlying records.
const recentQuery = 'query ProfileActivity($login:String!, $issues:String!, $pulls:String!) {' +
  ' user(login:$login) { pinnedItems(first:6){nodes{...on Repository{nameWithOwner visibility}}} }' +
  ' issues:search(type:ISSUE,query:$issues,first:20){nodes{... on Issue {number createdAt author{login} repository{nameWithOwner visibility}}}}' +
  ' pulls:search(type:ISSUE,query:$pulls,first:20){nodes{... on PullRequest {number createdAt author{login} repository{nameWithOwner visibility}}}} }';

export const validRepo = name => typeof name==='string' && /^[a-z0-9-]+\/[a-z0-9._-]+$/i.test(name);
const validNumber = n => Number.isSafeInteger(n) && n>0;
const web = 'https://github.com/';
const actions={
  issue:{opened:'❗ Opened issue',reopened:'🔓 Reopened issue',closed:'🔒 Closed issue'},
  pull:{opened:'💪 Opened PR',merged:'🎉 Merged PR',closed:'❌ Closed PR',reopened:'🔓 Reopened PR'},
  comment:{created:'🗣 Commented on'}, release:{published:'🚀 Published release'}
};

function event(repo, date, kind, action, number, detail={}) {
  const verb=actions[kind]?.[action];
  if (typeof verb!=='string' || !validRepo(repo) || !Number.isFinite(Date.parse(date))) return null;
  const home=web+repo;
  if (kind==='release') {
    if (!detail.tag) return null;
    return {repo,date,verb,label:detail.name||detail.tag,url:home+'/releases/tag/'+encodeURIComponent(detail.tag)};
  }
  if (!validNumber(number)) return null;
  const route=kind==='pull'||detail.isPull?'pull':'issues';
  const suffix=kind==='comment' && validNumber(detail.id)?'#issuecomment-'+detail.id:'';
  return {repo,date,verb,label:'#'+number,url:home+'/'+route+'/'+number+suffix};
}

export function publicEvent(row,login) {
  if (!row?.public || row.actor?.login?.toLowerCase()!==login.toLowerCase()) return null;
  const repo=row.repo?.name, p=row.payload??{}, date=row.created_at;
  if (row.type==='PullRequestEvent') {
    const action=p.action==='closed' && p.pull_request?.merged?'merged':p.action;
    const when=action==='opened'?p.pull_request?.created_at:action==='merged'?p.pull_request?.merged_at:null;
    return event(repo,when||date,'pull',action,p.number??p.pull_request?.number);
  }
  if (row.type==='IssuesEvent') {
    const when=p.action==='opened'?p.issue?.created_at:p.action==='closed'?p.issue?.closed_at:null;
    return event(repo,when||date,'issue',p.action,p.issue?.number);
  }
  if (row.type==='IssueCommentEvent') {
    return event(repo,p.comment?.created_at||date,'comment',p.action,p.issue?.number,
      {id:p.comment?.id,isPull:!!p.issue?.pull_request});
  }
  if (row.type==='ReleaseEvent' && !p.release?.draft) {
    return event(repo,p.release?.published_at||date,'release',p.action,null,
      {name:p.release?.name,tag:p.release?.tag_name});
  }
  return null;
}

export async function recent(graphql, listPublicEvents, login) {
  const query='is:public author:'+login+' sort:created-desc';
  const [index,rows]=await Promise.all([
    graphql(recentQuery,{login,issues:query+' is:issue',pulls:query+' is:pr'}),
    listPublicEvents(login)
  ]);
  if (!Array.isArray(rows) || !Array.isArray(index?.issues?.nodes) || !Array.isArray(index?.pulls?.nodes)) {
    throw new Error('Incomplete public activity response');
  }
  const events=rows.map(r=>publicEvent(r,login)).filter(Boolean);
  for(const [kind,records] of [['issue',index.issues.nodes],['pull',index.pulls.nodes]]) {
    for (const item of records) {
      if(item?.author?.login!==login || item.repository?.visibility!=='PUBLIC') continue;
      const e=event(item.repository.nameWithOwner,item.createdAt,kind,'opened',item.number);
      if(e) events.push(e);
    }
  }
  const pins=(index.user?.pinnedItems?.nodes??[]).filter(r=>r?.visibility==='PUBLIC').map(r=>r.nameWithOwner);
  // Keep only link metadata. No raw issue/comment bodies are persisted in the preview.
  return {events,pins};
}

export function latest(data,prs,limit=5) {
  const own=data.login.toLowerCase();
  const events=[...(data.events??[])];
  for (const p of prs) events.push(event(p.repository.nameWithOwner,p.mergedAt,'pull','merged',p.number));
  const publicRepos=new Set();
  for (const r of data.repositories) {
    if (r.visibility!=='PUBLIC'||r.owner?.login!==data.login||r.name===data.login) continue;
    const name=r.owner.login+'/'+r.name;
    publicRepos.add(name.toLowerCase());
    if (r.release && !r.isFork) events.push(event(name,r.release.date,'release','published',null,r.release));
  }
  const seen=new Set(), result=[];
  const weight=e=>e.verb==='🎉 Merged PR'?1:0;
  for(const e of events.filter(Boolean).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date) ||
      weight(b)-weight(a) || a.repo.localeCompare(b.repo,'en') || a.url.localeCompare(b.url,'en'))) {
    if (!validRepo(e.repo) || !Number.isFinite(Date.parse(e.date)) || !e.url.startsWith(web+e.repo+'/')) continue;
    const key=e.repo.toLowerCase();
    if (seen.has(key) || (key.startsWith(own+'/') && !publicRepos.has(key))) continue;
    seen.add(key);result.push(e);
    if (result.length>=limit) break;
  }
  return result;
}
