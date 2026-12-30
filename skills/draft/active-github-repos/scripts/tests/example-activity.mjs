// Made-up activity that exercises every grouping rule and note. Rendering it
// must produce ../../references/example-output.md exactly.

import { reportMonth } from '../lib/dates.mjs';

const timeZone = 'America/New_York';

/** Builds one made-up repository; `extra` overrides the defaults. */
const repo = (name, lastCommit, commits, extra = {}) => ({ name, lastCommit, commits, archived: false, topOther: null, ...extra });

/** @type {import('../lib/report.mjs').Activity} */
export const exampleActivity = {
  timeZone,
  month: reportMonth(new Date('2026-12-30T15:00:00Z'), timeZone),
  login: 'octocat',
  otherLogins: [],
  repos: [
    // Recent: ordinary, archived, branch-only, and a family of five.
    repo('acme/billing-service', '2026-12-30T09:59:59Z', 31),
    repo('acme/platform', '2026-12-29T16:22:34Z', 284),
    repo('acme/launch-notes', '2026-12-29T15:39:15Z', 12, { archived: true }),
    repo('octocat/dotfiles', '2026-12-28T20:13:47Z', 0),
    ...['aider', 'cline', 'codex', 'goose', 'sdk'].map((name, index) => repo(`octocat/relay-${name}`, `2026-12-25T13:0${index}:00Z`, 4)),
    // Dec 21-24: other people's repositories, and too few small ones to group.
    repo('acme/marketing-site', '2026-12-25T01:57:34Z', 6, { topOther: { name: 'Mona Lisa', commits: 21 } }),
    repo('octocat/spike-map', '2026-12-23T23:36:30Z', 17),
    repo('acme/reports', '2026-12-21T17:00:00Z', 1, { topOther: { name: 'Hubert Example', commits: 36 } }),
    // Dec 16-20: archived repositories share a line.
    repo('acme/property-planner', '2026-12-19T17:05:51Z', 20),
    repo('octocat/old-notes', '2026-12-20T11:29:46Z', 1, { archived: true }),
    repo('octocat/old-site', '2026-12-16T12:04:17Z', 37, { archived: true }),
    // Dec 1-5: one archived repository stays on its own line; small ones share one.
    repo('octocat/calendar-alarm', '2026-12-01T15:08:24Z', 15, { archived: true }),
    repo('acme/spike-chat', '2026-12-05T13:30:36Z', 1),
    repo('acme/spike-search', '2026-12-05T13:30:19Z', 1),
    repo('octocat/agent-notes', '2026-12-05T13:26:54Z', 3),
    repo('octocat/skills-lab', '2026-12-05T13:29:55Z', 2),
    repo('octocat/shotter', '2026-12-05T13:28:14Z', 1),
  ],
  unread: ['acme/legacy-api'],
  uncovered: [{ label: 'Client', clones: 10, newestCommit: '2026-11-27T17:00:00Z', unrefreshed: 8 }],
};
