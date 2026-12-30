// Reads the user's activity from GitHub through the GitHub CLI (`gh`).
// Every request is read-only. Tokens stay in memory and are never printed.

import { spawn } from 'node:child_process';

const HOST = 'github.com';
const PARALLEL_REQUESTS = 6;
const ATTEMPTS = 3;

/**
 * Runs gh with an argument array, never a shell string.
 *
 * @param {string[]} args gh arguments.
 * @param {string} [token] Token for this one process; gh's own login when omitted.
 * @returns {Promise<string>} Standard output.
 * @throws {Error} When gh is missing or exits with an error.
 */
function gh(args, token) {
  return new Promise((resolve, reject) => {
    const env = token ? { ...process.env, GH_TOKEN: token } : process.env;
    const child = spawn('gh', args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => reject(new Error(error.code === 'ENOENT'
      ? 'The GitHub CLI (gh) is not installed. See https://cli.github.com.' : error.message)));
    child.on('close', (status) => (status === 0 ? resolve(stdout) : reject(new Error(stderr.trim() || `gh exited with ${status}`))));
  });
}

/** Runs a GraphQL query, retrying because GitHub sometimes times out. */
async function graphql(token, query, variables = {}) {
  const args = ['api', 'graphql', '--hostname', HOST, '-f', `query=${query}`];
  for (const [name, value] of Object.entries(variables)) if (value) args.push('-f', `${name}=${value}`);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return JSON.parse(await gh(args, token)).data;
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
    }
  }
}

/**
 * Finds every GitHub login available on this computer. A GH_TOKEN or
 * GITHUB_TOKEN variable takes over, as it does for gh itself. The active gh
 * account is never switched.
 *
 * @returns {Promise<{login: string, id: string, token: string|undefined}[]>} At least one login.
 * @throws {Error} When no user login works.
 */
export async function findLogins() {
  let names = [undefined];
  if (!process.env.GH_TOKEN && !process.env.GITHUB_TOKEN) {
    try {
      const { hosts } = JSON.parse(await gh(['auth', 'status', '--hostname', HOST, '--json', 'hosts']));
      names = hosts[HOST].filter((account) => account.state === 'success').map((account) => account.login);
    } catch {
      names = [undefined]; // Older gh releases have no JSON output: use the active login.
    }
  }
  const logins = [];
  for (const name of names.length ? names : [undefined]) {
    const token = name && (await gh(['auth', 'token', '--hostname', HOST, '--user', name])).trim();
    let viewer;
    try {
      ({ viewer } = await graphql(token, '{ viewer { login id } }'));
    } catch (error) {
      throw new Error(`No working GitHub user login. Run "gh auth login" first. (${error.message})`);
    }
    logins.push({ ...viewer, token });
  }
  return logins;
}

/** Lists repositories one login can reach that may hold commits in the month. */
async function candidateRepos({ token }, month) {
  const names = [];
  // Newest push first, so stop at the first repository not pushed since the start.
  for (let page = 1; ; page += 1) {
    const repos = JSON.parse(await gh(['api', '--hostname', HOST, `user/repos?sort=pushed&direction=desc&per_page=100&page=${page}`], token));
    const pushed = repos.filter((repo) => Date.parse(repo.pushed_at) >= Date.parse(month.start));
    names.push(...pushed.map((repo) => repo.full_name));
    if (pushed.length < 100) break;
  }
  // Adds public projects the user contributes to without being a member.
  const { viewer } = await graphql(token, `query($from: DateTime!, $to: DateTime!) {
    viewer { contributionsCollection(from: $from, to: $to) {
      commitContributionsByRepository(maxRepositories: 100) { repository { nameWithOwner } }
    } }
  }`, { from: month.start, to: month.end });
  names.push(...viewer.contributionsCollection.commitContributionsByRepository.map((entry) => entry.repository.nameWithOwner));
  return names;
}

