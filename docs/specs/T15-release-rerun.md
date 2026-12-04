# T15 — Re-run a release run that failed before staging

Status: draft

## Goal

The release runbook says when a release run that failed before staging a version may be
re-run, by whom, and how, and how the version is released when the release ends instead, so
no maintainer has to guess which attempt counts.

## Context

[Issue #29](https://github.com/wardedauth/warded/issues/29). `GOVERNANCE.md` (Releases,
"Start one release at a time") ends a release when "its run fails without staging a
version", and says nothing about re-running that run or about the version afterwards. It
covers two neighbouring cases:

- a re-run of a run whose attempt already staged the version fails at staging, and the
  attempt that counts is the one that staged it ("Rejecting on npm");
- a stage whose attempt failed after npm accepted it is rejected, the release ends, and the
  next release uses the next patch version.

A run that failed, or was cancelled, before any attempt staged falls between the two. The
checks before an approval on npm match a stage to an attempt of its release's run, so the
answer decides which attempt counts. Nothing goes live without an approval on npm, so the
gap is not a security hole, but maintainers would have to guess. A deployment that waits in
`npm-publish` without a review request is one such case: the run can only be cancelled.

Facts from GitHub's documentation (re-running workflows and jobs; contexts; deployments and
environments), read on 2026-12-04:

- G1: A run can be re-run up to 30 days after its initial run, at most 50 times. Each re-run
  is a new attempt of the same run (`run_attempt` grows by one).
- G2: A re-run uses the same `GITHUB_SHA` and `GITHUB_REF` as the original event, and the
  privileges of the actor who triggered the initial run, not those of the actor who
  started the re-run (`github.triggering_actor`).
- G3: "Re-run failed jobs" also re-runs the jobs that depend on them; jobs not re-run keep
  their outputs from the previous attempt, and the new jobs use them.
- G4: With "Prevent self-reviews" on, the users who initiate a deployment cannot approve
  it. Whether that is the user who started the current attempt or the user who started the
  initial run is not documented. The runbook and the published-versions check take the
  current attempt's triggering actor; with only the starter re-running (decision 1), both
  are the starter, so the rule here does not depend on the answer.

## Behaviour

### A release whose run failed before staging

A run fails before staging when an attempt concluded as failed or cancelled and no attempt
of the run started its staging step ("Stage on npm"). Such a release stays in progress
(decision 1). The maintainer who started the release then either re-runs the run, where
the rules below allow it, or ends the release. Until one of the two, the release blocks
the next one, as any release in progress does; "Ending an abandoned release" applies to it
unchanged (decision 4).

If an attempt started its staging step, today's rules apply and no re-run follows: the
starter looks at `npm stage list`; a stage from a failed attempt is rejected as under
"Rejecting on npm", and the release ends with the rejection; if no stage exists, the
release ends (decision 2).

### Re-run

- **Who (decision 1).** Only the maintainer who started the release re-runs its run, so
  every attempt is started by the starter and the other maintainer stays the approver in
  `npm-publish`. A re-run by the other maintainer would leave no one who may approve the
  deployment while there are two maintainers: GitHub blocks the user who started the
  attempt, and the runbook blocks the starter.
- **When (decisions 2 and 7).** Only if every attempt so far failed or was cancelled before
  its staging step started, and the cause of each failure, as the attempt's log shows it,
  lies outside the checks: a network or registry error, a runner failure, a timeout, or a
  deployment waiting in `npm-publish` without a review request, which the starter
  cancelled. A check fails when it reports what it checks as wrong: the tag check, the
  listing of release changes, the install, lint, typecheck, tests, build and pack, the
  tarball check, the npm version check, or a deployment rejected in `npm-publish`. A failed
  check, or a cause the log does not show, ends the release (assumption A1).
- **How (decision 3).** With "Re-run all jobs", never "Re-run failed jobs" or a single job,
  so the tag check, the listing, the build, and the tarball check run again in the attempt
  that stages, and no job uses an output of an earlier attempt (G3).
- **Not after the end (decision 4).** A run is never re-run after its release has ended,
  whether by the starter, as abandoned, or by a rejection. A stage from such a re-run is a
  security incident (`SECURITY.md`) and is never approved, as a stage from an abandoned
  release's run after the cutoff is today.

The approver in `npm-publish` checks every attempt as today ("Before approving"); a re-run
asks for that approval again.

### Ending after a failed run

- **Who and how (decision 4).** The starter ends the release when they do not re-run it or a
  re-run is not allowed, and tells all maintainers which release and version it is, the
  run, the failed attempt, and its cause. The release ends then. A silent starter is covered
  by "Ending an abandoned release" (14 days after the GitHub release and 3 days after the
  notice), well within GitHub's 30 days for a re-run (G1).
- **The version (decision 5).** A version whose release ended without an approval on npm is
  never staged again: the next release uses the next patch version (version bump, signed
  tag, GitHub release), as after a rejection. The old tag and GitHub release stay; no `v*`
  tag is deleted, moved, or created again for the same version, so no bypass of the tag
  ruleset is needed.

### Approving on npm

Decision 6. Besides today's checks, the starter checks on GitHub before approving that the
attempt that staged the version was started by the starter (its triggering actor), and
that every earlier attempt of the run failed or was cancelled before its staging step
started. If not, the starter does not approve, and the stage is handled as under
"Rejecting on npm", with its rule for incidents.

