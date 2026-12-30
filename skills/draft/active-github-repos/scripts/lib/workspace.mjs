// Finds GitHub accounts the user works with that have no login on this
// computer, so the report can say what it could not check. This uses the
// optional workspace configuration written by `setup-local-source-code`.
// Without that file there is simply nothing to add.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { dayKey } from './dates.mjs';

const expandHome = (path) => resolve(path.replace(/^~(?=$|[\\/])/, homedir()));

const folders = (path) => (existsSync(path)
  ? readdirSync(path, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name) : []);

/** Returns when a clone last fetched, or when it was cloned if it never has. */
function lastRefresh(gitFolder) {
  for (const name of ['FETCH_HEAD', 'packed-refs', 'HEAD']) {
    const path = join(gitFolder, name);
    if (existsSync(path)) return statSync(path).mtime;
  }
  return new Date(0);
}

/**
 * Describes each configured github.com account that has no login here.
 *
 * @param {string[]} logins Working GitHub logins on this computer, used or not.
 * @param {string} timeZone IANA time zone used to compare days.
 * @returns {import('./report.mjs').UncoveredAccount[]} Accounts in label order; empty without a configuration.
 * @throws {Error} When the configuration exists but is not valid JSON.
 */
export function findUncoveredAccounts(logins, timeZone) {
  const configPath = expandHome(process.env.SOURCE_WORKSPACE_CONFIG || '~/.config/source-workspace/config.json');
  if (!existsSync(configPath)) return [];
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const covered = new Set(logins.map((login) => login.toLowerCase()));
  const routes = Object.entries(config.routes?.['github.com'] ?? {});
  const cloneRoot = join(expandHome(config.sourceRoot ?? '~/Source'), 'repos');
  const uncovered = [];

  for (const [id, account] of Object.entries(config.accounts ?? {})) {
    if (account.host !== 'github.com' || !account.login || covered.has(account.login.toLowerCase())) continue;
    const owners = new Set(routes.filter(([, accountId]) => accountId === id).map(([owner]) => owner.toLowerCase()));
    const clones = [];
    for (const owner of folders(cloneRoot).filter((name) => owners.has(name.toLowerCase()))) {
      for (const name of folders(join(cloneRoot, owner))) {
        const path = join(cloneRoot, owner, name);
        if (!existsSync(join(path, '.git'))) continue;
        const log = spawnSync('git', ['-C', path, 'log', '--all', '-1', '--format=%cI'], { encoding: 'utf8' });
        clones.push({ newest: log.stdout?.trim() || null, refreshed: lastRefresh(join(path, '.git')) });
      }
    }
    const newestCommit = clones.map((clone) => clone.newest).filter(Boolean)
      .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
    const newestDay = newestCommit && dayKey(newestCommit, timeZone);
    uncovered.push({
      label: account.label ?? account.login,
      clones: clones.length,
      newestCommit,
      unrefreshed: clones.filter((clone) => newestDay && dayKey(clone.refreshed, timeZone) <= newestDay).length,
    });
  }
  return uncovered.sort((a, b) => (a.label < b.label ? -1 : 1));
}
