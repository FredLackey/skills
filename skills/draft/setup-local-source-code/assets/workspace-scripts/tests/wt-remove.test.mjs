import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { workspaceFixture } from './helpers/workspace-fixture.mjs';

// A worktree created on a branch other than its slug (as repositories that
// require feature/{slug} do) is removed, and its merged branch deleted.
test('removes a worktree whose branch differs from its slug folder', (t) => {
  const f = workspaceFixture(t);
  const primary = f.repository('personalorg', 'tools');
  const wt = path.join(f.root, 'trees/example/add-thing/tools');
  f.git(primary, 'worktree', 'add', '-b', 'feature/add-thing', wt);
  const result = f.command('wt-remove.mjs', 'example', 'add-thing', 'tools', '--delete-branch');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.ok(!fs.existsSync(wt));
  assert.match(result.stdout, /Deleted local branch "feature\/add-thing"/);
  assert.equal(f.git(primary, 'branch', '--list', 'feature/add-thing'), '');
});

// Uncommitted work still stops removal, whatever the branch.
test('refuses a worktree with uncommitted changes on any branch', (t) => {
  const f = workspaceFixture(t);
  const primary = f.repository('personalorg', 'tools');
  const wt = path.join(f.root, 'trees/example/add-thing/tools');
  f.git(primary, 'worktree', 'add', '-b', 'feature/add-thing', wt);
  fs.writeFileSync(path.join(wt, 'unsaved.txt'), 'work in progress\n');
  const result = f.command('wt-remove.mjs', 'example', 'add-thing', 'tools');
  assert.equal(result.status, 1);
  assert.ok(fs.existsSync(path.join(wt, 'unsaved.txt')));
});

// A folder that is not a registered worktree is never removed.
test('refuses a folder that is not a registered worktree', (t) => {
  const f = workspaceFixture(t);
  f.repository('personalorg', 'tools');
  const dir = path.join(f.root, 'trees/example/add-thing/tools');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'not a worktree\n');
  const result = f.command('wt-remove.mjs', 'example', 'add-thing', 'tools');
  assert.equal(result.status, 1);
  assert.ok(fs.existsSync(path.join(dir, 'keep.txt')));
});