### Documents

- `GOVERNANCE.md` (Releases): "Start one release at a time" says when a release whose run
  failed before staging ends (by the starter, as abandoned, or by a rejection), not at the
  failure; a new item says who re-runs, when, how, and never after the end, and how the
  version is released after the end; "Two-person rule" says only the starter re-runs;
  "Approving on npm" gains the check of decision 6; "Rejecting on npm" names a release that
  ended without an approval next to the rejected version number that is never staged
  again; "Ending an abandoned release" changes only where a word no longer fits.
- Threat model (section 3): the paragraph on ending an abandoned release, or the one before
  it, says that only the starter re-runs a release run, only one that failed before
  staging, and never after its release ended.
- `docs/quality/security-checklist.md` (section 13, release path): one question for the
  re-run rule.
- ADR 0021 records decisions 1–7 and extends ADRs 0013 and 0014, which stay unchanged, as
  does ADR 0015.

## Permissions

No setting changes. Re-running a run needs write access to the repository, which every
maintainer has; the runbook, not GitHub, limits it to the starter. The environment
`npm-publish`, the rulesets, `.github/allowed_signers`, and the npm trusted publisher stay
as they are.

## Data

None.

## Edge cases

- **Deployment stuck in waiting.** A deployment that waits in `npm-publish` without a review
  request cannot be approved. The starter cancels the run, waits until GitHub shows it
  completed, and re-runs all jobs (decision 7).
- **Transient tag check failure.** The tag check's fetch fails on a network error: the log
  shows the cause outside the check, so the starter may re-run. A signature, form, or
  version error ends the release.
- **Changed `main` between attempts.** A re-run checks the tag against
  `.github/allowed_signers` as it is on `main` at the re-run and lists the release changes
  up to then. A key removed in between fails the tag check and ends the release; a new
  change to the release files appears in the listing for the approver.
- **Other maintainer re-ran.** If an attempt was started by anyone but the starter, the
  starter does not approve its stage (decision 6); the stage is rejected as under
  "Rejecting on npm", with its rule for incidents.
- **Staging step started, no stage.** If the staging step started and failed and `npm stage
  list` shows no stage of the version, the release ends and the next release uses the next
  patch version; npm may have signed a provenance and printed a log entry without a stage
  (decision 2).
- **Re-run after staging.** Unchanged: the re-run fails at staging, and the attempt that
  staged the version is the one that counts.
- **GitHub refuses a re-run** (after 30 days or 50 attempts, G1). The release ends as above.
- **Re-run of an abandoned release's run.** Never: ending a release as abandoned cancels its
  run, and a stage from a later attempt is an incident (decision 4).

## Error handling

Fail closed. A failed check, or a failure whose cause the log does not show, ends the
release instead of allowing a re-run. A stage from an attempt not started by the starter,
or from a run whose release has ended, is never approved.

## Assumptions and limits

- A1: Install, lint, typecheck, tests, and build count as checks: their failure ends the
  release, also when a test is flaky. A cause outside the checks (a network, registry, or
  runner error, a timeout) must be shown in the log; otherwise the failure counts as a
  failed check. Decision 2 named the tag, tarball, and npm version checks and a rejected
  deployment; counting the other steps as checks too is this spec's reading, for H1.
- A2: Whether "Prevent self-reviews" blocks the user who started the current attempt or the
  initial run is not documented (G4). The rule does not depend on it, because the starter
  starts both.

## Out of scope

- Changes to `release.yml`, the rulesets, `.github/allowed_signers`, the environment
  `npm-publish`, or the npm trusted publisher.
- Changes to the published-versions check: it already reads the run attempt the provenance
  names and its triggering actor.
- A fixed time window for a re-run beyond "Ending an abandoned release".
- Releasing the same version again under a new tag.

## Decisions (Simon, 2026-12-04, relayed: "Ja, alle A")

1. A run that failed before staging may be re-run; the release stays in progress; only the
   maintainer who started the release re-runs it.
2. Only an attempt that never started its staging step and failed or was cancelled for a
   cause outside the checks allows a re-run; a failed check or an unclear cause ends the
   release. An attempt whose staging step started keeps today's rules.
3. Only "Re-run all jobs".
4. No window of its own: the starter re-runs or ends the release; "Ending an abandoned
   release" covers a silent starter; a run is never re-run after its release ended.
5. After a release that ended without an approval, the next release uses the next patch
   version; no admin bypass and no new tag for the same version.
6. Before approving on npm, the starter checks that the attempt that staged was started by
   the starter and that every earlier attempt failed before its staging step.
7. A deployment stuck in waiting without a review request is cancelled and re-run under
   decision 2.

## Acceptance criteria

- AC-1 (manual): `GOVERNANCE.md` (Releases) says what the sections A release whose run
  failed before staging, Re-run, Ending after a failed run, and Approving on npm require,
  with the changes listed under Documents.
- AC-2 (manual): the threat model (section 3), the security checklist (section 13), and ADR
  0021 say what Documents requires; ADRs 0013, 0014, and 0015 are unchanged.

## AC → test

| AC | Test |
|---|---|
| AC-1 | manual (Simon) |
| AC-2 | manual (Simon) |
