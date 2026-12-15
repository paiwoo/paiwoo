import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {collect} from './github.mjs';
import {recent} from './activity.mjs';
import {render} from './render.mjs';

const readmeFile=new URL('../README.md',import.meta.url);
const configFile=new URL('../config/projects.json',import.meta.url);
const cfg=JSON.parse(readFileSync(configFile,'utf8'));

export function refresh(data, write=false, at=new Date().toISOString()) {
  const before=readFileSync(readmeFile,'utf8');
  const result=render(before,data,cfg,at);
  const names=result.selected.map(x=>x.name);
  console.table(result.eligible.map(({name,parts,score})=>({name,...parts,score,slot:names.indexOf(name)+1||'-'})));
  console.log(result.merged+' merged PRs. '+(before===result.text?'No changes.':write?'Updating README.':'Preview only.'));
  if (write && before!==result.text) writeFileSync(readmeFile,result.text,'utf8');
  return result;
}

export async function update(github, write=false) {
  const events=async username=>(await github.request('GET /users/{username}/events/public',{username,per_page:100})).data;
  const [data,feed]=await Promise.all([collect(github.graphql,cfg.owner),recent(github.graphql,events,cfg.owner)]);
  const result=refresh({...data,...feed},write);
  const names=result.selected.map(x=>cfg.owner+'/'+x.name);
  return {pins:feed.pins,featured:names,merged:result.merged};
}

// Local preview: node scripts/profile.mjs ../review/public.json [--write]
if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const [, ,file, option]=process.argv;
  if (!file || (option && option!=='--write')) throw Error('Expected a local JSON snapshot and optionally --write');
  const data=JSON.parse(readFileSync(file,'utf8'));
  refresh(data,option==='--write',data.retrievedAt);
}
