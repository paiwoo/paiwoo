// Only public repositories and public merged PRs authored by the profile owner.
// Keep query results small. Do not read issue bodies, commit messages or private activity.
const repos = 'query ProfileRepos($login:String!, $after:String) { user(login:$login) {' +
  'repositories(first:25, after:$after, ownerAffiliations:OWNER, privacy:PUBLIC, orderBy:{field:NAME,direction:ASC}) {' +
  ' totalCount pageInfo {hasNextPage endCursor} nodes {' +
  ' name owner{login} visibility isFork isEmpty isArchived isDisabled isMirror' +
  ' createdAt stargazerCount forkCount homepageUrl description' +
  ' defaultBranchRef { target { ... on Commit {committedDate} } }' +
  ' files:object(expression:"HEAD:"){... on Tree{ entries{name} }}' +
  ' latestRelease {isDraft isPrerelease tagName name publishedAt url releaseAssets(first:50){nodes{name downloadCount}}}' +
  ' } } } }';

const pulls = 'query ProfilePulls($q:String!, $after:String) {' +
  ' search(type:ISSUE, query:$q, first:100, after:$after) {' +
  ' issueCount pageInfo {hasNextPage endCursor} nodes { ... on PullRequest {' +
  ' author {login} number title mergedAt url repository {nameWithOwner visibility isFork} } } } }';

async function pages(fetchPage) {
  const all = [];
  let after = null, total;
  const seen = new Set();
  for (;;) {
    const page = await fetchPage(after);
    const count = page?.totalCount ?? page?.issueCount;
    if (!Number.isInteger(count) || !Array.isArray(page?.nodes) || !page.pageInfo ||
        (total !== undefined && total !== count) || page.nodes.some(row => !row)) {
      throw new Error('Invalid or changing GitHub result. Keeping the previous profile.');
    }
    total = count;
    all.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) break;
    after = page.pageInfo.endCursor;
    if (!after || seen.has(after) || page.nodes.length === 0) throw new Error('Invalid GitHub cursor');
    seen.add(after);
  }
  // Search is capped at 1,000. Never replace the previous totals with a truncated set.
  if (all.length !== total) throw new Error('Incomplete GitHub result: ' + all.length + '/' + total);
  return all;
}

export async function collect(graphql, login) {
  const q = 'is:public is:pr is:merged author:' + login + ' -user:' + login + ' sort:created-asc';
  const repositories = await pages(async after => (await graphql(repos,{login,after})).user?.repositories);
  const merged = await pages(async after => (await graphql(pulls,{q,after})).search);
  if (!repositories.some(r => r.name === login && r.owner?.login === login) ||
      new Set(repositories.map(r => r.name)).size !== repositories.length ||
      new Set(merged.map(p => p.url)).size !== merged.length) throw new Error('Missing profile or duplicate data');
  if (repositories.some(r => r.owner?.login !== login || r.visibility !== 'PUBLIC') ||
      merged.some(p => !p.repository || p.repository.visibility !== 'PUBLIC' ||
        p.author?.login !== login || !p.mergedAt || !p.number || !p.url)) {
    throw new Error('Unexpected account, visibility or pull request');
  }
  return {login, repositories: repositories.map(r => {
    const entries = (r.files?.entries ?? []).map(e => e.name.toLowerCase());
    const rel = r.latestRelease;
    const stable = rel && rel.publishedAt && !rel.isDraft && !rel.isPrerelease;
    const {files, defaultBranchRef, latestRelease, ...info} = r;
    return {...info, committedAt: defaultBranchRef?.target?.committedDate ?? null,
      readme: entries.some(f => /^readme(?:\.|$)/.test(f)),
      guide: entries.some(f => /^(?:docs?|guide|examples?|tutorials?)$/.test(f)),
      visual: entries.some(f => /^(?:screenshots?|preview|demo|examples?)(?:\.|$)/.test(f)),
      release: stable ? {tag:rel.tagName, name:rel.name, date:rel.publishedAt, url:rel.url,
        downloads:rel.releaseAssets.nodes.filter(a => !/\.(?:png|jpe?g|sha256|txt|asc|sig)$/i.test(a.name))
          .reduce((total,a) => total+a.downloadCount,0)} : null};
  }), merged};
}
