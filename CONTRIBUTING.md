# Contributing

How work moves through this repo, for a person. `AGENTS.md` carries the rules that
bind an agent on every turn; this file is the map of the process those rules sit in,
and the first thing to read if you are joining as a developer or an instructor.
`README.md` covers install and running the app, and `docs/ONBOARDING.md` is day
one: accounts, the setup wizard, and what Claude Code does in your terminal.

## The process

```
pick up         branch            commit               push              pull request        merge           clean up
--------        ------            ------               ----              ------------        -----           --------
GitHub issue    fetch, then       lefthook:            lefthook:         verify, smoke,      squash, merge   worktree,
ready-for-*     branch from       biome, prose,        typecheck,        a11y-smoke,         or rebase       branch,
p0/p1/p2        origin/main       branch, message      unit suite        pr-text (CI)        no human        dev server
claim it        fix/ feat/ ...                                           review loop         approval
```

1. **Pick up an issue.** The queue is `ready-for-agent` or `ready-for-human`,
   sorted by `p0-now`, `p1-next`, `p2-later`. Assign yourself before the first edit.
   The issue is the spec: an agent brief with acceptance criteria, and a table of
   which fields are public and who edits them. Filing one goes through the forms
   under `.github/ISSUE_TEMPLATE/`. Labels are explained in
   `docs/agents/triage-labels.md`. One issue per Claude Code session: a second
   issue starts a new session, because a session that works several runs its
   context past what it can hold.
2. **Branch from a fresh `origin/main`.** `git fetch origin main` first; a stale
   local `main` is how rebase conflicts start. Prefix the branch with the commit
   type: `feat/`, `fix/`, `docs/`, `test/`, `refactor/`, `style/`, `perf/`,
   `build/`, `ci/` or `chore/`, then one segment with no further slash. The
   `Branch names` ruleset refuses the push that creates any other branch, a
   `claude/` one included, so rename it first: `git branch -m fix/<topic>`.
3. **Commit, by name.** Stage paths, never `git add -A`. The subject is Conventional
   Commits with a lowercase imperative: `fix(projects): stop the proposer field
   lying about pending changes`. `AGENTS.md` has the full rule and the reason.
4. **Push and open a pull request.** Above the template's `---` line goes the
   `main` commit body: the closing issue, what changed and why, and
   `Assisted-by: Claude Code` when an agent helped. Below it go what ran locally,
   screenshots when a page changed (desktop and 375px, or the opt-out line with a
   reason), the review passes, and the docs touched.
5. **Run the review loop.** `mattpocock-skills:code-review` and, on any PR that
   changes behaviour, `correctness-review` beside it, until a pass raises nothing
   unanswered, then merge. No approving review is required by GitHub, so this loop
   is the review. Record the pass count for each in the PR. `AGENTS.md` says what
   exempts a PR from the correctness pass. Squash, and in the merge dialog delete
   the body from `---` down; from the CLI, pass the part above it with
   `gh pr merge --squash --body-file`. Cut a Dependabot body to its first line.
   Never auto-merge: it skips the cut and lands the whole body on `main`.
6. **Clean up after the merge.** Three things outlive the branch, and each one
   has since cost somebody a debugging session:
   - **The worktree**, if the work had one: `git worktree remove <path>`. A
     worktree under `.claude/worktrees/` is a second copy of this repo inside
     the root, which is why `vite.config.ts` scopes the unit run to `src/**`.
   - **Any dev server started inside it.** The accessibility suite reuses a
     server it did not start (`reuseExistingServer: !CI`), so one left holding
     port 3000 from another checkout makes that suite scan the other code and
     report green. The smoke suite already defends itself, never reusing and
     running on 3001, so a stray server there fails the run loudly instead.
     `lsof -ti :3000` gives the pid; the owning directory is
     `lsof -a -p <pid> -d cwd -Fn`.
   - **The local branch**, once its remote is gone. A squash merge leaves it
     "not fully merged", so `git branch -d` refuses it and only `-D` removes
     it. `.claude/hooks/guard-git.mjs` reserves `-D` for you rather than an
     agent, so an agent's part is to give the count, a command to review them, and the
     command that deletes them.

   `node scripts/check-workspace.mjs --ports` reports all three, and the
   SessionStart hook runs the same checks, so a session is told at its first
   message instead of finding out. Two limits worth knowing: the script only
   ever reports, because a worktree or a server may belong to another session
   that is still running and because removing a merged branch here means force
   removing it; and the hook runs once, at the first message, so it names what
   the last session left rather than what this one is about to. This step is
   the in-session half of that.

