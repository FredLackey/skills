#!/usr/bin/env node
// Git-invoked signing program (gpg.ssh.program). Identity selection is native
// Git configuration; this wrapper only enforces the commit-message policy and
// then delegates every operation to ssh-keygen unchanged.
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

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
      'Git-invoked SSH signing program: refuses AI attribution in commit and tag messages, then delegates to ssh-keygen.',
    );
    process.exit(0);
  }
  if (args[args.indexOf('-Y') + 1] === 'sign') {
    const signedObject = fs.readFileSync(args.at(-1), 'utf8');
    // Company policy: no AI or harness attribution may ever reach a commit or
    // tag. Refusing to sign blocks the commit, since every commit is signed.
    const message = signedObject.slice(signedObject.indexOf('\n\n') + 2);
    const attribution = AI_ATTRIBUTION.find((pattern) => pattern.test(message));
    if (attribution)
      throw new Error(
        `Refusing to sign: the message contains AI or harness attribution (${attribution}). Remove every Co-Authored-By, session, or "Generated with" line naming an AI tool and commit again.`,
      );
  }
  const result = spawnSync('ssh-keygen', args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
