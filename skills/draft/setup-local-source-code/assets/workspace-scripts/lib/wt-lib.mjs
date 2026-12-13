// wt-lib.mjs
//
// Shared helpers for the wt-*.mjs family of worktree-management scripts.
// Node built-ins only — no npm dependencies, no package.json. Keep this file
// generically useful: wt-create.mjs and wt-sync.mjs are the first consumers,
// but wt-list.mjs, wt-status.mjs, wt-remove.mjs, wt-prune.mjs and
// wt-open.mjs are expected to be built against it too.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  configuredSourceRoot,
  loadConfig,
  hostConfig,
  resolveIdentity,
} from './wt-config.mjs';
import { hostOperation } from './host-api.mjs';
import { parseRemote } from './repository-policy.mjs';

// ---------------------------------------------------------------------------
// Directory layout
// ---------------------------------------------------------------------------

/** Expands a leading "~" to the current user's home directory. */
export function expandHome(inputPath) {
  if (inputPath === '~') return os.homedir();
  if (inputPath.startsWith('~/') || inputPath.startsWith('~\\')) {
    return path.join(os.homedir(), inputPath.slice(2));
  }
  return inputPath;
}

const configuredRoot = expandHome(configuredSourceRoot());
export const SOURCE_ROOT = fs.existsSync(configuredRoot)
  ? fs.realpathSync(configuredRoot)
  : configuredRoot;
export const REPOS_ROOT = path.join(SOURCE_ROOT, 'repos');
export const TREES_ROOT = path.join(SOURCE_ROOT, 'trees');
export const SCRIPTS_ROOT = path.join(SOURCE_ROOT, 'scripts');

// ---------------------------------------------------------------------------
// Path safety
// ---------------------------------------------------------------------------

/**
 * Validates that `value` is safe to use as a single literal path segment
 * (a directory name built directly from user-supplied input: org, repo,
 * client-or-project, ticket-id-or-slug). Throws a clear, actionable Error
 * if it isn't.
 *
 * Rejects: empty/non-string values, ".", "..", and anything containing a
 * path separator or "..", since those could otherwise escape the intended
 * directory (path traversal) once interpolated into a path.
 *
 * @param {unknown} value
 * @param {string} label Human-readable name of the field, used in error messages.
 * @returns {string} the validated value, unchanged
 */
export function assertSafeSegment(value, label) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  if (value.includes('/') || value.includes('\\')) {
    throw new Error(
      `${label} must not contain path separators ("/" or "\\"). Got: ${JSON.stringify(value)}`,
    );
  }
  if (value.includes('..')) {
    throw new Error(
      `${label} must not contain "..". Got: ${JSON.stringify(value)}`,
    );
  }
  if (value === '.') {
    throw new Error(`${label} must not be ".". Got: ${JSON.stringify(value)}`);
  }
  return value;
}

/**
 * Splits an "{org}/{repo}" spec into its two parts, validating each as a
 * safe path segment.
 * @param {string} spec
 * @param {string} [label]
 * @returns {{ org: string, repo: string }}
 */
export function parseOrgRepo(spec, label = 'org/repo argument') {
  if (typeof spec !== 'string' || spec.length === 0) {
    throw new Error(`${label} must be in the form "org/repo".`);
  }
  const parts = spec.split('/');
  if (parts.length !== 2) {
    throw new Error(
      `${label} must be in the form "org/repo" (exactly one "/"). Got: ${JSON.stringify(spec)}`,
    );
  }
  const [org, repo] = parts;
  assertSafeSegment(org, 'org');
  assertSafeSegment(repo, 'repo');
  return { org, repo };
}

/** Builds the primary-clone path for an org/repo, validating both segments. */
export function repoPath(org, repo, host) {
  assertSafeSegment(org, 'org');
  assertSafeSegment(repo, 'repo');
  return resolvePrimaryPath(org, repo, host);
}

