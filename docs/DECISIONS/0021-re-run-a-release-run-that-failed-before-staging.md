# 0021 — Re-run a release run that failed before staging
Date: 2026-12-04 · Status: accepted

## Context

Releases are staged on npm by the release workflow and go live only when the maintainer who
started the release approves them on npm; the other maintainer approves the deployment in
the environment `npm-publish` ([ADR 0013](0013-stage-releases-for-approval-on-npm.md)).
Another maintainer can end a release its starter abandoned
([ADR 0014](0014-end-an-abandoned-release-without-its-starter.md)), and the starter reads
the provenance of the attempt that staged the version in the Sigstore log
([ADR 0015](0015-check-release-provenance-in-the-sigstore-log.md)).

The runbook (`GOVERNANCE.md`, Releases) ends a release when its run fails without staging a
version, and says nothing about re-running that run or about the version afterwards
([issue #29](https://github.com/wardedauth/warded/issues/29)). It covers a re-run after
staging (it fails at staging) and a rejected version (the next release uses the next patch
version). A run that failed or was cancelled before staging, for example on a network error
or a deployment waiting without a review request, falls between the two.

GitHub re-runs a run as a new attempt with the same commit and ref, for up to 30 days and at
most 50 times; "Re-run failed jobs" keeps the outputs of jobs it does not run. With
"Prevent self-reviews", the user who initiates a deployment cannot approve it; whether that
is the user who started the current attempt or the initial run is not documented.

## Problem

May a release run that failed before staging be re-run, by whom, when, and how; and if the
release ends instead, how is its version released?

## Options

1. **No re-run.** Every failure before staging ends the release, and the version moves on.
   Simple, but a network error burns a version number and a signed tag, and a stuck
   deployment, which can only be cancelled, always does.
2. **Re-run by the starter, only for failures outside the checks, all jobs.** The release
   stays in progress; every attempt is started by the starter, so the other maintainer stays
   the approver in `npm-publish` and the undocumented self-review detail does not matter. A
   failed check still ends the release. Needs one more check before the approval on npm
   (who started the attempt that staged), and one by the approver in `npm-publish` (the
   causes of the earlier attempts), so the starter does not judge a failure alone.
3. **Re-run by any maintainer.** GitHub blocks either the user who started the attempt or
   the one who started the initial run; which one is not documented. In the first case,
   with two maintainers, a re-run by the other one leaves no one who may approve the
   deployment, because the runbook blocks the starter; in the second, the re-runner could
   approve their own attempt.
4. **Release the same version again under a new tag.** Deleting or moving `vX.Y.Z` needs the
   admin bypass of the tag ruleset and breaks the check that the tag object is the one the
   starter shared before the push.

## Recommendation

Option 2, with the next patch version after a release that ended without an approval:

- The release stays in progress; only its starter re-runs its run, with "Re-run all jobs".
- A re-run is allowed only if no attempt started its staging step and each failure's cause,
  as its log shows it, lies outside the checks (a network, registry, or artifact service
  error, a runner failure, a timeout outside a check step, or a deployment waiting without
  a review request, which the starter reports to all maintainers before cancelling it). A
  failed check or a cause neither the log nor that report shows rules out a re-run; an
  attempt whose staging step started keeps the existing rules. For an attempt after the
  first, the approver in `npm-publish` checks before approving that the starter started it
  and every earlier attempt, that the release has not ended, and the earlier causes.
- No window of its own: the starter re-runs the run or ends the release as abandoned, which
  is also how a release ends when a re-run is ruled out; under ADR 0014, another maintainer
  ends the release of a silent starter after 14 days and a 3-day notice. A run is never
  re-run after its release ended; such an attempt, or one started by anyone but the
  starter, is cancelled, and a stage from it is never approved.
- Before approving on npm, the starter checks that they started the attempt that staged,
  and that every earlier attempt failed before its staging step.
- A version whose release ended without an approval is never staged again; the next release
  uses the next patch version. No tag is deleted, moved, or recreated.

## Decision

Proposed by Simon Kraus on 2026-12-04: the recommendation above, in full ("Ja, alle A",
relayed). The approver's check of earlier attempts, the starter's report of a waiting
deployment, and the cancelling of an attempt after the end or by a wrong re-runner came
from the review of the specification and are accepted with it.

Accepted with the approval of all maintainers in the pull request that adds this ADR,
without a comment period, because the project is before its first beta
([ADR 0010](0010-decide-significant-changes-by-phase.md)).

## Consequences

- `GOVERNANCE.md` (Releases) holds the re-run rule, the end of a release whose run failed
  before staging, the version afterwards, and the new check before the approval on npm. The
  threat model (section 3) and the security checklist (section 13) name the rule.
- `release.yml`, the rulesets, `.github/allowed_signers`, the environment `npm-publish`, the
  npm trusted publisher, and the published-versions check do not change.
- A flaky test or another failed check still costs a version number.
- ADRs 0013, 0014, and 0015 stay as they are; this ADR extends 0013 and 0014.
- Revisit when a third maintainer joins (a re-run by someone other than the starter would no
  longer deadlock), or when GitHub documents which user "Prevent self-reviews" blocks on a
  re-run.
