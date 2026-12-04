import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { workspaceFixture } from './helpers/workspace-fixture.mjs';

test('real SSH commits and tags use repository identity anywhere on disk and in linked worktrees', (t) => {
  const f = workspaceFixture(t);
  for (const [owner, host, account] of [
    ['personalorg', 'alpha.example', 'personal'],
    ['team', 'alpha.example', 'work'],
    ['team', 'beta.example', 'second'],
    ['thirdteam', 'gamma.example', 'third'],
  ]) {
    const dir = f.repository(
      owner,
      'Tools',
      host,
      path.join(f.root, 'outside', account, 'checkout'),
    );
    assert.equal(f.git(dir, 'config', 'user.email'), `${account}@example.test`);
    assert.equal(f.git(dir, 'log', '-1', '--format=%G?'), 'G');
    f.git(dir, 'verify-commit', 'HEAD');
    f.git(dir, 'tag', 'release', '-m', 'Release');
    f.git(dir, 'verify-tag', 'release');
    const wt = path.join(f.root, 'worktree-' + account);
    f.git(dir, 'worktree', 'add', '-b', 'change', wt);
    f.git(wt, 'commit', '--allow-empty', '-m', 'Worktree change');
    f.git(wt, 'verify-commit', 'HEAD');
    assert.equal(
      f.git(wt, 'config', 'user.signingkey'),
      f.config.accounts[account].sshKeyPath,
    );
  }
});