/** Extract an explicit host without changing legacy positional arguments. */
export function takeHostOption(argv) {
  const args = [];
  let host,
    supplied = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--host' || argv[i].startsWith('--host=')) {
      if (supplied) throw new Error('--host may only be supplied once.');
      supplied = true;
      host = argv[i].includes('=') ? argv[i].slice(7) : argv[++i];
      if (!host) throw new Error('--host requires a hostname.');
      host = host.toLowerCase();
      hostConfig(host);
    } else args.push(argv[i]);
  }
  return { args, host };
}

/** Builds a ticket folder's path, validating both segments. */
export function ticketPath(clientOrProject, ticketIdOrSlug) {
  assertSafeSegment(clientOrProject, 'client-or-project');
  assertSafeSegment(ticketIdOrSlug, 'ticket-id-or-slug');
  const client = uniqueDirectory(TREES_ROOT, clientOrProject.toLowerCase());
  return uniqueDirectory(client, ticketIdOrSlug, { exact: true });
}

/** Builds a single repo worktree's path, validating all three segments. */
export function worktreePath(clientOrProject, ticketIdOrSlug, repo) {
  assertSafeSegment(repo, 'repo');
  return uniqueDirectory(ticketPath(clientOrProject, ticketIdOrSlug), repo);
}

// ---------------------------------------------------------------------------
// Running commands
// ---------------------------------------------------------------------------

/**
 * Runs a command synchronously via execFileSync (never a shell, so
 * user-supplied slugs/branch names can never be interpreted as shell
 * syntax). Returns trimmed stdout on success; throws an Error containing
 * stderr (or stdout, or the raw error) on failure.
 *
 * @param {string} file
 * @param {string[]} args
 * @param {import('node:child_process').ExecFileSyncOptions} [options]
 * @returns {string}
 */
export function runCmd(file, args, options = {}) {
  try {
    const result = execFileSync(file, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    });
    return result.trim();
  } catch (err) {
    const stderr = err.stderr ? String(err.stderr).trim() : '';
    const stdout = err.stdout ? String(err.stdout).trim() : '';
    const cmdStr = [file, ...args].join(' ');
    const detail = stderr || stdout || err.message;
    throw new Error(`Command failed: ${cmdStr}\n${detail}`);
  }
}

/**
 * Like runCmd, but returns null instead of throwing on failure. Useful for
 * "does this exist / is this true" checks where a non-zero exit is an
 * expected, non-exceptional outcome (e.g. checking whether a branch exists).
 */
export function runCmdOrNull(file, args, options = {}) {
  try {
    return runCmd(file, args, options);
  } catch {
    return null;
  }
}

/** Convenience wrapper: runCmd('git', args, options). */
export function git(args, options = {}) {
  return runCmd('git', args, options);
}

/** Convenience wrapper: runCmdOrNull('git', args, options). */
export function gitOrNull(args, options = {}) {
  return runCmdOrNull('git', args, options);
}

// ---------------------------------------------------------------------------
// Git repo/worktree introspection
// ---------------------------------------------------------------------------

export function pathExists(p) {
  return fs.existsSync(p);
}

