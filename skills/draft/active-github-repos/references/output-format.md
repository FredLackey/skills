# Output Format

This is the contract for the report printed by
`scripts/active-github-repos.mjs`. The script applies every rule here, so the
agent never has to. [example-output.md](example-output.md) is a complete report
and is also the file the tests compare against.

## What Counts

| Term | Meaning |
|---|---|
| Covered month | One calendar month in the report's time zone. The current month ends at the moment the script runs. |
| The user | One GitHub login: the only one signed in to `gh`, the one the user confirmed when there are several, or the one behind `GH_TOKEN` or `GITHUB_TOKEN` when either is set. GitHub links commits to a login by email address. |
| Included repository | Any repository that login can reach, on GitHub.com, where the user has at least one commit in the covered month on any existing branch. A push without such a commit does not count. |
| Last commit | The user's newest commit in the month, on any branch. |
| Commits | The user's commits in the month on the default branch only, so work is not counted twice. Merge commits count. |

Commits that agents made under the user's name are included, because GitHub
cannot tell them apart. The first paragraph of the report says so.

## Layout

The sections always come in this order, with one blank line between them:

1. Opening paragraph
2. Recent table
3. Earlier list (left out when it would be empty)
4. **Not covered** (one paragraph for unused logins, then one per account, left out when there are none)
5. **Not read** (left out when every repository was read)

There is no title, and nothing comes before the first section or after the last.

### 1. Opening Paragraph

```text
You committed to {N} GitHub repos in {Month}. The most recent is **`{owner/repo}`**, {when} at {time} {zone}. Counts are {Month} commits under your name on each repo's default branch, which can include commits agents made as you.
```

- `{N}` counts every included repository, including those shown as a group.
- `{Month}` is the full name. It gains the year when it is not the current year.
- `{when}` is `today`, `yesterday` or `on Mon D`. A past month always uses the date.
- With no commits, the paragraph is `You have no GitHub commits in {Month}.`
  and both repository sections are left out.

### 2. Recent Table

```text
**Since {Mon D}**

| Repo | Last commit ({zone}) | Commits |
|---|---|---|
| `{owner/repo}` | {Mon D}, {h:mm AM} | {count} |
```

- It covers the last six days: the last covered day and the five days before
  it. It never reaches into the previous month.
- For a past month the heading is the span of days, such as `**Nov 25-30**`.
- One row per repository, newest first. Equal times sort by name.
- When nothing falls in the period, `No commits in this period.` replaces the table.

### 3. Earlier List

```text
**Earlier in {Month}, newest first**

- **{Mon D-D}:**
  - `{owner/repo}`
```

- It holds every included repository that is not in the recent table.
- Each group is one Monday-to-Sunday week, newest week first. A week with no
  repositories is not shown.
- The heading shows the first and last days that have a repository in that
  group, not the edges of the week. One day is shown as `Dec 7`.
- One repository per line, newest first, without dates or counts.

### 4. Not Covered

```text
**Not covered:** I can't confirm {Month} work in your {Account} repos. Only your `{login}` login is available here, and the local {Account} clones have no commits after {Mon D}, but {none have | most haven't | some haven't} been refreshed since then.
```

When other working logins are signed in, this paragraph comes first:

```text
**Not covered:** Your `{other}` login is also signed in here, but this report used only `{login}`.
```

- With several unused logins it reads ``Your `a` and `b` logins are also signed
  in here``. In the account paragraphs, `Only your ... login is available here`
  becomes `This report used only your ... login`.
- An account paragraph appears for each GitHub.com account in the source workspace configuration
  (`$SOURCE_WORKSPACE_CONFIG`, or `~/.config/source-workspace/config.json`)
  whose login is not signed in. Without that file, the section never appears.
- A clone counts as refreshed when it was fetched on a later day than the
  newest commit found in the account's clones. "Most" means more than half.
- When all clones were refreshed, it ends `and all of them have been refreshed
  since then.` With no clones, it ends `and there are no local clones to check.`

### 5. Not Read

```text
**Not read:** GitHub returned an error for `{owner/repo}`, so work there may be missing above.
```

It names each repository that still failed after three attempts.

## Grouping

Grouping keeps a long month readable. The rules apply in this order:

| Order | Where | When | Shown as |
|---|---|---|---|
| 1 | Earlier list | Two or more archived repositories in one week | `Four since archived: ...` |
| 2 | Both | Five or more active repositories in one section or week with the same owner and the same text before the first hyphen | `` `{owner}/{prefix}-*` (15 repos) `` |
| 3 | Earlier list | Five or more remaining active repositories in one week with 1 to 3 commits each | `Seven with only 1-3 commits each: ...` |

- A group from rule 2 is placed by its newest repository. In the table it shows
  that repository's time and the total commits of the whole group.
- Rule 2 ignores prefixes that name a kind of repository instead of a product:
  `app`, `cli`, `demo`, `docs`, `example`, `infra`, `lib`, `poc`, `spike`,
  `test`, `tool` and `web`.
- Groups from rules 1 and 3 come last in their week, archived first. They list
  names without the owner, newest first, as `a, b and c`.
- The number at the start is a word up to ten, then digits. The commit range
  shows the real lowest and highest counts, such as `1-3 commits` or `1 commit`.

## Notes After A Name

Notes go in one pair of parentheses, separated by semicolons, in this order:

| Note | When |
|---|---|
| `{N} repos` | The entry is a group from rule 2 |
| `now archived` (table) or `archived` (list) | The repository is archived on GitHub |
| `one commit is yours, {N} are {Name}'s` | The user has one commit and another person has more |
| `mostly {Name}'s commits` | The user has several commits and another person has more |
| `branch work only` | None of the user's commits are on the default branch, so the count is 0 |

`{Name}` is the first name of the person with the most commits. Bots are ignored.

## Dates And Text

- Days are `Dec 5`, with no leading zero. Spans in one month are `Dec 7-13`.
- Times are 12-hour with an ordinary space, such as `4:59 AM`.
- The time zone is `America/New_York` unless `--timezone` is given, and is
  labeled with its short name (`ET`). UTC is never shown unlabeled.
- Repository names and logins are always in code formatting.
