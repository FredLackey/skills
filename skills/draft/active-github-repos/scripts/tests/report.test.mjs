import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { clockTime, dayKey, daySpan, mondayOf, reportMonth, startOfDay, zoneLabel } from '../lib/dates.mjs';
import { chooseLogin, LoginChoiceNeeded, UnknownLogin } from '../lib/github.mjs';
import { renderReport } from '../lib/report.mjs';
import { exampleActivity } from './example-activity.mjs';

const timeZone = 'America/New_York';
const repo = (name, lastCommit, commits = 10, extra = {}) => ({ name, lastCommit, commits, archived: false, topOther: null, ...extra });
const render = (changes) => renderReport({ ...exampleActivity, unread: [], uncovered: [], ...changes });

test('the example activity renders the documented example exactly', () => {
  const expected = readFileSync(new URL('../../references/example-output.md', import.meta.url), 'utf8');
  assert.equal(renderReport(exampleActivity), expected.replaceAll('\r\n', '\n'));
});

test('input order never changes the report', () => {
  assert.equal(renderReport({ ...exampleActivity, repos: [...exampleActivity.repos].reverse() }), renderReport(exampleActivity));
});

test('no commits gives one sentence', () => {
  assert.equal(render({ repos: [] }), 'You have no GitHub commits in December.\n');
});

test('early in a month the table stops at the first and there is no earlier list', () => {
  const month = reportMonth(new Date('2026-12-03T15:00:00Z'), timeZone);
  const text = render({ month, repos: [repo('acme/one', '2026-12-02T15:00:00Z')] });
  assert.match(text, /^You committed to 1 GitHub repo in December\..*yesterday at 10:00 AM ET\./);
  assert.match(text, /\*\*Since Dec 1\*\*/);
  assert.doesNotMatch(text, /Earlier in/);
});

test('a past month uses dates and a span, never today', () => {
  const month = reportMonth(new Date('2027-01-10T15:00:00Z'), timeZone, '2026-11');
  const text = render({ month, repos: [repo('acme/one', '2026-11-30T15:00:00Z')] });
  assert.match(text, /in November 2026\. .*on Nov 30 at 10:00 AM ET/);
  assert.match(text, /\*\*Nov 25-30\*\*/);
});

test('an empty recent period says so and keeps the earlier list', () => {
  const text = render({ repos: [repo('acme/one', '2026-12-02T15:00:00Z')] });
  assert.match(text, /\*\*Since Dec 25\*\*\n\nNo commits in this period\.\n\n\*\*Earlier in December/);
  assert.match(text, /- \*\*Dec 2:\*\*\n {2}- `acme\/one`/);
});

test('four siblings, or generic prefixes, stay on separate rows', () => {
  const names = ['a', 'b', 'c', 'd'].map((name) => `acme/relay-${name}`)
    .concat(['a', 'b', 'c', 'd', 'e'].map((name) => `acme/spike-${name}`));
  assert.doesNotMatch(render({ repos: names.map((name) => repo(name, '2026-12-30T10:00:00Z')) }), /-\*`/);
});

test('siblings are also grouped in the earlier list', () => {
  const repos = ['a', 'b', 'c', 'd', 'e'].map((name) => repo(`acme/relay-${name}`, '2026-12-10T10:00:00Z', 1));
  assert.match(render({ repos }), /- \*\*Dec 10:\*\*\n {2}- `acme\/relay-\*` \(5 repos\)\n$/);
});

test('uncovered accounts describe their local clones', () => {
  const account = { label: 'Client', clones: 4, newestCommit: '2026-11-27T17:00:00Z', unrefreshed: 4 };
  const ending = (changes) => render({ uncovered: [{ ...account, ...changes }] }).trimEnd().split('\n').at(-1);
  assert.match(ending({}), /after Nov 27, but none have been refreshed since then\.$/);
  assert.match(ending({ unrefreshed: 2 }), /but some haven't been refreshed since then\.$/);
  assert.match(ending({ unrefreshed: 0 }), /and all of them have been refreshed since then\.$/);
  assert.match(ending({ clones: 0, newestCommit: null }), /and there are no local clones to check\.$/);
  assert.match(ending({ newestCommit: '2025-11-27T17:00:00Z' }), /after Nov 27, 2025, /);
});

test('other signed-in logins are named and change the account wording', () => {
  const account = { label: 'Client', clones: 0, newestCommit: null, unrefreshed: 0 };
  const text = render({ otherLogins: ['hubot'], uncovered: [account] });
  assert.match(text, /\*\*Not covered:\*\* Your `hubot` login is also signed in here, but this report used only `octocat`\./);
  assert.match(text, /in your Client repos\. This report used only your `octocat` login, and/);
  assert.match(render({ otherLogins: ['hubot', 'mona'] }), /Your `hubot` and `mona` logins are also signed in here/);
});

test('a single working login needs no confirmation', () => {
  assert.deepEqual(chooseLogin([{ login: 'octocat', active: true, state: 'success' }]), { login: 'octocat', others: [] });
});

test('several logins need a choice, and the active one is marked', () => {
  const accounts = [{ login: 'octocat', active: true, state: 'success' }, { login: 'hubot', active: false, state: 'success' }];
  assert.throws(() => chooseLogin(accounts), (error) => error instanceof LoginChoiceNeeded
    && error.message.includes('  hubot\n  octocat (active)'));
  assert.deepEqual(chooseLogin(accounts, 'octocat'), { login: 'octocat', others: ['hubot'] });
  assert.deepEqual(chooseLogin(accounts, 'HuBot'), { login: 'hubot', others: ['octocat'] });
  assert.throws(() => chooseLogin(accounts, 'mona'), UnknownLogin);
});

test('a broken active login is never replaced without asking', () => {
  const broken = { login: 'octocat', active: true, state: 'error' };
  assert.throws(() => chooseLogin([broken, { login: 'hubot', active: false, state: 'success' }]), (error) => (
    error instanceof LoginChoiceNeeded && error.message.includes('octocat (active; not working, sign in again)')));
  assert.throws(() => chooseLogin([broken]), /gh auth login/);
  assert.throws(() => chooseLogin([]), /gh auth login/);
});

test('dates follow the time zone, including clock changes', () => {
  assert.equal(dayKey('2026-12-25T01:57:34Z', timeZone), '2026-12-24');
  assert.equal(clockTime('2026-12-30T05:07:00Z', timeZone), '12:07 AM');
  assert.equal(clockTime('2026-12-30T17:00:00Z', timeZone), '12:00 PM');
  assert.equal(startOfDay('2026-03-08', timeZone).toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(startOfDay('2026-03-09', timeZone).toISOString(), '2026-03-09T04:00:00.000Z');
  assert.equal(mondayOf('2026-12-20'), '2026-12-14');
  assert.equal(mondayOf('2026-12-21'), '2026-12-21');
  assert.equal(daySpan('2026-12-07', '2026-12-13'), 'Dec 7-13');
  assert.equal(zoneLabel(timeZone), 'ET');
});

test('months are validated and bounded', () => {
  const now = new Date('2026-12-30T15:00:00Z');
  assert.deepEqual(
    (({ firstDay, lastDay, start, end }) => ({ firstDay, lastDay, start, end }))(reportMonth(now, timeZone, '2026-02')),
    { firstDay: '2026-02-01', lastDay: '2026-02-28', start: '2026-02-01T05:00:00.000Z', end: '2026-03-01T04:59:59.000Z' },
  );
  assert.throws(() => reportMonth(now, timeZone, '2027-01'), /future/);
  assert.throws(() => reportMonth(now, timeZone, '2026-13'), /must look like/);
});
