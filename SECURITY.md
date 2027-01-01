# Security policy

## Report a vulnerability

Report it privately through
[GitHub's vulnerability form](https://github.com/adulbrich/eecs-capstone/security/advisories/new).
Only the maintainers can read it. Please do not open a public issue or pull request
for it.

The form needs a GitHub account. Without one, email `eecs-capstone@oregonstate.edu`,
say that you have a security report, and leave the details out. We will reply with a
private way to send them.

Include what you have:

- the page, server function or file, and the commit if you tested a local copy
- the role you were signed in as: signed out, user, instructor or admin
- the steps or the request that triggers it
- what an attacker gets from it

If you came across someone's personal data, stop there, keep no copy, and describe it
instead of attaching it.

## Test on your own copy

[README.md](README.md) sets up the app locally, and
[docs/ONBOARDING.md](docs/ONBOARDING.md) lists the seeded account for each role and
how to sign in as one. Test there.

`capstone.eecs.oregonstate.edu` is the production site. It holds real students' and
project partners' data, and it belongs to Oregon State University. This policy
does not give permission to test it, and the maintainers cannot give that permission
for the university. If you notice a problem there in normal use, please report it.

## What is in scope

The code, workflows and Terraform in this repository, on the current `main`. There are
no releases and no older versions to patch.

Out of scope:

- denial of service by volume of traffic
- social engineering
- scanner output or a missing header with no working example of harm
- a flaw in a dependency that this app does not expose; report that one upstream
- ONID sign-in itself, which the university runs

If you are not sure, report it.

## What happens next

This is a small project with no bug bounty. We aim to acknowledge a report within a
week and to tell you whether we can reproduce it. A confirmed problem is fixed on
`main`, deployed, and then published as a GitHub security advisory that credits you,
unless you ask us not to.

Please keep the details private until the fix is deployed, or for 90 days after your
report if it is not.
