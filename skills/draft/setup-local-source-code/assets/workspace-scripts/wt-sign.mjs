#!/usr/bin/env node
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { repositoryIdentity, readGit } from './lib/repository-policy.mjs';
import { expandHome } from './lib/wt-lib.mjs';

const AI_TOOLS =
  '(claude|anthropic|openai|chatgpt|gpt-?\\d|copilot|codex|gemini|cursor|kiro|amazon q|devin|aider|windsurf|codeium|tabnine|cody|sourcegraph|jules|bard)';
const AI_ATTRIBUTION = [
  new RegExp(`^\\s*co-authored-by:.*${AI_TOOLS}`, 'im'),
  new RegExp(`^\\s*[\\w-]*(session|agent|assisted|generated)[\\w-]*:.*${AI_TOOLS}`, 'im'),
  new RegExp(`generated (with|by|using) .*${AI_TOOLS}`, 'i'),
  /noreply@anthropic\.com/i,
  /claude\.(ai|com)\/code/i,
  /^\s*claude-session:/im,
  /\u{1F916}/u,
];

try {
  const args = process.argv.slice(2);
  if (args.includes('--help')) {
    console.log(
      'Git-invoked SSH signature policy guard; delegates verification to ssh-keygen.',
    );
    process.exit(0);
  }
  if (args[args.indexOf('-Y') + 1] === 'sign') {
    const identity = repositoryIdentity();
    const key = args[args.indexOf('-f') + 1];
    if (
      !key ||
      path.resolve(expandHome(key)) !==
        path.resolve(expandHome(identity.sshKeyPath))
    )
      throw new Error(
        'Selected signing key does not match repository identity; bind the intended account.',
      );
    if (
      readGit(['config', '--get', 'user.email']) !== identity.gitUserEmail ||
      readGit(['config', '--get', 'user.name']) !== identity.gitUserName
    )
      throw new Error(
        'Git author configuration differs from the repository identity.',
      );
    const signedObject = fs.readFileSync(args.at(-1), 'utf8');
    // Company policy: no AI or harness attribution may ever reach a commit or
    // tag. Refusing to sign blocks the commit, since every commit is signed.
    const message = signedObject.slice(signedObject.indexOf('\n\n') + 2);
    const attribution = AI_ATTRIBUTION.find((pattern) => pattern.test(message));
    if (attribution)
      throw new Error(
        `Refusing to sign: the message contains AI or harness attribution (${attribution}). Remove every Co-Authored-By, session, or "Generated with" line naming an AI tool and commit again.`,
      );
    const payload = signedObject.split('\n\n')[0];
    const committer = payload.match(/^(?:committer|tagger) (.+) <([^>]+)> /m);
    if (
      !committer ||
      committer[1] !== identity.gitUserName ||
      committer[2] !== identity.gitUserEmail
    )
      throw new Error(
        'Committer or tagger identity differs from the repository identity.',
      );
  }
  const result = spawnSync('ssh-keygen', args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
