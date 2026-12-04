# T15 — Re-run a release run that failed before staging

Status: accepted (2026-12-04, Simon Kraus, relayed: "Angenommen", with the six additions
from the spec review and the budget of 60 lines)

Note (2026-12-04): [T16](T16-published-versions-starter.md) revises three passages here,
each marked. The tag fetch is not a cause outside the checks: it runs in one step with the
tag check, and a timeout, a cancellation, a runner failure, or any other failure during
that step is a failed check, except a fetch error the log shows as git's error before the
tag check started. G4 and the out-of-scope item on the published-versions check describe
rule 4 as it was: the check now also requires that the run's starter started the
publishing attempt, that the starter is a pinned maintainer, and that the approver is
another pinned maintainer.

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
`npm-publish` without a review request is one such case: the run can only be cancelled
(O1).

Observed in the release `0.0.2` (run 46670960877, read with `gh api` on 2026-12-04):

- O1: Attempt 1, started by the starter through the release event, ran `check` and `build`
  (including the upload of the artifact `package`) with success. Its `publish` job waited
  from 14:46:09Z to 15:04:09Z on 2026-12-01 without running a step; the maintainers saw no
  review request in `npm-publish` and cancelled the run.
- O2: Attempt 2, started by the starter at 15:04:43Z, ran all three jobs again: `build`
  uploaded the artifact `package` again without an error, and `publish` downloaded it,
  passed the tarball check against the sha256 output of attempt 2's own `build`, and
  published after the other maintainer approved its deployment. The published-versions
  check lists `0.0.2` as `proven` with attempt 2.

Facts from GitHub's documentation (re-running workflows and jobs; contexts; deployments and
environments), read on 2026-12-04:

- G1: A run can be re-run up to 30 days after its initial run, at most 50 times. Each re-run
  is a new attempt of the same run (`run_attempt` grows by one).
- G2: A re-run uses the same `GITHUB_SHA` and `GITHUB_REF` as the original event, and the
  privileges of the actor who triggered the initial run, not those of the actor who
  started the re-run (`github.triggering_actor`).
- G3: "Re-run failed jobs" also re-runs the jobs that depend on them; jobs not re-run keep
  their outputs from the previous attempt, and the new jobs use them.
- G4 (see the note on T16): With "Prevent self-reviews" on, the users who initiate a deployment cannot approve
  it. Whether that is the user who started the current attempt or the user who started the
  initial run is not documented. The runbook ("Two-person rule") states the first as fact,
  and the published-versions check takes the current attempt's triggering actor; with only
  the starter re-running (decision 1), both are the starter, so the rule here does not
  depend on the answer.

## Behaviour

### A release whose run failed before staging

A run fails before staging when an attempt concluded as failed or cancelled and no attempt
of the run started its staging step ("Stage on npm"). Such a release stays in progress
(decision 1). The maintainer who started the release then either re-runs the run, where
the rules below allow it, or ends the release as abandoned. Until one of the two, the
release blocks the next one, as any release in progress does; "Ending an abandoned
release" applies to it unchanged (decision 4).

If an attempt started its staging step, today's rules apply and no re-run follows: once
GitHub shows the run completed, the starter looks at `npm stage list`; a stage from a
failed attempt is rejected as under "Rejecting on npm", and the release ends with the
rejection; if no stage exists, the starter ends the release as abandoned (decision 2).

### Re-run

- **Who (decision 1).** Only the maintainer who started the release re-runs its run, so
  every attempt is started by the starter and the other maintainer stays the approver in
  `npm-publish`. GitHub blocks either the user who started the attempt or the user who
  started the initial run (G4). In the first reading, a re-run by the other maintainer
  leaves no one who may approve the deployment while there are two maintainers, because
  the runbook blocks the starter; in the second, it lets the re-runner approve their own
  attempt, which the check of decision 6 refuses.