export function isDirectory(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** True if `repoDir` has a clean working tree (no changes, staged or not). */
export function isWorkingTreeClean(repoDir) {
  const status = git(['status', '--porcelain'], { cwd: repoDir });
  return status.length === 0;
}

/** Current branch name, or null if in detached-HEAD state. */
export function getCurrentBranch(repoDir) {
  const branch = gitOrNull(['symbolic-ref', '--quiet', '--short', 'HEAD'], {
    cwd: repoDir,
  });
  if (!branch) return null;
  return branch === 'HEAD' ? null : branch;
}

/** True if a local branch with this name exists in `repoDir`. */
export function localBranchExists(repoDir, branch) {
  return (
    gitOrNull(['show-ref', '--verify', '--quiet', `refs/heads/${branch}`], {
      cwd: repoDir,
    }) !== null
  );
}

/** Number of files with uncommitted changes (staged, unstaged, or untracked) in `repoDir`. */
export function getChangedFileCount(repoDir) {
  const status = git(['status', '--porcelain'], { cwd: repoDir });
  return status.length === 0 ? 0 : status.split('\n').length;
}

/**
 * Ahead/behind counts of HEAD vs its upstream in `repoDir`, if it has one.
 * @returns {{ upstream: string|null, ahead: number, behind: number }}
 */
export function getUpstreamAheadBehind(repoDir) {
  const upstream = gitOrNull(
    ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'],
    { cwd: repoDir },
  );
  if (!upstream) return { upstream: null, ahead: 0, behind: 0 };

  const counts = gitOrNull(
    ['rev-list', '--left-right', '--count', `${upstream}...HEAD`],
    { cwd: repoDir },
  );
  if (!counts) return { upstream, ahead: 0, behind: 0 };

  const [behind, ahead] = counts.split(/\s+/).map(Number);
  return { upstream, ahead, behind };
}

/**
 * Resolves the primary clone directory (the `~/Source/repos/{org}/{repo}`
 * directory) that a given worktree belongs to, by asking git directly from
 * inside the worktree — avoids having to guess/search for the owning org by
 * repo name. Returns null if `worktreeDir` isn't a git worktree at all.
 */
export function getPrimaryRepoDirFromWorktree(worktreeDir) {
  const commonDir = gitOrNull(['rev-parse', '--git-common-dir'], {
    cwd: worktreeDir,
  });
  if (!commonDir) return null;
  const absCommonDir = path.isAbsolute(commonDir)
    ? commonDir
    : path.resolve(worktreeDir, commonDir);
  // absCommonDir is the primary repo's ".git" directory even when resolved
  // from inside one of its linked worktrees.
  return path.dirname(absCommonDir);
}

/**
 * The set of worktree paths git currently has registered for the repo at
 * `repoDir` (i.e. `git worktree list`), as absolute, normalized paths.
 * Returns an empty set if `repoDir` isn't a git repo.
 */
export function getRegisteredWorktreePaths(repoDir) {
  const output = gitOrNull(['worktree', 'list', '--porcelain'], {
    cwd: repoDir,
  });
  if (!output) return new Set();

  const paths = new Set();
  for (const line of output.split('\n')) {
    if (line.startsWith('worktree ')) {
      paths.add(path.resolve(line.slice('worktree '.length).trim()));
    }
  }
  return paths;
}

/**
 * Determines the remote's default branch name (e.g. "main") for the repo at
 * `repoDir`. Prefers the local `refs/remotes/origin/HEAD` symref (accurate
 * right after a `git fetch`); falls back to asking origin directly via
 * `git ls-remote --symref` if that ref hasn't been set up locally.
 */
export function getDefaultBranch(repoDir) {
  const symref = gitOrNull(['symbolic-ref', 'refs/remotes/origin/HEAD'], {
    cwd: repoDir,
  });
  if (symref) {
    return symref.replace(/^refs\/remotes\/origin\//, '');
  }

  const lsRemote = gitOrNull(['ls-remote', '--symref', 'origin', 'HEAD'], {
    cwd: repoDir,
  });
  if (lsRemote) {
    const match = lsRemote.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD/m);
    if (match) return match[1];
  }

  throw new Error(
    `Could not determine the default branch for the repo at ${repoDir}. ` +
      `Try running "git fetch origin" in that directory first.`,
  );
}

// ---------------------------------------------------------------------------
// Tree/ticket listing (shared by wt-list, wt-status, wt-prune, wt-remove)
// ---------------------------------------------------------------------------

function listSubdirNames(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/**
 * @typedef {Object} RepoWorktreeEntry
 * @property {string} repo Repo name (matches the folder name and the
 *   {org}/{repo} repo segment).
 * @property {string} path Absolute path to this repo's worktree.
 *
 * @typedef {Object} TicketFolderEntry
 * @property {string} client The client-or-project segment.
 * @property {string} ticket The ticket-id-or-slug segment.
 * @property {string} path Absolute path to the ticket folder.
 * @property {RepoWorktreeEntry[]} repos Repo worktrees found inside it.
 */

/**
 * Walks `~/Source/trees/{client}/{ticket}/{repo}` and returns every ticket
 * folder found, along with the repo worktree subfolders inside each one.
 * Returns `[]` if TREES_ROOT doesn't exist yet. Purely a directory listing —
 * does not inspect git state (callers needing that, e.g. wt-status, should
 * run further git commands against each entry's `path`).
 *
 * @returns {TicketFolderEntry[]}
 */
export function listTicketFolders() {
  if (!pathExists(TREES_ROOT)) return [];

  const entries = [];
  for (const client of listSubdirNames(TREES_ROOT)) {
    const clientDir = path.join(TREES_ROOT, client);
    for (const ticket of listSubdirNames(clientDir)) {
      const ticketDir = path.join(clientDir, ticket);
      const repos = listSubdirNames(ticketDir).map((repo) => ({
        repo,
        path: path.join(ticketDir, repo),
      }));
      entries.push({ client, ticket, path: ticketDir, repos });
    }
  }
  return entries;
}

/**
 * @typedef {Object} PrimaryRepoEntry
 * @property {string} org
 * @property {string} repo
 * @property {string} path Absolute path to the primary clone.
 */

/**
 * Walks `~/Source/repos/{org}/{repo}` and returns every primary clone found.
 * Returns `[]` if REPOS_ROOT doesn't exist yet.
 * @returns {PrimaryRepoEntry[]}
 */
export function listPrimaryRepos() {
  if (!pathExists(REPOS_ROOT)) return [];

  const entries = [];
  for (const org of listSubdirNames(REPOS_ROOT)) {
    const orgDir = path.join(REPOS_ROOT, org);
    for (const repo of listSubdirNames(orgDir)) {
      const dir = path.join(orgDir, repo);
      let host;
      try {
        host = parseRemote(
          git(['config', '--get', 'remote.origin.url'], { cwd: dir }),
        ).host;
      } catch {}
      entries.push({ host, org, repo, path: dir });
    }
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------

/** Prints `message` to stderr and exits with `exitCode` (default 1). */
export function fail(message, exitCode = 1) {
  console.error(message);
  process.exit(exitCode);
}

export function ensureDirSync(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** True if `dir` exists and has no entries. */
export function isEmptyDir(dir) {
  return fs.readdirSync(dir).length === 0;
}

/**
 * True if `cmd` resolves to something executable on PATH (via `which`).
 * Never throws — a missing command is just `false`.
 */
export function commandExists(cmd) {
  const locator = process.platform === 'win32' ? 'where' : 'which';
  return runCmdOrNull(locator, [cmd]) !== null;
}

/** Compare filesystem names as repository identities, without changing display spelling. */
export const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();

function matchingEntries(parent, name) {
  if (!fs.existsSync(parent)) return [];
  return fs
    .readdirSync(parent)
    .filter((entry) => sameName(entry, name))
    .map((entry) => path.join(parent, entry));
}

function uniqueDirectory(parent, name, { exact = false } = {}) {
  assertSafeSegment(name, 'path segment');
  const matches = matchingEntries(parent, name);
  if (matches.length > 1)
    throw new Error(
      `Case collision; reconcile these paths before continuing:\n${matches.join('\n')}`,
    );
  if (!matches.length) return path.join(parent, name);
  const selected = matches[0];
  if (!fs.lstatSync(selected).isDirectory())
    throw new Error(
      `Expected a real directory (not a file or symlink): ${selected}`,
    );
  if (exact && path.basename(selected) !== name) {
    throw new Error(
      `Ticket/branch case mismatch: use ${path.basename(selected)} exactly (${selected}).`,
    );
  }
  return selected;
}

/** SSH clone URL for a routed owner/repo. */
export function cloneUrl(org, repo, identity) {
  return `${identity.sshUser}@${identity.sshHost}:${org}/${repo}.git`;
}

/**
 * True when `url` is an SSH origin for org/repo through the identity's SSH
 * host or one of its configured aliases. The one origin check every helper uses.
 */
export function originMatches(url, org, repo, identity) {
  try {
    const remote = parseRemote(url);
    return (
      remote.protocol === 'ssh:' &&
      sameName(remote.org, org) &&
      sameName(remote.repo, repo) &&
      remote.identity.id === identity.id
    );
  } catch {
    return false;
  }
}

export function validatePrimary(repoDir, org, repo, host) {
  const identity = resolveIdentity(org, host, repo);
  const url = git(['remote', 'get-url', 'origin'], { cwd: repoDir });
  if (!originMatches(url, org, repo, identity)) {
    throw new Error(
      `Unexpected origin at ${repoDir}: ${url}; expected ${cloneUrl(org, repo, identity)}`,
    );
  }
  const root = git(['rev-parse', '--show-toplevel'], { cwd: repoDir });
  const common = getPrimaryRepoDirFromWorktree(repoDir);
  if (
    fs.realpathSync(root) !== fs.realpathSync(repoDir) ||
    !common ||
    fs.realpathSync(common) !== fs.realpathSync(repoDir)
  ) {
    throw new Error(`Not a primary clone: ${repoDir}`);
  }
}

/** Resolve a legacy path without network access; never prefer an exact match over ambiguity. */
export function resolvePrimaryPath(org, repo, host) {
  assertSafeSegment(org, 'org');
  assertSafeSegment(repo, 'repo');
  host = resolveIdentity(org, host, repo).host;
  const root = REPOS_ROOT;
  const ownerName =
    loadConfig().ownerDirectories[`${host}/${org}`.toLowerCase()] ?? org;
  const ownerDir = uniqueDirectory(root, ownerName);
  const result = uniqueDirectory(ownerDir, repo);
  if (fs.existsSync(result)) validatePrimary(result, org, repo, host);
  return result;
}

/** A new clone must use names obtained through the routed account. */
export function canonicalRepository(org, repo, run, host, api = hostOperation) {
  const identity = resolveIdentity(org, host, repo);
  const result = api(identity, 'repository', { owner: org, repo });
  const canonical = parseOrgRepo(result.full_name);
  if (!sameName(org, canonical.org) || !sameName(repo, canonical.repo))
    throw new Error('Repository redirected; review routing before retrying.');
  return canonical;
}

/** One workspace lock covers both owner and ticket namespaces; competing creators retry. */
export function withWorkspaceLock(action) {
  fs.mkdirSync(SOURCE_ROOT, { recursive: true });
  const lock = path.join(SOURCE_ROOT, '.wt-create.lock');
  try {
    fs.mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error(
      `Workspace creation is locked: ${lock}. Retry after the other command finishes; if it crashed, verify no creator is running before removing this lock.`,
    );
  }
  try {
    fs.writeFileSync(
      path.join(lock, 'owner.json'),
      JSON.stringify({ pid: process.pid, started: new Date().toISOString() }),
    );
    return action();
  } finally {
    fs.rmSync(lock, { recursive: true });
  }
}

/**
 * Checks that a folder is a registered worktree of a primary clone, at the
 * top of its checkout, and (when a branch is given) on that exact branch.
 *
 * @param {string} worktreeDir The worktree folder to check.
 * @param {string} repoDir The primary clone the worktree must belong to.
 * @param {string} [branch] The branch the worktree must be on. Leave it out
 *   to accept any branch, for callers such as removal that only need to know
 *   the folder is a managed worktree (a repository may require branch names
 *   such as `feature/{slug}` that differ from the slug folder's name).
 * @returns {void}
 * @throws {Error} When the folder is not that primary's registered worktree,
 *   or is on another branch than the one required.
 */
export function validateWorktree(worktreeDir, repoDir, branch) {
  const root = git(['rev-parse', '--show-toplevel'], { cwd: worktreeDir });
  const common = getPrimaryRepoDirFromWorktree(worktreeDir);
  if (
    fs.realpathSync(root) !== fs.realpathSync(worktreeDir) ||
    !common ||
    fs.realpathSync(common) !== fs.realpathSync(repoDir) ||
    (branch !== undefined && getCurrentBranch(worktreeDir) !== branch) ||
    !getRegisteredWorktreePaths(repoDir).has(path.resolve(worktreeDir))
  ) {
    const want = branch === undefined ? '' : ` on branch ${branch}`;
    throw new Error(
      `Existing path is not the requested registered worktree${want}: ${worktreeDir}`,
    );
  }
}

export function assertBranchCase(repoDir, branch) {
  git(['check-ref-format', '--branch', branch], { cwd: repoDir });
  const refs = git(
    ['for-each-ref', '--format=%(refname:strip=2)', 'refs/heads'],
    { cwd: repoDir },
  ).split('\n');
  const alternate = refs.find(
    (name) => sameName(name, branch) && name !== branch,
  );
  if (alternate)
    throw new Error(
      `Branch case collision: ${alternate} already exists; requested ${branch}.`,
    );
}

/** Report every physical spelling, including split owners whose repositories differ. */
export function caseCollisions() {
  const issues = [];
  function inspect(parent, depth) {
    if (!fs.existsSync(parent)) return;
    const groups = new Map();
    for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
      const key = entry.name.toLowerCase();
      const entries = groups.get(key) ?? [];
      entries.push(path.join(parent, entry.name));
      groups.set(key, entries);
      if (depth > 1 && entry.isDirectory())
        inspect(path.join(parent, entry.name), depth - 1);
    }
    for (const entries of groups.values())
      if (entries.length > 1) issues.push(entries);
  }
  inspect(REPOS_ROOT, 1);
  if (fs.existsSync(REPOS_ROOT)) {
    for (const owner of listSubdirNames(REPOS_ROOT))
      inspect(path.join(REPOS_ROOT, owner), 1);
  }
  inspect(TREES_ROOT, 3);
  return issues;
}

export function assertNoCaseCollisions() {
  const issues = caseCollisions();
  if (issues.length)
    throw new Error(
      `Case collisions require reconciliation:\n${issues.map((group) => group.join('\n')).join('\n\n')}`,
    );
}

export function reportCaseCollisions() {
  for (const group of caseCollisions())
    console.error(`Case collision:\n${group.join('\n')}`);
}

/**
 * Checks, before a worktree is removed or changed, that it belongs to a
 * managed primary clone under repos/{owner}/{repo} (found from the clone's
 * remote) and is registered with it. Any branch is accepted: the slug folder
 * names the work, not the branch, which a repository's own guide may set
 * (for example `feature/{slug}`).
 *
 * @param {string} worktreeDir The worktree folder.
 * @returns {string} The managed primary clone's path.
 * @throws {Error} When the folder is not a registered worktree of a managed
 *   primary clone.
 */
export function validateManagedWorktree(worktreeDir) {
  const primary = getPrimaryRepoDirFromWorktree(worktreeDir);
  if (!primary) throw new Error(`Not a managed worktree: ${worktreeDir}`);
  const parts = path.relative(REPOS_ROOT, primary).split(path.sep);
  if (parts.length !== 2 || parts.includes('..'))
    throw new Error(`Primary outside managed repos: ${primary}`);
  const metadata = parseRemote(
    git(['config', '--get', 'remote.origin.url'], { cwd: primary }),
  );
  const resolved = repoPath(metadata.org, metadata.repo, metadata.host);
  validateWorktree(worktreeDir, resolved);
  return resolved;
}
