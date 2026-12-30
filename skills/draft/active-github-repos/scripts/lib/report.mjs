// Turns collected activity into the finished Markdown report. This file does
// no network or disk access, so the same data always gives the same text.
// The rules are explained in ../../references/output-format.md. Change both
// together, along with ../../references/example-output.md.

import { addDays, clockTime, dayKey, daySpan, mondayOf, shortDay, zoneLabel } from './dates.mjs';

/** The first table covers the last covered day and this many days before it. */
export const RECENT_DAYS_BEFORE = 5;
/** This many sibling repositories in one section become one `prefix-*` entry. */
export const FAMILY_MINIMUM = 5;
/** This many archived repositories in one week become one line. */
export const ARCHIVED_MINIMUM = 2;
/** A repository with 1 to this many commits is low activity. */
export const LOW_ACTIVITY_COMMITS = 3;
/** This many low-activity repositories in one week become one line. */
export const LOW_ACTIVITY_MINIMUM = 5;
/** Prefixes that describe a kind of repository, not one product. */
export const GENERIC_PREFIXES = new Set(['app', 'cli', 'demo', 'docs', 'example', 'infra', 'lib', 'poc', 'spike', 'test', 'tool', 'web']);

const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];

/**
 * @typedef {object} RepoActivity
 * @property {string} name Full name, "owner/repository".
 * @property {boolean} archived Whether the repository is archived on GitHub.
 * @property {string} lastCommit The user's newest commit on any branch (ISO 8601).
 * @property {number} commits The user's commits on the default branch.
 * @property {{name: string, commits: number}|null} topOther The other person with the most default-branch commits.
 */

/**
 * @typedef {object} UncoveredAccount
 * @property {string} label The account's name in the workspace configuration.
 * @property {number} clones Local clones that belong to the account.
 * @property {string|null} newestCommit Newest commit in those clones (ISO 8601).
 * @property {number} unrefreshed Clones not fetched on a later day than that commit.
 */

/**
 * @typedef {object} Activity
 * @property {string} timeZone IANA time zone used for every date shown.
 * @property {{label: string, firstDay: string, lastDay: string, isCurrent: boolean}} month Result of reportMonth().
 * @property {string} login GitHub login the report is for.
 * @property {string[]} otherLogins Working logins on this computer that were not used.
 * @property {RepoActivity[]} repos Repositories with at least one commit by the user.
 * @property {string[]} unread Repositories GitHub returned an error for.
 * @property {UncoveredAccount[]} uncovered Configured accounts with no login here.
 */

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const countWord = (count) => NUMBER_WORDS[count] ?? String(count);
const code = (text) => `\`${text}\``;
const shortName = (repo) => repo.name.split('/')[1];

/** Joins items as "a, b and c". */
function sentenceList(items) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/** Orders newest first, then by name so that ties never change places. */
function newestFirst(a, b) {
  return Date.parse(b.lastCommit) - Date.parse(a.lastCommit) || (a.name < b.name ? -1 : 1);
}

/** Replaces large groups of active sibling repositories with one entry each. */
function groupFamilies(repos) {
  const families = new Map();
  for (const repo of repos) {
    const [owner, name] = repo.name.split('/');
    const dash = name.indexOf('-');
    if (repo.archived || dash < 1 || GENERIC_PREFIXES.has(name.slice(0, dash).toLowerCase())) continue;
    const key = `${owner}/${name.slice(0, dash)}-*`;
    families.set(key, [...(families.get(key) ?? []), repo]);
  }
  const grouped = new Set();
  const entries = [];
  for (const [name, members] of families) {
    if (members.length < FAMILY_MINIMUM) continue;
    members.forEach((member) => grouped.add(member));
    entries.push({
      name,
      archived: false,
      members: members.length,
      lastCommit: [...members].sort(newestFirst)[0].lastCommit,
      commits: members.reduce((sum, member) => sum + member.commits, 0),
      topOther: null,
    });
  }
  return [...repos.filter((repo) => !grouped.has(repo)), ...entries].sort(newestFirst);
}

/** Formats a repository name followed by its notes in parentheses. */
function describe(repo, archivedNote) {
  const notes = [];
  if (repo.members) notes.push(`${repo.members} repos`);
  if (repo.archived) notes.push(archivedNote);
  if (repo.topOther && repo.topOther.commits > repo.commits) {
    const first = repo.topOther.name.split(' ')[0];
    if (repo.commits === 1) notes.push(`one commit is yours, ${repo.topOther.commits} are ${first}'s`);
    else if (repo.commits > 1) notes.push(`mostly ${first}'s commits`);
  }
  if (repo.commits === 0) notes.push('branch work only');
  return code(repo.name) + (notes.length ? ` (${notes.join('; ')})` : '');
}

function headline(activity, repos) {
  const { month, timeZone } = activity;
  if (!repos.length) return `You have no GitHub commits in ${month.label}.`;
  const [latest] = repos;
  const day = dayKey(latest.lastCommit, timeZone);
  let when = `on ${shortDay(day)}`;
  if (month.isCurrent && day === month.lastDay) when = 'today';
  else if (month.isCurrent && day === addDays(month.lastDay, -1)) when = 'yesterday';
  return `You committed to ${plural(repos.length, 'GitHub repo')} in ${month.label}. The most recent is `
    + `**${code(latest.name)}**, ${when} at ${clockTime(latest.lastCommit, timeZone)} ${zoneLabel(timeZone)}. `
    + `Counts are ${month.label} commits under your name on each repo's default branch, `
    + 'which can include commits agents made as you.';
}

