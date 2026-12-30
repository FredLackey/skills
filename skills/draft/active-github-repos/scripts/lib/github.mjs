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

/** Raised when the user must say which GitHub login the report is for. */
export class LoginChoiceNeeded extends Error {}

/** Raised when the requested login is not signed in on this computer. */
export class UnknownLogin extends Error {}

/**
 * Picks the login to report on. With several to choose from it never guesses.
 *
 * @param {{login: string, active: boolean, state: string}[]} accounts Accounts listed by gh.
 * @param {string} [requested] Login the user chose, in any letter case.
 * @returns {{login: string, others: string[]}} The chosen login and the other working ones, in name order.
 * @throws {LoginChoiceNeeded} When several logins work, or the active one does not, and none was requested.
 * @throws {UnknownLogin} When the requested login is not a working one.
 * @throws {Error} When no login works.
 */
export function chooseLogin(accounts, requested) {
  const working = accounts.filter((account) => account.state === 'success').map((account) => account.login).sort();
  const active = accounts.find((account) => account.active)?.login;
  const list = [...new Set([...working, ...(active ? [active] : [])])].sort().map((login) => {
    const notes = [login === active && 'active', !working.includes(login) && 'not working, sign in again'].filter(Boolean);
    return `  ${login}${notes.length ? ` (${notes.join('; ')})` : ''}`;
  }).join('\n');

  if (!working.length) throw new Error('No working GitHub user login. Run "gh auth login" first.');
  if (requested) {
    const login = working.find((name) => name.toLowerCase() === requested.toLowerCase());
    if (!login) throw new UnknownLogin(`"${requested}" is not a working GitHub login on this computer. Available:\n${list}`);
    return { login, others: working.filter((name) => name !== login) };
  }
  if (working.length > 1 || (active && active !== working[0])) {
    throw new LoginChoiceNeeded(`Confirm which GitHub login to report on, then run again with --login NAME:\n${list}`);
  }
  return { login: working[0], others: [] };
}

/**
 * Finds the GitHub login to report on. A GH_TOKEN or GITHUB_TOKEN variable
 * takes over, as it does for gh itself. The active gh account is never switched.
 *
 * @param {string} [requested] Login the user chose.
 * @returns {Promise<{login: string, id: string, token: string|undefined, others: string[]}>}
 *   The login, its GitHub ID and token, and the other logins that were not used.
 * @throws {LoginChoiceNeeded|UnknownLogin|Error} See chooseLogin().
 */
export async function findLogin(requested) {
  let choice = { login: undefined, others: [] };
  let token;
  const fromVariable = Boolean(process.env.GH_TOKEN || process.env.GITHUB_TOKEN);
  if (!fromVariable) {
    const { hosts } = JSON.parse(await gh(['auth', 'status', '--hostname', HOST, '--json', 'hosts']));
    choice = chooseLogin(hosts[HOST] ?? [], requested);
    token = (await gh(['auth', 'token', '--hostname', HOST, '--user', choice.login])).trim();
  }
  let viewer;
  try {
    ({ viewer } = await graphql(token, '{ viewer { login id } }'));
  } catch (error) {
    throw new Error(`The GitHub login does not work. Run "gh auth login" first. (${error.message})`);
  }
  if (fromVariable && requested && requested.toLowerCase() !== viewer.login.toLowerCase()) {
    throw new UnknownLogin(`GH_TOKEN or GITHUB_TOKEN is set and belongs to "${viewer.login}", so "${requested}" cannot be used. Unset it first.`);
  }
  return { ...viewer, token, others: choice.others };
}

/** Lists repositories the login can reach that may hold commits in the month. */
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
async function readRepo({ token, id }, name, month) {
  const [owner, repository] = name.split('/');
  const variables = { owner, name: repository, since: month.start, until: month.end, id };
  const mine = 'mine: history(first: 1, since: $since, until: $until, author: {id: $id}) { totalCount nodes { committedDate } }';
  const declare = '$owner: String!, $name: String!, $since: GitTimestamp!, $until: GitTimestamp!, $after: String';

  const dates = [];
  let details;
  let after;
  do {
    const data = await graphql(token, `query(${declare}, $id: ID!) { repository(owner: $owner, name: $name) {
      isArchived
      defaultBranchRef { target { ... on Commit { all: history(first: 1, since: $since, until: $until) { totalCount } ${mine} } } }
      refs(refPrefix: "refs/heads/", first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { target { ... on Commit { ${mine} } } }
      }
    } }`, { ...variables, after });
    details = data.repository;
    for (const branch of details.refs?.nodes ?? []) {
      dates.push(...(branch.target?.mine?.nodes ?? []).map((node) => node.committedDate));
    }
    after = details.refs?.pageInfo.hasNextPage ? details.refs.pageInfo.endCursor : null;
  } while (after);
  if (!dates.length) return null;

  const target = details.defaultBranchRef?.target;
  const commits = target?.mine?.totalCount ?? 0;
  const others = (target?.all?.totalCount ?? 0) - commits;
  return {
    name,
    archived: details.isArchived,
    lastCommit: dates.sort((a, b) => Date.parse(b) - Date.parse(a))[0],
    commits,
    // Who the others are only matters when they outnumber the user.
    topOther: others > commits ? await topOtherAuthor(token, declare, variables) : null,
  };
}

/** Finds the person, never a bot, with the most default-branch commits besides the user. */
async function topOtherAuthor(token, declare, { id, ...variables }) {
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
      if (!author?.name || author.name.endsWith('[bot]') || author.user?.id === id) continue;
      people.set(author.name, (people.get(author.name) ?? 0) + 1);
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
  const [top] = [...people].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return top ? { name: top[0], commits: top[1] } : null;
}

/**
 * Collects the user's commits in one month across every repository the login
 * can reach.
 *
 * @param {{id: string, token: string|undefined}} login Result of findLogin().
 * @param {{start: string, end: string}} month Covered instants in ISO 8601.
 * @returns {Promise<{repos: import('./report.mjs').RepoActivity[], unread: string[]}>}
 *   Repositories with commits, and the names of any that could not be read.
 * @throws {Error} When the list of repositories itself cannot be read.
 */
export async function collectActivity(login, month) {
  const waiting = [...new Set(await candidateRepos(login, month))];
  const repos = [];
  const unread = [];
  await Promise.all(Array.from({ length: PARALLEL_REQUESTS }, async () => {
    while (waiting.length) {
      const name = waiting.shift();
      try {
        const repo = await readRepo(login, name, month);
        if (repo) repos.push(repo);
      } catch {
        unread.push(name);
      }
    }
  }));
  return { repos, unread };
}
