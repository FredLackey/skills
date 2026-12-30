---
name: active-github-repos
description: List the GitHub repositories the user has been working in this month, newest first, as a fixed-format report with last-commit times and commit counts. Use when the user asks for their active GitHub repos, which repos they recently committed to, pushed to or worked in, or where they have been working this month or in a named past month. Not for one repository's history, other people's activity, or open pull requests and issues.
---

# Active GitHub Repos

Show which GitHub repositories the user committed to in a calendar month. A
script gathers the data and writes the whole report, so the layout is the same
every time.

## Requirements

- Node.js 20 or newer.
- A current GitHub CLI (`gh`), signed in as the user. A GitHub App or workflow token
  does not work, because it cannot list the user's own repositories.

## Workflow

1. Run the script from any directory. `<this-skill>` is the folder that holds
   this file:

   ```sh
   node <this-skill>/scripts/active-github-repos.mjs
   ```

   It takes well under a minute for about 70 repositories and changes nothing.

   | The user asks for | Add |
   |---|---|
   | This month, "recently", or no period | nothing |
   | A past month | `--month YYYY-MM` |
   | A particular GitHub login | `--login NAME` |
   | Another time zone | `--timezone Area/City` (default `America/New_York`) |

   The report always covers one calendar month. For any other period, run the
   months it touches and say that the report works by month.

2. When the exit code is 3, several GitHub logins are signed in and the script
   stopped before reading anything. Its message lists them and marks the active
   one. Ask the user one question and wait for the answer:

   > The active GitHub login is `{active}`. Proceed with it, or switch to
   > {the other logins}?

   Then run the script again with the same options plus `--login NAME`, for
   the active login too. If the message says the active login is not working,
   say so and offer only the others.

   - Never choose for the user, even when one login looks like the obvious one.
     Skip the question only when the user already named the login in this
     conversation.
   - Switching applies to this report only. Do not run `gh auth switch`: it
     changes the login for every other program and session on the computer.
     Run it only if the user asks for a permanent switch.
   - If the user cannot be asked, report the list of logins and stop.

3. When the exit code is 0, reply with the script's standard output **exactly
   as printed**, as Markdown and not inside a code block.
   - Do not reword, reorder, shorten, round, merge or re-sort anything.
   - Do not add an introduction, a summary, commentary or a closing offer.
   - Keep the **Not read** paragraph when there is one. It names repositories
     GitHub returned an error for.
   - Do not mention accounts the report does not cover.
   - If the user also asked something else, answer it after the report.

4. For any other exit code, there is no report. Tell the user what the
   error message says and how to fix it. Never build a replacement by hand.

   | Exit code | Meaning | What to do |
   |---|---|---|
   | 1 | GitHub could not be read | Usually `gh` is missing or signed out. Ask the user to run `gh auth login`. |
   | 2 | A wrong option, or a login that is not signed in | Correct the option and run it again. |

If the agent cannot run shell commands, say so and give the user the command.

## Output Format

- [The output format](references/output-format.md) defines every line and the
  rule behind it. Read it when the user asks what something in the report
  means, or before changing the script.
- [The example report](references/example-output.md) shows a complete report
  with made-up repositories.

## Changing The Format

The format lives in three places that must change together: the script
(`scripts/lib/report.mjs`), the rules and the example report. The tests compare
the script's output with the example, character by character:

```sh
node --test <this-skill>/scripts/tests/*.test.mjs
```

Do not change the output for a single request. Change it only when the user
wants every future report to look different.
