#!/usr/bin/env node
// Prints the finished "active GitHub repos" report as Markdown.

import { parseArgs } from 'node:util';

import { reportMonth, zoneLabel } from './lib/dates.mjs';
import { collectActivity, findLogins } from './lib/github.mjs';
import { renderReport } from './lib/report.mjs';
import { findUncoveredAccounts } from './lib/workspace.mjs';

const help = `Usage: active-github-repos.mjs [--month YYYY-MM] [--timezone ZONE]

Prints a Markdown report of the GitHub repositories the signed-in user
committed to in one calendar month. Reads only; changes nothing.

--month     Month to report. Default: the current month, up to now.
--timezone  IANA time zone for every date. Default: America/New_York.

Requires Node.js 20 or newer and the GitHub CLI (gh), signed in as a user.
Exit codes: 0 = report printed, 1 = could not build it, 2 = bad usage.
`;

let options;
let month;
try {
  options = parseArgs({
    options: {
      month: { type: 'string' },
      timezone: { type: 'string', default: 'America/New_York' },
      help: { type: 'boolean', short: 'h' },
    },
  }).values;
  if (!options.help) {
    zoneLabel(options.timezone); // Fails early on an unknown time zone.
    month = reportMonth(new Date(), options.timezone, options.month);
  }
} catch (error) {
  process.stderr.write(`${error.message}\n\n${help}`);
  process.exit(2);
}

if (options.help) {
  process.stdout.write(help);
} else {
  try {
    const accounts = await findLogins();
    const logins = accounts.map((account) => account.login);
    const { repos, unread } = await collectActivity(accounts, month);
    const uncovered = findUncoveredAccounts(logins, options.timezone);
    process.stdout.write(renderReport({ timeZone: options.timezone, month, logins, repos, unread, uncovered }));
  } catch (error) {
    process.stderr.write(`Could not build the report: ${error.message}\n`);
    process.exitCode = 1;
  }
}