/** Reads one repository; returns null when the user has no commits in the month. */
async function readRepo(token, name, userIds, month) {
  const [owner, repository] = name.split('/');
  const variables = { owner, name: repository, since: month.start, until: month.end };
  const mine = userIds.map((id, index) => `mine${index}: history(first: 1, since: $since, until: $until, author: {id: ${JSON.stringify(id)}}) { totalCount nodes { committedDate } }`).join('\n');
  const declare = '$owner: String!, $name: String!, $since: GitTimestamp!, $until: GitTimestamp!, $after: String';
  const mineIn = (target) => userIds.map((_, index) => target?.[`mine${index}`]).filter(Boolean);

  const dates = [];
  let details;
  let after;
  do {
    const data = await graphql(token, `query(${declare}) { repository(owner: $owner, name: $name) {
      isArchived
      defaultBranchRef { target { ... on Commit { all: history(first: 1, since: $since, until: $until) { totalCount } ${mine} } } }
      refs(refPrefix: "refs/heads/", first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { target { ... on Commit { ${mine} } } }
      }
    } }`, { ...variables, after });
    details = data.repository;
    for (const branch of details.refs?.nodes ?? []) {
      for (const history of mineIn(branch.target)) dates.push(...history.nodes.map((node) => node.committedDate));
    }
    after = details.refs?.pageInfo.hasNextPage ? details.refs.pageInfo.endCursor : null;
  } while (after);
  if (!dates.length) return null;

  const target = details.defaultBranchRef?.target;
  const commits = mineIn(target).reduce((sum, history) => sum + history.totalCount, 0);
  const others = (target?.all?.totalCount ?? 0) - commits;
  return {
    name,
    archived: details.isArchived,
    lastCommit: dates.sort((a, b) => Date.parse(b) - Date.parse(a))[0],
    commits,
    // Who the others are only matters when they outnumber the user.
    topOther: others > commits ? await topOtherAuthor(token, declare, variables, userIds) : null,
  };
}

/** Finds the person, never a bot, with the most default-branch commits besides the user. */
async function topOtherAuthor(token, declare, variables, userIds) {
  const people = new Map();
  let after;
  do {
    const data = await graphql(token, `query(${declare}) { repository(owner: $owner, name: $name) {
      defaultBranchRef { target { ... on Commit { history(first: 100, since: $since, until: $until, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { author { name user { id } } }
      } } } }
    } }`, { ...variables, after });
    const { nodes, pageInfo } = data.repository.defaultBranchRef.target.history;
    for (const { author } of nodes) {
      if (!author?.name || author.name.endsWith('[bot]') || userIds.includes(author.user?.id)) continue;
      people.set(author.name, (people.get(author.name) ?? 0) + 1);
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
  const [top] = [...people].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return top ? { name: top[0], commits: top[1] } : null;
}

/**
 * Collects the user's commits in one month across every repository the logins
 * can reach.
 *
 * @param {{login: string, id: string, token: string|undefined}[]} logins Result of findLogins().
 * @param {{start: string, end: string}} month Covered instants in ISO 8601.
 * @returns {Promise<{repos: import('./report.mjs').RepoActivity[], unread: string[]}>}
 *   Repositories with commits, and the names of any that could not be read.
 * @throws {Error} When the list of repositories itself cannot be read.
 */
export async function collectActivity(logins, month) {
  const queue = new Map(); // name -> token of the first login that can reach it
  for (const login of logins) {
    for (const name of await candidateRepos(login, month)) if (!queue.has(name)) queue.set(name, login.token);
  }
  const waiting = [...queue];
  const userIds = logins.map((login) => login.id);
  const repos = [];
  const unread = [];
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, async () => {
    while (waiting.length) {
      const [name, token] = waiting.shift();
      try {
        const repo = await readRepo(token, name, userIds, month);
        if (repo) repos.push(repo);
      } catch {
        unread.push(name);
      }
    }
  }));
  return { repos, unread };
}