function recentSection(activity, repos, recentStart) {
  const { month, timeZone } = activity;
  const span = month.isCurrent ? `Since ${shortDay(recentStart)}` : daySpan(recentStart, month.lastDay);
  const lines = [`**${span}**`, ''];
  if (!repos.length) return [...lines, 'No commits in this period.'].join('\n');
  lines.push(`| Repo | Last commit (${zoneLabel(timeZone)}) | Commits |`, '|---|---|---|');
  for (const repo of groupFamilies(repos)) {
    const when = `${shortDay(dayKey(repo.lastCommit, timeZone))}, ${clockTime(repo.lastCommit, timeZone)}`;
    lines.push(`| ${describe(repo, 'now archived')} | ${when} | ${repo.commits} |`);
  }
  return lines.join('\n');
}

function weekItems(repos) {
  const archived = repos.filter((repo) => repo.archived);
  const groupedArchived = archived.length >= ARCHIVED_MINIMUM ? archived : [];
  const active = groupFamilies(repos.filter((repo) => !groupedArchived.includes(repo)));
  const low = active.filter((repo) => !repo.archived && !repo.members
    && repo.commits >= 1 && repo.commits <= LOW_ACTIVITY_COMMITS);
  const groupedLow = low.length >= LOW_ACTIVITY_MINIMUM ? low : [];

  const items = active.filter((repo) => !groupedLow.includes(repo)).map((repo) => describe(repo, 'archived'));
  if (groupedArchived.length) {
    items.push(`${countWord(groupedArchived.length)} since archived: `
      + sentenceList(groupedArchived.map((repo) => code(shortName(repo)))));
  }
  if (groupedLow.length) {
    const counts = groupedLow.map((repo) => repo.commits);
    const [least, most] = [Math.min(...counts), Math.max(...counts)];
    const range = least === most ? plural(most, 'commit') : `${least}-${most} commits`;
    items.push(`${countWord(groupedLow.length)} with only ${range} each: `
      + sentenceList(groupedLow.map((repo) => code(shortName(repo)))));
  }
  return items;
}

function earlierSection(activity, repos) {
  const { month, timeZone } = activity;
  const weeks = new Map();
  for (const repo of repos) {
    const day = dayKey(repo.lastCommit, timeZone);
    const week = weeks.get(mondayOf(day)) ?? { days: [], repos: [] };
    week.days.push(day);
    week.repos.push(repo);
    weeks.set(mondayOf(day), week);
  }
  const lines = [`**Earlier in ${month.label}, newest first**`, ''];
  for (const week of weeks.values()) { // repos arrive newest first, so weeks do too
    lines.push(`- **${daySpan(week.days.at(-1), week.days[0])}:**`);
    for (const item of weekItems(week.repos)) lines.push(`  - ${item}`);
  }
  return lines.join('\n');
}

function uncoveredSection(activity, account) {
  const { label } = account;
  const access = activity.otherLogins.length
    ? `This report used only your ${code(activity.login)} login`
    : `Only your ${code(activity.login)} login is available here`;
  let local = 'and there are no local clones to check';
  if (account.clones && account.newestCommit) {
    const newest = dayKey(account.newestCommit, activity.timeZone);
    let refreshed = 'and all of them have been refreshed since then';
    if (account.unrefreshed === account.clones) refreshed = 'but none have been refreshed since then';
    else if (account.unrefreshed * 2 > account.clones) refreshed = "but most haven't been refreshed since then";
    else if (account.unrefreshed) refreshed = "but some haven't been refreshed since then";
    const year = newest.slice(0, 4) === activity.month.lastDay.slice(0, 4) ? '' : `, ${newest.slice(0, 4)}`;
    local = `and the local ${label} clones have no commits after ${shortDay(newest)}${year}, ${refreshed}`;
  }
  return `**Not covered:** I can't confirm ${activity.month.label} work in your ${label} repos. ${access}, ${local}.`;
}

/**
 * Writes the finished report.
 *
 * @param {Activity} activity Everything the collectors found.
 * @returns {string} Markdown ending in one newline, ready to show unchanged.
 */
export function renderReport(activity) {
  const { month, timeZone } = activity;
  const repos = [...activity.repos].sort(newestFirst);
  const windowStart = addDays(month.lastDay, -RECENT_DAYS_BEFORE);
  const recentStart = windowStart < month.firstDay ? month.firstDay : windowStart;
  const isRecent = (repo) => dayKey(repo.lastCommit, timeZone) >= recentStart;
  const earlier = repos.filter((repo) => !isRecent(repo));

  const sections = [headline(activity, repos)];
  if (repos.length) sections.push(recentSection(activity, repos.filter(isRecent), recentStart));
  if (earlier.length) sections.push(earlierSection(activity, earlier));
  if (activity.otherLogins.length) {
    const others = sentenceList(activity.otherLogins.map(code));
    sections.push(`**Not covered:** Your ${others} ${activity.otherLogins.length === 1 ? 'login is' : 'logins are'} `
      + `also signed in here, but this report used only ${code(activity.login)}.`);
  }
  for (const account of activity.uncovered) sections.push(uncoveredSection(activity, account));
  if (activity.unread.length) {
    sections.push(`**Not read:** GitHub returned an error for ${sentenceList([...activity.unread].sort().map(code))}, `
      + 'so work there may be missing above.');
  }
  return `${sections.join('\n\n')}\n`;
}