## The gates

One script per rule, run at the earliest point that can see the violation. The
first column is what stops you locally; the last is what stops the merge.

| Rule                                                                                                                                     | Local (lefthook)                     | Claude Code hook                                                                                            | CI                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Conventional subject; no emdash, emoji, session link or old Claude Code footer in the message                                            | `commit-msg`                         | `guard-git.mjs` reads the `-m` text first                                                                   | `verify` walks the PR's commits; `pr-text` checks the title and body                                                       |
| No emdash or emoji in tracked prose and code                                                                                             | `pre-commit`, staged files           | `after-edit.mjs` on the edited file                                                                         | `verify`: `npm run check:prose`                                                                                            |
| A quirk at most 1000 bytes and a UI convention at most 2000, code blocks and table rows not counted; an ADR at most 1300 after its title | `pre-commit`, staged files           |                                                                                                             | `verify`: `npm run check:doc-size`                                                                                         |
| No session link in PR or issue text                                                                                                      | (never sees it)                      | `guard-gh.mjs` refuses the command                                                                          | `pr-text`, for the PR title and body; issue text has no CI gate                                                            |
| An agent's PR body ends its commit-body part with `Assisted-by: Claude Code`                                                             |                                      | `guard-gh.mjs` refuses `gh pr create` and `gh pr edit` when the body it can read lacks the line above `---` | none: a PR a person opens alone has no trailer                                                                             |
| A UI change carries a screenshot in the PR body, or the opt-out line with a reason                                                       |                                      | `guard-gh.mjs` warns on `gh pr create` and `gh pr edit`                                                     | `pr-text`, over the changed files and the body                                                                             |
| Stage by name; never commit on `main`                                                                                                    | `pre-commit` branch check            | `guard-git.mjs` refuses `add -A`, `commit -a`, a commit on `main`                                           | ruleset rejects a push to `main`                                                                                           |
| Branch named `<commit type>/<topic>`; Dependabot's pass as they come                                                                     |                                      |                                                                                                             | `Branch names` ruleset rejects the push that creates it                                                                    |
| No force push at `main`, `reset --hard`, `clean -f`, `branch -D`                                                                         |                                      | `guard-git.mjs`                                                                                             | ruleset (force push)                                                                                                       |
| Generated and personal files are not hand-edited                                                                                         |                                      | `guard-edits.mjs`                                                                                           |                                                                                                                            |
| Biome clean                                                                                                                              | `pre-commit`, staged files           | `after-edit.mjs`                                                                                            | `verify`                                                                                                                   |
| Typecheck and unit suite green                                                                                                           | `pre-push`                           |                                                                                                             | `verify`                                                                                                                   |
| Browser smoke and accessibility smoke green                                                                                              | you, when a covered flow changes     |                                                                                                             | `smoke / suite`, `accessibility-smoke / suite`, required                                                                   |
| Integration suite green                                                                                                                  | you, when the database layer changes |                                                                                                             | `integration / suite`, required                                                                                            |
| Mutation score of the modules `stryker.config.mjs` names: advisory, never required                                                       | you, with `npm run test:mutation`    |                                                                                                             | `Mutation`, dispatch only; uploads the HTML report and never fails on a score                                              |
| The server bundle names only assets the client build wrote                                                                               |                                      |                                                                                                             | `verify`: `npm run check:assets`; the Dockerfile build stage in `deploy`, which is the run that can actually go red (#397) |

Skipping locally: `LEFTHOOK=0 git commit` or `--no-verify`. The Claude Code hooks and
CI catch what was skipped, so skipping moves the failure rather than removing it.

The checks that block a merge are registered on the `main` ruleset, not on
`Branch names`. The list endpoint does not carry the rules, so it takes two calls:

```bash
gh api repos/adulbrich/eecs-capstone/rulesets --jq '.[] | "\(.id) \(.name)"'
```

```bash
gh api repos/adulbrich/eecs-capstone/rulesets/<id> --jq '.rules[] | select(.type=="required_status_checks")'
```

## Which suites to run yourself

`npm test` is the unit suite and runs at push. The others are yours to run when the
change reaches them: every one of them blocks the merge, and a PR that reaches CI
red costs a round trip that the local run would have saved. The browser suites are
slow, so run the one the change touches:

- `npm run test:integration` when the database layer changes. Needs `docker compose
  up -d` and `npm run db:migrate`. It truncates the dev database; reseed with
  `npm run db:seed:dev` afterwards.
- `npm run test:smoke` when one of the flows in the `smoke` job comment in
  `.github/workflows/ci.yml` changes. Builds the production output itself.
- `npm run test:accessibility:smoke` when a page in the `accessibility-smoke` job
  comment changes; `npm run test:accessibility` for a page outside that set. Both
  need the seed and `npx playwright install chromium`.

Run tests on the Node in `.nvmrc`. `docs/QUIRKS.md` has the Vitest section for
everything that goes wrong here.

## Handling a vulnerability report

`SECURITY.md` is what a reporter reads. This is the maintainer's half. GitHub emails
an admin about a new report only if they watch the repository for "All Activity" or
"Security alerts" and have email on for watched repositories.

1. Open the report under Security, then Advisories, and comment within a week. The
   reporter sees the comment. To someone who wrote to the mailbox instead, reply from
   your own OSU address, ask for the details there, and enter them yourself with "New
   draft security advisory".
2. Reproduce it on a local copy and tell the reporter the result. If it is real, click
   "Accept and open as draft", which keeps it private. If not, say why and click
   "Close security advisory".
3. Fix it through the process above, minus the issue. The PR is public before the fix
   is deployed, so keep the hole out of the branch name, commits, title and body. When
   the diff alone gives too much away, use "Start a temporary private fork" on the
   advisory instead. CI does not run there and its merge skips the branch ruleset, so
   run every suite and the review loop locally first.
4. Merge and run Deploy.
5. Fill in the affected product, versions and severity, then click "Publish advisory".
   There are no releases, so give the versions as commits. A CVE is optional. GitHub
   credits whoever used the form. Name a mail reporter in the description, and remove
   the credit of anyone who asked for none.

The policy asks reporters to stay quiet until the fix is deployed, or for 90 days if it
is not, so treat 90 days as the deadline.

## Working with Claude Code

`.claude/settings.json` enables the `mattpocock-skills` plugin and installs the
hooks under `.claude/hooks/`, which is what the middle column above describes.
`docs/ONBOARDING.md` has the trust prompt a fresh clone answers, a table of the
hooks, what a refusal looks like, and the two commands the sandbox refuses.

Working several issues at once: one worktree per issue, `npm ci` inside it, and copy
or symlink only `.env.local`. A symlinked `node_modules` fails about 400 unit tests
with "Invalid hook call" and breaks the dev server. The smoke and accessibility
suites want the main checkout, since both share one local database and one port.

The issue is the spec for all work. `docs/superpowers/` holds the specs and plans of
features built before 2026-10, kept for reference.

## What to read for what

- `docs/ONBOARDING.md`: day one. Accounts, the setup wizard, Claude Code, a first
  week.
- `AGENTS.md`: the rules that bind every turn, and the reference docs.
- `CONTEXT.md`: the glossary. The words to use for projects, inventory and roles,
  and the ones not to.
- `docs/adr/`: the decisions, one paragraph each. Read before proposing a change of
  shape.
- `docs/QUIRKS.md`: how this codebase actually behaves. First stop when something
  that should work does not.
- `docs/UI-CONVENTIONS.md`: the design system.
- `docs/agents/`: what the engineering skills read about this repo.
- `PRD.md`: what exists and what is planned. Check before assuming a feature is
  missing.
- `DEPLOYMENT.md` and `infra/`: AWS, Terraform, environment variables.
- `docs/ONID-SSO.md`: ONID sign-in.