- **When (decisions 2 and 7).** Only if every attempt so far was started by the starter,
  failed or was cancelled before its staging step started, and failed for a cause outside
  the checks, as the attempt's log shows it: a network, registry, or artifact service
  error, a runner failure, or a timeout outside a check step (in the tag fetch, an action's
  setup, the artifact upload or download, or the runner; the tag fetch is revised (see the note on T16)).
  A timeout during a check step is a failed check. A deployment that waits in `npm-publish` without a
  review request (O1) leaves no log: before cancelling it, the starter tells all
  maintainers the run, the attempt, and that no review request appears, and that message
  is the record of the cause. A check fails when it reports what it checks as wrong: the
  tag check, the listing of release changes, the install, lint, typecheck, tests, build and
  pack, the tarball check, the npm version check, or a deployment rejected in
  `npm-publish`. A failed check, or a cause neither the log nor such a message shows, rules
  out a re-run (assumption A1): the release is then ended as abandoned (Ending after a
  failed run).
- **How (decision 3).** With "Re-run all jobs", never "Re-run failed jobs" or a single job,
  so the tag check, the listing, the build, and the tarball check run again in the attempt
  that stages, and no job uses an output of an earlier attempt (G3). The artifact
  `package` is uploaded again under the same name (O2); the tarball check compares what
  the publish job downloads with the sha256 output of the same attempt's build, so a
  different tarball fails a check.
- **Second person (decision 2, A3).** For an attempt after the first, the approver in
  `npm-publish` also checks, before approving its deployment, that this attempt and every
  earlier one were started by the starter, that the release has not ended, and that every
  earlier attempt failed before its staging step for a cause its log, or the starter's
  message for a waiting deployment, shows outside the checks. If not, the approver rejects
  the deployment and tells all maintainers; that rules out a re-run, and the release is
  ended as abandoned.
- **Not after the end (decision 4).** A run is never re-run after its release has ended,
  whether as approved, as abandoned, or by a rejection. Any maintainer who sees an attempt
  started after the end cancels it and tells all maintainers, so it does not hold the
  concurrency group `release` of the next release's run. A stage from such an attempt is a
  security incident (`SECURITY.md`) and is never approved, as a stage from an abandoned
  release's run after the cutoff is today.
- **Wrong re-runner (decisions 1 and 6).** An attempt started by anyone but the starter is
  cancelled by the starter or the approver, who tell all maintainers; that rules out a
  further re-run (fail closed), the release is ended as abandoned, and the next release
  uses the next patch version. A stage from it is never
  approved and is handled as under "Rejecting on npm", with its rule for incidents.

### Ending after a failed run

- **Who and how (decision 4).** When they do not re-run it or a re-run is not allowed, the
  starter ends the release as abandoned, as "Ending an abandoned release" says for the
  starter, and tells all maintainers which release and version it is, the run, the failed
  attempt, and its cause; the cutoff is when GitHub shows the run completed. A silent
  starter is covered by the same section (14 days after the GitHub release and 3 days after
  the notice); if GitHub refuses a re-run by then (G1), the release ends the same way.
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

- `GOVERNANCE.md` (Releases): "Start one release at a time" says that a release whose run
  failed before staging ends as abandoned or by a rejection, not at the failure; a new item
  says who re-runs, when, how, the starter's message for a waiting deployment, the
  cancelling of an attempt after the end or by a wrong re-runner, and how the version is
  released after the end; "Two-person rule" says only the starter re-runs, and its sentence
  that GitHub blocks only the person who started the current attempt gives way to the G4
  wording (GitHub blocks the starter of the attempt or of the initial run, and the starter
  starts both); "Before approving" gains the approver's check of earlier attempts;
  "Approving on npm" gains the check of decision 6; "Rejecting on npm" names a release that
  ended without an approval next to the rejected version number that is never staged
  again; "Ending an abandoned release" changes only where a word no longer fits.
- Threat model (section 3): the paragraph on ending an abandoned release, or the one before
  it, says that only the starter re-runs a release run, only one that failed before
  staging, with the approver checking the earlier attempts, and never after its release
  ended.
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
  request cannot be approved (O1). The starter tells all maintainers, cancels the run, waits
  until GitHub shows it completed, and re-runs all jobs (decision 7, O2).