test('without a default account, mixed remotes are reported and binding selects one; no-remote and unknown repos fail', (t) => {
  const f = workspaceFixture(t);
  const dir = f.repository();
  f.git(dir, 'remote', 'add', 'upstream', 'git@alpha.example:team/Tools.git');
  let result = spawnSync(
    process.execPath,
    [path.join(f.scripts, 'wt-identity.mjs'), 'show'],
    { cwd: dir, env: f.env, encoding: 'utf8' },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /different identities/);
  result = spawnSync(
    process.execPath,
    [path.join(f.scripts, 'wt-identity.mjs'), 'bind', 'personal'],
    { cwd: dir, env: f.env, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  f.git(dir, 'commit', '--allow-empty', '-m', 'Bound');
  f.git(dir, 'verify-commit', 'HEAD');
  assert.equal(f.git(dir, 'config', 'user.email'), 'personal@example.test');
  for (const remote of [null, 'git@alpha.example:unknown/Repo.git']) {
    const unknown = path.join(
      f.root,
      'unknown-' + (remote ? 'remote' : 'local'),
    );
    fs.mkdirSync(unknown);
    f.git(unknown, 'init');
    if (remote) f.git(unknown, 'remote', 'add', 'origin', remote);
    assert.notEqual(
      f.runGit(unknown, ['commit', '--allow-empty', '-m', 'Must fail']).status,
      0,
    );
  }
});

test('exact repository exceptions, casing, raw URL forms and aliases choose one signing key', (t) => {
  const f = workspaceFixture(t, (c) => {
    c.repositories['alpha.example/team/exception'] = 'personal';
  });
  for (const [i, url] of [
    'git@alpha.example:TEAM/EXCEPTION.git',
    'ssh://git@alpha.example/team/exception',
    'https://alpha.example/team/exception.git',
    'git@personal.alpha.example:team/exception.git',
  ].entries()) {
    const dir = path.join(f.root, 'form-' + i);
    fs.mkdirSync(dir);
    f.git(dir, 'init');
    f.git(dir, 'remote', 'add', 'origin', url);
    f.git(dir, 'commit', '--allow-empty', '-m', 'Exception');
    assert.equal(f.git(dir, 'config', 'user.email'), 'personal@example.test');
    f.git(dir, 'verify-commit', 'HEAD');
  }
});

test('a manually overridden key is reported as drift; signing stays enabled', (t) => {
  const f = workspaceFixture(t);
  const dir = f.repository();
  f.git(
    dir,
    'config',
    '--local',
    'user.signingkey',
    f.config.accounts.work.sshKeyPath,
  );
  const result = f.command('wt-enforce-signing.mjs', '--dry-run');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DRIFT .*user\.signingkey/);
  assert.equal(f.git(dir, 'config', 'commit.gpgsign'), 'true');
});

test('signing refuses AI attribution in commit and tag messages', (t) => {
  const f = workspaceFixture(t);
  const dir = f.repository();
  for (const message of [
    'Change\n\nCo-Authored-By: Claude <noreply@anthropic.com>',
    'Change\n\nGenerated with Copilot',
  ]) {
    const result = f.runGit(dir, ['commit', '--allow-empty', '-m', message]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Refusing to sign/);
  }
  const tag = f.runGit(dir, [
    'tag',
    'attributed',
    '-m',
    'Release\n\nCo-Authored-By: Codex <bot@example.test>',
  ]);
  assert.notEqual(tag.status, 0);
  f.git(dir, 'commit', '--allow-empty', '-m', 'Ordinary change');
  f.git(dir, 'verify-commit', 'HEAD');
});

test('a default account signs unrouted, remote-less and unconfigured-host repositories; routes still win', (t) => {
  const f = workspaceFixture(t, (c) => {
    c.defaultAccount = 'personal';
  });
  const cases = [
    ['unrouted', 'git@alpha.example:someone/Fork.git'],
    ['other-host', 'git@unlisted.example:someone/Thing.git'],
    ['no-remote', null],
  ];
  for (const [name, remote] of cases) {
    const dir = path.join(f.root, 'outside', name);
    fs.mkdirSync(dir, { recursive: true });
    f.git(dir, 'init', '-b', 'main');
    if (remote) f.git(dir, 'remote', 'add', 'origin', remote);
    f.git(dir, 'commit', '--allow-empty', '-m', 'Default identity');
    f.git(dir, 'verify-commit', 'HEAD');
    assert.equal(f.git(dir, 'config', 'user.email'), 'personal@example.test');
    const shown = spawnSync(
      process.execPath,
      [path.join(f.scripts, 'wt-identity.mjs'), 'show'],
      { cwd: dir, env: f.env, encoding: 'utf8' },
    );
    assert.equal(shown.stdout.trim(), 'personal', shown.stderr);
  }
  const routed = f.repository('team', 'Api');
  assert.equal(f.git(routed, 'config', 'user.email'), 'work@example.test');
  f.git(routed, 'verify-commit', 'HEAD');
  assert.notEqual(
    f.runGit(routed, ['config', 'user.useConfigOnly']).stdout.trim(),
    'true',
  );
});

test('new owner routes refresh native signing selection without path assumptions', (t) => {
  const f = workspaceFixture(t);
  const result = f.command('wt-route.mjs', 'add', 'neworg', 'work');
  assert.equal(result.status, 0, result.stderr);
  const dir = f.repository('neworg', 'New');
  f.git(dir, 'verify-commit', 'HEAD');
  assert.equal(f.git(dir, 'config', 'user.email'), 'work@example.test');
});

test('original authors are preserved on replayed commits', (t) => {
  const f = workspaceFixture(t);
  const dir = f.repository();
  const replay = f.runGit(
    dir,
    ['commit', '--allow-empty', '-m', 'Preserved author'],
    {
      GIT_AUTHOR_NAME: 'Original Author',
      GIT_AUTHOR_EMAIL: 'original@example.test',
    },
  );
  assert.equal(replay.status, 0, replay.stderr);
  f.git(dir, 'verify-commit', 'HEAD');
  assert.equal(
    f.git(dir, 'log', '-1', '--format=%ae'),
    'original@example.test',
  );
});

test('historical signatures remain trusted when a persona key rotates', (t) => {
  const f = workspaceFixture(t);
  const dir = f.repository();
  const old = f.git(dir, 'rev-parse', 'HEAD');
  const key = path.join(f.root, 'keys/id_personalnext');
  const generated = spawnSync('ssh-keygen', [
    '-q',
    '-t',
    'ed25519',
    '-N',
    '',
    '-f',
    key,
  ]);
  assert.equal(generated.status, 0);
  f.config.accounts.personal.sshKeyPath = key;
  fs.writeFileSync(f.configFile, JSON.stringify(f.config));
  const result = f.command('wt-enforce-signing.mjs');
  assert.equal(result.status, 0, result.stderr);
  f.git(dir, 'verify-commit', old);
  f.git(dir, 'commit', '--allow-empty', '-m', 'New key');
  f.git(dir, 'verify-commit', 'HEAD');
});

test('one persona can use the same key across hosts without ambiguous signing', (t) => {
  const f = workspaceFixture(t, (c) => {
    for (const field of ['gitName', 'gitEmail', 'sshKeyPath'])
      c.accounts.second[field] = c.accounts.personal[field];
  });
  const dir = f.repository();
  f.git(dir, 'remote', 'add', 'upstream', 'git@beta.example:team/Tools.git');
  f.git(dir, 'commit', '--allow-empty', '-m', 'Same persona');
  f.git(dir, 'verify-commit', 'HEAD');
});

test('native URL rewrites route transfers to account aliases, with exact exceptions and configured spellings', (t) => {
  const f = workspaceFixture(t, (c) => {
    c.routes['alpha.example'] = { personalorg: 'personal', Team: 'work' };
    c.repositories['alpha.example/Team/exception'] = 'personal';
  });
  // Transfers use ordinary SSH; no Git-wide SSH wrapper is installed.
  assert.notEqual(
    f.runGit(f.root, ['config', '--global', '--includes', '--get', 'core.sshCommand']).status,
    0,
  );
  const dir = path.join(f.root, 'rewrites');
  fs.mkdirSync(dir);
  f.git(dir, 'init');
  const resolved = (url) => {
    f.git(dir, 'remote', 'add', 'probe', url);
    const value = f.git(dir, 'remote', 'get-url', 'probe');
    f.git(dir, 'remote', 'remove', 'probe');
    return value;
  };
  for (const [url, expected] of [
    ['git@alpha.example:Team/Ordinary.git', 'git@work.alpha.example:Team/Ordinary.git'],
    ['git@alpha.example:team/Ordinary.git', 'git@work.alpha.example:team/Ordinary.git'],
    ['https://alpha.example/Team/Ordinary.git', 'git@work.alpha.example:Team/Ordinary.git'],
    ['ssh://git@alpha.example/team/Ordinary', 'git@work.alpha.example:team/Ordinary'],
    ['git@alpha.example:Team/exception.git', 'git@personal.alpha.example:Team/exception.git'],
    ['git@alpha.example:team/exception', 'git@personal.alpha.example:team/exception'],
    ['git@beta.example:team/Tools.git', 'git@second.beta.example:team/Tools.git'],
    ['git@alpha.example:unknown/Repo.git', 'git@alpha.example:unknown/Repo.git'],
  ])
    assert.equal(resolved(url), expected, url);
});

test('post-push verification retains strict skipped/mismatched exit codes and preserves dirty work', (t) => {
  const f = workspaceFixture(t);
  const dir = f.repository();
  f.git(dir, 'branch', 'TASK');
  f.git(dir, 'update-ref', 'refs/remotes/origin/TASK', 'HEAD');
  const bin = path.join(f.root, 'sync-bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'git'),
    '#!/usr/bin/env node\nconst a=process.argv.slice(2); if (["fetch","pull"].includes(a[0])) process.exit(0); const r=require("node:child_process").spawnSync("git",a,{env:{...process.env,PATH:' +
      JSON.stringify(f.env.PATH) +
      '},stdio:"inherit"}); process.exit(r.status ?? 1);\n',
    { mode: 0o755 },
  );
  const run = () =>
    spawnSync(
      process.execPath,
      [
        path.join(f.scripts, 'wt-sync.mjs'),
        'personalorg/Tools',
        '--strict',
        '--verify-branch',
        'TASK',
      ],
      {
        env: { ...f.env, PATH: bin + path.delimiter + f.env.PATH },
        encoding: 'utf8',
      },
    );
  let result = run();
  assert.equal(result.status, 0, result.stderr);
  // Working directly in the primary on the pushed branch is complete.
  f.git(dir, 'switch', 'TASK');
  result = run();
  assert.equal(result.status, 0, result.stderr);
  // On some other branch, the skipped fast-forward is still reported.
  f.git(dir, 'switch', '-c', 'OTHER');
  result = run();
  assert.equal(result.status, 2, result.stderr);
  f.git(dir, 'switch', 'TASK');
  f.git(dir, 'commit', '--allow-empty', '-m', 'Unpushed change');
  result = run();
  assert.equal(result.status, 3, result.stderr);
  f.git(dir, 'update-ref', 'refs/remotes/origin/TASK', 'HEAD');
  f.git(dir, 'switch', 'main');
  fs.writeFileSync(path.join(dir, 'uncommitted.txt'), 'Keep this work');
  result = run();
  assert.equal(result.status, 2, result.stderr);
  assert.equal(
    fs.readFileSync(path.join(dir, 'uncommitted.txt'), 'utf8'),
    'Keep this work',
  );
});

test('dot-prefixed repository names support ownership routes and exact exceptions', (t) => {
  const f = workspaceFixture(t, (c) => {
    c.repositories['alpha.example/team/.github'] = 'personal';
  });
  const ordinary = f.repository('personalorg', '.github');
  f.git(ordinary, 'verify-commit', 'HEAD');
  const exception = f.repository('team', '.github');
  assert.equal(
    f.git(exception, 'config', 'user.email'),
    'personal@example.test',
  );
  f.git(exception, 'verify-commit', 'HEAD');
  f.git(
    exception,
    'remote',
    'set-url',
    'origin',
    'ssh://git@alpha.example/team/.github.git',
  );
  f.git(exception, 'commit', '--allow-empty', '-m', 'Dot repository SSH URL');
  f.git(exception, 'verify-commit', 'HEAD');
});

test('signing and verification work when PATH contains Git and SSH tools but no Node', (t) => {
  const f = workspaceFixture(t);
  const dir = f.repository();
  const minimal = path.join(f.root, 'minimal-tools');
  fs.mkdirSync(minimal);
  for (const name of ['git', 'ssh-keygen']) {
    const executable = f.env.PATH.split(path.delimiter)
      .map((directory) => path.join(directory, name))
      .find((file) => fs.existsSync(file));
    assert.ok(executable, name);
    fs.symlinkSync(executable, path.join(minimal, name));
  }
  const result = f.runGit(
    dir,
    ['commit', '--allow-empty', '-m', 'Minimal environment'],
    { PATH: minimal },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    f.runGit(dir, ['verify-commit', 'HEAD'], { PATH: minimal }).status,
    0,
  );
  assert.equal(
    f.runGit(dir, ['tag', 'minimal-path', '-m', 'Minimal PATH tag'], {
      PATH: minimal,
    }).status,
    0,
  );
  assert.equal(
    f.runGit(dir, ['verify-tag', 'minimal-path'], { PATH: minimal }).status,
    0,
  );
});
