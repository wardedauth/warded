# 0022 — Bind the published-versions approval rule to the run's starter and the maintainers
Date: 2026-12-04 · Status: accepted

## Context

The published-versions check proves every version of `@warded/core` on npm by its signed
tag, its provenance, its release run attempt, and an approval in `npm-publish`
([ADR 0012](0012-check-published-versions-on-a-schedule.md)). Its approval rule (rule 4)
accepts an `approved` review by any user other than the triggering actor of the attempt
that published. It does not read who started the run, and it cannot tell a maintainer
from any other GitHub user; ADR 0012 leaves that to the audit log.

The runbook (`GOVERNANCE.md`, Releases) says that only the maintainer who started a
release re-runs its run ([ADR 0021](0021-re-run-a-release-run-that-failed-before-staging.md))
and that the other maintainer approves. GitHub does not enforce who re-runs: any account
with write access, a workflow token, or an app with `actions: write` can re-run a run. The
re-run attempt then has a triggering actor other than the run's starter. A run started by a
bot or an app has that bot or app as its actor. Which user "Prevent self-reviews" blocks on
a re-run is not documented. GitHub's record of a run attempt carries `actor` and
`triggering_actor`, each with a numeric ID; the first attempt's triggering actor is the
user who started the run.

## Problem

Which users must have started and approved a version's release run for the check to prove
it, and how does the check know who the maintainers are?

## Options

1. **Starter equality only.** The attempt's triggering actor equals the run's starter (the
   first attempt's triggering actor), and the approver differs from both. Small, and it refuses a re-run by anyone but the
   starter. A run that a bot or an app both started and re-ran still passes with any
   human approval.
2. **Starter equality and user type.** As option 1, and the starter and the approver must
   be of type `User`, not a bot or an app. Closes the bot and app path without new data. It
   still cannot tell a maintainer from a second account an attacker controls.
3. **Starter equality and pinned maintainers.** As option 1, the starter is one of the
   maintainers' GitHub user IDs pinned in `scripts/published-versions.json`, and the
   approver is another pinned maintainer. Closes the bot and app path and narrows the
   second-account gap to accounts on the list. Costs a governance step: a new maintainer's
   ID is pinned when they join. A maintainer who leaves is unpinned, like a retired signing
   key, so their versions are pinned as unproven once every dist-tag has moved on.
4. **Read the collaborators or the environment's reviewers from GitHub.** No pins, but it
   reads today's state, not the state at the release. A repository admin, the account the
   check guards against, can change it, and it needs more token permissions.

## Recommendation

Option 3. The maintainer list is already public (`GOVERNANCE.md`, Maintainers), and the
pins already change only through a pull request agreed by all maintainers. That pull
request can bind each login to its numeric ID. Users are compared by ID, never by login. A
version whose run or attempt does not meet the rule is `not proven`; a record without the
IDs is `could not check`. Both fail the run, as every finding does under ADR 0012.

## Decision

Proposed by Simon Kraus on 2026-12-04: option 3 as recommended ("Ja, alle A", relayed),
including the rule that a maintainer leaves the pins as a retired signing key leaves
`.github/allowed_signers`.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- `scripts/published-versions.json` gains `maintainers`: the GitHub user ID and login of
  each maintainer, at least two, compared by ID only. A broken list fails the run. While
  fewer than two would remain, an emeritus maintainer stays pinned until a new one is
  pinned, and rule 4 accepts their account until then.
- The check reads the run's first attempt as well as the one that published, to know the
  run's starter whatever GitHub's `actor` field means in an attempt record.
- Rule 4 refuses a version whose publishing attempt was not started by the run's starter,
  whose starter is not a pinned maintainer, or that no other pinned maintainer approved.
  `0.0.2` and `0.0.3` meet it.
- Joining as a maintainer adds their ID in the same pull request as their row under
  "Maintainers". Becoming emeritus removes it only once every dist-tag points to a version
  that remaining maintainers started and approved; that pull request pins the versions
  they started or approved as unproven.
- The review history is still per run, not per attempt, so an approval on an earlier
  attempt still passes. A second account passes only once it is pinned. The audit log
  stays the check for both.
- The check still detects and does not prevent: such a version is reported after it is
  live, as a security incident.
- The same change makes the release runbook fail closed on the step that fetches and
  checks the tag: a timeout or other failure there is a failed check, except a fetch error
  the log shows before the tag check started. That refines the causes outside the checks of
  [ADR 0021](0021-re-run-a-release-run-that-failed-before-staging.md), which stays as it is.
  Revised by [T17](../specs/T17-vanished-release-tag.md) (2026-12-04): the exception
  covers only a transport error, where git could not reach GitHub or read its answer; a
  missing release tag or `main` is a failed check, and a missing or moved release tag is
  also a security incident.
- ADR 0012 stays as it is; this ADR refines its approval rule. Revisit if GitHub starts
  recording approvals per attempt, or documents which user "Prevent self-reviews" blocks
  on a re-run.