- **Transient tag check failure.** The tag check's fetch fails on a network error: the log
  shows the cause outside the check, so the starter may re-run. A signature, form, or
  version error rules out a re-run, and the release is ended as abandoned.
- **Changed `main` between attempts.** A re-run checks the tag against
  `.github/allowed_signers` as it is on `main` at the re-run and lists the release changes
  up to then. A key removed in between fails the tag check and rules out a re-run; a new
  change to the release files appears in the listing for the approver.
- **Other maintainer re-ran.** The attempt is cancelled and the release is ended as
  abandoned (Wrong re-runner above). If it staged anyway, the starter does not approve the stage (decision
  6); it is rejected as under "Rejecting on npm", with its rule for incidents.
- **Re-run during the notice.** The starter may re-run until the release is ended as
  abandoned. An attempt started after the cutoff is cancelled by any maintainer who sees
  it, and a stage from it is an incident (Not after the end).
- **Artifact error.** An upload or download of the artifact `package` that fails on a
  service or network error is a cause outside the checks; a downloaded tarball that the
  tarball check refuses is a failed check.
- **Staging step started, no stage.** If the staging step started and failed and, once the
  run is completed, `npm stage list` shows no stage of the version, the starter ends the
  release as abandoned and the next release uses the next patch version; npm may have signed a provenance and printed a log entry without a stage
  (decision 2).
- **Re-run after staging.** Unchanged: the re-run fails at staging, and the attempt that
  staged the version is the one that counts.
- **GitHub refuses a re-run** (after 30 days or 50 attempts, G1). The release ends as above.
- **Re-run of an abandoned release's run.** Never: ending a release as abandoned cancels its
  run, a later attempt is cancelled, and a stage from it is an incident (decision 4).

## Error handling

Fail closed. A failed check, or a failure whose cause neither the log nor the starter's
message for a waiting deployment shows, rules out a re-run, and the release is ended as
abandoned (Ending after a failed run), with its cutoff and its steps. An
attempt not started by the starter, or started after its release ended, is cancelled; a
stage from it is never approved.

## Assumptions and limits

- A1: Install, lint, typecheck, tests, and build count as checks: their failure, a timeout
  in them included, rules out a re-run, also when a test is flaky. A cause outside the
  checks (a network, registry, or artifact service error, a runner failure, a timeout
  outside a check step) must be shown in the log, or for a
  waiting deployment in the starter's message; otherwise the failure counts as a failed
  check. Decision 2 named the tag, tarball, and npm version checks and a rejected
  deployment; counting the other steps as checks too is this spec's reading, for H1.
- A3 (from the spec review, for H1): the approver in `npm-publish` checks the earlier
  attempts of a re-run (Second person), so the starter does not judge the cause of a
  failure alone; the cancelling of an attempt after the end or by a wrong re-runner, and the
  starter's message for a waiting deployment, follow from decisions 1, 2, 4, and 7.
- A2: Whether "Prevent self-reviews" blocks the user who started the current attempt or the
  initial run is not documented (G4). The rule does not depend on it, because the starter
  starts both.

## Out of scope

- Changes to `release.yml`, the rulesets, `.github/allowed_signers`, the environment
  `npm-publish`, or the npm trusted publisher.
- Changes to the published-versions check (see the note on T16): it reads the run attempt the provenance names
  and its triggering actor (rule 3); the approval it finds (rule 4) is per run, not per
  attempt (threat model, L1), which decision 1 does not change.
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
  with the changes listed under Documents, including "Two-person rule" and "Before
  approving".
- AC-2 (manual): the threat model (section 3), the security checklist (section 13), and ADR
  0021 say what Documents requires; ADRs 0013, 0014, and 0015 are unchanged.

## AC → test

| AC | Test |
|---|---|
| AC-1 | manual (Simon) |
| AC-2 | manual (Simon) |
