const DAY = 86_400_000;
export const localDay = time => new Date(Date.parse(time) + 8*3_600_000).toISOString().slice(0,10);
const days = (today, date) => (Date.parse(today) - Date.parse(localDay(date))) / DAY;
const bounded = (count, weight, limit) => Math.min(limit, weight * Math.log2(1 + count));

export function evaluate(repo, meta, today, boostDays) {
  const age = days(today, repo.createdAt);
  const recent = Math.min(...[repo.committedAt,repo.release?.date,repo.createdAt]
    .filter(Boolean).map(date => days(today,date)));
  const parts = {
    maturity: (repo.readme ? 10 : 0) + (repo.guide || meta.guide ? 5 : 0) + (repo.release ? 10 : 0),
    display: (meta.link || repo.homepageUrl ? 10 : 0) + (repo.visual || meta.visual ? 6 : 0) +
      (repo.release ? 4 : 0),
    adoption: Math.round(bounded(repo.stargazerCount,2,10) + bounded(repo.forkCount,1.5,5) +
      bounded(repo.release?.downloads ?? 0,0.5,5)),
    activity: recent < 14 ? 15 : recent < 45 ? 10 : recent < 90 ? 5 : 0,
    newProject: age >= 0 && age < boostDays ? 10 : 0,
    priority: meta.priority ?? 0
  };
  const score = Object.values(parts).reduce((a,b) => a+b,0);
  if (!Number.isFinite(score) || !Number.isInteger(parts.priority) || parts.priority<0 || parts.priority>10) {
    throw new Error('Invalid score for ' + repo.name);
  }
  return {name:repo.name, repo, meta, parts, score, fresh:parts.newProject > 0};
}

export function ranking(data, cfg, at, previous=[]) {
  const today = localDay(at);
  const {owner,limit,replaceGap,boostDays,projects,exclude} = cfg;
  if (owner!==data.login || !Number.isInteger(limit) || limit<1 || limit>6 || !Array.isArray(exclude) ||
      !Number.isInteger(replaceGap) || replaceGap<0 || !Number.isInteger(boostDays) || boostDays<0) {
    throw new Error('Invalid account or selection settings');
  }
  const eligible = data.repositories.filter(r => r.visibility==='PUBLIC' && r.owner?.login===owner &&
    r.name!==owner && !r.isFork && !r.isArchived && !r.isDisabled && !r.isEmpty && !r.isMirror &&
    !exclude.includes(r.name) && /^[a-zA-Z0-9_.-]+$/.test(r.name));
  const sorted = eligible.map(repo => evaluate(repo,Object.hasOwn(projects,repo.name) ? projects[repo.name] : {},today,boostDays))
    .sort((a,b) => Number(!!b.meta.locked)-Number(!!a.meta.locked) || b.score-a.score ||
      b.repo.createdAt.localeCompare(a.repo.createdAt) || a.name.localeCompare(b.name,'en'));
  const groups = new Set(), primary = [], extras = [], active = [];
  for (const item of sorted) {
    const {series,soloUntil,until,locked} = item.meta;
    for (const date of [until,soloUntil].filter(Boolean)) {
      if (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0,10)!==date) {
        throw new Error('Bad feature date for ' + item.name);
      }
    }
    if (until && until<today) continue;
    // This filter is only for featured links. Activity is independent of ranking.
    const r=item.repo;
    // A featured project needs both a guide and a stable release. Never bypass the public filter.
    if (item.meta.featureOnRelease && !(r.readme && r.release?.tag)) continue;
    if (cfg.requireReady && !locked && !(r.readme && (item.meta.title || r.description?.trim()) &&
        (r.release || r.homepageUrl || item.meta.link || (r.guide && r.visual)))) continue;
    active.push(item);
    // Tools have their own release links and don't compete for a second slot.
    if (item.meta.tool) continue;
    // A seasonal companion may fill an empty place. It never crowds out another series.
    if (!locked && series && (soloUntil || groups.has(series))) extras.push(item);
    else {
      primary.push(item);
      if (series) groups.add(series);
    }
  }
  const fixed = primary.filter(x => x.meta.locked);
  if (fixed.length>limit) throw new Error('More locked projects than available spaces');
  for (const name of Object.keys(projects)) {
    const item = primary.find(x => x.name===name && x.meta.featureOnRelease && !x.meta.locked);
    if (item && fixed.length<limit) fixed.push(item);
  }
  const rest = primary.filter(x => !fixed.includes(x));
  const seats = limit-fixed.length;
  // Start from eligible incumbents. A replacement must beat the weakest by the configured gap.
  const kept = rest.filter(x => previous.includes(x.name)).slice(0,seats);
  const position = new Map(rest.map((item,i)=>[item,i]));
  const order = (a,b) => position.get(a)-position.get(b);
  for (const candidate of rest) {
    if (!seats || kept.includes(candidate)) continue;
    if (kept.length<seats) kept.push(candidate);
    else if (candidate.score>kept.at(-1).score && candidate.score-kept.at(-1).score>=replaceGap) {
      kept[kept.length-1]=candidate;
    }
    kept.sort(order);
  }
  const newPick = rest.find(x=>x.fresh);
  if (seats && newPick && ![...fixed,...kept].some(x=>x.fresh)) {
    kept.splice(seats-1,1,newPick);
    kept.sort(order);
  }
  const selected=[...fixed,...kept];
  for (const extra of extras) {
    const parent=selected.find(x=>x.meta.series===extra.meta.series);
    if (!parent) continue;
    if (extra.meta.soloUntil>=today && selected.length<limit) selected.push(extra);
    else (parent.related ??= []).push(extra);
  }
  return {selected, eligible:active};
}
